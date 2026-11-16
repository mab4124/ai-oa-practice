#include "taskflow/scheduler.hpp"

#include <stdexcept>
#include <utility>

namespace taskflow {

Scheduler::Scheduler(SchedulerOptions options)
    : options_(options), queue_(options.queue_capacity), pool_(queue_, options.workers, [this](Job& job) { run_job(job); }) {
  pool_.start();
}

Scheduler::~Scheduler() { shutdown(); }

SubmitResult Scheduler::submit(Job job) {
  std::lock_guard<std::mutex> lock(mutex_);
  switch (queue_.try_push(std::move(job))) {
    case PushResult::Accepted:
      ++stats_.accepted;
      return SubmitResult::Accepted;
    case PushResult::Full:
      ++stats_.rejected;
      return SubmitResult::QueueFull;
    case PushResult::Closed:
      ++stats_.rejected;
      return SubmitResult::ShutDown;
  }
  return SubmitResult::ShutDown;
}

SubmitResult Scheduler::submit(std::function<void()> task, int priority, std::string name) {
  return submit(Job{std::move(name), priority, std::move(task)});
}

void Scheduler::run_job(Job& job) {
  job.task();
  {
    std::lock_guard<std::mutex> lock(mutex_);
    ++stats_.completed;
  }
  idle_.notify_all();
}

void Scheduler::wait_idle() {
  std::unique_lock<std::mutex> lock(mutex_);
  idle_.wait(lock, [this] { return stats_.completed == stats_.accepted; });
}

void Scheduler::shutdown() {
  {
    std::lock_guard<std::mutex> lock(mutex_);
    shut_down_ = true;
  }
  queue_.close();
  pool_.join();
}

bool Scheduler::is_shut_down() const {
  std::lock_guard<std::mutex> lock(mutex_);
  return shut_down_;
}

SchedulerStats Scheduler::stats() const {
  std::lock_guard<std::mutex> lock(mutex_);
  return stats_;
}

std::vector<JobError> Scheduler::errors() const {
  std::lock_guard<std::mutex> lock(mutex_);
  return errors_;
}

}  // namespace taskflow
