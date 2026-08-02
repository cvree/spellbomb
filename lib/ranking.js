"use strict";
/* =====================================================================
   SPELLBOMB — THE RANKING SERVICE (one implementation, three scopes)

   WHY THIS FILE EXISTS

   The game used to rank players in two places that did not agree:

     · lib/rules.sortLeaderboard()  ranked LIFETIME lp  — what the Leaderboard
       page and the header badge showed.
     · lib/drops.periodBoard()      ranked PER-PERIOD lp — what Reward Drops
       used to decide who got paid.

   Neither page said which board it was, so an account sitting visibly at #3
   on the Leaderboard opened Reward Drops and was told "Nothing waiting" —
   correctly, by a completely different board, with no way to tell. Worse, the
   two comparators broke ties in OPPOSITE directions (rules.js put the most
   recent player first, drops.js the earliest), so the same three tied players
   were ordered differently depending on which screen you were looking at.

   Everything that ranks anything now calls this module. There is exactly one
   projection, one comparator and one eligibility rule per scope, and the SAME
   board object is used to render a page and to pay a reward — the display can
   no longer disagree with the payout, because there is nothing to disagree
   with.

   IDENTITY IS THE PROFILE ID. Never the display name (two players may share
   one), never a socket id (it changes every reconnect), never a cached UI row.
   Every function here keys off `profile.id` and nothing else.

   THE THREE SCOPES

     alltime  every profile that has ever finished a game, by lifetime LP.
              This is the board the Leaderboard page and the header rank
              badge show. It never resets.
     daily    LP earned inside one daily period (see lib/period.js).
     weekly   LP earned inside one weekly period.

   TIE-BREAKING (deterministic, total, and clock-free)

     1. score        desc   — LP, the thing being ranked
     2. wins         desc   — more wins for the same LP ranks higher
     3. correct      desc   — more words spelled correctly
     4. games        asc    — the same result in fewer games is the better run
     5. profileId    asc    — the final tiebreak; guarantees a TOTAL order

   Step 5 is what makes ranks reproducible: any two profiles have different
   ids, so the comparator never returns 0 for distinct players and the same
   inputs always produce the same board. Note what is NOT in the list —
   `lastPlayed`. Ranking on it (as the all-time board used to) meant your rank
   could change because somebody else merely opened the game, without a single
   point being scored by anyone.

   BOTS ARE NOT PLAYERS. Bots have no profile (see server.js: "bots have no
   profile and earn no progression"), so they cannot reach these boards at
   all. `isRankable` re-asserts that as a hard guard rather than trusting the
   absence, so a future bot-profile experiment can never quietly appear on a
   leaderboard or take a human's reward.

   PURE. Nothing here reads the clock or touches storage. Period ids are
   always passed in by the caller, so tests can rank any instant in history.
   ===================================================================== */

const PERIOD = require("./period.js");

const SCOPES = ["alltime", "daily", "weekly"];
const PERIOD_SCOPES = ["daily", "weekly"];
/* How many finished periods of per-period score a profile keeps. Enough that
   a player who vanishes for a fortnight still settles everything they earned,
   bounded so a profile document cannot grow forever. */
const SEASON_HISTORY = 40;

/* ---------------- per-period score storage ----------------

   profile.seasons = {
     daily:  { "2026-08-02": { lp, wins, correct, games, firstAt, lastAt } },
     weekly: { "2026-W31":   { … } }
   }

   A MAP of periods, not the live+previous PAIR the old drops.js kept. That
   pair is why a player who placed on Monday and next opened the game on
   Thursday lost Monday's reward: the record had already been overwritten
   twice by the time anything looked at it. */
function emptySeason() { return { lp: 0, wins: 0, correct: 0, games: 0, firstAt: 0, lastAt: 0 }; }

function ensureSeasons(profile) {
  if (!profile) return profile;
  if (!profile.seasons || typeof profile.seasons !== "object") profile.seasons = {};
  for (const type of PERIOD_SCOPES) {
    if (!profile.seasons[type] || typeof profile.seasons[type] !== "object") profile.seasons[type] = {};
  }
  migrateLegacySeasons(profile);
  return profile;
}

