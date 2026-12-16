package com.trip.core.domain.trip

import com.trip.core.domain.BaseTimeEntity
import com.trip.core.domain.schedule.Schedule
import jakarta.persistence.CascadeType
import jakarta.persistence.CollectionTable
import jakarta.persistence.Column
import jakarta.persistence.ElementCollection
import jakarta.persistence.Entity
import jakarta.persistence.EnumType
import jakarta.persistence.Enumerated
import jakarta.persistence.GeneratedValue
import jakarta.persistence.GenerationType
import jakarta.persistence.Id
import jakarta.persistence.JoinColumn
import jakarta.persistence.OneToMany
import jakarta.persistence.OrderBy
import jakarta.persistence.OrderColumn
import jakarta.persistence.Table
import org.hibernate.annotations.JdbcTypeCode
import org.hibernate.type.SqlTypes
import java.time.Instant
import java.time.LocalDate
import java.time.temporal.ChronoUnit

/** 여행 (DATABASE.md 4.8). 지역은 여러 개일 수 있고 첫 지역이 대표 지역이다 (4.14). */
@Entity
@Table(name = "trips")
class Trip(
    regionCodes: List<String>,
    startDate: LocalDate,
    endDate: LocalDate,
    companionType: CompanionType,
    travelerCount: Int,
    transport: Transport,
    themes: List<Theme>,
    @Enumerated(EnumType.STRING)
    @Column(name = "places_per_day", nullable = false)
    val placesPerDay: PlacesPerDay,
    @Enumerated(EnumType.STRING)
    @Column(name = "start_time", nullable = false)
    val startTime: StartTimeOption,
    @Column(name = "user_id")
    val userId: Long? = null,
    @Column(name = "guest_id", length = 64)
    val guestId: String? = null,
) : BaseTimeEntity() {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    var id: Long = 0L
        protected set

    init {
        require(regionCodes.isNotEmpty()) { "여행 지역이 없습니다." }
    }

    // ---- 여행 조건. 여행 조건 변경(이슈 #43)으로 바꿀 수 있다 (changeConditions) ----

    @Column(name = "start_date", nullable = false)
    var startDate: LocalDate = startDate
        protected set

    @Column(name = "end_date", nullable = false)
    var endDate: LocalDate = endDate
        protected set

    @Enumerated(EnumType.STRING)
    @Column(name = "companion_type", nullable = false)
    var companionType: CompanionType = companionType
        protected set

    @JdbcTypeCode(SqlTypes.SMALLINT)
    @Column(name = "traveler_count", nullable = false)
    var travelerCount: Int = travelerCount
        protected set

    @Enumerated(EnumType.STRING)
    @Column(name = "transport", nullable = false)
    var transport: Transport = transport
        protected set

    /** 대표 지역 (요청의 첫 지역) */
    @Column(name = "region_code", nullable = false)
    var regionCode: String = regionCodes.first()
        protected set

    // trip_regions. 여행을 만들 때 넣고, 여행 조건 변경으로 지역이 바뀌면 모두 지우고 새로 넣는다 (V7부터 tp_backend가 DELETE 가능)
    @ElementCollection
    @CollectionTable(name = "trip_regions", joinColumns = [JoinColumn(name = "trip_id")])
    @OrderColumn(name = "sort_order")
    @Column(name = "region_code", nullable = false)
    private var regionCodeList: MutableList<String> = regionCodes.toMutableList()

    /** 고른 지역 전부 (첫 번째가 대표 지역) */
    val regionCodes: List<String>
        get() = regionCodeList.ifEmpty { listOf(regionCode) }

    @JdbcTypeCode(SqlTypes.ARRAY)
    @Column(name = "themes", nullable = false)
    private var themeCodes: Array<String> = themes.map { it.name }.toTypedArray()

    val themes: List<Theme>
        get() = themeCodes.map(Theme::valueOf)

    @Column(name = "title")
    var title: String? = null
        protected set

    @Column(name = "weather_summary")
    var weatherSummary: String? = null
        protected set

    @Column(name = "memo")
    var memo: String? = null
        protected set

    @Enumerated(EnumType.STRING)
    @Column(name = "status", nullable = false)
    var status: TripStatus = TripStatus.GENERATING
        protected set

    @Column(name = "deleted_at")
    var deletedAt: Instant? = null
        protected set

    @OneToMany(mappedBy = "trip", cascade = [CascadeType.ALL], orphanRemoval = true)
    @OrderBy("dayNumber ASC")
    private val _schedules: MutableList<Schedule> = mutableListOf()

    val schedules: List<Schedule>
        get() = _schedules

    /** 출발일·도착일을 포함한 여행 일수 */
    val dayCount: Int
        get() = ChronoUnit.DAYS.between(startDate, endDate).toInt() + 1

    fun addSchedule(schedule: Schedule) {
        _schedules.add(schedule)
    }

    fun complete(title: String?, weatherSummary: String?) {
        this.title = title
        this.weatherSummary = weatherSummary
        this.status = TripStatus.COMPLETED
    }

    fun fail() {
        this.status = TripStatus.FAILED
    }

    fun updateInfo(title: String, memo: String?) {
        this.title = title
        this.memo = memo
    }

    /** TR-004: 행은 남기고 deleted_at만 채운다 (trips에는 DELETE 권한이 없다) */
    fun delete(now: Instant) {
        this.deletedAt = now
    }

    /**
     * 여행 조건을 바꾼다 (이슈 #43). 지역은 바뀐 경우에만 trip_regions를 다시 쓴다.
     * 일정을 어떻게 맞출지(다시 만들기, 문구만 다시 쓰기)는 호출하는 쪽이 정한다.
     */
    fun changeConditions(
        regionCodes: List<String>,
        startDate: LocalDate,
        endDate: LocalDate,
        companionType: CompanionType,
        travelerCount: Int,
        transport: Transport,
    ) {
        require(regionCodes.isNotEmpty()) { "여행 지역이 없습니다." }
        if (regionCodes != this.regionCodes) {
            // 목록을 새것으로 바꿔 끼우면 Hibernate가 기존 행을 모두 지우고 새로 넣는다.
            // 제자리에서 고치면 순서만 바뀐 경우 UNIQUE (trip_id, region_code)와 부딪힌다
            regionCodeList = regionCodes.toMutableList()
            regionCode = regionCodes.first()
        }
        this.startDate = startDate
        this.endDate = endDate
        this.companionType = companionType
        this.travelerCount = travelerCount
        this.transport = transport
    }

    /** 일정을 다시 만들 때 기존 일차를 모두 지운다 (방문 장소·원본도 함께 지워진다) */
    fun clearSchedules() {
        _schedules.clear()
    }

    /**
     * 일정을 다시 만들었을 때(이슈 #43) AI가 새로 준 이름·날씨 요약으로 바꾼다. 이름은 예전 일정에 맞춘 것이라
     * 사용자가 바꾼 이름이어도 바꾼다 (TR-003으로 다시 고칠 수 있다). 이름이 비어 오면 지금 이름을 둔다.
     */
    fun applyRegeneratedInfo(title: String?, weatherSummary: String?) {
        if (title != null) this.title = title
        this.weatherSummary = weatherSummary
    }
}
