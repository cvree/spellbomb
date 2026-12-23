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

t("useful one-of-a-kind copy stays (coin sources, transfer warning)", () => {
  assert.ok(html.includes("Earn gold from correct words"), "how-to-earn note intact");
  assert.ok(/Chests come from placing 1st.3rd, beating bots, and the Daily Challenge/.test(html),
    "the shop states where chests actually come from, on the page itself");
  assert.ok(html.includes("share carefully"), "transfer-code warning intact");
});

t("the lobby ships no how-to-play guide and no inline host-settings column", () => {
  for (const gone of [
    "Correct spelling throws the bomb",
    "Listen, type the word, hit GO",
    "Everyone gets the same 7 letters",
    "lobby-rules",
    "rule-chip",
    "lobby-grid"
  ]) assert.ok(!html.includes(gone), `"${gone}" removed from the lobby`);
  // the controls themselves survive — they moved into their own sheet
  assert.ok(html.includes('id="settingsSheet"'), "the match settings sheet exists");
  assert.ok(html.includes('id="settingsPanel"'), "the settings panel still ships");
  assert.ok(html.includes('id="matchTicket"'), "the match ticket moved with it");
  assert.ok(html.includes('id="openSettingsBtn"'), "one button opens it from the lobby");
});

t("the lobby head is the word Lobby, with no bomb on it", () => {
  assert.ok(/<h1[^>]*>Lobby<\/h1>/.test(html), "no emoji in front of the lobby title");
  assert.ok(!html.includes("💣 Lobby"), "the bomb emoji is gone");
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

console.log("\n— the final pass: profile, About, word voice, patch notes —");

t("the Equipped rows no longer explain themselves", () => {
  // Every prize row used to carry a sentence under its heading restating what
  // the swatch already shows. The swatches stayed; the sentences went.
  for (const blurb of ["A word under your name", "A small emblem beside your name",
                       "The colour of the burning wick", "The streak your pass leaves",
                       "The palette of your detonation"])
    assert.ok(!js.includes(blurb), `"${blurb}" removed from the profile`);
  const meta = js.slice(js.indexOf("const PRIZE_SLOT_META="), js.indexOf("function prizeSwatchHtml"));
  assert.ok(!meta.includes("blurb:"), "no slot blurbs left in PRIZE_SLOT_META");
  assert.ok(!js.includes("g.hint"), "the equip renderer no longer has a hint line to draw");
  assert.ok(!css.includes(".equip-group h3 small"), "and its stylesheet rule went with it");
  // The rows themselves must still be labelled — this is a copy cut, not a feature cut.
  assert.ok(/title:\s*\{\s*label:/.test(js) && /fuse:\s*\{\s*label:/.test(js), "slots keep their labels");
});

t("About says what the game is, in one line, and credits its author", () => {
  assert.ok(html.includes("Spell the word. Pass the bomb."), "the one-line pitch leads the page");
  assert.ok(/One player hosts a room, friends join from any device with a 4-letter code/.test(html),
    "and the plain description of how a room works follows it");
  assert.ok(/Made by:\s*<b>Cvree<\/b>/.test(html), "Cvree is credited on the page");
  assert.ok(!/<p style="color:var\(--dim\);font-weight:700;line-height:1\.5"/.test(html),
    "the copy-pasted inline paragraph styles are gone — About is styled by a class now");
});

t("Settings lets the player choose any voice their own device has", () => {
  assert.ok(html.includes('id="setVoice"'), "the picker is on the Settings page");
  assert.ok(js.includes("function renderVoiceOptions"), "the list is built from the live device voices");
  assert.ok(js.includes("speechSynthesis.getVoices"), "read from the browser's speech engine, not a hardcoded list");
  assert.ok(/onvoiceschanged\s*=/.test(js) && js.includes("renderVoiceOptions()"),
    "a late-arriving voice list (Chrome's normal behaviour) repaints the picker");
  assert.ok(js.includes("spellbomb_voice_uri"), "the pick persists across reloads");
  assert.ok(js.includes("function chosenVoice") && js.includes("function voiceForWord"),
    "and the real speak() path resolves it every time it speaks");
  assert.ok(/sel\.value\s*=\s*chosenVoice\(\)/.test(js),
    "a stored voice this device lacks falls back to Automatic instead of going silent");
});

t("the update log lives inside About — one destination, not two", () => {
  assert.ok(html.includes('data-nav="about"'), "there is a way in from the menu");
  assert.ok(html.includes('id="screen-about"'), "the screen exists");
  assert.ok(!html.includes('data-nav="updates"'), "Updates is no longer its own menu entry");
  assert.ok(!html.includes('id="screen-updates"'), "…nor its own page");
  // The list still has to be ON the About screen, not merely somewhere in the file.
  const about = html.slice(html.indexOf('id="screen-about"'));
  assert.ok(about.slice(0, about.indexOf("</section>")).includes('id="patchList"'),
    "the patch list is rendered inside the About section");
  assert.ok(html.includes("/js/patch-notes.js"), "the notes file is loaded by the page");
  assert.ok(html.includes("/js/patch-art.js"), "and so are the drawings");
  assert.strictEqual((html.match(/<script type="text\/plain" data-later src="\/js\/patch-/g) || []).length, 2,
    "…but neither runs before the player can play; loadPatchFiles() fetches them");
  assert.ok(js.includes('NAV_SCREENS=["daily"') && js.includes('"about"'), "nav treats About as a real page");
  assert.ok(js.includes("function renderPatchNotes"), "and something draws it");
  assert.ok(/if\(name==="about"\) renderPatchNotes\(\)/.test(js), "opening About paints the notes");
});

t("every update has a drawing, and the drawings are real self-contained SVG", () => {
  const ART = require("../public/js/patch-art.js");
  const NOTES = require("../public/js/patch-notes.js").NOTES;
  for (const n of NOTES) {
    const svg = ART.artFor(n.version);
    assert.ok(/^<svg[\s>]/.test(svg) && svg.trim().endsWith("</svg>"), n.version + " draws an svg");
    assert.ok(/role="img"/.test(svg) && /aria-label="[^"]{10,}"/.test(svg),
      n.version + "'s drawing describes itself for a screen reader");
    // MS Paint could not load a font, fetch an image or animate. Neither can these.
    assert.ok(!/<image|xlink:href|url\(|<animate|<script/i.test(svg),
      n.version + "'s drawing pulls in nothing external");
    assert.ok(/shape-rendering="crispEdges"/.test(svg), n.version + " keeps the aliased Paint edges");
  }
  // Every shipped version gets its own picture rather than falling through to
  // the generic one — a new patch note without art is the thing this catches.
  for (const n of NOTES) assert.ok(ART.versions.includes(String(n.version)),
    "v" + n.version + " has no drawing of its own in patch-art.js");
});

t("the newest update reads open; older ones collapse to a row", () => {
  assert.ok(/<article class="patch latest">/.test(js), "the latest is a full card");
  assert.ok(/<details class="patch old">/.test(js), "older ones are collapsed");
  assert.ok(js.includes("patchArtHtml(n.version)"), "both carry their drawing");
});

t("every patch note carries a real date AND time, newest first", () => {
  const NOTES = require("../public/js/patch-notes.js").NOTES;
  assert.ok(NOTES.length >= 1, "there is at least one entry");
  let prev = Infinity;
  for (const n of NOTES) {
    assert.ok(n.title && n.version, "an entry names itself: " + JSON.stringify(n.version));
    const ms = Date.parse(n.at);
    assert.ok(!isNaN(ms), n.version + " has a parseable timestamp");
    assert.ok(/T\d{2}:\d{2}/.test(n.at), n.version + " records the TIME, not just the date");
    assert.ok(ms <= prev, "entries run newest first — " + n.version + " is out of order");
    prev = ms;
    assert.ok(Array.isArray(n.notes) && n.notes.length, n.version + " actually lists what changed");
    for (const item of n.notes) assert.ok(item.text, n.version + " has a note with no text");
  }
});

t("the notes are printed in the reader's own timezone", () => {
  assert.ok(js.includes("toLocaleString"), "rendered locally, not as a raw UTC string");
  assert.ok(/datetime="\$\{escapeHtml\(n\.at/.test(js), "the machine-readable timestamp rides along");
});

t("Automatic means Google UK English Male wherever that voice exists", () => {
  // Left to the browser, "the default English voice" is whatever the OS hands
  // back first — which is how the same word ends up crisp on one machine and
  // unintelligible on the next. This pins the named preference.
  assert.ok(/HOUSE_VOICE_NAMES\s*=\s*\["Google UK English Male"/.test(js),
    "the house voice is named, not left to chance");
  assert.ok(js.includes("function voiceByName"),
    "matched by name — the voiceURI for the same Google voice differs per platform");
  assert.ok(/function pickEnglishVoice\(\)\{[\s\S]{0,320}houseEnglishVoice\(\)/.test(js),
    "the automatic English pick asks for the house voice first");
  assert.ok(/function pickEnglishVoice\(\)\{[\s\S]{0,400}pickVoiceForLang\("en"\)/.test(js),
    "…and still falls back to whatever English voice the device has");
  assert.ok(/function voiceForWord[\s\S]{0,320}mine \|\| pickEnglishVoice\(\)/.test(js),
    "a player's own pick in Settings still wins over the house voice");
  assert.ok(/function renderVoiceHint[\s\S]{0,900}houseEnglishVoice\(\)/.test(js),
    "the Settings hint says which voice Automatic actually landed on");
  assert.ok(/function renderVoiceOptions[\s\S]{0,900}Automatic \("\+escapeHtml\(house\.name\)/.test(js),
    "…and so does the Automatic option itself");
});

console.log("\n— the UI is not selectable text —");

t("selection is off for the whole document by default", () => {
  assert.ok(/body\{[^}]*-webkit-user-select:none;user-select:none/.test(css),
    "body turns selection off, so no drag paints a highlight over the logo, tiles or buttons");
  assert.ok(/body\{[^}]*-webkit-touch-callout:none/.test(css),
    "and the iOS long-press copy/define callout is off too — user-select alone does not stop it");
});

t("…and back on exactly where a caret belongs", () => {
  const rule = css.match(/input,textarea,select,\[contenteditable="true"\],\.selectable,\.selectable \*\{[^}]*\}/);
  assert.ok(rule, "the opt-back-in rule exists");
  assert.ok(/user-select:text/.test(rule[0]), "typed-in fields select normally");
  assert.ok(/-webkit-touch-callout:default/.test(rule[0]), "…including the phone's own paste menu");
});

t("the name box and the room-code box are covered by that opt-in", () => {
  // Both are bare <input>s — if either ever became a div, this rule would stop
  // covering it and typing into it would feel broken on a phone.
  assert.ok(/<input id="nameInput"/.test(html), "the name box is still an input");
  assert.ok(/<input id="codeInput"/.test(html), "the room-code box is still an input");
  assert.ok(/<input id="transferCode"/.test(html),
    "the transfer code is still an input — its manual-copy fallback calls .select() on it");
});

t("the decorative backdrop takes no pointer events and no selection", () => {
  assert.ok(/\.fx-backdrop,\.fx-backdrop \*\{[^}]*pointer-events:none/.test(css),
    "the living background never intercepts a tap meant for the screen above it");
  assert.ok(/img\{-webkit-user-drag:none\}/.test(css), "and no image drags off as a ghost");
});

console.log("\n— v14.1: leaving a room, the logo's light, and what a frame costs —");
const fx = read("public/js/fx.js");
const arcade = read("public/css/arcade.css");

t("Leave goes home in place, with the room taken out of the address", () => {
  const h = js.slice(js.indexOf('$("backHomeBtn").addEventListener'), js.indexOf("/* ---- lobby / settings ----"));
  assert.ok(h.length > 0, "the Leave handler is where it was");
  assert.ok(!/location\.reload/.test(h),
    "a reload keeps ?room=CODE and wakes up as a link arrival: the one-button page with nothing but 'Join room CODE' on it");
  assert.ok(/leaveRoomForDaily\(\)/.test(h), "the server is told, so the seat goes now rather than after its 30s hold");
  assert.ok(/history\.replaceState\(null,"",location\.pathname\)/.test(h), "?room= is dropped from the address");
  assert.ok(/leaveArrivedLink\(\)/.test(h) && /showScreen\("home",\{force:true\}\)/.test(h), "and the front door comes back whole");
});

t("the link-arrival page stands down whenever it can no longer help", () => {
  assert.ok(/function leaveArrivedLink\(\)\{[^]*?classList\.remove\("arrived-link"\)/.test(js), "there is one way to undo it");
  const err = js.slice(js.indexOf('socket.on("error_msg"'), js.indexOf('socket.on("error_msg"') + 400);
  assert.ok(/leaveArrivedLink\(\)/.test(err), "a refused join (room gone, full, name taken) brings PLAY NOW and the room doors back");
  const joined = js.slice(js.indexOf('socket.on("joined"'), js.indexOf('socket.on("joined"') + 300);
  assert.ok(/leaveArrivedLink\(\)/.test(joined), "getting in retires it, so a later trip home is an ordinary one");
  assert.ok(/\$\("codeInput"\)\.addEventListener\("input"[^]{0,160}leaveArrivedLink\(\)/.test(js),
    "typing another code retires it — the button must not keep promising the link's room");
});

t("the logo's sweep is clipped to its letters, not laid over its box", () => {
  assert.ok(/<h1 class="logo" data-text="SpellBomb">/.test(html), "the h1 carries the copy of its own word");
  const rule = css.slice(css.indexOf(".logo::after{"), css.indexOf("@keyframes logo-glint"));
  assert.ok(/content:attr\(data-text\)/.test(rule), "the light is a second copy of the word");
  assert.ok(/background-clip:text/.test(rule) && /-webkit-text-fill-color:transparent/.test(rule),
    "…filled with the gradient and clipped to the glyphs, so there is nothing outside a letter to light");
  assert.ok(!/mix-blend-mode/.test(rule), "no overlay blend over the whole rectangle");
});

t("a bomb card's light lands on the bomb, not on the square around it", () => {
  assert.ok(/class="shop-item si-type-\$\{it\.type\}/.test(js), "shop cards say what kind of item they hold");
  assert.ok(/\.shop-item\.legendary-card\.si-type-bomb \.si-preview::after\{content:none/.test(css), "the preview-box sweep is off for bombs");
  assert.ok(/\.shop-item\.si-type-bomb\[data-rarity="legendary"\] \.si-preview \.live-bomb::after\{[^}]*border-radius:50%/.test(css),
    "and the sweep is drawn on the ball itself, a circle the bomb's size");
});

t("the fog draws at a low, fixed rate and backs off on a slow device", () => {
  const fog = read("public/js/fog.js");
  assert.ok(/fps: 30, samples: 0\.5,\s+octaves: 6/.test(fog), "at most 30 draws a second and half a sample per CSS pixel");
  assert.ok(/fps: 0,/.test(fog), "the last step down is a still frame");
  assert.ok(/setTimeout\([^\n]*requestAnimationFrame\(tick\)/.test(fog), "it sleeps between draws instead of waking on every refresh");
  assert.ok(!/THREE|VANTA/.test(fog + fx), "no 3D engine behind it");
});

t("endless animations pause out of view, and the pause reaches pseudo-elements and chests", () => {
  assert.ok(/\[data-offview\][^{]*::before/.test(css) && /\[data-offview\][^{]*::after/.test(css), "pseudo-elements too");
  assert.ok(/--rig:paused/.test(css), "and the chests' own idle");
  const chests = read("public/img/chests.svg");
  for (const m of chests.match(/animation:c[A-Z][^}]*infinite[^}]*/g)) assert.ok(m.includes("var(--rig,running)"), m);
  const calm = read("public/js/calm.js");
  for (const c of ["scr-lobby", "scr-game", "scr-over", "scr-rush"]) assert.ok(calm.includes(`"${c}"`), c + " never rests");
});

t("nothing on the shop shelf re-blurs the moving fog behind it", () => {
  const shelf = css.slice(css.indexOf("#screen-shop.active .shop-item{\n  background:linear-gradient(168deg,var(--glass)"));
  const firstRules = shelf.slice(0, shelf.indexOf("@media(max-width:760px)"));
  assert.ok(!/backdrop-filter:(?!none)/.test(firstRules), "the cards, offers and toolbar carry no backdrop blur on any width");
});

t("the fuse heat restyles two elements, not the document", () => {
  assert.ok(/@property --danger\{syntax:"<number>";inherits:false/.test(css), "--danger does not inherit");
  assert.ok(!/document\.body\.style\.setProperty\("--danger",f/.test(js), "the fuse tick goes through setDanger()");
  assert.ok(/function setDanger\(v\)\{[\s\S]{0,400}\$\("bombWrap"\)[\s\S]{0,200}setProperty\("--danger",bomb\)/.test(js), "…which writes it on the bomb as well as the body");
});

t("reduced motion really stops infinite loops", () => {
  assert.ok(/animation-duration:\.001s !important;animation-iteration-count:1 !important/.test(css),
    "an infinite loop cut to 1ms must also be cut to one pass, or it flickers and repaints forever");
});

t("the home screen is the original shape: you, Create room, or a code and Join", () => {
  const home = html.slice(html.indexOf('<section class="screen active" id="screen-home">'), html.indexOf("<!-- LOBBY -->"));
  const ids = [...home.matchAll(/<(?:button|input)[^>]*id="([^"]+)"/g)].map(m => m[1]);
  assert.deepStrictEqual(ids, ["youAvatarBtn", "nameInput", "createBtn", "codeInput", "joinBtn", "playNowBtn"],
    "home controls, in order: " + ids.join(", "));
  assert.ok(/— or —/.test(home), "Create and Join are split by the plain 'or'");
  assert.ok(/class="home-solo" id="playNowBtn"/.test(home), "practice vs bots is a quiet link, not a hero button");
  assert.ok(!/arcade-play|door-row|stream-door|door-note|you-dice/.test(home), "none of the V14 front-door extras are back");
  assert.ok(/body\.arrived-link #createBtn/.test(arcade), "a friend's link still turns the page into one Join button");
});

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
