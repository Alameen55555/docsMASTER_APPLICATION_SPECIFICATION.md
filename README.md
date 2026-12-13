# LIPMP – Lumen Integrated Project Management Platform

Status: **Phase 2 complete** (database, authentication, project foundation). Full specification: `docs/MASTER_APPLICATION_SPECIFICATION.md`.

## Structure
- `frontend/` – React + TypeScript (Vite), React Router, DOMPurify, MSAL (Entra ID)
- `backend/` – Node.js/TypeScript (Express), PostgreSQL (`pg`), JWT validation (`jose`)
- `docs/` – specification

## Setup
Requires Node 20+ and a PostgreSQL database.
```
npm install
$env:DATABASE_URL = "postgres://user:pass@localhost:5432/lipmp"
$env:AUTH_MODE = "dev"            # synthetic users, local development only
npm run dev:backend               # http://localhost:4000, applies migrations, seeds synthetic data in dev mode
npm run dev:frontend              # http://localhost:5173 (proxies /api)
npm test                          # backend tests use an in-memory Postgres emulator (pg-mem); no database needed
npm run build
```
On Windows PowerShell with script execution disabled, use `npm.cmd`.

## Configuration
| Variable | Where | Purpose |
|---|---|---|
| `DATABASE_URL` | backend | PostgreSQL connection string (required) |
| `AUTH_MODE` | backend | `entra` (default) or `dev`. `dev` is refused when `NODE_ENV=production` |
| `ENTRA_TENANT_ID`, `ENTRA_CLIENT_ID` | backend | Required in `entra` mode; tokens are verified against the tenant JWKS, issuer and audience |
| `PORT` | backend | Default 4000 |
| `VITE_ENTRA_TENANT_ID`, `VITE_ENTRA_CLIENT_ID` | frontend | Enables "Sign in with Microsoft"; scope requested is `api://<client id>/access_as_user` |

Never commit secrets; use environment variables or a secret store.

## Database
Migrations are append-only and live in `backend/src/db.ts` (`MIGRATIONS`), applied at startup and tracked in `schema_migrations`. Current tables: roles, users, portfolios, programs, projects (soft-delete via `archived_at`), project_memberships, audit_events. Remaining spec entities arrive with their phases.

## Authorization model
- Global roles: System Administrator, Portfolio Administrator, Program Manager, Project Manager, Project Contributor, Read-Only User.
- Admins see and edit all projects. Others see only projects where they are members; they can edit only as a project `Manager` member (and not as Read-Only User). Non-members receive 404.
- Creating projects requires an admin, Program Manager or Project Manager role; the creator becomes project Manager.
- New Entra users are auto-provisioned as Read-Only User; an administrator must grant more access.
- Every mutation is written to `audit_events`.

## API (all `/api` routes except health and auth config require a bearer token)
`GET /api/health`, `GET /api/auth/config`, `GET /api/me`, `GET|POST /api/projects`, `GET|PATCH|DELETE /api/projects/:id`, `GET /api/projects/:id/members`, `PUT|DELETE /api/projects/:id/members/:userId`.

## Known limitations
- Entra sign-in has been tested only with locally signed test tokens (backend) and has not been exercised against a real tenant/app registration; the frontend MSAL flow is untested.
- Tests run against `pg-mem`, not a real PostgreSQL instance; run the migrations against real PostgreSQL before relying on them.
- No UI yet for administrators to change global roles or manage members (API exists for members; role changes require database access).
- Program Manager scoping to programs is not implemented; access is membership-based.
- About image upload/restore/remove remains a local preview with no server persistence (Phase 3).
- Rich-text editor uses deprecated `execCommand` plus DOMPurify; evaluate Tiptap/Lexical before Phase 3 uses it for stored content. No autosave yet.
- Default About image is a labeled placeholder.
