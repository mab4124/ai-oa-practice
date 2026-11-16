"""Evaluation: delivery state edge cases, ordering, ack timeouts and statistics."""

import pytest

from eventhub import GroupExistsError, RetryPolicy, UnknownGroupError


def test_in_flight_event_is_not_delivered_twice(make_broker, make_event):
    broker = make_broker()
    broker.create_group("g")
    broker.publish(make_event())

    assert len(broker.poll("g")) == 1
    assert broker.poll("g") == []
    stats = broker.group_stats("g")
    assert (stats.pending, stats.in_flight, stats.acked, stats.dead_lettered) == (0, 1, 0, 0)


def test_max_events_limits_a_poll_and_order_follows_the_log(make_broker, make_event):
    broker = make_broker()
    broker.create_group("g")
    events = [make_event(payload=n) for n in range(5)]
    for event in events:
        broker.publish(event)

    first = broker.poll("g", max_events=2)
    second = broker.poll("g", max_events=10)

    assert [d.event.payload for d in first] == [0, 1]
    assert [d.offset for d in first] == [0, 1]
    assert [d.event.payload for d in second] == [2, 3, 4]


def test_retried_event_is_delivered_before_newer_events(make_broker, make_event):
    broker = make_broker()
    broker.create_group("g")
    for n in range(3):
        broker.publish(make_event(payload=n))

    (first,) = broker.poll("g")
    broker.nack(first)
    batch = broker.poll("g", max_events=3)

    assert [(d.event.payload, d.attempt) for d in batch] == [(0, 2), (1, 1), (2, 1)]


def test_event_waiting_for_backoff_does_not_block_later_events(make_broker, make_event, clock):
    broker = make_broker(base_delay=30.0)
    broker.create_group("g")
    broker.publish(make_event(payload="slow"))
    broker.publish(make_event(payload="next"))

    (first,) = broker.poll("g")
    broker.nack(first)

    (second,) = broker.poll("g")
    assert second.event.payload == "next"
    broker.ack(second)
    clock.advance(30)
    (retry,) = broker.poll("g")
    assert (retry.event.payload, retry.attempt) == ("slow", 2)


def test_backoff_grows_with_each_failure(make_broker, make_event, clock):
    broker = make_broker(max_attempts=4, base_delay=5.0, multiplier=2.0, max_delay=12.0)
    broker.create_group("g")
    broker.publish(make_event())

    waits = []
    for expected_delay in (5.0, 10.0, 12.0):
        (delivery,) = broker.poll("g")
        broker.nack(delivery)
        clock.advance(expected_delay - 0.5)
        waits.append(len(broker.poll("g")))
        clock.advance(0.5)

    assert waits == [0, 0, 0]
    (last,) = broker.poll("g")
    assert last.attempt == 4


def test_single_attempt_policy_dead_letters_on_first_failure(make_broker, make_event):
    broker = make_broker(max_attempts=1)
    broker.create_group("g")
    broker.publish(make_event())

    (delivery,) = broker.poll("g")
    broker.nack(delivery, error="nope")

    assert broker.poll("g") == []
    (entry,) = broker.dead_letters("g")
    assert (entry.attempts, entry.error) == (1, "nope")


def test_group_specific_policy_overrides_the_default(make_broker, make_event):
    broker = make_broker(max_attempts=5)
    broker.create_group("patient")
    broker.create_group("strict", retry_policy=RetryPolicy(max_attempts=1))
    broker.publish(make_event())

    for group in ("patient", "strict"):
        (delivery,) = broker.poll(group)
        broker.nack(delivery)

    assert len(broker.dead_letters("strict")) == 1
    assert broker.dead_letters("patient") == []
    assert len(broker.poll("patient")) == 1


def test_dead_letter_in_one_group_does_not_affect_another(make_broker, make_event):
    broker = make_broker(max_attempts=1)
    broker.create_group("a")
    broker.create_group("b")
    event = make_event()
    broker.publish(event)

    (delivery,) = broker.poll("a")
    broker.nack(delivery)

    assert [d.event for d in broker.poll("b")] == [event]
    assert broker.dead_letters("b") == []
    assert broker.group_stats("b").in_flight == 1


