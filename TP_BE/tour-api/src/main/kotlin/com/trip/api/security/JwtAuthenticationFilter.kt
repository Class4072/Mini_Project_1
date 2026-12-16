package com.trip.api.security

import jakarta.servlet.FilterChain
import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpServletResponse
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken
import org.springframework.security.core.context.SecurityContextHolder
import org.springframework.stereotype.Component
import org.springframework.web.filter.OncePerRequestFilter

/** 쿠키(또는 Bearer 헤더)의 Access JWT를 검증해 SecurityContext에 사용자 정보를 넣는다 */
@Component
class JwtAuthenticationFilter(
    private val jwtTokenProvider: JwtTokenProvider,
    private val authCookieManager: AuthCookieManager,
) : OncePerRequestFilter() {
    override fun doFilterInternal(
        request: HttpServletRequest,
        response: HttpServletResponse,
        filterChain: FilterChain,
    ) {
        val token = authCookieManager.extractAccessToken(request) ?: extractBearerToken(request)
        if (token != null && SecurityContextHolder.getContext().authentication == null) {
            jwtTokenProvider.parseAccessToken(token)?.let { claims ->
                val principal = AuthPrincipal(claims.userId, claims.nickname, claims.provider)
                val authentication = UsernamePasswordAuthenticationToken(principal, null, emptyList())
                SecurityContextHolder.getContext().authentication = authentication
            }
        }
        filterChain.doFilter(request, response)
    }

    private fun extractBearerToken(request: HttpServletRequest): String? {
        val header = request.getHeader("Authorization") ?: return null
        if (!header.startsWith("Bearer ", ignoreCase = true)) return null
        return header.substring(7).trim().takeIf { it.isNotBlank() }
    }
}
