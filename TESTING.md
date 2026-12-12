# Testing Space Trimmer

## Run the checks

Run the complete portable suite with Python 3 and Node.js.

```bash
bash tools/VERIFY_PORTABLE.sh
```

It checks JavaScript syntax, runs every Python and JavaScript test, audits the extension’s permissions and request boundaries, and verifies `SHA256SUMS`. The [GitHub workflow](.github/workflows/verify.yml) runs it on Ubuntu with Python 3.12 and Node 22.

On macOS, you can also run:

```bash
./VERIFY.command
```

This uses Apple’s `osacompile` for syntax checks. When Node is available, it also runs the JavaScript tests. Set `LCLT_NODE_BIN` to choose a Node executable.

```bash
LCLT_NODE_BIN=/path/to/node ./VERIFY.command
```

Neither verifier opens Safari, signs in to ChatGPT or changes account files. The extension itself does not need Node.js or third-party packages.

## What the tests cover

| Area | Checks |
| --- | --- |
| Automatic Space cleanup | Complete inventory coverage, ordering by last recorded activity, age protection, exact exclusions and the frozen **This run** shortlist. |
| Requests and results | Account continuity, supported file metadata, batches of at most 25, exact per-file receipts, Stop during authentication or submission, and uncertain outcomes. |
| Recovery | Verified pending journals, changed interrupted-run reports, bounded read-only failure checks, HTTP 429 and cooldown storage failures. |
| Failure-folder verification | Exact accepted IDs and destination, owned active metadata, bounded folder pages, delayed visibility, current saved/report counts and Stop without resending moves. |
| Interface | Popup settings, inherited preferences, invalid input, confirmation reset, run-limit editing, resizing and preserved exclusions. |
| Manual Documents mode | Conservative Modified-date parsing, connected row handles, native selection and confirmation checks, and limited Trash metadata matching. |
| Historical Library mode | Protected rows, lazy loading, native dialogs, bounded retries, failure-folder movement and report redaction. |
| Website | Sitemap coverage, canonical URLs, sharing metadata, descriptive app data, internal links and local assets. |

JavaScript tests execute the shipped functions against synthetic services, clocks, storage and DOM fixtures. Some Python tests check source contracts rather than execute browser behavior. Passing them does not establish that ChatGPT’s current private interfaces still match those fixtures.

## Recorded 0.6.5 checks

**Installed Safari.** The exact 0.6.5 ZIP (`814df711e9fbd9587d943af75df3dce3fcaadf2ba367d7ea82cb9d4ab3cd4eaf`) installed through **Add Temporary Extension…** in Safari 18.6 on macOS 15.6.1 without Xcode. Safari identified the extension as 0.6.5 and listed current-tab access when invoked. **⌘⇧Y** opened the panel in its ready state, with no scan started. It showed 50 to keep, seven days of extra protection, one batch of five and a one-second pause. Both failed-file options were off. A read-only live preview opened, and **All records** advanced to page two. Filename and exact-ID search each found the matching record. Preserving an exact file cleared the typed phrase and kept Start disabled. Keyboard resizing changed the panel width. Editing the batch size from five to one required a fresh preview, preserved the exclusion and left Start disabled. The toolbar popup opened and exposed its preference controls. The About tab in the installed popup document showed the Website, GitHub and Ko-fi link destinations. The optional folder preflight completed with Start disabled and disclosed the existing dedicated destination. The preflight moved no files and created no folder. With retries off and on, this temporary registration showed zero tracked failures, so it could not demonstrate selection of a remembered file. Saving and reopening popup preferences remains unverified.

**Live Trash and restore.** With the same installed ZIP, **This run** showed one authorized disposable duplicate by exact ID. The run kept the 50 newest files and seven days of activity protected, with one file per batch and one batch. The report confirmed one move to Trash, with zero failed or unresolved results, and said the full inventory was not rechecked. The optional Ko-fi link appeared after completion and was absent in preview. The duplicate appeared in ChatGPT Trash and was restored there. A fresh Space search showed the restored duplicate and the untouched original.

**Offline tests.** The portable suite covers panel authorization, shortcut request boundaries, About/support gating, account-specific failure history, private-destination checks, and Stop. A synthetic 26-file run verifies accepted moves in stages after the former timeout, updates **Current report** and **Saved run log** to 26 filed and zero awaiting verification, and sends no repeat moves. Other cases cover the 30-minute deadline, HTTP 429, and preservation of unresolved evidence. The delayed-visibility scenario has no end-to-end live validation on this archive.

**Earlier installed builds.** Tests on earlier 0.6.5 builds covered About and exact retry selection using existing failure history. An earlier build sent 26 folder moves after confirmed Trash failures. A later read-only check independently found all 26 exact files in the destination, after that build had timed out. That result predates the new verifier.

## Recorded 0.6.4 checks

- **Offline:** the complete portable suite passed locally on macOS with Python 3.12 and Node 22 and 24, and on Ubuntu in GitHub Actions.
- **Synthetic browser UI:** Chromium checks with synthetic files covered resizing, viewport bounds and confirmation. Changing the run limit updated the shortlist from five to 24 files. Start stayed disabled before confirmation. The homepage and all four guides were checked at 320, 390, 768 and 1280 pixels.
- **Native packaging:** Xcode builds produced universal arm64/x86_64 apps. Embedded extension resources were compared byte-for-byte with the source commit, and local ad-hoc signatures passed strict verification. These checks do not establish installed Safari behavior or notarized distribution.
- **Installed Safari:** earlier 0.6.4 ZIPs were tested read-only in Safari 18.6 on macOS 15.6.1. Checks covered installation, current-tab access, the popup defaults, inventory, the ordered five-file shortlist, filtering, exclusions, undo and disabled Start before confirmation.

The final Safari ZIP (`0e12fd4ba38b3e062ad0d0c8c076a5611ceafd23e210c7c234c04a7f15ffbc62`) installed through **Add Temporary Extension…** in Safari 18.6 on macOS 15.6.1 without Xcode. Safari listed current-tab access. The popup and cleanup panel opened with the defaults of 50 files to keep, seven days of extra protection, five files per batch, one batch, and a one-second pause. A live read-only preview confirmed filename and exact-ID search, pagination, exact-file exclusion, and keyboard resizing. Excluding a file cleared the typed phrase. Editing the batch size from five to one required a fresh preview and kept the exclusion. **Start cleanup** stayed disabled without the authorization checkbox.

In a separate live test with the same ZIP, the frozen shortlist contained one authorized disposable non-project file. The extension reported one successful move to Trash. The file appeared in ChatGPT’s native Trash and was restored there. A subsequent active-inventory search showed the restored file and the untouched control.

## Earlier installed checks

Earlier versions were tested in Safari for bounded Trash runs, per-file outcomes and the manual Documents workflow.

Space Trimmer 0.6.2 recorded **15,371 files moved to recoverable Trash in about 90 minutes of active processing** in Safari, using batches of 25 and a one-second pause. Cleanup time varies with the inventory, connection and run limits.

The Library fixtures, including `tests/test_documents_compatibility.js`, describe the older `/library` interface. Their row, sorting and dialog checks are separate from the current Space adapter. They do not establish that those historical selectors still work on a live account.

## Checking a new build

Run the complete verifier after regenerating source checksums. Compare the packaged runtime with the source revision being tested, then check installation and preview in the target Safari version. Record the browser, artifact and actions actually tested.

A live mutation test needs authorization for specific disposable files and a separate untouched control. Constrain the test to those exact targets, inspect the outcome and verify the control. Do not retry an uncertain move. Record whether the check covered installation, preview, service receipts, or a separate check in Trash.
