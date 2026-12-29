/**
 * Words Dictionary - Neutralinojs
 * Enhanced with slide-out panels
 */

// DOM elements
const search = document.querySelector(".search-input");
const dropdown = document.querySelector(".dropdown");
const container = document.querySelector("div.container");
const menu = document.querySelector(".menu");
const historyBtn = document.querySelector(".history");
const exitBtn = document.getElementById("exit-btn");

// Side panel elements
const sidePanel = document.getElementById("side-panel");
const sidePanelTitle = document.getElementById("side-panel-title");
const sidePanelContent = document.getElementById("side-panel-content");
const sidePanelFooter = document.getElementById("side-panel-footer");
const sidePanelClose = document.querySelector(".side-panel-close");
const overlay = document.getElementById("overlay");
const recentSearchesEl = document.getElementById("recent-searches");

let currentWord = null;

// Initialize Neutralino
Neutralino.init();

const escapeHtml = (text) =>
	String(text).replace(
		/[&<>"']/g,
		(c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
	);

// ========== Offline Dictionary ==========

const DICTIONARY = {
	url: "https://github.com/dotaziz/words/releases/download/dictionary-v1/english.words",
	bytes: 48443543,
};

let offline = null; // the open dictionary, or null until it is downloaded
let downloading = false;

async function dictionaryPath() {
	const data = await Neutralino.os.getPath("data");
	return `${data}/words-dictionary/english.words`;
}

/** Open a dictionary file, refusing one whose length does not match its index. */
async function openDictionaryFile(path) {
	const { size } = await Neutralino.filesystem.getStats(path);
	const dict = await WordsDictionary.openDictionary((pos, length) =>
		Neutralino.filesystem.readBinaryFile(path, { pos, size: length }),
	);
	if (dict.bytes !== size) throw new Error("The dictionary file is incomplete");
	return dict;
}

async function loadOffline() {
	const path = await dictionaryPath();
	const exists = await Neutralino.filesystem.getStats(path).then(
		() => true,
		() => false,
	);
	if (exists) {
		try {
			offline = await openDictionaryFile(path);
		} catch (err) {
			console.error("Offline dictionary error:", err);
			showToast("The offline dictionary is damaged. Please download it again.");
		}
	}
	showOfflineState();
}

function showOfflineState(text) {
	const box = document.getElementById("offline-setup");
	const status = document.getElementById("offline-status");
	const button = document.getElementById("offline-download");
	box.hidden = Boolean(offline);
	button.disabled = downloading;
	status.textContent =
		text ||
		"Words is using the internet. Download the dictionary to look words up offline.";
}

async function downloadOffline() {
	if (downloading) return;
	downloading = true;
	showOfflineState("Starting the download...");
	const path = await dictionaryPath();
	const part = `${path}.part`;
	const progress = setInterval(async () => {
		const stats = await Neutralino.filesystem.getStats(part).catch(() => null);
		if (!stats || !downloading) return;
		const percent = Math.min(99, Math.floor((stats.size / DICTIONARY.bytes) * 100));
		showOfflineState(`Downloading: ${percent}% (${Math.round(stats.size / 1e6)} MB)`);
	}, 700);
	let message;
	try {
		await Neutralino.filesystem.createDirectory(path.replace(/\/[^/]*$/, "")).catch(() => {});
		// curl comes with macOS and Windows 10+, and the Linux installer adds it.
		const run = await Neutralino.os.execCommand(
			`curl -fsSL --retry 3 -C - -o "${part}" "${DICTIONARY.url}"`,
		);
		if (run.exitCode !== 0) throw new Error(run.stdErr.trim() || "Download failed");
		try {
			await openDictionaryFile(part);
		} catch (err) {
			await Neutralino.filesystem.remove(part).catch(() => {});
			throw err;
		}
		await Neutralino.filesystem.remove(path).catch(() => {});
		await Neutralino.filesystem.move(part, path);
		offline = await openDictionaryFile(path);
		showToast("Offline dictionary ready");
	} catch (err) {
		console.error("Download error:", err);
		message = "The download did not finish. Check your internet and try again.";
	} finally {
		clearInterval(progress);
		downloading = false;
		showOfflineState(message);
	}
}

async function setWindowIcon() {
	try {
		const config = await Neutralino.app.getConfig();
		const resourcesPath = config.cli?.resourcesPath || "/resources/";
		const result = await Neutralino.os.execCommand("pwd");
		const cwd = result.stdOut.trim();

		// Try multiple icon locations
		const iconPaths = [
			`${cwd}${resourcesPath}icon.png`,
			`${cwd}/icon.png`,
			`/usr/share/words/icon.png`,
		];

		let iconSet = false;
		for (const iconPath of iconPaths) {
			try {
				// Check if file exists
				const checkCmd = await Neutralino.os.execCommand(
					`test -f "${iconPath}" && echo "exists" || echo "missing"`,
				);
				if (checkCmd.stdOut.trim() === "exists") {
					await Neutralino.window.setIcon(iconPath);
					console.log("✓ Window icon set to:", iconPath);
					iconSet = true;
					break;
				}
			} catch (e) {
				// Try next path
			}
		}

		if (!iconSet) {
			console.warn(
				"⚠ Could not set window icon (checked paths:",
				iconPaths.join(", ") + ")",
			);
		}
	} catch (err) {
		console.error("✗ Window icon error:", err);
	}
}
setWindowIcon();

// ========== Lookup Popup ==========

// The hotkey starts the app with --lookup-word=<selected text>.
const LOOKUP_ARG = "--lookup-word=";
const lookupArg = (window.NL_ARGS || []).find((a) => a.startsWith(LOOKUP_ARG));
const isPopup = lookupArg !== undefined;

const cleanSelection = (text) => text.replace(/\s+/g, " ").trim().slice(0, 60);

async function readSelection() {
	if (NL_OS === "Linux") {
		const run = await Neutralino.os.execCommand(
			"wl-paste --primary --no-newline 2>/dev/null || xclip -o -selection primary 2>/dev/null",
		);
		return cleanSelection(run.stdOut);
	}
	return cleanSelection(await Neutralino.clipboard.readText());
}

const shellQuote = (text) => `'${text.replaceAll("'", "'\\''")}'`;

/** One line per part of speech, short enough for a notification. */
function summarize(entry) {
	return entry.meanings
		.filter((m) => m.definitions?.length)
		.slice(0, 3)
		.map((m) => {
			const text = m.definitions[0].definition;
			const short = text.length > 140 ? `${text.slice(0, 137).trimEnd()}...` : text;
			return `${m.partOfSpeech}: ${short}`;
		})
		.join("\n");
}

/** Show a notification. Resolves to true if the user clicked it (Linux only). */
async function notify(title, body) {
	if (NL_OS === "Linux") {
		// The body is markup, so escape it; "--" stops text that starts with a dash.
		const run = await Neutralino.os.execCommand(
			`timeout 60 notify-send --app-name=Words --icon=words --transient --action=default=Open -- ${shellQuote(title)} ${shellQuote(escapeHtml(body))}`,
		);
		if (run.exitCode !== 0 && run.exitCode !== 124) throw new Error(run.stdErr);
		return run.stdOut.trim() === "default";
	}
	if (NL_OS === "Darwin") {
		const run = await Neutralino.os.execCommand(
			`osascript -e 'on run argv' -e 'display notification (item 2 of argv) with title (item 1 of argv)' -e 'end run' -- ${shellQuote(title)} ${shellQuote(body)}`,
		);
		if (run.exitCode !== 0) throw new Error(run.stdErr);
		return false;
	}
	const plain = (text) => text.replace(/["'`$]/g, "\u2019");
	await Neutralino.os.showNotification(plain(title), plain(body));
	return false;
}

function notFoundText(word) {
	const similar = offline?.similar(word) ?? [];
	return similar.length ? `Not found. Did you mean ${similar.join(", ")}?` : "No definition found.";
}

/** The hotkey starts the app hidden: notify, and open the window only on a click. */
async function notifyLookup(word) {
	let open = false;
	try {
		if (!word) {
			await notify("Words", "Select a word first, then press the hotkey.");
		} else {
			const entry = (await queryWord(word)) || (await queryOnlineDictionary(word));
			if (entry) await saveToHistory(word);
			const phonetic = entry?.phonetics?.find((p) => p.text)?.text;
			const title = entry
				? [entry.display || entry.word, phonetic].filter(Boolean).join("  ")
				: word;
			open = await notify(title, entry ? summarize(entry) : notFoundText(word));
		}
	} catch (err) {
		console.error("Notification error:", err);
		open = Boolean(word); // still show the answer if notifications do not work
	}
	if (!open) return Neutralino.app.exit();
	search.value = word;
	await Neutralino.window.show();
	await Neutralino.window.focus();
	performSearch();
}

/** On Linux, add the hotkey the first time the app opens, then show the keys that are really set. */
async function setupHotkey() {
	let keys = NL_OS === "Darwin" ? ["Control", "Option", "W"] : ["Ctrl", "Alt", "W"];
	let problem = "";
	if (NL_OS === "Linux") {
		const done = await getStorage("hotkeySetUp", false);
		const run = await Neutralino.os.execCommand(`./words-hotkey ${done ? "status" : "add"}`);
		const [state, binding] = run.stdOut.trim().split("|");
		if (state === "ready") {
			keys = [...binding.matchAll(/<(\w+)>|([^<>]+)$/g)].map(([, modifier, key]) => {
				if (key) return key.length === 1 ? key.toUpperCase() : key;
				return { Control: "Ctrl", Primary: "Ctrl" }[modifier] || modifier;
			});
		} else if (state === "taken") {
			problem =
				"Ctrl+Alt+W is used by another shortcut. To choose other keys, open your keyboard settings and find \"Words: look up selection\".";
		} else if (state === "none") {
			problem = "The lookup hotkey is turned off in your keyboard settings.";
		} else if (state === "unsupported") {
			problem = "To use a hotkey, add a shortcut for the command words-lookup in your keyboard settings.";
		} else if (run.exitCode !== 127) {
			// 127: started from the source folder, which has no helper beside it
			console.error("Hotkey setup error:", run.stdErr);
			problem = "The hotkey could not be set up. Add a shortcut for words-lookup in your keyboard settings.";
		}
		if (!done && (state === "ready" || state === "taken")) await setStorage("hotkeySetUp", true);
	}
	document.getElementById("hotkey").replaceChildren(
		...keys.map((key) => {
			const kbd = document.createElement("kbd");
			kbd.textContent = key;
			return kbd;
		}),
	);
	document.getElementById("hotkey-line").hidden = Boolean(problem);
	const note = document.getElementById("hotkey-problem");
	note.textContent = problem;
	note.hidden = !problem;
}

/** Some Linux desktops, such as plain GNOME, have nowhere to show a tray icon. */
async function hasTrayArea() {
	if (NL_OS !== "Linux") return true;
	const run = await Neutralino.os.execCommand(
		"gdbus call --session --dest org.freedesktop.DBus --object-path /org/freedesktop/DBus --method org.freedesktop.DBus.NameHasOwner org.kde.StatusNotifierWatcher",
	);
	return run.stdOut.includes("true");
}

// Setup system tray
let trayReady = false;
async function setupTray() {
	try {
		const config = await Neutralino.app.getConfig();
		const resourcesPath = config.cli?.resourcesPath || "/resources/";
		const result = await Neutralino.os.execCommand("pwd");
		const cwd = result.stdOut.trim();
		const iconPath = `${cwd}${resourcesPath}icon.png`;

		await Neutralino.os.setTray({
			icon: iconPath,
			menuItems: [
				{ id: "show", text: "Show Words" },
				{ id: "lookup", text: "Lookup Selection" },
				{ id: "random", text: "Random Word" },
				{ text: "-" },
				{ id: "quit", text: "Quit" },
			],
		});
		trayReady = await hasTrayArea();
		console.log("✓ Tray icon set successfully");
	} catch (err) {
		console.warn("⚠ Tray initialization failed:", err.message);
		console.log(
			"ℹ The app will continue without a tray icon. This is normal on some systems.",
		);
		// Don't throw - app can work without tray icon
	}
}
if (!isPopup) setupTray();

// Tray events
Neutralino.events.on("trayMenuItemClicked", async (evt) => {
	switch (evt.detail.id) {
		case "show":
			await Neutralino.window.show();
			await Neutralino.window.focus();
			break;
		case "lookup":
			try {
				const word = await readSelection();
				await Neutralino.window.show();
				await Neutralino.window.focus();
				if (word) {
					search.value = word;
					performSearch();
				} else {
					showToast("Select a word first");
				}
			} catch (err) {
				console.error("Lookup error:", err);
				showToast("Could not read the selected text");
			}
			break;
		case "random":
			await Neutralino.window.show();
			await Neutralino.window.focus();
			randomWord();
			break;
		case "quit":
			Neutralino.app.exit();
			break;
	}
});

// Window close - hide to tray
Neutralino.events.on("windowClose", async () => {
	// Without a tray icon a hidden window could never be opened again.
	if (isPopup || !trayReady) return Neutralino.app.exit();
	try {
		await Neutralino.window.hide();
	} catch {
		Neutralino.app.exit();
	}
});

// ========== Storage ==========

async function getStorage(key, defaultVal = []) {
	try {
		const data = await Neutralino.storage.getData(key);
		return JSON.parse(data);
	} catch {
		return defaultVal;
	}
}

async function setStorage(key, value) {
	await Neutralino.storage.setData(key, JSON.stringify(value));
}

// ========== Settings ==========

const DEFAULT_HOTKEYS = {
	history: "h",
	bookmarks: "b",
	random: "r",
	darkmode: "d",
	stats: "s",
	quit: "q",
};

async function getSettings() {
	return await getStorage("settings", {
		darkMode: matchMedia("(prefers-color-scheme: dark)").matches,
		hotkeys: DEFAULT_HOTKEYS,
	});
}

async function getHotkeys() {
	const settings = await getSettings();
	return settings.hotkeys || DEFAULT_HOTKEYS;
}

async function saveHotkey(action, key) {
	const settings = await getSettings();
	if (!settings.hotkeys) settings.hotkeys = { ...DEFAULT_HOTKEYS };
	settings.hotkeys[action] = key.toLowerCase();
	await setStorage("settings", settings);
	showToast(`Hotkey for ${action} set to Ctrl+${key.toUpperCase()}`);
}

async function applySettings() {
	const settings = await getSettings();
	document.body.classList.toggle("dark-mode", settings.darkMode);
}
applySettings();

// ========== Statistics ==========

async function getStats() {
	return await getStorage("stats", { totalSearches: 0, uniqueWords: [] });
}

async function trackSearch(word) {
	const stats = await getStats();
	stats.totalSearches++;
	if (!stats.uniqueWords.includes(word)) {
		stats.uniqueWords.push(word);
	}
	await setStorage("stats", stats);
}

// ========== History ==========

async function getHistory() {
	return await getStorage("history");
}

async function saveToHistory(word) {
	const history = await getHistory();
	const filtered = history.filter((h) => h.word !== word);
	filtered.push({ word, time: new Date().toISOString() });
	await setStorage("history", filtered.slice(-100));
	await trackSearch(word);
	updateRecentSearches();
}

async function clearHistory() {
	await setStorage("history", []);
	showToast("History cleared");
	showHistory();
}

async function removeFromHistory(word) {
	const history = await getHistory();
	await setStorage(
		"history",
		history.filter((h) => h.word !== word),
	);
	showHistory();
}

// ========== Bookmarks ==========

async function getBookmarks() {
	return await getStorage("bookmarks");
}

async function isBookmarked(word) {
	const bookmarks = await getBookmarks();
	return bookmarks.some((b) => b.word === word);
}

async function toggleBookmark(word) {
	const bookmarks = await getBookmarks();
	const index = bookmarks.findIndex((b) => b.word === word);
	const wasBookmarked = index > -1;

	if (wasBookmarked) {
		bookmarks.splice(index, 1);
	} else {
		bookmarks.push({ word, time: new Date().toISOString() });
	}

	await setStorage("bookmarks", bookmarks);
	updateBookmarkBtn(word);
	showToast(wasBookmarked ? "Removed from bookmarks" : "Added to bookmarks");
}

async function removeBookmark(word) {
	const bookmarks = await getBookmarks();
	await setStorage(
		"bookmarks",
		bookmarks.filter((b) => b.word !== word),
	);
	showBookmarks();
}

function updateBookmarkBtn(word) {
	const btn = document.querySelector(".bookmark-word-btn");
	if (!btn) return;
	isBookmarked(word).then((bookmarked) => {
		btn.classList.toggle("bookmarked", bookmarked);
		btn.title = bookmarked ? "Remove bookmark" : "Bookmark";
		btn.setAttribute("aria-label", btn.title);
		btn.setAttribute("aria-pressed", String(bookmarked));
	});
}

// ========== Database Query ==========

async function queryWord(word) {
	try {
		return offline ? await offline.lookup(word) : null;
	} catch (err) {
		console.error("Query error:", err);
		return null;
	}
}

async function getRandomWord() {
	try {
		return offline ? await offline.random() : null;
	} catch (err) {
		console.error("Random word error:", err);
		return null;
	}
}

// ========== Wikipedia Query ==========

async function queryWikipedia(query) {
	try {
		const encodedQuery = encodeURIComponent(query.trim());
		const url = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodedQuery}`;

		const response = await fetch(url);
		if (!response.ok) {
			return null;
		}

		const data = await response.json();

		if (data.type === "disambiguation") {
			// It's a disambiguation page
			return {
				title: data.title,
				extract: data.extract,
				extract_html: data.extract_html,
				description: data.description,
				thumbnail: data.thumbnail?.source,
				isDisambiguation: true,
				url: data.content_urls?.desktop?.page,
				wikibase_item: data.wikibase_item,
				coordinates: data.coordinates,
			};
		}

		if (data.type === "standard" || data.extract) {
			return {
				title: data.title,
				displaytitle: data.displaytitle,
				extract: data.extract,
				extract_html: data.extract_html,
				description: data.description,
				thumbnail: data.thumbnail?.source,
				originalimage: data.originalimage?.source,
				lang: data.lang,
				dir: data.dir,
				timestamp: data.timestamp,
				url: data.content_urls?.desktop?.page,
				isDisambiguation: false,
				wikibase_item: data.wikibase_item,
				coordinates: data.coordinates,
			};
		}

		return null;
	} catch (err) {
		console.error("Wikipedia error:", err);
		return null;
	}
}

// ========== Toast ==========

function showToast(message) {
	let toast = document.querySelector(".toast");
	if (!toast) {
		toast = document.createElement("div");
		toast.className = "toast";
		document.body.appendChild(toast);
	}
	toast.textContent = message;
	toast.classList.add("show");
	setTimeout(() => toast.classList.remove("show"), 2000);
}

// ========== Copy ==========

function copyDefinition() {
	const dictEl = document.querySelector(".dictionary");
	if (dictEl) {
		const text = dictEl.innerText.replace(/^Show \d+ more meanings$/gm, "");
		navigator.clipboard.writeText(text).then(() => {
			showToast("Copied to clipboard");
		});
	}
}

// ========== Random Word ==========

async function randomWord() {
	const data = await getRandomWord();
	if (data && data.word) {
		search.value = data.word;
		performSearch();
	} else {
		showToast("Random words need the offline dictionary");
	}
}

// ========== Recent Searches ==========

function wordButton(word, className) {
	const button = document.createElement("button");
	button.className = className;
	button.textContent = word;
	button.addEventListener("click", () => {
		search.value = word;
		performSearch();
	});
	return button;
}

async function updateRecentSearches() {
	const recent = (await getHistory()).slice(-5).reverse();
	document.getElementById("recent").hidden = recent.length === 0;
	recentSearchesEl.replaceChildren(...recent.map((h) => wordButton(h.word, "recent-word")));
}

// ========== Start and "Not Found" Screens ==========

/** Show "start", "missing", or neither (null) while there are results. */
function showScreen(name) {
	document.getElementById("start").hidden = name !== "start";
	document.getElementById("missing").hidden = name !== "missing";
}

function showMissing(word) {
	const similar = offline?.similar(word) ?? [];
	document.getElementById("missing-title").textContent = `"${word}" was not found`;
	document.getElementById("missing-help").textContent = similar.length
		? "Did you mean one of these?"
		: "Check the spelling, or check your internet connection.";
	document
		.getElementById("missing-words")
		.replaceChildren(...similar.map((w) => wordButton(w, "word-chip")));
	showScreen("missing");
}

// ========== Suggestions ==========

const suggestionsEl = document.getElementById("suggestions");
let typed = ""; // what the reader typed, before choosing with the arrow keys
let suggestCount = 0;

function closeSuggestions() {
	suggestCount++;
	suggestionsEl.hidden = true;
	search.setAttribute("aria-expanded", "false");
	search.removeAttribute("aria-activedescendant");
}

async function updateSuggestions() {
	const current = ++suggestCount;
	typed = search.value;
	if (!offline || !typed.trim()) return closeSuggestions();
	let words = [];
	try {
		words = await offline.suggest(typed);
	} catch (err) {
		console.error("Suggestion error:", err);
	}
	if (current !== suggestCount) return; // a newer key press or a search came first
	if (!words.length) return closeSuggestions();
	const length = typed.trimStart().length;
	suggestionsEl.replaceChildren(
		...words.map((word, i) => {
			const li = document.createElement("li");
			li.id = `suggestion-${i}`;
			li.role = "option";
			li.dataset.word = word;
			const rest = document.createElement("b");
			rest.textContent = word.slice(length);
			li.append(word.slice(0, length), rest);
			return li;
		}),
	);
	suggestionsEl.hidden = false;
	search.setAttribute("aria-expanded", "true");
	search.removeAttribute("aria-activedescendant");
}

function moveSuggestion(step) {
	const items = [...suggestionsEl.children];
	const now = items.findIndex((li) => li.getAttribute("aria-selected") === "true");
	// One extra stop, -1, returns to the typed text.
	const next = ((now + 1 + step + items.length + 1) % (items.length + 1)) - 1;
	items.forEach((li, i) => li.setAttribute("aria-selected", String(i === next)));
	search.value = next < 0 ? typed : items[next].dataset.word;
	if (next < 0) search.removeAttribute("aria-activedescendant");
	else search.setAttribute("aria-activedescendant", items[next].id);
}

// mousedown, because the box losing focus would close the list before a click arrives
suggestionsEl.addEventListener("mousedown", (e) => {
	const li = e.target.closest("li");
	if (!li) return;
	e.preventDefault();
	search.value = li.dataset.word;
	performSearch();
});

// ========== Side Panel ==========

function openPanel(title) {
	sidePanelTitle.textContent = title;
	sidePanel.classList.add("active");
	overlay.classList.add("active");
}

function closePanel() {
	sidePanel.classList.remove("active");
	overlay.classList.remove("active");
}

async function showHistory() {
	openPanel("History");
	const history = await getHistory();

	if (history.length === 0) {
		sidePanelContent.innerHTML =
			'<div class="panel-empty">No history yet</div>';
		sidePanelFooter.innerHTML = "";
		return;
	}

	let html = '<ul class="panel-list">';
	for (const item of history.slice().reverse()) {
		const date = new Date(item.time).toLocaleDateString();
		html += `
      <li class="panel-item" data-word="${escapeHtml(item.word)}">
        <span class="panel-item-text">${escapeHtml(item.word)}</span>
        <span class="panel-item-time">${date}</span>
        <button class="panel-item-delete" data-word="${escapeHtml(item.word)}">&times;</button>
      </li>
    `;
	}
	html += "</ul>";
	sidePanelContent.innerHTML = html;

	sidePanelFooter.innerHTML =
		'<button class="clear-btn">Clear All History</button>';
	sidePanelFooter
		.querySelector(".clear-btn")
		.addEventListener("click", clearHistory);

	// Item clicks
	sidePanelContent.querySelectorAll(".panel-item").forEach((item) => {
		item.addEventListener("click", (e) => {
			if (e.target.classList.contains("panel-item-delete")) return;
			search.value = item.dataset.word;
			closePanel();
			performSearch();
		});
	});

	// Delete clicks
	sidePanelContent.querySelectorAll(".panel-item-delete").forEach((btn) => {
		btn.addEventListener("click", (e) => {
			e.stopPropagation();
			removeFromHistory(btn.dataset.word);
		});
	});
}

async function showBookmarks() {
	openPanel("Bookmarks");
	const bookmarks = await getBookmarks();

	if (bookmarks.length === 0) {
		sidePanelContent.innerHTML =
			'<div class="panel-empty">No bookmarks yet</div>';
		sidePanelFooter.innerHTML = "";
		return;
	}

	let html = '<ul class="panel-list">';
	for (const item of bookmarks.slice().reverse()) {
		html += `
      <li class="panel-item" data-word="${escapeHtml(item.word)}">
        <span class="panel-item-text">${escapeHtml(item.word)}</span>
        <button class="panel-item-delete" data-word="${escapeHtml(item.word)}">&times;</button>
      </li>
    `;
	}
	html += "</ul>";
	sidePanelContent.innerHTML = html;
	sidePanelFooter.innerHTML = "";

	// Item clicks
	sidePanelContent.querySelectorAll(".panel-item").forEach((item) => {
		item.addEventListener("click", (e) => {
			if (e.target.classList.contains("panel-item-delete")) return;
			search.value = item.dataset.word;
			closePanel();
			performSearch();
		});
	});

	// Delete clicks
	sidePanelContent.querySelectorAll(".panel-item-delete").forEach((btn) => {
		btn.addEventListener("click", (e) => {
			e.stopPropagation();
			removeBookmark(btn.dataset.word);
		});
	});
}

async function showStats() {
	openPanel("Statistics");
	const stats = await getStats();
	const bookmarks = await getBookmarks();
	sidePanelContent.innerHTML = `
    <dl class="stats">
      <div><dt>Searches</dt><dd>${stats.totalSearches}</dd></div>
      <div><dt>Different words</dt><dd>${stats.uniqueWords.length}</dd></div>
      <div><dt>Bookmarks</dt><dd>${bookmarks.length}</dd></div>
    </dl>
  `;
	sidePanelFooter.innerHTML = "";
}

function showAbout() {
	openPanel("About");
	sidePanelContent.innerHTML = `
    <div class="about">
      <img src="assets/icons/icon.svg" alt="" width="72" height="72" />
      <h2>Words</h2>
      <p>Version ${escapeHtml(NL_APPVERSION)}</p>
      <p>A small dictionary that works online and offline.</p>
      <p>Offline definitions come from <strong>Wiktionary</strong> (CC BY-SA 4.0), via kaikki.org.</p>
      <p>By Abdul Aziz Ali</p>
    </div>
  `;
	sidePanelFooter.innerHTML = "";
}

async function showSettings() {
	openPanel("Settings");
	const hotkeys = await getHotkeys();

	const hotkeyLabels = {
		history: "History",
		bookmarks: "Bookmarks",
		random: "Random Word",
		darkmode: "Dark Mode",
		stats: "Statistics",
		quit: "Quit App",
	};

	let html = '<div class="settings-panel">';
	html += '<h4 class="settings-section-title">In-App Shortcuts</h4>';
	html +=
		'<p class="settings-hint">Click a key and press a new letter to change.</p>';

	for (const [action, label] of Object.entries(hotkeyLabels)) {
		const key = hotkeys[action] || DEFAULT_HOTKEYS[action];
		html += `
      <div class="hotkey-row">
        <span class="hotkey-label">${label}</span>
        <span class="hotkey-combo">
          <span class="hotkey-mod">Ctrl +</span>
          <input type="text"
                 class="hotkey-input"
                 data-action="${action}"
                 value="${key.toUpperCase()}"
                 maxlength="1"
                 readonly>
        </span>
      </div>
    `;
	}

	html +=
		'<button class="reset-hotkeys-btn" onclick="resetHotkeys()">Reset to Defaults</button>';

	html += "</div>";

	sidePanelContent.innerHTML = html;
	sidePanelFooter.innerHTML = "";

	// Add click handlers for hotkey inputs
	sidePanelContent.querySelectorAll(".hotkey-input").forEach((input) => {
		input.addEventListener("click", function () {
			this.classList.add("listening");
			this.value = "...";
		});

		input.addEventListener("keydown", async function (e) {
			e.preventDefault();
			if (e.key.length === 1 && /[a-z]/i.test(e.key)) {
				const action = this.dataset.action;
				await saveHotkey(action, e.key);
				this.value = e.key.toUpperCase();
				this.classList.remove("listening");
				updateMenuShortcuts();
			}
		});

		input.addEventListener("blur", async function () {
			const hotkeys = await getHotkeys();
			this.value = (
				hotkeys[this.dataset.action] || DEFAULT_HOTKEYS[this.dataset.action]
			).toUpperCase();
			this.classList.remove("listening");
		});
	});
}

async function resetHotkeys() {
	const settings = await getSettings();
	settings.hotkeys = { ...DEFAULT_HOTKEYS };
	await setStorage("settings", settings);
	showToast("Hotkeys reset to defaults");
	showSettings();
	updateMenuShortcuts();
}

async function updateMenuShortcuts() {
	const hotkeys = await getHotkeys();
	const items = menu.querySelectorAll(".menu-item");
	items.forEach((item) => {
		const action = item.dataset.action;
		if (action && hotkeys[action]) {
			const shortcut = item.querySelector(".menu-shortcut");
			if (shortcut) {
				shortcut.textContent = `Ctrl+${hotkeys[action].toUpperCase()}`;
			}
		}
	});
}

async function toggleDarkMode() {
	const settings = await getSettings();
	settings.darkMode = !settings.darkMode;
	await setStorage("settings", settings);
	document.body.classList.toggle("dark-mode", settings.darkMode);
	showToast(settings.darkMode ? "Dark mode on" : "Dark mode off");
}

// ========== Dictionary Display ==========

const SHOWN_MEANINGS = 4;

const ICONS = {
	bookmark: '<path d="M6 3h12v18l-6-4-6 4z"/>',
	copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4V4h11v1"/>',
	sound: '<path d="M11 5 6 9H3v6h3l5 4zM15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/>',
};

function iconButton(className, label, icon, onClick) {
	const button = document.createElement("button");
	button.className = `icon-btn ${className}`;
	button.title = label;
	button.setAttribute("aria-label", label);
	button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[icon]}</svg>`;
	button.addEventListener("click", onClick);
	return button;
}

/** Keep long entries short until the reader asks for the rest. */
function collapse(list) {
	const extra = [...list.children].slice(SHOWN_MEANINGS);
	if (extra.length < 2) return null;
	for (const li of extra) li.hidden = true;
	const button = document.createElement("button");
	button.className = "more-btn";
	button.textContent = `Show ${extra.length} more meanings`;
	button.addEventListener("click", () => {
		for (const li of extra) li.hidden = false;
		button.remove();
	});
	return button;
}

function dictionary(data) {
	const dictSection = document.createElement("div");
	dictSection.classList.add("dictionary");

	// Word header
	const header = document.createElement("div");
	header.className = "word-header";

	const title = document.createElement("h2");
	title.className = "word-title-display";
	title.textContent = data.display || data.word;
	header.appendChild(title);

	const actions = document.createElement("div");
	actions.className = "word-actions";

	actions.append(
		iconButton("bookmark-word-btn", "Bookmark", "bookmark", () => toggleBookmark(data.word)),
		iconButton("copy-btn", "Copy", "copy", copyDefinition),
	);

	header.appendChild(actions);
	dictSection.appendChild(header);

	// Phonetics
	const phonetic = data.phonetics?.find((p) => p.text)?.text || data.phonetic;
	const pronunciation = document.createElement("div");
	pronunciation.className = "pronunciation";
	pronunciation.textContent = phonetic || "";
	pronunciation.append(
		iconButton("speak-btn", "Listen", "sound", () => {
			if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) {
				showToast("Text-to-speech is not available here");
				return;
			}
			const utter = new window.SpeechSynthesisUtterance(data.word);
			utter.lang = "en-US";
			window.speechSynthesis.speak(utter);
		}),
	);
	dictSection.appendChild(pronunciation);

	// Meanings
	for (const meaning of data.meanings) {
		const section = document.createElement("div");
		section.className = "meaning-section";

		const pos = document.createElement("span");
		pos.classList.add("part-of-speech");
		pos.textContent = meaning.partOfSpeech;
		section.appendChild(pos);

		const ol = document.createElement("ol");
		meaning.definitions.forEach((def) => {
			const li = document.createElement("li");

			const p = document.createElement("p");
			p.className = "definition-text";
			p.textContent = def.definition;
			li.appendChild(p);

			if (def.example) {
				const example = document.createElement("div");
				example.className = "example";
				const at = def.example.toLowerCase().indexOf(data.word.toLowerCase());
				const strong = document.createElement("strong");
				if (at < 0) {
					example.textContent = `"${def.example}"`;
				} else {
					const end = at + data.word.length;
					strong.textContent = def.example.slice(at, end);
					example.append(`"${def.example.slice(0, at)}`, strong, `${def.example.slice(end)}"`);
				}
				li.appendChild(example);
			}

			if (def.synonyms && def.synonyms.length) {
				const synDiv = document.createElement("div");
				synDiv.classList.add("synonyms");
				synDiv.innerHTML = '<span class="syn-label">Synonyms:</span> ';
				def.synonyms.slice(0, 5).forEach((syn, i) => {
					const a = document.createElement("a");
					a.textContent = syn;
					a.addEventListener("click", (e) => {
						e.preventDefault();
						search.value = syn;
						performSearch();
					});
					synDiv.appendChild(a);
					if (i < Math.min(def.synonyms.length, 5) - 1) {
						synDiv.appendChild(document.createTextNode(", "));
					}
				});
				li.appendChild(synDiv);
			}

			if (def.antonyms && def.antonyms.length) {
				const antDiv = document.createElement("div");
				antDiv.classList.add("antonyms");
				antDiv.innerHTML = '<span class="ant-label">Antonyms:</span> ';
				def.antonyms.slice(0, 5).forEach((ant, i) => {
					const a = document.createElement("a");
					a.textContent = ant;
					a.addEventListener("click", (e) => {
						e.preventDefault();
						search.value = ant;
						performSearch();
					});
					antDiv.appendChild(a);
					if (i < Math.min(def.antonyms.length, 5) - 1) {
						antDiv.appendChild(document.createTextNode(", "));
					}
				});
				li.appendChild(antDiv);
			}

			ol.appendChild(li);
		});
		section.appendChild(ol);
		const more = collapse(ol);
		if (more) section.appendChild(more);
		dictSection.appendChild(section);
	}

	setTimeout(() => updateBookmarkBtn(data.word), 0);
	return dictSection;
}

// Wikipedia result display
function wikipediaResult(data) {
	const section = document.createElement("div");
	section.className = "wikipedia-result";

	// Source badge
	const badge = document.createElement("div");
	badge.className = "source-badge wikipedia";
	badge.textContent = "Wikipedia";
	section.appendChild(badge);

	// Title
	const title = document.createElement("h2");
	title.className = "wiki-title";
	title.textContent = data.title;
	section.appendChild(title);

	// Description (subtitle)
	if (data.description) {
		const desc = document.createElement("p");
		desc.className = "wiki-description";
		desc.textContent = data.description;
		section.appendChild(desc);
	}

	// Thumbnail or Original Image
	if (data.originalimage || data.thumbnail) {
		const img = document.createElement("img");
		img.className = "wiki-thumbnail";
		img.src = data.originalimage || data.thumbnail;
		img.alt = data.title;
		img.loading = "lazy";
		section.appendChild(img);
	}

	// Plain text only: this window can run system commands, so no web HTML in it.
	if (data.extract) {
		const extract = document.createElement("p");
		extract.className = "wiki-extract";
		extract.textContent = data.extract;
		section.appendChild(extract);
	}

	// Coordinates (if available)
	if (data.coordinates) {
		const coordDiv = document.createElement("div");
		coordDiv.className = "wiki-coordinates";
		coordDiv.innerHTML = `
			<strong>Location:</strong>
			<a href="https://www.google.com/maps?q=${data.coordinates.lat},${data.coordinates.lon}"
			   target="_blank">
				${data.coordinates.lat.toFixed(4)}°, ${data.coordinates.lon.toFixed(4)}°
			</a>
		`;
		section.appendChild(coordDiv);
	}

	// Disambiguation notice
	if (data.isDisambiguation) {
		const notice = document.createElement("p");
		notice.className = "wiki-disambig";
		notice.textContent = "This term may refer to multiple topics.";
		section.appendChild(notice);
	}

	// Metadata (timestamp, language)
	if (data.timestamp || data.lang) {
		const metaDiv = document.createElement("div");
		metaDiv.className = "wiki-metadata";

		const metaParts = [];
		if (data.timestamp) {
			const date = new Date(data.timestamp);
			metaParts.push(`Last updated: ${date.toLocaleDateString()}`);
		}
		if (data.lang && data.lang !== "en") {
			metaParts.push(`Language: ${data.lang}`);
		}

		if (metaParts.length > 0) {
			metaDiv.textContent = metaParts.join(" • ");
			section.appendChild(metaDiv);
		}
	}

	// Read more link
	if (data.url) {
		const link = document.createElement("a");
		link.className = "wiki-link";
		link.href = data.url;
		link.textContent = "Read full article on Wikipedia →";
		link.target = "_blank";
		link.addEventListener("click", async (e) => {
			e.preventDefault();
			try {
				await Neutralino.os.open(data.url);
			} catch {
				window.open(data.url, "_blank");
			}
		});
		section.appendChild(link);
	}

	return section;
}

// ========== Source Tabs ==========

let currentSource = "all";

document.querySelectorAll(".source-tab").forEach((tab) => {
	tab.addEventListener("click", () => {
		// Update UI
		document
			.querySelectorAll(".source-tab")
			.forEach((t) => t.classList.remove("active"));
		tab.classList.add("active");

		// Update state
		currentSource = tab.dataset.source;

		// Rerun search if there's a query
		if (search.value.trim()) {
			performSearch();
		}
	});
});

// ========== Online Dictionary Query (Free Dictionary API) ==========

async function queryOnlineDictionary(query) {
	try {
		const encodedQuery = encodeURIComponent(query.trim());
		const url = `https://api.dictionaryapi.dev/api/v2/entries/en/${encodedQuery}`;

		const response = await fetch(url);
		if (!response.ok) return null;

		const data = await response.json();
		return Array.isArray(data) ? data[0] : null; // Use first result
	} catch (err) {
		console.error("Online Dictionary error:", err);
		return null;
	}
}

function onlineDictionaryResult(data) {
	const section = document.createElement("div");
	const badge = document.createElement("div");
	badge.className = "source-badge";
	badge.textContent = "Online dictionary";
	section.append(badge, dictionary(data));
	return section;
}

// ========== Search ==========

let searchCount = 0;

async function performSearch() {
	const word = search.value.trim();
	if (!word) return;
	const current = ++searchCount;
	closeSuggestions();
	showScreen(null);

	const place = {};
	container.replaceChildren(
		...["dictionary", "online", "wikipedia"].map((name) => {
			place[name] = document.createElement("div");
			return place[name];
		}),
	);
	const loading = document.createElement("div");
	loading.className = "loading";
	loading.textContent = "Searching...";
	container.appendChild(loading);
	window.scrollTo(0, 0);

	const wants = (source) => currentSource === "all" || currentSource === source;
	const found = new Set();
	const show = (name, result) => {
		found.add(name);
		place[name].appendChild(result);
	};

	const entry = wants("dictionary") && (await queryWord(word));
	if (entry) show("dictionary", dictionary(entry));

	const tasks = [];
	// In "All", the online dictionary fills in only for words missing offline.
	if (currentSource === "online" || (currentSource === "all" && !entry)) {
		tasks.push(
			queryOnlineDictionary(word).then((r) => r && show("online", onlineDictionaryResult(r))),
		);
	}
	if (wants("wikipedia")) {
		tasks.push(queryWikipedia(word).then((r) => r && show("wikipedia", wikipediaResult(r))));
	}
	await Promise.allSettled(tasks);
	loading.remove();

	if (current !== searchCount) return;
	if (found.size) await saveToHistory(word);
	// Wikipedia forgives misspellings, so still offer the right word above its result.
	const onlyWikipedia = currentSource === "all" && found.size === 1 && found.has("wikipedia");
	if (!found.size || (onlyWikipedia && offline?.similar(word).length)) showMissing(word);
}

// ========== Event Listeners ==========

dropdown.addEventListener("click", (e) => {
	// Choosing an item closes the menu; without this check the same click reopened it.
	if (!menu.contains(e.target)) menu.classList.toggle("active");
});
historyBtn.addEventListener("click", showHistory);
sidePanelClose.addEventListener("click", closePanel);
overlay.addEventListener("click", closePanel);

dropdown.addEventListener("blur", () => {
	setTimeout(() => menu.classList.remove("active"), 200);
});

// Menu item clicks
menu.querySelectorAll(".menu-item").forEach((item) => {
	item.addEventListener("click", (e) => {
		e.preventDefault();
		const action = item.dataset.action;
		menu.classList.remove("active");

		switch (action) {
			case "history":
				showHistory();
				break;
			case "bookmarks":
				showBookmarks();
				break;
			case "random":
				randomWord();
				break;
			case "darkmode":
				toggleDarkMode();
				break;
			case "stats":
				showStats();
				break;
			case "settings":
				showSettings();
				break;
			case "about":
				showAbout();
				break;
			case "exit":
				Neutralino.app.exit();
				break;
		}
	});
});

search.addEventListener("input", () => {
	if (!search.value) {
		searchCount++; // drop results still on their way
		container.replaceChildren();
		updateRecentSearches();
		showScreen("start");
	}
	updateSuggestions();
});
search.addEventListener("blur", closeSuggestions);
search.addEventListener("focus", () => search.select());

search.addEventListener("keydown", (e) => {
	const open = !suggestionsEl.hidden;
	if (e.key === "Enter") {
		performSearch();
	} else if (open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
		e.preventDefault();
		moveSuggestion(e.key === "ArrowDown" ? 1 : -1);
	} else if (open && e.key === "Escape") {
		e.stopPropagation(); // close only the list, not the window
		search.value = typed;
		closeSuggestions();
	}
});

// Keyboard shortcuts
document.addEventListener("keydown", async (e) => {
	if (e.ctrlKey || e.metaKey) {
		const hotkeys = await getHotkeys();
		const key = e.key.toLowerCase();

		if (key === hotkeys.history) {
			e.preventDefault();
			showHistory();
		} else if (key === hotkeys.bookmarks) {
			e.preventDefault();
			showBookmarks();
		} else if (key === hotkeys.random) {
			e.preventDefault();
			randomWord();
		} else if (key === hotkeys.darkmode) {
			e.preventDefault();
			toggleDarkMode();
		} else if (key === hotkeys.stats) {
			e.preventDefault();
			showStats();
		} else if (key === hotkeys.quit) {
			e.preventDefault();
			Neutralino.app.exit();
		}
	}
	if (e.key === "Escape") {
		if (isPopup && !sidePanel.classList.contains("active")) {
			Neutralino.app.exit();
			return;
		}
		closePanel();
		menu.classList.remove("active");
	}
});

// Initialize
async function initializeApp() {
	document
		.getElementById("offline-download")
		.addEventListener("click", downloadOffline);
	await loadOffline().catch((err) => {
		console.error("Offline dictionary error:", err);
		showOfflineState();
	});
	if (!isPopup) {
		setupHotkey().catch((err) => console.error("Hotkey setup error:", err));
	}
	updateRecentSearches();
	if (isPopup) {
		await notifyLookup(cleanSelection(lookupArg.slice(LOOKUP_ARG.length)));
	}
}

// Wait for DOM to be ready before initializing
if (document.readyState === "loading") {
	document.addEventListener("DOMContentLoaded", initializeApp);
} else {
	initializeApp();
}
