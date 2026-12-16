package com.trip.api.service

import com.trip.api.client.AiDailyWeather
import com.trip.api.client.AiRewriteDayInput
import com.trip.api.client.AiRewritePlaceInput
import com.trip.api.client.AiRewriteReasonsRequest
import com.trip.api.client.AiRewriteReasonsResponse
import com.trip.api.client.AiSchedulePlace
import com.trip.api.client.AiScheduleRequest
import com.trip.api.client.AiScheduleResponse
import com.trip.api.common.BusinessException
import com.trip.api.common.ErrorCode
import com.trip.api.dto.CommonResultResponse
import com.trip.api.dto.TripConditionsRequest
import com.trip.api.dto.TripCreateRequest
import com.trip.api.dto.TripResponse
import com.trip.api.dto.TripUpdateRequest
import com.trip.api.security.TripOwner
import com.trip.api.security.TripOwnership
import com.trip.core.domain.place.TourPlaceRepository
import com.trip.core.domain.region.RegionRepository
import com.trip.core.domain.schedule.Schedule
import com.trip.core.domain.trip.CompanionType
import com.trip.core.domain.trip.PlacesPerDay
import com.trip.core.domain.trip.StartTimeOption
import com.trip.core.domain.trip.Theme
import com.trip.core.domain.trip.Transport
import com.trip.core.domain.trip.Trip
import com.trip.core.domain.trip.TripRepository
import com.trip.core.domain.trip.TripStatus
import com.trip.core.domain.weather.WeatherCondition
import com.trip.core.domain.weather.WeatherForecastRepository
import org.slf4j.LoggerFactory
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import java.time.Clock
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit

