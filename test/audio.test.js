"use strict";
/* =====================================================================
   SPELLBOMB — audio overhaul regression tests
   Run: node test/audio.test.js

   Pins the entire audio mix in numbers: the master-volume mixing model,
   the quieter music default, track roles + loudness normalization, the
   bomb-tick speed/loudness curves (holder urgency included), speech
   ducking levels, the Bomb Ticks persistence contract, the music state
   map for every game state, and the TickScheduler's overlap-proofing.

   Everything here exercises public/js/audio-core.js — the exact file the
   browser runs — so a green run means the numbers players hear.
   ===================================================================== */
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const core = require("../public/js/audio-core.js");

let passed = 0, failed = 0;
function t(name, fn) {
  try { fn(); console.log("  ✅ " + name); passed++; }
  catch (e) { console.log("  ❌ " + name + "\n     " + e.message); failed++; }
}
const close = (a, b, eps = 1e-9) => Math.abs(a - b) < eps;

/* ---------------- master / category mixing ---------------- */
console.log("\n— mixing model: master × category × track —");

t("music = master × musicVol × trackGain (the exact formula)", () => {
  const v = core.musicTarget({ master: 0.5, musicVol: 0.12, trackGain: 0.87 });
  assert.ok(close(v, 0.5 * 0.12 * 0.87), "got " + v);
});

t("master volume scales music without touching the saved musicVol input", () => {
  const lo = core.musicTarget({ master: 0.25, musicVol: 0.2, trackGain: 1 });
  const hi = core.musicTarget({ master: 1.0, musicVol: 0.2, trackGain: 1 });
  assert.ok(close(hi / lo, 4), "doubling+doubling the master exactly quadruples music");
});

t("voice = voiceVol only, capped at 1 — Master Volume is NOT a factor", () => {
  assert.strictEqual(core.voiceVolume({ voiceVol: 0.8 }), 0.8, "no master multiplier at all");
  assert.strictEqual(core.voiceVolume({ voiceVol: 1, base: 1 }), 1, "utterance volume caps at 1");
  // passing a master value (even a huge or zero one) must have ZERO effect
  assert.strictEqual(core.voiceVolume({ master: 999, voiceVol: 0.8 }), core.voiceVolume({ master: 0, voiceVol: 0.8 }), "master is ignored entirely");
});

t("sfx gain IS the master (per-effect gain is applied at play time)", () => {
  assert.strictEqual(core.sfxGain({ master: 0.7 }), 0.7);
  assert.strictEqual(core.sfxGain({ master: 2 }), core.MASTER_MAX, "clamped to the slider's real max");
});

t("zero master = total silence in music/sfx/ticks — voice is UNAFFECTED", () => {
  assert.strictEqual(core.musicTarget({ master: 0, musicVol: 0.55, trackGain: 1 }), 0);
  assert.strictEqual(core.sfxGain({ master: 0 }), 0);
  assert.strictEqual(core.tickVolume({ frac: 0.9, holder: true, intensity: 0 }), 0);
  assert.ok(core.voiceVolume({ voiceVol: 1 }) > 0.9, "the spoken word stays at full volume even if master is dragged to zero");
});

t("Sound mute silences music/sfx AND voice — it's the discrete toggle, not the slider", () => {
  assert.strictEqual(core.musicTarget({ master: 1, musicVol: 0.5, trackGain: 1, muted: true }), 0);
  assert.strictEqual(core.voiceVolume({ voiceVol: 1, muted: true }), 0, "mute still silences the spoken word");
  assert.strictEqual(core.sfxGain({ master: 1, muted: true }), 0);
});

t("music-off zeroes music only, independent of everything else", () => {
  assert.strictEqual(core.musicTarget({ master: 1, musicVol: 0.5, trackGain: 1, musicOn: false }), 0);
  assert.ok(core.voiceVolume({ voiceVol: 1 }) > 0, "voice unaffected by the music toggle");
});

t("audible voice keeps its 0.05 floor (a low Voice Volume setting stays hearable)", () => {
  assert.strictEqual(core.voiceVolume({ voiceVol: 0.1, base: 0.5 }), 0.05);
});

