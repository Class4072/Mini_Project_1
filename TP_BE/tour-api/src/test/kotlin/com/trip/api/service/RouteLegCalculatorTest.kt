package com.trip.api.service

import com.trip.api.client.KakaoMapRouteClient
import com.trip.api.client.KakaoMobilityClient
import com.trip.api.common.Coordinate
import com.trip.api.common.KST
import com.trip.api.config.KakaoMapProperties
import com.trip.api.config.KakaoMobilityProperties
import com.trip.core.domain.schedule.MoveSource
import com.trip.core.domain.trip.Transport
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.AfterEach
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.springframework.web.reactive.function.client.WebClient
import java.time.Clock
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.TimeUnit

class RouteLegCalculatorTest {
    private val server = MockWebServer()
    private val paths = ConcurrentLinkedQueue<String>()

    // 위도 0.018도 ≈ 직선 2,001m, 0.0005도 ≈ 56m
    private val a = Coordinate(lat = 35.1000, lng = 129.1000)
    private val b = Coordinate(lat = 35.1180, lng = 129.1000)
    private val c = Coordinate(lat = 35.1185, lng = 129.1000)

    @BeforeEach
    fun setUp() = server.start()

    @AfterEach
    fun tearDown() = server.shutdown()

    private fun calculator(key: String = "test-key", budgetSeconds: Long = 10): RouteLegCalculator {
        val baseUrl = server.url("/").toString().trimEnd('/')
        val webClient = WebClient.builder().baseUrl(baseUrl).build()
        val mobility = KakaoMobilityProperties(baseUrl, key, routeBudgetSeconds = budgetSeconds)
        return RouteLegCalculator(
            KakaoMobilityClient(webClient, mobility),
            KakaoMapRouteClient(webClient, KakaoMapProperties(baseUrl, key), Clock.system(KST)),
            mobility,
        )
    }

    /** 경로마다 다른 응답을 주는 가짜 카카오 (자동차: /v1/directions, 대중교통·도보: /v2/routing/...) */
    private fun kakao(respond: (path: String) -> MockResponse) {
        server.dispatcher =
            object : Dispatcher() {
                override fun dispatch(request: RecordedRequest): MockResponse {
                    val path = request.requestUrl?.encodedPath.orEmpty()
                    paths.add(path)
                    return respond(path)
                }
            }
    }

    private fun json(body: String) = MockResponse().setHeader("Content-Type", "application/json").setBody(body)

    private fun carRoute(distance: Int, duration: Int) =
        json("""{"routes":[{"result_code":0,"summary":{"distance":$distance,"duration":$duration},"sections":[]}]}""")

    private fun transitRoute(distance: Int, time: Int) =
        json("""{"status":"OK","routes":[{"properties":{"totalDistance":$distance,"totalTime":$time}}]}""")

    private fun walkRoute(distance: Int, time: Int) =
        json("""{"route":{"properties":{"totalDistance":$distance,"totalTime":$time}},"status":"OK"}""")

    @Test
    fun `자동차는 카카오모빌리티 길찾기 거리와 시간(분, 올림)을 쓴다`() {
        kakao { carRoute(distance = 2_800, duration = 421) }

        val legs = runBlocking { calculator().calculate(listOf(a, b, c), Transport.CAR) }

        assertThat(legs).containsExactly(RouteLeg(2_800, 8, MoveSource.KAKAO), RouteLeg(2_800, 8, MoveSource.KAKAO))
        assertThat(paths).containsOnly("/v1/directions")
    }

    @Test
    fun `대중교통은 카카오맵 대중교통 경로를 쓰고 1km 안쪽은 도보 경로를 쓴다`() {
        kakao { path ->
            if (path == "/v2/routing/publictraffic") transitRoute(3_100, 1_500) else walkRoute(80, 70)
        }

        val legs = runBlocking { calculator().calculate(listOf(a, b, c), Transport.PUBLIC_TRANSIT) }

        // a→b 약 2.6km는 대중교통, b→c 약 72m는 걸어서
        assertThat(legs).containsExactly(RouteLeg(3_100, 25, MoveSource.KAKAO), RouteLeg(80, 2, MoveSource.KAKAO))
        assertThat(paths).containsExactlyInAnyOrder("/v2/routing/publictraffic", "/v2/routing/walk")
    }

    @Test
    fun `도보는 카카오맵 도보 경로를 쓴다`() {
        kakao { walkRoute(2_450, 2_100) }

        val leg = runBlocking { calculator().calculate(listOf(a, b), Transport.WALK) }.single()

        assertThat(leg).isEqualTo(RouteLeg(2_450, 35, MoveSource.KAKAO))
        assertThat(paths).containsOnly("/v2/routing/walk")
    }

