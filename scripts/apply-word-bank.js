#!/usr/bin/env node
"use strict";
/* One-shot: merge scripts/_wordbank-shelves.json (produced by
   build-word-bank.js) into words.js's "normal" category, shelves 1-4.
   Existing hand-authored words in each shelf are kept, new ones appended
   after them. Shelf 5 (the tiny evil/special garnish) is untouched. */
const fs = require("fs");
const path = require("path");

const shelvesPath = path.join(__dirname, "_wordbank-shelves.json");
const wordsPath = path.join(__dirname, "..", "words.js");
const added = JSON.parse(fs.readFileSync(shelvesPath, "utf8"));
const src = fs.readFileSync(wordsPath, "utf8");

// Find the "normal:" block and each numbered shelf line within it, e.g.
//   1: ["apple","water",...],
// Only touches shelves 1-4 inside the "normal" category specifically.
const normalStart = src.indexOf("normal: {");
if (normalStart === -1) throw new Error('Could not find "normal: {" in words.js');
const normalEnd = src.indexOf("\n  },", normalStart);
if (normalEnd === -1) throw new Error("Could not find the end of the normal category block");
const block = src.slice(normalStart, normalEnd);

let patched = block;
for (const shelf of [1, 2, 3, 4]) {
  const re = new RegExp(`(${shelf}: \\[)([^\\]]*)(\\])`);
  const m = patched.match(re);
  if (!m) throw new Error(`Could not find shelf ${shelf} in the normal block`);
  const extra = added[shelf].map(w => JSON.stringify(w)).join(",");
  patched = patched.replace(re, `$1$2,${extra}$3`);
}

const out = src.slice(0, normalStart) + patched + src.slice(normalEnd);
fs.writeFileSync(wordsPath, out);
console.error("words.js patched. New normal-category shelf sizes:");
for (const shelf of [1, 2, 3, 4, 5]) {
  const re = new RegExp(`${shelf}: \\[([^\\]]*)\\]`);
  const m = out.slice(out.indexOf("normal: {"), out.indexOf("\n  },", out.indexOf("normal: {"))).match(re);
  const count = m ? m[1].split(",").filter(Boolean).length : 0;
  console.error(`  shelf ${shelf}: ${count}`);
}
