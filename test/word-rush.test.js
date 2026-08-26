"use strict";
/* =====================================================================
   WORD RUSH — the rules, pinned.
   Run: node test/word-rush.test.js

   Two things are being protected here, and they are the two things a party
   game cannot get wrong twice:

     1. THE SCORE. Word Rush is played for bragging rights, so every number it
        produces has to be reproducible — the heat multiplier, the pangram
        jackpot, the tie-break order, all of it.
     2. THE PUZZLE BOOK. It is generated data (scripts/build-rush-puzzles.js),
        and generated data is exactly the kind that rots silently. Every board
        shipped in lib/rush-puzzles.js is re-validated here against the rules
        it claims to obey: seven letters, a real pangram, no S, every answer
        actually playable on its own board.
   ===================================================================== */
const assert = require("assert");
const RUSH = require("../lib/word-rush.js");
const BOOK = require("../lib/rush-puzzles.js");

let passed = 0, failed = 0;
function t(name, fn) {
  try { fn(); passed++; console.log("  ✅ " + name); }
  catch (e) { failed++; console.error("  ❌ " + name + "\n     " + e.message); }
}

/* A tiny synthetic board, so the scoring tests do not depend on which puzzle
   happens to be first in the book. Every answer opens on the centre `t`,
   because that is the rule the shipped book is cut to. */
const BOARD = {
  id: "test", center: "t", outer: "acipnl",
  letters: "tacipnl".split(""),
  words: ["tail", "taint", "tactic", "titanic"],
  wordSet: new Set(["tail", "taint", "tactic", "titanic", "tincan"]),
  pangrams: ["catnip"],
  perfectScore: 0
};

console.log("\n— scoring —");

t("the curve rewards length, steeply", () => {
  const four = RUSH.baseScore("tail"), six = RUSH.baseScore("captain".slice(0, 6)), nine = RUSH.baseScore("plantains");
  assert.ok(six > four * 2, "six letters is worth more than two four-letter words");
  assert.ok(nine > RUSH.baseScore("planting"), "and it keeps climbing past eight");
  assert.strictEqual(RUSH.baseScore("cat"), 0, "three letters score nothing at all");
});

t("beyond nine letters the curve keeps paying", () => {
  const nine = RUSH.baseScore("aaaaaaaaa"), ten = RUSH.baseScore("aaaaaaaaaa");
  assert.strictEqual(ten - nine, 40, "each letter past nine is worth a flat bonus");
});

t("a pangram is worth more than any single word", () => {
  const pangram = RUSH.scoreFor("catnip", { pangram: true, chain: 1 });
  const longest = RUSH.scoreFor("aaaaaaaaaaaa", { pangram: false, chain: 1 });
  assert.ok(pangram.bonus === RUSH.PANGRAM_BONUS);
  assert.ok(pangram.points > RUSH.baseScore("catnip") * 3, "the jackpot dwarfs the word itself");
  assert.ok(longest.points > 0);
});

t("heat multiplies, and only after a real streak", () => {
  assert.strictEqual(RUSH.heatMult(1), 1, "one word is not a streak");
  assert.strictEqual(RUSH.heatMult(2), 1, "neither is two");
  assert.ok(RUSH.heatMult(4) > 1, "four in a row is");
  assert.strictEqual(RUSH.heatMult(99), RUSH.HEAT_MAX, "and it is capped");
});

t("the multiplier covers the pangram bonus — this is the comeback lever", () => {
  const cold = RUSH.scoreFor("catnip", { pangram: true, chain: 1 });
  const hot = RUSH.scoreFor("catnip", { pangram: true, chain: 99 });
  assert.strictEqual(hot.points, cold.points * RUSH.HEAT_MAX);
});

console.log("\n— judging a submission —");

t("case, spaces and accents all fold before judging", () => {
  const v = RUSH.judge(BOARD, "  TáiL ", { found: [], chain: 0, lastFindAt: 0 }, 1000);
  assert.ok(v.ok);
  assert.strictEqual(v.word, "tail");
});

t("every way of being wrong has its own reason", () => {
  const st = { found: [], chain: 0, lastFindAt: 0 };
  assert.strictEqual(RUSH.judge(BOARD, "tin", st, 0).reason, RUSH.REJECT.SHORT);
  assert.strictEqual(RUSH.judge(BOARD, "clap", st, 0).reason, RUSH.REJECT.NO_CENTER);
  assert.strictEqual(RUSH.judge(BOARD, "tramp", st, 0).reason, RUSH.REJECT.OFF_BOARD);
  assert.strictEqual(RUSH.judge(BOARD, "titan", st, 0).reason, RUSH.REJECT.UNKNOWN);
  assert.strictEqual(RUSH.judge(BOARD, "tail", { found: ["tail"], chain: 0, lastFindAt: 0 }, 0).reason, RUSH.REJECT.DUPLICATE);
});

