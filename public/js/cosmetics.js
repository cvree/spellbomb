"use strict";
/* =====================================================================
   SPELLBOMB — COSMETIC REGISTRY + RENDERER (single source of truth)

   WHY THIS FILE LIVES IN public/js/ AND NOT lib/
   Same reason as avatars.js: both halves of the app need it. The server
   needs rarity/pool/weight to build the economy and to validate an equip;
   the browser needs the art to draw the thing. The client has no bundler,
   so the only way to have ONE copy is a file that is both a CommonJS
   module and a classic <script>.

   THIS FILE IS PURELY ADDITIVE.
   It describes the cosmetics ADDED by the shop expansion and nothing else.
   Every cosmetic that shipped before it keeps its hand-written catalog row
   in lib/economy.js and its hand-written art in public/css/style.css, and
   none of that is touched. The registry appends; it does not replace.

   WHAT IS HERE
     · COLLECTIONS — themed sets that span bombs, arrows and backgrounds
     · normalisation of the three data tables (cosmetics-bombs.js,
       cosmetics-arrows.js, cosmetics-backgrounds.js) into one shape
     · THE STYLESHEET for those assets. Every .bombskin-*, .mini-bomb.bs-*,
       .pcbg-* and .arrowskin-* rule they need is GENERATED from their art
       specs by buildStylesheet() and injected once, using exactly the same
       selectors and the same element contract the hand-written rules use.
       That is what makes "every animated skin has a reduced-motion
       fallback" a structural guarantee for the new wave rather than a
       review checklist — the opt-out block is generated from the same list
       that generated the animations.
     · the arrow path builder, shared by the live arena arrows and every
       shop preview, so a preview cannot drift from the real thing.

   WHAT IT DELIBERATELY DOES NOT DO
   It adds no elements to the arena arrow and changes no arrow behaviour.
   The arrow SVG is one <path>, one <line> and one <circle> per target
   (see arrowSlot() in game.js), cloned for the Everyone-Spells fan, and
   this file works within exactly that. A skin's silhouette — wings,
   crowns, fins, a crossguard, dragon horns, fletching — is folded into the
   single body path rather than shipped as extra layers, so the fan's slot
   management, its shared radial gradient and its tuned tip/tail clearances
   are untouched.

   SECURITY MODEL
   Nothing here ever renders a value that came from a client. Callers pass
   a KEY; the key is looked up in the registry and only registry-owned
   strings reach the DOM or the stylesheet. An unknown key resolves to the
   documented default. There is no path from a caller string to markup.
   ===================================================================== */

