package com.trip.api.config

import com.fasterxml.jackson.databind.ObjectMapper
import com.trip.api.common.ApiResponse
import com.trip.api.common.ErrorCode
import com.trip.api.security.JwtAuthenticationFilter
import com.trip.api.security.OAuth2FailureHandler
import com.trip.api.security.OAuth2SuccessHandler
import jakarta.servlet.http.HttpServletResponse
import org.springframework.boot.web.servlet.FilterRegistrationBean
import org.springframework.context.annotation.Bean
import org.springframework.context.annotation.Configuration
import org.springframework.http.HttpMethod
import org.springframework.http.MediaType
import org.springframework.security.config.annotation.web.builders.HttpSecurity
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity
import org.springframework.security.config.http.SessionCreationPolicy
import org.springframework.security.web.SecurityFilterChain
import org.springframework.security.web.authentication.UsernamePasswordAuthenticationFilter

@Configuration
@EnableWebSecurity
class SecurityConfig(
    private val jwtAuthenticationFilter: JwtAuthenticationFilter,
    private val oAuth2SuccessHandler: OAuth2SuccessHandler,
    private val oAuth2FailureHandler: OAuth2FailureHandler,
    private val objectMapper: ObjectMapper,
) {
    @Bean
    fun securityFilterChain(http: HttpSecurity): SecurityFilterChain {
        http
            // SameSite=Lax HttpOnly 쿠키 기반의 무상태(Stateless) JWT API이므로 세션·폼 로그인·CSRF를 끈다
            .csrf { it.disable() }
            .formLogin { it.disable() }
            .httpBasic { it.disable() }
            .sessionManagement { it.sessionCreationPolicy(SessionCreationPolicy.STATELESS) }
            // 미인증 요청 시 HTML 로그인 페이지 리다이렉트 대신 공통 ApiResponse(401) JSON을 내려준다
            .exceptionHandling { exceptions ->
                exceptions.authenticationEntryPoint { _, response, _ ->
                    response.status = HttpServletResponse.SC_UNAUTHORIZED
                    response.contentType = MediaType.APPLICATION_JSON_VALUE
                    response.characterEncoding = Charsets.UTF_8.name()
                    val body = ApiResponse.error(ErrorCode.UNAUTHORIZED.name, ErrorCode.UNAUTHORIZED.message)
                    response.writer.write(objectMapper.writeValueAsString(body))
                }
            }
            // 인증이 꼭 필요한 경로만 잠그고 나머지는 permitAll()로 두어 비회원 이용 및 404 처리를 유지한다
            .authorizeHttpRequests { auth ->
                auth
                    .requestMatchers("/api/v1/auth/me", "/api/v1/users/me").authenticated()
                    .requestMatchers(HttpMethod.GET, "/api/v1/trips").authenticated()
                    .anyRequest().permitAll()
            }
            .oauth2Login { oauth2 ->
                // nginx가 /api/만 BE로 전달하므로 OAuth2 인가·콜백 경로를 /api/v1/auth 하위에 둔다 (이슈 #70)
                oauth2
                    .authorizationEndpoint { it.baseUri("/api/v1/auth/oauth2") }
                    .redirectionEndpoint { it.baseUri("/api/v1/auth/callback/*") }
                    .successHandler(oAuth2SuccessHandler)
                    .failureHandler(oAuth2FailureHandler)
            }
            .addFilterBefore(jwtAuthenticationFilter, UsernamePasswordAuthenticationFilter::class.java)

        return http.build()
    }

    /** `@Component` 필터가 서블릿 컨테이너에 중복 등록되지 않도록 SecurityFilterChain 전용으로 제한한다 */
    @Bean
    fun jwtAuthenticationFilterRegistration(
        filter: JwtAuthenticationFilter,
    ): FilterRegistrationBean<JwtAuthenticationFilter> = FilterRegistrationBean(filter).apply { isEnabled = false }
}
