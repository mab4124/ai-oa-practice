# EventHub (maintainer notes)

> This file is for challenge maintainers. It is **not** copied into candidate workspaces
> and is never given to the AI tutor.

| | |
| --- | --- |
| Challenge id | `eventhub-reliable-delivery` |
| Language | Python 3.11+ |
| Difficulty | Hard |
| Category | Feature development, repository comprehension |
| Runner profile | `python-pytest` |

## Layout

* `starter/` - a working **at-most-once** broker plus the unused building blocks
  (`RetryPolicy`, `DeadLetter`, `DeadLetterQueue`, `EventLog.offset_of`).
* `evaluation/` - additional tests, copied next to the visible tests only inside the
  evaluation sandbox.
* `solution/` - reference implementation overlay (`broker.py`, `consumer.py`).
* `problem.md` - the candidate-facing problem statement. The full specification lives in
  `starter/README.md` so the candidate can read it inside the repository.

## What the candidate has to build

| Area | Starter behaviour | Required behaviour |
| ---- | ----------------- | ------------------ |
| Tracking | one offset per group, advanced by `poll` | per-event state per group (pending / in flight / acked / dead) |
| `ack` | no-op returning `True` | settles the event; `False` when already settled; late acks accepted |
| `nack` | no-op returning `False` | fails the current attempt; stale nacks ignored |
| Retry | none | `RetryPolicy.should_retry` and `delay_for`, attempt counter |
| DLQ | always empty | per-group `DeadLetterQueue` with the original event and metadata |
| Publish | appends duplicates | idempotent on event id |
| Ack timeout | ignored | lazily expires in-flight deliveries as failed attempts |
| Consumer | handler exception propagates and loses the batch | nack and continue |
| Stats | derived from the offset | exact per-state counts |

The design intentionally avoids threads so that every test is deterministic.

## Verifying

`oa-practice challenges verify eventhub-reliable-delivery`
