#include "taskflow/queue.hpp"

#include <stdexcept>
#include <utility>

namespace taskflow {

bool JobQueue::Compare::operator()(const Entry& a, const Entry& b) const {
  // std::priority_queue pops the "largest" element first: higher priority wins, and among
  // equal priorities the entry with the smaller sequence number (pushed earlier) wins.
  if (a.job.priority != b.job.priority) return a.job.priority < b.job.priority;
  return a.sequence > b.sequence;
}

JobQueue::JobQueue(std::size_t capacity) : capacity_(capacity) {
  if (capacity == 0) throw std::invalid_argument("queue capacity must be at least 1");
}

PushResult JobQueue::try_push(Job job) {
  {
    std::lock_guard<std::mutex> lock(mutex_);
    if (closed_) return PushResult::Closed;
    if (entries_.size() >= capacity_) return PushResult::Full;
    entries_.push(Entry{std::move(job), next_sequence_++});
  }
  available_.notify_one();
  return PushResult::Accepted;
}

std::optional<Job> JobQueue::take_locked() {
  if (entries_.empty()) return std::nullopt;
  // top() is const; the element is moved out right before it is popped.
  Job job = std::move(const_cast<Entry&>(entries_.top()).job);
  entries_.pop();
  return job;
}

std::optional<Job> JobQueue::pop() {
  std::unique_lock<std::mutex> lock(mutex_);
  available_.wait(lock, [this] { return closed_ || !entries_.empty(); });
  // A closed queue still hands out the jobs it holds; it is finished once it is empty.
  return take_locked();
}

std::optional<Job> JobQueue::try_pop() {
  std::lock_guard<std::mutex> lock(mutex_);
  return take_locked();
}

void JobQueue::close() {
  {
    std::lock_guard<std::mutex> lock(mutex_);
    closed_ = true;
  }
  available_.notify_all();
}

bool JobQueue::closed() const {
  std::lock_guard<std::mutex> lock(mutex_);
  return closed_;
}

std::size_t JobQueue::size() const {
  std::lock_guard<std::mutex> lock(mutex_);
  return entries_.size();
}

}  // namespace taskflow
