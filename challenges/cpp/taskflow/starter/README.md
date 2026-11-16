# TaskFlow

A small job scheduler for C++20: submit jobs from any thread, run them on a fixed pool of
worker threads, in priority order, with a bounded queue.

```cpp
taskflow::Scheduler scheduler({.workers = 4, .queue_capacity = 256});

if (scheduler.submit([] { resize_images(); }, /*priority=*/5, "resize") != taskflow::SubmitResult::Accepted) {
  // back off: the queue is full, or the scheduler is shutting down
}
scheduler.wait_idle();
scheduler.shutdown();
```

## Layout

| Path                                | Responsibility                                       |
| ----------------------------------- | ---------------------------------------------------- |
| `include/taskflow/job.hpp`          | `Job`, `JobError`                                    |
| `include/taskflow/queue.hpp`        | `JobQueue`: bounded, thread-safe priority queue      |
| `include/taskflow/worker_pool.hpp`  | `WorkerPool`: worker threads that drain a `JobQueue` |
| `include/taskflow/scheduler.hpp`    | `Scheduler`: the public facade                       |
| `src/*.cpp`                         | implementations                                      |
| `tests/`                            | one test executable per `test_*.cpp` file            |

## Status

The current version works for simple, sequential use. The contract below is what the
scheduler is meant to guarantee under concurrent use.

## Contract

### Ordering

Pending jobs are started highest `priority` first. Jobs with the **same** priority start
in the order they were accepted (stable FIFO). Priorities may be negative.

### Concurrency

The scheduler owns exactly `workers` threads. Up to `workers` jobs run **at the same
time** - never more. Jobs run independently: a long-running job on one worker never
prevents the other workers from running jobs.

### Submission

`submit` never blocks and is safe to call from any thread, including from inside a running
job. It returns:

| Result      | When                                                  | Job stored? |
| ----------- | ----------------------------------------------------- | ----------- |
| `Accepted`  | the job will run exactly once                         | yes         |
| `QueueFull` | `queue_capacity` accepted jobs are already **waiting** (jobs that are already running do not count) | no |
| `ShutDown`  | `shutdown()` has been called                          | no          |

A job without a task, `workers == 0` and `queue_capacity == 0` throw
`std::invalid_argument`.

### Failures

A job whose task throws is a **failed** job. The exception never escapes into the
worker thread: the worker records a `JobError` (`job_name`, and the exception's `what()`
or `"unknown exception"` for anything that is not a `std::exception`) and carries on with
the next job.

### Statistics

`stats()` returns `accepted`, `rejected` (both `QueueFull` and `ShutDown` results),
`completed` (task returned) and `failed` (task threw). `errors()` returns the recorded
errors in the order the jobs failed. `wait_idle()` blocks until
`completed + failed == accepted`.

### Shutdown

`shutdown()`:

1. stops accepting jobs - every later `submit` returns `ShutDown`;
2. lets the workers finish the running jobs **and every job that was already accepted**
   (the queue is drained, not discarded);
3. returns once all worker threads have exited.

No accepted job is ever silently lost. `shutdown()` may be called more than once and from
several threads at the same time; every call returns only after the workers have exited.
The destructor calls `shutdown()`. Do not call `shutdown()` from inside a job.

### JobQueue

`JobQueue(capacity)` (capacity at least 1) implements the ordering and capacity rules:
`try_push` returns `Accepted`, `Full` or - once `close()` has been called - `Closed`.
`pop()` blocks until a job is available, and returns `std::nullopt` only when the queue is
closed **and** empty, so jobs queued before `close()` are still handed out.
`try_pop()` never blocks.

## Building and testing

```
cmake -S . -B build
cmake --build build
ctest --test-dir build --output-on-failure
```
