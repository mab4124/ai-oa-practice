import * as path from 'node:path';
import * as vscode from 'vscode';
import { HINT_LEVELS, errorMessage, isRepoJudgeError, type ChatMessage, type HintLevel, type TutorRequest, type TutorResponse } from '@repojudge/core';
import type { Host } from '../host';
import { webviewHtml } from './webview';

type ToWebview =
  | { type: 'state'; enabled: boolean; reason?: string; model?: string; nextHint?: number; hintNames: Record<number, string>; session?: string }
  | { type: 'user'; text: string; label: string }
  | { type: 'start'; id: number }
  | { type: 'token'; id: number; text: string }
  | { type: 'final'; id: number; content: string; meta: string; references: { path: string; line?: number }[] }
  | { type: 'error'; id: number; message: string };

type FromWebview =
  | { type: 'ready' }
  | { type: 'ask'; text: string }
  | { type: 'action'; action: 'explain' | 'hint' | 'review' | 'debug' }
  | { type: 'open'; path: string; line?: number }
  | { type: 'cancel' }
  | { type: 'clear' }
  | { type: 'selectModel' }
  | { type: 'setup' };

/**
 * The conversational tutor. It is a webview because a chat transcript with streaming and
 * clickable file references is not something native views can show. All requests go
 * through the core Tutor, which only has read-only repository tools.
 */
export class TutorViewProvider implements vscode.WebviewViewProvider {
  private view?: vscode.WebviewView;
  private history: ChatMessage[] = [];
  private nextId = 1;
  private inFlight?: AbortController;
  private pending: { request: Omit<TutorRequest, 'onToken' | 'signal' | 'history'>; label: string }[] = [];

