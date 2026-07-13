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
await browser.close();
srv.kill();
console.log("\n" + "=".repeat(48));
console.log(`RESULT: ${pass} passed, ${fail} failed`);
if (fail) { console.log("\nFailures:"); fails.forEach((f) => console.log("  - " + f)); }
process.exit(fail ? 1 : 0);
