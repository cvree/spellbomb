"use strict";
/* =====================================================================
   SPELLBOMB — THE REWARD LEDGER

   Every reward the game will ever owe a player is a GRANT: an immutable row
   describing what was earned, why, when, and whether it has been paid. There
   is no other way for gold, a chest or a prize cosmetic to reach a profile
   from a leaderboard or an achievement.

   A GRANT

     grantId          deterministic; see grantIdFor() — this IS the idempotency key
     profileId        who it belongs to. The permanent profile id, never a name
     sourceType       "leaderboard" | "achievement"
     sourceId         "daily" / "weekly" for boards; the achievement id otherwise
     periodType       "daily" | "weekly" | null
     periodId         the period this settled, from lib/period.js
     leaderboardRank  the finishing position, or null
     tierId           which rung of the ladder paid
     contents         { gold, chests: {id:n}, items: [cosmeticId] }
     label/badge/rarity   presentation, frozen at mint time
     createdAt        when it was earned
     claimedAt        when it was paid, or 0
     status           "pending" | "claimed"

   EXACTLY ONCE, FOUR WAYS

   1. MINTING is keyed. grantIdFor() is a pure function of
      (sourceType, sourceId, periodType, periodId, profileId, tierId), so a
      settlement job that runs twice, a server that restarts mid-settle, a
      player who reconnects, or six open tabs all compute the SAME id — and
      mint() refuses an id that already exists in any state.

   2. CLAIMING is checked against status, not against presence. A claimed
      grant stays in the ledger forever (it is the history the player reads),
      so "claim it again" finds it, sees `claimed`, and refuses. Deleting on
      claim — which the previous implementation did — is what makes a
      double-claim look like a fresh grant after a race.

   3. CLAIMING IS ATOMIC. claim() flips the status and returns the contents in
      ONE synchronous step, with no I/O in between. The caller applies those
      contents and saves. Because Node runs this without interleaving, a
      second claim arriving from another tab in the same tick still observes
      `claimed` — there is no window where the grant is both unpaid and
      unmarked.

   4. CONTENTS ARE SERVER-MINTED. The browser sends a grant id and nothing
      else. It cannot propose a reward, a rank, a period, or an amount; every
      value paid out is read from the frozen `contents` on the row the server
      itself wrote.

   PERSISTENCE. Grants live on the profile document, which is the game's
   persisted unit in BOTH backends (Postgres JSONB and the local JSON file).
   That is deliberate: a claim mutates exactly one record, so it survives a
   restart or a redeploy as an all-or-nothing write with no second table to
   fall out of step with.
   ===================================================================== */

/* How many grants a profile keeps. Pending grants are NEVER evicted — only
   claimed history is trimmed — so a player who takes a month off cannot lose
   a reward to housekeeping. */
const HISTORY_CAP = 120;

function ensureLedger(profile) {
  if (!profile) return profile;
  if (!Array.isArray(profile.grants)) profile.grants = [];
  return profile;
}

/* The deterministic key. Leaderboard grants use the shape the architecture
   calls for — periodType + periodId + profileId + tier — so the same finish
   settled from two different code paths collapses to one row. */
function grantIdFor({ sourceType, sourceId, periodType = null, periodId = null, profileId, tierId = null }) {
  return [sourceType, sourceId, periodType || "-", periodId || "-", profileId, tierId || "-"].join(":");
}

const findGrant = (profile, id) => (profile.grants || []).find(g => g.grantId === id) || null;
const hasGrant = (profile, id) => !!findGrant(profile, id);

/* ---------------- minting ---------------- */

/* Create a grant if — and only if — its id is not already on the profile.
   Returns the new grant, or null when it already existed in any state.
   Safe to call on every read; that is what makes settlement need no cron. */
function mint(profile, grant) {
  ensureLedger(profile);
  if (!grant || !grant.grantId) return null;
  if (hasGrant(profile, grant.grantId)) return null;
  const row = {
    grantId: grant.grantId,
    profileId: profile.id,
    sourceType: grant.sourceType,
    sourceId: grant.sourceId,
    periodType: grant.periodType || null,
    periodId: grant.periodId || null,
    leaderboardRank: grant.leaderboardRank == null ? null : grant.leaderboardRank,
    tierId: grant.tierId || null,
    contents: {
      gold: Math.max(0, Math.floor(grant.contents && grant.contents.gold || 0)),
      chests: { ...((grant.contents && grant.contents.chests) || {}) },
      items: [...((grant.contents && grant.contents.items) || [])]
    },
    label: grant.label || "",
    badge: grant.badge || "",
    rarity: grant.rarity || "common",
    note: grant.note || "",
    entrants: grant.entrants == null ? null : grant.entrants,
    createdAt: grant.createdAt || 0,
    claimedAt: 0,
    status: "pending"
  };
  profile.grants.push(row);
  trim(profile);
  return row;
}

/* Keep the ledger bounded WITHOUT ever dropping something unpaid. Only
   claimed rows are eligible for eviction, oldest first. */
