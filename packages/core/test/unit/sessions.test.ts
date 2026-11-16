import * as fs from 'node:fs';
import * as path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { RepoJudge, STARTER_REF, computeTimer, formatDuration, isPathInside, resolveInside } from '../../src/index';
import { cleanupTempDirs, makeChallengeBundle, tempDir } from '../helpers';

afterAll(cleanupTempDirs);

function openCore(clock?: () => Date): { core: RepoJudge; dataDir: string; assets: string } {
  const assets = tempDir('rj-assets-');
  makeChallengeBundle(path.join(assets, 'challenges'));
  const dataDir = tempDir('rj-data-');
  return { core: RepoJudge.open({ dataDir, assetsDir: assets, clock }), dataDir, assets };
}

describe('path safety', () => {
  it('rejects traversal and absolute paths', () => {
    const root = tempDir();
    expect(() => resolveInside(root, '../outside')).toThrow();
    expect(() => resolveInside(root, 'a/../../outside')).toThrow();
    expect(() => resolveInside(root, path.resolve(root, 'x'))).toThrow(/relative/);
    expect(() => resolveInside(root, 'C:\\x')).toThrow(/relative/);
    expect(resolveInside(root, 'a/b.txt')).toBe(path.join(root, 'a', 'b.txt'));
    expect(isPathInside(path.join(root, 'a'), root)).toBe(true);
    expect(isPathInside(`${root}-sibling`, root)).toBe(false);
  });
});

describe('sessions and workspaces', () => {
  it('copies only candidate-visible files into an isolated git workspace', async () => {
    const { core } = openCore();
    const session = await core.startSession('demo-challenge', { type: 'practice' });
    const ws = session.workspacePath;

    expect(isPathInside(ws, core.paths.workspaces)).toBe(true);
    expect(fs.existsSync(path.join(ws, 'demo/core.py'))).toBe(true);
    expect(fs.existsSync(path.join(ws, 'tests/test_core.py'))).toBe(true);
    expect(fs.existsSync(path.join(ws, 'PROBLEM.md'))).toBe(true);
    // Evaluation tests and the reference solution never reach the workspace.
    const all = fs.readdirSync(ws, { recursive: true }).map(String);
    expect(all.some((f) => f.includes('test_secret'))).toBe(false);
    expect(fs.readFileSync(path.join(ws, 'demo/core.py'), 'utf8')).toContain('a - b');
    expect(await core.git.revParse(ws, STARTER_REF)).toMatch(/^[0-9a-f]{40}$/);
    expect(await core.workspaces.changedFiles(ws)).toEqual([]);
    core.close();
  });

  it('tracks changes, produces diffs including new files, and resets without touching the bundle', async () => {
    const { core, assets } = openCore();
    const session = await core.startSession('demo-challenge', { type: 'practice' });
    const ws = session.workspacePath;
    fs.writeFileSync(path.join(ws, 'demo/core.py'), 'def add(a, b):\n    return a + b\n');
    fs.writeFileSync(path.join(ws, 'demo/extra.py'), 'VALUE = 1\n');

    expect(await core.workspaces.changedFiles(ws)).toEqual(['demo/core.py', 'demo/extra.py']);
    const diff = await core.workspaces.diff(ws);
    expect(diff).toContain('-    return a - b');
    expect(diff).toContain('+    return a + b');
    expect(diff).toContain('+++ b/demo/extra.py');

    // A candidate commit is kept reachable after the reset.
    await core.git.run(ws, ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qam', 'wip']);
    const { backupRef } = await core.resetSession(session.id);
    expect(backupRef).toMatch(/^refs\/repojudge\/backup\//);
    expect(fs.readFileSync(path.join(ws, 'demo/core.py'), 'utf8')).toContain('a - b');
    expect(fs.existsSync(path.join(ws, 'demo/extra.py'))).toBe(false);
    expect(await core.workspaces.changedFiles(ws)).toEqual([]);
    expect(fs.readFileSync(path.join(assets, 'challenges/demo/starter/demo/core.py'), 'utf8')).toContain('a - b');
    core.close();
  });

  it('persists sessions across restarts and finds them by workspace path', async () => {
    const assets = tempDir('rj-assets-');
    makeChallengeBundle(path.join(assets, 'challenges'));
    const dataDir = tempDir('rj-data-');
    let core = RepoJudge.open({ dataDir, assetsDir: assets });
    const session = await core.startSession('demo-challenge', { type: 'timed', durationMinutes: 30 });
    core.close();

    core = RepoJudge.open({ dataDir, assetsDir: assets });
    const restored = core.sessions.get(session.id);
    expect(restored.type).toBe('timed');
    expect(restored.durationSeconds).toBe(1800);
    expect(core.sessions.findByWorkspacePath(session.workspacePath)?.id).toBe(session.id);
    expect(core.sessions.findByWorkspacePath(path.join(session.workspacePath, 'demo'))?.id).toBe(session.id);
    expect(core.db.schemaVersion()).toBe(1);
    core.close();
  });

  it('disables AI by default for timed sessions and keeps an explicit choice', async () => {
    const { core } = openCore();
    expect((await core.startSession('demo-challenge', { type: 'timed' })).aiEnabled).toBe(false);
    expect((await core.startSession('demo-challenge', { type: 'timed', aiEnabled: true })).aiEnabled).toBe(true);
    expect((await core.startSession('demo-challenge', { type: 'practice' })).aiEnabled).toBe(true);
    await expect(core.startSession('demo-challenge', { type: 'timed', durationMinutes: 0 })).rejects.toThrow(/duration/);
    core.close();
  });

  it('derives timers from wall-clock timestamps', async () => {
    let now = new Date('2026-01-01T10:00:00Z');
    const { core } = openCore(() => now);
    const session = await core.startSession('demo-challenge', { type: 'timed', durationMinutes: 25 });

    now = new Date('2026-01-01T10:10:30Z');
    const running = core.sessions.timer(core.sessions.get(session.id));
    expect(running.remainingSeconds).toBe(25 * 60 - 630);
    expect(running.expired).toBe(false);
    expect(formatDuration(running.remainingSeconds ?? 0)).toBe('14:30');

    now = new Date('2026-01-01T11:00:00Z');
    expect(core.sessions.timer(core.sessions.get(session.id)).expired).toBe(true);
    expect(computeTimer({ ...session, submittedAt: '2026-01-01T10:05:00Z' }, now).elapsedSeconds).toBe(300);
    core.close();
  });
});
