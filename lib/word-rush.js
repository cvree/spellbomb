"use strict";
/* ============================================================================
   WORD RUSH — the rules engine.

   THE MODE, in one line: seven letters, every word STARTS with the centre one,
   sixty seconds, find more words than your friends.

   THE DESIGN GOAL, in one line: every few seconds, somebody should say
   "OH SHIT" out loud.

   Everything in this file is PURE. No sockets, no timers, no room objects —
   just functions from state to verdicts. That is not tidiness for its own
   sake: this module decides who won, and "who won" is exactly the thing that
   must be reproducible in a unit test rather than argued about after a match.
   The server owns the clock and the state; this owns the rules.

   THE FOUR THINGS THAT MAKE THE MINUTE FEEL ALIVE, and where each lives:

     1. SCORING with a swing (`judge`). Longer is better, pangrams are a
        jackpot, and HEAT multiplies both. A quiet player who lands a pangram
        while hot can take the lead from nowhere — that is the comeback
        pressure the whole mode is tuned around, and it is why the multiplier
        applies to the pangram bonus too rather than just the base.

     2. THE COMBO (`heatMult`, `comboTier`, `chainEndsAt`). Finds inside
        HEAT_WINDOW_MS of each other chain up. The chain is what turns "I found
        a word" into "don't stop, don't stop, DON'T STOP" — and it decays on the
        clock, not on a mistake, so a wrong guess never punishes the player who
        is typing fastest.

        A number is not a combo. Three things make it one, and all three are
        here rather than in the client so the room can never disagree about
        them: the multiplier (`heatMult`), the NAME of the rung you are on
        (`comboTier` — NICE, ON FIRE, UNSTOPPABLE), and the exact server
        instant the combo dies if you find nothing (`chainEndsAt`, returned by
        `judge`). The last one is the whole feeling: the client can draw the
        combo draining in real time against the room's clock, so a streak is
        something you can watch running out rather than something that has
        silently already gone.

     3. ANNOUNCEMENTS (`raceCalls`). The scoreboard is not allowed to change
        silently. Lead changes, pangrams, streaks, milestones and a closing gap
        are all called out BY NAME, because the fun of this mode is social:
        you are not racing a number, you are racing Bob.

     4. AWARDS + the WORD WALL (`awardsFor`, `wordWall`). The round ends and
        the argument begins. Everybody gets a title, everybody sees which of
        their words nobody else found, and everybody sees the beautiful word
        the whole room walked past.

   WHAT THIS MODULE DELIBERATELY NEVER DOES: reveal one player's words to
   another while a round is live. `judge` answers about YOUR submission only,
   and the live standings carry scores and counts — never letters. The wall is
   built once, at the end, by `wordWall`. That rule is the mode's only real
   secret-keeping requirement and it is enforced by shape, not by discipline.
   ============================================================================ */

/* ---------------- board + clock constants ---------------- */
const LETTERS = 7;                 // a honeycomb is one centre + six petals
const MIN_WORD_LEN = 4;            // three-letter words make the first ten seconds a crawl
const ROUND_MS = 60000;            // the sixty seconds the whole mode is named after
const ROUND_OPTIONS = [1, 3];      // the mode, or a best-of for a room that asked for one
/* ONE round is the mode. Sixty seconds, one board, a winner — that is the whole
   pitch, and it is the shape somebody expects when they pick "Word Rush" off a
   menu. Three rounds is a thing a lobby opts into deliberately; until they do,
   nothing in the UI should even mention rounds, because there is no second one
   to mention. */
const DEFAULT_ROUNDS = 1;
const INTERMISSION_MS = 9000;      // between rounds: standings, breathing, trash talk
const FINAL_COUNTDOWN_MS = 10000;  // when the screen turns red and the room starts yelling

/* ---------------- scoring ----------------
   The curve is steep on purpose. A four-letter word is a heartbeat; a
   nine-letter word is an event. If the difference between them were small,
   the optimal play would be to spam short words, and the mode would be a
   typing-speed test rather than a word game. */
