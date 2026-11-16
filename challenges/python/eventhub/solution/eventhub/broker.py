"""The broker: an event log plus per-group delivery bookkeeping.

Delivery is *at-least-once* per consumer group. Every group tracks each event in the log
separately: an event stays with the group until it is acknowledged or, after the retry
policy is exhausted, moved to that group's dead-letter queue.

README.md describes the delivery guarantees in full.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Dict, List, Optional

from .clock import Clock, SystemClock
from .errors import GroupExistsError, UnknownGroupError
from .event import Event
from .retry import RetryPolicy
from .storage import DeadLetter, DeadLetterQueue, EventLog

_PENDING = "pending"
_IN_FLIGHT = "in_flight"
_ACKED = "acked"
_DEAD = "dead"

ACK_TIMEOUT_ERROR = "ack timeout"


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


@dataclass
class _Tracking:
    """Delivery state of one event for one group."""

    status: str = _PENDING
    attempts: int = 0
    available_at: float = 0.0
    ack_deadline: Optional[float] = None


@dataclass
class _Group:
    name: str
    policy: RetryPolicy
    tracking: Dict[int, _Tracking] = field(default_factory=dict)
    dead: DeadLetterQueue = field(default_factory=DeadLetterQueue)
    # Every offset below this one is acked or dead-lettered, so polls can skip them.
    settled_below: int = 0

    def track(self, offset: int) -> _Tracking:
        state = self.tracking.get(offset)
        if state is None:
            state = _Tracking()
            self.tracking[offset] = state
        return state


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
        self._groups: Dict[str, _Group] = {}

    # ------------------------------------------------------------------ groups

    def create_group(self, name: str, retry_policy: Optional[RetryPolicy] = None) -> None:
        """Register a consumer group. It will receive every event in the log."""
        if not isinstance(name, str) or not name:
            raise ValueError("a group needs a non-empty name")
        if name in self._groups:
            raise GroupExistsError(name)
        self._groups[name] = _Group(name=name, policy=retry_policy or self._default_policy)

    def groups(self) -> List[str]:
        return sorted(self._groups)

    def _require_group(self, group: str) -> _Group:
        try:
            return self._groups[group]
        except KeyError:
            raise UnknownGroupError(group) from None

    # --------------------------------------------------------------- publishing

    def publish(self, event: Event) -> PublishResult:
        """Append ``event`` to the log so every group can consume it.

        Publishing is idempotent on the event id: a second event with an id that is
        already in the log is not stored and is reported as a duplicate.
        """
        existing = self._log.offset_of(event.id)
        if existing is not None:
            return PublishResult(offset=existing, duplicate=True)
        return PublishResult(offset=self._log.append(event))

    def event_count(self) -> int:
        return len(self._log)

    # ---------------------------------------------------------------- consuming

    def poll(self, group: str, max_events: int = 1) -> List[Delivery]:
        """Return up to ``max_events`` deliveries for ``group``, oldest event first."""
        state = self._require_group(group)
        if max_events < 1:
            raise ValueError("max_events must be >= 1")
        now = self._clock.now()
        self._expire_in_flight(state, now)

        deliveries: List[Delivery] = []
        for offset in range(state.settled_below, len(self._log)):
            if len(deliveries) >= max_events:
                break
            tracking = state.track(offset)
            if tracking.status != _PENDING or tracking.available_at > now:
                continue
            tracking.status = _IN_FLIGHT
            tracking.attempts += 1
            tracking.ack_deadline = None if self._ack_timeout is None else now + self._ack_timeout
            deliveries.append(Delivery(event=self._log.get(offset), group=group, attempt=tracking.attempts, offset=offset))
        return deliveries

    def ack(self, delivery: Delivery) -> bool:
        """Confirm that ``delivery`` was processed.

        Returns True if this call settled the event for the group. Acknowledging an event
        that is already acknowledged or dead-lettered returns False. A late ack - for an
        attempt that has since timed out or been retried - still settles the event.
        """
        state = self._require_group(delivery.group)
        tracking = state.tracking.get(delivery.offset)
        if tracking is None or tracking.attempts == 0 or tracking.status in (_ACKED, _DEAD):
            return False
        tracking.status = _ACKED
        tracking.ack_deadline = None
        self._advance_settled(state)
        return True

    def nack(self, delivery: Delivery, error: Optional[str] = None) -> bool:
        """Report that processing ``delivery`` failed.

        Returns True if the failure was recorded. A nack is ignored (False) unless it
        refers to the attempt that is currently in flight.
        """
        state = self._require_group(delivery.group)
        tracking = state.tracking.get(delivery.offset)
        if tracking is None or tracking.status != _IN_FLIGHT or tracking.attempts != delivery.attempt:
            return False
        self._fail(state, delivery.offset, tracking, error, self._clock.now())
        return True

    # --------------------------------------------------------------- inspection

    def dead_letters(self, group: str) -> List[DeadLetter]:
        """Events ``group`` gave up on, oldest first."""
        return self._require_group(group).dead.entries()

    def group_stats(self, group: str) -> GroupStats:
        state = self._require_group(group)
        self._expire_in_flight(state, self._clock.now())
        counts = {_PENDING: 0, _IN_FLIGHT: 0, _ACKED: 0, _DEAD: 0}
        for offset in range(len(self._log)):
            tracking = state.tracking.get(offset)
            counts[tracking.status if tracking else _PENDING] += 1
        return GroupStats(
            pending=counts[_PENDING],
            in_flight=counts[_IN_FLIGHT],
            acked=counts[_ACKED],
            dead_lettered=counts[_DEAD],
        )

    # ----------------------------------------------------------------- internal

    def _expire_in_flight(self, state: _Group, now: float) -> None:
        """Treat deliveries whose ack deadline has passed as failed attempts."""
        if self._ack_timeout is None:
            return
        for offset in sorted(state.tracking):
            tracking = state.tracking[offset]
            if tracking.status == _IN_FLIGHT and tracking.ack_deadline is not None and tracking.ack_deadline <= now:
                self._fail(state, offset, tracking, ACK_TIMEOUT_ERROR, now)

    def _fail(self, state: _Group, offset: int, tracking: _Tracking, error: Optional[str], now: float) -> None:
        tracking.ack_deadline = None
        if state.policy.should_retry(tracking.attempts):
            tracking.status = _PENDING
            tracking.available_at = now + state.policy.delay_for(tracking.attempts)
            return
        tracking.status = _DEAD
        state.dead.add(
            DeadLetter(
                event=self._log.get(offset),
                group=state.name,
                attempts=tracking.attempts,
                error=error,
                failed_at=now,
            )
        )
        self._advance_settled(state)

    def _advance_settled(self, state: _Group) -> None:
        while state.settled_below < len(self._log):
            tracking = state.tracking.get(state.settled_below)
            if tracking is None or tracking.status not in (_ACKED, _DEAD):
                break
            state.settled_below += 1
