#!/usr/bin/env node
"use strict";
/* =====================================================================
   SPELLBOMB — word bank builder (dev-time tool, not a runtime dependency)

   Regenerates the "normal" category in words.js from real, licensed data
   instead of hand-typed arrays. Run it again any time you want to re-derive
   the bank against fresher source data or different filtering rules — it is
   fully reproducible from the three public sources below, none of which are
   committed to this repo (they're pulled at build time and discarded).

   SOURCES (all fetched fresh each run, none vendored into the repo):
     1. Frequency ranking — hermitdave/FrequencyWords en_50k.txt (MIT).
        OpenSubtitles-derived word frequency, used ONLY to rank and shelve
        difficulty; https://github.com/hermitdave/FrequencyWords
     2. Dictionary legitimacy — Princeton WordNet, via the `wordnet-db` npm
        package (MIT-packaged redistribution of WordNet's own permissive
        license), INTERSECTED with sindresorhus/word-list (MIT — a curated
        English wordlist that already filters out proper nouns and slurs).
        WordNet alone still lets plenty of proper nouns through (it catalogs
        "aberdeen", "hughes", "korea", "klein" as regular headwords with no
        capitalization signal once lowercased) — requiring BOTH lists is what
        actually keeps names and places out of the generic "normal" pack, in
        line with keeping proper nouns inside their own labeled theme packs.
        WordNet is also the source of each word's short definition, using its
        FIRST (= most frequent, by WordNet's own sense-ordering convention)
        synset per word — not just whichever synset happens to scan first.
     3. Homophone fairness — the CMU Pronouncing Dictionary (cmusphinx/cmudict,
        Carnegie Mellon, permissive BSD-style license). Two candidate words
        that share an EXACT phoneme sequence (e.g. bare/bear) are, by
        definition, indistinguishable when read aloud by this game's TTS —
        keeping both would make the round unwinnable by design. Only the
        higher-frequency member of any such cluster survives.

   Output: prints a ready-to-paste `normal` category object (shelves 1-5) to
   stdout. words.js is edited by hand from that output, not overwritten
   automatically — the other 15 categories are untouched by this script.
   ===================================================================== */
const fs = require("fs");
const path = require("path");
const https = require("https");

const FREQ_URL = "https://raw.githubusercontent.com/hermitdave/FrequencyWords/master/content/2018/en/en_50k.txt";
const CMUDICT_URL = "https://raw.githubusercontent.com/cmusphinx/cmudict/master/cmudict.dict";

function fetch(url) {
  return new Promise((resolve, reject) => {
    https.get(url, res => {
      if (res.statusCode !== 200) return reject(new Error(`${url} -> HTTP ${res.statusCode}`));
      let data = "";
      res.on("data", c => data += c);
      res.on("end", () => resolve(data));
    }).on("error", reject);
  });
}

// Words already in the shipped bank, ANY category/shelf — never re-add one
// of these under a new shelf number in "normal".
function existingWords() {
  const { WORDS } = require("../words.js");
  const set = new Set();
  for (const cat of Object.values(WORDS)) for (const shelf of Object.values(cat)) for (const w of shelf) set.add(w);
  return set;
}

