// QA suite for THE ULTRA CEREMONY — the beats that only the endgame chest
// ever spends, and the extra weight a high-rarity pull is given anywhere.
//
// Run:  npm run test:ultra
//   Requires Playwright + Chromium (QA_CHROMIUM or the bundled build).
//   QA_PORT default 8109.
//
// The design this pins is a SWITCH, not a dial. The four screen layers
// (flash/shock/vignette/atmosphere) are already scaled per tier, and every
// chest gets some of them. Everything checked below is different in kind:
//
//   1. AN ARRIVAL. An Ultra is named on a black screen, inside a letterbox,
//      before it is ever shown — and no other tier is.
//   2. THREE SEALS. The Ultra charge is a countdown of locks breaking, not a
//      bar filling. The pips and the hint agree with each other.
//   3. A SILENCE. The room stops dead before the lid — the one beat the
//      cinematic spends on nothing at all.
//   4. A RELEASE. The letterbox snaps back on the frame the lid leaves.
//   5. WEIGHT ON THE PULL. Epic and better are named across the screen and
//      the card is held alone while the word is up. That part is NOT
//      ultra-only: a legendary out of a Bronze still earns it.
//   6. It is all skippable, it is all cleaned up, and reduced motion keeps
//      the words while losing the motion.
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const E = require("../lib/economy.js");
const { EMOTES } = require("../lib/rules.js");

const EXE = process.env.QA_CHROMIUM || (() => { try { return chromium.executablePath(); } catch { return undefined; } })();
const PORT = process.env.QA_PORT || 8109;
const BASE = "http://localhost:" + PORT;

let pass = 0, fail = 0;
const fails = [];
function ok(name, cond, extra = "") {
  if (cond) { pass++; console.log("  ✓ " + name); }
  else { fail++; fails.push(name + (extra ? " — " + extra : "")); console.log("  ✗ " + name + (extra ? "  <<< " + extra : "")); }
}
function section(t) { console.log("\n── " + t + " ──"); }

const CATALOG = {
  avatars: E.AVATARS_CATALOG, frames: E.FRAMES_CATALOG, bombs: E.BOMBS_CATALOG,
  arrows: E.ARROWS_CATALOG, backgrounds: E.BACKGROUNDS_CATALOG, emotes: EMOTES
};
const ECONOMY = {
  rarities: E.RARITIES, rarityMeta: E.RARITY_META,
  chests: E.CHEST_IDS.map(id => E.chestInfo(id)),
  buyableChests: E.BUYABLE_CHEST_IDS, maxBuyQty: E.MAX_CHEST_PURCHASE_QTY,
  maxOpenBatch: E.MAX_CHEST_OPEN_BATCH, maxOpenSalvo: E.MAX_CHEST_OPEN_SALVO,
  duplicateGold: E.DUPLICATE_GOLD,
  pity: { epicAfter: E.PITY.epicAfter, newItemAfter: E.PITY.newItemAfter, epicEligible: E.PITY.epicEligible },
  milestones: E.COLLECTION_MILESTONES,
  antiFarm: { minMatchSeconds: 60, minRoomTurns: E.ANTI_FARM.minRoomTurns,
    botChestsPerDay: E.ANTI_FARM.botChestsPerDay, ultraChestsPerDay: E.ANTI_FARM.ultraChestsPerDay },
  matchChests: E.MATCH_CHESTS, dailyStreakMilestones: E.DAILY_STREAK_MILESTONES,
  dailyChestMinCorrect: E.DAILY_CHEST_MIN_CORRECT, gold: E.GOLD,
  featured: E.dailyFeaturedDeals(),
  acquisition: E.ALL_COSMETICS.reduce((m, c) => {
    m[c.id] = { rarity: c.rarity, pool: c.pool, price: c.price, chests: E.chestsContaining(c.id),
      label: E.acquisitionLabel(c.id), badge: E.sourceBadge(c.id) };
    return m;
  }, {})
};
function makeProfile(chests) {
  return {
    v: 2, econV: E.ECON_VERSION, id: "qa", name: "QA", coins: 120000, lp: 40,
    wins: 5, gamesPlayed: 20, bestStreak: 6, totalCorrect: 90, survivals: 8, eliminations: 12,
    owned: { avatars: ["av_bee"], frames: [], bombs: [], arrows: [], backgrounds: [], emotes: [] },
    botWins: { easy: 1, medium: 1, hard: 0 },
    equipped: { avatar: "av_bomb_bob", frame: "none", bomb: "classic", arrow: "classic", background: "none", emotes: [] },
    emoteState: { unlocked: [], equipped: [], max: 3 },
    chests,
    pity: { sinceEpic: 6, sinceNew: 2 }, pityStatus: E.pityStatus({ sinceEpic: 6, sinceNew: 2 }),
    collection: E.collectionStats([]),
    botChestBudget: { bronzeLeft: 8, ultraLeft: 2, bronzeMax: 8, ultraMax: 2 },
    chestStats: { earned: {}, opened: {} }, milestones: [],
    daily: { lastDate: null, startedDate: null, startedAt: 0, streak: 3, total: 9,
      bestDate: null, bestCorrect: 6, bestMs: 40000, todayCorrect: 0, todayMs: null, progress: null }
  };
}

