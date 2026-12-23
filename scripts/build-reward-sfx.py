#!/usr/bin/env python3
"""
SPELLBOMB — the reward kit, synthesized.

    python3 scripts/build-reward-sfx.py            # rewrites public/audio/sfx/<name>.wav
    python3 scripts/build-reward-sfx.py --out DIR  # writes somewhere else to audition

Every sound the game makes when it GIVES you something — a purchase, a coin,
a chest, an unlock, a daily, a streak, a point — used to be a stock sample
mastered for a phone speaker in a noisy room: peak 0.8, RMS near 0.45, the
spectral centroid around 6 kHz. Bright, flat and identical every time, which
is the exact recipe for a sound that is fun twice and grating by the tenth.

This script replaces that family with one small instrument set, built the
same way the in-game "house band" is (see audio-core.js):

  * ONE KEY. Every note is from the game's G-major pentatonic (G A B D E),
    so a coin landing on top of a chest reveal on top of the music is
    always consonant, never a clash.
  * SOFT ATTACKS. 3–12 ms raised-cosine onsets instead of a 0 ms click.
    The transient is a felt mallet, not a hard edge.
  * WARM SPECTRUM. Upper partials decay several times faster than the
    fundamental, and everything goes through a gentle 12 dB/oct rolloff
    around 4–6 kHz. Sparkle is a quiet, fast-fading inharmonic partial,
    never a sustained high tone.
  * HEADROOM. Peaks at 0.82 (0.64 for the "no" sounds), soft-saturated on the way there, so nothing
    clips and loud moments are loud by being FULLER, not by being harsher.

The variation lives at playback (AudioFX.play humanizes this family by a
few cents and a few milliseconds each time), so these files are the
"centre" performance. Deterministic: the noise seed is fixed, so a rebuild
is byte-identical.
"""
import argparse
import os
import wave

import numpy as np

SR = 44100
RNG = np.random.default_rng(20261215)

NOTE = {"C": 0, "C#": 1, "D": 2, "D#": 3, "E": 4, "F": 5, "F#": 6, "G": 7, "G#": 8, "A": 9, "A#": 10, "B": 11}


def hz(n):
    name, octv = n[:-1], int(n[-1])
    midi = (octv + 1) * 12 + NOTE[name]
    return 440.0 * 2 ** ((midi - 69) / 12)


def buf(secs):
    return np.zeros(int(SR * secs))


def env(n, attack, decay, hold=0.0):
    """Raised-cosine attack, optional hold, exponential decay (time constant `decay`)."""
    t = np.arange(n) / SR
    a = max(1, int(attack * SR))
    e = np.exp(-np.maximum(0, t - attack - hold) / max(1e-4, decay))
    ramp = 0.5 - 0.5 * np.cos(np.pi * np.minimum(1, np.arange(n) / a))
    return e * ramp


def add(dst, src, at):
    i = int(at * SR)
    if i >= len(dst):
        return
    m = min(len(src), len(dst) - i)
    dst[i:i + m] += src[:m]


def lowpass(x, fc, order=2):
    """Zero-phase gentle rolloff in the frequency domain (|H| = 1/sqrt(1+(f/fc)^(2·order)))."""
    n = len(x)
    X = np.fft.rfft(x, n * 2)
    f = np.fft.rfftfreq(n * 2, 1 / SR)
    X *= 1 / np.sqrt(1 + (f / fc) ** (2 * order))
    return np.fft.irfft(X)[:n]


def highpass(x, fc, order=1):
    n = len(x)
    X = np.fft.rfft(x, n * 2)
    f = np.fft.rfftfreq(n * 2, 1 / SR)
    r = (f / fc) ** (2 * order)
    X *= np.sqrt(r / (1 + r))
    return np.fft.irfft(X)[:n]


