package com.trip.api.dto

import com.fasterxml.jackson.annotation.JsonProperty
import com.fasterxml.jackson.annotation.JsonUnwrapped
import com.trip.api.common.KST
import com.trip.core.domain.place.Category
import com.trip.core.domain.region.Region
import com.trip.core.domain.schedule.MoveSource
import com.trip.core.domain.schedule.Schedule
import com.trip.core.domain.schedule.SchedulePlace
import com.trip.core.domain.schedule.ScheduleStop
import com.trip.core.domain.trip.CompanionType
import com.trip.core.domain.trip.PlacesPerDay
import com.trip.core.domain.trip.StartTimeOption
import com.trip.core.domain.trip.Theme
import com.trip.core.domain.trip.Transport
import com.trip.core.domain.trip.Trip
import com.trip.core.domain.trip.TripStatus
import com.trip.core.domain.weather.WeatherCondition
import jakarta.validation.constraints.Max
import jakarta.validation.constraints.Min
import jakarta.validation.constraints.NotBlank
import jakarta.validation.constraints.NotEmpty
import jakarta.validation.constraints.NotNull
import jakarta.validation.constraints.Size
import java.time.Duration
import java.time.LocalDate
import java.time.LocalTime
import java.time.OffsetDateTime
import java.time.temporal.ChronoUnit

/**
 * TR-001 일정 생성 요청. 필드와 코드값은 FE·AI 일정 생성 요청 초안을 따른다 (DATABASE.md 3장).
 * 값이 빠졌을 때 검증 메시지를 돌려주려고 모두 nullable로 받는다.
 */
data class TripCreateRequest(
    // 지역은 여러 개 고를 수 있고 첫 지역이 대표 지역이다. 한 지역을 코드 여러 개로 보내도 된다 (전남광주 ["38", "5"])
    @field:NotEmpty(message = "지역을 선택해 주세요.")
    @field:Size(max = 5, message = "지역 코드는 5개까지 보낼 수 있습니다.")
    val regionCodes: List<String>? = null,
    @field:NotNull(message = "출발일을 입력해 주세요.")
    val startDate: LocalDate? = null,
    @field:NotNull(message = "도착일을 입력해 주세요.")
    val endDate: LocalDate? = null,
    @field:NotNull(message = "동행 유형을 선택해 주세요.")
    val companionType: CompanionType? = null,
    @field:NotNull(message = "인원을 입력해 주세요.")
    @field:Min(value = 1, message = "인원은 1명 이상이어야 합니다.")
    @field:Max(value = 100, message = "인원은 100명 이하여야 합니다.")
    val travelerCount: Int? = null,
    @field:NotNull(message = "이동수단을 선택해 주세요.")
    val transport: Transport? = null,
    @field:Size(max = 3, message = "취향은 최대 3개까지 고를 수 있습니다.")
    val themes: List<Theme>? = null,
    val placesPerDay: PlacesPerDay? = null,
    val startTime: StartTimeOption? = null,
)

/** TR-003 여행 기본 정보 수정 */
data class TripUpdateRequest(
    @field:NotBlank(message = "여행 이름을 입력해 주세요.")
    @field:Size(max = 100, message = "여행 이름은 100자 이하로 입력해 주세요.")
    val title: String? = null,
    @field:Size(max = 2000, message = "메모는 2000자 이하로 입력해 주세요.")
    val memo: String? = null,
)

/**
 * TR-003 조건: 여행 조건 변경 (이슈 #43). 바꾸지 않는 값도 지금 값으로 통째로 보낸다 (검증은 TR-001과 같다).
 * 취향·하루 장소 수·시작 시각은 이 API로 바꾸지 않는다.
 */
data class TripConditionsRequest(
    @field:NotEmpty(message = "지역을 선택해 주세요.")
    @field:Size(max = 5, message = "지역 코드는 5개까지 보낼 수 있습니다.")
    val regionCodes: List<String>? = null,
    @field:NotNull(message = "출발일을 입력해 주세요.")
    val startDate: LocalDate? = null,
    @field:NotNull(message = "도착일을 입력해 주세요.")
    val endDate: LocalDate? = null,
    @field:NotNull(message = "동행 유형을 선택해 주세요.")
    val companionType: CompanionType? = null,
    @field:NotNull(message = "인원을 입력해 주세요.")
    @field:Min(value = 1, message = "인원은 1명 이상이어야 합니다.")
    @field:Max(value = 100, message = "인원은 100명 이하여야 합니다.")
    val travelerCount: Int? = null,
    @field:NotNull(message = "이동수단을 선택해 주세요.")
    val transport: Transport? = null,
)

/** 여행 조건 변경으로 일어난 일 */
enum class TripConditionChange {
    /** 지역·일자가 바뀌어 일정을 다시 만들었다 (일차·장소 ID가 새로 생긴다) */
    REGENERATED,

    /** 동행·인원·이동수단만 바뀌어 장소·순서는 두고 추천 이유·동선 설명을 다시 썼다 (이동수단이 바뀌면 이동 정보도) */
    REWRITTEN,

