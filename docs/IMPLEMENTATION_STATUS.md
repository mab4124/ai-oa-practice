# Implementation status

Status of the MVP against the acceptance criteria. "Verified" means checked by an
automated test or an end-to-end run on the development machine (Windows 11, Docker
Desktop 29.3, Node.js 22.16, VS Code stable via `@vscode/test-electron`).

Legend: ✅ verified · ⚠️ implemented, verified only partly (see note) · ❌ not done

## Phases

| Phase | Status |
| --- | --- |
| 1. Project foundation (npm workspaces, TypeScript, lint, tests, doctor) | ✅ |
| 2. VS Code interface (Activity Bar, views, commands, status bar, output channels) | ✅ |
| 3. Challenge engine and the built-in challenges | ✅ |
| 4. Execution engine (three images, runners, limits, cleanup, structured results) | ✅ |
| 5. AI tutor (Ollama, indexer, retrieval, hints, validation, metrics) | ✅ |
| 6. Evaluation (submission, deterministic scoring, reports, history) | ✅ |
| 7. Practice and timed modes | ✅ |
| 8. Repository import (local, GitHub, trust confirmation) | ⚠️ see Import below |
| 9. Release preparation (tests, images, VSIX, docs, clean install) | ✅ |

## Release 0.2.0 (2026-12-01)

Every package is at version 0.2.0; [CHANGELOG.md](../CHANGELOG.md) lists the changes. Checks
run for the release on Ubuntu with Node.js 22.23 (the cloud environment of the daily run):

