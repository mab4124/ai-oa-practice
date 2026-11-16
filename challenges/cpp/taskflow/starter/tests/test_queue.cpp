#include <string>
#include <vector>

#include "rj_test.hpp"
#include "taskflow/queue.hpp"

using taskflow::Job;
using taskflow::JobQueue;
using taskflow::PushResult;

namespace {

Job named(std::string name, int priority = 0) { return Job{std::move(name), priority, [] {}}; }

std::vector<std::string> drain(JobQueue& queue) {
  std::vector<std::string> names;
  while (auto job = queue.try_pop()) names.push_back(job->name);
  return names;
}

}  // namespace

RJ_TEST(pops_the_highest_priority_first) {
  JobQueue queue(8);
  queue.try_push(named("low", 1));
  queue.try_push(named("high", 9));
  queue.try_push(named("mid", 5));

  RJ_CHECK(drain(queue) == (std::vector<std::string>{"high", "mid", "low"}));
}

RJ_TEST(equal_priorities_keep_submission_order) {
  JobQueue queue(16);
  for (int i = 0; i < 10; ++i) queue.try_push(named("job-" + std::to_string(i)));

  std::vector<std::string> expected;
  for (int i = 0; i < 10; ++i) expected.push_back("job-" + std::to_string(i));
  RJ_CHECK(drain(queue) == expected);
}

RJ_TEST(push_is_rejected_when_the_queue_is_full) {
  JobQueue queue(2);

  RJ_CHECK(queue.try_push(named("a")) == PushResult::Accepted);
  RJ_CHECK(queue.try_push(named("b")) == PushResult::Accepted);
  RJ_CHECK(queue.try_push(named("c")) == PushResult::Full);
  RJ_CHECK_EQ(queue.size(), std::size_t{2});
}

RJ_TEST(closed_queue_refuses_pushes_but_hands_out_queued_jobs) {
  JobQueue queue(4);
  queue.try_push(named("queued"));
  queue.close();

  RJ_CHECK(queue.try_push(named("late")) == PushResult::Closed);
  auto job = queue.pop();
  RJ_CHECK(job.has_value());
  RJ_CHECK_EQ(job->name, std::string("queued"));
  RJ_CHECK(!queue.pop().has_value());
}

RJ_TEST(try_pop_on_an_empty_queue_returns_nothing) {
  JobQueue queue(1);
  RJ_CHECK(!queue.try_pop().has_value());
  RJ_CHECK_EQ(queue.size(), std::size_t{0});
}

RJ_MAIN
