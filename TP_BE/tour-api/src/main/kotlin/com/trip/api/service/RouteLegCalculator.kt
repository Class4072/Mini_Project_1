package com.trip.api.service

import com.trip.api.client.KakaoMapRouteClient
import com.trip.api.client.KakaoMobilityClient
import com.trip.api.client.RouteSummary
import com.trip.api.common.Coordinate
import com.trip.api.common.Geo
import com.trip.api.config.KakaoMobilityProperties
import com.trip.core.domain.schedule.MoveSource
import com.trip.core.domain.trip.Transport
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withTimeoutOrNull
import org.slf4j.LoggerFactory
import org.springframework.stereotype.Component
import java.util.concurrent.ConcurrentHashMap
import kotlin.coroutines.cancellation.CancellationException
import kotlin.math.ceil
import kotlin.math.roundToInt
import kotlin.math.sqrt
import kotlin.time.Duration.Companion.minutes
import kotlin.time.TimeMark
import kotlin.time.TimeSource
import kotlin.time.toKotlinDuration

/** 방문 장소 사이 이동 한 구간 */
data class RouteLeg(val distanceMeters: Int, val durationMinutes: Int, val source: MoveSource)

/**
 * 하루 동선의 구간별 이동 시간·거리 (이슈 #27, decisions/0018). 여행의 이동수단에 맞는 카카오 길찾기를 쓴다.
 * - 자동차: 카카오모빌리티 자동차 길찾기
 * - 대중교통: 카카오맵 대중교통 경로 (1km 안쪽은 걸어간다고 보고 도보 경로)
 * - 도보: 카카오맵 도보 경로
 * 키가 없거나, 실패·시간 초과·무료 쿼터 초과면 그 구간은 직선거리로 추정한다.
 */
@Component
class RouteLegCalculator(
    private val kakaoMobilityClient: KakaoMobilityClient,
    private val kakaoMapRouteClient: KakaoMapRouteClient,
    private val properties: KakaoMobilityProperties,
) {
    // 여행 하나에 구간이 수십 개라도 카카오에 한꺼번에 보내지 않는다 (서버 전체에서 동시에 이 개수까지)
    private val kakaoPermits = Semaphore(MAX_CONCURRENT_KAKAO_CALLS)

    // 같은 구간(좌표·이동수단)의 카카오 결과를 잠깐 기억한다 (이슈 #61). 편집 미리보기는 순서를 바꿀 때마다 부르고,
    // 미리보기한 순서를 저장하면 같은 구간을 다시 묻기 때문이다 (무료 쿼터 절약, 응답 시간 단축).
    private val kakaoCache = ConcurrentHashMap<LegKey, CachedRoute>()

    private data class LegKey(val from: Coordinate, val to: Coordinate, val transport: Transport)

    private class CachedRoute(val route: RouteSummary, val expiresAt: TimeMark)

    /**
     * 방문 순서대로 놓인 좌표 n개 → 구간 n-1개 (i번째 구간 = i번째 장소에서 다음 장소까지).
     * 카카오 호출은 동시 호출 자리를 기다리는 시간까지 합쳐 routeBudget 안에서만 하고, 넘으면 남은 구간은 추정한다.
     * 카카오가 응답하지 않아도 구간 수와 상관없이 routeBudget 안팎에서 끝난다.
     * (여행 생성처럼 여러 날을 동시에 계산하면 날마다 같은 때 시작하므로 전체도 routeBudget 안팎이다)
     */
    suspend fun calculate(stops: List<Coordinate>, transport: Transport): List<RouteLeg> = coroutineScope {
        val deadline = TimeSource.Monotonic.markNow() + properties.routeBudget.toKotlinDuration()
        stops.zipWithNext().map { (from, to) -> async { leg(from, to, transport, deadline) } }.awaitAll()
    }

    private suspend fun leg(from: Coordinate, to: Coordinate, transport: Transport, deadline: TimeMark): RouteLeg {
        val estimate = MoveEstimator.estimate(from, to, transport)
        // 거의 같은 자리는 길찾기를 부르지 않는다 (카카오도 경로 없음으로 답하고, 무료 쿼터만 쓴다)
        val route =
            if (Geo.distanceMeters(from, to) < MIN_ROUTE_METERS) null else kakaoRoute(from, to, transport, deadline)
        return route?.let { RouteLeg(it.distanceMeters, ceilMinutes(it.durationSeconds), MoveSource.KAKAO) }
            ?: RouteLeg(estimate.distanceMeters, ceilMinutes(estimate.durationSeconds), MoveSource.ESTIMATE)
    }

    // 시간 상한이 지났거나 카카오가 실패하면 null. 예상 못 한 오류도 이 구간만 추정값으로 바꾸고 다른 구간은 그대로 계산한다.
    private suspend fun kakaoRoute(
        from: Coordinate,
        to: Coordinate,
        transport: Transport,
        deadline: TimeMark,
    ): RouteSummary? {
        val key = LegKey(from, to, transport)
        kakaoCache[key]?.takeIf { it.expiresAt.hasNotPassedNow() }?.let { return it.route }
        val remaining = -deadline.elapsedNow()
        if (!remaining.isPositive()) return null
        val route =
            try {
                withTimeoutOrNull(remaining) { kakaoPermits.withPermit { callKakao(from, to, transport) } }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                log.warn("카카오 길찾기 처리 중 오류, 이 구간은 추정값으로 | error={}", e.toString())
                null
            }
        if (route != null) remember(key, route)
        return route
    }

    // 카카오 결과만 기억한다. 실패·추정은 기억하지 않아 다음 호출에서 다시 카카오를 물어본다.
    private fun remember(key: LegKey, route: RouteSummary) {
        if (kakaoCache.size >= MAX_CACHED_LEGS) {
            kakaoCache.entries.removeIf { it.value.expiresAt.hasPassedNow() }
            if (kakaoCache.size >= MAX_CACHED_LEGS) kakaoCache.clear()
        }
        kakaoCache[key] = CachedRoute(route, TimeSource.Monotonic.markNow() + CACHE_TTL)
    }

    private suspend fun callKakao(from: Coordinate, to: Coordinate, transport: Transport): RouteSummary? =
        when (transport) {
            Transport.CAR ->
                kakaoMobilityClient
                    .findCarRoute(from, to)
                    ?.let { RouteSummary(it.distanceMeters, it.durationSeconds) }
            Transport.WALK -> kakaoMapRouteClient.findWalkRoute(from, to)
            Transport.PUBLIC_TRANSIT ->
                if (MoveEstimator.walksInsteadOfTransit(from, to)) {
                    kakaoMapRouteClient.findWalkRoute(from, to)
                } else {
                    kakaoMapRouteClient.findTransitRoute(from, to)
                }
        }

    private fun ceilMinutes(seconds: Int): Int = ceil(seconds / 60.0).toInt()

    companion object {
        private const val MAX_CONCURRENT_KAKAO_CALLS = 4
        private const val MIN_ROUTE_METERS = 20.0
        private const val MAX_CACHED_LEGS = 1_000
        private val CACHE_TTL = 10.minutes
        private val log = LoggerFactory.getLogger(RouteLegCalculator::class.java)
    }
}

