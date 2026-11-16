"""CacheBox: a small in-memory cache with TTL expiry and LRU eviction."""

from .cache import Cache
from .clock import Clock, ManualClock, SystemClock
from .config import CacheConfig, validate_ttl
from .eviction import LRUPolicy
from .stats import CacheStats

__all__ = [
    "Cache",
    "CacheConfig",
    "CacheStats",
    "Clock",
    "LRUPolicy",
    "ManualClock",
    "SystemClock",
    "validate_ttl",
]
