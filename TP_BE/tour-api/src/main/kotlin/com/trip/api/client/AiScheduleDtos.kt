package com.trip.api.client

import com.fasterxml.jackson.annotation.JsonFormat
import com.fasterxml.jackson.annotation.JsonIgnoreProperties
import java.time.LocalDate

// AI 서비스 POST /api/v1/ai/schedule 요청·응답 (TP_AI API_SPEC.md 3장, 5.2)

/**
 * FE 일정 생성 요청 필드를 그대로 넘기고, 백엔드가 조회한 날씨만 붙인다.
 * 날짜는 AI(Pydantic date)가 받는 "YYYY-MM-DD" 문자열로 고정한다 (전역 Jackson 설정과 무관하게).
 */
data class AiScheduleRequest(
    val regionCodes: List<String>,
    @get:JsonFormat(shape = JsonFormat.Shape.STRING)
    val startDate: LocalDate,
    @get:JsonFormat(shape = JsonFormat.Shape.STRING)
    val endDate: LocalDate,
    val companionType: String,
    val travelerCount: Int,
    val transport: String,
    val themes: List<String>,
    val placesPerDay: String,
    val startTime: String,
    /** 예보가 있는 날짜만 담는다. 없는 날은 AI가 계절로 추론한다 (DATABASE.md 4.6) */
    val dailyWeathers: List<AiDailyWeather>,
)

data class AiDailyWeather(
    @get:JsonFormat(shape = JsonFormat.Shape.STRING)
    val date: LocalDate,
    val condition: String,
    val temp: Double?,
    val precipitationProbability: Int?,
)

@JsonIgnoreProperties(ignoreUnknown = true)
data class AiScheduleResponse(
    val tripName: String? = null,
    val weatherSummary: String? = null,
    val dailySchedules: List<AiDailySchedule>? = null,
)

@JsonIgnoreProperties(ignoreUnknown = true)
data class AiDailySchedule(
    val day: Int? = null,
    val date: String? = null,
    val weatherCondition: String? = null,
    /** 그날 동선 설명 1~2문장 (이슈 #30). AI가 아직 안 보내면 null */
    val routeDescription: String? = null,
    val places: List<AiSchedulePlace>? = null,
)

/** placeId는 숫자·문자열 어느 쪽으로 와도 문자열로 받는다. tour_places.id와 맞아야 저장된다. */
@JsonIgnoreProperties(ignoreUnknown = true)
data class AiSchedulePlace(
    val step: Int? = null,
    val placeId: String? = null,
    val placeName: String? = null,
    val startTime: String? = null,
    val endTime: String? = null,
    val reason: String? = null,
)

/** 하루 동선 최적화 요청 (TP_AI POST /api/v1/ai/optimize, 이슈 #42) */
data class AiOptimizeRequest(
    val transport: String,
    val pinFirst: Boolean = true,
    val places: List<AiOptimizePlaceInput>,
)

data class AiOptimizePlaceInput(
    val placeId: Long,
    val placeName: String,
    val latitude: Double,
    val longitude: Double,
    val fixed: Boolean = false,
)

@JsonIgnoreProperties(ignoreUnknown = true)
data class AiOptimizeResponse(
    val places: List<AiOptimizePlaceOutput> = emptyList(),
    val beforeTotalMoveMinutes: Int = 0,
    val beforeTotalDistanceMeters: Int = 0,
    val afterTotalMoveMinutes: Int = 0,
    val afterTotalDistanceMeters: Int = 0,
    val suggestion: String? = null,
)

@JsonIgnoreProperties(ignoreUnknown = true)
data class AiOptimizePlaceOutput(val step: Int, val placeId: Long, val placeName: String)

/** 일정 편집 장소 대체 추천 요청/응답 (TP_AI POST /api/v1/ai/alternatives, 이슈 #39) */
data class AiAlternativesRequest(
    val latitude: Double,
    val longitude: Double,
    val category: String? = null,
    val weatherCondition: String? = "SUNNY",
    val themes: List<String> = emptyList(),
    val excludePlaceIds: List<Long> = emptyList(),
    val radiusMeters: Int = 5000,
    val limit: Int = 10,
)

@JsonIgnoreProperties(ignoreUnknown = true)
data class AiAlternativePlaceResponse(
    val placeId: Long,
    val name: String,
    val category: String,
    val address: String? = null,
    val latitude: Double,
    val longitude: Double,
    val isIndoor: Boolean = false,
    val imageUrl: String? = null,
    val distanceMeters: Int,
    val reason: String? = null,
)

@JsonIgnoreProperties(ignoreUnknown = true)
data class AiAlternativesResponse(val places: List<AiAlternativePlaceResponse> = emptyList())

/** 편집 저장 후 동선 설명·추천 이유 재생성 요청/응답 (TP_AI POST /api/v1/ai/reasons, 이슈 #43, #46) */
data class AiRewriteReasonsRequest(
    val companionType: String,
    val travelerCount: Int,
    val transport: String,
    val themes: List<String> = emptyList(),
    val dailySchedules: List<AiRewriteDayInput>,
)

data class AiRewriteDayInput(
    val day: Int,
    val date: String? = null,
    val weatherCondition: String? = "SUNNY",
    val places: List<AiRewritePlaceInput>,
)

data class AiRewritePlaceInput(
    val step: Int,
    val placeId: Long,
    val placeName: String,
    val category: String? = null,
    val startTime: String? = null,
    val endTime: String? = null,
    val existingReason: String? = null,
)

@JsonIgnoreProperties(ignoreUnknown = true)
data class AiRewriteReasonsResponse(val dailySchedules: List<AiRewriteDayOutput> = emptyList())

@JsonIgnoreProperties(ignoreUnknown = true)
data class AiRewriteDayOutput(
    val day: Int,
    val routeDescription: String? = null,
    val places: List<AiRewritePlaceOutput> = emptyList(),
)

@JsonIgnoreProperties(ignoreUnknown = true)
data class AiRewritePlaceOutput(val step: Int, val placeId: Long, val reason: String? = null)
