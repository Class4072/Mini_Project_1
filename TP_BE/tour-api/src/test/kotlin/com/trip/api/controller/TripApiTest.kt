package com.trip.api.controller

import com.trip.api.security.GuestTokenManager
import com.trip.api.security.JwtTokenProvider
import com.trip.api.support.AiDay
import com.trip.api.support.AiResponses
import com.trip.api.support.AiServerStub
import com.trip.api.support.AiStop
import com.trip.api.support.IntegrationTestSupport
import jakarta.servlet.http.Cookie
import okhttp3.mockwebserver.MockResponse
import org.assertj.core.api.Assertions.assertThat
import org.hamcrest.Matchers.contains
import org.hamcrest.Matchers.containsString
import org.hamcrest.Matchers.nullValue
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put
import org.springframework.test.web.servlet.result.MockMvcResultMatchers.header
import org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath
import org.springframework.test.web.servlet.result.MockMvcResultMatchers.status

class TripApiTest : IntegrationTestSupport() {
    @Autowired
    private lateinit var jwtTokenProvider: JwtTokenProvider

    @BeforeEach
    fun setUp() {
        givenBusan()
    }

    @Test
    fun `여행을 만들면 AI 일정을 일자별로 저장하고 상세 정보를 돌려준다`() {
        val aquarium = fixtures.place("부산 아쿠아리움", "HAEUNDAE", category = "CULTURE", indoor = true)
        val restaurant = fixtures.place("해운대 대구탕", "HAEUNDAE", category = "RESTAURANT", indoor = true)
        val beach = fixtures.place("해운대 해수욕장", "HAEUNDAE")
        fixtures.weather("PUSAN", tripStart, "RAIN", 16.0, 80) // 2일차 예보는 없음
        AiServerStub.respondJson(
            AiServerStub.SCHEDULE,
            AiResponses.schedule(
                AiDay(
                    "RAIN",
                    listOf(AiStop(aquarium, "10:30", "12:30"), AiStop(restaurant.toString(), "12:45", "13:45")),
                ),
                AiDay("SUNNY", listOf(AiStop(beach))),
            ),
        )

        perform(post("/api/v1/trips").jsonBody(tripRequest()))
            .andExpect(status().isOk)
            .andExpect(header().exists("X-Trace-Id"))
            .andExpect(jsonPath("$.success").value(true))
            .andExpect(jsonPath("$.data.status").value("COMPLETED"))
            .andExpect(jsonPath("$.data.title").value("비 오는 부산 1박 2일"))
            .andExpect(jsonPath("$.data.regionCode").value("PUSAN"))
            .andExpect(jsonPath("$.data.regionName").value("부산광역시"))
            .andExpect(jsonPath("$.data.themes", contains("FOOD", "NATURE")))
            .andExpect(jsonPath("$.data.dailySchedules.length()").value(2))
            .andExpect(jsonPath("$.data.dailySchedules[0].weatherCondition").value("RAIN"))
            .andExpect(jsonPath("$.data.dailySchedules[0].temperature").value(16.0))
            .andExpect(jsonPath("$.data.dailySchedules[0].places.length()").value(2))
            .andExpect(jsonPath("$.data.dailySchedules[0].places[0].step").value(1))
            .andExpect(jsonPath("$.data.dailySchedules[0].places[0].placeName").value("부산 아쿠아리움"))
            .andExpect(jsonPath("$.data.dailySchedules[0].places[0].category").value("CULTURE"))
            .andExpect(jsonPath("$.data.dailySchedules[0].places[0].isIndoor").value(true))
            .andExpect(jsonPath("$.data.dailySchedules[0].places[0].startTime").value("10:30"))
            .andExpect(jsonPath("$.data.dailySchedules[0].places[0].stayTimeMinutes").value(120))
            .andExpect(jsonPath("$.data.dailySchedules[0].places[1].placeName").value("해운대 대구탕"))
            // 예보가 없는 날은 AI가 가정한 날씨를 남긴다
            .andExpect(jsonPath("$.data.dailySchedules[1].weatherCondition").value("SUNNY"))
            .andExpect(jsonPath("$.data.dailySchedules[1].temperature").value(nullValue()))

        // FE 요청 필드를 그대로 넘기고, 예보가 있는 날짜의 날씨만 붙인다
        val aiRequest = objectMapper.readTree(AiServerStub.takeRequest(AiServerStub.SCHEDULE).body.readUtf8())
        assertThat(aiRequest["regionCodes"].map { it.asText() }).containsExactly("6")
        assertThat(aiRequest["companionType"].asText()).isEqualTo("FRIENDS")
        assertThat(aiRequest["travelerCount"].asInt()).isEqualTo(3)
        assertThat(aiRequest["transport"].asText()).isEqualTo("PUBLIC_TRANSIT")
        assertThat(aiRequest["themes"].map { it.asText() }).containsExactly("FOOD", "NATURE")
        assertThat(aiRequest["dailyWeathers"].size()).isEqualTo(1)
        assertThat(aiRequest["dailyWeathers"][0]["date"].asText()).isEqualTo(tripStart.toString())
        assertThat(aiRequest["dailyWeathers"][0]["condition"].asText()).isEqualTo("RAIN")
        assertThat(aiRequest["dailyWeathers"][0]["precipitationProbability"].asInt()).isEqualTo(80)
    }

