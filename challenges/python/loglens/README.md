# LogLens (maintainer notes)

> This file is for challenge maintainers. It is **not** copied into candidate workspaces
> and is never given to the AI tutor. It describes the seeded defects.

| | |
| --- | --- |
| Challenge id | `loglens-log-aggregation` |
| Language | Python 3.11+ |
| Difficulty | Easy |
| Category | Bug fixing, repository comprehension |
| Runner profile | `python-pytest` |

## Layout

* `starter/` - the repository the candidate receives (package, visible tests, README with
  the specification).
* `evaluation/` - additional tests, copied next to the visible tests only inside the
  evaluation sandbox. They reuse the `utc` and `make_entry` fixtures from
  `starter/tests/conftest.py`.
* `solution/` - the reference implementation as an overlay (`entry.py`, `parser.py`,
  `timeutil.py`, `stats.py`).
* `problem.md` - the candidate-facing problem statement.

## Seeded defects

| # | File | Defect | Requirement |
| - | ---- | ------ | ----------- |
| 1 | `entry.py` | `with_continuation` strips the line and joins it with a space | 1 |
| 2 | `parser.py` | only lines starting with a space count as continuation lines, so tab-indented traces are malformed | 2 |
| 3 | `parser.py` | a blank line ends the current entry, so the rest of a trace becomes malformed | 3 |
| 4 | `timeutil.py` | `window_start` uses `ceil(...) - window`, which puts boundary timestamps in the previous window | 4 |
| 5 | `timeutil.py` | `in_range` includes the end (`>` instead of `>=`) | 5 |
| 6 | `stats.py` | `percentile` uses `int(n * p / 100)` as a 0-based index instead of the nearest rank `ceil(n * p / 100)` | 6, 8 |
| 7 | `stats.py` | `percentile` accepts `p` outside `(0, 100]` | 7 |

`aggregate.py` and `cli.py` are correct; the summary tests fail only through the defects
above.

## Test counts

20 visible tests (12 pass on the starter) and 24 evaluation tests (including parametrised
cases). The starter passes 20 of 44 in total; the starter with the solution overlay passes
44 of 44 and is `ruff` clean.

## Verifying

`oa-practice challenges verify loglens-log-aggregation`
