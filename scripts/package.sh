#!/usr/bin/env bash
# Build the release downloads that the install scripts fetch, into dist/release/.
set -euo pipefail
cd "$(dirname "$0")/.."
out=dist/release
mkdir -p "$out"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
for target in linux_x64 linux_arm64 linux_armhf mac_x64 mac_arm64 win_x64; do
  dir="$tmp/$target"
  mkdir "$dir"
  cp -r resources neutralino.config.json LICENSE "$dir/"
  rm -f "$dir"/resources/js/*.d.ts
  case "$target" in linux_*) cp packaging/linux/words{-hotkey,-lookup,.desktop} "$dir/" ;; esac
  if [ "$target" = win_x64 ]; then
    cp "bin/neutralino-$target.exe" "$dir/words.exe"
    rm -f "$out/words-$target.zip"
    (cd "$dir" && zip -qr9 "$OLDPWD/$out/words-$target.zip" .)
  else
    install -m 755 "bin/neutralino-$target" "$dir/words"
    tar -C "$dir" -czf "$out/words-$target.tar.gz" .
  fi
done

# Linux packages, which need Go. They install to /usr and set up the hotkey on first open.
NFPM=github.com/goreleaser/nfpm/v2/cmd/nfpm@v2.49.2
PKG_VERSION=$(sed -n 's/^  "version": "\(.*\)",$/\1/p' neutralino.config.json)
export PKG_VERSION
rm -f "$out"/words-dictionary*.rpm "$out"/words-dictionary*.deb
for pair in x64:amd64 arm64:arm64; do
  export PKG_ARCH="${pair#*:}" PKG_BINARY="bin/neutralino-linux_${pair%:*}" PKG_RESOURCES="$tmp/linux_${pair%:*}/resources"
  for kind in rpm deb; do
    GOTOOLCHAIN=auto go run "$NFPM" package -f packaging/linux/nfpm.yaml -p "$kind" -t "$out/" >/dev/null
  done
done
ls -l "$out" | awk 'NR > 1 { printf "%-42s %.2f MB\n", $NF, $5 / 1e6 }'
