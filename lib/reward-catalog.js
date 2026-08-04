"use strict";
/* =====================================================================
   SPELLBOMB — REWARD CATALOG (tiers, prize cosmetics, grant contents)

   Every value a leaderboard placement or an achievement can pay lives HERE,
   as data. Nothing in server.js, nothing in the client, and nothing in a test
   may state a reward amount of its own — they all read this table, which is
   what stops the shop's odds panel, the claim screen and the actual payout
   from ever telling three different stories.

   WHAT THIS FILE ADDS TO THE ECONOMY

   lib/economy.js owns the SHOP economy: things you buy, things chests roll,
   prices, odds, duplicate values. This file owns the PRIZE economy: things
   you can only be given for placing or achieving. They are deliberately
   separate catalogs joined by id, because prize cosmetics must never leak
   into a chest pool or a price list — a Champion's crown you can buy is not
   a Champion's crown.

   THE PRIZE POOLS

     ladder   leaderboard-only. Earned by placing on a daily or weekly board.
     feat     achievement-only. Earned by completing a specific achievement.
     chest    chest-only. Rolled when a chest is opened, on its own slot.
     season   seasonal. Granted by a dated event; never bought, never rolled.

   None of these carry a price and none can be bought, which is why there is
   no prize tab in the shop. All of them stay out of collection-completion
   percentages, so a prize you had no chance to win cannot make somebody's
   collection look incomplete forever.

   ON THE `chest` POOL. Every other pool is granted by name — a placement or
   an achievement hands over a specific id. `chest` is the one that is ROLLED,
   and it is deliberately NOT done by adding these to CHESTS[*].pools: that
   list feeds lib/economy.js, whose cosmetics are priced, duplicated into
   gold, and counted towards collection completion. A prize must be none of
   those things. So the chest prize is rolled separately, after the ordinary
   chest result, by the server — see rollChestPrize in server.js. economy.js
   still knows nothing about this file, which is the property that keeps a
   prize from ever showing up with a price on it.

   NO GAMEPLAY ADVANTAGE. Every item here is visual identity: a colour, a
   flourish, a word under your name. Nothing changes a fuse length, a timer, a
   word pool, or a score. That is a hard rule, not a preference.
   ===================================================================== */

/* ---------------- cosmetic types this file introduces ----------------

   Each new type renders through a surface that ALREADY EXISTS in the client,
   which is the test for whether a reward is real:

     title      a word under your name — leaderboard rows, player cards, profile
     nameplate  the plate your name sits on — player cards, leaderboard rows
     badge      a small emblem beside your name
     fuse       the colour of the bomb's fuse ring and spark
     trail      the colour of the pass arrow's trail
     boom       the palette of the explosion flash
     victory    the flourish on the victory screen
     entrance   how your card arrives in the lobby
     announcer  which voice pack calls the game

   A type with no render path is not in this list. */
const PRIZE_TYPES = ["title", "nameplate", "badge", "fuse", "trail", "boom", "victory", "entrance", "announcer"];
const PRIZE_POOLS = ["ladder", "feat", "chest", "season"];
/* type -> the profile.owned array it lands in, and the equipped slot it fills. */
const PRIZE_CATEGORY = {
  title: "titles", nameplate: "nameplates", badge: "badges", fuse: "fuses",
  trail: "trails", boom: "booms", victory: "victories", entrance: "entrances",
  announcer: "announcers"
};
/* The "wearing nothing" value for each slot. Always owned, always allowed. */
const PRIZE_DEFAULT = {
  title: "none", nameplate: "none", badge: "none", fuse: "classic",
  trail: "classic", boom: "classic", victory: "classic", entrance: "classic",
  announcer: "classic"
};

/* ---------------- themed sets ----------------
   A set is a group of items that visually belong together, so a player who
   wins a week ends up looking like they won a week rather than wearing five
   unrelated colours. Sets are cosmetic metadata only — completing one grants
   nothing extra, it is just legible. */
const SETS = {
  champion:  { id: "champion",  name: "Champion's Regalia", blurb: "Gold leaf and a very smug glow. Weekly #1 only.", accent: "#ffb703" },
  podium:    { id: "podium",    name: "Podium",             blurb: "Silver and bronze, worn by people who nearly won.", accent: "#cbd5e1" },
  streak:    { id: "streak",    name: "Streakburn",         blurb: "For players who simply refuse to miss a day.",     accent: "#ff6b35" },
  bookworm:  { id: "bookworm",  name: "Bookworm",           blurb: "Ink, vellum and quiet superiority.",               accent: "#8ecae6" },
  midnight:  { id: "midnight",  name: "Midnight Oil",       blurb: "Earned at hours no reasonable person is awake.",   accent: "#7c5cff" },
  dynasty:   { id: "dynasty",   name: "Chad Dynasty",       blurb: "You beat the Chad Bot. Repeatedly. On purpose.",   accent: "#3ddc97" },
  /* Sets for the chest/feat prizes below. The ladder sets above are handed out
     by placement, so they stay small and rare on purpose; these are the ones a
     player can actually work towards, so each is broad enough to be worth
     chasing and still reads as one look once it is finished. */
  vault:     { id: "vault",     name: "The Vault",          blurb: "Everything here came out of a chest. Loudly.",     accent: "#f4a261" },
  arcade:    { id: "arcade",    name: "Arcade Row",         blurb: "Neon, sticky carpet, one very high score.",        accent: "#ff4ecd" },
  tempest:   { id: "tempest",   name: "Tempest",            blurb: "Weather that follows one person around.",          accent: "#48cae4" },
  archive:   { id: "archive",   name: "The Archive",        blurb: "Paper, dust, an unreasonable vocabulary.",         accent: "#e9c46a" },
  gremlin:   { id: "gremlin",   name: "Gremlin Tier",       blurb: "Awarded for being a menace. Worn with pride.",     accent: "#9ef01a" },
  apex:      { id: "apex",      name: "Apex",               blurb: "The ceiling of the game, worn by people at it.",   accent: "#4cc9f0" }
};

