# RingStats (maintainer notes)

> This file is for challenge maintainers. It is **not** copied into candidate workspaces
> and is never given to the AI tutor. It describes the seeded defects.

| | |
| --- | --- |
| Challenge id | `ringstats-rolling-statistics` |
| Language | C++20 (CMake) |
| Difficulty | Easy |
| Category | Bug fixing, repository comprehension |
| Runner profile | `cpp-cmake-ctest` |

## Layout

* `starter/` - the repository the candidate receives, including the harness
  `tests/rj_test.hpp` and `tests/test_support.hpp` (`CHECK_VALUES`, `CHECK_NEAR`).
* `evaluation/` - additional `test_eval_*.cpp` files, globbed by `CMakeLists.txt`.
* `solution/` - reference overlay: `ring_buffer.cpp`, `rolling_stats.cpp`, `summary.cpp`.

## Seeded defects

| # | File | Defect | Requirement |
| - | ---- | ------ | ----------- |
| 1 | `ring_buffer.cpp` | `push` tests `size_ > capacity_`, so a full buffer takes one more value (overwriting the oldest slot without moving `head_`) and `size()` reaches `capacity + 1`; `Reject` never throws on the first overflow | 1, 2 |
| 2 | `ring_buffer.cpp` | `push` returns `nullopt` on the first eviction (follows from 1) and then returns the value it just wrote | 2 |
| 3 | `ring_buffer.cpp` | `at` wraps only when `position > capacity_` (should be `>=`) and checks `index > size_` (should be `>=`); `slots_.at` throws `std::out_of_range` after wrap-around | 3 |
| 4 | `ring_buffer.cpp` | `newest` reads the slot after the newest value and has no empty check | 3, 4 |
| 5 | `ring_buffer.cpp` | `pop_oldest` has no empty check and underflows `size_` | 4 |
| 6 | `rolling_stats.cpp` | `add` ignores the value returned by `push`, so evicted samples stay in `sum_` and `sum_of_squares_` | 5 |
| 7 | `rolling_stats.cpp` | `min` / `max` start from 0 instead of the first value and do not throw when empty; `mean` divides 0 by 0 | 4, 6 |
| 8 | `rolling_stats.cpp` | `variance` uses `E[x²] - E[x]²`, which cancels catastrophically for large offsets and can go negative (`stddev` becomes `nan`) | 7 |
| 9 | `summary.cpp` | `format_summary` uses `setprecision` without `std::fixed` (significant digits, not decimals); `summarize` does not check for an empty window | 4, 8 |

## Verifying

`oa-practice challenges verify ringstats-rolling-statistics`
