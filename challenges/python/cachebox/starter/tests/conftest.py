import pytest

from cachebox import Cache, CacheConfig, ManualClock


@pytest.fixture
def clock():
    return ManualClock()


@pytest.fixture
def make_cache(clock):
    """Build a cache that uses the test's manual clock."""

    def _make(max_size=8, default_ttl=None):
        return Cache(CacheConfig(max_size=max_size, default_ttl=default_ttl), clock=clock)

    return _make
