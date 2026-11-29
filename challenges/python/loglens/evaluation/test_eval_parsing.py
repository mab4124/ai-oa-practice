"""Evaluation: multi-line entries, blank lines and malformed input."""

from loglens import parse_lines, parse_text


def test_blank_lines_do_not_end_a_multi_line_entry():
    result = parse_text(
        "2026-11-29T10:00:00Z ERROR worker job crashed\n"
        "  first frame\n"
        "\n"
        "   \n"
        "  second frame\n"
        "2026-11-29T10:00:01Z INFO worker next\n"
    )

    assert result.malformed == []
    assert result.entries[0].message == "job crashed\n  first frame\n  second frame"
    assert result.entries[1].message == "next"


def test_continuation_lines_keep_their_exact_indentation_and_content():
    result = parse_text(
        "2026-11-29T10:00:00Z WARN cfg value looks odd\n"
        "      key = 'a  b'  \n"
        "\t\tnested\ttab\n"
    )

    assert result.entries[0].message == "value looks odd\n      key = 'a  b'  \n\t\tnested\ttab"


def test_the_last_entry_keeps_its_continuation_lines():
    result = parse_text(
        "2026-11-29T10:00:00Z INFO a one\n"
        "2026-11-29T10:00:01Z ERROR b two\n"
        "\tat x\n"
        "\tat y"
    )

    assert [e.message for e in result.entries] == ["one", "two\n\tat x\n\tat y"]
    assert [e.line_number for e in result.entries] == [1, 2]


def test_a_malformed_line_does_not_end_the_current_entry():
    result = parse_text(
        "2026-11-29T10:00:00Z ERROR api boom\n"
        "garbage at column zero\n"
        "  still part of boom\n"
    )

    assert result.malformed == [2]
    assert result.entries[0].message == "boom\n  still part of boom"


def test_windows_line_endings_and_iterables_of_lines():
    result = parse_lines(
        [
            "2026-11-29T10:00:00Z INFO api hello latency_ms=7\r\n",
            "\t  detail\r\n",
            "2026-11-29T10:00:01Z DEBUG api\r\n",
        ]
    )

    assert result.malformed == []
    assert result.entries[0].message == "hello latency_ms=7\n\t  detail"
    assert result.entries[0].latency_ms == 7
    assert result.entries[1].message == ""


def test_invalid_timestamps_are_malformed_not_errors():
    result = parse_text(
        "2026-11-29 10:00:00 INFO api no T separator\n"
        "2026-11-29T10:00:00+01:00 INFO api not UTC\n"
        "2026-13-40T10:00:00Z INFO api impossible date\n"
        "  orphan continuation\n"
    )

    assert result.entries == []
    assert result.malformed == [1, 2, 3, 4]
