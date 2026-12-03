import {
  ADAPTERS,
  OaPracticeError,
  errorMessage,
  type DeepPartial,
  type DoctorCheck,
  type DoctorReport,
  type OllamaModel,
  type RunnerProfile,
  type Settings,
} from '@ai-oa-practice/core';

/** The first challenge the wizard points to: an easy Python bug hunt. */
export const FIRST_CHALLENGE_ID = 'cachebox-cache-invalidation';

/** The parts of AI OA Practice the setup wizard uses, so tests can pass a fake. */
export interface SetupCore {
  readonly settings: Settings;
  doctor(): Promise<DoctorReport>;
  buildImages(profiles?: RunnerProfile[], onLine?: (profile: RunnerProfile, line: string) => void): Promise<void>;
  /** The image tag a profile needs (hash of its Dockerfile and runner scripts). */
  imageFor(profile: RunnerProfile): string;
  ollama(): { listModels(): Promise<OllamaModel[]> };
  saveSettings(patch: DeepPartial<Settings>): void;
}

/** Terminal input and output; the CLI uses readline, tests use scripted answers. */
export interface SetupIo {
  print(line?: string): void;
  ask(question: string): Promise<string>;
}

export interface SetupOptions {
  /** Accept every default without asking. */
  yes: boolean;
}

/** Plain-language explanations of each doctor check, shown when it is not ok. */
const EXPLANATIONS: Record<string, string> = {
  node: 'AI OA Practice runs on Node.js, and this version is too old for it.',
  'data-dir': 'AI OA Practice keeps your sessions, workspaces and settings in its data directory, and it cannot write there.',
  database: 'The local database that records your sessions and scores could not be opened.',
  challenges: 'AI OA Practice could not load the challenge repositories it ships with.',
  git: 'Every challenge is a Git repository, so AI OA Practice needs Git to create workspaces, show diffs and reset them.',
  docker: 'Your code and its tests run inside Docker containers, isolated from your machine. Without a running Docker engine you can read and edit challenges, but not run tests or submit.',
  ollama: 'The AI tutor talks to Ollama, a program that runs language models on your own computer. Everything else works without it.',
  'ollama-model': 'The AI tutor needs one Ollama model installed and selected. Everything else works without it.',
};

function explain(check: DoctorCheck): string {
  if (check.id.startsWith('image-') && check.outdated) {
    return 'Tests run in a prepared Docker image per language. Its Dockerfile or runner script changed since this image was built, so it has to be rebuilt before challenges in this language can run.';
  }
  if (check.id.startsWith('image-')) {
    return 'Tests run in a prepared Docker image per language. This one has not been built yet, so challenges in this language cannot run.';
  }
  return EXPLANATIONS[check.id] ?? 'This check did not pass.';
}

/** Execution images that the doctor reported as missing or out of date, as runner profiles. */
export function missingImageProfiles(report: DoctorReport): RunnerProfile[] {
  const missing = new Set(report.checks.filter((c) => c.id.startsWith('image-') && c.status !== 'ok').map((c) => c.id.slice('image-'.length)));
  return (Object.keys(ADAPTERS) as RunnerProfile[]).filter((profile) => missing.has(ADAPTERS[profile].dockerContext));
}

async function yesNo(io: SetupIo, options: SetupOptions, question: string, defaultYes: boolean): Promise<boolean> {
  if (options.yes) {
    io.print(`${question} ${defaultYes ? 'yes' : 'no'} (--yes)`);
    return defaultYes;
  }
  for (;;) {
    const answer = (await io.ask(`${question} ${defaultYes ? '[Y/n]' : '[y/N]'} `)).trim().toLowerCase();
    if (answer === '') return defaultYes;
    if (answer === 'y' || answer === 'yes') return true;
    if (answer === 'n' || answer === 'no') return false;
    io.print('Please answer y or n.');
  }
}

function printProblems(io: SetupIo, report: DoctorReport): number {
  const problems = report.checks.filter((c) => c.status !== 'ok');
  for (const check of report.checks.filter((c) => c.status === 'ok')) io.print(`  ok       ${check.label}: ${check.detail}`);
  for (const check of problems) {
    io.print();
    io.print(`  ${check.status === 'error' ? 'problem' : 'warning'}  ${check.label}: ${check.detail}`);
    io.print(`           ${explain(check)}`);
    if (check.affects) io.print(`           Affects: ${check.affects}.`);
    if (check.hint) io.print(`           What to do: ${check.hint}`);
  }
  return problems.length;
}

