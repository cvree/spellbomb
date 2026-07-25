#!/usr/bin/env node
"use strict";
/* =====================================================================
   SPELLBOMB — economy simulator
   Run:  npm run sim
         node scripts/economy-sim.js
         node scripts/economy-sim.js --n 1000 --seed 7

   Answers, without anybody having to grind for a week:
     · average gold per chest, per chest type
     · duplicate rate at 100 and 1,000 openings
     · how many chests it takes to first see each rarity
     · how many chests a full collection actually costs
     · whether the pity system ever fails to fire
   Every number printed comes from lib/economy.js — change a number there
   and this output changes with it. Nothing here is hardcoded.
   ===================================================================== */
const E = require("../lib/economy");

const args = process.argv.slice(2);
const argOf = (flag, dflt) => {
  const i = args.indexOf(flag);
  return i >= 0 && args[i + 1] ? Number(args[i + 1]) : dflt;
};
const N = argOf("--n", 1000);
const SEED = argOf("--seed", 20260724);

const money = n => "🪙 " + Math.round(n).toLocaleString("en-US");
const pad = (s, n) => String(s).padEnd(n);
const padL = (s, n) => String(s).padStart(n);
const rule = (c = "─") => console.log(c.repeat(74));

console.log("\n💣  SPELLBOMB ECONOMY SIMULATION");
rule("═");

/* ---------------- 1. what the shop says vs what the code does ---------------- */
console.log("\n📊  PUBLISHED ODDS (exactly what the shop shows the player)\n");
console.log(pad("CHEST", 15) + E.RARITIES.map(r => padL(r.slice(0, 4).toUpperCase(), 9)).join("") + padL("PRICE", 11));
rule();
for (const id of E.CHEST_IDS) {
  const c = E.CHESTS[id];
  console.log(
    pad(c.emoji + " " + c.name, 15) +
    E.RARITIES.map(r => padL(((c.odds[r] || 0) * 100).toFixed(1) + "%", 9)).join("") +
    padL(c.price ? c.price.toLocaleString("en-US") : "earned", 11)
  );
}

/* ---------------- 2. simulate each chest at 100 and N openings ---------------- */
for (const runs of [100, N]) {
  console.log(`\n🎲  ${runs.toLocaleString("en-US")} OPENINGS PER CHEST (fresh account, seed ${SEED})\n`);
  console.log(pad("CHEST", 15) + padL("AVG GOLD", 11) + padL("TOTAL", 13) + padL("NEW", 8) + padL("DUPES", 8) + padL("DUPE %", 9));
  rule();
  for (const id of E.CHEST_IDS) {
    const s = E.simulate(id, runs, { rng: E.seededRng(SEED + id.length) });
    console.log(
      pad(E.CHESTS[id].emoji + " " + E.CHESTS[id].name, 15) +
      padL(money(s.avgGold), 11) + padL(money(s.totalGold), 13) +
      padL(s.newItems, 8) + padL(s.duplicates, 8) + padL(s.duplicateRate + "%", 9)
    );
  }
}

/* ---------------- 3. rarity distribution reality-check ---------------- */
console.log(`\n🎯  ROLLED RARITY vs PUBLISHED ODDS (${N.toLocaleString("en-US")} Golden Chests)\n`);
{
  const s = E.simulate("golden", N, { rng: E.seededRng(SEED) });
  console.log(pad("RARITY", 14) + padL("PUBLISHED", 12) + padL("ROLLED", 10) + "   note");
  rule();
  for (const r of E.RARITIES) {
    const published = (E.CHESTS.golden.odds[r] * 100).toFixed(1) + "%";
    console.log(pad(E.RARITY_META[r].label, 14) + padL(published, 12) + padL(s.rarityPct[r] + "%", 10) +
      "   " + (s.firstSeen[r] ? `first seen in chest #${s.firstSeen[r]}` : "not seen"));
  }
  console.log("\n  Rolled % drifts from published on purpose: duplicate protection walks an\n" +
    "  already-owned rarity to the nearest unowned one, which is the player's gain.");
}

/* ---------------- 4. how long does a full collection take? ---------------- */
console.log("\n🏁  CHESTS TO A COMPLETE COLLECTION (excluding secrets & purchase-only)\n");
for (const id of ["bronze", "silver", "golden", "daily", "ultra"]) {
  const rng = E.seededRng(SEED + 11);
  const owned = new Set();
  let pity = { sinceEpic: 0, sinceNew: 0 }, opened = 0, gold = 0;
  const target = E.chestPool(id).filter(c => c.pool !== "secret").length;
  while (owned.size < target && opened < 100000) {
    const res = E.openChest(id, { owned, pity }, rng);
    pity = res.pity; gold += res.gold; opened++;
    for (const r of res.rewards) if (r.kind === "cosmetic") owned.add(r.id);
  }
  const price = E.CHESTS[id].price;
  console.log(`  ${pad(E.CHESTS[id].emoji + " " + E.CHESTS[id].name, 15)} ${padL(opened, 5)} chests ` +
    `→ ${padL(owned.size + "/" + target, 7)} items, earned back ${money(gold)}` +
    (price ? `  (net cost ${money(opened * price - gold)})` : "  (earned only)"));
}

