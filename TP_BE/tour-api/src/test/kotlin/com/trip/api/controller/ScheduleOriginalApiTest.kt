package com.trip.api.controller

import com.trip.api.support.AiDay
import com.trip.api.support.AiServerStub
import com.trip.api.support.AiStop
import com.trip.api.support.IntegrationTestSupport
import org.assertj.core.api.Assertions.assertThat
import org.hamcrest.Matchers.nullValue
import org.hamcrest.Matchers.startsWith
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post
import org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath
import org.springframework.test.web.servlet.result.MockMvcResultMatchers.status

/** 일정 원본(AI 생성본) 보관과 되살리기 (이슈 #45, V6) */
class ScheduleOriginalApiTest : IntegrationTestSupport() {
    private var aquarium = 0L
    private var restaurant = 0L
    private var cafe = 0L
    private var tripId = 0L
    private var day1ScheduleId = 0L

    @BeforeEach
    fun setUp() {
        givenBusan()
        // 위도 0.009도 ≈ 1km 간격 (구간 이동 정보가 0이 아니도록)
        aquarium = fixtures.place("부산 아쿠아리움", "HAEUNDAE", category = "CULTURE", indoor = true, latitude = 35.150)
        restaurant = fixtures.place("해운대 대구탕", "HAEUNDAE", category = "RESTAURANT", indoor = true, latitude = 35.159)
        cafe = fixtures.place("달맞이길 카페", "HAEUNDAE", category = "CAFE", indoor = true, latitude = 35.177)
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
        // setUp의 TR-001 요청(/api/v1/ai/schedule)을 비우고, 이후 AI 호출(편집 후 문구 재생성)은 실패로 답하게 한다.
        // 그대로 두면 가짜 AI가 TR-001 응답을 다시 주고, 그 안의 동선 설명이 재생성 결과로 들어간다
        AiServerStub.reset()
    }

    private fun save(vararg places: Map<String, Any>) = perform(
        post("/api/v1/schedules").jsonBody(mapOf("scheduleId" to day1ScheduleId, "places" to places.toList())),
    ).andExpect(status().isOk)

    private fun currentReasons(): List<String?> = perform(get("/api/v1/trips/$tripId"))
        .andExpect(status().isOk)
        .data()["dailySchedules"][0]["places"]
        .map { it["reason"].asText(null) }

    /** 비동기 반영을 기다린다 (최대 3초) */
    private fun waitUntil(condition: () -> Boolean) {
        val deadline = System.currentTimeMillis() + 3_000
        while (!condition()) {
            check(System.currentTimeMillis() < deadline) { "3초 안에 비동기 결과가 반영되지 않았습니다." }
            Thread.sleep(50)
        }
    }

    @Test
    fun `원본은 편집해도 AI가 처음 만든 순서·시각·추천 이유·동선 설명·이동 정보 그대로다`() {
        // 순서를 바꾸고 카페를 더하고, 아쿠아리움에 메모를 단다
        save(
            mapOf("placeId" to restaurant, "reason" to "내가 고친 이유"),
            mapOf("placeId" to aquarium, "memo" to "입장권 예매"),
            mapOf("placeId" to cafe),
        )

        perform(get("/api/v1/schedules/$day1ScheduleId/original"))
            .andExpect(status().isOk)
            .andExpect(jsonPath("$.data.tripId").value(tripId))
            .andExpect(jsonPath("$.data.scheduleId").value(day1ScheduleId))
            .andExpect(jsonPath("$.data.routeDescription").value(startsWith("비가 와서")))
            .andExpect(jsonPath("$.data.places.length()").value(2))
            .andExpect(jsonPath("$.data.places[0].placeId").value(aquarium))
            .andExpect(jsonPath("$.data.places[0].startTime").value("10:30"))
            .andExpect(jsonPath("$.data.places[0].endTime").value("12:30"))
            .andExpect(jsonPath("$.data.places[0].reason").value("비 오는 날 실내 전시"))
            // 메모는 원본에 없고, 지금 일정의 같은 장소 메모를 넣어 준다 (되돌려 저장해도 메모가 지워지지 않게)
            .andExpect(jsonPath("$.data.places[0].memo").value("입장권 예매"))
            // TR-001 직후 계산한 이동 정보가 원본에도 기록돼 있다
            .andExpect(jsonPath("$.data.places[0].moveToNext.source").value("ESTIMATE"))
            .andExpect(jsonPath("$.data.places[0].moveToNext.distanceMeters").isNumber)
            .andExpect(jsonPath("$.data.places[1].placeId").value(restaurant))
            .andExpect(jsonPath("$.data.places[1].reason").value("아쿠아리움 근처 점심"))
            .andExpect(jsonPath("$.data.places[1].moveToNext").value(nullValue()))
            .andExpect(jsonPath("$.data.totalMoveMinutes").isNumber)

        // 지금 일정은 편집한 대로다
        perform(get("/api/v1/trips/$tripId"))
            .andExpect(jsonPath("$.data.dailySchedules[0].places.length()").value(3))
            .andExpect(jsonPath("$.data.dailySchedules[0].places[0].placeId").value(restaurant))
            .andExpect(jsonPath("$.data.dailySchedules[0].routeDescription").value(nullValue()))
    }

