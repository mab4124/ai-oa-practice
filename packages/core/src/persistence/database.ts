import * as fs from 'node:fs';
import * as path from 'node:path';
import sqlite from 'node-sqlite3-wasm';
import { OaPracticeError } from '../shared/errors';

/**
 * SQLite access for AI OA Practice.
 *
 * Driver choice: `node-sqlite3-wasm` is SQLite compiled to WebAssembly with a Node.js file
 * system VFS. It needs no native addon, so the same build works in plain Node (CLI, tests)
 * and in the VS Code extension host regardless of the Electron ABI. Its only packaging
 * requirement is that `node-sqlite3-wasm.wasm` sits next to the bundled JavaScript.
 *
 * The VFS implements locking with a `<database>.lock` directory. If a process dies while
 * holding it the directory is left behind, so we clear locks that are clearly stale.
 */

type BindValue = string | number | bigint | boolean | null | Uint8Array;
export type Row = Record<string, unknown>;

const STALE_LOCK_MS = 15_000;
const BUSY_RETRIES = 40;
const BUSY_SLEEP_MS = 50;

interface Migration {
  version: number;
  name: string;
  sql: string;
}

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'initial schema',
    sql: `
      CREATE TABLE sessions (
        id TEXT PRIMARY KEY,
        challenge_id TEXT NOT NULL,
        challenge_title TEXT NOT NULL,
        language TEXT NOT NULL,
        workspace_path TEXT NOT NULL,
        workspace_key TEXT NOT NULL,
        session_type TEXT NOT NULL,
        ai_enabled INTEGER NOT NULL,
        status TEXT NOT NULL,
        started_at TEXT NOT NULL,
        last_modified_at TEXT NOT NULL,
        submitted_at TEXT,
        duration_seconds INTEGER,
        changed_files TEXT NOT NULL DEFAULT '[]',
        final_result TEXT
      );
      CREATE INDEX idx_sessions_workspace ON sessions(workspace_key);
      CREATE INDEX idx_sessions_started ON sessions(started_at);

      CREATE TABLE test_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        started_at TEXT NOT NULL,
        duration_ms INTEGER NOT NULL,
        status TEXT NOT NULL,
        passed INTEGER NOT NULL,
        failed INTEGER NOT NULL,
        total INTEGER NOT NULL,
        result_json TEXT NOT NULL
      );
      CREATE INDEX idx_test_runs_session ON test_runs(session_id, id);

      CREATE TABLE submissions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        submitted_at TEXT NOT NULL,
        score REAL NOT NULL,
        passed INTEGER NOT NULL,
        report_json TEXT NOT NULL
      );
      CREATE INDEX idx_submissions_session ON submissions(session_id, id);

      CREATE TABLE ai_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        hint_level INTEGER,
        model TEXT NOT NULL,
        duration_ms INTEGER,
        rejected INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      CREATE INDEX idx_ai_events_session ON ai_events(session_id, id);

      CREATE TABLE settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `,
  },
];

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function isBusy(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /busy|locked/i.test(message);
}

export class OaPracticeDatabase {
  private db: InstanceType<typeof sqlite.Database>;
  readonly file: string;

  private constructor(file: string, db: InstanceType<typeof sqlite.Database>) {
    this.file = file;
    this.db = db;
  }

  /** Open (creating if needed) the database at `file` and bring its schema up to date. */
  static open(file: string): OaPracticeDatabase {
    if (file !== ':memory:') {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      OaPracticeDatabase.clearStaleLock(file);
    }
    let db: InstanceType<typeof sqlite.Database>;
    try {
      db = new sqlite.Database(file === ':memory:' ? undefined : file);
    } catch (error) {
      throw new OaPracticeError('DATABASE_ERROR', `Could not open the AI OA Practice database at ${file}.`, {
        cause: error,
        hint: 'Check that the data directory is writable, or set a different one with OA_PRACTICE_HOME.',
      });
    }
    const instance = new OaPracticeDatabase(file, db);
    instance.exec('PRAGMA foreign_keys = ON');
    instance.migrate();
    return instance;
  }

  private static clearStaleLock(file: string): void {
    const lockDir = `${file}.lock`;
    try {
      const stat = fs.statSync(lockDir);
      if (Date.now() - stat.mtimeMs > STALE_LOCK_MS) fs.rmdirSync(lockDir);
    } catch {
      // No lock directory, or another process removed it first.
    }
  }

  private withRetry<T>(action: () => T): T {
    let lastError: unknown;
    for (let attempt = 0; attempt < BUSY_RETRIES; attempt++) {
      try {
        return action();
      } catch (error) {
        if (!isBusy(error)) {
          throw new OaPracticeError('DATABASE_ERROR', `Database operation failed: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
        }
        lastError = error;
        if (this.file !== ':memory:') OaPracticeDatabase.clearStaleLock(this.file);
        sleepSync(BUSY_SLEEP_MS);
      }
    }
    throw new OaPracticeError('DATABASE_ERROR', 'The AI OA Practice database is locked by another process.', {
      cause: lastError,
      hint: 'Close other AI OA Practice windows or CLI commands and try again.',
    });
  }

  exec(sql: string): void {
    this.withRetry(() => this.db.exec(sql));
  }

  run(sql: string, params: BindValue[] = []): { changes: number; lastInsertRowid: number } {
    const result = this.withRetry(() => this.db.run(sql, params));
    return { changes: result.changes, lastInsertRowid: Number(result.lastInsertRowid) };
  }

  all(sql: string, params: BindValue[] = []): Row[] {
    return this.withRetry(() => this.db.all(sql, params)) as Row[];
  }

  get(sql: string, params: BindValue[] = []): Row | undefined {
    return (this.withRetry(() => this.db.get(sql, params)) as Row | null) ?? undefined;
  }

  transaction<T>(action: () => T): T {
    this.exec('BEGIN IMMEDIATE');
    try {
      const result = action();
      this.exec('COMMIT');
      return result;
    } catch (error) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // Nothing to roll back.
      }
      throw error;
    }
  }

  /** Apply pending migrations. Safe to call repeatedly. Returns the versions applied now. */
  migrate(): number[] {
    this.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    )`);
    const applied = new Set(this.all('SELECT version FROM schema_migrations').map((r) => Number(r.version)));
    const appliedNow: number[] = [];
    for (const migration of MIGRATIONS) {
      if (applied.has(migration.version)) continue;
      this.transaction(() => {
        this.db.exec(migration.sql);
        this.db.run('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)', [
          migration.version,
          migration.name,
          new Date().toISOString(),
        ]);
      });
      appliedNow.push(migration.version);
    }
    return appliedNow;
  }

  schemaVersion(): number {
    const row = this.get('SELECT MAX(version) AS v FROM schema_migrations');
    return Number(row?.v ?? 0);
  }

  close(): void {
    if (this.db.isOpen) this.db.close();
  }
}
