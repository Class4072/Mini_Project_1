package com.trip.api.security

import com.trip.api.config.AuthProperties
import com.trip.core.domain.user.AuthProvider
import com.trip.core.domain.user.User
import io.jsonwebtoken.Claims
import io.jsonwebtoken.JwtException
import io.jsonwebtoken.Jwts
import io.jsonwebtoken.security.Keys
import org.springframework.stereotype.Component
import java.nio.charset.StandardCharsets
import java.time.Instant
import java.util.Date
import javax.crypto.SecretKey

/** Access/Refresh JWT 발급 및 서명·타입 검증기 (A-02) */
@Component
class JwtTokenProvider(private val properties: AuthProperties) {
    private val signingKey: SecretKey =
        properties.jwtSecret.toByteArray(StandardCharsets.UTF_8).let { rawBytes ->
            require(rawBytes.size >= 32) { "JWT_SECRET은 최소 32바이트 이상이어야 합니다." }
            Keys.hmacShaKeyFor(rawBytes)
        }

    fun createAccessToken(user: User, now: Instant = Instant.now()): String {
        val expiry = now.plusSeconds(properties.accessExpirationSeconds)
        return Jwts.builder()
            .subject(user.id.toString())
            .claim(CLAIM_TYPE, TYPE_ACCESS)
            .claim(CLAIM_NICKNAME, user.nickname)
            .claim(CLAIM_PROVIDER, user.provider.name)
            .issuedAt(Date.from(now))
            .expiration(Date.from(expiry))
            .signWith(signingKey)
            .compact()
    }

    fun createRefreshToken(userId: Long, tokenId: String, now: Instant = Instant.now()): String {
        val expiry = now.plusSeconds(properties.refreshExpirationSeconds)
        return Jwts.builder()
            .subject(userId.toString())
            .id(tokenId)
            .claim(CLAIM_TYPE, TYPE_REFRESH)
            .issuedAt(Date.from(now))
            .expiration(Date.from(expiry))
            .signWith(signingKey)
            .compact()
    }

    /** 비회원 익명 식별자용 서명된 JWT 발급 (위변조 방지, 이슈 #69) */
    fun createGuestToken(guestId: String, ttlSeconds: Long, now: Instant = Instant.now()): String {
        val expiry = now.plusSeconds(ttlSeconds)
        return Jwts.builder()
            .subject(guestId)
            .claim(CLAIM_TYPE, TYPE_GUEST)
            .issuedAt(Date.from(now))
            .expiration(Date.from(expiry))
            .signWith(signingKey)
            .compact()
    }

    /** Access/Refresh 토큰을 type 클레임으로 구분해 교차 사용을 막는다 */
    fun parseAccessToken(token: String): AccessTokenClaims? {
        val claims = parseClaims(token) ?: return null
        if (claims[CLAIM_TYPE] != TYPE_ACCESS) return null
        val userId = claims.subject?.toLongOrNull() ?: return null
        val nickname = claims[CLAIM_NICKNAME] as? String ?: ""
        val providerName = claims[CLAIM_PROVIDER] as? String ?: return null
        val provider = runCatching { AuthProvider.valueOf(providerName) }.getOrNull() ?: return null
        return AccessTokenClaims(userId = userId, nickname = nickname, provider = provider)
    }

    fun parseRefreshToken(token: String): RefreshTokenClaims? {
        val claims = parseClaims(token) ?: return null
        if (claims[CLAIM_TYPE] != TYPE_REFRESH) return null
        val userId = claims.subject?.toLongOrNull() ?: return null
        val tokenId = claims.id?.takeIf { it.isNotBlank() } ?: return null
        return RefreshTokenClaims(userId = userId, tokenId = tokenId)
    }

    fun parseGuestToken(token: String): String? {
        val claims = parseClaims(token) ?: return null
        if (claims[CLAIM_TYPE] != TYPE_GUEST) return null
        return claims.subject?.takeIf { it.isNotBlank() }
    }

    /** 서명 불일치·만료·형식 오류는 필터/서비스에서 401로 처리하도록 null을 돌려준다 */
    private fun parseClaims(token: String): Claims? = try {
        Jwts.parser()
            .verifyWith(signingKey)
            .build()
            .parseSignedClaims(token)
            .payload
    } catch (_: JwtException) {
        null
    } catch (_: IllegalArgumentException) {
        null
    }

    data class AccessTokenClaims(val userId: Long, val nickname: String, val provider: AuthProvider)

    data class RefreshTokenClaims(val userId: Long, val tokenId: String)

    companion object {
        private const val CLAIM_TYPE = "type"
        private const val CLAIM_NICKNAME = "nickname"
        private const val CLAIM_PROVIDER = "provider"
        private const val TYPE_ACCESS = "access"
        private const val TYPE_REFRESH = "refresh"
        private const val TYPE_GUEST = "guest"
    }
}
