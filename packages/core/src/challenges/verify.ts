import * as fs from 'node:fs';
import * as path from 'node:path';
import { adapterFor } from '../execution/adapters';
import type { ExecutionResult } from '../execution/results';
import type { TestRunner } from '../execution/runner';
import { stageForEvaluation } from '../evaluation/staging';
import { errorMessage } from '../shared/errors';
import { listFilesRecursive, removeTree, copyTree } from '../shared/paths';
import type { Challenge, ResourceLimits } from '../shared/types';

export interface VerificationCheck {
  name: string;
  ok: boolean;
  detail: string;
}

export interface ChallengeVerification {
  challengeId: string;
  title: string;
  ok: boolean;
  checks: VerificationCheck[];
  starter?: { passed: number; failed: number; total: number; status: string };
  solution?: { passed: number; failed: number; total: number; status: string };
}

const SOURCE_EXTENSIONS = /\.(cpp|cc|cxx|hpp|h|py|js|mjs|cjs)$/;
const MIN_TESTS = 8;
const MIN_SOURCE_FILES = 4;

/** A test that never finishes, per profile, used to prove the time limits are enforced. */
const HANGING_TEST: Record<Challenge['runner']['profile'], { file: string; content: string }> = {
  'python-pytest': {
    file: 'test_rj_timeout_probe.py',
    content: 'def test_never_finishes():\n    while True:\n        pass\n',
  },
  'node-test': {
    file: 'test_rj_timeout_probe.js',
    content: "const { test } = require('node:test');\ntest('never finishes', () => new Promise(() => { setInterval(() => {}, 1000); }));\n",
  },
  'cpp-cmake-ctest': {
    file: 'test_rj_timeout_probe.cpp',
    content: 'int main() {\n  volatile unsigned long spin = 0;\n  for (;;) { spin = spin + 1; }\n}\n',
  },
};

function summarize(result: ExecutionResult): string {
  const suites = result.suites.map((s) => `${s.name} ${s.passed}/${s.total} (${s.status})`).join(', ');
  const extra = result.status === 'infrastructure-error' ? ` - ${result.infrastructureMessage ?? ''}` : '';
  return `status=${result.status}, compilation=${result.compilation}, ${suites || 'no suites'}, ${result.durationMs} ms${extra}`;
}

/**
 * Verify a challenge bundle end to end, in Docker:
 *   - the bundle is structurally a real multi-file repository,
 *   - the starter builds, runs and genuinely fails (the defects are present),
 *   - starter + reference solution passes every visible and evaluation test,
 *   - quality checks pass for the reference solution,
 *   - a never-ending test is cut off by the time limits, and
 *   - results come back structured.
 */
