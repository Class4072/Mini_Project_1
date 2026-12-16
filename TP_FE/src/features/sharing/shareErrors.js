// 공유 링크 조회 오류. 화면(/s/:token)은 오류 종류에 따라 다른 문구를 보여준다.

// 없는 토큰, 64자를 넘는 토큰, 삭제된 여행 (BE 404 SHARE_NOT_FOUND)
export class ShareNotFoundError extends Error {
  constructor(message = "공유 링크를 찾을 수 없어요.") {
    super(message);
    this.name = "ShareNotFoundError";
  }
}

// 기간이 지난 링크 (BE 410 SHARE_EXPIRED). 지금 BE 는 만료 시각을 넣지 않아 실제로는 나지 않는다.
export class ShareExpiredError extends Error {
  constructor(message = "공유 기간이 끝난 링크예요.") {
    super(message);
    this.name = "ShareExpiredError";
  }
}
