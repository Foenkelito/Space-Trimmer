#!/usr/bin/env python3
"""Static capability and request-boundary audit for the Safari trimmer v0.6.4."""
from __future__ import annotations

import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent
EXT = ROOT / "extension"
errors: list[str] = []

try:
    manifest = json.loads((EXT / "manifest.json").read_text(encoding="utf-8"))
except Exception as exc:
    print(f"FAIL: manifest.json could not be parsed: {exc}")
    raise SystemExit(1)

if manifest.get("manifest_version") != 3:
    errors.append("manifest_version must be 3")
if manifest.get("version") != "0.6.4":
    errors.append("manifest version must be 0.6.4")
if set(manifest.get("permissions", [])) != {"activeTab", "scripting", "storage"}:
    errors.append("permissions must be exactly activeTab + scripting + storage")
for key in (
    "host_permissions", "optional_host_permissions", "content_scripts", "background",
    "externally_connectable", "web_accessible_resources",
):
    if key in manifest:
        errors.append(f"forbidden manifest key: {key}")

forbidden = {
    r"\b(?:globalThis|window|self)\s*\.\s*fetch\b|\bfetch\s*(?:\(|\?\.|\.\s*bind)": "fetch",
    r"\bXMLHttpRequest\b": "XMLHttpRequest",
    r"\bWebSocket\b": "WebSocket",
    r"\bsendBeacon\b": "sendBeacon",
    r"\bdocument\.cookie\b": "document.cookie",
    r"\b(?:browser|chrome)\.cookies\b": "cookies API",
    r"\b(?:browser|chrome)\.webRequest\b": "webRequest API",
    r"\bnativeMessaging\b": "nativeMessaging",
    r"\bsendNativeMessage\b": "sendNativeMessage",
    r"\beval\s*\(": "eval",
    r"\bnew\s+Function\b": "new Function",
    r"\bsessionStorage\b": "sessionStorage",
    r"\bindexedDB\b": "IndexedDB",
    r"\blocalStorage\b": "localStorage",
    r"\bnavigator\.credentials\b": "credential manager",
    r"\bwindow\.open\s*\(": "window.open",
    r"\blocation\.(?:assign|replace)\s*\(": "location navigation",
}
allowed_urls = {
    "https://chatgpt.com/library?tab=all", "https://chatgpt.com/library?tab=all&category=documents",
    "https://chatgpt.com/space?tab=all", "https://chatgpt.com/space?tab=all&category=documents",
}
url_re = re.compile(r"https?://[^\s'\"<>`]+")

for path in sorted(EXT.rglob("*")):
    if not path.is_file() or path.suffix.lower() not in {".js", ".html", ".css", ".json"}:
        continue
    text = path.read_text(encoding="utf-8")
    rel = path.relative_to(ROOT)
    if path.suffix.lower() in {".js", ".html"}:
        for pattern, name in forbidden.items():
            if path.name == "space_api.js" and name == "fetch":
                continue  # Its sole transport is checked against the exact contract below.
            if re.search(pattern, text):
                errors.append(f"{rel}: forbidden {name}")
    url_text = text
    if path.name == "space_api.js":
        # This JWT-claim namespace is a property key, never a request destination.
        url_text = url_text.replace("claims?.['https://api.openai.com/auth']", "claims?.['native-auth-claims']")
    if path.name == "space_sweep.js":
        url_text = url_text.replace("url.origin === 'https://chatgpt.com'", "url.origin === 'expected-origin'")
    for found in url_re.findall(url_text):
        normalized = found.replace("&amp;", "&").rstrip(".,);]}\"")
        if normalized not in allowed_urls and not (path.name == "space_api.js" and normalized == "https://chatgpt.com"):
            errors.append(f"{rel}: unexpected URL {found}")
    if path.suffix.lower() == ".html":
        for match in re.finditer(r"<(?:script|img|iframe|link)\b[^>]*(?:src|href)=[\"']([^\"']+)", text, re.I):
            if match.group(1).startswith(("http://", "https://", "//")):
                errors.append(f"{rel}: remote resource {match.group(1)}")

