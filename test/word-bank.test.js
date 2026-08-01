"use strict";
/* =====================================================================
   SpellBomb — word bank validation.

   The bank is the game's foundation and it is DATA, so it can rot silently:
   a stray hyphen, an accent that no keyboard can produce, a three-letter
   word promoted onto the "hard" shelf. Nothing else in the suite would
   notice. This file is the automatic validation of every entry.
   ===================================================================== */
const assert = require("assert");
const { WORDS } = require("../words.js");

let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); pass++; console.log("  ✅ " + name); }
  catch (e) { fail++; console.log("  ❌ " + name + "\n     " + e.message); }
}

console.log("\n— word bank: shape —");

t("every category exposes numbered shelves holding arrays of strings", () => {
  const cats = Object.keys(WORDS);
  assert.ok(cats.length >= 16, "expected 16+ categories, got " + cats.length);
  for (const [cat, shelves] of Object.entries(WORDS)) {
    for (const [k, list] of Object.entries(shelves)) {
      assert.ok(/^[1-5]$/.test(k), cat + " has a non-shelf key: " + k);
      assert.ok(Array.isArray(list), cat + "/" + k + " is not an array");
      list.forEach(w => assert.strictEqual(typeof w, "string", cat + "/" + k + " holds a non-string"));
    }
  }
});

t("no word contains anything a player cannot type", () => {
  // Spaces, hyphens and punctuation are unspellable over dictation: the caller
  // says one sound and the player has no way to know a hyphen is in there.
  const bad = [];
  for (const [cat, shelves] of Object.entries(WORDS))
    for (const [k, list] of Object.entries(shelves))
      for (const w of list)
        if (!/^[\p{L}]+$/u.test(w)) bad.push(cat + "/" + k + ": " + JSON.stringify(w));
  assert.strictEqual(bad.length, 0, "non-letter entries: " + bad.slice(0, 8).join(", "));
});

t("no word is longer than a player could ever recall from one hearing", () => {
  // The clock is not the constraint — the length bonus gives a 45-letter word
  // a full 30 seconds. RECALL is. Nobody reproduces
  // "pneumonoultramicroscopicsilicovolcanoconiosis" from hearing it once, so
  // it is a coin flip with no agency rather than a hard word.
  const bad = [];
  for (const [cat, shelves] of Object.entries(WORDS))
    for (const [k, list] of Object.entries(shelves))
      for (const w of list)
        if (w.length < 2 || w.length > 20) bad.push(cat + "/" + k + ": " + w);
  assert.strictEqual(bad.length, 0, "length outliers: " + bad.slice(0, 8).join(", "));
});

t("the boss shelf is stocked, and every boss word is beatable", () => {
  // Shelf 5 is drawn ONLY by Boss Words, which promise +1 heart for a win.
  // A boss you cannot beat is not a hype moment, it is a tax.
  let total = 0;
  for (const [cat, shelves] of Object.entries(WORDS)) {
    for (const w of (shelves["5"] || [])) {
      total++;
      assert.ok(w.length >= 8, cat + ": boss word too easy: " + w);
      assert.ok(w.length <= 20, cat + ": boss word unspellable: " + w);
    }
  }
  assert.ok(total >= 20, "boss shelf holds only " + total + " words");
});

t("every word is lowercase (the grader lowercases both sides)", () => {
  const bad = [];
  for (const [cat, shelves] of Object.entries(WORDS))
    for (const [k, list] of Object.entries(shelves))
      for (const w of list) if (w !== w.toLowerCase()) bad.push(cat + "/" + k + ": " + w);
  assert.strictEqual(bad.length, 0, "uppercase entries: " + bad.slice(0, 8).join(", "));
});

console.log("\n— word bank: difficulty integrity —");

t("the hard shelves (3 and 4) contain no word shorter than 4 letters", () => {
  // You cannot make "gnu" hard to spell. A short word on a hard shelf is a
  // free turn handed out at exactly the moment the game claims to be brutal.
  const bad = [];
  for (const [cat, shelves] of Object.entries(WORDS))
    for (const k of ["3", "4"])
      for (const w of (shelves[k] || [])) if (w.length < 4) bad.push(cat + "/" + k + ": " + w);
  assert.strictEqual(bad.length, 0, "short words on hard shelves: " + bad.slice(0, 10).join(", "));
});

t("hard shelves are meaningfully longer on average than easy ones", () => {
  const avg = k => {
    let n = 0, sum = 0;
    for (const shelves of Object.values(WORDS)) for (const w of (shelves[k] || [])) { n++; sum += w.length; }
    return n ? sum / n : 0;
  };
  const a1 = avg("1"), a3 = avg("3"), a4 = avg("4");
  assert.ok(a3 > a1, `shelf 3 (${a3.toFixed(2)}) must out-length shelf 1 (${a1.toFixed(2)})`);
  assert.ok(a4 >= a3, `shelf 4 (${a4.toFixed(2)}) must not be easier than shelf 3 (${a3.toFixed(2)})`);
});

t("no exact duplicate inside a single shelf", () => {
  const bad = [];
  for (const [cat, shelves] of Object.entries(WORDS))
    for (const [k, list] of Object.entries(shelves)) {
      const seen = new Set();
      for (const w of list) { if (seen.has(w)) bad.push(cat + "/" + k + ": " + w); seen.add(w); }
    }
  assert.strictEqual(bad.length, 0, "in-shelf duplicates: " + bad.slice(0, 8).join(", "));
});

t("no word appears on two different shelves of the same category", () => {
  // Same word, two difficulties, is a contradiction the picker cannot resolve.
  const bad = [];
  for (const [cat, shelves] of Object.entries(WORDS)) {
    const at = new Map();
    for (const [k, list] of Object.entries(shelves))
      for (const w of list) {
        if (at.has(w)) bad.push(cat + ": " + w + " on shelves " + at.get(w) + " and " + k);
        at.set(w, k);
      }
  }
  assert.strictEqual(bad.length, 0, "cross-shelf duplicates: " + bad.slice(0, 8).join(", "));
});

t("every category can actually serve every shelf the tier table asks for", () => {
  // TIER_OBSCURITY reaches shelves 1-4; poolFor steps DOWN when a shelf is
  // empty, so an empty shelf is survivable — but an empty shelf 1 is not,
  // because there is nothing left to step down to.
  for (const [cat, shelves] of Object.entries(WORDS))
    assert.ok((shelves["1"] || []).length > 0, cat + " has no shelf 1 to fall back to");
});

t("the bank is big enough that a long session does not exhaust a category", () => {
  for (const [cat, shelves] of Object.entries(WORDS)) {
    const total = Object.values(shelves).reduce((a, l) => a + l.length, 0);
    assert.ok(total >= 100, cat + " only holds " + total + " words");
  }
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
