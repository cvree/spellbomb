"use strict";
/* =====================================================================
   SPELLBOMB — cosmetic registry + generated-art regression tests
   Run: node test/cosmetic-art.test.js

   These are the checks that used to be impossible to keep honest, because
   the catalog lived in lib/economy.js, the client's whitelist lived in
   game.js and the art lived in style.css — three files free to drift, with
   nothing throwing when they did. All three now come off ONE registry, so
   most of this file is asserting that the single source really is single,
   and that everything it generates is complete.

   What is pinned here:
     1. Registry integrity — unique ids, unique keys, valid rarities,
        valid pools, real collections, a description on everything.
     2. Catalog ↔ registry ↔ client agreement, in both directions.
     3. The GENERATED stylesheet actually contains a rule for every asset,
        in every place that asset is drawn.
     4. Every animated cosmetic has a reduced-motion fallback. This one is
        structural now: the same list that emits the animations emits the
        opt-out, so the test is really checking the generator did not
        regress into hand-maintained lists.
     5. Loot weights and chest odds are sane for every rarity.
     6. The chest god-ray layer is gated and reset (unchanged from before).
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
const CSS = fs.readFileSync(path.join(__dirname, "..", "public", "css", "style.css"), "utf8");
const GEN = COS.buildStylesheet();

const RARITIES = ["common", "uncommon", "rare", "epic", "legendary"];
const POOLS = ["starter", "core", "chest", "daily", "ultra", "shop", "secret"];

section("registry integrity");

t("every asset has a unique id", () => {
  const ids = COS.ALL.map(c => c.id);
  assert.strictEqual(new Set(ids).size, ids.length);
});
t("keys are unique WITHIN a category (they are the equip token)", () => {
  for (const [label, list] of [["bomb", COS.BOMBS], ["arrow", COS.ARROWS], ["background", COS.BACKGROUNDS]]) {
    const keys = list.map(c => c.key);
    assert.strictEqual(new Set(keys).size, keys.length, "duplicate " + label + " key");
  }
});
t("every asset declares a valid rarity and a valid pool", () => {
  for (const c of COS.ALL) {
    assert.ok(RARITIES.includes(c.rarity), `${c.id}: bad rarity ${c.rarity}`);
    assert.ok(POOLS.includes(c.pool), `${c.id}: bad pool ${c.pool}`);
  }
});
t("every asset belongs to a real collection", () => {
  for (const c of COS.ALL) assert.ok(COS.collection(c.collection), `${c.id}: unknown collection ${c.collection}`);
});
t("every asset has a written description — nothing ships nameless", () => {
  for (const c of COS.ALL) {
    assert.ok(c.name && c.name.trim().length > 1, c.id + " has no name");
    assert.ok(c.description && c.description.trim().length > 8, c.id + " has no description");
  }
});
t("every asset carries the full record the shop and economy read", () => {
  for (const c of COS.ALL) {
    for (const f of ["id", "key", "name", "type", "category", "equipSlot", "rarity", "pool",
      "lootWeight", "description", "collection", "render", "animated", "reducedMotion", "release"]) {
      assert.ok(c[f] !== undefined, `${c.id} is missing field "${f}"`);
    }
    assert.ok(c.lootWeight > 0, c.id + " has a non-positive loot weight");
    assert.strictEqual(c.release, "live");
  }
});
t("ids are namespaced by type, so an id can never be mistaken for another category's", () => {
  for (const c of COS.BOMBS) assert.ok(c.id.startsWith("bs_"), c.id);
  for (const c of COS.ARROWS) assert.ok(c.id.startsWith("ar_"), c.id);
  for (const c of COS.BACKGROUNDS) assert.ok(c.id.startsWith("bg_"), c.id);
});

section("the catalog is deep, and deep at the BOTTOM");

const countBy = list => list.reduce((m, c) => (m[c.rarity] = (m[c.rarity] || 0) + 1, m), {});
t("bomb skins: 50+, weighted toward the tiers everybody can reach", () => {
  const n = countBy(COS.BOMBS);
  assert.ok(COS.BOMBS.length >= 50, "only " + COS.BOMBS.length + " bombs");
  assert.ok(n.common >= 20, "commons: " + n.common);
  assert.ok(n.uncommon >= 12, "uncommons: " + n.uncommon);
  assert.ok(n.rare >= 8 && n.epic >= 6 && n.legendary >= 4, JSON.stringify(n));
});
t("arrows: 60+, the deepest line in the game", () => {
  const n = countBy(COS.ARROWS);
  assert.ok(COS.ARROWS.length >= 60, "only " + COS.ARROWS.length + " arrows");
  assert.ok(n.common >= 28, "commons: " + n.common);
  assert.ok(n.uncommon >= 20, "uncommons: " + n.uncommon);
});
t("backgrounds: 30+, most of them approachable", () => {
  const n = countBy(COS.BACKGROUNDS);
  assert.ok(COS.BACKGROUNDS.length >= 30, "only " + COS.BACKGROUNDS.length + " backgrounds");
  assert.ok(n.common >= 18, "commons: " + n.common);
});
t("common is the biggest tier overall, and legendary the smallest", () => {
  const n = countBy(COS.ALL);
  assert.ok(n.common > n.uncommon && n.uncommon > n.rare, JSON.stringify(n));
  assert.ok(n.legendary < n.epic, JSON.stringify(n));
});
t("every collection spans more than one category, or it isn't a theme", () => {
  for (const set of COS.COLLECTIONS) {
    const types = new Set(COS.ALL.filter(c => c.collection === set.id).map(c => c.type));
    assert.ok(types.size >= 2, `${set.id} only appears in ${[...types].join(",") || "nothing"}`);
  }
});
t("the plain colours are flagged basic and priced below the common tier", () => {
  const basics = E.ALL_COSMETICS.filter(c => c.basic);
  assert.ok(basics.length >= 40, "only " + basics.length + " basics");
  for (const b of basics) {
    if (b.pool !== "core") continue;
    assert.strictEqual(b.price, E.BASIC_PRICE, b.id + " is basic but priced " + b.price);
    assert.ok(b.price < E.PRICE_BY_RARITY.common, "a basic must undercut the common tier");
  }
});

section("catalog ↔ registry ↔ client all agree");

t("every registry asset is in the economy catalog with the same rarity and pool", () => {
  for (const c of COS.ALL) {
    const cat = E.COSMETIC_BY_ID.get(c.id);
    assert.ok(cat, c.id + " is in the registry but not the catalog");
    assert.strictEqual(cat.rarity, c.rarity, c.id + " rarity drift");
    assert.strictEqual(cat.pool, c.pool, c.id + " pool drift");
    assert.strictEqual(cat.key, c.key, c.id + " key drift");
  }
});
t("no catalog bomb/arrow/background exists without a registry row behind it", () => {
  for (const c of E.ALL_COSMETICS) {
    if (!["bomb", "arrow", "background"].includes(c.type)) continue;
    assert.ok(COS.get(c.id), c.id + " is in the catalog but has no art");
  }
});
t("the client's key lists come from the registry, not a hand-kept whitelist", () => {
  assert.ok(/const BOMB_KEYS=COS\.bombKeys\(\)/.test(GAME_JS));
  assert.ok(/const ARROW_KEYS=COS\.arrowKeys\(\)/.test(GAME_JS));
  assert.ok(/const BG_KEYS=COS\.backgroundKeys\(\)/.test(GAME_JS));
});
t("every id that shipped before the registry still exists, unchanged", () => {
  /* Ownership arrays in live profiles are keyed on these. If one ever
     disappears or changes rarity, somebody's paid-for cosmetic silently
     stops existing. */
  const legacy = {
    bs_bubble: "common", bs_pumpkin: "uncommon", bs_beach: "uncommon", bs_melon: "rare",
    bs_plasma: "epic", bs_static: "common", bs_fuse: "uncommon", bs_ink: "rare",
    bs_glitch: "epic", bs_nova: "legendary", bs_gold: "legendary", bs_disco: "legendary", bs_core: "legendary",
    ar_electric: "common", ar_toxic: "common", ar_candy: "uncommon", ar_royal: "rare", ar_void: "epic", ar_sun: "uncommon",
    bg_sunset: "uncommon", bg_galaxy: "rare", bg_grid: "rare", bg_aurora: "epic", bg_lava: "epic",
    bg_dawn: "uncommon", bg_chad: "legendary", bg_vitals: "rare", bg_ribeye: "uncommon", bg_gamejam: "epic",
    bg_neural: "epic", bg_overtime: "rare", bg_contour: "rare", bg_xp: "uncommon", bg_lane: "rare",
    bg_trail: "uncommon", bg_talavera: "rare", bg_wireframe: "uncommon", bg_swatch: "rare",
    bg_dev: "legendary", bg_mexico: "legendary"
  };
  for (const [id, rarity] of Object.entries(legacy)) {
    const c = COS.get(id);
    assert.ok(c, id + " was dropped from the registry — that deletes it from every inventory that owns it");
    assert.strictEqual(c.rarity, rarity, id + " changed rarity, which silently repricees it");
  }
});
t("the two secret backgrounds are still secret and still unbuyable", () => {
  for (const id of ["bg_dev", "bg_mexico"]) {
    const c = E.COSMETIC_BY_ID.get(id);
    assert.strictEqual(c.pool, "secret");
    assert.strictEqual(c.price, null);
    assert.deepStrictEqual(E.chestsContaining(id), [], id + " must never be in a chest");
  }
});

