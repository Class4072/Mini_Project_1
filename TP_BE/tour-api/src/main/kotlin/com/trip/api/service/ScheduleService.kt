package com.trip.api.service

import com.trip.api.dto.ScheduleResponse
import com.trip.api.dto.ScheduleSaveRequest
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.slf4j.MDCContext
import kotlinx.coroutines.withContext
import org.slf4j.LoggerFactory
import org.springframework.stereotype.Service
import kotlin.coroutines.cancellation.CancellationException

/**
 * 일정 편집과 구간 이동 정보 계산 (이슈 #27, decisions/0018).
 * DB 작업은 ScheduleCommandService의 짧은 트랜잭션으로 나누고, 길찾기 호출은 트랜잭션 밖에서 한다.
 */
@Service
class ScheduleService(
    private val scheduleCommandService: ScheduleCommandService,
    private val routeLegCalculator: RouteLegCalculator,
) {
    /**
     * PLAN-001: 방문 장소를 다시 쓰고 그날 일정을 돌려준다.
     * 순서가 바뀌었거나 이전 이동 정보가 비어 있을 때만 길찾기로 다시 계산한다 (시간·이유·메모만 고치면 그대로 둔다).
     */
    suspend fun saveSchedule(request: ScheduleSaveRequest): ScheduleResponse = withContext(MDCContext()) {
        val replaced = withContext(Dispatchers.IO) { scheduleCommandService.replacePlaces(request) }
        val stops = replaced.stops
        if (!replaced.movesKept) refreshMoves("scheduleId=${stops.scheduleId}") { listOf(stops) }
        withContext(Dispatchers.IO) { scheduleCommandService.getSchedule(stops.scheduleId) }
    }

    /** TR-001 뒤: 새 여행의 모든 일차 이동 정보를 계산해 저장한다. 여행은 이미 COMPLETED로 저장돼 있다. */
    suspend fun refreshTripMoves(tripId: Long) = withContext(MDCContext()) {
        refreshMoves("tripId=$tripId") {
            withContext(Dispatchers.IO) { scheduleCommandService.findRouteStopsOfTrip(tripId) }
        }
    }

    /**
     * 이동 정보는 보조 정보라 읽기·계산·저장 어디서 실패해도 일정 저장은 성공으로 두고 경고만 남긴다 (화면은 그 영역을 숨긴다).
     * 장소 목록 읽기(load)도 이 범위 안에서 한다.
     */
    private suspend fun refreshMoves(target: String, load: suspend () -> List<RouteStops>) {
        try {
            val days = load().filter { it.coordinates.size >= 2 }
            if (days.isEmpty()) return
            val moves =
                coroutineScope {
                    days.map { stops -> async { ScheduleMoves(stops, calculateLegs(stops)) } }.awaitAll()
                }
            withContext(Dispatchers.IO) { scheduleCommandService.saveMoves(moves) }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            log.warn("구간 이동 정보 계산 실패, 비워 둠 | {}", target, e)
        }
    }

    private suspend fun calculateLegs(stops: RouteStops): List<RouteLeg> =
        routeLegCalculator.calculate(stops.coordinates, stops.transport)

    companion object {
        private val log = LoggerFactory.getLogger(ScheduleService::class.java)
    }
}
