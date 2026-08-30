"use strict";
/* =====================================================================
   SPELLBOMB — THE GAUNTLET (pure rules, zero dependencies on live state)

   WHAT IT IS
   The solo mode the Daily Challenge unlocks. The Daily is ninety seconds
   and the same seven words for the whole world; the Gauntlet is the reason
   you are still here twenty minutes later.

   WHY IT EXISTS
   The retention loop was gated behind other people. Every good reward in
   this game required three humans in a lobby at the same time, which is the
   single hardest thing in the world to arrange — so a player who opened
   SpellBomb alone on a Tuesday did a 90-second Daily and had nothing else
   worth doing. The Gauntlet is the answer to "why open this on a Tuesday",
   and the Daily is the key that opens it: 90 seconds of warm-up unlocks the
   real solo mode for the rest of the day.

   THE ONE MECHANIC THAT MAKES IT ADDICTIVE
   Press-your-luck. It is not an endless list of words with a score at the
   end — that is a typing test. Every five words you clear a FLOOR and the
   game asks you one question:

       BANK what you are holding, or PUSH deeper?

   Banked points are SAFE and become gold. The unbanked POT is not: three
   mistakes and it is gone, all of it. Pushing makes every word after it
   worth more and the clock tighter. That decision, every five words, is
   the whole design. A run is a sequence of small brave choices, and the
   story you tell afterwards is always about the floor you should have
   banked on.

   FAIRNESS, STATED IN CODE
     · The pot is ALWAYS shown. You never lose something you were not
       watching a number for.
     · The wipe rule is one sentence and never changes mid-run.
     · No entry fee, no timers you have to wait out, no way to spend money
       to survive. A run costs nothing but attention.
     · Gold is capped per day (GOLD_DAILY_CAP), published to the client and
       shown before it is hit — not discovered when it silently stops paying.

   EVERY NUMBER A PLAYER FEELS IS A NUMBER A TEST CAN ASSERT. That is the
   house rule in this codebase (see lib/economy.js, public/js/audio-core.js)
   and it is why all of the tuning below is exported data rather than magic
   numbers buried in a handler.
   ===================================================================== */

/* ---------------- shape of a run ---------------- */

const LIVES = 3;                 // three mistakes, then the pot is gone
const FLOOR_SIZE = 5;            // words per floor — the decision cadence
const MAX_DEPTH = 200;           // a hard ceiling so a run always terminates

/* ---------------- the difficulty ladder ----------------
   Each floor names a WINDOW on the spelling-difficulty score from
   lib/word-difficulty.js (0-100ish, where "rhythm" is 62 and "cat" is 0).
   Windows overlap on purpose: a floor should feel like a range of words,
   not a single flavour, and a slightly easy word arriving at depth 14 is a
   gift the player remembers rather than a bug.

   The last entry repeats forever — past floor 6 the game is simply hard,
   and pretending there is a floor 30 tier is a lie the word bank cannot
   back up. */
const FLOOR_BANDS = [
  { min: 0,  max: 30 },   // floor 1 — warm up, nobody dies here
  { min: 18, max: 42 },   // floor 2
  { min: 32, max: 54 },   // floor 3
  { min: 44, max: 64 },   // floor 4
  { min: 54, max: 74 },   // floor 5
  { min: 62, max: 100 }   // floor 6+ — the deep end
];
function bandFor(floor) {
  const i = Math.max(0, Math.min(FLOOR_BANDS.length - 1, Math.floor(floor) - 1));
  return FLOOR_BANDS[i];
}

/* ---------------- the clock ----------------
   The emotional beat this whole game sells is the two seconds between
   hearing a word you half-know and having to commit. The Gauntlet's clock
   is what manufactures that beat on demand, and it tightens as you descend.

   LENGTH GRACE is not generosity, it is fairness: at 4.5 seconds a
   fourteen-letter word is a test of typing speed, not of spelling. Every
   letter past LEN_FREE buys back LEN_GRACE_MS so the clock keeps measuring
   the thing it is supposed to measure. */
const START_MS = 12000;
const FLOOR_STEP_MS = 900;
const MIN_MS = 4500;
const LEN_FREE = 8;
const LEN_GRACE_MS = 260;

function msForWord(floor, word = "") {
  const base = Math.max(MIN_MS, START_MS - (Math.max(1, Math.floor(floor)) - 1) * FLOOR_STEP_MS);
  const over = Math.max(0, String(word).length - LEN_FREE);
  return base + over * LEN_GRACE_MS;
}

