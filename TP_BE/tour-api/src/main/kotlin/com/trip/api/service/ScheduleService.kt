package com.trip.api.service

import com.trip.api.client.AiAlternativesRequest
import com.trip.api.client.AiOptimizePlaceInput
import com.trip.api.client.AiOptimizeRequest
import com.trip.api.client.AiServiceClient
import com.trip.api.common.BusinessException
import com.trip.api.common.Coordinate
import com.trip.api.common.ErrorCode
import com.trip.api.dto.DailyScheduleResponse
import com.trip.api.dto.MoveToNextResponse
import com.trip.api.dto.PlaceSummaryResponse
import com.trip.api.dto.ScheduleOptimizePlaceResponse
import com.trip.api.dto.ScheduleOptimizeRequest
import com.trip.api.dto.ScheduleOptimizeResponse
import com.trip.api.dto.SchedulePlaceRequest
import com.trip.api.dto.SchedulePlaceResponse
import com.trip.api.dto.ScheduleResponse
import com.trip.api.dto.ScheduleSaveRequest
import com.trip.api.security.TripOwner
import com.trip.api.security.TripOwnership
import com.trip.core.domain.place.Category
import com.trip.core.domain.place.TourPlace
import com.trip.core.domain.place.TourPlaceRepository
import com.trip.core.domain.schedule.Schedule
import com.trip.core.domain.schedule.ScheduleRepository
import com.trip.core.domain.trip.Transport
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.slf4j.MDCContext
import kotlinx.coroutines.withContext
import org.slf4j.LoggerFactory
import org.springframework.stereotype.Service
import org.springframework.transaction.PlatformTransactionManager
import org.springframework.transaction.support.TransactionTemplate
import java.time.Duration
import java.time.LocalTime
import kotlin.coroutines.cancellation.CancellationException
import kotlin.math.min

/**
 * 일정 편집과 구간 이동 정보 계산 (이슈 #27, decisions/0018).
 * DB 작업은 ScheduleCommandService의 짧은 트랜잭션으로 나누고, 길찾기 호출은 트랜잭션 밖에서 한다.
 */
