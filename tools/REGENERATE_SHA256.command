#!/bin/bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
find . -type f \
  ! -path './.git' \
  ! -path './.git/*' \
  ! -path './build/*' \
  ! -path '*/__pycache__/*' \
  ! -name '*.pyc' \
  ! -name '*.pyo' \
  ! -name '.DS_Store' \
  ! -name 'SHA256SUMS' \
  ! -name '*.zip' \
  ! -name '*.tgz' \
  -print | LC_ALL=C sort | while IFS= read -r file; do
    shasum -a 256 "$file"
  done > SHA256SUMS
printf 'Wrote %s/SHA256SUMS\n' "$ROOT"
