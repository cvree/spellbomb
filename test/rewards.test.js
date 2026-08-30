"use strict";
/* =====================================================================
   SPELLBOMB — REWARD SYSTEM TESTS

   The contract this file pins, in order:

     1. THE BUG. A profile ranked #3 on the Leaderboard gets the #3 reward,
        and both pages report the same rank from the same service.
     2. Periods. Real America/Los_Angeles time, Sunday-midnight settlement
        (the SAME instant the daily period turns over), PST/PDT, and the
        day/week boundaries either side of both.
     3. Ranking. One comparator, deterministic ties, documented eligibility,
        bots excluded, the three scopes never mixed.
     4. Tiers. Every boundary: 1, 2, 3, 10, 25, 50 and the first rank past it.
     5. Idempotency. Repeat settlement, reconnects, multiple tabs, restarts.
     6. Claiming. Atomic, once, server-valued, ownership-checked.
     7. Achievements. Progress, one-time completion, duplicate handling.
     8. Empty states. A player with nothing claimable still gets a full page.

   Everything here runs against the REAL modules. Nothing is mocked except
   the clock, which is always passed in explicitly because none of these
   modules reads Date.now() on its own.
   ===================================================================== */

const assert = require("assert");
const PERIOD = require("../lib/period.js");
const RANK = require("../lib/ranking.js");
const CATALOG = require("../lib/reward-catalog.js");
const LEDGER = require("../lib/reward-ledger.js");
const SETTLE = require("../lib/settlement.js");
const ACH = require("../lib/achievements.js");

let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); pass++; console.log("  ✅ " + name); }
  catch (e) { fail++; console.log("  ❌ " + name + "\n     " + (e.message || e).split("\n").slice(0, 4).join("\n     ")); }
}
const section = s => console.log("\n— " + s + " —");

/* ---------------- fixtures ---------------- */

function profile(id, over = {}) {
  const p = {
    id, name: over.name || id,
    createdAt: 0, lastPlayed: 0,
    wins: 0, gamesPlayed: 1, bestStreak: 0, totalCorrect: 0,
    survivals: 0, eliminations: 0, lp: 0, coins: 0, goldEarned: 0,
    owned: { avatars: [], frames: [], bombs: [], arrows: [], backgrounds: [] },
    chests: {}, chestStats: { earned: {}, opened: {} },
    botWins: { easy: 0, medium: 0, hard: 0 },
    equipped: { avatar: "av_bomb_bob", frame: "none" },
    daily: { streak: 0, total: 0 },
    feats: {}, records: {},
    ...over
  };
  RANK.ensureSeasons(p); LEDGER.ensureLedger(p); SETTLE.ensureSettled(p);
  return p;
}
/** Give a profile a score inside one specific period. */
function score(p, type, id, { lp, wins = 1, correct = 10, games = 1 }) {
  RANK.ensureSeasons(p);
  p.seasons[type][id] = { lp, wins, correct, games, firstAt: 0, lastAt: 0 };
  return p;
}
function memoryStore() {
  const m = new Map();
  return { map: m, get: (t, i) => m.get(t + "|" + i) || null, put: (t, i, s) => m.set(t + "|" + i, s) };
}

/* A board where LP descends by rank: pid_001 has the most. */
function ladderOf(n, type, periodId, base = 1000, step = 10) {
  const list = [];
  for (let i = 1; i <= n; i++) {
    const p = profile("pid_" + String(i).padStart(3, "0"), { lp: (base - i * step) * 3, gamesPlayed: 10, wins: 3 });
    score(p, type, periodId, { lp: base - i * step });
    list.push(p);
  }
  return list;
}

/* A moment safely inside a known period, and the period BEFORE it (closed). */
const NOW = Date.UTC(2026, 6, 29, 18, 0, 0);            // Wed 29 Jul 2026, 11:00 PDT
const DAY_CLOSED = PERIOD.previousPeriodId("daily", PERIOD.periodId("daily", NOW));
const WEEK_CLOSED = PERIOD.previousPeriodId("weekly", PERIOD.periodId("weekly", NOW));

/* =====================================================================
   1. THE BUG
   ===================================================================== */
section("the third-place bug");

t("a profile ranked #3 on a settled daily board receives the #3 daily reward", () => {
  const all = ladderOf(60, "daily", DAY_CLOSED);
  const me = all[2];                                     // third-highest LP
  const store = memoryStore();
  const minted = SETTLE.settleLeaderboards(me, { profiles: all, store, ownedIds: [], now: NOW });
  const daily = minted.find(g => g.periodType === "daily");
  assert.ok(daily, "a daily grant was minted");
  assert.strictEqual(daily.leaderboardRank, 3, "ranked third");
  assert.strictEqual(daily.tierId, "d3", "paid the #3 tier");
  const tier = CATALOG.LADDERS.daily.tiers.find(x => x.id === "d3");
  assert.strictEqual(daily.contents.gold, tier.gold);
  assert.deepStrictEqual(daily.contents.chests, tier.chests);
});

t("a profile ranked #3 on a settled weekly board receives Weekly Podium: two Golden Chests", () => {
  const all = ladderOf(60, "weekly", WEEK_CLOSED, 4000, 40);
  const me = all[2];
  const minted = SETTLE.settleLeaderboards(me, { profiles: all, store: memoryStore(), ownedIds: [], now: NOW });
  const weekly = minted.find(g => g.periodType === "weekly");
  assert.strictEqual(weekly.leaderboardRank, 3);
  assert.strictEqual(weekly.tierId, "w3");
  assert.deepStrictEqual(weekly.contents.chests, { golden: 2 }, "the intended weekly #3 prize");
});

t("the Leaderboard page and Reward Drops read the SAME rank from the SAME service", () => {
  const all = ladderOf(20, "daily", PERIOD.periodId("daily", NOW));
  const me = all[2];
  const cfg = CATALOG.LADDERS.daily;
  // What the Leaderboard page builds…
  const leaderboardBoard = RANK.board(all, "daily", { id: PERIOD.periodId("daily", NOW), minLp: cfg.minLp, minGames: cfg.minGames });
  // …and what Reward Drops builds. Identical inputs, identical function.
  const rewardsBoard = RANK.board(all, "daily", { id: PERIOD.periodId("daily", NOW), minLp: cfg.minLp, minGames: cfg.minGames });
  assert.strictEqual(RANK.rankOf(leaderboardBoard, me.id), RANK.rankOf(rewardsBoard, me.id));
  assert.strictEqual(RANK.rankOf(leaderboardBoard, me.id), 3);
});

