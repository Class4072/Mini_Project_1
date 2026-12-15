package com.trip.api.service

import com.trip.api.client.AiRewriteReasonsRequest
import com.trip.api.client.AiServiceClient
import com.trip.core.domain.schedule.ScheduleRepository
import com.trip.core.domain.trip.TripRepository
import kotlinx.coroutines.runBlocking
import org.slf4j.LoggerFactory
import org.springframework.scheduling.annotation.Async
import org.springframework.stereotype.Service
import org.springframework.transaction.PlatformTransactionManager
import org.springframework.transaction.support.TransactionTemplate

/**
 * PLAN-001 편집 저장 후 비동기로 AI 동선 설명(routeDescription)과 추천 이유(reason)를 다시 채운다 (이슈 #46).
 * 저장 응답은 지연시키지 않으며, AI 호출 중 일정이 다시 저장되면 늦게 끝난 결과는 버린다.
 * 다시 저장됐는지는 장소 행 ID로 본다. 순서가 같아도 사용자가 이유를 고쳐 다시 저장했을 수 있기 때문이다 (이슈 #61).
 * 여행 조건 변경 중 다시 저장된 일차를 새 조건으로 다시 쓸 때도 쓴다 (이슈 #67).
 */
@Service
class ScheduleDescriptionRefreshService(
    private val aiServiceClient: AiServiceClient,
    private val scheduleRepository: ScheduleRepository,
    private val tripRepository: TripRepository,
    transactionManager: PlatformTransactionManager,
) {
    private val txTemplate = TransactionTemplate(transactionManager)

    @Async
    fun refreshAfterEdit(
        scheduleId: Long,
        expectedSchedulePlaceIds: List<Long>,
        expectedConditions: TripConditionsSnapshot,
        preserveReasonSteps: Set<Int>,
        aiRequest: AiRewriteReasonsRequest,
    ) {
        val response =
            try {
                runBlocking { aiServiceClient.rewriteReasons(aiRequest) }
            } catch (e: Exception) {
                log.warn(
                    "편집 후 AI 동선 설명·추천 이유 재생성 실패 (일정 저장은 유지됨) | scheduleId={}, error={}",
                    scheduleId,
                    e.message,
                )
                return
            }

        val dayResult = response.dailySchedules.firstOrNull() ?: return
        val reasonByStep = dayResult.places.associate { it.step to it.reason?.trim()?.ifBlank { null } }

        txTemplate.executeWithoutResult {
            // 여행을 먼저 잠그고 일정을 읽는다. 아래 비교와 쓰기 사이에 여행 조건 변경이 끼어들지 못한다 (이슈 #67)
            val tripId = scheduleRepository.findActiveTripIdById(scheduleId) ?: return@executeWithoutResult
            tripRepository.findActiveByIdForUpdate(tripId) ?: return@executeWithoutResult
            val schedule = scheduleRepository.findActiveById(scheduleId) ?: return@executeWithoutResult
            if (schedule.places.map { it.id } != expectedSchedulePlaceIds) {
                log.info("비동기 AI 문구 갱신 건너뜀 (그 사이 일정이 다시 저장됨) | scheduleId={}", scheduleId)
                return@executeWithoutResult
            }
            if (TripConditionsSnapshot.of(schedule.trip) != expectedConditions) {
                log.info("비동기 AI 문구 갱신 건너뜀 (그 사이 여행 조건이 바뀜) | scheduleId={}", scheduleId)
                return@executeWithoutResult
            }

            val newDesc = dayResult.routeDescription?.trim()?.ifBlank { null }
            if (newDesc != null) {
                schedule.updateRouteDescription(newDesc)
            }

            schedule.places.forEach { sp ->
                if (sp.visitOrder !in preserveReasonSteps) {
                    reasonByStep[sp.visitOrder]?.let { sp.updateReason(it) }
                }
            }
            // 원본과 같은 순서면 원본 문구도 바꾼다. 여행 조건 변경 중 메모만 고쳐 다시 저장한 일차가 여기에 온다 (이슈 #67).
            // 편집 저장이 부르는 갱신은 원본과 다른 순서일 때만 오므로 원본을 건드리지 않는다
            if (schedule.isOriginalOrder(schedule.places.map { it.place.id })) {
                newDesc?.let(schedule::updateOriginalRouteDescription)
                schedule.originalPlaces.forEach { original ->
                    if (original.visitOrder !in preserveReasonSteps) {
                        reasonByStep[original.visitOrder]?.let(original::updateReason)
                    }
                }
            }
            log.info("편집 후 AI 동선 설명·추천 이유 비동기 갱신 완료 | scheduleId={}", scheduleId)
        }
    }

    companion object {
        private val log = LoggerFactory.getLogger(ScheduleDescriptionRefreshService::class.java)
    }
}
