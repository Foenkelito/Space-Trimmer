# Space Trimmer settings

## Keep latest files

Start in **Space → All → Your items**. Use **Save preferences** in the Safari popup to set defaults for future panels opened from that popup. Adjust the current panel without changing those defaults.

In the 0.6.5 candidate, **⌘⇧Y** (Command–Shift–Y) opens the panel directly on the current supported tab, using the defaults below rather than saved popup preferences. It does not build a preview or start cleanup. Check the settings, then choose **Preview cleanup**. Previously failed-file and failure-folder options remain off until selected for that preview.

| Setting | Default | Range | What it does |
| --- | ---: | --- | --- |
| Keep latest | 50 | 1–1,000,000 | Keeps that many of the newest visible files you own, across folders. |
| Also preserve files active within … days | 7 days | 0–365,000 days | Keeps additional files by age. Enter `0` to turn off this extra protection. |
| Files per batch | 5 | 1–100 | Sets the maximum number of files in one batch. |
| Maximum batches | 1 | 0–1,000,000 | Sets how many batches can run. Enter `0` to include all eligible files in the preview. |
| Pause (seconds) | 1 | 0–60 seconds | Sets the delay between batches. |

A file’s last recorded activity is the most recent time ChatGPT provides for its creation, upload, modification, processing, or use. The age window uses that time. A file stays if either the keep count or the age window protects it. A blank age or run-limit field is invalid. The popup asks you once to review older settings that use unlimited batches or zero age protection.

Open **Run limits** in the cleanup panel to change the batch settings. A finite cap is files per batch multiplied by maximum batches, up to the number of eligible files. **Edit limit** returns to the settings and requires a fresh preview and confirmation. Exact-file exclusions carry over while that panel remains open.

After **Preview cleanup**, use **Inspect the complete frozen plan** to see names, file IDs, and protection reasons. **This run** lists exactly what may move. **Other eligible files** are outside that run. **Preserve this exact file** changes the shortlist and clears your confirmation. Review the revised list, check the authorization box, enter the displayed phrase, such as `KEEP 75`, and choose **Start cleanup**.

### Previously failed files

When ChatGPT reports a failed Trash move and Trimmer verifies that the file is still active, Trimmer adds it to a local failure list. Ordinary runs skip these files. Choose **Include previously failed files** before building a preview whenever you want to try them again. The option applies to that preview only. Review **This run** to see which files fit the current retention rules and run limit, then confirm as usual.

The list is specific to the current account and Safari extension installation. Older reports are not imported. A confirmed Trash receipt removes a retried file from the list. If the retry outcome is uncertain, Trimmer keeps the file out of subsequent shortlists pending separate review in Space.

### Optional folder for failed moves

Before a preview, choose **Move failed files to the Space folder** to organize confirmed failures after the Trash run settles. The choice applies to that preview only and is included in the normal shortlist review and `KEEP N` confirmation. It can run after normal completion or a batch cap.

When needed, Trimmer creates a private root folder named **Space Trimmer — Failed Trash Moves**. It files only exact targets from that run whose failed Trash result has been followed by a fresh check that they remain active. Unknown results are not moved. Trimmer verifies each moved file's exact ID and destination folder afterward and reports folder results separately. Filing a file does not free storage or count as a successful Trash move.

Space may accept a folder move before its metadata becomes visible. The confirmation permits continuing with the other reviewed failures while accepted moves await verification. Keep the tab open: Trimmer checks the exact destination for up to 30 minutes and updates the report as files are confirmed. **Current report** and **Saved run log** download snapshots; download them again after later confirmations to get the latest counts. **Stop** keeps unresolved IDs recorded. Reloading, navigating away or closing Safari ends the live check; saved reports do not replay moves or resume verification automatically.

The local failure list still controls retries. **Include previously failed files** can include filed files in a fresh preview, subject to the keep count, age protection and run cap. Moving a file may change its recorded activity, so it may gain age protection. Review the new preview; an earlier shortlist cannot authorize another run.

**Export frozen plan** downloads the plan as JSON. **Current report** downloads the current panel state. **Saved run log** retrieves the last saved outcome, including after reload. These files can contain private names or IDs. To continue after a stop or a changed run log, build and review a fresh preview.

## Keep last 7 days · Documents

