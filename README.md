# Space Trimmer for Safari

Space Trimmer is a free Safari extension for clearing older files from ChatGPT Space. Choose how much recent work to keep, review exactly which files will move to Trash, then run the cleanup in batches.

This checkout contains the unpublished 0.6.5 candidate. The website and download links below refer to the published 0.6.4 release.

![Space Trimmer popup and cleanup preview with synthetic files](docs/images/space-trimmer-preview.jpg)

[Website](https://foenkelito.github.io/Space-Trimmer/) · [Download for Safari](https://github.com/Foenkelito/Space-Trimmer/releases/download/v0.6.4/Space-Trimmer-0.6.4-Safari.zip)

[Install](INSTALL.md) · [Settings](CONFIGURATION.md) · [Release notes](RELEASE_NOTES.md) · [Testing](TESTING.md) · [Guide for AI agents](docs/AGENT_GUIDE.md)

## Install on your Mac

The v0.6.4 public beta is available as an [extension-only Safari ZIP](https://github.com/Foenkelito/Space-Trimmer/releases/download/v0.6.4/Space-Trimmer-0.6.4-Safari.zip). You can also use the `extension/` folder from a trusted source checkout. Enable web developer features in Safari, then choose **Settings → Developer → Add Temporary Extension…**. Safari removes a temporary extension when it quits or after 24 hours. [Installation and Xcode build instructions](INSTALL.md)

## Run a cleanup

1. Open [ChatGPT Space](https://chatgpt.com/space?tab=all) and go to **All → Your items**. In the Safari popup, choose **Keep latest files**, then **Open cleanup panel**.
2. Set the keep count and age protection. Open **Run limits** to change the batch settings, then choose **Preview cleanup**.
3. Review the exact files under **This run**. Use **Preserve this exact file** to exclude one. Search only changes the display. **Edit limit** changes the cap and requires a new preview.
4. Check the authorization box, enter the displayed phrase, such as `KEEP 50`, and choose **Start cleanup**. Keep the ChatGPT tab open and active. **Stop** blocks new Trash requests and lets a request already sent finish.
5. Check **Current report** or **Saved run log** for the outcome. Build and review a new preview before continuing after a stop or reload.

Drag the panel’s left edge or lower-left corner to widen it. Drag the bottom edge to make it taller.

### Defaults

| Setting | Default |
| --- | ---: |
| Keep latest | 50 files |
| Extra age protection | 7 days |
| Files per batch | 5 |
| Maximum batches | 1 |
| Pause (seconds) | 1 |

Fresh settings allow up to five files per run. Existing preferences may differ. Space Trimmer keeps a file if it is among the newest N by last recorded activity **or** that activity falls within the age window. [Configuration reference](CONFIGURATION.md)

## Unreleased 0.6.5 candidate

- **⌘⇧Y** opens the cleanup panel with safe defaults; preview and confirmation still happen in the panel.
- Confirmed Trash failures stay in an account-specific local list. **Include previously failed files** brings them into a fresh review while keeping the usual retention rules.
- **Move failed files to the Space folder** can file this run's confirmed-active failures in a private native folder. Accepted moves remain separate from verified folder moves and Trash successes. Read-only destination checks can continue for up to 30 minutes without resending moves.

The revised verifier has offline regression coverage. Installed validation of this exact revision is pending; earlier candidate observations do not establish it. Public downloads remain on 0.6.4. [Candidate settings](CONFIGURATION.md) · [Test scope](TESTING.md)

## Scope and limitations

Automatic cleanup covers visible files you own in **Space → All → Your items**, including files in folders. It excludes shared files, connected-service files, hidden items, Pages, and sites. The extension relies on undocumented ChatGPT web interfaces that can change. The older Library interface and the separate seven-day Documents mode have their own instructions. [Other workflows](docs/LEGACY_LIBRARY.md) · [Tested behavior](TESTING.md)

Files move to Trash. Space Trimmer never empties Trash. Recovery depends on ChatGPT and your workspace policy. Removing a file can remove its project links, and restoring it may require adding it back to the project. [OpenAI’s recovery guidance](https://help.openai.com/en/articles/20001052-using-library-to-manage-files-in-chatgpt)

Preferences and run logs stay in local extension storage. The extension uses your current ChatGPT session and sends no analytics. Review logs and plan exports before sharing them because they can contain file names and IDs. [Security and permissions](SECURITY.md)

## License and support

I built Space Trimmer to make it easier to review a backlog of ChatGPT files before clearing it out. It’s an independent project with no affiliation with OpenAI or Apple, and it’s free under the [MIT License](LICENSE).

There’s no guaranteed technical support. For bugs and security concerns, see [how to report a problem](SECURITY.md#reporting-a-problem).

If you’d like to support my work, you can [buy me a coffee on Ko-fi](https://ko-fi.com/foenkelito).

[Contributing](CONTRIBUTING.md) · [Architecture](docs/ARCHITECTURE.md) · [Changelog](CHANGELOG.md)
