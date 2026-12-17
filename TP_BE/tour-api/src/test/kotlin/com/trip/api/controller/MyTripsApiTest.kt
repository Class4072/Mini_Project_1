package com.trip.api.controller

import com.trip.api.security.AuthCookieManager
import com.trip.api.security.GuestTokenManager
import com.trip.api.security.JwtTokenProvider
import com.trip.api.security.OAuth2SuccessHandler
import com.trip.api.security.OAuth2UserInfo
import com.trip.api.service.AuthService
import com.trip.api.support.AiDay
import com.trip.api.support.AiResponses
import com.trip.api.support.AiServerStub
import com.trip.api.support.AiStop
import com.trip.api.support.IntegrationTestSupport
import com.trip.core.domain.user.AuthProvider
import jakarta.servlet.http.Cookie
import okhttp3.mockwebserver.MockResponse
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.mock.web.MockHttpServletRequest
import org.springframework.mock.web.MockHttpServletResponse
import org.springframework.security.core.authority.SimpleGrantedAuthority
import org.springframework.security.oauth2.client.authentication.OAuth2AuthenticationToken
import org.springframework.security.oauth2.core.user.DefaultOAuth2User
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put
import org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath
import org.springframework.test.web.servlet.result.MockMvcResultMatchers.status

class MyTripsApiTest : IntegrationTestSupport() {
    @Autowired
    private lateinit var authService: AuthService

    @Autowired
    private lateinit var jwtTokenProvider: JwtTokenProvider

    @Autowired
    private lateinit var oAuth2SuccessHandler: OAuth2SuccessHandler

    @Test
    fun `비로그인 상태로 내 여행 목록을 조회하면 401 UNAUTHORIZED를 돌려준다`() {
        perform(get("/api/v1/trips"))
            .andExpect(status().isUnauthorized)
            .andExpect(jsonPath("$.success").value(false))
            .andExpect(jsonPath("$.code").value("UNAUTHORIZED"))
    }

    @Test
    fun `로그인 상태에서 만든 내 여행만 최신 수정순으로 조회되고 타인·삭제 여행은 제외된다`() {
        givenBusan()
        val place = fixtures.place("해운대 해수욕장", "HAEUNDAE")

        val userA = authService.findOrCreateOAuthUser(
            OAuth2UserInfo(AuthProvider.KAKAO, "user-a", null, "유저A"),
        )
        val userB = authService.findOrCreateOAuthUser(
            OAuth2UserInfo(AuthProvider.NAVER, "user-b", null, "유저B"),
        )
        val cookieA = Cookie(AuthCookieManager.ACCESS_TOKEN_COOKIE, jwtTokenProvider.createAccessToken(userA))
        val cookieB = Cookie(AuthCookieManager.ACCESS_TOKEN_COOKIE, jwtTokenProvider.createAccessToken(userB))

        val trip1Id = createTripAs(cookieA, place, "첫 번째 부산 여행")
        val trip2Id = createTripAs(cookieA, place, "두 번째 부산 여행")
        val trip3Id = createTripAs(cookieA, place, "삭제할 여행")
        createTripAs(cookieB, place, "다른 사람의 여행")

        // trip3 삭제
        perform(delete("/api/v1/trips/$trip3Id").cookie(cookieA))
            .andExpect(status().isOk)

        // trip1 제목 수정 → updated_at이 최신이 되어 목록 맨 앞에 와야 한다
        perform(put("/api/v1/trips/$trip1Id").cookie(cookieA).jsonBody(mapOf("title" to "수정한 첫 번째 여행")))
            .andExpect(status().isOk)

        perform(get("/api/v1/trips").cookie(cookieA))
            .andExpect(status().isOk)
            .andExpect(jsonPath("$.data.length()").value(2))
            .andExpect(jsonPath("$.data[0].tripId").value(trip1Id))
            .andExpect(jsonPath("$.data[0].title").value("수정한 첫 번째 여행"))
            .andExpect(jsonPath("$.data[0].status").value("COMPLETED"))
            .andExpect(jsonPath("$.data[0].regionNames[0]").value("부산광역시"))
            .andExpect(jsonPath("$.data[0].dayCount").value(1))
            .andExpect(jsonPath("$.data[0].startDate").isString)
            .andExpect(jsonPath("$.data[0].endDate").isString)
            .andExpect(jsonPath("$.data[0].createdAt").isString)
            .andExpect(jsonPath("$.data[0].updatedAt").isString)
            .andExpect(jsonPath("$.data[1].tripId").value(trip2Id))
            .andExpect(jsonPath("$.data[1].title").value("두 번째 부산 여행"))

        // 유저B는 본인 여행 1건만 보인다
        perform(get("/api/v1/trips").cookie(cookieB))
            .andExpect(status().isOk)
            .andExpect(jsonPath("$.data.length()").value(1))
            .andExpect(jsonPath("$.data[0].title").value("다른 사람의 여행"))
    }

