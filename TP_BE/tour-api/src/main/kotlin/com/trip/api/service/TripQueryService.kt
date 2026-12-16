package com.trip.api.service

import com.trip.api.common.BusinessException
import com.trip.api.common.ErrorCode
import com.trip.api.dto.TripDetailResponse
import com.trip.api.dto.TripSummaryResponse
import com.trip.api.security.TripOwner
import com.trip.api.security.TripOwnership
import com.trip.core.domain.region.RegionRepository
import com.trip.core.domain.trip.TripRepository
import com.trip.core.domain.trip.TripStatus
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional

@Service
@Transactional(readOnly = true)
class TripQueryService(private val tripRepository: TripRepository, private val regionRepository: RegionRepository) {
    /** 내 여행 목록 조회 (이슈 #38). FAILED를 제외하고 최근 수정순으로 반환한다. */
    fun getMyTrips(userId: Long): List<TripSummaryResponse> {
        val trips =
            tripRepository.findAllByUserIdAndDeletedAtIsNullAndStatusNotOrderByUpdatedAtDescIdDesc(
                userId,
                TripStatus.FAILED,
            )
        if (trips.isEmpty()) return emptyList()
        val regionCodes = trips.flatMap { it.regionCodes }.toSet()
        val regionNameByCode = regionRepository.findAllById(regionCodes).associate { it.regionCode to it.name }
        return trips.map { TripSummaryResponse.of(it, regionNameByCode) }
    }

    /**
     * TR-002. 일정·방문 장소·장소 정보는 default_batch_fetch_size(100)로 묶어서 읽는다.
     * (여행 1건 + 일정 + 방문 장소 + 장소, 일정 수와 상관없이 쿼리 몇 번으로 끝남)
     */
    fun getTripDetail(tripId: Long, owner: TripOwner): TripDetailResponse {
        val trip =
            tripRepository.findByIdAndDeletedAtIsNull(tripId) ?: throw BusinessException(ErrorCode.TRIP_NOT_FOUND)
        TripOwnership.verify(trip, owner)
        return TripDetailResponse.of(trip, regionRepository.findAllById(trip.regionCodes))
    }

    /** 공유 조회·내부 후처리처럼 소유권 검사를 건너뛰는 경우에만 사용한다 */
    fun getSharedTripDetail(tripId: Long): TripDetailResponse {
        val trip =
            tripRepository.findByIdAndDeletedAtIsNull(tripId) ?: throw BusinessException(ErrorCode.TRIP_NOT_FOUND)
        return TripDetailResponse.of(trip, regionRepository.findAllById(trip.regionCodes))
    }
}
