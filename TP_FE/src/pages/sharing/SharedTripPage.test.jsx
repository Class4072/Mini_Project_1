import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { MOCK_TRIP } from "../../features/itinerary/tripApi.mock";
import { toTripView } from "../../features/itinerary/toTripView";
import { createMap, loadMapSdk } from "../../features/map/mapProvider";
import { getSharedTrip } from "../../features/sharing/shareApi";
import { ShareExpiredError, ShareNotFoundError } from "../../features/sharing/shareErrors";
import SharedTripPage, { CREATE_MY_TRIP_LABEL, MAP_ERROR_MESSAGE } from "./SharedTripPage";

jest.mock("../../features/map/mapProvider");
jest.mock("../../features/sharing/shareApi");

const TOKEN = "6HgJ-8elYBirwWLzChWY9cxy8w5_fALs1jYpXX9iLGA";
const clone = (value) => JSON.parse(JSON.stringify(value));
const handle = () => createMap.mock.results[0].value;

function renderPage(token = TOKEN) {
  return render(
    <MemoryRouter initialEntries={[`/s/${token}`]}>
      <Routes>
        <Route path="/" element={<h1>메인</h1>} />
        <Route path="/s/:token" element={<SharedTripPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

async function renderReady(raw = MOCK_TRIP) {
  getSharedTrip.mockResolvedValue(raw);
  const utils = renderPage();
  const title = toTripView(raw).title;
  await screen.findByRole("heading", { level: 1, name: title });
  await waitFor(() => expect(handle().setRoute).toHaveBeenCalled());
  return { ...utils, title };
}

describe("SharedTripPage", () => {
  let consoleError;
  beforeEach(() => {
    jest.clearAllMocks();
    document.title = "TP";
    consoleError = jest.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => consoleError.mockRestore());

  it("불러오는 동안 로딩 화면", async () => {
    getSharedTrip.mockReturnValue(new Promise(() => {}));
    renderPage();
    expect(screen.getByRole("status")).toHaveTextContent("공유된 일정을 불러오는 중이에요");
    expect(screen.getByRole("main")).toHaveClass("fluid");
    expect(getSharedTrip).toHaveBeenCalledWith(TOKEN);
  });

  it("ok: 제목·기간·지역, 나도 일정 만들기 버튼, 일차별 목록과 지도 동선", async () => {
    const { title } = await renderReady();
    const view = toTripView(MOCK_TRIP);
    expect(document.title).toBe(`${title} | TP`);
    if (view.dateRangeLabel)
      expect(screen.getByText(new RegExp(view.dateRangeLabel))).toBeInTheDocument();
    expect(screen.getByRole("button", { name: CREATE_MY_TRIP_LABEL })).toBeInTheDocument();

    const list = screen.getByRole("region", { name: "일정" });
    for (const day of view.days) {
      const section = within(list).getByRole("region", {
        name: new RegExp(`^${day.dayNumber}일차`),
      });
      for (const place of day.places) {
        expect(within(section).getByText(place.placeName)).toBeInTheDocument();
      }
    }

    // 첫 일차 동선을 그리고, 선택·펼치기 없이(읽기 전용) 번호는 1부터
    const route = handle().setRoute.mock.calls.at(-1)[0];
    expect(route.stops.map((s) => s.name)).toEqual(view.days[0].places.map((p) => p.placeName));
    expect(route.stops.map((s) => s.step)).toEqual(view.days[0].places.map((_, i) => i + 1));
    expect(route.selectedStep).toBeNull();
    expect(route.expandableStep).toBeNull();
    expect(route.readOnly).toBe(true);
  });

  it("지도를 못 불러오면 공유 화면 배치에 맞는 문구를 보이고 목록은 그대로 쓴다", async () => {
    loadMapSdk.mockRejectedValueOnce(new Error("load failed"));
    getSharedTrip.mockResolvedValue(MOCK_TRIP);
    renderPage();
    const message = await screen.findByText(MAP_ERROR_MESSAGE);
    expect(message).toHaveClass("message", "messageCenter"); // 지도 위 패널이 없어 한가운데
    expect(screen.queryByText(/아래 타임라인/)).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "일정" })).toBeInTheDocument();
  });

  it("일차를 바꾸면 그 일차 동선을 지도에 그린다", async () => {
    await renderReady();
    const view = toTripView(MOCK_TRIP);
    const chips = screen.getByRole("group", { name: "지도에 표시할 일차" });
    fireEvent.click(within(chips).getByRole("button", { name: "2일차" }));
    await waitFor(() =>
      expect(
        handle()
          .setRoute.mock.calls.at(-1)[0]
          .stops.map((s) => s.name),
      ).toEqual(view.days[1].places.map((p) => p.placeName)),
    );
    expect(within(chips).getByRole("button", { name: "2일차" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("tripId·scheduleId·placeId 를 화면에 그리지 않는다", async () => {
    const raw = clone(MOCK_TRIP);
    raw.tripId = 987654;
    raw.dailySchedules.forEach((day, i) => {
      day.scheduleId = 876540 + i;
      day.places.forEach((place, j) => {
        place.placeId = 765400 + i * 10 + j;
      });
    });
    const { container } = await renderReady(raw);
    const text = container.textContent;
    expect(text).not.toContain("987654");
    expect(text).not.toMatch(/87654\d/);
    expect(text).not.toMatch(/7654\d\d/);
  });

  it("notFound: 안내와 / 로 가는 버튼", async () => {
    getSharedTrip.mockRejectedValue(new ShareNotFoundError());
    renderPage("nope");
    expect(
      await screen.findByRole("heading", { name: "공유 링크를 찾을 수 없어요" }),
    ).toBeInTheDocument();
    // 좁은 화면(390px)에서 넘치지 않게 최소 너비 없는 상태 화면을 쓴다
    expect(screen.getByRole("main")).toHaveClass("fluid");
    fireEvent.click(screen.getByRole("button", { name: CREATE_MY_TRIP_LABEL }));
    expect(await screen.findByRole("heading", { name: "메인" })).toBeInTheDocument();
  });

  it("expired: 안내와 / 로 가는 버튼", async () => {
    getSharedTrip.mockRejectedValue(new ShareExpiredError());
    renderPage();
    expect(
      await screen.findByRole("heading", { name: "공유 기간이 끝난 링크예요" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: CREATE_MY_TRIP_LABEL }));
    expect(await screen.findByRole("heading", { name: "메인" })).toBeInTheDocument();
  });

  it("error: 다시 시도하면 다시 불러오고, / 버튼도 있다", async () => {
    getSharedTrip
      .mockRejectedValueOnce(new Error("Network Error"))
      .mockResolvedValueOnce(MOCK_TRIP);
    renderPage();
    expect(
      await screen.findByRole("heading", { name: "일정을 불러오지 못했어요" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: CREATE_MY_TRIP_LABEL })).toBeInTheDocument();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "다시 시도" })));
    expect(
      await screen.findByRole("heading", { level: 1, name: toTripView(MOCK_TRIP).title }),
    ).toBeInTheDocument();
    expect(getSharedTrip).toHaveBeenCalledTimes(2);
  });

  it("error 화면의 / 버튼", async () => {
    getSharedTrip.mockRejectedValue(new Error("Network Error"));
    renderPage();
    await screen.findByRole("heading", { name: "일정을 불러오지 못했어요" });
    fireEvent.click(screen.getByRole("button", { name: CREATE_MY_TRIP_LABEL }));
    expect(await screen.findByRole("heading", { name: "메인" })).toBeInTheDocument();
  });

  it("만드는 중(GENERATING)이면 다시 불러오기 안내", async () => {
    getSharedTrip.mockResolvedValue({
      ...clone(MOCK_TRIP),
      status: "GENERATING",
      dailySchedules: [],
    });
    renderPage();
    expect(
      await screen.findByRole("heading", { name: "아직 일정을 만들고 있어요" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "다시 불러오기" })).toBeInTheDocument();
    expect(document.title).toBe("TP");
  });

  it("실패(FAILED)면 볼 수 있는 일정이 없다고 안내", async () => {
    getSharedTrip.mockResolvedValue({ ...clone(MOCK_TRIP), status: "FAILED", dailySchedules: [] });
    renderPage();
    expect(
      await screen.findByRole("heading", { name: "볼 수 있는 일정이 없어요" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "다시 불러오기" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: CREATE_MY_TRIP_LABEL })).toBeInTheDocument();
  });
});
