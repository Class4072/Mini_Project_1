package com.trip.api.security

import com.trip.api.config.AuthProperties
import com.trip.api.service.AuthService
import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpServletResponse
import org.slf4j.LoggerFactory
import org.springframework.security.core.Authentication
import org.springframework.security.core.AuthenticationException
import org.springframework.security.oauth2.client.authentication.OAuth2AuthenticationToken
import org.springframework.security.web.authentication.AuthenticationFailureHandler
import org.springframework.security.web.authentication.AuthenticationSuccessHandler
import org.springframework.stereotype.Component
import org.springframework.web.util.UriComponentsBuilder

/** OAuth2 로그인 성공 시 회원 조회·가입 및 쿠키 발급 후 FE 콜백으로 리다이렉트한다 (결정 0029) */
@Component
class OAuth2SuccessHandler(private val authService: AuthService, private val authProperties: AuthProperties) :
    AuthenticationSuccessHandler {
    override fun onAuthenticationSuccess(
        request: HttpServletRequest,
        response: HttpServletResponse,
        authentication: Authentication,
    ) {
        val oauthToken = authentication as OAuth2AuthenticationToken
        val registrationId = oauthToken.authorizedClientRegistrationId
        try {
            val userInfo = OAuth2UserInfo.of(registrationId, oauthToken.principal.attributes)
            val user = authService.findOrCreateOAuthUser(userInfo)
            authService.issueTokensAndSetCookies(user, response)
            authService.claimGuestTripsIfPresent(user.id, request, response)
            response.sendRedirect(authProperties.frontendCallbackUrl)
        } catch (e: IllegalArgumentException) {
            log.warn("OAuth2 사용자 정보 파싱 실패 | provider={}, message={}", registrationId, e.message)
            response.sendRedirect(buildFailureRedirectUrl(authProperties.frontendCallbackUrl))
        }
    }

    companion object {
        private val log = LoggerFactory.getLogger(OAuth2SuccessHandler::class.java)
    }
}

/** OAuth2 로그인 실패 시 FE 콜백에 ?error=oauth2_failed 쿼리를 붙여 리다이렉트한다 */
@Component
class OAuth2FailureHandler(private val authProperties: AuthProperties) : AuthenticationFailureHandler {
    override fun onAuthenticationFailure(
        request: HttpServletRequest,
        response: HttpServletResponse,
        exception: AuthenticationException,
    ) {
        log.warn("OAuth2 로그인 실패 | message={}", exception.message)
        response.sendRedirect(buildFailureRedirectUrl(authProperties.frontendCallbackUrl))
    }

    companion object {
        private val log = LoggerFactory.getLogger(OAuth2FailureHandler::class.java)
    }
}

private fun buildFailureRedirectUrl(callbackUrl: String): String = UriComponentsBuilder
    .fromUriString(callbackUrl)
    .queryParam("error", "oauth2_failed")
    .build()
    .toUriString()
