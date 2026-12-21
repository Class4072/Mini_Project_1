package com.trip.api.controller

import com.lowagie.text.pdf.PdfReader
import com.lowagie.text.pdf.parser.PdfTextExtractor
import com.trip.api.support.AiDay
import com.trip.api.support.AiServerStub
import com.trip.api.support.AiStop
import com.trip.api.support.AsyncTasks
import com.trip.api.support.IntegrationTestSupport
import okhttp3.mockwebserver.MockResponse
import org.apache.poi.xssf.usermodel.XSSFWorkbook
import org.assertj.core.api.Assertions.assertThat
import org.hamcrest.Matchers.containsString
import org.hamcrest.Matchers.nullValue
import org.hamcrest.Matchers.startsWith
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put
import org.springframework.test.web.servlet.result.MockMvcResultMatchers.content
import org.springframework.test.web.servlet.result.MockMvcResultMatchers.header
import org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath
import org.springframework.test.web.servlet.result.MockMvcResultMatchers.status
import java.io.ByteArrayInputStream
import java.util.concurrent.TimeUnit

class ScheduleApiTest : IntegrationTestSupport() {
    private var aquarium = 0L
    private var restaurant = 0L
    private var beach = 0L
    private var cafe = 0L
    private var tripId = 0L
    private var day1ScheduleId = 0L

    @BeforeEach
    fun setUp() {
        givenBusan()
        // 위도 0.009도 ≈ 1km 간격으로 둔다 (구간 이동 정보가 0이 아니도록)
        aquarium =
            fixtures.place(
                "부산 아쿠아리움",
                "HAEUNDAE",
                category = "CULTURE",
                indoor = true,
                address = "부산 해운대구",
                latitude = 35.150,
            )
        restaurant = fixtures.place("해운대 대구탕", "HAEUNDAE", category = "RESTAURANT", indoor = true, latitude = 35.159)
        beach = fixtures.place("해운대 해수욕장", "HAEUNDAE", latitude = 35.168)
        cafe = fixtures.place("달맞이길 카페", "HAEUNDAE", category = "CAFE", indoor = true, latitude = 35.177)
        val detail =
            createTrip(
                AiDay(
                    "RAIN",
                    listOf(AiStop(aquarium, "10:30", "12:30"), AiStop(restaurant, "12:45", "13:45")),
                    routeDescription = "비가 와서 실내 아쿠아리움부터 보고 근처에서 점심을 먹어요.",
                ),
                AiDay("SUNNY", listOf(AiStop(beach))),
            )
        tripId = detail["tripId"].asLong()
        day1ScheduleId = detail["dailySchedules"][0]["scheduleId"].asLong()
    }

    @Test
    fun `하루 일정을 고치면 요청 순서대로 방문 순서를 다시 매겨 저장한다`() {
        val request =
            mapOf(
                "scheduleId" to day1ScheduleId,
                "places" to
                    listOf(
                        mapOf("placeId" to restaurant, "startTime" to "12:00", "endTime" to "13:00"),
                        mapOf(
                            "placeId" to cafe,
                            "startTime" to "13:10",
                            "endTime" to "14:00",
                            "reason" to "식후 커피",
                            "memo" to "  창가 자리 예약  ",
                        ),
                        mapOf("placeId" to aquarium, "memo" to " "),
                    ),
            )

        perform(post("/api/v1/schedules").jsonBody(request))
            .andExpect(status().isOk)
            .andExpect(jsonPath("$.data.tripId").value(tripId))
            .andExpect(jsonPath("$.data.scheduleId").value(day1ScheduleId))
            .andExpect(jsonPath("$.data.places.length()").value(3))
            .andExpect(jsonPath("$.data.places[0].placeName").value("해운대 대구탕"))
            .andExpect(jsonPath("$.data.places[0].memo").value(nullValue()))
            .andExpect(jsonPath("$.data.places[1].step").value(2))
            // 요청의 reason은 쓰지 않는다. 새 장소라 AI가 다시 쓰기 전까지 비어 있다 (이슈 #68)
            .andExpect(jsonPath("$.data.places[1].reason").value(nullValue()))
            .andExpect(jsonPath("$.data.places[1].memo").value("창가 자리 예약"))
            .andExpect(jsonPath("$.data.places[1].stayTimeMinutes").value(50))
            .andExpect(jsonPath("$.data.places[2].startTime").value(nullValue()))
            .andExpect(jsonPath("$.data.places[2].memo").value(nullValue()))

        perform(get("/api/v1/trips/$tripId"))
            .andExpect(jsonPath("$.data.dailySchedules[0].places[0].placeName").value("해운대 대구탕"))
            .andExpect(jsonPath("$.data.dailySchedules[0].places[1].memo").value("창가 자리 예약"))
            .andExpect(jsonPath("$.data.dailySchedules[0].places[2].placeName").value("부산 아쿠아리움"))
            .andExpect(jsonPath("$.data.dailySchedules[1].places[0].placeName").value("해운대 해수욕장"))
    }

