"""Core read/write, TTL and statistics behaviour."""

import pytest


def test_set_then_get_returns_value(make_cache):
    cache = make_cache()
    cache.set("a", 1)
    assert cache.get("a") == 1


def test_missing_key_returns_default(make_cache):
    cache = make_cache()
    assert cache.get("nope") is None
    assert cache.get("nope", "fallback") == "fallback"


def test_expired_entry_is_not_returned(make_cache, clock):
    cache = make_cache()
    cache.set("a", 1, ttl=10)
    clock.advance(9)
    assert cache.get("a") == 1
    clock.advance(2)
    assert cache.get("a") is None


def test_expired_entry_is_removed_from_the_cache(make_cache, clock):
    cache = make_cache()
    cache.set("a", 1, ttl=10)
    cache.set("b", 2)
    clock.advance(11)

    assert cache.get("a") is None
    assert "a" not in cache
    assert len(cache) == 1
    assert cache.stats().size == 1


def test_default_ttl_is_applied_when_none_is_given(make_cache, clock):
    cache = make_cache(default_ttl=5)
    cache.set("a", 1)
    clock.advance(6)
    assert cache.get("a") is None


def test_updating_a_key_does_not_change_the_item_count(make_cache):
    cache = make_cache(max_size=2)
    cache.set("a", 1)
    cache.set("b", 2)

    cache.set("a", 100)

    assert len(cache) == 2
    assert cache.get("a") == 100
    assert cache.get("b") == 2
    assert cache.stats().evictions == 0


def test_hit_and_miss_counters(make_cache, clock):
    cache = make_cache()
    cache.set("a", 1)
    cache.set("short", 2, ttl=1)

    cache.get("a")
    cache.get("a")
    cache.get("missing")
    clock.advance(5)
    cache.get("short")  # expired, so this is a miss

    stats = cache.stats()
    assert stats.hits == 2
    assert stats.misses == 2


@pytest.mark.parametrize("ttl", [0, -1, -0.5])
def test_zero_or_negative_ttl_is_rejected(make_cache, ttl):
    cache = make_cache()
    with pytest.raises(ValueError):
        cache.set("a", 1, ttl=ttl)
    assert "a" not in cache
