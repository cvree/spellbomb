"use strict";
/* =====================================================================
   SPELLBOMB — economy & chest regression tests
   Run: node test/economy.test.js

   These pin the PROMISES the shop makes to the player. If a number in
   lib/economy.js changes, that's fine — these tests read the config. What
   they refuse to let regress is the behavior:

     · published odds are the odds actually rolled
     · guaranteed minimum rarities are really guaranteed
     · bad-luck protection fires at the stated threshold, every time
     · duplicates always convert to gold, never to nothing
     · rarity is a real ceiling (a Bronze Chest cannot mint an Epic)
     · chest-, daily- and ultra-exclusive items have no purchase path
     · a completed collection makes chests MORE valuable, not dead
   ===================================================================== */
const assert = require("assert");
const E = require("../lib/economy");

let passed = 0, failed = 0;
function t(name, fn) {
  try { fn(); console.log("  ✅ " + name); passed++; }
  catch (e) { console.log("  ❌ " + name + "\n     " + e.message); failed++; }
}
const rng = seed => E.seededRng(seed);

console.log("\n— catalog integrity —");

t("every cosmetic has a unique id, a known rarity and a known pool", () => {
  const ids = E.ALL_COSMETICS.map(c => c.id);
  assert.strictEqual(new Set(ids).size, ids.length, "no duplicate ids");
  const pools = new Set(["starter", "core", "chest", "daily", "ultra", "shop", "secret", "feat"]);
  for (const c of E.ALL_COSMETICS) {
    assert.ok(E.RARITIES.includes(c.rarity), c.id + " rarity");
    assert.ok(pools.has(c.pool), c.id + " pool");
    assert.ok(c.type && c.name, c.id + " has type + name");
  }
});

t("every legacy cosmetic id still exists with its original type and key/symbol", () => {
  // These are the ids that shipped before the chest economy. If any of them
  // disappeared or changed shape, existing players would lose owned items.
  //
  // Avatars stopped BEING emoji when the SVG roster shipped — each of these
  // ids now names an original SpellBomb character instead. What must not
  // change is the id itself (ownership is keyed on it) and its rarity/pool
  // (the whole chest economy is balanced against them). The emoji each id
  // used to render as still has to RESOLVE back to it, or a profile that was
  // last saved before the migration would land on the wrong character.
  const legacy = {
    av_turtle: "🐢", av_bee: "🐝", av_dino: "🦖", av_octo: "🐙", av_owl: "🦉", av_pizza: "🍕",
    av_cactus: "🌵", av_pumpkin: "🎃", av_ninja: "🥷", av_vamp: "🧛", av_shark: "🦈", av_crown: "👑"
  };
  const AV = require("../public/js/avatars.js");
  for (const [id, emoji] of Object.entries(legacy)) {
    const c = E.COSMETIC_BY_ID.get(id);
    assert.ok(c, id + " still in the catalog");
    assert.strictEqual(c.type, "avatar");
    assert.ok(c.symbol, id + " has a sprite symbol");
    assert.strictEqual(AV.resolveAvatarId(emoji), id, `${emoji} must still migrate to ${id}`);
  }
  const keyed = { fr_neon: "neon", fr_ice: "ice", fr_gold: "gold", fr_fire: "fire", fr_rainbow: "rainbow",
    bs_pumpkin: "pumpkin", bs_beach: "beach", bs_melon: "melon", bs_gold: "gold", bs_disco: "disco",
    ar_electric: "electric", ar_toxic: "toxic", ar_candy: "candy", ar_royal: "royal",
    bg_sunset: "sunset", bg_galaxy: "galaxy", bg_grid: "grid", bg_aurora: "aurora",
    bg_dev: "dev", bg_mexico: "mexico" };
  for (const [id, key] of Object.entries(keyed)) {
    const c = E.COSMETIC_BY_ID.get(id);
    assert.ok(c, id + " still in the catalog");
    assert.strictEqual(c.key, key, id + " keeps its CSS key");
  }
});

t("the two named prestige anchors are priced exactly as designed", () => {
  assert.strictEqual(E.COSMETIC_BY_ID.get("bs_disco").price, 100000, "Disco Bomb costs 100,000 gold");
  assert.strictEqual(E.COSMETIC_BY_ID.get("bs_gold").price, 50000, "Golden Bomb costs 50,000 gold");
});

