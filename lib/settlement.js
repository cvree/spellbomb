"use strict";
/* =====================================================================
   SPELLBOMB — SETTLEMENT

   Turns "a period ended" and "a bar filled up" into ledger grants. This is
   the only place leaderboard rewards and achievement rewards are created.

   IMMUTABLE SNAPSHOTS

   When a daily or weekly period closes, its board is FROZEN into a snapshot
   and every reward for that period is paid from the snapshot — never from the
   live board. That matters because the live board is a projection of mutable
   profiles: a player who changes their name, equips a new avatar, or (in a
   future feature) has stats corrected would otherwise be able to change what
   a finished week paid.

   The snapshot is safe to build LAZILY, at any time after the period ends,
   because per-period scores only ever accrue to the CURRENT period (see
   lib/ranking.accrue) — nothing can be added to a closed period, so a
   snapshot built on Tuesday for Sunday's week is byte-identical to one built
   at the stroke of settlement. That property is what removes the need for a
   cron job that must never miss a beat: a player who disappears for a
   fortnight settles everything they earned the moment they come back.

   IDEMPOTENT ALL THE WAY DOWN

     · the snapshot is written once and read thereafter
     · the grant id is deterministic (lib/reward-ledger.grantIdFor)
     · a period that paid nothing is recorded as settled, so it is not
       rebuilt on every page load for the rest of time

   So: settle on connect, on page open, on reconnect, on focus, after every
   match, from six tabs at once — the ledger converges on exactly one row.
   ===================================================================== */

const PERIOD = require("./period.js");
const RANK = require("./ranking.js");
const CATALOG = require("./reward-catalog.js");
const LEDGER = require("./reward-ledger.js");
const ACH = require("./achievements.js");
const GOALS = require("./goals.js");

/* How far back settlement will look for an unsettled period. A player away
   longer than this keeps their ledger but not the un-minted history — the
   alternative is scanning an unbounded number of closed periods on every
   read. Comfortably longer than the ranking service's own retention. */
const MAX_LOOKBACK = { daily: 30, weekly: 12 };

/* ---------------- settled-period bookkeeping ---------------- */

/* A period this profile has been assessed for, whether or not it paid. Stored
   as a flat map of "type:periodId" -> 1 so a player who placed nowhere is not
   re-ranked against a 5,000-profile snapshot every time they open the page. */
function ensureSettled(profile) {
  if (!profile.settledPeriods || typeof profile.settledPeriods !== "object") profile.settledPeriods = {};
  return profile;
}
const settledKey = (type, id) => type + ":" + id;
function markSettled(profile, type, id) {
  ensureSettled(profile);
  profile.settledPeriods[settledKey(type, id)] = 1;
  const keys = Object.keys(profile.settledPeriods);
  if (keys.length > 200) for (const k of keys.sort().slice(0, keys.length - 200)) delete profile.settledPeriods[k];
}
const isSettled = (profile, type, id) =>
  !!(profile.settledPeriods && profile.settledPeriods[settledKey(type, id)]);

/* ---------------- snapshots ---------------- */

/* Freeze one closed period's board. `profiles` is every profile the server
   knows; the ladder's own entry bar is applied here so the snapshot contains
   exactly the players who qualified — the same set the UI showed while the
   period was live, because both come from lib/ranking with the same config. */
function buildSnapshot(profiles, type, periodId, now = 0) {
  const cfg = CATALOG.LADDERS[type];
  const all = [];
  for (const p of profiles) { RANK.ensureSeasons(p); all.push(p); }
  const rows = RANK.board(all, type, {
    id: periodId, minLp: cfg.minLp, minGames: cfg.minGames
  });
  const bounds = PERIOD.periodBounds(type, periodId);
  return {
    periodType: type, periodId,
    closedAt: bounds ? bounds.end : 0,
    frozenAt: now,
    entrants: rows.length,
    // Only what a payout and a history row need. Cheap to store forever.
    rows: rows.slice(0, Math.max(cfg.maxRanked, 100)).map(r => ({
      profileId: r.profileId, name: r.name, avatar: r.avatar,
      rank: r.rank, score: r.score, wins: r.wins, correct: r.correct, games: r.games
    }))
  };
}

