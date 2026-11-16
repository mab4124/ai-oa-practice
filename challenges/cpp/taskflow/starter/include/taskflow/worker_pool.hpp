#pragma once

#include <cstddef>
#include <functional>
#include <mutex>
#include <thread>
#include <vector>

#include "taskflow/job.hpp"
#include "taskflow/queue.hpp"

namespace taskflow {

/// A fixed set of worker threads that take jobs from a JobQueue and hand each one to an
/// executor function. Workers exit once the queue is closed and has been drained.
class WorkerPool {
 public:
  using Executor = std::function<void(Job&)>;

  /// Throws std::invalid_argument if `workers` is 0.
  WorkerPool(JobQueue& queue, std::size_t workers, Executor execute);
  ~WorkerPool();

  WorkerPool(const WorkerPool&) = delete;
  WorkerPool& operator=(const WorkerPool&) = delete;

  /// Start the worker threads. Calling it more than once has no effect.
  void start();

  /// Wait for every worker thread to exit. Safe to call more than once.
  void join();

  std::size_t size() const { return workers_; }

 private:
  void worker_loop();

  JobQueue& queue_;
  std::size_t workers_;
  Executor execute_;
  std::vector<std::thread> threads_;
  std::mutex threads_mutex_;
  // Early versions ran jobs one at a time to keep things simple.
  std::mutex run_mutex_;
};

}  // namespace taskflow
