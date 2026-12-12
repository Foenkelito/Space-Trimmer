# Install Space Trimmer 0.6.5

Space Trimmer runs in Safari on macOS. Start with the temporary extension if your version of Safari offers it.

## Add a temporary extension

1. Use the source checkout’s `extension/` folder or the [0.6.5 Safari ZIP](https://github.com/Foenkelito/Space-Trimmer/releases/download/v0.6.5/Space-Trimmer-0.6.5-Safari.zip). Both have `manifest.json` at the root. Check the ZIP against the supplied checksum.
2. In **Safari → Settings → Advanced**, enable web developer features. Open **Developer → Add Temporary Extension…**, choose the ZIP or folder, and complete any authentication prompt in Safari.
3. Enable **Space Trimmer** in **Safari → Settings → Extensions**. Disable older copies and grant access on `chatgpt.com` when you use it.
4. Open [ChatGPT Space](https://chatgpt.com/space?tab=all) and go to **All → Your items**. Choose **Keep latest files**, **Open cleanup panel**, then **Preview cleanup**. [Cleanup instructions](README.md#run-a-cleanup)

Safari removes a temporary extension when it quits or after 24 hours. Add it again when needed. [Apple’s Safari extension guide](https://developer.apple.com/documentation/safariservices/running-your-safari-web-extension)

## Open the panel directly

With Space Trimmer enabled, open **Space → All → Your items** in Safari and press **⌘⇧Y** (Command–Shift–Y). This opens the cleanup panel with 50 files to keep, seven days of extra protection, five files per batch, one batch and a one-second pause. Review or change those values before choosing **Preview cleanup**. The shortcut itself does not scan or move files.

The shortcut applies only to the current **All → Your items** tab. For saved preferences, the manual Documents mode or the older Library workflow, use the toolbar popup. Keep the ChatGPT tab open during a run. [See test results for scope](TESTING.md)

## Build with Xcode

If temporary installation is unavailable, download the source archive and install full Xcode and Python 3. Node.js is needed for the complete portable test suite.

```sh
./VERIFY.command
./BUILD_SAFARI.command
```

The build helper generates and opens an Xcode project. In Xcode, select the macOS scheme and **My Mac**, choose a signing team if requested, and press **Run**. Enable the extension in Safari and open the intended ChatGPT tab. This is a local developer build. [Tested installation routes](TESTING.md)

## Update or remove the extension

Stop any active cleanup and preserve **Current report** and **Saved run log** first. When updating the same source, prefer **Reload** on the existing temporary registration in **Safari → Settings → Extensions**. A separately added copy may have its own settings, failure history and run log. Reports are not imported as retry authority.

Reload ChatGPT Space after updating, then check settings and **Saved run log** before cleanup. Remove a temporary copy in **Safari → Settings → Extensions**. Safari may require removing the containing app to uninstall an Xcode-built copy.