| Check | Result |
| --- | --- |
| `npm run lint` | passed |
| `npm run typecheck` | passed |
| `npm run test:unit` | 99 tests in 10 files, all passed |
| `npm run build` | passed |
| `npm run test:docker` | 1 passed, 8 skipped: the Docker engine ran, but the execution images could not be built (their Alpine package downloads are blocked by the environment's network proxy) |
| `npm run verify:challenges` | not run in Docker for the same reason; the structural checks pass for the new challenges |
| `xvfb-run -a npm run test:extension` | not run: the VS Code download host is blocked in this environment |
| New challenges, tests run directly | RingStats 9 / 38 on the starter, 38 / 38 with the solution; TinyRouter 10 / 35 and 35 / 35 (details under Challenges) |

The Docker suites, the challenge verification in Docker and the extension tests last passed
on the development machine before the five-day plan. ⚠️ On GitHub, the CI job "Lint,
typecheck, unit tests, build" passes, but the job "Docker images, sandbox tests, challenge
verification" has failed on every run since the workflow was added: the images build, but
7 of 9 Docker integration tests fail because the containers do not see the mounted
workspace (for example CMake reports that `/workspace` has no `CMakeLists.txt`), most
likely because the staged directories on the Linux runner are not readable by the
container's non-root user. This is not fixed in 0.2.0.

## Acceptance criteria

### VS Code
- ✅ Activates as a real extension - extension test `activates and discovers every built-in challenge`.
- ✅ Activity Bar entry with five views - extension test.
- ✅ Challenge Explorer shows real challenges (filters by language, difficulty, category).
- ✅ Selecting a challenge creates a real local Git repository workspace (opened with `vscode.openFolder`).
- ✅ Native editing - workspaces are ordinary folders; AI OA Practice contains no editor.
- ✅ Sessions survive restarts - unit test `persists sessions across restarts`; the extension restores the session for an open workspace folder.
- ✅ Reset works without modifying the original challenge - unit and extension tests.
- ✅ Git diffs available - unit tests; native diff editor against the starter state.
- ✅ Status bar shows assessment information - extension tests (practice and countdown).
- ✅ Commands available in the Command Palette - extension test checks every contributed command.
- ⚠️ Doctor fix buttons: every failed or warning check offers fixes (Download Docker, Retry,
  Build Images, Ollama Guide, Select Model) in the doctor notification and in
  **AI OA Practice: Fix Setup Problems**, a quick pick of all problems. The mapping from checks to
  fixes is covered by 3 core unit tests (`packages/core/test/unit/doctor.test.ts`, including a
  real doctor run without Docker or Ollama). A new extension test checks the quick pick items
  for real and synthetic reports, but the extension suite could not be run in the cloud
  environment (the VS Code download host is blocked there).
- ⚠️ Docker status in the status bar: a warning item ("Docker not running · Retry", or "not
  found" / "not responding") appears only while Docker is unavailable. Docker is checked at
  activation, before every test run (the run stops with a Retry notification instead of
  failing), when the item is clicked (**AI OA Practice: Check Docker**) and every 30 s while it is
  down. The cause detection is covered by 2 core unit tests with a missing and a fake
  `docker` command; the new extension test could not be run here (VS Code download blocked).
- ⚠️ Challenge details page: clicking a challenge opens a webview card (language, difficulty,
  time, categories, skills from the new optional `skills` manifest field, starter file count,
  best past score and number of submitted attempts) with Start Practice and Start Timed
  buttons and the escaped problem statement below; CSP with nonces, no inline styles. The
  page model is covered by 5 core unit tests (`challenge-details.test.ts`); a new extension
  test opens the page for two challenges and closes it, but the extension suite could not be
  run in the cloud environment (VS Code download blocked).
- ⚠️ Timer warnings: a timed assessment shows a warning notification at 10 and at 5 minutes
  left, with Run Tests and Submit (which still asks for confirmation). Each warning is shown
  once per session, remembered across reloads; after a long absence only the most urgent one
  appears, and a threshold at or above the session's full length never fires. The decision is
  a pure core function (`timerWarning`, 2 unit tests in `sessions.test.ts` with a fake clock);
  the extension test only checks that a fresh 30-minute session has no warnings
  yet, and the extension suite could not be run here (VS Code download blocked).
- ✅ Get Started walkthrough (six steps that complete as their commands run) - extension test
  checks every step has content and links only to contributed commands, and opens it.

### AI
- ✅ Ollama integration works locally - verified end to end against the **real** Ollama 0.34.4
  server with `qwen2.5-coder:1.5b` (pulled by hand with the user's consent; AI OA Practice never
  downloads models) on a CacheBox session: `ai status`, `ai models`, `ai use`, `ai explain`,
  `ai hint` (levels 1 and 2, then level 4 refused until level 3), and a direct request for the
  complete fixed `cachebox/cache.py`. For that last request the model wrote the file; the policy
  rejected the draft, the regeneration still contained code, and the final answer had it redacted.
  Streaming, regeneration and edge cases are also covered by unit tests against a fake Ollama
  server. Timings on the development GPU: about 70 s for the first answer (model load), 7-19 s after that.
  The run surfaced two fixes, now in place: answers cut off at `maxResponseTokens` now say so
  (Ollama `done_reason: "length"`), and repository explanations are asked to stay an overview.
- ✅ Installed models can be discovered and selected (`ai models`, `ai use`, *Select AI Model*).
- ✅ AI receives actual repository files with line numbers - unit test asserts the prompt contains real source and paths.
- ✅ File and line references extracted and clickable.
- ✅ Progressive hints, one level at a time - unit test.
- ⚠️ Hint ladder in the tutor view: four buttons for levels 1-4 marked used (can be asked
  again), available (the next level) or locked (disabled), replacing the single Hint button;
  a locked level is also refused by the extension before reaching the core check. The ladder
  states come from the core (`hintLadder`, 2 unit tests in `tutor.test.ts`); the webview
  script was smoke-tested in headless Chromium. A new extension test checks the ladder of a
  fresh practice session, but the extension suite could not be run here (VS Code download
  blocked).
- ✅ Debugging assistance uses real visible test output.
- ✅ AI cannot modify files through AI OA Practice tools - unit test asserts only read-only tools exist.
- ✅ AI cannot access reference solutions through retrieval - unit tests (workspace contents, index, prompt).
- ✅ AI is optional; the application works without Ollama - extension and unit tests.

### Execution
- ✅ Docker integration, C++ / Python / Node.js challenges compile and run - `npm run verify:challenges`.
- ✅ Timeouts, memory limits, PID limits, network isolation, read-only source, non-root, cleanup, cancellation - Docker integration tests.
- ✅ Structured results.
- ✅ Hash-based image tags: each image is tagged with a 12-character SHA-256 of its build
  context (`docker/<language>/`: Dockerfile and runner scripts, paths, sizes and bytes), replacing
  the manual `IMAGE_VERSION`. An image built from older files no longer matches, so it is never
  reused; the doctor reports "images out of date" (with the old and the needed tag) and offers
  Build Images, test runs say the image is out of date, and `oa-practice setup` rebuilds it.
  Covered by 4 unit tests for the hash and tags, a doctor test with a fake `docker` (current, old
  and missing images) and a setup wizard test; also checked with the real CLI against Docker: an
  image tagged `:1` was reported out of date, and after tagging it with the new hash the doctor
  reported it ok and both Python challenges verified.

### Challenges

| Challenge | Visible | Evaluation | Starter passes | Solution |
| --- | --- | --- | --- | --- |
| RingStats (C++) ⚠️ | 19 | 19 | 9 / 38 | 38 / 38, no warnings |
| MiniGit (C++) | 17 | 20 | 11 / 37 | 37 / 37, no warnings |
| TaskFlow (C++) | 16 | 21 | 9 / 37 | 37 / 37, no warnings |
| LogLens (Python) ⚠️ | 20 | 24 | 20 / 44 | 44 / 44, lint clean |
| CacheBox (Python) | 16 | 27 | 19 / 43 | 43 / 43, lint clean |
| EventHub (Python) | 17 | 21 | 11 / 38 | 38 / 38, lint clean |
| ConfigMerge (Node.js) ⚠️ | 15 | 16 | 11 / 31 | 31 / 31 |
| RateGuard (Node.js) | 20 | 23 | 12 / 43 | 43 / 43 |
| TinyRouter (Node.js) ⚠️ | 16 | 19 | 10 / 35 | 35 / 35 |
| JobQueue (Node.js) | 17 | 19 | 10 / 36 | 36 / 36 |

The original six: real multi-file repositories, visible tests, additional evaluation tests,
reference solutions passing every test, and the time-limit probe stopped - all verified in
Docker by `npm run verify:challenges`.

⚠️ LogLens and ConfigMerge (added on Day 3 of the roadmap), RingStats and TinyRouter
(Day 5) have been checked without Docker only, by running their tests directly on a copy
of the starter and on the starter with the solution overlay plus the evaluation tests, and
by the structural checks of `oa-practice challenges verify`. The Docker verification (`npm
run verify:challenges`, including the time-limit probe) is still pending for them.

- LogLens: pytest 7.4 on Python 3.11 - starter 12 / 20 visible and 20 / 44 in total;
  solution 44 / 44, `ruff check --select E9,F` clean.
- ConfigMerge: `node --test` on Node.js 22.23 - starter 8 / 15 visible and 11 / 31 in
  total; solution 31 / 31.
- RingStats: CMake 3.28 and CTest with GCC 13 (`-Wall -Wextra`) - starter 9 / 19 visible
  and 9 / 38 in total; solution 38 / 38 with no compiler warnings.
- TinyRouter: `node --test` on Node.js 22.23 - starter 7 / 16 visible and 10 / 35 in
  total; solution 35 / 35.

### Assessment
- ✅ Practice mode, timed mode, explicit AI policy that cannot change mid-session.
- ✅ Submission end to end (CLI run on CacheBox: snapshot ref, staged evaluation, 43/43 tests, integrity check flagged an edited protected test file).
- ✅ Deterministic scoring - unit tests.
- ✅ Assessment report (CLI and webview).

### Distribution
- ✅ README and docs complete for the implemented features.
- ✅ `npm run setup`.
- ✅ `oa-practice setup [--yes]` wizard: explains each failed doctor check in plain words,
  offers to build only the missing images, lists installed Ollama models and offers to
  select one (never downloads), ends with the CacheBox start command - 12 unit tests with
  scripted answers (`apps/cli/test/setup.test.ts`), plus a real `setup --yes` run without
  Docker or Ollama (exit code 2, both explained).
- ✅ VSIX builds (`npm run package`).
- ✅ VSIX installs into a clean VS Code profile and passes the extension tests from the installed copy (`npm run verify:vsix`).
- ✅ No API key, no cloud service.
- ⚠️ CI workflow (`.github/workflows/ci.yml`): on every push and pull request, Ubuntu with
  Node 22 runs `npm ci`, lint, typecheck, unit tests and build; a second job builds the three
  images and runs `npm run test:docker` (with `OA_PRACTICE_REQUIRE_DOCKER=1`, so missing images
  fail instead of skipping) and `npm run verify:challenges`. The first job's steps pass
  locally; the workflow itself has not yet been observed running on GitHub Actions.

## Automated test totals (last run)

| Suite | Result |
| --- | --- |
| ESLint | clean |
| Typecheck (core, CLI, extension) | clean |
| Vitest unit | 80 passed |
| Vitest Docker integration | 9 passed |
| Extension integration (dev build) | 10 passed |
| Extension integration (installed VSIX) | 10 passed |
| Challenge verification | 6 / 6 verified |

## Known limitations

- **Tutor quality depends on the model.** With the 1.5B model the policy held, but its hints
  were generic and repetitive, it ignored the overview instruction on a long question, and
  its explanations contained small inaccuracies. A 7B+ coder model is recommended
  (docs/OLLAMA_SETUP.md). Only one small model has been tried end to end.
- **Import**: local import, URL/ref validation and trust gating are unit-tested; an actual
  GitHub clone was not run as part of the automated suite (it needs network access).
  Imported repositories get no evaluation tests, and dependencies are not installed.
- **Test Explorer granularity**: test files are discovered statically; individual cases
  appear after the first run, and running one case runs its whole file.
- **Retrieval is lexical** (no Tree-sitter or embeddings yet).
- **Docker is not a perfect isolation boundary**; evaluation assets and tutor
  restrictions cannot be secret from or binding on the machine owner (documented in
  SECURITY.md).
- Screenshots in the README are still to be added.

## Remaining work (future)

- Prompt tuning per model size, and tutor runs with larger models.
- A GitHub clone test in CI with network access.
- Tree-sitter-based symbols and optional local embeddings.
- Screenshots and a demo GIF.
- The future extensions listed in the project brief (more languages, challenge registry,
  instructor mode, ...).
