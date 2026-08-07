#!/usr/bin/env node
"use strict";
/* =====================================================================
   SPELLBOMB — general-English pool distiller (dev-time tool)

   scripts/build-word-bank.js built the old "normal" category by FREQUENCY:
   shelf 1 held the words people say most, shelf 4 the words people say least.
   That ranks obscurity, not spelling, and it produced a 13,901-word category
   whose "hardest" shelf was full of words like `davy`, `mako`, `judo` and
   `sienna` — rare, but trivially spelled — while `rhythm` and `colonel` sat
   wherever their subtitle frequency happened to land.

   This script distils that raw material into a general-English pool worth
   playing, using lib/word-difficulty.js as the judge. It drops:

     · anything with no WordNet gloss (proper nouns and junk leak in
       without one: eugenia, davy, mako, ting)
     · anything below the Grade-5 spelling floor (`all`, `act`, `age`, `car`)
     · British/American variant pairs — one canonical spelling survives, so
       two near-identical spoken prompts can never demand different answers
     · inflections that add no spelling interest over their base form
     · a hand-kept blocklist: category-owned terms, clinical vocabulary that
       belongs in the medical pack, and words unfit for a party game

   Output is a JS array literal for the GENERAL block of words.js. The
   curated blocks in that file — every themed pack, and the hard/evil English
   shelves — are hand-authored and are NOT touched by this script: no
   frequency list on earth knows that `queue` is harder than `quotidian`.

   SOURCE
   The raw material is the LEGACY bank — the frequency-shelved `normal`
   category as it stood before this rewrite. It is read out of git rather
   than off disk, because words.js now holds the distilled result and reading
   that would make the script circular (each run would re-distil its own
   output and slowly erode the pool). Override the revision with WORDS_REV
   if you ever need to re-distil from a different point in history.

     node scripts/rebuild-word-bank.js            # summary + distribution
     node scripts/rebuild-word-bank.js --emit     # the array literal
   ===================================================================== */
const { execFileSync } = require("child_process");
const path = require("path");
const { WORD_MEANINGS } = require("../lib/word-meanings.js");
const D = require("../lib/word-difficulty.js");

/* The last commit whose words.js still held the frequency-shelved bank. */
const LEGACY_REV = process.env.WORDS_REV || "b0e731d";

function legacyNormal() {
  const repo = path.join(__dirname, "..");
  const src = execFileSync("git", ["show", `${LEGACY_REV}:words.js`], { cwd: repo, maxBuffer: 64 << 20 }).toString();
  const mod = { exports: {} };
  new Function("module", "exports", "require", src)(mod, mod.exports, require);
  const bank = mod.exports.WORDS || {};
  if (!bank.normal) throw new Error(`no 'normal' category in words.js at ${LEGACY_REV}`);
  return bank.normal;
}

/* The spelling floor for the general pool. Below this a word is not a
   spelling-bee word at any grade — it is a warm-up typing test. Matches
   MIN_SPELLING_SCORE in words.js: anything under it would be rejected at
   load time anyway, and emitting words the bank then throws away would make
   the file lie about what is in the game. */
const MIN_SCORE = 12;
const MIN_LEN = 5;
const MAX_LEN = 18;

/* Words that are real, spellable, and still wrong for the general pack:
   they belong to a themed category, are clinical//adult subject matter, or
   are proper nouns that slipped past the WordNet filter. */
const BLOCK = new Set(`
  chlamydia gonorrhea syphilis herpes hysterectomy vasectomy prostate menstrual
  masturbation ejaculation testicle scrotum genitalia orgasm pornography
  transgender homosexual heterosexual bisexuality cannibalism necrophilia
  eugenia georgina virginia alaska bristol burgundy bordeaux chardonnay
  welsh scottish irish flemish nordic celtic aryan
  psycho junkie hooch dimwit loony wacko whore slut bastard bugger
  masseur masseuse gigolo brothel harlot
  suicide homicide genocide massacre lynching torture
  flogging waterboarding
`.trim().split(/\s+/).filter(Boolean));

/* Regional variant pairs. LEFT is the spelling SpellBomb ships (American
   English is the house standard); RIGHT is dropped outright so it can never
   be the required answer for a prompt that sounds identical. */
const VARIANT_RULES = [
  [/our$/, "or"], [/our([a-z])/, "or$1"],       // colour  -> color
  [/ise$/, "ize"], [/isation$/, "ization"],     // realise -> realize
  [/yse$/, "yze"],                              // analyse -> analyze
  [/re$/, "er"],                                // centre  -> center
  [/ogue$/, "og"],                              // catalogue -> catalog
  [/ae/, "e"], [/oe/, "e"],                     // anaemia -> anemia
  [/lling/, "ling"], [/lled$/, "led"], [/ller$/, "ler"],
  [/ce$/, "se"]                                 // defence -> defense
];

function americanTwin(w) {
  for (const [re, rep] of VARIANT_RULES) if (re.test(w)) {
    const twin = w.replace(re, rep);
    if (twin !== w) return twin;
  }
  return null;
}

/* An inflection is only worth keeping if it is HARDER than its base — the
   doubled consonant in "occurred", the y→i in "unnecessarily". A plural that
   just adds an s teaches nothing the base word did not. */
const INFLECTIONS = [/s$/, /es$/, /ed$/, /ing$/, /ly$/, /er$/, /est$/];
function baseForms(w) {
  const out = [];
  for (const re of INFLECTIONS) if (re.test(w)) {
    out.push(w.replace(re, ""));
    out.push(w.replace(re, "e"));
    if (/([bcdfglmnprstz])\1(ed|ing|er|est)$/.test(w)) out.push(w.replace(/([bcdfglmnprstz])\1(ed|ing|er|est)$/, "$1"));
  }
  return out.filter(b => b.length >= 3);
}

function distil() {
  const raw = [...new Set(Object.values(legacyNormal()).flat())];
  const kept = new Map();          // word -> score

  for (const w of raw) {
    if (!/^[a-z]+$/.test(w)) continue;
    if (w.length < MIN_LEN || w.length > MAX_LEN) continue;
    if (BLOCK.has(w)) continue;
    if (D.isUnspeakable(w)) continue;
    if (!WORD_MEANINGS[w]) continue;              // no gloss => not a dictionary word here
    const score = D.scoreWord(w);
    if (score < MIN_SCORE) continue;
    kept.set(w, score);
  }

  // Regional variants: if both spellings survived, keep only the American one.
  for (const w of [...kept.keys()]) {
    const twin = americanTwin(w);
    if (twin && twin !== w && kept.has(twin)) kept.delete(w);
  }

  // Inflections that are no harder than the word they came from.
  for (const w of [...kept.keys()]) {
    for (const b of baseForms(w)) {
      if (kept.has(b) && kept.get(w) <= kept.get(b) + 2) { kept.delete(w); break; }
    }
  }

  return [...kept.keys()].sort();
}

const pool = distil();

if (process.argv.includes("--emit")) {
  const lines = [];
  for (let i = 0; i < pool.length; i += 6) {
    lines.push("  " + pool.slice(i, i + 6).map(w => JSON.stringify(w)).join(", ") + ",");
  }
  console.log(lines.join("\n"));
} else {
  const bins = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  pool.forEach(w => bins[D.shelfFor(w)]++);
  const st = D.poolStats(pool);
  console.log(`distilled ${pool.length} words from the legacy bank at ${LEGACY_REV}`);
  console.log("shelves:", JSON.stringify(bins));
  console.log("stats:", JSON.stringify(st));
}

module.exports = { distil, BLOCK, americanTwin, MIN_SCORE };