t("only core + shop cosmetics have a price; everything else states its chest", () => {
  for (const c of E.ALL_COSMETICS) {
    if (c.pool === "core" || c.pool === "shop") assert.strictEqual(typeof c.price, "number", c.id + " is buyable");
    else assert.strictEqual(c.price, null, c.id + " (" + c.pool + ") must have no purchase path");
  }
  assert.match(E.acquisitionLabel("bs_disco"), /Direct purchase only/);
  assert.match(E.acquisitionLabel("fr_chad"), /Ultra Chest exclusive/);
  assert.match(E.acquisitionLabel("bg_dawn"), /Daily Chest exclusive/);
  assert.match(E.acquisitionLabel("bs_plasma"), /Found in/);
  assert.match(E.acquisitionLabel("fr_gold"), /or buy for/);
});

t("the Disco Bomb is purchase-only — it is in NO chest pool", () => {
  assert.deepStrictEqual(E.chestsContaining("bs_disco"), [], "prestige purchase, never a drop");
  for (const id of E.CHEST_IDS) assert.ok(!E.chestPool(id).some(c => c.id === "bs_disco"), id + " pool excludes it");
});

t("secret easter-egg cosmetics are in no chest and no completion percentage", () => {
  for (const id of ["bg_dev", "bg_mexico"]) {
    assert.deepStrictEqual(E.chestsContaining(id), [], id + " never drops");
    assert.strictEqual(E.COSMETIC_BY_ID.get(id).price, null, id + " never sells");
  }
  const all = E.ALL_COSMETICS.map(c => c.id);
  const stats = E.collectionStats(all);
  assert.strictEqual(stats.pct, 100, "owning everything reads as 100%");
  assert.ok(stats.total < all.length, "secrets are excluded from the denominator");
});

console.log("\n— published odds are the real odds —");

t("every chest's odds table sums to exactly 1", () => {
  for (const id of E.CHEST_IDS) {
    const sum = E.RARITIES.reduce((s, r) => s + (E.CHESTS[id].odds[r] || 0), 0);
    assert.ok(Math.abs(sum - 1) < 1e-9, id + " sums to " + sum);
  }
});

t("rollRarity converges on the published table (100k draws, ±1.5%)", () => {
  const r = rng(4242);
  const counts = E.RARITIES.reduce((m, k) => (m[k] = 0, m), {});
  const N = 100000;
  for (let i = 0; i < N; i++) counts[E.rollRarity("golden", r)]++;
  for (const rar of E.RARITIES) {
    const actual = counts[rar] / N, published = E.CHESTS.golden.odds[rar];
    assert.ok(Math.abs(actual - published) < 0.015,
      `${rar}: rolled ${(actual * 100).toFixed(2)}% vs published ${(published * 100).toFixed(2)}%`);
  }
});

t("chestInfo publishes the same table the server rolls against", () => {
  for (const id of E.CHEST_IDS) {
    assert.deepStrictEqual(E.chestInfo(id).odds, E.CHESTS[id].odds, id);
    assert.strictEqual(E.chestInfo(id).price, E.CHESTS[id].price, id + " price");
  }
});

console.log("\n— rarity ceilings: a Bronze Chest cannot mint an Epic —");

t("no chest ever produces a reward above its stated ceiling", () => {
  for (const id of E.CHEST_IDS) {
    const ceiling = E.CHESTS[id].maxRarity;
    const r = rng(99 + id.length);
    const owned = new Set();
    let pity = { sinceEpic: 0, sinceNew: 0 };
    for (let i = 0; i < 3000; i++) {
      const res = E.openChest(id, { owned, pity }, r);
      pity = res.pity;
      for (const rw of res.rewards) {
        if (!rw.rarity) continue;
        assert.ok(E.rarityOrder(rw.rarity) <= E.rarityOrder(ceiling),
          `${id} produced a ${rw.rarity} (${rw.name}) above its ${ceiling} ceiling`);
        if (rw.kind === "cosmetic") owned.add(rw.id);
      }
    }
  }
});

t("a Bronze Chest can never contain the Golden Bomb, a Chad item, or a Daily exclusive", () => {
  const pool = E.chestPool("bronze").map(c => c.id);
  for (const id of ["bs_gold", "bs_core", "fr_chad", "bg_chad", "av_trophy", "bg_dawn", "av_sun", "bs_disco"])
    assert.ok(!pool.includes(id), "bronze pool must not contain " + id);
});

console.log("\n— guarantees —");

