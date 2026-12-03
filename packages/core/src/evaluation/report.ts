import type { CompilationStatus, ExecutionResult, QualityCheck, TestCaseResult } from '../execution/results';
import type { AiUsageSummary } from '../persistence/stores';
import type { Challenge, Session } from '../shared/types';
import type { ScoreBreakdown } from './scoring';
import type { IntegrityReport } from './staging';

/**
 * What a candidate sees after submitting. It contains the names and messages of failing
 * *visible* tests only; for evaluation tests it reports counts, never names or output.
 */
export interface AssessmentReport {
  version: 1;
  challengeId: string;
  challengeTitle: string;
  sessionId: string;
  sessionType: Session['type'];
  aiEnabled: boolean;
  startedAt: string;
  submittedAt: string;
  /** Wall-clock time from start to submission. */
  elapsedSeconds: number;
  timeLimitSeconds?: number;
  /** Seconds past the time limit (timed sessions only). */
  overtimeSeconds?: number;
  status: ExecutionResult['status'];
  passed: boolean;
  score: number;
  breakdown: ScoreBreakdown;
  compilation: CompilationStatus;
  tests: { passed: number; failed: number; total: number };
  visible: { passed: number; total: number; failures: Pick<TestCaseResult, 'name' | 'file' | 'status' | 'message'>[] };
  evaluation: { passed: number; total: number };
  qualityChecks: QualityCheck[];
  executionMs: number;
  changedFiles: string[];
  integrity: IntegrityReport;
  diffStat: { files: number; insertions: number; deletions: number };
  /** Commit recording the submitted state, under refs/oa-practice/submissions/. */
  snapshotRef?: string;
  aiUsage: AiUsageSummary;
  feedback: string[];
  diagnostics?: string;
}

export function diffStat(diff: string): { files: number; insertions: number; deletions: number } {
  let files = 0;
  let insertions = 0;
  let deletions = 0;
  for (const line of diff.split('\n')) {
    if (line.startsWith('diff --git ')) files++;
    else if (line.startsWith('+') && !line.startsWith('+++')) insertions++;
    else if (line.startsWith('-') && !line.startsWith('---')) deletions++;
  }
  return { files, insertions, deletions };
}

export function buildFeedback(report: Omit<AssessmentReport, 'feedback'>, challenge: Challenge): string[] {
  const feedback: string[] = [];
  if (report.compilation === 'failed') {
    feedback.push('The code did not compile. Fix the compiler errors shown in the diagnostics first; no tests could run.');
  } else if (report.compilation === 'timeout') {
    feedback.push('The build exceeded its time limit. Check for very large templates or generated code.');
  }
  if (report.status === 'memory-limit') feedback.push('A process exceeded the memory limit. Look for unbounded growth or runaway recursion.');
  if (report.status === 'timeout') feedback.push('Part of the run exceeded its time limit. Look for infinite loops, deadlocks or missing wake-ups.');

  if (report.visible.failures.length > 0) {
    const names = report.visible.failures.slice(0, 5).map((f) => f.name);
    feedback.push(`Visible tests still failing: ${names.join(', ')}${report.visible.failures.length > 5 ? ', ...' : ''}. Run them locally and read the assertion messages.`);
  }
  const evalFailed = report.evaluation.total - report.evaluation.passed;
  if (evalFailed > 0) {
    feedback.push(
      `${evalFailed} of ${report.evaluation.total} additional evaluation tests failed. They check edge cases and regressions; re-read the problem statement's requirements and test boundary conditions yourself.`,
    );
    if (report.visible.failures.length === 0 && report.visible.total > 0) {
      feedback.push('All visible tests pass but evaluation tests do not: the implementation probably fits the visible examples more closely than the specification.');
    }
  }
  for (const check of report.qualityChecks.filter((c) => c.status === 'failed')) {
    feedback.push(`Quality check failed - ${check.label}${check.detail ? `: ${check.detail}` : ''}`);
  }
  if (report.integrity.modified.length + report.integrity.missing.length > 0) {
    feedback.push('Some protected files (provided tests or build configuration) were changed. They were restored to their original versions for evaluation.');
  }
  if (report.overtimeSeconds && report.overtimeSeconds > 0) {
    feedback.push(`Submitted ${Math.ceil(report.overtimeSeconds / 60)} minute(s) after the time limit.`);
  }
  if (report.changedFiles.length === 0) feedback.push('No files were changed compared with the starter repository.');
  if (report.aiUsage.highestHintLevel >= 3) {
    feedback.push(`You reached hint level ${report.aiUsage.highestHintLevel}. Try the next challenge with fewer hints to practise investigating independently.`);
  }
  if (report.passed) feedback.push('Everything passed. Consider reviewing your diff for readability and edge cases you did not test.');
  if (feedback.length === 0) feedback.push(`Requirements to re-check: ${challenge.requirements.slice(0, 3).join(' ')}`);
  return feedback;
}
