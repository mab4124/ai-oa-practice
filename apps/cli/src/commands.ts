import * as readline from 'node:readline/promises';
import {
  CATEGORY_LABELS,
  HINT_LEVELS,
  LANGUAGE_LABELS,
  RUNNER_PROFILES,
  OaPracticeError,
  detectProfile,
  formatDuration,
  summarizeResult,
  type AssessmentReport,
  type HintLevel,
  type OaPractice,
  type RunnerProfile,
  type Session,
  type TutorRequestKind,
} from '@ai-oa-practice/core';
import { color, print, printError, printExecutionResult, table } from './output';

export interface Context {
  core: OaPractice;
  json: boolean;
  positionals: string[];
  values: Record<string, string | boolean | string[] | undefined>;
}

function str(ctx: Context, name: string): string | undefined {
  const value = ctx.values[name];
  return typeof value === 'string' ? value : undefined;
}

function flag(ctx: Context, name: string): boolean {
  return ctx.values[name] === true;
}

async function confirm(ctx: Context, question: string): Promise<boolean> {
  if (flag(ctx, 'yes')) return true;
  if (!process.stdin.isTTY) {
    throw new OaPracticeError('INVALID_INPUT', `${question} Re-run with --yes to confirm.`);
  }
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await rl.question(`${question} [y/N] `);
    return /^y(es)?$/i.test(answer.trim());
  } finally {
    rl.close();
  }
}

/** --session, else the session whose workspace contains the current directory, else the newest active one. */
export function resolveSession(ctx: Context): Session {
  const explicit = str(ctx, 'session');
  if (explicit) return ctx.core.sessions.get(explicit);
  const here = ctx.core.sessions.findByWorkspacePath(process.cwd());
  if (here) return here;
  const active = ctx.core.sessions.list().find((s) => s.status === 'active');
  if (!active) {
    throw new OaPracticeError('SESSION_NOT_FOUND', 'No active session.', { hint: 'Start one with "oa-practice start <challenge-id>", or pass --session <id>.' });
  }
  if (!ctx.json) printError(color.dim(`Using the most recent active session: ${active.id}`));
  return active;
}

function describeSession(ctx: Context, session: Session): string {
  const timer = ctx.core.sessions.timer(session);
  if (session.status !== 'active') return session.status;
  if (!timer.timed) return `practice, ${formatDuration(timer.elapsedSeconds)} elapsed`;
  return timer.expired ? 'timed, time is up' : `timed, ${formatDuration(timer.remainingSeconds ?? 0)} left`;
}

export async function cmdStart(ctx: Context): Promise<number> {
  const id = ctx.positionals[0];
  if (!id) throw new OaPracticeError('INVALID_INPUT', 'Usage: oa-practice start <challenge-id> [--timed [--minutes N]] [--ai | --no-ai]');
  const timed = flag(ctx, 'timed');
  const minutes = str(ctx, 'minutes');
  const aiEnabled = flag(ctx, 'ai') ? true : flag(ctx, 'no-ai') ? false : undefined;
  const session = await ctx.core.startSession(id, {
    type: timed ? 'timed' : 'practice',
    aiEnabled,
    durationMinutes: minutes !== undefined ? Number(minutes) : undefined,
  });
  if (ctx.json) {
    print(JSON.stringify(session, null, 2));
    return 0;
  }
  print(color.green(`Started ${session.type} session ${session.id}`));
  print(`Workspace:  ${session.workspacePath}`);
  print(`AI tutor:   ${session.aiEnabled ? 'enabled' : 'disabled'}`);
  if (session.durationSeconds) print(`Time limit: ${formatDuration(session.durationSeconds)}`);
  print();
  print('Open the workspace in VS Code with:');
  print(`  code "${session.workspacePath}"`);
  print('Run the visible tests from inside it with "oa-practice test", and submit with "oa-practice submit".');
  return 0;
}

export async function cmdSessions(ctx: Context): Promise<number> {
  const sub = ctx.positionals[0] ?? 'list';
  if (sub !== 'list') throw new OaPracticeError('INVALID_INPUT', 'Usage: oa-practice sessions list');
  const sessions = ctx.core.sessions.list();
  if (ctx.json) {
    print(JSON.stringify(sessions, null, 2));
    return 0;
  }
  if (sessions.length === 0) {
    print('No sessions yet. Start one with "oa-practice start <challenge-id>".');
    return 0;
  }
  print(
    table(
      ['SESSION', 'CHALLENGE', 'TYPE', 'STATUS', 'STARTED', 'SCORE'],
      sessions.map((s) => [s.id, s.challengeId, s.type, describeSession(ctx, s), s.startedAt.slice(0, 16).replace('T', ' '), s.finalResult ? String(s.finalResult.score) : '-']),
    ),
  );
  return 0;
}

