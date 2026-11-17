#!/bin/sh
# Run each test file of one suite in its own `node --test` process.
#
# Usage: run-suite.sh <out_dir> <suite> <case_timeout_ms> <file>...
#
# Node's JUnit reporter does not record which file a test came from, so every file gets
# its own report (<suite>.<n>.xml) next to a <suite>.<n>.name file holding its path.
set -u

out="$1"
suite="$2"
case_ms="$3"
shift 3

status=0
index=0
for file in "$@"; do
  index=$((index + 1))
  printf '%s\n' "$file" > "$out/$suite.$index.name"
  # The file already has its own process here, so tests run in-process
  # (isolation=none). Otherwise --test-timeout would also cap the whole file and every
  # test after the limit would silently go unreported.
  node --test --experimental-test-isolation=none \
    --test-reporter=spec --test-reporter-destination=stdout \
    --test-reporter=junit --test-reporter-destination="$out/$suite.$index.xml" \
    --test-timeout="$case_ms" --test-force-exit "$file" || status=1
done
exit "$status"
