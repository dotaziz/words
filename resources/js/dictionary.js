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
		const { meta, first, size } = await inflate(await bytes(12, indexSize));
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
