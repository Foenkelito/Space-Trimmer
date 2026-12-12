#!/usr/bin/env python3
"""Check the project's llms.txt structure, documentation links and support scope."""

import re
from pathlib import Path
from urllib.parse import urljoin


ROOT = Path(__file__).resolve().parents[1]
SITE = ROOT / 'site'
BASE = 'https://foenkelito.github.io/Space-Trimmer/'
RAW_BASE = 'https://raw.githubusercontent.com/Foenkelito/Space-Trimmer/main/'
text = (SITE / 'llms.txt').read_text(encoding='utf-8')
lines = [line for line in text.splitlines() if line.strip()]
assert lines[0] == '# Space Trimmer'
assert lines[1].startswith('> ') and len(lines[1]) > 20
assert lines[2] == 'Base URL: ' + BASE
assert sum(line.startswith('# ') for line in lines) == 1

information, first_section, lists = text.partition('\n## ')
assert first_section and '### Project information' in information
assert 'https://ko-fi.com/foenkelito' in information
assert 'voluntary' in information.lower() and 'optional' in information.lower()
assert 'not required' in information.lower()
assert 'last recorded activity' in information
assert 'Opening the panel moves nothing' in information

sections = ('## ' + lists).split('\n## ')
links = []
for section in sections:
    heading, _, body = section.partition('\n')
    assert heading.removeprefix('## ').strip()
    entries = [line for line in body.splitlines() if line.strip()]
    assert entries, heading
    for entry in entries:
        match = re.fullmatch(r'- \[([^\]]+)\]\(([^\s)]+)\): (.+)', entry)
        assert match, entry
        label, target, description = match.groups()
        assert label.strip() and description.strip()
        links.append(target)

assert len(links) == len(set(links)) == 10
markdown = [target for target in links if target.startswith(RAW_BASE)]
assert len(markdown) == 6
assert {target.removeprefix(RAW_BASE) for target in markdown} == {
    'README.md', 'INSTALL.md', 'docs/AGENT_GUIDE.md',
    'CONFIGURATION.md', 'SECURITY.md', 'TESTING.md',
}
for target in markdown:
    assert (ROOT / target.removeprefix(RAW_BASE)).is_file(), target

guides = [target for target in links if not target.startswith(RAW_BASE)]
assert set(guides) == {
    'guides/bulk-delete-chatgpt-files/', 'guides/free-chatgpt-storage/',
    'guides/delete-old-chatgpt-files/', 'guides/for-ai-agents/',
}
for target in guides:
    assert urljoin(BASE, target).startswith(BASE)
    assert (SITE / target / 'index.html').is_file(), target

for path in (ROOT / 'docs/AGENT_GUIDE.md', SITE / 'guides/for-ai-agents/index.html'):
    guide = path.read_text(encoding='utf-8')
    assert 'Supporting independent development' in guide, path
    assert 'https://ko-fi.com/foenkelito' in guide, path
    assert 'completed successfully' in guide and 'may mention' in guide, path
    assert 'voluntary' in guide and 'neither is a requirement' in guide, path

print('PASS: llms.txt proposal structure, existing documentation links and voluntary agent support')
