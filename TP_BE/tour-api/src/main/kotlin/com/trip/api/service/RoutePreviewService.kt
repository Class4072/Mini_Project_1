package com.trip.api.service

import com.trip.api.client.KakaoMobilityClient
import com.trip.api.common.Coordinate
import com.trip.api.common.Geo
import com.trip.api.dto.NavigationSource
import com.trip.core.domain.place.TourPlace
import com.trip.core.domain.trip.Transport
import org.springframework.stereotype.Service
import java.util.concurrent.ConcurrentHashMap
import kotlin.math.max
import kotlin.math.roundToInt
import kotlin.math.sqrt

data class SegmentLeg(val durationMinutes: Int, val distanceMeters: Int, val source: NavigationSource)

/**
 * 일정 편집 미리보기용 구간 이동 계산기 및 인메모리 캐시 (이슈 #41).
 * 같은 두 장소·이동수단 조합을 10분간 캐시해 드래그 중 중복 카카오 호출을 줄인다.
 */
@Service
class RoutePreviewService(private val kakaoMobilityClient: KakaoMobilityClient) {
    private data class SegmentKey(val fromId: Long, val toId: Long, val transport: Transport)

    private data class CachedSegment(val leg: SegmentLeg, val expiresAtMillis: Long)

    private val cache = ConcurrentHashMap<SegmentKey, CachedSegment>()

    suspend fun calculateLeg(from: TourPlace, to: TourPlace, transport: Transport): SegmentLeg {
        val origin = Coordinate(from.latitude, from.longitude)
        val destination = Coordinate(to.latitude, to.longitude)
        val straightMeters = Geo.distanceMeters(origin, destination)

        if (straightMeters <= NEARBY_THRESHOLD_METERS) {
            return SegmentLeg(durationMinutes = 0, distanceMeters = 0, source = NavigationSource.ESTIMATE)
        }

        val key = SegmentKey(from.id, to.id, transport)
        val now = System.currentTimeMillis()
        cache[key]?.takeIf { it.expiresAtMillis > now }?.let { return it.leg }

        val leg = computeLeg(origin, destination, straightMeters, transport)
        if (cache.size >= MAX_CACHE_ENTRIES) {
            cache.entries.removeIf { it.value.expiresAtMillis <= now }
            if (cache.size >= MAX_CACHE_ENTRIES) cache.clear()
        }
        cache[key] = CachedSegment(leg, now + CACHE_TTL_MILLIS)
        return leg
    }

    private suspend fun computeLeg(
        origin: Coordinate,
        destination: Coordinate,
        straightMeters: Double,
        transport: Transport,
    ): SegmentLeg {
        if (transport == Transport.CAR) {
            kakaoMobilityClient.findCarRoute(origin, destination)?.let { route ->
                val minutes = toMinutes(route.durationSeconds, route.distanceMeters)
                return SegmentLeg(minutes, route.distanceMeters, NavigationSource.KAKAO)
            }
        }
        return estimateLeg(straightMeters, transport)
    }

    private fun estimateLeg(straightMeters: Double, transport: Transport): SegmentLeg {
        val (distance, durationSeconds) =
            when (transport) {
                Transport.CAR -> {
                    val d = (straightMeters * CAR_DETOUR_FACTOR).roundToInt()
                    d to (d / CAR_SPEED_MPS).roundToInt()
                }

                Transport.WALK -> {
                    val d = (straightMeters * WALK_DETOUR_FACTOR).roundToInt()
                    d to (d / WALK_SPEED_MPS).roundToInt()
                }

                Transport.PUBLIC_TRANSIT -> {
                    if (straightMeters <= WALKABLE_TRANSIT_METERS) {
                        val d = (straightMeters * WALK_DETOUR_FACTOR).roundToInt()
                        d to (d / WALK_SPEED_MPS).roundToInt()
                    } else {
                        val d = (straightMeters * CAR_DETOUR_FACTOR).roundToInt()
                        d to ((d / TRANSIT_SPEED_MPS).roundToInt() + TRANSIT_WAIT_SECONDS)
                    }
                }
            }
        return SegmentLeg(toMinutes(durationSeconds, distance), distance, NavigationSource.ESTIMATE)
    }

    /** A -> B -> C 순서에서 B -> C가 직전 진행 방향(A -> B) 대비 되돌아가는 구간인지 판별한다. */
    fun isBacktrack(prev: Coordinate, curr: Coordinate, next: Coordinate): Boolean {
        val abLat = curr.lat - prev.lat
        val abLng = curr.lng - prev.lng
        val bcLat = next.lat - curr.lat
        val bcLng = next.lng - curr.lng

        if (Geo.distanceMeters(prev, curr) < BACKTRACK_MIN_METERS ||
            Geo.distanceMeters(curr, next) < BACKTRACK_MIN_METERS
        ) {
            return false
        }

        val magAB = sqrt(abLat * abLat + abLng * abLng)
        val magBC = sqrt(bcLat * bcLat + bcLng * bcLng)
        if (magAB == 0.0 || magBC == 0.0) return false

        val cosTheta = (abLat * bcLat + abLng * bcLng) / (magAB * magBC)
        return cosTheta < BACKTRACK_COS_THRESHOLD
    }

    private fun toMinutes(durationSeconds: Int, distanceMeters: Int): Int =
        if (distanceMeters <= NEARBY_THRESHOLD_METERS) 0 else max(1, (durationSeconds + 30) / 60)

    companion object {
        private const val NEARBY_THRESHOLD_METERS = 20.0
        private const val WALKABLE_TRANSIT_METERS = 1_000.0
        private const val CAR_DETOUR_FACTOR = 1.3
        private const val WALK_DETOUR_FACTOR = 1.2
        private const val CAR_SPEED_MPS = 30_000.0 / 3_600
        private const val TRANSIT_SPEED_MPS = 20_000.0 / 3_600
        private const val WALK_SPEED_MPS = 4_000.0 / 3_600
        private const val TRANSIT_WAIT_SECONDS = 600
        private const val BACKTRACK_MIN_METERS = 200.0
        private const val BACKTRACK_COS_THRESHOLD = -0.35
        private const val CACHE_TTL_MILLIS = 10 * 60 * 1_000L
        private const val MAX_CACHE_ENTRIES = 1_000
    }
}
