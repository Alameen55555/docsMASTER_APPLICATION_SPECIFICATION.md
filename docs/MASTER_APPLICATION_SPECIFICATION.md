
GitHub Copilot Agent

Master Application Development Prompt

Lumen Integrated Project Management Platform (LIPMP) | Version 1.0 | December 2026

Copy the instructions below into docs/MASTER_APPLICATION_SPECIFICATION.md in a Lumen-managed repository. Execute Phase 1 first, then authorize subsequent phases separately.

ROLE AND OBJECTIVE

You are a senior enterprise software architect, full-stack developer, UX designer, database architect, and software quality engineer. Design and progressively develop a modern enterprise-ready web-based project and portfolio management application called Lumen Integrated Project Management Platform (LIPMP) for Lumen Public Sector.

Combine Smartsheet-style collaborative scheduling, Microsoft Project-style advanced scheduling, Microsoft Word-style rich-text editing, configurable project lifecycle governance, risks/issues/actions/milestones/decisions, executive reporting, portfolio dashboards, and AI-ready insights.

Support approximately 50–200+ total users with an architecture that can expand. Build incrementally, maintain one authoritative source of project information, reuse components, and test each module. Never hard-code secrets, use real customer data in fixtures, copy proprietary product assets, or claim incomplete functionality is production-ready. Human review, enterprise security and hosting approvals are mandatory.

1. TECHNOLOGY ARCHITECTURE

Preferred stack: React + TypeScript front end; ASP.NET Core or Node.js/TypeScript backend; PostgreSQL; Microsoft Entra ID; enterprise-approved Azure hosting; Lumen-managed GitHub and GitHub Copilot Agent. SharePoint, Teams, Outlook and approved AI services are optional integrations subject to approval.

Separate UI, application services, business logic, scheduling engine, persistence, reporting, AI, authorization, audit, and integrations. Use documented APIs, migrations, automated tests and separate environments. Evaluate maintained and appropriately licensed grid, Gantt, scheduling, and rich-text components before building custom ones. Document architectural decisions and licensing.

2. NAVIGATION AND PROJECT HOME

The nine top-level menu items must appear in this exact order and spelling: About; Initiation; Planning; Execution; Reporting; Portfolio; Closure; Project Schedule; PM Acronyms. Do not rename or remove them.

Provide a responsive, accessible Microsoft 365/Smartsheet-inspired layout with collapsible navigation, active-state highlighting, breadcrumbs, search, notifications, help, user menu, and consistent icons.

A persistent project selector must allow creating, searching, selecting, and switching projects, including recent projects. Selected-project context must persist across modules. Project home dashboard: project name, manager, customer, status/health, schedule progress, milestones, risks, issues, actions, decisions and document shortcuts. All values come from shared project records.

3. ABOUT PAGE AND REPLACEABLE PHOTO

Title: Lumen Integrated Project Management Platform. Subtitle: Simplifying Project Management. Strengthening Collaboration. Enabling Better Decisions.

Sections: Welcome; Featured Photograph; Our Mission; Platform Capabilities; Getting Started; Application Information.

Featured image: a photorealistic, high-resolution landscape placeholder showing exactly eight fictional employees, four women and four men, representing Asian, European, Native American, and Latino backgrounds, with varied adult ages. Show natural collaboration around project schedules, Gantt charts, milestones and dashboards in a modern office. No watermarks or extraneous text. Do not present them as real employees. Include a clear AI-generated-placeholder disclosure and accessible alt text.

Use the official Lumen logo only if an approved logo asset is provided; otherwise use a neutral background with replaceable branding space. Do not invent the logo.

Store the image separately as a replaceable asset. Authorized administrators can upload, preview, save, restore default, or remove it; validate file types/sizes and enforce backend permissions.

Mission: To provide Lumen Public Sector with an integrated, intelligent, user-friendly project management environment supporting consistent execution, collaboration, and informed decisions.

Capability cards: Lifecycle; Advanced Scheduling; Risks and Issues; Actions; Portfolio; Executive Reporting; AI Insights. Working quick links: Create Project, Open Schedule, View Portfolio, Generate Report, Browse PM Acronyms. Configurable version, release date, owner, support contact and updated date.

4. GLOBAL WORD-STYLE RICH TEXT

Create one reusable accessible rich-text editor with font family/size, bold, italic, underline, strikethrough, font/highlight colors, heading and paragraph styles, bullets/numbering, indent/outdent, alignment including justify, hyperlinks, tables, undo/redo, clear formatting, copy/paste, and spellcheck where supported. Add tooltips and keyboard controls.

Use for project descriptions/charters, risk and issue narratives and responses, action descriptions, meeting notes, decisions, executive summaries, lessons learned, closure and report narratives. Keep IDs, dates, owners, statuses, priorities and numbers structured for filtering and analytics. Sanitize stored content, prevent script injection, preserve formatting through save/load/export, provide autosave or unsaved-change protection and permission-aware read-only views.

