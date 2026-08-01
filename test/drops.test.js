"use strict";
/* =====================================================================
   SPELLBOMB — leaderboard reward drops.

   The three properties this file exists to prove:

     AUTHORITATIVE  rank comes from LP the server granted; a client can send
                    nothing but a drop id.
     STABLE         a finished period's board is frozen, so settling it late
                    yields the same answer as settling it on the stroke of
                    midnight.
     EXACTLY ONCE   no ordering of claims, reconnects, duplicate sockets or
                    concurrent sweeps can pay a drop twice.
   ===================================================================== */
const assert = require("assert");
const DROPS = require("../lib/drops.js");
const ECON = require("../lib/economy.js");
const RULES = require("../lib/rules.js");

let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); pass++; console.log("  ✅ " + name); }
  catch (e) { fail++; console.log("  ❌ " + name + "\n     " + e.message); }
}

/* A minimal profile of the shape the server stores. */
function mkProfile(id, name = id) {
  return DROPS.ensureDropState({
    id, name, lp: 0, coins: 0, wins: 0, gamesPlayed: 0, lastPlayed: 0,
    equipped: { avatar: "av_bomb_bob" }, chests: {}
  });
}
const KEYS = (d, w) => ({ daily: d, weekly: w });
const boardOf = list => (kind, periodKey) =>
  DROPS.periodBoard(list, kind, periodKey, { minLp: ECON.LEADERBOARD_DROPS[kind].minLp });

console.log("\n— periods —");

t("week keys are stable, Monday-anchored, and survive the year boundary", () => {
  // A plain week-of-year number collides every January; the ISO year+week does not.
  assert.strictEqual(RULES.weekKey(Date.parse("2026-08-03T08:30:00Z")), "2026-W32");
  assert.strictEqual(RULES.weekKey(Date.parse("2026-08-04T00:00:00Z")), "2026-W32", "same week later in the day");
  assert.notStrictEqual(RULES.weekKey(Date.parse("2026-08-01T20:00:00Z")),
                        RULES.weekKey(Date.parse("2026-08-03T08:30:00Z")), "a Monday starts a new week");
  assert.strictEqual(RULES.weekKey(Date.parse("2025-12-29T12:00:00Z")), "2026-W01",
    "the last Monday of December belongs to the next ISO year");
  // Lexicographic sort == chronological sort, which the ledger trim relies on.
  const keys = ["2026-W01", "2026-W02", "2026-W10", "2027-W01"];
  assert.deepStrictEqual([...keys].sort(), keys);
});

t("a week never splits a day, and both reset on the same line", () => {
  const t0 = Date.parse("2026-08-05T09:00:00Z");
  assert.ok(RULES.msToNextDailyReset(t0) > 0);
  assert.ok(RULES.msToNextWeeklyReset(t0) > 0);
  assert.ok(RULES.msToNextWeeklyReset(t0) >= RULES.msToNextDailyReset(t0),
    "the week can never end before the day it contains");
  // Crossing the daily line must also be the moment a week could roll.
  const beforeLine = Date.parse("2026-08-10T07:59:00Z");
  const afterLine = Date.parse("2026-08-10T08:01:00Z");
  assert.notStrictEqual(RULES.dayKey(beforeLine), RULES.dayKey(afterLine));
  assert.notStrictEqual(RULES.weekKey(beforeLine), RULES.weekKey(afterLine));
});

console.log("\n— accrual —");

t("LP accrues to the live bucket and rolls over cleanly", () => {
  const p = mkProfile("p1");
  DROPS.accrue(p, { lp: 25, win: true, correct: 9 }, KEYS("2026-08-01", "2026-W31"));
  assert.strictEqual(p.periods.daily.lp, 25);
  assert.strictEqual(p.periods.weekly.lp, 25);
  assert.strictEqual(p.periods.daily.wins, 1);
  // Next day, same week: the day resets, the week keeps accumulating.
  DROPS.accrue(p, { lp: 15, win: false, correct: 4 }, KEYS("2026-08-02", "2026-W31"));
  assert.strictEqual(p.periods.daily.lp, 15, "a new day starts from zero");
  assert.strictEqual(p.periods.weekly.lp, 40, "the week keeps running");
  assert.strictEqual(p.periodsPrev.daily.lp, 25, "yesterday is archived, not lost");
});

