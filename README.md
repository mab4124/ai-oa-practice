# AI OA Practice

[![CI](https://github.com/mab4124/ai-oa-practice/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/mab4124/ai-oa-practice/actions/workflows/ci.yml)

**AI-assisted practice for online assessments (OAs) and coding interviews, inside VS Code and entirely on your own machine.**

Preparing for an OA or a technical interview round? AI OA Practice is an open-source,
local-first practice environment for the kind of technical
assessment where you are handed an unfamiliar multi-file repository and asked to
understand it, find the bugs, add a feature and make the tests pass. You work in your
normal VS Code - native editor, terminal, debugger, IntelliSense, Git - while AI OA Practice
provides real challenge repositories, runs tests in an isolated Docker sandbox, scores
your submission deterministically, and offers a guided AI tutor that runs on a local
Ollama model and helps you think rather than handing you the answer.

No account, no cloud service, no API key, no telemetry.

---

## Contents

- [Why AI OA Practice exists](#why-oa-practice-exists)
- [How it works](#how-it-works)
- [Screenshots](#screenshots)
- [Features](#features)
- [Supported languages](#supported-languages)
- [The AI tutor and its restrictions](#the-ai-tutor-and-its-restrictions)
- [Architecture](#architecture)
- [System requirements](#system-requirements)
- [Installation](#installation)
- [Starting a challenge](#starting-a-challenge)
- [Using the AI tutor](#using-the-ai-tutor)
- [Importing your own repositories](#importing-your-own-repositories)
- [Creating custom challenges](#creating-custom-challenges)
- [How evaluation works](#how-evaluation-works)
- [Command-line interface](#command-line-interface)
- [Security limitations](#security-limitations)
- [Troubleshooting](#troubleshooting)
- [Contributing](#contributing)
- [License](#license)

## Why AI OA Practice exists

Most coding practice platforms test whether you can solve an isolated algorithm problem
in a browser editor. Many internship and graduate hiring processes now look different:
you get a repository, a ticket and a test suite. What matters is whether you can

- find your way around an unfamiliar code base,
- trace how data and control flow through several modules,
- tell which existing behaviour is wrong and why,
- implement a change across files without breaking anything else, and
- prove it with tests.

AI OA Practice exists to practise exactly that, with the tools you would actually use.

## How it works

1. Open the AI OA Practice view in the Activity Bar and pick a challenge.
2. AI OA Practice copies the challenge's starter repository into an isolated workspace, records
   its starting state in Git and opens it in VS Code. The original challenge is never
   modified, and hidden evaluation tests and the reference solution are not copied.
3. You read `PROBLEM.md`, explore the code and make your changes with normal VS Code.
4. **Run Tests** builds and runs the visible tests inside a restricted Docker container
   and shows the results in the native Test Explorer, the status bar and the session view.
5. In practice mode you can ask the tutor to explain the repository, a selection or an
   error, or request progressive hints.
6. **Submit** stops the timer, snapshots your work, runs the visible *and* additional
   evaluation tests on a copy of your workspace, and produces a scored report.

## Screenshots

_Screenshots will be added before the first public release._ The interface consists of the
AI OA Practice Activity Bar container (Challenges, Current Session, AI Tutor, Assessment
Results, Practice History), the status bar item
`AI OA Practice | CacheBox | 24:15 remaining | 7/16`, the native Test Explorer, and an
assessment report tab.

## Features

**VS Code integration**
- Activity Bar container with five views: Challenges (filter by language, difficulty,
  category), Current Session, AI Tutor, Assessment Results and Practice History.
- A challenge details page when a challenge is clicked: language, difficulty, time,
  categories, skills, number of files and your best past score, with **Start Practice** and
  **Start Timed** buttons and the problem statement below.
- Context actions on challenges: Show Challenge Details, Open Challenge, Start Practice,
  Start Timed Assessment, View Requirements, Reset Workspace.
- Status bar with the challenge, the countdown or elapsed time and the last test result.
- A Docker warning in the status bar while Docker is not running ("Docker not running ·
  Retry"), checked at start-up, before every test run and every 30 seconds until it works.
- Native Test Explorer: test files are discovered from the challenge; individual cases
  appear after the first run (they are only known once the runner has executed).
  Failures link to the test's line.
- Native diffs of every changed file against the starter state.
- Output channels: AI OA Practice, AI OA Practice Tutor, AI OA Practice Execution, AI OA Practice Debug.
- Sessions survive restarts: reopening a workspace restores its session and timer.

**Setup**
- A **Get Started with AI OA Practice** walkthrough in VS Code (doctor, images, first challenge,
  tests, AI model, submit).
- `oa-practice setup [--yes]`: a guided first-time setup in the CLI that explains every
  problem in plain words, builds missing images and helps pick an installed Ollama model.
- Doctor fix buttons: every failed check offers its fix (Download Docker, Retry, Build
  Images, Ollama Guide, Select Model); **AI OA Practice: Fix Setup Problems** lists them all.
- Execution images are tagged with a hash of their Dockerfile and runner scripts, so an
  out-of-date image is detected and rebuilt instead of silently reused.

**AI tutor (optional, local)**
- Explains the repository, a selection or a failing test using a local Ollama model; it is
  read-only and never writes solutions. AI OA Practice never downloads models.
- A **hint ladder** with one button per hint level (1-4), marked used, available or locked.

**Practice and assessment modes**
- **Practice**: no countdown, AI tutor available, unlimited test runs, reset any time.
- **Timed assessment**: configurable time limit (the challenge's estimate by default),
  countdown computed from stored wall-clock timestamps, a warning notification at 10 and
  at 5 minutes left (with Run Tests and Submit buttons, shown once each, even across
  reloads), automatic submission when time runs out (configurable). AI is **off** by default; you can explicitly choose
  "AI-assisted practice" when starting. The policy cannot be changed during a session.

**Execution**
- C++20 (GCC, CMake, CTest), Python 3.12 (pytest), Node.js 22 (node:test).
- Every run uses a fresh container: no network, non-root user, all capabilities dropped,
  `no-new-privileges`, read-only root filesystem, read-only source mount, size-limited
  `/tmp`, CPU, memory and PID limits, per-test and per-suite timeouts, automatic removal.
- Structured results: overall status, compilation status, per-test results, durations,
  exit codes and sanitised diagnostics.

**Ten original challenges** across the three languages, each a real multi-file repository with
visible tests, additional evaluation tests and a reference solution (see below).

**Evaluation** - deterministic scoring from tests and objective checks only.

**Repository import** - practise on any local Git repository or public GitHub repository.

**CLI** - every core feature is also available as `oa-practice ...` commands.

See [CHANGELOG.md](CHANGELOG.md) for what changed in each version.

## Supported languages

| Language | Image | Build / test | Quality checks |
| --- | --- | --- | --- |
| C++20 | `oa-practice/runner-cpp` (Alpine, GCC, CMake, zlib) | CMake + CTest, per-case results via a tiny bundled harness | compiles; no `-Wall -Wextra` warnings |
| Python 3.11+ (3.12 in the image) | `oa-practice/runner-python` | pytest 8 with pytest-timeout | every file parses; `ruff` E9/F findings |
| Node.js 22+ | `oa-practice/runner-nodejs` | `node --test` | every file parses |

### Built-in challenges

| Challenge | Language | Difficulty | Category | What you do |
| --- | --- | --- | --- | --- |
| **RingStats: Fix the Rolling Statistics Buffer** | C++20 | Easy | Bug fixing | Fix a ring buffer's wrap-around, overflow and empty-buffer handling, evicted samples in rolling statistics and an unstable variance |
| **MiniGit: Broken Object Storage** | C++20 | Medium | Bug fixing | Repair a Git-compatible blob store: object format, SHA-1 ids, zlib storage, paths, corruption handling |
| **TaskFlow: Concurrent Job Scheduler** | C++20 | Hard | Concurrency | Turn a serialised scheduler into a real concurrent one with a bounded stable priority queue, exceptions and graceful shutdown |
| **LogLens: Fix the Log Aggregator** | Python | Easy | Bug fixing | Fix off-by-one time windows and ranges, broken multi-line stack traces and wrong nearest-rank percentiles |
| **CacheBox: Fix Cache Invalidation** | Python | Medium | Bug fixing | Fix TTL expiry, LRU eviction, capacity, statistics and thread-safety defects |
| **EventHub: Reliable Event Processing** | Python | Hard | Feature development | Extend an at-most-once broker to at-least-once delivery with acks, retries, backoff, DLQ and idempotency |
| **ConfigMerge: Fix Layered Configuration** | Node.js | Easy | Bug fixing | Fix a deep merge that mutates its inputs and merges arrays by index, prototype pollution and environment-variable type coercion |
| **RateGuard: Rate Limiting Middleware** | Node.js | Medium | Bug fixing | Fix token bucket and sliding window accounting, client isolation, headers and validation |
| **TinyRouter: Path Parameters, 405s and Middleware** | Node.js | Medium | Feature development | Add path parameters, wildcards, route specificity, 405 responses with an Allow header and onion-style middleware ordering |
| **JobQueue: Reliable Background Jobs** | Node.js | Hard | Feature development | Add delayed jobs, exponential backoff retries, cancellation, graceful shutdown and lifecycle events |

Every challenge is verified end to end in Docker by `npm run verify:challenges`: the
starter must build and fail, the starter plus the reference solution must pass every
visible and evaluation test with clean quality checks, and a never-ending test must be
stopped by the time limits.

## The AI tutor and its restrictions

The tutor is a **guided tutor, not a coding agent**. It can:

- explain how the repository works (entry points, modules, data and control flow),
- explain selected code or the function at the cursor,
- find where something is implemented,
- explain compiler errors, stack traces and failing visible tests,
- review your changes,
- give **progressive hints** in four levels, each of which you must request explicitly:
  1. *Conceptual* - the idea to think about,
  2. *Navigation* - which files and functions matter,
  3. *Debugging* - where the defect probably is and how to confirm it,
  4. *Implementation guidance* - the intended approach in prose and short pseudocode.

Answers cite files and line numbers. Repository content is presented to the model as
untrusted data, and the model is told to separate confirmed facts from hypotheses.

**How the restrictions are enforced.** AI OA Practice does not rely on a system prompt alone:

- **No write capability exists.** The orchestrator gathers context through seven
  read-only operations (`list_files`, `read_file`, `search_text`, `find_symbols`,
  `get_repository_tree`, `get_visible_test_results`, `get_candidate_diff`). There is no
  code path that writes files, applies patches, runs commands or submits on your behalf,
  and a unit test asserts that none is added. The model itself is never given tools.
- **Hidden assets are out of reach.** Evaluation tests and reference solutions are never
  copied into the workspace, retrieval cannot leave the workspace, and evaluation results
  are stripped to counts before anything reaches the tutor or the UI.
- **Secrets are excluded.** `.env` files, keys, credential files, dependencies, build
  output and binaries are never indexed or sent; you can add more paths.
- **Every answer is validated.** Long code blocks, too much code overall, unified diffs,
  rewrites of functions that exist in the repository, multi-file implementations and
  references to evaluation or solution files are rejected. The model is asked once to
  answer again as a tutor; if it still breaks the rules, the offending code is removed.
  Short quotations and small illustrative snippets are allowed. Code is held back while
  an answer streams, so nothing is displayed before it has been checked.
- **Local only.** By default AI OA Practice only talks to a loopback Ollama endpoint.

**Honest limitation:** these are product-level safeguards, not a tamper-proof security
boundary. You own the machine - you can query Ollama directly, edit the extension, or read
the evaluation files on disk. AI OA Practice is a practice tool; the restrictions exist so that
its normal workflows support learning instead of short-circuiting it.

Tutor usage is recorded locally per session (interactions by type, hints and highest
hint level, model, inference time) and shown in the report. These numbers describe how
much help you used; they are not a measure of ability.

## Architecture

A modular monolith in TypeScript with npm workspaces. There is no server: the extension
and the CLI both call the same local core directly.

```
apps/vscode-extension   VS Code extension (views, commands, Test Explorer, webviews)
apps/cli                oa-practice command-line interface
packages/core           the local core
  ├─ challenges/        manifest schema (Zod + YAML), catalog, import, verification
  ├─ workspace/         isolated workspaces, Git starter state, diffs, reset
  ├─ sessions/          sessions and wall-clock timers
  ├─ execution/         Docker manager, language adapters, JUnit parsing, runner
  ├─ evaluation/        staging, deterministic scoring, reports, submission
  ├─ indexer/           file index, symbols, imports, retrieval
  ├─ ai/                Ollama client, read-only tools, prompts, policy, tutor
  └─ persistence/       SQLite (WebAssembly build) with migrations
challenges/             the ten built-in challenge bundles
docker/                 execution images and runner scripts
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for details.

## System requirements

- **VS Code** 1.96 or newer
- **Node.js** 22 and npm (to build from source)
- **Git** on `PATH`
- **Docker Desktop** (Windows, macOS) or **Docker Engine** (Linux), running
- **Ollama** with at least one model - only for the AI tutor

No compilers, Python or test frameworks are needed on the host: they live in the images.

## Installation

### From source (developers)

```bash
git clone https://github.com/mab4124/ai-oa-practice.git
cd oa-practice
npm install
npm run setup        # bundle, create the database, build the Docker images, run the doctor
```

If something is missing, the guided wizard explains each problem in plain words and fixes
what it can:

```bash
node apps/cli/dist/oa-practice.cjs setup         # asks before each step
node apps/cli/dist/oa-practice.cjs setup --yes   # accept the defaults without asking
```

It runs the doctor and explains every failed check, offers to build the missing execution
images, lists the Ollama models you have installed and offers to select one (it never
downloads a model), and ends with the command that starts the CacheBox challenge. It
exits with 0 when tests can run, 2 when only the core features work (for example Docker
is not running) and 1 when even those do not.

Then open the folder in VS Code and press **F5** (*Run AI OA Practice Extension*). An Extension
Development Host window starts with AI OA Practice installed. The second launch configuration
uses an isolated data directory (`.oa-practice-dev/`).

Building the images downloads base images once (about 1 GB); afterwards test runs work
offline. Without Docker, use `npm run setup -- --skip-images` and build them later with
`npm run docker:build`.

Each image is tagged with a hash of its Dockerfile and runner scripts
(`oa-practice/runner-python:<12-character hash>`). When those files change, for example after an
update, the doctor reports the image as out of date and offers to rebuild it; an old image
is never reused.

### As a VSIX

```bash
npm run package                          # creates ai-oa-practice-0.2.0.vsix
code --install-extension ./ai-oa-practice-0.2.0.vsix
```

Then build the execution images once with **AI OA Practice: Build Execution Images**.

The easiest way through first-time setup is the **Get Started with AI OA Practice** walkthrough.
VS Code offers it after installation, or you can open it any time with **AI OA Practice: Get
Started**. It ticks off each step as you do it: checking dependencies, building the images,
starting CacheBox, running the tests, (optionally) choosing a local AI model and
submitting.

### Ollama

See [docs/OLLAMA_SETUP.md](docs/OLLAMA_SETUP.md). In short: install Ollama,
`ollama pull <model>`, then **AI OA Practice: Select AI Model**. AI OA Practice never downloads a
model by itself.

### Docker

Install Docker Desktop or Docker Engine and make sure `docker version` works in a terminal.
**AI OA Practice: Check Dependencies (Doctor)** (or `oa-practice doctor`) tells you exactly what is
missing and which features are affected. In VS Code, every failed or warning check comes
with a fix button in the notification (Download Docker, Retry, Build Images, Ollama Guide,
Select Model), and **AI OA Practice: Fix Setup Problems** lists every problem with its fixes in
a quick pick.

### Data directory

AI OA Practice stores its database, workspaces and imported challenges in `~/.oa-practice`
(`%USERPROFILE%\.oa-practice` on Windows). Change it with the `oaPractice.dataDirectory`
setting, the `OA_PRACTICE_HOME` environment variable or `--data-dir` on the CLI.

## Starting a challenge

1. Click the AI OA Practice icon in the Activity Bar.
2. Hover a challenge and click **Start Practice** (▷) or **Start Timed Assessment** (⌚),
   or right-click for more actions. Clicking a challenge opens its details page with the
   problem statement and Start Practice / Start Timed buttons.
3. Choose whether to open the workspace in this window or a new one.
4. Work as usual. Use **Run Tests** (Session view toolbar, Command Palette or the Test
   Explorer), and **Show My Changes** to diff against the starter.
5. **Submit Attempt** when you are done. The report opens in an editor tab and stays
   available in Practice History.

**Reset Workspace** restores the starter state after a confirmation; your commits are kept
under `refs/oa-practice/backup/`. You can commit as often as you like - AI OA Practice never
pushes anywhere (workspaces have no remote).

## Using the AI tutor

- The **AI Tutor** view has buttons for *Explain repo*, *Debug failures* and
  *Review changes*, a free-form question box, and a **hint ladder**: one button per hint
  level showing which levels are used (✓, can be asked again), available (the next one)
  and locked (🔒, until the level below has been used). File references in answers are links.
- In the editor, right-click → **AI OA Practice Tutor Tutor** → *Explain Selected Code*,
  *Explain Current Function*, *Explain This Error*, *Review Current File* or
  *Ask for a Hint*.
- In the Test Explorer, right-click a failed test → **Explain This Test Failure**.
- **Find Relevant Files** answers "where is X implemented?" questions.

The tutor needs a session with AI enabled, a running Ollama and a selected model. When
any of these is missing, the view says so and everything else keeps working.

## Importing your own repositories

- **From a folder**: open a Git repository and run **AI OA Practice: Start Challenge From
  Current Workspace**. Give the task a title and description, choose the test profile
  (`cpp-cmake-ctest`, `python-pytest` or `node-test`, auto-detected where possible) and
  the tests directory. AI OA Practice copies the tracked files (no `.git`, `node_modules` or
  ignored files) into its data directory; your original repository is not modified.
- **From GitHub**: **AI OA Practice: Import Repository From GitHub** clones
  `https://github.com/<owner>/<repo>` with your system Git, at an optional branch, tag or
  commit. Private repositories work through your existing Git Credential Manager or GitHub
  CLI login; AI OA Practice never asks for or stores credentials.

Imported repositories run *their own* build scripts and tests, so AI OA Practice asks you to
confirm that you trust a repository before its first run. Dependencies are **not**
installed: only what the repository contains and the execution image provides is
available (for example, Node.js projects with npm dependencies need them vendored). The
built-in challenges never need GitHub or network access.

## Creating custom challenges

A challenge is a folder with a `challenge.yaml` manifest, a `problem.md`, a `starter/`
repository (with its visible tests), an `evaluation/` folder with additional tests and a
`solution/` overlay. Put it under `challenges/<language>/<name>/` (built-in) or the data
directory's `challenges/` folder, then run `oa-practice challenges verify <id>`.

Manifests are validated strictly: unknown keys are rejected, every path must stay inside
the challenge folder, runner profiles come from a fixed allowlist, and a manifest can
never specify a command. See [docs/CHALLENGE_AUTHORING.md](docs/CHALLENGE_AUTHORING.md).

## How evaluation works

On submission AI OA Practice copies your workspace, restores protected files (the visible tests
and build configuration) from the original challenge, adds the evaluation tests, and runs
everything in the sandbox. Scoring is deterministic - no language model is involved:

| Category | Default weight | Source |
| --- | --- | --- |
| Functional correctness | 70% | visible tests |
| Edge cases and regression | 15% | additional evaluation tests |
| Code quality | 15% | objective checks: compilation, syntax, lint, warnings, protected files unchanged |

Checks that did not run are excluded and the remaining weights are re-normalised; if the
code does not compile, the test categories score zero. Challenges can change the weights.
The report shows the score, per-category results, compilation status, execution time,
changed files, AI usage and actionable feedback. It never shows evaluation test names or
output - only how many passed.

Evaluation tests are separated from the workspace to prevent accidental exposure through
normal workflows. In a local open-source tool they cannot be secret from the machine
owner.

## Command-line interface

```bash
node apps/cli/dist/oa-practice.cjs <command>      # or "npm link" inside apps/cli
```

| Command | Purpose |
| --- | --- |
| `setup [--yes]` | Guided first-time setup: explain problems, build images, pick a model |
| `doctor` | Check Git, Docker, images, Ollama and the data directory |
| `images build [cpp\|python\|nodejs]` | Build execution images |
| `db migrate` | Create or upgrade the database |
| `challenges list [--language] [--difficulty] [--category]` | List challenges |
| `challenges show <id>` | Show a problem statement |
| `challenges verify [id]` | Verify challenge bundles end to end |
| `start <id> [--timed [--minutes N]] [--ai\|--no-ai]` | Start a session |
| `sessions list` | List sessions |
| `test [--file <test file>]` | Run visible tests of the current session |
| `diff` | Show your changes |
| `reset [--yes]` | Restore the starter state |
| `submit [--yes]` | Evaluate and close the session |
| `results [session-id]` | Show the report |
| `import [dir] --title --description [--profile] [--tests]` | Import a local repository |
| `github import <url> [--ref] --title --description [--profile] [--tests]` | Import from GitHub |
| `trust <challenge-id>` | Allow an imported challenge's tests to run |
| `ai status` / `ai models` / `ai use <model>` | Ollama diagnostics and model choice |
| `ai explain` / `ai ask "<q>"` / `ai hint [level]` / `ai review` | Tutor from the terminal |

Session commands use `--session <id>`, else the session whose workspace contains the
current directory, else the most recent active session. Most commands accept `--json`.

## Security limitations

AI OA Practice is a locally controlled **educational** environment, not a hardened multi-tenant
execution service. In particular:

- Docker containers share the host kernel. The restrictions above make accidents and
  casual abuse very unlikely, but they are not a perfect boundary against a determined
  attacker. Only run imported repositories you trust.
- Evaluation tests and reference solutions are on your disk and readable by you.
- The tutor's restrictions can be bypassed by anyone who controls the machine.

See [SECURITY.md](SECURITY.md) and [docs/EXECUTION_SECURITY.md](docs/EXECUTION_SECURITY.md).

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| "Docker is installed but the Docker engine is not running" | Start Docker Desktop / `sudo systemctl start docker` |
| "The execution image ... has not been built yet" | **AI OA Practice: Build Execution Images** or `npm run docker:build` |
| Tests time out | Look for infinite loops or deadlocks; per-test limits are shown in the output |
| "Could not reach Ollama" | Start `ollama serve`; check `oaPractice.ai.endpoint` |
| Tutor says AI is disabled | The session is an unaided assessment, or `oaPractice.ai.enabled` is off |
| "The AI OA Practice database is locked" | Close other AI OA Practice windows or CLI commands; stale locks clear themselves |
| Session not restored after reopening | Open the workspace folder itself (under `~/.oa-practice/workspaces/`) |

Run **AI OA Practice: Check Dependencies (Doctor)** first: it lists every problem with a fix.

## Contributing

Contributions are welcome - new challenges especially. See
[CONTRIBUTING.md](CONTRIBUTING.md) and [docs/EXTENSION_DEVELOPMENT.md](docs/EXTENSION_DEVELOPMENT.md).
What comes next is in [ROADMAP.md](ROADMAP.md): small steps, each finished and tested
before the next one starts.

## License

[MIT](LICENSE)