5. INITIATION

Subsections: Project Intake, SIR Intake, Charter, Project Information, Stakeholders, Kickoff, Initial Risks, Authorization.

Fields: project ID/name, customer, program, portfolio, manager, sponsor, description, justification, objectives, scope, start/target dates, status, priority. Provide configurable charter and kickoff templates, stakeholder roles, initial risk register and authorization status/history. Do not implement legally binding e-signatures without approval. Outputs: intake, charter, stakeholder register, kickoff record, initial risks and authorization record.

6. PLANNING

Subsections: Scope, WBS, Schedule Planning, Resource Planning, Risk Management Plan, Communications Plan, Quality Management, Change Management Plan, Project Baseline. Project managers choose applicable sections; templates are configurable and optional. Planning shares records with Schedule. Baseline approval preserves version, approver, date, description and immutable schedule snapshot.

7. EXECUTION AND REGISTERS

Subsections: Overview, Risks, Issues, Action Items, Milestones, Change Requests, Decisions, Meeting Notes. All registers support add/edit/archive, search/sort/filter/export, owners, statuses, attachments subject to policy, comments, change history and rich-text narratives.

Risk: number, description, probability, impact, severity, owner, response, status, ECD, comments.

Issue: number, description, severity, owner, resolution response, status, ECD, comments.

Action: number, description, owner, priority, due date, status, completion date, comments.

Milestone: ID, name, description, owner, baseline/forecast/actual dates, status, variance, comments.

Decision: number, description, owner, date, approval authority, status, impact, supporting documents.

Change request: number, description, requestor, submitted date, impact, cost/schedule impact, approval status, decision date.

Meeting notes: title, date, participants, agenda, rich-text discussion, decisions, actions and follow-ups. Create actions/decisions from notes without duplicate entry. Schedule milestones and Execution milestones must refer to the same records; Reporting reads shared registers.

8. PROJECT SCHEDULE: CORE PRODUCT

Build a real scheduling application with one authoritative scheduling engine shared by grid, Gantt, dashboards and reports.

Views: Grid, Gantt, Calendar, Milestone, Kanban, Critical Path and Portfolio Timeline.

Grid: create/edit/delete/duplicate tasks; insert above/below; move, copy/paste, multi-select, indent/outdent, parent-child hierarchy, collapse/expand, resize/reorder/freeze/hide columns, sort/filter/search, conditional formatting, undo/redo, keyboard navigation, autosave and Excel import/export.

Columns: Task ID, WBS, Task Name, Assigned To, Start, Finish, Duration, Predecessors, Successors, % Complete, Status, Priority, Milestone, Baseline Start/Finish, Actual Start/Finish, Variance, Notes. Administrator-defined typed custom fields.

Dependencies: FS, SS, FF, SF, positive/negative lag, configurable work calendars, holidays and nonworking days. Validate invalid/missing predecessors and prevent cycles. Clearly define manual versus automatic scheduling and parent rollups.

Engine: date/duration calculations, dependency propagation, milestone handling, schedule variance, critical path, early/late start and finish, total float. Preserve approved baselines and support multiple named baseline snapshots with approver/date/version.

Gantt: task bars, milestones, links, hierarchy, critical path, baselines, progress, today and forecast dates; day/week/month/quarter zoom. Two-way synchronized edits use the same engine.

Schedule health: totals, completed/in progress/overdue, upcoming milestones, critical tasks, variance, unassigned tasks, projected finish.

History: field, old/new value, actor, timestamp and reason if required. Templates: network implementation, infrastructure deployment, migration, site installation, cutover and closure.

Import: preview and validate dates, duplicate IDs, predecessors, cycles and unsupported fields before commit. Do not claim native Microsoft Project compatibility unless actually implemented and tested.

Automated golden tests must cover four dependency types, lag, holidays, parent rollups, milestones, critical path, baseline variance, cycles, invalid dates and recalculation. Do not mark complete until critical tests pass.

9. REPORTING

Reports: Executive Status, Detailed Status, Milestones, Risk/Issue, Actions, Schedule Performance, Portfolio, Closure, Benefits Realization.

Report builder: selectable and reorderable sections including executive summary, overview, health, accomplishments, upcoming work, schedule, milestones, risks, issues, actions, decisions, changes, resources, finances if available, and management attention. Save templates, preview, edit narrative and generate Word/PDF; Excel when appropriate; PowerPoint later.

AI report drafting is disabled until approved. It must use authorized current records, avoid fabricated facts, flag missing data, support source traceability, and require human review before publication. Store report versions, generation timestamps and audit history.

10. PORTFOLIO

