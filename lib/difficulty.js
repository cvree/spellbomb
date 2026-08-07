"use strict";
/* =====================================================================
   SPELLBOMB — MATCH DIFFICULTY PROGRESSION (pure, authoritative)

   ONE RULE, AND IT IS ABSOLUTE:

       Within a running match, effective difficulty is monotonically
       non-decreasing. Once the match reaches a level, nothing takes it back.

   Nothing — a miss, a timeout, an explosion, a death, a reconnect, a host
   migration, a category change, a lost streak — may make the game easier than
   it has already been. The match may hold at a level; it may never retreat.

   WHY THIS FILE EXISTS
   The old behaviour was spread across five mutually-unaware mechanisms in
   server.js, every one of which walked difficulty BACKWARD:

     · `mistakeEase`   multiplied the fuse UP by as much as 30% after booms,
                       and separately rolled obscurity one shelf EASIER;
     · `mistakeLock`   froze the tier ladder for 2–4 turns and halved mastery
                       gains while it burned off;
     · `punishMistake` subtracted 2–3 from the tier accumulator;
     · `masteryOnMistake` subtracted 8–14 mastery, dragging the whole word
                       -depth curve down with it;
     · `roundPasses = 0` on every explosion, which reset the timer squeeze and
                       handed the next player a LONGER fuse than the player
                       who just died had.

   A wrong answer already costs a heart. It must not also stretch the match by
   rewinding the difficulty everyone already earned. All five are gone; this
   module replaces them with a single state object whose invariants are
   enforced in one place (`ratchet`) and asserted by tests.

   MONOTONICITY, PRECISELY
   Non-decreasing forever: tier, mastery, depthFloor, pressureMs, progress
                           (progress resets ONLY by being spent on a level-up,
                           which is a difficulty INCREASE, not a rollback).
   Non-increasing forever: coreFuseMs — the difficulty-owned part of the clock.

   The clock is deliberately split in two:
     · CORE      tier baseline minus accumulated pressure. This is the part
                 difficulty owns, and it is ratcheted: it can never grow.
     · FAIRNESS  per-word length and multi-word allowances, plus the Boss Word
                 bonus. A 19-letter word needs more typing time than a
                 5-letter one at the SAME difficulty — that is fairness, not
                 easing, so it sits outside the ratchet and cannot smuggle
                 difficulty back in.

   This module is pure: no sockets, no timers, no room object, no I/O. It is
   required by server.js and exercised directly by the tests.
   ===================================================================== */

/* ---------------- tuning ---------------- */
const TIER_NAMES = ["Easy", "Medium", "Hard", "Evil"];
const TIER_TIME_S = [8, 6, 5, 4];          // base seconds per turn, before fairness allowances
const GROWTH = { slow: 14, normal: 10, fast: 7, evil: 5 };

const MIN_TURN_MS = 3000;                  // absolute floor for very short words
const PRESSURE_STEP_MS = 200;              // squeeze added per resolved turn
const MAX_PRESSURE_RATIO = 0.35;           // the squeeze may never erase all fairness time
const LONG_WORD_START = 5;                 // letters past this earn extra spelling time
const LONG_WORD_BONUS_MS = 450;
const DOUBLE_WORD_BONUS_MS = 1200;
const BOSS_TIME_BONUS = 1.3;               // hype allowance, applied outside the ratchet

const MASTERY_MAX = 100;
const MASTERY_FAST_GAIN = 6;               // correct with 60%+ of the fuse left
const MASTERY_GAIN = 4;                    // solid correct answer
const MASTERY_CLUTCH_GAIN = 1.5;           // scraped it home under 25% left
const TIER_MASTERY_GATE = [0, 18, 38, 58]; // mastery required to ENTER each tier

/* Streak bands multiply the RATE of climb, never the level already reached.
   Losing a streak therefore slows future progress — it never rewinds any
   difficulty the lobby has already banked. */
const STREAK_BANDS = [
  { at: 12, progress: 4, mastery: 2.2, label: "UNTOUCHABLE" },
  { at: 8,  progress: 3, mastery: 1.8, label: "ON FIRE" },
  { at: 5,  progress: 2, mastery: 1.45, label: "HEATING UP" },
  { at: 0,  progress: 1, mastery: 1,   label: null }
];
function streakBand(streak) {
  const n = Math.max(0, Number(streak) || 0);
  return STREAK_BANDS.find(b => n >= b.at) || STREAK_BANDS[STREAK_BANDS.length - 1];
}

