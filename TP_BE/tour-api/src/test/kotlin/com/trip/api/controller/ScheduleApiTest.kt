package com.trip.api.controller

import com.lowagie.text.pdf.PdfReader
import com.lowagie.text.pdf.parser.PdfTextExtractor
import com.trip.api.support.AiDay
import com.trip.api.support.AiStop
import com.trip.api.support.IntegrationTestSupport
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
        aquarium = fixtures.place("부산 아쿠아리움", "HAEUNDAE", category = "CULTURE", indoor = true, address = "부산 해운대구")
        restaurant = fixtures.place("해운대 대구탕", "HAEUNDAE", category = "RESTAURANT", indoor = true)
        beach = fixtures.place("해운대 해수욕장", "HAEUNDAE")
        cafe = fixtures.place("달맞이길 카페", "HAEUNDAE", category = "CAFE", indoor = true)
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
            .andExpect(jsonPath("$.data.places[1].reason").value("식후 커피"))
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

        perform(
            post("/api/v1/schedules").jsonBody(
                mapOf(
                    "scheduleId" to day1ScheduleId,
                    "places" to listOf(mapOf("placeId" to restaurant), mapOf("placeId" to aquarium)),
                ),
            ),
        ).andExpect(status().isOk)
            .andExpect(jsonPath("$.data.routeDescription").value(nullValue()))

        perform(get("/api/v1/trips/$tripId"))
            .andExpect(jsonPath("$.data.dailySchedules[0].routeDescription").value(nullValue()))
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
            .andExpect(jsonPath("$.data.places[0].memo").value("입장권 예매"))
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
