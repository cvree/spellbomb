"use strict";
/* =====================================================================
   SPELLBOMB — pure game rules
   Zero-dependency logic shared by server.js and the test suite.
   Everything in here is a pure function of its inputs so it can be
   unit-tested without spinning up sockets, express, or a database.
   ===================================================================== */
const { WORDS } = require("../words.js");
const { HEARTS_MIN, HEARTS_MAX, ENUM_VALUES } = require("../public/js/settings-schema.js");

/* ---------------- names ---------------- */
const NAME_BLOCKLIST = ["fuck","shit","bitch","cunt","nigg","faggot","rape","nazi","hitler","cock","penis","vagin","whore","slut"];
const cleanName = n => {
  const name = String(n || "Player").trim().slice(0, 12) || "Player";
  const low = name.toLowerCase();
  return NAME_BLOCKLIST.some(b => low.includes(b)) ? "Speller" : name;
};

/* ---------------- name easter eggs ----------------
   Secret rewards for naming yourself a magic word. PURE detector (name in,
   reward descriptor out) so the grant logic can be unit-tested without a
   profile store; server.js#applyNameEasterEggs does the actual, idempotent
   mutation. `once` marks a reward that may only ever be granted a single
   time per profile (via a persisted flag of that name) — used for the coin
   drop so it can't be farmed by re-naming. Background unlocks have no `once`
   because granting a background you already own is a harmless no-op. */
const NAME_EASTER_EGGS = {
  cvree: { background: "bg_dev",    label: "🖥️ Dev Vibes profile background" },
  kurbo: { background: "bg_mexico", label: "🇲🇽 Animated México profile background" },
  // Scaled with the chest economy (prices are 40× what they were) so the
  // reward still means roughly what it always meant: a nice head start.
  rich:  { coins: 25000, once: "eggRichClaimed", label: "🪙 25,000 gold" }
};
function nameEasterEgg(name) {
  const key = String(name || "").trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(NAME_EASTER_EGGS, key) ? NAME_EASTER_EGGS[key] : null;
}

/* ---------------- room settings ----------------
   The single source of truth for which VALUES a host may send via
   update_settings lives in public/js/settings-schema.js (shared with the
   client's SETTING_DEFS). Here those value lists become the validator: the
   enum value strings come straight from the schema, and "category" is still
   derived from WORDS so a new word category needs no settings edit. Anything
   not described here is dropped; anything described here is clamped/validated. */
const SETTING_ENUMS = {
  turnStyle: ENUM_VALUES.turnStyle,
  growth:    ENUM_VALUES.growth,
  startTier: ENUM_VALUES.startTier,
  chaos:     ENUM_VALUES.chaos,
  category:  ["mix", ...Object.keys(WORDS)]
  // bombTimer is intentionally NOT host-editable — it's fixed to its default
  // ("mostly" hidden). Any incoming bombTimer patch is dropped by sanitize.
};
// No host-editable booleans anymore (ghost mode + streamer mode were removed).
const SETTING_BOOLS = [];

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
/* ---------------- weekly clock ----------------
   The competitive week runs Monday 00:00 to Sunday 24:00 on the SAME UTC-8
   boundary as the day, so a week never splits a day in half. The key is the
   ISO-ish year+week of the week's Monday ("2026-W31"), which sorts
   lexicographically and is stable across year boundaries — a plain
   week-of-year number would collide every January. */
function weekKey(ts = Date.now()) {
  const s = shift(ts);
  const d = new Date(s);
  // getUTCDay(): 0=Sun..6=Sat. Shift so Monday is 0, then walk back to it.
  const dow = (d.getUTCDay() + 6) % 7;
  const monday = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - dow));
  // ISO week number of that Monday.
  const target = new Date(monday.getTime());
  target.setUTCDate(target.getUTCDate() + 3);              // the Thursday of this week decides the year
  const isoYear = target.getUTCFullYear();
  const firstThursday = new Date(Date.UTC(isoYear, 0, 4));
  firstThursday.setUTCDate(firstThursday.getUTCDate() - ((firstThursday.getUTCDay() + 6) % 7) + 3);
  const week = 1 + Math.round((target - firstThursday) / (7 * DAY_MS));
  return isoYear + "-W" + String(week).padStart(2, "0");
}
function thisWeekKey() { return weekKey(Date.now()); }
/* ms until the next weekly reset boundary (next Monday, same UTC-8 line) */
function msToNextWeeklyReset(ts = Date.now()) {
  const s = shift(ts);
  const d = new Date(s);
  const dow = (d.getUTCDay() + 6) % 7;
  const nextMonday = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - dow + 7);
  return nextMonday - s;
}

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
     avatar        — a CATALOG AVATAR ID (see public/js/avatars.js), picked so
                     each bot reads as a bot at a glance: the Derp Bot gets the
                     dented arcade robot, the Nerd Bot the mad scientist, and
                     the Chad Bot the Ultra Chad it drops from its own Ultra
                     Chest. These are real ids so a bot goes through exactly
                     the same render path as a human — nothing downstream has
                     to special-case a bot's picture. */
