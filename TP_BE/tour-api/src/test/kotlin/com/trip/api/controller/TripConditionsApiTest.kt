package com.trip.api.controller

import com.fasterxml.jackson.databind.JsonNode
import com.trip.api.client.AiRewriteDayInput
import com.trip.api.client.AiRewritePlaceInput
import com.trip.api.client.AiRewriteReasonsRequest
import com.trip.api.common.BusinessException
import com.trip.api.common.ErrorCode
import com.trip.api.dto.TripConditionsRequest
import com.trip.api.dto.TripConditionsResponse
import com.trip.api.dto.TripCreateRequest
import com.trip.api.security.JwtTokenProvider
import com.trip.api.security.TripOwner
import com.trip.api.service.ConditionChangePlan
import com.trip.api.service.DescriptionRefreshJob
import com.trip.api.service.RouteLeg
import com.trip.api.service.RouteStops
import com.trip.api.service.ScheduleCommandService
import com.trip.api.service.ScheduleDescriptionRefreshService
import com.trip.api.service.ScheduleMoves
import com.trip.api.service.TripCommandService
import com.trip.api.service.TripConditionsSnapshot
import com.trip.api.service.TripService
import com.trip.api.support.AiDay
import com.trip.api.support.AiResponses
import com.trip.api.support.AiServerStub
import com.trip.api.support.AiStop
import com.trip.api.support.IntegrationTestSupport
import com.trip.core.domain.schedule.MoveSource
import com.trip.core.domain.trip.CompanionType
import com.trip.core.domain.trip.Transport
import kotlinx.coroutines.runBlocking
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put
import org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath
import org.springframework.test.web.servlet.result.MockMvcResultMatchers.status
import java.time.LocalDate

/** TR-003 조건: 여행 조건 변경 (이슈 #43, V7) */
class TripConditionsApiTest : IntegrationTestSupport() {
    @Autowired
    private lateinit var refreshService: ScheduleDescriptionRefreshService

    @Autowired
    private lateinit var tripService: TripService

    @Autowired
    private lateinit var tripCommandService: TripCommandService

    @Autowired
    private lateinit var scheduleCommandService: ScheduleCommandService

    @Autowired
    private lateinit var jwtTokenProvider: JwtTokenProvider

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

    /**
     * 조건 변경을 계획만 한다. 적용(apply)하기 전에 다른 변경을 끼워 넣어, AI를 기다리는 사이
     * 다른 요청이 끝난 경우를 재현한다 (이슈 #67)
     */
    private fun plan(body: Map<String, Any>): ConditionChangePlan = tripCommandService.planConditionChange(
        tripId,
        objectMapper.convertValue(body, TripConditionsRequest::class.java),
        TripOwner(null, currentGuestId()),
    )

    private fun currentGuestId(): String =
        requireNotNull(jwtTokenProvider.parseGuestToken(requireNotNull(guestCookie).value))

    private fun apply(plan: ConditionChangePlan): TripConditionsResponse =
        runBlocking { tripService.applyConditionChange(plan) }

    private fun assertConflict(plan: ConditionChangePlan) {
        assertThatThrownBy { apply(plan) }.isInstanceOfSatisfying(BusinessException::class.java) {
            assertThat(it.errorCode).isEqualTo(ErrorCode.TRIP_CONDITIONS_CONFLICT)
        }
    }

