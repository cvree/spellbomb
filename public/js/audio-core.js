"use strict";
/* =====================================================================
   SpellBomb audio core — the ONE place the mix is defined.

   Pure logic only: no Web Audio, no DOM, no timers of its own. The same
   file runs in the browser (as window.SBAudioCore, loaded before
   game.js) and in Node (require()'d by test/audio.test.js), so every
   number a player hears is a number a test can assert.

   The mixing model (top-right slider is the true master):
     music = master × musicVol × trackGain × duck
     voice = voiceVol                          (master does NOT scale voice —
                                                 the spoken word answers only to
                                                 its own Word Voice Volume slider)
     sfx   = master                (per-effect gain applied at play time)
     ticks = master × tickVolume(fuse, holder, intensity) × duck
   ===================================================================== */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.SBAudioCore = factory();
})(typeof self !== "undefined" ? self : this, function () {

  const num = v => { const n = Number(v); return Number.isFinite(n) ? n : NaN; };
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const clamp01 = v => { const n = num(v); return Number.isFinite(n) ? clamp(n, 0, 1) : 0; };

  /* ---- sliders' authoritative ranges (mirrored by the DOM inputs) ---- */
  const MASTER_MAX = 1.1;       // top-right VOL slider / settings "Master volume"
  const MUSIC_VOL_MAX = 0.55;   // settings "Music volume" slider
  const DEFAULT_MASTER = 0.5;

  /* Music was simply too loud: the old default (0.16, flat, ignoring the
     master) sat on top of the spoken words. New/missing preferences now
     default to ~22% of the music slider's range — and music additionally
     scales with the master, so it always sits beneath voice and key SFX.
     A saved value, including an explicit 0, is always preserved. */
  const DEFAULT_MUSIC_VOL = 0.12;
  /* On phones the fuse ticks, TTS voice, and SFX all come out of the same
     tiny speaker with no stereo separation — music needs to sit even lower
     under the spoken word than it does on desktop. Only applies when there's
     no saved preference yet (see resolveMusicVol); once a player has an
     opinion, saved always wins regardless of device. */
  const DEFAULT_MUSIC_VOL_MOBILE = 0.10;

  function resolveMusicVol(saved, isMobile) {
    const fallback = isMobile ? DEFAULT_MUSIC_VOL_MOBILE : DEFAULT_MUSIC_VOL;
    if (saved == null || saved === "") return fallback;
    const v = num(saved);
    if (!Number.isFinite(v)) return fallback;
    return clamp(v, 0, MUSIC_VOL_MAX);
  }

  function resolveMaster(saved) {
    if (saved == null || saved === "") return DEFAULT_MASTER;
    const v = num(saved);
    if (!Number.isFinite(v)) return DEFAULT_MASTER;
    return clamp(v, 0, MASTER_MAX);
  }

  /* ---- word voice volume ----
     Deliberately its OWN slider, independent of Master Volume: the spoken
     word is the one sound the game is built around, so it defaults to
     max/full volume and stays there until the player explicitly turns it
     down in Settings — dragging Master never touches it. A saved value,
     including an explicit low value, is always preserved. */
  const VOICE_VOL_MIN = 0.3;    // settings "Word voice volume" slider floor
  const VOICE_VOL_MAX = 1;      // settings "Word voice volume" slider ceiling
  const DEFAULT_VOICE_VOL = VOICE_VOL_MAX;

  function resolveVoiceVol(saved) {
    if (saved == null || saved === "") return DEFAULT_VOICE_VOL;
    const v = num(saved);
    if (!Number.isFinite(v)) return DEFAULT_VOICE_VOL;
    return clamp(v, VOICE_VOL_MIN, VOICE_VOL_MAX);
  }

  /* ---- music tracks ----
     One role per supplied MP3 (all nine used, none duplicated). gain is
     loudness normalization: each track's EBU R128 integrated loudness was
     measured with ffmpeg and aligned DOWN to the quietest track
     (-12.1 LUFS), so gain = 10^((-12.1 − LUFS)/20) and never exceeds 1
     (HTMLAudio.volume cannot exceed 1, so normalizing upward is impossible
     without clipping the mix model).                                     */
  const MUSIC_TRACKS = {
    menu:     { src: "/audio/music/menu.mp3",     gain: 0.99, lufs: -12.0, from: "PolishedMagicSpellLobby.mp3",             role: "home + nav pages for returning players" },
    tutorial: { src: "/audio/music/tutorial.mp3", gain: 1.00, lufs: -12.1, from: "FunFarmTutorialVibes.mp3",                role: "home screen for brand-new players" },
    lobby:    { src: "/audio/music/lobby.mp3",    gain: 0.77, lufs:  -9.8, from: "SpellLobbyTutorialGRAND.mp3",             role: "room lobby (rules + anticipation)" },
    game:     { src: "/audio/music/game.mp3",     gain: 0.94, lufs: -11.6, from: "AtTheGatesOfaSpellSimpleFlowElegant.mp3", role: "early game (Easy/Medium tiers)" },
    tension:  { src: "/audio/music/tension.mp3",  gain: 0.91, lufs: -11.3, from: "DramaticWordOff.mp3",                     role: "rising tension (Hard/Evil tiers)" },
    finals:   { src: "/audio/music/finals.mp3",   gain: 0.87, lufs: -10.9, from: "FinalsHypesEpicBuilder.mp3",              role: "final two players standing" },
    victory:  { src: "/audio/music/victory.mp3",  gain: 0.85, lufs: -10.7, from: "PureWinner.Victory.mp3",                  role: "game-over screen when YOU won" },
    results:  { src: "/audio/music/results.mp3",  gain: 0.99, lufs: -12.0, from: "PoppyLobby.mp3",                          role: "game-over screen when you didn't win" },
    daily:    { src: "/audio/music/daily.mp3",    gain: 0.92, lufs: -11.4, from: "LearningClimbingTheSearchUplift.mp3",     role: "Daily Challenge (7-word solo climb)" }
  };

  /* ---- mixing formulas ---- */
  function musicTarget({ master, musicVol, trackGain = 1, musicOn = true, muted = false, duck = 1 }) {
    if (muted || !musicOn) return 0;
    const m = clamp(num(master) || 0, 0, MASTER_MAX);
    const v = clamp(num(musicVol) || 0, 0, MUSIC_VOL_MAX);
    return clamp01(m * v * clamp01(trackGain) * clamp01(duck));
  }

  /* Master Volume deliberately does NOT appear in this formula — the word
     reader answers only to its own Word Voice Volume slider (+ optional
     per-word server emphasis via `base`), never to Master. `muted` still
     applies: the discrete Sound mute toggle silences everything, voice
     included — only the continuous Master slider is excluded. */
  function voiceVolume({ voiceVol, base = 1, muted = false }) {
    if (muted) return 0;
    const v = clamp(num(voiceVol) || 0, 0, VOICE_VOL_MAX) * clamp01(base);
    if (v <= 0) return 0;                 // zero volume means SILENCE, never a floor
    return clamp(v, 0.05, 1);             // audible floor only once actually audible
  }

  function sfxGain({ master, muted = false }) {
    if (muted) return 0;
    return clamp(num(master) || 0, 0, MASTER_MAX);
  }

  /* ---- bomb ticks ----
     Subtle clock under the turn: slow and quiet on a fresh fuse, smoothly
     faster + slightly louder as the fuse burns, a touch more urgent when
     YOU hold the bomb, and cut just before the explosion lands so the
     boom hits clean silence. All curves are pure so tests can pin them. */
  const TICKS_STORAGE_KEY = "spellbomb_ticks";   // "on" (default) | "off"
  const TICK_CUTOFF_FRAC = 0.965;                // stop ~0.25s before impact on an 8s fuse
  const TICK_MIN_FRAC = 0.02;                    // no ticking before the fuse is actually lit

  function ticksEnabled(saved) { return saved !== "off"; }

  function tickInterval(frac) {                  // ms between ticks: ~750 → ~150, smooth
    const f = clamp01(frac);
    return Math.round(750 - (750 - 150) * Math.pow(f, 1.35));
  }

  function tickVolume({ frac, holder = false, intensity = 1 }) {
    const f = clamp01(frac);
    const base = 0.10 + 0.16 * Math.pow(f, 1.25);          // 0.10 → 0.26: present, never dominant
    return clamp01(base * (holder ? 1.25 : 1) * clamp01(intensity));
  }

  function tickRate(frac) { return 1 + 0.28 * clamp01(frac); }  // slight pitch climb with pressure

  /* ---- speech ducking ----
     While a word is being spoken, music and ticks dip out of the way and
     then come back smoothly. Voice and gameplay SFX are never ducked. */
  const DUCK = {
    music: 0.35,        // music target multiplier while speaking
    ticks: 0.40,        // tick-bus gain while speaking
    attackMs: 120,      // how fast the dip lands
    releaseMs: 450      // how gently everything comes back
  };

  /* ---- music state machine ----
     Screens/room state → one music key. Pure, so every transition in the
     state map is unit-testable. Crossfade/no-restart behavior lives in
     the Music manager; this only decides WHAT should be playing.       */
  function pickMusicKey(s) {
    s = s || {};
    if (s.dailyActive) return "daily";
    switch (s.screen) {
      case "over": return s.meWon ? "victory" : "results";
      /* WORD RUSH. The mode has one escalation and it is the clock, so the
         music escalates on the clock too: the body of the minute runs on the
         tension bed and the last ten seconds hand over to the finals track —
         the same cue Passed Bomb saves for its final two players, because
         this is the same feeling. */
      case "rush": return s.rushFinal ? "finals" : "tension";
      case "rush-over": return s.meWon ? "victory" : "results";
      case "lobby": return "lobby";
      case "game": {
        const r = s.room;
        if (!r || !r.running) return "menu";
        if (r.total > 2 && r.alive === 2) return "finals";
        if (r.tier === "Hard" || r.tier === "Evil") return "tension";
        return "game";
      }
      default: // home + every nav page (daily intro is dailyActive-gated above)
        return s.newPlayer ? "tutorial" : "menu";
    }
  }

  /* ---- TickScheduler ----
     Single-owner tick loop. Injectable clock + player so tests drive it
     deterministically. A generation counter makes overlapping loops
     structurally impossible: any stale callback sees a stale generation
     and dies silently, and start() while active is a no-op.            */
  class TickScheduler {
    constructor({ play, setTimeout: st, clearTimeout: ct } = {}) {
      this._play = play || (() => {});
      this._st = st || ((fn, ms) => setTimeout(fn, ms));
      this._ct = ct || (h => clearTimeout(h));
      this._timer = null;
      this._gen = 0;
      this.active = false;
      this.frac = 0;
      this.holder = false;
      this.intensity = 1;
    }
    start() {
      if (this.active) return;                     // never a second loop
      if (this.frac >= TICK_CUTOFF_FRAC) return;   // too late to start ticking
      this.active = true;
      const gen = ++this._gen;
      const loop = () => {
        if (!this.active || gen !== this._gen) return;
        if (this.frac >= TICK_CUTOFF_FRAC) { this.stop(); return; }
        this._play({
          frac: this.frac,
          vol: tickVolume({ frac: this.frac, holder: this.holder, intensity: this.intensity }),
          rate: tickRate(this.frac)
        });
        this._timer = this._st(loop, tickInterval(this.frac));
      };
      loop();
    }
    update({ frac, holder, intensity } = {}) {
      if (frac != null) this.frac = clamp01(frac);
      if (holder != null) this.holder = !!holder;
      if (intensity != null) this.intensity = clamp01(intensity);
      if (this.active && this.frac >= TICK_CUTOFF_FRAC) this.stop();
    }
    stop() {
      this.active = false;
      this._gen++;                                  // orphan any in-flight callback
      if (this._timer != null) { this._ct(this._timer); this._timer = null; }
    }
  }

  /* ---- music level sink ----
     iOS Safari makes HTMLMediaElement.volume READ-ONLY (it silently ignores
     writes), which is why the volume sliders "moved but did nothing" on
     phones. The fix routes each music element through a Web Audio GainNode;
     this helper is the single place that decides which knob to turn. It
     prefers the gain node and only falls back to element volume when no
     AudioContext is available. Returns which path was used so tests (and
     QA) can prove the gain path wins. */
  function applyMusicLevel(sink, target) {
    const v = clamp01(target);
    if (sink && sink.gain && sink.gain.gain) { sink.gain.gain.value = v; return "gain"; }
    if (sink && sink.el) { try { sink.el.volume = v; } catch (e) {} return "element"; }
    return "none";
  }

  /* ---- round timer ----
     Elapsed time for the CURRENT round (not the room's lifetime). The server
     stamps every room_update with roundElapsedMs (authoritative, 0 before the
     first round, frozen once the round ends). The client keeps
     {elapsedMs, atLocalMs} and ticks locally between broadcasts — resyncing on
     every broadcast and reconnect, so suspension/reload can never drift it.
     Pure math here so tests pin it. */
  function roundTimerElapsed(base, nowLocalMs) {
    if (!base || !Number.isFinite(base.elapsedMs) || !Number.isFinite(base.atLocalMs)) return null;
    return Math.max(0, base.elapsedMs + (nowLocalMs - base.atLocalMs));
  }
  function formatElapsed(ms) {
    if (!Number.isFinite(ms) || ms < 0) ms = 0;
    const s = Math.floor(ms / 1000);
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    const mm = h > 0 ? String(m).padStart(2, "0") : String(m);
    return (h > 0 ? h + ":" + mm : mm) + ":" + String(sec).padStart(2, "0");
  }

  /* =====================================================================
     THE TROPHY ROOM'S VOICE — the leaderboard, scored
     ---------------------------------------------------------------------
     The leaderboard used to open on a triangle-wave arpeggio up a major
     triad, and eight copies of one row blip 60ms apart underneath it. That
     is the exact shape of a 1985 coin-op jingle: three oscillators, one
     chord, no room. It is why the trophy room sounded like a toy while the
     rest of the game sounded produced.

     What replaces it is scored the way a real cue is scored, and the SCORE
     LIVES HERE — as data, in this pure module — so every note, every gain
     and every entry time is a number a test can assert without a browser.
     game.js owns the instruments; this owns the music.

     THE RULES OF THE ROOM (all of them are audible):

     1. ONE KEY. Everything the leaderboard can play — the open fanfare, a
        podium landing, a hovered row, a tab, an opened speller card, the
        "find me" ping — is drawn from G major pentatonic. The screen fires
        several of these on top of each other constantly (you can hover a
        row while the fanfare is still ringing), so they are written to be
        CONSONANT WHEN THEY COLLIDE. That is the whole trick: not fewer
        sounds, sounds that cannot clash.

     2. SUS BEFORE MAJOR. The open cue puts the root, the fifth and the
        ninth down first and only lands the third half a second later, so
        the cue RESOLVES instead of announcing. Nothing here strikes a full
        major triad on beat one — that single habit is most of the
        difference between a fanfare and a jingle.

     3. NO VOICE PLAYS ALONE. A note is a bell PLUS a bed PLUS air PLUS a
        floor. A bare oscillator is what a cheap cue sounds like.

     4. QUIET. Peak sum of any cue stays well under the master's headroom
        (see cuePeak, pinned by test/audio.test.js). This screen is read,
        not watched — it must be able to play twenty times in a session
        without becoming something to turn off.

     Voice names below are rendered by AudioFX in game.js:
       air     band-passed noise sweep — breath (rise, or `fall` for shimmer)
       pad     detuned unison bed through a moving lowpass
       sub     the floor: a sine below the root, with a slight pitch drop
       impact  the arrival transient — a felt mallet, never an explosion
       bell    struck FM metal: the notes you actually hear
       pluck   a short mallet (marimba-ish) for rows, tabs and hovers
     Every event is {v, when, dur, vol, …voice options}; `f` is the note
     (or notes, for a pad). Times are seconds from the moment the cue fires.
     ===================================================================== */
  const LB_NOTES = {
    G1: 48.999, G2: 97.999, D3: 146.832, G3: 195.998, B3: 246.942,
    D4: 293.665, G4: 391.995, A4: 440.000, B4: 493.883,
    D5: 587.330, E5: 659.255, G5: 783.991, A5: 880.000, B5: 987.767
  };
  const N = LB_NOTES;

  /* Opening the screen. ~2.4s, three movements: breath in, the arrival
     (impact + floor + the sus chord), then the third resolving late over a
     shimmer. The old cue was 8 notes in 0.6s; this is 4 notes in 2.4s and
     reads as bigger, because a room is what makes something sound big. */
  function lbOpenCue() {
    return [
      { v: "air",    when: 0,    dur: 0.62, vol: 0.042, from: 380,  to: 5200, q: 0.75, verb: 0.35 },
      { v: "pad",    when: 0.02, dur: 2.30, vol: 0.055, f: [N.G2, N.D3, N.G3], cut: [300, 2100], detune: 7, verb: 0.55 },
      { v: "impact", when: 0.50,            vol: 0.240, f: 88, verb: 0.30 },
      { v: "sub",    when: 0.50, dur: 1.55, vol: 0.155, f: N.G1, drop: 0.92 },
      { v: "bell",   when: 0.50, dur: 2.40, vol: 0.085, f: N.G4, ratio: 2.02, index: 1.9, verb: 0.60, pan: -0.14 },
      { v: "bell",   when: 0.60, dur: 2.20, vol: 0.066, f: N.D5, ratio: 2.74, index: 1.6, verb: 0.62, pan:  0.16 },
      /* the ninth — colour, not resolution. It is deliberately the quietest
         note in the chord: loud enough to hear, never loud enough to be the
         thing you remember. */
      { v: "bell",   when: 0.69, dur: 1.90, vol: 0.040, f: N.A5, ratio: 3.01, index: 1.2, verb: 0.66, pan: -0.08 },
      /* the third, half a beat late: this is the resolution, and the reason
         the cue has a shape instead of a shout */
      { v: "bell",   when: 1.03, dur: 2.30, vol: 0.058, f: N.B4, ratio: 2.31, index: 1.5, verb: 0.64, pan: 0.10 },
      { v: "pad",    when: 1.03, dur: 1.60, vol: 0.030, f: [N.D4, N.G4, N.B4], cut: [900, 3400], type: "triangle", detune: 5, verb: 0.70 },
      { v: "air",    when: 1.06, dur: 0.85, vol: 0.026, from: 5200, to: 9000, q: 0.6, verb: 0.50, fall: true }
    ];
  }

  /* A podium place landing. Called once per medal, and deliberately BOTTOM
     UP (bronze, silver, gold) so the three arrivals are a rising figure that
     culminates in the champion rather than a countdown away from them.
     Everything below the podium is a list and stays silent — the old code
     fired this eight times and the medals stopped meaning anything. */
  function lbRowCue(place) {
    const P = { 3: { f: N.D5, when: 0.46, vol: 0.052, tone: 5 },
                2: { f: N.G5, when: 0.62, vol: 0.058, tone: 6 },
                1: { f: N.B5, when: 0.80, vol: 0.068, tone: 7 } }[place];
    if (!P) return [];
    const out = [{ v: "pluck", f: P.f, when: P.when, dur: place === 1 ? 1.10 : 0.75, vol: P.vol, tone: P.tone, verb: 0.50 }];
    if (place === 1) {                     // gold gets a floor and a shimmer; the others do not
      out.push({ v: "sub", f: N.G2, when: P.when, dur: 0.70, vol: 0.075, drop: 0.90 });
      out.push({ v: "air", when: P.when + 0.03, dur: 0.50, vol: 0.022, from: 5400, to: 9500, q: 0.6, verb: 0.50, fall: true });
    }
    return out;
  }

  /* Hovering a row. The pitch walks DOWN the board — #1 is the top of the
     ladder — so running the cursor down the list plays a descending
     pentatonic run and running it back up climbs. Grouped in threes so a
     fifty-row board still fits inside two octaves, and quiet enough
     (0.028) that it reads as texture rather than as a sound effect. */
  const LB_HOVER_LADDER = [1, 0.8909, 0.7937, 0.6674, 0.5946, 0.5];   // B5 A5 G5 E5 D5 B4
  function lbHoverCue(rank) {
    const r = Math.max(1, Math.floor(Number(rank) || 1));
    const i = Math.min(LB_HOVER_LADDER.length - 1, Math.floor((r - 1) / 3));
    return [{ v: "pluck", f: N.B5 * LB_HOVER_LADDER[i], when: 0, dur: 0.22, vol: 0.028, tone: 4, verb: 0.28 }];
  }

  /* Opening somebody's speller card. A card is a small event, so this is a
     small cue: one mallet, one bell, a floor under it, and the top of the
     chord only for the podium — the card for #41 should not sound like the
     card for #1. */
  function lbCardCue(place) {
    const p = Number(place) || 0;
    const out = [
      { v: "air",   when: 0,    dur: 0.26, vol: 0.030, from: 900, to: 5200, q: 0.7, verb: 0.30 },
      { v: "sub",   f: N.G2,  when: 0.02, dur: 0.50, vol: 0.070, drop: 0.92 },
      { v: "pluck", f: N.G4,  when: 0.02, dur: 0.60, vol: 0.055, tone: 6, verb: 0.40 },
      { v: "bell",  f: N.D5,  when: 0.07, dur: 1.10, vol: 0.040, ratio: 2.40, index: 1.4, verb: 0.55 }
    ];
    if (p >= 1 && p <= 3) out.push({ v: "bell", f: N.B5, when: 0.13, dur: 1.30, vol: 0.030, ratio: 2.10, index: 1.1, verb: 0.60 });
    return out;
  }
  /* Closing one. A fourth below the open, half the level: the same gesture
     played backwards, which is what "it went away" sounds like. */
  function lbCardCloseCue() {
    return [{ v: "pluck", f: N.D4, when: 0, dur: 0.30, vol: 0.035, tone: 3, verb: 0.25 }];
  }

  /* "Find me" — the board scrolling to your row. Two notes UP a fourth (the
     only rising interval on this screen that is not the fanfare) plus a
     floor, so it reads as arriving somewhere rather than as another blip. */
  function lbLocateCue() {
    return [
      { v: "air",   when: 0,    dur: 0.34, vol: 0.035, from: 600, to: 6200, q: 0.7, verb: 0.35 },
      { v: "sub",   f: N.G2, when: 0,    dur: 0.45, vol: 0.080, drop: 0.90 },
      { v: "pluck", f: N.D5, when: 0,    dur: 0.40, vol: 0.050, tone: 6, verb: 0.40 },
      { v: "pluck", f: N.G5, when: 0.11, dur: 0.70, vol: 0.055, tone: 7, verb: 0.50 }
    ];
  }

  /* The board's own tabs. The shop's tabSwitch is two bare oscillator tones;
     on this screen they get the room's instruments instead, pitched by tab
     index so moving right walks up the chord and moving left walks back
     down. Same idea, played by the same band as everything else here. */
  const LB_TAB_LADDER = [N.G4, N.B4, N.D5, N.G5];
  function lbTabCue(i) {
    const f = LB_TAB_LADDER[Math.max(0, Math.min(LB_TAB_LADDER.length - 1, Math.floor(Number(i) || 0)))];
    return [
      { v: "pluck", f,       when: 0,     dur: 0.28, vol: 0.050, tone: 6, verb: 0.35 },
      { v: "bell",  f: f * 2, when: 0.045, dur: 0.55, vol: 0.022, ratio: 2.40, index: 1.1, verb: 0.50 }
    ];
  }

  /* ---- cue analysis (for tests, and for anyone tuning by ear) ----
     cuePeak is the loudest instant in a cue: for every event start, the sum
     of every event still sounding at that moment. It is the number that
     decides whether a cue is "produced" or "clipped", and audio.test.js
     pins a ceiling on it for all six of the cues above. */
  function cueLength(events) {
    return (events || []).reduce((m, e) => Math.max(m, (e.when || 0) + (e.dur || 0.12)), 0);
  }
  function cuePeak(events) {
    const evs = events || [];
    let peak = 0;
    for (const at of evs.map(e => e.when || 0)) {
      let sum = 0;
      for (const e of evs) {
        const s = e.when || 0, d = e.dur || 0.12;
        if (at >= s && at < s + d) sum += Math.abs(Number(e.vol) || 0);
      }
      peak = Math.max(peak, sum);
    }
    return peak;
  }
  /* Every pitch any leaderboard cue can play, for the "one key" test. */
  function lbAllCues() {
    return {
      open: lbOpenCue(), card: lbCardCue(1), cardPlain: lbCardCue(0), cardClose: lbCardCloseCue(),
      locate: lbLocateCue(), tab0: lbTabCue(0), tab1: lbTabCue(1),
      row1: lbRowCue(1), row2: lbRowCue(2), row3: lbRowCue(3),
      hover1: lbHoverCue(1), hover50: lbHoverCue(50)
    };
  }

  return {
    MASTER_MAX, MUSIC_VOL_MAX, DEFAULT_MASTER, DEFAULT_MUSIC_VOL, DEFAULT_MUSIC_VOL_MOBILE,
    VOICE_VOL_MIN, VOICE_VOL_MAX, DEFAULT_VOICE_VOL,
    resolveMusicVol, resolveMaster, resolveVoiceVol,
    MUSIC_TRACKS,
    musicTarget, voiceVolume, sfxGain,
    TICKS_STORAGE_KEY, TICK_CUTOFF_FRAC, TICK_MIN_FRAC,
    ticksEnabled, tickInterval, tickVolume, tickRate,
    DUCK, pickMusicKey, TickScheduler, clamp01,
    applyMusicLevel, roundTimerElapsed, formatElapsed,
    /* the trophy room's score — pure data, rendered by AudioFX in game.js */
    LB_NOTES, LB_HOVER_LADDER, LB_TAB_LADDER,
    lbOpenCue, lbRowCue, lbHoverCue, lbCardCue, lbCardCloseCue, lbLocateCue, lbTabCue,
    lbAllCues, cueLength, cuePeak
  };
});
