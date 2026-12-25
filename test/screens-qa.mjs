// Screen-arrival QA for the served SpellBomb client. Drives the real client
// through Playwright against the stubbed socket (test/qa-serve.js) and asserts
// the thing the V11.9 pass is for: every screen arrives as ITSELF — its own
// scored cue, its own accent, its own wash of light — and none of it fires
// when the player has asked for reduced motion.
//
// Run:  npm run test:screens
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

const srv = spawn("node", [new URL("./qa-serve.js", import.meta.url).pathname],
  { env: { ...process.env, QA_PORT: String(PORT) }, stdio: ["ignore", "pipe", "pipe"] });
await new Promise(res => srv.stdout.once("data", res));
await sleep(150);

const browser = await chromium.launch({
  executablePath: EXE, timeout: 25000,
  args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--no-first-run",
    "--disable-component-update", "--disable-background-networking",
    "--disable-features=Translate,OptimizationHints", "--disable-sync",
    "--metrics-recording-only", "--mute-audio"],
});

/* Counts what the Web Audio graph actually builds, installed before any of
   the client's scripts run. It is the only way to tell a screen whose cue
   fires from one whose cue silently stopped. */
function countAudioNodes() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  window.__audio = { osc: 0, buf: 0, conv: 0 };
  for (const [fn, key] of [["createOscillator", "osc"], ["createBufferSource", "buf"], ["createConvolver", "conv"]]) {
    const orig = AC.prototype[fn];
    AC.prototype[fn] = function (...a) { window.__audio[key]++; return orig.apply(this, a); };
  }
}

const NAV = ["shop", "drops", "profile", "daily", "about", "settings", "leaderboard"];

async function open({ reduced = false } = {}) {
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    reducedMotion: reduced ? "reduce" : "no-preference"
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(String(e)));
  page.on("console", m => { if (m.type() === "error" && !/Failed to load resource|net::ERR|fonts\.g/.test(m.text())) errors.push("console:" + m.text()); });
  await page.addInitScript(countAudioNodes);
  await page.goto(BASE + "/", { waitUntil: "load" });
  await sleep(140);
  await page.evaluate(() => { const b = document.getElementById("tutorSkip"); if (b && document.getElementById("tutorialGate")?.classList.contains("show")) b.click(); });
  // one real click, so the AudioContext is unlocked exactly the way a player unlocks it
  await page.click("body", { position: { x: 5, y: 400 } });
  await sleep(60);
  return { ctx, page, errors };
}
const go = async (page, name) => { await page.evaluate(n => window.goNav(n), name); await sleep(220); };
const audio = page => page.evaluate(() => window.__audio || { osc: 0, buf: 0, conv: 0 });
// Voices are recordings (buffers) once the pack has loaded, oscillators before that.
const voices = a => a.osc + a.buf;
const accent = page => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--scr-accent").trim());

