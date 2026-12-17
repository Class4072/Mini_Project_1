package com.trip.api.security

import com.trip.api.config.AuthProperties
import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpServletResponse
import org.springframework.http.HttpHeaders
import org.springframework.http.ResponseCookie
import org.springframework.stereotype.Component
import java.util.UUID

/**
 * 비회원 익명 식별자(tp_guest_id)를 서명된 HttpOnly 쿠키로 발급·검증한다 (이슈 #69).
 * 단순 UUID 대신 서버 서명 JWT를 담아 클라이언트가 타인의 guestId로 위조하는 것을 막는다.
 */
@Component
class GuestTokenManager(private val jwtTokenProvider: JwtTokenProvider, private val authProperties: AuthProperties) {
    /** 비회원 쿠키가 있으면 같은 guestId로 만료를 30일 연장하고, 없으면 새로 발급한다 */
    fun resolveOrIssueGuestId(request: HttpServletRequest, response: HttpServletResponse): String {
        val guestId = extractGuestId(request) ?: UUID.randomUUID().toString()
        val token = jwtTokenProvider.createGuestToken(guestId, GUEST_TTL_SECONDS)
        val cookie = ResponseCookie.from(GUEST_COOKIE, token)
            .httpOnly(true)
            .secure(authProperties.cookieSecure)
            .sameSite(authProperties.cookieSameSite)
            .path("/")
            .maxAge(GUEST_TTL_SECONDS)
            .build()
        response.addHeader(HttpHeaders.SET_COOKIE, cookie.toString())
        return guestId
    }

    fun extractGuestId(request: HttpServletRequest): String? {
        val raw = request.cookies?.firstOrNull { it.name == GUEST_COOKIE }?.value?.takeIf { it.isNotBlank() }
            ?: return null
        return jwtTokenProvider.parseGuestToken(raw)
    }

    /** 로그인 시 계정으로 이관 완료 후 게스트 쿠키를 삭제해 공용 기기에서의 재이관을 방지한다 */
    fun clearGuestCookie(response: HttpServletResponse) {
        val cookie = ResponseCookie.from(GUEST_COOKIE, "")
            .httpOnly(true)
            .secure(authProperties.cookieSecure)
            .sameSite(authProperties.cookieSameSite)
            .path("/")
            .maxAge(0)
            .build()
        response.addHeader(HttpHeaders.SET_COOKIE, cookie.toString())
    }

    companion object {
        const val GUEST_COOKIE = "tp_guest_id"
        private const val GUEST_TTL_SECONDS = 30L * 24 * 60 * 60
    }
}
