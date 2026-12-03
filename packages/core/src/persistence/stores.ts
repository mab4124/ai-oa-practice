import type { ExecutionResult, SuiteName } from '../execution/results';
import { normalizeForCompare } from '../shared/paths';
import type { Language, Session, SessionFinalResult, SessionStatus, SessionType } from '../shared/types';
import type { OaPracticeDatabase, Row } from './database';

export const AI_EVENT_KINDS = [
  'chat',
  'repository-explanation',
  'code-explanation',
  'navigation',
  'debugging',
  'test-failure',
  'code-review',
  'hint',
] as const;
export type AiEventKind = (typeof AI_EVENT_KINDS)[number];

export interface AiEvent {
  id: number;
  sessionId: string;
  kind: AiEventKind;
  hintLevel?: number;
  model: string;
  durationMs?: number;
  rejected: boolean;
  createdAt: string;
}

export interface TestRunRecord {
  id: number;
  sessionId: string;
  kind: 'visible' | 'submission';
  startedAt: string;
  durationMs: number;
  status: string;
  passed: number;
  failed: number;
  total: number;
  result: ExecutionResult;
}

export interface TestRunSummary {
  id: number;
  kind: 'visible' | 'submission';
  startedAt: string;
  durationMs: number;
  status: string;
  passed: number;
  failed: number;
  total: number;
}

export interface SubmissionRecord<TReport = unknown> {
  id: number;
  sessionId: string;
  submittedAt: string;
  score: number;
  passed: boolean;
  report: TReport;
}

function str(row: Row, key: string): string {
  return String(row[key] ?? '');
}

function optStr(row: Row, key: string): string | undefined {
  const value = row[key];
  return value === null || value === undefined ? undefined : String(value);
}

function num(row: Row, key: string): number {
  return Number(row[key] ?? 0);
}

function optNum(row: Row, key: string): number | undefined {
  const value = row[key];
  return value === null || value === undefined ? undefined : Number(value);
}

