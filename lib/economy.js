"use strict";
/* =====================================================================
   SPELLBOMB — ECONOMY & CHEST SYSTEM (single source of truth)

   Every tunable number in the progression loop lives in THIS file: chest
   prices, direct cosmetic prices, gold rewards, drop tables, rarity
   weights, pity thresholds, duplicate conversion values, placement
   rewards, daily rewards, bot rewards, minimum match requirements and
   farming protections. server.js reads them; the client is shipped a
   sanitized projection of them so the shop can show honest odds.

   Everything here is a PURE function of its inputs (all randomness goes
   through an injectable rng) so the whole economy is unit-testable and
   simulatable without sockets, a database, or a browser —
   see test/economy.test.js and scripts/economy-sim.js.

   The one thing NOT declared in this file is avatar identity (id, display
   name, sprite symbol) — that table has to be readable by the browser too,
   so it lives in public/js/avatars.js and is joined in by id below.

   DESIGN RULES (non-negotiable, they are what keeps this from feeling
   like a casino):
     · No paid currency. Gold is earned by playing, full stop.
     · No timers, no chest slots, no forced waiting, no expiry.
     · Odds are published verbatim to the client — the table the shop
       renders IS the table the server rolls against.
     · Duplicates are always converted to meaningful gold, never nothing.
     · Bad-luck protection is visible and stated in plain language.
     · Gameplay is the primary source of chests; buying them is optional.
   ===================================================================== */

/* ---------------- rarity ----------------
   Five tiers, deliberately NOT inflated: with ~50 cosmetics in the game a
   sixth "mythic" tier would mean two items per tier at the top, which makes
   the word meaningless. Prestige items are flagged instead. */
const { REGISTRY: AVATAR_REGISTRY } = require("../public/js/avatars.js");
/* The shop expansion's bombs, arrows and backgrounds. Their art has to be
   readable by the browser, so — exactly like avatars.js — they are DEFINED
   in public/js/ and joined in here. This file still owns what it always
   owned (rarity ladder, prices, odds, pools); the registry owns identity and
   art. Everything that shipped before it keeps its hand-written row below,
   untouched: the registry APPENDS, it does not replace. */
const COSMETICS = require("../public/js/cosmetics.js");

const RARITIES = ["common", "uncommon", "rare", "epic", "legendary"];
const RARITY_META = {
  common:    { label: "Common",    color: "#9fb0c9", order: 0 },
  uncommon:  { label: "Uncommon",  color: "#3ddc97", order: 1 },
  rare:      { label: "Rare",      color: "#4cc9f0", order: 2 },
  epic:      { label: "Epic",      color: "#c084fc", order: 3 },
  legendary: { label: "Legendary", color: "#ffb703", order: 4 }
};
const rarityOrder = r => (RARITY_META[r] ? RARITY_META[r].order : 0);
const atLeast = (r, min) => rarityOrder(r) >= rarityOrder(min);

/* ---------------- direct-purchase price ladder ----------------
   Prices are set by TIER, not by multiplying the old numbers: the point is a
   deliberate ladder where each step is a real decision. The two anchors are
   fixed by design (Disco 100k / Golden Bomb 50k) and everything else is
   priced beneath them by rarity and visual impact. Chests are the cheap,
   fun path; buying a specific item outright is the expensive, certain one. */
const PRICE_BY_RARITY = {
  common: 2500,
  uncommon: 6000,
  rare: 12000,
  epic: 25000,
  legendary: 50000
};
const PRESTIGE_PRICE = 100000; // Disco Bomb — the single most expensive thing in the game
/* The plain colours the expansion added — "Crimson", "True Blue", "Deep
   Plum" — are flagged `basic` in the registry and priced BELOW the common
   tier. That is the whole point of them: a player two matches old can buy a
   look they actually like the same day instead of saving for something they
   only half want. One match pays roughly this much. */
const BASIC_PRICE = 900;
/* Duplicates converted to gold before the "Diminishing Returns" background
   unlocks. Declared up here because the background catalog below prints it
   into its own unlock label — the number is written down exactly once. */
const DUPLICATE_MILESTONE = 50;
const DUPLICATE_MILESTONE_ITEM = "bg_dupes";
/* Pools that are earned rather than collected, and so are kept out of every
   collection-completion count. Adding a pool here is the ONE edit needed to
   keep it from making somebody's collection look permanently unfinished. */
const UNTRACKED_POOLS = new Set(["secret", "starter", "feat"]);

/* ---------------- cosmetic catalog ----------------
   `pool` decides where an item can come from, and is the ONLY thing that
   decides it — the UI's "how do I get this" label is generated from it, so
   the label can never drift from the truth:
     starter— free for everyone from the first launch; no chest, no price
     core   — buyable in the shop AND findable in chests
     chest  — chest-exclusive (never buyable)
     daily  — Daily Chest exclusive
     ultra  — Ultra Chest exclusive (the Chad-bot reward pool)
     shop   — direct purchase only, never in a chest (prestige flexes)
     secret — name easter eggs; not in the shop, not in any chest
     feat   — earned by hitting a play milestone; no price, no chest, and
              (like secret) kept OUT of collection-completion so a player who
              has not hit the milestone yet is not shown an incomplete
              collection they cannot buy their way out of
   `price: null` means "not for sale at any price".
   EVERY id that existed before this system shipped is still here with the
   same id, key/emoji and type — existing inventories keep working. */
function item(o) {
  const price = o.price !== undefined ? o.price
    : (o.pool === "core" || o.pool === "shop")
      ? (o.prestige ? PRESTIGE_PRICE : o.basic ? BASIC_PRICE : PRICE_BY_RARITY[o.rarity])
      : null;
  return { ...o, price };
}

/* One registry row → one catalog entry. Only the columns the SERVER and the
   shop need cross this boundary: the art spec stays in the registry, which
   the browser already has its own copy of, so profile_data does not carry a
   hundred kilobytes of gradients nobody reads on that side. */
function fromRegistry(c) {
  return item({
    id: c.id, type: c.type, key: c.key, name: c.name,
    rarity: c.rarity, pool: c.pool,
    collection: c.collection, collectionName: c.collectionName,
    flavor: c.description,
    basic: c.basic, prestige: c.prestige, secret: c.secret,
    weight: c.lootWeight, animated: c.animated
  });
}
const registryOf = type => COSMETICS.ALL.filter(c => c.type === type).map(fromRegistry);

/* ---------------- avatars ----------------
   Avatars are the one cosmetic type whose identity is NOT declared here.
   Their id ⇄ sprite-symbol ⇄ display-name mapping lives in
   public/js/avatars.js, because the browser needs the same table to draw
   them and the client has no bundler — see the header of that file. This
   module owns the ECONOMY half only (rarity, pool, price) and joins the two
   by id, so neither file can restate what the other already knows.

   Every rarity and pool below is IDENTICAL to what it was when avatars were
   emoji, and every id is unchanged. That is deliberate and load-bearing:
   ownership arrays, chest pools, drop odds, duplicate values, collection
   percentages and the economy simulator all key off these, so replacing the
   artwork changes nothing an existing player can feel.

   The `starter` pool is new and is free-for-everyone: never in a chest
   (no chest lists it in `pools`), never buyable (not in BUYABLE_POOLS), and
   excluded from collection completion so the six free avatars cannot
   inflate anybody's percentage. */