def test_ack_and_nack_report_whether_they_changed_anything(make_broker, make_event):
    broker = make_broker(max_attempts=1)
    broker.create_group("g")
    broker.publish(make_event())
    broker.publish(make_event())

    acked, dead = broker.poll("g", max_events=2)
    assert broker.ack(acked) is True
    assert broker.ack(acked) is False
    assert broker.nack(acked) is False

    assert broker.nack(dead) is True
    assert broker.nack(dead) is False
    assert broker.ack(dead) is False
    assert len(broker.dead_letters("g")) == 1


def test_unacknowledged_delivery_is_redelivered_after_the_ack_timeout(make_broker, make_event, clock):
    broker = make_broker(ack_timeout=30.0)
    broker.create_group("g")
    broker.publish(make_event())

    (first,) = broker.poll("g")
    clock.advance(29)
    assert broker.poll("g") == []
    clock.advance(1)
    (second,) = broker.poll("g")

    assert (first.attempt, second.attempt) == (1, 2)
    assert second.event == first.event


def test_repeated_ack_timeouts_end_in_the_dead_letter_queue(make_broker, make_event, clock):
    broker = make_broker(max_attempts=2, ack_timeout=10.0)
    broker.create_group("g")
    broker.publish(make_event())

    broker.poll("g")
    clock.advance(10)
    broker.poll("g")
    clock.advance(10)

    assert broker.poll("g") == []
    (entry,) = broker.dead_letters("g")
    assert entry.attempts == 2
    assert entry.error == "ack timeout"
    assert entry.failed_at == 20


def test_late_ack_settles_the_event_and_stale_nack_is_ignored(make_broker, make_event, clock):
    broker = make_broker(max_attempts=5, ack_timeout=10.0)
    broker.create_group("g")
    broker.publish(make_event(payload="slow-1"))
    broker.publish(make_event(payload="slow-2"))

    first, second = broker.poll("g", max_events=2)
    clock.advance(10)
    retried = broker.poll("g", max_events=2)
    assert [d.attempt for d in retried] == [2, 2]

    # The original consumer finally finishes the first event: the work is done.
    assert broker.ack(first) is True
    # ... and reports a failure for an attempt that is no longer current: ignored.
    assert broker.nack(second, error="too late") is False

    stats = broker.group_stats("g")
    assert (stats.acked, stats.in_flight) == (1, 1)
    assert broker.ack(retried[1]) is True
    assert broker.poll("g") == []


def test_statistics_always_add_up_to_the_log_length(make_broker, make_event):
    broker = make_broker(max_attempts=2)
    broker.create_group("g")
    for n in range(6):
        broker.publish(make_event(payload=n))

    def total():
        stats = broker.group_stats("g")
        return stats.pending + stats.in_flight + stats.acked + stats.dead_lettered

    assert total() == 6
    batch = broker.poll("g", max_events=4)
    assert total() == 6
    broker.ack(batch[0])
    broker.nack(batch[1])
    broker.nack(batch[2])
    assert total() == 6
    for delivery in broker.poll("g", max_events=10):
        broker.nack(delivery)

    stats = broker.group_stats("g")
    assert total() == 6
    assert stats.acked == 1
    assert stats.in_flight == 1  # batch[3] was never settled
    assert stats.dead_lettered == 2  # payloads 1 and 2 failed twice
    assert stats.pending == 2  # payloads 4 and 5 failed once


def test_group_created_later_still_receives_earlier_events(make_broker, make_event):
    broker = make_broker()
    first = make_event()
    broker.publish(first)
    broker.create_group("late")
    second = make_event()
    broker.publish(second)

    assert [d.event for d in broker.poll("late", max_events=5)] == [first, second]


def test_group_and_argument_validation(make_broker, make_event):
    broker = make_broker()
    broker.create_group("g")
    with pytest.raises(GroupExistsError):
        broker.create_group("g")
    with pytest.raises(ValueError):
        broker.poll("g", max_events=0)
    for call in (broker.dead_letters, broker.group_stats):
        with pytest.raises(UnknownGroupError):
            call("missing")
