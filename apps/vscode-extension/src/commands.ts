import * as path from 'node:path';
import * as vscode from 'vscode';
import {
  RUNNER_PROFILES,
  detectProfile,
  doctorProblems,
  errorMessage,
  isOaPracticeError,
  summarizeResult,
  type Challenge,
  type ExecutionResult,
  type RunnerProfile,
  type DockerStatus,
  type DoctorReport,
  type Session,
} from '@ai-oa-practice/core';
import { notifyDoctorProblems, pickDoctorProblem, runDoctorFix } from './doctorFixes';
import type { DockerStatusBar } from './dockerStatusBar';
import type { Host } from './host';
import type { ChallengeDetailsPanel } from './views/challengeDetails';
import { ChallengeTreeProvider, pickChallenge, promptFilter } from './views/challengeTree';
import { openReportPanel } from './views/resultsView';
import type { TutorViewProvider } from './views/tutorView';

export const STARTER_SCHEME = 'oa-practice-starter';

/** Read-only documents with a file's content in the starter state, for native diffs. */
export class StarterContentProvider implements vscode.TextDocumentContentProvider {
  constructor(private readonly host: Host) {}
  async provideTextDocumentContent(uri: vscode.Uri): Promise<string> {
    const session = this.host.core.sessions.get(uri.authority);
    return (await this.host.core.workspaces.starterFileContent(session.workspacePath, uri.path.replace(/^\//, ''))) ?? '';
  }
}

interface Deps {
  host: Host;
  challenges: ChallengeTreeProvider;
  tutor: TutorViewProvider;
  docker: DockerStatusBar;
  details: ChallengeDetailsPanel;
  refreshViews: () => void;
}

/** Explain that Docker is unavailable, with Retry (and Download Docker when it is not installed). */
async function notifyDockerUnavailable(status: DockerStatus, prefix: string): Promise<void> {
  const buttons = status.problem === 'not-installed' ? ['Download Docker', 'Retry'] : ['Retry'];
  const message = `${prefix}: ${status.reason ?? 'Docker is unavailable.'}${status.hint ? ` ${status.hint}` : ''}`;
  const choice = await vscode.window.showWarningMessage(message, ...buttons);
  if (choice === 'Retry') await vscode.commands.executeCommand('oaPractice.checkDocker');
  if (choice === 'Download Docker') await runDoctorFix('open-docker-download');
}

async function openWorkspace(host: Host, session: Session, forceNew?: boolean): Promise<void> {
  const already = vscode.workspace.workspaceFolders?.some((f) => host.core.sessions.findByWorkspacePath(f.uri.fsPath)?.id === session.id);
  if (already) {
    host.setSession(session);
    return;
  }
  let newWindow = forceNew;
  if (newWindow === undefined) {
    const preference = vscode.workspace.getConfiguration('oa-practice').get<string>('openInNewWindow', 'ask');
    if (preference === 'always') newWindow = true;
    else if (preference === 'never' || !vscode.workspace.workspaceFolders?.length) newWindow = false;
    else {
      const choice = await vscode.window.showInformationMessage(`Open the workspace for "${session.challengeTitle}"?`, 'This Window', 'New Window');
      if (!choice) return;
      newWindow = choice === 'New Window';
    }
  }
  await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(session.workspacePath), { forceNewWindow: newWindow });
}

/** Confirm before running code in an untrusted VS Code workspace or from an imported repository. */
async function confirmExecution(host: Host, challenge: Challenge | undefined): Promise<boolean> {
  if (!vscode.workspace.isTrusted) {
    const choice = await vscode.window.showWarningMessage(
      'This VS Code workspace is not trusted. Running the tests executes the repository\'s code (inside the AI OA Practice Docker sandbox).',
      { modal: true },
      'Run Anyway',
    );
    if (choice !== 'Run Anyway') return false;
  }
  if (challenge && !host.core.isTrusted(challenge)) {
    const choice = await vscode.window.showWarningMessage(
      `"${challenge.title}" was imported from outside AI OA Practice.`,
      {
        modal: true,
        detail:
          'Running its tests executes its build scripts and test code. AI OA Practice runs them in a network-less Docker container with resource limits, but Docker is not a perfect security boundary. Dependencies are not installed automatically.',
      },
      'I Trust This Repository',
    );
    if (choice !== 'I Trust This Repository') return false;
    host.core.trustChallenge(challenge.id);
  }
  return true;
}

export function registerCommands(context: vscode.ExtensionContext, deps: Deps): {
  runTests: (files: string[] | undefined, token?: vscode.CancellationToken) => Promise<ExecutionResult | undefined>;
  submit: (sessionId: string, options?: { confirm?: boolean; reason?: string }) => Promise<void>;
} {
  const { host, challenges, tutor } = deps;
  const core = host.core;
  const register = (id: string, handler: (...args: unknown[]) => unknown): void => {
    context.subscriptions.push(
      vscode.commands.registerCommand(id, async (...args: unknown[]) => {
        try {
          return await handler(...args);
        } catch (error) {
          host.showError('AI OA Practice', error);
          return undefined;
        }
      }),
    );
  };

  const requireSession = (): Session => {
    const session = host.currentSession;
    if (!session) throw new Error('No AI OA Practice session is open in this window. Start a challenge from the AI OA Practice view first.');
    return session;
  };

  const startSession = async (arg: unknown, type: 'practice' | 'timed', options: { open?: boolean; minutes?: number; aiEnabled?: boolean } = {}): Promise<Session | undefined> => {
    const challenge = await pickChallenge(host, arg);
    if (!challenge) return undefined;
    let minutes = options.minutes;
    let aiEnabled = options.aiEnabled;
    if (type === 'timed' && minutes === undefined) {
      const value = await vscode.window.showInputBox({
        title: `Timed assessment: ${challenge.title}`,
        prompt: 'Time limit in minutes',
        value: String(challenge.estimatedMinutes),
        validateInput: (v) => (/^\d+$/.test(v) && Number(v) >= 1 && Number(v) <= 1440 ? undefined : 'Enter a whole number of minutes between 1 and 1440.'),
      });
      if (value === undefined) return undefined;
      minutes = Number(value);
    }
    if (type === 'timed' && aiEnabled === undefined) {
      const choice = await vscode.window.showQuickPick(
        [
          { label: 'Unaided', description: 'AI tutor disabled - like most real assessments', ai: false },
          { label: 'AI-assisted practice', description: 'Guided tutor available, with the same restrictions', ai: true },
        ],
        { title: 'Assessment policy', placeHolder: 'The policy cannot be changed after the session starts' },
      );
      if (!choice) return undefined;
      aiEnabled = choice.ai;
    }
    const session = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `Preparing ${challenge.title}...` }, () =>
      core.startSession(challenge.id, { type, durationMinutes: minutes, aiEnabled }),
    );
    host.channels.main.appendLine(`Created ${session.type} session ${session.id} at ${session.workspacePath}`);
    deps.refreshViews();
    if (options.open !== false) await openWorkspace(host, session);
    return session;
  };

