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
 * 일정의 방문 장소 (DATABASE.md 4.10). 체류 시간은 end_time - start_time 으로 계산한다.
 * @DynamicUpdate: 바뀐 컬럼만 UPDATE한다. 편집 저장 뒤 이동 정보 저장(move_*)과 비동기 AI 문구 갱신(reason)이
 * 같은 행을 따로 고칠 때, 트랜잭션이 겹쳐도 서로의 값을 옛 값으로 덮지 않게 한다 (이슈 #61).
 */
@Entity
@DynamicUpdate
@Table(name = "schedule_places")
class SchedulePlace(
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
    /** 사용자가 쓴 장소 메모 (V3). AI는 채우지 않는다. */
    @Column(name = "memo")
    val memo: String? = null,
) : ScheduleStop {
    @Column(name = "start_time")
    override var startTime: LocalTime? = startTime
        protected set

    @Column(name = "end_time")
    override var endTime: LocalTime? = endTime
        protected set

    @Column(name = "reason")
    override var reason: String? = reason
        protected set

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    var id: Long = 0L
        protected set

    // 다음 장소까지 이동 (V5). 그날 마지막 장소와 아직 계산하지 않은 장소는 비어 있다.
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

    fun updateReason(newReason: String?) {
        reason = newReason
    }

    fun updateVisitTimes(newStartTime: LocalTime?, newEndTime: LocalTime?) {
        startTime = newStartTime
        endTime = newEndTime
    }

    fun updateMoveToNext(distanceMeters: Int, durationMinutes: Int, source: MoveSource) {
        moveDistanceMeters = distanceMeters
        moveDurationMinutes = durationMinutes
        moveSource = source
    }

    fun clearMoveToNext() {
        moveDistanceMeters = null
        moveDurationMinutes = null
        moveSource = null
    }
}