const BASE_BY_LEN = { 4: 10, 5: 20, 6: 35, 7: 55, 8: 80, 9: 110 };
const PER_LETTER_OVER_9 = 40;
const PANGRAM_BONUS = 150;         // the jackpot — bigger than any single word

/* HEAT. The chain counts consecutive finds, each within HEAT_WINDOW_MS of the
   one before. Indexed by chain length, clamped at the top. Two finds are not a
   streak, so the ladder stays flat until the third — the multiplier should
   feel earned the first time a player sees it. */
const HEAT_WINDOW_MS = 6500;
const HEAT_LADDER = [1, 1, 1, 1.25, 1.5, 2, 2.5, 3];
const HEAT_MAX = HEAT_LADDER[HEAT_LADDER.length - 1];

/* THE RUNGS, BY NAME. A multiplier is a number and a number is a fact; a name
   is a thing a player says out loud. Every rung the chain climbs has one, and
   the ladder deliberately starts at TWO — below the first multiplier — because
   the moment a combo becomes worth chasing is the moment it is first
   acknowledged, not the moment it first pays. Two words back to back gets a
   NICE and no extra points, and that is the hook: you have started something.

   Named here rather than in the client because the announcer says these words
   to the whole room (`raceCalls`) at the same time your own screen does, and a
   room where two screens call the same streak different things is a room
   arguing about the UI instead of about the board. */
const COMBO_TIERS = [
  { at: 2, key: "nice",    label: "NICE",        emoji: "\u2728" },
  { at: 3, key: "sweet",   label: "SWEET",       emoji: "\uD83D\uDCAB" },
  { at: 4, key: "fire",    label: "ON FIRE",     emoji: "\uD83D\uDD25" },
  { at: 5, key: "blazing", label: "BLAZING",     emoji: "\uD83C\uDF0B" },
  { at: 6, key: "unreal",  label: "UNREAL",      emoji: "\u26A1" },
  { at: 7, key: "godly",   label: "UNSTOPPABLE", emoji: "\uD83D\uDC51" },
  { at: 9, key: "cosmic",  label: "SPELLBOUND",  emoji: "\uD83C\uDF1F" }
];
/* The rung a chain of `n` is standing on, or null below the first one. The
   multiplier rides along so a caller can never pair the right name with the
   wrong number. */
function comboTier(chain) {
  const n = Math.max(0, Math.floor(Number(chain) || 0));
  let def = null;
  for (const d of COMBO_TIERS) if (n >= d.at) def = d;
  if (!def) return null;
  return { key: def.key, label: def.label, emoji: def.emoji, at: def.at, chain: n, mult: heatMult(n) };
}

function baseScore(word) {
  const n = String(word || "").length;
  if (n < MIN_WORD_LEN) return 0;
  if (BASE_BY_LEN[n] != null) return BASE_BY_LEN[n];
  return BASE_BY_LEN[9] + (n - 9) * PER_LETTER_OVER_9;
}
function isPangram(word, letters) {
  const set = new Set(String(word || ""));
  if (set.size !== LETTERS) return false;
  if (!letters) return true;                     // caller already knows the word is on-board
  const board = new Set(letters);
  for (const ch of set) if (!board.has(ch)) return false;
  return true;
}
/* The multiplier for a chain of `n` consecutive quick finds. */
function heatMult(chain) {
  const n = Math.max(0, Math.floor(chain || 0));
  return HEAT_LADDER[Math.min(n, HEAT_LADDER.length - 1)];
}
/* What one word is worth, all in. The multiplier covers the pangram bonus as
   well as the base — see the header: this is the comeback lever. */
function scoreFor(word, { pangram = false, chain = 0 } = {}) {
  const mult = heatMult(chain);
  const base = baseScore(word);
  const bonus = pangram ? PANGRAM_BONUS : 0;
  return { base, bonus, mult, points: Math.round((base + bonus) * mult) };
}
/* Every point on a board, if somebody found literally everything with no heat.
   Used for the progress ladder and for "you got 62% of this board" bragging —
   never as a target anybody is expected to hit. */
function perfectScore(words) {
  let total = 0;
  for (const w of words || []) total += baseScore(w) + (new Set(w).size === LETTERS ? PANGRAM_BONUS : 0);
  return total;
}

