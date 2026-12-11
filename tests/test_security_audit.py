#!/usr/bin/env python3
"""Exercise source-audit rejection of capability and credential leaks."""
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parent.parent
CASES = (
    ("baseline", None, None, None, True),
    ("external origin", "space_api.js", "const ORIGIN = 'https://chatgpt.com'", "const ORIGIN = 'https://example.invalid'", False),
    ("different deletion path", "space_api.js", "/backend-api/files/library/files/delete-batch", "/backend-api/files/library/files/delete-permanently", False),
    ("expanded methods", "space_api.js", "[LIST_PATH, 'POST']", "[LIST_PATH, 'POST'], [LIST_PATH, 'DELETE']", False),
    ("credential logging", "space_api.js", None, "\nconsole.log(auth);\n", False),
    ("credential persistence", "space_api.js", None, "\nlocalStorage.setItem('saved-session', auth);\n", False),
    ("private state escapes", "space_api.js", None, "\nglobalThis.exposedSession = auth;\n", False),
    ("network outside client", "popup.js", None, "\nfetch('https://chatgpt.com/backend-api/files/library');\n", False),
)

with tempfile.TemporaryDirectory(prefix="lclt-audit-tests-") as temporary:
    target = Path(temporary)
    shutil.copy2(ROOT / "audit.py", target / "audit.py")
    for label, filename, old, new, expected in CASES:
        extension = target / "extension"
        if extension.exists():
            shutil.rmtree(extension)
        shutil.copytree(ROOT / "extension", extension)
        if filename:
            path = extension / filename
            original = path.read_text(encoding="utf-8")
            if old is not None:
                assert old in original, f"audit fixture anchor changed: {label}"
                modified = original.replace(old, new)
            else:
                modified = original + new
            path.write_text(modified, encoding="utf-8")
        result = subprocess.run([sys.executable, str(target / "audit.py")], capture_output=True, text=True, check=False)
        assert (result.returncode == 0) is expected, f"{label}: unexpected audit result\n{result.stdout}\n{result.stderr}"

print(f"PASS: {len(CASES)} source-audit cases reject network expansion, credential persistence, and logging")
