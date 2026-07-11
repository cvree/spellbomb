"use strict";
/* =====================================================================
   SPELLBOMB — live multiplayer server
   Authoritative game state lives here. Clients are dumb renderers that
   send intents (join, start, answer, repeat, ghost power) and receive
   state + event broadcasts. Timers (fuse, turn) run server-side so
   everyone sees the same bomb at the same time.
   ===================================================================== */
const express = require("express");
const http = require("http");
const path = require("path");
const fs = require("fs");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "*" } });
app.use(express.static(path.join(__dirname, "public")));
// Word-list browsing is DISABLED for now — no studying/tryharding the pools.
// Flip this to true (and restore the Words nav button in index.html) to bring the page back.
const WORDS_API_ENABLED = false;
app.get("/api/words", (req, res) => {
  if (!WORDS_API_ENABLED) return res.status(404).json({ error: "The word list is hidden — no studying! 😉" });
  res.json({
    tiers: OBSCURITY_LABELS,
    categories: Object.fromEntries(Object.entries(WORDS).map(([k, v]) => [k, [1, 2, 3, 4, 5].map(o => v[o] || [])]))
  });
});
const PORT = process.env.PORT || 3000;

/* ---------------- word data ----------------
   Every category is shelved by OBSCURITY, the fairness axis of the scaling system:
     1 = common        2 = slightly tricky     3 = obscure but fair
     4 = extremely obscure but still fair (boss words / earned picks)
     5 = daily/special only — joke-tier words that NEVER appear in normal play
   Normal play draws from 1–3; high room mastery unlocks more 3s and the odd 4.
   room.tier (Easy/Medium/Hard/Evil) still paces the CLOCK — obscurity paces the WORDS.
   NOTE: the browsable word list is hidden (see /api/words) so these stay un-studyable. */
