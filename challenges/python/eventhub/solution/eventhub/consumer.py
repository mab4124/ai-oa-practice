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
        """Poll once and process whatever was delivered.

        A handler exception fails only that delivery: it is reported to the broker with
        ``nack`` and the remaining deliveries of the batch are still processed.
        """
        deliveries = self._broker.poll(self._group, max_events)
        succeeded = 0
        failed = 0
        for delivery in deliveries:
            try:
                self._handler(delivery.event)
            except Exception as error:  # noqa: BLE001 - any handler failure is a nack
                self._broker.nack(delivery, error=f"{type(error).__name__}: {error}")
                failed += 1
            else:
                self._broker.ack(delivery)
                succeeded += 1
        return RunResult(succeeded=succeeded, failed=failed)

    def run_until_idle(self, max_rounds: int = 1000) -> RunResult:
        """Keep polling until a poll delivers nothing (or ``max_rounds`` is reached)."""
        total = RunResult()
        for _ in range(max_rounds):
            result = self.run_once()
            if result.total == 0:
                break
            total = total + result
        return total
