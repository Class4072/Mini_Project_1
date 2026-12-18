package com.trip.core.domain.schedule

import com.trip.core.domain.place.TourPlace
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
import jakarta.persistence.Table
import org.hibernate.annotations.DynamicUpdate
import org.hibernate.annotations.JdbcTypeCode
import org.hibernate.type.SqlTypes
import java.time.LocalTime

/**
 * 일정 원본(TR-001로 AI가 처음 만든 일정)의 방문 장소 (V6, DATABASE.md 4.15, 이슈 #45).
 * PLAN-001이 일정을 통째로 덮어써도 남아서 [처음 일정으로 되돌리기]의 기준이 된다.
 * 장소·순서·시각은 처음 값 그대로 둔다. 이동 정보는 그 순서로 계산될 때 채우고, 추천 이유는 여행 조건 변경(이슈 #43)으로
 * 같은 순서의 문구를 다시 쓸 때만 바꾼다.
 */
@Entity
@DynamicUpdate
@Table(name = "schedule_original_places")
class ScheduleOriginalPlace(
    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "schedule_id", nullable = false)
    val schedule: Schedule,
    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "place_id", nullable = false)
    override val place: TourPlace,
    @JdbcTypeCode(SqlTypes.SMALLINT)
    @Column(name = "visit_order", nullable = false)
    override val visitOrder: Int,
    startTime: LocalTime?,
    endTime: LocalTime?,
    reason: String?,
) : ScheduleStop {
    @Column(name = "start_time")
    override var startTime: LocalTime? = startTime
        protected set

    @Column(name = "end_time")
    override var endTime: LocalTime? = endTime
        protected set

    /** 추천 이유. 여행 조건 변경으로 같은 순서의 문구를 다시 쓰면 새 조건 문구로 바꾼다 (이슈 #43) */
    @Column(name = "reason")
    override var reason: String? = reason
        protected set

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    var id: Long = 0L
        protected set

    @Column(name = "move_distance_meters")
    override var moveDistanceMeters: Int? = null
        protected set

    @Column(name = "move_duration_minutes")
    override var moveDurationMinutes: Int? = null
        protected set

    @Enumerated(EnumType.STRING)
    @Column(name = "move_source")
    override var moveSource: MoveSource? = null
        protected set

    fun updateMoveToNext(distanceMeters: Int, durationMinutes: Int, source: MoveSource) {
        moveDistanceMeters = distanceMeters
        moveDurationMinutes = durationMinutes
        moveSource = source
    }

    fun updateReason(newReason: String?) {
        reason = newReason
    }

    fun updateVisitTimes(newStartTime: LocalTime?, newEndTime: LocalTime?) {
        startTime = newStartTime
        endTime = newEndTime
    }

    fun clearMoveToNext() {
        moveDistanceMeters = null
        moveDurationMinutes = null
        moveSource = null
    }
}
