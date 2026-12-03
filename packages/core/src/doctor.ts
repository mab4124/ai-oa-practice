import * as fs from 'node:fs';
import * as path from 'node:path';
import { OllamaClient } from './ai/ollama';
import type { ChallengeCatalog } from './challenges/catalog';
import { ADAPTERS } from './execution/adapters';
import type { DockerManager } from './execution/docker';
import type { ExecutionImages } from './execution/images';
import type { OaPracticeDatabase } from './persistence/database';
import { errorMessage } from './shared/errors';
import type { DataPaths } from './shared/paths';
import type { Settings } from './shared/settings';
import type { GitClient } from './workspace/git';

export type CheckStatus = 'ok' | 'warning' | 'error';

/**
 * Something a front end can offer to resolve a failed or warning check. The core only
 * names the action; the CLI and the extension decide how to perform it.
 */
export type DoctorFixAction = 'open-docker-download' | 'retry' | 'build-images' | 'open-ollama-guide' | 'select-model';

export interface DoctorFix {
  action: DoctorFixAction;
  /** Short button text. */
  label: string;
}

export const DOCTOR_FIXES: Record<DoctorFixAction, DoctorFix> = {
  'open-docker-download': { action: 'open-docker-download', label: 'Download Docker' },
  retry: { action: 'retry', label: 'Retry' },
  'build-images': { action: 'build-images', label: 'Build Images' },
  'open-ollama-guide': { action: 'open-ollama-guide', label: 'Ollama Guide' },
  'select-model': { action: 'select-model', label: 'Select Model' },
};

/** Where the "Download Docker" fix points: Docker's own installation guide. */
export const DOCKER_DOWNLOAD_URL = 'https://docs.docker.com/get-started/get-docker/';

export interface DoctorCheck {
  id: string;
  label: string;
  status: CheckStatus;
  detail: string;
  /** What to do about a warning or error. */
  hint?: string;
  /** Features that do not work while this check is not ok. */
  affects?: string;
  /** For an execution image check: an older build exists, but not one of the current build context. */
  outdated?: boolean;
  /** Specific fixes for a warning or error, most useful first ("retry" is added by doctorProblems). */
  fixes?: DoctorFixAction[];
}

export interface DoctorProblem {
  check: DoctorCheck;
  /** At least one fix; "Retry" is always the last one. */
  fixes: DoctorFix[];
}

/**
 * Every failed or warning check with the fixes to offer for it, errors first. Each
 * problem gets at least "Retry", so there is always something to do about it.
 */
export function doctorProblems(report: DoctorReport): DoctorProblem[] {
  const rank = (status: CheckStatus): number => (status === 'error' ? 0 : 1);
  return report.checks
    .filter((check) => check.status !== 'ok')
    .map((check, index) => ({ check, index }))
    .sort((a, b) => rank(a.check.status) - rank(b.check.status) || a.index - b.index)
    .map(({ check }) => {
      const actions = [...new Set([...(check.fixes ?? []).filter((a) => a !== 'retry'), 'retry' as const])];
      return { check, fixes: actions.map((action) => DOCTOR_FIXES[action]) };
    });
}

export interface DoctorReport {
  checks: DoctorCheck[];
  /** True when everything needed to open challenges and run tests works. */
  coreReady: boolean;
  executionReady: boolean;
  aiReady: boolean;
}

export interface DoctorDeps {
  paths: DataPaths;
  settings: Settings;
  db: OaPracticeDatabase;
  catalog: ChallengeCatalog;
  git: GitClient;
  docker: DockerManager;
  images: ExecutionImages;
}

/**
 * Health and dependency checks. Every external dependency is optional for *starting*
 * AI OA Practice; the report says precisely which features are affected by what is missing.
 */
