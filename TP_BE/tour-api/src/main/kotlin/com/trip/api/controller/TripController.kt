package com.trip.api.controller

import com.trip.api.common.ApiResponse
import com.trip.api.dto.CommonResultResponse
import com.trip.api.dto.TripConditionsRequest
import com.trip.api.dto.TripConditionsResponse
import com.trip.api.dto.TripCreateRequest
import com.trip.api.dto.TripDetailResponse
import com.trip.api.dto.TripResponse
import com.trip.api.dto.TripSummaryResponse
import com.trip.api.dto.TripUpdateRequest
import com.trip.api.security.AuthPrincipal
import com.trip.api.service.TripCommandService
import com.trip.api.service.TripQueryService
import com.trip.api.service.TripService
import jakarta.validation.Valid
import org.springframework.security.core.annotation.AuthenticationPrincipal
import org.springframework.web.bind.annotation.DeleteMapping
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.PathVariable
import org.springframework.web.bind.annotation.PostMapping
import org.springframework.web.bind.annotation.PutMapping
import org.springframework.web.bind.annotation.RequestBody
import org.springframework.web.bind.annotation.RequestMapping
import org.springframework.web.bind.annotation.RestController

/** 여행 관리 API (BACKEND.md 3.1) */
@RestController
@RequestMapping("/api/v1/trips")
class TripController(
    private val tripService: TripService,
    private val tripQueryService: TripQueryService,
    private val tripCommandService: TripCommandService,
) {
    /** 내 여행 목록 조회 (E-24 불러오기, 이슈 #38). 로그인한 사용자의 여행만 최근 수정순으로 반환한다. */
    @GetMapping
    fun getMyTrips(@AuthenticationPrincipal principal: AuthPrincipal): ApiResponse<List<TripSummaryResponse>> =
        ApiResponse.success(tripQueryService.getMyTrips(principal.userId))

    /** TR-001 신규 여행 생성 및 AI 일정 자동 발급. 로그인 상태면 userId를 함께 저장한다. */
    @PostMapping
    suspend fun createTrip(
        @AuthenticationPrincipal principal: AuthPrincipal?,
        @Valid @RequestBody request: TripCreateRequest,
    ): ApiResponse<TripDetailResponse> = ApiResponse.success(
        tripService.createTripWithAiSchedule(request, principal?.userId),
        "여행 일정이 생성되었습니다.",
    )

    /** TR-002 여행 및 일정 상세 조회 */
    @GetMapping("/{id}")
    fun getTrip(@PathVariable id: Long): ApiResponse<TripDetailResponse> =
        ApiResponse.success(tripQueryService.getTripDetail(id))

    /** TR-003 여행 이름·메모 수정 */
    @PutMapping("/{id}")
    fun updateTrip(@PathVariable id: Long, @Valid @RequestBody request: TripUpdateRequest): ApiResponse<TripResponse> =
        ApiResponse.success(tripCommandService.updateTrip(id, request))

    /**
     * TR-003 조건 여행 조건 변경 (지역·일자·동행·인원·이동수단, 이슈 #43).
     * 지역·일자가 바뀌면 AI로 일정을 다시 만들어 TR-001처럼 오래 걸릴 수 있다 (suspend).
     */
    @PutMapping("/{id}/conditions")
    suspend fun updateConditions(
        @PathVariable id: Long,
        @Valid @RequestBody request: TripConditionsRequest,
    ): ApiResponse<TripConditionsResponse> =
        ApiResponse.success(tripService.updateConditions(id, request), "여행 조건을 바꿨습니다.")

    /** TR-004 여행 삭제 (Soft Delete) */
    @DeleteMapping("/{id}")
    fun deleteTrip(@PathVariable id: Long): ApiResponse<CommonResultResponse> =
        ApiResponse.success(tripCommandService.deleteTrip(id), "여행이 삭제되었습니다.")
}
