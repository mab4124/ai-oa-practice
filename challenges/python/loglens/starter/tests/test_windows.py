"""Window alignment and time ranges."""

from loglens import in_range, window_start


def test_window_start_floors_to_the_minute(utc):
    assert window_start(utc("2026-11-29T10:15:42"), 60) == utc("2026-11-29T10:15:00")


def test_window_start_aligns_longer_windows_to_the_epoch(utc):
    assert window_start(utc("2026-11-29T10:17:42"), 300) == utc("2026-11-29T10:15:00")


def test_an_entry_on_a_boundary_starts_the_next_window(utc):
    assert window_start(utc("2026-11-29T10:16:00"), 60) == utc("2026-11-29T10:16:00")


def test_range_includes_its_start(utc):
    assert in_range(utc("2026-11-29T10:00:00"), utc("2026-11-29T10:00:00"), utc("2026-11-29T11:00:00"))


def test_range_excludes_its_end(utc):
    assert not in_range(utc("2026-11-29T11:00:00"), utc("2026-11-29T10:00:00"), utc("2026-11-29T11:00:00"))


def test_open_ranges(utc):
    ts = utc("2026-11-29T10:30:00")
    assert in_range(ts, None, None)
    assert in_range(ts, None, utc("2026-11-29T11:00:00"))
    assert not in_range(ts, utc("2026-11-29T11:00:00"), None)
