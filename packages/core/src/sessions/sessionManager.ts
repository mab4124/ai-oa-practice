import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs';
import { OaPracticeError } from '../shared/errors';
import type { SessionStore } from '../persistence/stores';
import type { Challenge, Session, SessionFinalResult, SessionType } from '../shared/types';
import type { WorkspaceManager } from '../workspace/workspaceManager';

export interface StartSessionOptions {
  type: SessionType;
  /**
   * Whether the AI tutor may be used. Practice sessions default to true; timed sessions
   * default to false (an unaided simulation). The choice is stored and never changed.
   */
  aiEnabled?: boolean;
  /** Timed sessions only. Defaults to the challenge's estimated duration. */
  durationMinutes?: number;
}

export interface TimerState {
  timed: boolean;
  /** Seconds left; negative once the limit has passed. Undefined for untimed sessions. */
  remainingSeconds?: number;
  elapsedSeconds: number;
  expired: boolean;
  /** Present for timed sessions: when the countdown reaches zero. */
  deadline?: string;
}

export type Clock = () => Date;

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatDuration(totalSeconds: number): string {
  const sign = totalSeconds < 0 ? '-' : '';
  const s = Math.abs(Math.trunc(totalSeconds));
  const hours = Math.floor(s / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  const seconds = s % 60;
  return hours > 0 ? `${sign}${hours}:${pad(minutes)}:${pad(seconds)}` : `${sign}${pad(minutes)}:${pad(seconds)}`;
}

/**
 * Timer state is derived purely from stored wall-clock timestamps, so it is correct after
 * VS Code restarts, sleeps, or a crash - nothing depends on an in-process interval.
 */
export function computeTimer(session: Session, now: Date): TimerState {
  const started = Date.parse(session.startedAt);
  const end = session.submittedAt ? Date.parse(session.submittedAt) : now.getTime();
  const elapsedSeconds = Math.max(0, Math.floor((end - started) / 1000));
  if (session.type !== 'timed' || session.durationSeconds === undefined) {
    return { timed: false, elapsedSeconds, expired: false };
  }
  const remainingSeconds = session.durationSeconds - elapsedSeconds;
  return {
    timed: true,
    remainingSeconds,
    elapsedSeconds,
    expired: remainingSeconds <= 0,
    deadline: new Date(started + session.durationSeconds * 1000).toISOString(),
  };
}

/** Seconds left at which a timed assessment warns the candidate, largest first. */
export const TIMER_WARNING_SECONDS = [600, 300] as const;

export interface TimerWarning {
  /** The threshold that was crossed (seconds). */
  threshold: number;
  /** Whole minutes left, rounded up, for the message. */
  minutesLeft: number;
  message: string;
}

/**
 * Decide whether a timed session should warn now. `shown` holds the thresholds already
 * warned about; the result's `shown` is the updated list to store. When several thresholds
 * were crossed at once (for example after VS Code was closed), only the most urgent one is
 * shown. A threshold at or above the session's full duration never fires, so a 5-minute
 * assessment does not start with a "5 minutes left" warning.
 */
export function timerWarning(session: Session, timer: TimerState, shown: readonly number[]): { warning?: TimerWarning; shown: number[] } {
  const next = [...shown];
  if (session.status !== 'active' || !timer.timed || timer.remainingSeconds === undefined || session.durationSeconds === undefined) return { shown: next };
  const remaining = timer.remainingSeconds;
  if (remaining <= 0) return { shown: next };
  const crossed = TIMER_WARNING_SECONDS.filter((t) => t < session.durationSeconds! && remaining <= t && !next.includes(t));
  if (crossed.length === 0) return { shown: next };
  next.push(...crossed);
  const threshold = Math.min(...crossed);
  const minutesLeft = Math.max(1, Math.ceil(remaining / 60));
  const message = `${minutesLeft} minute${minutesLeft === 1 ? '' : 's'} left in this timed assessment. Run the tests and make sure your work is saved before time runs out.`;
  return { warning: { threshold, minutesLeft, message }, shown: next };
}

export class SessionManager {
  constructor(
    private readonly store: SessionStore,
    private readonly workspaces: WorkspaceManager,
    private readonly clock: Clock = () => new Date(),
  ) {}

  private newId(challenge: Challenge, now: Date): string {
    const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
    return `${challenge.id}-${stamp}-${randomBytes(2).toString('hex')}`;
  }

  /** Create a session and its isolated workspace copy. */
  async start(challenge: Challenge, options: StartSessionOptions): Promise<Session> {
    if (options.durationMinutes !== undefined && (!Number.isFinite(options.durationMinutes) || options.durationMinutes < 1 || options.durationMinutes > 24 * 60)) {
      throw new OaPracticeError('INVALID_INPUT', 'The duration must be between 1 minute and 24 hours.');
    }
    const now = this.clock();
    const id = this.newId(challenge, now);
    const workspacePath = await this.workspaces.create(challenge, id);
    const timed = options.type === 'timed';
    const session: Session = {
      id,
      challengeId: challenge.id,
      challengeTitle: challenge.title,
      language: challenge.language,
      workspacePath,
      type: options.type,
      aiEnabled: options.aiEnabled ?? !timed,
      status: 'active',
      startedAt: now.toISOString(),
      lastModifiedAt: now.toISOString(),
      durationSeconds: timed ? Math.round((options.durationMinutes ?? challenge.estimatedMinutes) * 60) : undefined,
      changedFiles: [],
    };
    try {
      this.store.insert(session);
    } catch (error) {
      this.workspaces.remove(workspacePath);
      throw error;
    }
    return session;
  }

  get(id: string): Session {
    const session = this.store.get(id);
    if (!session) {
      throw new OaPracticeError('SESSION_NOT_FOUND', `No session with id "${id}".`, {
        hint: 'Run "oa-practice sessions list" to see your sessions.',
      });
    }
    return session;
  }

  find(id: string): Session | undefined {
    return this.store.get(id);
  }

  list(options: { challengeId?: string; limit?: number } = {}): Session[] {
    return this.store.list(options);
  }

  /** Restore the session that belongs to a folder opened in VS Code or a terminal's cwd. */
  findByWorkspacePath(workspacePath: string): Session | undefined {
    return this.store.findByWorkspacePath(workspacePath);
  }

  timer(session: Session): TimerState {
    return computeTimer(session, this.clock());
  }

  workspaceExists(session: Session): boolean {
    return fs.existsSync(session.workspacePath);
  }

  /** Refresh the stored list of changed files and the last-modified timestamp. */
  async refreshChangedFiles(sessionId: string): Promise<string[]> {
    const session = this.get(sessionId);
    const changedFiles = await this.workspaces.changedFiles(session.workspacePath);
    const previous = JSON.stringify(session.changedFiles);
    const patch: { changedFiles: string[]; lastModifiedAt?: string } = { changedFiles };
    if (previous !== JSON.stringify(changedFiles)) patch.lastModifiedAt = this.clock().toISOString();
    this.store.update(sessionId, patch);
    return changedFiles;
  }

  touch(sessionId: string): void {
    this.store.update(sessionId, { lastModifiedAt: this.clock().toISOString() });
  }

  assertActive(session: Session): void {
    if (session.status !== 'active') {
      throw new OaPracticeError('SESSION_CLOSED', `Session ${session.id} has already been ${session.status}.`, {
        hint: 'Start a new session to make another attempt.',
      });
    }
  }

  /** Stop the timer: record the submission time and final result. */
  markSubmitted(sessionId: string, submittedAt: string, finalResult: SessionFinalResult, changedFiles: string[]): Session {
    this.store.update(sessionId, { status: 'submitted', submittedAt, finalResult, changedFiles, lastModifiedAt: submittedAt });
    return this.get(sessionId);
  }

  abandon(sessionId: string): Session {
    const session = this.get(sessionId);
    if (session.status === 'active') {
      this.store.update(sessionId, { status: 'abandoned', lastModifiedAt: this.clock().toISOString() });
    }
    return this.get(sessionId);
  }

  /** Reset the workspace to the starter state. Callers must have confirmed with the user. */
  async resetWorkspace(sessionId: string): Promise<{ backupRef?: string }> {
    const session = this.get(sessionId);
    const result = await this.workspaces.reset(session.workspacePath);
    this.store.update(sessionId, { changedFiles: [], lastModifiedAt: this.clock().toISOString() });
    return result;
  }

  /** Remove a session and (optionally) its workspace from disk. */
  delete(sessionId: string, options: { removeWorkspace: boolean }): void {
    const session = this.get(sessionId);
    if (options.removeWorkspace) this.workspaces.remove(session.workspacePath);
    this.store.delete(sessionId);
  }
}
