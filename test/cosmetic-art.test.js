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
t("the rays are gated — an epic-or-better roll, or the top tier", () => {
  /* The gate used to be `big` alone (epic/legendary). It is now `big || the
     chest is the Ultra`, because the endgame chest opens the sky whatever it
     rolled — the four seconds it spends on stage are most of what it is for.
     What must NOT come back is an ungated ramp: a Bronze common borrowing a
     legendary's sky is exactly the thing this layer exists to ration. */
  assert.ok(/const rays\s*=\s*big\s*\|\|\s*t>=1;/.test(GAME_JS),
    "the rays gate should be `big || t>=1` (epic-or-better, or the top tier)");
  assert.ok(/if\(rays\)\s*tl\.fromTo\(a,\{"--rays":0\}/.test(GAME_JS),
    "the --rays ramp should be gated behind that flag, never unconditional");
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

/* =====================================================================
   THE ULTRA CHEST
   The endgame chest got three things the other four did not: a hover built
   from a different vocabulary, four screen-level layers on the cinematic,
   and hardware on its artwork. All three are the kind of change that keeps
   working visually while quietly costing something — a rig that animates on
   every card instead of only the hovered one, a screen layer that survives
   into the next chest of a batch, a strobe that ignores reduced motion.
   Those are what the block below pins.
   ===================================================================== */
section("the ultra hover rig");

t("the rig ships on the card but is inert until an ultra hover", () => {
  for (const cls of ["cc-rim", "cc-halo", "cc-pull"])
    assert.ok(GAME_JS.includes(`class="${cls}"`), `the chest card no longer emits .${cls}`);
  /* The whole reason these are allowed on all five cards is that an element
     at opacity 0 with no animation declared is not an animation. If the base
     rule ever stops zeroing them, every chest on the shelf starts paying for
     the Ultra's hover. */
  const base = (CSS.match(/\.chest-card \.cc-halo,\.chest-card \.cc-pull\{[^}]*\}/) || [])[0] || "";
  assert.ok(/opacity:0/.test(base), "the halo/pull base rule must start at opacity 0: " + base);
  const rim = (CSS.match(/\.chest-card \.cc-rim\{[^}]*\}/) || [])[0] || "";
  assert.ok(/opacity:0/.test(rim), "the rim base rule must start at opacity 0: " + rim);
  assert.ok(/pointer-events:none/.test(rim), "the rim sits over the card border and must never take a click");
});
t("every moving part of the hover is scoped to the ultra card AND to :hover", () => {
  // A rule that animates one of these without both halves of the selector is
  // an always-on animation on five cards.
  const animating = (CSS.match(/^[^\n{]*\.cc-(rim|halo|pull)[^\n{]*\{[^}]*animation:[^}]*\}/gm) || []);
  assert.ok(animating.length >= 3, "found no hover animations for the ultra rig at all");
  for (const rule of animating) {
    const sel = rule.slice(0, rule.indexOf("{"));
    if (/animation:none/.test(rule)) continue;          // reduced-motion overrides
    assert.ok(/\[data-chest="ultra"\]/.test(sel) && /:hover/.test(sel),
      "an ultra-rig animation escaped its selector and now runs on every card: " + sel.trim());
  }
});
t("the ultra hover holds the page atmosphere, and gives it back", () => {
  assert.ok(/FXE\.rarityHold\("ultra"\)/.test(GAME_JS), "the ultra card no longer holds the page atmosphere");
  assert.ok(/function holdUltraAtmosphere/.test(GAME_JS), "the hold/release pair should live in one place");
  // The item rail uses the SAME hold for an ultra-exclusive cosmetic. Releasing
  // unconditionally on mouseleave would drop the rail's atmosphere too.
  assert.ok(/RAIL_ID===null && FXE\.rarityRelease/.test(GAME_JS),
    "the release must not fire while the item rail is holding the same atmosphere");
  // A card can be removed mid-hover (a purchase re-renders the shelf) and
  // mouseleave never fires on a node that is already gone.
  assert.ok(/function stopChestPulse\(\)\{[\s\S]{0,300}?holdUltraAtmosphere\(false\)/.test(GAME_JS),
    "the shelf teardown must release the hold — otherwise the page stays ultra forever");
});
t("reduced motion keeps the ultra hover's colour and drops its motion", () => {
  for (const sel of ['.chest-card[data-chest="ultra"]:hover .cc-rim',
                     '.chest-card[data-chest="ultra"]:hover .cc-halo'])
    assert.ok(reducedBlocks.includes(sel), sel + " keeps spinning under reduced motion");
  assert.ok(reducedBlocks.includes('.chest-card[data-chest="ultra"]:hover .cc-pull'),
    "the inward collapse must not run under reduced motion");
});
t("the shelf heartbeat composes with the hover instead of fighting it", () => {
  /* ccKick is written with the independent translate/scale properties, not
     `transform`. If it goes back to transform, the burst stamps a hovered
     card's lift back to zero for half a second every time the scheduler
     happens to pick the card the cursor is on. */
  const kick = (CSS.match(/@keyframes ccKick\{[^}]*\}[^}]*\}/) || [])[0] || "";
  assert.ok(kick && !/transform:/.test(kick),
    "ccKick must use translate/scale, not transform, or it overrides the hover lift: " + kick);
  assert.ok(/translate:/.test(kick) && /scale:/.test(kick), "ccKick lost its translate/scale: " + kick);
});

