#!/usr/bin/env python3
"""
SPELLBOMB — the sound pack, cut from cv's own recordings.

    python3 scripts/build-cv-sfx.py                 # rewrites public/audio/sfx/
    python3 scripts/build-cv-sfx.py --out DIR       # audition somewhere else
    python3 scripts/build-cv-sfx.py --only coin,ui  # just names with these prefixes

Every sample starts as a slice of audio-src/cv-sounds-preview.mp3 (CLIPS below
says where each recording sits). Nothing here is an oscillator: melodies are
the bell recording resampled to the note, whooshes are the whoosh recordings,
hits are the hit recordings. What this script adds is editing:

  * TAKES. Anything heard often has several takes (name, name_2, name_3 ...)
    cut from different recordings or at different speeds. AudioFX never plays
    the same take twice in a row.
  * SOFT EDGES. Each slice is rolled off at the top (`lp`) and faded at both
    ends, so nothing clicks and nothing hisses.
  * ONE KEY. Bell notes stay in the game's G-major pentatonic, so any two
    sounds that overlap agree with each other and with the music.
  * ONE LOUDNESS SCALE. `loud` is how loud a sound should be IN THE GAME: the
    A-weighted level of its loudest 50 ms, which is how loud the ear finds it
    rather than how big the waveform is. CALLED says how far down the game
    turns each family when it plays it, and the file is made up by that much.

Needs numpy and ffmpeg. Deterministic: no random numbers.
"""
import argparse
import os
import subprocess
import wave
from concurrent.futures import ThreadPoolExecutor

import numpy as np

SR = 44100
HERE = os.path.dirname(os.path.abspath(__file__))
SOURCE = os.path.join(HERE, "..", "audio-src", "cv-sounds-preview.mp3")

# Where each recording sits in the source, in seconds, from its audible onset.
CLIPS = {
    "boom": (0.384, 1.13),        # short, round explosion
    "beep": (1.594, 1.712),       # one pulse of the digital alarm (C6)
    "drop": (5.03, 6.74),         # a swell into a long low drop
    "latch": (7.325, 7.44),       # a small metal latch ...
    "latch2": (7.465, 7.56),      # ... and the pin after it
    "hit1": (9.02, 9.70), "hit2": (10.42, 11.08), "hit3": (11.82, 12.45),
    "hit4": (14.62, 15.24), "hit5": (19.82, 20.37),   # the same handling hit, five speeds
    "clink": (13.20, 13.68),      # metal on metal
    "moves": (16.28, 18.98),      # a run of handling moves
    "blast": (21.235, 26.95),     # the big explosion
    "bell": (28.03, 29.17),       # a pure bell, C5
    "rubble": (31.00, 33.58),     # debris settling
    "steam": (34.39, 35.12),      # pressure escaping
    "radio": (36.89, 38.20),      # radio chatter, then the squelch
    "shock": (39.42, 43.90),      # a stun blast with a long tail
    "swell": (44.85, 47.40),      # a deep whoosh, peak at 1.05 s
    "rise": (48.90, 50.95),       # a riser that lands at 0.78 s
    "heart": (51.59, 52.35),      # one heartbeat, lub-dub
    "air": (55.67, 56.19),        # a light whoosh
    "tick": (56.803, 56.90),      # a tiny tick
}
BELL_HZ = 523.25
NOTES = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}


def hz(n):
    return 440.0 * 2 ** ((NOTES[n[0]] + 12 * (int(n[1]) + 1) - 69) / 12)


# ------------------------------------------------------------------ editing
def shelf(x, lo=None, hi=None, order=2):
    """Zero-phase high-pass at `lo`, low-pass at `hi`."""
    n, m = len(x), 1 << int(np.ceil(np.log2(len(x) * 2)))
    X, f = np.fft.rfft(x, m), np.fft.rfftfreq(m, 1 / SR)
    if lo:
        X *= np.sqrt((f / lo) ** (2 * order) / (1 + (f / lo) ** (2 * order)))
    if hi:
        X *= 1 / np.sqrt(1 + (f / hi) ** (2 * order))
    return np.fft.irfft(X)[:n]


def speed(x, rate):
    """Varispeed, like a tape: pitch and length move together."""
    if rate > 1:
        x = shelf(x, hi=0.42 * SR / rate, order=6)
    return np.interp(np.arange(0, len(x) - 1, rate), np.arange(len(x)), x)


def fade(x, a=0.002, r=0.03):
    x = x.copy()
    a, r = min(len(x), max(1, int(a * SR))), min(len(x), max(1, int(r * SR)))
    x[:a] *= 0.5 - 0.5 * np.cos(np.pi * np.arange(a) / a)
    x[-r:] *= 0.5 + 0.5 * np.cos(np.pi * np.arange(1, r + 1) / r)
    return x


