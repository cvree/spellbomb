"use strict";
/* =====================================================================
   SPELLBOMB — turn-flow regression tests
   Run: node test/turn-flow.test.js

   These pin the fix for "every correct word feels like a full new round":
   the routine-pass announcement is gone, player cards keep their DOM
   identity across ordinary turn updates, a genuinely new round still gets
   its fanfare, and major events (explosion/elimination/victory) are
   untouched.

   Rather than hand-reimplementing the logic under test (which could drift
   from the real game.js and pass while the shipped code is broken), this
   file extracts the ACTUAL function source out of public/js/game.js and
   executes it inside a real DOM (jsdom), exactly like test/client-ui.test.js
   does for the shop's click wiring. If someone edits renderPlayers or
   animateBombPass in a way that reintroduces the bug, these tests run the
   real, current code and fail.
   ===================================================================== */
const { JSDOM } = require("jsdom");
const assert = require("assert");
const fs = require("fs");
const path = require("path");

let passed = 0, failed = 0;
const pending = [];
// Test bodies may be async (the DOM-identity checks await a requestAnimationFrame
// tick). A plain try/catch never sees a rejected promise — it just logs "pass"
// before the assertion even ran — so every test result is awaited in order.
function t(name, fn) {
  pending.push(async () => {
    try { await fn(); console.log("  ✅ " + name); passed++; }
    catch (e) { console.log("  ❌ " + name + "\n     " + (e && e.stack ? e.stack.split("\n").slice(0, 3).join("\n     ") : e)); failed++; }
  });
}
async function runAll() { for (const fn of pending) await fn(); }
function section(title) { pending.push(async () => console.log("\n— " + title + " —")); }

const GAME_JS = fs.readFileSync(path.join(__dirname, "..", "public", "js", "game.js"), "utf8");
/* The avatar renderer is a real dependency of patchPlayerCard now, so the
   harness loads the actual file rather than stubbing it — that way this test
   also proves avatars survive the card-patching path without re-creating nodes. */
const AVATARS_JS = fs.readFileSync(path.join(__dirname, "..", "public", "js", "avatars.js"), "utf8");

/* Pulls out the exact source of `function <name>(...) { ... }` via brace
   counting (handles nested braces/strings well enough for this file's style —
   the same technique test/client-ui.test.js's CSS-rule pin uses, applied to JS).
   The parameter list is skipped via paren-depth counting FIRST (some of these
   functions destructure with a default object, e.g. `({isNewRound=false}={})`,
   whose own `{`/`}` would otherwise be mistaken for the body). */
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

function makeGameDom() {
  const dom = new JSDOM(`<!doctype html><html><body>
    <div class="players arena-players" id="playerCards"></div>
    <div class="ghost-bar" id="ghostBar"></div>
    <div class="arena-label" id="arenaLabel"></div>
    <div class="bomb-wrap" id="bombWrap"></div>
  </body></html>`, { runScripts: "dangerously", pretendToBeVisual: true });
  const w = dom.window;
  w.eval(`
    const $ = id => document.getElementById(id);
    const FRAME_KEYS=["gold","neon","fire","ice","rainbow"];
    const BG_KEYS=["sunset","galaxy","grid","aurora","dev","mexico"];
    // Prize cosmetics ride on the same room payload as the frame/background,
    // so the card renderer resolves them through the catalog. Null here = the
    // "nobody has won anything" case, which is what these tests are about.
    let CATALOG=null;
    let ME=null, ROOM=null;
    let currentHolderId=null, lastHolderId=null;
    window.FXE=null; // no GSAP flying-bomb in this harness — guarded in the real code
    const AudioFX={ play:()=>false, playV:()=>false, whoosh(){} };
    window.SHAKE_ON=false;
    navigator.vibrate = navigator.vibrate || (()=>{});
    function arrangeArena(){} // layout math is irrelevant to DOM-identity/announcement behavior
    function updatePassArrow(){}
    ${AVATARS_JS}
    const AV = window.SBAvatars; // same binding game.js uses; the sprite itself is never fetched here
    ${extractFunction(GAME_JS, "escapeHtml")}
    ${extractFunction(GAME_JS, "frameClass")}
    ${extractFunction(GAME_JS, "bgClass")}
    ${extractFunction(GAME_JS, "applyCardBackground")}
    ${extractFunction(GAME_JS, "pulseClass")}
    ${extractFunction(GAME_JS, "showArenaLabel")}
    ${extractFunction(GAME_JS, "hideArenaLabel")}
    const NP_ANIMS=["shimmer","sheen","pulse","drift","scan"];
    const ENTRANCE_ANIMS=["descend","slide","ignite","fade","boot"];
    ${extractFunction(GAME_JS, "pzColor")}
    ${extractFunction(GAME_JS, "prizeDefault")}
    ${extractFunction(GAME_JS, "prizeItem")}
    ${extractFunction(GAME_JS, "prizeArtOf")}
    ${extractFunction(GAME_JS, "prizeBadgeHtml")}
    ${extractFunction(GAME_JS, "prizeNameHtml")}
    ${extractFunction(GAME_JS, "prizeTitleHtml")}
    ${extractFunction(GAME_JS, "playEntrance")}
    ${extractFunction(GAME_JS, "buildPlayerCard")}
    ${extractFunction(GAME_JS, "patchPlayerCard")}
    ${extractFunction(GAME_JS, "renderPlayers")}
    let HANDOFF=null;
    function paintArrowCosmetics(){}
    ${extractFunction(GAME_JS, "animateBombPass")}
    ${extractFunction(GAME_JS, "beginHandoff")}
    ${extractFunction(GAME_JS, "landHandoff")}
    ${extractFunction(GAME_JS, "computeIsNewRound")}
  `);
  return dom;
}

