"use strict";
/* =====================================================================
   SPELLBOMB — pure game rules
   Zero-dependency logic shared by server.js and the test suite.
   Everything in here is a pure function of its inputs so it can be
   unit-tested without spinning up sockets, express, or a database.
   ===================================================================== */
const { WORDS } = require("../words.js");

/* ---------------- names ---------------- */
const NAME_BLOCKLIST = ["fuck","shit","bitch","cunt","nigg","faggot","rape","nazi","hitler","cock","penis","vagin","whore","slut"];
const cleanName = n => {
  const name = String(n || "Player").trim().slice(0, 12) || "Player";
  const low = name.toLowerCase();
  return NAME_BLOCKLIST.some(b => low.includes(b)) ? "Speller" : name;
};

/* ---------------- room settings ----------------
   The single source of truth for what a host is allowed to send via
   update_settings. Anything not described here is dropped; anything
   described here is clamped/validated. Mirrors the client SETTING_DEFS. */
const SETTING_ENUMS = {
  turnStyle: ["passed", "everyone", "hotseat"],
  bombTimer: ["visible", "mostly", "hidden"],
  growth:    ["slow", "normal", "fast", "evil"],
  chaos:     ["off", "low", "normal", "high"],
  category:  ["mix", ...Object.keys(WORDS)]
};
const SETTING_BOOLS = ["ghosts", "streamerMode"];
const HEARTS_MIN = 1, HEARTS_MAX = 5;

/* Returns ONLY the valid parts of an incoming settings patch.
   Unknown keys, wrong types, and out-of-range values are silently dropped
   so a hostile payload degrades to a no-op instead of corrupting a room. */
function sanitizeSettings(patch) {
  const out = {};
  if (!patch || typeof patch !== "object") return out;
  if ("hearts" in patch) {
    const h = Math.floor(Number(patch.hearts));
    if (Number.isFinite(h)) out.hearts = Math.min(HEARTS_MAX, Math.max(HEARTS_MIN, h));
  }
  for (const [key, opts] of Object.entries(SETTING_ENUMS)) {
    if (key in patch && typeof patch[key] === "string" && opts.includes(patch[key])) out[key] = patch[key];
  }
  for (const key of SETTING_BOOLS) {
    if (key in patch && typeof patch[key] === "boolean") out[key] = patch[key];
  }
  return out;
}

/* ---------------- daily clock ----------------
   The daily used to roll over at UTC midnight — 4–5 PM in California,
   which split "today" across a US evening. The reset is now anchored to
   a fixed UTC-8 boundary (midnight PST / 1 AM PDT year-round): late-night
   US players keep their day, and the fixed offset keeps the key stable
   with no DST library needed. Words are seeded off this key, so the
   whole world still plays the same puzzle on the same key. */
const DAILY_RESET_UTC_OFFSET_H = -8;
const DAY_MS = 864e5;
const shift = ts => ts + DAILY_RESET_UTC_OFFSET_H * 36e5;

function dayKey(ts = Date.now())       { return new Date(shift(ts)).toISOString().slice(0, 10); }
function todayKey()                    { return dayKey(Date.now()); }
function yesterdayKey(ts = Date.now()) { return dayKey(ts - DAY_MS); }
/* ms until the next daily reset boundary */
function msToNextDailyReset(ts = Date.now()) {
  const s = shift(ts);
  const d = new Date(s);
  const nextMidnight = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
  return nextMidnight - s;
}

/* ---------------- daily streak ----------------
   Streak continues only if yesterday was also completed; 4+ of `total`
   correct keeps it alive, fewer resets it to 0. Pure so the day-boundary
   behavior can be tested without a live profile. */
const DAILY_KEEP_STREAK_MIN = 4;
function nextStreak(prevStreak, lastDate, correct, { today = todayKey(), yesterday = yesterdayKey() } = {}) {
  if (correct < DAILY_KEEP_STREAK_MIN) return 0;
  return (lastDate === yesterday ? (prevStreak || 0) : 0) + 1;
}

/* ---------------- daily timing ----------------
   Per-word active time is measured SERVER-side: the clock starts when the
   server issues a word and stops when the answer arrives. A per-word cap
   keeps a phone left on the counter from turning into an hour-long
   tie-break penalty (long time only hurts yourself, but resumed runs
   shouldn't be poisoned by one stale word). */
const PER_WORD_MS_CAP = 120000; // 2 minutes of credit-able time per word
function perWordMs(nowTs, wordIssuedAt, cap = PER_WORD_MS_CAP) {
  if (!wordIssuedAt) return 0;
  return Math.max(0, Math.min(cap, nowTs - wordIssuedAt));
}

/* ---------------- profile backup restore caps ----------------
   The browser-side backup exists for the "server lost its data" case.
   Caps are deliberately modest: a forged backup should never mint more
   than a decent week of honest play. Restores are logged server-side. */
const RESTORE_CAPS = {
  coins: 5000, lp: 2000, wins: 500, gamesPlayed: 5000,
  bestStreak: 50, totalCorrect: 50000, dailyStreak: 365, dailyTotal: 400
};
const clampNum = (v, max) => Math.max(0, Math.min(max, Math.floor(Number(v) || 0)));

module.exports = {
  NAME_BLOCKLIST, cleanName,
  SETTING_ENUMS, SETTING_BOOLS, HEARTS_MIN, HEARTS_MAX, sanitizeSettings,
  DAILY_RESET_UTC_OFFSET_H, dayKey, todayKey, yesterdayKey, msToNextDailyReset,
  DAILY_KEEP_STREAK_MIN, nextStreak,
  PER_WORD_MS_CAP, perWordMs,
  RESTORE_CAPS, clampNum
};