    @Test
    fun `AI 동선 설명을 일자별로 저장하고 빈 설명은 저장하지 않는다`() {
        val beach = fixtures.place("해운대 해수욕장", "HAEUNDAE")
        val market = fixtures.place("자갈치 시장", "PUSAN", category = "SHOPPING")
        val description = "바다를 먼저 보고 시장에서 저녁을 먹어요."
        AiServerStub.respondJson(
            AiServerStub.SCHEDULE,
            AiResponses.schedule(
                AiDay("SUNNY", listOf(AiStop(beach), AiStop(market)), routeDescription = "  $description  "),
                AiDay("RAIN", listOf(AiStop(market)), routeDescription = " "),
            ),
        )

        val created =
            perform(post("/api/v1/trips").jsonBody(tripRequest()))
                .andExpect(status().isOk)
                .andExpect(jsonPath("$.data.dailySchedules[0].routeDescription").value(description))
                .andExpect(jsonPath("$.data.dailySchedules[1].routeDescription").value(nullValue()))
                .data()

        perform(get("/api/v1/trips/${created["tripId"].asLong()}"))
            .andExpect(jsonPath("$.data.dailySchedules[0].routeDescription").value(description))
    }

    @Test
    fun `일정을 만들면 AI 동선 설명과 다음 장소까지 이동 정보, 일자별 이동 합계를 함께 저장한다`() {
        // 위도 0.018도 ≈ 직선 2,001m, 0.0005도 ≈ 56m
        val first = fixtures.place("첫 장소", "HAEUNDAE", latitude = 35.1000, longitude = 129.1000)
        val second = fixtures.place("둘째 장소", "HAEUNDAE", latitude = 35.1180, longitude = 129.1000)
        val third = fixtures.place("셋째 장소", "HAEUNDAE", latitude = 35.1185, longitude = 129.1000)
        val alone = fixtures.place("혼자인 장소", "HAEUNDAE")
        val description = "남쪽에서 북쪽으로 올라가며 되돌아가는 구간이 없어요."
        AiServerStub.respondJson(
            AiServerStub.SCHEDULE,
            AiResponses.schedule(
                AiDay(
                    "SUNNY",
                    listOf(AiStop(first), AiStop(second), AiStop(third)),
                    routeDescription = "  $description  ",
                ),
                AiDay("RAIN", listOf(AiStop(alone)), routeDescription = " "),
            ),
        )

        // 대중교통: 1km 넘으면 20km/h + 대기 10분, 가까우면 걷는다고 본다 (decisions/0018). 카카오 키가 없어 모두 추정값
        val created =
            perform(post("/api/v1/trips").jsonBody(tripRequest(transport = "PUBLIC_TRANSIT")))
                .andExpect(status().isOk)
                .andExpect(jsonPath("$.data.dailySchedules[0].routeDescription").value(description))
                .andExpect(jsonPath("$.data.dailySchedules[0].places[0].moveToNext.durationMinutes").value(18))
                .andExpect(jsonPath("$.data.dailySchedules[0].places[0].moveToNext.source").value("ESTIMATE"))
                .andExpect(jsonPath("$.data.dailySchedules[0].places[1].moveToNext.durationMinutes").value(2))
                .andExpect(jsonPath("$.data.dailySchedules[0].places[2].moveToNext").value(nullValue()))
                .andExpect(jsonPath("$.data.dailySchedules[0].totalMoveMinutes").value(20))
                .andExpect(jsonPath("$.data.dailySchedules[0].places[0].memo").value(nullValue()))
                // 장소가 하나뿐인 날은 구간이 없고, 빈 설명은 저장하지 않는다
                .andExpect(jsonPath("$.data.dailySchedules[1].routeDescription").value(nullValue()))
                .andExpect(jsonPath("$.data.dailySchedules[1].places[0].moveToNext").value(nullValue()))
                .andExpect(jsonPath("$.data.dailySchedules[1].totalMoveMinutes").value(nullValue()))
                .andExpect(jsonPath("$.data.dailySchedules[1].totalDistanceMeters").value(nullValue()))
                .data()

        val day1 = created["dailySchedules"][0]
        val legMeters = (0..1).map { day1["places"][it]["moveToNext"]["distanceMeters"].asInt() }
        assertThat(legMeters[0]).isBetween(2_590, 2_615) // 2,001m × 1.3
        assertThat(legMeters[1]).isBetween(70, 75)
        assertThat(day1["totalDistanceMeters"].asInt()).isEqualTo(legMeters.sum())

        // 다시 읽어도 저장된 값이 나온다
        perform(get("/api/v1/trips/${created["tripId"].asLong()}"))
            .andExpect(jsonPath("$.data.dailySchedules[0].totalMoveMinutes").value(20))
            .andExpect(jsonPath("$.data.dailySchedules[0].routeDescription").value(description))
    }

