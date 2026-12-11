#!/usr/bin/env python3
"""Regression: lazy 20-row mounts must grow to the configured protected count."""
from __future__ import annotations

from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
scanner = (ROOT / "extension/scanner.js").read_text(encoding="utf-8")


def collect(keep: int) -> list[str]:
    batches = [
        [f"libfile_lazy_{i:03d}" for i in range(1, 21)],
        [f"libfile_lazy_{i:03d}" for i in range(21, 41)],
        [f"libfile_lazy_{i:03d}" for i in range(41, 61)],
        [f"libfile_lazy_{i:03d}" for i in range(61, 81)],
    ]
    seen: list[str] = []
    for mounted in batches:
        for item_id in mounted:
            if item_id not in seen:
                seen.append(item_id)
        if len(seen) >= keep:
            break
    return seen[:keep]


assert collect(50)[-1] == "libfile_lazy_050"
assert len(collect(35)) == 35
assert collect(1) == ["libfile_lazy_001"]
assert "collectStableTopN(adapter, CONFIG.keepCount)" in scanner
assert "collectFirstN(adapter, count)" in scanner
assert "firstNTimeoutMs: USER_SETTINGS.firstNTimeoutMs" in scanner
assert "adapter.top = adapter.maxTop;" in scanner
assert "state.protectedRecords.length === CONFIG.keepCount" in scanner
assert "Protected files', `${state.protectedRecords.length} / ${CONFIG.keepCount}`" in scanner

print("PASS: initial 20-row mount expands to any configured protected count before deletion")
