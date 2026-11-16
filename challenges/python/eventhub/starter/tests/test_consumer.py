"""The Consumer helper: handler success, handler failure and isolation between events."""

from eventhub import Consumer


def test_consumer_processes_and_acknowledges_events(make_broker, make_event):
    broker = make_broker()
    broker.create_group("billing")
    events = [make_event(payload=n) for n in range(3)]
    for event in events:
        broker.publish(event)
    seen = []

    result = Consumer(broker, "billing", seen.append).run_once()

    assert seen == events
    assert (result.succeeded, result.failed) == (3, 0)
    assert broker.poll("billing") == []
    assert broker.group_stats("billing").acked == 3


def test_failing_handler_is_retried_until_it_succeeds(make_broker, make_event):
    broker = make_broker(max_attempts=5)
    broker.create_group("billing")
    broker.publish(make_event(payload="flaky"))
    calls = []

    def handler(event):
        calls.append(event.payload)
        if len(calls) < 3:
            raise RuntimeError("temporary outage")

    result = Consumer(broker, "billing", handler).run_until_idle()

    assert calls == ["flaky", "flaky", "flaky"]
    assert (result.succeeded, result.failed) == (1, 2)
    assert broker.group_stats("billing").acked == 1
    assert broker.dead_letters("billing") == []


def test_one_failing_event_does_not_block_the_others(make_broker, make_event):
    broker = make_broker(max_attempts=2)
    broker.create_group("billing")
    for payload in ("ok-1", "poison", "ok-2"):
        broker.publish(make_event(payload=payload))
    processed = []

    def handler(event):
        if event.payload == "poison":
            raise ValueError("cannot parse")
        processed.append(event.payload)

    result = Consumer(broker, "billing", handler).run_once()

    assert processed == ["ok-1", "ok-2"]
    assert (result.succeeded, result.failed) == (2, 1)
    stats = broker.group_stats("billing")
    assert stats.acked == 2
    assert stats.pending == 1


def test_poison_event_ends_up_in_the_dead_letter_queue(make_broker, make_event):
    broker = make_broker(max_attempts=3)
    broker.create_group("billing")
    poison = make_event(payload="poison")
    broker.publish(poison)
    broker.publish(make_event(payload="fine"))
    processed = []

    def handler(event):
        if event.payload == "poison":
            raise ValueError("cannot parse")
        processed.append(event.payload)

    result = Consumer(broker, "billing", handler).run_until_idle()

    assert processed == ["fine"]
    assert (result.succeeded, result.failed) == (1, 3)
    (entry,) = broker.dead_letters("billing")
    assert entry.event == poison
    assert entry.attempts == 3
    assert "cannot parse" in entry.error
