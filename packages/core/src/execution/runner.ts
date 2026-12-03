import { randomBytes } from 'node:crypto';
import * as path from 'node:path';
import { OaPracticeError, errorMessage, isOaPracticeError } from '../shared/errors';
import type { Logger } from '../shared/logger';
import type { ResourceLimits, RunnerProfile } from '../shared/types';
import { adapterFor, type RunnerAdapter } from './adapters';
import type { DockerManager } from './docker';
import type { ImageResolver } from './images';
import { parseJUnit } from './junit';
import type {
  CompilationStatus,
  ExecutionResult,
  OverallStatus,
  PhaseResult,
  SuiteName,
  SuiteResult,
  SuiteStatus,
  TestCaseResult,
} from './results';

export interface SuiteRequest {
  name: SuiteName;
  /** Root-relative test files with POSIX separators. */
  files: string[];
}

export interface RunRequest {
  challengeId: string;
  sessionId: string;
  profile: RunnerProfile;
  /** Already clamped to the administrator maximums. */
  limits: ResourceLimits;
  /** Directory mounted read-only at /workspace. */
  sourceDir: string;
  suites: SuiteRequest[];
  signal?: AbortSignal;
  /** Live, sanitised console output for an output channel. */
  onOutput?: (line: string) => void;
}

const SAFE_TEST_PATH = /^[A-Za-z0-9_][A-Za-z0-9_./-]*$/;
const MAX_PHASE_OUTPUT = 120_000;
const MAX_DETAILS = 8_000;
const STARTUP_GRACE_MS = 30_000;
const AUX_PHASE_SECONDS = 60; // syntax / lint phases inside the runner scripts
// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;

/** Remove terminal escapes and container-internal paths, and bound the size. */
export function sanitizeOutput(text: string, max = MAX_PHASE_OUTPUT): string {
  let out = text.replace(ANSI, '').replace(/\r/g, '');
  out = out.split('/tmp/rj/build/').join('build/').split('/workspace/').join('');
  // eslint-disable-next-line no-control-regex
  out = out.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
  if (out.length > max) {
    const head = out.slice(0, Math.floor(max * 0.6));
    const tail = out.slice(out.length - Math.floor(max * 0.35));
    out = `${head}\n[... output truncated ...]\n${tail}`;
  }
  return out;
}

interface RawPhase {
  name: string;
  startedAt: number;
  endedAt?: number;
  exitCode: number | null;
  lines: string[];
}

interface RawReport {
  suite: string;
  file?: string;
  base64: string[];
}

interface ParsedStream {
  phases: RawPhase[];
  reports: RawReport[];
  /** Output printed outside any phase (script start-up problems). */
  stray: string[];
}

/** Incremental parser for the marker protocol the runner scripts print on stdout. */
export class MarkerStreamParser {
  private readonly prefix: string;
  private current?: RawPhase;
  private report?: RawReport;
  readonly parsed: ParsedStream = { phases: [], reports: [], stray: [] };

  constructor(
    nonce: string,
    private readonly onOutput?: (line: string) => void,
    private readonly now: () => number = Date.now,
  ) {
    this.prefix = `::rj:${nonce}::`;
  }

  push(line: string): void {
    if (line.startsWith(this.prefix)) {
      this.handleMarker(line.slice(this.prefix.length).trim());
      return;
    }
    if (this.report) {
      this.report.base64.push(line.trim());
      return;
    }
    if (this.current) {
      this.current.lines.push(line);
      // Never stream evaluation-suite output: it would reveal hidden test names.
      if (this.current.name !== 'test:evaluation') this.onOutput?.(sanitizeOutput(line));
    } else if (line.trim()) {
      this.parsed.stray.push(line);
    }
  }

