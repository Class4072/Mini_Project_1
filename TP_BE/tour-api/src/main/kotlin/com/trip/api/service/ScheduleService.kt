package com.trip.api.service

import com.trip.api.client.AiAlternativesRequest
import com.trip.api.client.AiServiceClient
import com.trip.api.common.BusinessException
import com.trip.api.common.Coordinate
import com.trip.api.common.ErrorCode
import com.trip.api.dto.DailyScheduleResponse
import com.trip.api.dto.PlaceSummaryResponse
import com.trip.api.dto.ScheduleResponse
import com.trip.api.dto.ScheduleSaveRequest
import com.trip.core.domain.place.Category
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
    private val mapService: MapService,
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
    ): List<PlaceSummaryResponse> {
        val ctx =
            requireNotNull(
                readOnlyTx.execute {
                    val schedule =
                        scheduleRepository.findActiveById(scheduleId)
                            ?: throw BusinessException(ErrorCode.SCHEDULE_NOT_FOUND)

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

    companion object {
        private val log = LoggerFactory.getLogger(ScheduleService::class.java)
    }
}
