import { labelOffset, layoutRoute, MIN_CHIP_SEGMENT_PX } from "./routeLayout";

const item = (step, x, y, labelWidth = 80, labelHeight = 22) => ({
  step,
  point: { x, y },
  labelWidth,
  labelHeight,
});

describe("layoutRoute", () => {
  it("이름표가 겹치지 않으면 모두 보인다", () => {
    const { visibleLabels } = layoutRoute([item(1, 0, 0), item(2, 0, 100), item(3, 300, 0)], 1);
    expect([...visibleLabels].sort()).toEqual([1, 2, 3]);
  });

  it("이름표가 겹치면 선택 마커의 이름표만 남기고 겹친 나머지는 숨긴다", () => {
    // 2번이 선택. 1번 이름표(x 21~101, y -11~11)와 2번 이름표(x 34~114, y 1~23)가 겹친다
    const items = [item(1, 0, 0), item(2, 10, 12), item(3, 0, 200)];
    const { visibleLabels } = layoutRoute(items, 2);
    expect(visibleLabels.has(2)).toBe(true);
    expect(visibleLabels.has(1)).toBe(false);
    expect(visibleLabels.has(3)).toBe(true);
  });

  it("선택 마커와 겹치지 않는 경우끼리는 번호가 빠른 쪽을 남긴다", () => {
    const { visibleLabels } = layoutRoute([item(1, 0, 0), item(2, 10, 5), item(3, 500, 500)], 3);
    expect([...visibleLabels].sort()).toEqual([1, 3]);
  });

  it("겹침은 화면 좌표 기준이라 확대해서 멀어지면 다시 보인다", () => {
    const zoomedOut = layoutRoute([item(1, 0, 0), item(2, 8, 6)], null);
    const zoomedIn = layoutRoute([item(1, 0, 0), item(2, 64, 48)], null);
    expect(zoomedOut.visibleLabels.has(2)).toBe(false);
    expect(zoomedIn.visibleLabels.has(2)).toBe(true);
  });

  it("두 마커 사이 화면 거리가 짧은 구간의 칩은 숨긴다", () => {
    const near = MIN_CHIP_SEGMENT_PX - 1;
    const { visibleChips } = layoutRoute(
      [item(1, 0, 0), item(2, near, 0), item(3, near, 300)],
      null,
    );
    expect(visibleChips.has(1)).toBe(false);
    expect(visibleChips.has(2)).toBe(true);
    // 마지막 장소는 다음 구간이 없다
    expect(visibleChips.has(3)).toBe(false);
  });

  it("이름표 3개가 연달아 겹치면 선택 마커를 먼저 두고, 나머지는 번호 순으로 겹치지 않는 것만 보인다", () => {
    // 1·2·3 이 6px 간격으로 겹치고, 4 는 떨어져 있다. 2번 선택
    const items = [item(1, 0, 0), item(2, 6, 6), item(3, 12, 12), item(4, 400, 0)];
    expect([...layoutRoute(items, 2).visibleLabels].sort()).toEqual([2, 4]);
    // 선택 없음: 1번이 먼저 자리를 잡고 2·3 은 1번과 겹쳐 숨는다
    expect([...layoutRoute(items, null).visibleLabels].sort()).toEqual([1, 4]);
    // 1·3 은 서로 겹치지 않을 만큼 떨어져 있으면(가운데 2번만 둘 다와 겹침) 1·3 이 보인다
    const chain = [item(1, 0, 0), item(2, 0, 15), item(3, 0, 30)];
    expect([...layoutRoute(chain, null).visibleLabels].sort()).toEqual([1, 3]);
  });

  it.each([
    [99, false],
    [100, true],
    [101, true],
  ])("칩 기준 거리 경계: 두 마커 사이 %ipx → 칩 표시 %s", (distance, shown) => {
    expect(MIN_CHIP_SEGMENT_PX).toBe(100);
    const { visibleChips } = layoutRoute([item(1, 0, 0), item(2, distance, 0)], null);
    expect(visibleChips.has(1)).toBe(shown);
  });

  it("선택 마커는 커서 이름표가 조금 더 오른쪽에서 시작한다", () => {
    expect(labelOffset(true)).toBeGreaterThan(labelOffset(false));
  });
});
