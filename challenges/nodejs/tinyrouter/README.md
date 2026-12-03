# TinyRouter (maintainer notes)

> This file is for challenge maintainers. It is **not** copied into candidate workspaces
> and is never given to the AI tutor. It describes the missing features.

| | |
| --- | --- |
| Challenge id | `tinyrouter-http-routing` |
| Language | Node.js 22 (CommonJS, built-in modules only) |
| Difficulty | Medium |
| Category | Feature development, repository comprehension |
| Runner profile | `node-test` |

## Layout

* `starter/` - the repository the candidate receives; `tests/helpers.js` has `request`,
  `answer` and `tracer`, shared with the evaluation tests.
* `evaluation/` - `test_eval_patterns.js` and `test_eval_dispatch.js`, copied next to the
  visible tests.
* `solution/` - reference overlay: `src/pattern.js` and `src/router.js`.

## What is missing in the starter

| # | File | Gap | Requirement |
| - | ---- | --- | ----------- |
| 1 | `pattern.js` | `compilePattern` only compares the whole path, no `:param` or `*` | 1, 2 |
| 2 | `pattern.js` | no decoding of parameter values and no 400 for malformed encoding | 1 |
| 3 | `pattern.js` | no validation of wildcard position or repeated parameter names | 3 |
| 4 | `router.js` | the first route in registration order wins; no specificity ranking | 4 |
| 5 | `router.js` | a method mismatch falls through to the default 404 | 5 |
| 6 | `router.js` | middleware and route handlers run in flat loops with a no-op `next`; no onion, no short-circuit, no `next()`-twice check, global middleware runs before routing instead of around it | 6, 7, 8 |

The reference solution adds a `compose` function (onion dispatch with a "called multiple
times" guard), resolves routes by collecting every match, sorting with
`compareSpecificity` (rank per segment: static 0, param 1, wildcard 2, ended -1) and
falling back to 405 with the sorted set of matching methods. Parameters are decoded only
after the whole path matched, so a malformed segment cannot turn another route's 404 into
a 400.

## Verifying

`oa-practice challenges verify tinyrouter-http-routing`
