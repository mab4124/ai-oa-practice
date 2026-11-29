# LogLens

A small, dependency-free tool that parses application logs and summarises them in fixed
time windows: how many entries per level, the error rate, and latency percentiles.

```bash
python -m loglens.cli app.log --window 60
python -m loglens.cli app.log --window 300 --start 2026-11-29T10:00:00Z --end 2026-11-29T11:00:00Z
```

```python
from loglens import parse_file, summarize

result = parse_file("app.log")
for window in summarize(result.entries, window_seconds=60):
    print(window.start, window.total, window.error_rate, window.p95_ms)
```

## Layout

| File                   | Responsibility                                                |
| ---------------------- | ------------------------------------------------------------- |
| `loglens/parser.py`    | `parse_lines`, `parse_text`, `parse_file`, `ParseResult`      |
| `loglens/entry.py`     | `LogEntry`, the parsed form of one entry, and `LEVELS`        |
| `loglens/timeutil.py`  | `parse_timestamp`, `window_start`, `in_range`                 |
| `loglens/stats.py`     | `percentile` and `mean`                                       |
| `loglens/aggregate.py` | `summarize` and `WindowSummary`                               |
| `loglens/cli.py`       | the `loglens` command                                         |

## Log format

Every entry starts with a header line:

```
<timestamp> <LEVEL> <logger> <message>
2026-11-29T10:15:02.250Z ERROR api.orders request failed latency_ms=812 path=/orders
```

* `timestamp` is ISO 8601 in UTC with a `Z` suffix and optional fractional seconds
  (up to six digits).
* `LEVEL` is one of `DEBUG`, `INFO`, `WARN`, `ERROR`.
* `logger` is a single word without spaces. The message may be empty.
* A `latency_ms=<number>` field in the header's message sets `LogEntry.latency_ms`.
  Entries without it have `latency_ms = None`.

### Multi-line entries

* A line that starts with whitespace (**a space or a tab**) is a *continuation line* and
  belongs to the most recent valid entry, for example a stack trace.
* Continuation lines are kept **verbatim** (including their indentation, without the
  line break) and appended to the entry's `message`, each separated by a single `"\n"`.
* **Blank lines** (empty or whitespace only) are ignored everywhere. They never end an
  entry: continuation lines after a blank line still belong to the same entry.
* A continuation line before the first valid entry is malformed.

### Malformed lines

A non-blank line that is neither a valid header nor a continuation line is malformed. It
is skipped, its 1-based line number is added to `ParseResult.malformed`, and it does not
end the current entry. Parsing never raises because of the file's content.

## Time windows and ranges

* Windows have a fixed size of `window_seconds` (a positive whole number) and are aligned
  to the Unix epoch: 60-second windows start at every full minute, 300-second windows at
  :00, :05, :10 and so on.
* `window_start(ts, w)` is the start of the window that contains `ts`. A window covers
  `[start, start + w)`: an entry **exactly on a boundary** belongs to the window that
  **starts** there, not to the one that ends there.
* `in_range(ts, start, end)` is the half-open range `[start, end)`: `start` is included,
  `end` is excluded. `None` leaves that side open.
* A window size that is not a positive whole number raises `ValueError`.

## Percentiles

`percentile(values, p)` uses the **nearest-rank** method:

1. Sort the values in ascending order (without modifying the caller's sequence).
2. The rank is `ceil(p / 100 * n)`, with a minimum of 1.
3. The result is the value at that rank, counting from 1.

So the median (`p = 50`) of `1..10` is `5`, `p = 95` of `1..20` is `19` and `p = 100` is
the maximum. An empty sequence returns `None`. `p` must satisfy `0 < p <= 100`; any other
value raises `ValueError`.

## Summaries

`summarize(entries, window_seconds=60, start=None, end=None)` counts only entries for
which `in_range(entry.timestamp, start, end)` holds, groups them by `window_start`, and
returns one `WindowSummary` per window that has at least one entry, ordered by start:

| Field                       | Meaning                                                    |
| --------------------------- | ---------------------------------------------------------- |
| `start`, `end`              | the window `[start, end)`                                  |
| `total`                     | number of entries in the window                            |
| `by_level`                  | count per level; every level in `LEVELS` is present        |
| `error_rate`                | `ERROR` entries divided by `total`                         |
| `p50_ms`, `p95_ms`, `p99_ms`| latency percentiles of the entries that have a latency, or `None` |

## Tests

```bash
python -m pytest
```