/* Carry a profile written by the FIRST drops implementation into the map
   shape. Purely additive: it reads the two legacy buckets, writes them into
   `seasons` if that period is not already recorded, and leaves every existing
   field (lp, coins, chests, inventory, streak) untouched. Running twice is a
   no-op, so it is safe on every profile read. */
function migrateLegacySeasons(profile) {
  const carry = (bucket) => {
    if (!bucket || typeof bucket !== "object") return;
    for (const type of PERIOD_SCOPES) {
      const b = bucket[type];
      if (!b || typeof b.key !== "string" || !b.key) continue;
      const store = profile.seasons[type];
      if (store[b.key]) continue;
      if (!(b.lp > 0 || b.wins > 0 || b.correct > 0)) continue;
      store[b.key] = { lp: b.lp || 0, wins: b.wins || 0, correct: b.correct || 0,
                       games: b.wins || 0, firstAt: 0, lastAt: profile.lastPlayed || 0 };
    }
  };
  carry(profile.periods);
  carry(profile.periodsPrev);
}

/** Trim each period store back to SEASON_HISTORY, oldest first. Ids sort
    chronologically (that is a documented property of lib/period.js), so a
    plain lexical sort is a chronological one. */
function trimSeasons(profile) {
  for (const type of PERIOD_SCOPES) {
    const store = profile.seasons[type];
    const keys = Object.keys(store).sort();
    for (const k of keys.slice(0, Math.max(0, keys.length - SEASON_HISTORY))) delete store[k];
  }
}

/* Record a result the SERVER has already decided to grant. Never called with
   a client-supplied number — the caller passes the same `lp` it just added to
   the lifetime total, so the two can never drift.

   `ids` is { daily, weekly } from lib/period.js, resolved from the server
   clock at the moment the match ended. */
function accrue(profile, { lp = 0, win = false, correct = 0, games = 1 } = {}, ids, now = 0) {
  ensureSeasons(profile);
  for (const type of PERIOD_SCOPES) {
    const id = ids && ids[type];
    if (!id) continue;
    const store = profile.seasons[type];
    const s = store[id] || (store[id] = emptySeason());
    s.lp += Math.max(0, lp);
    if (win) s.wins += 1;
    s.correct += Math.max(0, correct);
    s.games += Math.max(0, games);
    if (!s.firstAt) s.firstAt = now;
    s.lastAt = now;
  }
  trimSeasons(profile);
  return profile;
}

/** This profile's record for one period, or null if it did not play then. */
function seasonScore(profile, type, id) {
  if (!profile || !profile.seasons || !profile.seasons[type]) return null;
  return profile.seasons[type][id] || null;
}

/** Every period id this profile has a record of, oldest first. */
function recordedPeriods(profile, type) {
  if (!profile || !profile.seasons || !profile.seasons[type]) return [];
  return Object.keys(profile.seasons[type]).sort();
}

/* ---------------- eligibility ----------------

   ONE predicate per scope, used for BOTH the board a player sees and the
   board a reward is paid from. The old code filtered the displayed board with
   `minLp: 0` and the paying board with `minLp: cfg.minLp`, which is why the
   page could tell a player with 0 LP that they were #1 and then pay them
   nothing. There is now no second filter to get out of step. */

/** A profile that may appear on ANY board. Bots (which have no profile) and
    malformed records are rejected here, once, for every scope. */
function isRankable(profile) {
  return !!profile && typeof profile.id === "string" && !!profile.id && profile.bot !== true;
}

/** Lifetime memory: anyone who has ever finished a game stays on the all-time
    board forever, including solo-only players whose practice games award 0 LP.
    Ranking on `lp > 0` (the original rule) made those players permanently
    invisible. */
function alltimeEligible(profile) {
  return isRankable(profile) && (profile.gamesPlayed || 0) > 0;
}

/** Period boards need an actual result inside that period. `minLp` comes from
    the reward config so the entry bar and the payout bar are the same number. */
function periodEligible(profile, type, id, { minLp = 0, minGames = 1 } = {}) {
  if (!isRankable(profile)) return false;
  const s = seasonScore(profile, type, id);
  return !!s && (s.games || 0) >= minGames && (s.lp || 0) >= minLp;
}

