import * as fs from 'node:fs';
import * as path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { OaPractice, parseGitHubUrl, validateRef, detectProfile } from '../../src/index';
import { cleanupTempDirs, makeChallengeBundle, tempDir, writeFiles } from '../helpers';

afterAll(cleanupTempDirs);

describe('GitHub import input validation', () => {
  it('accepts GitHub repository URLs only', () => {
    expect(parseGitHubUrl('https://github.com/octo-org/hello.world.git').cloneUrl).toBe('https://github.com/octo-org/hello.world.git');
    expect(parseGitHubUrl('https://github.com/octo/repo/').repo).toBe('repo');
    for (const bad of ['http://github.com/a/b', 'https://evil.com/a/b', 'https://github.com/a', 'git@github.com:a/b.git', 'https://github.com/a/b;rm -rf', '--upload-pack=x']) {
      expect(() => parseGitHubUrl(bad), bad).toThrow();
    }
  });

  it('rejects refs that could be read as options or escape', () => {
    expect(validateRef('release/1.2')).toBe('release/1.2');
    expect(validateRef('a1b2c3d')).toBe('a1b2c3d');
    for (const bad of ['-x', '--upload-pack=evil', 'a..b', 'main.lock', 'has space', '']) expect(() => validateRef(bad), bad).toThrow();
  });
});

describe('local repository import', () => {
  it('creates an imported challenge without modifying the source and requires trust before running', async () => {
    const assets = tempDir('rj-assets-');
    makeChallengeBundle(path.join(assets, 'challenges'));
    const core = OaPractice.open({ dataDir: tempDir('rj-data-'), assetsDir: assets });
    const source = tempDir('rj-src-');
    writeFiles(source, {
      'package.json': '{"name":"x"}',
      'src/index.js': 'module.exports = 1;\n',
      'tests/test_index.js': "require('node:test')('ok', () => {});\n",
      'node_modules/dep/index.js': 'module.exports = 2;\n',
      '.git-not-a-repo': '',
    });
    expect(detectProfile(source)).toEqual({ profile: 'node-test', testsDir: 'tests' });
    const before = fs.readdirSync(source).sort();

    const challenge = await core.importLocal(source, { title: 'My repo', description: 'Add input validation to index.js.', profile: 'node-test', testsDir: 'tests' });

    expect(challenge.source).toBe('imported');
    expect(challenge.requiresTrustConfirmation).toBe(true);
    expect(fs.readdirSync(source).sort()).toEqual(before);
    expect(fs.existsSync(path.join(challenge.starterDir, 'node_modules'))).toBe(false);
    expect(fs.existsSync(path.join(challenge.starterDir, 'src/index.js'))).toBe(true);

    const session = await core.startSession(challenge.id, { type: 'practice' });
    await expect(core.runTests(session.id)).rejects.toMatchObject({ code: 'TRUST_REQUIRED' });
    core.trustChallenge(challenge.id);
    expect(core.isTrusted(challenge)).toBe(true);
    core.close();
  });

  it('refuses a missing tests directory', async () => {
    const assets = tempDir('rj-assets-');
    makeChallengeBundle(path.join(assets, 'challenges'));
    const core = OaPractice.open({ dataDir: tempDir('rj-data-'), assetsDir: assets });
    const source = tempDir('rj-src-');
    writeFiles(source, { 'main.py': 'print(1)\n' });
    await expect(core.importLocal(source, { title: 'No tests', description: 'There are no tests here.', profile: 'python-pytest', testsDir: 'tests' })).rejects.toThrow(/does not exist/);
    core.close();
  });
});