def load():
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", SOURCE, "-f", "f32le", "-ac", "1", "-ar", str(SR), "-"],
                         check=True, capture_output=True).stdout
    x = np.frombuffer(raw, np.float32).astype(np.float64)
    out = {}
    for k, (a, b) in CLIPS.items():
        c = x[int(a * SR):int(b * SR)]
        out[k] = c / np.abs(c).max()
    # The bell recording has a little room rumble under it; at coin pitch that would thud.
    out["bell"] = shelf(out["bell"], lo=260, hi=5200, order=3)
    # Only the front of the squelchy alarm harmonics is unpleasant: keep the note, round it off.
    out["beep"] = shelf(out["beep"], lo=300, hi=1500, order=2)
    # The stun blast rings at 1.6 kHz like tinnitus. Take the ringing out, keep the weight.
    out["shock"] = shelf(out["shock"], hi=1100, order=3)
    return out


SRC = {}


def cut(name, a=0.0, dur=None, rate=1.0, lp=None, hp=None, vol=1.0, att=0.002, rel=0.04, rev=False):
    """A slice of a recording: `a` and `dur` are source seconds, before the speed change."""
    c = SRC[name]
    i = int(a * SR)
    c = c[i:i + int(dur * SR)] if dur else c[i:]
    if rev:
        c = c[::-1]
    c = speed(c, rate)
    if lp or hp:
        c = shelf(c, lo=hp, hi=lp)
    c = fade(c, att, rel)
    return vol * c / max(1e-9, np.abs(c).max())


# Typical playback gain (the call's `vol` x SBAudioCore.sfxLevel), by longest prefix.
CALLED = {
    "ui_click": .10, "ui_hover": .09, "ui_dropdown": .09, "ui_toggle": .09, "ui_page_open": .08, "ui_error": .15,
    "ui_success": .14, "travel": .30, "room_": .13, "lobby_": .11, "profile_open": .13, "countdown_": .30,
    "game_start": .38, "type_tick": .08, "letter_": .16, "word_incoming": .16, "word_ping": .20, "word_repeat": .10,
    "word_correct": .24, "word_failed": .42, "bomb_pass": .24, "bomb_catch": .30, "turn_change": .25, "pass_": .30,
    "fuse_tick": .55, "heartbeat": .35, "bomb_half": .30, "bomb_low": .24, "bomb_critical": .26, "bomb_final": .33,
    "bomb_explosion": .55, "post_boom_pop": .30, "player_": .30, "difficulty_": .26, "new_round": .28, "hard_word": .30,
    "boss_word": .40, "final_two": .40, "sudden_death": .40, "win_sting": .40, "lose_sting": .26, "round_over": .35,
    "game_over": .40, "leaderboard_row": .12, "coin": .05, "leader_points": .15, "personal_best": .25,
    "streak_bonus": .17, "equip_": .15, "shop_buy": .25, "shop_broke": .16, "rare_unlock": .38, "chest_": .48,
    "reward_fanfare": .48, "reward_fanfare_small": .34, "daily_": .15,
}
TRIM = -6      # dB, the whole pack at once


def file_level(name, loud):
    k = max((p for p in CALLED if name.startswith(p)), key=len)
    return loud + TRIM - 20 * np.log10(CALLED[k])


def note(n, dur=0.9, vol=1.0, lp=None, att=0.002):
    """The bell recording, played at a pitch and damped like a hand on the metal."""
    c = speed(SRC["bell"], hz(n) / BELL_HZ)[:int(dur * SR)]
    c = c * np.exp(-np.arange(len(c)) / SR / (dur * 0.42))
    if lp:
        c = shelf(c, hi=lp)
    return vol * fade(c, att, min(0.12, dur * 0.3))


def chime(ns, gap=0.0, dur=0.9, vol=1.0, last=None):
    return [(i * gap, note(n, (last or dur) if i == len(ns) - 1 else dur, vol * (1 - 0.05 * i))) for i, n in enumerate(ns)]


def mix(*parts):
    """parts: (seconds, audio) pairs, or lists of them."""
    flat = []
    for p in parts:
        flat += p if isinstance(p, list) else [p]
    x = np.zeros(max(int(t * SR) + len(c) for t, c in flat))
    for t, c in flat:
        x[int(t * SR):int(t * SR) + len(c)] += c
    return x


