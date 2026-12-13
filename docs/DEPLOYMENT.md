# Deployment preparation

This is preparation guidance. Deployment has **not** been performed or verified (no Docker, PostgreSQL server or cloud environment was available during development). Production use requires enterprise security, privacy and operational review.

## Environment
See `.env.example` for all variables.

| Variable | Notes |
|---|---|
| `DATABASE_URL` | Required. |
| `NODE_ENV=production` | Enforces the checks below. |
| `AUTH_MODE` | Must be `entra` in production (dev mode is refused). Needs `ENTRA_TENANT_ID`, `ENTRA_CLIENT_ID`. |
| `CORS_ORIGINS` | Required in production; comma-separated; `*` rejected. |
| `DATABASE_SSL` | Defaults to on in production. |
| `TRUST_PROXY` | `true` only behind a trusted reverse proxy (so rate limiting sees client IPs). |
| `RATE_LIMIT_PER_MIN` | Per-IP, per-process (default 600). |
| `AI_ENABLED`, `AI_PROVIDER` | Off by default; any provider other than `local-rules` stays disabled. |

## Checklist
1. Set secrets via the platform's secret store, never in the repo.
2. Serve over HTTPS (HSTS is sent by the app).
3. Run `npm ci && npm run build`, then start the backend (`backend` build output); migrations run at startup.
4. Serve `frontend/dist` as static files with a same-origin or CORS-allowed API.
5. Add a gateway/WAF rate limit; the built-in limiter is in-memory and per instance.

## Monitoring
- `GET /api/health` – liveness. `GET /api/ready` – readiness (runs `SELECT 1`; 503 on failure).
- Shutdown is graceful on SIGTERM/SIGINT (10 s force-exit).
- Log aggregation and alerting must be provided by the platform.

## Backup and recovery
Use PostgreSQL-native backups (scheduled `pg_dump` or managed point-in-time recovery). Test a restore before go-live; this repository does not include or verify backup tooling. Uploaded files under `backend/uploads` need separate backup.

## CI
`.github/workflows/ci.yml` installs, builds, tests and runs `npm audit` on production dependencies. It never deploys.