    @Test
    fun `순서를 바꾸면 AI 동선 설명을 비운다`() {
        perform(get("/api/v1/trips/$tripId"))
            .andExpect(jsonPath("$.data.dailySchedules[0].routeDescription").value(startsWith("비가 와서")))
        val submittedBefore = AsyncTasks.submittedCount

        perform(
            post("/api/v1/schedules").jsonBody(
                mapOf(
                    "scheduleId" to day1ScheduleId,
                    "places" to listOf(mapOf("placeId" to restaurant), mapOf("placeId" to aquarium)),
                ),
            ),
        ).andExpect(status().isOk)
            .andExpect(jsonPath("$.data.routeDescription").value(nullValue()))

        // 대기 장치가 비동기 실행기에 붙어 있는지 여기서 확인한다. 떨어지면 awaitAsyncTasks를 쓰는 테스트가 기다리지 않고 통과한다
        assertThat(AsyncTasks.submittedCount).isGreaterThan(submittedBefore)
        // 비동기 문구 갱신은 가짜 AI가 실패로 답해 설명이 비어 있는 채로 끝난다
        awaitAsyncTasks()
        perform(get("/api/v1/trips/$tripId"))
            .andExpect(jsonPath("$.data.dailySchedules[0].routeDescription").value(nullValue()))
    }

    @Test
    fun `순서를 바꾸면 바뀐 순서로 구간 이동 정보와 일자별 합계를 다시 계산한다`() {
        perform(get("/api/v1/trips/$tripId"))
            .andExpect(jsonPath("$.data.dailySchedules[0].routeDescription").value(startsWith("비가 와서")))
            .andExpect(jsonPath("$.data.dailySchedules[0].places[0].moveToNext.source").value("ESTIMATE"))

        // 대구탕(35.159) → 카페(35.177) 약 2km, 카페 → 아쿠아리움(35.150) 약 3km
        val saved =
            perform(
                post("/api/v1/schedules").jsonBody(
                    mapOf(
                        "scheduleId" to day1ScheduleId,
                        "places" to
                            listOf(
                                mapOf("placeId" to restaurant),
                                mapOf("placeId" to cafe),
                                mapOf("placeId" to aquarium),
                            ),
                    ),
                ),
            ).andExpect(status().isOk)
                .andExpect(jsonPath("$.data.routeDescription").value(nullValue()))
                .andExpect(jsonPath("$.data.places[2].moveToNext").value(nullValue()))
                .data()

        val legs = (0..1).map { saved["places"][it]["moveToNext"] }
        assertThat(legs[0]["distanceMeters"].asInt()).isBetween(2_580, 2_630) // 2,001m × 1.3
        assertThat(legs[1]["distanceMeters"].asInt()).isBetween(3_880, 3_930) // 3,002m × 1.3
        assertThat(saved["totalMoveMinutes"].asInt()).isEqualTo(legs.sumOf { it["durationMinutes"].asInt() })
        assertThat(saved["totalDistanceMeters"].asInt()).isEqualTo(legs.sumOf { it["distanceMeters"].asInt() })

        perform(get("/api/v1/trips/$tripId"))
            .andExpect(jsonPath("$.data.dailySchedules[0].routeDescription").value(nullValue()))
            .andExpect(jsonPath("$.data.dailySchedules[0].totalMoveMinutes").value(saved["totalMoveMinutes"].asInt()))
    }

    @Test
    fun `장소와 순서는 그대로 두고 시간·메모만 고치면 AI 동선 설명을 남긴다`() {
        perform(
            post("/api/v1/schedules").jsonBody(
                mapOf(
                    "scheduleId" to day1ScheduleId,
                    "places" to
                        listOf(
                            mapOf(
                                "placeId" to aquarium,
                                "startTime" to "11:00",
                                "endTime" to "12:00",
                                "memo" to "입장권 예매",
                            ),
                            mapOf("placeId" to restaurant),
                        ),
                ),
            ),
        ).andExpect(status().isOk)
            .andExpect(jsonPath("$.data.routeDescription").value(startsWith("비가 와서")))
            .andExpect(jsonPath("$.data.places[0].moveToNext.distanceMeters").isNumber)
            .andExpect(jsonPath("$.data.places[0].memo").value("입장권 예매"))
    }

    @Test
    fun `순서를 그대로 두고 메모만 고치면 이동 정보를 다시 계산하지 않고 그대로 옮긴다`() {
        // 테스트는 카카오 키가 없어 다시 계산하면 ESTIMATE가 된다. 알아볼 수 있는 값을 넣어 두고 남는지 본다
        fixtures.setMove(day1ScheduleId, visitOrder = 1, meters = 1_234, minutes = 7, source = "KAKAO")

        perform(
            post("/api/v1/schedules").jsonBody(
                mapOf(
                    "scheduleId" to day1ScheduleId,
                    "places" to
                        listOf(
                            mapOf("placeId" to aquarium, "memo" to "입장권 예매"),
                            mapOf("placeId" to restaurant),
                        ),
                ),
            ),
        ).andExpect(status().isOk)
            .andExpect(jsonPath("$.data.places[0].moveToNext.distanceMeters").value(1_234))
            .andExpect(jsonPath("$.data.places[0].moveToNext.durationMinutes").value(7))
            .andExpect(jsonPath("$.data.places[0].moveToNext.source").value("KAKAO"))
            .andExpect(jsonPath("$.data.places[1].moveToNext").value(nullValue()))
            .andExpect(jsonPath("$.data.totalMoveMinutes").value(7))
            .andExpect(jsonPath("$.data.totalDistanceMeters").value(1_234))

        perform(get("/api/v1/trips/$tripId"))
            .andExpect(jsonPath("$.data.dailySchedules[0].places[0].moveToNext.source").value("KAKAO"))
    }

