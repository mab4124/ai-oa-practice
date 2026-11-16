export type LogChannel = 'main' | 'ai' | 'execution' | 'debug';

/**
 * The core never writes to the console itself. Hosts (extension output channels, CLI
 * stderr, tests) provide a sink. Messages must not contain secrets or file contents.
 */
export interface Logger {
  log(channel: LogChannel, message: string): void;
}

export const silentLogger: Logger = {
  log: () => undefined,
};

export function prefixedConsoleLogger(enabled: ReadonlySet<LogChannel>): Logger {
  return {
    log(channel, message) {
      if (enabled.has(channel)) process.stderr.write(`[${channel}] ${message}\n`);
    },
  };
}

const SECRET_PATTERNS: RegExp[] = [
  /(gh[pousr]_[A-Za-z0-9]{20,})/g,
  /(github_pat_[A-Za-z0-9_]{20,})/g,
  /(https?:\/\/)[^/\s:@]+:[^/\s@]+@/g,
];

/** Remove credentials that might appear in a git URL or command output before logging. */
export function redactSecrets(text: string): string {
  let out = text;
  out = out.replace(SECRET_PATTERNS[0]!, '[redacted-token]');
  out = out.replace(SECRET_PATTERNS[1]!, '[redacted-token]');
  out = out.replace(SECRET_PATTERNS[2]!, '$1[redacted]@');
  return out;
}