export async function runDoctor(deps: DoctorDeps): Promise<DoctorReport> {
  const checks: DoctorCheck[] = [];

  // Node.js
  const major = Number(process.versions.node.split('.')[0]);
  checks.push({
    id: 'node',
    label: 'Node.js runtime',
    status: major >= 20 ? 'ok' : 'error',
    detail: `v${process.versions.node}`,
    hint: major >= 20 ? undefined : 'AI OA Practice needs Node.js 22 or newer.',
  });

  // Data directory
  try {
    const probe = path.join(deps.paths.tmp, `.write-probe-${process.pid}`);
    fs.mkdirSync(deps.paths.tmp, { recursive: true });
    fs.writeFileSync(probe, 'ok');
    fs.rmSync(probe, { force: true });
    checks.push({ id: 'data-dir', label: 'Data directory', status: 'ok', detail: deps.paths.root });
  } catch (error) {
    checks.push({
      id: 'data-dir',
      label: 'Data directory',
      status: 'error',
      detail: `${deps.paths.root} is not writable: ${errorMessage(error)}`,
      hint: 'Choose another location with the oaPractice.dataDirectory setting or OA_PRACTICE_HOME.',
    });
  }

  // Database
  try {
    checks.push({ id: 'database', label: 'Session database', status: 'ok', detail: `schema version ${deps.db.schemaVersion()}` });
  } catch (error) {
    checks.push({ id: 'database', label: 'Session database', status: 'error', detail: errorMessage(error) });
  }

  // Challenges
  deps.catalog.refresh();
  const challenges = deps.catalog.list();
  const loadErrors = deps.catalog.errors();
  checks.push({
    id: 'challenges',
    label: 'Challenge collection',
    status: challenges.length === 0 ? 'error' : loadErrors.length > 0 ? 'warning' : 'ok',
    detail:
      `${challenges.length} challenge(s) available` +
      (loadErrors.length ? `; ${loadErrors.length} invalid bundle(s): ${loadErrors.map((e) => e.manifestPath).join(', ')}` : ''),
    hint: challenges.length === 0 ? 'The built-in challenges folder was not found. Reinstall AI OA Practice.' : undefined,
  });

  // Git
  const gitVersion = await deps.git.version();
  checks.push({
    id: 'git',
    label: 'Git',
    status: gitVersion ? 'ok' : 'error',
    detail: gitVersion ?? 'not found',
    hint: gitVersion ? undefined : 'Install Git and make sure it is on PATH.',
    affects: gitVersion ? undefined : 'opening challenges, diffs, reset',
  });

  // Docker engine
  const docker = await deps.docker.status();
  checks.push({
    id: 'docker',
    label: 'Docker engine',
    status: docker.available ? 'ok' : 'error',
    detail: docker.available ? `version ${docker.version}` : (docker.reason ?? 'unavailable'),
    hint: docker.hint,
    affects: docker.available ? undefined : 'running tests and submitting',
    fixes: docker.available ? undefined : docker.problem === 'not-installed' ? ['open-docker-download', 'retry'] : ['retry'],
  });

  // Execution images
  let imagesReady = docker.available;
  if (docker.available) {
    for (const adapter of Object.values(ADAPTERS)) {
      const image = deps.images.image(adapter.profile);
      const id = `image-${adapter.dockerContext}`;
      const label = `Execution image (${adapter.dockerContext})`;
      if (await deps.docker.imageExists(image)) {
        checks.push({ id, label, status: 'ok', detail: image });
        continue;
      }
      imagesReady = false;
      const older = await deps.docker.imageTags(adapter.imageRepository);
      checks.push({
        id,
        label,
        status: 'warning',
        detail:
          older.length > 0
            ? `images out of date: ${older.map((tag) => `${adapter.imageRepository}:${tag}`).join(', ')} was built from an older Dockerfile or runner script; ${image} is needed`
            : `${image} is not built`,
        hint:
          older.length > 0
            ? 'Rebuild it with "AI OA Practice: Build Execution Images" or "oa-practice images build". The old image can be removed with "docker image rm".'
            : 'Run "AI OA Practice: Build Execution Images" or "oa-practice images build" (needs network access once).',
        affects: `running ${adapter.dockerContext} challenges`,
        outdated: older.length > 0 || undefined,
        fixes: ['build-images'],
      });
    }
  }

  // AI tutor (optional)
  let aiReady = false;
  if (!deps.settings.ai.enabled) {
    checks.push({ id: 'ollama', label: 'AI tutor (Ollama)', status: 'ok', detail: 'disabled in settings' });
  } else {
    try {
      const client = new OllamaClient(deps.settings.ai);
      const status = await client.status();
      if (!status.reachable) {
        checks.push({
          id: 'ollama',
          label: 'AI tutor (Ollama)',
          status: 'warning',
          detail: `not reachable at ${status.endpoint}`,
          hint: 'Start Ollama. Everything except the AI tutor works without it.',
          affects: 'AI tutor only',
          fixes: ['open-ollama-guide', 'retry'],
        });
      } else {
        checks.push({ id: 'ollama', label: 'AI tutor (Ollama)', status: 'ok', detail: `version ${status.version ?? 'unknown'} at ${status.endpoint}` });
        const models = await client.listModels();
        const selected = deps.settings.ai.model;
        if (models.length === 0) {
          checks.push({
            id: 'ollama-model',
            label: 'AI model',
            status: 'warning',
            detail: 'no models are installed',
            hint: 'Install a model that fits your hardware, e.g. "ollama pull qwen2.5-coder:7b". AI OA Practice never downloads models itself.',
            affects: 'AI tutor only',
            fixes: ['open-ollama-guide', 'retry'],
          });
        } else if (!selected) {
          checks.push({
            id: 'ollama-model',
            label: 'AI model',
            status: 'warning',
            detail: `${models.length} installed, none selected`,
            hint: 'Pick one with "AI OA Practice: Select AI Model" or "oa-practice ai use <model>".',
            affects: 'AI tutor only',
            fixes: ['select-model'],
          });
        } else if (!models.some((m) => m.name === selected)) {
          checks.push({
            id: 'ollama-model',
            label: 'AI model',
            status: 'warning',
            detail: `selected model "${selected}" is not installed`,
            hint: `Installed: ${models.map((m) => m.name).join(', ')}`,
            affects: 'AI tutor only',
            fixes: ['select-model'],
          });
        } else {
          aiReady = true;
          checks.push({ id: 'ollama-model', label: 'AI model', status: 'ok', detail: selected });
        }
      }
    } catch (error) {
      checks.push({ id: 'ollama', label: 'AI tutor (Ollama)', status: 'warning', detail: errorMessage(error), affects: 'AI tutor only', fixes: ['open-ollama-guide', 'retry'] });
    }
  }

  const failed = (id: string): boolean => checks.some((c) => c.id === id && c.status === 'error');
  const coreReady = !failed('node') && !failed('data-dir') && !failed('database') && !failed('challenges') && !failed('git');
  return { checks, coreReady, executionReady: coreReady && imagesReady, aiReady };
}
