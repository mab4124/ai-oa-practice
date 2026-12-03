# Authoring challenges

## Layout

```
challenges/<language>/<name>/
├── challenge.yaml        manifest (validated)
├── problem.md            candidate-facing problem statement (copied as PROBLEM.md)
├── README.md             maintainer notes: seeded defects, design (never shown to candidates)
├── starter/              the repository the candidate receives
│   ├── README.md         the project's own README / specification
│   ├── ...source files
│   └── tests/            visible tests
├── evaluation/           additional tests, evaluation only
└── solution/             reference solution as an overlay on starter/
```

`solution/` contains only the files that differ from `starter/`; verification copies it
on top of the starter. Evaluation files are copied **next to the visible tests** in the
staging copy, so they can share fixtures (`conftest.py`, `helpers.js`, `rj_test.hpp`).
Their names must not clash with visible test files.

## Manifest

```yaml
id: cachebox-cache-invalidation        # lowercase letters, digits, hyphens
title: "CacheBox: Fix Cache Invalidation"
language: python                       # cpp | python | nodejs
difficulty: medium                     # easy | medium | hard
category: bug-fixing                   # see below
secondary_categories: [repository-comprehension]
estimated_minutes: 40                  # default timed-assessment duration
summary: One or two sentences shown in the challenge list.
description: problem.md
requirements:                          # shown in the session view and given to the tutor
  - Expired entries are never returned.
skills: [TTL expiry, LRU eviction]    # optional, up to 8 short tags for the details page
starter_directory: starter/
visible_tests_directory: starter/tests/   # must be inside starter_directory
evaluation_tests_directory: evaluation/   # must be outside starter_directory
reference_solution_directory: solution/   # must be outside starter_directory
protected_paths:                       # restored from the bundle before evaluation
  - tests/
  - pyproject.toml
runner:
  profile: python-pytest               # cpp-cmake-ctest | python-pytest | node-test
  resources:                           # all optional; clamped to administrator maximums
    memory_mb: 512
    cpu: 1
    timeout_seconds: 20                # per suite
    case_timeout_seconds: 8            # per test case
    build_timeout_seconds: 120         # C++ only
    pids: 64
scoring:                               # optional; default 70 / 15 / 15
  functional: 70
  edge_cases: 15
  code_quality: 15
ai_policy:
  mode: guided-tutor
  allow_solution_code: false           # true lifts the tutor's code-size limits
  allow_file_writes: false             # must be false
```

Categories: `repository-comprehension`, `bug-fixing`, `feature-development`,
`refactoring`, `performance-optimization`, `concurrency`, `testing-and-debugging`.

The schema is strict: unknown keys are errors, every path must be relative and stay inside
the challenge folder, the profile must match the language, and there is no way to specify
a command.

## Runner profiles

| Profile | Test discovery | How tests run |
| --- | --- | --- |
| `cpp-cmake-ctest` | `tests/test_*.cpp`, `*_test.cpp` | `cmake -S /workspace -B /tmp/rj/build -DCMAKE_CXX_FLAGS_INIT="-Wall -Wextra"`, build, then `ctest -R` with the file stems. **Each test file must be a CTest test named after its stem** - glob `tests/test_*.cpp` in `CMakeLists.txt` so evaluation files are picked up. Use `tests/rj_test.hpp` (copy it from an existing challenge) for per-case results. |
| `python-pytest` | `test_*.py`, `*_test.py` | `python -m pytest <files>` from `/workspace` with `--rootdir /workspace`. Make the package importable (`pythonpath = ["."]` in `pyproject.toml`). |
| `node-test` | `test_*.js`, `test-*.js`, `*.test.js`, `*.spec.js` | `node --test <file>` per file, CommonJS or ESM. No `npm install`: use only built-in modules. |

The source tree is read-only inside the sandbox; tests may write only under `/tmp`
(`os.tmpdir()`, `tempfile`, `std::filesystem::temp_directory_path()`).

## Quality bar

Every challenge must have:

- a real multi-file repository (at least four source files outside the tests), with
  meaningful code - not TODO stubs;
- a realistic defect or missing feature, explained in `problem.md` so the task is clear
  without reading the solution;
- explicit requirements;
- at least eight meaningful tests in total, visible tests for basic behaviour and
  evaluation tests for edge cases and regressions;
- deterministic tests: inject clocks and schedulers, synchronise with barriers, latches
  and promises - never `sleep` and hope;
- some visible tests that already pass on the starter (they describe behaviour to keep);
- a reference solution that passes everything without compiler warnings or lint findings.

## Verification

```bash
npm run build
node apps/cli/dist/oa-practice.cjs challenges verify <id>   # or no id for all built-in
```

Verification checks the structure, then in Docker: the starter builds or parses, its tests
are collected, at least one test fails, some visible tests pass, visible tests report
individually; starter + solution passes every visible and evaluation test with clean
quality checks and at least eight tests; and an injected never-ending test is stopped by
the time limits. A challenge is not done until this passes.

## Imported challenges

`oa-practice import` and `github import` create minimal bundles in the data directory
(`source: imported`, no evaluation tests or solution). They are listed with the built-in
ones and require a trust confirmation before their tests run.
