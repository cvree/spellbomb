"use strict";
/* =====================================================================
   SPELLBOMB — rules test suite
   Run: node test/rules.test.js   (zero dependencies, plain assert)
   Covers the fairness-critical pure logic: the settings sanitizer, the
   name filter, the daily clock + streak day-boundary behavior, per-word
   timing caps, and the backup restore caps.
   ===================================================================== */
const assert = require("assert");
const R = require("../lib/rules");

let passed = 0, failed = 0;
function t(name, fn) {
  try { fn(); passed++; console.log("  ✅ " + name); }
  catch (e) { failed++; console.error("  ❌ " + name + "\n     " + e.message); }
}

console.log("\n— sanitizeSettings —");
t("hostile hearts values are clamped or dropped", () => {
  assert.deepStrictEqual(R.sanitizeSettings({ hearts: 9999 }), { hearts: 5 });
  assert.deepStrictEqual(R.sanitizeSettings({ hearts: -3 }), { hearts: 1 });
  assert.deepStrictEqual(R.sanitizeSettings({ hearts: "banana" }), {});
  assert.deepStrictEqual(R.sanitizeSettings({ hearts: NaN }), {});
  assert.deepStrictEqual(R.sanitizeSettings({ hearts: 3.7 }), { hearts: 3 });
});
t("unknown keys are dropped", () => {
  assert.deepStrictEqual(R.sanitizeSettings({ evil: true, __proto__x: 1, admin: "yes" }), {});
});
t("enums must match the option lists exactly", () => {
  assert.deepStrictEqual(R.sanitizeSettings({ turnStyle: "everyone" }), { turnStyle: "everyone" });
  assert.deepStrictEqual(R.sanitizeSettings({ turnStyle: "EVERYONE" }), {});
  assert.deepStrictEqual(R.sanitizeSettings({ bombTimer: "invisible" }), {});
  assert.deepStrictEqual(R.sanitizeSettings({ category: "pokemon" }), { category: "pokemon" });
  assert.deepStrictEqual(R.sanitizeSettings({ category: "notacategory" }), {});
  assert.deepStrictEqual(R.sanitizeSettings({ category: "mix" }), { category: "mix" });
});
t("booleans must be real booleans", () => {
  assert.deepStrictEqual(R.sanitizeSettings({ ghosts: false }), { ghosts: false });
  assert.deepStrictEqual(R.sanitizeSettings({ ghosts: "false" }), {});
  assert.deepStrictEqual(R.sanitizeSettings({ streamerMode: 1 }), {});
});
t("non-object payloads degrade to a no-op", () => {
  assert.deepStrictEqual(R.sanitizeSettings(null), {});
  assert.deepStrictEqual(R.sanitizeSettings("hearts=9"), {});
  assert.deepStrictEqual(R.sanitizeSettings(42), {});
});
t("a fully valid patch passes through untouched", () => {
  const p = { hearts: 4, turnStyle: "hotseat", bombTimer: "hidden", growth: "evil", chaos: "off", category: "animals", ghosts: true, streamerMode: false };
  assert.deepStrictEqual(R.sanitizeSettings(p), p);
});

console.log("\n— cleanName —");
t("blocklisted words map to Speller, embedded too", () => {
  assert.strictEqual(R.cleanName("shithead"), "Speller");
  assert.strictEqual(R.cleanName("XxSlutxX"), "Speller");
});
t("normal names pass through, trimmed to 12", () => {
  assert.strictEqual(R.cleanName("  Connor  "), "Connor");
  assert.strictEqual(R.cleanName("abcdefghijklmnop"), "abcdefghijkl");
});
t("empty input defaults to Player", () => {
  assert.strictEqual(R.cleanName(""), "Player");
  assert.strictEqual(R.cleanName("   "), "Player");
  assert.strictEqual(R.cleanName(null), "Player");
});

console.log("\n— daily clock (fixed UTC-8 boundary) —");
t("dayKey rolls over at 08:00 UTC (midnight PST), not UTC midnight", () => {
  const before = Date.UTC(2026, 6, 12, 7, 59); // 11:59 PM PST Jul 11
  const after  = Date.UTC(2026, 6, 12, 8, 1);  // 12:01 AM PST Jul 12
  assert.strictEqual(R.dayKey(before), "2026-07-11");
  assert.strictEqual(R.dayKey(after), "2026-07-12");
});
t("a US evening stays a single day", () => {
  const evening = Date.UTC(2026, 6, 12, 2, 0);  // 7 PM PDT Jul 11 — old UTC key would say Jul 12
  const night   = Date.UTC(2026, 6, 12, 6, 30); // 11:30 PM PDT Jul 11
  assert.strictEqual(R.dayKey(evening), "2026-07-11");
  assert.strictEqual(R.dayKey(night), R.dayKey(evening));
});
t("msToNextDailyReset counts to the same boundary dayKey uses", () => {
  const ts = Date.UTC(2026, 6, 12, 7, 0); // one hour before the boundary
  assert.strictEqual(R.msToNextDailyReset(ts), 36e5);
  // one ms after the boundary → almost a full day left
  assert.strictEqual(R.msToNextDailyReset(Date.UTC(2026, 6, 12, 8, 0) + 1), 864e5 - 1);
});
t("yesterdayKey is exactly one key earlier", () => {
  const ts = Date.UTC(2026, 6, 12, 12, 0);
  assert.strictEqual(R.dayKey(ts), "2026-07-12");
  assert.strictEqual(R.yesterdayKey(ts), "2026-07-11");
});