/* ---------------- 5. pity behavior ---------------- */
console.log("\n🛡️  BAD-LUCK PROTECTION\n");
{
  const rng = E.seededRng(SEED + 3);
  let pity = { sinceEpic: 0, sinceNew: 0 };
  let worstEpicGap = 0, gap = 0, worstNewGap = 0, newGap = 0, pityFires = 0;
  const owned = new Set();
  for (let i = 0; i < N; i++) {
    const ready = pity.sinceEpic >= E.PITY.epicAfter;
    const res = E.openChest("golden", { owned, pity }, rng);
    if (ready) pityFires++;
    const gotEpic = res.rewards.some(r => r.rarity && E.atLeast(r.rarity, "epic"));
    const gotNew = res.rewards.some(r => r.kind === "cosmetic");
    gap = gotEpic ? 0 : gap + 1; worstEpicGap = Math.max(worstEpicGap, gap);
    newGap = gotNew ? 0 : newGap + 1; worstNewGap = Math.max(worstNewGap, newGap);
    for (const r of res.rewards) if (r.kind === "cosmetic") owned.add(r.id);
    pity = res.pity;
  }
  console.log(`  Epic pity threshold      : ${E.PITY.epicAfter} chests`);
  console.log(`  Worst observed epic gap  : ${worstEpicGap} chests  ${worstEpicGap <= E.PITY.epicAfter ? "✅ within guarantee" : "❌ GUARANTEE BROKEN"}`);
  console.log(`  Times the guarantee fired: ${pityFires}`);
  console.log(`  New-item pity threshold  : ${E.PITY.newItemAfter} chests`);
  console.log(`  Worst observed new gap   : ${worstNewGap} chests (once the pool is exhausted every roll is a duplicate — expected)`);
}

/* ---------------- 6. earning rate: how long is the road? ---------------- */
console.log("\n⏱️  EARNING RATE (gold per activity, from lib/economy.GOLD)\n");
{
  const g = E.GOLD;
  const avgWords = 9, avgRounds = 5;
  const winMatch = avgWords * g.perCorrectWord + avgRounds * g.perRoundSurvived + g.winBonus + g.placement[0];
  const midMatch = avgWords * g.perCorrectWord + 3 * g.perRoundSurvived + g.placement[2];
  const goldenChestGold = (E.CHESTS.golden.gold[0] + E.CHESTS.golden.gold[1]) / 2;
  const bronzeChestGold = (E.CHESTS.bronze.gold[0] + E.CHESTS.bronze.gold[1]) / 2;
  const dailyGold = 6 * g.dailyPerCorrect + g.dailyStreakStep * 5;
  const dailyChestGold = (E.CHESTS.daily.gold[0] + E.CHESTS.daily.gold[1]) / 2;
  const perWin = winMatch + goldenChestGold, perLoss = midMatch + bronzeChestGold, perDaily = dailyGold + dailyChestGold;
  console.log(`  1st-place match (incl. Golden Chest gold) ≈ ${money(perWin)}`);
  console.log(`  3rd-place match (incl. Bronze Chest gold) ≈ ${money(perLoss)}`);
  console.log(`  Daily Challenge (incl. Daily Chest gold)  ≈ ${money(perDaily)}`);
  const weekly = 10 * perWin + 12 * perLoss + 7 * perDaily;
  console.log(`\n  A committed week (10 wins, 12 other matches, 7 dailies) ≈ ${money(weekly)}`);
  rule();
  const priciest = [...E.ALL_COSMETICS].filter(c => c.price).sort((a, b) => b.price - a.price).slice(0, 4);
  for (const c of priciest) {
    console.log(`  ${pad(c.name, 18)} ${padL(money(c.price), 12)}  ≈ ${(c.price / weekly).toFixed(1)} weeks of committed play (or found in a chest)`);
  }
  console.log(`\n  Note: every one of those except the Disco Bomb can also simply drop from a chest.`);
}

/* ---------------- 7. sanity assertions ---------------- */
console.log("\n✅  SANITY CHECKS\n");
{
  const fails = [];
  for (const id of E.CHEST_IDS) {
    const sum = E.RARITIES.reduce((s, r) => s + (E.CHESTS[id].odds[r] || 0), 0);
    if (Math.abs(sum - 1) > 1e-9) fails.push(`${id} odds sum to ${sum}, not 1`);
    if (!E.chestPool(id).length) fails.push(`${id} has an empty reward pool`);
  }
  for (const c of E.ALL_COSMETICS) {
    if (!E.RARITIES.includes(c.rarity)) fails.push(`${c.id} has an unknown rarity`);
    if ((c.pool === "core" || c.pool === "shop") && typeof c.price !== "number") fails.push(`${c.id} is buyable but has no price`);
    if (c.pool === "chest" && c.price !== null) fails.push(`${c.id} is chest-exclusive but has a price`);
  }
  const ids = E.ALL_COSMETICS.map(c => c.id);
  if (new Set(ids).size !== ids.length) fails.push("duplicate cosmetic ids in the catalog");
  if (fails.length) { fails.forEach(f => console.log("  ❌ " + f)); process.exitCode = 1; }
  else console.log("  All chest tables, pools, prices and ids are internally consistent.");
}
console.log("");
