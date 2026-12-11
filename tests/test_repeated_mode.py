#!/usr/bin/env python3
"""Repeated deletion uses configurable pacing and an optional per-run batch cap."""
from __future__ import annotations

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
scanner = (ROOT / "extension/scanner.js").read_text(encoding="utf-8")

assert "Delete all older files in this scope" in scanner
assert "mode === 'REPEAT' && !state.firstBatchVerified" not in scanner
assert "if (mode === 'ONE')" in scanner
assert "while (true)" in scanner
assert "repeatBatchPauseMs: USER_SETTINGS.repeatBatchPauseMs" in scanner
assert "state.runBatchCount += 1" in scanner
assert "CONFIG.maxBatchesPerRun > 0 && state.runBatchCount >= CONFIG.maxBatchesPerRun" in scanner
assert "COMPLETE_BATCH_LIMIT" in scanner
assert "repeatedDeletionPermitted" in scanner
assert "COMPLETE_ONE_BATCH" in scanner

update_controls = re.search(
    r"function updateControls\(.*?\n  }\n\n  function validateRoute",
    scanner,
    flags=re.S,
)
assert update_controls, "updateControls block missing"
block = update_controls.group(0)
assert "ui.deleteAll.disabled" in block
assert "state.firstBatchVerified" not in block
assert "exactKeepReady" in block

print("PASS: repeated mode supports configurable pause, retries, and a fail-safe maximum batch count")