    /** 바뀐 것이 없다 */
    UNCHANGED,
}

/**
 * TR-003 조건 응답: TR-002 여행 상세에 무엇을 했는지를 붙인다.
 * descriptionsRefreshed: 추천 이유·동선 설명을 새 조건으로 다시 썼는가. REWRITTEN인데 false면 AI가 실패했거나
 * 그 사이 편집된 일차가 있어 일부 문구가 옛 조건 그대로다 (조건과 이동 정보는 바뀌었다).
 */
data class TripConditionsResponse(
    val change: TripConditionChange,
    val descriptionsRefreshed: Boolean,
    @get:JsonUnwrapped
    val detail: TripDetailResponse,
)

/** 내 여행 목록 항목 응답 (GET /api/v1/trips, 이슈 #38, FE tripListApi.js 규격) */
data class TripSummaryResponse(
    val tripId: Long,
    val title: String?,
    val status: TripStatus,
    val regionNames: List<String>,
    val startDate: LocalDate,
    val endDate: LocalDate,
    val dayCount: Int,
    val createdAt: OffsetDateTime,
    val updatedAt: OffsetDateTime,
) {
    companion object {
        fun of(trip: Trip, regionNameByCode: Map<String, String>): TripSummaryResponse = TripSummaryResponse(
            tripId = trip.id,
            title = trip.title,
            status = trip.status,
            regionNames = trip.regionCodes.mapNotNull { regionNameByCode[it] },
            startDate = trip.startDate,
            endDate = trip.endDate,
            dayCount = ChronoUnit.DAYS.between(trip.startDate, trip.endDate).toInt() + 1,
            createdAt = trip.createdAt.atZone(KST).toOffsetDateTime(),
            updatedAt = trip.updatedAt.atZone(KST).toOffsetDateTime(),
        )
    }
}

/** TR-003 응답, 그리고 TR-001·TR-002 응답의 여행 정보 부분 */
data class TripResponse(
    val tripId: Long,
    val title: String?,
    val status: TripStatus,
    val regionCode: String,
    val regionName: String?,
    val regions: List<TripRegionResponse>,
    val startDate: LocalDate,
    val endDate: LocalDate,
    val companionType: CompanionType,
    val travelerCount: Int,
    val transport: Transport,
    val themes: List<Theme>,
    val placesPerDay: PlacesPerDay,
    val startTime: StartTimeOption,
    val weatherSummary: String?,
    val memo: String?,
    val createdAt: OffsetDateTime,
) {
    companion object {
        /** regions: trip.regionCodes의 region 행 (순서는 상관없음) */
        fun of(trip: Trip, regions: Collection<Region>): TripResponse {
            val names = regions.associate { it.regionCode to it.name }
            return TripResponse(
                tripId = trip.id,
                title = trip.title,
                status = trip.status,
                regionCode = trip.regionCode,
                regionName = names[trip.regionCode],
                regions = trip.regionCodes.map { TripRegionResponse(it, names[it]) },
                startDate = trip.startDate,
                endDate = trip.endDate,
                companionType = trip.companionType,
                travelerCount = trip.travelerCount,
                transport = trip.transport,
                themes = trip.themes,
                placesPerDay = trip.placesPerDay,
                startTime = trip.startTime,
                weatherSummary = trip.weatherSummary,
                memo = trip.memo,
                createdAt = trip.createdAt.atZone(KST).toOffsetDateTime(),
            )
        }
    }
}

/** 여행 지역 하나 (DATABASE.md 4.14). 첫 번째가 대표 지역이다. */
data class TripRegionResponse(val regionCode: String, val regionName: String?)

/** TR-001·TR-002 응답: 여행 정보 + 일자별 일정 (JSON에서는 여행 정보 필드가 같은 단계에 펼쳐진다) */
data class TripDetailResponse(
    @get:JsonUnwrapped
    val trip: TripResponse,
    val dailySchedules: List<DailyScheduleResponse>,
) {
    companion object {
        fun of(trip: Trip, regions: Collection<Region>): TripDetailResponse =
            TripDetailResponse(TripResponse.of(trip, regions), trip.schedules.map(DailyScheduleResponse::of))
    }
}

