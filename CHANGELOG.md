# Changelog

All notable changes to AI OA Practice. Versions follow [Semantic Versioning](https://semver.org);
the VS Code extension, the CLI and the core library share one version number.

## Unreleased

### Renamed: RepoJudge is now AI OA Practice

The project is renamed to say what it is for: practising online assessments (OAs) and
coding interviews. The repository is now `mab4124/ai-oa-practice`.

- The VS Code extension is `oa-practice.ai-oa-practice`. Commands, views and settings use
  the `oaPractice.` prefix (for example **AI OA Practice: Run Tests**). Settings saved
  under the old `repojudge.` names need to be set again.
- The CLI command is `oa-practice`; the core library is `@ai-oa-practice/core`.
- The data folder is `~/.oa-practice` and the environment variables are `OA_PRACTICE_*`.
  An existing `~/.repojudge` folder and `REPOJUDGE_HOME` keep working, and workspaces
  created before the rename keep their starter state.
- The execution images are `oa-practice/runner-*`; build them once again with
  **AI OA Practice: Build Execution Images** or `oa-practice images build`.

### Fixed

- Tests failed with an infrastructure error on Linux when the workspace folder was not
  readable by other users (for example a folder made with `mkdtemp`). The sandbox's
  non-root user can now always read the mounted source. This was why CI's Docker job failed.

## 0.2.0 - 2026-12-01

The five-day plan in [ROADMAP.md](ROADMAP.md): easier setup, fewer setup surprises, four
new challenges and a more interactive extension.

### Setup

- **CI workflow** (`.github/workflows/ci.yml`): lint, typecheck, unit tests and build on
  Ubuntu with Node.js 22 for every push and pull request, plus a second job that builds the
  three execution images and runs `npm run test:docker` and `npm run verify:challenges`.
  The README shows the CI badge.
- **`oa-practice setup [--yes]`**: a guided first-time setup in the CLI. It runs the doctor
  and explains each problem in plain words, offers to build missing or outdated execution
  images, lists the installed Ollama models and offers to select one (it never downloads a
  model), and ends with the command that starts the CacheBox challenge. `--yes` accepts the
  defaults without prompting.
- **Doctor fix buttons** in VS Code: every failed or warning check offers its fixes
  (Download Docker, Retry, Build Images, Ollama Guide, Select Model) in the doctor
  notification, and **AI OA Practice: Fix Setup Problems** lists every problem in a quick pick.
- **Docker status in the status bar**: a warning item ("Docker not running · Retry", "not
  found" or "not responding") appears only while Docker is unavailable. Docker is checked
  at activation, before every test run (which now stops with a Retry notification instead
  of failing), on **AI OA Practice: Check Docker** and every 30 seconds while it is down.
- **Hash-based image tags**: each execution image is tagged with a hash of its Dockerfile
  and runner scripts instead of a manual version, so a stale image is never reused. The
  doctor reports "images out of date" and offers to rebuild them.

### Challenges

Four new challenges bring the total to ten:

| Challenge | Language | Difficulty | Category |
| --- | --- | --- | --- |
| **LogLens: Fix the Log Aggregator** | Python | Easy | Bug fixing |
| **ConfigMerge: Fix Layered Configuration** | Node.js | Easy | Bug fixing |
| **RingStats: Fix the Rolling Statistics Buffer** | C++20 | Easy | Bug fixing |
| **TinyRouter: Path Parameters, 405s and Middleware** | Node.js | Medium | Feature development |

- Challenge manifests accept an optional `skills` list (up to eight short tags), shown on
  the challenge details page; every built-in challenge has one.
- The new challenges were verified by running their tests directly (starter and starter
  plus solution with the evaluation tests) and by the structural checks of
  `oa-practice challenges verify`. Their Docker verification is still pending; see
  [docs/IMPLEMENTATION_STATUS.md](docs/IMPLEMENTATION_STATUS.md).

### VS Code extension

- **Challenge details page**: clicking a challenge opens a card with its language,
  difficulty, time, categories, skills, number of starter files and your best past score,
  with **Start Practice** and **Start Timed** buttons and the problem statement below.
- **Hint ladder** in the AI Tutor view: one button per hint level (1-4), marked used,
  available or locked, instead of a single Hint button.
- **Timer warnings**: timed assessments show a notification at 10 and at 5 minutes left,
  with Run Tests and Submit buttons; each warning appears once per session, also across
  reloads.
- **Get Started walkthrough**: six steps (doctor, images, first challenge, tests, AI model,
  submit) that complete as their commands run.

### Known issues

- The Docker job of the CI workflow fails on GitHub's Linux runners: the images build, but
  the sandbox tests cannot read the mounted workspace. The checks job passes.
- The Docker verification of the four new challenges and the extension tests have not run
  since they were added (see docs/IMPLEMENTATION_STATUS.md).

### Other

- All packages are now version 0.2.0 (`oa-practice --version`, the VSIX is
  `ai-oa-practice-0.2.0.vsix`).

## 0.1.0 - 2026-11-17

First version: the VS Code extension, the CLI and the core library with the challenge
engine, sandboxed Docker execution for C++, Python and Node.js, the read-only AI tutor on
a local Ollama model, deterministic scoring and reports, practice and timed modes,
repository import, and six built-in challenges (MiniGit, TaskFlow, CacheBox, EventHub,
RateGuard, JobQueue).
