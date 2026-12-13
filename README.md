# LIPMP – Lumen Integrated Project Management Platform

Status: **Phase 2 complete** (database, authentication, project foundation). Full specification: `docs/MASTER_APPLICATION_SPECIFICATION.md`.

## Structure
- `frontend/` – React + TypeScript (Vite), React Router, DOMPurify, MSAL (Entra ID)
- `backend/` – Node.js/TypeScript (Express), PostgreSQL (`pg`), JWT validation (`jose`)
- `docs/` – specification

## Setup
**Quickest way to see the app (no database needed):**
```
npm install
npm run demo      # in-memory database with synthetic data; opens http://localhost:5173
```
Sign in as any listed synthetic user (e.g. Jordan Lee, Project Manager). Data resets when you stop it. This is for demonstration only.

**Full setup:**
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
- Baselines: `GET|POST /api/projects/:id/baselines`, `GET .../:version`. Baselines are immutable (no update or delete routes). Snapshots include the computed schedule (`schedule.tasks`: no, name, start, finish, duration).

### Phase 4 additions: schedule grid and engine
- `GET /api/projects/:id/schedule[?baseline=N]` returns inputs plus computed values (WBS, dates, float, critical, baseline variance), calendar, health summary and any errors. Defaults to the latest baseline.
- Tasks: `POST /api/projects/:id/tasks` (optional `afterNo`/`parentNo`), `PATCH|DELETE .../tasks/:no` (delete removes the subtree and dependencies on it), `POST .../tasks/:no/duplicate|indent|outdent|move-up|move-down`, `GET .../tasks/:no/history`. `predecessors` is text such as `3, 4SS+2, 5FF-1` (type defaults to FS; lag in working days, may be negative).
- Calendar: `GET|PUT /api/projects/:id/calendar` (`workdays` 0=Sun..6=Sat, `holidays` dates).
- Every change is applied to an in-memory copy, validated by the engine (`backend/src/engine.ts`) and rejected with 400 and a list of issues (cycles, missing/self/summary predecessors, invalid dates, durations, percent) before anything is saved. Only inputs are stored; dates are recomputed on every read.
- Date model: dates are `YYYY-MM-DD`; durations are working days; finish is inclusive (1-day task starts and finishes the same day); milestones have duration 0. FS successor starts the next working day (a milestone lands on the predecessor's finish day). Summary tasks roll up (min start, max finish, duration-weighted %) and cannot have predecessors. Manual tasks keep their start; automatic tasks use the date as start-no-earlier-than. Critical = total float ≤ 0. Variance is in working days (positive = late).
- Golden tests: `backend/src/engine.test.ts` (dependency types, lag, holidays, rollups, milestones, critical path, baseline variance, cycles, invalid dates, recalculation) and `backend/src/schedule.test.ts` (API).

### Phase 5 additions: advanced scheduling and views
- Actual dates: tasks accept `actualStart` / `actualFinish` (YYYY-MM-DD, finish not before start); they are stored, tracked in history and shown in the grid. They do not drive the computed schedule.
- Templates: `GET /api/schedule-templates`, `POST /api/projects/:id/schedule/template {key}` appends a generic starter outline (placeholder durations to edit).
- CSV import: `POST /api/projects/:id/schedule/import {csv, commit}`. `commit:false` previews (validates the combined schedule, saves nothing); `commit:true` appends. Columns: Task ID, Task Name (required; file-local whole-number IDs), Parent ID, Duration, Start, Predecessors, % Complete, Assigned To, Milestone, Priority, Notes, Actual Start, Actual Finish. Unknown columns give warnings.
- CSV export: `GET /api/projects/:id/schedule/export.csv` (cells starting with `= + - @` are prefixed with `'` to prevent formula injection).
- UI views (tabs): Grid, Gantt (day/week/month/quarter zoom, links, baseline bar, today and forecast lines, select-to-edit), Calendar, Milestone, Kanban, Critical Path, Portfolio Timeline.
### Phase 6 additions: Execution registers
- Registers: risks (`R-`), issues (`I-`), action items (`A-`), decisions (`D-`), change requests (`CR-`) and meeting notes (`M-`), numbered per project. One table (`register_items`) holds the common columns (title, rich-text description, owner, status, priority/severity, key date); kind-specific fields are JSON validated against the definitions in `backend/src/registers.ts` (served by `GET /api/register-kinds`).
- API (`/api/projects/:id/registers`): `GET /overview`, `GET /milestones`, `GET|POST /:kind` (filters `q`, `status`, `owner`, `overdue=1`, `archived=1`, `sort`, `dir`, `limit`, `offset`), `GET /:kind/export.csv`, `GET|PATCH /:kind/:no`, `POST /:kind/:no/archive|restore|comments`, `POST /meeting_note/:no/promote {kind: action|decision, title, owner?, date?}`. Reads need project access; writes (including comments) need write access.
- Risk severity is derived: probability × impact (1-25) → Low <5, Medium 5-9, High 10-14, Critical ≥15. Overdue = key date in the past and status not closed (risks, issues, actions). Completing an action stamps the completion date.
- Every edit records field-level history; archive is a soft delete with restore. Rich text is sanitized on the server.
- Milestones are not a separate record: they are the schedule tasks flagged as milestones (read-only view; edit them in Project Schedule).
- Meeting notes create actions/decisions linked to the note; an identical title from the same note is rejected as a duplicate.
- UI: Execution page with Overview, Risks, Issues, Action Items, Milestones, Change Requests, Decisions and Meeting Notes tabs (search, filter, sort, archive, export, comments, history, unsaved-changes prompt).
### Phase 7 additions: Reporting
- Report types: Executive Status, Detailed Status, Milestones, Risk/Issue, Actions and Schedule Performance. Portfolio, Closure and Benefits Realization are listed but disabled (and rejected by the API) until those modules exist.
- Builder: pick sections, reorder them, write narratives (rich text, sanitized) for Executive summary, Accomplishments and Management attention, preview, and save. All other sections are generated from the current schedule, shared registers and milestones (the same records as Project Schedule and Execution). Sections: executive summary, overview, health, accomplishments, upcoming work, schedule, milestones, risks, issues, actions, decisions, changes, resources, finances, management attention.
- Missing data is flagged in each section ("Data gaps") and counted, never invented. Finances always reports that no financial data exists yet.
- Saved reports have immutable versions (content frozen as it was generated, with generator and timestamp). A version starts as Draft and can be Published only with `reviewed: true`; every create/publish is audited. Templates store the section layout only, not narrative text.
- API (`/api/projects/:id`): `GET /api/report-types`, `POST /reports/preview`, `GET|POST /report-templates`, `DELETE /report-templates/:tid`, `GET|POST /reports`, `GET /reports/:no`, `POST /reports/:no/versions`, `GET /reports/:no/versions/:v`, `POST /reports/:no/versions/:v/publish`, `GET /reports/:no/versions/:v/export/doc|html|csv`. Reads need project access; saving, templates and publishing need write access.
- Exports: `.doc` is Word-compatible HTML (Word opens it, but it is not a native .docx); the "Printable / PDF" button opens HTML for the browser's Save as PDF (no server-side PDF); CSV flattens every table (the Excel option). PowerPoint is deferred, per the spec.
- AI drafting is disabled; no AI code exists.
### Phase 8 additions: Portfolio
- `GET /api/portfolio` (filters: `customer`, `program`, `portfolio`, `manager`, `status`, `health`, `q`, `from`, `to`) and `GET /api/portfolio/export.csv`. Results are limited to projects the caller can access (same scoping as the project list), enforced in the backend.
- Dashboard: active/total projects, status and health charts (SVG with text alternatives), milestones due (30 days) / overdue, open and high risks, open and critical issues, overdue actions and tasks, behind-schedule and no-baseline counts, project managers and per-assignee task counts. Hierarchy view (portfolio > program > project) with drill-down to a project's schedule or registers, a projects table, and a portfolio timeline.
- Figures come from the same schedule engine and shared registers as the project pages; projects with schedule errors are flagged, not guessed.
### Phase 9 additions: Closure and benefits
- Closure page with Completion Checklist, Customer Acceptance, Final Deliverables, Lessons Learned, Closure Report and Benefits Realization tabs.
- Checklist template (9 default items, added idempotently and fully editable per project), deliverables (Outstanding/Delivered/Accepted/Waived) and lessons (category, recommendation).
- Closure approval (`POST /closure/approve` with `confirm: true`) is blocked until the checklist has items and none are open, every deliverable is accepted or waived, and customer acceptance is Accepted or Accepted with Conditions. Open risks/issues are shown as warnings, not blockers. Approval sets the project status to Closed; checklist, deliverables, lessons and acceptance are then locked until `POST /closure/reopen`.
- Benefits: KPI, unit, baseline, target, owner, status and comments, with dated measurements. Monitoring counts as complete when measurements exist in at least 3 different calendar months; shorter monitoring is flagged. Benefits remain editable after closure.
- Reports: Closure and Benefits Realization report types are now available in Reporting (missing data is flagged, never invented). API (`/api/projects/:id/closure`): `GET`, `POST /items`, `PATCH|DELETE /items/:kind/:no`, `POST /checklist/template`, `PUT /acceptance`, `POST /approve|/reopen`, `GET|POST /benefits`, `PATCH /benefits/:no`, `POST /benefits/:no/measurements`, `GET /export.csv`.
### Phase 10 additions: PM Acronyms

- `GET /api/acronyms?q=&category=&status=` (any signed-in user; alphabetized; includes `canEdit`).
- `POST /api/acronyms`, `PATCH /api/acronyms/:id`, `POST /api/acronyms/:id/review`, `DELETE /api/acronyms/:id` (archive). System Administrator only, enforced in the backend and audited. Lumen-specific terms are added through the page, with no code change.
- Sixteen required terms are seeded (migration `008_acronyms`) with generic definitions marked "Seeded - needs review". The specification does not define SIR, so it is seeded as "Needs definition" and cannot be marked reviewed until an administrator supplies one.
- Reference links must be http or https and open with `rel="noopener noreferrer"`.

### Phase 11 additions: AI service boundary

- AI is **off by default**. Set `AI_ENABLED=true` and `AI_PROVIDER=local-rules` to enable it. Any other provider name leaves AI disabled; no external model is ever called.
- `local-rules` is a deterministic, in-process summarizer (no model, no network). It implements the `AiProvider` interface in `backend/src/ai.ts`, which is the boundary where an enterprise-approved provider could later be added.
- `GET /api/ai/status`; `GET/POST /api/projects/:id/ai/drafts` (kinds: status, risks, issues, actions, milestones); `POST /api/projects/:id/ai/drafts/:no/review` (`approve` with optional wording edits, or `reject` with a required note).
- Drafts use only the requesting project's records, require write access to create or review, and are stored with provider, requester, reviewer and audit events (record content is not logged). Every statement carries source record codes (statements citing unknown codes are dropped), missing data is listed, and a draft stays "Draft - not approved" until a person approves it. Drafts are never inserted into reports automatically.
- UI: Reporting > AI drafts tab.

## Phase 12: hardening and deployment preparation
- Security headers, per-IP rate limiting (`RATE_LIMIT_PER_MIN`), `GET /api/ready`, validated runtime config, graceful shutdown.
- Tests: authorization sweep over every API route, forged-credential checks, engine performance check, axe-core accessibility checks on six pages.
- `.github/workflows/ci.yml` (build, test, `npm audit`; never deploys), `.env.example`.
- Docs: [architecture](docs/ARCHITECTURE.md), [deployment](docs/DEPLOYMENT.md), [limitations and backlog](docs/BACKLOG.md).
- Not production-ready without enterprise review; see the backlog for what is unverified.

## Known limitations
- Phase 12: in-memory rate limiting, no real-DB/load/penetration testing, no manual accessibility audit, deployment unverified (see docs/BACKLOG.md).
- Schedule grid (Phase 4) does not yet have: undo/redo, copy/paste, multi-select, column resize/freeze/hide, native Excel / Microsoft Project import/export (CSV only), administrator-defined custom fields, Gantt drag-editing, a task-assignment model (Assigned is free text), a task history viewer in the UI (API exists), or baseline version selection in the UI. Kanban moves set % complete to 0, 1 or 100 only; the Portfolio Timeline loads at most 50 projects. The engine's date conventions above are documented choices, not validated against any external scheduling tool. "Today" for overdue is the server date.
- Entra sign-in has been tested only with locally signed test tokens (backend) and has not been exercised against a real tenant/app registration; the frontend MSAL flow is untested.
- Tests run against `pg-mem`, not a real PostgreSQL instance; run the migrations against real PostgreSQL before relying on them.
- No UI yet for administrators to change global roles or manage members (API exists for members; role changes require database access).
- Program Manager scoping to programs is not implemented; access is membership-based.
- WBS and Schedule Planning are narrative rich-text sections (the task grid is under Project Schedule); Initial Risks is still a rich-text section and is not linked to the Risks register. Baselines do not yet include cost data.
- Program and portfolio on a project are free text until the hierarchy module exists.
- Rich-text editing (Tiptap) has been unit-tested only lightly in jsdom; browser behavior of toolbar actions has not been verified in an automated browser test. Autosave is 1.5 s after the last edit; a conflicting save asks the user to reload.
- Editors are not collaborative in real time; concurrent edits are detected, not merged.
- Default About image is a labeled placeholder; uploaded images are stored in the database as base64.
- Registers (Phase 6): no attachments (policy undefined), no comments on milestones, no per-register custom fields, no rich-text autosave (explicit Save), no concurrent-edit detection, list filtering/sorting runs in the server process after loading the project's items (not paginated in SQL), item numbers use MAX+1 (a unique index rejects a race rather than duplicating), the Reporting module and project home dashboard do not yet read the registers, and the overview/milestone figures are not tested at scale.
- Reporting (Phase 7): project-level reports only (no portfolio, closure or benefits reports); no native .docx/.pdf/.xlsx/.pptx generation; no report scheduling, distribution or approval workflow beyond one reviewed-publish step; finances, effort and capacity are not tracked; stored versions are not editable (create a new version instead).
- Portfolio (Phase 8): portfolio and program are free-text names on projects (grouped by name; the portfolios/programs tables are unused); no type or business-unit filters because those fields do not exist; figures are computed on request (no caching) and capped at 200 projects; no saved Portfolio report (CSV only); forecasts are only the schedule engine''s finish dates; resources are task counts with no capacity or utilisation.
- Closure (Phase 9): no retention policy is defined by the spec, so none is enforced (projects are archived, never purged); closure approval is a single user action with no multi-step approver workflow; no document attachments for acceptance evidence; the checklist template is a built-in default (customise by adding or deleting items per project, no admin-wide template editor); benefit status is set manually, not derived from measurements; one measurement per benefit per date; lessons are not shared across projects.
- Acronyms (Phase 10): the spec does not define "resources"; it is interpreted as the per-term reference link. Only System Administrators edit (Portfolio Administrators cannot); no approval workflow, versions, import, translations or per-term history beyond the audit log; related terms are free text; editing an entry marks it reviewed; seeded definitions are generic and still need human review.
- AI (Phase 11): no generative model is connected because none is approved; the rule-based drafter only restates counts and lists from records and does not forecast, explain causes or answer natural-language questions. Schedule-risk, portfolio, lessons-learned and forecast use cases are not built. Approved drafts are not yet attachable to report versions. Any person with project write access can approve (no separate approver role), including the requester.