/* The obscurity mix per tier. The tier NAME has to match what it asks of you:
   Hard never serves the trivial shelf at all. */
const TIER_OBSCURITY = [
  { 1: 75, 2: 25 },
  { 1: 8,  2: 47, 3: 45 },
  { 2: 20, 3: 48, 4: 32 },
  { 2: 6,  3: 46, 4: 48 }
];

/* ---------------- lobby escalation ----------------

   A long-running lobby has EARNED more interesting words, independently of
   whether any individual player is on a run. Minute 25 of a room should not
   feel like minute 2 — and not because the clock got shorter (that is the
   pressure ratchet's job, and it is capped) but because the WORDS got nastier.

   Driven by resolvedTurns, which only ever increases. That is what makes this
   safe: escalation is monotone by construction, so a death, an explosion, a
   reconnect or a category change cannot walk it back. There is no decay term
   here and there must never be one. */
const ESCALATION_TURNS = [25, 55, 95, 145];

/** 0–4. How deep into its own lifetime this lobby is. */
function lobbyStage(prog) {
  const n = Math.max(0, (prog && prog.resolvedTurns) || 0);
  let stage = 0;
  for (const t of ESCALATION_TURNS) if (n >= t) stage++;
  return stage;
}

/* The hard floor on word depth, by tier, by proven mastery, and by how long
   the lobby has been going. Once the match has reached a floor it keeps it: a
   lobby that has been eating shelf-3 words never goes back to being offered
   shelf-1 filler because somebody died.

   The escalation terms are what make a marathon Evil room drop shelves 1 and
   2 out of consideration entirely — at deep Evil the filler is simply gone. */
function depthFloorFor(tier, mastery, stage = 0) {
  let floor = 1;
  if (tier >= 1) floor = 2;
  if (tier >= 2) floor = 2;
  if (tier >= 3) floor = 3;
  if (mastery >= 70) floor = Math.max(floor, 3);
  else if (mastery >= 40) floor = Math.max(floor, 2);
  // A lobby that has survived a long time stops being offered the shallow end.
  if (stage >= 1 && tier >= 2) floor = Math.max(floor, 2);
  if (stage >= 2 && tier >= 2) floor = Math.max(floor, 3);
  if (stage >= 3 && tier >= 3) floor = Math.max(floor, 4);
  return floor;
}

/* ---------------- state ---------------- */
/* One object per MATCH. Created at start_game and never rebuilt mid-match, so
   a reconnect or a host migration cannot hand anyone a fresh, easier game. */
function createProgression({ growth = "normal", startTier = 0 } = {}) {
  const tier = clampTier(startTier);
  const prog = {
    growth: GROWTH[growth] != null ? growth : "normal",
    resolvedTurns: 0,
    tier,
    mastery: 0,
    progress: 0,
    pressureMs: 0,
    depthFloor: depthFloorFor(tier, 0),
    coreFuseMs: Infinity,        // ratcheted downward only
    lobbyStreak: 0,
    bandLabel: null,
    // Records — the "high water marks" the match is judged against. Reported
    // to the client and asserted by tests; never read back into the maths.
    highestTierReached: tier,
    deepestShelfReached: 1,
    shortestFuseReached: Infinity
  };
  return prog;
}

function clampTier(t) { return Math.max(0, Math.min(TIER_NAMES.length - 1, Number(t) || 0)); }

/* ---------------- the one sanctioned override ----------------
   Everything else in this module is monotonic on purpose: nothing the PLAYERS
   do may walk the ladder backwards, because that is how a match stops meaning
   anything. This is the deliberate exception — a HOST reaching in and saying
   "we're playing Evil now" (or "ease off, my nephew is playing"). It is a
   stated, visible, room-wide decision, not a quiet rollback, and the server
   only exposes it to the host of a room that turned chaos events on.

   It rewrites the whole ladder state into something COHERENT for the chosen
   tier rather than just poking `tier`:
     · progress resets — the level-up meter belongs to the tier it was filling
     · mastery is parked inside the band this tier owns, so the automatic
       ladder does not instantly re-level past the host's choice (or refuse to
       ever climb again after a drop down to Easy)
     · depthFloor is recomputed, which is what actually changes the WORDS
   The high-water records are left alone: they are the match's history, and
   history does not get edited. */
