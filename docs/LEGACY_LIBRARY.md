# Manual Documents and older Library workflows

For current Space cleanup across folders and file types, use **Keep latest files**. The two modes below are separate and use different rules. [Current Space instructions](../README.md#run-a-cleanup)

## Manual seven-day Documents mode in Space

Use this mode to review a small group of older documents by their **Modified** dates.

1. In Safari, open **Space → All → Your items**, select **Documents** and switch to **List view**.
2. In the Space Trimmer popup, choose **Keep last 7 days · Documents**, then **Open 7-day preview**.
3. Choose **Preview**. Review the list of up to five documents. Use **Load older files** and preview again if you need to see more entries.
4. To move the displayed files, check the authorization box and choose **Move previewed batch to Trash**.
5. Check the result in native Trash. Use **Download report** to keep a local copy of the outcome.

The preview covers only the rows loaded in the page. A date shown without a time qualifies only if the whole day is older than the cutoff. The mode leaves recent dates, unknown dates, and folders out of the batch.

The panel checks the exact row and selection controls before submitting once through the native Trash dialog. Its after-check compares filenames, sizes, and deletion times to the minute. Matching entries can support the result, but they do not prove exact file identity or that Space has no other older documents.

## Older Library interface

This workflow applies to the older `/library?tab=all` interface, including its **Documents** view. Use it only if your account still shows that interface. Current Space uses the instructions above or the automatic cleanup panel. [Installation options](../INSTALL.md)

1. In the Library, open **All** or **Documents** in **List view** with no active file search. The scanner expects **Modified**, newest first.
2. Choose **Open Library panel** in the popup. Keep the default manual start mode to review the protected files first.
3. Choose **Freeze newest N**, where N is the number from your settings. The panel loads and checks the newest file identities in the selected scope.
4. Read the declarations and enter the exact confirmation phrase. Use `DELETE OLDER FILES KEEP N` for All or `DELETE OLDER DOCUMENTS KEEP N` for Documents, replacing N with the keep count.
5. Choose **Delete one batch** or **Delete all older files in this scope**. Use **Stop after current batch** to end a repeated run. **Download JSON** saves the report locally.

The popup also supports a single authorized launch through **Open and start configured action**. Destructive start modes require fresh declarations, the exact phrase, and explicit authorization in the popup. [Legacy settings](../CONFIGURATION.md#legacy-library-settings)

The scanner protects the frozen newest files by exact identity, plus files that appear above its protected boundary under the default policy. If it cannot verify that boundary or the exact selection, it stops. When the Library confirms a recoverable deletion, it sends files to Recently deleted. After bounded retries, the scanner may attempt to move unresolved files to **Deletion failures**. Files placed there are still stored in the account. The report lists them separately.
