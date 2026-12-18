#!/usr/bin/env python3
"""Render every SpellBomb word in the studio voices, offline, for free.

The voices come from Kokoro-82M (https://huggingface.co/hexgrad/Kokoro-82M),
an open-weight text-to-speech model released under Apache 2.0, so the audio
it makes can ship in the game with no fee and no account. It runs on a CPU.

Output, per voice (see lib/voice.js for how the server reads it):
    voices/<kokoro-voice>.bin   every clip, MP3 (CBR, mono, 24 kHz), back to back
    voices/<kokoro-voice>.json  { word: [byteOffset, byteLength], ... }

Words already in a pack are kept, so after a word-bank edit only the new
words are rendered. Pass --force to redo everything.

Setup (once):
    python3.12 -m venv /opt/kvenv
    /opt/kvenv/bin/pip install kokoro soundfile "misaki[en]"
    apt-get install espeak-ng ffmpeg       # espeak-ng: fallback for rare words
Run:
    node scripts/word-voice-list.js > /tmp/words.json
    /opt/kvenv/bin/python scripts/build-word-voices.py /tmp/words.json [--jobs 4] [--voices af_heart,...]
"""
import argparse, json, os, subprocess, sys, tempfile
from concurrent.futures import ProcessPoolExecutor

import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "voices")
RATE = 24000

# Kokoro voice -> (language code for the pipeline, words it reads)
# a = American English, b = British English, e = Spanish.
VOICES = {
    "af_heart":   ("a", "en"),   # the house voice: warm, clear, the best-rated Kokoro voice
    "am_michael": ("a", "en"),
    "bf_emma":    ("b", "en"),
    "ef_dora":    ("e", "es"),
    "em_alex":    ("e", "es"),
}
# Dictation pace: a touch slower than conversation, the way a spelling bee
# pronouncer reads, without sounding dragged.
SPEED = {"a": 0.9, "b": 0.9, "e": 0.88}
# What to SAY when the plain spelling would be read wrong. The answer is
# always the real spelling; this only changes the sound.
SAY = {
    "spellbomb": "Spell bomb",
}

_pipes = {}


def pipe(lang):
    if lang not in _pipes:
        from kokoro import KPipeline
        _pipes[lang] = KPipeline(lang_code=lang, repo_id="hexgrad/Kokoro-82M")
    return _pipes[lang]


def text_for(entry):
    w = entry["word"]
    if w in SAY:
        return SAY[w]
    if entry.get("proper"):
        return " ".join(p[:1].upper() + p[1:] for p in w.split(" "))
    return w


