import { BrowserRouter, Route, Routes } from "react-router-dom";
import AppLayout from "./components/layout/AppLayout";
import ItineraryPage from "./pages/itinerary/ItineraryPage";
import MainPage from "./pages/main/MainPage";

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<AppLayout />}>
          <Route path="/" element={<MainPage />} />
        </Route>
        {/* 일정 화면은 지도 전체 + 자체 헤더라 AppLayout(앱 헤더·푸터) 밖에 둔다. */}
        <Route path="/itinerary/:itineraryId" element={<ItineraryPage />} />
      </Routes>
    </BrowserRouter>
  );
}