const AVATAR_ECONOMY = {
  /* free starters — replace the 12 hardcoded free emoji */
  av_bomb_bob:     { rarity: "common", pool: "starter", price: null },
  av_fuse_fiend:   { rarity: "common", pool: "starter", price: null },
  av_spark_goblin: { rarity: "common", pool: "starter", price: null },
  av_blast_cat:    { rarity: "common", pool: "starter", price: null },
  av_bonk_bot:     { rarity: "common", pool: "starter", price: null },
  av_chaos_bunny:  { rarity: "common", pool: "starter", price: null },
  /* legacy ids — rarity + pool preserved exactly */
  av_turtle:   { rarity: "common",    pool: "core" },
  av_bee:      { rarity: "common",    pool: "core" },
  av_dino:     { rarity: "uncommon",  pool: "core" },
  av_octo:     { rarity: "uncommon",  pool: "core" },
  av_owl:      { rarity: "uncommon",  pool: "core" },
  av_pizza:    { rarity: "uncommon",  pool: "core" },
  av_cactus:   { rarity: "uncommon",  pool: "core" },
  av_pumpkin:  { rarity: "rare",      pool: "core" },
  av_ninja:    { rarity: "rare",      pool: "core" },
  av_vamp:     { rarity: "rare",      pool: "core" },
  av_shark:    { rarity: "rare",      pool: "core" },
  av_crown:    { rarity: "epic",      pool: "core" },
  av_alien:    { rarity: "common",    pool: "chest" },
  av_lobster:  { rarity: "uncommon",  pool: "chest" },
  av_shroom:   { rarity: "uncommon",  pool: "chest" },
  av_eagle:    { rarity: "rare",      pool: "chest" },
  av_yeti:     { rarity: "rare",      pool: "chest" },
  av_orb:      { rarity: "epic",      pool: "chest" },
  av_gem:      { rarity: "legendary", pool: "chest" },
  av_flamingo: { rarity: "uncommon",  pool: "daily" },
  av_sun:      { rarity: "rare",      pool: "daily" },
  av_moai:     { rarity: "epic",      pool: "ultra" },
  av_trophy:   { rarity: "legendary", pool: "ultra" }
};

const AVATARS_CATALOG = AVATAR_REGISTRY.map(a => {
  const econ = AVATAR_ECONOMY[a.id];
  if (!econ) throw new Error(`economy.js: avatar "${a.id}" is in the registry but has no rarity/pool here`);
  return item({
    id: a.id, type: "avatar",
    name: a.name,
    /* the sprite symbol the client renders — never raw markup, never a path */
    symbol: a.symbol,
    flavor: a.flavor,
    starter: !!a.starter,
    ...econ
  });
});
/* Catch the other direction too: an economy entry with no artwork behind it
   would ship an avatar that renders as the fallback "?" bomb. */
for (const id of Object.keys(AVATAR_ECONOMY)) {
  if (!AVATAR_REGISTRY.some(a => a.id === id)) throw new Error(`economy.js: avatar "${id}" has economy data but no registry entry`);
}

const FRAMES_CATALOG = [
  item({ id: "fr_neon",    type: "frame", key: "neon",    name: "Neon Glow",     rarity: "uncommon",  pool: "core" }),
  item({ id: "fr_ice",     type: "frame", key: "ice",     name: "Ice Ring",      rarity: "uncommon",  pool: "core" }),
  item({ id: "fr_gold",    type: "frame", key: "gold",    name: "Gold Ring",     rarity: "rare",      pool: "core" }),
  item({ id: "fr_fire",    type: "frame", key: "fire",    name: "Fire Ring",     rarity: "rare",      pool: "core" }),
  item({ id: "fr_rainbow", type: "frame", key: "rainbow", name: "Rainbow Ring",  rarity: "epic",      pool: "core" }),
  item({ id: "fr_void",    type: "frame", key: "void",    name: "Void Ring",     rarity: "epic",      pool: "chest" }),
  item({ id: "fr_solar",   type: "frame", key: "solar",   name: "Solar Crown",   rarity: "rare",      pool: "daily" }),
  item({ id: "fr_chad",    type: "frame", key: "chad",    name: "Chad Halo",     rarity: "legendary", pool: "ultra" })
];

const BOMBS_CATALOG = [
  item({ id: "bs_bubble",  type: "bomb", key: "bubble",  name: "Bubble Bomb",  rarity: "common",    pool: "core" }),
  item({ id: "bs_pumpkin", type: "bomb", key: "pumpkin", name: "Pumpkin Bomb", rarity: "uncommon",  pool: "core" }),
  item({ id: "bs_beach",   type: "bomb", key: "beach",   name: "Beach Ball",   rarity: "uncommon",  pool: "core" }),
  item({ id: "bs_melon",   type: "bomb", key: "melon",   name: "Melon Bomb",   rarity: "rare",      pool: "core" }),
  item({ id: "bs_plasma",  type: "bomb", key: "plasma",  name: "Plasma Bomb",  rarity: "epic",      pool: "chest" }),
  /* ---- the animated wave ----
     Bombs used to be mostly still gradients with three moving exceptions.
     Every skin below animates, and rarity tracks how much it moves: a slow
     ember crawl is uncommon, a full collapsing-core shock ring is legendary.
     Motion is the flex — see the matching CSS in style.css. */
  item({ id: "bs_static",  type: "bomb", key: "static",  name: "Dead Air",     rarity: "common",    pool: "core" }),
  item({ id: "bs_fuse",    type: "bomb", key: "fuse",    name: "Short Fuse",   rarity: "uncommon",  pool: "core" }),
  item({ id: "bs_ink",     type: "bomb", key: "ink",     name: "Inkwell",      rarity: "rare",      pool: "core" }),
  item({ id: "bs_glitch",  type: "bomb", key: "glitch",  name: "Typo",         rarity: "epic",      pool: "chest" }),
  item({ id: "bs_nova",    type: "bomb", key: "nova",    name: "Supernova",    rarity: "legendary", pool: "chest" }),
  // The two named prestige anchors from the design brief.
  item({ id: "bs_gold",    type: "bomb", key: "gold",    name: "Golden Bomb",  rarity: "legendary", pool: "core" }),
  item({ id: "bs_disco",   type: "bomb", key: "disco",   name: "Disco Bomb",   rarity: "legendary", pool: "shop", prestige: true }),
  item({ id: "bs_core",    type: "bomb", key: "core",    name: "Chad Core",    rarity: "legendary", pool: "ultra" }),
  /* ---- the shop expansion ----
     60 more, weighted hard toward the tiers a new account can actually
     reach. Declared in public/js/cosmetics-bombs.js; see fromRegistry. */
  ...registryOf("bomb")
];

const ARROWS_CATALOG = [
  item({ id: "ar_electric", type: "arrow", key: "electric", name: "Electric Arrow", rarity: "common",   pool: "core" }),
  item({ id: "ar_toxic",    type: "arrow", key: "toxic",    name: "Toxic Arrow",    rarity: "common",   pool: "core" }),
  item({ id: "ar_candy",    type: "arrow", key: "candy",    name: "Candy Arrow",    rarity: "uncommon", pool: "core" }),
  item({ id: "ar_royal",    type: "arrow", key: "royal",    name: "Royal Arrow",    rarity: "rare",     pool: "core" }),
  item({ id: "ar_void",     type: "arrow", key: "void",     name: "Void Arrow",     rarity: "epic",     pool: "chest" }),
  item({ id: "ar_sun",      type: "arrow", key: "sun",      name: "Sunbeam Arrow",  rarity: "uncommon", pool: "daily" }),
  /* ---- the shop expansion ----
     72 more. Arrows are the cheapest cosmetic to draw well (one SVG path),
     so they are the deepest line: 28 of these are Common.
     Declared in public/js/cosmetics-arrows.js. */
  ...registryOf("arrow")
];