    @Test
    fun `일정 생성 직후 방문 시각과 원본 시각도 이동 시간에 맞춰 보정되어 미리보기와 같다`() {
        val first = fixtures.place("첫 장소", "HAEUNDAE", latitude = 35.1000, longitude = 129.1000)
        val second = fixtures.place("둘째 장소", "HAEUNDAE", latitude = 35.1180, longitude = 129.1000)
        AiServerStub.respondJson(
            AiServerStub.SCHEDULE,
            AiResponses.schedule(
                AiDay(
                    "SUNNY",
                    listOf(
                        AiStop(first, "10:30", "12:30"),
                        // AI가 이동 시간(18분)을 무시하고 5분 뒤로 주더라도 BE가 12:48~13:48로 보정해야 한다
                        AiStop(second, "12:35", "13:35"),
                    ),
                ),
            ),
        )

        val created =
            perform(post("/api/v1/trips").jsonBody(tripRequest(end = tripStart, transport = "PUBLIC_TRANSIT")))
                .andExpect(status().isOk)
                .andExpect(jsonPath("$.data.dailySchedules[0].places[0].startTime").value("10:30"))
                .andExpect(jsonPath("$.data.dailySchedules[0].places[0].endTime").value("12:30"))
                .andExpect(jsonPath("$.data.dailySchedules[0].places[0].moveToNext.durationMinutes").value(18))
                .andExpect(jsonPath("$.data.dailySchedules[0].places[1].startTime").value("12:48"))
                .andExpect(jsonPath("$.data.dailySchedules[0].places[1].endTime").value("13:48"))
                .data()

        val scheduleId = created["dailySchedules"][0]["scheduleId"].asLong()

        // 원본(schedule_original_places)도 동일하게 보정되어야 [처음 일정으로 되돌리기] 기준이 같다
        perform(get("/api/v1/schedules/$scheduleId/original"))
            .andExpect(status().isOk)
            .andExpect(jsonPath("$.data.places[1].startTime").value("12:48"))
            .andExpect(jsonPath("$.data.places[1].endTime").value("13:48"))

        // 같은 순서로 미리보기를 불러도 시각이 달라지지 않는다
        perform(
            post("/api/v1/schedules/preview").jsonBody(
                mapOf(
                    "scheduleId" to scheduleId,
                    "places" to listOf(mapOf("placeId" to first), mapOf("placeId" to second)),
                ),
            ),
        )
            .andExpect(status().isOk)
            .andExpect(jsonPath("$.data.places[1].startTime").value("12:48"))
            .andExpect(jsonPath("$.data.places[1].endTime").value("13:48"))
    }

