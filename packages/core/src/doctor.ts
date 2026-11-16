import * as fs from 'node:fs';
import * as path from 'node:path';
import { OllamaClient } from './ai/ollama';
import type { ChallengeCatalog } from './challenges/catalog';
import { ADAPTERS } from './execution/adapters';
import type { DockerManager } from './execution/docker';
import type { RepoJudgeDatabase } from './persistence/database';
import { errorMessage } from './shared/errors';
import type { DataPaths } from './shared/paths';
import type { Settings } from './shared/settings';
import type { GitClient } from './workspace/git';

export type CheckStatus = 'ok' | 'warning' | 'error';

export interface DoctorCheck {
  id: string;
  label: string;
  status: CheckStatus;
  detail: string;
  /** What to do about a warning or error. */
  hint?: string;
  /** Features that do not work while this check is not ok. */
  affects?: string;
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
  db: RepoJudgeDatabase;
  catalog: ChallengeCatalog;
  git: GitClient;
  docker: DockerManager;
}

/**
 * Health and dependency checks. Every external dependency is optional for *starting*
 * RepoJudge; the report says precisely which features are affected by what is missing.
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
    hint: major >= 20 ? undefined : 'RepoJudge needs Node.js 22 or newer.',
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
      hint: 'Choose another location with the repojudge.dataDirectory setting or REPOJUDGE_HOME.',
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
    hint: challenges.length === 0 ? 'The built-in challenges folder was not found. Reinstall RepoJudge.' : undefined,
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
  });

  // Execution images
  let imagesReady = docker.available;
  if (docker.available) {
    for (const adapter of Object.values(ADAPTERS)) {
      const exists = await deps.docker.imageExists(adapter.image);
      if (!exists) imagesReady = false;
      checks.push({
        id: `image-${adapter.dockerContext}`,
        label: `Execution image (${adapter.dockerContext})`,
        status: exists ? 'ok' : 'warning',
        detail: exists ? adapter.image : `${adapter.image} is not built`,
        hint: exists ? undefined : 'Run "RepoJudge: Build Execution Images" or "repojudge images build" (needs network access once).',
        affects: exists ? undefined : `running ${adapter.dockerContext} challenges`,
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
            hint: 'Install a model that fits your hardware, e.g. "ollama pull qwen2.5-coder:7b". RepoJudge never downloads models itself.',
            affects: 'AI tutor only',
          });
        } else if (!selected) {
          checks.push({
            id: 'ollama-model',
            label: 'AI model',
            status: 'warning',
            detail: `${models.length} installed, none selected`,
            hint: 'Pick one with "RepoJudge: Select AI Model" or "repojudge ai use <model>".',
            affects: 'AI tutor only',
          });
        } else if (!models.some((m) => m.name === selected)) {
          checks.push({
            id: 'ollama-model',
            label: 'AI model',
            status: 'warning',
            detail: `selected model "${selected}" is not installed`,
            hint: `Installed: ${models.map((m) => m.name).join(', ')}`,
            affects: 'AI tutor only',
          });
        } else {
          aiReady = true;
          checks.push({ id: 'ollama-model', label: 'AI model', status: 'ok', detail: selected });
        }
      }
    } catch (error) {
      checks.push({ id: 'ollama', label: 'AI tutor (Ollama)', status: 'warning', detail: errorMessage(error), affects: 'AI tutor only' });
    }
  }

  const failed = (id: string): boolean => checks.some((c) => c.id === id && c.status === 'error');
  const coreReady = !failed('node') && !failed('data-dir') && !failed('database') && !failed('challenges') && !failed('git');
  return { checks, coreReady, executionReady: coreReady && imagesReady, aiReady };
}
