import { BrowserRouter, Route, Routes } from "react-router-dom";
import AppLayout from "./components/layout/AppLayout";
import AuthProvider from "./features/auth/AuthProvider";
import { AUTH_CALLBACK_PATH, MY_TRIPS_PATH, MY_WITHDRAW_PATH } from "./features/auth/authPaths";
import AuthCallbackPage from "./pages/auth/AuthCallbackPage";
import ItineraryPage from "./pages/itinerary/ItineraryPage";
import MyTripsPage from "./pages/my-trips/MyTripsPage";
import WithdrawPage from "./pages/my-withdraw/WithdrawPage";
import MainPage from "./pages/main/MainPage";
import SharedTripPage from "./pages/sharing/SharedTripPage";

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          <Route element={<AppLayout />}>
            <Route path="/" element={<MainPage />} />
            <Route path={AUTH_CALLBACK_PATH} element={<AuthCallbackPage />} />
            <Route path={MY_TRIPS_PATH} element={<MyTripsPage />} />
            <Route path={MY_WITHDRAW_PATH} element={<WithdrawPage />} />
          </Route>
          {/* 일정 화면은 지도 전체 + 자체 헤더라 AppLayout(앱 헤더·푸터) 밖에 둔다. */}
          <Route path="/itinerary/:itineraryId" element={<ItineraryPage />} />
          {/* 공유 화면(/s/:token)도 지도 + 자체 헤더라 AppLayout 밖. 로그인 없이 연다. */}
          <Route path="/s/:token" element={<SharedTripPage />} />
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}
