import * as fs from 'node:fs';
import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ADAPTERS,
  OaPracticeError,
  defaultSettings,
  mergeSettings,
  type DeepPartial,
  type DoctorCheck,
  type DoctorReport,
  type OllamaModel,
  type RunnerProfile,
  type Settings,
} from '@ai-oa-practice/core';
import { FIRST_CHALLENGE_ID, missingImageProfiles, runSetup, type SetupCore, type SetupIo } from '../src/setup';

const REPO_ROOT = path.resolve(__dirname, '../../..');

interface FakeOptions {
  docker?: boolean;
  missingImages?: string[];
  /** Image contexts with an older build: reported as out of date until rebuilt. */
  outdatedImages?: string[];
  gitMissing?: boolean;
  models?: OllamaModel[] | 'unreachable';
  settings?: DeepPartial<Settings>;
  buildFails?: boolean;
}

/** A fake core whose doctor reflects images built and models selected during the run. */
function fakeCore(options: FakeOptions = {}) {
  const built = new Set<string>();
  const missing = new Set(options.missingImages ?? []);
  const state = {
    settings: mergeSettings(defaultSettings(), options.settings ?? {}),
    buildCalls: [] as RunnerProfile[][],
    saved: [] as DeepPartial<Settings>[],
    listModelCalls: 0,
  };
  const models = options.models ?? [];
  const core: SetupCore = {
    get settings() {
      return state.settings;
    },
    async doctor(): Promise<DoctorReport> {
      const checks: DoctorCheck[] = [
        { id: 'node', label: 'Node.js runtime', status: 'ok', detail: 'v22.0.0' },
        options.gitMissing
          ? { id: 'git', label: 'Git', status: 'error', detail: 'not found', hint: 'Install Git and make sure it is on PATH.', affects: 'opening challenges, diffs, reset' }
          : { id: 'git', label: 'Git', status: 'ok', detail: 'git version 2.45' },
        options.docker === false
          ? { id: 'docker', label: 'Docker engine', status: 'error', detail: 'Docker is installed but the Docker engine is not running.', affects: 'running tests and submitting' }
          : { id: 'docker', label: 'Docker engine', status: 'ok', detail: 'version 27.0' },
      ];
      let imagesReady = options.docker !== false;
      if (options.docker !== false) {
        for (const adapter of Object.values(ADAPTERS)) {
          const outdated = (options.outdatedImages ?? []).includes(adapter.dockerContext);
          const exists = (!missing.has(adapter.dockerContext) && !outdated) || built.has(adapter.dockerContext);
          if (!exists) imagesReady = false;
          checks.push({
            id: `image-${adapter.dockerContext}`,
            label: `Execution image (${adapter.dockerContext})`,
            status: exists ? 'ok' : 'warning',
            detail: core.imageFor(adapter.profile),
            outdated: !exists && outdated ? true : undefined,
          });
        }
      }
      const selected = state.settings.ai.model;
      const aiReady = Array.isArray(models) && models.some((m) => m.name === selected);
      const coreReady = !options.gitMissing;
      return { checks, coreReady, executionReady: coreReady && imagesReady, aiReady };
    },
    async buildImages(profiles, onLine) {
      state.buildCalls.push(profiles ?? []);
      if (options.buildFails) throw new OaPracticeError('DOCKER_UNAVAILABLE', 'network unreachable', { hint: 'Check your connection.' });
      for (const profile of profiles ?? []) {
        onLine?.(profile, 'Step 1/5');
        built.add(ADAPTERS[profile].dockerContext);
      }
    },
    imageFor(profile) {
      return `${ADAPTERS[profile].imageRepository}:0123456789ab`;
    },
    ollama() {
      return {
        async listModels() {
          state.listModelCalls++;
          if (models === 'unreachable') throw new Error('connect ECONNREFUSED 127.0.0.1:11434');
          return models;
        },
      };
    },
    saveSettings(patch) {
      state.saved.push(patch);
      state.settings = mergeSettings(state.settings, patch);
    },
  };
  return { core, state };
}

/** Terminal I/O that answers questions from a script and records everything printed. */
function scriptedIo(answers: string[] = []) {
  const lines: string[] = [];
  const questions: string[] = [];
  const io: SetupIo = {
    print: (line = '') => lines.push(line),
    async ask(question) {
      questions.push(question);
      const answer = answers.shift();
      if (answer === undefined) throw new Error(`Unexpected question: ${question}`);
      return answer;
    },
  };
  return { io, lines, questions, output: () => lines.join('\n') };
}

const MODELS: OllamaModel[] = [
  { name: 'qwen2.5-coder:7b', parameterSize: '7.6B', sizeBytes: 4.7e9 },
  { name: 'llama3.2:3b', parameterSize: '3.2B' },
];