function setTier(prog, tier) {
  const t = clampTier(tier);
  const gate = TIER_MASTERY_GATE[t] || 0;
  const nextGate = TIER_MASTERY_GATE[t + 1] != null ? TIER_MASTERY_GATE[t + 1] : MASTERY_MAX;
  prog.tier = t;
  prog.progress = 0;
  prog.mastery = Math.max(gate, Math.min(prog.mastery, Math.max(gate, nextGate - 1)));
  prog.depthFloor = Math.max(prog.depthFloor || 1, depthFloorFor(t, prog.mastery, lobbyStage(prog)));
  prog.highestTierReached = Math.max(prog.highestTierReached, t);
  prog.deepestShelfReached = Math.max(prog.deepestShelfReached, prog.depthFloor);
  return t;
}

/* THE invariant enforcer. Every mutation below funnels through here, so a
   future edit that tries to walk something backward is corrected in one place
   rather than quietly shipping. */
function ratchet(prog, prev) {
  prog.tier = Math.max(prev.tier, clampTier(prog.tier));
  prog.mastery = Math.max(prev.mastery, Math.min(MASTERY_MAX, prog.mastery));
  prog.pressureMs = Math.max(prev.pressureMs, prog.pressureMs);
  prog.depthFloor = Math.max(prev.depthFloor, prog.depthFloor,
                             depthFloorFor(prog.tier, prog.mastery, lobbyStage(prog)));
  // progress may only fall by being SPENT on a level-up (tier went up).
  if (prog.progress < prev.progress && prog.tier <= prev.tier) prog.progress = prev.progress;
  prog.coreFuseMs = Math.min(prev.coreFuseMs, prog.coreFuseMs);
  prog.highestTierReached = Math.max(prog.highestTierReached, prog.tier);
  prog.deepestShelfReached = Math.max(prog.deepestShelfReached, prog.depthFloor);
  prog.shortestFuseReached = Math.min(prog.shortestFuseReached, prog.coreFuseMs);
  return prog;
}

function snapshot(prog) {
  return { tier: prog.tier, mastery: prog.mastery, pressureMs: prog.pressureMs,
           depthFloor: prog.depthFloor, progress: prog.progress, coreFuseMs: prog.coreFuseMs,
           highestTierReached: prog.highestTierReached, deepestShelfReached: prog.deepestShelfReached,
           shortestFuseReached: prog.shortestFuseReached };
}

function threshold(prog) { return GROWTH[prog.growth] + prog.tier * 2; }

/* ---------------- events ---------------- */

/* A correct spell. Returns the events the caller should narrate. */
function onCorrect(prog, { msLeft = 0, totalMs = 0 } = {}) {
  const prev = snapshot(prog);
  const events = { leveledUp: false, tier: prog.tier, band: null, masteryStage: null };

  prog.resolvedTurns++;
  prog.pressureMs += PRESSURE_STEP_MS;
  prog.lobbyStreak++;

  const band = streakBand(prog.lobbyStreak);
  if (band.label && band.label !== prog.bandLabel) { prog.bandLabel = band.label; events.band = band.label; }

  const fracLeft = totalMs > 0 ? msLeft / totalMs : 0;
  const base = fracLeft >= 0.6 ? MASTERY_FAST_GAIN : fracLeft >= 0.25 ? MASTERY_GAIN : MASTERY_CLUTCH_GAIN;
  const beforeStage = masteryStage(prog.mastery);
  prog.mastery = Math.min(MASTERY_MAX, prog.mastery + base * band.mastery);
  const afterStage = masteryStage(prog.mastery);
  if (afterStage > beforeStage) events.masteryStage = afterStage;

  prog.progress += band.progress;
  if (prog.progress >= threshold(prog)) {
    const gate = TIER_MASTERY_GATE[prog.tier + 1] != null ? TIER_MASTERY_GATE[prog.tier + 1] : Infinity;
    if (prog.mastery >= gate && prog.tier < TIER_NAMES.length - 1) {
      prog.tier++; prog.progress = 0; events.leveledUp = true;
    } else {
      // Hold AT the door — never below it. Skill has not been proven yet, but
      // nothing already earned is taken away either.
      prog.progress = threshold(prog);
    }
  }
  events.tier = prog.tier;
  ratchet(prog, prev);
  return events;
}

