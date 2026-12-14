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
        val userInfo = OAuth2UserInfo.of(registrationId, oauthToken.principal.attributes)
        val user = authService.findOrCreateOAuthUser(userInfo)
        authService.issueTokensAndSetCookies(user, response)
        response.sendRedirect(authProperties.frontendCallbackUrl)
    }
}

@Component
class OAuth2FailureHandler(private val authProperties: AuthProperties) : AuthenticationFailureHandler {
    override fun onAuthenticationFailure(
        request: HttpServletRequest,
        response: HttpServletResponse,
        exception: AuthenticationException,
    ) {
        log.warn("OAuth2 로그인 실패 | message={}", exception.message)
        val redirectUrl = UriComponentsBuilder
            .fromUriString(authProperties.frontendCallbackUrl)
            .queryParam("error", "oauth2_failed")
            .build()
            .toUriString()
        response.sendRedirect(redirectUrl)
    }

    companion object {
        private val log = LoggerFactory.getLogger(OAuth2FailureHandler::class.java)
    }
}
