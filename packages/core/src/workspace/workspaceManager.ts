import * as fs from 'node:fs';
import * as path from 'node:path';
import { OaPracticeError } from '../shared/errors';
import { copyTree, isPathInside, removeTree, resolveInside, type DataPaths } from '../shared/paths';
import type { Challenge } from '../shared/types';
import { BASELINE_IDENTITY, GitClient, LEGACY_STARTER_REF, STARTER_REF } from './git';

export interface CommitInfo {
  hash: string;
  subject: string;
  author: string;
  date: string;
}

export interface WorkspaceGitState {
  branch?: string;
  changedFiles: string[];
  candidateCommits: CommitInfo[];
}

const UNTRACKED_DIFF_FILE_LIMIT = 200_000;
const PROBLEM_FILE = 'PROBLEM.md';

/**
 * Owns candidate workspaces: one isolated copy of a challenge's starter repository per
 * session, with the starter state recorded in git so diffs and resets are exact.
 * The challenge bundle itself is only ever read.
 */
export class WorkspaceManager {
  private readonly upgradedRefs = new Set<string>();

  constructor(
    private readonly paths: DataPaths,
    private readonly git: GitClient,
  ) {}

  workspacePathFor(sessionId: string): string {
    return resolveInside(this.paths.workspaces, sessionId, 'session id');
  }

  /** Throws unless `workspacePath` is a directory managed by AI OA Practice. */
  private assertManaged(workspacePath: string): void {
    if (!isPathInside(workspacePath, this.paths.workspaces) || path.resolve(workspacePath) === path.resolve(this.paths.workspaces)) {
      throw new OaPracticeError('PATH_OUTSIDE_ROOT', `Refusing to operate on a directory outside the AI OA Practice workspaces folder: ${workspacePath}`);
    }
    if (!fs.existsSync(workspacePath)) {
      throw new OaPracticeError('WORKSPACE_MISSING', `The workspace no longer exists: ${workspacePath}`, {
        hint: 'Start a new session for this challenge.',
      });
    }
  }

  /**
   * Copy the candidate-visible starter repository into a fresh workspace and record the
   * starter state. Evaluation tests and the reference solution are never copied.
   */
  async create(challenge: Challenge, sessionId: string): Promise<string> {
    const target = this.workspacePathFor(sessionId);
    if (fs.existsSync(target)) {
      throw new OaPracticeError('WORKSPACE_EXISTS', `A workspace already exists at ${target}. Existing files are never overwritten.`);
    }
    fs.mkdirSync(this.paths.workspaces, { recursive: true });
    try {
      copyTree(challenge.starterDir, target);

      const hasOwnHistory = fs.existsSync(path.join(target, '.git'));
      if (hasOwnHistory) {
        // Imported repository: keep its history, but make pushing impossible by accident.
        const remotes = (await this.git.run(target, ['remote'])).split(/\r?\n/).filter(Boolean);
        for (const remote of remotes) await this.git.run(target, ['remote', 'remove', remote]);
        await this.git.run(target, ['config', 'core.autocrlf', 'false']);
      } else {
        const problemTarget = path.join(target, PROBLEM_FILE);
        if (!fs.existsSync(problemTarget)) fs.copyFileSync(challenge.descriptionPath, problemTarget);
        await this.git.run(target, ['init', '--quiet', '--initial-branch=main']);
        await this.git.run(target, ['config', 'core.autocrlf', 'false']);
        await this.git.run(target, ['add', '--all']);
        await this.git.run(target, [...BASELINE_IDENTITY, 'commit', '--quiet', '--no-verify', '-m', `AI OA Practice starter: ${challenge.title}`]);
      }
      await this.git.run(target, ['update-ref', STARTER_REF, 'HEAD']);
      return target;
    } catch (error) {
      removeTree(target);
      throw error;
    }
  }

  /**
   * Restore the workspace to the starter state. Candidate commits are kept reachable under
   * refs/oa-practice/backup/<timestamp>; uncommitted changes are discarded, so callers must
   * have confirmed with the user first.
   */
  async reset(workspacePath: string): Promise<{ backupRef?: string }> {
    this.assertManaged(workspacePath);
    await this.upgradeLegacyStarterRef(workspacePath);
    const starter = await this.git.revParse(workspacePath, STARTER_REF);
    if (!starter) {
      throw new OaPracticeError('GIT_FAILED', 'This workspace has no recorded starter state, so it cannot be reset.', {
        hint: 'Start a new session for this challenge instead.',
      });
    }
    const head = await this.git.revParse(workspacePath, 'HEAD');
    let backupRef: string | undefined;
    if (head && head !== starter) {
      backupRef = `refs/oa-practice/backup/${new Date().toISOString().replace(/[-:.]/g, '')}`;
      await this.git.run(workspacePath, ['update-ref', backupRef, head]);
    }
    await this.git.run(workspacePath, ['reset', '--hard', '--quiet', STARTER_REF]);
    await this.git.run(workspacePath, ['clean', '-fdx', '--quiet']);
    return { backupRef };
  }

