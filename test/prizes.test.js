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

/* Every `@media (prefers-reduced-motion: reduce)` block in the stylesheet, body
   only, concatenated. This used to be `CSS.slice(CSS.lastIndexOf(...))` — the
   LAST such block, run to the end of the file — which silently assumed the
   prize rules were the last thing in style.css that opts out of motion. The
   moment anything else was appended after them (the Featured storefront, in
   this case) the assertion started reading the wrong block and failed for a
   reason that had nothing to do with prizes. Collecting every block, with its
   braces actually matched, asks the question the test means to ask: is this
   selector turned off under reduced motion ANYWHERE. */
function reducedMotionBlocks(css) {
  const open = /@media\s*\(\s*prefers-reduced-motion\s*:\s*reduce\s*\)\s*\{/g;
  const out = [];
  let m;
  while ((m = open.exec(css))) {
    let depth = 1, i = m.index + m[0].length;
    const start = i;
    while (i < css.length && depth > 0) {
      if (css[i] === "{") depth++;
      else if (css[i] === "}") depth--;
      i++;
    }
    out.push(css.slice(start, i - 1));
  }
  return out.join("\n");
}
const REDUCED_MOTION_CSS = reducedMotionBlocks(CSS);
const INDEX_HTML = fs.readFileSync(path.join(__dirname, "..", "public", "index.html"), "utf8");

/* Pull one @keyframes body out of the stylesheet by BALANCING BRACES.
   The obvious `[\s\S]*?\n\}` regex silently over-matches: keyframe blocks end
   in `}}` on the last frame's line, so it ran on to the next rule that happened
   to start a line with `}` and made every assertion against `block` vacuous.
   That is exactly the failure this file exists to catch, so it does not get to
   have it. */
function keyframes(name) {
  const at = CSS.indexOf("@keyframes " + name + "{");
  if (at < 0) return "";
  let depth = 0, i = CSS.indexOf("{", at);
  for (let j = i; j < CSS.length; j++) {
    if (CSS[j] === "{") depth++;
    else if (CSS[j] === "}") { depth--; if (depth === 0) return CSS.slice(at, j + 1); }
  }
  return "";
}
/* Every `NN%{...}` frame inside a keyframes body. */
function framesOf(body) {
  return [...body.matchAll(/(\d+)%\s*\{([^}]*)\}/g)].map(m => ({ pct: Number(m[1]), decl: m[2] }));
}

/* Read the client's own tables out of the real source, so a rename in
   game.js fails this file instead of silently un-testing it. */
