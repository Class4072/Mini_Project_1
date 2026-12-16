package com.trip.api.support

import com.fasterxml.jackson.databind.JsonNode
import com.fasterxml.jackson.databind.ObjectMapper
import com.trip.api.common.KST
import com.trip.api.security.GuestTokenManager
import jakarta.servlet.http.Cookie
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.extension.ExtendWith
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.context.annotation.Import
import org.springframework.http.MediaType
import org.springframework.test.context.ActiveProfiles
import org.springframework.test.context.DynamicPropertyRegistry
import org.springframework.test.context.DynamicPropertySource
import org.springframework.test.web.servlet.MockMvc
import org.springframework.test.web.servlet.ResultActions
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders.asyncDispatch
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post
import org.springframework.test.web.servlet.result.MockMvcResultMatchers.status
import java.time.LocalDate

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@ExtendWith(RequiresTestDatabase::class)
@Import(AsyncTasksConfig::class)
abstract class IntegrationTestSupport {
    @Autowired
    protected lateinit var mockMvc: MockMvc

    @Autowired
    protected lateinit var objectMapper: ObjectMapper

    protected val fixtures: Fixtures by lazy { Fixtures(TestDatabase.ownerJdbc) }

    protected val tripStart: LocalDate = LocalDate.now(KST).plusDays(3)

    protected var guestCookie: Cookie? = null

    @BeforeEach
    fun resetState() {
        // 앞 테스트가 남긴 비동기 작업이 이번 테스트 데이터를 고치지 않게 먼저 끝낸다
        AsyncTasks.awaitIdle()
        fixtures.truncateAll()
        AiServerStub.reset()
        guestCookie = null
    }

    /** 비동기 작업(편집 저장 뒤 AI 문구 갱신 등)이 모두 끝날 때까지 기다린다 */
    protected fun awaitAsyncTasks() = AsyncTasks.awaitIdle()

    /** suspend 컨트롤러(TR-001, MAP-003)는 비동기로 처리되므로 asyncDispatch까지 이어서 결과를 받는다 */
    protected fun perform(builder: MockHttpServletRequestBuilder): ResultActions {
        guestCookie?.let { builder.cookie(it) }
        val actions = performRaw(builder)
        actions.andReturn().response.getCookie(GuestTokenManager.GUEST_COOKIE)?.let { guestCookie = it }
        return actions
    }

    /** 자동 게스트 쿠키를 붙이지 않고 요청한다 (소유권 차단·위조 쿠키 테스트용) */
    protected fun performRaw(builder: MockHttpServletRequestBuilder): ResultActions {
        val actions = mockMvc.perform(builder)
        val result = actions.andReturn()
        return if (result.request.isAsyncStarted) mockMvc.perform(asyncDispatch(result)) else actions
    }

    protected fun MockHttpServletRequestBuilder.jsonBody(value: Any): MockHttpServletRequestBuilder =
        contentType(MediaType.APPLICATION_JSON).content(objectMapper.writeValueAsString(value))

    protected fun ResultActions.data(): JsonNode =
        objectMapper.readTree(andReturn().response.contentAsByteArray).path("data")

    protected fun tripRequest(
        regionCode: String = "6",
        regionCodes: List<String> = listOf(regionCode),
        start: LocalDate = tripStart,
        end: LocalDate = tripStart.plusDays(1),
        companionType: String = "FRIENDS",
        travelerCount: Int = 3,
        transport: String = "PUBLIC_TRANSIT",
    ): Map<String, Any> = mapOf(
        "regionCodes" to regionCodes,
        "startDate" to start.toString(),
        "endDate" to end.toString(),
        "companionType" to companionType,
        "travelerCount" to travelerCount,
        "transport" to transport,
        "themes" to listOf("FOOD", "NATURE"),
        "placesPerDay" to "NORMAL",
        "startTime" to "NORMAL",
    )

    /** 부산(TourAPI 지역코드 6)과 하위 해운대구 */
    protected fun givenBusan() {
        fixtures.region("PUSAN", "부산광역시", tourAreaCode = "6")
        fixtures.region("HAEUNDAE", "해운대구", level = "SIGUNGU", parent = "PUSAN")
    }

    /** 전남광주통합특별시. tour_db처럼 시도는 전남 코드(38)를 갖고, 광주 코드(5)는 하위 구에만 있다 */
    protected fun givenJeonnamGwangju() {
        fixtures.region("JEONNAM_GWANGJU", "전남광주통합특별시", tourAreaCode = "38")
        fixtures.region("GWANGSAN", "광산구", level = "SIGUNGU", parent = "JEONNAM_GWANGJU", tourAreaCode = "5")
        fixtures.region("MOKPO", "목포시", level = "SIGUNGU", parent = "JEONNAM_GWANGJU", tourAreaCode = "38")
    }

    /**
     * AI가 days대로 일정을 짜도록 하고 여행을 만든다. 발급된 게스트 쿠키를 저장하고 상세 응답을 돌려준다.
     * 끝나면 TR-001 응답과 요청 기록을 비운다. 이후 테스트가 정하지 않은 AI 호출은 실패(500)로 답한다.
     */
    protected fun createTrip(vararg days: AiDay): JsonNode {
        AiServerStub.respondJson(AiServerStub.SCHEDULE, AiResponses.schedule(*days))
        val detail =
            perform(post("/api/v1/trips").jsonBody(tripRequest(end = tripStart.plusDays(days.size - 1L))))
                .andExpect(status().isOk)
                .data()
        AiServerStub.clear(AiServerStub.SCHEDULE)
        return detail
    }

    companion object {
        @JvmStatic
        @DynamicPropertySource
        fun properties(registry: DynamicPropertyRegistry) {
            TestDatabase.registerProperties(registry)
            registry.add("ai.service.base-url") { AiServerStub.baseUrl }
        }
    }
}