/* ---------------- heat: consecutive correct answers ----------------
   Same idea as Word Rush's chain and the streak ladder in the audio core:
   a run of right answers has to be worth more than the same answers spread
   out, or there is no reason to feel anything about the fourth one.

   Capped at HEAT_MAX because an uncapped multiplier turns the last floor
   into the only floor that matters. */
const HEAT_STEP = 0.15;
const HEAT_MAX = 3;
function heatMult(chain) {
  const c = Math.max(0, Math.floor(chain));
  if (c < 2) return 1;
  return Math.min(HEAT_MAX, 1 + (c - 1) * HEAT_STEP);
}

/* ---------------- what a word is worth ----------------
   Three inputs, in descending order of how much a player can feel them:
     · the word's real spelling difficulty (the thing they just beat)
     · how deep they are (the thing they risked to get here)
     · how many floors they have pushed without banking (the brave tax,
       paid back)

   PUSH_BONUS is the mechanical reason to push. Without it, banking every
   floor would be strictly correct and the decision would be fake. */
const BASE_VALUE = 40;
const DIFF_WEIGHT = 1.6;
const FLOOR_WEIGHT = 14;
const PUSH_BONUS = 0.08;         // +8% per floor carried unbanked
const PUSH_BONUS_MAX = 1.2;      // …capped at +120%

/* THE NUMBER THAT MAKES THE DECISION REAL.

   The first cut of this mode paid the push bonus on FUTURE words only, and
   a simulation of it said something damning: banking every single floor was
   strictly the best strategy, at every skill level. The choice the whole
   mode is built around was decoration.

   The fix is the one every press-your-luck game that works has used: the
   thing you are risking has to GROW when you risk it. Push and the pot you
   are already holding goes up by half, immediately, before a single new
   word is asked.

   That turns the prompt into real arithmetic a player can feel without
   doing any: pushing is worth it while you can still afford a mistake, and
   it is a bad idea on your last life. Re-simulated at 800 runs per cell,
   pushing while holding all three lives beats banking every floor by ~8% of
   final gold for a weak speller and ~40% for a strong one — bravery pays
   more the better you are — while pushing every single floor and never
   banking pays exactly nothing, forever. Skill and nerve both matter, and
   recklessness is still ruinous. That is the whole mode in one constant. */
const PUSH_CARRY = 1.5;          // the pot grows 50% the moment you push it

function pushMult(floorsPushed) {
  return 1 + Math.min(PUSH_BONUS_MAX, Math.max(0, Math.floor(floorsPushed)) * PUSH_BONUS);
}

/** Raw value of one correct word, BEFORE heat. */
function wordValue(difficulty, floor, floorsPushed = 0) {
  const d = Math.max(0, Number(difficulty) || 0);
  const f = Math.max(1, Math.floor(floor) || 1);
  const raw = BASE_VALUE + d * DIFF_WEIGHT + f * FLOOR_WEIGHT;
  return Math.round(raw * pushMult(floorsPushed));
}

/** What one correct answer actually adds to the pot. */
function gainFor({ difficulty = 0, floor = 1, floorsPushed = 0, chain = 1 } = {}) {
  return Math.round(wordValue(difficulty, floor, floorsPushed) * heatMult(chain));
}

/* ---------------- gold ----------------
   Only BANKED points pay. The divisor is tuned so a good, brave run lands
   in the same neighbourhood as a strong multiplayer podium (400-650 gold)
   rather than replacing it — the Gauntlet is a reason to play alone, not a
   reason to stop playing together.

   GOLD_DAILY_CAP is the anti-farm guard, and it is deliberately generous
   and VISIBLE. The house position on this (see lib/economy.js ANTI_FARM) is
   that a budget a player can see and plan around is a rule; a budget that
   silently stops paying is a betrayal. */
const GOLD_DIVISOR = 6;
const GOLD_DAILY_CAP = 2500;

function goldFor(banked) {
  return Math.max(0, Math.floor((Math.max(0, Number(banked) || 0)) / GOLD_DIVISOR));
}
/** Gold actually payable once today's cap is taken into account. */
function payableGold(banked, earnedToday = 0) {
  const want = goldFor(banked);
  const left = Math.max(0, GOLD_DAILY_CAP - Math.max(0, Number(earnedToday) || 0));
  return Math.min(want, left);
}

