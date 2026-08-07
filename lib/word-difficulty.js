"use strict";
/* =====================================================================
   SPELLBOMB — SPELLING DIFFICULTY ENGINE (pure, deterministic)

   THE PROBLEM THIS SOLVES
   The word bank used to be shelved by FREQUENCY: shelf 1 held the words
   people say most, shelf 4 held the words people say least. That is a model
   of obscurity, not of spelling. It produced shelves where "davy", "mako"
   and "judo" sat on the hardest shelf (nobody says them) while "rhythm",
   "colonel" and "queue" — words that end careers at spelling bees — were
   scattered wherever their subtitle frequency happened to land.

   SpellBomb dictates a word aloud and asks you to reconstruct its spelling.
   The ONLY thing that makes that hard is the distance between what you hear
   and what you must type. That distance is what this module measures.

   LENGTH IS NOT DIFFICULTY. "entertainment" is thirteen phonetic letters and
   a fifth-grader spells it; "yacht" is five letters and adults miss it. Length
   is in the model, but it is capped at a small fraction of the total so it can
   never outvote a real trap.

   HOW THE SCORE WORKS
   A word earns points from independent TRAP FAMILIES, each capped so that one
   family cannot run away with the score:

     silent      letters you hear nothing of        (thumb, castle, subtle)
     grapheme    a sound spelled an unexpected way  (ph, gh, sc, gu, que)
     origin      Greek/Latin/French/Italian/German  (psych-, -eau, gnocchi)
     doubling    which consonant doubles, and why   (occurrence, embarrass)
     schwa       unstressed vowels with no clue     (-ance/-ence, -able/-ible)
     vowels      vowel sequences that are not the obvious one
     clusters    consonant runs English rarely uses (chth, phth, sthm, rrh)
     rare        letters and bigrams outside normal English orthotactics
     length      lightly weighted, capped, last

   Then curated OVERRIDES have the final word, because language does not
   submit to a formula. `colonel` is not hard for any reason a regex can see —
   it is hard because it is pronounced "kernel". A short table of hand-set
   scores beats an elaborate model that still gets those wrong.

   WHAT USES THIS
     · scripts/rebuild-word-bank.js — shelves every word in the bank
     · server.js pickWords          — biases hot streaks toward trap-dense words
     · server.js Boss Words         — draws the genuinely scary ones
     · test/word-difficulty.test.js — calibration against grade benchmarks
     · test/word-bank.test.js       — asserts each shelf holds what it claims

   The module is pure: a word in, a number out, no state, no I/O. Scores are
   memoized because the picker asks for them on a hot path.
   ===================================================================== */

const SCORE_MAX = 100;

/* ---------------------------------------------------------------------
   SHELF BOUNDS — the single place the five obscurity shelves are defined.

   Shelf 1  Easy core .............. lower/middle Grade 5
   Shelf 2  Easy ceiling / Normal core  upper Grade 5 → Grade 6
   Shelf 3  Normal ceiling / Hard core  upper Grade 6 → Grade 7
   Shelf 4  Hard ceiling / Evil core .. upper Grade 7 → Grade 8
   Shelf 5  Evil apex ............... championship / finals material

   Shelf 5 is no longer a joke drawer. It holds real, valid, horrifying
   spelling words, and the endgame reaches it on purpose.
   --------------------------------------------------------------------- */
/* Read straight off the four grade benchmark lists in the brief, whose
   measured medians are 26 / 34 / 52 / 66 (see test/word-difficulty.test.js —
   it re-measures them on every run, so these boundaries cannot silently stop
   meaning what they say). Each boundary sits where one band hands over to the
   next, which is why the shelf a word lands on IS its grade level. */
const SHELF_BOUNDS = [26, 40, 55, 66];   // < 26 → 1, < 40 → 2, < 55 → 3, < 66 → 4, else 5

/* The same ladder expressed as school grades, for tests and tooling. The
   bounds are shared on purpose: "which shelf" and "which grade" are the same
   question asked twice, and letting them drift apart is how a category quietly
   stops meaning what its label says. */
const GRADE_BOUNDS = SHELF_BOUNDS;       // → grades 4-, 5, 6, 7, 8+

/* =====================================================================
   TRAP TABLES
   Every entry: [tag, pattern, weight]. Patterns are tested against the
   lowercased, diacritic-folded word. Weights were fitted against the four
   grade benchmark lists (see test/word-difficulty.test.js) — change one and
   the calibration test will tell you immediately.
   ===================================================================== */

