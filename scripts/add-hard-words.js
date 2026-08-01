"use strict";
/* =====================================================================
   SpellBomb — curated HARD-TO-SPELL additions (shelves 3 and 4)

   The bank was deep but not sharp: `normal` shelf 4 alone held 7,050 words
   selected for FREQUENCY RANK, i.e. obscurity — which is not the same thing
   as difficulty in a game where the word is DICTATED and you must produce the
   letters. "abaft" is obscure and trivially spelled; "bureaucracy" is common
   and brutal. Difficulty here means ORTHOGRAPHIC difficulty:

     · silent letters            rendezvous, mnemonic, subtle
     · doubled vs single         embarrass, harass, accommodate, millennium
     · -ough / -augh             thorough, draught, onslaught
     · ei / ie                   seize, weird, hierarchy, sieve
     · -cede / -ceed / -sede     supersede, proceed, precede
     · unstressed vowels         separate, definite, privilege, cemetery
     · Greek/Latin clusters      pneumonia, asphyxiate, chrysalis, xylophone
     · foreign borrowings        bourgeois, silhouette, entrepreneur

   Every entry is checked against the whole bank for duplicates, so nothing
   already present is re-added and no word lands in two categories.

   Run: node scripts/add-hard-words.js         (writes words.js in place)
        node scripts/add-hard-words.js --dry   (report only)
   ===================================================================== */
const fs = require("fs");
const path = require("path");
const { WORDS } = require("../words.js");

/* shelf 3 = "hard", shelf 4 = "brutal". Both are dictated and fair: every
   word below can be derived from its pronunciation by someone who knows it. */
