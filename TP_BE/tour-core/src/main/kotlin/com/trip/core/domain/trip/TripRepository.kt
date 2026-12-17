package com.trip.core.domain.trip

import jakarta.persistence.LockModeType
import org.springframework.data.jpa.repository.JpaRepository
import org.springframework.data.jpa.repository.Lock
import org.springframework.data.jpa.repository.Modifying
import org.springframework.data.jpa.repository.Query

interface TripRepository : JpaRepository<Trip, Long> {
    fun findByIdAndDeletedAtIsNull(id: Long): Trip?

    fun findAllByUserIdAndDeletedAtIsNullAndStatusNotOrderByUpdatedAtDescIdDesc(
        userId: Long,
        status: TripStatus,
    ): List<Trip>

    /**
     * 여행 행을 잠그고 읽는다 (SELECT ... FOR UPDATE, 이슈 #67).
     * 여행 조건이나 일정을 쓰는 트랜잭션은 이것으로 여행을 먼저 잠근 뒤 일정을 읽는다. 같은 여행을 동시에 고치면
     * 뒤에 온 쪽이 앞의 커밋을 기다렸다가 바뀐 값을 읽고, 잠그는 순서가 늘 같아 교착도 생기지 않는다.
     * 격리 수준이 PostgreSQL 기본값(READ COMMITTED)이라는 전제다. 잠그기 전에 여행 ID를 먼저 조회하는 곳이 있어,
     * REPEATABLE READ로 올리면 기다린 뒤에도 옛 일정을 읽거나(일정만 바뀐 경우) 직렬화 오류가 난다(여행이 바뀐 경우).
     */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select t from Trip t where t.id = :id and t.deletedAt is null")
    fun findActiveByIdForUpdate(id: Long): Trip?

    /** 비회원 때 만든 미소유 여행을 로그인 회원 계정으로 이관한다 (이슈 #91) */
    @Modifying(clearAutomatically = true, flushAutomatically = true)
    @Query(
        "update Trip t set t.userId = :userId, t.guestId = null " +
            "where t.guestId = :guestId and t.userId is null and t.deletedAt is null",
    )
    fun claimGuestTrips(guestId: String, userId: Long): Int
}
