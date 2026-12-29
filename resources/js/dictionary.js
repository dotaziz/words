/**
 * Reader for the packed offline dictionary made by tools/build_dictionary.py.
 * Only the small index stays in memory; each lookup reads and unpacks one block.
 */
(function (root) {
	const MAGIC = "WORDSDB1";
	const CACHED_BLOCKS = 8;

	// Must match key_of() in tools/build_dictionary.py.
	const keyOf = (word) =>
		word.normalize("NFC").toLowerCase().replaceAll("\u2019", "'").trim();

	async function inflate(bytes) {
		const stream = new Blob([bytes])
			.stream()
			.pipeThrough(new DecompressionStream("deflate-raw"));
		return JSON.parse(await new Response(stream).text());
	}

	function toEntry(key, [display, ipa, meanings]) {
		return {
			word: key,
			display,
			phonetics: ipa ? [{ text: ipa }] : [],
			meanings: meanings.map(([partOfSpeech, definitions]) => ({
				partOfSpeech,
				definitions: definitions.map(
					([definition, example = "", synonyms = [], antonyms = []]) => ({
						definition,
						example,
						synonyms: synonyms || [],
						antonyms: antonyms || [],
					}),
				),
			})),
		};
	}

	/** Edits needed to turn a into b, counting a swap of neighbours as one. Gives up past `max`. */
	function distance(a, b, max) {
		if (Math.abs(a.length - b.length) > max) return max + 1;
		let before = [];
		let last = Array.from({ length: b.length + 1 }, (_, j) => j);
		for (let i = 1; i <= a.length; i++) {
			const row = [i];
			let best = i;
			for (let j = 1; j <= b.length; j++) {
				const same = a[i - 1] === b[j - 1];
				row[j] = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + (same ? 0 : 1));
				if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
					row[j] = Math.min(row[j], before[j - 2] + 1);
				}
				best = Math.min(best, row[j]);
			}
			if (best > max) return max + 1;
			before = last;
			last = row;
		}
		return last[b.length];
	}

	/** @param read (position, length) => Promise<ArrayBuffer | Uint8Array> */
	async function openDictionary(read) {
		const bytes = async (pos, size) => {
			const got = new Uint8Array(await read(pos, size));
			if (got.length !== size) throw new Error("The dictionary file is incomplete");
			return got;
		};
		const head = await bytes(0, 12);
		if (new TextDecoder().decode(head.subarray(0, 8)) !== MAGIC) {
			throw new Error("This is not a Words dictionary file");
		}
		const indexSize = new DataView(head.buffer, head.byteOffset).getUint32(8, true);
		const { meta, first, size, common = "" } = await inflate(await bytes(12, indexSize));
		const start = [12 + indexSize];
		for (const s of size) start.push(start.at(-1) + s);

		const cache = new Map();
		function block(i) {
			let rows = cache.get(i);
			cache.delete(i);
			if (!rows) {
				rows = bytes(start[i], size[i]).then(inflate);
				rows.catch(() => cache.delete(i));
			}
			cache.set(i, rows);
			if (cache.size > CACHED_BLOCKS) cache.delete(cache.keys().next().value);
			return rows;
		}

		/** Index of the last block whose first key is not after `key`. */
		function blockFor(key) {
			let lo = 0;
			let hi = first.length;
			while (lo < hi) {
				const mid = (lo + hi) >> 1;
				if (first[mid] <= key) lo = mid + 1;
				else hi = mid;
			}
			return lo - 1;
		}

		async function get(key) {
			const i = blockFor(key);
			if (i < 0) return undefined;
			return (await block(i)).find((row) => row[0] === key)?.[1];
		}

		let words; // [display, key] pairs, best first; made on first use
		const commonWords = () =>
			(words ||= common ? common.split("\n").map((w) => [w, keyOf(w)]) : []);

		return {
			meta,
			bytes: start.at(-1),
			/** A form such as "mice" also carries the meanings of its headword. */
			async lookup(word) {
				let key = keyOf(word);
				let value = await get(key);
				if (typeof value === "string") {
					key = value; // an inflected form points to its headword
					value = await get(key);
				}
				if (!Array.isArray(value)) return null;
				const entry = toEntry(key, value);
				const base = value[3] && (await get(value[3]));
				if (Array.isArray(base)) {
					for (const m of toEntry(value[3], base).meanings) {
						entry.meanings.push({ ...m, partOfSpeech: `${base[0]}: ${m.partOfSpeech}` });
					}
				}
				return entry;
			},
			/** Words starting with `text`: common ones first, then in alphabetical order. */
			async suggest(text, limit = 7) {
				const start = keyOf(text);
				if (!start) return [];
				const found = new Map();
				for (const [display, key] of commonWords()) {
					if (key.startsWith(start)) found.set(key, display);
					if (found.size === limit) return [...found.values()];
				}
				for (let i = Math.max(0, blockFor(start)); i < first.length; i++) {
					for (const [key, value] of await block(i)) {
						if (key < start) continue;
						if (!key.startsWith(start) || found.size === limit) return [...found.values()];
						if (Array.isArray(value) && !found.has(key)) found.set(key, value[0]);
					}
				}
				return [...found.values()];
			},
			/** Common words spelled almost like `text`, closest first. */
			similar(text, limit = 3) {
				const wanted = keyOf(text);
				if (wanted.length < 3) return [];
				const max = wanted.length < 6 ? 1 : 2;
				return commonWords()
					.map(([display, key], rank) => ({
						display,
						rank,
						far: distance(wanted, key, max) + (key[0] === wanted[0] ? 0 : 0.5),
					}))
					.filter((w) => w.far > 0 && w.far <= max + 0.5)
					.sort((a, b) => a.far - b.far || a.rank - b.rank)
					.slice(0, limit)
					.map((w) => w.display);
			},
			async random() {
				for (;;) {
					const rows = await block(Math.floor(Math.random() * first.length));
					const [key, value] = rows[Math.floor(Math.random() * rows.length)];
					if (Array.isArray(value)) return toEntry(key, value);
				}
			},
		};
	}

	root.WordsDictionary = { openDictionary, keyOf };
	if (typeof module !== "undefined") module.exports = root.WordsDictionary;
})(globalThis);
