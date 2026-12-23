"use strict";
/* =====================================================================
   SPELLBOMB — client code, minified and pre-compressed at boot

   The client is ~1.4 MB of hand-written JS and CSS. Shipped as written, a
   phone on a slow connection spends seconds just pulling comments and
   whitespace. This shrinks every /js and /css file once, when the server
   starts (no build step to forget, nothing extra committed):

     1. esbuild minifies it. Scripts are plain globals shared across files and
        index.html, so top-level names are left exactly as they are; only
        local names, whitespace and comments go.
     2. Each result is Brotli- and gzip-compressed once and served straight
        from memory with the right Content-Encoding. Boot uses a quick Brotli
        level so the server is up in well under a second even on a tiny CPU;
        upgrade() then recompresses at maximum quality in the background
        (about 10% smaller again) and swaps the bytes in when each is ready.

   If esbuild is missing or a file fails to minify, that file is served as
   written. SB_NO_MINIFY=1 turns the whole thing off (for debugging).
   ===================================================================== */
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const crypto = require("crypto");

let esbuild = null;
try { esbuild = require("esbuild"); } catch (e) { esbuild = null; }

const TYPES = { ".js": "application/javascript; charset=UTF-8", ".css": "text/css; charset=UTF-8" };

function compress(buf, fast) {
  return {
    br: zlib.brotliCompressSync(buf, { params: {
      [zlib.constants.BROTLI_PARAM_QUALITY]: fast ? 5 : 9,
      [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_TEXT,
      [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buf.length
    } }),
    gz: zlib.gzipSync(buf, { level: fast ? 6 : 9 })
  };
}

function minify(src, ext, file) {
  if (!esbuild || process.env.SB_NO_MINIFY === "1") return src;
  try {
    const out = esbuild.transformSync(src, {
      loader: ext === ".css" ? "css" : "js",
      minify: true,
      // Plain scripts, not modules: keep the language level as written and
      // never touch top-level names (other files and inline handlers use them).
      target: "es2019",
      legalComments: "none",
      charset: "utf8"
    });
    return out.code;
  } catch (e) {
    console.error(`[assets] could not minify ${file}, serving it as written:`, e.message.split("\n")[0]);
    return src;
  }
}

/* Builds the in-memory pack for public/js, public/css and public/vendor (which
   is already minified, so it is only compressed). `fast` trades a
   few percent of size for speed (dev reloads). */
function build(publicDir, { fast = false } = {}) {
  const files = new Map();
  let before = 0, after = 0;
  for (const dir of ["js", "css", "vendor"]) {
    const abs = path.join(publicDir, dir);
    if (!fs.existsSync(abs)) continue;
    for (const name of fs.readdirSync(abs).sort()) {
      const ext = path.extname(name);
      if (!TYPES[ext]) continue;
      const src = fs.readFileSync(path.join(abs, name), "utf8");
      const body = Buffer.from(dir === "vendor" ? src : minify(src, ext, dir + "/" + name), "utf8");
      const { br, gz } = compress(body, fast);
      before += Buffer.byteLength(src);
      after += br.length;
      files.set(`/${dir}/${name}`, {
        type: TYPES[ext], body, br, gz,
        etag: '"' + crypto.createHash("sha1").update(body).digest("base64url").slice(0, 16) + '"'
      });
    }
  }
  return { files, before, after, minified: !!esbuild && process.env.SB_NO_MINIFY !== "1" };
}

/* Recompress every file at Brotli's maximum quality, off the main thread
   (zlib's async API runs on libuv's pool), one file at a time so a live
   game never competes with it for more than one core. */
async function upgrade(pack) {
  const { promisify } = require("util");
  const brotli = promisify(zlib.brotliCompress);
  for (const f of pack.files.values()) {
    try {
      const br = await brotli(f.body, { params: {
        [zlib.constants.BROTLI_PARAM_QUALITY]: 11,
        [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_TEXT,
        [zlib.constants.BROTLI_PARAM_SIZE_HINT]: f.body.length
      } });
      if (br.length < f.br.length) { pack.after -= f.br.length - br.length; f.br = br; }
    } catch (e) { /* keep the quick version */ }
  }
  return pack;
}

/* The page itself: comments out, then compressed once instead of per request.
   index.html is heavily commented on purpose and none of that is for players. */
function page(html, { fast = false } = {}) {
  const lean = html.replace(/<!--(?!\[if)[\s\S]*?-->\n?/g, "").replace(/\n\s*\n+/g, "\n");
  const body = Buffer.from(lean, "utf8");
  return { type: "text/html; charset=UTF-8", body, ...compress(body, fast),
    etag: '"' + crypto.createHash("sha1").update(body).digest("base64url").slice(0, 16) + '"' };
}

/* Sends one packed file in the best encoding the browser takes. */
function send(req, res, f) {
  res.setHeader("Content-Type", f.type);
  res.setHeader("Vary", "Accept-Encoding");
  res.setHeader("ETag", f.etag);
  if (req.headers["if-none-match"] === f.etag) return res.status(304).end();
  const accept = String(req.headers["accept-encoding"] || "");
  let body = f.body;
  if (/\bbr\b/.test(accept)) { body = f.br; res.setHeader("Content-Encoding", "br"); }
  else if (/\bgzip\b/.test(accept)) { body = f.gz; res.setHeader("Content-Encoding", "gzip"); }
  res.setHeader("Content-Length", body.length);
  if (req.method === "HEAD") return res.end();
  res.end(body);
}

/* Express middleware serving the pack. Anything not in it falls through. */
function middleware(getPack) {
  return (req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") return next();
    const pack = getPack();
    const f = pack && pack.files.get(req.path);
    if (!f) return next();
    send(req, res, f);
  };
}

module.exports = { build, page, send, upgrade, middleware };
