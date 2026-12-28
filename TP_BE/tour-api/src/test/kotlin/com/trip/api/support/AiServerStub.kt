package com.trip.api.support

import com.fasterxml.jackson.module.kotlin.jacksonObjectMapper
import com.trip.api.client.AiServiceClient
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.RecordedRequest
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

/**
 * 가짜 AI 서비스. 경로마다 돌려줄 응답을 정하고, 경로별로 백엔드가 보낸 요청을 꺼내 본다.
 * 응답을 정하지 않은 경로는 500으로 답한다. 경로를 나눠 두어, 편집 저장 뒤 도는 비동기 문구 갱신(/reasons)이
 * 다른 테스트용 응답(TR-001의 /schedule 등)을 받는 일이 없다 (이슈 #82).
 */
object AiServerStub {
    const val SCHEDULE = AiServiceClient.SCHEDULE_PATH
    const val OPTIMIZE = AiServiceClient.OPTIMIZE_PATH
    const val ALTERNATIVES = AiServiceClient.ALTERNATIVES_PATH
    const val REASONS = AiServiceClient.REASONS_PATH

    private val server = MockWebServer()
    private val responses = ConcurrentHashMap<String, () -> MockResponse>()
    private val requests = ConcurrentHashMap<String, LinkedBlockingQueue<RecordedRequest>>()

    init {
        server.dispatcher =
            object : Dispatcher() {
                override fun dispatch(request: RecordedRequest): MockResponse {
                    val path = request.requestUrl?.encodedPath.orEmpty()
                    queueOf(path).add(request)
                    return responses[path]?.invoke() ?: noStub(path)
                }
            }
        server.start()
    }

    val baseUrl: String
        get() = server.url("/").toString().trimEnd('/')

    /** 아직 꺼내지 않은 요청 수 (모든 경로) */
    val requestCount: Int
        get() = requests.values.sumOf { it.size }

    /** 그 경로로 와서 아직 꺼내지 않은 요청 수 */
    fun requestCount(path: String): Int = queueOf(path).size

    /** 그 경로의 응답을 정한다. 한 번 쓰고 버리지 않고, 다시 정하거나 비울 때까지 올 때마다 같은 응답을 준다 */
    fun respond(path: String, response: MockResponse) {
        responses[path] = { response }
    }

    fun respondJson(path: String, body: String) = respond(path, jsonResponse(body))

    /** 그 경로로 오는 요청에 정한 응답을 온 순서대로 준다. 다 쓰면 마지막 응답을 계속 준다 */
    fun respondInOrder(path: String, vararg sequence: MockResponse) {
        val next = AtomicInteger()
        responses[path] = { sequence[minOf(next.getAndIncrement(), sequence.lastIndex)] }
    }

    /** 요청을 받으면 action을 끝낸 뒤 답한다. 백엔드가 AI를 기다리는 사이 다른 요청이 끝난 경우를 재현한다 (이슈 #67) */
    fun respondJsonAfter(path: String, body: String, action: () -> Unit) {
        responses[path] = {
            action()
            jsonResponse(body)
        }
    }

    /** 그 경로로 온 요청을 하나 꺼낸다 (최대 5초 기다림) */
    fun takeRequest(path: String): RecordedRequest =
        requireNotNull(queueOf(path).poll(5, TimeUnit.SECONDS)) { "AI 서비스 $path 로 간 요청이 없습니다." }

    /** 그 경로의 응답과 받은 요청을 비운다 */
    fun clear(path: String) {
        responses.remove(path)
        requests.remove(path)
    }

    fun reset() {
        responses.clear()
        requests.clear()
    }

    private fun queueOf(path: String) = requests.computeIfAbsent(path) { LinkedBlockingQueue() }

    private fun jsonResponse(body: String) = MockResponse().setHeader("Content-Type", "application/json").setBody(body)

    private fun noStub(path: String) =
        MockResponse().setResponseCode(500).setBody("""{"detail":"테스트에서 $path 응답을 정하지 않았습니다"}""")
}

/** AI 응답 JSON 만들기 (TP_AI API_SPEC.md 5.2 형식) */
object AiResponses {
    private val mapper = jacksonObjectMapper()

    fun schedule(vararg days: AiDay, tripName: String = "비 오는 부산 1박 2일"): String = mapper.writeValueAsString(
        mapOf(
            "tripName" to tripName,
            "weatherSummary" to "1일차는 비, 2일차는 맑음",
            "dailySchedules" to
                days.mapIndexed { index, day ->
                    mapOf(
                        "day" to index + 1,
                        "weatherCondition" to day.weather,
                        "routeDescription" to day.routeDescription,
                        "places" to
                            day.stops.mapIndexed { step, stop ->
                                mapOf(
                                    "step" to step + 1,
                                    "placeId" to stop.placeId,
                                    "placeName" to "AI가 쓴 이름",
                                    "category" to "자연/산책",
                                    "startTime" to stop.start,
                                    "endTime" to stop.end,
                                    "stayTimeMinutes" to 60,
                                    "latitude" to 35.1,
                                    "longitude" to 129.1,
                                    "reason" to stop.reason,
                                    "distanceFromPrevKm" to 0.5,
                                )
                            },
                    )
                },
        ),
    )
}

data class AiDay(val weather: String, val stops: List<AiStop>, val routeDescription: String? = null)

data class AiStop(
    val placeId: Any,
    val start: String = "10:00",
    val end: String = "11:00",
    val reason: String = "추천 이유",
)