/* ---------------- the progress ladder ----------------
   A solo-feeling goal inside a race, so a player who is never going to catch
   the leader still has something climbing. Thresholds are fractions of the
   board's perfect score; the labels escalate the way a spelling game's should. */
const LADDER = [
  { key: "spark",   label: "Warming Up",  at: 0 },
  { key: "solid",   label: "Solid",       at: 0.06 },
  { key: "sharp",   label: "Sharp",       at: 0.13 },
  { key: "hot",     label: "On Fire",     at: 0.22 },
  { key: "wicked",  label: "Wicked",      at: 0.33 },
  { key: "genius",  label: "GENIUS",      at: 0.48 },
  { key: "legend",  label: "LEGENDARY",   at: 0.66 }
];
function ladderRank(score, perfect) {
  const frac = perfect > 0 ? (score || 0) / perfect : 0;
  let idx = 0;
  for (let i = 0; i < LADDER.length; i++) if (frac >= LADDER[i].at) idx = i;
  const next = LADDER[idx + 1] || null;
  /* `at` is the score THIS rung started at, and `next.at` the score the next
     one starts at. Both absolute, both in points, because the client draws a
     bar showing progress THROUGH the current rung — and a bar that has to
     reverse-engineer its own start out of a fraction and a board total is a
     bar that will eventually disagree with the label above it. Two numbers on
     the wire costs nothing and makes the arithmetic impossible to get wrong. */
  return {
    key: LADDER[idx].key, label: LADDER[idx].label, index: idx, frac,
    at: Math.ceil(LADDER[idx].at * perfect),
    next: next ? { key: next.key, label: next.label, at: Math.ceil(next.at * perfect) } : null
  };
}

/* ---------------- submissions ----------------
   `judge` is the whole validator. It answers about ONE player's guess against
   ONE board, and it is the only place a submission can earn points.

   The rejection reasons are separate values rather than one "nope" because
   the client says something different (and funnier) for each, and because
   "you already found that" must never sound like "that is not a word". */
const REJECT = {
  SHORT: "short",          // under four letters
  NO_CENTER: "no-center",  // did not START with the centre letter — the one rule everybody forgets
  OFF_BOARD: "off-board",  // used a letter that is not on the honeycomb
  UNKNOWN: "unknown",      // not a word this board spells, in any dictionary we ship
  DUPLICATE: "duplicate"   // you already have it
};

function normalizeGuess(raw) {
  return String(raw == null ? "" : raw).toLowerCase().normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")   // fold accents — nobody types "café" on purpose here
    .replace(/[^a-z]/g, "")
    .slice(0, 24);
}

/**
 * Judge one submission.
 *
 * `puzzle.wordSet` is the UNION of the board's curated answers and every other
 * real word the honeycomb spells — inflections, variants and the rarer tail,
 * across five regional spellings (see lib/rush-puzzles.js). Judging against the
 * union rather than the curated list is deliberate: being told that a real word
 * you just spelled correctly is not a word is the most infuriating thing a word
 * game can do. The curated list still decides the perfect score and the results
 * wall, so a generous validator costs the puzzle nothing.
 *
 * @param {{center:string, letters:string[], wordSet:Set<string>}} puzzle
 * @param {string} raw                       what the player typed
 * @param {{found:Set<string>|string[], chain:number, lastFindAt:number}} state  their round state
 * @param {number} nowMs                     server clock
 * @returns {{ok:boolean, word:string, reason?:string, pangram?:boolean,
 *             base?:number, bonus?:number, mult?:number, points?:number,
 *             chain?:number, chainBroken?:boolean}}
 */
