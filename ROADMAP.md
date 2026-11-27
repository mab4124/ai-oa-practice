# Roadmap

RepoJudge improves one small step at a time. Each item below is sized to be finished,
tested and pushed in a single working session. Work top to bottom; reorder or add items
freely: this file is the plan.

Status: `[ ]` to do · `[x]` done · `[~]` blocked (see the note under the item)

## Setup and onboarding

- [x] **Get Started walkthrough** in VS Code that ticks off doctor, images, first
      challenge, tests, AI model and submit.
- [ ] **CI workflow** (`.github/workflows/ci.yml`): `npm ci`, lint, typecheck, unit tests
      and build on Ubuntu with Node 22. A second job builds the Docker images and runs
      `npm run test:docker` and `npm run verify:challenges`.
- [ ] **`repojudge setup` interactive wizard** in the CLI: runs the doctor, explains each
      problem, offers to build the images, lists installed Ollama models and offers to
      pick one. Must never download a model. Non-interactive with `--yes`.
- [ ] **Doctor fix buttons** in VS Code: every failed check offers an action (open the
      Docker download page, retry, build images, open the Ollama guide).
- [ ] **Docker status in the status bar**: a warning item with "Retry" when Docker is not
      running, so the first failing test run is not the first sign.
- [ ] **Hash-based image tags**: derive the image tag from a hash of the Dockerfile and
      runner scripts instead of the manual `IMAGE_VERSION`, so stale images rebuild
      automatically.

## Interactivity

- [ ] **Challenge details page**: a webview card for a challenge (language, difficulty,
      time, category, skills, file count) with Start Practice / Start Timed buttons,
      shown when a challenge is clicked, with the problem statement below.
- [ ] **Hint ladder** in the tutor view: four buttons for hint levels 1-4 showing which are
      used, available and locked, instead of typing a level.
- [ ] **Live test progress**: stream per-test results into the Test Explorer and the
      results view while a run is in progress, not only at the end.
- [ ] **Timer warnings**: notifications at 10 and 5 minutes left in timed assessments, and
      a pause/resume command for practice sessions.
- [ ] **Explain-this-failure CodeLens** on failed assertions in visible test files
      (opens the tutor with the failure; hidden when AI is off).
- [ ] **Progress dashboard**: a webview with score history per challenge, category
      breakdown over time, time spent and hint usage, from the local database.
- [ ] **Compare attempts**: open the diff between two submissions of the same challenge.

## More challenges

Each new challenge follows docs/CHALLENGE_AUTHORING.md: a real multi-file repository,
`problem.md`, visible tests, extra evaluation tests, a reference solution that passes
everything, and a starter that fails a meaningful part of the tests. Add the challenge
to the README table and docs/IMPLEMENTATION_STATUS.md.

- [ ] **LogLens** (Python, easy, Bug Fixing): a log-file parser and aggregator with
      off-by-one time windows, broken multi-line entries and wrong percentiles.
- [ ] **ConfigMerge** (Node.js, easy, Bug Fixing): layered configuration loading (defaults,
      file, environment variables) with a deep-merge that mutates inputs, wrong
      array handling and broken type coercion.
- [ ] **RingStats** (C++, easy, Bug Fixing): a fixed-capacity ring buffer with rolling
      statistics; wrap-around, empty-buffer and overflow bugs.
- [ ] **TinyRouter** (Node.js, medium, Feature Development): an HTTP router; add path
      parameters, wildcards, method mismatch (405) and middleware ordering.
- [ ] **Inventory** (Python, medium, Refactoring): a service with duplicated pricing and
      stock logic spread across modules; refactor behind an interface without
      changing behaviour, then add bulk orders.
- [ ] **JsonLite** (C++, hard, Feature Development): a small JSON parser with precise error
      positions, escapes, Unicode and nesting limits.
- [ ] **TextIndex** (Python, hard, Performance): an inverted index whose search is too
      slow and ranks wrongly; fix ranking ties and meet a time budget.
- [ ] **StreamPipe** (Node.js, hard, Concurrency): async stream pipeline with backpressure,
      cancellation and error propagation.

## Quality and reach

- [ ] **GitHub import test** in CI that clones a small public repository.
- [ ] **Better symbol extraction** for TypeScript classes, methods and exported arrows.
- [ ] **Per-model prompt presets**: shorter prompts and lower response limits for models
      under 3B parameters.
- [ ] **Accessibility pass** over the webviews (focus order, ARIA labels, contrast).

## Rules for a working session

These rules apply to anyone working through this list, including the scheduled daily run.

1. Start from an up-to-date `main`. Pick the first `[ ]` item, or two or three small
   ones if they fit in one session. Do not skip ahead without noting why.
2. Finish the item completely: code, tests and docs together. No placeholders, no TODO
   stubs, no claims that were not checked.
3. Run before every push: `npm ci` (first time), `npm run lint`, `npm run typecheck`,
   `npm run test:unit` and `npm run build`. If Docker is available, also run
   `npm run test:docker` and `npm run verify:challenges`. Without Docker, verify a new
   challenge by running its tests directly (pytest, `node --test`, or CMake and CTest)
   against both the starter and the solution, and say so in the commit message.
4. Commit each logical change on its own, with a clear message. The number of commits
   follows the work (often one to four); never make empty, cosmetic or padding commits.
5. Tick the item here and update docs/IMPLEMENTATION_STATUS.md in the same push.
6. If an item cannot be finished, do not push broken code. Revert it, mark the item
   `[~]` with a one-line reason, and push only that note. Then move to the next item if
   there is time.
7. Never add AI or co-author attribution lines to commits, and never commit secrets.
