"""Nearest-rank percentiles."""

from loglens import percentile


def test_empty_input_has_no_percentile():
    assert percentile([], 50) is None


def test_median_of_an_odd_number_of_values():
    assert percentile([30, 10, 50, 20, 40], 50) == 30


def test_median_of_an_even_number_of_values_uses_the_nearest_rank():
    assert percentile(list(range(1, 11)), 50) == 5


def test_p95_of_twenty_values():
    assert percentile(list(range(1, 21)), 95) == 19


def test_p100_is_the_maximum():
    assert percentile([3, 9, 1], 100) == 9