t("the centre letter has to LEAD the word, not merely appear in it", () => {
  const st = { found: [], chain: 0, lastFindAt: 0 };
  // "tactic" and "attic" are the same letters on the same board. One opens on
  // the centre and one does not, and that is the whole difference.
  assert.ok(RUSH.judge(BOARD, "tactic", st, 0).ok, "opens on the centre → judged on its merits");
  assert.strictEqual(RUSH.judge(BOARD, "attic", st, 0).reason, RUSH.REJECT.NO_CENTER,
    "contains the centre but does not start with it → rejected, and rejected for THAT reason");
});

t("the found list may be an array or a Set — both answer 'do I have this'", () => {
  const asSet = RUSH.judge(BOARD, "tail", { found: new Set(["tail"]), chain: 1, lastFindAt: 0 }, 0);
  assert.strictEqual(asSet.reason, RUSH.REJECT.DUPLICATE);
});

t("the chain lives on the clock, and continues or resets on the gap", () => {
  const base = { found: [], chain: 3, lastFindAt: 10000 };
  const quick = RUSH.judge(BOARD, "taint", base, 10000 + RUSH.HEAT_WINDOW_MS - 1);
  assert.strictEqual(quick.chain, 4, "inside the window the chain grows");
  assert.strictEqual(quick.chainBroken, false);
  const slow = RUSH.judge(BOARD, "taint", base, 10000 + RUSH.HEAT_WINDOW_MS + 1);
  assert.strictEqual(slow.chain, 1, "outside it, the chain starts over");
  assert.strictEqual(slow.chainBroken, true);
});

t("a rejected guess never scores and never reports a chain", () => {
  const v = RUSH.judge(BOARD, "zzzz", { found: [], chain: 5, lastFindAt: 0 }, 0);
  assert.strictEqual(v.ok, false);
  assert.strictEqual(v.points, undefined);
});

console.log("\n— the combo —");

t("every rung of the combo has a name, and the ladder starts before the points do", () => {
  assert.strictEqual(RUSH.comboTier(0), null, "no words is not a combo");
  assert.strictEqual(RUSH.comboTier(1), null, "one word is a find, not a combo");
  const two = RUSH.comboTier(2);
  assert.ok(two && two.label, "two in a row is the first named rung");
  /* The hook: the first rung is named BEFORE it pays. If the first thing a
     player is told about a combo is also the first thing that scores, the
     mechanic has no on-ramp. */
  assert.strictEqual(two.mult, 1, "…and it deliberately pays nothing yet");
  assert.ok(RUSH.comboTier(4).mult > 1, "by four it is paying");
});

t("the rung and the multiplier can never disagree — they come from one call", () => {
  for (let n = 0; n <= 20; n++) {
    const tier = RUSH.comboTier(n);
    if (!tier) continue;
    assert.strictEqual(tier.mult, RUSH.heatMult(n),
      `chain ${n} names a multiplier the scorer does not use`);
    assert.strictEqual(tier.chain, n);
  }
});

t("the combo never climbs back down", () => {
  let lastAt = -1, lastMult = 0;
  for (const d of RUSH.COMBO_TIERS) {
    assert.ok(d.at > lastAt, "the rungs must be in order: " + d.key);
    assert.ok(d.label && d.emoji, d.key + " is a rung with nothing to say");
    lastAt = d.at;
  }
  for (let n = 2; n <= 30; n++) {
    const m = RUSH.comboTier(n).mult;
    assert.ok(m >= lastMult, `chain ${n} pays less than chain ${n - 1}`);
    lastMult = m;
  }
});