  private handleMarker(marker: string): void {
    const parts = marker.split(' ');
    if (parts[0] === 'phase' && parts[1] && parts[2] === 'start') {
      this.current = { name: parts[1], startedAt: this.now(), exitCode: null, lines: [] };
      this.parsed.phases.push(this.current);
      if (parts[1] !== 'test:evaluation') this.onOutput?.(`--- ${parts[1]} ---`);
    } else if (parts[0] === 'phase' && parts[1] && parts[2] === 'end') {
      const target = this.current?.name === parts[1] ? this.current : this.parsed.phases.find((p) => p.name === parts[1]);
      if (target) {
        target.endedAt = this.now();
        const code = Number(parts[3]);
        target.exitCode = Number.isFinite(code) ? code : null;
      }
      this.current = undefined;
    } else if (parts[0] === 'report' && parts[1] && parts[2] === 'begin') {
      this.report = { suite: parts[1], file: parts.slice(3).join(' ') || undefined, base64: [] };
    } else if (parts[0] === 'report' && parts[2] === 'end') {
      if (this.report) this.parsed.reports.push(this.report);
      this.report = undefined;
    }
  }
}

function isTimeoutExit(code: number | null): boolean {
  // GNU timeout: 124 when the limit was hit, 137 when the follow-up SIGKILL was needed.
  return code === 124;
}

function validateFiles(files: string[]): void {
  for (const file of files) {
    if (!SAFE_TEST_PATH.test(file) || file.split('/').includes('..')) {
      throw new OaPracticeError('INVALID_INPUT', `Unsupported test file path: ${file}`, {
        hint: 'Test file paths may only contain letters, digits, ".", "_", "-" and "/".',
      });
    }
  }
}

/**
 * Runs test suites for one source tree inside a single restricted container and turns
 * the output into a structured, deterministic ExecutionResult.
 *
 * Lifecycle (the common execution interface):
 *   prepare        - validate the request, check Docker and the image
 *   compile / test - performed inside the container by the profile's runner script,
 *                    each as a separately timed phase
 *   collectResults - parse phase markers and JUnit reports from the container output
 *   cleanup        - the container is always removed (DockerManager.run)
 */
export class TestRunner {
  constructor(
    private readonly docker: DockerManager,
    private readonly logger: Logger,
    private readonly images: ImageResolver,
  ) {}

  async run(request: RunRequest): Promise<ExecutionResult> {
    const adapter = adapterFor(request.profile);
    const startedAt = new Date();
    const base = this.emptyResult(request, startedAt);

    // prepare
    const problem = await this.prepare(request, adapter);
    if (problem) return { ...base, status: 'infrastructure-error', infrastructureMessage: problem };

    const nonce = randomBytes(12).toString('hex');
    const parser = new MarkerStreamParser(nonce, request.onOutput);
    const { limits } = request;
    const hasBuild = adapter.compilePhases.includes('build');
    const hardTimeoutMs =
      STARTUP_GRACE_MS +
      (hasBuild ? 2 * limits.buildTimeoutSeconds : 2 * AUX_PHASE_SECONDS) * 1000 +
      request.suites.length * (limits.timeoutSeconds + 5) * 1000;

    const command = [
      '/opt/oa-practice/run-tests.sh',
      nonce,
      String(limits.buildTimeoutSeconds),
      String(limits.timeoutSeconds),
      String(limits.caseTimeoutSeconds),
      ...request.suites.map((suite) => `${suite.name}=${suite.files.join(',')}`),
    ];

    // compile + test (inside the container)
    const image = this.images.image(request.profile);
    let outcome;
    try {
      outcome = await this.docker.run({
        image,
        sourceDir: request.sourceDir,
        command,
        limits,
        hardTimeoutMs,
        sessionId: request.sessionId,
        signal: request.signal,
        onStdoutLine: (line) => parser.push(line),
      });
    } catch (error) {
      const message = isOaPracticeError(error) && error.hint ? `${error.message} ${error.hint}` : errorMessage(error);
      return { ...base, status: 'infrastructure-error', infrastructureMessage: message, durationMs: Date.now() - startedAt.getTime() };
    }

    // collectResults
    const result = this.collect(request, adapter, base, parser, outcome, nonce);
    this.logger.log(
      'execution',
      `${request.challengeId} [${request.profile}] ${result.status}: ${result.passed}/${result.total} passed in ${result.durationMs} ms`,
    );
    return result;
  }