function jsArray(name) {
  const m = GAME_JS.match(new RegExp("const " + name + "=(\\[[^\\]]*\\])"));
  assert.ok(m, "could not find " + name + " in game.js");
  return JSON.parse(m[1].replace(/'/g, '"'));
}
const PRIZE_SLOTS = jsArray("PRIZE_SLOTS");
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

t("the brace-balanced keyframes reader really is scoped to one block", () => {
  // Guards the guard: if this ever returns the rest of the stylesheet again,
  // every assertion built on it goes quietly true.
  const d = keyframes("pzEnterDescend");
  assert.ok(d.startsWith("@keyframes pzEnterDescend{"), "wrong block");
  assert.ok(d.endsWith("}"), "unterminated block");
  assert.ok(!d.includes("@keyframes pzEnterSlide"), "over-matched into the next block");
  assert.ok(!d.includes("prefers-reduced-motion"), "over-matched to the end of the file");
  assert.ok(framesOf(d).length >= 2, "no frames parsed");
});

t("every entrance keyframe ends exactly on the host element's resting position", () => {
  /* An entrance that finishes anywhere else leaves the element parked off its
     laid-out position — the animation ends, the transform snaps back, and it
     visibly jumps. The rest position is a pair of variables because the same
     five animations run on an arena card (which rests at -50%,-50%) and a
     lobby row (which rests at 0,0). */
  const REST = "translate(var(--pz-rest-x),var(--pz-rest-y))";
  for (const a of ENTRANCE_ANIMS) {
    const name = "pzEnter" + a[0].toUpperCase() + a.slice(1);
    const body = keyframes(name);
    assert.ok(body, "missing keyframes " + name);
    const frames = framesOf(body);
    const last = frames.find(f => f.pct === 100);
    assert.ok(last, name + " has no 100% frame");
    assert.ok(last.decl.replace(/\s/g, "").includes(REST),
      name + " does not land on the resting transform");
    // And no frame may hardcode the arena's offset, which would break the
    // lobby row that shares these animations.
    for (const f of frames) {
      assert.ok(!/-50%,\s*-50%/.test(f.decl),
        name + " " + f.pct + "% hardcodes the arena offset instead of using the variables");
    }
  }
});

t("both surfaces that play an entrance declare a resting position", () => {
  assert.ok(/:root\{[^}]*--pz-rest-x:0px/.test(CSS), "no default rest position");
  assert.ok(/\.arena-players \.pcard\{--pz-rest-x:-50%;--pz-rest-y:-50%\}/.test(CSS),
    "the arena card must override the rest position or its entrance flies off-centre");
  for (const a of ENTRANCE_ANIMS) {
    assert.ok(CSS.includes(".lobby-item.pz-enter-" + a),
      "the lobby row cannot play " + a + ", but the catalog calls entrances a lobby cosmetic");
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
  for (const slot of ["title", "badge", "fuse", "trail", "boom", "victory", "entrance"]) {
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
  for (const f of ["title", "badge"]) assert.ok(dress.includes(f + ":"), "ranked rows drop " + f);
  const daily = SERVER_JS.slice(SERVER_JS.indexOf('socket.on("daily_leaderboard_get"'),
                                SERVER_JS.indexOf('socket.on("daily_get"'));
  for (const f of ["title", "badge"]) assert.ok(daily.includes(f + ":"), "daily rows drop " + f);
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
  // prizeNameHtml is deliberately absent: with nameplates gone it writes no
  // catalog colour at all, only an escaped name and the badge glyph.
  for (const fname of ["prizeTitleHtml", "prizeSwatchHtml", "applyFuseCosmetic",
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
  const rm = REDUCED_MOTION_CSS;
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

t("every surface that prints a player's name dresses it", () => {
  /* The whole point of a worn cosmetic is that it is worn EVERYWHERE. A
     surface that prints a bare name is a surface where winning looks like
     nothing, so each one is named here rather than left to inspection. */
  const surfaces = {
    "arena player card": ["function patchPlayerCard", "function renderPlayers"],
    "lobby list":        ['$("lobbyList").innerHTML', "// pop the list only when"],
    "final standings":   ['$("standings").innerHTML', "// Memorable match stats"]
  };
  for (const [what, [from, to]] of Object.entries(surfaces)) {
    const a = GAME_JS.indexOf(from), b = GAME_JS.indexOf(to);
    assert.ok(a > -1 && b > a, "could not locate the " + what + " renderer");
    const body = GAME_JS.slice(a, b);
    assert.ok(body.includes("prizeNameHtml("), what + " prints a bare name");
    assert.ok(body.includes("prizeTitleHtml("), what + " drops the title");
  }
});

t("the final standings are dressed from the payload, not from the live room", () => {
  /* game_over fires before the room is re-broadcast, and a player who drops
     in between would lose their own trophy on their own results screen. */
  const st = SERVER_JS.slice(SERVER_JS.indexOf("const standings = order.map"),
                             SERVER_JS.indexOf("const matchDurationMs"));
  assert.ok(/\.\.\.\(pl\.prizes \|\| defaultPrizeLook\(\)\)/.test(st),
    "standings must carry the worn cosmetics");
  const vic = GAME_JS.slice(GAME_JS.indexOf("function playVictoryFlourish"));
  assert.ok(/standing\.victory\s*\|\|/.test(vic.slice(0, vic.indexOf("\n}"))),
    "the flourish must prefer the standing over the live-room lookup");
});

t("a lobby entrance plays once per arrival, not on every room update", () => {
  /* The lobby list is rebuilt with innerHTML several times a second. An
     entrance class written in unconditionally would restart the animation on
     every tick, for everyone, forever. */
  const fn = GAME_JS.slice(GAME_JS.indexOf("function lobbyEntranceClass"));
  const body = fn.slice(0, fn.indexOf("\n}"));
  assert.ok(/lobbySeen\.has\(p\.id\)/.test(body), "not gated on a seen-set");
  assert.ok(/lobbySeen\.add\(p\.id\)/.test(body), "the seen-set is never populated");
  assert.ok(/prefers-reduced-motion/.test(body), "ignores reduced motion");
  /* Leaving a room has to clear it, or re-joining never plays an entrance —
     and so does ARRIVING in a new one, which is what stops a fresh lobby from
     inheriting the last room's memory (its dealt code and its settings, both
     of which now hang off the same reset). */
  assert.strictEqual((GAME_JS.match(/resetLobbyEntrances\(\)/g) || []).length, 4,
    "expected the definition, a reset on each of the two room teardowns, and one on a fresh join");
  assert.ok(/if\(!rejoined\) resetLobbyEntrances\(\);/.test(GAME_JS),
    "a fresh join must reset the lobby's memory — and a REJOIN must not, or a reconnect re-announces the room to itself");
});

t("all four leaderboard surfaces render the worn cosmetics", () => {
  const body = GAME_JS.slice(GAME_JS.indexOf("function renderLeaderboardBoard"));
  const fn = body.slice(0, body.indexOf("socket.on(\"leaderboard_data\""));
  assert.strictEqual((fn.match(/prizeNameHtml\(/g) || []).length, 4,
    "podium, row, the out-of-top-50 card and the speller card must all dress the name");
  assert.ok((fn.match(/prizeTitleHtml\(/g) || []).length >= 4);
});

section("the trophy case: prizes are browsable, sets are legible");

t("the themed sets the server ships are actually rendered somewhere", () => {
  /* SETS is pure metadata — completing one grants nothing, it only means you
     look like you won a week. If nothing renders it, it is dead data. */
  assert.ok(/SHOP\.prizeSets = CATALOG\.SETS/.test(SERVER_JS), "sets are not shipped");
  assert.ok(/CATALOG&&CATALOG\.prizeSets/.test(GAME_JS), "sets are shipped but never read");
  assert.ok(GAME_JS.includes("function prizeSetGroups"), "no set grouping");
  assert.ok(/\$\{prizeCaseHtml\(\)\}/.test(GAME_JS), "the trophy case is built but never placed");
});

t("every set in the catalog can render, and every prize lands in a group", () => {
  const setIds = Object.keys(CATALOG.SETS);
  assert.ok(setIds.length, "no sets — this test would be vacuous");
  const grouped = new Set();
  for (const id of setIds) {
    const members = CATALOG.PRIZE_COSMETICS.filter(c => c.set === id);
    assert.ok(members.length, "set '" + id + "' has no members and would render an empty card");
    members.forEach(m => grouped.add(m.id));
  }
  // Anything not in a set has to be caught by the standalone group, or it is
  // simply absent from the case with nothing saying so.
  const loose = CATALOG.PRIZE_COSMETICS.filter(c => !grouped.has(c.id));
  assert.ok(GAME_JS.includes('id:"solo"'),
    loose.length + " prizes belong to no set and there is no standalone group");
});

t("every set accent survives the colour validator", () => {
  const src = GAME_JS.slice(GAME_JS.indexOf("function pzColor"));
  const fn = new Function("return " + src.slice(0, src.indexOf("\n}") + 2))();
  for (const [id, s] of Object.entries(CATALOG.SETS)) {
    assert.strictEqual(fn(s.accent, "REJECTED"), s.accent,
      "set " + id + "'s accent would fall back to grey");
  }
});

t("hidden prizes stay hidden until they are owned", () => {
  const hidden = CATALOG.PRIZE_COSMETICS.filter(c => c.hidden);
  assert.ok(hidden.length, "no hidden prizes — this test would be vacuous");
  const fn = GAME_JS.slice(GAME_JS.indexOf("function prizeVisible"));
  assert.ok(/!it\.hidden \|\| ownsPrize\(it\)/.test(fn.slice(0, fn.indexOf("\n"))),
    "prizeVisible must reveal a hidden prize only once it is owned");
  assert.ok(/allPrizes\(\)\.filter\(prizeVisible\)/.test(GAME_JS),
    "the case must filter through prizeVisible or it spoils the hidden ones");
});

t("set completion counts hidden members too", () => {
  /* Counting only visible members would let a set with a hidden piece read
     "complete" while the piece is still unwon. */
  const at = GAME_JS.indexOf("const setsDone=");
  assert.ok(at > -1, "no set-completion count");
  const body = GAME_JS.slice(at, at + 260);
  assert.ok(/allPrizes\(\)\.filter\(p=>p\.set===id\)/.test(body),
    "completion must be measured against full membership, not the visible subset");
  assert.ok(!/prizeVisible/.test(body), "completion must not filter by visibility");
});

t("nothing in the trophy case offers a way to buy a prize", () => {
  /* A Champion's crown you can buy is not a Champion's crown — the catalog
     says so, and the case is the one screen where that could slip. */
  const a = GAME_JS.indexOf("function prizeCaseHtml"), b = GAME_JS.indexOf("function renderCollectionTab");
  const body = GAME_JS.slice(a, b);
  for (const forbidden of ["shop_buy", "tryBuy(", "data-buy", "econOf("]) {
    assert.ok(!body.includes(forbidden), "the trophy case exposes " + forbidden);
  }
  assert.ok(body.includes("prizeSourceLabel("), "a locked prize must say how it is earned");
});

t("chest-pool prizes stay out of the shop entirely — no price, no chest pool, no tab", () => {
  /* The `chest` pool is the one prize source that is ROLLED rather than
     named, which makes it the only one that could plausibly drift into the
     shop economy. All three doors are checked: a price, membership of a
     chest's cosmetic pool, and the shop catalog itself. */
  const ECON = require("../lib/economy");
  const chestPrizes = CATALOG.PRIZE_COSMETICS.filter(c => c.pool === "chest");
  assert.ok(chestPrizes.length >= 26, "only " + chestPrizes.length + " chest prizes");
  const shopIds = new Set(ECON.ALL_COSMETICS.map(c => c.id));
  for (const c of chestPrizes) {
    assert.strictEqual(c.price, null, c.id + " is priced");
    assert.ok(!shopIds.has(c.id), c.id + " is in the shop catalog");
  }
  for (const chestId of Object.keys(ECON.CHESTS)) {
    const pool = new Set(ECON.chestPool(chestId).map(c => c.id));
    for (const c of chestPrizes)
      assert.ok(!pool.has(c.id), c.id + " is in " + chestId + "'s cosmetic pool — it would pay duplicate gold and count towards collection %");
  }
});

t("every prize is reachable: a pool that grants it, or an achievement that names it", () => {
  const ACH = require("../lib/achievements");
  const named = new Set();
  for (const a of ACH.ACHIEVEMENTS) for (const id of (a.reward.items || [])) named.add(id);
  for (const t of Object.values(CATALOG.DAILY_TIERS || {})) for (const id of (t.items || [])) named.add(id);
  const unreachable = CATALOG.PRIZE_COSMETICS
    // ladder/chest/season prizes are granted by placement, the chest slot, or a
    // dated event — only `feat` prizes depend on an achievement naming them.
    .filter(c => c.pool === "feat" && !named.has(c.id))
    .map(c => c.id);
  /* This used to be ["fu_void", "bo_eclipse"] — two feat prizes that existed,
     rendered, and could be equipped, but that nothing in the game could ever
     pay out. They are the prizes on the two mode-defining achievements the
     Word Rush and Gauntlet ladders top out at, so the list is empty now and
     must stay that way: a prize with no achievement is dead art. */
  assert.deepStrictEqual(unreachable, [],
    "the set of achievement prizes with no achievement changed: " + JSON.stringify(unreachable));
});

t("every prize pool has a plain-language source line", () => {
  const m = GAME_JS.match(/const PRIZE_SOURCE=\{([^}]*)\}/);
  assert.ok(m, "PRIZE_SOURCE not found");
  for (const pool of CATALOG.PRIZE_POOLS) {
    assert.ok(new RegExp("\\b" + pool + ":").test(m[1]),
      "pool '" + pool + "' would render the generic fallback instead of how to earn it");
  }
});

console.log("\n" + passed + " passed, " + failed + " failed");
process.exit(failed ? 1 : 0);
