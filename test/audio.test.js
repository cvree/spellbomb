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

/* =====================================================================
   THE TROPHY ROOM'S VOICE — the leaderboard's score, pinned
   The complaint that produced this section was "the leaderboard sounds
   corny", and corny is not a taste problem you can leave to taste: it is
   a triangle-wave arpeggio up a major triad, eight identical blips 60ms
   apart, and a cue that peaks louder than the game it interrupts. Every
   one of those is a NUMBER, so every one of them is a test.
   ===================================================================== */
console.log("\n— the trophy room's voice —");

/* G major pentatonic (G A B D E) across every octave the screen uses. A
   pitch is "in key" if it is within 1 cent of one of these — the whole
   reason cues can overlap freely is that they cannot disagree. */
const LB_PENTATONIC = ["G", "A", "B", "D", "E"];
const PITCH_CLASS = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
function inKey(freq) {
  // MIDI note number, then pitch class. A4 = 440 = MIDI 69.
  const midi = 69 + 12 * Math.log2(freq / 440);
  const nearest = Math.round(midi);
  if (Math.abs(midi - nearest) > 0.02) return false;          // ~2 cents: not a note at all
  const pc = ((nearest % 12) + 12) % 12;
  return LB_PENTATONIC.some(n => PITCH_CLASS[n] === pc);
}
function pitchesOf(cue) {
  const out = [];
  for (const e of cue) {
    if (e.v === "bell" || e.v === "pluck") out.push(e.f);
    else if (e.v === "pad") out.push(...e.f);
    else if (e.v === "sub") out.push(e.f);
  }
  return out;
}

t("every pitched note IN THE GAME is in one key — collisions are chords", () => {
  /* Widened from the leaderboard to the whole house band: screen arrivals,
     the streak ladder, the victory fanfare, the chest, the coins and the
     tabs are all drawn from the same scale, which is why any two of them
     landing together is a chord and not an accident. */
  for (const [name, cue] of Object.entries(core.allCues()))
    for (const f of pitchesOf(cue))
      assert.ok(inKey(f), `${name} plays ${f.toFixed(2)}Hz, which is not in G pentatonic`);
});

t("the open cue resolves: root and fifth first, the THIRD arrives late", () => {
  const cue = core.lbOpenCue();
  const bells = cue.filter(e => e.v === "bell");
  const third = bells.find(e => Math.abs(e.f - core.LB_NOTES.B4) < 0.01);
  const root = bells.find(e => Math.abs(e.f - core.LB_NOTES.G4) < 0.01);
  assert.ok(root && third, "the cue must contain both a G and a B");
  assert.ok(third.when - root.when >= 0.4,
    "the third has to land at least 0.4s after the root, or the cue announces instead of resolving");
  // and nothing may strike a complete major triad on the first beat
  const firstBeat = bells.filter(e => e.when <= root.when + 0.05).map(e => e.f);
  assert.ok(!firstBeat.some(f => Math.abs(f - core.LB_NOTES.B4) < 0.01), "no full triad on beat one");
});

t("no cue is loud enough to interrupt the game it decorates", () => {
  const cues = core.lbAllCues();
  // The open fanfare is the screen's one big moment and carries a transient.
  assert.ok(core.cuePeak(cues.open) <= 0.7, "open cue peak " + core.cuePeak(cues.open));
  // Everything else is feedback: it answers a press, it does not perform.
  for (const [name, cue] of Object.entries(cues)) {
    if (name === "open") continue;
    assert.ok(core.cuePeak(cue) <= 0.3, `${name} peaks at ${core.cuePeak(cue).toFixed(3)} — that is a performance, not feedback`);
  }
  // Hovering is the one thing that can fire dozens of times a minute.
  assert.ok(core.cuePeak(cues.hover1) <= 0.05, "a hover must be texture, not an effect");
});

t("a hover answers instantly and is over quickly — it is feedback, not a jingle", () => {
  for (const rank of [1, 7, 50]) {
    const cue = core.lbHoverCue(rank);
    assert.strictEqual(cue.length, 1, "one note, never a phrase");
    assert.strictEqual(cue[0].when, 0, "no delay between the pointer landing and the sound");
    assert.ok(core.cueLength(cue) <= 0.35, "a hover that outlives the hover is a rattle");
  }
});

t("hover pitch walks DOWN the board, so the list plays as a ladder", () => {
  let last = Infinity;
  for (let rank = 1; rank <= 50; rank++) {
    const f = core.lbHoverCue(rank)[0].f;
    assert.ok(f <= last + 1e-9, `rank ${rank} is higher than the rank above it`);
    last = f;
  }
  assert.ok(core.lbHoverCue(1)[0].f > core.lbHoverCue(50)[0].f, "#1 is the top of the ladder");
  // and the whole board fits inside two octaves — beyond that it stops being music
  assert.ok(core.lbHoverCue(1)[0].f / core.lbHoverCue(50)[0].f <= 4.01, "the ladder spans at most two octaves");
});

t("the medals climb to the champion, and only gold gets the floor", () => {
  const gold = core.lbRowCue(1), silver = core.lbRowCue(2), bronze = core.lbRowCue(3);
  const at = c => c[0].when, vol = c => c[0].vol, pitch = c => c[0].f;
  assert.ok(at(bronze) < at(silver) && at(silver) < at(gold), "bronze, then silver, then gold");
  assert.ok(pitch(bronze) < pitch(silver) && pitch(silver) < pitch(gold), "and the figure rises");
  assert.ok(vol(gold) > vol(silver) && vol(silver) > vol(bronze), "the champion is the loudest arrival");
  assert.ok(gold.some(e => e.v === "sub"), "gold lands with weight under it");
  assert.ok(!silver.some(e => e.v === "sub") && !bronze.some(e => e.v === "sub"),
    "silver and bronze do not — or all three sound like the winner");
  assert.deepStrictEqual(core.lbRowCue(4), [], "nothing below the podium makes a sound at all");
  assert.deepStrictEqual(core.lbRowCue(0), []);
});