/* ---------------- THE CHEST LADDER ----------------
   WHY THE GAUNTLET PAYS IN CHESTS.

   The mode used to pay one chest, on one condition (a personal best past
   depth 10), and everything else it gave you was a coin trickle. That is
   backwards for a press-your-luck mode: gold is a number that goes up and
   a chest is a thing that gets OPENED, and the opening is the payoff people
   come back for. So the ladder below is the Gauntlet's real reward — the
   gold is now the consolation, not the prize.

   EVERY RUNG IS ONCE PER DAY. Each carries a stable `key` and the server
   spends it through claimOnce("gauntlet:<day>:<key>"), so a second run
   cannot re-earn a rung a first run already took, a double-fired game over
   cannot mint two, and the whole ladder resets with the Daily that unlocks
   it. That is the anti-farm guard, and it is the same one the rest of this
   codebase uses: a budget you can see and plan around.

   The rungs are deliberately of two kinds, because a ladder of one kind is
   a single strategy wearing eight hats:
     · DEPTH rungs pay for going further — the thing the mode measures.
     · NERVE rungs pay for how you got there — banking a pot you pushed
       three floors, a run with no mistakes in it, a record. They are the
       only rewards in the mode that a slow, careful player and a reckless
       one earn differently.

   Nothing here can be bought, waited out, or farmed by repetition. */

/* The floor of the ladder: show up, clear floor one, get something. This is
   the rung that makes "finish the Daily, run the Gauntlet" pay EVERY day
   rather than only on the days you happen to beat your record — which is
   the whole reason the Daily's key is worth turning. */
const RUN_CHEST = "bronze";
const RUN_CHEST_MIN_DEPTH = FLOOR_SIZE;   // clear floor one — not a quit

/* Depth rungs. The gaps widen on purpose: 10 is an ordinary good run, 15 is
   a good one, 25 is the deep end, and 40 is a story. The top rung pays the
   best chest in the game because at depth 40 the word bank is asking for
   things almost nobody spells under a five-second clock. */
const DEPTH_CHESTS = [
  { key: "depth10", depth: 10, chest: "bronze", reason: "Cleared depth 10" },
  { key: "depth15", depth: 15, chest: "silver", reason: "Cleared depth 15" },
  { key: "depth25", depth: 25, chest: "golden", reason: "Depth 25 — the deep end" },
  { key: "depth40", depth: 40, chest: "ultra",  reason: "Depth 40 — almost nobody gets here" }
];

/* Nerve rungs — paid for HOW the run went, not how far it got.

   BEST is the old ladder's only rung and it survives unchanged: beating
   your own record gets harder every time you do it, which is the one
   anti-farm guard that never needs tuning.

   NERVE is the mode's thesis in a reward: it pays only if you pushed the
   pot at least three floors AND then actually banked something. Pushing
   without banking pays exactly nothing here, for the same reason it pays
   nothing in gold.

   FLAWLESS pays for fifteen words with no mistake in them at all, which at
   floor four's clock is a genuinely hard thing to do. */
const BEST_CHEST_MIN_DEPTH = 10;     // below this a "record" is just a first run
const BEST_CHEST = "silver";
const DEEP_CHEST_DEPTH = 25;         // a genuinely deep run
const DEEP_CHEST = "golden";
const NERVE_CHEST = "silver";
const NERVE_FLOORS = 3;              // floors carried unbanked, at any point
const FLAWLESS_CHEST = "golden";
const FLAWLESS_MIN_DEPTH = 15;

/** Every rung of the ladder, in the order a results screen should read it.
    `depth` is present only on the rungs a player can aim at with a number,
    because that is what a progress ladder in the UI can draw. */
function chestLadder() {
  return [
    { key: "run",      chest: RUN_CHEST,      depth: RUN_CHEST_MIN_DEPTH, reason: "Ran the Gauntlet today", kind: "depth" },
    ...DEPTH_CHESTS.map(d => ({ ...d, kind: "depth" })),
    { key: "best",     chest: BEST_CHEST,     depth: null, reason: "New personal best",            kind: "nerve" },
    { key: "nerve",    chest: NERVE_CHEST,    depth: null, reason: "Banked a pot pushed " + NERVE_FLOORS + " floors", kind: "nerve" },
    { key: "flawless", chest: FLAWLESS_CHEST, depth: null, reason: "Depth " + FLAWLESS_MIN_DEPTH + "+ without a single miss", kind: "nerve" }
  ];
}

/* Which rungs THIS run earned. Pure: it reads a summary and returns awards.
   It does not know or care which of them the player has already taken today
   — that is the claims set's job on the server, and keeping it there means
   this function has exactly one behaviour to test. */
