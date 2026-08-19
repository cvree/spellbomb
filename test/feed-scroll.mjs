// Latest Moments QA. The log keeps twenty moments and the open state is a real
// scroll box with the house scrollbar — this pins that, plus the two behaviours
// that make a scrollback usable: following the newest line stays pinned, and
// reading back holds its place.
//
// Run:  npm run test:feed
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

const EXE = process.env.QA_CHROMIUM || (() => { try { return chromium.executablePath(); } catch { return undefined; } })();
const PORT = process.env.QA_PORT || 8103;
const BASE = "http://localhost:" + PORT;

let pass = 0, fail = 0;
const fails = [];
function ok(name, cond, extra = "") {
  if (cond) { pass++; console.log("  ✓ " + name); }
  else { fail++; fails.push(name + (extra ? " — " + extra : "")); console.log("  ✗ " + name + (extra ? "  <<< " + extra : "")); }
}
function section(t) { console.log("\n── " + t + " ──"); }

const srv = spawn(process.execPath, ["test/qa-serve.js"], { env: { ...process.env, QA_PORT: String(PORT) }, stdio: "ignore" });
await sleep(700);
const browser = await chromium.launch({ executablePath: EXE });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", e => errors.push(e.message));
await ctx.addInitScript(() => {
  try {
    localStorage.setItem("spellbomb_tutorial_seen", "1");
    localStorage.setItem("spellbomb_sound_armed", "1");
  } catch (e) {}
});
await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
await page.waitForFunction(() => !!window.__mock && !!window.__mock.socket, null, { timeout: 8000 });
await page.evaluate(() => {
  for (const id of ["tutorialGate", "soundGate", "reconnectOverlay"]) {
    const el = document.getElementById(id);
    if (el) { el.classList.remove("show"); el.style.display = "none"; }
  }
  showScreen("game");
});
await sleep(200);

async function say(n, from = 0) {
  for (let i = 0; i < n; i++) {
    await page.evaluate(i => window.__mock.server("feed", {
      text: `Moment number ${i} — somebody spelled something worth remembering`,
      cls: i % 3 === 0 ? "good" : i % 3 === 1 ? "bad" : ""
    }), from + i);
    await sleep(12);
  }
}

section("the log remembers twenty moments");
await say(30);
const kept = await page.$$eval("#feed .msg", n => n.length);
ok("thirty moments arrive, twenty are kept", kept === 20, "kept=" + kept);
ok("…and the counter says so", (await page.textContent("#feedCount")).trim() === "20");

section("closed, it is ambient");
const ambient = await page.$$eval("#feed .msg", els =>
  els.filter(e => getComputedStyle(e).display !== "none").length);
ok("only the newest few show while it is closed", ambient === 3, "showing=" + ambient);

section("open, it is a scrollback");
await page.click("#feedToggle");
await sleep(320);
const open = await page.evaluate(() => {
  const f = document.getElementById("feed");
  const rows = [...f.querySelectorAll(".msg")].filter(e => getComputedStyle(e).display !== "none");
  return {
    shown: rows.length,
    grid: rows.every(r => getComputedStyle(r).display === "grid"),
    overflows: f.scrollHeight > f.clientHeight + 4,
    canScroll: getComputedStyle(f).overflowY === "auto",
    house: f.classList.contains("sb-scroll"),
    atNewest: f.scrollTop <= 4,
    reachable: f.scrollHeight - f.clientHeight > 40 && (() => {
      // Prove the scrollback is really reachable, not merely overflowing:
      // move to the end and check the position actually took.
      const was = f.scrollTop; f.scrollTop = f.scrollHeight;
      const moved = f.scrollTop > was + 40; f.scrollTop = was; return moved;
    })(),
    gutter: getComputedStyle(f).scrollbarGutter,
    // The house bar is 8px (see .sb-scroll). Chromium's own is 15, and an
    // overlay one takes no lane at all — so the lane's width is the one
    // measurement that proves whose scrollbar this is.
    lane: f.offsetWidth - f.clientWidth
  };
});
ok("every remembered moment is reachable", open.shown === 20, "shown=" + open.shown);
ok("…and the rows keep their badge/text grid", open.grid);
ok("…in a box that actually scrolls", open.overflows && open.canScroll, JSON.stringify(open));
ok("…and the oldest moment can actually be reached", open.reachable, JSON.stringify(open));
ok("…wearing the house scrollbar, not the operating system's", open.house && open.lane === 8,
  JSON.stringify({ house: open.house, lane: open.lane }));