export async function cmdTest(ctx: Context): Promise<number> {
  const session = resolveSession(ctx);
  const challenge = ctx.core.challengeFor(session);
  if (challenge && !ctx.core.isTrusted(challenge)) {
    if (flag(ctx, 'trust') || (await confirm(ctx, `"${challenge.title}" was imported. Running its tests executes its build scripts and test code inside the sandbox. Trust it?`))) {
      ctx.core.trustChallenge(challenge.id);
    } else {
      return 1;
    }
  }
  const files = ctx.values.file;
  if (!ctx.json) print(color.dim(`Running visible tests for ${session.challengeTitle} in Docker...`));
  const result = await ctx.core.runTests(session.id, {
    files: Array.isArray(files) ? files : typeof files === 'string' ? [files] : undefined,
    onOutput: flag(ctx, 'verbose') ? (line) => printError(line) : undefined,
  });
  if (ctx.json) print(JSON.stringify(result, null, 2));
  else printExecutionResult(result, { showOutput: true });
  if (result.status === 'infrastructure-error') return 2;
  return result.status === 'passed' ? 0 : 1;
}

export function printReport(report: AssessmentReport): void {
  const headline = `${report.passed ? 'PASSED' : 'NOT PASSED'}  score ${report.score}/100`;
  print(color.bold(`${report.challengeTitle} - assessment report`));
  print(report.passed ? color.green(headline) : color.yellow(headline));
  print(`Session ${report.sessionId} (${report.sessionType}${report.aiEnabled ? ', AI assistance allowed' : ', unaided'})`);
  print(`Submitted ${report.submittedAt} after ${formatDuration(report.elapsedSeconds)}${report.timeLimitSeconds ? ` (limit ${formatDuration(report.timeLimitSeconds)})` : ''}`);
  print(`Compilation: ${report.compilation}   Tests: ${report.tests.passed}/${report.tests.total} passed   Execution: ${(report.executionMs / 1000).toFixed(1)} s`);
  print();
  print(
    table(
      ['CATEGORY', 'WEIGHT', 'RESULT', 'POINTS'],
      report.breakdown.categories.map((c) => [c.label, `${c.weight}%`, c.ran ? `${c.passed}/${c.total}` : 'not run', c.points !== undefined ? String(c.points) : '-']),
    ),
  );
  print();
  print(`Changed files (${report.changedFiles.length}): ${report.changedFiles.join(', ') || 'none'}   +${report.diffStat.insertions} -${report.diffStat.deletions}`);
  const ai = report.aiUsage;
  print(
    `AI assistance: ${ai.totalInteractions} interaction(s); hints ${ai.hintsRequested} (highest level ${ai.highestHintLevel}); explanations ${ai.repositoryExplanations + ai.codeExplanations}; debugging ${ai.debuggingInteractions}; test failures analysed ${ai.testFailuresAnalysed}${ai.models.length ? `; model ${ai.models.join(', ')}` : ''}`,
  );
  print(color.dim('These counts describe how much assistance you used; they are not a measure of ability.'));
  print();
  print('Feedback:');
  for (const line of report.feedback) print(`  - ${line}`);
  if (report.diagnostics) {
    print();
    print('Compiler output:');
    print(report.diagnostics);
  }
}

export async function cmdSubmit(ctx: Context): Promise<number> {
  const session = resolveSession(ctx);
  ctx.core.sessions.assertActive(session);
  if (!(await confirm(ctx, `Submit ${session.challengeTitle}? The session will be closed and evaluated.`))) return 1;
  if (!ctx.json) print(color.dim('Evaluating in Docker (visible and additional tests)...'));
  const report = await ctx.core.submit(session.id);
  if (ctx.json) print(JSON.stringify(report, null, 2));
  else printReport(report);
  return 0;
}

