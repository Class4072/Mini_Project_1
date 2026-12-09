package com.trip.api.client

import com.trip.api.common.BusinessException
import com.trip.api.common.ErrorCode
import com.trip.api.config.AiServiceProperties
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.withTimeout
import org.slf4j.LoggerFactory
import org.springframework.beans.factory.annotation.Qualifier
import org.springframework.core.codec.CodecException
import org.springframework.stereotype.Component
import org.springframework.web.reactive.function.client.WebClient
import org.springframework.web.reactive.function.client.WebClientException
import org.springframework.web.reactive.function.client.awaitBody
import org.springframework.web.reactive.function.client.bodyToMono

/** AI 서비스 호출 (BACKEND.md 4장 2단계). 실패는 모두 BusinessException(AI_*)으로 바꾼다. */
@Component
class AiServiceClient(
    @param:Qualifier("aiWebClient") private val webClient: WebClient,
    private val properties: AiServiceProperties,
) {
    suspend fun generateSchedule(request: AiScheduleRequest): AiScheduleResponse {
        val startedAt = System.nanoTime()
        return try {
            withTimeout(properties.timeout.toMillis()) {
                webClient
                    .post()
                    .uri(SCHEDULE_PATH)
                    .bodyValue(request)
                    .retrieve()
                    .onStatus({ it.isError }) { response ->
                        response
                            .bodyToMono<String>()
                            .defaultIfEmpty("")
                            .map { body -> AiErrorResponseException(response.statusCode().value(), body) }
                    }.awaitBody<AiScheduleResponse>()
            }.also {
                log.info("AI 일정 생성 응답 수신 | durationMs={}", elapsedMillis(startedAt))
            }
        } catch (e: TimeoutCancellationException) {
            log.error("AI 일정 생성 시간 초과 | timeoutSeconds={}", properties.timeoutSeconds)
            throw BusinessException(ErrorCode.AI_SERVICE_TIMEOUT)
        } catch (e: AiErrorResponseException) {
            log.error("AI 서비스 오류 응답 | status={}, body={}", e.status, e.body.take(LOG_BODY_LIMIT))
            throw BusinessException(ErrorCode.AI_SERVICE_ERROR)
        } catch (e: CodecException) {
            log.error("AI 응답을 읽을 수 없음 | durationMs={}", elapsedMillis(startedAt), e)
            throw BusinessException(ErrorCode.AI_INVALID_RESPONSE)
        } catch (e: WebClientException) {
            log.error("AI 서비스 호출 실패 | durationMs={}", elapsedMillis(startedAt), e)
            throw BusinessException(ErrorCode.AI_SERVICE_ERROR)
        }
    }

    suspend fun optimizeSchedule(request: AiOptimizeRequest): AiOptimizeResponse {
        val startedAt = System.nanoTime()
        return try {
            withTimeout(properties.timeout.toMillis()) {
                webClient
                    .post()
                    .uri(OPTIMIZE_PATH)
                    .bodyValue(request)
                    .retrieve()
                    .onStatus({ it.isError }) { response ->
                        response
                            .bodyToMono<String>()
                            .defaultIfEmpty("")
                            .map { body -> AiErrorResponseException(response.statusCode().value(), body) }
                    }.awaitBody<AiOptimizeResponse>()
            }.also {
                log.info("AI 동선 최적화 응답 수신 | durationMs={}", elapsedMillis(startedAt))
            }
        } catch (e: TimeoutCancellationException) {
            log.error("AI 동선 최적화 시간 초과 | timeoutSeconds={}", properties.timeoutSeconds)
            throw BusinessException(ErrorCode.AI_SERVICE_TIMEOUT)
        } catch (e: AiErrorResponseException) {
            log.error("AI 동선 최적화 오류 응답 | status={}, body={}", e.status, e.body.take(LOG_BODY_LIMIT))
            throw BusinessException(ErrorCode.AI_SERVICE_ERROR)
        } catch (e: CodecException) {
            log.error("AI 동선 최적화 응답을 읽을 수 없음 | durationMs={}", elapsedMillis(startedAt), e)
            throw BusinessException(ErrorCode.AI_INVALID_RESPONSE)
        } catch (e: WebClientException) {
            log.error("AI 동선 최적화 호출 실패 | durationMs={}", elapsedMillis(startedAt), e)
            throw BusinessException(ErrorCode.AI_SERVICE_ERROR)
        }
    }

    suspend fun findAlternatives(request: AiAlternativesRequest): AiAlternativesResponse {
        val startedAt = System.nanoTime()
        return try {
            withTimeout(properties.timeout.toMillis()) {
                webClient
                    .post()
                    .uri(ALTERNATIVES_PATH)
                    .bodyValue(request)
                    .retrieve()
                    .onStatus({ it.isError }) { response ->
                        response
                            .bodyToMono<String>()
                            .defaultIfEmpty("")
                            .map { body -> AiErrorResponseException(response.statusCode().value(), body) }
                    }.awaitBody<AiAlternativesResponse>()
            }.also {
                log.info("AI 대체 장소 추천 응답 수신 | durationMs={}", elapsedMillis(startedAt))
            }
        } catch (e: TimeoutCancellationException) {
            log.warn("AI 대체 장소 추천 시간 초과 | timeoutSeconds={}", properties.timeoutSeconds)
            throw BusinessException(ErrorCode.AI_SERVICE_TIMEOUT)
        } catch (e: AiErrorResponseException) {
            log.warn("AI 대체 장소 추천 오류 응답 | status={}, body={}", e.status, e.body.take(LOG_BODY_LIMIT))
            throw BusinessException(ErrorCode.AI_SERVICE_ERROR)
        } catch (e: CodecException) {
            log.warn("AI 대체 장소 추천 응답을 읽을 수 없음 | durationMs={}", elapsedMillis(startedAt), e)
            throw BusinessException(ErrorCode.AI_INVALID_RESPONSE)
        } catch (e: WebClientException) {
            log.warn("AI 대체 장소 추천 호출 실패 | durationMs={}", elapsedMillis(startedAt), e)
            throw BusinessException(ErrorCode.AI_SERVICE_ERROR)
        }
    }

    suspend fun rewriteReasons(request: AiRewriteReasonsRequest): AiRewriteReasonsResponse {
        val startedAt = System.nanoTime()
        return try {
            withTimeout(properties.timeout.toMillis()) {
                webClient
                    .post()
                    .uri(REASONS_PATH)
                    .bodyValue(request)
                    .retrieve()
                    .onStatus({ it.isError }) { response ->
                        response
                            .bodyToMono<String>()
                            .defaultIfEmpty("")
                            .map { body -> AiErrorResponseException(response.statusCode().value(), body) }
                    }.awaitBody<AiRewriteReasonsResponse>()
            }.also {
                log.info("AI 동선 설명·추천 이유 재생성 응답 수신 | durationMs={}", elapsedMillis(startedAt))
            }
        } catch (e: TimeoutCancellationException) {
            log.warn("AI 문구 재생성 시간 초과 | timeoutSeconds={}", properties.timeoutSeconds)
            throw BusinessException(ErrorCode.AI_SERVICE_TIMEOUT)
        } catch (e: AiErrorResponseException) {
            log.warn("AI 문구 재생성 오류 응답 | status={}, body={}", e.status, e.body.take(LOG_BODY_LIMIT))
            throw BusinessException(ErrorCode.AI_SERVICE_ERROR)
        } catch (e: CodecException) {
            log.warn("AI 문구 재생성 응답을 읽을 수 없음 | durationMs={}", elapsedMillis(startedAt), e)
            throw BusinessException(ErrorCode.AI_INVALID_RESPONSE)
        } catch (e: WebClientException) {
            log.warn("AI 문구 재생성 호출 실패 | durationMs={}", elapsedMillis(startedAt), e)
            throw BusinessException(ErrorCode.AI_SERVICE_ERROR)
        }
    }

    private fun elapsedMillis(startedAt: Long): Long = (System.nanoTime() - startedAt) / 1_000_000

    private class AiErrorResponseException(val status: Int, val body: String) :
        RuntimeException("AI service responded $status")

    companion object {
        const val SCHEDULE_PATH = "/api/v1/ai/schedule"
        const val OPTIMIZE_PATH = "/api/v1/ai/optimize"
        const val ALTERNATIVES_PATH = "/api/v1/ai/alternatives"
        const val REASONS_PATH = "/api/v1/ai/reasons"
        private const val LOG_BODY_LIMIT = 500
        private val log = LoggerFactory.getLogger(AiServiceClient::class.java)
    }
}