/* --- silent letters: the purest form of "you cannot hear it" --- */
const SILENT = [
  ["silent-ough",   /ough/,                    11],
  ["silent-augh",   /augh/,                     9],
  ["silent-eigh",   /eigh/,                     9],
  ["silent-gh",     /gh/,                       6],
  ["silent-kn",     /^kn|[aeiou]kn/,            9],
  ["silent-wr",     /^wr/,                      8],
  ["silent-gn",     /^gn|gn$/,                  9],
  ["silent-ps",     /^ps/,                      9],
  ["silent-pn",     /^pn/,                     11],
  ["silent-pt",     /^pt/,                     11],
  ["silent-mn",     /^mn/,                     11],
  ["silent-mb",     /mb$|mbs$/,                 8],
  ["silent-mn-end", /mn$|mns$/,                 9],
  ["silent-gm",     /gm$|gms$/,                 9],
  ["silent-bt",     /bt/,                       8],
  ["silent-stle",   /stle|stl/,                 7],
  ["silent-lm",     /lm|lk$|lf$|lves$/,         5],
  ["silent-rh",     /^rh/,                      8],
  ["silent-sc",     /sc[eiy]/,                  7],
  ["silent-gu",     /gu[eiy]/,                  6],
  ["silent-que",    /que$|ques$/,               7],
  ["silent-h",      /^(h[ouei]r|rh|kh|gh|wh[oa])/, 4],
  ["silent-xc",     /xc[eiy]/,                  6],
  ["silent-dj",     /dj/,                       6]
];
const SILENT_CAP = 22;

/* --- graphemes: a sound spelled a way the ear cannot predict --- */
const GRAPHEME = [
  ["ph",       /ph/,                6],
  /* `ch` said as /k/ — the Greek one. The ear hears "k" and the hand wants to
     write k, so every word in this family is a spelling decision. */
  ["chr",      /ch[rlmn]|arch[aei]|chor|chem|chol|chao|cham[ep]|chit|chy|ache$|schol|echo|anchor|mach[iy]|orch[ei]/, 6],
  ["tion",     /[ct]ion|ssion|xion/, 3],
  ["cious",    /[ct]ious|[ct]eous/,  6],
  ["tial",     /[ct]ial|[ct]ual/,    5],
  ["soft-c",   /c[eiy]/,             3],
  ["soft-g",   /g[eiy]/,             3],
  ["tch",      /tch/,                2],
  ["dge",      /dg[eiy]/,            3],
  ["igh",      /igh/,                4],
  /* y doing a vowel's job — medially (rhythm, syllable) or as the first
     vowel of the word (hyacinth, cynical, hygiene). The ear reports a vowel
     sound and the hand has five letters to choose from. */
  ["y-vowel",  /[bcdfghjklmnpqrstvwxz]y[bcdfghjklmnpqrstvwxz]|^[bcdfghjklmnprstvwxz]y/, 5],
  ["ei-ie",    /[cs]ei|[^c]ie[nvt]/, 5],
  ["ough-word",/^(thr|thor|b|d|t|r|c)ough/, 4]
];
const GRAPHEME_CAP = 20;

/* --- origin markers: borrowings carry their donor language's rules --- */
const ORIGIN = [
  ["greek-y",     /^(psy|pty|myth|hyp|hydr|dys|syn|sym|cyn|gyn|xyl|pyr|lyr|zyg|thym)/, 7],
  ["greek-cluster", /phth|chth|pter|rrh|sth|phy[sl]|ptyx/,  11],
  ["greek-sch",   /sch/,                                     7],
  ["greek-mn",    /mn/,                                      8],
  ["greek-thm",   /thm/,                                     8],
  ["french-eau",  /eau/,                                     9],
  ["french-oeu",  /oeu|ieu/,                                10],
  ["french-eur",  /eur$|eurs$|euse$/,                        7],
  ["french-ette", /ette$|esque$|oise$|aise$/,                6],
  ["french-oir",  /oir$|oire$|ois$|ois[ye]/,                 6],
  ["french-aux",  /aux$|eaux/,                               8],
  /* -et with a silent t is a French import; -et after a plain consonant
     (market, pocket, budget) is ordinary English and must not score. */
  ["french-et",   /(?:qu|ou|eu|ll|ff|ss|ch|zz|ph)et$|ait$|ais$/, 6],
  ["french-ique", /ique$|iques$/,                            7],
  /* French keeps its final consonant on the page and drops it from the mouth:
     sobriquet, depot, rapport, debut. Nothing in the spoken word tells you a
     letter is coming that you will never hear. */
  ["french-silent-end", /[aeiou](?:ot|ut|ort|urt)$|quet$|chet$/, 7],
  ["french-gn",   /[aeiou]gn[aeiou]/,                        7],
  ["french-ille", /ill[eé]$|euil|ouill/,                     7],
  ["french-ch",   /^ch[aeiou].*(?:et|eur|ic|ef|ute|and)/,    5],
  ["italian",     /cch|ggi|sci[aou]|gli|gni|zz/,             6],
  ["german",      /tz|pf|sch|ei[nsdt]|eu[rgtz]/,             5],
  ["latin-ceed",  /cede$|ceed$|sede$/,                       9],
  ["latin-ature", /ature$|iture$/,                           6],
  ["spanish-ll",  /ll[aeiou]/,                               3],
  ["spanish-rr",  /rr/,                                      4],
  ["gue-gui",     /gue$|gui/,                                6]
];
const ORIGIN_CAP = 24;

/* --- doubling: "how many c's, how many m's" is the single most reliable
       adult misspelling. accommodate, occurrence, embarrass, harass. --- */
const DOUBLABLE = "bcdfglmnprstz";

