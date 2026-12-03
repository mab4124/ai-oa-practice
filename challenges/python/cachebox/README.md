# CacheBox (maintainer notes)

> This file is for challenge maintainers. It is **not** copied into candidate workspaces
> and is never given to the AI tutor. It describes the seeded defects.

| | |
| --- | --- |
| Challenge id | `cachebox-cache-invalidation` |
| Language | Python 3.11+ |
| Difficulty | Medium |
| Category | Bug fixing, repository comprehension |
| Runner profile | `python-pytest` |

## Layout

* `starter/` - the repository the candidate receives (package, visible tests, README).
* `evaluation/` - additional tests, copied next to the visible tests only inside the
  evaluation sandbox. They reuse the fixtures in `starter/tests/conftest.py`.
* `solution/` - the reference implementation as an overlay: only the files that differ
  from `starter/`.
* `problem.md` - the candidate-facing problem statement.

## Seeded defects

| # | File | Defect | Requirement |
| - | ---- | ------ | ----------- |
| 1 | `storage.py` | `Entry.is_expired` uses `>` so an entry is still returned exactly at its deadline | 1 |
| 2 | `cache.py` | `get` leaves expired entries in storage; `__len__`, `__contains__` and `stats().size` count them | 2 |
| 3 | `cache.py` | `set` evicts the LRU entry without purging expired entries first | 3 |
| 4 | `eviction.py` | `LRUPolicy.touch` never reorders a key that is already tracked | 4 |
| 5 | `cache.py` | `set` evicts whenever the cache is full, even when updating an existing key | 5 |
| 6 | `cache.py` | `get` counts a hit before checking expiry | 7 |
| 7 | `cache.py` | `ttl = ttl or default_ttl` treats 0 as "no TTL" and nothing calls `validate_ttl` | 8 |
| 8 | `cache.py` | `get` is unlocked and `get_or_set` is check-then-act, so the factory can run twice | 9 |

## Verifying

`oa-practice challenges verify cachebox-cache-invalidation` checks that the starter fails,
and that the starter plus the `solution/` overlay passes every visible and evaluation
test.
