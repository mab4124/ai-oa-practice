import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { adapterFor } from '../execution/adapters';
import type { ExecutionResult } from '../execution/results';
import type { TestRunner } from '../execution/runner';
import type { AiEventStore, SubmissionStore, TestRunStore } from '../persistence/stores';
import type { SessionManager } from '../sessions/sessionManager';
import { computeTimer } from '../sessions/sessionManager';
import { OaPracticeError } from '../shared/errors';
import type { Logger } from '../shared/logger';
import type { Challenge, ResourceLimits, Session } from '../shared/types';
import { BASELINE_IDENTITY, type GitClient } from '../workspace/git';
import type { WorkspaceManager } from '../workspace/workspaceManager';
import { buildFeedback, diffStat, type AssessmentReport } from './report';
import { scoreSubmission } from './scoring';
import { stageForEvaluation } from './staging';

export interface SubmissionDeps {
  sessions: SessionManager;
  workspaces: WorkspaceManager;
  git: GitClient;
  runner: TestRunner;
  testRuns: TestRunStore;
  submissions: SubmissionStore;
  aiEvents: AiEventStore;
  logger: Logger;
  tmpDir: string;
  clock: () => Date;
}

export interface SubmitOptions {
  limits: ResourceLimits;
  signal?: AbortSignal;
  onOutput?: (line: string) => void;
  onPhase?: (phase: 'snapshot' | 'evaluate' | 'score') => void;
}

/**
 * Record the working tree as a commit without touching the candidate's index, HEAD or
 * files: a temporary index file is used and the commit is only referenced from
 * refs/oa-practice/submissions/<n>.
 */
async function snapshotWorkingTree(git: GitClient, workspace: string, tmpDir: string, label: string): Promise<string | undefined> {
  const indexFile = path.join(tmpDir, `index-${process.pid}-${Date.now()}`);
  const env = { GIT_INDEX_FILE: indexFile };
  try {
    await git.run(workspace, ['read-tree', 'HEAD'], { env });
    await git.run(workspace, ['add', '--all', '--', '.'], { env });
    const tree = (await git.run(workspace, ['write-tree'], { env })).trim();
    const commit = (await git.run(workspace, [...BASELINE_IDENTITY, 'commit-tree', tree, '-p', 'HEAD', '-m', `AI OA Practice submission ${label}`], { env })).trim();
    const ref = `refs/oa-practice/submissions/${label}`;
    await git.run(workspace, ['update-ref', ref, commit]);
    return ref;
  } catch {
    return undefined;
  } finally {
    fs.rmSync(indexFile, { force: true });
  }
}

/**
 * Submission: stop the timer, capture the repository state and diff, run the visible and
 * evaluation suites on a staged copy, score deterministically, and store the report.
 */
