"use strict";
/* Load speed: the client code is minified and pre-compressed at boot
   (lib/asset-pack.js), and every sound effect has a lossless FLAC twin that
   the game fetches first. */
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const ASSETS = require("../lib/asset-pack.js");

let passed = 0, failed = 0;
function t(name, fn) {
  try { fn(); passed++; console.log("  ✅ " + name); }
  catch (e) { failed++; console.log("  ❌ " + name + "\n     " + e.message); }
}
const PUBLIC = path.join(__dirname, "..", "public");
console.log("\nload speed");

const pack = ASSETS.build(PUBLIC, { fast: true });

t("every /js and /css file is in the pack", () => {
  for (const dir of ["js", "css"]) for (const f of fs.readdirSync(path.join(PUBLIC, dir))) {
    if (/\.(js|css)$/.test(f)) assert.ok(pack.files.has(`/${dir}/${f}`), dir + "/" + f);
  }
});

t("the pack is minified and much smaller than the source", () => {
  assert.ok(pack.minified, "esbuild is installed and minifying");
  const game = pack.files.get("/js/game.js");
  const src = fs.statSync(path.join(PUBLIC, "js", "game.js")).size;
  assert.ok(game.body.length < src * 0.6, `game.js minified to ${game.body.length} of ${src} bytes`);
  assert.ok(pack.after < pack.before * 0.2, "under a fifth of the source over the wire");
});

t("compressed bytes decode back to the minified file", () => {
  const f = pack.files.get("/css/style.css");
  assert.ok(zlib.brotliDecompressSync(f.br).equals(f.body));
  assert.ok(zlib.gunzipSync(f.gz).equals(f.body));
});

t("top-level names survive minification (other files and index.html call them)", () => {
  const code = pack.files.get("/js/game.js").body.toString();
  for (const name of ["function speak(", "function unlockAudio(", "function showScreen("]) {
    assert.ok(code.includes(name), name + " is still there by name");
  }
});

t("every minified script still parses", () => {
  const vm = require("vm");
  for (const [p, f] of pack.files) if (p.endsWith(".js")) new vm.Script(f.body.toString(), { filename: p });
});

t("every sound effect has a FLAC twin", () => {
  const dir = path.join(PUBLIC, "audio", "sfx");
  const names = fs.readdirSync(dir);
  const missing = names.filter(n => n.endsWith(".wav") && !names.includes(n.replace(/\.wav$/, ".flac")));
  assert.deepStrictEqual(missing, [], "run scripts/build-reward-sfx.py, or ffmpeg -i x.wav -c:a flac x.flac");
});

t("FLAC twins are real FLAC, and the set is far smaller than the WAVs", () => {
  const dir = path.join(PUBLIC, "audio", "sfx");
  let flac = 0, wav = 0;
  for (const n of fs.readdirSync(dir).filter(n => n.endsWith(".flac"))) {
    const b = fs.readFileSync(path.join(dir, n));
    assert.strictEqual(b.slice(0, 4).toString(), "fLaC", n);
    flac += b.length; wav += fs.statSync(path.join(dir, n.replace(/\.flac$/, ".wav"))).size;
  }
  assert.ok(flac < wav * 0.75, `FLAC ${flac} vs WAV ${wav} bytes`);
});

t("every sound effect has an Opus twin, and the set is under half the FLACs", () => {
  const dir = path.join(PUBLIC, "audio", "sfx");
  let ogg = 0, flac = 0;
  for (const n of fs.readdirSync(dir).filter(n => n.endsWith(".flac"))) {
    const b = fs.readFileSync(path.join(dir, n.replace(/\.flac$/, ".ogg")));   // throws, naming the file, if missing
    assert.strictEqual(b.slice(0, 4).toString(), "OggS", n);
    ogg += b.length; flac += fs.statSync(path.join(dir, n)).size;
  }
  assert.ok(ogg < flac * 0.5, `Opus ${ogg} vs FLAC ${flac} bytes`);
});

t("the page is sent without its comments, and with everything else", () => {
  const html = fs.readFileSync(path.join(PUBLIC, "index.html"), "utf8");
  const sent = ASSETS.page(html).body.toString();
  assert.ok(!sent.includes("<!--"), "no comments on the wire");
  const count = (s, re) => (s.match(re) || []).length;
  const bare = html.replace(/<!--[\s\S]*?-->/g, "");
  for (const re of [/\sid="/g, /<script/g, /<\/section>/g]) assert.strictEqual(count(sent, re), count(bare, re), String(re));
});

t("the page uses the minified socket.io client", () => {
  const html = fs.readFileSync(path.join(PUBLIC, "index.html"), "utf8");
  assert.ok(html.includes("/socket.io/socket.io.min.js"));
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
