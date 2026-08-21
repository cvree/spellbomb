"use strict";
/* =====================================================================
   SPELLBOMB — BACKGROUND TABLE (data only)

   Backgrounds paint the profile hero, the equip swatch and the card art
   behind every player's avatar in the arena. They are pure CSS paintings:
   no image files, no <canvas>, nothing to download, and they scale from a
   52px swatch to a full-width banner without a single stretched pixel.

   TEXT READABILITY IS NON-NEGOTIABLE. Every surface that shows a
   background also lays a scrim over it (.pc-bg.has-bg::after,
   .profile-hero.has-bg::after) and the names/hearts on top carry their own
   text-shadow. Art here must stay UNDER that scrim: no full-bleed white,
   no high-frequency contrast in the middle third.

   COLUMNS — the economy columns match the bomb/arrow tables. `art` is:
     color      background-color
     layers     background-image list (topmost first); helpers below build
                the usual shapes, `raw()` takes a gradient verbatim
     anim       "name dur timing count" applied to the element itself
     after      { decl, anim } — raw ::after declarations (the overlay layer)
     extra      extra declarations on the element (position/overflow/…)
     keyframes  { name: "…" } any @keyframes this painting needs

   The paintings that shipped before this table are NOT here. They keep
   their hand-written rules in style.css and their hand-written catalog rows
   in lib/economy.js, untouched. This table is purely the expansion.

   A pale painting does not have to remember to protect the white name on
   top of it: the generator measures each row's own base luminance and lays
   a readability scrim over anything bright enough to be a problem.
   ===================================================================== */
