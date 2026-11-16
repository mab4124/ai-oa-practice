#pragma once

#include <condition_variable>
#include <cstddef>
#include <functional>
#include <mutex>
#include <string>
#include <vector>

#include "taskflow/job.hpp"
#include "taskflow/queue.hpp"
#include "taskflow/worker_pool.hpp"

namespace taskflow {

struct SchedulerOptions {
  /// Number of worker threads; at most this many jobs run at the same time.
  std::size_t workers = 4;
  /// Maximum number of accepted jobs that are waiting to start.
  std::size_t queue_capacity = 64;
};

enum class SubmitResult {
  Accepted,   ///< the job will run exactly once
  QueueFull,  ///< `queue_capacity` jobs are already waiting; the job was not stored
  ShutDown,   ///< shutdown() has been called; the job was not stored
};

struct SchedulerStats {
  std::size_t accepted = 0;
  std::size_t rejected = 0;   ///< QueueFull and ShutDown results
  std::size_t completed = 0;  ///< jobs whose task returned normally
  std::size_t failed = 0;     ///< jobs whose task threw
};

/// Runs jobs on a fixed pool of worker threads. See README.md for the full contract.
class Scheduler {
 public:
  explicit Scheduler(SchedulerOptions options = {});
  /// Calls shutdown().
  ~Scheduler();

  Scheduler(const Scheduler&) = delete;
  Scheduler& operator=(const Scheduler&) = delete;

  /// Submit a job without blocking. Thread-safe.
  SubmitResult submit(Job job);
  SubmitResult submit(std::function<void()> task, int priority = 0, std::string name = "");

  /// Block until every accepted job has finished (completed or failed).
  void wait_idle();

  /// Stop accepting jobs, run every job that was already accepted, then stop the
  /// workers. Blocks until that is done. Safe to call more than once and from any thread.
  void shutdown();
  bool is_shut_down() const;

  SchedulerStats stats() const;
  /// Errors of failed jobs, in the order they failed.
  std::vector<JobError> errors() const;
  std::size_t worker_count() const { return options_.workers; }

 private:
  void run_job(Job& job);

  SchedulerOptions options_;
  JobQueue queue_;
  mutable std::mutex mutex_;
  std::condition_variable idle_;
  SchedulerStats stats_;
  std::vector<JobError> errors_;
  bool shut_down_ = false;
  WorkerPool pool_;  // declared last: its threads start after everything else exists
};

}  // namespace taskflow
