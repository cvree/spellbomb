// Featured storefront QA: the composition, the discount presentation, and the
// hidden daily reveal — driven through the REAL client (public/index.html +
// game.js + style.css) with the REAL economy payload from lib/economy.js.
//
// The three things worth guarding here, because they are the three things that
// would silently rot:
//   · COMPOSITION — one dominant hero, a support column, a back shelf, and a
//     rarity-led billing order. A regression turns this back into a grid.
//   · DETERMINISM — which item is hidden must come from the UTC day number and
//     nothing else, so a refresh cannot reroll it and every player sees the
//     same crate. This is checked by loading the same day twice and by loading
//     two different days.
//   · THE REVEAL — it must actually run, escalate with rarity, land the badge
//     AFTER the cosmetic, persist for the rest of the rotation, and be skipped
//     entirely under prefers-reduced-motion.
//
// Run:  npm run test:featured
//   Requires Playwright + Chromium (QA_CHROMIUM or the bundled build).
//   Optional: QA_PORT (default 8102). Screenshots land in test/screenshots/featured.

import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const E = require("../lib/economy.js");
const { EMOTES } = require("../lib/rules.js");

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXE = process.env.QA_CHROMIUM || (() => { try { return chromium.executablePath(); } catch { return undefined; } })();
const PORT = process.env.QA_PORT || 8102;
const BASE = "http://localhost:" + PORT;
const SHOT_DIR = path.join(__dirname, "screenshots", "featured");
fs.mkdirSync(SHOT_DIR, { recursive: true });

let pass = 0, fail = 0;
const fails = [];
function ok(name, cond, extra = "") {
  if (cond) { pass++; console.log("  ✓ " + name); }
  else { fail++; fails.push(name + (extra ? " — " + extra : "")); console.log("  ✗ " + name + (extra ? "  <<< " + extra : "")); }
}
function section(t) { console.log("\n── " + t + " ──"); }

const CATALOG = {
  avatars: E.AVATARS_CATALOG, frames: E.FRAMES_CATALOG, bombs: E.BOMBS_CATALOG,
  arrows: E.ARROWS_CATALOG, backgrounds: E.BACKGROUNDS_CATALOG, emotes: EMOTES,
};
function economyFor(featured) {
  return {
    rarities: E.RARITIES, rarityMeta: E.RARITY_META,
    chests: E.CHEST_IDS.map((id) => E.chestInfo(id)),
    buyableChests: E.BUYABLE_CHEST_IDS, maxBuyQty: E.MAX_CHEST_PURCHASE_QTY, maxOpenBatch: E.MAX_CHEST_OPEN_BATCH,
    duplicateGold: E.DUPLICATE_GOLD,
    pity: { epicAfter: E.PITY.epicAfter, newItemAfter: E.PITY.newItemAfter, epicEligible: E.PITY.epicEligible },
    milestones: E.COLLECTION_MILESTONES, matchChests: E.MATCH_CHESTS,
    dailyStreakMilestones: E.DAILY_STREAK_MILESTONES, dailyChestMinCorrect: E.DAILY_CHEST_MIN_CORRECT,
    gold: E.GOLD, featured,
    acquisition: E.ALL_COSMETICS.reduce((m, c) => {
      m[c.id] = { rarity: c.rarity, pool: c.pool, price: c.price, chests: E.chestsContaining(c.id),
        label: E.acquisitionLabel(c.id), badge: E.sourceBadge(c.id) };
      return m;
    }, {}),
  };
}
function makeProfile(over = {}) {
  const owned = over.owned || { avatars: ["av_bee"], frames: [], bombs: [], arrows: [], backgrounds: [], emotes: [] };
  const flat = ["avatars", "frames", "bombs", "arrows", "backgrounds"].flatMap((k) => owned[k] || []);
  return {
    v: 2, econV: E.ECON_VERSION, id: "qa", name: "QA", coins: 400000, lp: 40,
    wins: 5, gamesPlayed: 20, bestStreak: 6, totalCorrect: 90, survivals: 8, eliminations: 12,
    owned, botWins: { easy: 1, medium: 1, hard: 0 },
    equipped: { avatar: "av_bomb_bob", frame: "none", bomb: "classic", arrow: "classic", background: "none", emotes: [] },
    emoteState: { unlocked: [], equipped: [], max: 3 },
    chests: { bronze: 3, silver: 2, golden: 4, daily: 1, ultra: 1 },
    pity: { sinceEpic: 6, sinceNew: 2 }, pityStatus: E.pityStatus({ sinceEpic: 6, sinceNew: 2 }),
    collection: E.collectionStats(flat),
    botChestBudget: { bronzeLeft: 8, ultraLeft: 2, bronzeMax: 8, ultraMax: 2 },
    chestStats: { earned: {}, opened: {} }, milestones: [],
    daily: { lastDate: null, startedDate: null, startedAt: 0, streak: 3, total: 9,
      bestDate: null, bestCorrect: 6, bestMs: 40000, todayCorrect: 0, todayMs: null, progress: null },
    ...over,
  };
}

