# Security

Space Trimmer can move files to recoverable Trash. Review the exact shortlist and treat run reports as private. It never empties Trash or performs permanent deletion. ChatGPT and workspace policy control recovery; a Trash move can also remove project links.

## Current automatic Space cleanup

Automatic cleanup is limited to **Space → All → Your items**. A complete observed cursor-chain inventory is required before planning. The plan protects the newest N files by last recorded activity, any files within the extra age window, and any files you exclude. It fixes the exact **This run** shortlist in submission order.

Before each native request, the runner refreshes the frozen newest files, explicit exclusions, newly protected files and that request’s candidates. Changed candidates are skipped without replacement. New arrivals are never added to the deletion plan. Age-only protected files stay outside the shortlist; their presence is checked during a full final inventory.

The panel requires a preview, its authorization checkbox, the displayed `KEEP N` phrase and a trusted **Start cleanup** action. Editing the plan clears confirmation. An origin-scoped Web Lock serializes runs, and Start rejects a saved journal revision or payload different from the one read at preview. Saved reports cannot authorize a resumed run.

### Requests and credentials

Only `extension/space_api.js` makes direct file-service requests, on the current `https://chatgpt.com` origin:

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/auth/session` | Bind the operation to the signed-in user and account. |
| POST | `/backend-api/files/library` | Read active or Trash inventory and refresh exact IDs. |
| POST | `/backend-api/files/library/files/delete-batch` | Request recoverable Trash moves for at most 25 exact files. |

Requests reject redirects and disable caching. Authentication stays in the client’s private memory; it is not logged, stored, exported or sent through page messaging. Account changes stop the client. Errors omit request headers and untrusted service details.

Inventory and targeted reads request non-hidden results. Dot-prefixed names and an affirmative hide-from-search field are also excluded. A target that becomes excluded cannot be submitted. The private flag’s relationship to every separately locked-file case is unverified; this is not a way to discover or bypass locked files. [OpenAI’s Library guidance](https://help.openai.com/en/articles/20001052-using-library-to-manage-files-in-chatgpt)

### Stop, failures and verification

**Stop** prevents another Trash request and lets an already-issued request settle. Exact receipts distinguish successes, failures, unknown outcomes and files not attempted. An uncertain mutation is never automatically resent.

A service-reported failure stays pending while the runner checks the failed identities and protected files. It can repeat missing-ID or transient-error reads up to four times within 30 seconds. Only confirmed active failures become known skips. Unresolved IDs, invalid coverage, changed scope, unsupported metadata or inconsistent protection stop the run.

HTTP 429 stops previews, rechecks and submissions. A usable `Retry-After` deadline is saved locally and gates later previews and runs. Without a usable deadline, the operation still stops; there is no timed automatic resume. If storage fails, an in-memory deadline can survive reopening the panel but may be lost after a reload or in another tab.

The pending journal is written and verified before submission. Ambiguous records or failed journal writes block further mutation. A capped run can finish with service receipts only. Exact completion requires a fresh full inventory, protected-file presence, successful-target absence, the expected keep count and no unresolved exceptions. See [TESTING.md](TESTING.md) for what has actually been tested.

## Permissions and private reports

The manifest requests only `activeTab`, `scripting` and `storage`. There is no background worker or persistent host access. Local storage holds preferences, cooldowns and run/recovery journals, never session tokens, typed confirmation text or reusable cleanup authorization.

Automatic Space reports contain exact IDs and outcomes. Frozen-plan exports also contain names and activity metadata; manual Documents reports can contain filename and date metadata. Historical Library reports default to redacted output. Check every export and screenshot before sharing it.

## Manual Documents mode

The seven-day Documents workflow uses currently loaded List rows rather than a full inventory. It binds a preview to connected row and checkbox handles and unchanged Modified/name/size metadata. Rows with unknown dates are ineligible. Remounted selected rows, extra selections, scope changes and an incorrect selection count block submission.

A batch contains at most five files. It uses the native Delete control and a newly opened recoverable-Trash confirmation once, without automatic confirmation retries. It may then look for matching names, sizes and recent Deleted times in Trash. Those observations cannot prove durable file identity, and its reports do not claim verified completion. The adapter does not move folders, restore files or invoke permanent deletion.

## Historical Library mode

The older `/library` scanner uses a separate DOM workflow and authorization scheme. The initial freeze requires a stable, ordered list and an independent recheck of the exact file IDs. During a run, the same IDs stay protected even if they change order. By default, the scanner also protects any files through the last of those IDs in the current list. With the strict arrivals setting, additional rows in that range stop the run. The scanner stops if it cannot find every frozen ID. An empty or unmounted table is not deletion evidence.

It can select exact rows, use the native Delete and confirmation controls, retry with **Try again** within the configured limit, and dismiss a confirmation dialog it opened. When configured failure handling is reached, it can make one native Move attempt for exact unresolved files into **Deletion failures**. A Move is recorded separately and is never counted as deletion. See [the historical Library guide](docs/LEGACY_LIBRARY.md).

Automatic destructive startup in this older mode requires fresh declarations, a typed phrase and a one-time launch authorization that expires after two minutes. It cannot resume from a saved preference or in the background.

## Reporting a problem

For a security concern, open **Security → Advisories → Report a vulnerability** when GitHub’s private reporting form is enabled. GitHub offers this form only after the repository is public and the maintainer enables it. If you already have a private way to reach the maintainer, use it. Keep vulnerability details, session tokens, raw plans, exact file IDs, private filenames, and document screenshots out of public issues. [GitHub Security Advisories](https://github.com/Foenkelito/Space-Trimmer/security/advisories)

For ordinary bugs, include the version, settings, status, and counts using synthetic examples. [GitHub Issues](https://github.com/Foenkelito/Space-Trimmer/issues)
