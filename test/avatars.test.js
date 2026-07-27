"use strict";
/* =====================================================================
   SPELLBOMB — avatar system: sprite integrity, catalog, migration
   Run: node test/avatars.test.js

   Three things are being defended here, in order of how badly they hurt
   when they break:

     1. SPRITE INTEGRITY. The catalog names a <symbol> for every avatar. If
        a symbol is renamed, deleted or typo'd, the catalog still looks
        perfectly valid and the game ships avatars that render as a blank
        box — there is nothing at runtime that would complain. This file is
        that complaint: it parses the real sprite and cross-checks it
        against the real catalog, so the build fails instead of production.

     2. MIGRATION SAFETY. Avatars used to be persisted as raw emoji. Every
        emoji that could be sitting in a saved profile right now has to land
        on a real avatar, deterministically, forever — and the free ones
        have to land on something the player can actually still equip.

     3. INPUT VALIDATION. avatarId is the one cosmetic field a client sends
        as free text. Nothing that isn't an approved catalog id may ever
        survive resolveAvatarId() — not a sprite symbol name, not a path,
        not markup.

   Server-side OWNERSHIP (can a client equip what it doesn't own?) is proved
   against the live socket handlers in test/server.integration.js, which is
   where the real profile/equip plumbing is exercised.
   ===================================================================== */
const assert = require("assert");
const fs = require("fs");
const path = require("path");

const AV = require("../public/js/avatars.js");
const E = require("../lib/economy.js");

let passed = 0, failed = 0;
function t(name, fn) {
  try { fn(); console.log("  ✅ " + name); passed++; }
  catch (e) { console.log("  ❌ " + name + "\n     " + e.message); failed++; }
}

const SPRITE_PATH = path.join(__dirname, "..", "public", "assets", "avatars", "spellbomb-avatars.svg");
const spriteSrc = fs.readFileSync(SPRITE_PATH, "utf8");
/* Deliberately a regex and not an XML parser: this has to work with zero
   dependencies, and "what ids does this file define" is exactly the level of
   understanding the check needs. A malformed sprite is caught by the
   well-formedness test below. */
const spriteSymbolIds = [...spriteSrc.matchAll(/<symbol\b[^>]*\bid="([^"]+)"/g)].map(m => m[1]);
const spriteSymbolSet = new Set(spriteSymbolIds);
const catalogAvatars = E.AVATARS_CATALOG;

console.log("\n— sprite integrity —");

t("the sprite is well-formed XML with a single <svg> root", () => {
  assert.ok(/^\s*<svg[\s>]/.test(spriteSrc.replace(/<!--[\s\S]*?-->/g, "").trim()) ||
    spriteSrc.trimStart().startsWith("<svg"), "starts with an <svg> root");
  // Cheap well-formedness proxy: tag names must balance.
  const opens = (spriteSrc.match(/<symbol\b/g) || []).length;
  const closes = (spriteSrc.match(/<\/symbol>/g) || []).length;
  assert.strictEqual(opens, closes, "every <symbol> is closed");
  assert.strictEqual((spriteSrc.match(/<svg\b/g) || []).length, 1, "exactly one <svg> root");
});

t("EVERY catalog avatar points at a symbol that actually exists in the sprite", () => {
  const missing = catalogAvatars.filter(a => !spriteSymbolSet.has(a.symbol));
  assert.strictEqual(missing.length, 0,
    "catalog references symbols that are not in the sprite: " +
    missing.map(a => `${a.id} → #${a.symbol}`).join(", "));
});

t("no duplicate symbol ids in the sprite", () => {
  const dupes = spriteSymbolIds.filter((id, i) => spriteSymbolIds.indexOf(id) !== i);
  assert.strictEqual(dupes.length, 0, "duplicate <symbol> ids: " + [...new Set(dupes)].join(", "));
});

t("no duplicate avatar ids, symbols or display names in the catalog", () => {
  const ids = catalogAvatars.map(a => a.id);
  const syms = catalogAvatars.map(a => a.symbol);
  const names = catalogAvatars.map(a => a.name);
  assert.strictEqual(new Set(ids).size, ids.length, "duplicate avatar ids");
  assert.strictEqual(new Set(syms).size, syms.length, "two avatars share one symbol");
  assert.strictEqual(new Set(names).size, names.length, "duplicate display names");
});

