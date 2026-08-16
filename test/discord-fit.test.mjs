// Discord Activity fit QA: the whole gameplay screen inside a short iframe.
//
// Drives the REAL served client (public/index.html, public/js/game.js,
// public/css/style.css) through Playwright with the stubbed socket from
// test/qa-serve.js — the same rig test/board-fit.test.mjs uses — with
// ?frame_id= on the URL, which is exactly how a real Activity announces itself
// (see public/js/discord.js) and is what puts body.in-discord on the page.
//
// WHY THIS FILE EXISTS, SEPARATELY FROM board-fit
//   board-fit asks whether a BROWSER WINDOW fits: 1366x768 and up, at 90/100/110%
//   zoom, with the game freshly started. A Discord Activity is a different shape
//   of problem in two ways, and the layout used to fail both:
//
//     1. It is SHORT. Discord hands the game the call area of the window, so a
//        modest Discord window is a 940x530 panel and a small one is closer to
//        730x412 — heights no browser window ever reports. The board's floor
//        (300px) plus the answer panel plus Latest Moments simply did not fit,
//        so the page grew past the iframe and the answer box, Re-listen and the
//        log went below the fold, in a frame nobody can comfortably scroll.
//
//     2. It is LIVE. The old board was sized as if Latest Moments were always
//        empty, so the FIRST feed message pushed the page over — on a 1080p
//        monitor too, which is why the checks below run at desktop sizes as
//        well. A log that grows the page is the bug; a log that scrolls inside
//        itself is the fix, and the board must not move while it happens.
//
// The gameplay screen is a flex column exactly 100dvh tall now, so "does the
// page scroll" is no longer the whole question — an overflowing column would be
// clipped rather than scrolled. Every check below therefore asks about the
// COLUMN (#screen-game scrollHeight vs clientHeight) and about the real
// controls' positions, not just about document scroll.
//
// Run:  npm run test:discord
//   Requires Playwright + a Chromium build. Point QA_CHROMIUM at a chromium
//   binary, or rely on Playwright's bundled one. Optional: QA_PORT (default 8102).

import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXE = process.env.QA_CHROMIUM || (() => { try { return chromium.executablePath(); } catch { return undefined; } })();
const PORT = process.env.QA_PORT || 8102;
const BASE = "http://localhost:" + PORT;
const SHOT_DIR = path.join(__dirname, "screenshots", "discord-fit");
fs.mkdirSync(SHOT_DIR, { recursive: true });

let pass = 0, fail = 0;
const fails = [];
function ok(name, cond, extra = "") {
  if (cond) { pass++; console.log("  ✓ " + name); }
  else { fail++; fails.push(name + (extra ? " — " + extra : "")); console.log("  ✗ " + name + (extra ? "  <<< " + extra : "")); }
}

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

const server = (page, ev, payload) => page.evaluate(([e, p]) => window.__mock.server(e, p), [ev, payload]);

/** A live gameplay screen inside a Discord-shaped frame, `count` players, p0 holding. */
async function openActivity(viewport, count = 6) {
  const ctx = await browser.newContext({ viewport });
  await ctx.addInitScript(() => {
    localStorage.setItem("spellbomb_tutorial_seen", "1");
    localStorage.setItem("spellbomb_name", "Player0");
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  // ?frame_id= is Discord's own handshake parameter and the client's test for
  // "am I an Activity?" — the same signal the real thing arrives with.
  await page.goto(BASE + "/?frame_id=qa", { waitUntil: "load" });
  await sleep(140);
  await page.evaluate(() => { document.getElementById("tutorSkip")?.click(); });

  await server(page, "joined", { code: "ABCD", you: "p0", host: true });
  const players = Array.from({ length: count }, (_, i) => ({
    id: "p" + i, name: "Player" + i, avatar: "av_bomb_bob", color: "#ffb703",
    hearts: 3, alive: true, connected: true,
  }));
  await server(page, "room_update", {
    code: "ABCD", hostId: "p0", running: true, round: 1, tier: "Medium", holder: "p0",
    settings: { hearts: 3, turnStyle: "passed", streamerMode: false },
    spectatorCount: 0, spectators: [], players,
  });
  await server(page, "turn_start", { playerId: "p0", name: "Player0", wordLength: 7, tier: "Medium", round: 1, turnTime: 10, boss: false });
  await server(page, "word_hint", { length: 7 });
  await server(page, "typing_open", { deadline: Date.now() + 600000, playerId: "p0", everyone: false });
  await page.evaluate(() => { document.getElementById("soundGateBtn")?.click(); });
  await sleep(700); // arrangeArena's rAF + the .45s seat transition
  return { ctx, page, errors };
}

/** Everything the fit checks need, in one round trip. */
const measure = (page) => page.evaluate(() => {
  const R = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }; };
  const d = document.documentElement;
  const col = document.getElementById("screen-game");
  const shown = (el) => !!el && el.getClientRects().length > 0;
  const feedToggle = document.getElementById("feedToggle");
  return {
    inDiscord: document.body.classList.contains("in-discord"),
    pageH: d.scrollHeight, viewH: d.clientHeight, pageW: d.scrollWidth, viewW: d.clientWidth,
    colH: col.scrollHeight, colFit: col.clientHeight,
    arena: R(document.getElementById("arena")),
    bomb: R(document.getElementById("bombWrap")),
    timebar: R(document.querySelector(".arena-timebar")),
    input: R(document.getElementById("answerInput")),
    go: R(document.getElementById("submitBtn")),
    relisten: R(document.getElementById("repeatBtn")),
    turnZone: R(document.querySelector(".turn-zone")),
    feedToggle: shown(feedToggle) ? R(feedToggle) : null,
    feedScrolls: (() => { const f = document.getElementById("feed"); return !!f && getComputedStyle(f).overflowY === "auto"; })(),
    headerShown: R(document.querySelector(".app-header")),
    cards: [...document.querySelectorAll("#playerCards .pcard")].map(R),
  };
});

