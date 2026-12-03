import * as fs from 'node:fs';
import * as path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  ADAPTERS,
  ExecutionImages,
  IMAGE_TAG_LENGTH,
  MarkerStreamParser,
  contextHash,
  cppAdapter,
  nodeAdapter,
  parseJUnit,
  pythonAdapter,
  sanitizeOutput,
  scoreSubmission,
  toCandidateView,
  clampLimits,
  defaultSettings,
  makeReadableBySandbox,
  type ExecutionResult,
  type RunnerProfile,
} from '../../src/index';
import { REPO_ROOT, cleanupTempDirs, tempDir, writeFiles } from '../helpers';

afterAll(cleanupTempDirs);

describe('JUnit parsing and adapters', () => {
  it('maps pytest classnames to files and keeps failure messages', () => {
    const xml = `<?xml version="1.0"?><testsuites><testsuite name="pytest"><testcase classname="tests.test_cache" name="test_ok" time="0.01"/><testcase classname="tests.test_cache.TestGroup" name="test_bad" time="0.02"><failure message="assert 1 == 2">long trace</failure></testcase></testsuite></testsuites>`;
    const results = pythonAdapter.toResults(parseJUnit(xml), { suiteFiles: ['tests/test_cache.py'] });
    expect(results).toEqual([
      expect.objectContaining({ id: 'tests/test_cache.py::test_ok', status: 'passed', durationMs: 10 }),
      expect.objectContaining({ name: 'TestGroup::test_bad', file: 'tests/test_cache.py', status: 'failed', message: 'assert 1 == 2' }),
    ]);
  });

  it('decodes numeric character references in failure messages', () => {
    const xml = `<testsuite><testcase classname="tests.test_a" name="test_x"><failure message="assert [1] == [2]&#10;  At index 0 &amp; more">trace&#10;line 2</failure></testcase></testsuite>`;
    const [testcase] = parseJUnit(xml);
    expect(testcase?.message).toBe('assert [1] == [2]\n  At index 0 & more');
    expect(testcase?.details).toBe('trace\nline 2');
    // The headline is the first line only, instead of one long line full of "&#10;".
    const [result] = pythonAdapter.toResults([testcase!], { suiteFiles: ['tests/test_a.py'] });
    expect(result?.message).toBe('assert [1] == [2]');
  });

  it('builds nested names for node:test suites', () => {
    const xml = `<testsuites><testsuite name="group"><testcase name="inner bad" time="0.1"><failure message="boom">Error: boom</failure></testcase></testsuite><testcase name="top ok" time="0"/></testsuites>`;
    const results = nodeAdapter.toResults(parseJUnit(xml), { suiteFiles: ['tests/a.js'], reportFile: 'tests/a.js' });
    expect(results.map((r) => [r.name, r.status])).toEqual([
      ['group > inner bad', 'failed'],
      ['top ok', 'passed'],
    ]);
  });

  it('expands per-case harness output from CTest and blames a crash on the unfinished case', () => {
    const out = '[rj-plan] a\n[rj-plan] b\n[rj-plan] c\n[rj-case] a | PASS | 3\n';
    const xml = `<testsuite><testcase name="test_x" status="fail"><failure message="SegFault"/><system-out>${out}</system-out></testcase></testsuite>`;
    const results = cppAdapter.toResults(parseJUnit(xml), { suiteFiles: ['tests/test_x.cpp'] });
    expect(results.map((r) => [r.name, r.status])).toEqual([
      ['a', 'passed'],
      ['b', 'failed'],
      ['c', 'not-run'],
    ]);
  });

  it('reports watchdog timeouts as timed-out cases', () => {
    const out = '[rj-plan] slow\n[rj-case] slow | FAIL | 5000 | timed out after 5000 ms\n';
    const xml = `<testsuite><testcase name="test_y" status="fail"><system-out>${out}</system-out></testcase></testsuite>`;
    expect(cppAdapter.toResults(parseJUnit(xml), { suiteFiles: [] })[0]?.status).toBe('timeout');
  });

  it('returns an empty list for broken XML instead of throwing', () => {
    expect(parseJUnit('<testsuite><testcase')).toEqual([]);
  });
});

