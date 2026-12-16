// 없는 여행·삭제된 여행(BE 404 TRIP_NOT_FOUND). 화면은 "일정을 찾을 수 없어요" 를 보여준다.
export class TripNotFoundError extends Error {
  constructor(message = "일정을 찾을 수 없어요.") {
    super(message);
    this.name = "TripNotFoundError";
  }
}

// 남의 일정, 다른 브라우저·기기에서 만든 비회원 일정 (BE 403 FORBIDDEN, PR #87).
// 화면은 "이 일정을 볼 권한이 없어요" 를 보여 주고 다시 시도는 두지 않는다.
export class TripForbiddenError extends Error {
  constructor(message = "이 일정을 볼 권한이 없어요.") {
    super(message);
    this.name = "TripForbiddenError";
  }
}
