// Helpers shared by the RingStats tests.
#pragma once

#include <cmath>
#include <string>
#include <vector>

#include "rj_test.hpp"

namespace test_support {

inline std::string join(const std::vector<double>& values) {
  std::string text = "{";
  for (std::size_t i = 0; i < values.size(); ++i) {
    if (i > 0) text += ", ";
    text += std::to_string(values[i]);
  }
  return text + "}";
}

inline void check_values(const std::vector<double>& actual, const std::vector<double>& expected, const char* file, int line) {
  if (actual != expected) {
    throw ::rj::Failure(::rj::location(file, line) + "expected " + join(expected) + ", got " + join(actual));
  }
}

inline void check_near(double actual, double expected, double tolerance, const char* file, int line) {
  if (!(std::fabs(actual - expected) <= tolerance)) {
    throw ::rj::Failure(::rj::location(file, line) + "expected " + std::to_string(expected) + " (+/- " +
                        std::to_string(tolerance) + "), got " + std::to_string(actual));
  }
}

}  // namespace test_support

#define CHECK_VALUES(actual, ...) ::test_support::check_values((actual), std::vector<double>__VA_ARGS__, __FILE__, __LINE__)
#define CHECK_NEAR(actual, expected, tolerance) ::test_support::check_near((actual), (expected), (tolerance), __FILE__, __LINE__)