/* A miss, a timeout, or an explosion.

   This function CANNOT make the game easier — that is the whole point. It
   advances the same pressure a correct answer would (the match keeps moving)
   and clears the streak, which slows FUTURE gains without rewinding anything
   already banked. There is no ease, no lock, no setback, no recovery round. */
function onMistake(prog, { exploded = false } = {}) {
  const prev = snapshot(prog);
  prog.resolvedTurns++;
  prog.pressureMs += PRESSURE_STEP_MS;
  prog.lobbyStreak = 0;
  prog.bandLabel = null;
  ratchet(prog, prev);
  return { exploded, tier: prog.tier };
}

function masteryStage(m) { return m >= 70 ? 2 : m >= 45 ? 1 : 0; }

/* ---------------- the clock ---------------- */

function wordFairnessMs(words) {
  const list = Array.isArray(words) ? words : (words ? [words] : []);
  const letters = list.reduce((sum, w) => sum + String(w || "").replace(/[^a-z0-9]/gi, "").length, 0);
  return Math.max(0, letters - LONG_WORD_START) * LONG_WORD_BONUS_MS
       + Math.max(0, list.length - 1) * DOUBLE_WORD_BONUS_MS;
}

/* The authoritative turn length.

   CORE (ratcheted, never grows) + FAIRNESS (per word, outside the ratchet).
   Call with `commit: true` exactly once per turn — that is what advances the
   ratchet. Previews (bot pacing, UI estimates) pass commit:false and cannot
   move the state. */
function turnMs(prog, words = [], { boss = false, commit = true } = {}) {
  const baseline = TIER_TIME_S[prog.tier] * 1000;
  const pressure = Math.min(prog.pressureMs, Math.round(baseline * MAX_PRESSURE_RATIO));
  let core = baseline - pressure;
  // The ratchet: this turn's core can never exceed the shortest core the match
  // has already imposed on somebody.
  core = Math.min(core, prog.coreFuseMs);
  if (commit) {
    const prev = snapshot(prog);
    prog.coreFuseMs = core;
    ratchet(prog, prev);
  }
  const fairness = wordFairnessMs(words);
  let ms = core + fairness;
  if (boss) ms = Math.round(ms * BOSS_TIME_BONUS);
  const floor = MIN_TURN_MS + Math.round(fairness * 0.45);
  return Math.max(floor, Math.round(ms));
}

/* ---------------- the words ---------------- */

/* Obscurity weights for the next pick. `depthFloor` is applied as a hard
   cutoff: shelves below it are removed outright, so a match that has climbed
   to deep words can never be offered filler again. */
function obscurityWeights(prog, { holderStreak = 0 } = {}) {
  const w = { ...TIER_OBSCURITY[prog.tier] };
  const m = Math.max(0, Math.min(1, prog.mastery / MASTERY_MAX));
  const stage = lobbyStage(prog);
  w[3] = (w[3] || 0) + Math.round(28 * m);
  if (prog.tier >= 1) w[4] = Math.round((w[4] || 0) * (0.3 + 0.7 * m) + 14 * m * m);
  if (w[1]) w[1] = Math.max(4, Math.round(w[1] * (1 - 0.7 * m)));
  if (w[2]) w[2] = Math.max(6, Math.round(w[2] * (1 - 0.4 * m)));

  /* A player's OWN run reaches deeper, so being personally on fire is what
     makes it hard for YOU without punishing the player struggling next to you. */
  const hs = Math.max(0, holderStreak || 0);
  if (hs >= 3) {
    const boost = Math.min(1, (hs - 2) / 8);
    w[3] = (w[3] || 0) + Math.round(20 * boost);
    w[4] = (w[4] || 0) + Math.round(18 * boost);
    if (w[1]) w[1] = Math.max(2, Math.round(w[1] * (1 - 0.6 * boost)));
    if (w[2]) w[2] = Math.max(4, Math.round(w[2] * (1 - 0.35 * boost)));
  }

  /* THE ENDGAME. Shelf 5 used to be structurally unreachable outside a Boss
     Word, which meant the championship half of the bank was decoration. It is
     now what a long-running Evil lobby climbs toward: at Evil, with real
     mastery and enough turns behind it, the finals words start arriving on
     ordinary turns and keep arriving more often the longer the room lives.

     Deliberately gated on Evil AND (mastery OR lobby age) together — shelf 5
     appearing in a fresh room, or at Hard, would be an ambush rather than an
     earned escalation. */
  if (prog.tier >= 3 && (stage >= 1 || m >= 0.72)) {
    const earned = Math.min(1, stage / 3 + Math.max(0, m - 0.6) * 1.2);
    w[5] = Math.round(6 + 26 * earned + 12 * Math.min(1, hs / 10));
  }

  /* Long lobbies thin out the shallow shelves independently of the floor:
     even where shelf 2 is still legal, it stops being what the room mostly
     hears. */
  if (stage >= 1) {
    const fade = 1 - Math.min(0.85, stage * 0.25);
    if (w[1]) w[1] = Math.max(1, Math.round(w[1] * fade));
    if (w[2]) w[2] = Math.max(2, Math.round(w[2] * fade));
    if (stage >= 3 && w[3]) w[3] = Math.max(4, Math.round(w[3] * 0.6));
  }

  // Hard floor. Anything shallower than the match has already reached is gone.
  for (const k of Object.keys(w)) if (Number(k) < prog.depthFloor) delete w[k];
  if (!Object.keys(w).length) w[prog.depthFloor] = 100;   // floor above every listed shelf
  return w;
}