function trim(profile) {
  const g = profile.grants;
  if (g.length <= HISTORY_CAP) return;
  const claimed = g.map((row, i) => ({ row, i }))
                   .filter(x => x.row.status === "claimed")
                   .sort((a, b) => (a.row.claimedAt || 0) - (b.row.claimedAt || 0));
  let excess = g.length - HISTORY_CAP;
  const drop = new Set();
  for (const x of claimed) { if (excess-- <= 0) break; drop.add(x.i); }
  if (drop.size) profile.grants = g.filter((_, i) => !drop.has(i));
}

/** Mint a leaderboard placement. `tier` and `contents` come from the reward
    catalog; `rank` comes from a FROZEN snapshot, never from the live board. */
function mintLeaderboard(profile, { periodType, periodId, rank, tier, contents, entrants = null, now = 0 }) {
  if (!tier || !contents) return null;
  const grantId = grantIdFor({
    sourceType: "leaderboard", sourceId: periodType,
    periodType, periodId, profileId: profile.id, tierId: tier.id
  });
  return mint(profile, {
    grantId, sourceType: "leaderboard", sourceId: periodType,
    periodType, periodId, leaderboardRank: rank, tierId: tier.id,
    contents, label: tier.label, badge: tier.badge, rarity: tier.rarity,
    note: tier.blurb || "", entrants, createdAt: now
  });
}

/** Mint an achievement completion. One per achievement id, forever. */
function mintAchievement(profile, { achievement, contents, now = 0 }) {
  if (!achievement) return null;
  const grantId = grantIdFor({
    sourceType: "achievement", sourceId: achievement.id, profileId: profile.id
  });
  return mint(profile, {
    grantId, sourceType: "achievement", sourceId: achievement.id,
    periodType: null, periodId: null, leaderboardRank: null, tierId: null,
    contents: contents || achievement.reward,
    label: achievement.name, badge: achievement.icon, rarity: achievement.rarity,
    note: achievement.desc, createdAt: now
  });
}

/* ---------------- reading ---------------- */

const pendingGrants = p => (p && Array.isArray(p.grants) ? p.grants.filter(g => g.status === "pending") : []);
const claimedGrants = p => (p && Array.isArray(p.grants) ? p.grants.filter(g => g.status === "claimed") : []);
const pendingCount = p => pendingGrants(p).length;

/** Pending first (newest first), then claimed history (newest first). */
function sortedPending(profile) {
  return pendingGrants(profile).slice().sort((a, b) => (b.createdAt - a.createdAt) ||
    (a.grantId < b.grantId ? -1 : a.grantId > b.grantId ? 1 : 0));
}
function sortedHistory(profile, limit = 50) {
  return claimedGrants(profile).slice()
    .sort((a, b) => (b.claimedAt - a.claimedAt) || (b.createdAt - a.createdAt))
    .slice(0, limit);
}

/* ---------------- claiming ---------------- */

/* Claim ONE grant.

   Ownership is validated here (the grant must be on THIS profile), status is
   validated here, and the contents returned are the ones frozen at mint time.
   The caller never sees, and never needs, anything the browser sent. */
function claim(profile, grantId, { now = 0 } = {}) {
  ensureLedger(profile);
  if (typeof grantId !== "string" || !grantId) return { ok: false, error: "Unknown reward." };
  const g = findGrant(profile, grantId);
  if (!g) return { ok: false, error: "That reward isn't yours to claim." };
  if (g.profileId && g.profileId !== profile.id) return { ok: false, error: "That reward isn't yours to claim." };
  if (g.status === "claimed") return { ok: false, error: "Already claimed.", alreadyClaimed: true, grant: g };
  g.status = "claimed";
  g.claimedAt = now || 1;
  return { ok: true, grant: g, contents: g.contents };
}

/* Claim everything pending in one sweep. Each row still goes through claim(),
   so a row that was already paid in a racing request is skipped rather than
   paid twice — a partial success is a success. */
function claimAll(profile, { now = 0 } = {}) {
  ensureLedger(profile);
  const claimed = [];
  for (const id of pendingGrants(profile).map(g => g.grantId)) {
    const r = claim(profile, id, { now });
    if (r.ok) claimed.push(r.grant);
  }
  return { ok: claimed.length > 0, claimed, totals: totalsOf(claimed) };
}

/** Combine several grants' contents into the one summary the UI counts up. */
function totalsOf(grants) {
  const t = { gold: 0, chests: {}, items: [] };
  for (const g of grants) {
    const c = g.contents || {};
    t.gold += c.gold || 0;
    for (const [id, n] of Object.entries(c.chests || {})) t.chests[id] = (t.chests[id] || 0) + n;
    for (const id of c.items || []) t.items.push(id);
  }
  return t;
}

/* ---------------- projection to the client ----------------
   The whole row is safe to send: it describes only this player's own reward.
   `profileId` is stripped anyway — the client has no use for it and it keeps
   the payload from looking like an identity it could assert. */
function publicGrant(g) {
  const { profileId, ...safe } = g;
  return safe;
}

module.exports = {
  HISTORY_CAP,
  ensureLedger, grantIdFor, findGrant, hasGrant,
  mint, mintLeaderboard, mintAchievement, trim,
  pendingGrants, claimedGrants, pendingCount, sortedPending, sortedHistory,
  claim, claimAll, totalsOf, publicGrant
};
