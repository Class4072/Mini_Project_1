package com.trip.core.domain.schedule

import com.trip.core.domain.place.TourPlace
import com.trip.core.domain.trip.Trip
import com.trip.core.domain.weather.WeatherCondition
import jakarta.persistence.CascadeType
import jakarta.persistence.Column
import jakarta.persistence.Entity
import jakarta.persistence.EnumType
import jakarta.persistence.Enumerated
import jakarta.persistence.FetchType
import jakarta.persistence.GeneratedValue
import jakarta.persistence.GenerationType
import jakarta.persistence.Id
import jakarta.persistence.JoinColumn
import jakarta.persistence.ManyToOne
import jakarta.persistence.OneToMany
import jakarta.persistence.OrderBy
import jakarta.persistence.Table
import org.hibernate.annotations.JdbcTypeCode
import org.hibernate.type.SqlTypes
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime

/**
 * 일자별 일정 (DATABASE.md 4.9).
 * 날씨는 일정을 만든 시점의 값을 복사해 둔다 (AI가 어떤 날씨를 보고 짰는지 남기기 위해).
 */
@Entity
@Table(name = "schedules")
class Schedule(
    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "trip_id", nullable = false)
    val trip: Trip,
    @JdbcTypeCode(SqlTypes.SMALLINT)
    @Column(name = "day_number", nullable = false)
    val dayNumber: Int,
    @Column(name = "schedule_date", nullable = false)
    val scheduleDate: LocalDate,
    @Enumerated(EnumType.STRING)
    @Column(name = "weather_condition")
    val weatherCondition: WeatherCondition?,
    @Column(name = "temperature")
    val temperature: Double?,
    @Column(name = "precipitation_prob")
    val precipitationProb: Int?,
    routeDescription: String? = null,
) {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    var id: Long = 0L
        protected set

    /** AI가 쓴 그날 동선 설명 (V4). 방문 장소나 순서가 바뀌면 맞지 않으므로 비운다. */
    @Column(name = "route_description")
    var routeDescription: String? = routeDescription
        protected set

    @OneToMany(mappedBy = "schedule", cascade = [CascadeType.ALL], orphanRemoval = true)
    @OrderBy("visitOrder ASC")
    private val _places: MutableList<SchedulePlace> = mutableListOf()

    val places: List<SchedulePlace>
        get() = _places

    // ---- 원본: TR-001로 AI가 처음 만든 일정 (V6, 이슈 #45). PLAN-001로 덮어써도 바뀌지 않는다 ----

    /** 원본을 보관한 시각. null이면 원본이 없는 일정이다 (V6 전에 만든 일정) */
    @Column(name = "original_saved_at")
    var originalSavedAt: Instant? = null
        protected set

    /** 원본의 AI 동선 설명 */
    @Column(name = "original_route_description")
    var originalRouteDescription: String? = null
        protected set

    @OneToMany(mappedBy = "schedule", cascade = [CascadeType.ALL])
    @OrderBy("visitOrder ASC")
    private val _originalPlaces: MutableList<ScheduleOriginalPlace> = mutableListOf()

    val originalPlaces: List<ScheduleOriginalPlace>
        get() = _originalPlaces

    val hasOriginal: Boolean
        get() = originalSavedAt != null

    /** 방문 순서(visit_order)는 넣은 순서대로 1부터 매긴다 */
    fun addPlace(place: TourPlace, startTime: LocalTime?, endTime: LocalTime?, reason: String?, memo: String? = null) {
        _places.add(SchedulePlace(this, place, _places.size + 1, startTime, endTime, reason, memo))
    }

    fun clearPlaces() {
        _places.clear()
    }

    fun clearRouteDescription() {
        routeDescription = null
    }

    fun updateRouteDescription(description: String?) {
        routeDescription = description
    }

    /** 지금 장소 목록과 동선 설명을 원본으로 보관한다 (TR-001에서 한 번). 이미 원본이 있으면 그대로 둔다. */
    fun keepAsOriginal(savedAt: Instant) {
        if (hasOriginal) return
        originalSavedAt = savedAt
        originalRouteDescription = routeDescription
        _places.forEach {
            _originalPlaces.add(
                ScheduleOriginalPlace(this, it.place, it.visitOrder, it.startTime, it.endTime, it.reason),
            )
        }
    }

    /** 여행 조건 변경(이슈 #43)으로 원본과 같은 순서의 동선 설명을 다시 쓰면 원본 설명도 새 조건 것으로 바꾼다 */
    fun updateOriginalRouteDescription(description: String?) {
        if (hasOriginal) originalRouteDescription = description
    }

    /** 방문 장소 ID 순서가 원본과 같은가. 원본이 없으면 false */
    fun isOriginalOrder(placeIds: List<Long>): Boolean = hasOriginal && _originalPlaces.map { it.place.id } == placeIds
}
