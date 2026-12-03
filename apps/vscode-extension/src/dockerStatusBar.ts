import * as vscode from 'vscode';
import type { DockerStatus } from '@ai-oa-practice/core';
import type { Host } from './host';

/** How often an unavailable Docker is checked again in the background. */
const RECHECK_MS = 30_000;

/** Status bar text for an unavailable Docker engine, by cause. */
export function dockerStatusText(status: DockerStatus): string {
  if (status.available) return '';
  if (status.problem === 'not-installed') return '$(warning) Docker not found · Retry';
  if (status.problem === 'not-responding') return '$(warning) Docker not responding · Retry';
  return '$(warning) Docker not running · Retry';
}

/**
 * A warning item that appears only while Docker is unavailable, so a failing test run is
 * not the first sign. Docker is checked at activation, before every test run, when the
 * item is clicked ("Retry"), and every 30 seconds while it is unavailable.
 */
export class DockerStatusBar implements vscode.Disposable {
  private readonly item = vscode.window.createStatusBarItem('oaPractice.docker', vscode.StatusBarAlignment.Left, 99);
  private recheck?: NodeJS.Timeout;
  private last?: DockerStatus;
  private pending?: Promise<DockerStatus>;
  private disposed = false;

  constructor(private readonly host: Host) {
    this.item.name = 'AI OA Practice Docker';
    this.item.command = 'oaPractice.checkDocker';
    this.item.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
  }

  /** The latest result, if a check has finished. */
  get status(): DockerStatus | undefined {
    return this.last;
  }

  get text(): string {
    return this.last && !this.last.available ? this.item.text : '';
  }

  /** Check Docker now and update the item. Concurrent calls share one check. */
  check(): Promise<DockerStatus> {
    this.pending ??= this.host.core.docker
      .status()
      .then((status) => {
        this.apply(status);
        return status;
      })
      .finally(() => {
        this.pending = undefined;
      });
    return this.pending;
  }

  private apply(status: DockerStatus): void {
    if (this.disposed) return;
    const wasUnavailable = this.last !== undefined && !this.last.available;
    this.last = status;
    if (this.recheck) clearTimeout(this.recheck);
    this.recheck = undefined;
    if (status.available) {
      this.item.hide();
      if (wasUnavailable) this.host.channels.main.appendLine(`Docker is available again (version ${status.version ?? 'unknown'}).`);
      return;
    }
    this.item.text = dockerStatusText(status);
    this.item.tooltip = new vscode.MarkdownString(
      [`**${status.reason ?? 'Docker is unavailable.'}**`, status.hint ?? '', 'Tests cannot run until Docker works. Click to check again.']
        .filter(Boolean)
        .join('\n\n'),
    );
    this.item.show();
    this.recheck = setTimeout(() => void this.check(), RECHECK_MS);
  }

  dispose(): void {
    this.disposed = true;
    if (this.recheck) clearTimeout(this.recheck);
    this.item.dispose();
  }
}