t("a Golden Chest always yields at least one Uncommon-or-better", () => {
  const r = rng(7);
  const owned = new Set();
  let pity = { sinceEpic: 0, sinceNew: 0 };
  for (let i = 0; i < 2000; i++) {
    const res = E.openChest("golden", { owned, pity }, r);
    pity = res.pity;
    const best = res.rewards.filter(x => x.rarity)
      .reduce((b, x) => (b && E.rarityOrder(b) >= E.rarityOrder(x.rarity) ? b : x.rarity), null);
    assert.ok(best && E.atLeast(best, "uncommon"), `opening #${i} best was ${best}`);
    for (const rw of res.rewards) if (rw.kind === "cosmetic") owned.add(rw.id);
  }
});

t("an Ultra Chest always yields at least one Rare-or-better, and never a Common", () => {
  const r = rng(8);
  const owned = new Set();
  let pity = { sinceEpic: 0, sinceNew: 0 };
  for (let i = 0; i < 2000; i++) {
    const res = E.openChest("ultra", { owned, pity }, r);
    pity = res.pity;
    const rarities = res.rewards.filter(x => x.rarity).map(x => x.rarity);
    assert.ok(rarities.some(x => E.atLeast(x, "rare")), `opening #${i} had no rare+: ${rarities}`);
    for (const rw of res.rewards) if (rw.kind === "cosmetic") owned.add(rw.id);
  }
});

t("an Ultra Chest on a fresh account always contains something NEW", () => {
  const r = rng(9);
  const owned = new Set();
  for (let i = 0; i < 500; i++) {
    const res = E.openChest("ultra", { owned, pity: { sinceEpic: 0, sinceNew: 0 } }, r);
    const anyLeft = E.chestPool("ultra").some(c => !owned.has(c.id));
    if (!anyLeft) break;
    assert.ok(res.rewards.some(x => x.kind === "cosmetic"), `opening #${i} handed back only duplicates`);
    for (const rw of res.rewards) if (rw.kind === "cosmetic") owned.add(rw.id);
  }
});

console.log("\n— bad-luck protection —");

t("the epic guarantee fires at exactly the stated threshold, never later", () => {
  const r = rng(1234);
  const owned = new Set();
  let pity = { sinceEpic: 0, sinceNew: 0 }, worstGap = 0, gap = 0, fired = 0;
  for (let i = 0; i < 4000; i++) {
    if (pity.sinceEpic >= E.PITY.epicAfter) fired++;
    const res = E.openChest("golden", { owned, pity }, r);
    const gotEpic = res.rewards.some(x => x.rarity && E.atLeast(x.rarity, "epic"));
    gap = gotEpic ? 0 : gap + 1;
    worstGap = Math.max(worstGap, gap);
    for (const rw of res.rewards) if (rw.kind === "cosmetic") owned.add(rw.id);
    pity = res.pity;
  }
  assert.ok(worstGap <= E.PITY.epicAfter,
    `went ${worstGap} chests without an epic; the UI promises at most ${E.PITY.epicAfter}`);
  assert.ok(fired > 0, "the guarantee actually engaged during the run");
});

t("a pity-forced Epic is never quietly downgraded into a Rare", () => {
  // Own every epic-and-below item so the picker is tempted to walk downward.
  const owned = new Set(E.chestPool("golden").filter(c => !E.atLeast(c.rarity, "epic")).map(c => c.id));
  const res = E.openChest("golden", { owned, pity: { sinceEpic: E.PITY.epicAfter, sinceNew: 0 } }, rng(55));
  assert.ok(res.guaranteesApplied.includes("epic-pity"), "the guarantee was applied");
  assert.ok(res.rewards.some(x => x.rarity && E.atLeast(x.rarity, "epic")),
    "an epic-or-better was actually delivered: " + JSON.stringify(res.rewards));
});

t("the new-item guarantee delivers an unowned cosmetic when one exists", () => {
  // A player who owns everything EXCEPT one legendary, with new-item pity ready.
  const pool = E.chestPool("golden");
  const holdout = pool.find(c => c.rarity === "legendary");
  const owned = new Set(pool.filter(c => c.id !== holdout.id).map(c => c.id));
  const res = E.openChest("golden", { owned, pity: { sinceEpic: 0, sinceNew: E.PITY.newItemAfter } }, rng(77));
  assert.ok(res.guaranteesApplied.includes("new-item-pity"), "the guarantee was applied");
  assert.ok(res.rewards.some(x => x.kind === "cosmetic" && x.id === holdout.id),
    "the one remaining item was delivered: " + JSON.stringify(res.rewards.map(x => x.id || x.kind)));
});