describe('runner output protocol', () => {
  it('ignores marker lines that do not carry the run nonce', () => {
    const streamed: string[] = [];
    let t = 0;
    const parser = new MarkerStreamParser('n0nce', (l) => streamed.push(l), () => (t += 10));
    for (const line of ['::rj:n0nce::phase syntax start', 'ok', '::rj:FAKE::phase syntax end 0', '::rj:n0nce::phase syntax end 0', '::rj:n0nce::phase test:evaluation start', 'secret_test_name', '::rj:n0nce::phase test:evaluation end 1']) {
      parser.push(line);
    }
    expect(parser.parsed.phases.map((p) => [p.name, p.exitCode])).toEqual([
      ['syntax', 0],
      ['test:evaluation', 1],
    ]);
    expect(parser.parsed.phases[0]?.lines).toContain('::rj:FAKE::phase syntax end 0');
    expect(streamed.join('\n')).not.toContain('secret_test_name');
  });

  it('sanitises terminal escapes and container paths', () => {
    expect(sanitizeOutput('\u001b[31m/workspace/src/a.py\u001b[0m and /tmp/rj/build/x.o')).toBe('src/a.py and build/x.o');
  });

  it('clamps challenge limits to the administrator maximums', () => {
    const max = defaultSettings().execution.maxLimits;
    expect(clampLimits({ memoryMb: 99999, cpus: 64, timeoutSeconds: 9999, caseTimeoutSeconds: 9999, buildTimeoutSeconds: 9999, pids: 99999 }, max)).toEqual({
      memoryMb: 2048,
      cpus: 2,
      timeoutSeconds: 120,
      caseTimeoutSeconds: 60,
      buildTimeoutSeconds: 300,
      pids: 256,
    });
  });
});

function result(overrides: Partial<ExecutionResult> = {}): ExecutionResult {
  return {
    challengeId: 'c',
    sessionId: 's',
    profile: 'python-pytest',
    startedAt: '',
    status: 'failed',
    compilation: 'succeeded',
    passed: 0,
    failed: 0,
    total: 0,
    durationMs: 1,
    exitCode: 0,
    timedOut: false,
    oomKilled: false,
    limits: { memoryMb: 1, cpus: 1, timeoutSeconds: 1, caseTimeoutSeconds: 1, buildTimeoutSeconds: 1, pids: 8 },
    phases: [],
    suites: [
      { name: 'visible', status: 'failed', passed: 8, failed: 2, skipped: 0, total: 10, durationMs: 1, output: '', tests: Array.from({ length: 10 }, (_, i) => ({ id: `v${i}`, name: `v${i}`, status: i < 8 ? 'passed' : 'failed' })) },
      { name: 'evaluation', status: 'failed', passed: 5, failed: 5, skipped: 0, total: 10, durationMs: 1, output: 'hidden output', tests: Array.from({ length: 10 }, (_, i) => ({ id: `e${i}`, name: `hidden_${i}`, status: i < 5 ? 'passed' : 'failed' })) },
    ],
    qualityChecks: [
      { id: 'syntax', label: 'syntax', status: 'passed' },
      { id: 'lint', label: 'lint', status: 'failed' },
      { id: 'warnings', label: 'warnings', status: 'not-run' },
    ],
    diagnostics: '',
    ...overrides,
  };
}

describe('deterministic scoring', () => {
  const weights = { functional: 70, edgeCases: 15, codeQuality: 15 };
  const clean = { modified: [], missing: [] };

  it('weights the three categories and ignores checks that did not run', () => {
    const breakdown = scoreSubmission(result(), clean, weights);
    // 70*0.8 + 15*0.5 + 15*(2/3): syntax and integrity passed, lint failed, warnings not run.
    expect(breakdown.score).toBe(73.5);
    expect(breakdown.categories.find((c) => c.id === 'code-quality')).toMatchObject({ passed: 2, total: 3 });
    expect(breakdown.passed).toBe(false);
  });

  it('re-normalises weights when a category has nothing to run', () => {
    const noEval = result({ suites: [result().suites[0]!, { ...result().suites[1]!, status: 'passed', passed: 0, total: 0, tests: [] }] });
    const breakdown = scoreSubmission(noEval, clean, weights);
    expect(breakdown.categories.find((c) => c.id === 'edge-cases')?.ran).toBe(false);
    expect(breakdown.score).toBeCloseTo((70 * 0.8 + 15 * (2 / 3)) / 0.85, 0);
  });

  it('scores zero for tests when the code does not compile', () => {
    const breakdown = scoreSubmission(result({ compilation: 'failed', status: 'compile-error' }), clean, weights);
    expect(breakdown.categories.filter((c) => c.id !== 'code-quality').every((c) => c.ratio === 0)).toBe(true);
  });

  it('is fully deterministic', () => {
    expect(scoreSubmission(result(), clean, weights)).toEqual(scoreSubmission(result(), clean, weights));
  });

  it('strips evaluation test names and output from the candidate view', () => {
    const view = toCandidateView(result());
    expect(view.suites[1]).toMatchObject({ passed: 5, total: 10, tests: [], output: '' });
    expect(JSON.stringify(view)).not.toContain('hidden_');
  });
});

