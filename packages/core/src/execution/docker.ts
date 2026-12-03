import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { OaPracticeError } from '../shared/errors';
import type { Logger } from '../shared/logger';
import { runProcess } from '../shared/process';
import type { ResourceLimits } from '../shared/types';

export const MANAGED_LABEL = 'oaPractice.managed=true';
const TMPFS_BYTES = 256 * 1024 * 1024;

export interface DockerStatus {
  available: boolean;
  version?: string;
  /** Why Docker is unavailable, for choosing a fix. */
  problem?: DockerProblem;
  /** Human-readable reason when unavailable. */
  reason?: string;
  hint?: string;
}

/** `not-installed`: no docker command; `not-running`: no engine; `not-responding`: timed out. */
export type DockerProblem = 'not-installed' | 'not-running' | 'not-responding';

export interface ContainerSpec {
  image: string;
  /** Read-only bind mount of the source tree at /workspace. */
  sourceDir: string;
  /** Command and arguments run inside the container (argument array, no shell). */
  command: string[];
  env?: Record<string, string>;
  limits: ResourceLimits;
  /** Wall-clock ceiling for the whole container. Enforced with `docker kill`. */
  hardTimeoutMs: number;
  sessionId: string;
  onStdoutLine?: (line: string) => void;
  signal?: AbortSignal;
}

export interface ContainerOutcome {
  containerName: string;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  aborted: boolean;
  oomKilled: boolean;
  durationMs: number;
}

/**
 * The sandbox runs as uid 10001, which on Linux and macOS is not the owner of the mounted
 * files. Folders created with mkdtemp (mode 0700) or files with a restrictive umask would be
 * unreadable inside the container, so every run would fail as an infrastructure error. This
 * adds read permission for everyone (and search permission on folders) inside the source tree,
 * never write or execute permission on files. `.git` is skipped because the sandbox never
 * reads it, and symbolic links are left alone. Windows bind mounts ignore POSIX modes.
 */
export function makeReadableBySandbox(root: string, platform: NodeJS.Platform = process.platform): void {
  if (platform === 'win32') return;
  const visit = (dir: string): void => {
    widen(dir, 0o555);
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (entry.name !== '.git') visit(full);
      } else if (entry.isFile()) {
        widen(full, 0o444);
      }
    }
  };
  visit(root);
}

function widen(target: string, bits: number): void {
  try {
    const mode = fs.statSync(target).mode & 0o7777;
    if ((mode & bits) !== bits) fs.chmodSync(target, mode | bits);
  } catch {
    // Not our file or already gone: Docker reports the real problem if it matters.
  }
}

/**
 * The only place AI OA Practice talks to Docker. Every invocation is `docker <argument array>`
 * with no shell in between, and candidate containers always get the same hardening flags.
 */
export class DockerManager {
  constructor(
    private readonly dockerPath: string,
    private readonly logger: Logger,
  ) {}

  async status(): Promise<DockerStatus> {
    const result = await runProcess(this.dockerPath, ['version', '--format', '{{.Server.Version}}'], { timeoutMs: 15_000 });
    if (result.spawnError) {
      return {
        available: false,
        problem: 'not-installed',
        reason: 'The docker command was not found.',
        hint: 'Install Docker Desktop (Windows/macOS) or Docker Engine (Linux), then restart VS Code.',
      };
    }
    if (result.timedOut) {
      return { available: false, problem: 'not-responding', reason: 'Docker did not respond in time.', hint: 'Restart Docker Desktop or the Docker service.' };
    }
    if (result.exitCode !== 0) {
      return {
        available: false,
        problem: 'not-running',
        reason: 'Docker is installed but the Docker engine is not running.',
        hint: 'Start Docker Desktop (or run "sudo systemctl start docker" on Linux) and try again.',
      };
    }
    return { available: true, version: result.stdout.trim() };
  }

  async imageExists(image: string): Promise<boolean> {
    const result = await runProcess(this.dockerPath, ['image', 'inspect', '--format', '{{.Id}}', image], { timeoutMs: 15_000 });
    return !result.spawnError && result.exitCode === 0;
  }

