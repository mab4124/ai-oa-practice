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
  if (full()) {
    if (policy_ == OverflowPolicy::Reject) throw BufferFullError("RingBuffer is full");
    // When full, the slot after the newest value is the oldest one: replace it and move on.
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
  if (empty()) throw EmptyBufferError("pop_oldest() on an empty RingBuffer");
  const double value = slots_[head_];
  head_ = (head_ + 1) % capacity_;
  --size_;
  return value;
}

double RingBuffer::oldest() const {
  if (empty()) throw EmptyBufferError("oldest() on an empty RingBuffer");
  return slots_[head_];
}

double RingBuffer::newest() const {
  if (empty()) throw EmptyBufferError("newest() on an empty RingBuffer");
  return slots_[(head_ + size_ - 1) % capacity_];
}

double RingBuffer::at(std::size_t index) const {
  if (index >= size_) {
    throw std::out_of_range("RingBuffer index " + std::to_string(index) + " out of range (size " + std::to_string(size_) + ")");
  }
  return slots_[(head_ + index) % capacity_];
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
