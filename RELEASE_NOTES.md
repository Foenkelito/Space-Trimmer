# Space Trimmer v0.6.4 — Public Beta

Publication pending.

Space Trimmer is a free Safari utility for reviewing older ChatGPT Space files and moving an authorized shortlist to recoverable Trash.

## What changed

- Review the exact files under **This run**, in submission order. Preserve individual files before confirming; changed candidates are skipped without replacement.
- Set **Files per batch**, **Maximum batches** and **Pause (seconds)** in the cleanup panel. Resize it from the left edge, bottom edge or lower-left corner.
- Fresh settings keep the newest **50 files**, protect **seven days** of recent activity and allow **one batch of five**. Existing preferences are preserved; older unlimited or zero-age settings prompt for a one-time review.
- **Stop** blocks new Trash requests, including after authentication, and lets an issued request settle. Each native request has its own freshness check and pending log.
- A changed saved run log requires a fresh preview and confirmation. Blank age and run-limit inputs are rejected.
- Inventory requests use the non-hidden view and filter known hidden markers, shared items, external providers, Pages and sites.
- HTTP 429 stops the operation. A usable server retry deadline blocks new previews and runs until it expires. Uncertain mutations are not automatically resent.

Read-only failure checks from 0.6.3 remain: up to four checks share a 30-second deadline. Files confirmed active after a failed request are skipped; unresolved results remain pending and stop the run.

## Install

Use the extension-only Safari ZIP when it is available, or the `extension/` folder from a trusted source checkout. Follow [INSTALL.md](INSTALL.md). Safari’s temporary extension installation expires when Safari quits or after 24 hours. The source archive is for development and Xcode builds; this release does not provide an App Store or notarized app.

## Validation and limits

The recorded checks include offline regressions, synthetic browser UI tests, native packaging checks and read-only Safari installation and preview tests. See [TESTING.md](TESTING.md) for their scope.

The final ZIP installed in Safari 18.6 on macOS 15.6.1. Read-only checks covered the popup, inventory preview, search, pagination, exclusions, run-limit editing, keyboard resizing, and confirmation. A separate live test moved one authorized disposable file to Trash. The file was verified in ChatGPT Trash and restored through ChatGPT. The separate control remained active.

Space Trimmer depends on undocumented ChatGPT interfaces. Changes to those interfaces can block cleanup. Age protection, exclusions, new activity, arrivals and failures can leave more files than the keep count. Capped runs report their receipts without a full final inventory recheck. ChatGPT controls recovery and quota updates; Space Trimmer never empties Trash.

## License and support

Free under the [MIT License](LICENSE), with optional [Ko-fi support](https://ko-fi.com/foenkelito). Contributions support independent development. Space Trimmer is independent of OpenAI and Apple. Dedicated technical support is not guaranteed.