    /** 1일차를 placeIds 순서로 저장한다 (PLAN-001). 추천 이유는 처음 AI 문구를 그대로 보낸다 */
    private fun saveDay1(vararg placeIds: Long, memo: String? = null) {
        val firstReasons = mapOf(aquarium to "비 오는 날 실내 전시", restaurant to "아쿠아리움 근처 점심")
        val places = placeIds.map { mapOf("placeId" to it, "reason" to firstReasons[it], "memo" to memo) }
        perform(post("/api/v1/schedules").jsonBody(mapOf("scheduleId" to day1ScheduleId, "places" to places)))
            .andExpect(status().isOk)
    }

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
        assertThat(AiServerStub.requestCount).isZero()
    }

    @Test
    fun `지역을 바꾸면 AI로 일정을 다시 만들고 새 일정이 새 원본이 된다`() {
        // 사용자가 이름과 메모를 바꿔 둔다
        perform(put("/api/v1/trips/$tripId").jsonBody(mapOf("title" to "우리 부산 여행", "memo" to "KTX 9시")))
            .andExpect(status().isOk)
        AiServerStub.respondJson(
            AiServerStub.SCHEDULE,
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

        val recorded = AiServerStub.takeRequest(AiServerStub.SCHEDULE)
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
    fun `일자를 늘리거나 줄이면 바뀐 일수로 다시 만든다`() {
        AiServerStub.respondJson(
            AiServerStub.SCHEDULE,
            AiResponses.schedule(AiDay("RAIN", listOf(AiStop(aquarium))), AiDay("SUNNY", listOf(AiStop(restaurant)))),
        )

        change(conditions(end = tripStart.plusDays(1)))
            .andExpect(status().isOk)
            .andExpect(jsonPath("$.data.change").value("REGENERATED"))
            .andExpect(jsonPath("$.data.endDate").value(tripStart.plusDays(1).toString()))
            .andExpect(jsonPath("$.data.dailySchedules.length()").value(2))
            .andExpect(jsonPath("$.data.dailySchedules[1].places[0].placeId").value(restaurant))

        AiServerStub.respondJson(
            AiServerStub.SCHEDULE,
            AiResponses.schedule(AiDay("SUNNY", listOf(AiStop(restaurant)))),
        )
        change(conditions())
            .andExpect(status().isOk)
            .andExpect(jsonPath("$.data.change").value("REGENERATED"))
            .andExpect(jsonPath("$.data.endDate").value(tripStart.toString()))
            .andExpect(jsonPath("$.data.dailySchedules.length()").value(1))
            .andExpect(jsonPath("$.data.dailySchedules[0].places[0].placeId").value(restaurant))
    }

    @Test
    fun `지역 순서만 바꿔도 다시 만들고 지역 목록 순서가 바뀐다`() {
        val schedule = AiResponses.schedule(AiDay("SUNNY", listOf(AiStop(aquarium), AiStop(mokpoPort))))
        AiServerStub.respondJson(AiServerStub.SCHEDULE, schedule)
        change(conditions(regionCodes = listOf("6", "38")))
            .andExpect(status().isOk)
            .andExpect(jsonPath("$.data.regions[0].regionCode").value("PUSAN"))
            .andExpect(jsonPath("$.data.regions[1].regionCode").value("JEONNAM_GWANGJU"))

        AiServerStub.respondJson(AiServerStub.SCHEDULE, schedule)
        change(conditions(regionCodes = listOf("38", "6")))
            .andExpect(status().isOk)
            .andExpect(jsonPath("$.data.change").value("REGENERATED"))
            .andExpect(jsonPath("$.data.regionCode").value("JEONNAM_GWANGJU"))
            .andExpect(jsonPath("$.data.regions[0].regionCode").value("JEONNAM_GWANGJU"))
            .andExpect(jsonPath("$.data.regions[1].regionCode").value("PUSAN"))
    }

    @Test
    fun `다시 만들다 AI가 실패하거나 쓸 수 있는 장소를 주지 않으면 여행과 일정은 그대로다`() {
        change(conditions(regionCodes = listOf("38")))
            .andExpect(status().isBadGateway)
            .andExpect(jsonPath("$.code").value("AI_SERVICE_ERROR"))
        AiServerStub.respondJson(AiServerStub.SCHEDULE, AiResponses.schedule(AiDay("SUNNY", listOf(AiStop(999_999L)))))
        change(conditions(regionCodes = listOf("38")))
            .andExpect(status().isBadGateway)
            .andExpect(jsonPath("$.code").value("AI_INVALID_RESPONSE"))

        val after = detail()
        assertThat(after["regionCode"].asText()).isEqualTo("PUSAN")
        assertThat(after["dailySchedules"][0]["scheduleId"].asLong()).isEqualTo(day1ScheduleId)
        assertThat(after["dailySchedules"][0]["places"][0]["placeId"].asLong()).isEqualTo(aquarium)
    }

    @Test
    fun `이동수단만 바꾸면 장소·순서는 두고 이동 정보를 다시 계산하고 추천 이유·동선 설명을 새로 쓴다`() {
        val beforeMeters = detail()["dailySchedules"][0]["places"][0]["moveToNext"]["distanceMeters"].asInt()
        AiServerStub.respondJson(AiServerStub.REASONS, rewriteResponse("WALK"))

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
        val recorded = AiServerStub.takeRequest(AiServerStub.REASONS)
        assertThat(recorded.body.readUtf8()).contains("\"transport\":\"WALK\"").contains("비 오는 날 실내 전시")
        // 원본 순서와 같아서 새 이동수단으로 계산한 이동 정보와 새로 쓴 문구가 원본에도 들어간다 (옛 값이 남지 않는다)
        perform(get("/api/v1/schedules/$day1ScheduleId/original"))
            .andExpect(jsonPath("$.data.places[0].moveToNext.distanceMeters").value(afterMeters))
            .andExpect(jsonPath("$.data.places[0].reason").value("WALK 기준 1번 이유"))
            .andExpect(jsonPath("$.data.routeDescription").value("WALK 기준으로 다시 쓴 동선 설명"))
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
        AiServerStub.respondJson(AiServerStub.REASONS, rewriteResponse("FAMILY_WITH_KIDS"))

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
    fun `문구를 다시 쓴 뒤 메모만 고쳐 저장해도 새 동선 설명이 남고 원본 문구도 새 조건 것이다`() {
        AiServerStub.respondJson(AiServerStub.REASONS, rewriteResponse("FAMILY_WITH_KIDS"))
        change(conditions(companionType = "FAMILY_WITH_KIDS", travelerCount = 4))
            .andExpect(jsonPath("$.data.descriptionsRefreshed").value(true))

        // 순서는 그대로(원본 순서) 두고 메모만 고쳐 저장
        perform(
            post("/api/v1/schedules").jsonBody(
                mapOf(
                    "scheduleId" to day1ScheduleId,
                    "places" to
                        listOf(
                            mapOf("placeId" to aquarium, "reason" to "FAMILY_WITH_KIDS 기준 1번 이유", "memo" to "유모차"),
                            mapOf("placeId" to restaurant, "reason" to "FAMILY_WITH_KIDS 기준 2번 이유"),
                        ),
                ),
            ),
        ).andExpect(status().isOk)
            .andExpect(jsonPath("$.data.routeDescription").value("FAMILY_WITH_KIDS 기준으로 다시 쓴 동선 설명"))

        // [처음 일정으로 되돌리기]도 새 조건 문구를 준다
        perform(get("/api/v1/schedules/$day1ScheduleId/original"))
            .andExpect(jsonPath("$.data.routeDescription").value("FAMILY_WITH_KIDS 기준으로 다시 쓴 동선 설명"))
            .andExpect(jsonPath("$.data.places[0].reason").value("FAMILY_WITH_KIDS 기준 1번 이유"))
            .andExpect(jsonPath("$.data.places[0].memo").value("유모차"))
    }

    @Test
    fun `편집 저장 뒤 비동기 문구 갱신은 그 사이 여행 조건이 바뀌었으면 늦게 온 결과를 버린다`() {
        // 조건을 바꾼다 (AI는 실패로 답해 문구는 그대로, 조건만 바뀜)
        change(conditions(companionType = "FAMILY_WITH_KIDS", travelerCount = 4))
            .andExpect(jsonPath("$.data.descriptionsRefreshed").value(false))
        val placeIds = fixtures.schedulePlaceIds(day1ScheduleId)
        val request =
            AiRewriteReasonsRequest(
                companionType = "FRIENDS",
                travelerCount = 3,
                transport = "PUBLIC_TRANSIT",
                dailySchedules =
                listOf(
                    AiRewriteDayInput(
                        day = 1,
                        places = listOf(AiRewritePlaceInput(step = 1, placeId = aquarium, placeName = "부산 아쿠아리움")),
                    ),
                ),
            )
        AiServerStub.respondJson(AiServerStub.REASONS, rewriteResponse("LATE"))
        fun editJob(conditions: TripConditionsSnapshot) = DescriptionRefreshJob(
            scheduleId = day1ScheduleId,
            schedulePlaceIds = placeIds,
            conditions = conditions,
            preserveReasonSteps = emptySet(),
            rewritesOriginal = false,
            aiRequest = request,
        )

        // 조건을 바꾸기 전(친구 3명)에 요청한 갱신이 늦게 도착한 경우 → 버린다
        val before = TripConditionsSnapshot(CompanionType.FRIENDS, 3, Transport.PUBLIC_TRANSIT)
        refreshService.refreshAfterEdit(editJob(before))
        AiServerStub.takeRequest(AiServerStub.REASONS)
        awaitAsyncTasks()
        assertThat(detail()["dailySchedules"][0]["places"][0]["reason"].asText()).isEqualTo("비 오는 날 실내 전시")

        // 지금 조건과 같은 갱신은 반영한다 (대조군)
        val now = TripConditionsSnapshot(CompanionType.FAMILY_WITH_KIDS, 4, Transport.PUBLIC_TRANSIT)
        refreshService.refreshAfterEdit(editJob(now))
        awaitAsyncTasks()
        assertThat(detail()["dailySchedules"][0]["places"][0]["reason"].asText()).isEqualTo("LATE 기준 1번 이유")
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
        assertThat(AiServerStub.requestCount).isZero()
    }

    @Test
    fun `순서를 바꿔 둔 일차는 조건을 바꿔도 원본 문구를 그대로 둔다`() {
        saveDay1(restaurant, aquarium)
        awaitAsyncTasks()
        AiServerStub.respondJson(AiServerStub.REASONS, rewriteResponse("WALK"))

        change(conditions(transport = "WALK"))
            .andExpect(jsonPath("$.data.descriptionsRefreshed").value(true))
            .andExpect(jsonPath("$.data.dailySchedules[0].places[0].reason").value("WALK 기준 1번 이유"))
        // 원본 순서에 맞는 새 문구가 없어 원본은 조건을 바꾸기 전 문구다 (decisions/0027 4항)
        perform(get("/api/v1/schedules/$day1ScheduleId/original"))
            .andExpect(jsonPath("$.data.places[0].reason").value("비 오는 날 실내 전시"))
            .andExpect(jsonPath("$.data.routeDescription").value(org.hamcrest.Matchers.startsWith("비가 와서")))
    }

    @Test
    fun `조건을 바꾸는 사이 다른 조건 변경이 먼저 끝나면 409이고 먼저 끝난 변경이 남는다`() {
        val stale = plan(conditions(transport = "WALK"))
        AiServerStub.respondJson(AiServerStub.REASONS, rewriteResponse("FAMILY_WITH_KIDS"))
        change(conditions(companionType = "FAMILY_WITH_KIDS", travelerCount = 4)).andExpect(status().isOk)

        // 그대로 적용하면 동행·인원을 계획할 때의 값(친구 3명)으로 되돌린다
        assertConflict(stale)
        val after = detail()
        assertThat(after["transport"].asText()).isEqualTo("PUBLIC_TRANSIT")
        assertThat(after["companionType"].asText()).isEqualTo("FAMILY_WITH_KIDS")
        assertThat(after["dailySchedules"][0]["places"][0]["reason"].asText()).isEqualTo("FAMILY_WITH_KIDS 기준 1번 이유")
    }

    @Test
    fun `지역을 바꿔 다시 만드는 사이 일정을 편집하면 409이고 편집한 일정이 남는다`() {
        AiServerStub.respondJsonAfter(
            AiServerStub.SCHEDULE,
            AiResponses.schedule(AiDay("SUNNY", listOf(AiStop(mokpoPort)))),
        ) { saveDay1(restaurant, aquarium) }

        // FE는 이 상태와 코드로 다시 불러오기를 안내한다
        change(conditions(regionCodes = listOf("38")))
            .andExpect(status().isConflict)
            .andExpect(jsonPath("$.code").value("TRIP_CONDITIONS_CONFLICT"))
        val after = detail()
        assertThat(after["regionCode"].asText()).isEqualTo("PUSAN")
        assertThat(after["dailySchedules"][0]["scheduleId"].asLong()).isEqualTo(day1ScheduleId)
        assertThat(after["dailySchedules"][0]["places"][0]["placeId"].asLong()).isEqualTo(restaurant)
    }

    @Test
    fun `문구를 다시 쓰는 사이 순서를 바꿔 저장한 일차는 새 조건으로 비동기로 다시 쓴다`() {
        val plan = plan(conditions(transport = "WALK"))
        // 조건 변경이 AI를 기다리는 사이 순서를 바꿔 저장한다. 동선 설명이 비고, 그 저장의 문구 갱신은 실패한다
        // (옛 조건으로 요청해서, 성공해도 조건이 바뀐 뒤에 오면 버려진다)
        saveDay1(restaurant, aquarium)
        awaitAsyncTasks()
        AiServerStub.respondJson(AiServerStub.REASONS, rewriteResponse("WALK"))

        // 이 일차는 계획할 때와 장소 행이 달라 조건 변경의 AI 결과를 쓰지 않는다
        assertThat(apply(plan).descriptionsRefreshed).isFalse()
        awaitAsyncTasks()

        val day1 = detail()["dailySchedules"][0]
        assertThat(day1["places"][0]["placeId"].asLong()).isEqualTo(restaurant)
        assertThat(day1["routeDescription"].asText()).isEqualTo("WALK 기준으로 다시 쓴 동선 설명")
        assertThat(day1["places"][0]["reason"].asText()).isEqualTo("WALK 기준 1번 이유")
        assertThat(day1["places"][1]["reason"].asText()).isEqualTo("WALK 기준 2번 이유")
        // 편집 저장의 갱신(실패) → 조건 변경(옛 순서) → 새 조건·새 순서로 다시 쓰기
        AiServerStub.takeRequest(AiServerStub.REASONS)
        AiServerStub.takeRequest(AiServerStub.REASONS)
        val retry = AiServerStub.takeRequest(AiServerStub.REASONS).body.readUtf8()
        assertThat(retry).contains("\"transport\":\"WALK\"")
        assertThat(retry.indexOf("\"placeId\":$restaurant")).isLessThan(retry.indexOf("\"placeId\":$aquarium"))
    }

    @Test
    fun `문구를 다시 쓰는 사이 메모만 고쳐 저장한 일차는 원본 문구도 새 조건으로 다시 쓴다`() {
        val plan = plan(conditions(transport = "WALK"))
        // 원본 순서 그대로 메모만 고쳐 저장한다. 장소 행이 새로 생겨 조건 변경은 이 일차를 건너뛴다
        saveDay1(aquarium, restaurant, memo = "우산")
        AiServerStub.respondJson(AiServerStub.REASONS, rewriteResponse("WALK"))

        assertThat(apply(plan).descriptionsRefreshed).isFalse()
        awaitAsyncTasks()

        val day1 = detail()["dailySchedules"][0]
        assertThat(day1["places"][0]["reason"].asText()).isEqualTo("WALK 기준 1번 이유")
        assertThat(day1["places"][0]["memo"].asText()).isEqualTo("우산")
        // 원본 문구도 바꿔야 [처음 일정으로 되돌리기]가 옛 조건 문구를 되살리지 않는다
        perform(get("/api/v1/schedules/$day1ScheduleId/original"))
            .andExpect(jsonPath("$.data.routeDescription").value("WALK 기준으로 다시 쓴 동선 설명"))
            .andExpect(jsonPath("$.data.places[0].reason").value("WALK 기준 1번 이유"))
    }

    @Test
    fun `이동수단을 바꾼 뒤 옛 이동수단으로 계산한 이동 정보가 늦게 오면 저장하지 않는다`() {
        val oldStops =
            RouteStops(day1ScheduleId, fixtures.schedulePlaceIds(day1ScheduleId), emptyList(), Transport.PUBLIC_TRANSIT)
        AiServerStub.respondJson(AiServerStub.REASONS, rewriteResponse("WALK"))
        change(conditions(transport = "WALK")).andExpect(status().isOk)
        val walkMeters = detail()["dailySchedules"][0]["places"][0]["moveToNext"]["distanceMeters"].asInt()

        scheduleCommandService.saveMoves(
            listOf(ScheduleMoves(oldStops, listOf(RouteLeg(99_999, 999, MoveSource.ESTIMATE)))),
        )
        val after = detail()["dailySchedules"][0]["places"][0]["moveToNext"]["distanceMeters"].asInt()
        assertThat(after).isEqualTo(walkMeters)
    }

    @Test
    fun `일정이 만들어지지 않은 여행(GENERATING·FAILED)은 조건을 바꿀 수 없다`() {
        val request = objectMapper.convertValue(tripRequest(end = tripStart), TripCreateRequest::class.java)
        val generatingId = tripCommandService.createGeneratingTrip(request, null, currentGuestId()).tripId
        val body = conditions(transport = "WALK")
        perform(put("/api/v1/trips/$generatingId/conditions").jsonBody(body))
            .andExpect(status().isBadRequest)
            .andExpect(jsonPath("$.code").value("INVALID_REQUEST"))

        tripCommandService.markFailed(generatingId)
        perform(put("/api/v1/trips/$generatingId/conditions").jsonBody(body))
            .andExpect(status().isBadRequest)
            .andExpect(jsonPath("$.code").value("INVALID_REQUEST"))
        assertThat(AiServerStub.requestCount).isZero()
    }

    @Test
    fun `없는 여행은 404다`() {
        perform(put("/api/v1/trips/999999/conditions").jsonBody(conditions()))
            .andExpect(status().isNotFound)
            .andExpect(jsonPath("$.code").value("TRIP_NOT_FOUND"))
    }
}
