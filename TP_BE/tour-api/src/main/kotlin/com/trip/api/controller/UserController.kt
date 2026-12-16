package com.trip.api.controller

import com.trip.api.common.ApiResponse
import com.trip.api.security.AuthPrincipal
import com.trip.api.service.AuthService
import jakarta.servlet.http.HttpServletResponse
import org.springframework.security.core.annotation.AuthenticationPrincipal
import org.springframework.web.bind.annotation.DeleteMapping
import org.springframework.web.bind.annotation.RequestMapping
import org.springframework.web.bind.annotation.RestController

/** 회원 계정 API (A-03 탈퇴, 이슈 #70) */
@RestController
@RequestMapping("/api/v1/users")
class UserController(private val authService: AuthService) {
    @DeleteMapping("/me")
    fun withdraw(@AuthenticationPrincipal principal: AuthPrincipal, response: HttpServletResponse): ApiResponse<Unit> {
        authService.withdraw(principal, response)
        return ApiResponse.success(Unit, "회원 탈퇴가 완료되었습니다.")
    }
}