    @Test
    fun `순서는 그대로여도 이동 정보가 비어 있으면 이번 저장에서 계산한다`() {
        fixtures.clearMoves(day1ScheduleId)

        perform(
            post("/api/v1/schedules").jsonBody(
                mapOf(
                    "scheduleId" to day1ScheduleId,
                    "places" to listOf(mapOf("placeId" to aquarium), mapOf("placeId" to restaurant)),
                ),
            ),
        ).andExpect(status().isOk)
            .andExpect(jsonPath("$.data.places[0].moveToNext.source").value("ESTIMATE"))
            .andExpect(jsonPath("$.data.places[0].moveToNext.distanceMeters").isNumber)
            .andExpect(jsonPath("$.data.totalMoveMinutes").isNumber)
    }

    @Test
    fun `장소 메모는 500자까지 받는다`() {
        perform(
            post("/api/v1/schedules").jsonBody(
                mapOf(
                    "scheduleId" to day1ScheduleId,
                    "places" to listOf(mapOf("placeId" to beach, "memo" to "가".repeat(501))),
                ),
            ),
        ).andExpect(status().isBadRequest)
            .andExpect(jsonPath("$.code").value("INVALID_REQUEST"))
            .andExpect(jsonPath("$.message", containsString("장소 메모")))
    }

    @Test
    fun `없는 장소나 거꾸로 된 시각이 있으면 400이고 기존 일정은 그대로다`() {
        perform(
            post("/api/v1/schedules").jsonBody(
                mapOf(
                    "scheduleId" to day1ScheduleId,
                    "places" to listOf(mapOf("placeId" to 999_999)),
                ),
            ),
        )
            .andExpect(status().isBadRequest)
            .andExpect(jsonPath("$.code").value("PLACE_NOT_FOUND"))
        perform(
            post("/api/v1/schedules").jsonBody(
                mapOf(
                    "scheduleId" to day1ScheduleId,
                    "places" to listOf(mapOf("placeId" to beach, "startTime" to "15:00", "endTime" to "14:00")),
                ),
            ),
        ).andExpect(status().isBadRequest)
            .andExpect(jsonPath("$.message", containsString("places[0]")))
        perform(post("/api/v1/schedules").jsonBody(mapOf("scheduleId" to 999_999, "places" to emptyList<Any>())))
            .andExpect(status().isNotFound)
            .andExpect(jsonPath("$.code").value("SCHEDULE_NOT_FOUND"))

        perform(get("/api/v1/trips/$tripId"))
            .andExpect(jsonPath("$.data.dailySchedules[0].places.length()").value(2))
    }

    @Test
    fun `공유 링크로 여행 전체를 읽기 전용으로 보고 메모는 빠진다`() {
        perform(put("/api/v1/trips/$tripId").jsonBody(mapOf("title" to "부산 여행", "memo" to "비밀 메모")))
        perform(
            post("/api/v1/schedules").jsonBody(
                mapOf(
                    "scheduleId" to day1ScheduleId,
                    "places" to listOf(mapOf("placeId" to aquarium, "memo" to "비밀 장소 메모")),
                ),
            ),
        ).andExpect(status().isOk)

        val first = perform(post("/api/v1/schedules/share").jsonBody(mapOf("scheduleId" to day1ScheduleId)))
        first
            .andExpect(status().isOk)
            .andExpect(jsonPath("$.data.shareUrl", startsWith("https://trp.test/s/")))
        val token = first.data()["token"].asText()
        assertThat(token).hasSize(43)

        // 다시 만들면 같은 링크
        perform(post("/api/v1/schedules/share").jsonBody(mapOf("scheduleId" to day1ScheduleId)))
            .andExpect(jsonPath("$.data.token").value(token))

        perform(get("/api/v1/shares/$token"))
            .andExpect(status().isOk)
            .andExpect(jsonPath("$.data.title").value("부산 여행"))
            .andExpect(jsonPath("$.data.memo").value(nullValue()))
            .andExpect(jsonPath("$.data.dailySchedules.length()").value(2))
            .andExpect(jsonPath("$.data.dailySchedules[0].places[0].placeName").value("부산 아쿠아리움"))
            .andExpect(jsonPath("$.data.dailySchedules[0].places[0].memo").value(nullValue()))

        perform(get("/api/v1/shares/no-such-token")).andExpect(status().isNotFound)
        perform(delete("/api/v1/trips/$tripId"))
        perform(get("/api/v1/shares/$token"))
            .andExpect(status().isNotFound)
            .andExpect(jsonPath("$.code").value("SHARE_NOT_FOUND"))
    }

    @Test
    fun `엑셀로 여행 전체 일정을 내려받는다`() {
        val response =
            perform(get("/api/v1/schedules/$day1ScheduleId/export/excel"))
                .andExpect(status().isOk)
                .andExpect(content().contentType("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"))
                .andExpect(header().string("Content-Disposition", containsString("filename*=UTF-8''")))
                .andReturn()
                .response

        XSSFWorkbook(ByteArrayInputStream(response.contentAsByteArray)).use { workbook ->
            val sheet = workbook.getSheet("여행 일정")
            val texts = sheet.flatMap { row -> row.map { it.toString() } }
            assertThat(texts).contains("비 오는 부산 1박 2일", "부산 아쿠아리움", "해운대 대구탕", "해운대 해수욕장", "문화시설")
        }
    }

