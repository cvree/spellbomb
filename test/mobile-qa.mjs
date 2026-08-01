// Mobile QA suite for the served SpellBomb client (public/index.html, public/js/game.js,
// public/css/style.css). Drives the real client through Playwright with an iPhone profile
// and a stubbed socket (test/qa-serve.js), asserting the invariants that keep the on-screen
// keyboard from shoving the game around on iOS, plus room links, share fallback, spectator
// join, and the daily flow.
//
// Run:  npm run test:mobile
//   Requires Playwright + a Chromium build. Point QA_CHROMIUM at a chromium/headless_shell
//   binary, or rely on Playwright's bundled one. Optional: QA_PORT (default 8099).
//   e.g.  QA_CHROMIUM=/path/to/chrome npm run test:mobile

import { chromium, devices } from "playwright";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

const EXE = process.env.QA_CHROMIUM || (() => { try { return chromium.executablePath(); } catch { return undefined; } })();
const PORT = process.env.QA_PORT || 8099;
const BASE = "http://localhost:" + PORT;

let pass = 0, fail = 0;
const fails = [];
function ok(name, cond, extra = "") {
  if (cond) { pass++; console.log("  \u2713 " + name); }
  else { fail++; fails.push(name + (extra ? " \u2014 " + extra : "")); console.log("  \u2717 " + name + (extra ? "  <<< " + extra : "")); }
}
const ONLY = (process.env.ONLY || "").split(",").filter(Boolean);
let _run = true;
function section(t) { const n = t.trim().split(".")[0]; _run = !ONLY.length || ONLY.includes(n); if (_run) console.log("\n\u2500\u2500 " + t + " \u2500\u2500"); return _run; }

// --- boot the QA static server ---
const srv = spawn("node", [new URL("./qa-serve.js", import.meta.url).pathname], { env: { ...process.env, QA_PORT: String(PORT) }, stdio: ["ignore", "pipe", "pipe"] });
await new Promise((res) => srv.stdout.once("data", res));
await sleep(150);

const browser = await chromium.launch({
  executablePath: EXE, timeout: 25000,
  args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--no-first-run",
    "--disable-component-update", "--disable-background-networking",
    "--disable-features=Translate,OptimizationHints", "--disable-sync",
    "--metrics-recording-only", "--mute-audio"],
});

// iPhone 13-ish profile: 390x844, touch, mobile UA.
const iPhone = devices["iPhone 13"];

async function newGame(url = BASE + "/") {
  const ctx = await browser.newContext({ ...iPhone, permissions: ["clipboard-read", "clipboard-write"] });
  const page = await ctx.newPage();
  const errors = [];      // real JS exceptions only (fatal)
  const resourceWarnings = []; // network/resource misses (environmental in this sandbox: fonts, etc.)
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    const t = m.text();
    if (/Failed to load resource|net::ERR|status of 40|status of 50|fonts\.g/.test(t)) resourceWarnings.push(t);
    else errors.push("console:" + t);
  });
  page.__res = resourceWarnings;
  await page.goto(url, { waitUntil: "load" });
  await sleep(80); // let the mock 'connect' fire
  // The first-visit tutorial overlay covers the home screen until dismissed —
  // every fresh context starts with empty localStorage (as if brand new), so
  // dismiss it here once for every test the same way a real returning player
  // (who already tapped "Got it") would never see it again.
  await page.evaluate(() => { const b = document.getElementById("tutorSkip"); if (b && document.getElementById("tutorialGate")?.classList.contains("show")) b.click(); });
  return { ctx, page, errors };
}

// Drive the mock socket from inside the page.
const server = (page, ev, payload) => page.evaluate(([e, p]) => window.__mock.server(e, p), [ev, payload]);
const emits = (page) => page.evaluate(() => window.__mock.emits.map((x) => ({ ev: x.ev, payload: x.payload })));

// The audio-unlock gate covers the game screen until tapped; dismiss it for tests.
async function unlockGate(page) {
  await page.evaluate(() => { const b = document.getElementById("soundGateBtn"); if (b && document.getElementById("soundGate").classList.contains("show")) b.click(); });
  await sleep(30);
}

// Reusable: land in an in-game "my turn, typing open" state as host.
async function intoMyTurn(page) {
  await server(page, "joined", { code: "ABCD", you: "me1", host: true });
  const room = {
    code: "ABCD", hostId: "me1", running: true, round: 3, tier: "Medium", holder: "me1",
    settings: { hearts: 3, turnStyle: "passed", streamerMode: false },
    spectatorCount: 0, spectators: [],
    players: [
      { id: "me1", name: "Me", avatar: "\ud83e\uddd9", color: "#ffb703", hearts: 3, alive: true, connected: true },
      { id: "p2", name: "Bea", avatar: "\ud83e\udd8a", color: "#3ddc97", hearts: 3, alive: true, connected: true },
      { id: "p3", name: "Cee", avatar: "\ud83d\udc38", color: "#7c5cff", hearts: 3, alive: true, connected: true },
    ],
  };
  await server(page, "room_update", room);
  await server(page, "turn_start", { playerId: "me1", name: "Me", wordLength: 7, tier: "Medium", round: 3, turnTime: 10, boss: false });
  await server(page, "word_hint", { length: 7 });
  await server(page, "typing_open", { deadline: Date.now() + 10000, playerId: "me1", everyone: false });
  await sleep(60);
  await unlockGate(page);
}

// Simulate the soft keyboard: focus input, then shrink the visual viewport height.
async function openKeyboard(page) {
  await page.evaluate(() => { const i = document.getElementById("answerInput"); i && i.focus(); });
  await sleep(30);
  await page.setViewportSize({ width: 390, height: 430 }); // ~keyboard eats ~414px
  await sleep(400); // let visualViewport resize + kb-open detector + rAF settle
}

