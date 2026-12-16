package com.trip.api.security

import com.trip.api.common.BusinessException
import com.trip.api.common.ErrorCode
import com.trip.core.domain.trip.Trip

/** 요청자의 소유권 식별 정보 (로그인 회원 userId 또는 서명된 비회원 guestId) */
data class TripOwner(val userId: Long?, val guestId: String?)

/**
 * 여행·일정 리소스 소유권 검증 (이슈 #69).
 * - 회원 소유 여행: 비로그인(토큰 만료 포함)이면 401 UNAUTHORIZED, 다른 회원이면 403 FORBIDDEN.
 * - 비회원 소유 여행: 서명된 guestId 쿠키가 일치해야 한다 (불일치 시 403 FORBIDDEN).
 * - 소유자가 없는 기존 레거시 행: 이슈 #92에서 처리 방식 확정 전까지 임시로 접근을 허용한다.
 */
object TripOwnership {
    fun verify(trip: Trip, owner: TripOwner) {
        when {
            trip.userId != null -> {
                if (owner.userId == null) throw BusinessException(ErrorCode.UNAUTHORIZED)
                if (owner.userId != trip.userId) throw BusinessException(ErrorCode.FORBIDDEN)
            }
            trip.guestId != null -> {
                if (owner.guestId != trip.guestId) throw BusinessException(ErrorCode.FORBIDDEN)
            }
            else -> {
                // TODO(#92): 소유자 없는 기존 레거시 여행 임시 허용
            }
        }
    }
}