    @Test
    fun `생성 직후 시각 보정은 도착이 AI 시작보다 빠르면 비워 둔 여유 시간을 그대로 유지하고 미리보기와 일치한다`() {
        val spot = fixtures.place("관광지", "HAEUNDAE", latitude = 35.1000, longitude = 129.1000)
        val lunch = fixtures.place("점심 식당", "HAEUNDAE", latitude = 35.1090, longitude = 129.1000)
        val dinner = fixtures.place("저녁 식당", "HAEUNDAE", latitude = 35.1180, longitude = 129.1000)
        AiServerStub.respondJson(
            AiServerStub.SCHEDULE,
            AiResponses.schedule(
                AiDay(
                    "SUNNY",
                    listOf(
                        AiStop(spot, "10:00", "11:30"),
                        AiStop(lunch, "12:00", "13:30"),
                        AiStop(dinner, "18:00", "19:30"),
                    ),
                ),
            ),
        )

        val created =
            perform(post("/api/v1/trips").jsonBody(tripRequest(end = tripStart, transport = "PUBLIC_TRANSIT")))
                .andExpect(status().isOk)
                .andExpect(jsonPath("$.data.dailySchedules[0].places[1].startTime").value("12:00"))
                .andExpect(jsonPath("$.data.dailySchedules[0].places[1].endTime").value("13:30"))
                .andExpect(jsonPath("$.data.dailySchedules[0].places[2].startTime").value("18:00"))
                .andExpect(jsonPath("$.data.dailySchedules[0].places[2].endTime").value("19:30"))
                .data()

        val scheduleId = created["dailySchedules"][0]["scheduleId"].asLong()

        // 원본도 여유 시간을 유지한다
        perform(get("/api/v1/schedules/$scheduleId/original"))
            .andExpect(status().isOk)
            .andExpect(jsonPath("$.data.places[1].startTime").value("12:00"))
            .andExpect(jsonPath("$.data.places[2].startTime").value("18:00"))

        // 같은 순서로 미리보기해도 저녁 식사 시작 시각이 18:00 그대로 유지된다
        perform(
            post("/api/v1/schedules/preview").jsonBody(
                mapOf(
                    "scheduleId" to scheduleId,
                    "places" to listOf(mapOf("placeId" to spot), mapOf("placeId" to lunch), mapOf("placeId" to dinner)),
                ),
            ),
        )
            .andExpect(status().isOk)
            .andExpect(jsonPath("$.data.places[1].startTime").value("12:00"))
            .andExpect(jsonPath("$.data.places[1].endTime").value("13:30"))
            .andExpect(jsonPath("$.data.places[2].startTime").value("18:00"))
            .andExpect(jsonPath("$.data.places[2].endTime").value("19:30"))
    }

