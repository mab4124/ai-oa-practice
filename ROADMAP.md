# Roadmap

AI OA Practice improves in small, finished steps. The next five days have a fixed plan, one
section per day (Day 1 is 2026-11-27, Day 5 is 2026-12-01). Each item must be finished,
tested and pushed before it is ticked. Everything after Day 5 is in **Later**.

Status: `[ ]` to do · `[x]` done · `[~]` blocked (see the note under the item)

Already done: the **Get Started walkthrough** in VS Code (doctor, images, first
challenge, tests, AI model, submit).

## Day 1 - Easy setup

- [x] **CI workflow** (`.github/workflows/ci.yml`): on push and pull request, Ubuntu with
      Node 22: `npm ci`, lint, typecheck, unit tests, build. A second job builds the three
      Docker images and runs `npm run test:docker` and `npm run verify:challenges`. Add a
      CI badge to the README.
- [x] **`oa-practice setup` wizard** in the CLI: runs the doctor and explains each problem
      in plain words, offers to build the execution images, lists installed Ollama models
      and offers to pick one (never downloads a model), and ends with the command to
      start CacheBox. `--yes` accepts the defaults without prompting. Unit tests with
      scripted answers. Document it in the README's installation section.

## Day 2 - Fewer setup surprises

- [x] **Doctor fix buttons** in VS Code: every failed or warning check offers an action
      (open the Docker download page, retry, build images, open the Ollama guide, select
      a model) in the notification and in a quick pick of all problems.
- [x] **Docker status in the status bar**: a warning item with "Retry" when Docker is not
      running, checked at activation and before a test run, so a failing run is not the
      first sign.
- [x] **Hash-based image tags**: derive each image tag from a hash of its Dockerfile and
      runner scripts instead of the manual `IMAGE_VERSION`, so stale images are detected
      and rebuilt. The doctor reports "images out of date".

## Day 3 - Two easy challenges

Each new challenge follows docs/CHALLENGE_AUTHORING.md: a real multi-file repository,
`problem.md`, a README spec in the starter, visible tests, extra evaluation tests, a
reference solution that passes everything, and a starter that fails a meaningful part
of the tests. Add it to the README challenge table and docs/IMPLEMENTATION_STATUS.md.

- [x] **LogLens** (Python, easy, Bug Fixing, ~30 min): a log-file parser and aggregator
      with off-by-one time windows, broken multi-line entries and wrong percentiles.
- [x] **ConfigMerge** (Node.js, easy, Bug Fixing, ~30 min): layered configuration loading
      (defaults, file, environment variables) with a deep merge that mutates its inputs,
      wrong array handling and broken type coercion.

## Day 4 - A more interactive extension

- [x] **Challenge details page**: a webview card shown when a challenge is clicked
      (language, difficulty, time, category, skills, file count, past best score) with
      Start Practice and Start Timed buttons, and the problem statement below. CSP with
      nonces, no inline styles.
- [x] **Hint ladder** in the tutor view: four buttons for hint levels 1-4 showing which are
      used, available and locked, instead of typing a level.
- [x] **Timer warnings**: notifications at 10 and 5 minutes left in timed assessments.

## Day 5 - More challenges and release

- [x] **RingStats** (C++, easy, Bug Fixing, ~35 min): a fixed-capacity ring buffer with
      rolling statistics; wrap-around, empty-buffer and overflow bugs.
- [x] **TinyRouter** (Node.js, medium, Feature Development, ~50 min): an HTTP router; add
      path parameters, wildcards, 405 for a method mismatch, and middleware ordering.
- [x] **Release 0.2.0**: bump the version in every package, add `CHANGELOG.md` covering
      the five days, refresh README feature and challenge lists, and update
      docs/IMPLEMENTATION_STATUS.md with the test totals actually run.

## Later

- [ ] Fix the CI Docker job: on GitHub's Linux runners the sandbox containers cannot read
      the mounted workspace (7 of 9 Docker integration tests fail since Day 1).
- [ ] Live per-test progress in the Test Explorer and results view during a run.
- [ ] Explain-this-failure CodeLens on failed assertions (hidden when AI is off).
- [ ] Progress dashboard webview (score history, categories, time spent, hint usage).
- [ ] Compare two submissions of the same challenge.
- [ ] Pause and resume for practice sessions.
- [ ] More challenges: Inventory (Python, medium, Refactoring), JsonLite (C++, hard),
      TextIndex (Python, hard, Performance), StreamPipe (Node.js, hard, Concurrency).
- [ ] GitHub import test in CI against a small public repository.
- [ ] Better symbol extraction for TypeScript classes, methods and exported arrows.
- [ ] Per-model prompt presets for models under 3B parameters.
- [ ] Accessibility pass over the webviews.

## Rules for a working session

These rules apply to anyone working through this list, including the scheduled daily run.

1. Start from an up-to-date `main`. Work on the earliest day that still has `[ ]` items,
   in order. Never start a day whose date has not arrived yet.
2. Finish each item completely: code, tests and docs together. No placeholders, no TODO
   stubs, no claims that were not checked.
3. Run before every push: `npm ci` (first time), `npm run lint`, `npm run typecheck`,
   `npm run test:unit` and `npm run build`. If Docker is available, also run
   `npm run test:docker` and `npm run verify:challenges`. Without Docker, verify a new
   challenge by running its tests directly (pytest, `node --test`, or CMake and CTest)
   against both the starter and the solution, and say so in the commit message.
4. Commit each logical change on its own, with a clear message. The number of commits
   follows the work (often one to four); never make empty, cosmetic or padding commits.
5. Tick the item here and update docs/IMPLEMENTATION_STATUS.md in the same push.
6. If an item cannot be finished, do not push broken code. Revert it, mark it `[~]` with
   a one-line reason, and push only that note. Then continue with the next item.
7. Never add AI or co-author attribution lines to commits, and never commit secrets.
