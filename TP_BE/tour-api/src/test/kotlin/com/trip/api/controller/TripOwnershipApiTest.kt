package com.trip.api.controller

import com.trip.api.security.AuthCookieManager
import com.trip.api.security.GuestTokenManager
import com.trip.api.security.JwtTokenProvider
import com.trip.api.security.OAuth2UserInfo
import com.trip.api.service.AuthService
import com.trip.api.support.AiDay
import com.trip.api.support.AiResponses
import com.trip.api.support.AiServerStub
import com.trip.api.support.AiStop
import com.trip.api.support.IntegrationTestSupport
import com.trip.api.support.TestDatabase
import com.trip.core.domain.user.AuthProvider
import jakarta.servlet.http.Cookie
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put
import org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath
import org.springframework.test.web.servlet.result.MockMvcResultMatchers.status

class TripOwnershipApiTest : IntegrationTestSupport() {
    @Autowired
    private lateinit var authService: AuthService

    @Autowired
    private lateinit var jwtTokenProvider: JwtTokenProvider

    @Test
    fun `비회원 여행은 발급된 서명 쿠키가 없으면 403이고 위조 쿠키도 차단되며 공유 토큰만 공개 조회된다`() {
        givenBusan()
        val place = fixtures.place("해운대 해수욕장", "HAEUNDAE")
        val detail = createTrip(AiDay("SUNNY", listOf(AiStop(place))))
        val tripId = detail["tripId"].asLong()
        val scheduleId = detail["dailySchedules"][0]["scheduleId"].asLong()

        assertThat(guestCookie).isNotNull
        assertThat(guestCookie!!.isHttpOnly).isTrue()

        // 위조된 게스트 쿠키
        val forgedCookie = Cookie(GuestTokenManager.GUEST_COOKIE, "forged-uuid-1234")
        val emptyPlacesBody = mapOf("scheduleId" to scheduleId, "places" to emptyList<Any>())

        // 쿠키 없음 & 위조 쿠키로 trips/schedules/map/route 접근 시 모두 403 FORBIDDEN
        for (req in forbiddenRequests(tripId, scheduleId, emptyPlacesBody)) {
            performRaw(req)
                .andExpect(status().isForbidden)
                .andExpect(jsonPath("$.code").value("FORBIDDEN"))
        }
        for (req in forbiddenRequests(tripId, scheduleId, emptyPlacesBody)) {
            performRaw(req.cookie(forgedCookie))
                .andExpect(status().isForbidden)
                .andExpect(jsonPath("$.code").value("FORBIDDEN"))
        }

        // 본인 게스트 쿠키로는 공유 링크 생성 가능
        val shareToken = perform(post("/api/v1/schedules/share").jsonBody(mapOf("scheduleId" to scheduleId)))
            .andExpect(status().isOk)
            .data()["token"]
            .asText()

        // 공유 링크 조회는 쿠키 없이도 누구나 가능 (읽기 전용)
        performRaw(get("/api/v1/shares/$shareToken"))
            .andExpect(status().isOk)
            .andExpect(jsonPath("$.data.tripId").value(tripId))
    }

