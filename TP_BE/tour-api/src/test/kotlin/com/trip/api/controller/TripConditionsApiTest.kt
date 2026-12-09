package com.trip.api.controller

import com.fasterxml.jackson.databind.JsonNode
import com.trip.api.support.AiDay
import com.trip.api.support.AiResponses
import com.trip.api.support.AiServerStub
import com.trip.api.support.AiStop
import com.trip.api.support.IntegrationTestSupport
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put
import org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath
import org.springframework.test.web.servlet.result.MockMvcResultMatchers.status
import java.time.LocalDate

/** TR-003 조건: 여행 조건 변경 (이슈 #43, V7) */
class TripConditionsApiTest : IntegrationTestSupport() {
    private var aquarium = 0L
    private var restaurant = 0L
    private var mokpoPort = 0L
    private var mokpoMarket = 0L
    private var tripId = 0L
    private var day1ScheduleId = 0L

    @BeforeEach
    fun setUp() {
        givenBusan()
        givenJeonnamGwangju()
        // 위도 0.009도 ≈ 1km 간격 (구간 이동 정보가 0이 아니도록)
        aquarium = fixtures.place("부산 아쿠아리움", "HAEUNDAE", category = "CULTURE", indoor = true, latitude = 35.150)
        restaurant = fixtures.place("해운대 대구탕", "HAEUNDAE", category = "RESTAURANT", indoor = true, latitude = 35.159)
        mokpoPort = fixtures.place("목포항", "MOKPO", latitude = 34.780, longitude = 126.380)
        mokpoMarket = fixtures.place("목포 시장", "MOKPO", category = "SHOPPING", latitude = 34.789, longitude = 126.380)
        val detail =
            createTrip(
                AiDay(
                    "RAIN",
                    listOf(
                        AiStop(aquarium, "10:30", "12:30", reason = "비 오는 날 실내 전시"),
                        AiStop(restaurant, "12:45", "13:45", reason = "아쿠아리움 근처 점심"),
                    ),
                    routeDescription = "비가 와서 실내 아쿠아리움부터 보고 근처에서 점심을 먹어요.",
                ),
            )
        tripId = detail["tripId"].asLong()
        day1ScheduleId = detail["dailySchedules"][0]["scheduleId"].asLong()
        // TR-001 요청을 비우고, 이후 AI 호출은 테스트마다 응답을 정하지 않으면 실패(500)로 답한다
        AiServerStub.reset()
    }

    /** 지금 조건(부산 "6", 하루, 친구 3명, 대중교통)에서 바꿀 것만 넘긴다 */
    private fun conditions(
        regionCodes: List<String> = listOf("6"),
        start: LocalDate = tripStart,
        end: LocalDate = tripStart,
        companionType: String = "FRIENDS",
        travelerCount: Int = 3,
        transport: String = "PUBLIC_TRANSIT",
    ) = mapOf(
        "regionCodes" to regionCodes,
        "startDate" to start.toString(),
        "endDate" to end.toString(),
        "companionType" to companionType,
        "travelerCount" to travelerCount,
        "transport" to transport,
    )

    private fun change(body: Map<String, Any>) = perform(put("/api/v1/trips/$tripId/conditions").jsonBody(body))

    private fun detail(): JsonNode = perform(get("/api/v1/trips/$tripId")).andExpect(status().isOk).data()

    private fun rewriteResponse(transport: String) =
        """
        {
          "dailySchedules": [
            {
              "day": 1,
              "routeDescription": "$transport 기준으로 다시 쓴 동선 설명",
              "places": [
                {"step": 1, "placeId": $aquarium, "reason": "$transport 기준 1번 이유"},
                {"step": 2, "placeId": $restaurant, "reason": "$transport 기준 2번 이유"}
              ]
            }
          ]
        }
        """.trimIndent()

    @Test
    fun `아무것도 안 바꾸면 그대로 두고 AI를 부르지 않는다`() {
        change(conditions())
            .andExpect(status().isOk)
            .andExpect(jsonPath("$.data.change").value("UNCHANGED"))
            .andExpect(jsonPath("$.data.descriptionsRefreshed").value(true))
            .andExpect(jsonPath("$.data.dailySchedules[0].scheduleId").value(day1ScheduleId))
        assertThat(AiServerStub.pendingRequestCount()).isZero()
    }

