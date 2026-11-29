"""Parsing headers, fields, malformed lines and multi-line entries."""

from datetime import datetime, timezone

from loglens import parse_text


def test_parses_the_header_fields():
    result = parse_text("2026-11-29T10:15:02.250Z ERROR api.orders request failed\n")

    assert result.malformed == []
    [entry] = result.entries
    assert entry.timestamp == datetime(2026, 11, 29, 10, 15, 2, 250000, tzinfo=timezone.utc)
    assert entry.level == "ERROR"
    assert entry.logger == "api.orders"
    assert entry.message == "request failed"
    assert entry.line_number == 1
    assert entry.is_error


def test_extracts_the_latency_field():
    result = parse_text(
        "2026-11-29T10:00:00Z INFO api GET /users latency_ms=42.5 status=200\n"
        "2026-11-29T10:00:01Z INFO api GET /health status=200\n"
    )

    assert [e.latency_ms for e in result.entries] == [42.5, None]


def test_records_malformed_lines_and_keeps_going():
    result = parse_text(
        "2026-11-29T10:00:00Z INFO api first\n"
        "this is not a log line\n"
        "2026-11-29T10:00:01Z NOTICE api unknown level\n"
        "2026-11-29T10:00:02Z INFO api second\n"
    )

    assert [e.message for e in result.entries] == ["first", "second"]
    assert result.malformed == [2, 3]


def test_continuation_lines_are_joined_with_line_breaks():
    result = parse_text(
        "2026-11-29T10:00:00Z ERROR worker job crashed\n"
        "Traceback (most recent call last):\n"
        '  File "worker.py", line 12, in run\n'
        "    process(job)\n"
        "2026-11-29T10:00:05Z INFO worker recovered\n"
    )

    # "Traceback" starts at column 0, so it is malformed; the indented lines continue.
    assert result.malformed == [2]
    assert result.entries[0].message == (
        "job crashed\n"
        '  File "worker.py", line 12, in run\n'
        "    process(job)"
    )
    assert result.entries[1].message == "recovered"


def test_tab_indented_lines_are_continuation_lines():
    result = parse_text(
        "2026-11-29T10:00:00Z ERROR jvm java.lang.IllegalStateException: closed\n"
        "\tat com.example.Pool.take(Pool.java:88)\n"
        "\tat com.example.Server.handle(Server.java:41)\n"
    )

    assert result.malformed == []
    [entry] = result.entries
    assert entry.message.splitlines() == [
        "java.lang.IllegalStateException: closed",
        "\tat com.example.Pool.take(Pool.java:88)",
        "\tat com.example.Server.handle(Server.java:41)",
    ]


def test_a_continuation_line_before_any_entry_is_malformed():
    result = parse_text("   orphan line\n2026-11-29T10:00:00Z INFO api hello\n")

    assert result.malformed == [1]
    assert [e.message for e in result.entries] == ["hello"]
