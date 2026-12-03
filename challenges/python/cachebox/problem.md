# CacheBox: Fix Cache Invalidation

**Language:** Python 3.11+ · **Difficulty:** Medium · **Estimated time:** 40 minutes

## Background

CacheBox is a small in-memory cache used by several internal services. It supports a
per-entry time-to-live (TTL) and evicts the least recently used (LRU) entry when it is
full. `README.md` in the repository describes the behaviour the cache promises.

Since the last refactoring, service owners have filed these reports:

* "We occasionally get a value back that should have expired."
* "The cache reports being full of entries that expired minutes ago, and hot keys are
  being evicted while they are in constant use."
* "Refreshing a key that is already cached sometimes throws another key away."
* "Our dashboards show a hit rate that is far too good to be true."
* "Passing `ttl=0` seems to make an entry live forever."
* "Under load, an expensive loader passed to `get_or_set` runs more than once for the
  same key."

## Your task

Investigate the repository and fix the implementation so that it behaves as documented in
`README.md`. The documented behaviour is the specification; where the code and the README
disagree, the code is wrong.

You should not need to change the public API (class names, method names or signatures).

## Requirements

1. An expired entry is never returned, and an entry expires exactly at its deadline
   (valid while `stored_at <= now < stored_at + ttl`).
2. Expired entries are removed consistently: `len(cache)`, `key in cache`, `cache.keys()`
   and `stats().size` never count them.
3. When a new key is inserted into a full cache, expired entries are removed first; only
   then is the least recently used live entry evicted.
4. A successful `get` and every `set` make the key the most recently used.
5. Setting an existing key replaces its value and TTL in place, evicts nothing and does
   not change the number of entries.
6. The cache never holds more than `max_size` entries.
7. `hits`, `misses`, `evictions` and `expirations` are counted as documented. A `get` of
   an expired entry is a miss.
8. `ttl` must be a positive, finite number. Zero, negative and non-numeric values raise
   `ValueError` and store nothing.
9. All public methods are safe to call from several threads, and `get_or_set` calls its
   factory at most once per missing key.

## Working on the challenge

* Tests live in `tests/` and use an injected `ManualClock`; nothing sleeps.
* Run the visible tests with **AI OA Practice: Run Tests** (or `oa-practice test`). They cover
  the basic behaviour. Your submission is also checked against additional tests for edge
  cases, so make the implementation correct rather than just making the visible tests
  pass.
* The files under `tests/` and `pyproject.toml` are restored to their original contents
  when your submission is evaluated. You may add your own test files.

## Hints for getting started

Read `README.md` first, then trace one `set` followed by one `get` through `cache.py`,
`storage.py` and `eviction.py`. The defects are spread across more than one file.