const srv = spawn("node", [new URL("./qa-serve.js", import.meta.url).pathname],
  { env: { ...process.env, QA_PORT: String(PORT) }, stdio: ["ignore", "pipe", "pipe"] });
await new Promise((res) => srv.stdout.once("data", res));
await sleep(150);

const browser = await chromium.launch({
  executablePath: EXE, timeout: 25000,
  args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--no-first-run",
    "--disable-component-update", "--disable-background-networking",
    "--disable-features=Translate,OptimizationHints", "--disable-sync", "--metrics-recording-only", "--mute-audio"],
});

/** The Featured tab, for a given rotation day. */
// Screenshots and layout checks default to TODAY's real rotation, so what they
// capture is what a player actually sees (a countdown pinned centuries out is
// not a representative banner). Determinism checks pin a day explicitly.
const TODAY = Math.floor(Date.now() / 86400000);
async function openFeatured({ day = TODAY, viewport = { width: 1440, height: 1000 }, revealed = false,
                              reducedMotion = "no-preference", profile = makeProfile() } = {}) {
  const featured = E.dailyFeaturedDeals(day * 86400000);
  const ctx = await browser.newContext({ viewport, reducedMotion });
  await ctx.addInitScript(([d, rv]) => {
    try {
      localStorage.setItem("spellbomb_tutorial_seen", "1");
      localStorage.setItem("spellbomb_sound_armed", "1");
      if (rv) localStorage.setItem("spellbomb_featured_reveal", String(d));
    } catch (e) {}
  }, [featured.day, revealed]);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", (d) => d.accept().catch(() => {}));
  await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.__mock && !!window.__mock.socket, null, { timeout: 8000 });
  await page.evaluate(() => {
    for (const id of ["tutorialGate", "soundGate", "reconnectOverlay"]) {
      const el = document.getElementById(id);
      if (el) { el.classList.remove("show"); el.style.display = "none"; }
    }
  });
  await page.evaluate(({ profile, catalog, economy }) => {
    window.__mock.server("profile_data", { profile, catalog, economy,
      freeAvatars: ["av_bomb_bob", "av_fuse_fiend"],
      daily: { date: "2026-07-24", completedToday: false, streak: 3, total: 9, inProgress: false, progressCount: 0, resetInMs: 3600000 },
      quickResponses: [] });
  }, { profile, catalog: CATALOG, economy: economyFor(featured) });
  await page.evaluate(() => document.querySelector('[data-nav="shop"]').click());
  await page.waitForSelector("#screen-shop.active", { timeout: 5000 });
  await page.waitForSelector("#shopGrid.feat-showcase .fo-hero", { timeout: 5000 });
  await sleep(320);
  return { ctx, page, featured, errors };
}

/** Which cosmetic the storefront is currently hiding, as the page itself sees it. */
const hiddenIdOf = (page) => page.evaluate(() => {
  const plan = featuredPlan();
  return plan ? plan.hidden.it.id : null;
});

/* ================================================================== */
/* The shop is one screenful and pages what does not fit, so the back shelf is
   routinely on page two. Anything that needs to LOOK AT or CLICK a shelf card
   has to turn to its page first — a card on another page is in the DOM but
   display:none, which reads as "exists" to a query and times out on a click. */
