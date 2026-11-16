#pragma once

#include <functional>
#include <string>

namespace taskflow {

/// A unit of work. Jobs with a higher `priority` run before jobs with a lower one; jobs
/// with equal priority run in the order they were submitted.
struct Job {
  std::string name;
  int priority = 0;
  std::function<void()> task;
};

/// A job whose task threw an exception.
struct JobError {
  std::string job_name;
  /// `what()` of a std::exception, otherwise "unknown exception".
  std::string message;
};

}  // namespace taskflow