settings = (EXT / "settings.js").read_text(encoding="utf-8")
popup = (EXT / "popup.js").read_text(encoding="utf-8")
popup_html = (EXT / "popup.html").read_text(encoding="utf-8")
popup_css = (EXT / "popup.css").read_text(encoding="utf-8")
popup_boot = (EXT / "popup-bootstrap.js").read_text(encoding="utf-8")
scanner = (EXT / "scanner.js").read_text(encoding="utf-8")
space = (EXT / "space.js").read_text(encoding="utf-8")
space_api = (EXT / "space_api.js").read_text(encoding="utf-8")
space_sweep = (EXT / "space_sweep.js").read_text(encoding="utf-8")

for contract in (
    "url.origin === 'https://chatgpt.com'", "url.pathname === '/space'",
    "resumeAuthority:false", "policy.validateTargetRefresh(", "policy.validateBatch(",
    "client.refreshIds(", "client.inventory(", "client.trashBatch(",
    "completionVerified:phase==='COMPLETED'", "phase!=='PREVIEW'", "event.isTrusted",
    "attachShadow({mode:'closed'})", "navigator.locks.request(", "ifAvailable:true",
):
    if contract not in space_sweep:
        errors.append(f"missing automatic Space scope/protection/authorization contract: {contract}")

expected_api_paths = {
    "SESSION_PATH": "/api/auth/session",
    "LIST_PATH": "/backend-api/files/library",
    "TRASH_PATH": "/backend-api/files/library/files/delete-batch",
}
actual_api_paths = re.findall(r"const\s+(SESSION_PATH|LIST_PATH|TRASH_PATH)\s*=\s*['\"]([^'\"]+)['\"]", space_api)
if len(actual_api_paths) != len(expected_api_paths) or dict(actual_api_paths) != expected_api_paths:
    errors.append("Space API paths must be exactly session GET, inventory POST, and native soft-trash POST")
if "const ALLOWED = new Map([[SESSION_PATH, 'GET'], [LIST_PATH, 'POST'], [TRASH_PATH, 'POST']]);" not in space_api:
    errors.append("Space API method/path allowlist changed")
for contract in (
    "const ORIGIN = 'https://chatgpt.com'", "ALLOWED.get(path) !== method", "const url = ORIGIN + path",
    "url.origin !== ORIGIN", "url.username || url.password || url.port",
    "credentials:'include'", "redirect:'error'", "cache:'no-store'",
    "response.redirected", "response.url !== url", "let auth = null, expectedIdentity = null",
    "expectedIdentity !== identity", "token:session.accessToken", "auth = null; expectedIdentity = null; disposed = true",
    "'Authorization':`Bearer ${token}`", "Never propagate a browser/network error that might contain request headers",
    "'ChatGPT-Account-Id':accountHeader",
    "Never resend it automatically", "index += 25", "NATIVE_SOFT_DELETE_PER_ID_RECEIPTS", "permanentDeletion:false",
):
    if contract not in space_api:
        errors.append(f"missing Space API origin/authentication/soft-trash contract: {contract}")
if len(re.findall(r"\bfetchImpl\s*\(", space_api)) != 1:
    errors.append("Space API must have exactly one guarded fetchImpl call")
if re.search(r"\bfetch\s*\(", space_api):
    errors.append("Space API must use only its guarded transport, not a direct fetch call")
for pattern in (
    r"\bconsole\s*\.", r"\b(?:browser|chrome)\s*\.", r"\bstorage\s*\.",
    r"\bdocument\s*\.", r"\b(?:postMessage|sendMessage)\s*\(",
):
    if re.search(pattern, space_api):
        errors.append(f"Space API must not persist, log, relay, or inspect page credentials: {pattern}")
client_exports = re.search(r"function dispose\([\s\S]*?return Object\.freeze\(\{([^{}]+)\}\)", space_api)
client_export_names = set(re.findall(r"\b\w+\b", client_exports.group(1))) if client_exports else set()
if not {"inventory", "trashBatch", "dispose"}.issubset(client_export_names) or \
        client_export_names - {"inventory", "refreshIds", "trashBatch", "dispose"}:
    errors.append("Space API client may export only inventory, targeted refresh, soft-trash, and disposal methods")