    @Test
    fun `지역을 바꾸면 AI로 일정을 다시 만들고 새 일정이 새 원본이 된다`() {
        // 사용자가 이름과 메모를 바꿔 둔다
        perform(put("/api/v1/trips/$tripId").jsonBody(mapOf("title" to "우리 부산 여행", "memo" to "KTX 9시")))
            .andExpect(status().isOk)
        AiServerStub.respondJson(
            AiResponses.schedule(
                AiDay("SUNNY", listOf(AiStop(mokpoPort, "10:00", "11:30"), AiStop(mokpoMarket, "12:00", "13:00"))),
                tripName = "목포 하루",
            ),
        )

        val result =
            change(conditions(regionCodes = listOf("38")))
                .andExpect(status().isOk)
                .andExpect(jsonPath("$.data.change").value("REGENERATED"))
                .andExpect(jsonPath("$.data.regionCode").value("JEONNAM_GWANGJU"))
                .andExpect(jsonPath("$.data.regions.length()").value(1))
                .andExpect(jsonPath("$.data.dailySchedules[0].places[0].placeId").value(mokpoPort))
                .andExpect(jsonPath("$.data.dailySchedules[0].places[1].placeId").value(mokpoMarket))
                // 이름은 예전 지역에 맞춘 것이라 AI가 새로 지은 이름으로 바꾸고, 메모는 그대로 둔다
                .andExpect(jsonPath("$.data.title").value("목포 하루"))
                .andExpect(jsonPath("$.data.memo").value("KTX 9시"))
                .andExpect(jsonPath("$.data.dailySchedules[0].places[0].moveToNext.source").value("ESTIMATE"))
                .data()

        val recorded = AiServerStub.takeRequest()
        assertThat(recorded.path).isEqualTo("/api/v1/ai/schedule")
        assertThat(recorded.body.readUtf8()).contains("\"regionCodes\":[\"38\"]")

        val newScheduleId = result["dailySchedules"][0]["scheduleId"].asLong()
        assertThat(newScheduleId).isNotEqualTo(day1ScheduleId)
        perform(get("/api/v1/schedules/$newScheduleId/original"))
            .andExpect(status().isOk)
            .andExpect(jsonPath("$.data.places[0].placeId").value(mokpoPort))
            .andExpect(jsonPath("$.data.places[0].moveToNext.distanceMeters").isNumber)
        perform(get("/api/v1/schedules/$day1ScheduleId/original")).andExpect(status().isNotFound)
    }

    @Test
    fun `일자를 늘리면 늘어난 일수로 다시 만든다`() {
        AiServerStub.respondJson(
            AiResponses.schedule(AiDay("RAIN", listOf(AiStop(aquarium))), AiDay("SUNNY", listOf(AiStop(restaurant)))),
        )

        change(conditions(end = tripStart.plusDays(1)))
            .andExpect(status().isOk)
            .andExpect(jsonPath("$.data.change").value("REGENERATED"))
            .andExpect(jsonPath("$.data.endDate").value(tripStart.plusDays(1).toString()))
            .andExpect(jsonPath("$.data.dailySchedules.length()").value(2))
            .andExpect(jsonPath("$.data.dailySchedules[1].places[0].placeId").value(restaurant))
    }

    @Test
    fun `지역 순서만 바꿔도 다시 만들고 지역 목록 순서가 바뀐다`() {
        val schedule = AiResponses.schedule(AiDay("SUNNY", listOf(AiStop(aquarium), AiStop(mokpoPort))))
        AiServerStub.respondJson(schedule)
        change(conditions(regionCodes = listOf("6", "38")))
            .andExpect(status().isOk)
            .andExpect(jsonPath("$.data.regions[0].regionCode").value("PUSAN"))
            .andExpect(jsonPath("$.data.regions[1].regionCode").value("JEONNAM_GWANGJU"))

        AiServerStub.respondJson(schedule)
        change(conditions(regionCodes = listOf("38", "6")))
            .andExpect(status().isOk)
            .andExpect(jsonPath("$.data.change").value("REGENERATED"))
            .andExpect(jsonPath("$.data.regionCode").value("JEONNAM_GWANGJU"))
            .andExpect(jsonPath("$.data.regions[0].regionCode").value("JEONNAM_GWANGJU"))
            .andExpect(jsonPath("$.data.regions[1].regionCode").value("PUSAN"))
    }

    @Test
    fun `다시 만들다 AI가 실패하면 여행과 일정은 그대로다`() {
        change(conditions(regionCodes = listOf("38")))
            .andExpect(status().isBadGateway)
            .andExpect(jsonPath("$.code").value("AI_SERVICE_ERROR"))

        val after = detail()
        assertThat(after["regionCode"].asText()).isEqualTo("PUSAN")
        assertThat(after["dailySchedules"][0]["scheduleId"].asLong()).isEqualTo(day1ScheduleId)
        assertThat(after["dailySchedules"][0]["places"][0]["placeId"].asLong()).isEqualTo(aquarium)
    }