/**
 * 직선거리로 이동 거리·시간을 추정한다 (decisions/0018). 카카오 길찾기를 쓸 수 없을 때 쓴다.
 * 길은 직선보다 돌아가므로 우회 계수를 곱하고, 이동수단별 평균 속도로 나눈다.
 * MAP-003 길찾기의 추정값(자동차)도 여기서 계산한다.
 */
object MoveEstimator {
    data class Estimate(val distanceMeters: Int, val durationSeconds: Int)

    fun estimate(from: Coordinate, to: Coordinate, transport: Transport): Estimate {
        val straight = Geo.distanceMeters(from, to)
        return when (transport) {
            Transport.CAR -> byRoad(straight * ROAD_DETOUR_FACTOR, CAR_METERS_PER_SECOND)
            Transport.WALK -> byRoad(straight * WALK_DETOUR_FACTOR, WALK_METERS_PER_SECOND)
            Transport.PUBLIC_TRANSIT -> {
                val distance = straight * ROAD_DETOUR_FACTOR
                if (distance <= TRANSIT_WALK_LIMIT_METERS) {
                    byRoad(distance, WALK_METERS_PER_SECOND)
                } else {
                    val ride = byRoad(distance, TRANSIT_METERS_PER_SECOND)
                    ride.copy(durationSeconds = ride.durationSeconds + TRANSIT_WAIT_SECONDS)
                }
            }
        }
    }

    /** 대중교통 여행이라도 1km 안쪽(길 기준 추정)은 버스를 기다리기보다 걸어간다고 본다 */
    fun walksInsteadOfTransit(from: Coordinate, to: Coordinate): Boolean =
        Geo.distanceMeters(from, to) * ROAD_DETOUR_FACTOR <= TRANSIT_WALK_LIMIT_METERS

    private fun byRoad(distanceMeters: Double, metersPerSecond: Double): Estimate {
        val distance = distanceMeters.roundToInt()
        return Estimate(distance, (distance / metersPerSecond).roundToInt())
    }

    private const val ROAD_DETOUR_FACTOR = 1.3
    private const val WALK_DETOUR_FACTOR = 1.2
    private const val CAR_METERS_PER_SECOND = 30_000.0 / 3_600 // 시내 평균 30km/h
    private const val TRANSIT_METERS_PER_SECOND = 20_000.0 / 3_600 // 버스·지하철 평균 20km/h
    private const val WALK_METERS_PER_SECOND = 4_000.0 / 3_600 // 걷기 4km/h
    private const val TRANSIT_WALK_LIMIT_METERS = 1_000.0
    private const val TRANSIT_WAIT_SECONDS = 10 * 60 // 정류장까지 걷기·기다리기·갈아타기
}

/** 동선 모양 판별 (편집 미리보기, 이슈 #41·#61) */
object RouteShape {
    /**
     * A → B → C 순서에서 B → C가 직전 진행 방향(A → B)과 반대쪽으로 꺾여 되돌아가는 구간인가.
     * 두 구간이 모두 200m 이상이고, 진행 방향이 약 110° 넘게 꺾이면(cosθ < -0.35) 되돌아감으로 본다.
     */
    fun isBacktrack(prev: Coordinate, curr: Coordinate, next: Coordinate): Boolean {
        if (Geo.distanceMeters(prev, curr) < BACKTRACK_MIN_METERS ||
            Geo.distanceMeters(curr, next) < BACKTRACK_MIN_METERS
        ) {
            return false
        }
        val abLat = curr.lat - prev.lat
        val abLng = curr.lng - prev.lng
        val bcLat = next.lat - curr.lat
        val bcLng = next.lng - curr.lng
        val magAB = sqrt(abLat * abLat + abLng * abLng)
        val magBC = sqrt(bcLat * bcLat + bcLng * bcLng)
        if (magAB == 0.0 || magBC == 0.0) return false
        val cosTheta = (abLat * bcLat + abLng * bcLng) / (magAB * magBC)
        return cosTheta < BACKTRACK_COS_THRESHOLD
    }

    private const val BACKTRACK_MIN_METERS = 200.0
    private const val BACKTRACK_COS_THRESHOLD = -0.35
}
