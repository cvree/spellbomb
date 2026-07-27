// Arena top-center exclusion zone QA. Drives the REAL served client (public/index.html,
// public/js/game.js, public/css/style.css) through Playwright with a stubbed socket
// (test/qa-serve.js), for every supported player count, at several viewport widths.
//
// The rule under test: a player card (name, badge, hearts, glow, arrow, frame — the
// WHOLE bounding box) may never sit in the top-center corridor above the bomb and the
// centered typing preview. This is checked two ways per scene:
//   1. against a generous, implementation-independent corridor rectangle built purely
//      from measured arena + card geometry (no game.js internals involved), and
//   2. directly against the real typing-preview bubble's bounding box, forced visible,
//      for a literal "did a card graze the live typing text" check.
// A screenshot of the arena is saved per scene as visual evidence.
//
// Run:  npm run test:arena
//   Requires Playwright + a Chromium build. Point QA_CHROMIUM at a chromium/headless_shell
//   binary, or rely on Playwright's bundled one. Optional: QA_PORT (default 8100).

import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXE = process.env.QA_CHROMIUM || (() => { try { return chromium.executablePath(); } catch { return undefined; } })();
const PORT = process.env.QA_PORT || 8100;
const BASE = "http://localhost:" + PORT;
const SHOT_DIR = path.join(__dirname, "screenshots", "arena-layout");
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

const VIEWPORTS = [
  { name: "desktop", width: 1280, height: 900 },
  { name: "tablet", width: 700, height: 850 },
  { name: "mobile", width: 390, height: 844 },
  { name: "narrow", width: 320, height: 680 }, // smallest realistic phone width
];
const PLAYER_COUNTS = [1, 2, 3, 4, 5, 6, 7, 8, 10];

const rectsOverlap = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

async function sceneFor(viewport, count) {
  const ctx = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(BASE + "/", { waitUntil: "load" });
  await sleep(80);
  await page.evaluate(() => { const b = document.getElementById("tutorialGotIt"); if (b && document.getElementById("tutorialGate")?.classList.contains("show")) b.click(); });

  await server(page, "joined", { code: "ABCD", you: "p0", host: true });
  const players = Array.from({ length: count }, (_, i) => ({
    id: "p" + i, name: "Player" + i, avatar: "av_bomb_bob", color: "#ffb703",
    hearts: 3, alive: true, connected: true,
  }));
  const room = {
    code: "ABCD", hostId: "p0", running: true, round: 1, tier: "Medium", holder: "p0",
    settings: { hearts: 3, turnStyle: "passed", streamerMode: false },
    spectatorCount: 0, spectators: [], players,
  };
  await server(page, "room_update", room);
  await server(page, "turn_start", { playerId: "p0", name: "Player0", wordLength: 7, tier: "Medium", round: 1, turnTime: 10, boss: false });
  await server(page, "word_hint", { length: 7 });
  await server(page, "typing_open", { deadline: Date.now() + 10000, playerId: "p0", everyone: false });
  // Force the centered typing preview visible — the exact scenario a top-center
  // card used to visually collide with.
  await server(page, "typing_preview", { playerId: "p0", name: "Player0", text: "spellin" });
  await sleep(60);
  await page.evaluate(() => { const b = document.getElementById("soundGateBtn"); if (b && document.getElementById("soundGate").classList.contains("show")) b.click(); });
  // Let arrangeArena's rAF fire and the .45s card left/top transition settle.
  await sleep(700);

  const data = await page.evaluate(() => {
    const rect = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
    const arena = document.getElementById("arena");
    const bubble = document.getElementById("typingBubble");
    const cards = [...document.querySelectorAll("#playerCards .pcard")].map((c) => ({ id: c.id, rect: rect(c) }));
    return {
      arena: rect(arena),
      bubbleShown: bubble.classList.contains("show"),
      bubble: rect(bubble),
      cards,
    };
  });

  const shotPath = path.join(SHOT_DIR, `${viewport.name}-${count}p.png`);
  await page.locator("#arena").screenshot({ path: shotPath }).catch(() => {});

  await ctx.close();
  return { data, errors, shotPath };
}

for (const viewport of VIEWPORTS) {
  console.log(`\n── viewport: ${viewport.name} (${viewport.width}x${viewport.height}) ──`);
  for (const count of PLAYER_COUNTS) {
    const { data, errors, shotPath } = await sceneFor(viewport, count);
    const label = `${viewport.name}/${count}p`;

    ok(`${label}: no fatal JS errors`, errors.length === 0, errors.slice(0, 2).join(" | "));
    ok(`${label}: all ${count} player cards rendered`, data.cards.length === count, `got ${data.cards.length}`);

    // Implementation-independent corridor: a card-width-plus-margin strip
    // ("a complete player card plus safe spacing", per spec) centered on the
    // arena, spanning from its top edge down to its vertical middle (where
    // the bomb sits).
    const cardW = data.cards[0] ? data.cards[0].rect.width : 0;
    const SAFE_SPACING = 24;
    const cx = data.arena.left + data.arena.width / 2;
    const corridor = {
      left: cx - (cardW / 2 + SAFE_SPACING), right: cx + (cardW / 2 + SAFE_SPACING),
      top: data.arena.top, bottom: data.arena.top + data.arena.height / 2,
    };
    // Overlap is checked against the card's FULL bounding box (left/right/top/bottom),
    // not just its center point — a nearly-centered card whose box merely brushes the
    // corridor still fails this, per the spec.
    const offenders = data.cards.filter((c) => rectsOverlap(c.rect, corridor));
    ok(`${label}: top-center corridor stays empty (full bounding-box check)`, offenders.length === 0,
      offenders.map((o) => o.id).join(","));

    // Below 720px the app's own CSS deliberately moves the typing bubble to sit
    // BELOW the bomb instead of above it (out of the way of the on-screen
    // keyboard / turn panel) — a pre-existing, unrelated layout choice. Only
    // enforce the live-bubble check while it's actually in its "above the bomb"
    // position, which is the scenario this fix targets.
    const bubbleAboveBomb = data.bubbleShown && data.bubble.bottom <= data.arena.top + data.arena.height / 2;
    if (bubbleAboveBomb) {
      const bubbleHits = data.cards.filter((c) => rectsOverlap(c.rect, data.bubble));
      ok(`${label}: no card overlaps the live typing preview bubble`, bubbleHits.length === 0,
        bubbleHits.map((o) => o.id).join(","));
    }

    if (fs.existsSync(shotPath)) console.log(`    📷 ${path.relative(process.cwd(), shotPath)}`);
  }
}

await browser.close();
srv.kill();
console.log("\n" + "=".repeat(48));
console.log(`RESULT: ${pass} passed, ${fail} failed`);
if (fail) { console.log("\nFailures:"); fails.forEach((f) => console.log("  - " + f)); }
process.exit(fail ? 1 : 0);
