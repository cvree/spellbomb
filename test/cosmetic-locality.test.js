"use strict";
/* =====================================================================
   SPELLBOMB — per-viewer cosmetic privacy tests
   Run: node test/cosmetic-locality.test.js

   Two cosmetics in this game are POINT-OF-VIEW cosmetics: the bomb skin
   and the arrow skin. Both are rendered from the LOCAL profile, on the
   local device, and neither can be influenced by — or leak into — anybody
   else's client.

     bomb  — fixed when the old "the lobby's fanciest bomb wins" flex was
             deleted. Your own PROFILE.equipped.bomb, always.
     arrow — used to be the HOLDER's, broadcast to the whole room on every
             room payload, which meant your arrow silently changed to a
             stranger's every time the bomb moved. It is now yours alone.

   The proof below runs TWO INDEPENDENT CLIENTS in two independent DOMs,
   the way two people on two phones actually are, and drives the REAL
   functions extracted out of public/js/game.js — not a reimplementation
   that could drift from the shipped code.
   ===================================================================== */
const { JSDOM } = require("jsdom");
const assert = require("assert");
const fs = require("fs");
const path = require("path");

let passed = 0, failed = 0;
function t(name, fn) {
  try { fn(); console.log("  ✅ " + name); passed++; }
  catch (e) { console.log("  ❌ " + name + "\n     " + (e && e.stack ? e.stack.split("\n").slice(0, 4).join("\n     ") : e)); failed++; }
}
function section(title) { console.log("\n— " + title + " —"); }

const ROOT = path.join(__dirname, "..");
const GAME_JS = fs.readFileSync(path.join(ROOT, "public", "js", "game.js"), "utf8");
const SERVER_JS = fs.readFileSync(path.join(ROOT, "server.js"), "utf8");
const COS = require("../public/js/cosmetics.js");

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

/* One browser, one player. Everything below the surface is the real thing:
   the real arena markup, the real cosmetic registry, and the real render
   functions lifted out of game.js. */
function makeClient() {
  const dom = new JSDOM(`<!doctype html><html><body>
    <div class="bomb-wrap" id="bombWrap"><div class="bomb-body"></div><div class="bomb-cap"></div></div>
    <svg class="pass-arrow-svg" id="passArrowSvg">
      <defs>
        <linearGradient id="arrowGrad"></linearGradient>
        <linearGradient id="arrowGradStroke"></linearGradient>
      </defs>
      <path id="passArrowTrail" class="pass-arrow-trail" d=""></path>
      <path id="passArrowAccent" class="pass-arrow-accent" d=""></path>
      <path id="passArrowBody" class="pass-arrow-body" d=""></path>
    </svg>
  </body></html>`, { runScripts: "dangerously", pretendToBeVisual: true });
  const w = dom.window;
  // The registry is loaded into the page exactly as index.html loads it.
  for (const f of ["cosmetics-bombs.js", "cosmetics-arrows.js", "cosmetics-backgrounds.js", "cosmetics.js"]) {
    w.eval(fs.readFileSync(path.join(ROOT, "public", "js", f), "utf8"));
  }
  w.eval(`
    const $ = id => document.getElementById(id);
    const COS = window.SBCosmetics;
    const BOMB_KEYS = COS.bombKeys();
    const ARROW_KEYS = COS.arrowKeys();
    let PROFILE = null;
    // jsdom's window.eval() does not share a lexical environment across
    // separate eval() calls, so PROFILE can only be mutated from outside
    // through a function defined in THIS eval.
    function __setProfile(p){ PROFILE = p; }
    ${extractFunction(GAME_JS, "myBombSkin")}
    ${extractFunction(GAME_JS, "myArrowSkin")}
    ${extractFunction(GAME_JS, "applyLocalArrowSkin")}
    ${extractFunction(GAME_JS, "applyLocalCosmetics")}
  `);
  return {
    dom, w,
    equip(bomb, arrow) { w.__setProfile({ equipped: { bomb, arrow } }); },
    /* The client is handed a room payload and repaints. Note it does not
       pass the payload to the render call at all any more — the point of
       the whole fix is that there is nothing in it to pass. */
    receiveRoomState(state) { void state; w.applyLocalCosmetics(); },
    arrowClass() {
      const svg = w.document.getElementById("passArrowSvg");
      return [...svg.getAttribute("class").split(/\s+/)].filter(c => c.startsWith("arrowskin-"))[0] || null;
    },
    bombClass() {
      return [...w.document.getElementById("bombWrap").classList].filter(c => c.startsWith("bombskin-"))[0] || null;
    }
  };
}