# ---------------------------------------------------------------- voices
def mallet(f, dur=0.6, vol=1.0, attack=0.004, decay=None, bright=1.0):
    """Felt mallet on a wooden/marimba bar: fundamental, a soft 4th partial
    (marimba bars are tuned so it sits two octaves up) and a whisper of
    the 2nd. Upper partials die quickly — that IS the warmth."""
    n = int(SR * dur)
    t = np.arange(n) / SR
    d = decay or dur * 0.32
    x = np.sin(2 * np.pi * f * t) * env(n, attack, d)
    x += 0.10 * bright * np.sin(2 * np.pi * f * 2 * t + 0.3) * env(n, attack, d * 0.35)
    x += 0.22 * bright * np.sin(2 * np.pi * f * 3.98 * t) * env(n, attack, d * 0.22)
    x += 0.05 * bright * np.sin(2 * np.pi * f * 9.2 * t) * env(n, attack, d * 0.06)    # wood "tock"
    # the felt: a 6 ms puff of low noise, no click
    k = int(0.006 * SR)
    puff = lowpass(RNG.standard_normal(k) * np.hanning(k), 1800)
    x[:k] += 0.05 * puff
    return vol * x


def glass(f, dur=0.9, vol=1.0, attack=0.003, decay=None, shimmer=0.0):
    """Celesta / glass: a pure sine with a quiet inharmonic partial (×2.76)
    that rings for a moment and is gone. Optional slow shimmer (a second
    sine a few cents off) so a held note breathes instead of beeping."""
    n = int(SR * dur)
    t = np.arange(n) / SR
    d = decay or dur * 0.3
    x = np.sin(2 * np.pi * f * t) * env(n, attack, d)
    x += 0.30 * np.sin(2 * np.pi * f * 2.76 * t) * env(n, attack, d * 0.22)
    x += 0.10 * np.sin(2 * np.pi * f * 2 * t) * env(n, attack, d * 0.4)
    x += 0.07 * np.sin(2 * np.pi * f * 5.40 * t) * env(n, attack, d * 0.10)   # the glint
    if shimmer:
        x += shimmer * np.sin(2 * np.pi * f * 1.0035 * t + 1.1) * env(n, attack * 4, d)
    return vol * x


def pad(freqs, dur=1.0, vol=1.0, attack=0.12, release=None):
    """A soft bed: each note two sines ±5 cents with a touch of 2nd harmonic,
    swelling in and fading out. Summed level is normalised by note count."""
    n = int(SR * dur)
    t = np.arange(n) / SR
    x = np.zeros(n)
    for fr in freqs:
        for c in (-5, 5):
            ff = fr * 2 ** (c / 1200)
            x += np.sin(2 * np.pi * ff * t + RNG.uniform(0, 6.28))
            x += 0.12 * np.sin(2 * np.pi * ff * 2 * t)
    x /= 2.2 * len(freqs)
    a = int(attack * SR)
    r = int((release or dur * 0.55) * SR)
    e = np.ones(n)
    e[:a] = 0.5 - 0.5 * np.cos(np.pi * np.arange(a) / a)
    e[-r:] *= (0.5 + 0.5 * np.cos(np.pi * np.arange(r) / r))
    return vol * x * e


def thump(f=110, dur=0.22, vol=1.0, drop=0.7):
    """A soft body under a purchase: a sine that sags a little as it decays.
    Felt in the chest, never heard as a 'boom'."""
    n = int(SR * dur)
    t = np.arange(n) / SR
    fr = f * drop ** (t / dur)
    ph = 2 * np.pi * np.cumsum(fr) / SR
    return vol * np.sin(ph) * env(n, 0.006, dur * 0.28)


def air(dur=0.4, vol=1.0, lo=500, hi=4000, rise=True):
    """Breath: band-limited noise swelling in (or out). Felt, not heard."""
    n = int(SR * dur)
    x = highpass(lowpass(RNG.standard_normal(n), hi), lo)
    x /= np.abs(x).max() + 1e-9
    e = np.linspace(0, 1, n) ** 2 if rise else np.linspace(1, 0, n) ** 2
    return vol * x * e


def dust(dur=0.6, vol=1.0, density=40):
    """Sparkle: a sparse scatter of tiny high grains (4–9 kHz), each with a
    soft 2 ms onset and a 15 ms fade, thinning out over the sound. Quiet by
    design — it is the glint on the coin, not a hiss, and it is the only
    thing in the kit allowed to live up there."""
    n = int(SR * dur)
    x = np.zeros(n)
    g = int(0.017 * SR)
    grain_env = env(g, 0.002, 0.005)
    count = int(density * dur)
    for _ in range(count):
        at = int((RNG.random() ** 1.6) * (n - g))       # front-loaded, thinning out
        f = RNG.uniform(4000, 8500)
        t = np.arange(g) / SR
        x[at:at + g] += np.sin(2 * np.pi * f * t + RNG.uniform(0, 6.28)) * grain_env * RNG.uniform(0.4, 1)
    return vol * x * np.linspace(1, 0.25, n)


