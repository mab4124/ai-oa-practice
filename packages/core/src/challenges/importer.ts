import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { stringify as toYaml } from 'yaml';
import { EXCLUDED_DIRS } from '../indexer/exclusions';
import { OaPracticeError } from '../shared/errors';
import { copyTree, isPathInside, removeTree, resolveInside, toPosix } from '../shared/paths';
import { CATEGORIES, PROFILE_LANGUAGE, RUNNER_PROFILES, type Category, type Difficulty, type RunnerProfile } from '../shared/types';
import type { GitClient } from '../workspace/git';
import { MANIFEST_FILE, loadChallenge } from './manifest';

export interface ImportOptions {
  title: string;
  /** The assessment task, written by the student. Becomes problem.md. */
  description: string;
  profile: RunnerProfile;
  /** Directory holding the tests, relative to the repository root (e.g. "tests"). */
  testsDir: string;
  requirements?: string[];
  difficulty?: Difficulty;
  category?: Category;
  estimatedMinutes?: number;
}

export interface GitHubImportOptions {
  /** Branch, tag or commit hash. Defaults to the repository's default branch. */
  ref?: string;
}

const GITHUB_URL = /^https:\/\/github\.com\/([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100}?)(?:\.git)?\/?$/;
const SAFE_REF = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,200}$/;
const COMMIT = /^[0-9a-f]{7,40}$/i;
const MAX_IMPORT_FILES = 20000;

export function parseGitHubUrl(url: string): { owner: string; repo: string; cloneUrl: string } {
  const m = GITHUB_URL.exec(url.trim());
  if (!m?.[1] || !m[2] || m[2] === '.' || m[2] === '..') {
    throw new OaPracticeError('INVALID_INPUT', `Not a GitHub repository URL: ${url}`, { hint: 'Use the form https://github.com/<owner>/<repository>.' });
  }
  return { owner: m[1], repo: m[2], cloneUrl: `https://github.com/${m[1]}/${m[2]}.git` };
}

export function validateRef(ref: string): string {
  const trimmed = ref.trim();
  if (!SAFE_REF.test(trimmed) || trimmed.includes('..') || trimmed.endsWith('.lock') || trimmed.endsWith('/')) {
    throw new OaPracticeError('INVALID_INPUT', `Not a valid branch, tag or commit: ${ref}`);
  }
  return trimmed;
}

function slug(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'repository'
  );
}

/** Files to copy from a source repository: tracked + untracked-but-not-ignored when it is a git repo. */
async function filesToCopy(git: GitClient, sourceDir: string): Promise<string[] | undefined> {
  if (!(await git.isRepository(sourceDir))) return undefined;
  const top = await git.topLevel(sourceDir);
  if (!top || path.resolve(top) !== path.resolve(sourceDir)) return undefined;
  const out = await git.run(sourceDir, ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { maxOutputBytes: 64 * 1024 * 1024 });
  return out.split('\0').filter(Boolean);
}

/**
 * Turn a local repository into an "imported" challenge bundle in the user's data
 * directory. The source repository is only read; the bundle gets its own copy of the
 * files (without .git, dependencies or build output).
 */
export async function importLocalRepository(sourceDir: string, options: ImportOptions, challengesRoot: string, git: GitClient): Promise<string> {
  const source = path.resolve(sourceDir);
  if (!fs.existsSync(source) || !fs.statSync(source).isDirectory()) {
    throw new OaPracticeError('INVALID_INPUT', `Not a directory: ${sourceDir}`);
  }
  if (!(RUNNER_PROFILES as readonly string[]).includes(options.profile)) {
    throw new OaPracticeError('INVALID_INPUT', `Unsupported test profile "${options.profile}". Choose one of: ${RUNNER_PROFILES.join(', ')}.`);
  }
  const title = options.title.trim();
  const description = options.description.trim();
  if (title.length < 3 || title.length > 120) throw new OaPracticeError('INVALID_INPUT', 'The title must be 3 to 120 characters long.');
  if (description.length < 10) throw new OaPracticeError('INVALID_INPUT', 'Describe the assessment task in at least a sentence.');
  const testsDir = toPosix(path.normalize(options.testsDir.trim() || 'tests')).replace(/\/+$/, '');
  if (testsDir === '.' || testsDir === '') throw new OaPracticeError('INVALID_INPUT', 'Choose the directory that contains the tests (not the repository root).');
  const testsAbs = resolveInside(source, testsDir, 'tests directory');
  if (!fs.existsSync(testsAbs) || !fs.statSync(testsAbs).isDirectory()) {
    throw new OaPracticeError('INVALID_INPUT', `The tests directory "${testsDir}" does not exist in ${source}.`);
  }
  if (isPathInside(challengesRoot, source)) {
    throw new OaPracticeError('INVALID_INPUT', 'That directory contains the AI OA Practice data directory and cannot be imported.');
  }

  const id = `imported-${slug(title)}-${randomBytes(2).toString('hex')}`;
  const bundle = path.join(challengesRoot, id);
  const starter = path.join(bundle, 'starter');
  fs.mkdirSync(starter, { recursive: true });
  try {
    const tracked = await filesToCopy(git, source);
    if (tracked) {
      if (tracked.length > MAX_IMPORT_FILES) throw new OaPracticeError('IMPORT_FAILED', `The repository has more than ${MAX_IMPORT_FILES} files.`);
      for (const rel of tracked) {
        const parts = rel.split('/');
        if (parts.some((p) => EXCLUDED_DIRS.has(p) && p !== 'build' && p !== 'dist')) continue;
        const from = resolveInside(source, rel, 'file');
        const stat = fs.lstatSync(from, { throwIfNoEntry: false });
        if (!stat || !stat.isFile()) continue; // skips symlinks, submodules and deleted files
        const to = path.join(starter, ...parts);
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.copyFileSync(from, to);
      }
    } else {
      const copied = copyTree(source, starter, { filter: (rel, isDir) => !(isDir && EXCLUDED_DIRS.has(path.posix.basename(rel))) });
      if (copied > MAX_IMPORT_FILES) throw new OaPracticeError('IMPORT_FAILED', `The directory has more than ${MAX_IMPORT_FILES} files.`);
    }
    if (!fs.existsSync(path.join(starter, ...testsDir.split('/')))) {
      throw new OaPracticeError('IMPORT_FAILED', `The tests directory "${testsDir}" is ignored by git or empty, so it was not imported.`);
    }

    const requirements = (options.requirements ?? []).map((r) => r.trim()).filter((r) => r.length >= 3);
    const summary = description.replace(/\s+/g, ' ').slice(0, 380);
    fs.writeFileSync(path.join(bundle, 'problem.md'), `# ${title}\n\n${description}\n`, 'utf8');
    const manifest = {
      id,
      title,
      language: PROFILE_LANGUAGE[options.profile],
      difficulty: options.difficulty ?? 'medium',
      category: options.category && (CATEGORIES as readonly string[]).includes(options.category) ? options.category : 'feature-development',
      estimated_minutes: Math.min(480, Math.max(5, Math.round(options.estimatedMinutes ?? 60))),
      summary: summary.length >= 10 ? summary : `${summary} (imported)`,
      description: 'problem.md',
      requirements: requirements.length > 0 ? requirements : ['Complete the task described in the problem statement.'],
      starter_directory: 'starter/',
      visible_tests_directory: `starter/${testsDir}/`,
      runner: { profile: options.profile, resources: { timeout_seconds: 60, case_timeout_seconds: 20 } },
      source: 'imported',
    };
    fs.writeFileSync(path.join(bundle, MANIFEST_FILE), toYaml(manifest), 'utf8');
    loadChallenge(path.join(bundle, MANIFEST_FILE), 'imported'); // validate what we wrote
    return id;
  } catch (error) {
    removeTree(bundle);
    throw error;
  }
}