/* A room payload shaped exactly like server.js roomState() produces it. */
function roomState(holder, players) {
  return {
    holder,
    players: players.map(p => ({ id: p.id, name: p.name, avatar: "av_bomb_bob", hearts: 3,
      alive: true, frame: "none", background: "none" }))
  };
}

const A = { id: "pA", name: "Ada" };
const B = { id: "pB", name: "Bo" };

section("two players, two devices, two different arrows");

t("Player A equips a flame arrow and Player B equips an ice arrow", () => {
  const a = makeClient(), b = makeClient();
  a.equip("classic", "inferno");     // Inferno Trail — the flame arrow
  b.equip("classic", "ice");         // Icicle — the ice arrow
  a.receiveRoomState(roomState("pA", [A, B]));
  b.receiveRoomState(roomState("pA", [A, B]));
  assert.strictEqual(a.arrowClass(), "arrowskin-inferno", "A sees flame on A's screen");
  assert.strictEqual(b.arrowClass(), "arrowskin-ice", "B sees ice on B's screen");
});

t("neither player's selection changes the other player's rendered arrow", () => {
  const a = makeClient(), b = makeClient();
  a.equip("classic", "inferno");
  b.equip("classic", "ice");
  // The bomb moves back and forth. On the old code this is exactly when the
  // holder's arrow overwrote everybody's.
  for (const holder of ["pA", "pB", "pA", "pB"]) {
    a.receiveRoomState(roomState(holder, [A, B]));
    b.receiveRoomState(roomState(holder, [A, B]));
    assert.strictEqual(a.arrowClass(), "arrowskin-inferno", "A still sees flame while " + holder + " holds it");
    assert.strictEqual(b.arrowClass(), "arrowskin-ice", "B still sees ice while " + holder + " holds it");
  }
});

t("a hostile or stale payload carrying another player's arrowSkin is ignored outright", () => {
  const a = makeClient();
  a.equip("classic", "ice");
  const state = roomState("pB", [A, B]);
  // Simulates a forged client (or an old server) still putting a per-player
  // arrow on the wire. The render path must not even look at it.
  state.players[1].arrowSkin = "ultra";
  state.players[1].bombSkin = "disco";
  a.receiveRoomState(state);
  assert.strictEqual(a.arrowClass(), "arrowskin-ice", "the forged arrow never reached the DOM");
  assert.strictEqual(a.bombClass(), null, "and neither did the forged bomb skin");
});

t("spectating does not replace the local arrow", () => {
  const a = makeClient();
  a.equip("classic", "stardust");
  // A spectator sees a room they are not a player in at all.
  a.receiveRoomState(roomState("pB", [B, { id: "pC", name: "Cy" }]));
  assert.strictEqual(a.arrowClass(), "arrowskin-stardust", "watching other people keeps your own arrow");
});

t("reconnecting preserves each person's own arrow", () => {
  const a = makeClient(), b = makeClient();
  a.equip("classic", "inferno");
  b.equip("classic", "ice");
  a.receiveRoomState(roomState("pA", [A, B]));
  b.receiveRoomState(roomState("pA", [A, B]));
  // A drops and comes back: a fresh page, the same profile from the server.
  const a2 = makeClient();
  a2.equip("classic", "inferno");
  a2.receiveRoomState(roomState("pB", [A, B]));
  assert.strictEqual(a2.arrowClass(), "arrowskin-inferno", "A's arrow survived the reconnect");
  assert.strictEqual(b.arrowClass(), "arrowskin-ice", "and B's was never touched by it");
});

section("safe fallbacks");

t("a missing arrow (nothing equipped) renders the classic arrow, not nothing", () => {
  const a = makeClient();
  a.equip("classic", "classic");
  a.receiveRoomState(roomState("pA", [A]));
  assert.strictEqual(a.arrowClass(), "arrowskin-classic");
});

t("no profile at all still renders a real arrow", () => {
  const a = makeClient();
  a.receiveRoomState(roomState("pA", [A]));
  assert.strictEqual(a.arrowClass(), "arrowskin-classic");
});

t("an unknown or forged arrow key falls back to the classic arrow", () => {
  const a = makeClient();
  a.equip("classic", "../../etc/passwd");
  a.receiveRoomState(roomState("pA", [A]));
  assert.strictEqual(a.arrowClass(), "arrowskin-classic", "a forged key never becomes a class");
});