// ============================================================
if (section("1. Boot + no runtime errors + home layout")) {
  const { page, errors } = await newGame();
  ok("page loaded with zero fatal JS errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  if (page.__res && page.__res.length) console.log("    (env resource misses, expected offline: " + page.__res.length + " e.g. " + page.__res[0].slice(0, 60) + ")");
  const homeVisible = await page.isVisible("#screen-home");
  ok("home screen visible on boot", homeVisible);
  const connectFired = await page.evaluate(() => document.getElementById("connFlag").textContent.includes("live"));
  ok("socket 'connect' handler ran (conn flag live)", connectFired);
  await page.context().close();
}

if (section("2. Shared room link prefills code (?room=)")) {
  const { page } = await newGame(BASE + "/?room=wxyz");
  const code = await page.inputValue("#codeInput");
  ok("?room=wxyz prefilled + uppercased in code box", code === "WXYZ", "got: " + code);
  await page.context().close();
}

if (section("3. Room link building + history on join")) {
  const { page } = await newGame();
  await server(page, "joined", { code: "ABCD", you: "me1", host: true });
  await sleep(50);
  const link = await page.inputValue("#shareLink");
  const wantSuffix = "/?room=ABCD";
  ok("share link ends with /?room=ABCD", link.endsWith(wantSuffix), "got: " + link);
  const search = await page.evaluate(() => location.search);
  ok("history updated to ?room=ABCD", search === "?room=ABCD", "got: " + search);
  await page.context().close();
}

if (section("4. THE KEYBOARD BUG \u2014 in-game layout when soft keyboard opens")) {
  const { page } = await newGame();
  // spy on scrollIntoView to catch the disruptive block:'center' calls
  await page.addInitScript(() => {
    window.__siv = [];
    const orig = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (arg) { window.__siv.push(arg && arg.block); return orig.apply(this, arguments); };
  });
  await page.reload({ waitUntil: "load" });
  await sleep(80);
  await intoMyTurn(page);

  const vp0 = await page.viewportSize();
  ok("in-game, my-turn: answer input is enabled + editable", await page.evaluate(() => {
    const i = document.getElementById("answerInput"); return i && !i.disabled && !i.readOnly;
  }));

  await openKeyboard(page);

  const R = await page.evaluate(() => {
    const vv = window.visualViewport;
    const vh = vv ? vv.height : window.innerHeight;
    const rect = (id) => { const e = document.getElementById(id); if (!e) return null; const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, h: r.height }; };
    const cs = (id, prop) => { const e = document.getElementById(id); return e ? getComputedStyle(e)[prop] : null; };
    return {
      vh,
      kbOpen: document.body.classList.contains("kb-open"),
      scrollY: window.scrollY,
      docScrollable: document.documentElement.scrollHeight - vh,
      screenPos: cs("screen-game", "position"),
      screenOverflow: cs("screen-game", "overflow"),
      bodyOverflow: getComputedStyle(document.body).overflow,
      turnZonePos: (() => { const e = document.querySelector(".turn-zone"); return e ? getComputedStyle(e).position : null; })(),
      kbvh: getComputedStyle(document.documentElement).getPropertyValue("--kbvh").trim(),
      input: rect("answerInput"),
      arena: rect("arena"),
      siv: window.__siv || [],
      headerHidden: (() => { const e = document.querySelector(".app-header"); return e ? getComputedStyle(e).display === "none" : true; })(),
    };
  });

  ok("body.kb-open toggled on when keyboard opens", R.kbOpen, JSON.stringify({ kbOpen: R.kbOpen, vh: R.vh }));
  ok("header/HUD hidden while typing (space reclaimed)", R.headerHidden);
  ok("answer input fully within the visible viewport", R.input && R.input.top >= 0 && R.input.bottom <= R.vh + 1,
    JSON.stringify({ input: R.input, vh: R.vh }));
  ok("arena still visible above the input (bomb not shoved off-screen)",
    R.arena && R.arena.bottom > 0 && R.arena.top < R.input.top && R.arena.bottom <= R.input.top + 2,
    JSON.stringify({ arena: R.arena, inputTop: R.input && R.input.top }));
  ok("document is NOT scrollable while keyboard open (nothing to yank)", R.docScrollable <= 2,
    "extra scrollable px: " + R.docScrollable);
  ok("page scroll stays pinned at 0", R.scrollY === 0, "scrollY: " + R.scrollY);
  // The fix invariants that make iOS behave:
  ok("#screen-game is position:fixed while keyboard open (iOS can't auto-scroll it)", R.screenPos === "fixed",
    "position: " + R.screenPos);
  ok("body overflow hidden while keyboard open", R.bodyOverflow === "hidden", "overflow: " + R.bodyOverflow);
  ok(".turn-zone is NOT position:sticky while keyboard open (sticky fights iOS kbd)", R.turnZonePos !== "sticky",
    "turnZonePos: " + R.turnZonePos);
  ok("--kbvh CSS var tracks the visible viewport height", R.kbvh && Math.abs(parseFloat(R.kbvh) - R.vh) < 2,
    "kbvh=" + R.kbvh + " vh=" + R.vh);
  ok("no disruptive scrollIntoView({block:'center'}) fired at my turn", !R.siv.includes("center"),
    "scrollIntoView blocks seen: " + JSON.stringify(R.siv));

  // Closing the keyboard restores the full layout.
  await page.evaluate(() => document.getElementById("answerInput").blur());
  await page.setViewportSize(vp0);
  await sleep(300);
  const restored = await page.evaluate(() => ({
    kbOpen: document.body.classList.contains("kb-open"),
    screenPos: getComputedStyle(document.getElementById("screen-game")).position,
    bodyOverflow: getComputedStyle(document.body).overflow,
  }));
  ok("kb-open cleared after blur", !restored.kbOpen);
  ok("#screen-game returns to non-fixed after keyboard closes", restored.screenPos !== "fixed", restored.screenPos);
  ok("body overflow restored after keyboard closes", restored.bodyOverflow !== "hidden", restored.bodyOverflow);
  await page.context().close();
}

if (section("5. navigator.share with graceful clipboard fallback (Challenge)")) {
  // 5a: share missing -> clipboard used
  {
    const { page } = await newGame();
    await intoMyTurn(page); // gives us a ROOM
    await page.evaluate(() => {
      delete navigator.share;
      window.__clip = null;
      navigator.clipboard.writeText = (t) => { window.__clip = t; return Promise.resolve(); };
      document.getElementById("screen-over").classList.add("active");
    });
    await page.click("#challengeBtn");
    await sleep(60);
    const clip = await page.evaluate(() => window.__clip);
    ok("5a no navigator.share \u2192 challenge text copied to clipboard", !!clip && clip.includes("?room=ABCD"), "clip: " + clip);
    await page.context().close();
  }
  // 5b: share present but REJECTS (not user-cancel) -> falls back to clipboard
  {
    const { page } = await newGame();
    await intoMyTurn(page);
    await page.evaluate(() => {
      window.__clip = null;
      navigator.share = () => Promise.reject(new DOMException("not allowed", "NotAllowedError"));
      navigator.clipboard.writeText = (t) => { window.__clip = t; return Promise.resolve(); };
      document.getElementById("screen-over").classList.add("active");
    });
    await page.click("#challengeBtn");
    await sleep(120);
    const clip = await page.evaluate(() => window.__clip);
    ok("5b navigator.share rejects (not cancel) \u2192 clipboard fallback still fires", !!clip && clip.includes("?room=ABCD"), "clip: " + clip);
    await page.context().close();
  }
  // 5c: user CANCELS share (AbortError) -> must NOT copy (avoid surprise clipboard writes)
  {
    const { page } = await newGame();
    await intoMyTurn(page);
    await page.evaluate(() => {
      window.__clip = null;
      navigator.share = () => Promise.reject(new DOMException("cancelled", "AbortError"));
      navigator.clipboard.writeText = (t) => { window.__clip = t; return Promise.resolve(); };
      document.getElementById("screen-over").classList.add("active");
    });
    await page.click("#challengeBtn");
    await sleep(120);
    const clip = await page.evaluate(() => window.__clip);
    ok("5c user cancels share (AbortError) \u2192 no clipboard write", clip === null, "clip: " + clip);
    await page.context().close();
  }
}

if (section("6. Spectator join-in-progress lands straight in the live game")) {
  const { page } = await newGame();
  await server(page, "joined", { code: "ABCD", you: "spec1", spectator: true, host: false });
  await sleep(40);
  const room = {
    code: "ABCD", hostId: "me1", running: true, round: 2, tier: "Easy", holder: "p2",
    settings: { hearts: 3, turnStyle: "passed", streamerMode: false },
    spectatorCount: 1, spectators: [{ name: "Spec" }],
    players: [
      { id: "me1", name: "Me", avatar: "\ud83e\uddd9", color: "#ffb703", hearts: 3, alive: true, connected: true },
      { id: "p2", name: "Bea", avatar: "\ud83e\udd8a", color: "#3ddc97", hearts: 2, alive: true, connected: true },
    ],
  };
  await server(page, "room_update", room);
  await sleep(120);
  const S = await page.evaluate(() => ({
    onGame: document.getElementById("screen-game").classList.contains("active"),
    spectating: document.body.classList.contains("spectating"),
    turnZoneHidden: getComputedStyle(document.querySelector(".turn-zone")).display === "none",
    streamShown: document.getElementById("streamBanner").classList.contains("show"),
  }));
  ok("spectator dropped straight into the game screen (not stuck in lobby)", S.onGame);
  ok("body.spectating set", S.spectating);
  ok("answer/turn zone hidden for spectators", S.turnZoneHidden);
  ok("stream banner shown for spectators", S.streamShown);
  await page.context().close();
}

