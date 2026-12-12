#!/usr/bin/env python3
"""One-time automatic launch remains explicit, carrier-bound, and non-resumable."""
from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
settings = (ROOT / "extension/settings.js").read_text(encoding="utf-8")
popup = (ROOT / "extension/popup.js").read_text(encoding="utf-8")
scanner = (ROOT / "extension/scanner.js").read_text(encoding="utf-8")
html = (ROOT / "extension/popup.html").read_text(encoding="utf-8")
manifest = json.loads((ROOT / "extension/manifest.json").read_text(encoding="utf-8"))
shortcut = (ROOT / "extension/shortcut.js").read_text(encoding="utf-8")

assert 'id="open-and-start"' in html
assert "Open and start automatic deletion" in popup
assert "installLaunchCarrier" in popup
assert "carrier.type = 'application/json'" in popup
assert "confirmationPhrase.value.trim() !== settingsApi.confirmationPhrase(settings, libraryScope)" in popup
assert "settingsApi.declarationsComplete(declarationSnapshot)" in popup
assert "armDestructive.checked" in popup
assert "destructiveArmed:" in popup
assert "nonce: randomNonce()" in popup
assert "carrier.remove();" in scanner
assert "settingsApi.normalizeLaunchPayload(rawLaunchPayload)" in scanner
assert "applyLaunchContext(launchContext)" in scanner
assert "window.setTimeout(() =>" in scanner and "CONFIG.autoStartDelayMs" in scanner
assert "runFreeze(CONFIG.autoStartMode)" in scanner
assert "AUTO_START_MODES = Object.freeze(['MANUAL', 'FREEZE', 'ONE', 'REPEAT'])" in settings
assert manifest.get("background") == {"service_worker": "shortcut.js"}
assert "'scanner.js'" not in shortcut and "installLaunchCarrier" not in shortcut

# Declarations and phrase are not part of persistent defaults.
default_block = settings.split("const DEFAULTS = Object.freeze({", 1)[1].split("});", 1)[0]
assert "declarations" not in default_block
assert "confirmationPhrase" not in default_block

print("PASS: automatic start uses an expiring one-time DOM carrier and cannot resume in background")
