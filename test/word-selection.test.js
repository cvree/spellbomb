"use strict";
/* =====================================================================
   SPELLBOMB — word SELECTION behaviour.

   test/difficulty.test.js proves the progression state is monotonic.
   test/word-bank.test.js proves the data is calibrated.
   This file proves the thing a player actually experiences: that the words
   they are handed get harder for the right reasons, and never get easier for
   any reason at all.

   Everything here is sampled, not asserted from the maths — the point is to
   measure what the picker really produces over thousands of draws rather than
   to trust that the weights say what we think they say.
   ===================================================================== */
const assert = require("assert");
const DIFF = require("../lib/difficulty.js");
const WD = require("../lib/word-difficulty.js");
const { WORDS, optsFor } = require("../words.js");

let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); pass++; console.log("  ✅ " + name); }
  catch (e) { fail++; console.log("  ❌ " + name + "\n     " + e.message); }
}

/* A deterministic RNG so a sampled assertion cannot flake in CI. */
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) | 0; let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
}

/* Drive a progression forward the way a real lobby does: N clean turns. */
function playCleanly(prog, turns, { fast = true } = {}) {
  for (let i = 0; i < turns; i++) {
    DIFF.turnMs(prog, ["example"], { commit: true });
    DIFF.onCorrect(prog, { msLeft: fast ? 900 : 200, totalMs: 1000 });
  }
  return prog;
}

/* Sample the shelves a given state actually rolls. */
function sampleShelves(prog, { holderStreak = 0, n = 4000, seed = 7 } = {}) {
  const r = rng(seed);
  const counts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  for (let i = 0; i < n; i++) counts[DIFF.pickObscurity(prog, { holderStreak, rng: r })]++;
  return counts;
}
const share = (counts, shelf) => counts[shelf] / Object.values(counts).reduce((a, b) => a + b, 0);

console.log("\n— selection: the tiers ask what their names promise —");

t("each tier's sampled words match its grade calibration", () => {
  /* Easy should be mostly Grade 5, Normal mostly Grade 6, Hard mostly Grade 7,
     and Evil should have Grade 8 as its BASELINE rather than its ceiling. */
  const want = [
    { tier: 0, label: "Easy",   minMeanShelf: 1.0, maxMeanShelf: 2.1 },
    { tier: 1, label: "Medium", minMeanShelf: 2.0, maxMeanShelf: 3.0 },
    { tier: 2, label: "Hard",   minMeanShelf: 2.6, maxMeanShelf: 3.7 },
    { tier: 3, label: "Evil",   minMeanShelf: 3.2, maxMeanShelf: 4.6 }
  ];
  for (const w of want) {
    const prog = DIFF.createProgression({ startTier: w.tier });
    const c = sampleShelves(prog, { seed: 11 + w.tier });
    const mean = [1, 2, 3, 4, 5].reduce((a, s) => a + s * share(c, s), 0);
    assert.ok(mean >= w.minMeanShelf && mean <= w.maxMeanShelf,
      `${w.label} draws mean shelf ${mean.toFixed(2)}, wanted ${w.minMeanShelf}–${w.maxMeanShelf}`);
  }
});

t("Hard never serves the trivial shelf, and Evil never serves shelf 1 or 2", () => {
  const hard = DIFF.createProgression({ startTier: 2 });
  assert.strictEqual(sampleShelves(hard, { seed: 3 })[1], 0, "Hard handed out a shelf-1 word");
  const evil = playCleanly(DIFF.createProgression({ startTier: 3 }), 30);
  const c = sampleShelves(evil, { seed: 4 });
  assert.strictEqual(c[1], 0, "Evil handed out a shelf-1 word");
  assert.ok(share(c, 2) < 0.02, `Evil still draws ${(share(c, 2) * 100).toFixed(1)}% shelf 2`);
});

console.log("\n— selection: a player on a roll —");

t("a hot streak reaches deeper shelves than a cold one", () => {
  /* Measured as MEAN shelf depth rather than "share of shelves 3+": once the
     depth floor has removed the shallow shelves, that share is 100% for
     everybody and the metric stops being able to see the streak at all. */
  const prog = playCleanly(DIFF.createProgression({ startTier: 1 }), 12);
  const depth = hs => {
    const c = sampleShelves(prog, { holderStreak: hs, seed: 21 });
    return [1, 2, 3, 4, 5].reduce((a, s) => a + s * share(c, s), 0);
  };
  const cold = depth(0), warm = depth(5), hot = depth(12);
  assert.ok(warm > cold, `a 5-streak (${warm.toFixed(2)}) did not out-reach a cold player (${cold.toFixed(2)})`);
  assert.ok(hot > warm, `a 12-streak (${hot.toFixed(2)}) did not out-reach a 5-streak (${warm.toFixed(2)})`);
});

