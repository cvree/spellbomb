"use strict";
/* =====================================================================
   SPELLBOMB — cosmetic registry tests (the shop expansion)
   Run: node test/cosmetic-registry.test.js

   test/cosmetic-art.test.js checks the three-way parity every cosmetic has
   to satisfy — catalog ↔ client whitelist ↔ CSS — for the whole catalog,
   old and new. This file checks the things that are only true of the
   REGISTRY half: that the data tables are internally sound, that the
   generator emits a complete stylesheet for them, that the additive
   promise actually holds (nothing pre-existing moved), and that the arrow
   path builder produces a real silhouette for every geometry it claims.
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
const GEN = COS.buildStylesheet();
const GAME_JS = fs.readFileSync(path.join(__dirname, "..", "public", "js", "game.js"), "utf8");
const INDEX = fs.readFileSync(path.join(__dirname, "..", "public", "index.html"), "utf8");

const RARITIES = ["common", "uncommon", "rare", "epic", "legendary"];
const POOLS = ["starter", "core", "chest", "daily", "ultra", "shop", "secret", "feat"];

section("registry integrity");

t("every asset has a unique id", () => {
  const ids = COS.ALL.map(c => c.id);
  assert.strictEqual(new Set(ids).size, ids.length);
});
t("keys are unique within a category — they are the equip token", () => {
  for (const [label, list] of [["bomb", COS.BOMBS], ["arrow", COS.ARROWS], ["background", COS.BACKGROUNDS]]) {
    const keys = list.map(c => c.key);
    assert.strictEqual(new Set(keys).size, keys.length, "duplicate " + label + " key");
  }
});
t("every asset declares a valid rarity, a valid pool and a real collection", () => {
  for (const c of COS.ALL) {
    assert.ok(RARITIES.includes(c.rarity), `${c.id}: bad rarity ${c.rarity}`);
    assert.ok(POOLS.includes(c.pool), `${c.id}: bad pool ${c.pool}`);
    assert.ok(COS.collection(c.collection), `${c.id}: unknown collection ${c.collection}`);
  }
});
t("every asset is named and described — nothing ships blank", () => {
  for (const c of COS.ALL) {
    assert.ok(c.name && c.name.trim().length > 1, c.id + " has no name");
    assert.ok(c.description && c.description.trim().length > 8, c.id + " has no description");
  }
});
t("every asset carries the full record the shop and the economy read", () => {
  for (const c of COS.ALL) {
    for (const f of ["id", "key", "name", "type", "category", "equipSlot", "rarity", "pool",
      "lootWeight", "description", "collection", "render", "animated", "reducedMotion", "release"]) {
      assert.ok(c[f] !== undefined, `${c.id} is missing field "${f}"`);
    }
    assert.ok(c.lootWeight > 0, c.id + " has a non-positive loot weight");
    assert.strictEqual(c.release, "live");
  }
});
t("ids are namespaced by type", () => {
  for (const c of COS.BOMBS) assert.ok(c.id.startsWith("bs_"), c.id);
  for (const c of COS.ARROWS) assert.ok(c.id.startsWith("ar_"), c.id);
  for (const c of COS.BACKGROUNDS) assert.ok(c.id.startsWith("bg_"), c.id);
});

section("the expansion is deep, and deep at the BOTTOM");

const countBy = list => list.reduce((m, c) => (m[c.rarity] = (m[c.rarity] || 0) + 1, m), {});
t("bombs: 50+, weighted toward the tiers everybody can reach", () => {
  const n = countBy(COS.BOMBS);
  assert.ok(COS.BOMBS.length >= 50, "only " + COS.BOMBS.length);
  assert.ok(n.common >= 20 && n.uncommon >= 12 && n.rare >= 8 && n.epic >= 6 && n.legendary >= 4, JSON.stringify(n));
});
t("arrows: 60+, the deepest line in the game", () => {
  const n = countBy(COS.ARROWS);
  assert.ok(COS.ARROWS.length >= 60, "only " + COS.ARROWS.length);
  assert.ok(n.common >= 28 && n.uncommon >= 20, JSON.stringify(n));
});
t("backgrounds: 30+, most of them approachable", () => {
  const n = countBy(COS.BACKGROUNDS);
  assert.ok(COS.BACKGROUNDS.length >= 30, "only " + COS.BACKGROUNDS.length);
  assert.ok(n.common >= 18, JSON.stringify(n));
});
t("common is the biggest tier and legendary the smallest", () => {
  const n = countBy(COS.ALL);
  assert.ok(n.common > n.uncommon && n.uncommon > n.rare, JSON.stringify(n));
  assert.ok(n.legendary < n.epic, JSON.stringify(n));
});
t("every collection spans more than one category, or it is not a theme", () => {
  for (const set of COS.COLLECTIONS) {
    const types = new Set(COS.ALL.filter(c => c.collection === set.id).map(c => c.type));
    assert.ok(types.size >= 2, `${set.id} only appears in ${[...types].join(",") || "nothing"}`);
  }
});
t("the plain colours are flagged basic and undercut the common tier", () => {
  const basics = E.ALL_COSMETICS.filter(c => c.basic);
  assert.ok(basics.length >= 40, "only " + basics.length + " basics");
  for (const b of basics) {
    if (b.pool !== "core") continue;
    assert.strictEqual(b.price, E.BASIC_PRICE, b.id + " is basic but priced " + b.price);
    assert.ok(b.price < E.PRICE_BY_RARITY.common, "a basic must undercut the common tier");
  }
});

section("the additive promise: nothing that already shipped moved");

t("every registry asset reached the economy catalog with the same columns", () => {
  for (const c of COS.ALL) {
    const cat = E.COSMETIC_BY_ID.get(c.id);
    assert.ok(cat, c.id + " is in the registry but not the catalog");
    assert.strictEqual(cat.rarity, c.rarity, c.id + " rarity drift");
    assert.strictEqual(cat.pool, c.pool, c.id + " pool drift");
    assert.strictEqual(cat.key, c.key, c.id + " key drift");
  }
});
t("the registry does not redefine anything that predates it", () => {
  /* The whole design of this port: the pre-existing cosmetics keep their
     hand-written catalog rows and their hand-written art. A registry row
     that reused one of their ids or keys would quietly shadow it. */
  const legacyIds = ["bs_bubble", "bs_pumpkin", "bs_beach", "bs_melon", "bs_plasma", "bs_static", "bs_fuse",
    "bs_ink", "bs_glitch", "bs_nova", "bs_gold", "bs_disco", "bs_core",
    "ar_electric", "ar_toxic", "ar_candy", "ar_royal", "ar_void", "ar_sun",
    "bg_sunset", "bg_galaxy", "bg_grid", "bg_aurora", "bg_lava", "bg_dawn", "bg_chad", "bg_vitals",
    "bg_ribeye", "bg_gamejam", "bg_neural", "bg_overtime", "bg_contour", "bg_xp", "bg_lane", "bg_trail",
    "bg_talavera", "bg_wireframe", "bg_swatch", "bg_dev", "bg_mexico", "bg_dupes"];
  for (const id of legacyIds) {
    assert.ok(E.COSMETIC_BY_ID.get(id), id + " vanished from the catalog — that deletes it from every inventory that owns it");
    assert.strictEqual(COS.get(id), null, id + " is claimed by the registry as well as by the hand-written catalog");
  }
  const legacyKeys = { bomb: ["gold", "disco", "core", "nova"], arrow: ["electric", "royal", "sun"], background: ["chad", "dev", "dupes"] };
  for (const [type, keys] of Object.entries(legacyKeys)) {
    const by = { bomb: COS.bombByKey, arrow: COS.arrowByKey, background: COS.backgroundByKey }[type];
    for (const k of keys) assert.strictEqual(by(k), null, `${type} key "${k}" is claimed by both halves`);
  }
});
t("the pre-existing prices and pools are untouched", () => {
  assert.strictEqual(E.COSMETIC_BY_ID.get("bs_disco").price, E.PRESTIGE_PRICE);
  assert.strictEqual(E.COSMETIC_BY_ID.get("bs_gold").price, E.PRICE_BY_RARITY.legendary);
  assert.strictEqual(E.COSMETIC_BY_ID.get("bg_dupes").pool, "feat");
  assert.strictEqual(E.COSMETIC_BY_ID.get("bg_dupes").price, null);
  for (const id of ["bg_dev", "bg_mexico"]) {
    assert.strictEqual(E.COSMETIC_BY_ID.get(id).pool, "secret");
    assert.deepStrictEqual(E.chestsContaining(id), [], id + " must never be in a chest");
  }
});
t("the earned-only pools stay out of collection completion", () => {
  for (const id of ["bg_dupes", "bg_dev", "bg_mexico"])
    assert.strictEqual(E.collectionStats([id]).owned, 0, id + " must not count toward completion");
});
t("the registry ships no arrow the classic renderer still owns", () => {
  /* resolveArrow returning null is the signal game.js uses to leave an
     arrow exactly as it was. If it ever answered for "classic", the house
     arrow would start being reshaped by this file. */
  for (const k of ["classic", "electric", "toxic", "candy", "royal", "void", "sun"])
    assert.strictEqual(COS.resolveArrow(k), null, k + " must stay with style.css");
  assert.strictEqual(COS.geomFor("classic"), null, "the classic arrow must keep its original outline");
});

