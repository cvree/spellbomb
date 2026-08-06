"use strict";
/* =====================================================================
   SPELLBOMB — Everyone Spells client tests
   Run: node test/everyone-spells.test.js

   The mode was reported as "extremely bugged: unable to put my answer and
   send". Three separate things were true at once:

     1. The turn zone's ONLY feedback line (.turn-status) is
        `display:none !important` in style.css, so every message the mode
        wrote — "type it and hit GO", "answer saved" — reached nobody. From
        the player's chair, pressing GO changed nothing anywhere on screen.
     2. Nothing showed the player their own answer at a size they could read,
        while other players' typing landed on the one line that might have.
     3. There was no letter count and no way to hear the word again, so a
        missed word was an unplayable round.

   Like test/turn-flow.test.js, this pulls the ACTUAL function source out of
   public/js/game.js and runs it in a real DOM, so it fails if the shipped
   code regresses rather than passing against a re-implementation.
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

const GAME_JS = fs.readFileSync(path.join(__dirname, "..", "public", "js", "game.js"), "utf8");
const STYLE_CSS = fs.readFileSync(path.join(__dirname, "..", "public", "css", "style.css"), "utf8");
const INDEX_HTML = fs.readFileSync(path.join(__dirname, "..", "public", "index.html"), "utf8");

/* Same brace-counting extractor test/turn-flow.test.js uses. */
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

/* A turn zone with the real ids, and the real functions that paint it. */
function makeTurnZone() {
  const dom = new JSDOM(`<!doctype html><html><body>
    <div class="turn-zone">
      <div class="turn-name"><span id="turnWho">—</span></div>
      <div class="turn-status" id="turnStatus"></div>
      <div class="word-hint" id="wordHint" role="status" aria-live="polite"></div>
      <div class="answer-echo" id="answerEcho"></div>
      <div class="answer-row">
        <input id="answerInput">
        <button id="submitBtn">GO</button>
      </div>
      <button id="repeatBtn">Re-listen</button>
    </div>
    <div class="typing-bubble" id="typingBubble"></div>
  </body></html>`, { runScripts: "dangerously", pretendToBeVisual: true });
  const w = dom.window;
  w.eval(`
    const $ = id => document.getElementById(id);
    let ME="me1", ROOM=null, IS_SPECTATOR=false;
    let typingOpen=false, myTurn=false, isEveryoneTurn=false;
    let currentHolderId=null, currentTurnName="";
    let heldPreview=null;
    let esLockedIn=false, esAnswered=0, esOf=0, esChaosLabel="";
    let wordSlots=0, lastHintArgs={};
    ${extractFunction(GAME_JS, "escapeHtml")}
    ${extractFunction(GAME_JS, "clearTypingBubble")}
    ${extractFunction(GAME_JS, "midAnswer")}
    ${extractFunction(GAME_JS, "paintTypingPreview")}
    ${extractFunction(GAME_JS, "flushHeldPreview")}
    ${extractFunction(GAME_JS, "showTypingPreview")}
    ${extractFunction(GAME_JS, "renderWordHint")}
    ${extractFunction(GAME_JS, "renderAnswerEcho")}
    ${extractFunction(GAME_JS, "renderEsStatus")}
    ${extractFunction(GAME_JS, "setEsLocked")}
    const ECHO_TILE_LIMIT=${/const ECHO_TILE_LIMIT=(\d+)/.exec(GAME_JS)[1]};
    // Put the harness in a live Everyone Spells round with this player alive.
    function enterEsRound({length=6}={}){
      ROOM={players:[{id:"me1",alive:true},{id:"p2",alive:true},{id:"p3",alive:true}]};
      isEveryoneTurn=true; myTurn=true; typingOpen=true;
      esLockedIn=false; esAnswered=0; esOf=0; wordSlots=0; lastHintArgs={}; heldPreview=null;
      $("answerInput").value=""; $("answerInput").readOnly=false; $("answerInput").disabled=false;
      renderWordHint({length, part:0});
    }
    function typeIt(text){ $("answerInput").value=text; renderAnswerEcho(); }
    window.__h={
      enterEsRound, typeIt, renderWordHint, renderAnswerEcho, renderEsStatus,
      showTypingPreview, flushHeldPreview, setEsLocked, midAnswer,
      lock(v){ setEsLocked(v); renderEsStatus(); },
      counts(a,o){ esAnswered=a; esOf=o; renderEsStatus(); },
      closeRound(){ typingOpen=false; renderAnswerEcho(); },
      passedBombTurn(holder){ isEveryoneTurn=false; myTurn=false; typingOpen=true;
        currentHolderId=holder; $("answerInput").readOnly=true; },
    };
  `);
  return { dom, w, doc: w.document, h: w.__h, $: id => w.document.getElementById(id) };
}
const cells = doc => [...doc.querySelectorAll("#answerEcho .ae-cell")];
const echoText = doc => cells(doc).map(c => c.textContent || "·").join("");

