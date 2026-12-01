#include <stdexcept>

#include "ringstats/errors.hpp"
#include "ringstats/rolling_stats.hpp"
#include "rj_test.hpp"
#include "test_support.hpp"

using ringstats::EmptyBufferError;
using ringstats::RollingStats;

RJ_TEST(zero_window_is_rejected) { RJ_CHECK_THROWS(RollingStats(0), std::invalid_argument); }

RJ_TEST(tracks_count_sum_and_mean_before_the_window_fills) {
  RollingStats stats(10);
  stats.add(2);
  stats.add(4);
  stats.add(9);

  RJ_CHECK_EQ(stats.count(), std::size_t{3});
  RJ_CHECK_EQ(stats.sum(), 15.0);
  RJ_CHECK_EQ(stats.mean(), 5.0);
}

RJ_TEST(evicted_samples_leave_the_sum_and_mean) {
  RollingStats stats(3);
  for (double value : {100.0, 1.0, 2.0, 3.0}) stats.add(value);

  RJ_CHECK_EQ(stats.count(), std::size_t{3});
  RJ_CHECK_EQ(stats.sum(), 6.0);
  RJ_CHECK_EQ(stats.mean(), 2.0);
}

RJ_TEST(max_of_mixed_values) {
  RollingStats stats(5);
  for (double value : {3.0, -1.0, 8.5, 2.0}) stats.add(value);

  RJ_CHECK_EQ(stats.max(), 8.5);
}

RJ_TEST(min_of_positive_values) {
  RollingStats stats(5);
  for (double value : {12.0, 7.0, 9.0}) stats.add(value);

  RJ_CHECK_EQ(stats.min(), 7.0);
}

RJ_TEST(mean_of_an_empty_window_throws) {
  RollingStats stats(4);
  RJ_CHECK_THROWS(stats.mean(), EmptyBufferError);
}

RJ_TEST(variance_and_stddev_of_a_small_window) {
  RollingStats stats(8);
  for (double value : {2.0, 4.0, 4.0, 4.0, 5.0, 5.0, 7.0, 9.0}) stats.add(value);

  CHECK_NEAR(stats.variance(), 4.0, 1e-12);
  CHECK_NEAR(stats.stddev(), 2.0, 1e-12);
}

RJ_MAIN
