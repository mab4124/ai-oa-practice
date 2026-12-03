import * as vscode from 'vscode';
import type { AssessmentReport } from '@ai-oa-practice/core';
import type { Host } from '../host';
import { webviewHtml } from './webview';

/**
 * Assessment results. A webview because the report is a formatted document (score
 * breakdown, feedback, AI usage) rather than a list. The same renderer is used for the
 * sidebar view and for a full editor panel.
 */
export class ResultsViewProvider implements vscode.WebviewViewProvider {
  private view?: vscode.WebviewView;
  private shownSessionId?: string;

  constructor(private readonly host: Host) {
    host.onDidChangeSession((session) => this.show(session?.id));
    host.onDidRecordResults((id) => {
      if (!this.shownSessionId || this.shownSessionId === id) this.show(id);
    });
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    configure(view.webview, this.host);
    view.webview.onDidReceiveMessage((m: { type: string; sessionId?: string }) => {
      if (m.type === 'ready') this.show(this.shownSessionId ?? this.host.currentSession?.id);
      if (m.type === 'openPanel' && m.sessionId) void vscode.commands.executeCommand('oaPractice.openReport', m.sessionId);
    });
  }

  show(sessionId: string | undefined): void {
    this.shownSessionId = sessionId;
    const report = sessionId ? this.host.core.latestReport(sessionId) : undefined;
    void this.view?.webview.postMessage({ type: 'report', report: report ?? null, compact: true, sessionId });
  }
}

function configure(webview: vscode.Webview, host: Host): void {
  webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(host.context.extensionUri, 'media')] };
  webview.html = webviewHtml(webview, host.context.extensionUri, {
    title: 'AI OA Practice Assessment Report',
    scripts: ['report.js'],
    body: '<div id="report" class="report"><p class="muted">Submit a session to see its assessment report here.</p></div>',
  });
}

const panels = new Map<string, vscode.WebviewPanel>();

/** Open (or focus) the full report for a session in an editor tab. */
export function openReportPanel(host: Host, report: AssessmentReport): void {
  const existing = panels.get(report.sessionId);
  if (existing) {
    existing.reveal();
    void existing.webview.postMessage({ type: 'report', report, compact: false, sessionId: report.sessionId });
    return;
  }
  const panel = vscode.window.createWebviewPanel('oaPractice.report', `Report: ${report.challengeTitle.split(':')[0]}`, vscode.ViewColumn.Active, {
    enableScripts: true,
    localResourceRoots: [vscode.Uri.joinPath(host.context.extensionUri, 'media')],
  });
  panels.set(report.sessionId, panel);
  configure(panel.webview, host);
  panel.webview.onDidReceiveMessage((m: { type: string }) => {
    if (m.type === 'ready') void panel.webview.postMessage({ type: 'report', report, compact: false, sessionId: report.sessionId });
  });
  panel.onDidDispose(() => panels.delete(report.sessionId));
}