  private emptyResult(request: RunRequest, startedAt: Date): ExecutionResult {
    return {
      challengeId: request.challengeId,
      sessionId: request.sessionId,
      profile: request.profile,
      startedAt: startedAt.toISOString(),
      status: 'infrastructure-error',
      compilation: 'not-applicable',
      passed: 0,
      failed: 0,
      total: 0,
      durationMs: 0,
      exitCode: null,
      timedOut: false,
      oomKilled: false,
      limits: request.limits,
      phases: [],
      suites: [],
      qualityChecks: [],
      diagnostics: '',
    };
  }

  /** Returns a user-facing message when the run cannot start, otherwise undefined. */
  private async prepare(request: RunRequest, adapter: RunnerAdapter): Promise<string | undefined> {
    if (request.suites.length === 0) return 'No test suite was requested.';
    try {
      for (const suite of request.suites) validateFiles(suite.files);
    } catch (error) {
      return errorMessage(error);
    }
    for (const suite of request.suites) {
      if (suite.files.length === 0 && !adapter.allowEmptyFileList) {
        return suite.name === 'visible'
          ? 'No test files were found in the challenge test directory.'
          : 'This challenge has no evaluation tests.';
      }
    }
    const status = await this.docker.status();
    if (!status.available) return `${status.reason ?? 'Docker is unavailable.'} ${status.hint ?? ''}`.trim();
    const image = this.images.image(request.profile);
    if (!(await this.docker.imageExists(image))) {
      const older = (await this.docker.imageTags(adapter.imageRepository)).length > 0;
      return older
        ? `The execution image ${image} is out of date: its Dockerfile or runner script changed since the image was built. Run "AI OA Practice: Build Execution Images" (or "oa-practice images build") to rebuild it.`
        : `The execution image ${image} has not been built yet. Run "AI OA Practice: Build Execution Images" (or "oa-practice images build") once while online.`;
    }
    return undefined;
  }

