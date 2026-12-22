package com.trip.api.service

import com.trip.core.domain.place.Category
import com.trip.core.domain.place.TourPlace
import com.trip.core.domain.schedule.MoveSource
import com.trip.core.domain.schedule.ScheduleStop
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import java.time.LocalTime

class VisitTimeCalculatorTest {
    private data class StubStop(
        override val visitOrder: Int,
        override val startTime: LocalTime?,
        override val endTime: LocalTime?,
    ) : ScheduleStop {
        override val place: TourPlace get() = throw UnsupportedOperationException()
        override val reason: String? = null
        override val moveDistanceMeters: Int? = null
        override val moveDurationMinutes: Int? = null
        override val moveSource: MoveSource? = null
        val category: Category = Category.TOUR_SPOT
    }

    @Test
    fun `도착이 AI 시작보다 빠르면 비워 둔 여유 시간을 그대로 유지한다`() {
        val stops = listOf(
            StubStop(1, LocalTime.of(10, 0), LocalTime.of(11, 30)),
            StubStop(2, LocalTime.of(12, 0), LocalTime.of(13, 30)),
            StubStop(3, LocalTime.of(18, 0), LocalTime.of(19, 30)),
        )
        val legs = listOf(
            RouteLeg(1000, 14, MoveSource.ESTIMATE),
            RouteLeg(1000, 14, MoveSource.ESTIMATE),
        )

        val synced = VisitTimeCalculator.computeSyncedTimesOrNull(stops, legs)

        assertThat(synced).containsExactly(
            LocalTime.of(10, 0) to LocalTime.of(11, 30),
            LocalTime.of(12, 0) to LocalTime.of(13, 30),
            LocalTime.of(18, 0) to LocalTime.of(19, 30),
        )
    }

    @Test
    fun `이동 시간이 길어 도착이 AI 시작보다 늦어지면 도착 시각으로 미룬다`() {
        val stops = listOf(
            StubStop(1, LocalTime.of(10, 30), LocalTime.of(12, 30)),
            StubStop(2, LocalTime.of(12, 35), LocalTime.of(13, 35)),
        )
        val legs = listOf(RouteLeg(2600, 18, MoveSource.ESTIMATE))

        val synced = VisitTimeCalculator.computeSyncedTimesOrNull(stops, legs)

        assertThat(synced).containsExactly(
            LocalTime.of(10, 30) to LocalTime.of(12, 30),
            LocalTime.of(12, 48) to LocalTime.of(13, 48),
        )
    }

    @Test
    fun `자정을 넘기는 일정이 되면 null을 반환한다`() {
        val stops = listOf(
            StubStop(1, LocalTime.of(22, 30), LocalTime.of(23, 30)),
            StubStop(2, LocalTime.of(23, 40), LocalTime.of(23, 55)),
        )
        val legs = listOf(RouteLeg(5000, 40, MoveSource.ESTIMATE))

        assertThat(VisitTimeCalculator.computeSyncedTimesOrNull(stops, legs)).isNull()
    }
}
