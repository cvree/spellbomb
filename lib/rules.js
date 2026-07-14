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

/* ---------------- practice bots ----------------
   Bots replace the old "solo practice" so a lone player can still get a real
   game going. Each level is a personality: Derpy misses a lot and types slow,
   Nerd is decent-but-beatable, Chad is strong-but-imperfect. Difficulty is
   conveyed to players through COLOR (green / amber / red). All of this is pure
   so it can be unit-tested without sockets, and every random draw goes through
   an injectable rng so a test can force a deterministic game.
     acc           — chance an ANSWERED word is spelled correctly
     timeoutChance — chance the bot just freezes and lets the fuse run out
     thinkMin/Max  — think time as a fraction of the turn window (slower = easier)
     color         — the difficulty color shown on the bot's card
     avatar        — a robotic-looking icon so bots read as bots at a glance */
const BOT_LEVELS = {
  easy:   { label: "Derpy Bot", acc: 0.50, timeoutChance: 0.16, thinkMin: 0.48, thinkMax: 0.88, color: "#3ddc97", avatar: "🤖" },
  medium: { label: "Nerd Bot",  acc: 0.78, timeoutChance: 0.06, thinkMin: 0.30, thinkMax: 0.60, color: "#ffb703", avatar: "🦾" },
  hard:   { label: "Chad Bot",  acc: 0.93, timeoutChance: 0.02, thinkMin: 0.18, thinkMax: 0.42, color: "#ff4d6d", avatar: "👾" }
};
const BOT_LEVEL_KEYS = ["easy", "medium", "hard"];
/* Funny robot / AI names, drawn without repeats within a room. */
const BOT_NAME_POOL = {
  easy:   ["Derpy", "Bumblebot", "Clanky", "Ol' Rusty", "Beep-Boop", "Wobbles", "404-Bot", "Buffer"],
  medium: ["Nerdtron", "Cortex", "Mid-GPT", "Spellcheck9", "Data Dan", "Algo", "Byte-Wise", "Circuitney"],
  hard:   ["Chad-9000", "OmniSpell", "GigaByte", "Skynet Jr", "Alphabot", "The Lexicon", "Deep Bluetooth", "MAX-3000"]
};
/* Decide, for one word, whether the bot answers, whether it's right, and how
   long it "thinks". Three independent rng draws so a scripted rng can force
   any outcome in a test (e.g. answer-but-wrong-and-fast). */
function botPlan(level, rng = Math.random) {
  const cfg = BOT_LEVELS[level] || BOT_LEVELS.medium;
  const answer = rng() >= cfg.timeoutChance;           // freeze → natural timeout, just like a human
  const correct = answer && rng() < cfg.acc;
  const thinkFrac = cfg.thinkMin + rng() * (cfg.thinkMax - cfg.thinkMin);
  return { answer, correct, thinkFrac };
}
/* A plausible-but-wrong spelling so a bot miss reads like a real typo, never a
   blank. GUARANTEED to differ from the real word so it always counts as wrong. */
function botWrongGuess(word, rng = Math.random) {
  const w = String(word || "").toLowerCase();
  if (w.length < 2) return w + "e";
  const vowels = "aeiou";
  const i = Math.floor(rng() * w.length);
  const c = w[i];
  if (vowels.includes(c)) {
    const repl = vowels[(vowels.indexOf(c) + 1 + Math.floor(rng() * 3)) % vowels.length];
    const g = w.slice(0, i) + repl + w.slice(i + 1);
    return g === w ? w + "e" : g;
  }
  const mode = Math.floor(rng() * 3);
  if (mode === 0) { const g = w.slice(0, i) + w.slice(i + 1); return (g && g !== w) ? g : w + "s"; }        // drop a letter
  if (mode === 1) { const g = w.slice(0, i) + c + c + w.slice(i + 1); return g !== w ? g : w + "e"; }        // double a letter
  const swap = c === "s" ? "z" : c === "c" ? "k" : c === "k" ? "c" : c === "z" ? "s" : "l";                  // swap a consonant
  const g = w.slice(0, i) + swap + w.slice(i + 1);
  return g === w ? w + "e" : g;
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
  RESTORE_CAPS, clampNum,
  BOT_LEVELS, BOT_LEVEL_KEYS, BOT_NAME_POOL, botPlan, botWrongGuess
};
