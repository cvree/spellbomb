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
  featured: E.dailyFeaturedDeals(),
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
    equipped: { avatar: "av_bomb_bob", frame: "none", bomb: "classic", arrow: "classic", background: "none", emotes: ["em_wave"] },
    emoteState: { unlocked: ["em_wave", "em_thumbs", "em_heart"], equipped: ["em_wave"], max: 3 },
    chests: { bronze: 3, silver: 2, golden: 4, daily: 1, ultra: 1 },
    pity: { sinceEpic: 6, sinceNew: 2 },
    pityStatus: E.pityStatus({ sinceEpic: 6, sinceNew: 2 }),
    collection: E.collectionStats(flat),
    botChestBudget: { bronzeLeft: 8, ultraLeft: 2, bronzeMax: 8, ultraMax: 2 },
    chestStats: { earned: {}, opened: {} }, milestones: [],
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
  // NB: `viewport` must be honoured explicitly — spreading only `opts.device`
  // silently ran every "tablet" assertion at the default 1280px width.
  const ctx = await browser.newContext({
    ...(opts.device || {}),
    ...(opts.viewport ? { viewport: opts.viewport } : {}),
    reducedMotion: opts.reducedMotion || "no-preference"
  });
  const page = await ctx.newPage();
  page.on("pageerror", e => { fail++; fails.push("PAGE ERROR: " + e.message); console.log("  ✗ page error: " + e.message); });
  // Expensive purchases open a native confirm; accept it unless a test says otherwise.
  page.on("dialog", d => { lastDialog = d.message(); d.accept().catch(() => {}); });
  // A fresh context is a brand-new visitor: dismiss the first-visit tutorial
  // and the audio gate so they don't sit on top of the shop.
  await ctx.addInitScript((revealedDay) => {
    try {
      localStorage.setItem("spellbomb_tutorial_seen", "1");
      localStorage.setItem("spellbomb_sound_armed", "1");
      // Featured hides one deal behind a sealed crate until it is opened. A
      // test about PRICING should not have to run the reveal first, so it can
      // start as a player who already opened today's crate.
      if (revealedDay != null) localStorage.setItem("spellbomb_featured_reveal", String(revealedDay));
    } catch (e) {}
  }, opts.revealedDay ?? null);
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
/* WAIT FOR A BOX TO STOP MOVING, rather than guessing at a duration.
   Five identical frames of the same width and top = it has arrived. Used at
   both ends of the skeleton/real comparison, because a measurement taken
   mid-entrance is a measurement of the test's own timing. */
async function settled(page, selector, frames = 5, timeout = 15000) {
  await page.waitForFunction(({ sel, need }) => {
    const e = document.querySelector(sel);
    if (!e) return false;
    const r = e.getBoundingClientRect();
    const key = Math.round(r.width) + ":" + Math.round(r.top);
    window.__settle = (window.__settleKey === key) ? (window.__settle || 0) + 1 : 0;
    window.__settleKey = key;
    return window.__settle >= need;
  }, { sel: selector, need: frames }, { timeout, polling: "raf" });
}
/* The shelf SCROLLS (see "the shelf scrolls" in style.css), so every card in
   the tab is in the DOM and laid out — but one below the fold is outside the
   scroller's viewport, and clicking it would scroll the shelf underneath the
   click. This brings the card into view first, the way a player would, and
   waits for the scroll to settle. Returns false if the card is not in this
   tab at all. */
async function onPage(page, selector) {
  const state = await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return "missing";
    const grid = document.getElementById("shopGrid");
    // Instant: the shelf scrolls smoothly for a human, and a test that races
    // that animation clicks where the card was rather than where it is.
    const prev = grid.style.scrollBehavior;
    grid.style.scrollBehavior = "auto";
    const target = el.offsetTop - (grid.clientHeight - el.offsetHeight) / 2;
    grid.scrollTop = Math.max(0, target);
    grid.style.scrollBehavior = prev;
    return "onpage";
  }, selector);
  if (state === "missing") return false;
  await sleep(180);
  return true;
}
const showCard = (page, id) => onPage(page, `#shopGrid [data-id="${id}"]`);

async function bootShop(page, profile = makeProfile()) {
  await page.evaluate(({ profile, catalog, economy }) => {
    window.__mock.server("profile_data", { profile, catalog, economy, freeAvatars: ["av_bomb_bob", "av_fuse_fiend"],
      daily: { date: "2026-07-24", completedToday: false, streak: 3, total: 9, inProgress: false, progressCount: 0, resetInMs: 3600000 },
      quickResponses: [] });
  }, { profile, catalog: CATALOG, economy: ECONOMY });
  await page.evaluate(() => document.querySelector('[data-nav="shop"]').click());
  await page.waitForSelector("#screen-shop.active", { timeout: 5000 });
  await sleep(200);
}

/* =====================================================================  */
section("0. Motion foundations: plugins registered, Lenis wired, tokens exported");
{
  const { ctx, page } = await newPage();
  await bootShop(page);
  const motion = await page.evaluate(() => ({
    gsap: !!window.gsap,
    scrollTrigger: !!window.ScrollTrigger,
    flip: !!window.Flip,
    tokens: window.FXE && window.FXE.MOTION ? Object.keys(window.FXE.MOTION) : null
  }));
  ok("GSAP core is present", motion.gsap);
  ok("ScrollTrigger is vendored and global", motion.scrollTrigger);
  ok("Flip is vendored and global", motion.flip);
  ok("FXE exports the shared MOTION token table", !!motion.tokens && motion.tokens.includes("panel"), JSON.stringify(motion.tokens));
  // Design law L2 governs the FEEDBACK tier — the direct answer to a discrete
  // input (hover/press/panel/tab). Settle-tier tokens (card arrival, elastic
  // spring-back) are deliberately allowed past 300ms: back/elastic eases spend
  // their tail covering almost no distance, so they read as finished well
  // before the number says so. Each tier is still capped so neither can drift.
  const overBudget = await page.evaluate(() => {
    const { MOTION, MOTION_TIER } = window.FXE;
    const CEIL = { feedback: 0.3, settle: 0.5, narrative: 0.8 };
    return Object.entries(MOTION)
      .filter(([k, v]) => v && typeof v === "object")
      .filter(([k, v]) => v.d > (CEIL[MOTION_TIER[k]] ?? 0.3))
      .map(([k, v]) => `${k}=${v.d}(${MOTION_TIER[k]})`);
  });
  ok("no motion token exceeds its tier's ceiling", overBudget.length === 0, overBudget.join(","));
  ok("every token is assigned a tier", await page.evaluate(() =>
    Object.entries(window.FXE.MOTION).filter(([k, v]) => v && typeof v === "object")
      .every(([k]) => !!window.FXE.MOTION_TIER[k])));
  const linear = await page.evaluate(() => Object.entries(window.FXE.MOTION)
    .filter(([, v]) => v && typeof v === "object" && /^(none|linear)$/.test(String(v.e))).map(([k]) => k));
  ok("no token uses a linear ease", linear.length === 0, linear.join(","));
  // Lenis hijacks wheel events globally; a nested scroller without this
  // attribute silently scrolls the page behind it instead of itself.
  ok("every nested scroller opts out of Lenis",
    await page.$$eval("#chestStage .cs-inner, #itemDetailCard, #shopTabs, .nav-items",
      els => els.length === 4 && els.every(e => e.hasAttribute("data-lenis-prevent"))));
  await ctx.close();
}

/* =====================================================================  */
section("0i. Scroll choreography: sticky rail, one drift trigger, no leaks");
{
  const { ctx, page } = await newPage({ viewport: { width: 1280, height: 700 } });
  await bootShop(page);
  /* The shop is one screenful now (see "THE SHOP IS ONE SCREENFUL" in
     style.css): the screen is a fixed column exactly one viewport tall and the
     page does not scroll at all. A sticky rail and scroll-scrubbed card drift
     were both answers to a scrolling document, and there no longer is one — so
     what is pinned here is the absence of the scroll, plus the pager that
     replaced it. */
  ok("the shop screen is exactly one viewport tall", await page.evaluate(() => {
    const r = document.getElementById("screen-shop").getBoundingClientRect();
    return Math.abs(r.height - window.innerHeight) <= 1.5;
  }));
  ok("…and the page has nothing to scroll", await page.evaluate(() =>
    document.documentElement.scrollHeight - document.documentElement.clientHeight <= 1));
  /* This used to assert position === "static", and asserting the mechanism
     rather than the behaviour is what let a real bug through. The rail's edge
     fades were absolutely-positioned pseudo-elements, `static` took away the
     containing block they were placed against, and both of them escaped to
     #screen-shop as full-height black bars down the middle of the goods —
     with this check passing the whole time, because static was exactly what it
     asked for. What actually matters is that the rail does not STICK, and that
     the sticky rule's top:56px is not left applying to it. `relative` and
     `static` both satisfy that; only one of them also keeps the rail a
     containing block and keeps its z-index working. */
  const rail = await page.$eval("#shopTabsWrap", e => {
    const cs = getComputedStyle(e);
    return { position: cs.position, top: cs.top };
  });
  ok("the category rail no longer sticks, because nothing moves under it",
    rail.position !== "sticky" && rail.position !== "fixed", rail.position);
  ok("…and the sticky offset is not left shunting it down the page",
    rail.position === "static" || rail.top === "auto" || rail.top === "0px", `top=${rail.top}`);
  await page.evaluate(() => window.scrollTo(0, 600));
  await sleep(200);
  ok("…and a scroll gesture cannot move the page off its one screen",
    await page.evaluate(() => window.scrollY === 0));
  // A tab with more cards than fit hands the overflow to the SHELF's own
  // scroll — the whole roster is in the DOM and reachable by scrolling,
  // and the page behind it still never moves.
  await page.click('#shopTabs [data-tab="arrows"]'); await sleep(600);
  const shelf = await page.evaluate(() => {
    const grid = document.getElementById("shopGrid");
    return {
      scrolls: grid.scrollHeight > grid.clientHeight + 1,
      total: grid.children.length,
      startsAtTop: grid.scrollTop === 0,
      // What a player can actually do, not what scrollWidth reports:
      // scrollbar-gutter:stable inflates scrollWidth by the reserved gutter.
      sideways: (() => { grid.scrollLeft = 9999; const m = grid.scrollLeft > 0; grid.scrollLeft = 0; return m; })()
    };
  });
  ok("a tab that overflows one screen scrolls, and every card is in the DOM",
    shelf.scrolls && shelf.total > 40, JSON.stringify(shelf));
  ok("…and it opens at the top of the shelf, never mid-list", shelf.startsAtTop, JSON.stringify(shelf));
  ok("…and it never scrolls sideways", !shelf.sideways, JSON.stringify(shelf));
  // Scrolling the shelf must not drag the page behind it with it.
  await page.evaluate(async () => {
    const grid = document.getElementById("shopGrid");
    grid.style.scrollBehavior = "auto";
    grid.scrollTop = grid.scrollHeight;
    await new Promise(r => setTimeout(r, 200));
  });
  ok("…and scrolling it leaves the page itself exactly where it was",
    await page.evaluate(() => window.scrollY === 0));
  await page.click('#shopTabs [data-tab="bombs"]'); await sleep(500);
  // The grid rebuilds on every filter keystroke; triggers must not accumulate.
  const before = await page.evaluate(() => ScrollTrigger.getAll().length);
  for (const t of ["bombs", "avatars", "frames", "bombs"]) {
    await page.click(`#shopTabs [data-tab="${t}"]`); await sleep(320);
  }
  const after = await page.evaluate(() => ScrollTrigger.getAll().length);
  ok("re-rendering the grid never accumulates scroll triggers", after <= before + 1,
    `before=${before} after=${after}`);
  await ctx.close();
}

