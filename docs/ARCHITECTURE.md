# Architecture

## Automatic Space cleanup

The popup opens the cleanup panel on **Space → All → Your items**. The **⌘⇧Y** command opens the same panel directly with safe defaults. It accepts only the command’s supported tab and does not fall back to another active tab. Opening either way does not build a preview or move files. The panel loads a full inventory for **Preview cleanup** and waits for **Start cleanup**. Preferences in `spaceSweepSettings.v1` apply to panels opened from the popup; the shortcut does not reuse them. Edits in an open panel affect that panel. Neither preferences nor panel edits grant authority to move files.

`space_api.js` restricts requests to the same-origin session, inventory, recoverable Trash and optional native failure-folder operations listed in [SECURITY.md](../SECURITY.md#requests-and-credentials). It keeps session authorization and account identity in a private client closure and clears them on disposal. The client disallows redirects and caching and strips authentication data from returned records and errors.

Inventory follows all cursor pages and records the cursor chain along with the exact native file IDs observed. It covers supported visible files the account owns, including files in folders and across supported file types. Hidden items, external or shared records, Pages, sites, and saved entities are outside the scope. Unsupported owned-file metadata stops automatic cleanup. A targeted `allowlist_ids` read verifies only the IDs requested.

`space_policy.js` ranks files by last recorded activity, the maximum of the supported timestamps ChatGPT returns. The plan protects the newest N by ID, plus any file in the age window or excluded by the user. It takes the oldest eligible IDs for **This run** up to the configured cap. A finite cap equals **Files per batch** multiplied by **Maximum batches**. The panel displays the full plan and can export it as JSON. Changing exclusions updates **This run** and clears confirmation. Files that gain activity or otherwise become ineligible are skipped without replacement. Files created later are outside the reviewed target list.

`space_sweep.js` refreshes protected identities, exclusions, additional protections, and the next exact candidates before each native Trash request of up to 25 files. It checks the pending write in the local run log. The API checks Stop again after any authentication step and before sending. The run log distinguishes unsent files, confirmed failures, and unknown outcomes.

## Failures and verification

For a native failure result, the runner records the IDs as pending and rereads the failed and protected sets. Missing candidates and transient read failures allow three more checks after delays of 1, 3, and 7 seconds, within a 30-second deadline. If a valid read confirms a file is still active, the runner skips it for the rest of the plan. Unresolved results stay pending. Invalid scope, missing protection evidence, and run-log write failures stop the run.

Confirmed failures enter an account-specific local list and stay outside future plans unless the user selects **Include previously failed files** for a fresh preview. Retention rules still apply. The runner saves a hold before a retry so that interruption or uncertainty cannot make it eligible again automatically.

**Move failed files to the Space folder** is a separate per-preview option. After a normal or capped Trash run settles, it can create or verify the private root folder **Space Trimmer — Failed Trash Moves** and file exact confirmed-active failures from that run. It checks each target and the destination before submission and reports folder moves separately from Trash receipts. Unknown Trash results cannot enter this fallback. The local failure list still governs later retries.

A positive native Move receipt does not yet count as a verified folder move. If the exact metadata readers have not made the moved file visible, current-run confirmation permits filing the other reviewed failures while keeping accepted IDs durably queued for verification. A fresh, account-bound read of the exact destination can verify those accepted IDs together. It requires the original record references, exact ID, backing file, name, size, owned active file state and matching directory. Each destination scan has finite page and node limits. Missing rows remain unresolved; the verifier never substitutes records or resends a Move.

These verification reads share a 30-minute deadline. Checks begin immediately, then wait 1, 3, 7, 15, 30 and 60 seconds; subsequent waits are 60 seconds. Confirmations update the saved log and the open report as they arrive. Stop preserves the remaining accepted IDs. Scope, ownership, privacy, rate-limit and storage failures stop verification. The live verifier belongs to the current page; reload, navigation or closing Safari ends it. Saved evidence does not recreate its account authorization or resume it automatically.

An HTTP 429 stops the operation without another service request. Valid retry deadlines are stored in rotating cooldown slots. New previews and runs check the longest known deadline. A same-page fallback retains the deadline if storage fails. Without a usable deadline, the panel stops and tells the user to wait before starting a fresh preview.

A full final inventory checks for protected files, moved targets, remaining targets, newly arrived files, and the retained count. A capped run with additional eligible files reports the recorded outcomes without taking this final inventory. Only the exact-N result with all checks satisfied is labelled `COMPLETED`. Extra protections or unexplained differences have separate outcomes. Cursor reads do not give an atomic snapshot.

## Run evidence

Run logs use rotating slots `spaceSweepJournal.v1.a` and `spaceSweepJournal.v1.b`. Each holds a schema identifier, a revision, and a serialized JSON payload. Writes leave the last verified slot intact until the new slot passes exact readback. The original `spaceSweepJournal.v1` key remains readable as revision zero. Conflicting or malformed slots block continuation.

Start compares the current report revision and payload with the one reviewed at preview. Saved reports contain file IDs and outcomes and always store `resumeAuthority:false`. A reload or interrupted run requires a fresh preview and confirmation. A closed shadow root contains the panel. Trusted user events gate destructive controls, and an origin-scoped Web Lock serializes automatic runs and protects preview reads when supported.

## Manual Documents and older Library

`space.js` checks loaded Documents rows in Space by their **Modified** dates. The popup opens this mode with a seven-day cutoff and a five-file cap. Before one native Trash submission, the mode checks the exact row and checkbox elements. It can observe matching names, sizes, and deletion times in Trash, with `completionVerified:false` because those fields cannot establish identity or full inventory coverage.

The older `/library` workflow uses `settings.js` to validate scope, defaults, and one-time launch authorization. `scanner.js` consumes the expiring launch payload, freezes the newest exact `libfile_…` identities, and verifies the native selection and dialog before acting. It handles bounded **Try again** actions, residual selection, and temporary table loss through the page’s controls. After retries, it may attempt one native move of unresolved files to **Deletion failures**. [Workflow instructions](LEGACY_LIBRARY.md)

## Safari permissions

The extension uses `activeTab`, `scripting`, and `storage`. A small service worker listens for the explicit keyboard command and invokes the panel-opening helper shared with the popup. It does not scan, access file-service credentials, run cleanup, or resume saved work. There is no persistent host permission, automatic content script, native messaging, remote executable code, or permanent-deletion endpoint. [Security and privacy](../SECURITY.md)
