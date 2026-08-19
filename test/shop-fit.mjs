// Shop one-screenful QA. Proves the claim the layout is built on: the shop
// screen is exactly one viewport, at any device size, on every tab — nothing
// scrolls, nothing is clipped that the pager has not moved to another page.
//
// Run:  npm run test:fit
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const E = require("../lib/economy.js");
const { EMOTES } = require("../lib/rules.js");

const EXE = process.env.QA_CHROMIUM || (() => { try { return chromium.executablePath(); } catch { return undefined; } })();
const PORT = process.env.QA_PORT || 8102;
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
  buyableChests: E.BUYABLE_CHEST_IDS, maxBuyQty: E.MAX_CHEST_PURCHASE_QTY, maxOpenBatch: E.MAX_CHEST_OPEN_BATCH,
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
const PROFILE = {
  v: 2, econV: E.ECON_VERSION, id: "qa", name: "QA", coins: 120000, lp: 40,
  wins: 5, gamesPlayed: 20, bestStreak: 6, totalCorrect: 90, survivals: 8, eliminations: 12,
  owned: { avatars: ["av_bee"], frames: [], bombs: [], arrows: [], backgrounds: [], emotes: [] },
  botWins: { easy: 1, medium: 1, hard: 0 },
  equipped: { avatar: "av_bomb_bob", frame: "none", bomb: "classic", arrow: "classic", background: "none", emotes: ["em_wave"] },
  emoteState: { unlocked: ["em_wave", "em_thumbs", "em_heart"], equipped: ["em_wave"], max: 3 },
  chests: { wooden: 1, silver: 0, gold: 0, epic: 0, ultra: 0 },
  collection: { owned: 3, total: 120, pct: 3, byCategory: {
      avatars: { owned: 2, total: 30 }, frames: { owned: 0, total: 20 }, bombs: { owned: 1, total: 26 },
      arrows: { owned: 0, total: 26 }, backgrounds: { owned: 0, total: 18 } },
    byRarity: { common: { owned: 3, total: 40 }, uncommon: { owned: 0, total: 30 }, rare: { owned: 0, total: 24 },
      epic: { owned: 0, total: 16 }, legendary: { owned: 0, total: 8 }, prestige: { owned: 0, total: 2 } },
    chestExclusive: { owned: 0, total: 22 } },
  pityStatus: { sinceEpic: 3, sinceNew: 1, epicText: "3 chests since an Epic", newText: "1 chest since something new" },
  prizes: {}, achievements: [], seenPatch: "9.1.0"
};

const srv = spawn(process.execPath, ["test/qa-serve.js"], { env: { ...process.env, QA_PORT: String(PORT) }, stdio: "ignore" });
await sleep(700);
const browser = await chromium.launch({ executablePath: EXE });

/* Every viewport the shop has to hold, from a small phone in portrait to a
   short laptop — the two ends where "one screenful" is actually hard. */
const VIEWPORTS = [
  { name: "phone 390x844", w: 390, h: 844 },
  { name: "small phone 360x640", w: 360, h: 640 },
  { name: "phone landscape 844x390", w: 844, h: 390 },
  { name: "tablet 834x1112", w: 834, h: 1112 },
  { name: "short laptop 1366x700", w: 1366, h: 700 },
  { name: "laptop 1440x900", w: 1440, h: 900 },
  { name: "desktop 1920x1080", w: 1920, h: 1080 }
];
const TABS = ["featured", "chests", "bombs", "avatars", "arrows", "collection"];

/* Entrance animations translate and scale the cards on their way in, so a rect
   taken mid-flight measures where a card is FLYING FROM, not where it lives.
   Every tween is run to its end (which is also what applies GSAP's clearProps)
   before anything is measured — what is asserted is the settled layout. */
async function settle(page) {
  await page.evaluate(() => {
    if (window.gsap) gsap.globalTimeline.getChildren(true, true, true).forEach(t => { try { t.progress(1); } catch (e) {} });
  });
  await sleep(60);
}

async function openShop(page) {
  await page.evaluate(({ profile, catalog, economy }) => {
    window.__mock.server("profile_data", { profile, catalog, economy, freeAvatars: ["av_bomb_bob", "av_fuse_fiend"],
      daily: { date: "2026-07-24", completedToday: false, streak: 3, total: 9, inProgress: false, progressCount: 0, resetInMs: 3600000 },
      quickResponses: [] });
  }, { profile: PROFILE, catalog: CATALOG, economy: ECONOMY });
  await page.evaluate(() => document.querySelector('[data-nav="shop"]').click());
  await page.waitForSelector("#screen-shop.active", { timeout: 5000 });
  await sleep(320);
}