// ============================================================
section("1. Every screen makes its own sound");
{
  const { ctx, page, errors } = await open();
  const built = {};
  for (const name of NAV) {
    const before = await audio(page);
    await go(page, name);
    const after = await audio(page);
    built[name] = { osc: after.osc - before.osc, buf: after.buf - before.buf };
    ok(name + " arrives audibly", built[name].osc + built[name].buf > 0, JSON.stringify(built[name]));
  }
  ok("the shop's arrival is a bigger event than Settings'",
    voices(built.shop) > voices(built.settings), JSON.stringify({ shop: built.shop, settings: built.settings }));
  ok("the trophy room is the biggest arrival of all",
    voices(built.leaderboard) >= Math.max(...NAV.filter(n => n !== "leaderboard").map(n => voices(built[n]))),
    JSON.stringify(built));
  ok("no fatal JS errors walking the whole game", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

// ============================================================
section("2. Every screen has its own light");
{
  const { ctx, page, errors } = await open();
  const seen = new Map();
  for (const name of NAV.concat(["home"])) {
    await go(page, name === "home" ? "rooms" : name);
    const a = await accent(page);
    ok(name + " publishes an accent colour", /^#[0-9a-f]{6}$/i.test(a), a);
    if (a) (seen.get(a) || seen.set(a, []).get(a)).push(name);
  }
  ok("the accents are not all the same colour", seen.size >= 5, [...seen.keys()].join(" "));

  await go(page, "shop");
  const shopAccent = await accent(page);
  await go(page, "leaderboard");
  ok("walking to another screen changes the light", (await accent(page)) !== shopAccent);

  const bloom = await page.evaluate(() => {
    const el = document.querySelector(".screen-bloom");
    if (!el) return null;
    const cs = getComputedStyle(el);
    return { z: cs.zIndex, pe: cs.pointerEvents, tint: el.style.getPropertyValue("--bloom").trim() };
  });
  ok("an arrival bloom exists, behind the content and untouchable",
    !!bloom && bloom.z === "-1" && bloom.pe === "none", JSON.stringify(bloom));
  ok("…tinted by the room it is in", !!bloom && /^#[0-9a-f]{6}$/i.test(bloom.tint), bloom && bloom.tint);

  await go(page, "about");
  ok("the page header takes its light sweep on arrival",
    await page.evaluate(() => !!document.querySelector("#screen-about .page-head.sheen-run")));
  ok("no fatal JS errors", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

// ============================================================
section("3. The spotlight follows the cursor across every card wall");
{
  const { ctx, page, errors } = await open();
  for (const [name, sel] of [["shop", "#shopGrid"], ["leaderboard", "#lbList"], ["drops", "#rwPanels"], ["about", "#patchList"]]) {
    await go(page, name);
    /* The About page's update log starts well below the fold, so the surface
       has to be brought into view before a pointer can be put on it — a probe
       aimed at y=1082 on a 900px viewport tests nothing. */
    const box = await page.evaluate(s => {
      const el = document.querySelector(s);
      if (!el) return null;
      el.scrollIntoView({ block: "center", behavior: "auto" });
      const r = el.getBoundingClientRect();
      if (r.width < 10 || r.height < 10) return null;
      // Aim at the middle of the part that is ACTUALLY on screen: the update
      // log is 2,000px tall, so its own midpoint is nowhere near the viewport.
      const top = Math.max(0, r.top), bottom = Math.min(window.innerHeight, r.bottom);
      if (bottom - top < 20) return null;
      return { x: r.left + r.width / 2, y: (top + bottom) / 2 };
    }, sel);
    await sleep(120);
    if (!box) { ok(name + " exposes a lit surface", false, sel + " has no box"); continue; }
    await page.mouse.move(box.x, box.y);
    await page.mouse.move(box.x + 12, box.y + 8);
    await sleep(90);
    const lit = await page.evaluate(s => {
      const el = document.querySelector(s);
      return !!el && el.classList.contains("grid-lit") && !!el.style.getPropertyValue("--gx");
    }, sel);
    ok(name + "'s card wall lights under the cursor", lit, sel);
  }
  ok("no fatal JS errors", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

// ============================================================
section("4. Reduced motion turns the light off, not the game");
{
  const { ctx, page, errors } = await open({ reduced: true });
  await go(page, "shop");
  await go(page, "about");
  ok("no bloom is painted at all", await page.evaluate(() => {
    const el = document.querySelector(".screen-bloom");
    return !el || getComputedStyle(el).display === "none";
  }));
  ok("no header sweep runs", await page.evaluate(() => {
    const h = document.querySelector("#screen-about .page-head");
    return !h || !h.classList.contains("sheen-run");
  }));
  ok("the accent is STILL published — it is a colour, not an animation",
    /^#[0-9a-f]{6}$/i.test(await accent(page)), await accent(page));
  ok("…and the screen still made its sound", voices(await audio(page)) > 0);
  ok("no fatal JS errors under reduced motion", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

await browser.close();
srv.kill();
console.log(`\n${pass} passed, ${fail} failed`);
if (fail) { console.log("\nFailures:\n  - " + fails.join("\n  - ")); process.exit(1); }