t("an idle profile archives correctly the moment it is touched again", () => {
  const p = mkProfile("p2");
  DROPS.accrue(p, { lp: 40 }, KEYS("2026-08-01", "2026-W31"));
  // …a fortnight passes with no activity at all…
  DROPS.accrue(p, { lp: 5 }, KEYS("2026-08-15", "2026-W33"));
  assert.strictEqual(p.periodsPrev.daily.key, "2026-08-01");
  assert.strictEqual(p.periodsPrev.daily.lp, 40);
  assert.strictEqual(p.periods.daily.lp, 5);
});

t("a period score is readable from either the live bucket or history", () => {
  const p = mkProfile("p3");
  DROPS.accrue(p, { lp: 30 }, KEYS("2026-08-01", "2026-W31"));
  assert.strictEqual(DROPS.scoreFor(p, "daily", "2026-08-01").lp, 30, "live");
  DROPS.accrue(p, { lp: 7 }, KEYS("2026-08-02", "2026-W31"));
  assert.strictEqual(DROPS.scoreFor(p, "daily", "2026-08-01").lp, 30, "archived");
  assert.strictEqual(DROPS.scoreFor(p, "daily", "1999-01-01"), null, "unknown period");
});

console.log("\n— ranking —");

t("the board ranks by period LP, not lifetime LP", () => {
  const veteran = mkProfile("vet", "Veteran"); veteran.lp = 99999;   // huge lifetime total
  const newbie = mkProfile("new", "Newbie");
  DROPS.accrue(veteran, { lp: 10 }, KEYS("D", "W"));
  DROPS.accrue(newbie, { lp: 80 }, KEYS("D", "W"));
  const board = DROPS.periodBoard([veteran, newbie], "daily", "D", { minLp: 0 });
  assert.strictEqual(board[0].id, "new", "today's board is winnable by anyone who shows up today");
  assert.strictEqual(board[1].id, "vet");
});

t("minLp keeps a dead day from paying a Champion chest to a single straggler", () => {
  const p = mkProfile("solo");
  DROPS.accrue(p, { lp: 3 }, KEYS("D", "W"));
  const cfg = ECON.LEADERBOARD_DROPS.daily;
  assert.ok(cfg.minLp > 3);
  assert.strictEqual(DROPS.periodBoard([p], "daily", "D", { minLp: cfg.minLp }).length, 0);
  DROPS.accrue(p, { lp: 50 }, KEYS("D", "W"));
  assert.strictEqual(DROPS.periodBoard([p], "daily", "D", { minLp: cfg.minLp }).length, 1);
});

t("ties break deterministically and identically on repeat calls", () => {
  const a = mkProfile("a"), b = mkProfile("b"), c = mkProfile("c");
  DROPS.accrue(a, { lp: 50, win: true }, KEYS("D", "W"));
  DROPS.accrue(b, { lp: 50, win: false, correct: 20 }, KEYS("D", "W"));
  DROPS.accrue(c, { lp: 50, win: false, correct: 5 }, KEYS("D", "W"));
  const once = DROPS.periodBoard([a, b, c], "daily", "D", {}).map(r => r.id);
  const twice = DROPS.periodBoard([c, b, a], "daily", "D", {}).map(r => r.id);
  assert.deepStrictEqual(once, ["a", "b", "c"], "wins then correct-words break the tie");
  assert.deepStrictEqual(once, twice, "input order must not change the result");
});

console.log("\n— minting & stability —");