This separate mode checks the **Modified** dates of loaded rows in **Space → All → Your items → Documents** in **List view**. It previews up to five files older than seven days. It leaves files with unknown or ambiguous dates out of the batch. [Manual Documents instructions](docs/LEGACY_LIBRARY.md#manual-seven-day-documents-mode-in-space)

## Legacy Library settings

These settings apply to the preserved `/library` workflow. [Library instructions](docs/LEGACY_LIBRARY.md#older-library-interface)

| Setting | Default | Range / values | Effect |
|---|---:|---|---|
| Keep newest files | 50 | 1–1000 | Exact newest identity count protected from deletion. |
| Batch size | 100 | 1–100 | Maximum older rows selected in one native deletion batch. |
| Deletion attempts | 3 | 1–10 | Maximum native Delete attempts for an exact residual batch. |
| Native Try again retries | 3 | 0–10 | Exact soft-delete error retries per native attempt. `0` stops instead of pressing Try again. |
| Native retry pause | 2000 ms | 500–30000 ms | Minimum pause before another exact native Try again action. |
| Selection-clear passes | 3 | 1–10 | Reconciliation passes when undoing a partial native selection. |
| Maximum batches per run | 0 | 0–10000 | `0` is unlimited; otherwise repeated mode stops after this many completed batches. |
| Pause between batches | 1200 ms | 0–10000 ms | Delay before repeated mode selects the next batch. |
| Rows added while running | Protect and continue | Protect and continue / Stop | Controls whether rows appearing above the frozen boundary are protected or stop the run. |
| Start mode | Manual | Manual / Freeze / One / Repeat | Controls the popup's one-time automatic launch action. |
| Automatic-start delay | 2000 ms | 0–30000 ms | Delay after page injection before an authorized automatic action begins. |
| Selection click delay | 0 ms | 0–1000 ms | Optional throttle after each exact checkbox-bridge click. |
| Protected-load timeout | 90000 ms | 30000–900000 ms | Time allowed to lazy-load the configured protected prefix. |
| Freeze stability checks | 3 | 1–10 | Consecutive identical newest-set observations required before freezing. |
| Freeze stability pause | 1000 ms | 250–10000 ms | Delay between newest-set stability observations. |
| No-progress timeout | 45000 ms | 10000–300000 ms | Soft bound for an initial native response or a settled no-progress residual. A visible pending Delete dialog suppresses this soft stop. |
| Attempt timeout | 180000 ms | 30000–900000 ms | Absolute bound for one native deletion attempt, including delayed dialog/control mounting and late-dialog dismissal. Forced to exceed no-progress timeout by at least five seconds. |
| Report detail | Redacted | Redacted / Full | Redacted removes filenames, metadata, and exact Library identities. |
| Auto-download final report | Off | On / Off | Downloads local JSON when a run reaches a terminal phase. |
| Show protected list | On | On / Off | Displays protected filenames and identities in the page panel. |
| Remember settings | On | On / Off | Stores only preferences in extension-local storage. |

## Legacy Library confirmation phrase

Use `DELETE OLDER FILES KEEP N` in All or `DELETE OLDER DOCUMENTS KEEP N` in Documents. Replace N with your keep count. In Documents, keeping 75 files requires `DELETE OLDER DOCUMENTS KEEP 75`.

## Legacy Library automatic-start modes

### Manual

The popup injects the page panel but performs no automatic operation.

### Auto-freeze only

After the configured delay, the scanner loads and independently rechecks the protected prefix. It does not invoke native Delete.

### Auto-delete one batch

After a successful freeze/recheck, the scanner deletes at most one configured batch and stops.

### Automatically delete all older files in this scope

After verifying the protected files, the scanner repeats batches until no older file remains in the selected scope, you press Stop, it reaches the batch limit, or it can no longer verify that it can continue.

Destructive auto-start requires fresh declarations, the exact dynamic phrase, and a one-time authorization checkbox. Those values are not stored.

## Legacy settings import and export

The popup can export or import the settings object as local JSON. Importing settings does not arm deletion and does not restore declarations or confirmation text.

## Legacy Library arrivals during a run

- `PROTECT_AND_CONTINUE` (default): preserve the frozen snapshot and every current row through its oldest identity.
- `STOP`: stop before the next batch if any extra row appears above or inside the frozen snapshot boundary.

## Legacy Library Try again recovery

The extension checks these conditions before using the native **Try again** control.

- one visible Delete-related native dialog is associated with the control.
- the dialog refers to **Recently deleted**.
- the accessible control name is exactly `Try again`.
- no associated permanent-deletion action is present.
- the current batch has already invoked native Delete.
- the configured retry count has not been exhausted.

While the Library table is temporarily empty or the complete frozen boundary is unavailable, missing target identities are classified as **unknown**. Reconciliation resumes only after the table and protected boundary become authoritative again.
