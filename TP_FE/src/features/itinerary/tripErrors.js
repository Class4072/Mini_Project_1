// 없는 여행·삭제된 여행(BE 404 TRIP_NOT_FOUND). 화면은 "일정을 찾을 수 없어요" 를 보여준다.
export class TripNotFoundError extends Error {
  constructor(message = "일정을 찾을 수 없어요.") {
    super(message);
    this.name = "TripNotFoundError";
  }
}