const ADD = {
  normal: {
    3: `accommodate acknowledge acquaintance aggressive amateur apparent argument
        awkward beginning believe beneath bizarre broccoli calendar ceiling cemetery
        changeable colleague column committee conscience conscious consensus
        curiosity deceive definite dilemma disappoint discipline embarrass
        environment equipped exaggerate excellent existence familiar fascinate
        february foreign forty fulfil gauge genuine glamorous government grateful
        guarantee guidance harass height hierarchy humorous hygiene hypocrite
        immediate independent indispensable inoculate intelligence interrupt
        irresistible jewellery judgment knowledge leisure liaison library license
        lightning maintenance manoeuvre marriage mathematics medieval millennium
        miniature mischievous misspell necessary neighbour nuisance occasion
        occurrence omitted opponent parallel parliament pastime peculiar
        perseverance persistent personnel perspiration playwright possession
        potatoes practically preferred prejudice privilege probably profession
        pronunciation publicly pursue questionnaire receipt recommend reference
        relevant religious repetition restaurant rhythm ridiculous sacrifice
        scissors secretary separate sergeant severely similar sincerely
        soliloquy souvenir specimen strength succeed sufficient supersede
        surprise surveillance susceptible temperature threshold tomorrow tongue
        tournament tragedy transferred truly twelfth tyranny unnecessary until
        vacuum vegetable vehicle vicious village villain weird whether wilful
        withhold woollen yacht`,
    4: `abscess accessory acquiesce aficionado amateurish anaesthetic anonymous
        apocalypse apostrophe archaeology asphyxiate assassinate atrocious
        auxiliary bellwether bourgeois bureaucracy caffeine camaraderie
        cappuccino catastrophe chauffeur chiffon chrysalis clandestine
        colloquial commemorate concierge connoisseur conscientious
        consciousness corollary crescendo cylindrical dachshund debacle
        desiccate diaphragm dilettante diphtheria draughtsman ecstasy
        effervescent eloquence entrepreneur epitome equilibrium esoteric
        espresso exacerbate exhilarate exorbitant facsimile fluorescent
        forfeiture fuchsia gauche genealogy gnarled grandiose gregarious
        handkerchief harangue hemorrhage hiccough idiosyncrasy imbroglio
        impeccable inconceivable indict ineffable innocuous inoculation
        insouciant interlocutor irascible juxtapose kaleidoscope labyrinth
        laryngitis liaise lieutenant limousine liquefy macabre maelstrom
        magnanimous malfeasance mayonnaise mediocre memento mnemonic
        monotonous naive nauseous nemesis nonchalant obeisance obsequious
        occurred onomatopoeia ophthalmology paradigm paraphernalia pastiche
        pejorative penicillin perfunctory perseverant pharaoh phenomenon
        philately phlegm picturesque piquant plagiarism playwrighting
        pneumonia poignant precocious prerogative prestigious presumptuous
        prophecy proprietary protuberance pseudonym psychiatry ptarmigan
        quandary quintessential rambunctious rapport raucous reconnaissance
        recuperate rendezvous renaissance repertoire rescind resuscitate
        reverie rhapsody rhetorical rhinoceros sacrilegious sarcophagus
        scintillate schadenfreude schism seismograph sepulchre serendipity
        sieve silhouette simultaneous sobriquet solstice somnolent sophomore
        soporific spontaneity subpoena subtlety succinct superfluous
        surreptitious sycophant symmetrical synchronous synonymous tableau
        temperamental tenacious threshing titillate tourniquet transcendent
        treacherous trousseau ubiquitous unwieldy usurp vacillate vehemently
        veterinarian vichyssoise vignette vulnerable weightlessness
        whimsical xylophone zealous zephyr zucchini`
  },
  hardwords: {
    3: `abhorrent abstemious acquittal adjudicate aggrandise ambidextrous
        anachronism antediluvian aplomb apposite arduous ascertain assiduous
        belligerent benevolent cacophony capitulate circumlocution coalesce
        cognisant complaisant conflagration congenial contentious
        countenance culpable dearth debilitate decorum deleterious demagogue
        deprecate desultory diffident dilapidated disparate dissemble
        ebullient eclectic effrontery egregious elucidate emollient
        enervate ephemeral equanimity erudite evanescent exculpate`,
    4: `abnegation abstruse accoutrement acerbic acrimonious adumbrate
        aggiornamento alacrity anathema antipathy apocryphal apotheosis
        approbation arriviste assuage bacchanal bellicose bowdlerise
        cadaverous callipygian castigate chicanery circumnavigate
        concomitant contumacious defenestration deleteriousness denouement
        dessicated diaphanous dichotomy disingenuous doppelganger
        ebullience effulgent epistolary equivocate eschatology
        exiguous expatiate extemporaneous fastidious feckless fiduciary
        flibbertigibbet fortuitous fractious garrulous grandiloquent
        hagiography hegemony heterogeneous hubris ignominious
        impecunious importunate inchoate incontrovertible ineluctable
        inimitable insuperable intransigent inveigle jejune lachrymose
        legerdemain licentious loquacious lugubrious machination
        malapropism mellifluous mendacious meretricious minuscule
        misanthrope multifarious nugatory obfuscate obstreperous
        pellucid perspicacious pertinacious phantasmagoria pithy
        pragmatic prevaricate probity proselytise pusillanimous
        quiescent quixotic recalcitrant recondite refulgent
        remonstrate reprobate rescission salubrious sanguine
        saturnine sedulous sesquipedalian soubriquet stentorian
        supercilious surfeit sycophantic tautology temerity
        tergiversate torpor truculent turpitude umbrage
        unctuous vainglorious verisimilitude vicissitude
        vituperative voluble zeitgeist`
  },
  medical: {
    3: `abscessed anaemia anaesthesia aneurysm antibiotic antibody arrhythmia
        arthritis asthma bronchitis cartilage cholesterol chronic circulatory
        conjunctivitis contagious defibrillator dermatology diabetes diagnosis
        dialysis diarrhoea dislocation eczema epidural fracture gastritis
        glaucoma haemoglobin immunity inflammation intravenous jaundice
        laceration ligament malignant meningitis metabolism migraine`,
    4: `anaphylaxis angioplasty appendicitis arteriosclerosis auscultation
        bradycardia cardiomyopathy cerebrospinal chemotherapy cholecystectomy
        conjunctiva corticosteroid cyanosis dysphagia electrocardiogram
        encephalitis endocrinology epidemiology erythrocyte fibromyalgia
        gastroenteritis glomerulonephritis haemorrhage histopathology
        hypertension hypoglycaemia idiopathic immunodeficiency laparoscopy
        laryngoscope leukaemia lymphocyte mastectomy myocardial
        nasopharyngeal nephrology neuralgia oesophagus oncology
        osteoporosis otolaryngology palliative pancreatitis pathogenesis
        pericarditis peritonitis pharmaceutical phlebotomy physiotherapy
        pneumothorax prophylaxis pulmonary radiography rheumatology
        septicaemia sphygmomanometer staphylococcus stethoscope
        streptococcus subcutaneous tachycardia thrombosis tracheotomy
        ultrasonography vasoconstriction`
  },
  food: {
    3: `artichoke asparagus aubergine avocado baguette beetroot bouillon
        broccoli bruschetta cabbage cantaloupe casserole cauliflower
        celeriac ceviche chorizo cilantro cinnamon coriander courgette
        croissant cucumber custard delicatessen dumpling escarole fennel
        focaccia fricassee guacamole halloumi jalapeno linguine liquorice
        marinade meringue molasses mozzarella nectarine`,
    4: `amuse-bouche andouille beignet bechamel bolognese bouillabaisse
        bourguignon brioche bratwurst cannelloni cappelletti carbonara
        charcuterie chateaubriand chimichurri clafoutis confectionery
        consomme coquilles crudites dacquoise edamame emmental
        entrecote farfalle flageolet fricandeau gnocchi gougere
        gruyere hollandaise horseradish kohlrabi langoustine
        macaron mascarpone mignonette minestrone mirepoix
        muscovado orecchiette pappardelle patisserie pistachio
        profiterole prosciutto pumpernickel quesadilla radicchio
        ratatouille rillettes roquefort rutabaga sauerkraut
        schnitzel souffle spaetzle stroganoff succotash
        tabbouleh tagliatelle tapenade tiramisu tzatziki
        vermicelli vinaigrette worcestershire`
  },
  animals: {
    3: `aardvark albatross alligator antelope armadillo barracuda butterfly
        camouflage caterpillar chameleon cheetah chimpanzee chinchilla
        cockatoo crocodile dragonfly elephant flamingo gazelle giraffe
        grasshopper hedgehog hippopotamus hummingbird jaguar kangaroo
        koala leopard llama mongoose mosquito nightingale octopus
        orangutan ostrich panther`,
    4: `anaconda archaeopteryx axolotl basilisk bandicoot bilby
        capybara cassowary chihuahua chrysalis coelacanth cormorant
        coyote dromedary echidna gastropod gecko gnu guanaco
        ichthyosaur iguana jerboa kookaburra lemur loris
        macaque manatee mandrill marmoset mastodon meerkat
        narwhal numbat ocelot okapi pangolin peccary
        platypus porcupine pterodactyl quetzal quokka
        rhinoceros salamander scorpion secretarybird
        stegosaurus tapir tarantula tarsier terrapin
        triceratops tyrannosaurus vicuna wallaby wildebeest
        wolverine xerus yak zebu`
  },
  school: {
    3: `algebra alphabet assembly assignment attendance auditorium bibliography
        calculus chemistry chronology citizenship classroom curriculum
        detention dictionary diploma discipline dissertation economics
        equation examination geography geometry grammar gymnasium
        homework laboratory language literature mathematics`,
    4: `abscissa accreditation baccalaureate calligraphy chancellor
        colloquium curriculum-vitae etymology exegesis extracurricular
        hypotenuse infinitesimal isosceles kinesiology lexicography
        matriculation mnemonics numerator orthography paedagogy
        palaeography parabola pedagogy peripatetic philology
        polynomial preparatory prerequisite quadrilateral
        salutatorian scholastic semester seminary sociology
        syllabus symposium synthesis thesaurus trigonometry
        valedictorian vocabulary`
  },
  tech: {
    3: `algorithm analytics application architecture asynchronous authentication
        bandwidth binary bluetooth bookmark browser buffer cached certificate
        clipboard compiler compression concurrency configuration cryptography
        cursor cybersecurity database debugger deployment developer directory
        domain download emulator encryption ethernet exception`,
    4: `abstraction accelerometer aggregation asynchronicity autocomplete
        biometric blockchain bootloader cardinality checksum
        containerisation cryptocurrency daemon deduplication
        deserialisation deterministic dithering encapsulation
        entropy federation firmware fragmentation heuristic
        hexadecimal hypervisor idempotent immutable
        instantiation interoperability introspection kernel
        latency lexicographic microservice middleware
        multiplexing normalisation obfuscation orchestration
        paradigm parallelism parameterised peripheral
        persistence polymorphism quantisation queueing
        recursion redundancy refactoring repository
        scalability serialisation singleton stochastic
        synchronisation telemetry throughput tokenisation
        virtualisation`
  },
  gaming: {
    3: `achievement adventure arcade avatar campaign character checkpoint
        cinematic collectible controller cooperative cutscene difficulty
        dungeon emulator endurance expansion franchise gameplay
        hitbox immersive inventory joystick keyboard leaderboard
        marathon multiplayer objective`,
    4: `asymmetrical backtracking chiaroscuro competitive
        completionist cooperative-campaign customisation
        deathmatch dexterity difficulty-curve emergent
        exploitation frame-perfect glitchless grandmaster
        immersion invulnerable juggernaut kinaesthetic
        matchmaking mechanically metagame miscellaneous
        nemesis optimisation permadeath perseverance
        procedural progression pseudorandom randomiser
        replayability rhythmic roguelike simulation
        speedrunner strategist symmetrical
        tournament unlockable`
  },
  geography: {
    3: `archipelago atmosphere continent equator estuary glacier hemisphere
        isthmus latitude longitude meridian monsoon mountain
        peninsula plateau prairie rainforest reservoir savannah
        sediment tributary tropics tundra volcano watershed`,
    4: `alluvial anticline archipelagic batholith biogeography
        cartography cordillera denudation escarpment
        geomorphology geosyncline glaciation hydrology
        karst lithosphere loess magma metamorphic
        moraine oceanography orogeny palaeoclimate
        permafrost physiography precipitation
        sedimentary seismicity stratigraphy
        subduction tectonics topography
        troposphere`
  },
  spanish: {
    3: `abogado agradecer aprender biblioteca caballero calendario
        campanario carpintero comprender concierto contento
        cuaderno desarrollo diccionario ejercicio empleado
        encontrar escritorio estudiante`,
    4: `acontecimiento administracion arquitectura
        aprovechamiento circunstancia comportamiento
        conocimiento consecuencia desafortunadamente
        desenvolvimiento entretenimiento establecimiento
        extraordinario funcionamiento independencia
        infraestructura inmediatamente interpretacion
        multitudinario nacionalidad
        responsabilidad`
  }
};

