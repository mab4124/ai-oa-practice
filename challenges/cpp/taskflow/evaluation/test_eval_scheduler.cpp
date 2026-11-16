#include <atomic>
#include <mutex>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>

#include "rj_test.hpp"
#include "sync_support.hpp"
#include "taskflow/scheduler.hpp"

using taskflow::Job;
using taskflow::Scheduler;
using taskflow::SchedulerOptions;
using taskflow::SubmitResult;

RJ_TEST(invalid_options_are_rejected) {
  RJ_CHECK_THROWS(Scheduler(SchedulerOptions{0, 8}), std::invalid_argument);
  RJ_CHECK_THROWS(Scheduler(SchedulerOptions{2, 0}), std::invalid_argument);
}

RJ_TEST(a_job_without_a_task_is_rejected) {
  Scheduler scheduler({1, 4});
  RJ_CHECK_THROWS(scheduler.submit(Job{"empty", 0, {}}), std::invalid_argument);
  RJ_CHECK_EQ(scheduler.stats().accepted, std::size_t{0});
}

RJ_TEST(wait_idle_returns_immediately_without_jobs) {
  Scheduler scheduler({2, 4});
  scheduler.wait_idle();
  RJ_CHECK_EQ(scheduler.stats().completed, std::size_t{0});
}

RJ_TEST(wait_idle_counts_failed_jobs_as_finished) {
  Scheduler scheduler({1, 4});
  scheduler.submit([] { throw std::logic_error("bad state"); }, 0, "bad");
  scheduler.wait_idle();
  RJ_CHECK_EQ(scheduler.stats().failed, std::size_t{1});
}

RJ_TEST(errors_are_recorded_in_failure_order) {
  Scheduler scheduler({1, 16});
  for (int i = 0; i < 5; ++i) {
    scheduler.submit([i] { throw std::runtime_error("failure " + std::to_string(i)); }, 0, "job-" + std::to_string(i));
  }
  scheduler.wait_idle();

  const auto errors = scheduler.errors();
  RJ_CHECK_EQ(errors.size(), std::size_t{5});
  for (int i = 0; i < 5; ++i) {
    RJ_CHECK_EQ(errors[static_cast<std::size_t>(i)].job_name, "job-" + std::to_string(i));
    RJ_CHECK_EQ(errors[static_cast<std::size_t>(i)].message, "failure " + std::to_string(i));
  }
}

RJ_TEST(a_single_worker_survives_many_failures) {
  Scheduler scheduler({1, 128});
  std::atomic<int> succeeded{0};
  for (int i = 0; i < 100; ++i) scheduler.submit([] { throw std::runtime_error("x"); });
  scheduler.submit([&] { ++succeeded; });
  scheduler.wait_idle();

  RJ_CHECK_EQ(succeeded.load(), 1);
  RJ_CHECK_EQ(scheduler.stats().failed, std::size_t{100});
}

RJ_TEST(jobs_can_submit_further_jobs) {
  Scheduler scheduler({2, 16});
  std::atomic<int> children{0};
  scheduler.submit([&] {
    for (int i = 0; i < 4; ++i) scheduler.submit([&] { ++children; });
  });

  sync_support::wait_for([&] { return scheduler.stats().accepted == 5; });
  scheduler.wait_idle();

  RJ_CHECK_EQ(children.load(), 4);
}

RJ_TEST(space_freed_by_a_worker_can_be_reused) {
  Scheduler scheduler({1, 1});
  sync_support::Gate gate;
  scheduler.submit(gate.task());
  gate.wait_until_started();

  const auto first = scheduler.submit([] {});
  const auto second = scheduler.submit([] {});
  gate.release();
  scheduler.wait_idle();
  const auto third = scheduler.submit([] {});
  scheduler.wait_idle();

  RJ_CHECK(first == SubmitResult::Accepted);
  RJ_CHECK(second == SubmitResult::QueueFull);
  RJ_CHECK(third == SubmitResult::Accepted);
  RJ_CHECK_EQ(scheduler.stats().completed, std::size_t{3});
}

RJ_TEST(rejected_counts_both_full_and_shutdown_results) {
  Scheduler scheduler({1, 1});
  sync_support::Gate gate;
  scheduler.submit(gate.task());
  gate.wait_until_started();
  scheduler.submit([] {});
  const auto full = scheduler.submit([] {});

  std::thread stopper([&] { scheduler.shutdown(); });
  sync_support::wait_for([&] { return scheduler.is_shut_down(); });
  const auto closed = scheduler.submit([] {});
  gate.release();
  stopper.join();

  RJ_CHECK(full == SubmitResult::QueueFull);
  RJ_CHECK(closed == SubmitResult::ShutDown);
  const auto stats = scheduler.stats();
  RJ_CHECK_EQ(stats.accepted, std::size_t{2});
  RJ_CHECK_EQ(stats.rejected, std::size_t{2});
  RJ_CHECK_EQ(stats.completed, std::size_t{2});
}

RJ_TEST(shutdown_is_idempotent_and_safe_from_several_threads) {
  Scheduler scheduler({2, 32});
  sync_support::Gate gate(2);
  std::atomic<int> executed{0};
  scheduler.submit(gate.task());
  scheduler.submit(gate.task());
  gate.wait_until_started();
  for (int i = 0; i < 20; ++i) scheduler.submit([&] { ++executed; });

  std::atomic<int> saw_all_jobs{0};
  std::vector<std::thread> stoppers;
  for (int i = 0; i < 3; ++i) {
    stoppers.emplace_back([&] {
      scheduler.shutdown();
      if (executed.load() == 20) ++saw_all_jobs;
    });
  }
  sync_support::wait_for([&] { return scheduler.is_shut_down(); });
  gate.release();
  for (auto& stopper : stoppers) stopper.join();
  scheduler.shutdown();

  RJ_CHECK_EQ(saw_all_jobs.load(), 3);
}

RJ_TEST(destructor_drains_accepted_jobs) {
  std::atomic<int> executed{0};
  {
    Scheduler scheduler({2, 64});
    for (int i = 0; i < 50; ++i) scheduler.submit([&] { ++executed; });
  }
  RJ_CHECK_EQ(executed.load(), 50);
}

RJ_TEST(high_volume_submission_from_many_threads) {
  Scheduler scheduler({4, 5000});
  sync_support::ConcurrencyMeter meter;
  std::atomic<int> executed{0};
  std::vector<std::thread> producers;
  for (int p = 0; p < 8; ++p) {
    producers.emplace_back([&] {
      for (int i = 0; i < 500; ++i) {
        scheduler.submit([&] {
          meter.enter();
          ++executed;
          meter.leave();
        }, i % 3);
      }
    });
  }
  for (auto& producer : producers) producer.join();
  scheduler.wait_idle();

  RJ_CHECK_EQ(executed.load(), 4000);
  RJ_CHECK(meter.peak() <= 4);
  RJ_CHECK_EQ(scheduler.stats().accepted, std::size_t{4000});
  RJ_CHECK_EQ(scheduler.stats().rejected, std::size_t{0});
}

RJ_MAIN
