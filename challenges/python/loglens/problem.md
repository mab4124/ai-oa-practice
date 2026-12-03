# LogLens: Fix the Log Aggregator

**Language:** Python 3.11+ · **Difficulty:** Easy · **Estimated time:** 30 minutes

## Background

LogLens parses application logs and summarises them per fixed time window: entries per
level, error rate and latency percentiles. On-call engineers use its numbers on their
dashboards. `README.md` in the repository is the specification of the log format, the
windows and the statistics.

Since the last release, these reports have come in:

* "Requests logged at exactly 10:01:00 show up in the 10:00 window."
* "`--end 11:00:00Z` still counts the entries logged at 11:00:00."
* "Stack traces arrive as one long line with the indentation gone, Java traces
  (indented with tabs) are reported as malformed, and a trace with a blank line in the
  middle is cut in half."
* "The median latency of ten requests is the sixth-slowest one, and asking for the 0th
  or 150th percentile does not complain."

## Your task

Find and fix the defects so that LogLens behaves exactly as `README.md` describes. Where
the code and the README disagree, the code is wrong. Keep the public API (function names,
signatures and dataclass fields) unchanged.

## Requirements

1. Continuation lines are kept verbatim (indentation included) and joined to their entry
   with `"\n"`.
2. Lines indented with a space **or a tab** are continuation lines.
3. Blank lines are ignored and never end a multi-line entry.
4. An entry exactly on a window boundary belongs to the window that starts there.
5. Time ranges are half-open: `start` is included, `end` is excluded.
6. Percentiles use the nearest-rank method on the sorted values and never modify the
   input.
7. A percentile outside `0 < p <= 100` and a window size that is not a positive whole
   number raise `ValueError`.
8. Window summaries report accurate totals, per-level counts, error rates and latency
   percentiles.

## Working on the challenge

* Run the visible tests with **AI OA Practice: Run Tests** (or `oa-practice test`). Several of
  them already pass; they describe behaviour you must keep.
* Your submission is also checked against additional tests for edge cases from the
  specification (fractional seconds, blank lines, rank boundaries, the CLI).
* The files under `tests/` and `pyproject.toml` are restored to their original contents
  when your submission is evaluated. You may add your own test files.

## Hints for getting started

Read the README's sections on multi-line entries, windows and percentiles, then work
through one failing test at a time. The defects are spread across several modules, and
each one is small.
