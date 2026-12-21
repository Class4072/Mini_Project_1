import { readFileSync } from "node:fs";
import path from "node:path";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { getTrip } from "../../features/itinerary/tripApi";
import { REAL_TRIP_RESPONSE } from "../../features/itinerary/__fixtures__/tripDetail.real";
import { MOCK_TRIP } from "../../features/itinerary/tripApi.mock";
import {
  WEATHER_TRIP,
  WEATHER_TRIP_NOW,
} from "../../features/itinerary/__fixtures__/tripDetail.weather";
import { TripForbiddenError, TripNotFoundError } from "../../features/itinerary/tripErrors";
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
    expect(route.readOnly).toBe(false); // 편집 화면 마커는 누를 수 있다
    expect(route.stops.map((s) => s.name)).toEqual([
      "용두암",
      "동문재래시장",
      "함덕해수욕장",
      "서우봉 카페거리",
    ]);
    expect(route.stops[0]).toEqual({
      uid: "101-1001",
      step: 1,
      name: "용두암",
      lat: 33.5165,
      lng: 126.512,
      timeLabel: "10:00 – 10:40",
      nextMoveLabel: "8분",
      nextMoveBacktrack: false,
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
    expect(within(routeCard()).getByText("맑음 최고 21°")).toBeInTheDocument();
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
    expect(screen.getByText("1일차 · 흐림 최고 19° · 강수 30%")).toBeInTheDocument();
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

  it("일정 보강 필드(이동 정보·합계·AI 설명·메모)가 없으면 그 영역만 숨긴다", async () => {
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

  it("권한이 없는 일정(403)이면 안내와 일정 만들기 버튼만 (다시 시도 없음)", async () => {
    getTrip.mockRejectedValue(new TripForbiddenError());
    renderPage("7");
    expect(
      await screen.findByRole("heading", { name: "이 일정을 볼 권한이 없어요" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("다른 브라우저나 기기에서 만든 일정은 열 수 없어요."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "다시 시도" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "TP에서 나도 일정 만들기" }));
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
    const message = await screen.findByText(
      "지도를 불러오지 못했어요. 아래 타임라인에서 일정을 확인해 주세요.",
    );
    expect(message).not.toHaveClass("messageCenter"); // 타임라인 패널을 피한 기존 위치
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

    it("카드·마커를 선택하면 그 마커가 가려지지 않게 panIntoView (일차 전환만으로는 부르지 않음)", async () => {
      await renderAt(1440);
      fireEvent.click(tab("3일차 · 10.12"));
      expect(handle().panIntoView).not.toHaveBeenCalled();

      fireEvent.click(card("2번 오설록 티뮤지엄"));
      expect(handle().panIntoView).toHaveBeenLastCalledWith(
        2,
        expect.objectContaining({ left: 708 }),
      );
      act(() => lastRoute().onMarkerClick(3));
      expect(handle().panIntoView).toHaveBeenLastCalledWith(3, expect.any(Object));
    });

    it("패널을 접고 펼치는 것만으로는 지도를 옮기지 않고, 다음 선택 때 그때의 패널 크기로 계산한다", async () => {
      await renderAt(1440);
      fireEvent.click(screen.getByRole("button", { name: "정보 모두 접기" }));
      fireEvent.click(screen.getByRole("button", { name: "정보 모두 펼치기" }));
      fireEvent.click(screen.getByRole("button", { name: "동선 설명 접기" }));
      expect(handle().panIntoView).not.toHaveBeenCalled();

      // 동선 카드 접힘(320) + 팝업(308) 상태에서 고르면 그 크기로
      fireEvent.click(card("3번 함덕해수욕장"));
      expect(handle().panIntoView).toHaveBeenLastCalledWith(
        3,
        expect.objectContaining({ left: 16 + 320 + 308 + 24 }),
      );
    });
  });

  describe("드래그·자동 이동 (지도 드래그 불가 회귀)", () => {
    const counts = () => ({
      setRoute: handle().setRoute.mock.calls.length,
      fitRoute: handle().fitRoute.mock.calls.length,
      setView: handle().setView.mock.calls.length,
      relayout: handle().relayout.mock.calls.length,
      panIntoView: handle().panIntoView.mock.calls.length,
    });
    const canvas = () => createMap.mock.calls[0][0];

    it("같은 일차에서 리렌더만으로는 setRoute·fitRoute 를 다시 부르지 않는다", async () => {
      await renderReady();
      const before = counts();
      // 지도 종류 전환·동선 카드 접기/펼치기·리렌더를 일으키는 조작
      fireEvent.click(screen.getByRole("button", { name: "스카이뷰" }));
      fireEvent.click(screen.getByRole("button", { name: "동선 설명 접기" }));
      fireEvent.click(screen.getByRole("button", { name: "동선 설명 펼치기" }));
      fireEvent.click(screen.getByRole("button", { name: "지도" }));
      expect(counts()).toEqual(before);
    });

    it("사용자가 지도를 움직인 뒤(드래그·휠)에는 창 크기가 바뀌어도 범위를 다시 맞추지 않고, 카드를 고르면 panIntoView 는 동작한다", async () => {
      await renderReady();
      const before = counts();
      handle().hasUserMoved.mockReturnValue(true); // dragstart 이후
      act(() => {
        Object.defineProperty(window, "innerHeight", { configurable: true, value: 700 });
        window.dispatchEvent(new Event("resize"));
      });
      await waitFor(() => expect(handle().relayout.mock.calls.length).toBe(before.relayout + 1));
      expect(counts()).toMatchObject({ fitRoute: before.fitRoute, setView: before.setView });

      fireEvent.click(card("3번 함덕해수욕장"));
      expect(handle().panIntoView).toHaveBeenLastCalledWith(3, expect.any(Object));
      Object.defineProperty(window, "innerHeight", { configurable: true, value: 768 });
    });

    it("창 크기가 그대로면 resize 이벤트가 와도 relayout·fitRoute 를 반복하지 않고, 실제로 바뀌면 한 번만", async () => {
      await renderReady();
      const before = counts();
      for (let i = 0; i < 5; i += 1) {
        act(() => window.dispatchEvent(new Event("resize")));
        await act(() => new Promise((resolve) => requestAnimationFrame(resolve)));
      }
      expect(counts()).toEqual(before);

      act(() => {
        setViewportWidth(1300);
        window.dispatchEvent(new Event("resize"));
      });
      await waitFor(() => expect(handle().relayout.mock.calls.length).toBe(before.relayout + 1));
      expect(handle().fitRoute.mock.calls.length).toBe(before.fitRoute + 1);
    });

    it("지도 영역의 mousedown·wheel 은 preventDefault 되지 않는다", async () => {
      await renderReady();
      expect(fireEvent.mouseDown(canvas())).toBe(true);
      expect(fireEvent.wheel(canvas(), { deltaY: -100 })).toBe(true);
    });

    it("지도 위 패널·컨트롤을 감싸는 상자는 pointer-events: none, 실제 패널·버튼만 auto", () => {
      // eslint-disable-next-line no-undef -- Jest(CommonJS) 에서 제공
      const css = (file) => readFileSync(path.join(__dirname, file), "utf8");
      const page = css("ItineraryPage.module.css");
      const controls = css("components/MapControls.module.css");
      expect(page).toMatch(/\.leftPanels \{[^}]*pointer-events: none;/);
      expect(page).toMatch(/\.leftPanels > \* \{\s*pointer-events: auto;/);
      expect(controls).toMatch(/\.controls \{[^}]*pointer-events: none;/);
      expect(controls).toMatch(/\.controls > \* \{\s*pointer-events: auto;/);
    });
  });

  describe("일차 탭 키보드", () => {
    it("←/→ 로 이전·다음 일차(끝에서는 반대쪽), Home/End 로 처음·마지막. 선택과 포커스가 함께 움직인다", async () => {
      await renderReady();
      const tablist = screen.getByRole("tablist", { name: "일차" });
      expect(screen.getAllByRole("tab").map((t) => t.tabIndex)).toEqual([0, -1, -1]);

      act(() => tab("1일차 · 10.10").focus());
      fireEvent.keyDown(tablist, { key: "ArrowRight" });
      expect(tab("2일차 · 10.11")).toHaveAttribute("aria-selected", "true");
      expect(tab("2일차 · 10.11")).toHaveFocus();
      expect(screen.getAllByRole("tab").map((t) => t.tabIndex)).toEqual([-1, 0, -1]);
      expect(lastRoute().stops[0].name).toBe("성산일출봉");

      fireEvent.keyDown(tablist, { key: "End" });
      expect(tab("3일차 · 10.12")).toHaveFocus();
      fireEvent.keyDown(tablist, { key: "ArrowRight" });
      expect(tab("1일차 · 10.10")).toHaveAttribute("aria-selected", "true");
      fireEvent.keyDown(tablist, { key: "ArrowLeft" });
      expect(tab("3일차 · 10.12")).toHaveFocus();
      fireEvent.keyDown(tablist, { key: "Home" });
      expect(tab("1일차 · 10.10")).toHaveFocus();
    });
  });

  it("긴 장소 이름은 카드·팝업에서 말줄임되고 전체 이름을 title 로 볼 수 있다", async () => {
    const longName = "제주특별자치도 제주시 아주아주 긴 이름의 전통시장과 먹자골목";
    const raw = clone(MOCK_TRIP);
    raw.dailySchedules[0].places[0].placeName = longName;
    await renderReady(raw);
    const titled = screen.getAllByTitle(longName);
    expect(titled.map((el) => el.tagName)).toEqual(expect.arrayContaining(["SPAN", "H2"]));
    // eslint-disable-next-line no-undef -- Jest(CommonJS) 에서 제공
    const css = (file) => readFileSync(path.join(__dirname, "components", file), "utf8");
    [css("Timeline.module.css"), css("PlacePopup.module.css")].forEach((text) =>
      expect(text).toMatch(/\.name \{[^}]*text-overflow: ellipsis;/),
    );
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
      expect(css).toMatch(/\.select:focus,\s*\.handle:focus \{\s*outline: none;\s*\}/);
      expect(css).toMatch(
        /\.select:focus-visible,\s*\.handle:focus-visible \{\s*outline: 2px solid var\(--color-secondary\);/,
      );
    });
  });

  describe("선택 마커 보이게 하기 (사용자 선택마다)", () => {
    const rect = (left, top, width, height) => ({
      left,
      top,
      width,
      height,
      right: left + width,
      bottom: top + height,
    });
    let spy;
    // 1440×900, 왼쪽 패널 폭 = 동선 카드(360/320) + 팝업(308, 열려 있을 때)
    beforeEach(() => {
      spy = jest.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function () {
        if (this.tagName === "MAIN") return rect(0, 0, 1440, 900);
        if (this.dataset?.mapInset === "left") {
          const card = this.querySelector('[aria-label="동선 설명"]') ? 360 : 320;
          const popup = this.querySelector('[aria-label$="장소 정보"]') ? 308 : 0;
          return rect(16, 96, card + popup, 420);
        }
        return rect(0, 0, 0, 0);
      });
    });
    afterEach(() => spy.mockRestore());

    it("마지막 카드를 골라도 같은 규칙으로 panIntoView", async () => {
      await renderReady();
      fireEvent.click(card("4번 서우봉 카페거리"));
      expect(handle().panIntoView).toHaveBeenLastCalledWith(
        4,
        expect.objectContaining({ left: 708 }),
      );
    });

    it("일차를 바꾼 직후에 카드를 고르면 그 일차의 장소로 panIntoView", async () => {
      await renderReady();
      fireEvent.click(tab("2일차 · 10.11"));
      fireEvent.click(card("5번 월정리 해변"));
      expect(handle().panIntoView).toHaveBeenLastCalledWith(5, expect.any(Object));
      expect(lastRoute().stops).toHaveLength(5);
    });

    it("펼치기 버튼으로 팝업을 다시 열면 팝업이 열린 여백으로 panIntoView (같은 장소라도)", async () => {
      await renderReady();
      fireEvent.click(screen.getByRole("button", { name: "장소 정보 접기" }));
      expect(handle().panIntoView).not.toHaveBeenCalled();
      act(() => lastRoute().onExpand(1));
      expect(popup()).toBeInTheDocument();
      expect(handle().panIntoView).toHaveBeenLastCalledWith(
        1,
        expect.objectContaining({ left: 708 }),
      );
      act(() => lastRoute().onMarkerClick(1)); // 같은 마커를 다시 눌러도 새 요청
      expect(handle().panIntoView).toHaveBeenCalledTimes(2);
    });
  });

  describe("접근성", () => {
    it("접기/펼치기 버튼의 aria-expanded 가 실제 상태와 같다", async () => {
      await renderReady();
      expect(screen.getByRole("button", { name: "동선 설명 접기" })).toHaveAttribute(
        "aria-expanded",
        "true",
      );
      expect(screen.getByRole("button", { name: "장소 정보 접기" })).toHaveAttribute(
        "aria-expanded",
        "true",
      );
      fireEvent.click(screen.getByRole("button", { name: "동선 설명 접기" }));
      expect(screen.getByRole("button", { name: "동선 설명 펼치기" })).toHaveAttribute(
        "aria-expanded",
        "false",
      );
      expect(routeCard()).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "장소 정보 접기" }));
      expect(popup()).not.toBeInTheDocument();
      // 팝업이 닫히면 지도 펼치기 버튼(aria-expanded=false 는 mapProvider 테스트에서 검사)으로 넘긴다
      expect(lastRoute().expandableStep).toBe(1);
    });

    it("타임라인 카드는 키보드로 고를 수 있는 버튼이고, 키보드로 누르면 포커스가 남는다", async () => {
      await renderReady();
      const target = card("3번 함덕해수욕장");
      expect(target.tagName).toBe("BUTTON");
      expect(target).toHaveAttribute("type", "button");
      act(() => target.focus());
      // Enter·Space 는 브라우저가 click(detail 0)으로 바꿔 보낸다 (jsdom 은 키→클릭 변환을 하지 않아 click 으로 검사)
      fireEvent.click(target, { detail: 0 });
      expect(target).toHaveAttribute("aria-pressed", "true");
      expect(target).toHaveFocus();
    });
  });

  describe("데이터 경계", () => {
    it("일차가 1개(당일치기)면 탭 하나를 선택 상태로 보여준다", async () => {
      const raw = clone(MOCK_TRIP);
      raw.endDate = raw.startDate;
      raw.dailySchedules = raw.dailySchedules.slice(0, 1);
      await renderReady(raw);
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("제주 당일치기");
      expect(screen.getAllByRole("tab")).toHaveLength(1);
      expect(tab("1일차 · 10.10")).toHaveAttribute("aria-selected", "true");
      fireEvent.keyDown(screen.getByRole("tablist"), { key: "ArrowRight" });
      expect(tab("1일차 · 10.10")).toHaveAttribute("aria-selected", "true");
    });

    it("reason·imageUrl·stayTimeMinutes·startTime·endTime 이 null 인 장소도 있는 값만 보여준다", async () => {
      const raw = clone(MOCK_TRIP);
      Object.assign(raw.dailySchedules[0].places[0], {
        reason: null,
        imageUrl: null,
        stayTimeMinutes: null,
        startTime: null,
        endTime: null,
      });
      await renderReady(raw);
      const place = within(popup());
      expect(place.getByRole("heading", { name: "용두암" })).toBeInTheDocument();
      expect(place.getByText("실외")).toBeInTheDocument();
      expect(place.queryByText("AI 추천 이유")).not.toBeInTheDocument();
      expect(place.queryByRole("img")).not.toBeInTheDocument();
      expect(card("1번 용두암")).toHaveTextContent(/^1용두암관광지$/);
      expect(lastRoute().stops[0].timeLabel).toBeNull();
    });

    it("실제 응답 형태(일정 보강 필드 없음) 픽스처로 화면 전체를 그린다", async () => {
      await renderReady(REAL_TRIP_RESPONSE.data);
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
        "제주 맞춤 여행 3일 코스",
      );
      expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual([
        "1일차 · 12.06",
        "2일차 · 12.07",
      ]);
      // 동선 카드: 장소 수만. 날씨는 AI 상태뿐(기온·강수 없음)이라 예보 전 → 보이지 않음 (결정 0033).
      // AI 설명·이동 시간·거리 없음
      const summary = within(routeCard());
      expect(summary.queryByText(/맑음|흐림|예보 전/)).not.toBeInTheDocument();
      expect(summary.getByText("3곳")).toBeInTheDocument();
      expect(summary.queryByText("AI 동선 설명")).not.toBeInTheDocument();
      expect(summary.queryByText("이동 시간")).not.toBeInTheDocument();
      // 팝업: 시간·체류·실내외, 추천 이유, 이미지
      const place = within(popup());
      expect(place.getByRole("heading", { name: "이상한나라의 앨리스" })).toBeInTheDocument();
      expect(place.getByText("10:00 – 11:30 · 체류 1시간 30분 · 실외")).toBeInTheDocument();
      expect(place.getByRole("img", { name: "이상한나라의 앨리스" })).toBeInTheDocument();
      // 타임라인: 카드 3장, 이동 정보 없음
      expect(screen.getAllByRole("button", { name: /^\d번 / })).toHaveLength(3);
      expect(screen.queryAllByLabelText(/^다음 장소까지 이동/)).toHaveLength(0);
      // 지도: 응답 좌표로 3곳, 칩 없음
      expect(lastRoute().stops.map((s) => s.name)).toEqual([
        "이상한나라의 앨리스",
        "진미명가",
        "나비정원",
      ]);
      expect(lastRoute().stops.every((s) => s.nextMoveLabel === null)).toBe(true);
    });
  });

  it("사라질 때 지도를 destroy 한다", async () => {
    const { unmount } = await renderReady();
    unmount();
    expect(handle().destroy).toHaveBeenCalledTimes(1);
  });

  describe("날씨 (결정 0033)", () => {
    async function renderWeather(raw = WEATHER_TRIP) {
      const view = toTripView(raw, { now: WEATHER_TRIP_NOW });
      getTrip.mockResolvedValue(view);
      renderPage();
      await screen.findByRole("heading", { level: 1, name: view.title });
      await waitFor(() => expect(createMap).toHaveBeenCalled());
    }

    it("예보가 붙은 일차가 있으면 타임라인 제목 줄에 여행 날씨 요약을 보인다", async () => {
      await renderWeather();
      expect(screen.getByText(WEATHER_TRIP.weatherSummary)).toBeInTheDocument();
    });

    it("예보가 붙은 일차가 없으면 여행 날씨 요약을 숨긴다", async () => {
      const raw = clone(WEATHER_TRIP);
      raw.dailySchedules.forEach((d) => {
        d.temperature = null;
        d.precipitationProbability = null;
      });
      await renderWeather(raw);
      expect(screen.queryByText(WEATHER_TRIP.weatherSummary)).not.toBeInTheDocument();
    });

    it("동선 설명 카드는 예보 일차에 타임라인 칩과 같은 날씨를 보인다", async () => {
      await renderWeather();
      const head = within(routeCard()).getByRole("heading").parentElement;
      expect(head).toHaveTextContent("흐림 최고 19° · 강수 40%");
    });

    it("예보 전·날씨 없는 일차의 동선 설명 카드는 날씨 없이 N일차만 보인다", async () => {
      await renderWeather();
      for (const [name, heading] of [
        ["4일차 · 12.18", "4일차 · 12월 18일 (금)"],
        ["5일차 · 12.19", "5일차 · 12월 19일 (토)"],
      ]) {
        fireEvent.click(tab(name));
        const head = within(routeCard()).getByRole("heading").parentElement;
        expect(within(routeCard()).getByRole("heading")).toHaveTextContent(heading);
        expect(head).not.toHaveTextContent(/맑음|예보 전|최고/);
      }
    });

    it("접힌 동선 설명 카드 제목도 같은 규칙을 따른다", async () => {
      await renderWeather();
      fireEvent.click(screen.getByRole("button", { name: "동선 설명 접기" }));
      expect(screen.getByText("1일차 · 흐림 최고 19° · 강수 40%")).toBeInTheDocument();
      fireEvent.click(tab("4일차 · 12.18"));
      expect(screen.getByText("4일차")).toBeInTheDocument();
    });
  });
});
