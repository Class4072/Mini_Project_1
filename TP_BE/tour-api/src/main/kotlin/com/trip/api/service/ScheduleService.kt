package com.trip.api.service

import com.trip.api.common.BusinessException
import com.trip.api.common.Coordinate
import com.trip.api.common.ErrorCode
import com.trip.api.dto.DailyScheduleResponse
import com.trip.api.dto.MoveToNextResponse
import com.trip.api.dto.SchedulePlaceRequest
import com.trip.api.dto.SchedulePlaceResponse
import com.trip.api.dto.ScheduleResponse
import com.trip.api.dto.ScheduleSaveRequest
import com.trip.core.domain.place.TourPlace
import com.trip.core.domain.place.TourPlaceRepository
import com.trip.core.domain.schedule.Schedule
import com.trip.core.domain.schedule.ScheduleRepository
import com.trip.core.domain.trip.Transport
import org.slf4j.LoggerFactory
import org.springframework.stereotype.Service
import org.springframework.transaction.PlatformTransactionManager
import org.springframework.transaction.annotation.Transactional
import org.springframework.transaction.support.TransactionTemplate
import java.time.Duration
import java.time.LocalTime
import kotlin.math.min

@Service
class ScheduleService(
    private val scheduleRepository: ScheduleRepository,
    private val tourPlaceRepository: TourPlaceRepository,
    private val routePreviewService: RoutePreviewService,
    transactionManager: PlatformTransactionManager,
) {
    private val readOnlyTx = TransactionTemplate(transactionManager).apply { isReadOnly = true }

    /** PLAN-001 수동 편집 저장: 하루의 방문 장소를 지우고 요청 순서대로 다시 쓴다 (DATABASE.md 6.2) */
    @Transactional
    fun saveSchedule(request: ScheduleSaveRequest): ScheduleResponse {
        val scheduleId = requireNotNull(request.scheduleId)
        val items = requireNotNull(request.places)
        validateTimeRanges(items)
        val schedule =
            scheduleRepository.findActiveById(scheduleId) ?: throw BusinessException(ErrorCode.SCHEDULE_NOT_FOUND)
        val places = loadPlacesById(items)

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
     * PLAN-001 편집 미리보기: DB에 저장하지 않고 구간 이동 시간·거리 및 방문 시각을 다시 계산한다 (이슈 #41).
     * 길찾기 호출은 DB 트랜잭션 밖에서 실행한다.
     */
    suspend fun previewSchedule(request: ScheduleSaveRequest): ScheduleResponse {
        val context = loadPreviewContext(request)
        val items = context.items
        if (items.isEmpty()) {
            val emptyRouteDesc = if (context.orderBefore.isEmpty()) context.baseResponse.routeDescription else null
            return ScheduleResponse(
                tripId = context.tripId,
                schedule = context.baseResponse.copy(
                    routeDescription = emptyRouteDesc,
                    totalMoveMinutes = null,
                    totalDistanceMeters = null,
                    places = emptyList(),
                ),
            )
        }

        val resolvedPlaces = items.map { context.places.getValue(requireNotNull(it.placeId)) }
        val legs =
            (0 until resolvedPlaces.lastIndex).map { i ->
                routePreviewService.calculateLeg(resolvedPlaces[i], resolvedPlaces[i + 1], context.transport)
            }

        val orderAfter = items.map { requireNotNull(it.placeId) }
        val routeDesc = if (context.orderBefore == orderAfter) context.baseResponse.routeDescription else null

        var cursorTime =
            items.first().startTime
                ?: context.firstExistingStartTime
                ?: DEFAULT_START_TIME

        val previewPlaces =
            items.mapIndexed { index, item ->
                val place = resolvedPlaces[index]
                val stayMin = resolveStayMinutes(item, context.existingStayByPlaceId[place.id])
                val startTime = cursorTime
                val endTime = clampEndTime(startTime, stayMin)
                val actualStay = Duration.between(startTime, endTime).toMinutes().toInt()

                val leg = legs.getOrNull(index)
                val moveToNext =
                    leg?.let {
                        val backtrack =
                            index > 0 &&
                                routePreviewService.isBacktrack(
                                    Coordinate(resolvedPlaces[index - 1].latitude, resolvedPlaces[index - 1].longitude),
                                    Coordinate(place.latitude, place.longitude),
                                    Coordinate(resolvedPlaces[index + 1].latitude, resolvedPlaces[index + 1].longitude),
                                )
                        MoveToNextResponse(
                            durationMinutes = it.durationMinutes,
                            distanceMeters = it.distanceMeters,
                            source = it.source,
                            backtrack = backtrack,
                        )
                    }

                if (leg != null) {
                    cursorTime = clampEndTime(endTime, leg.durationMinutes)
                }

                SchedulePlaceResponse(
                    step = index + 1,
                    placeId = place.id,
                    placeName = place.name,
                    category = place.category,
                    isIndoor = place.indoor,
                    address = place.address,
                    imageUrl = place.imageUrl,
                    latitude = place.latitude,
                    longitude = place.longitude,
                    startTime = startTime,
                    endTime = endTime,
                    stayTimeMinutes = actualStay,
                    reason = item.reason?.trim()?.ifBlank { null },
                    memo = item.memo?.trim()?.ifBlank { null },
                    moveToNext = moveToNext,
                )
            }

        val totalMoveMinutes = if (legs.isEmpty()) null else legs.sumOf { it.durationMinutes }
        val totalDistanceMeters = if (legs.isEmpty()) null else legs.sumOf { it.distanceMeters }

        return ScheduleResponse(
            tripId = context.tripId,
            schedule = context.baseResponse.copy(
                routeDescription = routeDesc,
                totalMoveMinutes = totalMoveMinutes,
                totalDistanceMeters = totalDistanceMeters,
                places = previewPlaces,
            ),
        )
    }

    private fun loadPreviewContext(request: ScheduleSaveRequest): PreviewContext {
        val scheduleId = requireNotNull(request.scheduleId)
        val items = requireNotNull(request.places)
        validateTimeRanges(items)

        return requireNotNull(
            readOnlyTx.execute {
                val schedule: Schedule =
                    scheduleRepository.findActiveById(scheduleId)
                        ?: throw BusinessException(ErrorCode.SCHEDULE_NOT_FOUND)
                val places = loadPlacesById(items)
                val existingStay =
                    schedule.places.associate { sp ->
                        val stay =
                            if (sp.startTime != null && sp.endTime != null && !sp.endTime!!.isBefore(sp.startTime)) {
                                Duration.between(sp.startTime, sp.endTime).toMinutes().toInt()
                            } else {
                                null
                            }
                        sp.place.id to stay
                    }
                PreviewContext(
                    tripId = schedule.trip.id,
                    transport = schedule.trip.transport,
                    baseResponse = DailyScheduleResponse.of(schedule),
                    orderBefore = schedule.places.map { it.place.id },
                    firstExistingStartTime = schedule.places.firstOrNull()?.startTime,
                    existingStayByPlaceId = existingStay,
                    items = items,
                    places = places,
                )
            },
        )
    }

    private fun validateTimeRanges(items: List<SchedulePlaceRequest>) {
        items.forEachIndexed { index, item ->
            val start = item.startTime
            val end = item.endTime
            if (start != null && end != null && end.isBefore(start)) {
                throw BusinessException(ErrorCode.INVALID_REQUEST, "places[$index]: 끝나는 시각이 시작 시각보다 앞입니다.")
            }
        }
    }

    private fun loadPlacesById(items: List<SchedulePlaceRequest>): Map<Long, TourPlace> {
        val placeIds = items.map { requireNotNull(it.placeId) }.toSet()
        val places =
            if (placeIds.isEmpty()) {
                emptyMap()
            } else {
                tourPlaceRepository.findAllByIdInAndDeletedFalse(placeIds).associateBy { it.id }
            }
        val missing = placeIds - places.keys
        if (missing.isNotEmpty()) {
            throw BusinessException(ErrorCode.PLACE_NOT_FOUND, "존재하지 않는 장소가 포함되어 있습니다: ${missing.sorted()}")
        }
        return places
    }

    private fun resolveStayMinutes(item: SchedulePlaceRequest, existingStay: Int?): Int {
        val start = item.startTime
        val end = item.endTime
        if (start != null && end != null) {
            return Duration.between(start, end).toMinutes().toInt()
        }
        return existingStay ?: DEFAULT_STAY_MINUTES
    }

    private fun clampEndTime(start: LocalTime, addMinutes: Int): LocalTime {
        val startMin = start.hour * 60 + start.minute
        val clamped = min(MAX_DAY_MINUTES, startMin + addMinutes.coerceAtLeast(0))
        return LocalTime.of(clamped / 60, clamped % 60)
    }

    private data class PreviewContext(
        val tripId: Long,
        val transport: Transport,
        val baseResponse: DailyScheduleResponse,
        val orderBefore: List<Long>,
        val firstExistingStartTime: LocalTime?,
        val existingStayByPlaceId: Map<Long, Int?>,
        val items: List<SchedulePlaceRequest>,
        val places: Map<Long, TourPlace>,
    )

    companion object {
        private val DEFAULT_START_TIME = LocalTime.of(10, 0)
        private const val DEFAULT_STAY_MINUTES = 60
        private const val MAX_DAY_MINUTES = 23 * 60 + 59
        private val log = LoggerFactory.getLogger(ScheduleService::class.java)
    }
}
