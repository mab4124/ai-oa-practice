"""Cache statistics."""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class CacheStats:
    """An immutable snapshot of the cache counters.

    hits:         ``get`` calls that returned a live value.
    misses:       ``get`` calls that found nothing usable (absent or expired).
    evictions:    live entries removed to make room for a new key.
    expirations:  entries removed because their TTL had passed.
    size:         live entries currently stored.
    """

    hits: int
    misses: int
    evictions: int
    expirations: int
    size: int

    @property
    def hit_rate(self) -> float:
        lookups = self.hits + self.misses
        return self.hits / lookups if lookups else 0.0


class StatsRecorder:
    """Mutable counters owned by a cache. Callers must hold the cache lock."""

    def __init__(self) -> None:
        self.hits = 0
        self.misses = 0
        self.evictions = 0
        self.expirations = 0

    def hit(self) -> None:
        self.hits += 1

    def miss(self) -> None:
        self.misses += 1

    def eviction(self) -> None:
        self.evictions += 1

    def expiration(self, count: int = 1) -> None:
        self.expirations += count

    def reset(self) -> None:
        self.hits = 0
        self.misses = 0
        self.evictions = 0
        self.expirations = 0

    def snapshot(self, size: int) -> CacheStats:
        return CacheStats(
            hits=self.hits,
            misses=self.misses,
            evictions=self.evictions,
            expirations=self.expirations,
            size=size,
        )
