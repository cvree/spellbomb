"use strict";
/* The studio word voices (lib/voice.js, voices/*).
   Pins: every dictatable word has a recording in the house voice, the server
   hands out tokens instead of text, tokens resolve to the right clip, and
   there is no endpoint that maps a word to its audio (beyond the fixed
   Settings samples), which is what keeps the clips from being fingerprinted. */
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const W = require("../words.js");
const { DAILY_RARE } = require("../lib/daily-words.js");
const VOICE = require("../lib/voice.js");

let passed = 0, failed = 0;
function t(name, fn) {
  try { fn(); passed++; console.log("  ✅ " + name); }
  catch (e) { failed++; console.log("  ❌ " + name + "\n     " + e.message); }
}
const HOUSE = VOICE.VOICES[0];
const readIdx = kv => JSON.parse(fs.readFileSync(path.join(__dirname, "..", "voices", kv + ".json"), "utf8"));
const isMp3 = b => b && b.length > 200 && b[0] === 0xff && (b[1] & 0xe0) === 0xe0;

const english = new Set(), spanish = new Set();
for (const cat of Object.keys(W.WORDS)) {
  const into = (W.PACK_LANG && W.PACK_LANG[cat]) === "es" ? spanish : english;
  for (const w of W.wordsOf(cat)) into.add(w);
}
for (const w of DAILY_RARE) english.add(w);
for (const w of VOICE.SAMPLE_WORDS) english.add(w);

console.log("\nstudio word voices");

t("the house voice is first, and it is the default", () => {
  assert.strictEqual(VOICE.DEFAULT_VOICE, HOUSE.id);
  assert.ok(VOICE.available(), "the house voice pack is present");
  assert.strictEqual(VOICE.catalogue()[0].id, HOUSE.id);
});

t("every English word has a recording in the house voice", () => {
  const idx = readIdx(HOUSE.en);
  const missing = [...english].filter(w => !(w in idx));
  assert.deepStrictEqual(missing.slice(0, 20), [],
    `${missing.length} word(s) have no recording. Render them with:\n` +
    "       node scripts/word-voice-list.js > /tmp/words.json && /opt/kvenv/bin/python scripts/build-word-voices.py /tmp/words.json");
});

t("every Spanish-pack word has a recording in the Spanish voice", () => {
  const idx = readIdx(HOUSE.es);
  const missing = [...spanish].filter(w => !(w in idx));
  assert.deepStrictEqual(missing.slice(0, 20), [], `${missing.length} Spanish word(s) have no recording`);
});

t("every listed voice has its packs on disk", () => {
  for (const v of VOICE.catalogue()) {
    const full = VOICE.VOICES.find(x => x.id === v.id);
    readIdx(full.en); readIdx(full.es);
  }
});

t("say() returns an opaque token, never the word", () => {
  const word = "rhythm";
  const tok = VOICE.say(word);
  assert.ok(typeof tok === "string" && tok.length >= 16, "a token came back");
  assert.ok(!tok.toLowerCase().includes(word), "the token does not contain the word");
  assert.notStrictEqual(VOICE.say(word), tok, "a fresh token every time, so tokens cannot be matched up");
});

t("a token resolves to an MP3 clip, in any voice", () => {
  const tok = VOICE.say("rhythm");
  for (const v of VOICE.catalogue()) assert.ok(isMp3(VOICE.clipForToken(tok, v.id)), v.id + " serves an MP3");
  assert.ok(isMp3(VOICE.clipForToken(tok, "no-such-voice")), "an unknown voice falls back to the house voice");
  assert.strictEqual(VOICE.clipForToken("forged-token-xyz", HOUSE.id), null, "a made-up token gets nothing");
});

t("the Spanish pack is read by the Spanish voice in a Spanish room", () => {
  const w = [...spanish].find(x => !english.has(x));
  assert.strictEqual(VOICE.langOf(w, true), "es");
  const shared = [...spanish].find(x => english.has(x));
  if (shared) {
    assert.strictEqual(VOICE.langOf(shared, true), "es", "a shared word is Spanish in the Spanish pack");
    assert.strictEqual(VOICE.langOf(shared, false), "en", "…and English everywhere else");
  }
});

t("a word with no recording gets no token (the caller falls back to text)", () => {
  assert.strictEqual(VOICE.say("qqzzxxnotaword"), null);
});

t("only the fixed sample words can be fetched by name", () => {
  assert.ok(isMp3(VOICE.sampleClip("spelling", HOUSE.id)));
  assert.strictEqual(VOICE.sampleClip("onomatopoeia", HOUSE.id), null, "a game word cannot be fetched by name");
});

t("the server never sends Everyone Spells text when a recording exists", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
  const esCalls = src.match(/speakPayload\(room, (?:word|room\.es\.word|es\.word), \{ reveal: false/g) || [];
  assert.ok(esCalls.length >= 4, "the round start, both resyncs and the re-listen all withhold the text (" + esCalls.length + ")");
  assert.ok(!/emit\("speak_word", \{/.test(src), "every speak_word goes through speakPayload");
});

t("the packs stay a sensible size", () => {
  const dir = path.join(__dirname, "..", "voices");
  const total = fs.readdirSync(dir).filter(f => f.endsWith(".bin")).reduce((n, f) => n + fs.statSync(path.join(dir, f)).size, 0);
  assert.ok(total < 95e6, "all voice packs together are under 95 MB (" + (total / 1e6).toFixed(1) + " MB)");
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
