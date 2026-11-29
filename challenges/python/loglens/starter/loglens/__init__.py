"""LogLens: parse application logs and summarise them in fixed time windows."""

from .aggregate import WindowSummary, summarize
from .entry import LEVELS, LogEntry
from .parser import ParseResult, parse_file, parse_lines, parse_text
from .stats import percentile
from .timeutil import in_range, parse_timestamp, window_start

__all__ = [
    "LEVELS",
    "LogEntry",
    "ParseResult",
    "WindowSummary",
    "in_range",
    "parse_file",
    "parse_lines",
    "parse_text",
    "parse_timestamp",
    "percentile",
    "summarize",
    "window_start",
]
