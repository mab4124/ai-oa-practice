import * as vscode from 'vscode';
import type { ChallengeDetails } from '@ai-oa-practice/core';
import type { Host } from '../host';
import { webviewHtml } from './webview';

type FromWebview = { type: 'ready' } | { type: 'start'; mode: 'practice' | 'timed' } | { type: 'requirements' };

/**
 * The challenge details card: metadata, past best score and the problem statement, with
 * Start Practice and Start Timed buttons. One editor panel is reused for every challenge;
 * the webview only renders what it is sent and asks the extension to run commands.
 */
export class ChallengeDetailsPanel implements vscode.Disposable {
  private panel?: vscode.WebviewPanel;
  private challengeId?: string;
  private readonly subscriptions: vscode.Disposable[] = [];

  constructor(private readonly host: Host) {
    // A new submission can change the best score shown.
    this.subscriptions.push(
      host.onDidChangeSession(() => this.refresh()),
      host.onDidRecordResults(() => this.refresh()),
    );
  }

  /** The challenge currently shown, if the panel is open. */
  get shownChallengeId(): string | undefined {
    return this.panel ? this.challengeId : undefined;
  }

  show(challengeId: string): ChallengeDetails {
    const details = this.host.core.challengeDetails(challengeId);
    this.challengeId = challengeId;
    if (!this.panel) {
      this.panel = vscode.window.createWebviewPanel('oaPractice.challengeDetails', title(details), vscode.ViewColumn.Active, {
        enableScripts: true,
        localResourceRoots: [vscode.Uri.joinPath(this.host.context.extensionUri, 'media')],
      });
      this.panel.webview.html = webviewHtml(this.panel.webview, this.host.context.extensionUri, {
        title: 'AI OA Practice Challenge',
        scripts: ['details.js'],
        body: '<div id="details" class="details"><p class="muted">Loading the challenge...</p></div>',
      });
      this.panel.webview.onDidReceiveMessage((message: FromWebview) => void this.onMessage(message));
      this.panel.onDidDispose(() => {
        this.panel = undefined;
      });
    } else {
      this.panel.title = title(details);
      this.panel.reveal();
    }
    void this.panel.webview.postMessage({ type: 'details', details });
    return details;
  }

  private refresh(): void {
    if (this.panel && this.challengeId) {
      try {
        void this.panel.webview.postMessage({ type: 'details', details: this.host.core.challengeDetails(this.challengeId) });
      } catch {
        // The challenge was removed from the catalog; keep showing what is there.
      }
    }
  }

  private async onMessage(message: FromWebview): Promise<void> {
    const id = this.challengeId;
    if (!id) return;
    if (message.type === 'ready') this.refresh();
    if (message.type === 'start') await vscode.commands.executeCommand(message.mode === 'timed' ? 'oaPractice.startTimed' : 'oaPractice.startPractice', id);
    if (message.type === 'requirements') await vscode.commands.executeCommand('oaPractice.viewRequirements', id);
  }

  dispose(): void {
    this.panel?.dispose();
    for (const s of this.subscriptions) s.dispose();
  }
}

function title(details: ChallengeDetails): string {
  return details.title.split(':')[0]!.trim();
}
