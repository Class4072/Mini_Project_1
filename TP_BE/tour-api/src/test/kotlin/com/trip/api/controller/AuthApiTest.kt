package com.trip.api.controller

import com.trip.api.security.AuthCookieManager
import com.trip.api.security.JwtTokenProvider
import com.trip.api.security.OAuth2UserInfo
import com.trip.api.security.RefreshTokenStore
import com.trip.api.service.AuthService
import com.trip.api.support.IntegrationTestSupport
import com.trip.core.domain.user.AuthProvider
import com.trip.core.domain.user.UserRepository
import jakarta.servlet.http.Cookie
import org.assertj.core.api.Assertions.assertThat
import org.hamcrest.Matchers.containsString
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post
import org.springframework.test.web.servlet.result.MockMvcResultMatchers.header
import org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath
import org.springframework.test.web.servlet.result.MockMvcResultMatchers.status
import java.util.UUID

class AuthApiTest : IntegrationTestSupport() {
    @Autowired
    private lateinit var authService: AuthService

    @Autowired
    private lateinit var jwtTokenProvider: JwtTokenProvider

    @Autowired
    private lateinit var refreshTokenStore: RefreshTokenStore

    @Autowired
    private lateinit var userRepository: UserRepository

    @Test
    fun `비로그인 상태로 me 또는 탈퇴를 부르면 401 ApiResponse를 돌려준다`() {
        perform(get("/api/v1/auth/me"))
            .andExpect(status().isUnauthorized)
            .andExpect(jsonPath("$.success").value(false))
            .andExpect(jsonPath("$.code").value("UNAUTHORIZED"))

        perform(delete("/api/v1/users/me"))
            .andExpect(status().isUnauthorized)
            .andExpect(jsonPath("$.code").value("UNAUTHORIZED"))
    }

    @Test
    fun `OAuth2 로그인 시작은 api 하위 콜백 redirect_uri로 소셜 인가 페이지에 리다이렉트한다`() {
        perform(get("/api/v1/auth/oauth2/kakao"))
            .andExpect(status().is3xxRedirection)
            .andExpect(header().string("Location", containsString("https://kauth.kakao.com/oauth/authorize")))
            .andExpect(
                header().string("Location", containsString("redirect_uri=http://localhost/api/v1/auth/callback/kakao")),
            )

        perform(get("/api/v1/auth/oauth2/naver"))
            .andExpect(status().is3xxRedirection)
            .andExpect(header().string("Location", containsString("https://nid.naver.com/oauth2.0/authorize")))
            .andExpect(
                header().string("Location", containsString("redirect_uri=http://localhost/api/v1/auth/callback/naver")),
            )

        val googleCallback = "redirect_uri=http://localhost/api/v1/auth/callback/google"
        perform(get("/api/v1/auth/oauth2/google"))
            .andExpect(status().is3xxRedirection)
            .andExpect(header().string("Location", containsString("https://accounts.google.com/o/oauth2/v2/auth")))
            .andExpect(header().string("Location", containsString(googleCallback)))
    }

    @Test
    fun `로그인·토큰 재발급(Rotation)·로그아웃·탈퇴 및 탈퇴 후 새 계정 재가입이 동작한다`() {
        val user = authService.findOrCreateOAuthUser(
            OAuth2UserInfo(AuthProvider.KAKAO, "kakao-user-1", null, "재오"),
        )
        val tokenId = UUID.randomUUID().toString()
        refreshTokenStore.save(user.id, tokenId, 3600)
        val accessCookie = Cookie(AuthCookieManager.ACCESS_TOKEN_COOKIE, jwtTokenProvider.createAccessToken(user))
        val refreshToken = jwtTokenProvider.createRefreshToken(user.id, tokenId)
        val refreshCookie = Cookie(AuthCookieManager.REFRESH_TOKEN_COOKIE, refreshToken)

        // 1. 내 정보 조회
        perform(get("/api/v1/auth/me").cookie(accessCookie))
            .andExpect(status().isOk)
            .andExpect(jsonPath("$.data.userId").value(user.id))
            .andExpect(jsonPath("$.data.nickname").value("재오"))
            .andExpect(jsonPath("$.data.provider").value("kakao"))

        // 2. Refresh Token Rotation
        val refreshResult = perform(post("/api/v1/auth/refresh").cookie(refreshCookie))
            .andExpect(status().isOk)
            .andReturn()
        val newRefreshCookie = refreshResult.response.getCookie(AuthCookieManager.REFRESH_TOKEN_COOKIE)!!
        assertThat(newRefreshCookie.value).isNotBlank()
        assertThat(newRefreshCookie.value).isNotEqualTo(refreshCookie.value)

        // 이전 refresh 토큰은 재사용 불가
        perform(post("/api/v1/auth/refresh").cookie(refreshCookie))
            .andExpect(status().isUnauthorized)
            .andExpect(jsonPath("$.code").value("INVALID_TOKEN"))

        // 3. 로그아웃 시 refresh 토큰 폐기
        perform(post("/api/v1/auth/logout").cookie(newRefreshCookie))
            .andExpect(status().isOk)
        perform(post("/api/v1/auth/refresh").cookie(newRefreshCookie))
            .andExpect(status().isUnauthorized)

        // 4. 회원 탈퇴(soft delete) 후 me 조회 시 401
        perform(delete("/api/v1/users/me").cookie(accessCookie))
            .andExpect(status().isOk)
        assertThat(userRepository.findByIdAndDeletedAtIsNull(user.id)).isNull()
        perform(get("/api/v1/auth/me").cookie(accessCookie))
            .andExpect(status().isUnauthorized)

        // 5. 탈퇴 후 동일 소셜 계정으로 재가입하면 새 계정이 생성된다
        val rejoined = authService.findOrCreateOAuthUser(
            OAuth2UserInfo(AuthProvider.KAKAO, "kakao-user-1", null, "재오"),
        )
        assertThat(rejoined.id).isNotEqualTo(user.id)
    }
}