section("the generated stylesheet covers everything it must");

t("every bomb has BOTH an in-game rule and a swatch rule", () => {
  for (const b of COS.BOMBS) {
    assert.ok(GEN.includes(`.bombskin-${b.key} .bomb-body`), b.key + ": no in-game rule");
    assert.ok(GEN.includes(`.mini-bomb.bs-${b.key}`), b.key + ": no swatch rule");
    assert.ok(GEN.includes(`.bombskin-${b.key} .bomb-cap`), b.key + ": no cap rule");
  }
});
t("every background has a .pcbg-* rule", () => {
  for (const g of COS.BACKGROUNDS) assert.ok(GEN.includes(`.pcbg-${g.key}{`), g.key + ": no rule");
});
t("every arrow has a custom-property block", () => {
  for (const a of COS.ARROWS) assert.ok(GEN.includes(`.arrowskin-${a.key}{`), a.key + ": no rule");
  assert.ok(GEN.includes(".arrowskin-classic{"), "the house arrow needs one too");
});
t("no cosmetic art is left hand-written in style.css", () => {
  /* Hand-written art is the one thing that CAN ship without a reduced-motion
     fallback, because the generator is what emits those. */
  for (const bad of [".bombskin-", ".mini-bomb.bs-", ".arrowskin-", ".pcbg-"]) {
    // Only real rule text counts — the comments that point at the generator
    // are the whole reason a reader knows not to write art here.
    const hits = CSS.split("\n").filter(l => l.includes(bad) && /\{/.test(l) && !/^\s*(\/\*|\*|\/\/)/.test(l));
    assert.deepStrictEqual(hits, [], "cosmetic art crept back into style.css: " + hits.join(" | "));
  }
});
t("every @keyframes the generated CSS references actually exists in it", () => {
  const used = new Set();
  for (const m of GEN.matchAll(/animation:\s*([A-Za-z][\w-]*)/g)) used.add(m[1]);
  for (const m of GEN.matchAll(/--ar-anim:\s*([A-Za-z][\w-]*)/g)) used.add(m[1]);
  used.delete("none");
  used.delete("var");   // `animation:var(--ar-anim,none)` — the name is per-skin
  for (const name of used) assert.ok(GEN.includes(`@keyframes ${name}`), "missing @keyframes " + name);
});
t("the stylesheet is a pure function of the registry — same bytes every time", () => {
  assert.strictEqual(COS.buildStylesheet(), GEN);
});
t("no asset injects raw markup or a URL into the stylesheet", () => {
  assert.ok(!/url\((?!#)/.test(GEN), "cosmetic art must be pure CSS — no image requests");
  assert.ok(!/<\/?script/i.test(GEN));
});

section("animated cosmetics honour prefers-reduced-motion");

const reducedBlock = (GEN.match(/@media\(prefers-reduced-motion:reduce\)\{[\s\S]*?\}\}/) || [""])[0];

t("a reduced-motion block exists", () => {
  assert.ok(reducedBlock.length > 100, "found no generated reduced-motion block");
  assert.ok(/animation:none !important/.test(reducedBlock));
});
t("every animated bomb — body AND swatch — is switched off under reduced motion", () => {
  for (const b of COS.BOMBS) {
    if (!b.render.anim && !b.render.overlay) continue;
    if (b.render.anim) {
      assert.ok(reducedBlock.includes(`.bombskin-${b.key} .bomb-body`), b.key + " animates but is not opted out");
      assert.ok(reducedBlock.includes(`.mini-bomb.bs-${b.key}`), b.key + "'s swatch animates but is not opted out");
    }
    if (b.render.overlay) {
      assert.ok(reducedBlock.includes(`.bombskin-${b.key} .bomb-body::after`), b.key + "'s overlay is not opted out");
      assert.ok(reducedBlock.includes(`.mini-bomb.bs-${b.key}::after`), b.key + "'s swatch overlay is not opted out");
    }
  }
});
t("every animated background is switched off under reduced motion", () => {
  for (const g of COS.BACKGROUNDS) {
    if (g.render.anim) assert.ok(reducedBlock.includes(`.pcbg-${g.key}`), g.key + " animates but is not opted out");
    if (g.render.after && g.render.after.anim) assert.ok(reducedBlock.includes(`.pcbg-${g.key}::before`), g.key + "'s overlay is not opted out");
  }
});
t("every moving part of every arrow is switched off under reduced motion", () => {
  for (const part of ["body", "flow", "pulse", "mote", "tip", "ring"]) {
    assert.ok(reducedBlock.includes(`.pass-arrow-svg .pass-arrow-${part}`), "arena arrow ." + part + " not opted out");
    assert.ok(reducedBlock.includes(`.arrow-preview .pass-arrow-${part}`), "preview arrow ." + part + " not opted out");
  }
});
t("an animated asset advertises a static reduced-motion fallback in its record", () => {
  for (const c of COS.ALL) assert.strictEqual(c.reducedMotion, c.animated ? "static" : "identical", c.id);
});
t("the Arrow Lab lets a player SEE the reduced-motion version before buying", () => {
  assert.ok(/al-reduced/.test(GAME_JS), "the lab must have a reduced-motion toggle");
  assert.ok(/\.arrow-lab\.al-reduced/.test(CSS), "…and CSS that actually stills it");
});

section("loot distribution is sane for every rarity");

t("every chest's odds sum to 1 and reference only real rarities", () => {
  for (const id of E.CHEST_IDS) {
    const odds = E.CHESTS[id].odds;
    for (const r of Object.keys(odds)) assert.ok(RARITIES.includes(r), id + " has odds for unknown rarity " + r);
    const sum = RARITIES.reduce((s, r) => s + (odds[r] || 0), 0);
    assert.ok(Math.abs(sum - 1) < 1e-9, `${id} odds sum to ${sum}`);
  }
});
t("every rarity a chest can roll actually has items behind it in that chest", () => {
  for (const id of E.CHEST_IDS) {
    const pool = E.chestPool(id);
    for (const r of RARITIES) {
      if (!(E.CHESTS[id].odds[r] > 0)) continue;
      assert.ok(pool.some(c => c.rarity === r), `${id} can roll ${r} but has no ${r} items`);
    }
  }
});
t("Bronze leans common, Ultra cannot roll common at all", () => {
  assert.ok(E.CHESTS.bronze.odds.common >= 0.6, "Bronze should mostly hand out approachable commons");
  assert.strictEqual(E.CHESTS.ultra.odds.common, 0);
  assert.strictEqual(E.CHESTS.bronze.odds.epic, 0, "a Bronze Chest must never produce an Epic");
});
t("Silver emphasises common+uncommon; Golden emphasises uncommon+rare", () => {
  const s = E.CHESTS.silver.odds, g = E.CHESTS.golden.odds;
  assert.ok(s.common + s.uncommon >= 0.75, "silver: " + (s.common + s.uncommon));
  assert.ok(g.uncommon + g.rare >= 0.65, "golden: " + (g.uncommon + g.rare));
});
t("loot weights make the plain colours the likeliest commons", () => {
  const commons = E.chestPool("bronze").filter(c => c.rarity === "common");
  const basicW = commons.filter(c => c.basic).reduce((s, c) => s + (c.weight || 1), 0);
  const total = commons.reduce((s, c) => s + (c.weight || 1), 0);
  assert.ok(basicW / total > 0.4, "basics only carry " + Math.round(basicW / total * 100) + "% of the common weight");
});
t("a weighted pick still only ever returns items from the chest's own pool", () => {
  const rng = E.seededRng(99);
  const pool = new Set(E.chestPool("golden").map(c => c.id));
  for (let i = 0; i < 400; i++) {
    const res = E.pickCosmetic("golden", "uncommon", [], rng);
    assert.ok(pool.has(res.cosmetic.id), res.cosmetic.id + " is not in the Golden Chest pool");
  }
});
t("every non-secret, non-starter cosmetic is obtainable somehow", () => {
  for (const c of E.ALL_COSMETICS) {
    if (c.pool === "secret" || c.pool === "starter") continue;
    const reachable = E.chestsContaining(c.id).length > 0 || typeof c.price === "number";
    assert.ok(reachable, c.id + " cannot be bought and drops from nothing");
  }
});

section("the arrow path builder");

t("every arrow geometry produces a real, finite path", () => {
  for (const a of COS.ARROWS) {
    const p = COS.buildArrowPaths(20, 40, 260, 90, { geom: COS.geomFor(a.key) });
    assert.ok(p.body.startsWith("M "), a.key + ": body is not a path");
    assert.ok(!/NaN|Infinity|undefined/.test(p.body + p.accent + p.trail), a.key + ": non-finite coordinates");
    assert.ok(p.body.length > 30, a.key + ": suspiciously short path");
  }
});
t("the tip always lands on the target, whatever the silhouette", () => {
  for (const a of COS.ARROWS) {
    const p = COS.buildArrowPaths(20, 40, 260, 90, { geom: COS.geomFor(a.key) });
    assert.strictEqual(p.pulse.x, 260, a.key + ": the landing ping drifted off target");
    assert.strictEqual(p.pulse.y, 90);
  }
});
t("a degenerate zero-length arrow does not blow up", () => {
  const p = COS.buildArrowPaths(50, 50, 50, 50, { geom: COS.geomFor("standard") });
  assert.ok(!/NaN/.test(p.body));
});
t("preview markup is self-contained, escaped, and carries no external request", () => {
  for (const a of COS.ARROWS.slice(0, 12)) {
    const m = COS.arrowPreviewMarkup(a.key, { w: 120, h: 40 });
    assert.ok(m.startsWith("<svg"), a.key);
    assert.ok(!/url\((?!#)/.test(m), a.key + ": preview reaches outside the document");
    assert.ok(/aria-label="/.test(m), a.key + ": preview has no accessible name");
  }
});
t("preview gradients get unique ids so two previews on one page cannot collide", () => {
  const a = COS.arrowPreviewMarkup("inferno", {}), b = COS.arrowPreviewMarkup("inferno", {});
  const idA = (a.match(/id="(sbar\d+)"/) || [])[1], idB = (b.match(/id="(sbar\d+)"/) || [])[1];
  assert.ok(idA && idB && idA !== idB, "gradient ids collided: " + idA + " / " + idB);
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
  assert.ok(/if\(big\)\s*tl\.fromTo\(a,\{"--rays":0\}/.test(GAME_JS),
    "the --rays ramp should be gated behind the epic/legendary `big` flag");
});
t("--rays is reset when the next chest is staged (no bleed across an open-everything run)", () => {
  assert.ok(/setProperty\("--rays","0"\)/.test(GAME_JS),
    "without this reset a legendary's rays carry into the next chest's opening");
});
t("reduced motion keeps the rays but stops the spin", () => {
  const blocks = (CSS.match(/@media\(prefers-reduced-motion:reduce\)\{[\s\S]*?\n\}/g) || []).join("\n");
  assert.ok(blocks.includes(".cs-chest .cs-rays"), "the ray spin must be disabled under reduced motion");
});

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
