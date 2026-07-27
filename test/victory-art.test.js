"use strict";
/* =====================================================================
   SPELLBOMB — victory art regression tests
   Run: node test/victory-art.test.js

   The match payoff used to be a static 60px 🏆 emoji shown to everyone.
   It is now a tiered, animated SVG rig (/img/trophy.svg) whose tier is the
   VIEWER'S OWN placement, not the winner's. These pin the two things that
   are easy to silently regress:

     1. the tier mapping (and that off-podium never resolves to a cup), and
     2. the SVG rig's own integrity — four symbols, valid XML, and a
        prefers-reduced-motion block inside EVERY symbol that animates.

   That last one matters more than it looks: an external <use> clones the
   referenced subtree into a shadow tree that style.css cannot reach, so a
   reduced-motion rule in the main stylesheet would silently not apply. The
   only place the preference can be honored is inside the symbol itself.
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
const TROPHY_SVG = fs.readFileSync(path.join(__dirname, "..", "public", "img", "trophy.svg"), "utf8");
const STYLE_CSS = fs.readFileSync(path.join(__dirname, "..", "public", "css", "style.css"), "utf8");
const INDEX_HTML = fs.readFileSync(path.join(__dirname, "..", "public", "index.html"), "utf8");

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

function makeTrophyDom() {
  const dom = new JSDOM(`<!doctype html><html><body>
    <div class="trophy-stage" id="trophyStage"></div><div class="placing-line" id="placingLine"></div>
  </body></html>`, { runScripts: "dangerously", pretendToBeVisual: true });
  // Deliberately NO stub for the reduced-motion check: an earlier version of
  // this harness defined its own reduceMotion(), which masked a real
  // ReferenceError — renderTrophy was calling a helper that only existed
  // inside two unrelated closures, and the throw killed the whole game_over
  // handler before it could show the results screen. The real helper is
  // pulled in from source below so the dependency is genuinely exercised.
  dom.window.eval(`
    const $ = id => document.getElementById(id);
    ${extractFunction(GAME_JS, "prefersReducedMotion")}
    ${GAME_JS.slice(GAME_JS.indexOf("const TROPHY_TIERS="), GAME_JS.indexOf("const CHEST_TIER_LABEL="))}
  `);
  return dom;
}

section("trophy tier mapping");

const dom0 = makeTrophyDom();
t("1st/2nd/3rd map to gold/silver/bronze", () => {
  assert.strictEqual(dom0.window.trophyTierFor(1), "gold");
  assert.strictEqual(dom0.window.trophyTierFor(2), "silver");
  assert.strictEqual(dom0.window.trophyTierFor(3), "bronze");
});
t("4th and below get the survivor mark, never a podium cup", () => {
  for (const place of [4, 5, 8, 99]) {
    assert.strictEqual(dom0.window.trophyTierFor(place), "survivor", "place " + place);
  }
});
t("place 0 (not in the standings at all — a spectator) is survivor, not gold", () => {
  assert.strictEqual(dom0.window.trophyTierFor(0), "survivor");
  assert.strictEqual(dom0.window.trophyTierFor(null), "survivor");
  assert.strictEqual(dom0.window.trophyTierFor(undefined), "survivor");
});

section("trophy rendering");

t("renderTrophy paints the matching symbol reference and tier dataset", () => {
  const dom = makeTrophyDom();
  dom.window.renderTrophy(1);
  const html = dom.window.document.getElementById("trophyStage").innerHTML;
  assert.ok(html.includes("/img/trophy.svg#trophy-gold"), html);
  assert.strictEqual(dom.window.document.getElementById("trophyStage").dataset.tier, "gold");
});
t("a 5th-place finish renders the survivor mark and NO gold reference", () => {
  const dom = makeTrophyDom();
  dom.window.renderTrophy(5);
  const html = dom.window.document.getElementById("trophyStage").innerHTML;
  assert.ok(html.includes("#trophy-survivor"), html);
  assert.ok(!html.includes("#trophy-gold"), "a losing player must never be shown the winner's cup");
});
t("the survivor tier shows no consolation caption — the art says it without one", () => {
  const dom = makeTrophyDom();
  dom.window.renderTrophy(6);
  assert.strictEqual(dom.window.document.getElementById("placingLine").textContent, "");
});
t("podium finishes DO get a caption", () => {
  const dom = makeTrophyDom();
  for (const p of [1, 2, 3]) {
    dom.window.renderTrophy(p);
    assert.ok(dom.window.document.getElementById("placingLine").textContent.length > 0, "place " + p);
  }
});
t("re-rendering replaces the previous trophy instead of stacking a second one", () => {
  const dom = makeTrophyDom();
  dom.window.renderTrophy(1);
  dom.window.renderTrophy(4);
  const svgs = dom.window.document.getElementById("trophyStage").querySelectorAll("svg");
  assert.strictEqual(svgs.length, 1, "expected exactly one trophy on stage, found " + svgs.length);
});

section("trophy rig integrity (/img/trophy.svg)");

t("the SVG is well-formed XML", () => {
  const dom = new JSDOM(TROPHY_SVG, { contentType: "image/svg+xml" });
  assert.ok(dom.window.document.documentElement, "parsed");
  assert.ok(!dom.window.document.querySelector("parsererror"), "no XML parser error");
});
t("all four tier symbols exist, and every tier renderTrophy can ask for is one of them", () => {
  for (const tier of ["gold", "silver", "bronze", "survivor"]) {
    assert.ok(TROPHY_SVG.includes(`id="trophy-${tier}"`), "missing symbol: " + tier);
  }
});
t("every symbol that animates carries its OWN prefers-reduced-motion block", () => {
  // A rule in style.css cannot reach into a <use> shadow tree, so the block
  // has to live inside each symbol. Count them against the symbols that
  // actually declare an animation.
  const symbols = TROPHY_SVG.split("<symbol ").slice(1);
  assert.strictEqual(symbols.length, 4, "expected 4 symbols");
  for (const s of symbols) {
    const id = (s.match(/id="([^"]+)"/) || [])[1];
    if (!/animation:/.test(s)) continue;                 // a still symbol needs no block
    assert.ok(/prefers-reduced-motion/.test(s), `symbol ${id} animates but has no reduced-motion block`);
  }
});
t("no invalid hex colour slipped into the art", () => {
  const bad = (TROPHY_SVG.match(/(?:fill|stroke|stop-color)="#[0-9a-zA-Z]*"/g) || [])
    .filter(m => !/#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})"$/.test(m));
  assert.deepStrictEqual(bad, [], "invalid colour literals: " + bad.join(", "));
});
t("the shared rig is referenced, not duplicated — every tier <use>s the same geometry ids", () => {
  for (const part of ["trophy-rig-cup", "trophy-rig-rim", "trophy-rig-stem", "trophy-rig-plinth"]) {
    const uses = (TROPHY_SVG.match(new RegExp(`href="#${part}"`, "g")) || []).length;
    assert.ok(uses >= 3, `${part} is only referenced ${uses}× — tiers should share one rig`);
  }
});

section("renderTrophy resolves every global it touches");

t("renderTrophy runs clean with NO gsap present (the reduced-motion / no-anim path)", () => {
  const dom = makeTrophyDom();
  assert.strictEqual(dom.window.gsap, undefined, "harness should have no gsap");
  // Would throw ReferenceError if renderTrophy reached for a helper that only
  // exists inside another closure — the exact bug this test exists for.
  dom.window.renderTrophy(1);
  assert.ok(dom.window.document.getElementById("trophyStage").innerHTML.includes("#trophy-gold"));
});
t("renderTrophy runs clean WITH gsap present (the animated arrival path)", () => {
  const dom = makeTrophyDom();
  const calls = [];
  dom.window.gsap = { fromTo: (...a) => { calls.push(a); return {}; } };
  dom.window.renderTrophy(1);
  assert.strictEqual(calls.length, 1, "the arrival tween should have been scheduled");
});
t("the reduced-motion helper renderTrophy uses is module-level, not trapped in a closure", () => {
  // Pinning the fix: the helper must be declared at column 0 (top level of the
  // file), not indented inside some other function/IIFE.
  assert.ok(/^function prefersReducedMotion\(\)\{/m.test(GAME_JS),
    "prefersReducedMotion must be a top-level declaration so every caller can reach it");
  assert.ok(/if\(prefersReducedMotion\(\)\|\|!window\.gsap\) return;/.test(GAME_JS),
    "renderTrophy should gate its animation on the module-level helper");
});

section("wiring");

t("the static 🏆 emoji is gone from the results screen", () => {
  assert.ok(!/font-size:60px">🏆/.test(INDEX_HTML), "the old emoji payoff is still in index.html");
  assert.ok(INDEX_HTML.includes('id="trophyStage"'), "the trophy stage mount is missing");
});
t("the results screen calls renderTrophy with the local player's own placement", () => {
  assert.ok(/const myPlace\s*=\s*standings\.findIndex\(s=>s\.id===ME\)\+1/.test(GAME_JS),
    "placement must be derived from the standings id, not the name (names can collide in one room)");
  assert.ok(/renderTrophy\(myPlace\)/.test(GAME_JS));
});
t("the stage has a fixed size so the standings below don't jump when the cup lands", () => {
  assert.ok(/\.trophy-stage\{[^}]*width:clamp\([^)]*\)[^}]*height:clamp\(/.test(STYLE_CSS),
    ".trophy-stage should reserve its own box");
});

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
