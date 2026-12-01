#include "ringstats/rolling_stats.hpp"

#include <cmath>

#include "ringstats/errors.hpp"

namespace ringstats {

RollingStats::RollingStats(std::size_t window) : buffer_(window) {}

void RollingStats::add(double value) {
  buffer_.push(value);
  sum_ += value;
  sum_of_squares_ += value * value;
}

void RollingStats::reset() {
  buffer_.clear();
  sum_ = 0.0;
  sum_of_squares_ = 0.0;
}

double RollingStats::mean() const { return sum_ / static_cast<double>(count()); }

double RollingStats::min() const {
  double best = 0.0;
  for (double value : buffer_.to_vector()) {
    if (value < best) best = value;
  }
  return best;
}

double RollingStats::max() const {
  double best = 0.0;
  for (double value : buffer_.to_vector()) {
    if (value > best) best = value;
  }
  return best;
}

double RollingStats::last() const { return buffer_.newest(); }

double RollingStats::variance() const {
  if (count() == 0) throw EmptyBufferError("variance() of an empty window");
  const double n = static_cast<double>(count());
  const double average = sum_ / n;
  return sum_of_squares_ / n - average * average;
}

double RollingStats::stddev() const { return std::sqrt(variance()); }

}  // namespace ringstats