/* ---------------- the prize catalog ----------------
   `art` is a small token the client turns into real CSS (a gradient stop, a
   stroke colour, an animation name) — never raw markup, never a URL. */
const P = (id, type, key, name, rarity, pool, flavor, art, extra = {}) =>
  ({ id, type, key, name, rarity, pool, flavor, art, price: null, prize: true, ...extra });

const PRIZE_COSMETICS = [
  /* ---- titles: the cheapest, most legible flex in the game ---- */
  P("ti_champion",   "title", "champion",   "CHAMPION",          "legendary", "ladder", "Won a whole week. Says so.",                    { color: "#ffb703" }, { set: "champion" }),
  P("ti_runner_up",  "title", "runner_up",  "RUNNER-UP",         "epic",      "ladder", "So close you could taste the gold leaf.",       { color: "#cbd5e1" }, { set: "podium" }),
  P("ti_bronzed",    "title", "bronzed",    "BRONZED",           "rare",      "ladder", "Third is a medal. Third is fine. Third is FINE.", { color: "#cd7f32" }, { set: "podium" }),
  P("ti_top_ten",    "title", "top_ten",    "TOP TEN",           "rare",      "ladder", "Double digits, the good kind.",                 { color: "#4cc9f0" }),
  P("ti_daily_king", "title", "daily_king", "KING OF THE DAY",   "epic",      "ladder", "For exactly 24 hours you were the problem.",    { color: "#ffd166" }),
  P("ti_regular",    "title", "regular",    "THE REGULAR",       "uncommon",  "feat",   "Shows up. Every day. Like weather.",            { color: "#3ddc97" }, { set: "streak" }),
  P("ti_speller",    "title", "speller",    "CERTIFIED SPELLER", "uncommon",  "feat",   "The dictionary has stopped arguing.",           { color: "#8ecae6" }, { set: "bookworm" }),
  P("ti_unbothered", "title", "unbothered", "UNBOTHERED",        "rare",      "feat",   "The fuse was at 0.3s. You did not blink.",      { color: "#ff4d6d" }),
  P("ti_chadslayer", "title", "chadslayer", "CHADSLAYER",        "legendary", "feat",   "The Chad Bot does not want to talk about it.",  { color: "#3ddc97" }, { set: "dynasty" }),
  P("ti_nocturnal",  "title", "nocturnal",  "NOCTURNAL",         "rare",      "feat",   "Spelling at 3 AM is a lifestyle.",              { color: "#7c5cff" }, { set: "midnight" }),
  P("ti_hoarder",    "title", "hoarder",    "CHEST GOBLIN",      "rare",      "feat",   "You have a problem and the problem is loot.",   { color: "#ffb703" }),
  P("ti_glass",      "title", "glass",      "MADE OF GLASS",     "uncommon",  "feat",   "Explodes first. Every time. Reliable, really.", { color: "#9fb0c9" }, { hidden: true }),

  /* ---- nameplates ---- */
  P("np_laurel",   "nameplate", "laurel",   "Laurel Plate",   "legendary", "ladder", "Gold laurels that quietly rotate. Insufferable.", { from: "#ffb703", to: "#fff1a8", anim: "shimmer" }, { set: "champion" }),
  P("np_silver",   "nameplate", "silver",   "Silver Plate",   "epic",      "ladder", "Cool, clean, one place off perfect.",             { from: "#cbd5e1", to: "#8fa3bf", anim: "sheen" },   { set: "podium" }),
  P("np_bronze",   "nameplate", "bronze",   "Bronze Plate",   "rare",      "ladder", "Warm metal. Honest work.",                        { from: "#cd7f32", to: "#8b5a2b", anim: "none" },     { set: "podium" }),
  P("np_ladder",   "nameplate", "ladder",   "Ladder Plate",   "rare",      "ladder", "Proof you were on the board at all.",             { from: "#4cc9f0", to: "#2563eb", anim: "none" }),
  P("np_ember",    "nameplate", "ember",    "Ember Plate",    "epic",      "feat",   "Still warm from a streak that would not die.",    { from: "#ff6b35", to: "#ff4d6d", anim: "pulse" },    { set: "streak" }),
  P("np_vellum",   "nameplate", "vellum",   "Vellum Plate",   "rare",      "feat",   "Aged paper, faintly smug.",                       { from: "#f4e4c1", to: "#c9a227", anim: "none" },     { set: "bookworm" }),
  P("np_void",     "nameplate", "void",     "Void Plate",     "epic",      "feat",   "Light goes in. Nothing comes out.",               { from: "#1a1030", to: "#7c5cff", anim: "drift" },    { set: "midnight" }),
  P("np_circuit",  "nameplate", "circuit",  "Circuit Plate",  "legendary", "feat",   "Salvaged from the Chad Bot. It was not using it.", { from: "#0b3d2e", to: "#3ddc97", anim: "scan" },    { set: "dynasty" }),

  /* ---- badges ---- */
  P("bd_crown",    "badge", "crown",    "Crown",         "legendary", "ladder", "One per week, worldwide.",                { glyph: "👑" }, { set: "champion" }),
  P("bd_medal2",   "badge", "medal2",   "Silver Medal",  "epic",      "ladder", "Second place, first-class metal.",        { glyph: "🥈" }, { set: "podium" }),
  P("bd_medal3",   "badge", "medal3",   "Bronze Medal",  "rare",      "ladder", "Bronze is just spicy copper.",            { glyph: "🥉" }, { set: "podium" }),
  P("bd_ten",      "badge", "ten",      "Top Ten Pin",   "rare",      "ladder", "A tiny pin for a real achievement.",      { glyph: "🔟" }),
  P("bd_flame",    "badge", "flame",    "Streak Flame",  "epic",      "feat",   "It has been burning for a worrying time.", { glyph: "🔥" }, { set: "streak" }),
  P("bd_quill",    "badge", "quill",    "Quill",         "rare",      "feat",   "For people who spell 'onomatopoeia' for fun.", { glyph: "🪶" }, { set: "bookworm" }),
  P("bd_moon",     "badge", "moon",     "Moon Sliver",   "rare",      "feat",   "Awarded for questionable sleep hygiene.", { glyph: "🌙" }, { set: "midnight" }),
  P("bd_bolt",     "badge", "bolt",     "Reflex Bolt",   "epic",      "feat",   "Answered before the word finished.",      { glyph: "⚡" }),
  P("bd_skull",    "badge", "skull",    "Bomb Skull",    "uncommon",  "feat",   "You have been blown up an impressive number of times.", { glyph: "💀" }, { hidden: true }),
  P("bd_goat",     "badge", "goat",     "The Goat",      "legendary", "feat",   "Nobody will explain what this one is for.", { glyph: "🐐" }, { hidden: true }),

  /* ---- fuse colours ---- */
  P("fu_gold",     "fuse", "gold",     "Gold Fuse",      "legendary", "ladder", "Burns rich. Burns loud.",              { color: "#ffb703", glow: "rgba(255,183,3,.85)" }, { set: "champion" }),
  P("fu_frost",    "fuse", "frost",    "Frost Fuse",     "rare",      "ladder", "Somehow still lit.",                   { color: "#8ecae6", glow: "rgba(142,202,230,.8)" }),
  P("fu_ember",    "fuse", "ember",    "Ember Fuse",     "epic",      "feat",   "Orange going on furious.",             { color: "#ff6b35", glow: "rgba(255,107,53,.85)" }, { set: "streak" }),
  P("fu_ink",      "fuse", "ink",      "Ink Fuse",       "rare",      "feat",   "A fuse the colour of a fountain pen.", { color: "#5b8def", glow: "rgba(91,141,239,.8)" },  { set: "bookworm" }),
  P("fu_void",     "fuse", "void",     "Void Fuse",      "epic",      "feat",   "Purple, and slightly wrong.",          { color: "#a06bff", glow: "rgba(160,107,255,.9)" }, { set: "midnight" }),
  P("fu_matrix",   "fuse", "matrix",   "Matrix Fuse",    "legendary", "feat",   "The Chad Bot's own wiring.",           { color: "#3ddc97", glow: "rgba(61,220,151,.9)" },  { set: "dynasty" }),
  P("fu_bubblegum","fuse", "bubblegum","Bubblegum Fuse", "uncommon",  "feat",   "Dangerously pink.",                    { color: "#ff8fd0", glow: "rgba(255,143,208,.8)" }),

  /* ---- pass-arrow trails ---- */
  P("tr_comet",    "trail", "comet",    "Comet Trail",   "legendary", "ladder", "Leaves a streak of gold across the arena.", { from: "#fff1a8", to: "#ffb703" }, { set: "champion" }),
  P("tr_chrome",   "trail", "chrome",   "Chrome Trail",  "epic",      "ladder", "Mirror-bright. Very second place.",         { from: "#e8eef7", to: "#8fa3bf" }, { set: "podium" }),
  P("tr_cinder",   "trail", "cinder",   "Cinder Trail",  "epic",      "feat",   "Sparks that refuse to go out.",             { from: "#ff6b35", to: "#ff4d6d" }, { set: "streak" }),
  P("tr_ribbon",   "trail", "ribbon",   "Ribbon Trail",  "rare",      "feat",   "A tidy ink ribbon, like good handwriting.", { from: "#8ecae6", to: "#5b8def" }, { set: "bookworm" }),
  P("tr_starfall", "trail", "starfall", "Starfall Trail","epic",      "feat",   "Small stars, falling upward. Rude.",        { from: "#c084fc", to: "#7c5cff" }, { set: "midnight" }),
  P("tr_data",     "trail", "data",     "Datastream",    "legendary", "feat",   "Ones, zeroes, and a lot of showing off.",   { from: "#3ddc97", to: "#0b3d2e" }, { set: "dynasty" }),

  /* ---- explosion palettes ---- */
  P("bo_goldburst","boom", "goldburst","Gold Burst",     "legendary", "ladder", "Even losing looks expensive.",   { a: "#fff6d8", b: "#ffb703", c: "#ff9e00" }, { set: "champion" }),
  P("bo_silver",   "boom", "silver",   "Silver Burst",   "epic",      "ladder", "A clean, cold detonation.",      { a: "#ffffff", b: "#cbd5e1", c: "#6b7c95" }, { set: "podium" }),
  P("bo_wildfire", "boom", "wildfire", "Wildfire",       "epic",      "feat",   "Take the whole arena with you.", { a: "#fff0d0", b: "#ff6b35", c: "#c1121f" }, { set: "streak" }),
  P("bo_inkblot",  "boom", "inkblot",  "Inkblot",        "rare",      "feat",   "You did not explode. You blotted.", { a: "#e8f1ff", b: "#5b8def", c: "#1b3a6b" }, { set: "bookworm" }),
  P("bo_eclipse",  "boom", "eclipse",  "Eclipse",        "epic",      "feat",   "Goes dark before it goes bright.", { a: "#dcc9ff", b: "#7c5cff", c: "#1a1030" }, { set: "midnight" }),
  P("bo_overclock","boom", "overclock","Overclock",      "legendary", "feat",   "Emerald, and far too fast.",     { a: "#d9fff0", b: "#3ddc97", c: "#0b3d2e" }, { set: "dynasty" }),
  P("bo_confetti", "boom", "confetti", "Party Popper",   "uncommon",  "feat",   "Losing, but festively.",         { a: "#fff", b: "#ff8fd0", c: "#7c5cff" }, { hidden: true }),

  /* ---- victory flourishes ---- */
  P("vi_laurels",  "victory", "laurels",  "Laurel Rain",   "legendary", "ladder", "Gold laurels fall on you specifically.", { glyphs: "🏆👑✨", tint: "#ffb703" }, { set: "champion" }),
  P("vi_silvers",  "victory", "silvers",  "Silver Shower", "epic",      "ladder", "Tasteful. Restrained. Second.",         { glyphs: "🥈✨❄️", tint: "#cbd5e1" }, { set: "podium" }),
  P("vi_firework", "victory", "firework", "Fireworks",     "rare",      "ladder", "The classic. Still works.",             { glyphs: "🎆🎇✨", tint: "#ff4d6d" }),
  P("vi_bookfall", "victory", "bookfall", "Book Rain",     "rare",      "feat",   "It is raining dictionaries. Deserved.", { glyphs: "📚📖🪶", tint: "#8ecae6" }, { set: "bookworm" }),
  P("vi_meteor",   "victory", "meteor",   "Meteor Shower", "epic",      "feat",   "The sky agrees with your result.",      { glyphs: "🌠⭐🌙", tint: "#7c5cff" }, { set: "midnight" }),
  P("vi_dynasty",  "victory", "dynasty",  "Dynasty",       "legendary", "feat",   "Green rain and the sound of a bot crying.", { glyphs: "🤖💚⚡", tint: "#3ddc97" }, { set: "dynasty" }),

  /* ---- lobby entrances ---- */
  P("en_descend",  "entrance", "descend",  "Grand Descent", "legendary", "ladder", "You arrive from above. Naturally.", { anim: "descend" }, { set: "champion" }),
  P("en_slide",    "entrance", "slide",    "Slide In",      "rare",      "ladder", "Smooth, sideways, unbothered.",     { anim: "slide" },   { set: "podium" }),
  P("en_ignite",   "entrance", "ignite",   "Ignition",      "epic",      "feat",   "You do not walk in. You catch.",    { anim: "ignite" },  { set: "streak" }),
  P("en_fade",     "entrance", "fade",     "Phase In",      "rare",      "feat",   "Were you always there? Unclear.",   { anim: "fade" },    { set: "midnight" }),
  P("en_boot",     "entrance", "boot",     "Cold Boot",     "epic",      "feat",   "Loads in like a machine. Rude.",    { anim: "boot" },    { set: "dynasty" }),

  /* ---- announcer voice packs ----
     These select an existing SFX variant profile (the game already ships
     hi/base/lo variants of every call), so each pack is a real, audible
     change with no new audio assets required. */
  P("an_hype",     "announcer", "hype",   "Hype Announcer",  "epic",      "ladder", "Everything is the greatest thing that has ever happened.", { variant: "hi",   pitch: 1.08 }),
  P("an_grave",    "announcer", "grave",  "Grave Announcer", "rare",      "feat",   "Treats every round like a documentary about loss.",       { variant: "lo",   pitch: 0.92 }, { set: "midnight" }),
  P("an_arcade",   "announcer", "arcade", "Arcade Cabinet",  "rare",      "feat",   "1987. A carpet you can smell through the screen.",        { variant: "hi",   pitch: 1.15 }),
  P("an_robot",    "announcer", "robot",  "Bot Announcer",   "legendary", "feat",   "The Chad Bot commentates its own defeat.",                { variant: "lo",   pitch: 0.85 }, { set: "dynasty" }),

  /* =================================================================
     CHEST + ACHIEVEMENT PRIZES

     Not buyable, not in any shop tab, not in a chest's cosmetic pool. The
     `chest` ones are rolled on the chest's own prize slot; the `feat` ones
     are named by an achievement in lib/achievements.js. Everything below is
     a colour, a plate or a glyph — no art assets, no new render paths.
     ================================================================= */

  /* ---- titles: chest ---- */
  P("ti_vaulted",     "title", "vaulted",     "VAULTED",          "legendary", "chest", "Whatever was in there, you have it now.",        { color: "#f4a261" }, { set: "vault" }),
  P("ti_keyholder",   "title", "keyholder",   "KEYHOLDER",        "epic",      "chest", "Opens things. Professionally.",                  { color: "#e9c46a" }, { set: "vault" }),
  P("ti_gilded",      "title", "gilded",      "GILDED",           "rare",      "chest", "A thin layer of gold over ordinary behaviour.",  { color: "#ffd166" }, { set: "vault" }),
  P("ti_unboxer",     "title", "unboxer",     "SERIAL UNBOXER",   "rare",      "chest", "The lid never stood a chance.",                  { color: "#e76f51" }, { set: "vault" }),
  P("ti_neon",        "title", "neon",        "NEON",             "epic",      "chest", "Buzzes faintly. Attracts moths.",                { color: "#ff4ecd" }, { set: "arcade" }),
  P("ti_highscore",   "title", "highscore",   "HIGH SCORE",       "rare",      "chest", "Three letters, immortalised badly.",             { color: "#ff70e0" }, { set: "arcade" }),
  P("ti_insertcoin",  "title", "insertcoin",  "INSERT COIN",      "uncommon",  "chest", "The most honest sentence in gaming.",            { color: "#c77dff" }, { set: "arcade" }),
  P("ti_cabinet",     "title", "cabinet",     "CABINET DWELLER",  "rare",      "chest", "You live here now. The staff have accepted it.", { color: "#9d4edd" }, { set: "arcade" }),
  P("ti_static",      "title", "static",      "STATIC",           "uncommon",  "chest", "Your jumper is a hazard.",                       { color: "#48cae4" }, { set: "tempest" }),
  P("ti_thunderhead", "title", "thunderhead", "THUNDERHEAD",      "epic",      "chest", "Visible from the next town over.",               { color: "#0096c7" }, { set: "tempest" }),
  P("ti_downpour",    "title", "downpour",    "DOWNPOUR",         "rare",      "chest", "Relentless, and slightly personal.",             { color: "#5390d9" }, { set: "tempest" }),
  P("ti_marginalia",  "title", "marginalia",  "MARGINALIA",       "rare",      "chest", "Your notes are longer than the book.",           { color: "#e9c46a" }, { set: "archive" }),
  P("ti_footnote",    "title", "footnote",    "FOOTNOTE",         "uncommon",  "chest", "Small, pedantic, load-bearing.",                 { color: "#d4a373" }, { set: "archive" }),
  P("ti_firstedition","title", "firstedition","FIRST EDITION",    "epic",      "chest", "Slightly foxed. Considerably valuable.",         { color: "#c9a227" }, { set: "archive" }),
  P("ti_gremlin",     "title", "gremlin",     "GREMLIN",          "uncommon",  "chest", "Small. Loud. Entirely your fault.",              { color: "#9ef01a" }, { set: "gremlin" }),
  P("ti_menace",      "title", "menace",      "MINOR MENACE",     "rare",      "chest", "Not a threat. Just tiring.",                     { color: "#70e000" }, { set: "gremlin" }),
  P("ti_lucky",       "title", "lucky",       "LUCKY STREAK",     "uncommon",  "chest", "It will end. It always ends.",                   { color: "#3ddc97" }),
  P("ti_bombshell",   "title", "bombshell",   "BOMBSHELL",        "epic",      "chest", "Arrives loudly. Leaves a crater.",               { color: "#ff4d6d" }),
  P("ti_understudy",  "title", "understudy",  "UNDERSTUDY",       "common",    "chest", "Knows every line. Never called on.",             { color: "#9fb0c9" }),
  P("ti_wildcard",    "title", "wildcard",    "WILDCARD",         "rare",      "chest", "Nobody, including you, knows what happens next.", { color: "#c77dff" }),

  /* ---- titles: achievement ---- */
  P("ti_apex",        "title", "apex",        "APEX",             "legendary", "feat",  "The top of the game. Thin air up there.",        { color: "#4cc9f0" }, { set: "apex" }),
  P("ti_flawless",    "title", "flawless",    "FLAWLESS",         "epic",      "feat",  "Fifty wins. Not one wrong letter.",              { color: "#90e0ef" }, { set: "apex" }),
  P("ti_metronome",   "title", "metronome",   "METRONOME",        "rare",      "feat",  "Tick. Correct. Tick. Correct.",                  { color: "#00b4d8" }, { set: "apex" }),
  P("ti_polyglot",    "title", "polyglot",    "POLYGLOT",         "epic",      "feat",  "A thousand hard words, none of them a problem.", { color: "#e9c46a" }, { set: "archive" }),
  P("ti_lexicon",     "title", "lexicon",     "WALKING LEXICON",  "legendary", "feat",  "At this point you are a reference work.",        { color: "#f4a261" }, { set: "archive" }),
  P("ti_ironwill",    "title", "ironwill",    "IRON WILL",        "epic",      "feat",  "A thousand near-death experiences, survived.",   { color: "#adb5bd" }),
  P("ti_comeback",    "title", "comeback",    "COMEBACK KID",     "rare",      "feat",  "Down to one heart is where you live.",           { color: "#ff8fd0" }),
  P("ti_earlybird",   "title", "earlybird",   "EARLY BIRD",       "uncommon",  "feat",  "Spelling before the kettle has boiled.",         { color: "#ffd166" }),
  P("ti_survivor",    "title", "survivor",    "LAST ONE STANDING","rare",      "feat",  "Five hundred rounds. Still holding.",            { color: "#3ddc97" }),
  P("ti_butterfingers","title","butterfingers","BUTTERFINGERS",   "uncommon",  "feat",  "A thousand explosions, all of them yours.",      { color: "#ffb703" }, { hidden: true, set: "gremlin" }),

  /* ---- nameplates: chest ---- */
  P("np_vault",     "nameplate", "vault",     "Vault Plate",     "legendary", "chest", "Reinforced, and showing off about it.",  { from: "#f4a261", to: "#e76f51", anim: "shimmer" }, { set: "vault" }),
  P("np_arcade",    "nameplate", "arcade",    "Arcade Plate",    "epic",      "chest", "Backlit in a colour that never existed in nature.", { from: "#ff4ecd", to: "#7c5cff", anim: "scan" }, { set: "arcade" }),
  P("np_storm",     "nameplate", "storm",     "Storm Plate",     "epic",      "chest", "Something is building behind your name.", { from: "#48cae4", to: "#023e8a", anim: "drift" }, { set: "tempest" }),
  P("np_parchment", "nameplate", "parchment", "Parchment Plate", "rare",      "chest", "Older than the game. Somehow.",          { from: "#e9c46a", to: "#a9762f", anim: "none" },   { set: "archive" }),
  P("np_slime",     "nameplate", "slime",     "Slime Plate",     "uncommon",  "chest", "It is faintly damp and nobody knows why.", { from: "#9ef01a", to: "#38b000", anim: "pulse" }, { set: "gremlin" }),
  P("np_copper",    "nameplate", "copper",    "Copper Plate",    "rare",      "chest", "Warm, honest, going slightly green.",    { from: "#e0a458", to: "#8b5a2b", anim: "sheen" }),

  /* ---- nameplates: achievement ---- */
  P("np_apex",      "nameplate", "apex",      "Apex Plate",      "legendary", "feat",  "Worn by people at the ceiling of the game.", { from: "#4cc9f0", to: "#3a0ca3", anim: "shimmer" }, { set: "apex" }),
  P("np_aurora",    "nameplate", "aurora",    "Aurora Plate",    "epic",      "feat",  "A hundred nights, and the sky noticed.",   { from: "#80ffdb", to: "#5390d9", anim: "shimmer" }, { set: "tempest" }),
  P("np_obsidian",  "nameplate", "obsidian",  "Obsidian Plate",  "legendary", "feat",  "Five thousand matches, pressed into glass.", { from: "#2b2d42", to: "#0b090a", anim: "drift" }),
  P("np_marble",    "nameplate", "marble",    "Marble Plate",    "epic",      "feat",  "Institutional. Faintly intimidating.",     { from: "#f8f9fa", to: "#adb5bd", anim: "sheen" }),

  /* ---- badges: chest ---- */
  P("bd_key",       "badge", "key",       "Vault Key",     "epic",      "chest", "Fits exactly one lock and you own it.",   { glyph: "🗝️" }, { set: "vault" }),
  P("bd_gem",       "badge", "gem",       "Loose Gem",     "rare",      "chest", "Fell out of something expensive.",        { glyph: "💎" }, { set: "vault" }),
  P("bd_joystick",  "badge", "joystick",  "Joystick",      "rare",      "chest", "The stiff one on the end cabinet.",       { glyph: "🕹️" }, { set: "arcade" }),
  P("bd_ghost",     "badge", "ghost",     "Cabinet Ghost", "uncommon",  "chest", "Haunts the high score table politely.",   { glyph: "👾" }, { set: "arcade" }),
  P("bd_cloud",     "badge", "cloud",     "Storm Cloud",   "rare",      "chest", "Personal weather. Follows you indoors.",  { glyph: "🌩️" }, { set: "tempest" }),
  P("bd_gremlin",   "badge", "gremlin",   "Gremlin",       "uncommon",  "chest", "It got into the machine and it lives there now.", { glyph: "👺" }, { set: "gremlin" }),

  /* ---- badges: achievement ---- */
  P("bd_apex",      "badge", "apex",      "Apex Mark",     "legendary", "feat",  "Given for hitting a number most people never see.", { glyph: "🔱" }, { set: "apex" }),
  P("bd_book",      "badge", "book",      "Bookmark",      "rare",      "feat",  "Twenty-five thousand words in. Keeping your place.", { glyph: "🔖" }, { set: "archive" }),
  P("bd_metronome", "badge", "metronome", "Metronome",     "epic",      "feat",  "Five thousand fast answers, evenly spaced.", { glyph: "⏱️" }),
  P("bd_banana",    "badge", "banana",    "Banana Peel",   "uncommon",  "feat",  "Nobody will explain this one either.",    { glyph: "🍌" }, { hidden: true, set: "gremlin" }),

  /* ---- seasonal ---- */
  P("np_frostfair","nameplate", "frostfair","Frost Fair Plate","epic","season","Winter season. Not coming back.", { from:"#bfe9ff", to:"#5b8def", anim:"sheen" }, { season: "winter" }),
  P("ti_frostfair","title",     "frostfair","FROST FAIR",     "epic","season","You were there when it snowed.",  { color:"#bfe9ff" },                          { season: "winter" })
];