const TIERS = ["Easy", "Medium", "Hard", "Evil"];
const OBSCURITY_LABELS = ["Common", "Tricky", "Obscure", "Rare (boss-worthy)", "Evil — special only"];
const TIER_TIME = [8, 6, 5, 4]; // base seconds per turn before length/fairness bonuses
const WORDS = {
  normal: {
    1: ["apple","water","table","music","school","banana","orange","happy","pencil","window","garden","yellow","monkey","rocket","summer","winter","pocket","market","button","ladder","mirror","basket","candle","jungle"],
    2: ["awkward","journey","enough","foreign","rhythm","answer","believe","cousin","february","island","neighbor","tomorrow","calendar","umbrella","chocolate","adventure","favorite","surprise","whistle","squirrel","knuckle","stubborn","curious","mystery","receive","daughter","language","weird"],
    3: ["silhouette","mischievous","camouflage","questionnaire","entrepreneur","conscience","maintenance","restaurant","privilege","separate","definitely","embarrass","occurrence","necessary","guarantee","bureaucracy","miniature","pronunciation","acknowledgment","surveillance","vacuum","cemetery","playwright","colleague","fluorescent","khaki","yacht","subtle","gauge","license"],
    4: ["rendezvous","serendipity","idiosyncrasy","surreptitious","sacrilegious","juxtaposition","gossamer","ubiquitous","cacophony","ephemeral","labyrinth","mnemonic","connoisseur","chiaroscuro","onomatopoeia","conscientious","zeitgeist","bourgeois","kaleidoscope","perseverance","quintessential","reminiscence","picturesque","dilapidated","rhapsody","millennium","pharaoh","colonel","fuchsia","pneumatic"],
    5: ["antidisestablishmentarianism","supercalifragilisticexpialidocious","floccinaucinihilipilification","otorhinolaryngology","triskaidekaphobia","worcestershire"]
  },
  meme: {
    1: ["vibe","yeet","drip","based","sigma","goated","cringe","salty","bet","flex","ghosted","simp","stan","mood","slay","bruh","noob","toxic","troll","viral","meme","spam"],
    2: ["unhinged","ratio","gaslight","doomscroll","delulu","clout","streamer","hashtag","trending","cancelled","podcast","filter","emoji","subtweet","lurker","mainstream","glitch","upload","rizz","mewing","lowkey","highkey"],
    3: ["shenanigans","bamboozled","kerfuffle","copypasta","influencer","monetize","aesthetic","parasocial","brainrot","notification","subscription","verification","engagement","clickbait","misinformation","livestream","unsubscribe","screenshot","compilation","shadowban","tomfoolery","malarkey","nincompoop"],
    4: ["discombobulated","flabbergasted","absquatulate","cattywampus","lollygagging","snollygoster","widdershins","brouhaha","hullabaloo","persnickety","gobbledygook","balderdash","codswallop","rigmarole","hootenanny","whippersnapper","skulduggery","gallivanting"]
  },
  school: {
    1: ["ruler","teacher","eraser","recess","folder","locker","crayon","notebook","chalk","backpack","marker","lunchbox","essay","grade","desk","stapler","binder","poster","spelling","reading","pastel","report"],
    2: ["algebra","grammar","science","library","principal","homework","subject","geometry","history","geography","chemistry","biology","physics","semester","syllabus","paragraph","sentence","calculator","dictionary","assignment","detention","cafeteria","gymnasium","fraction"],
    3: ["photosynthesis","mitochondria","parallelogram","bibliography","hypotenuse","isosceles","metamorphosis","circumference","denominator","quadrilateral","thesaurus","encyclopedia","perpendicular","equilibrium","chlorophyll","punctuation","apostrophe","exaggerate","curriculum","archaeologist","plagiarism","parliament"],
    4: ["chrysanthemum","hieroglyphics","pterodactyl","trigonometry","baccalaureate","valedictorian","mnemonic","epistemology","matriculation","extracurricular","dissertation","onomastics"],
    5: ["deoxyribonucleic","archaeopteryx","sesquipedalian"]
  },
  medical: {
    1: ["nurse","fever","clinic","tablet","doctor","bandage","pulse","cough","sneeze","tissue","vitamin","germ","virus","brain","heart","lungs","elbow","ankle","bruise","blister","dentist","checkup","plasma","vein","gauze","vial","yeast","mold","culture","protein","fungus","posture"],
    2: ["stomach","allergy","vaccine","symptom","therapy","muscle","appendix","asthma","bacteria","digestion","fracture","hygiene","immune","infection","medicine","nausea","oxygen","skeleton","surgery","thermometer","tonsils","vertigo","wheelchair","dosage","serum","syringe","artery","lancet","specimen","platelets","microbe","spore","antibody","enzyme","agar","colony","sterilize","incubate","parasite","anatomy","nutrition","glucose","insulin","diabetes","diagnosis"],
    3: ["pneumonia","diarrhea","arthritis","migraine","anesthesia","hemorrhage","cardiologist","dehydration","epidemic","laryngitis","ligament","metabolism","pediatrician","prescription","quarantine","respiratory","stethoscope","tourniquet","vaccination","physician","catheter","triage","cartilage","hematoma","capillary","centrifuge","antiseptic","coagulation","pathogen","antigen","salmonella","listeria","penicillin","virology","protozoa","amoeba","pipette","physiology","prognosis","cholesterol","hypertension"],
    4: ["subcutaneous","myocardium","diaphragm","hemoglobin","aneurysm","jaundice","embolism","auscultation","cerebellum","esophagus","phlegm","hypochondriac","defibrillator","epiglottis","ophthalmologist","phlebotomy","venipuncture","hemolysis","anticoagulant","phlebotomist","fibrinogen","bacillus","streptococcus","flagella","cardiovascular","rehabilitation","physiotherapy","kinesiology","epidemiology"],
    5: ["otorhinolaryngology","sphygmomanometer","electroencephalogram","gastroenterologist","staphylococcus","immunodeficiency","anesthesiologist"]
  },
  animals: {
    1: ["tiger","zebra","panda","eagle","shark","whale","otter","camel","koala","gecko","moose","bison","raven","cobra","llama","sloth","ferret","badger","beaver","falcon","turtle","donkey","walrus","hyena"],
    2: ["penguin","dolphin","giraffe","ostrich","raccoon","cheetah","leopard","gorilla","hamster","hedgehog","jaguar","kangaroo","lobster","meerkat","octopus","panther","pelican","platypus","reindeer","scorpion","toucan","vulture","weasel","iguana"],
    3: ["chameleon","orangutan","porcupine","rhinoceros","salamander","tarantula","wolverine","armadillo","barracuda","chinchilla","hippopotamus","porpoise","pheasant","caterpillar","dragonfly","wilderness","avalanche","archipelago","peninsula","tortoise","narwhal","capybara","mongoose"],
    4: ["coelacanth","axolotl","chihuahua","dachshund","cephalopod","crustacean","invertebrate","paramecium","tyrannosaurus","bioluminescence","numbat","quokka","okapi","cassowary","echidna","pangolin","wildebeest","marsupial","ptarmigan"]
  },
  food: {
    1: ["pizza","taco","mango","bacon","salad","honey","butter","cookie","donut","waffle","noodle","cheese","grape","lemon","olive","peach","toast","syrup","muffin","pickle","cherry","pasta","bagel","melon","sushi","ramen","curry","salsa","chips","steak","gravy","jelly","fudge","nacho"],
    2: ["pretzel","avocado","broccoli","burrito","cinnamon","cupcake","ketchup","lasagna","omelet","pancake","popcorn","sandwich","sausage","smoothie","spinach","tortilla","vanilla","yogurt","oatmeal","granola","coconut","pepperoni","meatball","brownie","dumpling","hummus","wonton","churros","tempura","paneer"],
    3: ["spaghetti","zucchini","guacamole","quesadilla","mozzarella","parmesan","croissant","cappuccino","artichoke","asparagus","cauliflower","mayonnaise","barbecue","macaroni","pistachio","raspberry","tangerine","marshmallow","licorice","espresso","teriyaki","tiramisu","kimchi","quiche","gyoza","burrata","pierogi","schnitzel","pastrami","calzone","biryani","empanada","ceviche","pancetta","bratwurst"],
    4: ["charcuterie","prosciutto","gnocchi","bruschetta","tzatziki","quinoa","ratatouille","focaccia","gazpacho","paella","sauerkraut","jambalaya","chimichurri","baklava","falafel","macaron","edamame","hollandaise","ciabatta","beignet","bibimbap","gochujang","sriracha","croquette"],
    5: ["vichyssoise","bouillabaisse","croquembouche","bourguignon"]
  },
  tech: {
    1: ["laptop","robot","pixel","email","wifi","click","screen","mouse","coding","gamer","laser","drone","cable","modem","reboot","webcam","avatar","cursor","folder","backup","widget","gadget","server","browser","tablet","charger","printer","battery"],
    2: ["bluetooth","software","hardware","download","firewall","gigabyte","joystick","monitor","password","router","terabyte","username","website","wireless","console","graphics","headphones","microphone","desktop","ethernet","charging","speaker","antenna","hotspot","keyboard","database","streaming","upgrade"],
    3: ["encryption","motherboard","peripheral","processor","resolution","simulation","spreadsheet","semiconductor","cybersecurity","multiplayer","compression","subroutine","firmware","animation","latency","algorithm","bandwidth","gigahertz","cryptocurrency","hologram","telemetry","biometrics","blockchain","javascript","serverless","webhook","quantum"],
    4: ["asynchronous","virtualization","nanotechnology","pseudocode","heuristic","steganography","cryptography","obfuscation","middleware","idempotent","polymorphism","concurrency","quaternion","deprecation","kubernetes","orchestration","microservices","containerization","refactoring"]
  },
  gaming: {
    1: ["quest","combo","loot","mana","guild","arcade","spawn","cheat","score","raid","level","sword","potion","boss","dungeon","streak","badge","health","enemy","portal","arrow","shield","cheese","sweaty","farming","tryhard","whiff","camp","pog","sus","clutch"],
    2: ["respawn","checkpoint","inventory","speedrun","sandbox","headshot","tutorial","minimap","hitbox","esports","powerup","cutscene","sidequest","keybind","modding","campaign","cooldown","critical","platformer","controller","emulator","strategy","poggers","noscope","aimbot","smurfing","griefing","ragequit","backseat","wallhack"],
    3: ["achievement","leaderboard","matchmaking","walkthrough","permadeath","roguelike","procedural","juggernaut","immersion","spectator","tournament","mechanics","franchise","projectile","teleporter","expansion","collectible","hardcore","penalty","spectate","metagame","kiting","ganking","sweatlord","speedrunner","pwned","cheesing","netcode"],
    4: ["metroidvania","machinima","isometric","rasterization","ludology","novelization","cinematics","minmaxing","theorycrafting","backcompat","gitgud"]
  },
  names: {
    1: ["emma","liam","noah","olivia","mason","sophia","lucas","mia","ethan","ava","jacob","henry","grace","leo","ruby","oscar","jack","lily","max","chloe","daniel","sarah"],
    2: ["gabriel","isabella","sebastian","penelope","theodore","natalie","dominic","eleanor","charlotte","benjamin","victoria","zachary","madeline","nathaniel","harrison","scarlett","xavier","vivian","cassandra","gregory","meredith","fiona"],
    3: ["guinevere","anastasia","evangeline","maximilian","seraphina","alejandro","katarina","montgomery","genevieve","phoebe","giselle","lorelei","octavia","peregrine","rosalind","thaddeus","ophelia","cordelia","demetrius","isadora"],
    4: ["bartholomew","persephone","giuseppe","siobhan","hermione","aloysius","beauregard","xiomara","ignatius","archimedes","euphemia","montague"],
    5: ["scheherazade","nebuchadnezzar","tutankhamun"]
  },
  overwatch: {
    1: ["tracer","mercy","reaper","sombra","orisa","moira","sigma","echo","ashe","hanzo","genji","zarya","pharah","mauga","venture","juno","reyes","sniper","healer","tank","medic","hitscan","payload","spawn","peel","diff","smurf","carry"],
    2: ["widowmaker","roadhog","zenyatta","baptiste","brigitte","torbjorn","symmetra","kiriko","illari","lifeweaver","reinhardt","cassidy","sojourn","ramattra","junkrat","winston","bastion","wrecking","ultimate","cooldown","headshot","deflect","discord","overtime","dorado","hanamura","numbani","hollywood","rialto","havana","busan","junkertown","onetrick","backfill","stagger"],
    3: ["overwatch","resurrect","translocator","suppression","annihilation","elimination","flashbang","deflection","ricochet","projectile","barrier","regeneration","immortality","synchronize","counterattack","positioning","crossfire","ability","competitive","reconnaissance","gibraltar","ilios","anubis","earthshatter","dragonblade","deadeye","whipshot","amplification","pharmercy","antiheal","lindholm","amari"],
    4: ["eichenwalde","volskaya","junkenstein","lijiang","zaryanova","ogundimu","colomar","shambali","adawe","lacroix","vishkar","petras"],
    5: ["synchronization","invulnerability","counterintelligence","reconfiguration","decontamination"]
  },
  pokemon: {
    1: ["pikachu","eevee","mew","ditto","snorlax","squirtle","bulbasaur","charmander","meowth","magikarp","onix","abra","machop","geodude","vulpix","poliwag","zubat","lapras","mewtwo","togepi","pokeball","pokedex","shiny","trainer"],
    2: ["jigglypuff","psyduck","gastly","gyarados","dragonite","charizard","blastoise","venusaur","butterfree","nidoking","clefairy","wigglytuff","ninetales","arcanine","alakazam","machamp","rapidash","hitmonlee","weezing","chansey","scyther","vaporeon","jolteon","flareon","umbreon","espeon","sylveon","lugia","groudon","evolution","legendary"],
    3: ["kangaskhan","dragonair","aerodactyl","omanyte","kabutops","articuno","zapdos","moltres","typhlosion","meganium","sudowoodo","girafarig","heracross","houndoom","tyranitar","celebi","entei","raikou","suicune","cyndaquil","totodile","chikorita","rayquaza","kyogre","deoxys","jirachi","incineroar","primarina","dragapult","corviknight","noivern"],
    4: ["feraligatr","chandelure","ferrothorn","reuniclus","gothitelle","scolipede","galvantula","hydreigon","volcarona","virizion","meloetta","decidueye","toxtricity","grimmsnarl","copperajah","regieleki","regidrago","enamorus","quaquaval","skeledirge","meowscarada"]
  },
  athletes: {
    1: ["messi","ronaldo","lebron","kobe","curry","brady","serena","tiger","bolt","jordan","shaq","pele","neymar","durant","ali","osaka","phelps","biles","beckham","zidane","haaland","judge"],
    2: ["federer","nadal","mahomes","ohtani","ichiro","hamilton","jokic","mbappe","crosby","mcdavid","maradona","zlatan","senna","pirlo","buffon","modric","lukaku","alcaraz","griffey","jeter","iverson","yamal"],
    3: ["djokovic","gretzky","verstappen","giannis","ovechkin","ledecky","ronaldinho","embiid","medvedev","sabalenka","schumacher","doncic","tsitsipas","kipchoge"],
    4: ["antetokounmpo","ibrahimovic","lewandowski","wembanyama","swiatek","shevchenko","mkhitaryan","aubameyang","griezmann"]
  },
  anime: {
    1: ["naruto","goku","luffy","anime","manga","sensei","ninja","sasuke","sakura","hinata","vegeta","gohan","zoro","nami","mecha","chibi","dojo","titan","levi","deku","jojo","gundam"],
    2: ["senpai","kakashi","otaku","itachi","madara","boruto","bakugo","tanjiro","nezuko","eren","mikasa","armin","shonen","kawaii","cosplay","saitama","genos","hokage","bankai","totoro","berserk","isekai","waifu"],
    3: ["jiraiya","todoroki","inosuke","zenitsu","sharingan","rasengan","shinigami","akatsuki","tsundere","doraemon","gintama","sukuna","mangaka","seinen","yugioh"],
    4: ["evangelion","ghibli","mononoke","jujutsu","tokusatsu","nichijou","haikyuu","josei"]
  },
  hardwords: {
    1: ["laugh","tough","break","ocean","again","month","sugar","busy","once","friend","phone","early","heavy","learn","could","would","should","honest","hour","world"],
    2: ["wednesday","receipt","doubt","sword","listen","castle","knife","wrist","thumb","autumn","biscuit","minute","choir","tongue","straight","answer","island","weird","stomach","whistle"],
    3: ["definitely","restaurant","necessary","embarrass","separate","accommodate","occasionally","immediately","government","environment","temperature","vegetable","jewelry","acquire","beginning","rhythm","conscience","champagne","sergeant","mischievous"],
    4: ["colonel","queue","bologna","lieutenant","maneuver","aisle","fuchsia","pharaoh","subpoena","mnemonic","silhouette","bureaucracy"]
  },
  geography: {
    1: ["river","ocean","desert","island","valley","canyon","forest","beach","cliff","plain","lake","delta","coast","volcano","africa","europe","brazil","canada","france","china","japan","egypt","india","texas"],
    2: ["tundra","glacier","continent","equator","latitude","longitude","savanna","monsoon","atlas","compass","tropics","mexico","germany","russia","australia","kenya","norway","sweden","portugal","argentina","peninsula","sahara","amazon","pacific"],
    3: ["hemisphere","plateau","meridian","morocco","switzerland","himalayas","mississippi","tennessee","connecticut","philippines","madagascar","ethiopia","venezuela","guatemala","colombia","scandinavia","antarctica","archipelago","luxembourg","kathmandu"],
    4: ["massachusetts","mediterranean","nicaragua","caribbean","kyrgyzstan","azerbaijan","liechtenstein","albuquerque","reykjavik","dubrovnik","marrakech","isthmus","fjord"]
  },
  spanish: {
    1: ["hola","adios","amigo","agua","casa","gato","perro","libro","playa","sol","luna","fiesta","siesta","madre","padre","rojo","azul","verde","uno","dos","tres","feliz"],
    2: ["gracias","escuela","ventana","zapato","hermano","cocina","familia","trabajo","ciudad","semana","tiempo","dinero","pescado","naranja","manzana","caballo","abuela","mochila","queso","huevo","jueves"],
    3: ["mariposa","estrella","cerveza","bienvenido","biblioteca","aeropuerto","computadora","desayuno","universidad","restaurante","escritorio","enfermedad","cocodrilo"],
    4: ["ferrocarril","mantequilla","zanahoria","refrigerador","murcielago","ayuntamiento","extraordinario","imprescindible","escalofriante","aproximadamente"]
  }
};
const ROASTS = ["The dictionary just filed a complaint.","That spelling was emotionally close.","Invented a new language.","Bro got cooked by the alphabet.","Negative spelling aura.","The bomb did not respect that answer.","Close enough for vibes, not for survival.","Autocorrect could not save you here.","The letters looked at that and left.","Spellcheck just rage quit.","That word is now in witness protection.","Vowels were harmed in that attempt.","A bold reimagining of the English language.","The alphabet would like a word. A correct one."];
const PRAISE = ["CLEAN SPELL 🔥","Certified literate.","Dictionary approved ✅","The bomb respects you.","Effortless. Disgusting. Correct.","Spelled it AND ate.","The alphabet fears you.","Letter-perfect. Literally.","Zero hesitation. All correct.","Spelling bee scouts have been notified."];
const TIMEOUT_LINES = ["froze like a Windows 98 PC.","stared into the void. The void won.","ran out of alphabet time.","was buffering… still buffering…","left the letters on read.","achieved peak deer-in-headlights."];
const WARNINGS = ["FUSE UNSTABLE","PASS IT NOW","IT'S GONNA BLOW","WHY ARE YOU STILL HOLDING IT"];
const GHOST_WHISPERS = ["whispers: sssspell it wrong…","rattles the chains of bad grammar…","haunts the vowels…","boo. that's it. boo."];
const GHOST_EMOJI = ["😂","💀","🍿","👀","🤡","📉"];
const CHAOS_EVENTS = [
  { id: "robot", label: "🤖 ROBOT VOICE — beep boop" },
  { id: "double", label: "✌️ DOUBLE WORD — spell two in a row" },
  { id: "fakeout", label: "🎭 FAKEOUT — don't trust the drama" },
  { id: "speed", label: "⚡ SPEED FUSE — it burns fast now" },
  { id: "norepeat", label: "🔇 NO REPEAT — one listen only" }
];
const GROWTH = { slow: 14, normal: 10, fast: 7, evil: 5 }; // V3: slower difficulty ramp
const CHAOS_CHANCE = { off: 0, low: .12, normal: .25, high: .45 };
const COLORS = ["#ff4d6d","#ffb703","#3ddc97","#4cc9f0","#7c5cff","#ff8fab","#f4a261","#90e0ef"];
const AVATARS = ["🧙","🦊","🐸","🐼","🐱","🐶","👾","🤖","👻","🐲","🦄","🧠"]; // must match the client picker

/* =====================================================================
   PROGRESSION — profiles, coins, Leader Points, cosmetics, daily
   Kept intentionally light: one JSON file, cosmetic-only shop,
   no ranked / tournament systems.
   ===================================================================== */
