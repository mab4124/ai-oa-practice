"""Per-window summaries."""

from loglens import parse_text, summarize


def test_groups_entries_into_windows(utc, make_entry):
    entries = [
        make_entry("2026-11-29T10:00:05", "INFO"),
        make_entry("2026-11-29T10:00:30", "ERROR"),
        make_entry("2026-11-29T10:01:10", "WARN"),
    ]

    summaries = summarize(entries, window_seconds=60)

    assert [s.start for s in summaries] == [utc("2026-11-29T10:00:00"), utc("2026-11-29T10:01:00")]
    assert [s.total for s in summaries] == [2, 1]
    assert summaries[0].by_level == {"DEBUG": 0, "INFO": 1, "WARN": 0, "ERROR": 1}
    assert summaries[0].error_rate == 0.5
    assert summaries[0].end == utc("2026-11-29T10:01:00")


def test_latency_percentiles_per_window():
    lines = [f"2026-11-29T10:00:{i:02d}Z INFO api GET / latency_ms={i * 10}" for i in range(1, 11)]
    [summary] = summarize(parse_text("\n".join(lines)).entries, window_seconds=60)

    assert summary.total == 10
    assert summary.p50_ms == 50
    assert summary.p95_ms == 100
    assert summary.p99_ms == 100


def test_boundary_entries_are_counted_in_the_window_they_start(utc, make_entry):
    entries = [
        make_entry("2026-11-29T10:00:59", "INFO"),
        make_entry("2026-11-29T10:01:00", "ERROR"),
    ]

    summaries = summarize(entries, window_seconds=60)

    assert [(s.start, s.total) for s in summaries] == [
        (utc("2026-11-29T10:00:00"), 1),
        (utc("2026-11-29T10:01:00"), 1),
    ]
    assert summaries[1].error_rate == 1.0