def bubble(f0, f1, dur=0.12, vol=1.0, attack=0.004):
    """The house click: a sine that glides UP a few notes in ~25 ms, like a
    bubble popping or a cork. Round, friendly, no edge — the playful
    opposite of a tick."""
    n = int(SR * dur)
    t = np.arange(n) / SR
    glide = np.minimum(1, t / 0.028)
    fr = f0 * (f1 / f0) ** (1 - (1 - glide) ** 2)
    ph = 2 * np.pi * np.cumsum(fr) / SR
    x = np.sin(ph) + 0.12 * np.sin(2 * ph)
    return vol * x * env(n, attack, dur * 0.28)


def shimmer(dur=1.5, vol=1.0, lo=3500, hi=9000, swell=0.06):
    """A soft cymbal-ish wash: band-limited noise that blooms in `swell` and
    falls away slowly. Sits UNDER a burst so the burst feels huge without
    any one partial being loud."""
    n = int(SR * dur)
    x = highpass(lowpass(RNG.standard_normal(n), hi, order=2), lo, order=2)
    x /= np.abs(x).max() + 1e-9
    return vol * x * env(n, swell, dur * 0.3)


# ---------------------------------------------------------------- master
def master(x, peak=0.82, lp=6500, tail=0.03):
    x = lowpass(x, lp, order=2)
    x = highpass(x, 70, order=1)          # no sub rumble on small speakers
    m = np.abs(x).max() + 1e-12
    x = x / m
    x = np.tanh(1.3 * x) / np.tanh(1.3)   # gentle saturation rounds the peaks
    x *= peak
    k = int(tail * SR)
    x[-k:] *= np.linspace(1, 0, k) ** 2
    s = int(0.0015 * SR)                  # and never a DC click at sample 0
    x[:s] *= np.linspace(0, 1, s)
    return x


def write(path, x):
    pcm = np.clip(np.round(x * 32767), -32768, 32767).astype("<i2")
    with wave.open(path, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())


# ---------------------------------------------------------------- the kit
def arp(notes, spread, voice, dur, **kw):
    x = buf(dur + spread * len(notes) + 0.05)
    for i, nm in enumerate(notes):
        add(x, voice(hz(nm), dur=dur, **kw), i * spread)
    return x


def coin(top):
    # Two quick glass notes a fourth/fifth apart, the second slightly louder —
    # a coin "settling" rather than a coin "beeping".
    lower = {"G5": "D5", "B5": "E5", "D6": "G5"}[top]
    x = buf(0.42)
    add(x, glass(hz(lower), dur=0.18, vol=0.45, attack=0.003), 0)
    add(x, dust(0.22, 0.091, density=30), 0.045)
    add(x, glass(hz(top), dur=0.40, vol=0.85, attack=0.004, shimmer=0.25), 0.045)
    return master(x, lp=7200)


