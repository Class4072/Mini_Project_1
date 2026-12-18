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
import com.trip.api.security.TripOwner
import com.trip.api.security.TripOwnership
import com.trip.core.domain.place.TourPlace
import com.trip.core.domain.place.TourPlaceRepository
import com.trip.core.domain.schedule.Schedule
import com.trip.core.domain.schedule.ScheduleRepository
import com.trip.core.domain.schedule.ScheduleStop
import com.trip.core.domain.trip.CompanionType
import com.trip.core.domain.trip.Transport
import com.trip.core.domain.trip.Trip
import com.trip.core.domain.trip.TripRepository
import org.slf4j.LoggerFactory
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import java.time.Duration
import java.time.LocalTime
import kotlin.math.min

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
    fun replacePlaces(request: ScheduleSaveRequest, owner: TripOwner): ReplacedPlaces {
        val scheduleId = requireNotNull(request.scheduleId)
        val items = requireNotNull(request.places)
        items.forEachIndexed { index, item ->
            val start = item.startTime
            val end = item.endTime
            if (start != null && end != null && end.isBefore(start)) {
                throw BusinessException(ErrorCode.INVALID_REQUEST, "places[$index]: 끝나는 시각이 시작 시각보다 앞입니다.")
            }
        }
        // 여행을 먼저 잠그고 일정을 읽는다 (이슈 #67). 여행 조건 변경이 이 여행을 쓰는 중이면 끝날 때까지 기다렸다가
        // 바뀐 일정을 읽는다 (다시 만들어져 이 일차가 없어졌으면 404)
        val tripId =
            scheduleRepository.findActiveTripIdById(scheduleId) ?: throw BusinessException(ErrorCode.SCHEDULE_NOT_FOUND)
        tripRepository.findActiveByIdForUpdate(tripId) ?: throw BusinessException(ErrorCode.SCHEDULE_NOT_FOUND)
        val schedule =
            scheduleRepository.findActiveById(scheduleId) ?: throw BusinessException(ErrorCode.SCHEDULE_NOT_FOUND)
        TripOwnership.verify(schedule.trip, owner)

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
        // 다른 순서에서 원본(AI 생성본) 순서로 되돌린 저장이면 동선 설명을 원본 값으로 되살린다 (이슈 #45).
        // 순서를 바꾸지 않은 저장(시간·이유·메모만)은 지금 설명을 그대로 둔다. 원본과 순서가 같아도 지금 설명이
        // 더 새것일 수 있다 (여행 조건 변경으로 다시 쓴 설명 등). 순서만 바뀌었으면 비운다
        val matchesOriginal = schedule.isOriginalOrder(orderAfter)
        val restoresOriginal = !sameOrder && matchesOriginal
        when {
            restoresOriginal -> schedule.updateRouteDescription(schedule.originalRouteDescription)
            !sameOrder -> schedule.clearRouteDescription()
        }
        // 순서가 같으면 구간도 같다. 시간·메모만 고친 저장에서 길찾기(무료 쿼터)를 다시 쓰지 않도록 이전 값을 옮긴다.
        // 지금 값이 비어 있어도 원본 순서와 같으면 원본의 이동 정보를 쓴다
        val keptMoves =
            (if (sameOrder) completeMoves(schedule.places) else null)
                ?: (if (matchesOriginal) completeMoves(schedule.originalPlaces) else null)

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
            // 원본 순서로 되돌린 저장이면 이번에 고치지 않은 이유(지금 값 그대로이거나 비어 있음)도 원본 이유로 되살린다.
            // FE는 지금 이유를 그대로 보내므로, 안 그러면 동선 설명만 원본이고 이유는 중간 순서로 AI가 다시 쓴 문구로 남는다.
            // (앞선 저장에서 사용자가 고친 이유와 AI가 다시 쓴 이유는 구분할 수 없어 둘 다 원본 이유로 돌아간다)
            val reason =
                if (restoresOriginal && !userEditedReason) schedule.originalPlaces[index].reason else trimmedReason
            schedule.addPlace(
                places.getValue(pid),
                item.startTime,
                item.endTime,
                reason,
                item.memo?.trim()?.ifBlank { null },
            )
        }
        keptMoves?.forEachIndexed { index, leg ->
            schedule.places[index].updateMoveToNext(leg.distanceMeters, leg.durationMinutes, leg.source)
        }
        // 새 행의 ID를 받아야 이동 정보를 저장할 때 같은 행인지 확인할 수 있다
        scheduleRepository.flush()
        // 원본으로 되돌렸으면 원본 동선 설명을 되살렸으므로 AI 문구를 다시 만들지 않는다
        val refreshJob =
            if (!sameOrder && !restoresOriginal && items.isNotEmpty()) {
                DescriptionRefreshJob(
                    scheduleId = scheduleId,
                    schedulePlaceIds = schedule.places.map { it.id },
                    conditions = TripConditionsSnapshot.of(schedule.trip),
                    preserveReasonSteps = preserveReasonSteps,
                    aiRequest = buildRewriteRequest(schedule, items, places),
                )
            } else {
                null
            }
        log.info(
            "일정 수정 저장 | scheduleId={}, placesCount={}, movesKept={}, restoresOriginal={}",
            scheduleId,
            items.size,
            keptMoves != null,
            restoresOriginal,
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
    private fun completeMoves(places: List<ScheduleStop>): List<RouteLeg>? = places.dropLast(1).map { place ->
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
     * 생성 직후(syncVisitTimes=true)에는 미리보기와 같은 규칙으로 방문 시각(원본 포함)도 이동 시간에 맞춰 보정한다 (이슈 #97).
     * 계산하는 사이에 그 일정이 다시 편집됐으면(장소 행이 달라졌으면) 그 일정은 건너뛴다. 새 편집이 다시 계산한다.
     * 이동수단이 바뀌었어도 건너뛴다 (옛 이동수단 값, 이슈 #67). 여행 조건 변경이 새 이동수단으로 다시 계산한다.
     */
    @Transactional
    fun saveMoves(moves: List<ScheduleMoves>, syncVisitTimes: Boolean = false) {
        // 여행을 먼저 잠그고 일정을 읽는다 (이슈 #67)
        moves
            .mapNotNull { scheduleRepository.findActiveTripIdById(it.stops.scheduleId) }
            .distinct()
            .sorted()
            .forEach { tripRepository.findActiveByIdForUpdate(it) }
        moves.forEach { (stops, legs) ->
            val schedule = scheduleRepository.findActiveById(stops.scheduleId) ?: return@forEach
            if (schedule.places.map { it.id } != stops.schedulePlaceIds) {
                log.info("이동 정보 저장 건너뜀, 그 사이 일정이 바뀜 | scheduleId={}", stops.scheduleId)
                return@forEach
            }
            if (schedule.trip.transport != stops.transport) {
                log.info("이동 정보 저장 건너뜀, 그 사이 이동수단이 바뀜 | scheduleId={}", stops.scheduleId)
                return@forEach
            }
            val syncedTimes =
                if (syncVisitTimes) {
                    VisitTimeCalculator.computeSyncedTimesOrNull(schedule.places, legs)
                } else {
                    null
                }
            schedule.places.forEachIndexed { index, place ->
                val leg = legs.getOrNull(index)
                leg?.let { place.updateMoveToNext(it.distanceMeters, it.durationMinutes, it.source) }
                    ?: place.clearMoveToNext()
                if (syncedTimes != null) {
                    val (start, end) = syncedTimes[index]
                    place.updateVisitTimes(start, end)
                }
            }
            // 원본과 같은 순서면 원본 행에도 기록한다. TR-001 직후 계산이 원본의 이동 정보·시각이 된다 (이슈 #45, #97)
            if (schedule.isOriginalOrder(schedule.places.map { it.place.id })) {
                schedule.originalPlaces.forEachIndexed { index, original ->
                    legs.getOrNull(index)?.let {
                        original.updateMoveToNext(it.distanceMeters, it.durationMinutes, it.source)
                    } ?: original.clearMoveToNext()
                    if (syncedTimes != null) {
                        val (start, end) = syncedTimes[index]
                        original.updateVisitTimes(start, end)
                    }
                }
            }
        }
    }

    @Transactional(readOnly = true)
    fun getSchedule(scheduleId: Long): ScheduleResponse {
        val schedule =
            scheduleRepository.findActiveById(scheduleId) ?: throw BusinessException(ErrorCode.SCHEDULE_NOT_FOUND)
        return ScheduleResponse(schedule.trip.id, DailyScheduleResponse.of(schedule))
    }

    /** PLAN-001 원본: TR-001로 AI가 처음 만든 일정 (이슈 #45). V6 전에 만든 일정은 원본이 없어 404다. */
    @Transactional(readOnly = true)
    fun getOriginalSchedule(scheduleId: Long, owner: TripOwner): ScheduleResponse {
        val schedule =
            scheduleRepository.findActiveById(scheduleId) ?: throw BusinessException(ErrorCode.SCHEDULE_NOT_FOUND)
        TripOwnership.verify(schedule.trip, owner)
        if (!schedule.hasOriginal) throw BusinessException(ErrorCode.SCHEDULE_ORIGINAL_NOT_FOUND)
        return ScheduleResponse(schedule.trip.id, DailyScheduleResponse.original(schedule))
    }

    companion object {
        private val log = LoggerFactory.getLogger(ScheduleCommandService::class.java)
    }
}

/** 방문 시각 재계산 규칙 (생성 직후 보정과 편집 미리보기 공용) */
internal object VisitTimeCalculator {
    val DEFAULT_START_TIME: LocalTime = LocalTime.of(10, 0)
    const val DEFAULT_STAY_MINUTES = 60
    const val MAX_DAY_MINUTES = 23 * 60 + 59

    fun stayMinutesOf(start: LocalTime?, end: LocalTime?): Int? =
        if (start != null && end != null && !end.isBefore(start)) {
            Duration.between(start, end).toMinutes().toInt()
        } else {
            null
        }

    fun clampEndTime(start: LocalTime, addMinutes: Int): LocalTime {
        val startMin = start.hour * 60 + start.minute
        val clamped = min(MAX_DAY_MINUTES, startMin + addMinutes.coerceAtLeast(0))
        return LocalTime.of(clamped / 60, clamped % 60)
    }

    /**
     * 이동 시간에 맞춰 방문 시각을 순차 보정한다.
     * 자정(23:59)을 넘기는 일정이 생기면 null을 돌려줘 호출 측이 AI 원본 시각을 유지하게 한다.
     */
    fun computeSyncedTimesOrNull(places: List<ScheduleStop>, legs: List<RouteLeg>): List<Pair<LocalTime, LocalTime>>? {
        if (places.isEmpty()) return emptyList()
        var cursorMin = places.first().startTime?.let { it.hour * 60 + it.minute }
            ?: (DEFAULT_START_TIME.hour * 60 + DEFAULT_START_TIME.minute)
        val result = ArrayList<Pair<LocalTime, LocalTime>>(places.size)
        for ((index, place) in places.withIndex()) {
            val stayMinutes = stayMinutesOf(place.startTime, place.endTime) ?: DEFAULT_STAY_MINUTES
            val endMin = cursorMin + stayMinutes.coerceAtLeast(0)
            if (endMin > MAX_DAY_MINUTES) return null
            result.add(LocalTime.of(cursorMin / 60, cursorMin % 60) to LocalTime.of(endMin / 60, endMin % 60))
            val leg = legs.getOrNull(index)
            if (leg != null) {
                cursorMin = endMin + leg.durationMinutes.coerceAtLeast(0)
                if (cursorMin > MAX_DAY_MINUTES && index < places.lastIndex) return null
            }
        }
        return result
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
    val conditions: TripConditionsSnapshot,
    val preserveReasonSteps: Set<Int>,
    val aiRequest: AiRewriteReasonsRequest,
)

/**
 * AI 문구에 들어가는 여행 조건 (동행·인원·이동수단). 비동기 문구 갱신은 요청할 때의 조건으로 문구를 받으므로,
 * 그 사이 여행 조건 변경(이슈 #43)이 적용됐으면 늦게 온 결과를 버린다 (코드 리뷰).
 */
data class TripConditionsSnapshot(val companionType: CompanionType, val travelerCount: Int, val transport: Transport) {
    companion object {
        fun of(trip: Trip) = TripConditionsSnapshot(trip.companionType, trip.travelerCount, trip.transport)
    }
}

/** 하루 동선과 계산한 구간들 (구간 수 = 장소 수 - 1) */
data class ScheduleMoves(val stops: RouteStops, val legs: List<RouteLeg>)
