// A fixed-capacity ring buffer of samples.
#pragma once

#include <cstddef>
#include <optional>
#include <vector>

namespace ringstats {

/// What push() does when the buffer is already full.
enum class OverflowPolicy {
  Overwrite,  ///< drop the oldest value to make room (the default)
  Reject,     ///< leave the buffer unchanged and throw BufferFullError
};

/// Stores at most `capacity` values in insertion order. Indexes count from the oldest
/// value (0) to the newest (size() - 1). Memory is allocated once, in the constructor.
class RingBuffer {
 public:
  /// Throws std::invalid_argument when capacity is 0.
  explicit RingBuffer(std::size_t capacity, OverflowPolicy policy = OverflowPolicy::Overwrite);

  /// Appends a value. When the buffer is full, Overwrite evicts the oldest value and
  /// returns it; Reject throws BufferFullError. Returns std::nullopt when nothing was evicted.
  std::optional<double> push(double value);

  /// Removes and returns the oldest value. Throws EmptyBufferError when empty.
  double pop_oldest();

  /// The oldest / newest value. Throws EmptyBufferError when empty.
  double oldest() const;
  double newest() const;

  /// The value at `index`, counted from the oldest. Throws std::out_of_range when
  /// index >= size().
  double at(std::size_t index) const;

  /// All values, oldest first.
  std::vector<double> to_vector() const;

  void clear();

  std::size_t size() const { return size_; }
  std::size_t capacity() const { return capacity_; }
  bool empty() const { return size_ == 0; }
  bool full() const { return size_ == capacity_; }
  OverflowPolicy policy() const { return policy_; }

 private:
  std::vector<double> slots_;
  std::size_t capacity_;
  OverflowPolicy policy_;
  std::size_t head_ = 0;  // slot of the oldest value
  std::size_t size_ = 0;
};

}  // namespace ringstats
