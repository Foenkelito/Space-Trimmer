#!/usr/bin/env python3
"""Exercise the actual Pages package validator against permitted and unsafe paths."""

import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
from textwrap import dedent


ROOT = Path(__file__).resolve().parents[1]
workflow = (ROOT / '.github/workflows/publish-site.yml').read_text(encoding='utf-8')
step = workflow.split('      - name: Validate site-only package\n', 1)[1]
validator = dedent(step.split("          python3 - <<'PY'\n", 1)[1].split('\n          PY\n', 1)[0])
compile(validator, 'Pages package validator', 'exec')


def run(directory, expected):
    result = subprocess.run([sys.executable, '-c', validator], cwd=directory,
                            capture_output=True, text=True, check=False)
    assert (result.returncode == 0) == expected, result.stdout + result.stderr


run(ROOT, True)
cases = [
    ('root llms.txt', 'llms.txt', 'file', True),
    ('unrelated root text', 'notes.txt', 'file', False),
    ('nested llms.txt', 'guides/llms.txt', 'file', False),
    ('case variation', 'LLMS.txt', 'file', False),
    ('backup suffix', 'llms.txt.bak', 'file', False),
    ('hidden file', '.notes.md', 'file', False),
    ('hidden directory', '.private/index.html', 'file', False),
    ('root llms symlink', 'llms.txt', 'symlink', False),
    ('root llms hard link', 'llms.txt', 'hardlink', False),
    ('nested directory symlink', 'guides', 'directory-symlink', False),
    ('allowed assets', 'assets/mark.svg', 'file', True),
]
for name, relative, kind, expected in cases:
    with TemporaryDirectory(prefix='space-trimmer-package-') as directory:
        root = Path(directory)
        site = root / 'site'
        site.mkdir()
        (site / 'index.html').write_text('<h1>Fixture</h1>', encoding='utf-8')
        (site / '.nojekyll').write_text('', encoding='utf-8')
        (site / 'README.md').write_text('Synthetic package fixture.', encoding='utf-8')
        target = site / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        if kind == 'file':
            target.write_text('Synthetic fixture.', encoding='utf-8')
        elif kind == 'symlink':
            target.symlink_to(site / 'README.md')
        elif kind == 'hardlink':
            os.link(site / 'README.md', target)
        else:
            target.symlink_to(site / 'assets', target_is_directory=True)
        try:
            run(root, expected)
        except AssertionError as error:
            raise AssertionError(name) from error

print(f'PASS: real Pages package and {len(cases)} exact-path/link/hidden-file guard cases')
