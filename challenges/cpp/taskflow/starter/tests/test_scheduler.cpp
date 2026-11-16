#include <algorithm>
#include <atomic>
#include <mutex>
#include <stdexcept>
#include <string>
#include <thread>
#include <vector>

#include "rj_test.hpp"
#include "sync_support.hpp"
#include "taskflow/scheduler.hpp"

using taskflow::Scheduler;
using taskflow::SubmitResult;

namespace {

/// Thread-safe log of job names in execution order.
class Recorder {
 public:
  auto record(std::string name) {
    return [this, name = std::move(name)] {
      std::lock_guard<std::mutex> lock(mutex_);
      names_.push_back(name);
    };
  }
  std::vector<std::string> names() const {
    std::lock_guard<std::mutex> lock(mutex_);
    return names_;
  }

 private:
  mutable std::mutex mutex_;
  std::vector<std::string> names_;
};

}  // namespace

RJ_TEST(executes_a_single_job) {
  Scheduler scheduler({2, 8});
  std::atomic<int> runs{0};

  RJ_CHECK(scheduler.submit([&] { ++runs; }) == SubmitResult::Accepted);
  scheduler.wait_idle();

  RJ_CHECK_EQ(runs.load(), 1);
  RJ_CHECK_EQ(scheduler.stats().completed, std::size_t{1});
}

RJ_TEST(pending_jobs_run_in_priority_order) {
  Scheduler scheduler({1, 8});
  sync_support::Gate gate;
  Recorder recorder;
  scheduler.submit(gate.task(), 100, "gate");
  gate.wait_until_started();

  scheduler.submit(recorder.record("low"), 1);
  scheduler.submit(recorder.record("high"), 9);
  scheduler.submit(recorder.record("mid"), 5);
  gate.release();
  scheduler.wait_idle();

  RJ_CHECK(recorder.names() == (std::vector<std::string>{"high", "mid", "low"}));
}

RJ_TEST(equal_priority_jobs_run_in_submission_order) {
  Scheduler scheduler({1, 16});
  sync_support::Gate gate;
  Recorder recorder;
  scheduler.submit(gate.task());
  gate.wait_until_started();

  std::vector<std::string> expected;
  for (int i = 0; i < 12; ++i) {
    expected.push_back(std::to_string(i));
    scheduler.submit(recorder.record(std::to_string(i)), 3);
  }
  gate.release();
  scheduler.wait_idle();

  RJ_CHECK(recorder.names() == expected);
}

RJ_TEST(submission_is_rejected_when_the_queue_is_full) {
  Scheduler scheduler({1, 3});
  sync_support::Gate gate;
  scheduler.submit(gate.task());
  gate.wait_until_started();

  std::vector<SubmitResult> results;
  for (int i = 0; i < 5; ++i) results.push_back(scheduler.submit([] {}));
  gate.release();
  scheduler.wait_idle();

  const std::vector<SubmitResult> expected{SubmitResult::Accepted, SubmitResult::Accepted, SubmitResult::Accepted,
                                           SubmitResult::QueueFull, SubmitResult::QueueFull};
  RJ_CHECK(results == expected);
  RJ_CHECK_EQ(scheduler.stats().accepted, std::size_t{4});
  RJ_CHECK_EQ(scheduler.stats().rejected, std::size_t{2});
}

RJ_TEST(shutdown_runs_every_accepted_job) {
  Scheduler scheduler({1, 8});
  sync_support::Gate gate;
  std::atomic<int> executed{0};
  scheduler.submit(gate.task());
  gate.wait_until_started();
  for (int i = 0; i < 5; ++i) scheduler.submit([&] { ++executed; });

  std::thread stopper([&] { scheduler.shutdown(); });
  sync_support::wait_for([&] { return scheduler.is_shut_down(); });
  gate.release();
  stopper.join();

  RJ_CHECK_EQ(executed.load(), 5);
  RJ_CHECK_EQ(scheduler.stats().completed, std::size_t{6});
}

RJ_TEST(submission_is_rejected_after_shutdown) {
  Scheduler scheduler({2, 8});
  std::atomic<int> executed{0};
  scheduler.shutdown();

  const SubmitResult result = scheduler.submit([&] { ++executed; });

  RJ_CHECK(result == SubmitResult::ShutDown);
  RJ_CHECK_EQ(executed.load(), 0);
  RJ_CHECK_EQ(scheduler.stats().accepted, std::size_t{0});
}

RJ_TEST(no_accepted_job_is_silently_lost) {
  Scheduler scheduler({2, 16});
  sync_support::Gate gate(2);
  scheduler.submit(gate.task());
  scheduler.submit(gate.task());
  gate.wait_until_started();

  std::atomic<int> accepted{0};
  std::atomic<int> executed{0};
  std::vector<std::thread> producers;
  for (int p = 0; p < 4; ++p) {
    producers.emplace_back([&] {
      for (int i = 0; i < 50; ++i) {
        if (scheduler.submit([&] { ++executed; }) == SubmitResult::Accepted) ++accepted;
      }
    });
  }
  for (auto& producer : producers) producer.join();

  std::thread stopper([&] { scheduler.shutdown(); });
  sync_support::wait_for([&] { return scheduler.is_shut_down(); });
  gate.release();
  stopper.join();

  const auto stats = scheduler.stats();
  RJ_CHECK_EQ(accepted.load(), 16);
  RJ_CHECK_EQ(executed.load(), accepted.load());
  RJ_CHECK_EQ(stats.accepted, std::size_t{18});
  RJ_CHECK_EQ(stats.rejected, std::size_t{200 - 16});
  RJ_CHECK_EQ(stats.completed, std::size_t{18});
}

RJ_TEST(job_exceptions_do_not_stop_the_workers) {
  Scheduler scheduler({2, 16});
  std::atomic<int> executed{0};
  scheduler.submit([] { throw std::runtime_error("boom"); }, 0, "exploder");
  scheduler.submit([] { throw 42; }, 0, "weird");
  for (int i = 0; i < 6; ++i) scheduler.submit([&] { ++executed; });
  scheduler.wait_idle();

  scheduler.submit([&] { ++executed; });
  scheduler.wait_idle();

  const auto stats = scheduler.stats();
  RJ_CHECK_EQ(executed.load(), 7);
  RJ_CHECK_EQ(stats.completed, std::size_t{7});
  RJ_CHECK_EQ(stats.failed, std::size_t{2});
  const auto errors = scheduler.errors();
  RJ_CHECK_EQ(errors.size(), std::size_t{2});
  const auto has = [&](const std::string& name, const std::string& message) {
    return std::any_of(errors.begin(), errors.end(), [&](const auto& e) { return e.job_name == name && e.message == message; });
  };
  RJ_CHECK(has("exploder", "boom"));
  RJ_CHECK(has("weird", "unknown exception"));
}

RJ_MAIN
