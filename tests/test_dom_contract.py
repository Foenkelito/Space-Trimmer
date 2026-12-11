#!/usr/bin/env python3
"""Standard-library DOM-fixture contract test for v0.4.4."""
from __future__ import annotations

from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FIXTURE = ROOT / "tests" / "chatgpt_library_dom_fixture.html"
SCANNER = ROOT / "extension" / "scanner.js"
SETTINGS = ROOT / "extension" / "settings.js"
VOID_TAGS = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"}


class ContractParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.stack: list[tuple[str, dict[str, str]]] = []
        self.scroll_root_count = 0
        self.selectable_row_count = 0
        self.false_selected_count = 0
        self.row_ids: set[str] = set()
        self.action_ids: set[str] = set()
        self.selection_bridge_ids: set[str] = set()

    def inspect(self, tag: str, attr: dict[str, str]) -> None:
        if "data-scroll-root" in attr:
            self.scroll_root_count += 1
        if attr.get("data-page-table-selectable-row") == "true" and "data-page-table-selection-id" in attr:
            self.selectable_row_count += 1
            self.row_ids.add(attr["data-page-table-selection-id"])
            if attr.get("aria-selected") == "false":
                self.false_selected_count += 1
        test_id = attr.get("data-testid", "")
        if test_id.startswith("file-row-actions-"):
            self.action_ids.add(test_id)
        if test_id.startswith("artifact-checkbox-bridge-"):
            self.selection_bridge_ids.add(test_id)

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        attr = {key: value or "" for key, value in attrs}
        self.inspect(tag, attr)
        if tag not in VOID_TAGS:
            self.stack.append((tag, attr))

    def handle_startendtag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        self.inspect(tag, {key: value or "" for key, value in attrs})

    def handle_endtag(self, tag: str) -> None:
        for index in range(len(self.stack) - 1, -1, -1):
            if self.stack[index][0] == tag:
                del self.stack[index:]
                break


parser = ContractParser()
parser.feed(FIXTURE.read_text(encoding="utf-8"))
scanner = SCANNER.read_text(encoding="utf-8")
settings = SETTINGS.read_text(encoding="utf-8")

assert parser.scroll_root_count >= 1
assert parser.selectable_row_count == 165
assert parser.false_selected_count == 165
for item_id in parser.row_ids:
    assert f"file-row-actions-{item_id}" in parser.action_ids
    assert f"artifact-checkbox-bridge-{item_id}" in parser.selection_bridge_ids
assert "artifact-checkbox-bridge-" in scanner
assert "aria-selected" in scanner
assert "batchSize: USER_SETTINGS.batchSize" in scanner
assert "batchSize: 100" in settings
assert "bridge.click();" in scanner
assert "toolbarDeleteButton.click();" in scanner
assert "confirmation.confirmationDeleteButton.click();" in scanner

print("PASS: 165-row fixture retains exact row/action/selection/scroll contracts with configurable batching")