/* ---------------- projection + comparator ---------------- */

/* One row shape for every scope, so a caller never has to know which board it
   is holding. `score` is always the ranked quantity. */
function rowFor(profile, scope, id) {
  if (scope === "alltime") {
    return {
      profileId: profile.id, name: profile.name,
      avatar: profile.equipped && profile.equipped.avatar,
      frame: profile.equipped && profile.equipped.frame,
      title: profile.equipped && profile.equipped.title,
      score: profile.lp || 0, lp: profile.lp || 0,
      wins: profile.wins || 0, correct: profile.totalCorrect || 0,
      games: profile.gamesPlayed || 0, bestStreak: profile.bestStreak || 0,
      lastPlayed: profile.lastPlayed || 0
    };
  }
  const s = seasonScore(profile, scope, id) || emptySeason();
  return {
    profileId: profile.id, name: profile.name,
    avatar: profile.equipped && profile.equipped.avatar,
    frame: profile.equipped && profile.equipped.frame,
    title: profile.equipped && profile.equipped.title,
    score: s.lp || 0, lp: s.lp || 0,
    wins: s.wins || 0, correct: s.correct || 0,
    games: s.games || 0, bestStreak: profile.bestStreak || 0,
    lastPlayed: s.lastAt || 0
  };
}

/** The one comparator. See the tie-breaking contract in the file header. */
function compareRows(a, b) {
  return (b.score - a.score)
      || (b.wins - a.wins)
      || (b.correct - a.correct)
      || (a.games - b.games)
      || (a.profileId < b.profileId ? -1 : a.profileId > b.profileId ? 1 : 0);
}

/* ---------------- boards ---------------- */

/* Build a ranked board.

   `profiles` is any iterable of profile objects. `id` is the period id for a
   period scope and is ignored for all-time. `qualify` carries the reward
   config's entry bar so display and payout share it.

   Returns rows with a 1-based `rank` already stamped on, because a rank that
   is recomputed by each caller is a rank that eventually disagrees with
   itself. */
function board(profiles, scope, { id = null, minLp = 0, minGames = 1, limit = 0 } = {}) {
  const rows = [];
  for (const p of profiles) {
    if (scope === "alltime") { if (!alltimeEligible(p)) continue; }
    else if (!periodEligible(p, scope, id, { minLp, minGames })) continue;
    rows.push(rowFor(p, scope, id));
  }
  rows.sort(compareRows);
  for (let i = 0; i < rows.length; i++) rows[i].rank = i + 1;
  return limit > 0 ? rows.slice(0, limit) : rows;
}

/** A player's 1-based position on an already-ranked board, or 0 if absent.
    Keyed by profile id — never by name. */
function rankOf(rankedRows, profileId) {
  if (!profileId) return 0;
  const r = rankedRows.find(x => x.profileId === profileId);
  return r ? r.rank : 0;
}

/** The row itself, or null. */
function rowOf(rankedRows, profileId) {
  if (!profileId) return null;
  return rankedRows.find(x => x.profileId === profileId) || null;
}

/* How far a player is from climbing one place, and from the next reward tier.
   Returned as raw numbers; the UI decides how to phrase them. `tiers` is the
   reward ladder (see lib/reward-catalog.js) — cutoffs are read from it rather
   than restated, so a config change moves the UI automatically. */
