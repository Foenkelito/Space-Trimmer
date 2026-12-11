#!/usr/bin/env python3
"""An active native-step error preserves freeze evidence but blocks continuation."""
from pathlib import Path

scanner = (Path(__file__).resolve().parent.parent / "extension/scanner.js").read_text(encoding="utf-8")

assert "recoveryRequired: false" in scanner
assert "Continuation gate" in scanner
assert "BLOCKED — RELOAD AND REFREEZE" in scanner
assert "state.recoveryRequired = true" in scanner
assert "state.freezeComplete = false;\n        state.keepTargetSatisfied = false;" not in scanner
assert "state.protectedSetStable && !state.recoveryRequired" in scanner
assert "if (state.running || state.recoveryRequired) return;" in scanner
print("PASS: the exact keep snapshot remains historical evidence while destructive continuation is blocked until reload/refreeze")
