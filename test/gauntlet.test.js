"use strict";
/* =====================================================================
   THE GAUNTLET — the rules, the economy, and the one decision.
   Run: node test/gauntlet.test.js

   The mode's whole design rests on a single claim: that BANK-or-PUSH is a
   real decision rather than decoration. The first cut of it failed that
   claim — banking every floor was strictly optimal at every skill level,
   which made the prompt a formality. The simulation section at the bottom
   of this file is what caught it, and it is why that section exists as a
   permanent test rather than a one-off script: a future tweak to the heat
   curve, the push carry or the floor bands could quietly make banking
   optimal again, and nothing else in the suite would notice.
   ===================================================================== */
const assert = require("assert");
const G = require("../lib/gauntlet.js");

let passed = 0, failed = 0;
function t(name, fn) {
  try { fn(); console.log("  ✅ " + name); passed++; }
  catch (e) { console.log("  ❌ " + name + "\n     " + e.message); failed++; }
}

/* A deterministic run driver, shared by every simulation below. `skill` is
   the per-word hit rate at floor 1, decaying as the floors get harder. */
function simulate(skill, decide, seed) {
  let a = seed || 1;
  const rng = () => ((a = (a * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const run = G.newRun();
  let guard = 0;
  while (!run.over && guard++ < 500) {
    const f = G.floorOf(run.depth);
    const band = G.bandFor(f);
    const p = Math.max(0.25, skill - (f - 1) * 0.06);
    G.applyAnswer(run, { ok: rng() < p, word: "w" + run.depth, difficulty: (band.min + band.max) / 2, ms: 900 });
    if (run.awaitingChoice) decide(run) ? G.push(run) : G.bank(run);
  }
  return G.summarize(run);
}
const avgGold = (skill, decide, n = 500) => {
  let g = 0;
  for (let i = 0; i < n; i++) g += G.goldFor(simulate(skill, decide, i * 7 + 1).banked);
  return g / n;
};

console.log("\n— the shape of a run —");

t("three lives, five words to a floor, and a run always terminates", () => {
  assert.strictEqual(G.LIVES, 3);
  assert.strictEqual(G.FLOOR_SIZE, 5);
  assert.ok(G.MAX_DEPTH > 0 && Number.isFinite(G.MAX_DEPTH), "there is a hard ceiling");
  const sum = simulate(1, () => true, 5);   // a perfect player who never banks
  assert.ok(sum.depth <= G.MAX_DEPTH, "even a flawless run stops at MAX_DEPTH");
});

t("a floor boundary is exactly every fifth word", () => {
  for (let d = 1; d <= 20; d++) assert.strictEqual(G.isFloorEnd(d), d % 5 === 0, "depth " + d);
  assert.strictEqual(G.isFloorEnd(0), false, "depth 0 is not a cleared floor");
  assert.strictEqual(G.floorOf(0), 1);
  assert.strictEqual(G.floorOf(4), 1);
  assert.strictEqual(G.floorOf(5), 2, "the fifth word puts you on floor 2");
});

t("a wrong answer costs a life and resets the heat; a right one does neither", () => {
  const run = G.newRun();
  G.applyAnswer(run, { ok: true, difficulty: 10 });
  G.applyAnswer(run, { ok: true, difficulty: 10 });
  assert.strictEqual(run.chain, 2);
  assert.strictEqual(run.lives, 3);
  G.applyAnswer(run, { ok: false, difficulty: 10 });
  assert.strictEqual(run.chain, 0, "heat resets on a miss");
  assert.strictEqual(run.lives, 2, "a miss costs exactly one life");
});

console.log("\n— the clock —");

t("the clock tightens every floor, and never below the floor value", () => {
  let prev = Infinity;
  for (let f = 1; f <= 12; f++) {
    const ms = G.msForWord(f, "cat");
    assert.ok(ms <= prev, "floor " + f + " is not slower than floor " + (f - 1));
    assert.ok(ms >= G.MIN_MS, "floor " + f + " never dips under MIN_MS");
    prev = ms;
  }
});

t("a long word buys back time — the clock measures spelling, not typing speed", () => {
  const short = G.msForWord(6, "cat");
  const long = G.msForWord(6, "antidisestablishmentarianism");
  assert.ok(long > short, "a 28-letter word gets more time than a 3-letter one");
  // …but the grace is proportional, not a blank cheque.
  assert.strictEqual(long - short, (28 - G.LEN_FREE) * G.LEN_GRACE_MS);
});

console.log("\n— heat —");

t("heat climbs with a run and is capped", () => {
  assert.strictEqual(G.heatMult(0), 1);
  assert.strictEqual(G.heatMult(1), 1, "one right answer is not a streak");
  let prev = 0;
  for (let n = 1; n <= 40; n++) {
    const h = G.heatMult(n);
    assert.ok(h >= prev, "heat never goes backwards at " + n);
    assert.ok(h <= G.HEAT_MAX, "heat never exceeds the cap at " + n);
    prev = h;
  }
  assert.strictEqual(G.heatMult(999), G.HEAT_MAX, "it pins at the cap rather than growing forever");
});

console.log("\n— what a word is worth —");

t("a harder word, a deeper floor and a braver push each pay more", () => {
  const base = G.wordValue(10, 1, 0);
  assert.ok(G.wordValue(70, 1, 0) > base, "difficulty pays");
  assert.ok(G.wordValue(10, 6, 0) > base, "depth pays");
  assert.ok(G.wordValue(10, 1, 3) > base, "pushing pays");
});

t("the push bonus is capped, so a long unbanked run cannot run away", () => {
  assert.ok(G.pushMult(999) <= 1 + G.PUSH_BONUS_MAX + 1e-9);
});

console.log("\n— THE DECISION: bank or push —");

t("pushing grows the pot immediately — the growth is the reward for pressing", () => {
  const run = G.newRun();
  run.pot = 1000;
  const res = G.push(run);
  assert.strictEqual(run.pot, Math.round(1000 * G.PUSH_CARRY));
  assert.ok(res.carried > 0, "the result reports what the press was worth");
  assert.ok(G.PUSH_CARRY > 1, "a push that did not grow the pot would be strictly worse than banking");
});

t("banking makes the pot safe and resets the push bonus", () => {
  const run = G.newRun();
  run.pot = 500; run.floorsPushed = 3;
  G.bank(run);
  assert.strictEqual(run.pot, 0);
  assert.strictEqual(run.banked, 500);
  assert.strictEqual(run.floorsPushed, 0, "the brave tax resets with the risk");
});

t("a wipe takes the pot and NEVER the bank", () => {
  const run = G.newRun();
  run.banked = 900; run.pot = 4000; run.lives = 1;
  G.applyAnswer(run, { ok: false, difficulty: 10 });
  assert.strictEqual(run.lives, 0);
  assert.ok(run.over, "no lives is the end of the run");
  assert.strictEqual(run.pot, 0, "the pot is gone");
  assert.strictEqual(run.banked, 900, "the bank is untouched");
  assert.strictEqual(run.wipedPot, 4000, "and the run REMEMBERS what it cost, so the screen can say so");
});

t("retiring is always available and is never punished", () => {
  const run = G.newRun();
  run.pot = 2500; run.banked = 100;
  G.retire(run);
  assert.strictEqual(run.banked, 2600, "everything held becomes safe");
  assert.ok(run.over && run.retired);
  assert.strictEqual(run.wipedPot, 0, "walking away costs nothing");
});

t("the prompt states the real pot and the real consequence — never a vague one", () => {
  const p = G.bankPrompt(1200, 3);
  assert.ok(p.bank.label.includes("1,200"), "the bank option names the actual number");
  assert.strictEqual(p.push.grows, Math.round(1200 * G.PUSH_CARRY));
  assert.ok(/1,800/.test(p.push.sub), "the push option says what the pot BECOMES: " + p.push.sub);
  assert.ok(/gone/i.test(p.push.sub), "…and what it costs to be wrong");
});

t("nothing can be decided after a run is over", () => {
  const run = G.newRun();
  run.over = true;
  assert.ok(G.bank(run).ignored && G.push(run).ignored && G.retire(run).ignored);
  assert.ok(G.applyAnswer(run, { ok: true }).ignored, "and no further answer scores");
});

console.log("\n— the decision is REAL (the test that caught the original design bug) —");

/* These four strategies are the whole argument. If banking every floor ever
   becomes the best of them again, the prompt has gone back to being
   decoration and this section fails. */
const ALWAYS_BANK = () => false;
const ALWAYS_PUSH = () => true;
const BRAVE = r => r.lives >= 3;      // push only while a mistake is affordable

t("never banking pays literally nothing — recklessness is ruinous", () => {
  assert.strictEqual(avgGold(0.88, ALWAYS_PUSH), 0,
    "a player who never banks must never be paid; the pot is always lost in the end");
});

t("smart risk BEATS always banking — the press-your-luck decision has real value", () => {
  const safe = avgGold(0.88, ALWAYS_BANK);
  const brave = avgGold(0.88, BRAVE);
  assert.ok(brave > safe,
    `pushing while you can afford a mistake must beat banking every floor (brave ${brave.toFixed(0)} vs safe ${safe.toFixed(0)})`);
});

t("…and bravery pays MORE the better you spell", () => {
  const edge = s => (avgGold(s, BRAVE) - avgGold(s, ALWAYS_BANK)) / Math.max(1, avgGold(s, ALWAYS_BANK));
  const weak = edge(0.75), strong = edge(0.95);
  assert.ok(strong > weak,
    `a strong speller should gain more from pushing than a weak one (weak +${(weak*100).toFixed(0)}%, strong +${(strong*100).toFixed(0)}%)`);
});

t("skill dominates the payout — this is a game, not a slot machine", () => {
  const low = avgGold(0.75, BRAVE), high = avgGold(0.95, BRAVE);
  assert.ok(high > low * 2, `spelling well must matter enormously (${low.toFixed(0)} → ${high.toFixed(0)})`);
});

console.log("\n— the economy —");

t("only BANKED points pay, and gold is a floor division of them", () => {
  const sample = 3000;
  assert.strictEqual(G.goldFor(0), 0);
  assert.strictEqual(G.goldFor(sample), Math.floor(sample / G.GOLD_DIVISOR));
  assert.ok(G.goldFor(-500) === 0, "a negative can never mint gold");
});

t("the daily cap is real, visible, and never pays past itself", () => {
  const cap = G.GOLD_DAILY_CAP;
  assert.ok(cap > 0, "there is a published cap");
  assert.strictEqual(G.payableGold(1e9, 0), cap, "one enormous run cannot exceed the day's budget");
  assert.strictEqual(G.payableGold(1e9, cap), 0, "a spent budget pays nothing more");
  assert.strictEqual(G.payableGold(1e9, cap - 10), 10, "…and pays exactly the remainder, not a penny more");
  assert.ok(G.payableGold(60, 0) <= G.goldFor(60), "the cap never INCREASES a payout");
});

t("a strong run is worth roughly a multiplayer podium — a reason to play alone, not instead", () => {
  const strong = avgGold(0.92, BRAVE);
  assert.ok(strong > 150 && strong < 1500,
    "a good solo run should land in the same neighbourhood as a podium, not replace the economy (got " + strong.toFixed(0) + ")");
});

console.log("\n— rank titles —");

t("every rank is reachable and they only ever climb", () => {
  let prevDepth = -1;
  for (const r of G.RANKS) {
    assert.ok(r.depth > prevDepth, "rank thresholds ascend");
    assert.ok(r.title && r.ico, "every rank has a name and a face");
    prevDepth = r.depth;
    assert.strictEqual(G.rankFor(r.depth).title, r.title, "depth " + r.depth + " lands on " + r.title);
  }
  assert.strictEqual(G.rankFor(0).title, G.RANKS[0].title, "depth 0 still has a name");
  assert.strictEqual(G.rankFor(99999).title, G.RANKS[G.RANKS.length - 1].title);
});

console.log("\n— the send-off —");

t("the ending line knows HOW the run ended, not just that it did", () => {
  const base = { depth: 8, wipedPot: 0, retired: false };
  assert.strictEqual(G.endingKey({ ...base }, { isBest: true }), "best");
  assert.strictEqual(G.endingKey({ ...base, retired: true }), "retired");
  assert.strictEqual(G.endingKey({ ...base, depth: 40 }), "deep");
  assert.strictEqual(G.endingKey({ ...base, wipedPot: 5000 }), "wipedRich",
    "losing a big pot is a different feeling from losing a small one, and gets a different line");
  assert.strictEqual(G.endingKey({ ...base, wipedPot: 20 }), "wipedPoor");
  for (const pool of Object.values(G.ENDINGS)) {
    assert.ok(pool.length && pool.every(l => typeof l === "string" && l.length > 4), "every pool has real lines");
  }
});

console.log("\n— the word ladder —");

t("each floor asks for harder words than the last", () => {
  let prevMin = -1;
  for (let f = 1; f <= G.FLOOR_BANDS.length; f++) {
    const b = G.bandFor(f);
    assert.ok(b.min >= prevMin, "floor " + f + " does not get easier");
    assert.ok(b.max > b.min, "every band is a real range");
    prevMin = b.min;
  }
  assert.strictEqual(G.bandFor(99).max, G.FLOOR_BANDS[G.FLOOR_BANDS.length - 1].max,
    "past the last band the game is simply hard — it does not pretend there is a tier 30");
});

t("the picker prefers unseen words but NEVER returns nothing mid-run", () => {
  const pool = [{ word: "a", score: 5 }, { word: "b", score: 50 }, { word: "c", score: 95 }];
  const pick = G.pickForFloor(pool, 1, {});
  assert.ok(pick && pick.word, "a pick is made");
  // Everything already used: it must still answer, because "no word" is not
  // an acceptable thing to say to somebody mid-run.
  const all = new Set(["a", "b", "c"]);
  assert.ok(G.pickForFloor(pool, 6, { used: all }), "an exhausted pool still yields a word");
  assert.strictEqual(G.pickForFloor([], 1, {}), null, "an EMPTY pool is the one honest null");
});

t("a floor whose band nothing matches still gets the closest thing available", () => {
  // Only very easy words exist, but floor 6 wants very hard ones.
  const pool = [{ word: "a", score: 2 }, { word: "b", score: 4 }];
  const pick = G.pickForFloor(pool, 6, {});
  assert.ok(pick && pick.word, "it widens rather than failing");
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