if (section("7. Daily flow: one word at a time, no client-side answer leak, no activeMs")) {
  const { page } = await newGame();
  await page.evaluate(() => { localStorage.setItem("spellbomb_muted", "0"); localStorage.setItem("spellbomb_volume", "0.8"); });
  // enable audio path so daily start isn't blocked by the mute guard
  await page.evaluate(() => { window.MUTED = false; window.MASTER_VOLUME = 0.8; });
  await server(page, "profile_data", { profile: { name: "Me", coins: 0, lp: 0, owned: { avatars: [], frames: [], bombs: [], arrows: [] }, equipped: {}, stats: {} }, catalog: [], freeAvatars: [] }).catch(() => {});
  await page.evaluate(() => { const b = document.getElementById("dailyStartBtn"); b && b.click(); });
  await sleep(40);
  const startedEmit = await emits(page).then((es) => es.find((e) => e.ev === "daily_start"));
  ok("clicking play emits daily_start", !!startedEmit);
  await server(page, "daily_word", { date: "2026-07-12", index: 0, total: 7, word: "reactor", fresh: true, dots: [] });
  await sleep(3100); // 3-2-1 countdown (3x800ms) then the first word is spoken + input enabled
  const leak = await page.evaluate(() => window.CURRENT_WORD);
  ok("current word NOT leaked to window.CURRENT_WORD during daily", leak === undefined || leak === null, "CURRENT_WORD=" + leak);
  const dailyReady = await page.evaluate(() => { const i = document.getElementById("dailyInput"); return i && !i.disabled; });
  ok("daily input becomes typeable after the word is spoken", dailyReady);
  await page.evaluate(() => { const i = document.getElementById("dailyInput"); i.value = "reactor"; document.getElementById("dailyGoBtn").click(); });
  await sleep(60);
  const ans = await emits(page).then((es) => es.find((e) => e.ev === "daily_answer"));
  ok("submitting emits daily_answer with the guess", !!ans && ans.payload && ans.payload.guess === "reactor", JSON.stringify(ans && ans.payload));
  ok("daily_answer payload carries NO client activeMs / timing", !!ans && !("activeMs" in ans.payload) && !("ms" in ans.payload), JSON.stringify(ans && ans.payload));
  await page.context().close();
}

if (section("8. Leaving the game while keyboard open releases the scroll lock")) {
  const { page } = await newGame();
  await intoMyTurn(page);
  await openKeyboard(page);
  const locked = await page.evaluate(() => getComputedStyle(document.documentElement).overflow === "hidden" || getComputedStyle(document.body).overflow === "hidden");
  ok("scroll locked while keyboard open (precondition)", locked);
  // Navigate away (e.g. tap the header logo -> Rooms) without blurring first.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => { if (typeof showScreen === "function") showScreen("home"); });
  await sleep(200);
  const after = await page.evaluate(() => ({
    htmlKb: document.documentElement.classList.contains("kb-open"),
    bodyKb: document.body.classList.contains("kb-open"),
    htmlOverflow: getComputedStyle(document.documentElement).overflow,
    bodyOverflow: getComputedStyle(document.body).overflow,
  }));
  ok("no lingering kb-open on html/body after leaving game", !after.htmlKb && !after.bodyKb,
    JSON.stringify(after));
  ok("scroll no longer locked after leaving game", after.htmlOverflow !== "hidden" && after.bodyOverflow !== "hidden",
    JSON.stringify(after));
  await page.context().close();
}

if (section("9. Obnoxious in-arena turn card is gone (all platforms)")) {
  const { page, errors } = await newGame();
  const exists = await page.evaluate(() => !!document.getElementById("turnCard"));
  ok("#turnCard element removed from the DOM", !exists);
  await intoMyTurn(page); // exercises the code paths that used to populate the card
  await server(page, "turn_start", { playerId: "p2", name: "Bea", wordLength: 5, tier: "Easy", round: 1, turnTime: 8, boss: false });
  await server(page, "typing_open", { deadline: Date.now() + 8000, playerId: "p2", everyone: false });
  await sleep(60);
  ok("no fatal JS errors after turn/typing events with the card removed", errors.length === 0, errors.slice(0, 2).join(" | "));
  const noStrayText = await page.evaluate(() => !/Current holder|You are holding|type fast, then GO/.test(document.getElementById("screen-game").innerText));
  ok("none of the removed card phrases render anywhere in the game screen", noStrayText);
  await page.context().close();
}

// ============================================================
if (section("10. Mobile music defaults to 10% (only when unset), SFX/voice untouched")) {
  // iPhone profile + no saved music vol → music element volume should default to ~0.10.
  const { page } = await newGame();
  const info = await page.evaluate(() => ({
    isMobile: window.IS_MOBILE,
    musicVol: (window.Music && window.Music.vol) ? window.Music.vol() : null,
    savedMusic: localStorage.getItem("spellbomb_music_vol"),
    // voice + master defaults must NOT have been dragged down with music
    voiceVol: window.VOICE_VOLUME,
  }));
  ok("client detects a mobile (coarse-pointer) device", info.isMobile === true);
  ok("no saved music preference exists on first load", info.savedMusic === null);
  ok("mobile music default is 0.10 (10%)", Math.abs((info.musicVol ?? -1) - 0.10) < 1e-6, "got " + info.musicVol);
  ok("voice volume was not reduced by the music default", (info.voiceVol ?? 0) >= 0.9, "voice=" + info.voiceVol);

  // A user's saved preference must be respected, never overwritten by the mobile default.
  const { page: page2 } = await newGame(BASE + "/#seed");
  await page2.evaluate(() => localStorage.setItem("spellbomb_music_vol", "0.4"));
  await page2.reload({ waitUntil: "load" });
  await sleep(80);
  const saved = await page2.evaluate(() => (window.Music && window.Music.vol) ? window.Music.vol() : null);
  ok("a saved music preference is preserved (0.4, not the mobile default)", Math.abs((saved ?? -1) - 0.4) < 1e-6, "got " + saved);
  await page.context().close();
  await page2.context().close();
}

// ============================================================
if (section("11. Bots replace solo practice: gating, badges, add_bot emit")) {
  const { page, errors } = await newGame();
  await server(page, "joined", { code: "ABCD", you: "me1", host: true });
  const lobbyRoom = (players) => ({
    code: "ABCD", hostId: "me1", running: false, round: 1, tier: "Easy", holder: -1,
    settings: { hearts: 3, turnStyle: "passed", streamerMode: false },
    spectatorCount: 0, spectators: [], players,
  });
  const me = { id: "me1", name: "Me", avatar: "\ud83e\uddd9", color: "#ffb703", hearts: 3, alive: true, connected: true, bot: false };

  // Alone: start is gated, bot bar is shown.
  await server(page, "room_update", lobbyRoom([me]));
  await sleep(40);
  let ui = await page.evaluate(() => ({
    startDisabled: document.getElementById("startBtn").disabled,
    startText: document.getElementById("startBtn").textContent.trim(),
    botBarShown: getComputedStyle(document.getElementById("botBar")).display !== "none",
    noSoloText: !/solo practice/i.test(document.getElementById("screen-lobby").innerText),
  }));
  ok("start button is disabled with a lone player", ui.startDisabled === true);
  ok("start button prompts to add a bot", /add a bot/i.test(ui.startText));
  ok("the 'Start solo practice' label is gone", ui.noSoloText);
  ok("the add-bot bar is visible to the host", ui.botBarShown);

  // Clicking a difficulty button emits add_bot with that level.
  await page.evaluate(() => document.querySelector('[data-bot="hard"]').click());
  await sleep(20);
  const addEmit = (await emits(page)).filter((e) => e.ev === "add_bot").pop();
  ok("clicking Chad Bot emits add_bot{level:'hard'}", !!addEmit && addEmit.payload.level === "hard");

  // With a bot present, start becomes enabled and the bot shows a colored BOT badge.
  const bot = { id: "bot_x", name: "Chad-9000", avatar: "\ud83d\udc7e", color: "#ff4d6d", hearts: 3, alive: true, connected: true, bot: true, botLevel: "hard" };
  await server(page, "room_update", lobbyRoom([me, bot]));
  await sleep(40);
  ui = await page.evaluate(() => ({
    startDisabled: document.getElementById("startBtn").disabled,
    startText: document.getElementById("startBtn").textContent.trim(),
    botTagged: !!document.querySelector("#lobbyList .is-bot .bot-tag"),
    tagText: (document.querySelector("#lobbyList .bot-tag") || {}).textContent || "",
  }));
  ok("start button enables once a bot joins (2 players)", ui.startDisabled === false);
  ok("start text returns to 'Start game'", /start game/i.test(ui.startText));
  ok("the bot is visibly badged in the lobby", ui.botTagged);
  ok("the badge names the difficulty", /HARD/i.test(ui.tagText));
  ok("no fatal JS errors across the bot lobby flow", errors.length === 0, errors.slice(0, 2).join(" | "));
  await page.context().close();
}

