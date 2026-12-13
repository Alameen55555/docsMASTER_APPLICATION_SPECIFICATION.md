import { useEffect, useState } from "react";
import { useAuth } from "../context/AuthContext";

interface DevUser { id: number; email: string; displayName: string; role: string }

export function LoginPage() {
  const { mode, signInDev, signInEntra } = useAuth();
  const [users, setUsers] = useState<DevUser[]>([]);
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (mode === "dev") fetch("/api/auth/dev-users").then((r) => r.json()).then(setUsers).catch(() => setError("API unavailable"));
  }, [mode]);

  return (
    <main className="login">
      <h1>Lumen Integrated Project Management Platform</h1>
      {mode === "entra" && (
        <button type="button" onClick={() => signInEntra().catch(() => setError("Sign-in failed"))}>
          Sign in with Microsoft
        </button>
      )}
      {mode === "dev" && (
        <form onSubmit={(e) => { e.preventDefault(); if (email) void signInDev(email); }}>
          <p className="notice" role="note">Development sign-in with synthetic users. Disabled in production.</p>
          <label htmlFor="dev-user">Sign in as</label>
          <select id="dev-user" value={email} onChange={(e) => setEmail(e.target.value)}>
            <option value="">— Select a user —</option>
            {users.map((u) => <option key={u.id} value={u.email}>{u.displayName} ({u.role})</option>)}
          </select>
          <button type="submit">Sign in</button>
        </form>
      )}
      {!mode && <p role="alert" className="error">Unable to reach the API.</p>}
      {error && <p role="alert" className="error">{error}</p>}
    </main>
  );
}