    @Test
    fun `PDF로 여행 전체 일정을 내려받는다`() {
        val response =
            perform(get("/api/v1/schedules/$day1ScheduleId/export/pdf"))
                .andExpect(status().isOk)
                .andExpect(content().contentType("application/pdf"))
                .andReturn()
                .response

        val reader = PdfReader(response.contentAsByteArray)
        val text = (1..reader.numberOfPages).joinToString("\n") { PdfTextExtractor(reader).getTextFromPage(it) }
        assertThat(text).contains("부산 아쿠아리움", "해운대 해수욕장", "1일차")
        reader.close()
    }

    @Test
    fun `순서를 바꿔 저장하면 비동기로 AI 동선 설명과 위치가 바뀐 장소·새 장소의 추천 이유를 채우고 요청의 이유는 쓰지 않는다`() {
        val aiRewriteResponse =
            """
            {
              "dailySchedules": [
                {
                  "day": 1,
                  "routeDescription": "해운대 대구탕으로 점심을 먹고 달맞이길 카페로 이어지는 비 오는 날 동선입니다.",
                  "places": [
                    {"step": 1, "placeId": $restaurant, "reason": "AI가 다시 쓴 1번 이유"},
                    {"step": 2, "placeId": $cafe, "reason": "식사 후 빗소리와 함께 쉬기 좋은 달맞이길 카페입니다."}
                  ]
                }
              ]
            }
            """.trimIndent()
        AiServerStub.respondJson(AiServerStub.REASONS, aiRewriteResponse)

        val request =
            mapOf(
                "scheduleId" to day1ScheduleId,
                "places" to
                    listOf(
                        mapOf(
                            "placeId" to restaurant,
                            "startTime" to "12:00",
                            "endTime" to "13:00",
                            "reason" to "내가 직접 고친 맛집 이유",
                        ),
                        mapOf("placeId" to cafe, "startTime" to "13:15", "endTime" to "14:15"),
                    ),
            )

        perform(post("/api/v1/schedules").jsonBody(request))
            .andExpect(status().isOk)
            .andExpect(jsonPath("$.data.routeDescription").value(nullValue()))
            // AI 결과가 오기 전까지는 그 장소의 지금 이유다 (요청의 이유가 아님, 이슈 #68)
            .andExpect(jsonPath("$.data.places[0].reason").value("추천 이유"))

        val recorded = AiServerStub.takeRequest(AiServerStub.REASONS)
        assertThat(recorded.body.readUtf8()).doesNotContain("내가 직접 고친 맛집 이유")

        // 비동기 DB 반영이 끝난 뒤 다시 조회해 확인
        awaitAsyncTasks()
        val day1 = perform(get("/api/v1/trips/$tripId")).data()["dailySchedules"][0]
        val updatedDesc = day1["routeDescription"].asText(null)
        val restaurantReason = day1["places"][0]["reason"].asText(null)
        val cafeReason = day1["places"][1]["reason"].asText(null)

        assertThat(updatedDesc)
            .isEqualTo("해운대 대구탕으로 점심을 먹고 달맞이길 카페로 이어지는 비 오는 날 동선입니다.")
        assertThat(restaurantReason).isEqualTo("AI가 다시 쓴 1번 이유")
        assertThat(cafeReason).isEqualTo("식사 후 빗소리와 함께 쉬기 좋은 달맞이길 카페입니다.")
    }

    @Test
    fun `AI가 이유를 다시 쓴 뒤 저장 응답의 옛 이유를 보내며 같은 순서로 다시 저장해도 AI가 쓴 이유가 남는다`() {
        // 1) 순서를 바꿔 저장 → 위치가 바뀐 두 장소의 이유를 AI가 다시 쓴다. FE는 저장 응답의 옛 이유를 들고 있다
        respondRewrittenReasons("1차", restaurant, aquarium)
        val staleReasons =
            saveDay1(mapOf("placeId" to restaurant), mapOf("placeId" to aquarium))
                .data()["places"]
                .map { it["reason"].asText(null) }
        AiServerStub.takeRequest(AiServerStub.REASONS)
        awaitAsyncTasks()
        assertThat(day1Reasons()).containsExactly("1차 1번 이유", "1차 2번 이유")

        // 2) 새로고침 없이 옛 이유를 보내며 메모만 고쳐 같은 순서로 저장 (이슈 #68)
        saveDay1(
            mapOf("placeId" to restaurant, "reason" to staleReasons[0], "memo" to "예약"),
            mapOf("placeId" to aquarium, "reason" to staleReasons[1]),
        )
        awaitAsyncTasks()
        assertThat(day1Reasons()).containsExactly("1차 1번 이유", "1차 2번 이유")
        // 다시 쓸 장소가 없어 AI를 다시 부르지 않는다
        assertThat(AiServerStub.requestCount(AiServerStub.REASONS)).isZero()
    }

