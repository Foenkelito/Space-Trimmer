#!/usr/bin/env python3
"""The initial newest set must stabilize across configurable observations."""
from __future__ import annotations

from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
settings = (ROOT / "extension/settings.js").read_text(encoding="utf-8")
scanner = (ROOT / "extension/scanner.js").read_text(encoding="utf-8")

assert "freezeStabilityRounds: 3" in settings
assert "freezeStabilityPauseMs: 1000" in settings
assert "function collectStableTopN(adapter, count)" in scanner
assert "stableRounds >= CONFIG.freezeStabilityRounds" in scanner
assert "await sleep(CONFIG.freezeStabilityPauseMs)" in scanner
assert "Stabilizing newest-${count} snapshot" in scanner


def stable_candidate(observations: list[tuple[str, ...]], required: int):
    candidate = None
    stable = 0
    for observation in observations:
        if observation == candidate:
            stable += 1
        else:
            candidate = observation
            stable = 1
        if stable >= required:
            return candidate
    return None

A = ("a", "b", "c")
B = ("x", "a", "b")
assert stable_candidate([A, B, B, B], 3) == B
assert stable_candidate([A, B, A, B], 2) is None

print("PASS: freeze accepts only a consecutively stable newest-set snapshot")