/** 여행 쓰기. 메서드 하나가 트랜잭션 하나이고, 외부 호출은 하지 않는다. */
@Service
class TripCommandService(
    private val regionResolver: RegionResolver,
    private val regionRepository: RegionRepository,
    private val tripRepository: TripRepository,
    private val weatherForecastRepository: WeatherForecastRepository,
    private val tourPlaceRepository: TourPlaceRepository,
    private val clock: Clock,
) {
    /**
     * TR-001 1단계: 요청 검증 → 여행을 GENERATING으로 저장 → 여행 기간 날씨 조회 (DATABASE.md 5.3).
     * 지역이 여러 개면 모두 trip_regions에 저장하고, 날씨는 대표 지역(첫 지역) 것을 쓴다.
     */
    @Transactional
    fun createGeneratingTrip(
        request: TripCreateRequest,
        userId: Long? = null,
        guestId: String? = null,
    ): GeneratingTrip {
        val command = request.toCommand()
        validate(command)
        val regions = regionResolver.resolveAll(command.regionCodes)
        val mainRegion = regions.first()
        val trip =
            tripRepository.save(
                Trip(
                    regionCodes = regions.map { it.regionCode },
                    startDate = command.startDate,
                    endDate = command.endDate,
                    companionType = command.companionType,
                    travelerCount = command.travelerCount,
                    transport = command.transport,
                    themes = command.themes,
                    placesPerDay = command.placesPerDay,
                    startTime = command.startTime,
                    userId = userId,
                    guestId = guestId,
                ),
            )
        val forecasts = forecastsOf(mainRegion.regionCode, command.startDate, command.endDate)
        log.info(
            "여행 생성 요청 저장 | tripId={}, regions={}, period={}~{}, forecastDays={}",
            trip.id,
            trip.regionCodes,
            command.startDate,
            command.endDate,
            forecasts.size,
        )
        return GeneratingTrip(trip.id, command, forecasts)
    }

    /**
     * TR-001 3단계: AI 응답을 일자별 일정으로 저장하고 COMPLETED로 바꾼다.
     * tour_places에 없는(또는 삭제된) 장소는 빼고 저장하며, 하나도 남지 않으면 실패로 본다.
     * 날씨는 예보가 있으면 예보 값을, 없으면 AI가 가정한 날씨를 복사해 둔다 (DATABASE.md 4.9).
     * AI를 기다리는 사이 여행이 삭제됐으면 저장하지 않고 404다 (이슈 #67).
     */
    @Transactional
    fun completeTrip(generating: GeneratingTrip, ai: AiScheduleResponse): Int {
        val trip = lockActiveTrip(generating.tripId)
        val savedCount = buildSchedules(trip, generating, ai)
        trip.complete(
            title = ai.tripName?.trim()?.take(TITLE_MAX_LENGTH)?.ifBlank { null },
            weatherSummary = ai.weatherSummary?.trim()?.ifBlank { null },
        )
        return savedCount
    }

    /**
     * AI 응답을 일자별 일정으로 trip에 붙인다 (TR-001, 여행 조건 변경으로 다시 만들 때).
     * tour_places에 없는(또는 삭제된) 장소는 빼고, 하나도 남지 않으면 실패로 본다 (트랜잭션 전체가 되돌아간다).
     */
    private fun buildSchedules(trip: Trip, generating: GeneratingTrip, ai: AiScheduleResponse): Int {
        val aiDays = ai.dailySchedules.orEmpty().filter { it.day != null }.groupBy { it.day }
        val aiPlaces = aiDays.values.flatten().flatMap { it.places.orEmpty() }
        val placeIds = aiPlaces.mapNotNull { it.placeIdAsLong() }.toSet()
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
        val forecasts = generating.forecasts.associateBy { it.date }
        val savedAt = Instant.now(clock)

        (1..trip.dayCount).forEach { dayNumber ->
            val date = trip.startDate.plusDays(dayNumber - 1L)
            val aiDay = aiDays[dayNumber]?.first()
            val forecast = forecasts[date]
            val schedule =
                Schedule(
                    trip = trip,
                    dayNumber = dayNumber,
                    scheduleDate = date,
                    weatherCondition = forecast?.condition ?: WeatherCondition.fromCode(aiDay?.weatherCondition),
                    temperature = forecast?.temperature,
                    precipitationProb = forecast?.precipitationProbability,
                    routeDescription = aiDay?.routeDescription?.trim()?.ifBlank { null },
                )
            aiDay
                ?.places
                .orEmpty()
                .sortedBy { it.step ?: Int.MAX_VALUE }
                .forEach { aiPlace ->
                    aiPlace.placeIdAsLong()?.let(places::get)?.let { place ->
                        schedule.addPlace(
                            place,
                            parseTime(aiPlace.startTime),
                            parseTime(aiPlace.endTime),
                            aiPlace.reason?.trim()?.ifBlank { null },
                        )
                    }
                }
            // AI가 처음 만든 일정을 원본으로 남긴다. PLAN-001로 덮어써도 [처음 일정으로 되돌리기]의 기준이 된다 (이슈 #45)
            schedule.keepAsOriginal(savedAt)
            trip.addSchedule(schedule)
        }

        val savedCount = trip.schedules.sumOf { it.places.size }
        val skippedCount = aiPlaces.size - savedCount
        if (skippedCount > 0) {
            log.warn(
                "AI 응답 장소 중 tour_places에 없는 장소 제외 | tripId={}, skipped={}, sample={}",
                trip.id,
                skippedCount,
                aiPlaces.filter { it.placeIdAsLong()?.let(places::containsKey) != true }.take(5).map { it.placeId },
            )
        }
        if (savedCount == 0) {
            throw BusinessException(
                ErrorCode.AI_INVALID_RESPONSE,
                "AI가 돌려준 장소를 장소 목록(tour_places)에서 찾지 못해 일정을 저장하지 못했습니다.",
            )
        }
        return savedCount
    }

    /** TR-001 실패: FAILED로 남긴다. 그 사이 삭제된 여행은 그대로 둔다 (이슈 #67) */
    @Transactional
    fun markFailed(tripId: Long) {
        tripRepository.findActiveByIdForUpdate(tripId)?.fail()
    }

    /**
     * TR-003 조건 1단계 (이슈 #43): 지금 조건과 비교해 할 일을 정하고, 그에 필요한 재료를 모은다.
     * - 지역·일자가 바뀌면 일정을 다시 만든다 (Regenerate). 기간 규칙(출발일은 오늘 이후 등)을 TR-001처럼 다시 본다.
     * - 동행·인원·이동수단만 바뀌면 장소·순서는 두고 추천 이유·동선 설명을 다시 쓴다 (Rewrite).
     * - 아무것도 안 바뀌면 그대로 (Unchanged).
     * 취향·하루 장소 수·시작 시각은 이 API로 바꾸지 않고 여행에 저장된 값을 쓴다.
     */
    @Transactional(readOnly = true)
    fun planConditionChange(
        tripId: Long,
        request: TripConditionsRequest,
        owner: TripOwner? = null,
    ): ConditionChangePlan {
        val trip = findCompletedTrip(tripId)
        owner?.let { TripOwnership.verify(trip, it) }
        val command =
            TripCreateCommand(
                regionCodes = requireNotNull(request.regionCodes).map { it.trim() }.distinct(),
                startDate = requireNotNull(request.startDate),
                endDate = requireNotNull(request.endDate),
                companionType = requireNotNull(request.companionType),
                travelerCount = requireNotNull(request.travelerCount),
                transport = requireNotNull(request.transport),
                themes = trip.themes,
                placesPerDay = trip.placesPerDay,
                startTime = trip.startTime,
            )
        validateTravelers(command)
        val regionCodes = regionResolver.resolveAll(command.regionCodes).map { it.regionCode }
        val regenerate =
            regionCodes != trip.regionCodes || command.startDate != trip.startDate || command.endDate != trip.endDate
        if (regenerate) {
            validatePeriod(command)
            val forecasts = forecastsOf(regionCodes.first(), command.startDate, command.endDate)
            return ConditionChangePlan.Regenerate(
                generating = GeneratingTrip(tripId, command, forecasts),
                regionCodes = regionCodes,
                baseline = ConditionBaseline.of(trip),
                schedulePlaceIds = trip.schedulePlaceIds(),
            )
        }
        val transportChanged = command.transport != trip.transport
        if (!transportChanged &&
            command.companionType == trip.companionType &&
            command.travelerCount == trip.travelerCount
        ) {
            return ConditionChangePlan.Unchanged(tripId)
        }
        return ConditionChangePlan.Rewrite(
            tripId = tripId,
            companionType = command.companionType,
            travelerCount = command.travelerCount,
            transport = command.transport,
            transportChanged = transportChanged,
            baseline = ConditionBaseline.of(trip),
            schedulePlaceIds = trip.schedulePlaceIds(),
            aiRequest =
            rewriteRequest(
                trip,
                TripConditionsSnapshot(command.companionType, command.travelerCount, command.transport),
                trip.schedules.filter { it.places.isNotEmpty() },
            ),
        )
    }

    /**
     * TR-003 조건 2단계 (지역·일자가 바뀐 경우): 조건을 바꾸고 기존 일차를 지운 뒤 AI 응답으로 다시 만든다.
     * 새 일정이 새 원본이 된다 (decisions/0027). 여행 이름·날씨 요약은 AI가 새로 준 값으로 바꾸고(이름이 비어 오면 그대로),
     * 메모는 그대로 둔다. 예전 이름은 예전 지역·일자에 맞춘 것이라 남기면 틀린 이름이 된다.
     * AI가 준 장소를 하나도 못 쓰면 실패하고 트랜잭션이 되돌아가 기존 일정이 그대로 남는다.
     * AI를 기다리는 사이 다른 조건 변경이 먼저 끝났거나 일정이 편집됐으면 409다 (이슈 #67). 그대로 적용하면
     * 먼저 끝난 조건 변경을 옛 값으로 되돌리거나, 편집한 일정을 알리지 않고 지운다.
     */
    @Transactional
    fun regenerateSchedules(plan: ConditionChangePlan.Regenerate, ai: AiScheduleResponse): Int {
        val trip = lockForConditionChange(plan.tripId, plan.baseline)
        if (trip.schedulePlaceIds() != plan.schedulePlaceIds) {
            throw BusinessException(ErrorCode.TRIP_CONDITIONS_CONFLICT)
        }
        val command = plan.generating.command
        trip.clearSchedules()
        // 기존 일차를 먼저 지워야 새 일차가 UNIQUE (trip_id, day_number)와 부딪히지 않는다
        tripRepository.flush()
        trip.changeConditions(
            plan.regionCodes,
            command.startDate,
            command.endDate,
            command.companionType,
            command.travelerCount,
            command.transport,
        )
        val savedCount = buildSchedules(trip, plan.generating, ai)
        trip.applyRegeneratedInfo(
            title = ai.tripName?.trim()?.take(TITLE_MAX_LENGTH)?.ifBlank { null },
            weatherSummary = ai.weatherSummary?.trim()?.ifBlank { null },
        )
        log.info(
            "여행 조건 변경, 일정 다시 만듦 | tripId={}, regions={}, period={}~{}, placesCount={}",
            trip.id,
            plan.regionCodes,
            command.startDate,
            command.endDate,
            savedCount,
        )
        return savedCount
    }

    /**
     * TR-003 조건 2단계 (동행·인원·이동수단만 바뀐 경우): 조건을 바꾸고, AI가 다시 쓴 추천 이유·동선 설명을 넣는다.
     * - 사용자가 고친 이유도 새로 쓴다 (decisions/0027). 메모는 그대로다. 원본과 같은 순서인 일차는 원본 문구도 바꾼다.
     * - 이동수단이 바뀌면 지금 일정과 원본의 이동 정보를 비운다 (옛 이동수단 값). 다시 계산은 호출하는 쪽이 한다.
     * - AI가 실패한 경우(rewritten = null)는 문구를 그대로 둔다.
     * - AI를 부르는 사이 다시 저장된 일차(장소 행이 바뀜)는 이 결과를 쓰지 않고, 새 조건으로 다시 쓸 작업을 돌려준다
     *   (이슈 #67). 그 저장이 요청한 비동기 문구 갱신은 옛 조건이라 버려지므로, 안 하면 빈 설명·옛 문구로 남는다.
     * - AI를 기다리는 사이 다른 조건 변경이 먼저 끝났으면 409다 (이슈 #67).
     */
    @Transactional
    fun applyConditionRewrite(
        plan: ConditionChangePlan.Rewrite,
        rewritten: AiRewriteReasonsResponse?,
    ): ConditionRewriteResult {
        val trip = lockForConditionChange(plan.tripId, plan.baseline)
        trip.changeConditions(
            trip.regionCodes,
            trip.startDate,
            trip.endDate,
            plan.companionType,
            plan.travelerCount,
            plan.transport,
        )
        if (plan.transportChanged) {
            trip.schedules.forEach { schedule ->
                schedule.places.forEach { it.clearMoveToNext() }
                schedule.originalPlaces.forEach { it.clearMoveToNext() }
            }
        }
        val (resaved, unchanged) =
            trip.schedules
                .filter { it.places.isNotEmpty() }
                .partition { schedule -> schedule.places.map { it.id } != plan.schedulePlaceIds[schedule.id] }
        // 커밋한 뒤 호출하는 쪽이 비동기로 부른다. 지금 장소 행 ID와 새 조건을 담으므로, 그 뒤 또 저장되면 버려진다
        val refreshJobs =
            resaved.map { schedule ->
                DescriptionRefreshJob(
                    scheduleId = schedule.id,
                    schedulePlaceIds = schedule.places.map { it.id },
                    conditions = TripConditionsSnapshot.of(trip),
                    // 조건이 바뀌면 사용자가 고친 이유도 새로 쓴다 (decisions/0027 3항)
                    preserveReasonSteps = emptySet(),
                    aiRequest = rewriteRequest(trip, TripConditionsSnapshot.of(trip), listOf(schedule)),
                )
            }
        if (rewritten == null) {
            return ConditionRewriteResult(plan.aiRequest.dailySchedules.isEmpty() && resaved.isEmpty(), refreshJobs)
        }
        val resultByDay = rewritten.dailySchedules.associateBy { it.day }
        var allApplied = resaved.isEmpty()
        unchanged.forEach { schedule ->
            val day = resultByDay[schedule.dayNumber]
            if (day == null) {
                allApplied = false
                return@forEach
            }
            val description = day.routeDescription?.trim()?.ifBlank { null }
            val reasonByStep = day.places.associate { it.step to it.reason?.trim()?.ifBlank { null } }
            description?.let(schedule::updateRouteDescription)
            schedule.places.forEach { place -> reasonByStep[place.visitOrder]?.let(place::updateReason) }
            // 원본과 같은 순서면 원본 문구도 새 조건 것으로 바꾼다. 그대로 두면 [처음 일정으로 되돌리기]가
            // 옛 조건 문구를 되살린다 (코드 리뷰). 순서가 다른 일차의 원본 문구는 그 순서의 새 문구가 없어 그대로 둔다
            if (schedule.isOriginalOrder(schedule.places.map { it.place.id })) {
                description?.let(schedule::updateOriginalRouteDescription)
                schedule.originalPlaces.forEach { original ->
                    reasonByStep[original.visitOrder]?.let(original::updateReason)
                }
            }
        }
        log.info(
            "여행 조건 변경, 문구 다시 씀 | tripId={}, transportChanged={}, allApplied={}, resavedDays={}",
            trip.id,
            plan.transportChanged,
            allApplied,
            resaved.map { it.dayNumber },
        )
        return ConditionRewriteResult(allApplied, refreshJobs)
    }

    // conditions로 schedules의 문구를 다시 써 달라는 요청. 장소가 있는 일차만 넘긴다 (고르는 건 호출하는 쪽).
    // 사용자가 쓴 이유는 참고(existingReason)로 넘긴다
    private fun rewriteRequest(
        trip: Trip,
        conditions: TripConditionsSnapshot,
        schedules: List<Schedule>,
    ): AiRewriteReasonsRequest = AiRewriteReasonsRequest(
        companionType = conditions.companionType.name,
        travelerCount = conditions.travelerCount,
        transport = conditions.transport.name,
        themes = trip.themes.map { it.name },
        dailySchedules =
        schedules
            .map { schedule ->
                AiRewriteDayInput(
                    day = schedule.dayNumber,
                    date = schedule.scheduleDate.toString(),
                    weatherCondition = schedule.weatherCondition?.name ?: "SUNNY",
                    places =
                    schedule.places.map { place ->
                        AiRewritePlaceInput(
                            step = place.visitOrder,
                            placeId = place.place.id,
                            placeName = place.place.name,
                            category = place.place.category.name,
                            startTime = place.startTime?.toString(),
                            endTime = place.endTime?.toString(),
                            existingReason = place.reason,
                        )
                    },
                )
            },
    )

    private fun forecastsOf(regionCode: String, start: LocalDate, end: LocalDate): List<DailyForecast> =
        weatherForecastRepository
            .findAllByRegionCodeAndForecastDateBetweenOrderByForecastDateAsc(regionCode, start, end)
            .map { DailyForecast(it.forecastDate, it.conditionCode, it.temperature, it.precipitationProb) }

    /** TR-003 */
    @Transactional
    fun updateTrip(tripId: Long, request: TripUpdateRequest, owner: TripOwner? = null): TripResponse {
        val trip = lockActiveTrip(tripId)
        owner?.let { TripOwnership.verify(trip, it) }
        trip.updateInfo(
            title = requireNotNull(request.title).trim(),
            memo = request.memo?.trim()?.ifBlank { null },
        )
        return TripResponse.of(trip, regionRepository.findAllById(trip.regionCodes))
    }

    /** TR-004 Soft Delete. 하위 일정은 여행과 함께 보이지 않게 된다. */
    @Transactional
    fun deleteTrip(tripId: Long, owner: TripOwner? = null): CommonResultResponse {
        val trip = lockActiveTrip(tripId)
        owner?.let { TripOwnership.verify(trip, it) }
        trip.delete(Instant.now(clock))
        log.info("여행 삭제 | tripId={}", tripId)
        return CommonResultResponse(tripId)
    }

    private fun findActiveTrip(tripId: Long): Trip =
        tripRepository.findByIdAndDeletedAtIsNull(tripId) ?: throw BusinessException(ErrorCode.TRIP_NOT_FOUND)

    // 여행을 쓰기 전에 잠근다 (이슈 #67). Trip은 저장할 때 모든 열을 쓰므로, 안 잠그면 이름만 바꾸는 저장이
    // 그 사이 끝난 조건 변경을 옛 값으로 되돌린다
    private fun lockActiveTrip(tripId: Long): Trip =
        tripRepository.findActiveByIdForUpdate(tripId) ?: throw BusinessException(ErrorCode.TRIP_NOT_FOUND)

    // 여행 조건 변경은 일정이 만들어진 여행만 된다 (계획할 때와 적용할 때 모두 확인)
    private fun findCompletedTrip(tripId: Long): Trip = findActiveTrip(tripId).also(::requireCompleted)

    private fun requireCompleted(trip: Trip) {
        if (trip.status != TripStatus.COMPLETED) {
            throw BusinessException(ErrorCode.INVALID_REQUEST, "일정이 만들어진 여행만 조건을 바꿀 수 있습니다.")
        }
    }

    // 계획한 뒤 AI를 기다리는 사이 다른 조건 변경이 먼저 끝났으면 409 (이슈 #67).
    // 여행 행을 잠근 채 비교하고 쓰므로, 비교와 쓰기 사이에 다른 변경이 끼어들 수 없다
    private fun lockForConditionChange(tripId: Long, baseline: ConditionBaseline): Trip {
        val trip = lockActiveTrip(tripId)
        requireCompleted(trip)
        if (ConditionBaseline.of(trip) != baseline) throw BusinessException(ErrorCode.TRIP_CONDITIONS_CONFLICT)
        return trip
    }

    private fun Trip.schedulePlaceIds(): Map<Long, List<Long>> =
        schedules.associate { schedule -> schedule.id to schedule.places.map { it.id } }

    private fun validate(command: TripCreateCommand) {
        validatePeriod(command)
        validateTravelers(command)
    }

    private fun validatePeriod(command: TripCreateCommand) {
        val today = LocalDate.now(clock)
        val days = ChronoUnit.DAYS.between(command.startDate, command.endDate) + 1
        val error =
            when {
                command.startDate.isBefore(today) -> "출발일은 오늘($today) 이후여야 합니다."
                command.endDate.isBefore(command.startDate) -> "도착일은 출발일과 같거나 뒤여야 합니다."
                days > MAX_TRIP_DAYS -> "여행 기간은 최대 ${MAX_TRIP_DAYS}일입니다."
                else -> null
            }
        error?.let { throw BusinessException(ErrorCode.INVALID_REQUEST, it) }
    }

    private fun validateTravelers(command: TripCreateCommand) {
        val error =
            when {
                command.companionType == CompanionType.SOLO && command.travelerCount != 1 -> "혼자 여행은 인원이 1명이어야 합니다."
                command.companionType != CompanionType.SOLO && command.travelerCount < 2 -> "동행이 있으면 인원은 2명 이상이어야 합니다."
                else -> null
            }
        error?.let { throw BusinessException(ErrorCode.INVALID_REQUEST, it) }
    }

    private fun TripCreateRequest.toCommand(): TripCreateCommand = TripCreateCommand(
        regionCodes = requireNotNull(regionCodes).map { it.trim() }.distinct(),
        startDate = requireNotNull(startDate),
        endDate = requireNotNull(endDate),
        companionType = requireNotNull(companionType),
        travelerCount = requireNotNull(travelerCount),
        transport = requireNotNull(transport),
        themes = themes.orEmpty().distinct(),
        placesPerDay = placesPerDay ?: PlacesPerDay.NORMAL,
        startTime = startTime ?: StartTimeOption.NORMAL,
    )

    private fun AiSchedulePlace.placeIdAsLong(): Long? = placeId?.trim()?.toLongOrNull()

    // AI는 "HH:mm"으로 준다. 형식이 다르면 시각 없이 저장한다.
    private fun parseTime(value: String?): LocalTime? = value?.trim()?.let { text ->
        runCatching { LocalTime.parse(text, AI_TIME_FORMAT) }
            .recoverCatching { LocalTime.parse(text) }
            .getOrNull()
    }

    companion object {
        /** AI 서비스 상한 (TP_AI API_SPEC.md 3.2, DATABASE.md 4.8 ck_trip_period) */
        const val MAX_TRIP_DAYS = 14
        private const val TITLE_MAX_LENGTH = 100
        private val AI_TIME_FORMAT = DateTimeFormatter.ofPattern("H:mm")
        private val log = LoggerFactory.getLogger(TripCommandService::class.java)
    }
}

