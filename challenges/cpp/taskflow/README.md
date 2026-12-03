# TaskFlow (maintainer notes)

> This file is for challenge maintainers. It is **not** copied into candidate workspaces
> and is never given to the AI tutor. It describes the seeded defects.

| | |
| --- | --- |
| Challenge id | `taskflow-concurrent-scheduler` |
| Language | C++20 (CMake, threads) |
| Difficulty | Hard |
| Category | Concurrency, feature development |
| Runner profile | `cpp-cmake-ctest` |

## Layout

* `starter/` - the repository the candidate receives, including the harness
  `tests/rj_test.hpp` and `tests/sync_support.hpp` (gates, meters, yield-waits).
* `evaluation/` - additional `test_*.cpp` files, globbed by `CMakeLists.txt`.
* `solution/` - reference overlay: `queue.cpp`, `worker_pool.hpp/.cpp`, `scheduler.cpp`.

## Seeded defects

| # | File | Defect | Requirement |
| - | ---- | ------ | ----------- |
| 1 | `worker_pool.*` | every worker holds a shared `run_mutex_` while executing, so jobs run one at a time and jobs that wait for each other deadlock | 2 |
| 2 | `queue.cpp` | comparator ignores the sequence number, so equal priorities are not FIFO | 4 |
| 3 | `queue.cpp` | capacity check uses `>`, accepting `capacity + 1` jobs | 1, 7 |
| 4 | `queue.cpp` | `try_push` ignores `closed_`; `pop` returns `nullopt` as soon as the queue is closed, discarding queued jobs | 8 |
| 5 | `scheduler.cpp` | `run_job` has no try/catch: an exception escapes the worker thread and calls `std::terminate` | 6 |
| 6 | `scheduler.cpp` | `submit` does not check `shut_down_` | 8 |
| 7 | all | no validation of `workers`, `queue_capacity` or empty tasks | 9 |

Starter test behaviour: `test_worker_pool` hits the watchdog on the first concurrent
test, and `test_scheduler`'s last case crashes the executable on the starter. Both are
reported as failing cases, not as infrastructure errors.

## Verifying

`oa-practice challenges verify taskflow-concurrent-scheduler`