t("within a shelf, a streak narrows the pool onto the trickier words", () => {
  /* The brief's "oh, you're good? Fine. Spell THIS." Choosing a deeper shelf
     is not enough — the top of the CURRENT shelf has to come into play too. */
  const prog = DIFF.createProgression({ startTier: 1 });
  const fracs = [0, 3, 5, 8, 12].map(hs => DIFF.trickinessFrac(prog, { holderStreak: hs }));
  for (let i = 1; i < fracs.length; i++)
    assert.ok(fracs[i] < fracs[i - 1], `streak band ${i} did not narrow the pool (${fracs.join(" → ")})`);
  assert.strictEqual(fracs[0], 1, "an ordinary player should see the whole shelf");
  assert.ok(fracs[4] <= 0.3, `a 12-streak should be hunting: got ${fracs[4]}`);
});

t("the narrowed pool really is the harder half of the shelf", () => {
  const pool = WORDS.normal[2];
  const opts = optsFor("normal");
  const all = pool.reduce((a, w) => a + WD.scoreWord(w, opts), 0) / pool.length;
  const top = WD.hardestSlice(pool, 0.25, opts);
  const topMean = top.reduce((a, w) => a + WD.scoreWord(w, opts), 0) / top.length;
  assert.ok(topMean > all + 4,
    `the "tricky" slice averages ${topMean.toFixed(1)} against the shelf's ${all.toFixed(1)}`);
});

console.log("\n— selection: long lobbies —");

t("a long lobby draws harder words than a fresh one at the same tier", () => {
  const fresh = DIFF.createProgression({ startTier: 3 });
  const long = playCleanly(DIFF.createProgression({ startTier: 3 }), 160);
  const meanShelf = c => [1, 2, 3, 4, 5].reduce((a, s) => a + s * share(c, s), 0);
  const f = meanShelf(sampleShelves(fresh, { seed: 31 }));
  const l = meanShelf(sampleShelves(long, { seed: 31 }));
  assert.ok(l > f + 0.4, `a 160-turn lobby draws mean shelf ${l.toFixed(2)} vs a fresh ${f.toFixed(2)}`);
});

t("escalation is driven by lobby age, not by any one player's run", () => {
  const young = DIFF.createProgression({ startTier: 3 });
  const old = playCleanly(DIFF.createProgression({ startTier: 3 }), 150);
  assert.ok(DIFF.lobbyStage(old) > DIFF.lobbyStage(young), "lobbyStage did not advance");
  // Even a cold player in an old lobby gets the escalated pool.
  const c = sampleShelves(old, { holderStreak: 0, seed: 41 });
  assert.ok(share(c, 4) + share(c, 5) > 0.5,
    `a marathon Evil lobby only draws ${((share(c, 4) + share(c, 5)) * 100).toFixed(0)}% from shelves 4-5`);
});

t("deep Evil makes shelves 1-2 vanish, thins shelf 3, and lets shelf 5 in", () => {
  /* The brief's endgame spec, measured rather than assumed. */
  const end = playCleanly(DIFF.createProgression({ startTier: 3 }), 200);
  const c = sampleShelves(end, { holderStreak: 6, seed: 51 });
  assert.strictEqual(c[1] + c[2], 0, "shelves 1-2 have not vanished at deep Evil");
  assert.ok(share(c, 3) < 0.30, `shelf 3 is still ${(share(c, 3) * 100).toFixed(0)}% of picks`);
  assert.ok(share(c, 4) > 0.45, `shelf 4 should dominate, got ${(share(c, 4) * 100).toFixed(0)}%`);
  assert.ok(share(c, 5) > 0.10, `championship words should appear regularly, got ${(share(c, 5) * 100).toFixed(0)}%`);
});

t("shelf 5 is unreachable in a fresh room and at every tier below Evil", () => {
  /* Aged with misses rather than clean answers on purpose: onCorrect would
     climb the tier ladder, and a lobby that has genuinely reached Evil is
     SUPPOSED to see shelf 5. What must never happen is championship words
     arriving while the room is still called Easy, Medium or Hard. */
  for (const tier of [0, 1, 2]) {
    const prog = DIFF.createProgression({ startTier: tier });
    for (let i = 0; i < 200; i++) DIFF.onMistake(prog, {});
    assert.strictEqual(prog.tier, tier, "the fixture drifted off its tier");
    assert.ok(DIFF.lobbyStage(prog) >= 3, "the fixture is not actually an old lobby");
    assert.strictEqual(sampleShelves(prog, { holderStreak: 12, seed: 61 })[5], 0,
      `tier ${tier} served a championship word`);
  }
  const freshEvil = DIFF.createProgression({ startTier: 3 });
  assert.strictEqual(sampleShelves(freshEvil, { seed: 62 })[5], 0, "a brand-new Evil room served shelf 5");
});

console.log("\n— selection: nothing ever gets easier —");

t("a lost streak never lowers the shelf floor the match has earned", () => {
  const prog = playCleanly(DIFF.createProgression({ startTier: 2 }), 60);
  const floorBefore = prog.depthFloor, tierBefore = prog.tier, stageBefore = DIFF.lobbyStage(prog);
  for (let i = 0; i < 20; i++) DIFF.onMistake(prog, {});
  assert.ok(prog.depthFloor >= floorBefore, "the depth floor retreated after misses");
  assert.ok(prog.tier >= tierBefore, "the tier retreated after misses");
  assert.ok(DIFF.lobbyStage(prog) >= stageBefore, "lobby escalation retreated after misses");
});