  register('oaPractice.refreshChallenges', () => challenges.refresh(true));
  register('oaPractice.filterChallenges', () => promptFilter(challenges));
  register('oaPractice.clearFilters', () => challenges.setFilter({}));
  register('oaPractice.openChallenge', (arg) => startSession(arg, 'practice'));
  register('oaPractice.startPractice', (arg, options) => startSession(arg, 'practice', (options as { open?: boolean }) ?? {}));
  register('oaPractice.startTimed', (arg, options) => startSession(arg, 'timed', (options as { open?: boolean; minutes?: number; aiEnabled?: boolean }) ?? {}));

  register('oaPractice.showChallengeDetails', async (arg) => {
    const challenge = await pickChallenge(host, arg);
    return challenge ? deps.details.show(challenge.id) : undefined;
  });

  register('oaPractice.viewRequirements', async (arg) => {
    const challenge = await pickChallenge(host, arg);
    if (!challenge) return;
    await vscode.commands.executeCommand('markdown.showPreview', vscode.Uri.file(challenge.descriptionPath));
  });

  register('oaPractice.showSession', async () => {
    await vscode.commands.executeCommand('oaPractice.session.focus');
  });

  register('oaPractice.openWorkspace', async (arg) => {
    const session = typeof arg === 'string' ? core.sessions.get(arg) : (arg as Session | undefined) ?? requireSession();
    if (!core.sessions.workspaceExists(session)) throw new Error(`The workspace for this session no longer exists: ${session.workspacePath}`);
    await openWorkspace(host, session);
  });

