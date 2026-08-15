// Gameplay board QA: the fuse stays welded to the bomb, and the whole gameplay
// screen fits the viewport at 100% browser zoom.
//
// Drives the REAL served client (public/index.html, public/js/game.js,
// public/css/style.css) through Playwright with the stubbed socket from
// test/qa-serve.js — the same rig test/arena-layout.test.mjs uses.
//
// What is under test, and why each check exists:
//
//   1. FUSE ANCHORING. .bomb-fuse is a zero-size element, so its bounding rect
//      IS its transform-origin — the exact point the wick pivots around. That
//      point must land on the bomb cap's mouth at every bomb size, under every
//      bomb-wrap animation, at every burn level, and after a resize. The old
//      rig pinned the wick in literal pixels while the body and cap scaled with
//      `vw`, so the flame floated up to 75px clear of the bomb; this is the
//      regression guard for that.
//
//   2. VIEWPORT FIT. 100% browser zoom is the canonical layout, so the checks
//      are run at the CSS viewport a real browser reports at 90 / 100 / 110%
//      zoom on 1366x768, 1920x1080 and 2560x1440. Nothing may overflow
//      horizontally, the input row must stay above the fold, and the arena must
//      not collide with the panel below it.
//
// Run:  npm run test:board
//   Requires Playwright + a Chromium build. Point QA_CHROMIUM at a chromium
//   binary, or rely on Playwright's bundled one. Optional: QA_PORT (default 8101).

import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXE = process.env.QA_CHROMIUM || (() => { try { return chromium.executablePath(); } catch { return undefined; } })();
const PORT = process.env.QA_PORT || 8101;
const BASE = "http://localhost:" + PORT;
const SHOT_DIR = path.join(__dirname, "screenshots", "board-fit");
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