// ============================================================
if (section("12. Onboarding: the first run is a real turn, not a wall of text")) {
  // The old first-visit overlay was a four-item numbered list of prose — the
  // first thing every new player met. It is now one real turn: a real word
  // spoken through the real speech path, a real fuse, a real pass. These
  // assertions pin that it is INTERACTIVE and ESCAPABLE, because a demo you
  // cannot finish or skip is worse than the text it replaced.
  const ctx = await browser.newContext({ ...iPhone });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(BASE + "/", { waitUntil: "load" });
  await sleep(120);
  ok("first run shows on a brand-new visit",
    await page.evaluate(() => document.getElementById("tutorialGate").classList.contains("show")));

  // It waits for a gesture (browsers require one before any audio) and only
  // then starts the turn.
  await page.mouse.click(5, 5);
  await sleep(400);
  ok("a gesture starts the demo turn",
    await page.evaluate(() => /Step 1/.test(document.getElementById("tutorStep").textContent)));

  // The whole card must be reachable without scrolling on a phone — the first
  // screen is the worst possible place to hide a control below the fold.
  ok("the card fits the viewport without scrolling",
    await page.evaluate(() => document.querySelector(".tutor-card").getBoundingClientRect().bottom <= innerHeight + 1));

  // The fuse actually burns (pressure is felt, not described).
  const f1 = await page.evaluate(() => document.getElementById("tutorFuseFill").style.width);
  await sleep(600);
  const f2 = await page.evaluate(() => document.getElementById("tutorFuseFill").style.width);
  ok("the fuse visibly burns down", parseFloat(f2) > parseFloat(f1 || "0"), f1 + " -> " + f2);

  // Spelling it correctly passes the bomb.
  await page.fill("#tutorInput", "rocket");
  await page.click("#tutorGo");
  await sleep(300);
  ok("a correct spelling passes the bomb",
    await page.evaluate(() => /passes to the next player/.test(document.getElementById("tutorHint").textContent)));

  // "I can't hear it" reveals the word INSIDE THE DEMO only — nothing is
  // scored there — and tells the player a real match never does this, so they
  // go fix their volume instead of walking away confused.
  await sleep(1400);
  await page.click("#tutorDeaf");
  await sleep(150);
  const deaf = await page.evaluate(() => ({
    saved: localStorage.getItem("spellbomb_seeword"),
    word: document.getElementById("tutorWord").textContent.trim(),
    hint: document.getElementById("tutorHint").textContent,
  }));
  ok("'I can't hear it' reveals the DEMO word immediately", deaf.word.length > 0, deaf.word);
  ok("...and says plainly that a real match will not do this",
    /only ever spoken/i.test(deaf.hint), deaf.hint);
  ok("...and writes no persistent reveal setting (demo-scoped only)",
    !deaf.saved, String(deaf.saved));

  // Skipping is always available and is remembered.
  await page.click("#tutorSkip");
  await sleep(120);
  ok("skip dismisses it immediately",
    await page.evaluate(() => !document.getElementById("tutorialGate").classList.contains("show")));
  ok("completion is remembered in localStorage",
    await page.evaluate(() => localStorage.getItem("spellbomb_tutorial_seen") === "1"));
  await page.reload({ waitUntil: "load" });
  await sleep(120);
  ok("a returning visit never sees it again",
    await page.evaluate(() => !document.getElementById("tutorialGate").classList.contains("show")));
  ok("no fatal JS errors through the first-run flow", errors.length === 0, errors.slice(0, 3).join(" | "));
  await ctx.close();

  // Voice test button (in Settings): speaks a sample word without throwing.
  const { page: p3, errors: e3 } = await newGame();
  await p3.evaluate(() => {
    window.__spoke = null;
    const orig = speechSynthesis.speak.bind(speechSynthesis);
    speechSynthesis.speak = (u) => { window.__spoke = u.text; return orig(u); };
    showScreen("settings");
  });
  await p3.click("#testVoiceBtn");
  await sleep(400);
  const spoke = await p3.evaluate(() => window.__spoke);
  ok("Test voice button speaks one of the sample words", typeof spoke === "string" && spoke.length > 0, String(spoke));
  ok("no fatal JS errors from the voice test button", e3.length === 0, e3.slice(0, 3).join(" | "));
  await p3.context().close();
}

// ============================================================
if (section("13. Pronunciation overrides: TTS speaks a respelling, typed-answer word never changes")) {
  const { page, errors } = await newGame();
  await page.evaluate(() => {
    window.__spoke = [];
    const orig = speechSynthesis.speak.bind(speechSynthesis);
    speechSynthesis.speak = (u) => { window.__spoke.push(u.text); return orig(u); };
  });
  // Warm up the speech pipeline first (mirrors real play: the sound-unlock gate
  // always speaks a test word before any real turn word ever does) — the very
  // first speechSynthesis.speak() call in a fresh headless page can lazily set
  // up audio plumbing and lag past a single watch window.
  await server(page, "speak_word", { word: "warmup", volume: 1 });
  await sleep(400);
  await page.evaluate(() => { window.__spoke = []; });

  // A word with a known override is spoken as its respelling, not its literal spelling.
  await server(page, "speak_word", { word: "colonel", volume: 1 });
  await sleep(400);
  let spoken = await page.evaluate(() => window.__spoke.slice(-1)[0]);
  ok("an overridden word (colonel) is spoken as its respelling", spoken === "kernel", "got: " + spoken);
  let leaked = await page.evaluate(() => window.CURRENT_WORD);
  ok("the answer-checking word is still the real spelling, unaffected by the override", leaked === "colonel", "got: " + leaked);

  // A word with no override is spoken exactly as given.
  await server(page, "speak_word", { word: "banana", volume: 1 });
  await sleep(400);
  spoken = await page.evaluate(() => window.__spoke.slice(-1)[0]);
  ok("a word with no override is spoken unmodified", spoken === "banana", "got: " + spoken);

  ok("no fatal JS errors from pronunciation overrides", errors.length === 0, errors.slice(0, 3).join(" | "));
  await page.context().close();
}

