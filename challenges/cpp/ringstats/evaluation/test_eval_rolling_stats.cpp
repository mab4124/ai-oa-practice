#include <cmath>

#include "ringstats/errors.hpp"
#include "ringstats/rolling_stats.hpp"
#include "rj_test.hpp"
#include "test_support.hpp"

using ringstats::EmptyBufferError;
using ringstats::RollingStats;

RJ_TEST(min_and_max_of_negative_values) {
  RollingStats stats(4);
  for (double value : {-5.0, -2.5, -9.0}) stats.add(value);

  RJ_CHECK_EQ(stats.min(), -9.0);
  RJ_CHECK_EQ(stats.max(), -2.5);
}

RJ_TEST(extremes_leave_with_their_samples) {
  RollingStats stats(3);
  for (double value : {50.0, -50.0, 1.0, 2.0, 3.0}) stats.add(value);

  RJ_CHECK_EQ(stats.min(), 1.0);
  RJ_CHECK_EQ(stats.max(), 3.0);
  RJ_CHECK_EQ(stats.last(), 3.0);
}

RJ_TEST(statistics_of_an_empty_window_throw) {
  RollingStats stats(3);
  RJ_CHECK_THROWS(stats.min(), EmptyBufferError);
  RJ_CHECK_THROWS(stats.max(), EmptyBufferError);
  RJ_CHECK_THROWS(stats.last(), EmptyBufferError);
  RJ_CHECK_THROWS(stats.variance(), EmptyBufferError);
  RJ_CHECK_EQ(stats.sum(), 0.0);
}

RJ_TEST(variance_is_accurate_for_values_with_a_large_offset) {
  RollingStats stats(4);
  for (double value : {1e9 + 4, 1e9 + 7, 1e9 + 13, 1e9 + 16}) stats.add(value);

  CHECK_NEAR(stats.variance(), 22.5, 1e-6);
  CHECK_NEAR(stats.stddev(), std::sqrt(22.5), 1e-6);
}

RJ_TEST(constant_values_have_zero_spread) {
  RollingStats stats(5);
  for (int i = 0; i < 12; ++i) stats.add(1e8 + 0.1);

  RJ_CHECK(stats.variance() >= 0.0);
  RJ_CHECK(!std::isnan(stats.stddev()));
  CHECK_NEAR(stats.stddev(), 0.0, 1e-6);
}

RJ_TEST(single_sample_has_zero_variance) {
  RollingStats stats(3);
  stats.add(42);

  RJ_CHECK_EQ(stats.variance(), 0.0);
  RJ_CHECK_EQ(stats.mean(), 42.0);
  RJ_CHECK_EQ(stats.last(), 42.0);
}

RJ_TEST(window_statistics_follow_a_long_stream) {
  RollingStats stats(4);
  for (int value = 1; value <= 1000; ++value) stats.add(value);

  RJ_CHECK_EQ(stats.count(), std::size_t{4});
  RJ_CHECK_EQ(stats.sum(), 997.0 + 998.0 + 999.0 + 1000.0);
  RJ_CHECK_EQ(stats.mean(), 998.5);
  CHECK_NEAR(stats.variance(), 1.25, 1e-9);
}

RJ_TEST(reset_clears_every_statistic) {
  RollingStats stats(3);
  for (double value : {1.0, 2.0, 3.0, 4.0}) stats.add(value);
  stats.reset();

  RJ_CHECK_EQ(stats.count(), std::size_t{0});
  RJ_CHECK_EQ(stats.sum(), 0.0);
  RJ_CHECK_THROWS(stats.mean(), EmptyBufferError);
  stats.add(10);
  RJ_CHECK_EQ(stats.mean(), 10.0);
  RJ_CHECK_EQ(stats.variance(), 0.0);
}

RJ_MAIN