/* ---- apply ---- */
const dry = process.argv.includes("--dry");
const seen = new Set();
for (const sh of Object.values(WORDS)) for (const list of Object.values(sh)) for (const w of list) seen.add(w.toLowerCase());

const report = [];
let added = 0, skipped = 0;
for (const [cat, shelves] of Object.entries(ADD)) {
  if (!WORDS[cat]) { console.error("unknown category " + cat); process.exit(1); }
  for (const [shelf, blob] of Object.entries(shelves)) {
    const words = blob.split(/\s+/).map(w => w.trim().toLowerCase()).filter(Boolean);
    const fresh = [];
    for (const w of words) {
      if (!/^[a-z]{4,}$/.test(w)) { skipped++; continue; }   // letters only, 4+ chars
      if (seen.has(w)) { skipped++; continue; }
      seen.add(w); fresh.push(w);
    }
    WORDS[cat][shelf] = (WORDS[cat][shelf] || []).concat(fresh);
    added += fresh.length;
    report.push(`${cat}/${shelf}: +${fresh.length}`);
  }
}

/* Shelf 5 is the BOSS shelf (see startTurn). It held six novelty monsters —
   pneumonoultramicroscopicsilicovolcanoconiosis and friends, up to 45 letters.
   The clock is not the problem there (the length bonus gives that one a full
   30 seconds); RECALL is. Nobody reproduces a 45-letter word from hearing it
   once, so it is a coin flip with no agency rather than a hard word, and a
   boss is supposed to be beatable for the +1 heart it promises. Anything past
   a spellable length leaves the dictated pool entirely. */
