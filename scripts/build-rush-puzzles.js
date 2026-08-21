"use strict";
/* ============================================================================
   BUILD THE WORD RUSH PUZZLE BOOK   →  lib/rush-puzzles.js

   Word Rush is a 60-second honeycomb race: seven letters, every answer STARTS
   with the centre one, find as many words as you can. That format lives or dies
   on the quality of its puzzles, and "quality" here is a very specific thing:

     · the answer list must be words people ACTUALLY KNOW. A honeycomb with
       forty findable words of which thirty are `alow`, `naled` and `tolane`
       is not a puzzle, it is a vocabulary quiz nobody enjoys losing.
     · it must have a pangram — the jackpot the whole mode is built around —
       and ideally only one or two, so finding it stays a moment.
     · it must be findable under time pressure by a normal person, which is a
       harder bar than "solvable given an afternoon".

   So the puzzles are PRE-GENERATED here, offline, and shipped as data. The
   server never has to hold a 27,000-word dictionary in memory or scan it on a
   hot path: each puzzle carries its own complete answer set, which is also
   exactly what the results screen's word wall needs ("great words everyone
   missed" is a set difference, not a search).

   THE DICTIONARY
   Two sources, unioned:
     · wordlist-english (SCOWL) levels 10/20/35, English + American. Level 35
       is the standard "an educated adult knows this" cutoff; 40+ is where the
       archaic and technical tail starts, so it is deliberately left out.
     · SpellBomb's own word bank (words.js) — already hand-curated, and it
       keeps the two halves of the game speaking the same vocabulary.

   HOUSE RULES (both borrowed from the genre, both load-bearing)
     · no S in any letter set. With an S on the board every noun on the board
       is also a word, and the mode collapses into typing plurals.
     · four letters minimum. Three-letter words turn the first ten seconds
       into an alphabet crawl.
     · every answer BEGINS with the centre letter (see `judge` in
       lib/word-rush.js). This is the constraint the whole book is cut to, and
       it is roughly a five-fold cut: the same letter set that offered ~40
       answers when the centre could sit anywhere offers ~16 when it has to
       lead. The answer-count bounds below are calibrated to THAT, so raising
       them back to the old numbers does not make richer boards — it makes no
       boards at all.

   RE-RUN:  node scripts/build-rush-puzzles.js
   The output is deterministic (seeded PRNG), so re-running without changing
   the inputs or the knobs reproduces the same book byte for byte.
   ============================================================================ */

const fs = require("fs");
const path = require("path");
const RUSH = require("../lib/word-rush.js");
const { NAME_BLOCKLIST } = require("../lib/rules.js");

const OUT = path.join(__dirname, "..", "lib", "rush-puzzles.js");

/* ---------------- knobs ---------------- */
const TARGET_PUZZLES = 260;
const MIN_ANSWERS = 14;         // fewer than this and a good player runs dry
const MAX_ANSWERS = 40;         // more than this and nobody feels they cleared it
const MIN_PANGRAMS = 1;
const MAX_PANGRAMS = 3;
const MIN_LONG = 4;             // words of 6+ letters — the scoreboard movers
const MIN_VOWELS = 2;
const MAX_VOWELS = 3;
const SEED = 0x5be11b0;

/* A tiny deterministic PRNG (mulberry32). Committing generated data means the
   generator has to be reproducible, or every re-run churns the whole file. */
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---------------- the dictionaries ----------------
   There are TWO, and the difference between them is the whole design.

   CURATED (levels 10/20/35, English + American) is what a board is BUILT from.
   It decides which letter sets become puzzles, how many answers a board is
   judged to have, what a perfect score is, and which words the results screen
   offers up as "everybody missed these". It is deliberately small and common:
   a board whose answer list is full of `alow` and `tolane` is a vocabulary
   quiz, not a puzzle.

   ACCEPT is what a submission is JUDGED against, and it is everything real:
   every SCOWL level the package ships (up to 70, where the rare tail lives),
   across every regional spelling — English, American, British, Canadian,
   Australian. Levels 40+ are almost entirely INFLECTIONS and variants of words
   already in the curated set, which is exactly the gap players fall into: you
   find `gravitate`, you try `gravitated`, and being told a real word you just
   spelled correctly is not a word is the single most infuriating thing a word
   game can do. Nothing real is rejected now.

   Keeping them separate is what lets the accept list be generous without the
   puzzle book getting worse: the boards, the scoring and the word wall are all
   still cut from the common vocabulary. */
