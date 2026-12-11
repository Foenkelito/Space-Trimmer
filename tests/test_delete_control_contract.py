#!/usr/bin/env python3
"""Static contract for narrow native bulk Delete and confirmation controls."""
from __future__ import annotations

import re
from pathlib import Path

scanner = (Path(__file__).resolve().parent.parent / "extension/scanner.js").read_text(encoding="utf-8")

assert "toolbarTestId: 'page-table-toolbar-shell'" in scanner
assert "accessibleName(element).toLowerCase() === 'delete'" in scanner
assert 'dialog, [role="dialog"], [role="alertdialog"]' in scanner
assert r"/^delete(?:\s+\d+)?(?:\s+(?:files?|documents?|items?))?$/" in scanner
assert "Expected exactly one visible native toolbar Delete control" in scanner
assert "Expected exactly one associated Delete confirmation control" in scanner
assert "DIRECT_DELETE_PROGRESS_WITHOUT_DIALOG" in scanner
assert "RETRY_READY" in scanner
assert r"/^try again$/" in scanner
assert "clickBoundedNativeRetry" in scanner
assert "authoritativeBatchPresence" in scanner
assert "Missing rows are not being counted as deleted" in scanner
assert "PENDING_DIALOG_CONFIRMED" in scanner
assert "dialog-spatial-region" in scanner
assert "shared-modal-container" in scanner
assert "deepQueryAll" in scanner
assert "nativeInitialResponseTimeoutMs" in scanner
assert "deleteDialogTimeoutMs" not in scanner
assert "BOUNDED_ATTEMPTS_EXHAUSTED" in scanner
assert "finalizeSettledBatch" in scanner
assert "COMPLETE_WITH_EXCEPTIONS" in scanner
assert re.findall(r"\b([A-Za-z_$][A-Za-z0-9_$.]*)\.click\s*\(", scanner) == [
    "bridge",
    "listingRetryButton",
    "listingClearButton",
    "nativeRetry.nativeRetryButton",
    "toolbarDeleteButton",
    "confirmation.confirmationDeleteButton",
    "candidate.button",
    "chooser.cancelButton",
    "moveMenuButton",
    "folderButton",
    "chooser.submitButton",
    "ui.download",
]
assert "moreButton.dispatchEvent(new KeyboardEvent('keydown'" in scanner
assert "key: 'ArrowDown'" in scanner
assert "includes(moreButton.id)" in scanner
assert "ui.download.click()" in scanner  # local report anchor, not a ChatGPT control

print("PASS: native confirmation and bounded Try again recovery preserve exact dialog and table-health authority")
