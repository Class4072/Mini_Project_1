package com.trip.api.config

import org.springframework.boot.context.properties.ConfigurationProperties

/** 회원 인증(JWT · HttpOnly 쿠키 · OAuth2 콜백) 설정 (이슈 #70) */
@ConfigurationProperties("app.auth")
data class AuthProperties(
    val jwtSecret: String,
    val accessExpirationSeconds: Long = 1800,
    val refreshExpirationSeconds: Long = 1209600,
    val cookieSecure: Boolean = false,
    val cookieSameSite: String = "Lax",
    val frontendCallbackUrl: String = "http://localhost:5173/auth/callback",
)