/** Get a period's snapshot from the store, building and persisting it once. */
function snapshotFor(store, profiles, type, periodId, now = 0) {
  const hit = store.get(type, periodId);
  if (hit) return hit;
  const snap = buildSnapshot(profiles, type, periodId, now);
  store.put(type, periodId, snap);
  return snap;
}

/* ---------------- which periods are owed a settlement ---------------- */

/* Every closed period this profile might have earned something in: the ones
   it has a score recorded for, minus the period currently running, minus
   anything already assessed, bounded by MAX_LOOKBACK. */
function unsettledPeriods(profile, type, now = Date.now()) {
  const current = PERIOD.periodId(type, now);
  const recorded = RANK.recordedPeriods(profile, type);
  const out = [];
  for (const id of recorded) {
    if (id === current) continue;
    if (isSettled(profile, type, id)) continue;
    const b = PERIOD.periodBounds(type, id);
    if (!b || b.end > now) continue;                  // not actually closed
    out.push(id);
  }
  return out.slice(-MAX_LOOKBACK[type]);
}

/* ---------------- leaderboard settlement ---------------- */

/* Settle every closed period this profile competed in and mint what it
   earned. Returns the grants CREATED by this call — an empty array on the
   second and every subsequent call, which is the point. */
function settleLeaderboards(profile, { profiles, store, ownedIds = [], now = Date.now() }) {
  LEDGER.ensureLedger(profile);
  ensureSettled(profile);
  const minted = [];
  for (const type of RANK.PERIOD_SCOPES) {
    for (const periodId of unsettledPeriods(profile, type, now)) {
      const snap = snapshotFor(store, profiles, type, periodId, now);
      const row = snap.rows.find(r => r.profileId === profile.id);
      // Ranked by PROFILE ID against a frozen board. Not by name, not by a
      // cached UI row, not by whatever the client believes it placed.
      const rank = row ? row.rank : 0;
      const tier = rank ? CATALOG.tierForRank(type, rank) : null;
      if (tier) {
        const contents = CATALOG.contentsForTier(tier, ownedIds);
        const g = LEDGER.mintLeaderboard(profile, {
          periodType: type, periodId, rank, tier, contents,
          entrants: snap.entrants, now
        });
        if (g) minted.push(g);
      }
      // Assessed either way — a period that paid nothing is closed for good.
      markSettled(profile, type, periodId);
    }
  }
  return minted;
}

/* ---------------- player stats (the achievement input) ----------------

   ONE derivation, from the persisted profile plus the live rank the ranking
   service just computed. Everything is read, nothing is incremented here, so
   re-running it can never inflate a counter. */