if re.findall(r"\bglobalThis\.([A-Za-z_$][A-Za-z0-9_$]*)\s*=(?!=)", space_api) != ["LCLTSpaceAPI"]:
    errors.append("Space API may publish only its bounded client factory; private state must not escape globally")

for pattern in (
    r"\blocalStorage\b", r"\bnavigator\.credentials\b", r"\bAuthorization\b",
    r"\baccess_token\b", r"\brefresh_token\b", r"\bsetNativeAdapter\b",
):
    if re.search(pattern, space):
        errors.append(f"extension/space.js: forbidden credential access or replaceable deletion adapter: {pattern}")
for contract in (
    "version: '0.5.0'", "scope !== 'documents'", "preview.scope !== 'documents'",
    "preview.batch.length > 5", "Math.max(7, Math.ceil(requestedDays))",
    "scopeForUrl(location.href)", "function verifyRecord(", "function inspectTrashConfirmation(",
    "function assertBatchSelection(", "function verifyBatchInTrash(",
    "recoveryRequired", "ui.confirm.checked", "Reports grant no resume authority.",
):
    if contract not in space:
        errors.append(f"missing Space age/deletion boundary contract: {contract}")
space_clicks = re.findall(r"\b([A-Za-z_$][A-Za-z0-9_$]*(?:(?:\[[^\]\n]+\])|(?:\.[A-Za-z_$][A-Za-z0-9_$]*))*)\.click\s*\(", space)
expected_space_clicks = ["record.checkbox", "buttons[0]", "toolbar.deleteButton", "confirmation.deleteButton", "anchor", "ui.preview"]
if space_clicks != expected_space_clicks:
    errors.append(f"Space click receivers must be exactly {expected_space_clicks}; found {space_clicks}")


if manifest.get("action", {}).get("default_popup") != "popup.html":
    errors.append("action.default_popup must be popup.html")

popup_scripts = re.findall(r'<script\s+src=["\']([^"\']+)["\']', popup_html, re.I)
if popup_scripts != ["popup-bootstrap.js", "settings.js", "space_policy.js", "popup.js"]:
    errors.append(f"popup script order is invalid: {popup_scripts}")
for token in ("100vw", "100vh", "CanvasText", "Canvas", "GrayText", "color-mix("):
    if token in popup_css:
        errors.append(f"popup CSS contains Safari-incompatible token: {token}")
for contract in (
    "width: 392px", "height: 640px", "overflow: hidden", ".scroll-region",
    "overflow-y: auto", "@media (prefers-color-scheme: dark)",
    'html[data-popup-state="error"] [data-tab-panel="diagnostics"]',
):
    if contract not in popup_css:
        errors.append(f"missing bounded popup CSS contract: {contract}")
for contract in (
    'data-popup-state="loading"', 'id="boot-status"', 'data-tab-target="run"',
    'data-tab-target="settings"', 'data-tab-target="diagnostics"',
    'data-tab-panel="diagnostics"', 'id="runtime-diagnostic"',
):
    if contract not in popup_html:
        errors.append(f"missing static popup contract: {contract}")
for contract in (
    "globalThis.LCLTPopupBoot", "addEventListener('error'",
    "addEventListener('unhandledrejection'", "dataset.popupState = 'ready'",
    "dataset.popupState = 'error'",
):
    if contract not in popup_boot:
        errors.append(f"missing popup bootstrap contract: {contract}")
for contract in ("activateTab", "assertInterfaceNodes", "bootApi?.ready"):
    if contract not in popup:
        errors.append(f"missing popup runtime contract: {contract}")