const FREE_AVATARS = AVATARS;
const SHOP = {
  avatars: [
    { id: "av_turtle",  type: "avatar", emoji: "🐢", name: "Turtle",   price: 60 },
    { id: "av_bee",     type: "avatar", emoji: "🐝", name: "Bee",      price: 60 },
    { id: "av_dino",    type: "avatar", emoji: "🦖", name: "Dino",     price: 80 },
    { id: "av_octo",    type: "avatar", emoji: "🐙", name: "Octo",     price: 80 },
    { id: "av_owl",     type: "avatar", emoji: "🦉", name: "Owl",      price: 80 },
    { id: "av_pizza",   type: "avatar", emoji: "🍕", name: "Pizza",    price: 100 },
    { id: "av_cactus",  type: "avatar", emoji: "🌵", name: "Cactus",   price: 100 },
    { id: "av_pumpkin", type: "avatar", emoji: "🎃", name: "Pumpkin",  price: 100 },
    { id: "av_ninja",   type: "avatar", emoji: "🥷", name: "Ninja",    price: 120 },
    { id: "av_vamp",    type: "avatar", emoji: "🧛", name: "Vampire",  price: 120 },
    { id: "av_shark",   type: "avatar", emoji: "🦈", name: "Shark",    price: 120 },
    { id: "av_crown",   type: "avatar", emoji: "👑", name: "Royalty",  price: 200 }
  ],
  frames: [
    { id: "fr_neon",    type: "frame", key: "neon",    name: "Neon Glow",    price: 100 },
    { id: "fr_ice",     type: "frame", key: "ice",     name: "Ice Ring",     price: 100 },
    { id: "fr_gold",    type: "frame", key: "gold",    name: "Gold Ring",    price: 120 },
    { id: "fr_fire",    type: "frame", key: "fire",    name: "Fire Ring",    price: 150 },
    { id: "fr_rainbow", type: "frame", key: "rainbow", name: "Rainbow Ring", price: 250 }
  ],
  bombs: [
    { id: "bs_pumpkin", type: "bomb", key: "pumpkin", name: "Pumpkin Bomb", price: 120 },
    { id: "bs_beach",   type: "bomb", key: "beach",   name: "Beach Ball",   price: 120 },
    { id: "bs_melon",   type: "bomb", key: "melon",   name: "Melon Bomb",   price: 140 },
    { id: "bs_gold",    type: "bomb", key: "gold",    name: "Golden Bomb",  price: 180 },
    { id: "bs_disco",   type: "bomb", key: "disco",   name: "Disco Bomb",   price: 200 }
  ],
  arrows: [
    { id: "ar_electric", type: "arrow", key: "electric", name: "Electric Arrow", price: 90 },
    { id: "ar_toxic",    type: "arrow", key: "toxic",    name: "Toxic Arrow",    price: 90 },
    { id: "ar_candy",    type: "arrow", key: "candy",    name: "Candy Arrow",    price: 90 },
    { id: "ar_royal",    type: "arrow", key: "royal",    name: "Royal Arrow",    price: 150 }
  ]
};
const ALL_SHOP_ITEMS = [...SHOP.avatars, ...SHOP.frames, ...SHOP.bombs, ...SHOP.arrows];
const OWNED_KEY = { avatar: "avatars", frame: "frames", bomb: "bombs", arrow: "arrows" };

/* Rewards (coins buy cosmetics only — never gameplay advantages). */
const LP_BY_PLACE = [25, 15, 10];      // 1st / 2nd / 3rd in multiplayer games
const LP_PARTICIPATION = 5;            // everyone else in a multiplayer game
const COINS_PER_CORRECT = 2;
const COINS_PER_ROUND_SURVIVED = 2;
const COINS_WIN_BONUS = 30;
const MAX_ROUNDS_PAID = 25;            // survival coins cap so marathon lobbies don't print money
const DAILY_COINS_PER_CORRECT = 8;
const DAILY_PERFECT_COINS = 20;
const DAILY_PERFECT_LP = 10;
const DAILY_GOOD_LP = 4;               // 4+ correct (of 7)
const DAILY_STREAK_COIN_STEP = 2;      // × streak, capped
const DAILY_STREAK_CAP = 10;

/* ---------------- profile store: Postgres (DATABASE_URL) with JSON-file fallback ----------------
   One table, whole profile as JSONB — the game plays from the in-memory Map either way.
   Saves are debounced and only write profiles whose content actually changed. */
const DATA_DIR = path.join(__dirname, "data");
const PROFILE_FILE = path.join(DATA_DIR, "profiles.json");
const profiles = new Map(); // pid -> profile
const DB_URL = process.env.DATABASE_URL || null;
let pgPool = null;
const lastSaved = new Map(); // pid -> JSON string of last persisted state

async function initStorage() {
  if (DB_URL) {
    try {
      const { Pool } = require("pg");
      pgPool = new Pool({
        connectionString: DB_URL,
        ssl: DB_URL.includes("localhost") ? false : { rejectUnauthorized: false },
        max: 5
      });
      await pgPool.query(`CREATE TABLE IF NOT EXISTS profiles (
        id TEXT PRIMARY KEY,
        data JSONB NOT NULL,
        updated_at TIMESTAMPTZ DEFAULT now()
      )`);
      const res = await pgPool.query("SELECT id, data FROM profiles");
      for (const row of res.rows) { profiles.set(row.id, row.data); lastSaved.set(row.id, JSON.stringify(row.data)); }
      console.log(`Storage: Postgres connected — loaded ${res.rows.length} profile(s).`);
      return;
    } catch (e) {
      console.error("Storage: Postgres unavailable, falling back to local JSON:", e.message);
      pgPool = null;
    }
  }
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    if (fs.existsSync(PROFILE_FILE)) {
      const raw = JSON.parse(fs.readFileSync(PROFILE_FILE, "utf8"));
      for (const [k, v] of Object.entries(raw)) profiles.set(k, v);
      console.log(`Storage: local JSON — loaded ${profiles.size} profile(s).`);
    }
  } catch (e) { console.error("Could not load profiles:", e.message); }
}

let saveHandle = null;
function saveProfiles() {
  clearTimeout(saveHandle);
  saveHandle = setTimeout(flushProfiles, 400);
}
function flushProfiles() {
  if (pgPool) {
    for (const [pid, prof] of profiles) {
      const json = JSON.stringify(prof);
      if (lastSaved.get(pid) === json) continue; // unchanged, skip the round trip
      lastSaved.set(pid, json);
      pgPool.query(
        "INSERT INTO profiles (id, data, updated_at) VALUES ($1, $2::jsonb, now()) ON CONFLICT (id) DO UPDATE SET data = $2::jsonb, updated_at = now()",
        [pid, json]
      ).catch(e => { lastSaved.delete(pid); console.error("Profile save failed:", e.message); });
    }
    return;
  }
  try { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(PROFILE_FILE, JSON.stringify(Object.fromEntries(profiles))); }
  catch (e) { console.error("Could not save profiles:", e.message); }
}
const validPid = pid => typeof pid === "string" && /^[A-Za-z0-9_-]{6,64}$/.test(pid);
const NAME_BLOCKLIST = ["fuck","shit","bitch","cunt","nigg","faggot","rape","nazi","hitler","cock","penis","vagin","whore","slut"];
const cleanName = n => {
  const name = String(n || "Player").trim().slice(0, 12) || "Player";
  const low = name.toLowerCase();
  return NAME_BLOCKLIST.some(b => low.includes(b)) ? "Speller" : name;
};
function newProfile(pid, name, avatar) {
  return {
    v: 2,
    id: pid, name: cleanName(name),
    createdAt: Date.now(),
    wins: 0, gamesPlayed: 0, bestStreak: 0, totalCorrect: 0,
    lp: 0, coins: 0,
    owned: { avatars: [], frames: [], bombs: [], arrows: [] },
    equipped: {
      avatar: FREE_AVATARS.includes(avatar) ? avatar : FREE_AVATARS[0],
      frame: "none", bomb: "classic", arrow: "classic"
    },
    daily: { lastDate: null, startedDate: null, startedAt: 0, streak: 0, total: 0,
             bestDate: null, bestCorrect: 0, bestMs: null, todayCorrect: 0, todayMs: null,
             progress: null } // { date, answers: [guesses so far], activeMs } — mid-run save
  };
}
function getProfile(pid, name, avatar) {
  if (!validPid(pid)) return null;
  let p = profiles.get(pid);
  if (!p) { p = newProfile(pid, name, avatar); profiles.set(pid, p); saveProfiles(); }
  else if (name) { const nm = cleanName(name); if (nm !== p.name) { p.name = nm; saveProfiles(); } }
  // migrate older profiles that predate the daily-leaderboard fields
  if (p && !p.v) p.v = 2;
  if (p && p.daily) {
    const d = p.daily;
    if (d.startedAt === undefined) d.startedAt = 0;
    if (d.bestDate === undefined) d.bestDate = null;
    if (d.bestCorrect === undefined) d.bestCorrect = 0;
    if (d.bestMs === undefined) d.bestMs = null;
    if (d.todayCorrect === undefined) d.todayCorrect = 0;
    if (d.todayMs === undefined) d.todayMs = null;
    if (d.progress === undefined) d.progress = null;
  }
  return p;
}
function ownsAvatar(prof, emoji) {
  if (FREE_AVATARS.includes(emoji)) return true;
  if (!prof) return false;
  return SHOP.avatars.some(it => it.emoji === emoji && prof.owned.avatars.includes(it.id));
}
function ownsKey(prof, type, key) {
  const freeKey = type === "frame" ? "none" : "classic";
  if (key === freeKey) return true;
  if (!prof) return false;
  const pool = SHOP[OWNED_KEY[type]] || [];
  return pool.some(it => it.key === key && prof.owned[OWNED_KEY[type]].includes(it.id));
}
function allowedAvatar(prof, requested) {
  if (ownsAvatar(prof, requested)) return requested;
  if (prof && ownsAvatar(prof, prof.equipped.avatar)) return prof.equipped.avatar;
  return FREE_AVATARS[0];
}
function dailySummary(prof) {
  const today = todayKey();
  if (!prof) return { date: today, completedToday: false, streak: 0, total: 0, inProgress: false, progressCount: 0 };
  const completedToday = prof.daily.lastDate === today;
  const prog = prof.daily.progress;
  const inProgress = !completedToday && prof.daily.startedDate === today && !!prog && prog.date === today;
  return {
    date: today,
    completedToday,
    streak: prof.daily.streak || 0,
    total: prof.daily.total || 0,
    inProgress,
    progressCount: inProgress ? (prog.answers || []).length : 0
  };
}
function publicProfile(prof) {
  return prof ? { ...prof, daily: { ...prof.daily }, owned: { ...prof.owned }, equipped: { ...prof.equipped } } : null;
}