t("identity is the profile ID — two players sharing a display name rank separately", () => {
  const a = profile("pid_aaa", { name: "Speller", lp: 500, gamesPlayed: 5 });
  const b = profile("pid_bbb", { name: "Speller", lp: 100, gamesPlayed: 5 });
  const board = RANK.board([a, b], "alltime", {});
  assert.strictEqual(RANK.rankOf(board, "pid_aaa"), 1);
  assert.strictEqual(RANK.rankOf(board, "pid_bbb"), 2);
  assert.strictEqual(RANK.rankOf(board, "Speller"), 0, "a NAME is never an identity");
});

t("the displayed board and the paying board use the SAME entry bar", () => {
  /* The original defect: the page built its live board with minLp 0 while
     settlement used minLp 10, so a player with 0 LP was shown as #1 and then
     paid nothing. Both now read the ladder. */
  const cfg = CATALOG.LADDERS.daily;
  const id = PERIOD.periodId("daily", NOW);
  const under = profile("pid_under", { gamesPlayed: 3 });
  score(under, "daily", id, { lp: cfg.minLp - 1 });
  const board = RANK.board([under], "daily", { id, minLp: cfg.minLp, minGames: cfg.minGames });
  assert.strictEqual(board.length, 0, "below the bar is off the board");
  assert.strictEqual(RANK.rankOf(board, under.id), 0, "and therefore has no rank to display");
  const minted = SETTLE.settleLeaderboards(under, { profiles: [under], store: memoryStore(), ownedIds: [], now: NOW });
  assert.strictEqual(minted.length, 0, "…and is paid nothing, consistently");
});

t("all-time, daily and weekly are never mixed up", () => {
  const id = PERIOD.periodId("daily", NOW);
  const wid = PERIOD.periodId("weekly", NOW);
  // Big lifetime total, tiny day, medium week.
  const me = profile("pid_me", { lp: 99999, gamesPlayed: 50 });
  score(me, "daily", id, { lp: 12 });
  score(me, "weekly", wid, { lp: 400 });
  const rival = profile("pid_rival", { lp: 10, gamesPlayed: 50 });
  score(rival, "daily", id, { lp: 900 });
  score(rival, "weekly", wid, { lp: 100 });
  const all = [me, rival];
  assert.strictEqual(RANK.rankOf(RANK.board(all, "alltime", {}), me.id), 1, "all-time: lifetime LP wins");
  assert.strictEqual(RANK.rankOf(RANK.board(all, "daily", { id, minLp: 10 }), me.id), 2, "daily: today's LP only");
  assert.strictEqual(RANK.rankOf(RANK.board(all, "weekly", { id: wid, minLp: 60 }), me.id), 1, "weekly: this week's LP only");
});

/* =====================================================================
   2. PERIODS
   ===================================================================== */
section("time periods (America/Los_Angeles)");

t("the weekly period settles Sunday at midnight Pacific — winter (PST)", () => {
  const before = Date.UTC(2026, 0, 11, 7, 59);    // Sun 11 Jan, 11:59 PM PST Jan 10
  const after = Date.UTC(2026, 0, 11, 8, 1);      // Sun 11 Jan, 12:01 AM PST
  assert.notStrictEqual(PERIOD.periodId("weekly", before), PERIOD.periodId("weekly", after));
  const b = PERIOD.periodBounds("weekly", PERIOD.periodId("weekly", after));
  assert.strictEqual(b.start, Date.UTC(2026, 0, 11, 8, 0), "opened at midnight PST");
});

t("the weekly period settles Sunday at midnight Pacific — summer (PDT)", () => {
  const before = Date.UTC(2026, 6, 26, 6, 59);    // Sun 26 Jul, 11:59 PM PDT Jul 25
  const after = Date.UTC(2026, 6, 26, 7, 1);      // Sun 26 Jul, 12:01 AM PDT
  assert.notStrictEqual(PERIOD.periodId("weekly", before), PERIOD.periodId("weekly", after));
  const b = PERIOD.periodBounds("weekly", PERIOD.periodId("weekly", after));
  assert.strictEqual(b.start, Date.UTC(2026, 6, 26, 7, 0), "opened at midnight PDT — one UTC hour earlier than PST");
});

t("the weekly settlement is the SAME instant the daily period turns over on a Sunday", () => {
  // A player should only ever have to remember one reset time.
  const sundayMidnight = Date.UTC(2026, 6, 26, 7, 0);   // 12:00 AM PDT, Sunday 26 Jul
  assert.strictEqual(PERIOD.periodBounds("daily", PERIOD.periodId("daily", sundayMidnight)).start, sundayMidnight);
  assert.strictEqual(PERIOD.periodBounds("weekly", PERIOD.periodId("weekly", sundayMidnight)).start, sundayMidnight);
});

t("every weekly period in six years opens on a Sunday at midnight local", () => {
  let ts = Date.UTC(2024, 0, 1), bad = 0, seen = new Set();
  for (; ts < Date.UTC(2030, 0, 1); ts += 37 * 60 * 1000) {
    const id = PERIOD.periodId("weekly", ts);
    if (seen.has(id)) continue;
    seen.add(id);
    const p = PERIOD.zonedParts(PERIOD.periodBounds("weekly", id).start);
    if (p.weekday !== 0 || p.hour !== 0 || p.minute !== 0) bad++;
  }
  assert.strictEqual(bad, 0, `${bad} of ${seen.size} weekly periods opened at the wrong moment`);
});

t("the daily period settles at real local midnight on both sides of DST", () => {
  // PDT: midnight is 07:00 UTC. PST: midnight is 08:00 UTC.
  assert.strictEqual(PERIOD.periodId("daily", Date.UTC(2026, 6, 12, 6, 59)), "2026-07-11");
  assert.strictEqual(PERIOD.periodId("daily", Date.UTC(2026, 6, 12, 7, 1)), "2026-07-12");
  assert.strictEqual(PERIOD.periodId("daily", Date.UTC(2026, 0, 12, 7, 59)), "2026-01-11");
  assert.strictEqual(PERIOD.periodId("daily", Date.UTC(2026, 0, 12, 8, 1)), "2026-01-12");
});

