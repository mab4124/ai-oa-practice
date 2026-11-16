"""A consumer: pulls deliveries for one group and feeds them to a handler."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Callable

from .broker import Broker
from .event import Event

Handler = Callable[[Event], None]


@dataclass(frozen=True)
class RunResult:
    """How many deliveries a run handled successfully and how many failed."""

    succeeded: int = 0
    failed: int = 0

    def __add__(self, other: "RunResult") -> "RunResult":
        return RunResult(self.succeeded + other.succeeded, self.failed + other.failed)

    @property
    def total(self) -> int:
        return self.succeeded + self.failed


class Consumer:
    """Processes events for one consumer group.

    The handler is called once per delivery. Returning normally means the event was
    processed; raising an exception means it was not.
    """

    def __init__(self, broker: Broker, group: str, handler: Handler) -> None:
        self._broker = broker
        self._group = group
        self._handler = handler

    @property
    def group(self) -> str:
        return self._group

    def run_once(self, max_events: int = 10) -> RunResult:
        """Poll once and process whatever was delivered."""
        deliveries = self._broker.poll(self._group, max_events)
        succeeded = 0
        for delivery in deliveries:
            self._handler(delivery.event)
            self._broker.ack(delivery)
            succeeded += 1
        return RunResult(succeeded=succeeded)

    def run_until_idle(self, max_rounds: int = 1000) -> RunResult:
        """Keep polling until a poll delivers nothing (or ``max_rounds`` is reached)."""
        total = RunResult()
        for _ in range(max_rounds):
            result = self.run_once()
            if result.total == 0:
                break
            total = total + result
        return total
