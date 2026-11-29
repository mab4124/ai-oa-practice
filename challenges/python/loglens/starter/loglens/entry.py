"""The parsed form of one log entry."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime

LEVELS = ("DEBUG", "INFO", "WARN", "ERROR")


@dataclass(frozen=True)
class LogEntry:
    """One log entry. ``message`` includes any continuation lines."""

    timestamp: datetime
    level: str
    logger: str
    message: str
    line_number: int
    latency_ms: float | None = None

    @property
    def is_error(self) -> bool:
        return self.level == "ERROR"

    def with_continuation(self, line: str) -> LogEntry:
        """Return a copy of this entry with ``line`` appended to the message."""
        return LogEntry(
            timestamp=self.timestamp,
            level=self.level,
            logger=self.logger,
            message=self.message + " " + line.strip(),
            line_number=self.line_number,
            latency_ms=self.latency_ms,
        )
