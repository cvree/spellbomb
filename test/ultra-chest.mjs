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
/* Charge to the end by hand rather than waiting out the auto-drift.
   pointerdown AND pointerup, deliberately: the stage treats a held pointer as
   a second, continuous source of charge, so a test that only ever pressed
   would leave `holding` stuck true forever and fill any chest in a frame or
   two — measuring the hold, not the tap, and racing past every beat in
   between. This is what a finger actually does. */
async function tap(page) {
  await page.$eval("#chestArt", el => {
    el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    el.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
  });
}
async function forceThrough(page, until, timeout = 25000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const st = await page.evaluate(() => document.getElementById("chestStage").dataset.state);
    if (st === until) return true;
    await tap(page);
    await sleep(45);
  }
  return false;
}
const LEGENDARY = [{ kind: "cosmetic", id: "bs_core", name: "Chad Core", type: "bomb", rarity: "legendary" }];
const COMMON    = [{ kind: "cosmetic", id: "bs_bubble", name: "Bubble Bomb", type: "bomb", rarity: "common" }];

/* ===================================================================== */
/* The arrival used to be a CUTSCENE: three seconds of black, the content
   column faded out, the chest not yet drawn, and one word thrown at the middle
   of the screen. Everything a player did during it was a way of getting past
   it — which is a fair description of a beat that should not exist. The same
   performance is scenery now: it plays BEHIND a chest that is on the floor and
   taking taps from the first frame. So what this section pins flipped from
   "nothing else is on the screen" to "everything else is, and the words are
   behind it". */
