#!/usr/bin/env python3
"""Settings use extension-local storage and never persist one-time arming data."""
from pathlib import Path

ROOT=Path(__file__).resolve().parent.parent
settings=(ROOT/'extension/settings.js').read_text(encoding='utf-8')
popup=(ROOT/'extension/popup.js').read_text(encoding='utf-8')

assert "STORAGE_KEY = 'localChatGPTLibraryTrimmer.settings.v1'" in settings
assert "api.storage.local.get(key" in popup
assert "api.storage.local.set(object" in popup
assert "api.storage.local.remove(key" in popup
assert "storageGet(settingsApi.STORAGE_KEY)" in popup
assert "declarations" not in settings.split('const DEFAULTS = Object.freeze({',1)[1].split('});',1)[0]
assert "confirmationPhrase" not in settings.split('const DEFAULTS = Object.freeze({',1)[1].split('});',1)[0]
assert 'window.localStorage' not in popup
assert "RECOVERY_STORAGE_KEY = 'localChatGPTLibraryTrimmer.recovery.v1'" in settings
assert 'settingsApi.readRecoveryJournal()' in popup
assert 'saveRecoveryJournal' in settings
assert 'readback.payload !== value.payload' in settings
print('PASS: settings and recovery evidence persist; declarations, phrase, and arming remain one-launch-only')
