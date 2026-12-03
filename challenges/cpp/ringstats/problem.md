# RingStats: Fix the Rolling Statistics Buffer

**Language:** C++20 · **Difficulty:** Easy · **Estimated time:** 35 minutes

## Background

RingStats keeps the most recent samples of a metric (request latencies, temperatures,
queue lengths) in a fixed-capacity ring buffer and reports rolling statistics over them:
count, sum, mean, minimum, maximum, variance and standard deviation, plus a one-line text
summary for logs.

`README.md` in the repository is the specification. The library works for the first few
samples, but users report that:

* After the buffer fills up, `size()` grows past the capacity and reading the values can
  throw `std::out_of_range`.
* Values come back in the wrong order once the buffer has wrapped around.
* `newest()` returns a stale or zero value.
* Calling `pop_oldest()` or `mean()` on an empty buffer silently returns garbage instead of
  throwing.
* The rolling mean still includes samples that left the window long ago.
* The minimum of positive values is reported as 0, the maximum of negative values as 0.
* For values such as Unix timestamps or large counters the variance is wildly wrong, and
  the standard deviation is sometimes `nan`.
* Log summaries print `mean=2.5 sd=1.2` instead of `mean=2.50 sd=1.25`.

## Your task

Find the defects and fix them so that RingStats behaves as specified in `README.md`. Keep
the public headers' interfaces unchanged.

## Requirements

1. **Capacity** - a `RingBuffer` never holds more than `capacity()` values.
2. **Overflow** - when full, `Overwrite` evicts the oldest value and `push` returns it;
   `Reject` throws `BufferFullError` and leaves the buffer unchanged. `push` returns
   `std::nullopt` when nothing was evicted.
3. **Indexing** - `at(0)` is the oldest value and `at(size() - 1)` the newest, also after
   the buffer has wrapped around any number of times; `at(size())` throws
   `std::out_of_range`.
4. **Empty buffers** - `oldest`, `newest`, `pop_oldest`, and the statistics `mean`, `min`,
   `max`, `last`, `variance`, `stddev` and `summarize` throw `EmptyBufferError` when there
   are no values. `sum()` of an empty window is 0.
5. **Eviction** - a sample that left the window no longer counts towards any statistic.
6. **Extremes** - `min` and `max` are correct for any values, including all-positive and
   all-negative windows.
7. **Variance** - population variance, accurate for values with a large common offset
   (for example `1e9 + 4`, `1e9 + 7`, ...), 0 for a single sample and never negative.
8. **Formatting** - `format_summary` prints every number with exactly the requested number
   of decimals.

## Working on the challenge

* Build and run the visible tests with **AI OA Practice: Run Tests** (or `oa-practice test`).
  Compilation happens inside the sandbox; you do not need a local compiler.
* Each `tests/test_*.cpp` file is one test executable. The tiny harness in
  `tests/rj_test.hpp` reports one line per test case.
* Your submission is also checked against additional tests for edge cases such as
  capacity 1, long streams and large values, and for compiler warnings with
  `-Wall -Wextra`.
* `tests/` and `CMakeLists.txt` are restored to their original contents when your
  submission is evaluated. You may add your own `tests/test_*.cpp` files.

## Hints for getting started

Draw a buffer of capacity 3 on paper and follow `head_` and `size_` through five pushes.
Then check how `RollingStats::add` learns which value was evicted.