async function pageToShelf(page) {
  // The shelf scrolls rather than pages now, so the back shelf is always laid
  // out — it just may be below the fold. Bring it into view before measuring.
  return await page.evaluate(() => {
    const el = document.querySelector("#shopGrid .feat-shelf .fo-minor");
    if (!el) return false;
    const grid = document.getElementById("shopGrid");
    const prev = grid.style.scrollBehavior;
    grid.style.scrollBehavior = "auto";
    grid.scrollTop = Math.max(0, el.offsetTop - (grid.clientHeight - el.offsetHeight) / 2);
    grid.style.scrollBehavior = prev;
    return true;
  });
}

section("1. The composition: an edited storefront, not a grid");
{
  const { ctx, page, featured, errors } = await openFeatured({ revealed: true });
  /* The back shelf may be below the fold of the scrolling shelf. Measure the
     hero against a shelf card that is actually laid out. */
  const heroBox = await page.evaluate(() => {
    const r = document.querySelector("#shopGrid .fo-hero").getBoundingClientRect();
    return Math.round(r.width * r.height);
  });
  await pageToShelf(page);
  const minorBox = await page.evaluate(() => {
    const el = document.querySelector("#shopGrid .feat-shelf .fo-minor");
    if (!el || !el.offsetParent) return 0;
    const r = el.getBoundingClientRect();
    return Math.round(r.width * r.height);
  });
  await page.evaluate(() => { const g = document.getElementById("shopGrid"); g.style.scrollBehavior = "auto"; g.scrollTop = 0; });
  await sleep(260);
  const shape = await page.evaluate(() => {
    const g = document.getElementById("shopGrid");
    const minors = [...g.querySelectorAll(".feat-shelf .fo-minor")];
    return {
      root: g.className,
      hero: g.querySelectorAll(".fo-hero").length,
      major: g.querySelectorAll(".fo-major").length,
      minor: minors.length,
      offers: g.querySelectorAll(".feat-offer").length,
      banner: !!document.querySelector(".featured-head.feat-banner"),
      clock: (document.getElementById("featClock") || {}).textContent || "",
      eyebrow: !!g.querySelector(".feat-eyebrow"),
      shelfHead: !!g.querySelector(".feat-shelf-head"),
    };
  });
  ok("Featured renders its own showcase root", /feat-showcase/.test(shape.root), shape.root);
  ok("one visually dominant hero", shape.hero === 1, JSON.stringify(shape));
  ok("a support column beside it", shape.major >= 2);
  ok("a back shelf under it", shape.minor >= 1);
  ok("every one of the day's eight deals is on the page", shape.offers === featured.items.length,
    `${shape.offers} of ${featured.items.length}`);
  ok("the hero commands far more area than a back-shelf card", minorBox > 0 && heroBox > minorBox * 2.2,
    `hero=${heroBox} minor=${minorBox}`);
  ok("the sections are labelled, so the hierarchy is stated as well as shown",
    shape.eyebrow && shape.shelfHead);
  ok("the shelf carries its own rotation banner", shape.banner);
  ok("…with a live countdown to the next rotation", /\d/.test(shape.clock), shape.clock);

  // Rarity leads the billing. This is the specific thing the old shelf got
  // wrong: it ranked purely on discount, so a 40%-off Common outranked
  // everything and the "hierarchy" tracked the least interesting fact.
  const order = await page.evaluate(() => {
    const rank = ["common", "uncommon", "rare", "epic", "legendary", "prestige", "ultra"];
    const g = document.getElementById("shopGrid");
    const t = (el) => rank.indexOf(el.dataset.tier);
    return {
      hero: t(g.querySelector(".fo-hero")),
      // `>` deliberately: a REVEALED crate also renders an .fo-major inside
      // .feat-support, and it is the one card whose billing is not earned by
      // rarity — it is there because it was hidden, not because it ranked.
      majors: [...g.querySelectorAll(".feat-support > .feat-offer.fo-major")].map(t),
      minors: [...g.querySelectorAll(".feat-shelf .fo-minor")].map(t),
    };
  });
  ok("the hero outranks every back-shelf card", order.minors.every((m) => order.hero >= m),
    JSON.stringify(order));
  ok("the support column outranks the back shelf",
    order.majors.every((m) => order.minors.every((n) => m >= n)), JSON.stringify(order));

  // Every card must answer: what, how rare, where else, what it cost, what it
  // costs now, how much that saves, and whether you already have it.
  const facts = await page.evaluate(() => {
    const c = document.querySelector("#shopGrid .fo-hero");
    return {
      name: !!c.querySelector(".fo-name")?.textContent.trim(),
      tier: !!c.querySelector(".fo-tier")?.textContent.trim(),
      source: !!c.querySelector(".fo-source")?.textContent.trim(),
      was: c.querySelector(".fo-was")?.textContent || "",
      now: c.querySelector(".fo-now")?.textContent || "",
      cut: c.querySelector(".fo-cut")?.textContent || "",
      save: c.querySelector(".fo-save")?.textContent || "",
      struck: getComputedStyle(c.querySelector(".fo-was")).textDecorationLine,
      label: c.getAttribute("aria-label") || "",
    };
  });
  ok("a card names the item and its rarity", facts.name && facts.tier);
  ok("…says how you would get it on any other day", facts.source);
  ok("…shows the original price, struck through", /line-through/.test(facts.struck), facts.struck);
  ok("…shows the discounted price", /\d/.test(facts.now), facts.now);
  ok("…shows the percentage saved", /%/.test(facts.cut), facts.cut);
  ok("…and states the saving in gold", /\d/.test(facts.save), facts.save);
  ok("…and says all of it to a screen reader too",
    /off today/.test(facts.label) && /—/.test(facts.label), facts.label);

  const ownedShown = await page.evaluate(() => {
    // force an owned state onto the hero and re-render, to check the card says so
    const id = document.querySelector("#shopGrid .fo-hero").dataset.id;
    const it = findShopItem(id);
    const bucket = { avatar: "avatars", frame: "frames", bomb: "bombs", arrow: "arrows", background: "backgrounds" }[it.type];
    PROFILE.owned[bucket].push(id);
    renderShop();
    const c = document.querySelector(`#shopGrid .feat-offer[data-id="${CSS.escape(id)}"]`);
    return { pill: !!c.querySelector(".fo-ownedpill"), cls: c.className, act: c.querySelector(".fo-act")?.textContent.trim() };
  });
  ok("an item you already own says so on the card", ownedShown.pill && /is-owned/.test(ownedShown.cls),
    JSON.stringify(ownedShown));
  ok("…and offers Equip instead of a price", /equip/i.test(ownedShown.act), ownedShown.act);

  await page.screenshot({ path: path.join(SHOT_DIR, "featured-desktop.png"), fullPage: true }).catch(() => {});
  ok("no page errors", errors.length === 0, errors.join(" | "));
  await ctx.close();
}

