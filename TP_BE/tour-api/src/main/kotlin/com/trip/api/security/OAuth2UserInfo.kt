package com.trip.api.security

import com.trip.core.domain.user.AuthProvider

/** 소셜 제공자별 OAuth2 사용자 정보 응답 파서 (A-01) */
data class OAuth2UserInfo(
    val provider: AuthProvider,
    val providerId: String,
    val email: String?,
    val nickname: String,
) {
    companion object {
        fun of(registrationId: String, attributes: Map<String, Any>): OAuth2UserInfo =
            when (registrationId.lowercase()) {
                "kakao" -> parseKakao(attributes)
                "naver" -> parseNaver(attributes)
                "google" -> parseGoogle(attributes)
                else -> throw IllegalArgumentException("지원하지 않는 OAuth2 제공자입니다: $registrationId")
            }

        private fun parseKakao(attributes: Map<String, Any>): OAuth2UserInfo {
            val providerId = attributes["id"]?.toString()?.takeIf { it.isNotBlank() }
                ?: throw IllegalArgumentException("카카오 사용자 ID가 없습니다.")
            val account = attributes["kakao_account"] as? Map<*, *>
            val profile = account?.get("profile") as? Map<*, *>
            val properties = attributes["properties"] as? Map<*, *>
            val email = (account?.get("email") as? String)?.takeIf { it.isNotBlank() }
            val nickname = (profile?.get("nickname") as? String)
                ?: (properties?.get("nickname") as? String)
                ?: DEFAULT_NICKNAME
            return OAuth2UserInfo(AuthProvider.KAKAO, providerId, email, nickname.take(50))
        }

        private fun parseNaver(attributes: Map<String, Any>): OAuth2UserInfo {
            val response = attributes["response"] as? Map<*, *>
                ?: throw IllegalArgumentException("네이버 사용자 응답이 없습니다.")
            val providerId = response["id"]?.toString()?.takeIf { it.isNotBlank() }
                ?: throw IllegalArgumentException("네이버 사용자 ID가 없습니다.")
            val email = (response["email"] as? String)?.takeIf { it.isNotBlank() }
            val nickname = (response["nickname"] as? String)
                ?: (response["name"] as? String)
                ?: DEFAULT_NICKNAME
            return OAuth2UserInfo(AuthProvider.NAVER, providerId, email, nickname.take(50))
        }

        private fun parseGoogle(attributes: Map<String, Any>): OAuth2UserInfo {
            val providerId = attributes["sub"]?.toString()?.takeIf { it.isNotBlank() }
                ?: throw IllegalArgumentException("구글 사용자 ID가 없습니다.")
            val email = (attributes["email"] as? String)?.takeIf { it.isNotBlank() }
            val nickname = (attributes["name"] as? String)?.takeIf { it.isNotBlank() } ?: DEFAULT_NICKNAME
            return OAuth2UserInfo(AuthProvider.GOOGLE, providerId, email, nickname.take(50))
        }

        private const val DEFAULT_NICKNAME = "여행자"
    }
}
