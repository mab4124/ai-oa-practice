#include "taskflow/worker_pool.hpp"

#include <stdexcept>
#include <utility>

namespace taskflow {

WorkerPool::WorkerPool(JobQueue& queue, std::size_t workers, Executor execute)
    : queue_(queue), workers_(workers), execute_(std::move(execute)) {}

WorkerPool::~WorkerPool() { join(); }

void WorkerPool::start() {
  std::lock_guard<std::mutex> lock(threads_mutex_);
  if (!threads_.empty()) return;
  for (std::size_t i = 0; i < workers_; ++i) threads_.emplace_back([this] { worker_loop(); });
}

void WorkerPool::join() {
  std::vector<std::thread> threads;
  {
    std::lock_guard<std::mutex> lock(threads_mutex_);
    threads.swap(threads_);
  }
  for (auto& thread : threads) {
    if (thread.joinable()) thread.join();
  }
}

void WorkerPool::worker_loop() {
  while (auto job = queue_.pop()) {
    std::lock_guard<std::mutex> lock(run_mutex_);
    execute_(*job);
  }
}

}  // namespace taskflow