/** A live gameplay screen with `count` players, the bomb held by p0. */
async function openGame(viewport, count = 6) {
  const ctx = await browser.newContext({ viewport });
  await ctx.addInitScript(() => {
    // The tutorial is a modal gate over the whole screen; it is not what is
    // under test and a returning player never sees it.
    localStorage.setItem("spellbomb_tutorial_seen", "1");
    localStorage.setItem("spellbomb_name", "Player0");
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(BASE + "/", { waitUntil: "load" });
  await sleep(120);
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
  await sleep(700); // let arrangeArena's rAF and the card transition settle
  return { ctx, page, errors };
}

/* ------------------------------------------------------------------ *
 * 1. the fuse is welded to the bomb
 * ------------------------------------------------------------------ */

/** Where the wick's pivot actually landed, relative to the cap it must sit in.
    .bomb-fuse is zero-size, so its rect is its transform-origin exactly. */
const probeAnchor = (page) => page.evaluate(() => {
  const fuse = document.getElementById("bombFuse");
  const cap = document.querySelector(".bomb-cap");
  const body = document.querySelector(".bomb-body");
  const line = document.getElementById("fuseLine");
  const tip = document.getElementById("fuseTip");
  if (!fuse || !cap || !body) return null;
  const f = fuse.getBoundingClientRect();
  const c = cap.getBoundingClientRect();
  const b = body.getBoundingClientRect();
  const l = line.getBoundingClientRect();
  const t = tip.getBoundingClientRect();
  return {
    // the anchor's offset from the cap's top-centre, normalised by bomb size so
    // the tolerance is a fraction of the bomb rather than a raw pixel count
    dx: (f.left + f.width / 2) - (c.left + c.width / 2),
    dy: (f.top + f.height / 2) - c.top,
    capH: c.height, bombD: b.width,
    // the flame's carriage must sit on the far end of the wick, not somewhere
    // else entirely: their distance from the anchor should agree
    tipFromAnchor: Math.hypot(t.left - f.left, t.top - f.top),
    // the wick's LAID-OUT length (offsetWidth is pre-transform, so it is
    // exactly --fuse-len x --fuse-burn; its rotated bounding box is not)
    wick: line.offsetWidth,
    burn: parseFloat(getComputedStyle(document.getElementById("bombWrap")).getPropertyValue("--fuse-burn")),
  };
});

console.log("\n— fuse anchoring —");
{
  const { ctx, page, errors } = await openGame({ width: 1440, height: 900 });

  // (a) every bomb size the responsive system can produce
  for (const vp of [{ width: 1280, height: 720 }, { width: 1440, height: 900 },
                    { width: 1920, height: 1080 }, { width: 2560, height: 1400 },
                    { width: 900, height: 780 }, { width: 760, height: 700 }]) {
    await page.setViewportSize(vp);
    await sleep(260);
    const a = await probeAnchor(page);
    ok(`anchor sits in the cap at ${vp.width}x${vp.height}`,
      Math.abs(a.dx) <= Math.max(1.5, a.bombD * 0.02) && a.dy >= -a.capH && a.dy <= a.capH * 1.6,
      `dx=${a.dx.toFixed(2)} dy=${a.dy.toFixed(2)} capH=${a.capH.toFixed(1)} bombD=${a.bombD.toFixed(1)}`);
    ok(`wick scales with the bomb at ${vp.width}x${vp.height}`,
      a.wick > a.bombD * 0.3 && a.wick < a.bombD * 0.9,
      `wick=${a.wick.toFixed(1)} bombD=${a.bombD.toFixed(1)}`);
  }

  // (b) every wrap animation. The fuse is a plain child of .bomb-wrap, so a
  //     transform on the wrap must carry it along rather than leave it behind.
  await page.setViewportSize({ width: 1600, height: 950 });
  await sleep(200);
  for (const cls of ["panic", "pass-pop", "success-pop", "explode-pop"]) {
    await page.evaluate((c) => {
      const w = document.getElementById("bombWrap");
      w.className = "bomb-wrap " + c;
    }, cls);
    await sleep(90); // land mid-animation on purpose
    const a = await probeAnchor(page);
    ok(`anchor holds mid-"${cls}"`,
      Math.abs(a.dx) <= Math.max(1.5, a.bombD * 0.03) && a.dy >= -a.capH * 1.2 && a.dy <= a.capH * 1.8,
      `dx=${a.dx.toFixed(2)} dy=${a.dy.toFixed(2)} capH=${a.capH.toFixed(1)}`);
  }
  // explode-pop must snuff the wick entirely, wherever the last broadcast left it
  await page.evaluate(() => {
    const w = document.getElementById("bombWrap");
    w.style.setProperty("--fuse-burn", "0.8");
    w.className = "bomb-wrap explode-pop";
  });
  await sleep(120);
  {
    const a = await probeAnchor(page);
    ok("explode-pop snuffs the wick despite a live inline burn",
      a.burn === 0 && a.wick < 2 && a.tipFromAnchor < 2,
      `burn=${a.burn} wick=${a.wick.toFixed(2)} tip=${a.tipFromAnchor.toFixed(2)}`);
  }

  // (c) the burn itself: the wick shortens and the flame rides down with it.
  //     `frac` on the wire is the ELAPSED share of the turn, so it counts UP
  //     while the wick counts down (see the "fuse" handler in game.js).
  await page.evaluate(() => {
    const w = document.getElementById("bombWrap");
    w.className = "bomb-wrap";
    w.style.removeProperty("--fuse-burn");
  });
  await server(page, "typing_open", { deadline: Date.now() + 600000, playerId: "p0", everyone: false });
  let prevWick = Infinity, prevTip = Infinity, monotonic = true, tipOnWick = true;
  for (const frac of [0, 0.25, 0.5, 0.75, 0.95]) {
    await server(page, "fuse", { frac, seconds: Math.round((1 - frac) * 10), label: "x", warn: frac > 0.7 });
    await sleep(140);
    const a = await probeAnchor(page);
    if (a.wick > prevWick - 0.5) monotonic = false;
    if (Math.abs(a.tipFromAnchor - a.wick) > Math.max(2, a.bombD * 0.03)) tipOnWick = false;
    prevWick = a.wick; prevTip = a.tipFromAnchor;
  }
  ok("the wick burns down monotonically as the fuse runs out", monotonic);
  ok("the flame stays on the end of the wick at every burn level", tipOnWick,
    `last tip=${prevTip.toFixed(1)} wick=${prevWick.toFixed(1)}`);

  // (d) fuse-low (panic) is a colour/size change, not a reposition
  await server(page, "fuse", { frac: 0.92, seconds: 1, label: "1s", warn: true });
  await sleep(200);
  {
    const a = await probeAnchor(page);
    ok("fuse-low state does not move the anchor",
      Math.abs(a.dx) <= Math.max(1.5, a.bombD * 0.03) && a.dy >= -a.capH && a.dy <= a.capH * 1.6,
      `dx=${a.dx.toFixed(2)} dy=${a.dy.toFixed(2)}`);
  }

  // (e) every bomb skin. A skin repaints the body/cap/wick; it must not move
  //     any of them, or the fuse detaches for whoever equipped it.
  const skins = await page.evaluate(() => (window.COS && window.COS.bombKeys ? window.COS.bombKeys() : []));
  await server(page, "fuse", { frac: 0.4, seconds: 6, label: "6s", warn: false });
  await sleep(150);
  let skinDrift = 0, worstSkin = "";
  for (const key of (skins.length ? skins : ["gold", "disco", "nova"])) {
    await page.evaluate((k) => {
      const w = document.getElementById("bombWrap");
      w.className = "bomb-wrap bombskin-" + k;
    }, key);
    await sleep(40);
    const a = await probeAnchor(page);
    const drift = Math.max(Math.abs(a.dx), Math.max(0, a.dy - a.capH * 1.6), Math.max(0, -a.capH - a.dy));
    if (drift > skinDrift) { skinDrift = drift; worstSkin = key; }
  }
  ok(`the anchor holds under all ${skins.length || 3} bomb skins`, skinDrift <= 1.5,
    `worst drift ${skinDrift.toFixed(2)}px on "${worstSkin}"`);

  await page.evaluate(() => { document.getElementById("bombWrap").className = "bomb-wrap"; });
  await page.locator("#bombCenter").screenshot({ path: path.join(SHOT_DIR, "bomb-fuse.png") }).catch(() => {});
  ok("no page errors while exercising the fuse", errors.length === 0, errors.join(" | "));
  await ctx.close();
}

/* ------------------------------------------------------------------ *
 * 2. the gameplay screen fits the viewport
 * ------------------------------------------------------------------ */

// A real browser at zoom z on a WxH screen reports a CSS viewport of
// (W/z) x ((H - browser chrome)/z). ~118px of chrome is a tabstrip + omnibox.
const CHROME_PX = 118;
const SCREENS = [
  { name: "1366x768", w: 1366, h: 768 },
  { name: "1920x1080", w: 1920, h: 1080 },
  { name: "2560x1440", w: 2560, h: 1440 },
];
const ZOOMS = [0.9, 1.0, 1.1];

console.log("\n— gameplay viewport fit —");
for (const s of SCREENS) {
  for (const z of ZOOMS) {
    const label = `${s.name} @ ${Math.round(z * 100)}%`;
    const viewport = { width: Math.round(s.w / z), height: Math.round((s.h - CHROME_PX) / z) };
    const { ctx, page, errors } = await openGame(viewport, 8);

    const m = await page.evaluate(() => {
      const R = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }; };
      const d = document.documentElement;
      return {
        scrollW: d.scrollWidth, clientW: d.clientWidth,
        scrollH: d.scrollHeight, clientH: d.clientHeight,
        arena: R(document.getElementById("arena")),
        bomb: R(document.getElementById("bombWrap")),
        answerRow: R(document.querySelector(".answer-row")),
        turnZone: R(document.querySelector(".turn-zone")),
        cards: [...document.querySelectorAll("#playerCards .pcard")].map(R),
      };
    });

    ok(`${label}: no horizontal overflow`, m.scrollW <= m.clientW + 1,
      `scrollWidth ${m.scrollW} vs clientWidth ${m.clientW}`);
    ok(`${label}: the whole screen fits without scrolling`, m.scrollH <= m.clientH + 1,
      `page ${m.scrollH} vs viewport ${m.clientH}`);
    ok(`${label}: the input row is above the fold`, m.answerRow.b <= m.clientH,
      `input bottom ${m.answerRow.b.toFixed(0)} vs viewport ${m.clientH}`);
    ok(`${label}: the board does not overlap the input panel`, m.arena.b <= m.turnZone.t + 1,
      `arena bottom ${m.arena.b.toFixed(0)} vs panel top ${m.turnZone.t.toFixed(0)}`);
    ok(`${label}: the board stays horizontally centred and on-screen`,
      m.arena.l >= -1 && m.arena.r <= m.clientW + 1 && Math.abs((m.arena.l + m.arena.r) / 2 - m.clientW / 2) < 2,
      `arena ${m.arena.l.toFixed(0)}..${m.arena.r.toFixed(0)} in ${m.clientW}`);
    ok(`${label}: every player card is inside the viewport`,
      m.cards.every((c) => c.l >= -1 && c.r <= m.clientW + 1 && c.t >= -1 && c.b <= m.clientH + 1),
      m.cards.filter((c) => c.l < -1 || c.r > m.clientW + 1 || c.t < -1 || c.b > m.clientH + 1)
        .map((c) => `[${c.l.toFixed(0)},${c.t.toFixed(0)},${c.r.toFixed(0)},${c.b.toFixed(0)}]`).join(" "));
    // The bomb is the focal point: it must stay a meaningful share of the board
    // at every size, which is what sizing it off the board (not off `vw`) buys.
    const share = m.bomb.h / m.arena.h;
    ok(`${label}: the bomb keeps its share of the board`, share > 0.28 && share < 0.72,
      `bomb ${m.bomb.h.toFixed(0)} / arena ${m.arena.h.toFixed(0)} = ${share.toFixed(2)}`);
    ok(`${label}: no page errors`, errors.length === 0, errors.join(" | "));

    await page.screenshot({ path: path.join(SHOT_DIR, `game-${s.name}-z${Math.round(z * 100)}.png`) }).catch(() => {});
    await ctx.close();
  }
}

await browser.close();
srv.kill();

console.log(`\n${fail ? "✗" : "✓"} board-fit: ${pass} passed, ${fail} failed`);
if (fail) { console.log(fails.map((f) => "  · " + f).join("\n")); process.exit(1); }
