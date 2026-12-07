package com.trip.api.controller

import com.trip.api.common.ApiResponse
import com.trip.api.dto.PlaceSummaryResponse
import com.trip.api.dto.ScheduleResponse
import com.trip.api.dto.ScheduleSaveRequest
import com.trip.api.dto.ShareCreateRequest
import com.trip.api.dto.ShareCreateResponse
import com.trip.api.service.ExportFile
import com.trip.api.service.ExportService
import com.trip.api.service.ScheduleService
import com.trip.api.service.ShareService
import com.trip.core.domain.place.Category
import jakarta.validation.Valid
import jakarta.validation.constraints.Max
import jakarta.validation.constraints.Min
import org.springframework.http.ContentDisposition
import org.springframework.http.HttpHeaders
import org.springframework.http.ResponseEntity
import org.springframework.validation.annotation.Validated
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.PathVariable
import org.springframework.web.bind.annotation.PostMapping
import org.springframework.web.bind.annotation.RequestBody
import org.springframework.web.bind.annotation.RequestMapping
import org.springframework.web.bind.annotation.RequestParam
import org.springframework.web.bind.annotation.RestController
import java.nio.charset.StandardCharsets

/** 일정 및 내보내기 API (BACKEND.md 3.2) */
@Validated
@RestController
@RequestMapping("/api/v1/schedules")
class ScheduleController(
    private val scheduleService: ScheduleService,
    private val shareService: ShareService,
    private val exportService: ExportService,
) {
    /** PLAN-001 수동 편집된 일정 저장 */
    @PostMapping
    fun saveSchedule(@Valid @RequestBody request: ScheduleSaveRequest): ApiResponse<ScheduleResponse> =
        ApiResponse.success(scheduleService.saveSchedule(request), "일정이 저장되었습니다.")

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
    ): ApiResponse<List<PlaceSummaryResponse>> = ApiResponse.success(
        scheduleService.findAlternatives(id, placeId, lat, lng, category, radiusMeter, size),
    )

    /** PLAN-002 읽기 전용 공유 URL 생성 */
    @PostMapping("/share")
    fun createShare(@Valid @RequestBody request: ShareCreateRequest): ApiResponse<ShareCreateResponse> =
        ApiResponse.success(shareService.createShare(request))

    /** PLAN-003 엑셀 다운로드 (ApiResponse로 감싸지 않고 파일을 그대로 보낸다) */
    @GetMapping("/{id}/export/excel")
    fun exportExcel(@PathVariable id: Long): ResponseEntity<ByteArray> = exportService.exportExcel(id).toResponse()

    /** PLAN-004 PDF 다운로드 */
    @GetMapping("/{id}/export/pdf")
    fun exportPdf(@PathVariable id: Long): ResponseEntity<ByteArray> = exportService.exportPdf(id).toResponse()

    private fun ExportFile.toResponse(): ResponseEntity<ByteArray> = ResponseEntity
        .ok()
        .contentType(mediaType)
        .header(
            HttpHeaders.CONTENT_DISPOSITION,
            ContentDisposition.attachment().filename(fileName, StandardCharsets.UTF_8).build().toString(),
        ).body(bytes)
}
