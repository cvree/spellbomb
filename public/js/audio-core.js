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

  return {
    MASTER_MAX, MUSIC_VOL_MAX, DEFAULT_MASTER, DEFAULT_MUSIC_VOL, DEFAULT_MUSIC_VOL_MOBILE,
    VOICE_VOL_MIN, VOICE_VOL_MAX, DEFAULT_VOICE_VOL,
    resolveMusicVol, resolveMaster, resolveVoiceVol,
    MUSIC_TRACKS,
    musicTarget, voiceVolume, sfxGain,
    TICKS_STORAGE_KEY, TICK_CUTOFF_FRAC, TICK_MIN_FRAC,
    ticksEnabled, tickInterval, tickVolume, tickRate,
    DUCK, pickMusicKey, TickScheduler, clamp01,
    applyMusicLevel, roundTimerElapsed, formatElapsed
  };
});
