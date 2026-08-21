"use strict";
/* =====================================================================
   SPELLBOMB — ARROW SKIN TABLE (data only)

   The arrow is the deepest line in this expansion because it is the
   cheapest cosmetic to draw well: one SVG path, three CSS rules, and no
   bitmap anywhere. 72 of them cost less to ship than one sprite sheet.

   COLUMNS — same economy columns as the bomb table, plus:
     art.geom    silhouette family, resolved by ARROW_GEOM in cosmetics.js
     art.fill    solid colour, or a gradient spec ({from,to}, +hard /
                 stripes / checker / rainbow for hard-stop patterns)
     art.stroke  {color,width,dash} outline
     art.glow    {color,r} outer bloom, rendered as a drop-shadow
     art.flow    colour of the dashed energy running up the shaft
     art.pulse   colour of the ping where the arrow lands
     art.anim    glow | throb | flicker | shimmer | dash

   WHAT AN ARROW GETS TO BE. The arena draws one <path>, one <line> and one
   <circle> per target (arrowSlot() in game.js), cloned across the
   Everyone-Spells fan. Everything here works inside exactly that: a skin
   is a SILHOUETTE plus a fill, a rim, a glow and at most one animation.
   Accents — wings, a crown, fins, a crossguard, horns, fletching — are
   folded into the body path rather than shipped as extra elements, which
   is why a few rows below still carry an `accent` colour that the renderer
   no longer uses on its own. Decorations that would have needed their own
   element (trails, motes, tip dots, portal rings) are expressed through
   the glow and the animation instead.

   Readability is the hard rule: every entry has to say "the bomb is going
   THAT way" in one glance, at 320px wide, on a busy background.
   ===================================================================== */
