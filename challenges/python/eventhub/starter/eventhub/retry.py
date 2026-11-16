"""Retry policy: how many times an event is attempted and how long to wait in between."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Optional


@dataclass(frozen=True)
class RetryPolicy:
    """Controls redelivery of an event that a consumer group failed to process.

    max_attempts:
        Total number of delivery attempts, including the first. With ``max_attempts=3`` an
        event that keeps failing is delivered three times and then dead-lettered.
    base_delay:
        Seconds to wait before the second attempt.
    multiplier:
        Factor applied to the delay after each further failure (exponential backoff).
    max_delay:
        Upper bound for the delay, or ``None`` for no bound.
    """

    max_attempts: int = 3
    base_delay: float = 0.0
    multiplier: float = 2.0
    max_delay: Optional[float] = None

    def __post_init__(self) -> None:
        if isinstance(self.max_attempts, bool) or not isinstance(self.max_attempts, int) or self.max_attempts < 1:
            raise ValueError("max_attempts must be an integer >= 1")
        if self.base_delay < 0:
            raise ValueError("base_delay must be >= 0")
        if self.multiplier < 1:
            raise ValueError("multiplier must be >= 1")
        if self.max_delay is not None and self.max_delay < 0:
            raise ValueError("max_delay must be >= 0")

    def should_retry(self, attempts: int) -> bool:
        """True if an event that has failed ``attempts`` times may be attempted again."""
        return attempts < self.max_attempts

    def delay_for(self, attempts: int) -> float:
        """Seconds to wait after the ``attempts``-th failed attempt (1-based)."""
        if attempts < 1:
            raise ValueError("attempts is 1-based")
        delay = self.base_delay * (self.multiplier ** (attempts - 1))
        if self.max_delay is not None:
            delay = min(delay, self.max_delay)
        return delay