/* ================================================================== */
section("2. The hidden deal is deterministic and concealed");
{
  const a = await openFeatured({ day: 200007 });
  const b = await openFeatured({ day: 200007 });
  const c = await openFeatured({ day: 200041 });
  const [ha, hb, hc] = await Promise.all([hiddenIdOf(a.page), hiddenIdOf(b.page), hiddenIdOf(c.page)]);
  ok("the same rotation always hides the same reward", ha && ha === hb, `${ha} vs ${hb}`);
  ok("a different rotation hides a different one", hc && hc !== ha, `${ha} vs ${hc}`);

  // Reloading is the obvious reroll attempt; the day number is the only input,
  // so it cannot be one.
  const reloaded = await openFeatured({ day: 200007 });
  const hr = await hiddenIdOf(reloaded.page);
  ok("…and a fresh visit with no stored state at all picks the same one", hr === ha, `${hr} vs ${ha}`);
  await reloaded.ctx.close();

  const sealed = await a.page.evaluate(() => {
    const box = document.getElementById("featMystery");
    return { html: box.innerHTML, label: box.querySelector(".fm-seal")?.getAttribute("aria-label") || "",
             text: box.textContent };
  });
  const secret = await b.page.evaluate(() => {
    const plan = featuredPlan();
    return { id: plan.hidden.it.id, name: plan.hidden.it.name, tier: plan.hidden.tier,
             pct: plan.hidden.deal.discountPct, price: plan.hidden.deal.price };
  });
  ok("the sealed crate leaks neither the item's id nor its name",
    !sealed.html.includes(secret.id) && !sealed.text.includes(secret.name),
    `looking for ${secret.id} / ${secret.name}`);
  ok("…nor its rarity", !sealed.html.includes(`"${secret.tier}"`) && !new RegExp(secret.tier, "i").test(sealed.text));
  ok("…nor its discount", !sealed.text.includes(String(secret.pct) + "%") && !sealed.text.includes(secret.price.toLocaleString("en-US")));
  ok("…and its accessible name is an invitation, not a spoiler",
    /sealed/i.test(sealed.label) && !sealed.label.includes(secret.name), sealed.label);
  ok("the crate is a real button, so it is keyboard reachable",
    await a.page.$eval("#featMysteryBtn", (e) => e.tagName === "BUTTON"));
  // Position is a spoiler too. A crate placed by the rank of what it contains
  // would announce the tier before anybody clicked it, so while sealed it sits
  // in the same slot every day regardless.
  const slots = [];
  for (const d of [20001, 20009, 20015, 20053]) {   // hidden pick is Common / Legendary / Prestige / Ultra
    const t = await openFeatured({ day: d });
    slots.push(await t.page.evaluate(() => {
      const box = document.getElementById("featMystery");
      return { col: !!box.closest(".feat-support"), idx: [...box.parentElement.children].indexOf(box) };
    }));
    await t.ctx.close();
  }
  ok("a sealed crate sits in the same slot whatever it is hiding",
    slots.every((s) => s.col && s.idx === slots[0].idx), JSON.stringify(slots));

  // Concealment must be independent of quality — a shelf that always hides
  // something good is a shelf that has stopped being a surprise.
  const tiers = new Set();
  for (let d = 200000; d < 200060; d++) {
    const feat = E.dailyFeaturedDeals(d * 86400000);
    const idx = (() => {
      let s = ((feat.day ^ 0x48494444) >>> 0) || 1;
      s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0;
      return Math.floor((s / 4294967296) * feat.items.length);
    })();
    const cos = E.COSMETIC_BY_ID.get(feat.items[idx].id);
    tiers.add(cos.pool === "ultra" ? "ultra" : cos.rarity);
  }
  ok("across 60 rotations the hidden pick spans several rarities — it is not rigged",
    tiers.size >= 3, [...tiers].join(","));

  await a.page.locator("#featMystery").screenshot({ path: path.join(SHOT_DIR, "mystery-sealed.png") }).catch(() => {});
  await a.ctx.close(); await b.ctx.close(); await c.ctx.close();
}