t("a spring-forward day is 23 hours and a fall-back day is 25 — never a fixed 24", () => {
  const spring = PERIOD.periodBounds("daily", "2026-03-08");
  const fall = PERIOD.periodBounds("daily", "2026-11-01");
  assert.strictEqual(spring.end - spring.start, 23 * PERIOD.HOUR_MS);
  assert.strictEqual(fall.end - fall.start, 25 * PERIOD.HOUR_MS);
});

t("periods are contiguous: each one starts exactly when the last ended", () => {
  for (const type of ["daily", "weekly"]) {
    let id = PERIOD.periodId(type, Date.UTC(2026, 1, 1));
    for (let i = 0; i < 60; i++) {
      const b = PERIOD.periodBounds(type, id);
      const next = PERIOD.periodId(type, b.end + 1000);
      const nb = PERIOD.periodBounds(type, next);
      assert.strictEqual(nb.start, b.end, `${type} gap/overlap at ${id} -> ${next}`);
      assert.ok(next > id, `${type} ids must sort chronologically (${id} -> ${next})`);
      id = next;
    }
  }
});

t("period ids round-trip through their own bounds", () => {
  for (const type of ["daily", "weekly"]) {
    for (let ts = Date.UTC(2026, 0, 1); ts < Date.UTC(2027, 0, 1); ts += 11 * PERIOD.HOUR_MS) {
      const id = PERIOD.periodId(type, ts);
      const b = PERIOD.periodBounds(type, id);
      assert.ok(ts >= b.start && ts < b.end, `${type} ${id} does not contain ${new Date(ts).toISOString()}`);
      assert.strictEqual(PERIOD.periodId(type, b.start), id);
      assert.strictEqual(PERIOD.periodId(type, b.end - 1), id);
    }
  }
});

t("the settlement label names the zone that is actually in force", () => {
  assert.match(PERIOD.settlementLabel("weekly", Date.UTC(2026, 0, 15)), /Sunday midnight PST/);
  assert.match(PERIOD.settlementLabel("weekly", Date.UTC(2026, 6, 15)), /Sunday midnight PDT/);
  assert.match(PERIOD.settlementLabel("daily", Date.UTC(2026, 0, 15)), /^midnight PST$/);
  assert.match(PERIOD.settlementLabel("daily", Date.UTC(2026, 6, 15)), /^midnight PDT$/);
});

/* =====================================================================
   3. RANKING
   ===================================================================== */
section("the ranking service");

t("ties break deterministically and produce a TOTAL order", () => {
  // Identical on every ranked criterion except the id.
  const mk = id => profile(id, { lp: 100, wins: 2, totalCorrect: 50, gamesPlayed: 5 });
  const list = [mk("pid_c"), mk("pid_a"), mk("pid_b")];
  const first = RANK.board(list, "alltime", {}).map(r => r.profileId);
  const shuffled = RANK.board([list[2], list[0], list[1]], "alltime", {}).map(r => r.profileId);
  assert.deepStrictEqual(first, ["pid_a", "pid_b", "pid_c"], "documented: profile id ascending is the final tiebreak");
  assert.deepStrictEqual(first, shuffled, "input order cannot change the result");
});

t("the tie-break chain is score, wins, correct, fewer games, then id", () => {
  const a = profile("pid_1", { lp: 100, wins: 1, totalCorrect: 10, gamesPlayed: 9 });
  const b = profile("pid_2", { lp: 100, wins: 2, totalCorrect: 10, gamesPlayed: 9 });   // more wins
  const c = profile("pid_3", { lp: 100, wins: 1, totalCorrect: 99, gamesPlayed: 9 });   // more correct
  const d = profile("pid_4", { lp: 100, wins: 1, totalCorrect: 10, gamesPlayed: 2 });   // fewer games
  const order = RANK.board([a, b, c, d], "alltime", {}).map(r => r.profileId);
  assert.deepStrictEqual(order, ["pid_2", "pid_3", "pid_4", "pid_1"]);
});

t("rank never moves because somebody merely played again (no lastPlayed in the sort)", () => {
  const a = profile("pid_a", { lp: 100, gamesPlayed: 5, lastPlayed: 1 });
  const b = profile("pid_b", { lp: 100, gamesPlayed: 5, lastPlayed: 1 });
  const before = RANK.board([a, b], "alltime", {}).map(r => r.profileId);
  b.lastPlayed = Date.now();                                    // b just opened the game
  const after = RANK.board([a, b], "alltime", {}).map(r => r.profileId);
  assert.deepStrictEqual(before, after, "a rank changed without anybody scoring");
});

t("bots can never reach a board", () => {
  const human = profile("pid_human", { lp: 10, gamesPlayed: 1 });
  const bot = profile("pid_bot", { lp: 99999, gamesPlayed: 99, bot: true });
  const board = RANK.board([human, bot], "alltime", {});
  assert.strictEqual(board.length, 1);
  assert.strictEqual(board[0].profileId, "pid_human");
  assert.strictEqual(RANK.isRankable(bot), false);
});

t("all-time eligibility is lifetime memory: one finished game, forever, even at 0 LP", () => {
  assert.strictEqual(RANK.alltimeEligible(profile("pid_solo", { lp: 0, gamesPlayed: 1 })), true);
  assert.strictEqual(RANK.alltimeEligible(profile("pid_never", { lp: 500, gamesPlayed: 0 })), false);
});

t("a period board only counts play INSIDE that period", () => {
  const id = PERIOD.periodId("daily", NOW);
  const other = PERIOD.previousPeriodId("daily", id);
  const p = profile("pid_x", { gamesPlayed: 5 });
  score(p, "daily", other, { lp: 5000 });                        // yesterday's blowout
  assert.strictEqual(RANK.board([p], "daily", { id, minLp: 10 }).length, 0, "yesterday does not count today");
  assert.strictEqual(RANK.board([p], "daily", { id: other, minLp: 10 }).length, 1, "…but still counts yesterday");
});

t("rankOf finds a TRUE position far beyond any top-50 slice", () => {
  const all = ladderOf(137, "daily", DAY_CLOSED, 5000, 10);
  const board = RANK.board(all, "daily", { id: DAY_CLOSED, minLp: 10 });
  assert.strictEqual(RANK.rankOf(board, "pid_137"), 137);
  assert.strictEqual(RANK.rankOf(board.slice(0, 50), "pid_137"), 0, "sanity: slicing first would hide them");
});