const PRIZE_BY_ID = new Map(PRIZE_COSMETICS.map(c => [c.id, c]));
const prizesOfType = t => PRIZE_COSMETICS.filter(c => c.type === t);

/* =====================================================================
   REWARD TIERS

   `maxRank` is INCLUSIVE and the ladder is read best-first: the first tier a
   rank satisfies is the one it earns, so #2 takes the `maxRank: 3` tier and
   not the `maxRank: 10` one below it.

   `items` are prize-cosmetic ids granted ONCE — the ledger records them, so
   winning #1 twice pays the gold and chests twice and the crown once. That is
   deliberate: a prize should stay rare even when its winner is consistent.
   ===================================================================== */

const DAILY_TIERS = [
  { id: "d1",   maxRank: 1,  label: "Daily Champion", badge: "👑", rarity: "legendary",
    gold: 2500, chests: { golden: 1 }, items: ["ti_daily_king"],
    blurb: "Top of today's board." },
  { id: "d2",   maxRank: 2,  label: "Daily Runner-Up", badge: "🥈", rarity: "epic",
    gold: 1700, chests: { silver: 2 }, items: [],
    blurb: "One place off the crown." },
  { id: "d3",   maxRank: 3,  label: "Daily Podium",   badge: "🥉", rarity: "epic",
    gold: 1200, chests: { silver: 1 }, items: [],
    blurb: "On the podium when the day closed." },
  { id: "d10",  maxRank: 10, label: "Daily Top 10",   badge: "🔟", rarity: "rare",
    gold: 700,  chests: { bronze: 1 }, items: [],
    blurb: "Double digits, the good kind." },
  { id: "d25",  maxRank: 25, label: "Daily Top 25",   badge: "⭐", rarity: "uncommon",
    gold: 350,  chests: {}, items: [],
    blurb: "Comfortably in the running." },
  { id: "d50",  maxRank: 50, label: "Daily Top 50",   badge: "✨", rarity: "common",
    gold: 150,  chests: {}, items: [],
    blurb: "You made the board." }
];

