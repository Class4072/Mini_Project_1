package com.trip.core.domain.trip

import jakarta.persistence.LockModeType
import org.springframework.data.jpa.repository.JpaRepository
import org.springframework.data.jpa.repository.Lock
import org.springframework.data.jpa.repository.Query

interface TripRepository : JpaRepository<Trip, Long> {
    fun findByIdAndDeletedAtIsNull(id: Long): Trip?

    /**
     * 여행 행을 잠그고 읽는다 (SELECT ... FOR UPDATE, 이슈 #67).
     * 여행 조건이나 일정을 쓰는 트랜잭션은 이것으로 여행을 먼저 잠근 뒤 일정을 읽는다. 같은 여행을 동시에 고치면
     * 뒤에 온 쪽이 앞의 커밋을 기다렸다가 바뀐 값을 읽고, 잠그는 순서가 늘 같아 교착도 생기지 않는다.
     */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select t from Trip t where t.id = :id and t.deletedAt is null")
    fun findActiveByIdForUpdate(id: Long): Trip?
}