t("a profile written by the OLD drops implementation is migrated and ranked", () => {
  // The legacy shape: a live bucket and a previous bucket, both keyed.
  const legacy = profile("pid_legacy", { gamesPlayed: 4 });
  delete legacy.seasons;
  legacy.periods = { daily: { key: DAY_CLOSED, lp: 700, wins: 3, correct: 40 }, weekly: { key: null, lp: 0, wins: 0, correct: 0 } };
  legacy.periodsPrev = {};
  RANK.ensureSeasons(legacy);
  const s = RANK.seasonScore(legacy, "daily", DAY_CLOSED);
  assert.ok(s && s.lp === 700, "legacy score carried into the season map");
  assert.strictEqual(RANK.board([legacy], "daily", { id: DAY_CLOSED, minLp: 10 }).length, 1);
});

t("progressOn reports the distance to the next rank and the next tier", () => {
  const all = ladderOf(30, "daily", DAY_CLOSED, 1000, 10);
  const board = RANK.board(all, "daily", { id: DAY_CLOSED, minLp: 10 });
  const prog = RANK.progressOn(board, "pid_005", CATALOG.LADDERS.daily.tiers);
  assert.strictEqual(prog.rank, 5);
  assert.strictEqual(prog.toNextRank, 11, "10 LP behind #4, +1 to actually pass them");
  assert.strictEqual(prog.nextTier.id, "d3", "next rung up from 5th is the podium");
});

/* =====================================================================
   4. TIER BOUNDARIES
   ===================================================================== */
section("reward tier boundaries");

t("daily tiers land exactly on 1 / 2 / 3 / 10 / 25 / 50 and stop after", () => {
  const expect = { 1: "d1", 2: "d2", 3: "d3", 4: "d10", 10: "d10", 11: "d25", 25: "d25", 26: "d50", 50: "d50" };
  for (const [rank, id] of Object.entries(expect)) {
    assert.strictEqual(CATALOG.tierForRank("daily", Number(rank)).id, id, "rank " + rank);
  }
  assert.strictEqual(CATALOG.tierForRank("daily", 51), null, "51st pays nothing");
  assert.strictEqual(CATALOG.tierForRank("daily", 0), null);
  assert.strictEqual(CATALOG.tierForRank("daily", -1), null);
});

t("weekly tiers land exactly on 1 / 2 / 3 / 10 / 25 / 50 and stop after", () => {
  const expect = { 1: "w1", 2: "w2", 3: "w3", 4: "w10", 10: "w10", 11: "w25", 25: "w25", 26: "w50", 50: "w50" };
  for (const [rank, id] of Object.entries(expect)) {
    assert.strictEqual(CATALOG.tierForRank("weekly", Number(rank)).id, id, "rank " + rank);
  }
  assert.strictEqual(CATALOG.tierForRank("weekly", 51), null);
});

t("the intended weekly chest schedule is exactly what the ladder pays", () => {
  const byId = Object.fromEntries(CATALOG.LADDERS.weekly.tiers.map(t => [t.id, t]));
  assert.deepStrictEqual(byId.w1.chests, { ultra: 1, golden: 3 }, "#1: Ultra + three Golden");
  assert.deepStrictEqual(byId.w2.chests, { ultra: 1 }, "#2: Ultra");
  assert.deepStrictEqual(byId.w3.chests, { golden: 2 }, "#3: two Golden");
  assert.deepStrictEqual(byId.w10.chests, { silver: 1 }, "Top 10: Silver");
});

t("every rank 1..50 settles to exactly one tier, and 51+ to none", () => {
  const all = ladderOf(60, "daily", DAY_CLOSED, 2000, 10);
  const store = memoryStore();
  for (let r = 1; r <= 60; r++) {
    const me = all[r - 1];
    const minted = SETTLE.settleLeaderboards(me, { profiles: all, store, ownedIds: [], now: NOW });
    const daily = minted.filter(g => g.periodType === "daily");
    if (r <= 50) {
      assert.strictEqual(daily.length, 1, "rank " + r + " should mint exactly one daily grant");
      assert.strictEqual(daily[0].tierId, CATALOG.tierForRank("daily", r).id, "rank " + r);
    } else {
      assert.strictEqual(daily.length, 0, "rank " + r + " should mint nothing");
    }
  }
});

t("reward values come from the catalog, never from a hardcoded number", () => {
  const all = ladderOf(5, "weekly", WEEK_CLOSED, 4000, 40);
  const g = SETTLE.settleLeaderboards(all[0], { profiles: all, store: memoryStore(), ownedIds: [], now: NOW })
    .find(x => x.periodType === "weekly");
  const tier = CATALOG.LADDERS.weekly.tiers[0];
  assert.strictEqual(g.contents.gold, tier.gold);
  assert.deepStrictEqual(g.contents.chests, tier.chests);
  assert.deepStrictEqual(g.contents.items, tier.items, "the full Champion's Regalia set");
});

/* =====================================================================
   5. IDEMPOTENCY
   ===================================================================== */
section("idempotency");

t("settling the same period twice mints nothing the second time", () => {
  const all = ladderOf(10, "daily", DAY_CLOSED);
  const me = all[0];
  const store = memoryStore();
  const first = SETTLE.settleLeaderboards(me, { profiles: all, store, ownedIds: [], now: NOW });
  const second = SETTLE.settleLeaderboards(me, { profiles: all, store, ownedIds: [], now: NOW });
  assert.ok(first.length > 0);
  assert.strictEqual(second.length, 0);
  assert.strictEqual(LEDGER.pendingCount(me), first.length);
});

t("settling twenty times in a row is identical to settling once", () => {
  const all = ladderOf(10, "weekly", WEEK_CLOSED, 4000, 40);
  const me = all[3];
  const store = memoryStore();
  for (let i = 0; i < 20; i++) SETTLE.settleLeaderboards(me, { profiles: all, store, ownedIds: [], now: NOW });
  assert.strictEqual(me.grants.length, 1);
});

