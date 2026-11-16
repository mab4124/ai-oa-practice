"""Thread-safety checks.

These tests use barriers and joins with timeouts instead of sleeping, so a correct
implementation passes deterministically.
"""

import threading

from cachebox import Cache, CacheConfig

JOIN_TIMEOUT = 5.0


def run_threads(targets):
    threads = [threading.Thread(target=target, daemon=True) for target in targets]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(JOIN_TIMEOUT)
    assert not any(thread.is_alive() for thread in threads), "a worker thread is stuck"


def test_concurrent_writers_respect_capacity_and_values():
    cache = Cache(CacheConfig(max_size=16))
    start = threading.Barrier(8)
    errors = []

    def writer(worker):
        def run():
            try:
                start.wait(JOIN_TIMEOUT)
                for i in range(300):
                    key = f"w{worker}-{i % 24}"
                    cache.set(key, (worker, i % 24))
                    value = cache.get(key)
                    # Another writer may have evicted the key, but a value that is
                    # present must be the one stored under that key.
                    if value is not None and value != (worker, i % 24):
                        errors.append((key, value))
            except Exception as error:  # pragma: no cover - reported below
                errors.append(error)

        return run

    run_threads([writer(n) for n in range(8)])

    assert errors == []
    assert len(cache) <= 16
    assert len(cache.keys()) == len(cache)


def test_get_or_set_calls_the_factory_once_per_key():
    cache = Cache(CacheConfig(max_size=4))
    both_inside_factory = threading.Barrier(2)
    start = threading.Barrier(2)
    calls = []
    results = []

    def factory():
        calls.append(threading.get_ident())
        try:
            # If two threads are computing the same key at once they meet here
            # immediately. A correct cache lets only one in, so the wait times out.
            both_inside_factory.wait(timeout=0.5)
        except threading.BrokenBarrierError:
            pass
        return "computed"

    def worker():
        start.wait(JOIN_TIMEOUT)
        results.append(cache.get_or_set("shared", factory))

    run_threads([worker, worker])

    assert results == ["computed", "computed"]
    assert len(calls) == 1
