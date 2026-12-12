# Space Trimmer release notes

## 0.6.5 — Public Beta

Use the extension-only Safari ZIP with Safari’s temporary extension installer. [Installation instructions](INSTALL.md) · [Earlier 0.6.4 release](https://github.com/Foenkelito/Space-Trimmer/releases/tag/v0.6.4)

- Open the cleanup panel with **⌘⇧Y** and safe defaults. Preview and confirmation still happen in the panel.
- Keep confirmed Trash failures in an account-specific local list. Opt into reviewing them again with **Include previously failed files**; normal retention rules still apply.
- Optionally file this run's confirmed-active failures in **Space Trimmer — Failed Trash Moves**. Accepted receipts, verified folder moves and Trash successes remain separate.
- Check accepted folder moves through fresh private-destination reads for up to 30 minutes. Save confirmations as they arrive, without resending moves or replaying a saved report.
- Add static project links in About, optional support after settled successful runs, and `llms.txt` documentation discovery. The keyboard command opens the panel, and the optional filing workflow adds scoped native folder requests. Browser permissions remain activeTab, scripting and storage.

The final ZIP installed in Safari 18.6 on macOS 15.6.1. Read-only checks covered the shortcut, safe defaults, preview, search, pagination, resizing, exclusions and editable run limits. A one-file live test confirmed a move to Trash, native restore and the optional Ko-fi link after completion. Delayed folder verification was tested offline. [Test results and limits](TESTING.md)

## 0.6.4 — Public Beta

Published 11 December 2026.

Space Trimmer is a free Safari utility for reviewing older ChatGPT Space files and moving an authorized shortlist to recoverable Trash.

### What changed

- Review the exact files under **This run**, in submission order. Preserve individual files before confirming; changed candidates are skipped without replacement.
- Set **Files per batch**, **Maximum batches** and **Pause (seconds)** in the cleanup panel. Resize it from the left edge, bottom edge or lower-left corner.
- Fresh settings keep the newest **50 files**, protect **seven days** of recent activity and allow **one batch of five**. Existing preferences are preserved; older unlimited or zero-age settings prompt for a one-time review.
- **Stop** blocks new Trash requests, including after authentication, and lets an issued request settle. Each native request has its own freshness check and pending log.
- A changed saved run log requires a fresh preview and confirmation. Blank age and run-limit inputs are rejected.
- Inventory requests use the non-hidden view and filter known hidden markers, shared items, external providers, Pages and sites.
- HTTP 429 stops the operation. A usable server retry deadline blocks new previews and runs until it expires. Uncertain mutations are not automatically resent.

Read-only failure checks from 0.6.3 remain: up to four checks share a 30-second deadline. Files confirmed active after a failed request are skipped; unresolved results remain pending and stop the run.

### Install

Use the [0.6.4 extension-only Safari ZIP](https://github.com/Foenkelito/Space-Trimmer/releases/download/v0.6.4/Space-Trimmer-0.6.4-Safari.zip), or the `extension/` folder from a trusted source checkout. Follow [INSTALL.md](INSTALL.md). Safari’s temporary extension installation expires when Safari quits or after 24 hours. The source archive is for development and Xcode builds; this release does not provide an App Store or notarized app.

### Validation and limits

The recorded checks include offline regressions, synthetic browser UI tests, native packaging checks and read-only Safari installation and preview tests. See [TESTING.md](TESTING.md) for their scope.

The final ZIP installed in Safari 18.6 on macOS 15.6.1. Read-only checks covered the popup, inventory preview, search, pagination, exclusions, run-limit editing, keyboard resizing, and confirmation. A separate live test moved one authorized disposable file to Trash. The file was verified in ChatGPT Trash and restored through ChatGPT. The separate control remained active.

Space Trimmer depends on undocumented ChatGPT interfaces. Changes to those interfaces can block cleanup. Age protection, exclusions, new activity, arrivals and failures can leave more files than the keep count. Capped runs report their receipts without a full final inventory recheck. ChatGPT controls recovery and quota updates; Space Trimmer never empties Trash.

## License and support

Free under the [MIT License](LICENSE), with optional [Ko-fi support](https://ko-fi.com/foenkelito). Contributions support independent development. Space Trimmer is independent of OpenAI and Apple. Dedicated technical support is not guaranteed.
