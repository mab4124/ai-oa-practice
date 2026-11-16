import itertools

import pytest

from eventhub import Broker, ManualClock, RetryPolicy, new_event


@pytest.fixture
def clock():
    return ManualClock()


@pytest.fixture
def make_broker(clock):
    """Build a broker on the test's manual clock. Retries are immediate by default."""

    def _make(max_attempts=3, base_delay=0.0, multiplier=2.0, max_delay=None, ack_timeout=None):
        policy = RetryPolicy(max_attempts=max_attempts, base_delay=base_delay, multiplier=multiplier, max_delay=max_delay)
        return Broker(clock=clock, retry_policy=policy, ack_timeout=ack_timeout)

    return _make


@pytest.fixture
def make_event(clock):
    """Create events with predictable ids: evt-1, evt-2, ..."""
    counter = itertools.count(1)

    def _make(topic="orders.created", payload=None, event_id=None, headers=None):
        return new_event(topic, payload, event_id=event_id or f"evt-{next(counter)}", headers=headers, clock=clock)

    return _make