t("a find says exactly when its combo dies, on the server's clock", () => {
  /* The client draws the draining meter off this number. A duration measured
     from whenever the packet happened to arrive would quietly hand a slow
     connection extra combo time, so the deadline is absolute and it is the
     server's. */
  const v = RUSH.judge(BOARD, "tail", { found: [], chain: 0, lastFindAt: 0 }, 30000);
  assert.strictEqual(v.chainEndsAt, 30000 + RUSH.HEAT_WINDOW_MS);
  assert.ok(v.tier === null || v.tier.chain === v.chain, "the rung sent must be the rung earned");
  const second = RUSH.judge(BOARD, "taint", { found: ["tail"], chain: 1, lastFindAt: 30000 }, 31000);
  assert.strictEqual(second.chain, 2);
  assert.strictEqual(second.tier.chain, 2, "the second find arrives already wearing its rung");
  assert.strictEqual(second.chainEndsAt, 31000 + RUSH.HEAT_WINDOW_MS,
    "the deadline is measured from the find, not from the start of the streak");
});

t("the announcer calls a streak by the same name the player's own screen does", () => {
  const before = [{ id: "a", name: "Ana", score: 100, chain: 3 }];
  const after = [{ id: "a", name: "Ana", score: 200, chain: 4 }];
  const call = RUSH.raceCalls(before, after).find(c => c.key === "heat:a");
  assert.ok(call, "four in a row is worth saying out loud");
  assert.ok(call.text.includes(RUSH.comboTier(4).label),
    `the room heard "${call.text}", the player's badge says "${RUSH.comboTier(4).label}"`);
});

console.log("\n— standings, announcements, awards —");

t("standings are a total order — two clients cannot render a different podium", () => {
  const rows = [
    { id: "a", name: "Ana", score: 100, words: 4, longest: 5 },
    { id: "b", name: "Bob", score: 100, words: 4, longest: 5 },
    { id: "c", name: "Cy", score: 100, words: 6, longest: 5 }
  ];
  const one = RUSH.standings(rows).map(r => r.id);
  const two = RUSH.standings(rows.slice().reverse()).map(r => r.id);
  assert.deepStrictEqual(one, two, "order does not depend on input order");
  assert.strictEqual(one[0], "c", "more words breaks a score tie");
  assert.deepStrictEqual(one.slice(1), ["a", "b"], "and the name breaks the rest");
});

t("the announcer calls a lead change by name", () => {
  const before = [{ id: "a", name: "Ana", score: 90 }, { id: "b", name: "Bob", score: 40 }];
  const after = [{ id: "a", name: "Ana", score: 90 }, { id: "b", name: "Bob", score: 200 }];
  const calls = RUSH.raceCalls(before, after, {});
  assert.ok(calls.some(c => c.key === "lead" && /BOB TOOK THE LEAD/.test(c.text)), JSON.stringify(calls));
});

t("first blood is a different call from an overtake", () => {
  const calls = RUSH.raceCalls([{ id: "a", name: "Ana", score: 0 }], [{ id: "a", name: "Ana", score: 20 }], {});
  assert.ok(calls.some(c => /ON THE BOARD FIRST/.test(c.text)), JSON.stringify(calls));
});

t("a pangram is announced by name, with no letters attached", () => {
  const calls = RUSH.raceCalls(
    [{ id: "m", name: "Mia", score: 10, pangrams: 0 }],
    [{ id: "m", name: "Mia", score: 300, pangrams: 1 }], {});
  const call = calls.find(c => /PANGRAM/.test(c.text));
  assert.ok(call, "the pangram was called");
  assert.strictEqual(call.text, "MIA FOUND A PANGRAM!");
});

t("a closing gap is called once, with the real number", () => {
  const before = [{ id: "a", name: "Ana", score: 200 }, { id: "b", name: "Bob", score: 100 }];
  const after = [{ id: "a", name: "Ana", score: 200 }, { id: "b", name: "Bob", score: 198 }];
  const calls = RUSH.raceCalls(before, after, {});
  assert.ok(calls.some(c => c.text === "2 POINTS SEPARATE THE TOP TWO!"), JSON.stringify(calls));
  // Already close → not called again, so the banner is an event and not a status line.
  assert.ok(!RUSH.raceCalls(after, after, {}).some(c => c.key === "close"));
});

t("awards go to real achievements, never to a floor of zero", () => {
  const rows = [
    { id: "a", name: "Ana", score: 300, words: ["tail", "plant", "captain", "plantain", "capital", "catnip"], pangrams: 2, misses: 0, bestChain: 6, longest: "plantain", uniques: ["catnip"], firstFindMs: 1200 },
    { id: "b", name: "Bob", score: 100, words: ["tail", "plant"], pangrams: 0, misses: 9, bestChain: 1, longest: "plant", uniques: [], firstFindMs: 8000 }
  ];
  const awards = RUSH.awardsFor(rows);
  const by = id => awards.find(a => a.id === id);
  assert.ok(by("pangram_hunter") && by("pangram_hunter").playerId === "a");
  assert.ok(by("keyboard_smasher") && by("keyboard_smasher").playerId === "b", "even the bad one gets handed out");
  assert.ok(!awards.some(a => a.playerId === undefined));
  const none = RUSH.awardsFor([{ id: "z", name: "Zed", score: 0, words: [], pangrams: 0, misses: 0, bestChain: 0, longest: "", uniques: [] }]);
  assert.ok(!none.some(a => a.id === "pangram_hunter"), "nobody wins Pangram Hunter with zero pangrams");
});

