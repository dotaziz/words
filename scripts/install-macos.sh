#!/usr/bin/env bash
# Words Dictionary: install, update or remove on macOS.
#   ./scripts/install-macos.sh              install, with the Control+Option+W hotkey
#   ./scripts/install-macos.sh --offline    also download the offline dictionary (48 MB)
#   ./scripts/install-macos.sh --uninstall  remove everything, including the hotkey
# Uses only what macOS already includes.
set -euo pipefail

RELEASE="https://github.com/dotaziz/words/releases/latest/download"
DICT_URL="https://github.com/dotaziz/words/releases/download/dictionary-v1/english.words"
APP="$HOME/Applications/Words.app"
CODE="$APP/Contents/MacOS"
SERVICE="$HOME/Library/Services/Look Up in Words.workflow"
DICT="$HOME/Library/Application Support/words-dictionary"
SERVICE_KEY='"(null) - Look Up in Words - runWorkflowAsService"'

if [ "${1:-}" = --uninstall ]; then
  rm -rf "$APP" "$SERVICE" "$DICT"
  /usr/libexec/PlistBuddy -c "Delete :NSServicesStatus:$SERVICE_KEY" "$HOME/Library/Preferences/pbs.plist" 2>/dev/null || true
  /System/Library/CoreServices/pbs -flush 2>/dev/null || true
  echo "Words has been removed."
  exit
fi
case "${1:-}" in "" | --offline) ;; *) echo "Unknown option: $1"; exit 1 ;; esac

case "$(uname -m)" in arm64) ARCH=arm64 ;; *) ARCH=x64 ;; esac
ROOT=$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")/.." 2>/dev/null && pwd || true)
if [ ! -f "$ROOT/bin/neutralino-mac_$ARCH" ]; then
  ROOT=$(mktemp -d)
  trap 'rm -rf "$ROOT"' EXIT
  echo "Downloading Words..."
  curl -fsSL "$RELEASE/words-mac_$ARCH.tar.gz" | tar -xzf - -C "$ROOT"
  mkdir "$ROOT/bin" && mv "$ROOT/words" "$ROOT/bin/neutralino-mac_$ARCH"
fi

rm -rf "$APP"
mkdir -p "$CODE" "$SERVICE/Contents"
cp -R "$ROOT/resources" "$ROOT/neutralino.config.json" "$CODE/"
install -m 755 "$ROOT/bin/neutralino-mac_$ARCH" "$CODE/words-bin"
cat >"$CODE/Words" <<'EOF'
#!/bin/bash
cd "$(dirname "$0")" && exec ./words-bin --load-dir-res --path=. "$@"
EOF
chmod +x "$CODE/Words"
cat >"$APP/Contents/Info.plist" <<'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleExecutable</key><string>Words</string>
  <key>CFBundleIdentifier</key><string>com.dotaziz.words</string>
  <key>CFBundleName</key><string>Words</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>2.0.0</string>
</dict></plist>
EOF

# A Quick Action receives the selected text from macOS, so no extra permission is needed.
cat >"$SERVICE/Contents/Info.plist" <<'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>NSServices</key><array><dict>
  <key>NSMenuItem</key><dict><key>default</key><string>Look Up in Words</string></dict>
  <key>NSMessage</key><string>runWorkflowAsService</string>
  <key>NSSendTypes</key><array><string>public.utf8-plain-text</string></array>
</dict></array></dict></plist>
EOF
cat >"$SERVICE/Contents/document.wflow" <<'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>AMApplicationVersion</key><string>2.10</string>
  <key>AMDocumentVersion</key><string>2</string>
  <key>actions</key><array><dict><key>action</key><dict>
    <key>AMAccepts</key><dict><key>Container</key><string>List</string><key>Optional</key><true/><key>Types</key><array><string>com.apple.cocoa.string</string></array></dict>
    <key>AMActionVersion</key><string>2.0.3</string>
    <key>AMProvides</key><dict><key>Container</key><string>List</string><key>Types</key><array><string>com.apple.cocoa.string</string></array></dict>
    <key>ActionBundlePath</key><string>/System/Library/Automator/Run Shell Script.action</string>
    <key>ActionName</key><string>Run Shell Script</string>
    <key>ActionParameters</key><dict>
      <key>COMMAND_STRING</key><string>export LC_ALL=en_US.UTF-8
word=$(tr '\n\t' '  ')
word=${word:0:60}
"$HOME/Applications/Words.app/Contents/MacOS/Words" --window-width=500 --window-height=620 --window-hidden=true "--lookup-word=$word" &gt;/dev/null 2&gt;&amp;1 &amp;</string>
      <key>CheckedForUserDefaultShell</key><true/>
      <key>inputMethod</key><integer>0</integer>
      <key>shell</key><string>/bin/bash</string>
      <key>source</key><string></string>
    </dict>
    <key>BundleIdentifier</key><string>com.apple.RunShellScript</string>
    <key>CFBundleVersion</key><string>2.0.3</string>
    <key>Class Name</key><string>RunShellScriptAction</string>
  </dict></dict></array>
  <key>connectors</key><dict/>
  <key>workflowMetaData</key><dict>
    <key>serviceInputTypeIdentifier</key><string>com.apple.Automator.text</string>
    <key>serviceOutputTypeIdentifier</key><string>com.apple.Automator.nothing</string>
    <key>serviceProcessesInput</key><integer>0</integer>
    <key>workflowTypeIdentifier</key><string>com.apple.Automator.servicesMenu</string>
  </dict>
</dict></plist>
EOF
# ^ is Control and ~ is Option.
defaults write pbs NSServicesStatus -dict-add "$SERVICE_KEY" \
  '{ "enabled_context_menu" = 1; "enabled_services_menu" = 1; "key_equivalent" = "^~w"; }'
/System/Library/CoreServices/pbs -flush 2>/dev/null || true

if [ "${1:-}" = --offline ]; then
  mkdir -p "$DICT"
  echo "Downloading the offline dictionary (48 MB)..."
  curl -fL --progress-bar --retry 3 -C - -o "$DICT/english.words.part" "$DICT_URL"
  mv "$DICT/english.words.part" "$DICT/english.words"
fi
echo "Words is in your Applications folder. Select a word anywhere and press Control+Option+W."
echo "If the hotkey does nothing yet, log out and back in once."
