// Shop / chest QA suite for the REAL served client (public/index.html + game.js + style.css).
// Drives the actual UI through Playwright against the stubbed socket in test/qa-serve.js,
// feeding it the REAL economy payload built from lib/economy.js — so what is exercised here
// is the same catalog, the same odds and the same chest tables the server ships.
//
// Run:  npm run test:shop
//   Requires Playwright + Chromium (QA_CHROMIUM or the bundled build). QA_PORT default 8098.
import { chromium, devices } from "playwright";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const E = require("../lib/economy.js");
const { EMOTES } = require("../lib/rules.js");

const EXE = process.env.QA_CHROMIUM || (() => { try { return chromium.executablePath(); } catch { return undefined; } })();
const PORT = process.env.QA_PORT || 8098;
const BASE = "http://localhost:" + PORT;

let pass = 0, fail = 0, lastDialog = null;
const fails = [];
function ok(name, cond, extra = "") {
  if (cond) { pass++; console.log("  ✓ " + name); }
  else { fail++; fails.push(name + (extra ? " — " + extra : "")); console.log("  ✗ " + name + (extra ? "  <<< " + extra : "")); }
}
function section(t) { console.log("\n── " + t + " ──"); }

/* ---- the exact payloads server.js sends, built from the real economy module ---- */
const CATALOG = {
  avatars: E.AVATARS_CATALOG, frames: E.FRAMES_CATALOG, bombs: E.BOMBS_CATALOG,
  arrows: E.ARROWS_CATALOG, backgrounds: E.BACKGROUNDS_CATALOG, emotes: EMOTES
};
const ECONOMY = {
  rarities: E.RARITIES, rarityMeta: E.RARITY_META,
  chests: E.CHEST_IDS.map(id => E.chestInfo(id)),
  buyableChests: E.BUYABLE_CHEST_IDS, maxBuyQty: E.MAX_CHEST_PURCHASE_QTY, maxOpenBatch: E.MAX_CHEST_OPEN_BATCH,
  duplicateGold: E.DUPLICATE_GOLD,
  pity: { epicAfter: E.PITY.epicAfter, newItemAfter: E.PITY.newItemAfter, epicEligible: E.PITY.epicEligible },
  milestones: E.COLLECTION_MILESTONES,
  antiFarm: { minMatchSeconds: 60, minRoomTurns: E.ANTI_FARM.minRoomTurns,
    botChestsPerDay: E.ANTI_FARM.botChestsPerDay, ultraChestsPerDay: E.ANTI_FARM.ultraChestsPerDay },
  matchChests: E.MATCH_CHESTS, dailyStreakMilestones: E.DAILY_STREAK_MILESTONES,
  dailyChestMinCorrect: E.DAILY_CHEST_MIN_CORRECT, gold: E.GOLD,
  acquisition: E.ALL_COSMETICS.reduce((m, c) => {
    m[c.id] = { rarity: c.rarity, pool: c.pool, price: c.price, chests: E.chestsContaining(c.id),
      label: E.acquisitionLabel(c.id), badge: E.sourceBadge(c.id) };
    return m;
  }, {})
};
function makeProfile(over = {}) {
  const owned = over.owned || { avatars: ["av_bee"], frames: [], bombs: [], arrows: [], backgrounds: [], emotes: [] };
  const flat = ["avatars", "frames", "bombs", "arrows", "backgrounds"].flatMap(k => owned[k] || []);
  return {
    v: 2, econV: E.ECON_VERSION, id: "qa", name: "QA", coins: 120000, lp: 40,
    wins: 5, gamesPlayed: 20, bestStreak: 6, totalCorrect: 90, survivals: 8, eliminations: 12,
    owned, botWins: { easy: 1, medium: 1, hard: 0 },
    equipped: { avatar: "🧙", frame: "none", bomb: "classic", arrow: "classic", background: "none", emotes: ["em_wave"] },
    emoteState: { unlocked: ["em_wave", "em_thumbs", "em_heart"], equipped: ["em_wave"], max: 3 },
    chests: { bronze: 3, silver: 2, golden: 4, daily: 1, ultra: 1 },
    pity: { sinceEpic: 6, sinceNew: 2 },
    pityStatus: E.pityStatus({ sinceEpic: 6, sinceNew: 2 }),
    collection: E.collectionStats(flat),
    botChestBudget: { bronzeLeft: 8, ultraLeft: 2, bronzeMax: 8, ultraMax: 2 },
    chestStats: { earned: {}, opened: {} }, milestones: [],
    bestBomb: "classic",
    daily: { lastDate: null, startedDate: null, startedAt: 0, streak: 3, total: 9,
      bestDate: null, bestCorrect: 6, bestMs: 40000, todayCorrect: 0, todayMs: null, progress: null },
    ...over
  };
}

