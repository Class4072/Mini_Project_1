package com.trip.api.config

import org.springframework.boot.context.properties.ConfigurationProperties
import java.time.Duration

/** AI 마이크로서비스 (BACKEND.md 10장 ai.service) */
@ConfigurationProperties("ai.service")
data class AiServiceProperties(val baseUrl: String, val timeoutSeconds: Long) {
    val timeout: Duration
        get() = Duration.ofSeconds(timeoutSeconds)
}

/** PLAN-002 공유 링크 주소의 앞부분(SHARE_BASE_URL). 예: http://localhost:5173/s → http://localhost:5173/s/{token} */
@ConfigurationProperties("app.share")
data class ShareProperties(val baseUrl: String)

/**
 * MAP-003 길찾기, 구간 이동 정보(decisions/0018). REST API 키가 없으면 직선거리로 추정한다.
 * routeBudgetSeconds: 일정 하루치(또는 여행 생성 한 번) 이동 정보를 계산할 때 카카오 호출에 쓰는 시간 상한.
 * 넘으면 남은 구간은 추정값으로 채운다 (카카오가 응답하지 않을 때 요청이 길어지지 않도록).
 */
@ConfigurationProperties("kakao.mobility")
data class KakaoMobilityProperties(
    val baseUrl: String,
    val restApiKey: String = "",
    val routeBudgetSeconds: Long = 10,
) {
    val routeBudget: Duration
        get() = Duration.ofSeconds(routeBudgetSeconds)
}

/**
 * 카카오맵 경로 조회: 대중교통·도보 (decisions/0018). 2026-07-21부터 카카오맵 REST API에 생겼다.
 * 키를 따로 주지 않으면 카카오모빌리티와 같은 카카오 디벨로퍼스 앱의 REST API 키를 쓴다 (application.yml).
 * 무료 쿼터는 대중교통·도보 각 하루 1,000건(첫 번째로 활성화한 앱). 비즈월렛을 연결하지 않으면 넘어도 요금 대신 오류가 온다.
 */
@ConfigurationProperties("kakao.map")
data class KakaoMapProperties(val baseUrl: String, val restApiKey: String = "")