  constructor(private readonly host: Host) {
    host.onDidChangeSession(() => {
      this.history = [];
      this.postState();
    });
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(this.host.context.extensionUri, 'media')] };
    view.webview.html = webviewHtml(view.webview, this.host.context.extensionUri, {
      title: 'RepoJudge AI Tutor',
      scripts: ['tutor.js'],
      body: `<div id="status" class="status"></div>
<div id="actions" class="actions">
  <button data-action="explain" title="Explain how this repository works">Explain repo</button>
  <button data-action="hint" id="hint-button" title="Progressive hints: each level must be requested explicitly">Hint</button>
  <button data-action="debug" title="Explain the latest failing tests">Debug failures</button>
  <button data-action="review" title="Review your changes against the starter">Review changes</button>
</div>
<div id="log" class="log" aria-live="polite"></div>
<form id="ask" class="ask">
  <textarea id="input" rows="3" placeholder="Ask about this repository... (Ctrl+Enter to send)"></textarea>
  <div class="ask-row"><button type="submit" id="send">Ask</button><button type="button" id="cancel" class="secondary" hidden>Stop</button><button type="button" id="clear" class="secondary">Clear</button></div>
</form>
<p class="footnote">Guided tutor: it explains and hints but never writes your solution. It runs on your local Ollama.</p>`,
    });
    view.webview.onDidReceiveMessage((message: FromWebview) => void this.onMessage(message));
    view.onDidChangeVisibility(() => {
      if (view.visible) this.postState();
    });
  }

  private post(message: ToWebview): void {
    void this.view?.webview.postMessage(message);
  }

  postState(): void {
    const session = this.host.currentSession;
    const settings = this.host.core.settings.ai;
    let enabled = true;
    let reason: string | undefined;
    if (!session) {
      enabled = false;
      reason = 'Open a RepoJudge session to use the tutor.';
    } else if (!settings.enabled) {
      enabled = false;
      reason = 'The AI tutor is turned off (repojudge.ai.enabled).';
    } else if (!session.aiEnabled) {
      enabled = false;
      reason = 'AI assistance is disabled for this unaided assessment.';
    } else if (session.status !== 'active') {
      reason = 'This session has been submitted; you can still ask questions to review it.';
    } else if (!settings.model) {
      reason = 'No model selected.';
    }
    let nextHint: number | undefined;
    if (session && enabled) {
      try {
        nextHint = this.host.core.tutorFor(session.id).nextHintLevel();
      } catch {
        nextHint = undefined;
      }
    }
    const hintNames = Object.fromEntries(Object.entries(HINT_LEVELS).map(([level, h]) => [Number(level), h.name]));
    this.post({ type: 'state', enabled, reason, model: settings.model || undefined, nextHint, hintNames, session: session?.challengeTitle });
  }

  private async onMessage(message: FromWebview): Promise<void> {
    switch (message.type) {
      case 'ready':
        this.postState();
        for (const queued of this.pending.splice(0)) void this.ask(queued.request, queued.label);
        return;
      case 'ask':
        if (message.text.trim()) await this.ask({ kind: 'chat', question: message.text.trim() }, message.text.trim());
        return;
      case 'action':
        if (message.action === 'explain') await this.ask({ kind: 'repository-explanation' }, 'Explain how this repository works.');
        if (message.action === 'review') await this.ask({ kind: 'code-review' }, 'Review my changes.');
        if (message.action === 'debug') await this.ask({ kind: 'debugging', question: 'Help me understand why the visible tests fail and how to investigate.' }, 'Help me debug the failing tests.');
        if (message.action === 'hint') await this.requestHint();
        return;
      case 'open': {
        const session = this.host.currentSession;
        if (!session) return;
        const uri = vscode.Uri.file(path.join(session.workspacePath, ...message.path.split('/')));
        if (!this.host.isInSessionWorkspace(uri)) return;
        const line = Math.max(0, (message.line ?? 1) - 1);
        await vscode.window.showTextDocument(uri, { selection: new vscode.Range(line, 0, line, 0), preview: true });
        return;
      }
      case 'cancel':
        this.inFlight?.abort();
        return;
      case 'clear':
        this.history = [];
        return;
      case 'selectModel':
        await vscode.commands.executeCommand('repojudge.selectModel');
        this.postState();
        return;
      case 'setup':
        await vscode.commands.executeCommand('repojudge.ollamaSetup');
        return;
    }
  }

  async requestHint(): Promise<void> {
    const session = this.host.currentSession;
    if (!session) return;
    let level: HintLevel | undefined;
    try {
      level = this.host.core.tutorFor(session.id).nextHintLevel();
    } catch (error) {
      this.host.showError('AI tutor', error);
      return;
    }
    if (!level) {
      void vscode.window.showInformationMessage('All four hint levels have been used for this session.');
      return;
    }
    const choice = await vscode.window.showInformationMessage(
      `Request hint level ${level}: ${HINT_LEVELS[level].name}?`,
      { modal: true, detail: `${HINT_LEVELS[level].instruction}\n\nHints are recorded in your session report.` },
      'Request Hint',
    );
    if (choice !== 'Request Hint') return;
    await this.ask({ kind: 'hint', hintLevel: level }, `Hint level ${level} - ${HINT_LEVELS[level].name}`);
  }

  /** Entry point for editor commands. Reveals the view and asks. */
  async ask(request: Omit<TutorRequest, 'onToken' | 'signal' | 'history'>, label: string): Promise<TutorResponse | undefined> {
    const session = this.host.currentSession;
    if (!session) {
      void vscode.window.showWarningMessage('Open a RepoJudge session to use the AI tutor.');
      return undefined;
    }
    if (!this.view) {
      // The webview is created lazily; queue the request until it reports ready.
      this.pending.push({ request, label });
      await vscode.commands.executeCommand('repojudge.tutor.focus');
      return undefined;
    }
    this.view.show?.(true);
    if (this.inFlight) {
      void vscode.window.showInformationMessage('The tutor is still answering the previous question.');
      return undefined;
    }
    const id = this.nextId++;
    this.post({ type: 'user', text: request.question ?? label, label });
    this.post({ type: 'start', id });
    const controller = new AbortController();
    this.inFlight = controller;
    try {
      const tutor = this.host.core.tutorFor(session.id);
      const response = await tutor.ask({
        ...request,
        history: this.history,
        signal: controller.signal,
        onToken: (text) => this.post({ type: 'token', id, text }),
      });
      this.history.push({ role: 'user', content: request.question ?? label }, { role: 'assistant', content: response.content });
      const meta = [
        response.model,
        `${(response.durationMs / 1000).toFixed(1)} s`,
        response.hintLevel ? `hint level ${response.hintLevel}` : '',
        response.violations.length ? (response.redacted ? 'solution code removed by policy' : 'first draft rejected by policy') : '',
      ]
        .filter(Boolean)
        .join(' · ');
      this.host.channels.ai.appendLine(`${request.kind}${response.hintLevel ? ` (level ${response.hintLevel})` : ''}: ${meta}${response.violations.length ? ` [${response.violations.map((v) => v.rule).join(', ')}]` : ''}`);
      this.post({ type: 'final', id, content: response.content, meta, references: response.references });
      this.postState();
      this.host.refreshSession();
      return response;
    } catch (error) {
      const message = errorMessage(error) + (isRepoJudgeError(error) && error.hint ? ` ${error.hint}` : '');
      this.host.channels.ai.appendLine(`Tutor error: ${message}`);
      this.post({ type: 'error', id, message });
      return undefined;
    } finally {
      this.inFlight = undefined;
    }
  }
}
