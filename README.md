# Words

A small English dictionary for Linux, macOS and Windows. Select a word in any app, press a hotkey, and its meaning appears as a notification. On Linux, click it to open the full entry.

- **Under 1 MB to download**
- **Works online straight away**, using dictionaryapi.dev and Wikipedia
- **Works offline** after an optional 48 MB download: 1.36 million words from Wiktionary
- Suggestions as you type and spelling help, with the offline dictionary
- Pronunciation, synonyms, history and bookmarks

<table>
  <tr>
    <td><img src="docs/screenshots/entry.png" width="380" alt="The entry for serendipity, with its pronunciation, meanings, an example and synonyms"></td>
    <td><img src="docs/screenshots/suggestions.png" width="380" alt="Suggestions such as serene, serenity and serendipity while typing seren"></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/start.png" width="380" alt="The start screen, which explains the hotkey and lists recent words"></td>
    <td><img src="docs/screenshots/dark.png" width="380" alt="The entry for free in dark mode"></td>
  </tr>
</table>

## Install

### Linux

1. Download the file for your system from the [latest release](https://github.com/dotaziz/words/releases/latest):
   - **Fedora**: the `.rpm` file ending in `x86_64.rpm`
   - **Ubuntu 24.04 or Debian 13, or later**: the `.deb` file ending in `amd64.deb`
   - On ARM computers, choose `aarch64.rpm` or `arm64.deb`
2. Open the file and choose Install. In a terminal, use `sudo dnf install ./words-dictionary*.rpm` or `sudo apt install ./words-dictionary*.deb`.
3. Open **Words Dictionary** once. That sets up the hotkey.

Now select a word in any app and press **Ctrl+Alt+W**. If another shortcut already uses those keys, Words leaves it alone and tells you how to choose others.

### macOS, Windows and other Linux systems

Clone or download this repository, then run the script for your system. It adds anything missing and sets up the hotkey.

| System | Command | Hotkey |
|---|---|---|
| Linux | `./scripts/install-linux.sh` | Ctrl+Alt+W |
| macOS | `./scripts/install-macos.sh` | Control+Option+W |
| Windows | `powershell -ExecutionPolicy Bypass -File scripts\install-windows.ps1` | Ctrl+Alt+W |

Add `--uninstall` (`-Uninstall` on Windows) to remove everything.

### Good to know

- To look words up offline, click **Download offline dictionary** in the app. The scripts can also do it with `--offline` (`-Offline`).
- The hotkey is set up on GNOME, KDE Plasma and Xfce. On other desktops, add a shortcut for the command `words-lookup` yourself.
- Words has been used only on Linux with GNOME so far. macOS and Windows are untested. macOS needs 13.3 or later for the offline dictionary.

## Develop

```bash
npm run dev     # run the app
npm test        # needs Node 22+ and uv
npm run build   # make the release downloads in dist/release/ (needs Go)
```

To rebuild the offline dictionary, download the [Kaikki extract](https://kaikki.org/dictionary/English/kaikki.org-dictionary-English.jsonl.gz) (534 MB) and run:

```bash
uv run tools/build_dictionary.py kaikki.org-dictionary-English.jsonl.gz english.words
```

The file is a small index followed by compressed blocks of about 64 KB, so a lookup reads and unpacks only one or two of them.

A release needs the files in `dist/release/`, and `english.words` under the tag `dictionary-v1`.

## License

The app is MIT. The offline dictionary is adapted from [English Wiktionary](https://en.wiktionary.org), extracted by [Kaikki](https://kaikki.org), and is available under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