def trim_and_level(audio):
    """Cut the silence Kokoro leaves around a word, then level it so every
    word in every voice lands at the same loudness."""
    a = np.asarray(audio, dtype=np.float32)
    if a.size == 0:
        return a
    env = np.abs(a)
    thr = max(env.max() * 0.02, 1e-4)
    idx = np.where(env > thr)[0]
    if idx.size:
        lo = max(idx[0] - int(0.03 * RATE), 0)
        hi = min(idx[-1] + int(0.08 * RATE), a.size)
        a = a[lo:hi]
    # RMS levelling on the voiced part, with a peak ceiling.
    voiced = a[np.abs(a) > thr] if np.any(np.abs(a) > thr) else a
    rms = float(np.sqrt(np.mean(voiced ** 2))) or 1e-6
    a = a * (0.16 / rms)
    peak = float(np.abs(a).max()) or 1.0
    if peak > 0.89:
        a = a * (0.89 / peak)
    # 12 ms fades so a clip never starts or ends on a click.
    f = min(int(0.012 * RATE), a.size // 2)
    if f > 0:
        ramp = np.linspace(0, 1, f, dtype=np.float32)
        a[:f] *= ramp
        a[-f:] *= ramp[::-1]
    pad = np.zeros(int(0.04 * RATE), dtype=np.float32)
    return np.concatenate([pad, a, pad])


# The house voice gets a little more bitrate; the alternates stay lean so the
# whole set fits comfortably in the repository.
BITRATE = {"af_heart": "40k"}


def encode_mp3(audio, bitrate="32k"):
    pcm = (np.clip(audio, -1, 1) * 32767).astype("<i2").tobytes()
    r = subprocess.run(
        ["ffmpeg", "-hide_banner", "-loglevel", "error", "-f", "s16le", "-ar", str(RATE), "-ac", "1",
         "-i", "pipe:0", "-c:a", "libmp3lame", "-b:a", bitrate, "-write_xing", "0", "-id3v2_version", "0",
         "-f", "mp3", "pipe:1"],
        input=pcm, capture_output=True, check=True)
    return r.stdout


def render(job):
    voice, entry = job
    lang, _ = VOICES[voice]
    try:
        import torch
        torch.set_num_threads(1)
    except Exception:
        pass
    chunks = []
    for _, _, audio in pipe(lang)(text_for(entry), voice=voice, speed=SPEED[lang]):
        if audio is None:
            continue
        chunks.append(audio.numpy() if hasattr(audio, "numpy") else np.asarray(audio))
    if not chunks:
        return voice, entry["word"], None
    return voice, entry["word"], encode_mp3(trim_and_level(np.concatenate(chunks)), BITRATE.get(voice, "32k"))


def load_pack(voice):
    idx_path = os.path.join(OUT, voice + ".json")
    bin_path = os.path.join(OUT, voice + ".bin")
    if not (os.path.exists(idx_path) and os.path.exists(bin_path)):
        return {}
    idx = json.load(open(idx_path))
    blob = open(bin_path, "rb").read()
    return {w: blob[o:o + n] for w, (o, n) in idx.items()}


def save_pack(voice, clips):
    os.makedirs(OUT, exist_ok=True)
    idx, parts, off = {}, [], 0
    for w in sorted(clips):
        b = clips[w]
        idx[w] = [off, len(b)]
        parts.append(b)
        off += len(b)
    with tempfile.NamedTemporaryFile(dir=OUT, delete=False) as f:
        f.write(b"".join(parts))
    os.chmod(f.name, 0o644)
    os.replace(f.name, os.path.join(OUT, voice + ".bin"))
    # Index next to the blob, written atomically too: a run killed mid-save
    # must never leave an index that disagrees with its blob.
    with tempfile.NamedTemporaryFile("w", dir=OUT, delete=False, encoding="utf-8") as f:
        json.dump(idx, f, separators=(",", ":"), sort_keys=True, ensure_ascii=False)
    os.chmod(f.name, 0o644)
    os.replace(f.name, os.path.join(OUT, voice + ".json"))


def main():
    global OUT
    ap = argparse.ArgumentParser()
    ap.add_argument("words")
    ap.add_argument("--jobs", type=int, default=os.cpu_count() or 2)
    ap.add_argument("--voices", default=",".join(VOICES))
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--out", default=OUT, help="output folder (default voices/)")
    ap.add_argument("--prune", action="store_true", help="drop clips for words no longer in the list")
    args = ap.parse_args()
    OUT = args.out
    entries = json.load(open(args.words))
    voices = [v for v in args.voices.split(",") if v]
    for voice in voices:
        lang, reads = VOICES[voice]
        wanted = [e for e in entries if e["lang"] == reads]
        clips = {} if args.force else load_pack(voice)
        if args.prune:
            keep = {e["word"] for e in wanted}
            clips = {w: b for w, b in clips.items() if w in keep}
        todo = [(voice, e) for e in wanted if e["word"] not in clips]
        print(f"{voice}: {len(wanted)} words, {len(todo)} to render", flush=True)
        done = 0
        with ProcessPoolExecutor(max_workers=args.jobs) as ex:
            for v, w, mp3 in ex.map(render, todo, chunksize=8):
                done += 1
                if mp3:
                    clips[w] = mp3
                else:
                    print(f"  ! no audio for {w}", flush=True)
                if done % 250 == 0:
                    print(f"  {voice} {done}/{len(todo)}", flush=True)
                    save_pack(voice, clips)
        save_pack(voice, clips)
        size = sum(len(b) for b in clips.values())
        print(f"{voice}: {len(clips)} clips, {size / 1e6:.1f} MB", flush=True)


if __name__ == "__main__":
    sys.exit(main())
