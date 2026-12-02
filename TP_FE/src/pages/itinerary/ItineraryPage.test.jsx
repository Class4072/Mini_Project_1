import { readFileSync } from "node:fs";
import path from "node:path";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { getTrip } from "../../features/itinerary/tripApi";
import { MOCK_TRIP } from "../../features/itinerary/tripApi.mock";
import { TripNotFoundError } from "../../features/itinerary/tripErrors";
import { toTripView } from "../../features/itinerary/toTripView";
import { createMap, loadMapSdk } from "../../features/map/mapProvider";
import { REGION_GEO } from "../../features/map/regionGeo";
import ItineraryPage from "./ItineraryPage";

jest.mock("../../features/map/mapProvider");
jest.mock("../../features/itinerary/tripApi");

const clone = (value) => JSON.parse(JSON.stringify(value));
const handle = () => createMap.mock.results[0].value;
const lastRoute = () => handle().setRoute.mock.calls.at(-1)[0];

function renderPage(id = "1") {
  return render(
    <MemoryRouter initialEntries={[`/itinerary/${id}`]}>
      <Routes>
        <Route path="/" element={<h1>메인</h1>} />
        <Route path="/itinerary/:itineraryId" element={<ItineraryPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

async function renderReady(raw = MOCK_TRIP) {
  getTrip.mockResolvedValue(toTripView(raw));
  const utils = renderPage();
  await screen.findByRole("heading", { level: 1, name: toTripView(raw).title });
  await waitFor(() => expect(createMap).toHaveBeenCalled());
  // 지도 준비(ready) 뒤 동선을 그리거나(장소 있음) 지운다(장소 없음).
  await waitFor(() =>
    expect(
      handle().setRoute.mock.calls.length + handle().clearRoute.mock.calls.length,
    ).toBeGreaterThan(0),
  );
  return utils;
}

function setViewportWidth(width) {
  Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: width });
}

const tab = (name) => screen.getByRole("tab", { name });
const card = (name) => screen.getByRole("button", { name });
const popup = () => screen.queryByRole("region", { name: /장소 정보$/ });
const routeCard = () => screen.queryByRole("region", { name: "동선 설명" });

describe("ItineraryPage", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    loadMapSdk.mockResolvedValue();
    setViewportWidth(1440); // 디자인 기준 폭. 좁은 화면은 아래 "창 폭별" 에서 따로 검사
  });

  it("불러오는 동안 로딩 화면을 보여주고, 헤더에 제목·날짜·인원·이동수단·일차 탭을 그린다", async () => {
    getTrip.mockResolvedValue(toTripView(MOCK_TRIP));
    renderPage("1");
    expect(screen.getByRole("status")).toHaveTextContent("일정을 불러오는 중이에요");

    expect(await screen.findByRole("heading", { name: "제주 2박 3일" })).toBeInTheDocument();
    expect(getTrip).toHaveBeenCalledWith("1");
    expect(screen.getByText("10.10 – 10.12 · 2명 · 자동차")).toBeInTheDocument();
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual([
      "1일차 · 10.10",
      "2일차 · 10.11",
      "3일차 · 10.12",
    ]);
    expect(tab("1일차 · 10.10")).toHaveAttribute("aria-selected", "true");
    // 2단계 기능은 자리만
    ["공유", "저장", "여행 정보 편집"].forEach((name) =>
      expect(screen.getByRole("button", { name })).toBeDisabled(),
    );
  });

  it("지도에 1일차 동선을 그리고 범위를 맞춘다 (카카오 기본 줌 컨트롤 없이)", async () => {
    await renderReady();
    expect(createMap.mock.calls[0][1]).toMatchObject({ zoomControl: false });
    await waitFor(() => expect(handle().setRoute).toHaveBeenCalled());

    const route = lastRoute();
    expect(route.stops.map((s) => s.name)).toEqual([
      "용두암",
      "동문재래시장",
      "함덕해수욕장",
      "서우봉 카페거리",
    ]);
    expect(route.stops[0]).toEqual({
      step: 1,
      name: "용두암",
      lat: 33.5165,
      lng: 126.512,
      timeLabel: "10:00 – 10:40",
      nextMoveLabel: "8분",
    });
    expect(route.selectedStep).toBe(1);
    expect(route.expandableStep).toBeNull();
    expect(handle().fitRoute).toHaveBeenCalledTimes(1);
  });

  it("일차 탭을 바꾸면 지도 동선·동선 카드·타임라인이 그 일차로 바뀌고 선택은 첫 장소로", async () => {
    await renderReady();
    fireEvent.click(card("3번 함덕해수욕장"));

    fireEvent.click(tab("2일차 · 10.11"));
    expect(tab("2일차 · 10.11")).toHaveAttribute("aria-selected", "true");
    expect(lastRoute().stops.map((s) => s.name)).toEqual([
      "성산일출봉",
      "광치기해변",
      "섭지코지",
      "비자림",
      "월정리 해변",
    ]);
    expect(lastRoute().selectedStep).toBe(1);
    expect(handle().fitRoute).toHaveBeenCalledTimes(2);

    expect(within(routeCard()).getByRole("heading")).toHaveTextContent("2일차 · 10월 11일 (일)");
    expect(within(routeCard()).getByText("맑음 21°")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "2일차 타임라인" })).toBeInTheDocument();
    expect(card("1번 성산일출봉")).toHaveAttribute("aria-pressed", "true");
    expect(within(popup()).getByRole("heading", { name: "성산일출봉" })).toBeInTheDocument();
  });

  it("타임라인 카드를 누르면 지도 마커 선택과 팝업이 바뀐다 (선택만 바뀔 때는 범위를 다시 맞추지 않는다)", async () => {
    await renderReady(MOCK_TRIP);
    fireEvent.click(tab("2일차 · 10.11"));
    fireEvent.click(card("4번 비자림"));

    expect(card("4번 비자림")).toHaveAttribute("aria-pressed", "true");
    expect(card("1번 성산일출봉")).toHaveAttribute("aria-pressed", "false");
    expect(lastRoute().selectedStep).toBe(4);
    expect(handle().fitRoute).toHaveBeenCalledTimes(2);

    const place = within(popup());
    expect(place.getByRole("heading", { name: "비자림" })).toBeInTheDocument();
    expect(place.getByText("14:00 – 15:30 · 체류 1시간 30분 · 실외")).toBeInTheDocument();
    expect(
      place.getByText("햇빛이 강한 오후 시간이라 그늘진 숲길을 배치했어요."),
    ).toBeInTheDocument();
    expect(place.queryByRole("img")).not.toBeInTheDocument();
  });

  it("지도 마커를 누르면 타임라인 카드 선택과 팝업이 바뀐다", async () => {
    await renderReady();
    act(() => lastRoute().onMarkerClick(3));
    expect(card("3번 함덕해수욕장")).toHaveAttribute("aria-pressed", "true");
    expect(within(popup()).getByRole("heading", { name: "함덕해수욕장" })).toBeInTheDocument();
    expect(lastRoute().selectedStep).toBe(3);
  });

  it("이미지가 있으면 팝업에 보여준다", async () => {
    const raw = clone(MOCK_TRIP);
    raw.dailySchedules[0].places[0].imageUrl = "https://example.com/a.jpg";
    await renderReady(raw);
    expect(within(popup()).getByRole("img", { name: "용두암" })).toHaveAttribute(
      "src",
      "https://example.com/a.jpg",
    );
  });

  it("팝업을 접으면 닫히고 선택 마커 이름표가 펼치기 버튼이 된다. 펼치기를 누르면 다시 열린다", async () => {
    await renderReady();
    fireEvent.click(screen.getByRole("button", { name: "장소 정보 접기" }));
    expect(popup()).not.toBeInTheDocument();
    expect(lastRoute().expandableStep).toBe(1);

    act(() => lastRoute().onExpand(1));
    expect(popup()).toBeInTheDocument();
    expect(lastRoute().expandableStep).toBeNull();
  });

  it("동선 설명 카드를 접으면 한 줄 요약, 펼치면 다시 전체", async () => {
    await renderReady();
    expect(within(routeCard()).getByText(/^공항에서 가까운 용두암부터/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "동선 설명 접기" }));
    expect(routeCard()).not.toBeInTheDocument();
    expect(screen.getByText("1일차 · 흐림 19°")).toBeInTheDocument();
    expect(screen.getByText("4곳 · 52분 · 31.2km")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "동선 설명 펼치기" }));
    expect(routeCard()).toBeInTheDocument();
  });

  it("정보 모두 접기/펼치기는 동선 카드와 장소 팝업을 함께 접고 편다", async () => {
    await renderReady();
    fireEvent.click(screen.getByRole("button", { name: "정보 모두 접기" }));
    expect(routeCard()).not.toBeInTheDocument();
    expect(popup()).not.toBeInTheDocument();
    expect(lastRoute().expandableStep).toBe(1);

    fireEvent.click(screen.getByRole("button", { name: "정보 모두 펼치기" }));
    expect(routeCard()).toBeInTheDocument();
    expect(popup()).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "정보 모두 접기" })).toBeInTheDocument();
  });

  it("지도/스카이뷰 전환, 확대·축소 버튼은 mapProvider 를 부른다", async () => {
    await renderReady();
    await screen.findByRole("button", { name: "확대" });
    fireEvent.click(screen.getByRole("button", { name: "스카이뷰" }));
    expect(handle().setMapType).toHaveBeenLastCalledWith("skyview");
    expect(screen.getByRole("button", { name: "스카이뷰" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    fireEvent.click(screen.getByRole("button", { name: "확대" }));
    fireEvent.click(screen.getByRole("button", { name: "축소" }));
    expect(handle().zoomIn).toHaveBeenCalledTimes(1);
    expect(handle().zoomOut).toHaveBeenCalledTimes(1);
  });

  it("타임라인 카드에 시간·장소명·카테고리·체류·메모, 카드 사이에 이동 정보를 보여준다", async () => {
    await renderReady();
    const first = card("1번 용두암");
    expect(first).toHaveTextContent("10:00");
    expect(first).toHaveTextContent("관광지 · 40분");
    expect(card("2번 동문재래시장")).toHaveTextContent("메모 · 고기국수 줄 서는 곳");
    expect(screen.getByLabelText("다음 장소까지 이동 8분 2.3km")).toBeInTheDocument();
    expect(screen.getAllByLabelText(/^다음 장소까지 이동/)).toHaveLength(3);
  });

  it("BE 가정 필드가 없으면 그 영역만 숨긴다", async () => {
    const raw = clone(MOCK_TRIP);
    raw.dailySchedules.forEach((day) => {
      delete day.routeDescription;
      delete day.totalMoveMinutes;
      delete day.totalDistanceMeters;
      day.places.forEach((p) => {
        delete p.moveToNext;
        delete p.memo;
      });
    });
    await renderReady(raw);

    expect(within(routeCard()).queryByText("AI 동선 설명")).not.toBeInTheDocument();
    expect(within(routeCard()).getByText("장소")).toBeInTheDocument();
    expect(within(routeCard()).queryByText("이동 시간")).not.toBeInTheDocument();
    expect(within(routeCard()).queryByText("이동 거리")).not.toBeInTheDocument();
    expect(screen.queryAllByLabelText(/^다음 장소까지 이동/)).toHaveLength(0);
    expect(card("2번 동문재래시장")).not.toHaveTextContent("메모");
    expect(lastRoute().stops.every((s) => s.nextMoveLabel === null)).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "동선 설명 접기" }));
    expect(screen.getByText("4곳")).toBeInTheDocument();
  });

  it("장소가 0곳인 일차는 지도를 지역 중심으로 옮기고 타임라인에 '이 날은 일정이 없어요'", async () => {
    const raw = clone(MOCK_TRIP);
    raw.dailySchedules[2].places = [];
    await renderReady(raw);
    await waitFor(() => expect(handle().setRoute).toHaveBeenCalled());

    fireEvent.click(tab("3일차 · 10.12"));
    expect(screen.getByText("이 날은 일정이 없어요")).toBeInTheDocument();
    expect(handle().clearRoute).toHaveBeenCalled();
    expect(handle().setView).toHaveBeenLastCalledWith({
      center: REGION_GEO["39"].center,
      level: REGION_GEO["39"].level,
    });
    expect(popup()).not.toBeInTheDocument();
    expect(within(routeCard()).getByText("0곳")).toBeInTheDocument();

    // 다른 일차로 돌아가면 다시 동선
    fireEvent.click(tab("1일차 · 10.10"));
    expect(lastRoute().stops).toHaveLength(4);
  });

  it.each([
    ["FAILED", "일정을 만들지 못했어요"],
    ["GENERATING", "아직 일정을 만들고 있어요"],
  ])("trip status 가 %s 면 지도 대신 안내 화면과 처음으로 버튼", async (status, title) => {
    getTrip.mockResolvedValue(toTripView({ ...MOCK_TRIP, status, dailySchedules: [] }));
    renderPage();
    expect(await screen.findByRole("heading", { name: title })).toBeInTheDocument();
    expect(loadMapSdk).not.toHaveBeenCalled();
    expect(createMap).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "처음으로" }));
    expect(screen.getByRole("heading", { name: "메인" })).toBeInTheDocument();
  });

  it("없는 일정(404)이면 안내와 처음으로", async () => {
    getTrip.mockRejectedValue(new TripNotFoundError());
    renderPage("99");
    expect(
      await screen.findByRole("heading", { name: "일정을 찾을 수 없어요" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "처음으로" }));
    expect(screen.getByRole("heading", { name: "메인" })).toBeInTheDocument();
  });

  it("불러오기 오류면 다시 시도로 재요청한다", async () => {
    const consoleError = jest.spyOn(console, "error").mockImplementation(() => {});
    getTrip
      .mockRejectedValueOnce(new Error("Network Error"))
      .mockResolvedValueOnce(toTripView(MOCK_TRIP));
    renderPage();
    expect(
      await screen.findByRole("heading", { name: "일정을 불러오지 못했어요" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "다시 시도" }));
    expect(await screen.findByRole("heading", { name: "제주 2박 3일" })).toBeInTheDocument();
    expect(getTrip).toHaveBeenCalledTimes(2);
    consoleError.mockRestore();
  });

  it("지도 SDK 를 못 불러와도 헤더·타임라인은 그대로 쓴다", async () => {
    loadMapSdk.mockRejectedValue(new Error("load failed"));
    getTrip.mockResolvedValue(toTripView(MOCK_TRIP));
    renderPage();
    expect(
      await screen.findByText("지도를 불러오지 못했어요. 아래 타임라인에서 일정을 확인해 주세요."),
    ).toBeInTheDocument();
    fireEvent.click(card("2번 동문재래시장"));
    expect(within(popup()).getByRole("heading", { name: "동문재래시장" })).toBeInTheDocument();
  });

  describe("지도 여백(패널 실측)과 창 폭별 배치 (1024 / 1280 / 1440)", () => {
    const rect = (left, top, width, height) => ({
      left,
      top,
      width,
      height,
      right: left + width,
      bottom: top + height,
    });
    let spy;

    // 창 폭(window.innerWidth) × 900 화면. 패널 크기는 CSS 값과 같게 둔다.
    // 왼쪽 패널 폭 = 동선 카드(펼침 360 / 접힘 320) + 팝업(간격 16 + 292, 열려 있을 때)
    beforeEach(() => {
      spy = jest.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function () {
        const width = window.innerWidth;
        if (this.tagName === "MAIN") return rect(0, 0, width, 900);
        if (this.dataset?.mapPanel === "card") {
          return this.tagName === "SECTION" ? rect(16, 96, 360, 300) : rect(16, 96, 320, 48);
        }
        switch (this.dataset?.mapInset) {
          case "top":
            return this.tagName === "HEADER"
              ? rect(16, 16, width - 32, 64)
              : rect(width - 190, 96, 174, 96); // 지도 종류·모두 접기
          case "right":
            return rect(width - 60, 548, 44, 88); // 확대·축소
          case "bottom":
            return rect(0, 652, width, 248);
          case "left": {
            const card = this.querySelector('[aria-label="동선 설명"]') ? 360 : 320;
            const popup = this.querySelector('[aria-label$="장소 정보"]') ? 308 : 0;
            return rect(16, 96, card + popup, 420);
          }
          default:
            return rect(0, 0, 0, 0);
        }
      });
    });
    afterEach(() => spy.mockRestore());

    const TOP = 192 + 24; // 오른쪽 위 컨트롤 아래
    const RIGHT = 60 + 24; // 확대·축소
    const BOTTOM = 248 + 24; // 타임라인

    async function renderAt(width) {
      setViewportWidth(width);
      await renderReady();
      await waitFor(() => expect(handle().fitRoute).toHaveBeenCalled());
    }

    it("1440px: 팝업을 펼친 채 시작하고, 카드+팝업 옆으로 범위를 맞춘다. 헤더 버튼은 글자까지", async () => {
      await renderAt(1440);
      expect(popup()).toBeInTheDocument();
      expect(lastRoute().expandableStep).toBeNull();
      expect(handle().fitRoute).toHaveBeenLastCalledWith({
        top: TOP,
        right: RIGHT,
        bottom: BOTTOM,
        left: 684 + 24,
      });
      expect(screen.getByRole("button", { name: "여행 정보 편집" })).toHaveTextContent(
        "여행 정보 편집",
      );
      expect(screen.getByRole("button", { name: "공유" })).toHaveTextContent("공유");
    });

    it("1280px: 팝업은 접힌 상태(마커 옆 펼치기 버튼)로 시작하고, 카드 옆으로 범위를 맞춘다", async () => {
      await renderAt(1280);
      expect(popup()).not.toBeInTheDocument();
      expect(lastRoute().expandableStep).toBe(1);
      expect(handle().fitRoute).toHaveBeenLastCalledWith({
        top: TOP,
        right: RIGHT,
        bottom: BOTTOM,
        left: 376 + 24,
      });
      expect(screen.getByRole("button", { name: "공유" })).toHaveTextContent("공유");
    });

    it("1024px: 팝업 접힘으로 시작, 헤더의 편집·공유는 아이콘만, 저장은 그대로", async () => {
      await renderAt(1024);
      expect(popup()).not.toBeInTheDocument();
      expect(handle().fitRoute).toHaveBeenLastCalledWith(
        expect.objectContaining({ left: 376 + 24 }),
      );
      const edit = screen.getByRole("button", { name: "여행 정보 편집" });
      const share = screen.getByRole("button", { name: "공유" });
      expect(edit).toHaveTextContent("");
      expect(share).toHaveTextContent("");
      expect(screen.getByRole("button", { name: "저장" })).toHaveTextContent("저장");
      // 날짜·인원 줄은 잘려도 전체 문구를 title 로 볼 수 있다
      expect(screen.getByText("10.10 – 10.12 · 2명 · 자동차")).toHaveAttribute(
        "title",
        "10.10 – 10.12 · 2명 · 자동차",
      );
    });

    it("1024px 에서 팝업까지 펼치면 동선 카드 아래 공간 기준으로 선택 마커를 확인한다", async () => {
      await renderAt(1024);
      fireEvent.click(card("2번 동문재래시장"));
      expect(popup()).toBeInTheDocument();
      expect(handle().panIntoView).toHaveBeenLastCalledWith(2, {
        top: 396 + 24, // 동선 카드 아래
        right: RIGHT,
        bottom: BOTTOM,
        left: 24,
      });
    });

    it("창 크기가 바뀌면 지도 크기·범위를 다시 맞추고, 좁아지면 팝업·헤더도 바뀐다", async () => {
      await renderAt(1440);
      expect(popup()).toBeInTheDocument();
      const fits = handle().fitRoute.mock.calls.length;

      act(() => {
        setViewportWidth(1024);
        window.dispatchEvent(new Event("resize"));
      });
      await waitFor(() => expect(handle().fitRoute.mock.calls.length).toBe(fits + 1));
      expect(handle().relayout).toHaveBeenCalled();
      expect(popup()).not.toBeInTheDocument();
      expect(handle().fitRoute).toHaveBeenLastCalledWith(
        expect.objectContaining({ left: 376 + 24 }),
      );
      expect(screen.getByRole("button", { name: "공유" })).toHaveTextContent("");

      act(() => {
        setViewportWidth(1440);
        window.dispatchEvent(new Event("resize"));
      });
      await waitFor(() => expect(popup()).toBeInTheDocument());
    });

    it("사용자가 직접 연 팝업은 창이 좁아져도 그대로 두고, 여백만 다시 계산한다", async () => {
      await renderAt(1440);
      fireEvent.click(card("3번 함덕해수욕장"));
      act(() => {
        setViewportWidth(1024);
        window.dispatchEvent(new Event("resize"));
      });
      await waitFor(() =>
        expect(handle().fitRoute).toHaveBeenLastCalledWith(expect.objectContaining({ left: 24 })),
      );
      expect(popup()).toBeInTheDocument();
    });

    it("카드·마커를 선택하면 그 마커가 가려지지 않게 panIntoView 를 부른다", async () => {
      await renderAt(1440);
      fireEvent.click(tab("3일차 · 10.12"));
      expect(handle().panIntoView).toHaveBeenLastCalledWith(
        1,
        expect.objectContaining({ left: 708 }),
      );
      fireEvent.click(card("2번 오설록 티뮤지엄"));
      expect(handle().panIntoView).toHaveBeenLastCalledWith(2, expect.any(Object));
      act(() => lastRoute().onMarkerClick(3));
      expect(handle().panIntoView).toHaveBeenLastCalledWith(3, expect.any(Object));
    });

    it("패널을 접으면 여백이 줄어든 값으로, 다시 펼치면 늘어난 값으로 다시 확인한다", async () => {
      await renderAt(1440);
      fireEvent.click(screen.getByRole("button", { name: "정보 모두 접기" }));
      expect(handle().panIntoView).toHaveBeenLastCalledWith(
        1,
        expect.objectContaining({ left: 360 }),
      );
      fireEvent.click(screen.getByRole("button", { name: "정보 모두 펼치기" }));
      expect(handle().panIntoView).toHaveBeenLastCalledWith(
        1,
        expect.objectContaining({ left: 708 }),
      );
    });
  });

  it("일차 탭을 포함한 화면의 모든 버튼은 마우스로 눌러도 포커스를 옮기지 않는다", async () => {
    await renderReady();
    await screen.findByRole("button", { name: "확대" });
    // 비활성 버튼(공유·저장·편집)은 포커스를 받지 않으므로 제외
    const buttons = [...screen.getAllByRole("tab"), ...screen.getAllByRole("button")].filter(
      (button) => !button.disabled,
    );
    expect(buttons.length).toBeGreaterThan(12);
    buttons.forEach((button) => {
      expect([
        button.textContent || button.getAttribute("aria-label"),
        fireEvent.mouseDown(button),
      ]).toEqual([button.textContent || button.getAttribute("aria-label"), false]);
    });

    // 탭은 마우스로 눌러도 전환되고, 키보드 포커스는 받는다
    fireEvent.click(tab("2일차 · 10.11"));
    expect(tab("2일차 · 10.11")).toHaveAttribute("aria-selected", "true");
    act(() => tab("3일차 · 10.12").focus());
    expect(tab("3일차 · 10.12")).toHaveFocus();
  });

  describe("타임라인 카드 포커스 테두리", () => {
    it("마우스로 누르면 포커스를 옮기지 않아 테두리가 생기지 않는다 (선택은 된다)", async () => {
      await renderReady();
      const target = card("2번 동문재래시장");
      const notPrevented = fireEvent.mouseDown(target);
      expect(notPrevented).toBe(false);
      fireEvent.click(target);
      expect(target).toHaveAttribute("aria-pressed", "true");
    });

    it("키보드 포커스는 그대로 받는다", async () => {
      await renderReady();
      const target = card("2번 동문재래시장");
      act(() => target.focus());
      expect(target).toHaveFocus();
      fireEvent.keyDown(target, { key: "Enter" });
    });

    it("CSS: :focus 는 테두리 없음, :focus-visible 일 때만 디자인 토큰 색 테두리", () => {
      // eslint-disable-next-line no-undef -- Jest(CommonJS) 에서 제공
      const css = readFileSync(path.join(__dirname, "components", "Timeline.module.css"), "utf8");
      expect(css).toMatch(/\.card:focus \{\s*outline: none;\s*\}/);
      expect(css).toMatch(/\.card:focus-visible \{\s*outline: 2px solid var\(--color-secondary\);/);
    });
  });

  it("사라질 때 지도를 destroy 한다", async () => {
    const { unmount } = await renderReady();
    unmount();
    expect(handle().destroy).toHaveBeenCalledTimes(1);
  });
});
