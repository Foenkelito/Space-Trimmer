#!/usr/bin/env python3
"""Static and pure-model tests for bounded v0.4.4 settings."""
from __future__ import annotations

from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
settings = (ROOT / "extension/settings.js").read_text(encoding="utf-8")
popup = (ROOT / "extension/popup.html").read_text(encoding="utf-8")
assert "const SPACE_SWEEP_STORAGE_KEY = 'spaceSweepSettings.v1'" in settings
for element_id in ("space-retention-mode", "space-keep-count", "space-batch-size", "space-pause-seconds", "space-max-batches", "save-space-settings"):
    assert f'id="{element_id}"' in popup

assert "keepCount: Object.freeze({ min: 1, max: 1000 })" in settings
assert "batchSize: Object.freeze({ min: 1, max: 100 })" in settings
assert "deleteMaxAttempts: Object.freeze({ min: 1, max: 10 })" in settings
assert "nativeErrorRetryMaxAttempts: Object.freeze({ min: 0, max: 10 })" in settings
assert "nativeErrorRetryPauseMs: Object.freeze({ min: 500, max: 30000 })" in settings
assert "clearMaxPasses: Object.freeze({ min: 1, max: 10 })" in settings
assert "maxBatchesPerRun: Object.freeze({ min: 0, max: 10000 })" in settings
assert "AUTO_START_MODES = Object.freeze(['MANUAL', 'FREEZE', 'ONE', 'REPEAT'])" in settings
assert "REPORT_DETAILS = Object.freeze(['REDACTED', 'FULL'])" in settings
assert "ARRIVAL_POLICIES = Object.freeze(['PROTECT_AND_CONTINUE', 'STOP'])" in settings
assert "return `DELETE OLDER DOCUMENTS KEEP ${normalized.keepCount}`" in settings
assert "LAUNCH_MAX_AGE_MS = 2 * 60 * 1000" in settings
assert "destructiveArmed && phraseMatches" in settings
assert "normalized.deleteNoProgressMs + 5000" in settings
assert "reportDetail: 'REDACTED'" in settings
assert "rememberSettings: true" in settings
assert "arrivalPolicy: 'PROTECT_AND_CONTINUE'" in settings
assert "freezeStabilityRounds: 3" in settings
assert "freezeStabilityPauseMs: 1000" in settings
assert "nativeErrorRetryMaxAttempts: 3" in settings
assert "nativeErrorRetryPauseMs: 2000" in settings

# Pure model for the documented integer bounds.
def clamp(value: int, low: int, high: int) -> int:
    return min(high, max(low, value))

assert clamp(-2, 1, 1000) == 1
assert clamp(2000, 1, 1000) == 1000
assert clamp(0, 1, 100) == 1
assert clamp(150, 1, 100) == 100
assert clamp(0, 0, 10000) == 0
assert clamp(11, 1, 10) == 10

for element_id in (
    "keep-count", "batch-size", "delete-retries", "native-error-retries", "native-error-retry-pause", "clear-passes",
    "batch-pause", "max-batches", "auto-start", "auto-start-delay",
    "report-detail", "selection-delay", "first-n-timeout",
    "no-progress-timeout", "attempt-timeout", "remember-settings",
    "arrival-policy", "freeze-stability-rounds", "freeze-stability-pause",
):
    assert f'id="{element_id}"' in popup

print("PASS: settings defaults, limits, automatic modes, concurrent-row policy, freeze stability, and timeout ordering")
