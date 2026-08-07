"use strict";
/* ============================================================================
   SPELLBOMB WORD BANK

   PUBLIC SHAPE (unchanged, and depended on by server.js and the tests):
       WORDS[category][obscurityShelf 1-5] = [words...]

   WHAT CHANGED, AND WHY IT MATTERS
   Shelves used to be hand-assigned per word, and for the general-English pack
   they were assigned by FREQUENCY — shelf 1 = the words people say most,
   shelf 4 = the words people say least. That ranks obscurity, and obscurity is
   not spelling. It produced a bank where `davy`, `mako`, `sienna` and `judo`
   were "hardest shelf" words (rare, but you spell them exactly as they sound)
   while `rhythm`, `colonel` and `queue` landed wherever their subtitle
   frequency happened to fall.

   Shelves are now DERIVED, not stored. Each category is one flat curated list;
   lib/word-difficulty.js scores every word on how far its spelling sits from
   its pronunciation, and the shelf falls out of the score. Three things follow
   for free, and all three used to be manual chores that silently rotted:

     · a word has exactly ONE canonical placement per category — putting the
       same word on two shelves is now structurally impossible
     · re-tuning the difficulty model re-shelves the entire bank at once, so
       the shelves cannot drift away from what the model says they mean
     · a category cannot accidentally be graded on a different curve than its
       neighbours; switching from `normal` to `pokemon` changes the subject
       matter, never the spelling standard

   THE GLOBAL STANDARD (identical in every category — the theme changes, the
   challenge does not):
       Shelf 1  Easy core ............. lower/middle Grade 5
       Shelf 2  Easy ceiling / Normal core .. upper Grade 5 → Grade 6
       Shelf 3  Normal ceiling / Hard core .. upper Grade 6 → Grade 7
       Shelf 4  Hard ceiling / Evil core .... upper Grade 7 → Grade 8
       Shelf 5  Evil apex ............. championship / finals material

   Shelf 5 is no longer a locked joke drawer. It holds real, legitimate,
   horrifying spelling words, and the endgame reaches it on purpose.

   AUTHORING RULES
     · lowercase, letters only (accents allowed — the grader folds them)
     · every word must survive being SPOKEN by browser TTS. If speech
       synthesis mangles it, or two entries become indistinguishable aloud,
       it does not belong here however good the spelling would be
     · American English is the house standard. A word with a common British
       variant either uses the American form or is listed in ANSWER_ALIASES
       so both are accepted — never a coin flip on a prompt that sounds
       identical either way
     · prefer words that are hard to RECONSTRUCT, not words that are long or
       obscure. `queue` earns its place; `quotidian` does not

   The general-English block of `normal` is distilled from the previous bank by
   scripts/rebuild-word-bank.js (re-runnable, documented there). Everything
   else in this file is hand-curated, because no frequency list knows that
   `colonel` is harder than `chrononaut`.
   ============================================================================ */

const DIFF = require("./lib/word-difficulty.js");

/* PROPER NOUNS.

   A name carries no spelling rules. There is no prefix to recognize, no
   suffix to reason from, no morphology at all — `Lewandowski` could be
   `Levandovski` and nothing in the language rules it out. The difficulty
   engine charges a premium for that (see `proper` in lib/word-difficulty.js),
   and the premium scales with syllable count, because every syllable of a
   name is an independent coin flip.

   The premium is per WORD, not per pack. Several themed packs are MIXED:
   `overwatch` holds both `zenyatta` and `invulnerability`, `anime` holds both
   `orochimaru` and `supernatural`, `geography` holds both `ouagadougou` and
   `peninsula`. Charging the whole category sent ordinary English words like
   `crystallization` to a score of 97 — Evil-apex placement for a word any
   competent speller gets right.

   So mixed packs declare their two halves separately, below. It is a few more
   lines of data and it is unambiguous, which a dictionary-lookup heuristic
   was not: WordNet has `psychology` but not `psychologically`, so every
   derived form looked like a proper noun to it. */
const PROPER_PACKS = new Set(["names", "athletes", "pokemon"]);

/* Packs scored on a non-English curve. */
const PACK_LANG = { spanish: "es" };

/* ============================================================================
   ACCEPTED-ANSWER ALIASES

   Some words have two spellings that are both simply correct, and the spoken
   prompt cannot possibly tell you which one this game wants. Requiring a coin
   flip is the least fair thing a spelling game can do, so both are accepted:
   the bank ships the American form (which is what gets displayed and spoken),
   and the alias table accepts the other.

   Keyed by the CANONICAL word; values are the extra spellings graded correct.
   server.js consults this in the one place answers are compared.
   ============================================================================ */
const ANSWER_ALIASES = {
  anesthesia: ["anaesthesia"],
  anesthetic: ["anaesthetic"],
  anesthesiologist: ["anaesthesiologist"],
  hemoglobin: ["haemoglobin"],
  hemorrhage: ["haemorrhage"],
  hemophilia: ["haemophilia"],
  leukemia: ["leukaemia"],
  diarrhea: ["diarrhoea"],
  esophagus: ["oesophagus"],
  edema: ["oedema"],
  pediatrician: ["paediatrician"],
  orthopedic: ["orthopaedic"],
  maneuver: ["manoeuvre"],
  fetus: ["foetus"],
  gray: ["grey"],
  jewelry: ["jewellery"],
  theater: ["theatre"],
  center: ["centre"],
  liter: ["litre"],
  meter: ["metre"],
  fiber: ["fibre"],
  color: ["colour"],
  favorite: ["favourite"],
  neighbor: ["neighbour"],
  behavior: ["behaviour"],
  defense: ["defence"],
  license: ["licence"],
  practice: ["practise"],
  traveled: ["travelled"],
  canceled: ["cancelled"],
  catalog: ["catalogue"],
  dialogue: ["dialog"],
  archaeology: ["archeology"],
  medieval: ["mediaeval"],
  encyclopedia: ["encyclopaedia"],
  omelet: ["omelette"],
  yogurt: ["yoghurt"],
  donut: ["doughnut"],
  aluminum: ["aluminium"],
  sulfur: ["sulphur"],
  mustache: ["moustache"],
  plow: ["plough"],
  skeptic: ["sceptic"],
  whiskey: ["whisky"],
  tranquility: ["tranquillity"],
  judgment: ["judgement"],
  acknowledgment: ["acknowledgement"],
  amoeba: ["ameba"],
  smolder: ["smoulder"],
  mold: ["mould"],
  pajamas: ["pyjamas"],
  tire: ["tyre"],
  curb: ["kerb"],
  draft: ["draught"],
  cozy: ["cosy"],
  program: ["programme"],
  spelled: ["spelt"],
  learned: ["learnt"]
};

/* Deliberately NOT aliased, and listed here so nobody helpfully "fixes" it
   later: `miniscule` for minuscule and `guage` for gauge are not regional
   variants, they are the misspellings these words are famous for. Accepting
   them would delete the only reason those words are in the bank. */

/* ============================================================================
   NORMAL — the definitive general-English pool.

   Two blocks. GENERAL is the distilled everyday vocabulary that survived the
   Grade-5 spelling floor (scripts/rebuild-word-bank.js); it fills the Easy and
   lower-Normal shelves with words that are already worth spelling. TRICKY is
   hand-authored and carries shelves 3 through 5 — the frequency data simply
   had no idea which words those were.
   ============================================================================ */