    @Test
    fun `로그인 상태에서 여행이 없으면 빈 목록을 돌려준다`() {
        val user = authService.findOrCreateOAuthUser(
            OAuth2UserInfo(AuthProvider.KAKAO, "empty-user", null, "빈유저"),
        )
        val cookie = Cookie(AuthCookieManager.ACCESS_TOKEN_COOKIE, jwtTokenProvider.createAccessToken(user))

        perform(get("/api/v1/trips").cookie(cookie))
            .andExpect(status().isOk)
            .andExpect(jsonPath("$.data.length()").value(0))
    }

    @Test
    fun `FAILED 상태의 여행은 내 여행 목록에서 제외된다`() {
        givenBusan()
        val place = fixtures.place("해운대 해수욕장", "HAEUNDAE")
        val user = authService.findOrCreateOAuthUser(
            OAuth2UserInfo(AuthProvider.KAKAO, "failed-user", null, "실패유저"),
        )
        val cookie = Cookie(AuthCookieManager.ACCESS_TOKEN_COOKIE, jwtTokenProvider.createAccessToken(user))

        // AI 실패로 FAILED 상태 여행 1건 생성
        AiServerStub.respond(
            AiServerStub.SCHEDULE,
            MockResponse().setResponseCode(500).setBody("""{"detail":"LLM 오류"}"""),
        )
        perform(post("/api/v1/trips").cookie(cookie).jsonBody(tripRequest(end = tripStart)))
            .andExpect(status().isBadGateway)

        // 정상(COMPLETED) 여행 1건 생성
        val completedTripId = createTripAs(cookie, place, "정상 여행")

        perform(get("/api/v1/trips").cookie(cookie))
            .andExpect(status().isOk)
            .andExpect(jsonPath("$.data.length()").value(1))
            .andExpect(jsonPath("$.data[0].tripId").value(completedTripId))
            .andExpect(jsonPath("$.data[0].title").value("정상 여행"))
    }

    @Test
    fun `비회원으로 만든 여행이 로그인 시 계정으로 이관되고 게스트 쿠키는 삭제된다`() {
        givenBusan()
        val place = fixtures.place("광안리 해수욕장", "HAEUNDAE")
        val detail = createTrip(AiDay("SUNNY", listOf(AiStop(place))))
        val tripId = detail["tripId"].asLong()
        val savedGuestCookie = requireNotNull(guestCookie)

        // OAuth2 로그인 성공 시 tp_guest_id 쿠키로 비회원 여행 이관
        val loginRequest = MockHttpServletRequest().apply { setCookies(savedGuestCookie) }
        val loginResponse = MockHttpServletResponse()
        val principal = DefaultOAuth2User(
            listOf(SimpleGrantedAuthority("ROLE_USER")),
            mapOf("id" to 12345L, "kakao_account" to mapOf("profile" to mapOf("nickname" to "재오"))),
            "id",
        )
        oAuth2SuccessHandler.onAuthenticationSuccess(
            loginRequest,
            loginResponse,
            OAuth2AuthenticationToken(principal, principal.authorities, "kakao"),
        )

        val accessCookie = loginResponse.getCookie(AuthCookieManager.ACCESS_TOKEN_COOKIE)!!
        val clearedGuestCookie = loginResponse.getCookie(GuestTokenManager.GUEST_COOKIE)!!
        assertThat(clearedGuestCookie.maxAge).isZero()

        // 로그인 후 내 여행 목록과 상세 조회가 새 계정으로 동작한다
        performRaw(get("/api/v1/trips").cookie(accessCookie))
            .andExpect(status().isOk)
            .andExpect(jsonPath("$.data.length()").value(1))
            .andExpect(jsonPath("$.data[0].tripId").value(tripId))

        performRaw(get("/api/v1/trips/$tripId").cookie(accessCookie))
            .andExpect(status().isOk)

        // 이미 계정에 이관된 여행은 기존 게스트 쿠키만으로 열거나 다른 계정이 재이관할 수 없다
        performRaw(get("/api/v1/trips/$tripId").cookie(savedGuestCookie))
            .andExpect(status().isUnauthorized)

        val other = authService.findOrCreateOAuthUser(
            OAuth2UserInfo(AuthProvider.GOOGLE, "other-claim", null, "타인"),
        )
        val stolenCount = authService.claimGuestTripsIfPresent(
            other.id,
            MockHttpServletRequest().apply { setCookies(savedGuestCookie) },
            MockHttpServletResponse(),
        )
        assertThat(stolenCount).isZero()
    }

    private fun createTripAs(cookie: Cookie, placeId: Long, tripName: String): Long {
        AiServerStub.respondJson(
            AiServerStub.SCHEDULE,
            AiResponses.schedule(AiDay("SUNNY", listOf(AiStop(placeId))), tripName = tripName),
        )
        return perform(post("/api/v1/trips").cookie(cookie).jsonBody(tripRequest(end = tripStart)))
            .andExpect(status().isOk)
            .data()["tripId"]
            .asLong()
    }
}
