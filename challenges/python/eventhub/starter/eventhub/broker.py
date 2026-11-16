"""The broker: an event log plus per-group delivery bookkeeping.

Current state (v0.3)
--------------------
Delivery is *at-most-once*. Each consumer group keeps a single offset into the log.
``poll`` hands out the next events and advances the offset straight away, so an event a
consumer fails to process is simply gone for that group. ``ack`` and ``nack`` exist so
that consumers written against the planned API keep working, but they do not do anything
useful yet, and nothing is ever dead-lettered.

README.md describes the delivery guarantees EventHub is meant to provide.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Dict, List, Optional

from .clock import Clock, SystemClock
from .errors import GroupExistsError, UnknownGroupError
from .event import Event
from .retry import RetryPolicy
from .storage import DeadLetter, EventLog


@dataclass(frozen=True)
class PublishResult:
    """Outcome of ``Broker.publish``.

    offset:    position of the event in the log
    duplicate: True when an event with the same id had already been published
    """

    offset: int
    duplicate: bool = False


@dataclass(frozen=True)
class Delivery:
    """One attempt to hand an event to a consumer group.

    attempt is 1 for the first delivery of an event to a group and increases by one with
    every redelivery.
    """

    event: Event
    group: str
    attempt: int
    offset: int


@dataclass(frozen=True)
class GroupStats:
    """Where a group's events currently are. The four counts add up to the log length.

    pending:       waiting to be delivered (never delivered, or waiting for a retry)
    in_flight:     delivered and awaiting ack/nack
    acked:         processed successfully
    dead_lettered: given up on
    """

    pending: int
    in_flight: int
    acked: int
    dead_lettered: int


class Broker:
    def __init__(
        self,
        clock: Optional[Clock] = None,
        retry_policy: Optional[RetryPolicy] = None,
        ack_timeout: Optional[float] = None,
    ) -> None:
        if ack_timeout is not None and ack_timeout <= 0:
            raise ValueError("ack_timeout must be positive")
        self._clock: Clock = clock or SystemClock()
        self._default_policy = retry_policy or RetryPolicy()
        self._ack_timeout = ack_timeout
        self._log = EventLog()
        self._offsets: Dict[str, int] = {}
        self._policies: Dict[str, RetryPolicy] = {}

    # ------------------------------------------------------------------ groups

    def create_group(self, name: str, retry_policy: Optional[RetryPolicy] = None) -> None:
        """Register a consumer group. It will receive every event in the log."""
        if not isinstance(name, str) or not name:
            raise ValueError("a group needs a non-empty name")
        if name in self._offsets:
            raise GroupExistsError(name)
        self._offsets[name] = 0
        self._policies[name] = retry_policy or self._default_policy

    def groups(self) -> List[str]:
        return sorted(self._offsets)

    def _require_group(self, group: str) -> None:
        if group not in self._offsets:
            raise UnknownGroupError(group)

    # --------------------------------------------------------------- publishing

    def publish(self, event: Event) -> PublishResult:
        """Append ``event`` to the log so every group can consume it."""
        offset = self._log.append(event)
        return PublishResult(offset=offset)

    def event_count(self) -> int:
        return len(self._log)

    # ---------------------------------------------------------------- consuming

    def poll(self, group: str, max_events: int = 1) -> List[Delivery]:
        """Return up to ``max_events`` deliveries for ``group``, oldest event first."""
        self._require_group(group)
        if max_events < 1:
            raise ValueError("max_events must be >= 1")
        start = self._offsets[group]
        events = self._log.read(start, max_events)
        self._offsets[group] = start + len(events)
        return [Delivery(event=event, group=group, attempt=1, offset=start + index) for index, event in enumerate(events)]

    def ack(self, delivery: Delivery) -> bool:
        """Confirm that ``delivery`` was processed."""
        self._require_group(delivery.group)
        return True

    def nack(self, delivery: Delivery, error: Optional[str] = None) -> bool:
        """Report that processing ``delivery`` failed."""
        self._require_group(delivery.group)
        return False

    # --------------------------------------------------------------- inspection

    def dead_letters(self, group: str) -> List[DeadLetter]:
        """Events ``group`` gave up on, oldest first."""
        self._require_group(group)
        return []

    def group_stats(self, group: str) -> GroupStats:
        self._require_group(group)
        consumed = self._offsets[group]
        return GroupStats(pending=len(self._log) - consumed, in_flight=0, acked=consumed, dead_lettered=0)
