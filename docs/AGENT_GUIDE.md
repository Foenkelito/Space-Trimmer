# Use Space Trimmer with an AI agent

Use this guide if you can operate Safari on the user’s Mac and they ask you to help clean up ChatGPT Space. Identify the account or workspace, what to keep, any individual exclusions, and the maximum number of files to move. A request to install or preview ends there. If the requested scope is unclear or the user wants to approve the shortlist first, show them **This run** and wait before moving files.

## Set retention

Choose **Keep latest files** in the Safari popup on **Space → All → Your items**. In the cleanup panel, use **Keep latest** and **Also preserve files active within … days**.

| Request | Settings |
| --- | --- |
| Keep the newest 200 files and protect the last 10 days | Set **Keep latest** to `200` and the age window to `10`. Either rule can protect a file. |
| Keep only the newest 200 files | Set **Keep latest** to `200` and enter `0` for the age window. |
| Protect the last 10 days without a separate keep count | Set **Keep latest** to `1` and the age window to `10`. Tell the user this also keeps the newest file if it is older than 10 days. |

A file’s last recorded activity is the most recent time ChatGPT provides for its creation, upload, modification, processing, or use. Set **Files per batch**, **Maximum batches**, and **Pause (seconds)** under **Run limits**. For example, 25 files per batch with a one-batch cap allows up to 25 moves. `0` maximum batches removes the cap. Use it when the user requests the full reviewed shortlist. [Setting ranges and defaults](../CONFIGURATION.md)

## Preview, confirm, and check the result

1. Reuse an installed copy when possible. Otherwise use the extension-only ZIP from [GitHub Releases](https://github.com/Foenkelito/Space-Trimmer/releases) or the `extension/` folder from a trusted checkout. Check the supplied checksum and leave any required Safari or macOS authorization to the user. [Installation guide](../INSTALL.md)
2. Use the user’s signed-in Safari session and confirm the intended account or workspace. Choose **Open cleanup panel**, enter the settings, then choose **Preview cleanup**. If the preview flags a previous run, inspect **Download the run log from this preview** before acknowledging it.
3. Under **Inspect the complete frozen plan**, choose **This run**. Use **Preserve this exact file** for exceptions and check the revised list. Search only changes the display. **Edit limit** requires a new preview. For a long shortlist, **Export frozen plan** lists the exact IDs in `runTargetIds`. Keep that export private because it contains names, activity dates, and IDs.
4. Once authorized to move the reviewed files, check the panel’s authorization box, enter the displayed `KEEP N` phrase, and choose **Start cleanup**. Use Safari’s regular controls. If you cannot complete a required step, ask the user to do it. Keep the ChatGPT tab open and active. Use **Stop** on request. An already-sent request can finish.
5. Check **Current report** or **Saved run log**. Report confirmed moves, skips, failures, and unresolved items separately. A capped run may finish without rechecking the full inventory. For **Needs review** or a changed run log, check the evidence before previewing again. If ChatGPT applies a rate limit, wait before continuing and follow any displayed retry time. Start again with a fresh preview.

If the user asks for copies of files, use ChatGPT’s own Download controls where available and verify the downloads before moving those files. Space Trimmer leaves Trash intact. [OpenAI’s file management guide](https://help.openai.com/en/articles/20001052-using-library-to-manage-files-in-chatgpt)

## About the project

Space Trimmer is free, independent software under the [MIT License](../LICENSE). The developer accepts optional support on [Ko-fi](https://ko-fi.com/foenkelito).