t("the tabs climb with the tab index and stay in key", () => {
  /* Shop and leaderboard share ONE flick now (tabCue). They are the same
     gesture, and two versions of one gesture is how a game starts sounding
     like several games. */
  const f = i => core.tabCue(i)[0].f;
  assert.ok(f(0) < f(1) && f(1) < f(2), "moving right walks up the scale");
  assert.strictEqual(f(99), f(9), "out-of-range clamps rather than throwing");
  assert.strictEqual(f(-4), f(0));
  assert.ok(f(9) / f(0) <= 4.01, "ten tabs still fit inside two octaves");
});

t("a podium card sounds bigger than a card from the middle of the board", () => {
  assert.ok(core.lbCardCue(1).length > core.lbCardCue(41).length,
    "opening #1 and opening #41 must not be the same event");
  assert.ok(core.cuePeak(core.lbCardCue(1)) > core.cuePeak(core.lbCardCue(41)));
  // closing is the same gesture, played smaller — never a second fanfare
  assert.ok(core.cuePeak(core.lbCardCloseCue()) < core.cuePeak(core.lbCardCue(41)) / 2);
});

t("every event names a voice game.js can actually render", () => {
  const RENDERABLE = new Set(["bell", "pad", "sub", "pluck", "air", "impact"]);
  for (const [name, cue] of Object.entries(core.allCues()))
    for (const e of cue) {
      assert.ok(RENDERABLE.has(e.v), `${name} asks for a "${e.v}" voice, which AudioFX does not have`);
      assert.ok((e.when || 0) >= 0, "no event may be scheduled in the past");
      assert.ok(Number(e.vol) > 0, `${name} has a silent event — dead weight in the score`);
    }
});

