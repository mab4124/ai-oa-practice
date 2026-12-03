# Architecture

AI OA Practice is a **modular monolith**: one TypeScript core package used in-process by two
front ends. There are no services, no local HTTP backend and no IPC between them.

```
┌─────────────────────────────┐     ┌──────────────────────┐
│ apps/vscode-extension       │     │ apps/cli             │
│  views, commands, testing,  │     │  oa-practice <command> │
│  status bar, webviews       │     │                      │
└──────────────┬──────────────┘     └──────────┬───────────┘
               │      direct function calls    │
               ▼                               ▼
┌──────────────────────────────────────────────────────────┐
│ packages/core  ─  class AI OA Practice (app.ts)                │
│                                                          │
│ challenges/  workspace/  sessions/  evaluation/          │
│ execution/   indexer/    ai/        persistence/  shared/ │
└──────┬───────────────┬──────────────────┬────────────────┘
       │ git CLI       │ docker CLI       │ HTTP (loopback)
       ▼               ▼                  ▼
   workspaces     sandbox containers    Ollama
```

Both apps are bundled with esbuild (`scripts/bundle.mjs`); the core is consumed as
TypeScript source, so it has no separate build output.

## Modules

| Module | Responsibility |
| --- | --- |
| `shared/` | domain types, `OaPracticeError`, path safety (`resolveInside`, `copyTree`), shell-free process spawning, settings schema, logger interface |
| `persistence/` | SQLite access and migrations (`database.ts`); stores for sessions, test runs, submissions, AI events and key/value settings (`stores.ts`) |
| `challenges/` | manifest schema (`manifest.ts`), discovery (`catalog.ts`), details page model (`details.ts`), repository import (`importer.ts`), end-to-end verification (`verify.ts`) |
| `workspace/` | Git wrapper (`git.ts`) and `WorkspaceManager`: copy the starter, record `refs/oa-practice/starter`, changed files, diffs, reset |
| `sessions/` | `SessionManager`, wall-clock timers (`computeTimer`) |
| `execution/` | `DockerManager` (the only Docker caller), language `adapters.ts`, hash-tagged `images.ts`, JUnit parsing, `TestRunner`, structured `results.ts` |
| `evaluation/` | staging a workspace copy for evaluation, deterministic `scoring.ts`, `report.ts`, `submission.ts` |
| `indexer/` | exclusions, symbol and import extraction, `RepositoryIndex` with retrieval |
| `ai/` | `OllamaClient`, read-only `tools.ts`, `prompts.ts`, response `policy.ts`, `Tutor` orchestrator |
| `doctor.ts` | dependency and health checks |
| `app.ts` | `AI OA Practice`, the facade that wires everything together |

## Data

```
~/.oa-practice/                      (OA_PRACTICE_HOME, oaPractice.dataDirectory, --data-dir)
├── data/database.sqlite           sessions, test runs, submissions, AI events, settings
├── workspaces/<session-id>/       one isolated Git repository per session
├── challenges/<imported-id>/      bundles created by "import" / "github import"
├── config/settings.json           CLI settings (VS Code settings override them in the extension)
├── logs/
└── tmp/                           evaluation staging copies and clones (cleaned up)
```

**SQLite driver.** `node-sqlite3-wasm` is SQLite compiled to WebAssembly with a Node file
system VFS. It needs no native addon, so the same bundle works in plain Node and in the
VS Code extension host regardless of Electron's ABI. Its `.wasm` file is copied next to
each bundle. Concurrent access (two windows, or a window and the CLI) is serialised with
SQLite's locking; AI OA Practice retries busy operations and clears lock directories left by a
crashed process. Schema changes are numbered migrations in `database.ts`.

## Main flows

**Starting a session** - `catalog.get(id)` → `WorkspaceManager.create` copies `starter/`
(never `evaluation/` or `solution/`) into `workspaces/<id>`, adds `PROBLEM.md`, runs
`git init` and an initial commit, and points `refs/oa-practice/starter` at it →
`SessionStore.insert`. The extension then opens the folder; on activation in that window
it finds the session by workspace path.

**Running visible tests** - `AI OA Practice.runTests` → the profile's adapter discovers test
files → `TestRunner.run` mounts the workspace **read-only** into a container and runs the
image's `run-tests.sh` → the script prints phase markers (with a random nonce) and base64
JUnit reports → `MarkerStreamParser` and the adapter turn them into an `ExecutionResult`
→ stored in `test_runs`.

**Submitting** - see [the README](../README.md#how-evaluation-works) and
`evaluation/submission.ts`: fix the submission time, snapshot the working tree to
`refs/oa-practice/submissions/<timestamp>` using a temporary Git index (the candidate's index
and HEAD are untouched), stage a copy with protected files restored and evaluation tests
added, run both suites, score, store, mark the session submitted.

**Asking the tutor** - `AI OA Practice.tutorFor(session)` builds a `Tutor` bound to the session
with a `RepositoryIndex` and `ReadOnlyRepositoryTools` → `Tutor.ask` gathers context with
those tools → Ollama `/api/chat` → `validateResponse` → regenerate or redact → record an
`ai_events` row. See [AI_DESIGN.md](AI_DESIGN.md).

## Extension

| File | Purpose |
| --- | --- |
| `extension.ts` | activation: creates the `Host`, views, commands, test controller, status bar |
| `host.ts` | shared state: the core, output channels, the session of this window, events; VS Code settings → core settings |
| `commands.ts` | every command, the starter-content provider for native diffs |
| `testing.ts` | Testing API controller |
| `statusBar.ts` | status bar item and timer expiry |
| `dockerStatusBar.ts` | Docker warning item, shown only while Docker is unavailable |
| `doctorFixes.ts` | fix buttons for doctor problems (notification and quick pick) |
| `views/*.ts` | tree views (challenges, session, history) and webviews (tutor, results, challenge details) |
| `media/` | webview scripts and styles (escaped Markdown rendering, strict CSP) |

Webviews are used only for the tutor conversation, the assessment report and the challenge
details card; everything
else is a native tree view, command, status bar item, Test Explorer item or diff editor.

## Extending

- **A new language** - add a Dockerfile and runner script under `docker/<lang>/` (the image
  tag is derived from a hash of that folder, so there is no version to bump), a
  `RunnerAdapter` in `execution/adapters.ts`, a profile name in `shared/types.ts`, and
  symbol patterns in `indexer/symbols.ts`.
- **Better retrieval** - `RepositoryIndex.retrieve` is the only retrieval entry point; a
  Tree-sitter or embedding-based index can replace it behind the same interface.
- **Other AI providers** - the tutor depends on `OllamaClient.chat`; another local
  provider can implement the same method.
