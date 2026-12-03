import * as fs from 'node:fs';
import * as path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { LEGACY_STARTER_REF, OaPractice, STARTER_REF, computeTimer, formatDuration, isPathInside, resolveDataRoot, resolveInside, timerWarning } from '../../src/index';
import { cleanupTempDirs, makeChallengeBundle, tempDir } from '../helpers';

afterAll(cleanupTempDirs);

function openCore(clock?: () => Date): { core: OaPractice; dataDir: string; assets: string } {
  const assets = tempDir('rj-assets-');
  makeChallengeBundle(path.join(assets, 'challenges'));
  const dataDir = tempDir('rj-data-');
  return { core: OaPractice.open({ dataDir, assetsDir: assets, clock }), dataDir, assets };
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
    expect(backupRef).toMatch(/^refs\/oa-practice\/backup\//);
    expect(fs.readFileSync(path.join(ws, 'demo/core.py'), 'utf8')).toContain('a - b');
    expect(fs.existsSync(path.join(ws, 'demo/extra.py'))).toBe(false);
    expect(await core.workspaces.changedFiles(ws)).toEqual([]);
    expect(fs.readFileSync(path.join(assets, 'challenges/demo/starter/demo/core.py'), 'utf8')).toContain('a - b');
    core.close();
  });

  it('keeps workspaces created before the rename working', async () => {
    const { core, dataDir, assets } = openCore();
    const session = await core.startSession('demo-challenge', { type: 'practice' });
    const ws = session.workspacePath;
    // Recreate the old layout: the starter state only under refs/repojudge/starter.
    const starter = await core.git.revParse(ws, STARTER_REF);
    await core.git.run(ws, ['update-ref', LEGACY_STARTER_REF, starter!]);
    await core.git.run(ws, ['update-ref', '-d', STARTER_REF]);
    core.close();

    const reopened = OaPractice.open({ dataDir, assetsDir: assets });
    fs.writeFileSync(path.join(ws, 'demo/core.py'), 'def add(a, b):\n    return a + b\n');
    expect(await reopened.workspaces.changedFiles(ws)).toEqual(['demo/core.py']);
    expect(await reopened.git.revParse(ws, STARTER_REF)).toBe(starter);
    await reopened.resetSession(session.id);
    expect(fs.readFileSync(path.join(ws, 'demo/core.py'), 'utf8')).toContain('a - b');
    reopened.close();
  });

  it('uses the data folder from before the rename when only that one exists', () => {
    const saved = { current: process.env.OA_PRACTICE_HOME, legacy: process.env.REPOJUDGE_HOME };
    delete process.env.OA_PRACTICE_HOME;
    delete process.env.REPOJUDGE_HOME;
    try {
      const home = tempDir('rj-home-');
      expect(resolveDataRoot(undefined, home)).toBe(path.join(home, '.oa-practice'));
      fs.mkdirSync(path.join(home, '.repojudge'));
      expect(resolveDataRoot(undefined, home)).toBe(path.join(home, '.repojudge'));
      fs.mkdirSync(path.join(home, '.oa-practice'));
      expect(resolveDataRoot(undefined, home)).toBe(path.join(home, '.oa-practice'));
      process.env.REPOJUDGE_HOME = path.join(home, 'old-env');
      expect(resolveDataRoot(undefined, home)).toBe(path.join(home, 'old-env'));
      process.env.OA_PRACTICE_HOME = path.join(home, 'new-env');
      expect(resolveDataRoot(undefined, home)).toBe(path.join(home, 'new-env'));
    } finally {
      for (const [key, value] of [['OA_PRACTICE_HOME', saved.current], ['REPOJUDGE_HOME', saved.legacy]] as const) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  it('persists sessions across restarts and finds them by workspace path', async () => {
    const assets = tempDir('rj-assets-');
    makeChallengeBundle(path.join(assets, 'challenges'));
    const dataDir = tempDir('rj-data-');
    let core = OaPractice.open({ dataDir, assetsDir: assets });
    const session = await core.startSession('demo-challenge', { type: 'timed', durationMinutes: 30 });
    core.close();

    core = OaPractice.open({ dataDir, assetsDir: assets });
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

  it('warns once at 10 and at 5 minutes left in a timed assessment', async () => {
    const start = Date.parse('2026-01-01T10:00:00Z');
    let now = new Date(start);
    const { core } = openCore(() => now);
    const session = await core.startSession('demo-challenge', { type: 'timed', durationMinutes: 30 });
    const at = (secondsLeft: number, shown: number[]) => {
      now = new Date(start + (30 * 60 - secondsLeft) * 1000);
      return timerWarning(session, core.sessions.timer(session), shown);
    };

    expect(at(11 * 60, [])).toEqual({ shown: [] });
    const ten = at(600, []);
    expect(ten.warning).toMatchObject({ threshold: 600, minutesLeft: 10 });
    expect(ten.warning?.message).toMatch(/^10 minutes left/);
    expect(ten.shown).toEqual([600]);
    // Not repeated while the next threshold has not been reached.
    expect(at(420, ten.shown).warning).toBeUndefined();
    const five = at(299, ten.shown);
    expect(five.warning).toMatchObject({ threshold: 300, minutesLeft: 5 });
    expect(five.shown).toEqual([600, 300]);
    expect(at(60, five.shown).warning).toBeUndefined();
    expect(at(30, []).warning?.message).toMatch(/^1 minute left/);
    // After a long absence only the most urgent warning is shown, and both are recorded.
    expect(at(200, [])).toMatchObject({ warning: { threshold: 300 }, shown: [600, 300] });
    // Nothing once time is up, after submission, or for practice sessions.
    expect(at(0, []).warning).toBeUndefined();
    expect(timerWarning({ ...session, status: 'submitted' }, core.sessions.timer(session), []).warning).toBeUndefined();
    const practice = await core.startSession('demo-challenge', { type: 'practice' });
    expect(timerWarning(practice, core.sessions.timer(practice), []).warning).toBeUndefined();
    core.close();
  });

  it('skips warnings that would fire as a short assessment starts', async () => {
    const now = new Date('2026-01-01T10:00:00Z');
    const { core } = openCore(() => now);
    const five = await core.startSession('demo-challenge', { type: 'timed', durationMinutes: 5 });
    expect(timerWarning(five, core.sessions.timer(five), []).warning).toBeUndefined();
    const eight = await core.startSession('demo-challenge', { type: 'timed', durationMinutes: 8 });
    expect(timerWarning(eight, core.sessions.timer(eight), []).warning).toBeUndefined();
    core.close();
  });
});
