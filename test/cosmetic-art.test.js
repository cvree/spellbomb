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
const COS = require("../public/js/cosmetics.js");
const GAME_JS = fs.readFileSync(path.join(__dirname, "..", "public", "js", "game.js"), "utf8");
const STYLE_CSS = fs.readFileSync(path.join(__dirname, "..", "public", "css", "style.css"), "utf8");
/* Cosmetic art now comes from two places, and every check below has to see
   both: the hand-written rules in style.css, and the rules the registry
   GENERATES for the shop expansion (public/js/cosmetics.js, injected once at
   boot). Concatenating them is what keeps "every bomb has a CSS rule" a real
   assertion no matter which half an item belongs to. */
const GEN_CSS = COS.buildStylesheet();
const CSS = STYLE_CSS + "\n" + GEN_CSS;

/* The client's whitelist, read out of the real source so the test can't
   drift. It is a literal list plus a spread of the registry's keys, so the
   literals are read here and the registry half is added the same way the
   client adds it — and the spread itself is asserted, because losing it
   would silently un-equip every expansion cosmetic. */
function clientKeys(name, registryKeys) {
  const decl = (GAME_JS.match(new RegExp(`const ${name}=\\[([\\s\\S]*?)\\];`)) || [])[1];
  assert.ok(decl, name + " is no longer declared as an array literal in game.js");
  assert.ok(/\.\.\.COS\./.test(decl), name + " no longer spreads the registry — expansion cosmetics would equip to nothing");
  return [...[...decl.matchAll(/"([^"]+)"/g)].map(m => m[1]), ...registryKeys];
}
const BOMB_KEYS = clientKeys("BOMB_KEYS", COS.bombKeys());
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
const reducedBlocks = (STYLE_CSS.match(/@media\(prefers-reduced-motion:reduce\)\{[\s\S]*?\n\}/g) || []).join("\n") +
  "\n" + (GEN_CSS.match(/@media\(prefers-reduced-motion:reduce\)\{[\s\S]*?\}\}/g) || []).join("\n");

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

section("card backgrounds: catalog ↔ client ↔ CSS all agree");

/* The same three-way parity the bomb skins get. A background whose key is
   missing from BG_KEYS equips to nothing (applyCardBackground drops any key it
   does not recognise), and one with no .pcbg-* rule paints a blank card —
   both fail silently, on a cosmetic the player may have worked for. */
const BG_KEYS = clientKeys("BG_KEYS", COS.backgroundKeys());
const backgrounds = E.ALL_COSMETICS.filter(c => c.type === "background");

