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
  if [ "$target" = win_x64 ]; then
    cp "bin/neutralino-$target.exe" "$dir/words.exe"
    rm -f "$out/words-$target.zip"
    (cd "$dir" && zip -qr9 "$OLDPWD/$out/words-$target.zip" .)
  else
    install -m 755 "bin/neutralino-$target" "$dir/words"
    tar -C "$dir" -czf "$out/words-$target.tar.gz" .
  fi
done
ls -l "$out" | awk 'NR > 1 { printf "%-28s %.2f MB\n", $NF, $5 / 1e6 }'