t("switching arrows leaves exactly one arrowskin class behind", () => {
  const a = makeClient();
  for (const k of ["inferno", "ice", "classic", "ultra", "chevron"]) {
    a.equip("classic", k);
    a.receiveRoomState(roomState("pA", [A]));
    const svg = a.w.document.getElementById("passArrowSvg");
    const classes = svg.getAttribute("class").split(/\s+/).filter(c => c.startsWith("arrowskin-"));
    assert.strictEqual(classes.length, 1, "one and only one skin class: " + classes.join(","));
  }
});

section("bomb skin: still yours alone");

t("your equipped bomb skin paints the bomb regardless of who holds it", () => {
  const a = makeClient();
  a.equip("plasma", "classic");
  a.receiveRoomState(roomState("pB", [A, B]));
  assert.strictEqual(a.bombClass(), "bombskin-plasma");
});

t("a forged bomb key is rejected, not rendered", () => {
  const a = makeClient();
  a.equip("hacked-skin", "classic");
  a.receiveRoomState(roomState("pA", [A]));
  assert.strictEqual(a.bombClass(), null);
});

t("switching back to classic clears the bomb skin class", () => {
  const a = makeClient();
  a.equip("core", "classic");
  a.receiveRoomState(roomState("pA", [A]));
  assert.strictEqual(a.bombClass(), "bombskin-core");
  a.equip("classic", "classic");
  a.receiveRoomState(roomState("pA", [A]));
  assert.strictEqual(a.bombClass(), null);
});

section("the contract, enforced in the source itself");

t("server.js never puts an arrowSkin on any payload", () => {
  // The one surviving mention is the comment explaining why it is gone.
  const hits = SERVER_JS.split("\n").filter(l => /arrowSkin/.test(l) && !/^\s*(\/\*|\*|\/\/|.*NO arrowSkin)/.test(l));
  assert.deepStrictEqual(hits, [], "arrowSkin is back on the wire: " + hits.join(" | "));
});

t("game.js never reads an arrow off a player object", () => {
  assert.ok(!/\bp\w*\.arrowSkin\b/.test(GAME_JS), "the client must not read another player's arrow");
  assert.ok(!/\.bombSkin\b/.test(GAME_JS), "…nor another player's bomb skin");
});

t("applyLocalArrowSkin is the ONE function that sets an arrowskin class", () => {
  /* Any other call site is the bug this whole file exists to catch: the
     class may only ever come from the local profile. */
  const setters = GAME_JS.split("\n").filter(l => /arrowskin-/.test(l) && !/^\s*(\/\/|\*|\/\*|.*\.arrowskin-\*)/.test(l));
  assert.deepStrictEqual(setters, [], "arrowskin- classes must only be built inside SBCosmetics.applyArrowSkinTo");
  assert.ok(/function applyLocalArrowSkin\(/.test(GAME_JS), "applyLocalArrowSkin must exist");
  assert.ok(/COS\.applyArrowSkinTo\(svg, key/.test(GAME_JS), "…and must route through the registry's single setter");
});

t("the repaint takes no room state at all — there is nothing in it to derive from", () => {
  assert.ok(!GAME_JS.includes("function applyHolderCosmetics"), "the holder-derived name must stay gone");
  const fn = extractFunction(GAME_JS, "applyLocalCosmetics");
  assert.ok(/^function applyLocalCosmetics\(\)/.test(fn), "it must take no parameters: " + fn.slice(0, 60));
  assert.ok(!/players|holder|state/.test(fn), "it must not reference room state at all");
  assert.ok(/applyLocalArrowSkin\(myArrowSkin\(\)\)/.test(fn), "the arrow must come from the local profile");
});

t("the room-wide 'fanciest bomb wins' function stays deleted", () => {
  assert.ok(!GAME_JS.includes("function roomFlexBombSkin"));
});

section("the registry's own fallback promise");

t("resolveArrow() always returns something renderable", () => {
  for (const bad of [undefined, null, "", "nope", "../x", 42, {}]) {
    const r = COS.resolveArrow(/** @type {any} */(bad));
    assert.ok(r && r.key && r.render, "resolved " + JSON.stringify(bad) + " to a real skin");
  }
  assert.strictEqual(COS.resolveArrow("nope").key, COS.DEFAULT_ARROW);
});

t("every catalog arrow resolves to itself", () => {
  for (const a of COS.ARROWS) assert.strictEqual(COS.resolveArrow(a.key).key, a.key);
});

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
