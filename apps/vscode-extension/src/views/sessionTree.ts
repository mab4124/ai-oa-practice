import * as vscode from 'vscode';
import { formatDuration, summarizeResult, type Session } from '@ai-oa-practice/core';
import type { Host } from '../host';

type Node =
  | { type: 'info'; label: string; description?: string; icon: string; tooltip?: string; command?: vscode.Command }
  | { type: 'group'; label: string; icon: string; children: Node[] };

/** The "Current Session" view: status, timer, last test run, changed files, requirements. */
export class SessionTreeProvider implements vscode.TreeDataProvider<Node> {
  private readonly emitter = new vscode.EventEmitter<Node | undefined>();
  readonly onDidChangeTreeData = this.emitter.event;
  private changedFiles: string[] = [];

  constructor(private readonly host: Host) {
    host.onDidChangeSession(() => void this.reloadChangedFiles());
    host.onDidRecordResults(() => this.refresh());
  }

  refresh(): void {
    this.emitter.fire(undefined);
  }

  async reloadChangedFiles(): Promise<void> {
    const session = this.host.currentSession;
    this.changedFiles = [];
    if (session && this.host.core.sessions.workspaceExists(session)) {
      try {
        this.changedFiles = await this.host.core.sessions.refreshChangedFiles(session.id);
      } catch (error) {
        this.host.channels.debug.appendLine(`Could not list changed files: ${String(error)}`);
      }
    }
    this.refresh();
  }

  private sessionNodes(session: Session): Node[] {
    const core = this.host.core;
    const challenge = core.challengeFor(session);
    const timer = core.sessions.timer(session);
    const nodes: Node[] = [];
    nodes.push({ type: 'info', label: session.challengeTitle, description: session.language, icon: 'repo', command: { command: 'oaPractice.viewRequirements', title: 'Problem', arguments: [session.challengeId] } });
    let mode = session.type === 'timed' ? 'Timed assessment' : 'Practice';
    mode += session.aiEnabled ? ' · AI tutor allowed' : ' · unaided (AI off)';
    nodes.push({ type: 'info', label: mode, icon: session.type === 'timed' ? 'watch' : 'mortar-board' });

    if (session.status !== 'active') {
      nodes.push({
        type: 'info',
        label: `Submitted · score ${session.finalResult?.score ?? '?'}`,
        description: session.submittedAt?.slice(0, 16).replace('T', ' '),
        icon: session.finalResult?.passed ? 'pass' : 'circle-slash',
        command: { command: 'oaPractice.openReport', title: 'Open Report', arguments: [session.id] },
      });
    } else if (timer.timed) {
      nodes.push({ type: 'info', label: timer.expired ? 'Time is up' : `${formatDuration(timer.remainingSeconds ?? 0)} remaining`, icon: timer.expired ? 'warning' : 'clock' });
    } else {
      nodes.push({ type: 'info', label: `${formatDuration(timer.elapsedSeconds)} elapsed`, icon: 'clock' });
    }

    const latest = core.latestVisibleResult(session.id);
    nodes.push({
      type: 'info',
      label: latest ? summarizeResult(latest) : 'Tests not run yet',
      description: latest ? new Date(latest.startedAt).toLocaleTimeString() : undefined,
      icon: !latest ? 'beaker' : latest.status === 'passed' ? 'pass-filled' : 'error',
      command: { command: 'oaPractice.runTests', title: 'Run Tests' },
    });

    nodes.push({
      type: 'group',
      label: `Changed files (${this.changedFiles.length})`,
      icon: 'git-compare',
      children: this.changedFiles.map((file) => ({
        type: 'info',
        label: file,
        icon: 'diff',
        command: { command: 'oaPractice.openChangedFileDiff', title: 'Diff', arguments: [file] },
      })),
    });

    if (challenge) {
      nodes.push({
        type: 'group',
        label: 'Requirements',
        icon: 'checklist',
        children: challenge.requirements.map((r, i) => ({ type: 'info', label: `${i + 1}. ${r}`, icon: 'circle-small', tooltip: r })),
      });
    }

    const ai = core.aiEvents.summary(session.id);
    if (session.aiEnabled) {
      nodes.push({ type: 'info', label: `AI help used: ${ai.totalInteractions}`, description: ai.hintsRequested ? `hints ${ai.hintsRequested}, max level ${ai.highestHintLevel}` : undefined, icon: 'sparkle' });
    }
    nodes.push({ type: 'info', label: 'Workspace', description: session.workspacePath, icon: 'folder', command: { command: 'oaPractice.openWorkspace', title: 'Open', arguments: [session.id] } });
    return nodes;
  }

  getChildren(node?: Node): Node[] {
    if (node?.type === 'group') return node.children;
    if (node) return [];
    const session = this.host.currentSession;
    return session ? this.sessionNodes(session) : [];
  }

  getTreeItem(node: Node): vscode.TreeItem {
    if (node.type === 'group') {
      const item = new vscode.TreeItem(node.label, node.children.length ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.None);
      item.iconPath = new vscode.ThemeIcon(node.icon);
      return item;
    }
    const item = new vscode.TreeItem(node.label, vscode.TreeItemCollapsibleState.None);
    item.description = node.description;
    item.tooltip = node.tooltip ?? node.label;
    item.iconPath = new vscode.ThemeIcon(node.icon);
    item.command = node.command;
    return item;
  }
}
