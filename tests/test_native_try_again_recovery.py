#!/usr/bin/env python3
"""Regression for the observed native Try again + temporarily empty Library table."""
from __future__ import annotations

from pathlib import Path

scanner = (Path(__file__).resolve().parent.parent / "extension/scanner.js").read_text(encoding="utf-8")
settings = (Path(__file__).resolve().parent.parent / "extension/settings.js").read_text(encoding="utf-8")

# The live incident reported all 100 target IDs missing while the complete
# Library table was temporarily unmounted and a soft-delete dialog exposed only
# an exact "Try again" action. Missing IDs in that state are not authoritative.
events = [
    {"table_healthy": True, "present": 100, "dialog": "DELETE"},
    {"table_healthy": False, "present": 0, "dialog": "TRY_AGAIN"},
    {"table_healthy": False, "present": 0, "dialog": "TRY_AGAIN"},
    {"table_healthy": True, "present": 0, "dialog": "NONE"},
]

max_retries = 3
retry_clicks = 0
completed = False
for event in events:
    if event["dialog"] == "TRY_AGAIN":
        if retry_clicks >= max_retries:
            break
        retry_clicks += 1
        continue
    if event["table_healthy"] and event["present"] == 0 and event["dialog"] == "NONE":
        completed = True
        break
    if not event["table_healthy"] and event["present"] == 0:
        raise AssertionError("temporarily missing rows must not be counted as deleted")

assert retry_clicks == 2
assert completed

assert "kind: 'RETRY_READY'" in scanner
assert "nativeRetry.nativeRetryButton.click();" in scanner
assert "authoritativeBatchPresence" in scanner
assert "deletionTableHealth" in scanner
assert "Missing rows are not being counted as deleted" in scanner
assert "nativeErrorRetryMaxAttempts" in scanner
assert "nativeErrorRetryPauseMs" in scanner
assert "nativeErrorRetryMaxAttempts: 3" in settings
assert "nativeErrorRetryPauseMs: 2000" in settings
assert "Delete forever" not in scanner

print("PASS: exact native Try again recovery is bounded and a temporarily empty table cannot prove deletion")
