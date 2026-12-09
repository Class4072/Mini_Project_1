package com.trip.api.service

import com.trip.api.client.AiRewriteDayInput
import com.trip.api.client.AiRewritePlaceInput
import com.trip.api.client.AiRewriteReasonsRequest
import com.trip.api.common.BusinessException
import com.trip.api.common.Coordinate
import com.trip.api.common.ErrorCode
import com.trip.api.dto.DailyScheduleResponse
import com.trip.api.dto.ScheduleResponse
import com.trip.api.dto.ScheduleSaveRequest
import com.trip.core.domain.place.TourPlace
import com.trip.core.domain.place.TourPlaceRepository
import com.trip.core.domain.schedule.Schedule
import com.trip.core.domain.schedule.SchedulePlace
import com.trip.core.domain.schedule.ScheduleRepository
import com.trip.core.domain.trip.Transport
import com.trip.core.domain.trip.TripRepository
import org.slf4j.LoggerFactory
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional

/** 일정 쓰기. 메서드 하나가 트랜잭션 하나이고, 외부 호출(길찾기)은 하지 않는다. */
@Service
class ScheduleCommandService(
    private val scheduleRepository: ScheduleRepository,
    private val tourPlaceRepository: TourPlaceRepository,
    private val tripRepository: TripRepository,
) {
    /**
     * PLAN-001 수동 편집 저장: 하루의 방문 장소를 지우고 요청 순서대로 다시 쓴다 (DATABASE.md 6.2).
     * 방문 장소나 순서가 바뀌면 AI 동선 설명은 맞지 않으므로 비운다 (시간·이유·메모만 바뀌면 둔다).
     * 이동 정보: 순서가 그대로이고 이전 값이 다 있으면 새 행에 그대로 옮긴다 (movesKept).
     * 아니면 비워 두고, 돌려준 RouteStops로 ScheduleService가 다시 계산한다.
     */
    @Transactional
    fun replacePlaces(request: ScheduleSaveRequest): ReplacedPlaces {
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
                tourPlaceRepository.findAllByIdInAndDeletedFalse(placeIds).associateBy { it.id }
            }
        val missing = placeIds - places.keys
        if (missing.isNotEmpty()) {
            throw BusinessException(ErrorCode.PLACE_NOT_FOUND, "존재하지 않는 장소가 포함되어 있습니다: ${missing.sorted()}")
        }

        val orderBefore = schedule.places.map { it.place.id }
        val previousReasonByPlaceId = schedule.places.associate { it.place.id to it.reason }
        val orderAfter = items.map { requireNotNull(it.placeId) }
        val sameOrder = orderBefore == orderAfter
        if (!sameOrder) schedule.clearRouteDescription()
        // 순서가 같으면 구간도 같다. 시간·메모만 고친 저장에서 길찾기(무료 쿼터)를 다시 쓰지 않도록 이전 값을 옮긴다
        val keptMoves = if (sameOrder) completeMoves(schedule.places) else null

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
        keptMoves?.forEachIndexed { index, leg ->
            schedule.places[index].updateMoveToNext(leg.distanceMeters, leg.durationMinutes, leg.source)
        }
        // 새 행의 ID를 받아야 이동 정보를 저장할 때 같은 행인지 확인할 수 있다
        scheduleRepository.flush()
        val refreshJob =
            if (!sameOrder && items.isNotEmpty()) {
                DescriptionRefreshJob(
                    scheduleId = scheduleId,
                    schedulePlaceIds = schedule.places.map { it.id },
                    preserveReasonSteps = preserveReasonSteps,
                    aiRequest = buildRewriteRequest(schedule, items, places),
                )
            } else {
                null
            }
        log.info(
            "일정 수정 저장 | scheduleId={}, placesCount={}, movesKept={}",
            scheduleId,
            items.size,
            keptMoves != null,
        )
        return ReplacedPlaces(RouteStops.of(schedule), movesKept = keptMoves != null, refreshJob = refreshJob)
    }

    private fun buildRewriteRequest(
        schedule: Schedule,
        items: List<com.trip.api.dto.SchedulePlaceRequest>,
        places: Map<Long, TourPlace>,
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

    /** 마지막 장소를 뺀 모든 장소의 이동 정보. 하나라도 비어 있으면(V5 전 일정, 계산 실패) null */
    private fun completeMoves(places: List<SchedulePlace>): List<RouteLeg>? = places.dropLast(1).map { place ->
        val distance = place.moveDistanceMeters ?: return null
        val duration = place.moveDurationMinutes ?: return null
        val source = place.moveSource ?: return null
        RouteLeg(distance, duration, source)
    }

    /** TR-001 뒤: 여행의 일차마다 이동을 계산할 장소 목록 */
    @Transactional(readOnly = true)
    fun findRouteStopsOfTrip(tripId: Long): List<RouteStops> =
        tripRepository.findByIdAndDeletedAtIsNull(tripId)?.schedules?.map(RouteStops::of).orEmpty()

    /**
     * 계산한 이동 정보를 장소 행에 저장한다.
     * 계산하는 사이에 그 일정이 다시 편집됐으면(장소 행이 달라졌으면) 그 일정은 건너뛴다. 새 편집이 다시 계산한다.
     */
    @Transactional
    fun saveMoves(moves: List<ScheduleMoves>) {
        moves.forEach { (stops, legs) ->
            val schedule = scheduleRepository.findActiveById(stops.scheduleId) ?: return@forEach
            if (schedule.places.map { it.id } != stops.schedulePlaceIds) {
                log.info("이동 정보 저장 건너뜀, 그 사이 일정이 바뀜 | scheduleId={}", stops.scheduleId)
                return@forEach
            }
            schedule.places.forEachIndexed { index, place ->
                legs.getOrNull(index)?.let { place.updateMoveToNext(it.distanceMeters, it.durationMinutes, it.source) }
                    ?: place.clearMoveToNext()
            }
        }
    }

    @Transactional(readOnly = true)
    fun getSchedule(scheduleId: Long): ScheduleResponse {
        val schedule =
            scheduleRepository.findActiveById(scheduleId) ?: throw BusinessException(ErrorCode.SCHEDULE_NOT_FOUND)
        return ScheduleResponse(schedule.trip.id, DailyScheduleResponse.of(schedule))
    }

    companion object {
        private val log = LoggerFactory.getLogger(ScheduleCommandService::class.java)
    }
}

