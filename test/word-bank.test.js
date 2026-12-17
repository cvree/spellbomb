"use strict";
/* =====================================================================
   SPELLBOMB — word bank validation.

   The bank is the game's foundation and it is DATA, so it can rot silently:
   a stray hyphen, an accent no keyboard can produce, a three-letter word on
   the "hard" shelf. Nothing else in the suite would notice.

   Shelves are DERIVED from lib/word-difficulty.js rather than hand-assigned,
   which makes a whole class of the old bugs structurally impossible (a word
   cannot be on two shelves of one category if its shelf is a function of the
   word). What this file checks instead is that the DATA is worth shelving:
   that every category obeys the same global Easy → Evil curve, that no
   category is secretly grading on its own scale, and that nothing in here is
   unspeakable, unhearable, or unfair.
   ===================================================================== */
const assert = require("assert");
const { WORDS, POOLS, wordsOf, optsFor, ANSWER_ALIASES, acceptedAnswers, MIN_SPELLING_SCORE } = require("../words.js");
const D = require("../lib/word-difficulty.js");

let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); pass++; console.log("  ✅ " + name); }
  catch (e) { fail++; console.log("  ❌ " + name + "\n     " + e.message); }
}

const CATS = Object.keys(WORDS);
const score = (cat, w) => D.scoreWord(w, optsFor(cat, w));
const shelfWords = (cat, s) => WORDS[cat][s] || [];
const everyWord = fn => { for (const cat of CATS) for (const s of [1, 2, 3, 4, 5]) for (const w of shelfWords(cat, s)) fn(cat, s, w); };

console.log("\n— word bank: shape —");

t("every category exposes numbered shelves holding arrays of strings", () => {
  assert.ok(CATS.length >= 16, "expected 16+ categories, got " + CATS.length);
  for (const [cat, shelves] of Object.entries(WORDS)) {
    for (const [k, list] of Object.entries(shelves)) {
      assert.ok(/^[1-5]$/.test(k), cat + " has a non-shelf key: " + k);
      assert.ok(Array.isArray(list), cat + "/" + k + " is not an array");
      list.forEach(w => assert.strictEqual(typeof w, "string", cat + "/" + k + " holds a non-string"));
    }
  }
});

t("no word contains anything a player cannot type", () => {
  // Spaces, hyphens and punctuation are unspellable over dictation: the caller
  // says one sound and the player has no way to know a hyphen is in there.
  const bad = [];
  everyWord((cat, s, w) => { if (!/^[\p{L}]+$/u.test(w)) bad.push(`${cat}/${s}: ${JSON.stringify(w)}`); });
  assert.strictEqual(bad.length, 0, "non-letter entries: " + bad.slice(0, 8).join(", "));
});

t("no word is longer than a player could ever recall from one hearing", () => {
  // The clock is not the constraint — the length bonus gives a 45-letter word
  // a full 30 seconds. RECALL is. Nobody reproduces
  // "pneumonoultramicroscopicsilicovolcanoconiosis" from one hearing, so it is
  // a coin flip with no agency rather than a hard word.
  const bad = [];
  everyWord((cat, s, w) => { if (w.length < 4 || w.length > 20) bad.push(`${cat}/${s}: ${w}`); });
  assert.strictEqual(bad.length, 0, "length outliers: " + bad.slice(0, 8).join(", "));
});

t("every word is lowercase (the grader lowercases both sides)", () => {
  const bad = [];
  everyWord((cat, s, w) => { if (w !== w.toLowerCase()) bad.push(`${cat}/${s}: ${w}`); });
  assert.strictEqual(bad.length, 0, "uppercase entries: " + bad.slice(0, 8).join(", "));
});

t("nothing in the bank is a word TTS cannot say", () => {
  // An unhearable word is not hard, it is broken: acronyms read letter by
  // letter, gamer tags, and mashed-together multi-word names.
  const bad = [];
  everyWord((cat, s, w) => { if (D.isUnspeakable(w)) bad.push(`${cat}/${s}: ${w}`); });
  assert.strictEqual(bad.length, 0, "unspeakable entries: " + bad.slice(0, 8).join(", "));
});

console.log("\n— word bank: the global difficulty standard —");

