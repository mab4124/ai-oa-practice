// Statistics over the most recent N samples.
#pragma once

#include <cstddef>

#include "ringstats/ring_buffer.hpp"

namespace ringstats {

/// Keeps the last `window` samples and answers statistics about them. Adding a sample to
/// a full window evicts the oldest one, which no longer counts towards any statistic.
class RollingStats {
 public:
  /// Throws std::invalid_argument when window is 0.
  explicit RollingStats(std::size_t window);

  void add(double value);
  void reset();

  std::size_t count() const { return buffer_.size(); }
  std::size_t window() const { return buffer_.capacity(); }

  /// Sum of the samples in the window (0 when empty).
  double sum() const { return sum_; }

  /// The following throw EmptyBufferError when the window is empty.
  double mean() const;
  double min() const;
  double max() const;
  double last() const;
  /// Population variance (divides by count()); 0 for a single sample. Never negative.
  double variance() const;
  double stddev() const;

 private:
  RingBuffer buffer_;
  double sum_ = 0.0;
  double sum_of_squares_ = 0.0;
};

}  // namespace ringstats