export async function verifyChallenge(challenge: Challenge, runner: TestRunner, tmpRoot: string, limits: ResourceLimits): Promise<ChallengeVerification> {
  const checks: VerificationCheck[] = [];
  const add = (name: string, ok: boolean, detail: string): void => {
    checks.push({ name, ok, detail });
  };
  const adapter = adapterFor(challenge.runner.profile);
  const verification: ChallengeVerification = { challengeId: challenge.id, title: challenge.title, ok: false, checks };

  // --- structure -------------------------------------------------------------------
  const starterFiles = listFilesRecursive(challenge.starterDir);
  const testsPrefix = `${challenge.visibleTestsRelDir}/`;
  const sourceFiles = starterFiles.filter((f) => SOURCE_EXTENSIONS.test(f) && !f.startsWith(testsPrefix));
  add('multi-file repository', sourceFiles.length >= MIN_SOURCE_FILES, `${sourceFiles.length} source files outside the tests directory`);
  add('starter README', starterFiles.includes('README.md'), starterFiles.includes('README.md') ? 'present' : 'starter/README.md is missing');
  const todoOnly = sourceFiles.filter((f) => {
    const text = fs.readFileSync(path.join(challenge.starterDir, f), 'utf8');
    const code = text.split('\n').filter((l) => l.trim() && !/^\s*(#|\/\/|\*|\/\*)/.test(l));
    return code.length < 3;
  });
  add('source files contain real code', todoOnly.length === 0, todoOnly.length ? `nearly empty: ${todoOnly.join(', ')}` : 'ok');
  add('evaluation tests', Boolean(challenge.evaluationTestsDir), challenge.evaluationTestsDir ? 'present' : 'missing evaluation_tests_directory');
  add('reference solution', Boolean(challenge.referenceSolutionDir), challenge.referenceSolutionDir ? 'present' : 'missing reference_solution_directory');
  if (challenge.referenceSolutionDir) {
    const strays = listFilesRecursive(challenge.referenceSolutionDir).filter((f) => f.startsWith(testsPrefix));
    add('solution does not replace tests', strays.length === 0, strays.length ? `solution overlays test files: ${strays.join(', ')}` : 'ok');
  }
  if (!challenge.evaluationTestsDir || !challenge.referenceSolutionDir) {
    return verification;
  }

  const run = async (label: string, overlayDir?: string): Promise<ExecutionResult | undefined> => {
    let staged;
    try {
      staged = stageForEvaluation(challenge, challenge.starterDir, tmpRoot, adapter, { overlayDir });
    } catch (error) {
      add(`${label}: staging`, false, errorMessage(error));
      return undefined;
    }
    try {
      return await runner.run({
        challengeId: challenge.id,
        sessionId: 'verify',
        profile: challenge.runner.profile,
        limits,
        sourceDir: staged.dir,
        suites: [
          { name: 'visible', files: staged.visibleFiles },
          { name: 'evaluation', files: staged.evaluationFiles },
        ],
      });
    } finally {
      staged.cleanup();
    }
  };

  // --- starter ---------------------------------------------------------------------
  const starter = await run('starter');
  if (starter) {
    verification.starter = { passed: starter.passed, failed: starter.failed, total: starter.total, status: starter.status };
    add('starter: runs in the sandbox', starter.status !== 'infrastructure-error', summarize(starter));
    add('starter: builds / parses', starter.compilation !== 'failed' && starter.compilation !== 'timeout', `compilation=${starter.compilation}`);
    add('starter: tests are collected', starter.total > 0, `${starter.total} tests`);
    add('starter: has the expected defects', starter.total > 0 && starter.failed > 0, `${starter.failed} of ${starter.total} tests fail`);
    const visible = starter.suites.find((s) => s.name === 'visible');
    add('starter: visible tests report individually', (visible?.tests.length ?? 0) > 0, `${visible?.tests.length ?? 0} visible test results`);
    add('starter: some visible tests already pass', (visible?.passed ?? 0) > 0, `${visible?.passed ?? 0} visible tests pass on the starter`);
  }

  // --- reference solution ----------------------------------------------------------
  const solution = await run('solution', challenge.referenceSolutionDir);
  if (solution) {
    verification.solution = { passed: solution.passed, failed: solution.failed, total: solution.total, status: solution.status };
    const failures = solution.suites.flatMap((s) => s.tests.filter((t) => t.status !== 'passed' && t.status !== 'skipped').map((t) => `${s.name}: ${t.name} - ${t.message ?? t.status}`));
    add('solution: passes every test', solution.status === 'passed', failures.length ? failures.slice(0, 8).join('\n') : summarize(solution));
    add(`solution: at least ${MIN_TESTS} tests`, solution.total >= MIN_TESTS, `${solution.total} tests`);
    const evaluation = solution.suites.find((s) => s.name === 'evaluation');
    add('solution: evaluation tests run', (evaluation?.total ?? 0) > 0, `${evaluation?.total ?? 0} evaluation tests`);
    const failedChecks = solution.qualityChecks.filter((c) => c.status === 'failed');
    add('solution: quality checks pass', failedChecks.length === 0, failedChecks.length ? failedChecks.map((c) => `${c.label}: ${c.detail ?? 'failed'}`).join('; ') : solution.qualityChecks.map((c) => `${c.id}=${c.status}`).join(', '));
    add('solution: structured result', typeof solution.exitCode === 'number' && solution.phases.length > 0 && solution.suites.length === 2, `${solution.phases.length} phases, ${solution.suites.length} suites`);
  }

  // --- time limits -----------------------------------------------------------------
  const probe = HANGING_TEST[challenge.runner.profile];
  const probeDir = path.join(tmpRoot, `probe-${Date.now().toString(36)}`);
  try {
    copyTree(challenge.starterDir, probeDir);
    copyTree(challenge.referenceSolutionDir, probeDir);
    const probeRel = path.posix.join(challenge.visibleTestsRelDir, probe.file);
    fs.writeFileSync(path.join(probeDir, probeRel), probe.content, 'utf8');
    const probeLimits: ResourceLimits = { ...limits, timeoutSeconds: Math.min(limits.timeoutSeconds, 6), caseTimeoutSeconds: 2 };
    const started = Date.now();
    const result = await runner.run({
      challengeId: challenge.id,
      sessionId: 'verify',
      profile: challenge.runner.profile,
      limits: probeLimits,
      sourceDir: probeDir,
      suites: [{ name: 'visible', files: [probeRel] }],
    });
    const elapsed = Date.now() - started;
    const cutOff = result.timedOut || result.suites.some((s) => s.status === 'timeout' || s.tests.some((t) => t.status === 'timeout'));
    add('time limit stops a never-ending test', cutOff && result.status !== 'passed', `${summarize(result)}; wall ${elapsed} ms`);
  } catch (error) {
    add('time limit stops a never-ending test', false, errorMessage(error));
  } finally {
    removeTree(probeDir);
  }

  verification.ok = checks.every((c) => c.ok);
  return verification;
}