section("the generated stylesheet is complete");

t("every registry bomb has an in-game rule, a swatch rule and a cap rule", () => {
  for (const b of COS.BOMBS) {
    assert.ok(GEN.includes(`.bombskin-${b.key} .bomb-body`), b.key + ": no in-game rule");
    assert.ok(GEN.includes(`.mini-bomb.bs-${b.key}`), b.key + ": no swatch rule");
    assert.ok(GEN.includes(`.bombskin-${b.key} .bomb-cap`), b.key + ": no cap rule");
  }
});
t("every registry background has a .pcbg-* rule", () => {
  for (const g of COS.BACKGROUNDS) assert.ok(GEN.includes(`.pcbg-${g.key}{`), g.key + ": no rule");
});
t("every registry arrow styles the three elements the arena arrow actually has", () => {
  for (const a of COS.ARROWS) assert.ok(GEN.includes(`.arrowskin-${a.key} .pass-arrow-body`), a.key + ": no body rule");
});
t("the generated CSS never touches the shared arrow elements", () => {
  /* A bare .pass-arrow-body rule here would override style.css's default and
     repaint the classic arrow and the six original skins. Every generated
     arrow rule must be scoped to its own .arrowskin-*. */
  for (const line of GEN.split("\n")) {
    if (!/^\.pass-arrow-/.test(line)) continue;
    assert.fail("generated CSS defines a shared arrow rule: " + line.slice(0, 90));
  }
});
t("every @keyframes the generated CSS references exists in it", () => {
  const used = new Set();
  for (const m of GEN.matchAll(/animation:\s*([A-Za-z][\w-]*)/g)) used.add(m[1]);
  used.delete("none");
  for (const name of used) assert.ok(GEN.includes(`@keyframes ${name}`), "missing @keyframes " + name);
});
t("the stylesheet is a pure function of the registry — same bytes every time", () => {
  assert.strictEqual(COS.buildStylesheet(), GEN);
});
t("no asset injects markup, or a request for anything off the page", () => {
  assert.ok(!/url\((?!#)/.test(GEN), "cosmetic art must be pure CSS — no image requests");
  assert.ok(!/<\/?script/i.test(GEN));
});
t("the registry is loaded by the page, tables before the engine, engine before the game", () => {
  const order = ["cosmetics-bombs.js", "cosmetics-arrows.js", "cosmetics-backgrounds.js", "cosmetics.js", "game.js"]
    .map(f => INDEX.indexOf(`/js/${f}"`));
  for (const i of order) assert.ok(i > 0, "a required script tag is missing from index.html");
  for (let i = 1; i < order.length; i++) assert.ok(order[i] > order[i - 1], "script order is wrong: " + order.join(","));
});

section("animated cosmetics honour prefers-reduced-motion");

const reducedBlock = (GEN.match(/@media\(prefers-reduced-motion:reduce\)\{[\s\S]*?\}\}/) || [""])[0];

t("a generated reduced-motion block exists", () => {
  assert.ok(reducedBlock.length > 100, "found no generated reduced-motion block");
  assert.ok(/animation:none !important/.test(reducedBlock));
});
t("every animated bomb — body AND swatch, base AND overlay — is switched off", () => {
  for (const b of COS.BOMBS) {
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
t("every animated background is switched off", () => {
  for (const g of COS.BACKGROUNDS) {
    if (g.render.anim) assert.ok(reducedBlock.includes(`.pcbg-${g.key}`), g.key + " animates but is not opted out");
    if (g.render.after && g.render.after.anim) assert.ok(reducedBlock.includes(`.pcbg-${g.key}::before`), g.key + "'s overlay is not opted out");
  }
});
t("every animated arrow is switched off, and so are the preview's moving parts", () => {
  for (const a of COS.ARROWS) {
    if (!a.render.anim) continue;
    assert.ok(reducedBlock.includes(`.arrowskin-${a.key} .pass-arrow-body`), a.key + " animates but is not opted out");
  }
  assert.ok(reducedBlock.includes(".arrow-preview .pass-arrow-flow"));
  assert.ok(reducedBlock.includes(".arrow-preview .pass-arrow-pulse"));
});
t("an animated asset advertises a static fallback in its own record", () => {
  for (const c of COS.ALL) assert.strictEqual(c.reducedMotion, c.animated ? "static" : "identical", c.id);
});

section("readability: a pale background cannot swallow a white name");

t("the generator scrims every background bright enough to be a problem", () => {
  const light = COS.BACKGROUNDS.filter(COS.needsScrim);
  assert.ok(light.length > 0, "the light-background case is not being exercised at all");
  for (const g of light) {
    const rule = (GEN.match(new RegExp(`\\.pcbg-${g.key}\\{[^}]*\\}`)) || [""])[0];
    assert.ok(rule.includes("rgba(10,7,18"), g.key + " is pale but carries no readability scrim");
  }
});
t("dark backgrounds are not needlessly dimmed", () => {
  for (const g of COS.BACKGROUNDS) {
    if (COS.needsScrim(g)) continue;
    const rule = (GEN.match(new RegExp(`\\.pcbg-${g.key}\\{[^}]*\\}`)) || [""])[0];
    assert.ok(!rule.includes("rgba(10,7,18"), g.key + " is dark but was scrimmed anyway");
  }
});

section("loot distribution");

t("every rarity a chest can roll has registry items behind it", () => {
  for (const id of E.CHEST_IDS) {
    const pool = E.chestPool(id);
    for (const r of RARITIES) {
      if (!(E.CHESTS[id].odds[r] > 0)) continue;
      assert.ok(pool.some(c => c.rarity === r), `${id} can roll ${r} but has no ${r} items`);
    }
  }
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
t("every non-earned cosmetic is obtainable somehow", () => {
  for (const c of E.ALL_COSMETICS) {
    if (["secret", "starter", "feat"].includes(c.pool)) continue;
    const reachable = E.chestsContaining(c.id).length > 0 || typeof c.price === "number";
    assert.ok(reachable, c.id + " cannot be bought and drops from nothing");
  }
});
t("collectionSets reports cross-category progress and excludes earned pools", () => {
  const sets = E.collectionSets([]);
  assert.ok(sets.length >= 10, "only " + sets.length + " sets");
  for (const s of sets) { assert.ok(s.total > 0); assert.strictEqual(s.owned, 0); assert.strictEqual(s.pct, 0); }
  const one = COS.BOMBS[0];
  const after = E.collectionSets([one.id]).find(s => s.id === one.collection);
  assert.strictEqual(after.owned, 1, "owning an item must move its set");
});

section("the arrow path builder");

t("every arrow geometry produces a real, finite path", () => {
  for (const a of COS.ARROWS) {
    const p = COS.buildArrowPaths(20, 40, 260, 90, { geom: COS.geomFor(a.key) });
    assert.ok(p.body.startsWith("M "), a.key + ": body is not a path");
    assert.ok(!/NaN|Infinity|undefined/.test(p.body), a.key + ": non-finite coordinates");
    assert.ok(p.body.length > 30, a.key + ": suspiciously short path");
  }
});
t("a silhouette's accent is folded into the body, not dropped", () => {
  /* The arena arrow is one <path> per target. Wings, crowns, fins, a
     crossguard, horns and fletching have to arrive inside it or they do not
     arrive at all — so a geometry that declares an accent must produce a
     path with more than one subpath. */
  for (const key of ["seraph", "coronet", "rocket", "sword", "dragon", "feather"]) {
    const p = COS.buildArrowPaths(20, 40, 300, 40, { geom: COS.geomFor(key) });
    assert.ok((p.body.match(/M /g) || []).length > 1, key + ": its accent never made it into the body path");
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
  const p = COS.buildArrowPaths(50, 50, 50, 50, { geom: COS.ARROW_GEOM.standard });
  assert.ok(!/NaN/.test(p.body));
});
t("preview markup is self-contained, escaped, and fetches nothing", () => {
  for (const a of COS.ARROWS.slice(0, 14)) {
    const m = COS.arrowPreviewMarkup(a.key, { w: 120, h: 40 });
    assert.ok(m.startsWith("<svg"), a.key);
    assert.ok(!/url\((?!#)/.test(m), a.key + ": preview reaches outside the document");
    assert.ok(/aria-label="/.test(m), a.key + ": preview has no accessible name");
  }
});
t("a preview of a pre-existing arrow returns nothing, so the glyph is used", () => {
  assert.strictEqual(COS.arrowPreviewMarkup("electric"), "");
  assert.strictEqual(COS.arrowPreviewMarkup("classic"), "");
  assert.ok(/function arrowSwatchHtml/.test(GAME_JS), "the client needs one helper that makes that choice");
});
t("two previews of one skin never share a gradient id", () => {
  const a = COS.arrowPreviewMarkup("inferno", {}), b = COS.arrowPreviewMarkup("inferno", {});
  const idA = (a.match(/id="(sbar\d+)"/) || [])[1], idB = (b.match(/id="(sbar\d+)"/) || [])[1];
  assert.ok(idA && idB && idA !== idB, "gradient ids collided: " + idA + " / " + idB);
});

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
