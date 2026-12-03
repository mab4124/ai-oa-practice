import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { OaPracticeError } from './errors';

export interface DataPaths {
  root: string;
  data: string;
  database: string;
  challenges: string;
  workspaces: string;
  logs: string;
  config: string;
  settingsFile: string;
  tmp: string;
}

/**
 * Resolve the AI OA Practice data directory.
 * Precedence: explicit override (extension setting / CLI flag) > OA_PRACTICE_HOME >
 * REPOJUDGE_HOME (the name before the rename) > ~/.oa-practice. If only the old default
 * ~/.repojudge exists, it keeps being used so earlier sessions and history are not lost.
 */
export function resolveDataRoot(override?: string, home: string = os.homedir()): string {
  const chosen = override?.trim() || process.env.OA_PRACTICE_HOME?.trim() || process.env.REPOJUDGE_HOME?.trim();
  if (chosen) {
    return path.resolve(expandHome(chosen));
  }
  const current = path.join(home, '.oa-practice');
  const legacy = path.join(home, '.repojudge');
  if (!fs.existsSync(current) && fs.existsSync(legacy)) return legacy;
  return current;
}

export function expandHome(p: string): string {
  if (p === '~') return os.homedir();
  if (p.startsWith('~/') || p.startsWith('~\\')) return path.join(os.homedir(), p.slice(2));
  return p;
}

export function dataPaths(root: string): DataPaths {
  return {
    root,
    data: path.join(root, 'data'),
    database: path.join(root, 'data', 'database.sqlite'),
    challenges: path.join(root, 'challenges'),
    workspaces: path.join(root, 'workspaces'),
    logs: path.join(root, 'logs'),
    config: path.join(root, 'config'),
    settingsFile: path.join(root, 'config', 'settings.json'),
    tmp: path.join(root, 'tmp'),
  };
}

export function ensureDataDirs(paths: DataPaths): void {
  for (const dir of [paths.root, paths.data, paths.challenges, paths.workspaces, paths.logs, paths.config, paths.tmp]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

/** True when `candidate` is `parent` itself or lives underneath it. Purely lexical. */
export function isPathInside(candidate: string, parent: string): boolean {
  const rel = path.relative(path.resolve(parent), path.resolve(candidate));
  if (rel === '') return true;
  return !rel.startsWith('..') && !path.isAbsolute(rel);
}

/**
 * Join a caller-supplied relative path onto a trusted root and prove the result stays
 * inside it. Rejects absolute paths, drive letters, NUL bytes and `..` escapes, and - when
 * the target exists - symlinks that resolve outside the root.
 */
export function resolveInside(root: string, relative: string, what = 'path'): string {
  if (typeof relative !== 'string' || relative.includes('\0')) {
    throw new OaPracticeError('PATH_OUTSIDE_ROOT', `Invalid ${what}.`);
  }
  if (path.isAbsolute(relative) || /^[a-zA-Z]:/.test(relative) || relative.startsWith('\\\\')) {
    throw new OaPracticeError('PATH_OUTSIDE_ROOT', `${what} must be relative: ${relative}`);
  }
  const absoluteRoot = path.resolve(root);
  const target = path.resolve(absoluteRoot, relative);
  if (!isPathInside(target, absoluteRoot)) {
    throw new OaPracticeError('PATH_OUTSIDE_ROOT', `${what} escapes its root directory: ${relative}`);
  }
  if (fs.existsSync(target)) {
    const realRoot = fs.realpathSync(absoluteRoot);
    const realTarget = fs.realpathSync(target);
    if (!isPathInside(realTarget, realRoot)) {
      throw new OaPracticeError('PATH_OUTSIDE_ROOT', `${what} resolves outside its root directory: ${relative}`);
    }
  }
  return target;
}

/** Convert a native relative path to forward slashes for display, storage and globs. */
export function toPosix(p: string): string {
  return p.split(path.sep).join('/');
}

/** Normalise a workspace path for equality checks (case-insensitive drives on Windows). */
export function normalizeForCompare(p: string): string {
  const resolved = path.resolve(p).replace(/[\\/]+$/, '');
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

const SKIP_COPY = new Set(['.DS_Store', 'Thumbs.db']);

export interface CopyOptions {
  /** Return false to skip a file or directory. `relPath` uses POSIX separators. */
  filter?: (relPath: string, isDirectory: boolean) => boolean;
}

/**
 * Recursive copy that never follows symlinks out of the source tree: symlinks are skipped,
 * so a challenge bundle cannot smuggle in a link to somewhere else on disk.
 */
export function copyTree(source: string, destination: string, options: CopyOptions = {}): number {
  let copied = 0;
  const walk = (srcDir: string, destDir: string, relDir: string): void => {
    fs.mkdirSync(destDir, { recursive: true });
    for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
      if (SKIP_COPY.has(entry.name)) continue;
      const rel = relDir ? `${relDir}/${entry.name}` : entry.name;
      const src = path.join(srcDir, entry.name);
      const dest = path.join(destDir, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (options.filter && !options.filter(rel, true)) continue;
        walk(src, dest, rel);
      } else if (entry.isFile()) {
        if (options.filter && !options.filter(rel, false)) continue;
        fs.copyFileSync(src, dest);
        copied++;
      }
    }
  };
  walk(source, destination, '');
  return copied;
}

export function removeTree(target: string): void {
  fs.rmSync(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}

/** List files under `root` as POSIX relative paths, skipping symlinks. */
export function listFilesRecursive(root: string, skipDirs: ReadonlySet<string> = new Set()): string[] {
  const out: string[] = [];
  const walk = (dir: string, rel: string): void => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (skipDirs.has(entry.name)) continue;
        walk(path.join(dir, entry.name), childRel);
      } else if (entry.isFile()) {
        out.push(childRel);
      }
    }
  };
  walk(root, '');
  return out.sort();
}