def build():
    kit = {}

    # ---- money --------------------------------------------------------
    kit["coin"] = coin("B5")
    kit["coin_hi"] = coin("D6")
    kit["coin_lo"] = coin("G5")

    x = buf(1.05)                                   # a purchase: weight, then bloom
    add(x, thump(98, 0.24, vol=0.55), 0)
    add(x, air(0.10, 0.05, 800, 3500, rise=False), 0)
    add(x, arp(["G4", "B4", "D5", "G5"], 0.032, mallet, 0.75, vol=0.55), 0.01)
    add(x, glass(hz("D6"), dur=0.7, vol=0.22, shimmer=0.3), 0.16)
    add(x, pad([hz("G3"), hz("D4"), hz("B4")], 0.95, vol=0.32, attack=0.05), 0.02)
    add(x, dust(0.6, 0.13), 0.05)
    kit["shop_buy"] = master(x, lp=6500)

    x = buf(0.42)                                   # can't afford it: a soft, muted shrug
    add(x, mallet(hz("D4"), dur=0.22, vol=0.7, bright=0.4), 0)
    add(x, mallet(hz("B3"), dur=0.32, vol=0.6, bright=0.3), 0.09)
    kit["shop_broke"] = master(x, peak=0.64, lp=2300)

    # ---- getting things ----------------------------------------------
    x = buf(0.5)                                    # the everyday "yes"
    add(x, mallet(hz("D5"), dur=0.28, vol=0.6), 0)
    add(x, mallet(hz("G5"), dur=0.42, vol=0.75), 0.06)
    add(x, glass(hz("D6"), dur=0.35, vol=0.12), 0.07)
    kit["ui_success"] = master(x, lp=6700)

    x = buf(1.05)                                   # a new best: a climbing arpeggio with a bed
    add(x, arp(["G4", "B4", "D5", "G5"], 0.07, mallet, 0.6, vol=0.55), 0)
    add(x, glass(hz("B5"), dur=0.75, vol=0.30, shimmer=0.3), 0.26)
    add(x, pad([hz("G3"), hz("D4"), hz("G4")], 1.0, vol=0.30, attack=0.18), 0)
    add(x, dust(0.6, 0.104), 0.24)
    kit["personal_best"] = master(x, lp=6700)

    x = buf(1.5)                                    # a rare unlock: inhale, then a wide chord blooms
    add(x, air(0.28, 0.10, 600, 4200, rise=True), 0)
    chord = buf(1.25)
    for i, nm in enumerate(["G4", "B4", "D5", "A5"]):
        add(chord, glass(hz(nm), dur=1.2, vol=0.42, attack=0.006, shimmer=0.35), i * 0.018)
    add(chord, pad([hz("G3"), hz("D4"), hz("B4")], 1.2, vol=0.45, attack=0.04), 0)
    add(chord, thump(98, 0.3, vol=0.35, drop=0.8), 0)
    add(x, chord, 0.24)
    add(x, arp(["D6", "E6", "G6"], 0.06, glass, 0.4, vol=0.14), 0.42)
    add(x, dust(0.9, 0.156, density=55), 0.26)
    kit["rare_unlock"] = master(x, lp=7000)


    for name, note, br, d in (("equip_avatar", "G5", 1.0, 0.3),
                              ("equip_arrow", "A5", 0.8, 0.26),
                              ("equip_bomb_skin", "D4", 0.5, 0.34)):
        x = buf(d + 0.06)                           # snapping something on: a tiny "tuk" and one note
        add(x, mallet(hz(note) / 2, dur=0.06, vol=0.35, bright=0.2), 0)
        add(x, mallet(hz(note), dur=d, vol=0.8, bright=br), 0.022)
        kit[name] = master(x, peak=0.74, lp=5900)

    # ---- progress -----------------------------------------------------
    x = buf(0.75)                                   # points added
    add(x, arp(["E5", "G5", "B5"], 0.05, glass, 0.55, vol=0.45, shimmer=0.2), 0)
    add(x, pad([hz("G4"), hz("B4")], 0.7, vol=0.25, attack=0.06), 0)
    kit["leader_points"] = master(x, lp=6700)

    for name, notes in (("leaderboard_row", ["D5", "G5"]),
                        ("leaderboard_row_hi", ["G5", "B5"]),
                        ("leaderboard_row_lo", ["B4", "D5"])):
        x = buf(0.32)                               # one row landing
        add(x, arp(notes, 0.035, mallet, 0.26, vol=0.6), 0)
        kit[name] = master(x, peak=0.74, lp=6500)

    x = buf(0.75)                                   # streak bonus: a quick rising run
    add(x, arp(["B4", "D5", "G5", "B5"], 0.045, glass, 0.45, vol=0.42), 0)
    add(x, glass(hz("D6"), dur=0.5, vol=0.22, shimmer=0.3), 0.2)
    kit["streak_bonus"] = master(x, lp=7000)

    x = buf(0.55)                                   # daily challenge begins
    add(x, mallet(hz("G4"), dur=0.4, vol=0.6), 0)
    add(x, mallet(hz("D5"), dur=0.45, vol=0.6), 0.09)
    kit["daily_start"] = master(x, lp=5900)

    x = buf(1.15)                                   # daily complete
    add(x, arp(["D5", "E5", "G5", "B5"], 0.075, mallet, 0.6, vol=0.5), 0)
    add(x, glass(hz("D6"), dur=0.8, vol=0.25, shimmer=0.35), 0.3)
    add(x, pad([hz("G3"), hz("D4"), hz("B4")], 1.1, vol=0.32, attack=0.2), 0)
    add(x, dust(0.6, 0.104), 0.28)
    kit["daily_complete"] = master(x, lp=6700)

    x = buf(0.7)                                    # streak kept alive
    add(x, arp(["G5", "A5", "B5", "D6"], 0.05, glass, 0.4, vol=0.38), 0)
    kit["daily_streak"] = master(x, lp=7000)

    x = buf(0.8)                                    # daily missed: gentle, not a sad trombone
    add(x, mallet(hz("D4"), dur=0.4, vol=0.55, bright=0.4), 0)
    add(x, mallet(hz("B3"), dur=0.45, vol=0.5, bright=0.3), 0.12)
    add(x, mallet(hz("A3"), dur=0.6, vol=0.45, bright=0.3), 0.26)
    kit["daily_failed"] = master(x, peak=0.64, lp=3100)

    # ---- the word you got right ---------------------------------------
    x = buf(0.5)
    add(x, mallet(hz("B4"), dur=0.25, vol=0.5), 0)
    add(x, mallet(hz("E5"), dur=0.4, vol=0.7), 0.05)
    add(x, glass(hz("B5"), dur=0.3, vol=0.1), 0.06)
    kit["word_correct"] = master(x, lp=6500)

    x = buf(0.55)
    add(x, mallet(hz("D5"), dur=0.25, vol=0.5), 0)
    add(x, mallet(hz("G5"), dur=0.42, vol=0.7), 0.05)
    add(x, glass(hz("D6"), dur=0.35, vol=0.12, shimmer=0.2), 0.06)
    kit["word_correct_alt1"] = master(x, lp=6700)


    # ---- everyday UI: quiet, round, friendly ----------------------------
    # Clicks happen hundreds of times a session, so they are small and soft:
    # a bubble that pops UP (always a happy direction), no hard transient.
    x = buf(0.08)
    add(x, bubble(hz("G5"), hz("B5"), dur=0.06, vol=0.6, attack=0.006), 0)
    kit["ui_hover"] = master(x, peak=0.22, lp=3600)

    for name, a_, b_ in (("ui_click", "D5", "G5"), ("ui_click_hi", "G5", "B5"), ("ui_click_lo", "G4", "D5")):
        x = buf(0.14)
        add(x, bubble(hz(a_), hz(b_), dur=0.12, vol=0.8), 0)
        add(x, mallet(hz(b_), dur=0.1, vol=0.18, bright=0.4), 0.004)
        kit[name] = master(x, peak=0.42, lp=4200)

    x = buf(0.42)                                   # a page sliding in
    add(x, air(0.16, 0.12, 600, 3800, rise=True), 0)
    add(x, arp(["D5", "G5"], 0.05, glass, 0.3, vol=0.5), 0.12)
    kit["ui_page_open"] = master(x, peak=0.45, lp=5000)

    for name, notes in (("ui_dropdown_open", ["B4", "E5"]), ("ui_dropdown_close", ["E5", "B4"])):
        x = buf(0.22)
        add(x, bubble(hz(notes[0]), hz(notes[1]), dur=0.18, vol=0.8), 0)
        kit[name] = master(x, peak=0.38, lp=4200)

    x = buf(0.26)                                   # switch on: up a fifth, bright
    add(x, bubble(hz("G5"), hz("D6"), dur=0.14, vol=0.7), 0)
    add(x, glass(hz("D6"), dur=0.2, vol=0.25), 0.03)
    kit["ui_toggle_on"] = master(x, peak=0.40, lp=5200)
    x = buf(0.22)                                   # switch off: down, but still in key and soft
    add(x, mallet(hz("D5"), dur=0.12, vol=0.6, bright=0.4), 0)
    add(x, mallet(hz("G4"), dur=0.18, vol=0.6, bright=0.3), 0.05)
    kit["ui_toggle_off"] = master(x, peak=0.34, lp=3200)

    x = buf(0.34)                                   # "not quite": a friendly double boop, never a buzzer
    add(x, mallet(hz("B3") * 2, dur=0.14, vol=0.6, bright=0.3), 0)
    add(x, mallet(hz("G4"), dur=0.22, vol=0.6, bright=0.3), 0.1)
    kit["ui_error"] = master(x, peak=0.40, lp=2200)

    x = buf(0.8)                                    # a room is born
    add(x, arp(["G4", "B4", "D5", "G5"], 0.05, glass, 0.5, vol=0.5, shimmer=0.2), 0)
    add(x, pad([hz("G3"), hz("D4")], 0.7, vol=0.3, attack=0.05), 0)
    add(x, dust(0.4, 0.08), 0.15)
    kit["room_create"] = master(x, peak=0.6, lp=6000)

    x = buf(0.62)                                   # you're in
    add(x, bubble(hz("D5"), hz("G5"), dur=0.12, vol=0.6), 0)
    add(x, arp(["B5", "D6"], 0.06, glass, 0.4, vol=0.4), 0.06)
    kit["room_join"] = master(x, peak=0.55, lp=6000)

    x = buf(0.3)                                    # copied!
    add(x, bubble(hz("E5"), hz("G5"), dur=0.1, vol=0.6), 0)
    add(x, bubble(hz("B5"), hz("D6"), dur=0.12, vol=0.6), 0.07)
    kit["room_copy_code"] = master(x, peak=0.42, lp=5000)

    for name, k in (("lobby_player_join", 0), ("lobby_player_join_hi", 2), ("lobby_player_join_lo", -2)):
        sc = ["G4", "A4", "B4", "D5", "E5", "G5", "A5", "B5", "D6", "E6"]
        n1, n2 = sc[3 + k], sc[5 + k]
        x = buf(0.55)                               # someone (or a bot) arrives: "bloop-bing!"
        add(x, bubble(hz(n1), hz(n2), dur=0.14, vol=0.7), 0)
        add(x, glass(hz(sc[7 + k]), dur=0.45, vol=0.4, shimmer=0.25), 0.08)
        kit[name] = master(x, peak=0.5, lp=5600)

    x = buf(0.45)                                   # someone leaves: a soft wave goodbye
    add(x, glass(hz("D5"), dur=0.25, vol=0.5), 0)
    add(x, glass(hz("B4"), dur=0.35, vol=0.45), 0.09)
    kit["lobby_player_leave"] = master(x, peak=0.36, lp=3600)

    x = buf(0.6)                                    # ready!
    add(x, arp(["G5", "B5", "D6"], 0.045, glass, 0.4, vol=0.45, shimmer=0.2), 0)
    add(x, bubble(hz("D5"), hz("G5"), dur=0.12, vol=0.4), 0)
    kit["lobby_ready"] = master(x, peak=0.5, lp=6000)
    x = buf(0.3)
    add(x, bubble(hz("D5"), hz("B4"), dur=0.18, vol=0.7), 0)
    kit["lobby_unready"] = master(x, peak=0.34, lp=3600)

    x = buf(0.5)                                    # your profile card
    add(x, air(0.14, 0.1, 500, 3000, rise=True), 0)
    add(x, arp(["G4", "D5", "B5"], 0.03, glass, 0.4, vol=0.4, shimmer=0.2), 0.1)
    kit["profile_open"] = master(x, peak=0.45, lp=5200)

    # ---- THE CHEST: the emotional peak of the game ---------------------
    x = buf(1.6)                                    # buying a chest: KA-CHING into a sparkling bloom
    add(x, thump(110, 0.2, vol=0.6, drop=0.65), 0)
    for i, nm in enumerate(["B5", "D6", "G5", "E6", "D6"]):  # a fistful of coins hitting the counter
        add(x, glass(hz(nm), dur=0.25, vol=0.32, attack=0.002), 0.01 + i * 0.028 + RNG.random() * 0.01)
    add(x, arp(["G4", "B4", "D5", "G5", "B5", "D6", "G6"], 0.045, glass, 0.6, vol=0.38, shimmer=0.3), 0.16)
    bloom = buf(1.2)
    for nm in ("G4", "B4", "D5", "G5"):
        add(bloom, mallet(hz(nm), dur=1.1, vol=0.35, decay=0.45), 0)
    add(bloom, pad([hz("G3"), hz("D4"), hz("B4"), hz("G4")], 1.2, vol=0.6, attack=0.04), 0)
    add(x, bloom, 0.46)
    add(x, shimmer(1.1, 0.06), 0.42)
    add(x, dust(1.0, 0.2, density=60), 0.2)
    kit["chest_buy"] = master(x, peak=0.84, lp=8000)

    x = buf(2.4)                                    # THE LID: inhale... BURST
    add(x, air(0.22, 0.22, 400, 6000, rise=True), 0)
    hit = 0.2
    add(x, thump(65, 0.55, vol=0.9, drop=0.6), hit)
    big = buf(2.1)
    for i, nm in enumerate(["G3", "D4", "G4", "B4", "D5", "G5", "B5", "D6"]):
        add(big, glass(hz(nm), dur=1.9, vol=0.36 - i * 0.02, attack=0.004, shimmer=0.35, decay=0.7), i * 0.008)
        add(big, mallet(hz(nm), dur=0.8, vol=0.2), i * 0.008)
    add(big, pad([hz("G2") * 2, hz("D4"), hz("G4"), hz("B4")], 2.0, vol=0.8, attack=0.03, release=1.4), 0)
    add(x, big, hit)
    add(x, shimmer(1.9, 0.12, swell=0.03), hit)
    add(x, dust(1.6, 0.26, density=90), hit + 0.02)
    add(x, arp(["G5", "A5", "B5", "D6", "E6", "G6"], 0.05, glass, 0.5, vol=0.22), hit + 0.12)
    kit["chest_open"] = master(x, peak=0.88, lp=8500)

    def fanfare(full):
        # da-da-da DAAAH — a pickup triplet into a held, sparkling chord.
        x = buf(2.8 if full else 1.5)
        pick = ["B4", "D5", "E5"] if full else ["D5", "E5"]
        for i, nm in enumerate(pick):
            add(x, mallet(hz(nm), dur=0.25, vol=0.55), i * 0.09)
            add(x, glass(hz(nm) * 2, dur=0.2, vol=0.15), i * 0.09)
        at = len(pick) * 0.09 + 0.02
        top = ["G4", "B4", "D5", "G5", "B5", "D6"] if full else ["G4", "B4", "D5", "G5"]
        for nm in top:
            add(x, mallet(hz(nm), dur=1.2 if full else 0.8, vol=0.32, decay=0.5), at)
            add(x, glass(hz(nm), dur=2.2 if full else 1.1, vol=0.22, shimmer=0.4, decay=0.8 if full else 0.4), at + 0.01)
        add(x, thump(98, 0.4, vol=0.6, drop=0.7), at)
        add(x, pad([hz("G3"), hz("D4"), hz("B4"), hz("G4")], 2.4 if full else 1.2, vol=0.7 if full else 0.5,
                   attack=0.03, release=1.4 if full else 0.7), at)
        if full:
            add(x, arp(["D6", "E6", "G6"], 0.07, glass, 0.6, vol=0.2), at + 0.35)
            add(x, shimmer(1.8, 0.09), at)
            add(x, dust(1.8, 0.22, density=80), at)
        else:
            add(x, dust(0.9, 0.14, density=50), at)
        return x
    kit["reward_fanfare"] = master(fanfare(True), peak=0.86, lp=8000)
    kit["reward_fanfare_small"] = master(fanfare(False), peak=0.78, lp=7000)
    return kit


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    here = os.path.dirname(os.path.abspath(__file__))
    ap.add_argument("--out", default=os.path.join(here, "..", "public", "audio", "sfx"))
    args = ap.parse_args()
    os.makedirs(args.out, exist_ok=True)
    for name, x in build().items():
        write(os.path.join(args.out, name + ".wav"), x)
        # The game fetches the Opus twin first, then FLAC, then WAV (see FORMATS in game.js).
        import subprocess
        subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", os.path.join(args.out, name + ".wav"),
                        "-c:a", "libopus", "-b:a", "128k", "-application", "audio", os.path.join(args.out, name + ".ogg")], check=True)
        subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", os.path.join(args.out, name + ".wav"),
                        "-c:a", "flac", "-compression_level", "12", os.path.join(args.out, name + ".flac")], check=True)
        print(f"{name:20s} {len(x) / SR:4.2f}s  peak {np.abs(x).max():.2f}")
