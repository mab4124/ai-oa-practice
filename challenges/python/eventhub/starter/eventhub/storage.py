"""Storage primitives: the append-only event log and the dead-letter queue."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Dict, List, Optional

from .event import Event


class EventLog:
    """An append-only, in-memory sequence of events addressed by offset."""

    def __init__(self) -> None:
        self._events: List[Event] = []
        self._offset_by_id: Dict[str, int] = {}

    def __len__(self) -> int:
        return len(self._events)

    def append(self, event: Event) -> int:
        """Store ``event`` and return its offset."""
        offset = len(self._events)
        self._events.append(event)
        self._offset_by_id.setdefault(event.id, offset)
        return offset

    def get(self, offset: int) -> Event:
        return self._events[offset]

    def read(self, start: int, limit: int) -> List[Event]:
        """Up to ``limit`` events beginning at offset ``start``."""
        return self._events[start : start + limit]

    def offset_of(self, event_id: str) -> Optional[int]:
        """Offset of the first event stored with ``event_id``, or None."""
        return self._offset_by_id.get(event_id)


@dataclass(frozen=True)
class DeadLetter:
    """An event a consumer group gave up on, kept for inspection and replay.

    event:     the original event, unchanged
    group:     the consumer group that could not process it
    attempts:  how many delivery attempts were made
    error:     description of the last failure
    failed_at: broker time at which the event was dead-lettered
    """

    event: Event
    group: str
    attempts: int
    error: Optional[str]
    failed_at: float


class DeadLetterQueue:
    """Dead letters of one consumer group, oldest first."""

    def __init__(self) -> None:
        self._entries: List[DeadLetter] = []

    def __len__(self) -> int:
        return len(self._entries)

    def add(self, entry: DeadLetter) -> None:
        self._entries.append(entry)

    def entries(self) -> List[DeadLetter]:
        return list(self._entries)
