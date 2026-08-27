"use strict";
/* =====================================================================
   WORD RUSH FX — the match opening.

   WHAT THIS IS FOR
   Word Rush started the way a form starts: a countdown appeared over a board
   that was already sitting there. The Gauntlet gets a film when it opens and
   Word Rush got a number, which is the wrong way round — the Gauntlet is a
   mode you unlock once a day, and this is the one people are racing their
   friends in.

   WHAT IT IS NOT: a title card. A cinematic that says the name of the mode
   over a picture of nothing is a splash screen, and a splash screen is a toll
   booth you pay every match. This one is about THIS BOARD: the seven letters
   you are about to play come out of the storm and slam into their seats, the
   centre ignites because it is the letter every word has to start with, and
   the strip underneath says what is actually hiding in there. Every match has
   different letters, so it has real content every time by construction.

   THE ONE RULE THAT MAKES IT WORK: IT IS NEVER THE SAME TWICE.
   Palette, how the letters arrive, the screen effect, the storm, the kicker
   and the tagline are all rolled fresh. Six palettes × five arrivals × six
   effects is over a thousand combinations before the copy is counted.

   IT NEVER COSTS THE PLAYER A SECOND OF THEIR ROUND
   The server gives the intro RUSH_INTRO_MS (4.6s) and starts the clock at a
   fixed instant regardless of what the client is doing. So this is
   DEADLINE-DRIVEN, not duration-driven: `open()` is told when the round
   begins, reserves the countdown out of that, and fits itself into whatever
   is left. Too little left — a late join, a slow load, a resync into a round
   already running — and it does not play at all. The round is the thing; this
   is decoration over the wait in front of it.

   HOUSE RULES OBSERVED (all load-bearing elsewhere in this repo)
     L1  nothing is left running behind a screen nobody is looking at. Every
         node the roll builds is torn down when it ends, and skip() tears it
         down immediately.
     L4  transform and opacity only.
     ·   prefers-reduced-motion is honoured by NOT PLAYING AT ALL. The round
         starts on time either way.
     ·   it never traps focus, never gates anything, and any input skips it —
         and the input that skips it does nothing else.

   Progressive enhancement in the strictest sense: word-rush.js calls this
   inside a try/catch and ignores the result. If the file fails to load, the
   round opens exactly as it always did.
   ===================================================================== */
