# Changelog

## 0.6.5 (unreleased)

- Open the cleanup panel directly with **⌘⇧Y** on **Space → All → Your items**. The shortcut uses safe defaults and leaves preview and cleanup to the panel. Keep the toolbar popup for saved settings; extension permissions are unchanged.
- Add static website, GitHub and Ko-fi links to About. They open in a new tab without adding runtime requests or permissions.
- Show optional Ko-fi support after a settled run with confirmed moves and no failed or unresolved results.
- Keep confirmed Trash failures in a local list. Use **Include previously failed files** to review them in a later cleanup.
- Offer **Move failed files to the Space folder** per preview. File exact confirmed-active failures in a private native folder after Trash settles, verify their destination and report those moves separately. The local retry list and normal retention rules still apply; no new extension permissions are added.
- Verify accepted folder moves together through fresh private-destination reads, with a shared 30-minute deadline. Journal later confirmations and keep current and saved reports aligned without resending moves.
- Add `llms.txt` and page discovery links for project documentation. Keep 0.6.4 as the public download while 0.6.5 remains a source candidate; the revised verifier has offline coverage only.

## 0.6.4

- Edit the batch cap and pause from the cleanup panel. Resize the panel for a wider or taller review area.
- Use the exact **This run** shortlist after confirmation. Skip any file that becomes ineligible and ask for a new preview if the saved run log changes.
- Check **Stop** before each new Trash request, including after any account check. Reports distinguish files left unsent from failures and unknown outcomes.
- Reject blank age input, prompt once on older unlimited or zero-age preferences, and keep known retry deadlines when the panel reopens on the same page.
- Cap unconfigured automatic runs at five files. Keep the 50 newest files and protect seven days of recent activity by default.
- Review every exact frozen candidate and protected file. Search, filter, preserve individual candidates and export the plan locally.
- Request visible files only and stop if a refreshed target loses eligible scope.
- Stop on HTTP 429 and honor a valid server retry deadline before allowing another preview.
- Scan mounted legacy Library rows once per protected-selection check.
- Add temporary Safari installation instructions and a static project website. [Test results](TESTING.md)

## 0.6.3

- Retries the read-only check after a failed Trash response when a candidate ID is temporarily absent or a read fails transiently. The runner allows four checks with a 30-second deadline.
- Skips failed files once a fresh read confirms they remain active. Unresolved IDs, protection changes and uncertain Trash requests still stop cleanup with pending evidence.

## 0.6.2

- Rechecks native failed IDs and protected files before authorizing another automatic batch. Confirmed active failures are excluded; missing IDs or inconclusive evidence remain pending and stop the run.
- Preserves acknowledged successes, journals failed IDs before rechecking, and never automatically resubmits an uncertain mutation.
- Shows the eligible cleanup total separately from a configured per-run batch limit.

## 0.6.1

- Refreshes Space Trimmer's popup and cleanup panel with clearer setup, preview and progress presentation.
- Uses consistent **Preview cleanup** and **Start cleanup** actions while retaining the `KEEP N` confirmation.
- Rewrites the README around the current Space workflow and moves historical Library and manual Documents details into a separate guide.
- Adds product previews using synthetic data.
- Preserves the 0.6.0 retention policy, permissions, recoverable Trash behavior and exact per-file receipt handling.

## 0.5.0

- Adds a separate Space Your items adapter and seven-day Modified-date retention mode.
- Opens Space in preview only, with explicit batches capped at five and no automatic launch.
- Protects unknown dates and changed/replaced row controls; preserves the existing Library workflow.
- Keeps the existing Safari extension identity, signing and permissions.

## 0.4.5

- Supports both All file types and Documents-only views at the updated Library URLs.
- Checks List view, scope/filter consistency, active search, and the observed Modified newest-first indicator.
- Excludes folders, blocks preselected non-file rows, and protects the newest N file identities across the chosen scope.
- Binds one-time authorization, confirmation phrases and the panel to All or Documents. Changing scope requires a new freeze.
- Requires a Recently deleted confirmation without permanent-deletion controls and rechecks its exact button before clicking.
- Preserves app/panel identity and report schema; adds explicit scope/sort reporting.
- Adds executable JavaScript route, sort, folder, scoped-authorization and confirmation regressions.

## 0.4.4

- Adds exact, bounded automation of a native `Try again` control in a non-permanent Delete dialog referring to Recently deleted.
- Adds configurable native-error retry count and retry pause; zero disables native retry clicks.
- Adds a protected-boundary table-health gate so a temporarily empty/unmounted Library table cannot falsely prove that targets were deleted.
- Records target presence as authoritative or non-authoritative and reports the table-health reason.
- Separates native Try again counters/evidence from toolbar Delete and confirmation Delete counters.
- Rejects stale native Delete/Try again dialogs that predate the current batch's first Delete invocation.
- Retains delayed confirmation discovery across descendants, shadow roots, modal siblings, and bounded spatial action regions.
- Adds the observed 100-target/empty-table/Try-again regression and exact click-authority tests.

## 0.4.2

- Fixes the blank, oversized Safari 18.6 toolbar popover by bounding the document to 392 × 640 pixels and scrolling only the internal content region.
- Reorganizes the interface into Run, Settings, and Diagnostics tabs.
- Replaces popup system-color mixing with explicit light/dark palettes.
- Adds a static bootstrap status, global runtime-error reporting, and a diagnostics fallback that remains visible if the main popup script fails.
- Adds a popup layout regression test and retains the v0.4.1 deletion engine and snapshot-safe protection rules unchanged except for report/version identifiers.

## 0.4.1

- Added stable multi-observation freezing before destructive controls are enabled.
- Added a snapshot-safe concurrent-row policy: rows that appear above or inside the frozen boundary are protected and the run continues.
- Added an optional strict policy that stops when the protected prefix changes.
- Batch selection now starts only after the last frozen snapshot identity is encountered in order.
- Reports distinguish the frozen snapshot, current protected envelope, and cumulative additional protected rows.

## 0.4.0

- Adds configurable protected count from 1 to 1000.
- Adds configurable native batch size from 1 to 100.
- Adds configurable deletion attempts and selection-clear reconciliation passes.
- Adds an optional maximum batch count per run and configurable inter-batch pause.
- Adds manual, auto-freeze, one-batch auto-delete, and repeated auto-delete start modes.
- Adds one-time expiring automatic-launch authorization with fresh declarations, dynamic typed phrase, and explicit destructive arming.
- Adds configurable automatic-start delay, selection throttling, protected-load timeout, no-progress timeout, and attempt timeout.
- Adds redacted-by-default or full reports, optional automatic final-report download, and optional protected-list display.
- Adds extension-local preference persistence and settings JSON import/export.
- Adds repository documentation, architecture/threat-model notes, contribution guidance, publishing guidance, and GitHub templates.
- Adds a portable verifier and GitHub Actions workflow for source checks on pushes and pull requests.
- Adds `storage` permission solely for bounded local preferences; persistent site access, background execution, network access, and permanent deletion remain absent.

## 0.3.1

- Corrected lazy loading so the exact configured target of 50 was loaded and independently rechecked before deletion.
- Added repeated deletion without requiring a pilot batch.
- Retained exact residual reconciliation and bounded retries.

## 0.3.0

- Added controlled deletion through ChatGPT's native bulk Delete UI.
- Added exact identity tracking, typed confirmation, residual reconciliation, and bounded retries.

## 0.2.2

- Corrected the Library identity prefix to `libfile_`.
- Established the exact selection bridge and native bulk Delete control.
