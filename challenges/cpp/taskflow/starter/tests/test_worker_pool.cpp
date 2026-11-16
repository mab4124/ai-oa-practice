#include <atomic>
#include <barrier>
#include <latch>

#include "rj_test.hpp"
#include "sync_support.hpp"
#include "taskflow/queue.hpp"
#include "taskflow/scheduler.hpp"
#include "taskflow/worker_pool.hpp"

using taskflow::Job;
using taskflow::JobQueue;
using taskflow::Scheduler;
using taskflow::WorkerPool;

RJ_TEST(pool_runs_every_job_and_exits_when_the_queue_is_closed) {
  JobQueue queue(64);
  std::atomic<int> executed{0};
  WorkerPool pool(queue, 2, [&](Job& job) { job.task(); });
  for (int i = 0; i < 20; ++i) queue.try_push(Job{"job", 0, [&] { ++executed; }});

  pool.start();
  sync_support::wait_for([&] { return queue.size() == 0; });
  queue.close();
  pool.join();

  RJ_CHECK_EQ(executed.load(), 20);
}

RJ_TEST(jobs_run_concurrently) {
  // Three jobs that can only finish once all three are running at the same time.
  Scheduler scheduler({3, 16});
  std::latch all_running(3);
  std::atomic<int> finished{0};
  for (int i = 0; i < 3; ++i) {
    scheduler.submit([&] {
      all_running.arrive_and_wait();
      ++finished;
    });
  }

  scheduler.wait_idle();

  RJ_CHECK_EQ(finished.load(), 3);
}

RJ_TEST(never_more_jobs_at_once_than_workers) {
  Scheduler scheduler({3, 32});
  sync_support::ConcurrencyMeter meter;
  // Jobs meet in groups of three: this proves three run together, and a fourth job could
  // only be counted if it started while a group was still running.
  std::barrier group(3);
  for (int i = 0; i < 9; ++i) {
    scheduler.submit([&] {
      meter.enter();
      group.arrive_and_wait();
      meter.leave();
    });
  }

  scheduler.wait_idle();

  RJ_CHECK_EQ(meter.peak(), 3);
  RJ_CHECK_EQ(scheduler.stats().completed, std::size_t{9});
}

RJ_MAIN