  /** Tags present locally for an image repository, e.g. ["3f2a9c0b1d4e"] for oa-practice/runner-python. */
  async imageTags(repository: string): Promise<string[]> {
    const result = await runProcess(this.dockerPath, ['image', 'ls', '--format', '{{.Tag}}', repository], { timeoutMs: 15_000 });
    if (result.spawnError || result.exitCode !== 0) return [];
    return [...new Set(result.stdout.split(/\r?\n/).map((t) => t.trim()).filter((t) => t && t !== '<none>'))];
  }

  /** Build an image from a local context directory. This is the only step that needs network access. */
  async buildImage(image: string, contextDir: string, onLine?: (line: string) => void): Promise<void> {
    if (!fs.existsSync(path.join(contextDir, 'Dockerfile'))) {
      throw new OaPracticeError('IMAGE_MISSING', `No Dockerfile found in ${contextDir}.`);
    }
    const lines: string[] = [];
    const result = await runProcess(this.dockerPath, ['build', '--progress', 'plain', '--tag', image, contextDir], {
      timeoutMs: 30 * 60_000,
      onStdoutLine: (line) => {
        lines.push(line);
        onLine?.(line);
      },
    });
    if (result.spawnError) {
      throw new OaPracticeError('DOCKER_UNAVAILABLE', 'The docker command was not found.');
    }
    if (result.exitCode !== 0) {
      const tail = (result.stderr || lines.join('\n')).trim().split('\n').slice(-15).join('\n');
      throw new OaPracticeError('EXECUTION_FAILED', `Building ${image} failed:\n${tail}`, {
        hint: 'Check your network connection (building images downloads base images) and that Docker has free disk space.',
      });
    }
  }

  /**
   * Run a candidate container to completion with AI OA Practice's fixed security profile:
   * no network, non-root user, all capabilities dropped, no privilege escalation, a
   * read-only root filesystem, a read-only source mount and a size-limited tmpfs as the
   * only writable location, plus CPU, memory and PID limits.
   * The container is always removed afterwards.
   */
  async run(spec: ContainerSpec): Promise<ContainerOutcome> {
    const sourceDir = path.resolve(spec.sourceDir);
    if (!fs.existsSync(sourceDir) || !fs.statSync(sourceDir).isDirectory()) {
      throw new OaPracticeError('EXECUTION_FAILED', `Source directory does not exist: ${sourceDir}`);
    }
    if (sourceDir.includes(',') || sourceDir.includes('"') || sourceDir.includes('\n')) {
      throw new OaPracticeError('EXECUTION_FAILED', `The workspace path contains characters Docker cannot mount (comma, quote or newline): ${sourceDir}`, {
        hint: 'Move the AI OA Practice data directory to a path without those characters.',
      });
    }

    makeReadableBySandbox(sourceDir);

    const containerName = `oa-practice-${randomBytes(8).toString('hex')}`;
    const { limits } = spec;
    const args: string[] = [
      'run',
      '--name',
      containerName,
      '--label',
      MANAGED_LABEL,
      '--label',
      `oaPractice.session=${spec.sessionId}`,
      '--label',
      `oaPractice.started=${Date.now()}`,
      '--network',
      'none',
      '--user',
      '10001:10001',
      '--cap-drop',
      'ALL',
      '--security-opt',
      'no-new-privileges',
      '--pids-limit',
      String(limits.pids),
      '--memory',
      `${limits.memoryMb}m`,
      '--memory-swap',
      `${limits.memoryMb}m`,
      '--cpus',
      String(limits.cpus),
      '--read-only',
      '--tmpfs',
      `/tmp:rw,exec,nosuid,nodev,size=${TMPFS_BYTES},mode=1777`,
      '--mount',
      `type=bind,source=${sourceDir},target=/workspace,readonly`,
      '--workdir',
      '/workspace',
      '--init',
      '--ulimit',
      'nofile=1024:1024',
      '--ulimit',
      'core=0',
    ];
    for (const [key, value] of Object.entries(spec.env ?? {})) {
      if (!/^[A-Z_][A-Z0-9_]*$/.test(key)) throw new OaPracticeError('EXECUTION_FAILED', `Invalid environment variable name: ${key}`);
      args.push('--env', `${key}=${value}`);
    }
    args.push(spec.image, ...spec.command);

    this.logger.log('debug', `docker run ${containerName} image=${spec.image} limits=${JSON.stringify(limits)}`);

    let killedForTimeout = false;
    let killedForAbort = false;
    const kill = async (): Promise<void> => {
      await runProcess(this.dockerPath, ['kill', containerName], { timeoutMs: 20_000 });
    };
    const timer = setTimeout(() => {
      killedForTimeout = true;
      void kill();
    }, spec.hardTimeoutMs);
    const onAbort = (): void => {
      killedForAbort = true;
      void kill();
    };
    spec.signal?.addEventListener('abort', onAbort, { once: true });

    try {
      const result = await runProcess(this.dockerPath, args, {
        // The docker client itself is given extra time; the container is stopped by `docker kill`.
        timeoutMs: spec.hardTimeoutMs + 30_000,
        onStdoutLine: spec.onStdoutLine,
        maxOutputBytes: 16 * 1024 * 1024,
      });
      if (result.spawnError) {
        throw new OaPracticeError('DOCKER_UNAVAILABLE', 'The docker command was not found.', {
          hint: 'Install Docker Desktop or Docker Engine and make sure "docker" is on PATH.',
        });
      }
      const oomKilled = await this.wasOomKilled(containerName);
      return {
        containerName,
        exitCode: result.exitCode,
        stdout: result.stdout,
        stderr: result.stderr,
        timedOut: killedForTimeout || result.timedOut,
        aborted: killedForAbort,
        oomKilled,
        durationMs: result.durationMs,
      };
    } finally {
      clearTimeout(timer);
      spec.signal?.removeEventListener('abort', onAbort);
      await this.removeContainer(containerName);
    }
  }