/* The weekly ladder honours the schedule the project already intended:
     #1      Ultra Chest + three Golden Chests
     #2      Ultra Chest
     #3      two Golden Chests
     Top 10  Silver Chest
   Those four chest payouts are the contract; the gold and the prize cosmetics
   are layered on top of them, never in place of them. */
const WEEKLY_TIERS = [
  { id: "w1",   maxRank: 1,  label: "Weekly Champion", badge: "🏆", rarity: "legendary",
    gold: 12000, chests: { ultra: 1, golden: 3 },
    items: ["ti_champion", "np_laurel", "bd_crown", "fu_gold", "tr_comet", "bo_goldburst", "vi_laurels", "en_descend"],
    blurb: "The whole week. The whole set." },
  { id: "w2",   maxRank: 2,  label: "Weekly Runner-Up", badge: "🥈", rarity: "legendary",
    gold: 7000, chests: { ultra: 1 },
    items: ["ti_runner_up", "np_silver", "bd_medal2", "tr_chrome", "bo_silver", "vi_silvers"],
    blurb: "Second on the week is a very loud second." },
  { id: "w3",   maxRank: 3,  label: "Weekly Podium",   badge: "🥉", rarity: "epic",
    gold: 5000, chests: { golden: 2 },
    items: ["ti_bronzed", "np_bronze", "bd_medal3", "en_slide"],
    blurb: "Third on the week. A real medal." },
  { id: "w10",  maxRank: 10, label: "Weekly Top 10",   badge: "🔟", rarity: "epic",
    gold: 2800, chests: { silver: 1 },
    items: ["ti_top_ten", "bd_ten", "np_ladder"],
    blurb: "Top ten in the world, this week." },
  { id: "w25",  maxRank: 25, label: "Weekly Top 25",   badge: "⭐", rarity: "rare",
    gold: 1400, chests: { bronze: 1 }, items: ["fu_frost"],
    blurb: "A strong week's work." },
  { id: "w50",  maxRank: 50, label: "Weekly Top 50",   badge: "✨", rarity: "uncommon",
    gold: 700,  chests: {}, items: [],
    blurb: "You held a place all week." }
];

