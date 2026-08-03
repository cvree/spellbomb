"use strict";
/* =====================================================================
   SPELLBOMB — prize cosmetic render tests
   Run: node test/prizes.test.js

   The reward system could GRANT all 67 prize cosmetics before this layer
   existed; nothing rendered them. That failure mode is completely silent —
   the server records the grant, the Reward Drops page shows the chip, the
   equip succeeds, and the player wears nothing. Every assertion below
   exists to make one link in that chain fail loudly instead.

   What it pins:

     1. CATALOG ↔ CLIENT. Every prize type the catalog defines has a slot in
        the client's PRIZE_SLOTS, an owned-array name, a default value, and a
        swatch branch. A type with no swatch equips to a blank button.

     2. ART ↔ CSS. Every animation name any prize's art token asks for is in
        the client's closed set AND has a real keyframes rule. An unknown
        name resolves to no animation, so this is the difference between an
        entrance and a player card that simply appears.

     3. THE WIRE. Every prize slot the arena renders is actually broadcast in
        the room snapshot, and the local-only ones deliberately are not.

     4. INJECTION. Colours from the catalog end up inside a style attribute,
        so they go through a literal-colour validator first. Both halves are
        pinned: the validator rejects what it should, and the render path
        genuinely calls it.

     5. READABILITY. The fuse ring's danger ramp is never recoloured by a
        cosmetic, and every prize animation is covered by reduced motion.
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

const CATALOG = require("../lib/reward-catalog");
const GAME_JS = fs.readFileSync(path.join(__dirname, "..", "public", "js", "game.js"), "utf8");
const CSS = fs.readFileSync(path.join(__dirname, "..", "public", "css", "style.css"), "utf8");
const SERVER_JS = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
const INDEX_HTML = fs.readFileSync(path.join(__dirname, "..", "public", "index.html"), "utf8");

/* Read the client's own tables out of the real source, so a rename in
   game.js fails this file instead of silently un-testing it. */