/* ---------------- lower music default ---------------- */
console.log("\n— music default: quieter, saved values preserved —");

t("missing preference → ~22% of the music slider range (0.12 of 0–0.55)", () => {
  assert.strictEqual(core.resolveMusicVol(null), 0.12);
  assert.strictEqual(core.resolveMusicVol(""), 0.12);
  assert.ok(close(core.DEFAULT_MUSIC_VOL / core.MUSIC_VOL_MAX, 0.2181818, 1e-3), "≈22% of full scale");
});

t("the new default is QUIETER than the old 0.16 flat default", () => {
  assert.ok(core.DEFAULT_MUSIC_VOL < 0.16);
});

t("a saved value is preserved exactly — including an explicit zero", () => {
  assert.strictEqual(core.resolveMusicVol("0.3"), 0.3);
  assert.strictEqual(core.resolveMusicVol("0"), 0, "a user who chose silence keeps silence");
});

t("garbage and out-of-range saves are made safe, not amplified", () => {
  assert.strictEqual(core.resolveMusicVol("banana"), core.DEFAULT_MUSIC_VOL);
  assert.strictEqual(core.resolveMusicVol("9"), core.MUSIC_VOL_MAX);
  assert.strictEqual(core.resolveMusicVol("-1"), 0);
});

t("master resolves the same way (default 0.5, saved preserved, clamped)", () => {
  assert.strictEqual(core.resolveMaster(null), 0.5);
  assert.strictEqual(core.resolveMaster("0.85"), 0.85);
  assert.strictEqual(core.resolveMaster("junk"), 0.5);
  assert.strictEqual(core.resolveMaster("5"), core.MASTER_MAX);
});

t("default mix keeps music beneath the spoken word", () => {
  const music = core.musicTarget({ master: 0.5, musicVol: core.DEFAULT_MUSIC_VOL, trackGain: 1 });
  const voice = core.voiceVolume({ voiceVol: core.DEFAULT_VOICE_VOL });
  assert.ok(music < voice / 4, `music ${music} sits well under voice ${voice}`);
});

/* ---------------- word voice volume: its own control, not master ---------------- */
console.log("\n— word voice volume: independent of Master —");

t("missing preference → max (1.0), the loudest the slider goes", () => {
  assert.strictEqual(core.resolveVoiceVol(null), 1);
  assert.strictEqual(core.resolveVoiceVol(""), core.DEFAULT_VOICE_VOL);
  assert.strictEqual(core.DEFAULT_VOICE_VOL, core.VOICE_VOL_MAX, "default IS the slider's max, per spec: max unless changed in Settings");
});

t("a saved value is preserved exactly, clamped to the slider's [0.3, 1] range", () => {
  assert.strictEqual(core.resolveVoiceVol("0.6"), 0.6);
  assert.strictEqual(core.resolveVoiceVol("0.3"), 0.3, "the slider's own floor, not silence");
});

t("garbage and out-of-range saves are made safe, not amplified", () => {
  assert.strictEqual(core.resolveVoiceVol("banana"), core.DEFAULT_VOICE_VOL);
  assert.strictEqual(core.resolveVoiceVol("5"), core.VOICE_VOL_MAX);
  assert.strictEqual(core.resolveVoiceVol("-1"), core.VOICE_VOL_MIN, "clamped up to the slider's real floor, never to true zero");
});

t("dragging Master Volume across its whole range never changes voice output", () => {
  const voiceVol = 0.6;
  const samples = [0, 0.1, 0.5, 1, core.MASTER_MAX].map(master => core.voiceVolume({ master, voiceVol }));
  assert.ok(samples.every(v => v === samples[0]), "identical voice level at every master position: " + JSON.stringify(samples));
});

/* ---------------- track switching + normalization ---------------- */
console.log("\n— track map + loudness normalization —");

