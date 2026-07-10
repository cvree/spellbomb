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
app.get("/api/words", (req, res) => res.json({ tiers: TIERS, categories: WORDS }));
const PORT = process.env.PORT || 3000;

/* ---------------- word data (mirrors the design brief) ---------------- */
const TIERS = ["Easy", "Medium", "Hard", "Evil"];
const TIER_TIME = [8, 6, 5, 4]; // base seconds per turn before length/fairness bonuses
const WORDS = {
  normal: {
    0: ["apple","water","table","music","school","banana","orange","happy","pencil","window","garden","yellow","monkey","rocket","summer","winter","pocket","market","button","ladder","mirror","basket","candle","jungle"],
    1: ["awkward","journey","enough","foreign","rhythm","answer","believe","cousin","february","island","neighbor","tomorrow","calendar","umbrella","chocolate","adventure","favorite","surprise","whistle","squirrel","knuckle","stubborn","curious","mystery"],
    2: ["silhouette","mischievous","camouflage","questionnaire","entrepreneur","conscience","maintenance","restaurant","privilege","separate","definitely","embarrass","occurrence","necessary","guarantee","bureaucracy","miniature","pronunciation","acknowledgment","surveillance"],
    3: ["onomatopoeia","conscientious","worcestershire","otorhinolaryngology","antidisestablishmentarianism","supercalifragilisticexpialidocious","triskaidekaphobia","floccinaucinihilipilification","chiaroscuro","connoisseur"]
  },
  meme: {
    0: ["vibe","yeet","drip","based","sigma","goated","cringe","salty","bet","flex","ghosted","simp","stan","mood","slay","bruh","noob","toxic","troll","viral","meme","spam"],
    1: ["unhinged","ratio","gaslight","doomscroll","delulu","clout","streamer","hashtag","trending","cancelled","podcast","filter","emoji","subtweet","lurker","mainstream","glitch","upload","rizz","mewing","lowkey","highkey"],
    2: ["shenanigans","bamboozled","kerfuffle","copypasta","influencer","monetize","aesthetic","parasocial","brainrot","notification","subscription","verification","engagement","clickbait","misinformation","livestream","unsubscribe","screenshot","compilation","shadowban"],
    3: ["discombobulated","flabbergasted","absquatulate","cattywampus","lollygagging","snollygoster","widdershins","brouhaha","hullabaloo","persnickety"]
  },
  school: {
    0: ["ruler","teacher","eraser","recess","folder","locker","crayon","notebook","chalk","backpack","marker","lunchbox","essay","grade","desk","stapler","binder","poster","spelling","reading","pastel","report"],
    1: ["algebra","grammar","science","library","principal","homework","subject","geometry","history","geography","chemistry","biology","physics","semester","syllabus","paragraph","sentence","calculator","dictionary","assignment","detention","cafeteria","gymnasium","fraction"],
    2: ["photosynthesis","mitochondria","parallelogram","bibliography","hypotenuse","isosceles","metamorphosis","circumference","denominator","quadrilateral","thesaurus","encyclopedia","perpendicular","equilibrium","chlorophyll","punctuation","apostrophe","exaggerate","curriculum","archaeologist"],
    3: ["chrysanthemum","hieroglyphics","pterodactyl","trigonometry","baccalaureate","valedictorian","mnemonic","deoxyribonucleic","archaeopteryx","epistemology"]
  },
  medical: {
    0: ["nurse","fever","clinic","tablet","doctor","bandage","pulse","cough","sneeze","tissue","vitamin","germ","virus","brain","heart","lungs","elbow","ankle","bruise","blister","dentist","checkup"],
    1: ["stomach","allergy","vaccine","symptom","therapy","muscle","appendix","asthma","bacteria","digestion","fracture","hygiene","immune","infection","medicine","nausea","oxygen","skeleton","surgery","thermometer","tonsils","vertigo","wheelchair","dosage"],
    2: ["pneumonia","diarrhea","arthritis","migraine","anesthesia","hemorrhage","cardiologist","dehydration","epidemic","laryngitis","ligament","metabolism","pediatrician","prescription","quarantine","respiratory","stethoscope","tourniquet","vaccination","physician"],
    3: ["otorhinolaryngology","ophthalmologist","sphygmomanometer","subcutaneous","gastroenterologist","electroencephalogram","immunodeficiency","staphylococcus","anesthesiologist","myocardium"]
  },
  animals: {
    0: ["tiger","zebra","panda","eagle","shark","whale","otter","camel","koala","gecko","moose","bison","raven","cobra","llama","sloth","ferret","badger","beaver","falcon","turtle","donkey","walrus","hyena"],
    1: ["penguin","dolphin","giraffe","ostrich","raccoon","cheetah","leopard","gorilla","hamster","hedgehog","jaguar","kangaroo","lobster","meerkat","octopus","panther","pelican","platypus","reindeer","scorpion","toucan","vulture","weasel","iguana"],
    2: ["chameleon","orangutan","porcupine","rhinoceros","salamander","tarantula","wolverine","armadillo","barracuda","chinchilla","hippopotamus","porpoise","pheasant","caterpillar","dragonfly","wilderness","avalanche","archipelago","peninsula","tortoise"],
    3: ["coelacanth","axolotl","chihuahua","dachshund","tyrannosaurus","paramecium","bioluminescence","cephalopod","crustacean","invertebrate"]
  },
  food: {
    0: ["pizza","taco","mango","bacon","salad","honey","butter","cookie","donut","waffle","noodle","cheese","grape","lemon","olive","peach","toast","syrup","muffin","pickle","cherry","pasta","bagel","melon"],
    1: ["pretzel","avocado","broccoli","burrito","cinnamon","cupcake","ketchup","lasagna","omelet","pancake","popcorn","sandwich","sausage","smoothie","spinach","tortilla","vanilla","yogurt","oatmeal","granola","coconut","pepperoni","meatball","brownie"],
    2: ["spaghetti","zucchini","guacamole","quesadilla","mozzarella","parmesan","croissant","cappuccino","artichoke","asparagus","cauliflower","mayonnaise","barbecue","macaroni","pistachio","raspberry","tangerine","marshmallow","licorice","espresso"],
    3: ["bouillabaisse","charcuterie","prosciutto","gnocchi","bruschetta","tzatziki","vichyssoise","quinoa","croquembouche","ratatouille"]
  },
  tech: {
    0: ["laptop","robot","pixel","email","wifi","click","screen","mouse","coding","gamer","laser","drone","cable","modem","reboot","webcam","avatar","cursor","folder","backup","widget","gadget"],
    1: ["bluetooth","software","hardware","download","firewall","gigabyte","joystick","monitor","password","router","terabyte","username","website","wireless","console","graphics","headphones","microphone","desktop","ethernet","charging","speaker","antenna","hotspot"],
    2: ["encryption","motherboard","peripheral","processor","resolution","simulation","spreadsheet","semiconductor","cybersecurity","multiplayer","compression","subroutine","firmware","animation","latency","algorithm","bandwidth","gigahertz","cryptocurrency","hologram"],
    3: ["asynchronous","virtualization","nanotechnology","pseudocode","heuristic","steganography","cryptography","obfuscation","middleware","idempotent"]
  },
  overwatch: {
    0: ["tracer","mercy","reaper","sombra","orisa","moira","sigma","echo","ashe","hanzo","genji","zarya","pharah","mauga","venture","juno","reyes","sniper","healer","tank","medic","hitscan","payload","spawn"],
    1: ["widowmaker","roadhog","zenyatta","baptiste","brigitte","torbjorn","symmetra","kiriko","illari","lifeweaver","reinhardt","cassidy","sojourn","ramattra","junkrat","winston","bastion","wrecking","ultimate","cooldown","headshot","deflect","discord","overtime"],
    2: ["overwatch","resurrect","translocator","suppression","annihilation","elimination","flashbang","deflection","ricochet","projectile","barrier","regeneration","immortality","synchronize","counterattack","positioning","crossfire","ability","competitive","reconnaissance"],
    3: ["synchronization","invulnerability","counterintelligence","teleportation","disintegration","reconfiguration","decontamination","overwhelming","unstoppable","annihilator"]
  }
};
const ROASTS = ["The dictionary just filed a complaint.","That spelling was emotionally close.","Invented a new language.","Bro got cooked by the alphabet.","Negative spelling aura.","The bomb did not respect that answer.","Close enough for vibes, not for survival.","Autocorrect could not save you here.","The letters looked at that and left.","Spellcheck just rage quit.","That word is now in witness protection.","Vowels were harmed in that attempt.","A bold reimagining of the English language.","The alphabet would like a word. A correct one."];
const PRAISE = ["CLEAN SPELL 🔥","Certified literate.","Dictionary approved ✅","The bomb respects you.","Effortless. Disgusting. Correct.","Spelled it AND ate.","The alphabet fears you.","Letter-perfect. Literally.","Zero hesitation. All correct.","Spelling bee scouts have been notified."];
const TIMEOUT_LINES = ["froze like a Windows 98 PC.","stared into the void. The void won.","ran out of alphabet time.","was buffering… still buffering…","left the letters on read.","achieved peak deer-in-headlights."];
const WARNINGS = ["FUSE UNSTABLE","PASS IT NOW","IT'S GONNA BLOW","WHY ARE YOU STILL HOLDING IT"];
const GHOST_WHISPERS = ["whispers: sssspell it wrong…","rattles the chains of bad grammar…","haunts the vowels…","boo. that's it. boo."];
const GHOST_EMOJI = ["😂","💀","🍿","👀","🤡","📉"];
const CHAOS_EVENTS = [
  { id: "whisper", label: "🤫 WHISPER ROUND — listen closely" },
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
  // Pull from every category so the daily has real variety day to day.
  const tierPool = t => Object.values(WORDS).flatMap(cat => cat[t] || []);
  // 7 words, ramping in difficulty:
  //   words 1–2: easy → medium, words 3–5: medium → hard, words 6–7: rare but fair.
  const out = [];
  pickFrom(tierPool(0), 1, out);       // word 1: easy
  pickFrom(tierPool(1), 2, out);       // words 2–3: medium
  pickFrom(tierPool(2), 2, out);       // words 4–5: hard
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
function nextAlive(room, fromId) {
  const ids = room.players.map(p => p.id);
  const from = ids.indexOf(fromId);
  for (let s = 1; s <= ids.length; s++) {
    const p = room.players[(from + s) % ids.length];
    if (p.alive) return p.id;
  }
  return fromId;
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

/* ---------------- word pool ---------------- */
function effectiveWordTier(room) {
  // A bomb explosion adds about a 10% chance that the next pick comes from one tier easier.
  // This lets the game ease up without instantly dropping the displayed difficulty tier.
  if (room.tier > 0 && Math.random() < (room.mistakeEase || 0)) return room.tier - 1;
  return room.tier;
}
function pickWords(room, n) {
  const tier = effectiveWordTier(room);
  room.usedWords = room.usedWords || new Set();
  const out = [];
  while (out.length < n) {
    const catKey = room.settings.category === "mix"
      ? rand(Object.keys(WORDS))
      : room.settings.category;
    const category = WORDS[catKey] || WORDS.normal;
    const pool = category[tier] || WORDS.normal[tier] || WORDS.normal[room.tier];
    // Prefer words nobody has heard this game; recycle the pool only when exhausted.
    let fresh = pool.filter(w => !room.usedWords.has(w) && !out.includes(w));
    if (!fresh.length) { pool.forEach(w => room.usedWords.delete(w)); fresh = pool.filter(w => !out.includes(w)); }
    if (!fresh.length) fresh = pool;
    const w = rand(fresh);
    room.usedWords.add(w);
    out.push(w);
  }
  return out;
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
    levelUp(room, "The lobby is spelling cleanly.");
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
  const p = playerById(room, playerId);
  if (!p || !p.alive) return;
  room.holder = playerId;
  const chaos = maybeChaos(room);
  const words = pickWords(room, chaos && chaos.id === "double" ? 2 : 1);
  let totalMs = turnMsOverride != null ? turnMsOverride : computeTurnMs(room, words);
  if (chaos && chaos.id === "speed") totalMs = Math.max(computeTurnMs(room, words) * 0.65, Math.round(totalMs * 0.6));
  totalMs = Math.round(totalMs);
  room.turn = {
    playerId, words, wordIdx: 0,
    totalMs, deadline: null, started: false, repeatUsed: false, chaos: chaos ? chaos.id : null
  };

  clearTypingPreview(room);
  broadcastRoom(room);
  io.to(room.code).emit("turn_start", {
    playerId, name: p.name, wordLength: room.turn.words[0].length,
    tier: TIERS[room.tier], round: room.round, chaos: chaos ? chaos.label : null,
    turnTime: totalMs / 1000
  });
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
  io.to(room.code).emit("speak_word", { word, volume: t.chaos === "whisper" ? 0.25 : 1, robot: t.chaos === "robot" });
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
      t.wordIdx++; t.started = false;
      io.to(room.code).emit("feed", { text: `✅ ${p.name} nailed word 1… one more!`, cls: "good" });
      io.to(room.code).emit("sfx", { name: "correct", streak: 1 });
      speakToHolder(room);
      return;
    }
    const msLeft = Math.max(0, (t.deadline || now()) - now()); // how close to the boom the pass was (clutch moments)
    p.streak = (p.streak || 0) + 1; p.best = Math.max(p.best || 0, p.streak);
    p.correct = (p.correct || 0) + 1;
    io.to(room.code).emit("turn_result", { type: "correct", playerId: p.id, msLeft });
    io.to(room.code).emit("sfx", { name: "correct", streak: p.streak });
    sys(room, `✅ ${p.name} spelled "${word}" — ${rand(PRAISE)}${p.streak >= 3 ? ` 🔥x${p.streak}` : ""}`, "good");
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
    const alive = alivePlayers(room);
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
  room.turn = null;                              // clear FIRST so no other path can fire a second explosion
  io.to(room.code).emit("typing_close");
  clearTypingPreview(room);
  io.to(room.code).emit("sfx", { name: "explosion" });
  io.to(room.code).emit("boom", { playerId: holderId });
  if (message) sys(room, message, "bad");
  sys(room, `💥 KABOOM! The bomb exploded in ${p.name}'s hands!`, "boom");
  loseHeart(room, p, null);                      // <-- exactly one heart lost per explosion
  if (!room.running) return;                     // game may have just ended (elimination/winner)
  punishMistake(room, true);                         // V3: explosions ease difficulty instead of raising it
  room.round++;
  room.roundPasses = 0;                          // fresh round: timer pressure resets to base
  sys(room, "📉 Boom penalty: next words ease up and difficulty progression slows.", "bad");
  const alive = alivePlayers(room);
  const nextP = rand(alive);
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
  io.to(room.code).emit("speak_word", { word, volume: chaos === "whisper" ? 0.25 : 1, robot: chaos === "robot" });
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
  alivePlayers(room).forEach(p => {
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
  if (anyWrong) punishMistake(room, false);
  if (allCorrect) rewardCorrectSpell(room);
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
    room.usedWords = new Set();
    room.tier = room.settings.growth === "evil" ? 1 : 0;
    startTicker(room);
    io.to(room.code).emit("sfx", { name: "roundStart" });
    if (room.settings.turnStyle === "everyone") {
      sys(room, "📢 EVERYONE SPELLS — same word, secret answers, big reveal.", "boom");
      broadcastRoom(room);
      setTimeout(() => startEveryoneRound(room), 900);
    } else {
      const first = rand(alivePlayers(room)).id;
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
    io.to(room.code).emit("speak_word", { word: t.words[t.wordIdx], volume: t.chaos === "whisper" ? 0.25 : 1, robot: t.chaos === "robot" });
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
    const idx = room.players.findIndex(p => p.id === socket.id);
    if (idx === -1) return;
    const [left] = room.players.splice(idx, 1);
    sys(room, `👋 ${left.name} left.`);
    if (room.hostId === socket.id) room.hostId = room.players[0] ? room.players[0].id : null;
    if (room.players.length === 0) { stopTicker(room); clearTimeout(room.lobbyTimer); rooms.delete(room.code); return; }
    if (room.running && room.turn && room.turn.playerId === socket.id) passBomb(room);
    broadcastRoom(room);
  });
});

initStorage().finally(() => {
  server.listen(PORT, () => console.log(`SpellBomb online — listening on port ${PORT}`));
});
// flush any pending profile writes if the process is asked to stop
process.on("SIGTERM", () => { clearTimeout(saveHandle); flushProfiles(); setTimeout(()=>process.exit(0), 500); });