const NORMAL_GENERAL = [
"abandoned", "abandonment", "abdomen", "abdominal", "abomination", "abortion",
  "abracadabra", "abscess", "absence", "absent", "absolution", "absorbing",
  "abstinence", "abundance", "abundant", "academic", "accelerate", "accelerated",
  "acceleration", "accelerator", "access", "accessible", "accessory", "accident",
  "accidentally", "accommodation", "accomplished", "accomplishment", "accordance", "according",
  "accountability", "accountant", "accumulated", "accurately", "accursed", "accusation",
  "accused", "achieve", "acquainted", "acquittal", "activate", "activated",
  "activating", "activation", "adamant", "addictive", "address", "addressed",
  "adhesive", "adieu", "adjourn", "adjustment", "adjutant", "administrative",
  "administrator", "admiral", "admiralty", "admiration", "admired", "admissible",
  "admittedly", "adolescence", "adolescent", "adoptive", "adorable", "advance",
  "advancement", "adventure", "adventurer", "adversary", "advertise", "advertisement",
  "advice", "advocate", "aerial", "aerobics", "affairs", "affected",
  "affinity", "affirmative", "afflicted", "affliction", "affordable", "afghan",
  "aficionado", "afterlife", "aggravated", "aggression", "aggressively", "agility",
  "agitated", "agitation", "agonizing", "agriculture", "ailment", "aimlessly",
  "airspace", "airtight", "alcohol", "alcoholic", "alight", "aligned",
  "alignment", "alimony", "alleged", "allegedly", "allergic", "alleviate",
  "alleyway", "alliance", "allure", "almighty", "alongside", "already",
  "alright", "altercation", "alternate", "alternating", "altogether", "aluminum",
  "amateur", "ambassador", "ambience", "ambient", "ambition", "ambitious",
  "amendment", "amethyst", "ammonia", "ammunition", "amnesia", "amnesty",
  "amputate", "amputation", "amusement", "anachronism", "analogy", "anarchist",
  "anarchy", "ancestor", "anchor", "ancient", "anesthetic", "anguish",
  "animosity", "annihilate", "annihilated", "anniversary", "announce", "announcer",
  "annulment", "anonymity", "anonymously", "another", "answering", "anthropologist",
  "anthropology", "anticipated", "anticipation", "antidote", "antique", "antiquity",
  "anxious", "apartment", "aphrodisiac", "apiece", "apocalypse", "apocryphal",
  "apostle", "appalled", "appalling", "apparatus", "apparition", "appearance",
  "appearing", "applause", "applejack", "appliance", "appointed", "appraisal",
  "appreciate", "apprehend", "apprehensive", "apprentice", "approaching", "approve",
  "approved", "approximate", "aptitude", "aquarium", "archaeology", "archangel",
  "archbishop", "archer", "archery", "architect", "architecture", "archive",
  "archives", "argentine", "arguably", "argue", "aristocracy", "aristocrat",
  "arithmetic", "armchair", "armistice", "arraignment", "arrangement", "arranging",
  "arrival", "arrogance", "articulate", "artificially", "artillery", "ascending",
  "ascent", "assailant", "assassination", "assembling", "assessment", "asset",
  "assign", "assigned", "assisted", "assured", "astrologer", "astrology",
  "astronomer", "astronomical", "astronomy", "athlete", "athletic", "athletics",
  "atmosphere", "atmospheric", "atonement", "atrocity", "attachment", "attacker",
  "attacking", "attain", "attained", "attempted", "attendant", "attended",
  "attraction", "auctioneer", "audacity", "audition", "auditorium", "auspicious",
  "authenticity", "authorised", "authorization", "authorized", "autistic", "autobiography",
  "autograph", "autographed", "automated", "automatic", "automatically", "autonomy",
  "auxiliary", "avenger", "aviation", "awakened", "awakening", "awfully",
  "awkward", "awkwardly", "babysitter", "babysitting", "bachelor", "bachelorette",
  "backdoor", "backfire", "backstage", "bacterial", "baggage", "bagging",
  "balance", "balcony", "ballast", "ballerina", "ballet", "ballistics",
  "balloon", "ballroom", "bangalore", "banquet", "baptized", "barbeque",
  "barefoot", "bargaining", "baroness", "barrel", "barring", "barrow",
  "bartender", "basque", "battalion", "battered", "battering", "battleship",
  "bazooka", "bearable", "beautifully", "beauty", "bedtime", "beforehand",
  "beginner", "behavior", "behavioral", "believable", "believer", "believing",
  "belittle", "bellowing", "benefactor", "beneficiary", "benevolent", "benign",
  "besieged", "bestseller", "beverage", "bewitched", "bible", "bickering",
  "bicycle", "bigger", "billboard", "billiard", "billing", "billings",
  "billionaire", "binoculars", "biography", "biological", "biologically", "biologist",
  "bipolar", "birthmark", "birthplace", "bisexual", "bitterness", "blackbird",
  "blackboard", "blackened", "blackmail", "blackout", "bladder", "blasphemy",
  "blindfolded", "blindness", "blissful", "blitz", "blizzard", "blockage",
  "blockbuster", "blockhead", "bloodline", "bloodstream", "blossoming", "blowout",
  "bluebell", "blueberry", "boardwalk", "boathouse", "bodyguard", "bombshell",
  "bonfire", "booger", "bookkeeper", "bookstore", "boomerang", "borderline",
  "borough", "borrow", "botanical", "bottomless", "boudoir", "boulevard",
  "bouncer", "boundary", "bouquet", "bourgeois", "bourgeoisie", "boutique",
  "boxer", "brainless", "brainwashing", "breakers", "breakfast", "breakout",
  "breakthrough", "bribery", "bridegroom", "bridesmaid", "briefcase", "brigadier",
  "brighten", "brightly", "brightness", "brilliant", "brittle", "broadcast",
  "broadcasting", "brotherhood", "brunette", "brutality", "brutally", "buffet",
  "buggy", "builder", "bulldozer", "bullet", "bulletproof", "bullock",
  "bureaucracy", "bureaucrat", "burgess", "burrow", "businessman", "businessmen",
  "businesswoman", "bustle", "buttercup", "buzzer", "buzzing", "bystander",
  "cacophony", "cadence", "caesar", "calamari", "calculate", "calculating",
  "calculation", "calendar", "caller", "calling", "callous", "camaraderie",
  "cameraman", "campaigning", "campfire", "campsite", "cancellation", "candidacy",
  "candidate", "candlelight", "candlestick", "canister", "cannibal", "cannonball",
  "canvassing", "capitalism", "capitalist", "capricious", "captivated", "carburetor",
  "carefully", "carelessness", "caressing", "caretaker", "carousel", "carpenter",
  "carriage", "cartwright", "cashmere", "cassette", "casually", "catchphrase",
  "catchy", "caterer", "cathedral", "caution", "cautious", "cavalier",
  "ceiling", "celebration", "celebratory", "celebrity", "celery", "celestial",
  "celibacy", "celibate", "cello", "cellular", "cemetery", "censorship",
  "centered", "centurion", "ceremonial", "ceremony", "certificate", "cervical",
  "cesspool", "chalice", "championship", "chancellor", "chandelier", "chaos",
  "chaotic", "chaperone", "chariot", "charitable", "chateau", "chatter",
  "chattering", "chauffeur", "cheapskate", "cheater", "checkbook", "checkmate",
  "cheddar", "cheerleader", "cheeseburger", "cheesecake", "chemical", "chemically",
  "chemist", "chemotherapy", "chevalier", "chiaroscuro", "chicanery", "chilling",
  "chimpanzee", "chiropractor", "chitchat", "chloride", "chocolate", "choice",
  "cholera", "choreographer", "choreography", "christening", "christie", "chrysalis",
  "cigarette", "cinematic", "cinematography", "cipher", "circuitry", "circulating",
  "circulation", "circumstance", "circumstantial", "citadel", "citation", "citizen",
  "citizenship", "civilian", "clairvoyant", "clarence", "clarify", "classification",
  "classmate", "claustrophobic", "cleaner", "cleaners", "cleanliness", "clearance",
  "clemency", "clement", "clementine", "clergyman", "clerical", "client",
  "clientele", "clinically", "clubhouse", "clutter", "coachman", "coalition",
  "coastline", "cobbler", "coincide", "coincidence", "coincidental", "coincidentally",
  "collaboration", "collaborator", "collar", "collarbone", "collateral", "colleague",
  "collecting", "collection", "collective", "collector", "college", "collide",
  "collier", "collins", "colonial", "colorado", "colorful", "column",
  "columnist", "comatose", "combustion", "comfortably", "comforting", "commandant",
  "commander", "commandment", "commando", "commendation", "commentator", "commercial",
  "commissary", "commissioner", "commitment", "commodity", "commoner", "commonly",
  "commonplace", "commune", "communicator", "communism", "communist", "comparable",
  "compartment", "compassion", "compassionate", "compelling", "compensate", "compensated",
  "competence", "competent", "complaining", "complement", "completing", "completion",
  "complexion", "complicate", "complication", "complicity", "compliment", "complimentary",
  "composer", "compressed", "compromise", "compulsive", "concealing", "concede",
  "conceivable", "concentrate", "concentration", "conception", "concubine", "concussion",
  "condemning", "condescending", "conditioned", "conditioner", "conductor", "confederacy",
  "confederate", "confess", "confession", "confessional", "confessor", "confide",
  "confined", "confines", "confirmed", "confrontation", "confusion", "congratulation",
  "congregation", "congressional", "congressman", "congresswoman", "conniving", "connoisseur",
  "conquering", "conqueror", "conquest", "conscious", "consciously", "consecutive",
  "consensual", "conservation", "conservative", "conservatory", "consideration", "considered",
  "consignment", "consistently", "consortium", "conspiracy", "constable", "constabulary",
  "constipated", "constituency", "constitution", "constitutional", "consulate", "consumer",
  "consummate", "consumption", "contagion", "contaminate", "contaminated", "contamination",
  "contemplate", "contemporary", "contention", "contestant", "continental", "contingency",
  "continually", "continuation", "continuity", "continuously", "contraband", "contractor",
  "contradict", "contradiction", "contraption", "controlling", "convenience", "convenient",
  "convention", "conversation", "convertible", "conviction", "convincing", "cookbook",
  "coordinate", "coordinated", "coordination", "coordinator", "corkscrew", "coronary",
  "coronation", "coroner", "corporal", "corporate", "corporation", "corral",
  "correct", "corrected", "correction", "correctional", "correlation", "correspondence",
  "correspondent", "corresponding", "corridor", "corrupting", "corvette", "cosmopolitan",
  "cottage", "council", "councillor", "councilman", "counseling", "counselor",
  "countenance", "counterfeit", "counterpart", "countess", "countryside", "courage",
  "courier", "courteous", "courtesan", "courthouse", "covenant", "coverage",
  "cowardice", "craftsmanship", "cranberry", "crapper", "craziness", "creation",
  "creative", "creativity", "creator", "creature", "credentials", "credibility",
  "credible", "cremation", "crematorium", "crescendo", "crescent", "criminal",
  "criminally", "crippling", "critically", "critique", "critter", "crossbow",
  "crossroads", "crowbar", "crucifix", "crucify", "cruise", "crusader",
  "crybaby", "cuisine", "culinary", "cultivate", "curator", "curiosity",
  "currency", "current", "customary", "customer", "cutthroat", "cyanide",
  "cycling", "cyclist", "cylinder", "cylindrical", "cynic", "cynicism",
  "dagger", "damnation", "damning", "dance", "dangerously", "daredevil",
  "daughter", "davenport", "daydreaming", "dazzle", "debauchery", "debriefing",
  "debris", "decadent", "decapitated", "deceased", "deceit", "deceive",
  "decency", "deception", "decipher", "declaration", "decomposition", "decorated",
  "decoration", "decorator", "dedication", "defective", "defenceless", "defender",
  "defenestration", "defenseless", "defensive", "defiance", "definition", "definitive",
  "degenerate", "degradation", "delegate", "delegation", "delicately", "delicious",
  "delight", "delighted", "delinquent", "delirious", "delirium", "delusional",
  "demeaning", "demeanor", "demolished", "demolition", "demonstrated", "denounce",
  "deodorant", "departure", "dependable", "dependent", "deployment", "deposition",
  "depressed", "deprivation", "deranged", "derrick", "descendant", "descending",
  "descent", "describe", "described", "description", "designer", "desperate",
  "destitute", "detachment", "detailing", "detective", "detergent", "determined",
  "detonate", "detonation", "devastation", "devotion", "diagnostic", "dialogue",
  "dictation", "dictator", "dieter", "differentiate", "digestive", "digger",
  "digging", "digital", "dimensional", "diminished", "dinnertime", "dinosaur",
  "dioxide", "diplomacy", "diplomatic", "director", "directory", "disable",
  "disadvantage", "disagreeable", "disagreement", "disappear", "disappearance", "disappearing",
  "disappointing", "disapprove", "disbelief", "discharge", "discharged", "disciple",
  "disciplinary", "disciplined", "disclosure", "discombobulate", "discomfort", "discontent",
  "discourage", "discovery", "discretion", "discriminate", "discrimination", "disgraced",
  "disgruntled", "dishonesty", "dishonor", "dishwasher", "disillusioned", "dislocated",
  "dismantle", "dismissal", "dismissed", "disobedience", "disorderly", "dispatcher",
  "dispensary", "dispenser", "displacement", "displeased", "disposable", "disposal",
  "disposition", "disqualified", "disregard", "disrespect", "disrupted", "dissatisfied",
  "dissection", "dissolved", "dissolving", "distance", "distasteful", "distinguish",
  "distortion", "distraction", "distraught", "distributed", "distributor", "dizziness",
  "dizzy", "doable", "doctorate", "document", "documentary", "documentation",
  "dodger", "doggy", "doghouse", "dollar", "dollhouse", "domesticated",
  "dominance", "dominant", "dominated", "dominique", "dominoes", "donation",
  "doorbell", "doppelganger", "dormitory", "doubting", "dough", "doughnut",
  "dowager", "downfall", "downhill", "downright", "downstairs", "drainage",
  "dramatically", "drastically", "dreadfully", "dreamer", "dresser", "drilled",
  "drilling", "drizzle", "dropout", "droppings", "drummer", "drunkenness",
  "dulcinea", "dumpster", "duplicate", "duration", "dutchman", "dynamic",
  "dynamics", "dynamite", "dynasty", "dysentery", "dysfunctional", "eccentric",
  "economically", "economist", "edible", "editorial", "educate", "educated",
  "educational", "efficiency", "efficiently", "egyptian", "eighteen", "eighth",
  "eighty", "electoral", "electrician", "electricity", "elemental", "elephant",
  "elsewhere", "embarrass", "embarrassment", "embracing", "emerging", "eminence",
  "emissary", "emotional", "emotionally", "emperor", "emptiness", "enchantment",
  "enclosure", "encounter", "encouraged", "encouragement", "encouraging", "endanger",
  "endangered", "endlessly", "endurance", "enforce", "enforced", "enforcement",
  "enforcer", "engineer", "engineering", "enhance", "enjoyment", "enlarge",
  "enlighten", "enlightenment", "enormously", "entertain", "entertained", "entertainer",
  "entertaining", "entertainment", "enthusiasm", "enthusiast", "entourage", "entrepreneur",
  "envelope", "environmental", "ephemeral", "epileptic", "epiphany", "episode",
  "equality", "equation", "equipment", "eradicate", "erection", "eruption",
  "escalate", "espionage", "esquire", "estimation", "estranged", "etcetera",
  "eternity", "etiquette", "eulogy", "euphoria", "evacuation", "evaluation",
  "eventually", "everglades", "evolutionary", "exaggerated", "exaggeration", "examination",
  "examiner", "excavation", "excel", "excellence", "except", "exceptionally",
  "excess", "exchange", "exchanged", "excite", "excitedly", "exciting",
  "excrement", "excruciating", "executed", "executing", "execution", "executioner",
  "executive", "executor", "exemplary", "exhale", "exhaust", "exhausting",
  "exhaustion", "exhibition", "exhilarating", "exile", "existing", "exodus",
  "exorcism", "expectancy", "expectation", "expedite", "expedition", "expendable",
  "expensive", "experienced", "experiment", "experimental", "expertise", "expiration",
  "explain", "explicitly", "exploited", "exploration", "explorer", "explosion",
  "express", "expressed", "expressive", "exquisite", "exterior", "exterminated",
  "extermination", "external", "extinction", "extinguish", "extinguisher", "extortion",
  "extremist", "exuberant", "eyeball", "eyesight", "eyewitness", "fable",
  "fabrication", "fabulous", "facial", "facilitate", "facsimile", "fairness",
  "fairytale", "faithful", "faithfully", "falling", "fallout", "familiarity",
  "fanfare", "fantasize", "farewell", "farmhouse", "farrow", "fascinate",
  "fascinated", "fascinating", "fascination", "fascist", "favorite", "fearless",
  "feasible", "feathered", "federation", "felicity", "feller", "fence",
  "fertilizer", "feudal", "fiance", "fiddler", "fidelity", "fighter",
  "figuratively", "fillet", "filling", "filmmaker", "finalize", "finally",
  "finance", "financial", "financially", "finesse", "fingernail", "fireball",
  "firecracker", "firefighter", "firehouse", "firepower", "firsthand", "fitness",
  "fixation", "flammable", "flannel", "flashlight", "flattened", "flatter",
  "flattering", "flattery", "flexibility", "flexible", "flickering", "flipper",
  "fluorescent", "flutter", "fluttering", "foggy", "follower", "following",
  "foolishly", "foolishness", "footballer", "footwear", "forcefully", "foresight",
  "forfeiture", "forgery", "forgetful", "forgiveness", "formaldehyde", "formalities",
  "formality", "forthcoming", "fortified", "fortitude", "fortnight", "fortunately",
  "foundation", "fountain", "fragrance", "frankfurt", "fraternity", "fraulein",
  "freestyle", "freight", "freighter", "frequent", "freshwater", "friendship",
  "frightening", "frightfully", "fruitcake", "fruitful", "frustrating", "frustration",
  "fugitive", "fulfilled", "fulfillment", "fuller", "fundraiser", "furlough",
  "fuzzy", "gable", "gallant", "gallery", "gardener", "garrison",
  "gazette", "geezer", "geisha", "genealogy", "general", "generally",
  "generation", "generator", "generosity", "generous", "generously", "genetically",
  "genetics", "genital", "gentleman", "gentleness", "genuine", "geographic",
  "geographical", "geological", "geologist", "geology", "ghoul", "gibberish",
  "giggle", "girlfriend", "glamorous", "glance", "glider", "glimmer",
  "glimpse", "glitter", "glorified", "goalkeeper", "goddess", "godfather",
  "godmother", "gopher", "gorgeous", "gossamer", "gossiping", "governess",
  "governor", "graceful", "gracefully", "graciously", "gradient", "gradually",
  "graduated", "graduation", "graffiti", "gramophone", "grandchild", "granddaddy",
  "granddaughter", "grandfather", "grandmother", "grasshopper", "gratifying", "gravitational",
  "greatness", "grievance", "grieving", "grilled", "grilling", "grizzly",
  "grocery", "grouchy", "groundbreaking", "guessing", "guesthouse", "guidance",
  "guide", "guillotine", "guilt", "guinea", "guise", "guitar",
  "guitarist", "gunfight", "gunnery", "gymnast", "gymnastics", "gynecologist",
  "gypsy", "habitable", "hairdresser", "hairstyle", "hallelujah", "hallmark",
  "hallowed", "hallucinating", "hallucination", "hammered", "hammerhead", "handmade",
  "handover", "handsomely", "handwriting", "handwritten", "handyman", "hangover",
  "happening", "happiness", "hardball", "hardworking", "harmless", "harmonious",
  "hatchet", "haywire", "headmaster", "headmistress", "headstone", "healthier",
  "heartache", "heartbreak", "heartbroken", "heartless", "heavenly", "heavyweight",
  "heights", "heinous", "heiress", "helicopter", "heller", "hellfire",
  "hellish", "helpful", "henceforth", "henchman", "hereafter", "heritage",
  "hesitant", "hesitating", "hesitation", "hibernation", "hideout", "higher",
  "highland", "highlander", "highness", "highway", "hillbilly", "hillside",
  "historical", "historically", "holiness", "holler", "hollering", "holographic",
  "homecoming", "homeless", "homemade", "homophobic", "homosexuality", "honorary",
  "hopefully", "hopelessly", "horizon", "horizontal", "hormonal", "horoscope",
  "horribly", "horrid", "horrified", "horror", "horseback", "horseman",
  "horsepower", "horseshoe", "hospitality", "hostility", "hourglass", "houseboat",
  "housekeeper", "housekeeping", "housemaid", "housewarming", "housewife", "housework",
  "hugging", "humanitarian", "humanity", "humidity", "humiliating", "humiliation",
  "hunchback", "hurrah", "hurry", "hurrying", "hurtful", "hustle",
  "hustler", "hyacinth", "hydrant", "hypnosis", "hypnotic", "hypnotize",
  "hypnotized", "hypocrisy", "hypocritical", "hypothermia", "hypothetically", "hysteria",
  "hysterically", "icebox", "idealistic", "ideally", "identification", "identified",
  "ideology", "idiosyncrasy", "ignited", "ignition", "ignorance", "ignore",
  "illegal", "illegally", "illegitimate", "illiterate", "illness", "illogical",
  "illuminate", "illusion", "illustrate", "imaginable", "imbalance", "imbecile",
  "immature", "immediate", "immigrant", "immoral", "immortal", "immunity",
  "impartial", "impatience", "impediment", "imperative", "imperial", "imperialism",
  "implement", "implemented", "impolite", "important", "impossible", "impotence",
  "impoverished", "impressed", "impressive", "imprisoned", "imprisonment", "impromptu",
  "improvement", "improvise", "impudence", "inability", "inaccessible", "inaccurate",
  "inadmissible", "inadvertently", "inaudible", "incantation", "incarnate", "incentive",
  "incident", "incidentally", "incinerator", "incision", "incognito", "incompetence",
  "incompetent", "inconceivable", "inconsiderate", "inconvenience", "incorporated", "incorrigible",
  "increasing", "increasingly", "incredibly", "incriminate", "incriminating", "incurable",
  "indebted", "indefinitely", "independence", "independent", "indestructible", "indict",
  "indictment", "indifference", "indigestion", "indignation", "indirectly", "indiscreet",
  "indiscretion", "indispensable", "indistinctly", "individual", "indulge", "indulgence",
  "indulging", "industrial", "industrialist", "ineffective", "inevitable", "inexcusable",
  "inexperienced", "infatuation", "inferior", "infernal", "infidel", "infidelity",
  "infiltrate", "infinitely", "infinity", "infirmary", "inflamed", "inflatable",
  "inflate", "inflated", "informant", "information", "informer", "informing",
  "infrastructure", "ingenuity", "ingredient", "inhabited", "inhalation", "inherit",
  "initially", "initiate", "initiative", "injection", "injunction", "injure",
  "injured", "injustice", "innate", "innkeeper", "innocence", "innocent",
  "innocuous", "innovation", "innuendo", "inoculation", "inquest", "inquiring",
  "inquiry", "inquisitor", "insanity", "inscribed", "inscription", "insecure",
  "insecurity", "insensitive", "inseparable", "insidious", "insight", "insignia",
  "insignificant", "insinuating", "insistence", "insistent", "insolence", "insomnia",
  "insouciance", "inspector", "inspiration", "inspirational", "instability", "installment",
  "instantaneous", "instinctively", "institute", "institution", "instructor", "instrument",
  "insufferable", "insufficient", "integrated", "integration", "intellectual", "intellectually",
  "intelligence", "interaction", "intercept", "interesting", "interfere", "interference",
  "intergalactic", "interior", "intermission", "internally", "international", "interpretation",
  "interrogate", "interrupted", "intersection", "interstellar", "interviewer", "intestinal",
  "intestine", "intimate", "intimidate", "intimidated", "intimidating", "intimidation",
  "intolerable", "intolerant", "intoxicating", "intoxication", "intricate", "intrigue",
  "intriguing", "intruder", "intubate", "intuition", "intuitive", "invader",
  "invaluable", "invasive", "invention", "inventor", "investigate", "investigating",
  "investigator", "investor", "invincible", "invisibility", "ironically", "irrational",
  "irreplaceable", "irreversible", "irrigation", "irritation", "isolate", "isolated",
  "isolation", "itchy", "itinerary", "jackass", "jackpot", "jagger",
  "jailer", "jammer", "janitor", "jazzy", "jealousy", "jeopardize",
  "jerry", "jeweler", "jiggle", "jitters", "jogging", "joseph",
  "journal", "journalism", "journalist", "joyful", "judging", "judicial",
  "judiciary", "juggle", "juggling", "jugular", "juicy", "jukebox",
  "jumpsuit", "jurassic", "justice", "justified", "justify", "juvenile",
  "kaleidoscope", "kamikaze", "kashmir", "kerosene", "keyhole", "khaki",
  "kidnapper", "killer", "killing", "killjoy", "kilometer", "kindergarten",
  "kindness", "kisser", "klutz", "knackered", "knave", "kneel",
  "kneeling", "knickers", "knockout", "knowing", "knowingly", "knowledge",
  "knuckle", "knucklehead", "kylie", "laboratory", "laborer", "labyrinth",
  "laceration", "ladyship", "lance", "landfill", "landscaping", "laughing",
  "laughingstock", "laughter", "launcher", "launchpad", "laundering", "lavatory",
  "lawfully", "leaders", "leadership", "league", "lecturer", "leftover",
  "leftovers", "legally", "legislation", "legislative", "legislature", "legitimate",
  "leisure", "lemonade", "leniency", "letterman", "letters", "lettuce",
  "leverage", "liability", "liberate", "liberated", "liberation", "liberator",
  "lifeless", "lifeline", "lifesaver", "lifestyle", "ligature", "lighted",
  "lighten", "lighter", "lighthouse", "lightly", "lightweight", "likelihood",
  "limousine", "lineage", "lingerie", "lingering", "lioness", "liqueur",
  "liquor", "listener", "literally", "literary", "litigation", "locally",
  "location", "locator", "lodger", "logging", "logical", "logically",
  "logistics", "loneliness", "longevity", "lookout", "lottery", "lovable",
  "lubricant", "lucrative", "luggage", "lullaby", "lumberjack", "machinery",
  "mackerel", "madhouse", "madness", "maelstrom", "magically", "magician",
  "magnanimous", "magnetic", "magnolia", "mahogany", "mailbox", "maintained",
  "malfeasance", "malfunction", "malfunctioning", "mallard", "manageable", "manager",
  "mandatory", "manhattan", "maniacal", "maniacally", "manicure", "manifestation",
  "manifesto", "manipulate", "mannequin", "manners", "manoeuvre", "manpower",
  "manslaughter", "manually", "manufactured", "manufacturer", "manuscript", "margarita",
  "marketing", "marmalade", "marquis", "marquise", "married", "marrow",
  "marseille", "martyrdom", "masculinity", "masquerade", "massage", "masterpiece",
  "matador", "matchmaker", "maternal", "mathematician", "mature", "mausoleum",
  "maximize", "maximum", "mayonnaise", "meager", "medallion", "mediation",
  "mediator", "medically", "medication", "medieval", "mediocrity", "megaphone",
  "melancholic", "melancholy", "melodrama", "memento", "memoir", "memorabilia",
  "memorable", "memorial", "memorize", "menopause", "mercenary", "merciful",
  "merrily", "messenger", "metallic", "metaphorically", "methodical", "midsummer",
  "migration", "mileage", "milestone", "militant", "millennium", "miller",
  "millimeter", "million", "minefield", "miniature", "minimize", "miraculous",
  "mirror", "misbehave", "miscarriage", "mischief", "misconception", "misdemeanor",
  "miserably", "misfortune", "misguided", "mission", "missionary", "mistakenly",
  "mistletoe", "mistreated", "misunderstood", "mitzvah", "mixer", "mnemonic",
  "mobility", "mobilize", "mobster", "moderate", "moderation", "modification",
  "molecule", "molester", "monarchy", "monastery", "monogamy", "monologue",
  "monoxide", "monsieur", "monsignor", "monstrosity", "monument", "morally",
  "morgue", "morrow", "mortality", "mortified", "mosque", "motivate",
  "motivational", "motorbike", "motorcade", "motorcycle", "motorway", "mouthful",
  "mouthpiece", "mouthwash", "muffler", "mugging", "muller", "mullet",
  "mulligan", "municipality", "muscular", "musically", "musician", "mutation",
  "mutilated", "muzzle", "mysteriously", "mystical", "mystique", "mythology",
  "nagging", "nance", "nancy", "narcissist", "narcissistic", "narrator",
  "narrow", "narrowed", "national", "nationalist", "nativity", "naturally",
  "nautilus", "navigation", "navigational", "navigator", "neanderthal", "necessarily",
  "necessity", "needlessly", "nefarious", "negative", "negativity", "negotiable",
  "negotiate", "negotiator", "neighbor", "neither", "neural", "neurological",
  "neurologist", "neurosurgeon", "neurotic", "neutral", "neutralize", "neutralized",
  "newcomer", "newscaster", "newsletter", "newsreel", "newsstand", "nicotine",
  "nightcap", "nightgown", "nightingale", "nightly", "nightmare", "nighttime",
  "nobility", "noggin", "nominate", "nominated", "nomination", "nonexistent",
  "northwest", "northwestern", "nostalgia", "nostalgic", "nothingness", "notify",
  "nourishment", "november", "nozzle", "nutcase", "nutcracker", "nutritious",
  "obedience", "obfuscate", "obituary", "objection", "objectively", "obliterated",
  "obnoxious", "obsequious", "observant", "observation", "observatory", "observer",
  "observing", "obsessive", "obsolete", "obstinate", "obstruction", "obtain",
  "obvious", "occasional", "occasions", "occupied", "occurrence", "odyssey",
  "offence", "offender", "offensive", "official", "officially", "offshore",
  "onomatopoeia", "operating", "operation", "operative", "operator", "opponent",
  "oppose", "opposed", "opposing", "oppression", "optional", "orchestra",
  "orchestral", "orchestrated", "ordinance", "ordinarily", "ordinary", "ordnance",
  "organization", "organize", "orient", "oriental", "orientation", "original",
  "originality", "originally", "ornament", "orphaned", "orthodox", "ostentatious",
  "otherwise", "ottoman", "outcome", "outnumber", "outrage", "outright",
  "outsider", "ovation", "overdone", "overdose", "overjoyed", "overloaded",
  "overlooked", "overpower", "overpriced", "overprotective", "overreact", "override",
  "overrun", "oversight", "oversized", "overtake", "overture", "overweight",
  "overwhelm", "oxide", "pacifist", "package", "packaging", "painful",
  "painfully", "painless", "palanquin", "pamphlet", "pandemonium", "pantyhose",
  "paperwork", "parachute", "paradigm", "paradise", "paralysis", "paralyzed",
  "paramedic", "paranormal", "parchment", "parental", "participate", "partition",
  "partner", "partnership", "partridge", "passage", "passageway", "passion",
  "passionate", "passionately", "paternity", "pathological", "pathologist", "pathology",
  "patience", "patiently", "patrolman", "patronize", "patronizing", "pavement",
  "peacefully", "peasant", "peddler", "pedestal", "pedestrian", "pedicure",
  "pellet", "penance", "penetrate", "penetration", "penitentiary", "penniless",
  "penultimate", "perceive", "percent", "perception", "perceptive", "perchance",
  "perfection", "perfectionist", "performer", "perimeter", "periscope", "permanent",
  "permission", "perpetrator", "persecution", "perseverance", "persistence", "persistent",
  "personal", "personally", "perspiration", "pessimistic", "pesticide", "petition",
  "petroleum", "phantasmagoria", "pharaoh", "pharmaceutical", "pharmacist", "pharmacy",
  "phenomenal", "phenomenon", "philanthropist", "philosopher", "philosophy", "photocopy",
  "photogenic", "photographer", "photographic", "photography", "physically", "physicist",
  "physique", "piazza", "pickpocket", "picturesque", "pierrot", "piggy",
  "piggyback", "pilgrimage", "pillar", "pinnacle", "piranha", "pitchfork",
  "placenta", "plaintiff", "planner", "plantation", "plaque", "platter",
  "plausible", "playwright", "pleasantly", "plentiful", "plugged", "pneumatic",
  "pointless", "poisoning", "poisonous", "policeman", "policewoman", "politely",
  "politeness", "politically", "politician", "pomegranate", "porcelain", "porridge",
  "portable", "position", "positively", "possessed", "possession", "possessive",
  "possibility", "possible", "postman", "postmortem", "postpone", "potential",
  "potentially", "pottery", "powerhouse", "powerless", "practise", "praise",
  "precarious", "precedent", "precipice", "predator", "predecessor", "predictable",
  "prediction", "prefecture", "pregnant", "prejudice", "prejudiced", "preliminary",
  "premature", "premeditated", "premiere", "prentice", "preschool", "prescribe",
  "prescribed", "presence", "presentable", "preservation", "preserved", "preserves",
  "presidency", "president", "presidential", "prestigious", "presumably", "presumption",
  "pretender", "pretending", "priceless", "priestess", "priesthood", "primarily",
  "primary", "primitive", "prisoner", "privacy", "privilege", "probable",
  "proceeding", "prodigal", "producer", "productivity", "professional", "professionally",
  "professor", "profitable", "programmer", "programming", "progression", "progressive",
  "projection", "projector", "promenade", "promoter", "promotional", "pronunciation",
  "propaganda", "propeller", "prophecy", "proposal", "proposition", "propulsion",
  "prosecute", "prosecution", "prosecutor", "prosperity", "protector", "protestant",
  "provider", "provision", "provisions", "provocation", "proximity", "prudence",
  "pseudonym", "psychiatrist", "psychiatry", "psychic", "psychologist", "psychology",
  "psychopathic", "psychosis", "psychotic", "publication", "publicist", "publisher",
  "pullman", "pulmonary", "punctuality", "punishable", "punishment", "purgatory",
  "purification", "pushover", "pusillanimous", "pussycat", "pyramid", "quadrant",
  "quagmire", "qualify", "quarrel", "quarter", "quarterback", "quartz",
  "queer", "questioning", "questionnaire", "quicker", "quickest", "quickie",
  "quicksand", "quiet", "quill", "quince", "quintessential", "quirky",
  "quitter", "quiver", "quivering", "quota", "quote", "racehorse",
  "racetrack", "racial", "radiation", "radiator", "radically", "radioactivity",
  "rainfall", "rainforest", "raise", "rational", "rationally", "rattlesnake",
  "raucous", "ravaged", "reactionary", "realistically", "realize", "reasonable",
  "reasoning", "reassurance", "reassured", "reassuring", "rebellious", "rebuilding",
  "recapture", "receding", "receipts", "receiver", "recent", "receptionist",
  "receptive", "recipient", "recklessly", "reckoning", "recollection", "recommendation",
  "reconciled", "reconciliation", "reconstruct", "recorder", "recreational", "recruitment",
  "rectify", "recuperate", "recurring", "recycle", "redemption", "reduction",
  "referendum", "refinery", "reflection", "refreshment", "refrigerator", "regency",
  "regent", "regiment", "regional", "register", "registrar", "registration",
  "regression", "regrettably", "regular", "regularly", "regulation", "reinforce",
  "reinstate", "rejection", "rejoice", "rejoicing", "relation", "relations",
  "relaxation", "relaxing", "releasing", "relentlessly", "relevance", "reliable",
  "relieve", "relieved", "religious", "relocate", "relocated", "reluctance",
  "reluctantly", "remarkable", "remembrance", "reminder", "reminisce", "reminiscence",
  "remnant", "removal", "rendezvous", "renegade", "renewal", "repeatedly",
  "repeating", "repellent", "repentance", "repetition", "repetitive", "rephrase",
  "replicate", "reporter", "representation", "representative", "represented", "repression",
  "reprieve", "reproduce", "reproduction", "republican", "reputation", "requested",
  "required", "reschedule", "researcher", "resemblance", "resentment", "reservation",
  "residency", "resident", "resignation", "resilient", "resistant", "resource",
  "respectable", "respectful", "responsive", "restaurant", "restless", "restoration",
  "restrained", "resurrection", "resuscitate", "retainer", "retaliate", "retaliation",
  "retirement", "retribution", "retrieval", "reunite", "revealing", "revelation",
  "revolutionary", "revolver", "rhapsody", "rhetoric", "rheumatism", "rhine",
  "rhubarb", "rhyme", "rhyming", "rhythmically", "riddance", "ridicule",
  "riffraff", "rigging", "righteousness", "rightful", "rightfully", "rightly",
  "ringleader", "ritual", "riverside", "robbery", "rogue", "roller",
  "rolling", "romance", "romantically", "roommate", "rosemary", "rough",
  "roulette", "rudeness", "rustle", "ruthless", "sabbatical", "sable",
  "sabotage", "sacrificial", "sadness", "safekeeping", "saltwater", "salvage",
  "salvation", "samaritan", "sanatorium", "sanctuary", "sanitarium", "sanitation",
  "sapiens", "sapphire", "sarcastically", "sarcophagus", "satisfactory", "satisfied",
  "satisfy", "savannah", "sawmill", "saxophone", "scaffolding", "scarecrow",
  "scatter", "scenario", "scene", "scenic", "scented", "scepter",
  "schadenfreude", "schedule", "scheduling", "scheme", "scheming", "schiller",
  "schizophrenic", "schmuck", "schnapps", "school", "schoolboy", "schoolgirl",
  "schooling", "schoolmaster", "schoolteacher", "schoolwork", "scientific", "scientifically",
  "scientist", "scissor", "scooter", "scorching", "scoundrel", "scrabble",
  "scrapbook", "scratching", "scratchy", "screaming", "screening", "screenplay",
  "screenwriter", "screwdriver", "scripture", "scrooge", "scrubbed", "scrubbing",
  "scrutiny", "scuffle", "seagull", "seamstress", "seasonal", "seasoning",
  "seawater", "secondary", "secretary", "secular", "sedative", "sediment",
  "seduction", "seductive", "seismic", "seizing", "seizure", "selfishness",
  "sellers", "selling", "seminary", "senator", "seniority", "sensation",
  "sensational", "sensibility", "sensible", "sentiment", "sentimental", "sentinel",
  "separate", "separation", "serenade", "serendipity", "serenity", "seriousness",
  "sessions", "severity", "sexually", "shaggy", "shallow", "shameless",
  "shareholder", "shatter", "shattering", "shellfish", "sheriff", "shilling",
  "shipment", "shipwreck", "shoemaker", "shooter", "shootout", "shopkeeper",
  "shrapnel", "shudder", "shuddering", "shuffle", "shuttle", "shyness",
  "sideline", "sidewalk", "sienna", "sierra", "sighted", "sighting",
  "sightseeing", "signature", "significance", "significantly", "signing", "signor",
  "signora", "silenced", "silencer", "silhouette", "silverware", "similarity",
  "simplicity", "simulator", "simultaneous", "simultaneously", "sincerity", "singular",
  "sixpence", "sixth", "sizzle", "skateboarding", "skinner", "skipper",
  "skydiving", "skylight", "skyline", "skyscraper", "slammer", "slaughter",
  "slaughterhouse", "sledgehammer", "sleepwalking", "sleepyhead", "sleigh", "slipper",
  "slugger", "smaller", "smelling", "smuggler", "smuggling", "snowball",
  "snowflake", "snuggle", "sociable", "social", "socialism", "socialist",
  "socially", "sociology", "softball", "solemnly", "solicitor", "solidarity",
  "soliloquy", "solitaire", "solitary", "solitude", "somebody", "someone",
  "somewhere", "songwriter", "sophistication", "sophomore", "sorcerer", "sorceress",
  "sorority", "sought", "soulless", "southwest", "souvenir", "sovereign",
  "sovereignty", "spacecraft", "spaghetti", "spanner", "sparring", "specialist",
  "speciality", "specialized", "specially", "specialty", "specified", "spectacular",
  "speculation", "speechless", "sphinx", "spineless", "spiritual", "spirituality",
  "spiritually", "splendor", "splinters", "sponsorship", "spontaneously", "spoonful",
  "spotter", "springer", "sprinkler", "squandered", "squeaking", "squeaky",
  "squealing", "squeeze", "squeezing", "squirrel", "stability", "stabilized",
  "stable", "stainless", "staircase", "stairwell", "stakeout", "stalling",
  "stallion", "stance", "starlight", "starred", "stationary", "statistical",
  "statistically", "statutory", "steamer", "stein", "stepdaughter", "stepfather",
  "stepmother", "stewardess", "stillness", "stimulate", "stimulated", "stimulating",
  "stimulation", "stockbroker", "stomachache", "storyteller", "straightaway", "straighten",
  "stranger", "strategically", "strategist", "strawberry", "streetcar", "strength",
  "strenuous", "stretcher", "stringer", "stripper", "stripping", "striptease",
  "stroller", "stronghold", "structured", "stubbornness", "stupidity", "stutter",
  "subconscious", "subconsciously", "subjective", "submarine", "submerged", "subordinate",
  "subscribe", "subsequent", "subspace", "substantial", "substitute", "subversive",
  "succeeding", "successfully", "succession", "successor", "succubus", "succumb",
  "suddenly", "suffering", "sufficiently", "suffocation", "suggestion", "suitor",
  "summarize", "summoning", "sunlight", "sunrise", "superintendent", "superior",
  "superiority", "supermodel", "supernova", "superpower", "superstar", "superstition",
  "supervise", "supervision", "supervisor", "supplement", "supplemental", "supplier",
  "supposedly", "suppressed", "supremacy", "surgically", "surprise", "surprisingly",
  "surrender", "surrogate", "surround", "surrounded", "surrounding", "surroundings",
  "surveillance", "survivor", "suspenseful", "suspicious", "suspiciously", "sustainable",
  "sustenance", "swallow", "sweater", "sweatpants", "sweeper", "sweetness",
  "swelling", "swimmer", "switchboard", "sycophant", "syllable", "symbol",
  "symbolism", "symmetrical", "sympathize", "symphony", "synagogue", "synchronized",
  "syndicate", "syndrome", "synonymous", "synthetic", "systematically", "systolic",
  "table", "tableau", "tactical", "takeoff", "takeover", "talkative",
  "tambourine", "tangible", "tasteful", "tasteless", "teammate", "technical",
  "technician", "technique", "techno", "technological", "teenage", "teenager",
  "telegraph", "telepathic", "telepathy", "telescope", "temperament", "temperance",
  "temporary", "temptation", "tenacious", "tenacity", "tenderness", "tequila",
  "terminal", "termination", "terrace", "terribly", "terrify", "territorial",
  "territory", "terror", "terrorize", "testament", "testify", "testimony",
  "thankfully", "theatrical", "theoretically", "therapeutic", "thereafter", "therein",
  "thickness", "thinner", "thoroughly", "though", "thoughtful", "thoughtless",
  "threshold", "thrilled", "thriller", "throbbing", "throttle", "throughout",
  "thunderbolt", "thunderclap", "thundering", "tiffany", "tighten", "tightening",
  "tightly", "tightrope", "timeless", "timetable", "tobacco", "toddler",
  "together", "tolerance", "tolerant", "tombstone", "tomorrow", "tonight",
  "toolbox", "toothache", "toothbrush", "toothless", "toothpaste", "torque",
  "touchy", "townspeople", "trademark", "tradition", "traditional", "trailer",
  "traitor", "trajectory", "trance", "tranquility", "tranquilizer", "transactions",
  "transcendent", "transfer", "transformation", "transient", "transition", "translator",
  "transmission", "transmitter", "transmitting", "transparency", "transporter", "transvestite",
  "trapper", "traumatic", "traveler", "traveling", "treachery", "treasurer",
  "tremendously", "tribunal", "trickery", "trickster", "trident", "trigger",
  "trilling", "trillion", "triskaidekaphobia", "trolling", "trooper", "trotter",
  "troublemaker", "troublesome", "trough", "trousseau", "tuppence", "turbulence",
  "turnaround", "tuxedo", "twelfth", "twentieth", "twitter", "typewriter",
  "typhoon", "typhus", "typically", "tyrant", "ubiquitous", "ugliness",
  "ultimatum", "ultrasound", "umbilical", "umbrella", "unanimous", "unanswered",
  "unattended", "unattractive", "unauthorized", "unbalanced", "unbearable", "unbeatable",
  "unbelievably", "unbreakable", "unchanged", "unconditional", "unconscious", "unconsciously",
  "uncontrollable", "unconventional", "uncovered", "undefeated", "undeniable", "underage",
  "underestimate", "underground", "understandable", "understandably", "understatement", "understudy",
  "undertake", "undertaker", "undertaking", "underwater", "underwear", "underworld",
  "undisturbed", "undoubtedly", "uneducated", "unexpected", "unexpectedly", "unexplained",
  "unfaithful", "unfinished", "unfolding", "unforgettable", "unforgivable", "unforgiving",
  "unfortunate", "unfortunately", "unfriendly", "unhappiness", "unhealthy", "unidentified",
  "unification", "unified", "unimaginable", "unintelligible", "uninvited", "uniquely",
  "university", "unjustly", "unknowingly", "unlucky", "unmanned", "unmarked",
  "unmistakable", "unnecessarily", "unnecessary", "unnoticed", "unofficially", "unpleasantness",
  "unpopular", "unprecedented", "unpredictable", "unprotected", "unpunished", "unrealistic",
  "unreasonable", "unrelated", "unreliable", "unrequited", "unresolved", "unresponsive",
  "unsettled", "unstoppable", "unsuccessful", "unsuspecting", "unthinkable", "untouchable",
  "untraceable", "unveiling", "unwanted", "unwilling", "unwittingly", "upbringing",
  "upfront", "uphill", "upholstery", "upright", "uptight", "urgency",
  "urinate", "usable", "usually", "uttered", "vacancy", "vaccinated",
  "vacuum", "vaguely", "valencia", "valiant", "validate", "validation",
  "validity", "valuable", "vandalism", "vanessa", "vanishing", "variation",
  "vaudeville", "vehemently", "velocity", "vendetta", "venerable", "ventilation",
  "ventriloquist", "verified", "verify", "veronica", "vertical", "veterinarian",
  "veterinary", "viable", "vibration", "victorious", "videotape", "viewers",
  "vigilante", "villager", "villain", "vintage", "violated", "violation",
  "violently", "violinist", "virginity", "virtuous", "visitor", "visually",
  "vitality", "vocabulary", "vocalizing", "vocation", "volleyball", "voluntarily",
  "voluntary", "volunteer", "voyager", "vulnerable", "wager", "wainwright",
  "waitress", "waller", "wallet", "wallpaper", "waltz", "wanderer",
  "warehouse", "warrant", "warren", "warring", "warrior", "watchman",
  "waterfront", "watermelon", "waterproof", "weakened", "weakening", "weakness",
  "weaponry", "weatherman", "webster", "weighing", "weightlessness", "weird",
  "weirdness", "welcome", "welcoming", "werewolf", "whatnot", "wheelbarrow",
  "wheeler", "wheezing", "whence", "wherever", "whirring", "whisperer",
  "whispering", "whistle", "whistler", "whitehead", "wholesale", "whoopee",
  "wickedness", "widespread", "widower", "wiener", "wildfire", "willful",
  "williams", "willing", "willingly", "willingness", "willpower", "winchester",
  "windmill", "winner", "witchcraft", "withdrawal", "withdrawn", "withholding",
  "witness", "womanizer", "workforce", "workplace", "wormhole", "worrying",
  "worthless", "worthwhile", "wrapping", "wrecked", "wrestler", "wrinkled",
  "writer", "writings", "written", "wrongdoing", "wrongful", "yacht",
  "yelling", "youthful", "zealous", "zeitgeist", "zeppelin", "zillion",
  "zipper"
];