section("turn flow: routine pass vs new round");

t("computeIsNewRound: null lastRound (very first turn) is a new round", () => {
  const dom = makeGameDom();
  assert.strictEqual(dom.window.computeIsNewRound(1, null), true);
});
t("computeIsNewRound: same round number is NOT a new round (routine pass)", () => {
  const dom = makeGameDom();
  assert.strictEqual(dom.window.computeIsNewRound(3, 3), false);
});
t("computeIsNewRound: a changed round number IS a new round", () => {
  const dom = makeGameDom();
  assert.strictEqual(dom.window.computeIsNewRound(4, 3), true);
});

t("routine bomb pass: no center-screen announcement appears", async () => {
  const dom = makeGameDom();
  const { window: w, window: { document: doc } } = dom;
  w.renderPlayers({ holder: "p1", players: [
    { id: "p1", name: "Alice", hearts: 3, alive: true, color: "#fff" },
    { id: "p2", name: "Bob", hearts: 3, alive: true, color: "#fff" }
  ] });
  w.animateBombPass("p1", { isNewRound: true }); // seed lastHolderId, first-turn fanfare allowed
  await new Promise(r => w.requestAnimationFrame(() => setTimeout(r, 10)));
  doc.getElementById("arenaLabel").textContent = ""; // reset — only care about the NEXT pass
  doc.getElementById("arenaLabel").className = "arena-label";
  w.animateBombPass("p2", { isNewRound: false }); // routine same-round pass
  await new Promise(r => w.requestAnimationFrame(() => setTimeout(r, 10)));
  assert.strictEqual(doc.getElementById("arenaLabel").textContent, "", "no 'BOMB PASSED!'/'YOUR TURN!' text on a routine pass");
  assert.ok(!doc.getElementById("arenaLabel").className.includes("show"), "the label never becomes visible on a routine pass");
});

t("a genuinely new round still shows the big announcement", async () => {
  const dom = makeGameDom();
  const { window: w, window: { document: doc } } = dom;
  w.renderPlayers({ holder: "p1", players: [
    { id: "p1", name: "Alice", hearts: 3, alive: true, color: "#fff" },
    { id: "p2", name: "Bob", hearts: 3, alive: true, color: "#fff" }
  ] });
  w.animateBombPass("p1", { isNewRound: true });
  await new Promise(r => w.requestAnimationFrame(() => setTimeout(r, 10)));
  doc.getElementById("arenaLabel").textContent = "";
  w.animateBombPass("p2", { isNewRound: true }); // e.g. first turn of the round after an explosion
  await new Promise(r => w.requestAnimationFrame(() => setTimeout(r, 10)));
  assert.strictEqual(doc.getElementById("arenaLabel").textContent, "BOMB PASSED!", "the new-round fanfare still fires");
  assert.ok(doc.getElementById("arenaLabel").className.includes("show"), "the label is visible for a genuine new round");
});

t("the routine-pass 'PASSED!' banner is gone from the source (successPassFx)", () => {
  const fn = extractFunction(GAME_JS, "successPassFx");
  assert.ok(!/showArenaLabel/.test(fn), "successPassFx no longer calls showArenaLabel — it fires on every correct answer, which is always a routine pass");
  assert.ok(/success-pop/.test(fn), "the bomb's success-pop reaction is still kept");
});

section("turn flow: player-card DOM identity survives routine updates");

