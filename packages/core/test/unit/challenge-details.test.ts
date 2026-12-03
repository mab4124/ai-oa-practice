import * as fs from 'node:fs';
import * as path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { ChallengeCatalog, OaPractice, bestAttempt, countFiles, parseManifestText, type Session } from '../../src/index';
import { REPO_ROOT, cleanupTempDirs, makeChallengeBundle, tempDir, writeFiles } from '../helpers';

afterAll(cleanupTempDirs);

function session(overrides: Partial<Session>): Session {
  return {
    id: 's',
    challengeId: 'demo-challenge',
    challengeTitle: 'Demo Challenge',
    type: 'practice',
    status: 'active',
    aiEnabled: true,
    startedAt: '2026-11-30T10:00:00.000Z',
    lastModifiedAt: '2026-11-30T10:00:00.000Z',
    language: 'python',
    workspacePath: '/tmp/x',
    changedFiles: [],
    ...overrides,
  };
}

describe('challenge details', () => {
  it('accepts optional skill tags in the manifest and limits them', () => {
    const base = fs.readFileSync(path.join(REPO_ROOT, 'challenges/python/cachebox/challenge.yaml'), 'utf8');
    expect(parseManifestText(base, 'x.yaml').skills.length).toBeGreaterThan(0);
    const without = base.replace(/^skills:\n(?: {2}- .*\n)+/m, '');
    expect(parseManifestText(without, 'x.yaml').skills).toEqual([]);
    const tooMany = base.replace(/^skills:\n/m, `skills:\n${Array.from({ length: 8 }, (_, i) => `  - Skill ${i}\n`).join('')}`);
    expect(() => parseManifestText(tooMany, 'x.yaml')).toThrow(/skills/);
  });

  it('gives every built-in challenge skill tags', () => {
    const catalog = new ChallengeCatalog([{ dir: path.join(REPO_ROOT, 'challenges'), source: 'builtin' }]);
    expect(catalog.errors()).toEqual([]);
    for (const challenge of catalog.list()) expect(challenge.skills.length, challenge.id).toBeGreaterThanOrEqual(2);
  });

  it('counts regular files recursively', () => {
    const dir = tempDir();
    writeFiles(dir, { 'a.txt': 'a', 'src/b.py': 'b', 'src/deep/c.py': 'c' });
    fs.mkdirSync(path.join(dir, 'empty'));
    expect(countFiles(dir)).toBe(3);
    expect(countFiles(path.join(dir, 'missing'))).toBe(0);
  });

  it('takes the best score of submitted sessions only', () => {
    expect(bestAttempt([])).toEqual({ attempts: 0, bestScore: undefined });
    const sessions = [
      session({ status: 'submitted', finalResult: { score: 62, passed: false, submissionId: 1 } }),
      session({ status: 'submitted', finalResult: { score: 91, passed: true, submissionId: 2 } }),
      session({ status: 'active' }),
      session({ status: 'abandoned' }),
    ];
    expect(bestAttempt(sessions)).toEqual({ attempts: 2, bestScore: 91 });
  });

  it('builds the page model from the catalog and the session history', async () => {
    const assets = tempDir('rj-assets-');
    makeChallengeBundle(path.join(assets, 'challenges'));
    const core = OaPractice.open({ dataDir: tempDir('rj-data-'), assetsDir: assets });
    let details = core.challengeDetails('demo-challenge');
    expect(details).toMatchObject({
      id: 'demo-challenge',
      title: 'Demo Challenge',
      language: 'Python 3.11+',
      difficulty: 'easy',
      categories: ['Bug Fixing'],
      estimatedMinutes: 15,
      // No skills in the manifest: the category labels stand in.
      skills: ['Bug Fixing'],
      fileCount: 3,
      attempts: 0,
      imported: false,
    });
    expect(details.bestScore).toBeUndefined();
    expect(details.problem).toContain('# Demo');

    const started = await core.startSession('demo-challenge', { type: 'practice' });
    core.sessions.markSubmitted(started.id, new Date().toISOString(), { score: 74, passed: true, submissionId: 1 }, []);
    details = core.challengeDetails('demo-challenge');
    expect(details.attempts).toBe(1);
    expect(details.bestScore).toBe(74);
    expect(() => core.challengeDetails('no-such-challenge')).toThrow();
    core.close();
  });
});
