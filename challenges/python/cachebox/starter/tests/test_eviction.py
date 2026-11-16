"""Capacity limits and LRU eviction."""

from cachebox import LRUPolicy


def test_capacity_is_never_exceeded(make_cache):
    cache = make_cache(max_size=3)
    for i in range(10):
        cache.set(f"key-{i}", i)
        assert len(cache) <= 3
    assert len(cache) == 3


def test_least_recently_used_entry_is_evicted(make_cache):
    cache = make_cache(max_size=2)
    cache.set("a", 1)
    cache.set("b", 2)

    cache.set("c", 3)

    assert cache.get("a") is None
    assert cache.get("b") == 2
    assert cache.get("c") == 3
    assert cache.stats().evictions == 1


def test_recently_read_entry_survives_eviction(make_cache):
    cache = make_cache(max_size=2)
    cache.set("a", 1)
    cache.set("b", 2)

    assert cache.get("a") == 1  # "a" is now the most recently used
    cache.set("c", 3)

    assert cache.get("a") == 1
    assert cache.get("b") is None
    assert cache.get("c") == 3


def test_policy_touch_makes_a_key_most_recently_used():
    policy = LRUPolicy()
    for key in ("a", "b", "c"):
        policy.touch(key)

    policy.touch("a")

    assert policy.keys() == ["b", "c", "a"]
    assert policy.victim() == "b"