const CURATED_LEVELS = [10, 20, 35];
const CURATED_FAMILIES = ["english", "american"];
const ACCEPT_LEVELS = [10, 20, 35, 40, 50, 55, 60, 70];
const ACCEPT_FAMILIES = ["english", "american", "british", "canadian", "australian"];

function scowlDir() {
  try { return path.dirname(require.resolve("wordlist-english/package.json")); }
  catch (e) {
    console.error("wordlist-english is not installed. Run `npm install` (it is a devDependency).");
    process.exit(1);
  }
}
function loadScowl(families, levels) {
  const dir = scowlDir();
  const words = new Set();
  for (const family of families) {
    for (const level of levels) {
      const file = path.join(dir, `${family}-words-${level}.json`);
      if (!fs.existsSync(file)) continue;
      for (const w of JSON.parse(fs.readFileSync(file, "utf8"))) words.add(w);
    }
  }
  return words;
}

/* SpellBomb's own bank, minus its PROPER NOUNS and its Spanish pack. A
   honeycomb whose answer list quietly contains `angela` and `kyoto` reads as
   broken to a player — "is it a word or isn't it" has to have one answer, and
   for this mode that answer is "common English nouns and verbs only". */
function loadHouseBank() {
  const bank = require("../words.js");
  const out = new Set();
  for (const cat of Object.keys(bank.POOLS)) {
    if (cat === "spanish") continue;
    for (const [word, proper] of bank.entriesOf(cat)) {
      if (proper) continue;
      out.add(String(word).toLowerCase());
    }
  }
  return out;
}

/* Words that would make a family lobby wince. The name blocklist is reused so
   there is one list to maintain, plus the handful of extra stems that only
   matter when a dictionary (rather than a typed name) is the source. */
const EXTRA_BLOCKED = ["anal", "arse", "ballsack", "bastard", "boner", "boob", "clit", "crap",
  "cum", "damn", "dick", "dildo", "dyke", "fag", "fart", "felch", "fuk", "hell", "homo", "horny",
  "jizz", "kike", "milf", "nude", "orgy", "piss", "poop", "porn", "pube", "puss", "queer",
  "retard", "semen", "sex", "shag", "smegma", "spunk", "titty", "turd", "twat", "wank", "wetback"];
function blocked(word) {
  return NAME_BLOCKLIST.some(b => word.includes(b)) || EXTRA_BLOCKED.some(b => word.includes(b));
}

/* The same hygiene both lists get: real letters only, playable length, and
   nothing that would make a family lobby wince. Splitting this out is what
   keeps "valid on the accept list" and "valid on the curated list" from
   drifting apart on anything except which source they came from. */
function playable(raw) {
  const w = String(raw).toLowerCase();
  if (!/^[a-z]+$/.test(w)) return null;         // no accents, apostrophes, spaces or proper nouns
  if (w.length < RUSH.MIN_WORD_LEN) return null;
  if (w.length > 15) return null;               // unspellable under a 60-second clock
  if (new Set(w).size > RUSH.LETTERS) return null; // cannot fit on any honeycomb
  if (blocked(w)) return null;
  return w;
}
/* Everything real, for judging. */
function buildAcceptDictionary() {
  const merged = new Set([...loadScowl(ACCEPT_FAMILIES, ACCEPT_LEVELS), ...loadHouseBank()]);
  const out = [];
  for (const raw of merged) { const w = playable(raw); if (w) out.push(w); }
  out.sort();
  return out;
}
function buildDictionary() {
  const merged = new Set([...loadScowl(CURATED_FAMILIES, CURATED_LEVELS), ...loadHouseBank()]);
  const out = [];
  for (const raw of merged) {
    const w = String(raw).toLowerCase();
    if (!/^[a-z]+$/.test(w)) continue;          // no accents, apostrophes, spaces or proper nouns
    if (w.length < RUSH.MIN_WORD_LEN) continue;
    if (w.length > 15) continue;                 // unspellable under a 60-second clock
    if (new Set(w).size > RUSH.LETTERS) continue; // cannot fit on any honeycomb
    if (blocked(w)) continue;
    out.push(w);
  }
  out.sort();
  return out;
}

