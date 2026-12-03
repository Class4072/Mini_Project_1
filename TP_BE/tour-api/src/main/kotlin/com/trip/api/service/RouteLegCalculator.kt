package com.trip.api.service

import com.trip.api.client.KakaoMobilityClient
import com.trip.api.common.Coordinate
import com.trip.api.common.Geo
import com.trip.core.domain.schedule.MoveSource
import com.trip.core.domain.trip.Transport
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import org.springframework.stereotype.Component
import kotlin.math.ceil
import kotlin.math.roundToInt

/** 방문 장소 사이 이동 한 구간 */
data class RouteLeg(val distanceMeters: Int, val durationMinutes: Int, val source: MoveSource)

/**
 * 하루 동선의 구간별 이동 시간·거리 (이슈 #27, decisions/0018).
 * 자동차는 카카오모빌리티 길찾기를 쓰고, 키가 없거나 실패하면 추정한다.
 * 카카오모빌리티는 대중교통·도보 길찾기를 주지 않아서 대중교통·도보는 처음부터 추정한다.
 */
@Component
class RouteLegCalculator(private val kakaoMobilityClient: KakaoMobilityClient) {
    // 여행 하나에 구간이 수십 개라도 카카오에 한꺼번에 보내지 않는다 (서버 전체에서 동시에 이 개수까지)
    private val kakaoPermits = Semaphore(MAX_CONCURRENT_KAKAO_CALLS)

    /** 방문 순서대로 놓인 좌표 n개 → 구간 n-1개 (i번째 구간 = i번째 장소에서 다음 장소까지) */
    suspend fun calculate(stops: List<Coordinate>, transport: Transport): List<RouteLeg> = coroutineScope {
        stops.zipWithNext().map { (from, to) -> async { leg(from, to, transport) } }.awaitAll()
    }

    private suspend fun leg(from: Coordinate, to: Coordinate, transport: Transport): RouteLeg {
        if (transport == Transport.CAR) {
            kakaoPermits.withPermit { kakaoMobilityClient.findCarRoute(from, to) }?.let { route ->
                return RouteLeg(route.distanceMeters, ceilMinutes(route.durationSeconds), MoveSource.KAKAO)
            }
        }
        val estimate = MoveEstimator.estimate(from, to, transport)
        return RouteLeg(estimate.distanceMeters, ceilMinutes(estimate.durationSeconds), MoveSource.ESTIMATE)
    }

    private fun ceilMinutes(seconds: Int): Int = ceil(seconds / 60.0).toInt()

    companion object {
        private const val MAX_CONCURRENT_KAKAO_CALLS = 4
    }
}

/**
 * 직선거리로 이동 거리·시간을 추정한다 (decisions/0018).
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
                // 1km 안쪽은 버스를 기다리기보다 걸어간다고 본다
                if (distance <= TRANSIT_WALK_LIMIT_METERS) {
                    byRoad(distance, WALK_METERS_PER_SECOND)
                } else {
                    val ride = byRoad(distance, TRANSIT_METERS_PER_SECOND)
                    ride.copy(durationSeconds = ride.durationSeconds + TRANSIT_WAIT_SECONDS)
                }
            }
        }
    }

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
