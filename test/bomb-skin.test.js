"use strict";
/* =====================================================================
   SPELLBOMB — bomb-skin privacy regression tests
   Run: node test/bomb-skin.test.js

   Pins the fix for "the bomb everyone sees is whoever's got the fanciest
   skin equipped" (the old roomFlexBombSkin/"lobby flex" mechanic). The bomb
   skin is now a purely per-viewer render choice: it comes from YOUR OWN
   PROFILE.equipped.bomb, never from anything in the room's player list, so
   nobody else's cosmetic can ever change what you see and yours can never
   leak into what they see.

   Like test/turn-flow.test.js, this extracts the ACTUAL function source out
   of public/js/game.js and runs it in a real DOM (jsdom) — it exercises the
   shipped code, not a reimplementation that could drift from it.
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
    <div class="bomb-wrap" id="bombWrap"><div class="bomb-body"></div></div>
    <svg id="passArrowSvg"></svg>
  </body></html>`, { runScripts: "dangerously", pretendToBeVisual: true });
  const w = dom.window;
  w.eval(`
    const $ = id => document.getElementById(id);
    const BOMB_KEYS=["gold","pumpkin","beach","disco","melon","bubble","plasma","core"];
    const ARROW_KEYS=["classic","neon","gold","ice"];
    let PROFILE=null;
    function __setProfile(p){ PROFILE = p; } // jsdom's window.eval() does not share
    // a global lexical environment across separate eval() calls (each "let" landed
    // in its own scope in testing), so PROFILE can only be mutated from outside via
    // a real function call defined in THIS eval — never by eval-ing an assignment
    // from the test file afterward.
    // Prize fuse/trail cosmetics hang off the same holder the bomb skin does,
    // so applyHolderCosmetics now calls into them. Null CATALOG = nothing
    // equipped, which is the baseline these bomb-skin tests assert against.
    let CATALOG=null;
    ${extractFunction(GAME_JS, "pzColor")}
    ${extractFunction(GAME_JS, "pzVar")}
    ${extractFunction(GAME_JS, "prizeDefault")}
    ${extractFunction(GAME_JS, "prizeItem")}
    ${extractFunction(GAME_JS, "prizeArtOf")}
    ${extractFunction(GAME_JS, "applyFuseCosmetic")}
    ${extractFunction(GAME_JS, "applyTrailCosmetic")}
    ${extractFunction(GAME_JS, "myBombSkin")}
    let HANDOFF=null, isEveryoneTurn=false;
    ${extractFunction(GAME_JS, "paintArrowCosmetics")}
    ${extractFunction(GAME_JS, "applyHolderCosmetics")}
  `);
  return dom;
}
function setProfile(dom, profile) { dom.window.__setProfile(profile); }

section("bomb skin: myBombSkin() reads only the local profile");

t("no profile at all → no bomb skin", () => {
  const dom = makeGameDom();
  assert.strictEqual(dom.window.myBombSkin(), null);
});

t("classic (nothing equipped) → no bomb skin class", () => {
  const dom = makeGameDom();
  setProfile(dom, { equipped: { bomb: "classic" } });
  assert.strictEqual(dom.window.myBombSkin(), null);
});

t("a real equipped skin comes back exactly as equipped", () => {
  const dom = makeGameDom();
  setProfile(dom, { equipped: { bomb: "disco" } });
  assert.strictEqual(dom.window.myBombSkin(), "disco");
});

t("an unrecognized/forged skin key is rejected, not rendered", () => {
  const dom = makeGameDom();
  setProfile(dom, { equipped: { bomb: "hacked-skin" } });
  assert.strictEqual(dom.window.myBombSkin(), null);
});

section("bomb skin: applyHolderCosmetics renders ONLY your own pick");

t("your equipped bomb skin paints #bombWrap, regardless of who holds the bomb", () => {
  const dom = makeGameDom();
  setProfile(dom, { equipped: { bomb: "plasma" } });
  const state = { holder: "p2", players: [
    { id: "p1", name: "Me" },
    { id: "p2", name: "Holder", arrowSkin: "classic" }
  ] };
  dom.window.applyHolderCosmetics(state);
  const classes = [...dom.window.document.getElementById("bombWrap").classList];
  assert.ok(classes.includes("bombskin-plasma"), "your own equipped skin is applied: " + classes);
});

t("another player's fancy/forged bombSkin field on the wire is never honored — it doesn't exist on the payload, and even if it did, it's ignored", () => {
  const dom = makeGameDom();
  setProfile(dom, { equipped: { bomb: "classic" } }); // you own/equip nothing
  const state = { holder: "p2", players: [
    { id: "p1", name: "Me" },
    // simulates a hostile/stale payload still carrying a per-player bombSkin —
    // proves the render path doesn't even look at it anymore.
    { id: "p2", name: "Holder", bombSkin: "disco", arrowSkin: "classic" }
  ] };
  dom.window.applyHolderCosmetics(state);
  const classes = [...dom.window.document.getElementById("bombWrap").classList].filter(c => c.startsWith("bombskin-"));
  assert.deepStrictEqual(classes, [], "no bomb skin class leaked in from another player's data: " + classes);
});

t("switching from an equipped skin back to classic clears the class", () => {
  const dom = makeGameDom();
  setProfile(dom, { equipped: { bomb: "core" } });
  dom.window.applyHolderCosmetics({ holder: "p1", players: [{ id: "p1", arrowSkin: "classic" }] });
  assert.ok([...dom.window.document.getElementById("bombWrap").classList].includes("bombskin-core"));
  setProfile(dom, { equipped: { bomb: "classic" } });
  dom.window.applyHolderCosmetics({ holder: "p1", players: [{ id: "p1", arrowSkin: "classic" }] });
  const classes = [...dom.window.document.getElementById("bombWrap").classList].filter(c => c.startsWith("bombskin-"));
  assert.deepStrictEqual(classes, []);
});

t("arrow skin is untouched by this change — still the HOLDER's, shared with the room", () => {
  const dom = makeGameDom();
  setProfile(dom, { equipped: { bomb: "classic" } });
  dom.window.applyHolderCosmetics({ holder: "p2", players: [
    { id: "p1", arrowSkin: "classic" },
    { id: "p2", arrowSkin: "ice" }
  ] });
  const classes = [...dom.window.document.getElementById("passArrowSvg").classList];
  assert.ok(classes.includes("arrowskin-ice"), "the holder's arrow skin still renders for everyone: " + classes);
});

section("bomb skin: the old lobby-wide 'flex' mechanic is gone for good");

t("roomFlexBombSkin no longer exists in game.js", () => {
  assert.ok(!GAME_JS.includes("function roomFlexBombSkin"), "the room-wide 'fanciest bomb wins' function must not come back");
});

t("no player object anywhere in game.js is keyed by .bombSkin any more", () => {
  assert.ok(!/\.bombSkin\b/.test(GAME_JS), "bombSkin must not be read/written anywhere in the client — it's not on the wire");
});

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
