import { createContext, useContext, useEffect, useState, useCallback } from "react";
import { api, getToken, setToken } from "../utils/api";

const Ctx = createContext(null);
export const useAuth = () => useContext(Ctx);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(!!getToken());

  const refresh = useCallback(async () => {
    if (!getToken()) { setUser(null); setLoading(false); return; }
    try { setUser((await api("/auth/me")).user); } catch { setToken(null); setUser(null); }
    setLoading(false);
  }, []);
  useEffect(() => { refresh(); }, [refresh]);

  const login = async (email, password) => { const d = await api("/auth/login", { method: "POST", body: { email, password } }); setToken(d.token); setUser(d.user); return d.user; };
  const register = async (form) => { const d = await api("/auth/register", { method: "POST", body: form }); setToken(d.token); setUser(d.user); return d.user; };
  const logout = () => { setToken(null); setUser(null); };
  return <Ctx.Provider value={{ user, loading, login, register, logout, refresh }}>{children}</Ctx.Provider>;
}
