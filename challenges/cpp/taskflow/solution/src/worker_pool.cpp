#include "taskflow/worker_pool.hpp"

#include <stdexcept>
#include <utility>

namespace taskflow {

WorkerPool::WorkerPool(JobQueue& queue, std::size_t workers, Executor execute)
    : queue_(queue), workers_(workers), execute_(std::move(execute)) {
  if (workers == 0) throw std::invalid_argument("a worker pool needs at least one worker");
}

WorkerPool::~WorkerPool() { join(); }

void WorkerPool::start() {
  std::lock_guard<std::mutex> lock(threads_mutex_);
  if (!threads_.empty()) return;
  threads_.reserve(workers_);
  for (std::size_t i = 0; i < workers_; ++i) threads_.emplace_back([this] { worker_loop(); });
}

void WorkerPool::join() {
  std::lock_guard<std::mutex> lock(threads_mutex_);
  for (auto& thread : threads_) {
    if (thread.joinable()) thread.join();
  }
}

void WorkerPool::worker_loop() {
  // Each worker runs its jobs independently; the queue is the only shared state.
  while (auto job = queue_.pop()) execute_(*job);
}

}  // namespace taskflow
