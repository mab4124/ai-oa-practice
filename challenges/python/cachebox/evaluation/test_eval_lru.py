"""Evaluation: eviction order, capacity and statistics under edge conditions."""

import threading

from cachebox import Cache, CacheConfig, ManualClock

JOIN_TIMEOUT = 5.0


def test_expired_entries_are_removed_before_live_ones_are_evicted(make_cache, clock):
    cache = make_cache(max_size=2)
    cache.set("a", 1, ttl=5)
    cache.set("b", 2)
    assert cache.get("a") == 1  # "a" is the most recently used, "b" is the LRU
    clock.advance(6)

    cache.set("c", 3)

    assert cache.get("b") == 2  # the live LRU entry was kept
    assert cache.get("c") == 3
    assert "a" not in cache
    stats = cache.stats()
    assert stats.evictions == 0
    assert stats.expirations == 1


def test_updating_a_key_makes_it_most_recently_used(make_cache):
    cache = make_cache(max_size=2)
    cache.set("a", 1)
    cache.set("b", 2)

    cache.set("a", 10)
    cache.set("c", 3)

    assert cache.get("a") == 10
    assert cache.get("b") is None
    assert cache.get("c") == 3


def test_updating_an_expired_key_in_a_full_cache_evicts_nothing(make_cache, clock):
    cache = make_cache(max_size=2)
    cache.set("a", 1, ttl=1)
    cache.set("b", 2)
    clock.advance(2)

    cache.set("a", 100)

    assert cache.get("a") == 100
    assert cache.get("b") == 2
    assert len(cache) == 2
    assert cache.stats().evictions == 0


def test_contains_and_peek_do_not_refresh_recency_or_statistics(make_cache):
    cache = make_cache(max_size=2)
    cache.set("a", 1)
    cache.set("b", 2)

    assert "a" in cache
    assert cache.peek("a") == 1
    assert cache.peek("missing", "fallback") == "fallback"
    cache.set("c", 3)

    assert "a" not in cache  # still the least recently used, so it was evicted
    assert "b" in cache
    stats = cache.stats()
    assert stats.hits == 0
    assert stats.misses == 0


def test_eviction_order_follows_access_history(make_cache):
    cache = make_cache(max_size=3)
    for key in ("a", "b", "c"):
        cache.set(key, key)
    cache.get("a")
    cache.get("b")
    cache.get("a")

    assert cache.keys() == ["c", "b", "a"]
    cache.set("d", "d")
    cache.set("e", "e")

    assert cache.keys() == ["a", "d", "e"]
    assert cache.stats().evictions == 2


def test_deleted_keys_are_forgotten_by_the_eviction_policy(make_cache):
    cache = make_cache(max_size=2)
    cache.set("a", 1)
    cache.set("b", 2)

    assert cache.delete("a") is True
    assert cache.delete("a") is False
    cache.set("c", 3)
    cache.set("d", 4)

    assert len(cache) == 2
    assert cache.keys() == ["c", "d"]
    assert cache.stats().evictions == 1


def test_clear_keeps_statistics_and_reset_stats_zeroes_them(make_cache):
    cache = make_cache()
    cache.set("a", 1)
    cache.get("a")
    cache.get("missing")

    cache.clear()
    assert len(cache) == 0
    assert cache.stats().hits == 1
    assert cache.stats().misses == 1

    cache.reset_stats()
    stats = cache.stats()
    assert (stats.hits, stats.misses, stats.evictions, stats.expirations) == (0, 0, 0, 0)
    assert stats.hit_rate == 0.0


def test_capacity_of_one(make_cache):
    cache = make_cache(max_size=1)
    cache.set("a", 1)
    cache.set("a", 2)
    cache.set("b", 3)
    assert cache.keys() == ["b"]
    assert cache.stats().evictions == 1


def test_mixed_concurrent_use_keeps_counters_and_capacity_consistent():
    clock = ManualClock()
    cache = Cache(CacheConfig(max_size=8), clock=clock)
    workers = 6
    iterations = 400
    start = threading.Barrier(workers)
    errors = []

    def run(worker):
        try:
            start.wait(JOIN_TIMEOUT)
            for i in range(iterations):
                key = f"k{(worker * 7 + i) % 20}"
                cache.set(key, key)
                value = cache.get(key)
                if value is not None and value != key:
                    errors.append((key, value))
                if i % 50 == 0:
                    cache.delete(key)
        except Exception as error:  # pragma: no cover - reported below
            errors.append(error)

    threads = [threading.Thread(target=run, args=(n,), daemon=True) for n in range(workers)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(JOIN_TIMEOUT)

    assert not any(thread.is_alive() for thread in threads)
    assert errors == []
    stats = cache.stats()
    assert stats.hits + stats.misses == workers * iterations
    assert len(cache) <= 8
    assert len(cache.keys()) == len(cache) == stats.size
