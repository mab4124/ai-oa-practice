import * as fs from 'node:fs';
import * as path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { DOCTOR_FIXES, DockerManager, RepoJudge, doctorProblems, silentLogger, type DoctorCheck, type DoctorReport } from '../../src/index';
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
    const core = RepoJudge.open({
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
