"""Eviction policy.

The policy tracks *recency* only. It never touches stored values, so it can be tested
(and replaced) independently of ``Storage``.
"""

from __future__ import annotations

from collections import OrderedDict
from typing import Hashable, List


class LRUPolicy:
    """Least-recently-used ordering.

    Keys are kept from least recently used (first) to most recently used (last).
    ``victim()`` therefore returns the first key.
    """

    def __init__(self) -> None:
        self._order: "OrderedDict[Hashable, None]" = OrderedDict()

    def __len__(self) -> int:
        return len(self._order)

    def touch(self, key: Hashable) -> None:
        """Record that ``key`` was just used, making it the most recently used key."""
        if key in self._order:
            self._order.move_to_end(key)
        else:
            self._order[key] = None

    def forget(self, key: Hashable) -> None:
        """Stop tracking ``key``. Unknown keys are ignored."""
        self._order.pop(key, None)

    def victim(self) -> Hashable:
        """The key that should be evicted next."""
        if not self._order:
            raise LookupError("no keys are being tracked")
        return next(iter(self._order))

    def keys(self) -> List[Hashable]:
        """Tracked keys, least recently used first."""
        return list(self._order)

    def clear(self) -> None:
        self._order.clear()