    @Test
    fun `이동수단만 변경하면 사용자가 수정한 시각과 원본 시각이 그대로 유지된다`() {
        val first = fixtures.place("첫 장소", "HAEUNDAE", latitude = 35.1000, longitude = 129.1000)
        val second = fixtures.place("둘째 장소", "HAEUNDAE", latitude = 35.1180, longitude = 129.1000)
        AiServerStub.respondJson(
            AiServerStub.SCHEDULE,
            AiResponses.schedule(
                AiDay(
                    "SUNNY",
                    listOf(
                        AiStop(first, "10:30", "12:30"),
                        AiStop(second, "12:35", "13:35"),
                    ),
                ),
            ),
        )

        val created =
            perform(post("/api/v1/trips").jsonBody(tripRequest(end = tripStart, transport = "PUBLIC_TRANSIT")))
                .andExpect(status().isOk)
                .data()
        val tripId = created["tripId"].asLong()
        val scheduleId = created["dailySchedules"][0]["scheduleId"].asLong()

        // 사용자가 시각만 수정 저장
        perform(
            post("/api/v1/schedules").jsonBody(
                mapOf(
                    "scheduleId" to scheduleId,
                    "places" to
                        listOf(
                            mapOf("placeId" to first, "startTime" to "09:00", "endTime" to "13:00"),
                            mapOf("placeId" to second, "startTime" to "15:00", "endTime" to "16:30"),
                        ),
                ),
            ),
        ).andExpect(status().isOk)

        // 이동수단만 자동차로 변경 (REWRITTEN)
        AiServerStub.respondJson(
            AiServerStub.REASONS,
            """{"dailySchedules":[{"day":1,"routeDescription":"자동차 동선","places":[{"step":1,"placeId":$first,"reason":"이유1"},{"step":2,"placeId":$second,"reason":"이유2"}]}]}""",
        )
        perform(
            put("/api/v1/trips/$tripId/conditions").jsonBody(
                mapOf(
                    "regionCodes" to listOf("6"),
                    "startDate" to tripStart.toString(),
                    "endDate" to tripStart.toString(),
                    "companionType" to "FRIENDS",
                    "travelerCount" to 2,
                    "transport" to "CAR",
                ),
            ),
        )
            .andExpect(status().isOk)
            .andExpect(jsonPath("$.data.change").value("REWRITTEN"))
            .andExpect(jsonPath("$.data.dailySchedules[0].places[0].startTime").value("09:00"))
            .andExpect(jsonPath("$.data.dailySchedules[0].places[0].endTime").value("13:00"))
            .andExpect(jsonPath("$.data.dailySchedules[0].places[1].startTime").value("15:00"))
            .andExpect(jsonPath("$.data.dailySchedules[0].places[1].endTime").value("16:30"))

        // 원본도 사용자가 고친 시각으로 덮어써지지 않고 생성 직후 보정 시각을 유지한다
        perform(get("/api/v1/schedules/$scheduleId/original"))
            .andExpect(status().isOk)
            .andExpect(jsonPath("$.data.places[0].startTime").value("10:30"))
            .andExpect(jsonPath("$.data.places[0].endTime").value("12:30"))
            .andExpect(jsonPath("$.data.places[1].startTime").value("12:48"))
            .andExpect(jsonPath("$.data.places[1].endTime").value("13:48"))
    }

