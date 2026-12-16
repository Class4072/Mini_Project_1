package com.trip.api.security

import com.trip.core.domain.user.AuthProvider

/** SecurityContext에 저장되는 인증 사용자 정보 */
data class AuthPrincipal(val userId: Long, val nickname: String, val provider: AuthProvider)