/* V5.3: faster + harder, on top of the V5 buff. Think windows are cut
   roughly in half again (bots commit to an answer much sooner — and since
   scheduleBotAnswer paces the typing frames against thinkMs, this also
   makes the visible typing itself noticeably faster) and accuracy climbs
   further while freeze chance keeps shrinking. Tier spread is preserved. */
const BOT_LEVELS = {
  easy:   { label: "Derp Bot", acc: 0.72, timeoutChance: 0.05,  thinkMin: 0.22, thinkMax: 0.42, stumble: 0.45, color: "#3ddc97", avatar: "av_bonk_bot" },
  medium: { label: "Nerd Bot", acc: 0.90, timeoutChance: 0.025, thinkMin: 0.14, thinkMax: 0.28, stumble: 0.18, color: "#ffb703", avatar: "av_eagle" },
  hard:   { label: "Chad Bot", acc: 0.99, timeoutChance: 0.005, thinkMin: 0.08, thinkMax: 0.18, stumble: 0.05, color: "#ff4d6d", avatar: "av_trophy" }
};
const BOT_LEVEL_KEYS = ["easy", "medium", "hard"];
/* Funny robot / AI names, drawn without repeats within a room.
   Easy = derp names, medium/hard = nerd names split by how elite they read.
   NOTE: names must fit the 12-char display budget used everywhere else, so
   the longer entries below are pre-shortened to their 12-char cut. */
