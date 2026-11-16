"""Publishing, consumer groups, acknowledgement and de-duplication."""

import pytest

from eventhub import UnknownGroupError


def test_published_event_is_delivered_to_a_group(make_broker, make_event):
    broker = make_broker()
    broker.create_group("billing")
    event = make_event(payload={"order": 1})

    result = broker.publish(event)
    deliveries = broker.poll("billing")

    assert result.offset == 0
    assert result.duplicate is False
    assert [d.event for d in deliveries] == [event]
    assert deliveries[0].attempt == 1
    assert deliveries[0].group == "billing"


def test_every_group_receives_the_same_event(make_broker, make_event):
    broker = make_broker()
    broker.create_group("billing")
    broker.create_group("shipping")
    event = make_event()
    broker.publish(event)

    assert [d.event for d in broker.poll("billing")] == [event]
    assert [d.event for d in broker.poll("shipping")] == [event]


def test_acknowledged_event_is_not_redelivered(make_broker, make_event):
    broker = make_broker()
    broker.create_group("billing")
    broker.publish(make_event())

    (delivery,) = broker.poll("billing")
    assert broker.ack(delivery) is True

    assert broker.poll("billing") == []
    assert broker.group_stats("billing").acked == 1


def test_failed_event_is_redelivered(make_broker, make_event):
    broker = make_broker()
    broker.create_group("billing")
    event = make_event()
    broker.publish(event)

    (first,) = broker.poll("billing")
    assert broker.nack(first, error="database unavailable") is True

    (second,) = broker.poll("billing")
    assert second.event == event
    assert second.attempt == 2


def test_duplicate_event_id_is_stored_once(make_broker, make_event):
    broker = make_broker()
    broker.create_group("billing")
    original = make_event(event_id="order-42", payload="first")
    duplicate = make_event(event_id="order-42", payload="second")

    first = broker.publish(original)
    second = broker.publish(duplicate)

    assert second.duplicate is True
    assert second.offset == first.offset
    assert broker.event_count() == 1
    deliveries = broker.poll("billing", max_events=10)
    assert [d.event.payload for d in deliveries] == ["first"]


def test_groups_keep_independent_delivery_state(make_broker, make_event):
    broker = make_broker()
    broker.create_group("billing")
    broker.create_group("shipping")
    broker.publish(make_event())

    (billing_delivery,) = broker.poll("billing")
    (shipping_delivery,) = broker.poll("shipping")
    broker.ack(billing_delivery)
    broker.nack(shipping_delivery, error="carrier API down")

    assert broker.poll("billing") == []
    (retry,) = broker.poll("shipping")
    assert retry.attempt == 2
    assert broker.group_stats("billing").acked == 1
    assert broker.group_stats("shipping").acked == 0


def test_polling_an_unknown_group_is_an_error(make_broker):
    broker = make_broker()
    with pytest.raises(UnknownGroupError):
        broker.poll("nobody")