data class DailyScheduleResponse(
    val scheduleId: Long,
    val dayNumber: Int,
    val date: LocalDate,
    val weatherCondition: WeatherCondition?,
    val temperature: Double?,
    val precipitationProbability: Int?,
    /** AI 동선 설명 (이슈 #30). 편집으로 방문 순서가 바뀌었거나 AI가 주지 않았으면 null */
    val routeDescription: String?,
    /** 그날 구간 이동 합계 (이슈 #27). 구간이 없거나 하나라도 계산되지 않았으면 null */
    val totalMoveMinutes: Int? = null,
    val totalDistanceMeters: Int? = null,
    val places: List<SchedulePlaceResponse>,
) {
    companion object {
        fun of(schedule: Schedule): DailyScheduleResponse =
            build(schedule, schedule.places, schedule.routeDescription) { stop -> (stop as SchedulePlace).memo }

        /**
         * 일정 원본(TR-001로 AI가 처음 만든 일정, 이슈 #45). 날씨는 일정과 같고, 장소·시각·추천 이유·이동 정보·동선 설명은 원본 값이다.
         * 메모는 사용자 기록이라 원본에 없다. 지금 일정에서 같은 장소의 메모를 넣어, 원본으로 되돌려 저장해도 메모가 지워지지 않게 한다.
         */
        fun original(schedule: Schedule): DailyScheduleResponse {
            val memoByPlaceId =
                schedule.places
                    .filter { it.memo != null }
                    .groupBy { it.place.id }
                    .mapValues { (_, places) -> places.first().memo }
            return build(schedule, schedule.originalPlaces, schedule.originalRouteDescription) { stop ->
                memoByPlaceId[stop.place.id]
            }
        }

        private fun build(
            schedule: Schedule,
            stops: List<ScheduleStop>,
            routeDescription: String?,
            memoOf: (ScheduleStop) -> String?,
        ): DailyScheduleResponse {
            val places = stops.mapIndexed { index, stop ->
                SchedulePlaceResponse.of(stop, memoOf(stop), isLast = index == stops.lastIndex)
            }
            // 합계는 저장하지 않고 구간을 더한다. 일부만 있으면 실제보다 작게 보이므로 비워 둔다.
            val moves = places.dropLast(1).mapNotNull { it.moveToNext }
            val complete = places.size >= 2 && moves.size == places.size - 1
            return DailyScheduleResponse(
                scheduleId = schedule.id,
                dayNumber = schedule.dayNumber,
                date = schedule.scheduleDate,
                weatherCondition = schedule.weatherCondition,
                temperature = schedule.temperature,
                precipitationProbability = schedule.precipitationProb,
                routeDescription = routeDescription,
                totalMoveMinutes = if (complete) moves.sumOf { it.durationMinutes } else null,
                totalDistanceMeters = if (complete) moves.sumOf { it.distanceMeters } else null,
                places = places,
            )
        }
    }
}

data class SchedulePlaceResponse(
    val step: Int,
    val placeId: Long,
    val placeName: String,
    val category: Category,
    @get:JsonProperty("isIndoor")
    val isIndoor: Boolean,
    val address: String?,
    val imageUrl: String?,
    val latitude: Double,
    val longitude: Double,
    val startTime: LocalTime?,
    val endTime: LocalTime?,
    val stayTimeMinutes: Int?,
    val reason: String?,
    /** 사용자가 쓴 장소 메모 (이슈 #28). 공유 화면에서는 null */
    val memo: String?,
    /** 다음 장소까지 이동 (이슈 #27). 그날 마지막 장소와 아직 계산하지 않은 장소는 null */
    val moveToNext: MoveToNextResponse? = null,
) {
    companion object {
        fun of(stop: ScheduleStop, memo: String?, isLast: Boolean): SchedulePlaceResponse {
            val place = stop.place
            return SchedulePlaceResponse(
                step = stop.visitOrder,
                placeId = place.id,
                placeName = place.name,
                category = place.category,
                isIndoor = place.indoor,
                address = place.address,
                imageUrl = place.imageUrl,
                latitude = place.latitude,
                longitude = place.longitude,
                startTime = stop.startTime,
                endTime = stop.endTime,
                stayTimeMinutes = stayMinutes(stop.startTime, stop.endTime),
                reason = stop.reason,
                memo = memo,
                moveToNext = if (isLast) null else MoveToNextResponse.of(stop),
            )
        }

        // DATABASE.md 4.10: 체류 시간은 따로 저장하지 않고 end_time - start_time 으로 계산
        private fun stayMinutes(start: LocalTime?, end: LocalTime?): Int? =
            if (start != null && end != null && !end.isBefore(start)) {
                Duration.between(start, end).toMinutes().toInt()
            } else {
                null
            }
    }
}

/**
 * 다음 장소까지 이동 (decisions/0018). 여행의 이동수단 기준이다.
 * source: KAKAO(카카오 길찾기: 자동차는 카카오모빌리티, 대중교통·도보는 카카오맵) / ESTIMATE(쓸 수 없을 때 직선거리 기반 추정)
 */
data class MoveToNextResponse(
    val durationMinutes: Int,
    val distanceMeters: Int,
    val source: MoveSource,
    val backtrack: Boolean = false,
) {
    companion object {
        fun of(stop: ScheduleStop): MoveToNextResponse? {
            val minutes = stop.moveDurationMinutes ?: return null
            val meters = stop.moveDistanceMeters ?: return null
            val source = stop.moveSource ?: return null
            return MoveToNextResponse(minutes, meters, source)
        }
    }
}

/** TR-004 등 처리 결과 */
data class CommonResultResponse(val id: Long, val result: Boolean = true)