function doublingPoints(w) {
  const doubles = w.match(/([bcdfglmnprstz])\1/g) || [];
  if (!doubles.length && !/[bcdfglmnprstz]/.test(w)) return { pts: 0, tags: [] };
  const tags = [];
  let pts = 0;
  if (doubles.length) {
    pts += Math.min(12, doubles.length * 5);
    tags.push(doubles.length > 1 ? "double-multi" : "double");
  }
  /* The ambiguity is not the doubling itself — it is a doubled consonant
     sitting beside a SINGLE consonant that could just as easily have been
     doubled. "necessary" is hard because the c is single and the s is not;
     "recommend" because the c is single and the m is not. */
  if (doubles.length) {
    const singles = (w.match(/[aeiou]([bcdfglmnprstz])(?![\1])[aeiou]/g) || []).length;
    if (singles) { pts += Math.min(6, singles * 2); tags.push("double-ambiguous"); }
  }
  return { pts: Math.min(18, pts), tags };
}

/* --- unstressed vowels: the letters you genuinely cannot hear.

   English reduces almost every unstressed vowel to the same schwa, so
   "streptococcus", "appendicitis" and "separate" all contain letters whose
   identity the ear simply does not transmit. This is the single most common
   real-world misspelling mechanism and no suffix table catches it, because
   the ambiguity sits in the MIDDLE of the word.

   Approximated by counting bare single vowels after the first vowel group: a
   digraph (ea, ou, ai) carries its own information and is scored elsewhere,
   while a lone interior a/e/i/o/u is a coin flip. --- */
function schwaVowelPoints(w) {
  const groups = w.match(/[aeiouy]+/g) || [];
  let n = 0;
  for (let i = 1; i < groups.length; i++) if (groups[i].length === 1 && "aeiou".includes(groups[i])) n++;
  return Math.min(12, n * 2.2);
}

/* --- latent doubling: consonants that COULD have been doubled.

   `doublingPoints` only fires once a double is actually present, but half the
   trap is deciding NOT to double — "harass" has one r and two s's, "parallel"
   has two l's then one, and the ear tells you nothing either way. Every
   intervocalic doublable consonant is one of those decisions. --- */
function latentDoublingPoints(w) {
  const m = w.match(/[aeiou][bcdfglmnprstz][aeiou]/g) || [];
  return Math.min(8, m.length * 2);
}

/* --- schwa suffixes: unstressed endings that sound identical and are not --- */
const SCHWA = [
  ["ance-ence", /[ae]nce$|[ae]nces$|[ae]ncy$|[ae]ncies$/, 8],
  ["ant-ent",   /[ae]nt$|[ae]nts$/,                       6],
  ["able-ible", /[ai]ble$|[ai]bly$|[ai]bility$/,          8],
  ["ary-ery",   /[aeo]ry$|[aeo]ries$/,                    6],
  ["ar-er-or",  /[aeio]r$|[aeio]rs$/,                     4],
  ["ous",       /ous$/,                                   3],
  ["ify-efy",   /[ie]fy$|[ie]fied$/,                      7],
  ["ise-ize",   /is[ez]$|yse$|yze$/,                      4],
  ["al-el-le",  /[aeiou]l$|[bcdfgkptz]le$/,               3],
  ["ain-ein",   /[ae]in$|[ae]ins$/,                       5],
  ["age",       /[aeiou]age$/,                            4]
];
const SCHWA_CAP = 16;

/* --- vowel sequences that are not the obvious transcription of the sound --- */
const VOWEL_SEQ = {
  eau: 9, oeu: 10, ieu: 9, uou: 8, aiu: 8, eou: 7, uee: 7, aea: 8, oea: 8, iou: 5,
  ae: 6, oe: 5, uo: 5, iu: 5, ui: 4, ei: 4, eo: 4, ue: 3, ie: 3, oo: 2, ea: 2,
  ai: 2, au: 3, ou: 2, oa: 2, ee: 1, ua: 2, oi: 2, ia: 2, io: 2, eu: 5, ao: 6
};
const VOWEL_CAP = 14;

/* --- consonant clusters English rarely permits --- */
const CLUSTER = [
  ["chth", /chth/,          13],
  ["phth", /phth/,          13],
  ["sthm", /sthm|stm/,      11],
  ["rrh",  /rrh/,           11],
  ["ngth", /ngth|nkth/,      6],
  ["ghth", /ghth/,          10],
  ["mpt",  /mpt|mps/,        5],
  ["ncts", /ncts|rsts|xths/, 7],
  ["scr",  /scr|spl|sphr|thr[oa]ugh/, 3],
  ["qu-x",  /q(?!u)/,       10],
  ["x-med", /[aeiou]x[aeiou]|xh/, 4]
];
const CLUSTER_CAP = 18;

/* --- orthotactics: consonant bigrams normal English words simply do not use.
       This is what makes proper names unpredictable without needing a list of
       every proper name: siobhan (bh), zbigniew (zb), mkhitaryan (kh, mk). --- */
