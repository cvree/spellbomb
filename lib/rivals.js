"use strict";
/* =====================================================================
   SPELLBOMB — RIVALS (pure, zero dependencies)

   WHAT IT IS
   One pinned rival. Not a friends list, not an account system, not a
   follow graph. A single pointer to another profile id, kept on your own
   profile, and one sentence when you come back telling you what they did
   while you were gone.

   WHY ONE
   A friends list is a feature with a moderation surface, a privacy surface,
   a request/accept flow and an empty state. A rival is a pointer and a
   sentence. The retention effect of "Bonkerton passed you" does not scale
   with the number of people on a list — it comes entirely from there being
   exactly ONE name you care about, which is why every good competitive game
   with a rival system caps it at one.

   PRIVACY — THE RULE THAT SHAPED THIS FILE
   A rival report may ONLY ever contain information that is already public
   on the leaderboard: display name, cosmetics they chose to wear, LP, and
   rank. Nothing else. Pinning someone is not a subscription to them; they
   are never told, it grants no new visibility, and nothing here can leak a
   field the board does not already print. The pin is one-directional and
   invisible by design — the rivalry is yours, not a relationship you have
   entered them into.

   Everything here is a pure function of two snapshots, so the server can
   own storage and the tests can own the arithmetic.
   ===================================================================== */

/* A rival is only worth pinning if the game can actually rank them. This is
   deliberately the same bar the leaderboard itself uses (games played > 0) —
   a pin that points at somebody who never appears on a board would produce a
   permanently empty sentence. */
const MIN_GAMES_TO_PIN = 1;

/* The pin, as stored on the pinner's own profile. `seen` is the snapshot
   taken the last time this player was SHOWN a report — the report always
   compares now against that, never against the moment of pinning, so a
   change is announced exactly once and then becomes the new baseline. */
function newPin(rivalId, snap = {}, now = 0) {
  return {
    pid: String(rivalId),
    pinnedAt: now,
    seenAt: now,
    seen: snapshot(snap)
  };
}

/** The only fields a rivalry ever reads. All of them are public board data. */
function snapshot(row = {}) {
  return {
    name: String(row.name || "Someone"),
    lp: Math.max(0, Math.floor(Number(row.lp) || 0)),
    rank: Math.max(0, Math.floor(Number(row.rank) || 0)),   // 0 = unranked
    wins: Math.max(0, Math.floor(Number(row.wins) || 0))
  };
}

/* ---------------- the sentence ----------------
   A report is one line, because one line gets read and a panel gets closed.
   The voice is the game's: it is always a little bit on the rival's side
   when they are ahead, because that is what makes you want to fix it.

   Every branch is keyed on what CHANGED since you last looked, not on the
   absolute standing — "you are #4" is a fact, "they took #3 off you on
   Tuesday" is a reason to play. */

/** Rank is better when the number is LOWER, and 0 (unranked) is worst of all. */
function betterRank(a, b) {
  if (!a) return false;
  if (!b) return true;
  return a < b;
}

/**
 * Compare a rival's current standing against the snapshot last shown.
 * `you`/`youSeen` are the same shape for the viewer.
 * Returns null when there is genuinely nothing worth a line.
 */
function report(pin, now, you, youNow) {
  if (!pin || !now) return null;
  const seen = pin.seen || {};
  const cur = snapshot(now);
  const lpGain = cur.lp - (seen.lp || 0);

  // Did they cross you, or you them, since the last look? This is the one
  // event worth interrupting somebody for, so it is checked first.
  const wasAhead = betterRank(seen.rank, (you && you.rank) || 0);
  const isAhead = betterRank(cur.rank, (youNow && youNow.rank) || 0);

  const base = { name: cur.name, lp: cur.lp, rank: cur.rank, lpGain, ahead: isAhead };

  if (!wasAhead && isAhead) {
    return { ...base, kind: "passed_you", urgent: true,
      line: cur.name + " passed you." + (cur.rank ? " They're #" + cur.rank + " now." : "") };
  }
  if (wasAhead && !isAhead) {
    return { ...base, kind: "you_passed", urgent: true,
      line: "You passed " + cur.name + "." + ((youNow && youNow.rank) ? " You're #" + youNow.rank + "." : "") };
  }
  if (lpGain > 0) {
    return { ...base, kind: "gained", urgent: isAhead,
      line: cur.name + " picked up " + lpGain.toLocaleString() + " LP while you were away." };
  }
  // Nothing moved. Say where the gap is instead of saying nothing — the
  // point of a rival is that they are always a number away from you.
  const gap = gapText(cur, youNow);
  return { ...base, kind: "quiet", urgent: false,
    line: gap ? gap : cur.name + " hasn't played since you last looked." };
}

/** "You're 240 LP behind Bonkerton." — the distance, in the useful direction. */
function gapText(rival, you) {
  if (!rival || !you) return "";
  const d = (Number(rival.lp) || 0) - (Number(you.lp) || 0);
  if (d === 0) return "You and " + rival.name + " are dead level.";
  return d > 0
    ? "You're " + Math.abs(d).toLocaleString() + " LP behind " + rival.name + "."
    : "You're " + Math.abs(d).toLocaleString() + " LP ahead of " + rival.name + ".";
}

/** Fold the current standing into the pin so the same news is never told twice. */
function markSeen(pin, now, at = 0) {
  if (!pin) return pin;
  pin.seen = snapshot(now || {});
  pin.seenAt = at;
  return pin;
}

/** Can this profile be pinned as a rival at all? */
function pinnable(profile, byPid) {
  if (!profile || !profile.id) return { ok: false, reason: "That player no longer exists." };
  if (profile.id === byPid) return { ok: false, reason: "You cannot make a rival of yourself." };
  if ((profile.gamesPlayed || 0) < MIN_GAMES_TO_PIN) {
    return { ok: false, reason: "They haven't finished a game yet." };
  }
  return { ok: true };
}

module.exports = { MIN_GAMES_TO_PIN, newPin, snapshot, report, gapText, markSeen, pinnable, betterRank };
