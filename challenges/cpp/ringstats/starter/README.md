# RingStats

Rolling statistics over the most recent N samples of a metric, for C++20. Memory is
allocated once; adding a sample is O(1).

```cpp
ringstats::RollingStats latency(100);   // the last 100 samples

latency.add(12.5);
latency.add(9.5);

std::cout << ringstats::format_summary(ringstats::summarize(latency)) << '\n';
// n=2 min=9.50 max=12.50 mean=11.00 sd=1.50 last=9.50
```

## Layout

| Path                                  | Responsibility                                      |
| ------------------------------------- | --------------------------------------------------- |
| `include/ringstats/errors.hpp`        | `EmptyBufferError`, `BufferFullError`                |
| `include/ringstats/ring_buffer.hpp`   | `RingBuffer`: fixed-capacity FIFO of `double` values |
| `include/ringstats/rolling_stats.hpp` | `RollingStats`: statistics over a `RingBuffer`       |
| `include/ringstats/summary.hpp`       | `Summary`, `summarize`, `format_summary`             |
| `src/*.cpp`                           | implementations                                     |
| `tests/`                              | one test executable per `test_*.cpp` file            |

## RingBuffer

A `RingBuffer` stores up to `capacity` values (`capacity` must be at least 1, otherwise
the constructor throws `std::invalid_argument`). Internally the values live in a vector of
`capacity` slots; `head_` is the slot of the oldest value and `size_` the number of values,
so the newest value is in slot `(head_ + size_ - 1) % capacity`.

| Operation      | Behaviour |
| -------------- | --------- |
| `push(v)`      | Appends `v`. If the buffer is full: with `OverflowPolicy::Overwrite` (default) the oldest value is evicted and returned; with `OverflowPolicy::Reject` `BufferFullError` is thrown and nothing changes. Returns `std::nullopt` when no value was evicted. |
| `pop_oldest()` | Removes and returns the oldest value. |
| `oldest()`     | The oldest value. |
| `newest()`     | The most recently pushed value still in the buffer. |
| `at(i)`        | The `i`-th value counted from the oldest (`0`) to the newest (`size() - 1`). Throws `std::out_of_range` when `i >= size()`. |
| `to_vector()`  | All values, oldest first. |
| `clear()`      | Removes every value; the capacity is unchanged. |

`size()` never exceeds `capacity()`. `oldest`, `newest` and `pop_oldest` throw
`EmptyBufferError` on an empty buffer.

## RollingStats

`RollingStats(window)` keeps the last `window` samples in a `RingBuffer` with the
`Overwrite` policy. When a sample is evicted it no longer counts towards **any** statistic.

| Statistic    | Definition |
| ------------ | ---------- |
| `count()`    | Number of samples in the window. |
| `sum()`      | Sum of the samples in the window; `0` when empty. |
| `mean()`     | `sum() / count()`. |
| `min()`, `max()` | Smallest / largest sample in the window. |
| `last()`     | The most recent sample. |
| `variance()` | Population variance: the mean of the squared deviations from `mean()`. `0` for one sample, never negative. It must stay accurate when the samples share a large offset, for example timestamps around `1e9`. |
| `stddev()`   | `sqrt(variance())`. |

Every statistic except `count`, `window` and `sum` throws `EmptyBufferError` when the
window is empty. `reset()` removes every sample.

## Summary

`summarize(stats)` copies the statistics into a `Summary` (throws `EmptyBufferError` when
the window is empty). `format_summary(summary, decimals = 2)` returns

```
n=<count> min=<min> max=<max> mean=<mean> sd=<stddev> last=<last>
```

with every floating-point number printed with **exactly** `decimals` digits after the
decimal point (`2.5` becomes `2.50` with the default; `decimals = 0` prints no point).

## Building

```bash
cmake -S . -B build && cmake --build build && ctest --test-dir build
```
