package com.trip.api.service

import com.trip.api.client.AiOptimizePlaceInput
import com.trip.api.client.AiOptimizeRequest
import com.trip.api.client.AiServiceClient
import com.trip.api.common.BusinessException
import com.trip.api.common.ErrorCode
import com.trip.api.dto.DailyScheduleResponse
import com.trip.api.dto.ScheduleOptimizePlaceResponse
import com.trip.api.dto.ScheduleOptimizeRequest
import com.trip.api.dto.ScheduleOptimizeResponse
import com.trip.api.dto.ScheduleResponse
import com.trip.api.dto.ScheduleSaveRequest
import com.trip.core.domain.place.TourPlaceRepository
import com.trip.core.domain.schedule.ScheduleRepository
import org.slf4j.LoggerFactory
import org.springframework.stereotype.Service
import org.springframework.transaction.PlatformTransactionManager
import org.springframework.transaction.annotation.Transactional
import org.springframework.transaction.support.TransactionTemplate

@Service
class ScheduleService(
    private val scheduleRepository: ScheduleRepository,
    private val tourPlaceRepository: TourPlaceRepository,
    private val aiServiceClient: AiServiceClient,
    transactionManager: PlatformTransactionManager,
) {
    private val readOnlyTx = TransactionTemplate(transactionManager).apply { isReadOnly = true }

    /** PLAN-001 수동 편집 저장: 하루의 방문 장소를 지우고 요청 순서대로 다시 쓴다 (DATABASE.md 6.2) */
    @Transactional
    fun saveSchedule(request: ScheduleSaveRequest): ScheduleResponse {
        val scheduleId = requireNotNull(request.scheduleId)
        val items = requireNotNull(request.places)
        items.forEachIndexed { index, item ->
            val start = item.startTime
            val end = item.endTime
            if (start != null && end != null && end.isBefore(start)) {
                throw BusinessException(ErrorCode.INVALID_REQUEST, "places[$index]: 끝나는 시각이 시작 시각보다 앞입니다.")
            }
        }
        val schedule =
            scheduleRepository.findActiveById(scheduleId) ?: throw BusinessException(ErrorCode.SCHEDULE_NOT_FOUND)

        val placeIds = items.map { requireNotNull(it.placeId) }.toSet()
        val places =
            if (placeIds.isEmpty()) {
                emptyMap()
            } else {
                tourPlaceRepository.findAllByIdInAndDeletedFalse(
                    placeIds,
                ).associateBy {
                    it.id
                }
            }
        val missing = placeIds - places.keys
        if (missing.isNotEmpty()) {
            throw BusinessException(ErrorCode.PLACE_NOT_FOUND, "존재하지 않는 장소가 포함되어 있습니다: ${missing.sorted()}")
        }

        // 방문 장소나 순서가 바뀌면 AI 동선 설명은 맞지 않으므로 비운다 (시간·이유·메모만 바뀌면 둔다)
        val orderBefore = schedule.places.map { it.place.id }
        val orderAfter = items.map { requireNotNull(it.placeId) }
        if (orderBefore != orderAfter) schedule.clearRouteDescription()

        schedule.clearPlaces()
        // 기존 행을 먼저 지워야 새 행의 방문 순서가 UNIQUE (schedule_id, visit_order)와 부딪히지 않는다
        scheduleRepository.flush()
        items.forEach { item ->
            schedule.addPlace(
                places.getValue(requireNotNull(item.placeId)),
                item.startTime,
                item.endTime,
                item.reason?.trim()?.ifBlank { null },
                item.memo?.trim()?.ifBlank { null },
            )
        }
        log.info("일정 수정 저장 | scheduleId={}, placesCount={}", scheduleId, items.size)
        return ScheduleResponse(schedule.trip.id, DailyScheduleResponse.of(schedule))
    }

    /**
     * 하루 일정 동선 최적화 제안 (저장하지 않음, 이슈 #42).
     * 요청 places가 없으면 DB에 저장된 현재 일정 순서를 기준으로 최적화한다.
     */
    suspend fun optimizeSchedule(scheduleId: Long, request: ScheduleOptimizeRequest): ScheduleOptimizeResponse {
        val aiRequest =
            requireNotNull(
                readOnlyTx.execute {
                    val schedule =
                        scheduleRepository.findActiveById(scheduleId)
                            ?: throw BusinessException(ErrorCode.SCHEDULE_NOT_FOUND)
                    val transport = schedule.trip.transport.name
                    val placeInputs =
                        if (request.places != null) {
                            val ids = request.places.map { requireNotNull(it.placeId) }.toSet()
                            val placesById =
                                if (ids.isEmpty()) {
                                    emptyMap()
                                } else {
                                    tourPlaceRepository.findAllByIdInAndDeletedFalse(ids).associateBy { it.id }
                                }
                            val missing = ids - placesById.keys
                            if (missing.isNotEmpty()) {
                                throw BusinessException(
                                    ErrorCode.PLACE_NOT_FOUND,
                                    "존재하지 않는 장소가 포함되어 있습니다: ${missing.sorted()}",
                                )
                            }
                            request.places.map { item ->
                                val place = placesById.getValue(requireNotNull(item.placeId))
                                AiOptimizePlaceInput(
                                    placeId = place.id,
                                    placeName = place.name,
                                    latitude = place.latitude,
                                    longitude = place.longitude,
                                    fixed = item.fixed,
                                )
                            }
                        } else {
                            schedule.places.map { sp ->
                                AiOptimizePlaceInput(
                                    placeId = sp.place.id,
                                    placeName = sp.place.name,
                                    latitude = sp.place.latitude,
                                    longitude = sp.place.longitude,
                                    fixed = false,
                                )
                            }
                        }
                    AiOptimizeRequest(
                        transport = transport,
                        pinFirst = request.pinFirst,
                        places = placeInputs,
                    )
                },
            )

        if (aiRequest.places.size <= 2) {
            val samePlaces = aiRequest.places.mapIndexed { idx, p ->
                ScheduleOptimizePlaceResponse(idx + 1, p.placeId, p.placeName)
            }
            return ScheduleOptimizeResponse(
                scheduleId = scheduleId,
                places = samePlaces,
                beforeTotalMoveMinutes = 0,
                beforeTotalDistanceMeters = 0,
                afterTotalMoveMinutes = 0,
                afterTotalDistanceMeters = 0,
                suggestion = null,
            )
        }

        val optimized = aiServiceClient.optimizeSchedule(aiRequest)
        val optimizedPlaces = optimized.places.map { p ->
            ScheduleOptimizePlaceResponse(p.step, p.placeId, p.placeName)
        }
        return ScheduleOptimizeResponse(
            scheduleId = scheduleId,
            places = optimizedPlaces,
            beforeTotalMoveMinutes = optimized.beforeTotalMoveMinutes,
            beforeTotalDistanceMeters = optimized.beforeTotalDistanceMeters,
            afterTotalMoveMinutes = optimized.afterTotalMoveMinutes,
            afterTotalDistanceMeters = optimized.afterTotalDistanceMeters,
            suggestion = optimized.suggestion,
        )
    }

    companion object {
        private val log = LoggerFactory.getLogger(ScheduleService::class.java)
    }
}