const OK_BIGRAMS = new Set(
  ("bl br by ch ck cl cr ct cq dr dg dl dw fl fr ft gh gl gr gn gm ht kl kn kr ks kt " +
   "ld lf lk ll lm ln lp ls lt lv ly mb mm mn mp ms my nc nd ng nk nn ns nt nv nz " +
   "ph pl pr ps pt py rb rc rd rf rg rk rl rm rn rp rr rs rt rv ry sc sh sk sl sm sn " +
   "sp sq ss st sw sy tch th tl tr ts tt tw ty vy wh wr xt xc xp zz bb cc dd ff gg " +
   "kk pp tt ll rr ss mm nn dj gu qu rh sch shr spl spr str thr chr phr wl ngh cz cs " +
   "ds gs ls ns ps rs ts vs ws zs nch nth lth rth sth wn wt yn yl yr ym ys yt yc yp").split(/\s+/)
);
function rareBigramPoints(w, proper) {
  const cons = /[bcdfghjklmnpqrstvwxyz]/;
  let hits = 0;
  for (let i = 0; i < w.length - 1; i++) {
    const a = w[i], b = w[i + 1];
    if (!cons.test(a) || !cons.test(b)) continue;
    if (a === b) continue;                                  // doubling is scored elsewhere
    const two = a + b;
    if (OK_BIGRAMS.has(two)) continue;
    if (OK_BIGRAMS.has(w.slice(i, i + 3))) continue;        // part of a legal trigraph
    if (i > 0 && OK_BIGRAMS.has(w.slice(i - 1, i + 2))) continue;
    hits++;
  }
  /* In a proper noun an illegal cluster is worth double. In a common word you
     can fall back on "English does not do that, so it must be the other
     spelling"; in a surname there is no other spelling to fall back on. */
  return proper ? Math.min(20, hits * 8) : Math.min(12, hits * 4);
}

/* --- rare letters: q/x/z/j carry spelling risk out of proportion to how
       often you hear them --- */
const RARE_LETTERS = { q: 3, x: 3, z: 3, j: 3, k: 1, w: 1, v: 1 };
const RARE_LETTER_CAP = 8;

/* =====================================================================
   CURATED OVERRIDES

   Two kinds, and they mean opposite things:

     HARDER  the word is nastier than its letters suggest — usually because
             the pronunciation and the spelling have parted company entirely.
             No pattern engine finds `colonel`; you either know it or you die.

     EASIER  the word is long, or Greek, or French, and still trivially
             spelled by anyone who has heard it once. `entertainment` and
             `basketball` must not drift onto a hard shelf just because they
             are long, and `photograph` must stay Grade-5 despite its `ph`.

   Adding to this table is the intended way to fix a miscalibration. Do not
   bend a global weight to fix one word — that silently moves a thousand.
   ===================================================================== */