const BACKGROUNDS_CATALOG = [
  item({ id: "bg_sunset", type: "background", key: "sunset", name: "Sunset Fade", rarity: "uncommon",  pool: "core" }),
  item({ id: "bg_galaxy", type: "background", key: "galaxy", name: "Galaxy",      rarity: "rare",      pool: "core" }),
  item({ id: "bg_grid",   type: "background", key: "grid",   name: "Neon Grid",   rarity: "rare",      pool: "core" }),
  item({ id: "bg_aurora", type: "background", key: "aurora", name: "Aurora",      rarity: "epic",      pool: "core" }),
  item({ id: "bg_lava",   type: "background", key: "lava",   name: "Lava Flow",   rarity: "epic",      pool: "chest" }),
  item({ id: "bg_dawn",   type: "background", key: "dawn",   name: "First Light", rarity: "uncommon",  pool: "daily" }),
  item({ id: "bg_chad",   type: "background", key: "chad",   name: "Chad Arena",  rarity: "legendary", pool: "ultra" }),
  /* ---- the interest packs ----
     Backgrounds are the one cosmetic slot with room to say something about
     the person wearing it, so these are drawn from real interests rather
     than another five gradients. Roughly half animate; the moving ones sit
     at the rarer end on purpose, because motion is the flex. */
  item({ id: "bg_vitals",    type: "background", key: "vitals",    name: "Vitals",      rarity: "rare",     pool: "core" }),
  item({ id: "bg_ribeye",    type: "background", key: "ribeye",    name: "Ribeye",      rarity: "uncommon", pool: "core" }),
  item({ id: "bg_gamejam",   type: "background", key: "gamejam",   name: "Game Jam",    rarity: "epic",     pool: "chest" }),
  item({ id: "bg_neural",    type: "background", key: "neural",    name: "Neural Net",  rarity: "epic",     pool: "core" }),
  item({ id: "bg_overtime",  type: "background", key: "overtime",  name: "Overtime",    rarity: "rare",     pool: "core" }),
  item({ id: "bg_contour",   type: "background", key: "contour",   name: "Contour",     rarity: "rare",     pool: "chest" }),
  item({ id: "bg_xp",        type: "background", key: "xp",        name: "XP Bar",      rarity: "uncommon", pool: "core" }),
  item({ id: "bg_lane",      type: "background", key: "lane",      name: "Lap Lane",    rarity: "rare",     pool: "chest" }),
  item({ id: "bg_trail",     type: "background", key: "trail",     name: "Trailhead",   rarity: "uncommon", pool: "core" }),
  item({ id: "bg_talavera",  type: "background", key: "talavera",  name: "Talavera",    rarity: "rare",     pool: "daily" }),
  item({ id: "bg_wireframe", type: "background", key: "wireframe", name: "Wireframe",   rarity: "uncommon", pool: "core" }),
  item({ id: "bg_swatch",    type: "background", key: "swatch",    name: "Swatches",    rarity: "rare",     pool: "core" }),
  /* secret name-easter-egg unlocks — never buyable, never in a chest */
  item({ id: "bg_dev",    type: "background", key: "dev",    name: "Dev Vibes",   rarity: "legendary", pool: "secret", secret: true, price: null }),
  item({ id: "bg_mexico", type: "background", key: "mexico", name: "¡México!",    rarity: "legendary", pool: "secret", secret: true, price: null }),
  /* ---- the duplicate milestone ----
     The one thing a wall of duplicates has never paid out: a reason to have
     seen them. DUPLICATE_MILESTONE duplicates converted to gold earns this,
     once, forever. It is the loudest background in the game on purpose —
     it is the receipt for the unluckiest thing that can happen to a collector. */
  item({ id: "bg_dupes", type: "background", key: "dupes", name: "Diminishing Returns",
         rarity: "legendary", pool: "feat", price: null,
         unlockLabel: `Convert ${DUPLICATE_MILESTONE} duplicates into gold` }),
  /* ---- the shop expansion ----
     44 more, 20 of them Common. Declared in
     public/js/cosmetics-backgrounds.js. */
  ...registryOf("background")
];

/* Emotes are NOT part of the chest/gold economy — they unlock purely from
   play stats (see lib/rules.js). They stay in the catalog so the shop can
   show them with their unlock condition, and are excluded from every chest
   pool and every collection-completion count that involves buying. */

const COSMETIC_TYPES = ["avatar", "frame", "bomb", "arrow", "background"];
const CATEGORY_OF_TYPE = { avatar: "avatars", frame: "frames", bomb: "bombs", arrow: "arrows", background: "backgrounds" };
const ALL_COSMETICS = [...AVATARS_CATALOG, ...FRAMES_CATALOG, ...BOMBS_CATALOG, ...ARROWS_CATALOG, ...BACKGROUNDS_CATALOG];
const COSMETIC_BY_ID = new Map(ALL_COSMETICS.map(c => [c.id, c]));
/* Themed sets that run ACROSS the three categories — the thing that makes
   "finish the Arctic set" a goal instead of a category grind. */
const COLLECTIONS = COSMETICS.COLLECTIONS;

/* ---------------- chests ----------------
   `slots` is an array of reward slots, rolled in order. Each slot has a
   `cosmetic` probability (otherwise the slot pays bonus gold) and an
   optional `minRarity` floor. `guaranteedMinRarity` is applied to the whole
   chest after rolling: if nothing hit that floor, the best cosmetic slot is
   re-rolled at that rarity. `guaranteeNew` means the chest will exhaust the
   entire eligible pool looking for something unowned before it ever hands
   back a duplicate.

   `pools` lists which catalog pools the chest may draw from. "core" and
   "chest" are the shared body of the collection; "daily"/"ultra" are the
   exclusive extras that make those chests worth chasing. "shop" is never
   in any chest — those are direct-purchase prestige items by design.

   `maxRarity` is a HARD CEILING on what the chest can ever contain, and it
   is what keeps rarity meaningful. Without it, duplicate protection (which
   always prefers something you don't own) quietly turns every chest into a
   guaranteed new item and a fresh account completes the entire collection
   in ~18 Golden Chests — the simulator caught exactly that. A Bronze Chest
   cannot produce an Epic at any price; you have to climb for those. */
