// Everyone Spells countdown QA. Unlike the rest of the browser QA in here, this
// one drives the REAL server (server.js, on its own port) rather than a stubbed
// socket, because the whole bug was about two clocks disagreeing and a stub has
// only one clock.
//
// It creates a room, switches it to Everyone Spells, starts a round, and samples
// the shipped #timeFill / #fuseRingArc across it — three times, with the
// BROWSER's clock left alone, put five minutes behind the server, and put five
// minutes ahead. All three must count down.
//
// That skew is not a contrived edge case: it is what the bug WAS. Against the
// code before this test existed, the in-sync run passed and the two skewed runs
// produced a bar pinned at exactly 100% and exactly 0% for the entire round —
// "the timer bar does not visibly decrease", reproduced on demand. A unit test
// can prove the arithmetic; only this can prove the arithmetic is wired to the
// thing the player looks at.
//
// It also checks the Word Length Helper's default from the outside: a fresh
// browser profile must reach a live round with no letter count on the hint line
// and no letter slots above the box, while the round STATE is still there.
//
// Run:  npm run test:timer
//   Requires Playwright + a Chromium build. Point QA_CHROMIUM at a chromium
//   binary, or rely on Playwright's bundled one. Optional: QA_PORT (default 8120).

import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXE = process.env.QA_CHROMIUM || (() => { try { return chromium.executablePath(); } catch { return undefined; } })();
const PORT = process.env.QA_PORT || 8120;
const BASE = "http://127.0.0.1:" + PORT;

let pass = 0, fail = 0;
const fails = [];
function ok(name, cond, extra = "") {
  if (cond) { pass++; console.log("  ✓ " + name); }
  else { fail++; fails.push(name + (extra ? " — " + extra : "")); console.log("  ✗ " + name + (extra ? "  <<< " + extra : "")); }
}

const srv = spawn("node", [path.join(__dirname, "..", "server.js")], {
  env: { ...process.env, PORT: String(PORT) },
  stdio: ["ignore", "pipe", "pipe"],
});
srv.stderr.on("data", d => process.stderr.write("[server] " + d));
await new Promise(res => srv.stdout.once("data", res));
await sleep(400);

const browser = await chromium.launch({
  executablePath: EXE, timeout: 25000,
  args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--no-first-run",
    "--disable-component-update", "--disable-background-networking",
    "--disable-features=Translate,OptimizationHints", "--disable-sync",
    "--metrics-recording-only", "--mute-audio"],
});

/* One whole round, start to finish, in a fresh browser profile. */
async function playRound({ skewMinutes = 0 } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  if (skewMinutes) {
    // Shift the BROWSER's clock only — the server keeps real time. Everything
    // the client computes from Date.now() is now wrong by this much, which is
    // exactly the state a laptop back from sleep turns up in.
    await ctx.addInitScript(`(() => {
      const realNow = Date.now.bind(Date);
      const skew = ${skewMinutes} * 60 * 1000;
      Date.now = () => realNow() + skew;
    })();`);
  }
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(String(e)));

  await page.goto(BASE + "/", { waitUntil: "load" });
  await page.evaluate(() => {
    // Headless has no speech engine and no audio; neither is under test here.
    const t = document.getElementById("tutorSkip");
    if (t && document.getElementById("tutorialGate")?.classList.contains("show")) t.click();
    document.getElementById("soundGateBtn")?.click();
  });
  await page.fill("#nameInput", "Timer");
  await page.click("#createBtn");
  await page.waitForSelector("#screen-lobby.active", { timeout: 15000 });

  await page.click('.seg[data-k="turnStyle"] button[data-v="everyone"]');
  await page.waitForTimeout(300);
  await page.click('[data-bot="easy"]');            // a room of one cannot start
  await page.waitForFunction(() => !document.getElementById("startBtn").disabled, null, { timeout: 10000 });
  await page.click("#startBtn");

  await page.waitForFunction(
    () => document.getElementById("turnWho")?.textContent === "EVERYONE SPELLS",
    null, { timeout: 20000 });

  // What the player is told, at the moment they have to act on it.
  const told = await page.evaluate(() => ({
    hint: document.getElementById("wordHint").textContent,
    echo: document.getElementById("answerEcho").textContent,
    slots: document.querySelectorAll("#answerEcho .ae-cell").length,
  }));

  // The bar, sampled across the round.
  const samples = await page.evaluate(async () => {
    const bar = document.getElementById("timeFill");
    const ring = document.getElementById("fuseRingArc");
    const out = [];
    for (let i = 0; i < 26; i++) {
      out.push({
        w: parseFloat(bar.style.width) || 0,
        r: parseFloat(ring && ring.style.strokeDashoffset) || 0,
      });
      await new Promise(r => setTimeout(r, 200));
    }
    return out;
  });

  await ctx.close();
  return { samples, told, errors };
}

for (const skew of [0, -5, 5]) {
  const label = skew === 0 ? "clocks agree" : `browser clock ${skew > 0 ? "+" : ""}${skew} min off the server`;
  console.log("\n— " + label + " —");
  const { samples, told, errors } = await playRound({ skewMinutes: skew });
  const w = samples.map(s => s.w);
  const distinct = new Set(w).size;
  const travel = Math.max(...w) - Math.min(...w);
  const ringTravel = Math.max(...samples.map(s => s.r)) - Math.min(...samples.map(s => s.r));

  console.log("    " + w.map(x => x.toFixed(0)).join(" "));
  ok("the bar moves at all", distinct > 1, `${distinct} distinct widths across the round`);
  ok("…and moves the whole way, not a twitch", travel > 50, `travelled ${travel.toFixed(1)}%`);
  ok("…reaching the bottom by the end of the round", Math.min(...w) < 20, `lowest ${Math.min(...w)}%`);
  ok("…in small steps rather than jumps", distinct >= 10, `${distinct} distinct widths`);
  ok("the mobile ring winds down with it", ringTravel > 200, `wound ${ringTravel.toFixed(0)} of 515`);
  ok("nothing threw while it ran", errors.length === 0, errors.slice(0, 2).join(" | "));

  if (skew === 0) {
    // The helper's default, checked from a browser that has never been here.
    ok("a fresh browser is not told the word's length", !/letters/.test(told.hint), JSON.stringify(told.hint));
    ok("…and gets no letter slots either", told.slots === 0 && !told.echo.trim(), `${told.slots} slots`);
    ok("…while still being told what the round is doing", /not sent|answer in/.test(told.hint), JSON.stringify(told.hint));
  }
}

await browser.close();
srv.kill("SIGTERM");

console.log("\n================================================");
console.log(`RESULT: ${pass} passed, ${fail} failed`);
if (fail) { fails.forEach(f => console.log("  ✗ " + f)); process.exit(1); }
