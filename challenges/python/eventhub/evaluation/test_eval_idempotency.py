"""Evaluation: duplicate publishing and consumer robustness."""

from eventhub import Consumer


def test_duplicate_publish_after_processing_is_not_delivered_again(make_broker, make_event):
    broker = make_broker()
    broker.create_group("g")
    event = make_event(event_id="pay-1")
    broker.publish(event)
    (delivery,) = broker.poll("g")
    broker.ack(delivery)

    result = broker.publish(make_event(event_id="pay-1", payload="retry from publisher"))

    assert result.duplicate is True
    assert result.offset == 0
    assert broker.poll("g") == []
    assert broker.event_count() == 1
    assert broker.group_stats("g").acked == 1


def test_duplicates_are_detected_among_many_events(make_broker, make_event):
    broker = make_broker()
    broker.create_group("g")
    offsets = [broker.publish(make_event(event_id=f"id-{n % 4}", payload=n)).offset for n in range(12)]

    assert offsets == [0, 1, 2, 3] * 3
    assert broker.event_count() == 4
    assert [d.event.payload for d in broker.poll("g", max_events=20)] == [0, 1, 2, 3]


def test_duplicate_of_a_dead_lettered_event_stays_dead(make_broker, make_event):
    broker = make_broker(max_attempts=1)
    broker.create_group("g")
    broker.publish(make_event(event_id="bad"))
    (delivery,) = broker.poll("g")
    broker.nack(delivery, error="boom")

    assert broker.publish(make_event(event_id="bad")).duplicate is True
    assert broker.poll("g") == []
    assert len(broker.dead_letters("g")) == 1


def test_consumer_keeps_broker_state_consistent_when_handlers_fail(make_broker, make_event):
    broker = make_broker(max_attempts=2)
    broker.create_group("g")
    for n in range(10):
        broker.publish(make_event(payload=n))
    processed = []

    def handler(event):
        if event.payload % 3 == 0:
            raise RuntimeError(f"cannot handle {event.payload}")
        processed.append(event.payload)

    result = Consumer(broker, "g", handler).run_until_idle()

    assert sorted(processed) == [1, 2, 4, 5, 7, 8]
    assert result.succeeded == 6
    assert result.failed == 8  # payloads 0, 3, 6, 9 each fail twice
    stats = broker.group_stats("g")
    assert (stats.pending, stats.in_flight, stats.acked, stats.dead_lettered) == (0, 0, 6, 4)
    assert [entry.event.payload for entry in broker.dead_letters("g")] == [0, 3, 6, 9]
    assert all(entry.attempts == 2 for entry in broker.dead_letters("g"))


def test_consumer_respects_max_events_and_leaves_the_rest(make_broker, make_event):
    broker = make_broker()
    broker.create_group("g")
    for n in range(5):
        broker.publish(make_event(payload=n))
    seen = []

    result = Consumer(broker, "g", lambda event: seen.append(event.payload)).run_once(max_events=2)

    assert seen == [0, 1]
    assert result.total == 2
    assert broker.group_stats("g").pending == 3


def test_two_consumers_in_different_groups_do_not_interfere(make_broker, make_event):
    broker = make_broker(max_attempts=1)
    broker.create_group("audit")
    broker.create_group("email")
    for n in range(4):
        broker.publish(make_event(payload=n))
    audited = []

    def failing(event):
        raise RuntimeError("smtp down")

    email_result = Consumer(broker, "email", failing).run_until_idle()
    audit_result = Consumer(broker, "audit", lambda event: audited.append(event.payload)).run_until_idle()

    assert (email_result.succeeded, email_result.failed) == (0, 4)
    assert (audit_result.succeeded, audit_result.failed) == (4, 0)
    assert audited == [0, 1, 2, 3]
    assert len(broker.dead_letters("email")) == 4
    assert broker.dead_letters("audit") == []