export async function cmdReset(ctx: Context): Promise<number> {
  const session = resolveSession(ctx);
  if (!(await confirm(ctx, `Reset the workspace of ${session.id} to the starter state? Uncommitted changes are lost (commits are kept under refs/oa-practice/backup).`))) return 1;
  const { backupRef } = await ctx.core.resetSession(session.id);
  print(color.green('Workspace reset to the starter state.'));
  if (backupRef) print(`Your previous commits are reachable at ${backupRef}.`);
  return 0;
}

export async function cmdResults(ctx: Context): Promise<number> {
  const id = ctx.positionals[0];
  const session = id ? ctx.core.sessions.get(id) : resolveSession(ctx);
  const report = ctx.core.latestReport(session.id);
  if (!report) {
    const latest = ctx.core.latestVisibleResult(session.id);
    if (ctx.json) print(JSON.stringify({ session, latestVisibleRun: latest ?? null }, null, 2));
    else print(`Session ${session.id} has not been submitted.${latest ? ` Latest visible run: ${summarizeResult(latest)}` : ''}`);
    return 0;
  }
  if (ctx.json) print(JSON.stringify(report, null, 2));
  else printReport(report);
  return 0;
}

export async function cmdDiff(ctx: Context): Promise<number> {
  const session = resolveSession(ctx);
  const diff = await ctx.core.workspaces.diff(session.workspacePath);
  print(diff.trim() ? diff : 'No changes compared with the starter state.');
  return 0;
}

function importOptions(ctx: Context, sourceDir?: string): { title: string; description: string; profile: RunnerProfile; testsDir: string } {
  const detected = sourceDir ? detectProfile(sourceDir) : {};
  const profile = (str(ctx, 'profile') ?? detected.profile) as RunnerProfile | undefined;
  if (!profile || !(RUNNER_PROFILES as readonly string[]).includes(profile)) {
    throw new OaPracticeError('INVALID_INPUT', `Choose a test profile with --profile (${RUNNER_PROFILES.join(', ')}).`);
  }
  const description = str(ctx, 'description');
  const title = str(ctx, 'title');
  if (!title || !description) throw new OaPracticeError('INVALID_INPUT', 'Provide --title "<title>" and --description "<what the task is>".');
  return { title, description, profile, testsDir: str(ctx, 'tests') ?? detected.testsDir ?? 'tests' };
}

export async function cmdImport(ctx: Context): Promise<number> {
  const dir = ctx.positionals[0] ?? process.cwd();
  const challenge = await ctx.core.importLocal(dir, importOptions(ctx, dir));
  print(color.green(`Imported ${dir} as challenge ${challenge.id}. The original repository was not modified.`));
  print(color.yellow('Its build scripts and tests will execute inside the sandbox when you run them; you will be asked to confirm first.'));
  print('Dependencies are not installed automatically: only what is already in the repository and the execution image is available.');
  print(`Start practising with: oa-practice start ${challenge.id}`);
  return 0;
}

export async function cmdGithub(ctx: Context): Promise<number> {
  const [sub, url] = ctx.positionals;
  if (sub !== 'import' || !url) {
    throw new OaPracticeError('INVALID_INPUT', 'Usage: oa-practice github import <https://github.com/owner/repo> [--ref <branch|tag|commit>] --title "..." --description "..." [--profile <profile>] [--tests <dir>]');
  }
  const title = str(ctx, 'title');
  const description = str(ctx, 'description');
  if (!title || !description) throw new OaPracticeError('INVALID_INPUT', 'Provide --title "<title>" and --description "<what the task is>".');
  const profile = str(ctx, 'profile') as RunnerProfile | undefined;
  if (profile && !(RUNNER_PROFILES as readonly string[]).includes(profile)) {
    throw new OaPracticeError('INVALID_INPUT', `Unknown profile "${profile}". Use one of: ${RUNNER_PROFILES.join(', ')}.`);
  }
  if (!ctx.json) print(color.dim(`Cloning ${url} with your system git (existing Git credentials are used for private repositories)...`));
  const challenge = await ctx.core.importGitHub(url, str(ctx, 'ref'), { title, description, profile, testsDir: str(ctx, 'tests') });
  print(color.green(`Imported as challenge ${challenge.id} (${LANGUAGE_LABELS[challenge.language]}).`));
  print(color.yellow('Running its tests executes code from that repository inside the sandbox. You will be asked to confirm before the first run.'));
  print('Dependencies are not installed automatically: only what is in the repository and the execution image is available.');
  print(`Start practising with: oa-practice start ${challenge.id}`);
  return 0;
}