console.log("\n— daily streak across day boundaries —");
t("completing yesterday + 4/7 today extends the streak", () => {
  assert.strictEqual(R.nextStreak(4, "2026-07-11", 5, { today: "2026-07-12", yesterday: "2026-07-11" }), 5);
});
t("a skipped day restarts the streak at 1", () => {
  assert.strictEqual(R.nextStreak(9, "2026-07-09", 7, { today: "2026-07-12", yesterday: "2026-07-11" }), 1);
});
t("fewer than 4 correct kills the streak outright", () => {
  assert.strictEqual(R.nextStreak(9, "2026-07-11", 3, { today: "2026-07-12", yesterday: "2026-07-11" }), 0);
});
t("first-ever completion starts at 1", () => {
  assert.strictEqual(R.nextStreak(0, null, 7, { today: "2026-07-12", yesterday: "2026-07-11" }), 1);
});

console.log("\n— per-word server timing —");
t("normal answer time is credited as-is", () => {
  assert.strictEqual(R.perWordMs(10_000, 4_000), 6_000);
});
t("a stale word (phone left on the counter) is capped at 2 minutes", () => {
  assert.strictEqual(R.perWordMs(10_000_000, 1), R.PER_WORD_MS_CAP);
});
t("missing issue timestamp credits zero, never NaN", () => {
  assert.strictEqual(R.perWordMs(10_000, 0), 0);
  assert.strictEqual(R.perWordMs(10_000, undefined), 0);
});
t("clock skew (answer before issue) clamps to zero", () => {
  assert.strictEqual(R.perWordMs(5_000, 9_000), 0);
});

console.log("\n— backup restore caps —");
t("forged riches are clamped to plausible values", () => {
  assert.strictEqual(R.clampNum(999_999_999, R.RESTORE_CAPS.coins), 5000);
  assert.strictEqual(R.clampNum(999_999, R.RESTORE_CAPS.lp), 2000);
  assert.strictEqual(R.clampNum("1e9", R.RESTORE_CAPS.wins), 500);
});
t("garbage restores to zero, never NaN or negatives", () => {
  assert.strictEqual(R.clampNum("banana", R.RESTORE_CAPS.coins), 0);
  assert.strictEqual(R.clampNum(-500, R.RESTORE_CAPS.coins), 0);
  assert.strictEqual(R.clampNum(null, R.RESTORE_CAPS.coins), 0);
});
t("honest values pass through", () => {
  assert.strictEqual(R.clampNum(1234, R.RESTORE_CAPS.coins), 1234);
});

console.log("\n— practice bots —");
t("bot levels expose difficulty color + robotic avatar", () => {
  for (const lvl of R.BOT_LEVEL_KEYS) {
    const cfg = R.BOT_LEVELS[lvl];
    assert.ok(/^#/.test(cfg.color), lvl + " has a color");
    assert.ok(typeof cfg.avatar === "string" && cfg.avatar.length, lvl + " has an avatar");
  }
  // difficulty is color-coded: green / amber / red
  assert.strictEqual(R.BOT_LEVELS.easy.color, "#3ddc97");
  assert.strictEqual(R.BOT_LEVELS.medium.color, "#ffb703");
  assert.strictEqual(R.BOT_LEVELS.hard.color, "#ff4d6d");
});
t("accuracy is ordered easy < medium < hard, and hard is never perfect", () => {
  const accOf = lvl => { let a = 0, c = 0; for (let i = 0; i < 40000; i++) { const p = R.botPlan(lvl); if (p.answer) { a++; if (p.correct) c++; } } return c / a; };
  const e = accOf("easy"), m = accOf("medium"), h = accOf("hard");
  assert.ok(e < m && m < h, `acc order e=${e.toFixed(2)} m=${m.toFixed(2)} h=${h.toFixed(2)}`);
  assert.ok(e < 0.6, "easy misses often");
  assert.ok(h > 0.85 && h < 1, "hard is strong but not perfect");
});
t("easy bots think slower than hard bots", () => {
  const meanThink = lvl => { let s = 0; for (let i = 0; i < 40000; i++) s += R.botPlan(lvl).thinkFrac; return s / 40000; };
  assert.ok(meanThink("easy") > meanThink("medium"), "easy slower than medium");
  assert.ok(meanThink("medium") > meanThink("hard"), "medium slower than hard");
});
t("botPlan is deterministic under an injected rng", () => {
  // rng=0.99 → answers (>= timeoutChance), wrong (>= acc), slow (near thinkMax)
  const p = R.botPlan("easy", () => 0.99);
  assert.strictEqual(p.answer, true);
  assert.strictEqual(p.correct, false);
  // rng=0.0 → freezes (0 < timeoutChance) → no answer
  assert.strictEqual(R.botPlan("easy", () => 0).answer, false);
});
t("botWrongGuess always differs from the real word", () => {
  const words = ["cat", "serendipity", "a", "ox", "pizza", "xylophone", "queue", "bee"];
  for (const w of words) for (let i = 0; i < 300; i++) {
    assert.notStrictEqual(R.botWrongGuess(w), w.toLowerCase(), "wrong guess must differ for " + w);
  }
});

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
