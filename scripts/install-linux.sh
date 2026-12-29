#!/usr/bin/env bash
# Words Dictionary: install, update or remove on Linux.
#   ./scripts/install-linux.sh              install, with the Ctrl+Alt+W hotkey
#   ./scripts/install-linux.sh --offline    also download the offline dictionary (48 MB)
#   ./scripts/install-linux.sh --uninstall  remove everything, including the hotkey
set -euo pipefail

RELEASE="https://github.com/dotaziz/words/releases/latest/download"
DICT_URL="https://github.com/dotaziz/words/releases/download/dictionary-v1/english.words"
DATA="${XDG_DATA_HOME:-$HOME/.local/share}"
APP="$DATA/words"
DICT="$DATA/words-dictionary"
BIN="$HOME/.local/bin"
DESKTOP="$DATA/applications/words.desktop"
ICON="$DATA/icons/hicolor/scalable/apps/words.svg"

say() { printf '%s\n' "$*"; }
have() { command -v "$1" >/dev/null 2>&1; }

uninstall() {
  [ ! -x "$APP/words-hotkey" ] || "$APP/words-hotkey" remove >/dev/null || say "Please remove the hotkey in your keyboard settings."
  rm -rf "$APP" "$DICT"
  rm -f "$BIN/words" "$BIN/words-lookup" "$DESKTOP" "$ICON"
  say "Words has been removed."
}

install_packages() {
  local missing=() libs
  libs=$(PATH="$PATH:/sbin:/usr/sbin" ldconfig -p)
  have curl || missing+=(curl)
  have notify-send || missing+=(notify)
  grep -q 'libwebkit2gtk-4\.[01]\.so' <<<"$libs" || missing+=(webkit)
  grep -q 'libayatana-appindicator3\.so' <<<"$libs" || missing+=(tray)
  if [ -n "${WAYLAND_DISPLAY:-}" ]; then have wl-paste || missing+=(wl-clipboard)
  else have xclip || missing+=(xclip); fi
  [ ${#missing[@]} -eq 0 ] && return

  local cmd webkit tray notify=libnotify
  if have dnf; then cmd="dnf install -y" webkit=webkit2gtk4.1 tray=libayatana-appindicator-gtk3
  elif have apt-get; then cmd="apt-get install -y" webkit=libwebkit2gtk-4.1-0 tray=libayatana-appindicator3-1 notify=libnotify-bin
  elif have pacman; then cmd="pacman -S --needed --noconfirm" webkit=webkit2gtk-4.1 tray=libayatana-appindicator
  elif have zypper; then cmd="zypper --non-interactive install" webkit=libwebkit2gtk-4_1-0 tray=libayatana-appindicator3-1 notify=libnotify-tools
  else say "Please install these yourself, then run this again: ${missing[*]}"; exit 1; fi
  local packages=("${missing[@]/#webkit/$webkit}")
  packages=("${packages[@]/#tray/$tray}")
  packages=("${packages[@]/#notify/$notify}")
  say "Installing: ${packages[*]} (your password may be needed)"
  # shellcheck disable=SC2086
  if [ "$(id -u)" = 0 ]; then $cmd "${packages[@]}"; else sudo $cmd "${packages[@]}"; fi
}

copy_app() {
  local arch root
  case "$(uname -m)" in
    x86_64) arch=x64 ;;
    aarch64) arch=arm64 ;;
    armv7l) arch=armhf ;;
    *) say "Sorry, $(uname -m) computers are not supported."; exit 1 ;;
  esac
  root=$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")/.." 2>/dev/null && pwd || true)
  mkdir -p "$APP" "$BIN" "$(dirname "$DESKTOP")" "$(dirname "$ICON")"
  if [ -f "$root/bin/neutralino-linux_$arch" ] && [ -f "$root/neutralino.config.json" ]; then
    rm -rf "$APP/resources"
    cp -r "$root/resources" "$root/neutralino.config.json" "$APP/"
    cp "$root"/packaging/linux/words{-hotkey,-lookup,.desktop} "$APP/"
    install -m 755 "$root/bin/neutralino-linux_$arch" "$APP/words.new"
  else
    TMP=$(mktemp -d)
    trap 'rm -rf "$TMP"' EXIT
    say "Downloading Words..."
    curl -fsSL "$RELEASE/words-linux_$arch.tar.gz" | tar -xzf - -C "$TMP"
    rm -rf "$APP/resources"
    cp -r "$TMP/resources" "$TMP/neutralino.config.json" "$TMP"/words{-hotkey,-lookup,.desktop} "$APP/"
    install -m 755 "$TMP/words" "$APP/words.new"
  fi
  mv -f "$APP/words.new" "$APP/words" # works even while Words is open
  cp "$APP/resources/assets/icons/icon.svg" "$ICON"
}

write_launchers() {
  cat >"$BIN/words" <<EOF
#!/usr/bin/env bash
cd "$APP" && exec ./words --load-dir-res --path=. "\$@"
EOF
  install -m 755 "$APP/words-lookup" "$BIN/words-lookup"
  chmod +x "$BIN/words" "$BIN/words-lookup"
  sed "s#^Exec=.*#Exec=\"$BIN/words\"#" "$APP/words.desktop" >"$DESKTOP"
  have update-desktop-database && update-desktop-database "$(dirname "$DESKTOP")" 2>/dev/null || true
}

add_hotkey() {
  local result
  result=$("$APP/words-hotkey" add) || result=failed
  case "$result" in
    ready*) say "Hotkey ready: select a word anywhere and press it (Ctrl+Alt+W unless you changed it)." ;;
    taken*) say "Another shortcut already uses Ctrl+Alt+W. Choose other keys for Words in your keyboard settings." ;;
    *) say "Add a keyboard shortcut in your system settings for this command: $BIN/words-lookup" ;;
  esac
}

case "${1:-}" in
  --uninstall) uninstall; exit ;;
  "" | --offline) ;;
  *) say "Unknown option: $1"; exit 1 ;;
esac
install_packages
copy_app
write_launchers
add_hotkey
if [ "${1:-}" = --offline ]; then
  mkdir -p "$DICT"
  say "Downloading the offline dictionary (48 MB)..."
  curl -fL --progress-bar --retry 3 -C - -o "$DICT/english.words.part" "$DICT_URL"
  mv "$DICT/english.words.part" "$DICT/english.words"
fi
say "Words is installed. Open it from your apps menu."