async function setupImages(core: SetupCore, io: SetupIo, options: SetupOptions, report: DoctorReport): Promise<boolean> {
  const dockerCheck = report.checks.find((c) => c.id === 'docker');
  if (dockerCheck?.status !== 'ok') {
    io.print('Docker is not running, so the execution images cannot be built now.');
    io.print('Start Docker and run "oa-practice setup" again, or later "oa-practice images build".');
    return true;
  }
  const missing = missingImageProfiles(report);
  if (missing.length === 0) {
    io.print('All execution images are built.');
    return true;
  }
  const outdated = new Set(report.checks.filter((c) => c.id.startsWith('image-') && c.outdated).map((c) => c.id.slice('image-'.length)));
  const notBuilt = missing.filter((p) => !outdated.has(ADAPTERS[p].dockerContext));
  const stale = missing.filter((p) => outdated.has(ADAPTERS[p].dockerContext));
  if (notBuilt.length > 0) io.print(`Missing execution images: ${notBuilt.map((p) => core.imageFor(p)).join(', ')}.`);
  if (stale.length > 0) io.print(`Out-of-date execution images (a Dockerfile or runner script changed): ${stale.map((p) => core.imageFor(p)).join(', ')}.`);
  io.print('Building them downloads base images once (about 1 GB in total) and takes a few minutes.');
  if (!(await yesNo(io, options, 'Build them now?', true))) {
    io.print('Skipped. Build them later with "oa-practice images build".');
    return true;
  }
  try {
    let current: RunnerProfile | undefined;
    await core.buildImages(missing, (profile) => {
      if (profile !== current) {
        current = profile;
        io.print(`  building ${core.imageFor(profile)} ...`);
      }
    });
    io.print('Execution images are ready.');
    return true;
  } catch (error) {
    io.print(`The images could not be built: ${errorMessage(error)}`);
    if (error instanceof OaPracticeError && error.hint) io.print(error.hint);
    io.print('Run "oa-practice images build --verbose" to see the full Docker output.');
    return false;
  }
}

async function setupModel(core: SetupCore, io: SetupIo, options: SetupOptions): Promise<void> {
  const ai = core.settings.ai;
  if (!ai.enabled) {
    io.print('The AI tutor is turned off in your settings. Nothing to do.');
    return;
  }
  let models: OllamaModel[];
  try {
    models = await core.ollama().listModels();
  } catch (error) {
    io.print(`Ollama is not reachable at ${ai.endpoint} (${errorMessage(error).replace(/\.$/, '')}).`);
    io.print('The AI tutor is optional. To use it, install and start Ollama (see docs/OLLAMA_SETUP.md), then run "oa-practice setup" again.');
    return;
  }
  if (models.length === 0) {
    io.print('Ollama is running, but no models are installed.');
    io.print('AI OA Practice never downloads a model by itself. Pick one that fits your hardware and install it,');
    io.print('for example "ollama pull qwen2.5-coder:7b", then run "oa-practice setup" again.');
    return;
  }
  const currentIndex = models.findIndex((m) => m.name === ai.model);
  const defaultIndex = currentIndex >= 0 ? currentIndex : 0;
  io.print('Installed Ollama models:');
  models.forEach((m, i) => {
    const size = m.sizeBytes ? `, ${(m.sizeBytes / 1e9).toFixed(1)} GB` : '';
    const params = m.parameterSize ? ` (${m.parameterSize}${size})` : size ? ` (${size.slice(2)})` : '';
    io.print(`  ${i + 1}. ${m.name}${params}${i === currentIndex ? ' - selected' : ''}`);
  });
  if (ai.model && currentIndex < 0) io.print(`The selected model "${ai.model}" is not installed.`);

  let chosen: OllamaModel | undefined;
  if (options.yes) {
    chosen = models[defaultIndex];
    io.print(`Using ${chosen?.name} (--yes).`);
  } else {
    for (;;) {
      const answer = (await io.ask(`Model for the tutor [1-${models.length}, Enter for ${defaultIndex + 1}, s to skip]: `)).trim().toLowerCase();
      if (answer === 's' || answer === 'skip') break;
      const index = answer === '' ? defaultIndex : Number(answer) - 1;
      if (Number.isInteger(index) && index >= 0 && index < models.length) {
        chosen = models[index];
        break;
      }
      io.print(`Please enter a number from 1 to ${models.length}, or s to skip.`);
    }
  }
  if (!chosen) {
    io.print('Skipped. Choose one later with "oa-practice ai use <model>".');
    return;
  }
  if (chosen.name !== ai.model) core.saveSettings({ ai: { model: chosen.name } });
  io.print(`The tutor will use ${chosen.name}.`);
}

/**
 * Interactive first-time setup: runs the doctor and explains each problem, offers to
 * build the missing execution images, offers to select an installed Ollama model (it
 * never downloads one) and ends with the command that starts the first challenge.
 *
 * Returns 0 when tests can run, 2 when only the core features work, 1 when even those
 * do not.
 */
export async function runSetup(core: SetupCore, io: SetupIo, options: SetupOptions): Promise<number> {
  io.print('AI OA Practice setup');
  io.print();
  io.print('Step 1 of 3 - checking dependencies');
  const report = await core.doctor();
  const problems = printProblems(io, report);
  io.print();
  io.print(problems === 0 ? 'Everything looks good.' : `${problems} check(s) need attention; see above.`);

  io.print();
  io.print('Step 2 of 3 - execution images');
  const imagesOk = await setupImages(core, io, options, report);

  io.print();
  io.print('Step 3 of 3 - AI tutor (optional)');
  await setupModel(core, io, options);

  const final = await core.doctor();
  io.print();
  io.print(`Core features:   ${final.coreReady ? 'ready' : 'not ready'}`);
  io.print(`Test execution:  ${final.executionReady ? 'ready' : 'not ready'}`);
  io.print(`AI tutor:        ${final.aiReady ? 'ready' : 'not ready (optional)'}`);
  io.print();
  if (!final.coreReady) {
    io.print('Fix the problems marked above, then run "oa-practice setup" again.');
    return 1;
  }
  io.print('Start your first challenge with:');
  io.print(`  oa-practice start ${FIRST_CHALLENGE_ID}`);
  return final.executionReady && imagesOk ? 0 : 2;
}
