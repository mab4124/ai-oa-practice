"""Evaluation: window boundaries, half-open ranges, percentiles and summaries."""

import math

import pytest

from loglens import parse_file, percentile, summarize, window_start
from loglens.cli import main


def test_fractional_seconds_stay_in_their_window(utc):
    ts = utc("2026-11-29T10:00:59.999999")
    assert window_start(ts, 60) == utc("2026-11-29T10:00:00")


def test_boundaries_of_five_minute_windows(utc):
    assert window_start(utc("2026-11-29T10:05:00"), 300) == utc("2026-11-29T10:05:00")
    assert window_start(utc("2026-11-29T10:04:59"), 300) == utc("2026-11-29T10:00:00")
    assert window_start(utc("2026-11-29T00:00:00"), 3600) == utc("2026-11-29T00:00:00")


@pytest.mark.parametrize("window", [0, -60, 1.5, True, "60"])
def test_invalid_window_sizes_are_rejected(utc, window):
    with pytest.raises(ValueError):
        window_start(utc("2026-11-29T10:00:00"), window)


def test_percentiles_at_exact_rank_boundaries():
    values = list(range(1, 101))
    assert percentile(values, 1) == 1
    assert percentile(values, 50) == 50
    assert percentile(values, 95) == 95
    assert percentile(values, 99) == 99
    assert percentile(values, 99.5) == 100
    assert percentile([7], 1) == 7
    assert percentile([7], 100) == 7


def test_percentile_sorts_a_copy_of_the_input():
    values = [50, 10, 40, 20, 30]
    assert percentile(values, 40) == 20
    assert values == [50, 10, 40, 20, 30]
    assert percentile((5.5, 1.5, 3.5), 50) == 3.5


@pytest.mark.parametrize("p", [0, -5, 100.1, 150, math.nan])
def test_out_of_range_percentiles_are_rejected(p):
    with pytest.raises(ValueError):
        percentile([1, 2, 3], p)


def test_summary_range_is_half_open(make_entry, utc):
    entries = [
        make_entry("2026-11-29T09:59:59", "ERROR"),
        make_entry("2026-11-29T10:00:00", "INFO"),
        make_entry("2026-11-29T10:59:59", "WARN"),
        make_entry("2026-11-29T11:00:00", "ERROR"),
    ]

    summaries = summarize(entries, 3600, start=utc("2026-11-29T10:00:00"), end=utc("2026-11-29T11:00:00"))

    [summary] = summaries
    assert summary.start == utc("2026-11-29T10:00:00")
    assert summary.total == 2
    assert summary.by_level == {"DEBUG": 0, "INFO": 1, "WARN": 1, "ERROR": 0}
    assert summary.error_rate == 0


def test_summary_latencies_ignore_entries_without_one(make_entry):
    entries = [make_entry("2026-11-29T10:00:00", latency_ms=float(ms)) for ms in [100, 300, 200, 400]]
    entries.append(make_entry("2026-11-29T10:00:10", "ERROR"))
    entries.append(make_entry("2026-11-29T10:01:00", "ERROR"))

    first, second = summarize(entries, 60)

    assert (first.total, first.p50_ms, first.p95_ms, first.p99_ms) == (5, 200, 400, 400)
    assert first.error_rate == pytest.approx(0.2)
    assert (second.total, second.p50_ms, second.p95_ms, second.p99_ms) == (1, None, None, None)


def test_windows_are_sorted_and_empty_windows_are_left_out(make_entry, utc):
    entries = [
        make_entry("2026-11-29T10:03:00"),
        make_entry("2026-11-29T10:00:00"),
        make_entry("2026-11-29T10:02:00"),
    ]

    starts = [s.start for s in summarize(entries, 60)]

    assert starts == [utc("2026-11-29T10:00:00"), utc("2026-11-29T10:02:00"), utc("2026-11-29T10:03:00")]


def test_cli_end_to_end(tmp_path, capsys):
    log = tmp_path / "app.log"
    log.write_text(
        "2026-11-29T10:00:00Z INFO api GET / latency_ms=10\n"
        "2026-11-29T10:00:59Z ERROR api GET / latency_ms=30\n"
        "\tat handler\n"
        "not a log line\n"
        "2026-11-29T10:01:00Z INFO api GET / latency_ms=20\n",
        encoding="utf-8",
    )

    assert [e.message.count("\n") for e in parse_file(log).entries] == [0, 1, 0]
    assert main([str(log), "--window", "60", "--end", "2026-11-29T10:01:00Z"]) == 0

    out, err = capsys.readouterr()
    assert out.splitlines() == [
        "2026-11-29T10:00:00Z  total=2  errors=1  error_rate=50.0%  p50=10  p95=30  p99=30",
    ]
    assert "skipped 1 malformed line(s): 4" in err