  private async wasOomKilled(containerName: string): Promise<boolean> {
    const result = await runProcess(this.dockerPath, ['inspect', '--format', '{{.State.OOMKilled}}', containerName], { timeoutMs: 15_000 });
    return result.exitCode === 0 && result.stdout.trim() === 'true';
  }

  async removeContainer(containerName: string): Promise<void> {
    const result = await runProcess(this.dockerPath, ['rm', '--force', '--volumes', containerName], { timeoutMs: 30_000 });
    if (result.exitCode !== 0 && !/No such container/i.test(result.stderr)) {
      this.logger.log('debug', `Could not remove container ${containerName}: ${result.stderr.trim()}`);
    }
  }

  /** Names of containers created by AI OA Practice that still exist. */
  async listManaged(): Promise<{ name: string; startedMs: number }[]> {
    const result = await runProcess(
      this.dockerPath,
      ['ps', '--all', '--filter', `label=${MANAGED_LABEL}`, '--format', '{{.Names}}\t{{.Label "oaPractice.started"}}'],
      { timeoutMs: 15_000 },
    );
    if (result.spawnError || result.exitCode !== 0) return [];
    return result.stdout
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => {
        const [name = '', started = '0'] = line.split('\t');
        return { name, startedMs: Number(started) || 0 };
      });
  }

  /**
   * Remove AI OA Practice containers left behind by a crashed or force-closed host process.
   * Only containers older than `olderThanMs` are touched, so a run in another window is
   * left alone.
   */
  async cleanupStale(olderThanMs: number): Promise<number> {
    const now = Date.now();
    let removed = 0;
    for (const container of await this.listManaged()) {
      if (now - container.startedMs >= olderThanMs) {
        await this.removeContainer(container.name);
        removed++;
      }
    }
    if (removed > 0) this.logger.log('execution', `Removed ${removed} leftover AI OA Practice container(s).`);
    return removed;
  }
}
