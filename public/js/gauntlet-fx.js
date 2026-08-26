"use strict";
/* =====================================================================
   GAUNTLET FX — the ignition cinematic.

   WHAT THIS IS FOR
   The Gauntlet is no longer a tab. It is a thing that APPEARS, once a day,
   the moment you finish the Daily — and a mode that appears has to arrive
   like it means it, or it reads as a card that was always there and you
   simply had not scrolled to it.

   THE ONE RULE THAT MAKES IT WORK: IT IS NEVER THE SAME TWICE.
   Every entry point rolls a fresh combination — palette, title treatment,
   screen effect, glyph storm, ring count, tagline, kicker and sound. There
   are eight palettes, seven title treatments and seven screen effects, so
   the odds of seeing the same show twice in a row are about one in four
   hundred. A cinematic you have memorised is a loading screen.

   TWO LENGTHS, AND THE SECOND ONE IS THE INTERESTING ONE
     ignite()  — the full show, ~2.6s. Fired the first time the mode opens
                 in a session, and on demand from the 🎬 button.
     reprise() — ~0.9s. Every open after that. It is deliberately NOT the
                 same show at lower volume: it is a different, denser beat
                 that hands the screen straight back. The satisfaction on
                 the second visit is supposed to come from the screen being
                 more developed (the chest ladder, the last-run recap),
                 not from watching the same fireworks again. A cinematic
                 that plays every time you tap a section is a toll booth.

   HOUSE RULES OBSERVED (all of them load-bearing elsewhere in this repo)
     L1  nothing here is left running behind a screen nobody is looking at.
         Every node the roll builds is torn down when it ends, and skip()
         tears it down immediately.
     L4  transform and opacity only. No animated widths, no box-shadow
         spreads, no top/left.
     ·   prefers-reduced-motion is honoured by NOT PLAYING AT ALL — the
         reveal it precedes still happens, instantly. Reduced motion means
         no motion, not slower motion.
     ·   it never traps focus, never gates a decision and any input skips
         it. It is a flourish over a screen the player already asked for.

   It is a progressive enhancement in the strictest sense: game.js awaits
   the promise, and if this file fails to load the await resolves against
   `undefined` and the mode simply opens. Nothing in here is allowed to be
   the reason a run cannot start.
   ===================================================================== */