function judge(puzzle, raw, state, nowMs) {
  const word = normalizeGuess(raw);
  // `found` may be a Set or a plain array — the server keeps the player's
  // words in submission order (the results screen shows them that way) and
  // this should not force it to keep a second copy just to be asked a
  // question. Both shapes answer "do I have this word" perfectly well.
  const found = (state && state.found) || [];
  const already = w => (typeof found.has === "function" ? found.has(w) : found.indexOf(w) !== -1);
  if (word.length < MIN_WORD_LEN) return { ok: false, word, reason: REJECT.SHORT };
  /* The centre letter is the word's FIRST letter, not merely somewhere in it.
     That single change is what gives the board a shape you can search: instead
     of scanning seven letters for anything at all, every player is hunting down
     the same opening, and two people racing the same prefix is a race you can
     feel. It also makes the rule checkable at a glance — the hex is lit, the
     first key you press either matches it or it does not. */
  if (word[0] !== puzzle.center) return { ok: false, word, reason: REJECT.NO_CENTER };
  const board = new Set(puzzle.letters);
  for (const ch of word) if (!board.has(ch)) return { ok: false, word, reason: REJECT.OFF_BOARD };
  if (already(word)) return { ok: false, word, reason: REJECT.DUPLICATE };
  if (!puzzle.wordSet.has(word)) return { ok: false, word, reason: REJECT.UNKNOWN };

  /* The chain lives on the clock, not on accuracy. A player hammering guesses
     and missing keeps their heat as long as the finds keep landing — being
     wrong is already its own punishment (time), and stacking a scoring penalty
     on top of it is what would make people stop typing. */
  const gap = nowMs - (state && state.lastFindAt ? state.lastFindAt : -Infinity);
  const continued = gap <= HEAT_WINDOW_MS;
  const chain = continued ? (state.chain || 0) + 1 : 1;
  const pangram = isPangram(word);
  const s = scoreFor(word, { pangram, chain });
  /* WHEN THE COMBO DIES, as an absolute instant on the SERVER's clock — not a
     duration the client has to start counting the moment a packet happens to
     land. A round trip is 40ms on a good connection and 400ms on a train, and
     a combo meter that quietly grants a slow connection an extra third of a
     second is a combo meter that lies to everybody else. Sent, not inferred. */
  const chainEndsAt = nowMs + HEAT_WINDOW_MS;
  return { ok: true, word, pangram, chain, chainBroken: !continued, chainEndsAt, tier: comboTier(chain), ...s };
}

/* ---------------- standings ----------------
   Ties break on words found, then on the longest word, then on name, so the
   order is total and two clients can never render a different podium. */
function standings(players) {
  return [...(players || [])].sort((a, b) =>
    (b.score || 0) - (a.score || 0) ||
    (b.words || 0) - (a.words || 0) ||
    (b.longest || 0) - (a.longest || 0) ||
    String(a.name || "").localeCompare(String(b.name || ""))
  ).map((p, i) => ({ ...p, place: i + 1 }));
}

/* ---------------- the announcer ----------------
   `raceCalls` diffs two standings snapshots and returns the things worth
   yelling about. Pure, so the "2 POINTS SEPARATE THE TOP TWO" line can be
   tested rather than eyeballed at 3am in a live lobby.

   Every call carries a `key`. The server uses it to rate-limit — a lead that
   changes hands four times in six seconds is thrilling; four identical
   banners in six seconds is noise. */
const CLOSE_GAP = 25;              // points — under this the top two are "neck and neck"
const MILESTONES = [250, 500, 1000, 1750];