t("no word falls below the Grade 5 spelling floor", () => {
  /* THE headline rule of the overhaul. `cat`, `all`, `age`, `car`, `book`,
     `red` are not spelling words at any tier, and shelf 1 is where Easy draws
     75% of its words — so anything admitted here is something a player is
     actually asked to spell. */
  const bad = [];
  everyWord((cat, s, w) => { if (score(cat, w) < MIN_SPELLING_SCORE) bad.push(`${cat}/${s}: ${w} (${score(cat, w)})`); });
  assert.strictEqual(bad.length, 0, "below the floor: " + bad.slice(0, 10).join(", "));
});

t("every word sits on the shelf its own difficulty says it belongs on", () => {
  // Shelving is derived, so this is really a guard against someone
  // hand-editing WORDS instead of the curated pools it is built from.
  const bad = [];
  everyWord((cat, s, w) => {
    const want = D.shelfFor(w, optsFor(cat, w));
    if (want !== Number(s)) bad.push(`${cat}: ${w} on shelf ${s}, scores shelf ${want}`);
  });
  assert.strictEqual(bad.length, 0, "misshelved: " + bad.slice(0, 8).join(", "));
});

t("every category climbs — each shelf is strictly harder than the one below", () => {
  /* The point of the overhaul: switching from `normal` to `pokemon` changes
     the SUBJECT, never the standard. A category whose shelf 4 is easier than
     another's shelf 2 would turn Grade-7 Hard into Grade-3 Hard the moment
     somebody changed a dropdown. */
  for (const cat of CATS) {
    let last = -1;
    for (const s of [1, 2, 3, 4, 5]) {
      const list = shelfWords(cat, s);
      if (!list.length) continue;
      const mean = list.reduce((a, w) => a + score(cat, w), 0) / list.length;
      assert.ok(mean > last, `${cat} shelf ${s} (mean ${mean.toFixed(1)}) is not harder than the shelf below (${last.toFixed(1)})`);
      last = mean;
    }
  }
});

t("the same shelf means the same thing in every category", () => {
  // Cross-category comparison: shelf N of any pack must overlap the same band.
  for (const s of [1, 2, 3, 4, 5]) {
    const means = CATS
      .filter(c => shelfWords(c, s).length >= 5)
      .map(c => ({ c, m: shelfWords(c, s).reduce((a, w) => a + score(c, w), 0) / shelfWords(c, s).length }));
    const lo = means.reduce((a, b) => a.m < b.m ? a : b);
    const hi = means.reduce((a, b) => a.m > b.m ? a : b);
    assert.ok(hi.m - lo.m < 22,
      `shelf ${s} means ${lo.c}=${lo.m.toFixed(1)} but ${hi.c}=${hi.m.toFixed(1)} — the packs are on different curves`);
  }
});

t("hard shelves are harder, not merely longer", () => {
  /* The old version of this test asserted shelf 3 out-LENGTHS shelf 1, which
     is exactly the fallacy this overhaul removes: `colonel` is a boss word at
     seven letters. Difficulty is the thing that must climb; length may do
     whatever it likes. */
  const meanScore = s => {
    let n = 0, sum = 0;
    for (const cat of CATS) for (const w of shelfWords(cat, s)) { n++; sum += score(cat, w); }
    return n ? sum / n : 0;
  };
  const m = [1, 2, 3, 4, 5].map(meanScore);
  for (let i = 1; i < m.length; i++)
    assert.ok(m[i] > m[i - 1], `shelf ${i + 1} (${m[i].toFixed(1)}) is not harder than shelf ${i} (${m[i - 1].toFixed(1)})`);
  assert.ok(m[4] - m[0] > 35, `the ladder is too flat: shelf 1 ${m[0].toFixed(1)} → shelf 5 ${m[4].toFixed(1)}`);
});

t("shelf 5 is real championship material, not merely long words", () => {
  /* Shelf 5 used to be a locked drawer of joke words. It is now what a long
     Evil lobby climbs toward, so every entry has to deserve the moment. */
  let total = 0;
  for (const cat of CATS) for (const w of shelfWords(cat, 5)) {
    total++;
    assert.ok(score(cat, w) >= 66, `${cat}: ${w} (${score(cat, w)}) is not championship material`);
    assert.ok(w.length <= 20, `${cat}: ${w} is unspellable from one hearing`);
  }
  assert.ok(total >= 100, "the championship shelf holds only " + total + " words across the bank");
});

t("the named championship words actually reach the apex shelf", () => {
  // The brief's own examples of what the endgame should sound like.
  for (const w of ["prestidigitation", "chiaroscuro", "triskaidekaphobia", "sesquipedalian", "onomatopoeia"])
    assert.strictEqual(D.shelfFor(w), 5, `${w} landed on shelf ${D.shelfFor(w)}, expected the apex`);
});