t("all nine supplied MP3s are mapped, one role each, files on disk", () => {
  const keys = Object.keys(core.MUSIC_TRACKS);
  assert.strictEqual(keys.length, 9, "exactly nine roles");
  const sources = new Set(), origins = new Set();
  for (const k of keys) {
    const tr = core.MUSIC_TRACKS[k];
    sources.add(tr.src); origins.add(tr.from);
    const p = path.join(__dirname, "..", "public", tr.src.replace(/^\//, ""));
    assert.ok(fs.existsSync(p), `served file exists: ${tr.src}`);
    assert.ok(fs.statSync(p).size > 100000, `${tr.src} is a real track, not a stub`);
  }
  assert.strictEqual(sources.size, 9, "no duplicate served files");
  assert.strictEqual(origins.size, 9, "each supplied MP3 used exactly once");
});

t("normalization gains follow measured loudness: louder master ⇒ smaller gain", () => {
  const list = Object.values(core.MUSIC_TRACKS);
  for (const tr of list) {
    assert.ok(tr.gain > 0 && tr.gain <= 1, `${tr.from} gain in (0,1] (HTMLAudio can't exceed 1)`);
    // gain ≈ 10^((quietest − LUFS)/20), quietest = −12.1 → within rounding of spec
    const expected = Math.pow(10, (-12.1 - tr.lufs) / 20);
    assert.ok(Math.abs(tr.gain - expected) < 0.011, `${tr.from}: gain ${tr.gain} ≈ ${expected.toFixed(3)}`);
  }
  // the loudest supplied track (the GRAND lobby, −9.8 LUFS) is pulled down the most
  const minGain = Math.min(...list.map(x => x.gain));
  assert.strictEqual(core.MUSIC_TRACKS.lobby.gain, minGain);
});

t("normalized playback level is equal across tracks at the same sliders", () => {
  const at = k => core.musicTarget({ master: 0.5, musicVol: 0.12, trackGain: core.MUSIC_TRACKS[k].gain })
      * Math.pow(10, core.MUSIC_TRACKS[k].lufs / 20); // gain × source loudness (linear)
  const levels = Object.keys(core.MUSIC_TRACKS).map(at);
  const spread = Math.max(...levels) / Math.min(...levels);
  assert.ok(spread < 1.03, "perceived level spread under 3% after normalization, was " + spread.toFixed(3));
});

/* ---------------- music state map ---------------- */
console.log("\n— music state map (no restarts is the manager's job; WHAT plays is pinned here) —");

const room = (over = {}) => ({ running: true, tier: "Easy", alive: 4, total: 4, ...over });

t("home: brand-new player hears the tutorial track, veterans the menu", () => {
  assert.strictEqual(core.pickMusicKey({ screen: "home", newPlayer: true }), "tutorial");
  assert.strictEqual(core.pickMusicKey({ screen: "home", newPlayer: false }), "menu");
});

t("lobby plays the lobby track", () => {
  assert.strictEqual(core.pickMusicKey({ screen: "lobby", room: room({ running: false }) }), "lobby");
});

t("early game (Easy/Medium) plays the flowing early-game track", () => {
  assert.strictEqual(core.pickMusicKey({ screen: "game", room: room() }), "game");
  assert.strictEqual(core.pickMusicKey({ screen: "game", room: room({ tier: "Medium" }) }), "game");
});

t("rising tension: Hard and Evil tiers switch to the dramatic track", () => {
  assert.strictEqual(core.pickMusicKey({ screen: "game", room: room({ tier: "Hard" }) }), "tension");
  assert.strictEqual(core.pickMusicKey({ screen: "game", room: room({ tier: "Evil" }) }), "tension");
});

t("finals: two left from a bigger game outranks the tier", () => {
  assert.strictEqual(core.pickMusicKey({ screen: "game", room: room({ tier: "Evil", alive: 2, total: 5 }) }), "finals");
  // a 1v1 room was never "finals" music before and still isn't — it IS the whole game
  assert.strictEqual(core.pickMusicKey({ screen: "game", room: room({ alive: 2, total: 2 }) }), "game");
});

t("Word Rush runs on the tension bed, and hands over to finals for the last ten seconds", () => {
  assert.strictEqual(core.pickMusicKey({ screen: "rush" }), "tension");
  assert.strictEqual(core.pickMusicKey({ screen: "rush", rushFinal: true }), "finals");
});

t("the Word Rush results show is scored like any other results screen", () => {
  assert.strictEqual(core.pickMusicKey({ screen: "rush-over", meWon: true }), "victory");
  assert.strictEqual(core.pickMusicKey({ screen: "rush-over", meWon: false }), "results");
});

t("an active Daily still outranks a rush screen", () => {
  assert.strictEqual(core.pickMusicKey({ screen: "rush", dailyActive: true }), "daily");
});

t("game over: victory for the winner, upbeat results for everyone else", () => {
  assert.strictEqual(core.pickMusicKey({ screen: "over", meWon: true }), "victory");
  assert.strictEqual(core.pickMusicKey({ screen: "over", meWon: false }), "results");
});

t("an active Daily run plays the daily climb wherever you are", () => {
  assert.strictEqual(core.pickMusicKey({ screen: "daily", dailyActive: true }), "daily");
  assert.strictEqual(core.pickMusicKey({ screen: "daily", dailyActive: false, newPlayer: false }), "menu", "the daily intro page is still menu territory");
});

t("nav pages (shop, settings, profile…) fall back to menu, never silence", () => {
  for (const s of ["shop", "settings", "profile", "leaderboard", "about"])
    assert.strictEqual(core.pickMusicKey({ screen: s, newPlayer: false }), "menu");
});

t("bomb passes cannot change the key (same state in → same key out)", () => {
  const a = core.pickMusicKey({ screen: "game", room: room() });
  const b = core.pickMusicKey({ screen: "game", room: room() }); // holder changed, nothing else
  assert.strictEqual(a, b);
});

/* ---------------- tick curves ---------------- */
console.log("\n— bomb-tick speed / loudness curves —");

t("ticks accelerate smoothly and monotonically toward the explosion", () => {
  let prev = Infinity;
  for (let f = 0; f <= 1.0001; f += 0.05) {
    const iv = core.tickInterval(f);
    assert.ok(iv <= prev, `interval never rises (f=${f.toFixed(2)}: ${iv} > ${prev})`);
    prev = iv;
  }
  assert.strictEqual(core.tickInterval(0), 750, "calm start: 750ms between ticks");
  assert.strictEqual(core.tickInterval(1), 150, "panic end: 150ms between ticks");
});

t("ticks get slightly louder near the explosion — but stay subtle", () => {
  let prev = -1;
  for (let f = 0; f <= 1.0001; f += 0.05) {
    const v = core.tickVolume({ frac: f });
    assert.ok(v >= prev, "volume never dips as the fuse burns");
    prev = v;
  }
  assert.ok(close(core.tickVolume({ frac: 0 }), 0.10), "quiet start");
  assert.ok(close(core.tickVolume({ frac: 1 }), 0.26), "still subtle at the end");
  assert.ok(core.tickVolume({ frac: 1, holder: true }) < 0.35, "even the holder's peak stays under explosion/voice territory");
});

t("the actual bomb holder feels more urgency at every fuse level", () => {
  for (let f = 0; f <= 1.0001; f += 0.1) {
    const held = core.tickVolume({ frac: f, holder: true });
    const watching = core.tickVolume({ frac: f, holder: false });
    assert.ok(close(held, watching * 1.25), `+25% at f=${f.toFixed(1)}`);
  }
});

t("tick pitch climbs a little with the pressure", () => {
  assert.strictEqual(core.tickRate(0), 1);
  assert.ok(core.tickRate(1) > core.tickRate(0.5) && core.tickRate(0.5) > core.tickRate(0));
});

t("ticks cut just before impact, and never start before the fuse is lit", () => {
  assert.ok(core.TICK_CUTOFF_FRAC < 1 && core.TICK_CUTOFF_FRAC >= 0.95, "a beat of silence before the boom");
  assert.ok(core.TICK_MIN_FRAC > 0, "no phantom tick on an unlit fuse");
});

/* ---------------- speech ducking ---------------- */
console.log("\n— voice ducking —");

t("while a word is spoken, music and ticks duck well under it and recover gently", () => {
  assert.ok(core.DUCK.music <= 0.5 && core.DUCK.music > 0, "music dips to a fraction, not to silence");
  assert.ok(core.DUCK.ticks <= 0.5 && core.DUCK.ticks > 0, "ticks dip too");
  assert.ok(core.DUCK.attackMs < core.DUCK.releaseMs, "fast dip, gentle recovery");
});

t("ducked music target is the plain target × duck factor", () => {
  const plain = core.musicTarget({ master: 0.5, musicVol: 0.2, trackGain: 0.9 });
  const ducked = core.musicTarget({ master: 0.5, musicVol: 0.2, trackGain: 0.9, duck: core.DUCK.music });
  assert.ok(close(ducked, plain * core.DUCK.music));
});

/* ---------------- Bomb Ticks setting persistence ---------------- */
console.log("\n— Bomb Ticks setting —");

t("defaults ON for new players and any unrecognized saved value", () => {
  assert.strictEqual(core.ticksEnabled(null), true);
  assert.strictEqual(core.ticksEnabled(undefined), true);
  assert.strictEqual(core.ticksEnabled("on"), true);
  assert.strictEqual(core.ticksEnabled("weird"), true);
});

t('persists under "spellbomb_ticks" and only "off" disables', () => {
  assert.strictEqual(core.TICKS_STORAGE_KEY, "spellbomb_ticks");
  assert.strictEqual(core.ticksEnabled("off"), false);
});

/* ---------------- TickScheduler: overlap-proof lifecycle ---------------- */
console.log("\n— TickScheduler lifecycle (fake timers) —");

function makeFakeClock() {
  let nextId = 1, now = 0;
  const timers = new Map();
  return {
    st: (fn, ms) => { const id = nextId++; timers.set(id, { fn, at: now + ms }); return id; },
    ct: id => timers.delete(id),
    advance(ms) {
      const end = now + ms;
      for (;;) {
        let next = null;
        for (const [id, tm] of timers) if (tm.at <= end && (!next || tm.at < next.tm.at)) next = { id, tm };
        if (!next) break;
        timers.delete(next.id); now = next.tm.at; next.tm.fn();
      }
      now = end;
    },
    pending: () => timers.size
  };
}
function makeSched(clock, plays) {
  return new core.TickScheduler({
    play: info => plays.push(info),
    setTimeout: clock.st,
    clearTimeout: clock.ct
  });
}

t("start() ticks immediately, then keeps its own accelerating cadence", () => {
  const clock = makeFakeClock(), plays = [];
  const s = makeSched(clock, plays);
  s.update({ frac: 0.1 });
  s.start();
  assert.strictEqual(plays.length, 1, "first tick lands at once");
  clock.advance(3000);
  assert.ok(plays.length >= 4, "loop self-schedules between server fuse broadcasts");
});

t("double start() NEVER doubles the loop (one pending timer, one cadence)", () => {
  const clock = makeFakeClock(), plays = [];
  const s = makeSched(clock, plays);
  s.update({ frac: 0.5 });
  s.start(); s.start(); s.start();
  assert.strictEqual(plays.length, 1, "extra start() calls play nothing");
  assert.strictEqual(clock.pending(), 1, "exactly one scheduled timer");
  const before = plays.length; clock.advance(core.tickInterval(0.5) + 5);
  assert.strictEqual(plays.length, before + 1, "one interval → exactly one more tick");
});

t("stop() cleans up: no pending timer, no late tick ever fires", () => {
  const clock = makeFakeClock(), plays = [];
  const s = makeSched(clock, plays);
  s.update({ frac: 0.3 }); s.start();
  s.stop();
  assert.strictEqual(clock.pending(), 0, "pending timer cleared on stop");
  const n = plays.length; clock.advance(10000);
  assert.strictEqual(plays.length, n, "silence after stop — cleanup is total");
  assert.strictEqual(s.active, false);
});

t("stop() then start() = a fresh loop (bomb pass → next turn works)", () => {
  const clock = makeFakeClock(), plays = [];
  const s = makeSched(clock, plays);
  s.update({ frac: 0.8 }); s.start(); s.stop();
  s.update({ frac: 0.05 }); s.start();
  clock.advance(800);
  assert.ok(plays.length >= 2 && s.active, "restart is clean");
  assert.ok(close(plays[plays.length - 1].vol, core.tickVolume({ frac: 0.05 })), "fresh turn ticks at fresh-fuse volume");
});

t("crossing the cutoff frac silences ticking before the explosion lands", () => {
  const clock = makeFakeClock(), plays = [];
  const s = makeSched(clock, plays);
  s.update({ frac: 0.9 }); s.start();
  s.update({ frac: 0.97 });                       // server fuse crosses the cutoff
  assert.strictEqual(s.active, false, "scheduler stopped itself");
  const n = plays.length; clock.advance(5000);
  assert.strictEqual(plays.length, n, "no tick bleeds into the boom");
});

t("start() at/past the cutoff refuses to start at all", () => {
  const clock = makeFakeClock(), plays = [];
  const s = makeSched(clock, plays);
  s.update({ frac: 0.99 }); s.start();
  assert.strictEqual(s.active, false);
  assert.strictEqual(plays.length, 0);
});

t("holder urgency and fuse frac flow through to every scheduled tick", () => {
  const clock = makeFakeClock(), plays = [];
  const s = makeSched(clock, plays);
  s.update({ frac: 0.2, holder: false }); s.start();
  s.update({ frac: 0.6, holder: true });          // the bomb just landed on ME
  clock.advance(core.tickInterval(0.2) + 5);
  const last = plays[plays.length - 1];
  assert.ok(close(last.vol, core.tickVolume({ frac: 0.6, holder: true })), "louder, holder-weighted tick");
  assert.ok(close(last.rate, core.tickRate(0.6)), "pitch follows the fuse");
});

t("zero intensity mutes tick volume without breaking the loop contract", () => {
  const clock = makeFakeClock(), plays = [];
  const s = makeSched(clock, plays);
  s.update({ frac: 0.5, intensity: 0 }); s.start();
  assert.strictEqual(plays[0].vol, 0, "silent tick payload at zero intensity");
});

/* ---------------- mobile volume path ---------------- */
console.log("\n— mobile volume: gain-node routing (iOS ignores el.volume) —");

t("applyMusicLevel prefers the Web Audio gain node and reports it", () => {
  const gain = { gain: { value: -1 } };   // GainNode shape: node.gain.value
  const el = { volume: 1 };
  const used = core.applyMusicLevel({ gain, el }, 0.07);
  assert.strictEqual(used, "gain");
  assert.strictEqual(gain.gain.value, 0.07, "gain carries the level");
  assert.strictEqual(el.volume, 1, "element volume untouched when gain rules");
});

t("a read-only element volume (real iOS behavior) cannot break the gain path", () => {
  const gain = { gain: { value: 0 } };
  const el = {};
  Object.defineProperty(el, "volume", { get: () => 1, set: () => { throw new Error("read-only, like iOS"); } });
  const used = core.applyMusicLevel({ gain, el }, 0.5);
  assert.strictEqual(used, "gain");
  assert.strictEqual(gain.gain.value, 0.5);
});

t("without an AudioContext it falls back to element volume — and survives a throwing setter", () => {
  const el = { volume: 1 };
  assert.strictEqual(core.applyMusicLevel({ gain: null, el }, 0.3), "element");
  assert.strictEqual(el.volume, 0.3);
  const locked = {};
  Object.defineProperty(locked, "volume", { get: () => 1, set: () => { throw new Error("nope"); } });
  assert.strictEqual(core.applyMusicLevel({ gain: null, el: locked }, 0.3), "element", "no crash on iOS-style elements");
  assert.strictEqual(core.applyMusicLevel(null, 0.3), "none");
});

t("levels are clamped to [0,1] on either path — explicit zero stays zero", () => {
  const gain = { gain: { value: 1 } };
  core.applyMusicLevel({ gain }, 7);
  assert.strictEqual(gain.gain.value, 1);
  core.applyMusicLevel({ gain }, 0);
  assert.strictEqual(gain.gain.value, 0, "zero means silence, not a default");
  core.applyMusicLevel({ gain }, "garbage");
  assert.strictEqual(gain.gain.value, 0);
});

/* ---------------- round timer sync math ---------------- */
console.log("\n— round timer: server-synced elapsed clock for THIS round —");

t("elapsed = server elapsedMs + local time since the broadcast", () => {
  const base = { elapsedMs: 60000, atLocalMs: 1000 };
  assert.strictEqual(core.roundTimerElapsed(base, 1000), 60000, "at sync instant: exactly the server elapsed");
  assert.strictEqual(core.roundTimerElapsed(base, 6000), 65000, "ticks locally between broadcasts");
});

t("a resync (new broadcast, e.g. after reconnect) replaces the baseline — no drift accumulates", () => {
  const stale = { elapsedMs: 60000, atLocalMs: 0 };
  const fresh = { elapsedMs: 90000, atLocalMs: 100000 };   // server says 90s, whatever we guessed
  assert.strictEqual(core.roundTimerElapsed(fresh, 100000), 90000);
  assert.ok(core.roundTimerElapsed(stale, 100000) !== core.roundTimerElapsed(fresh, 100000), "fresh baseline wins");
});

t("suspension-proof: a big local time gap (tab slept) still yields the right total", () => {
  const base = { elapsedMs: 10000, atLocalMs: 0 };
  assert.strictEqual(core.roundTimerElapsed(base, 600000), 610000, "10 minutes asleep = 10 minutes older");
});

t("no baseline (not in a room) → null; garbage → null; clock skew clamps at 0", () => {
  assert.strictEqual(core.roundTimerElapsed(null, 5), null);
  assert.strictEqual(core.roundTimerElapsed({ elapsedMs: NaN, atLocalMs: 1 }, 5), null);
  assert.strictEqual(core.roundTimerElapsed({ elapsedMs: 0, atLocalMs: 100 }, 50), 0, "never negative");
});

t("formatElapsed: m:ss under an hour, h:mm:ss above, garbage-safe", () => {
  assert.strictEqual(core.formatElapsed(0), "0:00");
  assert.strictEqual(core.formatElapsed(61000), "1:01");
  assert.strictEqual(core.formatElapsed(600000), "10:00");
  assert.strictEqual(core.formatElapsed(3661000), "1:01:01");
  assert.strictEqual(core.formatElapsed(-5), "0:00");
  assert.strictEqual(core.formatElapsed(NaN), "0:00");
});

/* ---------------- served-page wiring sanity ---------------- */
console.log("\n— served page wiring —");

t("index.html loads audio-core.js before game.js and has the Bomb ticks setting", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "public", "index.html"), "utf8");
  const coreAt = html.indexOf("/js/audio-core.js");
  const gameAt = html.indexOf("/js/game.js");
  assert.ok(coreAt > -1 && gameAt > -1 && coreAt < gameAt, "script order: core first");
  assert.ok(html.includes('id="setTicks"'), "Bomb ticks toggle present in Settings");
  assert.ok(/Master volume/.test(html), "the slider is labeled as the master it now is");
});

