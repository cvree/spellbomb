"use strict";
/* The toast fires on almost every action in the game (56 call sites at the
   time of writing) and was the flattest thing on screen: a single flat
   colour, an opacity-only fade, and — the actual bug — an "error" state that
   toggled a CSS class ("bad") nothing in the stylesheet ever styled. "Not
   enough gold" and "Transfer code copied!" rendered pixel-identical. This
   file pins the fix at the source level: real error styling, real motion
   tied to the per-screen accent, and a "look again" pulse when a second
   toast lands on top of one still on screen — all guarded under reduced
   motion, per the game's L4/L1 house rules for animation. */
const assert = require("assert");
const fs = require("fs");
const path = require("path");

const read = f => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
const css = read("public/css/style.css");
const js = read("public/js/game.js");

let passed = 0, failed = 0;
function t(name, fn) {
  try { fn(); console.log("  ✅ " + name); passed++; }
  catch (e) { console.log("  ❌ " + name + "\n     " + e.message); failed++; }
}

function rule(selector, source) {
  // First `selector{...}` block — good enough for this stylesheet's flat,
  // unminified rules and mirrors how the other CSS-source tests in this repo
  // pull a block out to inspect.
  const m = source.match(new RegExp(selector.replace(/[.[\]]/g, "\\$&") + "\\{([^}]*)\\}"));
  return m ? m[1] : null;
}

console.log("\n— the toast is no longer flat —");

t("the base toast has real motion, not just an opacity fade", () => {
  const base = rule(".toast", css);
  assert.ok(base, ".toast rule exists");
  assert.ok(/transform:/.test(base), "a transform is part of the resting/entrance state");
  assert.ok(/transition:[^;]*transform/.test(base), "transform is part of what transitions in");
});

t(".toast.show animates the transform back to rest", () => {
  const shown = rule(".toast.show", css);
  assert.ok(shown, ".toast.show rule exists");
  assert.ok(/transform:/.test(shown), ".show resolves the transform, it doesn't just flip opacity");
});

console.log("\n— the actual bug: .toast.bad was unstyled —");

t(".toast.bad has its own styling distinct from a normal toast", () => {
  const bad = rule(".toast.bad", css);
  assert.ok(bad, ".toast.bad must have a rule — it used to have none at all");
  assert.ok(bad.trim().length > 0, ".toast.bad rule is not empty");
});

t("the error accent is the game's hot/danger colour, not the room accent", () => {
  const bad = rule(".toast.bad", css);
  assert.ok(/var\(--hot\)/.test(bad), "an error toast reads as an error, in --hot, regardless of which screen it's on");
});

t("a normal (non-error) toast ties into the per-screen accent system", () => {
  const base = rule(".toast", css);
  assert.ok(/--scr-accent/.test(base), "the info toast glows the colour of the room it's in, like everything else V11.9 lit");
});

console.log("\n— repeat toasts get a 'look again' beat, not a silent swap —");

t("a .toast.pulse keyframe exists for a toast landing on an already-open one", () => {
  assert.ok(/\.toast\.pulse\{/.test(css), ".toast.pulse rule exists");
  assert.ok(/@keyframes\s+toastPulse\{/.test(css), "toastPulse keyframes are defined");
});

t("the pulse is suppressed under prefers-reduced-motion", () => {
  const reduced = css.match(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{([\s\S]*?)\n\}/);
  assert.ok(reduced, "a reduced-motion block exists");
  // Find the block that actually mentions .toast specifically (there may be
  // several reduced-motion blocks in a 7000+ line sheet for other features).
  const all = [...css.matchAll(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{([\s\S]*?)\n\}/g)];
  const toastBlock = all.map(m => m[1]).find(body => /\.toast/.test(body));
  assert.ok(toastBlock, "a reduced-motion block mentions .toast");
  assert.ok(/\.toast\.pulse\s*\{\s*animation:\s*none/.test(toastBlock), "the pulse animation is turned off under reduced motion");
});

t("toast() in game.js triggers the pulse only when a toast is already showing", () => {
  const fn = (js.match(/function toast\([^)]*\)\{[\s\S]*?\n\}/) || [])[0];
  assert.ok(fn, "toast() function found in game.js");
  assert.ok(/wasShowing/.test(fn), "toast() checks whether a toast is already on screen before re-triggering entrance motion");
  assert.ok(/classList\.add\("pulse"\)/.test(fn), "toast() adds the pulse class on repeat");
  assert.ok(/prefersReducedMotion\(\)/.test(fn), "toast() consults the game's shared reduced-motion check before pulsing");
});

t("re-pulsing restarts the animation (removes before re-adding) rather than relying on a no-op re-add", () => {
  const fn = (js.match(/function toast\([^)]*\)\{[\s\S]*?\n\}/) || [])[0];
  assert.ok(/classList\.remove\("pulse"\)/.test(fn), "pulse class is removed first");
  assert.ok(/offsetWidth/.test(fn), "a reflow is forced between remove and re-add, or CSS animation restart would silently no-op");
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