function jsArray(name) {
  const m = GAME_JS.match(new RegExp("const " + name + "=(\\[[^\\]]*\\])"));
  assert.ok(m, "could not find " + name + " in game.js");
  return JSON.parse(m[1].replace(/'/g, '"'));
}
const PRIZE_SLOTS = jsArray("PRIZE_SLOTS");
const NP_ANIMS = jsArray("NP_ANIMS");
const ENTRANCE_ANIMS = jsArray("ENTRANCE_ANIMS");
const BROADCAST_SLOTS = JSON.parse(
  (SERVER_JS.match(/const BROADCAST_PRIZE_SLOTS = (\[[^\]]*\])/) || [])[1].replace(/'/g, '"')
);

section("catalog ↔ client: every prize type can actually be worn");

t("the client knows every prize type the catalog defines", () => {
  const missing = CATALOG.PRIZE_TYPES.filter(ty => !PRIZE_SLOTS.includes(ty));
  assert.deepStrictEqual(missing, [], "these would never render: " + missing.join(", "));
});

t("the client invents no slot the catalog does not have", () => {
  const extra = PRIZE_SLOTS.filter(s => !CATALOG.PRIZE_TYPES.includes(s));
  assert.deepStrictEqual(extra, [], "these resolve to nothing: " + extra.join(", "));
});

t("the client's owned-array names match the server's PRIZE_CATEGORY exactly", () => {
  const m = GAME_JS.match(/const PRIZE_OWNED_KEY=\{([^}]*)\}/);
  assert.ok(m, "PRIZE_OWNED_KEY not found");
  const client = {};
  for (const pair of m[1].split(",")) {
    const [k, v] = pair.split(":").map(s => s.trim().replace(/"/g, ""));
    if (k) client[k] = v;
  }
  assert.deepStrictEqual(client, CATALOG.PRIZE_CATEGORY,
    "an equip row would read an inventory array that does not exist");
});

t("every prize type has a swatch branch in prizeSwatchHtml", () => {
  const body = GAME_JS.slice(GAME_JS.indexOf("function prizeSwatchHtml"),
                             GAME_JS.indexOf("function prizeDefaultSwatchHtml"));
  const missing = CATALOG.PRIZE_TYPES.filter(ty => !body.includes('case "' + ty + '"'));
  assert.deepStrictEqual(missing, [], "these equip to a blank button: " + missing.join(", "));
});

t("every prize type has a labelled equip group", () => {
  const body = GAME_JS.slice(GAME_JS.indexOf("const PRIZE_SLOT_META="),
                             GAME_JS.indexOf("function prizeSwatchHtml"));
  const missing = CATALOG.PRIZE_TYPES.filter(ty => !new RegExp("\\b" + ty + ":\\s*\\{").test(body));
  assert.deepStrictEqual(missing, [], "these would render an unlabelled row: " + missing.join(", "));
});

section("art tokens ↔ CSS: every animation a prize asks for exists");

t("every nameplate animation is in NP_ANIMS and has a keyframes rule", () => {
  const wanted = [...new Set(CATALOG.PRIZE_COSMETICS
    .filter(c => c.type === "nameplate" && c.art && c.art.anim && c.art.anim !== "none")
    .map(c => c.art.anim))];
  assert.ok(wanted.length, "no animated nameplates — this test would be vacuous");
  for (const a of wanted) {
    assert.ok(NP_ANIMS.includes(a), a + " is not in the client's closed set — it would silently do nothing");
    assert.ok(CSS.includes(".npa-" + a), "no .npa-" + a + " rule in the stylesheet");
  }
});

t("every entrance animation is in ENTRANCE_ANIMS and has a keyframes rule", () => {
  const wanted = [...new Set(CATALOG.PRIZE_COSMETICS
    .filter(c => c.type === "entrance" && c.art && c.art.anim)
    .map(c => c.art.anim))];
  assert.ok(wanted.length, "no entrances — this test would be vacuous");
  for (const a of wanted) {
    assert.ok(ENTRANCE_ANIMS.includes(a), a + " is not in the client's closed set");
    assert.ok(CSS.includes(".pcard.pz-enter-" + a), "no .pcard.pz-enter-" + a + " rule");
    assert.ok(new RegExp("@keyframes pzEnter" + a[0].toUpperCase() + a.slice(1) + "\\b").test(CSS),
      "no keyframes behind .pz-enter-" + a);
  }
});

t("every entrance keyframe ends on the card's resting transform", () => {
  /* An entrance that finishes anywhere else leaves the card parked off its
     laid-out position for the rest of the match — the animation ends, the
     transform snaps back, and the card visibly jumps. */
  for (const a of ENTRANCE_ANIMS) {
    const name = "pzEnter" + a[0].toUpperCase() + a.slice(1);
    const block = (CSS.match(new RegExp("@keyframes " + name + "\\{[\\s\\S]*?\\n\\}")) || [])[0] || "";
    assert.ok(block, "missing keyframes " + name);
    const last = block.slice(block.lastIndexOf("100%"));
    assert.ok(/translate\(-50%,-50%\)/.test(last) || !/transform/.test(last),
      name + " does not land on translate(-50%,-50%)");
  }
});

t("no prize art asks for an announcer variant the sfx pack does not ship", () => {
  const packs = CATALOG.PRIZE_COSMETICS.filter(c => c.type === "announcer");
  assert.ok(packs.length, "no announcer packs — this test would be vacuous");
  for (const p of packs) {
    assert.ok(["hi", "lo"].includes(p.art.variant),
      p.id + " asks for variant '" + p.art.variant + "', which setAnnouncer rejects");
    assert.ok(p.art.pitch >= 0.8 && p.art.pitch <= 1.25,
      p.id + "'s pitch would be clamped, so the pack would not sound as designed");
  }
});

section("the wire: worn prizes reach the room, private ones do not");

t("every prize the arena renders is broadcast in the room snapshot", () => {
  for (const slot of ["title", "nameplate", "badge", "fuse", "trail", "boom", "victory", "entrance"]) {
    assert.ok(BROADCAST_SLOTS.includes(slot), slot + " is rendered from the room payload but never sent");
  }
});

t("the announcer is deliberately NOT broadcast", () => {
  /* It is mixed on the local device from the local profile. Shipping it would
     tell every other client something none of them can render. */
  assert.ok(!BROADCAST_SLOTS.includes("announcer"));
  assert.ok(/setAnnouncer\(prizeArtOf\("announcer",myPrizeKey\("announcer"\)\)\)/.test(GAME_JS),
    "the announcer must be applied from the local profile");
});

t("every broadcast slot is a real prize type with a default", () => {
  for (const slot of BROADCAST_SLOTS) {
    assert.ok(CATALOG.PRIZE_TYPES.includes(slot), slot + " is not a prize type");
    assert.ok(CATALOG.PRIZE_DEFAULT[slot], slot + " has no default, so an unequipped player broadcasts undefined");
  }
});

t("the room snapshot spreads the prize block onto every player", () => {
  assert.ok(/\.\.\.\(p\.prizes \|\| defaultPrizeLook\(\)\)/.test(SERVER_JS),
    "pub() must carry prizes for every player, bots included");
});

t("equipping mid-lobby re-syncs the room's copy", () => {
  const sync = SERVER_JS.slice(SERVER_JS.indexOf("function syncRoomCosmetics"),
                               SERVER_JS.indexOf("function syncRoomCosmetics") + 700);
  assert.ok(/p\.prizes = prizeLook\(prof\)/.test(sync),
    "a title equipped mid-lobby would not show until the next join");
});

t("the prize catalog is shipped on the same payload every screen already has", () => {
  assert.ok(/SHOP\.prizes = PUBLIC_PRIZES/.test(SERVER_JS),
    "without this the leaderboard and the arena cannot resolve a key to its art");
  assert.ok(/SHOP\.prizeDefaults = CATALOG\.PRIZE_DEFAULT/.test(SERVER_JS));
});

t("leaderboard rows carry the worn cosmetics on every board", () => {
  // Ranked boards dress rows through one helper; the daily board builds its
  // own rows and used to omit them entirely.
  const dress = SERVER_JS.slice(SERVER_JS.indexOf("const dress = r =>"),
                                SERVER_JS.indexOf("const dress = r =>") + 700);
  for (const f of ["title", "nameplate", "badge"]) assert.ok(dress.includes(f + ":"), "ranked rows drop " + f);
  const daily = SERVER_JS.slice(SERVER_JS.indexOf('socket.on("daily_leaderboard_get"'),
                                SERVER_JS.indexOf('socket.on("daily_get"'));
  for (const f of ["title", "nameplate", "badge"]) assert.ok(daily.includes(f + ":"), "daily rows drop " + f);
});

section("injection: catalog colours are validated before they reach a style attribute");

t("pzColor accepts hex and rgb()/rgba(), and rejects everything else", () => {
  const src = GAME_JS.slice(GAME_JS.indexOf("function pzColor"));
  const fn = new Function("return " + src.slice(0, src.indexOf("\n}") + 2).replace(/^function /, "function "))();
  assert.strictEqual(fn("#ffb703", "X"), "#ffb703");
  assert.strictEqual(fn("#fff", "X"), "#fff");
  assert.strictEqual(fn("rgba(255,183,3,.85)", "X"), "rgba(255,183,3,.85)");
  assert.strictEqual(fn("rgb(1,2,3)", "X"), "rgb(1,2,3)");
  // The ones that matter: anything that could carry a payload out of a style
  // attribute has to come back as the fallback, not as itself.
  for (const bad of ["url(javascript:alert(1))", "red;background:url(x)", "var(--x)",
                     "expression(alert(1))", "#zzz", "", null, undefined, "rgba(1,2,3,4);}"]) {
    assert.strictEqual(fn(bad, "X"), "X", JSON.stringify(bad) + " was let through");
  }
});

t("every catalog colour passes its own validator", () => {
  const src = GAME_JS.slice(GAME_JS.indexOf("function pzColor"));
  const fn = new Function("return " + src.slice(0, src.indexOf("\n}") + 2))();
  const FIELDS = ["color", "from", "to", "glow", "a", "b", "c", "tint"];
  for (const c of CATALOG.PRIZE_COSMETICS) {
    for (const f of FIELDS) {
      if (c.art && c.art[f] != null) {
        assert.strictEqual(fn(c.art[f], "REJECTED"), c.art[f],
          c.id + "." + f + " (" + c.art[f] + ") would silently fall back to a default colour");
      }
    }
  }
});

t("every render path that writes a catalog colour routes it through pzColor", () => {
  /* A raw art value interpolated straight into a style attribute is the one
     way this layer could become an injection point, so the shape of each
     call is pinned rather than trusted. */
  for (const fname of ["prizeNameHtml", "prizeTitleHtml", "prizeSwatchHtml", "applyFuseCosmetic",
                       "applyTrailCosmetic", "applyBoomCosmetic", "playVictoryFlourish"]) {
    const at = GAME_JS.indexOf("function " + fname);
    assert.ok(at > -1, fname + " is gone — this test needs updating");
    const body = GAME_JS.slice(at, GAME_JS.indexOf("\n}", at));
    assert.ok(body.includes("pzColor("), fname + " writes art without validating it");
  }
});

t("glyphs from the catalog are escaped, never injected as markup", () => {
  const badge = GAME_JS.slice(GAME_JS.indexOf("function prizeBadgeHtml"));
  assert.ok(/escapeHtml\(glyph\)/.test(badge.slice(0, badge.indexOf("\n}"))),
    "a badge glyph must be escaped");
  const vic = GAME_JS.slice(GAME_JS.indexOf("function playVictoryFlourish"));
  assert.ok(/textContent=/.test(vic.slice(0, vic.indexOf("\n}\nconst CHEST_TIER_LABEL"))),
    "victory glyphs must be set as text, not innerHTML");
});

section("readability: a cosmetic may never hide information");

t("the fuse ring keeps its green→amber→red danger ramp", () => {
  const body = GAME_JS.slice(GAME_JS.indexOf("function setTimerFill"), GAME_JS.indexOf("function applyFuseCosmetic"));
  const arc = body.slice(body.indexOf("if(arc){"));
  assert.ok(arc.includes('"#3ddc97"') && arc.includes('"#ffb703"') && arc.includes('"#ff4d6d"'),
    "the ring's colour must stay a literal ramp, not a cosmetic variable");
  assert.ok(!arc.includes("--pz-fuse"), "a fuse cosmetic must never reach the ring arc");
});

t("a fuse cosmetic only touches the wick and the spark", () => {
  const rules = CSS.split("\n").filter(l => l.includes("--pz-fuse") && l.includes("{"));
  assert.ok(rules.length, "no fuse rules at all");
  for (const r of rules) {
    assert.ok(!/fuse-ring/.test(r), "a fuse rule reaches the danger ring: " + r.trim().slice(0, 80));
  }
});

t("panic still overrides an equipped fuse colour", () => {
  assert.ok(/\.bomb-wrap\.panic\[style\*="--pz-fuse"\][^{]*\.fuse-line/.test(CSS),
    "at the bottom of the fuse everything must go red regardless of cosmetics");
});

t("the victory flourish can never swallow a click on the results screen", () => {
  const block = (CSS.match(/\.pz-victory\{[^}]*\}/) || [])[0] || "";
  assert.ok(/pointer-events:none/.test(block), ".pz-victory must be pointer-events:none");
});

t("every prize animation is turned off under reduced motion", () => {
  const rm = CSS.slice(CSS.lastIndexOf("@media(prefers-reduced-motion:reduce)"));
  for (const a of NP_ANIMS) assert.ok(rm.includes(".npa-" + a), ".npa-" + a + " ignores reduced motion");
  for (const a of ENTRANCE_ANIMS) assert.ok(rm.includes(".pz-enter-" + a), ".pz-enter-" + a + " ignores reduced motion");
  assert.ok(rm.includes(".pz-victory"), "the victory flourish ignores reduced motion");
});

t("the entrance render path checks reduced motion before it animates", () => {
  const body = GAME_JS.slice(GAME_JS.indexOf("function playEntrance"));
  assert.ok(/prefers-reduced-motion/.test(body.slice(0, body.indexOf("\n}"))),
    "an entrance must fall back to the stock pop, not just rely on CSS");
});

section("the surfaces exist");

t("the profile hero has somewhere to show what you are wearing", () => {
  assert.ok(INDEX_HTML.includes('id="profileWorn"'), "no #profileWorn in the markup");
  assert.ok(GAME_JS.includes("renderProfileWorn()"), "renderProfile never fills it");
});

t("the player card has its own title row, separate from the name row", () => {
  const build = GAME_JS.slice(GAME_JS.indexOf("function buildPlayerCard"), GAME_JS.indexOf("function patchPlayerCard"));
  assert.ok(build.includes('data-role="title"'), "no title node on the card");
  // The name row ellipsises; a title sharing it would fight the name for space.
  assert.ok(build.indexOf('data-role="title"') > build.indexOf('data-role="name"'));
});

t("player-card prize dressing is diffed, not rebuilt every tick", () => {
  const patch = GAME_JS.slice(GAME_JS.indexOf("function patchPlayerCard"), GAME_JS.indexOf("function renderPlayers"));
  assert.ok(/nm\.dataset\.val!==wantName/.test(patch), "the name block must stay diffed");
  assert.ok(/ttl\.dataset\.val!==wantTitle/.test(patch), "the title must be diffed too — this runs several times a second");
});

t("all three leaderboard surfaces render the worn cosmetics", () => {
  const body = GAME_JS.slice(GAME_JS.indexOf("function renderLeaderboardBoard"));
  const fn = body.slice(0, body.indexOf("socket.on(\"leaderboard_data\""));
  assert.strictEqual((fn.match(/prizeNameHtml\(/g) || []).length, 3,
    "podium, row and the out-of-top-50 card must all dress the name");
  assert.ok((fn.match(/prizeTitleHtml\(/g) || []).length >= 3);
});

console.log("\n" + passed + " passed, " + failed + " failed");
process.exit(failed ? 1 : 0);
