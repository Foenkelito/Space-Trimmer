#!/usr/bin/env python3
"""Repository-ready source layout and documentation contract."""
from pathlib import Path

ROOT=Path(__file__).resolve().parent.parent
for relative in (
    'LICENSE','.github/FUNDING.yml','README.md','CONFIGURATION.md','SECURITY.md','TESTING.md','CHANGELOG.md',
    'CONTRIBUTING.md','PUBLISHING.md','docs/ARCHITECTURE.md','docs/THREAT_MODEL.md',
    '.github/ISSUE_TEMPLATE/bug_report.md','.github/pull_request_template.md',
    '.github/workflows/verify.yml','tools/VERIFY_PORTABLE.sh',
    'extension/manifest.json','extension/settings.js','extension/popup.html',
    'extension/popup.css','extension/popup-bootstrap.js','extension/popup.js','extension/scanner.js',
):
    assert (ROOT/relative).is_file(), relative
assert not (ROOT/'package.json').exists()
assert not (ROOT/'node_modules').exists()
assert 'MIT License' in (ROOT/'LICENSE').read_text(encoding='utf-8')
assert '[MIT License](LICENSE)' in (ROOT/'README.md').read_text(encoding='utf-8')
assert 'ko_fi: Foenkelito' in (ROOT/'.github/FUNDING.yml').read_text(encoding='utf-8')
print('PASS: repository has readable dependency-free source, docs, tests, and contribution templates')
