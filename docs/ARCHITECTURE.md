# Architecture

## Automatic Space cleanup

The popup opens the cleanup panel on **Space → All → Your items**. The panel loads a full inventory for **Preview cleanup** and waits for **Start cleanup**. Preferences in `spaceSweepSettings.v1` apply to future panels. Edits in an open panel affect that panel. Neither grants authority to move files.

`space_api.js` permits three operations on `https://chatgpt.com`: reading the current session with GET `/api/auth/session`, reading the inventory with POST `/backend-api/files/library`, and moving selected files to Trash with POST `/backend-api/files/library/files/delete-batch`. It keeps session authorization and account identity in a private client closure and clears them on disposal. The client disallows redirects and caching and strips authentication data from returned records and errors.

Inventory follows all cursor pages and records the cursor chain along with the exact native file IDs observed. It covers supported visible files the account owns, including files in folders and across supported file types. Hidden items, external or shared records, Pages, sites, and saved entities are outside the scope. Unsupported owned-file metadata stops automatic cleanup. A targeted `allowlist_ids` read verifies only the IDs requested.

`space_policy.js` ranks files by last recorded activity, the maximum of the supported timestamps ChatGPT returns. The plan protects the newest N by ID, plus any file in the age window or excluded by the user. It takes the oldest eligible IDs for **This run** up to the configured cap. A finite cap equals **Files per batch** multiplied by **Maximum batches**. The panel displays the full plan and can export it as JSON. Changing exclusions updates **This run** and clears confirmation. Files that gain activity or otherwise become ineligible are skipped without replacement. Files created later are outside the reviewed target list.

`space_sweep.js` refreshes protected identities, exclusions, additional protections, and the next exact candidates before each native Trash request of up to 25 files. It checks the pending write in the local run log. The API checks Stop again after any authentication step and before sending. The run log distinguishes unsent files, confirmed failures, and unknown outcomes.

## Failures and verification

For a native failure result, the runner records the IDs as pending and rereads the failed and protected sets. Missing candidates and transient read failures allow three more checks after delays of 1, 3, and 7 seconds, within a 30-second deadline. If a valid read confirms a file is still active, the runner skips it for the rest of the plan. Unresolved results stay pending. Invalid scope, missing protection evidence, and run-log write failures stop the run.

An HTTP 429 stops the operation without another service request. Valid retry deadlines are stored in rotating cooldown slots. New previews and runs check the longest known deadline. A same-page fallback retains the deadline if storage fails. Without a usable deadline, the panel stops and tells the user to wait before starting a fresh preview.

A full final inventory checks for protected files, moved targets, remaining targets, newly arrived files, and the retained count. A capped run with additional eligible files reports the recorded outcomes without taking this final inventory. Only the exact-N result with all checks satisfied is labelled `COMPLETED`. Extra protections or unexplained differences have separate outcomes. Cursor reads do not give an atomic snapshot.

## Run evidence

Run logs use rotating slots `spaceSweepJournal.v1.a` and `spaceSweepJournal.v1.b`. Each holds a schema identifier, a revision, and a serialized JSON payload. Writes leave the last verified slot intact until the new slot passes exact readback. The original `spaceSweepJournal.v1` key remains readable as revision zero. Conflicting or malformed slots block continuation.

Start compares the current report revision and payload with the one reviewed at preview. Saved reports contain file IDs and outcomes and always store `resumeAuthority:false`. A reload or interrupted run requires a fresh preview and confirmation. A closed shadow root contains the panel. Trusted user events gate destructive controls, and an origin-scoped Web Lock serializes automatic runs and protects preview reads when supported.

## Manual Documents and older Library

`space.js` checks loaded Documents rows in Space by their **Modified** dates. The popup opens this mode with a seven-day cutoff and a five-file cap. Before one native Trash submission, the mode checks the exact row and checkbox elements. It can observe matching names, sizes, and deletion times in Trash, with `completionVerified:false` because those fields cannot establish identity or full inventory coverage.

The older `/library` workflow uses `settings.js` to validate scope, defaults, and one-time launch authorization. `scanner.js` consumes the expiring launch payload, freezes the newest exact `libfile_…` identities, and verifies the native selection and dialog before acting. It handles bounded **Try again** actions, residual selection, and temporary table loss through the page’s controls. After retries, it may attempt one native move of unresolved files to **Deletion failures**. [Workflow instructions](LEGACY_LIBRARY.md)

## Safari permissions

The extension uses `activeTab`, `scripting`, and `storage`. It has no persistent host permission, content script, background worker, native messaging, remote executable code, or permanent-deletion endpoint. [Security and privacy](../SECURITY.md)
