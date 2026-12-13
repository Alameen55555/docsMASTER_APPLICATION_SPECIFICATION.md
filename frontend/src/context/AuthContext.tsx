import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { entraSignIn, entraSignOut, entraToken } from "../entra";

export interface User {
  id: number;
  email: string;
  displayName: string;
  role: string;
}

interface Ctx {
  user: User | null;
  mode: "dev" | "entra" | null;
  loading: boolean;
  signInDev: (email: string) => Promise<void>;
  signInEntra: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<Ctx | null>(null);
const DEV_KEY = "lipmp.devToken";
let mode: "dev" | "entra" | null = null;

async function currentToken(): Promise<string | null> {
  if (mode === "dev") return sessionStorage.getItem(DEV_KEY);
  if (mode === "entra") return entraToken();
  return null;
}

// Fetch wrapper that attaches the bearer token; use for every /api call after sign-in.
export async function api(path: string, init: RequestInit = {}): Promise<Response> {
  const token = await currentToken();
  const headers = new Headers(init.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (init.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  return fetch(path, { ...init, headers });
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [m, setM] = useState<"dev" | "entra" | null>(null);
  const [loading, setLoading] = useState(true);

  const loadMe = useCallback(async () => {
    const r = await api("/api/me");
    setUser(r.ok ? await r.json() : null);
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const cfg = await (await fetch("/api/auth/config")).json();
        mode = cfg.mode;
        setM(cfg.mode);
        await loadMe();
      } catch {
        setUser(null);
      } finally {
        setLoading(false);
      }
    })();
  }, [loadMe]);

  const signInDev = async (email: string) => {
    sessionStorage.setItem(DEV_KEY, `dev:${email}`);
    await loadMe();
  };
  const signInEntra = async () => {
    await entraSignIn();
    await loadMe();
  };
  const signOut = async () => {
    sessionStorage.removeItem(DEV_KEY);
    if (mode === "entra") await entraSignOut();
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, mode: m, loading, signInDev, signInEntra, signOut }}>{children}</AuthContext.Provider>
  );
}

export function useAuth() {
  const c = useContext(AuthContext);
  if (!c) throw new Error("useAuth must be used inside AuthProvider");
  return c;
}
