package com.trip.api.controller

import com.trip.api.common.ApiResponse
import com.trip.api.dto.PlaceSummaryResponse
import com.trip.api.dto.ScheduleOptimizeRequest
import com.trip.api.dto.ScheduleOptimizeResponse
import com.trip.api.dto.ScheduleResponse
import com.trip.api.dto.ScheduleSaveRequest
import com.trip.api.dto.ShareCreateRequest
import com.trip.api.dto.ShareCreateResponse
import com.trip.api.security.AuthPrincipal
import com.trip.api.security.GuestTokenManager
import com.trip.api.security.TripOwner
import com.trip.api.service.ExportFile
import com.trip.api.service.ExportService
import com.trip.api.service.ScheduleService
import com.trip.api.service.ShareService
import com.trip.core.domain.place.Category
import jakarta.servlet.http.HttpServletRequest
import jakarta.validation.Valid
import jakarta.validation.constraints.Max
import jakarta.validation.constraints.Min
import org.springframework.http.ContentDisposition
import org.springframework.http.HttpHeaders
import org.springframework.http.ResponseEntity
import org.springframework.security.core.annotation.AuthenticationPrincipal
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.PathVariable
import org.springframework.web.bind.annotation.PostMapping
import org.springframework.web.bind.annotation.RequestBody
import org.springframework.web.bind.annotation.RequestMapping
import org.springframework.web.bind.annotation.RequestParam
import org.springframework.web.bind.annotation.RestController
import java.nio.charset.StandardCharsets

/**
 * 일정 및 내보내기 API (BACKEND.md 3.2).
 * 파라미터 검증(@Min 등)은 Spring MVC 내장 검증으로 400을 낸다. 클래스에 @Validated를 붙이면 내장 검증이 꺼지고
 * AOP 검증(ConstraintViolationException → 500)으로 바뀌므로 붙이지 않는다 (이슈 #61).
 */
@RestController
@RequestMapping("/api/v1/schedules")
class ScheduleController(
    private val scheduleService: ScheduleService,
    private val shareService: ShareService,
    private val exportService: ExportService,
    private val guestTokenManager: GuestTokenManager,
) {
    /** PLAN-001 수동 편집된 일정 저장. 구간 이동 정보를 다시 계산하는 동안(길찾기) 요청 스레드를 놓아준다 (suspend). */
    @PostMapping
    suspend fun saveSchedule(
        @Valid @RequestBody request: ScheduleSaveRequest,
        @AuthenticationPrincipal principal: AuthPrincipal?,
        httpRequest: HttpServletRequest,
    ): ApiResponse<ScheduleResponse> =
        ApiResponse.success(scheduleService.saveSchedule(request, owner(principal, httpRequest)), "일정이 저장되었습니다.")

    /** PLAN-001 편집 미리보기: 저장하지 않고 이동 정보·방문 시각을 다시 계산한다 (이슈 #41) */
    @PostMapping("/preview")
    suspend fun previewSchedule(
        @Valid @RequestBody request: ScheduleSaveRequest,
        @AuthenticationPrincipal principal: AuthPrincipal?,
        httpRequest: HttpServletRequest,
    ): ApiResponse<ScheduleResponse> =
        ApiResponse.success(scheduleService.previewSchedule(request, owner(principal, httpRequest)))

    /** 하루 일정 동선 최적화 제안 (저장하지 않음, 이슈 #42) */
    @PostMapping("/{id}/optimize")
    suspend fun optimizeSchedule(
        @PathVariable id: Long,
        @Valid @RequestBody(required = false) request: ScheduleOptimizeRequest? = null,
        @AuthenticationPrincipal principal: AuthPrincipal?,
        httpRequest: HttpServletRequest,
    ): ApiResponse<ScheduleOptimizeResponse> = ApiResponse.success(
        scheduleService.optimizeSchedule(id, request ?: ScheduleOptimizeRequest(), owner(principal, httpRequest)),
    )

    /** E-23 일정 편집 장소 대체 추천 (PlaceSummaryResponse 호환, 이슈 #39) */
    @GetMapping("/{id}/alternatives")
    suspend fun findAlternatives(
        @PathVariable id: Long,
        @RequestParam(required = false) placeId: Long? = null,
        @RequestParam(required = false) lat: Double? = null,
        @RequestParam(required = false) lng: Double? = null,
        @RequestParam(required = false) category: Category? = null,
        @RequestParam(defaultValue = "5000")
        @Min(100, message = "반경은 100m 이상이어야 합니다.")
        @Max(20000, message = "반경은 20km 이하이어야 합니다.")
        radiusMeter: Int = 5000,
        @RequestParam(defaultValue = "10")
        @Min(1, message = "조회 개수는 1개 이상이어야 합니다.")
        @Max(30, message = "조회 개수는 최대 30개까지입니다.")
        size: Int = 10,
        @AuthenticationPrincipal principal: AuthPrincipal?,
        httpRequest: HttpServletRequest,
    ): ApiResponse<List<PlaceSummaryResponse>> = ApiResponse.success(
        scheduleService.findAlternatives(
            id,
            placeId,
            lat,
            lng,
            category,
            radiusMeter,
            size,
            owner(principal, httpRequest),
        ),
    )

    /** PLAN-001 원본: TR-001로 AI가 처음 만든 일정. 편집 화면 [처음 일정으로 되돌리기]의 기준 (이슈 #45) */
    @GetMapping("/{scheduleId}/original")
    fun getOriginalSchedule(
        @PathVariable scheduleId: Long,
        @AuthenticationPrincipal principal: AuthPrincipal?,
        httpRequest: HttpServletRequest,
    ): ApiResponse<ScheduleResponse> =
        ApiResponse.success(scheduleService.getOriginalSchedule(scheduleId, owner(principal, httpRequest)))

    /** PLAN-002 읽기 전용 공유 URL 생성 */
    @PostMapping("/share")
    fun createShare(
        @Valid @RequestBody request: ShareCreateRequest,
        @AuthenticationPrincipal principal: AuthPrincipal?,
        httpRequest: HttpServletRequest,
    ): ApiResponse<ShareCreateResponse> =
        ApiResponse.success(shareService.createShare(request, owner(principal, httpRequest)))

    /** PLAN-003 엑셀 다운로드 (ApiResponse로 감싸지 않고 파일을 그대로 보낸다) */
    @GetMapping("/{id}/export/excel")
    fun exportExcel(
        @PathVariable id: Long,
        @AuthenticationPrincipal principal: AuthPrincipal?,
        httpRequest: HttpServletRequest,
    ): ResponseEntity<ByteArray> = exportService.exportExcel(id, owner(principal, httpRequest)).toResponse()

    /** PLAN-004 PDF 다운로드 */
    @GetMapping("/{id}/export/pdf")
    fun exportPdf(
        @PathVariable id: Long,
        @AuthenticationPrincipal principal: AuthPrincipal?,
        httpRequest: HttpServletRequest,
    ): ResponseEntity<ByteArray> = exportService.exportPdf(id, owner(principal, httpRequest)).toResponse()

    private fun owner(principal: AuthPrincipal?, request: HttpServletRequest): TripOwner =
        TripOwner(userId = principal?.userId, guestId = guestTokenManager.extractGuestId(request))

    private fun ExportFile.toResponse(): ResponseEntity<ByteArray> = ResponseEntity
        .ok()
        .contentType(mediaType)
        .header(
            HttpHeaders.CONTENT_DISPOSITION,
            ContentDisposition.attachment().filename(fileName, StandardCharsets.UTF_8).build().toString(),
        ).body(bytes)
}