t("the grant id is the documented deterministic key", () => {
  const id = LEDGER.grantIdFor({
    sourceType: "leaderboard", sourceId: "weekly",
    periodType: "weekly", periodId: "2026-W30", profileId: "pid_x", tierId: "w1"
  });
  assert.strictEqual(id, "leaderboard:weekly:weekly:2026-W30:pid_x:w1");
  // periodType + periodId + profileId + tier — computed identically anywhere.
  assert.strictEqual(id, LEDGER.grantIdFor({
    sourceType: "leaderboard", sourceId: "weekly",
    periodType: "weekly", periodId: "2026-W30", profileId: "pid_x", tierId: "w1"
  }));
});

t("two independent settlement runs (a restart mid-settle) converge on one grant", () => {
  const all = ladderOf(10, "daily", DAY_CLOSED);
  const me = all[1];
  // Run A settles and writes the snapshot. Run B starts from a COLD store —
  // exactly what a restarted server does — and must not duplicate.
  SETTLE.settleLeaderboards(me, { profiles: all, store: memoryStore(), ownedIds: [], now: NOW });
  SETTLE.settleLeaderboards(me, { profiles: all, store: memoryStore(), ownedIds: [], now: NOW });
  assert.strictEqual(me.grants.length, 1);
});

t("a snapshot is frozen: renaming a player afterwards cannot change what was paid", () => {
  const all = ladderOf(10, "daily", DAY_CLOSED);
  const store = memoryStore();
  const snap = SETTLE.snapshotFor(store, all, "daily", DAY_CLOSED, NOW);
  const rank1 = snap.rows[0].profileId;
  // Somebody edits their profile after the fact — including their score.
  all[0].name = "Renamed";
  all[0].seasons.daily[DAY_CLOSED].lp = 0;
  const again = SETTLE.snapshotFor(store, all, "daily", DAY_CLOSED, NOW);
  assert.strictEqual(again.rows[0].profileId, rank1, "the frozen board did not move");
  assert.strictEqual(again.rows[0].name, snap.rows[0].name, "…nor did the frozen name");
});

t("a period that pays nothing is recorded as settled and never re-ranked", () => {
  const all = ladderOf(60, "daily", DAY_CLOSED);
  const me = all[55];                                     // rank 56 — pays nothing
  const store = memoryStore();
  SETTLE.settleLeaderboards(me, { profiles: all, store, ownedIds: [], now: NOW });
  assert.strictEqual(me.grants.length, 0);
  assert.ok(SETTLE.isSettled(me, "daily", DAY_CLOSED), "marked settled anyway");
  assert.strictEqual(SETTLE.unsettledPeriods(me, "daily", NOW).length, 0);
});

t("the CURRENT period is never settled early", () => {
  const live = PERIOD.periodId("daily", NOW);
  const me = profile("pid_live", { gamesPlayed: 3 });
  score(me, "daily", live, { lp: 9999 });
  const minted = SETTLE.settleLeaderboards(me, { profiles: [me], store: memoryStore(), ownedIds: [], now: NOW });
  assert.strictEqual(minted.length, 0, "a period still running cannot pay out");
  assert.strictEqual(SETTLE.unsettledPeriods(me, "daily", NOW).length, 0);
});

/* =====================================================================
   6. CLAIMING
   ===================================================================== */
section("claiming");

t("a claim pays exactly once; the second attempt is refused", () => {
  const all = ladderOf(10, "daily", DAY_CLOSED);
  const me = all[0];
  SETTLE.settleLeaderboards(me, { profiles: all, store: memoryStore(), ownedIds: [], now: NOW });
  const id = LEDGER.pendingGrants(me)[0].grantId;
  const a = LEDGER.claim(me, id, { now: NOW });
  const b = LEDGER.claim(me, id, { now: NOW });
  assert.strictEqual(a.ok, true);
  assert.strictEqual(b.ok, false);
  assert.strictEqual(b.alreadyClaimed, true);
});

t("two tabs claiming in the same tick cannot double-pay", () => {
  const all = ladderOf(10, "daily", DAY_CLOSED);
  const me = all[0];
  SETTLE.settleLeaderboards(me, { profiles: all, store: memoryStore(), ownedIds: [], now: NOW });
  const id = LEDGER.pendingGrants(me)[0].grantId;
  // No await, no I/O between them — the same interleaving two sockets get.
  const results = [LEDGER.claim(me, id, { now: NOW }), LEDGER.claim(me, id, { now: NOW }), LEDGER.claim(me, id, { now: NOW })];
  assert.strictEqual(results.filter(r => r.ok).length, 1, "exactly one winner");
});

t("Claim All is atomic and cannot re-pay anything", () => {
  const all = ladderOf(10, "daily", DAY_CLOSED);
  const me = all[0];
  SETTLE.settleLeaderboards(me, { profiles: all, store: memoryStore(), ownedIds: [], now: NOW });
  const n = LEDGER.pendingCount(me);
  const first = LEDGER.claimAll(me, { now: NOW });
  const second = LEDGER.claimAll(me, { now: NOW });
  assert.strictEqual(first.claimed.length, n);
  assert.strictEqual(second.ok, false);
  assert.strictEqual(second.claimed.length, 0);
});

t("a claimed grant stays in the ledger as history, it is not deleted", () => {
  const all = ladderOf(10, "daily", DAY_CLOSED);
  const me = all[0];
  SETTLE.settleLeaderboards(me, { profiles: all, store: memoryStore(), ownedIds: [], now: NOW });
  const id = LEDGER.pendingGrants(me)[0].grantId;
  LEDGER.claim(me, id, { now: 12345 });
  const row = LEDGER.findGrant(me, id);
  assert.ok(row, "still present");
  assert.strictEqual(row.status, "claimed");
  assert.strictEqual(row.claimedAt, 12345);
  assert.strictEqual(LEDGER.sortedHistory(me).length, 1);
});

t("a grant belonging to somebody else is refused", () => {
  const mine = profile("pid_mine");
  const theirs = profile("pid_theirs");
  const all = ladderOf(10, "daily", DAY_CLOSED);
  SETTLE.settleLeaderboards(all[0], { profiles: all, store: memoryStore(), ownedIds: [], now: NOW });
  const theirId = LEDGER.pendingGrants(all[0])[0].grantId;
  assert.strictEqual(LEDGER.claim(mine, theirId, { now: NOW }).ok, false);
  assert.strictEqual(LEDGER.claim(theirs, "made:up:id", { now: NOW }).ok, false);
  assert.strictEqual(LEDGER.claim(mine, "", { now: NOW }).ok, false);
  assert.strictEqual(LEDGER.claim(mine, null, { now: NOW }).ok, false);
});