    @Test
    fun `이동 시간이 길어 자정을 넘기는 날은 AI가 준 시각을 그대로 둔다`() {
        val first = fixtures.place("먼 첫 장소", "HAEUNDAE", latitude = 35.1000, longitude = 129.1000)
        val second = fixtures.place("먼 둘째 장소", "HAEUNDAE", latitude = 37.5000, longitude = 127.0000)
        val third = fixtures.place("셋째 장소", "HAEUNDAE", latitude = 37.5050, longitude = 127.0050)
        AiServerStub.respondJson(
            AiServerStub.SCHEDULE,
            AiResponses.schedule(
                AiDay(
                    "SUNNY",
                    listOf(
                        AiStop(first, "10:00", "11:00"),
                        AiStop(second, "12:00", "13:00"),
                        AiStop(third, "14:00", "15:00"),
                    ),
                ),
            ),
        )

        val created =
            perform(post("/api/v1/trips").jsonBody(tripRequest(end = tripStart, transport = "WALK")))
                .andExpect(status().isOk)
                .andExpect(jsonPath("$.data.dailySchedules[0].places[1].startTime").value("12:00"))
                .andExpect(jsonPath("$.data.dailySchedules[0].places[1].endTime").value("13:00"))
                .andExpect(jsonPath("$.data.dailySchedules[0].places[2].startTime").value("14:00"))
                .andExpect(jsonPath("$.data.dailySchedules[0].places[2].endTime").value("15:00"))
                .andExpect(jsonPath("$.data.dailySchedules[0].places[2].stayTimeMinutes").value(60))
                .data()

        val scheduleId = created["dailySchedules"][0]["scheduleId"].asLong()
        perform(get("/api/v1/schedules/$scheduleId/original"))
            .andExpect(status().isOk)
            .andExpect(jsonPath("$.data.places[1].startTime").value("12:00"))
            .andExpect(jsonPath("$.data.places[2].startTime").value("14:00"))
            .andExpect(jsonPath("$.data.places[2].stayTimeMinutes").value(60))
    }

    @Test
    fun `AI가 오류를 돌려주면 502로 응답하고 여행은 FAILED로 남는다`() {
        AiServerStub.respond(
            AiServerStub.SCHEDULE,
            MockResponse().setResponseCode(500).setBody("""{"detail":"LLM 오류"}"""),
        )

        perform(post("/api/v1/trips").jsonBody(tripRequest()))
            .andExpect(status().isBadGateway)
            .andExpect(jsonPath("$.success").value(false))
            .andExpect(jsonPath("$.code").value("AI_SERVICE_ERROR"))

        assertThat(fixtures.tripStatuses()).containsExactly("FAILED")
    }

    @Test
    fun `AI가 장소 목록에 없는 장소만 돌려주면 일정을 저장하지 않고 FAILED로 남긴다`() {
        // 지금 AI 브랜치처럼 travel_spots의 문자열 ID를 돌려주는 경우
        AiServerStub.respondJson(
            AiServerStub.SCHEDULE,
            AiResponses.schedule(AiDay("SUNNY", listOf(AiStop("p101"), AiStop(999_999)))),
        )

        perform(post("/api/v1/trips").jsonBody(tripRequest(end = tripStart)))
            .andExpect(status().isBadGateway)
            .andExpect(jsonPath("$.code").value("AI_INVALID_RESPONSE"))

        assertThat(fixtures.tripStatuses()).containsExactly("FAILED")
        assertThat(fixtures.count("schedules")).isZero()
    }

    @Test
    fun `일정을 만드는 사이 여행을 삭제하면 일정을 저장하지 않고 404다`() {
        val beach = fixtures.place("해운대 해수욕장", "HAEUNDAE")
        // 생성 요청이 끝나기 전에 delete가 같은 비회원 소유자로 요청되도록 쿠키를 미리 준비한다
        guestCookie = Cookie(GuestTokenManager.GUEST_COOKIE, jwtTokenProvider.createGuestToken("guest-1", 3600))
        AiServerStub.respondJsonAfter(
            AiServerStub.SCHEDULE,
            AiResponses.schedule(AiDay("SUNNY", listOf(AiStop(beach)))),
        ) { perform(delete("/api/v1/trips/1")).andExpect(status().isOk) }

        perform(post("/api/v1/trips").jsonBody(tripRequest(end = tripStart)))
            .andExpect(status().isNotFound)
            .andExpect(jsonPath("$.code").value("TRIP_NOT_FOUND"))

        assertThat(fixtures.isSoftDeleted(1)).isTrue()
        assertThat(fixtures.tripStatuses()).containsExactly("GENERATING")
        assertThat(fixtures.count("schedules")).isZero()
    }