for (const vp of VIEWPORTS) {
  section(vp.name);
  const ctx = await browser.newContext({ viewport: { width: vp.w, height: vp.h } });
  const page = await ctx.newPage();
  page.on("dialog", d => d.accept().catch(() => {}));
  await ctx.addInitScript(() => {
    try {
      localStorage.setItem("spellbomb_tutorial_seen", "1");
      localStorage.setItem("spellbomb_sound_armed", "1");
      localStorage.setItem("spellbomb_featured_reveal", "0");
    } catch (e) {}
  });
  await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.__mock && !!window.__mock.socket, null, { timeout: 8000 });
  await page.evaluate(() => {
    for (const id of ["tutorialGate", "soundGate", "reconnectOverlay"]) {
      const el = document.getElementById(id);
      if (el) { el.classList.remove("show"); el.style.display = "none"; }
    }
  });
  await openShop(page);

  for (const tab of TABS) {
    await page.evaluate(t => document.querySelector(`#shopTabs [data-tab="${t}"]`).click(), tab);
    await sleep(700);
    await settle(page);
    const m = await page.evaluate(() => {
      const doc = document.documentElement;
      const screen = document.getElementById("screen-shop");
      const grid = document.getElementById("shopGrid");
      const pager = document.getElementById("shopPager");
      const gr = grid.getBoundingClientRect();
      const host = grid.querySelector(".shop-paged") || grid;
      // Same flattening the shop itself does (shopPageUnits): a display:contents
      // wrapper has no box, and measuring one reports an empty rect that
      // "fits" whatever it is compared against — which is exactly how a
      // clipped page passes a clipping test.
      const units = [];
      for (const k of host.children) {
        if (getComputedStyle(k).display === "contents") units.push(...k.children);
        else units.push(k);
      }
      const kids = units.filter(k => getComputedStyle(k).display !== "none");
      const overflow = kids.filter(k => k.getBoundingClientRect().bottom > gr.bottom + 1.5).length;
      return {
        pageScrollY: doc.scrollHeight - doc.clientHeight,
        pageScrollX: doc.scrollWidth - doc.clientWidth,
        screenH: screen.getBoundingClientRect().height,
        viewH: window.innerHeight,
        gridH: gr.height,
        visible: kids.length,
        overflow,
        pagerShown: !pager.hidden,
        pagerLabel: document.getElementById("shopPageLabel").textContent
      };
    });
    ok(`${tab}: the page does not scroll`, m.pageScrollY <= 1, `${m.pageScrollY}px of overflow`);
    ok(`${tab}: no sideways overflow`, m.pageScrollX <= 1, `${m.pageScrollX}px`);
    ok(`${tab}: the screen is exactly one viewport`, Math.abs(m.screenH - m.viewH) <= 1.5, `${m.screenH} vs ${m.viewH}`);
    ok(`${tab}: nothing visible is clipped`, m.overflow === 0, `${m.overflow} of ${m.visible} past the fold`);
    ok(`${tab}: the goods get real room`, m.gridH >= 120, `grid is ${Math.round(m.gridH)}px`);
    if (m.pagerShown) console.log(`      · paged ${m.pagerLabel} (${m.visible} visible)`);
  }

  // Walking to the last page must stay just as clean as page one.
  await page.evaluate(() => document.querySelector('#shopTabs [data-tab="avatars"]').click());
  await sleep(900);
  const paging = await page.evaluate(async () => {
    const pager = document.getElementById("shopPager");
    if (pager.hidden) return { paged: false, bad: 0, pages: 1 };
    const next = document.getElementById("shopPageNext");
    let bad = 0, pages = 1;
    while (!next.disabled && pages < 30) {
      next.click();
      await new Promise(r => setTimeout(r, 120));
      if (window.gsap) gsap.globalTimeline.getChildren(true, true, true).forEach(t => { try { t.progress(1); } catch (e) {} });
      await new Promise(r => setTimeout(r, 40));
      pages++;
      const grid = document.getElementById("shopGrid");
      const gr = grid.getBoundingClientRect();
      const units = [];
      for (const k of grid.children) {
        if (getComputedStyle(k).display === "contents") units.push(...k.children);
        else units.push(k);
      }
      const kids = units.filter(k => getComputedStyle(k).display !== "none");
      if (kids.some(k => k.getBoundingClientRect().bottom > gr.bottom + 1.5)) bad++;
      if (document.documentElement.scrollHeight - document.documentElement.clientHeight > 1) bad++;
    }
    return { paged: true, bad, pages };
  });
  if (paging.paged) ok(`avatars: every one of ${paging.pages} pages fits too`, paging.bad === 0, `${paging.bad} bad pages`);
  else ok("avatars: the whole roster fits in one view", true);

  await page.screenshot({ path: `test/screenshots/shop-fit-${vp.w}x${vp.h}.png` });
  await ctx.close();
}