t("settling a finished period late gives the same answer as settling it on time", () => {
  // This is what makes lazy, on-demand finalisation safe: nothing can be added
  // to a past period, so its board is frozen the moment the period ends.
  const players = [];
  for (let i = 0; i < 8; i++) {
    const p = mkProfile("pl" + i, "P" + i);
    DROPS.accrue(p, { lp: 100 - i * 10 }, KEYS("2026-08-01", "2026-W31"));
    players.push(p);
  }
  const onTime = DROPS.periodBoard(players, "daily", "2026-08-01", {}).map(r => r.id);
  // Everyone plays again a week later — new buckets, past period untouched.
  players.forEach(p => DROPS.accrue(p, { lp: 999 }, KEYS("2026-08-08", "2026-W32")));
  const late = DROPS.periodBoard(players, "daily", "2026-08-01", {}).map(r => r.id);
  assert.deepStrictEqual(late, onTime, "the frozen board drifted");
});

t("finalising mints exactly the reward the table says, for the right rank", () => {
  const players = [];
  for (let i = 0; i < 5; i++) {
    const p = mkProfile("f" + i, "F" + i);
    DROPS.accrue(p, { lp: 500 - i * 50 }, KEYS("2026-08-01", "2026-W31"));
    players.push(p);
  }
  const keys = KEYS("2026-08-02", "2026-W31");
  const winner = players[0];
  const minted = DROPS.finalizeFor(winner, { keys, boardFor: boardOf(players), now: 1 });
  const daily = minted.find(d => d.kind === "daily");
  assert.ok(daily, "the day's champion was minted a drop");
  assert.strictEqual(daily.rank, 1);
  const expected = ECON.dropForRank("daily", 1);
  assert.strictEqual(daily.gold, expected.gold);
  assert.strictEqual(daily.chest, expected.chest);
  assert.strictEqual(minted.filter(d => d.kind === "weekly").length, 0,
    "the week has NOT ended yet, so nothing weekly is minted");
});

t("a player who competed but did not place is settled shut, not left pending", () => {
  const players = [];
  for (let i = 0; i < 60; i++) {
    const p = mkProfile("m" + i, "M" + i);
    DROPS.accrue(p, { lp: 1000 - i }, KEYS("2026-08-01", "2026-W31"));
    players.push(p);
  }
  const last = players[59];                             // rank 60 — outside the top 50
  const minted = DROPS.finalizeFor(last, { keys: KEYS("2026-08-02", "2026-W31"), boardFor: boardOf(players), now: 1 });
  assert.strictEqual(minted.length, 0, "no drop for an unplaced finish");
  assert.strictEqual(last.pendingDrops.length, 0, "and nothing left dangling");
  const id = DROPS.dropId("daily", "2026-08-01", last.id);
  assert.ok(id in last.dropLedger, "the period is closed so it is not re-checked forever");
});

t("finalising repeatedly is idempotent — no duplicate drops, ever", () => {
  const p = mkProfile("idem");
  DROPS.accrue(p, { lp: 500 }, KEYS("2026-08-01", "2026-W31"));
  const keys = KEYS("2026-08-02", "2026-W31");
  const board = boardOf([p]);
  const first = DROPS.finalizeFor(p, { keys, boardFor: board, now: 1 });
  assert.strictEqual(first.length, 1);
  for (let i = 0; i < 25; i++) DROPS.finalizeFor(p, { keys, boardFor: board, now: 1 });
  assert.strictEqual(p.pendingDrops.length, 1, "settling 25 more times minted duplicates");
});

console.log("\n— claiming: exactly once —");

t("a drop pays once and only once, however many times it is claimed", () => {
  const p = mkProfile("c1");
  DROPS.accrue(p, { lp: 500 }, KEYS("2026-08-01", "2026-W31"));
  DROPS.finalizeFor(p, { keys: KEYS("2026-08-02", "2026-W31"), boardFor: boardOf([p]), now: 1 });
  const id = p.pendingDrops[0].id;
  const first = DROPS.claim(p, id, { now: 2 });
  assert.ok(first.ok, "the first claim pays");
  for (let i = 0; i < 20; i++) {
    const again = DROPS.claim(p, id, { now: 2 });
    assert.strictEqual(again.ok, false, "claim #" + (i + 2) + " paid a second time");
  }
  assert.strictEqual(p.pendingDrops.length, 0);
});

