import type { Database } from 'better-sqlite3'

export interface Schema {
  name: string
  up(db: Database): void
  down(db: Database): void
  checksum: string
}

export const migrations: Schema[] = [
  {
    name: '001_meta_and_files',
    up: (db: Database) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS meta (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS files (
          path TEXT PRIMARY KEY,
          hash TEXT NOT NULL,
          size INTEGER,
          mtime REAL,
          status TEXT NOT NULL DEFAULT 'unchanged'
        );
      `)
    },
    down: (db: Database) => {
      db.exec(`DROP TABLE IF EXISTS files; DROP TABLE IF EXISTS meta;`)
    },
    checksum: 'sha256:001_meta_and_files',
  },
  {
    name: '002_symbols_and_routes',
    up: (db: Database) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS symbols (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          file TEXT NOT NULL,
          name TEXT NOT NULL,
          kind TEXT NOT NULL,
          signature TEXT,
          start_line INTEGER,
          end_line INTEGER,
          hash TEXT NOT NULL,
          source TEXT NOT NULL DEFAULT 'parser',
          FOREIGN KEY (file) REFERENCES files(path) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS routes (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          method TEXT NOT NULL,
          path TEXT NOT NULL,
          file TEXT NOT NULL,
          handler TEXT,
          auth TEXT NOT NULL DEFAULT 'unknown',
          line INTEGER,
          source TEXT NOT NULL DEFAULT 'parser',
          FOREIGN KEY (file) REFERENCES files(path) ON DELETE CASCADE
        );
      `)
    },
    down: (db: Database) => {
      db.exec(`DROP TABLE IF EXISTS routes; DROP TABLE IF EXISTS symbols;`)
    },
    checksum: 'sha256:002_symbols_and_routes',
  },
  {
    name: '003_models_and_env_and_auth',
    up: (db: Database) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS models (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL,
          file TEXT NOT NULL,
          tables TEXT,
          columns TEXT,
          tenant_key TEXT,
          source TEXT NOT NULL DEFAULT 'parser',
          FOREIGN KEY (file) REFERENCES files(path) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS env_vars (
          name TEXT PRIMARY KEY,
          file TEXT,
          usage TEXT,
          line INTEGER,
          source TEXT NOT NULL DEFAULT 'parser'
        );

        CREATE TABLE IF NOT EXISTS auth_signals (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          type TEXT NOT NULL,
          name TEXT NOT NULL,
          file TEXT NOT NULL,
          line INTEGER,
          auth_level TEXT NOT NULL DEFAULT 'unknown',
          source TEXT NOT NULL DEFAULT 'parser',
          FOREIGN KEY (file) REFERENCES files(path) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS edges (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          from_file TEXT NOT NULL,
          to_file TEXT NOT NULL,
          kind TEXT NOT NULL,
          source TEXT NOT NULL DEFAULT 'parser',
          FOREIGN KEY (from_file) REFERENCES files(path) ON DELETE CASCADE
        );
      `)
    },
    down: (db: Database) => {
      db.exec(`
        DROP TABLE IF EXISTS edges;
        DROP TABLE IF EXISTS auth_signals;
        DROP TABLE IF EXISTS env_vars;
        DROP TABLE IF EXISTS models;
      `)
    },
    checksum: 'sha256:003_models_and_env_and_auth',
  },
  {
    name: '004_cards_and_ledger',
    up: (db: Database) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS cards (
          id TEXT PRIMARY KEY,
          type TEXT NOT NULL,
          title TEXT NOT NULL,
          content TEXT NOT NULL,
          hash TEXT NOT NULL,
          last_generated INTEGER,
          source TEXT NOT NULL DEFAULT 'parser',
          confidence REAL NOT NULL DEFAULT 1.0
        );

        CREATE TABLE IF NOT EXISTS ledger (
          id TEXT PRIMARY KEY,
          ts INTEGER NOT NULL,
          branch TEXT NOT NULL,
          [commit] TEXT NOT NULL,
          source TEXT NOT NULL DEFAULT 'parser',
          confidence TEXT NOT NULL DEFAULT 'medium',
          evidence TEXT NOT NULL,
          sourceHash TEXT NOT NULL
        );
      `)
    },
    down: (db: Database) => {
      db.exec(`DROP TABLE IF EXISTS ledger; DROP TABLE IF EXISTS cards;`)
    },
    checksum: 'sha256:004_cards_and_ledger',
  },
  {
    name: '005_multi_agent_jobs_and_claims',
    up: (db: Database) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS jobs (
          id TEXT PRIMARY KEY,
          goal TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'active',
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS job_tasks (
          id TEXT PRIMARY KEY,
          job_id TEXT NOT NULL,
          title TEXT NOT NULL,
          role TEXT DEFAULT 'builder',
          depends_on TEXT DEFAULT '[]',
          files_to_touch TEXT DEFAULT '[]',
          status TEXT NOT NULL DEFAULT 'pending',
          claim_id TEXT,
          FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS claims (
          id TEXT PRIMARY KEY,
          task_id TEXT NOT NULL,
          agent_id TEXT NOT NULL,
          leased_at INTEGER NOT NULL,
          expires_at INTEGER NOT NULL,
          locked_files TEXT DEFAULT '[]',
          FOREIGN KEY (task_id) REFERENCES job_tasks(id) ON DELETE CASCADE
        );
      `)
    },
    down: (db: Database) => {
      db.exec(`
        DROP TABLE IF EXISTS claims;
        DROP TABLE IF EXISTS job_tasks;
        DROP TABLE IF EXISTS jobs;
      `)
    },
    checksum: 'sha256:005_multi_agent_jobs_and_claims',
  },
  {
    name: '006_fts_search',
    up: (db: Database) => {
      db.exec(`
        CREATE VIRTUAL TABLE IF NOT EXISTS fts_content USING fts5(
          title,
          content,
          file,
          type
        );
      `)
    },
    down: (db: Database) => {
      db.exec(`DROP TABLE IF EXISTS fts_content;`)
    },
    checksum: 'sha256:006_fts_search',
  },
  {
    name: '007_3d_graph_and_flows',
    up: (db: Database) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS graph_nodes_3d (
          id TEXT PRIMARY KEY,
          layer TEXT NOT NULL,
          type TEXT NOT NULL,
          label TEXT NOT NULL,
          x REAL NOT NULL,
          y REAL NOT NULL,
          z REAL NOT NULL,
          file TEXT,
          line INTEGER,
          metadata TEXT DEFAULT '{}'
        );

        CREATE TABLE IF NOT EXISTS graph_edges_3d (
          id TEXT PRIMARY KEY,
          from_id TEXT NOT NULL,
          to_id TEXT NOT NULL,
          kind TEXT NOT NULL,
          label TEXT,
          metadata TEXT DEFAULT '{}'
        );

        CREATE TABLE IF NOT EXISTS flow_definitions (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          trigger TEXT NOT NULL,
          file TEXT NOT NULL,
          line INTEGER,
          mermaid_chart TEXT NOT NULL,
          steps_json TEXT NOT NULL
        );
      `)
    },
    down: (db: Database) => {
      db.exec(`
        DROP TABLE IF EXISTS flow_definitions;
        DROP TABLE IF EXISTS graph_edges_3d;
        DROP TABLE IF EXISTS graph_nodes_3d;
      `)
    },
    checksum: 'sha256:007_3d_graph_and_flows',
  },
  {
    name: '008_v1_1_tables',
    up: (db: Database) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS tests (
          id TEXT PRIMARY KEY,
          file TEXT NOT NULL,
          framework TEXT NOT NULL,
          suite_name TEXT,
          test_name TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'discovered',
          target_symbols TEXT DEFAULT '[]',
          target_routes TEXT DEFAULT '[]',
          duration_ms REAL,
          FOREIGN KEY (file) REFERENCES files(path) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS architecture_rules (
          id TEXT PRIMARY KEY,
          rule_id TEXT NOT NULL,
          severity TEXT NOT NULL DEFAULT 'error',
          title TEXT NOT NULL,
          description TEXT,
          pattern_type TEXT NOT NULL,
          spec TEXT NOT NULL DEFAULT '{}',
          exceptions TEXT DEFAULT '[]'
        );

        CREATE TABLE IF NOT EXISTS runtime_observations (
          id TEXT PRIMARY KEY,
          trace_id TEXT NOT NULL,
          caller TEXT NOT NULL,
          callee TEXT NOT NULL,
          latency_ms REAL,
          status_code INTEGER,
          error_rate REAL,
          observed_at TEXT NOT NULL,
          environment TEXT NOT NULL
        );
      `)
      try {
        db.exec(`ALTER TABLE edges ADD COLUMN evidence TEXT DEFAULT '[]';`)
      } catch {
        // column may exist
      }
      try {
        db.exec(`ALTER TABLE edges ADD COLUMN confidence REAL DEFAULT 1.0;`)
      } catch {
        // column may exist
      }
    },
    down: (db: Database) => {
      db.exec(`
        DROP TABLE IF EXISTS runtime_observations;
        DROP TABLE IF EXISTS architecture_rules;
        DROP TABLE IF EXISTS tests;
      `)
    },
    checksum: 'sha256:008_v1_1_tables',
  },
  {
    name: '009_v1_2_fullstack_tables',
    up: (db: Database) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS fullstack_nodes (
          id TEXT PRIMARY KEY,
          kind TEXT NOT NULL,
          domain TEXT NOT NULL,
          name TEXT,
          file TEXT,
          metadata TEXT DEFAULT '{}',
          source TEXT NOT NULL DEFAULT 'parsed'
        );

        CREATE TABLE IF NOT EXISTS incidents (
          id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          severity TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'open',
          detected_at TEXT NOT NULL,
          affected_services TEXT DEFAULT '[]',
          root_cause_commit TEXT
        );

        CREATE TABLE IF NOT EXISTS reality_evidence (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          target_id TEXT NOT NULL,
          layer TEXT NOT NULL,
          environment TEXT NOT NULL,
          provenance TEXT NOT NULL,
          confidence REAL DEFAULT 1.0,
          raw_data TEXT DEFAULT '{}',
          recorded_at TEXT NOT NULL
        );
      `)
      try {
        db.exec(`ALTER TABLE edges ADD COLUMN reality_layer TEXT DEFAULT 'declared';`)
      } catch {
        // column may already exist
      }
      try {
        db.exec(`ALTER TABLE edges ADD COLUMN environment TEXT DEFAULT 'all';`)
      } catch {
        // column may already exist
      }
    },
    down: (db: Database) => {
      db.exec(`
        DROP TABLE IF EXISTS reality_evidence;
        DROP TABLE IF EXISTS incidents;
        DROP TABLE IF EXISTS fullstack_nodes;
      `)
    },
    checksum: 'sha256:009_v1_2_fullstack_tables',
  },
  {
    name: '010_relax_edges_foreign_key',
    up: (db: Database) => {
      try {
        db.exec(`
          CREATE TABLE IF NOT EXISTS edges_new (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            from_file TEXT NOT NULL,
            to_file TEXT NOT NULL,
            kind TEXT NOT NULL,
            source TEXT NOT NULL DEFAULT 'parser',
            evidence TEXT DEFAULT '[]',
            confidence REAL DEFAULT 1.0,
            reality_layer TEXT DEFAULT 'declared',
            environment TEXT DEFAULT 'all',
            FOREIGN KEY (from_file) REFERENCES files(path) ON DELETE CASCADE
          );
          INSERT INTO edges_new (id, from_file, to_file, kind, source, evidence, confidence, reality_layer, environment)
            SELECT id, from_file, to_file, kind, source, evidence, confidence, reality_layer, environment FROM edges;
          DROP TABLE edges;
          ALTER TABLE edges_new RENAME TO edges;
        `)
      } catch {
        // Table may already be compliant or fresh
      }
    },
    down: (_db: Database) => {
      // Non-destructive fallback
    },
    checksum: 'sha256:010_relax_edges_foreign_key',
  },
]