    @Test
    fun `회원 소유의 여행은 다른 회원이나 비회원 쿠키로 접근할 수 없다`() {
        givenBusan()
        val place = fixtures.place("광안리 해수욕장", "HAEUNDAE")

        val owner = authService.findOrCreateOAuthUser(
            OAuth2UserInfo(AuthProvider.KAKAO, "owner-1", null, "소유자"),
        )
        val other = authService.findOrCreateOAuthUser(
            OAuth2UserInfo(AuthProvider.GOOGLE, "other-1", null, "타인"),
        )
        val ownerCookie = Cookie(AuthCookieManager.ACCESS_TOKEN_COOKIE, jwtTokenProvider.createAccessToken(owner))
        val otherCookie = Cookie(AuthCookieManager.ACCESS_TOKEN_COOKIE, jwtTokenProvider.createAccessToken(other))

        AiServerStub.respondJson(
            AiServerStub.SCHEDULE,
            AiResponses.schedule(AiDay("SUNNY", listOf(AiStop(place)))),
        )
        val tripId = performRaw(post("/api/v1/trips").cookie(ownerCookie).jsonBody(tripRequest(end = tripStart)))
            .andExpect(status().isOk)
            .data()["tripId"]
            .asLong()

        performRaw(get("/api/v1/trips/$tripId").cookie(ownerCookie))
            .andExpect(status().isOk)

        // 비로그인(토큰 만료 포함)으로 회원 여행 접근 시 401 UNAUTHORIZED (FE가 refresh 후 재시도)
        performRaw(get("/api/v1/trips/$tripId"))
            .andExpect(status().isUnauthorized)
            .andExpect(jsonPath("$.code").value("UNAUTHORIZED"))

        performRaw(get("/api/v1/trips/$tripId").cookie(otherCookie))
            .andExpect(status().isForbidden)
            .andExpect(jsonPath("$.code").value("FORBIDDEN"))

        performRaw(delete("/api/v1/trips/$tripId").cookie(otherCookie))
            .andExpect(status().isForbidden)
    }

    @Test
    fun `비회원으로 만든 여행은 로그인한 상태에서도 guest 쿠키로 계속 접근할 수 있다`() {
        givenBusan()
        val place = fixtures.place("해운대 해수욕장", "HAEUNDAE")
        val detail = createTrip(AiDay("SUNNY", listOf(AiStop(place))))
        val tripId = detail["tripId"].asLong()
        val savedGuestCookie = requireNotNull(guestCookie)

        val member = authService.findOrCreateOAuthUser(
            OAuth2UserInfo(AuthProvider.KAKAO, "guest-then-login", null, "로그인유저"),
        )
        val memberCookie = Cookie(AuthCookieManager.ACCESS_TOKEN_COOKIE, jwtTokenProvider.createAccessToken(member))

        performRaw(get("/api/v1/trips/$tripId").cookie(savedGuestCookie, memberCookie))
            .andExpect(status().isOk)
            .andExpect(jsonPath("$.data.tripId").value(tripId))
    }

    @Test
    fun `소유자가 없는 기존 레거시 여행은 임시로 접근이 허용된다`() {
        // TODO(#92): 소유자 없는 여행 정책 확정 시 이 테스트를 변경한다
        givenBusan()
        val place = fixtures.place("해운대 해수욕장", "HAEUNDAE")
        val detail = createTrip(AiDay("SUNNY", listOf(AiStop(place))))
        val tripId = detail["tripId"].asLong()

        TestDatabase.ownerJdbc.update("UPDATE trips SET user_id = NULL, guest_id = NULL WHERE id = ?", tripId)

        performRaw(get("/api/v1/trips/$tripId"))
            .andExpect(status().isOk)
            .andExpect(jsonPath("$.data.tripId").value(tripId))
    }

    private fun forbiddenRequests(
        tripId: Long,
        scheduleId: Long,
        emptyPlacesBody: Map<String, Any>,
    ): List<MockHttpServletRequestBuilder> = listOf(
        get("/api/v1/trips/$tripId"),
        put("/api/v1/trips/$tripId").jsonBody(mapOf("title" to "탈취")),
        put("/api/v1/trips/$tripId/conditions").jsonBody(tripRequest(end = tripStart)),
        delete("/api/v1/trips/$tripId"),
        post("/api/v1/schedules").jsonBody(emptyPlacesBody),
        post("/api/v1/schedules/preview").jsonBody(emptyPlacesBody),
        post("/api/v1/schedules/$scheduleId/optimize"),
        get("/api/v1/schedules/$scheduleId/alternatives"),
        get("/api/v1/schedules/$scheduleId/original"),
        post("/api/v1/schedules/share").jsonBody(mapOf("scheduleId" to scheduleId)),
        get("/api/v1/schedules/$scheduleId/export/excel"),
        get("/api/v1/schedules/$scheduleId/export/pdf"),
        get("/api/v1/map/route").param("tripId", tripId.toString()).param("dayNumber", "1"),
    )
}
