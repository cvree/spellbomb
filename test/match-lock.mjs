// THE MATCH LOCK, proved in a real browser against the real client
// (public/index.html + game.js + style.css) with the stubbed socket from
// test/qa-serve.js — so every assertion below is about what a player sitting
// in a live round can and cannot actually do.
//
// Run:  npm run test:lock
//   Requires Playwright + a Chromium build. Point QA_CHROMIUM at a chromium
//   binary, or rely on Playwright's bundled one. Optional: QA_PORT.
//
// The rule this file exists to defend, in one sentence: while you hold a seat
// in a running match, the live board is the ONLY screen there is, the room
// puts you on it whether you were looking or not, and the single way off it is
// a forfeit you were asked about first.
//
// Each section below is one half of that sentence:
//   1. THE PULL      — a round starting drags every seated player onto the board
//   2. THE LOCK      — every other screen refuses, from every route into it
//   3. THE DOOR      — the forfeit question, its safe default, and its exit
//   4. THE RELEASE   — the lock lifts the instant the match does
//   5. SPECTATORS    — hold no seat, so they are pulled but never caged

import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

const EXE = process.env.QA_CHROMIUM || (() => { try { return chromium.executablePath(); } catch { return undefined; } })();
const PORT = process.env.QA_PORT || 8106;
const BASE = "http://localhost:" + PORT;

let pass = 0, fail = 0;
const fails = [];
function ok(name, cond, extra = "") {
  if (cond) { pass++; console.log("  ✓ " + name); }
  else { fail++; fails.push(name + (extra ? " — " + extra : "")); console.log("  ✗ " + name + (extra ? "  <<< " + extra : "")); }
}
function section(t) { console.log("\n── " + t + " ──"); }

const srv = spawn("node", [new URL("./qa-serve.js", import.meta.url).pathname],
  { env: { ...process.env, QA_PORT: String(PORT) }, stdio: ["ignore", "pipe", "pipe"] });
await new Promise((res) => srv.stdout.once("data", res));
await sleep(150);

const browser = await chromium.launch({
  executablePath: EXE, timeout: 25000,
  args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--no-first-run", "--mute-audio"],
});

