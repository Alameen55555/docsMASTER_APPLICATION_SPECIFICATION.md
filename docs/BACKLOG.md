# Known limitations and backlog

## Not done / not verified
- No real PostgreSQL run: tests use pg-mem. Run migrations against a real instance before use.
- No Docker image, no deployment, no backup/restore test.
- Load testing is limited to a schedule-engine benchmark (2,000 chained tasks); 200+ concurrent users is untested. No pagination/virtualization audit.
- Rate limiting is in-memory per process.
- Accessibility: automated axe-core checks on seven pages (including the schedule split view) with colour-contrast disabled (jsdom). Manual WCAG 2.2 AA review, screen-reader and contrast testing remain.
- No penetration test; dependency scan covers production dependencies only.
- Entra sign-in is implemented but untested against a real tenant.
- AI: only deterministic `local-rules`; no external model has been approved or integrated.
- "SIR" in PM Acronyms is flagged "Needs definition" (not defined in the spec).

- Schedule split view: no drag-to-set progress; only WBS and Task columns are frozen; search and "Critical only" filters exist only in the Grid tab. Bar and link dragging were checked manually in a browser, not by automated tests.

## Backlog
- Real-DB integration tests and a seeded load-test suite.
- Shared (Redis/gateway) rate limiting.
- Pagination for large registers and task grids.
- Manual accessibility audit and contrast tokens review.
- Approved external AI provider behind the existing interface, after review.
- Observability (structured logs, metrics, tracing).