function statsOf(profile, { alltimeRank = 0, collectionPct = 0, cosmetics = 0, setsComplete = 0, now = Date.now() } = {}) {
  const p = profile || {};
  const f = p.feats || {};
  const g = p.gauntlet || {};
  const chestStats = p.chestStats || {};
  const opened = chestStats.opened || {};
  const held = p.chests || {};
  const sum = o => Object.values(o || {}).reduce((a, b) => a + (b || 0), 0);
  const correct = p.totalCorrect || 0;
  const attempts = correct + (f.misses || 0);
  const best = p.records || {};
  return {
    /* lifetime */
    wins: p.wins || 0, games: p.gamesPlayed || 0,
    correct, bestStreak: p.bestStreak || 0,
    survivals: p.survivals || 0, eliminations: p.eliminations || 0,
    lp: p.lp || 0, coins: p.coins || 0,
    goldEarned: p.goldEarned || p.coins || 0,
    accuracyPct: attempts > 0 ? (correct / attempts) * 100 : 0,
    accountAgeDays: p.createdAt ? Math.floor((now - p.createdAt) / PERIOD.DAY_MS) : 0,

    /* daily challenge */
    dailyTotal: (p.daily && p.daily.total) || 0,
    dailyBestStreak: Math.max((p.daily && p.daily.streak) || 0, (p.daily && p.daily.bestStreakEver) || 0),
    dailyPerfects: f.dailyPerfects || 0,

    /* in-match feats, accumulated by the server during play */
    passes: f.passes || 0, fastAnswers: f.fastAnswers || 0, clutch: f.clutch || 0,
    perfect: f.perfect || 0, comebacks: f.comebacks || 0,
    multiWins: f.multiWins || 0, bigLobbyWins: f.bigLobbyWins || 0,
    hardWords: f.hardWords || 0, bossWords: f.bossWords || 0,
    longestWord: best.longestWord || 0, bestWpm: best.bestWpm || 0,
    nightGames: f.nightGames || 0, dawnGames: f.dawnGames || 0, lateWins: f.lateWins || 0,
    sweetDeaths: f.sweetDeaths || 0, spellWords: f.spellWords || 0,

    /* bots */
    botEasy: (p.botWins && p.botWins.easy) || 0,
    botMedium: (p.botWins && p.botWins.medium) || 0,
    botHard: (p.botWins && p.botWins.hard) || 0,

    /* chests + collection */
    chestsOpened: sum(opened), ultraOpened: opened.ultra || 0, chestsHeld: sum(held),
    dryStreak: (p.pity && p.pity.sinceNew) || 0,
    cosmetics, collectionPct, setsComplete,

    /* Word Rush — the honeycomb's own counters. Folded by foldRushFeats from
       the slate the server kept during the match, so a mode that used to leave
       no trace on a profile now has a ladder of its own to climb. */
    rushGames: f.rushGames || 0, rushWins: f.rushWins || 0, rushRoomWins: f.rushRoomWins || 0,
    rushWords: f.rushWords || 0, rushPangrams: f.rushPangrams || 0,
    rushCleanRounds: f.rushCleanRounds || 0, rushLongWords: f.rushLongWords || 0,
    rushRounds: f.rushRounds || 0,
    rushBestRound: best.rushBestRound || 0, rushBestMatch: best.rushBestMatch || 0,
    rushBestChain: best.rushBestChain || 0, rushLongestWord: best.rushLongestWord || 0,

    /* The Gauntlet — depth is the whole mode, so it is the whole ladder. The
       records the mode already kept (bestDepth, runs, totalDepth) ride along
       with the run-shape counters foldGauntletFeats adds. */
    gauntletRuns: Math.max(g.runs || 0, f.gauntletRuns || 0),
    gauntletBestDepth: g.bestDepth || 0,
    gauntletBestScore: g.bestScore || 0,
    gauntletTotalDepth: Math.max(g.totalDepth || 0, f.gauntletDepth || 0),
    gauntletCorrect: f.gauntletCorrect || 0,
    gauntletBanks: f.gauntletBanks || 0, gauntletWipes: f.gauntletWipes || 0,
    gauntletRetires: f.gauntletRetires || 0, gauntletPushed: f.gauntletPushed || 0,
    gauntletBestPot: best.gauntletBestPot || 0,
    gauntletBestChain: best.gauntletBestChain || 0,
    gauntletBestPush: best.gauntletBestPush || 0,
    gauntletCleanDepth: best.gauntletCleanDepth || 0,

    /* leaderboard history — counted from the LEDGER, so they can only rise
       when a real settled placement was minted */
    dailyPlacements: f.dailyPlacements || 0,
    dailyWins: f.dailyWins || 0, dailyPodiums: f.dailyPodiums || 0, dailyTop10: f.dailyTop10 || 0,
    weeklyWins: f.weeklyWins || 0, weeklyPodiums: f.weeklyPodiums || 0, weeklyTop10: f.weeklyTop10 || 0,
    bestAlltimeRank: bestRankOf(p, alltimeRank)
  };
}

/* Best all-time rank ever held. Recorded on the profile so a player who was
   once #1 keeps the achievement after somebody passes them — a prestige
   award you can lose by logging off is not a prestige award. */
function bestRankOf(profile, currentRank) {
  const rec = profile.records || (profile.records = {});
  if (currentRank > 0 && (!rec.bestAlltimeRank || currentRank < rec.bestAlltimeRank)) {
    rec.bestAlltimeRank = currentRank;
  }
  return rec.bestAlltimeRank || 0;
}

