"use strict";
/* =====================================================================
   SPELLBOMB — Player Orb regression tests
   Run: node test/player-orb.test.js

   Loads the REAL public/js/player-orb.js (plus the real avatars.js, so
   labels/symbols can never drift from the registry) in jsdom. jsdom has
   no WebGL, so PlayerOrb.hasWebGL() is false here exactly like it would
   be on a real WebGL-less device — meaning the "fallback rendering"
   tests below exercise the ACTUAL fallback code path, not a stand-in
   for it, the same way test/living-background.test.js exercises real
   fx.js logic rather than a reimplementation.
   ===================================================================== */
const { JSDOM } = require("jsdom");
const assert = require("assert");
const fs = require("fs");
const path = require("path");

let passed = 0, failed = 0;
const pending = [];
function t(name, fn) {
  pending.push(async () => {
    try { await fn(); console.log("  ✅ " + name); passed++; }
    catch (e) { console.log("  ❌ " + name + "\n     " + (e && e.stack ? e.stack.split("\n").slice(0, 3).join("\n     ") : e)); failed++; }
  });
}
async function runAll() { for (const fn of pending) await fn(); }
function section(title) { pending.push(async () => console.log("\n— " + title + " —")); }

const AVATARS_JS = fs.readFileSync(path.join(__dirname, "..", "public", "js", "avatars.js"), "utf8");
const ORB_JS = fs.readFileSync(path.join(__dirname, "..", "public", "js", "player-orb.js"), "utf8");

function makeWindow() {
  const dom = new JSDOM(
    `<!doctype html><html><body><div id="wrap"></div></body></html>`,
    { runScripts: "dangerously", pretendToBeVisual: true, url: "https://example.test/" }
  );
  const w = dom.window;
  // Minimal GSAP stand-in — the fallback renderer never touches it (pulses
  // are plain CSS classes there), so this only matters if a future change
  // makes the fallback path call into gsap too.
  w.gsap = { killTweensOf() {}, timeline() { return { to() { return this; } }; }, to() {}, fromTo() {} };
  w.eval(AVATARS_JS);
  w.eval(ORB_JS);
  return { dom, w };
}

section("Player Orb: pure quality-tier / fallback decision logic");

t("hasWebGL() is false under jsdom (no GPU) — the precondition every fallback test below relies on", () => {
  const { w } = makeWindow();
  assert.strictEqual(w.PlayerOrb.hasWebGL(), false);
});

t("estimateTier: low-power hardware (few cores, little memory) → low", () => {
  const { w } = makeWindow();
  assert.strictEqual(w.PlayerOrb.estimateTier({ cores: 2, mem: 2, coarse: false, width: 1400 }), "low");
});

t("estimateTier: a coarse pointer (touch) alone caps it at medium, never high", () => {
  const { w } = makeWindow();
  assert.strictEqual(w.PlayerOrb.estimateTier({ cores: 8, mem: 8, coarse: true, width: 1400 }), "medium");
});

t("estimateTier: a narrow viewport alone caps it at medium", () => {
  const { w } = makeWindow();
  assert.strictEqual(w.PlayerOrb.estimateTier({ cores: 8, mem: 8, coarse: false, width: 360 }), "medium");
});

t("estimateTier: strong desktop hardware → high", () => {
  const { w } = makeWindow();
  assert.strictEqual(w.PlayerOrb.estimateTier({ cores: 8, mem: 8, coarse: false, width: 1400 }), "high");
});

t("shouldUseFallback: no WebGL always falls back, regardless of tier", () => {
  const { w } = makeWindow();
  assert.strictEqual(w.PlayerOrb.shouldUseFallback({ webgl: false, reduced: false, tier: "high" }), true);
});

t("shouldUseFallback: prefers-reduced-motion always falls back, even on capable hardware", () => {
  const { w } = makeWindow();
  assert.strictEqual(w.PlayerOrb.shouldUseFallback({ webgl: true, reduced: true, tier: "high" }), true);
});

t("shouldUseFallback: low tier always falls back", () => {
  const { w } = makeWindow();
  assert.strictEqual(w.PlayerOrb.shouldUseFallback({ webgl: true, reduced: false, tier: "low" }), true);
});

t("shouldUseFallback: WebGL + no reduced motion + medium/high tier → WebGL scene, not the fallback", () => {
  const { w } = makeWindow();
  assert.strictEqual(w.PlayerOrb.shouldUseFallback({ webgl: true, reduced: false, tier: "medium" }), false);
  assert.strictEqual(w.PlayerOrb.shouldUseFallback({ webgl: true, reduced: false, tier: "high" }), false);
});

