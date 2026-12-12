# Install Space Trimmer 0.6.4

Space Trimmer runs in Safari on macOS. Start with the temporary extension if your version of Safari offers it.

## Add a temporary extension

1. Use the source checkout’s `extension/` folder or the **Safari ZIP** from [GitHub Releases](https://github.com/Foenkelito/Space-Trimmer/releases) when available. Both have `manifest.json` at the root. Check the ZIP against the supplied checksum.
2. In **Safari → Settings → Advanced**, enable web developer features. Open **Developer → Add Temporary Extension…**, choose the ZIP or folder, and complete any authentication prompt in Safari.
3. Enable **Space Trimmer** in **Safari → Settings → Extensions**. Disable older copies and grant access on `chatgpt.com` when you use it.
4. Open [ChatGPT Space](https://chatgpt.com/space?tab=all) and go to **All → Your items**. Choose **Keep latest files**, **Open cleanup panel**, then **Preview cleanup**. [Cleanup instructions](README.md#run-a-cleanup)

Safari removes a temporary extension when it quits or after 24 hours. Add it again when needed. [Apple’s Safari extension guide](https://developer.apple.com/documentation/safariservices/running-your-safari-web-extension)

## Open the panel directly in the 0.6.5 candidate

With the candidate enabled, open **Space → All → Your items** in Safari and press **⌘⇧Y** (Command–Shift–Y). This opens the cleanup panel with 50 files to keep, seven days of extra protection, five files per batch, one batch and a one-second pause. Review or change those values before choosing **Preview cleanup**. The shortcut itself does not scan or move files.

The shortcut applies only to the current **All → Your items** tab. For saved preferences, the manual Documents mode or the older Library workflow, use the toolbar popup. Keep the ChatGPT tab open during a run. [Candidate test status](TESTING.md#065-candidate)

## Build with Xcode

If temporary installation is unavailable, download the source archive and install full Xcode and Python 3. Node.js is needed for the complete portable test suite.

```sh
./VERIFY.command
./BUILD_SAFARI.command
```

The build helper generates and opens an Xcode project. In Xcode, select the macOS scheme and **My Mac**, choose a signing team if requested, and press **Run**. Enable the extension in Safari and open the intended ChatGPT tab. This is a local developer build. [Tested installation routes](TESTING.md)

## Update or remove the extension

Stop any active cleanup and save its report first. Disable the old copy, load the replacement, then reload ChatGPT Space and check your settings. Remove a temporary copy in **Safari → Settings → Extensions**. Safari may require removing the containing app to uninstall an Xcode-built copy.