    @Test
    fun `AI가 돌려준 장소 중 장소 목록에 없는 것과 삭제된 것은 빼고 저장한다`() {
        val beach = fixtures.place("해운대 해수욕장", "HAEUNDAE")
        val closed = fixtures.place("폐업한 카페", "HAEUNDAE", category = "CAFE", deleted = true)

        createTrip(AiDay("SUNNY", listOf(AiStop("p101"), AiStop(closed), AiStop(beach))))
            .let { detail ->
                assertThat(detail["status"].asText()).isEqualTo("COMPLETED")
                val places = detail["dailySchedules"][0]["places"]
                assertThat(places.map { it["placeName"].asText() }).containsExactly("해운대 해수욕장")
                assertThat(places[0]["step"].asInt()).isEqualTo(1)
            }
    }

    @Test
    fun `전남광주처럼 한 지역을 코드 두 개로 보내면 같은 지역으로 보고 AI에는 두 코드를 그대로 넘긴다`() {
        givenJeonnamGwangju()
        val lake = fixtures.place("광주호 호수생태원", "GWANGSAN")
        AiServerStub.respondJson(AiServerStub.SCHEDULE, AiResponses.schedule(AiDay("SUNNY", listOf(AiStop(lake)))))

        perform(post("/api/v1/trips").jsonBody(tripRequest(regionCodes = listOf("38", "5"), end = tripStart)))
            .andExpect(status().isOk)
            .andExpect(jsonPath("$.data.status").value("COMPLETED"))
            .andExpect(jsonPath("$.data.regionCode").value("JEONNAM_GWANGJU"))
            .andExpect(jsonPath("$.data.regionName").value("전남광주통합특별시"))
            .andExpect(jsonPath("$.data.regions.length()").value(1))

        val aiRequest = objectMapper.readTree(AiServerStub.takeRequest(AiServerStub.SCHEDULE).body.readUtf8())
        assertThat(aiRequest["regionCodes"].map { it.asText() }).containsExactly("38", "5")
        assertThat(fixtures.count("trip_regions")).isEqualTo(1)
    }

    @Test
    fun `서로 다른 지역을 함께 보내면 모두 저장하고 첫 지역을 대표 지역으로 쓴다`() {
        givenJeonnamGwangju()
        val beach = fixtures.place("해운대 해수욕장", "HAEUNDAE")
        val lake = fixtures.place("광주호 호수생태원", "GWANGSAN")
        fixtures.weather("PUSAN", tripStart, "RAIN", 16.0, 80)
        fixtures.weather("JEONNAM_GWANGJU", tripStart, "SNOW", -1.0, 90)
        AiServerStub.respondJson(
            AiServerStub.SCHEDULE,
            AiResponses.schedule(AiDay("RAIN", listOf(AiStop(beach), AiStop(lake)))),
        )

        val created =
            perform(post("/api/v1/trips").jsonBody(tripRequest(regionCodes = listOf("6", "38", "5"), end = tripStart)))
                .andExpect(status().isOk)
                .andExpect(jsonPath("$.data.status").value("COMPLETED"))
                .andExpect(jsonPath("$.data.regionCode").value("PUSAN"))
                .andExpect(jsonPath("$.data.regionName").value("부산광역시"))
                .andExpect(jsonPath("$.data.dailySchedules[0].places.length()").value(2))
                .data()

        // AI에는 받은 코드를 그대로, 날씨는 대표 지역(부산) 것만 보낸다
        val aiRequest = objectMapper.readTree(AiServerStub.takeRequest(AiServerStub.SCHEDULE).body.readUtf8())
        assertThat(aiRequest["regionCodes"].map { it.asText() }).containsExactly("6", "38", "5")
        assertThat(aiRequest["dailyWeathers"].map { it["condition"].asText() }).containsExactly("RAIN")
        assertThat(fixtures.count("trip_regions")).isEqualTo(2)

        // 다시 읽어도 고른 순서대로 나온다
        perform(get("/api/v1/trips/${created["tripId"].asLong()}"))
            .andExpect(status().isOk)
            .andExpect(jsonPath("$.data.regions[*].regionCode", contains("PUSAN", "JEONNAM_GWANGJU")))
            .andExpect(jsonPath("$.data.regions[1].regionName").value("전남광주통합특별시"))
    }

