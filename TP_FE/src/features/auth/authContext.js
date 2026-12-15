import { createContext } from "react";

const noop = async () => {};

// Provider 밖(기존 테스트 등)에서는 인증 꺼짐 + 비로그인으로 동작한다.
export const DEFAULT_AUTH = {
  enabled: false,
  status: "anonymous",
  user: null,
  login: noop,
  logout: noop,
  withdraw: noop,
  reload: noop,
};

export const AuthContext = createContext(DEFAULT_AUTH);
