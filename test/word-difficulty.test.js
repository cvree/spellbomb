"use strict";
/* =====================================================================
   SPELLBOMB — spelling difficulty engine calibration.

   lib/word-difficulty.js decides what every shelf in the game means, so its
   scale is not an implementation detail that can drift: if the model quietly
   stops agreeing with the grade benchmarks, every category silently
   re-calibrates and nothing else in the suite notices.

   The benchmarks below are the Grade 5 / 6 / 7 / 8 word lists the difficulty
   standard was written against. This file re-measures them on every run. A
   weight change that improves one word and wrecks the bands fails here.
   ===================================================================== */
const assert = require("assert");
const D = require("../lib/word-difficulty.js");

let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); pass++; console.log("  ✅ " + name); }
  catch (e) { fail++; console.log("  ❌ " + name + "\n     " + e.message); }
}

const split = s => s.trim().split(/\s+/);

/* The four benchmark bands. */
const GRADE5 = split(`photograph telephone microscope biography geography asteroid synonym
  bouquet souvenir croissant critique debris temperature entertainment achievement
  persistence interference tournament february immediately necessary thoroughly
  vocabulary environment`);
const GRADE6 = split(`occurrence embarrass accommodate exaggerate recommend committee
  aggressive occasionally curriculum dilemma millennium conscience existence
  acquaintance brilliance compliance circumference circumvent ambiguous beneficial
  characteristic controversy sufficient substantial`);
const GRADE7 = split(`metamorphosis phenomenon psychology philanthropy archaeology
  bibliography hierarchy entrepreneur connoisseur lieutenant bureaucracy surveillance
  rendezvous silhouette camouflage magnanimous omniscient recalcitrant loquacious
  anachronism juxtaposition onomatopoeia synecdoche denouement conscientious pneumonia
  mnemonic pseudonym paraphernalia idiosyncrasy bourgeois`);
const GRADE8 = split(`chrysanthemum fluorescent questionnaire miscellaneous idiosyncratic
  ephemeral labyrinthine perspicacious mellifluous soliloquy ubiquitous defenestration
  acquiescence supercilious capricious autochthonous cymotrichous prestidigitation
  tergiversation logorrhea sesquipedalian pulchritudinous magniloquent borborygmus
  diaphanous meretricious lachrymose schadenfreude chiaroscuro appoggiatura ctenophore
  phosphorescent tintinnabulation anfractuosity triskaidekaphobia`);

/* Words that must stay near the floor however the model changes. These are the
   ones the brief names explicitly as far below the desired baseline. */
const TRIVIAL = split("cat dog table water all age act car book red apple happy music garden yellow monkey rocket summer winter market button");

/* THE north-star pair. Long-and-phonetic must score BELOW short-and-evil, and
   if that ever inverts the whole engine has lost the plot. */
const LONG_PHONETIC = split("entertainment understanding transportation basketball championship relationship investigation presentation");
const SHORT_EVIL = split("queue colonel rhythm liaison fuchsia mnemonic yacht phlegm subpoena bologna gauge aisle");

const median = list => {
  const s = list.map(w => D.scoreWord(w)).sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};
const mean = list => list.reduce((a, w) => a + D.scoreWord(w), 0) / list.length;

console.log("\n— difficulty engine: grade calibration —");

t("the four grade bands come out strictly ordered", () => {
  const m = [median(GRADE5), median(GRADE6), median(GRADE7), median(GRADE8)];
  assert.ok(m[0] < m[1], `Grade 5 (${m[0]}) must sit below Grade 6 (${m[1]})`);
  assert.ok(m[1] < m[2], `Grade 6 (${m[1]}) must sit below Grade 7 (${m[2]})`);
  assert.ok(m[2] < m[3], `Grade 7 (${m[2]}) must sit below Grade 8 (${m[3]})`);
});