t("the fallback and ghost symbols exist — the safe paths have art too", () => {
  assert.ok(spriteSymbolSet.has(AV.FALLBACK_SYMBOL), "fallback symbol " + AV.FALLBACK_SYMBOL + " is in the sprite");
  assert.ok(spriteSymbolSet.has(AV.GHOST_SYMBOL), "ghost symbol " + AV.GHOST_SYMBOL + " is in the sprite");
});

t("no orphan symbols — every symbol is either a catalog avatar or a system one", () => {
  const claimed = new Set([...catalogAvatars.map(a => a.symbol), AV.FALLBACK_SYMBOL, AV.GHOST_SYMBOL]);
  const orphans = spriteSymbolIds.filter(id => !claimed.has(id));
  assert.strictEqual(orphans.length, 0, "sprite carries dead weight: " + orphans.join(", "));
});

t("every symbol declares a viewBox, so it scales in any container", () => {
  for (const block of spriteSrc.match(/<symbol\b[^>]*>/g) || []) {
    assert.ok(/viewBox="/.test(block), "symbol without a viewBox: " + block.slice(0, 60));
  }
});

t("the sprite contains no <script>, no <image> and no external references", () => {
  assert.ok(!/<script/i.test(spriteSrc), "sprite must never carry script");
  assert.ok(!/<image/i.test(spriteSrc), "sprite must be pure vector — no embedded rasters");
  assert.ok(!/https?:\/\/(?!www\.w3\.org)/i.test(spriteSrc), "sprite must not reference any external host");
});

t("the sprite stays small enough to be a single cheap request", () => {
  const bytes = fs.statSync(SPRITE_PATH).size;
  assert.ok(bytes < 120 * 1024, `sprite is ${(bytes / 1024).toFixed(1)}KB — over the 120KB budget`);
});

console.log("\n— catalog shape —");

t("the registry and the economy catalog describe the same set of avatars", () => {
  const regIds = AV.REGISTRY.map(a => a.id).sort();
  const catIds = catalogAvatars.map(a => a.id).sort();
  assert.deepStrictEqual(catIds, regIds, "registry and catalog disagree about which avatars exist");
});

t("every avatar has a display name, a flavor line and an accessible label", () => {
  for (const a of catalogAvatars) {
    assert.ok(a.name && a.name.length > 1, a.id + " needs a display name");
    assert.ok(a.flavor && a.flavor.length > 8, a.id + " needs flavor text");
    assert.ok(AV.labelFor(a.id).endsWith("avatar"), a.id + " label reads as an avatar");
    assert.ok(AV.labelFor(a.id, "locked").endsWith(", locked"), a.id + " label carries state");
  }
});

t("starters are free, unbuyable, and in no chest pool", () => {
  const starters = catalogAvatars.filter(a => a.pool === "starter");
  assert.deepStrictEqual(starters.map(a => a.id), AV.STARTER_IDS, "STARTER_IDS matches the starter pool");
  assert.strictEqual(starters.length, 6, "six free starters");
  for (const s of starters) {
    assert.strictEqual(s.price, null, s.id + " must have no price");
    assert.strictEqual(E.chestsContaining(s.id).length, 0, s.id + " must not drop from any chest");
    assert.ok(AV.isStarter(s.id), s.id + " reads as a starter");
  }
  assert.ok(AV.STARTER_IDS.includes(AV.DEFAULT_AVATAR_ID), "the default avatar is a starter");
});

t("starters are excluded from collection completion, so nobody gets free percentage", () => {
  const stats = E.collectionStats([]);
  const trackedStarters = AV.STARTER_IDS.filter(id => {
    const s = E.collectionStats([id]);
    return s.owned > 0;
  });
  assert.strictEqual(trackedStarters.length, 0, "a starter is counting toward completion: " + trackedStarters);
  assert.strictEqual(stats.owned, 0, "an empty inventory is 0% complete");
});

t("the rarity spread across the paid roster is still a real ladder", () => {
  const paid = catalogAvatars.filter(a => a.pool !== "starter");
  const byRarity = paid.reduce((m, a) => (m[a.rarity] = (m[a.rarity] || 0) + 1, m), {});
  for (const r of E.RARITIES) assert.ok(byRarity[r] > 0, "no avatars at rarity " + r);
  assert.ok(byRarity.common >= byRarity.legendary, "commons must not be rarer than legendaries");
});

console.log("\n— legacy emoji migration —");

/* The complete set of avatar values that could be sitting in a saved profile
   written before the SVG roster: the 12 free emoji the home picker hardcoded,
   plus the 23 catalog emoji. Nothing else was ever equippable. */
const LEGACY_FREE = ["🧙", "🦊", "🐸", "🐼", "🐱", "🐶", "👾", "🤖", "👻", "🐲", "🦄", "🧠"];
const LEGACY_OWNED = {
  "🐢": "av_turtle", "🐝": "av_bee", "🦖": "av_dino", "🐙": "av_octo", "🦉": "av_owl",
  "🍕": "av_pizza", "🌵": "av_cactus", "🎃": "av_pumpkin", "🥷": "av_ninja", "🧛": "av_vamp",
  "🦈": "av_shark", "👑": "av_crown", "👽": "av_alien", "🦞": "av_lobster", "🍄": "av_shroom",
  "🦅": "av_eagle", "🧊": "av_yeti", "🔮": "av_orb", "💎": "av_gem", "🦩": "av_flamingo",
  "🌞": "av_sun", "🗿": "av_moai", "🏆": "av_trophy"
};

t("every historical emoji maps to a real, existing avatar", () => {
  for (const emoji of [...LEGACY_FREE, ...Object.keys(LEGACY_OWNED)]) {
    const id = AV.resolveAvatarId(emoji);
    assert.ok(AV.isAvatarId(id), `${emoji} resolved to "${id}", which is not a catalog avatar`);
    assert.ok(spriteSymbolSet.has(AV.symbolFor(id)), `${emoji} → ${id} has no art`);
  }
});

t("the 12 free emoji all migrate to STARTERS — nobody is migrated into a locked avatar", () => {
  for (const emoji of LEGACY_FREE) {
    const id = AV.resolveAvatarId(emoji);
    assert.ok(AV.isStarter(id), `${emoji} migrated to ${id}, which is not free — that player would lose their avatar`);
  }
});

t("each owned catalog emoji migrates to the very id that profile already owns", () => {
  for (const [emoji, id] of Object.entries(LEGACY_OWNED)) {
    assert.strictEqual(AV.resolveAvatarId(emoji), id, `${emoji} must migrate to ${id}, not something else`);
  }
});

t("migration is idempotent — running it forever changes nothing after the first time", () => {
  for (const emoji of [...LEGACY_FREE, ...Object.keys(LEGACY_OWNED)]) {
    const once = AV.resolveAvatarId(emoji);
    const twice = AV.resolveAvatarId(once);
    const thrice = AV.resolveAvatarId(twice);
    assert.strictEqual(twice, once, emoji + " changed on the second pass");
    assert.strictEqual(thrice, once, emoji + " changed on the third pass");
  }
  for (const a of catalogAvatars) assert.strictEqual(AV.resolveAvatarId(a.id), a.id, a.id + " must survive migration untouched");
});

t("the legacy map covers every emoji that was ever equippable, and nothing dangling", () => {
  const expected = new Set([...LEGACY_FREE, ...Object.keys(LEGACY_OWNED)]);
  const actual = new Set(Object.keys(AV.LEGACY_AVATAR_MAP));
  for (const e of expected) assert.ok(actual.has(e), "legacy map is missing " + e);
  for (const e of actual) assert.ok(expected.has(e), "legacy map has an entry nothing could have stored: " + e);
  for (const target of Object.values(AV.LEGACY_AVATAR_MAP)) {
    assert.ok(AV.isAvatarId(target), "legacy map points at a non-existent avatar: " + target);
  }
});

console.log("\n— input validation (what a hostile client can send) —");

t("junk, empty and wrong-typed values all fall back to the default starter", () => {
  const junk = [null, undefined, "", "   ", 0, 42, true, {}, [], { id: "av_gem" }, () => {}, NaN];
  for (const v of junk) {
    assert.strictEqual(AV.resolveAvatarId(v), AV.DEFAULT_AVATAR_ID, "junk value " + String(v) + " must fall back");
  }
});

t("a SPRITE SYMBOL name is not an avatar id — the two namespaces stay separate", () => {
  // "avatar-bomb-bob" is a symbol, "av_bomb_bob" is the id. Accepting the
  // former would mean the client could name sprite internals directly.
  for (const a of catalogAvatars) {
    assert.strictEqual(AV.isAvatarId(a.symbol), false, a.symbol + " must not be accepted as an avatar id");
    assert.strictEqual(AV.resolveAvatarId(a.symbol), AV.DEFAULT_AVATAR_ID, a.symbol + " must fall back");
  }
  assert.strictEqual(AV.resolveAvatarId(AV.FALLBACK_SYMBOL), AV.DEFAULT_AVATAR_ID);
  assert.strictEqual(AV.resolveAvatarId(AV.GHOST_SYMBOL), AV.DEFAULT_AVATAR_ID);
});

t("paths, urls and markup are never accepted or echoed back", () => {
  const hostile = [
    "../../etc/passwd",
    "/assets/avatars/spellbomb-avatars.svg#avatar-bomb-bob",
    "http://evil.example/x.svg#a",
    '<svg onload="alert(1)">',
    '"><script>alert(1)</script>',
    "#avatar-bomb-bob",
    "av_bomb_bob; DROP TABLE profiles",
    "av_does_not_exist"
  ];
  for (const v of hostile) {
    const out = AV.resolveAvatarId(v);
    assert.strictEqual(out, AV.DEFAULT_AVATAR_ID, `"${v}" must fall back, got "${out}"`);
    assert.ok(AV.isAvatarId(out), "the fallback is itself always a real id");
  }
});

t("symbolFor() never returns caller input — an unknown id gets the fallback symbol", () => {
  assert.strictEqual(AV.symbolFor("av_nope"), AV.FALLBACK_SYMBOL);
  assert.strictEqual(AV.symbolFor('<script>'), AV.FALLBACK_SYMBOL);
  assert.strictEqual(AV.symbolFor(undefined), AV.FALLBACK_SYMBOL);
  for (const a of catalogAvatars) assert.strictEqual(AV.symbolFor(a.id), a.symbol);
});

console.log("\n— no emoji avatars remain in the shipped UI —");

const GAME_JS = fs.readFileSync(path.join(__dirname, "..", "public", "js", "game.js"), "utf8");
const SERVER_JS = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");

t("no catalog avatar carries an emoji field — there is nothing left to render as text", () => {
  for (const a of catalogAvatars) {
    assert.strictEqual(a.emoji, undefined, a.id + " still has an emoji field; something could still print it");
    assert.ok(typeof a.symbol === "string" && a.symbol.startsWith("avatar-"), a.id + " must carry a sprite symbol instead");
  }
});

t("the hardcoded free-emoji arrays are gone from both the client and the server", () => {
  // These two literals used to have to be kept in sync by hand, in two files.
  assert.ok(!/const AVATARS\s*=\s*\[/.test(GAME_JS), "game.js still declares a hardcoded AVATARS array");
  assert.ok(!/const AVATARS\s*=\s*\[/.test(SERVER_JS), "server.js still declares a hardcoded AVATARS array");
});

t("no avatar value is ever printed as text or escaped into markup", () => {
  // An avatar reaching escapeHtml()/textContent is the exact shape of the old
  // emoji rendering, and it is what would silently print "av_bomb_bob" on a
  // player card if a render site were ever missed.
  const offenders = [];
  GAME_JS.split("\n").forEach((line, i) => {
    if (/escapeHtml\(\s*[\w.$]*\bavatar\b/.test(line)) offenders.push(`${i + 1}: escapeHtml(...avatar) — ${line.trim().slice(0, 80)}`);
    if (/\.textContent\s*=\s*[^;]*\.avatar\b/.test(line)) offenders.push(`${i + 1}: textContent = ...avatar — ${line.trim().slice(0, 80)}`);
  });
  assert.strictEqual(offenders.length, 0, "avatar rendered as raw text:\n     " + offenders.join("\n     "));
});

t("the server equips avatars by id, never by glyph", () => {
  assert.ok(!/equipped\.avatar\s*=\s*\w+\.emoji/.test(SERVER_JS), "server.js still assigns an emoji to equipped.avatar");
  assert.ok(/equipped\.avatar\s*=\s*item\.id/.test(SERVER_JS), "shop_buy should equip the purchased item's id");
});

t("every avatar surface goes through the one shared renderer", () => {
  // Nine render sites across the app (picker, lobby, player card, shop card,
  // shop rail, item detail, reward/set icon, profile, leaderboard rows +
  // podium). If this drops, a surface has gone back to hand-rolling markup.
  const calls = (GAME_JS.match(/AV\.(avatarMarkup|updateAvatarEl|createAvatarEl)\(/g) || []).length;
  assert.ok(calls >= 12, `only ${calls} calls to the shared avatar renderer — a surface is building its own markup`);
});

console.log("\n— the picker's custom scrollbar —");

const CSS = fs.readFileSync(path.join(__dirname, "..", "public", "css", "style.css"), "utf8");
const INDEX_HTML = fs.readFileSync(path.join(__dirname, "..", "public", "index.html"), "utf8");
/* Slice out just the .sb-scroll block so these assertions can't be satisfied
   by some unrelated rule elsewhere in a 2,600-line stylesheet — and strip
   comments first, since the block's own documentation necessarily NAMES the
   properties being pinned ("scrollbar-width:none", "scrollbar-color") and
   would otherwise match every check below. */
const CSS_CODE = CSS.replace(/\/\*[\s\S]*?\*\//g, "");
// Start at whichever comes first — the @supports gate sits ABOVE the first
// bare `.sb-scroll{`, so anchoring on the latter would slice the gate off.
const sbStart = Math.min(...[".sb-scroll", "@supports not selector(::-webkit-scrollbar)"]
  .map(a => CSS_CODE.indexOf(a)).filter(i => i !== -1));
const sbScrollCss = CSS_CODE.slice(sbStart, CSS_CODE.indexOf(".avatar-choice{"));

t("the picker opts into the house scrollbar", () => {
  assert.ok(/id="avatarPicker"[^>]*class=|class="[^"]*\bsb-scroll\b[^"]*"[^>]*id="avatarPicker"/.test(INDEX_HTML) ||
    /<div class="avatar-picker sb-scroll"/.test(INDEX_HTML), "#avatarPicker carries .sb-scroll");
  assert.ok(/\.sb-scroll::-webkit-scrollbar\b/.test(sbScrollCss), ".sb-scroll styles the webkit scrollbar");
});

t("REGRESSION: scrollbar-width/-color stay scoped to engines without ::-webkit-scrollbar", () => {
  // The trap: Chromium 121+ supports the standard scrollbar-width/-color, and
  // the moment either is set it ignores EVERY ::-webkit-scrollbar rule. An
  // unscoped Firefox fallback therefore silently deletes the gradient, the
  // dark border and the glow in Chrome, leaving a flat default-ish bar that
  // looks like nothing was ever done. They must live inside the @supports gate.
  const gate = sbScrollCss.indexOf("@supports not selector(::-webkit-scrollbar)");
  assert.ok(gate !== -1, "the Firefox-only @supports gate is present");
  // Brace-count to the end of the @supports block rather than matching a
  // literal "}\n}" — the inner rule is indented, so the naive form misses.
  let depth = 0, gateEnd = -1;
  for (let i = sbScrollCss.indexOf("{", gate); i < sbScrollCss.length; i++) {
    if (sbScrollCss[i] === "{") depth++;
    else if (sbScrollCss[i] === "}") { depth--; if (depth === 0) { gateEnd = i + 1; break; } }
  }
  assert.ok(gateEnd > gate, "the gate block is closed");
  const outside = sbScrollCss.slice(0, gate) + sbScrollCss.slice(gateEnd);
  assert.ok(!/scrollbar-width\s*:/.test(outside), "scrollbar-width must only appear inside the @supports gate");
  assert.ok(!/scrollbar-color\s*:/.test(outside), "scrollbar-color must only appear inside the @supports gate");
  // …and it must actually still be there for Firefox.
  const inside = sbScrollCss.slice(gate, gateEnd);
  assert.ok(/scrollbar-width\s*:\s*thin/.test(inside), "Firefox still gets a thin scrollbar");
  assert.ok(/scrollbar-color\s*:/.test(inside), "Firefox still gets a themed scrollbar");
});

t("the thumb is a themed, readable, compact arcade control — not an OS default", () => {
  assert.ok(/\.sb-scroll::-webkit-scrollbar\{[^}]*width:\s*8px/.test(sbScrollCss), "compact 8px so it doesn't steal grid space");
  const thumb = sbScrollCss.slice(sbScrollCss.indexOf("::-webkit-scrollbar-thumb{"));
  assert.ok(/border-radius:\s*999px/.test(thumb), "fully rounded");
  assert.ok(/linear-gradient/.test(thumb), "gradient thumb, not a flat browser grey");
  assert.ok(/border:[^;]*rgba\(8,4,16/.test(thumb), "dark inset border keeps it readable");
  assert.ok(/box-shadow:[^;]*rgba\(124,92,255/.test(thumb), "subtle neon glow");
  // No white/near-white anywhere — that's the exact look being replaced.
  assert.ok(!/#fff\b|#ffffff|white/i.test(sbScrollCss), "nothing in the scrollbar is white");
  assert.ok(/::-webkit-scrollbar-thumb:hover\{/.test(sbScrollCss), "has a hover state");
  assert.ok(/::-webkit-scrollbar-thumb:active\{/.test(sbScrollCss), "has an active/dragging state");
  assert.ok(/::-webkit-scrollbar-corner\{background:transparent\}/.test(sbScrollCss), "transparent corner");
});

console.log("\n— compact picker: names removed, art centered, identity still reachable —");

/* Runs the REAL renderAvatarPicker() (and everything it calls) extracted out
   of game.js and executed inside jsdom, rather than re-implementing the
   markup here — a hand-rolled reimplementation could drift from the shipped
   code and pass while the real picker is broken. Same technique
   test/turn-flow.test.js uses for renderPlayers/patchPlayerCard. */
const { JSDOM } = require("jsdom");

function extractFn(src, name) {
  const marker = "function " + name + "(";
  const start = src.indexOf(marker);
  if (start === -1) throw new Error(`extractFn: "${name}" not found in game.js — did it get renamed?`);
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

function renderRealPicker({ owned = [], selected = "av_bomb_bob" } = {}) {
  const dom = new JSDOM(
    `<!doctype html><html><body><div class="avatar-picker" id="avatarPicker"></div></body></html>`,
    { runScripts: "dangerously", pretendToBeVisual: true }
  );
  const w = dom.window;
  const avatarsSrc = fs.readFileSync(path.join(__dirname, "..", "public", "js", "avatars.js"), "utf8");
  w.eval(`
    ${avatarsSrc}
    const AV = window.SBAvatars;
    const $ = id => document.getElementById(id);
    let CATALOG = { avatars: ${JSON.stringify(E.AVATARS_CATALOG)} };
    let PROFILE = { owned: { avatars: ${JSON.stringify(owned)} } };
    let selectedAvatar = ${JSON.stringify(selected)};
    let ECONOMY = null; // rarityLabel() degrades to the raw rarity word without it — fine for this test
    function escapeHtml(s){ return String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }
    function rarityLabel(r){ return (ECONOMY && ECONOMY.rarityMeta && ECONOMY.rarityMeta[r] && ECONOMY.rarityMeta[r].label) || r; }
    function ownsAvatarId(id){ if(AV.isStarter(id)) return true; return !!(PROFILE && PROFILE.owned && (PROFILE.owned.avatars||[]).includes(id)); }
    ${extractFn(GAME_JS, "avatarPickerEntries")}
    ${extractFn(GAME_JS, "avatarChoiceLabel")}
    ${extractFn(GAME_JS, "renderAvatarPicker")}
    renderAvatarPicker();
  `);
  return dom;
}

t("no avatar display name is printed as visible text in the picker", () => {
  const dom = renderRealPicker({ owned: ["av_turtle"] });
  const buttons = [...dom.window.document.querySelectorAll("#avatarPicker .avatar-choice")];
  assert.ok(buttons.length > 20, "the full roster rendered (" + buttons.length + " buttons)");
  assert.strictEqual(dom.window.document.querySelectorAll(".avatar-choice-name").length, 0,
    "no .avatar-choice-name element exists at all — it was removed, not just hidden");
  for (const btn of buttons) {
    // The button's OWN direct text (not its title/aria-label attributes) must
    // carry no letters — everything left in the DOM is the SVG use-ref plus
    // two aria-hidden indicator spans (rarity dot, lock glyph).
    const ownText = [...btn.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join("");
    assert.strictEqual(ownText.trim(), "", "a text node leaked into a picker button: " + JSON.stringify(ownText));
    // Every visible descendant node is either the avatar's own <svg> or one
    // of the two aria-hidden indicators — nothing else, so no stray label
    // markup could be hiding behind display:none instead of being removed.
    for (const el of btn.querySelectorAll("*")) {
      const ok = el.classList.contains("avatar-choice-art") || el.tagName === "svg" || el.tagName === "use" ||
        el.classList.contains("rar-dot") || el.classList.contains("avatar-choice-lock");
      assert.ok(ok, "unexpected element in a picker button: " + el.outerHTML.slice(0, 80));
    }
  }
});

t("the name survives as an aria-label AND a hover title, for every button", () => {
  const dom = renderRealPicker({ owned: ["av_turtle"] });
  const buttons = [...dom.window.document.querySelectorAll("#avatarPicker .avatar-choice")];
  for (const btn of buttons) {
    const id = btn.dataset.avatar;
    const name = AV.nameFor(id);
    assert.ok(btn.getAttribute("aria-label").startsWith(name), id + "'s aria-label must lead with its name");
    assert.strictEqual(btn.getAttribute("title"), name, id + "'s title must be exactly its name");
  }
});

t("locked/selected/rarity state is unaffected by the name removal", () => {
  const dom = renderRealPicker({ owned: ["av_turtle"], selected: "av_turtle" });
  const doc = dom.window.document;
  const selectedBtn = doc.querySelector('.avatar-choice[data-avatar="av_turtle"]');
  assert.ok(selectedBtn.classList.contains("on"), "the selected avatar still gets .on");
  assert.strictEqual(selectedBtn.getAttribute("aria-checked"), "true");
  const lockedBtn = doc.querySelector('.avatar-choice[data-avatar="av_gem"]'); // legendary, chest-only, not in `owned`
  assert.ok(lockedBtn.classList.contains("locked"), "an unowned avatar still gets .locked");
  assert.ok(lockedBtn.querySelector(".avatar-choice-lock"), "the padlock glyph is still rendered");
  assert.ok(doc.querySelector('.avatar-choice[data-avatar="av_turtle"] .rar-dot.rar-common'),
    "the rarity dot is still rendered with the right rarity class");
});

console.log("\n— compact picker: avatar names remain visible elsewhere in the app —");

t("REGRESSION: the shop grid, collection tab and chest reveals still print avatar names as text", () => {
  // This task's whole premise is "remove names from ONE compact picker, not
  // from the rest of the app" — these are the exact call sites that must
  // keep interpolating a display name into visible markup. Collection reuses
  // the shop's own card renderer (itemCardHtml → si-name), so one pin covers
  // both surfaces.
  assert.ok(/<div class="si-name">\$\{escapeHtml\(it\.name\)\}<\/div>/.test(GAME_JS),
    "shop/collection card must still print the item's name");
  assert.ok(/<div class="rw-name">\$\{escapeHtml\(r\.name\)\}<\/div>/.test(GAME_JS),
    "chest reward reveal cards must still print the reward's name");
  assert.ok(/<h2 id="idName">\$\{escapeHtml\(it\.name\)\}<\/h2>/.test(GAME_JS),
    "the item-detail (locked-item info) panel must still print the item's name");
});

console.log("\n— mouse-wheel scrolling reaches the picker —");

const FX_JS = fs.readFileSync(path.join(__dirname, "..", "public", "js", "fx.js"), "utf8");
/* Isolate ONLY the .avatar-picker{...} rule body by brace-counting — several
   other panels in this file (.id-card, .cs-inner, .vs-card, the mobile
   keyboard-open guard) legitimately use overscroll-behavior:contain for
   themselves (real modals, where trapping IS correct), so an unanchored
   search across a loosely-bounded slice would false-pass by matching one of
   those instead of actually checking the picker. */
function cssRuleBody(code, selector) {
  const start = code.indexOf(selector);
  if (start === -1) throw new Error(`cssRuleBody: "${selector}" not found`);
  const braceStart = code.indexOf("{", start);
  let depth = 0, i = braceStart;
  for (; i < code.length; i++) {
    if (code[i] === "{") depth++;
    else if (code[i] === "}") { depth--; if (depth === 0) { i++; break; } }
  }
  return code.slice(start, i);
}
const AVATAR_PICKER_CSS = cssRuleBody(CSS_CODE, ".avatar-picker{");

t("DIAGNOSIS CONFIRMED: Lenis smooth-scroll intercepts wheel input document-wide", () => {
  // The picker's own overflow-y:auto was always correct — nothing was wrong
  // with which element owns the scroll. The actual cause: fx.js boots a
  // document-level Lenis instance (smoothWheel:true) that intercepts every
  // wheel event and calls preventDefault() UNLESS the event's path contains
  // an element bearing data-lenis-prevent (Lenis's own opt-out, already used
  // by .shop-rail/.hscroll-track/#itemDetailCard/#vaultCard/.cs-inner/#feed
  // elsewhere in this app). Without it on the picker too, every wheel tick
  // over the avatar grid was captured and redirected into smooth-scrolling
  // the PAGE, and the picker's native scroll never saw the event at all.
  assert.ok(/new Lenis\(\{[^}]*smoothWheel:\s*true/.test(FX_JS), "confirms Lenis smooth-wheel is active app-wide");
  assert.ok(!/eventsTarget\s*:/.test(FX_JS) && !/wrapper\s*:/.test(FX_JS),
    "confirms Lenis is NOT scoped to a sub-element — it listens on the whole document, so #avatarPicker needs its own explicit opt-out");
});

t("the picker opts out of Lenis, restoring native nested scrolling", () => {
  const picker = INDEX_HTML.slice(INDEX_HTML.indexOf('id="avatarPicker"') - 200, INDEX_HTML.indexOf('id="avatarPicker"') + 200);
  assert.ok(/data-lenis-prevent/.test(picker), "#avatarPicker must carry data-lenis-prevent");
});

t("REGRESSION: overscroll-behavior must not be `contain` — that traps the page, not just the picker", () => {
  // Verified empirically (not just from spec text) with a throwaway Playwright
  // repro: with overscroll-behavior:contain, once a nested overflow:auto box
  // is scrolled to its own end, window.scrollY stays pinned at 0 FOREVER for
  // as long as the pointer stays over that box — no amount of further wheel
  // input reaches the page. That is exactly the "trapped inside the picker"
  // failure this task calls out. `auto` (the default) lets the same gesture
  // keep moving the page the instant the picker has no more room to give,
  // which is what "normal page scrolling may continue naturally" requires.
  assert.ok(/overscroll-behavior:\s*auto/.test(AVATAR_PICKER_CSS), ".avatar-picker must declare overscroll-behavior:auto");
  assert.ok(!/overscroll-behavior:\s*contain/.test(AVATAR_PICKER_CSS), ".avatar-picker must not use overscroll-behavior:contain");
});

t("the picker reserves its scrollbar's lane so the bar never sits on top of a card", () => {
  assert.ok(/\.avatar-picker\{[^}]*scrollbar-gutter:\s*stable/.test(AVATAR_PICKER_CSS),
    "scrollbar-gutter:stable reserves the thumb's space instead of overlapping content");
});

t("the picker itself still owns overflow-y:auto — no nested wrapper mismatch", () => {
  // Guards against the OTHER classic cause of \"wheel doesn't scroll it\" bugs:
  // a visible bordered/padded panel that is a DIFFERENT element from the one
  // actually carrying overflow-y:auto. Here they are deliberately the same
  // element, so there is no gap between what the user sees as \"the picker\"
  // and what the browser treats as \"the scroll container\".
  assert.ok(/\.avatar-picker\{[^}]*overflow-y:\s*auto/.test(AVATAR_PICKER_CSS), "#avatarPicker owns its own overflow-y:auto");
});

t("no manual wheel handler was added — this stayed a pure CSS/HTML fix", () => {
  // The task explicitly prefers fixing structure/CSS over JS, and only wants
  // a wheel listener if native scrolling genuinely cannot solve it. It could:
  // data-lenis-prevent + overscroll-behavior:auto is sufficient on its own,
  // so no addEventListener("wheel", …) should exist for the picker at all —
  // which also means there's no custom deltaY math, no passive-listener
  // console warning, and nothing that could trap keyboard/click input.
  assert.ok(!/avatarPicker["'`)]\s*[.?]?\s*addEventListener\(\s*["'`]wheel/.test(GAME_JS),
    "no wheel listener was attached to #avatarPicker — the CSS/HTML fix is sufficient");
});

console.log("\n— bots —");

t("every bot difficulty carries a valid, renderable catalog avatar id", () => {
  const { BOT_LEVELS } = require("../lib/rules.js");
  for (const [level, cfg] of Object.entries(BOT_LEVELS)) {
    assert.ok(AV.isAvatarId(cfg.avatar), `${level} bot avatar "${cfg.avatar}" is not a catalog id`);
    assert.ok(spriteSymbolSet.has(AV.symbolFor(cfg.avatar)), `${level} bot avatar has no art`);
    assert.strictEqual(AV.resolveAvatarId(cfg.avatar), cfg.avatar, `${level} bot avatar must be migration-stable`);
  }
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
