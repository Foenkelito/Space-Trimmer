#!/usr/bin/env python3
"""Regression model for the unattended v0.3.1 run: additions shift the top set without invalidating the frozen snapshot."""
from __future__ import annotations

from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
scanner = (ROOT / "extension/scanner.js").read_text(encoding="utf-8")

frozen = [f"p{i:02d}" for i in range(1, 51)]
# Eight clearly newer rows, plus three late/materialized rows interleaved before
# the oldest frozen identity. Every frozen identity remains in the same order.
current = (
    [f"new{i}" for i in range(1, 9)]
    + frozen[:26]
    + ["lateA", "lateB"]
    + frozen[26:36]
    + ["lateC"]
    + frozen[36:]
    + [f"old{i:03d}" for i in range(1, 101)]
)

cursor = 0
envelope: list[str] = []
additional: list[str] = []
for item in current:
    if cursor == len(frozen):
        break
    envelope.append(item)
    if item in frozen:
        assert item == frozen[cursor]
        cursor += 1
    else:
        additional.append(item)

assert cursor == 50
assert len(additional) == 11
assert len(envelope) == 61
assert envelope[-1] == "p50"
assert current[len(envelope)] == "old001"
assert current[:50] != frozen
assert all(item not in envelope for item in current[len(envelope):])

assert "state.snapshotTopMatch = analysis.additional.length === 0" in scanner
assert "state.currentAdditionalProtectedCount = analysis.additional.length" in scanner
assert "state.protectedIds = new Set([...state.snapshotProtectedIds, ...state.additionalProtectedIds])" in scanner
assert "assertSelectedRowsBelowCurrentBoundary(selectedIds)" in scanner

print("PASS: overnight additions may change the current top-50 while the frozen 50 remain intact and the deletion boundary safely moves down")