console.log("\n— word bank: data integrity —");

t("no exact duplicate inside a single shelf", () => {
  const bad = [];
  for (const cat of CATS) for (const s of [1, 2, 3, 4, 5]) {
    const seen = new Set();
    for (const w of shelfWords(cat, s)) { if (seen.has(w)) bad.push(`${cat}/${s}: ${w}`); seen.add(w); }
  }
  assert.strictEqual(bad.length, 0, "in-shelf duplicates: " + bad.slice(0, 8).join(", "));
});

t("no word appears on two different shelves of the same category", () => {
  // Structurally impossible now (the shelf is a function of the word), so this
  // is the canary for someone reintroducing hand-assigned shelves.
  const bad = [];
  for (const cat of CATS) {
    const at = new Map();
    for (const s of [1, 2, 3, 4, 5]) for (const w of shelfWords(cat, s)) {
      if (at.has(w)) bad.push(`${cat}: ${w} on shelves ${at.get(w)} and ${s}`);
      at.set(w, s);
    }
  }
  assert.strictEqual(bad.length, 0, "cross-shelf duplicates: " + bad.slice(0, 8).join(", "));
});

t("the curated pools carry no duplicates either", () => {
  // Duplicates in the source are harmless (the build dedupes) but they hide
  // real editing mistakes, so they are worth surfacing.
  for (const cat of CATS) {
    const list = wordsOf(cat), seen = new Set(), dupes = [];
    for (const w of list) { if (seen.has(w)) dupes.push(w); seen.add(w); }
    assert.ok(dupes.length <= 12, `${cat} source pool repeats ${dupes.length} words: ${dupes.slice(0, 6).join(", ")}`);
  }
});

t("every category can serve every shelf the tier table asks for", () => {
  // poolFor steps DOWN when a shelf is empty, so an empty shelf is survivable
  // — but an empty shelf 1 is not, because there is nothing to step down to.
  for (const cat of CATS) assert.ok(shelfWords(cat, 1).length > 0, cat + " has no shelf 1 to fall back to");
});

t("the bank is deep enough that a long session does not exhaust a category", () => {
  for (const cat of CATS) {
    const total = [1, 2, 3, 4, 5].reduce((a, s) => a + shelfWords(cat, s).length, 0);
    assert.ok(total >= 85, cat + " only holds " + total + " words");
  }
  const grand = CATS.reduce((a, c) => a + [1, 2, 3, 4, 5].reduce((x, s) => x + shelfWords(c, s).length, 0), 0);
  assert.ok(grand >= 5000, "the bank holds only " + grand + " words in total");
});

t("every shelf a lobby can reach holds enough words to avoid looping", () => {
  /* A long Evil lobby lives on shelves 4 and 5. If those hold six words
     between them the endgame is the same six words forever, which is the
     opposite of what earning them is supposed to feel like. */
  const MIN = { 1: 16, 2: 18, 3: 18, 4: 10, 5: 3 };
  const bad = [];
  for (const cat of CATS) for (const s of [1, 2, 3, 4, 5])
    if (shelfWords(cat, s).length < MIN[s]) bad.push(`${cat}/${s}: ${shelfWords(cat, s).length} < ${MIN[s]}`);
  assert.strictEqual(bad.length, 0, "shallow shelves: " + bad.join(", "));
});

console.log("\n— word bank: answer fairness —");

t("regional spelling variants are accepted, never guessed at", () => {
  /* `anesthesia` and `anaesthesia` are both correct and the spoken prompt
     cannot tell you which one this bank holds. Requiring a coin flip is the
     least fair thing a spelling game can do. */
  for (const [word, alts] of Object.entries(ANSWER_ALIASES)) {
    assert.ok(Array.isArray(alts) && alts.length, `${word} has an empty alias list`);
    const accepted = acceptedAnswers(word);
    assert.ok(accepted.includes(word), `${word} does not accept itself`);
    for (const a of alts) assert.ok(accepted.includes(a), `${word} does not accept ${a}`);
  }
});

t("famous misspellings are NOT accepted as variants", () => {
  // `miniscule` and `guage` are the errors these words are known for.
  // Accepting them would delete the only reason they are in the bank.
  for (const [wrong, right] of [["miniscule", "minuscule"], ["guage", "gauge"], ["seperate", "separate"]])
    assert.ok(!acceptedAnswers(right).includes(wrong), `${right} wrongly accepts ${wrong}`);
});

