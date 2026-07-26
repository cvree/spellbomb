"use strict";
/* =====================================================================
   SPELLBOMB — arena UI cleanup + copy regression tests
   Run: node test/ui.test.js

   Pins the V6.4 UI decisions against the REAL served files:
     - the separate "Current Holder" card is gone (bomb position, pass
       arrow, glowing .current card, and holder-weighted ticking carry it)
     - the STABLE/WARM/HOT fuse-status chip under the bomb is gone,
       including its wrapper space and CSS
     - the local player's card carries a small static YOU label instead
     - the compact server-synced room timer is wired in header, client,
       and server
     - the simplified site copy (and the removed redundant lines)
     - mobile volume plumbing: gain-node routing + touch "change" events
   ===================================================================== */
const assert = require("assert");
const fs = require("fs");
const path = require("path");

const read = f => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
const html = read("public/index.html");
const js = read("public/js/game.js");
const css = read("public/css/style.css");
const server = read("server.js");

let passed = 0, failed = 0;
function t(name, fn) {
  try { fn(); console.log("  ✅ " + name); passed++; }
  catch (e) { console.log("  ❌ " + name + "\n     " + e.message); failed++; }
}

console.log("\n— removed: the separate Current Holder card —");

t("index.html no longer ships the holder card", () => {
  for (const id of ["turnCard", "turnCardName", "turnCardMeta", "turnCardKicker"])
    assert.ok(!html.includes(id), id + " gone from the page");
  assert.ok(!html.includes("turn-card"), "no turn-card markup left");
});

t("game.js has no holder-card renderer or call sites left", () => {
  assert.ok(!js.includes("setTurnCard"), "setTurnCard fully removed");
  assert.ok(!js.includes("Current holder") && !js.includes("current holder"), "no holder-card strings");
});

t("holder-card CSS is gone too — no dead rules, no reserved space", () => {
  assert.ok(!css.includes(".turn-card"), "all .turn-card rules removed");
});

console.log("\n— removed: STABLE/WARM/HOT fuse-status text under the bomb —");

t("the fuse-meter element and its stage words are gone from page + JS", () => {
  assert.ok(!html.includes("fuseMeter") && !html.includes("fuse-meter"), "no meter in the page");
  assert.ok(!js.includes("setFuseGauge") && !js.includes("FUSE_STAGE_WORD"), "no gauge renderer");
  for (const word of ['"STABLE"', '"WARM"', '"CRITICAL"']) assert.ok(!js.includes(word), word + " no longer rendered");
});

t("fuse-meter CSS (the wrapper space) is fully removed, panic glow reflowed", () => {
  assert.ok(!css.includes(".fuse-meter"), "all .fuse-meter rules removed");
  assert.ok(css.includes(".bomb-wrap.panic + .arena-timebar"), "panic timebar glow re-anchored to the new sibling order");
});

t("major moment feedback survives the cleanup (BOOM, eliminated, streaks, rounds, win)", () => {
  assert.ok(js.includes('"BOOM!"'), "explosion label");
  assert.ok(js.includes("ELIMINATED"), "elimination label");
  assert.ok(js.includes("streak_bonus"), "streak feedback");
  assert.ok(js.includes("new_round"), "new-round feedback");
  assert.ok(js.includes("win_sting"), "victory feedback");
});

console.log("\n— added: static YOU label under the local player's card —");

