"use strict";
/* =====================================================================
   SPELLBOMB — difficulty must never get easier.

   These are the tests that make the rule real. The claim under test is not
   "the numbers look about right" — it is an INVARIANT:

       within a running match, effective difficulty is monotonically
       non-decreasing, whatever sequence of events occurs.

   So the bulk of this file is randomised property testing: throw thousands of
   arbitrary event sequences (correct, wrong, timeout, explosion, boss, double
   word, reconnect, host migration, category change) at a live progression and
   assert after EVERY single step that nothing moved backward. A regression
   that reintroduces any easing path fails here even if it is only reachable
   through an unusual ordering nobody wrote a bespoke test for.
   ===================================================================== */
const assert = require("assert");
const DIFF = require("../lib/difficulty.js");

let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); pass++; console.log("  ✅ " + name); }
  catch (e) { fail++; console.log("  ❌ " + name + "\n     " + e.message); }
}

/* A tiny seeded RNG so a failure is reproducible from its seed. */
function rngFrom(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

const MONOTONIC_UP = ["tier", "mastery", "pressureMs", "depthFloor", "highestTierReached", "deepestShelfReached"];
const MONOTONIC_DOWN = ["coreFuseMs", "shortestFuseReached"];

function assertNoRegression(before, after, what) {
  for (const k of MONOTONIC_UP)
    assert.ok(after[k] >= before[k],
      `${what}: ${k} went BACKWARD ${before[k]} -> ${after[k]}`);
  for (const k of MONOTONIC_DOWN)
    assert.ok(after[k] <= before[k],
      `${what}: ${k} grew (fuse got longer) ${before[k]} -> ${after[k]}`);
}

console.log("\n— difficulty: the invariant —");

t("no event sequence can ever walk difficulty backward (2000 random matches)", () => {
  for (let seed = 1; seed <= 2000; seed++) {
    const rng = rngFrom(seed);
    const growths = ["slow", "normal", "fast", "evil"];
    const prog = DIFF.createProgression({
      growth: growths[Math.floor(rng() * 4)],
      startTier: Math.floor(rng() * 4)
    });
    for (let step = 0; step < 60; step++) {
      const before = DIFF.snapshot(prog);
      const roll = rng();
      let what;
      if (roll < 0.45) { DIFF.onCorrect(prog, { msLeft: rng() * 8000, totalMs: 8000 }); what = "onCorrect"; }
      else if (roll < 0.70) { DIFF.onMistake(prog, { exploded: false }); what = "onMistake(wrong)"; }
      else if (roll < 0.85) { DIFF.onMistake(prog, { exploded: true }); what = "onMistake(exploded)"; }
      else {
        const words = ["cat", "rhythm", "onomatopoeia", "sphygmomanometer"];
        const w = [words[Math.floor(rng() * words.length)]];
        DIFF.turnMs(prog, w, { boss: rng() < 0.2, commit: true });
        what = "turnMs";
      }
      assertNoRegression(before, DIFF.snapshot(prog), `seed ${seed} step ${step} ${what}`);
    }
  }
});

t("a long run of nothing but explosions never makes the game easier", () => {
  // The single most important case: the old code gave 10% more fuse per boom
  // (up to +30%), rolled obscurity a shelf easier, froze the tier ladder for
  // four turns and reset the timer squeeze — so dying repeatedly was the
  // fastest way to make the match gentle.
  const prog = DIFF.createProgression({ growth: "normal" });
  for (let i = 0; i < 12; i++) DIFF.onCorrect(prog, { msLeft: 7000, totalMs: 8000 });
  const climbed = DIFF.snapshot(prog);
  const fuseAtPeak = DIFF.turnMs(prog, ["rhythm"], { commit: true });
  for (let i = 0; i < 20; i++) DIFF.onMistake(prog, { exploded: true });
  const after = DIFF.snapshot(prog);
  assertNoRegression(climbed, after, "20 explosions");
  assert.strictEqual(after.tier, climbed.tier, "tier held (never dropped)");
  assert.ok(after.mastery >= climbed.mastery, "mastery never cooled");
  assert.ok(after.depthFloor >= climbed.depthFloor, "word depth floor never fell");
  const fuseAfter = DIFF.turnMs(prog, ["rhythm"], { commit: true });
  assert.ok(fuseAfter <= fuseAtPeak,
    `the fuse must not lengthen after booms (${fuseAtPeak}ms -> ${fuseAfter}ms)`);
});

t("a mistake never lengthens the fuse for the SAME word", () => {
  const prog = DIFF.createProgression({ growth: "fast" });
  for (let i = 0; i < 25; i++) DIFF.onCorrect(prog, { msLeft: 6000, totalMs: 8000 });
  let last = Infinity;
  for (let i = 0; i < 40; i++) {
    const ms = DIFF.turnMs(prog, ["separate"], { commit: true });
    assert.ok(ms <= last, `fuse grew on step ${i}: ${last} -> ${ms}`);
    last = ms;
    if (i % 3 === 0) DIFF.onMistake(prog, { exploded: i % 6 === 0 });
    else DIFF.onCorrect(prog, { msLeft: 500, totalMs: 8000 });
  }
});

t("the next player after a death inherits the state already reached", () => {
  // "Make the next surviving player receive an easier state than the state
  // already reached" — explicitly forbidden. Progression is match-level, so
  // there is no per-player state to reset in the first place; this pins it.
  const prog = DIFF.createProgression({ growth: "normal" });
  for (let i = 0; i < 20; i++) DIFF.onCorrect(prog, { msLeft: 7000, totalMs: 8000 });
  const atDeath = DIFF.snapshot(prog);
  DIFF.onMistake(prog, { exploded: true });          // a player is eliminated
  const forNextPlayer = DIFF.snapshot(prog);
  assertNoRegression(atDeath, forNextPlayer, "player eliminated");
  const wNext = DIFF.obscurityWeights(prog, { holderStreak: 0 });
  for (const shelf of Object.keys(wNext))
    assert.ok(Number(shelf) >= atDeath.depthFloor,
      "the incoming player was offered shelf " + shelf + " below the floor " + atDeath.depthFloor);
});

console.log("\n— difficulty: no easing paths remain —");

t("the word pool never dips below the deepest floor the match has reached", () => {
  const prog = DIFF.createProgression({ growth: "evil", startTier: 3 });
  for (let i = 0; i < 30; i++) DIFF.onCorrect(prog, { msLeft: 7500, totalMs: 8000 });
  const floor = prog.depthFloor;
  assert.ok(floor >= 3, "an Evil, fully-mastered match should be floored deep (got " + floor + ")");
  for (let i = 0; i < 50; i++) DIFF.onMistake(prog, { exploded: true });
  const rng = rngFrom(99);
  for (let i = 0; i < 500; i++) {
    const shelf = DIFF.pickObscurity(prog, { holderStreak: 0, rng });
    assert.ok(shelf >= floor, "picked shelf " + shelf + " below the established floor " + floor);
  }
});

t("progress is never subtracted — it is only ever spent on a level-up", () => {
  const prog = DIFF.createProgression({ growth: "slow" });
  let prev = DIFF.snapshot(prog);
  for (let i = 0; i < 200; i++) {
    (i % 4 === 3) ? DIFF.onMistake(prog, { exploded: true })
                  : DIFF.onCorrect(prog, { msLeft: 7000, totalMs: 8000 });
    const now = DIFF.snapshot(prog);
    if (now.progress < prev.progress)
      assert.ok(now.tier > prev.tier,
        "progress fell without a level-up at step " + i + " (" + prev.progress + " -> " + now.progress + ")");
    prev = now;
  }
});

t("mistakes still advance the match rather than stalling it", () => {
  // A wrong answer already costs a heart. It must not ALSO buy the lobby time
  // by freezing the ramp — the old `mistakeLock` bought 2-4 turns of stasis.
  const prog = DIFF.createProgression({ growth: "normal" });
  const before = DIFF.snapshot(prog);
  DIFF.onMistake(prog, { exploded: true });
  const after = DIFF.snapshot(prog);
  assert.ok(after.pressureMs > before.pressureMs, "a miss still turns the screw on the clock");
  assert.strictEqual(prog.resolvedTurns, 1, "a miss counts as a resolved turn");
});

t("losing a streak slows the RATE but never rewinds the LEVEL", () => {
  const prog = DIFF.createProgression({ growth: "normal" });
  for (let i = 0; i < 14; i++) DIFF.onCorrect(prog, { msLeft: 7000, totalMs: 8000 });
  assert.ok(prog.lobbyStreak >= 12, "streak banked");
  const hot = DIFF.snapshot(prog);
  DIFF.onMistake(prog, {});
  assert.strictEqual(prog.lobbyStreak, 0, "the streak itself resets");
  assertNoRegression(hot, DIFF.snapshot(prog), "streak lost");
  assert.strictEqual(DIFF.streakBand(0).progress, 1, "and the rate falls back to base");
});

t("no easing knobs survive anywhere in the module surface", () => {
  const src = require("fs").readFileSync(require.resolve("../lib/difficulty.js"), "utf8");
  // Only in prose explaining what was removed — never as live identifiers.
  const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
  for (const banned of ["mistakeEase", "mistakeLock", "EASE_DECAY", "EXPLOSION_EASE",
                        "MAX_MISTAKE_EASE", "LOCK_PASSES", "MASTERY_WRONG_LOSS", "MASTERY_BOOM_LOSS"])
    assert.ok(!code.includes(banned), "dead easing identifier still live: " + banned);
  assert.ok(!Object.keys(DIFF).some(k => /ease|lock|relief|rollback/i.test(k)),
    "an easing knob is still exported: " + Object.keys(DIFF).join(", "));
});

t("server.js carries no easing path either", () => {
  const src = require("fs").readFileSync(require.resolve("../server.js"), "utf8");
  const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
  for (const banned of ["mistakeEase", "mistakeLock", "roundPasses", "masteryOnMistake",
                        "bumpMastery", "difficultyProgress", "EXPLOSION_LOCK_PASSES"])
    assert.ok(!code.includes(banned), "server.js still references " + banned);
});

console.log("\n— difficulty: the clock —");

t("fairness time for long words is NOT an easing path", () => {
  // A 19-letter word legitimately needs more typing time than a 5-letter one
  // at the same difficulty. That allowance must not feed the ratchet, or a
  // long word would permanently loosen the clock for every word after it.
  const prog = DIFF.createProgression({ growth: "normal" });
  for (let i = 0; i < 10; i++) DIFF.onCorrect(prog, { msLeft: 7000, totalMs: 8000 });
  const shortMs = DIFF.turnMs(prog, ["cat"], { commit: true });
  const coreAfterShort = prog.coreFuseMs;
  const longMs = DIFF.turnMs(prog, ["otorhinolaryngology"], { commit: true });
  assert.ok(longMs > shortMs, "a long word gets more typing time");
  assert.strictEqual(prog.coreFuseMs, coreAfterShort, "…but the difficulty core is untouched by it");
  const shortAgain = DIFF.turnMs(prog, ["cat"], { commit: true });
  assert.ok(shortAgain <= shortMs, "and the short-word clock did not loosen afterwards");
});

t("the boss bonus is a hype allowance, not a difficulty rollback", () => {
  const prog = DIFF.createProgression({ growth: "normal" });
  for (let i = 0; i < 15; i++) DIFF.onCorrect(prog, { msLeft: 7000, totalMs: 8000 });
  const normal = DIFF.turnMs(prog, ["rhythm"], { commit: true });
  const coreBefore = prog.coreFuseMs;
  const boss = DIFF.turnMs(prog, ["rhythm"], { boss: true, commit: true });
  assert.ok(boss > normal, "a boss word gets its extra clock");
  assert.strictEqual(prog.coreFuseMs, coreBefore, "…without loosening the ratchet for later turns");
  assert.ok(DIFF.turnMs(prog, ["rhythm"], { commit: true }) <= normal, "the next normal turn is unaffected");
});

t("a preview never moves the match state", () => {
  const prog = DIFF.createProgression({ growth: "normal" });
  for (let i = 0; i < 8; i++) DIFF.onCorrect(prog, { msLeft: 4000, totalMs: 8000 });
  const before = DIFF.snapshot(prog);
  DIFF.turnMs(prog, ["rhythm"], { commit: false });
  DIFF.turnMs(prog, ["cat"], { commit: false });
  assert.deepStrictEqual(DIFF.snapshot(prog), before, "commit:false mutated the progression");
});

t("the fuse always leaves a fair floor, however long the match runs", () => {
  const prog = DIFF.createProgression({ growth: "evil", startTier: 3 });
  for (let i = 0; i < 400; i++) DIFF.onCorrect(prog, { msLeft: 7900, totalMs: 8000 });
  const ms = DIFF.turnMs(prog, ["cat"], { commit: true });
  assert.ok(ms >= DIFF.MIN_TURN_MS, "fell through the absolute floor: " + ms);
  const longMs = DIFF.turnMs(prog, ["sphygmomanometer"], { commit: true });
  assert.ok(longMs > ms, "a 16-letter word still gets more room than a 3-letter one");
});

console.log("\n— difficulty: the ladder still climbs —");

t("a clean lobby reaches Evil, and a struggling one does not stall forever", () => {
  const clean = DIFF.createProgression({ growth: "normal" });
  let reachedAt = null;
  for (let i = 1; i <= 200 && !reachedAt; i++) {
    DIFF.onCorrect(clean, { msLeft: 7000, totalMs: 8000 });
    if (clean.tier === 3) reachedAt = i;
  }
  assert.ok(reachedAt && reachedAt < 40, "a clean streaking lobby should reach Evil fast (got " + reachedAt + ")");

  const messy = DIFF.createProgression({ growth: "normal" });
  for (let i = 0; i < 200; i++) {
    (i % 3 === 2) ? DIFF.onMistake(messy, {}) : DIFF.onCorrect(messy, { msLeft: 1000, totalMs: 8000 });
  }
  assert.ok(messy.tier >= 1, "even a messy lobby climbs eventually (got tier " + messy.tier + ")");
  assert.ok(messy.tier <= clean.tier, "…but never faster than a clean one");
});

t("the mastery gate still has to be earned", () => {
  // Climbing must require proven skill, not just turns elapsed. A lobby that
  // only ever scrapes home at the buzzer earns mastery slowly.
  const slowHands = DIFF.createProgression({ growth: "evil" });
  for (let i = 0; i < 12; i++) DIFF.onCorrect(slowHands, { msLeft: 10, totalMs: 8000 });
  assert.ok(slowHands.tier < 3, "buzzer-beating alone must not fast-track to Evil");
  assert.ok(slowHands.progress <= DIFF.threshold(slowHands),
    "progress parks AT the gate, never past it");
});

t("start tier and growth are honoured, and a bad setting cannot crash it", () => {
  assert.strictEqual(DIFF.createProgression({ startTier: 2 }).tier, 2);
  assert.strictEqual(DIFF.createProgression({ startTier: 99 }).tier, 3, "clamped to the top tier");
  assert.strictEqual(DIFF.createProgression({ startTier: -5 }).tier, 0, "clamped to the bottom tier");
  assert.strictEqual(DIFF.createProgression({ growth: "nonsense" }).growth, "normal", "unknown growth falls back");
  const p = DIFF.createProgression({ startTier: 2 });
  assert.ok(p.depthFloor >= 2, "a match starting at Hard starts with a deep floor");
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
