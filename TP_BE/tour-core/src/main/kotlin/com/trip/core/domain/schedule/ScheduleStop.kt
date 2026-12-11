package com.trip.core.domain.schedule

import com.trip.core.domain.place.TourPlace
import java.time.LocalTime

/**
 * 하루 일정의 방문 장소 한 곳. 지금 일정의 장소 행(SchedulePlace)과 원본 행(ScheduleOriginalPlace, 이슈 #45)이
 * 같은 모양이라 응답을 같은 코드로 만든다.
 */
interface ScheduleStop {
    val place: TourPlace
    val visitOrder: Int
    val startTime: LocalTime?
    val endTime: LocalTime?
    val reason: String?
    val moveDistanceMeters: Int?
    val moveDurationMinutes: Int?
    val moveSource: MoveSource?
}
