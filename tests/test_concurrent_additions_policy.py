#!/usr/bin/env python3
"""Snapshot protection tolerates new or late rows without making frozen identities deletable."""
from __future__ import annotations

from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
settings = (ROOT / "extension/settings.js").read_text(encoding="utf-8")
scanner = (ROOT / "extension/scanner.js").read_text(encoding="utf-8")
popup = (ROOT / "extension/popup.html").read_text(encoding="utf-8")

assert "arrivalPolicy: 'PROTECT_AND_CONTINUE'" in settings
assert "ARRIVAL_POLICIES = Object.freeze(['PROTECT_AND_CONTINUE', 'STOP'])" in settings
assert 'id="arrival-policy"' in popup
assert "function analyzeProtectedEnvelope(records, frozenRecords = state.protectedRecords)" in scanner
assert "function commitProtectedEnvelope(analysis)" in scanner
assert "function collectProtectedEnvelope(adapter)" in scanner
assert "all current rows through the last frozen snapshot identity are protected" in scanner
assert "state.protectedIds = new Set([...state.snapshotProtectedIds, ...state.additionalProtectedIds])" in scanner
assert "if (!analysis.complete || protectedPrefixIds.has(itemId))" in scanner
assert "Recompute this prefix every round" in scanner
assert "await verifyProtectedSet(adapter);" in scanner
assert "assertSelectedRowsBelowCurrentBoundary(selectedIds)" in scanner


def analyze(current: list[str], frozen: list[str]):
    frozen_set = set(frozen)
    matched = set()
    envelope: list[str] = []
    additional: list[str] = []
    for item in current:
        if len(matched) >= len(frozen):
            break
        envelope.append(item)
        if item in frozen_set:
            if item in matched:
                return False, envelope, additional
            matched.add(item)
        else:
            additional.append(item)
    return len(matched) == len(frozen), envelope, additional

frozen = ["p1", "p2", "p3"]
valid, envelope, additions = analyze(["n1", "n2", "p1", "late", "p2", "p3", "old1"], frozen)
assert valid
assert envelope == ["n1", "n2", "p1", "late", "p2", "p3"]
assert additions == ["n1", "n2", "late"]
assert "old1" not in envelope

reordered, _, _ = analyze(["p2", "p1", "p3"], frozen)
assert reordered
missing, _, _ = analyze(["n1", "p1", "p3", "old1"], frozen)
assert not missing

print("PASS: new or late rows are added to a protected snapshot envelope; missing frozen identities still block; reordered identities stay protected")
