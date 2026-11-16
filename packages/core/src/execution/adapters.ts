import * as path from 'node:path';
import { listFilesRecursive } from '../shared/paths';
import type { RunnerProfile } from '../shared/types';
import type { JUnitCase } from './junit';
import type { PhaseResult, QualityCheck, TestCaseResult, TestStatus } from './results';

/** Bump when a Dockerfile or runner script changes, so stale images are not reused. */
export const IMAGE_VERSION = '1';

export interface AdapterContext {
  /** Test files requested for this suite (workspace-relative, POSIX separators). */
  suiteFiles: string[];
  /** For runners that report per file: the file this report belongs to. */
  reportFile?: string;
}

/**
 * A language adapter: everything profile-specific about running and interpreting tests.
 * Adapters contain no process spawning; the shared TestRunner drives Docker.
 */
export interface RunnerAdapter {
  readonly profile: RunnerProfile;
  readonly image: string;
  /** Sub-directory of the docker assets folder holding this image's build context. */
  readonly dockerContext: string;
  /** Phases whose failure means "the code does not compile / parse". */
  readonly compilePhases: readonly string[];
  /** Whether an empty file list is meaningful ("run every registered test"). */
  readonly allowEmptyFileList: boolean;
  /** Find test files under `<rootDir>/<testsRelDir>`; returns root-relative POSIX paths. */
  discoverTests(rootDir: string, testsRelDir: string): string[];
  toResults(cases: JUnitCase[], context: AdapterContext): TestCaseResult[];
  qualityChecks(phases: PhaseResult[]): QualityCheck[];
}

const SKIP_TEST_DIRS = new Set(['node_modules', '__pycache__', '.git', 'build', 'dist', '.pytest_cache', 'fixtures']);

function discover(rootDir: string, testsRelDir: string, pattern: RegExp): string[] {
  const testsDir = path.join(rootDir, testsRelDir);
  return listFilesRecursive(testsDir, SKIP_TEST_DIRS)
    .filter((rel) => pattern.test(path.posix.basename(rel)))
    .map((rel) => path.posix.join(testsRelDir.split(path.sep).join('/'), rel));
}

function firstLine(text: string | undefined, max = 240): string | undefined {
  if (!text) return undefined;
  const line = text
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.length > 0);
  if (!line) return undefined;
  return line.length > max ? `${line.slice(0, max)}...` : line;
}

function ms(seconds: number | undefined): number | undefined {
  return seconds === undefined ? undefined : Math.round(seconds * 1000);
}

function phase(phases: PhaseResult[], name: string): PhaseResult | undefined {
  return phases.find((p) => p.name === name);
}

function checkFromPhase(id: QualityCheck['id'], label: string, p: PhaseResult | undefined, failDetail: string): QualityCheck {
  if (!p) return { id, label, status: 'not-run' };
  if (p.exitCode === 0) return { id, label, status: 'passed' };
  return { id, label, status: 'failed', detail: p.timedOut ? 'Timed out.' : failDetail };
}

/* ------------------------------------------------------------------------------------ */
/* C++ / CMake / CTest                                                                   */
/* ------------------------------------------------------------------------------------ */

const CASE_LINE = /^\[rj-case\] (.+?) \| (PASS|FAIL) \| (\d+)(?: \| (.*))?$/;
const PLAN_LINE = /^\[rj-plan\] (.+)$/;

/**
 * CTest reports one result per test executable. RepoJudge's C++ challenges use a small
 * test harness that prints one `[rj-case]` line per test case (after announcing every
 * case with `[rj-plan]`), which lets us report individual cases. Executables that print
 * no such lines are reported as a single test.
 */
