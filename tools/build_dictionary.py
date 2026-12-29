# /// script
# requires-python = ">=3.11"
# ///
"""Build the offline dictionary file from the Kaikki extract of English Wiktionary.

usage: uv run tools/build_dictionary.py INPUT.jsonl.gz OUTPUT.words [--limit N]

Input: https://kaikki.org/dictionary/English/kaikki.org-dictionary-English.jsonl.gz

File layout (integers are little-endian):
  8 bytes   magic "WORDSDB1"
  4 bytes   length of the packed index
  n bytes   index: raw-deflated JSON {meta, first: [first key of each block], size: [packed bytes],
            common: the most common words, best first, one per line, for suggestions}
  ...       blocks: raw-deflated JSON [[key, value], ...] sorted by key in UTF-16 order

A value is an entry [display, ipa, [[part of speech, [[definition, example, synonyms, antonyms]]]], base]
with empty trailing fields dropped, or a string: the headword that an inflected form belongs to.
"base" is set when one part of speech only says "plural of ...", "misspelling of ..." or similar;
it is that headword.
"""

import argparse
import json
import os
import re
import sqlite3
import struct
import sys
import tempfile
import unicodedata
import zlib
from concurrent.futures import ProcessPoolExecutor
from itertools import groupby, islice

BLOCK = 64 * 1024
COMMON = 60_000
NOT_SUGGESTED = {"vulgar", "offensive", "derogatory", "slur", "ethnic", "obsolete", "archaic", "misspelling"}
MAGIC = b"WORDSDB1"
POS = {"adj": "adjective", "adv": "adverb", "name": "proper noun", "intj": "interjection",
       "prep": "preposition", "conj": "conjunction", "pron": "pronoun", "det": "determiner",
       "num": "numeral", "prep_phrase": "prepositional phrase", "abbrev": "abbreviation"}
# Word lists that the extract files under examples, such as "Near-synonyms: ...".
NOT_EXAMPLE = re.compile(r"[\w\s-]*(nyms?|terms?):", re.I)
SKIP_FORMS = {"table-tags", "inflection-template", "class", "alternative", "romanization"}


def key_of(word):
    """Must match keyOf() in resources/js/dictionary.js."""
    return unicodedata.normalize("NFC", word).lower().replace("\u2019", "'").strip()


def lines(path):
    """Yield whole lines; a truncated file simply ends early."""
    d, rest = zlib.decompressobj(31), b""
    with open(path, "rb") as f:
        while chunk := f.read(1 << 20):
            parts = (rest + d.decompress(chunk)).split(b"\n")
            rest = parts.pop()
            yield from parts
    if rest and d.eof:
        yield rest


def names(items, limit=6):
    words = (i.get("word") for i in items or [])
    return list(dict.fromkeys(w for w in words if w and not w.startswith("Thesaurus:")))[:limit]


def trim(row):
    while row and not row[-1]:
        row.pop()
    return row


def convert(e):
    defs, bases = [], []
    for s in e.get("senses", []):
        gloss = s.get("glosses")
        if not gloss:
            continue
        # A sub-sense repeats its parent; keep the parent only when it introduces a list.
        lead = [g for g in gloss[:-1] if g.rstrip().endswith(":")]
        example = next((x["text"] for x in s.get("examples", []) if x.get("text")
                        and x.get("type") != "quotation" and len(x["text"]) <= 160
                        and not NOT_EXAMPLE.match(x["text"])), "")
        d = [" ".join(dict.fromkeys(lead + gloss[-1:])), example,
             names(s.get("synonyms")), names(s.get("antonyms"))]
        if d not in defs:
            defs.append(d)
        bases.append(next((key_of(b["word"]) for b in s.get("form_of", []) + s.get("alt_of", [])
                           if b.get("word")), ""))
    if not defs:
        return None
    for i, kind in ((2, "synonyms"), (3, "antonyms")):  # lists tied to no single sense
        if not any(d[i] for d in defs):
            defs[0][i] = names(e.get(kind))
    ipa = next((s["ipa"] for s in e.get("sounds", []) if s.get("ipa")), "")
    pos = e.get("pos", "")
    forms = {key_of(f["form"]) for f in e.get("forms", [])
             if f.get("form", "-").strip() not in ("", "-") and " " not in f["form"]
             and not SKIP_FORMS & set(f.get("tags", []))}
    return e["word"], ipa, POS.get(pos, pos), [trim(d) for d in defs], forms, bases[0] if all(bases) else ""


def commonness(e):
    """Wiktionary has no word frequencies, but common words have far more translations and senses."""
    senses = e.get("senses", [])
    if not senses or NOT_SUGGESTED & set(senses[0].get("tags", [])) or any(
            "slur" in s.get("tags", []) for s in senses) or all(s.get("form_of") for s in senses):
        return 0
    translations = len(e.get("translations", [])) + sum(len(s.get("translations", [])) for s in senses)
    return translations + 3 * len(senses) + 2 * len(e.get("derived", [])) ** 0.5


