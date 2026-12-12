#!/usr/bin/env python3
"""Standard-library source invariants for the v0.6.5 trimmer and preserved Library engine."""
from __future__ import annotations

import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
manifest = json.loads((ROOT / "extension/manifest.json").read_text(encoding="utf-8"))
settings = (ROOT / "extension/settings.js").read_text(encoding="utf-8")
scanner = (ROOT / "extension/scanner.js").read_text(encoding="utf-8")
popup = (ROOT / "extension/popup.js").read_text(encoding="utf-8")
shortcut = (ROOT / "extension/shortcut.js").read_text(encoding="utf-8")


def require(condition: bool, message: str) -> None:
    if not condition:
        raise AssertionError(message)


require(manifest.get("manifest_version") == 3, "manifest_version must be 3")
require(manifest.get("version") == "0.6.5", "manifest version must be 0.6.5")
require(
    sorted(manifest.get("permissions", [])) == ["activeTab", "scripting", "storage"],
    "permissions must be exactly activeTab, scripting, and storage",
)
for key in ("host_permissions", "optional_host_permissions", "content_scripts", "externally_connectable"):
    require(key not in manifest, f"{key} must be absent")
require(manifest.get("background") == {"service_worker": "shortcut.js"}, "only the local shortcut worker is permitted")
require(manifest.get("commands") == {"open-space-cleanup": {
    "suggested_key": {"mac": "Command+Shift+Y"},
    "description": "Open Space Trimmer cleanup panel",
}}, "only the Mac-only cleanup-panel shortcut is permitted")
require(manifest.get("action", {}).get("default_popup") == "popup.html", "the existing settings popup must remain available")

required_settings = (
    "CONFIG_CARRIER_ID",
    "keepCount: 50",
    "batchSize: 100",
    "deleteMaxAttempts: 3",
    "nativeErrorRetryMaxAttempts: 3",
    "nativeErrorRetryPauseMs: 2000",
    "clearMaxPasses: 3",
    "maxBatchesPerRun: 0",
    "autoStartMode: 'MANUAL'",
    "reportDetail: 'REDACTED'",
    "normalizeLaunchPayload",
    "confirmationPhrase(settings, scope = 'documents')",
)
for contract in required_settings:
    require(contract in settings, f"missing settings contract: {contract}")

required_scanner_patterns = (
    (r"keepCount:\s*USER_SETTINGS\.keepCount", "configurable keep count"),
    (r"batchSize:\s*USER_SETTINGS\.batchSize", "configurable batch size"),
    (r"deleteMaxAttempts:\s*USER_SETTINGS\.deleteMaxAttempts", "configurable retries"),
    (r"nativeErrorRetryMaxAttempts:\s*USER_SETTINGS\.nativeErrorRetryMaxAttempts", "configurable native error retries"),
    (r"nativeErrorRetryPauseMs:\s*USER_SETTINGS\.nativeErrorRetryPauseMs", "configurable native retry pause"),
    (r"clearMaxPasses:\s*USER_SETTINGS\.clearMaxPasses", "configurable clear passes"),
    (r"maxBatchesPerRun:\s*USER_SETTINGS\.maxBatchesPerRun", "per-run batch cap"),
    (r"firstNTimeoutMs:\s*USER_SETTINGS\.firstNTimeoutMs", "configurable load timeout"),
    (r"deleteNoProgressMs:\s*USER_SETTINGS\.deleteNoProgressMs", "configurable no-progress timeout"),
    (r"deleteAttemptTimeoutMs:\s*USER_SETTINGS\.deleteAttemptTimeoutMs", "configurable attempt timeout"),
    (r"nativeIdPrefix:\s*'libfile_'", "libfile prefix"),
    (r"protectionAuthority:\s*'data-page-table-selection-id'", "identity protection authority"),
    (r"artifact-checkbox-bridge-", "selection bridge"),
    (r"page-table-toolbar-shell", "native toolbar shell"),
    (r"deletionCodePresent:\s*true", "destructive report declaration"),
    (r"nativeUiDeletionPresent:\s*true", "native UI deletion declaration"),
    (r"directOpenAIRequestCodePresent:\s*false", "no direct request declaration"),
    (r"state\.protectedRecords\.length\s*===\s*CONFIG\.keepCount", "exact protected count gate"),
    (r"stableBottomReached", "lazy-bottom evidence"),
    (r"batchPresence", "residual partition"),
    (r"verifyProtectedSet", "protected recheck"),
    (r"assertProtectedNotSelected", "protected nonselection check"),
    (r"if\s*\(mode\s*===\s*'ONE'\)", "one-batch boundary"),
    (r"COMPLETE_BATCH_LIMIT", "run batch limit"),
    (r"applyLaunchContext", "one-time automatic launch"),
    (r"configurable-delete-report/v0\.4\.4", "report schema"),
    (r"reportForDownload", "report privacy projection"),
)
for pattern, description in required_scanner_patterns:
    require(re.search(pattern, scanner) is not None, f"missing {description}")

require("mode === 'REPEAT' && !state.firstBatchVerified" not in scanner, "repeated mode must not require a pilot batch")
require("lbifile_" not in scanner, "incorrect lbifile_ spelling must be absent")

scanner_clicks = re.findall(r"\b([A-Za-z_$][A-Za-z0-9_$.]*)\.click\s*\(", scanner)
require(
    scanner_clicks == ["bridge", "listingRetryButton", "listingClearButton", "nativeRetry.nativeRetryButton", "toolbarDeleteButton", "confirmation.confirmationDeleteButton", "candidate.button", "chooser.cancelButton", "moveMenuButton", "folderButton", "chooser.submitButton", "ui.download"],
    f"unexpected scanner click receivers: {scanner_clicks}",
)
popup_clicks = re.findall(r"\b([A-Za-z_$][A-Za-z0-9_$.]*)\.click\s*\(", popup)
require(popup_clicks == ["link", "importFile"], f"unexpected popup click receivers: {popup_clicks}")

for source_name, source in (("scanner", scanner), ("popup", popup), ("settings", settings), ("shortcut", shortcut)):
    for pattern, description in (
        (r"\bfetch\s*\(", "fetch"),
        (r"\bXMLHttpRequest\b", "XMLHttpRequest"),
        (r"\bWebSocket\b", "WebSocket"),
        (r"\bsendBeacon\b", "sendBeacon"),
        (r"document\.cookie", "document.cookie"),
        (r"(?:browser|chrome)\.cookies", "cookies API"),
        (r"(?:browser|chrome)\.webRequest", "webRequest API"),
        (r"\blocalStorage\b", "localStorage"),
        (r"\bsessionStorage\b", "sessionStorage"),
        (r"\bindexedDB\b", "IndexedDB"),
        (r"\beval\s*\(", "eval"),
        (r"\bnew\s+Function\b", "new Function"),
    ):
        require(re.search(pattern, source) is None, f"{source_name}: forbidden {description}")

for pattern, description in (
    (r"url\.hostname\s*===\s*'chatgpt\.com'", "host check"),
    (r"url\.pathname\s*===\s*'/library'", "path check"),
    (r"url\.searchParams\.get\('tab'\)\s*===\s*'all'", "tab check"),
):
    require(re.search(pattern, settings) is not None, f"missing shared {description}")
require("settingsApi.libraryScopeForUrl(rawUrl)" in popup, "popup must use shared route gate")
require("settingsApi.libraryScopeForUrl(location.href)" in scanner, "scanner must use shared route gate")

print("PASS: v0.6.5 manifest and preserved Library settings, network exclusions, and exact click boundaries")
