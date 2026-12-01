#include "ringstats/rolling_stats.hpp"

#include <cmath>
#include <vector>

#include "ringstats/errors.hpp"

namespace ringstats {

RollingStats::RollingStats(std::size_t window) : buffer_(window) {}

void RollingStats::add(double value) {
  if (const auto evicted = buffer_.push(value)) {
    sum_ -= *evicted;
    sum_of_squares_ -= *evicted * *evicted;
  }
  sum_ += value;
  sum_of_squares_ += value * value;
}

void RollingStats::reset() {
  buffer_.clear();
  sum_ = 0.0;
  sum_of_squares_ = 0.0;
}

double RollingStats::mean() const {
  if (count() == 0) throw EmptyBufferError("mean() of an empty window");
  return sum_ / static_cast<double>(count());
}

double RollingStats::min() const {
  if (count() == 0) throw EmptyBufferError("min() of an empty window");
  double best = buffer_.oldest();
  for (double value : buffer_.to_vector()) {
    if (value < best) best = value;
  }
  return best;
}

double RollingStats::max() const {
  if (count() == 0) throw EmptyBufferError("max() of an empty window");
  double best = buffer_.oldest();
  for (double value : buffer_.to_vector()) {
    if (value > best) best = value;
  }
  return best;
}

double RollingStats::last() const {
  if (count() == 0) throw EmptyBufferError("last() of an empty window");
  return buffer_.newest();
}

double RollingStats::variance() const {
  if (count() == 0) throw EmptyBufferError("variance() of an empty window");
  // sum_of_squares / n - mean^2 cancels catastrophically when the values share a large
  // offset, and can even go negative. Two passes over the window are exact enough.
  const std::vector<double> values = buffer_.to_vector();
  const double n = static_cast<double>(values.size());
  double average = 0.0;
  for (double value : values) average += value;
  average /= n;
  double squared_deviations = 0.0;
  for (double value : values) squared_deviations += (value - average) * (value - average);
  const double result = squared_deviations / n;
  return result > 0.0 ? result : 0.0;
}

double RollingStats::stddev() const { return std::sqrt(variance()); }

}  // namespace ringstats