const OVERRIDES = {
  /* ---- pronunciation has left the building.
     Nothing a regex can see makes `colonel` hard. It is hard because it is
     said "kernel". These are the words the formula structurally cannot reach,
     and they are the reason this table exists at all. ---- */
  colonel: 74, yacht: 66, queue: 66, rhythm: 62, choir: 58, sergeant: 64,
  liaison: 64, fuchsia: 70, mnemonic: 62, phlegm: 64, subpoena: 66, bologna: 64,
  gauge: 54, aisle: 52, corps: 56, debris: 34, buoy: 58, epitome: 58, hyperbole: 58,
  quay: 64, awry: 52, indict: 60, receipt: 46, chassis: 58, faux: 54, coup: 54,
  segue: 62, victuals: 68, sixth: 44, twelfth: 46, isthmus: 62, asthma: 52,
  paradigm: 56, diaphragm: 58, ptarmigan: 66, pterodactyl: 58, khaki: 52,

  /* ---- upper Grade 5: the benchmark's own ceiling ---- */
  croissant: 36, souvenir: 26, bouquet: 28, critique: 28, asteroid: 14,
  thoroughly: 30, february: 34, immediately: 24, persistence: 26,
  interference: 26, achievement: 24, tournament: 24, vocabulary: 22,
  biography: 22, synonym: 22, geography: 22,

  /* ---- famous adult misspellings: the trap is real, the word is not long.
     These are the Grade 6 anchors — the band where a competent adult stops
     and thinks. ---- */
  separate: 40, definitely: 36, occurrence: 42, embarrass: 40, necessary: 36,
  accommodate: 44, recommend: 34, privilege: 40, harass: 42, broccoli: 38,
  vacuum: 44, calendar: 34, cemetery: 40, existence: 34, maintenance: 40,
  conscience: 42, conscious: 40, restaurant: 34, wednesday: 44, weird: 34,
  deceive: 36, believe: 26, achieve: 24, medieval: 38, millennium: 40,
  bureaucracy: 56, questionnaire: 54, acquaintance: 42, perseverance: 42,
  minuscule: 46, supersede: 54, liquefy: 52, consensus: 38, inoculate: 48,
  sacrilegious: 56, playwright: 50, memento: 44, dilemma: 36, ecstasy: 46,
  threshold: 40, withhold: 38, publicly: 42, pastime: 42, desiccate: 56,
  rarefy: 56, tranquility: 46, occasion: 36, committee: 34, exaggerate: 36,
  aggressive: 32, curriculum: 34, occasionally: 34, exhilarate: 48,
  brilliance: 30, compliance: 28, circumference: 32, circumvent: 28,
  ambiguous: 28, beneficial: 28, characteristic: 30, controversy: 28,
  sufficient: 32, substantial: 30, idiosyncrasy: 62,

  /* ---- long, Greek/Latin-looking, and honestly fine. Without these the
     model lets sheer length push a phonetic word up a shelf, which is the
     single mistake this whole engine exists to prevent. ---- */
  photograph: 20, telephone: 18, microscope: 20, television: 18, basketball: 12,
  entertainment: 20, understanding: 16, transportation: 18, environment: 26,
  temperature: 26, information: 16, celebration: 16, imagination: 16,
  conversation: 16, congratulations: 18, refrigerator: 22, thermometer: 22,
  helicopter: 18, alphabet: 14, elephant: 16, dinosaur: 18, telescope: 18,
  photosynthesis: 34, multiplication: 20, championship: 16, relationship: 14,
  disappointment: 30, responsibility: 26, international: 18, organization: 20,
  investigation: 18, concentration: 18, electricity: 24, mathematics: 24,
  independence: 26, presentation: 16, generation: 14, population: 16,
  competition: 18, calculator: 18, community: 18, invisibility: 22,
  understandable: 20, disappearance: 32, unbelievable: 22, watermelon: 12,

  /* ---- Grade 7: this is where good spellers start dying ---- */
  metamorphosis: 46, phenomenon: 44, psychology: 44, philanthropy: 46,
  archaeology: 50, bibliography: 46, hierarchy: 50, entrepreneur: 58,
  connoisseur: 60, lieutenant: 56, surveillance: 50, camouflage: 50,
  magnanimous: 46, omniscient: 52, recalcitrant: 50, loquacious: 52,
  anachronism: 52, juxtaposition: 50, pneumonia: 56, pseudonym: 50,
  paraphernalia: 54, silhouette: 56, rendezvous: 58, conscientious: 56,
  bourgeois: 66, hemorrhage: 62, anesthesia: 50, stethoscope: 44,
  quarantine: 44, hypothesis: 42, apostrophe: 44, plagiarism: 44,

  /* ---- championship material: earned, not accidental ---- */
  prestidigitation: 72, sesquipedalian: 74, triskaidekaphobia: 76,
  tintinnabulation: 70, pulchritudinous: 72, sphygmomanometer: 78,
  otorhinolaryngology: 76, electroencephalogram: 72, anfractuosity: 70,
  autochthonous: 82, cymotrichous: 78, borborygmus: 74, schadenfreude: 68,
  chiaroscuro: 70, appoggiatura: 76, ctenophore: 74, logorrhea: 72,
  tergiversation: 68, meretricious: 66, lachrymose: 66, magniloquent: 64,
  defenestration: 62, acquiescence: 66, supercilious: 62, perspicacious: 64,
  mellifluous: 64, onomatopoeia: 70, phosphorescent: 60, diaphanous: 60,
  labyrinthine: 58, chrysanthemum: 66, fluorescent: 56, miscellaneous: 58,
  idiosyncratic: 62, ephemeral: 52, ubiquitous: 54, capricious: 54,
  soliloquy: 64, synecdoche: 72, denouement: 68, dieffenbachia: 74,
  gastroenterologist: 62, ophthalmologist: 66, anesthesiologist: 60,
  electroencephalography: 74, epistemology: 56, baccalaureate: 66,
  vichyssoise: 76, bouillabaisse: 74, croquembouche: 70, charcuterie: 62,
  worcestershire: 76, smorgasbord: 58, hollandaise: 54, mayonnaise: 50,
  bruschetta: 56, prosciutto: 58, tzatziki: 62, gnocchi: 64, meringue: 60,
  baguette: 46, fettuccine: 56, mozzarella: 46, coelacanth: 62,
  dachshund: 58, chihuahua: 60, wildebeest: 46, archipelago: 44,
  mediterranean: 50, massachusetts: 54, connecticut: 52, philippines: 44,
  kyrgyzstan: 62, azerbaijan: 56, liechtenstein: 60, reykjavik: 62,
  ouagadougou: 66, antananarivo: 56, popocatepetl: 60,

  /* ---- proper nouns whose SOUND lies about their spelling.
     Scored as if the `proper` premium were already inside them, because these
     are set on the bare string and the premium is added on top. Keep them a
     touch lower than the equivalent common word for that reason. ---- */
  siobhan: 52, aloysius: 34, giuseppe: 36, bartholomew: 30, lewandowski: 32,
  zbigniew: 44, ibrahimovic: 30, mkhitaryan: 36, gebrselassie: 38,
  antetokounmpo: 44, wembanyama: 28, djokovic: 30, przybylski: 46,
  wojciechowski: 46, krzyzewski: 52, favre: 44, brzezinski: 48,
  bourgeoisie: 68, sioux: 56, worcester: 62, leicester: 60, edinburgh: 50,
  arkansas: 44, illinois: 44, albuquerque: 54, tucson: 48, yosemite: 40,
  seattle: 30, cincinnati: 42, mississippi: 40, tennessee: 32, pittsburgh: 40,
  eichenwalde: 34, zenyatta: 26, symmetra: 28, brigitte: 32, torbjorn: 40,
  widowmaker: 26, junkenstein: 36, ramattra: 26, lucheng: 30,
  jigglypuff: 30, gyarados: 26, feraligatr: 34, meowscarada: 30,
  chandelure: 34, hydreigon: 34, reuniclus: 32, gothitelle: 32
};

