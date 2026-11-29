"""Turn raw log lines into ``LogEntry`` objects.

A log line looks like::

    2026-11-29T10:15:02.250Z ERROR api.orders request failed latency_ms=812 path=/orders

Lines that start with whitespace continue the previous entry (stack traces, wrapped
messages). See README.md for the full format.
"""

from __future__ import annotations

import re
from collections.abc import Iterable
from dataclasses import dataclass, field
from pathlib import Path

from .entry import LEVELS, LogEntry
from .timeutil import parse_timestamp

_HEADER = re.compile(r"^(?P<timestamp>\S+) (?P<level>[A-Z]+) (?P<logger>\S+)(?: (?P<message>.*))?$")
_LATENCY = re.compile(r"(?:^|\s)latency_ms=(?P<value>\d+(?:\.\d+)?)(?=\s|$)")


@dataclass
class ParseResult:
    entries: list[LogEntry] = field(default_factory=list)
    malformed: list[int] = field(default_factory=list)


def _parse_header(line: str, line_number: int) -> LogEntry | None:
    match = _HEADER.match(line)
    if match is None or match["level"] not in LEVELS:
        return None
    try:
        timestamp = parse_timestamp(match["timestamp"])
    except ValueError:
        return None
    message = match["message"] or ""
    latency = _LATENCY.search(message)
    return LogEntry(
        timestamp=timestamp,
        level=match["level"],
        logger=match["logger"],
        message=message,
        line_number=line_number,
        latency_ms=float(latency["value"]) if latency else None,
    )


def parse_lines(lines: Iterable[str]) -> ParseResult:
    """Parse lines (with or without trailing newlines). Line numbers start at 1."""
    result = ParseResult()
    current: LogEntry | None = None
    for line_number, raw in enumerate(lines, start=1):
        line = raw.rstrip("\r\n")
        if not line.strip():
            if current is not None:
                result.entries.append(current)
                current = None
            continue
        if line.startswith(" "):
            if current is None:
                result.malformed.append(line_number)
            else:
                current = current.with_continuation(line)
            continue
        entry = _parse_header(line, line_number)
        if entry is None:
            result.malformed.append(line_number)
            continue
        if current is not None:
            result.entries.append(current)
        current = entry
    if current is not None:
        result.entries.append(current)
    return result


def parse_text(text: str) -> ParseResult:
    return parse_lines(text.splitlines())


def parse_file(path: str | Path) -> ParseResult:
    with open(path, encoding="utf-8") as handle:
        return parse_lines(handle)
