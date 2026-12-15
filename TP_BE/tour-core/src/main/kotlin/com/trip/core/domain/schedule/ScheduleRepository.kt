package com.trip.core.domain.schedule

import org.springframework.data.jpa.repository.JpaRepository
import org.springframework.data.jpa.repository.Query

interface ScheduleRepository : JpaRepository<Schedule, Long> {
    /** 삭제되지 않은 여행의 일정만 */
    @Query("select s from Schedule s join fetch s.trip t where s.id = :id and t.deletedAt is null")
    fun findActiveById(id: Long): Schedule?

    @Query(
        "select s from Schedule s join fetch s.trip t " +
            "where t.id = :tripId and s.dayNumber = :dayNumber and t.deletedAt is null",
    )
    fun findActiveByTripIdAndDayNumber(tripId: Long, dayNumber: Int): Schedule?

    /**
     * 일정이 속한 여행 ID (삭제되지 않은 여행만). 일정을 읽기 전에 여행을 잠그려고 쓴다 (이슈 #67).
     * 일정 엔티티를 먼저 읽으면 잠금을 기다리는 사이 바뀐 값이 아니라 처음 읽은 값이 남는다.
     */
    @Query("select t.id from Schedule s join s.trip t where s.id = :id and t.deletedAt is null")
    fun findActiveTripIdById(id: Long): Long?
}