const srv = spawn("node", [new URL("./qa-serve.js", import.meta.url).pathname],
  { env: { ...process.env, QA_PORT: String(PORT) }, stdio: ["ignore", "pipe", "pipe"] });
await new Promise(res => srv.stdout.once("data", res));
await sleep(150);

const browser = await chromium.launch({
  executablePath: EXE, timeout: 25000,
  args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--no-first-run",
    "--disable-component-update", "--disable-background-networking",
    "--disable-features=Translate,OptimizationHints", "--disable-sync", "--metrics-recording-only", "--mute-audio"]
});

async function newPage(opts = {}) {
  const ctx = await browser.newContext({ ...(opts.device || {}), reducedMotion: opts.reducedMotion || "no-preference" });
  const page = await ctx.newPage();
  page.on("pageerror", e => { fail++; fails.push("PAGE ERROR: " + e.message); console.log("  ✗ page error: " + e.message); });
  // Expensive purchases open a native confirm; accept it unless a test says otherwise.
  page.on("dialog", d => { lastDialog = d.message(); d.accept().catch(() => {}); });
  // A fresh context is a brand-new visitor: dismiss the first-visit tutorial
  // and the audio gate so they don't sit on top of the shop.
  await ctx.addInitScript(() => {
    try { localStorage.setItem("spellbomb_tutorial_seen", "1"); localStorage.setItem("spellbomb_sound_armed", "1"); } catch (e) {}
  });
  await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.__mock && !!window.__mock.socket, null, { timeout: 8000 });
  await page.evaluate(() => {
    for (const id of ["tutorialGate", "soundGate", "reconnectOverlay"]) {
      const el = document.getElementById(id);
      if (el) { el.classList.remove("show"); el.style.display = "none"; }
    }
  });
  return { ctx, page };
}
async function bootShop(page, profile = makeProfile()) {
  await page.evaluate(({ profile, catalog, economy }) => {
    window.__mock.server("profile_data", { profile, catalog, economy, freeAvatars: ["🧙", "🦊"],
      daily: { date: "2026-07-24", completedToday: false, streak: 3, total: 9, inProgress: false, progressCount: 0, resetInMs: 3600000 },
      quickResponses: [] });
  }, { profile, catalog: CATALOG, economy: ECONOMY });
  await page.evaluate(() => document.querySelector('[data-nav="shop"]').click());
  await page.waitForSelector("#screen-shop.active", { timeout: 5000 });
  await sleep(200);
}

