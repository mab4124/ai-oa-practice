from datetime import datetime, timezone

import pytest

from loglens import LogEntry


def _utc(text):
    return datetime.fromisoformat(text).replace(tzinfo=timezone.utc)


@pytest.fixture
def utc():
    """Turn a short ISO string such as ``2026-11-29T10:00:00`` into a UTC datetime."""
    return _utc


@pytest.fixture
def make_entry():
    """Build a ``LogEntry`` directly, without going through the parser."""

    def _make(timestamp, level="INFO", latency_ms=None, message="ok"):
        return LogEntry(
            timestamp=_utc(timestamp),
            level=level,
            logger="test",
            message=message,
            line_number=1,
            latency_ms=latency_ms,
        )

    return _make
