"""The public cache facade.

``Cache`` coordinates three collaborators:

* ``Storage``      - holds entries and their expiry times
* ``LRUPolicy``    - decides which key to evict when the cache is full
* ``StatsRecorder``- counts hits, misses, evictions and expirations

See README.md for the behaviour the cache promises to callers.
"""

from __future__ import annotations

import threading
from typing import Any, Callable, Hashable, List, Optional

from .clock import Clock, SystemClock
from .config import CacheConfig, validate_ttl
from .eviction import LRUPolicy
from .stats import CacheStats, StatsRecorder
from .storage import Entry, Storage

_MISSING = object()


class Cache:
    def __init__(self, config: Optional[CacheConfig] = None, clock: Optional[Clock] = None) -> None:
        self._config = config or CacheConfig()
        self._clock: Clock = clock or SystemClock()
        self._storage = Storage()
        self._policy = LRUPolicy()
        self._recorder = StatsRecorder()
        # Re-entrant so that get_or_set can hold the lock across get() and set().
        self._lock = threading.RLock()

    @property
    def config(self) -> CacheConfig:
        return self._config

    # ------------------------------------------------------------------ reads

    def get(self, key: Hashable, default: Any = None) -> Any:
        """Return the live value for ``key`` or ``default``. Counts a hit or a miss."""
        with self._lock:
            entry = self._storage.find(key)
            if entry is None:
                self._recorder.miss()
                return default
            if entry.is_expired(self._clock.now()):
                self._drop(key)
                self._recorder.expiration()
                self._recorder.miss()
                return default
            self._policy.touch(key)
            self._recorder.hit()
            return entry.value

    def peek(self, key: Hashable, default: Any = None) -> Any:
        """Like ``get`` but with no side effects: no statistics, no recency update."""
        with self._lock:
            entry = self._storage.find(key)
            if entry is None or entry.is_expired(self._clock.now()):
                return default
            return entry.value

    def __contains__(self, key: Hashable) -> bool:
        with self._lock:
            return not self._is_expired(key, self._clock.now())

    def __len__(self) -> int:
        with self._lock:
            return self._storage.live_count(self._clock.now())

    def keys(self) -> List[Hashable]:
        """Live keys, least recently used first."""
        with self._lock:
            now = self._clock.now()
            return [key for key in self._policy.keys() if not self._is_expired(key, now)]

    # ----------------------------------------------------------------- writes

    def set(self, key: Hashable, value: Any, ttl: Optional[float] = None) -> None:
        """Store ``value`` under ``key``.

        ``ttl`` is in seconds. When omitted, the configured ``default_ttl`` applies.
        """
        if ttl is None:
            ttl = self._config.default_ttl
        if ttl is not None:
            ttl = validate_ttl(ttl)
        with self._lock:
            expires_at = None if ttl is None else self._clock.now() + ttl
            if self._storage.find(key) is None:
                # Only a brand-new key can push the cache over capacity.
                self._make_room()
            self._storage.put(key, Entry(value, expires_at))
            self._policy.touch(key)

    def get_or_set(self, key: Hashable, factory: Callable[[], Any], ttl: Optional[float] = None) -> Any:
        """Return the live value for ``key``, computing and storing it if absent.

        ``factory`` is called at most once per missing key, even when several threads ask
        for the same key at the same time.
        """
        with self._lock:
            value = self.get(key, _MISSING)
            if value is _MISSING:
                value = factory()
                self.set(key, value, ttl)
            return value

    def delete(self, key: Hashable) -> bool:
        """Remove ``key``. Returns True if a live entry was removed."""
        with self._lock:
            entry = self._storage.remove(key)
            self._policy.forget(key)
            return entry is not None and not entry.is_expired(self._clock.now())

    def clear(self) -> None:
        """Remove every entry. Statistics are kept; see ``reset_stats``."""
        with self._lock:
            self._storage.clear()
            self._policy.clear()

    def purge_expired(self) -> int:
        """Remove every expired entry now. Returns how many were removed."""
        with self._lock:
            return self._purge_expired_locked()

    # ------------------------------------------------------------- statistics

    def stats(self) -> CacheStats:
        with self._lock:
            return self._recorder.snapshot(size=self._storage.live_count(self._clock.now()))

    def reset_stats(self) -> None:
        with self._lock:
            self._recorder.reset()

    # --------------------------------------------------------------- internal

    def _is_expired(self, key: Hashable, now: float) -> bool:
        entry = self._storage.find(key)
        return entry is None or entry.is_expired(now)

    def _drop(self, key: Hashable) -> None:
        self._storage.remove(key)
        self._policy.forget(key)

    def _purge_expired_locked(self) -> int:
        expired = self._storage.expired_keys(self._clock.now())
        for key in expired:
            self._drop(key)
        self._recorder.expiration(len(expired))
        return len(expired)

    def _make_room(self) -> None:
        """Ensure there is space for one more entry: expired entries go first, then LRU."""
        if len(self._storage) < self._config.max_size:
            return
        self._purge_expired_locked()
        while len(self._storage) >= self._config.max_size:
            self._drop(self._policy.victim())
            self._recorder.eviction()
