package com.trip.api.client

import com.trip.api.common.Coordinate
import com.trip.api.common.KST
import com.trip.api.config.KakaoMapProperties
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.AfterEach
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.springframework.web.reactive.function.client.WebClient
import java.time.Clock
import java.time.Instant
import java.time.LocalDateTime
import java.time.ZoneId
import java.util.concurrent.TimeUnit

class KakaoMapRouteClientTest {
    private val server = MockWebServer()
    private val origin = Coordinate(lat = 37.39477123, lng = 127.11119217)
    private val destination = Coordinate(lat = 37.41993056, lng = 127.12628814)
    private val clock = MutableClock(LocalDateTime.of(2026, 12, 3, 23, 50).atZone(KST).toInstant())

    @BeforeEach
    fun setUp() = server.start()

    @AfterEach
    fun tearDown() = server.shutdown()

    private fun client(key: String = "test-key"): KakaoMapRouteClient {
        val baseUrl = server.url("/").toString().trimEnd('/')
        return KakaoMapRouteClient(
            WebClient.builder().baseUrl(baseUrl).build(),
            KakaoMapProperties(baseUrl, key),
            clock,
        )
    }

    private fun json(body: String, code: Int = 200) =
        MockResponse().setResponseCode(code).setHeader("Content-Type", "application/json").setBody(body)

    @Test
    fun `대중교통 경로 중 가장 빠른 경로의 거리와 시간(초)을 읽는다`() {
        server.enqueue(
            json(
                """
                {"status":"OK","properties":{"total":2},"routes":[
                  {"properties":{"type":"BUS","totalDistance":5013,"totalTime":2115,"transfers":0,"fare":{"value":1350}}},
                  {"properties":{"type":"SUBWAY","totalDistance":6200,"totalTime":1800,"transfers":1}}]}
                """.trimIndent(),
            ),
        )

        val route = runBlocking { client().findTransitRoute(origin, destination) }

        assertThat(route).isEqualTo(RouteSummary(distanceMeters = 6200, durationSeconds = 1800))
        val recorded = server.takeRequest(1, TimeUnit.SECONDS)
        assertThat(recorded?.requestUrl?.encodedPath).isEqualTo("/v2/routing/publictraffic")
        assertThat(recorded?.getHeader("Authorization")).isEqualTo("KakaoAK test-key")
        // x = 경도, y = 위도
        assertThat(recorded?.requestUrl?.queryParameter("start_x")).isEqualTo("127.11119217")
        assertThat(recorded?.requestUrl?.queryParameter("start_y")).isEqualTo("37.39477123")
        assertThat(recorded?.requestUrl?.queryParameter("end_x")).isEqualTo("127.12628814")
        assertThat(recorded?.requestUrl?.queryParameter("end_y")).isEqualTo("37.41993056")
    }

    @Test
    fun `도보 경로의 거리와 시간(초)을 읽는다`() {
        server.enqueue(
            json("""{"route":{"properties":{"totalDistance":4025,"totalTime":3914},"legs":[]},"status":"OK"}"""),
        )

        val route = runBlocking { client().findWalkRoute(origin, destination) }

        assertThat(route).isEqualTo(RouteSummary(distanceMeters = 4025, durationSeconds = 3914))
        assertThat(server.takeRequest(1, TimeUnit.SECONDS)?.requestUrl?.encodedPath).isEqualTo("/v2/routing/walk")
    }

    @Test
    fun `경로가 없거나 호출이 실패하면 null`() {
        server.enqueue(json("""{"status":"NO_RESULTS"}"""))
        assertThat(runBlocking { client().findTransitRoute(origin, destination) }).isNull()

        server.enqueue(json("""{"status":"TOO_FAR_AWAY"}"""))
        assertThat(runBlocking { client().findWalkRoute(origin, destination) }).isNull()

        server.enqueue(json("""{"msg":"App(123) disabled OPEN_MAP_AND_LOCAL service.","code":-4}""", code = 403))
        assertThat(runBlocking { client().findWalkRoute(origin, destination) }).isNull()
    }

    @Test
    fun `무료 쿼터를 넘으면 그 API는 한국 시간 자정까지 부르지 않는다`() {
        val sut = client()
        server.enqueue(json("""{"msg":"API limit has been exceeded.","code":-10}""", code = 400))
        assertThat(runBlocking { sut.findTransitRoute(origin, destination) }).isNull()
        assertThat(server.requestCount).isEqualTo(1)

        // 같은 날에는 대중교통을 다시 부르지 않는다 (도보는 쿼터가 따로라 그대로 부른다)
        assertThat(runBlocking { sut.findTransitRoute(origin, destination) }).isNull()
        assertThat(server.requestCount).isEqualTo(1)
        server.enqueue(json("""{"route":{"properties":{"totalDistance":10,"totalTime":9}},"status":"OK"}"""))
        assertThat(runBlocking { sut.findWalkRoute(origin, destination) }).isNotNull
        assertThat(server.requestCount).isEqualTo(2)

        // 자정(KST)이 지나면 다시 부른다
        clock.instant = LocalDateTime.of(2026, 12, 4, 0, 1).atZone(KST).toInstant()
        server.enqueue(json("""{"status":"OK","routes":[{"properties":{"totalDistance":5013,"totalTime":2115}}]}"""))
        assertThat(runBlocking { sut.findTransitRoute(origin, destination) }).isNotNull
        assertThat(server.requestCount).isEqualTo(3)
    }

    @Test
    fun `키가 없으면 호출하지 않고 null`() {
        assertThat(runBlocking { client(key = "").findTransitRoute(origin, destination) }).isNull()
        assertThat(runBlocking { client(key = "").findWalkRoute(origin, destination) }).isNull()
        assertThat(server.requestCount).isZero()
    }

    /** 테스트에서 시각을 옮길 수 있는 시계 */
    class MutableClock(var instant: Instant) : Clock() {
        override fun instant(): Instant = instant

        override fun getZone(): ZoneId = KST

        override fun withZone(zone: ZoneId): Clock = this
    }
}
