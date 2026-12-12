# Threat model

Space Trimmer’s main risks are moving the wrong files, acting on stale information and exposing private account data. Its controls reduce those risks; they do not make ChatGPT’s private interfaces or the user’s retention choices infallible.

## What needs protection

- Files covered by the keep count, age window or explicit exclusions.
- Newly arrived or changed files that are outside the approved shortlist.
- The signed-in account boundary and session credentials.
- Private file metadata and evidence needed to reconcile an interrupted run.

## Automatic Space cleanup

| Risk | Implemented control |
| --- | --- |
| Opening through a shortcut is mistaken for authorization to clean up | The command only opens the panel with safe defaults on its supported tab. It does not preview or call the file service. A fresh preview and trusted in-page confirmation remain required. |
| An incomplete or misclassified inventory produces a global plan | Complete cursor-chain evidence, supported native IDs, explicit ownership and valid activity metadata are required. Targeted refreshes cannot substitute for a full inventory. Known hidden, shared and unsupported records are excluded or block planning as appropriate. |
| Review and execution refer to different files | The immutable **This run** shortlist is shown and exported in submission order. Exclusions revise the plan and clear confirmation. A changed candidate loses its slot; another file cannot take it during the run. |
| The account or file state changes before submission | Each native request rechecks account identity, protected records and exact candidates. Missing or regressed protection blocks the run. New arrivals are outside the initial plan. |
| Another tab or changed saved report invalidates consent | A Web Lock serializes runs. Start compares the saved journal revision and payload with the one read during preview and rejects a mismatch. |
| Stop arrives while authentication or a request is pending | Stop is checked again before sending. An issued request may settle, but another Trash request must not begin. |
| A partial result is mistaken for success | Per-ID receipts separate success, failure, unknown and not-attempted files. Pending IDs are journaled before submission. Uncertain mutations are not resent automatically. |
| A temporary read omission hides a failed operation | Up to four read-only checks share a 30-second deadline. Failed and protected IDs are checked together. Only confirmed active failures become skips; unresolved or invalid evidence stops the run. |
| Rate limiting or failed storage permits unsafe continuation | HTTP 429 stops the operation. A usable deadline gates new work. Journal writes are verified; invalid, ambiguous or unwritable records block further mutation. |
| A bounded run is described as complete retention | A binding cap ends with receipts, without a full inventory recheck. Exact completion requires a new complete inventory and the expected retained count with no unresolved exceptions. |

Age-only protected files never enter the shortlist. They are checked again during full final verification, rather than refreshed before every request. Arrivals, changed files, age protection, exclusions and failures can leave more than N files retained.

## Credentials and permissions

The direct transport is confined to the same-origin session, inventory, recoverable Trash and optional native failure-folder paths listed in [SECURITY.md](../SECURITY.md). Requests reject redirects and disable caching. Credentials remain in a private client closure and are excluded from storage, reports and page messaging. Account changes stop the operation.

The manifest uses `activeTab`, `scripting` and `storage`. Its service worker only handles the explicit panel-opening keyboard command. The worker does not preview, make file-service requests, clean up files or resume operations. There is no persistent host permission, cookie access, native messaging or remote executable resources. Local preferences and journals grant no resume authority. Their rotating slots preserve the newest verified record while another slot is written and read back.

Plan and run exports can expose names, exact IDs, timestamps and outcomes. Local storage is not a private backup service; review exports before sharing them.

## Separate DOM workflows

Manual Documents cleanup uses Modified dates and exact connected row handles, with at most five files per confirmation. Its Trash check matches visible metadata and cannot establish durable identity.

The historical Library scanner uses protected-row ordering, selected-set equality, native dialog matching, bounded retries and table-health checks. Its failure handling may move unresolved files to **Deletion failures** without counting them as deleted. These controls belong to that older interface, not the current automatic Space flow.

## Remaining limits

- ChatGPT’s service and DOM are undocumented contracts. Changed fields, timestamps or controls can block the extension. The non-hidden request flag does not establish every separately locked-file boundary.
- Cursor reads are not an atomic account snapshot. Other clients can change a file after its final check and before a Trash request; the service offers no conditional-write guarantee here.
- ChatGPT and workspace policy determine recovery, project-link handling and storage quota updates. The extension never performs permanent deletion.
- If every cooldown-storage write fails, the isolated page context can retain a deadline across panel reopen or reinjection. A reload or another context can lose that fallback. No timer resumes cleanup.
- A successful fixture or packaging check is not a live-service test. [TESTING.md](../TESTING.md) separates offline, installed and historical evidence.