t("an existing player's card node is the SAME element after a routine holder change", () => {
  const dom = makeGameDom();
  const w = dom.window, doc = w.document;
  const state1 = { holder: "p1", players: [
    { id: "p1", name: "Alice", hearts: 3, alive: true, color: "#fff" },
    { id: "p2", name: "Bob", hearts: 3, alive: true, color: "#fff" }
  ] };
  w.renderPlayers(state1);
  const cardBefore = doc.getElementById("pc-p1");
  const avatarBefore = cardBefore.querySelector('[data-role="avatar"]');
  const nameBefore = cardBefore.querySelector('[data-role="name"]');
  assert.ok(cardBefore, "card exists after first render");

  const state2 = { holder: "p2", players: [
    { id: "p1", name: "Alice", hearts: 3, alive: true, color: "#fff" },
    { id: "p2", name: "Bob", hearts: 3, alive: true, color: "#fff" }
  ] };
  w.renderPlayers(state2); // routine: only the holder changed

  const cardAfter = doc.getElementById("pc-p1");
  assert.strictEqual(cardAfter, cardBefore, "the player-1 card is the exact same DOM node, not a rebuilt one");
  assert.strictEqual(cardAfter.querySelector('[data-role="avatar"]'), avatarBefore, "the avatar element was not recreated");
  assert.strictEqual(cardAfter.querySelector('[data-role="name"]'), nameBefore, "the name element was not recreated");
  assert.ok(!cardAfter.classList.contains("current"), "p1 is no longer the current holder");
  assert.ok(doc.getElementById("pc-p2").classList.contains("current"), "p2 is now the current holder");
});

t("hearts changing updates text in place without recreating the card", () => {
  const dom = makeGameDom();
  const w = dom.window, doc = w.document;
  w.renderPlayers({ holder: "p1", players: [{ id: "p1", name: "Alice", hearts: 3, alive: true, color: "#fff" }] });
  const card = doc.getElementById("pc-p1");
  const heartsEl = card.querySelector('[data-role="hearts"]');
  w.renderPlayers({ holder: "p1", players: [{ id: "p1", name: "Alice", hearts: 2, alive: true, color: "#fff" }] });
  assert.strictEqual(doc.getElementById("pc-p1"), card, "same card node");
  assert.strictEqual(card.querySelector('[data-role="hearts"]'), heartsEl, "same hearts node");
  assert.strictEqual(heartsEl.textContent, "❤️❤️", "hearts text reflects the new count");
});

t("a routine update never calls the entrance-pop animation on an existing card", () => {
  const dom = makeGameDom();
  const w = dom.window, doc = w.document;
  w.renderPlayers({ holder: "p1", players: [{ id: "p1", name: "Alice", hearts: 3, alive: true, color: "#fff" }] });
  const card = doc.getElementById("pc-p1");
  card.classList.remove("pass-in"); // clear whatever the initial mount pop left
  w.renderPlayers({ holder: "p1", players: [{ id: "p1", name: "Alice", hearts: 2, alive: true, color: "#fff" }] });
  assert.ok(!card.classList.contains("pass-in"), "no replayed entrance animation from a routine hearts update");
});

t("a player joining adds only a new card — existing cards are untouched", () => {
  const dom = makeGameDom();
  const w = dom.window, doc = w.document;
  w.renderPlayers({ holder: "p1", players: [{ id: "p1", name: "Alice", hearts: 3, alive: true, color: "#fff" }] });
  const existingCard = doc.getElementById("pc-p1");
  w.renderPlayers({ holder: "p1", players: [
    { id: "p1", name: "Alice", hearts: 3, alive: true, color: "#fff" },
    { id: "p2", name: "Bob", hearts: 3, alive: true, color: "#fff" }
  ] });
  assert.strictEqual(doc.getElementById("pc-p1"), existingCard, "existing card untouched by a join");
  assert.ok(doc.getElementById("pc-p2"), "the new player's card was created");
});

t("a player leaving removes only their card — remaining cards are untouched", () => {
  const dom = makeGameDom();
  const w = dom.window, doc = w.document;
  w.renderPlayers({ holder: "p1", players: [
    { id: "p1", name: "Alice", hearts: 3, alive: true, color: "#fff" },
    { id: "p2", name: "Bob", hearts: 3, alive: true, color: "#fff" }
  ] });
  const survivorCard = doc.getElementById("pc-p1");
  w.renderPlayers({ holder: "p1", players: [{ id: "p1", name: "Alice", hearts: 3, alive: true, color: "#fff" }] });
  assert.strictEqual(doc.getElementById("pc-p2"), null, "the departed player's card is gone");
  assert.strictEqual(doc.getElementById("pc-p1"), survivorCard, "the remaining player's card is untouched");
});