async function open() {
  const ctx = await browser.newContext({ viewport: { width: 1100, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    const t = m.text();
    if (!/Failed to load resource|net::ERR|status of 40|status of 50|fonts\.g/.test(t)) errors.push("console:" + t);
  });
  await page.goto(BASE + "/", { waitUntil: "load" });
  await sleep(80);
  await page.evaluate(() => {
    document.getElementById("tutorSkip")?.click();
    document.getElementById("soundGate")?.classList.remove("show");
  });
  return { ctx, page, errors };
}
const server = (page, ev, payload) => page.evaluate(([e, p]) => window.__mock.server(e, p), [ev, payload]);
const emits = (page) => page.evaluate(() => window.__mock.emits);
const screenNow = (page) => page.evaluate(() => (document.querySelector(".screen.active") || {}).id || null);

const P = (id, name, extra = {}) => ({
  id, name, avatar: "🧙", color: "#ffb703", hearts: 3, alive: true,
  connected: true, bot: false, wpm: null, acc: null, ...extra,
});
const DEFAULTS = { mode: "bomb", rushRounds: "1", hearts: 3, turnStyle: "passed",
  growth: "normal", startTier: "easy", chaos: "off", category: "normal", ghosts: false, streamerMode: false };
const room = (players, settings = {}, extra = {}) => ({
  code: "WXYZ", hostId: "me1", running: false, round: 1, tier: "Easy", holder: -1,
  roundElapsedMs: 0, roundRunning: false,
  settings: { ...DEFAULTS, ...settings },
  spectatorCount: 0, spectators: [], players, ...extra,
});
const ROSTER = [P("me1", "Ada"), P("p2", "Bea"), P("p3", "Cy")];

/* Seat this browser in a room and start the round. Returns once the client
   has settled on whichever screen it decided to put the player on. */
async function seatAndStart(page, { mode = "bomb", host = true, alive = true } = {}) {
  await server(page, "joined", { code: "WXYZ", you: "me1", host });
  await server(page, "room_update", room(ROSTER, { mode }));
  await sleep(200);
  const players = [P("me1", "Ada", { alive }), P("p2", "Bea"), P("p3", "Cy")];
  await server(page, "room_update", room(players, { mode }, { running: true, roundRunning: true, roundElapsedMs: 4000 }));
  await sleep(250);
}

// ============================================================
section("1. THE PULL — a running round collects everybody onto the board");
{
  const { page, errors } = await open();
  await server(page, "joined", { code: "WXYZ", you: "me1", host: true });
  await server(page, "room_update", room(ROSTER));
  await sleep(200);

  // Walk off to the shop while the room is still a lobby — entirely allowed.
  await page.evaluate(() => showScreen("shop"));
  await sleep(150);
  ok("a lobby seat does not stop you browsing the shop", await screenNow(page) === "screen-shop");

  // …and now the host starts the game while this player is mid-browse.
  await server(page, "room_update", room(ROSTER, {}, { running: true, roundRunning: true }));
  await sleep(250);
  ok("the round starting PULLS the shopper onto the board",
    await screenNow(page) === "screen-game", await screenNow(page));

  ok("no fatal JS errors", errors.length === 0, errors.slice(0, 2).join(" | "));
  await page.context().close();
}
{
  // The same pull, for the other mode. A Word Rush player dragged to the bomb
  // arena would arrive at an empty board with somebody else's match on it.
  const { page, errors } = await open();
  await server(page, "joined", { code: "WXYZ", you: "me1", host: true });
  await server(page, "room_update", room(ROSTER, { mode: "rush" }));
  await sleep(200);
  await page.evaluate(() => showScreen("profile"));
  await sleep(120);
  await server(page, "room_update", room(ROSTER, { mode: "rush" }, { running: true, roundRunning: true }));
  await sleep(250);
  ok("a Word Rush round pulls to the RUSH board, not the bomb arena",
    await screenNow(page) === "screen-rush", await screenNow(page));
  ok("no fatal JS errors", errors.length === 0, errors.slice(0, 2).join(" | "));
  await page.context().close();
}

// ============================================================
section("2. THE LOCK — every other screen refuses, by every route");
{
  const { page, errors } = await open();
  await seatAndStart(page);
  ok("the round begins on the board", await screenNow(page) === "screen-game", await screenNow(page));

  // (a) the menu's own rows
  for (const nav of ["shop", "profile", "leaderboard", "drops", "settings", "about"]) {
    await page.evaluate((n) => document.querySelector(`.nav-item[data-nav="${n}"]`).click(), nav);
    await sleep(90);
    ok(`the menu's ${nav} row cannot leave the match`,
      await screenNow(page) === "screen-game", await screenNow(page));
    await page.evaluate(() => closeQuitMatch());
  }

  // (b) a direct showScreen() — the chokepoint, standing in for every one of
  //     the several dozen call sites scattered through game.js.
  await page.evaluate(() => showScreen("shop"));
  await sleep(120);
  ok("a raw showScreen('shop') is refused at the chokepoint",
    await screenNow(page) === "screen-game", await screenNow(page));

  const toastText = await page.evaluate(() => document.getElementById("toast").textContent);
  ok("…and says why, rather than silently doing nothing", /live round/i.test(toastText), toastText);

  // (c) the header pills: ambient, mis-tappable, so they refuse OUTRIGHT and
  //     must never be one tap away from offering to forfeit the match.
  for (const id of ["headerCoins", "headerLp", "headerRank"]) {
    await page.evaluate((i) => document.getElementById(i).click(), id);
    await sleep(90);
    const st = await screenNow(page);
    const asking = await page.evaluate(() => document.getElementById("quitMatchOverlay").classList.contains("show"));
    ok(`#${id} neither navigates nor offers to forfeit`, st === "screen-game" && !asking, st + " asking=" + asking);
  }

  // (d) Daily used to be the one deliberate way to walk out of a live game
  //     with a native confirm(). It goes through the same door as everything
  //     else now — and nothing is emitted until the question is answered.
  await page.evaluate(() => document.querySelector('.nav-item[data-nav="daily"]').click());
  await sleep(120);
  ok("Daily asks rather than leaving on the spot",
    await page.evaluate(() => document.getElementById("quitMatchOverlay").classList.contains("show")));
  ok("…and nothing has been given up while the question is open",
    !(await emits(page)).some((e) => e.ev === "leave_room"));
  await page.evaluate(() => closeQuitMatch());

  ok("no fatal JS errors", errors.length === 0, errors.slice(0, 2).join(" | "));
  await page.context().close();
}
{
  // The lock is about the SEAT, not about being alive. An eliminated player is
  // still in the match, still owed the end-of-match rewards, and still locked.
  const { page, errors } = await open();
  await seatAndStart(page, { alive: false });
  await page.evaluate(() => showScreen("shop"));
  await sleep(120);
  ok("an eliminated player is still locked to the match they are in",
    await screenNow(page) === "screen-game", await screenNow(page));
  await page.evaluate(() => document.querySelector('.nav-item[data-nav="shop"]').click());
  await sleep(120);
  const msg = await page.evaluate(() => document.getElementById("quitMatchMsg").textContent);
  ok("…and is told what leaving actually costs them", /reward|seat/i.test(msg), msg);
  ok("no fatal JS errors", errors.length === 0, errors.slice(0, 2).join(" | "));
  await page.context().close();
}

// ============================================================
/* The menu used to grey seven rows, padlock each of them and then explain the
   padlocks. Every one of those rows still worked — tapping one asks the
   forfeit question — so the greying was decoration that made the app look
   broken mid-round. All of it is gone; the note at the foot of the sheet is
   the whole of what the lock says now. */
section("3. THE MENU stays a menu — one note at the bottom, nothing greyed");
{
  const { page, errors } = await open();
  await seatAndStart(page);
  const ui = await page.evaluate(() => {
    const rows = [...document.querySelectorAll(".nav-item")];
    const note = document.getElementById("navLockNote");
    const shop = document.querySelector('.nav-item[data-nav="shop"]');
    const cs = getComputedStyle(shop);
    return {
      body: document.body.classList.contains("match-locked"),
      shut: rows.filter((r) => r.classList.contains("locked")).map((r) => r.dataset.nav),
      aria: rows.filter((r) => r.hasAttribute("aria-disabled")).map((r) => r.dataset.nav),
      disabled: rows.some((r) => r.disabled),
      opacity: Number(cs.opacity),
      padlock: getComputedStyle(shop, "::after").content,
      noteShown: note.classList.contains("show"),
      noteVisible: note.getBoundingClientRect().height > 0,
      /* The note is pinned to the FOOT of the sheet: it sits below the last
         row, which is the whole reason it reads as a footnote about the room
         rather than as another thing in the list. */
      atFoot: note.getBoundingClientRect().top
        >= rows[rows.length - 1].getBoundingClientRect().bottom - 1,
    };
  });
  ok("the body still carries the lock, so styling has one flag to hang off", ui.body === true);
  ok("no row is marked shut any more", ui.shut.length === 0, JSON.stringify(ui.shut));
  ok("…and none of them lies to a screen reader about being disabled",
    ui.aria.length === 0, JSON.stringify(ui.aria));
  ok("…nor is any of them actually disabled", ui.disabled === false);
  ok("a destination row is at full strength, not greyed out", ui.opacity > 0.95, String(ui.opacity));
  ok("…and wears no padlock", !/🔒/.test(ui.padlock), ui.padlock);
  ok("the round-in-progress note is the one thing the lock says", ui.noteShown && ui.noteVisible,
    JSON.stringify(ui));
  ok("…and it sits at the bottom of the sidebar, under the rows", ui.atFoot, JSON.stringify(ui));
  ok("no fatal JS errors", errors.length === 0, errors.slice(0, 2).join(" | "));
  await page.context().close();
}

// ============================================================
section("4. THE DOOR — one forfeit, asked first, defaulting to staying");
{
  const { page, errors } = await open();
  await seatAndStart(page);
  await page.evaluate(() => document.querySelector('.nav-item[data-nav="shop"]').click());
  // The dialog moves focus onto the safe answer a beat after it opens, so that
  // the arena's answer box has finished handing the keyboard over first.
  await page.waitForFunction(() => document.activeElement === document.getElementById("quitMatchStay"), null, { timeout: 3000 }).catch(() => {});
  await sleep(60);

  const dlg = await page.evaluate(() => {
    const ov = document.getElementById("quitMatchOverlay");
    const stay = document.getElementById("quitMatchStay");
    const go = document.getElementById("quitMatchGo");
    return {
      shown: ov.classList.contains("show"),
      role: ov.getAttribute("role"),
      msg: document.getElementById("quitMatchMsg").textContent,
      stayFirst: stay.compareDocumentPosition(go) & Node.DOCUMENT_POSITION_FOLLOWING ? true : false,
      stayPrimary: stay.classList.contains("primary"),
      focused: document.activeElement === stay,
    };
  });
  ok("the question is asked", dlg.shown === true);
  ok("…as an alert dialog, not a decoration", dlg.role === "alertdialog");
  ok("…naming the actual price of leaving", /forfeit/i.test(dlg.msg), dlg.msg);
  ok("keep-playing comes first and is the primary answer", dlg.stayFirst && dlg.stayPrimary, JSON.stringify(dlg));
  ok("…and holds focus, so Enter means stay", dlg.focused === true);

  // Escape is the safe answer, matching every other overlay in the game.
  await page.keyboard.press("Escape");
  await sleep(100);
  ok("Escape keeps you in the match",
    !(await page.evaluate(() => document.getElementById("quitMatchOverlay").classList.contains("show"))));
  ok("…and the board is still where you are", await screenNow(page) === "screen-game");
  ok("…having given up nothing", !(await emits(page)).some((e) => e.ev === "leave_room"));

  // Now actually walk out.
  await page.evaluate(() => document.querySelector('.nav-item[data-nav="shop"]').click());
  await sleep(120);
  await page.click("#quitMatchGo");
  await sleep(250);

  const left = (await emits(page)).filter((e) => e.ev === "leave_room");
  ok("leaving emits exactly one leave_room", left.length === 1, JSON.stringify(left));
  ok("…flagged as a forfeit, so the room is told what happened",
    !!(left[0] && left[0].payload && left[0].payload.forfeit === true), JSON.stringify(left[0]));
  ok("…and finishes the trip that was interrupted, rather than dumping you home",
    await screenNow(page) === "screen-shop", await screenNow(page));
  ok("the seat is gone from this browser too", await page.evaluate(() => window.ROOM === null || ROOM === null));
  ok("the menu is unlocked again the moment the seat is given up",
    !(await page.evaluate(() => document.body.classList.contains("match-locked"))));

  ok("no fatal JS errors", errors.length === 0, errors.slice(0, 2).join(" | "));
  await page.context().close();
}

// ============================================================
section("5. THE RELEASE — the lock lasts exactly as long as the match");
{
  const { page, errors } = await open();
  await seatAndStart(page);
  ok("locked while running", await page.evaluate(() => matchLockActive()) === true);

  // The match ends. running:false, and the room is still yours.
  await server(page, "room_update", room(ROSTER, {}, { running: false, roundRunning: false, roundElapsedMs: 61000 }));
  await sleep(200);
  ok("the lock lifts with the round, without giving up the seat",
    await page.evaluate(() => matchLockActive() === false && ROOM !== null));
  ok("…and the menu unlocks with it",
    !(await page.evaluate(() => document.body.classList.contains("match-locked"))));

  await page.evaluate(() => showScreen("shop"));
  await sleep(150);
  ok("the shop opens again between matches", await screenNow(page) === "screen-shop");
  ok("…and the way back to the room is offered",
    await page.evaluate(() => document.getElementById("returnChip").classList.contains("show")));

  ok("no fatal JS errors", errors.length === 0, errors.slice(0, 2).join(" | "));
  await page.context().close();
}
{
  // The results screens are reachable DURING a lock on purpose: game_over
  // paints them ~800ms before the running:false broadcast lands, and refusing
  // that would strand the winner on a board with nothing left on it.
  const { page, errors } = await open();
  await seatAndStart(page);
  await page.evaluate(() => showScreen("over"));
  await sleep(120);
  ok("the results screen is never locked out — a match ends on it",
    await screenNow(page) === "screen-over", await screenNow(page));
  ok("no fatal JS errors", errors.length === 0, errors.slice(0, 2).join(" | "));
  await page.context().close();
}

// ============================================================
section("6. SPECTATORS — pulled onto the board, never caged on it");
{
  const { page, errors } = await open();
  await server(page, "joined", { code: "WXYZ", you: "watch1", host: false, spectator: true });
  await server(page, "room_update", room(ROSTER, {}, { running: true, roundRunning: true, spectatorCount: 1 }));
  await sleep(300);
  ok("a watcher joining a live game lands on the board",
    await screenNow(page) === "screen-game", await screenNow(page));
  ok("…but holds no seat, so nothing is locked",
    await page.evaluate(() => matchLockActive()) === false);

  await page.evaluate(() => showScreen("shop"));
  await sleep(150);
  ok("a watcher may walk off to the shop mid-round", await screenNow(page) === "screen-shop");

  // And the pull must not drag them back out of it on the next broadcast —
  // that would be a tug of war a spectator cannot win.
  await server(page, "room_update", room(ROSTER, {}, { running: true, roundRunning: true, spectatorCount: 1 }));
  await sleep(220);
  ok("…and is NOT yanked back by the next broadcast",
    await screenNow(page) === "screen-shop", await screenNow(page));
  ok("…with the way back to the game still on screen",
    await page.evaluate(() => document.getElementById("returnChip").classList.contains("show")));

  ok("no fatal JS errors", errors.length === 0, errors.slice(0, 2).join(" | "));
  await page.context().close();
}

// ============================================================
await browser.close();
srv.kill();
console.log("\n" + "=".repeat(48));
console.log(`RESULT: ${pass} passed, ${fail} failed`);
if (fail) { console.log("\nFailures:"); fails.forEach((f) => console.log("  - " + f)); }
process.exit(fail ? 1 : 0);