window.RushFX = (() => {
  const $ = id => document.getElementById(id);
  const reducedNow = () => !!(window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches);
  const rnd = n => Math.floor(Math.random() * n);
  const pick = arr => arr[rnd(arr.length)];

  /* ---------------- the roll table ----------------
     Data, not code, so "the opening feels stale" is a pull request that adds
     a row rather than one that rewrites a timeline. */

  /* Six palettes. All honey-adjacent — this is Word Rush, not the arena, and
     however wild the roll gets it has to still look like the mode it is
     opening. `a` is the hero, `b` the accent, `c` the ground. */
  const PALETTES = [
    { name: "honey",  a: "#ffb703", b: "#ff7a45", c: "#1a1030" },
    { name: "amber",  a: "#ffd166", b: "#ff4d6d", c: "#241238" },
    { name: "nectar", a: "#ffe08a", b: "#3dd598", c: "#12102a" },
    { name: "ember",  a: "#ff9e57", b: "#ffe066", c: "#26120b" },
    { name: "royal",  a: "#c9a227", b: "#7c5cff", c: "#150e2e" },
    { name: "hive",   a: "#f6c445", b: "#4cc9f0", c: "#101a2e" }
  ];

  /* HOW THE SEVEN LETTERS ARRIVE. Each is a CSS class on the comb, and each
     animates per-hex off --i, so the arrival and its stagger are one decision
     rather than two. */
  const ARRIVALS = ["a-slam", "a-spiral", "a-cascade", "a-swarm", "a-fold"];

  /* What happens to the SCREEN while that lands. Exactly one is chosen — two
     at once is noise, and noise is what "cinematic" degrades into if nobody
     picks. */
  const EFFECTS = ["e-scan", "e-chroma", "e-punch", "e-warp", "e-bloom", "e-tilt"];

  /* The storm the letters come out of. Always letters here (never emoji, the
     way the Gauntlet's is) because the thing being announced is a word game
     and the debris should be the raw material. */
  const GLYPHSETS = [
    "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split(""),
    "abcdefghijklmnopqrstuvwxyz".split(""),
    "AEIOUYAEIOUYSTRNL".split("")
  ];

  const KICKERS = [
    "SEVEN LETTERS", "ONE HONEYCOMB", "SAME BOARD, EVERYONE",
    "NO SHUFFLE. NO EXCUSES.", "EYES DOWN", "THE HIVE IS OPEN"
  ];
  const TAGLINES = [
    "SIXTY SECONDS · GO",
    "EVERY WORD STARTS WITH THE MIDDLE",
    "FIND MORE THAN THEY DO",
    "ALL SEVEN = PANGRAM",
    "THE CLOCK DOES NOT WAIT",
    "TYPE FASTER THAN THEM"
  ];

  /* ---------------- state ----------------
     `live` is the teardown for whatever is on screen. There is never more
     than one show: a second call skips the first rather than layering onto
     it, because two cinematics at once is a bug that looks like a feature
     until somebody double-taps. */
  let live = null;
  let rolls = 0;
  let lastRoll = null;

  function clear(node) { if (node) node.innerHTML = ""; }

  /** One random show, as data. Exposed for tests: variety that cannot be
      asserted is variety that can silently stop happening. */
  function roll() {
    return {
      palette: pick(PALETTES),
      arrival: pick(ARRIVALS),
      effect: pick(EFFECTS),
      glyphs: pick(GLYPHSETS),
      density: 18 + rnd(20),
      rings: 2 + rnd(3),
      kicker: pick(KICKERS),
      tag: pick(TAGLINES),
      spin: Math.random() < 0.5 ? 1 : -1
    };
  }

  /* ---------------- builders ---------------- */

  /* THE BOARD, in its real seats. Same seven cells in the same seven places
     the live comb uses — this is a preview of the thing you are about to
     play, not a decorative hexagon pattern, so the letters have to be the
     letters and the centre has to be the centre. */
  const SEAT_CLASS = ["p0", "p1", "p2", "center", "p3", "p4", "p5"];
  function buildComb(node, board, r) {
    clear(node);
    if (!node) return;
    node.className = "rfx-comb " + r.arrival;
    const outer = (board && board.outer) || [];
    const cells = [outer[0], outer[1], outer[2], board && board.center, outer[3], outer[4], outer[5]];
    cells.forEach((ch, i) => {
      const b = document.createElement("i");
      b.className = "rfxh " + SEAT_CLASS[i] + (i === 3 ? " ctr" : "");
      b.style.setProperty("--i", String(i));
      b.textContent = String(ch || "").toUpperCase();
      node.appendChild(b);
    });
  }

  function buildStorm(node, r) {
    clear(node);
    if (!node || !r.density) return;
    for (let i = 0; i < r.density; i++) {
      const g = document.createElement("i");
      g.textContent = pick(r.glyphs);
      // Every glyph gets its own lane, delay, duration, drift and spin, so the
      // storm never reads as a loop even at forty of them.
      g.style.setProperty("--x", (Math.random() * 100).toFixed(2) + "vw");
      g.style.setProperty("--dx", (Math.random() * 36 - 18).toFixed(1) + "vw");
      g.style.setProperty("--d", (Math.random() * 0.8).toFixed(2) + "s");
      g.style.setProperty("--t", (0.9 + Math.random() * 1.3).toFixed(2) + "s");
      g.style.setProperty("--r", (Math.random() * 640 - 320).toFixed(0) + "deg");
      g.style.setProperty("--s", (0.5 + Math.random() * 1.7).toFixed(2));
      g.style.setProperty("--o", (0.2 + Math.random() * 0.5).toFixed(2));
      node.appendChild(g);
    }
  }

  function buildRings(node, r) {
    clear(node);
    if (!node) return;
    for (let i = 0; i < r.rings; i++) {
      const ring = document.createElement("i");
      ring.style.setProperty("--d", (0.5 + i * 0.14).toFixed(2) + "s");
      node.appendChild(ring);
    }
  }

  /* The stat strip: what is actually hiding in the board you are about to
     play. Real numbers off the board payload the server already sent — a
     cinematic that shows the mode's name is a splash screen, one that shows
     YOUR board is an intro. */
  function buildStats(node, board, round, rounds) {
    clear(node);
    if (!node) return;
    const rows = [];
    if (board && board.totalWords) rows.push(["WORDS IN HERE", board.totalWords]);
    if (board && board.totalPangrams) rows.push(["PANGRAMS", board.totalPangrams]);
    if (rounds > 1) rows.push(["ROUND", round + "/" + rounds]);
    else rows.push(["ON THE CLOCK", "0:60"]);
    // Three at most: a fourth wraps to a row of its own on a phone, and a
    // lopsided 3+1 rail reads as a layout bug rather than a flourish.
    rows.slice(0, 3).forEach(([k, v], i) => {
      const d = document.createElement("div");
      d.className = "rfxs";
      d.style.setProperty("--i", String(i));
      d.innerHTML = "<span></span><b></b>";
      d.querySelector("span").textContent = k;
      d.querySelector("b").textContent = String(v);
      node.appendChild(d);
    });
  }

  function buildTitle(node, text) {
    clear(node);
    if (!node) return;
    // Per-letter spans so the title can stagger off --i without needing to
    // know how long the word is.
    [...text].forEach((ch, i) => {
      const s = document.createElement("span");
      s.className = "rfxt" + (ch === " " ? " sp" : "");
      s.style.setProperty("--i", String(i));
      s.textContent = ch === " " ? " " : ch;
      node.appendChild(s);
    });
  }

  /* ---------------- the show ---------------- */

  function teardown(root) {
    if (!root) return;
    root.hidden = true;
    root.className = "rfx";
    root.style.cssText = "";
    ["rfxStorm", "rfxRings", "rfxComb", "rfxStats", "rfxTitle"].forEach(id => clear($(id)));
    ["rfxKicker", "rfxTag"].forEach(id => { const n = $(id); if (n) n.textContent = ""; });
  }

  /** Stop whatever is playing right now and settle immediately. */
  function skip() { if (live) live(); }

  /* How long the show wants, and the floor under it. Below MIN_MS there is
     not enough room for the letters to land, and half a cinematic is worse
     than none — so it is skipped entirely rather than rushed. */
  const FULL_MS = 2500;
  const MIN_MS = 1100;
  /* What is reserved for the countdown, always. The 3·2·1 is the part that
     tells a player when to start typing, and it is never allowed to be the
     part that gets shortened. */
  const COUNTDOWN_RESERVE_MS = 1900;

  /**
   * Play the opening.
   * @param {{board:object, round:number, rounds:number, msLeft:number}} o
   *        `msLeft` is how long until the round actually starts, on the room's
   *        clock. Everything below is fitted inside it.
   * @returns {Promise<object|null>} the roll that played, or null.
   */
  function play(o) {
    const opts = o || {};
    const root = $("rushCinema");
    if (!root || reducedNow()) return Promise.resolve(null);
    // Deadline first, decoration second: whatever is left after the countdown
    // has been paid for is what this gets, and if that is not enough for the
    // letters to land it does not play.
    const budget = Math.min(FULL_MS, Math.max(0, (Number(opts.msLeft) || 0) - COUNTDOWN_RESERVE_MS));
    if (budget < MIN_MS) return Promise.resolve(null);
    if (live) live();                    // never two shows at once

    const r = roll();
    r.ms = budget;
    rolls++; lastRoll = r;

    root.hidden = false;
    root.className = "rfx on " + r.effect;
    root.style.setProperty("--rfx-a", r.palette.a);
    root.style.setProperty("--rfx-b", r.palette.b);
    root.style.setProperty("--rfx-c", r.palette.c);
    root.style.setProperty("--rfx-spin", String(r.spin));
    /* The whole timeline is scaled by the budget, so a short window plays a
       faster version of the same show rather than a truncated one. */
    root.style.setProperty("--rfx-t", (budget / FULL_MS).toFixed(3));
    root.dataset.palette = r.palette.name;

    buildRings($("rfxRings"), r);
    buildStorm($("rfxStorm"), r);
    buildComb($("rfxComb"), opts.board, r);
    buildTitle($("rfxTitle"), "WORD RUSH");
    const kick = $("rfxKicker"); if (kick) kick.textContent = r.kicker;
    const tag = $("rfxTag"); if (tag) tag.textContent = r.tag;
    buildStats($("rfxStats"), opts.board, opts.round || 1, opts.rounds || 1);

    try { if (typeof AudioFX !== "undefined" && AudioFX.rushCinema) AudioFX.rushCinema(); } catch (e) {}

    return new Promise(resolve => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        off();
        live = null;
        // One frame of fade rather than a hard cut, then the nodes go. The
        // teardown is unconditional: this is the only place the overlay's
        // forty animated children are allowed to stop existing.
        root.classList.add("out");
        setTimeout(() => { teardown(root); resolve(r); }, 170);
      };
      const timer = setTimeout(finish, budget);
      /* Any input at all skips it — and the input that skips it does NOTHING
         ELSE. Capture phase plus stopPropagation, because the press that
         dismisses an overlay must not also reach the page behind it: without
         it, the key that skipped the show would go straight on into the word
         box, and the tap that skipped it would land on whatever was under it. */
      const skipOn = e => { try { e.stopPropagation(); e.preventDefault(); } catch (err) {} finish(); };
      window.addEventListener("pointerdown", skipOn, true);
      window.addEventListener("keydown", skipOn, true);
      function off() {
        window.removeEventListener("pointerdown", skipOn, true);
        window.removeEventListener("keydown", skipOn, true);
      }
      live = () => { off(); finish(); };
    });
  }

  return {
    open: opts => { try { return play(opts || {}); } catch (e) { return Promise.resolve(null); } },
    skip,
    playing: () => !!live,
    rolls: () => rolls,
    lastRoll: () => lastRoll,
    // Exposed so a test can assert the variety and the budget maths are real
    // rather than nominal.
    TABLE: { PALETTES, ARRIVALS, EFFECTS, KICKERS, TAGLINES },
    TIMING: { FULL_MS, MIN_MS, COUNTDOWN_RESERVE_MS }
  };
})();
