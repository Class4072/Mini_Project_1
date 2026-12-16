package com.trip.api.controller

import com.trip.api.common.ApiResponse
import com.trip.api.dto.AuthUserResponse
import com.trip.api.security.AuthPrincipal
import com.trip.api.service.AuthService
import jakarta.servlet.http.HttpServletRequest
import jakarta.servlet.http.HttpServletResponse
import org.springframework.security.core.annotation.AuthenticationPrincipal
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.PostMapping
import org.springframework.web.bind.annotation.RequestMapping
import org.springframework.web.bind.annotation.RestController

/** 회원 인증 API (A-01~03, 이슈 #70) */
@RestController
@RequestMapping("/api/v1/auth")
class AuthController(private val authService: AuthService) {
    @GetMapping("/me")
    fun me(@AuthenticationPrincipal principal: AuthPrincipal): ApiResponse<AuthUserResponse> =
        ApiResponse.success(authService.getMe(principal))

    @PostMapping("/refresh")
    fun refresh(request: HttpServletRequest, response: HttpServletResponse): ApiResponse<Unit> {
        authService.refresh(request, response)
        return ApiResponse.success(Unit, "토큰이 갱신되었습니다.")
    }

    @PostMapping("/logout")
    fun logout(request: HttpServletRequest, response: HttpServletResponse): ApiResponse<Unit> {
        authService.logout(request, response)
        return ApiResponse.success(Unit, "로그아웃되었습니다.")
    }
}