/* The hard half of English, hand-picked for the distance between sound and
   spelling. Famously misspelled words, silent letters, doubled consonants
   nobody can hear, unstressed endings with two plausible spellings, and the
   borrowings that never learned English rules. */
const NORMAL_TRICKY = [
  // — the classic adult misspellings —
  "definitely", "necessary", "accommodate",
  "recommend", "harass", "existence",
  "maintenance", "conscience", "wednesday", 
"acquaintance",
  "minuscule", "supersede", "liquefy", "consensus", "inoculate",
  "sacrilegious", "dilemma", "ecstasy", 
"withhold", "publicly", "pastime", "desiccate", "rarefy", 
"occasion", "committee", "exaggerate", "aggressive", "curriculum", "exhilarate",
  "questionable", "irresistible", 
"noticeable", "changeable", "knowledgeable", "pronounceable",
  "occurred", "referred", "preferred", "beginning", "committed", "transferred",
  "benefited", "targeted", "canceled", "traveled", "labeled", "modeling",
  "grammar", "guarantee", "guardian", "rhythm", 
"rheumatic", "rhinoceros", "rhododendron",

  // — silent letters —
  "autumn", "solemn", "condemn", "hymn", "damn", "limb", "climb",
  "crumb", "plumber", "subtle", "debtor", "doubtful", "receipt",
  "knead", "knight", "knife", "knot", "gnaw", "gnome",
  "gnarled", "wrestle", "wrangle", "wreath", "wrench", "wrought", "wriggle",
  "wrinkle", "wrist", "listen", "glisten", "moisten", "castle", 
"thistle", "trestle", "jostle", "nestle", "hasten",
  "salmon", "almond", "calm", "psalm", "yolk", "folk", "chalk", "would",
  "island", "aisle", "muscle", "corps", "sword", "answer", "toward",
  "handkerchief", "handsome", "grandeur", "sandwich", "raspberry", "cupboard",
  "february", "library", "temperature", "government", "environment",

  // — gh, ough, augh —
  "although", "thorough", "drought", "haughty",
  "naughty", "onslaught", "brought", "thought",
  "plough", "bough", "cough", "tough", "through",
  "sleight", 
"weight", "height", "straight", 
// — the schwa endings —
  "resistance", "assistance",
  "dependence", "confidence",
  "consequence", "eloquence", "belligerence", 
"obsolescence", "acquiescence", "convalescence",
  "exuberance", "extravagance", "deliverance",
  "predominance",
  "responsible", "irresponsible", "susceptible", "compatible", "reversible",
  "collapsible", "permissible", "defensible", "comprehensible",
  "separable", "impeccable", "immeasurable",
  "stationery", "complementary", 
"supplementary", "extraordinary", "imaginary",
  "conciliatory", "obligatory", "contradictory", "preparatory",

  // — Greek —
  "pseudoscience",
  "pterodactyl", "ptomaine", "pneumonia",
  "phenomena", "philanthropy", "photosynthesis",
  "physiology", "hierarchy", "hieroglyphic", "hyperbole",
  "hypothesis", "hypothetical", "chameleon", "chasm",
  "cholesterol", "chlorophyll", "chronicle", "chronological", 
"archipelago", "asthma", "isthmus",
  "diaphragm", "phlegm", "rhythmic", "logarithm", "algorithm",
  "epitome", "catastrophe", "apostrophe", "hemisphere", 
"syllabus", "symmetry", "synonym", "synthesis",
  "oxymoron", "metamorphosis", "chrysanthemum", 
// — French —
  "camouflage", 
"liaison", "lieutenant", "colonel", 
"champagne", "chagrin", "charade", "chalet", "chic", "cliche", "crochet",
  "gourmet", "sachet", "ricochet", "croquet",
  "denouement", "detente", "milieu", "bureau", "plateau",
  "portmanteau", 
"mirage", "montage", "collage", "corsage", "fuselage",
  "brochure", "genre", "oeuvre", "hors", "faux",
  "coup", "encore", "vignette",
  "marionette", "rosette", "statuette",
  "grotesque", "burlesque", "arabesque", 
"reservoir", "repertoire", "nonchalant", "restaurateur",
  "raconteur", "saboteur", "provocateur", 
// — Latin & the learned register —
  "conscientious", "consciousness", "omniscient", "prescient",
  "efficient", "sufficient", "deficient", "proficient", "coefficient",
  "patient", "impatient", "quotient", 
"juxtaposition", "anonymous", 
"recalcitrant", "loquacious", "vivacious", "audacious",
  "voracious", "sagacious", "pugnacious", "efficacious", "perspicacious",
  "iniquitous", "conspicuous",
  "ambiguous", "contiguous", "assiduous", "superfluous", "tumultuous",
  "surreptitious", "pretentious", "contentious", "licentious", "sententious",
  "idiosyncratic", "ethereal", "immemorial",
  "acquiesce", "acquisition", "requisite", "prerequisite",
  "exacerbate", "exasperate", "exorbitant", 
"obliterate", "obstreperous", 
// — the ones that just sound like something else —
  "queue", "fuchsia", "gauge", "buoy", "quay", "awry", 
"chassis", "segue", "victuals", "bologna",
  "subpoena", "sergeant", "leopard", 
"brooch", "myrrh", "catarrh", "diarrhea", "hemorrhage",
  "worcestershire", "forecastle", "boatswain", "gunwale", "coxswain",

  // — championship tier —
  "prestidigitation", "sesquipedalian", "tintinnabulation",
  "pulchritudinous", "anfractuosity", "autochthonous", "cymotrichous",
  "borborygmus", "appoggiatura", "ctenophore",
  "logorrhea", "tergiversation", "meretricious", "lachrymose", "magniloquent",
  "supercilious", "mellifluous", "phosphorescent",
  "diaphanous", "labyrinthine", "synecdoche", 
"sesquicentennial", "verisimilitude", "antediluvian", 
"grandiloquent", "circumlocution", "peregrination", "sanguinary",
  "eleemosynary", "hagiography", 
"onomatopoeic", "sesquioxide", "psychotherapy", "chthonic",

  /* — the wider hard register of English. Screened against the difficulty
     engine: every word here scores shelf 3 or above on its own traps, so
     the upper shelves of the flagship category are stocked with words that
     EARNED the placement rather than words that happen to be rare. — */
"accoutrement", "arrhythmic", "asphyxiate", 
"avaricious", "belligerent", "benevolence", "bereavement", "braggadocio",
  "cacophonous", "callisthenics", "cartilaginous", "chameleonic", "chancellery", 
"cognizant", "commiserate", "confectionery", "conflagration", "conscionable",
  "contemptible", "convalescent", "corollary", "corroborate", "crustaceous",
  "curvaceous", "cynosure", "dachshund", "daguerreotype", "defibrillate", "demagogue",
  "diffidence", "ebullient", "eccentricity", "effervescent",
  "embezzlement", "emollient", "erroneous", "euphonious", "evanescent", "evisceration",
  "exacerbation", "execrable", "exhortation", "exigency", "extemporaneous", 
"fallacious", "flagellate", "florescence", "fluorescence", "grandiloquence", 
"hallucinogenic", "herbaceous", "heterogeneous", "hierarchical", "homogeneous",
  "horticulture", "hyperbolic", "hypothesize", "ignominious", "illusory",
  "immaculate", "imminence", "immutable", "inalienable", "incandescent",
  "indefatigable", "ineffable", "ineluctable", "inexorable", "infallible",
  "inscrutable", "insurgency", "intransigent", "irascible", "irrefutable", "judicious",
  "juggernaut", "kaleidoscopic", "lackadaisical", "latitudinal", "legerdemain",
  "lieutenancy", "luminescent", "machinations", "magnanimity", "magniloquence", "malleable",
  "mellifluence", "mezzanine", "mnemonics", "munificent", "negligible",
  "nomenclature", "obeisance", "officious", "omnipotent", "paradoxical", 
"peccadillo", "pedagogue", "pertinacious", "picaresque", "poignancy", "preeminence",
  "preponderance", "prescience", "prognosticate", "proprietary", "proselytize", "protuberance",
  "puissance", "pusillanimity", "qualitative", "quarantine", "quiescent", "quintessence",
  "quizzical", "ramification", "rapprochement", "ratiocination", "recalcitrance", "recapitulate",
  "redoubtable", "redundancy", "rehabilitate", "remuneration", "renaissance", "renunciation",
  "repercussion", "reprehensible", "repugnance", "rescission", "resilience", "resurgence",
  "rhetorician", "sanguineous", "scintillate", "soliloquize", "somnambulist", "submersible",
  "subterfuge", "subterranean", "superannuated", "susceptibility",
  "syllogistic", "sycophancy", "synchronous", "syncopation", "tautological", "tranquilize",
  "unassailable", "unequivocal", "unfathomable", "unimpeachable", "unmitigated",
  "unobtrusive", "vacillate", "valedictory", "vexatious",
  "vicissitude", "vigilance", "xenophobia"
];