/* Words whose spoken form is unreliable enough that they must never be picked
   however good the spelling would be. Kept here, next to the difficulty model,
   because "can the player hear it correctly" is part of difficulty — an
   unhearable word is not hard, it is broken. The bank test enforces this. */
const UNSPEAKABLE = new Set([
  "npc", "gg", "afk", "dps", "rng", "aoe", "ttk", "kda", "iirc", "fyi",
  "gitgud", "backcompat", "poggers", "wojak", "framedata", "sequencebreak",
  "aah", "ain", "ting", "hange", "ratioed", "customisation", "ageing"
]);

/* =====================================================================
   THE SPANISH CURVE

   Spanish orthography is very nearly phonetic, so the English model scores
   the entire Spanish pack near zero and every shelf collapses into shelf 1.
   Running the English rules over Spanish would also be wrong in principle:
   `ph` and silent `k` simply do not occur, while the things that DO trip a
   Spanish speller — b/v, c/s/z, j/g, ll/y, silent h — are invisible to the
   English tables.

   So Spanish gets its own curve, built from the ambiguities that actually
   exist in the language: pairs of letters that sound identical and must be
   chosen between, plus the morphological length that long Spanish words
   accumulate. The result is a comparable PLAYER CHALLENGE ramp rather than a
   translated English one.

   Accents are scored (knowing where the tilde goes is real knowledge) but are
   never REQUIRED: server.js folds diacritics on both sides of the comparison,
   so `medico` matches `médico` while the game still displays and speaks the
   correct Spanish form.
   ===================================================================== */
const SPANISH_TRAPS = [
  ["es-silent-h", /h/,              8],   // h is always silent: hola, ahora, almohada
  ["es-ll",       /ll/,             7],   // ll and y are the same sound for most speakers
  ["es-rr",       /rr/,             9],   // single vs double r changes the word (pero/perro)
  ["es-gue",      /gu[ei]/,         9],   // silent u — and güe needs a diaeresis
  ["es-que",      /qu[ei]/,         6],
  ["es-b-v",      /v/,              5],   // b and v are one sound; only spelling separates them
  ["es-c-z",      /z|c[ei]/,        5],   // seseo: c, s and z collapse
  ["es-j-g",      /j|g[ei]/,        5],   // j and soft g are one sound
  ["es-y",        /y[aeiou]/,       4],
  ["es-cc",       /cc|nn|mm/,       7],   // acción, innato — rare doubles that must be heard
  ["es-x",        /x/,              6],   // examen /ks/, México /x/
  ["es-nasal",    /mb|mp|nv/,       3],
  ["es-tilde",    /ñ/,              5],
  ["es-diph",     /[iu][aeo]|[aeo][iu]/, 2]
];
const SPANISH_TRAP_CAP = 30;

/* Returns RAW points on the same basis as the English families, so the shared
   curve at the bottom of `explain` can be applied to both. Spanish and English
   words have to come out on one scale or the shelves stop meaning the same
   thing across categories, which is the whole point of the global standard. */
function spanishRaw(word, folded) {
  let pts = 0; const tags = [];
  for (const [tag, re, weight] of SPANISH_TRAPS) if (re.test(folded)) { pts += weight; tags.push(tag); }
  pts = Math.min(SPANISH_TRAP_CAP, pts);
  const accented = /[áéíóúüñ]/.test(String(word).toLowerCase().normalize("NFC"));
  if (accented) { pts += 6; tags.push("es-accent"); }
  /* Length carries more weight here than in English precisely BECAUSE the
     orthography is regular: with fewer trap letters to fear, a fifteen-letter
     morphological pile-up is what actually separates the shelves. */
  const lengthPts = Math.min(20, Math.max(0, folded.length - 5) * 1.8);
  const syllPts = Math.min(11, Math.max(0, syllables(folded) - 2) * 2.3);
  return {
    raw: pts + lengthPts + syllPts,
    parts: { spanish: pts, length: Math.round(lengthPts * 10) / 10, syllables: Math.round(syllPts * 10) / 10 },
    tags
  };
}

/* =====================================================================
   SCORING
   ===================================================================== */

function fold(word) {
  return String(word == null ? "" : word)
    .trim().toLowerCase()
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z]/g, "");
}

function familyPoints(w, table, cap) {
  let pts = 0; const tags = [];
  for (const [tag, re, weight] of table) if (re.test(w)) { pts += weight; tags.push(tag); }
  return { pts: Math.min(cap, pts), tags };
}