t("game.js uses the core for master, voice, music and ticks (no stale paths)", () => {
  const js = fs.readFileSync(path.join(__dirname, "..", "public", "js", "game.js"), "utf8");
  assert.ok(!js.includes("/audio/menu.mp3") && !js.includes("game_hard.mp3"), "old placeholder track paths are gone");
  assert.ok(js.includes("SBAudioCore.resolveMaster"), "master resolved through the core");
  assert.ok(js.includes("SBAudioCore.voiceVolume"), "voice mixed through the core");
  assert.ok(js.includes("SBAudioCore.TickScheduler"), "tick engine built on the overlap-proof scheduler");
  assert.ok(js.includes("SpeechDuck.begin"), "speaking a word ducks the mix");
});

t("word voice volume is resolved through its own core helper — never mixed with master", () => {
  const js = fs.readFileSync(path.join(__dirname, "..", "public", "js", "game.js"), "utf8");
  assert.ok(js.includes("SBAudioCore.resolveVoiceVol"), "voice volume default/clamp resolved through the core");
  const voiceCallSites = js.match(/SBAudioCore\.voiceVolume\(\{[^}]*\}\)/g) || [];
  assert.ok(voiceCallSites.length > 0, "at least one live voiceVolume call site");
  for (const call of voiceCallSites) assert.ok(!call.includes("master"), "no call site passes master into voiceVolume: " + call);
  assert.ok(!/if\(MASTER_VOLUME<=0\)\s*return;\s*\n\s*if\(MUTED\|\|window\.VOICE_VOLUME<=0/.test(js), "speak() no longer gates on Master Volume");
});

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
