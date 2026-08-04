"use strict";
/* =====================================================================
   SPELLBOMB — DAILY + WEEKLY GOALS

   Short, rotating objectives that pay coins and chests. They sit between the
   Daily Challenge (one puzzle a day) and achievements (lifetime ceilings you
   pass once a year): something to aim at in a single session, and something
   to come back to across a week.

   HOW PROGRESS IS MEASURED. Every stat the game keeps is a LIFETIME counter,
   so "play 12 matches this week" cannot read one directly. Instead the
   profile stores a BASELINE — a copy of the relevant counters taken the first
   time it is seen inside a period — and progress is `current - baseline`.
   When the period id changes, the baseline is retaken and progress restarts
   at zero. That means:

     · no per-period counters to keep in sync with the lifetime ones
     · nothing to reset on a cron; the rollover is just an id comparison
     · a player who first appears mid-week starts from that moment, which is
       the honest reading of "play 12 matches this week" for someone who
       was not here on Sunday

   Only MONOTONIC counters may be used. A goal on `bestStreak` or
   `accuracyPct` would be nonsense here — those go down as well as up, so a
   subtraction against a baseline is meaningless. GOAL_STATS is the allowed
   set and the tests pin it.

   WHICH GOALS APPEAR. Three per period, chosen from the pool by hashing the
   period id. Everyone sees the same three on the same day, they change when
   the period rolls over, and the choice is reproducible from the id alone —
   so the server, a test and the client all derive it rather than store it.

   PAYING OUT. A finished goal MINTS A GRANT into the same reward ledger that
   leaderboard placements and achievements use, keyed
   `goal:<goalId>:<periodType>:<periodId>:<profileId>`. The ledger's
   deterministic id is what makes this one-time, so — exactly like
   achievements — the checker can run on every profile read and can never pay
   twice, and a goal finished while offline is waiting when the player
   returns.

   NO GAMEPLAY ADVANTAGE, and nothing here grants a cosmetic: goals pay gold
   and chests only. Cosmetics stay tied to placing, achieving, or opening.
   ===================================================================== */

/* The only stats a goal may read: strictly non-decreasing lifetime counters. */
const GOAL_STATS = [
  "games", "wins", "correct", "dailyTotal", "hardWords", "fastAnswers",
  "passes", "survivals", "perfect", "chestsOpened", "clutch", "botHard",
  "multiWins", "eliminations"
];

const G = (id, scope, label, stat, goal, reward) => ({ id, scope, label, stat, goal, reward });

/* ---------------- the pool ----------------
   Labels say exactly what to do and nothing else — these render on a card
   next to a progress bar, where a joke costs a player the ability to see at a
   glance what is being asked. */
const GOALS = [
  /* daily — a session's worth each */
  G("d_play3",    "daily", "Play 3 matches",               "games",       3,  { gold: 400 }),
  G("d_win1",     "daily", "Win a match",                  "wins",        1,  { gold: 500 }),
  G("d_daily",    "daily", "Complete the Daily Challenge", "dailyTotal",  1,  { chests: { bronze: 1 } }),
  G("d_spell25",  "daily", "Spell 25 words correctly",     "correct",     25, { gold: 350 }),
  G("d_pass20",   "daily", "Pass the bomb 20 times",       "passes",      20, { gold: 300 }),
  G("d_fast10",   "daily", "Answer 10 words quickly",      "fastAnswers", 10, { gold: 450 }),
  G("d_hard5",    "daily", "Spell 5 hard words",           "hardWords",   5,  { gold: 500 }),
  G("d_survive3", "daily", "Survive 3 rounds",             "survivals",   3,  { chests: { bronze: 1 } }),

  /* weekly — a week's worth, paid accordingly */
  G("w_play12",   "weekly", "Play 12 matches",             "games",       12, { gold: 2500, chests: { bronze: 1 } }),
  G("w_win5",     "weekly", "Win 5 matches",               "wins",        5,  { chests: { silver: 1 } }),
  G("w_daily5",   "weekly", "Complete 5 Daily Challenges", "dailyTotal",  5,  { chests: { silver: 1 } }),
  G("w_spell200", "weekly", "Spell 200 words correctly",   "correct",     200,{ gold: 2000 }),
  G("w_hard30",   "weekly", "Spell 30 hard words",         "hardWords",   30, { gold: 2500, chests: { bronze: 1 } }),
  G("w_bot3",     "weekly", "Beat 3 hard bots",            "botHard",     3,  { chests: { bronze: 2 } }),
  G("w_clutch10", "weekly", "Survive 10 clutch moments",   "clutch",      10, { gold: 3000 }),
  G("w_chests5",  "weekly", "Open 5 chests",               "chestsOpened",5,  { gold: 1500 })
];

const BY_ID = new Map(GOALS.map(g => [g.id, g]));
const PER_PERIOD = 3;

/* ---------------- rotation ----------------
   A period id is a stable string ("2026-08-04", "2026-W32"), so the same
   string must always produce the same three goals — on the server, in a test,
   and on any client that recomputes it. FNV-1a over the id seeds a small
   xorshift, which is enough to shuffle a pool of eight and is deterministic
   across every JS engine (no Math.random, no locale, no Date). */
function hashOf(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}
function goalsFor(scope, periodId) {
  const pool = GOALS.filter(g => g.scope === scope);
  if (!periodId) return pool.slice(0, PER_PERIOD);
  let s = hashOf(scope + ":" + periodId) || 1;
  const rng = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  const arr = pool.slice();
  for (let i = arr.length - 1; i > 0; i--) {          // Fisher-Yates
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr.slice(0, PER_PERIOD);
}

/* ---------------- baselines ----------------
   `state` lives on the profile as { daily: {periodId, base}, weekly: {...} }.
   Retaken whenever the period id moves, which is the whole rollover. */
function ensureState(profile, scope, periodId, stats) {
  if (!profile.goalState || typeof profile.goalState !== "object") profile.goalState = {};
  const cur = profile.goalState[scope];
  if (!cur || cur.periodId !== periodId) {
    const base = {};
    for (const k of GOAL_STATS) base[k] = num(stats[k]);
    profile.goalState[scope] = { periodId, base };
    return profile.goalState[scope];
  }
  // An older profile may predate a stat being added to GOAL_STATS; fill it in
  // at the CURRENT value so the goal starts from now rather than crediting
  // the player's entire history to this period.
  for (const k of GOAL_STATS) if (typeof cur.base[k] !== "number") cur.base[k] = num(stats[k]);
  return cur;
}
const num = v => (typeof v === "number" && isFinite(v) ? Math.max(0, Math.floor(v)) : 0);

/** Progress on one goal, clamped to its target. */
function progressOf(goal, base, stats) {
  const gained = num(stats[goal.stat]) - num(base[goal.stat]);
  return Math.max(0, Math.min(goal.goal, gained));
}

/* The three goals for a period, with live progress. Pure — no mutation, so
   the client payload and the settlement path read the same function. */
function listFor(scope, periodId, base, stats) {
  return goalsFor(scope, periodId).map(g => {
    const have = progressOf(g, base, stats);
    return {
      id: g.id, scope: g.scope, label: g.label, goal: g.goal,
      progress: have, complete: have >= g.goal,
      reward: { gold: g.reward.gold || 0, chests: { ...(g.reward.chests || {}) } }
    };
  });
}

module.exports = { GOALS, BY_ID, GOAL_STATS, PER_PERIOD, hashOf, goalsFor, ensureState, progressOf, listFor };