section("the chest cinematic's screen layers");

const INDEX_HTML = fs.readFileSync(path.join(__dirname, "..", "public", "index.html"), "utf8");
/* The four the stage started with, plus the two that were pulled OUT of the
   620px content column so they stop being clipped into a rectangle: the spark
   canvas and the legendary god rays. Every one of them is full-bleed, so
   every one of them has to be pointer-transparent. */
const SCREEN_LAYERS = ["cs-atmo", "cs-vig", "cs-shock", "cs-flash", "cs-godrays", "cs-particles"];

t("every screen layer is on the stage", () => {
  for (const cls of SCREEN_LAYERS)
    assert.ok(new RegExp(`class="${cls}"`).test(INDEX_HTML), `#chestStage no longer carries .${cls}`);
});
t("the sparks and the god rays are stage layers, not children of the arena", () => {
  /* A canvas sized to .cs-arena inside an overflow:auto column kills every
     spark at a rectangle a few hundred pixels from the chest — a visible box
     around the best moment in the game. Both must be siblings of .cs-veil. */
  const stage = (INDEX_HTML.match(/<div class="chest-stage"[\s\S]*?<div class="cs-inner"/) || [])[0] || "";
  assert.ok(/id="chestParticles"/.test(stage), "the spark canvas is back inside the content column");
  assert.ok(/id="chestRays"/.test(stage), "the god-ray layer is not on the stage");
  const arena = (INDEX_HTML.match(/<div class="cs-arena"[\s\S]*?<\/div>\s*<div class="cs-rewards"/) || [])[0] || "";
  assert.ok(!/chestParticles/.test(arena), "the spark canvas must not live in .cs-arena");
});
t("no screen layer can ever take a pointer", () => {
  const rule = (CSS.match(/\.cs-atmo,\.cs-vig,\.cs-shock,\.cs-flash[^{]*\{[^}]*\}/) || [])[0] || "";
  assert.ok(/pointer-events:none/.test(rule),
    "the layers cover the whole stage — one that takes a click blocks Done: " + rule);
  for (const cls of SCREEN_LAYERS)
    assert.ok(rule.includes("." + cls), `.${cls} is full-bleed but not in the pointer-events:none rule`);
});
t("the god rays never drag a straight edge across the screen", () => {
  /* This is the bug the layer exists to fix: the rays used to be .cs-atmo —
     a viewport-sized rectangle with edge-cut gradients — spun 360°, so its
     own corners swept the frame. The replacement must be far larger than the
     viewport and masked to nothing well inside its own edges. */
  const rule = (CSS.match(/\.cs-godrays\{[^}]*\}/) || [])[0] || "";
  assert.ok(/vmax/.test(rule), "the ray square must be sized in vmax so no edge is ever on screen: " + rule);
  assert.ok(/mask-image:radial-gradient/.test(rule), "the rays must fade out radially, not stop at an edge");
  const atmo = (CSS.match(/\.chest-stage\.is-legendary \.cs-atmo\{[^}]*\}/) || [])[0] || "";
  assert.ok(!/animation:/.test(atmo), "the atmosphere rectangle must never be rotated again: " + atmo);
});
t("the flash and the shockwave are gone entirely under reduced motion", () => {
  // Not dimmed, not slowed: removed. A strobe is the single worst thing this
  // file could do to somebody who asked for less motion.
  assert.ok(/\.cs-flash,\.cs-shock\{display:none\}/.test(reducedBlocks),
    "the flash/shockwave must be display:none under reduced motion");
});
t("every screen effect is scaled by one multiplier, never fired flat out", () => {
  assert.ok(/const CHEST_POWER=/.test(GAME_JS) && /const ROLL_POWER=/.test(GAME_JS),
    "the tier/roll power tables are gone — the cinematic has nothing to scale by");
  assert.ok(/function kickFor\(rar\)/.test(GAME_JS), "kickFor is what every beat multiplies by");
  const power = (GAME_JS.match(/const CHEST_POWER=\{([^}]*)\}/) || [])[1] || "";
  const pairs = [...power.matchAll(/(\w+):([\d.]+)/g)].map(m => [m[1], Number(m[2])]);
  assert.strictEqual(pairs.length, 5, "every chest tier needs a power: " + power);
  const ultra = pairs.find(p => p[0] === "ultra");
  assert.ok(ultra && ultra[1] === 1, "the Ultra must be the top of the scale");
  assert.ok(pairs.every(p => p[0] === "ultra" || p[1] < 1),
    "only the Ultra may reach full power — otherwise the finale means nothing: " + power);
  /* The pop itself must read those numbers rather than hard-coding a level.
     Pinned by SHAPE rather than by literal: the Ultra takes a louder branch
     of the flash and the punch (see "THE RELEASE, out of the silence"), and
     what matters is that every branch is still multiplied by `kick` — a beat
     fired at a constant is a beat the tier and the roll cannot reach. */
  const pop = (GAME_JS.match(/THE POP\.[\s\S]*?lootBurst\(rar\);/) || [])[0] || "";
  assert.ok(pop, "could not find the opening beat");
  for (const beat of ["flash(", "shock(", "punch("])
    assert.ok(pop.includes(beat), "the opening beat no longer fires " + beat);
  for (const m of pop.matchAll(/\b(flash|punch|shock)\(([^;]*)\);/g))
    assert.ok(m[2].includes("kick"), "fired flat out, not scaled by kick: " + m[0]);
});
t("the layers are reset when the next chest of a batch is staged, and on close", () => {
  assert.ok(/function clearScreenLayers/.test(GAME_JS), "there is no reset at all");
  /* Same failure the --rays reset exists for: chest four of four inheriting
     the blown-out screen chest three earned. */
  const next = (GAME_JS.match(/function next\(\)\{[\s\S]*?\n  \}/) || [])[0] || "";
  assert.ok(next.includes("clearScreenLayers()"), "staging the next chest must clear the screen layers");
  // `close` is not a unique name in this file — pin the ChestStage one by the
  // body class only it removes.
  const close = (GAME_JS.match(/function close\(\)\{(?:(?!function )[\s\S])*?chest-open[\s\S]*?\n  \}/) || [])[0] || "";
  assert.ok(close, "could not find ChestStage.close");
  assert.ok(close.includes("clearScreenLayers()"), "closing the stage must clear the screen layers");
  // The stage element is tweened during OPENING (--vig) and must be in the kill
  // list, or chest three's charge vignette is overwritten by chest two's release.
  const clear = (GAME_JS.match(/function clearScreenLayers\(\)\{[\s\S]*?\n  \}/) || [])[0] || "";
  assert.ok(/killTweensOf/.test(clear) && /\bst\b/.test(clear),
    "clearScreenLayers must kill the stage's own tweens too: " + clear);
});