t("claim all is atomic and cannot be double-swept", () => {
  const p = mkProfile("c2");
  DROPS.accrue(p, { lp: 500 }, KEYS("2026-08-01", "2026-W31"));
  DROPS.finalizeFor(p, { keys: KEYS("2026-08-02", "2026-W32"), boardFor: boardOf([p]), now: 1 });
  const waiting = p.pendingDrops.length;
  assert.ok(waiting >= 2, "both a daily and a weekly drop are waiting (got " + waiting + ")");
  const r1 = DROPS.claimAll(p, { now: 2 });
  assert.strictEqual(r1.claimed.length, waiting);
  assert.ok(r1.totals.gold > 0);
  const r2 = DROPS.claimAll(p, { now: 2 });
  assert.strictEqual(r2.ok, false, "the second sweep paid again");
  assert.strictEqual(r2.claimed.length, 0);
});

t("interleaving claim and claim-all cannot double-pay", () => {
  const p = mkProfile("c3");
  DROPS.accrue(p, { lp: 500 }, KEYS("2026-08-01", "2026-W31"));
  DROPS.finalizeFor(p, { keys: KEYS("2026-08-02", "2026-W32"), boardFor: boardOf([p]), now: 1 });
  const ids = p.pendingDrops.map(d => d.id);
  const paid = [];
  const one = DROPS.claim(p, ids[0], { now: 2 });
  if (one.ok) paid.push(one.drop.id);
  const rest = DROPS.claimAll(p, { now: 2 });
  paid.push(...rest.claimed.map(d => d.id));
  // Every id paid at most once, and every id paid exactly once overall.
  assert.strictEqual(new Set(paid).size, paid.length, "an id paid twice: " + paid.join(", "));
  assert.deepStrictEqual([...paid].sort(), [...ids].sort(), "not every earned drop was paid");
});

t("a garbage or forged id is refused without side effects", () => {
  const p = mkProfile("c4");
  DROPS.accrue(p, { lp: 500 }, KEYS("2026-08-01", "2026-W31"));
  DROPS.finalizeFor(p, { keys: KEYS("2026-08-02", "2026-W31"), boardFor: boardOf([p]), now: 1 });
  const before = JSON.stringify(p.pendingDrops);
  for (const bad of ["", null, undefined, 42, {}, [], "daily:9999-01-01:c4", "daily:2026-08-01:someone-else",
                     "__proto__", "constructor"]) {
    const r = DROPS.claim(p, bad, { now: 2 });
    assert.strictEqual(r.ok, false, "accepted a forged id: " + String(bad));
  }
  assert.strictEqual(JSON.stringify(p.pendingDrops), before, "a refused claim mutated state");
});

t("claiming another player's drop id is impossible — the id embeds the owner", () => {
  const a = mkProfile("owner"), b = mkProfile("thief");
  DROPS.accrue(a, { lp: 500 }, KEYS("2026-08-01", "2026-W31"));
  DROPS.finalizeFor(a, { keys: KEYS("2026-08-02", "2026-W31"), boardFor: boardOf([a, b]), now: 1 });
  const victimId = a.pendingDrops[0].id;
  const r = DROPS.claim(b, victimId, { now: 2 });
  assert.strictEqual(r.ok, false, "another profile's drop was claimable");
  assert.strictEqual(a.pendingDrops.length, 1, "and the owner's drop is untouched");
});

console.log("\n— housekeeping —");

