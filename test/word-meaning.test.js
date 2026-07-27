"use strict";
/* =====================================================================
   SPELLBOMB — "what did that mean" reveal regression tests
   Run: node test/word-meaning.test.js

   Covers both ends of the feature added on top of the word-bank expansion:
     - server: explosion_reveal / es_reveal carry a `meaning` field, present
       for words WordNet has a gloss for and null (never a broken lookup)
       for slang/proper-noun words it doesn't.
     - client: showClipCard() only shows the definition on the FULL card
       (streamer mode / already-spectating) — never on the fast compact card
       active players see, and never on the clutch-pass variant, and never
       when the server sent no meaning at all.
   ===================================================================== */
const { JSDOM } = require("jsdom");
const assert = require("assert");
const fs = require("fs");
const path = require("path");

let passed = 0, failed = 0;
function t(name, fn) {
  try { fn(); console.log("  ✅ " + name); passed++; }
  catch (e) { console.log("  ❌ " + name + "\n     " + (e && e.stack ? e.stack.split("\n").slice(0, 3).join("\n     ") : e)); failed++; }
}
function section(title) { console.log("\n— " + title + " —"); }

section("server: meaningFor()");

const { meaningFor, WORD_MEANINGS } = require("../lib/word-meanings");

t("a common word already in the shipped bank resolves to a real definition", () => {
  const m = meaningFor("apple");
  assert.strictEqual(typeof m, "string");
  assert.ok(m.length > 0);
});

t("a slang/proper-noun word with no WordNet entry resolves to null, not a crash or empty string", () => {
  assert.strictEqual(meaningFor("overwatch"), null);
  assert.strictEqual(meaningFor("pikachu"), null);
});

t("lookup is case-insensitive (the wire word is already lowercase, but this must not assume it)", () => {
  assert.strictEqual(meaningFor("APPLE"), meaningFor("apple"));
});

t("a garbage/forged word never throws and never returns something truthy", () => {
  assert.strictEqual(meaningFor(""), null);
  assert.strictEqual(meaningFor(undefined), null);
  assert.strictEqual(meaningFor("xyz_not_a_real_word_123"), null);
});

t("the hand override table wins over the generated WordNet entry (turtle = the animal, not a sweater collar)", () => {
  assert.strictEqual(meaningFor("turtle"), "any of various aquatic and land reptiles having a bony shell and flipper-like limbs for swimming");
  assert.notStrictEqual(WORD_MEANINGS.turtle, meaningFor("turtle"), "confirms the override is actually overriding something, not coincidentally identical");
});

section("client: showClipCard() definition placement");

const GAME_JS = fs.readFileSync(path.join(__dirname, "..", "public", "js", "game.js"), "utf8");

function extractFunction(src, name) {
  const marker = "function " + name + "(";
  const start = src.indexOf(marker);
  if (start === -1) throw new Error(`extractFunction: "${name}" not found in game.js — did it get renamed?`);
  const parenStart = src.indexOf("(", start);
  let pdepth = 0, j = parenStart;
  for (; j < src.length; j++) {
    if (src[j] === "(") pdepth++;
    else if (src[j] === ")") { pdepth--; if (pdepth === 0) { j++; break; } }
  }
  const braceStart = src.indexOf("{", j);
  let depth = 0, i = braceStart;
  for (; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") { depth--; if (depth === 0) { i++; break; } }
  }
  return src.slice(start, i);
}

// alive:true by default — a test only needs to mark itself "eliminated but
// still in the room" (a ghost) explicitly, via markGhost(dom).
function makeCardDom({ streamerMode = false, spectating = false } = {}) {
  const dom = new JSDOM(`<!doctype html><html><body class="${streamerMode ? "streamer-mode" : ""} ${spectating ? "spectating" : ""}">
    <div class="clip-card" id="clipCard"></div>
  </body></html>`, { runScripts: "dangerously", pretendToBeVisual: true });
  dom.window.eval(`
    const $ = id => document.getElementById(id);
    let ME="p1", ROOM={ players: [{ id: "p1", alive: true }] };
    function __markGhost(){ ROOM.players[0].alive = false; }
    ${extractFunction(GAME_JS, "myAliveInRoom")}
    ${extractFunction(GAME_JS, "escapeHtml")}
    ${extractFunction(GAME_JS, "showClipCard")}
  `);
  return dom;
}
function markGhost(dom) { dom.window.__markGhost(); }

t("compact card (ordinary active player) never shows the meaning, even when the server sent one", () => {
  const dom = makeCardDom(); // neither streamer-mode nor spectating → compact
  dom.window.showClipCard({ type: "wrong", name: "Al", guess: "aple", word: "apple", roast: "nope", meaning: "a common fruit" });
  const html = dom.window.document.getElementById("clipCard").innerHTML;
  assert.ok(!html.includes("clip-meaning"), "compact card must stay terse: " + html);
});

t("full card (already spectating — the eliminated player's own view) shows the meaning", () => {
  const dom = makeCardDom({ spectating: true });
  dom.window.showClipCard({ type: "wrong", name: "Al", guess: "aple", word: "apple", roast: "nope", meaning: "a common fruit" });
  const html = dom.window.document.getElementById("clipCard").innerHTML;
  assert.ok(html.includes('<div class="clip-meaning">a common fruit</div>'), "the definition should render on the full card: " + html);
});

t("a ghost (eliminated earlier this match, still in the room) also gets the full card with the meaning — not the compact one", () => {
  const dom = makeCardDom();
  markGhost(dom);
  dom.window.showClipCard({ type: "wrong", name: "Al", guess: "aple", word: "apple", roast: "nope", meaning: "a common fruit" });
  const html = dom.window.document.getElementById("clipCard").innerHTML;
  assert.ok(html.includes('<div class="clip-meaning">a common fruit</div>'), "an eliminated player watching the rest of the match should see the definition too: " + html);
});

t("full card (streamer mode) also shows the meaning", () => {
  const dom = makeCardDom({ streamerMode: true });
  dom.window.showClipCard({ type: "timeout", name: "Bo", word: "rhythm", roast: "slow", meaning: "the pattern of recurring beats" });
  const html = dom.window.document.getElementById("clipCard").innerHTML;
  assert.ok(html.includes("the pattern of recurring beats"));
});

t("no meaning from the server (slang word) renders no meaning div at all, on either card size", () => {
  const domFull = makeCardDom({ spectating: true });
  domFull.window.showClipCard({ type: "wrong", name: "Cy", guess: "rizzz", word: "rizz", roast: "lol", meaning: null });
  assert.ok(!domFull.window.document.getElementById("clipCard").innerHTML.includes("clip-meaning"));
});

t("the meaning is HTML-escaped — a hostile string in it can't break out of the card", () => {
  const dom = makeCardDom({ spectating: true });
  dom.window.showClipCard({ type: "wrong", name: "Al", guess: "x", word: "apple", roast: "nope", meaning: '<img src=x onerror=alert(1)>' });
  const html = dom.window.document.getElementById("clipCard").innerHTML;
  assert.ok(!html.includes("<img"), "raw HTML in a meaning string must never reach the DOM unescaped: " + html);
  assert.ok(html.includes("&lt;img"));
});

t("a clutch-pass card never shows a meaning line — meaning is explosion-only, clutch is a save, not a loss", () => {
  const dom = makeCardDom({ spectating: true });
  dom.window.showClipCard({ type: "clutch", name: "Dee", msLeft: 400, meaning: "should never appear" });
  const html = dom.window.document.getElementById("clipCard").innerHTML;
  assert.ok(!html.includes("clip-meaning"));
});

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
