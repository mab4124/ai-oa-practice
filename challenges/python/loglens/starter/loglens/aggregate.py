"""Summaries of log entries per fixed time window."""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import datetime, timedelta

from .entry import LEVELS, LogEntry
from .stats import percentile
from .timeutil import in_range, validate_window, window_start


@dataclass(frozen=True)
class WindowSummary:
    start: datetime
    end: datetime
    total: int
    by_level: dict[str, int]
    error_rate: float
    p50_ms: float | None
    p95_ms: float | None
    p99_ms: float | None


@dataclass
class _Bucket:
    entries: list[LogEntry] = field(default_factory=list)

    def summary(self, start: datetime, window_seconds: int) -> WindowSummary:
        by_level = {level: 0 for level in LEVELS}
        for entry in self.entries:
            by_level[entry.level] += 1
        latencies = [entry.latency_ms for entry in self.entries if entry.latency_ms is not None]
        total = len(self.entries)
        return WindowSummary(
            start=start,
            end=start + timedelta(seconds=window_seconds),
            total=total,
            by_level=by_level,
            error_rate=by_level["ERROR"] / total,
            p50_ms=percentile(latencies, 50),
            p95_ms=percentile(latencies, 95),
            p99_ms=percentile(latencies, 99),
        )


def summarize(
    entries: Iterable[LogEntry],
    window_seconds: int = 60,
    start: datetime | None = None,
    end: datetime | None = None,
) -> list[WindowSummary]:
    """Group entries into fixed windows and summarise each one.

    Only entries in the range ``start``..``end`` are counted. Windows without entries are
    left out; the result is ordered by window start.
    """
    window_seconds = validate_window(window_seconds)
    buckets: dict[datetime, _Bucket] = {}
    for entry in entries:
        if not in_range(entry.timestamp, start, end):
            continue
        key = window_start(entry.timestamp, window_seconds)
        buckets.setdefault(key, _Bucket()).entries.append(entry)
    return [buckets[key].summary(key, window_seconds) for key in sorted(buckets)]
