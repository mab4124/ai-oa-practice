import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { RunnerAdapter } from '../execution/adapters';
import { OaPracticeError } from '../shared/errors';
import { copyTree, listFilesRecursive, removeTree, resolveInside } from '../shared/paths';
import type { Challenge } from '../shared/types';

export interface IntegrityReport {
  /** Protected starter files the candidate changed. Evaluation used the originals. */
  modified: string[];
  /** Protected starter files the candidate deleted. Evaluation restored them. */
  missing: string[];
}

export interface StagedSource {
  dir: string;
  visibleFiles: string[];
  evaluationFiles: string[];
  integrity: IntegrityReport;
  cleanup(): void;
}

const STAGE_SKIP_DIRS = new Set(['.git', 'build', '__pycache__', '.pytest_cache', '.venv', 'venv', '.vscode']);
const STAGE_MAX_AGE_MS = 60 * 60 * 1000;

function sameContent(a: string, b: string): boolean {
  try {
    const statA = fs.statSync(a);
    const statB = fs.statSync(b);
    if (statA.size !== statB.size) return false;
    return fs.readFileSync(a).equals(fs.readFileSync(b));
  } catch {
    return false;
  }
}

/** Starter-relative files covered by the challenge's protected paths (always includes visible tests). */
export function protectedStarterFiles(challenge: Challenge): string[] {
  const roots = new Set<string>([challenge.visibleTestsRelDir, ...challenge.protectedPaths]);
  const files = new Set<string>();
  for (const root of roots) {
    const abs = resolveInside(challenge.starterDir, root, 'protected path');
    if (!fs.existsSync(abs)) continue;
    if (fs.statSync(abs).isDirectory()) {
      for (const rel of listFilesRecursive(abs, STAGE_SKIP_DIRS)) files.add(path.posix.join(root, rel));
    } else {
      files.add(root);
    }
  }
  return [...files].sort();
}

/**
 * Build the directory an evaluation run is executed against:
 *
 *   1. a copy of the candidate's source tree (never the workspace itself),
 *   2. with protected files (visible tests, build configuration) restored from the
 *      pristine challenge bundle, and
 *   3. with the evaluation-only tests copied next to the visible tests.
 *
 * The staged copy lives in AI OA Practice's tmp directory, outside every workspace, and is
 * deleted by `cleanup()`. `overlayDir` is used by challenge verification to apply the
 * reference solution on top of the starter.
 */
export function stageForEvaluation(
  challenge: Challenge,
  sourceDir: string,
  tmpRoot: string,
  adapter: RunnerAdapter,
  options: { overlayDir?: string; includeEvaluation?: boolean } = {},
): StagedSource {
  fs.mkdirSync(tmpRoot, { recursive: true });
  const dir = path.join(tmpRoot, `stage-${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`);
  const cleanup = (): void => removeTree(dir);

  try {
    copyTree(sourceDir, dir, { filter: (rel, isDir) => !(isDir && STAGE_SKIP_DIRS.has(path.posix.basename(rel))) });
    if (options.overlayDir) copyTree(options.overlayDir, dir);

    const integrity: IntegrityReport = { modified: [], missing: [] };
    for (const rel of protectedStarterFiles(challenge)) {
      const pristine = path.join(challenge.starterDir, rel);
      const staged = path.join(dir, rel);
      if (!fs.existsSync(staged)) integrity.missing.push(rel);
      else if (!sameContent(pristine, staged)) integrity.modified.push(rel);
      fs.mkdirSync(path.dirname(staged), { recursive: true });
      fs.copyFileSync(pristine, staged);
    }

    const visibleFiles = adapter.discoverTests(challenge.starterDir, challenge.visibleTestsRelDir);

    let evaluationFiles: string[] = [];
    if (options.includeEvaluation !== false && challenge.evaluationTestsDir) {
      const targetDir = path.join(dir, challenge.visibleTestsRelDir);
      const visibleNames = new Set(listFilesRecursive(path.join(challenge.starterDir, challenge.visibleTestsRelDir)));
      for (const rel of listFilesRecursive(challenge.evaluationTestsDir)) {
        if (visibleNames.has(rel)) {
          throw new OaPracticeError('INVALID_MANIFEST', `Evaluation file "${rel}" of ${challenge.id} has the same name as a visible test file.`);
        }
        const target = path.join(targetDir, rel);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.copyFileSync(path.join(challenge.evaluationTestsDir, rel), target);
      }
      evaluationFiles = adapter
        .discoverTests(challenge.evaluationTestsDir, '.')
        .map((rel) => path.posix.join(challenge.visibleTestsRelDir, path.posix.normalize(rel)));
    }

    return { dir, visibleFiles, evaluationFiles, integrity, cleanup };
  } catch (error) {
    cleanup();
    throw error;
  }
}

/** Delete staging directories left behind by a crashed process. */
export function removeStaleStages(tmpRoot: string, now = Date.now()): number {
  let removed = 0;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(tmpRoot, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith('stage-')) continue;
    const full = path.join(tmpRoot, entry.name);
    try {
      if (now - fs.statSync(full).mtimeMs > STAGE_MAX_AGE_MS) {
        removeTree(full);
        removed++;
      }
    } catch {
      // Raced with another process; ignore.
    }
  }
  return removed;
}