function progressOn(rankedRows, profileId, tiers = []) {
  const me = rowOf(rankedRows, profileId);
  const rank = me ? me.rank : 0;
  const score = me ? me.score : 0;
  const ahead = rank > 1 ? rankedRows[rank - 2] : null;
  /* The NEAREST tier up the ladder — the next rung, not the top of it.
     `tiers` runs best-first (#1, top 3, top 10, top 25…), so every entry with
     a cutoff tighter than our rank is one we have not reached, and the LAST of
     those is the closest. Taking the first instead would tell a 5th-placed
     player their next goal is #1, skipping the podium they are two places
     from. An unranked player is below the whole ladder, so they chase its
     bottom rung — the one they can actually get onto today. */
  const nextTier = rank === 0
    ? (tiers.length ? tiers[tiers.length - 1] : null)
    : (tiers.filter(t => t.maxRank < rank).pop() || null);
  /* Whoever currently holds that cutoff position. Beating THEIR score is what
     the tier actually costs right now — a static threshold would be a guess. */
  const holder = nextTier ? rankedRows[nextTier.maxRank - 1] : null;
  return {
    rank, score,
    entrants: rankedRows.length,
    // Points needed to overtake the player one place ahead. `+1` because
    // matching a score is not passing it — the comparator keeps the incumbent
    // ahead on equal LP unless the sub-criteria say otherwise.
    toNextRank: ahead ? Math.max(0, ahead.score - score + 1) : 0,
    nextRankName: ahead ? ahead.name : null,
    nextTier: nextTier || null,
    // Points needed to reach the next reward tier's current cutoff.
    toNextTier: nextTier && holder ? Math.max(0, holder.score - score + 1) : (nextTier ? 0 : 0),
    tierCutoff: holder ? holder.score : 0
  };
}

/** The tier a rank currently earns on a given ladder, or null. */
function tierForRank(tiers, rank) {
  if (!rank || rank < 1) return null;
  return tiers.find(t => rank <= t.maxRank) || null;
}

/* ---------------- a whole picture for one player ----------------

   The single call both the Leaderboard page and the Reward Drops page make.
   Because they call the SAME function, the rank in the header badge, the rank
   on the Leaderboard and the rank on Reward Drops are not merely consistent —
   they are the same number, computed once. */
function standingsFor(profiles, profileId, { ids, ladders = {}, now = Date.now(), top = 10 } = {}) {
  const all = [...profiles];
  const out = {};
  for (const scope of SCOPES) {
    const isPeriod = scope !== "alltime";
    const ladder = ladders[scope] || null;
    const cfgMinLp = ladder ? (ladder.minLp || 0) : 0;
    const cfgMinGames = ladder ? (ladder.minGames || 1) : 1;
    const id = isPeriod ? (ids && ids[scope]) : null;
    const rows = board(all, scope, { id, minLp: cfgMinLp, minGames: cfgMinGames });
    const tiers = ladder ? ladder.tiers : [];
    const prog = progressOn(rows, profileId, tiers);
    /* A player below the entry bar is absent from `rows` entirely, so their
       own raw score has to come from their record rather than the board —
       otherwise the page would show "0 LP" to someone who has 7 of the 10 LP
       they need, which is exactly the number they want to see. */
    const mine = isPeriod ? seasonScore(all.find(p => p && p.id === profileId), scope, id) : null;
    out[scope] = {
      scope, periodId: id,
      periodLabel: isPeriod ? PERIOD.periodLabel(scope, id, now) : "All time",
      settlesInMs: isPeriod ? PERIOD.msToSettlement(scope, now) : null,
      settlementLabel: isPeriod ? PERIOD.settlementLabel(scope, now) : null,
      rank: prog.rank,
      // On the board: the ranked score. Below the entry bar: what they have
      // banked so far this period, so "3 / 10 LP to enter" can be honest.
      score: prog.rank > 0 ? prog.score : (mine ? mine.lp || 0 : 0),
      entrants: prog.entrants,
      qualified: prog.rank > 0,
      minLp: cfgMinLp,
      toNextRank: prog.toNextRank, nextRankName: prog.nextRankName,
      nextTier: prog.nextTier, toNextTier: prog.toNextTier,
      tier: tierForRank(tiers, prog.rank),
      tiers,
      top: rows.slice(0, top).map(r => ({
        rank: r.rank, name: r.name, avatar: r.avatar, frame: r.frame,
        score: r.score, lp: r.lp, wins: r.wins,
        you: r.profileId === profileId
      }))
    };
  }
  return out;
}

module.exports = {
  SCOPES, PERIOD_SCOPES, SEASON_HISTORY,
  emptySeason, ensureSeasons, migrateLegacySeasons, trimSeasons,
  accrue, seasonScore, recordedPeriods,
  isRankable, alltimeEligible, periodEligible,
  rowFor, compareRows, board, rankOf, rowOf, progressOn, tierForRank,
  standingsFor
};