function expandCtestCase(testcase: JUnitCase, file: string | undefined): TestCaseResult[] {
  const out = testcase.systemOut ?? '';
  const planned: string[] = [];
  const seen = new Map<string, TestCaseResult>();
  for (const rawLine of out.split('\n')) {
    const line = rawLine.trimEnd();
    const plan = PLAN_LINE.exec(line);
    if (plan?.[1]) {
      planned.push(plan[1]);
      continue;
    }
    const match = CASE_LINE.exec(line);
    if (match?.[1]) {
      const name = match[1];
      const passed = match[2] === 'PASS';
      const timedOut = !passed && /^timed out after \d+ ms$/.test(match[4]?.trim() ?? '');
      seen.set(name, {
        id: `${file ?? testcase.name}::${name}`,
        name,
        file,
        status: passed ? 'passed' : timedOut ? 'timeout' : 'failed',
        durationMs: Number(match[3]),
        message: passed ? undefined : match[4]?.trim() || 'Test failed.',
      });
    }
  }

  if (planned.length === 0 && seen.size === 0) {
    const failed = testcase.status === 'failed';
    const timedOut = /timeout/i.test(testcase.message ?? '') || /\*\*\*Timeout/i.test(out);
    const status: TestStatus = testcase.status === 'skipped' ? 'skipped' : failed ? (timedOut ? 'timeout' : 'failed') : 'passed';
    return [
      {
        id: file ? `${file}::${testcase.name}` : testcase.name,
        name: testcase.name,
        file,
        status,
        durationMs: ms(testcase.timeSeconds),
        message: failed ? (timedOut ? 'The test executable timed out.' : firstLine(out) ?? 'The test executable failed.') : undefined,
        details: failed ? out.trim() : undefined,
      },
    ];
  }

  const results: TestCaseResult[] = [];
  const names = planned.length > 0 ? planned : [...seen.keys()];
  for (const name of names) {
    const result = seen.get(name);
    if (result) {
      results.push(result);
    } else {
      // Announced but never finished: the executable crashed or was killed before this case.
      results.push({
        id: `${file ?? testcase.name}::${name}`,
        name,
        file,
        status: 'not-run',
        message: 'Not run: the test executable stopped before reaching this case.',
      });
    }
  }
  // A crash inside a case leaves no [rj-case] line for it; blame the first unfinished case.
  if (testcase.status === 'failed' && !results.some((r) => r.status === 'failed')) {
    const firstUnfinished = results.find((r) => r.status === 'not-run');
    if (firstUnfinished) {
      firstUnfinished.status = 'failed';
      firstUnfinished.message = 'The test executable crashed or was killed while running this case.';
      firstUnfinished.details = out.trim().split('\n').slice(-30).join('\n');
    }
  }
  return results;
}

export const cppAdapter: RunnerAdapter = {
  profile: 'cpp-cmake-ctest',
  image: `repojudge/runner-cpp:${IMAGE_VERSION}`,
  dockerContext: 'cpp',
  compilePhases: ['configure', 'build'],
  allowEmptyFileList: true,
  discoverTests: (rootDir, testsRelDir) => discover(rootDir, testsRelDir, /^(test_.+|.+_test)\.(cpp|cc|cxx)$/),
  toResults(cases, context) {
    const byStem = new Map<string, string>();
    for (const file of context.suiteFiles) byStem.set(path.posix.basename(file).replace(/\.[^.]+$/, ''), file);
    return cases.flatMap((testcase) => expandCtestCase(testcase, byStem.get(testcase.name)));
  },
  qualityChecks(phases) {
    const configure = phase(phases, 'configure');
    const build = phase(phases, 'build');
    const checks: QualityCheck[] = [];
    if (!configure) {
      checks.push({ id: 'compilation', label: 'Project compiles', status: 'not-run' });
    } else if (configure.exitCode !== 0) {
      checks.push({ id: 'compilation', label: 'Project compiles', status: 'failed', detail: 'CMake configuration failed.' });
    } else {
      checks.push(checkFromPhase('compilation', 'Project compiles', build, 'The build failed.'));
    }
    if (build && build.exitCode === 0) {
      const warnings = build.output.split('\n').filter((l) => /\bwarning:/.test(l)).length;
      checks.push({
        id: 'warnings',
        label: 'Builds without compiler warnings (-Wall -Wextra)',
        status: warnings === 0 ? 'passed' : 'failed',
        detail: warnings === 0 ? undefined : `${warnings} compiler warning(s).`,
      });
    } else {
      checks.push({ id: 'warnings', label: 'Builds without compiler warnings (-Wall -Wextra)', status: 'not-run' });
    }
    return checks;
  },
};

/* ------------------------------------------------------------------------------------ */
/* Python / pytest                                                                       */
/* ------------------------------------------------------------------------------------ */