t("each band's median lands on the shelf its grade is defined as", () => {
  // Shelf 1 = lower/middle G5, 2 = upper G5→G6, 3 = upper G6→G7, 4 = upper G7→G8, 5 = championship.
  const want = { 5: [1, 2], 6: [2, 3], 7: [3, 4], 8: [4, 5] };
  const got = { 5: D.shelfFor(median(GRADE5)), 6: D.shelfFor(median(GRADE6)),
                7: D.shelfFor(median(GRADE7)), 8: D.shelfFor(median(GRADE8)) };
  for (const [grade, allowed] of Object.entries(want))
    assert.ok(allowed.includes(got[grade]),
      `Grade ${grade} median lands on shelf ${got[grade]}, wanted one of ${allowed.join("/")}`);
});

t("trivial vocabulary stays far below the Grade 5 floor", () => {
  // The brief is explicit: cat/dog/table/water must not define normal play.
  const worst = TRIVIAL.map(w => ({ w, s: D.scoreWord(w) })).sort((a, b) => b.s - a.s)[0];
  assert.ok(mean(TRIVIAL) < 12, `trivial mean is ${mean(TRIVIAL).toFixed(1)}, expected under 12`);
  assert.ok(worst.s < median(GRADE5), `"${worst.w}" (${worst.s}) reaches the Grade 5 median`);
  TRIVIAL.forEach(w => assert.strictEqual(D.shelfFor(w), 1, `${w} should be shelf 1`));
});

console.log("\n— difficulty engine: length is not difficulty —");

t("long phonetic words score below short irregular ones", () => {
  // THE north star. If this inverts, the engine is ranking typing speed.
  const lp = mean(LONG_PHONETIC), se = mean(SHORT_EVIL);
  assert.ok(se > lp * 2.5, `short-evil (${se.toFixed(1)}) must dominate long-phonetic (${lp.toFixed(1)})`);
});

t("every long phonetic word is easier than every short evil word", () => {
  const hardestPhonetic = Math.max(...LONG_PHONETIC.map(w => D.scoreWord(w)));
  const easiestEvil = Math.min(...SHORT_EVIL.map(w => D.scoreWord(w)));
  assert.ok(hardestPhonetic < easiestEvil,
    `hardest phonetic ${hardestPhonetic} >= easiest evil ${easiestEvil}`);
});

t("the individually famous traps all reach the top two shelves", () => {
  // These are the words the brief names as fantastic SpellBomb words.
  for (const w of ["queue", "colonel", "rhythm", "liaison", "fuchsia", "mnemonic", "yacht"])
    assert.ok(D.shelfFor(w) >= 4, `${w} landed on shelf ${D.shelfFor(w)}, expected 4 or 5`);
});

t("adding letters alone cannot buy a hard shelf", () => {
  /* Real, long, uncurated, and transparently spelled. None of these is in the
     override table, so this measures the FORMULA's opinion of sheer size —
     which has to be "not much". Size is capped as a group before the curve
     precisely so a word with no traps cannot climb the ladder by being long. */
  const longPhonetic = "thunderstorm grandparents screwdriver wheelbarrow butterscotch flashlight campgrounds handwriting".split(" ");
  for (const w of longPhonetic)
    assert.ok(D.shelfFor(w) <= 2, `${w} (${D.scoreWord(w)}) reached shelf ${D.shelfFor(w)} on length alone`);
});

console.log("\n— difficulty engine: the model itself —");

t("scoring is deterministic and order-independent", () => {
  const w = "conscientious";
  const a = D.scoreWord(w), b = D.scoreWord(w.toUpperCase()), c = D.scoreWord("  " + w + " ");
  assert.strictEqual(a, b); assert.strictEqual(a, c);
});

t("diacritics fold, so an accent never changes an English score", () => {
  assert.strictEqual(D.scoreWord("cafe"), D.scoreWord("café"));
});

