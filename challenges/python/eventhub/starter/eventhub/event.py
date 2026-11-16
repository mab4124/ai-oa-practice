"""The event model."""

from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from types import MappingProxyType
from typing import Any, Mapping, Optional

from .clock import Clock, SystemClock


@dataclass(frozen=True)
class Event:
    """An immutable fact published to the broker.

    id:        unique identifier chosen by the publisher; the basis for de-duplication
    topic:     a routing label such as ``"orders.created"``
    payload:   application data; the broker never inspects it
    timestamp: when the event was created, according to the publisher's clock
    headers:   read-only string metadata (trace ids, content type, ...)
    """

    id: str
    topic: str
    payload: Any
    timestamp: float
    headers: Mapping[str, str] = field(default_factory=dict)

    def __post_init__(self) -> None:
        if not isinstance(self.id, str) or not self.id:
            raise ValueError("an event needs a non-empty string id")
        if not isinstance(self.topic, str) or not self.topic:
            raise ValueError("an event needs a non-empty topic")
        object.__setattr__(self, "headers", MappingProxyType(dict(self.headers)))


def new_event(
    topic: str,
    payload: Any = None,
    *,
    event_id: Optional[str] = None,
    headers: Optional[Mapping[str, str]] = None,
    clock: Optional[Clock] = None,
) -> Event:
    """Create an event, generating an id and timestamp when they are not supplied."""
    return Event(
        id=event_id or uuid.uuid4().hex,
        topic=topic,
        payload=payload,
        timestamp=(clock or SystemClock()).now(),
        headers=headers or {},
    )