export async function submitSession(deps: SubmissionDeps, session: Session, challenge: Challenge, options: SubmitOptions): Promise<AssessmentReport> {
  deps.sessions.assertActive(session);
  if (!deps.sessions.workspaceExists(session)) {
    throw new OaPracticeError('WORKSPACE_MISSING', `The workspace for session ${session.id} no longer exists.`);
  }

  // 1. Stop the timer: the submission time is fixed before any slow work starts.
  const submittedAt = deps.clock().toISOString();
  const timer = computeTimer({ ...session, submittedAt }, deps.clock());

  // 2-3. Capture the repository state and the diff.
  options.onPhase?.('snapshot');
  const changedFiles = await deps.workspaces.changedFiles(session.workspacePath);
  const diff = await deps.workspaces.diff(session.workspacePath);
  const label = submittedAt.replace(/[-:.]/g, '');
  const snapshotRef = await snapshotWorkingTree(deps.git, session.workspacePath, fs.existsSync(deps.tmpDir) ? deps.tmpDir : os.tmpdir(), label);

  // 4-5. Evaluate on a staged copy (protected files restored, evaluation tests added).
  options.onPhase?.('evaluate');
  const adapter = adapterFor(challenge.runner.profile);
  const staged = stageForEvaluation(challenge, session.workspacePath, deps.tmpDir, adapter);
  let result: ExecutionResult;
  try {
    const suites: { name: 'visible' | 'evaluation'; files: string[] }[] = [{ name: 'visible', files: staged.visibleFiles }];
    if (staged.evaluationFiles.length > 0) suites.push({ name: 'evaluation', files: staged.evaluationFiles });
    result = await deps.runner.run({
      challengeId: challenge.id,
      sessionId: session.id,
      profile: challenge.runner.profile,
      limits: options.limits,
      sourceDir: staged.dir,
      suites,
      signal: options.signal,
      onOutput: options.onOutput,
    });
  } finally {
    staged.cleanup();
  }
  if (result.status === 'infrastructure-error') {
    // Nothing is recorded: the session stays open so the candidate can submit again.
    throw new OaPracticeError('EXECUTION_FAILED', result.infrastructureMessage ?? 'The evaluation could not run.', {
      hint: 'Your session is still open. Fix the problem (e.g. start Docker) and submit again.',
    });
  }

  // 6. Score.
  options.onPhase?.('score');
  const breakdown = scoreSubmission(result, staged.integrity, challenge.scoring);
  const visibleSuite = result.suites.find((s) => s.name === 'visible');
  const evaluationSuite = result.suites.find((s) => s.name === 'evaluation');

  const base: Omit<AssessmentReport, 'feedback'> = {
    version: 1,
    challengeId: challenge.id,
    challengeTitle: challenge.title,
    sessionId: session.id,
    sessionType: session.type,
    aiEnabled: session.aiEnabled,
    startedAt: session.startedAt,
    submittedAt,
    elapsedSeconds: timer.elapsedSeconds,
    timeLimitSeconds: session.durationSeconds,
    overtimeSeconds: timer.timed && timer.remainingSeconds !== undefined && timer.remainingSeconds < 0 ? -timer.remainingSeconds : undefined,
    status: result.status,
    passed: breakdown.passed,
    score: breakdown.score,
    breakdown,
    compilation: result.compilation,
    tests: { passed: result.passed, failed: result.failed, total: result.total },
    visible: {
      passed: visibleSuite?.passed ?? 0,
      total: visibleSuite?.total ?? 0,
      failures: (visibleSuite?.tests ?? [])
        .filter((t) => t.status !== 'passed' && t.status !== 'skipped')
        .map((t) => ({ name: t.name, file: t.file, status: t.status, message: t.message })),
    },
    evaluation: { passed: evaluationSuite?.passed ?? 0, total: evaluationSuite?.total ?? 0 },
    qualityChecks: [
      ...result.qualityChecks,
      {
        id: 'integrity',
        label: 'Protected files (tests, build configuration) left unchanged',
        status: staged.integrity.modified.length + staged.integrity.missing.length === 0 ? 'passed' : 'failed',
      },
    ],
    executionMs: result.durationMs,
    changedFiles,
    integrity: staged.integrity,
    diffStat: diffStat(diff),
    snapshotRef,
    aiUsage: deps.aiEvents.summary(session.id),
    diagnostics: result.compilation === 'failed' ? result.diagnostics.slice(0, 20000) : undefined,
  };
  const report: AssessmentReport = { ...base, feedback: buildFeedback(base, challenge) };

  // 7. Store. The full result (with evaluation details) stays in the database for
  // maintainers; the report shown to candidates only has evaluation counts.
  deps.testRuns.insert(session.id, 'submission', result);
  const submissionId = deps.submissions.insert(session.id, submittedAt, report.score, report.passed, report);
  deps.sessions.markSubmitted(session.id, submittedAt, { score: report.score, passed: report.passed, submissionId }, changedFiles);
  deps.logger.log('main', `Session ${session.id} submitted: score ${report.score} (${report.passed ? 'passed' : 'not passed'}).`);

  // 8. The report is returned to the host for display.
  return report;
}