for contract in (
    "settingsApi.spaceScopeForUrl(tab.url)", "spaceLaunchOptions(launchAction, value)",
    "launchAction !== 'OPEN_ONLY'", "args: [{ ageDays: 7, batchLimit: 5 }]",
    "files: ['space.js']", "globalThis.LocalChatGPTSpaceTrimmer.start(previewOptions)",
    "openAndStartButton.disabled = spaceMode ||",
    "files: ['space_policy.js', 'space_api.js', 'space_sweep.js']",
    "globalThis.LocalChatGPTSpaceSweep.start(cleanupOptions)", "settingsApi.SPACE_SWEEP_STORAGE_KEY",
    "options.retentionMode === 'KEEP_NEWEST' && scope !== 'all'",
    "options.retentionMode === 'AGE_DAYS' && scope !== 'documents'",
):
    if contract not in popup:
        errors.append(f"missing Space preview launch contract: {contract}")

for contract in (
    "keepCount: Object.freeze({ min: 1, max: 1000 })",
    "batchSize: Object.freeze({ min: 1, max: 100 })",
    "deleteMaxAttempts: Object.freeze({ min: 1, max: 10 })",
    "nativeErrorRetryMaxAttempts: Object.freeze({ min: 0, max: 10 })",
    "nativeErrorRetryPauseMs: Object.freeze({ min: 500, max: 30000 })",
    "clearMaxPasses: Object.freeze({ min: 1, max: 10 })",
    "maxBatchesPerRun: Object.freeze({ min: 0, max: 10000 })",
    "autoStartMode: 'MANUAL'",
    "reportDetail: 'REDACTED'",
    "LAUNCH_MAX_AGE_MS = 2 * 60 * 1000",
    "destructiveArmed && phraseMatches",
    "ARRIVAL_POLICIES = Object.freeze(['PROTECT_AND_CONTINUE', 'STOP'])",
    "arrivalPolicy: 'PROTECT_AND_CONTINUE'",
    "freezeStabilityRounds: 3",
):
    if contract not in settings:
        errors.append(f"missing settings contract: {contract}")

for contract in (
    "api.storage.local.get(key",
    "api.storage.local.set(object",
    "api.storage.local.remove(key",
    "installLaunchCarrier",
    "files: ['settings.js', 'scanner.js']",
    "confirmationPhrase.value.trim() !== settingsApi.confirmationPhrase(settings, libraryScope)",
    "!armDestructive.checked",
    "settingsApi.libraryScopeForUrl(rawUrl)",
    "settingsApi.SPACE_DOCUMENTS_URL",
):
    if contract not in popup:
        errors.append(f"missing popup contract: {contract}")

for contract in (
    'data-page-table-selectable-row="true"',
    "nativeIdPrefix: 'libfile_'",
    "keepCount: USER_SETTINGS.keepCount",
    "batchSize: USER_SETTINGS.batchSize",
    "deleteMaxAttempts: USER_SETTINGS.deleteMaxAttempts",
    "nativeErrorRetryMaxAttempts: USER_SETTINGS.nativeErrorRetryMaxAttempts",
    "nativeErrorRetryPauseMs: USER_SETTINGS.nativeErrorRetryPauseMs",
    "clearMaxPasses: USER_SETTINGS.clearMaxPasses",
    "maxBatchesPerRun: USER_SETTINGS.maxBatchesPerRun",
    "firstNTimeoutMs: USER_SETTINGS.firstNTimeoutMs",
    "deleteNoProgressMs: USER_SETTINGS.deleteNoProgressMs",
    "deleteAttemptTimeoutMs: USER_SETTINGS.deleteAttemptTimeoutMs",
    "artifact-checkbox-bridge-",
    "page-table-toolbar-shell",
    "findUniqueToolbarDeleteControl",
    "findUniqueConfirmationDeleteControl",
    "confirmationInspection",
    "clickBoundedNativeRetry",
    "authoritativeBatchPresence",
    "deletionTableHealth",
    "deepQueryAll",
    "controlAssociationMode",
    "waitForNativeDeleteResponse",
    "nativeInitialResponseTimeoutMs",
    "delayedDialogRecovery",
    "recoveryRequired",
    "verifyProtectedSet",
    "assertProtectedNotSelected",
    "state.protectedRecords.length === CONFIG.keepCount",
    "CONFIG.maxBatchesPerRun > 0 && state.runBatchCount >= CONFIG.maxBatchesPerRun",
    "state.phase = 'COMPLETE_BATCH_LIMIT'",
    "permanentDeletionCodePresent: false",
    "directOpenAIRequestCodePresent: false",
    "function redactedReportValue(value, key = '')",
    "carrier.remove();",
    "applyLaunchContext(launchContext)",
    "configurable-delete-report/v0.4.4",
    "collectStableTopN",
    "collectProtectedEnvelope",
    "analyzeProtectedEnvelope",
    "protectedBoundaryRule",
    "arrivalPolicy: USER_SETTINGS.arrivalPolicy",
):
    if contract not in scanner:
        errors.append(f"missing scanner contract: {contract}")

