"""Command line interface: ``python -m loglens.cli app.log --window 60``."""

from __future__ import annotations

import argparse
import sys
from collections.abc import Sequence

from .aggregate import WindowSummary, summarize
from .parser import parse_file
from .timeutil import parse_timestamp


def _format_ms(value: float | None) -> str:
    return "-" if value is None else f"{value:g}"


def format_summary(summary: WindowSummary) -> str:
    start = summary.start.strftime("%Y-%m-%dT%H:%M:%SZ")
    return (
        f"{start}  total={summary.total}  errors={summary.by_level['ERROR']}"
        f"  error_rate={summary.error_rate:.1%}"
        f"  p50={_format_ms(summary.p50_ms)}  p95={_format_ms(summary.p95_ms)}"
        f"  p99={_format_ms(summary.p99_ms)}"
    )


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="loglens", description="Summarise a log file per time window.")
    parser.add_argument("path", help="log file to read")
    parser.add_argument("--window", type=int, default=60, help="window size in seconds (default 60)")
    parser.add_argument("--start", type=parse_timestamp, help="first timestamp to include")
    parser.add_argument("--end", type=parse_timestamp, help="first timestamp to exclude")
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    result = parse_file(args.path)
    for summary in summarize(result.entries, args.window, args.start, args.end):
        print(format_summary(summary))
    if result.malformed:
        lines = ", ".join(str(n) for n in result.malformed)
        print(f"skipped {len(result.malformed)} malformed line(s): {lines}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