/* ---------------- puzzle assembly ---------------- */
const VOWELS = new Set(["a", "e", "i", "o", "u"]);
const key = w => [...new Set(w)].sort().join("");

function main() {
  const dict = buildDictionary();
  console.log(`curated dictionary: ${dict.length} words`);
  const acceptDict = buildAcceptDictionary();
  console.log(`accept dictionary:  ${acceptDict.length} words`);

  /* Index every word by its letter SET, so building a puzzle's answer list is
     a walk over subsets of seven letters (127 lookups) instead of a scan of
     the whole dictionary (27,000 tests) — the difference between a generator
     that runs in a second and one that runs in a minute. */
  const byKey = new Map();
  for (const w of dict) {
    const k = key(w);
    let list = byKey.get(k);
    if (!list) byKey.set(k, list = []);
    list.push(w);
  }
  const byKeyAccept = new Map();
  for (const w of acceptDict) {
    const k = key(w);
    let list = byKeyAccept.get(k);
    if (!list) byKeyAccept.set(k, list = []);
    list.push(w);
  }

  /* Seeds: every seven-distinct-letter, S-free word in the dictionary is a
     candidate pangram, and therefore a candidate letter set. Seeding from real
     words (rather than random letters) is what guarantees every puzzle has at
     least one pangram in it. */
  const seeds = [...new Set(dict.filter(w => new Set(w).size === RUSH.LETTERS && !w.includes("s")).map(key))];
  console.log(`letter sets from pangram seeds: ${seeds.length}`);

  const rng = mulberry32(SEED);
  // Fisher-Yates with the seeded PRNG: a stable shuffle, so the book is a
  // varied selection rather than an alphabetical run of `a`-heavy sets.
  for (let i = seeds.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [seeds[i], seeds[j]] = [seeds[j], seeds[i]];
  }

  const puzzles = [];
  const usedSets = new Set();
  for (const set of seeds) {
    if (puzzles.length >= TARGET_PUZZLES) break;
    if (usedSets.has(set)) continue;
    const letters = set.split("");
    const vowels = letters.filter(l => VOWELS.has(l)).length;
    if (vowels < MIN_VOWELS || vowels > MAX_VOWELS) continue;

    // Every word playable on this board at all, ignoring the centre rule.
    const pool = [];
    const subsets = subsetKeys(letters);
    for (const k of subsets) { const list = byKey.get(k); if (list) pool.push(...list); }

    // Each of the seven letters is a candidate centre; keep the best board.
    let best = null;
    for (const center of letters) {
      // STARTS with the centre, not merely contains it — the mode's one rule.
      const words = pool.filter(w => w[0] === center).sort();
      if (words.length < MIN_ANSWERS || words.length > MAX_ANSWERS) continue;
      const pangrams = words.filter(w => new Set(w).size === RUSH.LETTERS);
      if (pangrams.length < MIN_PANGRAMS || pangrams.length > MAX_PANGRAMS) continue;
      const long = words.filter(w => w.length >= 6).length;
      if (long < MIN_LONG) continue;
      if (!words.some(w => w.length >= 8)) continue;   // every board gets one big finish
      const score = RUSH.perfectScore(words);
      // Prefer the centre that yields the richest board inside the bounds —
      // more to find, more to shout about.
      if (!best || score > best.score) best = { center, words, pangrams, score };
    }
    if (!best) continue;
    usedSets.add(set);
    /* Everything else this board legitimately spells. Same board rules the
       validator applies (starts with the centre, letters on the honeycomb,
       four minimum) against the generous dictionary, minus what the curated
       list already has. Shipped separately from `words` so the results wall
       and the perfect score keep working off the common vocabulary. */
    const acceptPool = [];
    for (const k of subsets) { const list = byKeyAccept.get(k); if (list) acceptPool.push(...list); }
    const curated = new Set(best.words);
    const extra = [...new Set(acceptPool.filter(w => w[0] === best.center && !curated.has(w)))].sort();
    puzzles.push({
      id: "r" + String(puzzles.length + 1).padStart(3, "0"),
      center: best.center,
      outer: letters.filter(l => l !== best.center).join(""),
      words: best.words,
      extra
    });
  }

  console.log(`puzzles: ${puzzles.length}`);
  const answerCounts = puzzles.map(p => p.words.length);
  console.log(`answers  min ${Math.min(...answerCounts)}  max ${Math.max(...answerCounts)}  avg ${(answerCounts.reduce((a, b) => a + b, 0) / puzzles.length).toFixed(1)}`);
  const extraCounts = puzzles.map(p => p.extra.length);
  console.log(`also accepted  min ${Math.min(...extraCounts)}  max ${Math.max(...extraCounts)}  avg ${(extraCounts.reduce((a, b) => a + b, 0) / puzzles.length).toFixed(1)}`);

  fs.writeFileSync(OUT, render(puzzles));
  console.log(`wrote ${OUT} (${(fs.statSync(OUT).size / 1024).toFixed(0)} KB)`);
}

