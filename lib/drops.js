"use strict";
/* =====================================================================
   SPELLBOMB — LEADERBOARD REWARD DROPS (pure logic)

   Two competitive seasons run continuously — a DAILY one and a WEEKLY one,
   both on the same midnight-PST line the Daily Challenge already uses. When a
   period ends, the players who placed earn a drop they then CLAIM.

   THE THREE PROPERTIES THAT MATTER

   1. AUTHORITATIVE. Rank is computed by the server from LP the server itself
      granted. A client never sends a rank, a score, a period key, or a reward
      value; the only thing it may send is "claim this drop id".

   2. STABLE. A period's board is frozen the moment the period ends, because
      LP only ever accrues to the CURRENT period bucket. Nothing can be added
      to a past period, so finalising it later yields the same answer it would
      have yielded at the stroke of midnight. That is what makes lazy,
      on-demand finalisation safe and removes the need for a cron job that
      must never miss a beat.

   3. EXACTLY ONCE. Every drop carries a deterministic id
      (`kind:periodKey:pid`). Minting checks the ledger before creating, and
      claiming checks it again before paying, so a double-click, a duplicated
      socket, a reconnect mid-claim, or two servers racing the same profile
      all converge on one payout.

   NO CLIENT CLOCKS. Period keys are always derived from the server's clock,
   passed in by the caller. Nothing here reads Date.now() itself, so tests can
   drive any moment in time and the behaviour is identical.
   ===================================================================== */

const ECON = require("./economy.js");

const KINDS = ["daily", "weekly"];
/* How many finished periods a player can still collect after the fact. A
   player who takes a fortnight off should not silently lose the week they
   won, but the ledger cannot grow without bound either. */
const MAX_PENDING_DROPS = 12;
const LEDGER_CAP = 200;

/* ---------------- period buckets on a profile ---------------- */

/* The shape every profile carries. Created lazily so existing profiles
   migrate simply by being touched — nothing is rewritten in bulk, and no
   existing field (lp, coins, chests, daily streak, inventory) is read or
   modified by any of this. */
function ensureDropState(profile) {
  if (!profile.periods || typeof profile.periods !== "object") profile.periods = {};
  for (const kind of KINDS) {
    const b = profile.periods[kind];
    if (!b || typeof b !== "object" || typeof b.key !== "string") {
      profile.periods[kind] = { key: null, lp: 0, wins: 0, correct: 0 };
    }
  }
  if (!profile.periodsPrev || typeof profile.periodsPrev !== "object") profile.periodsPrev = {};
  if (!Array.isArray(profile.pendingDrops)) profile.pendingDrops = [];
  if (!profile.dropLedger || typeof profile.dropLedger !== "object") profile.dropLedger = {};
  return profile;
}

/* Move the live bucket into history when the period rolls over. Called before
   every accrual and before every read, so a profile that has been idle for a
   week still archives correctly the moment it is touched. */
function rollPeriod(profile, kind, currentKey) {
  ensureDropState(profile);
  const bucket = profile.periods[kind];
  if (bucket.key === currentKey) return false;
  if (bucket.key && (bucket.lp > 0 || bucket.wins > 0)) {
    profile.periodsPrev[kind] = { key: bucket.key, lp: bucket.lp, wins: bucket.wins, correct: bucket.correct };
  }
  profile.periods[kind] = { key: currentKey, lp: 0, wins: 0, correct: 0 };
  return true;
}

/* Record LP the SERVER has already decided to grant. Never called with a
   client-supplied number. */
function accrue(profile, { lp = 0, win = false, correct = 0 }, keys) {
  ensureDropState(profile);
  for (const kind of KINDS) {
    rollPeriod(profile, kind, keys[kind]);
    const b = profile.periods[kind];
    b.lp += Math.max(0, lp);
    if (win) b.wins += 1;
    b.correct += Math.max(0, correct);
  }
  return profile;
}

/* This profile's score for one specific period key — from the live bucket if
   it is still that period, otherwise from history. Returns null when the
   profile has no record of that period at all. */
function scoreFor(profile, kind, periodKey) {
  if (!profile || !profile.periods) return null;
  const live = profile.periods[kind];
  if (live && live.key === periodKey) return live;
  const prev = profile.periodsPrev && profile.periodsPrev[kind];
  if (prev && prev.key === periodKey) return prev;
  return null;
}

/* ---------------- ranking ---------------- */

/* The frozen board for a finished period. Ties break the same way the
   all-time board does, so the ordering rule is consistent across the game. */
function periodBoard(profiles, kind, periodKey, { minLp = 0 } = {}) {
  const rows = [];
  for (const p of profiles) {
    const s = scoreFor(p, kind, periodKey);
    if (!s || s.lp < minLp) continue;
    rows.push({ id: p.id, name: p.name, avatar: p.equipped && p.equipped.avatar,
                lp: s.lp, wins: s.wins || 0, correct: s.correct || 0,
                lastPlayed: p.lastPlayed || 0 });
  }
  rows.sort((a, b) => (b.lp - a.lp) || (b.wins - a.wins) || (b.correct - a.correct) || (a.lastPlayed - b.lastPlayed));
  return rows;
}

/* ---------------- minting ---------------- */

function dropId(kind, periodKey, pid) { return kind + ":" + periodKey + ":" + pid; }

