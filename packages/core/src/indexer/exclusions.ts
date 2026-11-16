import * as path from 'node:path';

/** Directories that are never indexed, read by the tutor, or shown to the model. */
export const EXCLUDED_DIRS = new Set([
  '.git',
  '.hg',
  '.svn',
  'node_modules',
  'bower_components',
  'build',
  'dist',
  'out',
  'target',
  'coverage',
  '.venv',
  'venv',
  'env',
  '.env',
  '__pycache__',
  '.pytest_cache',
  '.mypy_cache',
  '.ruff_cache',
  '.tox',
  '.idea',
  '.vscode',
  '.next',
  '.cache',
  'CMakeFiles',
]);

/** File names that commonly hold credentials or private keys. */
const SENSITIVE_FILE_PATTERNS: RegExp[] = [
  /^\.env(\..*)?$/i,
  /\.(pem|key|p12|pfx|jks|keystore|kdbx|gpg|asc)$/i,
  /^id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/i,
  /^(credentials|secrets?)(\..*)?$/i,
  /^\.?(npmrc|pypirc|netrc|git-credentials|htpasswd)$/i,
  /^\.dockercfg$/i,
  /^service[-_]?account.*\.json$/i,
];

/** Extensions treated as source/text worth indexing. */
const TEXT_EXTENSIONS = new Set([
  '.c', '.cc', '.cpp', '.cxx', '.h', '.hh', '.hpp', '.hxx', '.ipp',
  '.py', '.pyi',
  '.js', '.mjs', '.cjs', '.jsx', '.ts', '.mts', '.cts', '.tsx',
  '.json', '.yaml', '.yml', '.toml', '.ini', '.cfg',
  '.md', '.markdown', '.rst', '.txt',
  '.cmake', '.sh', '.html', '.css',
]);

const TEXT_FILE_NAMES = new Set(['CMakeLists.txt', 'Makefile', 'Dockerfile', 'README', 'LICENSE', '.gitignore']);

/** Large generated files that add noise but no understanding. */
const GENERATED_FILE_PATTERNS: RegExp[] = [
  /(^|\/)package-lock\.json$/,
  /(^|\/)yarn\.lock$/,
  /(^|\/)pnpm-lock\.yaml$/,
  /(^|\/)poetry\.lock$/,
  /\.min\.(js|css)$/,
  /\.map$/,
];

export interface ExclusionRules {
  /** Extra path fragments or simple globs (`*` wildcard) supplied by the user. */
  extra: string[];
}

function globToRegExp(pattern: string): RegExp {
  const escaped = pattern
    .trim()
    .replace(/\\/g, '/')
    .replace(/[.+^${}()|[\]]/g, '\\$&')
    .replace(/\?/g, '[^/]')
    .split('**')
    .map((part) => part.replace(/\*/g, '[^/]*'))
    .join('.*');
  return new RegExp(`(^|/)${escaped}($|/)`, 'i');
}

export class PathFilter {
  private readonly extra: RegExp[];

  constructor(rules: ExclusionRules = { extra: [] }) {
    this.extra = rules.extra.filter((p) => p.trim().length > 0).map(globToRegExp);
  }

  /** True when `relPath` (POSIX, workspace-relative) must never be indexed or read by the tutor. */
  isExcluded(relPath: string): boolean {
    const normalized = relPath.split(path.sep).join('/').replace(/^\.\//, '');
    const segments = normalized.split('/');
    const name = segments[segments.length - 1] ?? '';
    if (segments.slice(0, -1).some((segment) => EXCLUDED_DIRS.has(segment))) return true;
    if (SENSITIVE_FILE_PATTERNS.some((p) => p.test(name))) return true;
    if (GENERATED_FILE_PATTERNS.some((p) => p.test(normalized))) return true;
    return this.extra.some((p) => p.test(normalized));
  }

  isExcludedDir(name: string, relPath: string): boolean {
    if (EXCLUDED_DIRS.has(name)) return true;
    return this.extra.some((p) => p.test(relPath));
  }

  /** Sensitive files are additionally hidden from file listings and diffs. */
  isSensitive(relPath: string): boolean {
    const name = relPath.split('/').pop() ?? '';
    return SENSITIVE_FILE_PATTERNS.some((p) => p.test(name)) || this.extra.some((p) => p.test(relPath));
  }

  isTextCandidate(relPath: string): boolean {
    const name = relPath.split('/').pop() ?? '';
    if (TEXT_FILE_NAMES.has(name)) return true;
    return TEXT_EXTENSIONS.has(path.posix.extname(name).toLowerCase());
  }
}