function chestsFor(sum, { isBest = false } = {}) {
  if (!sum) return [];
  const out = [];
  const depth = sum.depth || 0;
  const push = (key, chest, reason) => out.push({ key, chest, reason });

  if (depth >= RUN_CHEST_MIN_DEPTH) push("run", RUN_CHEST, "Ran the Gauntlet today");
  for (const d of DEPTH_CHESTS) if (depth >= d.depth) push(d.key, d.chest, d.reason);
  if (isBest && depth >= BEST_CHEST_MIN_DEPTH) {
    push("best", depth >= DEEP_CHEST_DEPTH ? DEEP_CHEST : BEST_CHEST,
      depth >= DEEP_CHEST_DEPTH ? "New personal best — depth " + depth : "New personal best");
  }
  // Nerve: pushed deep AND banked. The bank is the half that makes it brave
  // rather than merely reckless — see PUSH_CARRY.
  if ((sum.bestPushed || 0) >= NERVE_FLOORS && (sum.banked || 0) > 0) {
    push("nerve", NERVE_CHEST, "Banked a pot you pushed " + (sum.bestPushed || 0) + " floors");
  }
  if (depth >= FLAWLESS_MIN_DEPTH && (sum.wrong || 0) === 0) {
    push("flawless", FLAWLESS_CHEST, "Depth " + depth + " without a single miss");
  }
  return out;
}

/* ---------------- rank titles ----------------
   What the results screen calls you. Named tiers beat a bare number because
   a number is a measurement and a name is a story you can repeat to someone.
   Depth-keyed, not score-keyed: depth is the thing the player actually felt. */
const RANKS = [
  { depth: 0,  title: "Fuse Fodder",     ico: "\u{1F9E8}" },
  { depth: 6,  title: "Speller",         ico: "\u{1F4DA}" },
  { depth: 11, title: "Sharp Tongue",    ico: "\u{1F5E3}️" },
  { depth: 16, title: "Bomb Handler",    ico: "\u{1F9E4}" },
  { depth: 21, title: "Dictionary Diver", ico: "\u{1F30A}" },
  { depth: 26, title: "Letter Surgeon",  ico: "\u{1FA7A}" },
  { depth: 31, title: "Gauntlet Ghost",  ico: "\u{1F47B}" },
  { depth: 41, title: "Unspellable",     ico: "\u{1F451}" }
];
function rankFor(depth) {
  const d = Math.max(0, Math.floor(depth) || 0);
  let out = RANKS[0];
  for (const r of RANKS) if (d >= r.depth) out = r;
  return out;
}

/* ---------------- the floor decision, in words ----------------
   The copy is here rather than in the client because it is a RULE, not
   decoration: it states exactly what is at stake, and a test asserts it
   always names the real pot. A press-your-luck game that is vague about
   the stake is a slot machine. */
function bankPrompt(pot, floor) {
  const p = Math.max(0, Math.floor(Number(pot) || 0));
  const f = Math.max(1, Math.floor(Number(floor) || 1));
  return {
    floor: f,
    pot: p,
    bank: { label: "BANK " + p.toLocaleString(), sub: "Lock it in. It's yours." },
    push: {
      label: "PUSH DEEPER",
      // The offer, stated exactly: what the pot becomes, and what it costs
      // to be wrong. A press-your-luck game that is vague about either half
      // of that is a slot machine.
      grows: Math.round(p * PUSH_CARRY),
      sub: p > 0
        ? "Pot becomes " + Math.round(p * PUSH_CARRY).toLocaleString() + ". Lose your lives and it's all gone."
        : "Floor " + (f + 1) + " pays more, and the clock gets tighter."
    }
  };
}

/* ---------------- run state ----------------
   A run is a plain object so the server owns it and can persist it. Every
   mutation goes through these functions, so there is exactly one place that
   decides what a life or a pot is worth. */
function newRun({ startedAt = 0, seed = 0 } = {}) {
  return {
    startedAt, seed,
    depth: 0,            // words ANSWERED
    lives: LIVES,
    pot: 0,              // at risk
    banked: 0,           // safe
    chain: 0,            // consecutive correct
    bestChain: 0,
    floorsPushed: 0,     // floors carried without banking
    bestPushed: 0,       // the deepest that carry ever got — the nerve chest reads it
    /* Every push this run ever made, across banks. bestPushed is a HIGH-WATER
       mark and resets its live counter at every bank, so it cannot answer "how
       many times did this player choose the risk" — which is the number the
       long-haul achievement is actually about. */
    pushes: 0,
    correct: 0,
    wrong: 0,
    words: [],           // { word, ok, ms, gain } — the run's own history
    over: false,
    wipedPot: 0,         // what the wipe cost, for the results screen
    awaitingChoice: false,
    wordAt: 0,           // when the current word was issued (server clock)
    current: null        // the word in flight
  };
}

