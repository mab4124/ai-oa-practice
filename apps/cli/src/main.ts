import * as fs from 'node:fs';
import * as path from 'node:path';
import * as readline from 'node:readline/promises';
import { parseArgs } from 'node:util';
import {
  CATEGORY_LABELS,
  LANGUAGE_LABELS,
  OaPractice,
  OaPracticeError,
  errorMessage,
  prefixedConsoleLogger,
  type LogChannel,
} from '@ai-oa-practice/core';
import { cmdAi, cmdDiff, cmdGithub, cmdImport, cmdReset, cmdResults, cmdSessions, cmdStart, cmdSubmit, cmdTest, cmdTrust, type Context as CommandContext } from './commands';
import { color, print, printDoctor, printError, printVerification, table } from './output';
import { runSetup } from './setup';

const VERSION = '0.2.0';

const HELP = `AI OA Practice ${VERSION} - repository-based engineering practice, locally.

Usage: oa-practice <command> [options]

Setup
  setup [--yes]                  Guided first-time setup: checks, images, AI model
  doctor                         Check Git, Docker, images, Ollama and the data directory
  images build [language]        Build the execution images (cpp | python | nodejs)
  db migrate                     Create or upgrade the local database

Challenges
  challenges list [--language L] [--difficulty D] [--category C]
  challenges show <challenge-id>
  challenges verify [challenge-id]   Verify bundles end to end in Docker

Practice
  start <challenge-id> [--timed] [--minutes N] [--ai | --no-ai]
                                 Create an isolated workspace and session
  sessions list                  List sessions and their status
  test [--file <test file>]      Run the visible tests of the current session
  diff                           Show your changes against the starter state
  reset [--yes]                  Restore the workspace to the starter state
  submit [--yes]                 Evaluate and close the session
  results [session-id]           Show the assessment report

Importing repositories
  import [dir] --title T --description D [--profile P] [--tests DIR]
  github import <url> [--ref R] --title T --description D [--profile P] [--tests DIR]
  trust <challenge-id>           Allow tests of an imported challenge to run

AI tutor (local Ollama)
  ai status | ai models | ai use <model>
  ai explain | ai ask "<question>" | ai hint [level] | ai review

  Commands that act on a session use --session <id>, otherwise the session whose
  workspace contains the current directory, otherwise the newest active session.

Global options
  --data-dir <path>              Use a different data directory (default ~/.oa-practice)
  --json                         Machine-readable output where supported
  --verbose                      Log core activity to stderr
  -h, --help                     Show this help
  -v, --version                  Show the version
`;

