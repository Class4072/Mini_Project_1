package com.trip.api.security

import com.trip.api.config.AuthProperties
import com.trip.core.domain.user.AuthProvider
import com.trip.core.domain.user.User
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test

class AuthUnitTest {
    private val properties = AuthProperties(
        jwtSecret = "test-jwt-secret-key-must-be-at-least-32-bytes-long",
        accessExpirationSeconds = 1800,
        refreshExpirationSeconds = 1209600,
    )
    private val jwtTokenProvider = JwtTokenProvider(properties)

    @Test
    fun `Access 토큰과 Refresh 토큰을 생성하고 타입별로 파싱한다`() {
        val user = User(provider = AuthProvider.KAKAO, providerId = "kakao-123", email = null, nickname = "민수")
        val idField = User::class.java.getDeclaredField("id")
        idField.isAccessible = true
        idField.setLong(user, 42L)

        val access = jwtTokenProvider.createAccessToken(user)
        val refresh = jwtTokenProvider.createRefreshToken(42L, "tok-abc")

        val accessClaims = jwtTokenProvider.parseAccessToken(access)
        assertThat(accessClaims).isNotNull
        assertThat(accessClaims!!.userId).isEqualTo(42L)
        assertThat(accessClaims.nickname).isEqualTo("민수")
        assertThat(accessClaims.provider).isEqualTo(AuthProvider.KAKAO)

        // 토큰 타입 교차 사용은 거부한다
        assertThat(jwtTokenProvider.parseRefreshToken(access)).isNull()
        assertThat(jwtTokenProvider.parseAccessToken(refresh)).isNull()

        val refreshClaims = jwtTokenProvider.parseRefreshToken(refresh)
        assertThat(refreshClaims).isNotNull
        assertThat(refreshClaims!!.userId).isEqualTo(42L)
        assertThat(refreshClaims.tokenId).isEqualTo("tok-abc")
    }

    @Test
    fun `카카오·네이버·구글 OAuth2 속성을 파싱하고 이메일이 없어도 동작한다`() {
        val kakao = OAuth2UserInfo.of(
            "kakao",
            mapOf(
                "id" to 99999L,
                "kakao_account" to mapOf("profile" to mapOf("nickname" to "카카오유저")),
            ),
        )
        assertThat(kakao.provider).isEqualTo(AuthProvider.KAKAO)
        assertThat(kakao.providerId).isEqualTo("99999")
        assertThat(kakao.email).isNull()
        assertThat(kakao.nickname).isEqualTo("카카오유저")

        val naver = OAuth2UserInfo.of(
            "naver",
            mapOf(
                "response" to mapOf("id" to "nv-1", "email" to "n@naver.com", "nickname" to "네이버유저"),
            ),
        )
        assertThat(naver.provider).isEqualTo(AuthProvider.NAVER)
        assertThat(naver.providerId).isEqualTo("nv-1")
        assertThat(naver.email).isEqualTo("n@naver.com")
        assertThat(naver.nickname).isEqualTo("네이버유저")

        val google = OAuth2UserInfo.of(
            "google",
            mapOf("sub" to "gg-1", "email" to "g@gmail.com", "name" to "구글유저"),
        )
        assertThat(google.provider).isEqualTo(AuthProvider.GOOGLE)
        assertThat(google.providerId).isEqualTo("gg-1")
        assertThat(google.email).isEqualTo("g@gmail.com")
        assertThat(google.nickname).isEqualTo("구글유저")
    }

    @Test
    fun `InMemoryRefreshTokenStore는 저장·삭제·사용자 전체 삭제를 처리한다`() {
        val store = InMemoryRefreshTokenStore()
        store.save(1L, "t1", 60)
        store.save(1L, "t2", 60)
        store.save(2L, "t3", 60)

        assertThat(store.exists(1L, "t1")).isTrue()
        assertThat(store.exists(1L, "t2")).isTrue()
        assertThat(store.exists(2L, "t3")).isTrue()

        store.delete(1L, "t1")
        assertThat(store.exists(1L, "t1")).isFalse()
        assertThat(store.exists(1L, "t2")).isTrue()

        store.deleteAllByUser(1L)
        assertThat(store.exists(1L, "t2")).isFalse()
        assertThat(store.exists(2L, "t3")).isTrue()
    }
}
