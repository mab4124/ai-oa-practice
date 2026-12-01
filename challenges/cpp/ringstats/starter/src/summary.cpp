#include "ringstats/summary.hpp"

#include <iomanip>
#include <sstream>

namespace ringstats {

Summary summarize(const RollingStats& stats) {
  Summary summary;
  summary.count = stats.count();
  summary.min = stats.min();
  summary.max = stats.max();
  summary.mean = stats.mean();
  summary.stddev = stats.stddev();
  summary.last = stats.last();
  return summary;
}

std::string format_summary(const Summary& summary, int decimals) {
  std::ostringstream out;
  out << std::setprecision(decimals);
  out << "n=" << summary.count << " min=" << summary.min << " max=" << summary.max << " mean=" << summary.mean
      << " sd=" << summary.stddev << " last=" << summary.last;
  return out.str();
}

}  // namespace ringstats