(function (root) {

  /* ---------------- data tables ---------------- */
  const isNode = typeof module === "object" && !!module.exports;
  const DATA = isNode
    ? { bombs: require("./cosmetics-bombs.js"), arrows: require("./cosmetics-arrows.js"), backgrounds: require("./cosmetics-backgrounds.js") }
    : (/** @type {any} */ (root).SBCosmeticData || { bombs: [], arrows: [], backgrounds: [] });

  /* ---------------- collections ----------------
     A collection is a theme that runs ACROSS categories: the Arctic set has
     bombs, arrows and backgrounds in it, so "complete a collection" is a
     real, reachable goal rather than a category grind. */
  const COLLECTIONS = [
    { id: "classic",   name: "Classic Colors", accent: "#ff4d6d", blurb: "The core palette. Clean, loud, and always in stock." },
    { id: "candy",     name: "Candy Shop",     accent: "#ff8fab", blurb: "Sugar, stripes and unreasonably bright pink." },
    { id: "arctic",    name: "Arctic",         accent: "#8fd8ff", blurb: "Ice, frost and things that creak when they move." },
    { id: "molten",    name: "Molten",         accent: "#ff6b1a", blurb: "Everything here is either on fire or about to be." },
    { id: "arcade",    name: "Arcade",         accent: "#7dffd8", blurb: "Cabinet glow, scanlines and chase lights." },
    { id: "classroom", name: "Classroom",      accent: "#f8f4e6", blurb: "Chalk, ruled paper and one gold star." },
    { id: "forest",    name: "Forest",         accent: "#3ddc97", blurb: "Canopy light, moss and something in the undergrowth." },
    { id: "ocean",     name: "Ocean",          accent: "#4cc9f0", blurb: "Caustics, deep blue and a very long way down." },
    { id: "royal",     name: "Royal",          accent: "#ffd253", blurb: "Gold leaf, velvet and absolutely no restraint." },
    { id: "cosmic",    name: "Cosmic",         accent: "#c084fc", blurb: "Stars, spirals and the occasional collapsing core." },
    { id: "haunted",   name: "Haunted",        accent: "#a8ffd8", blurb: "Something is in there and it is extremely bored." },
    { id: "storm",     name: "Storm",          accent: "#9fd8ff", blurb: "Weather that took it personally." },
    { id: "workshop",  name: "Workshop",       accent: "#c9884a", blurb: "Wood, stone, brass and honest tool marks." },
    { id: "ultra",     name: "Ultra Champion", accent: "#ff2d6b", blurb: "Taken off the Chad Bot. Worn with intent." }
  ];
  const COLLECTION_BY_ID = new Map(COLLECTIONS.map(c => [c.id, c]));

  /* ---------------- colour maths ----------------
     Every derived shade in the game comes through here, which is what lets
     a bomb row be four fields long and still ship a lit sphere. */
  function hx(h) {
    let s = String(h).replace("#", "").trim();
    if (s.length === 3) s = s[0] + s[0] + s[1] + s[1] + s[2] + s[2];
    const n = parseInt(s, 16);
    if (!isFinite(n)) return [128, 128, 128];
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function toHex(r, g, b) {
    const c = v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
    return "#" + c(r) + c(g) + c(b);
  }
  function mix(a, b, t) {
    const A = hx(a), B = hx(b);
    return toHex(A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t);
  }
  const tint = (h, t) => mix(h, "#ffffff", t);
  const shade = (h, t) => mix(h, "#000000", t);
  function rgba(h, a) { const c = hx(h); return `rgba(${c[0]},${c[1]},${c[2]},${a})`; }

  /* ---------------- shared normalisation ----------------
     One shape for every asset, whatever category it is in. This is the
     record every consumer reads — the shop card, the economy, the equip
     menu and the tests all key off exactly these fields. */
  const EQUIP_SLOT = { bomb: "bomb", arrow: "arrow", background: "background" };
  const CATEGORY = { bomb: "bombs", arrow: "arrows", background: "backgrounds" };

  function normalize(row, type) {
    const coll = COLLECTION_BY_ID.get(row.collection) || null;
    const animated = isAnimated(row.art, type);
    return {
      /* identity */
      id: row.id,
      key: row.key,
      name: row.name,
      type,
      category: CATEGORY[type],
      equipSlot: EQUIP_SLOT[type],
      /* economy columns — lib/economy.js owns what these MEAN, this owns
         what they ARE for each asset */
      rarity: row.rarity,
      pool: row.pool,
      basic: !!row.basic,
      prestige: !!row.prestige,
      secret: !!row.secret,
      lootWeight: typeof row.weight === "number" ? row.weight : 1,
      /* presentation */
      description: row.desc || "",
      collection: row.collection || null,
      collectionName: coll ? coll.name : null,
      collectionAccent: coll ? coll.accent : null,
      /* render + animation config */
      render: row.art || {},
      animated,
      reducedMotion: animated ? "static" : "identical",
      /* release state — a hook for staged rollouts; everything currently
         shipped is live, and anything not live is filtered out of the
         registry entirely rather than shown as "coming soon". */
      release: row.release || "live"
    };
  }

  function isAnimated(art, type) {
    if (!art) return false;
    if (art.anim) return true;
    if (art.after && art.after.anim) return true;
    if (art.overlay) return true;
    /* An arrow moves if it declares its own animation, or if it carries the
       dashed energy line (whose march is style.css's animation, already
       covered by that file's reduced-motion rule). The decorations the old
       multi-element renderer had — motes, tip dots, portal rings — do not
       render here, so they do not count. */
    if (type === "arrow") return !!(art.anim || art.flow);
    return false;
  }

  const BOMBS = DATA.bombs.filter(r => (r.release || "live") === "live").map(r => normalize(r, "bomb"));
  const ARROWS = DATA.arrows.filter(r => (r.release || "live") === "live").map(r => normalize(r, "arrow"));
  const BACKGROUNDS = DATA.backgrounds.filter(r => (r.release || "live") === "live").map(r => normalize(r, "background"));
  const ALL = [...BOMBS, ...ARROWS, ...BACKGROUNDS];

  /* Duplicate ids or keys would silently make one of the two unreachable —
     a player could buy a cosmetic they can never equip. Fail loudly, at
     load, in every environment. */
  (function assertUnique() {
    const ids = new Set();
    for (const c of ALL) {
      if (ids.has(c.id)) throw new Error("cosmetics: duplicate id " + c.id);
      ids.add(c.id);
    }
    for (const [label, list] of [["bomb", BOMBS], ["arrow", ARROWS], ["background", BACKGROUNDS]]) {
      const keys = new Set();
      for (const c of list) {
        if (keys.has(c.key)) throw new Error(`cosmetics: duplicate ${label} key ${c.key}`);
        keys.add(c.key);
        if (!COLLECTION_BY_ID.has(c.collection)) throw new Error(`cosmetics: ${c.id} names unknown collection "${c.collection}"`);
      }
    }
  })();

  const BY_ID = new Map(ALL.map(c => [c.id, c]));
  const BOMB_BY_KEY = new Map(BOMBS.map(c => [c.key, c]));
  const ARROW_BY_KEY = new Map(ARROWS.map(c => [c.key, c]));
  const BG_BY_KEY = new Map(BACKGROUNDS.map(c => [c.key, c]));

  /* The equipped values that mean "nothing fancy". They are NOT catalog
     entries: everyone always has them, they cost nothing and they cannot
     be traded, so putting them in the catalog would hand every account
     free collection percentage. The house arrow and the pre-existing
     skins are styled by style.css and are none of this file's business. */
  const DEFAULT_BOMB = "classic";
  const DEFAULT_ARROW = "classic";
  const DEFAULT_BACKGROUND = "none";

  const bombKeys = () => BOMBS.map(b => b.key);
  const arrowKeys = () => ARROWS.map(a => a.key);
  const backgroundKeys = () => BACKGROUNDS.map(b => b.key);
  const isBombKey = k => BOMB_BY_KEY.has(k);
  const isArrowKey = k => ARROW_BY_KEY.has(k);
  const isBackgroundKey = k => BG_BY_KEY.has(k);
  const bombByKey = k => BOMB_BY_KEY.get(k) || null;
  const arrowByKey = k => ARROW_BY_KEY.get(k) || null;
  const backgroundByKey = k => BG_BY_KEY.get(k) || null;
  const get = id => BY_ID.get(id) || null;
  const collection = id => COLLECTION_BY_ID.get(id) || null;

  /** The registry's spec for an arrow key, or null when the key belongs to
      the pre-existing set (or to nothing at all). Callers use the null to
      mean "leave this one exactly as it was" — which is how the classic
      arrow and the six original skins keep rendering untouched. */
  function resolveArrow(key) { return ARROW_BY_KEY.get(key) || null; }

  /* =====================================================================
     STYLESHEET GENERATION
     ===================================================================== */

  /* ---- bombs ---- */
  const BOMB_PATTERN = {
    stripes: p => [{ image: `repeating-linear-gradient(${p.angle || 135}deg,${p.color} 0 25%,transparent 25% 50%)`, size: p.size || "36% 36%" }],
    dots: p => [{ image: `radial-gradient(circle,${p.color} 26%,transparent 28%)`, size: p.size || "24% 24%" }],
    checker: p => [{ image: `conic-gradient(${p.color} 0 25%,transparent 0 50%,${p.color} 0 75%,transparent 0)`, size: p.size || "26% 26%" }],
    twotone: p => [{ image: `linear-gradient(90deg,transparent 0 50%,${p.color} 50% 100%)`, size: "100% 100%" }],
    band: p => {
      const half = (parseFloat(p.size || "16%") || 16) / 2;
      return [{ image: `linear-gradient(180deg,transparent 0 ${50 - half}%,${p.color} ${50 - half}% ${50 + half}%,transparent ${50 + half}%)`, size: "100% 100%" }];
    },
    wedge: p => [{ image: `conic-gradient(${p.color} 0 60deg,transparent 60deg 120deg,${p.color2 || p.color} 120deg 180deg,transparent 180deg 240deg,${p.color} 240deg 300deg,${p.color2 || p.color} 300deg 360deg)`, size: "100% 100%" }],
    rings: p => [{ image: `repeating-radial-gradient(circle at 34% 30%,transparent 0 11%,${p.color} 11% 13%)`, size: "100% 100%" }],
    swirl: p => [{ image: `conic-gradient(from 0deg,transparent 0 16deg,${p.color} 16deg 28deg,transparent 28deg 90deg,${p.color} 90deg 102deg,transparent 102deg 180deg,${p.color} 180deg 192deg,transparent 192deg 270deg,${p.color} 270deg 282deg,transparent 282deg 360deg)`, size: "100% 100%" }],
    cracks: p => [
      { image: `linear-gradient(24deg,transparent 47.4%,${p.color} 48.2%,transparent 49.2%)`, size: "100% 100%" },
      { image: `linear-gradient(-64deg,transparent 55.4%,${p.color} 56.2%,transparent 57.2%)`, size: "100% 100%" },
      { image: `linear-gradient(96deg,transparent 38.4%,${p.color} 39.1%,transparent 40%)`, size: "100% 100%" }
    ],
    grain: p => [{ image: `repeating-conic-gradient(${p.color} 0 1deg,transparent 1deg 4deg)`, size: p.size || "16% 16%" }],
    panel: p => [
      { image: `radial-gradient(circle at 26% 66%,${p.color} 0 15%,transparent 16%)`, size: "100% 100%" },
      { image: `radial-gradient(circle at 72% 30%,${p.color2 || p.color} 0 12%,transparent 13%)`, size: "100% 100%" },
      { image: `radial-gradient(circle at 50% 92%,${p.color} 0 10%,transparent 11%)`, size: "100% 100%" }
    ],
    grid: p => [
      { image: `linear-gradient(${p.color} 1px,transparent 1px)`, size: p.size || "20% 20%" },
      { image: `linear-gradient(90deg,${p.color} 1px,transparent 1px)`, size: p.size || "20% 20%" }
    ],

    /* ---- the Ultra vocabulary ----
       Everything above is one gradient doing one thing, which is right for a
       wall of commons: cheap, legible at 44px, and instantly readable as
       "striped" or "spotted". The five below cost several layers each and are
       spent only on the ten or so items at the very top of the game, where the
       point is that no two of them look like variations on one idea.

       They are still pure percentages, so they still paint a 44px swatch and a
       204px arena bomb from the same rule. */

    /* A pocket sky. The points are irregular ON PURPOSE — an even grid of
       dots reads as a texture, an uneven scatter reads as stars — and they
       are FIXED rather than randomised at build time so a given skin looks
       like itself in every screenshot, every session and every test. */
    starfield: p => {
      const c = p.color, c2 = p.color2 || p.color;
      const pts = [[18, 21, 2.3], [71, 16, 1.5], [43, 34, 1.1], [86, 45, 1.9], [26, 57, 1.4],
                   [63, 64, 2.2], [12, 74, 1.2], [49, 85, 1.7], [80, 78, 1.3], [34, 11, 1.0],
                   [57, 42, .9], [92, 62, 1.1]];
      return pts.map(([x, y, r], i) => ({
        image: `radial-gradient(circle at ${x}% ${y}%,${i % 3 ? c : c2} 0 ${r}%,transparent ${(r + 1.1).toFixed(1)}%)`,
        size: "100% 100%"
      }));
    },

    /* Gem cut. Uneven angular wedges so the light reads off many planes at
       once instead of off one spinning wheel. */
    facets: p => [{
      image: `conic-gradient(from ${p.angle || 18}deg,` +
        `${p.color} 0deg 24deg,transparent 24deg 57deg,` +
        `${p.color2 || p.color} 57deg 79deg,transparent 79deg 131deg,` +
        `${p.color} 131deg 149deg,transparent 149deg 197deg,` +
        `${p.color2 || p.color} 197deg 228deg,transparent 228deg 271deg,` +
        `${p.color} 271deg 297deg,transparent 297deg 360deg)`,
      size: "100% 100%"
    }],

    /* Marbling. Three long soft veins at different angles — each one a radial
       whose transparent-colour-transparent band is thin enough to read as a
       seam in the material rather than as a ring drawn on it. */
    veins: p => [
      { image: `radial-gradient(120% 30% at 20% 34%,transparent 44%,${p.color} 49%,transparent 55%)`, size: "100% 100%" },
      { image: `radial-gradient(92% 26% at 74% 61%,transparent 42%,${p.color2 || p.color} 47%,transparent 53%)`, size: "100% 100%" },
      { image: `radial-gradient(140% 22% at 46% 87%,transparent 46%,${p.color} 51%,transparent 57%)`, size: "100% 100%" }
    ],

    /* A containment lattice: three families of hairlines at 60° to each other,
       which is a triangular mesh rather than the square one `grid` draws. */
    lattice: p => {
      const step = p.size || "16%";
      return [60, -60, 0].map(a => ({
        image: `repeating-linear-gradient(${a}deg,${p.color} 0 1px,transparent 1px ${step})`,
        size: "100% 100%"
      }));
    },

    /* Curtains of light — the aurora shape. Soft-edged on both sides of every
       fold, because a hard-edged curtain is a stripe. */
    curtain: p => {
      const c = p.color, c2 = p.color2 || p.color;
      return [{
        image: `linear-gradient(${p.angle || 104}deg,` +
          `transparent 4%,${c} 16%,transparent 30%,` +
          `transparent 38%,${c2} 50%,transparent 62%,` +
          `transparent 70%,${c} 82%,transparent 96%)`,
        size: p.size || "160% 100%"
      }];
    }
  };

  const BOMB_OVERLAY = {
    orbit: o => ({ decl: `background:radial-gradient(circle at 50% 5%,${o.color} 0 5%,transparent 6%),radial-gradient(circle at 89% 66%,${o.color} 0 4%,transparent 5%),radial-gradient(circle at 12% 71%,${o.color} 0 3.4%,transparent 4.4%)`, anim: `sbBombSpin ${o.dur || "6s"} linear infinite` }),
    /* An eased bell rather than transparent → colour → transparent: three stops
       is two corners, and on a 44px swatch those corners are the whole effect.
       softBand samples the same band finely enough that the light has no edge. */
    sweep: o => ({ decl: `background:${softBand(104, o.color, .38)}`, anim: `sbBombSweep ${o.dur || "4s"} ease-in-out infinite` }),
    liquid: o => ({ decl: `background:radial-gradient(120% 58% at 50% 80%,${o.color},transparent 62%)`, anim: `sbBombWave ${o.dur || "5s"} ease-in-out infinite alternate` }),
    ring: o => ({ decl: `inset:9%;border:2px solid ${o.color};border-radius:50%;background:none`, anim: `sbBombRing ${o.dur || "4s"} ease-out infinite` }),
    crackglow: o => ({ decl: `background:linear-gradient(24deg,transparent 47.4%,${o.color} 48.2%,transparent 49.2%),linear-gradient(-64deg,transparent 55.4%,${o.color} 56.2%,transparent 57.2%)`, anim: `sbBombGlowPulse ${o.dur || "3s"} ease-in-out infinite alternate` }),
    sparkle: o => ({ decl: `background:radial-gradient(circle at 22% 24%,${o.color} 0 3%,transparent 4%),radial-gradient(circle at 74% 62%,${o.color} 0 2.4%,transparent 3.4%),radial-gradient(circle at 52% 86%,${o.color} 0 2%,transparent 3%)`, anim: `sbBombTwinkle ${o.dur || "3.4s"} ease-in-out infinite` }),

    /* ---- the Ultra vocabulary ----
       Six overlays that exist to make the top of the game unpredictable.
       `flare` is the important one: every other animation in this file is a
       loop you can learn in two seconds, and a cosmetic you can predict stops
       being worth looking at. Its keyframe is deliberately arrhythmic — bursts
       at 13%, 19%, 55%, 60% and 88% of a long cycle, with dead air between —
       so it reads as something happening rather than as something animating.
       Paired with the per-item phase offset (see bombRules) no two of these
       ever fire together, which is where the "several of these on one shelf"
       impression of randomness actually comes from. */
    flare: o => ({ decl: `background:radial-gradient(circle at 38% 32%,${o.color} 0 9%,${fade(o.color, .45)} 18%,transparent 34%),radial-gradient(circle at 71% 68%,${fade(o.color, .8)} 0 5%,transparent 16%)`, anim: `sbBombFlare ${o.dur || "7.5s"} ease-out infinite` }),
    /* a bright mote on an inclined orbit, dragging a tail behind it */
    comet: o => ({ decl: `background:radial-gradient(circle at 87% 50%,${o.color} 0 3.6%,${fade(o.color, .5)} 6%,transparent 9%),conic-gradient(from -46deg at 50% 50%,transparent 0deg,${fade(o.color, .34)} 22deg,${fade(o.color, .12)} 44deg,transparent 66deg,transparent 360deg)`, anim: `sbBombSpin ${o.dur || "5s"} linear infinite` }),
    /* refraction: a spectral band that crosses the shell and splits as it goes */
    prism: o => ({ decl: "background:linear-gradient(112deg,transparent 28%,rgba(255,90,140,.10) 36%,rgba(255,90,140,.26) 41%,rgba(255,214,110,.28) 45.5%,rgba(140,255,205,.28) 50%,rgba(120,190,255,.28) 54.5%,rgba(190,130,255,.26) 59%,rgba(190,130,255,.10) 64%,transparent 72%);filter:saturate(1.35)", anim: `sbBombSweep ${o.dur || "4.6s"} ease-in-out infinite` }),
    /* facets catching the light one after another, never in order */
    shatter: o => ({ decl: `background:conic-gradient(from 0deg,${o.color} 0deg 21deg,transparent 21deg 88deg,${o.color} 88deg 107deg,transparent 107deg 189deg,${o.color} 189deg 212deg,transparent 212deg 299deg,${o.color} 299deg 323deg,transparent 323deg 360deg)`, anim: `sbBombShatter ${o.dur || "3.4s"} steps(1,end) infinite` }),
    /* a containment scan running down the shell */
    scan: o => ({ decl: `background:linear-gradient(180deg,transparent 40%,${fade(o.color, .35)} 46%,${o.color} 50%,${fade(o.color, .35)} 54%,transparent 60%)`, anim: `sbBombScan ${o.dur || "2.9s"} linear infinite` }),
    /* the accretion disc: a swirl that speeds up on the way round */
    vortex: o => ({ decl: `background:conic-gradient(from 0deg at 50% 50%,transparent 0deg,${fade(o.color, .5)} 40deg,transparent 96deg,transparent 180deg,${o.color} 220deg,transparent 276deg,transparent 360deg)`, anim: `sbBombVortex ${o.dur || "6s"} cubic-bezier(.45,0,.55,1) infinite` })
  };

  const BOMB_ANIM = {
    hue: d => `sbBombHue ${d || "6s"} linear infinite`,
    breathe: d => `sbBombBreathe ${d || "2.6s"} ease-in-out infinite alternate`,
    flicker: d => `sbBombFlicker ${d || "2s"} steps(1,end) infinite`,
    drift: d => `sbBombDrift ${d || "8s"} linear infinite`
  };

  /* ---- the light on a bomb ----
     A CSS gradient interpolates LINEARLY between the stops it is given, and
     the eye is very good at finding the corner where one linear ramp hands
     over to the next. Three stops is three ramps and two corners, and on a
     146px arena bomb those corners show up as a hard-edged disc of white
     sitting ON the shell rather than as light falling across it. That is the
     "box line" shine — a highlight with a visible boundary.

     The fix is not a different effect, it is a finer sample of the same one.
     Every ramp below is written out at enough stops that no single join
     carries a slope change big enough to see, and the falloffs follow a
     smootherstep curve (6t⁵-15t⁴+10t³) rather than a straight line, so a
     highlight leaves its core and arrives at zero with matching gradients.
     A ramp that reaches zero with zero slope has no edge to find.

     Every stop is a PERCENTAGE, so the identical rule paints a 44px swatch
     and a 146px arena bomb without a second breakpoint anywhere.

     WHY IT IS A CUSTOM PROPERTY. These six layers are byte-identical on all
     ~200 skins, and writing them out per skin doubled the generated
     stylesheet. They are declared ONCE on :root (see SHARED_BASE) and each
     skin references the one token — which also means the hand-written skins
     in style.css can wear the same glass without a copy of it. */

  /** smootherstep — flat at both ends, so two ramps meet with no visible corner. */
  const smoother = t => t * t * t * (t * (t * 6 - 15) + 10);

  /**
   * One eased radial ramp, written out as `steps` colour stops.
   * The easing is applied to the ALPHA rather than to the stop positions,
   * which is what removes the corner: alpha arrives at `to` with zero slope.
   */
  function softRadial(shape, colour, inner, outer, from, to, steps = 10) {
    const stops = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const pos = inner + (outer - inner) * t;
      const a = from + (to - from) * smoother(t);
      stops.push(`rgba(${colour},${(+a.toFixed(4))}) ${(+pos.toFixed(2))}%`);
    }
    return `radial-gradient(${shape},${stops.join(",")})`;
  }

  /**
   * A travelling band of light, written as an eased bell so it has no edges.
   * `colour` is the band at full strength; `half` is how much of the gradient
   * the band occupies either side of centre.
   */
  function softBand(angle, colour, half, steps = 6) {
    /* built outwards from the centre and mirrored, so the two halves of the
       band are exactly symmetrical and the peak lands on a single stop */
    const out = [];
    for (let i = steps; i >= 0; i--) out.push([50 - half * 100 * (i / steps), smoother(1 - i / steps)]);
    for (let i = 1; i <= steps; i++) out.push([50 + half * 100 * (i / steps), smoother(1 - i / steps)]);
    return `linear-gradient(${angle}deg,` + out.map(([pos, a]) =>
      `${fade(colour, a)} ${(+pos.toFixed(2))}%`).join(",") + ")";
  }

  /** Scale any rgb/rgba/hex colour's alpha by `k`, for the eased band above. */
  function fade(colour, k) {
    const c = String(colour).trim();
    const m = c.match(/^rgba?\(([^)]+)\)$/i);
    if (m) {
      const parts = m[1].split(",").map(v => v.trim());
      const a = parts.length > 3 ? parseFloat(parts[3]) : 1;
      return `rgba(${parts[0]},${parts[1]},${parts[2]},${(+(a * k).toFixed(4))})`;
    }
    if (/^#/.test(c)) return rgba(c, +k.toFixed(4));
    return c;
  }

  /* The glass every bomb wears, top layer first. Six passes, because that is
     what it takes for a sphere to read as lit rather than as painted:
       1 the specular core        — small, bright, gone by 30% with no edge
       2 the bloom around it      — the wide faint skirt a real highlight has;
                                    without it the core reads as a sticker
       3 a Fresnel rim            — the thin bright line a round glossy object
                                    gets where its surface turns away from you
       4 bounce light             — fill from the floor, opposite the key
       5 the terminator           — the shell turning out of the key light,
                                    off-centre so it darkens the far side
                                    rather than ringing the ball
       6 the contact shade        — what keeps the silhouette round */
  const W = "255,255,255", K = "0,0,0";
  const BOMB_GLOSS = [
    softRadial("circle at 31% 22%", W, 0, 30, .60, 0, 12),
    softRadial("circle at 33% 26%", W, 0, 62, .11, 0, 10),
    `radial-gradient(circle at 50% 50%,rgba(${W},0) 74%,rgba(${W},.03) 82%,rgba(${W},.07) 88%,rgba(${W},.12) 93%,rgba(${W},.13) 96%,rgba(${W},.06) 99%,rgba(${W},0) 100%)`,
    softRadial("circle at 62% 86%", W, 0, 40, .15, 0, 8),
    softRadial("circle at 30% 24%", K, 34, 118, 0, .34, 10),
    softRadial("circle at 50% 50%", K, 52, 100, 0, .30, 8)
  ];
  const GLOSS_N = BOMB_GLOSS.length;
  const repeatList = (v, n) => new Array(n).fill(v).join(",");

  /** The same idea for the body: a lit sphere sampled fine enough not to band. */
  function softSphere(light, base, deep) {
    const stops = [];
    /* light → base over the first 46%, base → deep over the rest. Both halves
       are eased, so the shell has no ring where the two meet. */
    for (let i = 0; i <= 7; i++) {
      const t = i / 7;
      stops.push(`${mix(light, base, smoother(t))} ${(+(t * 46).toFixed(1))}%`);
    }
    for (let i = 1; i <= 8; i++) {
      const t = i / 8;
      stops.push(`${mix(base, deep, smoother(t))} ${(+(46 + t * 54).toFixed(1))}%`);
    }
    return `radial-gradient(circle at 34% 30%,${stops.join(",")})`;
  }

  /* The gloss is referenced with a fallback on every one of its four lists, so
     a skin still renders its own colours if the custom properties are missing
     for any reason — one `none` layer instead of six real ones, rather than an
     invalid declaration and a blank swatch. */
  const GLOSS_LAYER = {
    image: "var(--sb-bomb-gloss,none)",
    size: "var(--sb-bomb-gloss-size,100% 100%)",
    pos: "var(--sb-bomb-gloss-pos,0 0)",
    repeat: "var(--sb-bomb-gloss-repeat,no-repeat)"
  };

  function bombLayers(a) {
    const light = a.light || tint(a.base, .55);
    const deep = a.deep || shade(a.base, .62);
    const layers = [GLOSS_LAYER];
    if (a.pattern && BOMB_PATTERN[a.pattern.type]) layers.push(...BOMB_PATTERN[a.pattern.type](a.pattern));
    layers.push({ image: softSphere(light, a.base, deep), size: "100% 100%" });
    return layers;
  }

  function layerCss(layers, fallbackColor) {
    const flat = [];
    for (const l of layers) (Array.isArray(l) ? flat.push(...l) : flat.push(l));
    return "background-color:" + fallbackColor +
      ";background-image:" + flat.map(l => l.image).join(",") +
      ";background-size:" + flat.map(l => l.size || "100% 100%").join(",") +
      ";background-position:" + flat.map(l => l.pos || "0 0").join(",") +
      ";background-repeat:" + flat.map(l => l.repeat || "no-repeat").join(",");
  }

  /* ---- the phase offset ----
     Sixteen cards on a shelf running the same 3s loop is sixteen things
     breathing in time, and a grid that pulses as one unit reads as a loading
     state rather than as sixteen objects. A NEGATIVE animation-delay starts an
     animation already part-way through its cycle, so one declaration —
     inherited from whatever ancestor sets --sb-phase — scatters the whole
     shelf without a second animation, a second element or a line of
     per-frame JS. game.js seeds it per item (see phaseFor), which is why the
     scatter is stable: an item looks like itself every time you open the shop,
     and unlike its neighbours.

     The shorthand resets animation-delay, so this has to come after it. */
  const PHASE = "animation-delay:calc(var(--sb-phase,0) * -1s)";

  function bombRules(b) {
    const a = b.render;
    const sel = `.bombskin-${b.key} .bomb-body,.mini-bomb.bs-${b.key}`;
    const deep = a.deep || shade(a.base, .62);
    const edge = a.edge || shade(a.base, .78);
    const decls = [layerCss(bombLayers(a), deep), `border-color:${edge}`];
    if (a.glow) decls.push(`box-shadow:0 0 18px ${a.glow}`);
    if (a.anim && BOMB_ANIM[a.anim.kind]) decls.push(`animation:${BOMB_ANIM[a.anim.kind](a.anim.dur)}`, PHASE);
    if (a.overlay) decls.push("position:relative");
    let css = `${sel}{${decls.join(";")}}\n`;
    css += `.bombskin-${b.key} .bomb-cap{background:${a.cap || shade(a.base, .5)};border-color:${a.capEdge || shade(a.base, .78)}}\n`;
    if (a.fuse) css += `.bombskin-${b.key} .fuse-line,.live-bomb.lb-${b.key} .live-fuse{background:${a.fuse}}\n`;
    if (a.overlay && BOMB_OVERLAY[a.overlay.type]) {
      const o = BOMB_OVERLAY[a.overlay.type](a.overlay);
      css += `.bombskin-${b.key} .bomb-body::after,.mini-bomb.bs-${b.key}::after{content:"";position:absolute;inset:0;border-radius:50%;pointer-events:none;${o.decl};animation:${o.anim};${PHASE}}\n`;
    }
    return css;
  }

  /* ---- backgrounds ----
     READABILITY IS GENERATED, NOT REMEMBERED. A background is drawn behind
     a player's name and hearts, which are white. A pale painting — Warm
     Cream, Classroom, Soft Gray — would swallow them, and "remember to add
     a scrim" is exactly the kind of rule that holds for the first twenty
     backgrounds and fails on the twenty-first. So the generator measures
     the art's own base luminance and lays a scrim over anything bright
     enough to be a problem. The surfaces add their own scrim on top of
     this; a light background therefore gets two, which is correct — it is
     the one that needs them. */
  const SCRIM_THRESHOLD = 0.58;
  const READABILITY_SCRIM = { image: "linear-gradient(180deg,rgba(10,7,18,.2),rgba(10,7,18,.62))", size: "100% 100%" };
  function luminance(hex) {
    const [r, g, b] = hx(hex);
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  }

  /* ---- THE POP GRADE ----
     The same argument as the scrim, pointed the other way. Written one at a
     time, background art drifts DOWN: every new painting is judged against
     the one next to it, "readable behind a white name" is the only hard
     constraint anybody remembers, and the safe answer to both is always
     darker. Forty-eight rows later half the line was #03…–#12… — technically
     different paintings, all of them reading as the same black rectangle on a
     52px swatch, which is the size most of them are ever seen at.

     So brightness is GRADED, not remembered. Every opaque colour a painting
     names is pulled toward a lightness floor before it is written, in HSL so
     the hue and the design survive: Deep Plum is still deep plum, it is just
     no longer indistinguishable from Deep Navy. Saturation comes up slightly
     with it, because a colour lifted in lightness alone goes chalky and the
     brief here is poppy, not pale.

     What is deliberately NOT graded:
       · rgba() — the highlights, sheens, floor glows and scrims. Those are
         light ON the painting; they are already bright and lifting them
         would only wash the art out.
       · anything already above the floor. Warm Cream and Classroom get the
         saturation nudge and nothing else, so the readability scrim below
         still fires on exactly the paintings that need it.
     `needsScrim` measures the GRADED colour for that last reason — the two
     passes have to agree about what a painting's base colour actually is. */
  const POP_FLOOR = 0.26;   // HSL lightness no painting's own colours sit under
  const POP_PULL = 0.62;    // how far toward that floor a darker colour is pulled
  function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn, l = (mx + mn) / 2;
    if (!d) return [0, 0, l];
    const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    const h = mx === r ? ((g - b) / d + (g < b ? 6 : 0))
            : mx === g ? ((b - r) / d + 2)
            : ((r - g) / d + 4);
    return [h / 6, s, l];
  }
  function hslToRgb(h, s, l) {
    if (!s) return [l * 255, l * 255, l * 255];
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
    const c = t => {
      t = (t + 1) % 1;
      if (t < 1 / 6) return p + (q - p) * 6 * t;
      if (t < 1 / 2) return q;
      if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
      return p;
    };
    return [c(h + 1 / 3) * 255, c(h) * 255, c(h - 1 / 3) * 255];
  }
  /** One opaque colour, lifted — but only if it is one of the dark ones.
      A colour already at or above the floor is returned EXACTLY as authored:
      a sunset, a flag, a legendary gold and a white star were all picked to
      be the brightness they are, and re-grading them would be repainting
      somebody's art rather than fixing the thing that is actually wrong. A
      neutral stays neutral for the same reason — saturation is only put back
      into a colour that had some to begin with, so a charcoal lifts to a
      lighter charcoal and never to a brown. */
  function popColor(hex) {
    if (!/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(String(hex).trim())) return hex;
    const [r, g, b] = hx(hex);
    let [h, s, l] = rgbToHsl(r, g, b);
    if (l >= POP_FLOOR) return hex;
    l += (POP_FLOOR - l) * POP_PULL;
    if (s > 0.05) s = Math.min(1, s * 1.12 + 0.06);
    const [R, G, B] = hslToRgb(h, s, l);
    return toHex(R, G, B);
  }
  /** Every hex in a gradient string. rgba() stops are left exactly as written. */
  const popHexes = str => String(str).replace(/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b/g, popColor);
  /** A painting's art, graded. Pure — the registry row itself is never mutated. */
  function popArt(a) {
    if (!a) return a;
    const one = l => (Array.isArray(l) ? l.map(one) : { ...l, image: popHexes(l.image) });
    return {
      ...a,
      color: popColor(a.color || "#161029"),
      layers: (a.layers || []).map(one),
      after: a.after ? { ...a.after, decl: popHexes(a.after.decl) } : a.after
    };
  }

  function needsScrim(g) {
    const c = popColor((g.render && g.render.color) || "#161029");
    return /^#/.test(c) && luminance(c) > SCRIM_THRESHOLD;
  }

  function backgroundRules(b) {
    const a = popArt(b.render);
    const sel = `.pcbg-${b.key}`;
    const layers = needsScrim(b) ? [READABILITY_SCRIM, ...(a.layers || [])] : (a.layers || []);
    const decls = [layerCss(layers, a.color || "#161029")];
    if (a.layerSize) decls.push(`background-size:${a.layerSize}`);
    if (a.text) decls.push(`color:${a.text}`);
    if (a.extra) decls.push(a.extra);
    if (a.anim) decls.push(`animation:${a.anim}`);
    let css = `${sel}{${decls.join(";")}}\n`;
    if (a.after) {
      const inset = /inset:|left:|top:/.test(a.after.decl) ? "" : "inset:0;";
      css += `${sel}::before{content:"";position:absolute;${inset}pointer-events:none;z-index:0;${a.after.decl}` +
        (a.after.anim ? `;animation:${a.after.anim}` : "") + "}\n";
    }
    return css;
  }

  /* The one layout rule the new art needs that style.css does not already
     provide: a .live-bomb used OUTSIDE a shop card (a reward reveal, the
     vault, a test harness) has no display of its own, and an inline <span>
     ignores width/height — which renders a bomb as a 2px sliver. */
  const SHARED_BASE = `
.live-bomb{position:relative;display:inline-block;line-height:0}
.live-bomb>.mini-bomb{display:block}
:root{
--sb-bomb-gloss:${BOMB_GLOSS.join(",")};
--sb-bomb-gloss-size:${repeatList("100% 100%", GLOSS_N)};
--sb-bomb-gloss-pos:${repeatList("0 0", GLOSS_N)};
--sb-bomb-gloss-repeat:${repeatList("no-repeat", GLOSS_N)};
}
`;

  /* ---- arrows ----
     Written as DIRECT rules against the elements style.css already styles
     (.pass-arrow-body / -flow / -pulse), because that is the contract the
     arena arrow — and every clone of it in the Everyone-Spells fan — is
     built on. A custom-property model would have been shorter, but it would
     have had to redefine the shared .pass-arrow-* rules, and those belong to
     the classic arrow and the six original skins. Additive means additive.

     `sbArrowGradFor` is why a gradient skin can exist at all here: the fan
     shares ONE radial gradient centred on the bomb, so a per-skin gradient
     is emitted into the same <defs> and kept in step with it by
     syncArrowGradients() below. */
  const ARROW_ANIM = {
    glow: "sbArrowGlow 1.9s ease-in-out infinite",
    throb: "sbArrowThrob 1.6s ease-in-out infinite",
    flicker: "sbArrowFlicker 1.5s steps(1,end) infinite",
    shimmer: "sbArrowShimmer 2.4s ease-in-out infinite",
    dash: "sbArrowDash 1.1s linear infinite"
  };
  const gradId = key => "sbArrowGrad-" + key;
  const hasGradient = a => !!(a.render && a.render.fill && typeof a.render.fill === "object");

  function arrowRules(a) {
    const r = a.render;
    const solid = typeof r.fill === "string" ? r.fill : (r.fill && r.fill.to) || "#ffb703";
    const fill = hasGradient(a) ? `url(#${gradId(a.key)})` : solid;
    const stroke = r.stroke ? r.stroke.color : "rgba(255,255,255,.35)";
    const body = [
      `fill:${fill}`,
      `stroke:${stroke}`,
      `stroke-width:${r.stroke ? r.stroke.width : 1.4}`,
      "stroke-linejoin:round", "stroke-linecap:round"
    ];
    if (r.stroke && r.stroke.dash) body.push(`stroke-dasharray:${r.stroke.dash}`);
    const glow = r.glow || { color: "rgba(255,183,3,.85)", r: "12px" };
    body.push(`filter:drop-shadow(0 0 ${glow.r} ${glow.color}) drop-shadow(0 3px 6px rgba(0,0,0,.45))`);
    if (r.anim && ARROW_ANIM[r.anim]) {
      body.push(`animation:${ARROW_ANIM[r.anim]}`, "transform-box:fill-box", "transform-origin:50% 50%");
    }
    let css = `.arrowskin-${a.key} .pass-arrow-body{${body.join(";")}}\n`;
    if (r.flow) css += `.arrowskin-${a.key} .pass-arrow-flow{stroke:${r.flow}}\n`;
    if (r.pulse) css += `.arrowskin-${a.key} .pass-arrow-pulse{stroke:${r.pulse}}\n`;
    return css;
  }


  const KEYFRAMES = `
@keyframes sbBombHue{to{filter:hue-rotate(360deg)}}
@keyframes sbBombBreathe{from{filter:brightness(1)}to{filter:brightness(1.22)}}
@keyframes sbBombFlicker{0%,100%{filter:brightness(1)}42%{filter:brightness(1.16)}46%{filter:brightness(.9)}70%{filter:brightness(1.08)}}
/* The layer stack a bomb rule emits is: the gloss token, then the pattern,
   then the lit shell. A background-position keyframe has to name every
   layer, so the token leads here as well and only the pattern travels.
   (Patterns that expand to more than one layer are not drift material —
   the extra layers would hold still while the first one moved.) */
@keyframes sbBombDrift{to{background-position:var(--sb-bomb-gloss-pos,0 0),120% 0,0 0}}
@keyframes sbBombSpin{to{transform:rotate(360deg)}}
@keyframes sbBombSweep{0%{transform:translateX(-46%)}100%{transform:translateX(46%)}}
@keyframes sbBombWave{from{transform:translateY(5%)}to{transform:translateY(-6%)}}
@keyframes sbBombRing{0%{transform:scale(.9);opacity:.9}70%{transform:scale(1.14);opacity:0}100%{transform:scale(1.14);opacity:0}}
@keyframes sbBombGlowPulse{from{opacity:.45}to{opacity:1}}
@keyframes sbBombTwinkle{0%,100%{opacity:.35}50%{opacity:1}}
/* Arrhythmic on purpose — see BOMB_OVERLAY.flare. */
@keyframes sbBombFlare{
  0%,10%{opacity:0;transform:scale(.72)}
  13%{opacity:1;transform:scale(1.07)}
  17%{opacity:.12;transform:scale(1)}
  19.5%{opacity:.86;transform:scale(1.03)}
  25%,52%{opacity:0;transform:scale(.88)}
  55%{opacity:.92;transform:scale(1.09)}
  58%{opacity:.08;transform:scale(1)}
  61%{opacity:.6;transform:scale(1.02)}
  67%,86%{opacity:0;transform:scale(.85)}
  88.5%{opacity:1;transform:scale(1.05)}
  94%,100%{opacity:0;transform:scale(.78)}}
@keyframes sbBombShatter{
  0%{opacity:.14;transform:rotate(0)}
  25%{opacity:.9;transform:rotate(37deg)}
  50%{opacity:.24;transform:rotate(96deg)}
  75%{opacity:1;transform:rotate(151deg)}
  100%{opacity:.14;transform:rotate(212deg)}}
@keyframes sbBombScan{0%{transform:translateY(-54%)}100%{transform:translateY(54%)}}
@keyframes sbBombVortex{0%{transform:rotate(0) scale(1)}50%{transform:rotate(206deg) scale(1.06)}100%{transform:rotate(360deg) scale(1)}}
@keyframes sbBgSpin{to{transform:rotate(360deg)}}
@keyframes sbBgSweep{0%{transform:translateX(-38%)}50%{transform:translateX(38%)}100%{transform:translateX(-38%)}}
@keyframes sbBgFloat{from{transform:translateY(3%)}to{transform:translateY(-4%)}}
@keyframes sbBgFlash{0%,88%{opacity:0}90%{opacity:.55}92%{opacity:.1}94%{opacity:.4}100%{opacity:0}}
@keyframes sbArrowFlow{to{stroke-dashoffset:-22}}
@keyframes sbArrowPing{0%{opacity:.85;transform:scale(.19)}70%,100%{opacity:0;transform:scale(1)}}
@keyframes sbArrowGlow{0%,100%{filter:drop-shadow(0 0 calc(var(--ar-glow-r,12px) * .7) var(--ar-glow,rgba(255,183,3,.85))) drop-shadow(0 3px 6px rgba(0,0,0,.45))}50%{filter:drop-shadow(0 0 calc(var(--ar-glow-r,12px) * 1.7) var(--ar-glow,rgba(255,183,3,.85))) drop-shadow(0 3px 6px rgba(0,0,0,.45))}}
@keyframes sbArrowThrob{0%,100%{transform:scale(1)}50%{transform:scale(1.06)}}
@keyframes sbArrowFlicker{0%,100%{opacity:1}48%{opacity:.72}52%{opacity:1}}
@keyframes sbArrowShimmer{0%,100%{filter:drop-shadow(0 0 var(--ar-glow-r,12px) var(--ar-glow,rgba(255,183,3,.85))) brightness(1)}45%{filter:drop-shadow(0 0 var(--ar-glow-r,12px) var(--ar-glow,rgba(255,183,3,.85))) brightness(1.45)}}
@keyframes sbArrowDash{to{stroke-dashoffset:-24}}
@keyframes sbArrowMote{0%,100%{transform:translateY(-3px);opacity:.35}50%{transform:translateY(3px);opacity:1}}
@keyframes sbArrowTip{0%,100%{opacity:.55}50%{opacity:1}}
@keyframes sbArrowRingSpin{to{transform:rotate(360deg)}}
@keyframes sbArrowEnter{0%{transform:scale(.72);opacity:0}60%{transform:scale(1.08);opacity:1}100%{transform:scale(1);opacity:1}}
@keyframes sbArrowImpact{0%{opacity:1;r:4}100%{opacity:0;r:34}}
`;

  /** The whole cosmetic stylesheet, as a string. Pure — same input, same
      bytes — so tests can assert on it without a browser. */
  function buildStylesheet() {
    const out = ["/* generated by public/js/cosmetics.js — do not hand-edit */"];
    const animatedSelectors = [];
    const extraKeyframes = new Map();

    out.push(SHARED_BASE);
    for (const b of BOMBS) {
      out.push(bombRules(b));
      if (b.render.anim) animatedSelectors.push(`.bombskin-${b.key} .bomb-body`, `.mini-bomb.bs-${b.key}`);
      if (b.render.overlay) animatedSelectors.push(`.bombskin-${b.key} .bomb-body::after`, `.mini-bomb.bs-${b.key}::after`);
    }
    for (const g of BACKGROUNDS) {
      out.push(backgroundRules(g));
      if (g.render.anim) animatedSelectors.push(`.pcbg-${g.key}`);
      if (g.render.after && g.render.after.anim) animatedSelectors.push(`.pcbg-${g.key}::before`);
      if (g.render.keyframes) for (const [n, body] of Object.entries(g.render.keyframes)) extraKeyframes.set(n, body);
    }
    /* Preview arrows are their own self-contained SVGs, so they need the
       layout the arena arrow gets from .pass-arrow-svg — but NOT that
       class, which carries the arena's absolute positioning. */
    out.push(".arrow-preview{display:block;overflow:visible;max-width:100%}");
    for (const a of ARROWS) {
      out.push(arrowRules(a));
      if (a.render.anim) animatedSelectors.push(`.arrowskin-${a.key} .pass-arrow-body`);
    }

    out.push(KEYFRAMES);
    for (const [n, body] of extraKeyframes) out.push(`@keyframes ${n}{${body}}`);

    /* ---- reduced motion ----
       Generated from the same list that generated the animations, so it is
       impossible for one of these cosmetics to ship without a still
       fallback. style.css already covers the arena's .pass-arrow-flow and
       .pass-arrow-pulse; the shop preview's copies of them are added here
       because that surface did not exist before. */
    animatedSelectors.push(".arrow-preview .pass-arrow-flow", ".arrow-preview .pass-arrow-pulse");
    out.push("@media(prefers-reduced-motion:reduce){" + animatedSelectors.join(",") + "{animation:none !important;transform:none !important}}");
    return out.join("\n");
  }

  /* =====================================================================
     ARROW GEOMETRY
     Authored in LOCAL space — t runs 0 (tail) → len (tip), s runs across
     the shaft — and mapped into the arena at the end. That is what lets a
     20-silhouette catalog exist without 20 copies of the vector maths, and
     it is why a preview and the live arrow are guaranteed identical: they
     call this same function with different endpoints.
     ===================================================================== */
  const ARROW_GEOM = {
    standard: { head: 1, headW: 1, shaft: 1, tail: .38, style: "taper" },
    rounded:  { head: .95, headW: 1.05, shaft: 1.15, tail: .8, style: "taper", round: true },
    sharp:    { head: 1.35, headW: .84, shaft: .82, tail: .22, style: "taper" },
    thick:    { head: 1.05, headW: 1.28, shaft: 1.7, tail: .82, style: "taper" },
    thin:     { head: .92, headW: .74, shaft: .5, tail: .3, style: "taper" },
    compact:  { head: 1.2, headW: 1.2, shaft: 1.25, tail: .9, style: "taper", maxLen: .58 },
    long:     { head: .82, headW: .84, shaft: .66, tail: .18, style: "taper" },
    chevron:  { head: 2.1, headW: 1.5, shaft: 1, tail: .5, style: "chevron" },
    dchevron: { head: 1.7, headW: 1.3, shaft: 1, tail: .5, style: "dchevron" },
    curved:   { head: 1, headW: 1.02, shaft: 1.05, tail: .42, style: "curve" },
    pixel:    { head: 1.05, headW: 1.15, shaft: 1.1, tail: 1, style: "pixel" },
    wand:     { head: .85, headW: 1, shaft: .55, tail: 1, style: "wand" },
    rocket:   { head: 1.1, headW: .95, shaft: 1.35, tail: .75, style: "rocket", accent: "fins" },
    sword:    { head: 1.3, headW: .8, shaft: .95, tail: 1, style: "sword", accent: "guard" },
    bolt:     { head: 1.1, headW: 1.18, shaft: 1, tail: .4, style: "bolt" },
    feather:  { head: 1, headW: 1, shaft: .9, tail: .45, style: "taper", accent: "fletch" },
    wing:     { head: 1.05, headW: 1, shaft: 1, tail: .45, style: "taper", accent: "wings" },
    crown:    { head: 1.05, headW: 1, shaft: 1, tail: .45, style: "taper", accent: "crown" },
    dragon:   { head: 1.35, headW: 1.22, shaft: 1, tail: .5, style: "dragon", accent: "horns" },
    crystal:  { head: 1.22, headW: 1, shaft: 1, tail: .32, style: "crystal" }
  };

  /* The geometry for a registry arrow, or NULL for anything else — the
     classic arrow, the six original skins, an unknown key. game.js reads
     that null as "draw the outline you always drew", which is what keeps
     this whole addition off the path of every arrow that predates it. */
  function geomFor(key) {
    const a = ARROW_BY_KEY.get(key);
    if (!a) return null;
    return ARROW_GEOM[a.render && a.render.geom] || ARROW_GEOM.standard;
  }

  const n1 = v => (Math.round(v * 10) / 10);

  /**
   * Build every path an arrow needs, from tail (x1,y1) to tip (x2,y2).
   * Returns plain strings/numbers — no DOM, so it runs in Node under test.
   */
  function buildArrowPaths(x1, y1, x2, y2, opts) {
    opts = opts || {};
    const g = opts.geom || ARROW_GEOM.standard;
    const small = !!opts.small;
    const dx = x2 - x1, dy = y2 - y1;
    const full = Math.max(1, Math.hypot(dx, dy));
    const ux = dx / full, uy = dy / full, nx = -uy, ny = ux;
    /* `maxLen` is what makes "Stubby" stubby: the tail is pulled forward,
       the tip never moves, so the arrow still points at the same card. */
    const len = g.maxLen ? Math.max(34, full * g.maxLen) : full;
    const ox = x2 - ux * len, oy = y2 - uy * len;   // origin (tail) after clamping
    const pt = (t, s) => [ox + ux * t + nx * s, oy + uy * t + ny * s];
    const P = p => n1(p[0]) + "," + n1(p[1]);
    const poly = pts => "M " + pts.map(p => P(pt(p[0], p[1]))).join(" L ") + " Z";

    const scale = Math.min(1, len / 150), k = Math.max(.62, scale);
    const headLen = (small ? 20 : 28) * k * g.head;
    const headW = (small ? 12 : 16) * k * g.headW;
    const shaftW = (small ? 5.5 : 7) * k * g.shaft;
    const tailW = Math.max(1.4, shaftW * g.tail);
    const hb = Math.max(headLen * .5, len - headLen);   // where the head begins

    let body;
    switch (g.style) {
      case "chevron": {
        const th = shaftW * 2.2;
        body = poly([[len, 0], [hb, headW], [hb + th, headW], [len - th * 1.5, 0], [hb + th, -headW], [hb, -headW]]);
        break;
      }
      case "dchevron": {
        const th = shaftW * 1.9, gap = headLen * 1.35;
        const one = o => [[len - o, 0], [hb - o, headW], [hb - o + th, headW], [len - o - th * 1.5, 0], [hb - o + th, -headW], [hb - o, -headW]];
        body = poly(one(0)) + " " + poly(one(gap));
        break;
      }
      case "curve": {
        const bow = Math.min(len * .16, 34);
        const q = (t, s) => P(pt(t, s));
        body = "M " + q(0, tailW) +
          " Q " + q(len * .5, bow + shaftW) + " " + q(hb, shaftW) +
          " L " + q(hb, headW) + " L " + q(len, 0) + " L " + q(hb, -headW) + " L " + q(hb, -shaftW) +
          " Q " + q(len * .5, bow - shaftW) + " " + q(0, -tailW) + " Z";
        break;
      }
      case "pixel": {
        const steps = 4, st = headLen / steps;
        let d = poly([[0, shaftW], [hb, shaftW], [hb, -shaftW], [0, -shaftW]]);
        for (let i = 0; i < steps; i++) {
          const w = headW * (1 - i / steps);
          d += " " + poly([[hb + i * st, w], [hb + (i + 1) * st, w], [hb + (i + 1) * st, -w], [hb + i * st, -w]]);
        }
        body = d;
        break;
      }
      case "wand": {
        const cx = len - headLen * .55, r = headW * 1.15, ir = r * .44;
        const pts = [];
        for (let i = 0; i < 10; i++) {
          const ang = -Math.PI / 2 + i * Math.PI / 5, rad = i % 2 ? ir : r;
          pts.push([cx + Math.sin(ang + Math.PI / 2) * rad * 0 + Math.cos(ang) * rad, Math.sin(ang) * rad]);
        }
        body = poly([[0, tailW], [hb, tailW], [hb, -tailW], [0, -tailW]]) + " " + poly(pts);
        break;
      }
      case "rocket": {
        const nose = headLen;
        body = poly([[0, shaftW], [len - nose, shaftW], [len, 0], [len - nose, -shaftW], [0, -shaftW]]);
        break;
      }
      case "sword": {
        body = poly([[0, tailW], [hb, shaftW], [hb, headW * .62], [len, 0], [hb, -headW * .62], [hb, -shaftW], [0, -tailW]]);
        break;
      }
      case "bolt": {
        /* Walked as a perimeter: tip → back along the TOP edge (which
           zigzags) → tail → forward along the BOTTOM edge (which zigzags the
           other way) → tip. Keeping the two edges on their own sides of the
           axis is what stops it self-intersecting into a knot. */
        const W = headW;
        body = poly([
          [len, 0],
          [hb, W], [hb * .92, W * .2], [hb * .5, W * 1.05], [hb * .42, W * .18], [0, W * .72],
          [hb * .3, -W * .1], [hb * .24, -W * .92], [hb * .72, -W * .12], [hb, -W]
        ]);
        break;
      }
      case "dragon": {
        body = poly([
          [0, tailW], [hb * .6, shaftW], [hb, shaftW * 1.25], [hb, headW], [hb + headLen * .45, headW * .55],
          [len, headW * .12], [hb + headLen * .5, -headW * .1], [len * .995, -headW * .5], [hb + headLen * .35, -headW * .78],
          [hb, -headW], [hb, -shaftW * 1.25], [hb * .6, -shaftW], [0, -tailW]
        ]);
        break;
      }
      case "crystal": {
        body = poly([
          [0, tailW], [hb * .45, shaftW * 1.15], [hb, shaftW], [hb, headW], [hb + headLen * .45, headW * .5],
          [len, 0], [hb + headLen * .45, -headW * .5], [hb, -headW], [hb, -shaftW], [hb * .45, -shaftW * 1.15], [0, -tailW]
        ]);
        break;
      }
      default: {
        if (g.round) {
          const q = (t, s) => P(pt(t, s));
          body = "M " + q(tailW, tailW) +
            " L " + q(hb, shaftW) + " L " + q(hb, headW) + " L " + q(len, 0) +
            " L " + q(hb, -headW) + " L " + q(hb, -shaftW) + " L " + q(tailW, -tailW) +
            " A " + n1(tailW) + " " + n1(tailW) + " 0 0 1 " + q(tailW, tailW) + " Z";
        } else {
          body = poly([[0, tailW], [hb, shaftW], [hb, headW], [len, 0], [hb, -headW], [hb, -shaftW], [0, -tailW]]);
        }
      }
    }

    /* ---- accents ----
       Wings, a crown, rocket fins, a crossguard, dragon horns, fletching.
       These used to be a second, separately coloured path; they are now
       appended to the BODY path instead, because the arena arrow is one
       <path> per target and adding elements to it would mean rewriting the
       Everyone-Spells fan's slot management. Folding them in keeps every
       silhouette intact at the cost of a second colour — and a silhouette
       is the part a player actually reads. */
    let accent = "";
    switch (g.accent) {
      case "wings": {
        /* Swept back from the shoulder of the head, long enough to read as a
           wing rather than a burr. Mirrored, so the arrow stays symmetrical
           whichever way it is pointing. */
        const wSpan = Math.max(headLen * 2.2, len * .22), wSpread = headW * 2.4;
        accent = poly([[hb, shaftW], [hb - wSpan, wSpread], [hb - wSpan * .45, wSpread * .38], [hb - headLen * .1, shaftW * 1.4]]) + " " +
          poly([[hb, -shaftW], [hb - wSpan, -wSpread], [hb - wSpan * .45, -wSpread * .38], [hb - headLen * .1, -shaftW * 1.4]]);
        break;
      }
      case "crown": {
        /* NEGATIVE s is the side away from the viewer's "down": the local
           normal (nx,ny) points to +y for a rightward arrow, so a crown that
           should sit ON TOP of the shaft is built at negative s. Getting this
           backwards is what made the first pass look like a dropped fin. */
        const span = Math.max(headLen * 1.6, len * .2), cb = hb - span * .9;
        const base = -shaftW * 1.05, h = -headW * 1.5;
        accent = poly([[cb, base], [cb, base + h * .5], [cb + span * .2, base + h * .14],
          [cb + span * .5, base + h], [cb + span * .8, base + h * .14],
          [cb + span, base + h * .55], [cb + span, base]]);
        break;
      }
      case "fins":
        accent = poly([[0, shaftW], [headLen * .5, shaftW * 2.4], [headLen * .75, shaftW]]) + " " +
          poly([[0, -shaftW], [headLen * .5, -shaftW * 2.4], [headLen * .75, -shaftW]]);
        break;
      case "guard": {
        const gb = hb - shaftW * 1.2;
        accent = poly([[gb, headW * 1.15], [gb + shaftW * 1.6, headW * 1.15], [gb + shaftW * 1.6, -headW * 1.15], [gb, -headW * 1.15]]) + " " +
          poly([[0, tailW * 1.9], [tailW * 2.4, tailW * 1.9], [tailW * 2.4, -tailW * 1.9], [0, -tailW * 1.9]]);
        break;
      }
      case "fletch":
        accent = poly([[0, tailW], [headLen * .75, shaftW * 2.1], [headLen * .95, shaftW * .6], [headLen * .3, tailW * .4]]) + " " +
          poly([[0, -tailW], [headLen * .75, -shaftW * 2.1], [headLen * .95, -shaftW * .6], [headLen * .3, -tailW * .4]]);
        break;
      case "horns":
        accent = poly([[hb, headW * .85], [hb - headLen * .55, headW * 1.85], [hb + headLen * .12, headW * .4]]) + " " +
          poly([[hb - headLen * .3, -headW * .85], [hb - headLen * .95, -headW * 1.7], [hb - headLen * .18, -headW * .35]]);
        break;
    }

    /* The energy dashes and the landing ping — the two decorations the
       arena arrow already has elements for. */
    const flowA = pt(Math.min(8, len * .1), 0), flowB = pt(hb, 0);

    return {
      body: accent ? body + " " + accent : body,
      flow: { x1: n1(flowA[0]), y1: n1(flowA[1]), x2: n1(flowB[0]), y2: n1(flowB[1]) },
      pulse: { x: n1(x2), y: n1(y2) },
      len: n1(len)
    };
  }

  /* =====================================================================
     BROWSER RENDERING
     Every function below is a no-op in Node. The server never renders.
     ===================================================================== */
  const hasDom = typeof document !== "undefined";
  const SVG_NS = "http://www.w3.org/2000/svg";
  let gradSeq = 0;

  /** Inject the generated stylesheet exactly once. */
  function ensureStyles() {
    if (!hasDom) return false;
    if (document.getElementById("sbCosmeticCss")) return true;
    const el = document.createElement("style");
    el.id = "sbCosmeticCss";
    el.textContent = buildStylesheet();
    (document.head || document.documentElement).appendChild(el);
    return true;
  }

  /** Gradient stop list for a fill spec — hard stops give stripes and
      checks without a second element or a pattern def. */
  function gradStops(fill) {
    if (!fill || typeof fill === "string") return null;
    const from = fill.from, to = fill.to;
    if (fill.stripes || fill.checker) {
      const n = fill.checker ? 12 : 8, out = [];
      for (let i = 0; i < n; i++) {
        const a = i / n, b = (i + 1) / n, c = i % 2 ? to : from;
        out.push({ o: a, c }, { o: b, c });
      }
      return out;
    }
    if (fill.rainbow) {
      const band = ["#ff4d6d", "#ffb703", "#3ddc97", "#4cc9f0", "#7c5cff", "#ff8fab"];
      return band.map((c, i) => ({ o: i / (band.length - 1), c }));
    }
    if (fill.hard) return [{ o: 0, c: from }, { o: .5, c: from }, { o: .5, c: to }, { o: 1, c: to }];
    return [{ o: 0, c: from }, { o: 1, c: to }];
  }

  function setStops(gradEl, stops) {
    while (gradEl.firstChild) gradEl.removeChild(gradEl.firstChild);
    for (const s of stops) {
      const st = document.createElementNS(SVG_NS, "stop");
      st.setAttribute("offset", String(s.o));
      st.setAttribute("stop-color", s.c);
      gradEl.appendChild(st);
    }
  }

  /* ---- per-skin gradients in the arena ----
     The Everyone-Spells fan shares ONE radial gradient centred on the bomb,
     which game.js re-aims every frame. A gradient-filled skin therefore
     cannot carry its own geometry — so it ships its own <radialGradient>
     with its own STOPS into the same <defs>, and syncArrowGradients() copies
     the live geometry onto it. That keeps a gradient arrow's tail→tip fade
     correct for every arrow in the fan without the skin knowing where any of
     them are. */
  function ensureArrowDefs(svgEl) {
    if (!hasDom || !svgEl) return false;
    let defs = svgEl.querySelector("defs");
    if (!defs) { defs = document.createElementNS(SVG_NS, "defs"); svgEl.insertBefore(defs, svgEl.firstChild); }
    for (const a of ARROWS) {
      const stops = gradStops(a.render.fill);
      if (!stops) continue;
      const id = "sbArrowGrad-" + a.key;
      // Looked up by the data attribute rather than by id: it avoids
      // CSS.escape (not present everywhere this file is exercised) and it is
      // the same selector syncArrowGradients uses.
      if (svgEl.querySelector('[data-sb-arrow-grad="' + a.key + '"]')) continue;
      const g = document.createElementNS(SVG_NS, "radialGradient");
      g.setAttribute("id", id);
      g.setAttribute("gradientUnits", "userSpaceOnUse");
      g.dataset.sbArrowGrad = a.key;
      setStops(g, stops);
      defs.appendChild(g);
    }
    return true;
  }

  /** Copy the live fan geometry from the house gradient onto every skin
      gradient. `offsets` are the same pushed-out stop offsets game.js
      computes so the fade starts at the tail rather than inside the bomb. */
  function syncArrowGradients(svgEl, cx, cy, r, offsets) {
    if (!hasDom || !svgEl) return;
    for (const g of svgEl.querySelectorAll("[data-sb-arrow-grad]")) {
      g.setAttribute("cx", cx); g.setAttribute("cy", cy); g.setAttribute("r", r);
      const stops = g.querySelectorAll("stop");
      /* A skin's stop list is its own (a checker has 24 of them), so the
         house offsets are stretched across however many it has rather than
         applied one-for-one. */
      stops.forEach((st, i) => {
        const base = stops.length > 1 ? i / (stops.length - 1) : 0;
        st.setAttribute("offset", (offsets.t0 + (1 - offsets.t0) * base).toFixed(3));
      });
    }
  }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  /**
   * A self-contained arrow preview, as an HTML string. Same path builder as
   * the arena and the same three elements the arena arrow has, so what a
   * shop card shows is what actually flies across the arena.
   */
  function arrowPreviewMarkup(key, opts) {
    opts = opts || {};
    const w = opts.w || 132, h = opts.h || 44;
    const skin = resolveArrow(key);
    if (!skin) return "";      // a pre-existing arrow — style.css owns that one
    const r = skin.render || {};
    const pad = opts.pad === undefined ? 12 : opts.pad;
    const paths = buildArrowPaths(pad, h / 2, w - pad, h / 2, { geom: geomFor(skin.key), small: w < 110 });
    const stops = gradStops(r.fill);
    /* Its own gradient id per instance: two previews of the same skin can sit
       on one page (a shop card and the detail panel), and a shared id would
       let whichever rendered last own both. */
    const uid = "sbar" + (++gradSeq);
    let defs = "", fillAttr = "";
    if (stops) {
      defs = `<linearGradient id="${uid}" gradientUnits="userSpaceOnUse" x1="${pad}" y1="0" x2="${w - pad}" y2="0">` +
        stops.map(st => `<stop offset="${st.o}" stop-color="${esc(st.c)}"></stop>`).join("") + "</linearGradient>";
      /* An INLINE STYLE, not a fill attribute. The generated rule for this
         skin says `fill:url(#sbArrowGrad-KEY)`, which points at the copy
         living in the arena's <defs> — a reference that resolves to nothing
         inside a standalone preview, leaving the arrow unpainted. A
         presentation attribute loses to any stylesheet rule; an inline
         style wins, which is what makes the preview show its own gradient. */
      fillAttr = ` style="fill:url(#${uid})"`;
    }
    /* NOT .pass-arrow-svg: that class is the ARENA arrow's positioning
       (position:absolute; inset:0; width/height:100%). A preview wearing it
       stretches to fill its container and stacks on its neighbours. */
    return `<svg class="arrow-preview arrowskin-${esc(skin.key)} ${esc(opts.className || "")}" ` +
      `viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid meet" ` +
      `role="img" aria-label="${esc(skin.name || "Arrow")} preview" focusable="false">` +
      (defs ? `<defs>${defs}</defs>` : "") +
      `<path class="pass-arrow-body" d="${paths.body}"${fillAttr}></path>` +
      `<line class="pass-arrow-flow" x1="${paths.flow.x1}" y1="${paths.flow.y1}" x2="${paths.flow.x2}" y2="${paths.flow.y2}"></line>` +
      `<circle class="pass-arrow-pulse" cx="${paths.pulse.x}" cy="${paths.pulse.y}" r="4"></circle>` +
      "</svg>";
  }

  /** A bomb swatch, with its fuse, as an HTML string. */
  function bombMarkup(key, opts) {
    opts = opts || {};
    const b = BOMB_BY_KEY.get(key);
    const k = b ? b.key : null;
    const size = opts.size ? ` style="width:${opts.size}px;height:${opts.size}px"` : "";
    return `<span class="live-bomb${k ? " lb-" + esc(k) : ""}"><i class="live-fuse"></i>` +
      `<span class="mini-bomb${k ? " bs-" + esc(k) : ""}"${size}></span></span>`;
  }

  /** A background swatch as an HTML string. */
  function backgroundMarkup(key, opts) {
    opts = opts || {};
    const g = BG_BY_KEY.get(key);
    const style = opts.style ? ` style="${esc(opts.style)}"` : "";
    return `<span class="bg-swatch${g ? " pcbg-" + esc(g.key) : ""}"${style}></span>`;
  }

  const API = {
    COLLECTIONS, COLLECTION_BY_ID,
    BOMBS, ARROWS, BACKGROUNDS, ALL,
    DEFAULT_BOMB, DEFAULT_ARROW, DEFAULT_BACKGROUND,
    get, collection,
    bombKeys, arrowKeys, backgroundKeys,
    isBombKey, isArrowKey, isBackgroundKey,
    bombByKey, arrowByKey, backgroundByKey, resolveArrow,
    ARROW_GEOM, geomFor, buildArrowPaths, gradStops,
    buildStylesheet, ensureStyles, needsScrim, luminance, SCRIM_THRESHOLD,
    /* the pop grade, exported so a test can assert the floor rather than
       eyeball forty-eight swatches */
    popColor, popArt, POP_FLOOR,
    ensureArrowDefs, syncArrowGradients,
    arrowPreviewMarkup, bombMarkup, backgroundMarkup,
    /* colour helpers, exported because the reward/chest UIs tint by rarity */
    mix, tint, shade, rgba
  };

  if (typeof module === "object" && module.exports) module.exports = API;
  else { /** @type {any} */ (root).SBCosmetics = API; ensureStyles(); }

})(typeof globalThis !== "undefined" ? globalThis : this);