/**
 * Clone a GitHub repository with the system git (so Git Credential Manager or the GitHub
 * CLI credential helper handle private repositories - AI OA Practice never sees credentials)
 * and import it as a challenge.
 */
export async function importGitHubRepository(
  url: string,
  gitOptions: GitHubImportOptions,
  options: Omit<ImportOptions, 'profile' | 'testsDir'> & { profile?: RunnerProfile; testsDir?: string },
  challengesRoot: string,
  tmpDir: string,
  git: GitClient,
): Promise<string> {
  const { cloneUrl } = parseGitHubUrl(url);
  const ref = gitOptions.ref ? validateRef(gitOptions.ref) : undefined;
  fs.mkdirSync(tmpDir, { recursive: true });
  const target = path.join(tmpDir, `clone-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`);
  const safety = ['-c', 'protocol.file.allow=never', '-c', 'core.hooksPath=/dev/null', '-c', 'submodule.recurse=false'];
  const cloneOptions = { timeoutMs: 15 * 60_000, allowCredentialPrompt: true };
  try {
    if (ref && COMMIT.test(ref)) {
      await git.run(tmpDir, [...safety, 'clone', '--no-checkout', '--filter=blob:none', '--', cloneUrl, target], cloneOptions);
      await git.run(target, [...safety, 'checkout', '--detach', ref], cloneOptions);
    } else if (ref) {
      await git.run(tmpDir, [...safety, 'clone', '--depth', '1', '--single-branch', '--branch', ref, '--', cloneUrl, target], cloneOptions);
    } else {
      await git.run(tmpDir, [...safety, 'clone', '--depth', '1', '--', cloneUrl, target], cloneOptions);
    }
    const detected = detectProfile(target);
    const profile = options.profile ?? detected.profile;
    if (!profile) {
      throw new OaPracticeError('IMPORT_FAILED', "Could not tell how to run this repository's tests.", {
        hint: `Pass a test profile explicitly (${RUNNER_PROFILES.join(', ')}).`,
      });
    }
    return await importLocalRepository(target, { ...options, profile, testsDir: options.testsDir ?? detected.testsDir ?? 'tests' }, challengesRoot, git);
  } catch (error) {
    if (error instanceof OaPracticeError && error.code === 'GIT_FAILED') {
      throw new OaPracticeError('IMPORT_FAILED', `Could not clone ${cloneUrl}${ref ? ` at ${ref}` : ''}: ${error.message}`, {
        hint: 'Check the URL and ref. For private repositories, sign in with Git Credential Manager or "gh auth login" first.',
      });
    }
    throw error;
  } finally {
    removeTree(target);
  }
}

/** Suggest a profile and tests directory by looking at a repository's files. */
export function detectProfile(dir: string): { profile?: RunnerProfile; testsDir?: string } {
  const has = (rel: string): boolean => fs.existsSync(path.join(dir, rel));
  const testsDir = ['tests', 'test', 'spec', '__tests__'].find((d) => has(d) && fs.statSync(path.join(dir, d)).isDirectory());
  if (has('CMakeLists.txt')) return { profile: 'cpp-cmake-ctest', testsDir };
  if (has('pyproject.toml') || has('setup.py') || has('pytest.ini') || has('setup.cfg')) return { profile: 'python-pytest', testsDir };
  if (has('package.json')) return { profile: 'node-test', testsDir };
  return { testsDir };
}