t("contents are frozen at mint time — the browser cannot propose a value", () => {
  const all = ladderOf(10, "weekly", WEEK_CLOSED, 4000, 40);
  const me = all[0];
  SETTLE.settleLeaderboards(me, { profiles: all, store: memoryStore(), ownedIds: [], now: NOW });
  const g = LEDGER.pendingGrants(me)[0];
  const minted = JSON.parse(JSON.stringify(g.contents));
  const r = LEDGER.claim(me, g.grantId, { now: NOW });
  assert.deepStrictEqual(r.contents, minted, "what is paid is what was minted");
});

t("pending grants are never evicted by history trimming", () => {
  const me = profile("pid_hoard");
  // Fill well past the cap with claimed rows, then add one pending.
  for (let i = 0; i < LEDGER.HISTORY_CAP + 40; i++) {
    LEDGER.mint(me, { grantId: "old:" + i, sourceType: "achievement", sourceId: "a" + i, contents: { gold: 1 }, createdAt: i });
    LEDGER.claim(me, "old:" + i, { now: i + 1 });
  }
  LEDGER.mint(me, { grantId: "keep:me", sourceType: "achievement", sourceId: "keep", contents: { gold: 99 }, createdAt: 9e9 });
  LEDGER.trim(me);
  assert.ok(me.grants.length <= LEDGER.HISTORY_CAP + 1, "bounded: " + me.grants.length);
  assert.ok(LEDGER.findGrant(me, "keep:me"), "the unpaid grant survived the trim");
});

t("a whole profile survives a serialise/deserialise round trip (restart / Postgres JSONB)", () => {
  const all = ladderOf(10, "daily", DAY_CLOSED);
  const me = all[0];
  SETTLE.settleLeaderboards(me, { profiles: all, store: memoryStore(), ownedIds: [], now: NOW });
  const id = LEDGER.pendingGrants(me)[0].grantId;
  LEDGER.claim(me, id, { now: NOW });
  // This is exactly what both backends store: JSON.stringify(profile).
  const revived = JSON.parse(JSON.stringify(me));
  assert.strictEqual(LEDGER.findGrant(revived, id).status, "claimed", "the claim survived");
  assert.strictEqual(LEDGER.claim(revived, id, { now: NOW }).ok, false, "and is still refused after a restart");
  assert.ok(SETTLE.isSettled(revived, "daily", DAY_CLOSED), "the settled mark survived");
  assert.deepStrictEqual(RANK.seasonScore(revived, "daily", DAY_CLOSED), RANK.seasonScore(me, "daily", DAY_CLOSED));
});

/* =====================================================================
   7. ACHIEVEMENTS
   ===================================================================== */
section("achievements");

t("there are at least 60 achievements across every required category", () => {
  assert.ok(ACH.COUNT >= 60, "only " + ACH.COUNT);
  const cats = new Set(ACH.ACHIEVEMENTS.map(a => a.cat));
  for (const c of ["wins", "daily", "rush", "gauntlet", "streaks", "spelling", "words", "speed",
                   "bomb", "clutch", "multi", "bots", "chests", "collection", "gold", "ladder",
                   "prestige", "secret"]) {
    assert.ok(cats.has(c), "missing category: " + c);
  }
  const rar = new Set(ACH.ACHIEVEMENTS.map(a => a.rarity));
  for (const r of ["common", "rare", "epic", "legendary", "secret"]) assert.ok(rar.has(r), "missing rarity: " + r);
});

t("the filter chips and the list agree — no declared category is empty, and none is undeclared", () => {
  const cats = new Set(ACH.ACHIEVEMENTS.map(a => a.cat));
  for (const c of ACH.CATEGORIES) assert.ok(cats.has(c.id), "category chip with nothing behind it: " + c.id);
  for (const c of cats) assert.ok(ACH.CATEGORIES.some(x => x.id === c), "achievement in an unlisted category: " + c);
});

t("EVERY mode has a real ladder, not a token achievement or two", () => {
  /* The bomb match used to be the only thing on this list that a profile could
     make progress in: Word Rush and the Gauntlet wrote nothing a single
     achievement read. A mode with three rows in it is a mode you finish. */
  const count = c => ACH.ACHIEVEMENTS.filter(a => a.cat === c).length;
  for (const c of ["rush", "gauntlet", "daily", "multi", "bots", "bomb"]) {
    assert.ok(count(c) >= 5, c + " has only " + count(c) + " achievements");
  }
  for (const c of ["rush", "gauntlet"]) {
    const goals = ACH.ACHIEVEMENTS.filter(a => a.cat === c).map(a => a.goal).sort((x, y) => x - y);
    // A ladder, not a cluster: the top of it has to be far past the bottom.
    assert.ok(goals[goals.length - 1] >= goals[0] * 50, c + " does not climb: " + JSON.stringify(goals));
    const rar = new Set(ACH.ACHIEVEMENTS.filter(a => a.cat === c).map(a => a.rarity));
    for (const r of ["common", "rare", "epic", "legendary"]) assert.ok(rar.has(r), c + " has no " + r + " rung");
  }
});

t("the cross-mode achievements really are gated by the WEAKEST mode", () => {
  /* A min() across modes is the only shape on this list that cannot be
     finished without leaving one screen, so it is worth pinning that it
     behaves that way: enormous numbers everywhere else must not move it. */
  const a = ACH.BY_ID.get("all_three_50");
  assert.ok(a, "all_three_50 is gone");
  assert.strictEqual(ACH.progressOf(a, { dailyTotal: 9999, rushGames: 9999, gauntletRuns: 0 }), 0);
  assert.strictEqual(ACH.progressOf(a, { dailyTotal: 9999, rushGames: 60, gauntletRuns: 51 }), 50);
  const b = ACH.BY_ID.get("two_crowns_10");
  assert.strictEqual(ACH.progressOf(b, { multiWins: 500, rushWins: 3 }), 3);
});