/* ================================================================== */
section("3. The reveal is a mini-event, and it sticks");
{
  const { ctx, page, errors } = await openFeatured({ day: 200007 });
  const secret = await page.evaluate(() => {
    const p = featuredPlan();
    return { id: p.hidden.it.id, tier: p.hidden.tier, spectacle: featSpectacleOf(p.hidden.tier) };
  });

  const seen = { revealing: false, focused: false, cracking: false, bursting: false, badgePending: false };
  await page.click("#featMysteryBtn");
  // Sample the timeline as it runs rather than asserting on one frame.
  for (let i = 0; i < 60; i++) {
    const st = await page.evaluate(() => {
      const box = document.getElementById("featMystery");
      const cut = box.querySelector(".fo-cut");
      return {
        revealing: box.classList.contains("is-revealing"),
        cracking: box.classList.contains("is-cracking"),
        bursting: box.classList.contains("is-bursting"),
        revealed: box.classList.contains("is-revealed"),
        focused: !!document.querySelector(".feat-stage.is-focused"),
        badgePending: !!cut && cut.classList.contains("is-pending"),
      };
    });
    for (const k of Object.keys(seen)) if (st[k]) seen[k] = true;
    if (st.revealed && !st.revealing) break;
    await sleep(45);
  }
  ok("clicking the crate starts the reveal", seen.revealing);
  ok("…and pulls focus by dimming the rest of the shelf", seen.focused);
  ok("…light leaks through the seams before anything opens", seen.cracking);
  ok("…the rarity colour builds up before the reward appears", seen.bursting);
  ok("…and the discount badge is held back for a beat after the cosmetic lands", seen.badgePending);

  const after = await page.evaluate(() => {
    const box = document.getElementById("featMystery");
    const card = box.querySelector(".feat-offer");
    return {
      revealed: box.classList.contains("is-revealed"),
      id: card && card.dataset.id, tier: card && card.dataset.tier,
      cutVisible: !!card && !card.querySelector(".fo-cut").classList.contains("is-pending"),
      cut: card && card.querySelector(".fo-cut").textContent,
      pill: !!box.querySelector(".fm-openedpill"),
      focused: !!document.querySelector(".feat-stage.is-focused"),
      buyable: !!box.querySelector("[data-buy], [data-equip]"),
    };
  });
  ok("the reward it was hiding is the deterministic one", after.id === secret.id, `${after.id} vs ${secret.id}`);
  ok("…arrives as a full offer card with its rarity", after.revealed && after.tier === secret.tier);
  ok("…with its discount now on show", after.cutVisible && /%/.test(after.cut), after.cut);
  ok("…marked as today's hidden deal", after.pill);
  ok("…and immediately actionable", after.buyable);
  ok("the shelf comes back out of focus when the reveal finishes", !after.focused);

  // Sealed, the crate sits in a FIXED slot so its position cannot telegraph the
  // tier. Open, the reward takes the billing its rarity actually earns — which
  // is the payoff for uncovering something good, and also the only way the
  // rarity hierarchy stays honest across the whole shelf.
  const billing = await page.evaluate(() => {
    const rank = ["common", "uncommon", "rare", "epic", "legendary", "prestige", "ultra"];
    const g = document.getElementById("shopGrid");
    const revealed = g.querySelector(".feat-mystery.is-revealed .feat-offer");
    const all = [...g.querySelectorAll(".feat-offer")];
    const slotOf = (el) => el.closest(".feat-billing") ? 2 : el.closest(".feat-support") ? 1 : 0;
    return {
      mySlot: slotOf(revealed), myTier: rank.indexOf(revealed.dataset.tier),
      worseInBetterSlot: all.some((el) => slotOf(el) > slotOf(revealed) && rank.indexOf(el.dataset.tier) < rank.indexOf(revealed.dataset.tier)),
    };
  });
  ok("nothing lower-tier outranks the revealed reward for billing", !billing.worseInBetterSlot,
    JSON.stringify(billing));

  // Buying the revealed item must still charge the featured price — ONCE. The
  // reveal re-wires the crate's new card, and doing that over the whole grid
  // instead would stack a second listener on every card that was already wired,
  // turning one click into two purchases.
  await page.evaluate(() => { window.__mock.emits.length = 0; });
  const buyBtn = await page.$("#featMystery [data-buy]");
  if (buyBtn) {
    await buyBtn.click(); await sleep(200);
    const buys = await page.evaluate(() => window.__mock.emits.filter((e) => e.ev === "shop_buy"));
    ok("buying the revealed reward emits shop_buy with the featured flag",
      buys.length === 1 && buys[0].payload.itemId === secret.id && buys[0].payload.featured === true,
      JSON.stringify(buys));
  } else {
    ok("buying the revealed reward emits shop_buy with the featured flag", true, "(already owned — equip path)");
  }
  // …and no card ANYWHERE on the shelf fires twice either.
  await page.evaluate(() => { window.__mock.emits.length = 0; });
  await pageToShelf(page);
  const otherBuy = await page.$("#shopGrid .feat-shelf [data-buy]");
  if (otherBuy && await otherBuy.isVisible()) {
    await otherBuy.click(); await sleep(200);
    const n = await page.evaluate(() => window.__mock.emits.filter((e) => e.ev === "shop_buy").length);
    ok("a back-shelf card still buys exactly once after a reveal", n === 1, "emits=" + n);
  } else {
    ok("a back-shelf card still buys exactly once after a reveal", true, "(all owned)");
  }

  await page.locator("#featMystery").screenshot({ path: path.join(SHOT_DIR, "mystery-revealed.png") }).catch(() => {});

  // Revealed stays revealed for the rotation…
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.__mock && !!window.__mock.socket, null, { timeout: 8000 });
  const persisted = await page.evaluate(() => ({
    stored: localStorage.getItem("spellbomb_featured_reveal"),
  }));
  ok("the reveal is remembered for the rest of the rotation", !!persisted.stored, JSON.stringify(persisted));
  ok("…keyed to the rotation itself, so tomorrow's crate is sealed again",
    persisted.stored === String(E.dailyFeaturedDeals(200007 * 86400000).day),
    `${persisted.stored}`);
  ok("no page errors through the whole reveal", errors.length === 0, errors.join(" | "));
  await ctx.close();
}