(function (root) {

  const ARROWS = [
    /* ================= COMMON — colour + silhouette =================
       Half of these are pure colour, half are pure shape. Both halves are
       collectible on their own, which is what makes a Bronze Chest common
       feel like a pick rather than a consolation. */
    { id: "ar_red", key: "red", name: "Signal Red", rarity: "common", pool: "core", collection: "classic", basic: true, weight: 2,
      desc: "The one every arrow is measured against.",
      art: { geom: "standard", fill: "#ff4d6d", glow: { color: "rgba(255,77,109,.85)", r: "12px" }, flow: "rgba(255,255,255,.9)", pulse: "#ffd166" } },
    { id: "ar_orange", key: "orange", name: "Ember Orange", rarity: "common", pool: "core", collection: "classic", basic: true, weight: 2,
      desc: "Warm, loud, impossible to lose against a dark arena.",
      art: { geom: "standard", fill: "#ff8a3c", glow: { color: "rgba(255,138,60,.85)", r: "12px" }, flow: "rgba(255,255,255,.9)", pulse: "#ffe0a3" } },
    { id: "ar_yellow", key: "yellow", name: "Beacon Yellow", rarity: "common", pool: "core", collection: "classic", basic: true, weight: 2,
      desc: "Maximum contrast, minimum subtlety.",
      art: { geom: "standard", fill: "#ffd166", glow: { color: "rgba(255,209,102,.9)", r: "12px" }, flow: "rgba(90,60,0,.55)", pulse: "#fff3c4" } },
    { id: "ar_limearrow", key: "limearrow", name: "Lime Pop", rarity: "common", pool: "core", collection: "classic", basic: true, weight: 2,
      desc: "Acid green with a bright white energy line.",
      art: { geom: "standard", fill: "#b7f24a", glow: { color: "rgba(183,242,74,.85)", r: "12px" }, flow: "rgba(40,70,0,.6)", pulse: "#e8ffb0" } },
    { id: "ar_green", key: "green", name: "Field Green", rarity: "common", pool: "core", collection: "forest", basic: true, weight: 2,
      desc: "Calm, legible, and easy on a long match.",
      art: { geom: "standard", fill: "#3ddc97", glow: { color: "rgba(61,220,151,.85)", r: "12px" }, flow: "rgba(255,255,255,.9)", pulse: "#c7ffdf" } },
    { id: "ar_mintarrow", key: "mintarrow", name: "Mint Chip", rarity: "common", pool: "core", collection: "arctic", basic: true, weight: 2,
      desc: "Pale green with a cold edge to it.",
      art: { geom: "rounded", fill: "#8ff0d0", glow: { color: "rgba(143,240,208,.8)", r: "12px" }, flow: "rgba(10,60,50,.5)", pulse: "#e8fff8" } },
    { id: "ar_cyanarrow", key: "cyanarrow", name: "Cyan Dart", rarity: "common", pool: "core", collection: "ocean", basic: true, weight: 2,
      desc: "Cold blue, sharp point, no ceremony.",
      art: { geom: "sharp", fill: "#4cc9f0", glow: { color: "rgba(76,201,240,.9)", r: "12px" }, flow: "rgba(255,255,255,.9)", pulse: "#b9edff" } },
    { id: "ar_blue", key: "blue", name: "True Blue", rarity: "common", pool: "core", collection: "classic", basic: true, weight: 2,
      desc: "Straight, honest, and slightly heroic.",
      art: { geom: "standard", fill: "#3b82f6", glow: { color: "rgba(59,130,246,.85)", r: "12px" }, flow: "rgba(255,255,255,.92)", pulse: "#bfdbfe" } },
    { id: "ar_navyarrow", key: "navyarrow", name: "Deep Navy", rarity: "common", pool: "core", collection: "classic", basic: true, weight: 2,
      desc: "Dark body, bright rim — reads on light and dark alike.",
      art: { geom: "standard", fill: "#1e3a8a", stroke: { color: "rgba(190,215,255,.95)", width: 2 }, glow: { color: "rgba(60,100,220,.7)", r: "10px" }, flow: "rgba(190,215,255,.9)", pulse: "#93c5fd" } },
    { id: "ar_purple", key: "purple", name: "Grape Point", rarity: "common", pool: "core", collection: "classic", basic: true, weight: 2,
      desc: "House purple, pointed at somebody.",
      art: { geom: "standard", fill: "#a855f7", glow: { color: "rgba(168,85,247,.9)", r: "12px" }, flow: "rgba(255,255,255,.9)", pulse: "#e9d5ff" } },
    { id: "ar_pink", key: "pink", name: "Bubblegum", rarity: "common", pool: "core", collection: "candy", basic: true, weight: 2,
      desc: "Soft pink that somehow still looks threatening.",
      art: { geom: "rounded", fill: "#ff8fab", glow: { color: "rgba(255,143,171,.9)", r: "12px" }, flow: "rgba(255,255,255,.92)", pulse: "#ffd6e0" } },
    { id: "ar_white", key: "white", name: "Chalk White", rarity: "common", pool: "core", collection: "classroom", basic: true, weight: 2,
      desc: "Pure white with a dark rim so it never disappears.",
      art: { geom: "standard", fill: "#ffffff", stroke: { color: "rgba(20,15,35,.8)", width: 1.8 }, glow: { color: "rgba(255,255,255,.75)", r: "10px" }, flow: "rgba(30,25,50,.6)", pulse: "#ffffff" } },
    { id: "ar_black", key: "black", name: "Ink Black", rarity: "common", pool: "core", collection: "classroom", basic: true, weight: 2,
      desc: "Matte black with a hard white outline. Very clean.",
      art: { geom: "sharp", fill: "#12101c", stroke: { color: "rgba(255,255,255,.95)", width: 2.2 }, glow: { color: "rgba(0,0,0,.7)", r: "8px" }, flow: "rgba(255,255,255,.85)", pulse: "#ffffff" } },
    { id: "ar_silverarrow", key: "silverarrow", name: "Silver Dart", rarity: "common", pool: "core", collection: "classic", basic: true, weight: 2,
      desc: "Brushed metal grey with a cool highlight.",
      art: { geom: "thin", fill: { from: "#8a93a3", to: "#eef3fa" }, glow: { color: "rgba(200,215,235,.7)", r: "10px" }, flow: "rgba(255,255,255,.9)", pulse: "#e2e8f0" } },
    { id: "ar_gilded", key: "gilded", name: "Gilded Point", rarity: "common", pool: "core", collection: "royal", basic: true, weight: 2,
      desc: "Gold-coloured, not actual gold. Nobody has to know.",
      art: { geom: "standard", fill: { from: "#a3760a", to: "#ffe9a3" }, glow: { color: "rgba(255,210,83,.85)", r: "12px" }, flow: "rgba(80,50,0,.55)", pulse: "#fff3c4" } },
    { id: "ar_rounded", key: "rounded", name: "Soft Point", rarity: "common", pool: "core", collection: "classic", weight: 2,
      desc: "Every corner rounded off. Friendly, still pointy.",
      art: { geom: "rounded", fill: "#7c5cff", glow: { color: "rgba(124,92,255,.85)", r: "12px" }, flow: "rgba(255,255,255,.9)", pulse: "#c4b3ff" } },
    { id: "ar_sharp", key: "sharp", name: "Razor", rarity: "common", pool: "core", collection: "classic", weight: 2,
      desc: "A long thin head that arrives before the rest of it.",
      art: { geom: "sharp", fill: "#ff2e4d", glow: { color: "rgba(255,46,77,.9)", r: "12px" }, flow: "rgba(255,255,255,.9)", pulse: "#ffa5b3" } },
    { id: "ar_thick", key: "thick", name: "Fat Marker", rarity: "common", pool: "core", collection: "classroom", weight: 2,
      desc: "Drawn with the biggest pen in the tray.",
      art: { geom: "thick", fill: "#ffb703", glow: { color: "rgba(255,183,3,.85)", r: "12px" }, flow: "rgba(70,45,0,.5)", pulse: "#fff3c4" } },
    { id: "ar_thin", key: "thin", name: "Hairline", rarity: "common", pool: "core", collection: "classic", weight: 2,
      desc: "Barely there, perfectly readable.",
      art: { geom: "thin", fill: "#e2e8f0", glow: { color: "rgba(226,232,240,.75)", r: "9px" }, flow: "rgba(255,255,255,.9)", pulse: "#ffffff" } },
    { id: "ar_compact", key: "compact", name: "Stubby", rarity: "common", pool: "core", collection: "classic", weight: 2,
      desc: "Short and blunt. Points hard, travels little.",
      art: { geom: "compact", fill: "#3ddc97", glow: { color: "rgba(61,220,151,.85)", r: "12px" }, flow: "rgba(255,255,255,.9)", pulse: "#c7ffdf" } },
    { id: "ar_longshot", key: "longshot", name: "Long Shot", rarity: "common", pool: "core", collection: "classic", weight: 2,
      desc: "Stretches the whole way across the arena.",
      art: { geom: "long", fill: "#4cc9f0", glow: { color: "rgba(76,201,240,.85)", r: "11px" }, flow: "rgba(255,255,255,.9)", pulse: "#b9edff" } },
    { id: "ar_chevron", key: "chevron", name: "Chevron", rarity: "common", pool: "core", collection: "classic", weight: 2,
      desc: "Just the head. Nothing else needed.",
      art: { geom: "chevron", fill: "#ffb703", glow: { color: "rgba(255,183,3,.9)", r: "12px" }, pulse: "#fff3c4" } },
    { id: "ar_dchevron", key: "dchevron", name: "Double Chevron", rarity: "common", pool: "core", collection: "classic", weight: 2,
      desc: "Two of them, chasing each other forward.",
      art: { geom: "dchevron", fill: "#ff8a3c", glow: { color: "rgba(255,138,60,.9)", r: "12px" }, pulse: "#ffe0a3" } },
    { id: "ar_curved", key: "curved", name: "Curveball", rarity: "common", pool: "core", collection: "classic", weight: 2,
      desc: "Bends on the way over. Still lands where it says.",
      art: { geom: "curved", fill: "#c084fc", glow: { color: "rgba(192,132,252,.85)", r: "12px" }, pulse: "#e9d5ff" } },
    { id: "ar_pixel", key: "pixel", name: "8-Bit", rarity: "common", pool: "core", collection: "arcade", weight: 2,
      desc: "Stair-stepped on purpose. No anti-aliasing was harmed.",
      art: { geom: "pixel", fill: "#3ddc97", stroke: { color: "rgba(6,40,26,.9)", width: 1.4 }, glow: { color: "rgba(61,220,151,.7)", r: "8px" }, pulse: "#c7ffdf" } },
    { id: "ar_sketch", key: "sketch", name: "Doodle", rarity: "common", pool: "core", collection: "classroom", weight: 2,
      desc: "Biro on the back of an exercise book.",
      art: { geom: "rounded", fill: "rgba(248,244,230,.16)", stroke: { color: "#f8f4e6", width: 2.6, dash: "7 4" }, glow: { color: "rgba(248,244,230,.5)", r: "7px" }, pulse: "#f8f4e6" } },
    { id: "ar_chalk", key: "chalk", name: "Chalk Line", rarity: "common", pool: "core", collection: "classroom", weight: 2,
      desc: "Dusty white, drawn fast, smudged at the tail.",
      art: { geom: "thick", fill: "rgba(238,244,255,.82)", stroke: { color: "rgba(255,255,255,.55)", width: 1.6 }, glow: { color: "rgba(220,235,255,.45)", r: "9px" }, pulse: "#eef4ff" } },
    { id: "ar_sticker", key: "sticker", name: "Sticker", rarity: "common", pool: "core", collection: "candy", weight: 2,
      desc: "Thick white die-cut border, like it was peeled on.",
      art: { geom: "rounded", fill: "#ff8fab", stroke: { color: "#ffffff", width: 4 }, glow: { color: "rgba(0,0,0,.45)", r: "6px" }, pulse: "#ffffff" } },

    /* ================= UNCOMMON — materials and props ================= */
    { id: "ar_neon", key: "neon", name: "Neon Outline", rarity: "uncommon", pool: "core", collection: "arcade",
      desc: "Hollow tube light. The glow does all the work.",
      art: { geom: "standard", fill: "rgba(255,60,180,.12)", stroke: { color: "#ff4db8", width: 3 }, glow: { color: "rgba(255,77,184,.95)", r: "16px" }, flow: "#ff9ad8", pulse: "#ffd6f0" } },
    { id: "ar_twotone", key: "twotone", name: "Two-Tone", rarity: "uncommon", pool: "core", collection: "classic",
      desc: "Cold tail, hot head, hard line between them.",
      art: { geom: "standard", fill: { from: "#4cc9f0", to: "#ff4d6d", hard: true }, glow: { color: "rgba(255,120,150,.8)", r: "12px" }, flow: "rgba(255,255,255,.9)", pulse: "#ffd166" } },
    { id: "ar_fade", key: "fade", name: "Fade", rarity: "uncommon", pool: "core", collection: "classic",
      desc: "Transparent at the tail, solid at the tip.",
      art: { geom: "long", fill: { from: "rgba(124,92,255,.05)", to: "#c4b3ff" }, glow: { color: "rgba(160,130,255,.8)", r: "13px" }, flow: "rgba(255,255,255,.85)", pulse: "#e9d5ff" } },
    { id: "ar_candystripe", key: "candystripe", name: "Candy Stripe", rarity: "uncommon", pool: "core", collection: "candy",
      desc: "Peppermint diagonals running up the shaft.",
      art: { geom: "thick", fill: { from: "#ff3b5c", to: "#ffffff", stripes: true }, glow: { color: "rgba(255,59,92,.8)", r: "12px" }, pulse: "#fff6d8" } },
    { id: "ar_checkerarrow", key: "checkerarrow", name: "Checkerboard", rarity: "uncommon", pool: "core", collection: "arcade",
      desc: "Finish-line checks, aimed at whoever's next.",
      art: { geom: "thick", fill: { from: "#14141a", to: "#f5f5f0", checker: true }, stroke: { color: "rgba(255,255,255,.7)", width: 1.4 }, glow: { color: "rgba(255,255,255,.5)", r: "9px" }, pulse: "#ffffff" } },
    { id: "ar_chrome", key: "chrome", name: "Chrome", rarity: "uncommon", pool: "core", collection: "workshop",
      desc: "Mirror-polished with a hard bright band across it.",
      art: { geom: "sharp", fill: { from: "#3f4757", to: "#ffffff" }, stroke: { color: "rgba(255,255,255,.6)", width: 1.2 }, glow: { color: "rgba(210,225,245,.8)", r: "12px" }, pulse: "#ffffff", anim: "shimmer" } },
    { id: "ar_wood", key: "wood", name: "Oak Shaft", rarity: "uncommon", pool: "core", collection: "workshop",
      desc: "Carved, sanded, and pointed the old way.",
      art: { geom: "feather", fill: { from: "#6b4423", to: "#c9884a" }, accent: "#e8dcc0", glow: { color: "rgba(160,110,60,.6)", r: "9px" }, pulse: "#e8dcc0" } },
    { id: "ar_stonearrow", key: "stonearrow", name: "Granite", rarity: "uncommon", pool: "core", collection: "workshop",
      desc: "Chipped from something much larger.",
      art: { geom: "crystal", fill: { from: "#4a4b52", to: "#b9bcc4" }, stroke: { color: "rgba(20,20,26,.6)", width: 1.6 }, glow: { color: "rgba(150,155,170,.5)", r: "8px" }, pulse: "#d3d5db" } },
    { id: "ar_ice", key: "ice", name: "Icicle", rarity: "uncommon", pool: "core", collection: "arctic",
      desc: "Translucent, sharp, and dripping at the tail.",
      art: { geom: "crystal", fill: { from: "rgba(143,216,255,.35)", to: "#e8f6ff" }, stroke: { color: "rgba(200,240,255,.9)", width: 1.6 }, glow: { color: "rgba(143,216,255,.9)", r: "14px" }, flow: "rgba(255,255,255,.9)", pulse: "#e8f6ff" } },
    { id: "ar_flame", key: "flame", name: "Flamepoint", rarity: "uncommon", pool: "core", collection: "molten",
      desc: "Hot core, cooler edges, licking forward.",
      art: { geom: "sharp", fill: { from: "#7a1a00", to: "#ffd166" }, glow: { color: "rgba(255,120,20,.9)", r: "15px" }, flow: "#ffe9a8", pulse: "#ffb703", anim: "flicker" } },
    { id: "ar_slime", key: "slime", name: "Slime", rarity: "uncommon", pool: "core", collection: "forest",
      desc: "Gloopy edges. Leaves a bit of itself behind.",
      art: { geom: "rounded", fill: { from: "#2f8a1a", to: "#a8ff6a" }, glow: { color: "rgba(120,255,80,.85)", r: "14px" }, trail: { color: "rgba(140,255,90,.55)", opacity: .5 }, pulse: "#e8ffb0" } },
    { id: "ar_spark", key: "spark", name: "Sparkwire", rarity: "uncommon", pool: "core", collection: "arcade",
      desc: "A live wire with the insulation long gone.",
      art: { geom: "bolt", fill: "#9ad8ff", stroke: { color: "#ffffff", width: 1.4 }, glow: { color: "rgba(120,200,255,.95)", r: "15px" }, flow: "#ffffff", pulse: "#ffffff", anim: "flicker" } },
    { id: "ar_rainbow", key: "rainbow", name: "Rainbow", rarity: "uncommon", pool: "core", collection: "candy",
      desc: "The whole spectrum, tail to tip, behind a white rim.",
      art: { geom: "standard", fill: { rainbow: true }, stroke: { color: "rgba(255,255,255,.85)", width: 2 }, glow: { color: "rgba(255,255,255,.7)", r: "12px" }, pulse: "#ffffff" } },
    { id: "ar_comic", key: "comic", name: "Comic Ink", rarity: "uncommon", pool: "core", collection: "arcade",
      desc: "Heavy black linework, flat fill, no gradients allowed.",
      art: { geom: "thick", fill: "#ffd166", stroke: { color: "#0b0812", width: 4 }, glow: { color: "rgba(0,0,0,.5)", r: "5px" }, pulse: "#ffffff" } },
    { id: "ar_arcade", key: "arcade", name: "Arcade Marquee", rarity: "uncommon", pool: "chest", collection: "arcade",
      desc: "Chase lights running around the outline.",
      art: { geom: "pixel", fill: "#1a1030", stroke: { color: "#ffd166", width: 2.4, dash: "6 4" }, glow: { color: "rgba(255,209,102,.9)", r: "13px" }, pulse: "#ffd166", anim: "dash" } },
    { id: "ar_wand", key: "wand", name: "Magic Wand", rarity: "uncommon", pool: "core", collection: "royal",
      desc: "A star on a stick. Points beautifully.",
      art: { geom: "wand", fill: "#ffe9a3", accent: "#ffd253", glow: { color: "rgba(255,210,83,.9)", r: "14px" }, tip: { color: "#fff6d8" }, pulse: "#fff3c4" } },
    { id: "ar_rocket", key: "rocket", name: "Rocket", rarity: "uncommon", pool: "core", collection: "cosmic",
      desc: "Nose cone, fins, and a very short flight plan.",
      art: { geom: "rocket", fill: { from: "#c8ccd8", to: "#ffffff" }, accent: "#ff4d6d", glow: { color: "rgba(255,140,80,.75)", r: "12px" }, trail: { color: "rgba(255,160,60,.5)", opacity: .55 }, pulse: "#ffd166" } },
    { id: "ar_sword", key: "sword", name: "Shortsword", rarity: "uncommon", pool: "core", collection: "royal",
      desc: "Crossguard, pommel, and a very direct message.",
      art: { geom: "sword", fill: { from: "#6b7488", to: "#f0f4fa" }, accent: "#c9a227", glow: { color: "rgba(220,230,245,.7)", r: "11px" }, pulse: "#ffe9a3" } },
    { id: "ar_bolt", key: "bolt", name: "Lightning Bolt", rarity: "uncommon", pool: "core", collection: "storm",
      desc: "Zigzags the whole way and still arrives first.",
      art: { geom: "bolt", fill: "#ffe066", stroke: { color: "rgba(255,255,255,.85)", width: 1.6 }, glow: { color: "rgba(255,224,102,.95)", r: "15px" }, pulse: "#fff3c4" } },
    { id: "ar_feather", key: "feather", name: "Fletched", rarity: "uncommon", pool: "core", collection: "forest",
      desc: "Proper fletching at the tail. Somebody knows archery.",
      art: { geom: "feather", fill: { from: "#2f6b4a", to: "#8fe0b4" }, accent: "#f0e8d0", glow: { color: "rgba(120,220,170,.7)", r: "11px" }, pulse: "#c7ffdf" } },

    /* ================= RARE — one layered effect each =================
       Each rare adds exactly ONE moving idea on top of a clean silhouette.
       That is the whole reason they still read at a glance. */
    { id: "ar_halo", key: "halo", name: "Halo", rarity: "rare", pool: "core", collection: "royal",
      desc: "A soft outer glow that breathes in and out.",
      art: { geom: "standard", fill: "#ffe9a3", glow: { color: "rgba(255,214,120,.95)", r: "20px" }, flow: "rgba(255,255,255,.9)", pulse: "#fff6d8", anim: "glow" } },
    { id: "ar_throb", key: "throb", name: "Throb", rarity: "rare", pool: "core", collection: "classic",
      desc: "Pulses very slightly bigger, then settles.",
      art: { geom: "thick", fill: "#ff4d6d", glow: { color: "rgba(255,77,109,.9)", r: "14px" }, flow: "rgba(255,255,255,.9)", pulse: "#ffd166", anim: "throb" } },
    { id: "ar_flux", key: "flux", name: "Flux", rarity: "rare", pool: "core", collection: "cosmic",
      desc: "The gradient itself slides tail to tip.",
      art: { geom: "long", fill: { from: "#3a1c71", to: "#4cc9f0", move: true }, glow: { color: "rgba(90,160,255,.85)", r: "15px" }, flow: "rgba(255,255,255,.9)", pulse: "#b9edff" } },
    { id: "ar_current", key: "current", name: "Current", rarity: "rare", pool: "core", collection: "storm",
      desc: "Energy visibly running from the tail to the point.",
      art: { geom: "standard", fill: { from: "#0d2b45", to: "#7dd8ff" }, glow: { color: "rgba(90,200,255,.9)", r: "15px" }, flow: "#ffffff", pulse: "#c4f0ff", tip: { color: "#ffffff" } } },
    { id: "ar_sparks", key: "sparks", name: "Sparks", rarity: "rare", pool: "core", collection: "molten",
      desc: "Small embers coming off the shaft as it moves.",
      art: { geom: "sharp", fill: { from: "#7a2a00", to: "#ffb703" }, glow: { color: "rgba(255,150,40,.9)", r: "14px" }, motes: { color: "#ffd166" }, pulse: "#ffe0a3" } },
    { id: "ar_streak", key: "streak", name: "Streak", rarity: "rare", pool: "core", collection: "classic",
      desc: "A short bright smear left behind the tail.",
      art: { geom: "sharp", fill: "#4cc9f0", glow: { color: "rgba(76,201,240,.9)", r: "14px" }, trail: { color: "rgba(76,201,240,.75)", opacity: .6 }, pulse: "#b9edff" } },
    { id: "ar_echo", key: "echo", name: "Echo", rarity: "rare", pool: "chest", collection: "haunted",
      desc: "A faint second copy, always half a beat behind.",
      art: { geom: "standard", fill: "rgba(200,180,255,.85)", glow: { color: "rgba(160,130,255,.8)", r: "13px" }, trail: { color: "rgba(200,180,255,.4)", opacity: .38 }, pulse: "#e9d5ff", anim: "glow" } },
    { id: "ar_motes", key: "motes", name: "Motes", rarity: "rare", pool: "core", collection: "forest",
      desc: "Three little lights, orbiting the shaft.",
      art: { geom: "thin", fill: "#8fe0b4", glow: { color: "rgba(143,224,180,.85)", r: "13px" }, motes: { color: "#e8ffb0" }, pulse: "#c7ffdf" } },
    { id: "ar_tipglow", key: "tipglow", name: "Hot Tip", rarity: "rare", pool: "core", collection: "molten",
      desc: "The point itself is white-hot.",
      art: { geom: "sharp", fill: { from: "#3a1005", to: "#ff6b1a" }, glow: { color: "rgba(255,107,26,.9)", r: "15px" }, tip: { color: "#fff6d8" }, pulse: "#ffb703" } },
    { id: "ar_pulseline", key: "pulseline", name: "Live Wire", rarity: "rare", pool: "core", collection: "arcade",
      desc: "The outline marches around the silhouette.",
      art: { geom: "standard", fill: "rgba(20,16,40,.55)", stroke: { color: "#7dffd8", width: 2.6, dash: "9 6" }, glow: { color: "rgba(125,255,216,.9)", r: "14px" }, pulse: "#7dffd8", anim: "dash" } },
    { id: "ar_shimmer", key: "shimmer", name: "Shimmer", rarity: "rare", pool: "chest", collection: "royal",
      desc: "A bright band sweeps across it, then again.",
      art: { geom: "thick", fill: { from: "#8a6a2a", to: "#ffe9a3" }, glow: { color: "rgba(255,210,110,.85)", r: "14px" }, pulse: "#fff6d8", anim: "shimmer" } },
    { id: "ar_stardust", key: "stardust", name: "Stardust", rarity: "rare", pool: "core", collection: "cosmic",
      desc: "Leaves a short trail of small bright stars.",
      art: { geom: "thin", fill: "#e8e2ff", glow: { color: "rgba(200,180,255,.9)", r: "15px" }, motes: { color: "#ffffff" }, trail: { color: "rgba(180,160,255,.5)", opacity: .5 }, pulse: "#ffffff" } },

    /* ================= EPIC — trails and accents ================= */
    { id: "ar_inferno", key: "inferno", name: "Inferno Trail", rarity: "epic", pool: "core", collection: "molten",
      desc: "Drags a lick of fire the whole way across.",
      art: { geom: "sharp", fill: { from: "#5a1000", to: "#ffd166" }, glow: { color: "rgba(255,110,20,.95)", r: "18px" }, trail: { color: "rgba(255,120,20,.75)", opacity: .7 }, motes: { color: "#ffb703" }, tip: { color: "#fff6d8" }, pulse: "#ffb703", anim: "flicker" } },
    { id: "ar_blizzard", key: "blizzard", name: "Blizzard Trail", rarity: "epic", pool: "core", collection: "arctic",
      desc: "A cold wake of frost that fades a beat later.",
      art: { geom: "crystal", fill: { from: "rgba(120,190,240,.4)", to: "#ffffff" }, stroke: { color: "rgba(200,240,255,.9)", width: 1.6 }, glow: { color: "rgba(160,225,255,.95)", r: "18px" }, trail: { color: "rgba(190,235,255,.7)", opacity: .65 }, motes: { color: "#ffffff" }, pulse: "#e8f6ff" } },
    { id: "ar_tempest", key: "tempest", name: "Tempest Trail", rarity: "epic", pool: "chest", collection: "storm",
      desc: "Forked lightning strung out behind the point.",
      art: { geom: "bolt", fill: "#ffe066", stroke: { color: "#ffffff", width: 1.8 }, glow: { color: "rgba(255,240,150,.95)", r: "19px" }, trail: { color: "rgba(180,220,255,.7)", opacity: .6 }, tip: { color: "#ffffff" }, pulse: "#ffffff", anim: "flicker" } },
    { id: "ar_nebula", key: "nebula", name: "Nebula Trail", rarity: "epic", pool: "core", collection: "cosmic",
      desc: "A smear of galaxy hanging in the air behind it.",
      art: { geom: "long", fill: { from: "#2b1060", to: "#c4b3ff", move: true }, glow: { color: "rgba(150,110,255,.9)", r: "18px" }, trail: { color: "rgba(160,120,255,.65)", opacity: .6 }, motes: { color: "#ffe9a8" }, pulse: "#e9d5ff" } },
    { id: "ar_encore", key: "encore", name: "Encore", rarity: "epic", pool: "chest", collection: "arcade",
      desc: "Little notes come off it. They are in key.",
      art: { geom: "curved", fill: { from: "#3a1c71", to: "#ff8fe0" }, glow: { color: "rgba(255,140,225,.9)", r: "16px" }, motes: { color: "#ffd6f0", note: true }, pulse: "#ffd6f0" } },
    { id: "ar_coronet", key: "coronet", name: "Coronet", rarity: "epic", pool: "core", collection: "royal",
      desc: "A small crown riding on the shoulder of the head.",
      art: { geom: "crown", fill: { from: "#8a6a2a", to: "#ffe9a3" }, accent: "#fff8e0", glow: { color: "rgba(255,215,110,.9)", r: "17px" }, tip: { color: "#fff6d8" }, pulse: "#fff3c4", anim: "glow" } },
    { id: "ar_seraph", key: "seraph", name: "Seraph", rarity: "epic", pool: "core", collection: "royal",
      desc: "Wings on both sides. Slightly too pleased about it.",
      art: { geom: "wing", fill: { from: "#c8ccd8", to: "#ffffff" }, accent: "#ffcf5c", glow: { color: "rgba(255,250,220,.95)", r: "18px" }, pulse: "#ffffff", anim: "glow" } },

    /* ================= LEGENDARY — silhouette + material + motion ======= */
    { id: "ar_dragon", key: "dragon", name: "Dragonfang", rarity: "legendary", pool: "core", collection: "molten",
      desc: "A jawed head with horns. It arrives with intent.",
      art: { geom: "dragon", fill: { from: "#3a0a05", to: "#ff6b1a" }, accent: "#ffd166", stroke: { color: "rgba(255,190,90,.75)", width: 1.6 }, glow: { color: "rgba(255,120,30,.95)", r: "20px" }, trail: { color: "rgba(255,110,20,.7)", opacity: .6 }, motes: { color: "#ffb703" }, tip: { color: "#fff3c4" }, pulse: "#ffb703", entrance: true } },
    { id: "ar_prismlance", key: "prismlance", name: "Prism Lance", rarity: "legendary", pool: "chest", collection: "arctic",
      desc: "Grown, not forged. Every facet catches the arena light.",
      art: { geom: "crystal", fill: { from: "rgba(140,190,255,.5)", to: "#ffffff", move: true }, stroke: { color: "rgba(220,245,255,.95)", width: 1.8 }, glow: { color: "rgba(170,220,255,.95)", r: "20px" }, motes: { color: "#ffffff" }, tip: { color: "#ffffff" }, pulse: "#e8f6ff", entrance: true } },
    { id: "ar_holo", key: "holo", name: "Hologram", rarity: "legendary", pool: "core", collection: "cosmic",
      desc: "Scanlines, chromatic split, and a faint refresh flicker.",
      art: { geom: "sharp", fill: { from: "rgba(80,255,220,.25)", to: "rgba(255,90,200,.9)", move: true }, stroke: { color: "rgba(140,255,240,.9)", width: 1.6, dash: "3 3" }, glow: { color: "rgba(120,255,235,.9)", r: "20px" }, trail: { color: "rgba(255,90,200,.45)", opacity: .45 }, pulse: "#7dffd8", anim: "dash", entrance: true } },
    { id: "ar_portal", key: "portal", name: "Riftpoint", rarity: "legendary", pool: "chest", collection: "haunted",
      desc: "A ring of torn space sits around it the whole flight.",
      art: { geom: "standard", fill: { from: "#12002b", to: "#c084fc" }, accent: "rgba(200,150,255,.9)", glow: { color: "rgba(170,100,255,.95)", r: "22px" }, ring: true, motes: { color: "#e9d5ff" }, trail: { color: "rgba(150,90,255,.55)", opacity: .5 }, pulse: "#e9d5ff", entrance: true } },
    { id: "ar_ultra", key: "ultra", name: "Ultra Bolt", rarity: "legendary", pool: "ultra", collection: "ultra",
      desc: "The Chad Bot's own pointer. Taken as a trophy.",
      art: { geom: "wing", fill: { from: "#ff2d6b", to: "#ffd253", move: true }, accent: "#ffffff", stroke: { color: "rgba(255,255,255,.8)", width: 1.8 }, glow: { color: "rgba(255,80,130,.95)", r: "22px" }, trail: { color: "rgba(255,120,160,.7)", opacity: .65 }, motes: { color: "#ffe9a8" }, tip: { color: "#ffffff" }, ring: true, pulse: "#ffd253", entrance: true } },

    /* ---- two more Epics ---- */
    { id: "ar_meteor", key: "meteor", name: "Meteor Fall", rarity: "epic", pool: "chest", collection: "cosmic",
      desc: "Arrives already burning. The arena is the ground.",
      art: { geom: "rocket", fill: { from: "#2a1208", to: "#ff9b3c", move: true }, stroke: { color: "rgba(255,210,150,.9)", width: 1.5 }, glow: { color: "rgba(255,130,40,.95)", r: "20px" }, trail: { color: "rgba(255,120,40,.6)", opacity: .6 }, motes: { color: "#ffd9a0" }, flow: "rgba(255,240,200,.9)", pulse: "#ffb703", anim: "flicker" } },
    { id: "ar_glacier", key: "glacier", name: "Glacier Point", rarity: "epic", pool: "core", collection: "arctic",
      desc: "Slow, enormous, and completely certain of where it is going.",
      art: { geom: "crystal", fill: { from: "rgba(120,200,255,.35)", to: "#eaf8ff", move: true }, stroke: { color: "rgba(200,240,255,.95)", width: 1.7 }, glow: { color: "rgba(140,215,255,.9)", r: "18px" }, motes: { color: "#dff3ff" }, flow: "rgba(20,60,90,.55)", pulse: "#cdefff", anim: "shimmer" } },

    /* ---- ULTRA — the Chad Bot's own pointers ----
       Three more, and every one of them is a silhouette no other arrow in the
       line uses at Legendary: a dragon head, a crown and a crystal. At 320px
       across a busy arena the SHAPE is what you actually read, so that is
       where the top tier spends. */
    { id: "ar_horizon", key: "horizon", name: "Singularity Lance", rarity: "legendary", pool: "ultra", collection: "ultra",
      desc: "Points at you. Space in front of it does not entirely agree.",
      art: { geom: "dragon", fill: { from: "#06030f", to: "#c9a6ff", move: true }, accent: "#e9d5ff", stroke: { color: "rgba(220,190,255,.95)", width: 1.8 }, glow: { color: "rgba(150,90,255,.95)", r: "24px" }, ring: true, trail: { color: "rgba(140,80,255,.6)", opacity: .6 }, motes: { color: "#e9d5ff" }, tip: { color: "#ffffff" }, pulse: "#c9a6ff", entrance: true } },
    { id: "ar_crownultra", key: "crownultra", name: "Champion's Mark", rarity: "legendary", pool: "ultra", collection: "ultra",
      desc: "You do not get given this one. You take it off somebody.",
      art: { geom: "crown", fill: { from: "#ffd253", to: "#fff6d8", move: true }, accent: "#ff2d6b", stroke: { color: "rgba(255,90,130,.9)", width: 1.8 }, glow: { color: "rgba(255,205,80,.95)", r: "24px" }, trail: { color: "rgba(255,180,60,.6)", opacity: .6 }, motes: { color: "#fff3c4" }, tip: { color: "#ffffff" }, pulse: "#ffd253", anim: "glow", entrance: true } },
    { id: "ar_spectrum", key: "spectrum", name: "Spectrum Lance", rarity: "legendary", pool: "ultra", collection: "ultra",
      desc: "One arrow, split into every colour it could have been.",
      art: { geom: "crystal", fill: { rainbow: true, move: true }, stroke: { color: "rgba(255,255,255,.9)", width: 1.7 }, glow: { color: "rgba(190,220,255,.95)", r: "24px" }, motes: { color: "#ffffff" }, tip: { color: "#ffffff" }, pulse: "#ffffff", anim: "shimmer", entrance: true } }
  ];

  if (typeof module === "object" && module.exports) module.exports = ARROWS;
  else { const d = /** @type {any} */ (root).SBCosmeticData = /** @type {any} */ (root).SBCosmeticData || {}; d.arrows = ARROWS; }

})(typeof globalThis !== "undefined" ? globalThis : this);
