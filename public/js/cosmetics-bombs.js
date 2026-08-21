"use strict";
/* =====================================================================
   SPELLBOMB — BOMB SKIN TABLE (data only)

   One row per bomb skin. Nothing in here renders anything: the art object
   is a DECLARATIVE spec that public/js/cosmetics.js turns into CSS, and
   lib/economy.js reads the economy columns (rarity/pool/weight) off the
   same rows. That is the whole point — there is exactly one place a bomb
   skin is described, and both halves of the app read it.

   COLUMNS
     id          stable, persisted, never reused (bs_*)
     key         the equip token + CSS suffix (.bombskin-KEY / .mini-bomb.bs-KEY)
     name        display name
     rarity      common | uncommon | rare | epic | legendary
     pool        starter | core | chest | daily | ultra | shop | secret
     collection  themed set id (see COLLECTIONS in cosmetics.js)
     basic       true = a plain colour, priced at the cheap "basic" tier
     weight      loot weight within its rarity (default 1)
     desc        one line of flavour, shown in the item detail panel
     art         render spec:
       base      the body colour. light/deep/edge/cap are DERIVED from it
                 unless given, which is what keeps 60 rows readable.
       pattern   {type,color,color2,size,angle} — stripes | dots | checker |
                 twotone | band | wedge | rings | swirl | cracks | grain | panel
       glow      colour of an outer bloom
       anim      {kind,dur} — hue | breathe | flicker | drift
       overlay   {type,color,color2,dur} — orbit | sweep | liquid | crackglow |
                 ring | sparkle  (drawn on ::after, transform-animated)

   Every id that existed before this table shipped is still here with the
   same id, key and rarity, so existing inventories keep working.
   ===================================================================== */
