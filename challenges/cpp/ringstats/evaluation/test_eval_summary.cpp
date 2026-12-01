#include <string>

#include "ringstats/summary.hpp"
#include "rj_test.hpp"
#include "test_support.hpp"

using ringstats::RollingStats;
using ringstats::Summary;

RJ_TEST(format_honours_the_requested_decimals) {
  Summary summary;
  summary.count = 2;
  summary.min = 0.4;
  summary.max = 1234.5678;
  summary.mean = 617.5339;
  summary.stddev = 617.0339;
  summary.last = 1234.5678;

  RJ_CHECK_EQ(ringstats::format_summary(summary, 1),
              std::string("n=2 min=0.4 max=1234.6 mean=617.5 sd=617.0 last=1234.6"));
  RJ_CHECK_EQ(ringstats::format_summary(summary, 0), std::string("n=2 min=0 max=1235 mean=618 sd=617 last=1235"));
}

RJ_TEST(format_of_whole_numbers_keeps_trailing_zeros) {
  Summary summary;
  summary.count = 1;
  summary.min = 100;
  summary.max = 100;
  summary.mean = 100;
  summary.stddev = 0;
  summary.last = 100;

  RJ_CHECK_EQ(ringstats::format_summary(summary, 3),
              std::string("n=1 min=100.000 max=100.000 mean=100.000 sd=0.000 last=100.000"));
}

RJ_TEST(summary_after_wrap_around_describes_the_window) {
  RollingStats stats(3);
  for (double value : {9.0, 8.0, 1.0, 2.0, 6.0}) stats.add(value);

  const Summary summary = ringstats::summarize(stats);

  RJ_CHECK_EQ(summary.count, std::size_t{3});
  RJ_CHECK_EQ(summary.min, 1.0);
  RJ_CHECK_EQ(summary.max, 6.0);
  RJ_CHECK_EQ(summary.mean, 3.0);
  RJ_CHECK_EQ(summary.last, 6.0);
  RJ_CHECK_EQ(ringstats::format_summary(summary), std::string("n=3 min=1.00 max=6.00 mean=3.00 sd=2.16 last=6.00"));
}

RJ_MAIN
