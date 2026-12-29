// Run: node --test tests/   (set WORDS_DICT to also check a real dictionary file)
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const zlib = require("node:zlib");
const { openDictionary } = require("../resources/js/dictionary.js");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "words-"));
test.after(() => fs.rmSync(dir, { recursive: true }));

const reader = (file) => async (pos, size) => {
	const fd = fs.openSync(file, "r");
	try {
		const b = Buffer.alloc(size);
		return b.subarray(0, fs.readSync(fd, b, 0, size, pos));
	} finally {
		fs.closeSync(fd);
	}
};

function build() {
	const entry = (word, pos, senses, more = {}) => ({ word, pos, senses, ...more });
	const rows = [
		entry("run", "verb", [{ glosses: ["To move fast."], examples: [{ text: "Near-synonyms: dash" }, { text: "Run!" }], synonyms: [{ word: "sprint" }] }],
			{ forms: [{ form: "running" }, { form: "ran" }], sounds: [{ ipa: "/ɹʌn/" }] }),
		entry("run", "noun", [{ glosses: ["Of play:", "A score."] }, { glosses: ["An act.", "A jog."] }]),
		entry("Accra", "name", [{ glosses: ["The capital of Ghana."] }]),
		entry("don't", "verb", [{ glosses: ["Do not."] }]),
		entry("𝒜", "character", [{ glosses: ["A script letter."] }]),
		entry("ﬀ", "character", [{ glosses: ["A ligature."] }]),
		entry("mouse", "noun", [{ glosses: ["A small rodent."] }], { translations: Array(9).fill({ word: "akura" }) }),
		entry("mice", "noun", [{ glosses: ["plural of mouse"], form_of: [{ word: "mouse" }] }]),
		entry("mice", "verb", [{ glosses: ["To idle."] }]),
		entry("mosue", "noun", [{ glosses: ["Misspelling of mouse."], tags: ["misspelling"], alt_of: [{ word: "mouse" }] }]),
		entry("empty", "noun", [{}]),
		entry("\u3000", "symbol", [{ glosses: ["A blank title."] }]),
	];
	for (let i = 0; i < 4000; i++) rows.push(entry(`word${i}`, "noun", [{ glosses: [`Meaning ${i} ${"x".repeat(40)}`] }]));
	const src = path.join(dir, "in.jsonl.gz");
	const out = path.join(dir, "out.words");
	fs.writeFileSync(src, zlib.gzipSync(rows.map((r) => JSON.stringify(r)).join("\n") + "\n"));
	execFileSync("uv", ["run", "-q", "--no-project", path.join(__dirname, "../tools/build_dictionary.py"), src, out]);
	return out;
}

test("a built file answers lookups", async () => {
	const file = build();
	const d = await openDictionary(reader(file));
	assert.equal(d.bytes, fs.statSync(file).size);
	const run = await d.lookup(" Run ");
	assert.equal(run.phonetics[0].text, "/ɹʌn/");
	assert.deepEqual(run.meanings.map((m) => m.partOfSpeech), ["verb", "noun"]);
	assert.deepEqual(run.meanings[0].definitions[0], { definition: "To move fast.", example: "Run!", synonyms: ["sprint"], antonyms: [] });
	assert.deepEqual(run.meanings[1].definitions.map((x) => x.definition), ["Of play: A score.", "A jog."]);
	assert.equal((await d.lookup("running")).word, "run");
	const mice = await d.lookup("mice");
	assert.deepEqual(mice.meanings.map((m) => [m.partOfSpeech, m.definitions[0].definition]), [["noun", "plural of mouse"], ["verb", "To idle."], ["mouse: noun", "A small rodent."]]);
	assert.equal((await d.lookup("mosue")).meanings[1].partOfSpeech, "mouse: noun");
	assert.equal((await d.lookup("accra")).display, "Accra");
	assert.equal((await d.lookup("don’t")).word, "don't");
	assert.ok(await d.lookup("𝒜"));
	assert.ok(await d.lookup("ﬀ"));
	for (let i = 0; i < 4000; i += 7) assert.match((await d.lookup(`word${i}`)).meanings[0].definitions[0].definition, new RegExp(`^Meaning ${i} `));
	for (const w of ["", "empty", "word4000", "zzz", "\uffff"]) assert.equal(await d.lookup(w), null);
	assert.deepEqual(await d.suggest("m"), ["mouse", "mice", "mosue"]);
	assert.deepEqual((await d.suggest("WORD12", 3)).length, 3);
	assert.ok((await d.suggest("word399", 20)).every((w) => w.startsWith("word399")));
	assert.deepEqual(await d.suggest("  "), []);
	assert.deepEqual(d.similar("muose"), ["mouse"]);
	assert.deepEqual(d.similar("acra"), ["Accra"]);
	assert.deepEqual(d.similar("zzzzzz"), []);
	assert.ok((await d.random()).meanings.length);
});

test("damaged files are refused", async () => {
	const bad = path.join(dir, "bad.words");
	fs.writeFileSync(bad, "not a dictionary at all");
	await assert.rejects(openDictionary(reader(bad)), /not a Words dictionary/);
	fs.writeFileSync(bad, "WORDS");
	await assert.rejects(openDictionary(reader(bad)), /incomplete/);
});

test("the real dictionary covers everyday words quickly", { skip: !process.env.WORDS_DICT }, async () => {
	const d = await openDictionary(reader(process.env.WORDS_DICT));
	assert.equal(d.bytes, fs.statSync(process.env.WORDS_DICT).size);
	for (const w of ["free", "running", "mice", "better", "Accra", "kente", "selfie", "I", "don't", "freemasonry"]) {
		const r = await d.lookup(w);
		assert.ok(r?.meanings[0]?.definitions[0]?.definition, w);
	}
	assert.ok((await d.lookup("recieve")).meanings.some((m) => m.partOfSpeech === "receive: verb"));
	assert.equal(d.similar("recieve")[0], "receive");
	assert.equal(d.similar("definately")[0], "definitely");
	assert.ok((await d.suggest("seren")).includes("serendipity"));
	assert.ok((await d.suggest("hap")).slice(0, 3).includes("happy"));
	assert.ok((await d.suggest("xylophonis")).length);
	const times = [];
	for (let i = 0; i < 500; i++) {
		const { word } = await d.random();
		const t = performance.now();
		assert.ok(await d.lookup(word), word);
		times.push(performance.now() - t);
	}
	console.log("median ms", times.sort((a, b) => a - b)[250].toFixed(2));
});