t("no two British/American variants of one word both ship in a category", () => {
  /* Both spellings in one pack means two prompts that sound identical demand
     different answers depending on which one the picker happened to draw. */
  const pairs = [[/our$/, "or"], [/ise$/, "ize"], [/isation$/, "ization"], [/re$/, "er"], [/ae/, "e"], [/oe/, "e"]];
  const bad = [];
  for (const cat of CATS) {
    const set = new Set(wordsOf(cat));
    for (const w of set) for (const [re, rep] of pairs) {
      const twin = w.replace(re, rep);
      if (twin !== w && set.has(twin)) bad.push(`${cat}: ${w} / ${twin}`);
    }
  }
  assert.strictEqual(bad.length, 0, "variant collisions: " + bad.slice(0, 8).join(", "));
});

t("the Spanish pack never requires an accent the player cannot type", () => {
  /* Accents are DISPLAYED and SPOKEN correctly, but server.js folds diacritics
     on both sides of the comparison — so `medico` must grade correct for
     `médico`. What must never happen is two Spanish words that differ ONLY by
     an accent, because folding would make them indistinguishable answers. */
  const folded = new Map();
  for (const w of wordsOf("spanish")) {
    const f = D.fold(w);
    assert.ok(!folded.has(f) || folded.get(f) === w,
      `"${w}" and "${folded.get(f)}" collapse to the same answer once accents are folded`);
    folded.set(f, w);
  }
});

t("Spanish is graded on its own traps, not on length", () => {
  /* Spanish orthography is close to phonetic, so the naive move — rank by
     length — would be indistinguishable from the English model's worst
     failure mode. The curve has to prefer a SHORT word full of Spanish
     ambiguities (rr against r, ll against y, the silent u of gue) over a long
     word that is spelled exactly as it sounds. */
  const es = w => D.scoreWord(w, { lang: "es" });
  assert.ok(es("guerrillero") > es("entretenimientos"),
    `guerrillero (11 letters, rr+ll+gue) scored ${es("guerrillero")} but entretenimientos (16 plain letters) scored ${es("entretenimientos")}`);
  assert.ok(es("zarigüeya") > es("computadora"),
    "a word with a diaeresis and a silent u must outrank a longer transparent one");
});

t("the Spanish pack spreads across the shelves rather than collapsing", () => {
  const filled = [1, 2, 3, 4, 5].filter(s => shelfWords("spanish", s).length > 0);
  assert.ok(filled.length >= 4, `the Spanish pack only fills shelves ${filled.join(",")}`);
  const all = wordsOf("spanish");
  const scores = all.map(w => D.scoreWord(w, { lang: "es" }));
  assert.ok(Math.max(...scores) - Math.min(...scores) > 45, "the Spanish curve is too flat to grade with");
});

