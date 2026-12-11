#!/bin/bash
set -euo pipefail

export PYTHONDONTWRITEBYTECODE=1

ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT"

if ! command -v python3 >/dev/null 2>&1; then
  cat <<'MSG'
FAIL: python3 is required for the local manifest and source audit.

Install the Xcode Command Line Tools or full Xcode if Python 3 is unavailable,
then retry. Node.js, npm, Homebrew, and third-party Python packages are not required.
MSG
  exit 1
fi

if [[ ! -x /usr/bin/osacompile ]]; then
  cat <<'MSG'
FAIL: /usr/bin/osacompile is unavailable.

This is a standard macOS system tool used only to compile-check the packaged
JavaScript without running it. No Node.js installation is required.
MSG
  exit 1
fi

echo "[1/5] Parsing manifest.json"
python3 -m json.tool extension/manifest.json >/dev/null

echo "[2/5] Checking JavaScript syntax with macOS /usr/bin/osacompile"
JS_FILES=(extension/*.js)
TEMP_CHECK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/lclt-js-check.XXXXXX")"
trap 'rm -rf "$TEMP_CHECK_DIR"' EXIT
for file in "${JS_FILES[@]}"; do
  output="$TEMP_CHECK_DIR/$(basename "$file").scpt"
  /usr/bin/osacompile -l JavaScript -o "$output" "$file"
  echo "PASS: JavaScript syntax: $file"
done

echo "[3/5] Running dependency-free source, DOM-contract, and batch-boundary tests"
for test_file in tests/test_*.py; do
  python3 "$test_file"
done

LCLT_TEST_NODE="${LCLT_NODE_BIN:-$(command -v node || true)}"
if [[ -n "$LCLT_TEST_NODE" ]]; then
  for test_file in tests/test_*.js; do
    "$LCLT_TEST_NODE" "$test_file"
  done
else
  echo "NOTE: Executable compatibility tests skipped; set LCLT_NODE_BIN to Node.js to run them."
fi

echo "[4/5] Running fail-closed static audit"
python3 audit.py

echo "[5/5] Verifying checksums"
if [[ -f SHA256SUMS ]]; then
  shasum -a 256 -c SHA256SUMS
else
  echo "SHA256SUMS not present yet; skip"
fi

echo "ALL CHECKS PASSED"