// ============================================================
if (section("14. Results screen: match stats, personal record, unlock celebration, share card")) {
  const { page, errors } = await newGame();
  await server(page, "joined", { code: "ABCD", you: "me1", host: true });
  await server(page, "room_update", {
    code: "ABCD", hostId: "me1", running: true, round: 3, tier: "Medium", holder: "me1",
    settings: { hearts: 3, turnStyle: "passed", streamerMode: false },
    spectatorCount: 0, spectators: [],
    players: [{ id: "me1", name: "Me", avatar: "av_bomb_bob", color: "#ffb703", hearts: 1, alive: true, connected: true, bot: false }],
  });
  await unlockGate(page); // room_update{running:true} moves us to the game screen, which shows the sound gate

  // Match stats card renders from game_over's additive fields.
  // `id` mirrors the real server payload — the results screen reads it to work
  // out YOUR OWN placement for the trophy tier (see renderTrophy). "me1" is
  // this page's own id, so this fixture is a 1st-place finish.
  await server(page, "game_over", {
    winnerName: "Me", matchDurationMs: 125000, roundsPlayed: 4,
    standings: [
      { id: "me1", name: "Me", color: "#ffb703", bot: false, botLevel: null, correct: 9, best: 5 },
      { id: "bot1", name: "Chad-9000", color: "#ff4d6d", bot: true, botLevel: "hard", correct: 4, best: 3 },
    ],
  });
  await sleep(900);
  let stats = await page.evaluate(() => document.getElementById("matchStatsCard").innerHTML);
  ok("match stats card shows the top speller", /Me \(9\)/.test(stats), stats.slice(0, 200));
  ok("match stats card shows rounds played", /4/.test(stats));
  ok("match stats card shows match length (2:05)", stats.includes("2:05"), stats);

  // Victory art: a real browser is the only place the <use> reference into
  // /img/trophy.svg actually resolves, so this is where a broken symbol id or
  // an unreachable asset would surface.
  const trophy = await page.evaluate(() => {
    const stage = document.getElementById("trophyStage");
    const use = stage && stage.querySelector("use");
    const svg = stage && stage.querySelector("svg");
    return {
      tier: stage ? stage.dataset.tier : null,
      href: use ? use.getAttribute("href") : null,
      caption: (document.getElementById("placingLine") || {}).textContent || "",
      // an unresolved <use> collapses the box — a painted trophy has real size
      w: svg ? Math.round(svg.getBoundingClientRect().width) : 0,
    };
  });
  ok("results screen shows a trophy for the local player's own placement (1st → gold)",
     trophy.tier === "gold" && /#trophy-gold$/.test(trophy.href || ""), JSON.stringify(trophy));
  ok("the trophy symbol actually resolved and painted (non-zero box)", trophy.w > 20, JSON.stringify(trophy));
  ok("a 1st-place finish gets its placement caption", /You won/.test(trophy.caption), trophy.caption);

  // Personal record banner + unlock celebration, both driven by the rewards diff.
  await server(page, "profile_data", {
    profile: { name: "Me", coins: 0, lp: 0, bestStreak: 5, owned: {}, equipped: {},
      emoteState: { unlocked: ["em_starter"], equipped: [], max: 3 } },
    catalog: { emotes: [{ id: "em_starter", name: "Starter Wave", emoji: "👋" }, { id: "em_fire", name: "On Fire", emoji: "🔥" }] },
    freeAvatars: [],
  });
  await sleep(60);
  await server(page, "rewards", {
    isWin: true, multi: true, place: 1, lp: 10, coins: 50,
    breakdown: { correctWords: 9, correctCoins: 45, roundsSurvived: 4, survivalCoins: 20, winCoins: 30 },
    profile: { name: "Me", coins: 50, lp: 10, bestStreak: 8, owned: {}, equipped: {},
      emoteState: { unlocked: ["em_starter", "em_fire"], equipped: [], max: 3 } },
  });
  await sleep(3200); // rewards card (1000ms) then the unlock celebration (+1800ms)
  const rewardsHtml = await page.evaluate(() => document.getElementById("rewardsCard").innerHTML);
  ok("a new best streak shows the personal-record banner", /NEW PERSONAL BEST/.test(rewardsHtml), rewardsHtml.slice(0, 200));
  const ucShown = await page.evaluate(() => document.getElementById("unlockCelebration").classList.contains("show"));
  const ucName = await page.evaluate(() => document.getElementById("ucName").textContent);
  ok("a newly-unlocked emote triggers the unlock celebration overlay", ucShown && ucName === "On Fire", "shown=" + ucShown + " name=" + ucName);
  await page.click("#ucDismiss");
  await sleep(30);
  const ucHidden = await page.evaluate(() => !document.getElementById("unlockCelebration").classList.contains("show"));
  ok("dismissing the unlock celebration hides it", ucHidden);

  // Share result card: generates a PNG from the last match result without throwing
  // (Web Share files are unavailable headlessly, so this exercises the download fallback).
  await page.click("#shareCardBtn");
  await sleep(300);
  ok("no fatal JS errors across match stats / records / unlocks / share card", errors.length === 0, errors.slice(0, 3).join(" | "));
  await page.context().close();
}

// ============================================================
if (section("15. Lobby polish: presets, waiting-for-host note, stop-watching, ES reveal, copy fallback")) {
  // Host sees quick presets; clicking one bulk-applies the whole bundle in one update_settings emit.
  {
    const { page, errors } = await newGame();
    await server(page, "joined", { code: "ABCD", you: "me1", host: true });
    await server(page, "room_update", {
      code: "ABCD", hostId: "me1", running: false, round: 1, tier: "Easy", holder: -1,
      settings: { hearts: 3, turnStyle: "passed", startTier: "easy", growth: "normal", chaos: "on", category: "normal", streamerMode: false },
      spectatorCount: 0, spectators: [],
      players: [{ id: "me1", name: "Me", avatar: "av_bomb_bob", color: "#ffb703", hearts: 3, alive: true, connected: true, bot: false }],
    });
    await sleep(60);
    const presetButtons = await page.evaluate(() => document.querySelectorAll("#presetRow [data-preset]").length);
    ok("host sees quick preset buttons in the lobby", presetButtons >= 4, "count=" + presetButtons);
    await page.evaluate(() => document.querySelector('#presetRow [data-preset="sweaty"]').click());
    await sleep(30);
    const presetEmit = (await emits(page)).filter((e) => e.ev === "update_settings").pop();
    ok("clicking a preset sends the full settings bundle in one emit", presetEmit && presetEmit.payload.hearts === 1 && presetEmit.payload.category === "mix" && presetEmit.payload.startTier === "hard", JSON.stringify(presetEmit && presetEmit.payload));
    ok("no fatal JS errors from presets", errors.length === 0, errors.slice(0, 3).join(" | "));
    await page.context().close();
  }

  // Non-host: no preset buttons, and a "waiting for host" note appears if the room is
  // still (technically) running once they're looking at the lobby screen.
  {
    const { page } = await newGame();
    await server(page, "joined", { code: "ABCD", you: "p2", host: false });
    await server(page, "room_update", {
      code: "ABCD", hostId: "me1", running: true, round: 3, tier: "Easy", holder: "me1",
      settings: { hearts: 3, turnStyle: "passed", startTier: "easy", growth: "normal", chaos: "on", category: "normal", streamerMode: false },
      spectatorCount: 0, spectators: [],
      players: [
        { id: "me1", name: "Host", avatar: "av_bomb_bob", color: "#ffb703", hearts: 3, alive: true, connected: true, bot: false },
        { id: "p2", name: "Me", avatar: "🦊", color: "#3ddc97", hearts: 3, alive: true, connected: true, bot: false },
      ],
    });
    await sleep(60);
    await page.evaluate(() => { if (typeof showScreen === "function") showScreen("lobby"); });
    await sleep(30);
    const nonHostUI = await page.evaluate(() => ({
      presetCount: document.querySelectorAll("#presetRow [data-preset]").length,
      waitingShown: document.getElementById("waitingHostNote").classList.contains("show"),
    }));
    ok("non-host sees no preset buttons", nonHostUI.presetCount === 0);
    ok("non-host sees a waiting-for-host note while the room is still running", nonHostUI.waitingShown);
    await page.context().close();
  }

  // Spectator: the stop-watching chip is visible and actually leaves the room.
  {
    const { page, errors } = await newGame();
    await server(page, "joined", { code: "ABCD", you: "spec1", spectator: true, host: false });
    await server(page, "room_update", {
      code: "ABCD", hostId: "me1", running: true, round: 1, tier: "Easy", holder: "me1",
      settings: { hearts: 3, turnStyle: "passed", streamerMode: false },
      spectatorCount: 1, spectators: [{ name: "Spec" }],
      players: [{ id: "me1", name: "Host", avatar: "av_bomb_bob", color: "#ffb703", hearts: 3, alive: true, connected: true, bot: false }],
    });
    await unlockGate(page);
    const chipVisible = await page.evaluate(() => getComputedStyle(document.getElementById("stopWatchingBtn")).display !== "none");
    ok("the stop-watching chip is visible while spectating", chipVisible);
    await page.click("#stopWatchingBtn");
    await sleep(60);
    const afterLeave = await page.evaluate(() => ({
      leaveEmitted: window.__mock.emits.some((e) => e.ev === "leave_room"),
      onHome: document.getElementById("screen-home").classList.contains("active"),
      stillSpectating: document.body.classList.contains("spectating"),
    }));
    ok("stop-watching emits leave_room", afterLeave.leaveEmitted);
    ok("stop-watching returns to the home screen", afterLeave.onHome);
    ok("stop-watching clears the spectating body class", !afterLeave.stillSpectating);
    ok("no fatal JS errors from stop-watching", errors.length === 0, errors.slice(0, 3).join(" | "));
    await page.context().close();
  }

  // Everyone Spells reveal: the per-card flash was dead code (`flashCard && null`) —
  // confirm results now actually mark each player's own card correct/wrong.
  {
    const { page, errors } = await newGame();
    await server(page, "joined", { code: "ABCD", you: "me1", host: true });
    await server(page, "room_update", {
      code: "ABCD", hostId: "me1", running: true, round: 1, tier: "Easy", holder: -1,
      settings: { hearts: 3, turnStyle: "everyone", streamerMode: false },
      spectatorCount: 0, spectators: [],
      players: [
        { id: "me1", name: "Me", avatar: "av_bomb_bob", color: "#ffb703", hearts: 3, alive: true, connected: true, bot: false },
        { id: "p2", name: "Bea", avatar: "🦊", color: "#3ddc97", hearts: 3, alive: true, connected: true, bot: false },
      ],
    });
    await unlockGate(page);
    await server(page, "es_reveal", { word: "banana", results: [
      { id: "me1", name: "Me", guess: "banana", correct: true },
      { id: "p2", name: "Bea", guess: "banna", correct: false },
    ] });
    await sleep(30);
    const cardClasses = await page.evaluate(() => ({
      me: document.getElementById("pc-me1") && document.getElementById("pc-me1").className,
      p2: document.getElementById("pc-p2") && document.getElementById("pc-p2").className,
    }));
    ok("a correct Everyone Spells answer flashes that player's own card", /es-correct/.test(cardClasses.me || ""), cardClasses.me);
    ok("a wrong Everyone Spells answer flashes that player's own card differently", /\bhit\b/.test(cardClasses.p2 || "") && !/es-correct/.test(cardClasses.p2 || ""), cardClasses.p2);
    ok("no fatal JS errors from the Everyone Spells reveal", errors.length === 0, errors.slice(0, 3).join(" | "));
    await page.context().close();
  }

  // Copy buttons: no navigator.clipboard (or a rejected write) used to fail with zero feedback.
  {
    const { page, errors } = await newGame();
    await page.evaluate(() => { delete navigator.__proto__.clipboard; Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true }); });
    await server(page, "joined", { code: "ABCD", you: "me1", host: true });
    await page.evaluate(() => { document.getElementById("shareLink").value = location.origin + "/?room=ABCD"; });
    await page.click("#copyBtn");
    await sleep(30);
    const toastText = await page.evaluate(() => document.getElementById("toast").textContent);
    ok("copy-link falls back to a visible toast when clipboard is unavailable", /ABCD|link/i.test(toastText), toastText);
    ok("no fatal JS errors from the copy fallback", errors.length === 0, errors.slice(0, 3).join(" | "));
    await page.context().close();
  }
}