/** The floor a run is CURRENTLY on (1-indexed). */
function floorOf(depth) { return Math.floor(Math.max(0, depth) / FLOOR_SIZE) + 1; }
/** Is this depth the end of a floor — i.e. is a bank/push choice due? */
function isFloorEnd(depth) { return depth > 0 && depth % FLOOR_SIZE === 0; }

/** Apply a graded answer to a run. Returns what changed, for the client. */
function applyAnswer(run, { ok, word = "", difficulty = 0, ms = 0 } = {}) {
  if (!run || run.over || run.awaitingChoice) return { ignored: true };
  const floor = floorOf(run.depth);
  run.depth += 1;
  let gain = 0;
  if (ok) {
    run.chain += 1;
    run.bestChain = Math.max(run.bestChain, run.chain);
    gain = gainFor({ difficulty, floor, floorsPushed: run.floorsPushed, chain: run.chain });
    run.pot += gain;
    run.correct += 1;
  } else {
    run.chain = 0;
    run.lives -= 1;
    run.wrong += 1;
  }
  run.words.push({ word, ok: !!ok, ms: Math.max(0, Math.round(ms)), gain });
  run.current = null;
  run.wordAt = 0;

  if (run.lives <= 0) {
    // The wipe. Banked survives; the pot does not. Recorded rather than
    // silently zeroed so the results screen can say what it cost — a player
    // who is not TOLD what they lost has not really played press-your-luck.
    run.wipedPot = run.pot;
    run.pot = 0;
    run.over = true;
    return { gain, wiped: true, heat: heatMult(run.chain) };
  }
  if (run.depth >= MAX_DEPTH) { run.over = true; return { gain, maxed: true, heat: heatMult(run.chain) }; }
  if (isFloorEnd(run.depth)) { run.awaitingChoice = true; return { gain, floorEnd: true, heat: heatMult(run.chain) }; }
  return { gain, heat: heatMult(run.chain) };
}

/** Take the bank. The pot becomes safe and the push bonus resets. */
function bank(run) {
  if (!run || run.over) return { ignored: true };
  const took = run.pot;
  run.banked += took;
  run.pot = 0;
  run.floorsPushed = 0;
  run.awaitingChoice = false;
  return { banked: took, total: run.banked };
}
/* Carry the pot down one more floor — and grow it by PUSH_CARRY on the way.
   The growth is applied HERE, at the moment of the decision, rather than
   folded into the next word's value, because the player has to SEE the
   number they just chose to gamble get bigger. A reward that arrives five
   words later is not felt as a consequence of the press. */
function push(run) {
  if (!run || run.over) return { ignored: true };
  const before = run.pot;
  run.pot = Math.round(run.pot * PUSH_CARRY);
  run.floorsPushed += 1;
  run.pushes = (run.pushes || 0) + 1;
  /* The HIGH-WATER mark, not the live counter: bank() resets floorsPushed to
     zero, and the nerve chest is precisely the reward for pushing three
     floors AND THEN banking — so the number it reads has to survive the
     bank that earns it. */
  run.bestPushed = Math.max(run.bestPushed || 0, run.floorsPushed);
  run.awaitingChoice = false;
  return {
    floorsPushed: run.floorsPushed,
    mult: pushMult(run.floorsPushed),
    potBefore: before, pot: run.pot, carried: run.pot - before
  };
}
/** Walk away with everything, mid-floor. Always available; never punished. */
function retire(run) {
  if (!run || run.over) return { ignored: true };
  bank(run);
  run.over = true;
  run.retired = true;
  return { banked: run.banked };
}

/** The run, as the results screen reads it. */
function summarize(run) {
  if (!run) return null;
  const depth = run.depth || 0;
  return {
    depth,
    floor: floorOf(depth),
    banked: run.banked || 0,
    wipedPot: run.wipedPot || 0,
    correct: run.correct || 0,
    wrong: run.wrong || 0,
    bestChain: run.bestChain || 0,
    bestPushed: run.bestPushed || 0,
    pushes: run.pushes || 0,
    lives: Math.max(0, run.lives || 0),
    retired: !!run.retired,
    wiped: (run.lives || 0) <= 0,
    rank: rankFor(depth),
    words: (run.words || []).slice()
  };
}

