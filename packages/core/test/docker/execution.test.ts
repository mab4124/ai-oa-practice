import * as path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { ADAPTERS, DockerManager, ExecutionImages, MANAGED_LABEL, TestRunner, runProcess, silentLogger, type ResourceLimits, type RunnerProfile } from '../../src/index';
import { REPO_ROOT, cleanupTempDirs, tempDir, writeFiles } from '../helpers';

/**
 * Integration tests against the real Docker engine. They are skipped (with a message)
 * when Docker or the AI OA Practice images are not available, e.g. on CI without Docker.
 */
const docker = new DockerManager('docker', silentLogger);
const images = new ExecutionImages(path.join(REPO_ROOT, 'docker'));
const runner = new TestRunner(docker, silentLogger, images);
const LIMITS: ResourceLimits = { memoryMb: 256, cpus: 1, timeoutSeconds: 20, caseTimeoutSeconds: 5, buildTimeoutSeconds: 120, pids: 64 };

// Decided before the tests are collected, so unavailable Docker skips instead of failing.
async function availability(): Promise<string | undefined> {
  const status = await docker.status();
  if (!status.available) return status.reason ?? 'Docker unavailable';
  for (const profile of Object.keys(ADAPTERS) as RunnerProfile[]) {
    const image = images.image(profile);
    if (!(await docker.imageExists(image))) return `${image} is not built (run "npm run docker:build")`;
  }
  return undefined;
}
const skipReason = await availability();
const ready = skipReason === undefined;
// CI sets OA_PRACTICE_REQUIRE_DOCKER so that a missing engine or image fails the run
// instead of silently skipping every sandbox test.
if (!ready && process.env.OA_PRACTICE_REQUIRE_DOCKER === '1') {
  throw new Error(`OA_PRACTICE_REQUIRE_DOCKER is set but the Docker suites cannot run: ${skipReason}`);
}

afterAll(cleanupTempDirs);

async function managedContainers(): Promise<string[]> {
  const result = await runProcess('docker', ['ps', '--all', '--quiet', '--filter', `label=${MANAGED_LABEL}`]);
  return result.stdout.split('\n').filter(Boolean);
}

function pythonProject(tests: string): string {
  const dir = tempDir('rj-docker-');
  writeFiles(dir, { 'pkg/__init__.py': '', 'tests/test_sandbox.py': tests });
  return dir;
}

const run = (sourceDir: string, files: string[], profile: keyof typeof ADAPTERS = 'python-pytest', limits = LIMITS) =>
  runner.run({ challengeId: 'docker-test', sessionId: 'docker-test', profile, limits, sourceDir, suites: [{ name: 'visible', files }] });