/* ---------------- "oh, you're good? spell THIS" ----------------

   Choosing a SHELF is only half of choosing a word. Every shelf spans a real
   range of difficulty, and a player on a tear should meet the top of that
   range rather than a random sample of it. This returns the fraction of the
   eligible pool — hardest first, by lib/word-difficulty.js — that the picker
   may draw from:

       1.0   the whole shelf, business as usual
       0.8   three correct in a row: a slight lean upward
       0.6   five: a meaningful bias toward the traps
       0.4   eight: the upper quartile-ish
       0.25  twelve or more: actively hunting for something nasty

   Lobby age tightens it further, which is how a marathon room stops offering
   the easy end of a shelf it is still technically allowed to use.

   Note what this does NOT do: it never widens after a miss in a way that
   undoes anything. Losing a streak returns the pool to its ordinary width,
   which is the same "slower future gains, no rollback" rule the whole module
   runs on — the shelf floor, the tier and the fuse are all untouched. */
const TRICKY_BANDS = [
  { at: 12, frac: 0.25 },
  { at: 8,  frac: 0.4 },
  { at: 5,  frac: 0.6 },
  { at: 3,  frac: 0.8 },
  { at: 0,  frac: 1 }
];
const STAGE_TIGHTEN = [1, 0.92, 0.84, 0.74, 0.62];
const MIN_TRICKY_FRAC = 0.2;

function trickinessFrac(prog, { holderStreak = 0 } = {}) {
  const hs = Math.max(0, Number(holderStreak) || 0);
  const band = TRICKY_BANDS.find(b => hs >= b.at) || TRICKY_BANDS[TRICKY_BANDS.length - 1];
  const tighten = STAGE_TIGHTEN[Math.min(STAGE_TIGHTEN.length - 1, lobbyStage(prog))];
  return Math.max(MIN_TRICKY_FRAC, Math.min(1, band.frac * tighten));
}

const MAX_SHELF = 5;

/* Roll a shelf. There is deliberately no "step one shelf easier" branch here —
   that was `mistakeEase`, and it is exactly the kind of quiet rollback this
   module exists to make impossible. */
function pickObscurity(prog, { holderStreak = 0, rng = Math.random } = {}) {
  const w = obscurityWeights(prog, { holderStreak });
  const entries = Object.entries(w).filter(([, v]) => v > 0);
  const total = entries.reduce((s, [, v]) => s + v, 0);
  let roll = rng() * total, picked = prog.depthFloor;
  for (const [o, v] of entries) { roll -= v; if (roll <= 0) { picked = Number(o); break; } }
  return Math.max(prog.depthFloor, picked);
}

module.exports = {
  TIER_NAMES, TIER_TIME_S, GROWTH, TIER_OBSCURITY, TIER_MASTERY_GATE, STREAK_BANDS,
  MASTERY_MAX, MIN_TURN_MS, MAX_PRESSURE_RATIO, PRESSURE_STEP_MS, BOSS_TIME_BONUS,
  MAX_SHELF, ESCALATION_TURNS, TRICKY_BANDS,
  createProgression, setTier, ratchet, snapshot, threshold, streakBand, depthFloorFor, masteryStage,
  lobbyStage, trickinessFrac,
  onCorrect, onMistake, turnMs, wordFairnessMs, obscurityWeights, pickObscurity
};
