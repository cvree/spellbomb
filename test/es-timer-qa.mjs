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

  // The host controls live in their own sheet now, not in a second lobby
  // column — open it before reaching for a segmented control inside it.
  await page.click("#openSettingsBtn");
  await page.waitForSelector("#settingsSheet:not([hidden])", { timeout: 5000 });
  await page.click('.seg[data-k="turnStyle"] button[data-v="everyone"]');
  await page.waitForTimeout(300);
  await page.click("#settingsDone");
  await page.waitForTimeout(120);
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

  // The bar, sampled across ONE round. Deliberately not a fixed number of
  // ticks: a round is as long as its word is hard, so a fixed window either
  // stops halfway down a long round or runs on into the next one — and the
  // next one legitimately resets the bar to full, which would look like the
  // countdown jumping backwards.
  //
  // Two stop conditions, both meaning "this round is over": the bar went UP
  // (es_round_start reset it for the round after this one), or it stopped
  // changing (typing_close froze the last frame at the bottom). The cap is
  // there so a genuinely frozen bar fails the assertions rather than hanging.
  const samples = await page.evaluate(async () => {
    const bar = document.getElementById("timeFill");
    const ring = document.getElementById("fuseRingArc");
    const read = () => parseFloat(bar.style.width) || 0;
    const out = [];
    let flat = 0;
    for (let i = 0; i < 150; i++) {                       // 30s cap
      const w = read();
      if (out.length && w > out[out.length - 1].w + 0.5) break;   // the next round began
      flat = out.length && w === out[out.length - 1].w ? flat + 1 : 0;
      out.push({ w, r: parseFloat(ring && ring.style.strokeDashoffset) || 0 });
      if (flat >= 4) break;                                        // frozen at the bottom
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
  // It settles a whisker above zero rather than on it: the round resolves at
  // the deadline and typing_close freezes the last frame that was painted.
  ok("…reaching the bottom by the end of the round", Math.min(...w) < 10, `lowest ${Math.min(...w)}%`);
  ok("…in small steps rather than jumps", distinct >= 10, `${distinct} distinct widths`);
  ok("…monotonically, never jumping back up", w.every((x, i) => i === 0 || x <= w[i - 1] + 0.5),
    "a bar that goes back up is a bar being repainted by something else");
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