/* Fold a settled leaderboard placement into the counters the ladder
   achievements read. Driven by MINTED grants, so it counts each finish once
   and only for placements that actually paid. */
function recordPlacement(profile, grant) {
  if (!grant || grant.sourceType !== "leaderboard") return;
  const f = profile.feats || (profile.feats = {});
  const rank = grant.leaderboardRank || 0;
  const k = grant.periodType === "weekly" ? "weekly" : "daily";
  if (k === "daily") f.dailyPlacements = (f.dailyPlacements || 0) + 1;
  if (rank === 1) f[k + "Wins"] = (f[k + "Wins"] || 0) + 1;
  if (rank <= 3) f[k + "Podiums"] = (f[k + "Podiums"] || 0) + 1;
  if (rank <= 10) f[k + "Top10"] = (f[k + "Top10"] || 0) + 1;
  const rec = profile.records || (profile.records = {});
  const key = "best" + (k === "weekly" ? "Weekly" : "Daily") + "Rank";
  if (rank > 0 && (!rec[key] || rank < rec[key])) rec[key] = rank;
}

/* ---------------- achievement settlement ---------------- */

/* Mint a grant for every achievement whose bar is now full and which has not
   already been granted. The ledger's deterministic id is what makes this
   one-time, so this runs on every profile read. */
function settleAchievements(profile, { stats, ownedIds = [], now = Date.now() }) {
  LEDGER.ensureLedger(profile);
  const own = new Set(ownedIds);
  const minted = [];
  for (const id of ACH.completedIds(stats)) {
    const a = ACH.BY_ID.get(id);
    if (!a) continue;
    // Prize cosmetics already owned are dropped from the payout — the grant
    // still exists (it is the record of the achievement) but it will not
    // advertise an item the player is already wearing.
    const contents = {
      gold: a.reward.gold, chests: { ...a.reward.chests },
      items: (a.reward.items || []).filter(i => !own.has(i))
    };
    const g = LEDGER.mintAchievement(profile, { achievement: a, contents, now });
    if (g) minted.push(g);
  }
  return minted;
}

/* ---------------- goal settlement ---------------- */

/* Mint a grant for every daily/weekly goal whose bar is full in the CURRENT
   period. Same one-time property as achievements, by the same mechanism: the
   grant id carries the period, so re-running this on every profile read pays
   a finished goal exactly once and next week's copy of the same goal is a
   different id. Goals pay gold and chests only — never a cosmetic. */
function settleGoals(profile, { stats, now = Date.now(), periodIds = null }) {
  LEDGER.ensureLedger(profile);
  const ids = periodIds || {
    daily: PERIOD.periodId("daily", now),
    weekly: PERIOD.periodId("weekly", now)
  };
  const minted = [];
  for (const scope of ["daily", "weekly"]) {
    const periodId = ids[scope];
    const state = GOALS.ensureState(profile, scope, periodId, stats);
    for (const g of GOALS.listFor(scope, periodId, state.base, stats)) {
      if (!g.complete) continue;
      const row = LEDGER.mint(profile, {
        grantId: LEDGER.grantIdFor({ sourceType: "goal", sourceId: g.id, periodType: scope,
                                     periodId, profileId: profile.id }),
        sourceType: "goal", sourceId: g.id,
        periodType: scope, periodId,
        contents: { gold: g.reward.gold, chests: { ...g.reward.chests }, items: [] },
        label: g.label,
        badge: scope === "weekly" ? "🗓️" : "☀️",
        rarity: scope === "weekly" ? "rare" : "common",
        note: (scope === "weekly" ? "Weekly goal" : "Daily goal"),
        createdAt: now
      });
      if (row) minted.push(row);
    }
  }
  return minted;
}

module.exports = {
  MAX_LOOKBACK,
  ensureSettled, markSettled, isSettled,
  buildSnapshot, snapshotFor, unsettledPeriods,
  settleLeaderboards, statsOf, bestRankOf, recordPlacement, settleAchievements,
  settleGoals
};