/* All 127 non-empty subsets of the seven letters, as sorted key strings. */
function subsetKeys(letters) {
  const out = [];
  for (let mask = 1; mask < (1 << letters.length); mask++) {
    let k = "";
    for (let i = 0; i < letters.length; i++) if (mask & (1 << i)) k += letters[i];
    out.push(k.split("").sort().join(""));
  }
  return out;
}

function render(puzzles) {
  const body = puzzles.map(p =>
    `  ["${p.id}","${p.center}","${p.outer}","${p.words.join(" ")}","${p.extra.join(" ")}"]`).join(",\n");
  return `"use strict";
/* ============================================================================
   WORD RUSH PUZZLE BOOK — GENERATED FILE, DO NOT EDIT BY HAND.

   Regenerate with:  node scripts/build-rush-puzzles.js
   That script documents the dictionaries, the quality bar every board here had
   to clear, and why the puzzles are pre-generated instead of built at runtime.

   Row shape:  [id, centerLetter, sixOuterLetters, "curated answers", "also accepted"]

   TWO LISTS, and the difference between them is the design:

     curated       the common-vocabulary answers. This is what the board was
                   BUILT from and what the game measures you against — the
                   perfect score, the answer count, and the "words everybody
                   missed" wall on the results screen all read this list.

     also accepted every other real word this honeycomb spells: inflections,
                   variants and the rarer tail, across English, American,
                   British, Canadian and Australian spellings. Never shown and
                   never counted against you — it exists so that a real word,
                   correctly spelled, is never rejected. Finding one scores
                   exactly as it would if it had been in the curated list.

   Validation is the UNION of the two (see wordSet below). The wall and the
   score are the curated list alone.
   ============================================================================ */

const ROWS = [
${body}
];

/* Rows are inflated once, at require time, into the shape the server actually
   uses: a Set for O(1) validation and pre-computed pangram/score facts so no
   request path ever walks an answer list to learn something constant. */
const RUSH = require("./word-rush.js");
const PUZZLES = ROWS.map(([id, center, outer, words, extra]) => {
  const list = words.split(" ");
  const alsoAccepted = extra ? extra.split(" ").filter(Boolean) : [];
  return Object.freeze({
    id, center, outer,
    letters: (center + outer).split(""),
    // The curated list: the wall, the counts and the perfect score.
    words: list,
    // Judged against everything real — see the note above.
    wordSet: new Set([...list, ...alsoAccepted]),
    alsoAccepted,
    pangrams: list.filter(w => new Set(w).size === RUSH.LETTERS),
    perfectScore: RUSH.perfectScore(list)
  });
});

const BY_ID = new Map(PUZZLES.map(p => [p.id, p]));

module.exports = { PUZZLES, BY_ID, count: PUZZLES.length };
`;
}

main();