const CHESTS = {
  bronze: {
    id: "bronze", name: "Bronze Chest", emoji: "🥉", tier: 0,
    blurb: "The entry chest. Common and uncommon items, with a small chance of rare.",
    price: 2500, gold: [150, 400], bonusGold: [120, 300],
    pools: ["core", "chest"], maxRarity: "rare",
    dupeMult: 1,
    slots: [{ cosmetic: 0.6 }],
    odds: { common: 0.700, uncommon: 0.250, rare: 0.050, epic: 0, legendary: 0 },
    guaranteedMinRarity: null, guaranteeNew: false,
    sources: ["3rd place in a 3+ player match", "Beating a Derp or Nerd bot", "Buy for 🪙 2,500"]
  },
  silver: {
    id: "silver", name: "Silver Chest", emoji: "🥈", tier: 1,
    blurb: "Two item slots and a shot at epic. The usual reward for placing in a match.",
    price: 6500, gold: [400, 900], bonusGold: [250, 600],
    pools: ["core", "chest"], maxRarity: "epic",
    dupeMult: 1.15,
    slots: [{ cosmetic: 1 }, { cosmetic: 0.5 }],
    odds: { common: 0.420, uncommon: 0.400, rare: 0.155, epic: 0.025, legendary: 0 },
    guaranteedMinRarity: null, guaranteeNew: false,
    sources: ["2nd place in a 3+ player match", "Winning a 2-player match", "Daily streak milestones", "Buy for 🪙 6,500"]
  },
  golden: {
    id: "golden", name: "Golden Chest", emoji: "🥇", tier: 2,
    blurb: "Three item slots, uncommon guaranteed, and the lowest tier that can drop legendary.",
    price: 16000, gold: [900, 2000], bonusGold: [600, 1400],
    pools: ["core", "chest"], maxRarity: "legendary",
    dupeMult: 1.35,
    slots: [{ cosmetic: 1 }, { cosmetic: 0.8 }, { cosmetic: 0.45 }],
    odds: { common: 0.180, uncommon: 0.420, rare: 0.300, epic: 0.088, legendary: 0.012 },
    guaranteedMinRarity: "uncommon", guaranteeNew: false,
    sources: ["1st place in a 3+ player match", "Collection milestones", "Buy for 🪙 16,000"]
  },
  daily: {
    id: "daily", name: "Daily Chest", emoji: "📅", tier: 1,
    blurb: "Free once a day. Holds daily-only items you cannot get from any other chest.",
    price: null, gold: [350, 800], bonusGold: [200, 500],
    pools: ["core", "chest", "daily"], maxRarity: "legendary",
    dupeMult: 1.2,
    slots: [{ cosmetic: 1 }, { cosmetic: 0.4 }],
    odds: { common: 0.400, uncommon: 0.380, rare: 0.180, epic: 0.036, legendary: 0.004 },
    guaranteedMinRarity: null, guaranteeNew: false,
    sources: ["Complete the Daily Challenge (4+ of 7 correct)"]
  },
  /* THE ENDGAME CHEST. It costs 60,000 gold or a win over the Chad Bot, and
     what it is SELLING is the top of the rarity ladder — so the top of the
     ladder is where its weight now sits. It used to hand out a rare and two
     uncommons more often than not, which is a Golden Chest with a longer
     cutscene; an epic-or-better is a coin flip here now (a hair under 44%),
     and a legendary is better than one in nine. Nothing else in the game
     comes close, which is the entire argument for the price. */
  ultra: {
    id: "ultra", name: "Ultra Chest", emoji: "🌀", tier: 3,
    blurb: "The best chest in the game. Four slots, rare guaranteed, and epic-or-better on nearly every pull.",
    price: 60000, gold: [3000, 6000], bonusGold: [1500, 3000],
    pools: ["core", "chest", "ultra"], maxRarity: "legendary",
    dupeMult: 2,
    slots: [{ cosmetic: 1, minRarity: "rare" }, { cosmetic: 1 }, { cosmetic: 0.75 }, { cosmetic: 0.5 }],
    odds: { common: 0, uncommon: 0.145, rare: 0.420, epic: 0.320, legendary: 0.115 },
    guaranteedMinRarity: "rare", guaranteeNew: true,
    sources: ["Defeat the Chad Bot", "Collection milestones", "Buy for 🪙 60,000"]
  }
};
const CHEST_IDS = Object.keys(CHESTS);
/* Chests that may be bought outright. Daily is earned only — buying it would
   make the Daily-exclusive cosmetics meaningless. */
const BUYABLE_CHEST_IDS = CHEST_IDS.filter(id => typeof CHESTS[id].price === "number");
const MAX_CHEST_PURCHASE_QTY = 10;   // "buy multiple" cap per request
const MAX_CHEST_OPEN_BATCH = 10;     // "open multiple" cap per TIER in one request
/* "Open everything" is ONE request carrying one entry per tier, so it needs a
   cap of its own: MAX_CHEST_OPEN_BATCH bounds each tier, this bounds the whole
   salvo. Sized to clear a full vault at the per-tier cap (5 tiers × 10) with
   room to spare, so the number the vault button promises is always a number
   the server will actually roll. */
const MAX_CHEST_OPEN_SALVO = 60;

/* ---------------- duplicate conversion ----------------
   A duplicate is never nothing. Base gold by rarity, multiplied by the
   chest's dupeMult, so a duplicate legendary out of an Ultra Chest pays
   24,000 gold — half a Golden Bomb, not an insult. */
const DUPLICATE_GOLD = {
  common: 300, uncommon: 800, rare: 2000, epic: 5000, legendary: 12000
};
/* When a player owns literally every item a chest could give them, the chest
   pays this multiple of the duplicate value instead — completing the
   collection should make chests MORE valuable, not dead weight. */
const COLLECTION_COMPLETE_BONUS = 1.5;

/* ---------------- pity / bad-luck protection ----------------
   Both counters are stored on the profile, both are shown to the player in
   plain language in the chest UI, and both are checked BEFORE the roll so
   the guarantee is real rather than cosmetic. */
const PITY = {
  epicAfter: 12,      // chests opened without an epic-or-better → next eligible chest guarantees one
  newItemAfter: 5,    // chests opened without a NEW cosmetic → next chest guarantees one (if any remain)
  // Chests that can satisfy the epic pity (a Bronze chest has ~0 epic odds;
  // forcing an epic out of one would be a lie about what Bronze chests are).
  epicEligible: ["silver", "golden", "daily", "ultra"]
};

/* ---------------- gold: how it is earned ----------------
   Scaled so that a competitive match pays roughly 1,200–2,200 gold all-in
   (match gold + the chest's gold), a Daily pays ~1,000, and the 100,000-gold
   Disco Bomb is a genuine long-haul flex rather than an impossibility. */
const GOLD = {
  perCorrectWord: 12,
  perRoundSurvived: 15,
  maxRoundsPaid: 25,          // marathon lobbies can't print gold forever
  winBonus: 250,
  placement: [400, 250, 150], // 1st / 2nd / 3rd in a multiplayer match
  participation: 75,          // 4th+ in a multiplayer match
  soloFinish: 60,             // finishing a practice match against bots
  dailyPerCorrect: 60,
  dailyPerfectBonus: 200,
  dailyStreakStep: 25,        // × capped streak
  dailyStreakCap: 10
};

/* Leader Points are untouched by this pass (they are the ranked ladder, not
   the economy) — mirrored here only so every reward number lives in one file. */
const LP = { byPlace: [25, 15, 10], participation: 5, soloFinish: 1, dailyPerfect: 10, dailyGood: 4 };

/* ---------------- chest sources: matches, bots, daily ---------------- */
const MATCH_CHESTS = {
  /* 3+ humans: the full podium. */
  podium: ["golden", "silver", "bronze"],
  /* Exactly 2 humans: a smaller podium. Handing a Golden Chest to the winner
     of a 2-player lobby would make "invite one friend and alternate wins"
     the most efficient route in the game — so a heads-up win pays Silver. */
  duo: ["silver", "bronze"],
  /* Practice (1 human + bots): winning pays a Bronze Chest, and beating the
     Chad Bot pays an Ultra Chest. Losing to bots pays no chest at all. */
  botWin: "bronze",
  chadWin: "ultra"
};

