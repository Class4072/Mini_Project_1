package com.trip.api.service

import com.trip.api.client.AiRewriteDayInput
import com.trip.api.client.AiRewritePlaceInput
import com.trip.api.client.AiRewriteReasonsRequest
import com.trip.api.common.BusinessException
import com.trip.api.common.ErrorCode
import com.trip.api.dto.DailyScheduleResponse
import com.trip.api.dto.ScheduleResponse
import com.trip.api.dto.ScheduleSaveRequest
import com.trip.core.domain.place.TourPlaceRepository
import com.trip.core.domain.schedule.ScheduleRepository
import org.slf4j.LoggerFactory
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import org.springframework.transaction.support.TransactionSynchronization
import org.springframework.transaction.support.TransactionSynchronizationManager

@Service
class ScheduleService(
    private val scheduleRepository: ScheduleRepository,
    private val tourPlaceRepository: TourPlaceRepository,
    private val refreshService: ScheduleDescriptionRefreshService,
) {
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
        val previousReasonByPlaceId = schedule.places.associate { it.place.id to it.reason }
        val orderAfter = items.map { requireNotNull(it.placeId) }
        val orderChanged = orderBefore != orderAfter
        if (orderChanged) schedule.clearRouteDescription()

        schedule.clearPlaces()
        // 기존 행을 먼저 지워야 새 행의 방문 순서가 UNIQUE (schedule_id, visit_order)와 부딪히지 않는다
        scheduleRepository.flush()

        val preserveReasonSteps = mutableSetOf<Int>()
        items.forEachIndexed { index, item ->
            val pid = requireNotNull(item.placeId)
            val trimmedReason = item.reason?.trim()?.ifBlank { null }
            val prevReason = previousReasonByPlaceId[pid]
            val userEditedReason = trimmedReason != null && trimmedReason != prevReason
            val keptSameSpot = trimmedReason != null && orderBefore.getOrNull(index) == pid
            if (userEditedReason || keptSameSpot) {
                preserveReasonSteps.add(index + 1)
            }

            schedule.addPlace(
                places.getValue(pid),
                item.startTime,
                item.endTime,
                trimmedReason,
                item.memo?.trim()?.ifBlank { null },
            )
        }
        log.info("일정 수정 저장 | scheduleId={}, placesCount={}", scheduleId, items.size)

        if (orderChanged && items.isNotEmpty() && TransactionSynchronizationManager.isSynchronizationActive()) {
            val aiRequest = buildRewriteRequest(schedule, items, places)
            TransactionSynchronizationManager.registerSynchronization(
                object : TransactionSynchronization {
                    override fun afterCommit() {
                        refreshService.refreshAfterEdit(scheduleId, orderAfter, preserveReasonSteps, aiRequest)
                    }
                },
            )
        }

        return ScheduleResponse(schedule.trip.id, DailyScheduleResponse.of(schedule))
    }

    private fun buildRewriteRequest(
        schedule: com.trip.core.domain.schedule.Schedule,
        items: List<com.trip.api.dto.SchedulePlaceRequest>,
        places: Map<Long, com.trip.core.domain.place.TourPlace>,
    ): AiRewriteReasonsRequest {
        val trip = schedule.trip
        val rewritePlaces =
            items.mapIndexed { index, item ->
                val place = places.getValue(requireNotNull(item.placeId))
                AiRewritePlaceInput(
                    step = index + 1,
                    placeId = place.id,
                    placeName = place.name,
                    category = place.category.name,
                    startTime = item.startTime?.toString(),
                    endTime = item.endTime?.toString(),
                    existingReason = item.reason?.trim()?.ifBlank { null },
                )
            }
        val dayInput = AiRewriteDayInput(
            day = schedule.dayNumber,
            date = schedule.scheduleDate.toString(),
            weatherCondition = schedule.weatherCondition?.name ?: "SUNNY",
            places = rewritePlaces,
        )
        return AiRewriteReasonsRequest(
            companionType = trip.companionType.name,
            travelerCount = trip.travelerCount,
            transport = trip.transport.name,
            themes = trip.themes.map { it.name },
            dailySchedules = listOf(dayInput),
        )
    }

    companion object {
        private val log = LoggerFactory.getLogger(ScheduleService::class.java)
    }
}
