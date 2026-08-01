"use strict";
/* =====================================================================
   SPELLBOMB — AVATAR REGISTRY + RENDERER (single source of truth)

   WHY THIS FILE LIVES IN public/js/ AND NOT lib/
   The avatar registry is needed by BOTH sides:
     · the server, to validate what a client asks to equip and to build the
       economy catalog (lib/economy.js requires this file);
     · the browser, to draw an avatar anywhere in the UI.
   The client has no bundler and no imports — everything arrives as a
   <script> tag — so the only way to have ONE copy of this data is a file
   that is both a CommonJS module and a classic script. Putting it under
   public/js/ means express.static already serves it, the QA harness
   (test/qa-serve.js) already serves it, and no new route or build step
   exists to drift.

   WHAT IS AND ISN'T HERE
   Here: identity (id ⇄ sprite symbol ⇄ display name), the legacy emoji
   migration table, and rendering. NOT here: rarity, price, pool, chest
   odds — those stay in lib/economy.js, which is still the only place the
   economy is described. economy.js decorates these entries; it does not
   restate them.

   SECURITY MODEL
   Nothing in this file ever renders a value that came from a client. A
   render call takes an avatar *id*; the id is looked up in the registry
   below and the SYMBOL NAME FROM THE REGISTRY is what reaches the DOM. An
   unknown id renders the fallback symbol. There is no code path where a
   caller-supplied string becomes a symbol reference, a URL, or markup.
   ===================================================================== */