    @Test
    fun `원본과 같은 장소·순서로 저장하면 동선 설명과 이동 정보를 되살리고 AI 문구를 다시 만들지 않는다`() {
        // 순서를 바꿔 저장하면 동선 설명이 비고 AI 문구 재생성을 부른다 (가짜 AI는 실패로 답해 일정은 그대로)
        save(mapOf("placeId" to restaurant), mapOf("placeId" to aquarium))
        assertThat(AiServerStub.takeRequest().path).isEqualTo("/api/v1/ai/reasons")
        // 원본 이동 정보를 알아볼 수 있는 값으로 바꿔 둔다 (다시 계산하면 ESTIMATE가 된다)
        fixtures.setOriginalMove(day1ScheduleId, visitOrder = 1, meters = 1_234, minutes = 7, source = "KAKAO")

        // 원본 순서로 되돌려 저장 (FE는 원본 조회 값을 그대로 보낸다)
        save(
            mapOf("placeId" to aquarium, "startTime" to "10:30", "endTime" to "12:30", "reason" to "비 오는 날 실내 전시"),
            mapOf("placeId" to restaurant, "startTime" to "12:45", "endTime" to "13:45", "reason" to "아쿠아리움 근처 점심"),
        ).andExpect(jsonPath("$.data.routeDescription").value(startsWith("비가 와서")))
            .andExpect(jsonPath("$.data.places[0].moveToNext.distanceMeters").value(1_234))
            .andExpect(jsonPath("$.data.places[0].moveToNext.source").value("KAKAO"))
            .andExpect(jsonPath("$.data.totalMoveMinutes").value(7))

        Thread.sleep(500) // 비동기 재생성을 불렀다면 그 사이 요청이 들어온다
        assertThat(AiServerStub.requestCount).isZero()
        perform(get("/api/v1/trips/$tripId"))
            .andExpect(jsonPath("$.data.dailySchedules[0].routeDescription").value(startsWith("비가 와서")))
    }

    @Test
    fun `순서를 바꿔 AI가 이유를 다시 쓴 뒤 원본 순서로 되돌려 저장하면 고치지 않은 이유도 원본 이유로 돌아온다`() {
        // 1) 순서를 바꿔 저장 → 비동기 AI가 중간 순서 기준으로 이유를 다시 쓴다
        AiServerStub.respondJson(
            """
            {
              "dailySchedules": [
                {
                  "day": 1,
                  "routeDescription": "중간 순서 동선 설명",
                  "places": [
                    {"step": 1, "placeId": $restaurant, "reason": "중간 순서 대구탕 이유"},
                    {"step": 2, "placeId": $aquarium, "reason": "중간 순서 아쿠아리움 이유"}
                  ]
                }
              ]
            }
            """.trimIndent(),
        )
        save(mapOf("placeId" to restaurant), mapOf("placeId" to aquarium))
        waitUntil { currentReasons() == listOf("중간 순서 대구탕 이유", "중간 순서 아쿠아리움 이유") }
        AiServerStub.reset()

        // 2) FE처럼 지금 이유를 그대로 보내며 원본 순서로 되돌려 저장
        save(
            mapOf("placeId" to aquarium, "reason" to "중간 순서 아쿠아리움 이유"),
            mapOf("placeId" to restaurant, "reason" to "중간 순서 대구탕 이유"),
        ).andExpect(jsonPath("$.data.routeDescription").value(startsWith("비가 와서")))
            .andExpect(jsonPath("$.data.places[0].reason").value("비 오는 날 실내 전시"))
            .andExpect(jsonPath("$.data.places[1].reason").value("아쿠아리움 근처 점심"))
    }

    @Test
    fun `원본 순서로 되돌리면서 이번에 직접 고친 이유는 그대로 둔다`() {
        save(mapOf("placeId" to restaurant), mapOf("placeId" to aquarium))

        save(
            mapOf("placeId" to aquarium, "reason" to "내가 고친 아쿠아리움 이유"),
            mapOf("placeId" to restaurant),
        ).andExpect(jsonPath("$.data.places[0].reason").value("내가 고친 아쿠아리움 이유"))
            .andExpect(jsonPath("$.data.places[1].reason").value("아쿠아리움 근처 점심"))
    }

    @Test
    fun `원본과 순서가 같아도 순서를 바꾸지 않은 저장은 지금 동선 설명을 그대로 둔다`() {
        // 여행 조건 변경 등으로 지금 설명이 원본보다 새것인 상황
        fixtures.setRouteDescription(day1ScheduleId, "새 조건으로 다시 쓴 설명")

        save(
            mapOf("placeId" to aquarium, "memo" to "입장권 예매"),
            mapOf("placeId" to restaurant),
        ).andExpect(jsonPath("$.data.routeDescription").value("새 조건으로 다시 쓴 설명"))
            .andExpect(jsonPath("$.data.places[0].memo").value("입장권 예매"))
    }

    @Test
    fun `원본이 없는 일정(V6 전에 만든 일정)은 404이고, 원본 순서로 저장해도 동선 설명은 비운다`() {
        fixtures.removeOriginal(day1ScheduleId)

        perform(get("/api/v1/schedules/$day1ScheduleId/original"))
            .andExpect(status().isNotFound)
            .andExpect(jsonPath("$.code").value("SCHEDULE_ORIGINAL_NOT_FOUND"))

        save(mapOf("placeId" to restaurant), mapOf("placeId" to aquarium))
        save(mapOf("placeId" to aquarium), mapOf("placeId" to restaurant))
            .andExpect(jsonPath("$.data.routeDescription").value(nullValue()))
    }

    @Test
    fun `없는 일정의 원본은 404다`() {
        perform(get("/api/v1/schedules/999999/original"))
            .andExpect(status().isNotFound)
            .andExpect(jsonPath("$.code").value("SCHEDULE_NOT_FOUND"))
    }
}
