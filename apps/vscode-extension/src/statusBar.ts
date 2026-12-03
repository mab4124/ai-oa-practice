import * as vscode from 'vscode';
import { formatDuration, timerWarning, type TimerWarning } from '@ai-oa-practice/core';
import type { Host } from './host';

const WARNINGS_KEY = 'oaPractice.timerWarnings';

/**
 * "AI OA Practice | CacheBox | 24:15 remaining | 7/16 passed". The countdown is recomputed from
 * stored timestamps every second; nothing depends on the interval itself, so reloading or
 * sleeping never resets it.
 */
export class SessionStatusBar implements vscode.Disposable {
  private readonly item = vscode.window.createStatusBarItem('oaPractice.session', vscode.StatusBarAlignment.Left, 100);
  private timer?: NodeJS.Timeout;
  private expiryHandled = false;

  constructor(
    private readonly host: Host,
    private readonly onExpired: (sessionId: string) => void,
    private readonly onWarning: (sessionId: string, warning: TimerWarning) => void = () => undefined,
  ) {
    this.item.name = 'AI OA Practice Session';
    this.item.command = 'oaPractice.showSession';
    host.onDidChangeSession(() => {
      this.expiryHandled = false;
      this.update();
    });
    host.onDidRecordResults(() => this.update());
    this.timer = setInterval(() => this.update(), 1000);
    this.update();
  }

  /** Thresholds (seconds left) already warned about for a session; kept across reloads. */
  warningsShown(sessionId: string): number[] {
    return this.host.context.globalState.get<number[]>(`${WARNINGS_KEY}.${sessionId}`) ?? [];
  }

  /** Text currently shown; used by the extension tests. */
  get text(): string {
    return this.item.text;
  }

  update(): void {
    const session = this.host.currentSession;
    if (!session) {
      this.item.hide();
      return;
    }
    const core = this.host.core;
    const parts = ['$(repo) AI OA Practice', session.challengeTitle.split(':')[0]!.trim()];
    const timer = core.sessions.timer(session);
    this.item.backgroundColor = undefined;
    if (session.status !== 'active') {
      parts.push(`submitted · ${session.finalResult?.score ?? '?'}/100`);
    } else if (timer.timed) {
      const remaining = timer.remainingSeconds ?? 0;
      parts.push(remaining > 0 ? `${formatDuration(remaining)} remaining` : 'time is up');
      if (remaining <= 300) this.item.backgroundColor = new vscode.ThemeColor(remaining <= 0 ? 'statusBarItem.errorBackground' : 'statusBarItem.warningBackground');
      const shown = this.warningsShown(session.id);
      const { warning, shown: next } = timerWarning(session, timer, shown);
      if (next.length !== shown.length) void this.host.context.globalState.update(`${WARNINGS_KEY}.${session.id}`, next);
      if (warning) this.onWarning(session.id, warning);
      if (timer.expired && !this.expiryHandled) {
        this.expiryHandled = true;
        this.onExpired(session.id);
      }
    } else {
      parts.push(`practice · ${formatDuration(timer.elapsedSeconds)}`);
    }
    const latest = core.latestVisibleResult(session.id);
    if (latest && session.status === 'active') parts.push(`${latest.status === 'passed' ? '$(pass)' : '$(error)'} ${latest.passed}/${latest.total}`);
    this.item.text = parts.join(' | ');
    this.item.tooltip = `${session.challengeTitle}\n${session.type === 'timed' ? 'Timed assessment' : 'Practice'} · AI ${session.aiEnabled ? 'allowed' : 'off'}\nClick to show the session.`;
    this.item.show();
  }

  dispose(): void {
    if (this.timer) clearInterval(this.timer);
    this.item.dispose();
  }
}