/* ============================================================================
   HARD WORDS — the flagship deceptive-English pack.

   Deliberately the same curve as everything else, just with the filler
   removed: this category is nothing but words whose spelling fights their
   pronunciation. Easy here still means Grade 5 — a fifth grader's traps, not a
   fifth grader's vocabulary.
   ============================================================================ */
const HARDWORDS = [
  // shelf 1-2 — Grade 5 traps: short, everyday, and still catch people
  "friend", "biscuit", "circuit", "cousin", "cushion", "curtain", "certain",
  "captain", "mountain", "fountain", "bargain", "villain", "chocolate",
  "vegetable", "favorite", "different", "difficult", "beautiful", "business",
  "believe", "achieve", "receive", "relieve", "ceiling", "either", "neither",
  "science", "scissors", "scene", "scent", "muscle", "special", "official",
  "ancient", "patient", "shoulder", "stomach", "tongue", "though", "enough",
  "cough", "laugh", "rough", "young", "double", "trouble", "couple", "country",
  "journey", "courage", "courtesy", "nourish", "flourish",
  "answer", "island", "castle", "listen", "whistle", "wrestle", "knuckle",
  "knowledge", "sword", "thumb", "climb", "comb", "lamb", "autumn", "column",
  "honest", "honor", "hour", "ghost", "rhyme", "school", "chorus", "echo",
  "ache", "machine", "chef", "parachute", "moustache", "brochure",

  // shelf 2-3 — Grade 6-7: the words adults argue about
  "definitely", "restaurant", "necessary", "embarrass", "separate", "accommodate",
  "occasionally", "immediately", "government", "environment", "temperature",
  "jewelry", "acquire", "beginning", "rhythm", "conscience",
  "champagne", "sergeant", "mischievous", "liaison", "harass", "calendar",
  "cemetery", "existence", "maintenance", "privilege", "occurrence", "recommend",
  "committee", "vacuum", "dilemma", "guarantee", "grammar", "pronunciation",
  "acknowledgment", "questionnaire", "millennium", "curiosity", "conscious",
  "argument", "apparent", "amateur", "atheist", "believable", "broccoli",
  "bureaucrat", "camouflage", "category", "changeable", "collectible",
  "colleague", "committed", "competent", "concede", "congratulations",
  "consensus", "convenience", "criticize", "deceive", "definite", "discipline",
  "disappoint", "drunkenness", "ecstasy", "embarrassment", "equipment",
  "exhilarate", "experience", "explanation", "fascinate",
  "fiery", "foreign", "forty", "fulfill", "gauge", "genius", "glamorous",
  "handkerchief", "humorous", "hygiene", "hypocrisy", "ignorance", "imitate",
  "independent", "indispensable", "inoculate", "intelligence", "irresistible",
  "leisure", "license", "lightning", "maneuver", "medieval",
  "memento", "miniature", "minuscule", "misspell",
  "neighbor", "noticeable", "occasion", "occurred", "omission", "outrageous",
  "parallel", "pastime", "perceive", "perseverance", "personnel", "playwright",
  "possession", "potato", "precede", "presence", "principal", "principle",
  "publicly", "receipt", "referred",
  "reference", "relevant", "religious", "repetition", 
"schedule", "seize", "similar", "sincerely",
  "successful", "supersede", "surprise", "tendency", "threshold", "tomorrow",
  "twelfth", "tyranny", "underrate", "until", "usually", "vicious",
  "weather", "weird", "whether", "wherever", "withhold",

  // shelf 4-5 — Grade 7-8 and championship: the legends
  "colonel", "queue", "bologna", "lieutenant", "aisle", "fuchsia", "pharaoh",
  "subpoena", "mnemonic", "silhouette", "bureaucracy", "rendezvous",
  "idiosyncrasy", "yacht", "khaki", "rarefy", "desiccate", "chartreuse",
  "minutiae", "connoisseur", "entrepreneur", "bourgeois", "sacrilegious",
  "surreptitious", "conscientious", "onomatopoeia", "juxtaposition",
  "anachronism", "hyperbole", "epitome", "paradigm", "diaphragm", "phlegm",
  "isthmus", "asthma", "victuals", "indict", "chassis", "segue", "quay",
  "buoy", "awry", "corps", "faux", "coup", "myrrh", "catarrh", "brooch",
  "liquefy", "tranquility", 
"chiaroscuro", "schadenfreude", "acquiescence", "prestidigitation",
  "sesquipedalian", "triskaidekaphobia", "tintinnabulation", "logorrhea",
  "borborygmus", "autochthonous", "cymotrichous", "anfractuosity",
  "appoggiatura", "ctenophore", "synecdoche", "denouement", "tergiversation",
  "pulchritudinous", "meretricious", "lachrymose", "magniloquent",
  "defenestration", "supercilious", "perspicacious", "mellifluous",
  "phosphorescent", "diaphanous", "labyrinthine", "soliloquy", "chthonic",
  "worcestershire", "forecastle", "boatswain", "gunwale", "coxswain",
  "antediluvian", "verisimilitude", "grandiloquent", "circumlocution",
  "eleemosynary", "pusillanimous", "phantasmagoria", "obstreperous"
];