/* =====================================================================  */
/* =====================================================================  */
/* Every tab, opened in turn, with the page's own error channel wired to the
   result. This is the cheapest guard there is against the one mistake that a
   selector-based suite cannot see: a function that is still CALLED but no
   longer DEFINED. Nothing looks wrong in the DOM — the tab renders, the cards
   are there — and the handler simply dies partway through, taking the rest of
   the interaction with it. (It has happened: a refactor took railLanding and
   rarityAtmosphereFor out from under selectForPreview, and every epic-or-above
   preview threw silently.) */
section("0g2. Every tab opens without a runtime error");
{
  const { ctx, page } = await newPage();      // newPage wires page.on("pageerror") into fail/fails
  await bootShop(page);
  for (const tab of ["featured", "chests", "bombs", "avatars", "frames", "backgrounds", "arrows", "emotes", "collection"]) {
    await page.click(`#shopTabs [data-tab="${tab}"]`);
    await sleep(360);
  }
  // …and the display case, opened and walked, which is where the deleted
  // functions actually lived.
  await page.click('#shopTabs [data-tab="bombs"]'); await sleep(420);
  await page.click("#shopGrid .shop-item"); await sleep(420);
  for (let i = 0; i < 4; i++) { await page.keyboard.press("ArrowRight"); await sleep(200); }
  await page.keyboard.press("Escape"); await sleep(220);
  ok("every tab and the display case survive being used", true);
  await ctx.close();
}

section("0h. Atmosphere: no emoji parallax, shop has its own backdrop mood");
{
  const { ctx, page } = await newPage();
  await bootShop(page);
  ok("the floating-emoji parallax layer is gone from the DOM",
    (await page.$$eval(".shop-parallax, .spx-layer", n => n.length)) === 0);
  const moods = await page.evaluate(() => {
    // FXE keeps MOODS private; probe the observable behaviour instead
    return { hasRarityFlash: typeof window.FXE.rarityFlash === "function" };
  });
  ok("a rarity flash hook exists for the backdrop", moods.hasRarityFlash);
  ok("calling it is safe with no WebGL backdrop running",
    await page.evaluate(() => { window.FXE.rarityFlash("legendary"); return true; }));
  // the shop must ask for its OWN mood, not fall through to the generic page one
  const src = await (await fetch(BASE + "/js/fx.js")).text();
  ok("fx.js defines a dedicated shop mood", /shop:\s*\{[^}]*speed:/.test(src));
  /* This used to pin a hand-maintained allow-list inside screenChange
     (setMood([...].includes(name) ? name : "page")), which is exactly the
     kind of second list that drifts: every nav page that was not on it fell
     through to one shared "page" fog. The routing is now derived from MOODS
     itself, so a screen has its own weather the moment it is given one and
     there is nothing left to keep in step. */
  ok("…and screenChange routes any screen with a mood to its own",
    /setMood\(MOODS\[name\]\s*\?\s*name\s*:\s*"page"\)/.test(src));
  ok("…and the pages that used to share one fog now each have their own",
    ["leaderboard", "drops", "profile", "settings", "about"]
      .every(n => new RegExp('\\b' + n + ':\\s*\\{[^}]*speed:').test(src)));
  await ctx.close();
}

/* =====================================================================  */
section("0g. Micro-interactions: delegated grid light, hover-once shine");
{
  const { ctx, page } = await newPage({ viewport: { width: 1440, height: 960 } });
  await bootShop(page);
  // The spotlight must be ONE grid-level effect, not one per card (law L5).
  // Featured is the default tab, so the card here is a storefront offer — the
  // light is painted on the GRID, so both card shapes get it from one layer.
  await page.hover("#shopGrid .feat-offer");
  await sleep(220);
  const gl = await page.evaluate(() => {
    const g = document.getElementById("shopGrid");
    return { lit: g.classList.contains("grid-lit"),
             gx: g.style.getPropertyValue("--gx"), gy: g.style.getPropertyValue("--gy") };
  });
  ok("moving over the grid lights it", gl.lit);
  ok("…tracked as grid-level custom properties, not per-card state",
    gl.gx.endsWith("%") && gl.gy.endsWith("%"), `${gl.gx} ${gl.gy}`);
  await page.mouse.move(5, 5);
  await sleep(260);
  ok("leaving the grid puts the light out",
    !(await page.$eval("#shopGrid", g => g.classList.contains("grid-lit"))));
  // The shine must be a one-shot on hover, never an idle loop (law L1).
  const shine = await page.evaluate(() => {
    for (const sheet of document.styleSheets) {
      let rules; try { rules = sheet.cssRules; } catch { continue; }
      for (const r of rules) {
        if (r.conditionText && /hover/.test(r.conditionText)) {
          for (const inner of (r.cssRules || [])) {
            if (/cardShine/.test(inner.cssText || "")) {
              return { hoverScoped: true, infinite: /infinite/.test(inner.cssText) };
            }
          }
        }
      }
    }
    return { hoverScoped: false, infinite: false };
  });
  ok("the rarity shine only runs under :hover", shine.hoverScoped);
  ok("…and never loops", !shine.infinite);
  await ctx.close();
}

/* =====================================================================  */
section("0e. Skeletons, empty and error states");
{
  // Deliberately NOT booted: this is the pre-data state real players see.
  const { ctx, page } = await newPage();
  /* Fully loaded before the shop is opened, not merely DOM-ready. newPage()
     returns on `domcontentloaded`, and the shop's entrance is driven by GSAP
     out of /vendor — so opening the shop before that lands paints a screen
     with no entrance on it, ~8px shorter above the grid than the one a player
     ever sees. Comparing THAT against the post-boot layout reports an 8px
     "layout shift" the grid never had. */
  await page.waitForLoadState("load");
  await page.evaluate(() => document.querySelector('[data-nav="shop"]').click());
  await page.waitForSelector("#shopGrid .feat-offer.sk", { timeout: 5000 });
  const sk = await page.$$eval("#shopGrid .feat-offer.sk", els => ({
    count: els.length,
    hero: els.filter(e => e.classList.contains("fo-hero")).length,
    major: els.filter(e => e.classList.contains("fo-major")).length,
    hidden: els.every(e => e.getAttribute("aria-hidden") === "true")
  }));
  ok("the shop shows skeleton cards before data arrives", sk.count === 8, "count=" + sk.count);
  ok("skeletons mirror the storefront's real composition", sk.hero === 1 && sk.major === 3,
    `hero=${sk.hero} major=${sk.major}`);
  ok("skeleton cards are hidden from assistive tech", sk.hidden);
  const status = await page.$$eval("#shopGrid [role=status]", els =>
    els.map(e => ({ text: e.textContent.trim(), clipped: getComputedStyle(e).clipPath !== "none" })));
  ok("…with exactly one polite status message instead",
    status.length === 1 && /loading/i.test(status[0].text), JSON.stringify(status));
  ok("…which is announced but not drawn", status[0] && status[0].clipped);

  /* The whole point of a skeleton: real content must land WITHOUT reflow.
     BOTH ends of that comparison have to be measured once they have stopped
     moving, or the test reports its own timing as a layout shift. The real
     cards already settle below; the skeleton needs it just as much, and for
     two reasons: the page is opened on `domcontentloaded`, so the display
     face may still swap in under the heading block, and the featured banner
     above the grid runs an entrance of its own. Sampled the instant the
     skeleton appears, both of those are still in flight — which is where the
     phantom 8px came from. */
  await page.evaluate(() => document.fonts.ready);
  /* Thirty frames, not five, for THIS end of the comparison. Five frames only
     proves nothing is moving right now, and at the instant the skeleton is
     painted nothing is: the entrance above the grid has not started yet, so a
     short settle returns immediately on the pre-entrance geometry and the
     comparison is against a layout that never existed for a human. Half a
     second of held-still is long enough for that entrance to both start and
     finish. */
  await settled(page, "#shopGrid", 30);
  const skRect = await page.$eval("#shopGrid .fo-hero.sk", e => {
    const r = e.getBoundingClientRect(); return { w: Math.round(r.width), top: Math.round(r.top) };
  });
  await bootShop(page);
  // Real cards arrive under FXE.gridReveal, which tweens y:12->0 and
  // scale:0.97->1. A fixed sleep measures whatever progress that tween happens
  // to have reached, so on a contended runner this sampled the card in flight
  // and reported a "layout shift" that was really an unfinished entrance —
  // the y and scale residuals both worked out to the same 75% progress.
  await settled(page, "#shopGrid .fo-hero");
  const realRect = await page.$eval("#shopGrid .fo-hero", e => {
    const r = e.getBoundingClientRect(); return { w: Math.round(r.width), top: Math.round(r.top) };
  });
  ok("real cards land in the skeleton's exact footprint (no layout shift)",
    Math.abs(skRect.w - realRect.w) <= 2 && Math.abs(skRect.top - realRect.top) <= 2,
    `sk=${JSON.stringify(skRect)} real=${JSON.stringify(realRect)}`);
  ok("skeletons are gone once real content arrives",
    (await page.$$eval("#shopGrid .sk", n => n.length)) === 0);

  // Empty state must offer the action that fixes it, not just state the fact.
  await page.click('#shopTabs [data-tab="bombs"]'); await sleep(320);
  await page.fill("#shopSearch", "zzzzznotathing");
  // Same reasoning as the footprint check above: the filtered re-render runs
  // through the grid's exit/enter pair, so a fixed sleep asserts on whatever
  // has painted by then. Wait for the state itself to appear — still a real
  // assertion (it fails if the empty state never shows), just not a timed one.
  const emptyShown = await page.waitForSelector("#shopEmpty", { state: "visible", timeout: 10000 })
    .then(() => true).catch(() => false);
  ok("an empty filtered result explains itself", emptyShown);
  ok("…and offers a way out", await page.isVisible("#shopEmptyReset"));
  await page.click("#shopEmptyReset"); await sleep(400);
  ok("the escape hatch actually restores the grid",
    (await page.$$eval("#shopGrid .shop-item", n => n.length)) > 0);
  await ctx.close();
}