/* ------------------------------------------------------------------ *
 * 1. every common Discord panel size fits, whole
 * ------------------------------------------------------------------ */

// Discord gives an Activity the call area of its window, so these are panel
// sizes rather than screen sizes: a maximised Discord on a 1080p monitor down
// to a Discord window dragged to its smallest.
const PANELS = [
  { name: "1280x720 (maximised, 1080p)", w: 1280, h: 720 },
  { name: "1024x600 (windowed)", w: 1024, h: 600 },
  { name: "940x530 (small window)", w: 940, h: 530 },
  { name: "800x450 (smaller)", w: 800, h: 450 },
  { name: "730x412 (about as small as it gets)", w: 730, h: 412 },
  { name: "620x480 (narrow + short)", w: 620, h: 480 },
  { name: "1600x900 (big monitor, fullscreen)", w: 1600, h: 900 },
];

console.log("\n— the gameplay screen inside a Discord panel —");
for (const p of PANELS) {
  for (const count of [3, 6, 8]) {
    const label = `${p.name} / ${count}p`;
    const { ctx, page, errors } = await openActivity({ width: p.w, height: p.h }, count);
    // A live match writes to Latest Moments constantly; the log used to be pure
    // addition to the page's height, so the fit has to be checked WITH it full.
    for (let i = 0; i < 7; i++) {
      await server(page, "feed", { text: `Player${i} spelled something worth logging`, cls: i % 2 ? "good" : "bad" });
    }
    await sleep(220);
    const m = await measure(page);

    ok(`${label}: the client knows it is a Discord Activity`, m.inDiscord);
    ok(`${label}: no vertical page scrollbar`, m.pageH <= m.viewH + 1,
      `page ${m.pageH} vs viewport ${m.viewH}`);
    // The column clips rather than scrolls, so this is the check that actually
    // catches a layout that no longer fits.
    ok(`${label}: …and nothing is clipped to achieve that`, m.colH <= m.colFit + 1,
      `column content ${m.colH} vs ${m.colFit}`);
    ok(`${label}: no horizontal overflow`, m.pageW <= m.viewW + 1,
      `scrollWidth ${m.pageW} vs clientWidth ${m.viewW}`);

    // The controls the brief calls non-negotiable: HUD (the header pills),
    // the board, the bomb, the timer, the answer row and Re-listen.
    ok(`${label}: the HUD header is on screen`, m.headerShown.b <= m.viewH && m.headerShown.h > 0);
    ok(`${label}: the answer box is above the fold`, m.input.b <= m.viewH, `${m.input.b.toFixed(0)} vs ${m.viewH}`);
    ok(`${label}: GO is above the fold`, m.go.b <= m.viewH, `${m.go.b.toFixed(0)} vs ${m.viewH}`);
    ok(`${label}: Re-listen is above the fold`, m.relisten.b <= m.viewH, `${m.relisten.b.toFixed(0)} vs ${m.viewH}`);
    ok(`${label}: the bomb is fully on screen`, m.bomb.t >= -1 && m.bomb.b <= m.viewH + 1,
      `${m.bomb.t.toFixed(0)}..${m.bomb.b.toFixed(0)} in ${m.viewH}`);
    ok(`${label}: the fuse timer is fully on screen`, m.timebar.t >= -1 && m.timebar.b <= m.viewH + 1,
      `${m.timebar.t.toFixed(0)}..${m.timebar.b.toFixed(0)} in ${m.viewH}`);
    // Latest Moments is allowed to shrink to its header, and below 400px of
    // height to go away entirely — but never to sit off the bottom of the frame.
    if (m.feedToggle) {
      ok(`${label}: Latest Moments' header is above the fold`, m.feedToggle.b <= m.viewH + 1,
        `${m.feedToggle.b.toFixed(0)} vs ${m.viewH}`);
      ok(`${label}: …and its scrollback scrolls inside itself`, m.feedScrolls);
    }

    ok(`${label}: the board does not overlap the answer panel`, m.arena.b <= m.turnZone.t + 1,
      `board bottom ${m.arena.b.toFixed(0)} vs panel top ${m.turnZone.t.toFixed(0)}`);
    ok(`${label}: every player card is inside the panel`,
      m.cards.every((c) => c.l >= -1 && c.r <= m.viewW + 1 && c.t >= -1 && c.b <= m.viewH + 1),
      m.cards.filter((c) => c.l < -1 || c.r > m.viewW + 1 || c.t < -1 || c.b > m.viewH + 1)
        .map((c) => `[${c.l.toFixed(0)},${c.t.toFixed(0)},${c.r.toFixed(0)},${c.b.toFixed(0)}]`).join(" "));
    // Shrinking the board is the point; shrinking it into a dot is not. The
    // bomb stays a real share of it at every panel size.
    const share = m.bomb.h / m.arena.h;
    ok(`${label}: the bomb keeps its share of the board`, share > 0.28 && share < 0.75,
      `bomb ${m.bomb.h.toFixed(0)} / board ${m.arena.h.toFixed(0)} = ${share.toFixed(2)}`);
    ok(`${label}: no page errors`, errors.length === 0, errors.slice(0, 2).join(" | "));

    if (count === 6) {
      await page.screenshot({ path: path.join(SHOT_DIR, `panel-${p.w}x${p.h}.png`) }).catch(() => {});
    }
    await ctx.close();
  }
}

