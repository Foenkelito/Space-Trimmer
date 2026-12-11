#!/usr/bin/env bash
set -euo pipefail

export PYTHONDONTWRITEBYTECODE=1

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

echo "[1/5] Parsing manifest.json"
python3 -m json.tool extension/manifest.json >/dev/null

echo "[2/5] Checking JavaScript syntax with Node.js"
if ! command -v node >/dev/null 2>&1; then
  echo "FAIL: Node.js is required only for this portable/CI verifier."
  echo "On macOS, use ./VERIFY.command instead; it uses /usr/bin/osacompile and does not require Node.js."
  exit 1
fi
for file in extension/*.js; do
  node --check "$file"
  echo "PASS: JavaScript syntax: $file"
done

echo "[3/5] Running dependency-free Python tests"
for test_file in tests/test_*.py; do
  python3 "$test_file"
done
for test_file in tests/test_*.js; do
  node "$test_file"
done

echo "[4/5] Running fail-closed static audit"
python3 audit.py

echo "[5/5] Verifying checksums when present"
if [[ -f SHA256SUMS ]]; then
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum -c SHA256SUMS
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 -c SHA256SUMS
  else
    echo "FAIL: neither sha256sum nor shasum is available."
    exit 1
  fi
else
  echo "SHA256SUMS not present; source-tree checksum verification skipped."
fi

echo "ALL PORTABLE CHECKS PASSED"
