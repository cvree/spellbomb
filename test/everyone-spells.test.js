"use strict";
/* =====================================================================
   SPELLBOMB — Everyone Spells client tests
   Run: node test/everyone-spells.test.js

   Two things this file guards, both of them things that were once broken in
   ways a player felt immediately:

     1. THE COUNTDOWN. Everyone Spells is the only mode with no fuse
        broadcasts — one shared word, one shared deadline — so the bar under
        the bomb is drawn client-side from that deadline. It froze: a full
        green bar for the whole round, then a bomb out of nowhere. The cause
        was a server timestamp being measured against the browser's own clock,
        compounded by a loop that parked itself whenever the arena wasn't the
        active screen and was never explicitly cancelled or reset.

     2. WHAT THE PLAYER IS TOLD. The mode's only visible line carries the
        round state ("answer not sent", "2/3 answered") because .turn-status
        is display:none in the turn zone. It also used to carry the word's
        LENGTH, and print a row of empty letter slots above the box — help
        nobody asked for and nobody could switch off. That is now the Word
        Length Helper, off unless this browser turned it on, and the round
        state has to survive without it.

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
const SERVER_JS = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");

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
    window.WORD_LENGTH_HELPER=false;   // the shipped default; tests opt in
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
    // \`helper\` is the player's Word Length Helper preference, off by default
    // exactly as a fresh browser has it.
    function enterEsRound({length=6, helper=false}={}){
      window.WORD_LENGTH_HELPER=!!helper;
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
      // What the Settings toggle does: flip the flag, repaint from the values
      // the last hint already carried.
      setHelper(v){ window.WORD_LENGTH_HELPER=!!v; renderWordHint(); },
      passedBombTurn(holder){ isEveryoneTurn=false; myTurn=false; typingOpen=true;
        currentHolderId=holder; $("answerInput").readOnly=true; },
    };
  `);
  return { dom, w, doc: w.document, h: w.__h, $: id => w.document.getElementById(id) };
}
const cells = doc => [...doc.querySelectorAll("#answerEcho .ae-cell")];
const echoText = doc => cells(doc).map(c => c.textContent || "·").join("");
const hint = doc => doc.getElementById("wordHint").textContent;

/* ---------------------------------------------------------------------------
   The countdown harness: the real timer functions, a clock we control, and a
   frame pump instead of a browser's. Everything the bar touches is in the DOM
   under its shipped id, so a rename breaks the test rather than passing it.
   --------------------------------------------------------------------------- */
function makeTimer({ startScreen = "game" } = {}) {
  const dom = new JSDOM(`<!doctype html><html><body>
    <div class="timebar arena-timebar"><i id="timeFill"></i></div>
    <div id="bombWrap">
      <i id="fuseLine"></i><i id="fuseSpark"></i>
      <svg><circle id="fuseRingArc"></circle></svg>
    </div>
  </body></html>`, { runScripts: "dangerously", pretendToBeVisual: true });
  const w = dom.window;
  w.eval(`
    const $ = id => document.getElementById(id);
    /* A clock this test owns. The shipped code reads Date.now() and nothing
       else, so replacing it is enough to run a whole round in microseconds. */
    let CLOCK=1700000000000;
    Date.now = () => CLOCK;
    /* A frame pump. requestAnimationFrame in jsdom is wall-clock driven, which
       would make every assertion below a race; this makes "a frame happened"
       an instruction rather than a hope, and it records cancellations so the
       stop path can be asserted instead of inferred. */
    let rafSeq=0, rafQueue=[], cancelled=[];
    window.requestAnimationFrame = fn => { rafSeq++; rafQueue.push({id:rafSeq, fn}); return rafSeq; };
    window.cancelAnimationFrame = id => { cancelled.push(id); rafQueue = rafQueue.filter(e => e.id!==id); };

    let CURRENT_SCREEN=${JSON.stringify(startScreen)};
    let isEveryoneTurn=true;
    window._turnTimeMs=0;
    ${extractFunction(GAME_JS, "setTimerFill")}
    ${extractFunction(GAME_JS, "noteServerNow")}
    ${extractFunction(GAME_JS, "serverNow")}
    ${extractFunction(GAME_JS, "esRemainingRatio")}
    ${extractFunction(GAME_JS, "esTimerTick")}
    ${extractFunction(GAME_JS, "startEsTimer")}
    ${extractFunction(GAME_JS, "stopEsTimer")}
    // The module-level state those functions close over, declared exactly as
    // game.js declares it.
    ${/let SERVER_CLOCK_SKEW=\d+;/.exec(GAME_JS)[0]}
    ${/let esTimerRaf=null;/.exec(GAME_JS)[0]}
    ${/let esDeadlineAt=0;.*/.exec(GAME_JS)[0]}
    ${/let esTotalMs=0;.*/.exec(GAME_JS)[0]}
    window.__t={
      // Run every frame the loop has queued, once — i.e. one animation frame.
      frame(){ const q=rafQueue; rafQueue=[]; q.forEach(e=>e.fn()); },
      advance(ms){ CLOCK+=ms; },
      now(){ return CLOCK; },
      // Percentage width the desktop bar is actually showing.
      width(){ return parseFloat($("timeFill").style.width) || 0; },
      // How far round the mobile ring has been wound. 0 = full, 515.22 = empty.
      ringOffset(){ return parseFloat($("fuseRingArc").style.strokeDashoffset) || 0; },
      pending(){ return rafQueue.length; },
      cancels(){ return cancelled.length; },
      screen(s){ CURRENT_SCREEN=s; },
      mode(v){ isEveryoneTurn=v; },
      noteServerNow, startEsTimer, stopEsTimer, setTimerFill,
      remaining(){ return esRemainingRatio(); },
      /* What the client does when typing_open lands: line the clocks up, then
         arm from the server's deadline and the announced round length. Mirrors
         the shipped handler. */
      typingOpen({deadline, totalMs, now}){
        noteServerNow(now);
        window._turnTimeMs = totalMs;
        startEsTimer({deadline, totalMs});
      },
    };
  `);
  return { dom, w, T: w.__t };
}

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

