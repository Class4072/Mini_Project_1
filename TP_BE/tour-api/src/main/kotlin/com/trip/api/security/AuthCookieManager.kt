package com.trip.api.security

import com.trip.api.config.AuthProperties
import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpServletResponse
import org.springframework.http.HttpHeaders
import org.springframework.http.ResponseCookie
import org.springframework.stereotype.Component

/** Access/Refresh JWT를 HttpOnly 쿠키로 발급·회수·조회한다 (결정 0029) */
@Component
class AuthCookieManager(private val properties: AuthProperties) {
    fun addAuthCookies(response: HttpServletResponse, accessToken: String, refreshToken: String) {
        response.addHeader(
            HttpHeaders.SET_COOKIE,
            buildCookie(ACCESS_TOKEN_COOKIE, accessToken, properties.accessExpirationSeconds).toString(),
        )
        response.addHeader(
            HttpHeaders.SET_COOKIE,
            buildCookie(REFRESH_TOKEN_COOKIE, refreshToken, properties.refreshExpirationSeconds).toString(),
        )
    }

    fun clearAuthCookies(response: HttpServletResponse) {
        response.addHeader(HttpHeaders.SET_COOKIE, buildCookie(ACCESS_TOKEN_COOKIE, "", 0).toString())
        response.addHeader(HttpHeaders.SET_COOKIE, buildCookie(REFRESH_TOKEN_COOKIE, "", 0).toString())
    }

    fun extractAccessToken(request: HttpServletRequest): String? = extractCookie(request, ACCESS_TOKEN_COOKIE)

    fun extractRefreshToken(request: HttpServletRequest): String? = extractCookie(request, REFRESH_TOKEN_COOKIE)

    private fun extractCookie(request: HttpServletRequest, name: String): String? =
        request.cookies?.firstOrNull { it.name == name }?.value?.takeIf { it.isNotBlank() }

    // HttpOnly로 JS 접근을 막고, OAuth2 외부 리다이렉트 복귀 시에도 쿠키가 전달되도록 SameSite=Lax를 쓴다
    private fun buildCookie(name: String, value: String, maxAgeSeconds: Long): ResponseCookie =
        ResponseCookie.from(name, value)
            .httpOnly(true)
            .secure(properties.cookieSecure)
            .sameSite(properties.cookieSameSite)
            .path("/")
            .maxAge(maxAgeSeconds)
            .build()

    companion object {
        const val ACCESS_TOKEN_COOKIE = "tp_access_token"
        const val REFRESH_TOKEN_COOKIE = "tp_refresh_token"
    }
}