// ============================================================
if (section("16. Profile-card backgrounds + name easter-egg celebration")) {
  const catalog = {
    avatars: [], frames: [], bombs: [], arrows: [],
    backgrounds: [
      { id: "bg_sunset", type: "background", key: "sunset", name: "Sunset Fade", price: 120 },
      { id: "bg_dev",    type: "background", key: "dev",    name: "Dev Vibes",   price: null, secret: true },
      { id: "bg_mexico", type: "background", key: "mexico", name: "¡México!", price: null, secret: true }
    ],
    emotes: []
  };
  const profile = (over = {}) => ({
    name: "cvree", coins: 1000, lp: 0, wins: 0, gamesPlayed: 0, bestStreak: 0, totalCorrect: 0,
    owned: { avatars: [], frames: [], bombs: [], arrows: [], backgrounds: ["bg_dev"], emotes: [] },
    equipped: { avatar: "av_bomb_bob", frame: "none", bomb: "classic", arrow: "classic", background: "dev", emotes: [] },
    emoteState: { unlocked: [], equipped: [], max: 3 }, ...over
  });

  // Equipped background paints the profile hero (art behind the username).
  const { page, errors } = await newGame();
  await server(page, "profile_data", { profile: profile(), catalog, freeAvatars: [], daily: {} });
  await page.evaluate(() => { if (typeof showScreen === "function") showScreen("profile"); });
  await sleep(60);
  const hero = await page.evaluate(() => {
    const h = document.getElementById("profileHero");
    return { hasBg: h.classList.contains("has-bg"), dev: h.classList.contains("pcbg-dev") };
  });
  ok("equipped background paints the profile hero (art behind the username)", hero.hasBg && hero.dev);

  // The owned (non-secret + secret-owned) background shows as an equip swatch;
  // "none" is always offered.
  const equipSwatches = await page.evaluate(() =>
    [...document.querySelectorAll('#profileEquip [data-type="background"]')].map(b => b.dataset.v));
  ok("owned background + 'none' appear as equip options", equipSwatches.includes("none") && equipSwatches.includes("dev"));

  // Secret backgrounds never appear in the shop grid, but a buyable one does.
  await page.evaluate(() => {
    const t = document.querySelector('#shopTabs [data-tab="backgrounds"]'); if (t) t.click();
    if (typeof showScreen === "function") showScreen("shop");
  });
  await sleep(60);
  const shopIds = await page.evaluate(() => [...document.querySelectorAll('#shopGrid .shop-item')].map(c => c.dataset.id));
  ok("buyable background is listed in the shop", shopIds.includes("bg_sunset"));
  // V7: an UNEARNED secret is still invisible (it would spoil the easter egg),
  // but one you already own now appears in the browser so it can be equipped
  // from the same place as everything else — labelled as a secret, with no
  // price and no buy control anywhere on the card.
  ok("unearned secret backgrounds stay hidden from the shop", !shopIds.includes("bg_mexico"));
  ok("an OWNED secret background is browsable and equippable", shopIds.includes("bg_dev"));
  const secretCard = await page.evaluate(() => {
    const c = document.querySelector('#shopGrid .shop-item[data-id="bg_dev"]');
    return c ? { buy: !!c.querySelector("[data-buy]"), src: (c.querySelector(".si-source") || {}).textContent || "" } : null;
  });
  ok("…with no buy button and no price", secretCard && !secretCard.buy, JSON.stringify(secretCard));

  // The easter_egg event fires the unlock celebration overlay.
  await server(page, "easter_egg", { unlocked: ["🤑 1000 coins"] });
  await sleep(60);
  const eggCeleb = await page.evaluate(() => ({
    shown: document.getElementById("unlockCelebration").classList.contains("show"),
    name: document.getElementById("ucName").textContent
  }));
  ok("an easter_egg event triggers the unlock celebration", eggCeleb.shown && /1000/.test(eggCeleb.name));
  ok("no fatal JS errors across the background + easter-egg flow", errors.length === 0, errors.slice(0, 3).join(" | "));
  await page.context().close();
}

if (section("17. The answer is never printed on screen in a live match")) {
  // SpellBomb is a DICTATION game. A "show me the word" mode was briefly
  // shipped as an accessibility option and removed: printing the answer turns
  // listening into copying and is a free win for anyone who wants one. These
  // assertions exist so it cannot come back by accident.
  const { page, errors } = await newGame();
  await intoMyTurn(page);
  await server(page, "speak_word", { word: "onomatopoeia", volume: 1, robot: false });
  await server(page, "word_hint", { length: 12 });
  await sleep(150);

  const leak = await page.evaluate(() => {
    const inGame = document.getElementById("screen-game");
    return { text: inGame.innerText, hasBox: !!document.getElementById("seeWordBox"),
             hint: document.getElementById("wordHint").textContent };
  });
  ok("no reveal element exists at all", !leak.hasBox);
  ok("the spoken word is not rendered anywhere on the game screen",
    !/onomatopoeia/i.test(leak.text), leak.text.slice(0, 120));
  ok("the length hint is still shown (the only public information)",
    /12/.test(leak.hint), leak.hint);
  ok("no 'show the word' setting is offered",
    await page.evaluate(() => !document.getElementById("setSeeWord")));

  // Dyslexia-friendly text stays — it changes how text is RENDERED, it never
  // reveals anything.
  const dys = await page.evaluate(() => {
    const el = document.getElementById("wordHint");
    const before = getComputedStyle(el).letterSpacing;
    document.body.classList.add("dyslexic");
    const after = getComputedStyle(el).letterSpacing;
    const bodyLs = getComputedStyle(document.body).letterSpacing;
    document.body.classList.remove("dyslexic");
    return { before, after, bodyLs };
  });
  ok("dyslexia mode widens letter spacing", parseFloat(dys.after) > parseFloat(dys.before || "0"),
    dys.before + " -> " + dys.after);
  ok("dyslexia mode applies body-wide tracking", parseFloat(dys.bodyLs) > 0, dys.bodyLs);

  const focus = await page.evaluate(() => {
    const el = document.getElementById("answerInput");
    el.focus();
    const cs = getComputedStyle(el);
    return { w: cs.outlineWidth, style: cs.outlineStyle };
  });
  ok("a focused input declares a real outline (survives High Contrast)",
    parseFloat(focus.w) > 0 && focus.style !== "none", JSON.stringify(focus));
  ok("no fatal JS errors across the flow", errors.length === 0, errors.slice(0, 3).join(" | "));
  await page.context().close();
}