/* The ladders, with their entry bars. `minLp` is the SAME number the ranking
   service filters the visible board with — see lib/ranking.js. One bar. */
const LADDERS = {
  daily: {
    scope: "daily", periodType: "daily", label: "Daily",
    icon: "📅", minLp: 10, minGames: 1, maxRanked: 50, tiers: DAILY_TIERS,
    blurb: "Resets every night at midnight Pacific."
  },
  weekly: {
    scope: "weekly", periodType: "weekly", label: "Weekly",
    icon: "🗓️", minLp: 60, minGames: 1, maxRanked: 50, tiers: WEEKLY_TIERS,
    blurb: "Settles Sunday at midnight Pacific — the same reset as the daily."
  }
};

/** The tier a finishing position earns on a ladder, or null for "did not place". */
function tierForRank(periodType, rank) {
  const cfg = LADDERS[periodType];
  if (!cfg || !rank || rank < 1 || rank > cfg.maxRanked) return null;
  return cfg.tiers.find(t => rank <= t.maxRank) || null;
}

/* The contents a placement pays, resolved against what the profile ALREADY
   owns. Prize cosmetics are filtered here rather than at claim time so the
   card the player sees is the card they get — a crown they already own is not
   advertised and then silently dropped.

   `ownedIds` is the flat list of every cosmetic id the profile owns. */
