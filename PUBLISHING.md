# Preparing a release

1. Review the exact files and Git history proposed for publication. If historical test identifiers or personal metadata cannot be cleared for publication, start the public repository from a reviewed source snapshot with fresh Git history. Check commit author and committer fields and use synthetic product screenshots. Exclude live reports, credentials, signing material, and local build files.
2. Run `bash tools/VERIFY_PORTABLE.sh` and check the **Verify source** workflow for the candidate commit. Build the extension-only ZIP with `manifest.json` and `LICENSE` at its root. Verify the archive checksums.
3. Install that ZIP with Safari’s temporary extension installer. Record what you confirmed in [TESTING.md](TESTING.md). If running a live Trash and restore trial, get separate authorization for the exact disposable non-project file and verify that an untouched control stays active.
4. Check the [installation instructions](INSTALL.md), [release notes](RELEASE_NOTES.md), [MIT License](LICENSE), and [funding entry](.github/FUNDING.yml) against the release assets.

Keep the development repository private and wait for maintainer approval before publishing releases or enabling GitHub Pages. Preserve the existing remote history.

After approval, enable GitHub’s private vulnerability reporting on the public repository and verify **Report a vulnerability** is available to a regular signed-in user. Attach the Safari ZIP and SHA-256 checksums to the release. From a signed-out session, download the exact asset and compare its SHA-256 with the published checksum and the verified local package before linking it directly on the homepage. Publish the contents of `site/` to Pages, then check the [site URL](https://foenkelito.github.io/Space-Trimmer/). [Pages and search indexing instructions](site/README.md)
