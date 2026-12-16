package com.trip.api.dto

/** 로그인 사용자 정보 응답 (GET /api/v1/auth/me, 결정 0029) */
data class AuthUserResponse(val userId: Long, val nickname: String, val provider: String)