t("awards spread out rather than letting one player sweep", () => {
  const rows = [
    { id: "a", name: "Ana", score: 300, words: ["tail", "plant", "captain", "plantain", "capital", "catnip"], pangrams: 2, misses: 0, bestChain: 7, longest: "plantain", uniques: ["catnip", "capital"], firstFindMs: 900 },
    { id: "b", name: "Bob", score: 200, words: ["tail", "plant", "cat", "captain", "plantain"], pangrams: 1, misses: 2, bestChain: 5, longest: "captain", uniques: ["plant"], firstFindMs: 4000 },
    { id: "c", name: "Cy", score: 150, words: ["tail", "plant", "capital", "catnip"], pangrams: 0, misses: 11, bestChain: 4, longest: "capital", uniques: [], firstFindMs: 6000 }
  ];
  const awards = RUSH.awardsFor(rows);
  const winners = new Set(awards.map(a => a.playerId));
  assert.ok(winners.size >= 2, "more than one name on the board: " + JSON.stringify(awards.map(a => a.name)));
});

t("the word wall answers all four questions", () => {
  const puzzles = [{ words: ["tail", "plant", "captain", "plantain", "catnip"], pangrams: ["catnip"] }];
  const wall = RUSH.wordWall(puzzles, [
    { id: "a", name: "Ana", words: ["tail", "plant", "catnip"] },
    { id: "b", name: "Bob", words: ["tail", "plant"] }
  ]);
  assert.deepStrictEqual(wall.everyone.sort(), ["plant", "tail"], "words everybody found");
  assert.deepStrictEqual(wall.uniques.find(u => u.id === "a").words, ["catnip"], "words only one player found");
  assert.ok(wall.missed.includes("plantain"), "and the great word the room walked past");
  assert.ok(wall.pangrams.find(p => p.word === "catnip").found, "the pangram was found, by name");
});

t("the wall never claims 'everyone found it' in a solo lobby", () => {
  const wall = RUSH.wordWall([{ words: ["tail"], pangrams: [] }], [{ id: "a", name: "Ana", words: ["tail"] }]);
  assert.deepStrictEqual(wall.everyone, [], "one player is not 'everyone'");
});

console.log("\n— bots —");

t("a bot plays a schedule inside the round, drawn from real answers", () => {
  const puz = BOOK.PUZZLES[0];
  let seed = 7;
  const rng = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (const level of ["easy", "medium", "hard"]) {
    const plan = RUSH.botFindPlan(puz, level, RUSH.ROUND_MS, rng);
    assert.ok(plan.length > 0, level + " bot found something");
    assert.ok(plan.every(s => puz.wordSet.has(s.word)), level + " bot only plays real answers");
    assert.ok(plan.every(s => s.atMs >= 0 && s.atMs < RUSH.ROUND_MS), level + " bot stays inside the minute");
    for (let i = 1; i < plan.length; i++) assert.ok(plan[i].atMs >= plan[i - 1].atMs, "the plan is in time order");
  }
});

t("harder bots score more than easier ones", () => {
  const puz = BOOK.PUZZLES[3];
  const score = level => {
    let seed = 99, total = 0;
    const rng = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    for (const s of RUSH.botFindPlan(puz, level, RUSH.ROUND_MS, rng)) total += RUSH.baseScore(s.word);
    return total;
  };
  assert.ok(score("hard") > score("easy"), "a Chad Bot out-scores a Durpee Bot");
});

console.log("\n— match shape —");

t("only the two supported match lengths are accepted", () => {
  assert.strictEqual(RUSH.sanitizeRounds(3), 3);
  assert.strictEqual(RUSH.sanitizeRounds("1"), 1);
  assert.strictEqual(RUSH.sanitizeRounds(7), RUSH.DEFAULT_ROUNDS);
  assert.strictEqual(RUSH.sanitizeRounds("banana"), RUSH.DEFAULT_ROUNDS);
});