if (section("18. Playing muted never reveals the word")) {
  const { page, errors } = await newGame();
  await intoMyTurn(page);
  await page.evaluate(() => {
    document.getElementById("soundGate").classList.add("show");
    document.getElementById("soundGateSkip").click();
  });
  await sleep(120);
  ok("the muted escape hatch dismisses the gate",
    await page.evaluate(() => !document.getElementById("soundGate").classList.contains("show")));
  await server(page, "speak_word", { word: "silhouette", volume: 1, robot: false });
  await sleep(150);
  ok("choosing muted play does NOT print the word",
    await page.evaluate(() => !/silhouette/i.test(document.getElementById("screen-game").innerText)));
  ok("no 'show the word' preference is written",
    await page.evaluate(() => !localStorage.getItem("spellbomb_seeword")));
  ok("no fatal JS errors across the muted-play flow", errors.length === 0, errors.slice(0, 3).join(" | "));
  await page.context().close();
}

if (section("19. No screen scrolls sideways on a 360px phone")) {
  // REGRESSION: the lobby share box held a non-shrinking link input, so the
  // Copy button sat 5px past the right edge — where body{overflow-x:hidden}
  // silently CLIPPED it rather than revealing the problem. Horizontal
  // overflow on a phone is always a bug and it is always invisible, so it
  // needs a test rather than an eye.
  const ctx = await browser.newContext({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(BASE + "/", { waitUntil: "load" });
  await sleep(150);
  await page.evaluate(() => { const b = document.getElementById("tutorSkip"); if (b) b.click(); });
  for (const screen of ["home", "lobby", "game", "over", "daily", "leaderboard", "shop", "profile", "settings"]) {
    const res = await page.evaluate((name) => {
      document.querySelectorAll(".block-overlay.show").forEach((e) => e.classList.remove("show"));
      try { showScreen(name); } catch (e) {}
      const de = document.documentElement;
      const over = de.scrollWidth - de.clientWidth;
      const bad = [];
      document.querySelectorAll("#screen-" + name + " *").forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.right > de.clientWidth + 0.5) bad.push(el.tagName + "." + String(el.className).slice(0, 30));
      });
      return { over, bad: bad.slice(0, 3) };
    }, screen);
    ok("no sideways overflow on " + screen, res.over <= 0, "+" + res.over + "px " + res.bad.join(", "));
  }
  ok("no fatal JS errors across every screen at 360px", errors.length === 0, errors.slice(0, 3).join(" | "));
  await ctx.close();
}

if (section("20. An opened chest stops advertising itself on every screen")) {
  // REGRESSION: only the Shop re-rendered after an opening. The match-results
  // card and the Daily result card paint their own "Open it" button and are
  // never re-rendered, so after opening, the button stayed bright and
  // clickable — advertising a chest the server had already consumed. Clicking
  // it again just produced "No chests of that type yet."
  const { page, errors } = await newGame();
  await page.evaluate(() => {
    // PROFILE is a script-scoped `let`, NOT window.PROFILE — a bare assignment
    // is what actually reaches the binding refreshChestButtons() reads.
    PROFILE = PROFILE || {};
    PROFILE.chests = { bronze: 1 };
    // Stand in for a results/daily card: the affordance, outside the Shop.
    const d = document.createElement("div");
    d.id = "qaChestHost";
    d.innerHTML = '<button class="btn good" data-openchest="bronze">Open it 🎁</button>';
    document.body.appendChild(d);
  });
  const before = await page.evaluate(() => {
    const b = document.querySelector("#qaChestHost [data-openchest]");
    return { disabled: b.disabled, text: b.textContent.trim() };
  });
  ok("the button is live while the chest is owned", !before.disabled && /Open it/.test(before.text), JSON.stringify(before));

  // The server has now consumed it — this is what chest_opened delivers.
  await page.evaluate(() => { PROFILE.chests = { bronze: 0 }; refreshChestButtons(); });
  const after = await page.evaluate(() => {
    const b = document.querySelector("#qaChestHost [data-openchest]");
    return { disabled: b.disabled, text: b.textContent.trim(), aria: b.getAttribute("aria-disabled"),
             claimed: b.classList.contains("chest-claimed") };
  });
  ok("an opened chest's button is disabled", after.disabled === true, JSON.stringify(after));
  ok("...and says it was opened rather than offering again", /opened/i.test(after.text), after.text);
  ok("...and is marked disabled for assistive tech", after.aria === "true");
  ok("...and is visually retired", after.claimed);

  // A chest you still hold must NOT be retired by the same sweep.
  await page.evaluate(() => {
    PROFILE.chests = { bronze: 2 };
    const d = document.getElementById("qaChestHost");
    d.innerHTML = '<button class="btn good" data-openchest="bronze">Open it 🎁</button>';
    refreshChestButtons();
  });
  ok("a chest you still own keeps its button",
    await page.evaluate(() => !document.querySelector("#qaChestHost [data-openchest]").disabled));
  ok("no fatal JS errors across the chest-button sweep", errors.length === 0, errors.slice(0, 3).join(" | "));
  await page.context().close();
}

const DROP_PAYLOAD = {
  drops: [
    { id: "weekly:2026-W31:me", kind: "weekly", periodKey: "2026-W31", rank: 1, gold: 12000, chest: "ultra", label: "Weekly Champion", badge: "\ud83c\udfc6" },
    { id: "daily:2026-08-01:me", kind: "daily", periodKey: "2026-08-01", rank: 2, gold: 1400, chest: "silver", label: "Podium", badge: "\ud83e\udd48" },
    { id: "daily:2026-07-31:me", kind: "daily", periodKey: "2026-07-31", rank: 9, gold: 700, chest: "bronze", label: "Top 10", badge: "\ud83d\udd1f" },
    { id: "daily:2026-07-30:me", kind: "daily", periodKey: "2026-07-30", rank: 31, gold: 150, chest: null, label: "Top 50", badge: "\u2728" }
  ],
  standings: {
    daily: { periodKey: "2026-08-02", rank: 0, lp: 5, minLp: 10, entrants: 37, endsInMs: 5 * 3600000,
      top: [{ rank: 1, name: "Kestrel", lp: 240, you: false }, { rank: 2, name: "Mothwing", lp: 210, you: false }],
      tiers: [{ maxRank: 1, gold: 2500, chest: "golden", label: "Champion", badge: "\ud83d\udc51" },
              { maxRank: 10, gold: 700, chest: "bronze", label: "Top 10", badge: "\ud83d\udd1f" }] },
    weekly: { periodKey: "2026-W32", rank: 4, lp: 180, minLp: 60, entrants: 37, endsInMs: 3 * 86400000,
      top: [{ rank: 1, name: "Kestrel", lp: 240, you: false }, { rank: 4, name: "You", lp: 180, you: true }],
      tiers: [{ maxRank: 1, gold: 12000, chest: "ultra", label: "Weekly Champion", badge: "\ud83c\udfc6" }] }
  }
};