describe('hash-based image tags', () => {
  const context = (files: Record<string, string>): string => {
    const dir = tempDir('rj-docker-ctx-');
    writeFiles(dir, files);
    return dir;
  };

  it('derives a stable tag from the Dockerfile and runner scripts', () => {
    const a = context({ Dockerfile: 'FROM alpine:3.21\n', 'run-tests.sh': 'echo hi\n' });
    const b = context({ 'run-tests.sh': 'echo hi\n', Dockerfile: 'FROM alpine:3.21\n' });
    expect(contextHash(a)).toMatch(new RegExp(`^[0-9a-f]{${IMAGE_TAG_LENGTH}}$`));
    expect(contextHash(a)).toBe(contextHash(b));
  });

  it('changes the tag when any file changes, is added, removed or renamed', () => {
    const base = { Dockerfile: 'FROM alpine:3.21\n', 'run-tests.sh': 'echo hi\n' };
    const hashes = [
      contextHash(context(base)),
      contextHash(context({ ...base, 'run-tests.sh': 'echo hello\n' })),
      contextHash(context({ ...base, 'syntax-check.cjs': '' })),
      contextHash(context({ Dockerfile: base.Dockerfile })),
      contextHash(context({ Dockerfile: base.Dockerfile, 'run.sh': base['run-tests.sh'] })),
      // Moving bytes between files must not collide either.
      contextHash(context({ Dockerfile: 'FROM alpine:3.21\necho hi\n', 'run-tests.sh': '' })),
    ];
    expect(new Set(hashes).size).toBe(hashes.length);
  });

  it('tags each built-in image with the hash of its own build context', () => {
    const images = new ExecutionImages(path.join(REPO_ROOT, 'docker'));
    const tags = new Set<string>();
    for (const profile of Object.keys(ADAPTERS) as RunnerProfile[]) {
      const adapter = ADAPTERS[profile];
      expect(images.contextDir(profile)).toBe(path.join(REPO_ROOT, 'docker', adapter.dockerContext));
      expect(images.image(profile)).toBe(`${adapter.imageRepository}:${contextHash(images.contextDir(profile))}`);
      tags.add(images.tag(profile));
    }
    expect(tags.size).toBe(3);
  });

  it('picks up a changed runner script without a restart', () => {
    const dir = tempDir('rj-docker-assets-');
    writeFiles(dir, { 'python/Dockerfile': 'FROM python:3.12-slim\n', 'python/run-tests.sh': 'v1\n' });
    const images = new ExecutionImages(dir);
    const before = images.image('python-pytest');
    fs.writeFileSync(path.join(dir, 'python', 'run-tests.sh'), 'v2\n');
    expect(images.image('python-pytest')).not.toBe(before);
    expect(images.image('python-pytest').startsWith('oa-practice/runner-python:')).toBe(true);
  });
});

describe('sandbox mount permissions', () => {
  // POSIX modes only mean something off Windows; CI runs this on Linux.
  it.skipIf(process.platform === 'win32')('lets the non-root sandbox user read a private source tree', () => {
    const root = tempDir('rj-perm-');
    writeFiles(root, { 'src/a.py': 'x = 1\n', 'run.sh': '#!/bin/sh\n', '.git/config': '[core]\n' });
    fs.chmodSync(path.join(root, 'src/a.py'), 0o600);
    fs.chmodSync(path.join(root, 'run.sh'), 0o700);
    fs.chmodSync(path.join(root, '.git/config'), 0o600);
    fs.chmodSync(path.join(root, 'src'), 0o700);
    fs.chmodSync(root, 0o700);

    makeReadableBySandbox(root);

    const mode = (p: string): number => fs.statSync(path.join(root, p)).mode & 0o777;
    expect(mode('.')).toBe(0o755);
    expect(mode('src')).toBe(0o755);
    expect(mode('src/a.py')).toBe(0o644);
    // Read is added, but execute is never added to files and existing bits are kept.
    expect(mode('run.sh')).toBe(0o744);
    // The sandbox never reads .git, so it is left alone.
    expect(mode('.git/config')).toBe(0o600);
  });

  it('does nothing on Windows', () => {
    const root = tempDir('rj-perm-');
    writeFiles(root, { 'a.txt': 'a' });
    const before = fs.statSync(path.join(root, 'a.txt')).mode;
    makeReadableBySandbox(root, 'win32');
    expect(fs.statSync(path.join(root, 'a.txt')).mode).toBe(before);
  });
});