/* ================================================================== */
section("4. Spectacle scales with rarity, and stays short");
{
  // The four tiers of ceremony must be genuinely different lengths, and even
  // the longest has to stay short enough to survive being seen every day.
  const { ctx, page } = await openFeatured({ revealed: true });
  const beats = await page.evaluate(() => {
    const b = (k) => FEAT_REVEAL_BEATS[k];
    const total = (k) => b(k).shake + b(k).crack + b(k).burst + b(k).badge + b(k).hold;
    // What actually matters for "never annoying" is how long until the reward
    // is on screen — the rest is dwell time the player spends reading it.
    const toReward = (k) => b(k).shake + b(k).crack + b(k).burst;
    const keys = ["pop", "surge", "gold", "ultra"];
    return {
      map: ["common", "uncommon", "rare", "epic", "legendary", "prestige", "ultra"]
        .reduce((m, t) => { m[t] = featSpectacleOf(t); return m; }, {}),
      totals: keys.reduce((m, k) => (m[k] = total(k), m), {}),
      toReward: keys.reduce((m, k) => (m[k] = toReward(k), m), {}),
    };
  });
  ok("a Common gets the quick playful pop", beats.map.common === "pop" && beats.map.uncommon === "pop");
  ok("Rare and Epic get the punchier build", beats.map.rare === "surge" && beats.map.epic === "surge");
  ok("Legendary gets the golden reveal", beats.map.legendary === "gold");
  ok("the top tier gets the cinematic one", beats.map.ultra === "ultra" && beats.map.prestige === "ultra");
  ok("each tier is meaningfully longer than the last",
    beats.totals.pop < beats.totals.surge && beats.totals.surge < beats.totals.gold && beats.totals.gold < beats.totals.ultra,
    JSON.stringify(beats.totals));
  ok("the reward is on screen inside 1.5s even at the top tier",
    Object.values(beats.toReward).every((t) => t <= 1500), JSON.stringify(beats.toReward));
  ok("…and the whole sequence never runs past 2.3s", beats.totals.ultra <= 2300,
    JSON.stringify(beats.totals));
  await ctx.close();
}

