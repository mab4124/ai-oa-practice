import * as vscode from 'vscode';
import { formatDuration, type Session } from '@ai-oa-practice/core';
import type { Host } from '../host';

/** Practice history: every session, newest first. */
export class HistoryTreeProvider implements vscode.TreeDataProvider<Session> {
  private readonly emitter = new vscode.EventEmitter<Session | undefined>();
  readonly onDidChangeTreeData = this.emitter.event;

  constructor(private readonly host: Host) {
    host.onDidChangeSession(() => this.refresh());
    host.onDidRecordResults(() => this.refresh());
  }

  refresh(): void {
    this.emitter.fire(undefined);
  }

  getChildren(element?: Session): Session[] {
    if (element) return [];
    return this.host.core.sessions.list({ limit: 100 });
  }

  getTreeItem(session: Session): vscode.TreeItem {
    const item = new vscode.TreeItem(session.challengeTitle, vscode.TreeItemCollapsibleState.None);
    item.id = `session:${session.id}`;
    const started = new Date(session.startedAt).toLocaleString();
    const timer = this.host.core.sessions.timer(session);
    if (session.status === 'submitted') {
      item.description = `${session.type} · score ${session.finalResult?.score ?? '?'} · ${started}`;
      item.iconPath = new vscode.ThemeIcon(session.finalResult?.passed ? 'pass-filled' : 'circle-slash');
      item.contextValue = 'session-submitted';
      item.command = { command: 'oaPractice.openReport', title: 'Open Report', arguments: [session.id] };
    } else {
      item.description = `${session.type} · ${session.status === 'active' ? `in progress (${formatDuration(timer.elapsedSeconds)})` : session.status} · ${started}`;
      item.iconPath = new vscode.ThemeIcon(session.status === 'active' ? 'debug-pause' : 'circle-outline');
      item.contextValue = session.status === 'active' ? 'session-active' : 'session-other';
      item.command = { command: 'oaPractice.openWorkspace', title: 'Open Workspace', arguments: [session.id] };
    }
    item.tooltip = `${session.id}\n${session.workspacePath}${session.id === this.host.currentSession?.id ? '\n(open in this window)' : ''}`;
    return item;
  }
}