    @Test
    fun `새 장소·앞 장소가 바뀐 장소·시간대가 바뀐 장소만 이유를 다시 쓰고 나머지는 지금 이유를 둔다`() {
        // 1) 끝에 카페를 더한다 → 새 장소(3번)만 다시 쓴다. 같은 자리·같은 앞 장소·같은 시간대인 1·2번은 둔다
        respondRewrittenReasons("1차", aquarium, restaurant, cafe)
        saveDay1(
            mapOf("placeId" to aquarium, "startTime" to "10:30", "endTime" to "12:30"),
            mapOf("placeId" to restaurant, "startTime" to "12:45", "endTime" to "13:45"),
            mapOf("placeId" to cafe, "startTime" to "14:00", "endTime" to "15:00"),
        )
        awaitAsyncTasks()
        assertThat(day1Reasons()).containsExactly("추천 이유", "추천 이유", "1차 3번 이유")

        // 2) 순서는 그대로 두고 카페만 저녁으로 미룬다 (오후 → 저녁) → 순서가 같아도 AI를 불러 3번만 다시 쓴다
        respondRewrittenReasons("2차", aquarium, restaurant, cafe)
        saveDay1(
            mapOf("placeId" to aquarium, "startTime" to "10:30", "endTime" to "12:30"),
            mapOf("placeId" to restaurant, "startTime" to "12:45", "endTime" to "13:45"),
            mapOf("placeId" to cafe, "startTime" to "18:00", "endTime" to "19:00"),
        )
        awaitAsyncTasks()
        assertThat(day1Reasons()).containsExactly("추천 이유", "추천 이유", "2차 3번 이유")

        // 3) 2번을 해수욕장으로 바꾼다 → 새 장소(2번)와, 같은 자리·같은 시간대여도 앞 장소가 바뀐 3번을 다시 쓴다
        respondRewrittenReasons("3차", aquarium, beach, cafe)
        saveDay1(
            mapOf("placeId" to aquarium, "startTime" to "10:30", "endTime" to "12:30"),
            mapOf("placeId" to beach, "startTime" to "12:45", "endTime" to "13:45"),
            mapOf("placeId" to cafe, "startTime" to "18:00", "endTime" to "19:00"),
        )
        awaitAsyncTasks()
        assertThat(day1Reasons()).containsExactly("추천 이유", "3차 2번 이유", "3차 3번 이유")
    }

    private fun saveDay1(vararg places: Map<String, Any?>) =
        perform(post("/api/v1/schedules").jsonBody(mapOf("scheduleId" to day1ScheduleId, "places" to places.toList())))
            .andExpect(status().isOk)

    private fun day1Reasons(): List<String?> = perform(get("/api/v1/trips/$tripId"))
        .andExpect(status().isOk)
        .data()["dailySchedules"][0]["places"]
        .map { it["reason"].asText(null) }

    /** 비동기 문구 갱신(/reasons) 응답을 정한다. 장소마다 "{tag} {step}번 이유" */
    private fun respondRewrittenReasons(tag: String, vararg placeIds: Long) {
        val places =
            placeIds.mapIndexed { index, id ->
                """{"step": ${index + 1}, "placeId": $id, "reason": "$tag ${index + 1}번 이유"}"""
            }
        AiServerStub.respondJson(
            AiServerStub.REASONS,
            """{"dailySchedules": [{"day": 1, "routeDescription": "$tag 동선 설명", "places": [${places.joinToString()}]}]}""",
        )
    }

    @Test
    fun `AI 문구가 오기 전에 같은 순서로 메모를 고쳐 다시 저장하면 늦게 온 AI 결과는 버린다`() {
        val aiRewriteResponse =
            """
            {
              "dailySchedules": [
                {
                  "day": 1,
                  "routeDescription": "늦게 도착한 AI 동선 설명",
                  "places": [
                    {"step": 1, "placeId": $restaurant, "reason": "늦게 도착한 AI 1번 이유"},
                    {"step": 2, "placeId": $aquarium, "reason": "늦게 도착한 AI 2번 이유"}
                  ]
                }
              ]
            }
            """.trimIndent()
        // AI 재생성 응답은 1초 늦게 준다
        AiServerStub.respond(
            AiServerStub.REASONS,
            MockResponse()
                .setHeader("Content-Type", "application/json")
                .setBody(aiRewriteResponse)
                .setBodyDelay(1, TimeUnit.SECONDS),
        )

        // 1) 순서를 바꿔 저장 → 비동기 AI 재생성 시작
        perform(
            post("/api/v1/schedules").jsonBody(
                mapOf(
                    "scheduleId" to day1ScheduleId,
                    "places" to listOf(mapOf("placeId" to restaurant), mapOf("placeId" to aquarium)),
                ),
            ),
        ).andExpect(status().isOk)
        AiServerStub.takeRequest(AiServerStub.REASONS)

        // 2) AI가 답하기 전에 같은 순서로 2번 장소 메모만 고쳐 다시 저장 (장소 행이 새로 만들어진다)
        perform(
            post("/api/v1/schedules").jsonBody(
                mapOf(
                    "scheduleId" to day1ScheduleId,
                    "places" to
                        listOf(
                            mapOf("placeId" to restaurant),
                            mapOf("placeId" to aquarium, "memo" to "내가 쓴 메모"),
                        ),
                ),
            ),
        ).andExpect(status().isOk)

        // 3) AI 응답(1초 뒤)과 비동기 반영이 끝나기를 기다린 뒤, 늦게 온 결과가 버려졌는지 본다
        awaitAsyncTasks()
        perform(get("/api/v1/trips/$tripId"))
            .andExpect(jsonPath("$.data.dailySchedules[0].places[1].memo").value("내가 쓴 메모"))
            .andExpect(jsonPath("$.data.dailySchedules[0].places[0].reason").value("추천 이유"))
            .andExpect(jsonPath("$.data.dailySchedules[0].places[1].reason").value("추천 이유"))
            .andExpect(jsonPath("$.data.dailySchedules[0].routeDescription").value(nullValue()))
    }