// Load every single-word lemma (no underscores = no multi-word phrases) from
// WordNet's index files, INTERSECTED with word-list (proper-noun filter),
// plus a short definition for each surviving word using its FIRST — i.e.
// most frequent, per WordNet's documented sense-ordering — synset gloss.
function loadWordNet() {
  const dictDir = path.join(__dirname, "..", "node_modules", "wordnet-db", "dict");
  // word-list's package.json "exports" only exposes index.js (ESM, whose
  // export is just this same path) — go straight to the known layout instead.
  const wordListTxt = path.join(__dirname, "..", "node_modules", "word-list", "words.txt");
  const curated = new Set(fs.readFileSync(wordListTxt, "utf8").split("\n").filter(Boolean));
  const lemmas = new Set();
  const firstOffset = new Map(); // word -> { pos, offset } of its most-frequent sense
  const POS_PRIORITY = ["noun", "verb", "adj", "adv"];
  for (const pos of POS_PRIORITY) {
    const indexPath = path.join(dictDir, "index." + pos);
    if (!fs.existsSync(indexPath)) continue;
    for (const line of fs.readFileSync(indexPath, "utf8").split("\n")) {
      if (!line || line.startsWith(" ")) continue;
      const fields = line.trim().split(/\s+/);
      const word = fields[0];
      if (!word || word.includes("_") || !/^[a-z]+$/.test(word)) continue;
      if (!curated.has(word)) continue; // must ALSO be in the proper-noun-filtered curated list
      lemmas.add(word);
      if (!firstOffset.has(word)) {
        // index.<pos> layout: lemma pos synset_cnt p_cnt [ptr_symbol x p_cnt] sense_cnt tagsense_cnt offset...
        const pCnt = parseInt(fields[3], 10);
        const offsetsStart = 4 + pCnt + 2;
        const offset = fields[offsetsStart];
        if (offset) firstOffset.set(word, { pos, offset });
      }
    }
  }
  // Pull the gloss for exactly the (pos, offset) each word's most-frequent sense points to.
  const glossByPosOffset = new Map(); // "pos:offset" -> firstClause
  const needed = new Map(); // pos -> Set(offset)
  for (const { pos, offset } of firstOffset.values()) {
    if (!needed.has(pos)) needed.set(pos, new Set());
    needed.get(pos).add(offset);
  }
  for (const pos of POS_PRIORITY) {
    const want = needed.get(pos);
    if (!want || !want.size) continue;
    const dataPath = path.join(dictDir, "data." + pos);
    if (!fs.existsSync(dataPath)) continue;
    for (const line of fs.readFileSync(dataPath, "utf8").split("\n")) {
      if (!line || line.startsWith(" ") || !line.includes("|")) continue;
      const offset = line.slice(0, 8);
      if (!want.has(offset)) continue;
      const glossPart = line.slice(line.indexOf("|") + 1).trim();
      const firstClause = glossPart.split(" ; ")[0].trim().replace(/\.$/, "");
      glossByPosOffset.set(pos + ":" + offset, firstClause);
    }
  }
  const defs = new Map();
  for (const [word, { pos, offset }] of firstOffset) {
    const gloss = glossByPosOffset.get(pos + ":" + offset);
    if (gloss && gloss.length >= 8 && gloss.length <= 90) defs.set(word, gloss);
  }
  return { lemmas, defs };
}

// word -> ARPAbet phoneme string (stress digits kept — "bare"/"bear" match
// exactly INCLUDING stress, which is what makes them truly indistinguishable
// when spoken; a coarser match without stress would over-filter).
function loadPronunciations(raw) {
  const pron = new Map();
  for (const line of raw.split("\n")) {
    if (!line || line.startsWith(";;;")) continue;
    const sp = line.indexOf(" ");
    if (sp === -1) continue;
    let word = line.slice(0, sp);
    if (/\(\d\)$/.test(word)) continue; // alternate pronunciation entries (word(2)) — keep only the primary
    if (!/^[a-z]+$/.test(word)) continue;
    pron.set(word, line.slice(sp + 1).trim());
  }
  return pron;
}