export const pythonAdapter: RunnerAdapter = {
  profile: 'python-pytest',
  image: `repojudge/runner-python:${IMAGE_VERSION}`,
  dockerContext: 'python',
  compilePhases: ['syntax'],
  allowEmptyFileList: false,
  discoverTests: (rootDir, testsRelDir) => discover(rootDir, testsRelDir, /^(test_.+|.+_test)\.py$/),
  toResults(cases, context) {
    // pytest's xunit2 classname is the dotted module path, optionally followed by classes.
    const modules = context.suiteFiles
      .map((file) => ({ file, module: file.replace(/\.py$/, '').split('/').join('.') }))
      .sort((a, b) => b.module.length - a.module.length);
    return cases.map((testcase) => {
      const classname = testcase.classname ?? '';
      let file: string | undefined;
      let prefix = '';
      for (const candidate of modules) {
        if (classname === candidate.module || classname.startsWith(`${candidate.module}.`)) {
          file = candidate.file;
          prefix = classname.slice(candidate.module.length + 1);
          break;
        }
        // Collection errors are reported with the module as the test name.
        if (!classname && testcase.name === candidate.module) {
          file = candidate.file;
          break;
        }
      }
      const name = prefix ? `${prefix.split('.').join('::')}::${testcase.name}` : testcase.name;
      const failed = testcase.status === 'failed';
      const timedOut = failed && /Timeout\s*>|Failed: Timeout/i.test(`${testcase.message ?? ''}\n${testcase.details ?? ''}`);
      return {
        id: file ? `${file}::${name}` : name,
        name,
        file,
        status: testcase.status === 'skipped' ? 'skipped' : failed ? (timedOut ? 'timeout' : 'failed') : 'passed',
        durationMs: ms(testcase.timeSeconds),
        message: failed ? firstLine(testcase.message) ?? firstLine(testcase.details) ?? 'Test failed.' : undefined,
        details: failed ? testcase.details?.trim() : undefined,
      } satisfies TestCaseResult;
    });
  },
  qualityChecks(phases) {
    return [
      checkFromPhase('syntax', 'Every Python file parses', phase(phases, 'syntax'), 'One or more files have syntax errors.'),
      checkFromPhase('lint', 'No pyflakes / syntax-level lint findings (ruff: E9, F)', phase(phases, 'lint'), 'ruff reported findings.'),
    ];
  },
};

/* ------------------------------------------------------------------------------------ */
/* Node.js / node:test                                                                   */
/* ------------------------------------------------------------------------------------ */

function trimNodeStack(details: string | undefined): string | undefined {
  if (!details) return undefined;
  const lines = details.split('\n').filter((line) => !/^\s*at .*\(?node:internal\//.test(line) && !/^\s*at async Promise\.all/.test(line));
  return lines.join('\n').trim();
}

export const nodeAdapter: RunnerAdapter = {
  profile: 'node-test',
  image: `repojudge/runner-nodejs:${IMAGE_VERSION}`,
  dockerContext: 'nodejs',
  compilePhases: ['syntax'],
  allowEmptyFileList: false,
  discoverTests: (rootDir, testsRelDir) => discover(rootDir, testsRelDir, /^(test[_-].+|.+[._-](test|spec))\.(js|mjs|cjs)$/),
  toResults(cases, context) {
    const file = context.reportFile;
    return cases.map((testcase) => {
      const name = [...testcase.suitePath, testcase.name].join(' > ');
      const failed = testcase.status === 'failed';
      const timedOut = failed && /timed out after \d+ms|test timed out/i.test(`${testcase.message ?? ''}\n${testcase.details ?? ''}`);
      return {
        id: file ? `${file}::${name}` : name,
        name,
        file,
        status: testcase.status === 'skipped' ? 'skipped' : failed ? (timedOut ? 'timeout' : 'failed') : 'passed',
        durationMs: ms(testcase.timeSeconds),
        message: failed ? firstLine(testcase.message) ?? 'Test failed.' : undefined,
        details: failed ? trimNodeStack(testcase.details) : undefined,
      } satisfies TestCaseResult;
    });
  },
  qualityChecks(phases) {
    return [checkFromPhase('syntax', 'Every JavaScript file parses', phase(phases, 'syntax'), 'One or more files have syntax errors.')];
  },
};

export const ADAPTERS: Record<RunnerProfile, RunnerAdapter> = {
  'cpp-cmake-ctest': cppAdapter,
  'python-pytest': pythonAdapter,
  'node-test': nodeAdapter,
};

export function adapterFor(profile: RunnerProfile): RunnerAdapter {
  return ADAPTERS[profile];
}