t("renderPlayers no longer rebuilds the roster with innerHTML", () => {
  const fn = extractFunction(GAME_JS, "renderPlayers");
  assert.ok(!/playerCards["'\)\]]*\.innerHTML\s*=/.test(fn), "renderPlayers must not bulk-replace #playerCards.innerHTML");
});

section("arena card: the BOT badge has its own row");

/* The badge used to ride inside .nm — one ellipsised, nowrap, ~100px row —
   so any bot with a name longer than about seven characters had it sliced in
   half ("BO") or lost entirely. Both halves of the fix are pinned: it is a
   sibling of the name, and the name no longer carries it. */
t("a bot's badge renders in .pc-bot, not inside the ellipsised name row", () => {
  const dom = makeGameDom();
  const { window: w, window: { document: doc } } = dom;
  w.renderPlayers({ holder: "b1", players: [
    { id: "b1", name: "BeepBoopBill", hearts: 3, alive: true, color: "#fff", bot: true, botLevel: "easy" }
  ] });
  const card = doc.getElementById("pc-b1");
  const badge = card.querySelector('[data-role="bot"] .bot-tag');
  assert.ok(badge, "the badge lives in its own .pc-bot row");
  assert.strictEqual(badge.textContent, "EASY BOT", "and states the bot's level");
  assert.ok(!card.querySelector('[data-role="name"] .bot-tag'), "the name row no longer carries a badge");
  assert.strictEqual(card.querySelector('[data-role="name"]').textContent, "BeepBoopBill",
    "and the name gets the whole row back");
});
t("a human's badge row is empty, so :empty can collapse it", () => {
  const dom = makeGameDom();
  const { window: w, window: { document: doc } } = dom;
  w.renderPlayers({ holder: "h1", players: [
    { id: "h1", name: "Alice", hearts: 3, alive: true, color: "#fff" }
  ] });
  assert.strictEqual(dom.window.document.getElementById("pc-h1").querySelector('[data-role="bot"]').innerHTML, "",
    "no badge markup at all on a human card");
});

section("arena arrows: one holder, or the whole room");

/* Passed Bomb points at one player. EVERYONE SPELLS has no holder — the word
   goes to the whole room at once — and a single arrow left over from the last
   pass was actively lying about whose turn it was. */
t("arrowTargets: Passed Bomb aims at the holder alone", () => {
  const dom = makeGameDom();
  const w = dom.window;
  w.eval(`
    let isEveryoneTurn=false;
    ROOM={ players:[{id:"p1",alive:true},{id:"p2",alive:true},{id:"p3",alive:true}] };
    ${extractFunction(GAME_JS, "arrowTargets")}
    window.__targets = holder => arrowTargets(holder);
    window.__setEveryone = v => { isEveryoneTurn = v; };
  `);
  // joined, not deepStrictEqual: the array comes from jsdom's realm, so its
  // prototype is not Node's Array.prototype and reference-equality fails.
  assert.strictEqual([...w.__targets("p2")].join(","), "p2");
});
t("arrowTargets: Everyone Spells aims at every living player at once", () => {
  const dom = makeGameDom();
  const w = dom.window;
  w.eval(`
    let isEveryoneTurn=false;
    ROOM={ players:[{id:"p1",alive:true},{id:"p2",alive:false},{id:"p3",alive:true},{id:"p4",alive:true,ghost:true}] };
    ${extractFunction(GAME_JS, "arrowTargets")}
    window.__targets = holder => arrowTargets(holder);
    window.__setEveryone = v => { isEveryoneTurn = v; };
  `);
  w.__setEveryone(true);
  assert.strictEqual([...w.__targets("p1")].join(","), "p1,p3", "the dead and the ghosts are not aimed at");
});
t("a short arrow keeps a readable width instead of scaling to a hairline", () => {
  // The seat directly below the bomb produces the shortest arrow in the game;
  // its head and shaft are floored so it reads as stubby-and-bold, not thin.
  const fn = extractFunction(GAME_JS, "updatePassArrow");
  assert.ok(/headW=\(small\?12:16\)\*Math\.max\(\.8[0-9]?,scale\)/.test(fn.replace(/\s+/g, "")),
    "the arrowhead's half-width must keep a high floor");
  assert.ok(/minLen/.test(fn), "updatePassArrow must enforce a minimum arrow length");
});

section("turn flow: major events are untouched");

t("explosion still shows its own big announcement (BOOM!)", () => {
  const src = GAME_JS;
  const fn = extractFunction(src, "explosionFx");
  assert.ok(/showArenaLabel\("BOOM!"/.test(fn), "explosionFx still announces BOOM!");
});
t("elimination still shows its own big announcement (ELIMINATED)", () => {
  const idx = GAME_JS.indexOf('showArenaLabel("💀 ELIMINATED!"');
  assert.ok(idx !== -1, "the elimination announcement is still present in the source");
});
t("game_over still triggers confetti + standings reveal on the over screen", () => {
  const idx = GAME_JS.indexOf('showScreen("over")');
  assert.ok(idx !== -1, "game over still transitions to the results screen");
  const fx = fs.readFileSync(path.join(__dirname, "..", "public", "js", "fx.js"), "utf8");
  assert.ok(/name === "over"/.test(fx) && /confetti\(\)/.test(fx), "fx.js still fires confetti on the over screen");
});

runAll().then(() => {
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
});
