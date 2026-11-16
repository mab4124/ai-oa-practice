#include "taskflow/scheduler.hpp"

#include <exception>
#include <stdexcept>
#include <utility>

namespace taskflow {

namespace {

SchedulerOptions validated(SchedulerOptions options) {
  if (options.workers == 0) throw std::invalid_argument("a scheduler needs at least one worker");
  if (options.queue_capacity == 0) throw std::invalid_argument("queue capacity must be at least 1");
  return options;
}

}  // namespace

Scheduler::Scheduler(SchedulerOptions options)
    : options_(validated(options)),
      queue_(options_.queue_capacity),
      pool_(queue_, options_.workers, [this](Job& job) { run_job(job); }) {
  pool_.start();
}

Scheduler::~Scheduler() { shutdown(); }

SubmitResult Scheduler::submit(Job job) {
  if (!job.task) throw std::invalid_argument("a job needs a task");
  std::lock_guard<std::mutex> lock(mutex_);
  if (shut_down_) {
    ++stats_.rejected;
    return SubmitResult::ShutDown;
  }
  // Pushing while holding mutex_ keeps `accepted` in step with the queue: a worker cannot
  // record the job as finished before it has been counted as accepted.
  switch (queue_.try_push(std::move(job))) {
    case PushResult::Accepted:
      ++stats_.accepted;
      return SubmitResult::Accepted;
    case PushResult::Full:
      ++stats_.rejected;
      return SubmitResult::QueueFull;
    case PushResult::Closed:
      break;
  }
  ++stats_.rejected;
  return SubmitResult::ShutDown;
}

SubmitResult Scheduler::submit(std::function<void()> task, int priority, std::string name) {
  return submit(Job{std::move(name), priority, std::move(task)});
}

void Scheduler::run_job(Job& job) {
  std::string error;
  bool failed = false;
  try {
    job.task();
  } catch (const std::exception& exception) {
    failed = true;
    error = exception.what();
  } catch (...) {
    failed = true;
    error = "unknown exception";
  }
  {
    std::lock_guard<std::mutex> lock(mutex_);
    if (failed) {
      ++stats_.failed;
      errors_.push_back(JobError{job.name, std::move(error)});
    } else {
      ++stats_.completed;
    }
  }
  idle_.notify_all();
}

void Scheduler::wait_idle() {
  std::unique_lock<std::mutex> lock(mutex_);
  idle_.wait(lock, [this] { return stats_.completed + stats_.failed == stats_.accepted; });
}

void Scheduler::shutdown() {
  {
    std::lock_guard<std::mutex> lock(mutex_);
    shut_down_ = true;
    queue_.close();
  }
  // Workers drain the jobs that are still queued and then exit. join() serialises
  // concurrent callers, so every caller returns only after all workers have exited.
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
