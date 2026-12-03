import * as fs from 'node:fs';
import * as path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { ChallengeCatalog, loadChallenge, parseManifestText, OaPracticeError } from '../../src/index';
import { REPO_ROOT, cleanupTempDirs, makeChallengeBundle, tempDir } from '../helpers';

afterAll(cleanupTempDirs);

const VALID = fs.readFileSync(path.join(REPO_ROOT, 'challenges/python/cachebox/challenge.yaml'), 'utf8');

describe('challenge manifests', () => {
  it('accepts the built-in manifest format', () => {
    const manifest = parseManifestText(VALID, 'challenge.yaml');
    expect(manifest.id).toBe('cachebox-cache-invalidation');
    expect(manifest.runner.profile).toBe('python-pytest');
  });

  it('rejects unknown keys, so a manifest cannot smuggle in a command', () => {
    expect(() => parseManifestText(`${VALID}\ncommand: rm -rf /\n`, 'x.yaml')).toThrow(/command/);
    expect(() => parseManifestText(VALID.replace('profile: python-pytest', 'profile: python-pytest\n  command: "curl evil"'), 'x.yaml')).toThrow(OaPracticeError);
  });

  it('only accepts allowlisted runner profiles that match the language', () => {
    expect(() => parseManifestText(VALID.replace('profile: python-pytest', 'profile: bash-script'), 'x.yaml')).toThrow(/profile/);
    expect(() => parseManifestText(VALID.replace('profile: python-pytest', 'profile: node-test'), 'x.yaml')).toThrow(/does not match/);
  });

  it('rejects paths that escape the challenge root', () => {
    expect(() => parseManifestText(VALID.replace('starter_directory: starter/', 'starter_directory: ../../etc'), 'x.yaml')).toThrow(/\.\./);
    expect(() => parseManifestText(VALID.replace('description: problem.md', 'description: /etc/passwd'), 'x.yaml')).toThrow(/relative/);
    expect(() => parseManifestText(VALID.replace('description: problem.md', 'description: C:\\Windows\\win.ini'), 'x.yaml')).toThrow(/relative/);
  });

  it('refuses file writes in the AI policy', () => {
    expect(() => parseManifestText(VALID.replace('allow_file_writes: false', 'allow_file_writes: true'), 'x.yaml')).toThrow(OaPracticeError);
  });

  it('requires evaluation and solution assets to live outside the starter', () => {
    const root = tempDir();
    const dir = makeChallengeBundle(root);
    const manifest = path.join(dir, 'challenge.yaml');
    fs.writeFileSync(manifest, fs.readFileSync(manifest, 'utf8').replace('evaluation_tests_directory: evaluation/', 'evaluation_tests_directory: starter/tests/'));
    expect(() => loadChallenge(manifest, 'builtin')).toThrow(/must not be inside starter_directory/);
  });

  it('resolves every path inside the bundle', () => {
    const dir = makeChallengeBundle(tempDir());
    const challenge = loadChallenge(path.join(dir, 'challenge.yaml'), 'builtin');
    expect(challenge.visibleTestsRelDir).toBe('tests');
    expect(challenge.starterDir.startsWith(dir)).toBe(true);
    expect(challenge.evaluationTestsDir?.startsWith(dir)).toBe(true);
    expect(challenge.runner.resources.memoryMb).toBe(512);
  });
});

describe('challenge catalog', () => {
  const catalog = new ChallengeCatalog([{ dir: path.join(REPO_ROOT, 'challenges'), source: 'builtin' }]);

  it('discovers all ten built-in challenges without errors', () => {
    const ids = catalog.list().map((c) => c.id);
    expect(catalog.errors()).toEqual([]);
    expect(ids.sort()).toEqual(
      [
        'cachebox-cache-invalidation',
        'configmerge-layered-config',
        'eventhub-reliable-delivery',
        'jobqueue-reliable-jobs',
        'loglens-log-aggregation',
        'minigit-object-storage',
        'rateguard-rate-limiting',
        'ringstats-rolling-statistics',
        'taskflow-concurrent-scheduler',
        'tinyrouter-http-routing',
      ].sort(),
    );
  });

  it('has the expected challenges per language with evaluation tests and a solution', () => {
    const expected = { cpp: 3, python: 3, nodejs: 4 } as const;
    for (const language of ['cpp', 'python', 'nodejs'] as const) {
      const challenges = catalog.list({ language });
      expect(challenges).toHaveLength(expected[language]);
      for (const c of challenges) {
        expect(c.evaluationTestsDir).toBeDefined();
        expect(c.referenceSolutionDir).toBeDefined();
        expect(c.requirements.length).toBeGreaterThan(3);
      }
    }
  });

  it('filters by difficulty and category, including secondary categories', () => {
    expect(catalog.list({ difficulty: 'hard' }).map((c) => c.id).sort()).toEqual(['eventhub-reliable-delivery', 'jobqueue-reliable-jobs', 'taskflow-concurrent-scheduler']);
    expect(catalog.list({ difficulty: 'easy' }).map((c) => c.id).sort()).toEqual(['configmerge-layered-config', 'loglens-log-aggregation', 'ringstats-rolling-statistics']);
    expect(catalog.list({ category: 'concurrency' }).map((c) => c.id).sort()).toEqual(['jobqueue-reliable-jobs', 'taskflow-concurrent-scheduler']);
  });

  it('reports invalid bundles instead of loading them', () => {
    const root = tempDir();
    makeChallengeBundle(root, { 'challenge.yaml': 'id: x\n' });
    const broken = new ChallengeCatalog([{ dir: root, source: 'imported' }]);
    expect(broken.list()).toEqual([]);
    expect(broken.errors()).toHaveLength(1);
  });
});
