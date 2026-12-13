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

### Phase 3 additions
- About: `GET|PUT /api/about` (PUT admin only), `GET /api/about/image/meta`, `GET|PUT /api/about/image` (PUT admin only; raw PNG/JPEG/WebP body, max 5 MB, validated by file signature), `DELETE /api/about/image?mode=restore|remove` (admin only).
- Templates: `GET /api/templates`, `PUT /api/templates/:key` (admin only). Default charter and kickoff templates are built in.
- Project sections: `GET /api/projects/:id/sections`, `PUT /api/projects/:id/sections/:key` (HTML sanitized server-side; send `version` for optimistic concurrency, 409 on conflict), `GET /api/projects/:id/access`.
  Keys: `intake, sir_intake, charter, kickoff, initial_risks, scope, wbs, schedule_planning, resource_planning, risk_plan, comms_plan, quality, change_plan`.
- `PATCH /api/projects/:id` also accepts `sponsor, priority, startDate, targetDate, programName, portfolioName, description, justification, objectives, scope`.
- Stakeholders: `GET|POST /api/projects/:id/stakeholders`, `PATCH|DELETE .../:sid` (delete archives).
- Authorization: `GET|POST /api/projects/:id/authorization` (append-only status history; not an e-signature).
- Baselines: `GET|POST /api/projects/:id/baselines`, `GET .../:version`. Baselines are immutable (no update or delete routes).

## Known limitations
- Entra sign-in has been tested only with locally signed test tokens (backend) and has not been exercised against a real tenant/app registration; the frontend MSAL flow is untested.
- Tests run against `pg-mem`, not a real PostgreSQL instance; run the migrations against real PostgreSQL before relying on them.
- No UI yet for administrators to change global roles or manage members (API exists for members; role changes require database access).
- Program Manager scoping to programs is not implemented; access is membership-based.
- WBS and Schedule Planning are narrative rich-text sections until the schedule engine (Phase 4); Initial Risks is a rich-text section until the Risks register (Phase 6). Baselines snapshot project information, narrative sections and stakeholders only (`schedule: null`).
- Program and portfolio on a project are free text until the hierarchy module exists.
- Rich-text editing (Tiptap) has been unit-tested only lightly in jsdom; browser behavior of toolbar actions has not been verified in an automated browser test. Autosave is 1.5 s after the last edit; a conflicting save asks the user to reload.
- Editors are not collaborative in real time; concurrent edits are detected, not merged.
- Default About image is a labeled placeholder; uploaded images are stored in the database as base64.