    @Test
    fun `대체 장소 추천의 반경이 범위를 벗어나면 500이 아니라 400이다`() {
        perform(
            get("/api/v1/schedules/$day1ScheduleId/alternatives")
                .param("placeId", aquarium.toString())
                .param("radiusMeter", "50"),
        ).andExpect(status().isBadRequest)
            .andExpect(jsonPath("$.success").value(false))
            .andExpect(jsonPath("$.code").value("INVALID_REQUEST"))
            .andExpect(jsonPath("$.message").value(containsString("반경은 100m 이상")))
    }

    @Test
    fun `대체 장소 추천은 PlaceSummaryResponse 형식으로 AI 결과를 돌려주고 실패 시 주변 장소로 폴백한다`() {
        val museum = fixtures.place("부산 시립미술관", "HAEUNDAE", category = "CULTURE", indoor = true)
        val aiAltResponse =
            """
            {
              "places": [
                {
                  "placeId": $museum,
                  "name": "부산 시립미술관",
                  "category": "CULTURE",
                  "address": "부산 해운대구",
                  "latitude": 35.1664,
                  "longitude": 129.1365,
                  "isIndoor": true,
                  "imageUrl": null,
                  "distanceMeters": 950,
                  "reason": "비 오는 날씨에 부담 없이 들르기 좋은 실내 대체 장소입니다 (거리 약 950m)."
                }
              ]
            }
            """.trimIndent()
        AiServerStub.respondJson(AiServerStub.ALTERNATIVES, aiAltResponse)

        perform(get("/api/v1/schedules/$day1ScheduleId/alternatives").param("placeId", aquarium.toString()))
            .andExpect(status().isOk)
            .andExpect(jsonPath("$.data.length()").value(1))
            .andExpect(jsonPath("$.data[0].placeId").value(museum))
            .andExpect(jsonPath("$.data[0].isIndoor").value(true))
            .andExpect(jsonPath("$.data[0].distanceMeters").value(950))
            .andExpect(jsonPath("$.data[0].reason").value(containsString("실내 대체 장소")))

        val recorded = AiServerStub.takeRequest(AiServerStub.ALTERNATIVES)

        // AI 서비스 오류 시 MAP-004 주변 조회(중복 제외)로 폴백
        AiServerStub.respond(AiServerStub.ALTERNATIVES, MockResponse().setResponseCode(500))
        perform(get("/api/v1/schedules/$day1ScheduleId/alternatives").param("placeId", aquarium.toString()))
            .andExpect(status().isOk)
            .andExpect(jsonPath("$.data[0].placeId").value(museum))
    }

    @Test
    fun `하루 동선 최적화는 저장하지 않고 미리보기와 같은 기준의 비교 수치와 제안을 돌려준다`() {
        // 위도 순서: aquarium(35.150) < restaurant(35.159) < cafe(35.177)
        // 저장 순서(aquarium -> cafe -> restaurant)는 되돌아가고, AI 제안(aquarium -> restaurant -> cafe)은 직진 순서
        val threeStopTrip =
            createTrip(AiDay("RAIN", listOf(AiStop(aquarium), AiStop(cafe), AiStop(restaurant))))
        AiServerStub.reset()
        val threeStopTripId = threeStopTrip["tripId"].asLong()
        val threeStopScheduleId = threeStopTrip["dailySchedules"][0]["scheduleId"].asLong()

        val aiOptimizeResponse =
            """
            {
              "places": [
                {"step": 1, "placeId": $aquarium, "placeName": "부산 아쿠아리움"},
                {"step": 2, "placeId": $restaurant, "placeName": "해운대 대구탕"},
                {"step": 3, "placeId": $cafe, "placeName": "달맞이길 카페"}
              ],
              "beforeTotalMoveMinutes": 999,
              "beforeTotalDistanceMeters": 99999,
              "afterTotalMoveMinutes": 1,
              "afterTotalDistanceMeters": 100,
              "suggestion": "AI 자체 계산 문구(BE가 덮어써야 함)"
            }
            """.trimIndent()
        AiServerStub.respondJson(AiServerStub.OPTIMIZE, aiOptimizeResponse)

        val beforePreview =
            perform(
                post("/api/v1/schedules/preview").jsonBody(
                    mapOf(
                        "scheduleId" to threeStopScheduleId,
                        "places" to
                            listOf(
                                mapOf("placeId" to aquarium),
                                mapOf("placeId" to cafe),
                                mapOf("placeId" to restaurant),
                            ),
                    ),
                ),
            ).andExpect(status().isOk).data()
        val afterPreview =
            perform(
                post("/api/v1/schedules/preview").jsonBody(
                    mapOf(
                        "scheduleId" to threeStopScheduleId,
                        "places" to
                            listOf(
                                mapOf("placeId" to aquarium),
                                mapOf("placeId" to restaurant),
                                mapOf("placeId" to cafe),
                            ),
                    ),
                ),
            ).andExpect(status().isOk).data()

        val expectedBeforeMin = beforePreview["totalMoveMinutes"].asInt()
        val expectedBeforeMeters = beforePreview["totalDistanceMeters"].asInt()
        val expectedAfterMin = afterPreview["totalMoveMinutes"].asInt()
        val expectedAfterMeters = afterPreview["totalDistanceMeters"].asInt()
        val expectedSavedMin = expectedBeforeMin - expectedAfterMin
        assertThat(expectedSavedMin).isGreaterThan(0)

        val request =
            mapOf(
                "pinFirst" to true,
                "places" to
                    listOf(
                        mapOf("placeId" to aquarium, "fixed" to false),
                        mapOf("placeId" to cafe, "fixed" to false),
                        mapOf("placeId" to restaurant, "fixed" to false),
                    ),
            )

        perform(post("/api/v1/schedules/$threeStopScheduleId/optimize").jsonBody(request))
            .andExpect(status().isOk)
            .andExpect(jsonPath("$.data.scheduleId").value(threeStopScheduleId))
            .andExpect(jsonPath("$.data.places.length()").value(3))
            .andExpect(jsonPath("$.data.places[1].placeId").value(restaurant))
            .andExpect(jsonPath("$.data.beforeTotalMoveMinutes").value(expectedBeforeMin))
            .andExpect(jsonPath("$.data.beforeTotalDistanceMeters").value(expectedBeforeMeters))
            .andExpect(jsonPath("$.data.afterTotalMoveMinutes").value(expectedAfterMin))
            .andExpect(jsonPath("$.data.afterTotalDistanceMeters").value(expectedAfterMeters))
            .andExpect(jsonPath("$.data.suggestion").value(containsString("${expectedSavedMin}분 더 짧아요")))

        val recorded = AiServerStub.takeRequest(AiServerStub.OPTIMIZE)

        // DB에는 저장되지 않아 기존 순서(aquarium -> cafe -> restaurant)가 그대로 유지돼야 한다
        perform(get("/api/v1/trips/$threeStopTripId"))
            .andExpect(jsonPath("$.data.dailySchedules[0].places.length()").value(3))
            .andExpect(jsonPath("$.data.dailySchedules[0].places[1].placeId").value(cafe))
    }

