"use strict";
/* =====================================================================
   SPELLBOMB — animated cosmetic + chest god-ray regression tests
   Run: node test/cosmetic-art.test.js

   Two things this pins, both of which are the kind that break silently
   because nothing throws when they do:

     1. Every bomb skin in the economy catalog has matching CSS, is known to
        the client's BOMB_KEYS whitelist (an unlisted key is silently
        dropped by myBombSkin/equip, so the player would buy an invisible
        cosmetic), and — if it animates — is covered by a reduced-motion
        rule. An animated cosmetic that ignores that preference is a bug.

     2. The chest god-ray layer is gated on its own --rays property and is
        RESET when a new chest is staged. Without the reset, an "open
        everything" run would let a legendary's rays bleed into the next
        common chest's opening.
   ===================================================================== */
const assert = require("assert");
const fs = require("fs");
const path = require("path");

let passed = 0, failed = 0;
function t(name, fn) {
  try { fn(); console.log("  ✅ " + name); passed++; }
  catch (e) { console.log("  ❌ " + name + "\n     " + (e && e.stack ? e.stack.split("\n").slice(0, 3).join("\n     ") : e)); failed++; }
}
function section(title) { console.log("\n— " + title + " —"); }

const E = require("../lib/economy");
const GAME_JS = fs.readFileSync(path.join(__dirname, "..", "public", "js", "game.js"), "utf8");
const CSS = fs.readFileSync(path.join(__dirname, "..", "public", "css", "style.css"), "utf8");

// The client's whitelist, read out of the real source so the test can't drift.
const BOMB_KEYS = JSON.parse(
  (GAME_JS.match(/const BOMB_KEYS=(\[[^\]]*\])/) || [])[1].replace(/'/g, '"')
);
const bombs = E.ALL_COSMETICS.filter(c => c.type === "bomb");

section("bomb skins: catalog ↔ client ↔ CSS all agree");

t("every bomb in the catalog is in the client's BOMB_KEYS whitelist", () => {
  const missing = bombs.filter(b => !BOMB_KEYS.includes(b.key)).map(b => b.key);
  assert.deepStrictEqual(missing, [], "these would equip to nothing: " + missing.join(", "));
});
t("BOMB_KEYS has no phantom entries with no catalog item behind them", () => {
  const known = new Set(bombs.map(b => b.key));
  const phantom = BOMB_KEYS.filter(k => !known.has(k));
  assert.deepStrictEqual(phantom, [], "unbacked keys: " + phantom.join(", "));
});
t("every bomb skin has BOTH an in-game and a swatch CSS rule", () => {
  for (const b of bombs) {
    assert.ok(CSS.includes(`.bombskin-${b.key} .bomb-body`) || CSS.includes(`.bombskin-${b.key}\n`),
      `${b.key}: no .bombskin-${b.key} rule — the in-game bomb would render default`);
    assert.ok(CSS.includes(`.mini-bomb.bs-${b.key}`),
      `${b.key}: no .mini-bomb.bs-${b.key} rule — the shop/profile swatch would render blank`);
  }
});
t("no duplicate bomb keys", () => {
  const keys = bombs.map(b => b.key);
  assert.strictEqual(new Set(keys).size, keys.length, "duplicate keys in " + keys.join(","));
});

section("animated skins honor prefers-reduced-motion");

// The reduced-motion blocks, concatenated — a skin may be covered by any of them.
const reducedBlocks = (CSS.match(/@media\(prefers-reduced-motion:reduce\)\{[\s\S]*?\n\}/g) || []).join("\n");

t("at least one reduced-motion block exists to check against", () => {
  assert.ok(reducedBlocks.length > 0, "found no prefers-reduced-motion blocks at all");
});
t("every bomb skin whose CSS declares an animation is disabled under reduced motion", () => {
  for (const b of bombs) {
    // Pull just this skin's own rule text, then look for an animation on it.
    const rule = (CSS.match(new RegExp(`\\.bombskin-${b.key} \\.bomb-body[^{]*\\{[^}]*\\}`)) || [])[0] || "";
    if (!/animation:/.test(rule)) continue;   // a still skin needs no opt-out
    assert.ok(reducedBlocks.includes(`.bombskin-${b.key} .bomb-body`),
      `${b.key} animates but is not in any prefers-reduced-motion block`);
    assert.ok(reducedBlocks.includes(`.mini-bomb.bs-${b.key}`),
      `${b.key}'s swatch animates but is not in any prefers-reduced-motion block`);
  }
});
t("the animated wave actually animates — each new skin declares a real animation", () => {
  for (const key of ["fuse", "static", "ink", "glitch", "nova"]) {
    const rule = (CSS.match(new RegExp(`\\.bombskin-${key} \\.bomb-body[^{]*\\{[^}]*\\}`)) || [])[0] || "";
    assert.ok(/animation:/.test(rule), `${key} was added as an "animated" skin but declares no animation`);
  }
});
t("every animation referenced by the new skins has a matching @keyframes", () => {
  for (const key of ["fuse", "static", "ink", "glitch", "nova"]) {
    const rule = (CSS.match(new RegExp(`\\.bombskin-${key} \\.bomb-body[^{]*\\{[^}]*\\}`)) || [])[0] || "";
    const name = (rule.match(/animation:\s*([A-Za-z][\w-]*)/) || [])[1];
    assert.ok(name, `${key}: could not read its animation name`);
    assert.ok(CSS.includes(`@keyframes ${name}`), `${key}: @keyframes ${name} is missing`);
  }
});

section("chest god rays");

t("the rays layer is in the chest rig markup", () => {
  assert.ok(/class="cs-rays"/.test(GAME_JS), "chestRigHtml no longer emits the rays layer");
});
t("rays are driven by their OWN --rays property, not --open", () => {
  const rule = (CSS.match(/\.cs-chest \.cs-rays\{[^}]*\}/) || [])[0] || "";
  assert.ok(rule.includes("var(--rays"), "the rays layer must read --rays: " + rule);
});
t("only an epic-or-better roll raises the rays", () => {
  // `big` is the epic/legendary flag in enterOpening.
  assert.ok(/if\(big\)\s*tl\.fromTo\(a,\{"--rays":0\}/.test(GAME_JS),
    "the --rays ramp should be gated behind the epic/legendary `big` flag");
});
t("--rays is reset when the next chest is staged (no bleed across an open-everything run)", () => {
  assert.ok(/setProperty\("--rays","0"\)/.test(GAME_JS),
    "without this reset a legendary's rays carry into the next chest's opening");
});
t("reduced motion keeps the rays but stops the spin", () => {
  assert.ok(reducedBlocks.includes(".cs-chest .cs-rays"),
    "the ray spin must be disabled under reduced motion");
});

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
