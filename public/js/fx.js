"use strict";
/* =====================================================================
   FXE — SpellBomb's motion & atmosphere layer.
   Powered by GSAP (tweens), Lenis (smooth scroll) and fog.js (the living
   fog backdrop), plus vanilla ports of react-bits effects (ClickSpark,
   Magnet, CountUp, ShinyText/StarBorder live in CSS).

   Everything here is a progressive enhancement: every entry point is
   guarded, so if a library is missing, WebGL is unavailable, or the
   player prefers reduced motion, the game plays exactly as before.
   ===================================================================== */
window.FXE = (() => {
  // Boot-time snapshot — fine for one-shot animation guards (screen transitions,
  // confetti, sparks) that only ever get checked once per gesture. The living
  // background is different: its whole failure mode is "the OS preference can
  // change, or fail to apply, while the page is already open" — so anything
  // gating IT re-reads matchMedia live via reducedMotionNow() instead of this.
  const REDUCED = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const FINE_POINTER = window.matchMedia && matchMedia("(hover:hover) and (pointer:fine)").matches;
  const G = window.gsap || null;
  const on = fn => (...a) => { try { return fn(...a); } catch (e) { /* FX must never break the game */ } };
  function reducedMotionNow() { return !!(window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches); }

  /* ---------------- motion tokens ----------------
     One table, so "feels premium" is a tunable rather than forty hand-typed
     durations scattered across two files. Everything except `narrative`
     resolves inside the 150–300ms feedback window — past that a UI response
     stops reading as reaction and starts reading as latency. `narrative` is
     the only tier allowed to exceed it, and only for deliberate hero beats
     (the chest cinematic owns its own longer budget separately).
     Eases are all physical: exits decelerate (power*.out), arrivals overshoot
     slightly (back/elastic). Nothing here is ever linear.

     Three tiers, because "300ms" means different things for different jobs and
     conflating them is how a motion system drifts:

       FEEDBACK (instant/feedback/panel) — the direct answer to a discrete
         input. Hard ceiling 300ms; past that the UI reads as laggy. Enforced
         by test/shop-qa.mjs section 0.
       SETTLE (arrive/spring) — content arriving or a control springing back.
         Allowed past 300ms because back/elastic spend their tail travelling
         almost no distance: an elastic.out(1,0.45) at 450ms is visually done
         around 250ms and merely stops wobbling after. Ceiling 500ms.
       NARRATIVE (narrative) — deliberate hero beats only. */
  const MOTION = {
    /* --- feedback tier: hard 300ms ceiling --- */
    instant:   { d: 0.15, e: "power3.out" },            // press, toggle, chip
    feedback:  { d: 0.22, e: "power3.out" },            // hover, focus
    panel:     { d: 0.30, e: "power4.out" },            // drawer, sheet, tab body
    /* --- settle tier: perceived completion is well under the number --- */
    arrive:    { d: 0.34, e: "back.out(1.4)" },         // card entrance
    spring:    { d: 0.45, e: "elastic.out(1, 0.45)" },  // magnetic release
    /* --- narrative tier --- */
    narrative: { d: 0.60, e: "power2.inOut" },          // hero only
    stagger:   0.035
  };
  /** @type {Record<string, "feedback"|"settle"|"narrative">} */
  const MOTION_TIER = { instant: "feedback", feedback: "feedback", panel: "feedback",
                        arrive: "settle", spring: "settle", narrative: "narrative" };

  /* will-change is a promise to the compositor, not a decoration: every
     element carrying it permanently costs a layer, and enough of them costs
     more than it saves. Lift on interaction start, drop on completion. */
  function lift(el) { if (el && el.style) el.style.willChange = "transform, opacity"; }
  function drop(el) { if (el && el.style) el.style.willChange = ""; }

  /* ---------------- living fog backdrop (public/js/fog.js) ----------------
     Started once the browser is idle, so the game is usable first and the fog
     fades in a moment later. localStorage "spellbomb_fancy_bg" turns it off. */
  const BG_KEY = "spellbomb_fancy_bg";
  const savedBgPref = () => localStorage.getItem(BG_KEY) !== "off";
  let bgWanted = savedBgPref() && !reducedMotionNow();
  let fog = null, pendingMood = "home";
  let bgAttempted = false, lastBgError = null;
  const statusListeners = [];
  function notifyStatus() { const s = getStatus(); statusListeners.forEach(fn => { try { fn(s); } catch (e) {} }); }

  /* per-screen fog moods — same palette family as the CSS vars, just alive */
  const MOODS = {
    home:  { highlightColor: 0x7c5cff, midtoneColor: 0xff4d6d, lowlightColor: 0x2a1b4d, speed: 1.5, zoom: 0.8 },
    lobby: { highlightColor: 0x7c5cff, midtoneColor: 0x4cc9f0, lowlightColor: 0x2a1b4d, speed: 1.9, zoom: 0.9 },
    game:  { highlightColor: 0x53387a, midtoneColor: 0xb03055, lowlightColor: 0x1c1330, speed: 1.0, zoom: 1.1 },
    over:  { highlightColor: 0xffb703, midtoneColor: 0xff4d6d, lowlightColor: 0x3a2b10, speed: 2.2, zoom: 0.8 },
    daily: { highlightColor: 0x3ddc97, midtoneColor: 0x4cc9f0, lowlightColor: 0x16303a, speed: 1.1, zoom: 0.9 },
    /* The Gauntlet is the Daily's dangerous sibling: the same green key the
       Daily is in, dragged toward heat and pushed faster. It should feel like
       the Daily's room after the lights went red — related, not identical,
       because the Daily is literally the door into it. */
    gauntlet: { highlightColor: 0xff4d6d, midtoneColor: 0xffb703, lowlightColor: 0x2a1020, speed: 2.4, zoom: 1.08 },
    // The shop reads as a vault, not a party: cooler, slower and deeper than
    // every other screen, so the cards are the brightest thing on it.
    shop:  { highlightColor: 0x7c5cff, midtoneColor: 0x4cc9f0, lowlightColor: 0x1a1330, speed: 0.6, zoom: 1.05 },
    page:  { highlightColor: 0x7c5cff, midtoneColor: 0x4cc9f0, lowlightColor: 0x241a3e, speed: 0.9, zoom: 0.9 },
    /* Every nav page used to collapse to `page` above — one fog behind seven
       different rooms, which is most of the reason walking around the game
       felt like paging through a single document. They each have their own
       weather now, in the same palette family so the transitions stay calm. */
    leaderboard: { highlightColor: 0xffb703, midtoneColor: 0x7c5cff, lowlightColor: 0x2a2010, speed: 0.8, zoom: 1.0 },
    drops:       { highlightColor: 0x3ddc97, midtoneColor: 0xffd166, lowlightColor: 0x16303a, speed: 1.3, zoom: 0.85 },
    profile:     { highlightColor: 0x4cc9f0, midtoneColor: 0x7c5cff, lowlightColor: 0x1b2440, speed: 0.7, zoom: 0.95 },
    /* Settings is a workbench: the flattest, slowest, least interesting sky
       in the game, on purpose. Nothing here should compete with a checkbox. */
    settings:    { highlightColor: 0x5a4a86, midtoneColor: 0x3f6f86, lowlightColor: 0x201a33, speed: 0.4, zoom: 1.0 },
    about:       { highlightColor: 0x7c5cff, midtoneColor: 0x4cc9f0, lowlightColor: 0x201838, speed: 0.55, zoom: 0.9 },
    words:       { highlightColor: 0x4cc9f0, midtoneColor: 0x3ddc97, lowlightColor: 0x1a2833, speed: 0.5, zoom: 0.95 },
    // Word Rush is honey and heat: warmer and faster than the arena, because
    // the whole mode is sixty seconds of accelerating pressure.
    rush:      { highlightColor: 0xffb703, midtoneColor: 0xff4d6d, lowlightColor: 0x2a1b0d, speed: 2.6, zoom: 1.0 },
    "rush-over": { highlightColor: 0xffd166, midtoneColor: 0x7c5cff, lowlightColor: 0x3a2b10, speed: 2.2, zoom: 0.85 }
  };
  const moodFor = n => ({ inMatch: n === "game" || n === "rush", ...(MOODS[n] || MOODS.page) });

  /* How the fog is drawn, how often, and how it backs off on a slow device all
     live in fog.js. This half owns WHEN it runs: the saved preference, reduced
     motion, the retry button, and which mood it is in. */
  function bootFog() {
    if (fog || !bgWanted) return;
    const el = document.getElementById("fxBackdrop");
    if (!el) return;
    bgAttempted = true;
    lastBgError = null;
    try {
      if (!window.SBFog) throw new Error("/js/fog.js did not load");
      fog = SBFog.create(el, { baseColor: 0x120d1d, blurFactor: 0.55, ...moodFor(pendingMood) });
      el.classList.add("live");           // CSS fades the canvas in
    } catch (error) {
      // game plays fine on the plain gradient — but say WHY, loudly, for deploy debugging
      console.warn("[SpellBomb FX] Living background failed:", error);
      lastBgError = error;
      fog = null;
      // A half-built attempt must never leave a canvas for Retry to stack on.
      while (el.firstChild) el.removeChild(el.firstChild);
    } finally {
      notifyStatus();
    }
  }
  let moodNow = "home";
  /* ---------------- the accent, and the light it throws ----------------
     One colour per screen, published on <html> as --scr-accent so CSS,
     the click sparks and the arrival bloom all agree about what colour
     this room is. Screens that are not listed inherit the house purple.

     This is the visual half of the same idea as the per-screen audio cues:
     a room you can identify before you have read a word on it. */
  const SCREEN_ACCENT = {
    home: "#7c5cff", lobby: "#4cc9f0", game: "#ff4d6d", over: "#ffb703",
    daily: "#3ddc97", gauntlet: "#ff6b3d", leaderboard: "#ffd253", drops: "#3ddc97", shop: "#7c5cff",
    profile: "#4cc9f0", settings: "#8a7ab8", about: "#7c5cff", words: "#4cc9f0",
    rush: "#ffb703", "rush-over": "#ffd166"
  };
  const accentFor = n => SCREEN_ACCENT[n] || "#7c5cff";
  let accentNow = accentFor("home");

  /* The bloom: one reused element, a soft radial wash of the screen's own
     accent that swells up behind the arriving content and is gone in under
     three quarters of a second. Transform + opacity only (L4), fired by a
     navigation and never by a timer (L1). */
  let bloomEl = null;
  function bloomLayer() {
    if (!bloomEl) {
      bloomEl = document.createElement("div");
      bloomEl.className = "screen-bloom";
      bloomEl.setAttribute("aria-hidden", "true");
      document.body.appendChild(bloomEl);
    }
    return bloomEl;
  }
  function screenBloom(name) {
    if (!G || REDUCED) return;
    const el = bloomLayer();
    el.style.setProperty("--bloom", accentFor(name));
    G.killTweensOf(el);
    /* xPercent is carried on every keyframe on purpose: GSAP rewrites the
       whole transform, so a translateX(-50%) living in the stylesheet would
       be wiped by the first scale tween and the bloom would jump sideways. */
    G.fromTo(el,
      { opacity: 0, scale: 0.72, xPercent: -50 },
      { opacity: 0.62, scale: 1.06, xPercent: -50, duration: 0.26, ease: "power2.out",
        onComplete: () => G.to(el, { opacity: 0, scale: 1.18, xPercent: -50, duration: 0.42, ease: "power2.in" }) });
  }
  /* A single light sweeping across the screen's title, once, on arrival. The
     class is removed on the way in so a re-entry restarts the animation
     rather than doing nothing. */
  function titleSheen(sec) {
    if (REDUCED || !sec) return;
    const h = sec.querySelector(".page-head");
    if (!h) return;
    h.classList.remove("sheen-run");
    void (/** @type {HTMLElement} */(h)).offsetWidth;   // restart the animation on a re-entry
    h.classList.add("sheen-run");
  }

  function setMood(name) {
    pendingMood = name;
    if (name === moodNow) return;
    dropRarityHold();          // a held rarity atmosphere belongs to the shop only
    // moodNow is updated whether or not the fog is running. It used to be set
    // only inside the fog branch, which meant that on any machine without
    // WebGL the mood was permanently stuck at "home" — and everything gated on
    // "are we on the shop screen" (the rarity atmospheres) silently never fired
    // for exactly the players who most needed the non-WebGL fallback.
    moodNow = name;
    if (!fog) return;
    try { fog.setOptions(moodFor(name)); } catch (e) {}
  }
  /* fuse heat: as the bomb gets angrier the fog reddens & churns. Throttled hard. */
  let lastHeat = -1, lastHeatAt = 0;
  function danger(frac) {
    if (!fog || moodNow !== "game") return;
    const now = performance.now();
    if (now - lastHeatAt < 300 || Math.abs(frac - lastHeat) < 0.08) return;
    lastHeat = frac; lastHeatAt = now;
    const mix = (a, b, k) => {
      const A = [(a >> 16) & 255, (a >> 8) & 255, a & 255], B = [(b >> 16) & 255, (b >> 8) & 255, b & 255];
      return (Math.round(A[0] + (B[0] - A[0]) * k) << 16) | (Math.round(A[1] + (B[1] - A[1]) * k) << 8) | Math.round(A[2] + (B[2] - A[2]) * k);
    };
    try {
      fog.setOptions({
        midtoneColor: mix(0xb03055, 0xff2244, frac),
        highlightColor: mix(0x53387a, 0xff7b54, frac * 0.8),
        speed: 1 + frac * 2.4
      });
    } catch (e) {}
  }
  /* ---------------- rarity atmospheres ----------------
     Picking a legendary out of the grid used to fire one warm pulse that
     immediately drained back to the shop mood — the payoff was over before
     you had finished looking at the thing you selected. Now the backdrop
     TAKES ON the item's atmosphere and stays there for as long as it is
     selected, and drains only when you let it go.

     Three of them, and the top one is deliberately unlike anything else in
     the game: `ultra` is the ultra-exclusive signature — an iridescent
     violet/magenta bloom lit from inside with cyan, churning at nearly
     triple the shop's resting speed. Nothing else on any screen looks or
     moves like it, which is the entire point of a chest that drops one item
     in a hundred.

     Transitions are tweened at a ~30fps cap rather than every rAF tick:
     setOptions rebuilds shader uniforms, so a 60fps colour ramp costs far
     more than it looks. */
  const RARITY_MOODS = {
    legendary: { highlightColor: 0xffd166, midtoneColor: 0xffb703, lowlightColor: 0x3a2405, speed: 1.5, zoom: 0.95, veil: "legendary" },
    prestige:  { highlightColor: 0xff5db1, midtoneColor: 0x7c5cff, lowlightColor: 0x25073f, speed: 1.8, zoom: 0.9,  veil: "prestige" },
    ultra:     { highlightColor: 0xff2e88, midtoneColor: 0x00e5ff, lowlightColor: 0x1a0033, speed: 2.6, zoom: 0.72, veil: "ultra" }
  };
  const easeInOutQuad = x => x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
  const mixColor = (a, b, k) => {
    const A = [(a >> 16) & 255, (a >> 8) & 255, a & 255], B = [(b >> 16) & 255, (b >> 8) & 255, b & 255];
    return (Math.round(A[0] + (B[0] - A[0]) * k) << 16) | (Math.round(A[1] + (B[1] - A[1]) * k) << 8) | Math.round(A[2] + (B[2] - A[2]) * k);
  };
  let holdKind = null, holdK = 0, holdTarget = 0, holdRAF = 0, holdLastAt = 0;
  /* The veil is the half of the effect that does NOT need WebGL: a fixed
     colour wash over the page, driven by a data attribute. Without it, a
     player on a machine that can't run the fog gets no response at all from
     selecting the rarest item in the game. */
  function setVeil(kind) {
    const b = document.body;
    if (!b) return;
    if (kind) b.dataset.rarityVeil = kind; else delete b.dataset.rarityVeil;
  }
  function holdStep() {
    holdRAF = 0;
    const now = performance.now();
    const dt = holdLastAt ? Math.min(64, now - holdLastAt) : 16;
    holdLastAt = now;
    // in fast (260ms), out slower (520ms) — arrivals should feel eager, exits calm
    const rate = dt / (holdTarget > holdK ? 260 : 520);
    holdK = holdTarget > holdK ? Math.min(holdTarget, holdK + rate) : Math.max(holdTarget, holdK - rate);
    const base = moodFor("shop");
    const peak = RARITY_MOODS[holdKind] || RARITY_MOODS.legendary;
    const k = easeInOutQuad(holdK);
    if (fog) {
      try {
        fog.setOptions({
          highlightColor: mixColor(base.highlightColor, peak.highlightColor, k),
          midtoneColor: mixColor(base.midtoneColor, peak.midtoneColor, k),
          lowlightColor: mixColor(base.lowlightColor, peak.lowlightColor, k),
          speed: base.speed + (peak.speed - base.speed) * k,
          zoom: base.zoom + (peak.zoom - base.zoom) * k
        });
      } catch (e) {}
    }
    if (holdK !== holdTarget) setTimeout(() => { holdRAF = requestAnimationFrame(holdStep); }, 32);
    else { holdLastAt = 0; if (holdTarget === 0) holdKind = null; }
  }
  function pumpHold() {
    if (holdRAF) return;
    holdLastAt = 0;
    holdRAF = requestAnimationFrame(holdStep);
  }
  /* Hold the atmosphere until released. `kind` is one of RARITY_MOODS; any
     other value releases, so callers can pass a plain rarity through without
     branching. Safe with no WebGL — the veil still runs. */
  function rarityHold(kind) {
    if (moodNow !== "shop") return;
    if (!RARITY_MOODS[kind]) { rarityRelease(); return; }
    if (holdKind === kind && holdTarget === 1) return;
    holdKind = kind; holdTarget = 1;
    setVeil(RARITY_MOODS[kind].veil);
    if (reducedMotionNow()) { holdK = 1; if (fog) holdStep(); return; }
    pumpHold();
  }
  function rarityRelease() {
    // The veil drops on the spot and lets its own CSS transition carry the
    // fade. Waiting for the colour tween below to finish tied a purely visual
    // fade-out to a JS loop that a slow machine can stretch well past it.
    setVeil(null);
    if (holdTarget === 0 && holdK === 0) return;
    holdTarget = 0;
    if (reducedMotionNow()) { holdK = 0; holdKind = null; setVeil(null); if (fog) { try { fog.setOptions(moodFor("shop")); } catch (e) {} } return; }
    pumpHold();
  }
  /* Back-compat one-shot: hold, then let go on its own. Nothing in the shop
     calls this any more (selection holds, deselection releases), but a flash
     is still the right shape for a momentary event like a purchase landing. */
  let flashTimer = 0;
  function rarityFlash(rarity, ms = 900) {
    if (!RARITY_MOODS[rarity]) return;
    rarityHold(rarity);
    clearTimeout(flashTimer);
    flashTimer = setTimeout(rarityRelease, ms);
  }
  /* Hard reset, used when the screen changes out from under a hold: no tween,
     no veil, nothing left running behind a screen that no longer exists. */
  function dropRarityHold() {
    clearTimeout(flashTimer);
    if (holdRAF) { cancelAnimationFrame(holdRAF); holdRAF = 0; }
    holdK = 0; holdTarget = 0; holdKind = null; holdLastAt = 0;
    setVeil(null);
  }

  function setBackdrop(onOff) {
    localStorage.setItem(BG_KEY, onOff ? "on" : "off");
    bgWanted = !!onOff && !reducedMotionNow();
    const el = document.getElementById("fxBackdrop");
    if (!bgWanted && fog) { try { fog.destroy(); } catch (e) {} fog = null; if (el) el.classList.remove("live"); }
    if (bgWanted && !fog) bootFog();
    else notifyStatus();
  }
  /* Nobody has touched the page for a while (see calm.js): hold the fog still. */
  function rest(on) { if (fog && fog.pause) { if (on) fog.pause(); else fog.resume(); } }

  /* ---------------- status API (for the Settings screen) ----------------
     The toggle alone can't tell a player WHY the fog isn't there — "on" and
     "paused by your OS's reduced-motion setting" look identical from the seg
     control. This is the single source of truth the Settings screen reads
     instead of guessing from the toggle value. */
  function getStatus() {
    const el = document.getElementById("fxBackdrop");
    return {
      saved: savedBgPref(),                 // the player's stored preference
      reducedMotion: reducedMotionNow(),     // live OS/browser check, not a boot-time snapshot
      wanted: bgWanted,                      // saved AND not reduced-motion
      attempted: bgAttempted,                // has bootFog ever actually run?
      live: !!fog,
      hasCanvas: !!(el && el.classList.contains("live") && el.querySelector("canvas")),
      level: fog && fog.level ? fog.level() : null,   // 0 full … 3 still (see fog.js)
      error: lastBgError ? String((lastBgError && lastBgError.message) || lastBgError) : null
    };
  }
  /* Retry: re-checks the saved preference and reduced motion fresh (never
     trusts stale in-memory state), then re-runs the SAME init path bootFog
     always uses — no separate "retry" code path to drift out of sync, no
     page reload, no duplicate canvas (bootFog's own guard + the cleanup
     above make a second call always safe). */
  async function retryBackdrop() {
    lastBgError = null;
    bgWanted = savedBgPref() && !reducedMotionNow();
    notifyStatus();
    if (!bgWanted) return getStatus();       // still off, or still reduced-motion — nothing to retry
    bootFog();
    return getStatus();
  }
  function onStatusChange(fn) {
    if (typeof fn !== "function") return () => {};
    statusListeners.push(fn);
    return () => { const i = statusListeners.indexOf(fn); if (i >= 0) statusListeners.splice(i, 1); };
  }
  // Live OS/browser toggle: if the player flips Reduce Motion on WHILE the fog is
  // running, honor it immediately (this is respecting the preference, not
  // overriding it). We deliberately do NOT auto-resume when it flips back off —
  // the fix instructions end in "reload" / Retry on purpose, so nothing restarts
  // itself behind the player's back.
  const reducedMql = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)");
  if (reducedMql && reducedMql.addEventListener) {
    reducedMql.addEventListener("change", () => {
      if (reducedMotionNow() && fog) {
        try { fog.destroy(); } catch (e) {}
        fog = null;
        const el = document.getElementById("fxBackdrop");
        if (el) el.classList.remove("live");
      }
      notifyStatus();
    });
  }

  /* ---------------- Lenis smooth scroll (desktop wheel only) ----------------
     Lenis owns the scroll position while smooth scrolling is on, which means
     ScrollTrigger cannot be left reading the browser's native scroll — it
     would fire at the wrong moment, or never. `lenis.on("scroll", ...)` is
     the required handshake. Plugins are registered here rather than at load
     so a missing vendor file degrades to "no scroll effects" instead of a
     ReferenceError that takes the whole FX layer down. */
  let lenis = null;
  function bootPlugins() {
    if (!G) return;
    try {
      if (window.ScrollTrigger) {
        G.registerPlugin(ScrollTrigger); ScrollTrigger.defaults({ markers: false });
        ScrollTrigger.disable(false);   // it switches itself on as it loads; see scrollTriggerOn
      }
      if (window.Flip) G.registerPlugin(Flip);
    } catch (e) { /* plugins are optional everywhere they're used */ }
  }
  /* ScrollTrigger serves one screen, the shop, and while it is on it asks for a
     frame on every refresh and wakes four times a second whether anything
     scrolls or not. So it is on in the shop and off everywhere else. */
  let stState = "off";
  function scrollTriggerOn() {
    if (stState === "on") return;
    stState = "on";
    ScrollTrigger.enable();
    ScrollTrigger.getAll().forEach(t => t.enable());
  }
  function scrollTriggerOff() {
    if (stState !== "on") return;
    stState = "off";
    ScrollTrigger.disable(false);
  }
  /* Lenis only ever smooths a WHEEL, so it is not started at all on a device
     that has no mouse or trackpad, and it only runs while a scroll is actually
     travelling. It used to hang off GSAP's ticker, which kept a frame loop
     alive for as long as the page was open, on every screen. */
  let lenisRaf = 0;
  function lenisStep(t) {
    lenis.raf(t);
    lenisRaf = lenis.isScrolling ? requestAnimationFrame(lenisStep) : 0;
  }
  function lenisWake() {
    if (!lenis || lenisRaf) return;
    // Lenis moves by the time since its last step; without this it would count
    // the whole pause and arrive in one jump.
    lenis.raf(performance.now());
    lenisRaf = requestAnimationFrame(lenisStep);
  }
  function bootLenis() {
    if (REDUCED || !window.Lenis || !G || lenis) return;
    if (window.matchMedia && !matchMedia("(any-pointer:fine)").matches) return;
    try {
      // Registered before Lenis's own listener, so its clock is right first.
      window.addEventListener("wheel", lenisWake, { capture: true, passive: true });
      lenis = new Lenis({ duration: 1.0, smoothWheel: true, syncTouch: false });
      if (window.ScrollTrigger) lenis.on("scroll", () => { if (stState === "on") ScrollTrigger.update(); });
      G.ticker.lagSmoothing(0);
    } catch (e) { lenis = null; }
  }

  /* ---------------- screen transitions ---------------- */
  /* Light the room for a MODE rather than a screen.

     The Gauntlet is a section of the Daily now rather than a screen of its
     own, so screenChange() will never be called with its name again — but a
     live Gauntlet run is still a different room from the Daily that opened
     it, and it already has weather and a colour defined above. This is the
     mood half of screenChange with the ARRIVAL half deliberately left out:
     no scroll to top, no bloom, no title sheen, because nothing arrived.
     Moving the page under somebody mid-run to announce a colour change is
     exactly the kind of motion the rest of this file refuses. */
  function mood(name) {
    setMood(MOODS[name] ? name : "page");
    accentNow = accentFor(name);
    document.documentElement.style.setProperty("--scr-accent", accentNow);
  }

  /* ---- the handoff ----
     The old screen used to vanish in one frame and the new one fade up from
     nothing: a hard cut to black with a nice ending. Now the old screen stays
     where the eye left it, lets go over a few frames, and the new one
     arrives as it clears, so the two are never both readable. It is display only: `.active` has moved on, clicks
     go to the new screen, and nothing waits for this. */
  const HANDOFF_MS = 130;
  let leaver = null, leaverTimer = 0;
  function letGo() {
    clearTimeout(leaverTimer);
    if (leaver) { leaver.classList.remove("leaving"); leaver.style.removeProperty("--left-at"); leaver.inert = false; }
    leaver = null;
  }
  function handoff(from, to, leftAt) {
    letGo();
    if (!from || from === to || REDUCED) return;
    leaver = from;
    from.style.setProperty("--left-at", -(leftAt || 0) + "px");
    from.inert = true;
    from.classList.add("leaving");
    leaverTimer = setTimeout(letGo, HANDOFF_MS + 20);
  }

  function screenChange(name, from, leftAt) {
    handoff(from, document.getElementById("screen-" + name), leftAt);
    if (name !== "shop") scrollTriggerOff();
    if (window.SBCalm) SBCalm.wake();   // a match can pull a resting player onto the board
    // Every screen with weather of its own gets it; the rest fall to `page`.
    setMood(MOODS[name] ? name : "page");
    /* The accent is published even when motion is off and even when the fog
       never booted: it is a COLOUR, not an animation, and the focus rings,
       the sparks and the page furniture all read it. */
    accentNow = accentFor(name);
    document.documentElement.style.setProperty("--scr-accent", accentNow);
    if (lenis) lenis.scrollTo(0, { immediate: true });
    else scrollTo(0, 0);
    if (!G || REDUCED) return;
    const sec = document.getElementById("screen-" + name);
    if (!sec) return;
    screenBloom(name);
    titleSheen(sec);
    if (name === "game" || name === "rush" || name === "rush-over") {
      // arena math measures live rects — transform-free fade only, never move
      // it. Word Rush joins it: its rank rail is animated with Flip, which
      // measures live rects for exactly the same reason.
      //
      // rush-over is here for a third reason: it runs its OWN entrance, beat by
      // beat, over a layout that is complete before the screen is shown (see
      // runTheShow in word-rush.js). A 16px slide on the whole section on top
      // of that is a second entrance moving the same pixels the first one is
      // trying to hold still.
      G.fromTo(sec, { opacity: 0 }, { opacity: 1, duration: 0.32, delay: 0.1, ease: "power2.out", clearProps: "opacity" });
      return;
    }
    const kids = sec.querySelectorAll(":scope > .page-head, :scope > .card, :scope > .shop-tabs, :scope > .hscroll-wrap, :scope > .shop-note, :scope > .lb-bar, :scope > .shop-topbar, :scope > .shop-stage, :scope > .home-wrap > *, :scope > .over-wrap > *, :scope > .lobby-head, :scope > .invite-band, :scope > .lobby-pulse, :scope > .share-box, :scope > .start-bar, :scope > .updates-block");
    const targets = kids.length ? kids : [sec];
    G.killTweensOf(targets);
    G.fromTo(targets,
      { opacity: 0, y: name === "home" ? -12 : 18 },      // home is back, everything else is onward
      // The stagger is a total, not a per-item step: a page of twelve blocks
      // must settle as quickly as a page of three.
      { opacity: 1, y: 0, duration: 0.46, delay: 0.1, ease: "expo.out", stagger: { amount: Math.min(0.2, targets.length * 0.04) }, overwrite: "auto", clearProps: "opacity,transform" });
    if (name === "over") setTimeout(() => { confetti(); standingsReveal(); }, 60);
    // rush-over runs its own beat-by-beat show (see public/js/word-rush.js) —
    // it fires its own confetti at the winner reveal, not on arrival.
  }

  /* ---------------- flying bomb pass (GSAP arc between player cards) ---------------- */
  const PASS_MS = 460;                       // touch-down, which is also when the catch is heard
  const passMs = () => (G && !REDUCED ? PASS_MS : 0);
  /* onLand runs on the touch-down frame. Returns true when a bomb is actually
     in the air, so the caller knows whether to wait for it. A pass thrown while
     another is flying replaces it. */
  let flight = null;
  function bombPass(fromEl, toEl, onLand) {
    if (!G || REDUCED || !fromEl || !toEl || fromEl === toEl) return false;
    const fr = fromEl.getBoundingClientRect(), tr = toEl.getBoundingClientRect();
    if (!fr.width || !tr.width) return false;
    if (flight) { flight.tl.kill(); flight.b.remove(); flight = null; }
    const x0 = fr.left + fr.width / 2, y0 = fr.top + fr.height / 2;
    let x1 = tr.left + tr.width / 2, y1 = tr.top + tr.height / 2;
    const b = document.createElement("div");
    b.className = "fly-bomb"; b.textContent = "💣";
    b.style.left = "0px"; b.style.top = "0px";
    sparkLayer().appendChild(b);
    // Gathered in the hand, thrown, caught. The gather is part of PASS_MS.
    const wind = 0.08, p = { t: 0 };
    G.set(b, { x: x0, y: y0, scale: 0.4, opacity: 0 });
    const tl = G.timeline({ onComplete: () => { b.remove(); if (flight && flight.b === b) flight = null; } });
    flight = { tl, b };
    tl.to(b, { scale: 1, opacity: 1, y: y0 + 6, duration: wind, ease: "power2.out" })
      .to(p, {
        t: 1, duration: PASS_MS / 1000 - wind, ease: "sine.inOut",
        onUpdate: () => {
          // A seat can still be sliding when the bomb is thrown at it: aim live.
          const r = toEl.getBoundingClientRect();
          if (r.width) { x1 = r.left + r.width / 2; y1 = r.top + r.height / 2; }
          // quadratic bezier with the control point lifted above the midpoint = a lob
          const mx = (x0 + x1) / 2, my = Math.min(y0, y1) - Math.max(60, Math.hypot(x1 - x0, y1 - y0) * 0.3);
          const k = p.t, ik = 1 - k;
          const x = ik * ik * x0 + 2 * ik * k * mx + k * k * x1;
          const y = ik * ik * (y0 + 6) + 2 * ik * k * my + k * k * y1;
          G.set(b, { x, y, rotation: k * 360, scale: 1 + Math.sin(k * Math.PI) * 0.45 });
        }
      })
      .call(() => { sparkBurst(x1, y1, 6, "#ffd166"); if (onLand) onLand(); })
      .to(b, { scaleX: 1.35, scaleY: 0.7, duration: 0.06, ease: "power2.out" })
      .to(b, { scaleX: 0.7, scaleY: 0.7, opacity: 0, duration: 0.13, ease: "power1.in" });
    return true;
  }

  /* ---------------- explosion: shockwave ring + ember shower ---------------- */
  function explosion(originEl) {
    const o = originEl || document.getElementById("bombWrap");
    if (!G || REDUCED || !o) return;
    const r = o.getBoundingClientRect();
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    const ring = document.createElement("div");
    ring.className = "shockwave";
    G.set(ring, { x: cx, y: cy });
    sparkLayer().appendChild(ring);
    G.fromTo(ring, { scale: 0.2, opacity: 0.95 }, { scale: 9, opacity: 0, duration: 0.7, ease: "expo.out", onComplete: () => ring.remove() });
    for (let i = 0; i < 16; i++) {
      const e = document.createElement("div");
      e.className = "ember";
      e.style.background = ["#ffb703", "#ff4d6d", "#ff7b54", "#ffd166"][i % 4];
      G.set(e, { x: cx, y: cy });
      sparkLayer().appendChild(e);
      const a = Math.random() * Math.PI * 2, v = 90 + Math.random() * 190;
      G.to(e, { x: cx + Math.cos(a) * v, duration: 0.8, ease: "power2.out" });
      G.to(e, { y: cy + Math.sin(a) * v * 0.6 + 130, duration: 0.8, ease: "power1.in", opacity: 0, scale: 0.3, onComplete: () => e.remove() });
    }
    if (fog && moodNow === "game") {   // one hot flash through the fog
      try {
        fog.setOptions({ midtoneColor: 0xffe08a, speed: 4 });
        setTimeout(() => { lastHeat = -1; try { fog.setOptions(moodFor("game")); } catch (e) {} }, 550);
      } catch (e) {}
    }
  }

  /* ---------------- react-bits ports ---------------- */
  /* ClickSpark: tiny rays from every tap/click — cheap, satisfying, universal */
  let sparkEl = null;
  function sparkLayer() {
    if (!sparkEl) { sparkEl = document.createElement("div"); sparkEl.className = "spark-layer"; document.body.appendChild(sparkEl); }
    return sparkEl;
  }
  function sparkBurst(x, y, n = 8, color = "#ffd166") {
    if (!G || REDUCED) return;
    for (let i = 0; i < n; i++) {
      const s = document.createElement("div");
      s.className = "spark";
      s.style.background = color;
      G.set(s, { x, y, rotation: (360 / n) * i + Math.random() * 20 });
      sparkLayer().appendChild(s);
      G.to(s, {
        x: x + Math.cos(((360 / n) * i) * Math.PI / 180) * (18 + Math.random() * 22),
        y: y + Math.sin(((360 / n) * i) * Math.PI / 180) * (18 + Math.random() * 22),
        scaleX: 0.1, opacity: 0, duration: 0.45, ease: "power2.out", onComplete: () => s.remove()
      });
    }
  }
  function bootClickSpark() {
    if (!G || REDUCED) return;
    document.addEventListener("pointerdown", e => {
      if (!e.isTrusted) return;
      const t = /** @type {Element|null} */ (e.target instanceof Element ? e.target : null);
      const b = t && t.closest("button, .btn, .nav-item, .shop-item");
      // Sparks in the room's own colour — the same accent the bloom, the
      // focus ring and the page furniture are using on this screen.
      if (b) sparkBurst(e.clientX, e.clientY, 7, accentNow);
    }, { passive: true });
  }

  /* GridLight (react-bits SpotlightCard, grid-scoped rather than card-scoped).
     One spotlight tracks the cursor across the WHOLE grid, so cards brighten as
     it approaches instead of each card lighting itself in isolation — which is
     what makes a wall of cards feel like one surface.

     Deliberately ONE delegated listener writing TWO custom properties on the
     grid: a per-card listener would mean 40 listeners and 40 layers for the
     same effect (design law L5). rAF-throttled; CSS does the painting. */
  /* Two surfaces want it now — the shop shelf and the leaderboard's ranked
     list — and they want the identical behavior, so it is one function over a
     list of ids rather than a second copy with a different element in it. */
  const GRID_LIGHT_IDS = ["shopGrid", "lbList", "rwPanels", "patchList"];
  function bootGridLight() {
    if (!G || REDUCED || !FINE_POINTER) return;
    GRID_LIGHT_IDS.forEach(id => {
      const grid = document.getElementById(id);
      if (!grid) return;
      let raf = 0, lastX = 0, lastY = 0;
      const apply = () => {
        raf = 0;
        const r = grid.getBoundingClientRect();
        if (!r.width) return;
        grid.style.setProperty("--gx", (((lastX - r.left) / r.width) * 100).toFixed(2) + "%");
        grid.style.setProperty("--gy", (((lastY - r.top) / r.height) * 100).toFixed(2) + "%");
      };
      grid.addEventListener("pointermove", e => {
        lastX = e.clientX; lastY = e.clientY;
        grid.classList.add("grid-lit");
        if (!raf) raf = requestAnimationFrame(apply);
      }, { passive: true });
      grid.addEventListener("pointerleave", () => grid.classList.remove("grid-lit"), { passive: true });
    });
  }

  /* Magnet: primary CTAs lean toward the cursor (desktop only, ±5px — subtle) */
  function bootMagnet() {
    if (!G || REDUCED || !FINE_POINTER) return;
    document.addEventListener("pointermove", e => {
      const mt = /** @type {Element|null} */ (e.target instanceof Element ? e.target : null);
      const b = /** @type {HTMLButtonElement|null} */ (mt && mt.closest(".home-actions .btn, .start-bar .btn.primary, #dailyStartBtn, .shop-case .btn.primary, .chest-card .cc-primary"));
      document.querySelectorAll(".magnet-on").forEach(el => {
        if (el !== b) { el.classList.remove("magnet-on"); G.to(el, { x: 0, y: 0, duration: 0.45, ease: "elastic.out(1,0.4)" }); }
      });
      if (!b || b.disabled) return;
      b.classList.add("magnet-on");
      const r = b.getBoundingClientRect();
      G.to(b, {
        x: (e.clientX - (r.left + r.width / 2)) * 0.12,
        y: (e.clientY - (r.top + r.height / 2)) * 0.18,
        duration: 0.3, ease: "power2.out"
      });
    }, { passive: true });
  }

  /* CountUp: number pills roll to their new value instead of snapping */
  /* Gold balances run to six figures now, so the counter formats with thousands
     separators — "184,250" reads at a glance, "184250" does not. `fmt` lets a
     caller opt out (e.g. a rank, where separators would be wrong). */
  const groupNum = n => Math.round(n).toLocaleString("en-US");
  function countTo(el, from, to, ms = 700, fmt = groupNum) {
    if (!el) return;
    if (!G || REDUCED || from === to) { el.textContent = fmt(to); return; }
    const o = { v: from };
    G.killTweensOf(o);
    G.to(o, { v: to, duration: ms / 1000, ease: "power2.out", onUpdate: () => { el.textContent = fmt(o.v); } });
  }

  /* ---------------- Odometer: rolling digits ----------------
     A balance that snaps from 120,000 to 117,500 tells you the number changed
     but not that you SPENT something. Each digit is a 0-9 strip translated on
     the Y axis, so the change reads as physical wheels. Trailing digits are
     delayed slightly so the number settles right-to-left the way a real
     odometer does, instead of every wheel stopping on the same frame.

     Rebuilds its DOM only when the digit COUNT changes — re-rendering ten
     spans per digit on every tick would cost more than the effect is worth.

     ACCESSIBILITY: a wheel stack's textContent is every digit of every strip
     ("0123456789012..."), which is exactly what a screen reader would read
     out. So the visible wheels are aria-hidden and the real, formatted value
     is carried alongside them in a visually-hidden span. Never remove that
     span to "simplify" the markup — it is the only thing assistive tech sees.

     STRUCTURE MATTERS: the translated element must be an INNER strip, not the
     .odo-d window itself. Translating the element that owns `overflow:hidden`
     moves the window and its contents together, so no digit is ever selected —
     every wheel just sits offset showing a stray "0". */
  const ODO_DIGITS = '<span class="odo-strip"><i>0</i><i>1</i><i>2</i><i>3</i><i>4</i><i>5</i><i>6</i><i>7</i><i>8</i><i>9</i></span>';
  function odometer(el, from, to, { ms = 650, prefix = "" } = {}) {
    if (!el) return;
    const target = Math.round(Number(to) || 0);
    const s = target.toLocaleString("en-US");
    if (!G || REDUCED) { el.textContent = prefix + s; el.removeAttribute("data-odo-sig"); return; }
    const sig = prefix + "|" + s.length;
    if (el.dataset.odoSig !== sig) {
      el.dataset.odoSig = sig;
      el.innerHTML = `<span class="odo-sr"></span><span class="odo-wheels" aria-hidden="true">`
        + (prefix ? `<span class="odo-s">${prefix}</span>` : "")
        + [...s].map(ch => /\d/.test(ch)
            ? `<span class="odo-d">${ODO_DIGITS}</span>`
            : `<span class="odo-s">${ch}</span>`).join("")
        + `</span>`;
    }
    // the accessible value is updated every time, even when the wheel count
    // (and therefore the DOM) is unchanged
    const sr = el.querySelector(".odo-sr");
    if (sr) sr.textContent = prefix + s;
    const digits = [...s].filter(c => /\d/.test(c));
    const strips = el.querySelectorAll(".odo-d > .odo-strip");
    strips.forEach((strip, i) => {
      const v = Number(digits[i]);
      if (Number.isNaN(v)) return;
      // the strip is 10 digits tall, so -10% per digit lands exactly one digit
      G.to(strip, { yPercent: -10 * v, duration: ms / 1000, ease: "power4.out",
                    delay: Math.min(0.12, i * 0.025), overwrite: "auto" });
    });
  }

  /* Delta chip: a "-🪙 2,500" token that physically flies from the control you
     pressed to the balance it changed, so the cause and the effect are visibly
     the same event. Reuses bombPass's quadratic-bezier lob rather than
     inventing a second arc.

     `from` may be an element OR a plain {x,y} point. The point form matters:
     a purchase re-renders the grid, so by the time the server confirms, the
     card that was clicked is a detached node whose rect is all zeroes. Callers
     capture the origin at click time and pass the point. */
  function deltaChip(from, toEl, text, kind = "spend") {
    if (!G || REDUCED || !from || !toEl) return;
    const tr = toEl.getBoundingClientRect();
    if (!tr.width) return;
    let x0, y0;
    if (typeof from.x === "number" && typeof from.y === "number") { x0 = from.x; y0 = from.y; }
    else {
      const fr = from.getBoundingClientRect();
      if (!fr.width) return;
      x0 = fr.left + fr.width / 2; y0 = fr.top + fr.height / 2;
    }
    const x1 = tr.left + tr.width / 2, y1 = tr.top + tr.height / 2;
    const c = document.createElement("div");
    c.className = "delta-chip " + (kind === "gain" ? "gain" : "spend");
    c.textContent = text;
    sparkLayer().appendChild(c);
    G.set(c, { x: x0, y: y0, xPercent: -50, yPercent: -50, scale: 0.7, opacity: 0 });
    const mx = (x0 + x1) / 2, my = Math.min(y0, y1) - Math.max(70, Math.hypot(x1 - x0, y1 - y0) * 0.28);
    const p = { t: 0 };
    G.timeline({ onComplete: () => c.remove() })
      .to(c, { opacity: 1, scale: 1, duration: 0.16, ease: "back.out(2)" })
      .to(p, {
        t: 1, duration: 0.62, ease: "power2.inOut",
        onUpdate: () => {
          const k = p.t, ik = 1 - k;
          G.set(c, {
            x: ik * ik * x0 + 2 * ik * k * mx + k * k * x1,
            y: ik * ik * y0 + 2 * ik * k * my + k * k * y1
          });
        }
      }, "-=0.04")
      .to(c, { opacity: 0, scale: 0.55, duration: 0.18, ease: "power2.in" }, "-=0.18");
  }

  /* elastic pill/badge pop — replaces the plain CSS bump when GSAP is around */
  function pulse(el, scale = 1.22) {
    if (!el) return;
    if (!G || REDUCED) { el.classList.remove("bump"); void el.offsetWidth; el.classList.add("bump"); return; }
    G.fromTo(el, { scale: 1 }, { scale, duration: 0.14, ease: "power2.out", yoyo: true, repeat: 1, clearProps: "scale" });
  }

  /* confetti rain for the victory screen */
  function confetti(n = 44) {
    if (!G || REDUCED) return;
    const colors = ["#ffb703", "#ff4d6d", "#3ddc97", "#7c5cff", "#4cc9f0", "#ffd166"];
    const w = innerWidth;
    for (let i = 0; i < n; i++) {
      const c = document.createElement("div");
      c.className = "confetto";
      c.style.background = colors[i % colors.length];
      const x = Math.random() * w;
      G.set(c, { x, y: -20 - Math.random() * 80, rotation: Math.random() * 360, scale: 0.7 + Math.random() * 0.8 });
      sparkLayer().appendChild(c);
      G.to(c, {
        y: innerHeight + 40, x: x + (Math.random() * 160 - 80),
        rotation: "+=" + (Math.random() * 540 - 270),
        duration: 1.7 + Math.random() * 1.4, delay: Math.random() * 0.7,
        ease: "power1.in", onComplete: () => c.remove()
      });
    }
  }
  function standingsReveal() {
    if (!G || REDUCED) return;
    const rows = document.querySelectorAll("#standings .row");
    // After the trophy and the winner's name, and the same way up they came.
    if (rows.length) G.fromTo(rows, { opacity: 0, y: 12 }, { opacity: 1, y: 0, duration: 0.4, ease: "power3.out", delay: 0.38, stagger: 0.07, clearProps: "opacity,transform" });
  }

  /* stagger-pop for freshly rendered grids (shop cards, lobby list, leaderboard)
     Transform and opacity only: the clip-path wipe that used to ride along cut
     every card's glow off until the last frame, where it popped back on. */
  /* `sel` is a selector, or the elements themselves — the shop pages its grid
     and has to reveal the page rather than everything the selector would find
     (see revealShopPage in game.js). */
  function gridReveal(sel, y = 12) {
    if (!G || REDUCED) return;
    const els = typeof sel === "string" ? document.querySelectorAll(sel) : sel;
    if (!els || !els.length) return;
    // Cards carry a CSS transition on transform for hover. Left on, it restarts
    // on every frame GSAP writes, so the entrance trails behind itself. It goes
    // back a frame AFTER the transform is cleared, or clearing it would start one.
    const restore = () => requestAnimationFrame(() => requestAnimationFrame(() => {
      for (const el of els) if (!G.isTweening(el)) el.style.transition = "";
    }));
    G.fromTo(els,
      { opacity: 0, y, scale: 0.97, transition: "none" },
      { opacity: 1, y: 0, scale: 1,
        duration: MOTION.arrive.d, ease: "power3.out",
        // A total, not a gap per card: a full shelf used to take a second to deal.
        stagger: { amount: Math.min(0.24, els.length * MOTION.stagger), from: "start" },
        clearProps: "opacity,transform", onComplete: restore });
  }

  /* ---- small changes, in place ----
     Web Animations on the individual `translate` / `scale` properties, so they
     never fight a hover, a tilt or a GSAP tween over `transform`, and leave no
     inline style behind when they end or are interrupted. */
  const canAnimate = () => !reducedMotionNow() && !!Element.prototype.animate;
  const EASE_OUT = "cubic-bezier(.22,1,.36,1)";

  /* Whatever `mutate` does to the layout, the things that moved travel to
     their new places instead of jumping there. `find` runs before and after. */
  function glide(find, mutate, ms = 320) {
    if (!canAnimate()) return mutate();
    const was = new Map();
    for (const el of find()) {
      const r = el.getBoundingClientRect();
      if (r.width) was.set(el, r);
      if (el._glide) el._glide.cancel();
    }
    const out = mutate();
    for (const el of find()) {
      const a = was.get(el), b = a && el.getBoundingClientRect();
      if (!b || !b.width) continue;
      const dx = a.left - b.left, dy = a.top - b.top;
      if (Math.abs(dx) + Math.abs(dy) < 1) continue;
      if ((a.top > innerHeight && b.top > innerHeight) || (a.bottom < 0 && b.bottom < 0)) continue;
      el._glide = el.animate([{ translate: `${dx}px ${dy}px` }, { translate: "0px 0px" }], { duration: ms, easing: EASE_OUT });
    }
    return out;
  }
  /* New content in a frame that stayed where it was. */
  function arrive(sel, { x = 0, y = 8, ms = 260, delay = 0, each = 0 } = {}) {
    if (!canAnimate()) return;
    const els = typeof sel === "string" ? document.querySelectorAll(sel) : sel;
    let i = 0;
    for (const el of els) {
      el.animate([{ opacity: 0, translate: `${x}px ${y}px` }, { opacity: 1, translate: "0px 0px" }],
        { duration: ms, delay: delay + Math.min(240, each * i++), easing: EASE_OUT, fill: "backwards" });
    }
  }
  /* The one control whose state just changed: a small landing, nothing else. */
  function settle(el) {
    if (!el || !canAnimate()) return;
    el.animate([{ scale: 0.9 }, { scale: 1 }], { duration: 320, easing: "cubic-bezier(.34,1.4,.64,1)" });
  }

  /* The missing half of gridReveal: content used to be replaced by a hard
     innerHTML cut and then animated IN, so a tab switch flashed an empty grid.
     Exits are deliberately faster than entrances — a slow exit reads as the UI
     hesitating. Returns a promise so the caller can swap at the right moment;
     resolves immediately when there is nothing to animate. */
  function gridExit(sel) {
    return /** @type {Promise<void>} */ (new Promise(resolve => {
      if (!G || REDUCED) return resolve();
      const els = document.querySelectorAll(sel);
      if (!els.length) return resolve();
      G.killTweensOf(els);
      // `amount` (total) not `each` (per-item): with `each`, a 16-card grid
      // takes 0.14 + 16*0.018 = ~0.41s to clear, blowing the 300ms tab-switch
      // budget on exactly the grids that are busiest. `amount` distributes a
      // fixed total, so the exit costs the same whether there are 4 cards or 40.
      G.to(els, {
        opacity: 0, y: -10, scale: 0.985,
        duration: 0.13, ease: "power2.in",
        stagger: { amount: 0.08, from: "end" },
        onComplete: resolve
      });
      // never let a dropped frame strand the grid mid-exit
      setTimeout(resolve, 260);
    }));
  }

  /* Flip the active-tab pill so it MORPHS between tabs instead of two
     unrelated fades. Caller mutates the DOM inside `mutate`. */
  function flipTabs(sel, mutate) {
    if (!G || REDUCED || !window.Flip) { mutate(); return; }
    try {
      const state = Flip.getState(sel);
      mutate();
      Flip.from(state, { duration: MOTION.panel.d, ease: MOTION.panel.e, absolute: true });
    } catch (e) { mutate(); }
  }

  /* ---------------- scroll choreography (ScrollTrigger + Lenis) ----------------
     Restraint is the whole game here: parallax on a shopping grid goes wrong
     fast. The budget is 8px of drift on the card artwork and nothing else.

     Everything runs through ONE ScrollTrigger.batch rather than a trigger per
     card — 40 triggers on a grid that re-renders on every filter keystroke is
     how a scroll system starts costing more than it delivers. */
  let shopScrollBuilt = false;
  function shopScroll() {
    if (!G || REDUCED || !window.ScrollTrigger) return;
    scrollTriggerOn();
    const wrap = document.getElementById("shopTabsWrap");
    // Sticky category rail: the border only appears once it is actually stuck,
    // so a rail at rest has no floating chrome around it.
    if (wrap && !shopScrollBuilt) {
      ScrollTrigger.create({
        trigger: wrap, start: "top 60px", end: 99999,
        onToggle: self => wrap.classList.toggle("stuck", self.isActive)
      });
      shopScrollBuilt = true;
    }
    refreshShopScroll();
  }
  /* Card-art drift. ONE scrubbed trigger writes a single custom property on
     the grid; CSS gives alternating columns different depth multipliers, so
     the parallax is per-card visually but costs one trigger and zero per-card
     JavaScript. That matters because the grid is rebuilt on every filter
     keystroke — anything holding per-card references would have to be torn
     down and rebuilt each time.

     Total travel is +/-8px. It reads as depth; more reads as drunk. */
  let driftTrigger = null;
  function refreshShopScroll() {
    if (!G || REDUCED || !window.ScrollTrigger || stState !== "on") return;
    const grid = document.getElementById("shopGrid");
    if (!grid) return;
    if (driftTrigger) { try { driftTrigger.kill(); } catch (e) {} driftTrigger = null; }
    // .feat-offer is the Featured storefront's own card shape — same drift, same
    // single trigger; only the class differs (see style.css "card-art drift").
    if (!grid.querySelector(".shop-item, .feat-offer")) { ScrollTrigger.refresh(); return; }
    driftTrigger = ScrollTrigger.create({
      trigger: grid, start: "top bottom", end: "bottom top", scrub: 0.5,
      onUpdate: self => grid.style.setProperty("--drift", ((self.progress - 0.5) * 16).toFixed(2) + "px")
    });
    ScrollTrigger.refresh();
  }

  /* correct-word celebration: sparks off the bomb, sized by streak */
  function correct(streak = 1) {
    if (!G || REDUCED) return;
    const b = document.getElementById("bombWrap");
    if (!b) return;
    const r = b.getBoundingClientRect();
    sparkBurst(r.left + r.width / 2, r.top + r.height / 2, Math.min(6 + streak * 2, 16), streak >= 3 ? "#ff4d6d" : "#3ddc97");
  }

  /* ---------------- boot ---------------- */
  function init() {
    bootPlugins();
    bootLenis();
    bootClickSpark();
    bootMagnet();
    bootGridLight();
    // fog waits until the browser is idle so game boot stays instant
    if (bgWanted) {
      if ("requestIdleCallback" in window) requestIdleCallback(() => bootFog(), { timeout: 2500 });
      else setTimeout(bootFog, 900);
    }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();

  return {
    MOTION, MOTION_TIER,
    lift: on(lift), drop: on(drop),
    reduced: reducedMotionNow,
    screenChange: on(screenChange),
    mood: on(mood),
    bombPass: on(bombPass),
    passMs,
    explosion: on(explosion),
    correct: on(correct),
    danger: on(danger),
    rarityFlash: on(rarityFlash),
    rarityHold: on(rarityHold),
    rarityRelease: on(rarityRelease),
    countTo: on(countTo),
    odometer: on(odometer),
    deltaChip: on(deltaChip),
    pulse: on(pulse),
    confetti: on(confetti),
    gridReveal: on(gridReveal),
    glide, arrive: on(arrive), settle: on(settle),
    gridExit: (sel) => { try { return gridExit(sel); } catch (e) { return Promise.resolve(); } },
    flipTabs: on(flipTabs),
    shopScroll: on(shopScroll),
    refreshShopScroll: on(refreshShopScroll),
    sparkBurst: on(sparkBurst),
    accent: () => accentNow,
    screenBloom: on(screenBloom),
    setBackdrop: on(setBackdrop),
    rest: on(rest),
    backdropOn: () => bgWanted,
    getStatus,
    retryBackdrop: on(retryBackdrop),
    onStatusChange
  };
})();