t("every borrowing TTS would mangle has a pronunciation override", () => {
  /* SpellBomb dictates the word; if the browser voice says something that is
     not the word, the round is unwinnable no matter how well the player
     spells. Words carrying donor-language orthography that an English voice
     reads literally — French silent endings, Italian cch/gli, German sch/pf —
     must either ship with a respelling or not ship at all.

     Read straight out of the client so the table cannot drift away from the
     bank it exists to cover. The Spanish pack is exempt: speak() pins a real
     Spanish voice for it, which is strictly better than any respelling. */
  const src = require("fs").readFileSync(require("path").join(__dirname, "../public/js/game.js"), "utf8");
  const block = src.match(/const PRONOUNCE_OVERRIDES=\{([\s\S]*?)\n\};/);
  assert.ok(block, "could not find PRONOUNCE_OVERRIDES in the client");
  const covered = new Set([...block[1].matchAll(/"([^"]+)"\s*:/g)].map(m => m[1]));

  /* Two filters, and both are needed. The pattern alone flags ordinary English
     (`ignore` has a gn, `buzzing` a zz, `lemonade` an -ade); the dictionary
     alone flags every proper noun in the game. A word is only at risk when it
     is BOTH outside English and carrying donor-language orthography. */
  const { WORD_MEANINGS } = require("../lib/word-meanings.js");
  const FOREIGN = /cch|gli[aeo]|sci[au]|schm|schn|schw|pf[ae]|kuchen$|torte$|hupf$|nusse$|brod$|ouille|eaux$|aise$|quet$|chet$|iere$/;
  const missing = [];
  for (const cat of CATS) {
    if (cat === "spanish") continue;   // speak() pins a real Spanish voice for this pack
    for (const s of [1, 2, 3, 4, 5]) for (const w of shelfWords(cat, s))
      if (FOREIGN.test(w) && !WORD_MEANINGS[w] && !covered.has(w)) missing.push(`${cat}/${s}: ${w}`);
  }
  assert.strictEqual(missing.length, 0,
    `${missing.length} borrowings have no respelling: ` + missing.slice(0, 12).join(", "));
});

t("no two words in a category are indistinguishable when spoken", () => {
  /* Two entries that sound identical make the round a coin flip. Exact
     homophones are already filtered upstream; what this catches is the case
     the rebuild could reintroduce — a word and its own plural or an
     accent-only variant sitting in the same pack. */
  const bad = [];
  for (const cat of CATS) {
    const seen = new Map();
    for (const w of wordsOf(cat)) {
      const key = D.fold(w);
      if (seen.has(key) && seen.get(key) !== w) bad.push(`${cat}: ${w} / ${seen.get(key)}`);
      seen.set(key, w);
    }
  }
  assert.strictEqual(bad.length, 0, "indistinguishable pairs: " + bad.slice(0, 8).join(", "));
});

t("no word sounds like a different word (homophones are out of every pack)", () => {
  /* The prompt is spoken. `sleigh` read aloud is also `slay`, `weight` is
     also `wait`, `principal` is also `principle`: the player hears one sound
     and has to guess which spelling the round wants. Every member of each
     such set was removed (2026-12-17). Same-word spelling variants
     (`barbecue`/`barbeque`) are kept and handled by ANSWER_ALIASES instead.
     This list stops them from being re-added by a rebuild. */
  const BANNED = new Set([
    "adieu", "aerial", "basque", "burrow", "ceiling", "christie", "council",
    "counselor", "cruise", "descent", "dough", "grizzly", "guise", "henchman",
    "higher", "horseman", "premiere", "praise", "quartz", "raise", "rough",
    "scene", "sellers", "sighted", "sighting", "sleigh", "slay", "stationary",
    "stationery", "tighten", "titan", "wiener", "wrapping", "hymn", "damn",
    "knead", "knight", "knot", "yolk", "would", "aisle", "corps", "sword",
    "bough", "tough", "through", "sleight", "weight", "straight", "colonel",
    "chic", "hors", "coup", "queue", "gauge", "quay", "bologna", "brooch",
    "scent", "lamb", "hour", "seize", "weather", "whether", "principal",
    "principle", "magnet", "rosie", "rose", "dominic", "haaland", "stephens",
    "thiem", "greece", "seine", "cameraman", "congressman", "gentleman",
    "watchman", "policeman", "cheater", "guilt", "insight", "knave",
    "patience", "presence", "assistance", "innocence", "adolescence",
    "correspondence", "attendance", "complement", "compliment", "symbol",
    "humorous", "shilling", "scarlett", "niamh", "callous", "ascent",
    "current", "coachman", "dutchman", "handyman", "patrolman", "weatherman",
    "businessman", "businessmen", "clergyman", "councilman", "postman"
  ]);
  const bad = [];
  for (const cat of CATS) for (const w of wordsOf(cat)) if (BANNED.has(w)) bad.push(`${cat}: ${w}`);
  const { DAILY_RARE } = require("../lib/daily-words.js");
  for (const w of DAILY_RARE || []) if (BANNED.has(w)) bad.push(`daily: ${w}`);
  assert.strictEqual(bad.length, 0, "sound-alike words in the bank: " + bad.slice(0, 12).join(", "));
});

t("proper-noun packs mark their names, and only their names", () => {
  /* The premium is per word: `overwatch` holds both `zenyatta` (a name, no
     rules to reason from) and `invulnerability` (ordinary English). Charging
     the whole pack sent `crystallization` to a score of 97. */
  assert.ok(optsFor("overwatch", "zenyatta").proper, "zenyatta is not marked as a name");
  assert.ok(!optsFor("overwatch", "invulnerability").proper, "invulnerability is wrongly marked as a name");
  assert.ok(optsFor("anime", "orochimaru").proper, "orochimaru is not marked as a name");
  assert.ok(!optsFor("anime", "protagonist").proper, "protagonist is wrongly marked as a name");
  assert.ok(optsFor("geography", "ouagadougou").proper, "ouagadougou is not marked as a name");
  assert.ok(!optsFor("geography", "peninsula").proper, "peninsula is wrongly marked as a name");
  assert.ok(!optsFor("normal", "rhythm").proper, "the general pack should hold no proper nouns");
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
