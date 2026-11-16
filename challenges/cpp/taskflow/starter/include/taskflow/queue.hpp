#pragma once

#include <condition_variable>
#include <cstddef>
#include <cstdint>
#include <mutex>
#include <optional>
#include <queue>
#include <vector>

#include "taskflow/job.hpp"

namespace taskflow {

enum class PushResult { Accepted, Full, Closed };

/// A bounded, thread-safe priority queue of pending jobs.
///
/// * At most `capacity` jobs can be pending; `try_push` never blocks.
/// * `pop` returns the highest-priority job, and among equal priorities the one pushed
///   first.
/// * After `close`, pushes are refused but jobs already queued can still be popped.
class JobQueue {
 public:
  /// Throws std::invalid_argument if `capacity` is 0.
  explicit JobQueue(std::size_t capacity);

  PushResult try_push(Job job);

  /// Block until a job is available and return it, or return std::nullopt once the queue
  /// is closed and empty.
  std::optional<Job> pop();

  /// Return a job if one is available right now, without blocking.
  std::optional<Job> try_pop();

  void close();
  bool closed() const;
  std::size_t size() const;
  std::size_t capacity() const { return capacity_; }

 private:
  struct Entry {
    Job job;
    std::uint64_t sequence;
  };
  struct Compare {
    bool operator()(const Entry& a, const Entry& b) const;
  };

  std::optional<Job> take_locked();

  mutable std::mutex mutex_;
  std::condition_variable available_;
  std::priority_queue<Entry, std::vector<Entry>, Compare> entries_;
  std::size_t capacity_;
  std::uint64_t next_sequence_ = 0;
  bool closed_ = false;
};

}  // namespace taskflow