/** 검증을 마친 일정 생성 요청. regionCodes는 FE가 보낸 값 그대로다 (AI에 그대로 넘긴다). */
data class TripCreateCommand(
    val regionCodes: List<String>,
    val startDate: LocalDate,
    val endDate: LocalDate,
    val companionType: CompanionType,
    val travelerCount: Int,
    val transport: Transport,
    val themes: List<Theme>,
    val placesPerDay: PlacesPerDay,
    val startTime: StartTimeOption,
)

/** GENERATING으로 저장된 여행과 AI에 보낼 재료 */
data class GeneratingTrip(val tripId: Long, val command: TripCreateCommand, val forecasts: List<DailyForecast>)

data class DailyForecast(
    val date: LocalDate,
    val condition: WeatherCondition,
    val temperature: Double?,
    val precipitationProbability: Int?,
)

/** TR-001·여행 조건 변경(다시 만들기)이 AI에 보내는 일정 생성 요청 */
fun GeneratingTrip.toAiRequest(): AiScheduleRequest = AiScheduleRequest(
    regionCodes = command.regionCodes,
    startDate = command.startDate,
    endDate = command.endDate,
    companionType = command.companionType.name,
    travelerCount = command.travelerCount,
    transport = command.transport.name,
    themes = command.themes.map { it.name },
    placesPerDay = command.placesPerDay.name,
    startTime = command.startTime.name,
    dailyWeathers = forecasts.map {
        AiDailyWeather(it.date, it.condition.name, it.temperature, it.precipitationProbability)
    },
)