    @Test
    fun `장소가 2개일 때도 최적화 전후 이동 수치는 미리보기와 같고 제안 문구는 없다`() {
        val preview =
            perform(
                post("/api/v1/schedules/preview").jsonBody(
                    mapOf(
                        "scheduleId" to day1ScheduleId,
                        "places" to listOf(mapOf("placeId" to aquarium), mapOf("placeId" to restaurant)),
                    ),
                ),
            ).andExpect(status().isOk).data()

        perform(post("/api/v1/schedules/$day1ScheduleId/optimize"))
            .andExpect(status().isOk)
            .andExpect(jsonPath("$.data.places.length()").value(2))
            .andExpect(jsonPath("$.data.beforeTotalMoveMinutes").value(preview["totalMoveMinutes"].asInt()))
            .andExpect(jsonPath("$.data.beforeTotalDistanceMeters").value(preview["totalDistanceMeters"].asInt()))
            .andExpect(jsonPath("$.data.afterTotalMoveMinutes").value(preview["totalMoveMinutes"].asInt()))
            .andExpect(jsonPath("$.data.afterTotalDistanceMeters").value(preview["totalDistanceMeters"].asInt()))
            .andExpect(jsonPath("$.data.suggestion").value(nullValue()))
    }

    @Test
    fun `다른 일정에 속한 장소를 동선 최적화에 보내면 400 INVALID_REQUEST를 반환한다`() {
        val request =
            mapOf(
                "places" to
                    listOf(
                        mapOf("placeId" to aquarium),
                        mapOf("placeId" to beach),
                        mapOf("placeId" to restaurant),
                    ),
            )

        perform(post("/api/v1/schedules/$day1ScheduleId/optimize").jsonBody(request))
            .andExpect(status().isBadRequest)
            .andExpect(jsonPath("$.code").value("INVALID_REQUEST"))
    }

    @Test
    fun `동선 최적화 요청에 같은 장소가 중복되면 허용하되 suggestion은 null을 반환한다`() {
        val aiOptimizeResponse =
            """
            {
              "places": [
                {"step": 1, "placeId": $aquarium, "placeName": "부산 아쿠아리움"},
                {"step": 2, "placeId": $aquarium, "placeName": "부산 아쿠아리움"},
                {"step": 3, "placeId": $restaurant, "placeName": "해운대 대구탕"}
              ],
              "beforeTotalMoveMinutes": 10,
              "beforeTotalDistanceMeters": 2000,
              "afterTotalMoveMinutes": 5,
              "afterTotalDistanceMeters": 1000,
              "suggestion": "부산 아쿠아리움은(는) 부산 아쿠아리움 바로 다음 순서가 5분 더 짧아요"
            }
            """.trimIndent()
        AiServerStub.respondJson(AiServerStub.OPTIMIZE, aiOptimizeResponse)

        val request =
            mapOf(
                "places" to
                    listOf(
                        mapOf("placeId" to aquarium),
                        mapOf("placeId" to restaurant),
                        mapOf("placeId" to aquarium),
                    ),
            )

        perform(post("/api/v1/schedules/$day1ScheduleId/optimize").jsonBody(request))
            .andExpect(status().isOk)
            .andExpect(jsonPath("$.data.places.length()").value(3))
            .andExpect(jsonPath("$.data.suggestion").value(nullValue()))
    }