/* ------------------------------------------------------------------ *
 * 2. Latest Moments never moves the board
 * ------------------------------------------------------------------ *
 * The regression this guards: the board was sized as though the log were empty,
 * so the page grew by a message's height every time something happened — one
 * message was enough to put a scrollbar on a 1920x1080 window. Making the log
 * flexible fixes that, but a log that steals from the board instead would be
 * its own bug: the bomb and every card are sized off the board, so a board that
 * moves is a board that resizes the whole arena mid-round. It must hold still. */
console.log("\n— a busy match never resizes the board —");
for (const p of [{ w: 1920, h: 1080 }, { w: 1280, h: 720 }, { w: 940, h: 530 }]) {
  const label = `${p.w}x${p.h}`;
  const { ctx, page, errors } = await openActivity({ width: p.w, height: p.h }, 6);
  const heights = [];
  const record = async () => { await sleep(220); heights.push((await measure(page)).arena.h); };
  await record();                                             // empty log
  await server(page, "feed", { text: "Player1 spelled aardvark", cls: "good" });
  await record();                                             // one message
  for (let i = 0; i < 8; i++) await server(page, "feed", { text: `Player${i} spelled something long`, cls: "good" });
  await record();                                             // a full log
  const m = await measure(page);

  const drift = Math.max(...heights) - Math.min(...heights);
  ok(`${label}: the board is the same height empty, after 1 message, and after 9`,
    drift <= 1, `heights ${heights.map((h) => h.toFixed(0)).join(" → ")}`);
  ok(`${label}: the page still does not scroll with a full log`, m.pageH <= m.viewH + 1,
    `page ${m.pageH} vs viewport ${m.viewH}`);
  ok(`${label}: …and nothing is clipped`, m.colH <= m.colFit + 1, `column ${m.colH} vs ${m.colFit}`);
  ok(`${label}: no page errors`, errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

/* ------------------------------------------------------------------ *
 * 3. resizing the Discord window, live, mid-match
 * ------------------------------------------------------------------ *
 * A player drags the Discord window, pops the Activity out, or rotates a phone
 * — all of it happens while the bomb is ticking, and every step has to land on
 * a screen that still fits. One page, resized, rather than a fresh page per
 * size: this is the path where a stale --board-h or an unobserved arena shows
 * up, and neither section above would catch it. */
console.log("\n— resizing the panel mid-match —");
{
  const { ctx, page, errors } = await openActivity({ width: 1280, height: 720 }, 6);
  for (let i = 0; i < 5; i++) await server(page, "feed", { text: `Player${i} spelled something`, cls: "good" });

  const STEPS = [
    [1280, 720], [1100, 640], [980, 560], [900, 500], [820, 470], [760, 430],
    [700, 412], [900, 500], [1280, 720], [1600, 900], [640, 900], [420, 700],
  ];
  let worstOverflow = 0, offscreen = "", overlap = "";
  for (const [width, height] of STEPS) {
    await page.setViewportSize({ width, height });
    await sleep(420); // the arena's ResizeObserver reseats the cards on a rAF
    const m = await measure(page);
    worstOverflow = Math.max(worstOverflow, m.colH - m.colFit, m.pageH - m.viewH);
    if (m.input.b > m.viewH || m.relisten.b > m.viewH) offscreen += ` ${width}x${height}`;
    if (m.arena.b > m.turnZone.t + 1) overlap += ` ${width}x${height}`;
  }
  ok("no step of the resize overflows the frame", worstOverflow <= 1, `worst ${worstOverflow.toFixed(0)}px`);
  ok("the answer box and Re-listen stay on screen at every step", offscreen === "", offscreen.trim());
  ok("the board never lands on top of the answer panel", overlap === "", overlap.trim());
  ok("no page errors while resizing", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

await browser.close();
srv.kill();

console.log(`\n${fail ? "✗" : "✓"} discord-fit: ${pass} passed, ${fail} failed`);
if (fail) { console.log(fails.map((f) => "  · " + f).join("\n")); process.exit(1); }