Hierarchy: Portfolio > Program > Project > Tasks. Dashboard: active project counts, health/status, milestones due/overdue, critical issues, open risks, schedule performance, PMs, resource assignments and forecast completions. Filters: customer, program, portfolio, PM, status, type, business unit and dates. Interactive charts, drill-down, portfolio timeline and export. Enforce data-level access controls in backend queries.

11. CLOSURE

Subsections: Completion Checklist, Customer Acceptance, Final Deliverables, Lessons Learned, Closure Report, Benefits Realization. Configurable templates. Track outstanding deliverables, final risks/issues, approval and closure date. Benefits tracking for at least 2–3 months: KPI, baseline, target, actual, measurement date, owner, status and comments. Respect retention policy.

12. PM ACRONYMS

Searchable, alphabetized, categorized reference with acronym, full term, definition, category, related terms and reference link. Only authorized admins modify shared definitions. Seed reviewable entries for PM, PMO, PPM, WBS, SOW, SIR, RAID, RACI, KPI, ECD, EAC, ETC, CPM, SPI, CPI and UAT. Allow Lumen-specific terminology without code changes.

13. ROLES AND SECURITY

Roles: System Administrator, Portfolio Administrator, Program Manager, Project Manager, Project Contributor, Read-Only User. Scope permissions to authorized portfolios/projects. Entra ID SSO, least privilege, backend authorization on every operation, audit trails, input validation, encryption in transit/at rest, secure secrets, dependency scans, monitoring, backup/recovery and secure sessions. Never trust hidden UI controls as security. Use synthetic data until approved; production requires enterprise review.

14. USER EXPERIENCE AND PERFORMANCE

Clean professional interface, responsive layout, consistent typography, readable grids and clear errors. Target WCAG 2.2 AA: keyboard navigation, focus indicators, contrast, screen readers, labeled forms. Design for 200+ registered users; define concurrency separately and load-test realistic workloads. Virtualize/paginate large grids. Persist permitted user preferences for views, columns, dashboard, notifications, filters and reports.

15. DATA MODEL

Use normalized PostgreSQL entities: Users, Roles, Permissions, Portfolios, Programs, Projects, ProjectMemberships, ProjectTemplates, ProjectSections, Tasks, TaskDependencies, TaskAssignments, Milestones, ScheduleBaselines, ProjectCalendars, Risks, Issues, ActionItems, Decisions, ChangeRequests, MeetingNotes, Stakeholders, Documents, Reports, ReportTemplates, Benefits, KPIs, Acronyms, AuditEvents, Notifications, ApplicationSettings and AboutPageAssets. Stable IDs, foreign keys, indexes, migrations, timestamps, ownership, archive/soft-delete where appropriate and referential integrity. One project ID across all modules; avoid duplicate milestone and project records.

16. AI READINESS

Design an AI service boundary but do not invoke unapproved external models. Initial approved use cases: executive drafts, status/risk/issue/action/milestone summaries. Future: schedule risks, portfolio insights, lessons learned, forecasts, natural-language queries. Enforce user permissions and project isolation, provide source references, identify missing data, log appropriate activity and require human approval for consequential outputs.

17. QUALITY AND DEFINITION OF DONE

Use modular, maintainable code, tests and documentation. Include unit, integration, API, schedule engine, end-to-end, accessibility, security and performance tests; CI builds/tests but no automatic production deployment. Maintain README, architecture, setup, environment configuration, schema, API, tests, deployment, limitations and backlog.

A feature is done only when implemented, builds, relevant tests pass, authorization works, errors are handled, documentation updated and acceptance criteria met. Never pass off static mockups as functional features.

18. DEVELOPMENT PHASES

Phase 1: framework and navigation.

Phase 2: database, authentication, project foundation.

Phase 3: About, Initiation, Planning.

Phase 4: schedule grid and core engine.

Phase 5: advanced scheduling and Gantt.

Phase 6: Execution registers.

Phase 7: Reporting.

Phase 8: Portfolio.

Phase 9: Closure and benefits.

Phase 10: Acronyms/resources.

Phase 11: approved AI integration.

Phase 12: enterprise hardening/testing/deployment preparation.

At each phase report completed functions, changed files, tests, limitations, decisions and next recommendation. Await authorization before the next major phase.

19. INITIAL AGENT ASSIGNMENT: PHASE 1 ONLY

Read this specification and inspect the repository. Recommend architecture, scaffold frontend/backend, configure development environment, implement all nine menu routes, persistent project-selector interface, project home dashboard shell, About page and replaceable image component, reusable page/form and rich-text editor components, initial tests and setup docs. Use a labeled temporary image asset if no suitable approved/generated asset is supplied; never imply fictional people are actual employees. Other modules may have honest page shells only.

At completion provide implementation summary, architecture decisions, repository structure, completed features, tests executed/results, known limitations and next steps. STOP after Phase 1; do not start Phase 2 without explicit approval.