(function (root) {

  const BOMBS = [
    /* ================= COMMON — the colour wall =================
       These are the backbone of the whole economy: cheap, clean, and
       instantly readable at 44px. Each one gets its own cap colour and
       fuse colour so a "plain red bomb" still reads as designed art
       rather than a hue slider. */
    { id: "bs_crimson", key: "crimson", name: "Crimson", rarity: "common", pool: "core", collection: "classic", basic: true, weight: 2,
      desc: "Deep arterial red. The colour the game was storyboarded in.",
      art: { base: "#c1121f", light: "#ff7b7b", cap: "#3d2b22", capEdge: "#1a110c", fuse: "#ffd08a" } },
    { id: "bs_cherry", key: "cherry", name: "Cherry Pop", rarity: "common", pool: "core", collection: "classic", basic: true, weight: 2,
      desc: "Brighter, sweeter, and slightly too pleased with itself.",
      art: { base: "#ff2e4d", light: "#ffa5b3", cap: "#4a2f1e", capEdge: "#221409", fuse: "#ffe3a1" } },
    { id: "bs_tangerine", key: "tangerine", name: "Tangerine", rarity: "common", pool: "core", collection: "classic", basic: true, weight: 2,
      desc: "Citrus orange with a warm rind shadow.",
      art: { base: "#ff7a1a", light: "#ffc48a", cap: "#4a3018", capEdge: "#20140a", fuse: "#fff0b8" } },
    { id: "bs_amber", key: "amber", name: "Amber", rarity: "common", pool: "core", collection: "classic", basic: true, weight: 2,
      desc: "Fossilised sunlight, roughly spherical.",
      art: { base: "#f0a202", light: "#ffdc7a", cap: "#4b3410", capEdge: "#221606", fuse: "#fff3c4" } },
    { id: "bs_lemon", key: "lemon", name: "Lemon Drop", rarity: "common", pool: "core", collection: "classic", basic: true, weight: 2,
      desc: "So bright the fuse looks embarrassed.",
      art: { base: "#f7e02e", light: "#fff7a8", deep: "#8a7a05", edge: "#4a4103", cap: "#4a4212", capEdge: "#211d06", fuse: "#ffd08a" } },
    { id: "bs_lime", key: "lime", name: "Lime Fizz", rarity: "common", pool: "core", collection: "classic", basic: true, weight: 2,
      desc: "Sharp green with a fizzy white highlight.",
      art: { base: "#8fd400", light: "#dcff96", cap: "#39420e", capEdge: "#181d05", fuse: "#ffe9a8" } },
    { id: "bs_pine", key: "pine", name: "Deep Pine", rarity: "common", pool: "core", collection: "forest", basic: true, weight: 2,
      desc: "Forest green, matte, and quietly serious.",
      art: { base: "#1f6f43", light: "#77c894", cap: "#3a2a1a", capEdge: "#180f08", fuse: "#e9c98a" } },
    { id: "bs_mint", key: "mint", name: "Mint Condition", rarity: "common", pool: "core", collection: "arctic", basic: true, weight: 2,
      desc: "Cool, pale, and suspiciously calm about the fuse.",
      art: { base: "#7ee8c4", light: "#ddfff2", deep: "#186b56", edge: "#0c3a2e", cap: "#2f4a45", capEdge: "#12211f", fuse: "#ffe9c4" } },
    { id: "bs_cyan", key: "cyan", name: "Cyan Shell", rarity: "common", pool: "core", collection: "ocean", basic: true, weight: 2,
      desc: "Pool-water blue with a hard specular dot.",
      art: { base: "#22b8d6", light: "#a5eefb", cap: "#123c47", capEdge: "#08191e", fuse: "#ffe1a0" } },
    { id: "bs_sky", key: "sky", name: "Clear Sky", rarity: "common", pool: "core", collection: "classic", basic: true, weight: 2,
      desc: "The kind of blue nothing bad happens under. Usually.",
      art: { base: "#69b7ff", light: "#d3ecff", deep: "#1c5490", edge: "#0d2c4e", cap: "#2b3d52", capEdge: "#101823", fuse: "#ffe9b8" } },
    { id: "bs_cobalt", key: "cobalt", name: "Royal Cobalt", rarity: "common", pool: "core", collection: "royal", basic: true, weight: 2,
      desc: "Saturated royal blue with a gold-brass cap.",
      art: { base: "#2c5ce6", light: "#93b3ff", cap: "#6b5320", capEdge: "#2e2309", fuse: "#ffd97a" } },
    { id: "bs_navy", key: "navy", name: "Midnight Navy", rarity: "common", pool: "core", collection: "classic", basic: true, weight: 2,
      desc: "Nearly black until the highlight catches it.",
      art: { base: "#1b2a63", light: "#6d80c8", cap: "#2a2f45", capEdge: "#0d101b", fuse: "#ffd9a0" } },
    { id: "bs_violet", key: "violet", name: "Violet", rarity: "common", pool: "core", collection: "classic", basic: true, weight: 2,
      desc: "House purple. The one on the logo.",
      art: { base: "#7c5cff", light: "#c4b3ff", cap: "#3b2f5c", capEdge: "#181227", fuse: "#ffe0a8" } },
    { id: "bs_lavender", key: "lavender", name: "Lavender", rarity: "common", pool: "core", collection: "classic", basic: true, weight: 2,
      desc: "Soft, pastel, and completely unbothered.",
      art: { base: "#c3a6f5", light: "#f0e5ff", deep: "#503580", edge: "#2a1a45", cap: "#4b4060", capEdge: "#1d1828", fuse: "#ffe9c8" } },
    { id: "bs_hotpink", key: "hotpink", name: "Hot Pink", rarity: "common", pool: "core", collection: "candy", basic: true, weight: 2,
      desc: "Loud on purpose. Reads from across the arena.",
      art: { base: "#ff2d95", light: "#ffa3d3", cap: "#4a1f38", capEdge: "#200c17", fuse: "#fff0c4" } },
    { id: "bs_rose", key: "rose", name: "Dusty Rose", rarity: "common", pool: "core", collection: "candy", basic: true, weight: 2,
      desc: "Muted pink with a warm brass cap.",
      art: { base: "#e08a9c", light: "#ffd4dc", deep: "#7a3244", edge: "#3f1824", cap: "#6b5230", capEdge: "#2c2011", fuse: "#ffeccc" } },
    { id: "bs_chalk", key: "chalk", name: "Chalk White", rarity: "common", pool: "core", collection: "classroom", basic: true, weight: 2,
      desc: "Matte white. Every scuff shows, which is the charm.",
      art: { base: "#f2f0ea", light: "#ffffff", deep: "#8a877e", edge: "#4a4842", cap: "#3f3d38", capEdge: "#1b1a17", fuse: "#e0b46a" } },
    { id: "bs_charcoal", key: "charcoal", name: "Charcoal", rarity: "common", pool: "core", collection: "classic", basic: true, weight: 2,
      desc: "The default bomb, but sharper and better dressed.",
      art: { base: "#3a3a42", light: "#8d8d9c", cap: "#26262c", capEdge: "#0d0d10", fuse: "#ffcf6a" } },
    { id: "bs_silver", key: "silver", name: "Polished Silver", rarity: "common", pool: "core", collection: "classic", basic: true, weight: 2,
      desc: "A hard chrome highlight and a cold grey falloff.",
      art: { base: "#c3ccd8", light: "#ffffff", deep: "#4e5866", edge: "#272d36", cap: "#5a6472", capEdge: "#22272e", fuse: "#ffe1a0" } },
    { id: "bs_cocoa", key: "cocoa", name: "Cocoa", rarity: "common", pool: "core", collection: "workshop", basic: true, weight: 2,
      desc: "Warm brown leather with a stitched-looking cap.",
      art: { base: "#7b4b2a", light: "#c99168", cap: "#3d2a18", capEdge: "#1a1109", fuse: "#ffd9a0" } },
    { id: "bs_cream", key: "cream", name: "Cream Soda", rarity: "common", pool: "core", collection: "candy", basic: true, weight: 2,
      desc: "Off-white with a caramel shadow. Tastes like the 90s.",
      art: { base: "#f5e2bd", light: "#fffaf0", deep: "#8a6a3a", edge: "#4a381d", cap: "#6b4f2a", capEdge: "#2c2011", fuse: "#ffcf6a" } },
    { id: "bs_duo", key: "duo", name: "Split Decision", rarity: "common", pool: "core", collection: "classic", weight: 2,
      desc: "Two colours, one hard line straight down the middle.",
      art: { base: "#4cc9f0", light: "#b9edff", cap: "#2b3d52", capEdge: "#101823", fuse: "#ffe1a0",
        pattern: { type: "twotone", color: "#ff4d6d" } } },
    { id: "bs_racer", key: "racer", name: "Racing Stripe", rarity: "common", pool: "core", collection: "classic", weight: 2,
      desc: "One stripe. Instantly 12% faster. (It is not.)",
      art: { base: "#e63946", light: "#ff9aa0", cap: "#2b2b31", capEdge: "#0e0e11", fuse: "#ffe1a0",
        pattern: { type: "band", color: "#f8f4e6", size: "18%" } } },

    /* ================= UNCOMMON — patterns and materials =================
       Same silhouette, more personality. Every one of these is a pattern
       layer over the same lit sphere, so they stay readable at speed. */
    { id: "bs_stripe", key: "stripe", name: "Big Top", rarity: "uncommon", pool: "core", collection: "candy",
      desc: "Circus stripes wrapped around a very small circus.",
      art: { base: "#ff4d6d", light: "#ffb3c0", cap: "#4a2b1c", capEdge: "#201209", fuse: "#fff0c4",
        pattern: { type: "stripes", color: "rgba(255,255,255,.85)", size: "34%", angle: 125 } } },
    { id: "bs_polka", key: "polka", name: "Polka", rarity: "uncommon", pool: "core", collection: "candy",
      desc: "Spotted. Cheerful. Still explodes.",
      art: { base: "#ff8fab", light: "#ffd6e0", cap: "#4a2b33", capEdge: "#1f1216", fuse: "#fff0c4",
        pattern: { type: "dots", color: "rgba(255,255,255,.9)", size: "22%" } } },
    { id: "bs_checker", key: "checker", name: "Checkerboard", rarity: "uncommon", pool: "core", collection: "arcade",
      desc: "Finish-line checks. Fitting, given how turns end.",
      art: { base: "#20202a", light: "#7a7a92", cap: "#2b2b33", capEdge: "#0c0c10", fuse: "#ffcf6a",
        pattern: { type: "checker", color: "rgba(255,255,255,.92)", size: "18% 18%" } } },
    { id: "bs_candy", key: "candy", name: "Candy Wrap", rarity: "uncommon", pool: "core", collection: "candy",
      desc: "Peppermint spiral. Do not unwrap it.",
      art: { base: "#ff3b5c", light: "#ffb8c4", cap: "#4a3020", capEdge: "#20140b", fuse: "#fff6d8",
        pattern: { type: "swirl", color: "rgba(255,255,255,.95)" } } },
    { id: "bs_slime", key: "slime", name: "Slime", rarity: "uncommon", pool: "core", collection: "forest",
      desc: "Glossy, wet, and dripping somewhere just out of frame.",
      art: { base: "#5ce02a", light: "#c8ffa8", deep: "#164d0a", edge: "#0a2705", cap: "#2f4a1e", capEdge: "#12200a", fuse: "#e8ffb0",
        glow: "rgba(92,224,42,.45)", overlay: { type: "liquid", color: "rgba(180,255,140,.35)", dur: "6s" } } },
    { id: "bs_frost", key: "frost", name: "Frostbite", rarity: "uncommon", pool: "core", collection: "arctic",
      desc: "Rimed over. The fuse hisses instead of crackling.",
      art: { base: "#8fd8ff", light: "#ffffff", deep: "#1c5a86", edge: "#0d2f45", cap: "#3d5a6b", capEdge: "#16242c", fuse: "#d8f4ff",
        pattern: { type: "cracks", color: "rgba(255,255,255,.75)" }, glow: "rgba(143,216,255,.4)" } },
    { id: "bs_lavacrack", key: "lavacrack", name: "Cracked Earth", rarity: "uncommon", pool: "core", collection: "molten",
      desc: "Cooled crust with something orange still moving underneath.",
      art: { base: "#3a2a26", light: "#8a6a5c", cap: "#2a1e1a", capEdge: "#100b09", fuse: "#ff9a3c",
        pattern: { type: "cracks", color: "#ff6b1a" }, glow: "rgba(255,107,26,.4)" } },
    { id: "bs_wood", key: "wood", name: "Workshop Oak", rarity: "uncommon", pool: "core", collection: "workshop",
      desc: "Turned on a lathe by someone who should have known better.",
      art: { base: "#a9703f", light: "#e0ac74", cap: "#4a3a22", capEdge: "#1e170d", fuse: "#ffd9a0",
        pattern: { type: "grain", color: "rgba(70,40,15,.35)" } } },
    { id: "bs_stone", key: "stone", name: "Quarry Stone", rarity: "uncommon", pool: "core", collection: "workshop",
      desc: "Heavier than it needs to be. Somebody chiselled a fuse hole.",
      art: { base: "#8e8f96", light: "#d3d5db", deep: "#3c3d44", edge: "#1e1f24", cap: "#4a4b52", capEdge: "#1c1d21", fuse: "#e8c98a",
        pattern: { type: "grain", color: "rgba(20,20,26,.3)" } } },
    { id: "bs_denim", key: "denim", name: "Denim", rarity: "uncommon", pool: "core", collection: "classic",
      desc: "Stonewashed, double-stitched, weirdly comfortable.",
      art: { base: "#3f6ea5", light: "#93b8dd", cap: "#8a6a2a", capEdge: "#3a2c10", fuse: "#ffe1a0",
        pattern: { type: "grain", color: "rgba(255,255,255,.22)" } } },
    { id: "bs_sticker", key: "sticker", name: "Sticker Bomb", rarity: "uncommon", pool: "chest", collection: "arcade",
      desc: "Covered in decals from arcades that closed years ago.",
      art: { base: "#242433", light: "#7d7d9c", cap: "#2e2e3a", capEdge: "#101015", fuse: "#ffcf6a",
        pattern: { type: "panel", color: "#ff4d6d", color2: "#4cc9f0" } } },
    { id: "bs_toy", key: "toy", name: "Toy Chest", rarity: "uncommon", pool: "core", collection: "candy",
      desc: "Moulded plastic with a visible seam. Safe. Ish.",
      art: { base: "#ff9f1c", light: "#ffe0a3", cap: "#2f7dd1", capEdge: "#123454", fuse: "#fff3c4",
        pattern: { type: "wedge", color: "#2ec4b6", color2: "#ff3b5c" } } },
    { id: "bs_cloud", key: "cloud", name: "Cartoon Cloud", rarity: "uncommon", pool: "core", collection: "classic",
      desc: "Drawn by someone who thinks physics is optional.",
      art: { base: "#dbe7f5", light: "#ffffff", deep: "#6a7f99", edge: "#39465a", cap: "#4a5a6b", capEdge: "#1c242c", fuse: "#ffd9a0",
        pattern: { type: "dots", color: "rgba(255,255,255,.85)", size: "42%" } } },
    { id: "bs_soccer", key: "soccer", name: "Match Ball", rarity: "uncommon", pool: "core", collection: "arcade",
      desc: "Regulation panels, entirely unregulated contents.",
      art: { base: "#f5f5f0", light: "#ffffff", deep: "#8a8a84", edge: "#3f3f3a", cap: "#2e2e33", capEdge: "#111114", fuse: "#ffcf6a",
        pattern: { type: "panel", color: "#14141a", color2: "#14141a" } } },
    { id: "bs_caution", key: "caution", name: "Caution Tape", rarity: "uncommon", pool: "chest", collection: "workshop",
      desc: "Wrapped by someone who read the manual and gave up.",
      art: { base: "#ffc300", light: "#fff0a8", cap: "#2b2b31", capEdge: "#0e0e11", fuse: "#fff3c4",
        pattern: { type: "stripes", color: "rgba(20,18,10,.92)", size: "22% 22%", angle: 135 } } },
    { id: "bs_neonsign", key: "neonsign", name: "Open Late", rarity: "uncommon", pool: "core", collection: "arcade",
      desc: "Buzzing pink tube light. One letter is out.",
      art: { base: "#1a0f2e", light: "#5a3f8a", cap: "#2a1a3d", capEdge: "#100819", fuse: "#ff8fe0",
        glow: "rgba(255,77,180,.55)", pattern: { type: "rings", color: "rgba(255,90,190,.9)" },
        anim: { kind: "breathe", dur: "3.2s" } } },

    /* ================= RARE — materials with depth ================= */
    { id: "bs_marble", key: "marble", name: "Carrara", rarity: "rare", pool: "core", collection: "royal",
      desc: "Veined marble. Absurdly expensive way to hold a fuse.",
      art: { base: "#eceff4", light: "#ffffff", deep: "#7c8492", edge: "#3d434d", cap: "#6b5a3a", capEdge: "#2c2517", fuse: "#ffe1a0",
        pattern: { type: "cracks", color: "rgba(70,80,100,.55)" } } },
    { id: "bs_copper", key: "copper", name: "Verdigris", rarity: "rare", pool: "core", collection: "workshop",
      desc: "Hammered copper going green in all the right places.",
      art: { base: "#c87137", light: "#ffbc80", cap: "#2f5c4a", capEdge: "#12261e", fuse: "#ffe1a0",
        pattern: { type: "grain", color: "rgba(60,160,130,.4)" }, glow: "rgba(200,113,55,.3)" } },
    { id: "bs_camo", key: "camo", name: "Field Camo", rarity: "rare", pool: "chest", collection: "forest",
      desc: "Hidden from everything except the person holding it.",
      art: { base: "#4a5a34", light: "#93a86c", cap: "#2f3423", capEdge: "#13160d", fuse: "#e8d8a8",
        pattern: { type: "panel", color: "#2e3a20", color2: "#7a8a55" } } },
    { id: "bs_circuit", key: "circuit", name: "Motherboard", rarity: "rare", pool: "core", collection: "arcade",
      desc: "Etched traces that lead somewhere you shouldn't follow.",
      art: { base: "#0f4a3a", light: "#3fbf98", cap: "#c9a227", capEdge: "#584510", fuse: "#8fffd8",
        pattern: { type: "grid", color: "rgba(120,255,200,.55)" }, glow: "rgba(60,255,190,.35)",
        overlay: { type: "sweep", color: "rgba(140,255,215,.28)", dur: "4.5s" } } },
    { id: "bs_origami", key: "origami", name: "Paper Crane", rarity: "rare", pool: "core", collection: "classroom",
      desc: "Folded from one square of very optimistic paper.",
      art: { base: "#ff6b8a", light: "#ffd0da", cap: "#e8e2d2", capEdge: "#8a8474", fuse: "#ffe9c4",
        pattern: { type: "wedge", color: "rgba(255,255,255,.5)", color2: "rgba(0,0,0,.18)" } } },
    { id: "bs_prism", key: "prism", name: "Prismatic", rarity: "rare", pool: "core", collection: "cosmic",
      desc: "Splits the arena lights into every colour it owns.",
      art: { base: "#b8c6ff", light: "#ffffff", deep: "#3d3a7a", edge: "#1d1b3f", cap: "#4a4a6b", capEdge: "#1c1c2b", fuse: "#fff0c4",
        pattern: { type: "wedge", color: "rgba(255,120,190,.55)", color2: "rgba(90,220,255,.55)" },
        anim: { kind: "hue", dur: "9s" } } },
    { id: "bs_tide", key: "tide", name: "Tidepool", rarity: "rare", pool: "core", collection: "ocean",
      desc: "Layered blues with a slow swell moving through them.",
      art: { base: "#1b7fa8", light: "#8fdcf5", cap: "#2f4a52", capEdge: "#121e22", fuse: "#ffe9c4",
        overlay: { type: "liquid", color: "rgba(160,240,255,.35)", dur: "7s" } } },
    { id: "bs_ember", key: "ember", name: "Ember Coal", rarity: "rare", pool: "chest", collection: "molten",
      desc: "Black on the outside. Very much not on the inside.",
      art: { base: "#2a1a18", light: "#7a4a3c", cap: "#241a16", capEdge: "#0d0908", fuse: "#ff8a3c",
        glow: "rgba(255,90,20,.5)", pattern: { type: "cracks", color: "#ff4d0a" },
        anim: { kind: "flicker", dur: "2.6s" } } },
    { id: "bs_jade", key: "jade", name: "Imperial Jade", rarity: "rare", pool: "core", collection: "royal",
      desc: "Carved, polished, and worth more than the match.",
      art: { base: "#12946e", light: "#7fe6c2", cap: "#c9a227", capEdge: "#584510", fuse: "#fff0c4",
        pattern: { type: "swirl", color: "rgba(255,255,255,.35)" }, glow: "rgba(18,148,110,.35)" } },

    /* ================= EPIC — motion that respects the silhouette ======= */
    { id: "bs_crystal", key: "crystal", name: "Crystal Shell", rarity: "epic", pool: "core", collection: "arctic",
      desc: "Faceted glass with the fuse refracting right through it.",
      art: { base: "#a8d8ff", light: "#ffffff", deep: "#2a4a8a", edge: "#152546", cap: "#4a5f8a", capEdge: "#1b2436", fuse: "#e8f6ff",
        pattern: { type: "wedge", color: "rgba(255,255,255,.55)", color2: "rgba(120,180,255,.45)" },
        glow: "rgba(168,216,255,.6)", overlay: { type: "sparkle", color: "rgba(255,255,255,.9)", dur: "3.4s" } } },
    { id: "bs_storm", key: "storm", name: "Storm Cell", rarity: "epic", pool: "core", collection: "storm",
      desc: "A weather system small enough to hold and dumb enough to light.",
      art: { base: "#2c3550", light: "#7d8ec0", cap: "#3a4258", capEdge: "#151923", fuse: "#bfe6ff",
        glow: "rgba(120,190,255,.55)", pattern: { type: "cracks", color: "#9fd8ff" },
        anim: { kind: "flicker", dur: "3.1s" }, overlay: { type: "sweep", color: "rgba(180,225,255,.3)", dur: "5s" } } },
    { id: "bs_spirit", key: "spirit", name: "Haunted", rarity: "epic", pool: "chest", collection: "haunted",
      desc: "Something is in there and it is extremely bored.",
      art: { base: "#2b1f3f", light: "#7a63a8", cap: "#1f1830", capEdge: "#0b0814", fuse: "#a8ffd8",
        glow: "rgba(120,255,200,.45)", overlay: { type: "orbit", color: "rgba(150,255,210,.85)", dur: "6s" },
        anim: { kind: "breathe", dur: "4s" } } },
    { id: "bs_liquid", key: "liquid", name: "Liquid Core", rarity: "epic", pool: "core", collection: "ocean",
      desc: "A glass shell with something heavy sloshing inside it.",
      art: { base: "#12324a", light: "#5fb8d8", cap: "#3a4a55", capEdge: "#161d22", fuse: "#c4f0ff",
        glow: "rgba(80,200,255,.45)", overlay: { type: "liquid", color: "rgba(90,220,255,.6)", dur: "4.5s" } } },
    { id: "bs_constellation", key: "constellation", name: "Star Chart", rarity: "epic", pool: "core", collection: "cosmic",
      desc: "A whole sky, joined up with faint gold lines.",
      art: { base: "#141a3a", light: "#4a5a9c", cap: "#2a2f52", capEdge: "#0d1020", fuse: "#ffe9a8",
        glow: "rgba(120,140,255,.4)", pattern: { type: "dots", color: "rgba(255,245,200,.95)", size: "18%" },
        overlay: { type: "sparkle", color: "rgba(255,240,190,.9)", dur: "4.2s" } } },
    { id: "bs_clockwork", key: "clockwork", name: "Time Warp", rarity: "epic", pool: "chest", collection: "workshop",
      desc: "The fuse is a second hand. It is running backwards.",
      art: { base: "#8a6a2a", light: "#e0bd6a", cap: "#3f3320", capEdge: "#191309", fuse: "#fff0c4",
        pattern: { type: "rings", color: "rgba(255,230,160,.6)" }, glow: "rgba(255,200,90,.4)",
        overlay: { type: "orbit", color: "rgba(255,235,180,.9)", dur: "8s" } } },
    { id: "bs_magma", key: "magma", name: "Magma Chamber", rarity: "epic", pool: "core", collection: "molten",
      desc: "The crust is decorative. The inside is the actual bomb.",
      art: { base: "#5a1a0a", light: "#ff7a3c", cap: "#2a1710", capEdge: "#0f0806", fuse: "#ffb35c",
        glow: "rgba(255,90,20,.7)", pattern: { type: "cracks", color: "#ffb703" },
        anim: { kind: "breathe", dur: "2.4s" }, overlay: { type: "liquid", color: "rgba(255,140,40,.55)", dur: "5s" } } },

    /* ---- four more Epics, drawn with the Ultra vocabulary ----
       The effects invented for the Ultra shelf (facets, veins, curtains, a
       star scatter) are too good to use once, and the tier directly under
       Ultra is where they earn their keep: an Epic should look like it is
       reaching for the top of the game rather than like a louder Rare. The
       ARRHYTHMIC overlays stay Ultra-only — that is the line between the two
       tiers, and it is a line you can see rather than one you read. */
    { id: "bs_geode", key: "geode", name: "Geode", rarity: "epic", pool: "chest", collection: "workshop",
      desc: "Plain rock right up until somebody split it open.",
      art: { base: "#3b3050", light: "#b7a6e8", deep: "#141020", edge: "#08060e", cap: "#4a3d24", capEdge: "#1c1710", fuse: "#ffe6b0",
        glow: "rgba(160,120,255,.5)", pattern: { type: "facets", color: "rgba(200,170,255,.32)", color2: "rgba(255,220,255,.24)" },
        overlay: { type: "sparkle", color: "rgba(240,225,255,.9)", dur: "4.2s" } } },
    { id: "bs_tidepool", key: "tidepool", name: "Tide Pool", rarity: "epic", pool: "core", collection: "ocean",
      desc: "Shallow, warm, and full of things that glow when you are not looking.",
      art: { base: "#05323c", light: "#5fe6d8", deep: "#01141a", edge: "#000a0e", cap: "#0f3f42", capEdge: "#051a1c", fuse: "#b7fff2",
        glow: "rgba(60,220,200,.55)", pattern: { type: "curtain", color: "rgba(110,240,220,.26)", color2: "rgba(80,170,255,.24)" },
        anim: { kind: "breathe", dur: "3.8s" }, overlay: { type: "liquid", color: "rgba(120,255,235,.4)", dur: "6s" } } },
    { id: "bs_marbleveil", key: "marbleveil", name: "Marble Veil", rarity: "epic", pool: "core", collection: "royal",
      desc: "Quarried, polished, and veined with something that was not stone.",
      art: { base: "#e8e3d8", light: "#ffffff", deep: "#5d5646", edge: "#2e2a21", cap: "#5a4a2a", capEdge: "#241d10", fuse: "#ffe9b0",
        glow: "rgba(255,235,190,.4)", pattern: { type: "veins", color: "rgba(120,100,70,.42)", color2: "rgba(200,165,90,.5)" },
        overlay: { type: "sweep", color: "rgba(255,246,220,.4)", dur: "5.4s" } } },
    { id: "bs_meteorite", key: "meteorite", name: "Meteorite", rarity: "epic", pool: "chest", collection: "cosmic",
      desc: "It has been falling for a very long time and it is not finished.",
      art: { base: "#241d24", light: "#8f7f8f", deep: "#0a070a", edge: "#040204", cap: "#3a2a1c", capEdge: "#150f0a", fuse: "#ffc98a",
        glow: "rgba(255,150,70,.5)", pattern: { type: "starfield", color: "rgba(255,220,180,.8)", color2: "rgba(255,150,80,.75)" },
        anim: { kind: "flicker", dur: "3.4s" }, overlay: { type: "crackglow", color: "rgba(255,150,60,.75)", dur: "2.8s" } } },

    /* ================= LEGENDARY — the flexes ================= */
    { id: "bs_eclipse", key: "eclipse", name: "Total Eclipse", rarity: "legendary", pool: "core", collection: "cosmic",
      desc: "A black disc with a corona that will not sit still.",
      art: { base: "#0a0812", light: "#3a3450", deep: "#000000", edge: "#000000", cap: "#1a1626", capEdge: "#070510", fuse: "#ffd9a0",
        glow: "rgba(255,190,90,.85)", overlay: { type: "ring", color: "rgba(255,214,140,.95)", dur: "7s" },
        anim: { kind: "breathe", dur: "3.6s" } } },
    { id: "bs_phoenix", key: "phoenix", name: "Phoenix", rarity: "legendary", pool: "chest", collection: "molten",
      desc: "It has already gone off. Several times. It keeps coming back.",
      art: { base: "#ff5a1a", light: "#ffe08a", deep: "#6b0f00", edge: "#3a0800", cap: "#7a3a10", capEdge: "#2e1406", fuse: "#fff3c4",
        glow: "rgba(255,140,30,.85)", pattern: { type: "swirl", color: "rgba(255,220,120,.6)" },
        anim: { kind: "flicker", dur: "2.2s" }, overlay: { type: "sweep", color: "rgba(255,200,90,.45)", dur: "3.6s" } } },
    { id: "bs_regalia", key: "regalia", name: "Royal Regalia", rarity: "legendary", pool: "core", collection: "royal",
      desc: "Gold leaf, velvet inlay, and absolutely no restraint.",
      art: { base: "#e8b429", light: "#fff3b8", deep: "#6b4a05", edge: "#3a2703", cap: "#4a1f5c", capEdge: "#1e0c26", fuse: "#fff6d8",
        glow: "rgba(255,205,70,.75)", pattern: { type: "rings", color: "rgba(90,30,120,.55)" },
        overlay: { type: "sparkle", color: "rgba(255,245,200,.95)", dur: "3.8s" } } },
    { id: "bs_galaxy", key: "galaxy", name: "Galaxy Core", rarity: "legendary", pool: "chest", collection: "cosmic",
      desc: "A spiral arm, wound tight, with a very bright middle.",
      art: { base: "#1b1040", light: "#8f7bff", deep: "#05030f", edge: "#020108", cap: "#2a1f52", capEdge: "#0d0a1c", fuse: "#c4b3ff",
        glow: "rgba(140,110,255,.8)", pattern: { type: "swirl", color: "rgba(200,180,255,.7)" },
        anim: { kind: "hue", dur: "12s" }, overlay: { type: "orbit", color: "rgba(255,240,200,.95)", dur: "9s" } } },
    { id: "bs_mascot", key: "mascot", name: "Ultra SpellBomb", rarity: "legendary", pool: "ultra", collection: "ultra",
      desc: "The mascot itself, in bomb form. It knows how it looks.",
      art: { base: "#ff2d6b", light: "#ffe08a", deep: "#3a0018", edge: "#1c000c", cap: "#ffd253", capEdge: "#7a5a08", fuse: "#ffffff",
        glow: "rgba(255,60,110,.9)", pattern: { type: "wedge", color: "rgba(255,210,83,.8)", color2: "rgba(124,92,255,.7)" },
        anim: { kind: "breathe", dur: "1.9s" }, overlay: { type: "ring", color: "rgba(255,255,255,.9)", dur: "5s" } } },

    /* ================= ULTRA — the Chad Bot's own shelf =================
       Everything in this block is Ultra Chest exclusive and Legendary, and
       every one of them uses an effect NOTHING else in the game uses. That is
       the point of the tier: a Legendary out of a Golden Chest is a louder
       version of a thing you have seen, and an Ultra is a thing you have not.

       Read the `overlay` column down the block — vortex, prism, flare, comet,
       shatter, scan — no two share one, and none of them appears on any other
       row in this file. The `flare` skins in particular do not loop in any
       rhythm you can learn (see BOMB_OVERLAY.flare), and every skin here is
       phase-offset per card, so a shelf of them never ticks together. */
    { id: "bs_horizon", key: "horizon", name: "Event Horizon", rarity: "legendary", pool: "ultra", collection: "ultra",
      desc: "A hole where the bomb used to be, and a disc of everything it took with it.",
      art: { base: "#07040f", light: "#6d4bb8", deep: "#020106", edge: "#000000", cap: "#1b1030", capEdge: "#06030c", fuse: "#c9a6ff",
        glow: "rgba(150,90,255,.85)", pattern: { type: "rings", color: "rgba(190,140,255,.35)" },
        anim: { kind: "breathe", dur: "4.2s" }, overlay: { type: "vortex", color: "rgba(210,170,255,.85)", dur: "6.5s" } } },
    { id: "bs_prismcore", key: "prismcore", name: "Prism Core", rarity: "legendary", pool: "ultra", collection: "ultra",
      desc: "Cut from one crystal. Every face is a different argument about what colour it is.",
      art: { base: "#dfe9ff", light: "#ffffff", deep: "#4b5b8f", edge: "#232d4e", cap: "#5a6a9e", capEdge: "#1d2540", fuse: "#ffffff",
        glow: "rgba(180,215,255,.8)", pattern: { type: "facets", color: "rgba(255,255,255,.34)", color2: "rgba(160,200,255,.3)" },
        anim: { kind: "hue", dur: "14s" }, overlay: { type: "prism", dur: "4.6s" } } },
    { id: "bs_aurora", key: "aurorabomb", name: "Aurora Crown", rarity: "legendary", pool: "ultra", collection: "ultra",
      desc: "Weather from somewhere with a much better sky than here.",
      art: { base: "#06202a", light: "#5affd0", deep: "#020c12", edge: "#01070a", cap: "#123a45", capEdge: "#04161c", fuse: "#b6ffe9",
        glow: "rgba(60,255,200,.7)", pattern: { type: "curtain", color: "rgba(90,255,208,.32)", color2: "rgba(150,130,255,.3)" },
        overlay: { type: "flare", color: "rgba(190,255,235,.9)", dur: "8.4s" } } },
    { id: "bs_starforge", key: "starforge", name: "Starforge", rarity: "legendary", pool: "ultra", collection: "ultra",
      desc: "A pocket galaxy with something bright on a very long orbit.",
      art: { base: "#120a2e", light: "#7f6bff", deep: "#030110", edge: "#010007", cap: "#241a4c", capEdge: "#0a0718", fuse: "#d8ccff",
        glow: "rgba(120,90,255,.8)", pattern: { type: "starfield", color: "rgba(255,255,255,.9)", color2: "rgba(170,210,255,.85)" },
        overlay: { type: "comet", color: "rgba(255,246,214,.95)", dur: "5.4s" } } },
    { id: "bs_obsidian", key: "obsidian", name: "Obsidian Verdict", rarity: "legendary", pool: "ultra", collection: "ultra",
      desc: "Volcanic glass with gold in the fractures. Struck once, kept forever.",
      art: { base: "#14101c", light: "#5a5270", deep: "#040309", edge: "#000000", cap: "#3a2c10", capEdge: "#150f05", fuse: "#ffd98a",
        glow: "rgba(255,190,80,.55)", pattern: { type: "veins", color: "rgba(255,205,110,.6)", color2: "rgba(255,150,60,.5)" },
        overlay: { type: "shatter", color: "rgba(255,220,150,.32)", dur: "3.9s" } } },
    { id: "bs_containment", key: "containment", name: "Containment Breach", rarity: "legendary", pool: "ultra", collection: "ultra",
      desc: "The warning light is not decorative. It has been on for some time.",
      art: { base: "#1d0510", light: "#ff6b8a", deep: "#080108", edge: "#030004", cap: "#2c1020", capEdge: "#0d040a", fuse: "#ff9fb6",
        glow: "rgba(255,50,90,.85)", pattern: { type: "lattice", color: "rgba(255,110,150,.28)", size: "18%" },
        anim: { kind: "flicker", dur: "2.6s" }, overlay: { type: "scan", color: "rgba(255,120,160,.75)", dur: "2.9s" } } }
  ];

  if (typeof module === "object" && module.exports) module.exports = BOMBS;
  else { const d = /** @type {any} */ (root).SBCosmeticData = /** @type {any} */ (root).SBCosmeticData || {}; d.bombs = BOMBS; }

})(typeof globalThis !== "undefined" ? globalThis : this);
