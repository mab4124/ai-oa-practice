// A snapshot of RollingStats, and its one-line text form.
#pragma once

#include <cstddef>
#include <string>

#include "ringstats/rolling_stats.hpp"

namespace ringstats {

struct Summary {
  std::size_t count = 0;
  double min = 0.0;
  double max = 0.0;
  double mean = 0.0;
  double stddev = 0.0;
  double last = 0.0;
};

/// Throws EmptyBufferError when `stats` has no samples.
Summary summarize(const RollingStats& stats);

/// "n=<count> min=<min> max=<max> mean=<mean> sd=<stddev> last=<last>", every number
/// with exactly `decimals` digits after the decimal point.
std::string format_summary(const Summary& summary, int decimals = 2);

}  // namespace ringstats