ok("…reserving its gutter so text never jumps sideways", open.gutter === "stable");
ok("opening it lands on the newest moment", open.atNewest, JSON.stringify(open));

section("following the newest vs reading back");
await say(1, 100);
await sleep(120);
const stillPinned = await page.evaluate(() => document.getElementById("feed").scrollTop <= 4);
ok("a new moment keeps a follower pinned to the newest line", stillPinned);

// Scroll back through the log and make sure arriving moments do not drag the view.
await page.evaluate(() => { const f = document.getElementById("feed"); f.scrollTop = Math.round((f.scrollHeight - f.clientHeight) / 2); });
await sleep(80);
/* The line the reader is actually looking at: the topmost row INSIDE the box's
   own viewport. Sorting all twenty rows by y and taking the first would name
   the top of the whole list, which does not move when you scroll — and would
   have made this assertion pass without measuring anything. */
const readerLine = () => {
  const f = document.getElementById("feed");
  const fr = f.getBoundingClientRect();
  const rows = [...f.querySelectorAll(".msg")].filter(e => getComputedStyle(e).display !== "none");
  const inView = rows.map(r => ({ t: r.textContent, y: r.getBoundingClientRect().top }))
    .filter(r => r.y >= fr.top - 2 && r.y < fr.bottom)
    .sort((a, b) => a.y - b.y);
  return { scrollTop: f.scrollTop, top: inView[0] || null, offset: inView[0] ? inView[0].y - fr.top : 0 };
};
const before = await page.evaluate(readerLine);
await say(3, 200);
await sleep(160);
const after = await page.evaluate(readerLine);
ok("a moment arriving while reading back does not move the reader",
  !!before.top && !!after.top && after.top.t === before.top.t && Math.abs(after.offset - before.offset) <= 2,
  JSON.stringify({ before: before.top && before.top.t.slice(0, 34), after: after.top && after.top.t.slice(0, 34),
    dy: after.offset - before.offset }));

section("it still costs the board nothing");
const geom = await page.evaluate(() => {
  const d = document.documentElement;
  const s = document.getElementById("screen-game").getBoundingClientRect();
  const f = document.getElementById("feed").getBoundingClientRect();
  return {
    pageScroll: d.scrollHeight - d.clientHeight,
    screenH: Math.round(s.height), viewH: window.innerHeight,
    feedBottom: Math.round(f.bottom)
  };
});
ok("the game screen is still exactly one viewport", Math.abs(geom.screenH - geom.viewH) <= 1.5, JSON.stringify(geom));
ok("…and the page still does not scroll", geom.pageScroll <= 1, JSON.stringify(geom));
ok("…with the open log entirely on screen", geom.feedBottom <= geom.viewH + 1, JSON.stringify(geom));
ok("no page errors", errors.length === 0, errors.join(" | "));

await page.evaluate(() => { document.getElementById("feed").scrollTop = 0; });
await sleep(120);
await page.locator("#feedShell").screenshot({ path: "test/screenshots/feed-shell.png" }).catch(() => {});
await page.screenshot({ path: "test/screenshots/feed-open.png" });
await ctx.close();
await browser.close();
srv.kill();
console.log(`\n${pass} passed, ${fail} failed`);
if (fails.length) { console.log("\nFAILURES:"); fails.forEach(f => console.log("  · " + f)); }
process.exit(fail ? 1 : 0);