const MAX_SPELLABLE = 20;
let monsters = 0;
for (const sh of Object.values(WORDS)) {
  for (const [k, list] of Object.entries(sh)) {
    const before = list.length;
    sh[k] = list.filter(w => w.length <= MAX_SPELLABLE);
    monsters += before - sh[k].length;
  }
}

/* Shelves 3 and 4 are the HARD shelves. A 3-letter word there is a bug no
   matter how rare it is — you cannot make "gnu" hard to spell. */
let purged = 0;
for (const sh of Object.values(WORDS)) {
  for (const k of ["3", "4"]) {
    if (!sh[k]) continue;
    const before = sh[k].length;
    sh[k] = sh[k].filter(w => w.length >= 4);
    purged += before - sh[k].length;
  }
}

console.log(report.join("\n"));
console.log(`\nadded ${added}, skipped ${skipped} (dupes/invalid), purged ${purged} short words from shelves 3-4, removed ${monsters} unspellable monsters`);

if (dry) { console.log("(dry run — nothing written)"); process.exit(0); }

const out = path.join(__dirname, "..", "words.js");
const header = fs.readFileSync(out, "utf8").split("const WORDS")[0];
fs.writeFileSync(out, header + "const WORDS = " + JSON.stringify(WORDS, null, 1) + ";\n\nmodule.exports = { WORDS };\n");
console.log("words.js rewritten");
