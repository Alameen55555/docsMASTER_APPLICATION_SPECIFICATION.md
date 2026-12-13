import { acronymSeedSql } from "./acronymSeed.js";
export interface Db {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
}

export const ROLES = [
  "System Administrator",
  "Portfolio Administrator",
  "Program Manager",
  "Project Manager",
  "Project Contributor",
  "Read-Only User",
] as const;
export type RoleName = (typeof ROLES)[number];

// Ordered, append-only migrations. Never edit an applied migration; add a new one.
export const MIGRATIONS: { id: string; sql: string[] }[] = [
  {
    id: "001_foundation",
    sql: [
      `CREATE TABLE roles (id SERIAL PRIMARY KEY, name TEXT NOT NULL UNIQUE)`,
      `CREATE TABLE users (
        id SERIAL PRIMARY KEY,
        entra_oid TEXT UNIQUE,
        email TEXT NOT NULL UNIQUE,
        display_name TEXT NOT NULL,
        role_id INTEGER NOT NULL REFERENCES roles(id),
        active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMP NOT NULL DEFAULT now(),
        updated_at TIMESTAMP NOT NULL DEFAULT now()
      )`,
      `CREATE TABLE portfolios (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        created_at TIMESTAMP NOT NULL DEFAULT now()
      )`,
      `CREATE TABLE programs (
        id SERIAL PRIMARY KEY,
        portfolio_id INTEGER NOT NULL REFERENCES portfolios(id),
        name TEXT NOT NULL,
        created_at TIMESTAMP NOT NULL DEFAULT now()
      )`,
      `CREATE TABLE projects (
        id SERIAL PRIMARY KEY,
        program_id INTEGER REFERENCES programs(id),
        name TEXT NOT NULL,
        customer TEXT NOT NULL DEFAULT 'TBD',
        manager_id INTEGER REFERENCES users(id),
        status TEXT NOT NULL DEFAULT 'Initiation',
        health TEXT NOT NULL DEFAULT 'Green',
        progress INTEGER NOT NULL DEFAULT 0,
        created_by INTEGER REFERENCES users(id),
        created_at TIMESTAMP NOT NULL DEFAULT now(),
        updated_at TIMESTAMP NOT NULL DEFAULT now(),
        archived_at TIMESTAMP
      )`,
      `CREATE TABLE project_memberships (
        project_id INTEGER NOT NULL REFERENCES projects(id),
        user_id INTEGER NOT NULL REFERENCES users(id),
        member_role TEXT NOT NULL,
        PRIMARY KEY (project_id, user_id)
      )`,
      `CREATE TABLE audit_events (
        id SERIAL PRIMARY KEY,
        actor_id INTEGER REFERENCES users(id),
        action TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        detail TEXT,
        created_at TIMESTAMP NOT NULL DEFAULT now()
      )`,
      `CREATE INDEX idx_projects_archived ON projects (archived_at)`,
      `CREATE INDEX idx_memberships_user ON project_memberships (user_id)`,
      `CREATE INDEX idx_audit_entity ON audit_events (entity_type, entity_id)`,
    ],
  },
  {
    id: "002_initiation_planning",
    sql: [
      `ALTER TABLE projects ADD COLUMN sponsor TEXT`,
      `ALTER TABLE projects ADD COLUMN priority TEXT`,
      `ALTER TABLE projects ADD COLUMN start_date TEXT`,
      `ALTER TABLE projects ADD COLUMN target_date TEXT`,
      `ALTER TABLE projects ADD COLUMN program_name TEXT`,
      `ALTER TABLE projects ADD COLUMN portfolio_name TEXT`,
      `ALTER TABLE projects ADD COLUMN description TEXT`,
      `ALTER TABLE projects ADD COLUMN justification TEXT`,
      `ALTER TABLE projects ADD COLUMN objectives TEXT`,
      `ALTER TABLE projects ADD COLUMN scope TEXT`,
      `CREATE TABLE application_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TIMESTAMP)`,
      `CREATE TABLE about_page_assets (
        asset_key TEXT PRIMARY KEY,
        state TEXT NOT NULL,
        content_type TEXT,
        data_base64 TEXT,
        updated_by INTEGER REFERENCES users(id),
        updated_at TIMESTAMP
      )`,
      `CREATE TABLE section_templates (section_key TEXT PRIMARY KEY, content TEXT NOT NULL, updated_at TIMESTAMP)`,
      `CREATE TABLE project_sections (
        project_id INTEGER NOT NULL REFERENCES projects(id),
        section_key TEXT NOT NULL,
        content TEXT NOT NULL DEFAULT '',
        enabled BOOLEAN NOT NULL DEFAULT TRUE,
        version INTEGER NOT NULL DEFAULT 1,
        updated_by INTEGER REFERENCES users(id),
        updated_at TIMESTAMP,
        PRIMARY KEY (project_id, section_key)
      )`,
      `CREATE TABLE stakeholders (
        id SERIAL PRIMARY KEY,
        project_id INTEGER NOT NULL REFERENCES projects(id),
        name TEXT NOT NULL,
        role TEXT NOT NULL,
        organization TEXT,
        email TEXT,
        influence TEXT,
        notes TEXT,
        created_at TIMESTAMP NOT NULL DEFAULT now(),
        archived_at TIMESTAMP
      )`,
      `CREATE TABLE authorization_records (
        id SERIAL PRIMARY KEY,
        project_id INTEGER NOT NULL REFERENCES projects(id),
        status TEXT NOT NULL,
        note TEXT,
        decided_by INTEGER REFERENCES users(id),
        decided_at TIMESTAMP NOT NULL DEFAULT now()
      )`,
      `CREATE TABLE project_baselines (
        id SERIAL PRIMARY KEY,
        project_id INTEGER NOT NULL REFERENCES projects(id),
        version INTEGER NOT NULL,
        name TEXT NOT NULL,
        description TEXT,
        approved_by INTEGER REFERENCES users(id),
        approved_at TIMESTAMP NOT NULL DEFAULT now(),
        snapshot TEXT NOT NULL,
        UNIQUE (project_id, version)
      )`,
      `CREATE INDEX idx_stakeholders_project ON stakeholders (project_id)`,
      `CREATE INDEX idx_auth_records_project ON authorization_records (project_id)`,
    ],
  },
  {
    // Only schedule INPUTS are stored. Dates, float and criticality are computed on read by engine.ts.
    id: "003_schedule",
    sql: [
      `CREATE TABLE project_calendars (
        project_id INTEGER PRIMARY KEY REFERENCES projects(id),
        workdays TEXT NOT NULL,
        updated_at TIMESTAMP NOT NULL DEFAULT now()
      )`,
      `CREATE TABLE calendar_holidays (
        id SERIAL PRIMARY KEY,
        project_id INTEGER NOT NULL REFERENCES projects(id),
        day TEXT NOT NULL
      )`,
      `CREATE TABLE tasks (
        id SERIAL PRIMARY KEY,
        project_id INTEGER NOT NULL REFERENCES projects(id),
        task_no INTEGER NOT NULL,
        parent_no INTEGER,
        position INTEGER NOT NULL,
        name TEXT NOT NULL,
        duration INTEGER NOT NULL DEFAULT 1,
        start_date TEXT,
        mode TEXT NOT NULL DEFAULT 'auto',
        is_milestone BOOLEAN NOT NULL DEFAULT false,
        percent_complete INTEGER NOT NULL DEFAULT 0,
        priority TEXT NOT NULL DEFAULT 'Medium',
        assigned_to TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        created_at TIMESTAMP NOT NULL DEFAULT now(),
        updated_at TIMESTAMP NOT NULL DEFAULT now(),
        archived_at TIMESTAMP
      )`,
      `CREATE TABLE task_dependencies (
        id SERIAL PRIMARY KEY,
        project_id INTEGER NOT NULL REFERENCES projects(id),
        task_no INTEGER NOT NULL,
        predecessor_no INTEGER NOT NULL,
        type TEXT NOT NULL,
        lag INTEGER NOT NULL DEFAULT 0
      )`,
      `CREATE TABLE task_history (
        id SERIAL PRIMARY KEY,
        project_id INTEGER NOT NULL REFERENCES projects(id),
        task_no INTEGER NOT NULL,
        field TEXT NOT NULL,
        old_value TEXT,
        new_value TEXT,
        actor_id INTEGER NOT NULL REFERENCES users(id),
        at TIMESTAMP NOT NULL DEFAULT now()
      )`,
      `CREATE INDEX idx_tasks_project ON tasks (project_id)`,
      `CREATE INDEX idx_task_deps_project ON task_dependencies (project_id)`,
    ],
  },
  {
    id: "004_task_actuals",
    sql: [`ALTER TABLE tasks ADD COLUMN actual_start TEXT`, `ALTER TABLE tasks ADD COLUMN actual_finish TEXT`],
  },
      {
        // One table for risks, issues, actions, decisions, change requests and meeting notes.
        // Kind-specific fields live in `fields` (JSON text) and are validated by registers.ts.
        id: "005_registers",
        sql: [
          `CREATE TABLE register_items (
            id SERIAL PRIMARY KEY,
            project_id INTEGER NOT NULL REFERENCES projects(id),
            kind TEXT NOT NULL,
            item_no INTEGER NOT NULL,
            title TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            owner TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL,
            priority TEXT,
            key_date TEXT,
            fields TEXT NOT NULL DEFAULT '{}',
            created_by INTEGER NOT NULL REFERENCES users(id),
            created_at TIMESTAMP NOT NULL DEFAULT now(),
            updated_at TIMESTAMP NOT NULL DEFAULT now(),
            archived_at TIMESTAMP
          )`,
          `CREATE UNIQUE INDEX idx_register_items_no ON register_items (project_id, kind, item_no)`,
          `CREATE TABLE register_comments (
            id SERIAL PRIMARY KEY,
            item_id INTEGER NOT NULL REFERENCES register_items(id),
            body TEXT NOT NULL,
            author_id INTEGER NOT NULL REFERENCES users(id),
            at TIMESTAMP NOT NULL DEFAULT now()
          )`,
          `CREATE TABLE register_history (
            id SERIAL PRIMARY KEY,
            item_id INTEGER NOT NULL REFERENCES register_items(id),
            field TEXT NOT NULL,
            old_value TEXT,
            new_value TEXT,
            actor_id INTEGER NOT NULL REFERENCES users(id),
            at TIMESTAMP NOT NULL DEFAULT now()
          )`,
        ],
      },
      {
        // Reports are immutable versions: content is frozen (as sanitized HTML sections) when a version is generated.
        id: "006_reports",
        sql: [
          `CREATE TABLE report_templates (
            id SERIAL PRIMARY KEY,
            project_id INTEGER NOT NULL REFERENCES projects(id),
            name TEXT NOT NULL,
            type TEXT NOT NULL,
            sections TEXT NOT NULL,
            created_by INTEGER NOT NULL REFERENCES users(id),
            created_at TIMESTAMP NOT NULL DEFAULT now()
          )`,
          `CREATE TABLE reports (
            id SERIAL PRIMARY KEY,
            project_id INTEGER NOT NULL REFERENCES projects(id),
            report_no INTEGER NOT NULL,
            title TEXT NOT NULL,
            type TEXT NOT NULL,
            created_by INTEGER NOT NULL REFERENCES users(id),
            created_at TIMESTAMP NOT NULL DEFAULT now()
          )`,
          `CREATE UNIQUE INDEX idx_reports_no ON reports (project_id, report_no)`,
          `CREATE TABLE report_versions (
            id SERIAL PRIMARY KEY,
            report_id INTEGER NOT NULL REFERENCES reports(id),
            version INTEGER NOT NULL,
            status TEXT NOT NULL DEFAULT 'Draft',
            sections TEXT NOT NULL,
            generated_by INTEGER NOT NULL REFERENCES users(id),
            generated_at TIMESTAMP NOT NULL DEFAULT now(),
            published_by INTEGER REFERENCES users(id),
            published_at TIMESTAMP
          )`,
          `CREATE UNIQUE INDEX idx_report_versions_no ON report_versions (report_id, version)`,
        ],
      },
      {
        id: "007_closure",
        sql: [
          `CREATE TABLE closure_items (
            id SERIAL PRIMARY KEY,
            project_id INTEGER NOT NULL REFERENCES projects(id),
            kind TEXT NOT NULL,
            item_no INTEGER NOT NULL,
            title TEXT NOT NULL,
            status TEXT NOT NULL,
            owner TEXT NOT NULL DEFAULT '',
            key_date TEXT,
            notes TEXT NOT NULL DEFAULT '',
            detail TEXT NOT NULL DEFAULT '',
            created_by INTEGER NOT NULL REFERENCES users(id),
            updated_at TIMESTAMP NOT NULL DEFAULT now()
          )`,
          `CREATE UNIQUE INDEX idx_closure_items_no ON closure_items (project_id, kind, item_no)`,
          `CREATE TABLE closure_state (
            project_id INTEGER PRIMARY KEY REFERENCES projects(id),
            acceptance_status TEXT NOT NULL DEFAULT 'Not Requested',
            accepted_by TEXT NOT NULL DEFAULT '',
            acceptance_date TEXT,
            acceptance_notes TEXT NOT NULL DEFAULT '',
            closure_date TEXT,
            closed_by INTEGER REFERENCES users(id),
            closed_at TIMESTAMP
          )`,
          `CREATE TABLE benefits (
            id SERIAL PRIMARY KEY,
            project_id INTEGER NOT NULL REFERENCES projects(id),
            benefit_no INTEGER NOT NULL,
            kpi TEXT NOT NULL,
            unit TEXT NOT NULL DEFAULT '',
            baseline DOUBLE PRECISION,
            target DOUBLE PRECISION,
            owner TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'Not Started',
            comments TEXT NOT NULL DEFAULT '',
            created_by INTEGER NOT NULL REFERENCES users(id),
            created_at TIMESTAMP NOT NULL DEFAULT now()
          )`,
          `CREATE UNIQUE INDEX idx_benefits_no ON benefits (project_id, benefit_no)`,
          `CREATE TABLE benefit_measurements (
            id SERIAL PRIMARY KEY,
            benefit_id INTEGER NOT NULL REFERENCES benefits(id),
            measured_on TEXT NOT NULL,
            actual DOUBLE PRECISION NOT NULL,
            comments TEXT NOT NULL DEFAULT '',
            recorded_by INTEGER NOT NULL REFERENCES users(id),
            recorded_at TIMESTAMP NOT NULL DEFAULT now()
          )`,
          `CREATE UNIQUE INDEX idx_benefit_meas_date ON benefit_measurements (benefit_id, measured_on)`,
        ],
      },
      {
        id: "008_acronyms",
        sql: [
          `CREATE TABLE acronyms (
            id SERIAL PRIMARY KEY,
            acronym TEXT NOT NULL,
            full_term TEXT NOT NULL,
            definition TEXT NOT NULL,
            category TEXT NOT NULL,
            related TEXT NOT NULL DEFAULT '[]',
            reference_url TEXT NOT NULL DEFAULT '',
            review_status TEXT NOT NULL DEFAULT 'Seeded - needs review',
            created_by INTEGER REFERENCES users(id),
            updated_at TIMESTAMP NOT NULL DEFAULT now(),
            archived_at TIMESTAMP
          )`,
          ...acronymSeedSql(),
        ],
      },
      {
        id: "009_ai_drafts",
        sql: [
          `CREATE TABLE ai_drafts (
            id SERIAL PRIMARY KEY,
            project_id INTEGER NOT NULL REFERENCES projects(id),
            draft_no INTEGER NOT NULL,
            kind TEXT NOT NULL,
            provider TEXT NOT NULL,
            content TEXT NOT NULL,
            missing TEXT NOT NULL DEFAULT '[]',
            status TEXT NOT NULL DEFAULT 'Draft',
            review_note TEXT NOT NULL DEFAULT '',
            edited BOOLEAN NOT NULL DEFAULT false,
            requested_by INTEGER NOT NULL REFERENCES users(id),
            reviewed_by INTEGER REFERENCES users(id),
            created_at TIMESTAMP NOT NULL DEFAULT now(),
            reviewed_at TIMESTAMP
          )`,
          `CREATE UNIQUE INDEX ai_drafts_no ON ai_drafts (project_id, draft_no)`,
        ],
      },
      {
        id: "010_project_files",
        sql: [
          `CREATE TABLE project_files (
            id SERIAL PRIMARY KEY,
            project_id INTEGER NOT NULL REFERENCES projects(id),
            section TEXT NOT NULL,
            name TEXT NOT NULL,
            size INTEGER NOT NULL,
            content TEXT NOT NULL,
            uploaded_by INTEGER NOT NULL REFERENCES users(id),
            at TIMESTAMP NOT NULL DEFAULT now(),
            deleted_at TIMESTAMP
          )`,
          `CREATE INDEX idx_project_files_section ON project_files (project_id, section)`,
        ],
      },
];

export async function migrate(db: Db) {
  try {
    await db.query(`SELECT 1 FROM schema_migrations LIMIT 1`);
  } catch {
    await db.query(`CREATE TABLE schema_migrations (id TEXT PRIMARY KEY, applied_at TIMESTAMP)`);
  }
  const done = new Set((await db.query<{ id: string }>(`SELECT id FROM schema_migrations`)).rows.map((r) => r.id));
  for (const m of MIGRATIONS) {
    if (done.has(m.id)) continue;
    for (const stmt of m.sql) await db.query(stmt);
    await db.query(`INSERT INTO schema_migrations (id, applied_at) VALUES ($1, now())`, [m.id]);
  }
  for (const name of ROLES) {
    await db.query(`INSERT INTO roles (name) SELECT $1 WHERE NOT EXISTS (SELECT 1 FROM roles WHERE name = $1)`, [name]);
  }
}