/* ================================================================== */
section("5. Reduced motion gets the reward, not the theatre");
{
  const { ctx, page, errors } = await openFeatured({ day: 200007, reducedMotion: "reduce" });
  const secret = await hiddenIdOf(page);
  await page.click("#featMysteryBtn");
  await sleep(120);   // far shorter than even the "pop" timeline
  const st = await page.evaluate(() => {
    const box = document.getElementById("featMystery");
    const card = box.querySelector(".feat-offer");
    return {
      revealed: box.classList.contains("is-revealed"),
      revealing: box.classList.contains("is-revealing"),
      focused: !!document.querySelector(".feat-stage.is-focused"),
      id: card && card.dataset.id,
      cutVisible: !!card && !card.querySelector(".fo-cut").classList.contains("is-pending"),
    };
  });
  ok("the crate opens straight to the reward", st.revealed && st.id === secret, `${st.id} vs ${secret}`);
  ok("…with the discount already on it", st.cutVisible);
  ok("…and no suspense sequence left running", !st.revealing && !st.focused);
  ok("no page errors", errors.length === 0, errors.join(" | "));
  await ctx.close();
}

/* ================================================================== */
section("6. Responsive: composed, centred and on-screen at every width");
{
  for (const vp of [{ width: 2560, height: 1300, name: "2560" }, { width: 1920, height: 1000, name: "1920" },
                    { width: 1366, height: 800, name: "1366" }, { width: 1024, height: 900, name: "1024" },
                    { width: 768, height: 900, name: "768" }, { width: 390, height: 844, name: "390" }]) {
    const { ctx, page } = await openFeatured({ viewport: { width: vp.width, height: vp.height }, revealed: true });
    /* Cards arrive under an entrance stagger that translates and scales them.
       A rect read mid-flight is a claim about where a card is travelling, not
       about the layout — run every tween to its end (which is also what applies
       GSAP's clearProps) and measure the settled page. */
    await page.evaluate(() => {
      if (window.gsap) gsap.globalTimeline.getChildren(true, true, true).forEach((t) => { try { t.progress(1); } catch (e) {} });
      // The opened crate lands with a CSS animation of its own (fmLand).
      for (const a of document.getAnimations()) if (a.effect.getComputedTiming().endTime !== Infinity) a.finish();
    });
    await sleep(120);
    const m = await page.evaluate(() => {
      const d = document.documentElement;
      const g = document.getElementById("shopGrid");
      // A revealed crate contains a real .feat-offer, so offers alone is the
      // honest count of "how many of today's eight are laid out".
      const all = [...g.querySelectorAll(".feat-offer")];
      // The shop is one screenful and pages what does not fit, so an offer may
      // be laid out but on another page. Geometry is asserted about the page on
      // screen; the count is asserted about the shelf as a whole.
      const cards = all.filter((c) => c.offsetParent !== null).map((c) => c.getBoundingClientRect());
      const gr = g.getBoundingClientRect();
      return {
        overflow: d.scrollWidth - d.clientWidth,
        // 2px, not 1: the showcase's columns are fractional (minmax(0,1.3fr)
        // / minmax(0,1fr)), so a card's rounded right edge can land a pixel and
        // a half past the container's rounded one. That is sub-pixel arithmetic,
        // not a card sticking out — the failure this guards against is tens of
        // pixels wide.
        inside: cards.every((r) => r.left >= gr.left - 2 && r.right <= gr.right + 2),
        out: all.filter((c) => c.offsetParent !== null).map((c) => ({ cls: c.className, r: c.getBoundingClientRect() }))
          .filter((o) => !(o.r.left >= gr.left - 2 && o.r.right <= gr.right + 2))
          .map((o) => `${o.cls.trim().split(/\s+/).slice(0, 3).join(".")} L${Math.round(o.r.left)} R${Math.round(o.r.right)} vs L${Math.round(gr.left)} R${Math.round(gr.right)}`),
        widest: Math.max(...cards.map((r) => Math.round(r.width))),
        narrowest: Math.min(...cards.map((r) => Math.round(r.width))),
        onPage: cards.length,
        count: all.length,
      };
    });
    ok(`${vp.name}: no horizontal overflow`, m.overflow <= 1, "over by " + m.overflow);
    ok(`${vp.name}: every card on the page stays inside the showcase`, m.inside,
      `${m.onPage} on page of ${m.count} :: ${m.out.join(" | ")}`);
    ok(`${vp.name}: all eight offers are laid out`, m.count === 8, "count=" + m.count);
    await page.locator("#shopStage").screenshot({ path: path.join(SHOT_DIR, `featured-${vp.name}.png`) }).catch(() => {});
    await ctx.close();
  }
}

await browser.close();
srv.kill();

console.log(`\n${fail ? "✗" : "✓"} featured: ${pass} passed, ${fail} failed`);
if (fail) { console.log(fails.map((f) => "  · " + f).join("\n")); process.exit(1); }