    @Test
    fun `이동수단만 바꾸면 장소·순서는 두고 이동 정보를 다시 계산하고 추천 이유·동선 설명을 새로 쓴다`() {
        val beforeMeters = detail()["dailySchedules"][0]["places"][0]["moveToNext"]["distanceMeters"].asInt()
        AiServerStub.respondJson(rewriteResponse("WALK"))

        val result =
            change(conditions(transport = "WALK"))
                .andExpect(status().isOk)
                .andExpect(jsonPath("$.data.change").value("REWRITTEN"))
                .andExpect(jsonPath("$.data.descriptionsRefreshed").value(true))
                .andExpect(jsonPath("$.data.transport").value("WALK"))
                .andExpect(jsonPath("$.data.dailySchedules[0].scheduleId").value(day1ScheduleId))
                .andExpect(jsonPath("$.data.dailySchedules[0].places[0].placeId").value(aquarium))
                .andExpect(jsonPath("$.data.dailySchedules[0].places[0].reason").value("WALK 기준 1번 이유"))
                .andExpect(jsonPath("$.data.dailySchedules[0].places[1].reason").value("WALK 기준 2번 이유"))
                .andExpect(jsonPath("$.data.dailySchedules[0].routeDescription").value("WALK 기준으로 다시 쓴 동선 설명"))
                .data()

        // 대중교통 추정(직선 × 1.3) → 도보 추정(직선 × 1.2)
        val afterMeters = result["dailySchedules"][0]["places"][0]["moveToNext"]["distanceMeters"].asInt()
        assertThat(afterMeters).isNotEqualTo(beforeMeters)
        val recorded = AiServerStub.takeRequest()
        assertThat(recorded.path).isEqualTo("/api/v1/ai/reasons")
        assertThat(recorded.body.readUtf8()).contains("\"transport\":\"WALK\"").contains("비 오는 날 실내 전시")
        // 원본 순서와 같아서 새 이동수단으로 계산한 값이 원본에도 들어간다 (옛 이동수단 값이 남지 않는다)
        perform(get("/api/v1/schedules/$day1ScheduleId/original"))
            .andExpect(jsonPath("$.data.places[0].moveToNext.distanceMeters").value(afterMeters))
            .andExpect(jsonPath("$.data.places[0].reason").value("비 오는 날 실내 전시"))
    }

    @Test
    fun `동행·인원만 바꾸면 이동 정보와 메모는 그대로 두고 추천 이유만 새로 쓴다`() {
        perform(
            post("/api/v1/schedules").jsonBody(
                mapOf(
                    "scheduleId" to day1ScheduleId,
                    "places" to
                        listOf(
                            mapOf("placeId" to aquarium, "startTime" to "10:30", "endTime" to "12:30", "memo" to "입장권"),
                            mapOf("placeId" to restaurant, "startTime" to "12:45", "endTime" to "13:45"),
                        ),
                ),
            ),
        ).andExpect(status().isOk)
        val beforeMove = detail()["dailySchedules"][0]["places"][0]["moveToNext"]
        AiServerStub.respondJson(rewriteResponse("FAMILY_WITH_KIDS"))

        change(conditions(companionType = "FAMILY_WITH_KIDS", travelerCount = 4))
            .andExpect(status().isOk)
            .andExpect(jsonPath("$.data.change").value("REWRITTEN"))
            .andExpect(jsonPath("$.data.companionType").value("FAMILY_WITH_KIDS"))
            .andExpect(jsonPath("$.data.travelerCount").value(4))
            .andExpect(jsonPath("$.data.dailySchedules[0].places[0].reason").value("FAMILY_WITH_KIDS 기준 1번 이유"))
            .andExpect(jsonPath("$.data.dailySchedules[0].places[0].memo").value("입장권"))
            .andExpect(
                jsonPath("$.data.dailySchedules[0].places[0].moveToNext.distanceMeters")
                    .value(beforeMove["distanceMeters"].asInt()),
            )
    }

    @Test
    fun `추천 이유 다시 쓰기가 실패해도 조건은 바꾸고 문구는 그대로 둔다`() {
        change(conditions(companionType = "FAMILY_WITH_KIDS", travelerCount = 4))
            .andExpect(status().isOk)
            .andExpect(jsonPath("$.data.change").value("REWRITTEN"))
            .andExpect(jsonPath("$.data.descriptionsRefreshed").value(false))
            .andExpect(jsonPath("$.data.companionType").value("FAMILY_WITH_KIDS"))
            .andExpect(jsonPath("$.data.dailySchedules[0].places[0].reason").value("비 오는 날 실내 전시"))
            .andExpect(
                jsonPath("$.data.dailySchedules[0].routeDescription").value(org.hamcrest.Matchers.startsWith("비가 와서")),
            )
    }

    @Test
    fun `인원 규칙과 다시 만들 때의 기간 규칙은 TR-001과 같다`() {
        change(conditions(companionType = "SOLO", travelerCount = 2))
            .andExpect(status().isBadRequest)
            .andExpect(jsonPath("$.code").value("INVALID_REQUEST"))
        val yesterday = LocalDate.now(com.trip.api.common.KST).minusDays(1)
        change(conditions(regionCodes = listOf("38"), start = yesterday, end = yesterday))
            .andExpect(status().isBadRequest)
            .andExpect(jsonPath("$.code").value("INVALID_REQUEST"))
        change(conditions(regionCodes = listOf("NOWHERE")))
            .andExpect(status().isBadRequest)
            .andExpect(jsonPath("$.code").value("REGION_NOT_FOUND"))
        assertThat(AiServerStub.pendingRequestCount()).isZero()
    }

    @Test
    fun `없는 여행은 404다`() {
        perform(put("/api/v1/trips/999999/conditions").jsonBody(conditions()))
            .andExpect(status().isNotFound)
            .andExpect(jsonPath("$.code").value("TRIP_NOT_FOUND"))
    }
}