/* Mint the drop a profile earned for a finished period, if any.
   Idempotent: a drop already in the ledger or already pending is never
   re-created, so calling this on every read is safe and cheap. */
function mintDrop(profile, { kind, periodKey, rank, now = 0 }) {
  ensureDropState(profile);
  const id = dropId(kind, periodKey, profile.id);
  if (profile.dropLedger[id]) return null;                       // already claimed
  if (profile.pendingDrops.some(d => d.id === id)) return null;  // already waiting
  const reward = ECON.dropForRank(kind, rank);
  if (!reward) return null;
  const drop = {
    id, kind, periodKey, rank,
    gold: reward.gold, chest: reward.chest,
    label: reward.label, badge: reward.badge,
    mintedAt: now, claimed: false
  };
  profile.pendingDrops.push(drop);
  // Oldest-first eviction, so a long absence loses the stalest reward rather
  // than the one just earned.
  while (profile.pendingDrops.length > MAX_PENDING_DROPS) profile.pendingDrops.shift();
  return drop;
}

/* Finalise every period that has ENDED for this profile and mint what they
   earned. `boardFor(kind, periodKey)` is supplied by the caller so this stays
   pure and the caller can cache the (expensive) board across many profiles. */
function finalizeFor(profile, { keys, boardFor, now = 0 }) {
  ensureDropState(profile);
  const minted = [];
  for (const kind of KINDS) {
    // Any period this profile has a record of, that is NOT the current one,
    // has ended and can be settled.
    const candidates = new Set();
    const live = profile.periods[kind];
    const prev = profile.periodsPrev && profile.periodsPrev[kind];
    if (live && live.key && live.key !== keys[kind]) candidates.add(live.key);
    if (prev && prev.key && prev.key !== keys[kind]) candidates.add(prev.key);
    for (const periodKey of candidates) {
      const id = dropId(kind, periodKey, profile.id);
      if (profile.dropLedger[id] || profile.pendingDrops.some(d => d.id === id)) continue;
      const board = boardFor(kind, periodKey);
      const rank = board.findIndex(r => r.id === profile.id) + 1;
      if (!rank) { profile.dropLedger[id] = 0; continue; }   // competed but did not place — settle it shut
      const d = mintDrop(profile, { kind, periodKey, rank, now });
      if (d) minted.push(d);
      else profile.dropLedger[id] = 0;
    }
    // Roll the live bucket forward now that its period is settled.
    rollPeriod(profile, kind, keys[kind]);
  }
  trimLedger(profile);
  return minted;
}

function trimLedger(profile) {
  const ids = Object.keys(profile.dropLedger);
  if (ids.length <= LEDGER_CAP) return;
  // Ledger keys sort chronologically within a kind because period keys do.
  ids.sort();
  for (const id of ids.slice(0, ids.length - LEDGER_CAP)) delete profile.dropLedger[id];
}

/* ---------------- claiming ---------------- */

/* Claim ONE drop. Returns the payout, or a reason it was refused.

   The ledger is written BEFORE the payout is reported, and the drop is
   removed from pending in the same step, so there is no window in which a
   second call can observe an unclaimed drop that has already paid. */
function claim(profile, id, { now = 0 } = {}) {
  ensureDropState(profile);
  if (typeof id !== "string" || !id) return { ok: false, error: "Unknown reward." };
  if (profile.dropLedger[id]) return { ok: false, error: "Already claimed.", alreadyClaimed: true };
  const i = profile.pendingDrops.findIndex(d => d.id === id);
  if (i === -1) return { ok: false, error: "That reward isn't waiting for you." };
  const drop = profile.pendingDrops[i];
  profile.pendingDrops.splice(i, 1);
  profile.dropLedger[id] = now || 1;
  trimLedger(profile);
  return { ok: true, drop: { ...drop, claimed: true } };
}

/* Claim everything waiting, in one atomic sweep. Returns the individual drops
   plus the combined totals the UI counts up. */
function claimAll(profile, { now = 0 } = {}) {
  ensureDropState(profile);
  const claimed = [];
  // Copy the ids first: claim() mutates pendingDrops as it goes.
  for (const id of profile.pendingDrops.map(d => d.id)) {
    const r = claim(profile, id, { now });
    if (r.ok) claimed.push(r.drop);
  }
  const totals = claimed.reduce((acc, d) => {
    acc.gold += d.gold || 0;
    if (d.chest) acc.chests[d.chest] = (acc.chests[d.chest] || 0) + 1;
    return acc;
  }, { gold: 0, chests: {} });
  return { ok: claimed.length > 0, claimed, totals };
}

/* What the client is allowed to see. No ledger, no other players' scores. */
function publicDrops(profile) {
  ensureDropState(profile);
  return profile.pendingDrops.map(d => ({
    id: d.id, kind: d.kind, periodKey: d.periodKey, rank: d.rank,
    gold: d.gold, chest: d.chest, label: d.label, badge: d.badge
  }));
}

module.exports = {
  KINDS, MAX_PENDING_DROPS, LEDGER_CAP,
  ensureDropState, rollPeriod, accrue, scoreFor, periodBoard,
  dropId, mintDrop, finalizeFor, claim, claimAll, publicDrops, trimLedger
};
