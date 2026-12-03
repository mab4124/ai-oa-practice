#!/bin/sh
# AI OA Practice Python runner (profile: python-pytest).
#
# Usage: run-tests.sh <nonce> <build_timeout_s> <suite_timeout_s> <case_timeout_s> <suite>=<files> ...
#
#   <suite>=<files>  suite name, then a comma-separated list of test files or directories
#                    relative to /workspace.
#
# The source tree is mounted read-only at /workspace. Everything written goes to /tmp.
# Progress and reports are written to stdout between marker lines carrying the nonce.
set -u

NONCE="$1"
SUITE_TIMEOUT="$3"
CASE_TIMEOUT="$4"
shift 4

M="::rj:${NONCE}::"
OUT=/tmp/rj
mkdir -p "$OUT" || exit 97
exec 2>&1
cd /workspace || exit 97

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

# A file that does not parse would only surface as a confusing collection error.
phase syntax 60 python /opt/oa-practice/syntax_check.py /workspace || exit 0

# Objective lint: syntax-level errors and pyflakes findings only, ignoring repo config so
# the result is the same for every candidate. Informational; never stops the run.
phase lint 60 ruff check --isolated --no-cache --select E9,F --output-format concise /workspace

for spec in "$@"; do
  suite="${spec%%=*}"
  files="${spec#*=}"
  report="$OUT/$suite.xml"
  old_ifs="$IFS"
  IFS=','
  # shellcheck disable=SC2086 # deliberate word splitting on commas only
  set -- $files
  IFS="$old_ifs"
  phase "test:$suite" "$SUITE_TIMEOUT" python -m pytest \
    -p no:cacheprovider -q --tb=short --color=no \
    -o junit_family=xunit2 --junitxml="$report" \
    --timeout="$CASE_TIMEOUT" --timeout-method=signal \
    --rootdir /workspace "$@"
  emit_report "$suite" "$report"
done
exit 0
