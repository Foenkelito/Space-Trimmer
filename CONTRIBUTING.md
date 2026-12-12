# Contributing to Space Trimmer

Describe what you expected, what happened, and the steps to reproduce it. Include the Space Trimmer, Safari, and macOS versions when they matter. Use synthetic files in examples. Remove account details, filenames, file IDs, and private URLs before sharing screenshots or excerpts from reports.

Run `bash tools/VERIFY_PORTABLE.sh` before opening a pull request. Update the relevant tests and documentation when changing user-visible behaviour. Describe any separate Safari checks you ran. [What the tests cover](TESTING.md)

Keep cleanup scoped to the exact approved file IDs and preserve the current account, protected-file, selection, and confirmation checks. Use recoverable Trash for deletion and keep requests inside the audited same-origin client. The background service worker only opens the panel after the explicit keyboard command; keep previews, credentials and cleanup in the page workflow. Preserve route checks and safe shortcut defaults, and verify that opening never grants cleanup authority. The extension has no persistent host access or third-party runtime dependencies. [Architecture](docs/ARCHITECTURE.md) · [Security](SECURITY.md)