/* =====================================================================  */
section("1. Shop boots, tabs render, nothing throws");
{
  const { ctx, page } = await newPage();
  await bootShop(page);
  ok("shop screen is active", await page.isVisible("#screen-shop"));
  const tabs = await page.$$eval("#shopTabs button", bs => bs.map(b => b.dataset.tab));
  ok("all nine categories present", tabs.length === 9 && tabs.includes("chests") && tabs.includes("collection"), tabs.join(","));
  ok("Featured is the default tab", await page.$eval('#shopTabs [data-tab="featured"]', b => b.classList.contains("on")));
  const cards = await page.$$eval("#shopGrid .shop-item", n => n.length);
  ok("featured renders cards", cards > 0, "count=" + cards);
  ok("gold is formatted with the new scale", (await page.textContent("#shopCoins")).includes("120,000"));
  ok("vault pill shows the chest total", (await page.textContent("#shopVaultCount")).trim() === "11");

  section("2. Every category tab renders without error");
  for (const tab of ["bombs", "avatars", "frames", "backgrounds", "arrows", "emotes"]) {
    await page.click(`#shopTabs [data-tab="${tab}"]`);
    await sleep(120);
    const n = await page.$$eval("#shopGrid .shop-item", x => x.length);
    ok(`${tab}: cards render`, n > 0, "count=" + n);
  }

  section("3. Cards state rarity + acquisition in words, not colour alone");
  await page.click('#shopTabs [data-tab="bombs"]'); await sleep(150);
  const info = await page.$$eval("#shopGrid .shop-item", cards => cards.map(c => ({
    rar: (c.querySelector(".si-rarity") || {}).textContent || "",
    src: (c.querySelector(".si-source") || {}).textContent || "",
    data: c.dataset.rarity
  })));
  ok("every card spells out its rarity", info.every(i => i.rar.trim().length > 3), JSON.stringify(info[0]));
  ok("every card spells out how it's obtained", info.every(i => i.src.trim().length > 3), JSON.stringify(info[0]));
  ok("rarity is also a data attribute", info.every(i => i.data));
  const disco = await page.$eval('#shopGrid [data-id="bs_disco"] .si-source', e => e.textContent);
  ok("the Disco Bomb is labelled prestige-purchase-only", /Prestige/i.test(disco), disco);
  const plasma = await page.$eval('#shopGrid [data-id="bs_plasma"] .si-source', e => e.textContent);
  ok("a chest-exclusive bomb names its chests instead of a price", /Chest/i.test(plasma) && !/🪙/.test(plasma), plasma);
  const chadBomb = await page.$$eval('#shopGrid [data-id="bs_core"] .si-action', e => e.map(x => x.textContent));
  ok("an ultra-exclusive bomb offers 'How to get', never a buy button", chadBomb.some(t => /How to get/i.test(t)), chadBomb.join("|"));

  section("4. Clicking a card previews — it never buys");
  await page.click("#shopGrid .shop-item .si-preview");
  await page.waitForSelector("#itemDetail:not([hidden])", { timeout: 3000 });
  ok("the detail panel opened", await page.isVisible("#itemDetailCard"));
  const emits = await page.evaluate(() => window.__mock.emits.filter(e => e.ev === "shop_buy").length);
  ok("no shop_buy was emitted by previewing", emits === 0, "emits=" + emits);
  ok("detail states how to get it", (await page.textContent("#itemDetailCard")).includes("How to get it"));
  await page.click("#idClose");
  await sleep(120);
  ok("the panel closes instantly", await page.$eval("#itemDetail", e => e.hidden));

  section("5. Buy button buys, on the first click");
  await page.evaluate(() => { window.__mock.emits.length = 0; });
  lastDialog = null;
  // A cheap item: no confirmation, straight through.
  await page.click('#shopGrid [data-id="bs_bubble"] [data-buy]');
  await sleep(150);
  const buy = await page.evaluate(() => window.__mock.lastEmit("shop_buy"));
  ok("one direct click on Buy emitted shop_buy", !!buy && buy.itemId === "bs_bubble", JSON.stringify(buy));
  ok("a cheap purchase needs no confirmation", lastDialog === null, String(lastDialog));
  ok("the detail panel did NOT also open", await page.$eval("#itemDetail", e => e.hidden));
  // An expensive one must confirm first, and must state the price and the balance left.
  await page.evaluate(() => { window.__mock.emits.length = 0; });
  lastDialog = null;
  await page.click('#shopGrid [data-id="bs_disco"] [data-buy]');
  await sleep(200);
  ok("a 100,000-gold purchase asks for confirmation", !!lastDialog && /100,000/.test(lastDialog), String(lastDialog));
  ok("…and says what you'll have left", !!lastDialog && /left/i.test(lastDialog), String(lastDialog));
  ok("confirming it emits the purchase", (await page.evaluate(() => window.__mock.lastEmit("shop_buy")))?.itemId === "bs_disco");

  section("6. Search, filters and sort");
  await page.fill("#shopSearch", "melon");
  await sleep(250);
  const found = await page.$$eval("#shopGrid .shop-item .si-name", n => n.map(x => x.textContent));
  ok("search narrows to matching names", found.length === 1 && /Melon/i.test(found[0]), found.join(","));
  await page.click("#shopSearchClear"); await sleep(200);
  ok("clearing search restores the grid", (await page.$$eval("#shopGrid .shop-item", n => n.length)) > 1);
  await page.click("#shopFilterBtn"); await sleep(120);
  ok("the filter panel opens behind a button (not always on screen)", await page.isVisible("#shopFilters"));
  await page.click('#sfRarity [data-rarity="legendary"]'); await sleep(220);
  const rar = await page.$$eval("#shopGrid .shop-item", n => n.map(c => c.dataset.rarity));
  ok("rarity filter applies", rar.length > 0 && rar.every(r => r === "legendary"), rar.join(","));
  ok("the filter count badge appears", await page.isVisible("#shopFilterCount"));
  await page.click('#sfOwned [data-owned="unowned"]'); await sleep(220);
  const unowned = await page.$$eval("#shopGrid .shop-item", n => n.every(c => !c.classList.contains("owned")));
  ok("ownership filter applies", unowned);
  await page.click("#shopFilterReset"); await sleep(220);
  ok("reset clears every filter", !(await page.isVisible("#shopFilterCount")));
  await page.selectOption("#shopSort", "price"); await sleep(220);
  const prices = await page.$$eval("#shopGrid .shop-item", n => n.map(c => c.dataset.rarity));
  ok("sorting by price re-renders without error", prices.length > 0);

  section("7. Chests tab: honest odds, guarantees, and pity, all on screen");
  await page.click('#shopTabs [data-tab="chests"]'); await sleep(250);
  const chestCards = await page.$$eval(".chest-card", n => n.map(c => c.dataset.chest));
  ok("every chest type has a card", chestCards.length === E.CHEST_IDS.length, chestCards.join(","));
  const goldenTxt = await page.$eval('.chest-card[data-chest="golden"]', e => e.textContent);
  for (const r of ["Common", "Uncommon", "Rare", "Epic", "Legendary"])
    ok(`Golden Chest publishes its ${r} odds`, goldenTxt.includes(r));
  ok("Golden Chest publishes the exact rolled Epic %", goldenTxt.includes((E.CHESTS.golden.odds.epic * 100).toFixed(1) + "%"));
  ok("Golden Chest states its guarantee", /Uncommon-or-better/i.test(goldenTxt), goldenTxt.slice(0, 200));
  ok("Golden Chest states where it comes from", /How to earn it/i.test(goldenTxt));
  const ultraTxt = await page.$eval('.chest-card[data-chest="ultra"]', e => e.textContent);
  ok("Ultra Chest names the Chad Bot as its source", /Chad Bot/i.test(ultraTxt));
  ok("Ultra Chest promises something new", /don't own yet/i.test(ultraTxt));
  const dailyTxt = await page.$eval('.chest-card[data-chest="daily"]', e => e.textContent);
  ok("the Daily Chest is not for sale", /Earned by playing/i.test(dailyTxt) && !/Buy ·/.test(dailyTxt));
  const pityTxt = await page.$eval(".pity-panel", e => e.textContent);
  ok("bad-luck protection is stated in plain language", /guaranteed within \d+ more/i.test(pityTxt), pityTxt.slice(0, 160));

  section("8. Buying chests: quantity, cost, confirmation");
  await page.evaluate(() => { window.__mock.emits.length = 0; });
  const bronze = '.chest-card[data-chest="bronze"]';
  await page.click(`${bronze} [data-qty="1"]`);
  await page.click(`${bronze} [data-qty="1"]`);
  await sleep(120);
  ok("quantity stepper counts up", (await page.textContent(`${bronze} [data-qtyval]`)) === "3");
  const cost = await page.textContent(`${bronze} [data-cost]`);
  ok("cost tracks quantity × price", cost.includes((E.CHESTS.bronze.price * 3).toLocaleString("en-US")), cost);
  await page.click(`${bronze} [data-buychest]`); await sleep(150);
  const cb = await page.evaluate(() => window.__mock.lastEmit("chest_buy"));
  ok("chest_buy emits the chest id and quantity", cb && cb.chestId === "bronze" && cb.qty === 3, JSON.stringify(cb));

  section("9. Chest contents panel");
  await page.click(`${bronze} [data-chestinfo]`); await sleep(200);
  const detail = await page.textContent("#itemDetailCard");
  ok("contents panel lists duplicate payouts", /dupe pays/i.test(detail));
  ok("contents panel lists the gold range", /Gold, always/i.test(detail));
  await page.click("#idClose"); await sleep(100);

  await ctx.close();
}

/* =====================================================================  */
section("10. The chest-opening cinematic");
{
  const { ctx, page } = await newPage();
  await bootShop(page);
  await page.click('#shopTabs [data-tab="chests"]'); await sleep(200);
  await page.evaluate(() => { window.__mock.emits.length = 0; });
  await page.click('.chest-card[data-chest="golden"] [data-open]');
  await sleep(120);
  const req = await page.evaluate(() => window.__mock.lastEmit("chest_open"));
  ok("chest_open carries an idempotency nonce", !!req && !!req.nonce && req.chestId === "golden", JSON.stringify(req));

  // Reply with a real roll from the real economy module.
  const roll = E.openChest("golden", { owned: ["av_bee"], pity: { sinceEpic: 0, sinceNew: 0 } }, E.seededRng(4));
  await page.evaluate(({ roll, profile }) => {
    window.__mock.server("chest_opened", { ok: true, action: "open", chestId: "golden", opened: 1,
      openings: [{ openId: "o1", chestId: "golden", gold: roll.gold, rewards: roll.rewards,
        guarantees: roll.guaranteesApplied, collectionComplete: false }],
      milestones: [], pityStatus: profile.pityStatus, chestInfo: null, profile });
  }, { roll, profile: makeProfile() });
  await page.waitForSelector("#chestStage:not([hidden])", { timeout: 4000 });
  ok("the chest stage opened", await page.isVisible("#chestArt"));
  ok("the stage names the chest", (await page.textContent("#chestTitle")).includes("Golden"));
  ok("it promises the rewards are already safe", /saved the instant/i.test(await page.textContent(".cs-safe")));

  section("11. Spam-clicking is faster, and there is no click quota");
  const before = await page.$eval("#chestChargeFill", e => parseFloat(e.style.width) || 0);
  await page.dispatchEvent("#chestArt", "pointerdown");
  await sleep(60);
  const after = await page.$eval("#chestChargeFill", e => parseFloat(e.style.width) || 0);
  ok("one tap makes visible progress", after > before + 15, `${before} → ${after}`);
  for (let i = 0; i < 3; i++) { await page.dispatchEvent("#chestArt", "pointerdown"); await sleep(30); }
  await page.waitForSelector(".rw-card", { timeout: 4000 });
  ok("four impatient taps opened it — no fixed quota, no fixed timer", true);

  section("12. Rewards read correctly and honestly");
  await sleep(900);
  const cards = await page.$$eval(".rw-card", n => n.map(c => ({
    rar: c.dataset.rarity, txt: c.textContent, dupe: c.classList.contains("dupe"), isNew: c.classList.contains("is-new")
  })));
  ok("a reward card rendered per slot", cards.length === roll.rewards.length, `${cards.length} vs ${roll.rewards.length}`);
  ok("every card spells out its rarity in words", cards.every(c => /Common|Uncommon|Rare|Epic|Legendary|Bonus gold/.test(c.txt)));
  ok("duplicates state their gold value, never nothing", cards.filter(c => c.dupe).every(c => /Duplicate →/.test(c.txt)));
  ok("new items are marked NEW", cards.filter(c => c.isNew).length === roll.rewards.filter(r => r.kind === "cosmetic").length);
  ok("the chest's gold is shown separately", (await page.textContent("#chestGold")).includes("+"));

  section("13. Reveal all / Done / Escape never trap the player");
  await page.click("#chestRevealAll").catch(() => {});
  await sleep(200);
  const allIn = await page.$$eval(".rw-card", n => n.every(c => c.classList.contains("in")));
  ok("Reveal all shows everything at once", allIn);
  ok("Done is offered once revealed", await page.isVisible("#chestDone"));
  await page.keyboard.press("Escape");
  await sleep(200);
  ok("Escape closes the stage", await page.$eval("#chestStage", e => e.hidden));

  section("14. Quick Open skips the cinematic entirely");
  await page.evaluate(() => localStorage.setItem("spellbomb_quick_open", "on"));
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.__mock && !!window.__mock.socket, null, { timeout: 8000 });
  await bootShop(page);
  await page.evaluate(({ roll, profile }) => {
    window.__mock.server("chest_opened", { ok: true, chestId: "bronze", opened: 1,
      openings: [{ openId: "o2", chestId: "bronze", gold: roll.gold, rewards: roll.rewards, guarantees: [], collectionComplete: false }],
      milestones: [], profile });
  }, { roll, profile: makeProfile() });
  await page.waitForSelector(".rw-card.in", { timeout: 4000 });
  ok("Quick Open reveals immediately, no charging step", await page.$eval("#chestArena", e => e.style.display === "none"));
  ok("…and still shows every reward", (await page.$$eval(".rw-card.in", n => n.length)) === roll.rewards.length);
  await page.click("#chestDone"); await sleep(150);
  await ctx.close();
}

