# EventHub: Reliable Event Processing

**Language:** Python 3.11+ · **Difficulty:** Hard · **Estimated time:** 75 minutes

## Background

EventHub is an in-process event broker: publishers append events to a log and consumer
groups read it independently. Today it delivers each event **at most once**. Polling moves
a group's offset forward immediately, so when a handler fails the event is lost, a single
bad event aborts a whole batch, and a publisher that retries creates duplicates.

The team wants EventHub to be reliable. `README.md` in the repository contains the agreed
specification under **Delivery semantics**. The supporting pieces (`RetryPolicy`,
`DeadLetter`, `DeadLetterQueue`, the `ack`/`nack` method signatures) already exist, but
the broker does not use them.

## Your task

Extend the broker and the consumer so that EventHub provides **at-least-once delivery per
consumer group** exactly as specified in `README.md`. Keep the public API (class names,
method names, signatures and dataclass fields) unchanged; the existing callers and tests
rely on it.

You will need to replace the single per-group offset with per-event delivery tracking.

## Requirements

1. **Publishing and consuming** - a published event is delivered to every consumer group,
   including groups created after it was published.
2. **Acknowledgement** - an acknowledged event is never redelivered to the same group.
3. **Retry** - a failed (`nack`) event is redelivered; `Delivery.attempt` counts every
   delivery to the group starting at 1.
4. **Retry policy** - redelivery honours the group's `RetryPolicy`: the backoff delay
   from `delay_for`, and the limit from `should_retry` / `max_attempts`.
5. **Dead-letter queue** - an event that exhausts its attempts is moved to the group's
   dead-letter queue with the original event unchanged, the attempt count, the last error
   and the failure time.
6. **Idempotent publishing** - publishing an event id that is already in the log stores
   nothing and reports `duplicate=True` with the original offset.
7. **Independent groups** - every group has its own delivery state, retry policy and
   dead-letter queue.
8. **Robust consumers** - a handler exception fails only that delivery; the rest of the
   batch is processed and broker state stays consistent.
9. **Ack timeout** - with `ack_timeout` configured, a delivery that is not acked or
   nacked in time counts as a failed attempt with the error `"ack timeout"`.
10. **Accurate statistics** - `group_stats` reports pending / in-flight / acked /
    dead-lettered counts that always add up to the log length.

The README defines the precise rules, including ordering, late acks and stale nacks.

## Working on the challenge

* Tests use an injected `ManualClock`; nothing sleeps and no threads are involved.
* Run the visible tests with **AI OA Practice: Run Tests** (or `oa-practice test`). Several of
  them pass on the starter; they describe behaviour you must keep.
* Your submission is also checked against additional tests covering edge cases from the
  specification (ordering, backoff, timeouts, duplicate handling, statistics).
* The files under `tests/` and `pyproject.toml` are restored to their original contents
  when your submission is evaluated. You may add your own test files.

## Hints for getting started

Start with `broker.py` and work out what state the broker needs to remember about one
event for one group. Then follow a delivery through `poll`, `ack` and `nack`, and only
afterwards look at `consumer.py`.
