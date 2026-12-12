#!/usr/bin/env python3
"""Dependency-free Safari popup visibility and layout regression checks."""
from __future__ import annotations

import re
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
HTML = (ROOT / "extension/popup.html").read_text(encoding="utf-8")
CSS = (ROOT / "extension/popup.css").read_text(encoding="utf-8")
POPUP = (ROOT / "extension/popup.js").read_text(encoding="utf-8")
BOOT = (ROOT / "extension/popup-bootstrap.js").read_text(encoding="utf-8")


class PopupParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.ids: list[str] = []
        self.scripts: list[str] = []
        self.text: list[str] = []
        self.tab_targets: list[str] = []
        self.tab_panels: list[str] = []
        self.elements: dict[str, dict[str, str | None]] = {}
        self.about_links: list[dict[str, str | None]] = []
        self.section_depth = 0
        self.about_section_depth: int | None = None

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        values = dict(attrs)
        if tag == "section":
            self.section_depth += 1
            if values.get("id") == "panel-diagnostics":
                self.about_section_depth = self.section_depth
        if tag == "a" and self.about_section_depth is not None:
            self.about_links.append(values)
        if values.get("id"):
            self.ids.append(str(values["id"]))
            self.elements[str(values["id"])] = values
        if tag == "script" and values.get("src"):
            self.scripts.append(str(values["src"]))
        if values.get("data-tab-target"):
            self.tab_targets.append(str(values["data-tab-target"]))
        if values.get("data-tab-panel"):
            self.tab_panels.append(str(values["data-tab-panel"]))

    def handle_data(self, data: str) -> None:
        text = " ".join(data.split())
        if text:
            self.text.append(text)

    def handle_endtag(self, tag: str) -> None:
        if tag == "section":
            if self.section_depth == self.about_section_depth:
                self.about_section_depth = None
            self.section_depth -= 1


parser = PopupParser()
parser.feed(HTML)

assert len(parser.ids) == len(set(parser.ids)), "popup element IDs must be unique"
assert parser.scripts == ["popup-bootstrap.js", "settings.js", "space_policy.js", "shortcut.js", "popup.js"], parser.scripts
assert parser.tab_targets == ["run", "settings", "diagnostics"], parser.tab_targets
assert sorted(parser.tab_panels) == ["diagnostics", "run", "settings"], parser.tab_panels
assert "Space Trimmer" in parser.text, "static title must exist before JavaScript runs"
assert "About Space Trimmer" in parser.text, "static diagnostics panel must exist"
assert len(parser.about_links) == 3
assert {link["href"] for link in parser.about_links} == {
    "https://foenkelito.github.io/Space-Trimmer/",
    "https://github.com/Foenkelito/Space-Trimmer",
    "https://ko-fi.com/foenkelito",
}
for link in parser.about_links:
    assert set(link) == {"href", "target", "rel"}, "About links must be static and have no handlers or tracking attributes"
    assert link["target"] == "_blank"
    assert set(str(link["rel"]).split()) == {"noopener", "noreferrer"}
assert "Loading Space Trimmer… If this message remains, open About." in parser.text
assert 'data-popup-state="loading"' in HTML
assert 'role="tablist"' in HTML
for name in ("run", "settings", "diagnostics"):
    tab = parser.elements[f"tab-{name}"]
    panel = parser.elements[f"panel-{name}"]
    assert tab["role"] == "tab" and tab["aria-controls"] == f"panel-{name}"
    assert panel["role"] == "tabpanel" and panel["aria-labelledby"] == f"tab-{name}"
    assert tab["tabindex"] == ("0" if name == "run" else "-1")
assert 'class="option-disclosure" data-space-keep-only' in HTML
assert HTML.index('id="open-panel"') < HTML.index('id="space-batch-size"'), "primary launch must precede advanced batch controls"

for token in ("100vw", "100vh", "CanvasText", "Canvas", "GrayText", "color-mix("):
    assert token not in CSS, f"Safari popup compatibility forbids {token}"
for contract in (
    "width: 392px",
    "height: 640px",
    "overflow: hidden",
    ".scroll-region",
    "overflow-y: auto",
    "@media (prefers-color-scheme: dark)",
    'html[data-popup-state="error"] [data-tab-panel="diagnostics"]',
):
    assert contract in CSS, f"missing popup layout contract: {contract}"

assert "globalThis.LCLTPopupBoot" in BOOT
assert "addEventListener('error'" in BOOT
assert "addEventListener('unhandledrejection'" in BOOT
assert "dataset.popupState = 'ready'" in BOOT
assert "dataset.popupState = 'error'" in BOOT
assert "activateTab" in POPUP
assert "assertInterfaceNodes" in POPUP
assert "bootApi?.ready" in POPUP
assert "document.body.textContent" not in POPUP

# Every literal getElementById reference in popup JavaScript must exist in popup.html.
for element_id in re.findall(r"getElementById\('([^']+)'\)", POPUP + BOOT):
    assert element_id in parser.ids, f"JavaScript references missing popup ID: {element_id}"

print("PASS: popup has a bounded Safari-safe shell, static fallback UI, internal scrolling, tabs, and boot diagnostics")