const BOT_NAME_POOL = {
  easy: [
    "OopsieBot", "Bonk.exe", "BeepBoopBill", "Clank Hank", "Derp Vader",
    "WobbleBot", "Toaster Todd", "Glitch Gary", "WrongBtnRon", "BloopJenkins",
    "Potato CPU", "Laggy Larry", "WhoopsWalter", "Dizzy Gizmo", "Dropped Dan",
    "Error Earl", "Bonkerton", "SirTripsALot", "Loading…Lou", "ConfusedCarl"
  ],
  medium: [
    "TerminalTim", "WiFi Walter", "Debug Doug", "ClipbrdCarl", "PatchNtPete",
    "Error Eric", "LoadingLarry", "NerdAlrt.exe", "BlutoothBry", "PingPongPaul"
  ],
  hard: [
    "CtrlAltElite", "Algorithm Al", "Syntax Steve", "StackOvrStan", "Cache Money",
    "Decimal Dan", "CaptchaKevin", "QuizKid3000", "Prof Ping", "SpreadshtSam"
  ]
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
/* ---------------- bot typing simulation ----------------
   Humans broadcast typing_preview on every keystroke; bots used to broadcast
   nothing, so a bot turn looked frozen until an answer materialized. This
   builds the keystroke timeline for a bot turn as pure data — an array of
   { text, atFrac } frames where atFrac is a fraction of the bot's think
   window — so the server just schedules emits and the whole thing stays
   unit-testable with an injected rng.
     - Text builds letter-by-letter toward the final guess.
     - Derp-tier bots "stumble": type a wrong letter, pause, backspace it
       (stumble chance per level; each stumble adds 2 extra frames).
     - A frozen bot (plan.answer === false) types 1–3 letters early, stalls,
       then clears — it visibly chokes instead of sitting blank.
     - The LAST frame is always the full guess (or "" for a freeze), and the
       server sends its own final clear right before submitting, mirroring
       the human enter-key flow. */
function botTypingFrames(guess, level, opts = {}, rng = Math.random) {
  const cfg = BOT_LEVELS[level] || BOT_LEVELS.medium;
  const g = String(guess || "").toLowerCase();
  const frames = [];
  const startFrac = 0.06 + rng() * 0.08;          // brief "listening" beat before the first key (V5.3: tightened)
  const endFrac = opts.answer === false ? (0.30 + rng() * 0.25) : 0.94;

  if (opts.answer === false) {                     // freeze: a few keys, then gives up
    const n = Math.max(1, Math.min(3, Math.floor(rng() * 3) + 1));
    for (let i = 1; i <= n; i++) frames.push({ text: g.slice(0, i) });
    frames.push({ text: "" });                     // visible surrender — the fuse does the rest
  } else {
    let shown = "";
    for (let i = 0; i < g.length; i++) {
      if (rng() < cfg.stumble && g[i] !== " ") {   // typo → pause → backspace
        const wrong = "abcdefghijklmnopqrstuvwxyz"[Math.floor(rng() * 26)];
        frames.push({ text: shown + wrong });
        frames.push({ text: shown });
      }
      shown += g[i];
      frames.push({ text: shown });
    }
  }
  // Distribute frames across the window with human-ish jitter, monotonic and
  // strictly inside (startFrac, endFrac] so the final frame lands before submit.
  const span = Math.max(0.05, endFrac - startFrac);
  const n = frames.length;
  frames.forEach((f, i) => {
    const base = startFrac + span * ((i + 1) / n);
    const jitter = (rng() - 0.5) * (span / n) * 0.8;
    f.atFrac = Math.min(endFrac, Math.max(startFrac + 0.01, base + jitter));
  });
  for (let i = 1; i < n; i++) frames[i].atFrac = Math.max(frames[i].atFrac, frames[i - 1].atFrac + 0.004);
  frames[n - 1].atFrac = Math.min(frames[n - 1].atFrac, endFrac);
  return frames;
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

/* ---------------- contextual roasts & praise ----------------
   The base ROASTS/PRAISE/TIMEOUT_LINES pools (still in server.js — they're
   flavor text, not rules) are funny but context-blind: a rookie's very first
   miss gets the same line pool as someone's fifth explosion in a row. These
   specialized pools are checked FIRST, in priority order, against the live
   match state the caller already has on hand (no new state to persist beyond
   what's added below); the generic pool remains the fallback for everything
   else, so existing variety isn't lost, only supplemented.
   Pure: (context, rng, fallbackPool) in, a line out. Testable without a room. */
const ROASTS_FIRST_MISS = [
  "Word one. We did not even make it to word one.",
  "The whole lobby's spelling reputation, gone, on turn one.",
  "History will remember this as the opening move.",
  "Not even a warm-up round survived."
];
const ROASTS_SHORT_WORD = [
  "That word had training wheels and you still fell off.",
  "Kindergarten called. It wants its word back.",
  "That was a short word with a long memory.",
  "Four letters or fewer and still a crime scene."
];
const ROASTS_REPEAT = [
  "Again?! The bomb is starting to feel targeted.",
  "Back-to-back. The alphabet is now personally offended.",
  "Two in a row — this is a losing streak with a fan base now.",
  "The bomb knows your name at this point."
];
const ROASTS_STREAK_BROKEN = [
  "A real streak, gone, just like that.",
  "That streak deserved a better ending.",
  "Momentum: revoked.",
  "So close to a personal record. So, so close."
];
const PRAISE_HOT_STREAK = [
  "UNSTOPPABLE. 🔥",
  "The alphabet has given up trying.",
  "This is not a streak anymore, it's a personality.",
  "Certified spelling menace."
];
const PRAISE_FIRST_CORRECT = [
  "First word down — the comeback starts now.",
  "On the board. Let's go.",
  "First blood (the good kind)."
];
const MISS_STREAK_THRESHOLD = 1;   // 2nd+ consecutive miss (0-indexed count of PRIOR consecutive misses)
const HOT_STREAK_THRESHOLD = 6;    // meaningfully above the existing 🔥x3 marker, so it still feels rare
const STREAK_BROKEN_THRESHOLD = 3; // must have actually been "on a streak" for losing it to sting
const SHORT_WORD_MAX_LEN = 4;

/* ctx: { isFirstTurnOfMatch, wordLen, missStreakBefore, brokenStreak } */
function pickRoast(ctx = {}, fallbackPool, rng = Math.random) {
  const pools = [];
  if (ctx.isFirstTurnOfMatch) pools.push(ROASTS_FIRST_MISS);
  if ((ctx.missStreakBefore || 0) >= MISS_STREAK_THRESHOLD) pools.push(ROASTS_REPEAT);
  if ((ctx.brokenStreak || 0) >= STREAK_BROKEN_THRESHOLD) pools.push(ROASTS_STREAK_BROKEN);
  if (ctx.wordLen != null && ctx.wordLen <= SHORT_WORD_MAX_LEN) pools.push(ROASTS_SHORT_WORD);
  const pool = pools.length ? pools[Math.floor(rng() * pools.length)] : fallbackPool;
  return pool[Math.floor(rng() * pool.length)];
}
/* ctx: { correctStreak, isFirstCorrectOfMatch } */
function pickPraise(ctx = {}, fallbackPool, rng = Math.random) {
  const pools = [];
  if ((ctx.correctStreak || 0) >= HOT_STREAK_THRESHOLD) pools.push(PRAISE_HOT_STREAK);
  else if (ctx.isFirstCorrectOfMatch) pools.push(PRAISE_FIRST_CORRECT);
  const pool = pools.length ? pools[Math.floor(rng() * pools.length)] : fallbackPool;
  return pool[Math.floor(rng() * pool.length)];
}

/* ---------------- global leaderboard ----------------
   THE LIFETIME-MEMORY RULE: anyone who has ever FINISHED a game is on the
   board, forever. The old filter was lp > 0, and solo (vs-bots) games award
   0 LP by design — so a one-time solo player was permanently invisible even
   though their profile is stored forever. Eligibility is now gamesPlayed,
   which every finished game increments (solo included). Sort order:
   LP desc → wins → total correct words → most recently seen. Pure so the
   inclusion rule is pinned by a unit test and can't silently regress. */
function leaderboardEligible(p) { return !!p && (p.gamesPlayed || 0) > 0; }
function sortLeaderboard(list) {
  return [...list].filter(leaderboardEligible).sort((a, b) =>
    ((b.lp || 0) - (a.lp || 0)) ||
    ((b.wins || 0) - (a.wins || 0)) ||
    ((b.totalCorrect || 0) - (a.totalCorrect || 0)) ||
    ((b.lastPlayed || 0) - (a.lastPlayed || 0)));
}
/* A player's 1-based position in an ALREADY-SORTED full board (not a
   top-50 slice) — 0 if absent. This is what lets the client say "you're
   #137" for anyone outside the visible top 50, instead of only ever
   knowing about whoever fit on the page. */
function leaderboardRank(sortedList, id) {
  if (!id) return 0;
  const i = sortedList.findIndex(p => p.id === id);
  return i === -1 ? 0 : i + 1;
}

/* ---------------- emotes & quick responses ----------------
   A party-game reaction system, NOT a chat app. The client may only send an
   ID; the server resolves that ID against these catalogs and broadcasts the
   CATALOG data — so arbitrary text can never transit the wire, no matter
   what a hostile client stuffs into the payload.
     - QUICK_RESPONSES: fixed, always available to everyone, plain bubbles.
     - EMOTES: static emoji cosmetics. price 0 = free/default (usable by
       all); price > 0 = shop unlock, ownership checked server-side per
       send. `effect` is one of a SMALL shared set of lightweight CSS
       animations (pop / bounce / sparkle) — there are no per-emote video
       or GIF assets, no bespoke animation files. Simple on purpose: a
       reaction should read in half a second, not perform a routine.
   Pure so every rule here is unit-testable. */
const EMOTE_EFFECTS = ["pop", "bounce", "sparkle"];
const QUICK_RESPONSES = [
  { id: "qr_goodspell", text: "Good spell!", emoji: "✨" },
  { id: "qr_goodgame",  text: "Good game!",  emoji: "🤝" },
  { id: "qr_wow",       text: "Wow!",        emoji: "🤩" },
  { id: "qr_oops",      text: "Oops!",       emoji: "🫢" },
  { id: "qr_haha",      text: "Haha!",       emoji: "😂" },
  { id: "qr_closeone",  text: "Close one!",  emoji: "😅" },
  { id: "qr_nicetry",   text: "Nice try!",   emoji: "👏" },
  { id: "qr_uhoh",      text: "Uh oh!",      emoji: "😬" }
];
/* V6: emotes are NOT purchasable — they unlock by playing. Each carries a
   declarative `unlock` condition checked against profile stats, with a
   human label the shop shows on locked tiles. Unlocks are DERIVED from
   stats every time (never stored), so they can't desync, can't be forged
   via the backup restore, and need no purchase flow at all. Legacy: any id
   already sitting in prof.owned.emotes (bought in the brief paid era) stays
   unlocked forever — nobody's spent coins evaporate. */
const EMOTES = [
  // starters — everyone has these from game one
  { id: "em_wave",     type: "emote", key: "wave",     name: "Wave",       emoji: "👋", rarity: "common",    effect: "pop",     unlock: { type: "free",       label: "Starter" } },
  { id: "em_thumbs",   type: "emote", key: "thumbs",   name: "Thumbs Up",  emoji: "👍", rarity: "common",    effect: "pop",     unlock: { type: "free",       label: "Starter" } },
  { id: "em_heart",    type: "emote", key: "heart",    name: "Heart",      emoji: "❤️", rarity: "common",    effect: "bounce",  unlock: { type: "free",       label: "Starter" } },
  // earned by playing
  { id: "em_confetti", type: "emote", key: "confetti", name: "Confetti",   emoji: "🎉", rarity: "rare",      effect: "sparkle", unlock: { type: "wins",       n: 1,   label: "Win 1 game" } },
  { id: "em_fire",     type: "emote", key: "fire",     name: "On Fire",    emoji: "🔥", rarity: "rare",      effect: "bounce",  unlock: { type: "bestStreak", n: 8,   label: "Spell 8 in a row" } },
  { id: "em_skull",    type: "emote", key: "skull",    name: "Dead 💀",    emoji: "💀", rarity: "rare",      effect: "pop",     unlock: { type: "eliminations", n: 10, label: "Get blown up 10 times" } },
  { id: "em_popcorn",  type: "emote", key: "popcorn",  name: "Popcorn",    emoji: "🍿", rarity: "epic",      effect: "sparkle", unlock: { type: "gamesPlayed", n: 15,  label: "Play 15 games" } },
  { id: "em_mind",     type: "emote", key: "mind",     name: "Mind Blown", emoji: "🤯", rarity: "epic",      effect: "pop",     unlock: { type: "totalCorrect", n: 100, label: "Spell 100 words" } },
  { id: "em_clown",    type: "emote", key: "clown",    name: "Clownery",   emoji: "🤡", rarity: "epic",      effect: "bounce",  unlock: { type: "beatBot",    level: "medium", label: "Beat a Nerd Bot" } },
  { id: "em_crown",    type: "emote", key: "crown",    name: "Crowned",    emoji: "👑", rarity: "legendary", effect: "sparkle", unlock: { type: "lp",         n: 30,  label: "Reach 30 ⭐" } },
  { id: "em_ghost",    type: "emote", key: "ghostjig", name: "Ghost Jig",  emoji: "👻", rarity: "legendary", effect: "bounce",  unlock: { type: "beatBot",    level: "hard", label: "Beat a Chad Bot" } }
];
const FREE_EMOTE_IDS = EMOTES.filter(e => e.unlock.type === "free").map(e => e.id);
const EMOTE_COOLDOWN_MS = 1500;   // per-player send rate limit
const MAX_EQUIPPED_EMOTES = 3;    // loadout size — pick which 3 ride with you

/* Is ONE emote unlocked for this profile? Pure: stats in, boolean out. */
function emoteUnlocked(em, prof) {
  if (!em) return false;
  const u = em.unlock || {};
  if (u.type === "free") return true;
  if (!prof) return false;
  if (Array.isArray(prof.owned && prof.owned.emotes) && prof.owned.emotes.includes(em.id)) return true; // legacy purchases honored
  switch (u.type) {
    case "wins":         return (prof.wins || 0) >= u.n;
    case "lp":           return (prof.lp || 0) >= u.n;
    case "gamesPlayed":  return (prof.gamesPlayed || 0) >= u.n;
    case "totalCorrect": return (prof.totalCorrect || 0) >= u.n;
    case "bestStreak":   return (prof.bestStreak || 0) >= u.n;
    case "eliminations": return (prof.eliminations || 0) >= u.n;
    case "beatBot":      return ((prof.botWins || {})[u.level] || 0) >= 1;
    default: return false;
  }
}
function unlockedEmoteIds(prof) { return EMOTES.filter(e => emoteUnlocked(e, prof)).map(e => e.id); }

/* Sanitize a requested emote loadout: known ids only, unlocked only,
   deduped, capped at MAX_EQUIPPED_EMOTES. Never throws, always returns a
   valid array. Preserves the caller's order (their chosen slot order). */
function sanitizeEquippedEmotes(ids, prof) {
  if (!Array.isArray(ids)) return [...FREE_EMOTE_IDS];
  const unlocked = new Set(unlockedEmoteIds(prof));
  const out = [];
  for (const id of ids) {
    if (typeof id !== "string" || out.includes(id) || !unlocked.has(id)) continue;
    out.push(id);
    if (out.length >= MAX_EQUIPPED_EMOTES) break;
  }
  return out;
}

/* Validate ONE reaction send. Returns { ok:false, error } or a fully
   server-resolved payload — the caller must broadcast only these fields,
   never anything from the client's message. usableIds = the sender's
   EQUIPPED loadout (only equipped emotes are sendable in game). */
function validateEmote(payload, usableIds = []) {
  if (!payload || typeof payload !== "object") return { ok: false, error: "invalid" };
  const id = payload.id;
  if (typeof id !== "string" || id.length > 32) return { ok: false, error: "invalid" };
  const qr = QUICK_RESPONSES.find(q => q.id === id);
  if (qr) return { ok: true, kind: "quick", id: qr.id, text: qr.text, emoji: qr.emoji };
  const em = EMOTES.find(e => e.id === id);
  if (!em) return { ok: false, error: "invalid" };
  if (!usableIds.includes(em.id)) return { ok: false, error: "locked" };
  return { ok: true, kind: "emote", id: em.id, emoji: em.emoji, effect: em.effect, name: em.name };
}

/* ---------------- profile backup restore caps ----------------
   The browser-side backup exists for the "server lost its data" case.
   Caps are deliberately modest: a forged backup should never mint more
   than a decent week of honest play. Restores are logged server-side. */
const RESTORE_CAPS = {
  // Post-chest-economy gold cap. Honest committed play earns roughly 37k
  // gold a week (see scripts/economy-sim.js), so 50,000 is "a good week",
  // in the same spirit the original 5,000 cap was set with.
  coins: 50000,
  // Pre-economy backups are still clamped by the ORIGINAL cap before being
  // converted, so an old forged backup can't out-earn a new one.
  legacyCoins: 5000,
  lp: 2000, wins: 500, gamesPlayed: 5000,
  bestStreak: 50, totalCorrect: 50000, dailyStreak: 365, dailyTotal: 400
};
const clampNum = (v, max) => Math.max(0, Math.min(max, Math.floor(Number(v) || 0)));

module.exports = {
  NAME_BLOCKLIST, cleanName,
  NAME_EASTER_EGGS, nameEasterEgg,
  SETTING_ENUMS, SETTING_BOOLS, HEARTS_MIN, HEARTS_MAX, sanitizeSettings,
  DAILY_RESET_UTC_OFFSET_H, dayKey, todayKey, yesterdayKey, msToNextDailyReset,
  weekKey, thisWeekKey, msToNextWeeklyReset,
  DAILY_KEEP_STREAK_MIN, nextStreak,
  PER_WORD_MS_CAP, perWordMs,
  RESTORE_CAPS, clampNum,
  BOT_LEVELS, BOT_LEVEL_KEYS, BOT_NAME_POOL, botPlan, botWrongGuess, botTypingFrames,
  pickRoast, pickPraise,
  ROASTS_FIRST_MISS, ROASTS_SHORT_WORD, ROASTS_REPEAT, ROASTS_STREAK_BROKEN,
  PRAISE_HOT_STREAK, PRAISE_FIRST_CORRECT,
  MISS_STREAK_THRESHOLD, HOT_STREAK_THRESHOLD, STREAK_BROKEN_THRESHOLD, SHORT_WORD_MAX_LEN,
  leaderboardEligible, sortLeaderboard, leaderboardRank,
  QUICK_RESPONSES, EMOTES, EMOTE_EFFECTS, FREE_EMOTE_IDS, EMOTE_COOLDOWN_MS, MAX_EQUIPPED_EMOTES,
  validateEmote, emoteUnlocked, unlockedEmoteIds, sanitizeEquippedEmotes
};
