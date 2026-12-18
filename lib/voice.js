"use strict";
/* =====================================================================
   SPELLBOMB — studio word voices

   Every dictated word is pre-recorded, offline, by Kokoro-82M (an open-weight
   Apache-2.0 text-to-speech model; scripts/build-word-voices.py makes the
   packs). The server ships the AUDIO, not the text:

     1. When a word has to be spoken, the server calls say(word) and gets back
        an unguessable one-time-ish token. That token, not the word, goes out
        on the socket.
     2. The browser fetches GET /api/voice/say/<token>?v=<voice> and plays
        the bytes.

   So in Everyone Spells — where the whole room is graded on the same word —
   the answer is no longer sitting in the network traffic as plain text. (A
   very determined player could still run speech recognition on the audio;
   that is the same position every listening game is in.)

   There is deliberately NO "give me the audio for word X" endpoint, apart
   from a handful of fixed sample words for the Settings preview. With one, a
   cheater could fingerprint all ~6,000 clips once and look tokens up.

   Pack files (voices/<kokoro-voice>.{bin,json}) are read lazily, and
   only the small index lives in memory; the clips are read off disk per
   request (a few KB each, and the OS page cache does the rest).
   ===================================================================== */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const DIR = path.join(__dirname, "..", "voices");

/* The voices a player can pick. Each reads English words in its `en` voice
   and Spanish-pack words in its `es` voice (a native Spanish speaker, so
   "cerveza" is said the way it is spelled). The first one is the house voice:
   everyone hears it unless they choose otherwise. */
const VOICES = [
  { id: "aria",    name: "Aria",    blurb: "Warm and clear. The SpellBomb voice.", en: "af_heart",   es: "ef_dora" },
  { id: "michael", name: "Michael", blurb: "Calm and low.",                          en: "am_michael", es: "em_alex" },
  { id: "emma",    name: "Emma",    blurb: "British.",                               en: "bf_emma",    es: "ef_dora" }
];
const DEFAULT_VOICE = VOICES[0].id;
const SAMPLE_WORDS = ["spelling", "banana", "rhythm", "spellbomb", "kaleidoscope", "umbrella", "rocket", "puzzle"];

const packs = new Map();   // kokoro voice -> { idx, fd } | null
function pack(kv) {
  if (packs.has(kv)) return packs.get(kv);
  let p = null;
  try {
    const idx = JSON.parse(fs.readFileSync(path.join(DIR, kv + ".json"), "utf8"));
    const fd = fs.openSync(path.join(DIR, kv + ".bin"), "r");
    p = { idx, fd };
  } catch (e) { p = null; }
  packs.set(kv, p);
  return p;
}
function voiceById(id) { return VOICES.find(v => v.id === id) || VOICES[0]; }
function has(kv, word) { const p = pack(kv); return !!(p && Object.prototype.hasOwnProperty.call(p.idx, word)); }
function readClip(kv, word) {
  const p = pack(kv);
  if (!p || !Object.prototype.hasOwnProperty.call(p.idx, word)) return null;
  const [off, len] = p.idx[word];
  const buf = Buffer.allocUnsafe(len);
  fs.readSync(p.fd, buf, 0, len, off);
  return buf;
}

/* Which language a word is read in. `spanish` = the room is playing the
   Spanish pack, so a word both packs share ("chocolate") is read in Spanish;
   anywhere else it is read in English. */
function langOf(word, spanish) {
  const house = VOICES[0];
  if (spanish && has(house.es, word)) return "es";
  if (has(house.en, word)) return "en";
  if (has(house.es, word)) return "es";
  return null;
}

/* ---- tokens ---- */
const TOKEN_TTL_MS = 20 * 60 * 1000;
const TOKEN_CAP = 20000;
const tokens = new Map();  // token -> { word, lang, exp }
function sweep(t) {
  for (const [k, v] of tokens) { if (v.exp > t && tokens.size <= TOKEN_CAP) break; tokens.delete(k); }
}

/* Returns a token for the word, or null when no studio clip exists (the
   caller then falls back to the browser's own voice, which needs the text). */
function say(word, { spanish = false } = {}) {
  if (typeof word !== "string" || !word) return null;
  const lang = langOf(word, spanish);
  if (!lang) return null;
  const t = Date.now();
  sweep(t);
  const token = crypto.randomBytes(12).toString("base64url");
  tokens.set(token, { word, lang, exp: t + TOKEN_TTL_MS });
  return token;
}

/* The clip for a token in the player's voice, falling back to the house
   voice if that voice is missing this word. null = unknown/expired token. */
function clipForToken(token, voiceId) {
  const e = typeof token === "string" ? tokens.get(token) : null;
  if (!e || e.exp < Date.now()) return null;
  const order = [voiceById(voiceId), VOICES[0]];
  for (const v of order) {
    const clip = readClip(v[e.lang], e.word);
    if (clip) return clip;
  }
  return null;
}
function sampleClip(word, voiceId) {
  if (!SAMPLE_WORDS.includes(word)) return null;
  return readClip(voiceById(voiceId).en, word) || readClip(VOICES[0].en, word);
}

/* Public catalogue for the Settings picker: only voices whose packs exist. */
function catalogue() {
  // A voice is offered only once its pack is (nearly) complete, so a half-
  // rendered voice never reads half the words in someone else's voice.
  const house = pack(VOICES[0].en);
  const full = n => house && n >= Object.keys(house.idx).length * 0.98;
  return VOICES.filter((v, i) => { const p = pack(v.en); return p && (i === 0 || full(Object.keys(p.idx).length)); })
    .map(({ id, name, blurb }) => ({ id, name, blurb }));
}
function available() { return !!pack(VOICES[0].en); }
function coverage(words, kv = VOICES[0].en) {
  const missing = words.filter(w => !has(kv, w));
  return { total: words.length, missing };
}

function mount(app) {
  const send = (res, clip) => {
    res.setHeader("Content-Type", "audio/mpeg");
    res.setHeader("Content-Length", clip.length);
    // A token is single-word and short-lived; nothing to gain from caching it,
    // and a shared cache must never keep one.
    res.setHeader("Cache-Control", "private, no-store");
    res.end(clip);
  };
  app.get("/api/voice/voices", (req, res) => {
    res.setHeader("Cache-Control", "public, max-age=300");
    res.json({ voices: catalogue(), default: DEFAULT_VOICE, samples: SAMPLE_WORDS });
  });
  app.get("/api/voice/say/:token", (req, res) => {
    const clip = clipForToken(req.params.token, String(req.query.v || ""));
    if (!clip) return res.status(404).end();
    send(res, clip);
  });
  app.get("/api/voice/sample/:voice/:word", (req, res) => {
    const clip = sampleClip(String(req.params.word), String(req.params.voice));
    if (!clip) return res.status(404).end();
    res.setHeader("Content-Type", "audio/mpeg");
    res.setHeader("Cache-Control", "public, max-age=86400");
    res.end(clip);
  });
}

module.exports = {
  VOICES, DEFAULT_VOICE, SAMPLE_WORDS,
  say, clipForToken, sampleClip, catalogue, available, coverage, langOf, mount,
  _tokens: tokens
};