export async function cmdTrust(ctx: Context): Promise<number> {
  const id = ctx.positionals[0];
  if (!id) throw new OaPracticeError('INVALID_INPUT', 'Usage: oa-practice trust <challenge-id>');
  ctx.core.trustChallenge(id);
  print(`Marked ${id} as trusted.`);
  return 0;
}

export async function cmdAi(ctx: Context): Promise<number> {
  const [sub, ...rest] = ctx.positionals;
  const { core } = ctx;
  if (sub === 'status' || sub === undefined) {
    const status = await core.aiStatus();
    if (ctx.json) {
      print(JSON.stringify(status, null, 2));
      return 0;
    }
    print(`AI tutor:  ${status.enabled ? 'enabled' : 'disabled in settings'}`);
    print(`Endpoint:  ${status.endpoint}`);
    print(`Ollama:    ${status.reachable ? color.green(`running (version ${status.version ?? 'unknown'})`) : color.yellow(`not reachable - ${status.reason ?? ''}`)}`);
    print(`Model:     ${status.selectedModel || color.yellow('none selected (oa-practice ai use <model>)')}`);
    if (status.reachable) print(`Installed: ${status.models.map((m) => m.name).join(', ') || 'no models - install one with "ollama pull <model>"'}`);
    return 0;
  }
  if (sub === 'models') {
    const models = await core.ollama().listModels();
    if (ctx.json) print(JSON.stringify(models, null, 2));
    else if (models.length === 0) print('No models installed. Install one that fits your hardware, e.g. "ollama pull qwen2.5-coder:7b".');
    else print(table(['MODEL', 'PARAMETERS', 'SIZE'], models.map((m) => [m.name, m.parameterSize ?? '?', m.sizeBytes ? `${(m.sizeBytes / 1e9).toFixed(1)} GB` : '?'])));
    return 0;
  }
  if (sub === 'use') {
    const model = rest[0];
    if (!model) throw new OaPracticeError('INVALID_INPUT', 'Usage: oa-practice ai use <model>');
    const installed = await core.ollama().listModels().catch(() => []);
    if (installed.length > 0 && !installed.some((m) => m.name === model)) {
      throw new OaPracticeError('AI_MODEL_MISSING', `"${model}" is not installed. Installed: ${installed.map((m) => m.name).join(', ')}`);
    }
    core.saveSettings({ ai: { model } });
    print(`The tutor will use ${model}.`);
    return 0;
  }
  if (sub === 'ask' || sub === 'hint' || sub === 'explain' || sub === 'review') {
    const session = resolveSession(ctx);
    const tutor = core.tutorFor(session.id);
    let kind: TutorRequestKind = 'chat';
    let hintLevel: HintLevel | undefined;
    let question = rest.join(' ');
    if (sub === 'hint') {
      kind = 'hint';
      hintLevel = (Number(rest[0]) || tutor.nextHintLevel()) as HintLevel | undefined;
      if (!hintLevel) throw new OaPracticeError('INVALID_INPUT', 'All four hint levels have been used for this session.');
      question = '';
      print(color.dim(`Hint level ${hintLevel}: ${HINT_LEVELS[hintLevel].name}`));
    } else if (sub === 'explain') {
      kind = 'repository-explanation';
    } else if (sub === 'review') {
      kind = 'code-review';
    }
    const response = await tutor.ask({ kind, hintLevel, question, onToken: ctx.json ? undefined : () => undefined });
    if (ctx.json) print(JSON.stringify(response, null, 2));
    else {
      print(response.content);
      print(color.dim(`\n${response.model} - ${(response.durationMs / 1000).toFixed(1)} s${response.violations.length ? ' - a first draft was rejected by the tutor policy' : ''}`));
    }
    return 0;
  }
  throw new OaPracticeError('INVALID_INPUT', `Unknown ai command "${sub}". Use status, models, use, ask, hint, explain or review.`);
}

export function describeChallengeLine(c: { id: string; title: string; language: keyof typeof LANGUAGE_LABELS; difficulty: string; category: keyof typeof CATEGORY_LABELS }): string {
  return `${c.id}  ${c.title}  (${LANGUAGE_LABELS[c.language]}, ${c.difficulty}, ${CATEGORY_LABELS[c.category]})`;
}