window.GauntletFX = (() => {
  const $ = id => document.getElementById(id);
  const reducedNow = () => !!(window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches);
  const rnd = (n) => Math.floor(Math.random() * n);
  const pick = (arr) => arr[rnd(arr.length)];
  const shuffle = (arr) => arr.slice().sort(() => Math.random() - 0.5);

  /* ---------------- the roll table ----------------
     Data, not code, so "the intro feels stale" is a pull request that adds
     a row rather than one that rewrites a timeline. */

  /* Eight palettes. `a` is the hero colour, `b` the accent, `c` the ground.
     They are all drawn from the game's own variables' families, so however
     wild the show gets it still looks like SpellBomb and not like a
     screensaver that wandered in. */
  const PALETTES = [
    { name: "magma",   a: "#ff4d6d", b: "#ffb703", c: "#2a1020" },
    { name: "void",    a: "#7c5cff", b: "#4cc9f0", c: "#140a2a" },
    { name: "toxic",   a: "#3ddc97", b: "#c6ff4d", c: "#07220f" },
    { name: "siren",   a: "#ff2d55", b: "#ff8a00", c: "#26060f" },
    { name: "ice",     a: "#4cc9f0", b: "#e8f9ff", c: "#04121f" },
    { name: "candy",   a: "#ff6bd6", b: "#ffd253", c: "#2a0a24" },
    { name: "ember",   a: "#ff6b3d", b: "#ffe066", c: "#231005" },
    { name: "abyss",   a: "#00d4b1", b: "#7c5cff", c: "#04141c" }
  ];

  /* How the words THE GAUNTLET arrive. Each is a CSS class on .gac-title
     and each animates per-letter off --i, so the treatment and the stagger
     are one decision rather than two. */
  const TREATMENTS = ["t-slam", "t-glitch", "t-wobble", "t-shatter", "t-typewriter", "t-spin", "t-zoom"];

  /* What happens to the SCREEN while that lands. These stack on the
     overlay root, and exactly one is chosen — two at once is noise, and
     noise is what "wacky" degrades into if nobody picks. */
  const EFFECTS = ["e-scan", "e-chroma", "e-strobe", "e-tilt", "e-punch", "e-warp", "e-vhs"];

  /* The storm. Six alphabets, so the debris blowing past is a different
     kind of debris every time. */
  const GLYPHSETS = [
    "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split(""),
    "abcdefghijklmnopqrstuvwxyz".split(""),
    "🔥💣💥⚡🎁🪙⭐🎖️".split(/(?=[\s\S])/u).filter(c => c.trim()),
    "!?#$%&*@§¶∆◊√π∑".split(""),
    "0123456789".split(""),
    "🅐🅑🅒🅓🅔🅕🅖🅗".split(/(?=[\s\S])/u).filter(c => c.trim())
  ];

  const KICKERS = [
    "TODAY'S DAILY OPENED THIS",
    "YOU TURNED THE KEY",
    "NINETY SECONDS WELL SPENT",
    "THE DOOR IS OPEN",
    "CLEARANCE GRANTED",
    "THE DAILY WAS THE WARM-UP",
    "WELCOME TO THE DEEP END"
  ];
  const TAGLINES = [
    "BANK IT · OR PUSH IT",
    "THREE LIVES. NO MERCY.",
    "THE DICTIONARY IS ARMED",
    "HOW DEEP DOES IT GO",
    "EVERY FIVE WORDS, ONE DECISION",
    "THE CLOCK ONLY GETS SHORTER",
    "CHESTS AT THE BOTTOM",
    "SPELL OR BE SPELLED"
  ];
  /* The reprise says something different — it is a re-entry, not an
     announcement, and repeating the announcement is what makes a second
     visit feel like a rerun. */
  const REPRISE_LINES = [
    "BACK IN",
    "AGAIN",
    "STILL OPEN",
    "ROUND TWO",
    "WHERE WERE WE",
    "READY WHEN YOU ARE"
  ];

  /* ---------------- state ----------------
     `live` is the teardown for whatever is currently on screen. There is
     never more than one show: a second call skips the first rather than
     layering onto it, because two cinematics at once is a bug that looks
     like a feature until somebody double-taps. */
  let live = null;
  let rolls = 0;
  let lastRoll = null;

  function el(id) { return $(id); }
  function clear(node) { if (node) node.innerHTML = ""; }

  /** One random show, as data. Exposed for tests: a cinematic whose variety
      cannot be asserted is a cinematic that can silently stop varying. */
  function roll(mode) {
    const pal = pick(PALETTES);
    return {
      mode,
      palette: pal,
      treatment: pick(TREATMENTS),
      effect: pick(EFFECTS),
      glyphs: pick(GLYPHSETS),
      rings: 1 + rnd(4),
      density: mode === "reprise" ? 0 : 16 + rnd(22),
      kicker: pick(KICKERS),
      tag: pick(TAGLINES),
      reprise: pick(REPRISE_LINES),
      spin: Math.random() < 0.5 ? 1 : -1,
      barsFrom: Math.random() < 0.5 ? "h" : "v"
    };
  }

  /* ---------------- sound ----------------
     Routed through the game's own AudioFX so the master volume, the mute
     and the ducking all still apply. Randomised in the same breath as the
     visuals, and every call is optional-chained: this file must never be
     the reason a screen throws. */
  function boom(r) {
    /* Deliberately NOT read off `window`: game.js declares AudioFX as a
       top-level `const` in a classic script, so it lives in the global
       lexical environment and never reaches the global object. Reading it
       off the window returns undefined and silently swallows the whole cue.
       `typeof` guards the temporal dead zone for a page that loaded this
       without game.js. */
    const A = typeof AudioFX !== "undefined" ? AudioFX : null;
    if (!A || !A.play) return;
    try {
      if (r.mode === "reprise") { A.play("ui_page_open", { vol: .16 }); A.play("ui_success", { vol: .18, when: .06 }); return; }
      A.play(pick(["countdown_start", "game_start", "sudden_death"]), { vol: .34 });
      A.play(pick(["bomb_explosion", "boss_word", "rare_unlock"]), { vol: .26, when: .34 });
      A.play(pick(["difficulty_up", "streak_bonus", "personal_best"]), { vol: .3, when: .92 });
    } catch (e) { /* the show is never worth an exception */ }
  }

  /* ---------------- builders ---------------- */

  function buildTitle(node, text, r) {
    clear(node);
    node.className = "gac-title " + r.treatment;
    // Per-letter spans so every treatment can stagger off --i without any of
    // them needing to know how long the word is.
    [...text].forEach((ch, i) => {
      const s = document.createElement("span");
      s.className = "gact" + (ch === " " ? " sp" : "");
      s.style.setProperty("--i", String(i));
      s.textContent = ch === " " ? " " : ch;
      node.appendChild(s);
    });
  }

  function buildStorm(node, r) {
    clear(node);
    if (!r.density) return;
    for (let i = 0; i < r.density; i++) {
      const g = document.createElement("i");
      g.textContent = pick(r.glyphs);
      // Every glyph gets its own lane, delay, duration, drift and spin, so
      // the storm never reads as a loop even at forty of them.
      g.style.setProperty("--x", (Math.random() * 100).toFixed(2) + "vw");
      g.style.setProperty("--dx", (Math.random() * 40 - 20).toFixed(1) + "vw");
      g.style.setProperty("--d", (Math.random() * 0.9).toFixed(2) + "s");
      g.style.setProperty("--t", (0.9 + Math.random() * 1.5).toFixed(2) + "s");
      g.style.setProperty("--r", (Math.random() * 720 - 360).toFixed(0) + "deg");
      g.style.setProperty("--s", (0.6 + Math.random() * 1.9).toFixed(2));
      g.style.setProperty("--o", (0.25 + Math.random() * 0.6).toFixed(2));
      node.appendChild(g);
    }
  }

  function buildRings(node, r) {
    clear(node);
    for (let i = 0; i < r.rings; i++) {
      const ring = document.createElement("i");
      ring.style.setProperty("--d", (i * 0.16).toFixed(2) + "s");
      node.appendChild(ring);
    }
  }

  /* The stat rail. Real numbers off the summary the server already sent —
     a cinematic that shows your own record is about you, and one that shows
     nothing is a splash screen. */
  function buildStats(node, summary) {
    clear(node);
    const g = summary || {};
    const rows = [];
    if (g.bestDepth) rows.push(["DEEPEST", g.bestDepth]);
    if (g.bestRank && g.bestRank.title) rows.push(["RANK", (g.bestRank.ico || "") + " " + g.bestRank.title]);
    if (g.runs) rows.push(["RUNS", g.runs]);
    const openRungs = (g.chestLadder || []).filter(x => !x.got).length;
    if (openRungs) rows.push(["CHESTS OPEN", openRungs]);
    if (!rows.length) rows.push(["FIRST RUN", "EVER"]);
    // Three at most. A fourth tile wraps to a row of its own on a phone and
    // a lopsided 3+1 rail reads as a layout bug rather than a flourish.
    rows.slice(0, 3).forEach(([k, v], i) => {
      const d = document.createElement("div");
      d.className = "gacs";
      d.style.setProperty("--i", String(i));
      d.innerHTML = '<span></span><b></b>';
      d.querySelector("span").textContent = k;
      d.querySelector("b").textContent = String(v);
      node.appendChild(d);
    });
  }

  /* ---------------- the show ---------------- */

  function teardown(root) {
    if (!root) return;
    root.hidden = true;
    root.className = "ga-cinema";
    root.style.cssText = "";
    ["gaCinemaStorm", "gaCinemaRings", "gaCinemaStats", "gaCinemaTitle"].forEach(id => clear(el(id)));
    ["gaCinemaKicker", "gaCinemaTag"].forEach(id => { const n = el(id); if (n) n.textContent = ""; });
  }

  /** Stop whatever is playing right now and settle immediately. */
  function skip() { if (live) live(); }

  function play(mode, { summary = null } = {}) {
    const root = el("gaCinema");
    // No overlay in the document (a stripped page, an old cache) or the
    // player has asked for no motion: resolve instantly. The caller reveals
    // the mode either way.
    if (!root || reducedNow()) return Promise.resolve(null);
    if (live) live();                 // never two shows at once

    const r = roll(mode);
    rolls++; lastRoll = r;

    root.hidden = false;
    root.className = "ga-cinema on " + r.effect + " m-" + mode;
    root.style.setProperty("--ga-a", r.palette.a);
    root.style.setProperty("--ga-b", r.palette.b);
    root.style.setProperty("--ga-c", r.palette.c);
    root.style.setProperty("--ga-spin", String(r.spin));
    root.dataset.bars = r.barsFrom;
    root.dataset.palette = r.palette.name;

    buildRings(el("gaCinemaRings"), r);
    buildStorm(el("gaCinemaStorm"), r);

    if (mode === "reprise") {
      // Denser, shorter, and it names the thing it is handing back rather
      // than announcing it again.
      el("gaCinemaKicker").textContent = r.reprise;
      buildTitle(el("gaCinemaTitle"), "GAUNTLET", r);
      el("gaCinemaTag").textContent = "";
      buildStats(el("gaCinemaStats"), summary);
    } else {
      el("gaCinemaKicker").textContent = "🔓 " + r.kicker;
      buildTitle(el("gaCinemaTitle"), "THE GAUNTLET", r);
      el("gaCinemaTag").textContent = r.tag;
      buildStats(el("gaCinemaStats"), summary);
    }

    boom(r);

    const dur = mode === "reprise" ? 900 : 2600;
    return new Promise(resolve => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        window.removeEventListener("pointerdown", skipOn, true);
        window.removeEventListener("keydown", skipOn, true);
        live = null;
        // One frame of fade rather than a hard cut, then the nodes go. The
        // teardown is unconditional: this is the only place the overlay's
        // forty animated children are allowed to stop existing.
        root.classList.add("out");
        setTimeout(() => { teardown(root); resolve(r); }, 180);
      };
      const timer = setTimeout(finish, dur);
      /* Any input at all skips it — and the input that skips it does NOTHING
         ELSE. Capture phase plus stopPropagation, because the press that
         dismisses an overlay must not also reach the page behind it: without
         this, the Escape that skips the show would go straight on to throw
         the nav sheet open, and the tap that skipped it would land on
         whatever button happened to be underneath. Pressing something to
         dismiss a thing should leave you exactly where you were. */
      const skipOn = e => { try{ e.stopPropagation(); e.preventDefault(); }catch(err){} finish(); };
      window.addEventListener("pointerdown", skipOn, true);
      window.addEventListener("keydown", skipOn, true);
      const off = () => {
        window.removeEventListener("pointerdown", skipOn, true);
        window.removeEventListener("keydown", skipOn, true);
      };
      live = () => { off(); finish(); };
    });
  }

  return {
    ignite: (opts) => { try { return play("ignition", opts || {}); } catch (e) { return Promise.resolve(null); } },
    reprise: (opts) => { try { return play("reprise", opts || {}); } catch (e) { return Promise.resolve(null); } },
    skip,
    playing: () => !!live,
    rolls: () => rolls,
    lastRoll: () => lastRoll,
    // exposed so a test can assert the variety is real rather than nominal
    TABLE: { PALETTES, TREATMENTS, EFFECTS, KICKERS, TAGLINES, REPRISE_LINES }
  };
})();
