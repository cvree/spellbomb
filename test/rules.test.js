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
  // Hot Seat was removed as a turn style — it must now be dropped like any bogus enum.
  assert.deepStrictEqual(R.sanitizeSettings({ turnStyle: "hotseat" }), {});
  // Bomb timer is no longer host-editable (fixed to its default) — always dropped.
  assert.deepStrictEqual(R.sanitizeSettings({ bombTimer: "invisible" }), {});
  assert.deepStrictEqual(R.sanitizeSettings({ bombTimer: "hidden" }), {});
  // Chaos is a simple off/on now.
  assert.deepStrictEqual(R.sanitizeSettings({ chaos: "on" }), { chaos: "on" });
  assert.deepStrictEqual(R.sanitizeSettings({ chaos: "off" }), { chaos: "off" });
  assert.deepStrictEqual(R.sanitizeSettings({ chaos: "normal" }), {}); // old value no longer valid
  assert.deepStrictEqual(R.sanitizeSettings({ category: "pokemon" }), { category: "pokemon" });
  assert.deepStrictEqual(R.sanitizeSettings({ category: "notacategory" }), {});
  assert.deepStrictEqual(R.sanitizeSettings({ category: "mix" }), { category: "mix" });
  // Starting Level: which tier the game begins at (growth still paces the climb from there).
  assert.deepStrictEqual(R.sanitizeSettings({ startTier: "easy" }), { startTier: "easy" });
  assert.deepStrictEqual(R.sanitizeSettings({ startTier: "medium" }), { startTier: "medium" });
  assert.deepStrictEqual(R.sanitizeSettings({ startTier: "hard" }), { startTier: "hard" });
  assert.deepStrictEqual(R.sanitizeSettings({ startTier: "evil" }), { startTier: "evil" });
  assert.deepStrictEqual(R.sanitizeSettings({ startTier: "impossible" }), {});
  assert.deepStrictEqual(R.sanitizeSettings({ startTier: "EASY" }), {});
});
t("removed boolean settings are dropped", () => {
  // Ghost mode and streamer mode were removed — no host-editable booleans remain.
  assert.deepStrictEqual(R.sanitizeSettings({ ghosts: false }), {});
  assert.deepStrictEqual(R.sanitizeSettings({ ghosts: true }), {});
  assert.deepStrictEqual(R.sanitizeSettings({ streamerMode: true }), {});
});
t("non-object payloads degrade to a no-op", () => {
  assert.deepStrictEqual(R.sanitizeSettings(null), {});
  assert.deepStrictEqual(R.sanitizeSettings("hearts=9"), {});
  assert.deepStrictEqual(R.sanitizeSettings(42), {});
});
t("a fully valid patch passes through untouched", () => {
  const p = { hearts: 4, turnStyle: "everyone", growth: "evil", chaos: "off", category: "animals" };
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

console.log("\n— nameEasterEgg —");
t("magic names return their reward descriptor, case/space-insensitively", () => {
  assert.strictEqual(R.nameEasterEgg("cvree").background, "bg_dev");
  assert.strictEqual(R.nameEasterEgg("  CVREE  ").background, "bg_dev");
  assert.strictEqual(R.nameEasterEgg("Kurbo").background, "bg_mexico");
  assert.strictEqual(R.nameEasterEgg("rich").coins, 25000); // scaled with the chest economy (prices are 40x)
  assert.strictEqual(R.nameEasterEgg("rich").once, "eggRichClaimed", "the coin drop is flagged one-time");
});
t("ordinary names (and junk) return null — no accidental eggs", () => {
  assert.strictEqual(R.nameEasterEgg("Connor"), null);
  assert.strictEqual(R.nameEasterEgg(""), null);
  assert.strictEqual(R.nameEasterEgg(null), null);
  assert.strictEqual(R.nameEasterEgg("richie"), null, "substring of a magic name is not a match");
});

console.log("\n— daily clock (real America/Los_Angeles midnight) —");
/* The boundary used to be a hardcoded UTC-8, which meant it drifted to 1 AM
   local for the eight months of the year California is on PDT. It is now the
   real zone: midnight local, whatever the offset happens to be that day. These
   tests pin BOTH sides of the year so the DST half can never regress. */
t("dayKey rolls over at local midnight in summer (PDT = 07:00 UTC)", () => {
  const before = Date.UTC(2026, 6, 12, 6, 59); // 11:59 PM PDT Jul 11
  const after  = Date.UTC(2026, 6, 12, 7,  1); // 12:01 AM PDT Jul 12
  assert.strictEqual(R.dayKey(before), "2026-07-11");
  assert.strictEqual(R.dayKey(after), "2026-07-12");
});
t("dayKey rolls over at local midnight in winter (PST = 08:00 UTC)", () => {
  const before = Date.UTC(2026, 0, 12, 7, 59); // 11:59 PM PST Jan 11
  const after  = Date.UTC(2026, 0, 12, 8,  1); // 12:01 AM PST Jan 12
  assert.strictEqual(R.dayKey(before), "2026-01-11");
  assert.strictEqual(R.dayKey(after), "2026-01-12");
});
t("a US evening stays a single day", () => {
  const evening = Date.UTC(2026, 6, 12, 2, 0);  // 7 PM PDT Jul 11 — a UTC key would say Jul 12
  const night   = Date.UTC(2026, 6, 12, 6, 30); // 11:30 PM PDT Jul 11
  assert.strictEqual(R.dayKey(evening), "2026-07-11");
  assert.strictEqual(R.dayKey(night), R.dayKey(evening));
});
t("msToNextDailyReset counts to the same boundary dayKey uses", () => {
  const boundary = Date.UTC(2026, 6, 12, 7, 0);   // midnight PDT, Jul 12
  assert.strictEqual(R.msToNextDailyReset(boundary - 36e5), 36e5, "one hour out");
  assert.strictEqual(R.msToNextDailyReset(boundary + 1), 864e5 - 1, "just past it — almost a full day left");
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
  assert.strictEqual(R.clampNum(999_999_999, R.RESTORE_CAPS.coins), 50000);
  assert.strictEqual(R.clampNum(999_999_999, R.RESTORE_CAPS.legacyCoins), 5000); // pre-economy backups keep the ORIGINAL cap, then get converted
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
  // V5.4 tune-down: easy came back to 0.65 — it is the tier a new player is
  // meant to beat, and pinned below medium's floor, not below a fixed cap.
  assert.ok(e < 0.72, "easy still misses meaningfully");
  assert.ok(m - e > 0.12, "easy is clearly weaker than medium");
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


console.log("\n— botTypingFrames (visible bot typing) —");
t("frames build toward the full guess and stay monotonic in time", () => {
  const seq = [0.5, 0.9, 0.1, 0.7, 0.3, 0.6, 0.2, 0.8, 0.4];
  let i = 0; const rng = () => seq[i++ % seq.length];
  const f = R.botTypingFrames("pizza", "medium", { answer: true }, rng);
  assert.ok(f.length >= 5, "at least one frame per letter");
  assert.strictEqual(f[f.length - 1].text, "pizza", "last frame is the full guess");
  for (let k = 1; k < f.length; k++) assert.ok(f[k].atFrac > f[k - 1].atFrac, "atFrac strictly increases");
  assert.ok(f[0].atFrac > 0 && f[f.length - 1].atFrac <= 0.95, "frames land inside the think window");
});
t("a frozen bot types a little, then visibly gives up (final frame empty)", () => {
  const f = R.botTypingFrames("serendipity", "easy", { answer: false }, () => 0.5);
  assert.ok(f.length >= 2 && f.length <= 4, "short choke sequence");
  assert.strictEqual(f[f.length - 1].text, "", "ends cleared, not mid-word");
  assert.ok(f[0].text.length >= 1, "at least one visible keystroke before the choke");
});
t("derp tier stumbles more than chad tier (backspace frames)", () => {
  const stumbles = lvl => {
    let n = 0;
    for (let s = 0; s < 400; s++) {
      const f = R.botTypingFrames("keyboard", lvl, { answer: true });
      for (let k = 1; k < f.length; k++) if (f[k].text.length < f[k - 1].text.length) n++;
    }
    return n;
  };
  assert.ok(stumbles("easy") > stumbles("hard") * 2, "easy visibly struggles more");
});

console.log("\n— bot difficulty envelope (V5 → V5.4) —");
t("no tier freezes often — every bot usually makes a visible attempt", () => {
  for (const lvl of R.BOT_LEVEL_KEYS) assert.ok(R.BOT_LEVELS[lvl].timeoutChance <= 0.06, lvl + " freeze rate capped");
});
t("difficulty spread preserved: easy < medium < hard on effective accuracy", () => {
  const eff = lvl => (1 - R.BOT_LEVELS[lvl].timeoutChance) * R.BOT_LEVELS[lvl].acc;
  assert.ok(eff("easy") < eff("medium") && eff("medium") < eff("hard"));
  assert.ok(eff("easy") > 0.6, "buffed easy wins clearly more turns than it loses");
  assert.ok(eff("hard") > 0.95, "hard is a near-lock");
});
t("bots still commit faster than the V5 baseline, but not instantly", () => {
  const V5_BASELINE_MAX = { easy: 0.88, medium: 0.55, hard: 0.35 }; // old thinkMax fractions
  for (const lvl of R.BOT_LEVEL_KEYS) {
    assert.ok(R.BOT_LEVELS[lvl].thinkMax < V5_BASELINE_MAX[lvl] * 0.6, lvl + " thinkMax cut by more than 40%");
  }
  /* V5.4 widened every window back out from the V5.3 floor. Pinned so a
     future "make the bots snappier" pass cannot quietly undo the tune-down
     that made them beatable again. */
  const V53 = { easy: 0.42, medium: 0.28, hard: 0.18 };
  for (const lvl of R.BOT_LEVEL_KEYS) {
    assert.ok(R.BOT_LEVELS[lvl].thinkMax > V53[lvl], lvl + " thinks at least as long as it did at V5.3");
  }
});
t("V5.4: every tier is measurably easier than it was at V5.3", () => {
  const V53_ACC = { easy: 0.72, medium: 0.90, hard: 0.99 };
  for (const lvl of R.BOT_LEVEL_KEYS)
    assert.ok(R.BOT_LEVELS[lvl].acc < V53_ACC[lvl], lvl + " is no easier than it was");
  // …and still recognisably itself: hard is a wall, easy is the tier you beat.
  assert.ok(R.BOT_LEVELS.hard.acc > 0.9, "hard is still a wall");
  assert.ok(R.BOT_LEVELS.easy.acc < 0.7, "easy is still the tier a new player beats");
});
t("faster tiers still think proportionally longer than sharper ones (easy slowest, hard fastest)", () => {
  assert.ok(R.BOT_LEVELS.easy.thinkMin > R.BOT_LEVELS.medium.thinkMin);
  assert.ok(R.BOT_LEVELS.medium.thinkMin > R.BOT_LEVELS.hard.thinkMin);
  assert.ok(R.BOT_LEVELS.easy.thinkMax > R.BOT_LEVELS.medium.thinkMax);
  assert.ok(R.BOT_LEVELS.medium.thinkMax > R.BOT_LEVELS.hard.thinkMax);
});
t("name pools: unique, non-empty, and within the 12-char display budget", () => {
  for (const [lvl, pool] of Object.entries(R.BOT_NAME_POOL)) {
    assert.ok(pool.length >= 8, lvl + " pool has depth");
    assert.strictEqual(new Set(pool.map(n => n.toLowerCase())).size, pool.length, lvl + " no dupes");
    for (const n of pool) assert.ok([...n].length <= 12, lvl + " name fits: " + n);
  }
});

console.log("\n— leaderboard lifetime memory —");
t("anyone who ever finished a game is eligible — even at 0 LP", () => {
  assert.ok(R.leaderboardEligible({ gamesPlayed: 1, lp: 0 }), "one solo game = remembered forever");
  assert.ok(!R.leaderboardEligible({ gamesPlayed: 0, lp: 0 }), "never finished a game = not listed");
  assert.ok(!R.leaderboardEligible(null));
});
/* Board ORDERING no longer lives in this file. It moved to lib/ranking.js so
   the game has exactly ONE comparator instead of two that broke ties in
   opposite directions; its sort order, tie-break chain and per-scope
   eligibility are covered in test/rewards.test.js. What remains here is the
   all-time eligibility predicate, which this module still owns. */
t("leaderboardRank finds a TRUE position beyond any top-N slice, not just within it", () => {
  const board = Array.from({ length: 137 }, (_, i) => ({ id: "p" + i, gamesPlayed: 1, lp: 137 - i }));
  assert.strictEqual(R.leaderboardRank(board, "p0"), 1, "top of the board");
  assert.strictEqual(R.leaderboardRank(board, "p136"), 137, "the very last entry — nowhere near a top-50 slice");
  assert.strictEqual(R.leaderboardRank(board.slice(0, 50), "p136"), 0, "sanity: slicing FIRST would have hidden them (the old bug)");
});
t("leaderboardRank is 0 for absent, missing, or falsy ids", () => {
  const board = [{ id: "a" }, { id: "b" }];
  assert.strictEqual(R.leaderboardRank(board, "nope"), 0);
  assert.strictEqual(R.leaderboardRank(board, null), 0);
  assert.strictEqual(R.leaderboardRank(board, undefined), 0);
  assert.strictEqual(R.leaderboardRank([], "a"), 0);
});


console.log("\n— reactions: validateEmote —");
t("all 8 default quick responses are sendable by anyone, with exact texts", () => {
  const expected = ["Good spell!","Good game!","Wow!","Oops!","Haha!","Close one!","Nice try!","Uh oh!"];
  assert.deepStrictEqual(R.QUICK_RESPONSES.map(q => q.text), expected);
  for (const q of R.QUICK_RESPONSES) {
    const v = R.validateEmote({ id: q.id }, []); // zero ownership required
    assert.ok(v.ok && v.kind === "quick" && v.text === q.text, q.id + " sendable");
  }
});
t("custom text can never transit: unknown ids and text-shaped ids are rejected", () => {
  assert.strictEqual(R.validateEmote({ id: "hello everyone how are you" }, []).ok, false);
  assert.strictEqual(R.validateEmote({ id: "<script>alert(1)</script>" }, []).ok, false);
  assert.strictEqual(R.validateEmote({ id: "" }, []).ok, false);
  assert.strictEqual(R.validateEmote({ id: 42 }, []).ok, false);
  assert.strictEqual(R.validateEmote(null, []).ok, false);
  assert.strictEqual(R.validateEmote("qr_haha", []).ok, false); // must be an object payload
});
t("a text field smuggled into the payload is ignored — output is catalog-resolved", () => {
  const v = R.validateEmote({ id: "qr_haha", text: "SMUGGLED", emoji: "☠️" }, []);
  assert.ok(v.ok);
  assert.strictEqual(v.text, "Haha!"); // never the client's text
  assert.strictEqual(v.emoji, "😂");
});
t("sends are gated on the EQUIPPED loadout: not in loadout → locked, in loadout → resolves", () => {
  const em = R.EMOTES.find(e => e.unlock.type !== "free");
  assert.strictEqual(R.validateEmote({ id: em.id }, []).error, "locked");
  const v = R.validateEmote({ id: em.id }, [em.id]);
  assert.ok(v.ok && v.kind === "emote" && v.effect === em.effect);
});
t("FREE_EMOTE_IDS matches every free-unlock emote, exactly", () => {
  assert.deepStrictEqual([...R.FREE_EMOTE_IDS].sort(), R.EMOTES.filter(e => e.unlock.type === "free").map(e => e.id).sort());
});
t("emote catalog integrity: unique ids, name/rarity/effect/unlock on every item — no prices, no assets", () => {
  const ids = R.EMOTES.map(e => e.id).concat(R.QUICK_RESPONSES.map(q => q.id));
  assert.strictEqual(new Set(ids).size, ids.length, "no id collisions across catalogs");
  for (const em of R.EMOTES) {
    assert.strictEqual(em.type, "emote");
    assert.ok(typeof em.name === "string" && em.name.length, em.id + " has a name");
    assert.ok(["common","rare","epic","legendary"].includes(em.rarity), em.id + " has a rarity");
    assert.ok(R.EMOTE_EFFECTS.includes(em.effect), em.id + " uses one of the shared lightweight effects");
    assert.ok(em.unlock && typeof em.unlock.type === "string" && typeof em.unlock.label === "string" && em.unlock.label.length, em.id + " has an unlock condition with a human label");
    assert.ok(!("price" in em), em.id + " has NO price — emotes are earned, not bought");
    assert.ok(!("anim" in em), em.id + " carries no animation-file field");
  }
  assert.ok(R.EMOTES.some(e => e.unlock.type === "free"), "some emotes are starters");
  assert.ok(R.EMOTES.filter(e => e.unlock.type !== "free").length >= 6, "most emotes are earned by playing");
});

console.log("\n— emote progression (V6) —");
t("every unlock condition type flips at exactly its threshold", () => {
  const base = { wins:0, lp:0, gamesPlayed:0, totalCorrect:0, bestStreak:0, eliminations:0, botWins:{}, owned:{emotes:[]} };
  const cases = [
    ["em_confetti", { ...base, wins: 1 },          { ...base, wins: 0 }],
    ["em_crown",    { ...base, lp: 30 },           { ...base, lp: 29 }],
    ["em_popcorn",  { ...base, gamesPlayed: 15 },  { ...base, gamesPlayed: 14 }],
    ["em_mind",     { ...base, totalCorrect: 100 },{ ...base, totalCorrect: 99 }],
    ["em_fire",     { ...base, bestStreak: 8 },    { ...base, bestStreak: 7 }],
    ["em_skull",    { ...base, eliminations: 10 }, { ...base, eliminations: 9 }],
    ["em_clown",    { ...base, botWins: { medium: 1 } }, { ...base, botWins: { easy: 5, hard: 5 } }],
    ["em_ghost",    { ...base, botWins: { hard: 1 } },   { ...base, botWins: { medium: 9 } }]
  ];
  for (const [id, yes, no] of cases) {
    const em = R.EMOTES.find(e => e.id === id);
    assert.ok(R.emoteUnlocked(em, yes), id + " unlocks at threshold");
    assert.ok(!R.emoteUnlocked(em, no), id + " stays locked just below threshold");
  }
});
t("starters are unlocked with zero stats; a fresh profile's unlocked list is exactly the starters", () => {
  const fresh = { wins:0, lp:0, gamesPlayed:0, totalCorrect:0, bestStreak:0, eliminations:0, botWins:{}, owned:{emotes:[]} };
  assert.deepStrictEqual(R.unlockedEmoteIds(fresh).sort(), [...R.FREE_EMOTE_IDS].sort());
});
t("legacy purchases are honored forever: an id in owned.emotes stays unlocked with zero stats", () => {
  const legacy = { wins:0, lp:0, botWins:{}, owned:{ emotes:["em_crown"] } };
  assert.ok(R.emoteUnlocked(R.EMOTES.find(e => e.id === "em_crown"), legacy), "purchased-era crown stays unlocked");
});
t("sanitizeEquippedEmotes: caps at MAX, dedupes, drops locked and unknown ids, preserves order", () => {
  const prof = { wins:1, lp:30, gamesPlayed:0, totalCorrect:0, bestStreak:0, eliminations:0, botWins:{}, owned:{emotes:[]} };
  // unlocked here: starters + em_confetti (wins) + em_crown (lp)
  const out = R.sanitizeEquippedEmotes(["em_crown","em_crown","em_ghost","nope","em_confetti","em_wave","em_heart"], prof);
  assert.deepStrictEqual(out, ["em_crown","em_confetti","em_wave"], "order kept, dupes/locked/unknown dropped, capped at " + R.MAX_EQUIPPED_EMOTES);
  assert.strictEqual(R.MAX_EQUIPPED_EMOTES, 3);
});
t("sanitizeEquippedEmotes: non-array input falls back to the starter loadout; never throws", () => {
  for (const bad of [null, undefined, "x", 42, {}]) {
    assert.deepStrictEqual(R.sanitizeEquippedEmotes(bad, null), [...R.FREE_EMOTE_IDS]);
  }
});

console.log("\n— contextual roasts & praise —");
const GENERIC_ROASTS = ["generic-roast-a", "generic-roast-b"];
const GENERIC_PRAISE = ["generic-praise-a", "generic-praise-b"];
const always = () => 0; // rng stub: always picks index 0 of whatever pool it's given

t("a plain, uneventful miss falls back to the generic pool — no context, no special line", () => {
  const line = R.pickRoast({}, GENERIC_ROASTS, always);
  assert.ok(GENERIC_ROASTS.includes(line));
});
t("the very first turn of the match gets a first-miss line, not a generic one", () => {
  const line = R.pickRoast({ isFirstTurnOfMatch: true }, GENERIC_ROASTS, always);
  assert.ok(R.ROASTS_FIRST_MISS.includes(line));
  assert.ok(!GENERIC_ROASTS.includes(line));
});
t("missing a short word (<= 4 letters) gets a short-word line", () => {
  const line = R.pickRoast({ wordLen: 3 }, GENERIC_ROASTS, always);
  assert.ok(R.ROASTS_SHORT_WORD.includes(line));
});
t("a long word missing does NOT trigger the short-word pool", () => {
  const line = R.pickRoast({ wordLen: 9 }, GENERIC_ROASTS, always);
  assert.ok(!R.ROASTS_SHORT_WORD.includes(line));
});
t("a second consecutive miss (missStreakBefore >= threshold) gets the repeat-offender pool", () => {
  const line = R.pickRoast({ missStreakBefore: R.MISS_STREAK_THRESHOLD }, GENERIC_ROASTS, always);
  assert.ok(R.ROASTS_REPEAT.includes(line));
});
t("a player's very FIRST miss this match (missStreakBefore 0) does not trigger the repeat pool", () => {
  const line = R.pickRoast({ missStreakBefore: 0 }, GENERIC_ROASTS, always);
  assert.ok(!R.ROASTS_REPEAT.includes(line));
});
t("breaking a real streak (>= threshold) gets a streak-broken line", () => {
  const line = R.pickRoast({ brokenStreak: R.STREAK_BROKEN_THRESHOLD }, GENERIC_ROASTS, always);
  assert.ok(R.ROASTS_STREAK_BROKEN.includes(line));
});
t("a short streak breaking (below threshold) does not trigger the streak-broken pool", () => {
  const line = R.pickRoast({ brokenStreak: 1 }, GENERIC_ROASTS, always);
  assert.ok(!R.ROASTS_STREAK_BROKEN.includes(line));
});
t("multiple contexts at once still resolve to exactly one line from exactly one matching pool, never a crash", () => {
  const line = R.pickRoast({ isFirstTurnOfMatch: true, wordLen: 3, missStreakBefore: 5, brokenStreak: 10 }, GENERIC_ROASTS, always);
  assert.ok([...R.ROASTS_FIRST_MISS, ...R.ROASTS_SHORT_WORD, ...R.ROASTS_REPEAT, ...R.ROASTS_STREAK_BROKEN].includes(line));
});

t("a plain correct answer with no streak falls back to the generic praise pool", () => {
  const line = R.pickPraise({ correctStreak: 1 }, GENERIC_PRAISE, always);
  assert.ok(GENERIC_PRAISE.includes(line));
});
t("a hot streak (>= threshold) gets the hot-streak praise pool, not generic", () => {
  const line = R.pickPraise({ correctStreak: R.HOT_STREAK_THRESHOLD }, GENERIC_PRAISE, always);
  assert.ok(R.PRAISE_HOT_STREAK.includes(line));
});
t("a player's first-ever correct spell this match gets a first-blood praise line", () => {
  const line = R.pickPraise({ correctStreak: 1, isFirstCorrectOfMatch: true }, GENERIC_PRAISE, always);
  assert.ok(R.PRAISE_FIRST_CORRECT.includes(line));
});
t("a hot streak takes priority over first-correct (can't both be true, but hot streak should win if it were)", () => {
  const line = R.pickPraise({ correctStreak: R.HOT_STREAK_THRESHOLD, isFirstCorrectOfMatch: true }, GENERIC_PRAISE, always);
  assert.ok(R.PRAISE_HOT_STREAK.includes(line));
});
t("every specialized pool has at least 2 lines — a threshold that fires constantly (repeat misses, hot streaks) must not feel like a single copy-pasted line", () => {
  for (const pool of [R.ROASTS_FIRST_MISS, R.ROASTS_SHORT_WORD, R.ROASTS_REPEAT, R.ROASTS_STREAK_BROKEN, R.PRAISE_HOT_STREAK, R.PRAISE_FIRST_CORRECT]) {
    assert.ok(pool.length >= 2, "pool too small: " + JSON.stringify(pool));
  }
});
t("rng is properly threaded through — a different rng value can select a different line within the chosen pool", () => {
  const nearOne = () => 0.999999;
  const a = R.pickRoast({ isFirstTurnOfMatch: true }, GENERIC_ROASTS, always);
  const b = R.pickRoast({ isFirstTurnOfMatch: true }, GENERIC_ROASTS, nearOne);
  assert.strictEqual(a, R.ROASTS_FIRST_MISS[0]);
  assert.strictEqual(b, R.ROASTS_FIRST_MISS[R.ROASTS_FIRST_MISS.length - 1]);
});

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