section("Word Length Helper: off unless this browser asked for it");

/* The default is read straight out of the shipped line rather than restated
   here, so "OFF by default" can only pass if game.js really says so. */
function helperDefaultIn(stored) {
  const line = /window\.WORD_LENGTH_HELPER\s*=[^;]+;/.exec(GAME_JS);
  assert.ok(line, "game.js no longer initialises window.WORD_LENGTH_HELPER");
  const dom = new JSDOM("<!doctype html>", { runScripts: "dangerously", url: "https://spellbomb.test/" });
  if (stored !== null) dom.window.localStorage.setItem("spellbomb_word_length_helper", stored);
  dom.window.eval(line[0]);
  return dom.window.WORD_LENGTH_HELPER;
}

t("a browser that has never seen the setting gets it OFF", () => {
  assert.strictEqual(helperDefaultIn(null), false,
    "no stored key must mean no helper — existing players get the plain game");
});

t("only the exact string \"on\" turns it on", () => {
  assert.strictEqual(helperDefaultIn("on"), true, "\"on\" is on");
  assert.strictEqual(helperDefaultIn("off"), false, "\"off\" is off");
  assert.strictEqual(helperDefaultIn(""), false, "an empty value is off");
  assert.strictEqual(helperDefaultIn("true"), false, "…and so is anything else, rather than truthy-ing into on");
});

t("it is stored under the published key, and it is a personal setting, not a room one", () => {
  assert.ok(GAME_JS.includes('localStorage.getItem("spellbomb_word_length_helper")'), "read from localStorage");
  assert.ok(GAME_JS.includes('localStorage.setItem("spellbomb_word_length_helper",v)'), "…and written back to it");
  // A room/host setting would have to exist on the server to be enforced.
  // This one must not: it changes what YOU see and nothing about the game.
  assert.ok(!/word_length_helper|wordLengthHelper/.test(SERVER_JS),
    "the server must know nothing about it — a host cannot set it for the room");
  assert.ok(!/wordLengthHelper/.test(fs.readFileSync(path.join(__dirname, "..", "public", "js", "settings-schema.js"), "utf8")),
    "…and it is not a room setting in the shared schema");
});

