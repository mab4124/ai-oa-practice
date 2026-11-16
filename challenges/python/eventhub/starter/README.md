# EventHub

A small in-process event broker. Publishers append events to a log; consumer groups read
the log independently of each other.

```python
from eventhub import Broker, Consumer, RetryPolicy, new_event

broker = Broker(retry_policy=RetryPolicy(max_attempts=3, base_delay=1.0))
broker.create_group("billing")
broker.publish(new_event("orders.created", {"order": 42}))

Consumer(broker, "billing", handle_order).run_until_idle()
```

## Layout

| File                   | Responsibility                                                  |
| ---------------------- | --------------------------------------------------------------- |
| `eventhub/broker.py`   | `Broker`: the log, consumer groups, polling, ack/nack           |
| `eventhub/consumer.py` | `Consumer`: polls one group and runs a handler per delivery     |
| `eventhub/event.py`    | `Event` and `new_event`                                         |
| `eventhub/retry.py`    | `RetryPolicy`: attempt limit and exponential backoff            |
| `eventhub/storage.py`  | `EventLog`, `DeadLetter`, `DeadLetterQueue`                     |
| `eventhub/errors.py`   | `UnknownGroupError`, `GroupExistsError`                         |
| `eventhub/clock.py`    | `Clock` protocol, `SystemClock`, `ManualClock`                  |

## Status

The broker currently delivers **at most once**: polling advances a group's offset
immediately, so an event whose handler fails is lost for that group. `ack`, `nack`,
`dead_letters`, `RetryPolicy` and `DeadLetterQueue` are in place but the broker does not
use them yet. The section below is the specification for the reliable version.

## Delivery semantics (specification)

EventHub provides **at-least-once delivery per consumer group**. It does not provide
exactly-once delivery: a handler can see the same event more than once (after a failure
or an ack timeout) and must be idempotent.

### Publishing

* `publish(event)` appends the event to the log and returns `PublishResult(offset,
  duplicate=False)`.
* Publishing is **idempotent on the event id**. If an event with the same id is already in
  the log, nothing is stored, no group receives anything new, and the result is
  `PublishResult(offset=<offset of the original>, duplicate=True)`. The original event
  wins even if the payload differs. De-duplication lasts for the lifetime of the broker.

### Consumer groups

* A group receives **every** event in the log, including events published before the
  group was created.
* Each group tracks every event independently. What one group does with an event
  (acknowledging it, failing it, dead-lettering it) never affects another group.
* For a given group every event is in exactly one state:

  | State         | Meaning                                                     |
  | ------------- | ----------------------------------------------------------- |
  | pending       | waiting to be delivered, or waiting for its retry delay     |
  | in flight     | delivered by `poll`, not yet acknowledged or failed         |
  | acked         | processed; never delivered to this group again              |
  | dead-lettered | given up on; never delivered to this group again            |

  `group_stats(group)` reports the four counts, which always add up to the log length.

### Polling

`poll(group, max_events=1)` returns up to `max_events` deliveries, **ordered by log
offset**, for events that are *pending* and whose retry delay has passed. A delivered
event becomes *in flight* and its attempt count for the group goes up by one;
`Delivery.attempt` is 1 for the first delivery, 2 for the first redelivery, and so on.
An event that is in flight is not delivered again by later polls. An event that is still
waiting for its retry delay does not hold back later events.

### Acknowledging and failing

* `ack(delivery)` marks the event *acked* for that group and returns `True`. It returns
  `False` if the event was already acked or dead-lettered. A **late ack** (for an
  attempt that has since timed out or been retried) is still accepted: the work was done.
* `nack(delivery, error=None)` records a failed attempt and returns `True`. A nack is
  ignored and returns `False` unless it refers to the attempt that is currently in flight
  (so a stale nack for an older attempt changes nothing).
* After a failed attempt the group's `RetryPolicy` decides what happens:
  * if `policy.should_retry(attempts)` the event becomes *pending* again and may be
    delivered once `policy.delay_for(attempts)` seconds have passed;
  * otherwise it is **dead-lettered**.
* `max_attempts` counts every delivery including the first: with `max_attempts=3` a
  permanently failing event is delivered exactly three times.

### Ack timeout

If the broker was created with `ack_timeout=N`, a delivery that is neither acked nor
nacked within `N` seconds is treated as a failed attempt with the error `"ack timeout"`.
The broker notices this lazily, the next time the group is polled or its statistics are
read; the failure time recorded is the time it was noticed.

### Dead-letter queue

`dead_letters(group)` returns that group's `DeadLetter` entries, oldest first. Each entry
holds the **original event object unchanged**, the group, the number of `attempts` made,
the `error` of the last failure and `failed_at` (broker time).

### Consumer

`Consumer.run_once(max_events=10)` polls once and calls the handler for each delivery.
A handler that returns acks the delivery; a handler that raises an `Exception` nacks it
with `"<ExceptionType>: <message>"` as the error. A failure never stops the rest of the
batch and never propagates to the caller. It returns `RunResult(succeeded, failed)`.

### Errors

Unknown groups raise `UnknownGroupError`, creating a group twice raises
`GroupExistsError`, and `max_events < 1` raises `ValueError`.

## Running the tests

```
python -m pytest
```