(function (root) {

  /* One self-hosted sprite. Fetched once, injected once, cached by the
     browser like any other static asset. */
  const SPRITE_URL = "/assets/avatars/spellbomb-avatars.svg";

  /* Symbols that exist in the sprite but are NOT ownable avatars. */
  const FALLBACK_SYMBOL = "avatar-unknown";   // unknown / corrupt id
  const GHOST_SYMBOL    = "avatar-ghosted";   // eliminated player on a card

  /* ---------------- the roster ----------------
     `id` is what is persisted and what ownership is keyed on. The ids of
     every avatar that existed before the SVG system shipped are UNCHANGED
     (av_turtle, av_bee, …) — that is what makes existing inventories keep
     working without touching a single owned[] array. The character each
     legacy id now depicts is named in `name`; `legacy` records the emoji it
     used to be so the migration table below can be generated from one place.

     `starter` avatars are free for everyone, are not in any chest or shop
     pool, and are always equippable — they replace the 12 hardcoded free
     emoji the home picker used to offer. */
  const REGISTRY = [
    /* ---- starters (free, always equippable) ---- */
    { id: "av_bomb_bob",     symbol: "avatar-bomb-bob",       name: "Bomb Bob",       starter: true, flavor: "The face of the franchise. Permanently three seconds from going off." },
    { id: "av_fuse_fiend",   symbol: "avatar-fuse-fiend",     name: "Fuse Fiend",     starter: true, flavor: "Grins wider the closer the fuse gets. Nobody has asked why." },
    { id: "av_spark_goblin", symbol: "avatar-spark-goblin",   name: "Spark Goblin",   starter: true, flavor: "Small, loud, and statistically responsible for most incidents." },
    { id: "av_blast_cat",    symbol: "avatar-blast-cat",      name: "Blast Cat",      starter: true, flavor: "Has seen bigger explosions. Was not impressed by those either." },
    { id: "av_bonk_bot",     symbol: "avatar-bonk-bot",       name: "Bonk Bot",       starter: true, flavor: "Dented in the line of duty. Still turns up every single round." },
    { id: "av_chaos_bunny",  symbol: "avatar-chaos-bunny",    name: "Chaos Bunny",    starter: true, flavor: "Looks innocent. Is holding something lit behind one ear." },

    /* ---- core: buyable in the shop AND findable in chests ---- */
    { id: "av_turtle",  symbol: "avatar-tnt-toad",       name: "TNT Toad",       legacy: "🐢", flavor: "Squat, damp, and packing more than it lets on." },
    { id: "av_bee",     symbol: "avatar-cyber-moth",     name: "Cyber Moth",     legacy: "🐝", flavor: "Drawn to any lit fuse in a ten-mile radius. Every time." },
    { id: "av_dino",    symbol: "avatar-fuse-rex",       name: "Fuse Rex",       legacy: "🦖", flavor: "Tiny arms. Enormous opinions about your spelling." },
    { id: "av_octo",    symbol: "avatar-static-slime",   name: "Static Slime",   legacy: "🐙", flavor: "Two eyes, two completely different plans." },
    { id: "av_owl",     symbol: "avatar-word-witch",     name: "Word Witch",     legacy: "🦉", flavor: "The hat is a fuse. She insists this is a fashion choice." },
    { id: "av_pizza",   symbol: "avatar-chompers",       name: "Chompers",       legacy: "🍕", flavor: "Mostly teeth. The rest is enthusiasm." },
    { id: "av_cactus",  symbol: "avatar-ember-imp",      name: "Ember Imp",      legacy: "🌵", flavor: "Laughing at your last word. Will laugh at the next one too." },
    { id: "av_pumpkin", symbol: "avatar-skull-blast",    name: "Skull Blast",    legacy: "🎃", flavor: "Turned up mid-explosion and decided to stay there." },
    { id: "av_ninja",   symbol: "avatar-boom-knight",    name: "Boom Knight",    legacy: "🥷", flavor: "Wears a bomb as a helmet. Considers this excellent armour." },
    { id: "av_vamp",    symbol: "avatar-void-bat",       name: "Void Bat",       legacy: "🧛", flavor: "The pupils are detonators. Do not hold eye contact." },
    { id: "av_shark",   symbol: "avatar-rocket-rat",     name: "Rocket Rat",     legacy: "🦈", flavor: "Passes the bomb before you finish reading the word." },
    { id: "av_crown",   symbol: "avatar-neon-wizard",    name: "Neon Wizard",    legacy: "👑", flavor: "Arcade sorcery. The letter is real and it is very warm." },

    /* ---- chest-exclusive ---- */
    { id: "av_alien",   symbol: "avatar-glitch-ghost",   name: "Glitch Ghost",   legacy: "👽", flavor: "Assembled from letters that never got spelled." },
    { id: "av_lobster", symbol: "avatar-detonator-duck", name: "Detonator Duck", legacy: "🦞", flavor: "Found the big red button. Has no further questions." },
    { id: "av_shroom",  symbol: "avatar-panic-penguin",  name: "Panic Penguin",  legacy: "🍄", flavor: "Holding it. Aware it is holding it. Sweating about it." },
    { id: "av_eagle",   symbol: "avatar-mad-scientist",  name: "Mad Scientist",  legacy: "🦅", flavor: "Currently unstable. The formula, obviously. And her." },
    { id: "av_yeti",    symbol: "avatar-frost-fuse",     name: "Frost Fuse",     legacy: "🧊", flavor: "Froze the bomb solid. Nobody knows if that helped." },
    { id: "av_orb",     symbol: "avatar-disco-demon",    name: "Disco Demon",    legacy: "🔮", flavor: "Every light in the arena is pointed at it, by request." },
    { id: "av_gem",     symbol: "avatar-golden-gremlin", name: "Golden Gremlin", legacy: "💎", flavor: "Counts your gold while you spell. Out loud." },

    /* ---- Daily Chest exclusive ---- */
    { id: "av_flamingo", symbol: "avatar-boom-bloom",    name: "Boom Bloom",     legacy: "🦩", flavor: "Blooms once a day. Detonates on roughly the same schedule." },
    { id: "av_sun",      symbol: "avatar-flare-fox",     name: "Flare Fox",      legacy: "🌞", flavor: "The tail is the fuse. It has made peace with this." },

    /* ---- Ultra Chest exclusive (the Chad Bot's loot table) ---- */
    { id: "av_moai",     symbol: "avatar-grumblestone",  name: "Grumblestone",   legacy: "🗿", flavor: "Has not moved in centuries. Someone lit it anyway." },
    { id: "av_trophy",   symbol: "avatar-ultra-chad",    name: "Ultra Chad",     legacy: "🏆", flavor: "Beat the Chad Bot. Became slightly worse to be around." }
  ];

  const BY_ID = new Map(REGISTRY.map(a => [a.id, a]));
  const STARTER_IDS = REGISTRY.filter(a => a.starter).map(a => a.id);
  /* The avatar a brand-new profile gets, and the safe landing spot for any
     value that cannot be resolved. Always a starter, so it is always
     equippable by everyone. */
  const DEFAULT_AVATAR_ID = "av_bomb_bob";

  /* ---------------- legacy emoji migration ----------------
     Every avatar value that could ever have been persisted maps to exactly
     one new id:
       · the 12 free emoji the home picker used to hardcode → a STARTER, so
         the migrated player can always still equip what they land on;
       · the 23 catalog emoji → the id they already owned, unchanged. The
         server still checks ownership afterwards, so a forged backup that
         names a catalog emoji gains nothing.
     Built from REGISTRY so the catalog half can never drift out of sync. */
  const LEGACY_AVATAR_MAP = Object.assign({
    "🧙": "av_bomb_bob",     // the old default
    "🦊": "av_spark_goblin",
    "🐸": "av_fuse_fiend",
    "🐼": "av_chaos_bunny",
    "🐱": "av_blast_cat",
    "🐶": "av_chaos_bunny",
    "👾": "av_bonk_bot",
    "🤖": "av_bonk_bot",
    "👻": "av_fuse_fiend",
    "🐲": "av_spark_goblin",
    "🦄": "av_chaos_bunny",
    "🧠": "av_spark_goblin"
  }, REGISTRY.reduce((m, a) => { if (a.legacy) m[a.legacy] = a.id; return m; }, {}));

  /* ---------------- identity helpers (shared by client + server) ---------------- */

  function get(id) { return BY_ID.get(id) || null; }
  function isAvatarId(v) { return typeof v === "string" && BY_ID.has(v); }
  function isStarter(id) { return !!(BY_ID.get(id) || {}).starter; }

  /* THE migration function. Idempotent by construction: a value that is
     already a catalog id is returned untouched, so running it on every
     profile load — forever — changes nothing after the first time.
     Anything unrecognised (corrupt, forged, a stray object, an emoji that
     was never an avatar) lands on the default starter rather than throwing
     or persisting junk. */
  function resolveAvatarId(value) {
    if (isAvatarId(value)) return value;
    if (typeof value === "string") {
      const mapped = LEGACY_AVATAR_MAP[value.trim()];
      if (mapped && BY_ID.has(mapped)) return mapped;
    }
    return DEFAULT_AVATAR_ID;
  }

  /* The sprite symbol for an id — the ONLY function that turns an id into
     something the DOM will reference. Unknown ids get the fallback symbol,
     never the caller's string. */
  function symbolFor(id) {
    const a = BY_ID.get(id);
    return a ? a.symbol : FALLBACK_SYMBOL;
  }
  function nameFor(id) {
    const a = BY_ID.get(id);
    return a ? a.name : "Unknown";
  }

  /* Accessible name. `state` adds the bit colour alone would otherwise be
     carrying ("locked", "selected") so screen readers and forced-colour
     users get the same information sighted users do. */
  function labelFor(id, state) {
    return nameFor(id) + " avatar" + (state ? ", " + state : "");
  }

  /* ===================================================================
     BROWSER-ONLY RENDERING
     Everything below is a no-op in Node. The server never renders.
     =================================================================== */

  const SIZES = { xs: 1, sm: 1, md: 1, lg: 1, xl: 1 };
  const hasDom = typeof document !== "undefined";

  let spritePromise = null;

  /* Fetch the sprite once and inject it into the document.

     WHY INJECT INSTEAD OF <use href="file.svg#id">
     External <use> references are the obvious approach and they do not work
     in WebKit — Safari (desktop and every iOS browser, which are all WebKit)
     has never loaded an external document for <use>, so every avatar would
     silently render as an empty box on iPhone. Injecting the same single
     self-hosted file once turns every reference into a same-document one,
     which works everywhere, still costs exactly one HTTP request, and still
     caches like a normal static asset.

     Parsed with DOMParser rather than innerHTML: the response is treated as
     data, not markup to execute, and any <script> is stripped defensively
     even though our own sprite has none. */
  function ensureSprite() {
    if (!hasDom) return Promise.resolve(false);
    if (spritePromise) return spritePromise;
    spritePromise = fetch(SPRITE_URL, { credentials: "same-origin" })
      .then(r => (r.ok ? r.text() : Promise.reject(new Error("sprite " + r.status))))
      .then(text => {
        const doc = new DOMParser().parseFromString(text, "image/svg+xml");
        const svg = doc.documentElement;
        if (!svg || svg.nodeName.toLowerCase() !== "svg") throw new Error("sprite is not an svg");
        svg.querySelectorAll("script, foreignObject").forEach(n => n.remove());
        svg.setAttribute("id", "sbAvatarSprite");
        svg.setAttribute("aria-hidden", "true");
        document.body.insertBefore(document.importNode(svg, true), document.body.firstChild);
        document.documentElement.classList.add("sb-avatars-ready");
        return true;
      })
      .catch(err => {
        // Non-fatal: containers keep their shape, avatars just stay blank.
        console.warn("[avatars] sprite failed to load", err);
        return false;
      });
    return spritePromise;
  }

  const SVG_NS = "http://www.w3.org/2000/svg";

  /* Build the <svg><use/></svg> pair for a symbol. Created with
     createElementNS, never innerHTML — nothing here is ever parsed as markup. */
  function makeSvg(symbol) {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", "sb-av-svg");
    svg.setAttribute("viewBox", "0 0 64 64");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    const use = document.createElementNS(SVG_NS, "use");
    use.setAttribute("href", "#" + symbol);
    svg.appendChild(use);
    return svg;
  }

  /* Which symbol a set of options resolves to. Ghost state wins over the
     player's own avatar — an eliminated player reads as eliminated first. */
  function symbolOf(opts) {
    return opts.ghost ? GHOST_SYMBOL : symbolFor(opts.avatarId);
  }

  /* The rendered element is always the CONTAINER, never something nested
     inside one. That is what lets a single renderer serve every surface: a
     caller that already has a styled, sized container class (.lobby-avatar,
     .lb-avatar, .pcard .avatar, .profile-avatar …) passes it as `className`
     and keeps all of its existing CSS — including the .frame-* cosmetic
     rings, which style borders and glows on exactly this element. A caller
     with no container of its own (the picker, the shop) asks for a `size`
     instead and gets one of the standard boxes.

     Size is only emitted when explicitly requested, so the two never fight. */
  function classListFor(opts) {
    const cls = ["sb-av"];
    if (opts.size && SIZES[opts.size]) cls.push("sb-av--" + opts.size);
    if (opts.className) cls.push(opts.className);
    if (opts.frameClass) cls.push(opts.frameClass);   // existing .frame-* cosmetic rings
    if (opts.selected) cls.push("is-selected");
    if (opts.locked) cls.push("is-locked");
    return cls;
  }

  /* Apply the accessible name, or make the node properly decorative when the
     surrounding UI already says who this is (a lobby row that prints the
     player's name right next to the picture does not need it read twice). */
  function applyLabel(el, opts) {
    if (opts.decorative || !opts.avatarId) {
      el.setAttribute("aria-hidden", "true");
      el.removeAttribute("role");
      el.removeAttribute("aria-label");
      return;
    }
    el.removeAttribute("aria-hidden");
    el.setAttribute("role", "img");
    el.setAttribute("aria-label", opts.label || labelFor(opts.avatarId, opts.state));
  }

  /** Create an avatar element. Returns a <span> wrapper so existing .frame-*
      CSS (which styles borders and glows) applies exactly as it did to the
      old emoji spans. */
  function createAvatarEl(opts) {
    opts = opts || {};
    const el = document.createElement("span");
    el.className = classListFor(opts).join(" ");
    el.dataset.avatarId = opts.avatarId || "";
    el.dataset.sym = symbolOf(opts);
    el.appendChild(makeSvg(el.dataset.sym));
    applyLabel(el, opts);
    return el;
  }

  /** Patch an existing avatar element in place.

      Player cards re-render on every server tick (up to several times a
      second in a live round). Rebuilding the node would throw away and
      recreate an <svg> each time and restart any CSS transition on it, so
      this only touches what actually changed — usually nothing. */
  function updateAvatarEl(el, opts) {
    if (!el) return el;
    opts = opts || {};
    const sym = symbolOf(opts);
    if (el.dataset.sym !== sym) {
      el.dataset.sym = sym;
      const use = el.querySelector("use");
      if (use) use.setAttribute("href", "#" + sym);
      else el.appendChild(makeSvg(sym));
    }
    el.dataset.avatarId = opts.avatarId || "";
    const cls = classListFor(opts).join(" ");
    if (el.className !== cls) el.className = cls;
    applyLabel(el, opts);
    return el;
  }

  /** HTML string form, for the call sites that build a whole list with
      .map().join("") and set innerHTML once.

      Safe by construction: the only interpolated values are `symbol` (taken
      from the registry, never from a caller), a class list assembled from a
      fixed vocabulary, and an aria-label that is escaped here. Callers pass
      an avatar ID; they cannot pass markup. */
  function avatarMarkup(opts) {
    opts = opts || {};
    const sym = symbolOf(opts);
    const cls = classListFor(opts).join(" ");
    const a11y = (opts.decorative || !opts.avatarId)
      ? ' aria-hidden="true"'
      : ' role="img" aria-label="' + escapeAttr(opts.label || labelFor(opts.avatarId, opts.state)) + '"';
    const style = opts.style ? ' style="' + escapeAttr(opts.style) + '"' : "";
    return '<span class="' + escapeAttr(cls) + '" data-avatar-id="' + escapeAttr(opts.avatarId || "") + '"' + style + a11y + '>' +
      '<svg class="sb-av-svg" viewBox="0 0 64 64" aria-hidden="true" focusable="false"><use href="#' + sym + '"></use></svg>' +
      '</span>';
  }

  function escapeAttr(s) {
    return String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  const API = {
    SPRITE_URL, FALLBACK_SYMBOL, GHOST_SYMBOL,
    REGISTRY, LEGACY_AVATAR_MAP, STARTER_IDS, DEFAULT_AVATAR_ID,
    get, isAvatarId, isStarter, resolveAvatarId, symbolFor, nameFor, labelFor,
    ensureSprite, createAvatarEl, updateAvatarEl, avatarMarkup
  };

  if (typeof module === "object" && module.exports) module.exports = API;
  // The IIFE receives `globalThis` (browser) or the module `this` (CommonJS),
  // so its static type is a union and neither arm declares `SBAvatars`. The
  // cast is a checker-only annotation — the emitted-nothing runtime is
  // byte-identical to `root.SBAvatars = API`.
  else /** @type {any} */ (root).SBAvatars = API;

})(typeof globalThis !== "undefined" ? globalThis : this);
