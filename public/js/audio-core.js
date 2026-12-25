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

  /* The board's tabs are played by tabCue, shared with the shop — see
     "category tabs" under THE HOUSE BAND below. One gesture, one sound. */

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
      locate: lbLocateCue(),
      row1: lbRowCue(1), row2: lbRowCue(2), row3: lbRowCue(3),
      hover1: lbHoverCue(1), hover50: lbHoverCue(50)
    };
  }

  /* =====================================================================
     THE HOUSE BAND PLAYS THE WHOLE GAME
     ---------------------------------------------------------------------
     The leaderboard proved the point: a cue sounds expensive when it is
     SCORED (one key, real instruments, a room around them) and cheap when
     it is three oscillators and a delay line. Everything below extends
     that from one screen to all of them.

     Three things are happening here, and they are worth separating:

     1. ONE ROOM, FOR EVERYTHING. `SFX_SPACE` gives every sample in the
        89-file pack a reverb SEND. This is the single change that makes
        the game sound like one game: a dry click next to a reverberant
        fanfare reads as two apps stitched together, no matter how good
        either one is. The amounts are small and deliberate — and three
        families of sound are pinned at EXACTLY ZERO, because reverb on a
        timing cue is not a mix decision, it is a gameplay bug:
          · the fuse tick   — you are counting it
          · the typing tick — it has to land under your finger
          · letter feedback — it answers a keystroke, mid-word
        Everything else gets between a hint and half.

     2. EVERY SCREEN ARRIVES DIFFERENTLY. `SCREEN_CUES` scores one arrival
        per screen. They are all in the same G pentatonic — walking from
        the shop to the leaderboard should not sound like changing radio
        station — but each has its own REGISTER, TIMBRE and SHAPE, which
        is what makes a room feel like a different room without a key
        change. The vault is low and wide; Reward Drops is a bright
        cluster; Settings is two small dry taps and nothing else.

     3. THE GAME'S BIG MOMENTS GET THE STUDIO. The victory fanfare, the
        chest payoff, the streak ladder and the tab flick were all still
        oscillator arpeggios. They are scored now, out of the same voices,
        in the same room.

     Everything here is pure data. test/audio.test.js asserts the key, the
     ceilings, the zero-wet families and the shape of every cue.
     ===================================================================== */

  /* ---- pitch ----
     Notes by name so a cue reads as music instead of as a list of
     frequencies. Equal temperament off A4 = 440. */
  const SEMITONE = { C: 0, "C#": 1, D: 2, "D#": 3, E: 4, F: 5, "F#": 6, G: 7, "G#": 8, A: 9, "A#": 10, B: 11 };
  function hz(note) {
    const m = /^([A-G]#?)(-?\d)$/.exec(String(note));
    if (!m) return NaN;
    const midi = (Number(m[2]) + 1) * 12 + SEMITONE[m[1]];
    return 440 * Math.pow(2, (midi - 69) / 12);
  }
  /* The game's scale. Everything audible outside the arena is drawn from
     it, which is why cues can overlap without anyone tuning them against
     each other. Two octaves of it, low to high, for the ladders. */
  const SCALE = ["G2", "A2", "B2", "D3", "E3", "G3", "A3", "B3", "D4", "E4",
                 "G4", "A4", "B4", "D5", "E5", "G5", "A5", "B5", "D6", "E6"];
  const step = i => hz(SCALE[Math.max(0, Math.min(SCALE.length - 1, Math.round(i)))]);

  /* ---- one room, for everything ----
     Reverb send per sample. Keys are matched longest-prefix-first, so
     "fuse_tick_hi" finds the "fuse_tick" rule without needing its own. */
  const SFX_SPACE_RULES = [
    /* ZERO. Timing cues. Do not put these in a room — see the note above. */
    ["fuse_tick", 0], ["type_tick", 0], ["letter_correct", 0], ["letter_wrong", 0], ["ui_hover", 0],
    /* A hint. UI answering a press: it should sound like it happened HERE. */
    ["ui_click", 0.07], ["ui_toggle", 0.07], ["ui_dropdown", 0.09], ["ui_page_open", 0.14], ["travel", 0.16], ["heartbeat", 0.05], ["inst_", 0],
    ["word_ping", 0.10], ["word_repeat", 0.12], ["equip_", 0.14], ["room_copy_code", 0.10],
    /* Small. Feedback with a result attached. */
    ["word_correct", 0.18], ["word_failed", 0.20], ["ui_success", 0.20], ["ui_error", 0.16],
    ["coin", 0.18], ["shop_broke", 0.16], ["lobby_", 0.20], ["room_", 0.20], ["profile_open", 0.18],
    /* Medium. Things that happen to the whole table. */
    ["bomb_pass", 0.28], ["bomb_catch", 0.26], ["pass_", 0.28], ["turn_change", 0.26],
    ["player_", 0.32], ["new_round", 0.32], ["shop_buy", 0.30], ["streak_bonus", 0.30],
    ["word_incoming", 0.26], ["difficulty_", 0.30], ["hard_word", 0.30], ["daily_", 0.30],
    ["countdown_", 0.34], ["game_start", 0.38], ["bomb_half", 0.22], ["bomb_low", 0.24],
    ["bomb_critical", 0.26], ["bomb_final", 0.30],
    /* Big. The moments the room is FOR. */
    ["win_sting", 0.46], ["lose_sting", 0.42], ["game_over", 0.46], ["round_over", 0.42],
    ["bomb_explosion", 0.40], ["post_boom_pop", 0.30], ["final_two", 0.46], ["sudden_death", 0.46],
    ["boss_word", 0.44], ["chest_open", 0.44], ["chest_buy", 0.40], ["chest_lock", 0.34], ["chest_riser", 0.30], ["reward_fanfare", 0.44], ["rare_unlock", 0.48], ["personal_best", 0.46],
    ["leader_points", 0.44], ["leaderboard_row", 0.40]
  ];
  const SFX_SPACE_DEFAULT = 0.12;
  const SFX_SPACE_MAX = 0.5;       // past this the pack stops sounding like a pack
  function sfxVerb(name) {
    const n = String(name || "");
    let best = null;
    for (const [prefix, amount] of SFX_SPACE_RULES)
      if (n.indexOf(prefix) === 0 && (!best || prefix.length > best[0].length)) best = [prefix, amount];
    return best ? best[1] : SFX_SPACE_DEFAULT;
  }

  /* ---- the reward kit is played, not replayed ----
     Every sound that GIVES the player something (scripts/build-cv-sfx.py
     builds them: coins, purchases, chests, unlocks, dailies, streaks, points,
     the right-word "yes") is nudged a little each time it plays: a few cents
     of pitch and a few milliseconds of lateness. Small enough that the note is
     still the note (everything stays inside a quarter-tone of the G pentatonic
     it was written in) and the timing still lands on the action, big enough
     that the twentieth coin of the night is not the first coin again.

     Timing cues (ticks, typing, letter feedback) are never in this family —
     jitter there would be a gameplay bug, not a performance. */
  /* ---- how loud each family sits in the mix ----
     A gain applied at play time, on top of the caller's own `vol`. The rule
     is simple: things you do a hundred times a session (hover, click, a
     menu, a coin ticking up, someone joining) are SMALL, so the moments
     that matter — a chest, a fanfare, the bomb — have room to be big. 1 is
     "as the caller asked"; everything not listed stays at 1. */
  const SFX_LEVEL_RULES = [
    ["ui_hover", 0.45], ["ui_click", 0.42], ["ui_dropdown", 0.42], ["ui_toggle", 0.42],
    ["ui_page_open", 0.45], ["ui_error", 0.5], ["ui_success", 0.5], ["room_copy_code", 0.42],
    ["room_", 0.5], ["lobby_", 0.42], ["profile_open", 0.45], ["type_tick", 0.5],
    ["coin", 0.3], ["leader_points", 0.5], ["leaderboard_row", 0.5], ["word_correct", 0.6],
    ["equip_", 0.5], ["daily_", 0.55], ["streak_bonus", 0.55], ["shop_buy", 0.65],
    ["shop_broke", 0.5], ["personal_best", 0.7],
    /* the peaks keep every bit of their level */
    ["chest_buy", 1], ["chest_open", 1], ["reward_fanfare", 1], ["rare_unlock", 0.9]
  ];
  function sfxLevel(name) {
    const n = String(name || "");
    let best = null;
    for (const [prefix, amount] of SFX_LEVEL_RULES)
      if (n.indexOf(prefix) === 0 && (!best || prefix.length > best[0].length)) best = [prefix, amount];
    return best ? best[1] : 1;
  }
  /* The same idea for the synthesized cues: screen arrivals, tab flicks,
     ladders, leaderboard notes and coin melodies play at CUE_CALM; only the
     moments that are meant to land (chest reveal/payoff, victory, the
     pangram) are rendered at full level. */
  const CUE_CALM = 0.5;

  const REWARD_VARY_PREFIXES = ["coin", "shop_buy", "shop_broke", "ui_success", "personal_best",
    "rare_unlock", "chest_open", "equip_", "leader_points", "leaderboard_row", "streak_bonus",
    "daily_", "word_correct", "chest_buy", "reward_fanfare",
    /* the everyday UI too: a click is not a timing cue, and twenty identical
       clicks in a row is exactly the machine-gun feel this is here to stop */
    "ui_click", "ui_page_open", "ui_dropdown", "ui_toggle", "ui_error", "room_", "lobby_", "profile_open",
    /* and the things that happen every turn */
    "travel", "bomb_pass", "bomb_catch", "turn_change", "word_failed", "chest_lock"];
  const REWARD_VARY_CENTS = 14;     // ± — a sixth of a semitone at most
  const REWARD_VARY_MS = 9;         // 0..this late, never early
  function rewardVary(name, rnd) {
    const n = String(name || "");
    if (!REWARD_VARY_PREFIXES.some(p => n.indexOf(p) === 0)) return null;
    const r = typeof rnd === "function" ? rnd : Math.random;
    const cents = (r() * 2 - 1) * REWARD_VARY_CENTS;
    return { rate: Math.pow(2, cents / 1200), delay: r() * REWARD_VARY_MS / 1000, cents };
  }

  /* ---- cue construction helpers ----
     Written once so a screen's arrival is three lines of intent rather
     than fifteen lines of object literals. */
  const bell  = (n, when, dur, vol, o) => Object.assign({ v: "bell",  f: hz(n), when, dur, vol, verb: 0.55 }, o || {});
  const pluck = (n, when, dur, vol, o) => Object.assign({ v: "pluck", f: hz(n), when, dur, vol, verb: 0.35 }, o || {});
  const padOf = (ns, when, dur, vol, o) => Object.assign({ v: "pad", f: ns.map(hz), when, dur, vol, verb: 0.55 }, o || {});
  const subOf = (n, when, dur, vol, o) => Object.assign({ v: "sub",  f: hz(n), when, dur, vol }, o || {});
  const airOf = (when, dur, vol, from, to, o) => Object.assign({ v: "air", when, dur, vol, from, to, q: 0.7, verb: 0.4 }, o || {});

  /* ---- every screen arrives differently ----
     Same key, different rooms. Each entry is a whole scene in under a
     second and a half, because an arrival that outlives the animation
     under it stops being an arrival and becomes a jingle.

     A screen with no entry here falls back to `page`, and the leaderboard
     deliberately has none: it owns lbOpenCue, which is a bigger event
     than any of these. */
  const SCREEN_CUES = {
    /* Home: warm, wide, resolved. The one place in the game that is
       allowed to sound like it is glad you are back. */
    home: () => [
      airOf(0, 0.42, 0.030, 320, 3800),
      padOf(["G2", "D3", "G3", "B3"], 0.04, 1.60, 0.048, { cut: [280, 1900], detune: 8 }),
      subOf("G1", 0.16, 0.90, 0.100, { drop: 0.94 }),
      bell("G4", 0.16, 1.60, 0.060, { ratio: 2.02, index: 1.6, pan: -0.10 }),
      bell("D5", 0.28, 1.40, 0.040, { ratio: 2.74, index: 1.3, pan: 0.12 })
    ],
    /* Lobby: an open fifth and nothing on top of it. Deliberately does
       not resolve — the room has not started yet. */
    lobby: () => [
      airOf(0, 0.34, 0.026, 500, 4200),
      pluck("G3", 0.02, 0.55, 0.048, { tone: 6 }),
      pluck("D4", 0.13, 0.80, 0.052, { tone: 7 }),
      subOf("G2", 0.02, 0.50, 0.075, { drop: 0.92 })
    ],
    /* The vault. Low, slow, and the widest thing in the game — the cards
       on the shelf are the bright objects, so the room they sit in is not. */
    shop: () => [
      airOf(0, 0.70, 0.032, 240, 2600),
      padOf(["G2", "D3", "A3"], 0.02, 2.00, 0.052, { cut: [200, 1500], detune: 9 }),
      subOf("G1", 0.22, 1.30, 0.130, { drop: 0.90 }),
      bell("G3", 0.22, 2.00, 0.055, { ratio: 2.31, index: 1.4, verb: 0.65, pan: -0.12 }),
      bell("D4", 0.40, 1.70, 0.030, { ratio: 3.01, index: 1.1, verb: 0.68, pan: 0.14 })
    ],
    /* Reward Drops: a gift. A bright cluster arriving all at once, then
       shimmer off the top — the only arrival that sparkles. */
    drops: () => [
      airOf(0, 0.30, 0.028, 900, 6000),
      subOf("G2", 0.04, 0.55, 0.085, { drop: 0.92 }),
      bell("D5", 0.04, 1.20, 0.050, { ratio: 2.02, index: 1.6, pan: -0.14 }),
      bell("G5", 0.10, 1.30, 0.042, { ratio: 2.40, index: 1.3, pan: 0.10 }),
      bell("B5", 0.17, 1.40, 0.030, { ratio: 3.01, index: 1.1, verb: 0.66 }),
      airOf(0.20, 0.70, 0.022, 5600, 9600, { fall: true, verb: 0.5 })
    ],
    /* The Daily is a climb, so its arrival climbs. Three steps, no chord. */
    daily: () => [
      airOf(0, 0.36, 0.026, 600, 5000),
      pluck("G4", 0.02, 0.42, 0.046, { tone: 6 }),
      pluck("A4", 0.12, 0.46, 0.048, { tone: 6 }),
      pluck("D5", 0.22, 0.85, 0.052, { tone: 7 }),
      subOf("G2", 0.02, 0.45, 0.070, { drop: 0.92 })
    ],
    /* The Gauntlet: the Daily's three steps UP, inverted into a descent, with
       weight underneath it. The Daily is a climb and says so; the Gauntlet is
       a descent into somewhere you can lose something, and the same three
       notes falling instead of rising is the cheapest possible way to say
       "you know this room, and it is not the safe one". Still G pentatonic,
       like every other cue in the game, so walking here from anywhere else
       never sounds like changing radio station. */
    gauntlet: () => [
      airOf(0, 0.40, 0.028, 520, 4200),
      pluck("D5", 0.02, 0.46, 0.050, { tone: 7 }),
      pluck("A4", 0.13, 0.48, 0.048, { tone: 6 }),
      pluck("G4", 0.24, 0.90, 0.052, { tone: 6 }),
      subOf("G2", 0.04, 0.70, 0.080, { drop: 0.88 })
    ],
    /* You. One warm note and a bed under it — the smallest arrival that
       still sounds like somewhere. */
    profile: () => [
      padOf(["G3", "B3", "D4"], 0.02, 1.20, 0.038, { cut: [400, 2200], type: "triangle", detune: 6 }),
      bell("G4", 0.04, 1.30, 0.052, { ratio: 2.02, index: 1.5 }),
      subOf("G2", 0.04, 0.55, 0.065, { drop: 0.93 })
    ],
    /* Settings is a workbench, not a destination. Two small dry taps.
       This is the quietest cue in the game and it is meant to be — the
       screen you open to turn things DOWN must not shout on the way in. */
    settings: () => [
      pluck("D4", 0, 0.20, 0.026, { tone: 4, verb: 0.14 }),
      pluck("G4", 0.07, 0.26, 0.022, { tone: 5, verb: 0.16 })
    ],
    /* About / the update log: soft and curious, one high note left ringing. */
    about: () => [
      airOf(0, 0.44, 0.024, 400, 4400),
      padOf(["G3", "D4"], 0.02, 1.30, 0.034, { cut: [320, 1800], detune: 7 }),
      bell("B4", 0.14, 1.50, 0.040, { ratio: 2.74, index: 1.2, verb: 0.62 })
    ],
    /* The word list. A library: one note, quiet, gone. */
    words: () => [
      pluck("G4", 0, 0.34, 0.040, { tone: 5, verb: 0.30 }),
      bell("D5", 0.06, 0.90, 0.024, { ratio: 2.40, index: 1.1, verb: 0.5 })
    ],
    /* Anything else that is a page. */
    page: () => [
      airOf(0, 0.30, 0.022, 500, 4200),
      pluck("G4", 0.02, 0.40, 0.042, { tone: 6 }),
      bell("D5", 0.08, 1.00, 0.028, { ratio: 2.40, index: 1.2 })
    ]
  };
  function screenCue(name) {
    const make = SCREEN_CUES[name] || SCREEN_CUES.page;
    return make();
  }

  /* ---- the streak ladder ----
     The oldest dopamine trick there is, and the game did not have it: a
     run of correct answers should CLIMB. Each consecutive word takes the
     next step up the scale and lands a touch brighter, so the fourth one
     in a row is audibly a bigger deal than the first — and at the top of
     the ladder the note stops climbing and the ROOM opens instead, which
     is how you keep escalating without eventually playing a dog whistle.

     `n` is the streak (1 = first correct word). Deliberately quiet: it
     sits ON TOP of the word_correct sample, it does not replace it. */
  const STREAK_BASE = 10;          // index into SCALE — G4
  const STREAK_TOP = 8;            // steps up before the ladder stops climbing
  function streakCue(n) {
    const s = Math.max(1, Math.floor(Number(n) || 1));
    if (s < 2) return [];          // one correct word is not a streak
    const climb = Math.min(s - 1, STREAK_TOP);
    const heat = climb / STREAK_TOP;
    const out = [
      { v: "pluck", f: step(STREAK_BASE + climb * 1.2), when: 0.05, dur: 0.30 + heat * 0.25,
        vol: 0.034 + heat * 0.026, tone: 5 + heat * 3, verb: 0.30 + heat * 0.3 }
    ];
    // Past the top the ladder pays out in space and weight, not in pitch.
    if (climb >= 4) out.push({ v: "bell", f: step(STREAK_BASE + 7), when: 0.11, dur: 0.9 + heat,
      vol: 0.020 + heat * 0.018, ratio: 2.4, index: 1.2, verb: 0.6 });
    if (climb >= 6) out.push({ v: "sub", f: hz("G2"), when: 0.05, dur: 0.45, vol: 0.05 + heat * 0.04, drop: 0.92 });
    if (climb >= STREAK_TOP) out.push({ v: "air", when: 0.08, dur: 0.55, vol: 0.020,
      from: 5200, to: 9400, q: 0.6, verb: 0.55, fall: true });
    return out;
  }

  /* =====================================================================
     WORD RUSH — THE BOARD IS AN INSTRUMENT
     =====================================================================
     The mode's whole sound design rests on one decision that only became
     possible when the shuffle was removed: because the seven letters now sit
     in seven FIXED seats for the whole round, every seat can own a NOTE for
     the whole round. The honeycomb stops being a keyboard and becomes an
     instrument you happen to be spelling on.

     What that buys, and why it is the answer to "more variation" rather than
     "more samples":

       · Typing plays notes. Hunting for a word is now audibly doing
         something, not silently waiting to be told yes or no.
       · A found word is played BACK as a melody — its own letters, in the
         order you spelled them, at the speed of the ripple crossing the
         board. TAIL and PLATINUM are different tunes. Nobody has to author
         that: the player writes it by playing.
       · Two rounds never sound alike, because `rushPerformance` re-rolls the
         key, the instrument and the arpeggio per BOARD — and it is seeded by
         the puzzle id, so the whole room is playing the same instrument at
         the same time. A shared race has to sound shared.

     Everything here is deliberately quiet per event. A keystroke cue fires
     dozens of times a minute; the melody fires on every find. Texture at the
     bottom, events at the top — see the level assertions in audio.test.js. */

  /* The instruments a board can be played on. All plucked: a struck note
     stops dead, which is what lets nine of them inside half a second read as
     a phrase instead of a smear. */
  const RUSH_VOICES = {
    mallet: { tone: 5,  dur: 0.26, verb: 0.30, gain: 1.00 },  // wooden, dry, close
    glass:  { tone: 11, dur: 0.19, verb: 0.50, gain: 1.14 },  // bright and short, far away
    harp:   { tone: 7,  dur: 0.34, verb: 0.40, gain: 0.87 },  // longer, singing
    music:  { tone: 14, dur: 0.22, verb: 0.58, gain: 1.08 }   // music-box: thin, sweet, very wet
  };
  /* `gain` is the one number here that is NOT a flavour, and it exists to stop
     the flavours becoming one. A word is a run of notes played faster than any
     of them decays, so the notes OVERLAP and their levels sum — which means
     the same phrase on the harp (ringing 0.34s) sums half again as loud as it
     does on glass (0.19s), purely because it rings longer. An arrangement
     answers that by striking the longer instrument more softly, and so does
     this: every voice is scaled so a given word lands at a given level
     whichever instrument the board rolled. A performance is allowed to change
     how a board is PLAYED and never how loud it is — see the same rule for
     the chest in chestPerformance. */
  /* Which degree of the scale the whole board is rooted on. Degrees, not
     semitones — a board is transposed WITHIN the pentatonic, so two rounds in
     different keys still cannot play a wrong note against each other. */
  const RUSH_KEYS = [0, 1, 2, 3, -1, -2];
  /* THE SEATS. The six petals climb the scale in reading order — top-left is
     the lowest note, bottom-right the highest — so the board's geography and
     its pitch agree, and a run of letters left-to-right sounds like a run of
     letters left-to-right.

     The CENTRE is not a seventh petal: it is the letter every word must start
     with, so it gets the root an octave below the petals (−5 is one octave in
     a five-note scale). Every word therefore opens on the same low, grounding
     note, and the rule of the mode is something you can hear. */
  const RUSH_SEATS = [0, 1, 2, -5, 3, 4, 5];
  const RUSH_BASE = 8;             // index into SCALE — D4, so the petals span D4…G5
  function rushSeat(slot) {
    const i = Math.max(0, Math.min(RUSH_SEATS.length - 1, Math.round(Number(slot) || 0)));
    return RUSH_SEATS[i];
  }
  /* How a found word is spread in time. Same notes, four different phrasings
     — this is what stops the hundredth word of a session sounding like the
     first. `gap` is seconds between letters; `swing` delays every other note
     a hair, which is the difference between a sequencer and a person. */
  const RUSH_ARPS = {
    even:    { gap: 0.055, swing: 0.000, lift: 0 },
    swung:   { gap: 0.058, swing: 0.016, lift: 0 },
    tight:   { gap: 0.038, swing: 0.000, lift: 1 },
    spilled: { gap: 0.072, swing: 0.010, lift: -1 }
  };
  /* One board, one performance. Seeded by the puzzle id so every screen in
     the room hears the same instrument — see chestPerformance for the same
     idea applied to an opening, and for why the level is never rolled. */
  function rushPerformance(seed) {
    const h = chestHash(seed);
    const voices = Object.keys(RUSH_VOICES), arps = Object.keys(RUSH_ARPS);
    return {
      seed: h,
      voice: voices[(h >>> 4) % voices.length],
      arp: arps[(h >>> 9) % arps.length],
      key: RUSH_KEYS[(h >>> 13) % RUSH_KEYS.length],
      // Cents. A board is struck slightly differently from the last one; it
      // never leaves the key (see the in-key sweep in audio.test.js).
      drift: Math.round(((((h >>> 21) & 63) / 63) - 0.5) * 18)
    };
  }
  function rushVoice(o) { return RUSH_VOICES[(o && o.voice)] || RUSH_VOICES.mallet; }
  function rushArp(o) { return RUSH_ARPS[(o && o.arp)] || RUSH_ARPS.even; }
  function rushKey(o) { return Math.round((o && Number(o.key)) || 0); }
  function rushDrift(o) { return Math.round((o && Number(o.drift)) || 0); }

  /* ---- one keystroke ----
     The quietest cue in the mode by a distance: it answers a keypress, and a
     player hunting a nine-letter word will fire it nine times in two seconds.
     It is texture. The centre letter is the exception and is allowed to be a
     little more present — it is the one key that decides whether a word is
     legal at all. */
  function rushLetterCue(slot, opts) {
    const o = opts || {}, v = rushVoice(o), centre = Math.round(Number(slot) || 0) === 3;
    return [{
      v: "pluck", f: step(RUSH_BASE + rushSeat(slot) + rushKey(o)), when: 0,
      dur: centre ? 0.28 : 0.16, vol: (centre ? 0.030 : 0.021) * v.gain,
      tone: v.tone, verb: v.verb, det: rushDrift(o)
    }];
  }

  /* ---- a word, played back ----
     `slots` is the seat of every letter, in the order they were typed. This
     is the sound the mode is FOR: your own word, as a melody, landing in time
     with the ripple crossing the honeycomb.

     Length is the loudest signal in it, because length is the scoring curve:
     a four-letter word is four notes and gone, a nine-letter word is a phrase
     with a floor under it and a bell over the end of it. The chain rides on
     top as level and brightness rather than as more notes — a combo should
     make the same word sound BETTER, not longer. */
  const RUSH_WORD_MAX = 10;        // past this a "melody" is just a machine gun
  function rushWordCue(slots, opts) {
    const o = opts || {};
    const list = (slots || []).slice(0, RUSH_WORD_MAX).map(rushSeat);
    if (!list.length) return [];
    const v = rushVoice(o), arp = rushArp(o), key = rushKey(o), det = rushDrift(o);
    const chain = Math.max(1, Math.floor(Number(o.chain) || 1));
    const heat = Math.min(1, (chain - 1) / 7);
    const long = Math.min(1, Math.max(0, (list.length - 4) / 5));   // 4 letters → 0, 9+ → 1
    // Long words play FASTER, or a nine-letter word outlives the next word
    // somebody is already typing.
    const gap = arp.gap * (1 - long * 0.34);
    /* Level CLIMBS with length, gently. Length is the scoring curve, so it has
       to be the loudest signal in the cue — a six-letter word landing quieter
       than a four is the cue telling the player the opposite of what the
       scoreboard is. The anti-wall work is done by `packed` below rather than
       by cutting the level here, which is what lets this climb at all. */
    /* A FAST PHRASE IS PLAYED STACCATO. No note may ring more than five notes
       past itself, whichever instrument the board rolled — which is both how
       a phrase is actually played when it speeds up, and the thing that stops
       the four voices summing to four different levels on a long word (a note
       that rings 0.34s overlaps nearly twice as many neighbours as one that
       rings 0.19s, and overlapping notes sum). On a short word the cap is
       slack and each instrument keeps its own ring, which is where the
       flavour lives anyway. */
    const ring = Math.min(v.dur, gap * 5);
    /* …and the strike is scaled by how DENSELY the phrase is packed. `ring /
       gap` is how many notes are sounding at once, which is set by the roll
       (a tight arpeggio on the harp stacks five, a spilled one on glass
       stacks two) — and notes that sound at once sum. Without this the
       phrasing would be choosing the level, and a board would be lucky or
       unlucky rather than just different. Reference density is four; the
       0.55 exponent is because a decaying note contributes less than its
       peak to the sum. */
    const density = Math.max(1, ring / gap);
    const packed = Math.pow(4 / density, 0.55);
    const out = list.map((seat, i) => ({
      v: "pluck", f: step(RUSH_BASE + seat + key + arp.lift),
      when: i * gap + (i % 2 ? arp.swing : 0),
      dur: ring, vol: (0.029 + heat * 0.010) * (1 + long * 0.16) * v.gain * packed,
      tone: v.tone + heat * 3, verb: v.verb + heat * 0.12, det
    }));
    const end = list.length * gap;
    /* The phrase RESOLVES. Without this a word just stops, and a melody that
       stops is a melody nobody wants to hear again. */
    out.push({ v: "bell", f: step(RUSH_BASE + 7 + key), when: end + 0.015,
      dur: 0.55 + long * 0.7 + heat * 0.4, vol: 0.018 + long * 0.012 + heat * 0.010,
      ratio: 2.4, index: 1.3, verb: 0.60 });
    // A big word lands on a floor. This is the "oh, that was a REAL one" beat.
    if (list.length >= 7) out.push({ v: "sub", f: hz("G2"), when: 0,
      dur: 0.42, vol: 0.032 + long * 0.016, drop: 0.90 });
    if (list.length >= 9) out.push({ v: "air", when: end * 0.4, dur: 0.42, vol: 0.014,
      from: 4200, to: 9000, q: 0.7, verb: 0.5, fall: true });
    return out;
  }

  /* ---- the pangram ----
     All seven seats at once: the entire board struck as one chord, which is
     literally what a pangram is. The loudest cue in the mode, and the only
     one allowed to be — it happens once or twice a round at most, and the
     whole point of the jackpot is that the room turns round. */
  function rushPangramCue(opts) {
    const o = opts || {}, key = rushKey(o), det = rushDrift(o), v = rushVoice(o);
    const out = [
      { v: "sub", f: hz("G2"), when: 0, dur: 1.5, vol: 0.098, drop: 0.94 },
      { v: "impact", when: 0, vol: 0.120, f: hz("G2") / 2, verb: 0.30 },
      { v: "air", when: 0, dur: 0.70, vol: 0.028, from: 320, to: 6400, q: 0.6, verb: 0.5 }
    ];
    // The board itself, bottom to top, struck almost together.
    RUSH_SEATS.forEach((seat, i) => out.push({
      v: "pluck", f: step(RUSH_BASE + seat + key), when: 0.02 + i * 0.026,
      dur: 0.42, vol: 0.030 * v.gain, tone: v.tone + 4, verb: 0.55, det
    }));
    // …then the tower over the top of it, arriving late enough to be its own
    // event rather than part of the chord.
    [0, 2, 5, 7].forEach((d, i) => out.push({
      v: "bell", f: step(RUSH_BASE + 5 + d + key), when: 0.24 + i * 0.085,
      dur: 2.0 - i * 0.2, vol: 0.030 - i * 0.004, ratio: 2.02 + i * 0.24, index: 1.7, verb: 0.66
    }));
    out.push({ v: "pad", f: [step(RUSH_BASE + key), step(RUSH_BASE + 2 + key), step(RUSH_BASE + 5 + key)],
      when: 0.20, dur: 1.9, vol: 0.034, cut: [420, 2900], detune: 7, verb: 0.6 });
    out.push({ v: "air", when: 0.72, dur: 1.0, vol: 0.022, from: 5200, to: 9600, q: 0.6, verb: 0.55, fall: true });
    return out;
  }

  /* ---- being told no ----
     Five rejections, five different sounds, and each one is ABOUT its own
     mistake rather than being a generic buzz at five pitches:

       no-center  — the centre note, struck alone and low. The rule you broke,
                    played at you. Learning it costs one wrong word.
       duplicate  — the same note twice. You already played that.
       short      — a rising pair that stops before it arrives.
       off-board  — no pitched note at all: a letter that is not on this board
                    is not IN this board's instrument, so it does not get one.
       unknown    — a falling pair. The only one that means "no", rather than
                    "not like that".

     All quiet. Being wrong in this mode is already punished by the clock, and
     a loud rejection is how a game teaches people to stop typing. */
  function rushRejectCue(reason, opts) {
    const o = opts || {}, key = rushKey(o), det = rushDrift(o), v = rushVoice(o);
    const at = d => step(RUSH_BASE + d + key);
    switch (String(reason || "")) {
      case "no-center":
        return [
          { v: "pluck", f: at(-5), when: 0, dur: 0.42, vol: 0.048, tone: 3, verb: 0.35, det },
          { v: "sub", f: hz("G2"), when: 0, dur: 0.28, vol: 0.036, drop: 0.96 }
        ];
      case "duplicate":
        return [
          { v: "pluck", f: at(2), when: 0, dur: 0.18, vol: 0.026, tone: v.tone, verb: 0.3, det },
          { v: "pluck", f: at(2), when: 0.13, dur: 0.22, vol: 0.022, tone: v.tone, verb: 0.3, det }
        ];
      case "short":
        return [
          { v: "pluck", f: at(0), when: 0, dur: 0.14, vol: 0.024, tone: 4, verb: 0.25, det },
          { v: "pluck", f: at(1), when: 0.07, dur: 0.16, vol: 0.020, tone: 4, verb: 0.25, det }
        ];
      case "off-board":
        return [
          { v: "air", when: 0, dur: 0.24, vol: 0.026, from: 2600, to: 700, q: 1.1, verb: 0.2, fall: true },
          { v: "sub", f: hz("G2"), when: 0, dur: 0.20, vol: 0.030, drop: 0.82 }
        ];
      default:
        return [
          { v: "pluck", f: at(1), when: 0, dur: 0.16, vol: 0.026, tone: 3, verb: 0.3, det },
          { v: "pluck", f: at(-2), when: 0.08, dur: 0.30, vol: 0.024, tone: 2.5, verb: 0.35, det }
        ];
    }
  }

  /* ---- the last ten seconds ----
     The clock stops being a tick and becomes a COUNT: one note per second,
     climbing the scale as the number falls, over a floor that gets heavier.
     `s` is the second being spoken (10 down to 1), so the phrase resolves
     upward exactly as the round runs out. */
  function rushClockCue(s, opts) {
    const o = opts || {}, key = rushKey(o);
    const n = Math.max(1, Math.min(10, Math.round(Number(s) || 10)));
    const climb = 10 - n;                        // 0 at ten seconds, 9 at one
    const heat = climb / 9;
    const out = [
      { v: "pluck", f: step(RUSH_BASE + 1 + Math.round(climb * 0.7) + key), when: 0,
        dur: 0.20 + heat * 0.12, vol: 0.034 + heat * 0.030, tone: 6 + heat * 6, verb: 0.30 },
      { v: "sub", f: hz("G2"), when: 0, dur: 0.24 + heat * 0.16, vol: 0.042 + heat * 0.034, drop: 0.88 }
    ];
    if (n <= 3) out.push({ v: "impact", when: 0, vol: 0.048 + heat * 0.032, f: hz("G2") / 2, verb: 0.25 });
    return out;
  }

  /* ---- the board arrives ----
     Played once, when the letters land. It is the instrument introducing
     itself: the whole board, bottom to top, so the first thing a player hears
     is the range they are about to be playing in. */
  function rushBoardCue(opts) {
    const o = opts || {}, key = rushKey(o), det = rushDrift(o), v = rushVoice(o);
    const out = RUSH_SEATS.map((seat, i) => ({
      v: "pluck", f: step(RUSH_BASE + seat + key), when: i * 0.052,
      dur: 0.30, vol: 0.024 * v.gain, tone: v.tone, verb: v.verb + 0.2, det
    }));
    out.push({ v: "pad", f: [step(RUSH_BASE - 5 + key), step(RUSH_BASE + key), step(RUSH_BASE + 2 + key)],
      when: 0, dur: 1.5, vol: 0.030, cut: [300, 1900], detune: 6, verb: 0.6 });
    return out;
  }

  /* ---- the match opening ----
     The one cue in the mode that is allowed to be a PERFORMANCE rather than
     feedback: it plays once, at the top of a match, over a cinematic nobody is
     trying to type through. Everything else in Word Rush is answering an
     action and is held under 0.13; this is announcing that the next sixty
     seconds have started.

     Still the board's own instrument, in the board's own key — the letters
     land on the notes they will keep for the whole round, so by the time the
     player types their first letter they have already heard it. */
  function rushCinemaCue(opts) {
    const o = opts || {}, key = rushKey(o), det = rushDrift(o), v = rushVoice(o);
    const out = [
      // The room opening up: air rising into the first hit.
      { v: "air", when: 0, dur: 0.62, vol: 0.030, from: 260, to: 5200, q: 0.7, verb: 0.5 },
      { v: "impact", when: 0.58, vol: 0.150, f: hz("G2") / 2, verb: 0.34 },
      { v: "sub", f: hz("G2"), when: 0.58, dur: 1.6, vol: 0.105, drop: 0.93 }
    ];
    /* THE SEVEN LETTERS LANDING, in seat order, each on the note that seat
       will own for the whole round. This is the instrument being tuned in
       front of you. */
    RUSH_SEATS.forEach((seat, i) => out.push({
      v: "pluck", f: step(RUSH_BASE + seat + key), when: 0.62 + i * 0.088,
      dur: 0.34, vol: 0.034 * v.gain, tone: v.tone + 3, verb: v.verb + 0.2, det
    }));
    // …and the centre igniting last, underneath, because it is the rule.
    out.push({ v: "impact", when: 1.24, vol: 0.100, f: hz("G2") / 2, verb: 0.3 });
    out.push({ v: "pad", f: [step(RUSH_BASE - 5 + key), step(RUSH_BASE + key), step(RUSH_BASE + 2 + key)],
      when: 1.20, dur: 1.5, vol: 0.042, cut: [380, 2600], detune: 7, verb: 0.62 });
    // The title, over the top.
    [0, 2, 5].forEach((d, i) => out.push({
      v: "bell", f: step(RUSH_BASE + 5 + d + key), when: 1.30 + i * 0.10,
      dur: 1.9 - i * 0.2, vol: 0.032 - i * 0.005, ratio: 2.02 + i * 0.3, index: 1.7, verb: 0.66
    }));
    out.push({ v: "air", when: 1.9, dur: 0.7, vol: 0.020, from: 5000, to: 9400, q: 0.6, verb: 0.55, fall: true });
    return out;
  }

  /* ---- the announcer ----
     The banner across the top of a live round fires constantly — lead
     changes, pangrams, streaks, milestones, your own place moving — and it
     was reaching for whatever stock sample was nearest: rare_unlock for a
     jackpot, bomb_critical for danger, hard_word for tension. Six borrowed
     samples from three different parts of the game, landing on top of an
     instrument that is in a specific key.

     One cue per TONE instead, in the board's own key, so the announcement and
     the board are the same instrument. Each tone is a SHAPE rather than a
     pitch — a jackpot rises and opens, danger falls onto a floor, tension
     sits on an unresolved interval and does not answer itself — because a
     player learns what a banner means from the shape long before they have
     finished reading it.

     Quiet: the banner is a caption, not an event. The event it is captioning
     already made its own noise. */
  const RUSH_CALL_TONES = ["jackpot", "big", "hot", "danger", "tense", "good"];
  function rushCallCue(tone, opts) {
    const o = opts || {}, key = rushKey(o), det = rushDrift(o);
    const at = d => step(RUSH_BASE + d + key);
    switch (String(tone || "good")) {
      /* The biggest thing the announcer ever says. Rises through the chord and
         opens the room behind it. */
      case "jackpot": return [
        { v: "pluck", f: at(0), when: 0, dur: 0.26, vol: 0.034, tone: 8, verb: 0.4, det },
        { v: "pluck", f: at(2), when: 0.06, dur: 0.26, vol: 0.034, tone: 9, verb: 0.45, det },
        { v: "bell", f: at(7), when: 0.13, dur: 1.5, vol: 0.030, ratio: 2.02, index: 1.7, verb: 0.66 },
        { v: "air", when: 0.10, dur: 0.6, vol: 0.020, from: 4200, to: 9200, q: 0.6, verb: 0.55 }
      ];
      /* A lead change: two notes UP, landed on, with a floor. It is somebody
         arriving. */
      case "big": return [
        { v: "pluck", f: at(0), when: 0, dur: 0.22, vol: 0.032, tone: 7, verb: 0.35, det },
        { v: "pluck", f: at(4), when: 0.07, dur: 0.34, vol: 0.032, tone: 8, verb: 0.45, det },
        { v: "sub", f: hz("G2"), when: 0.02, dur: 0.3, vol: 0.038, drop: 0.92 }
      ];
      /* A streak being called: the same note twice, quickly, like a drum roll
         that has not finished. */
      case "hot": return [
        { v: "pluck", f: at(5), when: 0, dur: 0.16, vol: 0.028, tone: 10, verb: 0.35, det },
        { v: "pluck", f: at(5), when: 0.075, dur: 0.24, vol: 0.026, tone: 10, verb: 0.4, det }
      ];
      /* Danger falls, and lands on the floor rather than on a note. */
      case "danger": return [
        { v: "pluck", f: at(1), when: 0, dur: 0.20, vol: 0.030, tone: 4, verb: 0.3, det },
        { v: "pluck", f: at(-3), when: 0.08, dur: 0.34, vol: 0.028, tone: 3, verb: 0.35, det },
        { v: "sub", f: hz("G2"), when: 0.06, dur: 0.42, vol: 0.048, drop: 0.86 }
      ];
      /* Tension is the one that does NOT resolve: a second left hanging, with
         air under it. Nothing answers it, which is the point. */
      case "tense": return [
        { v: "pluck", f: at(1), when: 0, dur: 0.42, vol: 0.026, tone: 5, verb: 0.5, det },
        { v: "pluck", f: at(2), when: 0.03, dur: 0.46, vol: 0.020, tone: 5, verb: 0.5, det },
        { v: "air", when: 0.05, dur: 0.5, vol: 0.014, from: 900, to: 2600, q: 1.2, verb: 0.45 }
      ];
      default: return [
        { v: "pluck", f: at(2), when: 0, dur: 0.20, vol: 0.026, tone: 7, verb: 0.35, det },
        { v: "pluck", f: at(4), when: 0.06, dur: 0.28, vol: 0.022, tone: 7, verb: 0.4, det }
      ];
    }
  }

  /* ---- the Word Rush combo ----
     Word Rush is not the arena and must not sound like it. The arena's
     streak ladder decorates ONE right answer at a time; a rush combo is a
     thing you are actively holding on to, against a clock, and the sound
     has to carry that: it climbs a whole step per word instead of a
     fraction, it opens the room as it goes, and from the fourth rung it
     puts a floor under itself so the run has weight and not just pitch.

     `n` is the chain (1 = first find of a run). Rung two is where it
     starts — the same place COMBO_TIERS starts naming rungs, because the
     moment you are told you have a combo and the moment you can hear it
     should be the same moment.

     Deliberately louder than `streakCue` and deliberately shorter: this is
     the mode's signature sound, and it has to land inside the gap between
     two words typed by somebody in a hurry. */
  const COMBO_BASE = 10;           // index into SCALE — G4, same floor as the arena ladder
  const COMBO_TOP = 8;             // rungs before the climb stops and the room takes over
  /* `opts` is the board's performance (see rushPerformance below): the rung
     is transposed into the SAME key the honeycomb is being played in, so the
     ladder and the melody are one instrument rather than two things happening
     at once. Called with no opts it stays in the home key, which is what the
     ladder tests pin. */
  function rushComboCue(n, opts) {
    const s = Math.max(1, Math.floor(Number(n) || 0));
    if (s < 2) return [];          // one word is a find, not a combo
    const key = rushKey(opts), det = rushDrift(opts);
    const climb = Math.min(s - 1, COMBO_TOP);
    const heat = climb / COMBO_TOP;
    const out = [
      // The rung itself: one clean step of the scale per word, no fractions.
      { v: "pluck", f: step(COMBO_BASE + climb + key), when: 0, dur: 0.22 + heat * 0.16,
        vol: 0.048 + heat * 0.030, tone: 6 + heat * 4, verb: 0.28 + heat * 0.32, det },
      // …with its own octave under it from the start, so even a NICE has a body.
      { v: "pluck", f: step(COMBO_BASE + climb - 5 + key), when: 0.012, dur: 0.26 + heat * 0.2,
        vol: 0.022 + heat * 0.016, tone: 4, verb: 0.30, det }
    ];
    // ON FIRE and up gets a bell hung over the top: the run starts ringing.
    if (climb >= 3) out.push({ v: "bell", f: step(COMBO_BASE + 7 + key), when: 0.06, dur: 0.7 + heat * 0.9,
      vol: 0.022 + heat * 0.020, ratio: 2.4, index: 1.3, verb: 0.62 });
    // UNREAL and up gets a floor. This is the rung people describe as "heavy".
    if (climb >= 5) out.push({ v: "sub", f: hz("G2"), when: 0, dur: 0.4, vol: 0.055 + heat * 0.045, drop: 0.9 });
    // At the ceiling the pitch stops and the ROOM opens instead — the same
    // trick the arena ladder uses, for the same reason: no dog whistles.
    if (climb >= COMBO_TOP) out.push({ v: "air", when: 0.05, dur: 0.5, vol: 0.024,
      from: 5200, to: 9600, q: 0.6, verb: 0.6, fall: true });
    return out;
  }
  /* ---- and the sound of losing it ----
     A combo that expires with no sound is a combo that was never real. This
     is the only cue in the game that deliberately goes DOWN: two steps of
     the same scale, falling, under a short breath of air. Quiet — it is a
     disappointment, not a punishment, and the player has already been
     punished by the meter reaching zero in front of them.

     Silent below the first named rung: there is nothing to mourn. */
  function rushComboBreakCue(n, opts) {
    const s = Math.max(0, Math.floor(Number(n) || 0));
    if (s < 2) return [];
    const key = rushKey(opts);
    const big = Math.min(1, (s - 2) / 6);      // how much there was to lose
    return [
      { v: "pluck", f: step(COMBO_BASE - 1 + key), when: 0, dur: 0.24, vol: 0.026 + big * 0.014, tone: 3, verb: 0.35 },
      { v: "pluck", f: step(COMBO_BASE - 4 + key), when: 0.09, dur: 0.34, vol: 0.022 + big * 0.012, tone: 2.5, verb: 0.4 },
      { v: "air", when: 0.02, dur: 0.34, vol: 0.010 + big * 0.008, from: 3400, to: 900, q: 0.7, verb: 0.4, fall: true }
    ];
  }

  /* ---- the victory fanfare ----
     Placement drives KEY and SHAPE, not just loudness. First place is the
     only cue in the game that plays a full resolved major chord at this
     level; second and third are shorter and sit lower; off the podium is
     a soft unresolved fall, because a results screen should not applaud a
     sixth place. (That shape is inherited from the old synth fanfare,
     which got the intent right and the instruments wrong.) */
  function victoryCue(place) {
    const p = Number(place) || 0;
    if (p === 1) return [
      airOf(0, 0.52, 0.038, 340, 5200),
      subOf("G1", 0.34, 1.70, 0.150, { drop: 0.93 }),
      { v: "impact", when: 0.34, vol: 0.220, f: 92, verb: 0.32 },
      bell("G4", 0.34, 2.40, 0.086, { ratio: 2.02, index: 1.9, verb: 0.60, pan: -0.14 }),
      bell("D5", 0.44, 2.20, 0.062, { ratio: 2.74, index: 1.6, verb: 0.62, pan: 0.16 }),
      bell("B4", 0.56, 2.30, 0.056, { ratio: 2.31, index: 1.5, verb: 0.64, pan: 0.08 }),
      bell("G5", 0.74, 2.00, 0.038, { ratio: 3.01, index: 1.2, verb: 0.68, pan: -0.08 }),
      padOf(["G3", "B3", "D4", "G4"], 0.34, 2.20, 0.050, { cut: [420, 2800], detune: 7 }),
      airOf(0.78, 0.95, 0.026, 5200, 9600, { fall: true, verb: 0.5 })
    ];
    if (p === 2 || p === 3) {
      const root = p === 2 ? "A3" : "E3";
      const fifth = p === 2 ? "E4" : "B3";
      return [
        airOf(0, 0.34, 0.026, 420, 3800),
        subOf(p === 2 ? "A1" : "E1", 0.24, 1.00, 0.100, { drop: 0.93 }),
        bell(root, 0.24, 1.60, 0.062, { ratio: 2.31, index: 1.5, pan: -0.10 }),
        bell(fifth, 0.36, 1.40, 0.038, { ratio: 2.74, index: 1.2, pan: 0.12 }),
        padOf([root, fifth], 0.24, 1.30, 0.034, { cut: [360, 2000], detune: 6 })
      ];
    }
    /* Off the podium. A fall that resolves nowhere, and quietly. */
    return [
      padOf(["B2", "D3"], 0.02, 1.30, 0.036, { cut: [260, 1200], detune: 9 }),
      bell("B3", 0.06, 1.40, 0.040, { ratio: 2.9, index: 1.3, verb: 0.5 }),
      bell("A3", 0.34, 1.20, 0.026, { ratio: 2.9, index: 1.1, verb: 0.5 }),
      subOf("B1", 0.06, 0.90, 0.070, { drop: 0.84 })
    ];
  }

  /* ---- category tabs (shop AND leaderboard) ----
     One flick, shared. Moving right walks up the scale and moving left
     walks back down, so a row of tabs is an instrument you can play. */
  const TAB_BASE = 10;             // G4
  function tabCue(i) {
    const n = Math.max(0, Math.min(9, Math.floor(Number(i) || 0)));
    const f = step(TAB_BASE + n);
    return [
      { v: "pluck", f, when: 0, dur: 0.26, vol: 0.048, tone: 6, verb: 0.32 },
      { v: "bell", f: f * 2, when: 0.04, dur: 0.50, vol: 0.020, ratio: 2.4, index: 1.1, verb: 0.5 }
    ];
  }

  /* ---- the chest ----
     The game's single biggest dopamine moment. Rarity decides how much of
     the overtone tower is voiced and how long the room is allowed to ring;
     the RITUAL is identical every time, which is what makes a common drop
     and a legendary read as the same ceremony at different stakes.

     What is NOT identical every time is the performance of it — see "ONE
     OPENING, ONE PERFORMANCE" below. A fixed score is exactly what made the
     tenth chest of an evening sound like a recording of the first one. */
  const RARITY_TOWER = {
    common:    ["G4", "D5"],
    uncommon:  ["G4", "B4", "D5"],
    rare:      ["G4", "B4", "D5", "A5"],
    epic:      ["G4", "B4", "D5", "G5", "A5"],
    legendary: ["G4", "B4", "D5", "G5", "B5", "D6"]
  };
  const RARITY_HEAT = { common: 0, uncommon: 0.25, rare: 0.5, epic: 0.75, legendary: 1 };

  /* ================= ONE OPENING, ONE PERFORMANCE =================
     Every cue above this line is a fixed score: the same notes, in the same
     order, at the same instants, for ever. That is right for a UI click you
     will hear four thousand times and wrong for the chest, which is a
     CEREMONY — and a ceremony that is bit-identical on the tenth run stops
     being an event and becomes a notification sound.

     So an opening now picks a PERFORMANCE of the score before the first
     frame plays, and every beat of that opening is played by it:

       key       which degree of the game's pentatonic the ceremony sits on.
                 A rotation WITHIN the scale, never a chromatic transpose —
                 every other cue in the game is in G pentatonic and two cues
                 in different keys colliding is the one thing the house band
                 exists to prevent.
       payoff    how the summary chord is voiced: struck bottom-up, falling
                 from the top, spread wide and slow, or all at once.
       reveal    what a landing card is played ON — mallet, glass or harp.
       coins     which way the gold run travels.
       seal/lid/riser   what the physical half of the chest is MADE of
                 (rendered by AudioFX; the names live here so one seed
                 decides the whole performance).
       flourish  a rare extra shimmer, about one opening in six, so that
                 something occasionally happens that did not happen last
                 time. It is quiet by construction — a surprise, not a
                 louder ending.

     Deliberately DETERMINISTIC in `seed`: the caller seeds it with the
     opening's own id, so a given chest sounds the way it sounds, a resumed
     opening resumes into the same performance, and a test can assert any of
     it without stubbing Math.random.

     Volumes are the one thing a performance never touches. How LOUD a chest
     is allowed to be is decided by the tier and the roll (see CHEST_POWER /
     kickFor in game.js) and nothing else — variance that changed the level
     would turn "which chest was that" into a coin flip. */
  const CHEST_KEYS = [0, 1, 2, 3, -1, -2];   // scale degrees, not semitones
  const PAYOFF_SHAPES = {
    /* struck bottom-up, one note at a time — the original ceremony */
    rise:  { dir:  1, spread: 0.055, ratio: 0.24, index: 1.60, tail: 1.00, air: 0.00 },
    /* the top of the tower first, falling into the root: a chandelier lighting */
    bloom: { dir: -1, spread: 0.050, ratio: 0.20, index: 1.45, tail: 1.12, air: 0.10 },
    /* wide and slow, the room itself answering rather than the chest */
    swell: { dir:  1, spread: 0.086, ratio: 0.17, index: 1.28, tail: 1.26, air: 0.16 },
    /* struck almost together and bright: a fistful of glass */
    spark: { dir:  1, spread: 0.030, ratio: 0.31, index: 1.86, tail: 0.86, air: 0.06 }
  };
  const REVEAL_SHAPES = {
    mallet: { v: "pluck", tone: 5, dur: 0.30, verb: 0.35, lift: 0 },
    glass:  { v: "pluck", tone: 9, dur: 0.24, verb: 0.46, lift: 2 },
    harp:   { v: "pluck", tone: 7, dur: 0.38, verb: 0.40, lift: 1 }
  };
  /* Which step of the scale coin `i` lands on. Same number of coins, same
     level, four different ways down the stairs. */
  const COIN_SHAPES = {
    climb:   i => 3 + (i % 5) + Math.floor(i / 5),
    tumble:  i => 8 - (i % 5) - Math.floor(i / 6),
    scatter: i => 3 + [0, 3, 1, 4, 2, 5][i % 6],
    roll:    i => 3 + (i % 3) + Math.floor(i / 3)
  };
  /* Named here, rendered by AudioFX — the physical half of the chest is
     noise and sweeps rather than notes, so it varies by MATERIAL and
     GESTURE instead of by key. */
  const SEAL_MATERIALS = ["wood", "metal", "crystal"];
  const LID_SHAPES = ["heave", "burst", "unlatch"];
  const RISER_SHAPES = ["pull", "breath", "swarm"];

  /* Note names → a position on the game's scale, so a cue can be rotated
     into another degree of the same pentatonic without leaving it. */
  const SCALE_INDEX = SCALE.reduce((m, n, i) => { m[n] = i; return m; }, {});
  function shiftHz(note, k) {
    const d = Math.round(Number(k) || 0);
    if (!d) return hz(note);
    const i = SCALE_INDEX[note];
    if (i != null) return step(i + d);
    /* The sub sits an octave below the scale's floor: rotate it up there,
       then drop the octave back. */
    const up = String(note).replace(/(-?\d)$/, m2 => String(Number(m2) + 1));
    const j = SCALE_INDEX[up];
    return j != null ? step(j + d) / 2 : hz(note);
  }
  const bellK = (k, n, when, dur, vol, o) => Object.assign(bell(n, when, dur, vol, o), { f: shiftHz(n, k) });
  const subK  = (k, n, when, dur, vol, o) => Object.assign(subOf(n, when, dur, vol, o), { f: shiftHz(n, k) });
  const padK  = (k, ns, when, dur, vol, o) => Object.assign(padOf(ns, when, dur, vol, o), { f: ns.map(n => shiftHz(n, k)) });

  /* FNV-1a. Any seed — an openId, a number, undefined — becomes one stable
     32-bit number, and every choice below is a different slice of it. */
  function chestHash(seed) {
    const s = String(seed == null ? Math.random() : seed);
    let h = 2166136261 >>> 0;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
    return h >>> 0;
  }
  function chestPerformance(seed) {
    const h = chestHash(seed);
    const pick = (list, shift) => list[(h >>> shift) % list.length];
    const payoffs = Object.keys(PAYOFF_SHAPES), reveals = Object.keys(REVEAL_SHAPES);
    const coins = Object.keys(COIN_SHAPES);
    return {
      seed: h,
      key: CHEST_KEYS[(h >>> 3) % CHEST_KEYS.length],
      payoff: pick(payoffs, 7),
      reveal: pick(reveals, 11),
      coins: pick(coins, 14),
      seal: pick(SEAL_MATERIALS, 17),
      lid: pick(LID_SHAPES, 20),
      riser: pick(RISER_SHAPES, 23),
      /* Cents, not notes. ±11 cents is an instrument being struck slightly
         differently, not a different pitch — it never leaves the key (see
         "every pitched note IN THE GAME is in one key"), it just stops two
         openings phasing against each other identically. */
      drift: Math.round(((((h >>> 26) & 63) / 63) - 0.5) * 22),
      flourish: ((h >>> 5) & 7) === 0
    };
  }

  /* One card landing. `i` is its position in the run, so a haul of twelve
     climbs instead of hammering the same note twelve times. `opts` is the
     performance: which instrument it is played on, which degree of the
     scale it climbs from, and a hair of drift so two identical cards are
     never bit-identical. */
  function chestRevealCue(rarity, i, opts) {
    const o = opts || {};
    const heat = RARITY_HEAT[rarity] != null ? RARITY_HEAT[rarity] : 0;
    const key = Math.round(Number(o.key) || 0);
    const sh = REVEAL_SHAPES[o.shape] || REVEAL_SHAPES.mallet;
    const det = Math.round(Number(o.drift) || 0);
    const lift = Math.min(Number(i) || 0, 6);
    const out = [{ v: sh.v, f: step(TAB_BASE + lift + heat * 4 + key), when: 0, det,
      dur: sh.dur + heat * 0.3, vol: 0.040 + heat * 0.018,
      tone: sh.tone + heat * 3, verb: sh.verb + heat * 0.25 }];
    if (heat >= 0.75) {
      out.push({ v: "bell", f: step(TAB_BASE + 7 + lift + key + sh.lift), when: 0.05, dur: 1.0 + heat,
        vol: 0.024, ratio: 2.4, index: 1.3, verb: 0.62 });
      out.push({ v: "air", when: 0.04, dur: 0.45, vol: 0.018, from: 5400, to: 9200, q: 0.6, verb: 0.5, fall: true });
    }
    return out;
  }
  /* The summary sting once the whole haul has landed. The tower is always
     the rarity's tower and the level is always the rarity's level; `opts`
     decides how it is PLAYED. */
  function chestPayoffCue(rarity, opts) {
    const o = opts || {};
    const heat = RARITY_HEAT[rarity] != null ? RARITY_HEAT[rarity] : 0;
    const key = Math.round(Number(o.key) || 0);
    const sh = PAYOFF_SHAPES[o.shape] || PAYOFF_SHAPES.rise;
    const tower = RARITY_TOWER[rarity] || RARITY_TOWER.common;
    const order = sh.dir < 0 ? tower.slice().reverse() : tower;
    const out = [
      subK(key, "G1", 0, 0.9 + heat * 0.8, 0.085 + heat * 0.055, { drop: 0.92 }),
      { v: "impact", when: 0, vol: 0.10 + heat * 0.11, f: 88, verb: 0.3 }
    ];
    /* k walks the ORDER the shape strikes in; the voicing (how bright, how
       long, which side of the room) still walks the TOWER, so a bloom is the
       same chord falling rather than a different chord. */
    order.forEach((n, k) => {
      const rank = sh.dir < 0 ? order.length - 1 - k : k;
      out.push(bellK(key, n, 0.02 + k * sh.spread, (1.1 + heat * 1.2 - rank * 0.06) * sh.tail,
        (0.052 - rank * 0.006) * (0.7 + heat * 0.5),
        { ratio: 2.02 + rank * sh.ratio, index: sh.index - rank * 0.08,
          verb: 0.55 + heat * 0.12, pan: (k % 2 ? 0.12 : -0.12) }));
    });
    if (heat >= 0.5) out.push(airOf(0.06 + sh.air, 0.8, 0.018 + heat * 0.012, 5200, 9600, { fall: true, verb: 0.5 }));
    if (heat >= 0.75) out.push(padK(key, ["G3", "B3", "D4"], 0.02, 1.6, 0.030, { cut: [420, 2600], detune: 7 }));
    /* The flourish: one high answer off the top of the chord, a beat after
       the room has stopped expecting anything. Rare, and quiet enough that
       it can only ever be a detail — never a second ending. */
    if (o.flourish) {
      out.push(bellK(key, "D6", 0.34 + sh.air, 1.5, 0.018 + heat * 0.010,
        { ratio: 3.01, index: 1.1, verb: 0.68, pan: sh.dir < 0 ? -0.2 : 0.2 }));
      out.push(airOf(0.40, 0.9, 0.014, 6200, 11000, { fall: true, verb: 0.55 }));
    }
    return out;
  }

  /* ---- gold ----
     Coins pouring, not one flat blip N times: every coin is a step on the
     scale, the run travels, and the last one is allowed to ring. Which WAY
     it travels is the performance's (see COIN_SHAPES) — same count, same
     level, a different handful of change every time. */
  function coinCue(n, opts) {
    const o = opts || {};
    const key = Math.round(Number(o.key) || 0);
    const walk = COIN_SHAPES[o.shape] || COIN_SHAPES.climb;
    const count = Math.max(1, Math.min(12, Math.floor(Number(n) || 1)));
    const out = [];
    for (let i = 0; i < count; i++)
      out.push({ v: "pluck", f: step(TAB_BASE + key + walk(i)), when: i * 0.052,
        dur: 0.22, vol: 0.030, tone: 7, verb: 0.3 });
    out.push({ v: "bell", f: step(TAB_BASE + 8 + key), when: count * 0.052, dur: 1.0,
      vol: 0.026, ratio: 2.4, index: 1.2, verb: 0.55 });
    return out;
  }

  /* ---- the words get harder ----
     A tier change is the game telling you it has raised the stakes, so it
     moves the FLOOR: up is a riser resolving on a bright note, down is the
     same gesture inverted and quieter (nobody needs a fanfare for relief). */
  function tierCue(up) {
    if (up) return [
      airOf(0, 0.42, 0.030, 400, 6400),
      subOf("G2", 0.30, 0.60, 0.080, { drop: 0.94 }),
      pluck("D5", 0.30, 0.50, 0.046, { tone: 7 }),
      bell("G5", 0.38, 1.10, 0.034, { ratio: 2.4, index: 1.3, verb: 0.6 })
    ];
    return [
      airOf(0, 0.34, 0.020, 4200, 700, { fall: true }),
      pluck("D4", 0.06, 0.40, 0.034, { tone: 5 }),
      pluck("G3", 0.16, 0.60, 0.030, { tone: 4 })
    ];
  }

  /* Every cue the house band can play, for the sweeping tests. */
  function allCues() {
    const out = Object.assign({}, lbAllCues());
    for (const k of Object.keys(SCREEN_CUES)) out["screen:" + k] = screenCue(k);
    for (const n of [2, 3, 5, 8, 14]) out["streak:" + n] = streakCue(n);
    for (const n of [2, 3, 4, 6, 9, 20]) out["rush:" + n] = rushComboCue(n);
    for (const n of [2, 5, 12]) out["rushbreak:" + n] = rushComboBreakCue(n);
    /* THE WHOLE INSTRUMENT, in every key and on every voice it can be rolled
       into — the sweeps (one key, renderable voices, nothing silent, nothing
       in the past) have to hold for the board a player actually gets, and
       every board is a variant. */
    for (const k of RUSH_KEYS)
      for (const voice of Object.keys(RUSH_VOICES)) {
        const perf = { key: k, voice, drift: 9 };
        for (let slot = 0; slot < 7; slot++) out["rushletter:" + k + ":" + voice + ":" + slot] = rushLetterCue(slot, perf);
        for (const arp of Object.keys(RUSH_ARPS)) {
          const p2 = { ...perf, arp };
          out["rushword:" + k + ":" + voice + ":" + arp] = rushWordCue([3, 0, 4, 2], { ...p2, chain: 1 });
          out["rushword9:" + k + ":" + voice + ":" + arp] = rushWordCue([3, 0, 1, 2, 4, 5, 6, 0, 1], { ...p2, chain: 8 });
        }
        out["rushpangram:" + k + ":" + voice] = rushPangramCue(perf);
        out["rushboard:" + k + ":" + voice] = rushBoardCue(perf);
        for (const r of ["short", "no-center", "off-board", "unknown", "duplicate"])
          out["rushreject:" + k + ":" + voice + ":" + r] = rushRejectCue(r, perf);
      }
    for (const k of RUSH_KEYS) for (const sec of [10, 6, 3, 1]) out["rushclock:" + k + ":" + sec] = rushClockCue(sec, { key: k });
    for (const k of RUSH_KEYS) for (const t of RUSH_CALL_TONES) out["rushcall:" + k + ":" + t] = rushCallCue(t, { key: k });
    for (const k of RUSH_KEYS)
      for (const voice of Object.keys(RUSH_VOICES)) out["rushcinema:" + k + ":" + voice] = rushCinemaCue({ key: k, voice, drift: 7 });
    for (const p of [1, 2, 3, 0]) out["victory:" + p] = victoryCue(p);
    for (const r of Object.keys(RARITY_HEAT)) {
      out["reveal:" + r] = chestRevealCue(r, 0);
      out["payoff:" + r] = chestPayoffCue(r);
    }
    /* EVERY performance of the chest, not just the house arrangement — the
       sweeping tests (level, length, key) have to hold for the version a
       player actually gets, and three quarters of them are variants. */
    for (const r of Object.keys(RARITY_HEAT))
      for (const k of CHEST_KEYS) {
        for (const sh of Object.keys(PAYOFF_SHAPES))
          out["payoff:" + r + ":" + sh + ":" + k] = chestPayoffCue(r, { shape: sh, key: k, flourish: true });
        for (const sh of Object.keys(REVEAL_SHAPES))
          out["reveal:" + r + ":" + sh + ":" + k] = chestRevealCue(r, 3, { shape: sh, key: k, drift: 9 });
      }
    out["tab:0"] = tabCue(0); out["tab:5"] = tabCue(5);
    out["coin:6"] = coinCue(6);
    for (const sh of Object.keys(COIN_SHAPES)) out["coin:12:" + sh] = coinCue(12, { shape: sh, key: 2 });
    out["tier:up"] = tierCue(true); out["tier:down"] = tierCue(false);
    return out;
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
    LB_NOTES, LB_HOVER_LADDER,
    lbOpenCue, lbRowCue, lbHoverCue, lbCardCue, lbCardCloseCue, lbLocateCue,
    lbAllCues, cueLength, cuePeak,
    /* the house band, playing the whole game — see THE HOUSE BAND above */
    hz, SCALE, step, SFX_SPACE_RULES, SFX_SPACE_DEFAULT, SFX_SPACE_MAX, sfxVerb,
    REWARD_VARY_PREFIXES, REWARD_VARY_CENTS, REWARD_VARY_MS, rewardVary,
    SFX_LEVEL_RULES, sfxLevel, CUE_CALM,
    SCREEN_CUES, screenCue, streakCue, victoryCue, tabCue,
    /* Word Rush's own voice — see THE BOARD IS AN INSTRUMENT above */
    rushComboCue, rushComboBreakCue,
    RUSH_VOICES, RUSH_KEYS, RUSH_ARPS, RUSH_SEATS, RUSH_BASE, RUSH_WORD_MAX,
    rushPerformance, rushSeat, rushLetterCue, rushWordCue, rushPangramCue,
    rushRejectCue, rushClockCue, rushBoardCue, rushCallCue, RUSH_CALL_TONES, rushCinemaCue,
    RARITY_TOWER, RARITY_HEAT, chestRevealCue, chestPayoffCue, coinCue, tierCue,
    /* one opening, one performance — see the long note above chestPerformance */
    CHEST_KEYS, PAYOFF_SHAPES, REVEAL_SHAPES, COIN_SHAPES,
    SEAL_MATERIALS, LID_SHAPES, RISER_SHAPES, chestPerformance, shiftHz,
    allCues
  };
});
