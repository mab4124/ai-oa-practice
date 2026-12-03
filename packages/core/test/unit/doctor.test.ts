import * as fs from 'node:fs';
import * as path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { DOCTOR_FIXES, DockerManager, ExecutionImages, OaPractice, doctorProblems, silentLogger, type DoctorCheck, type DoctorReport } from '../../src/index';
import { cleanupTempDirs, makeChallengeBundle, tempDir } from '../helpers';

afterAll(cleanupTempDirs);

function report(checks: DoctorCheck[]): DoctorReport {
  return { checks, coreReady: true, executionReady: false, aiReady: false };
}

describe('doctor fixes', () => {
  it('offers a fix for every failed or warning check, with Retry last', () => {
    const problems = doctorProblems(
      report([
        { id: 'node', label: 'Node.js runtime', status: 'ok', detail: 'v22' },
        { id: 'image-python', label: 'Execution image (python)', status: 'warning', detail: 'not built', fixes: ['build-images'] },
        { id: 'git', label: 'Git', status: 'error', detail: 'not found' },
        { id: 'docker', label: 'Docker engine', status: 'error', detail: 'missing', fixes: ['open-docker-download', 'retry'] },
        { id: 'ollama-model', label: 'AI model', status: 'warning', detail: 'none selected', fixes: ['select-model'] },
      ]),
    );
    // Errors first, then warnings, each group in report order; ok checks are left out.
    expect(problems.map((p) => p.check.id)).toEqual(['git', 'docker', 'image-python', 'ollama-model']);
    for (const problem of problems) {
      expect(problem.fixes.length).toBeGreaterThan(0);
      expect(problem.fixes.at(-1)).toEqual(DOCTOR_FIXES.retry);
      expect(new Set(problem.fixes.map((f) => f.action)).size).toBe(problem.fixes.length);
    }
    expect(problems[0]!.fixes.map((f) => f.action)).toEqual(['retry']);
    expect(problems[1]!.fixes.map((f) => f.action)).toEqual(['open-docker-download', 'retry']);
    expect(problems[2]!.fixes.map((f) => f.action)).toEqual(['build-images', 'retry']);
    expect(problems[3]!.fixes.map((f) => f.label)).toEqual(['Select Model', 'Retry']);
  });

  it('returns no problems when every check is ok', () => {
    expect(doctorProblems(report([{ id: 'git', label: 'Git', status: 'ok', detail: '2.45' }]))).toEqual([]);
  });

  it('suggests downloading Docker when the docker command is missing and the Ollama guide when Ollama is down', async () => {
    const assets = tempDir('rj-assets-');
    makeChallengeBundle(path.join(assets, 'challenges'));
    const core = OaPractice.open({
      dataDir: tempDir('rj-data-'),
      assetsDir: assets,
      settingsOverride: {
        execution: { dockerPath: path.join(assets, 'no-such-docker') },
        // Port 9 (discard) is closed on test machines, so the connection is refused at once.
        ai: { enabled: true, endpoint: 'http://127.0.0.1:9' },
      },
    });
    try {
      const doctor = await core.doctor();
      const problems = doctorProblems(doctor);
      const docker = problems.find((p) => p.check.id === 'docker');
      expect(docker?.check.status).toBe('error');
      expect(docker?.fixes.map((f) => f.action)).toEqual(['open-docker-download', 'retry']);
      const ollama = problems.find((p) => p.check.id === 'ollama');
      expect(ollama?.fixes.map((f) => f.action)).toEqual(['open-ollama-guide', 'retry']);
      // Without Docker the image checks are not run, so no build is offered.
      expect(problems.some((p) => p.fixes.some((f) => f.action === 'build-images'))).toBe(false);
    } finally {
      core.close();
    }
  });
});

describe('Docker status', () => {
  const fakeDocker = (script: string): string => {
    const dir = tempDir('rj-fake-docker-');
    const file = path.join(dir, 'docker');
    fs.writeFileSync(file, `#!/bin/sh\n${script}\n`, { mode: 0o755 });
    return file;
  };

  it('tells a missing docker command apart from a stopped engine', async () => {
    const missing = await new DockerManager(path.join(tempDir(), 'no-such-docker'), silentLogger).status();
    expect(missing).toMatchObject({ available: false, problem: 'not-installed' });
    expect(missing.hint).toMatch(/Install Docker/);
  });

  it.skipIf(process.platform === 'win32')('reports a stopped engine and a running one', async () => {
    const stopped = await new DockerManager(fakeDocker('echo "Cannot connect to the Docker daemon" >&2; exit 1'), silentLogger).status();
    expect(stopped).toMatchObject({ available: false, problem: 'not-running' });
    expect(stopped.hint).toMatch(/Start Docker/);
    const running = await new DockerManager(fakeDocker('echo 29.3.0'), silentLogger).status();
    expect(running).toEqual({ available: true, version: '29.3.0' });
  });
});

describe('execution image checks', () => {
  it.skipIf(process.platform === 'win32')('reports images out of date when only an older tag exists', async () => {
    const assets = tempDir('rj-assets-');
    makeChallengeBundle(path.join(assets, 'challenges'));
    for (const context of ['cpp', 'python', 'nodejs']) {
      fs.mkdirSync(path.join(assets, 'docker', context), { recursive: true });
      fs.writeFileSync(path.join(assets, 'docker', context, 'Dockerfile'), `FROM example/${context}\n`);
    }
    const cppImage = new ExecutionImages(path.join(assets, 'docker')).image('cpp-cmake-ctest');
    // A fake docker: the engine runs, the current C++ image exists, Python has only the
    // old manually versioned tag "1", and Node.js has never been built.
    const docker = path.join(tempDir('rj-fake-docker-'), 'docker');
    fs.writeFileSync(
      docker,
      [
        '#!/bin/sh',
        'case "$1 $2" in',
        '  "version --format") echo 29.3.0 ;;',
        `  "image inspect") [ "$5" = "${cppImage}" ] && echo sha256:abc && exit 0; exit 1 ;;`,
        '  "image ls") [ "$5" = "oa-practice/runner-python" ] && printf "1\\n<none>\\n"; exit 0 ;;',
        '  *) exit 1 ;;',
        'esac',
        '',
      ].join('\n'),
      { mode: 0o755 },
    );
    const withFake = OaPractice.open({
      dataDir: tempDir('rj-data-'),
      assetsDir: assets,
      settingsOverride: { ai: { enabled: false }, execution: { dockerPath: docker } },
    });
    try {
      const report = await withFake.doctor();
      const byId = new Map(report.checks.map((c) => [c.id, c]));
      expect(byId.get('image-cpp')).toMatchObject({ status: 'ok', detail: cppImage });
      const python = byId.get('image-python');
      expect(python).toMatchObject({ status: 'warning', outdated: true, fixes: ['build-images'] });
      expect(python?.detail).toContain('images out of date: oa-practice/runner-python:1');
      expect(python?.detail).toContain(withFake.imageFor('python-pytest'));
      const node = byId.get('image-nodejs');
      expect(node).toMatchObject({ status: 'warning', detail: `${withFake.imageFor('node-test')} is not built` });
      expect(node?.outdated).toBeUndefined();
      expect(report.executionReady).toBe(false);
    } finally {
      withFake.close();
    }
  });
});