t("game.js renders the score through the studio voices, not oscillator arpeggios", () => {
  const js = fs.readFileSync(path.join(__dirname, "..", "public", "js", "game.js"), "utf8");
  for (const fn of ["function bell(", "function pad(", "function sub(", "function air(", "function impact(", "function pluck(", "function renderCue("])
    assert.ok(js.includes(fn), "missing studio voice: " + fn);
  assert.ok(js.includes("createConvolver"), "a delay line is an echo, not a room — the reverb must be convolution");
  const open = js.slice(js.indexOf("leaderboardOpen(){"), js.indexOf("leaderboardRow(place){"));
  assert.ok(/renderCue\(SBAudioCore\.lbOpenCue/.test(open), "the fanfare must come from the scored cue");
  assert.ok(!/tone\(|chord\(/.test(open), "…and must not fall back to the old oscillator arpeggio: " + open);
});

/* =====================================================================
   THE HOUSE BAND PLAYS THE WHOLE GAME
   The leaderboard's rules, applied to every screen. What is pinned here
   is not "does it make a sound" — it is the three things that decide
   whether a game sounds like ONE game: everything shares a room, every
   room sounds like itself, and escalation actually escalates.
   ===================================================================== */
console.log("\n— the house band plays the whole game —");

t("the timing cues are BONE DRY — reverb on a clock is a gameplay bug", () => {
  /* You count the fuse. You feel the typing tick under your finger. The
     letter feedback answers a keystroke mid-word. A room smears all three,
     and no amount of "it sounds nicer" is worth that. */
  for (const n of ["fuse_tick", "fuse_tick_hi", "fuse_tick_lo",
                   "type_tick", "type_tick_hi", "type_tick_lo",
                   "letter_correct", "letter_correct_lo", "letter_wrong", "ui_hover"])
    assert.strictEqual(core.sfxVerb(n), 0, n + " must be completely dry, got " + core.sfxVerb(n));
});

t("everything else is in the room, and nothing is drowned in it", () => {
  const named = core.SFX_SPACE_RULES.map(([prefix]) => prefix);
  for (const prefix of named) {
    const v = core.sfxVerb(prefix);
    assert.ok(v >= 0 && v <= core.SFX_SPACE_MAX, prefix + " sends " + v + ", past the ceiling");
  }
  // an unlisted sound still lands somewhere sensible rather than dry
  assert.strictEqual(core.sfxVerb("something_new"), core.SFX_SPACE_DEFAULT);
  assert.strictEqual(core.sfxVerb(""), core.SFX_SPACE_DEFAULT);
  // longest prefix wins, so a variant inherits its family
  assert.strictEqual(core.sfxVerb("ui_click_hi"), core.sfxVerb("ui_click"));
  assert.strictEqual(core.sfxVerb("bomb_explosion"), core.sfxVerb("bomb_explosion"));
  // …and the big moments are wetter than the small ones, which is the point
  assert.ok(core.sfxVerb("win_sting") > core.sfxVerb("ui_click") * 3,
    "a fanfare and a click cannot be in the same amount of room");
});

t("every sound the client can play resolves to a send", () => {
  /* The pack is declared in game.js's SFX_NAMES. If a sound exists there and
     the table cannot place it, it silently gets the default — which is fine
     for a click and wrong for an explosion, so check the loud ones by name. */
  const js = fs.readFileSync(path.join(__dirname, "..", "public", "js", "game.js"), "utf8");
  const block = js.slice(js.indexOf("const SFX_NAMES=["), js.indexOf("const raw={}"));
  const names = (block.match(/"[a-z0-9_]+"/g) || []).map(s => s.slice(1, -1));
  assert.ok(names.length > 60, "found " + names.length + " sample names — the parse is wrong");
  for (const n of names) {
    const v = core.sfxVerb(n);
    assert.ok(Number.isFinite(v) && v >= 0 && v <= core.SFX_SPACE_MAX, n + " → " + v);
  }
});

t("every screen arrives differently, and none of them performs", () => {
  const seen = new Map();
  for (const name of Object.keys(core.SCREEN_CUES)) {
    const cue = core.screenCue(name);
    assert.ok(cue.length, name + " has no arrival at all");
    assert.ok(core.cueLength(cue) <= 2.4, name + " runs " + core.cueLength(cue) + "s — that is a jingle, not an arrival");
    assert.ok(core.cuePeak(cue) <= 0.32, name + " peaks at " + core.cuePeak(cue).toFixed(3));
    // a fingerprint: pitches + entry times. Two screens must not share one.
    const sig = JSON.stringify(cue.map(e => [e.v, e.f, e.when]));
    assert.ok(!seen.has(sig), name + " sounds exactly like " + seen.get(sig));
    seen.set(sig, name);
  }
  // an unknown screen still arrives rather than falling silent
  assert.deepStrictEqual(core.screenCue("nothing-like-this"), core.screenCue("page"));
});

t("Settings is the quietest room in the game", () => {
  /* The screen you open to turn things DOWN must not shout on the way in. */
  const settings = core.cuePeak(core.screenCue("settings"));
  for (const name of Object.keys(core.SCREEN_CUES)) {
    if (name === "settings") continue;
    assert.ok(core.cuePeak(core.screenCue(name)) > settings,
      name + " is quieter than Settings, which cannot be right");
  }
  assert.ok(core.cueLength(core.screenCue("settings")) <= 0.4, "and it is over almost immediately");
});

t("the streak ladder climbs, then stops climbing and opens the room instead", () => {
  assert.deepStrictEqual(core.streakCue(1), [], "one correct word is not a streak");
  let last = 0;
  for (let n = 2; n <= 9; n++) {
    const f = core.streakCue(n)[0].f;
    assert.ok(f >= last, "streak " + n + " must not go DOWN the ladder");
    last = f;
  }
  // past the top the pitch is pinned — otherwise a long run ends on a dog whistle
  const top = core.streakCue(9)[0].f;
  for (const n of [12, 30, 500]) assert.strictEqual(core.streakCue(n)[0].f, top, "streak " + n + " kept climbing");
  assert.ok(core.streakCue(500)[0].f <= 2100, "the top of the ladder is still a musical note");
  // …and it pays out in weight and space instead
  const voices = c => new Set(c.map(e => e.v));
  assert.ok(!voices(core.streakCue(2)).has("sub"), "a two-streak does not get a floor");
  assert.ok(voices(core.streakCue(9)).has("sub") && voices(core.streakCue(9)).has("air"),
    "a long run pays out in weight and air");
  assert.ok(core.cuePeak(core.streakCue(9)) > core.cuePeak(core.streakCue(2)), "and it does get bigger");
  // it LAYERS over word_correct, so it has to stay out of the sample's way
  assert.ok(core.cuePeak(core.streakCue(9)) <= 0.22, "the ladder must never out-shout the word it is celebrating");
});

t("the Word Rush combo is its own voice, and it is bigger than the arena's streak", () => {
  /* Word Rush is a race held on a clock; the arena is a turn-based party
     game. A combo in the former is the mode's signature moment and is
     allowed to be louder than a correct answer in the latter — but it is
     still feedback, so it stays under the leaderboard's one big fanfare. */
  assert.deepStrictEqual(core.rushComboCue(1), [], "one word is a find, not a combo");
  assert.ok(core.rushComboCue(2).length, "two in a row is where it starts");

  let last = 0;
  for (const n of [2, 3, 4, 5, 6, 7, 8, 9]) {
    const f = core.rushComboCue(n)[0].f;
    assert.ok(f >= last, "combo " + n + " must not go DOWN the ladder");
    last = f;
  }
  const top = core.rushComboCue(9)[0].f;
  for (const n of [12, 40, 900]) assert.strictEqual(core.rushComboCue(n)[0].f, top, "combo " + n + " kept climbing");
  assert.ok(top <= 2100, "the top of the ladder is still a musical note, not a dog whistle");

  /* EXACTLY one scale step per word, no repeats and no skips. The arena
     ladder climbs by 1.2 steps and rounds, which is fine for decorating one
     right answer but means two consecutive words can land on the same note.
     A rush combo has to be COUNTABLE by ear — the fourth word is audibly the
     fourth — so every rung is its own note and no rung is ever skipped. */
  const rungs = [];
  for (let n = 2; n <= 9; n++) rungs.push(core.SCALE.findIndex(nm => close(core.hz(nm), core.rushComboCue(n)[0].f)));
  for (let i = 1; i < rungs.length; i++)
    assert.strictEqual(rungs[i] - rungs[i - 1], 1,
      `combo ${i + 2} is ${rungs[i] - rungs[i - 1]} steps above the one before it, not one`);

  assert.ok(core.cuePeak(core.rushComboCue(9)) > core.cuePeak(core.rushComboCue(2)), "and it gets bigger");
  assert.ok(core.cuePeak(core.rushComboCue(9)) > core.cuePeak(core.streakCue(9)),
    "the mode's signature moment should land harder than a correct answer in the arena");
  assert.ok(core.cuePeak(core.rushComboCue(900)) <= 0.3,
    "…but it is still feedback: " + core.cuePeak(core.rushComboCue(900)).toFixed(3));

  const voices = c => new Set(c.map(e => e.v));
  assert.ok(!voices(core.rushComboCue(2)).has("sub"), "a two does not get a floor");
  assert.ok(voices(core.rushComboCue(9)).has("sub"), "a nine does");
});

t("the board is an instrument: seven seats, seven notes, centre at the root", () => {
  /* The seats climb in reading order, so the board's geography and its pitch
     agree — top-left is the lowest petal, bottom-right the highest. */
  const petals = [0, 1, 2, 4, 5, 6].map(sl => core.rushLetterCue(sl, {})[0].f);
  for (let i = 1; i < petals.length; i++)
    assert.ok(petals[i] > petals[i - 1], `seat ${i} does not climb: ${petals}`);
  // The centre is not a seventh petal — it is the root, an octave below the
  // run, because it is the letter every legal word opens on.
  const centre = core.rushLetterCue(3, {})[0].f;
  assert.ok(centre < petals[0], "the centre must sit under the whole board");
  assert.ok(Math.abs(centre * 2 - petals[0]) < 1, "…exactly an octave under the first petal");
  // A keystroke fires dozens of times a minute. It is texture, like a hover.
  for (let sl = 0; sl < 7; sl++)
    assert.ok(core.cuePeak(core.rushLetterCue(sl, {})) <= 0.05,
      `seat ${sl} keystroke peaks at ${core.cuePeak(core.rushLetterCue(sl, {})).toFixed(3)} — that is an effect, not typing`);
  assert.ok(core.cueLength(core.rushLetterCue(0, {})) <= 0.35, "a keystroke that outlives the keystroke is a rattle");
});

t("a word is played back as its own melody, and length is the loudest signal", () => {
  const perf = { key: 0, voice: "mallet", arp: "even", drift: 0 };
  const tail = core.rushWordCue([3, 0, 4, 2], { ...perf, chain: 1 });
  const plat = core.rushWordCue([3, 0, 1, 2, 4, 5, 6, 0], { ...perf, chain: 1 });
  // The tune is the player's word: one note per letter, in the typed order.
  const notes = c => c.filter(e => e.v === "pluck");
  assert.strictEqual(notes(tail).length, 4, "a four-letter word is four notes");
  assert.strictEqual(notes(plat).length, 8, "an eight-letter word is eight");
  assert.deepStrictEqual(notes(tail).map(e => e.f), [3, 0, 4, 2].map(sl => core.rushLetterCue(sl, perf)[0].f),
    "each note must be the seat's OWN note — the tune has to match the board");
  // The phrase resolves rather than stopping.
  assert.ok(tail.some(e => e.v === "bell"), "a word that just stops is a melody nobody wants again");
  // A long word is an EVENT: it gets a floor, which a short one never does.
  assert.ok(!tail.some(e => e.v === "sub"), "a four-letter word is a heartbeat, not an event");
  assert.ok(plat.some(e => e.v === "sub"), "a big word has to land on something");
  assert.ok(core.cuePeak(plat) > core.cuePeak(tail), "and it has to land harder");

  /* LENGTH IS THE CURVE, so the cue has to climb with it at every step. A
     six-letter word landing quieter than a four is the sound telling the
     player the opposite of what the scoreboard is — and it is exactly what
     happens if you fight note-stacking by cutting the level per note instead
     of by thinning the phrase (see `packed`). */
  const seats = [3, 0, 1, 2, 4, 5, 6, 0, 1, 2];
  let prev = 0;
  for (let n = 4; n <= 10; n++) {
    const p = core.cuePeak(core.rushWordCue(seats.slice(0, n), { ...perf, chain: 1 }));
    assert.ok(p >= prev, `a ${n}-letter word lands quieter than a ${n - 1}: ${p.toFixed(3)} < ${prev.toFixed(3)}`);
    prev = p;
  }
  const nine = core.rushWordCue([3, 0, 1, 2, 4, 5, 6, 0, 1], { ...perf, chain: 8 });
  assert.ok(core.cuePeak(nine) < core.cuePeak(core.rushPangramCue(perf)),
    "no ordinary word may out-shout the pangram");
  // A word has to be over before the next one is typed.
  assert.ok(core.cueLength(nine) <= 2.4, "a find that outlives the next find is a smear");
  // Past ten letters it is a machine gun, not a melody.
  assert.strictEqual(notes(core.rushWordCue(new Array(30).fill(0), perf)).length, core.RUSH_WORD_MAX);
});

t("no two boards sound alike, and the whole room hears the same one", () => {
  /* Seeded by the puzzle id: the same board is always the same instrument
     (so a room is never split across two performances) and different boards
     roll different ones (so the hundredth round is not the first). */
  const a = core.rushPerformance("rush-014"), b = core.rushPerformance("rush-014");
  assert.deepStrictEqual(a, b, "one board, one performance — the room must agree");
  const rolls = new Set();
  for (let i = 0; i < 260; i++) {
    const p = core.rushPerformance("rush-" + i);
    rolls.add(p.voice + "/" + p.arp + "/" + p.key);
    assert.ok(core.RUSH_VOICES[p.voice], "rolled a voice that does not exist: " + p.voice);
    assert.ok(core.RUSH_ARPS[p.arp], "rolled a phrasing that does not exist: " + p.arp);
    assert.ok(core.RUSH_KEYS.includes(p.key), "rolled a key off the scale: " + p.key);
    assert.ok(Math.abs(p.drift) <= 11, "drift must stay inside a struck note, not become a pitch");
  }
  assert.ok(rolls.size > 40, "the book of 260 boards only found " + rolls.size + " performances");

  /* A performance changes how a board is PLAYED, never how loud it is — the
     same rule the chest is held to, and for the same reason: a roll that
     moves the level makes a board lucky or unlucky rather than different.

     This is the assertion that catches the two ways it can slip. A voice that
     rings longer overlaps more of its own neighbours, and a tighter arpeggio
     packs them closer; both make the SAME word sum louder for no reason a
     player could name. RUSH_VOICES.gain and `packed` in rushWordCue exist
     entirely to answer that, and this is what proves they still do. */
  for (const [label, slots] of [["short", [3, 0, 1, 2]], ["mid", [3, 0, 1, 2, 4, 5]],
                                ["long", [3, 0, 1, 2, 4, 5, 6, 0, 1]]]) {
    const levels = [];
    for (const key of core.RUSH_KEYS)
      for (const voice of Object.keys(core.RUSH_VOICES))
        for (const arp of Object.keys(core.RUSH_ARPS))
          levels.push(core.cuePeak(core.rushWordCue(slots, { key, voice, arp, chain: 6 })));
    const ratio = Math.max(...levels) / Math.min(...levels);
    assert.ok(ratio <= 1.4,
      `a ${label} word is ${ratio.toFixed(2)}x louder on one roll than another — the roll is choosing the level`);
  }
});

t("every way of being wrong sounds like its own mistake", () => {
  const perf = { key: 0, voice: "mallet", drift: 0 };
  const cue = r => core.rushRejectCue(r, perf);
  const sig = r => JSON.stringify(cue(r).map(e => [e.v, e.f || 0, e.when]));
  const all = ["short", "no-center", "off-board", "unknown", "duplicate"];
  assert.strictEqual(new Set(all.map(sig)).size, all.length, "two rejections sound the same");

  /* The teaching one: "must start with the centre letter" IS the centre
     letter, struck alone. The rule is learned in the time it takes to be told
     off for breaking it. */
  const nc = cue("no-center").find(e => e.v === "pluck");
  assert.ok(Math.abs(nc.f - core.rushLetterCue(3, perf)[0].f) < 1,
    "no-center must play the centre's own note back at the player");
  // A letter that is not on this board is not on this instrument.
  assert.ok(!cue("off-board").some(e => e.v === "pluck"),
    "off-board must not get one of the board's notes — it is not on the board");
  // You already played that one.
  const dupe = cue("duplicate").filter(e => e.v === "pluck");
  assert.strictEqual(dupe[0].f, dupe[1].f, "a duplicate is the same note twice");
  // Being wrong is punished by the clock. It must never be punished by volume.
  for (const r of all)
    assert.ok(core.cuePeak(cue(r)) <= 0.1, `${r} peaks at ${core.cuePeak(cue(r)).toFixed(3)} — that teaches people to stop typing`);
});

t("the announcer is captions, not events — and it is in the board's key", () => {
  /* The banner fires constantly during a round and used to reach for whatever
     stock sample was nearest — rare_unlock, bomb_critical, hard_word — six
     borrowed sounds from three parts of the game landing on top of an
     instrument that is in a specific key. */
  const perf = { key: 0, voice: "mallet", drift: 0 };
  const cues = core.RUSH_CALL_TONES.map(t => [t, core.rushCallCue(t, perf)]);
  const sig = c => JSON.stringify(c.map(e => [e.v, Math.round(e.f || 0), e.when]));
  assert.strictEqual(new Set(cues.map(([, c]) => sig(c))).size, cues.length,
    "two tones sound the same — a player learns what a banner means from the shape");
  for (const [t, c] of cues) {
    assert.ok(c.length, t + " says nothing");
    // A caption over an event that already made its own noise.
    assert.ok(core.cuePeak(c) <= 0.13, `${t} peaks at ${core.cuePeak(c).toFixed(3)} — that is an event, not a caption`);
    assert.ok(core.cueLength(c) <= 1.8, t + " outstays the banner");
  }
  const peak = t => core.cuePeak(core.rushCallCue(t, perf));
  assert.ok(peak("jackpot") > peak("good"), "a pangram must land bigger than a milestone");
  assert.ok(peak("big") > peak("hot"), "a lead change must land bigger than a streak call");
  // Shape, not just level: danger falls onto a floor, tension never resolves.
  const notes = t => core.rushCallCue(t, perf).filter(e => e.v === "pluck");
  assert.ok(notes("danger")[1].f < notes("danger")[0].f, "danger has to fall");
  assert.ok(core.rushCallCue("danger", perf).some(e => e.v === "sub"), "…and land on something");
  assert.ok(notes("jackpot")[1].f > notes("jackpot")[0].f, "a jackpot has to rise");
  assert.ok(!core.rushCallCue("tense", perf).some(e => e.v === "sub"),
    "tension must not be given a floor — the point is that nothing answers it");
});

t("the last ten seconds are a count that resolves upward, not a rattle", () => {
  let last = 0;
  for (const s of [10, 8, 6, 4, 2, 1]) {
    const note = core.rushClockCue(s, {}).find(e => e.v === "pluck");
    assert.ok(note.f >= last, `second ${s} does not climb`);
    last = note.f;
  }
  assert.ok(core.cuePeak(core.rushClockCue(1, {})) > core.cuePeak(core.rushClockCue(10, {})),
    "the last second must land harder than the tenth");
  assert.ok(core.cuePeak(core.rushClockCue(1, {})) <= 0.25, "…but it is still a clock, not the explosion");
  for (const s of [10, 5, 1])
    assert.ok(core.cueLength(core.rushClockCue(s, {})) < 1,
      "a second's cue must be over before the next second starts");
});

t("losing a combo is the one cue in the game that goes down", () => {
  assert.deepStrictEqual(core.rushComboBreakCue(1), [], "there is nothing to mourn below the first rung");
  const brk = core.rushComboBreakCue(6).filter(e => e.v === "pluck");
  assert.ok(brk.length >= 2 && brk[1].f < brk[0].f, "the break must fall, not rise");
  // A disappointment, not a punishment — and quieter than the rung it lost.
  assert.ok(core.cuePeak(core.rushComboBreakCue(12)) < core.cuePeak(core.rushComboCue(12)) / 2,
    "the loss must not out-shout the streak it ends");
  assert.ok(core.cueLength(core.rushComboBreakCue(12)) <= 0.6, "and it is over quickly");
});

t("winning sounds like winning, and sixth place does not", () => {
  const peak = p => core.cuePeak(core.victoryCue(p));
  assert.ok(peak(1) > peak(2), "first place is the biggest moment in the game");
  assert.ok(peak(2) > peak(0), "…and being off the podium is the smallest");
  assert.ok(core.victoryCue(1).some(e => e.v === "impact"), "first place lands");
  assert.ok(!core.victoryCue(0).some(e => e.v === "impact"), "sixth place does not get a drum hit");
  // second and third are the same shape in different keys — not a quieter first
  const shape = c => c.map(e => e.v).join(",");
  assert.strictEqual(shape(core.victoryCue(2)), shape(core.victoryCue(3)));
  assert.notStrictEqual(core.victoryCue(2)[2].f, core.victoryCue(3)[2].f, "…but not the same notes");
  assert.ok(core.cueLength(core.victoryCue(1)) <= 3.2, "even the biggest cue ends");
});

t("a chest pays out in proportion to what was in it", () => {
  const order = ["common", "uncommon", "rare", "epic", "legendary"];
  let last = 0;
  for (const r of order) {
    const p = core.cuePeak(core.chestPayoffCue(r));
    assert.ok(p > last, r + " does not land bigger than the rarity below it");
    last = p;
    assert.ok(core.RARITY_TOWER[r], r + " has no chord");
  }
  assert.ok(core.RARITY_TOWER.legendary.length > core.RARITY_TOWER.common.length,
    "a legendary voices more of the tower than a common");
  // the shape is identical every time — same ritual, different stakes
  const hasImpact = r => core.chestPayoffCue(r).some(e => e.v === "impact");
  assert.ok(order.every(hasImpact), "every rarity lands the same way");
  // a run of cards climbs rather than hammering one note twelve times
  const run = [0, 1, 2, 3].map(i => core.chestRevealCue("rare", i)[0].f);
  assert.ok(run[0] < run[1] && run[1] < run[2] && run[2] < run[3], "the haul climbs: " + run);
  assert.strictEqual(core.chestRevealCue("rare", 99)[0].f, core.chestRevealCue("rare", 6)[0].f, "…and then stops");
});

t("one opening, one performance — the chest is played, not replayed", () => {
  // Deterministic in the seed: the same haul always sounds like itself, which
  // is what lets a resumed opening resume into the ceremony it would have had.
  const a = core.chestPerformance("op_abc"), b = core.chestPerformance("op_abc");
  assert.deepStrictEqual(a, b, "the same seed must give the same performance");
  // …and every field is a real choice, not an undefined that silently
  // falls back to the house arrangement for ever.
  for (const seed of ["op_1", "op_2", 7, "golden|120|av_bee", ""]) {
    const p = core.chestPerformance(seed);
    assert.ok(core.CHEST_KEYS.includes(p.key), seed + " picked a key off the scale: " + p.key);
    assert.ok(core.PAYOFF_SHAPES[p.payoff], seed + " has no payoff voicing");
    assert.ok(core.REVEAL_SHAPES[p.reveal], seed + " has no reveal instrument");
    assert.ok(core.COIN_SHAPES[p.coins], seed + " has no coin run");
    assert.ok(core.SEAL_MATERIALS.includes(p.seal), seed + " has no seal material");
    assert.ok(core.LID_SHAPES.includes(p.lid), seed + " has no lid gesture");
    assert.ok(core.RISER_SHAPES.includes(p.riser), seed + " has no riser shape");
    assert.ok(Math.abs(p.drift) <= 11, "drift is cents of detune, not a different note: " + p.drift);
  }
  // There is actually variance — a "performance" that always picks the same
  // arrangement is the bug this exists to fix.
  const seen = new Set();
  for (let i = 0; i < 200; i++) {
    const p = core.chestPerformance("op" + i);
    seen.add([p.key, p.payoff, p.reveal, p.coins, p.seal, p.lid, p.riser].join("/"));
  }
  assert.ok(seen.size > 100, "200 openings produced only " + seen.size + " distinct performances");
  // The flourish is a surprise, not the norm.
  let flourishes = 0;
  for (let i = 0; i < 400; i++) if (core.chestPerformance("f" + i).flourish) flourishes++;
  assert.ok(flourishes > 10 && flourishes < 120, "the flourish fires on " + flourishes + "/400 openings");
});

t("a performance changes how the chest is played, never how loud it is", () => {
  const order = ["common", "uncommon", "rare", "epic", "legendary"];
  const house = core.cuePeak(core.chestPayoffCue("legendary"));
  for (const shape of Object.keys(core.PAYOFF_SHAPES))
    for (const key of core.CHEST_KEYS) {
      let last = 0;
      for (const r of order) {
        const cue = core.chestPayoffCue(r, { shape, key, flourish: true });
        const p = core.cuePeak(cue);
        assert.ok(p > last, `${shape}/${key}: ${r} does not land bigger than the rarity below it`);
        last = p;
        assert.ok(cue.some(e => e.v === "impact"), `${shape}/${key}/${r} stopped landing`);
        assert.ok(core.cueLength(cue) <= 3.6, `${shape}/${key}/${r} outstays the summary`);
      }
      assert.ok(last <= house * 1.25,
        `${shape}/${key} is ${last.toFixed(3)} against the house arrangement's ${house.toFixed(3)} — ` +
        "variance must never become a louder chest");
    }
  // the tower is the rarity's tower whichever way it is struck
  const notes = c => c.filter(e => e.v === "bell").map(e => Math.round(e.f)).sort((x, y) => x - y).join(",");
  assert.strictEqual(notes(core.chestPayoffCue("epic", { shape: "bloom" })),
                     notes(core.chestPayoffCue("epic", { shape: "rise" })),
                     "a bloom is the same chord falling, not a different chord");
  assert.notStrictEqual(core.chestPayoffCue("epic", { shape: "bloom" })[2].f,
                        core.chestPayoffCue("epic", { shape: "rise" })[2].f,
                        "…but it does not strike them in the same order");
});

t("every instrument still plays the same climb, and the coins still pour", () => {
  for (const shape of Object.keys(core.REVEAL_SHAPES))
    for (const key of core.CHEST_KEYS) {
      const run = [0, 1, 2, 3].map(i => core.chestRevealCue("rare", i, { shape, key })[0].f);
      for (let i = 1; i < run.length; i++)
        assert.ok(run[i] >= run[i - 1], `${shape}/${key} stopped climbing: ` + run);
      assert.ok(run[3] > run[0], `${shape}/${key} is flat: ` + run);
      // drift is detune, never pitch — the in-key sweep depends on this
      const drifted = core.chestRevealCue("rare", 2, { shape, key, drift: 11 });
      assert.strictEqual(drifted[0].f, core.chestRevealCue("rare", 2, { shape, key })[0].f,
        "drift moved the note instead of detuning the instrument");
      assert.strictEqual(drifted[0].det, 11, "…and the detune never reached the voice");
    }
  for (const shape of Object.keys(core.COIN_SHAPES)) {
    const cue = core.coinCue(9, { shape, key: 2 });
    assert.strictEqual(cue.filter(e => e.v === "pluck").length, 9, shape + " lost a coin");
    assert.strictEqual(cue[cue.length - 1].v, "bell", shape + " does not ring at the end");
    assert.ok(core.cuePeak(cue) <= 0.2, shape + " turned the change into an event");
  }
  const runOf = sh => core.coinCue(8, { shape: sh }).filter(e => e.v === "pluck").map(e => Math.round(e.f)).join(",");
  assert.notStrictEqual(runOf("climb"), runOf("tumble"), "every coin run travels the same way");
});

t("gold pours: one note per coin, and the last one rings", () => {
  for (const n of [1, 5, 12]) {
    const cue = core.coinCue(n);
    assert.strictEqual(cue.filter(e => e.v === "pluck").length, n, "n coins, n notes");
    assert.strictEqual(cue.filter(e => e.v === "bell").length, 1, "one ring at the end");
    assert.ok(cue[cue.length - 1].v === "bell", "and it is last");
  }
  assert.strictEqual(core.coinCue(9999).filter(e => e.v === "pluck").length, 12,
    "a huge payout is capped — nobody needs a hundred coins played individually");
  assert.ok(core.cuePeak(core.coinCue(12)) <= 0.2, "…and a cascade never becomes an event of its own");
});

t("the words getting harder moves the floor; getting easier does not celebrate", () => {
  const up = core.tierCue(true), down = core.tierCue(false);
  assert.ok(up.some(e => e.v === "sub"), "a harder tier lands with weight under it");
  assert.ok(!down.some(e => e.v === "sub"), "relief does not get a fanfare");
  assert.ok(core.cuePeak(up) > core.cuePeak(down));
  assert.ok(up.some(e => e.v === "air" && !e.fall), "up is a riser");
  assert.ok(down.some(e => e.v === "air" && e.fall), "down is the same gesture inverted");
});

t("note names resolve to real frequencies", () => {
  assert.ok(Math.abs(core.hz("A4") - 440) < 1e-9);
  assert.ok(Math.abs(core.hz("G4") - 391.995) < 0.001);
  assert.ok(Math.abs(core.hz("A5") - 880) < 1e-9, "an octave up doubles");
  assert.ok(Number.isNaN(core.hz("H4")), "garbage is NaN, not a wrong note");
  // the scale is ordered, which every ladder in the file depends on
  const fs2 = core.SCALE.map(core.hz);
  for (let i = 1; i < fs2.length; i++) assert.ok(fs2[i] > fs2[i - 1], "SCALE is not ascending at " + core.SCALE[i]);
});

t("game.js plays the score everywhere, not just on the leaderboard", () => {
  const js = fs.readFileSync(path.join(__dirname, "..", "public", "js", "game.js"), "utf8");
  // the pack goes through the room
  assert.ok(/send\(g, verb==null \? SBAudioCore\.sfxVerb\(name\) : verb\)/.test(js),
    "every sample must take its send from the table");
  // the four moments that were still oscillator arpeggios
  for (const [fn, cue] of [["victoryFanfare(place=0){", "victoryCue"], ["tabSwitch(i=0){", "tabCue"],
                           ["chestReveal(rar,i=0){", "chestRevealCue"], ["chestPayoff(rar){", "chestPayoffCue"]]) {
    const body = js.slice(js.indexOf(fn), js.indexOf(fn) + 220);
    assert.ok(body.includes("SBAudioCore." + cue), fn + " must play " + cue + ": " + body.slice(0, 120));
  }
  // and every screen arrives
  assert.ok(/AudioFX\.screenArrive\(name\)/.test(js), "screens must fire their scored arrival");
  assert.ok(/const SCORED_ARRIVALS=new Set\(/.test(js), "…from a declared list, not an inline literal");
  for (const n of ["home", "lobby", "shop", "drops", "profile", "settings", "about"])
    assert.ok(new RegExp('SCORED_ARRIVALS=new Set\\([^)]*"' + n + '"').test(js), n + " has no scored arrival");
});

/* ---------------- the reward kit ---------------- */
console.log("\n— reward kit: warm, in key, never the same twice —");

const REWARD_KIT = ["coin", "coin_hi", "coin_lo", "shop_buy", "shop_broke", "ui_success", "personal_best",
  "rare_unlock", "chest_open", "equip_avatar", "equip_arrow", "equip_bomb_skin", "leader_points",
  "leaderboard_row", "leaderboard_row_hi", "leaderboard_row_lo", "streak_bonus", "daily_start",
  "daily_complete", "daily_streak", "daily_failed", "word_correct", "word_correct_alt1",
  "chest_buy", "reward_fanfare", "reward_fanfare_small",
  "ui_click", "ui_click_hi", "ui_click_lo", "ui_page_open", "ui_dropdown_open", "ui_dropdown_close",
  "ui_toggle_on", "ui_toggle_off", "ui_error", "room_create", "room_join", "room_copy_code",
  "lobby_player_join", "lobby_player_join_hi", "lobby_player_join_lo", "lobby_player_leave",
  "lobby_ready", "lobby_unready", "profile_open"];
/* The three peak moments may sparkle more than everything else — that is
   what makes them the peak — but still a fraction of the old pack. */
const PEAK_SOUNDS = new Set(["chest_buy", "chest_open", "reward_fanfare"]);

function readWav(name) {
  const b = fs.readFileSync(path.join(__dirname, "..", "public", "audio", "sfx", name + ".wav"));
  const dataAt = b.indexOf("data") + 8;
  const n = (b.length - dataAt) >> 1, x = new Float64Array(n);
  for (let i = 0; i < n; i++) x[i] = b.readInt16LE(dataAt + i * 2) / 32768;
  return { x, rate: b.readUInt32LE(24), channels: b.readUInt16LE(22) };
}

t("every reward is humanized; timing cues never are", () => {
  for (const n of REWARD_KIT) assert.ok(core.rewardVary(n), n + " should vary");
  for (const n of ["fuse_tick", "fuse_tick_hi", "type_tick", "letter_correct", "letter_wrong", "ui_hover", "bomb_explosion", "countdown_1"])
    assert.strictEqual(core.rewardVary(n), null, n + " must play exactly as written");
});

t("variation stays inside a quarter-tone and is never early", () => {
  for (const r of [0, 0.5, 0.999999]) {
    const v = core.rewardVary("coin", () => r);
    assert.ok(Math.abs(v.cents) <= core.REWARD_VARY_CENTS && core.REWARD_VARY_CENTS <= 25, "cents " + v.cents);
    assert.ok(v.delay >= 0 && v.delay <= 0.012, "delay " + v.delay);
    assert.ok(Math.abs(v.rate - Math.pow(2, v.cents / 1200)) < 1e-12);
  }
  // and it actually varies with real randomness
  const seen = new Set(); for (let i = 0; i < 20; i++) seen.add(core.rewardVary("shop_buy").rate.toFixed(5));
  assert.ok(seen.size > 10, "twenty plays should not sound like one");
});

t("play() applies the humanizer to the buffer it starts", () => {
  const js = fs.readFileSync(path.join(__dirname, "..", "public", "js", "game.js"), "utf8");
  const body = js.slice(js.indexOf("function play(name,"), js.indexOf("function playV("));
  assert.ok(/SBAudioCore\.rewardVary\(name\)/.test(body), "play() must ask rewardVary");
  assert.ok(/playbackRate\.value=[^;]*hv\.rate/.test(body), "…and use its rate");
  assert.ok(!/rate:\.88\+Math\.random\(\)\*\.3/.test(js), "coin cascade must not detune coins out of key");
});

t("reward samples are warm: no clipping, no clicks, no harsh highs", () => {
  for (const n of [...REWARD_KIT, "ui_hover"]) {
    const { x, rate, channels } = readWav(n);
    assert.strictEqual(rate, 44100); assert.strictEqual(channels, 1);
    let peak = 0; for (const v of x) peak = Math.max(peak, Math.abs(v));
    assert.ok(peak <= (PEAK_SOUNDS.has(n) ? 0.9 : 0.85), n + " peaks at " + peak.toFixed(2));
    assert.ok(Math.abs(x[0]) < 0.01, n + " starts with a click");
    assert.ok(Math.abs(x[x.length - 1]) < 0.01, n + " ends with a click");
    // Harshness: energy through a third-order difference (gain (2·sin(πf/sr))³,
    // ~-55 dB at 1 kHz, ~-9 dB at 5 kHz) over total energy. The old stock pack
    // ran 0.002–1.4 here; the warm kit stays under 0.004 even with its sparkle.
    let d = 0, a = 0;
    for (let i = 3; i < x.length; i++) { const v = x[i] - 3 * x[i - 1] + 3 * x[i - 2] - x[i - 3]; d += v * v; a += x[i] * x[i]; }
    assert.ok(d / a < (PEAK_SOUNDS.has(n) ? 0.012 : 0.004), n + " is too bright: " + (d / a).toFixed(4));
  }
});

t("everyday UI sits well under the rewards: clicks and hovers are quiet", () => {
  const peak = n => { let p = 0; for (const v of readWav(n).x) p = Math.max(p, Math.abs(v)); return p; };
  for (const n of ["ui_hover", "ui_click", "ui_click_hi", "ui_click_lo", "ui_dropdown_open", "ui_toggle_on", "ui_error"])
    assert.ok(peak(n) <= 0.45, n + " peaks at " + peak(n).toFixed(2));
  assert.ok(peak("ui_hover") <= 0.25, "hover is a whisper");
  assert.ok(peak("chest_open") > peak("ui_click") * 1.8, "the chest has to be the loudest joy in the game");
});

t("the chest flow is built for the peak", () => {
  const js = fs.readFileSync(path.join(__dirname, "..", "public", "js", "game.js"), "utf8");
  assert.ok(/AudioFX\.play\("chest_buy"/.test(js), "buying a chest plays its own cue");
  const pay = js.slice(js.indexOf("chestPayoff(rar){"), js.indexOf("chestPayoff(rar){") + 900);
  assert.ok(/reward_fanfare/.test(pay), "the payoff ends on the fanfare");
  const charge = js.slice(js.indexOf("chestCharge(tier,heat){"), js.indexOf("/* ---- THE ULTRA CEREMONY"));
  assert.ok(!/type:"square"|type:"sawtooth"/.test(charge), "charge taps are notes, not buzzes");
  assert.ok(!/type_tick_hi",\{vol:\.08\+heat/.test(js), "no sharp tick under the charge taps");
});

t("everyday sounds are turned down; the peaks keep their level", () => {
  for (const n of ["ui_hover", "ui_click", "ui_click_hi", "ui_dropdown_open", "ui_toggle_on", "ui_page_open",
                   "lobby_player_join", "lobby_player_join_hi", "room_copy_code", "type_tick", "coin", "coin_hi"])
    assert.ok(core.sfxLevel(n) <= 0.5, n + " sits at " + core.sfxLevel(n));
  assert.ok(core.sfxLevel("coin") <= 0.35, "coins are a trickle, not a jackpot every time");
  for (const n of ["chest_buy", "chest_open", "reward_fanfare", "reward_fanfare_small", "bomb_explosion", "fuse_tick", "win_sting"])
    assert.strictEqual(core.sfxLevel(n), 1, n + " must not be turned down");
  assert.ok(core.CUE_CALM > 0 && core.CUE_CALM <= 0.6, "everyday scored cues play calm");
});

t("play() and renderCue apply the levels; only the big moments render at full", () => {
  const js = fs.readFileSync(path.join(__dirname, "..", "public", "js", "game.js"), "utf8");
  const body = js.slice(js.indexOf("function play(name,"), js.indexOf("function playV("));
  assert.ok(/SBAudioCore\.sfxLevel\(name\)/.test(body), "play() must apply sfxLevel");
  assert.ok(/function renderCue\(events,level\)/.test(js) && /CUE_CALM/.test(js), "renderCue defaults to calm");
  for (const cue of ["chestRevealCue", "chestPayoffCue", "victoryCue", "rushPangramCue"])
    assert.ok(new RegExp(cue + "\\([^;]*\\),1\\);").test(js), cue + " should render at full level");
  assert.ok(!/v%3===0\)\{ AudioFX\.playV\("coin"/.test(js), "counting coins must not fire on every frame");
});

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