if (section("21. Reward drops: the claim screen renders, claims once, never goes stale")) {
  const { page, errors } = await newGame();
  await page.evaluate(() => showScreen("drops"));
  await sleep(120);

  // Empty state first — a player with nothing waiting must not see a dead grid.
  ok("the empty state is shown when nothing is waiting",
    await page.evaluate(() => !document.getElementById("dropsEmpty").hidden
      && document.getElementById("dropsHead").hidden));

  await server(page, "drops_data", DROP_PAYLOAD);
  await sleep(250);
  const rendered = await page.evaluate(() => ({
    cards: document.querySelectorAll(".drop-card").length,
    seasons: document.querySelectorAll(".season").length,
    count: document.getElementById("dropsCount").textContent,
    headShown: !document.getElementById("dropsHead").hidden,
    emptyHidden: document.getElementById("dropsEmpty").hidden,
    dot: document.getElementById("navDropsDot").classList.contains("show"),
    gold: document.querySelector(".drop-card .dc-gold").textContent
  }));
  ok("every waiting drop renders as a card", rendered.cards === 4, JSON.stringify(rendered));
  ok("both live seasons render", rendered.seasons === 2);
  ok("the waiting count matches", rendered.count === "4");
  ok("the claim-all header appears and the empty state hides", rendered.headShown && rendered.emptyHidden);
  ok("the nav badge lights up when rewards are waiting", rendered.dot);
  ok("gold is formatted, not raw", /12,000|12000/.test(rendered.gold), rendered.gold);

  // REGRESSION: the chest is usually the BETTER half of a drop, and it used to
  // vanish entirely whenever the economy catalog had not loaded yet — leaving
  // a Weekly Champion card advertising only its gold.
  const chestPips = await page.evaluate(() => {
    const cards = [...document.querySelectorAll(".drop-card")];
    return cards.map(c => {
      const pip = c.querySelector(".dc-chest");
      return pip ? { text: pip.textContent.trim(), art: !!pip.querySelector("svg") } : null;
    });
  });
  ok("a drop that includes a chest always shows it", chestPips[0] && chestPips[0].text.length > 0,
    JSON.stringify(chestPips[0]));
  ok("…with its artwork, not just a word", chestPips[0] && chestPips[0].art);
  ok("a drop with no chest shows no chest pip", chestPips[3] === null, JSON.stringify(chestPips[3]));

  // Rank tone: the card's identity comes from the finish, not from chance.
  const tones = await page.evaluate(() =>
    [...document.querySelectorAll(".drop-card")].map(c => c.className.match(/tone-\w+/)[0]));
  ok("rank 1 gets the gold treatment", tones[0] === "tone-gold", tones.join(","));
  ok("a 31st-place finish is toned down, not dressed as a win", tones[3] === "tone-plain", tones.join(","));

  // Accessibility: cards are reachable and describe themselves.
  const a11y = await page.evaluate(() => {
    const c = document.querySelector(".drop-card");
    return { tab: c.getAttribute("tabindex"), label: c.getAttribute("aria-label"),
             live: document.getElementById("dropGrid").getAttribute("aria-live") };
  });
  ok("cards are keyboard reachable", a11y.tab === "0");
  ok("cards carry a full spoken description", /rank 1/.test(a11y.label) && /gold/.test(a11y.label), a11y.label);
  ok("the grid announces changes politely", a11y.live === "polite");

  // Claiming sends ONLY an id — never a value the client made up.
  await page.evaluate(() => { window.__mock.emits.length = 0; });
  await page.click(".drop-card .dc-claim");
  await sleep(120);
  const sent = (await emits(page)).filter(e => e.ev === "drops_claim");
  ok("claiming emits exactly one request", sent.length === 1, JSON.stringify(sent));
  ok("…carrying only a drop id, no gold and no rank",
    sent[0] && Object.keys(sent[0].payload).join(",") === "id", JSON.stringify(sent[0] && sent[0].payload));

  // While a claim is in flight nothing else can be fired — no double-claim.
  await page.evaluate(() => { window.__mock.emits.length = 0; });
  await page.evaluate(() => {
    document.querySelectorAll(".dc-claim").forEach(b => b.click());
    const ca = document.getElementById("claimAllBtn"); if (ca) ca.click();
  });
  await sleep(150);
  const spam = (await emits(page)).filter(e => /drops_claim/.test(e.ev));
  ok("a busy claim blocks every further click (no double-claim)", spam.length === 0,
    "leaked " + spam.length + " extra requests");

  ok("no fatal JS errors across the drops screen", errors.length === 0, errors.slice(0, 3).join(" | "));
  await page.context().close();
}

if (section("22. Reward drops: the claim moment, and recovery when it goes wrong")) {
  const { page, errors } = await newGame();
  await page.evaluate(() => showScreen("drops"));
  await server(page, "drops_data", DROP_PAYLOAD);
  await sleep(200);

  // A successful claim-all: the server's reply is the ONLY source of truth.
  await page.evaluate(() => document.getElementById("claimAllBtn").click());
  await sleep(80);
  await server(page, "drops_result", {
    ok: true,
    claimed: DROP_PAYLOAD.drops,
    totals: { gold: 14250, chests: { ultra: 1, silver: 1, bronze: 1 } },
    drops: [],                                   // server says: nothing left
    standings: DROP_PAYLOAD.standings,
    profile: { coins: 14250, chests: { ultra: 1 }, pendingDropCount: 0, owned: {}, equipped: {}, daily: {} }
  });
  await sleep(400);
  const after = await page.evaluate(() => ({
    theatreOpen: !document.getElementById("claimTheatre").hidden,
    rows: document.querySelectorAll(".ctl-row").length,
    chests: document.querySelectorAll(".ctc").length,
    cards: document.querySelectorAll(".drop-card").length,
    emptyBack: !document.getElementById("dropsEmpty").hidden,
    dot: document.getElementById("navDropsDot").classList.contains("show")
  }));
  ok("the claim moment opens", after.theatreOpen);
  ok("…itemising every reward claimed", after.rows === 4, String(after.rows));
  ok("…and stacking the chests won", after.chests === 3, String(after.chests));
  ok("the grid clears to the server's view — no stale cards", after.cards === 0);
  ok("the empty state returns", after.emptyBack);
  ok("the nav badge goes out", !after.dot);

  // animateCount runs for ~1.1s; assert the LANDED value, not a frame mid-count.
  await sleep(1300);
  const gold = await page.evaluate(() => document.getElementById("ctGold").textContent);
  ok("the gold total counts up to the claimed amount", /14,?250/.test(gold), gold);

  await page.evaluate(() => document.getElementById("ctDone").click());
  await sleep(320);
  ok("the moment is dismissible", await page.evaluate(() => document.getElementById("claimTheatre").hidden));

  // A refused claim must restore the UI and say why — never strand the player.
  await server(page, "drops_data", DROP_PAYLOAD);
  await sleep(150);
  await page.click(".drop-card .dc-claim");
  await sleep(80);
  await server(page, "drops_result", { ok: false, error: "Already claimed.", alreadyClaimed: true,
    drops: DROP_PAYLOAD.drops.slice(1), standings: DROP_PAYLOAD.standings });
  await sleep(250);
  const refused = await page.evaluate(() => ({
    disabled: [...document.querySelectorAll(".dc-claim")].some(b => b.disabled),
    cards: document.querySelectorAll(".drop-card").length,
    toast: document.getElementById("toast").textContent
  }));
  ok("a refused claim re-enables the buttons", !refused.disabled);
  ok("…re-renders from the server's list, not a local guess", refused.cards === 3, String(refused.cards));
  ok("…and tells the player what happened", /already claimed/i.test(refused.toast), refused.toast);

  ok("no fatal JS errors across the claim flow", errors.length === 0, errors.slice(0, 3).join(" | "));
  await page.context().close();
}

// ============================================================
await browser.close();
srv.kill();
console.log("\n" + "=".repeat(48));
console.log(`RESULT: ${pass} passed, ${fail} failed`);
if (fail) { console.log("\nFailures:"); fails.forEach((f) => console.log("  - " + f)); }
process.exit(fail ? 1 : 0);