function parseJson<T>(text: string | undefined, fallback: T): T {
  if (!text) return fallback;
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

function toSession(row: Row): Session {
  return {
    id: str(row, 'id'),
    challengeId: str(row, 'challenge_id'),
    challengeTitle: str(row, 'challenge_title'),
    language: str(row, 'language') as Language,
    workspacePath: str(row, 'workspace_path'),
    type: str(row, 'session_type') as SessionType,
    aiEnabled: num(row, 'ai_enabled') === 1,
    status: str(row, 'status') as SessionStatus,
    startedAt: str(row, 'started_at'),
    lastModifiedAt: str(row, 'last_modified_at'),
    submittedAt: optStr(row, 'submitted_at'),
    durationSeconds: optNum(row, 'duration_seconds'),
    changedFiles: parseJson<string[]>(optStr(row, 'changed_files'), []),
    finalResult: parseJson<SessionFinalResult | undefined>(optStr(row, 'final_result'), undefined),
  };
}

export class SessionStore {
  constructor(private readonly db: OaPracticeDatabase) {}

  insert(session: Session): void {
    this.db.run(
      `INSERT INTO sessions (id, challenge_id, challenge_title, language, workspace_path, workspace_key, session_type,
         ai_enabled, status, started_at, last_modified_at, submitted_at, duration_seconds, changed_files, final_result)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        session.id,
        session.challengeId,
        session.challengeTitle,
        session.language,
        session.workspacePath,
        normalizeForCompare(session.workspacePath),
        session.type,
        session.aiEnabled ? 1 : 0,
        session.status,
        session.startedAt,
        session.lastModifiedAt,
        session.submittedAt ?? null,
        session.durationSeconds ?? null,
        JSON.stringify(session.changedFiles),
        session.finalResult ? JSON.stringify(session.finalResult) : null,
      ],
    );
  }

  get(id: string): Session | undefined {
    const row = this.db.get('SELECT * FROM sessions WHERE id = ?', [id]);
    return row ? toSession(row) : undefined;
  }

  list(options: { challengeId?: string; status?: SessionStatus; limit?: number } = {}): Session[] {
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (options.challengeId) {
      where.push('challenge_id = ?');
      params.push(options.challengeId);
    }
    if (options.status) {
      where.push('status = ?');
      params.push(options.status);
    }
    params.push(options.limit ?? 200);
    const sql = `SELECT * FROM sessions ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY started_at DESC LIMIT ?`;
    return this.db.all(sql, params).map(toSession);
  }

  /** The most recent session whose workspace is `workspacePath` (or contains it). */
  findByWorkspacePath(workspacePath: string): Session | undefined {
    const key = normalizeForCompare(workspacePath);
    const exact = this.db.get('SELECT * FROM sessions WHERE workspace_key = ? ORDER BY started_at DESC LIMIT 1', [key]);
    if (exact) return toSession(exact);
    // A terminal may be in a sub-directory of the workspace.
    for (const row of this.db.all('SELECT * FROM sessions ORDER BY started_at DESC')) {
      const candidate = str(row, 'workspace_key');
      if (key.startsWith(`${candidate}/`) || key.startsWith(`${candidate}\\`)) return toSession(row);
    }
    return undefined;
  }

  update(id: string, patch: Partial<Pick<Session, 'status' | 'lastModifiedAt' | 'submittedAt' | 'changedFiles' | 'finalResult'>>): void {
    const sets: string[] = [];
    const params: (string | number | null)[] = [];
    if (patch.status !== undefined) {
      sets.push('status = ?');
      params.push(patch.status);
    }
    if (patch.lastModifiedAt !== undefined) {
      sets.push('last_modified_at = ?');
      params.push(patch.lastModifiedAt);
    }
    if (patch.submittedAt !== undefined) {
      sets.push('submitted_at = ?');
      params.push(patch.submittedAt);
    }
    if (patch.changedFiles !== undefined) {
      sets.push('changed_files = ?');
      params.push(JSON.stringify(patch.changedFiles));
    }
    if (patch.finalResult !== undefined) {
      sets.push('final_result = ?');
      params.push(JSON.stringify(patch.finalResult));
    }
    if (sets.length === 0) return;
    params.push(id);
    this.db.run(`UPDATE sessions SET ${sets.join(', ')} WHERE id = ?`, params);
  }

  delete(id: string): void {
    this.db.run('DELETE FROM sessions WHERE id = ?', [id]);
  }
}

export class TestRunStore {
  constructor(private readonly db: OaPracticeDatabase) {}

  insert(sessionId: string, kind: 'visible' | 'submission', result: ExecutionResult): number {
    const { lastInsertRowid } = this.db.run(
      `INSERT INTO test_runs (session_id, kind, started_at, duration_ms, status, passed, failed, total, result_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [sessionId, kind, result.startedAt, result.durationMs, result.status, result.passed, result.failed, result.total, JSON.stringify(result)],
    );
    return lastInsertRowid;
  }

  /** History without the (large) result payloads. */
  history(sessionId: string): TestRunSummary[] {
    return this.db
      .all('SELECT id, kind, started_at, duration_ms, status, passed, failed, total FROM test_runs WHERE session_id = ? ORDER BY id ASC', [sessionId])
      .map((row) => ({
        id: num(row, 'id'),
        kind: str(row, 'kind') as 'visible' | 'submission',
        startedAt: str(row, 'started_at'),
        durationMs: num(row, 'duration_ms'),
        status: str(row, 'status'),
        passed: num(row, 'passed'),
        failed: num(row, 'failed'),
        total: num(row, 'total'),
      }));
  }

  latest(sessionId: string, kind?: 'visible' | 'submission'): TestRunRecord | undefined {
    const row = kind
      ? this.db.get('SELECT * FROM test_runs WHERE session_id = ? AND kind = ? ORDER BY id DESC LIMIT 1', [sessionId, kind])
      : this.db.get('SELECT * FROM test_runs WHERE session_id = ? ORDER BY id DESC LIMIT 1', [sessionId]);
    if (!row) return undefined;
    return {
      id: num(row, 'id'),
      sessionId: str(row, 'session_id'),
      kind: str(row, 'kind') as 'visible' | 'submission',
      startedAt: str(row, 'started_at'),
      durationMs: num(row, 'duration_ms'),
      status: str(row, 'status'),
      passed: num(row, 'passed'),
      failed: num(row, 'failed'),
      total: num(row, 'total'),
      result: JSON.parse(str(row, 'result_json')) as ExecutionResult,
    };
  }

  count(sessionId: string): number {
    return num(this.db.get('SELECT COUNT(*) AS n FROM test_runs WHERE session_id = ?', [sessionId]) ?? {}, 'n');
  }
}

export class SubmissionStore {
  constructor(private readonly db: OaPracticeDatabase) {}

  insert(sessionId: string, submittedAt: string, score: number, passed: boolean, report: unknown): number {
    const { lastInsertRowid } = this.db.run(
      'INSERT INTO submissions (session_id, submitted_at, score, passed, report_json) VALUES (?, ?, ?, ?, ?)',
      [sessionId, submittedAt, score, passed ? 1 : 0, JSON.stringify(report)],
    );
    return lastInsertRowid;
  }

  updateReport(id: number, report: unknown): void {
    this.db.run('UPDATE submissions SET report_json = ? WHERE id = ?', [JSON.stringify(report), id]);
  }

  latest<TReport>(sessionId: string): SubmissionRecord<TReport> | undefined {
    const row = this.db.get('SELECT * FROM submissions WHERE session_id = ? ORDER BY id DESC LIMIT 1', [sessionId]);
    if (!row) return undefined;
    return {
      id: num(row, 'id'),
      sessionId: str(row, 'session_id'),
      submittedAt: str(row, 'submitted_at'),
      score: num(row, 'score'),
      passed: num(row, 'passed') === 1,
      report: JSON.parse(str(row, 'report_json')) as TReport,
    };
  }
}

export interface AiUsageSummary {
  totalInteractions: number;
  hintsRequested: number;
  highestHintLevel: number;
  repositoryExplanations: number;
  codeExplanations: number;
  navigationQueries: number;
  debuggingInteractions: number;
  testFailuresAnalysed: number;
  codeReviews: number;
  freeformQuestions: number;
  rejectedResponses: number;
  models: string[];
  totalInferenceMs: number;
}

export class AiEventStore {
  constructor(private readonly db: OaPracticeDatabase) {}

  record(event: Omit<AiEvent, 'id' | 'createdAt'> & { createdAt?: string }): number {
    const { lastInsertRowid } = this.db.run(
      'INSERT INTO ai_events (session_id, kind, hint_level, model, duration_ms, rejected, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [
        event.sessionId,
        event.kind,
        event.hintLevel ?? null,
        event.model,
        event.durationMs ?? null,
        event.rejected ? 1 : 0,
        event.createdAt ?? new Date().toISOString(),
      ],
    );
    return lastInsertRowid;
  }

  list(sessionId: string): AiEvent[] {
    return this.db.all('SELECT * FROM ai_events WHERE session_id = ? ORDER BY id ASC', [sessionId]).map((row) => ({
      id: num(row, 'id'),
      sessionId: str(row, 'session_id'),
      kind: str(row, 'kind') as AiEventKind,
      hintLevel: optNum(row, 'hint_level'),
      model: str(row, 'model'),
      durationMs: optNum(row, 'duration_ms'),
      rejected: num(row, 'rejected') === 1,
      createdAt: str(row, 'created_at'),
    }));
  }

  /** Highest hint level that was actually delivered in this session (0 when none). */
  highestHintLevel(sessionId: string): number {
    const row = this.db.get("SELECT MAX(hint_level) AS level FROM ai_events WHERE session_id = ? AND kind = 'hint'", [sessionId]);
    return Number(row?.level ?? 0);
  }

  summary(sessionId: string): AiUsageSummary {
    const events = this.list(sessionId);
    const count = (kind: AiEventKind): number => events.filter((e) => e.kind === kind).length;
    const hints = events.filter((e) => e.kind === 'hint');
    return {
      totalInteractions: events.length,
      hintsRequested: hints.length,
      highestHintLevel: hints.reduce((max, e) => Math.max(max, e.hintLevel ?? 0), 0),
      repositoryExplanations: count('repository-explanation'),
      codeExplanations: count('code-explanation'),
      navigationQueries: count('navigation'),
      debuggingInteractions: count('debugging'),
      testFailuresAnalysed: count('test-failure'),
      codeReviews: count('code-review'),
      freeformQuestions: count('chat'),
      rejectedResponses: events.filter((e) => e.rejected).length,
      models: [...new Set(events.map((e) => e.model).filter(Boolean))],
      totalInferenceMs: events.reduce((sum, e) => sum + (e.durationMs ?? 0), 0),
    };
  }
}

export class KeyValueStore {
  constructor(private readonly db: OaPracticeDatabase) {}

  get(key: string): string | undefined {
    const row = this.db.get('SELECT value FROM settings WHERE key = ?', [key]);
    return row ? String(row.value) : undefined;
  }

  set(key: string, value: string): void {
    this.db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [key, value]);
  }

  delete(key: string): void {
    this.db.run('DELETE FROM settings WHERE key = ?', [key]);
  }
}

export type { SuiteName };
