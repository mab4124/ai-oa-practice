# Extension development

## Setup

```bash
npm install
npm run setup            # bundle, migrate the database, build images, doctor
```

Open the repository in VS Code and press **F5**:

- **Run AI OA Practice Extension** uses your normal data directory (`~/.oa-practice`).
- **Run AI OA Practice Extension (isolated data dir)** uses `.oa-practice-dev/` in the repository.

Both run the `oa-practice: bundle` task first. For live rebuilding run the
`oa-practice: watch` task (or `npm run watch`) and reload the Extension Development Host
window (**Developer: Reload Window**).

In development the extension reads challenges and Dockerfiles from the repository root;
the packaged VSIX reads them from its `bundled/` folder.

## Scripts

| Script | What it does |
| --- | --- |
| `npm run build` | typecheck all projects, then bundle the CLI and the extension |
| `npm run watch` | rebuild bundles on change |
| `npm run lint` | ESLint over TypeScript and plain JS |
| `npm test` | Vitest: unit tests and Docker integration tests (skipped without Docker) |
| `npm run test:unit` / `npm run test:docker` | one Vitest project |
| `npm run test:extension` | build, then run the extension tests in a downloaded VS Code |
| `npm run verify:challenges` | verify all built-in challenges end to end in Docker |
| `npm run docker:build` | build the three execution images |
| `npm run db:migrate` | create or upgrade the database |
| `npm run doctor` | dependency diagnostics |
| `npm run package` | production bundle, assets, `ai-oa-practice-<version>.vsix` |
| `npm run verify:vsix` | install the VSIX into a clean VS Code profile and run the extension tests against the installed copy |
| `npm run setup` | first-time local setup |

## Tests

- **Unit** (`packages/core/test/unit`): manifests and catalog, path safety, sessions and
  workspaces (copying, diffs, reset, persistence, timers), indexer and retrieval, tutor
  policy and the read-only tool boundary, tutor orchestration against a fake Ollama,
  JUnit parsing and adapters, the runner output protocol, scoring, import validation.
- **Docker** (`packages/core/test/docker`): network isolation, non-root user, read-only
  source, writable `/tmp`, memory and PID limits, timeouts, C++ compile failures, Node
  per-test results, container cleanup, cancellation.
- **Extension** (`apps/vscode-extension/test`): activation, command registration, views,
  session creation, status bar for practice and timed sessions, doctor, behaviour without
  Ollama, running tests in Docker from the command, reset.
- **Challenges**: `npm run verify:challenges`.

The extension tests need network access the first time (to download VS Code into
`apps/vscode-extension/.vscode-test/`).

## Packaging

`npm run package` bundles in production mode, copies `challenges/`, `docker/` and
`docs/OLLAMA_SETUP.md` into `apps/vscode-extension/bundled/`, copies the licence and README,
and runs `vsce package --no-dependencies` (the bundle is self-contained). The VSIX contains
`dist/extension.js`, `dist/node-sqlite3-wasm.wasm`, `media/`, `resources/` and `bundled/`.

```bash
code --install-extension ./ai-oa-practice-0.2.0.vsix
```

## Conventions

- Core code never imports `vscode` and never writes to the console; hosts pass a `Logger`.
- Every anticipated failure is a `OaPracticeError` with a `code` and, where possible, a
  `hint` the UI shows to the user.
- Processes are spawned with argument arrays (`runProcess`), never through a shell.
- Paths from manifests, users or the model go through `resolveInside`.
- Prefer native VS Code UI; use a webview only where native components cannot do the job.