/* ============================================================================
   SCHOOL — spelling-bee academic vocabulary.
   "Advanced concept" and "hard spelling" are not the same thing: `photosynthesis`
   is a big idea spelled exactly as it sounds, while `apostrophe` is a small idea
   that ends careers. This pack is graded on the spelling.
   ============================================================================ */
const SCHOOL = [
  // Grade 5
  "photograph", "geography", "vocabulary", "dictionary", "achievement",
  "biography", "paragraph", "sentence", "syllable", "alphabet", "grammar",
  "arithmetic", "multiply", "divide", "fraction", "decimal", "measurement",
  "experiment", "microscope", "telescope", "magnet", "gravity", "planet",
  "asteroid", "atmosphere", "continent", "climate", "history", "science",
  "library", "principal", "principle", "semester", "syllabus", "assignment",
  "cafeteria", "detention", "calculator", "recess", "attendance", "absence",
  "homework", "notebook", "chalkboard", "spelling", "reading", "writing",
  // Grade 6
  "curriculum", "circumference", "characteristic", "sufficient", "substantial",
  "algebra", "geometry", "chemistry", "biology", "physics", "thesaurus",
  "encyclopedia", "denominator", "numerator", "quadrilateral", "parallelogram",
  "perpendicular", "hypotenuse", "isosceles", "equilateral", "equilibrium",
  "punctuation", "apostrophe", "parentheses", "abbreviation", "definition",
  "conjunction", "preposition", "adjective", "adverb", "pronoun", "vowel",
  "consonant", "manuscript", "plagiarism", "citation", "bibliography",
  "footnote", "summary", "analysis", "synthesis", "conclusion", "hypothesis",
  "variable", "constant", "coefficient", "exponent", "logarithm", "algorithm",
  "percentage", "probability", "statistics", "graduation", 
// Grade 7
  "archaeology", "anthropology", "onomatopoeia", "metaphor", "simile",
  "alliteration", "personification", "hyperbole", "protagonist", "antagonist",
  "chronology", "chronicle", "civilization", "renaissance", "reformation",
  "revolution", "constitution", "parliament", "democracy", "monarchy",
  "bureaucracy", "philosophy", "psychology", "sociology", "physiology",
  "photosynthesis", "mitochondria", "chlorophyll", "chromosome", "molecule",
  "molecular", "nucleus", "electron", "neutron", "catalyst", "solution",
  "precipitate", "condensation", "evaporation", "sedimentary", "igneous",
  "metamorphic", "metamorphosis", "erosion", "glacier", "tectonic",
  "hieroglyphic", "pictograph", "cuneiform", "papyrus", "archaeologist",
  "trigonometry", "calculus", "theorem", "postulate", "corollary",
  // Grade 7 continued — the humanities register
  "archaeological", "anthropological", "psychoanalytic", "phenomenology",
  "epistemological", "hermeneutical", "existentialism", "transcendentalism",
  "lexicographer", "bureaucratese", "alliterative", "allegorical",
  "chronological", "morphological", "chromatography", "crystallography",
  "enlightenment", "hellenistic", "mesopotamian",
  "sarcophagus", "trigonometric", "logarithmic", "asymptotic",
  "combinatorial", "probabilistic", "stoichiometric", "electrolysis",
  "phylogenetic", "mitochondrial", "ribonucleic",
  // Grade 8 / championship
  "chrysanthemum", "epistemology", "baccalaureate", "sesquipedalian",
  "valedictorian", "salutatorian", "matriculation", "extracurricular",
  "dissertation", "pedagogy", "syllogism", "etymology", "orthography",
  "calligraphy", "stratigraphy", "paleontology", "entomology", "ornithology",
  "ichthyology", "epidemiology", "meteorology", "cosmology",
  "phonology", "morphology", "lexicography", "onomastics", "hermeneutics",
  "dialectic", "rhetorician", "polymath", "autodidact", "erudition",
  "pterodactyl", "archaeopteryx", "deoxyribonucleic", "photolithography",
  "electromagnetism", "thermodynamics", "stoichiometry", "chiaroscuro",
  "bildungsroman", "denouement", "synecdoche", "onomatopoeic", "catachresis"
];

/* ============================================================================
   MEDICAL — one of the best late-game categories in the game, because clinical
   Greek and Latin are built out of exactly the graphemes English hides
   (pn-, ph-, -rrh-, ps-, chth-). Graded on spelling, not on how technical the
   concept sounds: `defibrillator` is longer than `phlegm` and far easier.
   ============================================================================ */
