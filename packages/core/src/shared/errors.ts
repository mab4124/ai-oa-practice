export type OaPracticeErrorCode =
  | 'INVALID_MANIFEST'
  | 'CHALLENGE_NOT_FOUND'
  | 'SESSION_NOT_FOUND'
  | 'PATH_OUTSIDE_ROOT'
  | 'WORKSPACE_EXISTS'
  | 'WORKSPACE_MISSING'
  | 'GIT_UNAVAILABLE'
  | 'GIT_FAILED'
  | 'DOCKER_UNAVAILABLE'
  | 'IMAGE_MISSING'
  | 'EXECUTION_FAILED'
  | 'AI_DISABLED'
  | 'AI_UNAVAILABLE'
  | 'AI_MODEL_MISSING'
  | 'AI_ENDPOINT_NOT_LOCAL'
  | 'HINT_LEVEL_NOT_UNLOCKED'
  | 'INVALID_INPUT'
  | 'SESSION_CLOSED'
  | 'DATABASE_ERROR'
  | 'TRUST_REQUIRED'
  | 'IMPORT_FAILED';

/**
 * Every failure AI OA Practice anticipates is raised as a OaPracticeError so the CLI and the
 * extension can show `message` directly and branch on `code`.
 */
export class OaPracticeError extends Error {
  readonly code: OaPracticeErrorCode;
  /** A short, actionable next step for the user, when there is one. */
  readonly hint?: string;

  constructor(code: OaPracticeErrorCode, message: string, options?: { hint?: string; cause?: unknown }) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'OaPracticeError';
    this.code = code;
    this.hint = options?.hint;
  }
}

export function isOaPracticeError(error: unknown): error is OaPracticeError {
  return error instanceof OaPracticeError;
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}