describe('oa-practice setup', () => {
  it('builds only the missing images and selects the chosen model', async () => {
    const { core, state } = fakeCore({ missingImages: ['python', 'nodejs'], models: MODELS });
    const { io, output, questions } = scriptedIo(['y', '2']);
    const code = await runSetup(core, io, { yes: false });

    expect(code).toBe(0);
    expect(questions).toHaveLength(2);
    expect(state.buildCalls).toEqual([['python-pytest', 'node-test']]);
    expect(state.saved).toEqual([{ ai: { model: 'llama3.2:3b' } }]);
    const text = output();
    expect(text).toContain('Missing execution images: oa-practice/runner-python');
    expect(text).toContain('Tests run in a prepared Docker image per language');
    expect(text).toContain('1. qwen2.5-coder:7b (7.6B, 4.7 GB)');
    expect(text).toContain('The tutor will use llama3.2:3b.');
    expect(text.trimEnd().endsWith(`oa-practice start ${FIRST_CHALLENGE_ID}`)).toBe(true);
  });

  it('rebuilds out-of-date images and says why', async () => {
    const { core, state } = fakeCore({ missingImages: ['cpp'], outdatedImages: ['python'], models: MODELS });
    const { io, output } = scriptedIo();
    expect(await runSetup(core, io, { yes: true })).toBe(0);
    expect(state.buildCalls).toEqual([['cpp-cmake-ctest', 'python-pytest']]);
    const text = output();
    expect(text).toContain('Missing execution images: oa-practice/runner-cpp:0123456789ab.');
    expect(text).toContain('Out-of-date execution images (a Dockerfile or runner script changed): oa-practice/runner-python:0123456789ab.');
    expect(text).toContain('Its Dockerfile or runner script changed since this image was built');
  });

  it('accepts the defaults with --yes without asking anything', async () => {
    const { core, state } = fakeCore({ missingImages: ['cpp'], models: MODELS });
    const { io, questions, output } = scriptedIo();
    const code = await runSetup(core, io, { yes: true });

    expect(code).toBe(0);
    expect(questions).toEqual([]);
    expect(state.buildCalls).toEqual([['cpp-cmake-ctest']]);
    expect(state.saved).toEqual([{ ai: { model: 'qwen2.5-coder:7b' } }]);
    expect(output()).toContain('Build them now? yes (--yes)');
  });

  it('keeps the selected model as the default when it is installed', async () => {
    const { core, state } = fakeCore({ models: MODELS, settings: { ai: { model: 'llama3.2:3b' } } });
    const { io, output, questions } = scriptedIo(['']);
    expect(await runSetup(core, io, { yes: false })).toBe(0);
    expect(questions[0]).toContain('Enter for 2');
    expect(output()).toContain('2. llama3.2:3b (3.2B) - selected');
    expect(state.saved).toEqual([]);
    expect(output()).toContain('All execution images are built.');
  });

  it('re-asks after an invalid answer and lets the user skip the model', async () => {
    const { core, state } = fakeCore({ missingImages: ['python'], models: MODELS });
    const { io, output } = scriptedIo(['maybe', 'n', '7', 's']);
    const code = await runSetup(core, io, { yes: false });

    expect(state.buildCalls).toEqual([]);
    expect(state.saved).toEqual([]);
    expect(output()).toContain('Please answer y or n.');
    expect(output()).toContain('Please enter a number from 1 to 2, or s to skip.');
    expect(output()).toContain('oa-practice images build');
    expect(code).toBe(2);
  });

  it('never downloads a model and explains how to install one', async () => {
    const { core, state } = fakeCore({ models: [] });
    const { io, output, questions } = scriptedIo();
    expect(await runSetup(core, io, { yes: false })).toBe(0);
    expect(questions).toEqual([]);
    expect(state.saved).toEqual([]);
    expect(output()).toContain('AI OA Practice never downloads a model by itself');
    expect(output()).toContain('ollama pull qwen2.5-coder:7b');
  });

  it('explains an unreachable Ollama as optional', async () => {
    const { core } = fakeCore({ models: 'unreachable' });
    const { io, output } = scriptedIo();
    expect(await runSetup(core, io, { yes: true })).toBe(0);
    expect(output()).toContain('Ollama is not reachable');
    expect(output()).toContain('The AI tutor is optional');
  });

  it('skips the model step when the tutor is disabled', async () => {
    const { core, state } = fakeCore({ models: MODELS, settings: { ai: { enabled: false } } });
    const { io, output } = scriptedIo();
    await runSetup(core, io, { yes: true });
    expect(state.listModelCalls).toBe(0);
    expect(output()).toContain('turned off in your settings');
  });

  it('does not offer images while Docker is down and explains why', async () => {
    const { core, state } = fakeCore({ docker: false, models: [] });
    const { io, output, questions } = scriptedIo();
    const code = await runSetup(core, io, { yes: false });

    expect(code).toBe(2);
    expect(questions).toEqual([]);
    expect(state.buildCalls).toEqual([]);
    expect(output()).toContain('Your code and its tests run inside Docker containers');
    expect(output()).toContain('Docker is not running, so the execution images cannot be built now.');
    expect(output()).toContain(`oa-practice start ${FIRST_CHALLENGE_ID}`);
  });

  it('reports a failed image build and exits with 2', async () => {
    const { core } = fakeCore({ missingImages: ['python'], buildFails: true, models: [] });
    const { io, output } = scriptedIo();
    expect(await runSetup(core, io, { yes: true })).toBe(2);
    expect(output()).toContain('The images could not be built: network unreachable');
    expect(output()).toContain('Check your connection.');
  });

  it('exits with 1 and no start command when the core is not ready', async () => {
    const { core } = fakeCore({ gitMissing: true, models: [] });
    const { io, output } = scriptedIo();
    expect(await runSetup(core, io, { yes: true })).toBe(1);
    expect(output()).toContain('Every challenge is a Git repository');
    expect(output()).toContain('What to do: Install Git');
    expect(output()).not.toContain('oa-practice start');
  });

  it('maps missing image checks to runner profiles', () => {
    const report: DoctorReport = {
      checks: [
        { id: 'image-nodejs', label: '', status: 'warning', detail: '' },
        { id: 'image-cpp', label: '', status: 'ok', detail: '' },
      ],
      coreReady: true,
      executionReady: false,
      aiReady: false,
    };
    expect(missingImageProfiles(report)).toEqual(['node-test']);
  });

  it('points to a built-in challenge that exists', () => {
    const manifest = fs.readFileSync(path.join(REPO_ROOT, 'challenges', 'python', 'cachebox', 'challenge.yaml'), 'utf8');
    expect(manifest).toMatch(new RegExp(`^id: ${FIRST_CHALLENGE_ID}$`, 'm'));
  });
});
