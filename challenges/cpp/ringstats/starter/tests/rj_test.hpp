// A deliberately tiny test harness.
//
// Each test executable registers cases with RJ_TEST and ends with RJ_MAIN. When run, it
// first lists every case ("[rj-plan] name"), then prints one result line per case:
//
//   [rj-case] <name> | PASS | <milliseconds>
//   [rj-case] <name> | FAIL | <milliseconds> | <message>
//
// A watchdog stops the executable if a single case runs longer than RJ_CASE_TIMEOUT_MS
// (default 5000), so a deadlock is reported as a failing case instead of a hung build.
#pragma once

#include <chrono>
#include <condition_variable>
#include <cstdio>
#include <cstdlib>
#include <exception>
#include <mutex>
#include <sstream>
#include <string>
#include <thread>
#include <type_traits>
#include <utility>
#include <vector>

namespace rj {

struct TestCase {
  const char* name;
  void (*fn)();
};

inline std::vector<TestCase>& registry() {
  static std::vector<TestCase> cases;
  return cases;
}

struct Registrar {
  Registrar(const char* name, void (*fn)()) { registry().push_back({name, fn}); }
};

class Failure : public std::exception {
 public:
  explicit Failure(std::string message) : message_(std::move(message)) {}
  const char* what() const noexcept override { return message_.c_str(); }

 private:
  std::string message_;
};

template <class T>
std::string describe(const T& value) {
  if constexpr (requires(std::ostream& os, const T& v) { os << v; }) {
    std::ostringstream out;
    if constexpr (std::is_convertible_v<T, std::string_view>) {
      out << '"' << value << '"';
    } else {
      out << value;
    }
    return out.str();
  } else {
    return "(value)";
  }
}

inline std::string location(const char* file, int line) {
  std::string path(file);
  auto slash = path.find_last_of("/\\");
  if (slash != std::string::npos) path = path.substr(slash + 1);
  return path + ":" + std::to_string(line) + ": ";
}

template <class A, class B>
void check_eq(const A& actual, const B& expected, const char* actual_expr, const char* expected_expr, const char* file, int line) {
  if (!(actual == expected)) {
    throw Failure(location(file, line) + "expected " + actual_expr + " == " + expected_expr + ", got " + describe(actual) +
                  " vs " + describe(expected));
  }
}

inline std::string one_line(std::string text) {
  for (char& c : text) {
    if (c == '\n' || c == '\r' || c == '|') c = ' ';
  }
  if (text.size() > 400) text = text.substr(0, 400) + "...";
  return text;
}

inline long case_timeout_ms() {
  const char* value = std::getenv("RJ_CASE_TIMEOUT_MS");
  if (value == nullptr) return 5000;
  long parsed = std::strtol(value, nullptr, 10);
  return parsed > 0 ? parsed : 5000;
}

inline int run_all() {
  for (const auto& test : registry()) std::printf("[rj-plan] %s\n", test.name);
  std::fflush(stdout);

  const long timeout = case_timeout_ms();
  int failed = 0;
  for (const auto& test : registry()) {
    std::mutex mutex;
    std::condition_variable finished_cv;
    bool finished = false;
    const auto started = std::chrono::steady_clock::now();

    std::thread watchdog([&] {
      std::unique_lock<std::mutex> lock(mutex);
      if (!finished_cv.wait_for(lock, std::chrono::milliseconds(timeout), [&] { return finished; })) {
        std::printf("[rj-case] %s | FAIL | %ld | timed out after %ld ms\n", test.name, timeout, timeout);
        std::fflush(stdout);
        std::_Exit(124);
      }
    });

    std::string error;
    try {
      test.fn();
    } catch (const Failure& failure) {
      error = failure.what();
    } catch (const std::exception& exception) {
      error = std::string("unexpected exception: ") + exception.what();
    } catch (...) {
      error = "unexpected non-standard exception";
    }

    {
      std::lock_guard<std::mutex> lock(mutex);
      finished = true;
    }
    finished_cv.notify_all();
    watchdog.join();

    const auto elapsed = std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now() - started).count();
    if (error.empty()) {
      std::printf("[rj-case] %s | PASS | %lld\n", test.name, static_cast<long long>(elapsed));
    } else {
      ++failed;
      std::printf("[rj-case] %s | FAIL | %lld | %s\n", test.name, static_cast<long long>(elapsed), one_line(error).c_str());
    }
    std::fflush(stdout);
  }
  return failed == 0 ? 0 : 1;
}

}  // namespace rj

#define RJ_TEST(name)                                                  \
  static void name();                                                  \
  static const ::rj::Registrar name##_registrar(#name, &name);         \
  static void name()

#define RJ_CHECK(condition)                                                                              \
  do {                                                                                                   \
    if (!(condition)) throw ::rj::Failure(::rj::location(__FILE__, __LINE__) + "check failed: " #condition); \
  } while (false)

#define RJ_CHECK_EQ(actual, expected) ::rj::check_eq((actual), (expected), #actual, #expected, __FILE__, __LINE__)

#define RJ_CHECK_THROWS(expression, ExceptionType)                                                        \
  do {                                                                                                    \
    bool rj_thrown = false;                                                                               \
    try {                                                                                                 \
      (void)(expression);                                                                                 \
    } catch (const ExceptionType&) {                                                                      \
      rj_thrown = true;                                                                                   \
    } catch (const std::exception& rj_other) {                                                            \
      throw ::rj::Failure(::rj::location(__FILE__, __LINE__) + #expression " threw the wrong exception: " + \
                          rj_other.what());                                                               \
    }                                                                                                     \
    if (!rj_thrown) throw ::rj::Failure(::rj::location(__FILE__, __LINE__) + #expression " did not throw " #ExceptionType); \
  } while (false)

#define RJ_MAIN \
  int main() { return ::rj::run_all(); }
