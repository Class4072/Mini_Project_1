package com.trip.api.support

import org.springframework.jdbc.core.JdbcTemplate
import java.time.LocalDate
import java.util.UUID

/** 배치가 채우는 테이블(지역·장소·날씨)에 테스트 데이터를 넣는다 */
class Fixtures(private val jdbc: JdbcTemplate) {
    fun truncateAll() {
        jdbc.execute(
            "TRUNCATE trip_shares, trip_regions, schedule_places, schedules, trips, users, weather_forecast, " +
                "tour_place_images, tour_place_details, tour_embeddings, tour_places, region RESTART IDENTITY CASCADE",
        )
    }

    fun region(
        code: String,
        name: String,
        level: String = "SIDO",
        parent: String? = null,
        tourAreaCode: String? = null,
    ) {
        jdbc.update(
            "INSERT INTO region (region_code, name, level, parent_code, tour_area_code) VALUES (?, ?, ?, ?, ?)",
            code,
            name,
            level,
            parent,
            tourAreaCode,
        )
    }

    fun place(
        name: String,
        regionCode: String,
        category: String = "TOUR_SPOT",
        latitude: Double = 35.1587,
        longitude: Double = 129.1604,
        indoor: Boolean = false,
        deleted: Boolean = false,
        address: String? = null,
    ): Long = requireNotNull(
        jdbc.queryForObject(
            "INSERT INTO tour_places (content_id, content_type_id, name, category, region_code, address, " +
                "latitude, longitude, is_indoor, is_deleted) VALUES (?, '12', ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id",
            Long::class.java,
            UUID.randomUUID().toString(),
            name,
            category,
            regionCode,
            address,
            latitude,
            longitude,
            indoor,
            deleted,
        ),
    )

    fun weather(
        regionCode: String,
        date: LocalDate,
        condition: String,
        temperature: Double?,
        precipitationProb: Int?,
    ) {
        jdbc.update(
            "INSERT INTO weather_forecast " +
                "(region_code, forecast_date, condition_code, temperature, precipitation_prob, source) " +
                "VALUES (?, ?, ?, ?, ?, 'SHORT')",
            regionCode,
            date,
            condition,
            temperature,
            precipitationProb,
        )
    }

    fun tripStatuses(): List<String> = jdbc.queryForList("SELECT status FROM trips ORDER BY id", String::class.java)

    fun isSoftDeleted(tripId: Long): Boolean =
        jdbc.queryForObject("SELECT deleted_at IS NOT NULL FROM trips WHERE id = ?", Boolean::class.java, tripId) ==
            true

    fun count(table: String): Int = jdbc.queryForObject("SELECT count(*) FROM $table", Int::class.java) ?: 0

    /** 방문 장소의 다음 장소까지 이동 정보를 직접 바꾼다 (값을 옮겼는지 다시 계산했는지 구분하는 테스트용) */
    fun setMove(scheduleId: Long, visitOrder: Int, meters: Int, minutes: Int, source: String) {
        jdbc.update(
            "UPDATE schedule_places SET move_distance_meters = ?, move_duration_minutes = ?, move_source = ? " +
                "WHERE schedule_id = ? AND visit_order = ?",
            meters,
            minutes,
            source,
            scheduleId,
            visitOrder,
        )
    }

    /** 일정 원본의 이동 정보를 직접 바꾼다 (원본 값을 되살렸는지 다시 계산했는지 구분하는 테스트용) */
    fun setOriginalMove(scheduleId: Long, visitOrder: Int, meters: Int, minutes: Int, source: String) {
        jdbc.update(
            "UPDATE schedule_original_places " +
                "SET move_distance_meters = ?, move_duration_minutes = ?, move_source = ? " +
                "WHERE schedule_id = ? AND visit_order = ?",
            meters,
            minutes,
            source,
            scheduleId,
            visitOrder,
        )
    }

    /** 일정의 장소 행 ID (방문 순서대로) */
    fun schedulePlaceIds(scheduleId: Long): List<Long> = jdbc.queryForList(
        "SELECT id FROM schedule_places WHERE schedule_id = ? ORDER BY visit_order",
        Long::class.java,
        scheduleId,
    )

    /** 지금 일정의 동선 설명을 직접 바꾼다 (원본과 다른 설명을 만들어 두는 테스트용) */
    fun setRouteDescription(scheduleId: Long, description: String) {
        jdbc.update("UPDATE schedules SET route_description = ? WHERE id = ?", description, scheduleId)
    }

    /** V6 전에 만든 일정처럼 원본을 없앤다 */
    fun removeOriginal(scheduleId: Long) {
        jdbc.update("DELETE FROM schedule_original_places WHERE schedule_id = ?", scheduleId)
        jdbc.update(
            "UPDATE schedules SET original_saved_at = NULL, original_route_description = NULL WHERE id = ?",
            scheduleId,
        )
    }

    /** V5 전에 만든 일정처럼 이동 정보를 비운다 */
    fun clearMoves(scheduleId: Long) {
        jdbc.update(
            "UPDATE schedule_places " +
                "SET move_distance_meters = NULL, move_duration_minutes = NULL, move_source = NULL " +
                "WHERE schedule_id = ?",
            scheduleId,
        )
    }
}
