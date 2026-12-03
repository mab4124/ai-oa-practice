import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { OaPractice, errorMessage, isPathInside, type DeepPartial, type LogChannel, type Logger, type Session, type Settings } from '@ai-oa-practice/core';

export interface Channels {
  main: vscode.OutputChannel;
  ai: vscode.OutputChannel;
  execution: vscode.OutputChannel;
  debug: vscode.OutputChannel;
}

/** Map VS Code settings onto the core's settings (VS Code wins over config/settings.json). */
export function settingsFromConfiguration(): DeepPartial<Settings> {
  const c = vscode.workspace.getConfiguration('oa-practice');
  return {
    gitPath: c.get<string>('git.path') || undefined,
    execution: { dockerPath: c.get<string>('docker.path') || undefined },
    ai: {
      enabled: c.get<boolean>('ai.enabled'),
      endpoint: c.get<string>('ai.endpoint') || undefined,
      allowNonLocalEndpoint: c.get<boolean>('ai.allowNonLocalEndpoint'),
      model: c.get<string>('ai.model') ?? '',
      temperature: c.get<number>('ai.temperature'),
      contextTokens: c.get<number>('ai.contextTokens'),
      maxResponseTokens: c.get<number>('ai.maxResponseTokens'),
      streaming: c.get<boolean>('ai.streaming'),
      sensitivePaths: c.get<string[]>('ai.sensitivePaths'),
      policy: {
        validateResponses: c.get<boolean>('ai.validateResponses'),
        maxCodeBlockLines: c.get<number>('ai.maxCodeBlockLines'),
      },
    },
  };
}

/** The built-in challenges and Dockerfiles: bundled in the VSIX, or the repository root during development. */
export function resolveAssetsDir(extensionPath: string, development: boolean): string {
  const bundled = path.join(extensionPath, 'bundled');
  const repoRoot = path.resolve(extensionPath, '..', '..');
  // During development and tests, read the live repository rather than a packaged copy.
  if (development && fs.existsSync(path.join(repoRoot, 'challenges'))) return repoRoot;
  if (fs.existsSync(path.join(bundled, 'challenges'))) return bundled;
  if (fs.existsSync(path.join(repoRoot, 'challenges'))) return repoRoot;
  throw new Error(`AI OA Practice challenges were not found next to the extension (${extensionPath}).`);
}

/**
 * Everything the extension shares between views and commands: the core, output channels,
 * and which session belongs to this window.
 */
export class Host implements vscode.Disposable {
  readonly core: OaPractice;
  readonly channels: Channels;
  private session?: Session;
  private readonly sessionEmitter = new vscode.EventEmitter<Session | undefined>();
  private readonly resultEmitter = new vscode.EventEmitter<string>();
  /** Fires when the current session (or its state) changes. */
  readonly onDidChangeSession = this.sessionEmitter.event;
  /** Fires with a session id when test results or a submission for it were recorded. */
  readonly onDidRecordResults = this.resultEmitter.event;
  private readonly disposables: vscode.Disposable[] = [];

  constructor(readonly context: vscode.ExtensionContext) {
    this.channels = {
      main: vscode.window.createOutputChannel('AI OA Practice'),
      ai: vscode.window.createOutputChannel('AI OA Practice Tutor'),
      execution: vscode.window.createOutputChannel('AI OA Practice Execution'),
      debug: vscode.window.createOutputChannel('AI OA Practice Debug'),
    };
    const logger: Logger = {
      log: (channel: LogChannel, message: string) => {
        this.channels[channel].appendLine(`[${new Date().toLocaleTimeString()}] ${message}`);
      },
    };
    const dataDir = vscode.workspace.getConfiguration('oa-practice').get<string>('dataDirectory') || undefined;
    this.core = OaPractice.open({
      dataDir,
      assetsDir: resolveAssetsDir(context.extensionPath, context.extensionMode !== vscode.ExtensionMode.Production),
      logger,
      settingsOverride: settingsFromConfiguration(),
    });
    if (this.core.settingsWarning) logger.log('main', this.core.settingsWarning);
    logger.log('main', `AI OA Practice data directory: ${this.core.paths.root}`);

    this.disposables.push(
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration('oa-practice')) {
          this.core.setSettingsOverride(settingsFromConfiguration());
          if (event.affectsConfiguration('oaPractice.dataDirectory')) {
            void vscode.window.showInformationMessage('Reload the window to use the new AI OA Practice data directory.');
          }
        }
      }),
      this.channels.main,
      this.channels.ai,
      this.channels.execution,
      this.channels.debug,
      this.sessionEmitter,
      this.resultEmitter,
    );
    this.restoreSessionForWorkspace();
  }

  get currentSession(): Session | undefined {
    if (!this.session) return undefined;
    // Always return the stored state: another window or the CLI may have changed it.
    this.session = this.core.sessions.find(this.session.id) ?? this.session;
    return this.session;
  }

  /** The session whose workspace is open in this window, if any. Survives restarts. */
  restoreSessionForWorkspace(): void {
    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      const found = this.core.sessions.findByWorkspacePath(folder.uri.fsPath);
      if (found) {
        this.setSession(found);
        this.channels.main.appendLine(`Restored session ${found.id} for ${folder.uri.fsPath}`);
        return;
      }
    }
  }

  setSession(session: Session | undefined): void {
    this.session = session;
    void vscode.commands.executeCommand('setContext', 'oaPractice.hasSession', Boolean(session));
    void vscode.commands.executeCommand('setContext', 'oaPractice.sessionActive', session?.status === 'active');
    this.sessionEmitter.fire(session);
  }

  refreshSession(): void {
    this.setSession(this.currentSession);
  }

  recordedResults(sessionId: string): void {
    this.resultEmitter.fire(sessionId);
    if (this.session?.id === sessionId) this.refreshSession();
  }

  /** True when `uri` is inside the current session's workspace. */
  isInSessionWorkspace(uri: vscode.Uri): boolean {
    const session = this.currentSession;
    return Boolean(session && uri.scheme === 'file' && isPathInside(uri.fsPath, session.workspacePath));
  }

  relativeToWorkspace(uri: vscode.Uri): string | undefined {
    const session = this.currentSession;
    if (!session || !this.isInSessionWorkspace(uri)) return undefined;
    return path.relative(session.workspacePath, uri.fsPath).split(path.sep).join('/');
  }

  /** Show an error from the core with its hint, logging details to the main channel. */
  showError(prefix: string, error: unknown): void {
    const message = errorMessage(error);
    const hint = error && typeof error === 'object' && 'hint' in error ? String((error as { hint?: string }).hint ?? '') : '';
    this.channels.main.appendLine(`${prefix}: ${message}${hint ? ` (${hint})` : ''}`);
    void vscode.window.showErrorMessage(`${prefix}: ${message}${hint ? ` ${hint}` : ''}`, 'Show Log').then((choice) => {
      if (choice === 'Show Log') this.channels.main.show(true);
    });
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
    this.core.close();
  }
}