const MEDICAL = [
  // Grade 5
  "medicine", "hygiene", "vitamin", "ambulance", "thermometer", "bandage",
  "clinic", "patient", "nutrition", "exercise", "allergy", "asthma",
  "muscle", "skeleton", "nerve", "artery", "digestion", "circulation",
  "temperature", "prescription", "pharmacy", "surgery", "dentist", "checkup",
  // Grade 6
  "infection", "antibiotic", "diagnosis", "respiratory", "vaccination",
  "bacteria", "virus", "immune", "immunity", "antibody", "symptom",
  "syndrome", "therapy", "fracture", "concussion", "inflammation", "abscess",
  "appendicitis", "tonsillitis", "bronchitis", "arthritis", "dermatitis",
  "laryngitis", "meningitis", "hepatitis", "sinusitis", "gastritis",
  "migraine", "nausea", "vertigo", "insomnia", "anemia", "diabetes",
  "metabolism", "dehydration", "malnutrition", "epidemic", "pandemic",
  "contagious", "infectious", "chronic", "acute", "benign", "malignant",
  // Grade 7
  "pneumonia", "hemorrhage", "anesthesia", "stethoscope", "quarantine",
  "diaphragm", "esophagus", "epiglottis", "cerebellum", "cerebral",
  "myocardium", "cardiologist", "pediatrician", "physician", "orthopedic",
  "radiology", "oncology", "neurology", "psychiatry", "pathology",
  "prognosis", "biopsy", "catheter", "tourniquet", "sutures", "ligament",
  "cartilage", "tendon", "vertebrae", "pancreas", "duodenum", "jaundice",
  "aneurysm", "embolism", "thrombosis", "hemoglobin", "leukemia", "phlegm",
  "hypochondriac", "hypertension", "hypothermia", "anticoagulant",
  "subcutaneous", "intravenous", "intramuscular", "auscultation",
  "defibrillator", "antihistamine", "corticosteroid", "immunization",
  // Grade 8 / championship
  "ophthalmologist", "sphygmomanometer", "electroencephalogram",
  "gastroenterologist", "otorhinolaryngology", "anesthesiologist",
  "staphylococcus", "streptococcus", "immunodeficiency", "borborygmus",
  "electrocardiogram", "echocardiography", "esophagogastric",
  "pharmacokinetics", "epidemiological", "histopathology", "phlebotomist",
  "venipuncture", "onychomycosis", "cholecystectomy", "appendectomy",
  "tracheostomy", "laparoscopy", "endoscopy", "arthroscopy", "rhinoplasty",
  "blepharitis", "conjunctivitis", "diverticulitis", "fibromyalgia",
  "narcolepsy", "psoriasis", "eczema", "erythema", "petechiae",
  "pneumothorax", "hydrocephalus", "myasthenia", "dysphagia", "aphasia",
  "ischemia", "sepsis", "cyanosis", "necrosis", "sclerosis", "cirrhosis",
  "diphtheria", "pertussis", "rubella", "scoliosis",
  // Grade 7-8 continued — where clinical Greek stops being polite
"thrombocytopenia", "leukocytosis", "lymphadenopathy",
  "osteomyelitis", "endocarditis", "pericarditis", "myocarditis",
  "glomerulonephritis", "pyelonephritis", "cholecystitis", "pancreatitis",
  "diverticulosis", "atherosclerosis", "arteriosclerosis", "osteoporosis",
  "fibrillation", "tachycardia", "bradycardia", "arrhythmia",
  "anaphylaxis", "prophylaxis", "chemotherapy", "radiotherapy",
  "physiotherapy", "hydrotherapy", "ophthalmology", "otolaryngology",
  "rheumatology", "endocrinology", "gastroenterology", "neurosurgery",
  "hysterectomy", "tonsillectomy", "laryngoscopy", "bronchoscopy",
  "sigmoidoscopy", "echocardiogram", "thrombophlebitis", "hemorrhoid",
  "dysmenorrhea", "amenorrhea", "rhinorrhea", "seborrhea", 
"pemphigus", "urticaria", "erythematous", "cirrhotic", "prognostic"
];

/* ============================================================================
   ANIMALS — obscure does not mean difficult. A `numbat` is rare and spelled
   exactly as it sounds; a `dachshund` is a household pet and a nightmare.
   ============================================================================ */
const ANIMALS = [
  // Grade 5 — already worth spelling: doubles, soft g, silent u, -oise
  "giraffe", "squirrel", "penguin", "tortoise", "porpoise", "hedgehog",
  "chameleon", "porcupine", "caterpillar", "butterfly", "dragonfly",
  "grasshopper", "crocodile", "alligator", "salamander", "tarantula",
  "wolverine", "armadillo", "barracuda", "chinchilla", "antelope",
  "cormorant", "albatross", "kingfisher", "nightingale", "woodpecker",
  "chimpanzee", "rattlesnake", "copperhead", "cottonmouth", "sidewinder",
  "millipede", "centipede", "silverfish", "damselfly", "swordfish",
  // Grade 6
  "rhinoceros", "orangutan", "hippopotamus", "pheasant", "mongoose",
  "platypus", "aardvark", "gazelle", "capybara", "narwhal", "cockatiel",
  "budgerigar", "cockatoo", "kookaburra", "bowerbird", "lyrebird",
  "anaconda", "basilisk", "iguana", "tuatara", "gharial", "caiman",
  "greyhound", "bloodhound", "malamute", "pekingese", "pomeranian",
  "rottweiler", "newfoundland", "dalmatian", "labrador", "retriever",
  "amphibian", "marsupial", "arachnid", "nocturnal", "carnivorous",
  "herbivorous", "omnivorous", "amphibious", "arboreal", "crustacean",
  "invertebrate", "trilobite", "ammonite", "nautilus", "anemone",
  // Grade 7 — the household pets nobody can spell, plus real zoology
  "chihuahua", "dachshund", "weimaraner", "schnauzer", "affenpinscher",
  "schipperke", "keeshond", "leonberger", "papillon", "borzoi", "saluki",
  "cephalopod", "ptarmigan", "wildebeest", "chrysalis", "metamorphosis",
  "camouflage", "pterodactyl", "tyrannosaurus", "brachiosaurus",
  "ichthyosaur", "plesiosaur", "gyrfalcon", "guillemot", "phalarope",
  "capercaillie", "chaffinch", "wheatear", "ichneumon", "psittacine",
  "cetacean", "pinniped", "gastropod", "echinoderm", "tardigrade",
  "nudibranch", "zooplankton", "protozoan", "paramecium", "cicada",
  // Grade 8 / championship
  "coelacanth", "archaeopteryx", "bioluminescence", "chiroptera",
  "lepidoptera", "hymenoptera", "coleoptera", "platyhelminth",
  "onychophoran", "ctenophore", "cnidarian", "ichthyology",
  "ornithology", "herpetology", "entomology", "chrysomelid",
  "hippopotami", "rhinoceroses", "xenopus", "chrysopa", "phasmid",
  "syrphid", "chalcid", "ophiuroid", "brachiopod", "cephalochordate",
  "myrmecophagous", "insectivorous", "piscivorous", "frugivorous",
  // Grade 7-8 continued — palaeontology and the phyla
  "ichthyosaurus", "plesiosaurus", "velociraptor", "brontosaurus",
  "stegosaurus", "triceratops", "diplodocus", "allosaurus",
  "ankylosaurus", "parasaurolophus", "pachycephalosaur",
  "hemichordate", "urochordate", "holothurian",
  "bryozoan", "poriferan", "nematode", "oligochaete", "polychaete",
  "chelicerate", "myriapod", "ephemeropteran", "hymenopteran",
  "neuropteran", "lepidopteran", "coleopteran", "orthopteran",
  "perissodactyl", "artiodactyl", "monotreme", "xenarthran",
  "crocodilian", "chelonian", "amphisbaenian", "caecilian"
];

/* ============================================================================
   FOOD — the best orthographic traps in any category, because international
   food vocabulary carries French, Italian, Greek, Japanese and Korean spelling
   conventions straight into English with no adaptation at all.
   ============================================================================ */
const FOOD = [
  // Grade 5
  "spaghetti", "broccoli", "avocado", "cinnamon", "tortilla", "vanilla",
  "pretzel", "lasagna", "pepperoni", "cucumber", "asparagus",
  "cauliflower", "artichoke", "raspberry", "blueberry", "strawberry",
  "pineapple", "cantaloupe", "grapefruit", "marshmallow", "chocolate",
  "casserole", "macaroni", "vegetable", "spinach", "zucchini", "molasses",
  "vinegar", "mustard", "cabbage", "lettuce", "rhubarb", "apricot",
  // Grade 6
  "croissant", "baguette", "meringue", "mayonnaise", "mozzarella",
  "guacamole", "quesadilla", "cappuccino", "espresso", "macchiato",
  "barbecue", "pistachio", "licorice", "tiramisu", "cannelloni",
  "linguine", "rigatoni", "risotto", "minestrone", "focaccia",
  "ciabatta", "provolone", "gorgonzola", "mascarpone", "sauerkraut",
  "jambalaya", "chimichurri", "tabbouleh", "souvlaki", "vermicelli",
  "cannoli", "biscotti", "amaretto", "limoncello", "bratwurst",
  "strudel", "marzipan", "nougat", "praline", "brittle",
  // Grade 7
  "fettuccine", "prosciutto", "bruschetta", "gnocchi", "charcuterie",
  "ratatouille", "gazpacho", "paella", "quinoa", "edamame", "bibimbap",
  "gochujang", "sriracha", "yakitori", "hollandaise", "bearnaise",
  "vinaigrette", "remoulade", "beignet", "profiterole", "clafoutis",
  "madeleine", "financier", "escargot", "cassoulet", "bouillon",
  "consomme", "mirepoix", "picadillo", "empanada", "chicharron",
  "chilaquiles", "horchata", "pumpernickel", "spaetzle", "smorgasbord",
  "bechamel", "tapenade", "rillettes", "andouille", "boudin",
  // Grade 8 / championship
  "vichyssoise", "bouillabaisse", "croquembouche", "bourguignon",
  "millefeuille", "pappardelle", "orecchiette", "cacciatore",
  "puttanesca", "carbonara", "amatriciana", "saltimbocca", "carpaccio",
  "stracciatella", "panettone", "sfogliatella", "zabaglione",
  "soppressata", "guanciale", "pancetta", "bresaola", "mortadella",
  "choucroute", "andouillette", "coquilles", "espagnole", "gougeres",
  "chaussons", "roquefort", "camembert", "gruyere", "emmentaler",
  "wienerschnitzel", "kaiserschmarrn", "sachertorte", "pfeffernusse",
  "worcestershire", "schnitzel", "paupiette",
  "caciocavallo", "stracchino", "scamorza", "taleggio", "bocconcini",
  "culatello", "finocchiona", "spanakopita", "avgolemono", "moussaka",
  "galaktoboureko", "loukoumades", "gugelhupf", "lebkuchen",
  "streuselkuchen", "bienenstich", "knackebrod", "gravlax",
  "chateaubriand", "tournedos", "quenelles", "brandade", "piperade",
  "escabeche", "cochinita", "kielbasa", "pierogi", "golabki"
];

/* ============================================================================
   TECH — technology words judged on spelling, not on jargon familiarity.
   `pixel` and `laptop` are not competitive words at any tier.
   ============================================================================ */
const TECH = [
  // Grade 5
  "microphone", "keyboard", "monitor", "software", "hardware", "download",
  "firewall", "gigabyte", "terabyte", "username", "password", "wireless",
  "bluetooth", "ethernet", "headphones", "processor", "resolution",
  "graphics", "console", "battery", "charger", "circuit", "digital",
  "internet", "network", "computer", "printer", "scanner", "database",
  // Grade 6
  "algorithm", "peripheral", "encryption", "motherboard", "spreadsheet",
  "compression", "simulation", "animation", "bandwidth", "latency",
  "firmware", "subroutine", "telemetry", "biometrics", "hologram",
  "semiconductor", "cybersecurity", "multiplayer", "gigahertz",
  "cryptocurrency", "authentication", "authorization", "virtualization",
  "configuration", "optimization", "initialization", "synchronization",
  "interoperability", "accessibility", "availability", "scalability",
  // Grade 7
  "asynchronous", "polymorphism", "concurrency", "idempotent", "heuristic",
  "pseudocode", "obfuscation", "middleware", "quaternion", "deprecation",
  "orchestration", "microservices", "containerization", "accelerometer",
  "nanotechnology", "cryptography", "steganography", "photolithography",
  "lithography", "photovoltaic", "piezoelectric", "superconductor",
  "electromagnetic", "electromechanical", "thermoelectric", "cybernetics",
  "bioinformatics", "neuromorphic", "quantum", "qubit", "entanglement",
  "recursion", "memoization", "serialization", "deserialization",
  "instantiation", "abstraction", "encapsulation", "inheritance",
  // Grade 8 / championship
  "kubernetes", "sesquipedalian", "isomorphism", "homomorphic",
  "cryptanalysis", "steganographic", "polymorphic", "heteroscedastic",
  "stochastic", "eigenvector", "eigenvalue", "convolutional", "perceptron",
  "backpropagation", "regularization", "hyperparameter", "quantization",
  "photoreceptor", "magnetoresistance", "spintronics", "metamaterial",
  "nanolithography", "chemiluminescence", "piezoresistive", "triboelectric",
  "thermoluminescence", "interferometry", "spectrophotometry",
  "chromatography", "crystallography", "holography", "telemetric",
  "magnetohydrodynamics", "electroluminescent", "chemiluminescent",
  "parallelization", "eigendecomposition", "orthonormalization",
  "diagonalization", "denormalization", 
"photolithographic", "crystallographic", "chromatographic",
  "magnetoresistive", "piezoelectricity", "superconductivity",
  "phosphorescence", "fluorescence", "incandescence", "photoreceptive",
  "autoregressive", "maintainability", "observability",
  "extensibility", "asynchronicity", "idempotency", "vectorization",
  "deobfuscation", "polyalphabetic", "optoelectronic", "ferroelectric"
];

/* ============================================================================
   GAMING — recognizably about games, still graded on spelling. `loot`, `boss`,
   `mana`, `lag` and `ping` are free turns and are gone from competitive play.
   ============================================================================ */
const GAMING = [
  // Grade 5
  "achievement", "checkpoint", "inventory", "tutorial", "campaign",
  "cooldown", "controller", "character", "adventure", "explore",
  "collect", "upgrade", "unlockable", "difficulty", "graphics",
  "respawn", "speedrun", "sandbox", "minimap", "powerup", "cutscene",
  // Grade 6
  "collectible", "multiplayer", "leaderboard", "matchmaking", "projectile",
  "walkthrough", "permadeath", "roguelike", "procedural", "juggernaut",
  "immersion", "spectator", "tournament", "mechanics", "franchise",
  "teleporter", "expansion", "strategy", "simulation", "platformer",
  "emulator", "modding", "keybind", "hitbox", "esports", "critical",
  "objective", "customization", "accessibility",
  // Grade 7
  "miscellaneous", "asymmetrical", "completionist", "synchronization",
  "metroidvania", "machinima", "isometric", "rasterization", "ludology",
  "novelization", "cinematics", "theorycrafting", "ludonarrative",
  "diegetic", "itemization", "roguelite", "procedurally", "algorithmic",
  "deterministic", "nondeterministic", "interpolation", "extrapolation",
  "tessellation", "anisotropic", "antialiasing", "occlusion", "shader",
  "vertex", "polygon", "voxel", "sprite", "parallax", "silhouette",
  // Grade 8 / championship
  "photogrammetry", "subsurface", "radiosity", "raytracing", "rasterizer",
  "quaternion", "kinematics", "ragdoll", "physicalization", "haptic",
  "stereoscopic", "chromatic", "aberration", "reverberation", "spatialization",
  "asynchronously", "deterministically", "interpolated", "extrapolated",
  "microtransaction", "metagame", "asymmetry", "counterplay",
  "telemetry", "denouement", "protagonist", "antagonist",
  // Grade 7-8 continued — gaming vocabulary that is genuinely nasty to spell
  "invulnerability", "reconnaissance", "cinematographic", 
"surreptitious", "labyrinthine", "algorithmically",
  "annihilation", "regeneration", "resurrection",
  "teleportation", "choreographed", "hierarchical", "bureaucratic",
  "esoteric", "byzantine", "pyrrhic", "monetization", "prioritized",
  "characterization", "differentiation", "experimentation",
  "interchangeable", "personification", "indistinguishable",
  "irreversibility", "reconfigurable", "unquestionably"
];