t("every background in the catalog is in the client's BG_KEYS whitelist", () => {
  const missing = backgrounds.filter(b => !BG_KEYS.includes(b.key)).map(b => b.key);
  assert.deepStrictEqual(missing, [], "these would equip to nothing: " + missing.join(", "));
});
t("BG_KEYS has no phantom entries with no catalog item behind them", () => {
  const known = new Set(backgrounds.map(b => b.key));
  const phantom = BG_KEYS.filter(k => !known.has(k));
  assert.deepStrictEqual(phantom, [], "unbacked keys: " + phantom.join(", "));
});
t("every background has a .pcbg-* CSS rule to paint with", () => {
  for (const b of backgrounds)
    assert.ok(new RegExp(`\\.pcbg-${b.key}[\\s{,:]`).test(CSS),
      `${b.key}: no .pcbg-${b.key} rule — the card would render blank`);
});
t("every animated background is disabled under reduced motion", () => {
  for (const b of backgrounds) {
    const rules = CSS.match(new RegExp(`\\.pcbg-${b.key}(::(before|after))?[^{]*\\{[^}]*\\}`, "g")) || [];
    if (!rules.some(r => /animation:/.test(r))) continue;   // a still background needs no opt-out
    assert.ok(reducedBlocks.includes(`.pcbg-${b.key}`),
      `${b.key} animates but is not in any prefers-reduced-motion block`);
  }
});
t("every animation a background references has a matching @keyframes", () => {
  for (const b of backgrounds) {
    const rules = CSS.match(new RegExp(`\\.pcbg-${b.key}(::(before|after))?[^{]*\\{[^}]*\\}`, "g")) || [];
    for (const rule of rules) {
      const name = (rule.match(/animation:\s*([A-Za-z][\w-]*)/) || [])[1];
      if (!name || name === "none") continue;   // "animation:none" is the reduced-motion opt-out, not a reference
      assert.ok(CSS.includes(`@keyframes ${name}`), `${b.key}: @keyframes ${name} is missing`);
    }
  }
});
t("the duplicate-milestone background is earned only — no price, no chest", () => {
  const it = E.COSMETIC_BY_ID.get(E.DUPLICATE_MILESTONE_ITEM);
  assert.ok(it, E.DUPLICATE_MILESTONE_ITEM + " is not in the catalog");
  assert.strictEqual(it.price, null, "a milestone reward must not have a price");
  assert.deepStrictEqual(E.chestsContaining(it.id), [], "it must not be rollable out of any chest");
  // Owning it must not move the completion percentage — it is a trophy, not
  // a shelf item, so it can never make anyone's collection look unfinished.
  assert.strictEqual(E.collectionStats([it.id]).owned, 0, "it must stay out of collection completion");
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

section("the chest rig itself");

/* /img/chests.svg is served as XML, not as HTML, and XML is unforgiving in two
   specific ways that this file walks straight into:

   · a <style> element's content is NOT CDATA, so an angle bracket inside a CSS
     comment in there is parsed as markup. Writing "an external <use> clones…"
     in a note above a rule is enough to make the whole document fail to parse;
   · an XML comment may not contain a double hyphen, and every CSS custom
     property starts with one. Naming --phase in the file header does the same
     thing.

   Either mistake costs every chest in the game — the browser drops the
   document and every <use> of it renders nothing at all — and neither shows up
   anywhere except by looking at the shop with your eyes. Both have happened.
   These parse the file the way a browser does so they cannot happen quietly. */
const { JSDOM } = require("jsdom");
const CHEST_SVG = fs.readFileSync(path.join(__dirname, "..", "public", "img", "chests.svg"), "utf8");
const CHEST_TIERS = ["bronze", "silver", "golden", "daily", "ultra"];

let chestDoc = null;
t("the chest rig is valid XML — a browser will actually render it", () => {
  const dom = new JSDOM(CHEST_SVG, { contentType: "image/svg+xml" });
  chestDoc = dom.window.document;
  const err = chestDoc.querySelector("parsererror");
  assert.ok(!err, "chests.svg failed to parse: " + (err && err.textContent));
});
t("no angle bracket hides inside a <style> block", () => {
  // Comments first: the file header legitimately writes <style> and <use> in
  // prose, and scanning the raw text would pair that mention with the first
  // real closing tag and "find" an angle bracket that is not in any rule.
  const stripped = CHEST_SVG.replace(/<!--[\s\S]*?-->/g, "");
  const styles = stripped.match(/<style>[\s\S]*?<\/style>/g) || [];
  assert.ok(styles.length, "no <style> blocks found — the idle animation lives in them");
  for (const block of styles) {
    const body = block.replace(/^<style>/, "").replace(/<\/style>$/, "");
    assert.ok(!/[<>]/.test(body),
      "an angle bracket inside a style block is parsed as markup and kills the document:\n" + body.slice(0, 200));
  }
});
t("no double hyphen hides inside an XML comment", () => {
  for (const c of CHEST_SVG.match(/<!--[\s\S]*?-->/g) || []) {
    const body = c.slice(4, -3);
    assert.ok(!body.includes("--"), "'--' is illegal inside an XML comment:\n" + body.slice(0, 200));
  }
});
t("every closed chest has a separately movable body and lid", () => {
  for (const tier of CHEST_TIERS) {
    const sym = chestDoc.getElementById("chest-" + tier);
    assert.ok(sym, tier + ": no #chest-" + tier + " symbol");
    assert.ok(sym.querySelector(".chest-body"), tier + ": no .chest-body group — the body cannot settle");
    assert.ok(sym.querySelector(".chest-lid"), tier + ": no .chest-lid group — the lid cannot rock");
  }
});
t("the idle is driven from outside through inherited custom properties", () => {
  for (const tier of CHEST_TIERS) {
    const css = chestDoc.getElementById("chest-" + tier).querySelector("style").textContent;
    for (const prop of ["--phase", "--idle", "--lid"]) {
      assert.ok(css.includes("var(" + prop),
        tier + ": the idle ignores " + prop + " — every chest on the shelf would move in step");
    }
  }
});
t("every chest that animates honours reduced motion INSIDE its own symbol", () => {
  // A rule in style.css cannot reach a <use>'s shadow tree, so the preference
  // can only be honoured here.
  for (const sym of chestDoc.querySelectorAll("symbol")) {
    const style = sym.querySelector("style");
    if (!style || !/animation:/.test(style.textContent)) continue;
    assert.ok(/@media\s*\(prefers-reduced-motion:\s*reduce\)/.test(style.textContent),
      sym.getAttribute("id") + " animates but has no reduced-motion block of its own");
  }
});
t("the shop hands the rig the numbers it reads", () => {
  assert.ok(/--phase:\$\{ph\}/.test(GAME_JS), "the chest card no longer sets --phase");
  assert.ok(/--idle:\$\{idle\}s/.test(GAME_JS) && /--lid:\$\{lid\}s/.test(GAME_JS),
    "the chest card no longer sets its own cycle lengths");
});

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