    @Test
    fun `AI가 동선 최적화 응답에 요청과 다른 장소 구성을 돌려주면 502 AI_INVALID_RESPONSE를 반환한다`() {
        val threeStopTrip =
            createTrip(AiDay("RAIN", listOf(AiStop(aquarium), AiStop(cafe), AiStop(restaurant))))
        AiServerStub.reset()
        val threeStopScheduleId = threeStopTrip["dailySchedules"][0]["scheduleId"].asLong()

        val aiInvalidResponse =
            """
            {
              "places": [
                {"step": 1, "placeId": $aquarium, "placeName": "부산 아쿠아리움"},
                {"step": 2, "placeId": $beach, "placeName": "해운대 해수욕장"},
                {"step": 3, "placeId": $restaurant, "placeName": "해운대 대구탕"}
              ],
              "beforeTotalMoveMinutes": 20,
              "beforeTotalDistanceMeters": 4000,
              "afterTotalMoveMinutes": 10,
              "afterTotalDistanceMeters": 2000,
              "suggestion": null
            }
            """.trimIndent()
        AiServerStub.respondJson(AiServerStub.OPTIMIZE, aiInvalidResponse)

        perform(post("/api/v1/schedules/$threeStopScheduleId/optimize"))
            .andExpect(status().isBadGateway)
            .andExpect(jsonPath("$.code").value("AI_INVALID_RESPONSE"))
    }

    @Test
    fun `존재하지 않는 장소를 동선 최적화에 보내면 400 PLACE_NOT_FOUND를 반환한다`() {
        val request =
            mapOf(
                "places" to
                    listOf(
                        mapOf("placeId" to aquarium),
                        mapOf("placeId" to 999_999_999L),
                    ),
            )

        perform(post("/api/v1/schedules/$day1ScheduleId/optimize").jsonBody(request))
            .andExpect(status().isBadRequest)
            .andExpect(jsonPath("$.code").value("PLACE_NOT_FOUND"))
    }

    @Test
    fun `일정 편집 미리보기는 저장하지 않고 이동 정보와 방문 시각을 다시 계산한다`() {
        val placeA = fixtures.place("광안리", "HAEUNDAE", latitude = 35.1532, longitude = 129.1186)
        val placeB = fixtures.place("해운대", "HAEUNDAE", latitude = 35.1587, longitude = 129.1604)

        val request =
            mapOf(
                "scheduleId" to day1ScheduleId,
                "places" to
                    listOf(
                        mapOf("placeId" to placeA, "startTime" to "10:00", "endTime" to "11:00"),
                        mapOf("placeId" to placeB),
                    ),
            )

        perform(post("/api/v1/schedules/preview").jsonBody(request))
            .andExpect(status().isOk)
            .andExpect(jsonPath("$.data.tripId").value(tripId))
            .andExpect(jsonPath("$.data.scheduleId").value(day1ScheduleId))
            .andExpect(jsonPath("$.data.routeDescription").value(nullValue()))
            .andExpect(jsonPath("$.data.totalMoveMinutes").isNumber)
            .andExpect(jsonPath("$.data.totalDistanceMeters").isNumber)
            .andExpect(jsonPath("$.data.places.length()").value(2))
            .andExpect(jsonPath("$.data.places[0].startTime").value("10:00"))
            .andExpect(jsonPath("$.data.places[0].endTime").value("11:00"))
            .andExpect(jsonPath("$.data.places[0].moveToNext.source").value("ESTIMATE"))
            .andExpect(jsonPath("$.data.places[0].moveToNext.backtrack").value(false))
            .andExpect(jsonPath("$.data.places[1].stayTimeMinutes").value(60))
            .andExpect(jsonPath("$.data.places[1].moveToNext").value(nullValue()))

        // DB에는 반영되지 않아 기존 일정(아쿠아리움 -> 대구탕)이 그대로 남아야 한다
        perform(get("/api/v1/trips/$tripId"))
            .andExpect(jsonPath("$.data.dailySchedules[0].places[0].placeName").value("부산 아쿠아리움"))
            .andExpect(jsonPath("$.data.dailySchedules[0].places[1].placeName").value("해운대 대구탕"))
    }

    @Test
    fun `일정 편집 미리보기에서 되돌아가는 구간이면 backtrack을 true로 표시한다`() {
        val west = fixtures.place("서쪽 지점", "HAEUNDAE", latitude = 35.1500, longitude = 129.1000)
        val east = fixtures.place("동쪽 지점", "HAEUNDAE", latitude = 35.1500, longitude = 129.1600)
        val backWest = fixtures.place("다시 서쪽 지점", "HAEUNDAE", latitude = 35.1500, longitude = 129.1100)

        val request =
            mapOf(
                "scheduleId" to day1ScheduleId,
                "places" to
                    listOf(
                        mapOf("placeId" to west),
                        mapOf("placeId" to east),
                        mapOf("placeId" to backWest),
                    ),
            )

        perform(post("/api/v1/schedules/preview").jsonBody(request))
            .andExpect(status().isOk)
            .andExpect(jsonPath("$.data.places[0].moveToNext.backtrack").value(false))
            .andExpect(jsonPath("$.data.places[1].moveToNext.backtrack").value(true))
            .andExpect(jsonPath("$.data.places[2].moveToNext").value(nullValue()))
    }
}
