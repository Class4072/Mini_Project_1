package com.trip.api.service

import com.trip.api.client.AiRewriteReasonsResponse
import com.trip.api.client.AiServiceClient
import com.trip.api.dto.TripConditionChange
import com.trip.api.dto.TripConditionsRequest
import com.trip.api.dto.TripConditionsResponse
import com.trip.api.dto.TripCreateRequest
import com.trip.api.dto.TripDetailResponse
import com.trip.api.security.TripOwner
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.slf4j.MDCContext
import kotlinx.coroutines.withContext
import org.slf4j.LoggerFactory
import org.springframework.stereotype.Service
import kotlin.coroutines.cancellation.CancellationException

/**
 * TR-001 AI 일정 생성과 TR-003 조건(여행 조건 변경) 오케스트레이션 (BACKEND.md 4장).
 * DB 작업은 TripCommandService의 짧은 트랜잭션 두 번으로 나누고, 그 사이 AI 호출은 트랜잭션 밖에서 한다.
 * (AI 응답을 기다리는 동안 DB 커넥션을 잡고 있지 않도록)
 */
@Service
class TripService(
    private val tripCommandService: TripCommandService,
    private val tripQueryService: TripQueryService,
    private val aiServiceClient: AiServiceClient,
    private val scheduleService: ScheduleService,
    private val refreshService: ScheduleDescriptionRefreshService,
) {
    suspend fun createTripWithAiSchedule(
        request: TripCreateRequest,
        userId: Long?,
        guestId: String?,
    ): TripDetailResponse = // 코루틴이 스레드를 옮겨 다녀도 로그의 traceId가 유지되도록 MDC를 넘긴다
        withContext(MDCContext()) {
            val startedAt = System.nanoTime()
            val generating =
                withContext(Dispatchers.IO) { tripCommandService.createGeneratingTrip(request, userId, guestId) }
            val placesCount =
                try {
                    val aiResponse = aiServiceClient.generateSchedule(generating.toAiRequest())
                    withContext(Dispatchers.IO) { tripCommandService.completeTrip(generating, aiResponse) }
                } catch (e: Exception) {
                    markFailed(generating.tripId, e)
                    throw e
                }
            // 구간 이동 정보(길찾기)는 일정을 저장한 뒤 트랜잭션 밖에서 채운다. 실패해도 여행은 COMPLETED다.
            scheduleService.refreshTripMoves(generating.tripId)
            val detail =
                withContext(Dispatchers.IO) {
                    tripQueryService.getTripDetail(generating.tripId, TripOwner(userId, guestId))
                }
            log.info(
                "여행 일정 생성 완료 | tripId={}, placesCount={}, durationMs={}",
                generating.tripId,
                placesCount,
                (System.nanoTime() - startedAt) / 1_000_000,
            )
            detail
        }

    /**
     * TR-003 조건: 여행 조건 변경 (이슈 #43, decisions/0027). 무엇이 바뀌었는지 보고 일정을 맞춘다.
     * - 지역·일자: TR-001처럼 AI로 일정을 다시 만든다 (요청이 AI 응답까지 기다린다). AI가 실패하면 예외가 나고
     *   여행과 일정은 그대로다 (조건 변경과 일정 교체는 AI 응답을 받은 뒤 한 트랜잭션에서 한다).
     * - 동행·인원·이동수단: 장소·순서는 두고 AI로 추천 이유·동선 설명을 다시 쓴다. AI가 실패해도 조건은 바꾸고
     *   문구만 그대로 둔다 (descriptionsRefreshed = false). 이동수단이 바뀌면 이동 정보를 다시 계산한다.
     * - AI를 기다리는 사이 다른 조건 변경이 먼저 끝났거나, 다시 만드는 중 일정이 편집됐으면 409다 (이슈 #67).
     */
    suspend fun updateConditions(
        tripId: Long,
        request: TripConditionsRequest,
        owner: TripOwner,
    ): TripConditionsResponse = withContext(MDCContext()) {
        val plan = withContext(Dispatchers.IO) { tripCommandService.planConditionChange(tripId, request, owner) }
        applyConditionChange(plan)
    }

    /** 계획대로 AI를 부르고 적용한다. 테스트가 계획과 적용 사이에 다른 변경을 끼워 넣을 수 있도록 나눠 둔다 */
    internal suspend fun applyConditionChange(plan: ConditionChangePlan): TripConditionsResponse {
        val tripId = plan.tripId
        val (change, refreshed) =
            when (plan) {
                is ConditionChangePlan.Unchanged -> TripConditionChange.UNCHANGED to true
                is ConditionChangePlan.Regenerate -> {
                    val ai = aiServiceClient.generateSchedule(plan.generating.toAiRequest())
                    withContext(Dispatchers.IO) { tripCommandService.regenerateSchedules(plan, ai) }
                    scheduleService.refreshTripMoves(tripId)
                    TripConditionChange.REGENERATED to true
                }
                is ConditionChangePlan.Rewrite -> {
                    val rewritten = rewriteDescriptions(plan)
                    val result =
                        withContext(Dispatchers.IO) { tripCommandService.applyConditionRewrite(plan, rewritten) }
                    // AI를 부르는 사이 다시 저장된 일차는 새 조건으로 비동기로 다시 쓴다 (이슈 #67)
                    result.refreshJobs.forEach { job ->
                        refreshService.refreshAfterEdit(
                            job.scheduleId,
                            job.schedulePlaceIds,
                            job.conditions,
                            job.preserveReasonSteps,
                            job.aiRequest,
                        )
                    }
                    if (plan.transportChanged) scheduleService.refreshTripMoves(tripId, syncVisitTimes = false)
                    TripConditionChange.REWRITTEN to result.allApplied
                }
            }
        val detail = withContext(Dispatchers.IO) { tripQueryService.getSharedTripDetail(tripId) }
        log.info("여행 조건 변경 | tripId={}, change={}, descriptionsRefreshed={}", tripId, change, refreshed)
        return TripConditionsResponse(change, refreshed, detail)
    }

    // 문구는 보조 정보라 AI가 실패해도 조건 변경은 진행한다
    private suspend fun rewriteDescriptions(plan: ConditionChangePlan.Rewrite): AiRewriteReasonsResponse? {
        if (plan.aiRequest.dailySchedules.isEmpty()) return null
        return try {
            aiServiceClient.rewriteReasons(plan.aiRequest)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            log.warn("여행 조건 변경 중 추천 이유 다시 쓰기 실패, 문구는 그대로 둠 | tripId={}, error={}", plan.tripId, e.message)
            null
        }
    }

    // 요청이 취소된 경우에도 FAILED는 남긴다
    private suspend fun markFailed(tripId: Long, cause: Exception) {
        log.warn("여행 일정 생성 실패 | tripId={}, reason={}", tripId, cause.message)
        withContext(NonCancellable + Dispatchers.IO) {
            runCatching { tripCommandService.markFailed(tripId) }
                .onFailure { log.error("여행 실패 상태 저장 실패 | tripId={}", tripId, it) }
        }
    }

    companion object {
        private val log = LoggerFactory.getLogger(TripService::class.java)
    }
}