section("the ultra chest's artwork");

t("nothing hangs off the front of the ultra lock any more", () => {
  /* There used to be a semicircle stroked across the lock plate and hanging
     8px below it (a `.chest-tendrils` arc from 100,132 back to 100,112). It
     read as a stray hoop stuck to the front of the lock. It is gone, and so
     is the now-orphaned class — including from the two style blocks inside
     the ultra symbols, which is where a dead selector would otherwise sit
     forever, invisible to every other check in this file. */
  assert.ok(!/chest-tendrils/.test(CHEST_SVG), "the tendril arc (or its dead class) is back in chests.svg");
  const ultraBase = (CHEST_SVG.match(/<g id="parts-ultra-base">[\s\S]*?<\/g>/) || [])[0] || "";
  assert.ok(ultraBase, "parts-ultra-base is gone");
  assert.ok(!/q-?\d+,-?\d+ 0,-?\d+/.test(ultraBase),
    "a semicircular arc is drawn on the ultra body again: " + ultraBase);
});
t("the ultra has hardware for the light to catch on, like every other tier", () => {
  const ultraBase = (CHEST_SVG.match(/<g id="parts-ultra-base">[\s\S]*?<\/g>/) || [])[0] || "";
  const ultraLid = (CHEST_SVG.match(/<g id="parts-ultra-lid">[\s\S]*?<\/g>/) || [])[0] || "";
  assert.ok(/g-ultra-iron/.test(ultraBase), "the body lost its containment straps");
  assert.ok(/g-ultra-sheen/.test(ultraLid), "the dome lost the highlight that gives it a form");
  for (const id of ["g-ultra-iron", "g-ultra-sheen"])
    assert.ok(new RegExp(`id="${id}"`).test(CHEST_SVG), id + " is referenced but never defined");
});
t("the ultra stage is the same magenta as the ultra hover", () => {
  // Hovering the card and opening the chest should read as one continuous
  // event, not as two differently-red screens.
  assert.ok(/\.chest-stage\[data-chest="ultra"\]\{--ct:#ff2e88\}/.test(CSS),
    "the ultra stage colour drifted away from the ultra signature");
  assert.ok(/\.chest-stage\[data-chest="ultra"\] \.cs-rays\{[^}]*#ff2e88[^}]*#00e5ff/.test(CSS),
    "the ultra ray fan is no longer chromatic");
});

section("THE ULTRA CEREMONY — a switch, not a dial");
/* The four screen layers above are a DIAL: every tier gets all of them,
   scaled by how good the chest and the roll were. Everything here is
   different in kind — an arrival, three seals, a silence — and the whole
   argument for it is that nothing below the endgame chest ever gets a
   cheaper version of it. A ceremony every tier gets a little of is a
   ceremony no tier owns, and the Ultra would have nothing left to say.
   The live behaviour is driven in a browser by test/ultra-chest.mjs
   (`npm run test:ultra`); these are the structural pins. */
t("every ceremony layer exists on the stage and is inert until it is driven", () => {
  for (const id of ["chestBars", "chestHerald", "chestHeraldKicker", "chestHeraldWord",
                    "chestHeraldSub", "chestSlam", "chestSlamWord", "chestSeals", "chestShock2"])
    assert.ok(new RegExp(`id="${id}"`).test(INDEX_HTML), id + " is missing from the stage");
  // display:none / height:0 until a class or a property turns them on — no
  // ceremony layer may paint over an ordinary Bronze open.
  assert.ok(/\.cs-herald\{[^}]*display:none/.test(CSS), "the herald paints before it is summoned");
  assert.ok(/\.cs-slam\{[^}]*display:none/.test(CSS), "the slam paints before anything lands");
  assert.ok(/\.cs-bars i\{[^}]*height:var\(--bars,0\)/.test(CSS), "the letterbox is not driven by --bars");
  assert.ok(/id="chestSeals"[^>]*hidden/.test(INDEX_HTML), "the seal count ships visible");
});
/* THE ARRIVAL IS NOT A CUTSCENE ANY MORE.
   It used to blank the stage: .cs-inner faded out, the close button gone, the
   chest not yet drawn, and three seconds of black with one word on it that
   every returning player learned to tap past. The same performance is scenery
   now — it plays BEHIND the chest, which is on the floor and taking taps from
   the first frame. These pin the four properties that make it scenery rather
   than a card, because losing any one of them puts the cutscene back. */
t("the arrival plays behind the chest instead of blanking the stage", () => {
  assert.ok(!/is-summoning/.test(CSS) && !/is-summoning/.test(GAME_JS),
    "the stage still has a mode that blanks itself for a title card");
  assert.ok(/h\.classList\.add\("on","behind"\)/.test(GAME_JS),
    "the herald is no longer raised as a background layer");
  const behind = (CSS.match(/\.cs-herald\.behind\{[^}]*\}/) || [])[0] || "";
  assert.ok(behind, ".cs-herald.behind is gone — there is no background variant left");
  assert.ok(/background:none/.test(behind), "the arrival still blacks the room out");
  assert.ok(/pointer-events:none/.test(behind), "the arrival still swallows the pointer");
  assert.ok(/z-index:1\b/.test(behind), "the arrival is not underneath the content column");
});
t("the chest is live from the first frame of the arrival", () => {
  const summon = (GAME_JS.match(/function enterSummoning\(\)\{[\s\S]*?\n  \}/) || [])[0] || "";
  assert.ok(summon, "enterSummoning is gone");
  assert.ok(/startCharging\(\);/.test(summon),
    "the charge no longer starts inside the arrival — the player is waiting again");
  assert.ok(!/setState\("SUMMONING"\)/.test(summon),
    "the arrival is a blocking state again");
  assert.ok(!/art\(\)\.style\.opacity="0"/.test(summon),
    "the chest is hidden for the arrival again");
});
t("nothing but the top tier can reach the ceremony", () => {
  assert.ok(/function isUltra\(\)\{ return tierPower\(\)>=1; \}/.test(GAME_JS),
    "the gate is gone, or is no longer the top of the power scale");
  // CHEST_POWER already pins that only the Ultra reaches 1 (see the screen
  // layers section), so gating on tierPower()>=1 is gating on the Ultra.
  const next = (GAME_JS.match(/function next\(\)\{[\s\S]*?\n  \}/) || [])[0] || "";
  assert.ok(/if\(isUltra\(\)\)\{ enterSummoning\(\); return; \}/.test(next),
    "staging a chest no longer routes the Ultra through its arrival");
  assert.ok(/row\.hidden=!isUltra\(\)/.test(GAME_JS), "the seal count is no longer Ultra-only");
});
t("the arrival is retired exactly once, whatever ends it", () => {
  const end = (GAME_JS.match(/function endSummoning\(\)\{[\s\S]*?\n  \}/) || [])[0] || "";
  assert.ok(/if\(summonEnded\) return;/.test(end),
    "endSummoning is re-entrant again — the herald's own timeline and the chest "
    + "cracking open both call it, and a second fade over the first leaves inline "
    + "opacity behind on a layer the next chest inherits");
  assert.ok(!/startCharging/.test(end),
    "retiring the herald starts a charge — it is scenery, and the charge began without it");
  const seal = (GAME_JS.match(/function enterBreakingSeal\(\)\{[\s\S]*?\n  \}/) || [])[0] || "";
  assert.ok(/endSummoning\(\);/.test(seal),
    "the words are still on the screen when the room stops for the hush");
  assert.ok(/function startCharging\(\)\{\s*\/\/[^\n]*\n\s*\/\/[^\n]*\n\s*stopCharging\(\);/.test(GAME_JS),
    "startCharging no longer stops any charge already running");
});
/* THE ULTRA IS OPENED, NOT WATCHED. It used to auto-fill in 4.6 seconds with
   tapping as an optional shortcut, which made the best moment in the game four
   and a half seconds of watching a bar. Twelve taps now, and the drift behind
   them is a safety net rather than the main event. */
t("an Ultra is opened by hand — the drift is only a safety net", () => {
  const ms = (GAME_JS.match(/const CHARGE_MS=\{[^}]*\}/) || [])[0] || "";
  const ultraMs = Number((ms.match(/ultra:(\d+)/) || [])[1]);
  assert.ok(ultraMs >= 15000, "the Ultra still fills itself in a few seconds: " + ultraMs);
  assert.ok(/const ULTRA_TAPS=\d+/.test(GAME_JS), "the tap budget is gone");
  const taps = Number((GAME_JS.match(/const ULTRA_TAPS=(\d+)/) || [])[1]);
  assert.ok(taps >= 10, "an Ultra opens in fewer than ten taps again: " + taps);
  assert.ok(/const TAP_STEP=\{ultra:1\/ULTRA_TAPS\}/.test(GAME_JS),
    "the tap step no longer comes from the tap budget — the two can now disagree");
  // …and a tap is worth LESS on an Ultra than anywhere else, which is the
  // whole mechanical difference between the tiers.
  const dflt = Number((GAME_JS.match(/const TAP_STEP_DEFAULT=([\d.]+)/) || [])[1]);
  assert.ok(1 / taps < dflt, "an Ultra tap is worth as much as a Bronze one");
  assert.ok(/HOLD_RATE=\{ultra:/.test(GAME_JS),
    "holding Space fills an Ultra at the same rate as everything else again");
  assert.ok(/KEEP TAPPING/.test(GAME_JS), "the Ultra hint no longer asks for the taps it needs");
});
t("the seals are counted, one beat each, and the lid waits for them", () => {
  assert.ok(/const ULTRA_SEAL_AT=\[[\d.,]+\]/.test(GAME_JS), "the seal thresholds are gone");
  assert.ok(/const SEAL_MIN_GAP=\d+/.test(GAME_JS), "two seals can land on one frame again");
  const seal = (GAME_JS.match(/function enterBreakingSeal\(\)\{[\s\S]*?\n  \}/) || [])[0] || "";
  assert.ok(/if\(!current\|\|state!=="CHARGING"\) return;/.test(seal),
    "the seal can break twice, or after the stage has been closed");
  assert.ok(/if\(isUltra\(\) && sealsBroken<ULTRA_SEAL_AT\.length\) return;/.test(seal),
    "hammering the chest can now outrun its own locks");
});
t("the silence is a real beat, and the release gives the screen back", () => {
  const seal = (GAME_JS.match(/function enterBreakingSeal\(\)\{[\s\S]*?\n  \}/) || [])[0] || "";
  assert.ok(/AudioFX\.chestHush\(/.test(seal) && /hold\(true\)/.test(seal),
    "the hush before an Ultra lid is gone — the room no longer stops");
  const open = (GAME_JS.match(/function enterOpening\(\)\{[\s\S]*?\n  \}/) || [])[0] || "";
  assert.ok(/bars\(0\)/.test(open), "the letterbox is never released, so the screen never opens back up");
  assert.ok(/shock2\(/.test(open), "the Ultra's second shell is gone");
});
t("a big pull is named and held — from ANY chest, not only the Ultra", () => {
  const stinger = (GAME_JS.match(/function playRarityStinger\([\s\S]*?\n  \}/) || [])[0] || "";
  assert.ok(/slamWord\(/.test(stinger), "high-rarity cards are no longer named on the screen");
  assert.ok(/impactFrame\(/.test(stinger), "the impact frame is gone");
  /* The gate is RARITY, not tier: a legendary out of a Bronze is still the
     rarest thing that player has seen today. The tier only scales it. */
  assert.ok(/rar==="legendary"[\s\S]{0,900}?slamWord\(/.test(stinger), "a legendary is not named");
  assert.ok(/rar==="epic"[\s\S]{0,900}?slamWord\(/.test(stinger), "an epic is not named");
  assert.ok(!/rar==="common"[\s\S]{0,200}?slamWord\(/.test(stinger),
    "a common gets the word too — if every pull is the finale, none of them is");
  assert.ok(/REVEAL_BEFORE=|REVEAL_AFTER=/.test(GAME_JS),
    "the per-rarity reveal weighting is gone: every card would land in the same gap again");
});
t("the whole cinematic survives being abandoned halfway", () => {
  /* Every beat below is a gsap callback or a timer that reads `current`, and
     closing the stage nulls it. Without these guards, closing mid-open threw
     out of the ticker and left the room held, dark and unusable. */
  for (const fn of ["enterOpening", "enterRevealing", "revealAllAtOnce", "enterSummary",
                    "scheduleNextReveal", "revealStep"]) {
    const body = (GAME_JS.match(new RegExp(`function ${fn}\\([^)]*\\)\\{`)) || [])[0] || "";
    assert.ok(body, fn + " is gone");
    const after = GAME_JS.slice(GAME_JS.indexOf(body) + body.length, GAME_JS.indexOf(body) + body.length + 90);
    assert.ok(/if\(!current\)\s*return;/.test(after), fn + " no longer guards against an abandoned run");
  }
  const close = (GAME_JS.match(/function close\(\)\{(?:(?!function )[\s\S])*?chest-open[\s\S]*?\n  \}/) || [])[0] || "";
  assert.ok(/stageTl\.kill\(\)/.test(close), "closing the stage leaves the lid timeline running");
  assert.ok(/clearCeremony\(\)/.test(close) && /releaseImpact\(\)/.test(close),
    "closing the stage leaves the ceremony on screen");
});
t("reduced motion keeps the words and drops the motion", () => {
  const reduced = (CSS.match(/@media\(prefers-reduced-motion:reduce\)\{[\s\S]*?\n\}/g) || []).join("\n");
  assert.ok(/\.cs-bars\{display:none\}/.test(reduced), "the screen still changes shape under reduced motion");
  assert.ok(/\.cs-herald-kicker,\.cs-herald-word,\.cs-herald-sub\{opacity:1/.test(reduced),
    "the arrival's words never appear under reduced motion — they are animated in from opacity 0");
});

section("the Ultra Chest is bought, not negotiated");
t("no modal stands in front of the Ultra Chest", () => {
  assert.ok(/function isUltraChest\(id\)\{ return id==="ultra"; \}/.test(GAME_JS),
    "the rule is gone, or has been inlined into the call sites again");
  /* Every chest-buy path that can raise a confirm() must exempt it. The
     "not enough gold" check above each of these is the only guard that ever
     protected anybody; the modal only ever stood between a player and the
     thing they had been saving 60,000 gold for. */
  const buys = [...GAME_JS.matchAll(/cost>=BIG_PURCHASE[\s\S]{0,40}?window\.confirm/g)];
  assert.ok(buys.length >= 2, "the chest-buy confirms have moved — this test is looking at nothing");
  for (const m of buys) {
    const line = GAME_JS.slice(Math.max(0, m.index - 120), m.index + 20);
    assert.ok(/isUltraChest\(/.test(line), "a chest-buy path still confirms the Ultra: " + line.trim());
  }
});

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
