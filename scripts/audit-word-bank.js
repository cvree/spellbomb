#!/usr/bin/env node
"use strict";
/* =====================================================================
   SPELLBOMB — word bank audit (dev-time tool)

   Prints what the bank ACTUALLY contains rather than what its authors
   intended. Shelving is derived from lib/word-difficulty.js, so the only way
   to know whether a category is calibrated is to measure it — a list that
   looks hard while reading can still be three quarters Grade-4 filler.

     node scripts/audit-word-bank.js                  # every category
     node scripts/audit-word-bank.js medical          # one category, in full
     node scripts/audit-word-bank.js medical 3        # one shelf of one category
     node scripts/audit-word-bank.js --rejected       # what the Grade-5 floor cut
   ===================================================================== */
const { WORDS, wordsOf, optsFor, REJECTED, MIN_SPELLING_SCORE } = require("../words.js");
const D = require("../lib/word-difficulty.js");

/* Scoring is per WORD, not per category: the themed packs mix proper nouns
   with ordinary English and only the former carry the unpredictability
   premium. Everything below therefore scores word by word. */
const score = (cat, w) => D.scoreWord(w, optsFor(cat, w));
const rank = (cat, list) => list.slice().sort((a, b) => score(cat, b) - score(cat, a) || (a < b ? -1 : 1));
const stats = (cat, list) => {
  if (!list.length) return { n: 0, mean: 0, median: 0 };
  const s = list.map(w => score(cat, w)).sort((a, b) => a - b);
  return { n: s.length, mean: Math.round(s.reduce((a, b) => a + b, 0) / s.length * 10) / 10, median: s[Math.floor(s.length / 2)] };
};

const arg = process.argv[2];
const shelfArg = process.argv[3];

/* What a healthy category looks like.

   Two constraints, and the ABSOLUTE one is what actually matters. A shelf is
   healthy when it holds enough words that a long lobby does not loop through
   the same ten — proportions only matter because a category that is 80%
   shelf 1 has no endgame at all. `normal` legitimately carries thousands of
   Easy words, which makes its Evil shelves look proportionally thin while
   holding more Evil words than any themed pack has in total. */
const MIN_WORDS = { 1: 16, 2: 18, 3: 18, 4: 10, 5: 5 };
const TARGET = { 1: [0.10, 0.55], 2: [0.12, 0.45], 3: [0.10, 0.40], 4: [0.03, 0.30], 5: [0.01, 0.20] };

function shelfShare(cat) {
  const total = [1, 2, 3, 4, 5].reduce((a, s) => a + WORDS[cat][s].length, 0) || 1;
  return [1, 2, 3, 4, 5].map(s => WORDS[cat][s].length / total);
}

function summary() {
  console.log("cat          shelf1 shelf2 shelf3 shelf4 shelf5   total   mean  median");
  let grand = 0;
  const warn = [];
  for (const cat of Object.keys(WORDS)) {
    const counts = [1, 2, 3, 4, 5].map(s => WORDS[cat][s].length);
    const total = counts.reduce((a, b) => a + b, 0);
    grand += total;
    const st = stats(cat, wordsOf(cat));
    const share = shelfShare(cat);
    console.log(
      cat.padEnd(12) +
      counts.map((n, i) => (String(n) + "/" + Math.round(share[i] * 100) + "%").padStart(7)).join("") +
      String(total).padStart(8) + String(st.mean).padStart(7) + String(st.median).padStart(8)
    );
    share.forEach((f, i) => {
      const s = i + 1, [lo, hi] = TARGET[s];
      if (counts[i] < MIN_WORDS[s]) warn.push(`${cat} shelf${s} SHALLOW — ${counts[i]} words, wants ${MIN_WORDS[s]}`);
      else if (f < lo) warn.push(`${cat} shelf${s} thin (${Math.round(f * 100)}% < ${Math.round(lo * 100)}%)`);
      else if (f > hi) warn.push(`${cat} shelf${s} bloated (${Math.round(f * 100)}% > ${Math.round(hi * 100)}%)`);
    });
  }
  console.log("\nTOTAL " + grand + " words");
  if (warn.length) { console.log("\nOUT OF BAND:"); warn.forEach(w => console.log("  " + w)); }
  else console.log("\nevery category is inside its target distribution.");
}

function detail(cat, only) {
  if (!WORDS[cat]) { console.error("no such category: " + cat); process.exit(1); }
  for (const s of (only ? [Number(only)] : [1, 2, 3, 4, 5])) {
    const list = rank(cat, WORDS[cat][s] || []);
    console.log(`\n— ${cat} shelf ${s} (${list.length}) —`);
    let line = [];
    for (const w of list) {
      line.push(`${w}:${score(cat, w)}`);
      if (line.length === 5) { console.log("  " + line.join("  ")); line = []; }
    }
    if (line.length) console.log("  " + line.join("  "));
  }
}

function rejected() {
  console.log(`words scoring below the Grade-5 floor of ${MIN_SPELLING_SCORE} — dropped from the bank:\n`);
  let n = 0;
  for (const [cat, list] of Object.entries(REJECTED)) {
    if (!list.length) continue;
    n += list.length;
    const ranked = rank(cat, list).map(w => `${w}:${score(cat, w)}`);
    console.log(`${cat} (${list.length})`);
    for (let i = 0; i < ranked.length; i += 8) console.log("  " + ranked.slice(i, i + 8).join("  "));
  }
  console.log(`\n${n} rejected in total.`);
}

if (arg === "--rejected") rejected();
else if (!arg || arg === "--thin") summary();
else detail(arg, shelfArg);