t("pending drops are capped, evicting the stalest first", () => {
  const p = mkProfile("cap");
  for (let i = 0; i < DROPS.MAX_PENDING_DROPS + 6; i++) {
    p.pendingDrops.push({ id: "daily:2026-01-" + String(i + 1).padStart(2, "0") + ":cap", kind: "daily", gold: 1 });
  }
  DROPS.mintDrop(p, { kind: "daily", periodKey: "2026-12-31", rank: 1, now: 1 });
  assert.strictEqual(p.pendingDrops.length, DROPS.MAX_PENDING_DROPS);
  assert.ok(p.pendingDrops.some(d => d.periodKey === "2026-12-31"), "the newest reward survived");
  assert.ok(!p.pendingDrops.some(d => d.id.includes("2026-01-01")), "the stalest was evicted");
});

t("the ledger is trimmed but never forgets a recent claim", () => {
  const p = mkProfile("led");
  for (let i = 0; i < DROPS.LEDGER_CAP + 50; i++) p.dropLedger["daily:2026-" + String(i).padStart(5, "0") + ":led"] = 1;
  const recent = "daily:2026-99999:led";
  p.dropLedger[recent] = 1;
  DROPS.trimLedger(p);
  assert.ok(Object.keys(p.dropLedger).length <= DROPS.LEDGER_CAP);
  assert.ok(p.dropLedger[recent], "the most recent claim was trimmed away");
});

t("the client payload never leaks the ledger or other players' scores", () => {
  const p = mkProfile("pub");
  DROPS.accrue(p, { lp: 500 }, KEYS("2026-08-01", "2026-W31"));
  DROPS.finalizeFor(p, { keys: KEYS("2026-08-02", "2026-W31"), boardFor: boardOf([p]), now: 1 });
  const pub = DROPS.publicDrops(p);
  assert.ok(pub.length >= 1);
  for (const d of pub) {
    assert.ok(!("claimed" in d), "internal claim flag leaked");
    assert.ok(!("mintedAt" in d), "internal timestamp leaked");
    for (const k of Object.keys(d))
      assert.ok(["id", "kind", "periodKey", "rank", "gold", "chest", "label", "badge"].includes(k),
        "unexpected field on the wire: " + k);
  }
});

t("every reward a drop can pay exists in the real catalog", () => {
  for (const kind of DROPS.KINDS) {
    const cfg = ECON.LEADERBOARD_DROPS[kind];
    assert.ok(cfg.tiers.length, kind + " has no reward tiers");
    let lastRank = 0;
    for (const tier of cfg.tiers) {
      assert.ok(tier.maxRank > lastRank, kind + ": tiers must ascend (" + tier.maxRank + " after " + lastRank + ")");
      lastRank = tier.maxRank;
      assert.ok(tier.gold > 0, kind + " rank<=" + tier.maxRank + " pays no gold");
      if (tier.chest) assert.ok(ECON.CHESTS[tier.chest], kind + " pays an unknown chest: " + tier.chest);
      assert.ok(tier.label && tier.badge, kind + " tier is missing its label/badge");
    }
    assert.strictEqual(lastRank, cfg.maxRanked, kind + ": the last tier must cover exactly maxRanked");
    assert.strictEqual(ECON.dropForRank(kind, cfg.maxRanked + 1), null, kind + " pays past its own cap");
    assert.strictEqual(ECON.dropForRank(kind, 0), null, kind + " pays for rank 0");
  }
});

t("better finishes always pay at least as well as worse ones", () => {
  for (const kind of DROPS.KINDS) {
    let prevGold = Infinity;
    for (let rank = 1; rank <= ECON.LEADERBOARD_DROPS[kind].maxRanked; rank++) {
      const d = ECON.dropForRank(kind, rank);
      assert.ok(d, kind + " has a hole at rank " + rank);
      assert.ok(d.gold <= prevGold, kind + ": rank " + rank + " pays MORE than a better finish");
      prevGold = d.gold;
    }
  }
});

t("a weekly finish is worth more than the same daily finish", () => {
  for (const rank of [1, 3, 10, 25, 50]) {
    const d = ECON.dropForRank("daily", rank), w = ECON.dropForRank("weekly", rank);
    assert.ok(w.gold > d.gold, "weekly rank " + rank + " must beat daily rank " + rank);
  }
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
