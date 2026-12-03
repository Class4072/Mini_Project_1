package com.trip.core.domain.schedule

/** 다음 장소까지 이동 정보를 어디서 얻었는지 (V5, decisions/0018) */
enum class MoveSource {
    /** 카카오 길찾기 (자동차: 카카오모빌리티, 대중교통·도보: 카카오맵 경로 조회) */
    KAKAO,

    /** 직선거리에 이동수단별 우회 계수와 평균 속도를 곱한 추정값 */
    ESTIMATE,
}