(function (root) {

  /* --- layer helpers: each returns a plain {image,size,pos,repeat} --- */
  const lin = (a, ...s) => ({ image: `linear-gradient(${a}deg,${s.join(",")})` });
  const rad = (at, ...s) => ({ image: `radial-gradient(${at},${s.join(",")})` });
  const raw = (image, size, pos, repeat) => ({ image, size, pos, repeat });
  const dots = (c, size = "18px 18px") => ({ image: `radial-gradient(circle,${c} 26%,transparent 27%)`, size, repeat: "repeat" });
  const grid = (c, size = "22px 22px", w = "1px") => ([
    { image: `linear-gradient(${c} ${w},transparent ${w})`, size, repeat: "repeat" },
    { image: `linear-gradient(90deg,${c} ${w},transparent ${w})`, size, repeat: "repeat" }
  ]);
  const stars = (...pts) => pts.map(p => ({ image: `radial-gradient(${p[2] || "1.3px"} ${p[2] || "1.3px"} at ${p[0]} ${p[1]},${p[3] || "#fff"},transparent)` }));
  /* A soft top-light every flat colour gets, so even a "solid" background
     has a light source and never reads as a dead rectangle. */
  const sheen = (a = ".14") => rad(`120% 90% at 22% -10%`, `rgba(255,255,255,${a})`, "transparent 62%");
  const floorGlow = (c) => rad("120% 80% at 50% 118%", c, "transparent 64%");

  const BACKGROUNDS = [
    /* ================= COMMON — clean, tasteful, cheap =================
       Twenty backgrounds a brand-new account can realistically own inside
       a week. Every one is a real design decision (light source, floor
       glow, a considered hue) rather than a flat fill. */
    { id: "bg_plum", key: "plum", name: "Deep Plum", rarity: "common", pool: "core", collection: "classic", basic: true, weight: 2,
      desc: "Solid dark purple with a soft top light.",
      art: { color: "#2a1147", layers: [sheen(), floorGlow("rgba(160,90,255,.22)")] } },
    { id: "bg_lilac", key: "lilac", name: "Soft Violet", rarity: "common", pool: "core", collection: "classic", basic: true, weight: 2,
      desc: "Muted lilac. Quiet enough to wear every day.",
      art: { color: "#4a3a6b", layers: [sheen(".18"), floorGlow("rgba(200,170,255,.2)")] } },
    { id: "bg_midnight", key: "midnight", name: "Midnight Blue", rarity: "common", pool: "core", collection: "classic", basic: true, weight: 2,
      desc: "The blue just after the last light goes.",
      art: { color: "#131c3a", layers: [sheen(".12"), floorGlow("rgba(90,140,255,.22)")] } },
    { id: "bg_abyss", key: "abyss", name: "Deep Navy", rarity: "common", pool: "core", collection: "ocean", basic: true, weight: 2,
      desc: "Very dark, very calm, very readable.",
      art: { color: "#0b1430", layers: [sheen(".1"), floorGlow("rgba(60,110,220,.24)")] } },
    { id: "bg_burgundy", key: "burgundy", name: "Burgundy", rarity: "common", pool: "core", collection: "royal", basic: true, weight: 2,
      desc: "Deep wine red with a warm floor.",
      art: { color: "#3a0f1c", layers: [sheen(".14"), floorGlow("rgba(255,90,110,.22)")] } },
    { id: "bg_moss", key: "moss", name: "Forest Green", rarity: "common", pool: "core", collection: "forest", basic: true, weight: 2,
      desc: "Under the canopy, not out in the field.",
      art: { color: "#12331f", layers: [sheen(".12"), floorGlow("rgba(90,220,150,.2)")] } },
    { id: "bg_slate", key: "slate", name: "Charcoal", rarity: "common", pool: "core", collection: "classic", basic: true, weight: 2,
      desc: "Neutral grey. Makes every avatar pop.",
      art: { color: "#22242c", layers: [sheen(".14"), floorGlow("rgba(180,190,210,.14)")] } },
    { id: "bg_cream", key: "cream", name: "Warm Cream", rarity: "common", pool: "core", collection: "classroom", basic: true, weight: 2,
      desc: "Paper warm. Dark enough at the edges to keep names legible.",
      art: { color: "#c9b894", layers: [rad("120% 90% at 30% 0%", "rgba(255,250,235,.75)", "transparent 60%"), lin(165, "rgba(60,40,15,0)", "rgba(60,40,15,.45)")] } },
    { id: "bg_fog", key: "fog", name: "Soft Gray", rarity: "common", pool: "core", collection: "arctic", basic: true, weight: 2,
      desc: "A pale wash with the light coming from above left.",
      art: { color: "#7d8694", layers: [rad("120% 90% at 26% -6%", "rgba(255,255,255,.5)", "transparent 62%"), lin(170, "rgba(20,24,34,0)", "rgba(20,24,34,.5)")] } },
    { id: "bg_twilight", key: "twilight", name: "Twilight Fade", rarity: "common", pool: "core", collection: "cosmic", basic: true, weight: 2,
      desc: "Blue into purple, top to bottom.",
      art: { color: "#1a1145", layers: [lin(165, "#2b6bd6", "#4a2a8a 55%", "#160c33")] } },
    { id: "bg_peach", key: "peach", name: "Sunset Wash", rarity: "common", pool: "core", collection: "molten", basic: true, weight: 2,
      desc: "Orange into deep rose. Golden hour, flattened.",
      art: { color: "#4a1030", layers: [lin(170, "#ff9f4a", "#e2564f 45%", "#3a0e2c")] } },
    { id: "bg_seafoam", key: "seafoam", name: "Mint Fade", rarity: "common", pool: "core", collection: "arctic", basic: true, weight: 2,
      desc: "Pale mint dropping into deep teal.",
      art: { color: "#0d3a35", layers: [lin(168, "#8ff0d0", "#2f9e86 48%", "#0b2e2a")] } },
    { id: "bg_blush", key: "blush", name: "Rose Fade", rarity: "common", pool: "core", collection: "candy", basic: true, weight: 2,
      desc: "Soft pink easing into plum.",
      art: { color: "#3a1030", layers: [lin(170, "#ffb3c8", "#c4568a 46%", "#33102c")] } },
    { id: "bg_halo", key: "halo", name: "Radial Glow", rarity: "common", pool: "core", collection: "classic", basic: true, weight: 2,
      desc: "One soft light source, dead centre, nothing else.",
      art: { color: "#0e0a1c", layers: [rad("70% 70% at 50% 42%", "rgba(255,183,3,.35)", "rgba(124,92,255,.16) 45%", "transparent 72%")] } },
    { id: "bg_diagonal", key: "diagonal", name: "Soft Diagonal", rarity: "common", pool: "core", collection: "classic", basic: true, weight: 2,
      desc: "A gentle diagonal sweep across two purples.",
      art: { color: "#1d1236", layers: [lin(125, "rgba(255,255,255,.12)", "rgba(255,255,255,0) 55%"), lin(125, "#3a2170", "#160d2c")] } },
    { id: "bg_dotgrid", key: "dotgrid", name: "Dotted", rarity: "common", pool: "core", collection: "classroom", basic: true, weight: 2,
      desc: "Evenly spaced dots on a dark field. Very tidy.",
      art: { color: "#171430", layers: [dots("rgba(180,160,255,.3)", "16px 16px"), floorGlow("rgba(124,92,255,.2)")] } },
    { id: "bg_faintgrid", key: "faintgrid", name: "Faint Grid", rarity: "common", pool: "core", collection: "classroom", basic: true, weight: 2,
      desc: "Graph paper, dimmed almost to nothing.",
      art: { color: "#101426", layers: [grid("rgba(140,180,255,.16)", "20px 20px"), floorGlow("rgba(80,140,255,.18)")] } },
    { id: "bg_starfield", key: "starfield", name: "Gentle Stars", rarity: "common", pool: "core", collection: "cosmic", basic: true, weight: 2,
      desc: "A handful of stars. No nebula, no drama.",
      art: { color: "#0a0820", layers: [stars(["18%", "26%"], ["68%", "58%"], ["42%", "78%", "1px"], ["82%", "20%"], ["30%", "48%", "1px"]), rad("130% 110% at 14% 6%", "#241a52", "#0a0820 60%")] } },
    { id: "bg_clouds", key: "clouds", name: "Minimal Clouds", rarity: "common", pool: "core", collection: "classic", basic: true, weight: 2,
      desc: "Two soft banks, low in the frame.",
      art: { color: "#1b2a52", layers: [rad("50% 26% at 26% 74%", "rgba(255,255,255,.22)", "transparent 62%"), rad("42% 22% at 72% 84%", "rgba(255,255,255,.16)", "transparent 62%"), lin(180, "#2f4a86", "#141d3d")] } },
    { id: "bg_chalkboard", key: "chalkboard", name: "Chalkboard", rarity: "common", pool: "core", collection: "classroom", basic: true, weight: 2,
      desc: "Green slate, wiped in wide arcs, never quite clean.",
      art: { color: "#1f3a30", layers: [rad("80% 60% at 30% 40%", "rgba(255,255,255,.09)", "transparent 60%"), rad("70% 50% at 74% 66%", "rgba(255,255,255,.07)", "transparent 60%"), lin(160, "#28483b", "#152722")] } },

    /* ================= UNCOMMON — small scenes ================= */
    { id: "bg_arcadefloor", key: "arcadefloor", name: "Arcade Room", rarity: "uncommon", pool: "core", collection: "arcade",
      desc: "Cabinet glow on a carpet nobody has ever cleaned.",
      art: { color: "#160a2e", layers: [rad("36% 40% at 18% 40%", "rgba(255,60,140,.4)", "transparent 62%"), rad("34% 38% at 78% 34%", "rgba(60,200,255,.36)", "transparent 62%"), grid("rgba(255,120,220,.14)", "26px 26px"), lin(180, "#20103f", "#0b0518")] } },
    { id: "bg_study", key: "study", name: "Cozy Study", rarity: "uncommon", pool: "core", collection: "classroom",
      desc: "One lamp, one desk, and a very long night.",
      art: { color: "#1e1408", layers: [rad("40% 46% at 74% 24%", "rgba(255,196,90,.5)", "transparent 66%"), raw("repeating-linear-gradient(90deg,rgba(120,80,40,.22) 0 6px,transparent 6px 24px)", "auto", "0 0", "repeat"), lin(165, "#3a2712", "#150d05")] } },
    { id: "bg_library", key: "library", name: "Library", rarity: "uncommon", pool: "core", collection: "classroom",
      desc: "Shelves in the dark, spines catching the light.",
      art: { color: "#140f0a", layers: [raw("repeating-linear-gradient(90deg,rgba(200,140,70,.5) 0 4px,rgba(120,70,40,.5) 4px 9px,rgba(70,40,25,.5) 9px 15px,transparent 15px 21px)", "auto", "0 0", "repeat"), lin(180, "rgba(255,210,140,.14)", "rgba(10,7,4,.85) 72%")] } },
    { id: "bg_classroom", key: "classroom", name: "Classroom", rarity: "uncommon", pool: "core", collection: "classroom",
      desc: "Ruled paper, a margin line, and one gold star.",
      art: { color: "#e8e2cf", layers: [rad("6% 6% at 84% 22%", "#ffcf4a 0 42%", "transparent 46%"), raw("repeating-linear-gradient(180deg,transparent 0 13px,rgba(70,110,180,.42) 13px 14px)", "auto", "0 0", "repeat"), raw("linear-gradient(90deg,transparent 0 14%,rgba(220,90,110,.65) 14% 14.7%,transparent 14.7%)", "100% 100%", "0 0", "no-repeat"), lin(170, "rgba(0,0,0,0)", "rgba(40,30,10,.4)")] } },
    { id: "bg_stormclouds", key: "stormclouds", name: "Storm Clouds", rarity: "uncommon", pool: "core", collection: "storm",
      desc: "Heavy, layered, and about to do something.",
      art: { color: "#171b26", layers: [rad("60% 34% at 30% 22%", "rgba(200,215,240,.22)", "transparent 64%"), rad("50% 30% at 76% 40%", "rgba(160,180,215,.18)", "transparent 64%"), lin(180, "#39415a", "#0e1119")] } },
    { id: "bg_moonlit", key: "moonlit", name: "Moonlit Sky", rarity: "uncommon", pool: "core", collection: "haunted",
      desc: "One cold moon and a very quiet field of stars.",
      art: { color: "#080c1e", layers: [rad("9% 9% at 76% 24%", "#f2f6ff 0 44%", "rgba(210,230,255,.35) 52%", "transparent 62%"), stars(["16%", "34%"], ["38%", "18%", "1px"], ["58%", "62%"], ["24%", "72%", "1px"]), lin(180, "#152046", "#05070f")] } },
    { id: "bg_candyworld", key: "candyworld", name: "Candy World", rarity: "uncommon", pool: "core", collection: "candy",
      desc: "Rolling pink hills. Structurally unsound. Delicious.",
      art: { color: "#4a1030", layers: [rad("60% 40% at 22% 96%", "#ff9ec7", "transparent 62%"), rad("55% 36% at 78% 104%", "#ffc46a", "transparent 62%"), raw("repeating-linear-gradient(115deg,rgba(255,255,255,.16) 0 10px,transparent 10px 22px)", "auto", "0 0", "repeat"), lin(180, "#7a2f6b", "#39102c")] } },

    /* ================= RARE — proper places ================= */
    { id: "bg_neoncity", key: "neoncity", name: "Neon City", rarity: "rare", pool: "core", collection: "arcade",
      desc: "Wet street, tall signs, nobody around.",
      art: { color: "#080418", layers: [raw("repeating-linear-gradient(90deg,rgba(255,60,150,.5) 0 2px,transparent 2px 7px,rgba(60,220,255,.45) 7px 9px,transparent 9px 19px)", "100% 46%", "0 8%", "repeat-x"), rad("90% 50% at 50% 108%", "rgba(120,60,220,.5)", "transparent 62%"), lin(180, "#1a0b3a", "#05020f")] } },
    { id: "bg_reef", key: "reef", name: "Underwater", rarity: "rare", pool: "core", collection: "ocean",
      desc: "Light shafts, a slow current, and something below.",
      art: { color: "#052235", layers: [raw("repeating-linear-gradient(74deg,rgba(180,240,255,.16) 0 4px,transparent 4px 26px)", "auto", "0 0", "repeat"), rad("80% 60% at 50% -20%", "rgba(150,240,255,.4)", "transparent 62%"), lin(180, "#0b4a6b", "#02141f")] },
      anim: null },
    { id: "bg_volcano", key: "volcano", name: "Volcano", rarity: "rare", pool: "chest", collection: "molten",
      desc: "A cone against a sky that gave up hours ago.",
      art: { color: "#1a0605", layers: [raw("linear-gradient(to top right,transparent 0 44%,#2a0d08 44% 50%,transparent 50%)", "100% 100%", "0 0", "no-repeat"), rad("70% 40% at 50% 96%", "rgba(255,110,30,.7)", "transparent 62%"), lin(180, "#5a1408", "#160404")] } },
    { id: "bg_glacier", key: "glacier", name: "Frozen Cavern", rarity: "rare", pool: "core", collection: "arctic",
      desc: "Blue ice with the light coming through from behind.",
      art: { color: "#08202e", layers: [raw("repeating-linear-gradient(108deg,rgba(200,245,255,.22) 0 3px,transparent 3px 24px)", "auto", "0 0", "repeat"), rad("70% 50% at 32% 10%", "rgba(190,245,255,.45)", "transparent 66%"), lin(170, "#12506b", "#03141d")] } },
    { id: "bg_grove", key: "grove", name: "Enchanted Forest", rarity: "rare", pool: "core", collection: "forest",
      desc: "Trunks, canopy light, and things drifting between them.",
      art: { color: "#061a12", layers: [raw("repeating-linear-gradient(90deg,rgba(20,50,32,.85) 0 9px,transparent 9px 34px)", "auto", "0 0", "repeat"), rad("60% 55% at 46% 8%", "rgba(150,255,190,.32)", "transparent 66%"), lin(180, "#0f3a26", "#03110c")] } },
    { id: "bg_station", key: "station", name: "Space Station", rarity: "rare", pool: "chest", collection: "cosmic",
      desc: "Hull plating, a viewport, and a planet going by.",
      art: { color: "#0a0c18", layers: [rad("22% 34% at 76% 30%", "rgba(90,160,255,.55)", "rgba(40,70,160,.35) 60%", "transparent 66%"), grid("rgba(150,180,230,.16)", "28px 28px"), stars(["16%", "68%"], ["34%", "22%", "1px"]), lin(165, "#181e33", "#05060d")] } },
    { id: "bg_treasury", key: "treasury", name: "Treasure Vault", rarity: "rare", pool: "chest", collection: "royal",
      desc: "Stacked to the ceiling and still counting.",
      art: { color: "#1d1405", layers: [dots("rgba(255,205,80,.55)", "22px 22px"), rad("80% 55% at 50% 108%", "rgba(255,190,60,.6)", "transparent 62%"), lin(170, "#3f2c07", "#120c02")] } },
    { id: "bg_sbarena", key: "sbarena", name: "SpellBomb Arena", rarity: "rare", pool: "core", collection: "ultra",
      desc: "The house floor, with the house lights on it.",
      art: { color: "#12081f", layers: [raw("repeating-conic-gradient(from 0deg at 50% 50%,rgba(255,183,3,.12) 0deg 10deg,transparent 10deg 20deg)", "100% 100%", "0 0", "no-repeat"), rad("70% 50% at 50% 34%", "rgba(255,77,109,.3)", "transparent 66%"), lin(160, "#2a0f3a", "#0a0413")] } },
    { id: "bg_trophyroom", key: "trophyroom", name: "Trophy Room", rarity: "rare", pool: "core", collection: "royal",
      desc: "Shelf after shelf, lit from underneath.",
      art: { color: "#160f06", layers: [raw("repeating-linear-gradient(180deg,transparent 0 26px,rgba(255,200,90,.3) 26px 28px)", "auto", "0 0", "repeat"), rad("60% 40% at 50% 20%", "rgba(255,210,110,.35)", "transparent 64%"), lin(175, "#3a2a10", "#100a04")] } },

    /* ================= EPIC — motion, kept slow and cheap =================
       Everything here animates with ONE compositor-friendly property on a
       single overlay layer. No particle loops, nothing per-frame in JS. */
    { id: "bg_nebulacloud", key: "nebulacloud", name: "Moving Nebula", rarity: "epic", pool: "core", collection: "cosmic",
      desc: "Gas clouds turning over each other, very slowly.",
      art: { color: "#070418",
        layers: [stars(["22%", "30%"], ["64%", "24%", "1px"], ["44%", "70%"], ["82%", "62%", "1px"]), lin(120, "#2a1060", "#0d0630 55%", "#06030f")],
        extra: "position:relative;overflow:hidden",
        after: { decl: "inset:-35%;background:radial-gradient(38% 34% at 30% 40%,rgba(190,110,255,.5),transparent 62%),radial-gradient(34% 30% at 70% 60%,rgba(80,180,255,.42),transparent 62%);filter:blur(2px)", anim: "sbBgSpin 34s linear infinite" } } },
    { id: "bg_cathedral", key: "cathedral", name: "Celestial Cathedral", rarity: "epic", pool: "chest", collection: "royal",
      desc: "Stained glass with something moving on the far side.",
      art: { color: "#0d0722",
        layers: [raw("repeating-conic-gradient(from 0deg at 50% 120%,rgba(255,120,180,.3) 0deg 8deg,rgba(120,180,255,.28) 8deg 16deg,rgba(255,210,110,.26) 16deg 24deg)", "100% 100%", "0 0", "no-repeat"), lin(180, "rgba(255,255,255,.1)", "rgba(6,3,16,.85) 78%")],
        extra: "position:relative;overflow:hidden",
        after: { decl: "inset:-20%;background:linear-gradient(100deg,transparent 42%,rgba(255,245,210,.3) 50%,transparent 58%)", anim: "sbBgSweep 9s ease-in-out infinite" } } },
    { id: "bg_auroralight", key: "auroralight", name: "Animated Aurora", rarity: "epic", pool: "core", collection: "arctic",
      desc: "Curtains of green and violet, drifting sideways.",
      art: { color: "#04121c",
        layers: [stars(["24%", "22%"], ["70%", "34%", "1px"]), lin(180, "#0a2e46", "#03101a")],
        extra: "position:relative;overflow:hidden",
        after: { decl: "inset:-30%;background:linear-gradient(102deg,transparent 20%,rgba(80,255,190,.4) 34%,transparent 46%,rgba(160,120,255,.36) 60%,transparent 74%);filter:blur(3px)", anim: "sbBgSweep 12s ease-in-out infinite" } } },
    { id: "bg_skylibrary", key: "skylibrary", name: "Floating Library", rarity: "epic", pool: "chest", collection: "classroom",
      desc: "Shelves with no floor under them, drifting apart.",
      art: { color: "#0d1026",
        layers: [raw("repeating-linear-gradient(90deg,rgba(200,150,80,.42) 0 5px,rgba(110,70,40,.4) 5px 11px,transparent 11px 30px)", "100% 40%", "0 32%", "repeat-x"), rad("70% 50% at 50% 4%", "rgba(180,200,255,.3)", "transparent 64%"), lin(180, "#1a2050", "#070a18")],
        extra: "position:relative;overflow:hidden",
        after: { decl: "inset:-12%;background:radial-gradient(28% 22% at 22% 74%,rgba(255,220,150,.35),transparent 62%),radial-gradient(24% 18% at 78% 26%,rgba(180,210,255,.3),transparent 62%)", anim: "sbBgFloat 11s ease-in-out infinite alternate" } } },
    { id: "bg_thunderdome", key: "thunderdome", name: "Thunderstorm Arena", rarity: "epic", pool: "core", collection: "storm",
      desc: "An open roof, a lit floor, and the occasional flash.",
      art: { color: "#0b0f1c",
        layers: [rad("80% 46% at 50% 112%", "rgba(90,160,255,.4)", "transparent 62%"), lin(180, "#39415a", "#080b14")],
        extra: "position:relative;overflow:hidden",
        after: { decl: "inset:0;background:linear-gradient(180deg,rgba(220,240,255,.55),transparent 42%);opacity:0", anim: "sbBgFlash 6.5s ease-out infinite" } } },

    /* ================= LEGENDARY ================= */
    { id: "bg_goldhall", key: "goldhall", name: "Golden Champion Hall", rarity: "legendary", pool: "core", collection: "royal",
      desc: "Where the winners' names are cut into the wall.",
      art: { color: "#1a1204",
        layers: [raw("repeating-linear-gradient(90deg,rgba(255,205,90,.34) 0 3px,transparent 3px 26px)", "auto", "0 0", "repeat"), rad("70% 46% at 50% 8%", "rgba(255,225,150,.45)", "transparent 64%"), lin(172, "#4a3408", "#130d02")],
        extra: "position:relative;overflow:hidden",
        after: { decl: "inset:-20%;background:linear-gradient(104deg,transparent 44%,rgba(255,245,200,.42) 50%,transparent 56%)", anim: "sbBgSweep 7s ease-in-out infinite" } } },
    { id: "bg_rift", key: "rift", name: "Dimensional Portal", rarity: "legendary", pool: "chest", collection: "haunted",
      desc: "A tear that has been open slightly too long.",
      art: { color: "#06030f",
        layers: [rad("40% 46% at 50% 50%", "rgba(200,140,255,.6)", "rgba(90,40,200,.4) 46%", "transparent 68%"), lin(180, "#180a33", "#05020c")],
        extra: "position:relative;overflow:hidden",
        after: { decl: "inset:-40%;background:repeating-conic-gradient(from 0deg at 50% 50%,rgba(230,190,255,.28) 0deg 6deg,transparent 6deg 14deg)", anim: "sbBgSpin 16s linear infinite" } } },
    { id: "bg_throne", key: "throne", name: "Ultra Throne Room", rarity: "legendary", pool: "ultra", collection: "ultra",
      desc: "The seat at the very top of the board. Currently warm.",
      art: { color: "#12030a",
        layers: [raw("repeating-conic-gradient(from 0deg at 50% 46%,rgba(255,77,109,.24) 0deg 9deg,transparent 9deg 18deg)", "100% 100%", "0 0", "no-repeat"), rad("60% 46% at 50% 30%", "rgba(255,205,90,.5)", "transparent 64%"), lin(160, "#4a0a1e", "#0d0208")],
        extra: "position:relative;overflow:hidden",
        after: { decl: "inset:-30%;background:conic-gradient(from 0deg,transparent 0deg 16deg,rgba(255,220,140,.2) 18deg 22deg,transparent 24deg 360deg)", anim: "sbBgSpin 13s linear infinite" } } },

    /* ---- two more Epics ---- */
    { id: "bg_nebula", key: "nebula", name: "Nursery", rarity: "epic", pool: "chest", collection: "cosmic",
      desc: "Where stars are made. Loudly, and over several million years.",
      art: { color: "#070318",
        layers: [...stars(["18%", "24%"], ["71%", "16%"], ["43%", "62%", "1.6px"], ["86%", "45%"], ["27%", "81%"], ["58%", "38%", "1.6px"]),
          rad("62% 44% at 28% 34%", "rgba(255,90,170,.34)", "transparent 66%"),
          rad("54% 40% at 74% 62%", "rgba(90,150,255,.32)", "transparent 64%"),
          lin(168, "#180a33", "#050210")],
        extra: "position:relative;overflow:hidden",
        after: { decl: "inset:-25%;background:radial-gradient(48% 34% at 50% 50%,rgba(220,180,255,.22),transparent 70%)", anim: "sbBgFloat 9s ease-in-out infinite alternate" } } },
    { id: "bg_forge", key: "forge", name: "The Forge", rarity: "epic", pool: "core", collection: "molten",
      desc: "Somebody is still working. You can hear it through the wall.",
      art: { color: "#180703",
        layers: [rad("70% 40% at 50% 104%", "rgba(255,150,40,.6)", "rgba(255,80,20,.28) 44%", "transparent 72%"),
          raw("repeating-linear-gradient(92deg,rgba(255,190,90,.10) 0 2px,transparent 2px 22px)", "auto", "0 0", "repeat"),
          lin(176, "#3a1206", "#0d0301")],
        extra: "position:relative;overflow:hidden",
        after: { decl: "inset:0;background:radial-gradient(40% 26% at 34% 96%,rgba(255,230,170,.5),transparent 70%);opacity:.5", anim: "sbBgFlash 5.5s ease-out infinite" } } },

    /* ---- ULTRA — the two rooms only a Chad win opens ----
       Both of these MOVE, and both move differently from anything else in the
       line: a collapse that pulls inwards, and a sky that drifts. Every other
       animated background here spins, sweeps or floats. */
    { id: "bg_collapse", key: "collapse", name: "The Collapse", rarity: "legendary", pool: "ultra", collection: "ultra",
      desc: "Everything in the room is on its way to the middle. Including the room.",
      art: { color: "#030109",
        layers: [raw("repeating-conic-gradient(from 0deg at 50% 50%,rgba(190,140,255,.16) 0deg 4deg,transparent 4deg 13deg)", "100% 100%", "0 0", "no-repeat"),
          rad("34% 34% at 50% 50%", "rgba(10,4,24,.95)", "rgba(120,70,220,.34) 62%", "transparent 78%"),
          rad("90% 70% at 50% 50%", "rgba(150,90,255,.28)", "transparent 70%"),
          lin(180, "#150733", "#020107")],
        extra: "position:relative;overflow:hidden",
        after: { decl: "inset:-40%;background:conic-gradient(from 0deg,transparent 0deg,rgba(220,180,255,.24) 40deg,transparent 96deg,transparent 180deg,rgba(255,255,255,.2) 220deg,transparent 276deg,transparent 360deg)", anim: "sbBgSpin 11s cubic-bezier(.45,0,.55,1) infinite" } } },
    { id: "bg_ultraaurora", key: "ultraaurora", name: "Ultra Aurora", rarity: "legendary", pool: "ultra", collection: "ultra",
      desc: "The sky the Chad Bot keeps behind it. It is not from here.",
      art: { color: "#02121a",
        layers: [...stars(["12%", "18%"], ["64%", "12%"], ["82%", "28%", "1.6px"], ["34%", "22%"]),
          raw("linear-gradient(104deg,transparent 4%,rgba(90,255,208,.28) 18%,transparent 32%,transparent 40%,rgba(150,130,255,.26) 52%,transparent 66%,transparent 74%,rgba(90,220,255,.24) 86%,transparent 98%)", "180% 100%", "0 0", "no-repeat"),
          rad("90% 56% at 50% 108%", "rgba(40,200,170,.32)", "transparent 66%"),
          lin(176, "#04303c", "#01090f")],
        extra: "position:relative;overflow:hidden",
        after: { decl: "inset:-20%;background:linear-gradient(96deg,transparent 20%,rgba(190,255,235,.20) 46%,transparent 74%)", anim: "sbBgSweep 12s ease-in-out infinite" } } }
  ];

  if (typeof module === "object" && module.exports) module.exports = BACKGROUNDS;
  else { const d = /** @type {any} */ (root).SBCosmeticData = /** @type {any} */ (root).SBCosmeticData || {}; d.backgrounds = BACKGROUNDS; }

})(typeof globalThis !== "undefined" ? globalThis : this);
