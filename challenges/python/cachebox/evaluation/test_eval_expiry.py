"""Evaluation: TTL boundaries, expiry bookkeeping and input validation."""

import math

import pytest

from cachebox import Cache, CacheConfig


def test_entry_expires_exactly_at_its_deadline(make_cache, clock):
    cache = make_cache()
    cache.set("a", 1, ttl=10)
    clock.advance(10)
    assert cache.get("a") is None


def test_entry_is_live_just_before_its_deadline(make_cache, clock):
    cache = make_cache()
    cache.set("a", 1, ttl=10)
    clock.advance(9.999)
    assert cache.get("a") == 1


def test_len_and_contains_ignore_expired_entries_without_a_get(make_cache, clock):
    cache = make_cache()
    cache.set("a", 1, ttl=5)
    cache.set("b", 2, ttl=50)
    clock.advance(5)

    assert len(cache) == 1
    assert "a" not in cache
    assert "b" in cache
    assert cache.keys() == ["b"]
    assert cache.stats().size == 1


def test_purge_expired_removes_only_expired_entries(make_cache, clock):
    cache = make_cache()
    cache.set("a", 1, ttl=5)
    cache.set("b", 2, ttl=5)
    cache.set("c", 3, ttl=50)
    cache.set("d", 4)
    clock.advance(5)

    assert cache.purge_expired() == 2
    assert cache.purge_expired() == 0
    assert sorted(cache.keys()) == ["c", "d"]
    assert cache.stats().expirations == 2


def test_get_of_an_expired_entry_counts_one_expiration_and_one_miss(make_cache, clock):
    cache = make_cache()
    cache.set("a", 1, ttl=1)
    clock.advance(1)

    assert cache.get("a") is None
    assert cache.get("a") is None

    stats = cache.stats()
    assert stats.hits == 0
    assert stats.misses == 2
    assert stats.expirations == 1


def test_updating_a_key_replaces_its_ttl(make_cache, clock):
    cache = make_cache()
    cache.set("a", 1, ttl=5)
    clock.advance(4)
    cache.set("a", 2, ttl=5)
    clock.advance(4)
    assert cache.get("a") == 2
    clock.advance(1)
    assert cache.get("a") is None


def test_explicit_ttl_overrides_the_default(make_cache, clock):
    cache = make_cache(default_ttl=5)
    cache.set("a", 1, ttl=100)
    clock.advance(50)
    assert cache.get("a") == 1


@pytest.mark.parametrize("ttl", ["10", True, math.nan, math.inf])
def test_unusable_ttl_values_are_rejected(make_cache, ttl):
    cache = make_cache()
    with pytest.raises(ValueError):
        cache.set("a", 1, ttl=ttl)
    assert len(cache) == 0


def test_rejected_ttl_leaves_an_existing_value_untouched(make_cache):
    cache = make_cache()
    cache.set("a", "original")
    with pytest.raises(ValueError):
        cache.set("a", "replacement", ttl=0)
    assert cache.get("a") == "original"


@pytest.mark.parametrize("kwargs", [{"max_size": 0}, {"max_size": -3}, {"max_size": 2.5}, {"default_ttl": 0}, {"default_ttl": -1}])
def test_invalid_configuration_is_rejected(kwargs):
    with pytest.raises(ValueError):
        CacheConfig(**kwargs)


def test_get_or_set_recomputes_an_expired_value(clock):
    cache = Cache(CacheConfig(max_size=4), clock=clock)
    calls = []

    def factory():
        calls.append(1)
        return len(calls)

    assert cache.get_or_set("a", factory, ttl=5) == 1
    assert cache.get_or_set("a", factory, ttl=5) == 1
    clock.advance(5)
    assert cache.get_or_set("a", factory, ttl=5) == 2
    assert len(calls) == 2
