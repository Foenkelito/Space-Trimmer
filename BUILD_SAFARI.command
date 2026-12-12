#!/bin/bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
SOURCE="$ROOT/extension"
WELCOME_RESOURCES="$ROOT/packaging/macos/Resources"
BUILD_ROOT="$ROOT/build"
APP_NAME="Local ChatGPT Library Trimmer Configurable Delete v044 Native Retry Recovery"
BUNDLE_ID="local.chatgpt.librarytrimmer.configurabledelete.v044.nativeretryrecovery"
STAMP="$(date +%Y%m%d_%H%M%S)"
PROJECT_LOCATION="$BUILD_ROOT/SafariProject_$STAMP"

printf '\nSpace Trimmer v0.6.5\n'
printf 'Safari 18.6 Xcode-project generator (it does not compile or register the extension)\n\n'

if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "ERROR: This build helper must run on macOS."
  exit 1
fi

if ! command -v xcrun >/dev/null 2>&1; then
  echo "ERROR: xcrun is unavailable. Install Xcode from Apple, then retry."
  exit 1
fi

if ! xcrun --find safari-web-extension-converter >/dev/null 2>&1; then
  cat <<'MSG'
ERROR: safari-web-extension-converter was not found.

Install the full Xcode application. If Xcode is already installed, run:
  sudo xcode-select -s /Applications/Xcode.app/Contents/Developer
  sudo xcodebuild -runFirstLaunch

Then rerun this file.
MSG
  exit 1
fi

"$ROOT/VERIFY.command"
for resource in Base.lproj/Main.html Style.css Script.js; do
  if [[ ! -f "$WELCOME_RESOURCES/$resource" ]]; then
    echo "ERROR: Missing native welcome resource: $WELCOME_RESOURCES/$resource"
    exit 1
  fi
done
mkdir -p "$PROJECT_LOCATION"

HELP_TEXT="$(xcrun safari-web-extension-converter --help 2>&1 || true)"
ARGS=(
  "$SOURCE"
  --project-location "$PROJECT_LOCATION"
  --app-name "$APP_NAME"
  --bundle-identifier "$BUNDLE_ID"
  --macos-only
  --swift
)

for option in --copy-resources --no-open --no-prompt --force; do
  if grep -q -- "$option" <<<"$HELP_TEXT"; then
    ARGS+=("$option")
  fi
done

echo
echo "Generating a fresh macOS Safari Web Extension project at:"
echo "  $PROJECT_LOCATION"
echo
xcrun safari-web-extension-converter "${ARGS[@]}"

PROJECT="$(find "$PROJECT_LOCATION" -name '*.xcodeproj' -type d -print -quit)"
if [[ -z "$PROJECT" ]]; then
  echo "ERROR: Conversion finished but no .xcodeproj was found."
  exit 1
fi

APP_RESOURCES="$(dirname "$PROJECT")/$APP_NAME/Resources"
if [[ ! -d "$APP_RESOURCES" ]]; then
  echo "ERROR: The generated app's Resources directory was not found: $APP_RESOURCES"
  exit 1
fi
mkdir -p "$APP_RESOURCES/Base.lproj"
cp "$WELCOME_RESOURCES/Base.lproj/Main.html" "$APP_RESOURCES/Base.lproj/Main.html"
cp "$WELCOME_RESOURCES/Style.css" "$APP_RESOURCES/Style.css"
cp "$WELCOME_RESOURCES/Script.js" "$APP_RESOURCES/Script.js"
python3 "$ROOT/tools/configure_macos_project.py" "$PROJECT"

cat <<MSG

PROJECT GENERATED — NOT YET BUILT OR REGISTERED
  $PROJECT

This command stops after project generation. In Xcode:
  1. Select the macOS scheme and destination “My Mac”.
  2. In Signing & Capabilities, select your Personal Team if Xcode requests it.
  3. Press Run.
  4. Open Safari > Settings > Extensions and enable the extension.
  5. Grant access only when using it on chatgpt.com.

Space Trimmer v0.6.5 opens in preview only. Your items > All supports keeping
the newest N files by latest available activity, including files inside folders.
Build and review the full inventory before authorizing automatic cleanup.
Files move to recoverable Trash; permanent deletion is excluded.
The manual seven-day Documents mode and older Library workflow remain separate.
Native welcome resources were copied from packaging/macos/Resources.
MSG

open "$PROJECT"