function raceCalls(before, after, opts = {}) {
  const out = [];
  const prev = new Map((before || []).map(p => [p.id, p]));
  const now = standings(after || []);
  const leader = now[0], runnerUp = now[1];
  const prevOrder = standings(before || []);
  const prevLeader = prevOrder[0];

  if (leader && (leader.score || 0) > 0) {
    /* Two different events, and they must not share a line — or a key, or the
       rate limiter would swallow the second one:
         · FIRST BLOOD  — nobody had scored, now somebody has
         · AN OVERTAKE  — the name at the top actually changed hands
       Everything else (the leader extending their lead) is not news. */
    const hadLeader = prevLeader && (prevLeader.score || 0) > 0;
    if (!hadLeader) out.push({ key: "first", tone: "good", text: `${up(leader.name)} IS ON THE BOARD FIRST!` });
    else if (prevLeader.id !== leader.id) out.push({ key: "lead", tone: "big", text: `${up(leader.name)} TOOK THE LEAD!` });
  }
  for (const p of now) {
    const was = prev.get(p.id);
    const gainedPangram = (p.pangrams || 0) > ((was && was.pangrams) || 0);
    if (gainedPangram) out.push({ key: "pangram:" + p.id, tone: "jackpot", text: `${up(p.name)} FOUND A PANGRAM!` });
    /* A streak is announced BY THE NAME OF ITS RUNG, so the word the room
       hears is the word on the streaking player's own screen. Only on even
       rungs from four up: every rung would be a banner every two seconds. */
    const chain = p.chain || 0;
    if (chain >= 4 && chain > ((was && was.chain) || 0) && chain % 2 === 0) {
      const tier = comboTier(chain);
      out.push({ key: "heat:" + p.id, tone: "hot", text: `${up(p.name)} IS ${tier ? tier.label : "ON FIRE"} — ${chain} IN A ROW!` });
    }
    for (const m of MILESTONES) {
      if ((p.score || 0) >= m && ((was && was.score) || 0) < m) {
        out.push({ key: "milestone:" + m + ":" + p.id, tone: "good", text: `${up(p.name)} BROKE ${m} POINTS!` });
      }
    }
  }
  if (leader && runnerUp) {
    const gap = (leader.score || 0) - (runnerUp.score || 0);
    const wasGap = prevLeader && prevOrder[1] ? (prevLeader.score || 0) - (prevOrder[1].score || 0) : Infinity;
    if (gap > 0 && gap <= CLOSE_GAP && wasGap > CLOSE_GAP && (leader.score || 0) > 0) {
      out.push({ key: "close", tone: "tense", text: `${gap} POINT${gap === 1 ? "" : "S"} SEPARATE THE TOP TWO!` });
    }
  }
  if (opts.msLeft != null && opts.msLeft <= FINAL_COUNTDOWN_MS && opts.msLeft > FINAL_COUNTDOWN_MS - 1200 && leader) {
    out.push({ key: "final", tone: "danger", text: "TEN SECONDS — TYPE FASTER!" });
  }
  return out;
}
function up(name) { return String(name || "SOMEBODY").toUpperCase(); }

/* ---------------- awards ----------------
   Everybody leaves with a title. That is the point: an award nobody can lose
   is a joke, and an award only the winner gets is a scoreboard. These are a
   mix — three you earn, two you fall into, and a couple you would rather not
   have. Each is handed to exactly one player (ties broken deterministically by
   the standings order) so the results screen is a list of names, not a matrix.

   `rows` is one entry per player for the WHOLE MATCH:
     {id, name, bot, score, words:[..], pangrams:n, misses:n, bestChain:n,
      uniques:[..], longest:"word", firstFindMs:n}
*/
const AWARD_DEFS = [
  { id: "pangram_hunter", emoji: "🐝", label: "Pangram Hunter", blurb: "found the most pangrams",
    pick: rows => best(rows, r => r.pangrams || 0, 1) },
  { id: "word_machine", emoji: "⚙️", label: "Word Machine", blurb: "found the most words",
    pick: rows => best(rows, r => (r.words || []).length, 5) },
  { id: "longest_word", emoji: "📏", label: "Longest Word", blurb: "the biggest word of the match",
    pick: rows => best(rows, r => (r.longest || "").length, 6),
    detail: r => (r.longest || "").toUpperCase() },
  { id: "rare_find", emoji: "💎", label: "Rare Find", blurb: "found words nobody else did",
    pick: rows => best(rows, r => (r.uniques || []).length, 1),
    detail: r => `${(r.uniques || []).length} nobody else found` },
  { id: "perfect_run", emoji: "✨", label: "Perfect Run", blurb: "never typed a wrong word",
    pick: rows => {
      const clean = rows.filter(r => (r.misses || 0) === 0 && (r.words || []).length >= 5);
      return best(clean, r => (r.words || []).length, 5);
    } },
  { id: "fast_starter", emoji: "🚀", label: "Fast Starter", blurb: "first word on the board",
    pick: rows => {
      const started = rows.filter(r => Number.isFinite(r.firstFindMs));
      if (!started.length) return null;
      return started.reduce((a, b) => (b.firstFindMs < a.firstFindMs ? b : a));
    },
    detail: r => `${(r.firstFindMs / 1000).toFixed(1)}s in` },
  { id: "hot_streak", emoji: "🔥", label: "Hot Streak", blurb: "the longest unbroken run",
    pick: rows => best(rows, r => r.bestChain || 0, 4),
    detail: r => `${r.bestChain} in a row` },
  { id: "keyboard_smasher", emoji: "⌨️", label: "Keyboard Smasher", blurb: "typed the most words that weren't words",
    pick: rows => best(rows, r => r.misses || 0, 8),
    detail: r => `${r.misses} rejected` },
  { id: "slow_burn", emoji: "🐢", label: "Slow Burn", blurb: "saved it all for the end",
    pick: rows => {
      const late = rows.filter(r => (r.words || []).length >= 4 && Number.isFinite(r.firstFindMs) && r.firstFindMs > 18000);
      return best(late, r => r.firstFindMs, 18000);
    } }
];
/* The highest scorer on `metric`, but only if they cleared `floor` — an award
   for "most pangrams: zero" is worse than no award at all. */