  /** Files that differ from the starter state: committed, staged, unstaged and untracked. */
  async changedFiles(workspacePath: string): Promise<string[]> {
    this.assertManaged(workspacePath);
    await this.upgradeLegacyStarterRef(workspacePath);
    const tracked = await this.git.run(workspacePath, ['diff', '--name-only', '-z', STARTER_REF, '--']);
    const untracked = await this.git.run(workspacePath, ['ls-files', '--others', '--exclude-standard', '-z']);
    const files = new Set<string>();
    for (const list of [tracked, untracked]) {
      for (const file of list.split('\0')) if (file) files.add(file);
    }
    return [...files].sort();
  }

  /**
   * Unified diff of the candidate's work against the starter state. New untracked text
   * files are included as additions. The result is truncated to `maxBytes`.
   */
  async diff(workspacePath: string, options: { maxBytes?: number; paths?: string[] } = {}): Promise<string> {
    this.assertManaged(workspacePath);
    await this.upgradeLegacyStarterRef(workspacePath);
    const maxBytes = options.maxBytes ?? 400_000;
    const pathArgs = (options.paths ?? []).map((p) => {
      resolveInside(workspacePath, p, 'diff path');
      return p;
    });
    let diff = await this.git.run(workspacePath, ['diff', '--no-color', '--no-ext-diff', STARTER_REF, '--', ...pathArgs], {
      maxOutputBytes: maxBytes * 2,
    });

    const untracked = (await this.git.run(workspacePath, ['ls-files', '--others', '--exclude-standard', '-z', '--', ...pathArgs]))
      .split('\0')
      .filter(Boolean);
    for (const file of untracked) {
      if (diff.length > maxBytes) break;
      const abs = resolveInside(workspacePath, file, 'untracked file');
      let stat: fs.Stats;
      try {
        stat = fs.statSync(abs);
      } catch {
        continue;
      }
      if (!stat.isFile() || stat.size > UNTRACKED_DIFF_FILE_LIMIT) {
        diff += `diff --git a/${file} b/${file}\nnew file (${stat.size} bytes, not shown)\n`;
        continue;
      }
      const content = fs.readFileSync(abs);
      if (content.includes(0)) {
        diff += `diff --git a/${file} b/${file}\nnew binary file (${stat.size} bytes)\n`;
        continue;
      }
      const lines = content.toString('utf8').split('\n');
      if (lines[lines.length - 1] === '') lines.pop();
      diff += `diff --git a/${file} b/${file}\nnew file mode 100644\n--- /dev/null\n+++ b/${file}\n@@ -0,0 +1,${lines.length} @@\n`;
      diff += lines.map((l) => `+${l}`).join('\n') + '\n';
    }

    if (diff.length > maxBytes) {
      diff = `${diff.slice(0, maxBytes)}\n[diff truncated at ${maxBytes} bytes]\n`;
    }
    return diff;
  }

  /** Commits the candidate created on top of the starter state, newest first. */
  async candidateCommits(workspacePath: string, limit = 50): Promise<CommitInfo[]> {
    this.assertManaged(workspacePath);
    await this.upgradeLegacyStarterRef(workspacePath);
    const out = await this.git.run(workspacePath, [
      'log',
      `--max-count=${limit}`,
      '--format=%H%x1f%s%x1f%an%x1f%aI%x1e',
      `${STARTER_REF}..HEAD`,
    ]);
    return out
      .split('\x1e')
      .map((record) => record.trim())
      .filter(Boolean)
      .map((record) => {
        const [hash = '', subject = '', author = '', date = ''] = record.split('\x1f');
        return { hash, subject, author, date };
      });
  }

  async gitState(workspacePath: string): Promise<WorkspaceGitState> {
    const [branch, changedFiles, candidateCommits] = await Promise.all([
      this.git.currentBranch(workspacePath),
      this.changedFiles(workspacePath),
      this.candidateCommits(workspacePath),
    ]);
    return { branch, changedFiles, candidateCommits };
  }

  /** Read a file as it was in the starter state, or undefined if it did not exist. */
  async starterFileContent(workspacePath: string, relPath: string): Promise<string | undefined> {
    this.assertManaged(workspacePath);
    await this.upgradeLegacyStarterRef(workspacePath);
    resolveInside(workspacePath, relPath, 'file');
    const result = await this.git.raw(workspacePath, ['show', `${STARTER_REF}:${relPath.split(path.sep).join('/')}`]);
    if (result.spawnError || result.exitCode !== 0) return undefined;
    return result.stdout;
  }

  /**
   * Workspaces created before the rename record their starter state under
   * refs/repojudge/starter. Copy it to the current name once so older sessions keep working.
   */
  private async upgradeLegacyStarterRef(workspacePath: string): Promise<void> {
    if (this.upgradedRefs.has(workspacePath)) return;
    if (!(await this.git.revParse(workspacePath, STARTER_REF))) {
      const legacy = await this.git.revParse(workspacePath, LEGACY_STARTER_REF);
      if (legacy) await this.git.run(workspacePath, ['update-ref', STARTER_REF, legacy]);
    }
    this.upgradedRefs.add(workspacePath);
  }

  /** Delete a workspace directory. Only directories inside the workspaces folder are accepted. */
  remove(workspacePath: string): void {
    if (!isPathInside(workspacePath, this.paths.workspaces) || path.resolve(workspacePath) === path.resolve(this.paths.workspaces)) {
      throw new OaPracticeError('PATH_OUTSIDE_ROOT', `Refusing to delete a directory outside the AI OA Practice workspaces folder: ${workspacePath}`);
    }
    removeTree(workspacePath);
  }
}
