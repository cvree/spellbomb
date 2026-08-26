// QA suite for the SALVO — "open all chests" opening every chest AT ONCE.
//
// Run:  npm run test:salvo
//   Requires Playwright + Chromium (QA_CHROMIUM or the bundled build).
//   QA_PORT default 8108.
//
// What is being pinned here is the whole point of the feature, and each of
// these is a way it has previously been "implemented" without actually being
// simultaneous:
//
//   1. ONE cinematic, not N. The vault's five tiers must produce one stage,
//      one charge and one summary — never a chain with an "Open next" button.
//   2. EVERY chest is on stage. A salvo of nine draws nine chest rigs, in
//      their own tier art, not one rig with a ×9 label on it.
//   3. EVERY lid on the SAME frame. No stagger — a ripple is a queue with
//      better manners.
//   4. THE WHOLE HAUL at once. Every reward card is revealed together, not
//      one every 230ms.
//   5. Nothing is lost or double-spent: one request per tier, every opening
//      in the summary, and a refused request still shows what was gathered.
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const E = require("../lib/economy.js");
const { EMOTES } = require("../lib/rules.js");

const EXE = process.env.QA_CHROMIUM || (() => { try { return chromium.executablePath(); } catch { return undefined; } })();
const PORT = process.env.QA_PORT || 8108;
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
function makeProfile(chests) {
  const owned = { avatars: ["av_bee"], frames: [], bombs: [], arrows: [], backgrounds: [], emotes: [] };
  return {
    v: 2, econV: E.ECON_VERSION, id: "qa", name: "QA", coins: 120000, lp: 40,
    wins: 5, gamesPlayed: 20, bestStreak: 6, totalCorrect: 90, survivals: 8, eliminations: 12,
    owned, botWins: { easy: 1, medium: 1, hard: 0 },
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

async function newPage(viewport = { width: 1280, height: 900 }) {
  const ctx = await browser.newContext({ viewport });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(String(e)));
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

/* The vault is opened from the shop's "N chests waiting" pill. */
async function bootVault(page, chests) {
  await page.evaluate(({ profile, catalog, economy }) => {
    window.__mock.server("profile_data", { profile, catalog, economy, freeAvatars: ["av_bomb_bob"],
      daily: { date: "2026-07-24", completedToday: false, streak: 3, total: 9, inProgress: false, progressCount: 0, resetInMs: 3600000 },
      quickResponses: [] });
  }, { profile: makeProfile(chests), catalog: CATALOG, economy: ECONOMY });
  await page.evaluate(() => document.querySelector('[data-nav="shop"]').click());
  await page.waitForSelector("#screen-shop.active", { timeout: 5000 });
  await sleep(200);
  await page.$eval("#shopVaultPill", el => el.click());   // it pulses forever, so Playwright never calls it stable
  await page.waitForSelector("#vaultSheet:not([hidden])", { timeout: 5000 });
  await sleep(150);
}

/* Answer whatever chest_open requests the client has sent but not yet been
   answered for. Returns how many it answered. Rolls come from the REAL
   economy module, so the cards on stage are cards the server could send.

   A salvo is ONE request carrying a plan of [{chestId,count}, …] — see
   chest_open in server.js. It used to be one request per tier, fired back to
   back, which the server's 200ms flood guard silently dropped after the
   first: the run stalled, nothing was drawn, and the rewards only surfaced on
   the next page refresh. One request has no such window, so this answers the
   whole plan in one reply the way the real server does. */
async function answerPending(page, seen) {
  const reqs = await page.evaluate(() => window.__mock.emits.filter(e => e.ev === "chest_open").map(e => e.payload));
  let answered = 0;
  for (let i = seen.n; i < reqs.length; i++) {
    const req = reqs[i];
    const entries = Array.isArray(req.plan) && req.plan.length
      ? req.plan.map(e => [e.chestId, e.count])
      : [[req.chestId, req.count]];
    const openings = [];
    let k = 0;
    for (const [chestId, count] of entries) {
      for (let j = 0; j < count; j++, k++) {
        const roll = E.openChest(chestId, { owned: [], pity: { sinceEpic: 0, sinceNew: 0 } },
          E.seededRng(1000 + i * 37 + k));
        openings.push({ openId: `${chestId}-${i}-${k}`, chestId, gold: roll.gold, rewards: roll.rewards,
          guarantees: [], collectionComplete: false });
      }
      // The echoed profile must SPEND only what this request consumed — the
      // client refuses to ask for a chest its own profile says it no longer
      // holds, so returning an empty vault here would quietly test nothing.
      seen.chests[chestId] = Math.max(0, (seen.chests[chestId] || 0) - count);
    }
    seen.n++;
    await page.evaluate(({ topId, opened, nonce, salvo, openings, profile }) => {
      window.__mock.server("chest_opened", { ok: true, action: "open", chestId: topId, opened, nonce,
        salvo, openings, milestones: [], profile });
    }, { topId: entries[0][0], opened: openings.length, nonce: req.nonce, salvo: entries.length > 1 || openings.length > 1,
         openings, profile: makeProfile({ ...seen.chests }) });
    answered++;
    await sleep(60);
  }
  return answered;
}
/* Drain the whole run. A salvo is a single round trip now, but the loop is
   kept so a run that somehow issues a second request is answered rather than
   left hanging — a stalled run is exactly the bug this suite exists for. */
async function drain(page, chests) {
  const seen = { n: 0, chests: { ...chests } };
  for (let i = 0; i < 12; i++) {
    const answered = await answerPending(page, seen);
    if (!answered) break;
    await sleep(90);
  }
  return seen.n;
}

/* ===================================================================== */
const VAULT1 = { bronze: 3, silver: 2, golden: 2, daily: 1, ultra: 1 };
section("1. Open everything is ONE cinematic, not a chain of them");
{
  const { ctx, page, errors } = await newPage();
  await bootVault(page, VAULT1);

  ok("the vault button promises one gesture, not a run",
    /at once/i.test(await page.$eval("#vaultOpenAll", e => e.textContent)),
    await page.$eval("#vaultOpenAll", e => e.textContent));

  await page.$eval("#vaultOpenAll", el => el.click());
  await sleep(120);
  ok("nothing is drawn while the run is still being gathered",
    await page.$eval("#chestStage", e => e.hidden));

  const requests = await drain(page, VAULT1);
  ok("the whole vault goes out as ONE request, not one per tier",
    requests === 1, "requests=" + requests);
  const plan = await page.evaluate(() =>
    window.__mock.emits.filter(e => e.ev === "chest_open").map(e => e.payload)[0]);
  ok("…and that request carries every tier the vault holds",
    Array.isArray(plan.plan) && plan.plan.length === 5, JSON.stringify(plan.plan || plan));
  ok("…with the count each tier is owed",
    (plan.plan || []).reduce((n, e) => n + e.count, 0) === 9,
    JSON.stringify(plan.plan));

  await page.waitForSelector("#chestStage:not([hidden])", { timeout: 8000 });
  const head = await page.evaluate(() => ({
    title: document.getElementById("chestTitle").textContent,
    queue: document.getElementById("chestQueue").textContent,
    rigs: document.querySelectorAll("#chestArt .sv-chest").length,
    salvo: document.getElementById("chestArt").classList.contains("cs-salvo"),
    tiers: [...new Set([...document.querySelectorAll("#chestArt .sv-chest")].map(n => n.dataset.chest))],
    stageTier: document.getElementById("chestStage").dataset.chest,
    multHidden: document.getElementById("chestMult").hidden,
  }));
  ok("the stage says how many chests are being opened", /9 chests/.test(head.title), head.title);
  ok("…and that they go together", /once|frame/i.test(head.queue), head.queue);
  ok("every chest in the haul is drawn, not one with a ×N on it", head.rigs === 9, "rigs=" + head.rigs);
  ok("…each in its own tier art", head.tiers.length === 5, JSON.stringify(head.tiers));
  ok("the stage takes its colour from the best chest in the haul", head.stageTier === "ultra", head.stageTier);
  ok("the one-at-a-time batch counter stays out of it", head.multHidden === true);

  // Charge it to the end by hand rather than waiting out the auto-drift.
  await page.waitForSelector('#chestStage[data-state="CHARGING"]', { timeout: 6000 });
  for (let i = 0; i < 10; i++) { await page.$eval("#chestArt", el => el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }))); await sleep(30); }
  await page.waitForSelector('#chestStage[data-state="REVEALING"], #chestStage[data-state="SUMMARY"]', { timeout: 12000 });
  await sleep(120);

  const reveal = await page.evaluate(() => {
    const cards = [...document.querySelectorAll("#chestRewards .rw-card")];
    return { total: cards.length, shown: cards.filter(c => c.classList.contains("in")).length };
  });
  ok("the whole haul is revealed on one frame, not one card at a time",
    reveal.total > 1 && reveal.shown === reveal.total, JSON.stringify(reveal));

  await page.waitForSelector('#chestStage[data-state="SUMMARY"]', { timeout: 12000 });
  const summary = await page.evaluate(() => ({
    next: document.getElementById("chestNext").hidden,
    done: document.getElementById("chestDone").hidden,
    caption: document.getElementById("chestQueue").textContent,
    gold: document.getElementById("chestGold").textContent,
  }));
  ok("there is no Open next — the run is already over", summary.next === true);
  ok("…only Done", summary.done === false);
  ok("the summary counts the whole haul", /9 chests/.test(summary.caption), summary.caption);
  ok("…and the gold is the run's total, in one number", /\d/.test(summary.gold), summary.gold);
  ok("no fatal JS errors", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

/* ===================================================================== */
section("2. Every lid leaves on the same frame");
{
  const { ctx, page, errors } = await newPage();
  await bootVault(page, { bronze: 6 });
  await page.$eval("#vaultOpenAll", el => el.click());
  await drain(page, { bronze: 6 });
  await page.waitForSelector('#chestStage[data-state="CHARGING"]', { timeout: 8000 });
  /* Snapshot the lids a few frames INTO the throw and no later. The throw is
     one tween with stagger:0, so at any moment inside it every lid is at the
     same angle; the blow-off that follows it is deliberately scattered, and
     sampling after that starts would be measuring the scatter, not the
     stagger. The snapshot is armed in-page off the state attribute so it
     cannot drift with the round-trip time of a Playwright call. */
  await page.evaluate(() => {
    window.__lidSnap = null;
    const st = document.getElementById("chestStage");
    const mo = new MutationObserver(() => {
      if (st.dataset.state !== "OPENING") return;
      mo.disconnect();
      setTimeout(() => {
        window.__lidSnap = [...document.querySelectorAll("#chestArt .cs-chest-lidcap")].map(n => {
          const m = new DOMMatrixReadOnly(getComputedStyle(n).transform);
          return Math.round(Math.atan2(m.b, m.a) * 180 / Math.PI);
        });
      }, 70);
    });
    mo.observe(st, { attributes: true, attributeFilter: ["data-state"] });
  });
  for (let i = 0; i < 10; i++) { await page.$eval("#chestArt", el => el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }))); await sleep(30); }
  await page.waitForFunction(() => Array.isArray(window.__lidSnap), null, { timeout: 12000 });
  const spread = await page.evaluate(() => {
    const rots = window.__lidSnap;
    return { n: rots.length, min: Math.min(...rots), max: Math.max(...rots) };
  });
  ok("six lids are on stage", spread.n === 6, JSON.stringify(spread));
  ok("…and every one of them is at the same point in the throw",
    Math.abs(spread.max - spread.min) <= 2, JSON.stringify(spread));
  ok("no fatal JS errors", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

/* ===================================================================== */
section("3. One chest is still one chest");
{
  const { ctx, page, errors } = await newPage();
  await bootVault(page, { golden: 1 });
  await page.$eval("#vaultOpenAll", el => el.click());
  await drain(page, { golden: 1 });
  await page.waitForSelector("#chestStage:not([hidden])", { timeout: 8000 });
  const solo = await page.evaluate(() => ({
    salvo: document.getElementById("chestArt").classList.contains("cs-salvo"),
    rigs: document.querySelectorAll("#chestArt .sv-chest").length,
    title: document.getElementById("chestTitle").textContent,
  }));
  ok("a single chest gets its own cinematic, not a grid of one", solo.salvo === false && solo.rigs === 0, JSON.stringify(solo));
  ok("…and is named, not counted", /chest/i.test(solo.title) && !/^1 chests/.test(solo.title), solo.title);
  ok("no fatal JS errors", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

/* ===================================================================== */
section("4. A run is never left hanging — refused or throttled");
{
  const { ctx, page, errors } = await newPage();
  await bootVault(page, { bronze: 2, ultra: 1 });
  await page.$eval("#vaultOpenAll", el => el.click());
  await sleep(120);
  /* THE BUG THIS SUITE EXISTS FOR. The server's flood guard used to drop a
     too-quick chest_open without replying at all, and the client blocks on
     the reply — so the run stopped dead, the stage never opened, and the
     rewards (already banked) only turned up on the next page refresh. The
     guard answers out loud now, and the client re-sends the same idempotent
     nonce rather than sitting there. */
  await page.evaluate(() => window.__mock.server("chest_opened", { ok: false, throttled: true, error: "One chest at a time." }));
  // Waited for, not slept through: the re-send is on a short timer in the
  // page, and a fixed host-side sleep races it on a loaded machine.
  await page.waitForFunction(() => window.__mock.emits.filter(e => e.ev === "chest_open").length >= 2,
    null, { timeout: 4000 }).catch(() => {});
  const resent = await page.evaluate(() => window.__mock.emits.filter(e => e.ev === "chest_open").map(e => e.payload));
  ok("a throttled reply is re-sent rather than swallowed", resent.length >= 2, "requests=" + resent.length);
  ok("…under the SAME nonce, so the server replays instead of re-rolling",
    resent.length >= 2 && resent[1].nonce === resent[0].nonce, JSON.stringify(resent.map(r => r.nonce)));

  const seen = { n: resent.length - 1, chests: { bronze: 2, ultra: 1 } };
  await answerPending(page, seen);
  await page.waitForSelector("#chestStage:not([hidden])", { timeout: 8000 });
  const got = await page.evaluate(() => document.querySelectorAll("#chestArt .sv-chest").length
    || (document.getElementById("chestArt").innerHTML ? 1 : 0));
  ok("…and the cinematic runs once the retry lands", got >= 1, "rigs=" + got);
  ok("no fatal JS errors", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

/* ===================================================================== */
section("4b. A hard refusal ends the run instead of stranding it");
{
  const { ctx, page, errors } = await newPage();
  await bootVault(page, { bronze: 2, ultra: 1 });
  await page.$eval("#vaultOpenAll", el => el.click());
  await sleep(120);
  await page.evaluate(() => window.__mock.server("chest_opened", { ok: false, error: "You don't have that chest." }));
  await sleep(300);
  const after = await page.evaluate(() => ({
    stage: document.getElementById("chestStage").hidden,
    toast: !!document.querySelector(".toast, #toast, .toast-item"),
  }));
  ok("nothing is drawn for a run that never landed", after.stage === true);
  // The vault can be opened again straight away — the client is not still
  // holding a nonce for a request that will never be answered.
  await page.$eval("#shopVaultPill", el => el.click());
  await page.waitForSelector("#vaultSheet:not([hidden])", { timeout: 5000 });
  await page.$eval("#vaultOpenAll", el => el.click());
  await page.waitForFunction(() => window.__mock.emits.filter(e => e.ev === "chest_open").length >= 2,
    null, { timeout: 4000 }).catch(() => {});
  const retried = await page.evaluate(() => window.__mock.emits.filter(e => e.ev === "chest_open").length);
  ok("…and the next attempt is allowed to ask again", retried >= 2, "requests=" + retried);
  ok("no fatal JS errors", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

/* ===================================================================== */
section("5. A big haul stays on one screen");
{
  const { ctx, page, errors } = await newPage();
  const FULL = { bronze: 10, silver: 10, golden: 10, daily: 10, ultra: 10 };
  await bootVault(page, FULL);
  await page.$eval("#vaultOpenAll", el => el.click());
  await drain(page, FULL);
  await page.waitForSelector("#chestStage:not([hidden])", { timeout: 12000 });
  const big = await page.evaluate(() => ({
    rigs: document.querySelectorAll("#chestArt .sv-chest").length,
    more: document.querySelector("#chestArt .sv-more")?.textContent || "",
    /* The rigs themselves must sit inside the grid's box. scrollWidth is the
       wrong measure here: the god-ray fan behind each chest is 230% of its
       rig by design and deliberately spills, so it inflates scrollWidth
       without a single chest being out of place. */
    fits: (() => {
      const g = document.querySelector("#chestArt .sv-grid"); if (!g) return null;
      const gr = g.getBoundingClientRect();
      return [...g.children].every(n => {
        const r = n.getBoundingClientRect();
        return r.left >= gr.left - 1 && r.right <= gr.right + 1;
      });
    })(),
    pageSideways: document.documentElement.scrollWidth > window.innerWidth + 1,
  }));
  ok("the grid is capped rather than unbounded", big.rigs > 0 && big.rigs <= 24, "rigs=" + big.rigs);
  ok("…and says how many it could not draw", /^\+\d+$/.test(big.more.trim()), big.more);
  ok("every chest sits inside the grid — nothing hangs off the side", big.fits === true);
  ok("…and neither does the page", big.pageSideways === false);
  await page.waitForSelector('#chestStage[data-state="CHARGING"]', { timeout: 8000 });
  for (let i = 0; i < 10; i++) { await page.$eval("#chestArt", el => el.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }))); await sleep(30); }
  await page.waitForSelector('#chestStage[data-state="SUMMARY"]', { timeout: 20000 });
  const dense = await page.evaluate(() => ({
    cards: document.querySelectorAll("#chestRewards .rw-card").length,
    shown: document.querySelectorAll("#chestRewards .rw-card.in").length,
    dense: document.getElementById("chestRewards").classList.contains("dense"),
  }));
  ok("every reward from every chest is on the summary", dense.cards >= 50, "cards=" + dense.cards);
  ok("…all of them revealed", dense.shown === dense.cards, JSON.stringify(dense));
  ok("…and tightened so the haul is one picture", dense.dense === true);
  ok("no fatal JS errors", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

console.log("\n================================================");
console.log(`RESULT: ${pass} passed, ${fail} failed`);
if (fails.length) { console.log("\nFailures:"); fails.forEach(f => console.log("  ✗ " + f)); }
await browser.close();
srv.kill();
process.exit(fail ? 1 : 0);