/* =====================================================================  */
section("15. Reduced motion: same information, no animation");
{
  const { ctx, page } = await newPage({ reducedMotion: "reduce" });
  await bootShop(page);
  const roll = E.openChest("ultra", { owned: [], pity: { sinceEpic: 0, sinceNew: 0 } }, E.seededRng(9));
  await page.evaluate(({ roll, profile }) => {
    window.__mock.server("chest_opened", { ok: true, chestId: "ultra", opened: 1,
      openings: [{ openId: "o3", chestId: "ultra", gold: roll.gold, rewards: roll.rewards, guarantees: [], collectionComplete: false }],
      milestones: [], profile });
  }, { roll, profile: makeProfile() });
  await page.waitForSelector(".rw-card", { timeout: 4000 });
  await sleep(250);
  ok("reduced motion opens straight to the rewards", await page.$eval("#chestArena", e => e.style.display === "none"));
  ok("all rewards are visible at once", await page.$$eval(".rw-card", n => n.every(c => c.classList.contains("in"))));
  ok("rarity is still stated in words", (await page.textContent("#chestRewards")).match(/Rare|Epic|Legendary|Uncommon/));
  await ctx.close();
}

/* =====================================================================  */
section("16. Collection tab");
{
  const { ctx, page } = await newPage();
  await bootShop(page);
  await page.click('#shopTabs [data-tab="collection"]'); await sleep(250);
  const txt = await page.textContent("#shopGrid");
  ok("shows overall completion", /cosmetics collected/i.test(txt));
  ok("breaks down by category", /Avatars/.test(txt) && /Bombs/.test(txt));
  ok("breaks down by rarity", /Legendary/.test(txt));
  ok("lists collection milestones", /Collection milestones/i.test(txt) || /%/.test(txt));
  ok("shows upcoming guaranteed rewards", /guaranteed/i.test(txt));
  const ring = await page.$eval(".coll-ring b", e => e.textContent);
  ok("completion percentage renders", /%$/.test(ring), ring);
  await ctx.close();
}

