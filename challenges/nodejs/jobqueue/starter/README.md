# JobQueue

An in-process background job queue for Node.js with no dependencies.

```js
const { JobQueue } = require('./src');

const queue = new JobQueue({ concurrency: 4, retry: { maxAttempts: 5, baseDelayMs: 500 } });
queue.process('send-email', async (job) => mailer.send(job.payload));
queue.on('failed', (job) => console.error(`${job.id} failed: ${job.lastError}`));
queue.start();

queue.add('send-email', { to: 'ada@example.com' });
queue.add('send-digest', { user: 42 }, { delayMs: 60_000 });
```

## Layout

| File               | Responsibility                                                  |
| ------------------ | --------------------------------------------------------------- |
| `src/queue.js`     | `JobQueue`: adding, dispatching, executing, retrying, shutdown  |
| `src/worker.js`    | `WorkerPool`: tracks in-flight tasks against the concurrency    |
| `src/retry.js`     | `RetryPolicy`: attempt limit and backoff delays                 |
| `src/scheduler.js` | `SystemScheduler`, `ManualScheduler`: time and timers           |
| `src/storage.js`   | job records, `JobStore`, frozen snapshots, `STATES`             |
| `src/events.js`    | lifecycle event names and emitter wrapper                       |

## Status

Version 0.2 runs each job once in the order it was added. Delayed jobs, retries,
cancellation and graceful shutdown are specified below but are not implemented yet.

## Specification

### Time

The queue reads time and creates timers only through its scheduler (`now`, `schedule`,
`cancel`). Tests use `ManualScheduler`, whose `advance(ms)` fires due timers in order.

### Job states

| State       | Meaning                                                          |
| ----------- | ---------------------------------------------------------------- |
| `waiting`   | ready to run, waiting for a free worker (or for `start()`)       |
| `delayed`   | waiting for `runAt`: a delayed job, or a retry in backoff        |
| `active`    | its handler is running                                           |
| `completed` | the handler resolved; `result` holds its value                   |
| `failed`    | the last allowed attempt failed; `lastError` holds the message   |
| `cancelled` | cancelled before it ran, or by shutdown                          |

`completed`, `failed` and `cancelled` are final. `finishedAt` is set when a job reaches a
final state. `queue.counts()` reports the number of jobs in every state.

### Adding jobs

`add(name, payload, { delayMs = 0, maxAttempts })` returns a frozen snapshot of the new
job, taken before it can start.

* `delayMs > 0`: the job is `delayed` with `runAt = now + delayMs` and becomes `waiting`
  exactly then. It never runs earlier.
* `maxAttempts` overrides the queue's retry policy for this job.
* `name` must be a non-empty string, `delayMs` a non-negative finite number and
  `maxAttempts` a positive integer; otherwise `add` throws `TypeError` and stores nothing.
* After `shutdown()`, `add` throws `QueueClosedError`.

### Running

Nothing runs before `start()`. Waiting jobs run in the order they became waiting, and
never more than `concurrency` at once (`concurrency` must be a positive integer, default
1, otherwise the constructor throws `TypeError`).

Each attempt increments `attempts`, sets `startedAt` and calls the handler with a frozen
snapshot. A job whose name has no handler fails with the error
`no handler registered for "<name>"`.

### Retries

When an attempt throws or rejects, `lastError` is set to the error message and:

* if `attempts < maxAttempts`, the job is retried after `retry.delayFor(attempts)`
  milliseconds (`delayed` while it waits, or straight back to the end of the waiting
  line when the delay is 0);
* otherwise it becomes `failed`.

`RetryPolicy({ maxAttempts = 3, baseDelayMs = 1000, factor = 2, maxDelayMs = 60000 })`:
`delayFor(n) = min(maxDelayMs, baseDelayMs * factor^(n - 1))` - so 1000, 2000, 4000, ...
The constructor throws `TypeError` unless `maxAttempts` is a positive integer,
`baseDelayMs` and `maxDelayMs` are non-negative numbers and `factor >= 1`.

### Cancellation

`cancel(id)` cancels a `waiting` or `delayed` job (including one waiting for a retry):
its timer is cleared, it becomes `cancelled`, and it never runs. It returns `true`.
For running, finished or unknown jobs it does nothing and returns `false`.

### Events

Listeners registered with `on(event, listener)` receive a frozen snapshot showing the job
**after** the transition. `retrying` listeners also receive `{ delayMs, error }`.

| Event       | When                                         | Snapshot state           |
| ----------- | -------------------------------------------- | ------------------------ |
| `added`     | `add` stored the job                         | `waiting` or `delayed`   |
| `started`   | an attempt begins                            | `active`                 |
| `retrying`  | an attempt failed and another is scheduled   | `delayed` or `waiting`   |
| `completed` | the handler resolved                         | `completed`              |
| `failed`    | the last allowed attempt failed              | `failed`                 |
| `cancelled` | `cancel` or `shutdown` cancelled the job     | `cancelled`              |

For one job the order is always `added`, then `started` (`retrying` `started`)*, then
`completed` or `failed` - or `added` then `cancelled`.

### Shutdown

`shutdown()` is graceful:

1. new jobs are refused (`QueueClosedError`) and no further job is started, even if
   `start()` is called again;
2. every `waiting` and `delayed` job is cancelled and its timer cleared;
3. the returned promise resolves once every in-flight job has settled. An in-flight job
   that fails during shutdown becomes `failed`; it is not retried.

Calling `shutdown()` again returns the same promise.

### Snapshots

Everything the queue hands out (`add`, `get`, `list`, handler arguments, event
arguments) is a frozen copy. Changing it is impossible and could not affect the queue.

## Running the tests

```
node --test tests/
```