/* ============================================================================
   NAMES — difficulty is spelling unpredictability, never length. Every entry
   is checked against how browser TTS actually says it: a name the voice
   mangles is not a hard word, it is an unwinnable one.
   ============================================================================ */
const NAMES = [
  // Grade 5 — the sound tells you most of the spelling
  "emma", "grace", "stella", "hazel", "alice", "felix", "oscar", "henry",
  "julia", "laura", "clara", "simon", "mason", "lucas", "sarah", "rosie",
  "iris", "nina", "adam", "nora", "rose", "jack", "olivia", "sophia",
  "isabella", "charlotte", "amelia", "harper", "oliver", "chloe",
  "benjamin", "sebastian", "theodore", "nathaniel", "jonathan", "gabriel",
  "elizabeth", "katherine", "victoria", "natalie", "madeline", "penelope",
  "alexander", "christopher", "nicholas", "zachary", "dominic", "vincent",
  "eleanor", "vivian", "meredith", "gregory", "harrison", "scarlett",
  // Grade 6
  "genevieve", "guinevere", "anastasia", "evangeline", "seraphina",
  "cassandra", "alexandra", "maximilian", "montgomery", "sebastiano",
  "isadora", "octavia", "cordelia", "ophelia", "rosalind", "peregrine",
  "thaddeus", "demetrius", "theodosia", "casimir", "leopold", "florence",
  "beatrice", "clementine", "wilhelmina", "augustine", "constantine",
  "marguerite", "josephine", "philippa", "veronica", "cecilia", "priscilla",
  // Grade 7
  "bartholomew", "persephone", "hermione", "aloysius", "beauregard",
  "ignatius", "archimedes", "euphemia", "montague", "melchior",
  "balthazar", "cornelius", "llewellyn", "ambrose", "percival",
  "cuthbert", "ebenezer", "reginald", "algernon", "barnabas",
  "athanasius", "bartholomea", "clementina", "hyacinth", "hieronymus",
  "giuseppe", "giovanni", "francesca", "alessandro", "chiara",
  "siobhan", "niamh", "aoife", "caoimhe", "eoghan", "padraig",
  // Grade 8 / championship
  "zbigniew", "przemyslaw", "wojciech", "krzysztof", "grzegorz",
  "scheherazade", "nebuchadnezzar", "tutankhamun", "melchizedek",
  "artaxerxes", "hatshepsut", "ashurbanipal", "quetzalcoatl",
  "mnemosyne", "clytemnestra", "iphigenia", "andromache", "polyxena",
  "thucydides", "aristophanes", "praxiteles", "xenophanes",
  "bartholomeus", "wolfgangus", "rachmaninoff", "tchaikovsky",
  "mussorgsky", "shostakovich", "szymanowski", "paderewski"
];

/* ============================================================================
   OVERWATCH — the pack keeps its personality and gains a real curve. Hero
   first names are fun and trivially spelled, so they stay Easy; surnames,
   ability terminology, map names and lore carry the upper tiers.

   Only single-token forms are used. "Circuit Royal" cannot be squashed into
   `circuitroyal` — TTS reads the mash as one nonsense word and the player has
   no way to know where the space went.
   ============================================================================ */
/* Two halves, scored differently — see PROPER_PACKS above. Hero and map
   names get the proper-noun premium; the ability/mode vocabulary is ordinary
   English and is graded as such. */
const OVERWATCH_NAMES = [
  // Grade 5 — hero handles, short and phonetic
  "tracer", "reaper", "sombra", "orisa", "moira", "sigma", "hanzo",
  "genji", "zarya", "pharah", "mauga", "roadhog", "winston", "bastion",
  "junkrat", "cassidy", "sojourn", "kiriko", "illari", "juno", "freja",
  // Grade 6-7 — surnames and the longer heroes
  "widowmaker", "zenyatta", "baptiste", "brigitte", "torbjorn", "symmetra",
  "lifeweaver", "reinhardt", "ramattra", "amelie", "gerard", "angela",
  "fareeha", "oxton", "wilhelm", "lindholm", "amari", "siebren",
  "morrison", "ziegler", "zaryanova", "ogundimu", "colomar", "lacroix",
  "shimada", "vishkar", "volskaya", "shambali", "petras", "lucheng",
  // Grade 7-8 — the maps, which is where the pack gets genuinely nasty
  "eichenwalde", "junkenstein", "adlersbrunn", "blizzardworld",
  "necropolis", "gibraltar", "numbani", "rialto", "ilios", "lijiang",
  "suravasa", "runasapi", "esperanca", "malevento", "guillard",
  "paraiso", "ecopoint", "hollywood", "dorado", "havana", "oasis"
];
const OVERWATCH_TERMS = [
  // Grade 5-6 — the vocabulary of a match
  "healer", "sniper", "hitscan", "payload", "respawn", "objective",
  "ultimate", "cooldown", "deflect", "barrier", "overtime", "capture",
  "flashbang", "ricochet", "projectile", "positioning", "crossfire",
  "competitive", "elimination", "suppression", "regeneration",
  // Grade 7-8 — ability and lore terminology that earns its shelf
  "annihilation", "resurrection", "translocator", "reconnaissance",
  "immortality", "invulnerability", "counterattack", "deflection",
  "counterintelligence", "reconfiguration", "decontamination",
  "recalibration", "immobilization", "electromagnetism",
  "synchronization", "configuration", "amplification", "transcendence",
  "earthshatter", "dragonblade", "supercharger", "bombardment",
  "reinforcement", "entrenchment", "encirclement", "fortification",
  "triangulation", "stabilization", "neutralization", "disintegration",
  "omnidirectional", "decommissioned", "countermeasure",
  "characterization", "crystallization", "rehabilitation",
  "extraterrestrial", "unquestionably", "irreversibility"
];

/* ============================================================================
   POKEMON — exact canonical spellings only. Rarity is not difficulty:
   a legendary with a simple name is still an easy word.
   ============================================================================ */
const POKEMON = [
  // Grade 5
  "pikachu", "eevee", "ditto", "snorlax", "squirtle", "bulbasaur",
  "charmander", "meowth", "magikarp", "machop", "geodude", "vulpix",
  "poliwag", "zubat", "lapras", "mewtwo", "togepi", "pidgey", "rattata",
  "caterpie", "weedle", "sandshrew", "growlithe", "tentacool", "krabby",
  // Grade 6
  "jigglypuff", "psyduck", "gyarados", "dragonite", "charizard",
  "blastoise", "venusaur", "butterfree", "nidoking", "clefairy",
  "wigglytuff", "ninetales", "arcanine", "alakazam", "machamp",
  "rapidash", "hitmonlee", "hitmonchan", "chansey", "scyther",
  "vaporeon", "jolteon", "flareon", "cyndaquil", "totodile", "chikorita",
  // Grade 7
  "kangaskhan", "dragonair", "aerodactyl", "omanyte", "kabutops",
  "articuno", "moltres", "typhlosion", "meganium", "sudowoodo",
  "girafarig", "heracross", "houndoom", "tyranitar", "celebi",
  "suicune", "feraligatr", "chandelure", "ferrothorn", "reuniclus",
  "gothitelle", "scolipede", "galvantula", "hydreigon", "volcarona",
  // Grade 8 / championship
  "virizion", "meloetta", "decidueye", "toxtricity", "grimmsnarl",
  "copperajah", "regieleki", "regidrago", "enamorus", "quaquaval",
  "skeledirge", "meowscarada", "spiritomb", "drifblim", "bronzong",
  "empoleon", "infernape", "torterra", "staraptor", "luxray",
  "roserade", "garchomp", "lucario", "abomasnow", "weavile",
  "magnezone", "rhyperior", "electivire", "magmortar", "togekiss",
  "gliscor", "mamoswine", "porygon", "dusknoir", "froslass",
  "electabuzz", "aromatisse", "slurpuff", "trevenant",
  "gourgeist", "heliolisk", "tyrantrum", "aurorus", "bergmite",
  "noivern", "diancie", "volcanion", "wishiwashi", "mareanie",
  "toxapex", "mudsdale", "araquanid", "lickilicky", "octillery",
  "skarmory", "kingdra", "blissey", "donphan", "stantler",
  "smeargle", "mantine", "miltank", "probopass", "tangrowth",
  "crabominable", "overqwil", "cyclizar", "stonjourner", "basculegion",
  "perrserker", "polteageist", "brambleghast", "dudunsparce", "toedscruel"
];

/* ============================================================================
   ATHLETES — surname orthography, not athletic fame. `Bolt`, `Ali` and `Kobe`
   are famous and free; the upper tiers belong to the surnames that break
   English orthotactics.
   ============================================================================ */
const ATHLETES = [
  // Grade 5
  "ronaldo", "lebron", "curry", "serena", "jordan", "neymar", "durant",
  "osaka", "phelps", "biles", "beckham", "zidane", "haaland", "federer",
  "nadal", "mahomes", "ohtani", "hamilton", "jokic", "crosby", "mcdavid",
  // Grade 6
  "maradona", "modric", "alcaraz", "iverson", "griffey", "buffon",
  "gretzky", "ovechkin", "ledecky", "embiid", "medvedev", "sabalenka",
  "doncic", "tsitsipas", "kipchoge", "bradman", "coughlin", "bekele",
  "verstappen", "schumacher", "raikkonen", "hakkinen", "wawrinka",
  // Grade 7
  "djokovic", "ronaldinho", "ibrahimovic", "lewandowski", "shevchenko",
  "aubameyang", "griezmann", "muralitharan", "sangakkara", "klitschko",
  "kvitova", "swiatek", "ponting", "adlington", "bottas", "giannis",
  "mkhitaryan", "wembanyama", "antetokounmpo", "gebrselassie",
  // Grade 8 / championship
  "przybylski", "wojciechowski", "krzyzewski", "brzezinski",
  "papastathopoulos", "chalobah", "szczesny", "milinkovic",
  "grzegorz", "kuznetsova", "azarenka", "pavlyuchenkova",
  "dzsudzsak", "hrvatski", "vlahovic", "milojevic", "stankovic",
  "jokinen", "vainikolo", "ngannou", "adesanya",
  "nurmagomedov", "bhattacharya", "medvedeva",
  "shcherbakova", "wozniacki", "wisniewski", "lomachenko",
  // Tennis alone supplies a decade of orthographic pain
  "navratilova", "cocciaretto", "berrettini", "krejcikova", "rybakina",
  "anisimova", "teichmann", "granollers", "corretja", "mannarino",
  "vondrousova", "shapovalov", "aliassime", "schiavone", "davidovich",
  "vandeweghe", "muguruza", "bouzkova", "siniakova", "mcenroe",
  "ostapenko", "clijsters", "ferrero", "bruguera", "pennetta",
  "errani", "navarro", "agassi", "sampras", "hingis", "seles",
  "dimitrov", "goffin", "monfils", "bencic", "kenin", "gauff",
  "pegula", "stephens", "sinner", "thiem", "halep", "badosa"
];

/* ============================================================================
   ANIME — spelling complexity, not obscurity. Famous simple terms stay low;
   longer romanizations and franchise terminology carry the top.
   ============================================================================ */
const ANIME_NAMES = [
  // Grade 5 — the names everyone already knows how to spell
  "naruto", "sasuke", "sakura", "hinata", "vegeta", "gohan", "kakashi",
  "itachi", "boruto", "bakugo", "tanjiro", "nezuko", "gundam", "totoro",
  // Grade 6-7
  "saitama", "jiraiya", "todoroki", "inosuke", "zenitsu", "rengoku",
  "kurapika", "orochimaru", "kishimoto", "miyazaki", "shokugeki",
  "evangelion", "mononoke", "chihiro", "gintama", "haikyuu",
  "hyakkimaru", "kokushibo", "kamehameha", "gurrenlagann",
  // Grade 7-8 — long romanizations and studio/place names
  "crunchyroll", "kodansha", "shueisha", "akihabara", "shinjuku",
  "yokohama", "shinkansen", "chainsawman", "shirobako", "mushishi",
"amaterasu", "shinsengumi", "kaguyahime", "ryuunosuke", "chihayafuru",
  "battousai", "tsukuyomi", "sanosuke", "makoto", "shishiwakamaru",
  "kurotsuchi", "hitsugaya", "yoruichi", "kenpachi", "byakuya"
];
const ANIME_TERMS = [
  // Grade 5-6 — the fandom's own vocabulary
  "anime", "manga", "sensei", "ninja", "mecha", "chibi", "titan",
  "senpai", "otaku", "shonen", "kawaii", "cosplay", "hokage", "bankai",
  "berserk", "isekai", "sharingan", "rasengan", "shinigami", "akatsuki",
  "tsundere", "yandere", "bishounen", "shoujo", "seinen", "josei",
  "mangaka", "doujinshi", "tankobon", "tokusatsu", "jinchuriki",
  "hiragana", "katakana", "kabuki", "bunraku", "ikebana", "keiretsu",
  // Grade 7-8 — the English a subtitle track actually uses
  "protagonist", "antagonist", "silhouette", "reminiscence", "melancholy",
  "ephemeral", "labyrinthine", "juxtaposition", "supernatural",
  "reincarnation", "transformation", "personification", "psychological",
  "philosophical", "characterization", "cinematographic", "apocalyptic",

"surreptitious"
];

/* ============================================================================
   GEOGRAPHY — `river`, `lake`, `bay` and `hill` are not competitive words.
   The pack runs on place names and physical-geography vocabulary whose
   spelling is genuinely unpredictable from the sound.
   ============================================================================ */
