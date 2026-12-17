package com.trip.api.service

import com.trip.api.common.BusinessException
import com.trip.api.common.ErrorCode
import com.trip.api.config.AuthProperties
import com.trip.api.dto.AuthUserResponse
import com.trip.api.security.AuthCookieManager
import com.trip.api.security.AuthPrincipal
import com.trip.api.security.GuestTokenManager
import com.trip.api.security.JwtTokenProvider
import com.trip.api.security.OAuth2UserInfo
import com.trip.api.security.RefreshTokenStore
import com.trip.core.domain.trip.TripRepository
import com.trip.core.domain.user.User
import com.trip.core.domain.user.UserRepository
import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpServletResponse
import org.slf4j.LoggerFactory
import org.springframework.stereotype.Service
import org.springframework.transaction.annotation.Transactional
import java.util.UUID

@Service
class AuthService(
    private val userRepository: UserRepository,
    private val tripRepository: TripRepository,
    private val jwtTokenProvider: JwtTokenProvider,
    private val authCookieManager: AuthCookieManager,
    private val guestTokenManager: GuestTokenManager,
    private val refreshTokenStore: RefreshTokenStore,
    private val authProperties: AuthProperties,
) {
    /** 소셜 로그인 사용자 조회 또는 신규 가입 (탈퇴 후 재가입 시 새 계정 생성) */
    @Transactional
    fun findOrCreateOAuthUser(info: OAuth2UserInfo): User {
        val existing = userRepository.findByProviderAndProviderIdAndDeletedAtIsNull(info.provider, info.providerId)
        if (existing != null) {
            existing.updateProfile(info.nickname, info.email)
            return existing
        }
        val created = User(
            provider = info.provider,
            providerId = info.providerId,
            email = info.email,
            nickname = info.nickname,
        )
        return userRepository.save(created).also {
            log.info("신규 회원 가입 | userId={}, provider={}", it.id, it.provider)
        }
    }

    /** 로그인·토큰 재발급 공용: 기기별 tokenId로 Refresh를 저장한 뒤 Access/Refresh 쿠키를 함께 내려준다 */
    fun issueTokensAndSetCookies(user: User, response: HttpServletResponse) {
        val tokenId = UUID.randomUUID().toString()
        refreshTokenStore.save(user.id, tokenId, authProperties.refreshExpirationSeconds)
        val accessToken = jwtTokenProvider.createAccessToken(user)
        val refreshToken = jwtTokenProvider.createRefreshToken(user.id, tokenId)
        authCookieManager.addAuthCookies(response, accessToken, refreshToken)
    }

    /** 로그인 시 유효한 tp_guest_id 쿠키가 있으면 해당 비회원 여행을 계정으로 옮기고 게스트 쿠키를 지운다 (이슈 #91) */
    @Transactional
    fun claimGuestTripsIfPresent(userId: Long, request: HttpServletRequest, response: HttpServletResponse): Int {
        val guestId = guestTokenManager.extractGuestId(request) ?: return 0
        val claimed = tripRepository.claimGuestTrips(guestId, userId)
        guestTokenManager.clearGuestCookie(response)
        if (claimed > 0) {
            log.info("비회원 여행 계정 이관 | userId={}, count={}", userId, claimed)
        }
        return claimed
    }

    @Transactional(readOnly = true)
    fun getMe(principal: AuthPrincipal): AuthUserResponse {
        val user = userRepository.findByIdAndDeletedAtIsNull(principal.userId)
            ?: throw BusinessException(ErrorCode.UNAUTHORIZED)
        return AuthUserResponse(
            userId = user.id,
            nickname = user.nickname,
            provider = user.provider.name.lowercase(),
        )
    }

    @Transactional(readOnly = true)
    fun refresh(request: HttpServletRequest, response: HttpServletResponse) {
        val rawRefresh = authCookieManager.extractRefreshToken(request)
        val claims = rawRefresh?.let { jwtTokenProvider.parseRefreshToken(it) }
        if (claims == null || !refreshTokenStore.exists(claims.userId, claims.tokenId)) {
            authCookieManager.clearAuthCookies(response)
            throw BusinessException(ErrorCode.INVALID_TOKEN)
        }

        val user = userRepository.findByIdAndDeletedAtIsNull(claims.userId)
        if (user == null) {
            refreshTokenStore.deleteAllByUser(claims.userId)
            authCookieManager.clearAuthCookies(response)
            throw BusinessException(ErrorCode.UNAUTHORIZED)
        }

        // Refresh Token Rotation: 기존 토큰을 폐기하고 새 Access/Refresh 쿠키를 발급한다
        refreshTokenStore.delete(claims.userId, claims.tokenId)
        issueTokensAndSetCookies(user, response)
    }

    fun logout(request: HttpServletRequest, response: HttpServletResponse) {
        val rawRefresh = authCookieManager.extractRefreshToken(request)
        rawRefresh?.let { jwtTokenProvider.parseRefreshToken(it) }?.let { claims ->
            refreshTokenStore.delete(claims.userId, claims.tokenId)
        }
        authCookieManager.clearAuthCookies(response)
    }

    /** 탈퇴(soft delete): deleted_at 기록 후 모든 기기의 Refresh 토큰과 현재 쿠키를 즉시 무효화한다 */
    @Transactional
    fun withdraw(principal: AuthPrincipal, response: HttpServletResponse) {
        val user = userRepository.findByIdAndDeletedAtIsNull(principal.userId)
            ?: throw BusinessException(ErrorCode.UNAUTHORIZED)
        user.withdraw()
        refreshTokenStore.deleteAllByUser(user.id)
        authCookieManager.clearAuthCookies(response)
        log.info("회원 탈퇴(soft delete) | userId={}, provider={}", user.id, user.provider)
    }

    companion object {
        private val log = LoggerFactory.getLogger(AuthService::class.java)
    }
}
