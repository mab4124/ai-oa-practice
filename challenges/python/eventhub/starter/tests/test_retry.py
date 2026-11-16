"""Retry policy, attempt counting and the dead-letter queue."""

import pytest

from eventhub import RetryPolicy


def test_retry_policy_backs_off_exponentially():
    policy = RetryPolicy(max_attempts=5, base_delay=2.0, multiplier=3.0, max_delay=30.0)

    assert [policy.delay_for(n) for n in (1, 2, 3, 4)] == [2.0, 6.0, 18.0, 30.0]
    assert policy.should_retry(4) is True
    assert policy.should_retry(5) is False


def test_retry_policy_rejects_invalid_settings():
    with pytest.raises(ValueError):
        RetryPolicy(max_attempts=0)
    with pytest.raises(ValueError):
        RetryPolicy(base_delay=-1)


def test_attempt_number_counts_every_delivery(make_broker, make_event):
    broker = make_broker(max_attempts=5)
    broker.create_group("billing")
    broker.publish(make_event())

    attempts = []
    for _ in range(4):
        (delivery,) = broker.poll("billing")
        attempts.append(delivery.attempt)
        broker.nack(delivery, error="still failing")

    assert attempts == [1, 2, 3, 4]


def test_event_is_dead_lettered_after_the_last_attempt(make_broker, make_event):
    broker = make_broker(max_attempts=3)
    broker.create_group("billing")
    event = make_event()
    broker.publish(event)

    for _ in range(3):
        (delivery,) = broker.poll("billing")
        broker.nack(delivery, error="poison message")

    assert broker.poll("billing") == []
    dead = broker.dead_letters("billing")
    assert len(dead) == 1
    assert dead[0].event == event
    assert dead[0].attempts == 3
    assert broker.group_stats("billing").dead_lettered == 1


def test_dead_letter_preserves_the_original_event(make_broker, make_event, clock):
    broker = make_broker(max_attempts=1)
    broker.create_group("billing")
    event = make_event(topic="orders.refunded", payload={"order": 7, "amount": 12.5}, headers={"trace-id": "abc123"})
    broker.publish(event)
    clock.advance(42)

    (delivery,) = broker.poll("billing")
    broker.nack(delivery, error="ValueError: bad amount")

    (entry,) = broker.dead_letters("billing")
    assert entry.event is event
    assert entry.event.id == event.id
    assert entry.event.topic == "orders.refunded"
    assert entry.event.payload == {"order": 7, "amount": 12.5}
    assert entry.event.headers["trace-id"] == "abc123"
    assert entry.event.timestamp == event.timestamp
    assert entry.group == "billing"
    assert entry.error == "ValueError: bad amount"
    assert entry.failed_at == 42


def test_retry_waits_for_the_backoff_delay(make_broker, make_event, clock):
    broker = make_broker(max_attempts=3, base_delay=10.0)
    broker.create_group("billing")
    broker.publish(make_event())

    (delivery,) = broker.poll("billing")
    broker.nack(delivery)

    assert broker.poll("billing") == []
    clock.advance(9)
    assert broker.poll("billing") == []
    clock.advance(1)
    (retry,) = broker.poll("billing")
    assert retry.attempt == 2