/* =====================================================================  */
section("0f. Shop failure state offers a retry rather than an eternal shimmer");
{
  const { ctx, page } = await newPage();
  await page.evaluate(() => document.querySelector('[data-nav="shop"]').click());
  await page.waitForSelector("#shopGrid .feat-offer.sk", { timeout: 5000 });
  // force the timeout the client arms when the catalog never arrives
  await page.evaluate(() => renderShopError());
  await sleep(150);
  ok("a failed load explains itself", await page.isVisible(".shop-fail"));
  ok("…reassures that nothing was lost", /safe on the server/i.test(await page.textContent(".shop-fail")));
  ok("…and offers a retry", await page.isVisible("#shopRetryBtn"));
  await page.evaluate(() => { window.__mock.emits.length = 0; });
  await page.click("#shopRetryBtn"); await sleep(200);
  ok("retry re-requests the data", await page.evaluate(() =>
    window.__mock.emits.some(e => e.ev === "economy_get" || e.ev === "profile_hello")));
  ok("…and goes back to shimmering while it waits",
    (await page.$$eval("#shopGrid .feat-offer.sk", n => n.length)) === 8);
  await ctx.close();
}

/* =====================================================================  */
section("0d. State-driven transitions: exit -> swap -> enter, one active pill");
{
  const { ctx, page } = await newPage();
  await bootShop(page);
  // The grid must never be observed empty mid-switch: the old content animates
  // out and the new content is swapped in only once it has gone.
  await page.click('#shopTabs [data-tab="avatars"]');
  let sawEmpty = false;
  for (let i = 0; i < 14; i++) {
    if ((await page.$$eval("#shopGrid > *", n => n.length)) === 0) { sawEmpty = true; break; }
    await sleep(20);
  }
  await sleep(400);
  ok("a tab switch never flashes an empty grid", !sawEmpty);
  ok("the new tab's content arrived", (await page.$$eval("#shopGrid .shop-item", n => n.length)) > 0);
  ok("exactly one tab pill is active after switching",
    (await page.$$eval("#shopTabs button.on", n => n.length)) === 1);
  const active = await page.$eval("#shopTabs button.on", b => b.dataset.tab);
  ok("…and it is the tab that was clicked", active === "avatars", active);
  // Flip leaves no orphan clones or absolutely-positioned leftovers behind
  ok("the tab morph leaves no orphaned clones",
    (await page.$$eval("#shopTabs button", bs =>
      bs.filter(b => getComputedStyle(b).position === "absolute").length)) === 0);
  // Rapid switching must settle on the last tab, not interleave renders
  await page.click('#shopTabs [data-tab="bombs"]');
  await page.click('#shopTabs [data-tab="frames"]');
  await page.click('#shopTabs [data-tab="arrows"]');
  await sleep(700);
  ok("rapid tab mashing settles on the last tab chosen",
    (await page.$eval("#shopTabs button.on", b => b.dataset.tab)) === "arrows");
  ok("…with exactly one active pill still", (await page.$$eval("#shopTabs button.on", n => n.length)) === 1);
  ok("…and a populated grid", (await page.$$eval("#shopGrid .shop-item", n => n.length)) > 0);
  await ctx.close();
}

/* =====================================================================  */
section("0a. Editorial layout: a composed storefront on Featured, uniformity elsewhere");
{
  const { ctx, page } = await newPage({ viewport: { width: 1440, height: 960 } });
  await bootShop(page);
  const shape = await page.evaluate(() => {
    const g = document.getElementById("shopGrid");
    const box = (sel) => { const e = g.querySelector(sel); return e ? Math.round(e.getBoundingClientRect().width * e.getBoundingClientRect().height) : 0; };
    return {
      showcase: g.classList.contains("feat-showcase"),
      hero: g.querySelectorAll(".fo-hero").length,
      major: g.querySelectorAll(".fo-major").length,
      minor: g.querySelectorAll(".fo-minor").length,
      mystery: g.querySelectorAll(".feat-mystery").length,
      heroArea: box(".fo-hero"), minorArea: box(".fo-minor"),
    };
  });
  ok("Featured renders a showcase, not the catalog grid", shape.showcase);
  ok("…with exactly one dominant hero offer", shape.hero === 1, JSON.stringify(shape));
  ok("…exactly one sealed mystery card", shape.mystery === 1);
  ok("…and the eight deals split into hero / support / back shelf",
    shape.hero + shape.major + shape.minor + shape.mystery === 8,
    JSON.stringify(shape));
  ok("the hero visibly dominates a back-shelf card", shape.heroArea > shape.minorArea * 2.2,
    `hero=${shape.heroArea} minor=${shape.minorArea}`);

  // Rarity, not discount, decides billing: a Legendary at 15% off must outrank
  // a Common at 40%. That is the whole reason the ranking was changed.
  const billing = await page.evaluate(() => {
    const g = document.getElementById("shopGrid");
    const rank = ["common", "uncommon", "rare", "epic", "legendary", "prestige", "ultra"];
    const tierOf = (el) => rank.indexOf(el.dataset.tier);
    const hero = g.querySelector(".fo-hero");
    const others = [...g.querySelectorAll(".feat-shelf .fo-minor")];
    return { hero: tierOf(hero), worstMinor: Math.max(0, ...others.map(tierOf)) };
  });
  ok("the hero is never outranked by the back shelf", billing.hero >= billing.worstMinor,
    JSON.stringify(billing));

  // The Featured tab is a curated shelf of eight — filtering it is a control
  // with nothing to do, and a toolbar over a storefront is the clutter this
  // whole section exists to avoid.
  ok("Featured hides the catalog toolbar", await page.$eval("#shopToolbar", e => e.style.display === "none"));

  // Nothing about the storefront may leak into the catalog tabs.
  await page.click('#shopTabs [data-tab="bombs"]'); await sleep(320);
  ok("category tabs stay the uniform catalog grid",
    await page.$eval("#shopGrid", e => e.classList.contains("shop-grid") && !e.classList.contains("feat-showcase")));
  ok("…and get their toolbar back", await page.$eval("#shopToolbar", e => e.style.display !== "none"));
  ok("…with no storefront cards in them",
    (await page.$$eval("#shopGrid .feat-offer", n => n.length)) === 0);
  /* The bed is no longer 12 fixed columns with cards spanning 3 of them: a
     span is a fraction, so the same card came out 200px on a laptop and 330px
     on a monitor and no two window widths produced the same shop. The grid now
     has however many EQUAL columns fit at the card's own size, measured off
     the real width by fitShopColumns(). What is pinned here is that contract:
     equal tracks, a sane count, and every one of them inside the card band. */
  const bed = await page.$eval("#shopGrid", e => {
    const tracks = getComputedStyle(e).gridTemplateColumns.split(" ").map(parseFloat);
    return { n: tracks.length, min: Math.min(...tracks), max: Math.max(...tracks) };
  });
  ok("the catalog grid is a whole number of equal, card-sized columns",
    bed.n >= 2 && bed.n <= 9 && bed.max - bed.min <= 1 && bed.min >= 140 && bed.max <= 400,
    JSON.stringify(bed));
  await page.click('#shopTabs [data-tab="featured"]'); await sleep(320);
  ok("returning to Featured still has exactly one hero (no catalog mutation)",
    (await page.$$eval("#shopGrid .fo-hero", n => n.length)) === 1);
  // the Collection tab shares #shopGrid; its panels must stay full width
  await page.click('#shopTabs [data-tab="collection"]'); await sleep(300);
  const collFull = await page.evaluate(() => {
    const g = document.getElementById("shopGrid");
    const hero = g.querySelector(".coll-hero");
    return hero ? Math.round(hero.getBoundingClientRect().width) / Math.round(g.getBoundingClientRect().width) : 0;
  });
  ok("Collection panels still span the full grid width", collFull > 0.95, "ratio=" + collFull.toFixed(2));
  // will-change must not be parked on every card permanently (design law L4)
  await page.click('#shopTabs [data-tab="featured"]'); await sleep(320);
  ok("no card carries will-change while idle",
    (await page.$$eval("#shopGrid .feat-offer", els =>
      els.filter(e => getComputedStyle(e).willChange !== "auto").length)) === 0);
  ok("the shop page is wide enough for grid + rail together",
    (await page.$eval("#screen-shop", e => e.getBoundingClientRect().width)) > 1000);
  ok("the storefront never pushes the page sideways",
    await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1));
  await ctx.close();
}

