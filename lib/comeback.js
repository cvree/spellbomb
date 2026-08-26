"use strict";
/* =====================================================================
   SPELLBOMB — THE COMEBACK (pure, zero dependencies)

   WHAT IT IS
   You went away. You came back. The game is glad, says so once, and hands
   you something.

   WHAT IT DELIBERATELY IS NOT
   Every standard retention tool for a lapsed player is a punishment
   dressed as a reminder: the streak you LOST, the countdown you are about
   to miss, the "we haven't seen you in a while 😢", the limited-time offer
   that expires while you read it. This project's README stakes out a
   position on that — no paid currency, no timers, no fake scarcity — and a
   guilt-trip on the login screen is the same dark pattern wearing a
   friendlier font.

   So the rule for this file is one sentence:

       Coming back is only ever rewarded. It is never billed.

   Concretely:
     · Nothing here can take anything away. No decay, no expiry, no
       "your streak is at risk".
     · The gift scales with how long you were gone, because a longer
       absence means more you missed, not more you owe.
     · The STREAK FREEZE is offered, never auto-applied — it restores the
       streak you had, once, and the player chooses when to use it. It is
       not a resurrection you have to pay for.
     · Nothing is ever timed. A gift waiting for you is still waiting in
       March.

   All pure functions of (lastPlayed, now, streak) so the server owns
   storage and the tests own the arithmetic.
   ===================================================================== */

const DAY_MS = 864e5;

/* How long counts as "away". Below this you are simply playing the game and
   nothing should interrupt you — a welcome-back banner for someone who
   played yesterday is noise that teaches players to dismiss banners. */
const AWAY_DAYS_MIN = 3;

/* The tiers. Each names a gift and the sentence that comes with it. Longer
   absence = better gift, capped, because the point is a warm re-entry and
   not a reason to farm absence. (Farming this is self-limiting anyway: the
   only way to earn the top tier is to not play for a month, which costs far
   more than the chest is worth.) */
const TIERS = [
  { days: 3,  chest: "bronze", gold: 150,  key: "short",
    head: "Welcome back!",        line: "A few days is nothing. Here's a chest to warm up with." },
  { days: 7,  chest: "silver", gold: 400,  key: "week",
    head: "There you are.",       line: "A week away. The bomb missed you — take this." },
  { days: 21, chest: "golden", gold: 900,  key: "long",
    head: "Look who's back.",     line: "Three weeks. Plenty has changed. Start with this." },
  { days: 60, chest: "golden", gold: 1800, key: "epic",
    head: "It's been a while.",   line: "Genuinely good to see you. No catch, no strings — just this." }
];

/** Whole days between two instants, floored, never negative. */
function daysAway(lastPlayed, now) {
  const last = Number(lastPlayed) || 0;
  if (!last) return 0;                       // never played = not a comeback
  return Math.max(0, Math.floor((Number(now) - last) / DAY_MS));
}

/** The tier earned by an absence, or null if they were not really away. */
function tierFor(days) {
  const d = Math.floor(Number(days) || 0);
  if (d < AWAY_DAYS_MIN) return null;
  let out = null;
  for (const t of TIERS) if (d >= t.days) out = t;
  return out;
}

/* A freeze is only meaningful if there was a streak to protect and it has
   actually lapsed. Offering to restore a streak of 0 is offering nothing,
   and offering it to somebody whose streak is still alive is a solution
   looking for a problem. */
const FREEZE_MIN_STREAK = 3;
function freezeOffer(streakBefore, days) {
  const s = Math.max(0, Math.floor(Number(streakBefore) || 0));
  if (s < FREEZE_MIN_STREAK) return null;
  if (Math.floor(Number(days) || 0) < AWAY_DAYS_MIN) return null;
  return {
    streak: s,
    line: "Your " + s + "-day streak is on ice. Finish today's Daily and it picks up right where it left off."
  };
}

/**
 * The whole comeback, decided in one call.
 *
 * `claimedKeys` is the profile's idempotency set — a comeback is keyed by the
 * DAY it was granted, so a player who opens five tabs gets one gift, and a
 * player who genuinely lapses again next month gets a second one.
 */
function comebackFor({ lastPlayed = 0, now = Date.now(), streak = 0, dayKey = "" } = {}) {
  const days = daysAway(lastPlayed, now);
  const tier = tierFor(days);
  if (!tier) return null;
  const freeze = freezeOffer(streak, days);
  return {
    key: "comeback:" + dayKey + ":" + tier.key,
    days,
    tier: tier.key,
    head: tier.head,
    line: tier.line,
    chest: tier.chest,
    gold: tier.gold,
    freeze,
    // Said plainly on the card, because the absence of a catch is the
    // feature and players have been trained to look for one.
    fine: "No timer. No catch. It'll still be here whenever you play."
  };
}

module.exports = {
  DAY_MS, AWAY_DAYS_MIN, TIERS, FREEZE_MIN_STREAK,
  daysAway, tierFor, freezeOffer, comebackFor
};