/* ============================================================ */
section("the reason none of this was visible: the status line is hidden");

t("the turn zone's .turn-status really is display:none — the hint line is the visible one", () => {
  // If this ever stops being true, the round state could move back to
  // .turn-status. Until then, anything a player must read goes through
  // #wordHint, which is why renderWordHint carries the Everyone Spells state.
  assert.ok(/\.turn-zone \.turn-name,\s*\.turn-zone \.turn-status\{[^}]*display:none/.test(STYLE_CSS),
    "the turn zone hides its own name/status lines");
  assert.ok(/id="wordHint"[^>]*aria-live="polite"/.test(INDEX_HTML),
    "…so the hint line is announced, being the only thing a player actually gets");
  assert.ok(/id="answerEcho"/.test(INDEX_HTML), "and the answer echo exists in the page");
});

section("your own answer, on screen");

t("an open round with a known length shows one empty slot per letter", () => {
  const { doc, h } = makeTurnZone();
  h.enterEsRound({ length: 6 });
  assert.strictEqual(cells(doc).length, 6, "six letters, six slots");
  assert.ok(doc.getElementById("answerEcho").className.includes("show"), "and it is visible");
});

t("typing fills the slots left to right and marks where the next letter lands", () => {
  const { doc, h } = makeTurnZone();
  h.enterEsRound({ length: 6 });
  h.typeIt("ban");
  assert.strictEqual(echoText(doc), "BAN···", "the typed letters are printed, uppercase");
  const at = cells(doc).findIndex(c => c.className.includes("at"));
  assert.strictEqual(at, 3, "the caret sits on the next empty slot");
  assert.strictEqual(cells(doc).filter(c => c.className.includes("filled")).length, 3, "three filled");
});

t("typing past the word's length is shown as over-length rather than silently accepted", () => {
  const { doc, h } = makeTurnZone();
  h.enterEsRound({ length: 6 });
  h.typeIt("bananas");
  assert.strictEqual(cells(doc).length, 7, "the extra letter gets a slot of its own");
  assert.ok(cells(doc)[6].className.includes("over"), "…marked as past the end");
});

t("a long word falls back to plain text instead of wrapping into a wall of boxes", () => {
  const { doc, h } = makeTurnZone();
  h.enterEsRound({ length: 20 });
  h.typeIt("kaleidoscopically");
  const el = doc.getElementById("answerEcho");
  assert.ok(el.className.includes("plain"), "no tiles for a 20-letter word");
  assert.strictEqual(cells(doc).length, 0, "…none at all");
  assert.ok(el.textContent.includes("KALEIDOSCOPICALLY"), "the answer is still readable");
});

t("the echo disappears when the round closes — it never lingers over a dead round", () => {
  const { doc, h } = makeTurnZone();
  h.enterEsRound({ length: 6 });
  h.typeIt("banana");
  h.closeRound();
  assert.strictEqual(cells(doc).length, 0, "no slots");
  assert.ok(!doc.getElementById("answerEcho").className.includes("show"), "and nothing shown");
});

section("the hint line carries the round state, because nothing else can");

t("an open round says the answer has not been sent yet", () => {
  const { doc, h } = makeTurnZone();
  h.enterEsRound({ length: 7 });
  h.renderEsStatus();
  assert.ok(/7 letters/.test(doc.getElementById("wordHint").textContent), "the letter count survives");
  assert.ok(/not sent/.test(doc.getElementById("wordHint").textContent), "…alongside the round state");
});