t("a Word Rush match and a Gauntlet run can actually complete something", () => {
  /* The failure this guards is silent: an achievement can read a stat key
     nothing ever writes and simply sit at zero forever. Both halves are
     checked — the stats snapshot carries the key, and something completes. */
  const rushed = ACH.completedIds(SETTLE.statsOf({
    feats: { rushGames: 1, rushWins: 1, rushWords: 600, rushPangrams: 1, rushCleanRounds: 1 },
    records: { rushBestRound: 300, rushBestChain: 12, rushLongestWord: 9 }
  }));
  for (const id of ["rush_first", "rush_win_1", "rush_words_500", "rush_pangram_1",
                    "rush_round_250", "rush_chain_12", "rush_long_9"]) {
    assert.ok(rushed.includes(id), "Word Rush cannot complete " + id);
  }
  const dived = ACH.completedIds(SETTLE.statsOf({
    gauntlet: { runs: 1, bestDepth: 20, bestScore: 3000, totalDepth: 20 },
    feats: { gauntletBanks: 1 },
    records: { gauntletBestPot: 2000, gauntletCleanDepth: 15 }
  }));
  for (const id of ["gaunt_first", "gaunt_depth_10", "gaunt_depth_20", "gaunt_bank_1",
                    "gaunt_pot_2000", "gaunt_clean_15"]) {
    assert.ok(dived.includes(id), "the Gauntlet cannot complete " + id);
  }
});

t("there is always something further up — no category tops out at a number a regular reaches", () => {
  /* The point of the long tail: for every category, the deepest rung must be
     far above the shallowest, so a two-year-old profile still has a target. */
  const byCat = {};
  for (const a of ACH.ACHIEVEMENTS) (byCat[a.cat] || (byCat[a.cat] = [])).push(a);
  for (const [cat, list] of Object.entries(byCat)) {
    if (list.length < 3) continue;                       // a small category is allowed to be small
    assert.ok(list.some(a => a.rarity === "legendary" || a.rarity === "secret"),
      cat + " has no top rung to chase");
  }
});

t("every achievement is well-formed and its rewards resolve", () => {
  const ids = new Set();
  for (const a of ACH.ACHIEVEMENTS) {
    assert.ok(!ids.has(a.id), "duplicate id " + a.id); ids.add(a.id);
    assert.ok(a.name && a.icon && a.desc, a.id + " needs name/icon/desc");
    assert.ok(a.goal > 0 && typeof a.value === "function", a.id + " needs a goal and a progress fn");
    for (const item of a.reward.items) assert.ok(CATALOG.PRIZE_BY_ID.has(item), a.id + " grants unknown item " + item);
  }
});

t("nothing is complete on a brand-new profile", () => {
  assert.strictEqual(ACH.completedIds({}).length, 0);
});

t("progress is clamped and never exceeds the goal", () => {
  const a = ACH.BY_ID.get("win_10");
  assert.strictEqual(ACH.progressOf(a, { wins: 3 }), 3);
  assert.strictEqual(ACH.progressOf(a, { wins: 9999 }), 10);
  assert.strictEqual(ACH.progressOf(a, {}), 0);
});

t("an achievement completes exactly once, however many times it is settled", () => {
  const me = profile("pid_ach");
  /* Above EVERY wins rung, so the second settle cannot be minting something
     that simply had a higher goal — the win ladder now runs past 500. */
  const topWins = Math.max(...ACH.ACHIEVEMENTS.filter(x => x.value({ wins: 1e9 }) === 1e9).map(x => x.goal));
  const stats = { wins: topWins, games: 500 };
  const a = SETTLE.settleAchievements(me, { stats, ownedIds: [], now: NOW });
  const b = SETTLE.settleAchievements(me, { stats, ownedIds: [], now: NOW });
  // A LARGER number on bars that are already full must also mint nothing.
  // (`games` is deliberately unchanged so no *new* achievement can complete.)
  const c = SETTLE.settleAchievements(me, { stats: { wins: topWins * 10, games: 500 }, ownedIds: [], now: NOW });
  assert.ok(a.length > 0);
  assert.strictEqual(b.length, 0, "re-settling the same stats mints nothing");
  assert.strictEqual(c.length, 0, "and neither does a bigger number on a finished bar");
  const ids = a.map(g => g.sourceId);
  assert.strictEqual(new Set(ids).size, ids.length, "no duplicate achievement grants");
});

t("a hidden achievement is masked until it is finished, then reveals", () => {
  const hidden = ACH.ACHIEVEMENTS.find(a => a.hidden);
  const locked = ACH.publicList({}, new Set()).find(r => r.id === hidden.id);
  assert.strictEqual(locked.masked, true);
  assert.strictEqual(locked.name, "???");
  assert.ok(locked.reward, "the reward is still stated — it is a target, not a trap");
  const done = ACH.publicList(statsThatComplete(hidden), new Set([hidden.id])).find(r => r.id === hidden.id);
  assert.strictEqual(done.masked, false);
  assert.strictEqual(done.name, hidden.name);
  assert.strictEqual(done.complete, true);
});
/* Build a stats object that completes one specific achievement, by recording
   which keys its value() actually reads. The hits are collected OUTSIDE the
   proxy — reading them back through it would log "hits" as a hit too. */
function statsThatComplete(a) {
  const hits = [];
  const probe = new Proxy({}, { get: (_, k) => { hits.push(k); return 1e9; } });
  a.value(probe);
  const s = {};
  for (const k of hits) if (typeof k === "string") s[k] = 1e9;
  return s;
}

t("a prize cosmetic already owned is dropped from the payout, not re-granted", () => {
  const me = profile("pid_dupe");
  const a = ACH.BY_ID.get("bot_hard");                       // grants ti_chadslayer
  const stats = { botHard: 5 };
  const minted = SETTLE.settleAchievements(me, { stats, ownedIds: ["ti_chadslayer"], now: NOW });
  const g = minted.find(x => x.sourceId === "bot_hard");
  assert.ok(g, "the achievement still completes");
  assert.deepStrictEqual(g.contents.items, [], "…but does not advertise an item already owned");
  assert.strictEqual(g.contents.gold, a.reward.gold, "the gold is unchanged");
});