t("explosions never widen the word pool back out", () => {
  const prog = playCleanly(DIFF.createProgression({ startTier: 3 }), 120);
  const before = sampleShelves(prog, { holderStreak: 10, seed: 71 });
  for (let i = 0; i < 10; i++) DIFF.onMistake(prog, { exploded: true });
  const after = sampleShelves(prog, { holderStreak: 0, seed: 71 });
  const shallow = c => share(c, 1) + share(c, 2) + share(c, 3);
  assert.ok(shallow(after) <= shallow(before) + 0.25,
    "after ten explosions the pool got meaningfully shallower");
  assert.strictEqual(after[1] + after[2], 0, "explosions reopened the shallow shelves");
});

t("losing a streak returns the pool to normal width and no wider", () => {
  /* trickinessFrac is the ONE selection knob a miss touches. It may relax back
     to "the whole shelf" — that is the same shelf the tier and floor already
     guarantee — but it must never exceed 1, which would mean reaching for
     words below the shelf the match has earned. */
  const prog = playCleanly(DIFF.createProgression({ startTier: 2 }), 40);
  for (const hs of [0, 1, 2, 3, 5, 8, 12, 50])
    assert.ok(DIFF.trickinessFrac(prog, { holderStreak: hs }) <= 1, "the pool widened past the whole shelf");
});

t("a category change cannot reset any earned difficulty", () => {
  /* The picker reads the category per draw; the progression object is created
     once per match and never rebuilt. Switching packs must therefore carry the
     whole ladder across untouched. */
  const prog = playCleanly(DIFF.createProgression({ startTier: 1 }), 80);
  const snap = DIFF.snapshot(prog);
  // Simulate every draw a category switch could make — no state may move.
  for (const cat of Object.keys(WORDS)) {
    DIFF.obscurityWeights(prog, { holderStreak: 4 });
    DIFF.pickObscurity(prog, { holderStreak: 4, rng: rng(cat.length) });
  }
  assert.deepStrictEqual(DIFF.snapshot(prog), snap, "sampling words mutated the progression");
});

console.log("\n— selection: boss words —");

t("boss candidates are the genuinely frightening words, not the long ones", () => {
  /* The boss picker ranks by difficulty plus trap density. What it must never
     do is pick a long regular word just because it fills the screen. */
  const rank = w => WD.scoreWord(w) + WD.trapDensity(w) * 2;
  for (const scary of ["chiaroscuro", "prestidigitation", "onomatopoeia", "acquiescence"])
    for (const merelyLong of ["characterization", "understanding", "transportation"])
      assert.ok(rank(scary) > rank(merelyLong),
        `${merelyLong} would out-rank ${scary} for a Boss Word`);
});

t("every category can field a boss without falling back to filler", () => {
  for (const cat of Object.keys(WORDS)) {
    const deep = (WORDS[cat][5] || []).concat(WORDS[cat][4] || []);
    assert.ok(deep.length >= 10, `${cat} can only field ${deep.length} boss-worthy words`);
    const worst = deep.reduce((a, w) => Math.min(a, WD.scoreWord(w, optsFor(cat, w))), Infinity);
    assert.ok(worst >= 55, `${cat}'s weakest boss candidate scores ${worst}`);
  }
});

console.log("\n— selection: the clock stays fair —");

t("a long hard word still earns its typing time", () => {
  const prog = DIFF.createProgression({ startTier: 3 });
  const short = DIFF.turnMs(prog, ["yacht"], { commit: false });
  const long = DIFF.turnMs(prog, ["sphygmomanometer"], { commit: false });
  assert.ok(long > short, "a 16-letter word got no more time than a 5-letter one");
  assert.ok(long - short >= 4000, `only ${long - short}ms extra for eleven more letters`);
});

t("fairness time cannot smuggle difficulty back in", () => {
  /* The length allowance sits outside the ratchet on purpose. What it must not
     do is let the CORE fuse grow — the difficulty-owned part of the clock is
     one-way, whatever word happens to come up next. */
  const prog = playCleanly(DIFF.createProgression({ startTier: 2 }), 40);
  const core = prog.coreFuseMs;
  DIFF.turnMs(prog, ["electroencephalogram"], { commit: true });
  assert.ok(prog.coreFuseMs <= core, "a long word lengthened the ratcheted core fuse");
});

t("boss words get their hype clock without touching the ratchet", () => {
  const prog = playCleanly(DIFF.createProgression({ startTier: 3 }), 20);
  const core = prog.coreFuseMs;
  const normal = DIFF.turnMs(prog, ["chiaroscuro"], { commit: false });
  const boss = DIFF.turnMs(prog, ["chiaroscuro"], { boss: true, commit: false });
  assert.ok(boss > normal, "the boss bonus did not apply");
  assert.strictEqual(prog.coreFuseMs, core, "a preview mutated the ratchet");
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
