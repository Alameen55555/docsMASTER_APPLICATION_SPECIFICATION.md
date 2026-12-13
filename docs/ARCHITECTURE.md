# Architecture

LIPMP is an npm-workspaces monorepo: `frontend` (React + TypeScript, Vite) and `backend` (Express + TypeScript, PostgreSQL).

## Backend modules (`backend/src`)
- `app.ts` – builds the Express app; wires middleware (security headers, optional rate limit), `/api/health`, `/api/ready` and every `registerX(app, db, ...)` module.
- `db.ts` – ordered migrations (`001`–`009`) applied at startup; the schema is defined only there.
- `auth.ts` – Entra token validation, or dev tokens (`Bearer dev:<email>`) when `AUTH_MODE=dev` (refused in production).
- `projects.ts` – projects, membership checks, audit log helper.
- Feature modules: initiation/planning/baselines, schedule engine and views, execution registers, reporting, portfolio, closure and benefits, `acronyms.ts`, `ai.ts`.
- `hardening.ts` – security headers, rate limiter, runtime configuration validation.

## Frontend (`frontend/src`)
Nine fixed navigation items (`nav.ts`), one page per item, a shared `PageShell`, and `AuthContext` providing `api()`.

## AI boundary
`ai.ts` defines an `AiProvider` interface. Only the deterministic in-process `local-rules` provider exists; no external service is called. AI is disabled unless `AI_ENABLED=true` and `AI_PROVIDER=local-rules`. Output is stored as a Draft and is never published until a person approves it; missing data is flagged, not invented.

## Data model
Migrations create users, projects and membership, tasks and dependencies, baselines, registers (risks, issues, actions, etc.), reports, portfolio data, closure and benefits, acronyms, AI drafts and the audit log. Dates are `YYYY-MM-DD` text. Authorization is enforced on the server per project membership and role.