t("pityStatus counts down in plain language and never goes negative", () => {
  const fresh = E.pityStatus({ sinceEpic: 0, sinceNew: 0 });
  assert.strictEqual(fresh.epicIn, E.PITY.epicAfter);
  assert.match(fresh.epicText, /guaranteed within/);
  const ready = E.pityStatus({ sinceEpic: 999, sinceNew: 999 });
  assert.strictEqual(ready.epicIn, 0);
  assert.strictEqual(ready.newIn, 0);
  assert.match(ready.epicText, /guaranteed in your next/);
  assert.match(ready.newText, /don't own yet/);
});

console.log("\n— duplicate protection —");

t("a fresh account never receives a duplicate while unowned items remain", () => {
  for (const id of E.CHEST_IDS) {
    const r = rng(31 + id.length);
    const owned = new Set();
    let pity = { sinceEpic: 0, sinceNew: 0 };
    for (let i = 0; i < 60; i++) {
      const res = E.openChest(id, { owned, pity }, r);
      pity = res.pity;
      // Duplicates are only legitimate once the reachable band is exhausted.
      // A cosmetic won EARLIER IN THE SAME CHEST counts as owned for the slots
      // after it — one chest never hands out the same item twice.
      const seen = new Set(owned);
      for (const rw of res.rewards) {
        if (rw.kind === "cosmetic") { seen.add(rw.id); continue; }
        if (rw.kind !== "duplicate") continue;
        // A slot with a published rarity FLOOR (Ultra's first slot, and any
        // guaranteed-minimum re-roll) cannot reach beneath it — handing you a
        // Common there would break the guarantee the chest UI just made. When
        // that is what forced the duplicate, openChest says so on the reward,
        // and the reachable band starts at the floor rather than at Common.
        const floor = rw.floor || null;
        const sameBand = E.chestPool(id).filter(c => !seen.has(c.id)
          && E.rarityOrder(c.rarity) <= E.rarityOrder(rw.rarity)
          && (!floor || E.rarityOrder(c.rarity) >= E.rarityOrder(floor)));
        assert.strictEqual(sameBand.length, 0,
          `${id} handed a duplicate ${rw.rarity} while ${sameBand.length} unowned item(s) in its reachable band remained`);
      }
      const grantedIds = res.rewards.filter(x => x.kind === "cosmetic").map(x => x.id);
      assert.strictEqual(new Set(grantedIds).size, grantedIds.length, id + " granted the same item twice in one chest");
      for (const gid of grantedIds) owned.add(gid);
    }
  }
});

t("every duplicate converts to gold — a chest slot is never worth nothing", () => {
  const owned = new Set(E.ALL_COSMETICS.map(c => c.id)); // owns literally everything
  const r = rng(404);
  for (const id of E.CHEST_IDS) {
    for (let i = 0; i < 200; i++) {
      const res = E.openChest(id, { owned, pity: { sinceEpic: 0, sinceNew: 9 } }, r);
      assert.ok(res.gold > 0, id + " paid zero gold");
      for (const rw of res.rewards) {
        if (rw.kind === "duplicate") assert.ok(rw.gold > 0, id + " duplicate paid nothing");
        assert.notStrictEqual(rw.kind, "cosmetic", id + " granted a 'new' item to a complete collection");
      }
    }
  }
});

t("duplicate gold scales with rarity and with chest tier", () => {
  for (const id of E.CHEST_IDS) {
    let prev = 0;
    for (const r of E.RARITIES) {
      const g = E.duplicateGold(r, id);
      assert.ok(g > prev, `${id}: ${r} duplicate (${g}) should beat the tier below (${prev})`);
      prev = g;
    }
  }
  assert.ok(E.duplicateGold("legendary", "ultra") > E.duplicateGold("legendary", "bronze"),
    "an Ultra duplicate pays more than a Bronze one");
  assert.ok(E.duplicateGold("legendary", "ultra") >= 20000,
    "a legendary duplicate out of an Ultra Chest is a real reward, not an insult");
});

t("a complete collection makes chests MORE valuable, not dead weight", () => {
  const owned = E.ALL_COSMETICS.map(c => c.id);
  const complete = E.simulate("golden", 300, { owned, rng: rng(12) });
  const fresh = E.simulate("golden", 300, { rng: rng(12) });
  assert.ok(complete.avgGold > fresh.avgGold,
    `complete collection avg ${complete.avgGold} should beat fresh-account avg ${fresh.avgGold}`);
});

console.log("\n— economy shape —");

t("chest prices rise with chest tier, and the Daily Chest is not for sale", () => {
  assert.strictEqual(E.CHESTS.daily.price, null, "the Daily Chest is earned, never bought");
  assert.ok(!E.BUYABLE_CHEST_IDS.includes("daily"));
  const priced = ["bronze", "silver", "golden", "ultra"];
  for (let i = 1; i < priced.length; i++)
    assert.ok(E.CHESTS[priced[i]].price > E.CHESTS[priced[i - 1]].price,
      `${priced[i]} must cost more than ${priced[i - 1]}`);
});

t("buying a chest is a gold SINK — average gold back is well under its price", () => {
  for (const id of E.BUYABLE_CHEST_IDS) {
    const s = E.simulate(id, 500, { rng: rng(600 + id.length) });
    assert.ok(s.avgGold < E.CHESTS[id].price,
      `${id} returns ${s.avgGold} gold on average against a ${E.CHESTS[id].price} price — that's an infinite-gold loop`);
  }
});

t("chest reward pools are never empty and every exclusive is reachable", () => {
  for (const id of E.CHEST_IDS) assert.ok(E.chestPool(id).length > 0, id + " has a pool");
  // Every non-purchasable, non-secret cosmetic must come out of SOME chest.
  for (const c of E.ALL_COSMETICS) {
    // starter = free for everyone and deliberately in no chest; shop/core are
    // buyable; secret is an easter egg; feat is a play milestone the server
    // grants by name (see awardDuplicateMilestone) and must never be rollable.
    if (c.pool === "secret" || c.pool === "shop" || c.pool === "core" || c.pool === "starter" || c.pool === "feat") continue;
    assert.ok(E.chestsContaining(c.id).length > 0, c.id + " is unobtainable — no chest contains it");
  }
});

t("collectionStats breaks down by category and rarity and totals correctly", () => {
  const owned = E.ALL_COSMETICS.filter(c => c.rarity === "common").map(c => c.id);
  const s = E.collectionStats(owned);
  assert.strictEqual(s.byRarity.common.owned, s.byRarity.common.total, "all commons owned");
  assert.strictEqual(s.byRarity.legendary.owned, 0, "no legendaries owned");
  const catSum = Object.values(s.byCategory).reduce((n, c) => n + c.total, 0);
  assert.strictEqual(catSum, s.total, "category totals add up to the collection total");
});

t("collection milestones pay out once each, in order", () => {
  assert.strictEqual(E.milestonesReached(10, []).length, 0, "nothing at 10%");
  assert.strictEqual(E.milestonesReached(60, []).length, 2, "25% and 50% at 60% complete");
  assert.strictEqual(E.milestonesReached(60, ["collection25"]).length, 1, "already-claimed ones don't repeat");
  assert.strictEqual(E.milestonesReached(100, []).length, E.COLLECTION_MILESTONES.length, "all of them at 100%");
});

console.log("\n— anti-farming config sanity —");

t("match-length and turn requirements exist and are non-trivial", () => {
  assert.ok(E.ANTI_FARM.minMatchMs >= 30000, "a chest requires a match of real length");
  assert.ok(E.ANTI_FARM.minRoomTurns >= 4, "…and a match with real turns in it");
  assert.ok(E.ANTI_FARM.minPlayerTurns >= 1, "…that the player actually took part in");
});

t("bot-farming budgets are generous but finite, and Ultra is the scarcest", () => {
  assert.ok(E.ANTI_FARM.botChestsPerDay >= 5, "generous enough not to punish normal play");
  assert.ok(E.ANTI_FARM.ultraChestsPerDay < E.ANTI_FARM.botChestsPerDay, "Ultra is scarcer than Bronze");
});

t("a 2-player lobby pays a smaller podium than a 3+ player lobby", () => {
  assert.strictEqual(E.MATCH_CHESTS.podium[0], "golden", "1st in a real lobby is a Golden Chest");
  assert.notStrictEqual(E.MATCH_CHESTS.duo[0], "golden", "winning heads-up must not pay a Golden Chest");
  assert.strictEqual(E.MATCH_CHESTS.botWin, "bronze", "beating normal bots pays Bronze");
  assert.strictEqual(E.MATCH_CHESTS.chadWin, "ultra", "beating the Chad Bot pays Ultra");
});

console.log("\n— simulation harness —");

t("simulate() is deterministic for a given seed", () => {
  const a = E.simulate("golden", 200, { rng: rng(5) });
  const b = E.simulate("golden", 200, { rng: rng(5) });
  assert.deepStrictEqual(a, b, "same seed, same result");
});

t("1,000 openings of every chest produce sane, non-degenerate output", () => {
  for (const id of E.CHEST_IDS) {
    const s = E.simulate(id, 1000, { rng: rng(900 + id.length) });
    assert.ok(s.avgGold > 0, id + " pays gold");
    assert.ok(s.cosmeticSlots > 0, id + " rolls cosmetics");
    assert.ok(s.newItems > 0, id + " gives new items to a fresh account");
    assert.ok(s.duplicateRate < 100, id + " is not pure duplicates");
  }
});

console.log("\n— Featured tab: rotating daily deals —");

t("the same UTC day always rolls the same picks and prices", () => {
  const now = Date.UTC(2026, 0, 15, 9, 30); // mid-day, arbitrary
  const a = E.dailyFeaturedDeals(now);
  const b = E.dailyFeaturedDeals(now + 3600000); // three hours later, same UTC day
  assert.deepStrictEqual(a, b, "identical selection + discounts within the same day");
});

t("crossing midnight UTC rolls a new set", () => {
  const day1 = Date.UTC(2026, 0, 15, 23, 59);
  const day2 = Date.UTC(2026, 0, 16, 0, 1);
  const a = E.dailyFeaturedDeals(day1);
  const b = E.dailyFeaturedDeals(day2);
  assert.notStrictEqual(a.day, b.day, "day number advances");
  assert.strictEqual(b.resetAt, (b.day + 1) * 86400000, "resetAt is always the next UTC midnight");
  assert.notDeepStrictEqual(a.items, b.items, "a new day should not (in practice) roll an identical spread");
});

t("a deal is the ONE thing that can feature a chest/daily/ultra exclusive — secret and emote never appear, at any day", () => {
  let sawExclusive = false;
  for (let d = 0; d < 100; d++) {
    const deals = E.dailyFeaturedDeals(d * 86400000);
    for (const item of deals.items) {
      const c = E.COSMETIC_BY_ID.get(item.id);
      assert.ok(c, item.id + " is a real cosmetic");
      assert.notStrictEqual(c.pool, "secret", item.id + " (secret) must never be featured — nobody but its name-matched owner could ever unlock it");
      assert.notStrictEqual(c.type, "emote", item.id + " (emote) must never be featured — emotes aren't part of the gold economy");
      if (c.pool !== "core" && c.pool !== "shop") sawExclusive = true;
    }
  }
  assert.ok(sawExclusive, "a 100-day sample included at least one chest/daily/ultra-exclusive item on the shelf");
});

t("every deal is a genuine discount within the published range; exclusives price off the rarity ladder, not the catalog's null", () => {
  for (let d = 0; d < 60; d++) {
    const deals = E.dailyFeaturedDeals(d * 86400000);
    assert.ok(deals.items.length > 0, "at least one deal every day");
    const ids = new Set();
    for (const item of deals.items) {
      const c = E.COSMETIC_BY_ID.get(item.id);
      const expectedOriginal = typeof c.price === "number" ? c.price : E.PRICE_BY_RARITY[c.rarity];
      assert.strictEqual(item.originalPrice, expectedOriginal,
        item.id + " original price matches the catalog, or the rarity ladder when the catalog has none");
      assert.ok(item.price > 0 && item.price < item.originalPrice, item.id + " is strictly cheaper, never free");
      assert.ok(item.discountPct >= 15 && item.discountPct <= 40, item.id + " discount within the published band");
      assert.ok(!ids.has(item.id), item.id + " does not repeat within the same day's spread");
      ids.add(item.id);
    }
  }
});

t("featuredDealFor() agrees exactly with dailyFeaturedDeals() for the same instant", () => {
  const now = Date.now();
  const deals = E.dailyFeaturedDeals(now);
  for (const item of deals.items)
    assert.deepStrictEqual(E.featuredDealFor(item.id, now), item, item.id + " lookup matches the full list");
  assert.strictEqual(E.featuredDealFor("bg_dev", now), null, "a secret unlock is never featured");
});

console.log(`\n${passed} passed, ${failed} failed\n`);
if (failed) process.exitCode = 1;