/* ---------------- daily spelling challenge (seeded per calendar day) ---------------- */
function todayKey() { return new Date().toISOString().slice(0, 10); }
function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
function mulberry32(a) { return function () { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
/* Curated finale pool for daily words 6–7: rare, interesting, tricky — but every one is a
   real word people have heard, of reasonable length. No tier-3 monsters like
   "antidisestablishmentarianism" here; the daily should feel hard-but-fair, not absurd. */
const DAILY_RARE = [
  "connoisseur","rendezvous","serendipity","onomatopoeia","kaleidoscope","perseverance",
  "idiosyncrasy","quintessential","labyrinth","cacophony","ephemeral","ubiquitous",
  "mnemonic","chiaroscuro","liaison","surreptitious","sacrilegious","conscientious",
  "juxtaposition","reminiscence","dilapidated","picturesque","millennium","rhapsody",
  "zeitgeist","bourgeois","pharaoh","colonel","fuchsia","xylophone","pneumatic","gossamer"
];
function dailyWords(dateKey = todayKey()) {
  const rng = mulberry32(hashStr("spellbomb-daily-" + dateKey));
  const pickFrom = (pool, n, out) => {
    const copy = pool.slice();
    while (n-- > 0 && copy.length) out.push(copy.splice(Math.floor(rng() * copy.length), 1)[0]);
  };
  // Pull from broadly-known categories only — the daily shouldn't hinge on knowing
  // a fandom (Pokémon, anime, Overwatch), athlete surnames, or Spanish vocabulary.
  const DAILY_CATEGORIES = ["normal", "school", "medical", "animals", "food", "tech", "gaming", "meme", "hardwords", "geography"];
  const shelf = o => DAILY_CATEGORIES.flatMap(k => (WORDS[k] || {})[o] || []);
  // 7 words, ramping in difficulty:
  //   words 1–2: easy → medium, words 3–5: medium → hard, words 6–7: rare but fair.
  const out = [];
  pickFrom(shelf(1), 1, out);          // word 1: common
  pickFrom(shelf(2), 2, out);          // words 2–3: tricky
  pickFrom(shelf(3), 2, out);          // words 4–5: obscure but fair
  pickFrom(DAILY_RARE, 2, out);        // words 6–7: rare/difficult but spellable
  return out;
}

/* ---------------- post-game rewards ---------------- */
function grantGameRewards(room) {
  const multi = (room.startedCount || room.players.length) >= 2;
  const winner = alivePlayers(room)[0] || null;
  const order = [...(winner ? [winner.id] : []), ...room.eliminationOrder.slice().reverse()]
    .filter(id => playerById(room, id));
  room.players.forEach(p => {
    const prof = p.profileId ? profiles.get(p.profileId) : null;
    if (!prof) return;
    const place = order.indexOf(p.id); // 0-based, -1 if somehow unplaced
    const isWin = multi && place === 0;
    const correct = p.correct || 0;
    const rounds = Math.min(MAX_ROUNDS_PAID, Math.max(0, p.outRound || room.round || 1));
    const lp = multi ? (place >= 0 && place < LP_BY_PLACE.length ? LP_BY_PLACE[place] : LP_PARTICIPATION) : 0;
    const correctCoins = correct * COINS_PER_CORRECT;
    const survivalCoins = rounds * COINS_PER_ROUND_SURVIVED;
    const winCoins = isWin ? COINS_WIN_BONUS : 0;
    const coins = correctCoins + survivalCoins + winCoins;
    prof.gamesPlayed++;
    if (isWin) prof.wins++;
    prof.bestStreak = Math.max(prof.bestStreak || 0, p.best || 0);
    prof.totalCorrect = (prof.totalCorrect || 0) + correct;
    prof.lp += lp;
    prof.coins += coins;
    io.to(p.id).emit("rewards", {
      lp, coins, place: place >= 0 ? place + 1 : null, isWin, multi,
      breakdown: {
        correctWords: correct, correctCoins,
        roundsSurvived: rounds, survivalCoins,
        winCoins
      },
      profile: publicProfile(prof)
    });
  });
  saveProfiles();
}

const MIN_TURN_MS = 3000;   // absolute floor for very short words
const TIMER_STEP_MS = 200;  // V3: pressure ramps slower after correct passes
const TICK_MS = 150;        // server heartbeat for bomb-timer broadcasts

// V3 difficulty fairness tuning.
const LONG_WORD_START = 5;             // words longer than this earn extra spelling time
const LONG_WORD_BONUS_MS = 450;        // extra time per letter after LONG_WORD_START
const DOUBLE_WORD_BONUS_MS = 1200;     // extra time when chaos asks for more than one word
const MAX_PRESSURE_RATIO = 0.35;       // later rounds can speed up, but never erase all fairness time
const WRONG_LOCK_PASSES = 2;           // after a miss, correct passes pay this off before difficulty moves
const EXPLOSION_LOCK_PASSES = 4;       // after a boom, stay in the current tier longer
const EXPLOSION_EASE = 0.10;           // one boom makes upcoming words/timers about 10% easier
const MAX_MISTAKE_EASE = 0.30;         // repeated booms can help, but not make the game trivial
const EASE_DECAY_PER_CORRECT = 0.025;  // ease fades only after successful spelling

/* V4 — hidden room mastery. The lobby earns harder words by PROVING skill, never by
   letting time pass. Mastery is 0–100 and moves only on answer events. */
const MASTERY_MAX = 100;
const MASTERY_FAST_GAIN = 6;      // correct with 60%+ of the fuse left — they're crushing it
const MASTERY_GAIN = 4;           // solid correct answer
const MASTERY_CLUTCH_GAIN = 1.5;  // barely made it (<25% of the fuse left) — count it, but lightly
const MASTERY_WRONG_LOSS = 8;     // a miss cools the room
const MASTERY_BOOM_LOSS = 14;     // an explosion cools it more
const TIER_MASTERY_GATE = [0, 18, 38, 58]; // mastery required to ENTER each tier — no skill, no climb
/* Boss Words — rare hype rewards when the lobby is hot. Obscurity 4 only: shocking, never absurd. */
const BOSS_MIN_STREAK = 4;        // lobby-wide consecutive correct answers required
const BOSS_MIN_MASTERY = 55;
const BOSS_BASE_CHANCE = 0.10;
const BOSS_MAX_CHANCE = 0.28;     // even a red-hot lobby keeps bosses feeling rare
const BOSS_COOLDOWN_TURNS = 6;
const BOSS_TIME_BONUS = 1.3;      // boss words get 30% more clock — hype moment, not a trap
const RECENT_WORDS_CAP = 140;     // anti-repeat memory per room (persists across rematches)

const rand = a => a[Math.floor(Math.random() * a.length)];
const rrange = (a, b) => a + Math.random() * (b - a);
const now = () => Date.now();
function roomCode() { return Array.from({ length: 4 }, () => rand("ABCDEFGHJKMNPQRSTUVWXYZ".split(""))).join(""); }

/* ---------------- room store ---------------- */
const rooms = new Map(); // code -> room

function newRoom(code) {
  return {
    code, hostId: null,
    players: [],           // {id,name,color,hearts,alive,ghost}
    settings: { hearts: 3, turnStyle: "passed", bombTimer: "mostly",
      growth: "normal", chaos: "normal", category: "normal", ghosts: true, streamerMode: false },
    running: false, round: 1, tier: 0, passes: 0, roundPasses: 0, holder: -1,
    difficultyProgress: 0, mistakeLock: 0, mistakeEase: 0,
    mastery: 0, lobbyStreak: 0, masteryStage: 0,   // hidden skill pressure + lobby-wide correct streak
    bossCooldown: 0,                                // turns until another Boss Word may trigger
    recentWords: [],                                // FIFO anti-repeat ring, survives rematches
    turn: null,             // {playerId,words,wordIdx,totalMs,deadline,started,repeatUsed,chaos} — THE single bomb timer
    es: null,               // Everyone Spells round: {word,answers:Map,deadline}
    spectators: [],         // {id,name} — watch-only sockets that joined after the game started
    eliminationOrder: [],
    duelAnnounced: false,
    tickHandle: null
  };
}
function pub(room) {
  // player-safe snapshot (never leak the current word to non-holders)
  return {
    code: room.code, hostId: room.hostId, running: room.running,
    settings: room.settings, round: room.round, tier: TIERS[room.tier],
    holder: room.holder, players: room.players.map(p => ({
      id: p.id, name: p.name, avatar: p.avatar, color: p.color, hearts: p.hearts, alive: p.alive, ghost: p.ghost,
      connected: p.connected !== false,
      frame: p.frame || "none", bombSkin: p.bombSkin || "classic", arrowSkin: p.arrowSkin || "classic"
    })),
    spectatorCount: room.spectators.length,
    spectators: room.spectators.map(s => ({ name: s.name }))
  };
}
function broadcastRoom(room) { io.to(room.code).emit("room_update", pub(room)); }
function sys(room, text, cls) { io.to(room.code).emit("feed", { text, cls }); }
function sanitizePreviewText(text) {
  return String(text || "")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 24);
}
function clearTypingPreview(room) {
  io.to(room.code).emit("typing_preview", { playerId: null, name: "", text: "" });
}
function alivePlayers(room) { return room.players.filter(p => p.alive); }
/* Reconnect-aware pools: a player whose socket dropped keeps their seat for a
   grace window (see the disconnect handler). Turn selection prefers players
   who are actually connected so the bomb never sits in a locked phone's hands. */
function connectedAlive(room) { return room.players.filter(p => p.alive && p.connected !== false); }
function nextAlive(room, fromId) {
  const ids = room.players.map(p => p.id);
  const from = ids.indexOf(fromId);
  let fallback = null;
  for (let s = 1; s <= ids.length; s++) {
    const p = room.players[(from + s) % ids.length];
    if (!p.alive) continue;
    if (p.connected !== false) return p.id;
    if (!fallback) fallback = p.id;
  }
  return fallback || fromId;
}
function playerById(room, id) { return room.players.find(p => p.id === id); }

/* ---------------- turn timer ----------------
   One timer per turn drives the explosion. It starts at the tier's base
   time and shrinks a little with each successful pass THIS round to ramp
   pressure, but is always clamped to MIN_TURN_MS so nobody ever gets an
   unfairly short (or zero) window to answer. */
function wordTimerBonusMs(words) {
  const list = Array.isArray(words) ? words : (words ? [words] : []);
  const totalLetters = list.reduce((sum, w) => sum + String(w || "").replace(/[^a-z0-9]/gi, "").length, 0);
  const longWordBonus = Math.max(0, totalLetters - LONG_WORD_START) * LONG_WORD_BONUS_MS;
  const multiWordBonus = Math.max(0, list.length - 1) * DOUBLE_WORD_BONUS_MS;
  return longWordBonus + multiWordBonus;
}
function computeTurnMs(room, words = []) {
  const base = TIER_TIME[room.tier] * 1000;
  const lengthBonus = wordTimerBonusMs(words);
  const raw = base + lengthBonus;
  const pressure = Math.min(room.roundPasses * TIMER_STEP_MS, Math.round(raw * MAX_PRESSURE_RATIO));
  const eased = Math.round((raw - pressure) * (1 + (room.mistakeEase || 0)));
  const wordAwareFloor = MIN_TURN_MS + Math.round(lengthBonus * 0.45);
  return Math.max(wordAwareFloor, eased);
}

/* ---------------- word pool: obscurity engine ----------------
   room.tier paces the CLOCK; obscurity paces the WORDS. The mix below is the
   heart of "the game is adapting to us": a lobby that spells fast and clean
   pushes mastery up, which visibly shifts picks toward obscure/rare shelves —
   while a struggling lobby drifts back to common words. Obscurity 5 never
   appears here. */
const TIER_OBSCURITY = [
  { 1: 75, 2: 25 },              // Easy
  { 1: 30, 2: 55, 3: 15 },       // Medium
  { 2: 35, 3: 55, 4: 10 },       // Hard
  { 2: 12, 3: 58, 4: 30 }        // Evil pacing still uses fair words — just more of the deep shelves
];
function obscurityWeights(room) {
  const w = { ...TIER_OBSCURITY[room.tier] };
  const m = Math.max(0, Math.min(1, (room.mastery || 0) / MASTERY_MAX));
  w[3] = (w[3] || 0) + Math.round(28 * m);                        // hot lobby → more obscure-but-fair
  // Rare (4) is overwhelmingly mastery-earned: a cold lobby keeps only 30% of the tier's
  // base rare weight, while a proven one adds a quadratic bonus on top.
  if (room.tier >= 1) w[4] = Math.round((w[4] || 0) * (0.3 + 0.7 * m) + 14 * m * m);
  if (w[1]) w[1] = Math.max(4, Math.round(w[1] * (1 - 0.7 * m)));
  if (w[2]) w[2] = Math.max(6, Math.round(w[2] * (1 - 0.4 * m)));
  return w;
}
function pickObscurity(room) {
  // Post-explosion ease: a chance to step one shelf gentler without changing the shown tier.
  const w = obscurityWeights(room);
  const entries = Object.entries(w).filter(([, v]) => v > 0);
  const total = entries.reduce((s, [, v]) => s + v, 0);
  let roll = Math.random() * total;
  let picked = 1;
  for (const [o, v] of entries) { roll -= v; if (roll <= 0) { picked = Number(o); break; } }
  if (picked > 1 && Math.random() < (room.mistakeEase || 0)) picked--;
  return picked;
}
function poolFor(catKey, obscurity) {
  const category = WORDS[catKey] || WORDS.normal;
  // Step down the shelf ladder if a category is missing that obscurity level.
  for (let o = obscurity; o >= 1; o--) { if ((category[o] || []).length) return category[o]; }
  return WORDS.normal[1];
}
function shelfLadder(obscurity) {
  // Requested shelf first, then nearest neighbors (easier before harder). Never obscurity 5.
  const order = [obscurity];
  for (let d = 1; d <= 3; d++) {
    if (obscurity - d >= 1) order.push(obscurity - d);
    if (obscurity + d <= 4) order.push(obscurity + d);
  }
  return order;
}
function rememberWord(room, w) {
  room.recentWords = room.recentWords || [];
  room.recentWords.push(w);
  if (room.recentWords.length > RECENT_WORDS_CAP) room.recentWords.shift();
}
function pickWords(room, n, forceObscurity = null) {
  room.usedWords = room.usedWords || new Set();
  const recent = new Set(room.recentWords || []);
  const out = [];
  while (out.length < n) {
    const obscurity = forceObscurity || pickObscurity(room);
    const catKey = room.settings.category === "mix"
      ? rand(Object.keys(WORDS))
      : room.settings.category;
    const category = WORDS[catKey] || WORDS.normal;
    let chosen = null;
    // Pass 1 — a word nobody has heard this game OR in recent rematches. If the requested
    // shelf is dry, walk neighboring shelves before ever repeating anything.
    for (const o of shelfLadder(obscurity)) {
      const fresh = (category[o] || []).filter(w => !room.usedWords.has(w) && !recent.has(w) && !out.includes(w));
      if (fresh.length) { chosen = rand(fresh); break; }
    }
    // Pass 2 — relax the cross-rematch memory (pool too small to honor it), still no repeats this game.
    if (!chosen) for (const o of shelfLadder(obscurity)) {
      const fresh = (category[o] || []).filter(w => !room.usedWords.has(w) && !out.includes(w));
      if (fresh.length) { chosen = rand(fresh); break; }
    }
    // Pass 3 — the entire category is spent this game: recycle the requested shelf.
    if (!chosen) {
      const pool = poolFor(catKey, obscurity);
      pool.forEach(w => room.usedWords.delete(w));
      const fresh = pool.filter(w => !out.includes(w));
      chosen = rand(fresh.length ? fresh : pool);
    }
    room.usedWords.add(chosen);
    rememberWord(room, chosen);
    out.push(chosen);
  }
  return out;
}

/* ---------------- hidden mastery pressure ---------------- */
function bumpMastery(room, amt) {
  // Repeated recent mistakes halve gains — the room stays in friendlier words longer.
  if (amt > 0 && (room.mistakeLock || 0) > 0) amt *= 0.5;
  room.mastery = Math.max(0, Math.min(MASTERY_MAX, (room.mastery || 0) + amt));
  // Flavor-only hints so the adaptation is FELT (thresholds hysteretic to avoid spam).
  const stage = room.mastery >= 70 ? 2 : room.mastery >= 45 ? 1 : 0;
  if (stage > (room.masteryStage || 0)) {
    sys(room, stage === 2 ? "🧠 This lobby is ON FIRE — the dictionary is reaching for its deepest shelves…"
                          : "📖 The game is noticing… words are getting more interesting.", "boom");
    room.masteryStage = stage;
  } else if (stage < (room.masteryStage || 0) && room.mastery < 30) {
    sys(room, "😮‍💨 Easing up — back to friendlier words for a bit.", "good");
    room.masteryStage = stage;
  }
}
function masteryOnCorrect(room, msLeft, totalMs) {
  const fracLeft = totalMs > 0 ? msLeft / totalMs : 0;
  // Speed matters: crushing it fast proves more than squeaking by at the buzzer.
  bumpMastery(room, fracLeft >= 0.6 ? MASTERY_FAST_GAIN : fracLeft >= 0.25 ? MASTERY_GAIN : MASTERY_CLUTCH_GAIN);
  room.lobbyStreak = (room.lobbyStreak || 0) + 1;
}
function masteryOnMistake(room, exploded) {
  bumpMastery(room, exploded ? -MASTERY_BOOM_LOSS : -MASTERY_WRONG_LOSS);
  room.lobbyStreak = 0;
}
function maybeChaos(room) {
  if (room.round < 2) return null;
  if (Math.random() >= CHAOS_CHANCE[room.settings.chaos]) return null;
  return rand(CHAOS_EVENTS);
}
function levelUp(room, reason) {
  if (room.tier < 3) { room.tier++; room.difficultyProgress = 0; sys(room, `📈 Difficulty up: ${TIERS[room.tier]}. ${reason || ""}`, "boom"); }
}
function difficultyThreshold(room) {
  return GROWTH[room.settings.growth] + room.tier * 2;
}
function rewardCorrectSpell(room) {
  room.passes++;
  room.roundPasses++;
  if (room.mistakeEase) room.mistakeEase = Math.max(0, room.mistakeEase - EASE_DECAY_PER_CORRECT);

  // If someone recently missed or exploded, keep the lobby in this tier longer.
  if (room.mistakeLock > 0) {
    room.mistakeLock--;
    return;
  }

  room.difficultyProgress++;
  if (room.difficultyProgress >= difficultyThreshold(room)) {
    // Passes alone don't open the door — the lobby's mastery has to prove they can handle it.
    const gate = TIER_MASTERY_GATE[room.tier + 1] != null ? TIER_MASTERY_GATE[room.tier + 1] : Infinity;
    if ((room.mastery || 0) >= gate) levelUp(room, "The lobby is spelling cleanly.");
    else room.difficultyProgress = difficultyThreshold(room); // hold at the door until skill is proven
  }
}
function punishMistake(room, exploded = false) {
  const setback = exploded ? 3 : 2;
  room.difficultyProgress = Math.max(0, (room.difficultyProgress || 0) - setback);
  room.mistakeLock = Math.max(room.mistakeLock || 0, exploded ? EXPLOSION_LOCK_PASSES : WRONG_LOCK_PASSES);
  if (exploded) room.mistakeEase = Math.min(MAX_MISTAKE_EASE, (room.mistakeEase || 0) + EXPLOSION_EASE);
}

/* =====================================================================
   TURN FLOW (Passed Bomb + Hot Seat share this; Everyone Spells is separate)
   ===================================================================== */
function startTurn(room, playerId, turnMsOverride) {
  if (!room.running) return;
  let p = playerById(room, playerId);
  if (!p || !p.alive || p.connected === false) {
    // Intended holder is gone or mid-reconnect — hand the bomb to someone present.
    const pool = connectedAlive(room);
    if (!pool.length) {
      room.turn = null; room.resumePending = true;
      sys(room, "⏸️ Everyone lost connection — the bomb is waiting for someone to return…", "bad");
      broadcastRoom(room);
      return;
    }
    p = pool.includes(p) ? p : rand(pool);
    playerId = p.id;
  }
  room.holder = playerId;
  // Boss Word check — a rare hype reward for a hot lobby, never a random ambush.
  let boss = false;
  if ((room.bossCooldown || 0) > 0) room.bossCooldown--;
  else if ((room.lobbyStreak || 0) >= BOSS_MIN_STREAK && (room.mastery || 0) >= BOSS_MIN_MASTERY) {
    const chance = Math.min(BOSS_MAX_CHANCE, BOSS_BASE_CHANCE + ((room.mastery - BOSS_MIN_MASTERY) / MASTERY_MAX) * 0.5);
    if (Math.random() < chance) { boss = true; room.bossCooldown = BOSS_COOLDOWN_TURNS; }
  }
  const chaos = boss ? null : maybeChaos(room);   // bosses stand alone — no chaos stacking on top
  const words = boss ? pickWords(room, 1, 4)      // obscurity 4: extremely obscure, definitely spellable
                     : pickWords(room, chaos && chaos.id === "double" ? 2 : 1);
  let totalMs = turnMsOverride != null ? turnMsOverride : computeTurnMs(room, words);
  if (chaos && chaos.id === "speed") totalMs = Math.max(computeTurnMs(room, words) * 0.65, Math.round(totalMs * 0.6));
  if (boss) totalMs = Math.round(totalMs * BOSS_TIME_BONUS); // extra clock: hype moment, not a trap
  totalMs = Math.round(totalMs);
  room.turn = {
    playerId, words, wordIdx: 0, boss,
    totalMs, deadline: null, started: false, repeatUsed: false, chaos: chaos ? chaos.id : null
  };

  clearTypingPreview(room);
  broadcastRoom(room);
  io.to(room.code).emit("turn_start", {
    playerId, name: p.name, wordLength: room.turn.words[0].length,
    tier: TIERS[room.tier], round: room.round, chaos: chaos ? chaos.label : null,
    turnTime: totalMs / 1000, boss
  });
  if (boss) sys(room, `👑 BOSS WORD! ${p.name} faces a legend — spell it for +1 ❤️. Miss it? Just a normal boom, no extra pain.`, "boom");
  if (chaos) sys(room, `🌀 CHAOS: ${chaos.label}`, "boom");

  const afterFakeout = () => speakToHolder(room);
  if (chaos && chaos.id === "fakeout") {
    io.to(room.code).emit("fakeout", true);
    setTimeout(() => { if (room.turn && room.turn.playerId === playerId) { io.to(room.code).emit("fakeout", false); afterFakeout(); } }, 1400);
  } else afterFakeout();
}

function speakToHolder(room) {
  const t = room.turn; if (!t) return;
  const word = t.words[t.wordIdx];
  // V3: the spoken prompt is shared with the whole lobby so everyone can react.
  io.to(room.code).emit("speak_word", { word, volume: 1, robot: t.chaos === "robot" });
  io.to(room.code).emit("word_hint", { length: word.length, part: t.words.length > 1 ? t.wordIdx + 1 : 0 });
  t.started = true;
  t.deadline = now() + t.totalMs;                // <-- the ONE deadline that can trigger an explosion
  io.to(room.code).emit("typing_open", { deadline: t.deadline, playerId: t.playerId });
  // Authoritative "fuse lit" zero-tick: every client starts the turn with a
  // full bar driven by the server, not by a local guess. Mirrors the ticker's
  // payload shape so the bombTimer visibility setting is respected.
  io.to(room.code).emit("fuse", {
    frac: 0,
    seconds: room.settings.bombTimer === "visible" ? t.totalMs / 1000 : null,
    label: room.settings.bombTimer === "mostly" ? "stable" : null,
    warn: null
  });
}

function submitAnswer(room, socketId, guess) {
  const t = room.turn;
  if (!t || t.playerId !== socketId || !t.started) return;
  const p = playerById(room, socketId);
  const word = t.words[t.wordIdx];
  guess = (guess || "").trim().toLowerCase();

  if (guess === word.toLowerCase()) {
    if (t.wordIdx < t.words.length - 1) {          // double-word chaos: same timer window, next word
      p.correct = (p.correct || 0) + 1;
      bumpMastery(room, 2);                        // half a word solved — a small proof of skill
      t.wordIdx++; t.started = false;
      io.to(room.code).emit("feed", { text: `✅ ${p.name} nailed word 1… one more!`, cls: "good" });
      io.to(room.code).emit("sfx", { name: "correct", streak: 1 });
      speakToHolder(room);
      return;
    }
    const msLeft = Math.max(0, (t.deadline || now()) - now()); // how close to the boom the pass was (clutch moments)
    p.streak = (p.streak || 0) + 1; p.best = Math.max(p.best || 0, p.streak);
    p.correct = (p.correct || 0) + 1;
    masteryOnCorrect(room, msLeft, t.totalMs);     // V4: fast+correct heats the room up
    io.to(room.code).emit("turn_result", { type: "correct", playerId: p.id, msLeft });
    io.to(room.code).emit("sfx", { name: "correct", streak: p.streak });
    if (t.boss) {                                   // BOSS DOWN → +1 heart, capped at the room's starting hearts
      bumpMastery(room, 3);
      if (p.hearts < room.settings.hearts) {
        p.hearts++;
        io.to(room.code).emit("heart_gain", { playerId: p.id, hearts: p.hearts, name: p.name });
        sys(room, `👑💖 ${p.name} SLAYED the boss word "${word}" — +1 heart!`, "good");
      } else {
        sys(room, `👑 ${p.name} slayed the boss word "${word}" at full health — pure style points.`, "good");
      }
      broadcastRoom(room);
    } else {
      sys(room, `✅ ${p.name} spelled "${word}" — ${rand(PRAISE)}${p.streak >= 3 ? ` 🔥x${p.streak}` : ""}`, "good");
    }
    endTurn(room);
    passBombCorrect(room);                          // correct spell: pass on, no explosion, timer ramps up
  } else {
    p.streak = 0;                                   // wrong spelling: drain the timer to 0 and explode now
    t.started = false;
    clearTypingPreview(room);
    const roast = rand(ROASTS);
    io.to(room.code).emit("turn_result", { type: "wrong", playerId: p.id });
    io.to(room.code).emit("fuse", { frac: 1, seconds: 0, label: "BOOM", warn: "BOOM!" });
    io.to(room.code).emit("sfx", { name: "wrong" });
    io.to(room.code).emit("explosion_reveal", { type: "wrong", name: p.name, guess: guess || "(nothing)", word, roast });
    explodeBomb(room, `❌ ${p.name} wrote "${escapeHtml(guess || "(nothing)")}" — it was "${word}". ${roast}`);
  }
}

function timeoutTurn(room) {
  const t = room.turn; if (!t) return;
  const p = playerById(room, t.playerId);
  p.streak = 0;
  t.started = false;
  clearTypingPreview(room);
  const word = t.words[t.wordIdx];
  const roast = rand(ROASTS);
  io.to(room.code).emit("turn_result", { type: "timeout", playerId: p.id });
  io.to(room.code).emit("fuse", { frac: 1, seconds: 0, label: "BOOM", warn: "BOOM!" });
  io.to(room.code).emit("explosion_reveal", { type: "timeout", name: p.name, guess: "(nothing)", word, roast });
  explodeBomb(room, `⏰ ${p.name} ${rand(TIMEOUT_LINES)} It was "${word}". ${roast}`);
}

function endTurn(room) { if (room.turn) room.turn.started = false; io.to(room.code).emit("typing_close"); clearTypingPreview(room); }

/* pick who the bomb goes to next, per turn style (Passed Bomb / Hot Seat) */
function pickNextHolder(room) {
  if (room.settings.turnStyle === "hotseat") {
    const conn = connectedAlive(room);
    const alive = conn.length ? conn : alivePlayers(room);
    const pool = alive.length > 1 ? alive.filter(p => p.id !== room.holder) : alive;
    const next = rand(pool).id;
    sys(room, `🎲 The bomb spins… and picks ${playerById(room, next).name}!`, "boom");
    return next;
  }
  return nextAlive(room, room.holder);
}

/* generic pass with no pressure change — used when a turn is aborted (e.g. holder disconnects) */
function passBomb(room) {
  if (!room.running) return;
  io.to(room.code).emit("typing_close");
  clearTypingPreview(room);
  const next = pickNextHolder(room);
  setTimeout(() => startTurn(room, next), 700);
}

/* successful spell: ramp pressure for THIS round, then pass with the new (shorter, floor-clamped) timer */
function passBombCorrect(room) {
  rewardCorrectSpell(room);                                       // V3: difficulty rises only after clean spelling
  if (!room.running) return;
  const next = pickNextHolder(room);
  setTimeout(() => startTurn(room, next), 700);
}

/* ---------------- hearts / elimination / explosion ---------------- */
function loseHeart(room, p, msg) {
  p.hearts = Math.max(0, p.hearts - 1);
  if (msg) sys(room, msg, "bad");
  io.to(room.code).emit("hit", { playerId: p.id, hearts: p.hearts });
  if (p.hearts <= 0) {
    p.alive = false; room.eliminationOrder.push(p.id); p.outRound = room.round;
    if (room.settings.ghosts) { p.ghost = true; sys(room, `👻 ${p.name} is out — now haunting the lobby!`, "ghost"); }
    else sys(room, `💀 ${p.name} is eliminated!`, "bad");
  }
  broadcastRoom(room);
  const alive = alivePlayers(room);
  if (alive.length <= (room.players.length === 1 ? 0 : 1)) { gameOver(room); return; }
  if (alive.length === 2 && !room.duelAnnounced) { room.duelAnnounced = true; io.to(room.code).emit("sfx", { name: "duel" }); sys(room, "⚔️ FINAL DUEL — two spellers remain!", "boom"); }
}

function explodeBomb(room, message) {
  if (!room.running || !room.turn) return;       // <-- guard: already exploded / turn already resolved
  const holderId = room.turn.playerId;
  const p = playerById(room, holderId);
  const lethal = p.hearts <= 1;                  // this boom will eliminate them — the client goes bigger
  room.turn = null;                              // clear FIRST so no other path can fire a second explosion
  io.to(room.code).emit("typing_close");
  clearTypingPreview(room);
  io.to(room.code).emit("sfx", { name: "explosion" });
  io.to(room.code).emit("boom", { playerId: holderId, lethal });
  if (message) sys(room, message, "bad");
  sys(room, `💥 KABOOM! The bomb exploded in ${p.name}'s hands!`, "boom");
  loseHeart(room, p, null);                      // <-- exactly one heart lost per explosion
  if (!room.running) return;                     // game may have just ended (elimination/winner)
  punishMistake(room, true);                         // V3: explosions ease difficulty instead of raising it
  masteryOnMistake(room, true);                      // V4: a boom cools the room hard and resets the lobby streak
  room.round++;
  room.roundPasses = 0;                          // fresh round: timer pressure resets to base
  sys(room, "📉 Boom penalty: next words ease up and difficulty progression slows.", "bad");
  const alive = alivePlayers(room);
  const pool = connectedAlive(room);
  const nextP = rand(pool.length ? pool : alive);
  sys(room, `💣 Round ${room.round}! The bomb lands on ${nextP.name}…`, "boom");
  io.to(room.code).emit("sfx", { name: "roundStart" });
  setTimeout(() => startTurn(room, nextP.id), 1200);
}

function gameOver(room) {
  room.running = false; endTurn(room);
  stopTicker(room);
  const winner = alivePlayers(room)[0] || null;
  const order = [...(winner ? [winner.id] : []), ...room.eliminationOrder.slice().reverse()];
  const standings = order.map(id => playerById(room, id)).filter(Boolean).map(pl => ({ name: pl.name, color: pl.color }));
  io.to(room.code).emit("game_over", { winnerName: winner ? winner.name : "Nobody", standings });
  grantGameRewards(room);
  broadcastRoom(room);
  // After the results linger for a bit, pull everyone back to the lobby together.
  clearTimeout(room.lobbyTimer);
  room.lobbyTimer = setTimeout(() => {
    const r = rooms.get(room.code);
    if (!r || r.running) return;
    io.to(r.code).emit("back_to_lobby");
  }, 15000);
}

/* =====================================================================
   EVERYONE SPELLS — same word, secret simultaneous answers, big reveal
   ===================================================================== */
function startEveryoneRound(room) {
  if (!room.running) return;
  if (!connectedAlive(room).length) {
    room.es = null; room.resumePending = true;
    sys(room, "⏸️ Everyone lost connection — waiting for someone to return…", "bad");
    broadcastRoom(room);
    return;
  }
  clearTypingPreview(room);
  const chaos = maybeChaos(room);
  const word = pickWords(room, 1)[0];
  let totalMs = computeTurnMs(room, [word]);
  if (chaos && chaos.id === "speed") totalMs = Math.round(Math.max(computeTurnMs(room, [word]) * 0.65, totalMs * 0.6));
  room.es = { word, answers: new Map(), deadline: now() + totalMs, chaos: chaos ? chaos.id : null, totalMs };
  broadcastRoom(room);
  io.to(room.code).emit("es_round_start", { round: room.round, tier: TIERS[room.tier], turnTime: totalMs / 1000, chaos: chaos ? chaos.label : null });
  if (chaos) sys(room, `🌀 CHAOS: ${chaos.label}`, "boom");
  // V3: one shared lobby prompt; everyone hears what is being spelled.
  io.to(room.code).emit("speak_word", { word, volume: 1, robot: chaos === "robot" });
  io.to(room.code).emit("typing_open", { deadline: room.es.deadline, everyone: true });
  setTimeout(() => resolveEveryoneRound(room), totalMs + 50);
}
function esSubmit(room, socketId, guess) {
  if (!room.es) return;
  const p = playerById(room, socketId); if (!p || !p.alive) return;
  if (!room.es.answers.has(socketId)) room.es.answers.set(socketId, (guess || "").trim().toLowerCase());
}
function resolveEveryoneRound(room) {
  if (!room.es || !room.running) return;
  const { word } = room.es;
  const results = [];
  alivePlayers(room).filter(p => p.connected !== false).forEach(p => {
    const guess = room.es.answers.get(p.id);
    const correct = guess === word.toLowerCase();
    results.push({ name: p.name, guess: guess || "(no answer)", correct });
    if (!correct) { p.streak = 0; loseHeart(room, p, `❌ ${p.name} wrote "${escapeHtml(guess || "(nothing)")}" — ${rand(ROASTS)}`); }
    else { p.streak = (p.streak || 0) + 1; p.best = Math.max(p.best || 0, p.streak); p.correct = (p.correct || 0) + 1; sys(room, `✅ ${p.name} spelled it — ${rand(PRAISE)}`, "good"); }
  });
  io.to(room.code).emit("es_reveal", { word, results });
  io.to(room.code).emit("typing_close");
  const anyWrong = results.some(r => !r.correct);
  const allCorrect = results.length > 0 && results.every(r => r.correct);
  if (anyWrong) { punishMistake(room, false); masteryOnMistake(room, false); }
  if (allCorrect) { rewardCorrectSpell(room); bumpMastery(room, MASTERY_GAIN); room.lobbyStreak = (room.lobbyStreak || 0) + 1; }
  room.es = null; room.round++;
  if (!room.running) return;
  setTimeout(() => startEveryoneRound(room), 2600);
}

/* ---------------- server tick: bomb-timer pressure + the one explosion trigger ---------------- */
function startTicker(room) {
  stopTicker(room);
  room.tickHandle = setInterval(() => {
    if (!room.running) return;
    const t = room.turn;
    if (room.settings.turnStyle !== "everyone" && t && t.started && t.deadline) {
      const elapsed = t.totalMs - (t.deadline - now());
      const frac = Math.max(0, Math.min(1, elapsed / t.totalMs));
      io.to(room.code).emit("fuse", {
        frac,
        seconds: room.settings.bombTimer === "visible" ? Math.max(0, (t.deadline - now()) / 1000) : null,
        label: room.settings.bombTimer === "mostly" ? (frac < .4 ? "stable" : frac < .7 ? "warm" : frac < .9 ? "HOT" : "CRITICAL") : null,
        warn: frac > .85 ? rand(WARNINGS) : null
      });
      if (now() >= t.deadline) timeoutTurn(room);  // <-- the ONLY place a timeout-explosion is triggered
    }
  }, TICK_MS);
}
function stopTicker(room) { if (room.tickHandle) clearInterval(room.tickHandle); room.tickHandle = null; }

/* Final removal after the reconnect grace window expires (or for players
   with no rejoin identity). Mirrors the old immediate-removal behavior. */
function removePlayerNow(room, p) {
  clearTimeout(p.dcTimer); p.dcTimer = null;
  const idx = room.players.indexOf(p);
  if (idx === -1) return;
  room.players.splice(idx, 1);
  sys(room, `👋 ${p.name} left.`);
  if (room.hostId === p.id) {
    const next = room.players.find(pl => pl.connected !== false) || room.players[0];
    room.hostId = next ? next.id : null;
  }
  if (room.players.length === 0) { stopTicker(room); clearTimeout(room.lobbyTimer); rooms.delete(room.code); return; }
  if (room.running && room.turn && room.turn.playerId === p.id) passBomb(room);
  if (room.running && p.alive && alivePlayers(room).length <= 1) { broadcastRoom(room); gameOver(room); return; }
  broadcastRoom(room);
}

function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }

