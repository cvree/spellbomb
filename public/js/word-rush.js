"use strict";
/* =====================================================================
   WORD RUSH — the client.

   Sixty seconds. Seven letters. Everybody typing at once. This file owns the
   two screens that make that feel like an event: the live board, and the show
   the explosion turns into.

   WHAT IT DOES NOT OWN, on purpose: the clock, the dictionary, the score, the
   rankings, the awards, the wall. All of that arrives from the server (see the
   Word Rush section of server.js). This file's entire job is to make the
   arriving truth land HARD — which means it is allowed to be a firework
   factory, as long as it never invents a fact.

   THE FEEL, and the specific machinery behind each part of it:

     · every valid word answers in under 100ms — chip in, score pop, sound,
       combo bump, a ripple through the letters you used. Nothing waits for the
       next server tick to acknowledge you.
     · the COMBO is the loop the mode is built on, and it is three things at
       once: a named rung that punches in over the board (NICE → ON FIRE →
       UNSTOPPABLE), a sound that climbs a scale step per word, and a bar that
       DRAINS in real time toward the moment the streak dies. The bar is the
       important one — a multiplier you might lose in two seconds is a reason
       to keep typing; a multiplier that silently vanished is a bug report.
     · the score you see is your own optimistic count, corrected by the
       server's number on the same event. They cannot disagree, because the
       server sends the total with every word.
     · the rank rail physically SWAPS when somebody overtakes you: GSAP Flip
       measures the rows before and after a re-sort and animates the delta, so
       a lead change is a thing you SEE happen, not a list that changed while
       you blinked.
     · the last ten seconds are a different screen — red, loud, counting.
     · at 0:00 the bomb goes off, input dies, and the results become theatre:
       counting scores, reordering rows, a podium that slams, a winner
       celebration wearing their own cosmetics, and awards nobody escapes.

   Reduced motion is honoured throughout: every animation here is decoration
   over a state change that has already happened, so skipping it costs
   information nowhere.
   ===================================================================== */