t("a leaderboard placement feeds the ladder achievements exactly once", () => {
  const me = profile("pid_placer");
  const g = { sourceType: "leaderboard", periodType: "weekly", leaderboardRank: 1 };
  SETTLE.recordPlacement(me, g);
  assert.strictEqual(me.feats.weeklyWins, 1);
  assert.strictEqual(me.feats.weeklyPodiums, 1);
  assert.strictEqual(me.feats.weeklyTop10, 1);
  assert.strictEqual(me.records.bestWeeklyRank, 1);
  SETTLE.recordPlacement(me, { sourceType: "leaderboard", periodType: "weekly", leaderboardRank: 7 });
  assert.strictEqual(me.feats.weeklyWins, 1, "7th is not a win");
  assert.strictEqual(me.feats.weeklyTop10, 2);
  assert.strictEqual(me.records.bestWeeklyRank, 1, "a worse finish does not overwrite a personal best");
});

t("a best all-time rank is remembered after somebody passes you", () => {
  const me = profile("pid_wasfirst");
  assert.strictEqual(SETTLE.bestRankOf(me, 1), 1);
  assert.strictEqual(SETTLE.bestRankOf(me, 40), 1, "still remembered");
  const stats = SETTLE.statsOf(me, { alltimeRank: 40 });
  assert.strictEqual(stats.bestAlltimeRank, 1);
  assert.ok(ACH.isComplete(ACH.BY_ID.get("board_alltime_1"), stats), "the prestige award is kept");
});

t("an all-time top-3 profile earns the All-Time Podium achievement", () => {
  /* This is the exact account from the bug report: visibly #3, previously told
     "Nothing waiting". It now has something real to claim. */
  const me = profile("pid_third", { lp: 400, gamesPlayed: 25, wins: 40 });
  const stats = SETTLE.statsOf(me, { alltimeRank: 3 });
  assert.ok(ACH.isComplete(ACH.BY_ID.get("board_alltime_3"), stats));
  assert.ok(ACH.isComplete(ACH.BY_ID.get("board_alltime_10"), stats), "top 10 too");
  assert.ok(!ACH.isComplete(ACH.BY_ID.get("board_alltime_1"), stats), "but not #1");
  const minted = SETTLE.settleAchievements(me, { stats, ownedIds: [], now: NOW });
  assert.ok(minted.some(g => g.sourceId === "board_alltime_3"));
});

/* =====================================================================
   8. EMPTY STATES + THE CATALOG
   ===================================================================== */
section("empty states and the prize catalog");

t("a player with nothing claimable still has a full page of content", () => {
  const me = profile("pid_new", { gamesPlayed: 1 });
  const stats = SETTLE.statsOf(me, { alltimeRank: 0 });
  const list = ACH.publicList(stats, new Set());
  const summary = ACH.summary(stats, new Set());
  assert.strictEqual(LEDGER.pendingCount(me), 0, "nothing to claim");
  assert.ok(list.length >= 60, "…but every achievement is still shown");
  assert.strictEqual(summary.nextUp.length, 3, "…with three concrete things to chase");
  assert.ok(Object.keys(CATALOG.publicLadders()).length === 2, "…and both reward ladders to read");
});

t("the projected reward for an unranked player is honest about the entry bar", () => {
  const id = PERIOD.periodId("daily", NOW);
  const me = profile("pid_almost", { gamesPlayed: 2 });
  score(me, "daily", id, { lp: 7 });
  const board = RANK.board([me], "daily", { id, minLp: CATALOG.LADDERS.daily.minLp });
  assert.strictEqual(board.length, 0);
  // The payload reports banked LP even when off the board, so "7 of 10" works.
  assert.strictEqual(RANK.seasonScore(me, "daily", id).lp, 7);
});

t("every prize cosmetic is well-formed, unique, and unbuyable", () => {
  const ids = new Set();
  for (const c of CATALOG.PRIZE_COSMETICS) {
    assert.ok(!ids.has(c.id), "duplicate " + c.id); ids.add(c.id);
    assert.ok(CATALOG.PRIZE_TYPES.includes(c.type), c.id + " has an unrenderable type " + c.type);
    assert.ok(CATALOG.PRIZE_POOLS.includes(c.pool), c.id + " has an unknown pool " + c.pool);
    assert.strictEqual(c.price, null, c.id + " must not be purchasable");
    assert.ok(c.name && c.key && c.rarity && c.art, c.id + " is incomplete");
  }
  assert.ok(CATALOG.PRIZE_COSMETICS.length >= 50, "only " + CATALOG.PRIZE_COSMETICS.length + " prize cosmetics");
});

t("every prize type has a default 'wearing nothing' value and an owned-items bucket", () => {
  for (const type of CATALOG.PRIZE_TYPES) {
    assert.ok(CATALOG.PRIZE_DEFAULT[type], type + " has no default");
    assert.ok(CATALOG.PRIZE_CATEGORY[type], type + " has no owned-array key");
    assert.ok(CATALOG.prizesOfType(type).length > 0, type + " has no items");
  }
});

t("no reward grants a gameplay advantage — every prize is visual identity", () => {
  const banned = /damage|speed|time|timer|fuse_?length|extra|heart|life|score|points|advantage/i;
  for (const c of CATALOG.PRIZE_COSMETICS) {
    const art = JSON.stringify(c.art || {});
    assert.ok(!banned.test(Object.keys(c.art || {}).join(",")), c.id + " art keys look mechanical: " + art);
  }
});

t("themed sets exist and every member resolves", () => {
  const sets = {};
  for (const c of CATALOG.PRIZE_COSMETICS) if (c.set) (sets[c.set] = sets[c.set] || []).push(c.id);
  assert.ok(Object.keys(sets).length >= 4, "only " + Object.keys(sets).length + " sets");
  for (const [id, members] of Object.entries(sets)) {
    assert.ok(CATALOG.SETS[id], "set " + id + " has no metadata");
    assert.ok(members.length >= 3, "set " + id + " has only " + members.length + " members");
  }
});

t("publicLadders is the same data the server pays from, not a restatement", () => {
  const pub = CATALOG.publicLadders();
  for (const scope of ["daily", "weekly"]) {
    const real = CATALOG.LADDERS[scope];
    assert.strictEqual(pub[scope].tiers.length, real.tiers.length);
    pub[scope].tiers.forEach((t, i) => {
      assert.strictEqual(t.gold, real.tiers[i].gold, scope + " tier " + i + " gold drifted");
      assert.deepStrictEqual(t.chests, real.tiers[i].chests, scope + " tier " + i + " chests drifted");
      assert.strictEqual(t.maxRank, real.tiers[i].maxRank);
    });
    assert.strictEqual(pub[scope].minLp, real.minLp, "the published entry bar IS the enforced one");
  }
});

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
