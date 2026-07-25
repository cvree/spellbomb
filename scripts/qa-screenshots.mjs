// One-off visual QA: screenshots the shop + chest-opening cinematic against
// two REAL running server.js instances (before/after this redesign), across
// desktop/tablet/phone. Not part of the regular test suite — run manually:
//   BEFORE_PORT=8811 AFTER_PORT=8812 node scripts/qa-screenshots.mjs
import { chromium, devices } from "playwright";
import { setTimeout as sleep } from "node:timers/promises";
import fs from "node:fs";

const EXE = process.env.QA_CHROMIUM || (() => { try { return chromium.executablePath(); } catch { return undefined; } })();
const BEFORE = "http://localhost:" + (process.env.BEFORE_PORT || 8811);
const AFTER = "http://localhost:" + (process.env.AFTER_PORT || 8812);
const OUT = process.env.OUT_DIR || "/tmp/spellbomb-shots";
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ executablePath: EXE, args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--mute-audio"] });

async function freshPage(opts = {}) {
  const ctx = await browser.newContext({ ...(opts.device || {}), ...(opts.viewport ? { viewport: opts.viewport } : {}) });
  const page = await ctx.newPage();
  await ctx.addInitScript(() => { try { localStorage.setItem("spellbomb_tutorial_seen", "1"); localStorage.setItem("spellbomb_sound_armed", "1"); } catch {} });
  return { ctx, page };
}
async function dismissGates(page) {
  await page.evaluate(() => {
    for (const id of ["tutorialGate", "soundGate", "reconnectOverlay"]) {
      const el = document.getElementById(id);
      if (el) { el.classList.remove("show"); el.style.display = "none"; }
    }
  }).catch(() => {});
}
async function gotoShop(page, base) {
  await page.goto(base + "/", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => typeof PROFILE !== "undefined" && (PROFILE || typeof socket !== "undefined"), null, { timeout: 8000 }).catch(() => {});
  await sleep(600);
  await dismissGates(page);
  await page.click('[data-nav="shop"]').catch(() => {});
  await page.waitForSelector("#screen-shop.active", { timeout: 8000 }).catch(() => {});
  await sleep(400);
}

async function shootShop(label, base, viewport) {
  const { ctx, page } = await freshPage(viewport);
  await gotoShop(page, base);
  await page.screenshot({ path: `${OUT}/${label}-shop-featured.png`, fullPage: true });
  await page.click('#shopTabs [data-tab="chests"]').catch(() => {});
  await sleep(400);
  await page.screenshot({ path: `${OUT}/${label}-shop-chests.png`, fullPage: true });
  await ctx.close();
}

async function goRich(page) {
  // Directly grant gold server-side via the ALLOW_TEST_CHEATS "rich" name
  // (see server.js), bypassing the (hidden, off-screen-once-in-shop)
  // #nameInput entirely so this works no matter which screen is active.
  // `socket` and `PROFILE` are top-level `let`/`const` in game.js — visible
  // as globals to page.evaluate's injected function (same realm, shared
  // global lexical scope) but NOT as window.socket/window.PROFILE, since
  // classic-script top-level let/const never become window properties.
  await page.evaluate(() => new Promise(res => {
    socket.once("profile_data", () => res());
    socket.emit("profile_hello", { name: "rich", avatar: "🧙" });
    setTimeout(res, 1500); // don't hang forever if the event name differs
  }));
  await sleep(400);
}

async function shootOpening(label, base) {
  const { ctx, page } = await freshPage({ viewport: { width: 1280, height: 900 } });
  page.on("dialog", d => d.accept().catch(() => {}));
  try {
    await gotoShop(page, base);
    await goRich(page);
    const diag = await page.evaluate(() => ({
      activeScreen: document.querySelector(".screen.active")?.id,
      shopTabsVisible: !!document.getElementById("shopTabs") && getComputedStyle(document.getElementById("shopTabs")).display !== "none",
      coins: (typeof PROFILE !== "undefined" && PROFILE) ? PROFILE.coins : "no-profile"
    }));
    console.log(`${label}: diag`, JSON.stringify(diag));
    await page.screenshot({ path: `${OUT}/${label}-DEBUG-pre-chests-click.png` });
    await page.click('#shopTabs [data-tab="chests"]', { timeout: 10000 });
    await sleep(400);
    const coins = await page.evaluate(() => (typeof PROFILE !== "undefined" && PROFILE) ? PROFILE.coins : -1);
    console.log(`${label}: coins after rich cheat = ${coins}`);
    const buy = await page.$('.chest-card[data-chest="golden"] [data-buychest]');
    if (buy) { await buy.click({ timeout: 5000 }); await sleep(500); }
    await page.click('#shopTabs [data-tab="chests"]', { timeout: 5000 });
    await sleep(300);
    const openBtn = await page.$('.chest-card[data-chest="golden"] [data-open]');
    if (!openBtn) { console.log(`${label}: no openable golden chest found — skipping cinematic shots`); await ctx.close(); return; }
    await openBtn.click({ timeout: 5000 });
    await page.waitForSelector("#chestStage:not([hidden])", { timeout: 8000 });
    await sleep(500);
    await page.screenshot({ path: `${OUT}/${label}-chest-charging.png` });
    const skip = await page.$("#chestSkip"); // only exists pre-redesign
    if (skip) { await skip.click(); }
    else { for (let i = 0; i < 8; i++) { await page.dispatchEvent("#chestArt", "pointerdown").catch(() => {}); await sleep(150); } }
    await page.waitForSelector(".rw-card", { timeout: 8000 });
    await sleep(1200);
    await page.screenshot({ path: `${OUT}/${label}-chest-reveal.png` });
  } catch (e) {
    console.log(`${label}: opening-cinematic screenshots skipped (${e.message.split("\n")[0]})`);
  }
  await ctx.close();
}

const desktop = { viewport: { width: 1440, height: 960 } };
const tablet = { viewport: { width: 834, height: 1112 } };
const phone = { device: devices["iPhone 13"] };

await shootShop("before-desktop", BEFORE, desktop);
await shootShop("after-desktop", AFTER, desktop);
await shootShop("before-tablet", BEFORE, tablet);
await shootShop("after-tablet", AFTER, tablet);
await shootShop("before-phone", BEFORE, phone);
await shootShop("after-phone", AFTER, phone);
await shootOpening("before", BEFORE);
await shootOpening("after", AFTER);

await browser.close();
console.log("Screenshots written to " + OUT);
