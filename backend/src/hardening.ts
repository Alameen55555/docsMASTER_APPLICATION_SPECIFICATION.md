import type { NextFunction, Request, RequestHandler, Response } from "express";

// Defence-in-depth headers for a JSON API. The frontend is served separately and sets its own CSP at the host.
export const securityHeaders: RequestHandler = (_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Cross-Origin-Resource-Policy", "same-site");
  res.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Strict-Transport-Security", "max-age=15552000; includeSubDomains");
  next();
};

export interface RateLimitOptions { max: number; windowMs: number; now?: () => number }

// Fixed-window per-client limiter held in process memory. Behind several instances, enforce limits at the gateway as well.
export function rateLimit(opts: RateLimitOptions): RequestHandler {
  const hits = new Map<string, { count: number; reset: number }>();
  const now = opts.now ?? Date.now;
  return (req: Request, res: Response, next: NextFunction) => {
    const t = now();
    if (hits.size > 10_000) for (const [k, v] of hits) if (v.reset <= t) hits.delete(k);
    const key = req.ip ?? "unknown";
    let e = hits.get(key);
    if (!e || e.reset <= t) { e = { count: 0, reset: t + opts.windowMs }; hits.set(key, e); }
    e.count += 1;
    res.setHeader("RateLimit-Limit", String(opts.max));
    res.setHeader("RateLimit-Remaining", String(Math.max(0, opts.max - e.count)));
    if (e.count > opts.max) {
      res.setHeader("Retry-After", String(Math.ceil((e.reset - t) / 1000)));
      return res.status(429).json({ error: "Too many requests" });
    }
    next();
  };
}

export interface RuntimeConfig { port: number; databaseUrl: string; corsOrigins: string[]; rateLimitPerMin: number; trustProxy: boolean; dbSsl: boolean }

export function loadRuntimeConfig(env: Record<string, string | undefined>): RuntimeConfig {
  if (!env.DATABASE_URL) throw new Error("DATABASE_URL is required (see README.md)");
  const prod = env.NODE_ENV === "production";
  const origins = (env.CORS_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (prod && origins.length === 0) throw new Error("CORS_ORIGINS is required when NODE_ENV=production");
  if (origins.includes("*")) throw new Error("CORS_ORIGINS must list explicit origins, not *");
  const port = Number(env.PORT ?? 4000);
  const rate = Number(env.RATE_LIMIT_PER_MIN ?? 600);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT must be a valid port number");
  if (!Number.isInteger(rate) || rate < 1) throw new Error("RATE_LIMIT_PER_MIN must be a positive integer");
  return {
    port, databaseUrl: env.DATABASE_URL, corsOrigins: origins.length ? origins : ["http://localhost:5173"],
    rateLimitPerMin: rate, trustProxy: env.TRUST_PROXY === "true", dbSsl: env.DATABASE_SSL === "true" || prod && env.DATABASE_SSL !== "false",
  };
}