t("the formula and the curated overrides live on the same scale", () => {
  /* Overrides exist for words no pattern can reach (`colonel` is hard because
     it is said "kernel"). But if the FORMULA systematically scored 30 points
     below the human judgement, the shelves would mean one thing for curated
     words and another for the other six thousand. Excluding the deliberately
     arbitrary ones, the two must broadly agree. */
  const arbitrary = new Set(["colonel", "yacht", "queue", "quay", "indict", "victuals", "corps",
    "buoy", "coup", "awry", "fuchsia", "liaison", "chassis", "bologna", "sergeant", "subpoena",
    "segue", "aisle", "faux", "gauge", "choir", "receipt", "khaki", "asthma", "isthmus", "phlegm"]);
  const gaps = [];
  for (const [word, ov] of Object.entries(D.OVERRIDES)) {
    if (arbitrary.has(word) || ov < 40) continue;
    delete D.OVERRIDES[word];
    const formula = D.explain(word).score;
    D.OVERRIDES[word] = ov;
    gaps.push(ov - formula);
  }
  const avg = gaps.reduce((a, b) => a + b, 0) / gaps.length;
  assert.ok(avg < 26, `formula runs ${avg.toFixed(1)} points under the curated scale`);
});

t("trap density counts independent families, not repeats", () => {
  // "bookkeeper" has three doubles and one idea; "silhouette" is hard in several ways.
  assert.ok(D.trapDensity("silhouette") > D.trapDensity("bookkeeper"),
    "a multi-family word must out-rank a word with one trap repeated");
});

t("proper nouns carry an unpredictability premium that scales with syllables", () => {
  const plain = D.scoreWord("antetokounmpo");
  const named = D.scoreWord("antetokounmpo", { proper: true });
  assert.ok(named > plain, "the premium did not apply");
  const shortName = D.scoreWord("noah", { proper: true }) - D.scoreWord("noah");
  const longName = D.scoreWord("antetokounmpo", { proper: true }) - plain;
  assert.ok(longName > shortName, "the premium must grow with syllable count");
});

console.log("\n— difficulty engine: the Spanish curve —");

t("Spanish is scored on its own traps, not translated English rules", () => {
  // `hola` is silent-h and trivial; the English model sees a 4-letter word.
  const easy = D.scoreWord("escuela", { lang: "es" });
  const hard = D.scoreWord("contrarrevolución", { lang: "es" });
  assert.ok(hard > easy * 3, `Spanish curve is flat: ${easy} vs ${hard}`);
});

t("Spanish and English land on one shared scale", () => {
  // Both packs feed the same shelf bounds, so a shelf-4 Spanish word and a
  // shelf-4 English word have to represent comparable player challenge.
  const es = D.scoreWord("otorrinolaringología", { lang: "es" });
  assert.ok(D.shelfFor(es) >= 4, `the hardest Spanish word only reached shelf ${D.shelfFor(es)}`);
  assert.ok(D.scoreWord("escuela", { lang: "es" }) < 26, "a plain Spanish word reached shelf 2+");
});

t("Spanish accents are scored but never required", () => {
  // Knowing where the tilde goes is real knowledge, so it earns points; but
  // server.js folds diacritics on both sides, so it is never a wrong answer.
  assert.ok(D.scoreWord("médico", { lang: "es" }) > D.scoreWord("medico", { lang: "es" }),
    "accent placement should register as difficulty");
  assert.strictEqual(D.fold("médico"), D.fold("medico"));
});

console.log("\n— difficulty engine: pool helpers —");

t("hardestSlice returns the top of a pool and never starves it", () => {
  const pool = ["cat", "table", "rhythm", "colonel", "yacht", "water", "apple", "queue", "banana", "monkey"];
  const top = D.hardestSlice(pool, 0.3, { min: 3 });
  assert.ok(top.length >= 3, "slice collapsed below its minimum");
  assert.ok(top.includes("colonel") && !top.includes("cat"), "slice did not take the hardest words");
  assert.strictEqual(D.hardestSlice(pool, 0).length >= 3, true, "a zero fraction must still return the minimum");
});

t("rankByDifficulty is a total, stable order", () => {
  const a = D.rankByDifficulty(["yacht", "cat", "rhythm"]);
  const b = D.rankByDifficulty(["cat", "rhythm", "yacht"]);
  assert.deepStrictEqual(a, b, "ranking depends on input order");
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