const GEOGRAPHY_NAMES = [
  // Grade 5 — recognizable places whose spelling still asks something
  "brazil", "canada", "japan", "kenya", "greece", "italy", "spain",
  "austria", "ukraine", "uganda", "panama", "sahara", "danube", "zambia",
  "france", "egypt", "mexico", "ireland", "iceland", "finland", "denmark",
  "belgium", "hungary", "romania", "thailand", "malaysia", "nigeria",
  "bolivia", "ecuador", "uruguay", "paraguay", "jamaica", "havana",
  "amazon", "volga", "rhine", "seine", "australia", "argentina",
  "portugal", "germany", "norway", "sweden",
  // Grade 6
  "switzerland", "himalayas", "mississippi", "tennessee", "philippines",
  "madagascar", "ethiopia", "venezuela", "guatemala", "colombia",
  "scandinavia", "antarctica", "luxembourg", "mongolia", "kazakhstan",
  "morocco", "nicaragua", "caribbean", "netherlands", "belarus", "bulgaria",
  // Grade 7
  "massachusetts", "mediterranean", "connecticut", "albuquerque",
  "reykjavik", "dubrovnik", "marrakech", "turkmenistan", "tajikistan",
  "uzbekistan", "ljubljana", "mozambique", "zimbabwe", "seychelles",
  "mauritius", "azerbaijan", "appalachian", "carpathians", "pyrenees",
  "caucasus", "patagonia", "altiplano",
  // Grade 8 / championship
  "kyrgyzstan", "liechtenstein", "ouagadougou", "nouakchott",
  "tegucigalpa", "antananarivo", "popocatepetl", "chihuahua",
  "saskatchewan", "mississauga", "kilimanjaro", "aconcagua",
  "vatnajokull", "thessaloniki", "peloponnese", "peloponnesian",
  "bosphorus", "dardanelles", "kamchatka", "novosibirsk",
  "yekaterinburg", "vladivostok", "pyongyang", "bratislava",
  "bucharest", "podgorica", "chisinau", "yerevan", "tashkent",
  "ashgabat", "dushanbe", "bishkek", "astana", "tbilisi"
];
const GEOGRAPHY_TERMS = [
  // The physical-geography vocabulary, graded as the ordinary English it is
  "volcano", "glacier", "peninsula", "continent", "equator", "latitude",
  "longitude", "savanna", "monsoon", "tropics", "tundra", "prairie",
  "estuary", "lagoon", "geyser", "canyon", "plateau", "meridian",
  "hemisphere", "archipelago", "isthmus", "fjord", "moraine", "alluvial",
  "escarpment", "cordillera", "topography", "cartography", "orographic",
  "geomorphology", "archipelagic", "sedimentary", "metamorphic",
  "tectonic", "subduction", "orogeny", "watershed", "confluence",
  "tributary", "floodplain", "permafrost", "desertification",
  "eutrophication", "biogeography", "physiography", "hydrology",
  "oceanography", "climatology", "glaciology", "seismology"
];

/* ============================================================================
   SPANISH — a fair, equivalent curve rather than a translated English one.

   Spanish orthography is close to phonetic, so the English grade model would
   flatten this pack into one shelf. lib/word-difficulty.js scores it on the
   ambiguities that actually exist in Spanish — silent h, b/v, c/s/z, j/g,
   ll/y, gue/gui, que/qui, rr — plus the morphological length long Spanish
   words accumulate.

   Accents are DISPLAYED and SPOKEN correctly but never required: server.js
   folds diacritics on both sides, so `medico` is graded correct for `médico`.
   ============================================================================ */
const SPANISH = [
  // easy core
  "escuela", "ventana", "zapato", "hermano", "cocina", "familia",
  "trabajo", "ciudad", "semana", "tiempo", "dinero", "pescado",
  "naranja", "manzana", "caballo", "abuela", "mochila", "queso",
  "huevo", "jueves", "iglesia", "gracias", "camisa", "pelota",
  "muñeca", "guitarra", "cuchara", "cuchillo", "hermana", "invierno",
  // normal
  "mariposa", "estrella", "cerveza", "bienvenido", "biblioteca",
  "aeropuerto", "computadora", "desayuno", "universidad", "restaurante",
  "escritorio", "enfermedad", "cocodrilo", "matemáticas", "geografía",
  "literatura", "arquitectura", "tecnología", "electricidad",
  "temperatura", "información", "organización", "vocabulario",
  "ferrocarril", "mantequilla", "zanahoria", "refrigerador",
  "murciélago", "ayuntamiento", "cumpleaños", "guardarropa",
  // hard
  "extraordinario", "imprescindible", "escalofriante", "aproximadamente",
  "inolvidable", "establecimiento", "correspondencia", "electrodoméstico",
  "paralelogramo", "intercambiable", "responsabilidad", "contaminación",
  "investigación", "construcción", "comportamiento", "agradecimiento",
  "independencia", "acontecimiento", "administración", "aprovechamiento",
  "circunstancia", "conocimiento", "consecuencia", "entretenimiento",
  "funcionamiento", "infraestructura", "inmediatamente", "interpretación",
  "multitudinario", "nacionalidad", "desenvolvimiento", "reconocimiento",
  // evil
  "desafortunadamente", "otorrinolaringología", "electroencefalograma",
  "esternocleidomastoideo", "anticonstitucional", "desconsideradamente",
  "incomprensiblemente", "hispanoamericanos", "contrarrevolución",
  "internacionalización", "descentralización",
  "institucionalización", "constitucionalidad", "responsabilidades",
  "electrodomésticos", "interdisciplinario", "sobresalientemente",
  /* The upper shelves: rr and ll against single r and l, the silent u of
     gue/gui (and the diaeresis that undoes it), the j/g and c/s/z collisions,
     stacked on long derivational morphology. Accents are shown and spoken but
     never required — server.js folds them on both sides. */
  "guerrillero", "desarrollador", "arrepentimiento", "aborrecimiento",
  "ahorrativo", "zarigüeya", "vergüenza", "antigüedad", "lingüística",
  "bilingüismo", "ferrocarrilera", "enriquecimiento", 
"embellecimiento", "resquebrajadura", "higienización", "jerarquización",
  "esquematización", "desvergonzadamente", "exhaustivamente",
  "hierbabuena", "almohada", "aguacero", "desarrollo", "cigüeña",
  "deshilachado", "desagradecido", "orgullosamente", "inconquistable",
  "otorrinolaringólogo", "aprovechamientos", "arrepentimientos",
"desagradecimiento", "sobrecogedoramente",
  "inconstitucional", "ferrocarrilero", "desencadenamiento",
  "ahorrativamente", "higienizaciones", "jerarquizaciones",
  "esquematizaciones", "guerrilleros", "desarrolladores",
  "aguerridamente", "exhaustividad", "exhortaciones",
  "zarigüeyas", "averiguaciones", "antigüedades", "cigüeñales"
];

/* ============================================================================
   MEME — playful subject matter, honest spelling difficulty. A word is not
   Hard because it is niche internet slang; `rizz` is four letters and free
   at every tier. Nothing here is unguessable from hearing it.
   ============================================================================ */
const MEME = [
  // easy core
  "unhinged", "gaslight", "doomscroll", "streamer", "hashtag",
  "trending", "podcast", "subtweet", "lurker", "mainstream",
  "glitch", "aesthetic", "monetize", "influencer", "clickbait",
  "livestream", "screenshot", "compilation", "unsubscribe",
  "flabbergasting", "engagement", "subscription", "apocalyptic",
  "melancholy", "sponsorship", "collaborative", "merchandise",
  "unfollowed", "reposting", "trollish", "sarcastic", "obnoxious",
  "ridiculous", "hilarious", "outrageous", "delightful", "questionable",
  "unbelievable", "irresistible", "impressionable", "relatable",
  // normal
  "shenanigans", "bamboozled", "copypasta", "parasocial", "brainrot",
  "notification", "verification", 
"misinformation", "shadowban", "tomfoolery", "malarkey", "kerfuffle",
  "algorithmic", "recommendation", "authenticity", "controversy",
  "collaboration", "demonetized",
  // hard
  "discombobulated", "flabbergasted", "cattywampus", "lollygagging",
  "widdershins", "brouhaha", "hullabaloo", "persnickety",
  "gobbledygook", "balderdash", "codswallop", "rigmarole",
  "hootenanny", "whippersnapper", "skulduggery", "gallivanting",
  "absquatulate", "snollygoster", "bumfuzzled", "collywobbles",
  /* evil — the internet's own borrowings. German compounds are fair game
     because they are recognizable, spoken cleanly by TTS, and genuinely
     nasty to spell; a made-up slang string nobody can infer from speech is
     not hard, it is broken, and none of those are here. */
  "schadenfreude", "doppelganger", "weltschmerz", "wanderlust",
  "zeitgeist", "poltergeist", "gesundheit", "kindergarten",
  "onomatopoeia", "sesquipedalian", "antidisestablish", "bureaucratese",
  "circumlocution", "grandiloquence", "pretentiousness", "sanctimonious",
  "quintessential", "unprecedented", "juxtaposition", "serendipitous",
  "poppycock", "aesthetically",
  "algorithmically", "disinformation", "unironically", "obsessively",
  "pseudointellectual", "indistinguishable", "irreversibility",
  "onomatopoeically", "surreptitiously", "sesquipedalianism",
  "unpronounceable", "incontrovertible", "incomprehensible",
  "unceremoniously", "counterproductive",
  "disproportionate", "persnicketiness", "bamboozlement",
  "conspiratorial", "monetization", 
"cryptocurrency", "commodification", "romanticization",
  "rationalization", "demonetization", "parasocially",
  "catastrophizing", "gentrification", "authentication",
  "sensationalism", "procrastination", "influencership", "doomscrolling"
];

/* ============================================================================
   ASSEMBLY

   One curated list per category in, five derived shelves out. Every word is
   scored once, deduped within its category, and dropped if it cannot survive
   being spoken. The shelf a word lands on is a FUNCTION of the word — which
   is why the same word can never appear on two shelves of one category.

   A pool is either a flat array, or `{ names, words }` for the mixed packs
   whose two halves are graded on different curves (see PROPER_PACKS).
   ============================================================================ */
/* The distiller works from the legacy bank and cannot see the curated block
   above (that would be circular), so the two overlap by a couple of hundred
   words. The curated entry wins: it is the one a human placed on purpose. */
const NORMAL_CURATED = new Set(NORMAL_TRICKY);

const POOLS = {
  normal:    NORMAL_GENERAL.filter(w => !NORMAL_CURATED.has(w)).concat(NORMAL_TRICKY),
  hardwords: HARDWORDS,
  school:    SCHOOL,
  medical:   MEDICAL,
  animals:   ANIMALS,
  food:      FOOD,
  tech:      TECH,
  gaming:    GAMING,
  names:     NAMES,
  overwatch: { names: OVERWATCH_NAMES, words: OVERWATCH_TERMS },
  pokemon:   POKEMON,
  athletes:  ATHLETES,
  anime:     { names: ANIME_NAMES, words: ANIME_TERMS },
  geography: { names: GEOGRAPHY_NAMES, words: GEOGRAPHY_TERMS },
  spanish:   SPANISH,
  meme:      MEME
};

/* Every word of a category, flattened, paired with whether it is a proper
   noun. The single place that knows how to read both pool shapes. */
function entriesOf(category) {
  const pool = POOLS[category];
  if (!pool) return [];
  if (Array.isArray(pool)) {
    const proper = PROPER_PACKS.has(category);
    return pool.map(w => [w, proper]);
  }
  return (pool.names || []).map(w => [w, true])
    .concat((pool.words || []).map(w => [w, false]));
}

/** Every word in a category, ignoring the proper/common split. */
function wordsOf(category) { return entriesOf(category).map(([w]) => w); }

/* Which words of which category are proper nouns, indexed once at load.
   The picker asks this on every draw, so it cannot be a scan. */
const PROPER_INDEX = new Map();
for (const cat of Object.keys(POOLS)) {
  const set = new Set();
  for (const [w, proper] of entriesOf(cat)) if (proper) set.add(String(w).trim().toLowerCase());
  PROPER_INDEX.set(cat, set);
}

/** Scoring options for one word in one category. Pass the word — omitting it
    answers "could this pack contain proper nouns", which is a different and
    much blunter question. */
function optsFor(category, word) {
  const lang = PACK_LANG[category] || "en";
  if (word == null) {
    const set = PROPER_INDEX.get(category);
    return { proper: !!(set && set.size), lang };
  }
  const set = PROPER_INDEX.get(category);
  return { proper: !!(set && set.has(String(word).trim().toLowerCase())), lang };
}

/* THE GRADE-5 FLOOR.

   Easy does not mean kindergarten. `cat`, `all`, `age`, `car`, `book` and
   `red` are not spelling words at any tier, and a bank that contains them
   will serve them — shelf 1 is the shelf Easy draws 75% of its words from, so
   anything admitted here is something a player will actually be asked.

   Scoring below this floor means the word has no trap of any kind: no silent
   letter, no doubling decision, no unstressed vowel, nothing but a
   transcription of the sound. Those are typing tests, not spelling words.

   The floor sits a little under the Grade-5 benchmark median (26) so the
   lower half of Grade 5 still gets in — that half is what shelf 1 IS. */
const MIN_SPELLING_SCORE = 12;

/* A word earns its place only if it is spellable AND hearable. The length
   ceiling is about RECALL, not about the clock: nobody reproduces a 25-letter
   word from one hearing, so it is a coin flip with no agency rather than a
   hard word. */
function admissible(w, opts) {
  return typeof w === "string"
    && /^[\p{L}]+$/u.test(w)
    && w === w.toLowerCase()
    && w.length >= 4
    && w.length <= 20
    && !DIFF.isUnspeakable(w)
    && DIFF.scoreWord(w, opts) >= MIN_SPELLING_SCORE;
}

/* Words the floor rejected, per category. Not an error — it is the audit
   trail for "why is my word not in the game", and scripts/audit-word-bank.js
   prints it. */
const REJECTED = {};

function buildShelves() {
  const out = {};
  for (const cat of Object.keys(POOLS)) {
    const shelves = { 1: [], 2: [], 3: [], 4: [], 5: [] };
    const seen = new Set();
    const rejected = [];
    for (const raw of wordsOf(cat)) {
      const w = String(raw).trim().toLowerCase();
      if (seen.has(w)) continue;
      seen.add(w);
      const opts = optsFor(cat, w);
      if (!admissible(w, opts)) { rejected.push(w); continue; }
      shelves[DIFF.shelfFor(w, opts)].push(w);
    }
    for (const k of Object.keys(shelves)) shelves[k].sort();
    out[cat] = shelves;
    REJECTED[cat] = rejected;
  }
  return out;
}

const WORDS = buildShelves();

/** Every accepted spelling for a prompt: the word itself plus any alias. */
function acceptedAnswers(word) {
  const w = String(word || "").toLowerCase();
  return [w].concat(ANSWER_ALIASES[w] || []);
}

module.exports = {
  WORDS, POOLS, PROPER_PACKS, PACK_LANG, ANSWER_ALIASES, acceptedAnswers,
  optsFor, wordsOf, entriesOf, buildShelves, MIN_SPELLING_SCORE, REJECTED
};