/** 하루 동선: 방문 순서대로 장소 행 ID와 좌표, 여행의 이동수단 */
data class RouteStops(
    val scheduleId: Long,
    val schedulePlaceIds: List<Long>,
    val coordinates: List<Coordinate>,
    val transport: Transport,
) {
    companion object {
        fun of(schedule: Schedule): RouteStops = RouteStops(
            scheduleId = schedule.id,
            schedulePlaceIds = schedule.places.map { it.id },
            coordinates = schedule.places.map { Coordinate(it.place.latitude, it.place.longitude) },
            transport = schedule.trip.transport,
        )
    }
}

/** PLAN-001 저장 결과. movesKept면 이전 이동 정보를 옮겼으므로 다시 계산하지 않아도 된다 */
data class ReplacedPlaces(val stops: RouteStops, val movesKept: Boolean, val refreshJob: DescriptionRefreshJob? = null)

/**
 * 커밋 후 비동기 AI 문구 재생성에 필요한 입력 스냅샷 (이슈 #46).
 * schedulePlaceIds: 이번 저장으로 새로 쓴 장소 행 ID. PLAN-001은 저장할 때마다 행을 새로 만들므로,
 * AI 결과가 올 때 행 ID가 다르면 그 사이 다시 저장된 것이다 (순서가 같아도 이유·메모를 고쳤을 수 있다, 이슈 #61).
 */
data class DescriptionRefreshJob(
    val scheduleId: Long,
    val schedulePlaceIds: List<Long>,
    val preserveReasonSteps: Set<Int>,
    val aiRequest: AiRewriteReasonsRequest,
)

/** 하루 동선과 계산한 구간들 (구간 수 = 장소 수 - 1) */
data class ScheduleMoves(val stops: RouteStops, val legs: List<RouteLeg>)
