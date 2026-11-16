import { spawn } from 'node:child_process';

export interface ProcessOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  /** Text written to stdin, after which stdin is closed. */
  input?: string;
  /** Stop collecting (but keep draining) once this many bytes were captured per stream. */
  maxOutputBytes?: number;
  signal?: AbortSignal;
  /** Called for each complete stdout line as it arrives. */
  onStdoutLine?: (line: string) => void;
}

export interface ProcessResult {
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  aborted: boolean;
  durationMs: number;
  /** Set when the executable could not be started at all (e.g. not on PATH). */
  spawnError?: Error;
}

const DEFAULT_MAX_OUTPUT = 8 * 1024 * 1024;

/**
 * Run an executable with an argument ARRAY. `shell` is never enabled, so no argument is
 * ever parsed by a shell - candidate-controlled strings cannot inject commands.
 */
export function runProcess(command: string, args: readonly string[], options: ProcessOptions = {}): Promise<ProcessResult> {
  const started = Date.now();
  const maxBytes = options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT;

  return new Promise<ProcessResult>((resolve) => {
    let stdout = '';
    let stderr = '';
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let timedOut = false;
    let aborted = false;
    let settled = false;
    let lineBuffer = '';

    const child = spawn(command, [...args], {
      cwd: options.cwd,
      env: options.env ?? process.env,
      shell: false,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const finish = (exitCode: number | null, spawnError?: Error): void => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
      if (lineBuffer && options.onStdoutLine) options.onStdoutLine(lineBuffer);
      resolve({ exitCode, stdout, stderr, timedOut, aborted, durationMs: Date.now() - started, spawnError });
    };

    const kill = (): void => {
      try {
        child.kill('SIGKILL');
      } catch {
        // The process already exited.
      }
    };

    const timer = options.timeoutMs
      ? setTimeout(() => {
          timedOut = true;
          kill();
        }, options.timeoutMs)
      : undefined;

    const onAbort = (): void => {
      aborted = true;
      kill();
    };
    if (options.signal) {
      if (options.signal.aborted) onAbort();
      else options.signal.addEventListener('abort', onAbort, { once: true });
    }

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      if (stdoutBytes < maxBytes) {
        stdout += chunk;
        stdoutBytes += chunk.length;
      }
      if (options.onStdoutLine) {
        lineBuffer += chunk;
        let newline = lineBuffer.indexOf('\n');
        while (newline !== -1) {
          options.onStdoutLine(lineBuffer.slice(0, newline).replace(/\r$/, ''));
          lineBuffer = lineBuffer.slice(newline + 1);
          newline = lineBuffer.indexOf('\n');
        }
      }
    });
    child.stderr.on('data', (chunk: string) => {
      if (stderrBytes < maxBytes) {
        stderr += chunk;
        stderrBytes += chunk.length;
      }
    });

    child.on('error', (error) => finish(null, error));
    child.on('close', (code) => finish(code));

    child.stdin.on('error', () => {
      // The child may exit before reading stdin; that is not a failure of ours.
    });
    if (options.input !== undefined) child.stdin.write(options.input);
    child.stdin.end();
  });
}

/** Resolve whether an executable can be started, returning its first line of version output. */
export async function probeExecutable(command: string, versionArgs: readonly string[] = ['--version']): Promise<{ available: boolean; version?: string }> {
  const result = await runProcess(command, versionArgs, { timeoutMs: 10_000 });
  if (result.spawnError || result.exitCode !== 0) return { available: false };
  const firstLine = (result.stdout || result.stderr).split(/\r?\n/).find((l) => l.trim().length > 0);
  return { available: true, version: firstLine?.trim() };
}