  private collect(
    request: RunRequest,
    adapter: RunnerAdapter,
    base: ExecutionResult,
    parser: MarkerStreamParser,
    outcome: Awaited<ReturnType<DockerManager['run']>>,
    nonce: string,
  ): ExecutionResult {
    const scrub = (text: string): string => sanitizeOutput(text).split(nonce).join('');
    const { parsed } = parser;

    const phases: PhaseResult[] = parsed.phases.map((raw) => {
      const ended = raw.endedAt !== undefined;
      return {
        name: raw.name,
        exitCode: raw.exitCode,
        durationMs: raw.endedAt !== undefined ? raw.endedAt - raw.startedAt : Math.max(0, Date.now() - raw.startedAt),
        // A phase that never printed its end marker was cut off by the hard limit or a kill.
        timedOut: isTimeoutExit(raw.exitCode) || (!ended && outcome.timedOut),
        output: scrub(raw.lines.join('\n')).trim(),
      };
    });

    // The container never reached the runner script: image or Docker-level failure.
    if (phases.length === 0) {
      const detail = scrub([outcome.stderr, parsed.stray.join('\n')].filter(Boolean).join('\n')).trim().split('\n').slice(-12).join('\n');
      const reason = outcome.aborted
        ? 'The test run was cancelled.'
        : outcome.timedOut
          ? 'The container did not start in time.'
          : `The execution container could not run (exit code ${outcome.exitCode ?? 'unknown'}).`;
      return {
        ...base,
        status: 'infrastructure-error',
        infrastructureMessage: detail ? `${reason}\n${detail}` : reason,
        exitCode: outcome.exitCode,
        timedOut: outcome.timedOut,
        durationMs: outcome.durationMs,
      };
    }

    const compilePhases = phases.filter((p) => adapter.compilePhases.includes(p.name));
    let compilation: CompilationStatus = 'succeeded';
    const failedCompile = compilePhases.find((p) => p.exitCode !== 0);
    if (failedCompile) compilation = failedCompile.timedOut ? 'timeout' : 'failed';

    const suites: SuiteResult[] = request.suites.map((suite) => this.collectSuite(suite, adapter, phases, parsed.reports, scrub));

    const passed = suites.reduce((n, s) => n + s.passed, 0);
    const failed = suites.reduce((n, s) => n + s.failed, 0);
    const total = suites.reduce((n, s) => n + s.total, 0);

    const killedBySignal = phases.some((p) => p.exitCode === 137 && !p.timedOut);
    const anyTimeout = outcome.timedOut || phases.some((p) => p.timedOut) || suites.some((s) => s.status === 'timeout');

    let status: OverallStatus;
    if (outcome.aborted) status = 'infrastructure-error';
    else if (outcome.oomKilled || (killedBySignal && !anyTimeout)) status = 'memory-limit';
    else if (compilation === 'failed') status = 'compile-error';
    else if (anyTimeout) status = 'timeout';
    else if (suites.every((s) => s.status === 'passed')) status = 'passed';
    else status = 'failed';

    let diagnostics = '';
    if (failedCompile) diagnostics = failedCompile.output;
    else if (status === 'memory-limit') diagnostics = `A process was killed after exceeding the ${request.limits.memoryMb} MB memory limit.`;

    return {
      ...base,
      status,
      infrastructureMessage: outcome.aborted ? 'The test run was cancelled.' : undefined,
      compilation,
      passed,
      failed,
      total,
      durationMs: outcome.durationMs,
      exitCode: outcome.exitCode,
      timedOut: anyTimeout,
      oomKilled: outcome.oomKilled || (killedBySignal && !anyTimeout),
      phases,
      suites,
      qualityChecks: adapter.qualityChecks(phases),
      diagnostics,
    };
  }

  private collectSuite(
    suite: SuiteRequest,
    adapter: RunnerAdapter,
    phases: PhaseResult[],
    reports: { suite: string; file?: string; base64: string[] }[],
    scrub: (text: string) => string,
  ): SuiteResult {
    const phase = phases.find((p) => p.name === `test:${suite.name}`);
    const empty: SuiteResult = { name: suite.name, status: 'not-run', passed: 0, failed: 0, skipped: 0, total: 0, durationMs: 0, tests: [], output: '' };
    if (!phase) return empty;

    const tests: TestCaseResult[] = [];
    for (const report of reports.filter((r) => r.suite === suite.name)) {
      const xml = Buffer.from(report.base64.join(''), 'base64').toString('utf8');
      const file = report.file ? path.posix.normalize(report.file) : undefined;
      for (const result of adapter.toResults(parseJUnit(xml), { suiteFiles: suite.files, reportFile: file })) {
        tests.push({
          ...result,
          message: result.message ? scrub(result.message) : undefined,
          details: result.details ? sanitizeOutput(scrub(result.details), MAX_DETAILS) : undefined,
        });
      }
    }

    const passed = tests.filter((t) => t.status === 'passed').length;
    const skipped = tests.filter((t) => t.status === 'skipped').length;
    const failed = tests.length - passed - skipped;

    let status: SuiteStatus;
    if (phase.timedOut) status = 'timeout';
    else if (tests.length === 0) status = 'error'; // nothing collected: crash, import error, or no tests
    else if (failed > 0 || phase.exitCode !== 0) status = 'failed';
    else status = 'passed';

    return { name: suite.name, status, passed, failed, skipped, total: tests.length, durationMs: phase.durationMs, tests, output: phase.output };
  }
}