t("Settings has the toggle, with a description of what it does", () => {
  const settings = INDEX_HTML.slice(INDEX_HTML.indexOf('id="screen-settings"'), INDEX_HTML.indexOf('id="screen-about"'));
  assert.ok(/id="setWordHelper"/.test(settings), "the toggle is on the Settings screen");
  assert.ok(/Word Length Helper/.test(settings), "…named");
  assert.ok(/word length and letter slots/i.test(settings), "…and described");
  assert.ok(/segInit\("setWordHelper"/.test(GAME_JS), "and it is wired up like every other toggle");
});

section("with the helper OFF, nothing tells you how long the word is");

t("no blank slots are rendered", () => {
  const { doc, h } = makeTurnZone();
  h.enterEsRound({ length: 7 });
  assert.strictEqual(cells(doc).length, 0, "no letter slots at all");
  assert.strictEqual(doc.getElementById("answerEcho").className, "answer-echo",
    "the strip is not shown — an empty row of boxes IS the letter count");
});

t("no \"7 letters\" is printed on the hint line", () => {
  const { doc, h } = makeTurnZone();
  h.enterEsRound({ length: 7 });
  h.renderEsStatus();
  assert.ok(!/letters/.test(hint(doc)), "the count is gone: " + JSON.stringify(hint(doc)));
  assert.ok(!/\b7\b/.test(hint(doc)), "…and not leaking as a bare number either");
});

t("typing does not reveal the remaining letters either", () => {
  const { doc, h } = makeTurnZone();
  h.enterEsRound({ length: 7 });
  h.typeIt("bana");
  assert.strictEqual(cells(doc).length, 0, "no slots appear once you start typing");
  assert.strictEqual(doc.getElementById("answerEcho").textContent, "",
    "and nothing counts down how many are left");
});

t("a long word doesn't leak the count through the plain-text fallback", () => {
  // The >13-letter path prints "N letters" when the box is empty. That is the
  // helper too, and it must not survive the helper being off.
  const { doc, h } = makeTurnZone();
  h.enterEsRound({ length: 20 });
  assert.ok(!/letters/.test(doc.getElementById("answerEcho").textContent), "no count in the echo");
  h.typeIt("kaleidoscopically");
  assert.strictEqual(doc.getElementById("answerEcho").textContent, "", "…and none once typing starts");
});

t("Passed Bomb is covered by the same switch — the helper is not mode-specific", () => {
  const { doc, h } = makeTurnZone();
  h.passedBombTurn("me1");
  h.renderWordHint({ length: 9, tier: "hard" });
  assert.ok(!/9 letters/.test(hint(doc)), "no count on a passed-bomb turn either");
  assert.ok(/hard word/.test(hint(doc)), "…while the difficulty, which is not the helper, still shows");
});

section("with the helper ON, the slots and the count come back exactly as they were");

t("an open round with a known length shows one empty slot per letter", () => {
  const { doc, h } = makeTurnZone();
  h.enterEsRound({ length: 6, helper: true });
  assert.strictEqual(cells(doc).length, 6, "six letters, six slots");
  assert.ok(doc.getElementById("answerEcho").className.includes("show"), "and it is visible");
});

t("typing fills the slots left to right and marks where the next letter lands", () => {
  const { doc, h } = makeTurnZone();
  h.enterEsRound({ length: 6, helper: true });
  h.typeIt("ban");
  assert.strictEqual(echoText(doc), "BAN···", "the typed letters are printed, uppercase");
  const at = cells(doc).findIndex(c => c.className.includes("at"));
  assert.strictEqual(at, 3, "the caret sits on the next empty slot");
  assert.strictEqual(cells(doc).filter(c => c.className.includes("filled")).length, 3, "three filled");
});

t("typing past the word's length is shown as over-length rather than silently accepted", () => {
  const { doc, h } = makeTurnZone();
  h.enterEsRound({ length: 6, helper: true });
  h.typeIt("bananas");
  assert.strictEqual(cells(doc).length, 7, "the extra letter gets a slot of its own");
  assert.ok(cells(doc)[6].className.includes("over"), "…marked as past the end");
});

t("a long word falls back to plain text instead of wrapping into a wall of boxes", () => {
  const { doc, h } = makeTurnZone();
  h.enterEsRound({ length: 20, helper: true });
  h.typeIt("kaleidoscopically");
  const el = doc.getElementById("answerEcho");
  assert.ok(el.className.includes("plain"), "no tiles for a 20-letter word");
  assert.strictEqual(cells(doc).length, 0, "…none at all");
  assert.ok(el.textContent.includes("KALEIDOSCOPICALLY"), "the answer is still readable");
});

t("the letter count is back on the hint line", () => {
  const { doc, h } = makeTurnZone();
  h.enterEsRound({ length: 7, helper: true });
  h.renderEsStatus();
  assert.ok(/7 letters/.test(hint(doc)), "the count is shown for a player who asked for it");
});

t("flipping the setting mid-round takes effect immediately, both ways", () => {
  const { doc, h } = makeTurnZone();
  h.enterEsRound({ length: 7 });
  h.typeIt("ban");
  assert.strictEqual(cells(doc).length, 0, "off: nothing");
  h.setHelper(true);
  assert.strictEqual(cells(doc).length, 7, "on: the slots appear without waiting for the next word");
  assert.ok(/7 letters/.test(hint(doc)), "…and so does the count");
  h.setHelper(false);
  assert.strictEqual(cells(doc).length, 0, "off again: gone again");
  assert.ok(!/letters/.test(hint(doc)), "…count too");
});

t("the echo disappears when the round closes — it never lingers over a dead round", () => {
  const { doc, h } = makeTurnZone();
  h.enterEsRound({ length: 6, helper: true });
  h.typeIt("banana");
  h.closeRound();
  assert.strictEqual(cells(doc).length, 0, "no slots");
  assert.ok(!doc.getElementById("answerEcho").className.includes("show"), "and nothing shown");
});

section("the round state still reaches the player with the helper off");

t("an open round says the answer has not been sent yet, and says only that", () => {
  const { doc, h } = makeTurnZone();
  h.enterEsRound({ length: 7 });
  h.renderEsStatus();
  assert.ok(/not sent/.test(hint(doc)), "the round state survives losing the letter count");
  assert.strictEqual(hint(doc), "✏️ not sent",
    "…on its own, with no empty separator left where the count used to be");
});

t("locking in says so, with how much of the room has answered", () => {
  const { doc, h } = makeTurnZone();
  h.enterEsRound({ length: 7 });
  h.lock(true); h.counts(2, 3);
  assert.strictEqual(hint(doc), "✅ answer in · 2/3 answered",
    "GO produced a visible change, and the room's progress rides along");
  assert.ok(!/letters/.test(hint(doc)), "without the word's length coming back in through the state line");
});

t("editing after locking in drops back to unsent — a tick never sits over a changed answer", () => {
  const { doc, h } = makeTurnZone();
  h.enterEsRound({ length: 6 });
  h.typeIt("banana"); h.lock(true);
  assert.ok(/answer in/.test(hint(doc)), "locked");
  h.lock(false);
  assert.ok(/not sent/.test(hint(doc)),
    "the stored answer is stale until GO is pressed again, and it says so");
});

t("the same state line, with the helper on, keeps the count in front of it", () => {
  const { doc, h } = makeTurnZone();
  h.enterEsRound({ length: 7, helper: true });
  h.lock(true); h.counts(2, 3);
  assert.strictEqual(hint(doc), "7 letters · ✅ answer in · 2/3 answered",
    "on, it is the line it always was");
});

section("other people's typing waits until yours is in");

t("a preview arriving mid-answer is HELD, not painted over your own word", () => {
  const { doc, h } = makeTurnZone();
  h.enterEsRound({ length: 6, helper: true });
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

/* ============================================================ */
section("the countdown: it has to move, every frame, for the whole round");

t("arming the round paints a full bar before a single frame has run", () => {
  // The freeze looked like "the bar never moves"; part of it was that the bar
  // never got a FIRST value either, so it showed the previous round's width
  // until the first frame landed.
  const { T } = makeTimer();
  T.typingOpen({ deadline: T.now() + 8000, totalMs: 8000, now: T.now() });
  assert.strictEqual(T.width(), 100, "full, immediately, with no frame pumped");
});

t("it visibly narrows as the round burns", () => {
  const { T } = makeTimer();
  T.typingOpen({ deadline: T.now() + 8000, totalMs: 8000, now: T.now() });
  const start = T.width();
  T.advance(2000); T.frame();
  const after = T.width();
  assert.ok(after < start, `the bar must shrink: ${start}% → ${after}%`);
  assert.ok(Math.abs(after - 75) < 0.5, `2s of an 8s round is a quarter gone, got ${after}%`);
});

t("it keeps updating for the ENTIRE round, ending empty", () => {
  const { T } = makeTimer();
  T.typingOpen({ deadline: T.now() + 8000, totalMs: 8000, now: T.now() });
  const seen = [T.width()];
  for (let i = 0; i < 8; i++) { T.advance(1000); T.frame(); seen.push(T.width()); }
  for (let i = 1; i < seen.length; i++) {
    assert.ok(seen[i] < seen[i - 1], `frame ${i} did not move: ${seen.join(" → ")}`);
  }
  assert.strictEqual(seen[seen.length - 1], 0, "the round ends on an empty bar");
  assert.ok(T.pending() > 0, "and the loop is still armed rather than having quietly parked");
});

t("every frame moves it — not just the ones a whole second apart", () => {
  const { T } = makeTimer();
  T.typingOpen({ deadline: T.now() + 8000, totalMs: 8000, now: T.now() });
  let prev = T.width();
  for (let i = 0; i < 30; i++) {          // ~half a second at 60fps
    T.advance(16); T.frame();
    const now = T.width();
    assert.ok(now < prev, `a 16ms frame left the bar at ${now}%`);
    prev = now;
  }
});

t("the mobile ring winds down with the bar, from the same ratio", () => {
  const { T } = makeTimer();
  T.typingOpen({ deadline: T.now() + 8000, totalMs: 8000, now: T.now() });
  const full = T.ringOffset();
  T.advance(4000); T.frame();
  const half = T.ringOffset();
  assert.ok(half > full, `the ring must wind on too: ${full} → ${half}`);
  assert.ok(Math.abs(half - 515.22 / 2) < 2, `halfway through is halfway round, got ${half}`);
});

section("the countdown: the things that used to freeze it");

t("a browser clock minutes away from the server's still counts down", () => {
  // THE bug. `deadline - Date.now()` with a server five minutes ahead is a
  // remaining time longer than the whole round, which clamps to 1 and pins the
  // bar full until the bomb lands out of nowhere.
  const { T } = makeTimer();
  const serverClock = T.now() + 5 * 60 * 1000;      // this device is 5 minutes slow
  T.typingOpen({ deadline: serverClock + 8000, totalMs: 8000, now: serverClock });
  assert.strictEqual(T.width(), 100, "starts full");
  T.advance(4000); T.frame();
  assert.ok(Math.abs(T.width() - 50) < 0.5, `half the round, half the bar — got ${T.width()}%`);
});

t("…and so does one running ahead of the server", () => {
  const { T } = makeTimer();
  const serverClock = T.now() - 5 * 60 * 1000;      // this device is 5 minutes fast
  T.typingOpen({ deadline: serverClock + 8000, totalMs: 8000, now: serverClock });
  assert.strictEqual(T.width(), 100, "not already empty");
  T.advance(6000); T.frame();
  assert.ok(Math.abs(T.width() - 25) < 0.5, `got ${T.width()}%`);
});

t("a server that sends no clock at all is no worse than it was", () => {
  // Backwards compatibility: an old server omits `now`, the skew stays 0, and
  // the maths falls back to comparing against the local clock.
  const { T } = makeTimer();
  T.typingOpen({ deadline: T.now() + 8000, totalMs: 8000, now: undefined });
  assert.strictEqual(T.width(), 100, "still starts full");
  T.advance(2000); T.frame();
  assert.ok(Math.abs(T.width() - 75) < 0.5, `got ${T.width()}%`);
});

t("the arena being off screen pauses the painting, never the round", () => {
  // The old loop parked itself on CURRENT_SCREEN!=="game" and could only be
  // restarted by onScreenShown. Anything that opened a round while the screen
  // was still switching stranded the countdown for good.
  const { T } = makeTimer({ startScreen: "shop" });
  T.typingOpen({ deadline: T.now() + 8000, totalMs: 8000, now: T.now() });
  T.advance(1000); T.frame();
  assert.ok(T.pending() > 0, "the loop stayed alive with the arena off screen");
  T.advance(3000); T.frame();
  T.screen("game");
  T.advance(0); T.frame();
  assert.ok(Math.abs(T.width() - 50) < 0.5,
    `coming back mid-round shows the round's real position, got ${T.width()}%`);
});

t("coming back to the arena re-arms without restarting the clock", () => {
  const { T } = makeTimer();
  T.typingOpen({ deadline: T.now() + 8000, totalMs: 8000, now: T.now() });
  T.advance(6000); T.frame();
  T.screen("shop"); T.frame();
  T.screen("game");
  T.startEsTimer();                 // what onScreenShown does: no deadline argument
  assert.ok(Math.abs(T.width() - 25) < 0.5,
    `the bar must resume at 25%, not snap back to full — got ${T.width()}%`);
});

t("a reconnect mid-round resumes from the server's deadline, not from 100%", () => {
  // The resync sends the round's ORIGINAL deadline plus its full length. Two
  // seconds left of an eight-second round is a quarter of a bar, and anything
  // that draws it full has just handed the player four seconds they don't have.
  const { T } = makeTimer();
  T.typingOpen({ deadline: T.now() + 2000, totalMs: 8000, now: T.now() });
  assert.ok(Math.abs(T.width() - 25) < 0.5, `got ${T.width()}% for 2s left of 8s`);
  T.advance(1000); T.frame();
  assert.ok(Math.abs(T.width() - 12.5) < 0.5, "…and it carries on from there");
});

t("a round whose length never arrived is measured from what's left of it", () => {
  // Rather than the old hardcoded 8000, which drew the wrong slope for every
  // round that wasn't eight seconds long.
  const { T } = makeTimer();
  T.noteServerNow(T.now());
  T.startEsTimer({ deadline: T.now() + 5000 });    // no totalMs, none announced
  assert.strictEqual(T.width(), 100, "starts full");
  T.advance(2500); T.frame();
  assert.ok(Math.abs(T.width() - 50) < 1, `half of what it had, got ${T.width()}%`);
});

t("typing_close stops the loop outright", () => {
  const { T } = makeTimer();
  T.typingOpen({ deadline: T.now() + 8000, totalMs: 8000, now: T.now() });
  T.advance(2000); T.frame();
  const before = T.width();
  T.stopEsTimer();                                  // what the typing_close handler calls
  assert.strictEqual(T.cancels(), 1, "the pending frame was cancelled, not left to expire");
  assert.strictEqual(T.pending(), 0, "nothing is queued");
  T.advance(4000); T.frame();
  assert.strictEqual(T.width(), before, "and no further frame repaints the bar");
  assert.strictEqual(T.remaining(), 0, "the round's deadline is forgotten with it");
});

t("leaving the mode parks the loop even if nothing cancelled it", () => {
  const { T } = makeTimer();
  T.typingOpen({ deadline: T.now() + 8000, totalMs: 8000, now: T.now() });
  T.mode(false);                                     // a Passed Bomb turn_start
  T.frame();
  assert.strictEqual(T.pending(), 0, "the loop parked itself rather than running all match");
});

t("the round is reset at the top of every new one", () => {
  const handler = GAME_JS.slice(GAME_JS.indexOf('socket.on("es_round_start"'));
  const body = handler.slice(0, handler.indexOf("\n});"));
  assert.ok(/stopEsTimer\(\);\s*setTimerFill\(1\)/.test(body),
    "a new round drops the old clock and puts the bar back to full");
  assert.ok(/window\._turnTimeMs\s*=\s*\(turnTime\|\|8\)\*1000/.test(body),
    "…and the round length is stored in THIS handler, which runs before typing_open reads it");
  // One es_round_start listener owns _turnTimeMs. Two listeners for the same
  // event, one of them setting the value the other's typing_open depends on,
  // is exactly the ordering hazard this mode used to carry.
  const all = GAME_JS.match(/socket\.on\("es_round_start"/g) || [];
  assert.strictEqual(all.length, 1, "there must be exactly one es_round_start handler");
});

t("typing_open arms the timer with the server's numbers, not a local guess", () => {
  const handler = GAME_JS.slice(GAME_JS.indexOf('socket.on("typing_open"'));
  const body = handler.slice(0, handler.indexOf("\n});"));
  assert.ok(/noteServerNow\(srvNow\)/.test(body), "the two clocks are lined up first");
  assert.ok(/startEsTimer\(\{deadline:dl, totalMs:window\._turnTimeMs\}\)/.test(body),
    "and the countdown is armed from the authoritative deadline + duration");
  const close = GAME_JS.slice(GAME_JS.indexOf('socket.on("typing_close"'));
  assert.ok(/stopEsTimer\(\)/.test(close.slice(0, close.indexOf("\n});"))),
    "typing_close stops it");
});

section("Passed Bomb's own timer is untouched");

t("setTimerFill still maps a ratio straight onto the bar's width", () => {
  const { T } = makeTimer();
  T.setTimerFill(1);   assert.strictEqual(T.width(), 100, "full");
  T.setTimerFill(0.5); assert.strictEqual(T.width(), 50, "half");
  T.setTimerFill(0);   assert.strictEqual(T.width(), 0, "empty");
  T.setTimerFill(4);   assert.strictEqual(T.width(), 100, "clamped high");
  T.setTimerFill(-2);  assert.strictEqual(T.width(), 0, "clamped low");
});

t("a Passed Bomb turn still opens on a full bar, driven by the fuse and not by this loop", () => {
  const handler = GAME_JS.slice(GAME_JS.indexOf('socket.on("typing_open"'));
  const body = handler.slice(0, handler.indexOf("\n});"));
  assert.ok(/if\(!everyone\)\{ turnTimerActive=true; lastFuseFrac=0; setTimerFill\(1\); \}/.test(body),
    "the non-everyone branch is exactly as it was");
  assert.ok(!/startEsTimer/.test(body.slice(0, body.indexOf("if(everyone){ renderEsStatus()"))),
    "…and nothing arms the Everyone Spells clock on a passed-bomb turn");
  const fuse = GAME_JS.slice(GAME_JS.indexOf('socket.on("fuse"'));
  assert.ok(/const remaining=1-f;\s*setTimerFill\(remaining\);/.test(fuse.slice(0, fuse.indexOf("\n});"))),
    "the fuse handler still paints from the server's frac");
});

t("the Everyone Spells loop can never repaint over a Passed Bomb fuse", () => {
  const tick = extractFunction(GAME_JS, "esTimerTick");
  assert.ok(/isEveryoneTurn/.test(tick), "it refuses to draw outside its own mode");
  const { T } = makeTimer();
  T.typingOpen({ deadline: T.now() + 8000, totalMs: 8000, now: T.now() });
  T.mode(false);
  T.setTimerFill(0.9);                 // a fuse broadcast lands
  T.advance(7000); T.frame();
  assert.strictEqual(T.width(), 90, "the fuse's value survives — the ES loop did not touch it");
});

section("the server contract this UI depends on");

t("Everyone Spells sends a letter count, masks previews, announces lock-ins and allows a replay", () => {
  assert.ok(/startEveryoneRound[\s\S]{0,2200}?emit\("word_hint"/.test(SERVER_JS),
    "an Everyone Spells round publishes the word's length");
  assert.ok(/turnStyle === "everyone"[\s\S]{0,600}?masked: true/.test(SERVER_JS),
    "previews in this mode are masked down to a length");
  assert.ok(/emit\("es_locked"/.test(SERVER_JS), "a stored answer is announced as a fact");
  assert.ok(/request_repeat[\s\S]{0,900}?turnStyle === "everyone"/.test(SERVER_JS),
    "re-listen has an Everyone Spells branch");
});

t("every typing_open carries the server's own clock alongside the deadline", () => {
  const opens = SERVER_JS.match(/emit\("typing_open",\s*\{[^}]*\}/g) || [];
  assert.ok(opens.length >= 4, "expected several typing_open emits, found " + opens.length);
  opens.forEach(o => assert.ok(/now:\s*now\(\)/.test(o),
    "a deadline without the clock it was measured on is unusable: " + o));
});

t("a player who reconnects mid-round is caught up on it, deadline included", () => {
  const resume = SERVER_JS.slice(SERVER_JS.indexOf("function resumeSeat"));
  const body = resume.slice(0, resume.indexOf("\n  }\n"));
  assert.ok(/room\.running && room\.es/.test(body), "the live Everyone Spells round is resynced");
  assert.ok(/emit\("typing_open",\s*\{\s*deadline:\s*room\.es\.deadline/.test(body),
    "…with the round's ORIGINAL deadline, so their bar resumes where the round is");
  assert.ok(/turnTime:\s*room\.es\.totalMs \/ 1000/.test(body),
    "…and the full round length, so the remaining fraction can be worked out");
  // es_round_start resets the client to "not sent". For a player whose answer
  // the server is still holding, that is a lie that would have them retype one
  // they already have.
  assert.ok(/room\.es\.answers\.has\(socket\.id\)[\s\S]{0,220}?emit\("es_locked"/.test(body),
    "…and an answer that survived the drop is announced back as still in");
});

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
