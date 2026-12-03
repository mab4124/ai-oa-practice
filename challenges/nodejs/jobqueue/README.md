# JobQueue (maintainer notes)

> This file is for challenge maintainers. It is **not** copied into candidate workspaces
> and is never given to the AI tutor.

| | |
| --- | --- |
| Challenge id | `jobqueue-reliable-jobs` |
| Language | Node.js 22+ (CommonJS, no dependencies) |
| Difficulty | Hard |
| Category | Feature development, debugging, concurrency |
| Runner profile | `node-test` |

## Layout

* `starter/` - a working run-once queue. `storage.js`, `events.js` and `scheduler.js`
  are correct and complete.
* `evaluation/` - additional tests; they reuse `starter/tests/helpers.js`.
* `solution/` - reference overlay: `queue.js`, `worker.js`, `retry.js`.

## Defects and missing features

| # | File | Starter | Required |
| - | ---- | ------- | -------- |
| 1 | `worker.js` | `hasCapacity` uses `<=`, allowing `concurrency + 1` tasks | `<` |
| 2 | `queue.js` | `_dispatch` is called at the end of `_execute`, while the pool still counts the task. This only works because of defect 1; fixing 1 alone makes the queue stall (a deliberate debugging step) | dispatch after the pool releases the slot |
| 3 | `retry.js` | `delayFor` is linear and uncapped; no validation | exponential, capped, validated |
| 4 | `queue.js` | no retries; first failure is final | retry policy, per-job `maxAttempts` |
| 5 | `queue.js` | `delayMs` ignored | `delayed` state and scheduler timers |
| 6 | `queue.js` | `cancel` is a stub | cancels waiting / delayed jobs and clears timers |
| 7 | `queue.js` | `shutdown` only flips a flag; `add` still accepted | graceful shutdown per README |
| 8 | `queue.js` | `completed` is emitted before the state changes; `added`, `started`, `retrying`, `cancelled` never emitted | documented event order |
| 9 | `queue.js` | `concurrency: 0` silently becomes 1; `add` options unvalidated | `TypeError` |

## Verifying

`oa-practice challenges verify jobqueue-reliable-jobs`
