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

Clone or download this repository, then run the script for your system. It adds anything missing and sets up the hotkey.

| System | Command | Hotkey |
|---|---|---|
| Linux | `./scripts/install-linux.sh` | Ctrl+Alt+W |
| macOS | `./scripts/install-macos.sh` | Control+Option+W |
| Windows | `powershell -ExecutionPolicy Bypass -File scripts\install-windows.ps1` | Ctrl+Alt+W |

Add `--offline` (`-Offline` on Windows) to download the offline dictionary too, or use the button in the app later. Use `--uninstall` (`-Uninstall`) to remove everything.

So far Words has been tested only on Linux with GNOME. On Linux the hotkey is set up for GNOME, KDE Plasma and Xfce. On other desktops the script prints the command to bind yourself. macOS needs 13.3 or later for the offline dictionary.

## Develop

```bash
npm run dev     # run the app
npm test        # needs Node 22+ and uv
npm run build   # make the release downloads in dist/release/
```

To rebuild the offline dictionary, download the [Kaikki extract](https://kaikki.org/dictionary/English/kaikki.org-dictionary-English.jsonl.gz) (534 MB) and run:

```bash
uv run tools/build_dictionary.py kaikki.org-dictionary-English.jsonl.gz english.words
```

The file is a small index followed by compressed blocks of about 64 KB, so a lookup reads and unpacks only one or two of them.

A release needs the files in `dist/release/`, and `english.words` under the tag `dictionary-v1`.

## License

The app is MIT. The offline dictionary is adapted from [English Wiktionary](https://en.wiktionary.org), extracted by [Kaikki](https://kaikki.org), and is available under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).