(() => {
  const RUSH = {};
  const el = id => document.getElementById(id);
  const reduced = () => !!(window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches);
  const G = () => window.gsap || null;
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  /* Cosmetics come from the SAME registries the rest of the game uses, so a
     player's avatar and equipped frame look identical on a rush scoreboard and
     in a Passed Bomb lobby. `frameClass` is game.js's; it is a plain function
     declaration, so it is on `window` — the avatar registry is a top-level
     const in game.js and is NOT, which is why this reaches for the registry
     itself rather than game.js's alias for it. */
  /* AudioFX IS NOT ON `window`, AND THIS MODE WAS SILENT BECAUSE OF IT.

     game.js declares it as `const AudioFX = (() => {…})()` at the top level of
     a CLASSIC script. A top-level `const` goes into the global LEXICAL
     environment, not onto the global object — so the binding is perfectly
     visible to this file (same global scope, later script tag) while
     `AFX()` is, and always was, `undefined`.

     Every sound in Word Rush used to be written `if (AFX())
     AudioFX.play(…)`, which reads exactly like a safe guard and is in fact a
     guard that never opens. The whole mode shipped mute: no keystrokes, no
     finds, no pangram, no countdown, no explosion. Not quiet — silent.

     One accessor, used everywhere, so the guard tests the thing it is
     guarding. `typeof` because a temporal-dead-zone reference to a `const`
     that has not been evaluated yet THROWS rather than returning undefined,
     and this file is allowed to load in a page where game.js did not. The
     same trap is why the header above reaches for the avatar registry
     directly rather than through `window`. */
  const AFX = () => (typeof AudioFX !== "undefined" && AudioFX) || null;

  /* THE PHONE FEELS IT. A sixty-second mode played mostly on a thumb has one
     channel of feedback the desktop does not, and Word Rush was not using it
     at all. Every pattern here is short — a find is a tap, not a rumble —
     because the mode fires them dozens of times a minute.

     Gated by the SAME switch as the screen shake (`window.SHAKE_ON`), which is
     the control a player reaches for when they want the game to stop hitting
     them, and by reduced motion. Silently absent on every device without a
     motor. */
  function haptic(pattern) {
    if (!navigator.vibrate || window.SHAKE_ON === false || reduced()) return;
    try { navigator.vibrate(pattern); } catch (e) {}
  }

  const AVA = window.SBAvatars || null;
  function avatarHtml(row, className) {
    if (!AVA || !row) return "";
    return AVA.avatarMarkup({
      avatarId: row.avatar, className,
      frameClass: typeof window.frameClass === "function" ? window.frameClass(row.frame) : "",
      decorative: true
    });
  }

  /* ---------------- live match state ----------------
     Everything here is a MIRROR of a server payload, never a source. The only
     genuinely local value is the text in the input box — the one thing the
     server has no opinion about until you press enter. */
  const S = {
    active: false,
    board: null,             // {id, center, outer[], totalWords, totalPangrams, perfectScore}
    petals: [],              // the server's outer letters, in the server's order
    seat: {},                // letter → seat (0..6). The board's keyboard AND its keyboard's notes.
    round: 1, rounds: 1,
    endsAt: 0, startsAt: 0, roundMs: 60000,
    skew: 0,                 // serverNow - Date.now(), so the clock is the ROOM's clock
    phase: "idle",           // idle | intro | live | locked | recap | over
    rules: null,
    score: 0, roundScore: 0, chain: 0, words: [],
    /* THE COMBO, as the server described it. `chainEndsAt` is an instant on
       the ROOM's clock, not a duration counted from whenever a packet landed,
       so the meter drains at the same rate on a phone on a train as it does on
       a desktop next to the router. `comboTier` is the rung's name, sent with
       the word that earned it. */
    chainEndsAt: 0, comboTier: null, comboMult: 1, comboRaf: null, comboWarned: false,
    standings: [], place: 0,
    rivalWords: {},          // id → words last tick, so a rival finding one is felt
    lastTickAt: 0,
    tickHandle: null,
    finalCalled: false, tenseCalled: false, lastSecondSpoken: null,
    callTimer: null, overlayTimer: null, recapTimer: null,
    showTimers: [],
    /* THE OPENING'S LEGACY. The roll the film was shot in lives on
       #screen-rush as CSS variables (see keepTheRoom) rather than here,
       because the stylesheet is the only thing that reads it. This is the one
       fact the SCRIPT still needs afterwards: the film flew the seven letters
       onto the live comb, so GO must not deal a board that is already there. */
    handedOff: false
  };
  /* A one-round match is the default and is not a "match" in any sense the
     player needs told about: there is no round 2 to count towards, no standings
     to carry forward, nothing to say. `multi()` gates every piece of copy that
     only makes sense when a lobby deliberately asked for three. */
  function multi() { return (S.rounds || 1) > 1; }
  /* The HUD's left cell. On a one-round match it stays EMPTY rather than being
     removed: .rush-hud is a 1fr/auto/1fr grid, and an empty cell is what keeps
     the clock in the middle of the screen where it belongs. */
  function paintRoundPill() {
    const pill = el("rushRoundPill");
    if (!pill) return;
    pill.innerHTML = multi() ? `ROUND ${S.round}<small>/${S.rounds}</small>` : "";
  }
  /* The rule strip under the live scoreboard. One place, because it is painted
     both at the round intro and on a reconnect, and a rule that reads two
     different ways in two places is a rule players argue about. */
  function tipHtml(board) {
    return `<b>${esc(((board && board.center) || "").toUpperCase())}</b> starts every word · 4 letters minimum · all seven letters = <b>PANGRAM</b>`;
  }
  function serverNow() { return Date.now() + S.skew; }
  function noteNow(t) { if (Number.isFinite(t)) S.skew = t - Date.now(); }
  function msLeft() { return Math.max(0, S.endsAt - serverNow()); }

  function clearShowTimers() { S.showTimers.forEach(clearTimeout); S.showTimers = []; }
  function later(fn, ms) { const h = setTimeout(fn, ms); S.showTimers.push(h); return h; }

  /* =====================================================================
     THE BOARD
     ===================================================================== */
  /* THERE IS NO SHUFFLE, and that is a design decision rather than a missing
     feature. Word Rush is a RACE ON ONE BOARD: the whole social payload of the
     mode is that the person next to you was looking at exactly what you were
     looking at and did not see it. A shuffle button quietly takes that away —
     the moment two players' honeycombs read differently, "how did you not see
     TRIPLICATE in the top-left" stops being a sentence anybody can say, and
     every board becomes a private board that happens to share a word list.

     So the seven letters arrive from the server in the server's order and stay
     exactly where they are put, for everybody, for the whole round. Nobody can
     re-roll the layout, which means nobody has to: there is no advantage to
     chase and no button to wonder about. Everyone has the same options. That
     is the mode. */
  /* THE SEATS, and why they are worth naming.

     Because the board never moves, every letter has ONE seat for the whole
     round — and a seat that never moves can own a NOTE that never moves. That
     is what turns the honeycomb into an instrument (see "THE BOARD IS AN
     INSTRUMENT" in audio-core.js): seat 0 is the lowest note, seat 6 the
     highest, and the centre — seat 3 — is the root an octave down, because it
     is the letter every legal word opens on.

     `S.seat` is the letter → seat map, rebuilt with the board. Everything
     audible about a letter goes through it, so the note a key plays and the
     hex it lights are guaranteed to be the same place. */
  function buildSeats(cells) {
    S.seat = {};
    cells.forEach((c, i) => { if (c.k) S.seat[c.k] = i; });
  }
  function seatOf(ch) { const i = S.seat[ch]; return Number.isFinite(i) ? i : 0; }
  /* A word as a run of seats — the melody it will be played back as. */
  function seatsOf(word) { return String(word || "").split("").map(seatOf); }

  function paintComb() {
    const comb = el("rushComb");
    if (!comb || !S.board) return;
    // Layout is CSS (see .rush-comb) — this only decides which letter sits in
    // which slot, and that answer is the same on every screen in the room.
    const cells = [
      { k: S.petals[0], cls: "p0" }, { k: S.petals[1], cls: "p1" }, { k: S.petals[2], cls: "p2" },
      { k: S.board.center, cls: "center" },
      { k: S.petals[3], cls: "p3" }, { k: S.petals[4], cls: "p4" }, { k: S.petals[5], cls: "p5" }
    ];
    buildSeats(cells);
    comb.innerHTML = cells.map((c, i) =>
      `<button type="button" class="rush-hex ${c.cls}" data-letter="${esc(c.k)}" data-seat="${i}" aria-label="Letter ${esc((c.k || "").toUpperCase())}${c.cls === "center" ? ", every word starts with this letter" : ""}"><span>${esc((c.k || "").toUpperCase())}</span></button>`
    ).join("");
  }

  function typeLetter(ch) {
    const input = el("rushInput");
    if (!input || S.phase !== "live") return;
    input.value = (input.value + ch).slice(0, 24);
    paintTyped();
    noteFor(ch);
  }
  /* A letter is a NOTE. This is the whole reason the mode is worth listening
     to: hunting for a word stops being silence with a verdict at the end of
     it and becomes something you are audibly doing. Off-board letters get the
     game's plain keystroke instead — they are not on this instrument, so they
     do not get one of its notes.

     Also blooms the hex, so the note you hear and the key you pressed are the
     same object. Both are cheap enough to fire on every keystroke. */
  function noteFor(ch) {
    const onBoard = Number.isFinite(S.seat[ch]);
    if (AFX()) {
      if (onBoard && AudioFX.rushLetter) AudioFX.rushLetter(seatOf(ch));
      else if (AudioFX.key) AudioFX.key();
      else AudioFX.play("type_tick", { vol: .16 });
    }
    if (!onBoard || reduced()) return;
    const comb = el("rushComb");
    const hex = comb && comb.querySelector(`.rush-hex[data-letter="${cssEscape(ch)}"]`);
    if (hex) lightHex(hex, "note", 130);
  }
  /* One timer per hex per light. A shared pile of timeouts let the FIRST press
     of a double letter switch off the second one half way up. */
  function lightHex(hex, cls, ms) {
    const t = hex._lit || (hex._lit = {});
    clearTimeout(t[cls]);
    hex.classList.add(cls);
    t[cls] = setTimeout(() => hex.classList.remove(cls), ms);
  }
  /* A scale punch that starts from wherever the last one had got to, so three
     fast finds read as one swell instead of three restarts. */
  function punch(node, peak) {
    const g = G();
    if (!node || !g || reduced()) return;
    g.killTweensOf(node, "scale");
    g.timeline().to(node, { scale: peak, duration: .09, ease: "power2.out" })
      .to(node, { scale: 1, duration: .34, ease: "power3.out" });
  }
  function backspace() {
    const input = el("rushInput");
    if (!input) return;
    input.value = input.value.slice(0, -1);
    input.dispatchEvent(new Event("rush-cleared"));
    paintTyped();
  }
  /* Emptying the box. The custom event is what re-syncs the note tracker in
     wire() — without it the first letter of the next word arrives looking
     like a deletion and is played silently. */
  function clearInput(input) {
    const box = input || el("rushInput");
    if (!box) return;
    box.value = "";
    box.dispatchEvent(new Event("rush-cleared"));
    paintTyped();
  }
  /* Live letter feedback while typing: a letter that is not on the board, or a
     word that did not open on the centre, is visible BEFORE you press enter.
     This is the single biggest quality-of-life difference between a fun minute
     and a minute of "why was that rejected" — and the start-with-the-centre
     rule makes it sharper still, because the verdict now lands on the very
     first keystroke instead of somewhere in the middle of a word. */
  function paintTyped() {
    const input = el("rushInput");
    const comb = el("rushComb");
    if (!input || !S.board) return;
    const raw = input.value.toLowerCase().replace(/[^a-z]/g, "");
    if (input.value !== raw) input.value = raw;
    const board = new Set([S.board.center].concat(S.petals));
    const bad = raw.split("").some(c => !board.has(c));
    const opensOnCenter = raw[0] === S.board.center;
    input.classList.toggle("off-board", bad);
    input.classList.toggle("no-center", !bad && raw.length >= 1 && !opensOnCenter);
    if (comb) {
      const used = new Set(raw.split(""));
      comb.querySelectorAll(".rush-hex").forEach(h => h.classList.toggle("used", used.has(h.dataset.letter)));
    }
    paintWorth(raw, bad, opensOnCenter);
  }

  /* ---------------------------------------------------------------------
     WHAT YOU ARE TYPING IS WORTH

     Typing used to be neutral: you assembled letters in silence and found out
     what happened after you pressed enter. Every keystroke is now
     forward-looking instead — the number climbs as the word grows, the box
     escalates with it, and the moment you have used all seven letters the
     whole thing turns gold and says PANGRAM before you have committed to
     anything.

     THIS IS NOT A HINT, and the distinction matters enough to be explicit: it
     is arithmetic on the letters YOU typed against the scoring table the
     server already sent in `rules`. It knows nothing about the answer list and
     says nothing about whether the word exists — a player typing TTTTTTT sees
     the same confident number as one typing PLATINUM. No mechanic moves; the
     anticipation that was always implicit in the scoring curve is simply
     visible now.
     --------------------------------------------------------------------- */
  function paintWorth(raw, offBoard, opensOnCenter) {
    const box = el("rushBox"), out = el("rushWorth");
    if (!box || !out) return;
    const rules = S.rules || {};
    const min = rules.minLen || 4;
    const letters = rules.letters || 7;
    // Nothing to say about a word that could not score anyway. Staying quiet
    // here is what keeps the readout meaningful when it does appear.
    if (raw.length < min || offBoard || !opensOnCenter) {
      out.textContent = "";
      box.className = "rush-box";
      return;
    }
    const base = wordBase(raw.length, rules);
    const pangram = new Set(raw).size >= letters;
    const bonus = pangram ? (rules.pangramBonus || 150) : 0;
    /* The multiplier the CURRENT combo would apply. It is live: a word is
       worth more while you are hot, and seeing that number move as the combo
       meter drains is the clearest possible argument for typing faster. */
    const mult = S.chain >= 2 ? S.comboMult : 1;
    const total = Math.round((base + bonus) * mult);
    out.innerHTML = pangram
      ? `<b>PANGRAM</b><i>+${total}</i>`
      : `<span>${raw.length}</span><i>+${total}</i>`;
    box.className = "rush-box" + (pangram ? " pangram" : total >= 150 ? " worth-3" : total >= 60 ? " worth-2" : " worth-1");
    // The pangram is the one state worth a sound before you have committed:
    // realising you are ON one is the best moment the mode has to offer, and
    // it should not have to wait for the enter key. Fires once per word.
    if (pangram && out.dataset.rang !== raw) {
      out.dataset.rang = raw;
      if (AFX()) AudioFX.play("ui_success", { vol: .3, rate: 1.35 });
      haptic([14, 30, 14]);
    } else if (!pangram) out.dataset.rang = "";
  }
  /* The scoring curve, from the rules the server sent. Mirrors baseScore in
     lib/word-rush.js — including the per-letter tail past nine — so the number
     the box promises is the number the server pays. */
  function wordBase(n, rules) {
    const table = rules.baseByLen || { 4: 10, 5: 20, 6: 35, 7: 55, 8: 80, 9: 110 };
    if (table[n] != null) return table[n];
    const keys = Object.keys(table).map(Number).sort((a, b) => a - b);
    const top = keys[keys.length - 1];
    return n < keys[0] ? 0 : table[top] + (n - top) * 40;
  }

  function submit() {
    const input = el("rushInput");
    if (!input || S.phase !== "live") return;
    const text = input.value.trim();
    clearInput(input);
    if (!text) return;
    socket.emit("rush_submit", { text });
  }

  /* =====================================================================
     FEEDBACK — the part that has to land instantly
     ===================================================================== */
  const REASON_COPY = {
    short: "too short — four letters minimum",
    "no-center": "must START with the centre letter!",
    "off-board": "that letter isn't on the board",
    unknown: "not in this puzzle's word list",
    duplicate: "already found it"
  };

  function onWord(res) {
    if (!res) return;
    const input = el("rushInput");
    if (!res.ok) {
      const reason = el("rushReason");
      if (reason) {
        reason.textContent = `“${(res.word || "").toUpperCase()}” — ${REASON_COPY[res.reason] || "nope"}`;
        reason.className = "rush-reason show " + (res.reason === "duplicate" ? "dupe" : "bad");
        clearTimeout(onWord._reasonT);
        // Only `show` leaves: dropping the tone too would recolour it mid-fade.
        onWord._reasonT = setTimeout(() => { reason.classList.remove("show"); }, 1600);
      }
      /* Each way of being wrong sounds like its OWN mistake — see
         rushRejectCue. "Must start with the centre letter" is the centre
         letter, played at you, which is the rule taught in the time it takes
         to be told off for breaking it. */
      if (AFX()) AudioFX.rushReject ? AudioFX.rushReject(res.reason)
        : (res.reason === "duplicate" ? AudioFX.play("ui_click_lo", { vol: .2 }) : AudioFX.deny());
      // From wherever the box is now: a second miss must not teleport it.
      if (input && G() && !reduced()) G().to(input, { overwrite: true, ease: "sine.inOut",
        keyframes: [{ x: -6, duration: .05 }, { x: 5, duration: .08 }, { x: -3, duration: .08 }, { x: 0, duration: .12 }] });
      return;
    }
    /* A valid word. Six things fire at once, and they are all local — the
       server has already told us everything they need. */
    if (Number.isFinite(res.now)) noteNow(res.now);
    S.score = res.score; S.roundScore = res.roundScore; S.chain = res.chain;
    S.words.unshift({ word: res.word, points: res.points, pangram: !!res.pangram, mult: res.mult });
    // The jackpot owns the screen; anything the announcer has to add waits.
    if (res.pangram) S.callHold = Date.now() + 1500;
    paintFound();
    paintMine(res.ladder);
    // The pangram flash and the big word are the headline when they play.
    if (!res.pangram || reduced()) scorePop(res);
    rippleWord(res.word);
    shockRing(res);
    bumpHeat(res.chain, res.mult, res);
    /* THE WORD, PLAYED BACK. Its own letters, in the order you spelled them,
       on the seats they sit in — so TAIL and PLATINUM are different tunes and
       nobody had to write either of them. The combo ladder deliberately does
       NOT fire here: it belongs to the rung, not to the word (see comboRung),
       and two ladders on every find is how the old mix got muddy. */
    if (res.pangram) pangramMoment(res);
    else if (AFX() && AudioFX.rushWord) AudioFX.rushWord(seatsOf(res.word), { chain: res.chain });
    else if (AFX()) AudioFX.correct(Math.min(8, res.chain));
    // The tap scales with the word: a four-letter find is a tick, a monster is
    // a thump. Same curve the pop and the ring are drawn from.
    if (!res.pangram) haptic(res.points >= 200 ? [18, 26, 22] : res.points >= 90 ? 22 : 12);
    if (res.word.length >= 7 && !res.pangram) bigWordMoment(res);
  }

  /* A GENUINELY BIG WORD gets its own second. Seven letters and up is rare —
     a handful a round at most — which is exactly why it can afford to take
     the middle of the screen: the thing that must never happen is a flourish
     so common it becomes the background. The word itself, because at that
     size the word IS the reward; the points are already flying past on the
     pop. */
  function bigWordMoment(res) {
    const host = el("screen-rush");
    if (!host || reduced()) return;
    const n = document.createElement("div");
    n.className = "rush-bigword";
    n.setAttribute("aria-hidden", "true");
    n.textContent = res.word.toUpperCase();
    // Across the centre seat, where there is empty space either side of one
    // letter: at a fixed 38% it landed on top of the meter and the badge.
    const seat = document.querySelector("#rushComb .rush-hex.center");
    const b = seat && seat.getBoundingClientRect();
    if (b && b.height) n.style.top = (b.top + b.height / 2) + "px";
    retire(host, ".rush-bigword");
    host.appendChild(n);
    const g = G();
    if (g) {
      g.timeline({ onComplete: () => n.remove() })
        .fromTo(n, { scale: .82, opacity: 0 }, { scale: 1, opacity: 1, duration: .26, ease: "back.out(1.4)" })
        .to(n, { scale: 1.05, opacity: 0, duration: .24, ease: "power2.in" }, "+=.3");
    } else setTimeout(() => n.remove(), 900);
  }

  /* A new flourish hands over to the last one of its kind: the old one lets go
     from wherever it is, so two never sit on top of each other. */
  function retire(host, sel) {
    const g = G();
    host.querySelectorAll(sel).forEach(old => {
      if (!g || reduced()) return old.remove();
      if (old._leaving) return;
      old._leaving = true;
      g.killTweensOf(old);
      g.to(old, { opacity: 0, y: "-=22", duration: .12, ease: "power2.in", onComplete: () => old.remove() });
    });
  }

  /* One ring, out of the honeycomb, sized by what the word was worth. This is
     the mode's only per-word screen effect and it is deliberately ONE element
     that leaves: the score pop says the number, the chip says the word, the
     comb says the letters — the ring only has to say "that was a big one",
     which is a size, not a shape.

     Capped, because a fast player lands four words in three seconds and four
     overlapping rings is the clutter this is trying not to be. */
  const RING_MAX = 3;
  function shockRing(res) {
    const host = el("screen-rush"), comb = el("rushComb");
    if (!host || !comb || reduced()) return;
    if (host.querySelectorAll(".rush-ring").length >= RING_MAX) return;
    const r = comb.getBoundingClientRect();
    const big = Math.min(1, (res.points || 0) / 260);
    const ring = document.createElement("div");
    ring.className = "rush-ring" + (res.pangram ? " pangram" : big > .55 ? " big" : "");
    ring.style.left = (r.left + r.width / 2) + "px";
    ring.style.top = (r.top + r.height / 2) + "px";
    host.appendChild(ring);
    const g = G();
    if (g) {
      g.fromTo(ring, { scale: .35, opacity: .85 },
        { scale: 1.1 + big * 1.1, opacity: 0, duration: .5 + big * .35, ease: "power2.out",
          onComplete: () => ring.remove() });
    } else setTimeout(() => ring.remove(), 800);
  }

  /* The letters you just used, lighting up IN ORDER. Half a second of pure
     confirmation: the board itself agrees with you, letter by letter, which is
     the difference between a word being accepted and a word being celebrated.
     Costs nothing when motion is reduced — the chip and the score already said
     everything this is repeating. */
  function rippleWord(word) {
    const comb = el("rushComb");
    if (!comb || reduced() || !word) return;
    // Each distinct letter once, in the order it was spelled. `hit` is a pure
    // class flip and the hex's OWN transition does the movement — GSAP would
    // be writing inline transforms into the middle of a CSS transition on the
    // same property, which is how a stagger turns into a smear.
    const seen = new Set();
    const hexes = String(word).split("").filter(c => !seen.has(c) && seen.add(c))
      .map(c => comb.querySelector(`.rush-hex[data-letter="${cssEscape(c)}"]`)).filter(Boolean);
    hexes.forEach((h, i) => {
      later(() => lightHex(h, "hit", 190), i * 45);
    });
  }

  /* The number that flies. Size and colour scale with the points, so a
     four-letter word and a nine-letter word do not look the same for a second
     and a half — the pop IS the reward curve, made visible. */
  function scorePop(res) {
    const host = el("screen-rush");
    if (!host) return;
    const pop = document.createElement("div");
    const big = res.points >= 120 || res.pangram;
    pop.className = "rush-pop" + (big ? " big" : "") + (res.pangram ? " pangram" : "");
    pop.innerHTML = `+${res.points}${res.mult > 1 ? `<i>×${res.mult}</i>` : ""}`;
    const anchor = el("rushInput");
    const r = anchor ? anchor.getBoundingClientRect() : { left: innerWidth / 2, top: innerHeight / 2, width: 0 };
    pop.style.left = (r.left + r.width / 2) + "px";
    pop.style.top = r.top + "px";
    retire(host, ".rush-pop");
    host.appendChild(pop);
    const g = G();
    if (g && !reduced()) {
      g.timeline({ onComplete: () => pop.remove() })
        .fromTo(pop, { y: -8, scale: .8, opacity: 0 },
          { y: -58, scale: big ? 1.3 : 1.1, opacity: 1, duration: .28, ease: "back.out(1.4)" })
        .to(pop, { y: -84, opacity: 0, duration: .24, ease: "power2.in" }, "+=.16");
    } else setTimeout(() => pop.remove(), 700);
    // The score itself is paintScore's alone: writing the total here showed the
    // finished number for one frame and then rolled it back down to count up.
  }

  /* =====================================================================
     THE COMBO
     =====================================================================
     The whole loop of the mode, and the one thing on this screen that is
     ALWAYS moving. Three parts, one state:

       · the BADGE  — the rung you are on, by name, punched over the board.
       · the METER  — not "how long is your streak" (a number that only ever
                      goes up, which is a scoreboard, not tension) but HOW
                      LONG YOU HAVE LEFT. It drains, live, toward the instant
                      the server says the chain dies. Watching it fall is the
                      reason people keep typing.
       · the BREAK  — the meter reaching zero is an EVENT. It gets a sound and
                      it gets a line. A combo that vanishes in silence teaches
                      players that the meter was decoration.

     The drain is a requestAnimationFrame loop rather than a CSS transition on
     purpose: the bar has to be truthful at every frame, including the frames
     right after a resync where the remaining time is whatever the server says
     is left rather than a fresh six and a half seconds. */
  const COMBO_FALLBACK_TIERS = [
    { at: 2, key: "nice", label: "NICE", emoji: "\u2728" },
    { at: 4, key: "fire", label: "ON FIRE", emoji: "\uD83D\uDD25" },
    { at: 7, key: "godly", label: "UNSTOPPABLE", emoji: "\uD83D\uDC51" }
  ];
  /* The rung, from the server's list. The client never invents one — the
     fallback exists only so a client that somehow never received `rules`
     still has words rather than a blank badge. */
  function tierFor(chain) {
    const list = (S.rules && S.rules.comboTiers) || COMBO_FALLBACK_TIERS;
    let def = null;
    for (const d of list) if (chain >= d.at) def = d;
    return def || null;
  }
  function comboWindowMs() { return (S.rules && S.rules.heatWindowMs) || 6500; }

  /* A find landed. Everything about the combo is re-derived from the server's
     numbers — the rung, the multiplier and the deadline all arrive on the same
     event, so they cannot drift apart. */
  function bumpHeat(chain, mult, res) {
    const wrap = el("rushHeat");
    if (!wrap) return;
    const was = S.comboTier;
    S.chain = chain || 0;
    S.comboTier = (res && res.tier) || tierFor(S.chain);
    /* THE MULTIPLIER IS THE SERVER'S. It arrives on the same event as the
       points it was applied to, so it is a fact about a word that has already
       been scored — not a number to look up. The meter is repainted every
       frame of the drain, and re-deriving it from the local ladder on each of
       those frames would let the screen quietly disagree with the scoreboard
       the moment a tuning change reached one side and not the other. */
    S.comboMult = Number.isFinite(mult) && mult > 0 ? mult : ladderMult(S.chain);
    S.comboWarned = false;
    /* The deadline. The server sends an instant on ITS clock; `noteNow` has
       already folded out the difference, so this is directly comparable to
       serverNow(). A payload without one (an old server, a test stub) falls
       back to the window measured from now, which is right to within a round
       trip and never leaves the meter stuck full. */
    S.chainEndsAt = Number.isFinite(res && res.chainEndsAt) && res.chainEndsAt > 0
      ? res.chainEndsAt : serverNow() + comboWindowMs();
    paintCombo(mult);
    /* The badge is REWRITTEN on every find — an eighth word inside the
       UNSTOPPABLE rung has to say 8, not the 7 that first got there. Only a
       change of RUNG earns the slam and the extra step of screen heat: those
       are for the thing that just changed, and a badge that re-slams on every
       word is a badge nobody can read. */
    paintBadge(mult);
    if (S.comboTier && (!was || was.key !== S.comboTier.key)) comboRung(S.comboTier);
    startComboDrain();
  }

  /* The bar, the label and the badge, for the state the combo is in RIGHT NOW.
     Called from the find and from every frame of the drain, so there is one
     description of what a combo looks like and not two that have to agree. */
  function paintCombo(mult) {
    const fill = el("rushHeatFill"), label = el("rushHeatLabel"), wrap = el("rushHeat"), badge = el("rushCombo");
    if (!wrap) return;
    const m = Number.isFinite(mult) ? mult : S.comboMult;
    const left = S.chain > 0 ? Math.max(0, S.chainEndsAt - serverNow()) : 0;
    const frac = S.chain > 0 ? Math.min(1, left / comboWindowMs()) : 0;
    if (fill) fill.style.width = (frac * 100).toFixed(1) + "%";
    if (label) {
      label.textContent = S.chain < 2 ? ""
        : m > 1 ? `${S.comboTier ? S.comboTier.emoji : "\uD83D\uDD25"} ${S.chain} IN A ROW \u00D7${m}`
                : `${S.chain} IN A ROW \u2014 KEEP GOING`;
    }
    wrap.classList.toggle("live", S.chain >= 2);
    wrap.classList.toggle("hot", m >= 1.5);
    wrap.classList.toggle("blazing", m >= 2.5);
    // The last fifth of the window is the panic zone. It is a class rather
    // than a colour written from JS so the "reduce motion" block can flatten
    // the flashing without touching the meter's truthfulness.
    wrap.classList.toggle("dying", S.chain >= 2 && frac > 0 && frac <= 0.2);
    if (badge) {
      badge.classList.toggle("show", S.chain >= 2 && !!S.comboTier);
      badge.dataset.tier = (S.comboTier && S.comboTier.key) || "";
    }
  }
  /* A hard reset with no funeral: a new round, a lock, a reconnect into a
     dead chain. Nothing is mourned because nothing was lost in play. */
  function resetCombo() {
    stopComboDrain();
    S.chain = 0; S.chainEndsAt = 0; S.comboTier = null; S.comboMult = 1; S.comboWarned = false;
    const badge = el("rushCombo");
    // The words stay in it: `.show` fades it out, and an emptied badge blinks.
    if (badge) badge.classList.remove("show", "pop", "broke");
    const screen = el("screen-rush");
    if (screen) screen.classList.remove("combo-1", "combo-2", "combo-3", "combo-4");
    paintCombo(1);
  }
  /* The multiplier a chain of `n` WOULD earn, from the rules the server sent.
     Only used where the server has not said — a resync, which carries the
     chain but not the multiplier of a word it is not re-sending. */
  function ladderMult(chain) {
    const ladder = (S.rules && S.rules.heatLadder) || [1, 1, 1, 1.25, 1.5, 2, 2.5, 3];
    return ladder[Math.min(Math.max(0, chain || 0), ladder.length - 1)];
  }

  /* The badge's CONTENTS: how deep the run is, what the rung is called, and
     what it is paying. Rewritten on every find. */
  function paintBadge(mult) {
    const badge = el("rushCombo");
    const tier = S.comboTier;
    if (!badge || !tier) return;
    const m = Number.isFinite(mult) ? mult : S.comboMult;
    // Built once, rewritten in place: a rebuilt node cannot carry a movement
    // from one word into the next.
    if (!badge.querySelector(".rc-n"))
      badge.innerHTML = `<span class="rc-x">\u00D7</span><span class="rc-n"></span>
      <span class="rc-tier"></span> <span class="rc-mult"></span>`;
    const n = badge.querySelector(".rc-n");
    n.textContent = String(S.chain);
    badge.querySelector(".rc-tier").textContent = tier.label;
    badge.querySelector(".rc-mult").textContent = m > 1 ? `${tier.emoji || "\uD83D\uDD25"} ${m}\u00D7 POINTS` : "keep it alive";
    if (badge.classList.contains("show")) punch(n, 1.22);
    badge.classList.remove("broke");
    badge.classList.add("show");
    badge.dataset.tier = tier.key;
  }

  /* A NEW RUNG. The badge is slammed in, the screen warms by one more step.
     This is the payoff beat of the entire mode and it is allowed to be loud. */
  function comboRung(tier) {
    const badge = el("rushCombo");
    if (badge) {
      badge.classList.add("pop");
      const g = G();
      if (g && !reduced()) {
        // Only the NAME arrives. The badge was already up, and slamming the
        // whole of it from invisible blanked the count on every rung.
        g.fromTo(badge.querySelectorAll(".rc-tier,.rc-mult"), { y: 10, scale: .9, opacity: 0 },
          { y: 0, scale: 1, opacity: 1, duration: .3, ease: "back.out(1.7)", overwrite: true });
      }
    }
    // The screen itself gets hotter with the run. Four steps, so the room a
    // player is sitting in can tell across a table how well they are doing.
    const screen = el("screen-rush");
    if (screen) {
      screen.classList.remove("combo-1", "combo-2", "combo-3", "combo-4");
      screen.classList.add("combo-" + Math.min(4, Math.max(1, Math.ceil((S.chain - 1) / 2))));
    }
    if (S.chain >= 4) sparkAt(badge || el("rushComb"), 10);
    // The ladder belongs HERE — to the rung, which is the thing that changed
    // — and not to every word, which is what made it wallpaper.
    if (AFX() && AudioFX.rushCombo) AudioFX.rushCombo(S.chain);
  }

  /* FXE.sparkBurst takes COORDINATES — `sparkBurst(x, y, n, colour)` — and
     Word Rush had been handing it an ELEMENT, with `y` left undefined. It
     never threw: GSAP coerced the pair into a position, so the sparks did
     appear, just scattered at nonsense points across the window instead of at
     the thing they were meant to be bursting out of. That is the exact
     species of clutter this mode is trying not to have, so the conversion
     happens once, here, and every caller in the mode goes through it. */
  function sparkAt(node, n = 8, colour = "#ffd166") {
    if (!node || reduced() || !window.FXE || !FXE.sparkBurst) return;
    const b = node.getBoundingClientRect();
    if (!b.width && !b.height) return;
    FXE.sparkBurst(b.left + b.width / 2, b.top + b.height / 2, n, colour);
  }

  /* The drain. One rAF for the whole mode — armed on a find, and it stops
     itself the moment the combo is over, so an idle screen costs nothing. */
  function startComboDrain() {
    stopComboDrain();
    const tick = () => {
      if (S.chain < 1) return stopComboDrain();
      const left = S.chainEndsAt - serverNow();
      // A locked or finished round has no live combo to drain; the chain is
      // over because the round is, and that is not a break worth mourning.
      if (S.phase !== "live") { paintCombo(); return stopComboDrain(); }
      if (left <= 0) return comboBreak();
      // One warning, at a second and a half out: the sound a player learns to
      // type faster at. It fires once per combo, not once per frame.
      if (!S.comboWarned && left <= 1500 && S.chain >= 2) {
        S.comboWarned = true;
        if (AFX()) AudioFX.play("fuse_tick_lo", { vol: .22, rate: 1.3 });
      }
      paintCombo();
      S.comboRaf = requestAnimationFrame(tick);
    };
    S.comboRaf = requestAnimationFrame(tick);
  }
  function stopComboDrain() {
    if (S.comboRaf) cancelAnimationFrame(S.comboRaf);
    S.comboRaf = null;
  }

  /* THE COMBO IS GONE. Announced, because the alternative is a bar that was
     full a moment ago and is empty now with nothing in between — which reads
     as a glitch rather than as a thing that happened to you.

     The client is allowed to decide this on its own: the rule is a pure
     function of the deadline the server already sent, so declaring it locally
     cannot disagree with the server. The next find carries the server's own
     chain number and overwrites whatever this thought anyway. */
  function comboBreak() {
    stopComboDrain();
    const lost = S.chain;
    S.chain = 0; S.chainEndsAt = 0; S.comboTier = null; S.comboMult = 1; S.comboWarned = false;
    paintCombo(1);
    const badge = el("rushCombo");
    const screen = el("screen-rush");
    if (screen) screen.classList.remove("combo-1", "combo-2", "combo-3", "combo-4");
    if (badge) {
      badge.classList.remove("pop");
      // The stylesheet fades it (motion-rush.css), so a find landing mid-fade
      // just turns it round instead of racing a tween to the same opacity.
      if (lost >= 2) badge.classList.add("broke");
      badge.classList.remove("show");
    }
    if (lost >= 2 && AFX()) AudioFX.rushComboBreak ? AudioFX.rushComboBreak(lost) : AudioFX.play("ui_click_lo", { vol: .2 });
    if (lost >= 4) haptic([12, 70, 12]);   // the shape of something letting go
    // Only a run worth losing gets a line. Losing a two is a Tuesday.
    if (lost >= 4) showCall({ tone: "tense", text: `COMBO GONE \u2014 ${lost} IN A ROW`, key: "combobreak" }, { local: true });
  }

  /* The jackpot. This is the loudest thing in the mode and it is meant to be
     visible from across a room. */
  function pangramMoment(res) {
    const host = el("screen-rush");
    if (host) {
      const flash = document.createElement("div");
      flash.className = "rush-pangram-flash";
      flash.innerHTML = `<b>PANGRAM!</b><span>${esc((res.word || "").toUpperCase())}</span><i>+${res.points}</i>`;
      host.appendChild(flash);
      setTimeout(() => flash.remove(), 2000);
      shakeBoard();
    }
    combDetonate();
    haptic([50, 60, 40, 60, 90]);
    if (window.FXE) FXE.confetti && FXE.confetti();
    if (AFX()) {
      // The whole board struck as one chord — which is literally what a
      // pangram is. See rushPangramCue.
      if (AudioFX.rushPangram) AudioFX.rushPangram();
      else AudioFX.play("rare_unlock", { vol: .5 }) || AudioFX.correct(8);
      AudioFX.coinCascade && AudioFX.coinCascade(8);
    }
  }

  /* The knock moves the BOARD, never the section. A transform on #screen-rush
     makes it the containing block for every fixed child it has, so the boom,
     the flash and the vignettes all jumped for as long as it shook. */
  function shakeBoard() {
    const g = G(), node = document.querySelector("#screen-rush .rush-layout");
    if (!g || !node || reduced() || window.SHAKE_ON === false) return;
    g.killTweensOf(node);
    g.to(node, { ease: "sine.inOut", clearProps: "transform", keyframes: [{ x: -6, duration: .05 }, { x: 5, duration: .07 },
      { x: -4, duration: .07 }, { x: 2, duration: .08 }, { x: 0, duration: .1 }] });
  }

  /* THE BOARD LANDS. Seven hexes dropping into their seats on GO, in the same
     reading order the letters are numbered in — so the first thing a player
     sees is the board being dealt to them, and the last hex to land is the one
     the eye finishes on. Costs no new elements. */
  function combArrive() {
    const comb = el("rushComb"), g = G();
    if (!comb || !g || reduced()) return;
    const hexes = [...comb.querySelectorAll(".rush-hex")];
    g.killTweensOf(hexes);
    // A small drop, and never invisible: the letters have been readable behind
    // the countdown, and the clock is already running.
    g.fromTo(hexes, { scale: .86, opacity: .5, y: -12 },
      { scale: 1, opacity: 1, y: 0, duration: .34, ease: "back.out(1.6)", stagger: .025, clearProps: "transform,opacity" });
  }
  /* GO, WHEN THE FILM ALREADY PUT THE BOARD THERE.

     combArrive deals the seven hexes in from nothing, which is right when GO
     is the first time a player has seen them. After a handoff it is wrong
     twice over: the board arrived four seconds ago, and dealing it a second
     time is the film and the round disagreeing about what just happened —
     the exact seam this is all here to remove.

     So the board does not arrive. It WAKES: one beat outward from the centre
     seat, which is the seat every word has to start on, over hexes that never
     leave their places. Same seven elements, no new ones, and the eye follows
     the same path the arrival taught it. */
  function combIgnite() {
    const comb = el("rushComb"), g = G();
    if (!comb || !g || reduced()) return;
    const hexes = [...comb.querySelectorAll(".rush-hex")];
    if (!hexes.length) return;
    g.killTweensOf(hexes);
    // DOM order is p0 p1 p2 · CENTRE · p3 p4 p5, so this is centre first, then
    // the two seats it touches, then the corners.
    const out = [3, 1, 4, 0, 2, 5, 6].map(i => hexes[i]).filter(Boolean);
    g.fromTo(out, { scale: .93 }, { scale: 1, duration: .4, ease: "back.out(3.4)",
      stagger: .038, clearProps: "transform" });
  }

  /* …and the board shutting at 0:00. The mirror of the arrival, which is what
     makes the minute read as a thing with two ends rather than a screen that
     stopped accepting input. */
  function combSlam() {
    const comb = el("rushComb"), g = G();
    if (!comb || !g || reduced()) return;
    const hexes = [...comb.querySelectorAll(".rush-hex")];
    g.killTweensOf(hexes);
    g.to(hexes, { x: 0, y: 0, scale: .84, duration: .5,
      ease: "power3.out", stagger: { each: .03, from: "end" } });
  }

  /* The honeycomb blowing apart and coming back. No new elements — it is the
     seven hexes that are already there, which is why the loudest moment in
     the mode costs nothing in clutter. */
  function combDetonate() {
    const comb = el("rushComb"), g = G();
    if (!comb || !g || reduced()) return;
    const hexes = [...comb.querySelectorAll(".rush-hex")];
    const r = comb.getBoundingClientRect();
    hexes.forEach(h => {
      const b = h.getBoundingClientRect();
      const dx = (b.left + b.width / 2) - (r.left + r.width / 2);
      const dy = (b.top + b.height / 2) - (r.top + r.height / 2);
      const d = Math.hypot(dx, dy) || 1;
      lightHex(h, "hit", 420);
      g.killTweensOf(h);
      g.timeline().to(h, { x: dx / d * 24, y: dy / d * 24, scale: 1.06, duration: .16, ease: "power3.out" })
        .to(h, { x: 0, y: 0, scale: 1, duration: .6, ease: "elastic.out(1,.65)", clearProps: "transform" });
    });
  }

  function paintFound() {
    const list = el("rushFound"), count = el("rushFoundCount");
    if (count) count.textContent = `${S.words.length} word${S.words.length === 1 ? "" : "s"}`;
    if (!list) return;
    const chip = (w, i) =>
      `<span class="rush-chip${w.pangram ? " pangram" : ""}${i === 0 ? " fresh" : ""}">${esc(w.word.toUpperCase())}<b>+${w.points}</b></span>`;
    const g = G();
    const old = [...list.children];
    // One new word on the front of the list is the only case in play. The chips
    // already there make room for it instead of being thrown away and redrawn.
    if (!S.words.length || old.length !== Math.min(40, S.words.length - 1) || !g || reduced()) {
      list.innerHTML = S.words.slice(0, 40).map(chip).join("");
      return;
    }
    const near = old.slice(0, 14);
    const was = near.map(n => ({ x: n.offsetLeft + Number(g.getProperty(n, "x")), top: n.offsetTop }));
    if (old[0]) old[0].classList.remove("fresh");
    list.insertAdjacentHTML("afterbegin", chip(S.words[0], 0));
    if (list.children.length > 40) list.lastElementChild.remove();
    near.forEach((n, i) => {
      if (n.offsetTop === was[i].top)
        g.fromTo(n, { x: was[i].x - n.offsetLeft }, { x: 0, scale: 1, opacity: 1, duration: .26, ease: "power3.out", overwrite: true });
      else g.fromTo(n, { x: 0, scale: 1, opacity: 0 }, { opacity: 1, duration: .26, ease: "power1.out", overwrite: true });
    });
    g.fromTo(list.firstElementChild, { scale: .8, opacity: 0 }, { scale: 1, opacity: 1, duration: .26, ease: "back.out(1.6)" });
  }

  function paintMine(ladder) {
    paintScore();
    paintLadder(ladder);
    paintBest();
  }

  /* THE SCORE COUNTS. It used to snap from 340 to 395, which tells you the
     number changed and nothing else — a number that lands already correct is
     information, not a reward. Rolling it up over a third of a second is the
     oldest trick there is and it is the difference between reading your score
     and watching it grow. FXE.countTo falls back to a straight assignment
     under reduced motion, which is exactly right: the number is still true. */
  function paintScore() {
    const score = el("rushScore");
    if (!score) return;
    const to = S.score;
    const g = G();
    /* ONE TWEEN, KILLED AND REPLACED. Two words 200ms apart start two counts,
       and two counts both writing textContent every frame fight over it — the
       number flickers between two ranges and can settle on the older one.
       FXE.countTo cannot help here: it tweens a fresh object each call, so its
       own killTweensOf has nothing to kill. So the rush owns its counter,
       keeps it on the element, and a new find always kills the one in flight —
       starting from whatever is on screen RIGHT NOW, which is also what makes
       a fast run read as one continuously climbing number rather than a
       series of restarts. */
    if (score._sbCount) { g && g.killTweensOf(score._sbCount); score._sbCount = null; }
    const from = Number(score.dataset.shown || score.dataset.v || 0);
    score.dataset.v = String(to);
    if (g && !reduced() && from !== to) {
      const o = score._sbCount = { v: from };
      g.to(o, { v: to, duration: .34, ease: "power2.out",
        onUpdate: () => { const n = Math.round(o.v); score.dataset.shown = String(n); score.textContent = String(n); },
        onComplete: () => { score.dataset.shown = String(to); score.textContent = String(to); score._sbCount = null; } });
    } else { score.dataset.shown = String(to); score.textContent = String(to); }
    if (from !== to) punch(score, 1.16);
  }

  /* ---------------------------------------------------------------------
     THE LADDER — the reason to keep typing when you are losing.

     Word Rush is a race, and in a race most people are not winning. The
     ladder is the mode's answer to that: a private climb through Warming Up →
     Solid → Sharp → On Fire → Wicked → GENIUS → LEGENDARY, measured against
     the BOARD rather than against the other players, so it keeps paying out
     to somebody in last place who is having a great minute.

     It shipped as a six-character label in the corner of a header, which is
     why nobody was chasing it. It is now a rail: the rung you are on, a bar
     filling toward the next one, and — the important part — the exact number
     of points between you and it. "GENIUS in 140" is a goal. "Wicked" is a
     word.
     --------------------------------------------------------------------- */
  function paintLadder(ladder) {
    const wrap = el("rushLadder"), lab = el("rushLadderLabel"),
          next = el("rushLadderNext"), fill = el("rushLadderFill");
    if (!wrap || !ladder) return;
    const was = lab && lab.dataset.key;
    if (lab) { lab.textContent = ladder.label; lab.dataset.key = ladder.key; }
    wrap.dataset.rung = ladder.key;
    /* The bar measures the CURRENT rung, not the whole board: a bar that
       creeps 4% per word for sixty seconds is a bar nobody looks at twice.
       Between rungs it fills all the way and resets, so there is always a
       finish line inside reach. */
    if (next) next.textContent = ladder.next ? `${ladder.next.label} in ${Math.max(1, ladder.next.at - S.score)}` : "TOP OF THE BOARD";
    if (fill) {
      // Progress THROUGH this rung, from the two absolute thresholds the
      // server sends. At the top of the ladder there is nothing left to climb,
      // so the bar is simply full.
      const from = Number(ladder.at) || 0;
      const to = ladder.next ? Number(ladder.next.at) : 0;
      const frac = ladder.next && to > from ? Math.max(0, Math.min(1, (S.score - from) / (to - from))) : 1;
      fill.style.width = (frac * 100).toFixed(1) + "%";
    }
    // Climbing is an EVENT — the one moment a player who is losing gets to
    // have, so it is allowed to interrupt the screen the way a lead change is.
    if (was && was !== ladder.key) rungUp(ladder);
  }

  function rungUp(ladder) {
    const wrap = el("rushLadder");
    if (wrap) { wrap.classList.remove("up"); void wrap.offsetWidth; wrap.classList.add("up");
      later(() => wrap.classList.remove("up"), 1200); }
    showCall({ tone: "big", text: `${ladder.label}!`, key: "ladder" }, { local: true });
    if (AFX()) AudioFX.play("personal_best", { vol: .38 });
    haptic([28, 40, 28]);
    sparkAt(wrap, 12, "#ffb703");
  }

  /* Your best word so far, kept in front of you. A small thing, but it turns
     a list of chips into a personal best worth beating — and it is the line
     people read out at the end of a round. */
  function paintBest() {
    const best = el("rushFoundBest");
    if (!best) return;
    const top = S.words.reduce((b, w) => (w.word.length > (b ? b.word.length : 0) ? w : b), null);
    best.textContent = top && top.word.length >= 6 ? `BEST: ${top.word.toUpperCase()}` : "";
  }

  /* =====================================================================
     THE RANK RAIL — where friends overtake each other, visibly
     ===================================================================== */
  function paintRanks(standings) {
    const rail = el("rushRanks");
    if (!rail || !standings) return;
    const wasPlace = S.place;
    const wasLeader = (S.standings[0] || {}).id;
    S.standings = standings;
    const mine = standings.findIndex(r => r.id === ME) + 1;
    S.place = mine;
    const place = el("rushPlace");
    if (place) place.textContent = mine ? `#${mine}` : "👀";
    feelTheRoom(standings);
    callMyPlace(mine, wasPlace, standings, wasLeader);

    const Flip = window.Flip;
    // Only when somebody actually changed places: a tick with the same order
    // used to restart a swap that was still on its way.
    const moved = standings.some((r, i) => { const n = rail.querySelector(`[data-rid="${cssEscape(r.id)}"]`); return !n || n.style.order !== String(i); });
    const state = (moved && Flip && !reduced() && rail.children.length) ? Flip.getState(rail.querySelectorAll(".rush-rank")) : null;

    // Rows are keyed by player id and REUSED, not rebuilt — Flip can only
    // animate an element it can still find after the change, and a fresh
    // innerHTML would hand it seven strangers.
    const seen = new Set();
    standings.forEach((r, i) => {
      seen.add(r.id);
      let row = rail.querySelector(`[data-rid="${cssEscape(r.id)}"]`);
      if (!row) {
        row = document.createElement("div");
        row.className = "rush-rank";
        row.dataset.rid = r.id;
        row.innerHTML = `<span class="rr-place"></span>
          ${avatarHtml(r, "rr-av")}
          <span class="rr-name"></span><span class="rr-words"></span><b class="rr-score"></b>`;
        rail.appendChild(row);
      }
      row.querySelector(".rr-place").textContent = String(i + 1);
      row.querySelector(".rr-name").textContent = r.name;
      row.querySelector(".rr-words").textContent = `${r.words || 0}w${r.pangrams ? ` · ${r.pangrams}🐝` : ""}`;
      row.querySelector(".rr-score").textContent = String(r.score || 0);
      row.classList.toggle("me", r.id === ME);
      row.classList.toggle("leader", i === 0 && (r.score || 0) > 0);
      row.classList.toggle("bot", !!r.bot);
      row.classList.toggle("gone", r.connected === false);
      row.style.order = String(i);
    });
    rail.querySelectorAll(".rush-rank").forEach(row => { if (!seen.has(row.dataset.rid)) row.remove(); });

    // In flow, like the results board — see resortBoard. These rows are equal
    // height and only ever swap places, so a transform swap reads the same and
    // the rail keeps its height while it animates instead of collapsing and
    // dragging the rule strip under it up into the rankings.
    if (state && window.Flip) {
      Flip.from(state, { duration: .5, ease: "power3.inOut" });
    }
  }
  /* ---------------------------------------------------------------------
     FEELING THE ROOM

     The worst fifteen seconds in Word Rush are the ones where you cannot see
     a word. The board is static, nothing is happening, and the mode goes
     completely dead in exactly the moment it most needs to keep hold of you.

     But the room is NOT dead in those fifteen seconds — three other people are
     finding words, and the server has been sending their word counts on every
     tick the whole time. That was arriving as a number quietly changing in a
     list nobody was watching. Now every word somebody else finds pulses their
     row, so the dead air fills up with other people racing you.

     It reveals nothing it should not: a COUNT, never a letter. That rule is
     the mode's one real secret and it is not being bent here — you learn that
     Mia found something, exactly as the scoreboard already told you, you just
     finally feel it. */
  function feelTheRoom(standings) {
    const rail = el("rushRanks");
    if (!rail || S.phase !== "live") return;
    const before = S.rivalWords || (S.rivalWords = {});
    let loudest = null;
    for (const r of standings) {
      const had = before[r.id];
      const now = r.words || 0;
      before[r.id] = now;
      if (r.id === ME || had == null || now <= had) continue;
      const row = rail.querySelector(`[data-rid="${cssEscape(r.id)}"]`);
      if (row && !reduced()) {
        row.classList.remove("scored"); void row.offsetWidth; row.classList.add("scored");
        later(() => row.classList.remove("scored"), 700);
      }
      if (!loudest || (r.score || 0) > (loudest.score || 0)) loudest = r;
    }
    /* One sound for the whole tick, not one per rival: four bots finding a
       word on the same tick is four rows lighting up, and four separate
       clicks is a machine gun. Quiet — this is somebody ELSE's good news. */
    if (loudest && AFX()) AudioFX.play("leaderboard_row_lo", { vol: .13 });
  }

  /* YOUR OWN PLACE CHANGING is the most personal thing that can happen in a
     race, and it was a two-character label quietly rewriting itself in the
     corner. Overtaking somebody and being overtaken are different events and
     get different tones — the first is the payoff for the last ten seconds of
     typing, the second is the reason to type for the next ten. */
  function callMyPlace(mine, was, standings, wasLeader) {
    if (!mine || !was || mine === was || S.phase !== "live") return;
    if (!S.words.length && !(standings.find(r => r.id === ME) || {}).score) return;
    const el2 = el("rushPlace");
    if (el2) { el2.classList.remove("up", "down"); void el2.offsetWidth; el2.classList.add(mine < was ? "up" : "down"); }
    if (mine < was) {
      // Taking the lead outright is its own headline; anything else names the
      // person you just went past, because you are not racing a number.
      const passed = standings[mine] ? standings[mine].name : null;
      const tookLead = mine === 1 && wasLeader && wasLeader !== ME;
      showCall({ tone: tookLead ? "jackpot" : "big", key: "myplace",
        text: tookLead ? "YOU TOOK THE LEAD!" : passed ? `YOU PASSED ${up(passed)}!` : `YOU'RE #${mine}!` });
      haptic([22, 34, 30]);
      sparkAt(el2, 10, "#5eb6ff");
    } else {
      const by = standings[mine - 2];
      showCall({ tone: "danger", key: "myplace",
        text: by ? `${up(by.name)} JUST PASSED YOU` : `YOU'VE DROPPED TO #${mine}` });
      haptic([10, 60, 10]);
    }
  }
  function up(n) { return String(n || "").toUpperCase(); }

  // CSS.escape is not everywhere, and a socket id is safe anyway — this is
  // belt-and-braces so a future id format cannot break the selector.
  function cssEscape(v) { return String(v).replace(/["\\]/g, "\\$&"); }

  /* =====================================================================
     THE CLOCK — escalation, and the last ten seconds
     ===================================================================== */
  function startClock() {
    stopClock();
    S.tickHandle = setInterval(paintClock, 100);
    paintClock();
  }
  function stopClock() { if (S.tickHandle) clearInterval(S.tickHandle); S.tickHandle = null; }
  function paintClock() {
    const left = msLeft();
    const clock = el("rushClock"), fill = el("rushFuseFill"), screen = el("screen-rush");
    const secs = Math.ceil(left / 1000);
    if (clock) clock.textContent = secs >= 60 ? "1:00" : `0:${String(Math.max(0, secs)).padStart(2, "0")}`;
    if (fill) fill.style.width = (Math.max(0, left) / S.roundMs * 100).toFixed(2) + "%";
    const finalMs = (S.rules && S.rules.finalCountdownMs) || 10000;
    if (screen) {
      screen.classList.toggle("tense", left <= 20000 && left > finalMs);
      screen.classList.toggle("final", left <= finalMs && left > 0);
    }
    if (left <= 20000 && !S.tenseCalled) { S.tenseCalled = true; if (AFX()) AudioFX.play("bomb_low", { vol: .3 }); }
    // Crossing into the last ten seconds hands the soundtrack over to the
    // finals track. updateMusic re-reads this same state, so the music change
    // and the red screen are one event, not two that have to be kept in step.
    if (left <= finalMs && !S.finalCalled) {
      S.finalCalled = true;
      if (typeof updateMusic === "function") { try { updateMusic(); } catch (e) {} }
    }
    if (left <= finalMs && left > 0) {
      const s = Math.ceil(left / 1000);
      if (s !== S.lastSecondSpoken) {
        S.lastSecondSpoken = s;
        bigCount(s);
        // One note per second, climbing as the number falls, in the board's own
        // key — so the last ten seconds resolve upward instead of rattling.
        if (s <= 3) haptic(s === 1 ? 60 : 26);
        if (AFX()) {
          if (AudioFX.rushClock) AudioFX.rushClock(s);
          else AudioFX.play("fuse_tick_hi", { vol: .34, rate: 1 + (10 - s) * .04 }) || AudioFX.heartbeat();
        }
      }
    }
    if (left <= 0) stopClock();
  }
  /* The last ten numbers, one per second, straight across the middle of the
     screen. Deliberately NOT inside the overlay: the overlay is hidden during
     a live round (it belongs to the intro, the bang and the recap), so a
     countdown parked in it would have been a number nobody could see. */
  function bigCount(n) {
    const host = el("screen-rush");
    if (!host) return;
    const d = document.createElement("div");
    d.className = "rush-bigcount";
    d.setAttribute("aria-hidden", "true");
    d.textContent = String(n);
    host.appendChild(d);
    const g = G();
    if (g && !reduced()) {
      // Somebody is still reading letters through this: it only gets loud at 3.
      g.timeline({ onComplete: () => d.remove() })
        .fromTo(d, { scale: 1.3, opacity: 0 }, { scale: 1, opacity: n <= 3 ? .8 : .42, duration: .24, ease: "power3.out" })
        .to(d, { scale: .92, opacity: 0, duration: .36, ease: "power1.in" }, "+=.08");
      punch(el("rushClock"), n <= 3 ? 1.16 : 1.08);
    } else setTimeout(() => d.remove(), 800);
  }

  /* =====================================================================
     ANNOUNCEMENTS
     ===================================================================== */
  /* The fallback map, for a client whose AudioFX predates rushCall. These are
     the six borrowed samples the scored cues replaced — see the announcer note
     in audio-core.js. */
  const CALL_SFX = { jackpot: "rare_unlock", big: "streak_bonus", hot: "streak_bonus", danger: "bomb_critical", tense: "hard_word", good: "leaderboard_row" };
  /* ONE VOICE. Two calls in the same breath used to overwrite each other before
     either could be read, so a call gets a moment on screen and the next one
     waits for it. Only the more important of two waiting calls survives. News
     about the same thing (your place, twice) replaces itself at once. */
  const CALL_DWELL = 340;
  const CALL_RANK = { jackpot: 3, danger: 2, big: 2, tense: 1, hot: 1, good: 0 };
  function hideCall() {
    clearTimeout(S.callTimer); clearTimeout(S.callWait);
    S.callNext = null; S.callHold = 0; S.callKey = null;
    const bar = el("rushCall"), g = G();
    if (!bar || !bar.classList.contains("show")) return;
    if (!g || reduced()) { bar.className = "rush-call"; return; }
    g.to(bar, { y: -8, opacity: 0, duration: .18, ease: "power2.in", overwrite: true,
      onComplete: () => { bar.className = "rush-call"; g.set(bar, { clearProps: "all" }); } });
  }
  function showCall(call, { local = false } = {}) {
    const bar = el("rushCall");
    if (!bar || !call) return;
    const wait = (S.callHold || 0) - Date.now();
    if (wait > 0 && !(call.key && call.key === S.callKey)) {
      const next = S.callNext;
      if (!next || (CALL_RANK[call.tone] || 0) >= (CALL_RANK[next.call.tone] || 0)) S.callNext = { call, local };
      clearTimeout(S.callWait);
      S.callWait = setTimeout(() => { const n = S.callNext; S.callNext = null;
        if (n && S.phase === "live") showCall(n.call, { local: n.local }); }, wait + 5);
      return;
    }
    S.callHold = Date.now() + CALL_DWELL;
    S.callKey = call.key || null;
    const g = G();
    // The old line leaves upward while the new one arrives under it.
    if (g && !reduced() && bar.classList.contains("show") && bar.textContent !== call.text) {
      const ghost = bar.cloneNode(true);
      ghost.removeAttribute("id"); ghost.removeAttribute("aria-live");
      ghost.setAttribute("aria-hidden", "true");
      ghost.classList.add("leaving");
      ghost.style.top = bar.offsetTop + "px"; ghost.style.left = bar.offsetLeft + "px"; ghost.style.width = bar.offsetWidth + "px";
      bar.after(ghost);
      g.to(ghost, { y: -16, opacity: 0, duration: .16, ease: "power2.in", onComplete: () => ghost.remove() });
    }
    bar.textContent = call.text;
    bar.className = "rush-call show tone-" + (call.tone || "good");
    clearTimeout(S.callTimer);
    S.callTimer = setTimeout(() => { if (!S.callNext) hideCall(); }, 2100);
    /* `local` calls are ones the client raised itself (a rung, a combo break,
       your own place changing) — those already played their own sound at the
       moment they happened, and a caption that re-announces them is two
       sounds for one event. */
    if (!local && AFX()) {
      if (AudioFX.rushCall) AudioFX.rushCall(call.tone);
      else AudioFX.play(CALL_SFX[call.tone] || "leaderboard_row", { vol: call.tone === "jackpot" ? .45 : .3 });
    }
    if (g && !reduced()) g.fromTo(bar, { y: 12, scale: .96, opacity: 0 }, { y: 0, scale: 1, opacity: 1, duration: .28, ease: "power3.out", overwrite: true });
  }

  /* =====================================================================
     OVERLAYS — the 3·2·1, the bang, the between-round recap
     ===================================================================== */
  function overlay(html, { cls = "", ms = 0 } = {}) {
    const o = el("rushOverlay");
    if (!o) return;
    clearTimeout(S.overlayTimer);
    letGo(o);
    o.className = "rush-overlay show " + cls;
    o.innerHTML = html;
    const g = G();
    if (g) {
      g.killTweensOf(o); g.set(o, { clearProps: "opacity" });
      // GO has its own entrance, and after the film the scrim is already there.
      if (cls !== "go" && !S.handedOff && !reduced()) g.fromTo(o, { opacity: 0 }, { opacity: 1, duration: .24, ease: "power1.out", clearProps: "opacity" });
      if (cls !== "go" && o.firstElementChild && !reduced())
        g.fromTo(o.firstElementChild, { y: 14, opacity: 0 }, { y: 0, opacity: 1, duration: .32, ease: "power3.out" });
    }
    if (ms) S.overlayTimer = setTimeout(clearOverlay, ms);
  }
  function clearOverlay({ onto = null, secs = .2 } = {}) {
    const o = el("rushOverlay");
    if (!o) return;
    clearTimeout(S.overlayTimer);
    letGo(o, onto, secs);
    o.className = "rush-overlay";
    o.innerHTML = "";
  }
  /* What was on the overlay fades out on a layer of its own, so the overlay is
     free the same frame and nothing (GO, the next card) ever waits for it.
     `onto` parks that layer somewhere that outlives this screen. */
  function letGo(o, onto, secs = .2) {
    const g = G();
    if (!g || reduced() || !o.firstChild || !o.classList.contains("show") || o.classList.contains("go")) return;
    const ghost = document.createElement("div");
    ghost.className = o.className + " leaving";
    ghost.setAttribute("aria-hidden", "true");
    ghost.append(...o.childNodes);
    ghost.querySelectorAll("[id]").forEach(n => n.removeAttribute("id"));
    if (onto) onto.appendChild(ghost); else o.after(ghost);
    // Words first, dark second, so they are never read across what is arriving.
    if (ghost.firstElementChild) g.to(ghost.firstElementChild, { opacity: 0, duration: .13, ease: "power1.in", overwrite: true });
    g.fromTo(ghost, { opacity: Number(g.getProperty(o, "opacity")) }, { opacity: 0, duration: secs, ease: "power1.inOut", onComplete: () => ghost.remove() });
  }

  /* ---------------------------------------------------------------------
     THE ROUND ARRIVES

     This used to rebuild the entire overlay's innerHTML every 120ms — eight
     times a second, on the biggest piece of text on the screen. That is why
     the intro could not feel like anything: every CSS animation on it was
     restarted before it had played two frames, so the countdown was a number
     being retyped rather than a number landing.

     Built ONCE now, and only the digit inside it is touched. Which finally
     buys the intro the thing it should always have had: each number punches
     in, and the last one hands over to GO.
     --------------------------------------------------------------------- */
  function runIntro(startsAt) {
    overlay(`<div class="rush-intro">
        <div class="ri-round">${multi() ? `ROUND ${S.round} <small>of ${S.rounds}</small>` : "SIXTY SECONDS"}</div>
        <div class="ri-count" id="rushIntroCount"></div>
        <div class="ri-hint">${S.board ? `<b>${S.board.totalWords}</b> words are hiding in here${S.board.totalPangrams ? ` · <b>${S.board.totalPangrams}</b> pangram${S.board.totalPangrams === 1 ? "" : "s"}` : ""}` : ""}</div>
      </div>`, { cls: "intro" });
    runIntro._last = null;
    const tickIn = () => {
      if (S.phase !== "intro") return;
      const left = startsAt - serverNow();
      if (left <= 0) { clearOverlay(); return; }
      let n = Math.ceil(left / 1000);
      // The film hands over ~2.1s out, which flashed a "3" for a tenth of a
      // second before the 2. A number with no time to be read is not shown.
      if (runIntro._last == null) { if (n > 1 && left - (n - 1) * 1000 < 400) n--; }
      else n = Math.min(n, runIntro._last);
      if (n !== runIntro._last) {
        runIntro._last = n;
        const node = el("rushIntroCount");
        if (node) {
          node.textContent = n <= 3 ? String(n) : "GET READY";
          node.classList.toggle("word", n > 3);
          // Only the digit is re-animated, and only when it actually changes.
          const g = G();
          if (g && !reduced()) {
            g.killTweensOf(node);
            // In, a hold, and out again just before the next one is due.
            const stay = left / 1000 - (n - 1);
            g.fromTo(node, { scale: 1.45, opacity: 0 }, { scale: 1, opacity: 1, duration: .3, ease: "power3.out" });
            if (stay > .6) g.to(node, { scale: .84, opacity: 0, duration: .14, delay: stay - .15, ease: "power2.in" });
          }
        }
        if (n <= 3 && AFX()) {
          // In the BOARD's key, so the count into a round belongs to the round
          // it is counting into rather than being a generic three beeps.
          if (AudioFX.rushClock) AudioFX.rushClock(n <= 1 ? 4 : n * 2);
          AudioFX.play("countdown_" + Math.min(3, n), { vol: .3 });
          haptic(n === 1 ? 40 : 18);
        }
      }
      // Land on the second itself, not up to a tick late.
      setTimeout(tickIn, Math.max(8, Math.min(90, (left % 1000) + 2)));
    };
    tickIn();
  }

  /* =====================================================================
     SOCKET — every fact this file draws arrives here
     ===================================================================== */
  /* Screens are only ever TAKEN from the places a player is waiting in — the
     lobby, the home screen, or the previous match's results. Somebody reading
     the shop when a round starts is not dragged out of it, exactly as a
     Passed Bomb turn does not drag them out of it. */
  const WAITING_SCREENS = ["lobby", "home", "rush-over", "over", null];
  function goRushScreen() {
    if (typeof showScreen !== "function") return;
    if (CURRENT_SCREEN === "rush") return;
    if (!WAITING_SCREENS.includes(CURRENT_SCREEN)) return;
    showScreen("rush");
  }

  socket.on("rush_match_start", ({ rounds, roundMs, rules } = {}) => {
    S.active = true;
    S.rounds = rounds || 1; S.roundMs = roundMs || 60000; S.rules = rules || null;
    S.words = []; S.score = 0; S.roundScore = 0; S.chain = 0;
    clearShowTimers();
    dropTheRoom();          // whatever the last match was lit in is not this one
    goRushScreen();
  });

  socket.on("rush_round_intro", ({ round, rounds, board, startsAt, now, standings } = {}) => {
    noteNow(now);
    S.phase = "intro"; S.active = true;
    S.round = round; S.rounds = rounds; S.board = board; S.startsAt = startsAt;
    S.petals = (board && board.outer ? board.outer.slice() : []);
    S.words = []; S.roundScore = 0; S.chain = 0;
    S.rivalWords = {}; S.place = 0;
    S.finalCalled = false; S.tenseCalled = false; S.lastSecondSpoken = null;
    const screen = el("screen-rush");
    if (screen) screen.classList.remove("tense", "final", "locked");
    paintComb(); paintFound(); resetCombo();
    rollPerformance(board);
    if (standings) paintRanks(standings);
    paintRoundPill();
    const sc = el("rushScore");
    if (sc) { const g = G(); if (sc._sbCount && g) g.killTweensOf(sc._sbCount); sc._sbCount = null;
      sc.dataset.v = String(S.score); sc.dataset.shown = String(S.score); sc.textContent = String(S.score); }
    const clock = el("rushClock"); if (clock) clock.textContent = "1:00";
    const fill = el("rushFuseFill"); if (fill) fill.style.width = "100%";
    const tip = el("rushTip");
    if (tip) tip.innerHTML = tipHtml(board);
    setInput(false);
    goRushScreen();
    openTheMatch(board, startsAt);
  });

  /* THE MATCH OPENS WITH A FILM, and then hands straight over to the
     countdown. Two rules govern it, and both are about not taking anything
     from the player:

       · ONCE PER MATCH, not once per round. The cinematic announces that the
         next sixty seconds have started; rounds two and three of a best-of
         are the same sixty seconds continuing, and a film in front of each of
         them is a toll booth. They get the countdown alone, which is what
         they had.
       · IT IS GIVEN A DEADLINE, NOT A LENGTH. The server starts the clock at
         a fixed instant whatever this client is doing, so RushFX is told when
         the round begins and fits itself into what is left after the 3·2·1
         has been paid for (see the timing constants in rush-fx.js). Too
         little left — a late join, a slow load — and it declines to play. The
         countdown then runs exactly as it always did.

     `runIntro` is called EITHER WAY and is never awaited on the critical
     path: if the cinematic throws, fails to load, or is declined for reduced
     motion, the round opens exactly as it did before this file existed. */
  function openTheMatch(board, startsAt) {
    const first = (S.round || 1) <= 1;
    const cinema = window.RushFX && first && S.phase === "intro"
      ? RushFX.open({ board, round: S.round, rounds: S.rounds, msLeft: startsAt - serverNow(),
                      /* WHERE THE FILM PUTS THE BOARD DOWN. The film's last
                         act is flying its seven letters onto these exact
                         seats — the real ones, measured off the real element
                         — so the thing that lands is the board rather than a
                         picture of it. paintComb has already run by here (see
                         rush_round_intro), which is what makes the seats
                         measurable. */
                      handoffTo: "#rushComb",
                      /* …and the live screen puts this roll's colours on
                         BEFORE the overlay tears down, not after. Waiting for
                         the promise would mean the film handing over to a
                         screen that is still the old colour with no letterbox
                         on it — one frame of flicker in the exact place this
                         is trying to be seamless. */
                      onHand: keepTheRoom })
      : null;
    if (!cinema || typeof cinema.then !== "function") return runIntro(startsAt);
    // The countdown is armed the moment the film ends — or immediately, if it
    // declined to play. Nothing here can leave the intro unarmed. keepTheRoom
    // is idempotent, so the belt-and-braces call costs nothing.
    cinema.then(roll => { keepTheRoom(roll); if (S.phase === "intro") runIntro(startsAt); })
      .catch(() => { if (S.phase === "intro") runIntro(startsAt); });
  }

  /* ---------------------------------------------------------------------
     THE MATCH KEEPS THE COLOUR IT WAS OPENED IN.

     The film rolls one of six palettes and used to take it with it, which
     made the opening a thing that happened TO the mode rather than a thing
     the mode did — two and a half seconds of one colour scheme, then sixty
     of another. The roll now stays on #screen-rush for the whole match, and
     every accent in the mode's stylesheet reads off --rush-a/b/c, so the
     centre letter, the clock, the fuse, the countdown, the rings and the
     word box are all the colours the letters arrived in.

     WHAT IT DELIBERATELY DOES NOT TOUCH: the escalation. Red at ten seconds
     and green on GO are signals, and a signal that changes colour between
     matches is one a player has to re-read instead of recognise, so the
     stylesheet overrides the palette outright for both.

     Nothing here is load-bearing. No film (declined, reduced motion, a late
     join, the script failing to load) means no roll, means the defaults in
     the stylesheet — which are the values that were hardcoded there before
     any of this existed. The mode is exactly what it was.
     --------------------------------------------------------------------- */
  function keepTheRoom(roll) {
    const screen = el("screen-rush");
    if (!screen || !roll || !roll.palette) return;
    S.handedOff = !!roll.handed;
    screen.style.setProperty("--rush-a", roll.palette.a);
    screen.style.setProperty("--rush-b", roll.palette.b);
    screen.style.setProperty("--rush-c", roll.palette.c);
    screen.dataset.palette = roll.palette.name;
    // `lit` turns the palette on; `opening` holds the letterbox down from the
    // film handing over until GO, so the screen changes shape twice in a match
    // rather than once per overlay that happens to be up. The letterbox is
    // only ever right while the round is still ahead of the player: a roll
    // that arrives after a cut (rush_go took the screen back) keeps its
    // colour and gets no bars.
    screen.classList.add("lit");
    if (S.phase === "intro") { screen.classList.add("opening"); screen.classList.remove("curtain-up"); }
  }

  /* The room belongs to the match. A new match rolls its own, and a lobby
     exit leaves the screen the way it found it — a palette left behind is a
     screen that is a different colour for reasons nobody can see. */
  function dropTheRoom() {
    const screen = el("screen-rush");
    S.handedOff = false;
    if (!screen) return;
    screen.classList.remove("lit", "opening", "curtain-up");
    ["--rush-a", "--rush-b", "--rush-c"].forEach(v => screen.style.removeProperty(v));
    delete screen.dataset.palette;
  }

  /* THE BOARD'S OWN PERFORMANCE. Seeded by the PUZZLE ID, which means two
     things that both matter: the same board always sounds like itself, and
     every player in the room is holding the same instrument at the same time.
     A shared race has to sound shared — a private random roll per client
     would make "did you hear that" a sentence nobody could answer. */
  function rollPerformance(board) {
    if (!AFX() || !AudioFX.rushPerform) return;
    try { AudioFX.rushPerform((board && board.id) || "rush"); } catch (e) {}
  }

  socket.on("rush_go", ({ endsAt, now, roundMs, board, round, rounds } = {}) => {
    noteNow(now);
    // Belt and braces: the round starting is the hard deadline for the film,
    // whatever its own timer thinks. A cinematic still on screen when the
    // clock is running is a cinematic playing over a round.
    if (window.RushFX && RushFX.playing()) RushFX.skip();
    S.phase = "live"; S.endsAt = endsAt; S.roundMs = roundMs || S.roundMs;
    if (board) { S.board = board; if (!S.petals.length) S.petals = board.outer.slice(); paintComb(); rollPerformance(board); }
    if (round) S.round = round; if (rounds) S.rounds = rounds;
    clearOverlay();
    overlay(`<div class="rush-go">GO!</div>`, { cls: "go", ms: 700 });
    /* THE CURTAIN GOES UP. The letterbox has been down since the film handed
       the board over; this is the one frame in the whole opening where the
       screen gets its full shape back, and it is the same frame a player is
       allowed to start typing in. */
    const scr = el("screen-rush");
    if (scr && scr.classList.contains("opening")) {
      scr.classList.remove("opening");
      scr.classList.add("curtain-up");
      later(() => scr.classList.remove("curtain-up"), 700);
    }
    /* A board the film already flew into its seats does not get dealt a
       second time — it wakes. See combIgnite. */
    if (S.handedOff) { combIgnite(); S.handedOff = false; }
    else combArrive();
    setInput(true);
    startClock();
    if (AFX()) {
      AudioFX.play("game_start", { vol: .34 });
      // The instrument introducing its own range, once, before anybody plays
      // it — so the first note a player strikes is one they have already
      // heard the shape of.
      if (AudioFX.rushBoard) later(() => AudioFX.rushBoard(), 180);
    }
  });

  socket.on("rush_tick", ({ msLeft: left, now, endsAt, standings } = {}) => {
    noteNow(now);
    if (Number.isFinite(endsAt)) S.endsAt = endsAt;
    paintRanks(standings);
  });

  socket.on("rush_word", onWord);
  socket.on("rush_call", call => { if (S.phase === "live") showCall(call); });

  socket.on("rush_lock", () => {
    S.phase = "locked";
    stopClock();
    /* The round ending is not the combo BREAKING. A player who was on a nine
       when the bomb went off should not have their last memory of the round be
       a "COMBO GONE" line — they did not lose it, time did. */
    resetCombo();
    setInput(false);
    const screen = el("screen-rush");
    if (screen) {
      screen.classList.remove("tense", "final");
      screen.classList.add("locked");
    }
    hideCall();
    shakeBoard();
    const clock = el("rushClock"); if (clock) clock.textContent = "0:00";
    const fill = el("rushFuseFill"); if (fill) fill.style.width = "0%";
    overlay(`<div class="rush-boom">💥<span>TIME!</span><small>pencils down</small></div>`, { cls: "boom" });
    combSlam();
    haptic([90, 50, 140]);
    if (AFX()) AudioFX.play("bomb_explosion", { vol: .55 });
    // From the honeycomb. With no origin it looks for the arena's bomb, which is
    // hidden here, and the shockwave went off in the top left corner.
    if (window.FXE) FXE.explosion && FXE.explosion(el("rushComb"));
    const g = G(), boom = document.querySelector("#rushOverlay .rush-boom");
    if (g && boom && !reduced()) {
      g.killTweensOf(boom); g.set(boom, { opacity: 1, y: 0 });
      g.fromTo(boom, { scale: .7 }, { scale: 1, duration: .36, ease: "back.out(1.8)" });
      g.fromTo(boom.children, { y: 14, opacity: 0 }, { y: 0, opacity: 1, duration: .28, delay: .1, stagger: .08, ease: "power3.out" });
    }
  });

  socket.on("rush_round_result", data => {
    S.phase = "recap";
    if (!data) return;
    /* The LAST round used to clear the overlay here and leave the player
       staring at a dead honeycomb until rush_match_over arrived — seconds of
       nothing, which is the "load time between scenes" in the bug report. The
       screen is never blank now: the bang hands over to a tally, and the tally
       hands over to the show. */
    if (data.last) { showTally(data); return; }
    showRoundRecap(data);
  });

  socket.on("rush_match_over", data => {
    S.phase = "over";
    if (data && data.rounds) S.rounds = data.rounds;   // the show asks multi() too
    stopClock();
    // The dark of the tally lifts OFF the results, instead of being cut to them.
    clearOverlay({ onto: document.body, secs: .42 });
    runTheShow(data);
  });

  /* Reconnect / spectate catch-up. The board, the true remaining time, the
     scoreboard — and, for a returning player, their own words back. */
  socket.on("rush_resync", data => {
    if (!data) return;
    noteNow(data.now);
    // Catching up is not a moment for a film — the round is already happening.
    if (window.RushFX && RushFX.playing()) RushFX.skip();
    // …and it is not a moment for a curtain either. Whatever the opening was
    // doing, this client is arriving into a round that is already running.
    S.handedOff = false;
    const scr0 = el("screen-rush");
    if (scr0) scr0.classList.remove("opening", "curtain-up");
    S.active = true;
    S.board = data.board; S.petals = data.board.outer.slice();
    S.round = data.round; S.rounds = data.rounds; S.rules = data.rules || S.rules;
    S.endsAt = data.endsAt; S.roundMs = data.roundMs || S.roundMs;
    S.phase = data.phase === "live" ? "live" : data.phase;
    S.words = [];
    resetCombo();
    if (data.you) {
      S.score = data.you.score; S.roundScore = data.you.roundScore; S.chain = data.you.chain;
      // Points per word are not re-sent (the server has no reason to keep
      // them), so the chips come back without their individual values. The
      // totals are the server's and are exact.
      S.words = (data.you.words || []).slice().reverse().map(w => ({ word: w, points: 0, pangram: false, mult: 1 }));
    } else { S.score = 0; S.roundScore = 0; S.chain = 0; }
    paintRoundPill();
    paintComb(); rollPerformance(S.board); paintFound(); paintMine(data.you ? data.you.ladder : null);
    /* Back INSIDE a combo, if the server still believes in one. The deadline
       is the server's, so a player who reconnects with two seconds of window
       left gets a meter that is one-third full and falling — which is the
       truth — rather than a fresh six and a half seconds of free heat. */
    if (data.you && data.you.chain >= 1 && Number.isFinite(data.you.chainEndsAt) && data.you.chainEndsAt > serverNow()) {
      bumpHeat(data.you.chain, ladderMult(data.you.chain), { tier: data.you.tier, chainEndsAt: data.you.chainEndsAt });
    }
    paintRanks(data.standings);
    const tip = el("rushTip");
    if (tip) tip.innerHTML = tipHtml(S.board);
    if (typeof showScreen === "function") showScreen("rush");
    if (S.phase === "live") { setInput(!data.spectator && !!data.you); startClock(); clearOverlay(); }
    else setInput(false);
  });

  /* The room walking back to the lobby ends the mode, whatever state it was
     in — including a match abandoned mid-round because everybody left. Without
     this the clock interval would keep ticking into a screen nobody is on. */
  socket.on("back_to_lobby", () => { RUSH.reset(); });

  function setInput(on) {
    const input = el("rushInput"), enter = el("rushEnterBtn"), del = el("rushDeleteBtn");
    // A spectator watches; they never type. IS_SPECTATOR is game.js's, and it
    // is the same flag every other screen honours.
    const allowed = on && !(typeof IS_SPECTATOR !== "undefined" && IS_SPECTATOR);
    [input, enter, del].forEach(n => { if (n) n.disabled = !allowed; });
    const comb = el("rushComb");
    if (comb) comb.classList.toggle("dead", !allowed);
    if (allowed && input && !(window.IS_MOBILE)) setTimeout(() => { try { input.focus(); } catch (e) {} }, 60);
  }

  /* The beat between the explosion and the results. Deliberately says
     something true and specific (the room's word count) rather than spinning a
     generic spinner — it is the last thing on screen before the podium. */
  function showTally(data) {
    const found = (data && data.wall && Number(data.wall.foundTotal)) || 0;
    overlay(`<div class="rush-tally">
        <div class="rt-head">COUNTING IT UP…</div>
        <div class="rt-sub">${found ? `${found} word${found === 1 ? "" : "s"} found in this room` : "totting up the board"}</div>
        <div class="rt-bar"><i></i></div>
      </div>`, { cls: "tally" });
    if (AFX()) AudioFX.play("round_over", { vol: .35 });
  }

  /* =====================================================================
     BETWEEN ROUNDS
     ===================================================================== */
  function showRoundRecap(data) {
    const me = (data.rows || []).find(r => r.id === ME);
    const top = (data.roundStandings || [])[0];
    const best = (data.wall && data.wall.longest && data.wall.longest[0]) || null;
    const missed = (data.wall && data.wall.missed || []).slice(0, 4);
    const rows = (data.standings || []).map((r, i) =>
      `<div class="rr-line ${r.id === ME ? "me" : ""}"><span>${i + 1}</span><b>${esc(r.name)}</b><i>${r.score}</i></div>`).join("");
    overlay(`<div class="rush-recap">
        <div class="rcap-head">ROUND ${data.round} DONE</div>
        ${top ? `<div class="rcap-top">🏁 ${esc(top.name)} took the round with <b>${top.score}</b></div>` : ""}
        ${me ? `<div class="rcap-mine">You: <b>${me.roundScore}</b> from ${me.words.length} word${me.words.length === 1 ? "" : "s"}${me.pangrams.length ? ` · 🐝 ${me.pangrams.length} pangram${me.pangrams.length === 1 ? "" : "s"}` : ""}</div>` : ""}
        ${best ? `<div class="rcap-best">Word of the round: <b>${esc(best.word.toUpperCase())}</b> <small>(${esc(best.by.join(", "))})</small></div>` : ""}
        ${missed.length ? `<div class="rcap-missed">Nobody found: ${missed.map(w => `<span>${esc(w.toUpperCase())}</span>`).join("")}</div>` : ""}
        <div class="rcap-board">${rows}</div>
        <div class="rcap-next" id="rushNextIn"></div>
      </div>`, { cls: "recap" });
    if (AFX()) AudioFX.play("round_over", { vol: .4 });
    let left = Math.round((data.nextInMs || 9000) / 1000);
    const paint = () => {
      const n = el("rushNextIn");
      if (!n) return;
      n.textContent = left > 0 ? `Round ${data.round + 1} in ${left}…` : "Here we go…";
      left--;
      if (left >= -1) S.recapTimer = setTimeout(paint, 1000);
    };
    clearTimeout(S.recapTimer);
    paint();
  }

  /* =====================================================================
     THE SHOW — what 0:00 turns into
     ===================================================================== */
  /* ONE RULE, and everything below follows from it: the results screen is
     BUILT in full before it is shown, and a beat only ever fades a section
     that is already occupying its final space.

     It used to be built a section at a time — podium at 3.1s, winner at 3.9s,
     awards at 5.2s, the wall at 6.4s — which meant the page grew five times
     while people were reading it and the action bar walked 1200px down the
     screen underneath their thumb. Worse, for the whole two seconds of the
     score count-up the board's rows were out of flow (GSAP Flip's `absolute`
     mode collapses the container it is animating inside), so the buttons and
     the countdown line slid UP and rendered underneath the rows. That is the
     stacked mess in the bug report, and it is a layout bug, not a slow one.

     So: build everything, show the screen, then reveal. `.rs-beat` is opacity
     only — see the rush show rules in style.css — which is a compositor job
     and cannot move anything. */
  const BEATS = ["rushPodium", "rushWinner", "rushFinalBoard", "rushAwards", "rushWall"];
  function stageBeat(id) { const n = el(id); if (n) { n.classList.add("rs-beat"); n.classList.remove("in"); } return n; }
  function revealBeat(id) { const n = el(id); if (n) n.classList.add("rs-beat", "in"); return n; }

  function runTheShow(data) {
    clearShowTimers();
    const standings = (data && data.standings) || [];
    const winner = standings[0] || null;
    const myPlace = standings.findIndex(s => s.id === ME) + 1;
    if (typeof LAST_GAME_WON !== "undefined") { try { LAST_GAME_WON = !!(winner && winner.id === ME); } catch (e) {} }
    window.RUSH_LAST = data;

    /* --- build, all of it, before anybody sees any of it --- */
    BEATS.forEach(stageBeat);
    buildFinalBoard(standings);
    buildPodium(standings);
    buildWinner(winner);
    buildAwards((data && data.awards) || []);
    buildWall((data && data.wall) || null, data);

    if (typeof showScreen === "function") showScreen("rush-over");

    const again = el("rushAgainBtn");
    if (again) again.style.display = (typeof IS_HOST !== "undefined" && IS_HOST) ? "" : "none";

    /* --- the room walks back to the lobby together ---
       The SAME clock game.js runs for a Passed Bomb result: a wall-clock
       deadline that takes you back itself when it expires, so a missed
       back_to_lobby packet (a locked phone, a backgrounded tab, three seconds
       of dead wifi) can no longer strand the room on this screen. The server's
       own broadcast still wins whenever it arrives — this only runs second. */
    const returnMs = Math.max(4000, Number(data && data.lobbyReturnMs) || 40000);
    if (typeof startLobbyCountdown === "function") startLobbyCountdown(returnMs, "rushCountdownNote");
    else {
      const note = el("rushCountdownNote");
      let left = Math.round(returnMs / 1000);
      const tick = () => {
        if (!note) return;
        note.textContent = left > 0 ? `Everyone returns to the lobby in ${left}s…` : "";
        if (left-- > 0) S.showTimers.push(setTimeout(tick, 1000));
      };
      tick();
    }

    /* --- the beats ---
       Under a second and a half, and NOTHING is a hole. A beat can only fade
       in a section that is already holding its space, which means holding a
       section back leaves an empty rectangle exactly its size on screen — the
       old eight-second drip did that to the top half of the page, and an empty
       results screen reads as a results screen that has not loaded. So the
       reveals cascade top-down and are all done inside half a second; the one
       thing that actually takes time is the count-up, and that happens on rows
       that have been visible the whole way.

       The payoff is late and costs no layout: confetti, the winner's flourish
       and the fanfare are overlays, so they land when the scores do. */
    if (reduced()) {
      // No cascade and no count-up animation, but the celebration still plays:
      // it is sound and a cosmetic flourish, not motion, and dropping it would
      // quietly take the winner's fanfare away from the people who need the
      // motion turned down.
      BEATS.forEach(revealBeat);
      countUpBoard(standings);
      celebrate(winner, myPlace);
      return;
    }
    revealPodium();
    revealWinner(winner);
    revealBeat("rushFinalBoard");
    later(() => countUpBoard(standings), 180);
    later(() => revealAwards(), 180);
    later(() => revealWall(), 320);
    later(() => celebrate(winner, myPlace), 1500);
    // A floor, not a beat: if anything above throws, nothing stays invisible.
    later(() => BEATS.forEach(revealBeat), 2500);
  }

  function buildFinalBoard(standings) {
    const board = el("rushFinalBoard");
    if (!board) return;
    board.innerHTML = standings.map(r => `
      <div class="rf-row" data-rid="${cssEscape(r.id)}" data-live="0" style="order:${r.place}">
        <span class="rf-place">${r.place}</span>
        ${avatarHtml(r, "rf-av")}
        <span class="rf-name">${esc(r.name)}${r.bot ? ' <i class="rf-bot">BOT</i>' : ""}</span>
        <span class="rf-meta">${r.words} words${r.pangrams ? ` · 🐝${r.pangrams}` : ""}${r.longestWord ? ` · ${esc(r.longestWord.toUpperCase())}` : ""}</span>
        <b class="rf-score">0</b>
      </div>`).join("");
  }

  /* Scores climbing while places swap. The re-sort runs on a handful of
     checkpoints rather than every frame: a list that reorders sixty times a
     second is noise, and a list that reorders six times is a race. */
  function countUpBoard(standings) {
    const board = el("rushFinalBoard");
    if (!board) return;
    const rows = standings.map(r => ({ r, node: board.querySelector(`[data-rid="${cssEscape(r.id)}"]`) })).filter(x => x.node);
    /* Driven by ELAPSED TIME, not by a step counter. A count-up paced by
       `setTimeout(65)` finishes late by however much the browser throttled it
       — on a busy phone that is seconds — and "the scores are still climbing"
       is a bad thing for the results screen to be doing when the podium
       arrives. This lands on the real numbers at 1300ms, always. */
    const DURATION = 1300;
    const t0 = (window.performance && performance.now) ? performance.now() : Date.now();
    let lastSort = 0, beat = 0;
    if (AFX()) AudioFX.play("leaderboard_row", { vol: .25 });
    const frame = () => {
      const now = (window.performance && performance.now) ? performance.now() : Date.now();
      const t = Math.min(1, (now - t0) / DURATION);
      const eased = 1 - Math.pow(1 - t, 3);
      rows.forEach(({ r, node }) => {
        const v = Math.round((r.score || 0) * eased);
        const b = node.querySelector(".rf-score");
        if (b) b.textContent = String(v);
        node.dataset.live = String(v);
      });
      // Re-sort on a handful of checkpoints, so a player who finishes higher
      // visibly climbs past the people they beat — a list that re-sorts every
      // frame is noise, one that re-sorts six times is a race.
      if (t - lastSort >= .18 || t === 1) { lastSort = t; resortBoard(board); }
      if (AFX() && t * 8 > beat) { beat = Math.floor(t * 8) + 1; AudioFX.play("coin", { vol: .1, rate: .9 + t * .5 }); }
      if (t < 1) requestAnimationFrame(frame);
      else if (AFX()) AudioFX.play("personal_best", { vol: .3 });
    };
    if (reduced()) {
      // No animation: the numbers are simply correct, immediately.
      rows.forEach(({ r, node }) => {
        const b = node.querySelector(".rf-score");
        if (b) b.textContent = String(r.score || 0);
        node.dataset.live = String(r.score || 0);
      });
      resortBoard(board);
    } else frame();
  }
  function resortBoard(board) {
    const Flip = window.Flip;
    const nodes = [...board.querySelectorAll(".rf-row")];
    const before = nodes.slice().sort((a, b) => Number(a.style.order) - Number(b.style.order));
    nodes.sort((a, b) => Number(b.dataset.live || 0) - Number(a.dataset.live || 0));
    // Nobody moved: leave a swap that is still travelling alone.
    const moved = nodes.some((n, i) => n !== before[i]);
    const state = (moved && Flip && !reduced()) ? Flip.getState(nodes) : null;
    nodes.forEach((n, i) => {
      n.style.order = String(i);
      const p = n.querySelector(".rf-place");
      if (p) p.textContent = String(i + 1);
      n.classList.toggle("top", i === 0);
    });
    // NO `absolute: true`. These rows are all the same height and only ever
    // swap places, so a plain transform swap reads identically — and it leaves
    // them IN FLOW, which is what stops the board collapsing to nothing and
    // dropping the buttons underneath it seven times in two seconds.
    if (state && Flip) Flip.from(state, { duration: .42, ease: "power3.inOut" });
  }

  function buildPodium(standings) {
    const podium = el("rushPodium");
    if (!podium) return;
    const top = standings.slice(0, 3);
    const order = [1, 0, 2];   // silver, gold, bronze — the shape of a real podium
    podium.innerHTML = order.filter(i => top[i]).map(i => {
      const r = top[i];
      return `<div class="rp-col place-${i + 1}">
        <div class="rp-card">
          ${avatarHtml(r, "rp-av")}
          <div class="rp-name">${esc(r.name)}</div>
          <div class="rp-score">${r.score}</div>
        </div>
        <div class="rp-step"><span>${["🥇", "🥈", "🥉"][i]}</span></div>
      </div>`;
    }).join("");
  }
  function revealPodium() {
    const podium = revealBeat("rushPodium");
    if (!podium || !podium.children.length) return;
    const g = G();
    if (g && !reduced()) {
      g.fromTo(podium.querySelectorAll(".rp-col"),
        // Up out of the ground, bronze then silver then gold. Dropping in from
        // above took all three through the page header.
        { y: 46, opacity: 0, scale: .94 },
        { y: 0, opacity: 1, scale: 1, duration: .46, ease: "back.out(1.3)",
          delay: i => podium.children[i].classList.contains("place-1") ? .24 : podium.children[i].classList.contains("place-2") ? .12 : 0,
          onStart: () => { if (AFX()) AudioFX.play("ui_click_lo", { vol: .3 }); } });
    }
    if (AFX()) AudioFX.play("win_sting", { vol: .4, when: .25 });
  }

  function buildWinner(winner) {
    const winEl = el("rushWinner");
    if (!winEl) return;
    if (!winner) { winEl.innerHTML = ""; winEl.classList.remove("show"); return; }
    winEl.innerHTML = `
      <div class="rwin-art">${avatarHtml(winner, "rwin-av")}</div>
      <div class="rwin-text">
        <div class="rwin-name">${typeof prizeNameHtml === "function" ? prizeNameHtml(winner, { name: winner.name }) : esc(winner.name)}</div>
        <div class="rwin-line">wins the rush with <b>${winner.score}</b> points</div>
        <div class="rwin-sub">${winner.words} words${winner.pangrams ? ` · ${winner.pangrams} pangram${winner.pangrams === 1 ? "" : "s"}` : ""}${winner.longestWord ? ` · longest: ${esc(winner.longestWord.toUpperCase())}` : ""}</div>
      </div>`;
  }
  function revealWinner(winner) {
    const winEl = revealBeat("rushWinner");
    // `.show` marks a real winner card. It is now a paint, not a display flip:
    // the card has been holding its own space since the first frame.
    if (winEl && winner) winEl.classList.add("show");
  }
  /* The payoff, on the beat the scores land. All of it is overlay work —
     confetti, a cosmetic flourish, a fanfare — so none of it moves the page. */
  function celebrate(winner, myPlace) {
    if (!winner) return;
    if (window.FXE) FXE.confetti && FXE.confetti();
    // The winner's own victory cosmetic, on everybody's screen — the same
    // flourish Passed Bomb plays, from the same helper.
    if (typeof playVictoryFlourish === "function") { try { playVictoryFlourish(winner); } catch (e) {} }
    if (AFX()) AudioFX.victoryFanfare(myPlace || 0);
  }

  function buildAwards(list) {
    const host = el("rushAwards");
    if (!host) return;
    if (!list || !list.length) { host.innerHTML = ""; return; }
    host.innerHTML = `<h3 class="rush-sec-head">🏅 AWARDS</h3><div class="ra-grid">` +
      list.map(a => `<div class="ra-card${a.playerId === ME ? " mine" : ""}">
          <span class="ra-emoji">${esc(a.emoji)}</span>
          <span class="ra-label">${esc(a.label)}</span>
          <span class="ra-who">${esc(a.name)}</span>
          <span class="ra-blurb">${esc(a.detail || a.blurb)}</span>
        </div>`).join("") + `</div>`;
  }
  function revealAwards() {
    const host = revealBeat("rushAwards");
    if (!host) return;
    const cards = host.querySelectorAll(".ra-card");
    if (!cards.length) return;
    const g = G();
    if (g && !reduced()) {
      g.fromTo(cards, { y: 20, opacity: 0, rotation: (i) => (i % 2 ? 3 : -3) },
        { y: 0, opacity: 1, rotation: 0, duration: .38, ease: "back.out(2)", stagger: .07 });
    }
    cards.forEach((c, i) => later(() => {
      if (AFX()) AudioFX.play("leaderboard_row" + (i % 3 === 1 ? "_hi" : i % 3 === 2 ? "_lo" : ""), { vol: .3 });
    }, i * 70));
  }

  /* The wall. Four questions, in the order people actually ask them. */
  function buildWall(wall, data) {
    const host = el("rushWall");
    if (!host) return;
    if (!wall) { host.innerHTML = ""; return; }
    const chips = ws => ws.map(w => `<span class="wall-chip">${esc(String(w).toUpperCase())}</span>`).join("");
    const mine = (wall.uniques || []).find(u => u.id === ME);
    const boards = (data && data.roundBoards) || [];
    host.innerHTML = `
      <h3 class="rush-sec-head">📖 THE WORD WALL</h3>
      <div class="wall-grid">
        ${wall.pangrams && wall.pangrams.length ? `<div class="wall-card pangrams">
          <h4>🐝 Pangrams</h4>
          ${wall.pangrams.map(p => `<div class="wall-pang ${p.found ? "got" : "lost"}"><b>${esc(p.word.toUpperCase())}</b>${p.found ? `<span>found by ${esc(p.by.join(", "))}</span>` : "<span>nobody found it</span>"}</div>`).join("")}
        </div>` : ""}
        ${wall.longest && wall.longest.length ? `<div class="wall-card">
          <h4>📏 Biggest words in the room</h4>
          ${wall.longest.map(l => `<div class="wall-long"><b>${esc(l.word.toUpperCase())}</b><span>${esc(l.by.join(", "))}</span></div>`).join("")}
        </div>` : ""}
        ${mine && mine.words.length ? `<div class="wall-card mine">
          <h4>💎 Only you found</h4><div class="wall-chips">${chips(mine.words.slice(0, 18))}</div>
        </div>` : ""}
        ${wall.everyone && wall.everyone.length ? `<div class="wall-card">
          <h4>🤝 Everybody got these</h4><div class="wall-chips">${chips(wall.everyone.slice(0, 18))}</div>
        </div>` : ""}
        ${wall.missed && wall.missed.length ? `<div class="wall-card missed">
          <h4>😱 Great words you ALL walked past</h4><div class="wall-chips">${chips(wall.missed)}</div>
        </div>` : ""}
        ${boards.length ? `<div class="wall-card boards">
          <h4>🍯 ${boards.length > 1 ? "The boards" : "The board"}</h4>
          ${boards.map((b, i) => `<div class="wall-board"><span class="wall-bletters"><i>${esc((b.center || "").toUpperCase())}</i>${(b.outer || []).map(c => `<em>${esc(c.toUpperCase())}</em>`).join("")}</span><small>${boards.length > 1 ? `round ${i + 1} · ` : ""}${b.totalWords} words</small></div>`).join("")}
        </div>` : ""}
      </div>`;
  }
  function revealWall() {
    const host = revealBeat("rushWall");
    if (!host || !host.children.length) return;
    const g = G();
    if (g && !reduced()) g.fromTo(host.querySelectorAll(".wall-card"), { y: 18, opacity: 0 }, { y: 0, opacity: 1, duration: .38, ease: "power3.out", stagger: .06 });
    if (AFX()) AudioFX.play("ui_page_open", { vol: .25 });
  }

  /* =====================================================================
     WIRING
     ===================================================================== */
  function wire() {
    const comb = el("rushComb");
    if (comb) comb.addEventListener("click", e => {
      const hex = e.target.closest && e.target.closest(".rush-hex");
      if (!hex || comb.classList.contains("dead")) return;
      typeLetter(hex.dataset.letter);
      const input = el("rushInput");
      if (input && !window.IS_MOBILE) { try { input.focus(); } catch (err) {} }
      // The press itself is :active and .note; a third scale here fought both.
    });
    const input = el("rushInput");
    if (input) {
      /* Typing on a real keyboard has to sound like tapping a hex, or the
         instrument only exists for people playing with a thumb. The `input`
         event is the only signal that covers every way a character can arrive
         (keys, autocorrect, paste, a phone's own keyboard), so the note is
         played for whatever was ADDED since the last paint rather than off a
         keydown that half of those never fire. */
      let lastTyped = "";
      input.addEventListener("input", () => {
        const now = input.value.toLowerCase().replace(/[^a-z]/g, "");
        if (now.length > lastTyped.length && now.startsWith(lastTyped)) {
          for (const ch of now.slice(lastTyped.length)) noteFor(ch);
        }
        lastTyped = now;
        paintTyped();
      });
      /* Anything that changes the box from OUTSIDE the input event — a
         submit, a backspace, a new round — re-syncs the tracker to whatever
         is actually in there now. Snapping it to "" instead would make the
         next keystroke look like the whole word arriving at once, and play
         every letter of it. */
      input.addEventListener("rush-cleared", () => {
        lastTyped = input.value.toLowerCase().replace(/[^a-z]/g, "");
      });
      input.addEventListener("keydown", e => {
        if (e.key === "Enter") { e.preventDefault(); submit(); }
        // Space is a submit too: under time pressure people hammer the biggest
        // key on the board, and punishing that costs a word for no reason.
        else if (e.key === " ") { e.preventDefault(); submit(); }
      });
    }
    const enter = el("rushEnterBtn"); if (enter) enter.addEventListener("click", submit);
    const del = el("rushDeleteBtn"); if (del) del.addEventListener("click", () => { backspace(); const i = el("rushInput"); if (i && !window.IS_MOBILE) { try { i.focus(); } catch (e) {} } });

    const stopCountdown = () => { if (typeof stopLobbyCountdown === "function") stopLobbyCountdown(); };
    const again = el("rushAgainBtn");
    if (again) again.addEventListener("click", () => { socket.emit("play_again"); clearShowTimers(); stopCountdown(); if (typeof showScreen === "function") showScreen("lobby"); });
    const lobby = el("rushLobbyBtn");
    if (lobby) lobby.addEventListener("click", () => { clearShowTimers(); stopCountdown(); if (typeof showScreen === "function") showScreen("lobby"); });
    const challenge = el("rushChallengeBtn");
    if (challenge) challenge.addEventListener("click", () => {
      if (!ROOM) return;
      const link = `${location.origin}${location.pathname}?room=${ROOM.code}`;
      const winner = (window.RUSH_LAST && window.RUSH_LAST.standings || [])[0];
      const won = !!(winner && winner.id === ME);
      const text = (won ? `🐝 I just won a SpellBomb Word Rush with ${winner.score} points — think you can beat that?`
                        : `🐝 We're playing SpellBomb Word Rush — 60 seconds, one honeycomb. Jump in!`) + `\n${link}`;
      const fallback = () => {
        if (navigator.clipboard) navigator.clipboard.writeText(text).then(() => toast("📋 Copied — send it!")).catch(() => toast("Copy this: " + link));
        else toast("Copy this: " + link);
      };
      if (navigator.share) navigator.share({ text }).catch(err => { if (!err || err.name !== "AbortError") fallback(); });
      else fallback();
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", wire);
  else wire();

  /* A tiny public surface, for game.js (screen routing) and for tests. */
  RUSH.state = S;
  RUSH.isActive = () => S.active;
  RUSH.reset = () => {
    S.active = false; S.phase = "idle";
    if (window.RushFX && RushFX.playing()) RushFX.skip();
    stopClock(); resetCombo(); clearShowTimers(); clearOverlay(); dropTheRoom();
    // The show's return deadline belongs to the match that just ended.
    if (typeof stopLobbyCountdown === "function") stopLobbyCountdown();
  };
  window.WordRush = RUSH;
})();
