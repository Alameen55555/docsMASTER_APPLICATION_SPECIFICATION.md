import type { NextFunction, Request, Response } from "express";
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import type { Db } from "./db.js";
import { findUserByEmail, provisionEntraUser, type User } from "./users.js";

export type AuthConfig =
  | { mode: "dev" }
  | { mode: "entra"; tenantId: string; clientId: string; jwks?: JWTVerifyGetKey; issuer?: string };

declare module "express-serve-static-core" {
  interface Request {
    user?: User;
  }
}

export function loadAuthConfig(env: NodeJS.ProcessEnv): AuthConfig {
  const mode = env.AUTH_MODE ?? "entra";
  if (mode === "dev") {
    if (env.NODE_ENV === "production") throw new Error("AUTH_MODE=dev is not permitted when NODE_ENV=production");
    return { mode: "dev" };
  }
  if (!env.ENTRA_TENANT_ID || !env.ENTRA_CLIENT_ID) {
    throw new Error("ENTRA_TENANT_ID and ENTRA_CLIENT_ID are required unless AUTH_MODE=dev");
  }
  return { mode: "entra", tenantId: env.ENTRA_TENANT_ID, clientId: env.ENTRA_CLIENT_ID };
}

async function authenticate(db: Db, cfg: AuthConfig, token: string): Promise<User | null> {
  if (cfg.mode === "dev") {
    // Dev tokens look like "dev:<email>" and only resolve to seeded synthetic users.
    return token.startsWith("dev:") ? findUserByEmail(db, token.slice(4)) : null;
  }
  const jwks =
    cfg.jwks ?? createRemoteJWKSet(new URL(`https://login.microsoftonline.com/${cfg.tenantId}/discovery/v2.0/keys`));
  const { payload } = await jwtVerify(token, jwks, {
    issuer: cfg.issuer ?? `https://login.microsoftonline.com/${cfg.tenantId}/v2.0`,
    audience: cfg.clientId,
  });
  const oid = typeof payload.oid === "string" ? payload.oid : undefined;
  const email = String(payload.preferred_username ?? payload.email ?? "");
  if (!oid || !email) return null;
  return provisionEntraUser(db, oid, email, String(payload.name ?? email));
}

export function requireAuth(db: Db, cfg: AuthConfig) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const m = /^Bearer (.+)$/.exec(req.header("authorization") ?? "");
    if (!m) return res.status(401).json({ error: "Authentication required" });
    try {
      const user = await authenticate(db, cfg, m[1]);
      if (!user) return res.status(401).json({ error: "Invalid credentials" });
      req.user = user;
      next();
    } catch {
      res.status(401).json({ error: "Invalid credentials" });
    }
  };
}
