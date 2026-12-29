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
KDE_DESKTOP="$DATA/applications/words-lookup.desktop"
ICON="$DATA/icons/hicolor/scalable/apps/words.svg"

GNOME_KEYS=org.gnome.settings-daemon.plugins.media-keys
GNOME_PATH=/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/words-lookup/
GNOME_KEY="$GNOME_KEYS.custom-keybinding:$GNOME_PATH"

say() { printf '%s\n' "$*"; }
have() { command -v "$1" >/dev/null 2>&1; }

gnome_ready() { have gsettings && gsettings list-schemas 2>/dev/null | grep -qx "$GNOME_KEYS"; }
on_desktop() { case ":${XDG_CURRENT_DESKTOP:-}:" in *":$1:"*) return 0 ;; *) return 1 ;; esac; }

gnome_shortcuts() { # add|remove: edit the list without touching other shortcuts
  local list
  list=$(gsettings get "$GNOME_KEYS" custom-keybindings | sed "s/^@as //; s/[][' ]//g" |
    tr ',' '\n' | grep -vxF "$GNOME_PATH" | grep . || true)
  [ "$1" = add ] && list=$(printf '%s\n%s' "$list" "$GNOME_PATH" | grep .)
  gsettings set "$GNOME_KEYS" custom-keybindings \
    "[$(printf '%s' "$list" | sed "s/.*/'&'/" | paste -sd, -)]"
}

uninstall() {
  if gnome_ready; then
    gnome_shortcuts remove
    gsettings reset-recursively "$GNOME_KEY" 2>/dev/null || true
  fi
  if have xfconf-query; then
    xfconf-query -c xfce4-keyboard-shortcuts -p '/commands/custom/<Primary><Alt>w' -r 2>/dev/null || true
  fi
  rm -rf "$APP" "$DICT"
  rm -f "$BIN/words" "$BIN/words-lookup" "$DESKTOP" "$KDE_DESKTOP" "$ICON"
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
    install -m 755 "$root/bin/neutralino-linux_$arch" "$APP/words.new"
  else
    TMP=$(mktemp -d)
    trap 'rm -rf "$TMP"' EXIT
    say "Downloading Words..."
    curl -fsSL "$RELEASE/words-linux_$arch.tar.gz" | tar -xzf - -C "$TMP"
    rm -rf "$APP/resources"
    cp -r "$TMP/resources" "$TMP/neutralino.config.json" "$APP/"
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
  cat >"$BIN/words-lookup" <<EOF
#!/usr/bin/env bash
# Look up the selected text and show its meaning in a notification.
word=\$(timeout 2 wl-paste --primary --no-newline 2>/dev/null || timeout 2 xclip -o -selection primary 2>/dev/null || true)
word=\${word//[\$'\n\t']/ }
word=\${word:0:60}
exec "$BIN/words" --window-width=500 --window-height=620 --window-hidden=true "--lookup-word=\$word"
EOF
  chmod +x "$BIN/words" "$BIN/words-lookup"
  cat >"$DESKTOP" <<EOF
[Desktop Entry]
Type=Application
Name=Words Dictionary
Comment=English dictionary, online and offline
Exec="$BIN/words"
Icon=words
Categories=Education;Dictionary;
Keywords=dictionary;words;english;definition;
EOF
  have update-desktop-database && update-desktop-database "$(dirname "$DESKTOP")" 2>/dev/null || true
}

add_hotkey() {
  if gnome_ready && { on_desktop GNOME || on_desktop Unity; }; then
    gsettings set "$GNOME_KEY" name "Words: look up selection"
    gsettings set "$GNOME_KEY" command "$BIN/words-lookup"
    gsettings set "$GNOME_KEY" binding "<Control><Alt>w"
    gnome_shortcuts add
  elif on_desktop KDE; then
    cat >"$KDE_DESKTOP" <<EOF
[Desktop Entry]
Type=Application
Name=Words: look up selection
Exec="$BIN/words-lookup"
Icon=words
NoDisplay=true
X-KDE-Shortcuts=Ctrl+Alt+W
EOF
    for k in kbuildsycoca6 kbuildsycoca5; do have $k && $k >/dev/null 2>&1 && break; done || true
  elif on_desktop XFCE && have xfconf-query; then
    xfconf-query -c xfce4-keyboard-shortcuts -p '/commands/custom/<Primary><Alt>w' -n -t string -s "$BIN/words-lookup"
  else
    say "Add a keyboard shortcut in your system settings for this command: $BIN/words-lookup"
    return
  fi
  say "Hotkey ready: select a word anywhere and press Ctrl+Alt+W."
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