/** Locate the folder holding the built-in `challenges/` and `docker/` directories. */
export function findAssetsDir(startDir: string): string {
  const fromEnv = process.env.OA_PRACTICE_ASSETS;
  if (fromEnv) return path.resolve(fromEnv);
  let dir = startDir;
  for (let i = 0; i < 6; i++) {
    if (fs.existsSync(path.join(dir, 'challenges')) && fs.existsSync(path.join(dir, 'docker'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new OaPracticeError('INVALID_INPUT', 'Could not find the AI OA Practice challenges folder.', {
    hint: 'Run the CLI from a AI OA Practice checkout or set OA_PRACTICE_ASSETS to its path.',
  });
}

type Context = CommandContext;

async function cmdDoctor(ctx: Context): Promise<number> {
  const report = await ctx.core.doctor();
  if (ctx.json) print(JSON.stringify(report, null, 2));
  else printDoctor(report);
  return report.coreReady ? 0 : 1;
}

async function cmdSetup(ctx: Context): Promise<number> {
  const yes = ctx.values.yes === true;
  if (!yes && !process.stdin.isTTY) {
    throw new OaPracticeError('INVALID_INPUT', 'oa-practice setup asks questions, but no terminal is attached.', {
      hint: 'Re-run with --yes to accept the defaults.',
    });
  }
  const rl = yes ? undefined : readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await runSetup(ctx.core, { print, ask: (question) => (rl ? rl.question(question) : Promise.resolve('')) }, { yes });
  } finally {
    rl?.close();
  }
}

async function cmdImages(ctx: Context): Promise<number> {
  const [sub, language] = ctx.positionals;
  if (sub !== 'build') throw new OaPracticeError('INVALID_INPUT', 'Usage: oa-practice images build [cpp|python|nodejs]');
  const profiles = { cpp: 'cpp-cmake-ctest', python: 'python-pytest', nodejs: 'node-test' } as const;
  if (language && !(language in profiles)) throw new OaPracticeError('INVALID_INPUT', `Unknown language "${language}". Use cpp, python or nodejs.`);
  const selected = language ? [profiles[language as keyof typeof profiles]] : undefined;
  print('Building execution images. This downloads base images the first time.');
  await ctx.core.buildImages(selected, (profile, line) => {
    if (ctx.values.verbose) printError(`[${profile}] ${line}`);
  });
  print(color.green('Execution images are ready.'));
  return 0;
}

async function cmdDb(ctx: Context): Promise<number> {
  if (ctx.positionals[0] !== 'migrate') throw new OaPracticeError('INVALID_INPUT', 'Usage: oa-practice db migrate');
  const applied = ctx.core.db.migrate();
  print(applied.length ? `Applied migration(s): ${applied.join(', ')}` : 'The database is up to date.');
  print(`Schema version ${ctx.core.db.schemaVersion()} at ${ctx.core.paths.database}`);
  return 0;
}

async function cmdChallenges(ctx: Context): Promise<number> {
  const [sub, id] = ctx.positionals;
  const { core } = ctx;
  if (sub === 'list' || sub === undefined) {
    const challenges = core.catalog.list({
      language: ctx.values.language as never,
      difficulty: ctx.values.difficulty as never,
      category: ctx.values.category as never,

    });
    if (ctx.json) {
      print(JSON.stringify(challenges.map(({ id: cid, title, language, difficulty, category, estimatedMinutes, summary, source }) => ({ id: cid, title, language, difficulty, category, estimatedMinutes, summary, source })), null, 2));
    } else {
      print(table(['ID', 'TITLE', 'LANGUAGE', 'DIFFICULTY', 'CATEGORY', 'MIN'], challenges.map((c) => [c.id, c.title, LANGUAGE_LABELS[c.language], c.difficulty, CATEGORY_LABELS[c.category], String(c.estimatedMinutes)])));
      for (const error of core.catalog.errors()) printError(color.yellow(`warning: ${error.message}`));
    }
    return 0;
  }
  if (sub === 'show') {
    if (!id) throw new OaPracticeError('INVALID_INPUT', 'Usage: oa-practice challenges show <challenge-id>');
    const c = core.catalog.get(id);
    print(color.bold(c.title));
    print(`${LANGUAGE_LABELS[c.language]} | ${c.difficulty} | ${CATEGORY_LABELS[c.category]} | about ${c.estimatedMinutes} minutes`);
    print();
    print(core.catalog.readDescription(id).trim());
    return 0;
  }
  if (sub === 'verify') {
    const targets = id ? [core.catalog.get(id)] : core.catalog.list().filter((c) => c.source === 'builtin');
    let failures = 0;
    const all = [];
    for (const challenge of targets) {
      const verification = await core.verifyChallenge(challenge.id);
      all.push(verification);
      if (!ctx.json) {
        printVerification(verification);
        print();
      }
      if (!verification.ok) failures++;
    }
    if (ctx.json) print(JSON.stringify(all, null, 2));
    else print(failures === 0 ? color.green(`All ${targets.length} challenge(s) verified.`) : color.red(`${failures} of ${targets.length} challenge(s) failed verification.`));
    return failures === 0 ? 0 : 1;
  }
  throw new OaPracticeError('INVALID_INPUT', `Unknown challenges command "${sub}".`);
}

const COMMANDS: Record<string, (ctx: Context) => Promise<number>> = {
  setup: cmdSetup,
  doctor: cmdDoctor,
  images: cmdImages,
  db: cmdDb,
  challenges: cmdChallenges,
  start: cmdStart,
  sessions: cmdSessions,
  test: cmdTest,
  submit: cmdSubmit,
  reset: cmdReset,
  results: cmdResults,
  diff: cmdDiff,
  import: cmdImport,
  github: cmdGithub,
  trust: cmdTrust,
  ai: cmdAi,
};

export async function main(argv: string[]): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean', short: 'v' },
        json: { type: 'boolean' },
        verbose: { type: 'boolean' },
        'data-dir': { type: 'string' },
        language: { type: 'string' },
        difficulty: { type: 'string' },
        category: { type: 'string' },
        session: { type: 'string' },
        timed: { type: 'boolean' },
        minutes: { type: 'string' },
        ai: { type: 'boolean' },
        'no-ai': { type: 'boolean' },
        yes: { type: 'boolean', short: 'y' },
        file: { type: 'string', multiple: true },
        ref: { type: 'string' },
        title: { type: 'string' },
        description: { type: 'string' },
        profile: { type: 'string' },
        tests: { type: 'string' },
        trust: { type: 'boolean' },
      },
    });
  } catch (error) {
    printError(`error: ${errorMessage(error)}`);
    printError('Run "oa-practice --help" for usage.');
    return 2;
  }

  const { values, positionals } = parsed;
  if (values.version) {
    print(VERSION);
    return 0;
  }
  const [command, ...rest] = positionals;
  if (values.help || !command) {
    print(HELP);
    return command || values.help ? 0 : 2;
  }
  const handler = COMMANDS[command];
  if (!handler) {
    printError(`error: unknown command "${command}".`);
    printError('Run "oa-practice --help" for usage.');
    return 2;
  }

  let core: OaPractice | undefined;
  try {
    const channels = new Set<LogChannel>(values.verbose ? ['main', 'execution', 'ai', 'debug'] : []);
    core = OaPractice.open({
      dataDir: values['data-dir'],
      assetsDir: findAssetsDir(__dirname),
      logger: prefixedConsoleLogger(channels),
    });
    if (core.settingsWarning) printError(color.yellow(`warning: ${core.settingsWarning}`));
    return await handler({ core, json: Boolean(values.json), positionals: rest, values });
  } catch (error) {
    printError(color.red(`error: ${errorMessage(error)}`));
    if (error instanceof OaPracticeError && error.hint) printError(error.hint);
    if (values.verbose && error instanceof Error && error.stack) printError(error.stack);
    return 1;
  } finally {
    core?.close();
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      printError(`fatal: ${errorMessage(error)}`);
      process.exitCode = 1;
    },
  );
}