if "lbifile_" in scanner:
    errors.append("incorrect identity prefix lbifile_ is forbidden")
if "mode === 'REPEAT' && !state.firstBatchVerified" in scanner:
    errors.append("repeated mode must not require a pilot batch")
if ".storage.sync" in settings + popup + scanner:
    errors.append("settings must remain in local extension storage")
if "Delete forever" in scanner:
    errors.append("Delete forever automation/text is forbidden in executable scanner")
if re.search(r"file-row-actions-[^\n]*\.click", scanner):
    errors.append("row-action-menu click authority is forbidden")

for contract in (
    'main [data-testid="page-table-background"]',
    "normalizeSpace(children[0].textContent) !== 'Failed to load files.'",
    "assertLibraryLoadRecoveryAllowed();",
    "fresh[0].element !== clearControls[0].element",
    "libraryLoadRetryMaxAttempts: 3",
    "prepareBatchWithListingRecovery",
):
    if contract not in scanner:
        errors.append(f"missing narrow native listing recovery contract: {contract}")

for contract in (
    "assertPreparedSelectionSafe(ids)",
    "preparedSelectionMaxPasses: 3",
    "preparedSelectionStableMs: 500",
    "if (!state.currentBatchDeleteInvoked && presence.absent.length)",
    "state.preparedSelectionReconciliations",
):
    if contract not in scanner:
        errors.append(f"missing exact prepared-selection contract: {contract}")

scanner_clicks = re.findall(r"\b([A-Za-z_$][A-Za-z0-9_$.]*)\.click\s*\(", scanner)
expected_scanner_clicks = ["bridge", "listingRetryButton", "listingClearButton", "nativeRetry.nativeRetryButton", "toolbarDeleteButton", "confirmation.confirmationDeleteButton", "candidate.button", "chooser.cancelButton", "moveMenuButton", "folderButton", "chooser.submitButton", "ui.download"]
if scanner_clicks != expected_scanner_clicks:
    errors.append(f"scanner click receivers must be exactly {expected_scanner_clicks}; found {scanner_clicks}")

# Popup clicks are limited to local import/export controls, not ChatGPT page controls.
popup_clicks = re.findall(r"\b([A-Za-z_$][A-Za-z0-9_$.]*)\.click\s*\(", popup)
if popup_clicks != ["link", "importFile"]:
    errors.append(f"unexpected popup click receivers: {popup_clicks}")

if errors:
    print("FAIL: static audit rejected the bundle")
    for error in errors:
        print(f" - {error}")
    raise SystemExit(1)

print("PASS: manifest authority is limited to activeTab + scripting + local settings storage")
print("PASS: no persistent host access, content script, background worker, or remote executable resource")
print("PASS: Space API transport is limited to exact same-origin session, inventory, and native soft-trash paths")
print("PASS: authentication remains private and ephemeral; the API has no logging, credential storage, or message relay")
print("PASS: settings and auto-start authorization are bounded; destructive arming is one-launch-only")
print("PASS: Safari popup uses bounded geometry, explicit colors, internal scrolling, static fallback, and boot diagnostics")
print("PASS: page click authority is exact row selection + native toolbar Delete + exact dialog Delete + bounded exact Try again + verified residual-dialog Cancel + exact failed-ID Move chooser")
print("PASS: legacy reports default to redacted local JSON; permanent deletion remains outside the extension")