const DAILY_CHEST_MIN_CORRECT = 4;   // same bar that keeps a daily streak alive
/* Streak milestones award an EXTRA chest on top of the Daily Chest. Missing a
   day costs the streak, never the cosmetics you already earned, and the
   milestones repeat every 30 days so a long streak keeps paying. */
const DAILY_STREAK_MILESTONES = [
  { streak: 3,  chest: "bronze" },
  { streak: 7,  chest: "silver" },
  { streak: 14, chest: "silver" },
  { streak: 30, chest: "golden" }
];

/* ---------------- anti-farming ----------------
   Deliberately generous and stated out loud in the UI: the goal is to stop
   scripted 10-second bot loops, not to tax anybody who actually plays. */
/* =====================================================================
   LEADERBOARD REWARD DROPS

   Two competitive seasons run continuously: a DAILY one that resets at the
   same midnight-PST line as the Daily Challenge, and a WEEKLY one that runs
   Monday to Sunday on that same line so a week never splits a day in half.

   Ranking is by LP EARNED WITHIN THE PERIOD — not lifetime LP. A lifetime
   board rewards whoever started first and can never be climbed by a new
   player; a per-period board is winnable by anyone who shows up today.

   Every number here is the single source of truth: the server pays from this
   table, the shop's odds panel reads this table, and the claim UI renders
   this table. Nothing else may invent a drop value.

   Deliberately generous at the top and still meaningful at the bottom: a Top
   50 daily finish is roughly a good match's gold, so the board is worth
   caring about without becoming the only sane way to earn.

   `minLp` stops a board of one from paying a Champion chest on a dead day —
   you must have actually competed, not merely existed. */
const LEADERBOARD_DROPS = {
  daily: {
    label: "Daily",
    minLp: 10,                       // LP earned that day to place at all
    maxRanked: 50,
    tiers: [
      { maxRank: 1,  gold: 2500, chest: "golden", label: "Champion",  badge: "👑" },
      { maxRank: 3,  gold: 1400, chest: "silver", label: "Podium",    badge: "🥈" },
      { maxRank: 10, gold: 700,  chest: "bronze", label: "Top 10",    badge: "🔟" },
      { maxRank: 25, gold: 350,  chest: null,     label: "Top 25",    badge: "⭐" },
      { maxRank: 50, gold: 150,  chest: null,     label: "Top 50",    badge: "✨" }
    ]
  },
  weekly: {
    label: "Weekly",
    minLp: 60,                       // a week's placing takes more than one session
    maxRanked: 50,
    tiers: [
      { maxRank: 1,  gold: 12000, chest: "ultra",  label: "Weekly Champion", badge: "🏆" },
      { maxRank: 3,  gold: 6000,  chest: "golden", label: "Weekly Podium",   badge: "🥇" },
      { maxRank: 10, gold: 2800,  chest: "silver", label: "Weekly Top 10",   badge: "🥈" },
      { maxRank: 25, gold: 1200,  chest: "bronze", label: "Weekly Top 25",   badge: "🥉" },
      { maxRank: 50, gold: 600,   chest: null,     label: "Weekly Top 50",   badge: "⭐" }
    ]
  }
};

/* The reward a given finishing position earns, or null for "did not place". */
function dropForRank(kind, rank) {
  const cfg = LEADERBOARD_DROPS[kind];
  if (!cfg || !rank || rank < 1 || rank > cfg.maxRanked) return null;
  const tier = cfg.tiers.find(t => rank <= t.maxRank);
  if (!tier) return null;
  return { kind, rank, gold: tier.gold, chest: tier.chest, label: tier.label, badge: tier.badge };
}

const ANTI_FARM = {
  minMatchMs: 60000,        // a match shorter than this awards no chest
  minRoomTurns: 6,          // …and neither does one with fewer resolved turns than this
  minPlayerTurns: 2,        // the player must have actually taken turns
  botChestsPerDay: 8,       // Bronze chests from bot wins per day (gold still flows after)
  ultraChestsPerDay: 2,     // Ultra chests from Chad wins per day (Golden Chest after)
  claimHistory: 60,         // idempotency keys retained per profile
  openHistory: 24           // chest openings retained per profile (crash/refresh recovery)
};

/* Collection milestones — pure collecting rewards, no pressure to own it all. */
const COLLECTION_MILESTONES = [
  { pct: 25,  gold: 5000,  chest: "silver" },
  { pct: 50,  gold: 15000, chest: "golden" },
  { pct: 75,  gold: 30000, chest: "golden" },
  { pct: 100, gold: 75000, chest: "ultra" }
];

/* =====================================================================
   PURE HELPERS
   ===================================================================== */

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
function randInt(rng, min, max) { return min + Math.floor(rng() * (max - min + 1)); }

/** Every cosmetic a given chest may ever contain (pool membership + ceiling). */
function chestPool(chestId) {
  const chest = CHESTS[chestId];
  if (!chest) return [];
  return ALL_COSMETICS.filter(c => chest.pools.includes(c.pool) &&
    rarityOrder(c.rarity) <= rarityOrder(chest.maxRarity || "legendary"));
}

/** The chests (by id) a given cosmetic can drop from. Drives the UI label. */
function chestsContaining(cosmeticId) {
  const c = COSMETIC_BY_ID.get(cosmeticId);
  if (!c) return [];
  return CHEST_IDS.filter(id => CHESTS[id].pools.includes(c.pool) &&
    rarityOrder(c.rarity) <= rarityOrder(CHESTS[id].maxRarity || "legendary"));
}

/** Plain-language "how do I get this" for the collection UI. Never guesses. */
function acquisitionLabel(cosmeticId) {
  const c = COSMETIC_BY_ID.get(cosmeticId);
  if (!c) return "Not currently obtainable";
  if (c.pool === "starter") return "Free — yours from the start";
  if (c.pool === "secret") return "Secret unlock 🤫";
  if (c.pool === "feat") return c.unlockLabel || "Earned by playing";
  if (c.pool === "shop") return `Direct purchase only — 🪙 ${c.price.toLocaleString("en-US")}`;
  const chests = chestsContaining(cosmeticId).map(id => CHESTS[id].name);
  const chestPart = chests.length ? `Found in ${chests.join(", ")}` : "";
  if (c.pool === "core") return `${chestPart} · or buy for 🪙 ${c.price.toLocaleString("en-US")}`;
  if (c.pool === "daily") return "Daily Chest exclusive";
  if (c.pool === "ultra") return "Ultra Chest exclusive — beat the Chad Bot";
  return chestPart || "Not currently obtainable";
}

/** Short badge text for a card corner. */
function sourceBadge(cosmeticId) {
  const c = COSMETIC_BY_ID.get(cosmeticId);
  if (!c) return "";
  return { starter: "Free", core: "Shop + Chests", chest: "Chest exclusive", daily: "Daily exclusive",
    ultra: "Ultra exclusive", shop: "Prestige purchase", secret: "Secret", feat: "Milestone" }[c.pool] || "";
}

/** Duplicate payout for one cosmetic out of one chest. */
function duplicateGold(rarity, chestId, { collectionComplete = false } = {}) {
  const base = DUPLICATE_GOLD[rarity] || DUPLICATE_GOLD.common;
  const mult = (CHESTS[chestId] && CHESTS[chestId].dupeMult) || 1;
  return Math.round(base * mult * (collectionComplete ? COLLECTION_COMPLETE_BONUS : 1));
}

