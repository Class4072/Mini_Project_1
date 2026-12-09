package com.trip.api.client

import com.fasterxml.jackson.annotation.JsonIgnoreProperties
import com.trip.api.common.Coordinate
import com.trip.api.common.KST
import com.trip.api.config.KakaoMapProperties
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.withTimeout
import org.slf4j.LoggerFactory
import org.springframework.beans.factory.annotation.Qualifier
import org.springframework.core.codec.CodecException
import org.springframework.http.HttpHeaders
import org.springframework.http.HttpStatus
import org.springframework.stereotype.Component
import org.springframework.web.reactive.function.client.WebClient
import org.springframework.web.reactive.function.client.WebClientException
import org.springframework.web.reactive.function.client.WebClientResponseException
import org.springframework.web.reactive.function.client.awaitBody
import java.time.Clock
import java.time.Instant
import java.time.LocalDate
import java.util.concurrent.ConcurrentHashMap

/**
 * 카카오맵 경로 조회: 대중교통·도보 (이슈 #27, decisions/0018).
 * https://dapi.kakao.com/v2/routing/publictraffic, /v2/routing/walk (2026-07-21부터 제공)
 * 키가 없거나 호출이 실패하면 null을 돌려주고, 호출한 쪽이 직선거리로 추정한다.
 * 무료 쿼터(각 하루 1,000건)를 넘었다는 응답이 오면 그날(한국 시간 자정까지)은 그 API를 다시 부르지 않는다.
 */
@Component
class KakaoMapRouteClient(
    @param:Qualifier("kakaoMapWebClient") private val webClient: WebClient,
    private val properties: KakaoMapProperties,
    private val clock: Clock,
) {
    private val pausedUntil = ConcurrentHashMap<RouteMode, Instant>()

    /** 대중교통 경로 중 가장 빠른 것 (문서에 경로 정렬 기준이 없어 직접 고른다) */
    suspend fun findTransitRoute(origin: Coordinate, destination: Coordinate): RouteSummary? =
        request<KakaoTransitResponse>(RouteMode.TRANSIT, origin, destination)
            ?.takeIf { it.status == STATUS_OK }
            ?.routes
            .orEmpty()
            .mapNotNull { it.properties?.toSummary() }
            .minByOrNull { it.durationSeconds }

    suspend fun findWalkRoute(origin: Coordinate, destination: Coordinate): RouteSummary? =
        request<KakaoWalkResponse>(RouteMode.WALK, origin, destination)
            ?.takeIf { it.status == STATUS_OK }
            ?.route
            ?.properties
            ?.toSummary()

    private suspend inline fun <reified T : Any> request(
        mode: RouteMode,
        origin: Coordinate,
        destination: Coordinate,
    ): T? {
        if (properties.restApiKey.isBlank() || isPaused(mode)) return null
        return try {
            withTimeout(TIMEOUT_MILLIS) {
                webClient
                    .get()
                    .uri { builder ->
                        builder
                            .path(mode.path)
                            .queryParam("start_x", origin.lng)
                            .queryParam("start_y", origin.lat)
                            .queryParam("end_x", destination.lng)
                            .queryParam("end_y", destination.lat)
                            .build()
                    }.header(HttpHeaders.AUTHORIZATION, "KakaoAK ${properties.restApiKey}")
                    .retrieve()
                    .awaitBody<T>()
            }
        } catch (e: TimeoutCancellationException) {
            log.warn("카카오맵 {} 경로 조회 시간 초과, 직선거리로 추정", mode)
            null
        } catch (e: WebClientResponseException) {
            if (isQuotaExceeded(e)) pauseUntilTomorrow(mode)
            log.warn("카카오맵 {} 경로 조회 실패, 직선거리로 추정 | status={}", mode, e.statusCode.value())
            null
        } catch (e: WebClientException) {
            log.warn("카카오맵 {} 경로 조회 실패, 직선거리로 추정 | error={}", mode, e.message)
            null
        } catch (e: CodecException) {
            log.warn("카카오맵 {} 경로 응답을 읽을 수 없음, 직선거리로 추정 | error={}", mode, e.message)
            null
        }
    }

    private fun isPaused(mode: RouteMode): Boolean = pausedUntil[mode]?.let { Instant.now(clock).isBefore(it) } == true

    // 쿼터 초과: HTTP 400 + 에러 코드 -10 "API limit has been exceeded." (카카오맵 문서 FAQ)
    private fun isQuotaExceeded(e: WebClientResponseException): Boolean = e.statusCode == HttpStatus.BAD_REQUEST &&
        e.responseBodyAsString.let { QUOTA_CODE.containsMatchIn(it) || it.contains("limit has been exceeded") }

    private fun pauseUntilTomorrow(mode: RouteMode) {
        val until = LocalDate.now(clock).plusDays(1).atStartOfDay(KST).toInstant()
        if (pausedUntil.put(mode, until) != until) {
            log.warn("카카오맵 {} 무료 쿼터 초과, {}까지 직선거리로 추정", mode, until.atZone(KST).toLocalDateTime())
        }
    }

    private fun KakaoRouteProperties.toSummary(): RouteSummary? {
        val distance = totalDistance ?: return null
        val time = totalTime ?: return null
        return RouteSummary(distance, time)
    }

    enum class RouteMode(val path: String) {
        TRANSIT("/v2/routing/publictraffic"),
        WALK("/v2/routing/walk"),
    }

    companion object {
        private const val TIMEOUT_MILLIS = 5_000L
        private const val STATUS_OK = "OK"
        private val QUOTA_CODE = Regex(""""code"\s*:\s*-10\b""")
        private val log = LoggerFactory.getLogger(KakaoMapRouteClient::class.java)
    }
}

/** 경로 조회 결과: 총 거리(m)와 총 시간(초) */
data class RouteSummary(val distanceMeters: Int, val durationSeconds: Int)

// status가 OK일 때만 routes/route가 온다 (카카오맵 REST API 문서)
@JsonIgnoreProperties(ignoreUnknown = true)
data class KakaoTransitResponse(val status: String? = null, val routes: List<KakaoTransitRoute>? = null)

@JsonIgnoreProperties(ignoreUnknown = true)
data class KakaoTransitRoute(val properties: KakaoRouteProperties? = null)

@JsonIgnoreProperties(ignoreUnknown = true)
data class KakaoWalkResponse(val status: String? = null, val route: KakaoWalkRoute? = null)

@JsonIgnoreProperties(ignoreUnknown = true)
data class KakaoWalkRoute(val properties: KakaoRouteProperties? = null)

/** totalDistance: 미터, totalTime: 초 */
@JsonIgnoreProperties(ignoreUnknown = true)
data class KakaoRouteProperties(val totalDistance: Int? = null, val totalTime: Int? = null)