const srv = spawn("node", [new URL("./qa-serve.js", import.meta.url).pathname],
  { env: { ...process.env, QA_PORT: String(PORT) }, stdio: ["ignore", "pipe", "pipe"] });
await new Promise(res => srv.stdout.once("data", res));
await sleep(150);

const browser = await chromium.launch({
  executablePath: EXE, timeout: 25000,
  args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--no-first-run", "--mute-audio"],
});

async function newPage(opts = {}) {
  const ctx = await browser.newContext({ viewport: opts.viewport || { width: 1280, height: 900 },
    reducedMotion: opts.reducedMotion });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(String(e && e.stack || e)));
  page.on("console", m => {
    if (m.type() !== "error") return;
    const t = m.text();
    if (!/Failed to load resource|net::ERR|status of 40|status of 50|fonts\.g/.test(t)) errors.push("console:" + t);
  });
  await page.goto(BASE + "/", { waitUntil: "load" });
  await sleep(120);
  await page.evaluate(() => {
    document.getElementById("tutorSkip")?.click();
    document.getElementById("soundGate")?.classList.remove("show");
  });
  return { ctx, page, errors };
}

/* Boot into the shop holding `chests`, then click the chest's own Open button.
   Nothing is drawn until the reply, so the caller decides what was rolled. */
async function boot(page, chests) {
  await page.evaluate(({ profile, catalog, economy }) => {
    window.__mock.server("profile_data", { profile, catalog, economy, freeAvatars: ["av_bomb_bob"],
      daily: { date: "2026-07-24", completedToday: false, streak: 3, total: 9, inProgress: false, progressCount: 0, resetInMs: 3600000 },
      quickResponses: [] });
  }, { profile: makeProfile(chests), catalog: CATALOG, economy: ECONOMY });
  await page.evaluate(() => document.querySelector('[data-nav="shop"]').click());
  await page.waitForSelector("#screen-shop.active", { timeout: 5000 });
  await sleep(200);
  // Record the whole state machine and every hold, so a beat that lasted zero
  // frames is still visible to the assertions below.
  await page.evaluate(() => {
    window.__states = []; window.__held = [];
    const st = document.getElementById("chestStage");
    new MutationObserver(() => window.__states.push(st.dataset.state))
      .observe(st, { attributes: true, attributeFilter: ["data-state"] });
    new MutationObserver(() => {
      const snap = { held: st.classList.contains("is-held"), state: st.dataset.state,
        vig: st.style.getPropertyValue("--vig"), t: Math.round(performance.now()) };
      window.__held.push(snap);
      // Re-read a frame later too: the beat that sets the class and the beat
      // that sets the vignette are the same call, but the observer runs on a
      // microtask and the assertion cares about what the frame PAINTED.
      requestAnimationFrame(() => { snap.vig = st.style.getPropertyValue("--vig"); });
    }).observe(st, { attributes: true, attributeFilter: ["class"] });
    /* The seal count is spoken in the hint line and changes faster than a
       Playwright round trip; recorded in-page so nothing is missed. */
    window.__hints = [];
    const hint = document.getElementById("chestHint");
    new MutationObserver(() => {
      const t = hint.textContent;
      if (window.__hints[window.__hints.length - 1] !== t) window.__hints.push(t);
    }).observe(hint, { childList: true, characterData: true, subtree: true });
    window.__slams = [];
    const sl = document.getElementById("chestSlam");
    new MutationObserver(() => { if (sl.classList.contains("on")) window.__slams.push(document.getElementById("chestSlamWord").textContent); })
      .observe(sl, { attributes: true, attributeFilter: ["class"] });
  });
}
async function openChest(page, chestId, rewards, gold = 4200) {
  await page.evaluate(id => openChests(id, 1), chestId);
  await sleep(100);
  await page.evaluate(({ chestId, rewards, gold, profile }) => {
    window.__mock.server("chest_opened", { ok: true, action: "open", chestId, opened: 1, salvo: false,
      openings: [{ openId: "o" + Math.random(), chestId, gold, rewards }], milestones: [], profile });
  }, { chestId, rewards, gold, profile: makeProfile({}) });
  await page.waitForSelector("#chestStage:not([hidden])", { timeout: 8000 });
}
/* Charge to the end by hand rather than waiting out the auto-drift. */
async function forceThrough(page, until, timeout = 25000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const st = await page.evaluate(() => document.getElementById("chestStage").dataset.state);
    if (st === until) return true;
    await page.$eval("#chestArt", el => el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })));
    await sleep(45);
  }
  return false;
}
const LEGENDARY = [{ kind: "cosmetic", id: "bs_core", name: "Chad Core", type: "bomb", rarity: "legendary" }];
const COMMON    = [{ kind: "cosmetic", id: "bs_bubble", name: "Bubble Bomb", type: "bomb", rarity: "common" }];

