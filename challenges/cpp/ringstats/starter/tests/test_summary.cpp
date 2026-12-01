#include <string>

#include "ringstats/errors.hpp"
#include "ringstats/summary.hpp"
#include "rj_test.hpp"
#include "test_support.hpp"

using ringstats::EmptyBufferError;
using ringstats::RollingStats;
using ringstats::Summary;

RJ_TEST(summary_reports_every_statistic) {
  RollingStats stats(4);
  for (double value : {1.0, 2.0, 3.0, 4.0}) stats.add(value);

  const Summary summary = ringstats::summarize(stats);

  RJ_CHECK_EQ(summary.count, std::size_t{4});
  RJ_CHECK_EQ(summary.min, 1.0);
  RJ_CHECK_EQ(summary.max, 4.0);
  RJ_CHECK_EQ(summary.mean, 2.5);
  CHECK_NEAR(summary.stddev, 1.118033988749895, 1e-12);
  RJ_CHECK_EQ(summary.last, 4.0);
}

RJ_TEST(summary_of_an_empty_window_throws) {
  RollingStats stats(4);
  RJ_CHECK_THROWS(ringstats::summarize(stats), EmptyBufferError);
}

RJ_TEST(format_prints_fixed_decimals) {
  Summary summary;
  summary.count = 3;
  summary.min = 1.0;
  summary.max = 4.0;
  summary.mean = 2.5;
  summary.stddev = 1.25;
  summary.last = 4.0;

  RJ_CHECK_EQ(ringstats::format_summary(summary), std::string("n=3 min=1.00 max=4.00 mean=2.50 sd=1.25 last=4.00"));
}

RJ_MAIN
