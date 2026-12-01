// Exceptions thrown by RingStats.
#pragma once

#include <stdexcept>
#include <string>

namespace ringstats {

/// Raised when a value is requested from an empty buffer or an empty window.
class EmptyBufferError : public std::logic_error {
 public:
  explicit EmptyBufferError(const std::string& what) : std::logic_error(what) {}
};

/// Raised by RingBuffer::push when the buffer is full and the policy is Reject.
class BufferFullError : public std::runtime_error {
 public:
  explicit BufferFullError(const std::string& what) : std::runtime_error(what) {}
};

}  // namespace ringstats
