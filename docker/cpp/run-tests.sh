#!/bin/sh
# AI OA Practice C++ runner (profile: cpp-cmake-ctest).
#
# Usage: run-tests.sh <nonce> <build_timeout_s> <suite_timeout_s> <case_timeout_s> <suite>=<files> ...
#
#   <suite>=<files>  suite name, then a comma-separated list of test source files. Each
#                    file's stem must be the name of a CTest test. An empty list runs
#                    every registered test.
#
# The source tree is mounted read-only at /workspace. Everything written goes to /tmp.
# Progress and reports are written to stdout between marker lines carrying the nonce.
set -u

NONCE="$1"
BUILD_TIMEOUT="$2"
SUITE_TIMEOUT="$3"
CASE_TIMEOUT="$4"
shift 4

M="::rj:${NONCE}::"
OUT=/tmp/rj
BUILD="$OUT/build"
mkdir -p "$BUILD" || exit 97
exec 2>&1

# phase <name> <timeout_s> <command...>
phase() {
  phase_name="$1"
  phase_limit="$2"
  shift 2
  echo "${M}phase ${phase_name} start"
  timeout -k 2 "$phase_limit" "$@"
  phase_code=$?
  echo
  echo "${M}phase ${phase_name} end ${phase_code}"
  return "$phase_code"
}

# emit_report <suite> <junit-file>
emit_report() {
  if [ -f "$2" ]; then
    echo "${M}report $1 begin"
    base64 "$2"
    echo "${M}report $1 end"
  fi
}

phase configure "$BUILD_TIMEOUT" cmake -S /workspace -B "$BUILD" \
  -DCMAKE_BUILD_TYPE=Release \
  -DCMAKE_CXX_FLAGS_INIT="-Wall -Wextra" || exit 0

phase build "$BUILD_TIMEOUT" cmake --build "$BUILD" --parallel 2 || exit 0

RJ_CASE_TIMEOUT_MS=$((CASE_TIMEOUT * 1000))
export RJ_CASE_TIMEOUT_MS

# CTest kills a single hung test slightly before the suite limit so its report survives.
CTEST_TIMEOUT=$((SUITE_TIMEOUT - 2))
if [ "$CTEST_TIMEOUT" -lt 1 ]; then CTEST_TIMEOUT=1; fi

for spec in "$@"; do
  suite="${spec%%=*}"
  files="${spec#*=}"
  regex=""
  if [ -n "$files" ]; then
    old_ifs="$IFS"
    IFS=','
    for f in $files; do
      stem="$(basename "$f")"
      stem="${stem%.*}"
      regex="${regex:+$regex|}$stem"
    done
    IFS="$old_ifs"
  fi
  report="$OUT/$suite.xml"
  if [ -n "$regex" ]; then
    phase "test:$suite" "$SUITE_TIMEOUT" ctest --test-dir "$BUILD" --output-junit "$report" \
      --output-on-failure --timeout "$CTEST_TIMEOUT" \
      --test-output-size-passed 262144 --test-output-size-failed 262144 \
      -R "^($regex)\$"
  else
    phase "test:$suite" "$SUITE_TIMEOUT" ctest --test-dir "$BUILD" --output-junit "$report" \
      --output-on-failure --timeout "$CTEST_TIMEOUT" \
      --test-output-size-passed 262144 --test-output-size-failed 262144
  fi
  emit_report "$suite" "$report"
done
exit 0