/* ===================================================================== */
section("1. The Ultra arrives before it opens — and nothing else does");
{
  const { ctx, page, errors } = await newPage();
  await boot(page, { ultra: 1, golden: 1 });
  await openChest(page, "ultra", LEGENDARY);
  await page.waitForFunction(() => document.getElementById("chestHerald").classList.contains("on"),
    null, { timeout: 6000 }).catch(() => {});
  const arrival = await page.evaluate(() => ({
    state: document.getElementById("chestStage").dataset.state,
    heraldOn: document.getElementById("chestHerald").classList.contains("on"),
    kicker: document.getElementById("chestHeraldKicker").textContent,
    word: document.getElementById("chestHeraldWord").textContent,
    sub: document.getElementById("chestHeraldSub").textContent,
    innerHidden: document.getElementById("chestStage").classList.contains("is-summoning"),
  }));
  ok("the machine has a beat before the charge", arrival.state === "SUMMONING", arrival.state);
  ok("…and it names the chest", arrival.heraldOn && arrival.word === "ULTRA", JSON.stringify(arrival));
  ok("…with a line that is not the same one every time",
    arrival.kicker.length > 0 && arrival.sub.length > 0, arrival.kicker + " / " + arrival.sub);
  ok("…on a screen with nothing else on it", arrival.innerHidden === true);
  await page.waitForFunction(() => {
    const i = document.querySelector("#chestBars i");
    return i && parseFloat(getComputedStyle(i).height) > 20;
  }, null, { timeout: 4000 }).catch(() => {});
  ok("…inside a letterbox",
    await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector("#chestBars i")).height) > 20),
    await page.evaluate(() => getComputedStyle(document.querySelector("#chestBars i")).height));

  // A tap ends it rather than being ignored — the beat is a gift, not a tax.
  await page.$eval("#chestHerald", el => el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })));
  await page.waitForFunction(() => document.getElementById("chestStage").dataset.state === "CHARGING",
    null, { timeout: 6000 }).catch(() => {});
  ok("a tap skips the arrival instead of being swallowed",
    await page.evaluate(() => document.getElementById("chestStage").dataset.state === "CHARGING"),
    await page.evaluate(() => document.getElementById("chestStage").dataset.state));
  ok("…and it does NOT close the stage out from under the player",
    await page.evaluate(() => !document.getElementById("chestStage").hidden));
  ok("no fatal JS errors", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}
{
  const { ctx, page, errors } = await newPage();
  await boot(page, { golden: 1 });
  await openChest(page, "golden", LEGENDARY);
  await sleep(500);
  const states = await page.evaluate(() => window.__states);
  ok("a Golden Chest gets no arrival at all — the beat is the Ultra's alone",
    !states.includes("SUMMONING"), JSON.stringify(states));
  ok("…and no letterbox",
    await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector("#chestBars i")).height) === 0));
  ok("…and no seal count",
    await page.evaluate(() => document.getElementById("chestSeals").hidden === true));
  ok("no fatal JS errors", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

/* ===================================================================== */
section("2. Three seals, counted down — not a bar quietly filling");
{
  const { ctx, page, errors } = await newPage();
  await boot(page, { ultra: 1 });
  await openChest(page, "ultra", LEGENDARY);
  await page.waitForFunction(() => document.getElementById("chestStage").dataset.state === "CHARGING",
    null, { timeout: 12000 });
  const start = await page.evaluate(() => ({
    shown: !document.getElementById("chestSeals").hidden,
    pips: [...document.getElementById("chestSeals").children].map(n => n.className),
    hint: document.getElementById("chestHint").textContent,
  }));
  ok("the seals are on stage for an Ultra", start.shown === true);
  ok("…three of them, with the first one lit", start.pips.length === 3 && start.pips[0] === "lit",
    JSON.stringify(start.pips));
  ok("…and the hint says how many are holding", /THREE SEALS/i.test(start.hint), start.hint);

  // Tap it to the top and read back every line the hint spoke on the way.
  await forceThrough(page, "REVEALING");
  const uniq = await page.evaluate(() => window.__hints);
  ok("the count actually comes down as it charges",
    uniq.filter(t => /SEAL/i.test(t)).length >= 3, JSON.stringify(uniq));
  ok("…and ends with nothing holding it",
    uniq.some(t => /NOTHING IS HOLDING/i.test(t)), JSON.stringify(uniq));
  ok("no fatal JS errors", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

/* ===================================================================== */
section("3. The silence, and the release out of it");
{
  const { ctx, page, errors } = await newPage();
  await boot(page, { ultra: 1 });
  await openChest(page, "ultra", LEGENDARY);
  await forceThrough(page, "REVEALING");
  const held = await page.evaluate(() => window.__held);
  const hush = held.find(h => h.held && h.state === "BREAKING_SEAL");
  ok("the room stops dead before the lid", !!hush, JSON.stringify(held.slice(0, 6)));
  ok("…with the vignette all the way shut", hush && hush.vig === "1.000", hush && hush.vig);
  const released = held.find(h => hush && h.t > hush.t && !h.held);
  ok("…and it lets go again", !!released);
  ok("the letterbox snaps back once the lid is gone",
    await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector("#chestBars i")).height) === 0),
    await page.evaluate(() => getComputedStyle(document.querySelector("#chestBars i")).height));
  ok("no fatal JS errors", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

/* ===================================================================== */
section("4. A high-rarity pull is named, and held — from ANY chest");
{
  const { ctx, page, errors } = await newPage();
  await boot(page, { silver: 1 });
  await openChest(page, "silver", LEGENDARY);
  await forceThrough(page, "SUMMARY");
  const slams = await page.evaluate(() => window.__slams);
  ok("a legendary out of a Silver still gets its word", slams.includes("LEGENDARY"), JSON.stringify(slams));
  const holds = await page.evaluate(() => window.__held.filter(h => h.held && h.state === "REVEALING").length);
  ok("…and the card is held alone while the word is up", holds >= 1, "holds=" + holds);
  ok("…and nothing is left held once the run is over",
    await page.evaluate(() => !document.getElementById("chestStage").classList.contains("is-held")));
  ok("…nor left scaled up", await page.evaluate(() => document.querySelectorAll("#chestRewards .rw-card.impact").length === 0));
  ok("no fatal JS errors", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}
{
  const { ctx, page, errors } = await newPage();
  await boot(page, { bronze: 1 });
  await openChest(page, "bronze", COMMON, 180);
  await forceThrough(page, "SUMMARY");
  ok("a common is never given the word — if every pull is the finale, none is",
    await page.evaluate(() => window.__slams.length === 0),
    JSON.stringify(await page.evaluate(() => window.__slams)));
  ok("no fatal JS errors", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

/* ===================================================================== */
section("5. The ceremony is cleaned up, and never bleeds into the next chest");
{
  const { ctx, page, errors } = await newPage();
  await boot(page, { ultra: 1, bronze: 1 });
  await openChest(page, "ultra", LEGENDARY);
  await forceThrough(page, "SUMMARY");
  await page.$eval("#chestDone", el => el.click());
  await sleep(200);
  const after = await page.evaluate(() => ({
    stageHidden: document.getElementById("chestStage").hidden,
    herald: document.getElementById("chestHerald").classList.contains("on"),
    heraldOpacity: document.getElementById("chestHerald").style.opacity,
    slam: document.getElementById("chestSlam").classList.contains("on"),
    seals: document.getElementById("chestSeals").hidden,
    bars: getComputedStyle(document.querySelector("#chestBars i")).height,
    held: document.getElementById("chestStage").classList.contains("is-held"),
    summoning: document.getElementById("chestStage").classList.contains("is-summoning"),
  }));
  ok("closing the stage puts every ceremony layer away",
    after.herald === false && after.slam === false && after.seals === true
      && after.held === false && after.summoning === false, JSON.stringify(after));
  ok("…including the letterbox", after.bars === "0px", after.bars);
  ok("…and the herald's own fade is reset, not left at zero", after.heraldOpacity === "", after.heraldOpacity);

  // A Bronze straight after must not inherit any of it.
  await boot(page, { bronze: 1 });
  await openChest(page, "bronze", COMMON, 200);
  await sleep(400);
  const bronze = await page.evaluate(() => ({
    states: window.__states,
    seals: document.getElementById("chestSeals").hidden,
    bars: getComputedStyle(document.querySelector("#chestBars i")).height,
    drop: document.getElementById("chestArt").style.getPropertyValue("--drop"),
  }));
  ok("a Bronze opened straight after inherits nothing",
    !bronze.states.includes("SUMMONING") && bronze.seals === true && bronze.bars === "0px",
    JSON.stringify(bronze));
  ok("…not even the arrival's drop offset", bronze.drop === "0px", bronze.drop);
  ok("no fatal JS errors", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

/* ===================================================================== */
section("6. Reduced motion keeps the words and loses the motion");
{
  const { ctx, page, errors } = await newPage({ reducedMotion: "reduce" });
  await boot(page, { ultra: 1 });
  await openChest(page, "ultra", LEGENDARY);
  await sleep(300);
  const rm = await page.evaluate(() => ({
    word: document.getElementById("chestHeraldWord").textContent,
    heraldOn: document.getElementById("chestHerald").classList.contains("on"),
    barsDisplay: getComputedStyle(document.getElementById("chestBars")).display,
  }));
  ok("the chest is still announced", rm.heraldOn === true && rm.word === "ULTRA", JSON.stringify(rm));
  ok("…but the screen never changes shape", rm.barsDisplay === "none", rm.barsDisplay);
  await page.waitForFunction(() => document.getElementById("chestStage").dataset.state === "SUMMARY",
    null, { timeout: 20000 }).catch(() => {});
  ok("…and the run still reaches its summary on its own",
    await page.evaluate(() => document.getElementById("chestStage").dataset.state === "SUMMARY"),
    await page.evaluate(() => document.getElementById("chestStage").dataset.state));
  ok("no fatal JS errors", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

/* ===================================================================== */
section("7. It all still fits on a phone");
{
  const { ctx, page, errors } = await newPage({ viewport: { width: 390, height: 780 } });
  await boot(page, { ultra: 1 });
  await openChest(page, "ultra", [
    ...LEGENDARY,
    { kind: "cosmetic", id: "av_moai", name: "Moai", type: "avatar", rarity: "epic" },
    { kind: "duplicate", id: "bs_plasma", name: "Plasma Bomb", type: "bomb", rarity: "epic", gold: 5000 },
  ]);
  await sleep(600);
  ok("the arrival does not push the page sideways",
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  ok("…and the word fits the screen",
    await page.evaluate(() => {
      const w = document.getElementById("chestHeraldWord").getBoundingClientRect();
      return w.left >= -1 && w.right <= window.innerWidth + 1;
    }));
  await forceThrough(page, "SUMMARY", 30000);
  ok("the summary does not push the page sideways either",
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  ok("…and every reward landed", await page.evaluate(() =>
    document.querySelectorAll("#chestRewards .rw-card.in").length === 3),
    String(await page.evaluate(() => document.querySelectorAll("#chestRewards .rw-card.in").length)));
  ok("no fatal JS errors", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

console.log("\n================================================");
console.log(`RESULT: ${pass} passed, ${fail} failed`);
if (fails.length) { console.log("\nFailures:"); fails.forEach(f => console.log("  ✗ " + f)); }
await browser.close();
srv.kill();
process.exit(fail ? 1 : 0);