/** Pick a rarity from a chest's published odds table. */
function rollRarity(chestId, rng, { minRarity = null } = {}) {
  const chest = CHESTS[chestId];
  const entries = RARITIES
    .map(r => [r, chest.odds[r] || 0])
    .filter(([r, w]) => w > 0 && (!minRarity || atLeast(r, minRarity)));
  const total = entries.reduce((s, [, w]) => s + w, 0);
  if (total <= 0) return minRarity || "common";
  let roll = rng() * total;
  for (const [r, w] of entries) { roll -= w; if (roll <= 0) return r; }
  return entries[entries.length - 1][0];
}

/**
 * Choose ONE cosmetic for a slot.
 *
 * Duplicate protection, layered exactly as the shop describes it:
 *   1. an unowned item at the rolled rarity
 *   2. an unowned item at a LOWER rarity (never higher — rarity has to mean
 *      something, and a player who owns every Rare must not be handed free
 *      Epics as a consolation prize for rolling Common)
 *   3. `exhaustive` only — an unowned item at a HIGHER rarity. This is what
 *      bad-luck protection (and every Ultra Chest) buys you, and it is the
 *      engine that carries a near-complete collection over the finish line.
 *   4. otherwise a duplicate, converted to gold.
 */
function pickCosmetic(chestId, rarity, ownedIds, rng, { exhaustive = false, minRarity = null } = {}) {
  const pool = chestPool(chestId);
  const owned = ownedIds instanceof Set ? ownedIds : new Set(ownedIds || []);
  const eligible = pool.filter(c => !minRarity || atLeast(c.rarity, minRarity));
  /* WEIGHTED, not uniform. `weight` comes off the registry row (everything
     that predates it has no weight and so counts as 1). It is what lets the
     plain colours turn up more often than the fancier commons WITHOUT giving
     them a different rarity — a Bronze Chest should mostly hand you
     something clean and wearable, and the catalog says which items those
     are instead of the chest code guessing. */
  const pickFrom = list => {
    if (!list.length) return null;
    let total = 0;
    for (const c of list) total += (c.weight > 0 ? c.weight : 1);
    let roll = rng() * total;
    for (const c of list) { roll -= (c.weight > 0 ? c.weight : 1); if (roll <= 0) return c; }
    return list[list.length - 1];
  };
  const unownedAt = r => eligible.filter(c => c.rarity === r && !owned.has(c.id));

  const atRarity = eligible.filter(c => c.rarity === rarity);
  const newAtRarity = atRarity.filter(c => !owned.has(c.id));
  if (newAtRarity.length) return { cosmetic: pickFrom(newAtRarity), duplicate: false };

  for (let i = rarityOrder(rarity) - 1; i >= 0; i--) {
    const cands = unownedAt(RARITIES[i]);
    if (cands.length) return { cosmetic: pickFrom(cands), duplicate: false, walked: "down" };
  }
  if (exhaustive) {
    for (let i = rarityOrder(rarity) + 1; i < RARITIES.length; i++) {
      const cands = unownedAt(RARITIES[i]);
      if (cands.length) return { cosmetic: pickFrom(cands), duplicate: false, walked: "up" };
    }
  }
  // Nothing new within reach → a duplicate, always paid out in gold.
  const dup = pickFrom(atRarity.length ? atRarity : eligible);
  return { cosmetic: dup, duplicate: true, poolExhausted: true };
}

/**
 * Open one chest. PURE: no I/O, no profile mutation — it returns a plain
 * description of what happened and the caller applies it.
 *
 * @param {string} chestId
 * @param {object} state  { owned:Set|Array of cosmetic ids, pity:{sinceEpic,sinceNew} }
 * @param {function} rng
 * @returns {{chestId, gold, rewards:[], pity:{sinceEpic,sinceNew}, guaranteesApplied:[]}}
 *   Each reward is either
 *     { kind:"cosmetic", id, name, type, rarity, duplicate:false }
 *   or { kind:"duplicate", id, name, type, rarity, gold }
 *   or { kind:"gold", gold }
 */
function openChest(chestId, state = {}, rng = Math.random) {
  const chest = CHESTS[chestId];
  if (!chest) throw new Error("unknown chest: " + chestId);
  const owned = new Set(state.owned instanceof Set ? state.owned : (state.owned || []));
  const pity = { sinceEpic: (state.pity && state.pity.sinceEpic) || 0, sinceNew: (state.pity && state.pity.sinceNew) || 0 };
  const guaranteesApplied = [];

  // --- bad-luck protection, decided BEFORE anything is rolled ---
  const epicPityReady = PITY.epicEligible.includes(chestId) && pity.sinceEpic >= PITY.epicAfter;
  const newPityReady = pity.sinceNew >= PITY.newItemAfter;
  const anyUnowned = chestPool(chestId).some(c => !owned.has(c.id));
  const forceNew = (newPityReady || chest.guaranteeNew) && anyUnowned;
  if (forceNew) guaranteesApplied.push(newPityReady ? "new-item-pity" : "guaranteed-new");

  const rewards = [];
  let gold = randInt(rng, chest.gold[0], chest.gold[1]);
  const collectionComplete = !anyUnowned;
  // Track what this chest hands out so later slots can't re-award the same id.
  const claimed = new Set();
  const ownedPlusClaimed = () => new Set([...owned, ...claimed]);

  let epicForced = false, newForced = false;
  chest.slots.forEach((slot, i) => {
    // A chest that owes the player a NEW cosmetic (pity, or a guaranteed-new
    // chest) must actually roll one — its first slot can't degrade to gold.
    const cosmeticChance = (forceNew && i === 0) ? 1 : (slot.cosmetic === undefined ? 1 : slot.cosmetic);
    if (rng() >= cosmeticChance) {
      rewards.push({ kind: "gold", gold: randInt(rng, chest.bonusGold[0], chest.bonusGold[1]) });
      return;
    }
    let minRarity = slot.minRarity || null;
    if (epicPityReady && !epicForced) {
      minRarity = minRarity && atLeast(minRarity, "epic") ? minRarity : "epic";
      epicForced = true;
      guaranteesApplied.push("epic-pity");
    }
    const rarity = rollRarity(chestId, rng, { minRarity });
    // The floor is passed through to the picker too: without it, duplicate
    // protection would happily walk a guaranteed Epic down into a Rare and
    // quietly break the promise the UI just made to the player.
    const res = pickCosmetic(chestId, rarity, ownedPlusClaimed(), rng, {
      exhaustive: chest.guaranteeNew || forceNew, minRarity
    });
    if (!res.cosmetic) { rewards.push({ kind: "gold", gold: randInt(rng, chest.bonusGold[0], chest.bonusGold[1]) }); return; }
    if (!res.duplicate) {
      newForced = true;
      claimed.add(res.cosmetic.id);
      rewards.push({ kind: "cosmetic", id: res.cosmetic.id, name: res.cosmetic.name,
        type: res.cosmetic.type, rarity: res.cosmetic.rarity, duplicate: false });
    } else {
      const g = duplicateGold(res.cosmetic.rarity, chestId, { collectionComplete });
      gold += g;
      // `floor` records WHY a duplicate was unavoidable when a rarity floor was
      // in force: the slot could not reach anything unowned at or above it, and
      // dropping below the floor would break the guarantee the UI published.
      // Without this the outcome is indistinguishable from ordinary bad luck —
      // to a player, and to a test asserting duplicate protection.
      rewards.push({ kind: "duplicate", id: res.cosmetic.id, name: res.cosmetic.name,
        type: res.cosmetic.type, rarity: res.cosmetic.rarity, gold: g,
        floor: minRarity || null });
    }
  });

  // --- guaranteed floor for the whole chest (e.g. Golden = uncommon-or-better) ---
  if (chest.guaranteedMinRarity) {
    const best = rewards.filter(r => r.kind === "cosmetic" || r.kind === "duplicate")
      .reduce((b, r) => (b && rarityOrder(b.rarity) >= rarityOrder(r.rarity) ? b : r), null);
    if (!best || !atLeast(best.rarity, chest.guaranteedMinRarity)) {
      const res = pickCosmetic(chestId, chest.guaranteedMinRarity, ownedPlusClaimed(), rng,
        { exhaustive: true, minRarity: chest.guaranteedMinRarity });
      if (res.cosmetic) {
        const slotIdx = rewards.findIndex(r => r === best);
        const replacement = res.duplicate
          ? { kind: "duplicate", id: res.cosmetic.id, name: res.cosmetic.name, type: res.cosmetic.type,
              rarity: res.cosmetic.rarity, gold: duplicateGold(res.cosmetic.rarity, chestId, { collectionComplete }),
              floor: chest.guaranteedMinRarity }
          : { kind: "cosmetic", id: res.cosmetic.id, name: res.cosmetic.name, type: res.cosmetic.type,
              rarity: res.cosmetic.rarity, duplicate: false };
        if (replacement.kind === "duplicate") gold += replacement.gold;
        if (!res.duplicate) claimed.add(res.cosmetic.id);
        if (slotIdx >= 0) rewards[slotIdx] = replacement; else rewards.push(replacement);
        guaranteesApplied.push("min-rarity");
      }
    }
  }

  // --- pity counters roll forward ---
  const gotEpic = rewards.some(r => (r.kind === "cosmetic" || r.kind === "duplicate") && atLeast(r.rarity, "epic"));
  const gotNew = rewards.some(r => r.kind === "cosmetic");
  const nextPity = {
    sinceEpic: gotEpic ? 0 : (PITY.epicEligible.includes(chestId) ? pity.sinceEpic + 1 : pity.sinceEpic),
    sinceNew: gotNew ? 0 : pity.sinceNew + 1
  };

  return { chestId, gold, rewards, pity: nextPity, guaranteesApplied, collectionComplete };
}