/* =====================================================================
   SOCKET WIRING
   ===================================================================== */
io.on("connection", socket => {
  let roomCodeRef = null;
  // light per-socket rate limiting: true = "too fast, ignore this one"
  const lastAt = {};
  function tooFast(key, ms) {
    const now = Date.now();
    if (lastAt[key] && now - lastAt[key] < ms) return true;
    lastAt[key] = now; return false;
  }

  socket.on("create_room", ({ name, avatar, pid }) => {
    if (tooFast("create_room", 1500)) return;
    let code; do { code = roomCode(); } while (rooms.has(code));
    const room = newRoom(code); rooms.set(code, room);
    joinRoom(socket, room, name, true, avatar, pid);
  });

  socket.on("join_room", ({ code, name, avatar, pid }) => {
    const room = rooms.get((code || "").toUpperCase());
    if (!room) return socket.emit("error_msg", "Room not found. Check the code and try again.");
    // Same person coming back (page reload, new tab, iOS re-opened the site)?
    // Resume their held seat instead of rejecting them or making them spectate.
    if (pid && room.players.some(pl => pl.profileId === pid && pl.connected === false)) {
      return resumeSeat(socket, room, pid);
    }
    if (room.running) return joinSpectator(socket, room, name);   // late arrivals watch live instead of bouncing
    if (room.players.length >= 8) return socket.emit("error_msg", "Room is full (8 players max).");
    if (room.players.some(p => p.name.toLowerCase() === (name || "").trim().toLowerCase()))
      return socket.emit("error_msg", "That name is taken in this room.");
    joinRoom(socket, room, name, false, avatar, pid);
  });

  function joinRoom(socket, room, name, isHost, avatar, pid) {
    roomCodeRef = room.code; socket.join(room.code);
    const prof = getProfile(pid, name, avatar);
    const player = { id: socket.id, name: (name || "Player").trim().slice(0, 12) || "Player",
      connected: true, dcTimer: null,
      avatar: allowedAvatar(prof, avatar),
      color: COLORS[room.players.length % COLORS.length], hearts: room.settings.hearts,
      alive: true, ghost: false, streak: 0, best: 0,
      profileId: prof ? prof.id : null, correct: 0, outRound: null,
      frame: prof ? prof.equipped.frame : "none",
      bombSkin: prof ? prof.equipped.bomb : "classic",
      arrowSkin: prof ? prof.equipped.arrow : "classic" };
    room.players.push(player);
    if (isHost) room.hostId = socket.id;
    socket.emit("joined", { code: room.code, you: socket.id, host: isHost });
    broadcastRoom(room);
    sys(room, `👋 ${player.name} joined the lobby.`);
  }

  function joinSpectator(socket, room, name) {
    if (room.spectators.length >= 20) return socket.emit("error_msg", "Spectator seats are full for this room.");
    roomCodeRef = room.code; socket.join(room.code);
    const spec = { id: socket.id, name: (name || "Guest").trim().slice(0, 12) || "Guest" };
    room.spectators.push(spec);
    socket.emit("joined", { code: room.code, you: socket.id, spectator: true });
    broadcastRoom(room);
    sys(room, `👀 ${spec.name} is watching.`);
  }

  /* ---------------- reconnect: resume a held seat ---------------- */
  socket.on("rejoin_room", ({ code, pid } = {}) => {
    const room = rooms.get((code || "").toUpperCase());
    if (!room || !pid) return socket.emit("rejoin_failed");
    if (!room.players.some(pl => pl.profileId === pid && pl.connected === false)) return socket.emit("rejoin_failed");
    resumeSeat(socket, room, pid);
  });

  function resumeSeat(socket, room, pid) {
    const p = room.players.find(pl => pl.profileId === pid && pl.connected === false);
    if (!p) return socket.emit("rejoin_failed");
    clearTimeout(p.dcTimer); p.dcTimer = null;
    const oldId = p.id;
    p.id = socket.id; p.connected = true;
    // Re-point every reference that used the old socket id.
    if (room.hostId === oldId) room.hostId = socket.id;
    if (room.holder === oldId) room.holder = socket.id;
    room.eliminationOrder = room.eliminationOrder.map(id => (id === oldId ? socket.id : id));
    if (room.es && room.es.answers.has(oldId)) { room.es.answers.set(socket.id, room.es.answers.get(oldId)); room.es.answers.delete(oldId); }
    roomCodeRef = room.code; socket.join(room.code);
    socket.emit("joined", { code: room.code, you: socket.id, host: room.hostId === socket.id, rejoined: true });
    sys(room, `🔌 ${p.name} reconnected.`);
    broadcastRoom(room);
    // Catch the rejoiner up on a live turn so their screen isn't blank.
    if (room.running && room.turn) {
      const t = room.turn;
      const hp = playerById(room, t.playerId);
      socket.emit("turn_start", {
        playerId: t.playerId, name: hp ? hp.name : "?",
        wordLength: (t.words[t.wordIdx] || "").length,
        tier: TIERS[room.tier], round: room.round,
        chaos: null, turnTime: t.totalMs / 1000, boss: !!t.boss, resync: true
      });
      if (t.started && t.deadline) socket.emit("typing_open", { deadline: t.deadline, playerId: t.playerId });
    }
    // If the whole lobby had dropped and the game paused, this player restarts it.
    if (room.running && room.resumePending) {
      room.resumePending = false;
      if (room.settings.turnStyle === "everyone") setTimeout(() => startEveryoneRound(room), 900);
      else setTimeout(() => startTurn(room, p.id), 900);
    }
  }

  socket.on("update_settings", settings => {
    const room = rooms.get(roomCodeRef); if (!room || room.hostId !== socket.id || room.running) return;
    Object.assign(room.settings, settings);
    room.players.forEach(p => p.hearts = room.settings.hearts);
    broadcastRoom(room);
  });

  socket.on("start_game", () => {
    const room = rooms.get(roomCodeRef); if (!room || room.hostId !== socket.id || room.running) return;
    clearTimeout(room.lobbyTimer);
    if (room.players.length < 1) return;
    room.players.forEach(p => { p.hearts = room.settings.hearts; p.alive = true; p.ghost = false; p.streak = 0; p.best = 0; p.correct = 0; p.outRound = null; });
    room.startedCount = room.players.length;
    room.running = true; room.round = 1; room.passes = 0; room.roundPasses = 0; room.difficultyProgress = 0; room.mistakeLock = 0; room.mistakeEase = 0; room.eliminationOrder = []; room.duelAnnounced = false;
    room.mastery = 0; room.lobbyStreak = 0; room.masteryStage = 0; room.bossCooldown = 2; // small grace: no boss in the first couple of turns
    room.usedWords = new Set(); // recentWords is NOT reset — anti-repeat carries across rematches
    room.tier = room.settings.growth === "evil" ? 1 : 0;
    startTicker(room);
    io.to(room.code).emit("sfx", { name: "roundStart" });
    if (room.settings.turnStyle === "everyone") {
      sys(room, "📢 EVERYONE SPELLS — same word, secret answers, big reveal.", "boom");
      broadcastRoom(room);
      setTimeout(() => startEveryoneRound(room), 900);
    } else {
      const firstPool = connectedAlive(room);
      const first = rand(firstPool.length ? firstPool : alivePlayers(room)).id;
      if (room.settings.turnStyle === "hotseat") sys(room, "🎲 HOT SEAT — the bomb picks a random victim every time.", "boom");
      sys(room, `💣 Round 1! The bomb lands on ${playerById(room, first).name}…`, "boom");
      broadcastRoom(room);
      setTimeout(() => startTurn(room, first), 900);
    }
  });

  socket.on("submit_answer", ({ text }) => {
    const room = rooms.get(roomCodeRef); if (!room || !room.running) return;
    if (room.settings.turnStyle === "everyone") esSubmit(room, socket.id, text);
    else submitAnswer(room, socket.id, text);
  });

  socket.on("typing_preview", ({ text }) => {
    const room = rooms.get(roomCodeRef); const t = room && room.turn;
    if (!room || !room.running || !t || t.playerId !== socket.id || !t.started) return;
    const p = playerById(room, socket.id); if (!p || !p.alive) return;
    const clean = sanitizePreviewText(text);
    io.to(room.code).emit("typing_preview", { playerId: socket.id, name: p.name, text: clean });
  });

  socket.on("request_repeat", () => {
    const room = rooms.get(roomCodeRef); const t = room && room.turn;
    if (!t || t.playerId !== socket.id || t.repeatUsed || !t.started || t.chaos === "norepeat") return;
    t.repeatUsed = true;
    // Repeat is also lobby-wide so the group stays involved.
    io.to(room.code).emit("speak_word", { word: t.words[t.wordIdx], volume: 1, robot: t.chaos === "robot" });
  });

  socket.on("ghost_power", ({ type }) => {
    const room = rooms.get(roomCodeRef); if (!room || !room.running) return;
    const p = playerById(room, socket.id); if (!p || !p.ghost) return;
    if (type === "boo") { io.to(room.code).emit("sfx", { name: "spooky" }); sys(room, `👻 ${p.name} ${rand(GHOST_WHISPERS)}`, "ghost"); }
    else if (type === "fake") { io.to(room.code).emit("sfx", { name: "explosion" }); io.to(room.code).emit("boom", { fake: true }); sys(room, `💥 …that was a FAKE explosion. ${p.name} is giggling.`, "ghost"); }
    else if (type === "shake") { io.to(room.code).emit("rattle"); sys(room, `🫨 ${p.name} rattles the bomb!`, "ghost"); }
    else if (type === "emoji") sys(room, `${p.name} reacts: ${rand(GHOST_EMOJI)}${rand(GHOST_EMOJI)}${rand(GHOST_EMOJI)}`, "ghost");
  });

  socket.on("play_again", () => {
    const room = rooms.get(roomCodeRef); if (!room || room.hostId !== socket.id) return;
    clearTimeout(room.lobbyTimer);
    room.running = false; broadcastRoom(room);
    io.to(room.code).emit("back_to_lobby");
  });

  /* ---------------- progression: profile / shop / equip / leaderboard / daily ---------------- */
  let myPid = null;

  socket.on("profile_hello", ({ pid, name, avatar } = {}) => {
    if (tooFast("profile_hello", 500)) return;
    const prof = getProfile(pid, name, avatar);
    if (!prof) return socket.emit("error_msg", "Could not load your profile.");
    myPid = prof.id;
    socket.emit("profile_data", {
      profile: publicProfile(prof),
      catalog: SHOP,
      freeAvatars: FREE_AVATARS,
      daily: dailySummary(prof)
    });
  });

  function myProfile() { return myPid ? profiles.get(myPid) : null; }

  /* keep the player's live room entry in sync when they equip something mid-lobby */
  function syncRoomCosmetics(prof) {
    const room = rooms.get(roomCodeRef); if (!room) return;
    const p = room.players.find(pl => pl.id === socket.id); if (!p) return;
    p.avatar = allowedAvatar(prof, prof.equipped.avatar);
    p.frame = prof.equipped.frame; p.bombSkin = prof.equipped.bomb; p.arrowSkin = prof.equipped.arrow;
    broadcastRoom(room);
  }

  socket.on("shop_buy", ({ itemId } = {}) => {
    if (tooFast("shop_buy", 300)) return;
    const prof = myProfile();
    if (!prof) return socket.emit("shop_result", { ok: false, error: "No profile loaded." });
    const item = ALL_SHOP_ITEMS.find(it => it.id === itemId);
    if (!item) return socket.emit("shop_result", { ok: false, error: "That item does not exist." });
    const bucket = prof.owned[OWNED_KEY[item.type]];
    if (bucket.includes(item.id)) return socket.emit("shop_result", { ok: false, error: "You already own that." });
    if (prof.coins < item.price) return socket.emit("shop_result", { ok: false, error: "Not enough coins yet — play a game or the daily!" });
    prof.coins -= item.price;
    bucket.push(item.id);
    // instant gratification: equip what you just bought
    if (item.type === "avatar") prof.equipped.avatar = item.emoji;
    else prof.equipped[item.type] = item.key;
    saveProfiles();
    syncRoomCosmetics(prof);
    socket.emit("shop_result", { ok: true, item, profile: publicProfile(prof) });
  });

  socket.on("equip", ({ type, value } = {}) => {
    if (tooFast("equip", 150)) return;
    const prof = myProfile(); if (!prof) return;
    if (type === "avatar") {
      if (!ownsAvatar(prof, value)) return;
      prof.equipped.avatar = value;
    } else if (type === "frame" || type === "bomb" || type === "arrow") {
      if (!ownsKey(prof, type, value)) return;
      prof.equipped[type] = value;
    } else return;
    saveProfiles();
    syncRoomCosmetics(prof);
    socket.emit("profile_update", { profile: publicProfile(prof) });
  });

  socket.on("leaderboard_get", () => {
    if (tooFast("leaderboard_get", 800)) return;
    const rows = [...profiles.values()]
      .filter(p => (p.lp || 0) > 0)
      .sort((a, b) => (b.lp - a.lp) || (b.wins - a.wins) || (b.totalCorrect - a.totalCorrect))
      .slice(0, 50)
      .map(p => ({ id: p.id, name: p.name, avatar: p.equipped.avatar, frame: p.equipped.frame, lp: p.lp, wins: p.wins }));
    const myRank = myPid ? rows.findIndex(r => r.id === myPid) + 1 : 0;
    socket.emit("leaderboard_data", { rows: rows.map(({ id, ...r }, i) => ({ ...r, rank: i + 1, you: id === myPid })), myRank });
  });

  socket.on("daily_leaderboard_get", () => {
    if (tooFast("daily_leaderboard_get", 800)) return;
    const today = todayKey();
    // everyone who completed TODAY's challenge, ranked: most correct, then fastest time as tie-breaker
    const rows = [...profiles.values()]
      .filter(p => p.daily && p.daily.lastDate === today && (p.daily.todayCorrect || 0) > 0)
      .sort((a, b) => (b.daily.todayCorrect - a.daily.todayCorrect) ||
        ((a.daily.todayMs == null ? Infinity : a.daily.todayMs) - (b.daily.todayMs == null ? Infinity : b.daily.todayMs)))
      .slice(0, 50)
      .map(p => ({ id: p.id, name: p.name, avatar: p.equipped.avatar, frame: p.equipped.frame,
        correct: p.daily.todayCorrect, ms: p.daily.todayMs, streak: p.daily.streak || 0 }));
    const myRank = myPid ? rows.findIndex(r => r.id === myPid) + 1 : 0;
    socket.emit("daily_leaderboard_data", {
      date: today,
      rows: rows.map(({ id, ...r }, i) => ({ ...r, rank: i + 1, you: id === myPid })),
      myRank
    });
  });

  socket.on("daily_get", () => {
    const prof = myProfile();
    socket.emit("daily_data", dailySummary(prof));
  });

  socket.on("daily_start", () => {
    if (tooFast("daily_start", 1000)) return;
    const prof = myProfile();
    if (!prof) return socket.emit("error_msg", "No profile loaded.");
    const today = todayKey();
    if (prof.daily.lastDate === today) return socket.emit("daily_data", dailySummary(prof));
    const words = dailyWords(today);
    // Resume a saved run from earlier today instead of restarting from zero.
    const prog = prof.daily.progress;
    if (prof.daily.startedDate === today && prog && prog.date === today) {
      return socket.emit("daily_words", {
        date: today, words,
        resume: (prog.answers || []).slice(0, words.length),
        activeMs: Math.max(0, Number(prog.activeMs) || 0)
      });
    }
    prof.daily.startedDate = today; prof.daily.startedAt = Date.now();
    prof.daily.progress = { date: today, answers: [], activeMs: 0 };
    saveProfiles();
    socket.emit("daily_words", { date: today, words });
  });

  /* Mid-run progress save — called after every answered word so leaving the page,
     switching tabs, or closing the app never loses the day's run. */
  socket.on("daily_progress", ({ answers, activeMs } = {}) => {
    const prof = myProfile();
    if (!prof) return;
    const today = todayKey();
    if (prof.daily.lastDate === today) return;                 // already completed today
    if (prof.daily.startedDate !== today) return;              // no run started today
    const words = dailyWords(today);
    const clean = (Array.isArray(answers) ? answers : [])
      .slice(0, words.length)
      .map(a => String(a || "").slice(0, 64));
    const prev = prof.daily.progress && prof.daily.progress.date === today ? prof.daily.progress : { answers: [] };
    if (clean.length < (prev.answers || []).length) return;    // never let a stale client rewind progress
    prof.daily.progress = { date: today, answers: clean, activeMs: Math.max(0, Math.min(Number(activeMs) || 0, 36e5)) };
    saveProfiles();
  });

  socket.on("daily_submit", ({ answers, activeMs } = {}) => {
    const prof = myProfile();
    if (!prof) return socket.emit("error_msg", "No profile loaded.");
    const today = todayKey();
    if (prof.daily.lastDate === today) return socket.emit("daily_data", dailySummary(prof));
    if (prof.daily.startedDate !== today) return socket.emit("error_msg", "Start today's challenge first.");
    const words = dailyWords(today);
    const given = Array.isArray(answers) ? answers : [];
    const results = words.map((w, i) => {
      const guess = String(given[i] || "").trim().toLowerCase();
      return { word: w, guess, correct: guess === w.toLowerCase() };
    });
    const correct = results.filter(r => r.correct).length;
    const perfect = correct === words.length;
    // The daily is untimed and resumable, so wall-clock time since daily_start can span hours.
    // For the "fastest run" tie-break we use active spelling time (summed while a word was on
    // screen), capped by the server-measured wall clock and a sanity ceiling of 1 hour.
    const wallMs = prof.daily.startedAt ? Math.max(0, Date.now() - prof.daily.startedAt) : null;
    let elapsedMs = Math.max(0, Math.min(Number(activeMs) || 0, 36e5));
    if (wallMs != null) elapsedMs = Math.min(elapsedMs, wallMs);
    if (!elapsedMs) elapsedMs = wallMs;
    // streak: continues only if you also completed yesterday (4+ of 7 keeps it alive)
    const yest = new Date(Date.now() - 864e5).toISOString().slice(0, 10);
    if (correct >= 4) prof.daily.streak = (prof.daily.lastDate === yest ? (prof.daily.streak || 0) : 0) + 1;
    else prof.daily.streak = 0;
    const streakCoins = Math.min(prof.daily.streak, DAILY_STREAK_CAP) * DAILY_STREAK_COIN_STEP;
    const coins = correct * DAILY_COINS_PER_CORRECT + (perfect ? DAILY_PERFECT_COINS : 0) + streakCoins;
    const lp = perfect ? DAILY_PERFECT_LP : (correct >= 4 ? DAILY_GOOD_LP : 0);
    prof.daily.lastDate = today;
    prof.daily.progress = null; // run finished — clear the mid-run save
    prof.daily.total = (prof.daily.total || 0) + 1;
    prof.daily.todayCorrect = correct;
    prof.daily.todayMs = elapsedMs;
    // track personal best (more correct wins; on a tie, faster time wins)
    const better = correct > (prof.daily.bestCorrect || 0) ||
      (correct === (prof.daily.bestCorrect || 0) && elapsedMs != null &&
       (prof.daily.bestMs == null || elapsedMs < prof.daily.bestMs));
    if (better) { prof.daily.bestCorrect = correct; prof.daily.bestMs = elapsedMs; prof.daily.bestDate = today; }
    prof.totalCorrect = (prof.totalCorrect || 0) + correct;
    prof.coins += coins; prof.lp += lp;
    prof.daily.startedAt = 0;
    saveProfiles();
    socket.emit("daily_result", {
      correct, outOf: words.length, perfect, coins, lp, streakCoins,
      streak: prof.daily.streak, elapsedMs, results, profile: publicProfile(prof)
    });
  });

  socket.on("disconnect", () => {
    const room = rooms.get(roomCodeRef); if (!room) return;
    const sIdx = room.spectators.findIndex(s => s.id === socket.id);
    if (sIdx !== -1) {
      const [gone] = room.spectators.splice(sIdx, 1);
      sys(room, `👀 ${gone.name} stopped watching.`);
      broadcastRoom(room);
      return;
    }
    const p = room.players.find(pl => pl.id === socket.id);
    if (!p) return;
    // No rejoin identity → old behavior: remove immediately.
    if (!p.profileId) { removePlayerNow(room, p); return; }
    // MOBILE GRACE: locked screens, backgrounded tabs, and network blips all
    // drop the socket. Hold the seat and let the same profile reclaim it.
    p.connected = false;
    sys(room, `📵 ${p.name} lost connection — holding their seat…`);
    if (room.hostId === socket.id) {
      const other = room.players.find(pl => pl.connected !== false);
      if (other) room.hostId = other.id;   // lobby stays controllable while they're away
    }
    if (room.running && room.turn && room.turn.playerId === socket.id) passBomb(room);
    broadcastRoom(room);
    clearTimeout(p.dcTimer);
    p.dcTimer = setTimeout(() => {
      const r = rooms.get(room.code);
      if (!r || p.connected) return;
      removePlayerNow(r, p);
    }, room.running ? 75000 : 30000);
  });
});

initStorage().finally(() => {
  server.listen(PORT, () => console.log(`SpellBomb online — listening on port ${PORT}`));
});
// flush any pending profile writes if the process is asked to stop
process.on("SIGTERM", () => { clearTimeout(saveHandle); flushProfiles(); setTimeout(()=>process.exit(0), 500); });
