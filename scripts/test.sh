#!/bin/sh
# Run every check the project has. POSIX sh, no build system.
set -eu

SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
ROOT=$(CDPATH= cd -- "$SCRIPT_DIR/.." && pwd)
cd "$ROOT"

echo "== Extension tests =="
for f in tests/test-*.js; do
  echo "-- $f"
  node "$f"
done

echo "== Python byte-compile =="
python3 -m compileall -q server

echo "== Python tests =="
python3 -m unittest discover -s tests -p 'test_*.py' -v

echo "ALL CHECKS PASSED"