def sustain(name, a, loop, cross, lp=None):
    """An instrument AudioFX can hold for as long as a score asks: the attack as
    recorded, its natural decay levelled out, then a seamless loop. `a` is where
    the loop starts and `loop` how long it is, in seconds; the engine loops the
    same points (INST in game.js)."""
    c = SRC[name]
    i, n, k = int(round(a * SR)), int(round(loop * SR)), int(cross * SR)
    c = shelf(c, hi=lp) if lp else c
    w = int(0.03 * SR)
    level = np.sqrt(np.convolve(c ** 2, np.ones(w) / w, "same"))
    level[:np.argmax(level)] = level.max()                 # leave the strike alone
    y = (c / np.maximum(level, level.max() * 0.02))[:i + n]
    f = np.arange(k) / k                                   # the end of the loop turns into the run-up to its start
    y[-k:] = y[-k:] * np.cos(f * np.pi / 2) ** 2 + y[i - k:i] * np.sin(f * np.pi / 2) ** 2
    y = np.concatenate([y, y[i:i + int(0.05 * SR)]])       # a little past the seam, for the resampler
    return y / np.abs(y).max()


def a_level(x):
    """dB of the loudest 50 ms after A-weighting."""
    n = 1 << int(np.ceil(np.log2(len(x) + SR // 10)))
    f = np.fft.rfftfreq(n, 1 / SR) + 1e-6
    w = 1.2589 * 12194**2 * f**4 / ((f**2 + 20.6**2) * np.sqrt((f**2 + 107.7**2) * (f**2 + 737.9**2)) * (f**2 + 12194**2))
    y = np.fft.irfft(np.fft.rfft(x, n) * w, n) ** 2
    k = int(0.05 * SR)
    return 10 * np.log10(np.convolve(y, np.ones(k) / k).max() + 1e-12)


def master(x, loud, peak=0.82, lp=6500, end=0.05):
    """Trim the sub-bass no speaker plays, soften the top, set the loudness, round off the peaks."""
    x = shelf(x, lo=32, hi=lp)
    x = x / np.abs(x).max()
    # Bass-heavy hits reach full scale long before the ear calls them loud, so
    # the gain is pushed into a soft limiter: fuller, never clipped.
    g = 10 ** ((loud - a_level(x)) / 20)
    for _ in range(8):
        y = shelf(peak * np.tanh(g * x / peak), hi=lp)      # the roll-off again: limiting adds edge
        g = min(g * 10 ** ((loud - a_level(y)) / 20), 5.0)
    return fade(y, 0.001, end)


# ------------------------------------------------------------------ the pack
def build():
    kit = {}

    def put(name, x, loud, **k):
        kit[name] = (x, loud, k)

    def takes(name, loud, xs, names=None, **k):
        for i, x in enumerate(xs):
            put((names or [name] + [f"{name}_{j}" for j in range(2, 9)])[i], x, loud, **k)

    HITS = ["hit1", "hit2", "hit3", "hit4", "hit5"]
    trio = lambda n: [n, n + "_hi", n + "_lo", n + "_2", n + "_3"]

    # ---- hands on the interface: the latch and the tick, five ways
    takes("ui_click", -33, [
        cut("latch2", rate=.80, lp=2600), cut("latch2", rate=.92, lp=2900), cut("latch2", rate=.70, lp=2300),
        cut("latch", rate=.62, lp=2200), cut("latch", rate=.72, lp=2400)], names=trio("ui_click"), peak=.40, lp=3200)
    takes("ui_hover", -43, [cut("tick", rate=r, lp=2400) for r in (.50, .56, .45)], peak=.21, lp=2600)
    takes("ui_dropdown_open", -32, [mix((0, cut("latch2", rate=.85, lp=2600, vol=.7)), (.01, cut("air", dur=.34, rate=r, lp=2600, vol=.7))) for r in (1.35, 1.5)], peak=.40, lp=3400)
    takes("ui_dropdown_close", -33, [mix((0, cut("air", dur=.34, rate=r, lp=1800, vol=.7, rev=True, rel=.02)), (.17, cut("latch2", rate=.70, lp=2100, vol=.8))) for r in (1.6, 1.45)], peak=.40, lp=2800)
    takes("ui_toggle_on", -32, [mix((0, cut("latch2", rate=.8, lp=2600)), (.03, note("D5", .22, .30)))], peak=.40, lp=3400)
    takes("ui_toggle_off", -33, [mix((0, cut("latch2", rate=.68, lp=2200)), (.03, note("A4", .20, .28)))], peak=.40, lp=3000)
    takes("ui_page_open", -32, [cut("air", rate=r, lp=l) for r, l in ((1.0, 2600), (.88, 2300), (1.12, 2800))], peak=.6, lp=3400)
    takes("ui_error", -30, [cut("heart", rate=r, lp=900, hp=60) for r in (1.75, 1.6)], peak=.42, lp=1400)
    takes("ui_success", -25, [mix((0, cut("latch2", rate=.8, lp=2400, vol=.35)), chime(ns, .075, .34, .8, .6)) for ns in (["D5", "G5"], ["B4", "E5"], ["E5", "A5"])], peak=.7, lp=4200)

    # ---- the whoosh the screens travel on (AudioFX.travel)
    takes("travel", -29, [cut(c, a=a, dur=d, rate=r, lp=l, att=.10, rel=.22) for c, a, d, r, l in (
        ("air", 0, None, .82, 2000), ("swell", .62, 1.0, 1.75, 2200), ("air", 0, None, .72, 1800), ("swell", .55, 1.1, 1.55, 1900))], peak=.6, lp=2600)

    # ---- the room
    takes("room_create", -24, [mix((0, cut("air", rate=.9, lp=2200, vol=.5)), (.05, cut("clink", rate=.8, lp=2200, vol=.35)), [(t + .08, c) for t, c in chime(["G4", "D5", "G5"], .09, .5, .7, .8)])], peak=.8, lp=4200)
    takes("room_join", -25, [mix((0, cut("air", rate=1.05, lp=2200, vol=.5)), [(t + .06, c) for t, c in chime(["D5", "G5"], .09, .4, .7, .6)])], peak=.8, lp=4200)
    takes("room_copy_code", -26, [mix((0, cut("latch2", rate=.9, lp=2600, vol=.7)), (.06, cut("latch2", rate=1.05, lp=2800, vol=.6)), (.07, note("G5", .25, .35)))], peak=.6, lp=4200)
    joins = (["G4", "D5"], ["A4", "E5"], ["D4", "B4"], ["B4", "D5"], ["E4", "A4"])
    takes("lobby_player_join", -26, [mix((0, cut(h, dur=.13, rate=1.15, lp=1500, vol=.45, rel=.06)), [(t + .02, c) for t, c in chime(ns, .085, .3, .7, .5)]) for h, ns in zip(HITS, joins)], names=trio("lobby_player_join"), peak=.7, lp=3800)
    takes("lobby_player_leave", -28, [mix((0, cut("air", rate=.95, lp=1500, vol=.5, rev=True)), chime(["D5", "G4"], .10, .3, .5, .4))], peak=.6, lp=3000)
    takes("lobby_ready", -25, [mix((0, cut("latch", rate=.8, lp=2600, vol=.6)), (.09, cut("latch2", rate=.8, lp=2600, vol=.7)), (.10, note("G5", .5, .7)), (.10, note("D5", .5, .5)))], peak=.7, lp=4200)
    takes("lobby_unready", -28, [mix((0, cut("latch2", rate=.7, lp=2000, vol=.8)), (.04, note("A4", .25, .4)))], peak=.6, lp=3000)
    takes("profile_open", -27, [mix((0, cut("air", rate=1.1, lp=2200, vol=.6)), (.10, note("B4", .4, .5)))], peak=.7, lp=3800)

    # ---- the count in: his alarm, rounded off, over his heartbeat
    for n, r in (("countdown_3", .749), ("countdown_2", .749), ("countdown_1", .841)):   # G5 G5 A5
        put(n, mix((0, cut("beep", rate=r, vol=.8, rel=.05)), (0, cut("heart", dur=.20, lp=500, vol=.55))), -19, peak=.7, lp=3000)
    put("countdown_start", mix((0, cut("beep", rate=1.122, vol=.6, rel=.06)), (0, note("D5", .5, .5)), (0, cut("boom", dur=.45, lp=1200, vol=.6, rel=.25))), -17, lp=3600)   # D6
    put("game_start", mix((0, cut("boom", dur=.6, rate=.9, lp=1300, vol=.7, rel=.35)), chime(["G4", "D5", "G5", "B5"], .06, .6, .55, 1.0)), -18, lp=4200)

    # ---- typing: tick and latch, barely there
    takes("type_tick", -36, [cut("tick", dur=.06, rate=.62, lp=2600), cut("tick", dur=.06, rate=.70, lp=2800), cut("tick", dur=.06, rate=.55, lp=2400),
                             cut("latch", dur=.05, rate=.85, lp=2300, rel=.03), cut("latch2", dur=.05, rate=.95, lp=2500, rel=.03)], names=trio("type_tick"), peak=.5, lp=2900, end=.015)
    takes("letter_correct", -29, [mix((0, cut("tick", dur=.06, rate=.7, lp=2600, vol=.5)), (0, note(n, .11, .7))) for n in ("D5", "E5", "B4", "G5", "A4")], names=trio("letter_correct"), peak=.6, lp=3600, end=.02)
    takes("letter_wrong", -29, [cut("heart", dur=.16, rate=r, lp=800, hp=70) for r in (1.5, 1.3)], peak=.6, lp=1200)
    put("word_incoming", mix((0, cut("air", rate=1.25, lp=2400, vol=.7)), (.14, note("A4", .22, .45))), -27, peak=.7, lp=3600)
    put("word_ping", note("E5", .3), -27, peak=.6, lp=3600)
    put("word_repeat", mix((0, note("D5", .16, .8)), (.08, note("D5", .22, .6))), -28, peak=.6, lp=3600)

    # ---- right and wrong
    takes("word_correct", -19, [mix((0, cut("clink", dur=.2, rate=.9, lp=2000, vol=.28, rel=.12)), chime(ns, .06, .4, .8, .75)) for ns in (["G4", "D5", "G5"], ["A4", "E5", "A5"], ["B4", "D5", "G5"], ["D5", "E5", "B5"])], lp=4200)
    takes("word_correct_alt1", -19, [mix((0, cut("clink", dur=.2, rate=1.0, lp=2200, vol=.28, rel=.12)), chime(ns, .05, .4, .75, .9)) for ns in (["G4", "B4", "D5", "G5"], ["D5", "G5", "A5", "D6"], ["B4", "E5", "G5", "B5"])], lp=4400)
    takes("word_failed", -19, [mix((0, cut("heart", dur=.2, rate=r, lp=700, vol=.8)), (.02, cut("drop", a=.40, dur=.9, rate=1.7 * r, lp=700, vol=.8, rel=.3)), (0, note(n, .4, .22))) for r, n in ((1, "E4"), (.92, "D4"), (1.08, "G4"))], lp=1800)

    # ---- the bomb changing hands
    takes("bomb_pass", -20, [cut("air", rate=.95, lp=2600), cut("air", rate=1.08, lp=2900), cut("air", rate=.84, lp=2300),
                             cut("swell", a=.70, dur=.85, rate=1.9, lp=2600, att=.08, rel=.2), cut("swell", a=.62, dur=.95, rate=1.7, lp=2400, att=.08, rel=.2)], names=trio("bomb_pass"), lp=3400)
    takes("bomb_catch", -22, [cut(h, dur=.36, rate=r, lp=2400, rel=.12) for h, r in zip(HITS, (1.05, 1.0, .96, 1.1, .92))], lp=3000)
    put("turn_change", mix((0, cut("air", dur=.4, rate=1.3, lp=2200, vol=.6)), (.06, cut("latch2", rate=.7, lp=2200, vol=.7))), -27, peak=.7, lp=3200)
    put("pass_near_miss", mix((0, cut("air", rate=1.2, lp=2400, vol=.7)), chime(["E5", "B4"], .09, .3, .5, .45)), -24, lp=3800)
    put("pass_clutch", mix((0, cut("rise", a=.35, dur=.48, rate=1.5, lp=1200, vol=.5, att=.05, rel=.05)), [(t + .26, c) for t, c in chime(["D5", "G5", "B5"], .05, .4, .7, .7)], (.26, cut("clink", rate=.9, lp=2400, vol=.3))), -22, lp=4400)

    # ---- the fuse: the tick never sharpens, the alarm and the heart do the worrying
    takes("fuse_tick", -29, [cut("tick", dur=.075, rate=r, lp=2300) for r in (.75, .82, .68)], names=["fuse_tick", "fuse_tick_hi", "fuse_tick_lo"], peak=.7, lp=2600, end=.02)
    b = lambda r, v=1.0: cut("beep", dur=.09, rate=r, vol=v, rel=.045)
    put("bomb_half", mix((0, b(.561, .8)), (0, cut("latch2", rate=.7, lp=2000, vol=.5))), -26, peak=.7, lp=2600)                               # D5
    put("bomb_low", mix((0, b(.630)), (.13, b(.630, .9)), (0, cut("heart", dur=.2, lp=500, vol=.5))), -24, peak=.7, lp=2800)               # E5 E5
    put("bomb_critical", mix((0, b(.749)), (.11, b(.749, .95)), (.22, b(.749, .9)), (0, cut("heart", lp=500, vol=.6))), -23, peak=.75, lp=3000)  # G5 x3
    put("bomb_final", mix((0, b(.841)), (.10, b(.841)), (.20, b(.841)), (0, cut("rise", a=.05, dur=.76, rate=1.0, lp=1000, vol=.8, att=.1, rel=.06)), (0, cut("heart", lp=500, vol=.6))), -19, peak=.8, lp=3000)
    put("heartbeat", cut("heart", lp=700), -27, peak=.8, lp=1100)

    # ---- BOOM. Three different explosions, each its own recording up front.
    put("bomb_explosion", mix((0, cut("boom", lp=4200, vol=.9, rel=.3)), (.0, cut("blast", dur=3.6, lp=2800, vol=.8, rel=1.8))), -11, peak=.88, lp=5000, end=.6)
    put("bomb_explosion_2", mix((0, cut("blast", a=1.55, dur=2.6, lp=3400, rel=1.5)), (0, cut("boom", rate=.86, lp=3000, vol=.8, rel=.3)), (.35, cut("rubble", dur=2.2, lp=1800, vol=.35, rel=1.0))), -11, peak=.88, lp=5000, end=.6)
    put("bomb_explosion_3", mix((0, cut("shock", a=0, dur=3.4, vol=.9, rel=1.8)), (0, cut("boom", rate=1.08, lp=4200, vol=.9, rel=.3)), (.25, cut("rubble", dur=2.4, rate=.95, lp=1800, vol=.35, rel=1.0))), -11, peak=.88, lp=5000, end=.6)
    takes("post_boom_pop", -27, [cut("rubble", a=a, dur=1.5, rate=r, lp=1800, att=.06, rel=.9) for a, r in ((.1, .95), (.4, 1.08))], peak=.7, lp=2400, end=.3)
    put("player_eliminated", mix((0, cut("drop", a=.30, dur=1.3, rate=1.25, lp=900, vol=.9, rel=.5)), chime(["B4", "G4", "D4"], .13, .5, .4, .8)), -22, lp=3000)
    put("player_survive", mix((0, cut("air", rate=1.0, lp=2000, vol=.4)), chime(["D5", "B5"], .10, .35, .7, .6)), -24, lp=4200)

    # ---- the table changing gear
    put("difficulty_up", mix((0, cut("rise", a=.1, dur=.70, rate=1.35, lp=1200, vol=.6, att=.12, rel=.05)), [(t + .42, c) for t, c in chime(["D5", "A5"], .07, .4, .6, .6)]), -22, lp=3800)
    put("difficulty_down", mix((0, cut("air", rate=.8, lp=1500, vol=.5, rev=True)), chime(["A4", "D4"], .11, .4, .6, .6)), -25, lp=3000)
    takes("new_round", -23, [mix((0, cut("swell", a=.5, dur=1.0, rate=1.8, lp=1800, vol=.7, att=.12, rel=.2)), [(t + .20, c) for t, c in chime(ns, .08, .4, .55, .7)]) for ns in (["G4", "D5"], ["A4", "E5"])], lp=3600)
    put("hard_word", mix((0, cut("radio", a=.10, dur=.40, rate=1.0, lp=1800, vol=.22)), (0, cut("clink", rate=.75, lp=1500, vol=.8)), (.05, note("E4", .5, .5))), -23, lp=2800)
    put("boss_word", mix((0, cut("rise", rate=1.0, lp=1200, vol=.9, att=.1, rel=.6)), (.0, cut("radio", dur=.70, lp=1700, vol=.12)), (.78, cut("boom", dur=.5, rate=.8, lp=1100, vol=.6, rel=.3))), -20, lp=2600)
    put("final_two", mix((0, cut("heart", lp=700, vol=.9)), (.62, cut("heart", lp=700, vol=1.0)), (.62, note("D4", 1.0, .35)), (.62, note("G4", 1.0, .3))), -21, lp=2600)
    put("sudden_death", mix((0, cut("rise", rate=.95, lp=1400, vol=1.0, att=.08, rel=.6)), [(i * .19, b(.749, .22)) for i in range(4)]), -20, lp=2800)

    # ---- endings
    put("win_sting", mix((0, cut("boom", dur=.6, rate=.8, lp=1000, vol=.5, rel=.4)), chime(["G4", "B4", "D5", "G5"], .085, .7, .6, 1.5), (.34, note("B5", 1.1, .35)), (.34, note("D5", 1.3, .35))), -17, lp=4600, end=.2)
    put("lose_sting", mix((0, cut("drop", a=.35, dur=1.2, rate=1.1, lp=700, vol=.6, rel=.6)), chime(["D5", "B4", "G4"], .16, .5, .5, 1.0)), -23, lp=2800, end=.15)
    put("round_over", mix((0, cut("swell", a=.5, dur=1.1, rate=1.5, lp=1500, vol=.6, att=.1, rel=.3)), [(t + .28, c) for t, c in chime(["D5", "G4"], .12, .5, .55, .8)]), -22, lp=3200)
    put("game_over", mix((0, cut("boom", rate=.72, lp=900, vol=.7, rel=.5)), (0, cut("swell", a=.9, dur=1.4, rate=1.1, lp=1000, vol=.4, rel=.8)), [(t + .10, c) for t, c in chime(["G4", "D5", "B4", "G5"], .13, .7, .5, 1.3)]), -20, lp=3600, end=.2)

    # ---- everything that gives you something: his bell, over his metal
    takes("leaderboard_row", -26, [mix((0, cut("latch2", rate=.75, lp=2000, vol=.4)), (.01, note(n, .3, .8))) for n in ("D5", "G5", "B4", "E5", "A4")], names=trio("leaderboard_row"), peak=.7, lp=3600)
    coins = (("D6", "G5"), ("E6", "A5"), ("B5", "E5"), ("D6", "B5"), ("G5", "D5"))
    takes("coin", -26, [mix((0, cut("clink", a=.02, dur=.16, rate=r, lp=3000, hp=500, vol=.30, rel=.09)), (0, note(lo, .10, .5)), (.045, note(hi, .36, .8))) for (hi, lo), r in zip(coins, (1.3, 1.45, 1.15, 1.38, 1.22))], names=trio("coin"), peak=.7, lp=4400)
    put("leader_points", mix((0, cut("clink", rate=1.1, lp=2400, vol=.22)), chime(["D5", "E5", "G5", "B5"], .07, .35, .7, .8)), -23, lp=4400)
    put("personal_best", mix((0, cut("boom", dur=.5, rate=.85, lp=900, vol=.35, rel=.3)), chime(["G4", "D5", "G5", "B5", "D6"], .07, .5, .6, 1.2)), -18, lp=4600, end=.15)
    takes("streak_bonus", -23, [mix((0, cut("air", rate=1.1, lp=2400, vol=.3)), chime(ns, .055, .3, .7, .7)) for ns in (["G4", "A4", "D5", "E5", "G5"], ["A4", "B4", "E5", "G5", "A5"])], lp=4400)
    takes("equip_avatar", -25, [mix((0, cut(h, dur=.2, rate=1.1, lp=1900, vol=.6, rel=.1)), (.07, note(n, .4, .55))) for h, n in (("hit1", "D5"), ("hit4", "E5"))], peak=.75, lp=3800)
    takes("equip_arrow", -25, [mix((0, cut("air", dur=.35, rate=1.4, lp=2600, vol=.6)), (.10, cut("latch", rate=.8, lp=2600, vol=.6)), (.10, note("G5", .3, .45)))], peak=.75, lp=4000)
    takes("equip_bomb_skin", -24, [mix((0, cut(h, dur=.45, rate=.95, lp=2000, vol=.8, rel=.2)), (.16, note(n, .45, .45))) for h, n in (("hit2", "D5"), ("hit3", "B4"))], peak=.8, lp=3600)
    takes("shop_buy", -19, [mix((0, cut("latch", rate=.8, lp=2600, vol=.5)), (.07, cut("clink", rate=1.0, lp=2600, vol=.45)), [(t + .10, c) for t, c in chime(ns, .075, .4, .7, .9)]) for ns in (["D5", "G5", "B5"], ["B4", "E5", "G5"], ["E5", "A5", "D6"])], lp=4600)
    put("shop_broke", mix((0, cut("latch2", rate=.6, lp=1500, vol=.5)), (.02, cut("heart", rate=1.6, lp=700, vol=.8)), (.03, note("E4", .3, .25))), -26, peak=.62, lp=1800)
    put("rare_unlock", mix((0, cut("rise", a=.25, dur=.57, rate=1.3, lp=1200, vol=.45, att=.12, rel=.05)), (.40, cut("boom", dur=.7, rate=.8, lp=1000, vol=.5, rel=.5)), [(t + .40, c) for t, c in chime(["G4", "D5", "G5", "B5", "D6"], .035, 1.4, .5, 1.6)]), -18, peak=.84, lp=4600, end=.25)

    # ---- the chest: latch, latch, give, whoosh, bloom
    put("chest_buy", mix((0, cut("latch", rate=.75, lp=2600, vol=.5)), (.10, cut("latch2", rate=.75, lp=2600, vol=.6)), (.20, cut("hit2", rate=.9, lp=2000, vol=.7)), (.34, cut("clink", rate=.85, lp=2400, vol=.35)),
                         [(t + .30, c) for t, c in chime(["G4", "B4", "D5", "G5", "B5"], .075, .5, .55, 1.2)]), -19, peak=.84, lp=4800, end=.2)
    chest_top = [(.22 + i * .018, note(n, 2.0, .40 - i * .03)) for i, n in enumerate(["G4", "D5", "G5", "B5", "D6"])]
    takes("chest_open", -14, [
        mix((0, cut("latch", rate=.7, lp=2600, vol=.5)), (.06, cut("steam", rate=1.1, lp=1900, hp=200, vol=.20, att=.05, rel=.4)), (.20, cut(h, rate=.85, lp=1900, vol=.7)),
            (.20, cut("boom", rate=r, lp=1500, vol=.7, rel=.4)), (.10, cut("swell", a=.65, dur=1.5, rate=1.1, lp=1700, vol=.4, att=.1, rel=.8)), chest_top) for h, r in (("hit1", .85), ("hit3", .78), ("hit5", .92))],
        peak=.88, lp=5000, end=.3)
    takes("chest_lock", -21, [mix((0, cut(h, rate=.85, lp=2200, vol=.9)), (0, cut("clink", rate=r, lp=2400, vol=.5)), (.0, cut("heart", dur=.2, lp=500, vol=.4))) for h, r in (("hit4", .8), ("hit2", .72), ("hit5", .88))], lp=3200)
    takes("chest_riser", -25, [mix((0, cut("rise", dur=.80, rate=.40, lp=1000, vol=.9, att=.5, rel=.12)), (.3, cut("rubble", dur=1.6, rate=1.2, lp=1600, vol=.5, att=.6, rel=.3)), (.2, cut("steam", rate=.42, lp=1300, hp=200, vol=.2, att=.7, rel=.3)))], peak=.75, lp=1800)
    put("chest_riser_2", mix((0, cut("swell", dur=1.05, rate=.52, lp=1200, vol=.9, att=.6, rel=.12)), (.2, cut("steam", rate=.42, lp=1300, hp=200, vol=.22, att=.7, rel=.3))), -25, peak=.75, lp=1800)

    def fanfare(pick, top, tail):
        at = len(pick) * .10 + .02
        return mix(chime(pick, .10, .28, .6), (at, cut("boom", dur=.7, rate=.8, lp=1000, vol=.6, rel=.5)), (at - .05, cut("swell", a=.8, dur=1.4, rate=1.2, lp=1500, vol=.25, att=.08, rel=.8)),
                   [(at + i * .012, note(n, tail, .42 - .03 * i)) for i, n in enumerate(top)],
                   [(at + .34 + i * .08, note(n, .7, .16)) for i, n in enumerate(["D6", "E6", "G6"][:len(pick)])])
    put("reward_fanfare", fanfare(["B4", "D5", "E5"], ["G4", "D5", "G5", "B5", "D6"], 2.2), -15, peak=.86, lp=5000, end=.3)
    put("reward_fanfare_small", fanfare(["D5", "E5"], ["G4", "D5", "G5"], 1.1), -22, peak=.78, lp=4600, end=.15)

    # ---- the daily
    put("daily_open", mix((0, cut("air", rate=.9, lp=2200, vol=.6)), (.12, note("D5", .4, .5)), (.20, note("G5", .5, .4))), -26, peak=.75, lp=3800)
    put("daily_start", mix((0, cut("latch", rate=.75, lp=2400, vol=.5)), chime(["G4", "D5"], .11, .4, .7, .6)), -25, peak=.8, lp=3800)
    put("daily_complete", mix((0, cut("boom", dur=.5, rate=.8, lp=900, vol=.35, rel=.3)), chime(["D5", "G5", "A5", "D6"], .09, .5, .6, 1.2)), -21, lp=4600, end=.15)
    put("daily_failed", mix((0, cut("heart", rate=1.1, lp=700, vol=.6)), chime(["B4", "A4", "E4"], .14, .4, .5, .8)), -25, peak=.62, lp=2600)
    put("daily_streak", mix((0, cut("steam", dur=.5, rate=1.2, lp=1600, hp=200, vol=.15, att=.05, rel=.25)), chime(["G4", "D5", "E5", "G5"], .07, .4, .65, .8)), -23, lp=4400)

    # ---- raw instruments: AudioFX plays these at any pitch, so the scored
    #      cues (leaderboard, Word Rush, chest reveals) are his recordings too
    put("inst_bell", sustain("bell", .30, 100 / BELL_HZ, .06), None, peak=.8)
    put("inst_noise", sustain("steam", .12, .45, .10, lp=5200), None, peak=.8)
    put("inst_thump", cut("boom", dur=.42, rate=.9, lp=900, rel=.25), None, peak=.8)
    return kit


def write(path, x):
    with wave.open(path + ".wav", "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
        w.writeframes((np.clip(x, -1, 1) * 32767).round().astype("<i2").tobytes())
    ff = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", path + ".wav"]
    # The game fetches the Opus twin first, then FLAC, then WAV (see FORMATS in game.js).
    subprocess.run(ff + ["-c:a", "libopus", "-b:a", "96k", "-application", "audio", path + ".ogg"], check=True)
    subprocess.run(ff + ["-c:a", "flac", "-compression_level", "12", path + ".flac"], check=True)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=os.path.join(HERE, "..", "public", "audio", "sfx"))
    ap.add_argument("--only", default="")
    args = ap.parse_args()
    os.makedirs(args.out, exist_ok=True)
    SRC.update(load())
    only = tuple(p for p in args.only.split(",") if p)

    def one(item):
        name, (x, loud, k) = item
        want = 0 if loud is None else file_level(name, loud)
        y = x * k["peak"] if loud is None else master(x, want, **k)      # instruments stay raw
        write(os.path.join(args.out, name), y)
        d3 = np.diff(y, 3)
        # `phone` is what is left above 350 Hz: the part a phone speaker can play.
        return (f"{name:22s} {len(y) / SR:4.2f}s peak {np.abs(y).max():.2f} loud {a_level(y):6.1f} short {want - a_level(y):4.1f} "
                f"phone {a_level(shelf(y, lo=350, order=3)) - a_level(y):6.1f} bright {(d3**2).sum() / (y**2).sum():.5f}")

    jobs = [i for i in build().items() if not only or i[0].startswith(only)]
    with ThreadPoolExecutor(os.cpu_count()) as pool:
        for line in pool.map(one, jobs):
            print(line)
