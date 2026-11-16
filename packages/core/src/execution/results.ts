import type { ResourceLimits, RunnerProfile } from '../shared/types';

export type TestStatus = 'passed' | 'failed' | 'skipped' | 'timeout' | 'not-run';

export interface TestCaseResult {
  /** Stable within a suite: `<file>::<name>` when the file is known, otherwise the name. */
  id: string;
  name: string;
  /** Workspace-relative test file with POSIX separators, when the runner reports it. */
  file?: string;
  status: TestStatus;
  durationMs?: number;
  /** One-line reason for a failure. */
  message?: string;
  /** Sanitised assertion output / traceback. */
  details?: string;
}

export type SuiteName = 'visible' | 'evaluation';
export type SuiteStatus = 'passed' | 'failed' | 'timeout' | 'error' | 'not-run';

export interface SuiteResult {
  name: SuiteName;
  status: SuiteStatus;
  passed: number;
  failed: number;
  skipped: number;
  total: number;
  durationMs: number;
  tests: TestCaseResult[];
  /** Sanitised console output of the suite run. */
  output: string;
}

export interface PhaseResult {
  /** configure | build | syntax | lint | test:visible | test:evaluation */
  name: string;
  exitCode: number | null;
  durationMs: number;
  timedOut: boolean;
  output: string;
}

export type OverallStatus = 'passed' | 'failed' | 'compile-error' | 'timeout' | 'memory-limit' | 'infrastructure-error';
export type CompilationStatus = 'succeeded' | 'failed' | 'timeout' | 'not-applicable';

export type QualityCheckId = 'compilation' | 'syntax' | 'warnings' | 'lint' | 'integrity';

export interface QualityCheck {
  id: QualityCheckId;
  label: string;
  /** `not-run` checks are excluded from scoring; they never earn or lose points. */
  status: 'passed' | 'failed' | 'not-run';
  detail?: string;
}

export interface ExecutionResult {
  challengeId: string;
  sessionId: string;
  profile: RunnerProfile;
  startedAt: string;
  status: OverallStatus;
  compilation: CompilationStatus;
  passed: number;
  failed: number;
  total: number;
  durationMs: number;
  exitCode: number | null;
  timedOut: boolean;
  oomKilled: boolean;
  limits: ResourceLimits;
  phases: PhaseResult[];
  suites: SuiteResult[];
  qualityChecks: QualityCheck[];
  /** Sanitised compiler / runtime diagnostics worth showing to the candidate. */
  diagnostics: string;
  /** Set when status is `infrastructure-error`: what went wrong and how to fix it. */
  infrastructureMessage?: string;
}

export function suiteOf(result: ExecutionResult, name: SuiteName): SuiteResult | undefined {
  return result.suites.find((s) => s.name === name);
}

/**
 * The view of a result that may be shown to a candidate or the tutor: evaluation-suite
 * test names, messages and output are removed, leaving only its aggregate counts.
 */
export function toCandidateView(result: ExecutionResult): ExecutionResult {
  return {
    ...result,
    phases: result.phases.map((p) => (p.name === 'test:evaluation' ? { ...p, output: '' } : p)),
    suites: result.suites.map((s) => (s.name === 'evaluation' ? { ...s, tests: [], output: '' } : s)),
  };
}

export function summarizeResult(result: ExecutionResult): string {
  switch (result.status) {
    case 'infrastructure-error':
      return result.infrastructureMessage ?? 'The tests could not be run.';
    case 'compile-error':
      return 'Compilation failed.';
    case 'memory-limit':
      return `Memory limit exceeded (${result.limits.memoryMb} MB).`;
    case 'timeout':
      return `Timed out. ${result.passed}/${result.total} tests passed before the limit.`;
    default:
      return `${result.passed}/${result.total} tests passed.`;
  }
}
