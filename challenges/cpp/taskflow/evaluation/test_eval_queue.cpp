#include <algorithm>
#include <random>
#include <stdexcept>
#include <string>
#include <thread>
#include <utility>
#include <vector>

#include "rj_test.hpp"
#include "sync_support.hpp"
#include "taskflow/queue.hpp"

using taskflow::Job;
using taskflow::JobQueue;
using taskflow::PushResult;

namespace {

Job named(std::string name, int priority = 0) { return Job{std::move(name), priority, [] {}}; }

}  // namespace

RJ_TEST(zero_capacity_is_rejected) { RJ_CHECK_THROWS(JobQueue(0), std::invalid_argument); }

RJ_TEST(capacity_of_one) {
  JobQueue queue(1);
  RJ_CHECK(queue.try_push(named("a")) == PushResult::Accepted);
  RJ_CHECK(queue.try_push(named("b")) == PushResult::Full);
  RJ_CHECK(queue.try_pop().has_value());
  RJ_CHECK(queue.try_push(named("c")) == PushResult::Accepted);
}

RJ_TEST(ordering_is_a_stable_sort_by_priority) {
  JobQueue queue(500);
  std::mt19937 random(12345);
  std::vector<std::pair<int, std::string>> pushed;
  for (int i = 0; i < 300; ++i) {
    const int priority = static_cast<int>(random() % 7) - 3;
    pushed.emplace_back(priority, "job-" + std::to_string(i));
    queue.try_push(named(pushed.back().second, priority));
  }
  std::stable_sort(pushed.begin(), pushed.end(), [](const auto& a, const auto& b) { return a.first > b.first; });

  for (const auto& [priority, name] : pushed) {
    auto job = queue.try_pop();
    RJ_CHECK(job.has_value());
    RJ_CHECK_EQ(job->name, name);
    RJ_CHECK_EQ(job->priority, priority);
  }
  RJ_CHECK(!queue.try_pop().has_value());
}

RJ_TEST(fifo_holds_when_pushes_and_pops_interleave) {
  JobQueue queue(8);
  queue.try_push(named("a"));
  queue.try_push(named("b"));
  RJ_CHECK_EQ(queue.try_pop()->name, std::string("a"));
  queue.try_push(named("c"));
  queue.try_push(named("d"));
  RJ_CHECK_EQ(queue.try_pop()->name, std::string("b"));
  RJ_CHECK_EQ(queue.try_pop()->name, std::string("c"));
  RJ_CHECK_EQ(queue.try_pop()->name, std::string("d"));
}

RJ_TEST(pop_blocks_until_a_job_arrives) {
  JobQueue queue(4);
  std::string received;
  std::thread consumer([&] {
    auto job = queue.pop();
    if (job) received = job->name;
  });

  queue.try_push(named("delivered"));
  consumer.join();

  RJ_CHECK_EQ(received, std::string("delivered"));
}

RJ_TEST(close_wakes_consumers_blocked_on_an_empty_queue) {
  JobQueue queue(4);
  std::vector<std::thread> consumers;
  std::atomic<int> empty_results{0};
  for (int i = 0; i < 3; ++i) {
    consumers.emplace_back([&] {
      if (!queue.pop().has_value()) ++empty_results;
    });
  }

  queue.close();
  for (auto& consumer : consumers) consumer.join();

  RJ_CHECK_EQ(empty_results.load(), 3);
  RJ_CHECK(queue.closed());
}

RJ_TEST(a_closed_queue_drains_in_priority_order) {
  JobQueue queue(8);
  queue.try_push(named("low", 1));
  queue.try_push(named("high", 5));
  queue.try_push(named("low-2", 1));
  queue.close();

  std::vector<std::string> names;
  while (auto job = queue.pop()) names.push_back(job->name);

  RJ_CHECK(names == (std::vector<std::string>{"high", "low", "low-2"}));
  RJ_CHECK(queue.try_push(named("late")) == PushResult::Closed);
}

RJ_TEST(full_check_comes_after_closed_check) {
  JobQueue queue(1);
  queue.try_push(named("a"));
  queue.close();
  RJ_CHECK(queue.try_push(named("b")) == PushResult::Closed);
}

RJ_TEST(concurrent_producers_and_consumers_lose_nothing) {
  JobQueue queue(32);
  std::atomic<int> pushed{0};
  std::atomic<int> popped{0};
  std::vector<std::thread> threads;
  for (int p = 0; p < 4; ++p) {
    threads.emplace_back([&] {
      for (int i = 0; i < 2000; ++i) {
        while (queue.try_push(named("x")) != PushResult::Accepted) std::this_thread::yield();
        ++pushed;
      }
    });
  }
  for (int c = 0; c < 3; ++c) {
    threads.emplace_back([&] {
      while (auto job = queue.pop()) ++popped;
    });
  }
  for (int p = 0; p < 4; ++p) threads[static_cast<std::size_t>(p)].join();
  sync_support::wait_for([&] { return queue.size() == 0; });
  queue.close();
  for (std::size_t c = 4; c < threads.size(); ++c) threads[c].join();

  RJ_CHECK_EQ(pushed.load(), 8000);
  RJ_CHECK_EQ(popped.load(), 8000);
}

RJ_MAIN