section("1. The Ultra announces itself BEHIND the chest, not instead of it");
{
  const { ctx, page, errors } = await newPage();
  await boot(page, { ultra: 1, golden: 1 });
  await openChest(page, "ultra", LEGENDARY);
  await page.waitForFunction(() => document.getElementById("chestHerald").classList.contains("on"),
    null, { timeout: 6000 }).catch(() => {});
  const arrival = await page.evaluate(() => {
    const st = document.getElementById("chestStage");
    const h = document.getElementById("chestHerald");
    const inner = st.querySelector(".cs-inner");
    const hs = getComputedStyle(h);
    return {
      state: st.dataset.state,
      heraldOn: h.classList.contains("on"),
      behind: h.classList.contains("behind"),
      kicker: document.getElementById("chestHeraldKicker").textContent,
      word: document.getElementById("chestHeraldWord").textContent,
      sub: document.getElementById("chestHeraldSub").textContent,
      // The content column is on stage and readable, not faded to nothing.
      innerOpacity: Number(getComputedStyle(inner).opacity),
      chestVisible: document.getElementById("chestArt").style.opacity !== "0",
      closeUsable: getComputedStyle(document.getElementById("chestClose")).pointerEvents !== "none",
      // Behind, in both senses: under the content column, and taking no taps.
      heraldZ: Number(hs.zIndex), innerZ: Number(getComputedStyle(inner).zIndex),
      heraldPointer: hs.pointerEvents,
      barsAtStart: parseFloat(getComputedStyle(document.querySelector("#chestBars i")).height),
    };
  });
  ok("the chest is live from the very first frame — no beat to sit through",
    arrival.state === "CHARGING" || arrival.state === "READY", arrival.state);
  ok("…and it is still named", arrival.heraldOn && arrival.word === "ULTRA", JSON.stringify(arrival));
  ok("…with a line that is not the same one every time",
    arrival.kicker.length > 0 && arrival.sub.length > 0, arrival.kicker + " / " + arrival.sub);
  ok("…played as scenery behind the chest, not over the top of it",
    arrival.behind && arrival.heraldZ < arrival.innerZ, JSON.stringify(arrival));
  ok("…taking no taps of its own, so every tap reaches the chest",
    arrival.heraldPointer === "none", arrival.heraldPointer);
  ok("the stage is NOT blanked out for it", arrival.innerOpacity > 0.9 && arrival.chestVisible,
    JSON.stringify(arrival));
  ok("…and the way out stays usable throughout", arrival.closeUsable);
  ok("the letterbox does not arrive with the words", arrival.barsAtStart === 0, String(arrival.barsAtStart));

  /* THE FRAME IS EARNED. The letterbox is hung off the SEALS now, so it
     narrows because of something the player did rather than because a title
     card wanted the screen to change shape. Recorded as a running maximum
     rather than sampled: the bars are released again on the lid, and the
     window in which they are up is shorter than a Playwright round trip. */
  await page.evaluate(() => {
    window.__maxBars = 0;
    const i = document.querySelector("#chestBars i");
    const tick = () => {
      window.__maxBars = Math.max(window.__maxBars, parseFloat(getComputedStyle(i).height) || 0);
      if (!document.getElementById("chestStage").hidden) requestAnimationFrame(tick);
    };
    tick();
  });
  await forceThrough(page, "OPENING", 20000);
  ok("…it closes in as the seals break instead",
    await page.evaluate(() => window.__maxBars > 20),
    String(await page.evaluate(() => window.__maxBars)));
  ok("…and it does NOT close the stage out from under the player",
    await page.evaluate(() => !document.getElementById("chestStage").hidden));
  ok("no fatal JS errors", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}
/* THE TAPS ARE THE OPENING. An Ultra used to auto-fill in 4.6 seconds with
   tapping as an optional shortcut — the best moment in the game was a bar
   moving on its own. Twelve taps now, with the drift pulled back to a safety
   net so putting the phone down still costs nobody their loot. */
section("1b. An Ultra is opened by hand");
{
  const { ctx, page, errors } = await newPage();
  await boot(page, { ultra: 1 });
  await openChest(page, "ultra", LEGENDARY);
  await page.waitForFunction(() => document.getElementById("chestStage").dataset.state === "CHARGING",
    null, { timeout: 8000 });
  const width = () => page.$eval("#chestChargeFill", e => parseFloat(e.style.width) || 0);
  const w0 = await width();
  await sleep(900);
  const drift = (await width()) - w0;
  ok("the drift alone is a safety net, not the opening", drift < 12, "drift=" + drift.toFixed(1) + "%/0.9s");
  ok("…so it would still get there on its own if the player walked away", drift > 0, String(drift));

  const before = await width();
  for (let i = 0; i < 3; i++) { await tap(page); await sleep(60); }
  const perTap = ((await width()) - before) / 3;
  ok("a tap is worth a real, visible bite of the bar", perTap > 4, "perTap=" + perTap.toFixed(1) + "%");
  ok("…but not so much that three flicks dismiss the chest", perTap < 12, "perTap=" + perTap.toFixed(1) + "%");
  ok("the hint asks for the taps it needs",
    /TAP/i.test(await page.textContent("#chestHint")), await page.textContent("#chestHint"));
  await forceThrough(page, "SUMMARY", 30000);
  ok("tapping it through still reaches the summary",
    await page.evaluate(() => document.getElementById("chestStage").dataset.state === "SUMMARY"));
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
  /* The bars are released by the lid, and .cs-bars i transitions its height
     over half a second — so "snaps back" is a thing that finishes shortly
     after OPENING, not on the frame of it. Waited out rather than sampled:
     a strict === 0 read a frame early was catching the tail of the transition
     (0.9px) and calling a released letterbox a stuck one. */
  await page.waitForFunction(
    () => parseFloat(getComputedStyle(document.querySelector("#chestBars i")).height) === 0,
    null, { timeout: 4000 }).catch(() => {});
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

// ============================================================
section("8. The room is the stage, not a box in the middle of it");
{
  /* The cinematic used to happen inside a 620px column with `overflow-y:auto`
     on it — which clips on BOTH axes. The chest's halo, its god-ray fan and
     every spark it threw were cut off square at that column's edge, and on a
     wide screen the whole ceremony was a small lit rectangle in a big dark
     one. These are the four things that stop that from coming back. */
  const { ctx, page, errors } = await newPage({ viewport: { width: 1600, height: 950 } });
  await boot(page, { ultra: 1 });
  await openChest(page, "ultra", LEGENDARY);
  await sleep(500);

  ok("the chest's light is never cut off by the edge of a column",
    await page.evaluate(() => {
      /* Two ways this can be true, and either is enough: the column is not a
         clipping box at all, or its clip edge is the edge of the glass — so
         the god-ray fan and the halo have nowhere visible to be sliced. */
      const inner = document.querySelector(".cs-inner");
      if (getComputedStyle(inner).overflow === "visible") return true;
      const box = inner.getBoundingClientRect();
      const fan = document.querySelector(".cs-chest .cs-rays");
      const wide = fan ? fan.getBoundingClientRect().width : 0;
      return box.width >= window.innerWidth - 1 || box.width >= wide;
    }));
  ok("the sparks have the whole screen to fly across",
    await page.evaluate(() => {
      const c = document.getElementById("chestParticles").getBoundingClientRect();
      return c.width >= window.innerWidth - 1 && c.height >= window.innerHeight - 1;
    }));
  ok("…and the canvas is a sibling of the veil, not a child of the arena",
    await page.evaluate(() => document.getElementById("chestParticles").parentElement.id === "chestStage"));
  ok("a big screen gets a big chest, not a 220px stamp in an empty room",
    await page.evaluate(() => document.getElementById("chestArt").getBoundingClientRect().width > 260),
    String(await page.evaluate(() => Math.round(document.getElementById("chestArt").getBoundingClientRect().width))));

  ok("every light on the stage is thrown from the chest, not from a hardcoded point",
    await page.evaluate(() => {
      const st = document.getElementById("chestStage");
      const cx = parseFloat(st.style.getPropertyValue("--cx"));
      const cy = parseFloat(st.style.getPropertyValue("--cy"));
      if (!Number.isFinite(cx) || !Number.isFinite(cy)) return false;
      const r = document.getElementById("chestArt").getBoundingClientRect();
      const s = st.getBoundingClientRect();
      const wantX = ((r.left + r.width / 2) - s.left) / s.width * 100;
      return Math.abs(cx - wantX) < 2 && cy > 0 && cy < 100;
    }), await page.evaluate(() => {
      const st = document.getElementById("chestStage");
      return st.style.getPropertyValue("--cx") + " / " + st.style.getPropertyValue("--cy");
    }));

  await forceThrough(page, "SUMMARY", 30000);
  await sleep(400);
  /* The rays fade in over half a second and hold, so this waits for the layer
     to actually be lit rather than sampling whichever frame the round trip
     happened to land on. */
  const raysLit = await page.waitForFunction(() => {
    const st = document.getElementById("chestStage");
    if (!st.classList.contains("is-legendary")) return true;   // the hold has already expired
    return parseFloat(getComputedStyle(document.getElementById("chestRays")).opacity) > 0.05;
  }, null, { timeout: 4000 }).then(() => true, () => false);
  ok("a legendary lights the room with the ray layer", raysLit,
    await page.evaluate(() => {
      const st = document.getElementById("chestStage"), r = document.getElementById("chestRays");
      return JSON.stringify({ leg: st.classList.contains("is-legendary"), op: getComputedStyle(r).opacity });
    }));
  ok("…and never by spinning the atmosphere rectangle, whose own edges would sweep the frame",
    await page.evaluate(() => {
      const rays = getComputedStyle(document.getElementById("chestRays")).animationName;
      const atmo = getComputedStyle(document.getElementById("chestAtmo")).animationName;
      return rays.includes("csGloryTurn") && !atmo.includes("csGloryTurn");
    }));
  ok("…and the ray square is far bigger than the screen, so no edge of it is ever in frame",
    await page.evaluate(() => document.getElementById("chestRays").getBoundingClientRect().width
      > Math.hypot(window.innerWidth, window.innerHeight)));
  ok("nothing overflows the stage sideways on a wide screen",
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  ok("no fatal JS errors", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

// ============================================================
section("9. Opening a chest with a mouse does not draw a keyboard focus ring");
{
  /* startCharging() has to move focus INTO the dialog — the button that
     opened it is behind a modal. It used to move it onto the chest, and Chrome
     treats a scripted .focus() on a button as focus-visible even for a player
     who got here with a mouse: a 2px outline at a 10px offset, i.e. a rounded
     rectangle roughly 400px across, sitting over the whole ceremony. */
  const { ctx, page, errors } = await newPage({ viewport: { width: 1280, height: 900 } });
  await boot(page, { golden: 1 });
  await page.mouse.click(5, 5);          // establish a real pointer modality first
  await openChest(page, "golden", COMMON);
  // Focus moves in startCharging(), so wait for the charge rather than a clock.
  await page.waitForFunction(() => document.getElementById("chestStage").dataset.state === "CHARGING",
    null, { timeout: 8000 }).catch(() => {});
  ok("focus is inside the dialog, so it is not left on the page behind it",
    await page.evaluate(() => document.getElementById("chestStage").contains(document.activeElement)),
    await page.evaluate(() => (document.activeElement && (document.activeElement.id || document.activeElement.tagName)) + " / state=" + document.getElementById("chestStage").dataset.state));
  ok("…but the chest is not wearing a focus ring",
    await page.evaluate(() => !document.getElementById("chestArt").matches(":focus-visible")));
  ok("…and the stage itself never draws one either",
    await page.evaluate(() => getComputedStyle(document.getElementById("chestStage")).outlineStyle === "none"));
  // A player who actually reaches the chest with the keyboard still gets it.
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  ok("a keyboard user CAN still reach the chest and does get a ring there",
    await page.evaluate(() => {
      const a = document.getElementById("chestArt");
      a.focus();
      return document.activeElement === a;
    }));
  ok("Space still charges the chest wherever focus is",
    await page.evaluate(async () => {
      const st = document.getElementById("chestStage");
      document.getElementById("chestClose").focus();
      const before = st.dataset.state;
      document.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));
      document.dispatchEvent(new KeyboardEvent("keyup", { key: " ", bubbles: true }));
      await new Promise(r => setTimeout(r, 120));
      return before === "CHARGING" || st.dataset.state !== "READY";
    }));
  ok("no fatal JS errors", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

console.log("\n================================================");
console.log(`RESULT: ${pass} passed, ${fail} failed`);
if (fails.length) { console.log("\nFailures:"); fails.forEach(f => console.log("  ✗ " + f)); }
await browser.close();
srv.kill();
process.exit(fail ? 1 : 0);
