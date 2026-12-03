package com.trip.api.service

import com.trip.api.client.KakaoMobilityClient
import com.trip.api.common.Coordinate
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
import java.util.concurrent.TimeUnit

class RouteLegCalculatorTest {
    private val server = MockWebServer()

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
        val properties = KakaoMobilityProperties(baseUrl, key, routeBudgetSeconds = budgetSeconds)
        val client = KakaoMobilityClient(WebClient.builder().baseUrl(baseUrl).build(), properties)
        return RouteLegCalculator(client, properties)
    }

    private fun kakaoRoute(distance: Int, duration: Int) = MockResponse()
        .setHeader("Content-Type", "application/json")
        .setBody(
            """{"routes":[{"result_code":0,"summary":{"distance":$distance,"duration":$duration},"sections":[]}]}""",
        )

    @Test
    fun `자동차는 카카오 길찾기 거리와 시간(분, 올림)을 쓴다`() {
        repeat(2) { server.enqueue(kakaoRoute(distance = 2_800, duration = 421)) }

        val legs = runBlocking { calculator().calculate(listOf(a, b, c), Transport.CAR) }

        assertThat(legs).containsExactly(
            RouteLeg(2_800, 8, MoveSource.KAKAO),
            RouteLeg(2_800, 8, MoveSource.KAKAO),
        )
        assertThat(server.requestCount).isEqualTo(2)
    }

    @Test
    fun `자동차라도 카카오 키가 없거나 호출이 실패하면 직선거리로 추정한다`() {
        val noKey = runBlocking { calculator(key = "").calculate(listOf(a, b), Transport.CAR) }
        // 2,001m × 1.3 = 2,602m, 30km/h → 312초 → 6분
        assertThat(noKey.single().source).isEqualTo(MoveSource.ESTIMATE)
        assertThat(noKey.single().distanceMeters).isBetween(2_590, 2_615)
        assertThat(noKey.single().durationMinutes).isEqualTo(6)
        assertThat(server.requestCount).isZero()

        server.enqueue(MockResponse().setResponseCode(500))
        val failed = runBlocking { calculator().calculate(listOf(a, b), Transport.CAR) }
        assertThat(failed.single()).isEqualTo(noKey.single())
    }

    @Test
    fun `카카오가 응답하지 않아도 시간 상한 안에 끝나고 남은 구간은 추정값으로 채운다`() {
        // 응답마다 3초씩 늦는 카카오. 상한(1초)이 없으면 구간 8개를 4개씩 두 번 보내 6초 넘게 걸린다
        server.dispatcher =
            object : Dispatcher() {
                override fun dispatch(request: RecordedRequest): MockResponse =
                    kakaoRoute(distance = 9_999, duration = 999).setHeadersDelay(3, TimeUnit.SECONDS)
            }
        val stops = (0..8).map { Coordinate(lat = 35.10 + it * 0.01, lng = 129.10) }

        val startedAt = System.nanoTime()
        val legs = runBlocking { calculator(budgetSeconds = 1).calculate(stops, Transport.CAR) }
        val elapsedMillis = (System.nanoTime() - startedAt) / 1_000_000

        assertThat(legs).hasSize(8)
        assertThat(legs.map { it.source }).containsOnly(MoveSource.ESTIMATE)
        assertThat(elapsedMillis).isLessThan(2_500)
    }

    @Test
    fun `대중교통은 카카오를 부르지 않고 1km 넘으면 대기 시간을 더하고 가까우면 걷는다고 본다`() {
        val legs = runBlocking { calculator().calculate(listOf(a, b, c), Transport.PUBLIC_TRANSIT) }

        // a→b: 2,602m를 20km/h로 468초 + 대기 600초 → 18분
        assertThat(legs[0].distanceMeters).isBetween(2_590, 2_615)
        assertThat(legs[0].durationMinutes).isEqualTo(18)
        // b→c: 56m × 1.3 = 72m는 걸어서 (4km/h) 65초 → 2분
        assertThat(legs[1].distanceMeters).isBetween(70, 75)
        assertThat(legs[1].durationMinutes).isEqualTo(2)
        assertThat(legs.map { it.source }).containsOnly(MoveSource.ESTIMATE)
        assertThat(server.requestCount).isZero()
    }

    @Test
    fun `도보는 직선거리 × 1_2를 4km_h로 걷는다`() {
        val leg = runBlocking { calculator().calculate(listOf(a, b), Transport.WALK) }.single()

        // 2,001m × 1.2 = 2,402m, 4km/h → 2,162초 → 37분
        assertThat(leg.distanceMeters).isBetween(2_395, 2_410)
        assertThat(leg.durationMinutes).isEqualTo(37)
        assertThat(server.requestCount).isZero()
    }

    @Test
    fun `장소가 하나 이하면 구간이 없다`() {
        assertThat(runBlocking { calculator().calculate(listOf(a), Transport.CAR) }).isEmpty()
        assertThat(runBlocking { calculator().calculate(emptyList(), Transport.CAR) }).isEmpty()
    }
}