section("Player Orb: fallback rendering (mount, in a WebGL-less jsdom window)");

t("mount() with no avatarId defaults to AV.DEFAULT_AVATAR_ID", () => {
  const { w } = makeWindow();
  const container = w.document.getElementById("wrap");
  const orb = w.PlayerOrb.mount(container);
  assert.ok(orb.isUsingFallback(), "jsdom has no WebGL — must be the CSS fallback");
  const art = container.querySelector(".player-orb-cssart");
  assert.ok(art, "the fallback avatar element was rendered");
  assert.strictEqual(art.dataset.avatarId, w.SBAvatars.DEFAULT_AVATAR_ID);
});

t("mount() renders the given avatar and sets an accessible label naming it", () => {
  const { w } = makeWindow();
  const container = w.document.getElementById("wrap");
  const orb = w.PlayerOrb.mount(container, { avatarId: "av_turtle" });
  assert.strictEqual(container.getAttribute("role"), "img");
  assert.ok(container.getAttribute("aria-label").includes(w.SBAvatars.nameFor("av_turtle")),
    "the container's aria-label names the currently selected avatar");
  const art = container.querySelector(".player-orb-cssart");
  assert.strictEqual(art.dataset.avatarId, "av_turtle");
  assert.strictEqual(art.dataset.sym, w.SBAvatars.symbolFor("av_turtle"));
  orb.destroy();
});

section("Player Orb: selected-avatar synchronization");

t("setAvatar() updates the rendered art, its symbol, and the accessible label to the new avatar", () => {
  const { w } = makeWindow();
  const container = w.document.getElementById("wrap");
  const orb = w.PlayerOrb.mount(container, { avatarId: "av_turtle" });
  orb.setAvatar("av_bee");
  const art = container.querySelector(".player-orb-cssart");
  assert.strictEqual(art.dataset.avatarId, "av_bee");
  assert.strictEqual(art.dataset.sym, w.SBAvatars.symbolFor("av_bee"));
  assert.ok(container.getAttribute("aria-label").includes(w.SBAvatars.nameFor("av_bee")),
    "aria-label switched to the new avatar's name");
  assert.ok(!container.getAttribute("aria-label").includes(w.SBAvatars.nameFor("av_turtle")),
    "the old avatar's name is gone from the label");
});

t("setAvatar() with the avatar already selected is a no-op — no rebuild, no stray DOM churn", () => {
  const { w } = makeWindow();
  const container = w.document.getElementById("wrap");
  const orb = w.PlayerOrb.mount(container, { avatarId: "av_turtle" });
  const artBefore = container.querySelector(".player-orb-cssart");
  orb.setAvatar("av_turtle");
  const artAfter = container.querySelector(".player-orb-cssart");
  assert.strictEqual(artBefore, artAfter, "the same DOM node — setAvatar bailed out early on an unchanged id");
});

t("pulseSuccess() briefly marks the orb ring for its stronger pulse", () => {
  const { w } = makeWindow();
  const container = w.document.getElementById("wrap");
  const orb = w.PlayerOrb.mount(container, { avatarId: "av_turtle" });
  const ring = container.querySelector(".player-orb-ring");
  assert.ok(!ring.classList.contains("orb-pulse-strong"));
  orb.pulseSuccess();
  assert.ok(ring.classList.contains("orb-pulse-strong"), "the success pulse class was applied");
});

section("Player Orb: cleanup");

t("destroy() removes the mounted DOM and the accessible-label attributes", () => {
  const { w } = makeWindow();
  const container = w.document.getElementById("wrap");
  const orb = w.PlayerOrb.mount(container, { avatarId: "av_turtle" });
  assert.ok(container.querySelector(".player-orb-css"));
  orb.destroy();
  assert.strictEqual(container.querySelector(".player-orb-css"), null, "the fallback DOM was torn down");
  assert.strictEqual(container.getAttribute("role"), null);
  assert.strictEqual(container.getAttribute("aria-label"), null);
});

t("setAvatar()/pulseSuccess() after destroy() never throw (a stray late call from game.js must be harmless)", () => {
  const { w } = makeWindow();
  const container = w.document.getElementById("wrap");
  const orb = w.PlayerOrb.mount(container, { avatarId: "av_turtle" });
  orb.destroy();
  assert.doesNotThrow(() => orb.setAvatar("av_bee"));
  assert.doesNotThrow(() => orb.pulseSuccess());
  assert.doesNotThrow(() => orb.setActive(false));
});

runAll().then(() => {
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
});