function contentsForTier(tier, ownedIds = []) {
  if (!tier) return null;
  const own = new Set(ownedIds);
  const items = (tier.items || []).filter(id => PRIZE_BY_ID.has(id) && !own.has(id));
  return {
    gold: tier.gold || 0,
    chests: { ...(tier.chests || {}) },
    items,
    // Prize cosmetics already owned still cost the player nothing, but the
    // reward should not silently shrink — the duplicate is converted to gold
    // on the same scale the chest economy uses.
    duplicateItems: (tier.items || []).filter(id => own.has(id))
  };
}

/** Flatten a contents block into a human summary line for history/UI. */
function describeContents(c) {
  if (!c) return "";
  const bits = [];
  if (c.gold) bits.push("🪙 " + c.gold.toLocaleString());
  for (const [id, n] of Object.entries(c.chests || {})) bits.push((n > 1 ? n + "× " : "") + id + " chest");
  if ((c.items || []).length) bits.push((c.items.length) + " cosmetic" + (c.items.length > 1 ? "s" : ""));
  return bits.join(" · ");
}

/* Every reward tier as the client is allowed to see it — the same objects the
   server pays from, so the "what this board pays" panel is not a restatement
   of the ladder but the ladder itself. */
function publicLadders() {
  const out = {};
  for (const [k, cfg] of Object.entries(LADDERS)) {
    out[k] = {
      scope: cfg.scope, periodType: cfg.periodType, label: cfg.label, icon: cfg.icon,
      minLp: cfg.minLp, minGames: cfg.minGames, maxRanked: cfg.maxRanked, blurb: cfg.blurb,
      tiers: cfg.tiers.map(t => ({
        id: t.id, maxRank: t.maxRank, label: t.label, badge: t.badge, rarity: t.rarity,
        gold: t.gold, chests: { ...t.chests }, blurb: t.blurb,
        items: (t.items || []).map(id => {
          const it = PRIZE_BY_ID.get(id);
          return it ? { id: it.id, name: it.name, type: it.type, rarity: it.rarity } : null;
        }).filter(Boolean)
      }))
    };
  }
  return out;
}

module.exports = {
  PRIZE_TYPES, PRIZE_POOLS, PRIZE_CATEGORY, PRIZE_DEFAULT,
  SETS, PRIZE_COSMETICS, PRIZE_BY_ID, prizesOfType,
  DAILY_TIERS, WEEKLY_TIERS, LADDERS,
  tierForRank, contentsForTier, describeContents, publicLadders
};
