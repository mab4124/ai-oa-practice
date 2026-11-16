"""Cache configuration and input validation."""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Optional


def validate_ttl(ttl: object) -> float:
    """Return ``ttl`` as a float, or raise ``ValueError`` if it is not usable.

    A TTL is a positive, finite number of seconds. Zero and negative values are rejected
    rather than being treated as "expire immediately" or "never expire", because both
    readings have caused real bugs for callers.
    """
    if isinstance(ttl, bool) or not isinstance(ttl, (int, float)):
        raise ValueError(f"ttl must be a positive number of seconds, got {ttl!r}")
    if math.isnan(ttl) or math.isinf(ttl) or ttl <= 0:
        raise ValueError(f"ttl must be a positive number of seconds, got {ttl!r}")
    return float(ttl)


@dataclass(frozen=True)
class CacheConfig:
    """Settings for a :class:`~cachebox.cache.Cache`.

    max_size:
        Maximum number of entries the cache may hold. Must be a positive integer.
    default_ttl:
        TTL in seconds applied when ``set`` is called without one. ``None`` means entries
        do not expire unless a TTL is given explicitly.
    """

    max_size: int = 128
    default_ttl: Optional[float] = None

    def __post_init__(self) -> None:
        if isinstance(self.max_size, bool) or not isinstance(self.max_size, int) or self.max_size < 1:
            raise ValueError(f"max_size must be a positive integer, got {self.max_size!r}")
        if self.default_ttl is not None:
            validate_ttl(self.default_ttl)
