"use strict";
/* =====================================================================
   SPELLBOMB — COSMETIC REGISTRY + RENDERER (single source of truth)

   WHY THIS FILE LIVES IN public/js/ AND NOT lib/
   Same reason as avatars.js: both halves of the app need it. The server
   needs rarity/pool/weight to build the economy and to validate an equip;
   the browser needs the art to draw the thing. The client has no bundler,
   so the only way to have ONE copy is a file that is both a CommonJS
   module and a classic <script>.

   WHAT IS HERE
     · COLLECTIONS — themed sets that span bombs, arrows and backgrounds
     · normalisation of the three data tables (cosmetics-bombs.js,
       cosmetics-arrows.js, cosmetics-backgrounds.js) into one shape
     · THE STYLESHEET. Every .bombskin-*, .mini-bomb.bs-*, .pcbg-* and
       .arrowskin-* rule in the game is GENERATED from the art specs by
       buildStylesheet() and injected once. No cosmetic CSS is hand-written
       in style.css any more, which is what makes "every animated skin has
       a reduced-motion fallback" a structural guarantee rather than a
       review checklist — the reduced-motion block is generated from the
       same data that generated the animations.
     · the arrow path builder, shared by the live arena arrow and every
       preview, so a preview cannot drift from the real thing.

   THE ARROW IS LOCAL-ONLY. Read this before touching anything arrow
   shaped: the equipped arrow is a PERSONAL, per-device, point-of-view
   cosmetic. It is rendered from the local authenticated profile and from
   nothing else — never from room state, never from the bomb holder, never
   from a spectated player. The server persists YOUR arrow for YOU and
   never ships it to anybody else. game.js routes every arrow render
   through applyLocalArrowSkin(); there is exactly one call site that may
   set an .arrowskin-* class on the arena arrow.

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
    if (type === "arrow") return !!(art.anim || art.motes || art.tip || art.ring || art.flow || art.entrance);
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
     free collection percentage. */
  const DEFAULT_BOMB = "classic";
  const DEFAULT_ARROW = "classic";
  const DEFAULT_BACKGROUND = "none";

  /* The house arrow. Rendered whenever a profile has nothing equipped and
     whenever an equipped key cannot be resolved — the documented safe
     fallback for a missing asset. */
  const CLASSIC_ARROW = {
    id: null, key: DEFAULT_ARROW, name: "Classic Arrow", type: "arrow",
    render: { geom: "standard", fill: { from: "rgba(255,183,3,.12)", to: "#ff4d6d" },
      stroke: { color: "rgba(255,255,255,.45)", width: 1.6 },
      glow: { color: "rgba(255,183,3,.85)", r: "12px" }, flow: "rgba(255,255,255,.9)", pulse: "#ffd166" }
  };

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

  /** Resolve an arrow key to something renderable. ALWAYS returns a spec —
      an unknown, missing or forged key lands on the classic arrow. */
  function resolveArrow(key) { return ARROW_BY_KEY.get(key) || CLASSIC_ARROW; }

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
    ]
  };

  const BOMB_OVERLAY = {
    orbit: o => ({ decl: `background:radial-gradient(circle at 50% 5%,${o.color} 0 5%,transparent 6%),radial-gradient(circle at 89% 66%,${o.color} 0 4%,transparent 5%),radial-gradient(circle at 12% 71%,${o.color} 0 3.4%,transparent 4.4%)`, anim: `sbBombSpin ${o.dur || "6s"} linear infinite` }),
    sweep: o => ({ decl: `background:linear-gradient(104deg,transparent 38%,${o.color} 50%,transparent 62%)`, anim: `sbBombSweep ${o.dur || "4s"} ease-in-out infinite` }),
    liquid: o => ({ decl: `background:radial-gradient(120% 58% at 50% 80%,${o.color},transparent 62%)`, anim: `sbBombWave ${o.dur || "5s"} ease-in-out infinite alternate` }),
    ring: o => ({ decl: `inset:9%;border:2px solid ${o.color};border-radius:50%;background:none`, anim: `sbBombRing ${o.dur || "4s"} ease-out infinite` }),
    crackglow: o => ({ decl: `background:linear-gradient(24deg,transparent 47.4%,${o.color} 48.2%,transparent 49.2%),linear-gradient(-64deg,transparent 55.4%,${o.color} 56.2%,transparent 57.2%)`, anim: `sbBombGlowPulse ${o.dur || "3s"} ease-in-out infinite alternate` }),
    sparkle: o => ({ decl: `background:radial-gradient(circle at 22% 24%,${o.color} 0 3%,transparent 4%),radial-gradient(circle at 74% 62%,${o.color} 0 2.4%,transparent 3.4%),radial-gradient(circle at 52% 86%,${o.color} 0 2%,transparent 3%)`, anim: `sbBombTwinkle ${o.dur || "3.4s"} ease-in-out infinite` })
  };

  const BOMB_ANIM = {
    hue: d => `sbBombHue ${d || "6s"} linear infinite`,
    breathe: d => `sbBombBreathe ${d || "2.6s"} ease-in-out infinite alternate`,
    flicker: d => `sbBombFlicker ${d || "2s"} steps(1,end) infinite`,
    drift: d => `sbBombDrift ${d || "8s"} linear infinite`
  };

  function bombLayers(a) {
    const light = a.light || tint(a.base, .55);
    const deep = a.deep || shade(a.base, .62);
    const layers = [
      /* specular highlight, then a rim shade, then the pattern, then the
         lit sphere. Every stop is a PERCENTAGE, so the identical rule
         paints a 44px swatch and a 146px arena bomb without a second
         breakpoint or a stretched pixel anywhere. */
      { image: "radial-gradient(circle at 30% 23%,rgba(255,255,255,.62) 0 4%,rgba(255,255,255,.2) 10%,rgba(255,255,255,0) 22%)", size: "100% 100%" },
      { image: "radial-gradient(circle at 62% 86%,rgba(255,255,255,.16),rgba(255,255,255,0) 28%)", size: "100% 100%" },
      { image: "radial-gradient(circle at 50% 50%,rgba(0,0,0,0) 54%,rgba(0,0,0,.42) 100%)", size: "100% 100%" }
    ];
    if (a.pattern && BOMB_PATTERN[a.pattern.type]) layers.push(...BOMB_PATTERN[a.pattern.type](a.pattern));
    layers.push({ image: `radial-gradient(circle at 34% 30%,${light} 0%,${a.base} 46%,${deep} 100%)`, size: "100% 100%" });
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

  function bombRules(b) {
    const a = b.render;
    const sel = `.bombskin-${b.key} .bomb-body,.mini-bomb.bs-${b.key}`;
    const deep = a.deep || shade(a.base, .62);
    const edge = a.edge || shade(a.base, .78);
    const decls = [layerCss(bombLayers(a), deep), `border-color:${edge}`];
    if (a.glow) decls.push(`box-shadow:0 0 18px ${a.glow}`);
    if (a.anim && BOMB_ANIM[a.anim.kind]) decls.push(`animation:${BOMB_ANIM[a.anim.kind](a.anim.dur)}`);
    if (a.overlay) decls.push("position:relative");
    let css = `${sel}{${decls.join(";")}}\n`;
    css += `.bombskin-${b.key} .bomb-cap{background:${a.cap || shade(a.base, .5)};border-color:${a.capEdge || shade(a.base, .78)}}\n`;
    if (a.fuse) css += `.bombskin-${b.key} .fuse-line,.live-bomb.lb-${b.key} .live-fuse{background:${a.fuse}}\n`;
    if (a.overlay && BOMB_OVERLAY[a.overlay.type]) {
      const o = BOMB_OVERLAY[a.overlay.type](a.overlay);
      css += `.bombskin-${b.key} .bomb-body::after,.mini-bomb.bs-${b.key}::after{content:"";position:absolute;inset:0;border-radius:50%;pointer-events:none;${o.decl};animation:${o.anim}}\n`;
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
  function needsScrim(g) {
    const c = (g.render && g.render.color) || "#161029";
    return /^#/.test(c) && luminance(c) > SCRIM_THRESHOLD;
  }

  function backgroundRules(b) {
    const a = b.render;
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

  /* ---- arrows ----
     One custom-property block per skin. Every arrow element in the game
     reads those properties from the SHARED rules below, so a new arrow
     costs one line of CSS no matter how layered it looks. */
  const ARROW_ANIM = {
    glow: "sbArrowGlow 1.9s ease-in-out infinite",
    throb: "sbArrowThrob 1.6s ease-in-out infinite",
    flicker: "sbArrowFlicker 1.5s steps(1,end) infinite",
    shimmer: "sbArrowShimmer 2.4s ease-in-out infinite",
    dash: "sbArrowDash 1.1s linear infinite"
  };

  function arrowRules(a) {
    const r = a.render, v = [];
    const solid = typeof r.fill === "string" ? r.fill : (r.fill && r.fill.to) || "#ffb703";
    /* --ar-grad is set by the HOST element only when this skin actually has
       a gradient (applyArrowSkinTo / the preview builder). Falling back to
       the solid colour here means a skin can never render as "no fill". */
    v.push(`--ar-fill:${typeof r.fill === "string" ? solid : `var(--ar-grad,${solid})`}`);
    v.push(`--ar-stroke:${r.stroke ? (r.stroke.rainbow ? "var(--ar-grad-stroke," + r.stroke.color + ")" : r.stroke.color) : "rgba(255,255,255,.35)"}`);
    v.push(`--ar-stroke-w:${r.stroke ? r.stroke.width : 1.4}`);
    if (r.stroke && r.stroke.dash) v.push(`--ar-dash:${r.stroke.dash}`);
    if (r.glow) { v.push(`--ar-glow:${r.glow.color}`); v.push(`--ar-glow-r:${r.glow.r}`); }
    if (r.flow) { v.push(`--ar-flow:${r.flow}`); v.push("--ar-flow-o:.85"); }
    if (r.pulse) v.push(`--ar-pulse:${r.pulse}`);
    if (r.trail) { v.push(`--ar-trail:${r.trail.color}`); v.push(`--ar-trail-o:${r.trail.opacity}`); }
    if (r.motes) { v.push(`--ar-mote:${r.motes.color}`); v.push("--ar-mote-o:.9"); }
    if (r.tip) { v.push(`--ar-tip:${r.tip.color}`); v.push("--ar-tip-o:.95"); }
    if (r.accent) { v.push(`--ar-accent:${r.accent}`); v.push("--ar-accent-o:1"); }
    if (r.ring) { v.push(`--ar-ring:${(r.glow && r.glow.color) || solid}`); v.push("--ar-ring-o:.8"); }
    if (r.anim && ARROW_ANIM[r.anim]) v.push(`--ar-anim:${ARROW_ANIM[r.anim]}`);
    return `.arrowskin-${a.key}{${v.join(";")}}\n`;
  }

  /* Shared arrow rules — the ONLY place arrow parts are styled. Everything
     is driven by the custom properties above, and everything that moves is
     switched off wholesale in the reduced-motion block at the bottom. */
  /* Base rules for the markup the helpers below emit. These live here, not
     in style.css, so bombMarkup()/backgroundMarkup() are self-sufficient
     ANYWHERE they are used — the reward reveal, the vault, the equip menu, a
     test harness. They used to depend on .si-preview supplying the layout,
     which meant the identical markup rendered as a 2px sliver the moment it
     appeared outside a shop card. */
  const SHARED_BASE = `
.live-bomb{position:relative;display:inline-block;line-height:0}
.live-bomb>.mini-bomb{display:block}
.live-bomb>.live-fuse{position:absolute;top:-9px;left:50%;width:2px;height:10px;background:#c9b28a;transform:translateX(-50%)}
.bg-swatch{display:block}
`;

  const ARROW_SHARED = `
.arrow-preview{display:block;overflow:visible;max-width:100%}
.pass-arrow-body{fill:var(--ar-fill,#ffb703);stroke:var(--ar-stroke,rgba(255,255,255,.45));stroke-width:var(--ar-stroke-w,1.6);stroke-dasharray:var(--ar-dash,none);stroke-linejoin:round;stroke-linecap:round;filter:drop-shadow(0 0 var(--ar-glow-r,12px) var(--ar-glow,rgba(255,183,3,.85))) drop-shadow(0 3px 6px rgba(0,0,0,.45));animation:var(--ar-anim,none);transform-box:fill-box;transform-origin:50% 50%}
.pass-arrow-flow{stroke:var(--ar-flow,rgba(255,255,255,.9));stroke-width:3.4;stroke-linecap:round;stroke-dasharray:5 17;opacity:var(--ar-flow-o,0);animation:sbArrowFlow .6s linear infinite}
.pass-arrow-pulse{fill:none;stroke:var(--ar-pulse,#ffd166);stroke-width:3;opacity:0;animation:sbArrowPing 1.3s ease-out infinite}
.pass-arrow-trail{fill:var(--ar-trail,#fff);opacity:var(--ar-trail-o,0);filter:blur(2.5px)}
.pass-arrow-accent{fill:var(--ar-accent,#fff);opacity:var(--ar-accent-o,0);stroke:none}
.pass-arrow-mote{fill:var(--ar-mote,#fff);opacity:var(--ar-mote-o,0);animation:sbArrowMote 2.1s ease-in-out infinite}
.pass-arrow-mote:nth-of-type(2){animation-delay:-.7s}
.pass-arrow-mote:nth-of-type(3){animation-delay:-1.4s}
.pass-arrow-tip{fill:var(--ar-tip,#fff);opacity:var(--ar-tip-o,0);animation:sbArrowTip 1.4s ease-in-out infinite}
.pass-arrow-ring{fill:none;stroke:var(--ar-ring,#c084fc);stroke-width:2.2;opacity:var(--ar-ring-o,0);animation:sbArrowRingSpin 3.4s linear infinite;transform-box:fill-box;transform-origin:50% 50%}
.pass-arrow-svg.entering .pass-arrow-body{animation:sbArrowEnter .55s cubic-bezier(.2,1.3,.3,1) 1}
.pass-arrow-svg.impact .pass-arrow-pulse{animation:sbArrowImpact .5s ease-out 1}
`;

  const KEYFRAMES = `
@keyframes sbBombHue{to{filter:hue-rotate(360deg)}}
@keyframes sbBombBreathe{from{filter:brightness(1)}to{filter:brightness(1.22)}}
@keyframes sbBombFlicker{0%,100%{filter:brightness(1)}42%{filter:brightness(1.16)}46%{filter:brightness(.9)}70%{filter:brightness(1.08)}}
@keyframes sbBombDrift{to{background-position:0 0,0 0,0 0,120% 0,0 0}}
@keyframes sbBombSpin{to{transform:rotate(360deg)}}
@keyframes sbBombSweep{0%{transform:translateX(-46%)}100%{transform:translateX(46%)}}
@keyframes sbBombWave{from{transform:translateY(5%)}to{transform:translateY(-6%)}}
@keyframes sbBombRing{0%{transform:scale(.9);opacity:.9}70%{transform:scale(1.14);opacity:0}100%{transform:scale(1.14);opacity:0}}
@keyframes sbBombGlowPulse{from{opacity:.45}to{opacity:1}}
@keyframes sbBombTwinkle{0%,100%{opacity:.35}50%{opacity:1}}
@keyframes sbBgSpin{to{transform:rotate(360deg)}}
@keyframes sbBgSweep{0%{transform:translateX(-38%)}50%{transform:translateX(38%)}100%{transform:translateX(-38%)}}
@keyframes sbBgFloat{from{transform:translateY(3%)}to{transform:translateY(-4%)}}
@keyframes sbBgFlash{0%,88%{opacity:0}90%{opacity:.55}92%{opacity:.1}94%{opacity:.4}100%{opacity:0}}
@keyframes sbArrowFlow{to{stroke-dashoffset:-22}}
@keyframes sbArrowPing{0%{opacity:.85;r:5}70%{opacity:0;r:26}100%{opacity:0;r:26}}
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
    out.push(ARROW_SHARED);
    for (const a of ARROWS) out.push(arrowRules(a));
    /* The house arrow gets the same treatment so "nothing equipped" is a
       real skin with a real rule rather than an accidental default. */
    out.push(arrowRules(/** @type {any} */ (CLASSIC_ARROW)));

    out.push(KEYFRAMES);
    for (const [n, body] of extraKeyframes) out.push(`@keyframes ${n}{${body}}`);

    /* ---- reduced motion ----
       Generated from the same list that generated the animations, so it is
       impossible for an animated cosmetic to ship without a still fallback.
       Arrow parts are covered wholesale: every moving piece of an arrow
       lives inside .pass-arrow-svg or an .arrow-preview. */
    animatedSelectors.push(
      ".pass-arrow-svg .pass-arrow-body", ".pass-arrow-svg .pass-arrow-flow", ".pass-arrow-svg .pass-arrow-pulse",
      ".pass-arrow-svg .pass-arrow-mote", ".pass-arrow-svg .pass-arrow-tip", ".pass-arrow-svg .pass-arrow-ring",
      ".arrow-preview .pass-arrow-body", ".arrow-preview .pass-arrow-flow", ".arrow-preview .pass-arrow-pulse",
      ".arrow-preview .pass-arrow-mote", ".arrow-preview .pass-arrow-tip", ".arrow-preview .pass-arrow-ring"
    );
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

  function geomFor(key) {
    const a = ARROW_BY_KEY.get(key);
    const g = a && a.render && a.render.geom;
    return ARROW_GEOM[g] || ARROW_GEOM.standard;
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

    /* ---- accents: the second, separately coloured path ---- */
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

    /* ---- decorations ---- */
    const trailLen = Math.min(len * .45, 64);
    const trail = poly([[0, tailW * 1.35], [-trailLen, tailW * .25], [-trailLen, -tailW * .25], [0, -tailW * 1.35]]);
    const flowA = pt(Math.min(8, len * .1), 0), flowB = pt(hb, 0);
    const tipP = pt(len - headLen * .25, 0);
    const ringP = pt(len - headLen * .55, 0);
    /* Close enough to the shaft to read as coming OFF it. Further out and
       they look like unrelated specks floating in the arena. */
    const moteGap = Math.max(3.5, shaftW * .9);
    const motes = [[len * .32, shaftW + moteGap], [len * .56, -(shaftW + moteGap * 1.15)], [len * .78, shaftW + moteGap * .8]].map(m => pt(m[0], m[1]));
    const tailP = pt(0, 0);

    return {
      body, accent, trail,
      flow: { x1: n1(flowA[0]), y1: n1(flowA[1]), x2: n1(flowB[0]), y2: n1(flowB[1]) },
      tip: { x: n1(tipP[0]), y: n1(tipP[1]), r: n1(Math.max(2.5, headW * .34)) },
      ring: { x: n1(ringP[0]), y: n1(ringP[1]), r: n1(headW * 1.35) },
      pulse: { x: n1(x2), y: n1(y2) },
      motes: motes.map(m => ({ x: n1(m[0]), y: n1(m[1]), r: n1(Math.max(1.8, shaftW * .42)) })),
      tail: { x: n1(tailP[0]), y: n1(tailP[1]) },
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
    if (fill.hard) return [{ o: 0, c: from }, { o: .5, c: from }, { o: .5, c: to }, { o: 1, c: to }];
    return [{ o: 0, c: from }, { o: 1, c: to }];
  }

  const RAINBOW = ["#ff4d6d", "#ffb703", "#3ddc97", "#4cc9f0", "#7c5cff", "#ff8fab"];

  function setStops(gradEl, stops) {
    while (gradEl.firstChild) gradEl.removeChild(gradEl.firstChild);
    for (const s of stops) {
      const st = document.createElementNS(SVG_NS, "stop");
      st.setAttribute("offset", String(s.o));
      st.setAttribute("stop-color", s.c);
      gradEl.appendChild(st);
    }
  }

  /**
   * THE ONE FUNCTION that puts an arrow skin onto an element.
   *
   * `key` comes from the LOCAL profile and nowhere else — see the
   * local-only contract at the top of this file. Everything it writes is
   * registry-owned: a class built from a registry key, and gradient stops
   * built from registry colours.
   */
  function applyArrowSkinTo(svgEl, key, refs) {
    if (!svgEl) return DEFAULT_ARROW;
    const skin = resolveArrow(key);
    const resolved = skin.key;
    /* The arena calls this on every pass, every resize and inside a
       requestAnimationFrame retry loop. Re-writing an unchanged skin would
       rebuild the gradient stops several times a second for no visible
       difference, so the common case costs one string compare. */
    if (svgEl.dataset.arrowSkin === resolved) return resolved;
    for (const cls of Array.from(svgEl.classList)) if (cls.indexOf("arrowskin-") === 0) svgEl.classList.remove(cls);
    svgEl.classList.add("arrowskin-" + resolved);
    svgEl.dataset.arrowSkin = resolved;

    const r = skin.render || {};
    const stops = gradStops(r.fill);
    if (stops && refs && refs.grad) { setStops(refs.grad, stops); svgEl.style.setProperty("--ar-grad", "url(#" + refs.grad.id + ")"); }
    else svgEl.style.removeProperty("--ar-grad");
    if (r.stroke && r.stroke.rainbow && refs && refs.strokeGrad) {
      setStops(refs.strokeGrad, RAINBOW.map((c, i) => ({ o: i / (RAINBOW.length - 1), c })));
      svgEl.style.setProperty("--ar-grad-stroke", "url(#" + refs.strokeGrad.id + ")");
    } else svgEl.style.removeProperty("--ar-grad-stroke");
    return resolved;
  }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  /**
   * A self-contained arrow preview, as an HTML string. Same geometry code
   * as the arena, its own gradient defs, and no dependency on anything on
   * the page — so the shop card, the vault, the reward reveal and the
   * interactive Arrow Lab all show the identical arrow.
   */
  function arrowPreviewMarkup(key, opts) {
    opts = opts || {};
    const w = opts.w || 132, h = opts.h || 44;
    const skin = resolveArrow(key);
    const r = skin.render || {};
    const pad = opts.pad === undefined ? 12 : opts.pad;
    const paths = buildArrowPaths(pad, h / 2, w - pad, h / 2, { geom: geomFor(skin.key), small: w < 110 });
    const uid = "sbar" + (++gradSeq);
    const stops = gradStops(r.fill);
    let defs = "";
    if (stops) defs += `<linearGradient id="${uid}" gradientUnits="userSpaceOnUse" x1="${pad}" y1="0" x2="${w - pad}" y2="0">` +
      stops.map(s => `<stop offset="${s.o}" stop-color="${esc(s.c)}"></stop>`).join("") + "</linearGradient>";
    let styleVars = stops ? `--ar-grad:url(#${uid});` : "";
    if (r.stroke && r.stroke.rainbow) {
      defs += `<linearGradient id="${uid}s" gradientUnits="userSpaceOnUse" x1="${pad}" y1="0" x2="${w - pad}" y2="0">` +
        RAINBOW.map((c, i) => `<stop offset="${i / (RAINBOW.length - 1)}" stop-color="${c}"></stop>`).join("") + "</linearGradient>";
      styleVars += `--ar-grad-stroke:url(#${uid}s);`;
    }
    /* NOT .pass-arrow-svg: that class is the ARENA arrow's positioning
       (position:absolute; inset:0; width/height:100%), and wearing it made
       every preview stretch to fill its containing block and stack on top of
       its neighbours. Previews get their own class; the part-level rules
       (.pass-arrow-body, -trail, -mote…) are ancestor-free, so they style
       both without either inheriting the other's layout. */
    return `<svg class="arrow-preview arrowskin-${esc(skin.key)} ${esc(opts.className || "")}" ` +
      `viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid meet" ` +
      `style="${styleVars}" role="img" aria-label="${esc(skin.name || "Arrow")} preview" focusable="false">` +
      (defs ? `<defs>${defs}</defs>` : "") +
      `<path class="pass-arrow-trail" d="${paths.trail}"></path>` +
      `<path class="pass-arrow-accent" d="${paths.accent}"></path>` +
      `<path class="pass-arrow-body" d="${paths.body}"></path>` +
      `<line class="pass-arrow-flow" x1="${paths.flow.x1}" y1="${paths.flow.y1}" x2="${paths.flow.x2}" y2="${paths.flow.y2}"></line>` +
      `<circle class="pass-arrow-ring" cx="${paths.ring.x}" cy="${paths.ring.y}" r="${paths.ring.r}"></circle>` +
      `<circle class="pass-arrow-tip" cx="${paths.tip.x}" cy="${paths.tip.y}" r="${paths.tip.r}"></circle>` +
      paths.motes.map(m => `<circle class="pass-arrow-mote" cx="${m.x}" cy="${m.y}" r="${m.r}"></circle>`).join("") +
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
    DEFAULT_BOMB, DEFAULT_ARROW, DEFAULT_BACKGROUND, CLASSIC_ARROW,
    get, collection,
    bombKeys, arrowKeys, backgroundKeys,
    isBombKey, isArrowKey, isBackgroundKey,
    bombByKey, arrowByKey, backgroundByKey, resolveArrow,
    ARROW_GEOM, geomFor, buildArrowPaths, gradStops,
    buildStylesheet, ensureStyles, applyArrowSkinTo, needsScrim, luminance, SCRIM_THRESHOLD,
    arrowPreviewMarkup, bombMarkup, backgroundMarkup,
    /* colour helpers, exported because the reward/chest UIs tint by rarity */
    mix, tint, shade, rgba
  };

  if (typeof module === "object" && module.exports) module.exports = API;
  else { /** @type {any} */ (root).SBCosmetics = API; ensureStyles(); }

})(typeof globalThis !== "undefined" ? globalThis : this);
