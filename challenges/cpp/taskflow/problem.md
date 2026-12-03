# TaskFlow: Concurrent Job Scheduler

**Language:** C++20 · **Difficulty:** Hard · **Estimated time:** 75 minutes

## Background

TaskFlow schedules jobs on a pool of worker threads. It was written for a single-threaded
batch tool and works there, but a new service submits jobs from many threads and relies on
real parallelism. Since the switch:

* Throughput does not improve no matter how many workers are configured, and jobs that
  wait for each other hang forever.
* Jobs with the same priority run in a seemingly random order.
* The queue accepts one more job than its capacity.
* A job that throws an exception takes the whole process down.
* Jobs accepted shortly before shutdown never run, and jobs submitted after shutdown are
  reported as accepted but are silently dropped.

`README.md` in the repository describes the contract TaskFlow must provide.

## Your task

Make TaskFlow a correct concurrent scheduler as specified in `README.md`. Keep the
public interfaces (`Job`, `JobQueue`, `WorkerPool`, `Scheduler`, their method signatures
and enums) unchanged. You may add private members.

## Requirements

1. **Bounded queue** - at most `queue_capacity` jobs wait; `submit` never blocks.
2. **Multiple workers** - up to `workers` jobs run at the same time.
3. **Priorities** - higher priority jobs start first.
4. **Stable FIFO** - equal-priority jobs start in submission order.
5. **Thread-safe submission** - `submit` may be called concurrently from any thread.
6. **Exception handling** - a throwing job is recorded as failed; workers keep running.
7. **Queue-full behaviour** - submissions beyond capacity return `QueueFull` and are not
   stored.
8. **Graceful shutdown** - accepted jobs are drained, later submissions return
   `ShutDown`, and no accepted job is lost.
9. **Validation** - invalid options and empty jobs throw `std::invalid_argument`.

## Working on the challenge

* Build and run the visible tests with **AI OA Practice: Run Tests** (or `oa-practice test`).
* Tests synchronise with latches, barriers and promises - nothing depends on sleeping.
  A test that deadlocks is stopped by the harness watchdog and reported as timed out.
* Your submission is also checked against additional tests (edge cases, concurrent
  shutdown, high-volume submission) and for compiler warnings with `-Wall -Wextra`.
* `tests/` and `CMakeLists.txt` are restored to their original contents when your
  submission is evaluated. You may add your own `tests/test_*.cpp` files.

## Hints for getting started

Read `scheduler.cpp` to see how the three classes fit together, then look at how a worker
takes a job in `worker_pool.cpp` and how the queue decides what comes next in
`queue.cpp`.
