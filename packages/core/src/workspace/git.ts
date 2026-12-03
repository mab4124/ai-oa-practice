import { OaPracticeError } from '../shared/errors';
import { redactSecrets } from '../shared/logger';
import { runProcess, type ProcessResult } from '../shared/process';

export const STARTER_REF = 'refs/oa-practice/starter';
/** Where workspaces created before the rename (as RepoJudge) recorded their starter state. */
export const LEGACY_STARTER_REF = 'refs/repojudge/starter';

export interface GitRunOptions {
  timeoutMs?: number;
  /** Allow git to prompt through the user's credential helper (used only for clone). */
  allowCredentialPrompt?: boolean;
  maxOutputBytes?: number;
  /** Extra environment variables (e.g. GIT_INDEX_FILE for a temporary index). */
  env?: Record<string, string>;
}

/**
 * Thin wrapper over the git CLI. Arguments are always passed as an array.
 * AI OA Practice never runs `git push`; there is deliberately no method for it.
 */
export class GitClient {
  constructor(private readonly gitPath: string = 'git') {}

  async raw(cwd: string, args: readonly string[], options: GitRunOptions = {}): Promise<ProcessResult> {
    const env: NodeJS.ProcessEnv = { ...process.env, GIT_OPTIONAL_LOCKS: '0', LC_ALL: 'C', ...(options.env ?? {}) };
    if (!options.allowCredentialPrompt) env.GIT_TERMINAL_PROMPT = '0';
    return runProcess(this.gitPath, args, {
      cwd,
      env,
      timeoutMs: options.timeoutMs ?? 60_000,
      maxOutputBytes: options.maxOutputBytes,
    });
  }

  /** Run git and throw a OaPracticeError when it fails. Returns stdout. */
  async run(cwd: string, args: readonly string[], options: GitRunOptions = {}): Promise<string> {
    const result = await this.raw(cwd, args, options);
    if (result.spawnError) {
      throw new OaPracticeError('GIT_UNAVAILABLE', 'Git could not be started.', {
        hint: 'Install Git and make sure it is on PATH, or set the gitPath setting.',
        cause: result.spawnError,
      });
    }
    if (result.timedOut) {
      throw new OaPracticeError('GIT_FAILED', `git ${args[0] ?? ''} timed out.`);
    }
    if (result.exitCode !== 0) {
      const detail = redactSecrets((result.stderr || result.stdout).trim()).split('\n').slice(-6).join('\n');
      throw new OaPracticeError('GIT_FAILED', `git ${args[0] ?? ''} failed: ${detail}`);
    }
    return result.stdout;
  }

  async version(): Promise<string | undefined> {
    const result = await this.raw(process.cwd(), ['--version'], { timeoutMs: 10_000 });
    if (result.spawnError || result.exitCode !== 0) return undefined;
    return result.stdout.trim();
  }

  async isRepository(dir: string): Promise<boolean> {
    const result = await this.raw(dir, ['rev-parse', '--is-inside-work-tree']);
    return !result.spawnError && result.exitCode === 0 && result.stdout.trim() === 'true';
  }

  async topLevel(dir: string): Promise<string | undefined> {
    const result = await this.raw(dir, ['rev-parse', '--show-toplevel']);
    if (result.spawnError || result.exitCode !== 0) return undefined;
    return result.stdout.trim();
  }

  async revParse(dir: string, ref: string): Promise<string | undefined> {
    const result = await this.raw(dir, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
    if (result.spawnError || result.exitCode !== 0) return undefined;
    return result.stdout.trim();
  }

  async currentBranch(dir: string): Promise<string | undefined> {
    const result = await this.raw(dir, ['branch', '--show-current']);
    if (result.spawnError || result.exitCode !== 0) return undefined;
    return result.stdout.trim() || undefined;
  }
}

/** Identity used only for the commit that records the starter state of a workspace. */
export const BASELINE_IDENTITY = [
  '-c',
  'user.name=AI OA Practice',
  '-c',
  'user.email=oa-practice@localhost',
  '-c',
  'commit.gpgsign=false',
  '-c',
  'core.hooksPath=/dev/null',
] as const;
