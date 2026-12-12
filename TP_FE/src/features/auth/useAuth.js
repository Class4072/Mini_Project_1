import { useContext } from "react";
import { AuthContext } from "./authContext";

// { enabled, status: 'loading'|'authenticated'|'anonymous', user, login(provider), logout(), reload() }
export function useAuth() {
  return useContext(AuthContext);
}
