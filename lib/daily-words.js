"use strict";
/* =====================================================================
   SPELLBOMB — daily challenge word generator
   Seeded per calendar day so the whole world plays the same 7 words on the
   same key. Pure and self-contained (only WORDS + the daily clock), so it's
   independently testable and keeps server.js focused on live game state.

   todayKey / the UTC-8 rollover live in lib/rules.js — see there for why the
   daily rolls over at midnight PST rather than UTC midnight.
   ===================================================================== */
const { WORDS } = require("../words.js");
const { todayKey } = require("./rules.js");

function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
function mulberry32(a) { return function () { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
/* Curated finale pool for daily words 6–7: rare, interesting, tricky — but every one is a
   real word people have heard, of reasonable length. No tier-3 monsters like
   "antidisestablishmentarianism" here; the daily should feel hard-but-fair, not absurd. */
const DAILY_RARE = [
  "connoisseur","rendezvous","serendipity","onomatopoeia","kaleidoscope","perseverance",
  "idiosyncrasy","quintessential","labyrinth","cacophony","ephemeral","ubiquitous",
  "mnemonic","chiaroscuro","liaison","surreptitious","sacrilegious","conscientious",
  "juxtaposition","reminiscence","dilapidated","picturesque","millennium","rhapsody",
  "zeitgeist","bourgeois","pharaoh","colonel","fuchsia","xylophone","pneumatic","gossamer"
];
function dailyWords(dateKey = todayKey()) {
  const rng = mulberry32(hashStr("spellbomb-daily-" + dateKey));
  const pickFrom = (pool, n, out) => {
    const copy = pool.slice();
    while (n-- > 0 && copy.length) out.push(copy.splice(Math.floor(rng() * copy.length), 1)[0]);
  };
  // Pull from broadly-known categories only — the daily shouldn't hinge on knowing
  // a fandom (Pokémon, anime, Overwatch), athlete surnames, or Spanish vocabulary.
  const DAILY_CATEGORIES = ["normal", "school", "medical", "animals", "food", "tech", "gaming", "meme", "hardwords", "geography"];
  const shelf = o => DAILY_CATEGORIES.flatMap(k => (WORDS[k] || {})[o] || []);
  // 7 words, ramping in difficulty:
  //   words 1–2: easy → medium, words 3–5: medium → hard, words 6–7: rare but fair.
  const out = [];
  pickFrom(shelf(1), 1, out);          // word 1: common
  pickFrom(shelf(2), 2, out);          // words 2–3: tricky
  pickFrom(shelf(3), 2, out);          // words 4–5: obscure but fair
  pickFrom(DAILY_RARE, 2, out);        // words 6–7: rare/difficult but spellable
  return out;
}

module.exports = { hashStr, mulberry32, DAILY_RARE, dailyWords };