def parse(batch):
    entries, forms = [], []
    for line in batch:
        if line.strip() and (r := convert(e := json.loads(line))):
            word, ipa, pos, defs, fs, base = r
            k = key_of(word)
            if not k:
                continue  # a few entries are titled with only a space character
            entries.append((k, word, ipa, pos, dumps(defs), base if base != k else "", commonness(e)))
            forms += [(f, k) for f in fs if f != k]
    return entries, forms


def dumps(x):
    return json.dumps(x, ensure_ascii=False, separators=(",", ":"))


def deflate(raw):
    c = zlib.compressobj(9, zlib.DEFLATED, -15, 9)
    return c.compress(raw) + c.flush()


def batches(it, n):
    it = iter(it)
    while b := list(islice(it, n)):
        yield b


def bounded(pool, fn, items, depth):
    """Ordered parallel map holding at most `depth` results, so memory stays flat."""
    q = []
    for i in items:
        q.append(pool.submit(fn, i))
        if len(q) >= depth:
            yield q.pop(0).result()
    for f in q:
        yield f.result()


def merged(db, count, scores):
    """Yield (key, json) in key order, one entry per key."""
    rows = db.execute("SELECT k, word, ipa, pos, defs, lemma, base, score FROM t ORDER BY ord, lemma IS NOT NULL, id")
    for k, group in groupby(rows, key=lambda r: r[0]):
        group = list(group)
        real = [r for r in group if r[5] is None]
        if not real:
            count["forms"] += 1
            yield k, dumps([k, group[0][5]])
            continue
        count["words"] += 1
        meanings = {}
        for _, _, _, pos, defs, *_ in real:
            into = meanings.setdefault(pos, [])
            into += [d for d in json.loads(defs) if d not in into]
        count["definitions"] += sum(map(len, meanings.values()))
        ipa = next((r[2] for r in real if r[2]), "")
        if k[0].isalnum() and "\n" not in real[0][1]:
            scores.append((sum(r[7] for r in real), real[0][1]))
        base = next((r[6] for r in real if r[6]), "")
        yield k, dumps([k, trim([real[0][1], ipa, [[p, d] for p, d in meanings.items()], base])])


def main():
    a = argparse.ArgumentParser()
    a.add_argument("src")
    a.add_argument("out")
    a.add_argument("--limit", type=int)
    a = a.parse_args()
    if os.path.exists(a.out):
        sys.exit(f"{a.out} already exists; choose another name")
    src = lines(a.src)
    if a.limit:
        src = islice(src, a.limit)
    workers = max(1, min(6, (os.cpu_count() or 2) - 2))
    count = {"words": 0, "forms": 0, "definitions": 0}
    with tempfile.TemporaryDirectory(dir=os.path.dirname(os.path.abspath(a.out))) as tmp, \
            ProcessPoolExecutor(workers) as pool:
        db = sqlite3.connect(f"{tmp}/t.db")
        db.executescript("PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF; PRAGMA temp_store=FILE;"
                         "CREATE TABLE t(id INTEGER PRIMARY KEY, ord BLOB, k, word, ipa, pos, defs, base, score, lemma);")
        order = lambda k: k.encode("utf-16-be", "surrogatepass")
        add = "INSERT INTO t(ord, k, word, ipa, pos, defs, base, score, lemma) VALUES(?,?,?,?,?,?,?,?,?)"
        for entries, forms in bounded(pool, parse, batches(src, 1000), workers * 3):
            db.executemany(add, ((order(e[0]), *e, None) for e in entries))
            db.executemany(add, ((order(f), f, None, None, None, None, None, None, k) for f, k in forms))
        db.execute("CREATE INDEX i ON t(ord)")
        db.commit()

        first, scores = [], []

        def blocks():
            cur, size = [], 0
            for k, s in merged(db, count, scores):
                if not cur:
                    first.append(k)
                cur.append(s)
                size += len(s.encode())
                if size >= BLOCK:
                    yield ("[" + ",".join(cur) + "]").encode()
                    cur, size = [], 0
            if cur:
                yield ("[" + ",".join(cur) + "]").encode()

        sizes = []
        with open(f"{tmp}/blocks", "wb") as f:
            for b in bounded(pool, deflate, blocks(), workers * 4):
                sizes.append(f.write(b))
        db.close()
        meta = {**count, "source": "English Wiktionary via kaikki.org", "license": "CC BY-SA 4.0"}
        scores = sorted((s for s in scores if s[0] > 0), key=lambda s: (-s[0], s[1]))[:COMMON]
        common = "\n".join(word for _, word in scores)
        index = deflate(dumps({"meta": meta, "first": first, "size": sizes, "common": common}).encode())
        with open(a.out, "xb") as out, open(f"{tmp}/blocks", "rb") as f:
            out.write(MAGIC + struct.pack("<I", len(index)) + index)
            while chunk := f.read(1 << 20):
                out.write(chunk)
    print(dumps(meta), f"blocks {len(sizes)}, index {len(index) / 1e3:.0f} KB, "
          f"file {os.path.getsize(a.out) / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
