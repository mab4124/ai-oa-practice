// Synchronisation helpers for deterministic concurrency tests. Nothing here sleeps.
#pragma once

#include <atomic>
#include <future>
#include <latch>
#include <thread>

namespace sync_support {

/// Occupies workers until released. `started` counts down once per job that has begun.
class Gate {
 public:
  explicit Gate(std::ptrdiff_t jobs = 1) : started_(jobs), released_(release_.get_future().share()) {}

  /// A task that announces it started, then blocks until `release()`.
  auto task() {
    return [this] {
      started_.count_down();
      released_.wait();
    };
  }

  void wait_until_started() { started_.wait(); }

  void release() {
    if (!released_flag_.exchange(true)) release_.set_value();
  }

  ~Gate() { release(); }

 private:
  std::latch started_;
  std::promise<void> release_;
  std::shared_future<void> released_;
  std::atomic<bool> released_flag_{false};
};

/// Tracks how many tasks run at the same time.
class ConcurrencyMeter {
 public:
  void enter() {
    const int now = ++active_;
    int seen = peak_.load();
    while (now > seen && !peak_.compare_exchange_weak(seen, now)) {
    }
  }
  void leave() { --active_; }
  int peak() const { return peak_.load(); }

 private:
  std::atomic<int> active_{0};
  std::atomic<int> peak_{0};
};

/// Spin (yielding) until `condition` holds. Used to wait for state changes in another
/// thread without guessing a sleep duration; the test watchdog bounds the wait.
template <class Condition>
void wait_for(Condition condition) {
  while (!condition()) std::this_thread::yield();
}

}  // namespace sync_support