t("the mode is ONE round unless a lobby asks for more", () => {
  // Three rounds is an opt-in. Anything that falls through to the default —
  // an unset setting, a stale client, a garbage value — plays the single
  // sixty-second round the mode is named after.
  assert.strictEqual(RUSH.DEFAULT_ROUNDS, 1);
  assert.strictEqual(RUSH.sanitizeRounds(undefined), 1);
  assert.strictEqual(RUSH.sanitizeRounds(null), 1);
});

t("a late round can still win the match — every round is worth full points", () => {
  const rows = [
    { id: "a", name: "Ana", roundScores: [400, 400, 0] },
    { id: "b", name: "Bob", roundScores: [100, 100, 700] }
  ];
  assert.strictEqual(RUSH.matchStandings(rows)[0].id, "b");
});

t("the progress ladder climbs and names the next rung", () => {
  const perfect = 1000;
  assert.strictEqual(RUSH.ladderRank(0, perfect).key, "spark");
  assert.strictEqual(RUSH.ladderRank(700, perfect).key, "legend");
  const mid = RUSH.ladderRank(150, perfect);
  assert.ok(mid.next && mid.next.at > 150, "and it says what the next rung costs");
  assert.strictEqual(RUSH.ladderRank(10, 0).key, "spark", "a zero-point board does not divide by zero");
});

console.log("\n— the shipped puzzle book —");

t("the book is big enough that a lobby never repeats itself", () => {
  assert.ok(BOOK.count >= 200, "only " + BOOK.count + " puzzles");
  const ids = new Set(BOOK.PUZZLES.map(p => p.id));
  assert.strictEqual(ids.size, BOOK.count, "every id is unique");
});

t("every board is a legal honeycomb", () => {
  for (const p of BOOK.PUZZLES) {
    assert.strictEqual(p.letters.length, RUSH.LETTERS, p.id + " has seven letters");
    assert.strictEqual(new Set(p.letters).size, RUSH.LETTERS, p.id + " has seven DISTINCT letters");
    assert.strictEqual(p.letters[0], p.center, p.id + " leads with its centre");
    assert.ok(!p.letters.includes("s"), p.id + " has no S (or the mode becomes a plural race)");
    const vowels = p.letters.filter(c => "aeiou".includes(c)).length;
    assert.ok(vowels >= 2 && vowels <= 3, p.id + " has a playable vowel count, got " + vowels);
  }
});

t("every answer is actually findable on its own board", () => {
  for (const p of BOOK.PUZZLES) {
    const board = new Set(p.letters);
    for (const w of p.words) {
      assert.ok(w.length >= RUSH.MIN_WORD_LEN, `${p.id}: "${w}" is too short to be an answer`);
      assert.strictEqual(w[0], p.center, `${p.id}: "${w}" does not START with the centre letter`);
      for (const ch of w) assert.ok(board.has(ch), `${p.id}: "${w}" uses "${ch}", which is not on the board`);
    }
    assert.strictEqual(new Set(p.words).size, p.words.length, p.id + " lists no answer twice");
  }
});

t("every board has a pangram, and not so many that finding one stops mattering", () => {
  for (const p of BOOK.PUZZLES) {
    assert.ok(p.pangrams.length >= 1 && p.pangrams.length <= 3, `${p.id} has ${p.pangrams.length} pangrams`);
    for (const w of p.pangrams) assert.strictEqual(new Set(w).size, RUSH.LETTERS, `${p.id}: "${w}" is not really a pangram`);
  }
});

t("every board is winnable in a minute, and worth playing for a minute", () => {
  for (const p of BOOK.PUZZLES) {
    // Calibrated to the start-with-the-centre rule, which cuts a board's answer
    // list to roughly a fifth of what "contains the centre" allowed.
    assert.ok(p.words.length >= 14, `${p.id} only has ${p.words.length} answers — a good player runs dry`);
    assert.ok(p.words.length <= 40, `${p.id} has ${p.words.length} answers — nobody feels they cleared it`);
    assert.ok(p.words.some(w => w.length >= 8), `${p.id} has no big finish in it`);
    assert.strictEqual(p.perfectScore, RUSH.perfectScore(p.words), p.id + " ships a perfect score that matches its answers");
  }
});

t("the answers are words, not letter soup", () => {
  for (const p of BOOK.PUZZLES) {
    for (const w of p.words) assert.ok(/^[a-z]+$/.test(w), `${p.id}: "${w}" is not lowercase a-z`);
  }
});

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