    @Test
    fun `지역 코드는 5개까지 받는다`() {
        perform(post("/api/v1/trips").jsonBody(tripRequest(regionCodes = listOf("1", "2", "3", "4", "5", "6"))))
            .andExpect(status().isBadRequest)
            .andExpect(jsonPath("$.message", containsString("5개")))

        assertThat(AiServerStub.requestCount).isZero()
    }

    @Test
    fun `요청 값이 잘못되면 AI를 부르지 않고 400으로 이유를 알려준다`() {
        perform(post("/api/v1/trips").jsonBody(tripRequest(regionCode = "999")))
            .andExpect(status().isBadRequest)
            .andExpect(jsonPath("$.code").value("REGION_NOT_FOUND"))
        perform(
            post("/api/v1/trips").jsonBody(tripRequest(start = tripStart.minusDays(10), end = tripStart.minusDays(9))),
        )
            .andExpect(status().isBadRequest)
            .andExpect(jsonPath("$.message", containsString("출발일")))
        perform(post("/api/v1/trips").jsonBody(tripRequest(end = tripStart.plusDays(14))))
            .andExpect(status().isBadRequest)
            .andExpect(jsonPath("$.message", containsString("최대 14일")))
        perform(post("/api/v1/trips").jsonBody(tripRequest(companionType = "SOLO", travelerCount = 3)))
            .andExpect(status().isBadRequest)
            .andExpect(jsonPath("$.message", containsString("혼자")))
        perform(post("/api/v1/trips").jsonBody(tripRequest(transport = "BUS")))
            .andExpect(status().isBadRequest)
            .andExpect(jsonPath("$.code").value("INVALID_REQUEST"))
            .andExpect(jsonPath("$.message", containsString("transport")))
        perform(post("/api/v1/trips").jsonBody(tripRequest() - "companionType"))
            .andExpect(status().isBadRequest)
            .andExpect(jsonPath("$.message", containsString("companionType")))

        assertThat(AiServerStub.requestCount).isZero()
        assertThat(fixtures.count("trips")).isZero()
    }

    @Test
    fun `여행을 조회하고 이름과 메모를 고치고 삭제한다`() {
        val beach = fixtures.place("해운대 해수욕장", "HAEUNDAE")
        val tripId = createTrip(AiDay("SUNNY", listOf(AiStop(beach))))["tripId"].asLong()

        perform(get("/api/v1/trips/$tripId"))
            .andExpect(status().isOk)
            .andExpect(jsonPath("$.data.tripId").value(tripId))
            .andExpect(jsonPath("$.data.dailySchedules[0].places[0].placeName").value("해운대 해수욕장"))

        perform(put("/api/v1/trips/$tripId").jsonBody(mapOf("title" to "  우리 부산 여행 ", "memo" to "숙소 체크인 3시")))
            .andExpect(status().isOk)
            .andExpect(jsonPath("$.data.title").value("우리 부산 여행"))
            .andExpect(jsonPath("$.data.memo").value("숙소 체크인 3시"))
            .andExpect(jsonPath("$.data.dailySchedules").doesNotExist())
        perform(put("/api/v1/trips/$tripId").jsonBody(mapOf("title" to " ")))
            .andExpect(status().isBadRequest)

        perform(delete("/api/v1/trips/$tripId"))
            .andExpect(status().isOk)
            .andExpect(jsonPath("$.data.id").value(tripId))
        perform(get("/api/v1/trips/$tripId"))
            .andExpect(status().isNotFound)
            .andExpect(jsonPath("$.code").value("TRIP_NOT_FOUND"))
        assertThat(fixtures.isSoftDeleted(tripId)).isTrue()
    }
}
