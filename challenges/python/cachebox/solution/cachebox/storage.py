"""Entry storage.

``Storage`` only knows how to keep entries and answer questions about them. It has no
opinion about eviction order (see ``eviction.py``) or statistics (see ``stats.py``).
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Dict, Hashable, List, Optional


@dataclass
class Entry:
    """A stored value and the time at which it stops being valid."""

    value: Any
    expires_at: Optional[float] = None

    def is_expired(self, now: float) -> bool:
        """An entry with TTL ``t`` stored at time ``s`` is valid for ``s <= now < s + t``."""
        if self.expires_at is None:
            return False
        return now >= self.expires_at


class Storage:
    def __init__(self) -> None:
        self._entries: Dict[Hashable, Entry] = {}

    def __len__(self) -> int:
        return len(self._entries)

    def find(self, key: Hashable) -> Optional[Entry]:
        return self._entries.get(key)

    def put(self, key: Hashable, entry: Entry) -> None:
        self._entries[key] = entry

    def remove(self, key: Hashable) -> Optional[Entry]:
        return self._entries.pop(key, None)

    def clear(self) -> None:
        self._entries.clear()

    def expired_keys(self, now: float) -> List[Hashable]:
        """Keys whose entries are no longer valid at ``now``."""
        return [key for key, entry in self._entries.items() if entry.is_expired(now)]

    def live_count(self, now: float) -> int:
        return sum(1 for entry in self._entries.values() if not entry.is_expired(now))