    @Test
    fun `카카오가 경로를 못 찾거나 실패하면 그 구간만 직선거리로 추정한다`() {
        kakao { path ->
            if (path == "/v2/routing/publictraffic") json("""{"status":"NO_RESULTS"}""") else walkRoute(80, 70)
        }

        val legs = runBlocking { calculator().calculate(listOf(a, b, c), Transport.PUBLIC_TRANSIT) }

        // a→b: 2,602m를 20km/h로 468초 + 대기 600초 → 18분 (추정), b→c는 카카오 도보 경로 그대로
        assertThat(legs[0].source).isEqualTo(MoveSource.ESTIMATE)
        assertThat(legs[0].distanceMeters).isBetween(2_590, 2_615)
        assertThat(legs[0].durationMinutes).isEqualTo(18)
        assertThat(legs[1]).isEqualTo(RouteLeg(80, 2, MoveSource.KAKAO))

        kakao { MockResponse().setResponseCode(500) }
        val car = runBlocking { calculator().calculate(listOf(a, b), Transport.CAR) }.single()
        // 2,001m × 1.3 = 2,602m, 30km/h → 312초 → 6분
        assertThat(car.source).isEqualTo(MoveSource.ESTIMATE)
        assertThat(car.durationMinutes).isEqualTo(6)
    }

    @Test
    fun `카카오 키가 없으면 부르지 않고 이동수단별로 추정한다`() {
        val noKey = calculator(key = "")

        val transit = runBlocking { noKey.calculate(listOf(a, b, c), Transport.PUBLIC_TRANSIT) }
        // a→b: 18분 (위와 같음), b→c: 56m × 1.3 = 72m는 걸어서 (4km/h) 65초 → 2분
        assertThat(transit.map { it.durationMinutes }).containsExactly(18, 2)
        assertThat(transit[1].distanceMeters).isBetween(70, 75)

        val walk = runBlocking { noKey.calculate(listOf(a, b), Transport.WALK) }.single()
        // 2,001m × 1.2 = 2,402m, 4km/h → 2,162초 → 37분
        assertThat(walk.distanceMeters).isBetween(2_395, 2_410)
        assertThat(walk.durationMinutes).isEqualTo(37)

        val car = runBlocking { noKey.calculate(listOf(a, b), Transport.CAR) }.single()
        assertThat(car.durationMinutes).isEqualTo(6)

        assertThat((transit + walk + car).map { it.source }).containsOnly(MoveSource.ESTIMATE)
        assertThat(server.requestCount).isZero()
    }

    @Test
    fun `거의 같은 자리(20m 미만)는 길찾기를 부르지 않는다`() {
        kakao { walkRoute(1, 1) }
        val sameSpot = Coordinate(lat = a.lat + 0.0001, lng = a.lng) // 약 11m

        val leg = runBlocking { calculator().calculate(listOf(a, sameSpot), Transport.WALK) }.single()

        assertThat(leg.source).isEqualTo(MoveSource.ESTIMATE)
        assertThat(leg.durationMinutes).isLessThanOrEqualTo(1)
        assertThat(server.requestCount).isZero()
    }

    @Test
    fun `카카오가 응답하지 않아도 시간 상한 안에 끝나고 남은 구간은 추정값으로 채운다`() {
        // 응답마다 3초씩 늦는 카카오. 상한(1초)이 없으면 구간 8개를 4개씩 두 번 보내 6초 넘게 걸린다
        kakao { carRoute(distance = 9_999, duration = 999).setHeadersDelay(3, TimeUnit.SECONDS) }
        val stops = (0..8).map { Coordinate(lat = 35.10 + it * 0.01, lng = 129.10) }

        val startedAt = System.nanoTime()
        val legs = runBlocking { calculator(budgetSeconds = 1).calculate(stops, Transport.CAR) }
        val elapsedMillis = (System.nanoTime() - startedAt) / 1_000_000

        assertThat(legs).hasSize(8)
        assertThat(legs.map { it.source }).containsOnly(MoveSource.ESTIMATE)
        assertThat(elapsedMillis).isLessThan(2_500)
    }

    @Test
    fun `장소가 하나 이하면 구간이 없다`() {
        assertThat(runBlocking { calculator().calculate(listOf(a), Transport.CAR) }).isEmpty()
        assertThat(runBlocking { calculator().calculate(emptyList(), Transport.CAR) }).isEmpty()
    }

    @Test
    fun `같은 구간의 카카오 결과는 기억해 두고 다시 묻지 않는다 (미리보기 뒤 저장)`() {
        kakao { carRoute(distance = 2_600, duration = 420) }
        val calculator = calculator()

        val preview = runBlocking { calculator.calculate(listOf(a, b), Transport.CAR) }.single()
        val save = runBlocking { calculator.calculate(listOf(a, b), Transport.CAR) }.single()

        assertThat(save).isEqualTo(preview).isEqualTo(RouteLeg(2_600, 7, MoveSource.KAKAO))
        assertThat(server.requestCount).isEqualTo(1)
        // 이동수단이 다르면 다른 구간이다
        runBlocking { calculator.calculate(listOf(a, b), Transport.WALK) }
        assertThat(server.requestCount).isEqualTo(2)
    }

    @Test
    fun `카카오가 실패한 구간은 기억하지 않고 다음 계산에서 다시 묻는다`() {
        var calls = 0
        kakao {
            calls++
            if (calls == 1) MockResponse().setResponseCode(500) else carRoute(distance = 2_600, duration = 420)
        }
        val calculator = calculator()

        val first = runBlocking { calculator.calculate(listOf(a, b), Transport.CAR) }.single()
        val second = runBlocking { calculator.calculate(listOf(a, b), Transport.CAR) }.single()

        assertThat(first.source).isEqualTo(MoveSource.ESTIMATE)
        assertThat(second).isEqualTo(RouteLeg(2_600, 7, MoveSource.KAKAO))
    }
}