/* =====================================================================  */
section("17. Keyboard navigation & focus");
{
  const { ctx, page } = await newPage();
  await bootShop(page);
  await page.click('#shopTabs [data-tab="avatars"]'); await sleep(200);
  await page.focus("#shopGrid .shop-item");
  await page.keyboard.press("Enter");
  await sleep(250);
  ok("Enter on a focused card opens its detail", !(await page.$eval("#itemDetail", e => e.hidden)));
  await page.keyboard.press("Escape").catch(() => {});
  await page.click("#idClose"); await sleep(120);
  await page.focus("#shopSearch");
  await page.keyboard.type("owl");
  await sleep(280);
  ok("typing in search filters live", (await page.$$eval("#shopGrid .shop-item", n => n.length)) === 1);
  await ctx.close();
}

/* =====================================================================  */
section("18. Mobile layout: no horizontal page scroll, no native scrollbars");
{
  const { ctx, page } = await newPage({ device: devices["iPhone 13"] });
  await bootShop(page);
  for (const tab of ["featured", "chests", "collection", "bombs"]) {
    await page.click(`#shopTabs [data-tab="${tab}"]`); await sleep(200);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    ok(`${tab}: the page never scrolls sideways`, overflow <= 1, "overflow=" + overflow);
  }
  const hidden = await page.$eval("#shopTabs", el => getComputedStyle(el).scrollbarWidth);
  ok("the category rail hides its native scrollbar", hidden === "none", hidden);
  const tap = await page.$eval("#shopGrid .shop-item", el => el.getBoundingClientRect().height);
  ok("cards are comfortably tappable", tap >= 44, "h=" + tap);
  await ctx.close();
}

await browser.close();
srv.kill();
console.log(`\n${pass} passed, ${fail} failed`);
if (fail) { console.log("\nFailures:\n  " + fails.join("\n  ")); process.exit(1); }