/** What the UI should say about a player's current bad-luck protection. */
function pityStatus(pity = {}) {
  const sinceEpic = pity.sinceEpic || 0, sinceNew = pity.sinceNew || 0;
  const epicIn = Math.max(0, PITY.epicAfter - sinceEpic);
  const newIn = Math.max(0, PITY.newItemAfter - sinceNew);
  return {
    sinceEpic, sinceNew, epicIn, newIn,
    epicText: epicIn === 0
      ? "Epic-or-better guaranteed in your next Silver, Golden, Daily or Ultra Chest."
      : `Epic reward guaranteed within ${epicIn} more Silver/Golden/Daily/Ultra ${epicIn === 1 ? "Chest" : "Chests"}.`,
    newText: newIn === 0
      ? "Your next chest guarantees a cosmetic you don't own yet."
      : `New cosmetic guaranteed within ${newIn} more ${newIn === 1 ? "chest" : "chests"}.`
  };
}

/** Everything the client needs to render honest odds for one chest. */
function chestInfo(chestId) {
  const c = CHESTS[chestId];
  if (!c) return null;
  const pool = chestPool(chestId);
  const exclusives = pool.filter(x => x.pool !== "core").map(x => x.id);
  return {
    id: c.id, name: c.name, emoji: c.emoji, tier: c.tier, blurb: c.blurb,
    price: c.price, gold: c.gold, bonusGold: c.bonusGold,
    slots: c.slots.length, cosmeticChances: c.slots.map(s => (s.cosmetic === undefined ? 1 : s.cosmetic)),
    odds: c.odds, guaranteedMinRarity: c.guaranteedMinRarity, guaranteeNew: c.guaranteeNew,
    dupeMult: c.dupeMult, sources: c.sources,
    poolSize: pool.length, exclusives,
    duplicateGold: RARITIES.reduce((m, r) => (m[r] = duplicateGold(r, chestId), m), {})
  };
}

/** Collection completion stats for the Collection tab. */
function collectionStats(ownedIds) {
  const owned = new Set(ownedIds || []);
  // Secrets are excluded from completion: they are easter eggs, and nobody
  // should see "97%" forever because they never typed a magic word.
  // Starters are excluded for the opposite reason: everybody has them, so
  // counting them would hand every account free completion percentage and
  // silently move every milestone payout.
  // "feat" is excluded for the same reason as secret: it is a milestone
  // trophy, not a shelf item, so it must never make a collection look
  // permanently incomplete.
  const tracked = ALL_COSMETICS.filter(c => !UNTRACKED_POOLS.has(c.pool));
  const byCategory = {}, byRarity = {};
  for (const c of tracked) {
    const cat = CATEGORY_OF_TYPE[c.type];
    byCategory[cat] = byCategory[cat] || { owned: 0, total: 0 };
    byCategory[cat].total++;
    if (owned.has(c.id)) byCategory[cat].owned++;
    byRarity[c.rarity] = byRarity[c.rarity] || { owned: 0, total: 0 };
    byRarity[c.rarity].total++;
    if (owned.has(c.id)) byRarity[c.rarity].owned++;
  }
  const ownedCount = tracked.filter(c => owned.has(c.id)).length;
  const chestOnly = tracked.filter(c => c.pool !== "core" && c.pool !== "shop");
  return {
    owned: ownedCount, total: tracked.length,
    pct: tracked.length ? Math.floor((ownedCount / tracked.length) * 100) : 0,
    byCategory, byRarity,
    chestExclusive: { owned: chestOnly.filter(c => owned.has(c.id)).length, total: chestOnly.length }
  };
}

/** Per-THEME progress: how far through Arctic, Candy Shop, Royal… a player
    is. The expansion's sets deliberately span bombs, arrows AND backgrounds,
    so finishing one is a real cross-category goal rather than "buy every
    bomb". Untracked pools are excluded for the same reason they are excluded
    from overall completion. */
function collectionSets(ownedIds) {
  const owned = new Set(ownedIds || []);
  const byId = new Map(COLLECTIONS.map(c => [c.id, { id: c.id, name: c.name, accent: c.accent, blurb: c.blurb, owned: 0, total: 0 }]));
  for (const c of ALL_COSMETICS) {
    if (!c.collection || UNTRACKED_POOLS.has(c.pool)) continue;
    const set = byId.get(c.collection);
    if (!set) continue;
    set.total++;
    if (owned.has(c.id)) set.owned++;
  }
  return [...byId.values()]
    .filter(s => s.total > 0)
    .map(s => ({ ...s, pct: Math.floor((s.owned / s.total) * 100), complete: s.owned === s.total }));
}

/** Which collection milestones a player has newly reached. */
function milestonesReached(pct, claimed = []) {
  const done = new Set(claimed);
  return COLLECTION_MILESTONES.filter(m => pct >= m.pct && !done.has("collection" + m.pct));
}