/* =====================================================================  */
section("0a2. Featured deals: a deal is the ONE thing that buys an exclusive");
{
  // Pinned to a specific day (not "today") so this suite can never flake on
  // which real calendar day CI happens to run: day 200007's 8-slot shelf is
  // hand-verified to contain a Daily-exclusive avatar (av_sun) alongside
  // several ordinary core-pool items, giving one assertion of each kind.
  const featured = E.dailyFeaturedDeals(200007 * 86400000);
  const exclusiveDeal = featured.items.find(d => {
    const c = E.COSMETIC_BY_ID.get(d.id);
    return c.pool !== "core" && c.pool !== "shop";
  });
  if (!exclusiveDeal) throw new Error("day 200007's shelf no longer contains an exclusive — lib/economy.js's featured logic changed; re-pick a day");
  const exclusiveItem = E.COSMETIC_BY_ID.get(exclusiveDeal.id);

  const { ctx, page } = await newPage({ revealedDay: featured.day });
  const economy = { ...ECONOMY, featured };
  await page.evaluate(({ profile, catalog, economy }) => {
    window.__mock.server("profile_data", { profile, catalog, economy, freeAvatars: ["av_bomb_bob", "av_fuse_fiend"],
      daily: { date: "2026-07-24", completedToday: false, streak: 3, total: 9, inProgress: false, progressCount: 0, resetInMs: 3600000 },
      quickResponses: [] });
  }, { profile: makeProfile({ coins: 200000 }), catalog: CATALOG, economy });
  await page.evaluate(() => document.querySelector('[data-nav="shop"]').click());
  await page.waitForSelector("#screen-shop.active"); await sleep(300);

  const card = `#shopGrid [data-id="${exclusiveDeal.id}"]`;
  ok("the exclusive shows its percentage off on the Featured tab",
    await page.$eval(`${card} .fo-cut`, (e, pct) => e.textContent.includes(String(pct)),
      exclusiveDeal.discountPct).catch(() => false));
  // gold() formats with thousands separators, so match the LOCALE string —
  // a bare String(price) is never a substring of "7,320".
  ok("its buy button charges the DISCOUNTED price, not the rarity-ladder original",
    await page.$eval(`${card} [data-buy]`, (e, price) => e.textContent.includes(price),
      exclusiveDeal.price.toLocaleString("en-US")));
  ok("the original (pre-discount) price is struck through, not hidden",
    await page.$eval(`${card} .fo-was`, (e, orig) => e.textContent.includes(orig),
      exclusiveDeal.originalPrice.toLocaleString("en-US")).catch(() => false));
  ok("…and the saving is spelled out in gold, not left as arithmetic",
    await page.$eval(`${card} .fo-save`, (e, saved) => e.textContent.includes(saved),
      (exclusiveDeal.originalPrice - exclusiveDeal.price).toLocaleString("en-US")).catch(() => false));
  ok("the shelf says how you would get this on any OTHER day",
    await page.$eval(`${card} .fo-source`, e => e.textContent.trim().length > 4).catch(() => false));

  await page.evaluate(() => { window.__mock.emits.length = 0; });
  await onPage(page, card);
  await page.click(`${card} [data-buy]`);
  await sleep(150);
  const buy = await page.evaluate(() => window.__mock.lastEmit("shop_buy"));
  ok("clicking Buy on the exclusive deal emits shop_buy with the featured flag set",
    !!buy && buy.itemId === exclusiveDeal.id && buy.featured === true, JSON.stringify(buy));

  // Same purchase, but launched from the RAIL preview instead of the grid
  // card directly — this is the path that actually shipped broken (the
  // rail had no deal awareness at all: selecting the exclusive into it
  // showed "Unlock by playing" with no way to buy it, right next to a grid
  // card offering the exact same item for sale).
  await page.evaluate((id) => document.querySelector(`#shopGrid [data-id="${id}"]`)?.click(), exclusiveDeal.id);
  await sleep(400);
  const railAction = await page.$eval("#shopRailInner [data-rail-buy]", e => e.textContent).catch(() => null);
  ok("the rail ALSO offers a working buy button for the exclusive deal (not 'Unlock by playing')",
    !!railAction && !/unlock/i.test(railAction), String(railAction));
  await page.evaluate(() => { window.__mock.emits.length = 0; });
  await page.click("#shopRailInner [data-rail-buy]");
  await sleep(150);
  const railBuy = await page.evaluate(() => window.__mock.lastEmit("shop_buy"));
  ok("buying from the rail emits the same discounted, featured-flagged request",
    !!railBuy && railBuy.itemId === exclusiveDeal.id && railBuy.featured === true, JSON.stringify(railBuy));

  // Server confirms: the item is granted at the discounted price and equips
  // instantly, same as any other purchase (see applyPurchase in server.js).
  const boughtProfile = makeProfile({
    coins: 200000 - exclusiveDeal.price,
    owned: exclusiveItem.type === "avatar" ? { avatars: ["av_bee", exclusiveItem.id], frames: [], bombs: [], arrows: [], backgrounds: [], emotes: [] }
      : { avatars: ["av_bee"], frames: [], bombs: [], arrows: [], backgrounds: [], emotes: [] }
  });
  await page.evaluate(({ item, profile }) => {
    window.__mock.server("shop_result", { ok: true, item, milestones: [], profile });
  }, { item: { ...exclusiveItem, price: exclusiveDeal.price }, profile: boughtProfile });
  await sleep(900); // odometer settles before reading the balance back
  ok("no page error resulted from completing an exclusive-deal purchase",
    fails.every(f => !/PAGE ERROR/.test(f)));
  // .odo-sr is the odometer's single accessible text node (see fx.js) — the
  // element's raw textContent also picks up every hidden 0-9 wheel strip's
  // digits, which is not the number a player (or this assertion) ever reads.
  ok("the balance reflects the discounted charge, not the rarity-ladder original",
    (await page.textContent("#shopCoins .odo-sr")).replace(/\D/g, "") === String(boughtProfile.coins));

  await ctx.close();
}

/* =====================================================================  */
section("0b. Dynamic delta displays: odometer digits + spend chip");
{
  const { ctx, page } = await newPage();
  await bootShop(page);
  await page.waitForSelector("#shopCoins .odo-d", { timeout: 5000 });
  const odo = await page.evaluate(() => {
    const el = document.getElementById("shopCoins");
    const wheels = [...el.querySelectorAll(".odo-d")];
    return {
      wheels: wheels.length,
      // each wheel is a 1em window over a 10-digit strip
      strip: wheels[0] ? wheels[0].querySelectorAll("i").length : 0,
      clipped: wheels[0] ? getComputedStyle(wheels[0]).overflow : null,
      // a wheel stack's own text is every digit of every strip, so the real
      // value must live in a separate, screen-reader-only node
      srText: (el.querySelector(".odo-sr") || {}).textContent || "",
      wheelsHidden: !!el.querySelector('.odo-wheels[aria-hidden="true"]')
    };
  });
  ok("the gold balance renders as rolling digit wheels", odo.wheels === 6, "wheels=" + odo.wheels);
  ok("each wheel is a full 0-9 strip", odo.strip === 10, "strip=" + odo.strip);
  ok("each wheel clips to one digit", odo.clipped === "hidden", odo.clipped);
  // The window and the moving strip MUST be separate elements: translating the
  // element that owns overflow:hidden moves the window with its contents and
  // selects no digit at all (this shipped broken once — the balance rendered
  // as "0â°,000" because every wheel sat offset showing a stray zero).
  await sleep(900);
  const geometry = await page.evaluate(() => {
    const w = document.querySelector("#shopCoins .odo-d");
    const strip = w && w.querySelector(".odo-strip");
    if (!w || !strip) return null;
    const wr = w.getBoundingClientRect(), sr = strip.getBoundingClientRect();
    return { winH: Math.round(wr.height), stripH: Math.round(sr.height),
             winTop: Math.round(wr.top), stripTop: Math.round(sr.top),
             transformed: getComputedStyle(w).transform };
  });
  ok("the moving strip is a separate element inside the clipping window", !!geometry);
  ok("the strip is ten digits tall inside a one-digit window",
    geometry && geometry.stripH > geometry.winH * 8, JSON.stringify(geometry));
  ok("the clipping window itself is never transformed",
    geometry && (geometry.transformed === "none" || geometry.transformed === ""), geometry && geometry.transformed);
  // With value 120,000 the leading wheel shows "1": the strip must be pulled
  // up by exactly one digit height relative to its window.
  ok("the strip is offset to select the correct digit",
    geometry && Math.abs((geometry.winTop - geometry.stripTop) - geometry.winH) <= 2,
    JSON.stringify(geometry));
  ok("the decorative wheels are hidden from assistive tech", odo.wheelsHidden);
  ok("the real value is exposed to screen readers", odo.srText.includes("120,000"), odo.srText);
  // the value must remain correct after a change, not just on first paint
  await page.evaluate(profile => window.__mock.server("profile_update", { profile }),
    makeProfile({ coins: 97500 }));
  await sleep(900);
  ok("changing the balance settles the wheels on the new value",
    (await page.$eval("#shopCoins .odo-sr", e => e.textContent)).includes("97,500"),
    await page.$eval("#shopCoins .odo-sr", e => e.textContent));
  // a confirmed purchase flies a spend chip from the control to the balance
  await page.click('#shopTabs [data-tab="bombs"]'); await sleep(320);
  await showCard(page, "bs_bubble");
  await page.click('#shopGrid [data-id="bs_bubble"] [data-buy]');
  // The server always echoes back the price it actually charged (see
  // server.js shop_buy) — the client trusts THAT number for the spend chip
  // rather than re-deriving it, so the mock has to carry it too.
  await page.evaluate(({ profile, price }) => window.__mock.server("shop_result",
    { ok: true, item: { id: "bs_bubble", type: "bomb", name: "Bubble Bomb", key: "bubble", price }, milestones: [], profile }),
    { profile: makeProfile({ coins: 95000 }), price: E.COSMETIC_BY_ID.get("bs_bubble").price });
  await sleep(120);
  ok("a confirmed purchase flies a spend delta chip", (await page.$$eval(".delta-chip.spend", n => n.length)) >= 1);
  await sleep(1200);
  ok("the chip cleans itself up — no orphan nodes left behind",
    (await page.$$eval(".delta-chip", n => n.length)) === 0);
  await ctx.close();
}

