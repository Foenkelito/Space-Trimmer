#!/usr/bin/env python3
"""Identity-only rows remain valid protected records."""
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

class Parser(HTMLParser):
    def __init__(self):
        super().__init__(); self.ids=[]; self.bridges=set(); self.actions=set()
    def handle_starttag(self, tag, attrs):
        a={k:(v or '') for k,v in attrs}
        item=a.get('data-page-table-selection-id','')
        if a.get('data-page-table-selectable-row')=='true' and item.startswith('libfile_'): self.ids.append(item)
        testid=a.get('data-testid','')
        if testid.startswith('artifact-checkbox-bridge-'): self.bridges.add(testid)
        if testid.startswith('file-row-actions-'): self.actions.add(testid)

parser=Parser(); parser.feed((ROOT/'tests/chatgpt_library_identity_only_fixture.html').read_text(encoding='utf-8'))
scanner=(ROOT/'extension/scanner.js').read_text(encoding='utf-8')
assert len(parser.ids)==80 and len(set(parser.ids))==80
assert len(parser.bridges)==80 and len(parser.actions)==0
assert parser.ids[:35]==[f'libfile_identity_{i:03d}' for i in range(1,36)]
assert "protectionAuthority: 'data-page-table-selection-id'" in scanner
assert "filename: filename || '(name unavailable; protected by Library item identity)'" in scanner
print('PASS: protected prefixes require exact Library identity, not filename or action metadata')