/* =====================================================================
   SIMULATION — `node scripts/economy-sim.js`
   Answers "is this economy generous, sustainable, and not accidentally
   impossible?" without anybody having to grind for a week to find out.
   ===================================================================== */
function simulate(chestId, n, { owned = [], rng = Math.random, pity = { sinceEpic: 0, sinceNew: 0 } } = {}) {
  const inv = new Set(owned);
  let gold = 0, dupes = 0, news = 0, slots = 0, goldSlots = 0;
  const rarityCounts = RARITIES.reduce((m, r) => (m[r] = 0, m), {});
  const firstSeen = {};
  let p = { ...pity };
  for (let i = 0; i < n; i++) {
    const res = openChest(chestId, { owned: inv, pity: p }, rng);
    gold += res.gold; p = res.pity;
    for (const r of res.rewards) {
      if (r.kind === "gold") { goldSlots++; continue; }
      slots++;
      rarityCounts[r.rarity]++;
      if (r.kind === "duplicate") dupes++;
      else { news++; inv.add(r.id); if (!firstSeen[r.rarity]) firstSeen[r.rarity] = i + 1; }
    }
  }
  const trackedTotal = collectionStats([...inv]).total;
  return {
    chestId, opened: n,
    totalGold: gold, avgGold: +(gold / n).toFixed(1),
    cosmeticSlots: slots, goldSlots,
    newItems: news, duplicates: dupes,
    duplicateRate: slots ? +(dupes / slots * 100).toFixed(1) : 0,
    rarityCounts,
    rarityPct: RARITIES.reduce((m, r) => (m[r] = slots ? +(rarityCounts[r] / slots * 100).toFixed(2) : 0, m), {}),
    firstSeen,
    collectionOwned: [...inv].filter(id => COSMETIC_BY_ID.has(id)).length,
    collectionTotal: trackedTotal,
    endPity: p
  };
}

/** A seeded rng so simulations and tests are reproducible. */
function seededRng(seed = 1) {
  let s = seed >>> 0 || 1;
  return function () {
    s ^= s << 13; s >>>= 0;
    s ^= s >> 17;
    s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}

/* ---------------- daily featured deals ----------------
   The Featured tab is a rotating, server-picked "on sale today" shelf, and
   — this is the point of it — a deal is the ONE thing that can make a
   chest-, daily- or ultra-exclusive cosmetic buyable at all, at a random
   discount, for as long as today's rotation lasts. Both the selection AND
   the discounts are derived from the UTC day number through the same seeded
   rng every profile, every server process and every client agree on —
   nobody rolls their own "featured" table, so it is identical for every
   player and stable for the whole day, restart or not.

   Only two pools are permanently excluded, on principle rather than as a
   filter of convenience:
     · secret — name easter eggs (bg_dev, bg_mexico). Nobody but the two
       players whose name unlocks them can ever obtain these, so "on sale"
       would be a straight lie for everyone else looking at the shelf.
     · emote  — emotes are not part of the gold economy at all: they unlock
       from play stats, never from gold. Pricing one here would contradict
       that outright. */
const FEATURED_SIZE = 8;
const FEATURED_DISCOUNT_MIN = 15;
const FEATURED_DISCOUNT_MAX = 40;
const FEATURED_SEED_SALT = 0x53424d42; // "SBMB", arbitrary — just keeps this rotation's rng stream apart from any other seeded-by-day roll
// Secrets are not for sale, and a "deal" on something everybody already owns
// for free is not a deal.
const FEATURED_EXCLUDED_POOLS = new Set(["secret", "starter", "feat"]);
const DAY_MS = 86400000;

function featuredDay(now = Date.now()) {
  return Math.floor(now / DAY_MS);
}

function seededShuffle(list, rng) {
  const arr = [...list];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/** Today's rotating Featured deals — same picks, same prices, for everyone,
    until the next UTC day rolls over. */
function dailyFeaturedDeals(now = Date.now()) {
  const day = featuredDay(now);
  const eligible = ALL_COSMETICS.filter(c => !FEATURED_EXCLUDED_POOLS.has(c.pool) && c.type !== "emote");
  const rng = seededRng((day ^ FEATURED_SEED_SALT) >>> 0);
  const picked = seededShuffle(eligible, rng).slice(0, Math.min(FEATURED_SIZE, eligible.length));
  const items = picked.map(c => {
    // Chest/daily/ultra-exclusive items have no price at all outside this
    // shelf — priced here off the same rarity ladder direct purchases use.
    const originalPrice = typeof c.price === "number" ? c.price : (PRICE_BY_RARITY[c.rarity] || PRICE_BY_RARITY.common);
    const pct = FEATURED_DISCOUNT_MIN + Math.floor(rng() * (FEATURED_DISCOUNT_MAX - FEATURED_DISCOUNT_MIN + 1));
    // Rounded to the nearest 5 gold so a sale price never lands on an ugly number.
    const price = Math.max(1, Math.round(originalPrice * (100 - pct) / 100 / 5) * 5);
    return { id: c.id, price, originalPrice, discountPct: pct };
  });
  return { day, resetAt: (day + 1) * DAY_MS, items };
}

/** The active deal for one cosmetic today, or null if it isn't featured. */
function featuredDealFor(cosmeticId, now = Date.now()) {
  return dailyFeaturedDeals(now).items.find(d => d.id === cosmeticId) || null;
}

/* ---------------- legacy-balance migration ----------------
   Prices moved from a 60–250 range to a 2,500–100,000 range. Leaving old
   balances untouched would silently delete every veteran's purchasing power,
   so every pre-existing gold balance is converted ONCE by this factor (and
   the profile is stamped so it can never happen twice). 40× is chosen so the
   cheapest thing you could afford before is still the cheapest thing you can
   afford after: 60 old gold ≈ 2,400 new, one Bronze Chest away from 2,500. */
const GOLD_MIGRATION_MULTIPLIER = 40;
const ECON_VERSION = 3; // profile.econV — 3 = post-chest-economy

module.exports = {
  RARITIES, RARITY_META, rarityOrder, atLeast,
  PRICE_BY_RARITY, PRESTIGE_PRICE, BASIC_PRICE, COLLECTIONS, collectionSets,
  AVATARS_CATALOG, FRAMES_CATALOG, BOMBS_CATALOG, ARROWS_CATALOG, BACKGROUNDS_CATALOG,
  ALL_COSMETICS, COSMETIC_BY_ID, COSMETIC_TYPES, CATEGORY_OF_TYPE,
  CHESTS, CHEST_IDS, BUYABLE_CHEST_IDS, MAX_CHEST_PURCHASE_QTY, MAX_CHEST_OPEN_BATCH, MAX_CHEST_OPEN_SALVO,
  DUPLICATE_GOLD, COLLECTION_COMPLETE_BONUS, PITY, DUPLICATE_MILESTONE, DUPLICATE_MILESTONE_ITEM,
  GOLD, LP, MATCH_CHESTS, DAILY_CHEST_MIN_CORRECT, DAILY_STREAK_MILESTONES,
  ANTI_FARM, COLLECTION_MILESTONES, LEADERBOARD_DROPS, dropForRank,
  GOLD_MIGRATION_MULTIPLIER, ECON_VERSION,
  chestPool, chestsContaining, acquisitionLabel, sourceBadge, duplicateGold,
  rollRarity, pickCosmetic, openChest, pityStatus, chestInfo,
  collectionStats, milestonesReached, simulate, seededRng,
  dailyFeaturedDeals, featuredDealFor, featuredDay
};
