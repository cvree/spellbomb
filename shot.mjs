import { chromium } from "playwright";
import { spawn } from "child_process";
import fs from "fs";
const OUT = process.env.OUT || "/tmp/claude-0/-home-user-spellbomb/15cb58cf-80a4-5df6-aa57-6a557fe83776/scratchpad/shots";
fs.mkdirSync(OUT, { recursive: true });
const PORT = 8123;
const srv = spawn("node", ["test/qa-serve.js"], { env: { ...process.env, QA_PORT: String(PORT) }, stdio: ["ignore","pipe","pipe"] });
await new Promise(r => srv.stdout.once("data", r));
const b = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium", args:["--no-sandbox","--disable-gpu","--disable-dev-shm-usage","--mute-audio"] });

const VIEWS = {
  desktop:  { width: 1440, height: 900 },
  laptop:   { width: 1280, height: 800 },
  narrow:   { width: 1024, height: 720 },
  discord:  { width: 730,  height: 560 },   // Discord focused
  compact:  { width: 480,  height: 640 },   // Discord compact
  phone:    { width: 360,  height: 740 },   // modal Android
  landscape:{ width: 740,  height: 360 },
};
const SCREENS = ["home","lobby","game","over","daily","leaderboard","shop","profile","settings"];

for (const [vn, vp] of Object.entries(VIEWS)) {
  const ctx = await b.newContext({ viewport: vp, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  const errs = [];
  p.on("pageerror", e => errs.push(String(e).slice(0,160)));
  await p.addInitScript(() => { try { localStorage.setItem("spellbomb_seen_tutorial","1"); localStorage.setItem("spellbomb_name","Wordsmith"); } catch(e){} });
  await p.goto(`http://localhost:${PORT}/`, { waitUntil: "domcontentloaded" });
  await p.waitForTimeout(1200);
  // dismiss any blocking overlay so the real screens are visible
  await p.evaluate(() => document.querySelectorAll(".block-overlay.show").forEach(e => e.classList.remove("show")));
  await p.waitForTimeout(200);
  for (const s of SCREENS) {
    await p.evaluate(n => { try { window.showScreen ? window.showScreen(n) : showScreen(n); } catch(e){} }, s);
    await p.evaluate(() => document.querySelectorAll(".block-overlay.show").forEach(e => e.classList.remove("show")));
    await p.waitForTimeout(350);
    // measure horizontal overflow of the document
    const over = await p.evaluate(() => Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth));
    await p.screenshot({ path: `${OUT}/${vn}-${s}.png` });
    if (over > 0) console.log(`OVERFLOW ${vn}/${s}: +${over}px`);
  }
  if (errs.length) console.log(`JS ERRORS ${vn}:`, errs.slice(0,3));
  await ctx.close();
}
await b.close(); srv.kill();
console.log("shots written to", OUT);
