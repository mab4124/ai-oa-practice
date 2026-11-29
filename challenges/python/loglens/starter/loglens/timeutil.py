"""Timestamps, time windows and time ranges."""

from __future__ import annotations

import math
import re
from datetime import datetime, timezone

_TIMESTAMP = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$")


def parse_timestamp(text: str) -> datetime:
    """Parse an ISO 8601 UTC timestamp such as ``2026-11-29T10:15:02.250Z``."""
    if not _TIMESTAMP.match(text):
        raise ValueError(f"not a UTC timestamp: {text!r}")
    return datetime.fromisoformat(text[:-1]).replace(tzinfo=timezone.utc)


def validate_window(window_seconds: int) -> int:
    if isinstance(window_seconds, bool) or not isinstance(window_seconds, int) or window_seconds <= 0:
        raise ValueError("window_seconds must be a positive whole number of seconds")
    return window_seconds


def window_start(timestamp: datetime, window_seconds: int) -> datetime:
    """Return the start of the fixed window that contains ``timestamp``.

    Windows are aligned to the Unix epoch: with 60-second windows they start at every
    full minute.
    """
    window_seconds = validate_window(window_seconds)
    seconds = timestamp.timestamp()
    start = math.ceil(seconds / window_seconds) * window_seconds - window_seconds
    return datetime.fromtimestamp(start, tz=timezone.utc)


def in_range(timestamp: datetime, start: datetime | None, end: datetime | None) -> bool:
    """Whether ``timestamp`` lies in the range from ``start`` to ``end``.

    ``None`` leaves that side of the range open.
    """
    if start is not None and timestamp < start:
        return False
    if end is not None and timestamp > end:
        return False
    return True
