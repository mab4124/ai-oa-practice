# CacheBox

A small, dependency-free, in-memory cache for Python services. Entries can expire after a
time-to-live (TTL), and when the cache is full the least recently used entry is evicted.

```python
from cachebox import Cache, CacheConfig

cache = Cache(CacheConfig(max_size=1000, default_ttl=300))
cache.set("user:42", {"name": "Ada"})
cache.get("user:42")            # {'name': 'Ada'}
cache.get("user:43", "absent")  # 'absent'
```

## Layout

| File                  | Responsibility                                               |
| --------------------- | ------------------------------------------------------------ |
| `cachebox/cache.py`   | `Cache`, the public facade that coordinates everything below |
| `cachebox/storage.py` | `Entry` and `Storage`: values and their expiry times         |
| `cachebox/eviction.py`| `LRUPolicy`: recency ordering and victim selection           |
| `cachebox/stats.py`   | `CacheStats` snapshot and the mutable `StatsRecorder`        |
| `cachebox/config.py`  | `CacheConfig` and `validate_ttl`                             |
| `cachebox/clock.py`   | `Clock` protocol, `SystemClock`, `ManualClock`               |

## Behaviour the cache promises

### Time

The cache reads time only from its `Clock`. Tests inject a `ManualClock` and advance it
explicitly; nothing in the cache or its tests sleeps to wait for expiry.

### TTL and expiry

* A TTL is a positive, finite number of seconds. `set(key, value, ttl=0)`, a negative TTL,
  or a non-numeric TTL raises `ValueError` and stores nothing. `validate_ttl` in
  `config.py` implements this rule.
* `set` without a TTL uses `CacheConfig.default_ttl`. If that is `None` the entry never
  expires.
* An entry stored at time `s` with TTL `t` is valid while `s <= now < s + t`. At exactly
  `s + t` it has expired.
* An expired entry is never returned. The first operation that notices it (`get`,
  `purge_expired`, or making room in `set`) removes it and counts one **expiration**.
* `len(cache)`, `key in cache`, `cache.keys()` and `stats().size` only ever report live
  entries, whether or not the expired ones have been physically removed yet.

### Capacity and LRU eviction

* The cache never holds more than `max_size` entries.
* Inserting a **new** key into a full cache first removes expired entries. Only if the
  cache is still full is the least recently used live entry evicted, which counts one
  **eviction**.
* A successful `get` and every `set` make that key the most recently used.
  `peek` and `key in cache` do not change recency.
* Setting a key that is already present replaces its value and TTL in place. It never
  evicts anything and never changes the number of entries.

### Statistics

`cache.stats()` returns a `CacheStats` snapshot:

* `hits` - `get` calls that returned a live value
* `misses` - `get` calls for a key that was absent **or expired**
* `evictions`, `expirations` - as defined above
* `size` - live entries

`peek` and `key in cache` do not affect `hits` or `misses`.

### Thread safety

A `Cache` may be shared between threads. Every public method is atomic with respect to
the others. `get_or_set(key, factory)` calls `factory` at most once per missing key even
when several threads request the same key concurrently; the factory runs while the cache
is locked, so it should be quick.

## Running the tests

```
python -m pytest
```