function vowelPoints(w) {
  let pts = 0; const tags = [];
  // longest sequences first so "eau" is not counted as "ea" + "au"
  const seqs = Object.keys(VOWEL_SEQ).sort((a, b) => b.length - a.length);
  let rest = w;
  for (const s of seqs) {
    while (rest.includes(s)) {
      pts += VOWEL_SEQ[s]; tags.push("vowel-" + s);
      rest = rest.replace(s, " ".repeat(s.length));
    }
  }
  return { pts: Math.min(VOWEL_CAP, pts), tags: tags.slice(0, 4) };
}

function rareLetterPoints(w) {
  let pts = 0;
  const seen = new Set();
  for (const ch of w) if (RARE_LETTERS[ch] && !seen.has(ch)) { pts += RARE_LETTERS[ch]; seen.add(ch); }
  return Math.min(RARE_LETTER_CAP, pts);
}

/* Vowel-group count: a serviceable syllable proxy without a pronouncing
   dictionary. Weighted lightly — more syllables means more places to go wrong,
   but a five-syllable phonetic word is still a five-syllable phonetic word. */
function syllables(w) {
  const groups = w.replace(/e$/, "").match(/[aeiouy]+/g);
  return Math.max(1, groups ? groups.length : 1);
}

/* THE CURVE — shared by every language pack, which is what keeps one shelf
   number meaning one thing across all sixteen categories.

   Raw points are roughly linear in "number of traps", but difficulty is not:
   the second trap in a word is worth far more than the tenth, because one
   trap can be guessed around and four compound into a word you simply cannot
   reconstruct. Left linear, the model put `obstreperous` and `shibboleth` in
   the same band as `contamination`.

   Below the floor nothing is rescaled — a word with no traps is easy and no
   amount of curve should pretend otherwise. Above it, points are expanded
   with a concave power so the mid range spreads out to match the scale the
   curated overrides are written on. The two MUST agree: a word the formula
   scored and a word a human scored have to mean the same thing when the shelf
   is chosen. test/word-difficulty.test.js asserts they do. */
const CURVE_FLOOR = 12, CURVE_EXP = 0.8, CURVE_GAIN = 3.1;
function curve(raw) {
  const s = raw <= CURVE_FLOOR ? raw : CURVE_FLOOR + Math.pow(raw - CURVE_FLOOR, CURVE_EXP) * CURVE_GAIN;
  return Math.max(0, Math.min(SCORE_MAX, Math.round(s)));
}

const _cache = new Map();

/**
 * The full breakdown. `scoreWord` is the thin wrapper most callers want.
 * @param {string} word
 * @param {{proper?: boolean}} [opts] `proper: true` adds the unpredictability
 *        premium that proper nouns carry — no spelling rule constrains a
 *        surname, so the same letters are strictly harder to reconstruct.
 */
function explain(word, opts = {}) {
  const w = fold(word);
  if (!w) return { word: "", score: 0, parts: {}, traps: [], overridden: false };

  if (opts.lang === "es") {
    const es = spanishRaw(word, w);
    return { word: w, score: curve(es.raw), parts: es.parts, traps: es.tags, overridden: false };
  }

  const key = Object.prototype.hasOwnProperty.call(OVERRIDES, w) ? w : null;
  const silent = familyPoints(w, SILENT, SILENT_CAP);
  const graph = familyPoints(w, GRAPHEME, GRAPHEME_CAP);
  const origin = familyPoints(w, ORIGIN, ORIGIN_CAP);
  const dbl = doublingPoints(w);
  const schwa = familyPoints(w, SCHWA, SCHWA_CAP);
  const vowels = vowelPoints(w);
  const clusters = familyPoints(w, CLUSTER, CLUSTER_CAP);
  const rareBi = rareBigramPoints(w, !!opts.proper);
  const rareLet = rareLetterPoints(w);
  /* Length and syllable count are real — a fourteen-letter word has more
     places to go wrong than a six-letter one — but they are deliberately the
     smallest terms in the model and both are capped. Together they top out
     around 23 points, which is not enough to reach even shelf 3 on their own.
     A long phonetic word stays easy; that is the whole point. */
  const lengthPts = Math.min(18, Math.max(0, w.length - 6) * 1.5);
  const syll = syllables(w);
  const syllPts = Math.min(12, Math.max(0, syll - 3) * 2.6);

  /* THE PROPER-NOUN PREMIUM.

     Common words are constrained. If you have never seen "recalcitrant"
     written down you can still reason: Latin prefix, -ant suffix, one l.
     A surname gives you nothing — Lewandowski could be Levandovski,
     Antetokounmpo could be Antetokoumpo, and no rule in the language rules
     either out. Every syllable is an independent coin flip, so the premium
     scales with syllable count rather than being a flat constant.

     Applied by the caller (the themed packs pass proper: true) because the
     same letters are a common noun in one category and a name in another. */
  const properPts = opts.proper
    ? 8 + Math.min(12, Math.max(0, syll - 2) * 3) + Math.min(8, Math.max(0, w.length - 6) * 0.8)
    : 0;

  const parts = {
    silent: silent.pts, grapheme: graph.pts, origin: origin.pts, doubling: dbl.pts,
    schwa: schwa.pts, vowels: vowels.pts, clusters: clusters.pts,
    unstressed: Math.round(schwaVowelPoints(w) * 10) / 10,
    latentDouble: latentDoublingPoints(w),
    rareBigrams: rareBi, rareLetters: rareLet,
    length: Math.round(lengthPts * 10) / 10, syllables: Math.round(syllPts * 10) / 10,
    proper: properPts
  };

  /* Size is capped as a GROUP before the curve, not just per term. Length and
     syllable count are correlated, so two separately-capped terms still added
     up to 30 points of pure bigness — which the concave curve then expanded
     into a Hard shelf. A word with no traps at all could buy its way up the
     ladder by being long, which is the exact failure this engine exists to
     prevent. Capped here, size alone can never leave shelf 1. */
  const SIZE_CAP = 16;
  const sizeRaw = Math.min(SIZE_CAP, parts.length + parts.syllables);
  let raw = sizeRaw + parts.proper;
  for (const [k, v] of Object.entries(parts)) if (k !== "length" && k !== "syllables" && k !== "proper") raw += v;
  let score = curve(raw);

  if (key) {
    // An override IS the score for the base word. The proper-noun premium still
    // applies on top, since the same string is harder when it names a person.
    score = Math.max(0, Math.min(SCORE_MAX, Math.round(OVERRIDES[key] + properPts)));
  }

  return {
    word: w, score, parts, overridden: !!key,
    traps: [...silent.tags, ...graph.tags, ...origin.tags, ...dbl.tags,
            ...schwa.tags, ...vowels.tags, ...clusters.tags,
            ...(rareBi ? ["rare-bigram"] : []), ...(rareLet ? ["rare-letter"] : [])]
  };
}

