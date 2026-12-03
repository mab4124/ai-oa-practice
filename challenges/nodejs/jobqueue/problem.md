# JobQueue: Reliable Background Jobs

**Language:** Node.js 22+ · **Difficulty:** Hard · **Estimated time:** 75 minutes

## Background

JobQueue is a small in-process background job queue. Version 0.2 runs each job once, in
order, and marks any job whose handler throws as failed. Product teams now want to use it
for email delivery and report generation, which needs:

* jobs that run later (`delayMs`),
* automatic retries with exponential backoff,
* cancellation of jobs that have not started,
* a graceful shutdown that does not lose in-flight work, and
* trustworthy lifecycle events for monitoring.

`README.md` in the repository contains the full specification. Some of the supporting
code exists already; some of it has defects that the current, simpler queue never
exposed.

## Your task

Implement the specified behaviour and fix the defects you find on the way. Keep the
public API (exports, class and method names, option names, job fields) unchanged.

## Requirements

1. Successful jobs transition to `completed` and keep their result.
2. Failed jobs are retried according to the retry policy.
3. The attempt count is accurate, including per-job `maxAttempts`.
4. Retry delays follow the documented exponential backoff, including the cap.
5. Jobs that exhaust their attempts become `failed` with the last error message.
6. Delayed jobs never run before their scheduled time.
7. Cancelled jobs - delayed, waiting, or waiting for a retry - never run.
8. Shutdown refuses new jobs, cancels pending ones, and waits for in-flight jobs.
9. Lifecycle events are emitted in the documented order with snapshots in the new state.
10. Worker concurrency never exceeds the configured limit.

## Working on the challenge

* Tests use `ManualScheduler`, so delays and backoff run instantly and deterministically.
* Run the visible tests with **AI OA Practice: Run Tests** (or `oa-practice test`). Your
  submission is also checked against additional tests for edge cases in the
  specification.
* The files under `tests/` and `package.json` are restored to their original contents
  when your submission is evaluated. You may add your own test files.

## Hints for getting started

Read `README.md`, then follow one job from `add` through `_dispatch` and `_execute` in
`src/queue.js`. Check how the queue and `WorkerPool` agree on when a worker is free.
