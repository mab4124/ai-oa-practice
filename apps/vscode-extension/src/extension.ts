import * as vscode from 'vscode';
import { doctorProblems, errorMessage, type DoctorReport, type OaPractice, type Session } from '@ai-oa-practice/core';
import { STARTER_SCHEME, StarterContentProvider, registerCommands } from './commands';
import { doctorProblemItems } from './doctorFixes';
import { DockerStatusBar } from './dockerStatusBar';
import { Host } from './host';
import { SessionStatusBar } from './statusBar';
import { OaPracticeTesting } from './testing';
import { ChallengeDetailsPanel } from './views/challengeDetails';
import { ChallengeTreeProvider } from './views/challengeTree';
import { HistoryTreeProvider } from './views/historyTree';
import { ResultsViewProvider } from './views/resultsView';
import { SessionTreeProvider } from './views/sessionTree';
import { TutorViewProvider } from './views/tutorView';

/** Returned from activate() so integration tests can inspect state. */
export interface OaPracticeExtensionApi {
  core: OaPractice;
  currentSession(): Session | undefined;
  setSession(session: Session | undefined): void;
  statusBarText(): string;
  /** Text of the Docker warning item; empty while Docker is available or not yet checked. */
  dockerStatusText(): string;
  challengeCount(): number;
  /** The hint ladder the tutor view shows for the current session. */
  tutorHintSteps(): { level: number; name: string; state: string }[];
  /** Thresholds (seconds left) a timed session has already been warned about. */
  timerWarningsShown(sessionId: string): number[];
  /** Id of the challenge shown in the details panel; undefined while the panel is closed. */
  challengeDetailsShown(): string | undefined;
  /** The quick pick items "Fix Setup Problems" would show for a doctor report. */
  doctorFixItems(report: DoctorReport): { label: string; separator: boolean; action?: string }[];
}

export async function activate(context: vscode.ExtensionContext): Promise<OaPracticeExtensionApi | undefined> {
  let host: Host;
  try {
    host = new Host(context);
  } catch (error) {
    void vscode.window.showErrorMessage(`AI OA Practice could not start: ${errorMessage(error)}`);
    return undefined;
  }
  context.subscriptions.push(host);

  const challenges = new ChallengeTreeProvider(host);
  const sessionTree = new SessionTreeProvider(host);
  const history = new HistoryTreeProvider(host);
  const tutor = new TutorViewProvider(host);
  const results = new ResultsViewProvider(host);

  context.subscriptions.push(
    vscode.window.createTreeView('oaPractice.challenges', { treeDataProvider: challenges, showCollapseAll: true }),
    vscode.window.createTreeView('oaPractice.session', { treeDataProvider: sessionTree }),
    vscode.window.createTreeView('oaPractice.history', { treeDataProvider: history }),
    vscode.window.registerWebviewViewProvider('oaPractice.tutor', tutor, { webviewOptions: { retainContextWhenHidden: true } }),
    vscode.window.registerWebviewViewProvider('oaPractice.results', results),
    vscode.workspace.registerTextDocumentContentProvider(STARTER_SCHEME, new StarterContentProvider(host)),
  );

  const refreshViews = (): void => {
    sessionTree.refresh();
    history.refresh();
  };
  // Check Docker at activation, so a stopped engine shows before the first test run.
  const docker = new DockerStatusBar(host);
  context.subscriptions.push(docker);
  void docker.check();

  const details = new ChallengeDetailsPanel(host);
  context.subscriptions.push(details);

  const { runTests, submit } = registerCommands(context, { host, challenges, tutor, docker, details, refreshViews });

  const testing = new OaPracticeTesting(host, (files, token) => runTests(files, token));
  context.subscriptions.push(testing);

  const statusBar = new SessionStatusBar(
    host,
    (sessionId) => {
      const auto = vscode.workspace.getConfiguration('oa-practice').get<boolean>('assessment.autoSubmitOnExpiry', true);
      if (auto) {
        void vscode.window.showWarningMessage('Time is up. AI OA Practice is submitting your assessment.');
        void submit(sessionId, { confirm: false, reason: '(time limit reached)' });
      } else {
        void vscode.window.showWarningMessage('Time is up for this assessment.', 'Submit Now').then((choice) => {
          if (choice) void submit(sessionId, { confirm: false });
        });
      }
    },
    (sessionId, warning) => {
      // Shown at 10 and 5 minutes left; the countdown keeps running behind the notification.
      void vscode.window.showWarningMessage(warning.message, 'Run Tests', 'Submit').then((choice) => {
        if (choice === 'Run Tests') void vscode.commands.executeCommand('oaPractice.runTests');
        if (choice === 'Submit') void submit(sessionId);
      });
    },
  );
  context.subscriptions.push(statusBar);

  // Keep the changed-files list and the timer view fresh while the candidate works.
  let pending: NodeJS.Timeout | undefined;
  context.subscriptions.push(
    vscode.workspace.onDidSaveTextDocument((document) => {
      if (!host.isInSessionWorkspace(document.uri)) return;
      if (pending) clearTimeout(pending);
      pending = setTimeout(() => {
        const session = host.currentSession;
        if (session) host.core.sessions.touch(session.id);
        void sessionTree.reloadChangedFiles();
        testing.discover();
      }, 500);
    }),
    vscode.workspace.onDidChangeWorkspaceFolders(() => host.restoreSessionForWorkspace()),
    { dispose: () => pending && clearTimeout(pending) },
  );
  const clock = setInterval(() => sessionTree.refresh(), 30_000);
  context.subscriptions.push({ dispose: () => clearInterval(clock) });

  host.setSession(host.currentSession);

  // Remove containers or staging directories left behind by a crashed window.
  void host.core.cleanupLeftovers().then(({ containers, stages }) => {
    if (containers || stages) host.channels.execution.appendLine(`Cleaned up ${containers} container(s) and ${stages} staging folder(s) left from an earlier run.`);
  });

  return {
    core: host.core,
    currentSession: () => host.currentSession,
    setSession: (session) => host.setSession(session),
    statusBarText: () => statusBar.text,
    dockerStatusText: () => docker.text,
    challengeCount: () => host.core.catalog.list().length,
    challengeDetailsShown: () => details.shownChallengeId,
    tutorHintSteps: () => tutor.hintSteps(),
    timerWarningsShown: (sessionId) => statusBar.warningsShown(sessionId),
    doctorFixItems: (report) =>
      doctorProblemItems(doctorProblems(report)).map((item) => ({
        label: item.label,
        separator: item.kind === vscode.QuickPickItemKind.Separator,
        action: item.action,
      })),
  };
}

export function deactivate(): void {
  // Disposables registered on the context are cleaned up by VS Code.
}