describe('sandboxed execution', () => {
  it.runIf(ready)('isolates the network, runs as non-root and mounts the source read-only', async () => {
    const dir = pythonProject(`import os, socket, pytest

def test_no_network():
    with pytest.raises(OSError):
        socket.create_connection(("1.1.1.1", 53), timeout=3)

def test_no_dns():
    with pytest.raises(OSError):
        socket.getaddrinfo("example.com", 80)

def test_not_root():
    assert os.getuid() != 0

def test_source_is_read_only():
    with pytest.raises(OSError):
        open("/workspace/evil.txt", "w")

def test_tmp_is_writable():
    with open("/tmp/scratch.txt", "w") as handle:
        handle.write("ok")
`);
    const result = await run(dir, ['tests/test_sandbox.py']);
    expect(result.status, JSON.stringify(result.suites[0]?.tests.filter((t) => t.status !== 'passed'))).toBe('passed');
    expect(result.passed).toBe(5);
  });

  it.runIf(ready)('enforces the memory limit', async () => {
    const dir = pythonProject('def test_allocate():\n    blocks = [bytearray(64 * 1024 * 1024) for _ in range(16)]\n    assert len(blocks) == 16\n');
    const result = await run(dir, ['tests/test_sandbox.py'], 'python-pytest', { ...LIMITS, memoryMb: 128 });
    expect(['memory-limit', 'failed']).toContain(result.status);
    expect(result.passed).toBe(0);
  });

  it.runIf(ready)('enforces the process limit', async () => {
    const dir = pythonProject(`import threading, time, pytest

def test_too_many_threads():
    threads = []
    with pytest.raises(RuntimeError):
        for _ in range(500):
            t = threading.Thread(target=time.sleep, args=(5,), daemon=True)
            t.start()
            threads.append(t)
`);
    const result = await run(dir, ['tests/test_sandbox.py'], 'python-pytest', { ...LIMITS, pids: 32 });
    expect(result.passed, JSON.stringify(result.suites[0]?.tests)).toBe(1);
  });

  it.runIf(ready)('stops a test that never finishes', async () => {
    const dir = pythonProject('def test_forever():\n    while True:\n        pass\n\ndef test_after():\n    assert True\n');
    const started = Date.now();
    const result = await run(dir, ['tests/test_sandbox.py'], 'python-pytest', { ...LIMITS, caseTimeoutSeconds: 2 });
    expect(Date.now() - started).toBeLessThan(60_000);
    expect(result.suites[0]?.tests.find((t) => t.name === 'test_forever')?.status).toBe('timeout');
    expect(result.suites[0]?.tests.find((t) => t.name === 'test_after')?.status).toBe('passed');
  });

  it.runIf(ready)('reports compilation failures for C++', async () => {
    const dir = tempDir('rj-docker-');
    writeFiles(dir, {
      'CMakeLists.txt': 'cmake_minimum_required(VERSION 3.20)\nproject(broken CXX)\nenable_testing()\nadd_executable(test_broken tests/test_broken.cpp)\nadd_test(NAME test_broken COMMAND test_broken)\n',
      'tests/test_broken.cpp': 'int main() { return this is not cpp; }\n',
    });
    const result = await run(dir, ['tests/test_broken.cpp'], 'cpp-cmake-ctest');
    expect(result.status).toBe('compile-error');
    expect(result.compilation).toBe('failed');
    expect(result.diagnostics).toMatch(/error/);
    expect(result.qualityChecks.find((c) => c.id === 'compilation')?.status).toBe('failed');
  });

  it.runIf(ready)('runs Node.js tests with structured per-test results', async () => {
    const dir = tempDir('rj-docker-');
    writeFiles(dir, {
      'tests/test_a.js': "const { test } = require('node:test');\nconst assert = require('node:assert');\ntest('passes', () => {});\ntest('fails', () => assert.equal(1, 2));\n",
    });
    const result = await run(dir, ['tests/test_a.js'], 'node-test');
    expect(result.suites[0]?.tests.map((t) => [t.name, t.status, t.file])).toEqual([
      ['passes', 'passed', 'tests/test_a.js'],
      ['fails', 'failed', 'tests/test_a.js'],
    ]);
    expect(result.status).toBe('failed');
    expect(typeof result.durationMs).toBe('number');
  });

  it.runIf(ready)('removes every container it creates', async () => {
    const before = await managedContainers();
    const dir = pythonProject('def test_ok():\n    assert True\n');
    await run(dir, ['tests/test_sandbox.py']);
    const after = await managedContainers();
    expect(after.filter((id) => !before.includes(id))).toEqual([]);
  });

  it.runIf(ready)('cancels a run when asked and still cleans up', async () => {
    const dir = pythonProject('import time\n\ndef test_slow():\n    time.sleep(30)\n');
    const controller = new AbortController();
    const pending = runner.run({ challengeId: 'docker-test', sessionId: 'docker-test', profile: 'python-pytest', limits: { ...LIMITS, caseTimeoutSeconds: 60, timeoutSeconds: 60 }, sourceDir: dir, suites: [{ name: 'visible', files: ['tests/test_sandbox.py'] }], signal: controller.signal });
    setTimeout(() => controller.abort(), 3000);
    const result = await pending;
    expect(result.status).toBe('infrastructure-error');
    expect(result.infrastructureMessage).toMatch(/cancelled/);
    expect(await managedContainers()).toEqual([]);
  });

  it('explains why the Docker suite was skipped', () => {
    if (!ready) console.warn(`Docker integration tests skipped: ${skipReason}`);
    expect(true).toBe(true);
  });
});
