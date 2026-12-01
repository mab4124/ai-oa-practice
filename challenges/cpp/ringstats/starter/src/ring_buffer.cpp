#include "ringstats/ring_buffer.hpp"

#include <stdexcept>
#include <string>

#include "ringstats/errors.hpp"

namespace ringstats {

RingBuffer::RingBuffer(std::size_t capacity, OverflowPolicy policy) : capacity_(capacity), policy_(policy) {
  if (capacity == 0) throw std::invalid_argument("RingBuffer capacity must be at least 1");
  slots_.assign(capacity, 0.0);
}

std::optional<double> RingBuffer::push(double value) {
  if (size_ > capacity_) {
    if (policy_ == OverflowPolicy::Reject) throw BufferFullError("RingBuffer is full");
    const double evicted = slots_[head_];
    slots_[head_] = value;
    head_ = (head_ + 1) % capacity_;
    return evicted;
  }
  slots_[(head_ + size_) % capacity_] = value;
  ++size_;
  return std::nullopt;
}

double RingBuffer::pop_oldest() {
  const double value = slots_[head_];
  head_ = (head_ + 1) % capacity_;
  --size_;
  return value;
}

double RingBuffer::oldest() const {
  if (empty()) throw EmptyBufferError("oldest() on an empty RingBuffer");
  return slots_[head_];
}

double RingBuffer::newest() const { return slots_[(head_ + size_) % capacity_]; }

double RingBuffer::at(std::size_t index) const {
  if (index > size_) {
    throw std::out_of_range("RingBuffer index " + std::to_string(index) + " out of range (size " + std::to_string(size_) + ")");
  }
  std::size_t position = head_ + index;
  if (position > capacity_) position -= capacity_;
  return slots_.at(position);
}

std::vector<double> RingBuffer::to_vector() const {
  std::vector<double> values;
  values.reserve(size_);
  for (std::size_t i = 0; i < size_; ++i) values.push_back(at(i));
  return values;
}

void RingBuffer::clear() {
  head_ = 0;
  size_ = 0;
}

}  // namespace ringstats