/* ---------------- what to say when it ends ----------------
   Context-aware, in the game's own voice. The roasts are the most on-vibe
   thing in this codebase and a flat rand() over one pool wastes them, so
   the Gauntlet's send-off knows HOW the run ended, not just that it did.
   The joke is always at the expense of the moment, never the player's
   intelligence — and it is always over in one line so the retry button is
   the loudest thing on screen. */
const ENDINGS = {
  retired: [
    "Walked away rich. Disgustingly sensible.",
    "Banked and bailed. The coward's fortune.",
    "Left the table up. Nobody does that."
  ],
  wipedRich: [
    "So close. The pot is gone and you will think about this all day.",
    "That was a LOT of points to feed the bomb.",
    "One more floor, you said."
  ],
  wipedPoor: [
    "Cheap lesson. Take it again.",
    "The bomb barely had to try.",
    "Floor one is undefeated."
  ],
  deep: [
    "That is a real run. Go tell somebody.",
    "The dictionary is officially concerned.",
    "Absolutely filthy spelling."
  ],
  best: [
    "NEW PERSONAL BEST. Nothing else to say.",
    "Deeper than you have ever gone.",
    "New record. The old you is embarrassed."
  ]
};
function endingKey(sum, { isBest = false } = {}) {
  if (isBest) return "best";
  if (sum.retired) return "retired";
  if (sum.depth >= DEEP_CHEST_DEPTH) return "deep";
  return (sum.wipedPot >= 1500) ? "wipedRich" : "wipedPoor";
}
function endingLine(sum, opts = {}, rng = Math.random) {
  const pool = ENDINGS[endingKey(sum, opts)] || ENDINGS.wipedPoor;
  return pool[Math.floor(rng() * pool.length) % pool.length];
}

/* ---------------- the word ladder ----------------
   Pure selection over a caller-supplied, pre-scored pool. The server owns
   the bank and the anti-repeat memory; this module owns only the QUESTION
   "what does floor 4 want", which is the part worth testing.

   Falls outward from the band rather than failing: a pool that cannot fill
   floor 6's window must still hand back the hardest thing it has, because
   "no word available" is not an acceptable answer to a player mid-run. */
function pickForFloor(pool, floor, { used = new Set(), rng = Math.random } = {}) {
  if (!Array.isArray(pool) || !pool.length) return null;
  const band = bandFor(floor);
  const fresh = pool.filter(w => !used.has(w.word));
  const from = fresh.length ? fresh : pool;
  let inBand = from.filter(w => w.score >= band.min && w.score <= band.max);
  if (!inBand.length) {
    // Widen symmetrically until something qualifies, then fall back to the
    // closest-by-score word in the pool.
    for (let grow = 8; grow <= 60 && !inBand.length; grow += 8) {
      inBand = from.filter(w => w.score >= band.min - grow && w.score <= band.max + grow);
    }
  }
  if (!inBand.length) {
    const mid = (band.min + band.max) / 2;
    inBand = from.slice().sort((a, b) => Math.abs(a.score - mid) - Math.abs(b.score - mid)).slice(0, 24);
  }
  return inBand[Math.floor(rng() * inBand.length) % inBand.length] || null;
}

module.exports = {
  LIVES, FLOOR_SIZE, MAX_DEPTH, FLOOR_BANDS, bandFor,
  START_MS, FLOOR_STEP_MS, MIN_MS, LEN_FREE, LEN_GRACE_MS, msForWord,
  HEAT_STEP, HEAT_MAX, heatMult,
  BASE_VALUE, DIFF_WEIGHT, FLOOR_WEIGHT, PUSH_BONUS, PUSH_BONUS_MAX,
  PUSH_CARRY, pushMult, wordValue, gainFor,
  GOLD_DIVISOR, GOLD_DAILY_CAP, goldFor, payableGold,
  BEST_CHEST_MIN_DEPTH, BEST_CHEST, DEEP_CHEST_DEPTH, DEEP_CHEST,
  RUN_CHEST, RUN_CHEST_MIN_DEPTH, DEPTH_CHESTS,
  NERVE_CHEST, NERVE_FLOORS, FLAWLESS_CHEST, FLAWLESS_MIN_DEPTH,
  chestLadder, chestsFor,
  RANKS, rankFor, bankPrompt,
  newRun, floorOf, isFloorEnd, applyAnswer, bank, push, retire, summarize,
  ENDINGS, endingKey, endingLine, pickForFloor
};