t("buildPlayerCard adds .pc-you for ME only, and the style exists", () => {
  assert.ok(/p\.id===ME\s*\?\s*`<div class="pc-you"/.test(js), "YOU label rendered only for the local player");
  assert.ok(css.includes(".pc-you{position:absolute"), "label is absolutely positioned — zero layout shift");
  assert.ok(css.includes(".pcard{overflow:visible}"), "cards let the below-edge label show");
});

console.log("\n— added: compact server-synced ROUND timer (not room lifetime) —");

t("server: rooms carry roundStartedAt/roundEndedAt and broadcast an authoritative roundElapsedMs", () => {
  assert.ok(/roundStartedAt:\s*null/.test(server), "newRoom starts with no round clock running");
  assert.ok(/roundElapsedMs:/.test(server) && /roundRunning:\s*room\.running/.test(server), "pub() includes roundElapsedMs + roundRunning in every room_update");
  assert.ok(!/\bcreatedAt:\s*Date\.now\(\),\s*\/\/ room clock/.test(server), "the old room-lifetime clock field is gone");
});

t("server: start_game resets the round clock, gameOver freezes it", () => {
  assert.ok(/room\.roundStartedAt\s*=\s*Date\.now\(\);\s*room\.roundEndedAt\s*=\s*null/.test(server), "start_game stamps a fresh roundStartedAt and clears any freeze");
  assert.ok(/room\.roundEndedAt\s*=\s*Date\.now\(\)/.test(server), "gameOver freezes the clock at the moment the round ends");
});

t("client: header pill exists and is synced from room_update", () => {
  assert.ok(html.includes('id="roundTimerPill"') && html.includes('id="roundTimerVal"'), "pill in the header");
  assert.ok(js.includes("syncRoundTimer(state.roundElapsedMs, state.roundRunning)"), "resynced on every broadcast (covers reconnect)");
  assert.ok(js.includes("SBAudioCore.roundTimerElapsed") && js.includes("SBAudioCore.formatElapsed"), "renders through the tested core math");
});

t("client: timer clears only when the seat is truly gone, never on rounds/booms/rematch/game-over", () => {
  const clears = (js.match(/clearRoundTimer\(\)/g) || []).length;
  assert.ok(clears >= 3, "cleared on kick, daily-leave, rejoin-failed");
  assert.ok(!/game_over[\s\S]{0,400}clearRoundTimer/.test(js), "game over freezes (via the server's roundRunning:false), it does not clear the timer");
  assert.ok(js.includes('Date.now()'), "wall-clock based — keeps counting through tab suspension");
});

t("client: the timer stops ticking (freezes) once the round is no longer running", () => {
  assert.ok(/roundTimerBase\.running/.test(js), "render only advances the clock locally while the round is running");
});

console.log("\n— simplified copy —");

t("new subtitles are exactly the four requested", () => {
  assert.ok(html.includes("Spell the word. Pass the bomb.</p>"), "home tagline trimmed");
  assert.ok(html.includes("Sound and comfort.</p>"), "settings subtitle");
  assert.ok(html.includes("Everything in here is unlocked by playing.</p>"), "shop subtitle");
  assert.ok(html.includes("See who's on top.</p>"), "leaderboard subtitle");
});

t("the redundant lines are gone everywhere", () => {
  for (const gone of [
    "Don't explode",
    "Game rules live in the room lobby",
    "Cosmetics only — style points, never gameplay advantages",
    "Compete for the top spot",
    "Coins buy looks only",
    "Coins never buy gameplay power",
    "The words get harder as you go"
  ]) assert.ok(!html.includes(gone), `"${gone}" removed`);
});

t("useful one-of-a-kind copy stays (rules chips, coin sources, transfer warning)", () => {
  assert.ok(html.includes("Correct spelling throws the bomb"), "lobby rule chips intact");
  assert.ok(html.includes("Earn gold from correct words"), "how-to-earn note intact");
  assert.ok(/Chests come from placing 1st.3rd, beating bots, and the Daily Challenge/.test(html),
    "the shop states where chests actually come from, on the page itself");
  assert.ok(html.includes("share carefully"), "transfer-code warning intact");
});

console.log("\n— mobile volume plumbing —");

t("music elements route through Web Audio gain (the knob iOS actually honors)", () => {
  assert.ok(js.includes("createMediaElementSource"), "media-element source wiring exists");
  assert.ok(/wireMedia/.test(js), "wireMedia in the audio engine");
  assert.ok(js.includes("_sbWireFailed"), "a failed wire never retries into a throw loop");
  assert.ok(js.includes("SBAudioCore.applyMusicLevel"), "level set through the tested core helper");
});

t("every volume slider listens for touch 'change' as well as 'input'", () => {
  const changeWires = (js.match(/addEventListener\("change"/g) || []).length;
  assert.ok(changeWires >= 4, "master (top-right), settings master, music, voice all handle change — found " + changeWires);
});

t("duplicate prevention: one wire per element, guarded by the element itself", () => {
  assert.ok(js.includes("el._sbGain && !el._sbWireFailed") || /if\(!el\._sbGain/.test(js), "wire-once guard present");
});

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
