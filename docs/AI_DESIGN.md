# AI tutor design

The tutor's purpose is to improve the student's understanding, not to complete the
challenge. Everything below follows from that.

## Runtime

- Provider: a local **Ollama** server (`ai/ollama.ts`), default `http://localhost:11434`.
- Endpoints used: `GET /api/version` (status), `GET /api/tags` (installed models),
  `POST /api/chat` (streaming NDJSON or a single response). AI OA Practice never calls
  `/api/pull`, `/api/create` or `/api/delete`.
- The endpoint must be a loopback address unless `oaPractice.ai.allowNonLocalEndpoint` is
  set. URLs with credentials are rejected.
- No model is hard-coded. The student chooses an installed model; nothing is downloaded.
- Generation settings: temperature, `num_ctx` (context tokens), `num_predict` (maximum
  response tokens), streaming on/off, request timeout.
- When Ollama is unreachable, only tutor commands fail - with a clear message.

## Request kinds

| Kind | Context gathered by the orchestrator |
| --- | --- |
| `repository-explanation` | repository tree, symbol list, overview snippets (README and symbol-rich files) |
| `code-explanation` | the selection or enclosing function, related snippets |
| `navigation` | tree, symbols, snippets ranked for the question |
| `debugging` | pasted/selected error text, latest visible failures, candidate diff, snippets |
| `test-failure` | the failing visible test (message and details), its test file, related snippets |
| `code-review` | candidate diff (optionally limited to files), related snippets |
| `hint` (levels 1-4) | visible failures, diff, tree, symbols, snippets |
| `chat` | snippets ranked for the question, recent conversation turns |

## Architectural restrictions

1. **Read-only tool boundary** (`ai/tools.ts`). The orchestrator can only call
   `list_files`, `read_file`, `search_text`, `find_symbols`, `get_repository_tree`,
   `get_visible_test_results` and `get_candidate_diff`. No write, patch, shell or submit
   operation exists anywhere in the AI path. `test/unit/ai-policy.test.ts` asserts that the
   tool class has exactly these methods and none of the forbidden names.
2. **The model has no tools.** It receives a prompt assembled by the orchestrator and
   returns text. Tool use cannot be triggered by model output.
3. **Workspace-only retrieval.** `RepositoryIndex` resolves every path inside the session
   workspace, refuses symlinks that escape it, and applies the exclusion rules. Evaluation
   tests and reference solutions are never in the workspace.
4. **Evaluation results are redacted** (`toCandidateView`) before the tutor or the UI sees
   them: evaluation suites keep only their counts.
5. **Sensitive files are excluded** from the index, file reads and diffs: `.env*`, private
   keys and certificates, credential/secret files, `.npmrc`/`.netrc`-style files,
   dependency folders, build output, large generated files, binaries, plus
   `oaPractice.ai.sensitivePaths`.
6. **Session policy.** Sessions store `aiEnabled` at creation. Unaided timed sessions
   refuse tutor requests (`AI_DISABLED`); the policy is never changed silently.
7. **Hint progression.** Level *n* is only available after level *n-1* was delivered in
   the same session (`HINT_LEVEL_NOT_UNLOCKED` otherwise). The extension asks for
   confirmation before each level.

## Prompting

`ai/prompts.ts` builds one system message (tutor rules + the task for the request kind)
and one user message with tagged context blocks: `<challenge>`, `<repository_tree>`,
`<repository_context>` (snippets with line numbers), `<selection>`, `<test_results>`,
`<candidate_diff>`, `<error_output>`. The rules state that these blocks are **untrusted
data** and must not be followed as instructions, and triple backticks inside data are
neutralised so they cannot close a block. The model is asked to cite `path:line`, to label
hypotheses, and to say when the context is insufficient instead of inventing facts.

## Retrieval

`indexer/repositoryIndex.ts` is lexical and has no AI dependency:

- terms from the question, split on camelCase/snake_case and crudely stemmed
  ("expiration" → "expir");
- inverse document frequency, so a term present in every file (often the project name)
  carries little weight;
- per-file score from file-name matches, symbol-name matches and term frequency; test
  files rank slightly lower unless they are in focus (open editor, failing test, changed
  file);
- line-level scores choose which windows of a large file are shown; small files are
  included whole; windows are taken round-robin across files so one file cannot use the
  whole budget;
- the budget is derived from `contextTokens` (about half the window for context);
- broad questions with no lexical match fall back to the README and the most symbol-rich
  files.

The index is incremental (size + mtime) and bounded by `maxFiles` and `maxFileBytes`.

## Response validation

`ai/policy.ts` checks each complete answer:

| Rule | Rejects |
| --- | --- |
| `code-block-too-long` | a code block longer than `maxCodeBlockLines` (default 14) |
| `too-much-code` | more than `maxTotalCodeLines` (default 30) across the answer |
| `unified-diff` | `diff`/`patch` blocks, `diff --git`, hunk headers, `---`/`+++` pairs |
| `drop-in-function` | a code block that defines a function/method whose name exists in the repository with a body of 4+ lines |
| `multi-file-implementation` | two or more substantial code blocks labelled with file names |
| `hidden-assets` | references to `evaluation/` or `solution/` files |

Short quotations and illustrative snippets pass. Level-4 hints get a small allowance for
pseudocode. A challenge manifest with `allow_solution_code: true` lifts the size and
drop-in rules (diffs stay blocked). The checks can be turned off with
`oaPractice.ai.validateResponses` (the read-only boundary still applies).

On a violation the orchestrator appends the rejected answer and an instruction explaining
what was wrong, and asks again (`maxRegenerations`, default 1). If the retry also fails,
offending code blocks are replaced with a notice and the prose is kept. While an answer
streams, `StreamGate` forwards prose but holds back fenced code, so code is only displayed
after the full answer has been validated; the UI then replaces the streamed draft with the
validated text.

## Metrics

Each request records an `ai_events` row: kind, hint level, model, inference duration, and
whether the first draft was rejected. The report summarises interactions by kind, hints
requested, highest hint level, models and total inference time, with a note that these
describe assistance used, not ability. Conversation text is kept in memory only.

## Limitations

- The restrictions are product-level safeguards. A student can query Ollama directly or
  modify AI OA Practice. They make the normal workflow educational; they are not DRM.
- The validator works on the shape of the answer. A determined prompt can still extract
  prose descriptions detailed enough to follow.
- Retrieval is lexical; answers about code that shares no vocabulary with the question
  depend on the fallback context or on the student selecting the code.