function best(rows, metric, floor) {
  let win = null, top = -Infinity;
  for (const r of rows || []) {
    const v = metric(r);
    if (v > top) { top = v; win = r; }
  }
  return win && top >= floor ? win : null;
}
function awardsFor(rows) {
  const ordered = standings(rows.map(r => ({
    id: r.id, name: r.name, score: r.score || 0,
    words: (r.words || []).length, longest: (r.longest || "").length
  }))).map(o => rows.find(r => r.id === o.id));   // deterministic tie-break order
  const out = [];
  const given = new Set();
  for (const def of AWARD_DEFS) {
    const winner = def.pick(ordered);
    if (!winner) continue;
    // One award per player until every award has had a chance — a single
    // runaway winner sweeping all nine makes everyone else's screen empty.
    if (given.has(winner.id) && out.length < ordered.length) continue;
    given.add(winner.id);
    out.push({
      id: def.id, emoji: def.emoji, label: def.label, blurb: def.blurb,
      playerId: winner.id, name: winner.name,
      detail: def.detail ? def.detail(winner) : null
    });
  }
  return out;
}

/* ---------------- the word wall ----------------
   The shared reveal, built once the round is locked. This is where the
   arguing happens, so it answers the four questions people actually ask:
   what did we ALL get, what did only I get, what was the best word in the
   room, and what did we walk straight past.

   `perPlayer` is [{id, name, words:[...]}] across the whole match; `puzzles`
   is every board that was played, so a 3-round match reveals all three. */
function wordWall(puzzles, perPlayer) {
  const counts = new Map();
  for (const p of perPlayer || []) {
    for (const w of new Set(p.words || [])) counts.set(w, (counts.get(w) || 0) + 1);
  }
  const players = (perPlayer || []).length;
  const everyone = [...counts.entries()].filter(([, n]) => players > 1 && n === players).map(([w]) => w).sort(byLen);
  const uniques = (perPlayer || []).map(p => ({
    id: p.id, name: p.name,
    words: [...new Set(p.words || [])].filter(w => counts.get(w) === 1).sort(byLen)
  })).filter(u => u.words.length);
  const allFound = new Set(counts.keys());
  const pangrams = [];
  const missed = [];
  for (const puz of puzzles || []) {
    for (const w of puz.pangrams || []) {
      pangrams.push({ word: w, found: allFound.has(w), by: (perPlayer || []).filter(p => (p.words || []).includes(w)).map(p => p.name) });
    }
    // "Great words everyone missed" is deliberately the LONG ones. Nobody has
    // ever been sad about missing `tota`; missing `interlocked` stings, and
    // stinging is the point.
    for (const w of puz.words || []) if (!allFound.has(w) && w.length >= 6) missed.push(w);
  }
  missed.sort(byLen);
  const longest = [...allFound].sort(byLen).slice(0, 5).map(w => ({
    word: w, by: (perPlayer || []).filter(p => (p.words || []).includes(w)).map(p => p.name)
  }));
  return { everyone, uniques, longest, pangrams, missed: missed.slice(0, 12), foundTotal: allFound.size };
}
function byLen(a, b) { return b.length - a.length || a.localeCompare(b); }