/**
 * TR-003 조건(이슈 #43): 지금 조건과 비교한 결과와, 다음 단계에 필요한 재료.
 * baseline·schedulePlaceIds는 계획할 때의 조건과 일차별 장소 행 ID다. 적용할 때 비교해 AI를 기다리는 사이
 * 바뀐 것을 알아본다 (이슈 #67).
 */
sealed interface ConditionChangePlan {
    val tripId: Long

    /** 바뀐 것이 없다 */
    data class Unchanged(override val tripId: Long) : ConditionChangePlan

    /** 지역·일자가 바뀌어 일정을 다시 만든다. regionCodes는 region_code로 푼 값 (trip_regions에 저장) */
    data class Regenerate(
        val generating: GeneratingTrip,
        val regionCodes: List<String>,
        val baseline: ConditionBaseline,
        val schedulePlaceIds: Map<Long, List<Long>>,
    ) : ConditionChangePlan {
        override val tripId: Long get() = generating.tripId
    }

    /** 동행·인원·이동수단만 바뀌어 추천 이유·동선 설명을 다시 쓴다 */
    data class Rewrite(
        override val tripId: Long,
        val companionType: CompanionType,
        val travelerCount: Int,
        val transport: Transport,
        val transportChanged: Boolean,
        val baseline: ConditionBaseline,
        val schedulePlaceIds: Map<Long, List<Long>>,
        val aiRequest: AiRewriteReasonsRequest,
    ) : ConditionChangePlan
}

/** 여행 조건 전부 (이슈 #67). 조건 변경을 계획할 때 담아 두고, 적용할 때 다르면 그 사이 다른 변경이 끝난 것이다 */
data class ConditionBaseline(
    val regionCodes: List<String>,
    val startDate: LocalDate,
    val endDate: LocalDate,
    val companionType: CompanionType,
    val travelerCount: Int,
    val transport: Transport,
) {
    companion object {
        fun of(trip: Trip) = ConditionBaseline(
            regionCodes = trip.regionCodes.toList(),
            startDate = trip.startDate,
            endDate = trip.endDate,
            companionType = trip.companionType,
            travelerCount = trip.travelerCount,
            transport = trip.transport,
        )
    }
}

/**
 * 문구 다시 쓰기 결과. allApplied: 모든 일차의 문구를 새 조건으로 썼는지.
 * refreshJobs: AI를 부르는 사이 다시 저장돼 새 조건으로 비동기로 다시 쓸 일차들 (커밋 뒤 호출하는 쪽이 부른다).
 */
data class ConditionRewriteResult(val allApplied: Boolean, val refreshJobs: List<DescriptionRefreshJob> = emptyList())