/* ---- the shelf changes every day, and so does its height ----
   Featured is the one tab whose content is not fixed: a two-line name, a
   wordier source line or a background swatch as the billing item all change how
   tall the composition wants to be. A layout calibrated to whatever is on the
   shelf today is a layout that breaks tomorrow — so this walks a spread of
   pinned days through the two viewports where the fit is tightest. */
section("Featured: every day's shelf, not just today's");
{
  const DAYS = [20200, 20207, 20214, 20221, 20228, 20235, 20242, 20249, 20256, 20263, 20270, 20277];
  for (const vp of [{ name: "laptop 1440x900", w: 1440, h: 900 }, { name: "phone 390x844", w: 390, h: 844 }]) {
    let worst = null, bad = 0;
    for (const day of DAYS) {
      const featured = E.dailyFeaturedDeals(day * 86400000);
      const ctx = await browser.newContext({ viewport: { width: vp.w, height: vp.h } });
      const page = await ctx.newPage();
      await ctx.addInitScript((d) => {
        try {
          localStorage.setItem("spellbomb_tutorial_seen", "1");
          localStorage.setItem("spellbomb_sound_armed", "1");
          localStorage.setItem("spellbomb_featured_reveal", String(d));   // crate already opened
        } catch (e) {}
      }, featured.day);
      await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
      await page.waitForFunction(() => !!window.__mock && !!window.__mock.socket, null, { timeout: 8000 });
      await page.evaluate(() => {
        for (const id of ["tutorialGate", "soundGate", "reconnectOverlay"]) {
          const el = document.getElementById(id);
          if (el) { el.classList.remove("show"); el.style.display = "none"; }
        }
      });
      await page.evaluate(({ profile, catalog, economy }) => {
        window.__mock.server("profile_data", { profile, catalog, economy, freeAvatars: ["av_bomb_bob", "av_fuse_fiend"],
          daily: { date: "2026-07-24", completedToday: false, streak: 3, total: 9, inProgress: false, progressCount: 0, resetInMs: 3600000 },
          quickResponses: [] });
      }, { profile: PROFILE, catalog: CATALOG, economy: { ...ECONOMY, featured } });
      await page.evaluate(() => document.querySelector('[data-nav="shop"]').click());
      await page.waitForSelector("#screen-shop.active", { timeout: 5000 });
      await sleep(700);
      await settle(page);
      const m = await page.evaluate(() => {
        const grid = document.getElementById("shopGrid");
        const gr = grid.getBoundingClientRect();
        const units = [];
        for (const k of grid.children) {
          if (getComputedStyle(k).display === "contents") units.push(...k.children);
          else units.push(k);
        }
        const shown = units.filter(k => getComputedStyle(k).display !== "none");
        const over = shown.map(k => Math.round(k.getBoundingClientRect().bottom - gr.bottom))
          .filter(px => px > 1);
        return {
          over, shown: shown.length,
          scroll: document.documentElement.scrollHeight - document.documentElement.clientHeight
        };
      });
      if (m.over.length || m.scroll > 1) { bad++; worst = `day ${day}: over by ${m.over.join(",")}px, scroll ${m.scroll}`; }
      await ctx.close();
    }
    ok(`${vp.name}: all ${DAYS.length} pinned shelves fit their screen`, bad === 0, `${bad} bad — ${worst}`);
  }
}

await browser.close();
srv.kill();
console.log(`\n${pass} passed, ${fail} failed`);
if (fails.length) { console.log("\nFAILURES:"); fails.forEach(f => console.log("  · " + f)); }
process.exit(fail ? 1 : 0);