function scoreWord(word, opts = {}) {
  const proper = !!(opts && opts.proper);
  const lang = (opts && opts.lang) || "en";
  const ck = lang + (proper ? ":p:" : ":c:") + word;
  if (_cache.has(ck)) return _cache.get(ck);
  const s = explain(word, { proper, lang }).score;
  if (_cache.size < 60000) _cache.set(ck, s);
  return s;
}

function trapsOf(word, opts = {}) { return explain(word, opts).traps; }

/** How many independent trap families a word triggers. Boss selection wants
    words that are hard in several ways at once, not one way five times. */
function trapDensity(word, opts = {}) {
  const p = explain(word, opts).parts;
  return ["silent", "grapheme", "origin", "doubling", "schwa", "vowels", "clusters", "rareBigrams", "unstressed"]
    .filter(k => p[k] > 0).length;
}

/** The shelf a word belongs on, from its score alone. */
function shelfFor(word, opts = {}) {
  const s = typeof word === "number" ? word : scoreWord(word, opts);
  let shelf = 1;
  for (let i = 0; i < SHELF_BOUNDS.length; i++) if (s >= SHELF_BOUNDS[i]) shelf = i + 2;
  return shelf;
}

/** Approximate spelling-bee grade level, for tests and tooling. */
function gradeFor(word, opts = {}) {
  const s = typeof word === "number" ? word : scoreWord(word, opts);
  if (s < GRADE_BOUNDS[0]) return 4;
  if (s < GRADE_BOUNDS[1]) return 5;
  if (s < GRADE_BOUNDS[2]) return 6;
  if (s < GRADE_BOUNDS[3]) return 7;
  return 8;
}

function isUnspeakable(word) { return UNSPEAKABLE.has(fold(word)); }

/** Hardest-first. Ties break alphabetically so the order is deterministic. */
function rankByDifficulty(words, opts = {}) {
  return words.slice().sort((a, b) => scoreWord(b, opts) - scoreWord(a, opts) || (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * The upper `frac` of a pool by spelling difficulty — the mechanism behind
 * "oh, you're good? spell THIS". Always returns at least `min` candidates so a
 * small themed shelf cannot collapse to a single word the streak keeps hitting.
 */
function hardestSlice(words, frac, { min = 6, proper = false, lang = "en" } = {}) {
  if (!words || words.length <= min) return words ? words.slice() : [];
  const ranked = rankByDifficulty(words, { proper, lang });
  const n = Math.max(min, Math.ceil(ranked.length * Math.max(0, Math.min(1, frac))));
  return ranked.slice(0, Math.min(ranked.length, n));
}

function poolStats(words, opts = {}) {
  if (!words || !words.length) return { n: 0, mean: 0, median: 0, min: 0, max: 0 };
  const s = words.map(w => scoreWord(w, opts)).sort((a, b) => a - b);
  const sum = s.reduce((a, b) => a + b, 0);
  return {
    n: s.length,
    mean: Math.round((sum / s.length) * 10) / 10,
    median: s[Math.floor(s.length / 2)],
    min: s[0], max: s[s.length - 1]
  };
}

module.exports = {
  SCORE_MAX, SHELF_BOUNDS, GRADE_BOUNDS, OVERRIDES, UNSPEAKABLE,
  fold, explain, scoreWord, trapsOf, trapDensity, shelfFor, gradeFor,
  isUnspeakable, rankByDifficulty, hardestSlice, poolStats, syllables
};