@Service
class ScheduleService(
    private val scheduleCommandService: ScheduleCommandService,
    private val routeLegCalculator: RouteLegCalculator,
    private val scheduleRepository: ScheduleRepository,
    private val tourPlaceRepository: TourPlaceRepository,
    private val refreshService: ScheduleDescriptionRefreshService,
    private val aiServiceClient: AiServiceClient,
    private val mapService: MapService,
    transactionManager: PlatformTransactionManager,
) {
    private val readOnlyTx = TransactionTemplate(transactionManager).apply { isReadOnly = true }

    /**
     * PLAN-001: 방문 장소를 다시 쓰고 그날 일정을 돌려준다.
     * 순서가 바뀌었거나 이전 이동 정보가 비어 있을 때만 길찾기로 다시 계산한다 (시간·이유·메모만 고치면 그대로 둔다).
     */
    suspend fun saveSchedule(request: ScheduleSaveRequest, owner: TripOwner): ScheduleResponse =
        withContext(MDCContext()) {
            val replaced = withContext(Dispatchers.IO) { scheduleCommandService.replacePlaces(request, owner) }
            val stops = replaced.stops
            if (!replaced.movesKept) refreshMoves("scheduleId=${stops.scheduleId}") { listOf(stops) }
            replaced.refreshJob?.let { job ->
                refreshService.refreshAfterEdit(
                    job.scheduleId,
                    job.schedulePlaceIds,
                    job.conditions,
                    job.preserveReasonSteps,
                    job.aiRequest,
                )
            }
            withContext(Dispatchers.IO) { scheduleCommandService.getSchedule(stops.scheduleId) }
        }

    /** PLAN-001 원본: TR-001로 AI가 처음 만든 일정 (이슈 #45) */
    fun getOriginalSchedule(scheduleId: Long, owner: TripOwner): ScheduleResponse =
        scheduleCommandService.getOriginalSchedule(scheduleId, owner)

    /** TR-001 뒤: 새 여행의 모든 일차 이동 정보를 계산해 저장하고, 방문 시각도 이동 시간에 맞춰 보정한다 (이슈 #97). */
    suspend fun refreshTripMoves(tripId: Long) = withContext(MDCContext()) {
        refreshMoves("tripId=$tripId", syncVisitTimes = true) {
            withContext(Dispatchers.IO) { scheduleCommandService.findRouteStopsOfTrip(tripId) }
        }
    }

    /**
     * 이동 정보는 보조 정보라 읽기·계산·저장 어디서 실패해도 일정 저장은 성공으로 두고 경고만 남긴다 (화면은 그 영역을 숨긴다).
     * 장소 목록 읽기(load)도 이 범위 안에서 한다.
     */
    private suspend fun refreshMoves(
        target: String,
        syncVisitTimes: Boolean = false,
        load: suspend () -> List<RouteStops>,
    ) {
        try {
            val days = load().filter { it.coordinates.size >= 2 }
            if (days.isEmpty()) return
            val moves =
                coroutineScope {
                    days.map { stops -> async { ScheduleMoves(stops, calculateLegs(stops)) } }.awaitAll()
                }
            withContext(Dispatchers.IO) { scheduleCommandService.saveMoves(moves, syncVisitTimes) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            log.warn("구간 이동 정보 계산 실패, 비워 둠 | {}", target, e)
        }
    }

    private suspend fun calculateLegs(stops: RouteStops): List<RouteLeg> =
        routeLegCalculator.calculate(stops.coordinates, stops.transport)

    /**
     * PLAN-001 편집 미리보기: DB에 저장하지 않고 구간 이동 시간·거리 및 방문 시각을 다시 계산한다 (이슈 #41).
     * 길찾기 호출은 DB 트랜잭션 밖에서 실행한다.
     */
    suspend fun previewSchedule(request: ScheduleSaveRequest, owner: TripOwner): ScheduleResponse {
        val context = loadPreviewContext(request, owner)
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
        val coordinates = resolvedPlaces.map { Coordinate(it.latitude, it.longitude) }
        // 저장(PLAN-001)과 같은 계산을 쓴다. 미리보기와 저장 결과가 같고, 계산기의 구간 캐시로 저장할 때 카카오를 다시 묻지 않는다
        val legs = routeLegCalculator.calculate(coordinates, context.transport)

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
                                RouteShape.isBacktrack(
                                    coordinates[index - 1],
                                    coordinates[index],
                                    coordinates[index + 1],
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

    private fun loadPreviewContext(request: ScheduleSaveRequest, owner: TripOwner): PreviewContext {
        val scheduleId = requireNotNull(request.scheduleId)
        val items = requireNotNull(request.places)
        validateTimeRanges(items)

        return requireNotNull(
            readOnlyTx.execute {
                val schedule: Schedule =
                    scheduleRepository.findActiveById(scheduleId)
                        ?: throw BusinessException(ErrorCode.SCHEDULE_NOT_FOUND)
                TripOwnership.verify(schedule.trip, owner)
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

    /**
     * 일정 편집 [대체] 화면용 맞춤 대체 장소 추천 (이슈 #39).
     * 중복 제외·날씨(우천 시 실내 우선)·테마·거리를 반영하며, AI 오류 시 MAP-004 주변 조회로 폴백한다.
     */
    suspend fun findAlternatives(
        scheduleId: Long,
        placeId: Long?,
        lat: Double?,
        lng: Double?,
        category: Category?,
        radiusMeter: Int,
        size: Int,
        owner: TripOwner,
    ): List<PlaceSummaryResponse> {
        val ctx =
            requireNotNull(
                readOnlyTx.execute {
                    val schedule =
                        scheduleRepository.findActiveById(scheduleId)
                            ?: throw BusinessException(ErrorCode.SCHEDULE_NOT_FOUND)
                    TripOwnership.verify(schedule.trip, owner)

                    val excludeIds =
                        schedule.trip.schedules
                            .flatMap { it.places }
                            .map { it.place.id }
                            .toMutableSet()
                    if (placeId != null) excludeIds.add(placeId)

                    val targetPlace =
                        if (placeId != null) {
                            tourPlaceRepository.findAllByIdInAndDeletedFalse(setOf(placeId)).firstOrNull()
                                ?: throw BusinessException(ErrorCode.PLACE_NOT_FOUND)
                        } else {
                            null
                        }

                    val center =
                        when {
                            lat != null && lng != null -> Coordinate(lat, lng)
                            targetPlace != null -> Coordinate(targetPlace.latitude, targetPlace.longitude)
                            schedule.places.isNotEmpty() ->
                                schedule.places.first().place.let { Coordinate(it.latitude, it.longitude) }
                            else ->
                                throw BusinessException(
                                    ErrorCode.INVALID_REQUEST,
                                    "기준 장소 ID(placeId) 또는 좌표(lat, lng)를 입력해 주세요.",
                                )
                        }

                    val effectiveCategory = category ?: targetPlace?.category
                    val aiReq = AiAlternativesRequest(
                        latitude = center.lat,
                        longitude = center.lng,
                        category = effectiveCategory?.name,
                        weatherCondition = schedule.weatherCondition?.name ?: "SUNNY",
                        themes = schedule.trip.themes.map { it.name },
                        excludePlaceIds = excludeIds.toList(),
                        radiusMeters = radiusMeter,
                        limit = size,
                    )
                    AlternativeContext(
                        center = center,
                        effectiveCategory = effectiveCategory,
                        aiRequest = aiReq,
                        excludeIds = excludeIds,
                    )
                },
            )

        return try {
            val aiResp = aiServiceClient.findAlternatives(ctx.aiRequest)
            aiResp.places.map { p ->
                val cat = Category.entries.firstOrNull { it.name == p.category } ?: Category.TOUR_SPOT
                PlaceSummaryResponse(
                    placeId = p.placeId,
                    name = p.name,
                    category = cat,
                    address = p.address,
                    latitude = p.latitude,
                    longitude = p.longitude,
                    isIndoor = p.isIndoor,
                    imageUrl = p.imageUrl,
                    distanceMeters = p.distanceMeters,
                    reason = p.reason,
                )
            }
        } catch (e: BusinessException) {
            log.warn("AI 대체 추천 실패로 주변 장소 조회 폴백 | scheduleId={}, error={}", scheduleId, e.errorCode)
            val fetchSize = size + ctx.excludeIds.size
            val nearby = mapService.findNearby(
                ctx.center,
                radiusMeter,
                ctx.effectiveCategory,
                fetchSize,
            )
            nearby.filter { it.placeId !in ctx.excludeIds }.take(size)
        }
    }

    private data class AlternativeContext(
        val center: Coordinate,
        val effectiveCategory: Category?,
        val aiRequest: AiAlternativesRequest,
        val excludeIds: Set<Long>,
    )

    private data class OptimizeContext(val transport: Transport, val aiRequest: AiOptimizeRequest)

    /**
     * 하루 일정 동선 최적화 제안 (저장하지 않음, 이슈 #42, #74).
     * 순서는 AI가 추천하고, 전후 이동 시간·거리 및 제안 문구 수치는 미리보기와 동일한 RouteLegCalculator로 계산한다.
     */
    suspend fun optimizeSchedule(
        scheduleId: Long,
        request: ScheduleOptimizeRequest,
        owner: TripOwner,
    ): ScheduleOptimizeResponse {
        val context =
            requireNotNull(
                readOnlyTx.execute {
                    val schedule =
                        scheduleRepository.findActiveById(scheduleId)
                            ?: throw BusinessException(ErrorCode.SCHEDULE_NOT_FOUND)
                    TripOwnership.verify(schedule.trip, owner)
                    val transport = schedule.trip.transport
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
                            val schedulePlaceIds = schedule.places.map { it.place.id }.toSet()
                            val notInSchedule = ids - schedulePlaceIds
                            if (notInSchedule.isNotEmpty()) {
                                throw BusinessException(
                                    ErrorCode.INVALID_REQUEST,
                                    "해당 일정에 속하지 않은 장소가 포함되어 있습니다: ${notInSchedule.sorted()}",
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
                    OptimizeContext(
                        transport = transport,
                        aiRequest =
                        AiOptimizeRequest(
                            transport = transport.name,
                            pinFirst = request.pinFirst,
                            places = placeInputs,
                        ),
                    )
                },
            )

        val beforeInputs = context.aiRequest.places
        val samePlaces =
            beforeInputs.mapIndexed { idx, p ->
                ScheduleOptimizePlaceResponse(idx + 1, p.placeId, p.placeName)
            }
        if (beforeInputs.size <= 1) {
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

        val beforeCoords = beforeInputs.map { Coordinate(it.latitude, it.longitude) }
        val beforeLegs = routeLegCalculator.calculate(beforeCoords, context.transport)
        val beforeMinutes = beforeLegs.sumOf { it.durationMinutes }
        val beforeMeters = beforeLegs.sumOf { it.distanceMeters }

        if (beforeInputs.size == 2) {
            return ScheduleOptimizeResponse(
                scheduleId = scheduleId,
                places = samePlaces,
                beforeTotalMoveMinutes = beforeMinutes,
                beforeTotalDistanceMeters = beforeMeters,
                afterTotalMoveMinutes = beforeMinutes,
                afterTotalDistanceMeters = beforeMeters,
                suggestion = null,
            )
        }

        val optimized = aiServiceClient.optimizeSchedule(context.aiRequest)
        val beforeOrder = beforeInputs.map { it.placeId }
        val afterOrder = optimized.places.map { it.placeId }
        if (beforeOrder.sorted() != afterOrder.sorted()) {
            throw BusinessException(
                ErrorCode.AI_INVALID_RESPONSE,
                "AI가 요청과 다른 장소 구성을 반환했습니다.",
            )
        }
        if (beforeOrder == afterOrder) {
            return ScheduleOptimizeResponse(
                scheduleId = scheduleId,
                places = samePlaces,
                beforeTotalMoveMinutes = beforeMinutes,
                beforeTotalDistanceMeters = beforeMeters,
                afterTotalMoveMinutes = beforeMinutes,
                afterTotalDistanceMeters = beforeMeters,
                suggestion = null,
            )
        }

        val byId = beforeInputs.associateBy { it.placeId }
        val afterCoords = optimized.places.map {
            byId.getValue(it.placeId).let { p -> Coordinate(p.latitude, p.longitude) }
        }
        val afterLegs = routeLegCalculator.calculate(afterCoords, context.transport)
        val afterMinutes = afterLegs.sumOf { it.durationMinutes }
        val afterMeters = afterLegs.sumOf { it.distanceMeters }

        if (afterMinutes > beforeMinutes || (afterMinutes == beforeMinutes && afterMeters >= beforeMeters)) {
            return ScheduleOptimizeResponse(
                scheduleId = scheduleId,
                places = samePlaces,
                beforeTotalMoveMinutes = beforeMinutes,
                beforeTotalDistanceMeters = beforeMeters,
                afterTotalMoveMinutes = beforeMinutes,
                afterTotalDistanceMeters = beforeMeters,
                suggestion = null,
            )
        }

        val optimizedPlaces =
            optimized.places.mapIndexed { idx, p ->
                ScheduleOptimizePlaceResponse(idx + 1, p.placeId, p.placeName)
            }
        val hasRepeatedPlaces = beforeOrder.size != beforeOrder.toSet().size
        val suggestion =
            if (hasRepeatedPlaces) {
                null
            } else {
                buildOptimizeSuggestion(
                    beforeInputs = beforeInputs,
                    afterPlaces = optimizedPlaces,
                    savedMinutes = beforeMinutes - afterMinutes,
                    savedMeters = beforeMeters - afterMeters,
                )
            }
        return ScheduleOptimizeResponse(
            scheduleId = scheduleId,
            places = optimizedPlaces,
            beforeTotalMoveMinutes = beforeMinutes,
            beforeTotalDistanceMeters = beforeMeters,
            afterTotalMoveMinutes = afterMinutes,
            afterTotalDistanceMeters = afterMeters,
            suggestion = suggestion,
        )
    }

    private fun buildOptimizeSuggestion(
        beforeInputs: List<AiOptimizePlaceInput>,
        afterPlaces: List<ScheduleOptimizePlaceResponse>,
        savedMinutes: Int,
        savedMeters: Int,
    ): String? {
        val beforeIndexById = beforeInputs.mapIndexed { idx, p -> p.placeId to idx }.toMap()
        var targetIdx = 1
        var maxShift = -1
        for (idx in 1 until afterPlaces.size) {
            val shift = kotlin.math.abs((beforeIndexById[afterPlaces[idx].placeId] ?: idx) - idx)
            if (shift > maxShift) {
                maxShift = shift
                targetIdx = idx
            }
        }
        val prevName = afterPlaces[targetIdx - 1].placeName
        val currName = afterPlaces[targetIdx].placeName
        return when {
            savedMinutes >= 1 -> "${currName}은(는) $prevName 바로 다음 순서가 ${savedMinutes}분 더 짧아요"
            savedMeters > 0 -> "${currName}을(를) $prevName 바로 다음으로 옮기면 이동 거리가 ${savedMeters}m 줄어요"
            else -> null
        }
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