t("locking in says so, with how much of the room has answered", () => {
  const { doc, h } = makeTurnZone();
  h.enterEsRound({ length: 7 });
  h.lock(true); h.counts(2, 3);
  const txt = doc.getElementById("wordHint").textContent;
  assert.ok(/answer in/.test(txt), "GO produced a visible change");
  assert.ok(/2\/3 answered/.test(txt), "and the room's progress rides along");
  assert.ok(/7 letters/.test(txt), "without losing the letter count");
});

t("editing after locking in drops back to unsent — a tick never sits over a changed answer", () => {
  const { doc, h } = makeTurnZone();
  h.enterEsRound({ length: 6 });
  h.typeIt("banana"); h.lock(true);
  assert.ok(/answer in/.test(doc.getElementById("wordHint").textContent), "locked");
  h.lock(false);
  assert.ok(/not sent/.test(doc.getElementById("wordHint").textContent),
    "the stored answer is stale until GO is pressed again, and it says so");
});

section("other people's typing waits until yours is in");

t("a preview arriving mid-answer is HELD, not painted over your own word", () => {
  const { doc, h } = makeTurnZone();
  h.enterEsRound({ length: 6 });
  h.typeIt("ban");
  assert.strictEqual(h.midAnswer(), true, "an unsent answer is in the box");
  h.showTypingPreview("Bea", "", "p2", { masked: true, length: 4 });
  assert.ok(!doc.getElementById("typingBubble").className.includes("show"),
    "nothing is shown while the player is still typing");
  assert.strictEqual(echoText(doc), "BAN···", "and their own answer is untouched");
});

t("…and goes up the moment they lock in", () => {
  const { doc, h } = makeTurnZone();
  h.enterEsRound({ length: 6 });
  h.typeIt("ban");
  h.showTypingPreview("Bea", "", "p2", { masked: true, length: 4 });
  h.lock(true);
  const bubble = doc.getElementById("typingBubble");
  assert.ok(bubble.className.includes("show"), "the held preview is released");
  assert.ok(bubble.textContent.includes("Bea"), "…named");
  assert.ok(bubble.textContent.includes("●●●●"), "…as four dots, one per character");
});

t("an Everyone Spells preview can never carry letters, even if the server sent some", () => {
  // Defence in depth: the server masks (see server.integration.js), and the
  // renderer for a masked frame prints dots from the LENGTH and nothing else.
  const { doc, h } = makeTurnZone();
  h.enterEsRound({ length: 6 });
  h.lock(true);
  h.showTypingPreview("Bea", "banana", "p2", { masked: true, length: 6 });
  const shown = doc.getElementById("typingBubble").textContent;
  assert.ok(!/banana/i.test(shown), "the letters are not rendered");
  assert.ok(shown.includes("●●●●●●"), "only their count is");
});

t("Passed Bomb still shows the holder's real letters — the masking is mode-specific", () => {
  const { doc, h } = makeTurnZone();
  h.passedBombTurn("p2");
  h.showTypingPreview("Bea", "hors", "p2");
  const bubble = doc.getElementById("typingBubble");
  assert.ok(bubble.className.includes("show"), "shown");
  assert.strictEqual(bubble.textContent, "hors", "with the letters, exactly as before");
});

t("an empty preview clears the bubble and drops anything held", () => {
  const { doc, h } = makeTurnZone();
  h.enterEsRound({ length: 6 });
  h.lock(true);
  h.showTypingPreview("Bea", "", "p2", { masked: true, length: 4 });
  h.showTypingPreview("Bea", "", "p2", { masked: true, length: 0 });
  assert.ok(!doc.getElementById("typingBubble").className.includes("show"), "gone");
});

section("the server contract this UI depends on");

t("Everyone Spells sends a letter count, masks previews, announces lock-ins and allows a replay", () => {
  const server = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
  assert.ok(/startEveryoneRound[\s\S]{0,2200}?emit\("word_hint"/.test(server),
    "an Everyone Spells round publishes the word's length");
  assert.ok(/turnStyle === "everyone"[\s\S]{0,600}?masked: true/.test(server),
    "previews in this mode are masked down to a length");
  assert.ok(/emit\("es_locked"/.test(server), "a stored answer is announced as a fact");
  assert.ok(/request_repeat[\s\S]{0,900}?turnStyle === "everyone"/.test(server),
    "re-listen has an Everyone Spells branch");
});

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