/* ---------------- bots ----------------
   A Word Rush bot is not solving the board — it is playing a schedule. Given
   a puzzle and a difficulty it draws a plausible set of finds and spreads them
   across the minute, so practising alone still feels like a race with someone.

   Pure, with an injectable rng, so a test can pin exactly what a Chad Bot
   scores on a given board instead of playing a hundred matches to find out.
   Deliberately weighted toward SHORT words: bots that reliably find nine-letter
   words are not fun to lose to, and a human's big word should always be the
   biggest thing on the board. */
const BOT_RUSH = {
  easy:   { rate: 0.16, longBias: 0.10, pangram: 0.02, jitter: 0.55 },
  medium: { rate: 0.30, longBias: 0.26, pangram: 0.12, jitter: 0.40 },
  hard:   { rate: 0.46, longBias: 0.42, pangram: 0.30, jitter: 0.28 }
};
function botFindPlan(puzzle, level, roundMs = ROUND_MS, rng = Math.random) {
  const cfg = BOT_RUSH[level] || BOT_RUSH.medium;
  const pool = (puzzle.words || []).filter(w => !(puzzle.pangrams || []).includes(w));
  const picks = [];
  const wanted = Math.max(1, Math.round(pool.length * cfg.rate));
  const seen = new Set();
  for (let i = 0; i < wanted * 3 && picks.length < wanted; i++) {
    const w = pool[Math.floor(rng() * pool.length)];
    if (!w || seen.has(w)) continue;
    // Long words are rarer for bots: a coin-flip against longBias gates
    // anything above six letters.
    if (w.length > 6 && rng() > cfg.longBias) continue;
    seen.add(w); picks.push(w);
  }
  if ((puzzle.pangrams || []).length && rng() < cfg.pangram) picks.push(puzzle.pangrams[0]);
  /* Spread the finds over the round with a warm-up and a late surge, because a
     bot that scores linearly is a metronome and a metronome is not a rival.
     Everything lands inside the last 1.5s of clock at the latest. */
  const plan = picks.map((word, i) => {
    const frac = (i + 0.5) / picks.length;
    const eased = Math.pow(frac, 0.85);
    const jitter = (rng() - 0.5) * cfg.jitter * (roundMs / picks.length);
    return { word, atMs: Math.max(900, Math.min(roundMs - 1500, Math.round(eased * roundMs + jitter))) };
  }).sort((a, b) => a.atMs - b.atMs);
  return plan;
}

/* ---------------- match bookkeeping ---------------- */
function sanitizeRounds(n) {
  const v = Math.floor(Number(n));
  return ROUND_OPTIONS.includes(v) ? v : DEFAULT_ROUNDS;
}
/* Cumulative match standings from per-round score rows. Comeback potential is
   a scoring property, not a bracket one — every round is worth full points, so
   a pangram in round 3 can still turn a match over. */
function matchStandings(players) {
  return standings(players.map(p => ({
    ...p,
    score: (p.roundScores || []).reduce((a, b) => a + b, 0)
  })));
}

module.exports = {
  LETTERS, MIN_WORD_LEN, ROUND_MS, ROUND_OPTIONS, DEFAULT_ROUNDS, INTERMISSION_MS,
  FINAL_COUNTDOWN_MS, HEAT_WINDOW_MS, HEAT_LADDER, HEAT_MAX, PANGRAM_BONUS,
  BASE_BY_LEN, CLOSE_GAP, MILESTONES, LADDER, REJECT, AWARD_DEFS, BOT_RUSH,
  COMBO_TIERS, comboTier,
  baseScore, isPangram, heatMult, scoreFor, perfectScore, ladderRank,
  normalizeGuess, judge, standings, raceCalls, awardsFor, wordWall,
  botFindPlan, sanitizeRounds, matchStandings
};
