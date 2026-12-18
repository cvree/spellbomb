"use strict";
/* Prints every word SpellBomb can dictate, as JSON, for
   scripts/build-word-voices.py. One entry per (word, language): the Spanish
   pack is read by a Spanish voice, everything else by the English voices.
   Proper-noun packs are capitalized so the voice reads them as names.

   Usage: node scripts/word-voice-list.js > /tmp/words.json */
const W = require("../words.js");
const { DAILY_RARE } = require("../lib/daily-words.js");
const { SAMPLE_WORDS } = require("../lib/voice.js");

const out = new Map();
function add(word, lang, proper) {
  const key = lang + ":" + word;
  const prev = out.get(key);
  if (prev) { prev.proper = prev.proper && proper; return; }
  out.set(key, { word, lang, proper: !!proper });
}
for (const cat of Object.keys(W.WORDS)) {
  const lang = (W.PACK_LANG && W.PACK_LANG[cat]) || "en";
  const proper = W.PROPER_PACKS.has(cat);
  for (const w of W.wordsOf(cat)) add(w, lang, proper);
}
for (const w of DAILY_RARE || []) add(w, "en", false);
for (const w of SAMPLE_WORDS) add(w, "en", false);
process.stdout.write(JSON.stringify([...out.values()]));