  register('oaPractice.resetWorkspace', async (arg) => {
    let session: Session | undefined;
    if (typeof arg === 'string') session = core.sessions.get(arg);
    else if (arg && typeof arg === 'object' && 'challenge' in arg) {
      const challenge = (arg as { challenge: Challenge }).challenge;
      session = core.sessions.list({ challengeId: challenge.id }).find((s) => s.status === 'active');
      if (!session) {
        void vscode.window.showInformationMessage(`There is no active session for ${challenge.title} to reset.`);
        return;
      }
    } else if (arg && typeof arg === 'object' && 'workspacePath' in arg) session = arg as Session;
    else session = requireSession();
    const choice = await vscode.window.showWarningMessage(
      `Reset "${session.challengeTitle}" to the starter state?`,
      { modal: true, detail: 'Uncommitted changes are discarded. Commits you made stay reachable under refs/oa-practice/backup/. The original challenge is not affected.' },
      'Reset Workspace',
    );
    if (choice !== 'Reset Workspace') return;
    await vscode.workspace.saveAll(false);
    const { backupRef } = await core.resetSession(session.id);
    void vscode.window.showInformationMessage(`Workspace reset.${backupRef ? ` Previous commits: ${backupRef}` : ''}`);
    host.refreshSession();
  });

  const runTests = async (files: string[] | undefined, token?: vscode.CancellationToken): Promise<ExecutionResult | undefined> => {
    const session = requireSession();
    // Check Docker first, so an unavailable engine is reported plainly instead of as a failed run.
    const docker = await deps.docker.check();
    if (!docker.available) {
      void notifyDockerUnavailable(docker, 'AI OA Practice cannot run the tests');
      return undefined;
    }
    const challenge = core.challengeFor(session);
    if (!(await confirmExecution(host, challenge))) return undefined;
    await vscode.workspace.saveAll(false);
    const controller = new AbortController();
    token?.onCancellationRequested(() => controller.abort());
    host.channels.execution.appendLine(`\n=== ${new Date().toLocaleTimeString()} visible tests for ${session.challengeTitle} ===`);
    const result = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Window, title: 'AI OA Practice: running tests in Docker' },
      () => core.runTests(session.id, { files, signal: controller.signal, onOutput: (line) => host.channels.execution.appendLine(line) }),
    );
    host.channels.execution.appendLine(`=== ${summarizeResult(result)} ===`);
    if (result.status === 'infrastructure-error') {
      // Docker may have stopped during the run; keep the status bar accurate.
      void deps.docker.check();
      const pick = await vscode.window.showErrorMessage(`Tests could not run: ${result.infrastructureMessage}`, 'Run Doctor', 'Build Images');
      if (pick === 'Run Doctor') void vscode.commands.executeCommand('oaPractice.doctor');
      if (pick === 'Build Images') void vscode.commands.executeCommand('oaPractice.buildImages');
    }
    host.recordedResults(session.id);
    return result;
  };

  register('oaPractice.runTests', async () => {
    const result = await runTests(undefined);
    if (!result || result.status === 'infrastructure-error') return result;
    const message = summarizeResult(result);
    if (result.status === 'passed') void vscode.window.showInformationMessage(`AI OA Practice: ${message}`);
    else
      void vscode.window.showWarningMessage(`AI OA Practice: ${message}`, 'Show Test Results', 'Show Output').then((choice) => {
        if (choice === 'Show Test Results') void vscode.commands.executeCommand('workbench.view.testing.focus');
        if (choice === 'Show Output') host.channels.execution.show(true);
      });
    return result;
  });

  const submit = async (sessionId: string, options: { confirm?: boolean; reason?: string } = {}): Promise<void> => {
    const session = core.sessions.get(sessionId);
    if (session.status !== 'active') return;
    if (options.confirm !== false) {
      const choice = await vscode.window.showWarningMessage(
        `Submit "${session.challengeTitle}"?`,
        { modal: true, detail: 'The timer stops, your current files are evaluated against the visible and additional tests, and the session is closed.' },
        'Submit',
      );
      if (choice !== 'Submit') return;
    }
    if (!(await confirmExecution(host, core.challengeFor(session)))) return;
    await vscode.workspace.saveAll(false);
    host.channels.execution.appendLine(`\n=== ${new Date().toLocaleTimeString()} submission ${options.reason ?? ''} ===`);
    try {
      const report = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'AI OA Practice: evaluating your submission...' }, (progress) =>
        core.submit(session.id, {
          onPhase: (phase) => progress.report({ message: phase === 'snapshot' ? 'recording your changes' : phase === 'evaluate' ? 'running all tests in Docker' : 'scoring' }),
        }),
      );
      host.recordedResults(session.id);
      openReportPanel(host, report);
      void vscode.window.showInformationMessage(`AI OA Practice: score ${report.score}/100 - ${report.passed ? 'passed' : 'not passed'}.`);
    } catch (error) {
      host.showError('Submission failed', error);
    }
  };

  register('oaPractice.submit', async (arg) => submit(typeof arg === 'string' ? arg : requireSession().id, { confirm: true }));

  register('oaPractice.openReport', async (arg) => {
    const sessionId = typeof arg === 'string' ? arg : requireSession().id;
    const report = core.latestReport(sessionId);
    if (!report) {
      void vscode.window.showInformationMessage('This session has not been submitted yet.');
      return;
    }
    openReportPanel(host, report);
  });

  register('oaPractice.openChangedFileDiff', async (arg) => {
    const session = requireSession();
    const rel = String(arg);
    const left = vscode.Uri.from({ scheme: STARTER_SCHEME, authority: session.id, path: `/${rel}` });
    const right = vscode.Uri.file(path.join(session.workspacePath, ...rel.split('/')));
    await vscode.commands.executeCommand('vscode.diff', left, right, `${rel} (starter ↔ yours)`);
  });

  register('oaPractice.showChanges', async () => {
    const session = requireSession();
    const files = await core.sessions.refreshChangedFiles(session.id);
    host.refreshSession();
    if (files.length === 0) {
      void vscode.window.showInformationMessage('No changes compared with the starter state.');
      return;
    }
    const picked = await vscode.window.showQuickPick(files, { placeHolder: 'Changed files (compared with the starter state)' });
    if (picked) await vscode.commands.executeCommand('oaPractice.openChangedFileDiff', picked);
  });

  register('oaPractice.getStarted', async () => {
    await vscode.commands.executeCommand('workbench.action.openWalkthrough', `${context.extension.id}#oaPractice.getStarted`, false);
  });

  const checkDependencies = (): Promise<DoctorReport> =>
    Promise.resolve(vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'AI OA Practice: checking dependencies...' }, () => core.doctor()));

  register('oaPractice.doctor', async () => {
    const report = await checkDependencies();
    const out = host.channels.main;
    out.appendLine('\n=== AI OA Practice doctor ===');
    for (const check of report.checks) {
      out.appendLine(`${check.status.toUpperCase().padEnd(7)} ${check.label}: ${check.detail}${check.affects ? ` (affects: ${check.affects})` : ''}`);
      if (check.hint) out.appendLine(`        ${check.hint}`);
    }
    out.appendLine(`Core: ${report.coreReady ? 'ready' : 'NOT ready'} · Tests: ${report.executionReady ? 'ready' : 'not ready'} · AI: ${report.aiReady ? 'ready' : 'not ready (optional)'}`);
    out.show(true);
    // Not awaited: the command returns the report while the notification stays open.
    void notifyDoctorProblems(report);
    return report;
  });

  register('oaPractice.checkDocker', async () => {
    const status = await deps.docker.check();
    if (status.available) void vscode.window.showInformationMessage(status.version ? `AI OA Practice: Docker ${status.version} is running.` : 'AI OA Practice: Docker is running.');
    else void notifyDockerUnavailable(status, 'AI OA Practice');
    return status;
  });

  register('oaPractice.fixProblems', async () => {
    const report = await checkDependencies();
    await pickDoctorProblem(doctorProblems(report));
  });

  register('oaPractice.buildImages', async () => {
    const choice = await vscode.window.showInformationMessage(
      'Build the AI OA Practice execution images?',
      { modal: true, detail: 'This downloads base images for C++, Python and Node.js (about 1 GB) and needs network access once. Test runs afterwards work offline.' },
      'Build',
    );
    if (choice !== 'Build') return;
    await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'AI OA Practice: building execution images', cancellable: false }, (progress) =>
      core.buildImages(undefined, (profile, line) => {
        host.channels.execution.appendLine(`[${profile}] ${line}`);
        progress.report({ message: profile });
      }),
    );
    void vscode.window.showInformationMessage('AI OA Practice execution images are ready.');
  });

  register('oaPractice.selectModel', async () => {
    let models;
    try {
      models = await core.ollama().listModels();
    } catch (error) {
      const pick = await vscode.window.showErrorMessage(`Ollama is not reachable: ${errorMessage(error)}`, 'Setup Guide');
      if (pick) void vscode.commands.executeCommand('oaPractice.ollamaSetup');
      return;
    }
    if (models.length === 0) {
      const pick = await vscode.window.showWarningMessage('No Ollama models are installed. AI OA Practice never downloads models by itself.', 'Setup Guide');
      if (pick) void vscode.commands.executeCommand('oaPractice.ollamaSetup');
      return;
    }
    const current = core.settings.ai.model;
    const picked = await vscode.window.showQuickPick(
      models.map((m) => ({ label: m.name, description: [m.parameterSize, m.sizeBytes ? `${(m.sizeBytes / 1e9).toFixed(1)} GB` : '', m.name === current ? 'current' : ''].filter(Boolean).join(' · '), name: m.name })),
      { placeHolder: 'Choose the model the tutor should use' },
    );
    if (!picked) return;
    await vscode.workspace.getConfiguration('oa-practice').update('ai.model', picked.name, vscode.ConfigurationTarget.Global);
    core.setSettingsOverride({ ...core.settings, ai: { ...core.settings.ai, model: picked.name } });
    tutor.postState();
    void vscode.window.showInformationMessage(`The AI OA Practice tutor will use ${picked.name}.`);
  });

  register('oaPractice.ollamaSetup', async () => {
    const guide = path.join(core.assetsDir, 'docs', 'OLLAMA_SETUP.md');
    const uri = vscode.Uri.file(guide);
    try {
      await vscode.workspace.fs.stat(uri);
      await vscode.commands.executeCommand('markdown.showPreview', uri);
    } catch {
      void vscode.window.showInformationMessage('Install Ollama from https://ollama.com, run "ollama pull <model>" for a model that fits your hardware, then run "AI OA Practice: Select AI Model".');
    }
  });

  // ------------------------------------------------------------ import

  const collectImportDetails = async (sourceDir?: string): Promise<{ title: string; description: string; profile?: RunnerProfile; testsDir?: string } | undefined> => {
    const detected = sourceDir ? detectProfile(sourceDir) : {};
    const title = await vscode.window.showInputBox({ title: 'Practice session title', value: sourceDir ? path.basename(sourceDir) : '', validateInput: (v) => (v.trim().length >= 3 ? undefined : 'At least 3 characters.') });
    if (!title) return undefined;
    const description = await vscode.window.showInputBox({
      title: 'Assessment task',
      prompt: 'Describe what you want to practise in this repository (e.g. "Add pagination to the users endpoint").',
      validateInput: (v) => (v.trim().length >= 10 ? undefined : 'Describe the task in at least a sentence.'),
    });
    if (!description) return undefined;
    const profilePick = await vscode.window.showQuickPick(
      RUNNER_PROFILES.map((p) => ({ label: p, description: p === detected.profile ? 'detected' : '' })).sort((a, b) => (b.description ? 1 : 0) - (a.description ? 1 : 0)),
      { title: 'Test runner', placeHolder: 'How should the tests be run?' },
    );
    if (!profilePick) return undefined;
    const testsDir = await vscode.window.showInputBox({ title: 'Tests directory', prompt: 'Directory with the tests, relative to the repository root', value: detected.testsDir ?? 'tests' });
    if (!testsDir) return undefined;
    return { title, description, profile: profilePick.label as RunnerProfile, testsDir };
  };

  const afterImport = async (challenge: Challenge): Promise<void> => {
    challenges.refresh();
    const choice = await vscode.window.showInformationMessage(
      `Imported "${challenge.title}". AI OA Practice made a separate copy; your original repository is unchanged.`,
      { detail: 'Its tests run inside the Docker sandbox after you confirm that you trust it. Dependencies are not installed automatically - only what the repository contains and the execution image provides is available.' },
      'Start Practice',
    );
    if (choice) await startSession(challenge.id, 'practice');
  };

  register('oaPractice.startFromWorkspace', async () => {
    const folder = vscode.workspace.workspaceFolders?.[0];
    if (!folder) throw new Error('Open the repository you want to practise on first.');
    if (host.currentSession) throw new Error('This window already contains a AI OA Practice workspace. Open the original repository instead.');
    const details = await collectImportDetails(folder.uri.fsPath);
    if (!details?.profile || !details.testsDir) return;
    const challenge = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'AI OA Practice: copying the repository...' }, () =>
      core.importLocal(folder.uri.fsPath, { ...details, profile: details.profile!, testsDir: details.testsDir! }),
    );
    await afterImport(challenge);
  });

  register('oaPractice.importGitHub', async () => {
    const url = await vscode.window.showInputBox({ title: 'Import from GitHub', prompt: 'Repository URL', placeHolder: 'https://github.com/owner/repository' });
    if (!url) return;
    const ref = await vscode.window.showInputBox({ title: 'Branch, tag or commit', prompt: 'Leave empty for the default branch' });
    if (ref === undefined) return;
    const details = await collectImportDetails();
    if (!details) return;
    const challenge = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'AI OA Practice: cloning with your system git...' }, () =>
      core.importGitHub(url.trim(), ref.trim() || undefined, details),
    );
    await afterImport(challenge);
  });

  // ------------------------------------------------------------ AI tutor

  const editorContext = (): { path?: string; text: string; startLine: number; endLine: number } | undefined => {
    const editor = vscode.window.activeTextEditor;
    if (!editor || !host.isInSessionWorkspace(editor.document.uri)) return undefined;
    const selection = editor.selection;
    return {
      path: host.relativeToWorkspace(editor.document.uri),
      text: editor.document.getText(selection),
      startLine: selection.start.line + 1,
      endLine: selection.end.line + 1,
    };
  };

  register('oaPractice.ai.explainRepository', () => tutor.ask({ kind: 'repository-explanation' }, 'Explain how this repository works.'));

  register('oaPractice.ai.explainSelection', async () => {
    const ctx = editorContext();
    if (!ctx?.text.trim()) throw new Error('Select some code in a file of the session workspace first.');
    const question = await vscode.window.showInputBox({ prompt: 'What would you like to know? (optional)', placeHolder: 'What does this do? Why is it needed? What is its complexity?' });
    if (question === undefined) return;
    await tutor.ask({ kind: 'code-explanation', question: question || undefined, selection: { path: ctx.path, startLine: ctx.startLine, endLine: ctx.endLine, text: ctx.text }, focusPaths: ctx.path ? [ctx.path] : [] }, `Explain ${ctx.path}:${ctx.startLine}-${ctx.endLine}`);
  });

  register('oaPractice.ai.explainFunction', async () => {
    const editor = vscode.window.activeTextEditor;
    if (!editor || !host.isInSessionWorkspace(editor.document.uri)) throw new Error('Open a file of the session workspace first.');
    const symbols = (await vscode.commands.executeCommand<vscode.DocumentSymbol[]>('vscode.executeDocumentSymbolProvider', editor.document.uri)) ?? [];
    const position = editor.selection.active;
    const kinds = new Set([vscode.SymbolKind.Function, vscode.SymbolKind.Method, vscode.SymbolKind.Constructor]);
    let best: vscode.DocumentSymbol | undefined;
    const visit = (list: vscode.DocumentSymbol[]): void => {
      for (const s of list) {
        if (!s.range.contains(position)) continue;
        if (kinds.has(s.kind)) best = s;
        visit(s.children);
      }
    };
    visit(symbols);
    // Without a language server, fall back to the surrounding lines.
    const range = best?.range ?? new vscode.Range(Math.max(0, position.line - 15), 0, Math.min(editor.document.lineCount - 1, position.line + 15), 0);
    const rel = host.relativeToWorkspace(editor.document.uri);
    await tutor.ask(
      {
        kind: 'code-explanation',
        question: best ? `Explain the function ${best.name}: what it does, how it interacts with the rest of the repository, and its edge cases.` : 'Explain the code around the cursor.',
        selection: { path: rel, startLine: range.start.line + 1, endLine: range.end.line + 1, text: editor.document.getText(range) },
        focusPaths: rel ? [rel] : [],
      },
      best ? `Explain ${best.name}()` : `Explain ${rel}:${position.line + 1}`,
    );
  });

  register('oaPractice.ai.findRelevantFiles', async () => {
    const question = await vscode.window.showInputBox({ prompt: 'What are you looking for?', placeHolder: 'Where is the cache expiration logic implemented?' });
    if (question) await tutor.ask({ kind: 'navigation', question }, question);
  });

  register('oaPractice.ai.explainError', async () => {
    const ctx = editorContext();
    let errorText = ctx?.text.trim();
    if (!errorText) {
      const editor = vscode.window.activeTextEditor;
      errorText = editor?.document.getText(editor.selection).trim();
    }
    if (!errorText) {
      errorText = await vscode.window.showInputBox({ prompt: 'Paste the error message or stack trace' });
      if (!errorText) return;
    }
    await tutor.ask({ kind: 'debugging', question: 'Explain this error and how I should investigate it.', errorText }, 'Explain this error');
  });

  register('oaPractice.ai.hint', () => tutor.requestHint());

  register('oaPractice.ai.reviewFile', async () => {
    const editor = vscode.window.activeTextEditor;
    const rel = editor ? host.relativeToWorkspace(editor.document.uri) : undefined;
    if (!rel) throw new Error('Open a file of the session workspace first.');
    await tutor.ask({ kind: 'code-review', question: `Review my changes in ${rel}.`, paths: [rel], focusPaths: [rel] }, `Review ${rel}`);
  });

  register('oaPractice.ai.reviewChanges', () => tutor.ask({ kind: 'code-review' }, 'Review my changes.'));

  register('oaPractice.ai.explainTestFailure', async (arg) => {
    const item = arg as vscode.TestItem | undefined;
    const session = requireSession();
    const latest = core.latestVisibleResult(session.id);
    const failing = latest?.suites.find((s) => s.name === 'visible')?.tests.filter((t) => t.status !== 'passed' && t.status !== 'skipped') ?? [];
    let testId = item?.id;
    if (!testId || !failing.some((t) => t.id === testId)) {
      const pick = await vscode.window.showQuickPick(failing.map((t) => ({ label: t.name, description: t.file, detail: t.message, id: t.id })), { placeHolder: failing.length ? 'Which failing test?' : 'No failing visible tests in the latest run' });
      testId = pick?.id;
    }
    if (testId) await tutor.ask({ kind: 'test-failure', testId }, `Why does ${failing.find((t) => t.id === testId)?.name ?? testId} fail?`);
  });

  return { runTests, submit };
}

export function describeError(error: unknown): string {
  return isOaPracticeError(error) && error.hint ? `${error.message} ${error.hint}` : errorMessage(error);
}