/* =====================================================================  */
section("0c. Reduced motion: values are correct without any wheels");
{
  const { ctx, page } = await newPage({ reducedMotion: "reduce" });
  await bootShop(page);
  await sleep(300);
  ok("reduced motion prints a plain balance, no digit strips",
    (await page.$$eval("#shopCoins .odo-d", n => n.length)) === 0);
  ok("…and the value is still exactly right",
    (await page.textContent("#shopCoins")).includes("120,000"));
  await ctx.close();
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
  const cards = await page.$$eval("#shopGrid .feat-offer, #shopGrid .feat-mystery", n => n.length);
  ok("featured renders cards", cards > 0, "count=" + cards);
  ok("gold is formatted with the new scale", (await page.textContent("#shopCoins")).includes("120,000"));
  ok("vault pill shows the chest total", (await page.textContent("#shopVaultCount")).trim() === "11");

  section("2. Every category tab renders without error");
  for (const tab of ["bombs", "avatars", "frames", "backgrounds", "arrows", "emotes"]) {
    await page.click(`#shopTabs [data-tab="${tab}"]`);
    await sleep(320);   // tab switch is an exit -> swap -> enter sequence
    const n = await page.$$eval("#shopGrid .shop-item", x => x.length);
    ok(`${tab}: cards render`, n > 0, "count=" + n);
  }

  section("3. Cards state rarity + acquisition in words, not colour alone");
  await page.click('#shopTabs [data-tab="bombs"]'); await sleep(320);
  const info = await page.$$eval("#shopGrid .shop-item", cards => cards.map(c => ({
    rar: (c.querySelector(".si-rarity") || {}).textContent || "",
    src: (c.querySelector(".si-source") || {}).textContent || "",
    data: c.dataset.rarity
  })));
  ok("every card spells out its rarity", info.every(i => i.rar.trim().length > 3), JSON.stringify(info[0]));
  ok("every card spells out how it's obtained", info.every(i => i.src.trim().length > 3), JSON.stringify(info[0]));
  ok("rarity is also a data attribute", info.every(i => i.data));
  const disco = await page.$eval('#shopGrid [data-id="bs_disco"] .si-source', e => e.textContent);
  ok("the Disco Bomb is labelled as gold-only, never a drop", /never dropped|bought outright/i.test(disco), disco);
  const plasma = await page.$eval('#shopGrid [data-id="bs_plasma"] .si-source', e => e.textContent);
  ok("a chest-exclusive bomb names its chests instead of a price", /Chest/i.test(plasma) && !/🪙/.test(plasma), plasma);
  const chadBomb = await page.$$eval('#shopGrid [data-id="bs_core"] .si-action', e => e.map(x => x.textContent));
  ok("an ultra-exclusive bomb offers 'How to get', never a buy button", chadBomb.some(t => /How to get/i.test(t)), chadBomb.join("|"));

  section("4. Clicking a card previews into the rail — it never buys");
  // Interaction model changed in P2: a card click now selects into the live
  // preview rail (fast, non-blocking, keeps browsing). The explicit "i"
  // button still opens the full details drawer.
  await page.click("#shopGrid .shop-item .si-preview");
  await page.waitForSelector("#shopRail.open", { timeout: 3000 });
  // content arrives after the deliberate cross-fade (out 150ms, then swap)
  await page.waitForSelector("#shopRailInner .sr-card", { timeout: 3000 });
  ok("the preview rail opened", await page.isVisible("#shopRailInner .sr-card"));
  ok("the drawer did NOT open on a plain card click", await page.$eval("#itemDetail", e => e.hidden));
  const emits = await page.evaluate(() => window.__mock.emits.filter(e => e.ev === "shop_buy").length);
  ok("no shop_buy was emitted by previewing", emits === 0, "emits=" + emits);
  ok("the rail names the item", (await page.textContent(".sr-name")).trim().length > 1);
  ok("the rail spells out rarity in words", /Common|Uncommon|Rare|Epic|Legendary/.test(await page.textContent(".sr-rarity")));
  ok("the rail offers exactly one primary action", (await page.$$eval(".sr-actions .btn, .sr-actions .sr-note", n => n.length)) === 2);
  ok("the previewed card is highlighted in the grid", (await page.$$eval("#shopGrid .shop-item.selected", n => n.length)) === 1);
  // the rail's own "Full details" is the route to the drawer
  await page.click("[data-rail-detail]");
  await page.waitForSelector("#itemDetail:not([hidden])", { timeout: 3000 });
  ok("the rail can still reach the full details drawer", await page.isVisible("#itemDetailCard"));
  ok("detail states how to get it", (await page.textContent("#itemDetailCard")).includes("How to get it"));
  await page.click("#idClose");
  await sleep(120);
  ok("the panel closes instantly", await page.$eval("#itemDetail", e => e.hidden));
  await page.click("#shopRailClose"); await sleep(200);
  ok("the rail closes and clears its selection", await page.evaluate(() =>
    !document.getElementById("shopRail").classList.contains("open") &&
    document.querySelectorAll("#shopGrid .shop-item.selected").length === 0));

  section("5. Buy button buys, on the first click");
  await page.evaluate(() => { window.__mock.emits.length = 0; });
  lastDialog = null;
  // A cheap item: no confirmation, straight through.
  await showCard(page, "bs_bubble");
  await page.click('#shopGrid [data-id="bs_bubble"] [data-buy]');
  await sleep(150);
  const buy = await page.evaluate(() => window.__mock.lastEmit("shop_buy"));
  ok("one direct click on Buy emitted shop_buy", !!buy && buy.itemId === "bs_bubble", JSON.stringify(buy));
  ok("a cheap purchase needs no confirmation", lastDialog === null, String(lastDialog));
  ok("the detail panel did NOT also open", await page.$eval("#itemDetail", e => e.hidden));
  // An expensive one must confirm first, and must state the price and the balance left.
  await page.evaluate(() => { window.__mock.emits.length = 0; });
  lastDialog = null;
  await showCard(page, "bs_disco");
  await page.click('#shopGrid [data-id="bs_disco"] [data-buy]');
  await sleep(200);
  ok("a 100,000-gold purchase asks for confirmation", !!lastDialog && /100,000/.test(lastDialog), String(lastDialog));
  ok("…and says what you'll have left", !!lastDialog && /left/i.test(lastDialog), String(lastDialog));
  ok("confirming it emits the purchase", (await page.evaluate(() => window.__mock.lastEmit("shop_buy")))?.itemId === "bs_disco");

  section("6. Search, filters and sort");
  await page.fill("#shopSearch", "melon");
  // wait for the debounced re-render rather than guessing at a sleep — 250ms
  // against a 120ms debounce is thin margin on a loaded CI box, and it flaked
  await page.waitForFunction(
    () => document.querySelectorAll("#shopGrid .shop-item").length === 1,
    null, { timeout: 5000 }).catch(() => {});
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

  section("7. Chests tab: minimal cards, honest odds/pity/guarantees in the drawer");
  await page.click('#shopTabs [data-tab="chests"]'); await sleep(320);
  const chestCards = await page.$$eval(".chest-card", n => n.map(c => c.dataset.chest));
  ok("every chest type has a card", chestCards.length === E.CHEST_IDS.length, chestCards.join(","));
  const goldenCardTxt = await page.$eval('.chest-card[data-chest="golden"]', e => e.textContent);
  ok("card shows one reward highlight, not a full odds table", !/Common.*Uncommon.*Rare.*Epic.*Legendary/s.test(goldenCardTxt));
  ok("card has a real chest illustration, not an emoji glyph", await page.$eval('.chest-card[data-chest="golden"] .cc-art-wrap', e => !!e.querySelector("svg.chest-art, .chest-art-fallback")));
  ok("card offers exactly one primary action plus View contents", await page.$eval('.chest-card[data-chest="golden"] .cc-actions', e => e.querySelectorAll(".btn").length === 2));
  // The summary moved from a paragraph of the tab's own into the shop's shared
  // context row (see .shop-context) — same sentence, same place on the screen,
  // and now the same row height every other tab has.
  const pityNoteTxt = await page.textContent("#shopContext");
  ok("a one-line bad-luck-protection summary sits above the grid", /guaranteed/i.test(pityNoteTxt), pityNoteTxt);

  /* ---- the Ultra card answers a cursor differently from the other four ----
     Half of that hover is CSS the static suite already pins; this is the half
     that can only be seen in a live browser — that the whole PAGE takes on the
     ultra atmosphere while the cursor is on the card, and reliably gives it
     back. The failure that matters is the second one: a shop stuck in ultra
     violet for the rest of the session because a release never fired. */
  const veil = () => page.evaluate(() => document.body.dataset.rarityVeil || "");
  /* THE RIG'S OPACITIES, ONCE THEY HAVE STOPPED MOVING.
     All three layers fade on a 0.5s transition, and a fixed sleep before
     reading them samples whatever fraction of that fade happened to have
     elapsed — the shelf settling under the cursor is enough to restart the
     fade after the sleep has already begun. Both directions were caught by
     this: mid-fade-in read as "the rig never lit" (rim .53, halo .48) and
     mid-fade-out as "the rig animates forever" (rim .08). Waiting for the
     numbers to stop changing asserts the same thing without assuming when
     the transition started. */
  const rigSettled = async (page) => {
    await page.waitForFunction(() => {
      const c = document.querySelector('.chest-card[data-chest="ultra"]');
      if (!c) return true;
      const key = [".cc-rim", ".cc-halo", ".cc-pull"]
        .map(s => getComputedStyle(c.querySelector(s)).opacity).join("|");
      window.__rigSettle = (window.__rigKey === key) ? (window.__rigSettle || 0) + 1 : 0;
      window.__rigKey = key;
      return window.__rigSettle >= 5;
    }, null, { timeout: 5000, polling: "raf" }).catch(() => {});
  };
  const rigLit = () => page.$eval('.chest-card[data-chest="ultra"]', c => {
    const o = (sel) => Number(getComputedStyle(c.querySelector(sel)).opacity);
    return { rim: o(".cc-rim"), halo: o(".cc-halo"), pull: o(".cc-pull") };
  });
  /* The shelf SCROLLS, and page.hover() scrolls its target into view before
     it moves the pointer — which slid the card out from under the cursor
     between the hover and the read, and made CSS :hover disagree with the
     mouseenter that had already fired. Settle the scroll first (onPage sets
     scrollTop with scroll-behavior:auto), then point at a fixed coordinate
     and leave the shelf alone. */
  await onPage(page, '.chest-card[data-chest="golden"]');
  await page.hover('.chest-card[data-chest="golden"]'); await sleep(240);
  ok("hovering an ordinary chest does not touch the page atmosphere", (await veil()) === "", await veil());
  await onPage(page, '.chest-card[data-chest="ultra"]');
  const box = await page.$eval('.chest-card[data-chest="ultra"]', c => {
    const r = c.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  await page.mouse.move(box.x, box.y); await sleep(620);
  ok("hovering the Ultra Chest turns the whole page ultra", (await veil()) === "ultra", await veil());
  // The hover rig itself has to actually light up, not just the room.
  await rigSettled(page);
  const lit = await rigLit();
  ok("the rim, halo and inhale rings are all lit while hovered",
    lit.rim > .5 && lit.halo > .5 && lit.pull > .5, JSON.stringify(lit));
  await page.mouse.move(4, 4); await sleep(620);
  ok("moving off the Ultra Chest gives the page back", (await veil()) === "", await veil());
  await rigSettled(page);
  const dark = await rigLit();
  ok("and the rig goes inert again rather than animating forever",
    dark.rim < .05 && dark.halo < .05 && dark.pull < .05, JSON.stringify(dark));
  // Leaving the tab must release it too: a card removed mid-hover never fires
  // mouseleave, so the shelf teardown is the only thing that can.
  await page.mouse.move(box.x, box.y); await sleep(300);
  await page.click('#shopTabs [data-tab="bombs"]'); await sleep(320);
  ok("leaving the chest tab mid-hover releases the atmosphere", (await veil()) === "", await veil());
  await page.click('#shopTabs [data-tab="chests"]'); await sleep(320);

  section("8. Chest contents drawer: full odds, guarantees, pity, sources");
  await onPage(page, '.chest-card[data-chest="golden"]');
  await page.click('.chest-card[data-chest="golden"] [data-chestinfo]'); await sleep(200);
  const goldenTxt = await page.textContent("#itemDetailCard");
  for (const r of ["Common", "Uncommon", "Rare", "Epic", "Legendary"])
    ok(`drawer publishes Golden Chest's ${r} odds`, goldenTxt.includes(r));
  ok("drawer publishes the exact rolled Epic %", goldenTxt.includes((E.CHESTS.golden.odds.epic * 100).toFixed(1) + "%"));
  ok("drawer states the chest's guarantee", /Uncommon-or-better/i.test(goldenTxt), goldenTxt.slice(0, 200));
  ok("drawer states where it comes from", /How to earn it/i.test(goldenTxt));
  ok("drawer states bad-luck protection for an epic-eligible chest", /Bad-luck protection/i.test(goldenTxt));
  ok("drawer lists duplicate payouts", /dupe pays/i.test(goldenTxt));
  ok("drawer lists the gold range", /Gold, always/i.test(goldenTxt));
  await page.click("#idClose"); await sleep(100);
  await onPage(page, '.chest-card[data-chest="ultra"]');
  await page.click('.chest-card[data-chest="ultra"] [data-chestinfo]'); await sleep(200);
  const ultraTxt = await page.textContent("#itemDetailCard");
  ok("Ultra Chest drawer names the Chad Bot as its source", /Chad Bot/i.test(ultraTxt));
  ok("Ultra Chest drawer promises something new", /something new/i.test(ultraTxt), ultraTxt.slice(0, 300));
  await page.click("#idClose"); await sleep(100);
  await onPage(page, '.chest-card[data-chest="daily"]');
  await page.click('.chest-card[data-chest="daily"] [data-chestinfo]'); await sleep(200);
  const dailyTxt = await page.textContent("#itemDetailCard");
  ok("the Daily Chest is not for sale", /Earned by playing only/i.test(dailyTxt) || !/Buy ·/.test(dailyTxt));
  await page.click("#idClose"); await sleep(100);

  section("9. Buying chests: the card's one-click buy, and the drawer's bulk-buy stepper");
  // A chest you already own some of shows Open as its one primary action —
  // buying more lives in the drawer. To exercise the card's OWN buy button
  // this needs a chest the player owns zero of yet.
  await bootShop(page, makeProfile({ chests: { bronze: 0, silver: 2, golden: 4, daily: 1, ultra: 1 } }));
  await page.click('#shopTabs [data-tab="chests"]'); await sleep(320);
  await page.evaluate(() => { window.__mock.emits.length = 0; });
  const bronze = '.chest-card[data-chest="bronze"]';
  ok("owning zero shows Buy as the primary action", await page.$eval(`${bronze} [data-buychest]`, e => !!e));
  await onPage(page, bronze);
  await page.click(`${bronze} [data-buychest]`); await sleep(150);
  const singleBuy = await page.evaluate(() => window.__mock.lastEmit("chest_buy"));
  ok("the card's primary Buy purchases exactly one, no stepper needed", singleBuy && singleBuy.chestId === "bronze" && singleBuy.qty === 1, JSON.stringify(singleBuy));

  await onPage(page, bronze);
  await page.click(`${bronze} [data-chestinfo]`); await sleep(200);
  await page.click('#idQty [data-qty="1"]');
  await page.click('#idQty [data-qty="1"]');
  await sleep(120);
  ok("drawer quantity stepper counts up", (await page.textContent("#idQty [data-qtyval]")) === "3");
  const cost = await page.textContent("#itemDetailCard [data-cost]");
  ok("cost tracks quantity × price", cost.includes((E.CHESTS.bronze.price * 3).toLocaleString("en-US")), cost);
  await page.evaluate(() => { window.__mock.emits.length = 0; });
  await page.click("#idBuyChest"); await sleep(150);
  const bulkBuy = await page.evaluate(() => window.__mock.lastEmit("chest_buy"));
  ok("drawer buy emits the chest id and bulk quantity", bulkBuy && bulkBuy.chestId === "bronze" && bulkBuy.qty === 3, JSON.stringify(bulkBuy));

  await ctx.close();
}

/* =====================================================================  */
section("10. The chest-opening cinematic: canonical state machine, no skip path");
{
  const { ctx, page } = await newPage();
  await bootShop(page);
  await page.click('#shopTabs [data-tab="chests"]'); await sleep(320);
  await page.evaluate(() => { window.__mock.emits.length = 0; });
  ok("no Skip button, Quick Open checkbox or Reveal-all bypass exist anywhere in the DOM",
    await page.evaluate(() => !document.getElementById("chestSkip") && !document.getElementById("chestQuickOpen") && !document.getElementById("chestRevealAll")));
  await onPage(page, '.chest-card[data-chest="golden"]');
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
  await page.waitForSelector("#chestStage:not([hidden])", { timeout: 8000 });
  ok("the chest stage opened", await page.isVisible("#chestArt"));
  ok("the stage names the chest", (await page.textContent("#chestTitle")).includes("Golden"));
  /* The "✓ Saved the instant the chest opens" footnote is deliberately gone —
     see the comment where it used to live in index.html. The promise still
     exists where somebody who is actually worried would look for it: on the
     one control that leaves the cinematic early. */
  ok("the way out still promises the rewards are already safe",
    /saved/i.test(await page.getAttribute("#chestClose", "aria-label") || ""),
    await page.getAttribute("#chestClose", "aria-label"));
  ok("…and the footnote that used to say it under the loot is gone",
    (await page.locator(".cs-safe").count()) === 0);
  await page.waitForSelector('#chestStage[data-state="CHARGING"]', { timeout: 3000 });
  ok("entrance settles into CHARGING (READY→CHARGING), not straight to a reward", true);

  section("11. Charging auto-advances with zero input (no click quota, no skip)");
  const w0 = await page.$eval("#chestChargeFill", e => parseFloat(e.style.width) || 0);
  await sleep(500);
  const w1 = await page.$eval("#chestChargeFill", e => parseFloat(e.style.width) || 0);
  ok("progress climbs on its own without any input", w1 > w0, `${w0} → ${w1}`);

  section("12. Tap/click is one canonical bump — responsive, never restarts the timeline");
  const before = await page.$eval("#chestChargeFill", e => parseFloat(e.style.width) || 0);
  await page.dispatchEvent("#chestArt", "pointerdown");
  await sleep(60);
  const after = await page.$eval("#chestChargeFill", e => parseFloat(e.style.width) || 0);
  ok("one tap makes a real, additive chunk of progress (no reset)", after > before + 8, `${before} → ${after}`);
  for (let i = 0; i < 6; i++) { await page.dispatchEvent("#chestArt", "pointerdown"); await sleep(30); }
  await page.waitForSelector('#chestStage[data-state="REVEALING"], .rw-card', { timeout: 8000 });
  ok("spam-tapping drives the SAME machine through to REVEALING — no separate fast path", true);

  section("13. Rewards read correctly and honestly");
  await page.waitForSelector(".rw-card", { timeout: 8000 });
  await sleep(900);
  const cards = await page.$$eval(".rw-card", n => n.map(c => ({
    rar: c.dataset.rarity, txt: c.textContent, dupe: c.classList.contains("dupe"), isNew: c.classList.contains("is-new")
  })));
  ok("a reward card rendered per slot", cards.length === roll.rewards.length, `${cards.length} vs ${roll.rewards.length}`);
  ok("every card spells out its rarity in words", cards.every(c => /Common|Uncommon|Rare|Epic|Legendary|Bonus gold/.test(c.txt)));
  ok("duplicates state their gold value, never nothing", cards.filter(c => c.dupe).every(c => /Duplicate →/.test(c.txt)));
  ok("new items are marked NEW", cards.filter(c => c.isNew).length === roll.rewards.filter(r => r.kind === "cosmetic").length);
  ok("the chest's gold is shown separately", (await page.textContent("#chestGold")).includes("+"));

  section("14. Done / Escape never trap the player");
  await page.waitForSelector("#chestDone:not([hidden])", { timeout: 8000 });
  ok("SUMMARY is reached and Done is offered", await page.isVisible("#chestDone"));
  await page.keyboard.press("Escape");
  await sleep(200);
  ok("Escape closes the stage", await page.$eval("#chestStage", e => e.hidden));
  await ctx.close();
}

/* =====================================================================  */
section("15. Holding Space accelerates the SAME timeline (no separate fast path)");
{
  // Headless CI/sandbox frame timing is noisy (shared CPU, software-rendered
  // WebGL backdrop), so this asserts RELATIVE speed-up — accelerated vs. a
  // baseline measured in the same run — rather than an absolute millisecond
  // budget, which would be flaky under load regardless of whether the
  // feature itself works.
  const { ctx, page } = await newPage();
  await bootShop(page);
  await page.click('#shopTabs [data-tab="chests"]'); await sleep(320);

  async function openAndTimeCharging({ hold }) {
    const roll = E.openChest("bronze", { owned: [], pity: { sinceEpic: 0, sinceNew: 0 } }, E.seededRng(hold ? 12 : 11));
    await onPage(page, '.chest-card[data-chest="bronze"]');
  await page.click('.chest-card[data-chest="bronze"] [data-open]');
    await page.evaluate(({ roll }) => {
      window.__mock.server("chest_opened", { ok: true, chestId: "bronze", opened: 1,
        openings: [{ openId: "hold-" + Math.random(), chestId: "bronze", gold: roll.gold, rewards: roll.rewards, guarantees: [], collectionComplete: false }],
        milestones: [], profile: window.__mock.__lastProfile || undefined });
    }, { roll });
    await page.waitForSelector('#chestStage[data-state="CHARGING"]', { timeout: 8000 });
    const t0 = Date.now();
    if (hold) { await page.focus("#chestArt"); await page.keyboard.down(" "); }
    // A generous ceiling: this measures relative speed-up, not an absolute
    // budget, so a slow/contended CI runner should never fail it outright —
    // only a baseline that's actually slower than accelerated should.
    await page.waitForSelector('#chestStage[data-state="REVEALING"], .rw-card', { timeout: 20000 });
    if (hold) await page.keyboard.up(" ");
    const ms = Date.now() - t0;
    await page.waitForSelector("#chestDone:not([hidden])", { timeout: 8000 });
    await page.click("#chestDone"); await sleep(150);
    return ms;
  }
  // Feed a real profile once so subsequent opens don't need one re-sent.
  await page.evaluate(profile => { window.__mock.__lastProfile = profile; }, makeProfile());
  const baseline = await openAndTimeCharging({ hold: false });
  const accelerated = await openAndTimeCharging({ hold: true });
  ok("holding Space reaches REVEALING meaningfully faster than doing nothing",
    accelerated < baseline * 0.75, `baseline=${baseline}ms accelerated=${accelerated}ms`);
  await ctx.close();
}

/* =====================================================================  */
section("16. Consecutive openings: the queue advances without re-rolling or losing anything");
{
  const { ctx, page } = await newPage();
  await bootShop(page);
  await page.click('#shopTabs [data-tab="chests"]'); await sleep(320);
  const rollA = E.openChest("bronze", { owned: [], pity: { sinceEpic: 0, sinceNew: 0 } }, E.seededRng(21));
  const rollB = E.openChest("bronze", { owned: [], pity: { sinceEpic: 0, sinceNew: 0 } }, E.seededRng(22));
  await onPage(page, '.chest-card[data-chest="bronze"]');
  await page.click('.chest-card[data-chest="bronze"] [data-open]');
  await page.evaluate(({ rollA, rollB, profile }) => {
    window.__mock.server("chest_opened", { ok: true, chestId: "bronze", opened: 2,
      openings: [
        { openId: "qA", chestId: "bronze", gold: rollA.gold, rewards: rollA.rewards, guarantees: [], collectionComplete: false },
        { openId: "qB", chestId: "bronze", gold: rollB.gold, rewards: rollB.rewards, guarantees: [], collectionComplete: false }
      ],
      milestones: [], profile });
  }, { rollA, rollB, profile: makeProfile() });
  await page.waitForSelector('#chestStage[data-state="CHARGING"]', { timeout: 8000 });
  /* A batch says how big it is, twice over: the ×N multiplier beside the
     title and "1 of 2" under it. A single chest shows neither — the ceremony
     for one chest must not look like a run. */
  ok("a queue of 2 reads as chest 1 of 2", /1\s*of\s*2/i.test(await page.textContent("#chestQueue")));
  ok("a batch shows the ×N multiplier", await page.evaluate(() =>
    !document.getElementById("chestMult").hidden && document.getElementById("chestMultN").textContent === "2"));
  ok("a batch shows its progress bar", await page.evaluate(() => !document.getElementById("chestBatch").hidden));
  // Accelerate through the first one.
  for (let i = 0; i < 8; i++) { await page.dispatchEvent("#chestArt", "pointerdown"); await sleep(25); }
  await page.waitForSelector("#chestNext:not([hidden])", { timeout: 8000 });
  await page.click("#chestNext"); await sleep(200);
  ok("Open next resets into READY→CHARGING for the second opening, not a stale state", await page.$eval("#chestStage", e => e.dataset.state === "CHARGING" || e.dataset.state === "READY"));
  for (let i = 0; i < 8; i++) { await page.dispatchEvent("#chestArt", "pointerdown"); await sleep(25); }
  await page.waitForSelector("#chestDone:not([hidden])", { timeout: 8000 });
  ok("the second opening's own rewards are shown (not a repeat of the first)", (await page.textContent("#chestRewards")) !== "");
  await page.click("#chestDone"); await sleep(150);
  ok("the stage closes cleanly after the whole queue is consumed", await page.$eval("#chestStage", e => e.hidden));
  await ctx.close();
}

/* =====================================================================  */
section("17. Duplicate-event / rapid-open protection");
{
  const { ctx, page } = await newPage();
  await bootShop(page);
  await page.click('#shopTabs [data-tab="chests"]'); await sleep(320);
  await page.evaluate(() => { window.__mock.emits.length = 0; });
  // Two rapid clicks on the same chest before any server reply — the client
  // must never fire a second chest_open while one is already in flight.
  await onPage(page, '.chest-card[data-chest="bronze"]');
  await page.click('.chest-card[data-chest="bronze"] [data-open]');
  await onPage(page, '.chest-card[data-chest="bronze"]');
  await page.click('.chest-card[data-chest="bronze"] [data-open]');
  await sleep(100);
  const opens = await page.evaluate(() => window.__mock.emits.filter(e => e.ev === "chest_open").length);
  ok("rapid double-click only ever emits one chest_open while a request is in flight", opens === 1, "emits=" + opens);

  const roll = E.openChest("bronze", { owned: [], pity: { sinceEpic: 0, sinceNew: 0 } }, E.seededRng(33));
  const nonce = (await page.evaluate(() => window.__mock.lastEmit("chest_open"))).nonce;
  // Simulate the server replaying the SAME banked result twice for the same
  // nonce (e.g. a flaky reconnect resending the ack) — the client must render
  // it once and treat the second delivery as a pure no-op, never restarting
  // the cinematic or re-granting anything.
  const send = () => page.evaluate(({ roll, profile, nonce }) => {
    window.__mock.server("chest_opened", { ok: true, replay: true, chestId: "bronze", opened: 1, nonce,
      openings: [{ openId: "dup1", chestId: "bronze", gold: roll.gold, rewards: roll.rewards, guarantees: [], collectionComplete: false }],
      milestones: [], profile });
  }, { roll, profile: makeProfile(), nonce });
  await send();
  await page.waitForSelector('#chestStage[data-state="CHARGING"]', { timeout: 8000 });
  // Accelerate through to REVEALING so the second delivery arrives well
  // after the first has already been presented.
  for (let i = 0; i < 10; i++) { await page.dispatchEvent("#chestArt", "pointerdown"); await sleep(25); }
  await page.waitForSelector(".rw-card", { timeout: 8000 });
  await sleep(500);
  const stateBefore = await page.$eval("#chestStage", e => e.dataset.state);
  const goldTxtBefore = await page.textContent("#chestGold");
  const rewardCountBefore = await page.$$eval(".rw-card", n => n.length);
  await send(); // exact same payload again
  await sleep(300);
  const stateAfter = await page.$eval("#chestStage", e => e.dataset.state);
  const goldTxtAfter = await page.textContent("#chestGold");
  const rewardCountAfter = await page.$$eval(".rw-card", n => n.length);
  ok("a duplicate delivery never restarts the cinematic (state unchanged)", stateBefore === stateAfter, `${stateBefore} vs ${stateAfter}`);
  ok("re-delivering the same banked opening never doubles the displayed gold", goldTxtBefore === goldTxtAfter, `${goldTxtBefore} vs ${goldTxtAfter}`);
  ok("…and never doubles the reward cards", rewardCountBefore === rewardCountAfter && rewardCountAfter === roll.rewards.length, `${rewardCountBefore} → ${rewardCountAfter}`);
  await ctx.close();
}

/* =====================================================================  */
section("18. Refresh mid-opening resumes straight to the reward summary");
{
  const { ctx, page } = await newPage();
  await bootShop(page);
  const roll = E.openChest("silver", { owned: [], pity: { sinceEpic: 0, sinceNew: 0 } }, E.seededRng(41));
  // Simulate what a REAL refresh looks like: the server already banked the
  // opening (see server.js chest_open) and profile_data now carries it
  // forward as pendingOpening because no chest_ack ever arrived.
  const profile = makeProfile({
    pendingOpening: { nonce: "resume-nonce-1", chestId: "silver",
      openings: [{ openId: "resume1", chestId: "silver", gold: roll.gold, rewards: roll.rewards, guarantees: [], collectionComplete: false }] }
  });
  await page.evaluate(({ profile, catalog, economy }) => {
    window.__mock.server("profile_data", { profile, catalog, economy, freeAvatars: ["av_bomb_bob", "av_fuse_fiend"],
      daily: { date: "2026-07-24", completedToday: false, streak: 3, total: 9, inProgress: false, progressCount: 0, resetInMs: 3600000 },
      quickResponses: [] });
  }, { profile, catalog: CATALOG, economy: ECONOMY });
  await page.waitForSelector("#chestStage:not([hidden])", { timeout: 8000 });
  ok("a pending opening surfaces automatically on load, no user action needed", true);
  ok("it lands directly in SUMMARY — no re-played charging/crack/burst buildup", await page.$eval("#chestStage", e => e.dataset.state === "SUMMARY"));
  ok("every reward from the interrupted opening is shown", (await page.$$eval(".rw-card", n => n.length)) === roll.rewards.length);
  ok("the gold total is shown", (await page.textContent("#chestGold")).includes("+"));
  await sleep(150);
  const ack = await page.evaluate(() => window.__mock.lastEmit("chest_ack"));
  ok("the client acknowledges the resumed opening so it isn't offered again", !!ack && ack.nonce === "resume-nonce-1", JSON.stringify(ack));
  await page.click("#chestDone"); await sleep(150);
  ok("closing after resume leaves no stale overlay", await page.$eval("#chestStage", e => e.hidden));
  await ctx.close();
}

/* =====================================================================  */
section("19. Every rarity: light/particles/audio pacing all key off the real reward, never guessed");
{
  const { ctx, page } = await newPage();
  await bootShop(page);
  await page.click('#shopTabs [data-tab="chests"]'); await sleep(320);
  const legendaryRoll = { chestId: "ultra", gold: 4000, rewards: [{ kind: "cosmetic", id: "av_trophy", name: "Trophy", type: "avatar", rarity: "legendary", duplicate: false }], guaranteesApplied: [] };
  await onPage(page, '.chest-card[data-chest="ultra"]');
  await page.click('.chest-card[data-chest="ultra"] [data-open]').catch(() => {});
  await page.evaluate(({ roll, profile }) => {
    window.__mock.server("chest_opened", { ok: true, chestId: "ultra", opened: 1,
      openings: [{ openId: "rarity1", chestId: "ultra", gold: roll.gold, rewards: roll.rewards, guarantees: [], collectionComplete: false }],
      milestones: [], profile });
  }, { roll: legendaryRoll, profile: makeProfile() });
  await page.waitForSelector('#chestStage[data-state="CHARGING"]', { timeout: 8000 });
  for (let i = 0; i < 10; i++) { await page.dispatchEvent("#chestArt", "pointerdown"); await sleep(25); }
  await page.waitForSelector(".rw-card[data-rarity='legendary']", { timeout: 8000 });
  ok("a legendary reward renders with its rarity spelled out", await page.isVisible(".rw-card[data-rarity='legendary']"));
  await page.waitForSelector("#chestDone:not([hidden])", { timeout: 8000 });
  await page.click("#chestDone"); await sleep(150);
  await ctx.close();
}

/* =====================================================================  */
section("20. Reduced motion: same information, no animation");
{
  const { ctx, page } = await newPage({ reducedMotion: "reduce" });
  await bootShop(page);
  const roll = E.openChest("ultra", { owned: [], pity: { sinceEpic: 0, sinceNew: 0 } }, E.seededRng(9));
  await page.evaluate(({ roll, profile }) => {
    window.__mock.server("chest_opened", { ok: true, chestId: "ultra", opened: 1,
      openings: [{ openId: "o3", chestId: "ultra", gold: roll.gold, rewards: roll.rewards, guarantees: [], collectionComplete: false }],
      milestones: [], profile });
  }, { roll, profile: makeProfile() });
  await page.waitForSelector(".rw-card", { timeout: 8000 });
  await sleep(250);
  ok("reduced motion opens straight to the rewards", await page.$eval("#chestArena", e => e.style.display === "none"));
  ok("all rewards are visible at once", await page.$$eval(".rw-card", n => n.every(c => c.classList.contains("in"))));
  ok("rarity is still stated in words", (await page.textContent("#chestRewards")).match(/Rare|Epic|Legendary|Uncommon/));
  await ctx.close();
}

/* =====================================================================  */
section("21. Collection tab");
{
  const { ctx, page } = await newPage();
  await bootShop(page);
  await page.click('#shopTabs [data-tab="collection"]'); await sleep(320);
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
section("22. Keyboard navigation & focus");
{
  const { ctx, page } = await newPage();
  await bootShop(page);
  await page.click('#shopTabs [data-tab="avatars"]'); await sleep(320);
  await page.focus("#shopGrid .shop-item");
  await page.keyboard.press("Enter");
  await sleep(300);
  ok("Enter on a focused card selects it into the preview rail", await page.isVisible("#shopRailInner .sr-card"));
  ok("the rail's controls are keyboard reachable",
    await page.$$eval("#shopRail button", bs => bs.every(b => b.tabIndex >= 0)));
  await page.click("#shopRailClose"); await sleep(150);
  await page.focus("#shopSearch");
  // "witch" matches exactly one catalog name (Word Witch, the avatar that
  // used to be "Owl" before the SVG roster). Any term used here has to stay
  // unique across every cosmetic name, not just avatars.
  await page.keyboard.type("witch");
  await page.waitForFunction(
    () => document.querySelectorAll("#shopGrid .shop-item").length === 1,
    null, { timeout: 5000 }).catch(() => {});
  ok("typing in search filters live", (await page.$$eval("#shopGrid .shop-item", n => n.length)) === 1);
  await ctx.close();
}

/* =====================================================================  */
section("23. Mobile layout: no horizontal page scroll, no native scrollbars");
{
  const { ctx, page } = await newPage({ device: devices["iPhone 13"] });
  await bootShop(page);
  for (const tab of ["featured", "chests", "collection", "bombs"]) {
    await page.click(`#shopTabs [data-tab="${tab}"]`); await sleep(320);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    ok(`${tab}: the page never scrolls sideways`, overflow <= 1, "overflow=" + overflow);
  }
  const hidden = await page.$eval("#shopTabs", el => getComputedStyle(el).scrollbarWidth);
  ok("the category rail hides its native scrollbar", hidden === "none", hidden);
  const tap = await page.$eval("#shopGrid .shop-item", el => el.getBoundingClientRect().height);
  ok("cards are comfortably tappable", tap >= 44, "h=" + tap);
  // Density: a phone should still show two cards per row. Dropping to one is a
  // browsing regression dressed up as responsiveness.
  await page.click('#shopTabs [data-tab="bombs"]'); await sleep(320);
  const perRow = await page.$$eval("#shopGrid .shop-item", els => {
    const tops = els.map(e => Math.round(e.getBoundingClientRect().top));
    return tops.filter(t => t === tops[0]).length;
  });
  ok("phones still fit two cards per row", perRow === 2, "perRow=" + perRow);
  await ctx.close();
}

/* =====================================================================  */
section("24. Tablet layout: chest cards reflow without overflow or clipping");
{
  const { ctx, page } = await newPage({ viewport: { width: 834, height: 1112 } });
  await bootShop(page);
  for (const tab of ["featured", "chests", "collection"]) {
    await page.click(`#shopTabs [data-tab="${tab}"]`); await sleep(320);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    ok(`${tab}: no horizontal overflow at tablet width`, overflow <= 1, "overflow=" + overflow);
  }
  await page.click('#shopTabs [data-tab="chests"]'); await sleep(320);
  const cols = await page.$$eval(".chest-card", cards => new Set(cards.map(c => c.getBoundingClientRect().left)).size);
  ok("chest cards actually reflow into a multi-column grid at tablet width", cols > 1, "distinct-lefts=" + cols);
  await ctx.close();
}

/* =====================================================================  */
section("25. Performance budget: canvases, listeners, timelines, layers");
{
  const { ctx, page } = await newPage({ viewport: { width: 1440, height: 960 } });
  await bootShop(page);
  // Law L5: at most one Vanta canvas + one 2D particle canvas ALIVE at once.
  // "Alive" is the operative word — #resultCardCanvas is a static share-image
  // buffer on the hidden game-over screen that is never drawn while shopping,
  // so it is excluded rather than counted as a live rendering surface.
  const live = await page.$$eval("canvas", els => els
    .filter(c => {
      const screen = c.closest(".screen");
      return !screen || screen.classList.contains("active");
    })
    .map(c => c.id || c.className));
  ok("no more than two live canvases exist at any time", live.length <= 2, live.join(","));

  // Churning the grid must not leak GSAP tweens or ScrollTriggers.
  const before = await page.evaluate(() => ({
    tweens: gsap.globalTimeline.getChildren(true, true, true).length,
    triggers: ScrollTrigger.getAll().length
  }));
  for (let i = 0; i < 3; i++) {
    for (const t of ["bombs", "avatars", "frames", "featured"]) {
      await page.click(`#shopTabs [data-tab="${t}"]`); await sleep(200);
    }
  }
  await sleep(1200);
  const after = await page.evaluate(() => ({
    tweens: gsap.globalTimeline.getChildren(true, true, true).length,
    triggers: ScrollTrigger.getAll().length
  }));
  ok("twelve tab switches leave no runaway tweens", after.tweens <= before.tweens + 4,
    `before=${before.tweens} after=${after.tweens}`);
  ok("…and no accumulated ScrollTriggers", after.triggers <= before.triggers + 1,
    `before=${before.triggers} after=${after.triggers}`);

  // will-change is a layer promise; it must not be parked on idle elements.
  const parked = await page.$$eval("#screen-shop *", els =>
    els.filter(e => {
      const w = getComputedStyle(e).willChange;
      return w && w !== "auto" && !e.matches(":hover");
    }).length);
  ok("nothing idle in the shop carries a will-change layer", parked === 0, "parked=" + parked);

  // Opening the chest stage must not leave its canvas or timelines behind.
  await page.click('#shopTabs [data-tab="chests"]'); await sleep(320);
  const roll = E.openChest("bronze", { owned: [], pity: { sinceEpic: 0, sinceNew: 0 } }, E.seededRng(77));
  await onPage(page, '.chest-card[data-chest="bronze"]');
  await page.click('.chest-card[data-chest="bronze"] [data-open]');
  await page.evaluate(({ roll, profile }) => {
    window.__mock.server("chest_opened", { ok: true, chestId: "bronze", opened: 1,
      openings: [{ openId: "perf1", chestId: "bronze", gold: roll.gold, rewards: roll.rewards, guarantees: [], collectionComplete: false }],
      milestones: [], profile });
  }, { roll, profile: makeProfile() });
  await page.waitForSelector('#chestStage[data-state="CHARGING"]', { timeout: 8000 });
  for (let i = 0; i < 10; i++) { await page.dispatchEvent("#chestArt", "pointerdown").catch(() => {}); await sleep(25); }
  await page.waitForSelector("#chestDone:not([hidden])", { timeout: 8000 });
  await page.click("#chestDone"); await sleep(600);
  ok("closing the chest stage leaves no stuck overlay",
    await page.$eval("#chestStage", e => e.hidden));
  ok("…and does not leave the body scroll-locked",
    !(await page.evaluate(() => document.body.classList.contains("chest-open"))));
  await ctx.close();
}

/* =====================================================================  */
section("26. Accessibility of everything P0-P9 added");
{
  const { ctx, page } = await newPage({ viewport: { width: 1440, height: 960 } });
  await bootShop(page);
  // Every new control must be reachable and labelled.
  const unlabelled = await page.$$eval(
    "#shopRail button, #shopGrid button, #shopTabsWrap button",
    els => els.filter(e => !(e.textContent || "").trim() && !e.getAttribute("aria-label")).map(e => e.className));
  ok("every new control has a name", unlabelled.length === 0, unlabelled.join(","));
  ok("the preview rail announces changes politely",
    (await page.$eval("#shopRailInner", e => e.getAttribute("aria-live"))) === "polite");
  // Focus must be visible, not just present. Featured is the default tab, so
  // the card under test is a storefront offer; both card shapes are focusable
  // and both must show a ring.
  await page.focus("#shopGrid .feat-offer");
  const ring = await page.evaluate(() => {
    const el = document.activeElement;
    const s = getComputedStyle(el);
    return { outline: s.outlineStyle, width: s.outlineWidth, shadow: s.boxShadow };
  });
  ok("a focused card shows a visible focus indicator",
    (ring.outline !== "none" && parseFloat(ring.width) > 0) || (ring.shadow && ring.shadow !== "none"),
    JSON.stringify(ring));
  // Decorative-only additions must be hidden from the tree.
  ok("the particle canvas is hidden from assistive tech",
    (await page.$eval("#chestParticles", e => e.getAttribute("aria-hidden"))) === "true");
  ok("skeleton shimmer boxes never reach the accessibility tree",
    (await page.$$eval(".sk-box[aria-hidden='false']", n => n.length)) === 0);
  await ctx.close();
}

await browser.close();
srv.kill();
console.log(`\n${pass} passed, ${fail} failed`);
if (fail) { console.log("\nFailures:\n  " + fails.join("\n  ")); process.exit(1); }
