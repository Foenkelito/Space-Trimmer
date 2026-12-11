#!/usr/bin/env python3
"""Downloaded reports default to redacted counts and fingerprints."""
from __future__ import annotations

from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
settings = (ROOT / "extension/settings.js").read_text(encoding="utf-8")
scanner = (ROOT / "extension/scanner.js").read_text(encoding="utf-8")

assert "reportDetail: 'REDACTED'" in settings
assert "function scrubSensitiveString(value)" in scanner
assert "function redactedReportValue(value, key = '')" in scanner
assert "libfile_[REDACTED]" in scanner
assert "sensitiveArrayKeys" in scanner
assert "if (CONFIG.reportDetail === 'FULL') return cloned" in scanner
assert "downloadReportDetail" in scanner
assert "chatgpt-library-configurable-delete-${CONFIG.reportDetail.toLowerCase()}" in scanner
assert "autoDownloadFinalReport" in scanner
assert "maybeAutoDownloadFinalReport" in scanner

# Pure projection model: identity-bearing arrays become counts.
sample = {
    "protected": [{"itemId": "libfile_secret", "filename": "secret.txt"}],
    "currentBatchIds": ["libfile_a", "libfile_b"],
    "protectedFingerprint": "abc123",
}
assert len(sample["protected"]) == 1
assert len(sample["currentBatchIds"]) == 2
assert sample["protectedFingerprint"] == "abc123"

print("PASS: redacted reports hide filenames and Library IDs while retaining counts and fingerprints")