(async () => {
  console.error("Fetching frequency list…");
  const freqRaw = await fetch(FREQ_URL);
  console.error("Fetching CMU pronouncing dictionary…");
  const cmuRaw = await fetch(CMUDICT_URL);
  console.error("Loading WordNet (local, via node_modules/wordnet-db)…");
  const { lemmas, defs } = loadWordNet();
  const pron = loadPronunciations(cmuRaw);
  const already = existingWords();

  const freqLines = freqRaw.split("\n").filter(Boolean);
  const ranked = []; // { word, rank }
  freqLines.forEach((line, idx) => {
    const word = line.split(" ")[0];
    if (!/^[a-z]+$/.test(word)) return;               // no apostrophes/digits/punctuation
    if (word.length < 3 || word.length > 14) return;    // spelling-game-shaped lengths
    if (!lemmas.has(word)) return;                       // must be a real WordNet dictionary word
    if (already.has(word)) return;                        // never duplicate what's already shipped
    ranked.push({ word, rank: idx });
  });
  console.error(`Frequency×WordNet candidates: ${ranked.length}`);

  // Homophone fairness: group candidates (plus their close frequency
  // neighbors from the FULL cmudict, not just candidates) by exact phoneme
  // string; if a candidate shares its pronunciation with any other real
  // dictionary word, keep only the single highest-frequency spelling.
  const byPhoneme = new Map();
  for (const { word, rank } of ranked) {
    const p = pron.get(word);
    if (!p) continue; // no known pronunciation — safe to keep, TTS will just do its best
    if (!byPhoneme.has(p)) byPhoneme.set(p, []);
    byPhoneme.get(p).push({ word, rank });
  }
  const dropped = new Set();
  for (const group of byPhoneme.values()) {
    if (group.length < 2) continue;
    group.sort((a, b) => a.rank - b.rank);
    for (let i = 1; i < group.length; i++) dropped.add(group[i].word); // keep [0] (most common), drop the rest
  }
  const final = ranked.filter(r => !dropped.has(r.word));
  console.error(`After homophone-cluster dedup: ${final.length} (dropped ${dropped.size} ambiguous-when-spoken duplicates)`);

  // Shelve by frequency-rank quintile, mirroring the existing 1(common)-5(rare) scale.
  // Shelf 5 is left EMPTY on purpose, matching the existing hand-authored packs
  // that reserve shelf 5 for a tiny "special/evil" garnish, not bulk content.
  // Rank ceiling: beyond ~28k a subtitle-frequency corpus is dominated by
  // increasingly informal/marginal entries even after the WordNet filter —
  // cut the tail rather than let shelf 4 become a dumping ground for it.
  const RANK_CEILING = 28000;
  const SHELF_CAPS = { 1: 99999, 2: 99999, 3: 99999, 4: 7000 };
  const shelves = { 1: [], 2: [], 3: [], 4: [] };
  const boundaries = [0, 1200, 4000, 12000, RANK_CEILING];
  for (const { word, rank } of final) {
    if (rank >= RANK_CEILING) continue;
    let shelf = 4;
    if (rank < boundaries[1]) shelf = 1;
    else if (rank < boundaries[2]) shelf = 2;
    else if (rank < boundaries[3]) shelf = 3;
    if (shelves[shelf].length < SHELF_CAPS[shelf]) shelves[shelf].push(word);
  }
  for (const k of Object.keys(shelves)) shelves[k].sort();

  console.error(`\nShelf sizes: 1=${shelves[1].length} 2=${shelves[2].length} 3=${shelves[3].length} 4=${shelves[4].length}`);
  console.error(`Total new "normal" words: ${shelves[1].length + shelves[2].length + shelves[3].length + shelves[4].length}`);

  // Definitions for the post-round "what did that mean" reveal cover the
  // WHOLE bank — every word already shipped in words.js PLUS every word this
  // run is about to add — not just the new ones. Lookup only requires a
  // WordNet entry (the word-list proper-noun filter doesn't apply here: it's
  // fine to define "dog", it's just not fine to ADD "aberdeen" as a spelling
  // word). Doesn't require re-deriving loadWordNet's whole first-sense index —
  // reuse the same `defs` map, which already covers every WordNet lemma.
  const wholeBank = new Set([...already, ...final.map(r => r.word)]);
  const defsOut = {};
  for (const word of wholeBank) if (defs.has(word)) defsOut[word] = defs.get(word);
  console.error(`Definitions covering the WHOLE bank (existing + new): ${Object.keys(defsOut).length} of ${wholeBank.size} words\n`);

  fs.writeFileSync(path.join(__dirname, "_wordbank-shelves.json"), JSON.stringify(shelves));
  fs.writeFileSync(path.join(__dirname, "_wordbank-defs.json"), JSON.stringify(defsOut));
  console.error("Wrote scripts/_wordbank-shelves.json and scripts/_wordbank-defs.json (gitignored scratch files).");
})().catch(e => { console.error(e); process.exit(1); });
