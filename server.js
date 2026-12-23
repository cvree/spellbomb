"use strict";
/* =====================================================================
   SPELLBOMB — live multiplayer server
   Authoritative game state lives here. Clients are dumb renderers that
   send intents (join, start, answer, repeat) and receive state + event
   broadcasts. Timers (fuse, turn) run server-side so everyone sees the
   same bomb at the same time.
   ===================================================================== */
const express = require("express");
const http = require("http");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const compression = require("compression");
const { Server } = require("socket.io");
const {
  cleanName, sanitizeSettings, nameEasterEgg,
  todayKey, yesterdayKey, msToNextDailyReset,
  thisWeekKey, msToNextWeeklyReset,
  nextStreak, PER_WORD_MS_CAP, perWordMs,
  RESTORE_CAPS, clampNum,
  BOT_LEVELS, BOT_LEVEL_KEYS, BOT_NAME_POOL, botPlan, botWrongGuess, botTypingFrames,
  pickRoast, pickPraise,
  // leaderboardRank is still used by the DAILY CHALLENGE board, which ranks by
  // today's puzzle score rather than LP and is not one of the three LP scopes.
  leaderboardEligible, leaderboardRank,
  QUICK_RESPONSES, EMOTES, EMOTE_EFFECTS, FREE_EMOTE_IDS, EMOTE_COOLDOWN_MS, MAX_EQUIPPED_EMOTES,
  validateEmote, emoteUnlocked, unlockedEmoteIds, sanitizeEquippedEmotes
} = require("./lib/rules");
const { dailyWords } = require("./lib/daily-words");
const { meaningFor } = require("./lib/word-meanings");
const DIFF = require("./lib/difficulty");
/* ---------------- the solo & retention stack ----------------
   GAUNTLET  the press-your-luck solo mode the Daily unlocks — all of its
             tuning, scoring and run state transitions, as pure functions.
   COMEBACK  what a returning player is owed. Never what they lost.
   WDIFF     the spelling-difficulty score, used here to build the Gauntlet's
             escalating word ladder out of the existing bank. */
const GAUNTLET = require("./lib/gauntlet");
const COMEBACK = require("./lib/comeback");
const WDIFF = require("./lib/word-difficulty");
/* ---------------- the reward stack ----------------
   PERIOD    what "today" and "this week" mean, in real Pacific time.
   RANK      the ONE ranking service — every board in the game comes from it.
   CATALOG   every reward tier and prize cosmetic, as data.
   LEDGER    the grant rows: minted once, claimed once, kept as history.
   SETTLE    frozen period snapshots -> grants; achievement bars -> grants.
   ACH       the achievement definitions.
   Nothing in this file invents a rank, a period boundary or a reward value. */
const PERIOD = require("./lib/period");
const RANK = require("./lib/ranking");
const CATALOG = require("./lib/reward-catalog");
const LEDGER = require("./lib/reward-ledger");
const SETTLE = require("./lib/settlement");
const GOALS = require("./lib/goals");
const ACH = require("./lib/achievements");
/* ECONOMY — every chest, price, drop table, pity rule and farming guard lives
   in lib/economy.js. Nothing in this file invents an economy number. */
const ECON = require("./lib/economy");
/* DISCORD — the Activity's server half: OAuth exchange, signed identities,
   and the pid namespace a Discord player's profile lives in. Everything
   Discord-specific is in lib/discord.js; what is left in this file is the
   wiring (routes, the two socket events, the instance -> room map). Unset
   credentials mean DISCORD.ENABLED is false and none of it does anything. */
const DISCORD = require("./lib/discord");
/* WORD RUSH — the 60-second honeycomb race. The rules (scoring, heat, the
   announcer, the awards, the word wall) are a pure module; the puzzle book is
   generated offline by scripts/build-rush-puzzles.js and shipped as data, so
   nothing on a request path ever searches a dictionary. */
const RUSH = require("./lib/word-rush");
const TWITCH = require("./lib/twitch");
const RUSH_PUZZLES = require("./lib/rush-puzzles");
const VOICE = require("./lib/voice");
const ASSETS = require("./lib/asset-pack");

// All bot randomness routes through this so a test can force a deterministic
// game (see the SPELLBOMB_TEST hook at the bottom of this file).
let botRng = Math.random;

// CORS: wide open ("*") by default so every hosting method this project
// documents (same-machine LAN play, localtunnel, Render, Railway, Fly.io —
// all with unpredictable or dynamic origins) keeps working with zero setup.
// Set ALLOWED_ORIGINS (comma-separated) in production to restrict this to
// your real domain(s) instead — see README's "Production hardening" section.
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || "").split(",").map(s => s.trim()).filter(Boolean);
/* When ALLOWED_ORIGINS is set, the Discord Activity still has to get in: its
   page is served from https://<application id>.discordsays.com, an origin the
   operator has no way to know in advance. Rather than making them guess it,
   any Discord proxy origin is accepted whenever the Activity is configured —
   and only then. Unset ALLOWED_ORIGINS stays "*", as before. */
const CORS_ORIGIN = ALLOWED_ORIGINS.length
  ? (origin, cb) => {
      const ok = !origin                                   // same-origin / non-browser client
        || ALLOWED_ORIGINS.includes(origin)
        || (DISCORD.ENABLED && DISCORD.isDiscordProxyOrigin(origin));
      cb(ok ? null : new Error("Origin not allowed"), ok);
    }
  : "*";

const app = express();
const server = http.createServer(app);

/* =====================================================================
   THE /.proxy PREFIX (Discord Activities)
   =====================================================================
   Inside Discord the game is not loaded from our domain. It is loaded from
   <application id>.discordsays.com, and Discord's proxy forwards it here
   according to the URL mappings configured in the developer portal. The
   documented way for the page to reach its own backend through that proxy
   is to prefix the path with "/.proxy" — so the client asks for
   /.proxy/socket.io/... and /.proxy/api/discord/token.

   Whether that prefix survives the trip to us depends on how the mapping is
   configured, and the answer is not ours to control. So we accept it either
   way: strip a leading /.proxy off every incoming request and the rest of
   the server — routes, static files, Socket.IO's own path matching, the
   cache policy — never has to know Discord exists.

   This has to happen before ANY listener runs, and Socket.IO installs its
   own 'request'/'upgrade' listeners ahead of Express's when it attaches (it
   captures the existing ones and calls them only on a miss). Wrapping emit()
   is the one hook that is guaranteed to run first for both events, which is
   what makes the WebSocket upgrade work and not just the HTTP polling. */
const PROXY_PREFIX = "/.proxy";
const rawEmit = server.emit.bind(server);
server.emit = function (event, ...args) {
  if (event === "request" || event === "upgrade") {
    const req = args[0];
    if (req && typeof req.url === "string" && req.url.startsWith(PROXY_PREFIX + "/")) {
      req.url = req.url.slice(PROXY_PREFIX.length);
    }
  }
  return rawEmit(event, ...args);
};

const io = new Server(server, { cors: { origin: CORS_ORIGIN } });
// Render (and every PaaS this deploys to) terminates TLS at a reverse proxy
// and forwards the real scheme in X-Forwarded-Proto. "1" trusts exactly that
// one hop — enough for req.protocol/req.secure to be truthful, without
// trusting a client-supplied X-Forwarded-For chain. Nothing security-critical
// reads req.ip: the per-IP socket cap parses the socket handshake itself.
app.set("trust proxy", 1);
app.use(compression());

/* =====================================================================
   HTTPS + SECURITY HEADERS
   ===================================================================== */
/* HTTPS is OPT-IN (FORCE_HTTPS=1), not on-by-default, because the README's
   headline setup is LAN play over plain http://<your-ip>:3000 — defaulting
   this on would break the living-room case the game is built for. Turn it on
   for a real public deploy; behind Render's proxy it costs one redirect. */
const FORCE_HTTPS = process.env.FORCE_HTTPS === "1";
// Host part of SITE_URL, when set — the only hostname this server will ever
// redirect a player TO. Unset means "wherever they already were".
const CANONICAL_HOST = (() => {
  try { return process.env.SITE_URL ? new URL(process.env.SITE_URL).host : null; }
  catch { return null; }   // a malformed SITE_URL must not take the server down
})();
// Who may put this page in an <iframe>. Discord Activities ARE the web client
// running inside Discord's iframe, so the allowlist ships Discord-ready; a
// deploy that wants to forbid embedding entirely can set FRAME_ANCESTORS='self'.
// discordsays.com is the proxy origin the Activity itself is served from —
// on some clients the game ends up one frame deeper than discord.com, and
// frame-ancestors checks the whole chain, not just the top of it.
const FRAME_ANCESTORS = process.env.FRAME_ANCESTORS ||
  "'self' https://discord.com https://*.discord.com https://*.discordsays.com";
app.use((req, res, next) => {
  if (FORCE_HTTPS && req.protocol !== "https" && req.path !== "/healthz" && req.headers.host) {
    // /healthz is exempt: a platform health check may hit the container over
    // plain http internally, and a redirect there reads as an unhealthy service.
    // The redirect target prefers SITE_URL's host over the request's own Host
    // header, which is client-controllable — otherwise this is a redirector
    // that will bounce a visitor to any hostname an attacker puts in Host.
    return res.redirect(308, `https://${CANONICAL_HOST || req.headers.host}${req.originalUrl}`);
  }
  // HSTS only on connections that are already secure. Sending it over http is
  // meaningless, and sending it from a LAN dev box would poison that hostname
  // in the developer's browser for a year.
  if (req.secure) res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=(), usb=()");
  // frame-ancestors REPLACES the old X-Frame-Options: SAMEORIGIN. The two say
  // contradictory things once Discord is allowed, and X-Frame-Options has no
  // syntax for "this origin plus that one" — CSP is the only header that can
  // express it. Deliberately a frame-ancestors-ONLY policy: a full CSP
  // (script-src/style-src) would need an audit of the page's inline styles
  // and the WebGL vendor libs first, and a wrong one fails silently in a
  // player's browser. That audit is its own task; this is the embedding fix.
  res.setHeader("Content-Security-Policy", `frame-ancestors ${FRAME_ANCESTORS}`);
  next();
});

/* =====================================================================
   ASSET VERSIONING + CACHE POLICY
   ===================================================================== */
/* The problem this solves: every asset used to be served with a flat
   max-age=1h. For js/css that is a correctness bug, not just a slow load —
   for up to an hour after a deploy a returning player runs the OLD client
   against the NEW server, with no revalidation until the window expires.
   For the ~10MB of audio/fonts/vendor libs (which never change between
   deploys) it is pure waste: a revalidation round-trip per file per hour.

   The fix is the standard two-bucket split, with no build step:
     - index.html is never cached; it is cheap and it names everything else.
     - Its /js and /css references get a ?v=<hash-of-those-files> stamp, so a
       deploy changes the URL. A stamped URL is immutable for a year.
     - Media keeps a plain max-age (see cachePolicy) — long enough to stop
       the hourly round-trips, short enough that swapped art lands on its own. */
const PUBLIC_DIR = path.join(__dirname, "public");
const INDEX_HTML = path.join(PUBLIC_DIR, "index.html");
const IS_PROD = process.env.NODE_ENV === "production";
let assetCache = null;      // { version, html, builtAt }

function hashOfClientCode() {
  const h = crypto.createHash("sha1");
  for (const dir of ["js", "css"]) {
    const abs = path.join(PUBLIC_DIR, dir);
    if (!fs.existsSync(abs)) continue;
    // Sorted so the hash depends on the files' CONTENT, never on readdir order.
    for (const name of fs.readdirSync(abs).sort()) {
      h.update(name);
      h.update(fs.readFileSync(path.join(abs, name)));
    }
  }
  h.update(fs.readFileSync(INDEX_HTML));
  return h.digest("hex").slice(0, 10);
}

function buildIndex() {
  const version = hashOfClientCode();
  // Only /js and /css are stamped: they are the deploy-coupled pair, and they
  // are the ones index.html names. Media is handled by cachePolicy instead.
  let html = fs.readFileSync(INDEX_HTML, "utf8")
    .replace(/(src|href)="(\/(?:js|css)\/[^"?]+)"/g, `$1="$2?v=${version}"`);
  // og:image/twitter:image are relative in the source file, and most social
  // scrapers (Discord's link unfurler included) will not resolve a relative
  // image — the card renders blank. Absolute-ise them when the canonical host
  // is known, and add the matching rel=canonical while we are in here. Left
  // untouched when SITE_URL is unset: guessing a host from a request would
  // bake whatever hostname the first visitor used into the cached page.
  const site = (process.env.SITE_URL || "").replace(/\/$/, "");
  if (site) {
    html = html.replace(/(<meta (?:property|name)="(?:og:image|twitter:image)" content=")\//g, `$1${site}/`)
               .replace("</head>", `<link rel="canonical" href="${site}/">\n</head>`);
  }
  return { version, html, page: ASSETS.page(html, { fast: !IS_PROD }), builtAt: Date.now() };
}

function indexPage() {
  // In production the client cannot change under a running process, so this is
  // computed once. In dev it refreshes at most once a second, which keeps
  // "edit game.js, hit reload" working without re-hashing on every request.
  if (!assetCache || (!IS_PROD && Date.now() - assetCache.builtAt > 1000)) assetCache = buildIndex();
  return assetCache;
}

const YEAR = 31536000, MONTH = 2592000, DAY = 86400;
function cachePolicy(reqPath, versioned) {
  // Dynamic: never store. /healthz and /api/stats are live gauges.
  if (reqPath === "/healthz" || reqPath.startsWith("/api/")) return "no-store";
  // The page itself: always revalidate. It is ~36KB gzipped and it is the
  // thing that names every versioned URL, so a stale copy defeats the scheme.
  // The policy pages are in here too — they are served on EXTENSIONLESS canonical
  // URLs (/privacy, /terms), which would otherwise fall through to the catch-all
  // day-long cache and leave a corrected policy stale for 24 hours on the very
  // URL printed on every portal listing.
  if (reqPath === "/" || reqPath.endsWith(".html") || reqPath === "/privacy" || reqPath === "/terms") return "no-cache";
  // Stamped by buildIndex() — the URL changes whenever the bytes change.
  if (versioned) return `public, max-age=${YEAR}, immutable`;
  // An unstamped hit on client code (a hand-typed URL, an old bookmark):
  // short, because it is deploy-coupled and nothing guarantees it is current.
  if (/^\/(js|css)\//.test(reqPath)) return "public, max-age=300";
  // Content-stable between deploys: 9MB of music/sfx, the woff2 pair, the
  // vendor libs. These are the round-trips actually worth removing.
  if (/^\/(audio|fonts|vendor)\//.test(reqPath)) return `public, max-age=${MONTH}`;
  // Art and icons: a day. Unstamped (avatars.js fetches the sprite by a URL
  // the server never rewrites), so a swapped avatar has to be able to land.
  if (/^\/(icons|img|assets)\//.test(reqPath)) return `public, max-age=${DAY}`;
  return `public, max-age=${DAY}`;  // manifest.json, robots.txt, sitemap.xml
}
app.use((req, res, next) => {
  // Set here rather than in express.static's setHeaders because the policy
  // depends on the QUERY (?v=), which serve-static's hook never sees. static
  // is mounted with cacheControl:false below so it cannot overwrite this.
  res.setHeader("Cache-Control", cachePolicy(req.path, req.query.v !== undefined));
  next();
});

// index.html is served from here, not from express.static (hence index:false),
// so that the ?v= stamps are applied. ETag stays on: an unchanged page still
// answers a revalidation with a 304 and no body.
app.get(["/", "/index.html"], (req, res) => {
  ASSETS.send(req, res, indexPage().page);
});

/* The policy pages, on clean URLs. They are plain files in public/ (so
   express.static would serve them at /privacy.html regardless), but Discord's
   App Directory, every game portal's submission form and every link a player
   is ever given want a tidy /privacy and /terms — and a URL printed on a
   portal listing must not 404 because of a missing extension. Both spellings
   reach the same file. cachePolicy already gives .html "no-cache", so an
   updated policy is live on the next page load rather than whenever a cache
   feels like expiring — which is what you want from a document that carries a
   "last updated" date. */
for (const page of ["privacy", "terms"]) {
  app.get([`/${page}`, `/${page}.html`], (req, res) => {
    res.type("html").sendFile(path.join(PUBLIC_DIR, `${page}.html`));
  });
}

/* SEO surface. Generated rather than committed as files so the sitemap's
   absolute URL is whatever host actually served it — this deploys to Render,
   a custom domain, or localhost without a hardcoded hostname to forget to
   update. SITE_URL overrides it when the canonical host differs from the one
   a crawler happened to use. */
function siteOrigin(req) {
  return (process.env.SITE_URL || `${req.protocol}://${req.get("host")}`).replace(/\/$/, "");
}
app.get("/robots.txt", (req, res) => {
  // The game itself is behind a socket handshake, so there is nothing to
  // disallow except the operator-only endpoints, which are 404 by default anyway.
  res.type("text/plain").send(
    "User-agent: *\n" +
    "Allow: /\n" +
    "Disallow: /api/\n" +
    "Disallow: /healthz\n\n" +
    `Sitemap: ${siteOrigin(req)}/sitemap.xml\n`
  );
});
app.get("/sitemap.xml", (req, res) => {
  // The game is a single-screen app, so this is a short list: the app itself,
  // plus the two policy pages. The policies are listed because portal and
  // platform reviewers look for them, and a crawlable policy URL is one of the
  // things an app-directory submission is checked against.
  const origin = siteOrigin(req);
  const pages = [
    { loc: "/", freq: "weekly", pri: "1.0" },
    { loc: "/privacy", freq: "yearly", pri: "0.3" },
    { loc: "/terms", freq: "yearly", pri: "0.3" }
  ];
  res.type("application/xml").send(
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    pages.map(p =>
      `  <url>\n    <loc>${origin}${p.loc}</loc>\n    <changefreq>${p.freq}</changefreq>\n    <priority>${p.pri}</priority>\n  </url>\n`
    ).join("") +
    `</urlset>\n`
  );
});

/* Minified, pre-compressed client code (lib/asset-pack.js). Rebuilt whenever
   the source hash in indexPage() changes, which in production is never after
   boot, and in dev is whenever a file is edited. */
let assetPack = null, assetPackVersion = null;
function currentAssetPack() {
  const v = indexPage().version;
  if (assetPackVersion !== v) {
    const t0 = Date.now();
    assetPack = ASSETS.build(PUBLIC_DIR, { fast: !IS_PROD });
    assetPackVersion = v;
    console.log(`[assets] client code ${assetPack.minified ? "minified" : "packed"}: ${(assetPack.before / 1024).toFixed(0)} KB source -> ${(assetPack.after / 1024).toFixed(0)} KB over the wire (br), ${Date.now() - t0} ms`);
  }
  return assetPack;
}
if (IS_PROD) {
  const pack = currentAssetPack();
  // A minute after boot, quietly squeeze the last ~10% out of the bytes.
  setTimeout(() => ASSETS.upgrade(pack).then(p => console.log(`[assets] max-quality Brotli ready: ${(p.after / 1024).toFixed(0)} KB over the wire`)), 60 * 1000).unref();
}
app.use(ASSETS.middleware(currentAssetPack));

app.use(express.static(PUBLIC_DIR, { cacheControl: false, index: false }));

/* =====================================================================
   DISCORD ACTIVITY ROUTES
   =====================================================================
   Three routes, and only the first one exists when the Activity is not
   configured. Everything here is about getting a Discord player *into* the
   normal game — once they are in a room they are an ordinary player and
   none of this is involved again. */

/* The official Embedded App SDK, straight out of node_modules.
   It is an ES module tree with nothing but relative imports, so the browser
   can load it as-is — no bundler, which keeps this project's "no build step"
   promise intact. Only .mjs files are exposed (no .d.ts, no .cjs, no
   package.json), and only when the dependency is actually installed. */
const SDK_DIR = (() => {
  try { return path.join(path.dirname(require.resolve("@discord/embedded-app-sdk/package.json")), "output"); }
  catch { return null; }   // not installed → Discord mode reports itself unavailable
})();
if (SDK_DIR && fs.existsSync(SDK_DIR)) {
  app.use("/vendor/discord-sdk", (req, res, next) => {
    if (!req.path.endsWith(".mjs")) return res.status(404).end();
    // A day, not the month /vendor/ normally gets: the URL is unversioned and
    // an npm bump changes the bytes underneath it.
    res.setHeader("Cache-Control", `public, max-age=${DAY}`);
    next();
  }, express.static(SDK_DIR, { cacheControl: false, index: false, dotfiles: "deny" }));
}

/* What the client needs to know before it can talk to Discord at all: the
   application id (public by design — it is in the Activity's own URL), and
   whether this deploy is set up to complete the OAuth handshake.

   `siteUrl` is the one genuinely important field. Inside the Activity,
   location.origin is Discord's proxy domain, so every "share this link"
   and every "read the privacy policy" would otherwise point at a URL that
   only works inside Discord. This hands the client the real public address
   of the game, which is what a friend on the web needs. */
/* Studio word voices: /api/voice/voices, /api/voice/say/:token and the
   Settings preview samples. See lib/voice.js. */
VOICE.mount(app);

/* A speak_word payload. The `say` token lets the browser fetch the studio
   recording; the text is only included where the recipient may have it
   (`reveal`), or when no recording exists and the browser's own voice is the
   only way to say the word at all. */
function speakPayload(room, word, { reveal = true, robot = false, ...extra } = {}) {
  const spanish = !!(room && room.settings && room.settings.category === "spanish");
  const say = VOICE.say(word, { spanish });
  const out = { volume: 1, robot: !!robot, say, ...extra };
  if (reveal || !say) out.word = word;
  return out;
}

app.get("/api/discord/config", (req, res) => {
  res.json({
    enabled: DISCORD.ENABLED && !!SDK_DIR,
    clientId: DISCORD.CLIENT_ID || null,
    scopes: DISCORD.SCOPES,
    sdkUrl: SDK_DIR ? "/vendor/discord-sdk/index.mjs" : null,
    siteUrl: (process.env.SITE_URL || "").replace(/\/$/, "") || null
  });
});

/* The OAuth exchange. The browser cannot do this itself — it needs the
   client secret, which never leaves this process. In exchange for a valid
   one-time code the client gets back:
     · access_token — which it hands to the SDK's authenticate() command, the
       step that actually marks the Activity as authorized inside Discord;
     · identity     — an HMAC-signed statement from THIS server that the
       bearer is a particular Discord user, which is what a socket later
       presents to claim its `dc_` profile. See lib/discord.js. */
app.post("/api/discord/token", express.json({ limit: "4kb" }), async (req, res) => {
  if (!DISCORD.ENABLED) return res.status(503).json({ error: "Discord Activity is not configured on this server." });
  try {
    const token = await DISCORD.exchangeCode(req.body && req.body.code);
    const user = await DISCORD.fetchUser(token.access_token);
    res.json({
      access_token: token.access_token,
      identity: DISCORD.mintIdentity(user),
      user: { id: String(user.id), name: DISCORD.displayName(user), avatar: user.avatar || null }
    });
  } catch (e) {
    // The reason stays in the server log. The client gets a flat failure:
    // Discord's error bodies can echo request parameters straight back.
    console.error("[discord] token exchange:", e.message);
    res.status(400).json({ error: "Discord sign-in failed. Close the activity and open it again." });
  }
});
// Word-list browsing is DISABLED for now — no studying/tryharding the pools.
// Flip this to true (and restore the Words nav button in index.html) to bring the page back.
const WORDS_API_ENABLED = false;
app.get("/api/words", (req, res) => {
  if (!WORDS_API_ENABLED) return res.status(404).json({ error: "The word list is hidden — no studying! 😉" });
  res.json({
    tiers: OBSCURITY_LABELS,
    categories: Object.fromEntries(Object.entries(WORDS).map(([k, v]) => [k, [1, 2, 3, 4, 5].map(o => v[o] || [])]))
  });
});
// Dedicated health-check route — deliberately NOT gated by anything (no DB
// read, no room lookup) so it stays fast and green even if storage is
// degraded; render.yaml points its healthCheckPath here instead of "/".
app.get("/healthz", (req, res) => {
  // `storage` says whether progress is going to Postgres ("postgres") or to the
  // throwaway local file ("file") — the quickest way to confirm DATABASE_URL
  // actually took on a deploy. It names a mode, never the connection string.
  res.status(200).json({ status: "ok", uptime: process.uptime(), storage: pgPool ? "postgres" : "file" });
});
/* ---------------- lightweight operational analytics ----------------
   No third-party analytics SaaS (no tracking script, no cookies, nothing
   shipped to a vendor) — just the numbers an operator actually needs to
   see their own deployment is healthy, gated behind a shared-secret token
   so it's opt-in and private. Unset ADMIN_TOKEN (the default) disables the
   route entirely, matching the existing /api/words disabled-by-default
   pattern. joinStats already existed (console-log only); this both keeps
   that and adds live gauges + a couple of lifetime counters. */
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || null;
const analytics = { gamesCompleted: 0, peakConcurrentSockets: 0 };
function safeEqual(a, b) {
  const ab = Buffer.from(String(a)), bb = Buffer.from(String(b));
  if (ab.length !== bb.length) { crypto.timingSafeEqual(ab, ab); return false; } // still burn the same work
  return crypto.timingSafeEqual(ab, bb);
}
app.get("/api/stats", (req, res) => {
  if (!ADMIN_TOKEN) return res.status(404).json({ error: "Not enabled — set ADMIN_TOKEN to turn this on." });
  // Constant-time: a plain !== leaks the token a character at a time to an
  // attacker who can measure response timing. Accepts an Authorization header
  // so the secret can stay out of proxy and access logs; ?token= still works.
  const bearer = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  const supplied = bearer || String(req.query.token || "");
  if (!safeEqual(supplied, ADMIN_TOKEN)) return res.status(401).json({ error: "Unauthorized." });
  res.json({
    uptimeSec: Math.round(process.uptime()),
    storage: pgPool ? "postgres" : "json-file",
    discordActivity: DISCORD.ENABLED ? "configured" : "off",
    profilesStored: profiles.size,
    liveRooms: rooms.size,
    liveDiscordRooms: discordRooms.size,
    liveConnections: io.engine?.clientsCount ?? socketsByIp.size,
    peakConcurrentSockets: analytics.peakConcurrentSockets,
    gamesCompletedSinceStart: analytics.gamesCompleted,
    joinStats
  });
});
const PORT = process.env.PORT || 3000;
// Test-only cheats (the "rich" name top-up) are OFF unless explicitly enabled.
const ALLOW_TEST_CHEATS = process.env.ALLOW_TEST_CHEATS === "1";

/* ---------------- growth measurement ----------------
   Where do players come from? Counted per join so Pass-4 decisions run on
   data instead of vibes. "link" = arrived via a shared ?room= URL,
   "daily" = via a shared ?ref=daily result, "typed" = entered a code by
   hand, "created" = started their own room, "rejoin" = reconnect resume. */
// "discord" is one bucket on purpose: an Activity player never types a code
// and never follows a link — the voice channel is the invite.
const joinStats = { link: 0, typed: 0, created: 0, daily: 0, rejoin: 0, discord: 0, quick: 0, stream: 0 };
function countJoin(src) {
  const key = joinStats.hasOwnProperty(src) ? src : "typed";
  joinStats[key]++;
  console.log(`[join-source] ${key} · totals ${JSON.stringify(joinStats)}`);
}

/* ---------------- BOARD CACHE — one cache, every scope ----------------

   All three boards (all-time, today's, this week's) come from lib/ranking and
   are cached together, because they are invalidated by exactly the same event:
   somebody scored. `invalidateBoards()` is called from every write that can
   move a rank, so the Leaderboard page, the header badge and the Reward Drops
   page are guaranteed to be reading the same generation of the same data.

   THIS IS THE FIX FOR THE ORIGINAL BUG. There used to be two board builders
   with two comparators and two eligibility rules; a profile could be #3 on one
   and absent from the other, and no screen said which board it was looking at. */
const boardCache = new Map();          // "scope|periodId" -> ranked rows
let boardGeneration = 0;               // bumped on every invalidation; rides on payloads
function invalidateBoards() { boardCache.clear(); boardGeneration++; }
/* The old name, kept because a dozen call sites already say it and they all
   mean exactly this. */
const invalidateLpBoard = invalidateBoards;

/** The period ids currently running, always from the SERVER clock. */
function periodIds(now = Date.now()) {
  return { daily: PERIOD.periodId("daily", now), weekly: PERIOD.periodId("weekly", now) };
}

/* A ranked board for any scope. Period boards apply the reward ladder's own
   entry bar, so the board a player SEES is the board a reward is PAID from —
   there is no second, more permissive filter anywhere. */
function rankedBoard(scope, id = null) {
  const key = scope + "|" + (id || "-");
  const hit = boardCache.get(key);
  if (hit) return hit;
  const ladder = CATALOG.LADDERS[scope] || null;
  // ensureSeasons migrates legacy profiles in place, so a profile written by
  // the previous drops implementation is ranked correctly the first time it is
  // looked at rather than after it next plays.
  const all = [];
  for (const p of profiles.values()) { RANK.ensureSeasons(p); all.push(p); }
  const rows = RANK.board(all, scope, {
    id, minLp: ladder ? ladder.minLp : 0, minGames: ladder ? ladder.minGames : 1
  });
  boardCache.set(key, rows);
  if (boardCache.size > 64) boardCache.delete(boardCache.keys().next().value);
  return rows;
}
/** The all-time board — what the Leaderboard page and the header badge show. */
function lpBoard() { return rankedBoard("alltime"); }

/* ---------------- period snapshots ----------------
   A closed period's board, frozen. Written once and read forever after, so a
   reward paid for last Sunday cannot change because somebody renamed
   themselves on Tuesday. Persisted alongside the profiles in whichever backend
   is configured — see loadSnapshots()/saveSnapshots(). */
const snapshots = new Map();           // "type|periodId" -> snapshot
let snapshotsDirty = false;
const snapshotStore = {
  get: (type, id) => snapshots.get(type + "|" + id) || null,
  put: (type, id, snap) => {
    snapshots.set(type + "|" + id, snap);
    snapshotsDirty = true;
    saveSnapshots();
    // Bounded: a year of dailies plus a year of weeklies, oldest evicted first.
    if (snapshots.size > 400) snapshots.delete(snapshots.keys().next().value);
  }
};

/* Settle everything this profile is owed: closed leaderboard periods first
   (they can complete achievements), then achievements.

   Cheap, idempotent and safe to call on every profile read — which is exactly
   what removes the need for a cron job that must never miss a beat. A player
   who has been away a fortnight settles the moment they come back. */
function settleRewards(prof) {
  if (!prof) return [];
  const now = Date.now();
  const all = [...profiles.values()];
  const owned = allOwnedIds(prof);
  const minted = SETTLE.settleLeaderboards(prof, { profiles: all, store: snapshotStore, ownedIds: owned, now });
  // A settled placement is what makes the "finish a week in the top 3" style
  // achievements move, so it has to be folded in BEFORE they are evaluated.
  for (const g of minted) SETTLE.recordPlacement(prof, g);
  const stats = statsFor(prof);
  const achMinted = SETTLE.settleAchievements(prof, { stats, ownedIds: allOwnedIds(prof), now });
  // Goals settle from the SAME stats snapshot, after achievements, and mint
  // through the same ledger — so a finished goal is a pending reward drop
  // exactly like a placement, with the same one-time guarantee.
  const goalMinted = SETTLE.settleGoals(prof, { stats, now });
  const out = minted.concat(achMinted, goalMinted);
  if (out.length) { invalidateBoards(); saveProfiles(); }
  return out;
}

/* The achievement input, joined to the live all-time rank so leaderboard
   achievements can see where this profile actually stands. */
function statsFor(prof) {
  const rank = leaderboardEligible(prof) ? RANK.rankOf(lpBoard(), prof.id) : 0;
  const owned = ownedCosmeticIds(prof);
  const coll = ECON.collectionStats(owned);
  return SETTLE.statsOf(prof, {
    alltimeRank: rank,
    collectionPct: coll ? (coll.pct || 0) : 0,
    cosmetics: owned.length + prizeOwnedIds(prof).length,
    setsComplete: completedSetCount(prof),
    now: Date.now()
  });
}

/* ---------------- word data ----------------
   Every category is shelved by OBSCURITY, the fairness axis of the scaling system:
     1 = common        2 = slightly tricky     3 = obscure but fair
     4 = extremely obscure but still fair (boss words / earned picks)
     5 = daily/special only — joke-tier words that NEVER appear in normal play
   Normal play draws from 1–3; high room mastery unlocks more 3s and the odd 4.
   room.tier (Easy/Medium/Hard/Evil) still paces the CLOCK — obscurity paces the WORDS.
   NOTE: the browsable word list is hidden (see /api/words) so these stay un-studyable. */
const TIERS = ["Easy", "Medium", "Hard", "Evil"];
const OBSCURITY_LABELS = ["Common", "Tricky", "Obscure", "Rare (boss-worthy)", "Evil — special only"];
const TIER_TIME = [8, 6, 5, 4]; // base seconds per turn before length/fairness bonuses
const { WORDS, optsFor, acceptedAnswers, PROPER_PACKS } = require("./words");
/* The spelling-difficulty engine. Used here for two things the shelf number
   alone cannot express: ranking WITHIN a shelf when a player is on a run, and
   finding a Boss Word that is genuinely frightening rather than merely long. */
const WD = require("./lib/word-difficulty");
const ROASTS = ["The dictionary just filed a complaint.","That spelling was emotionally close.","Invented a new language.","Bro got cooked by the alphabet.","Negative spelling aura.","The bomb did not respect that answer.","Close enough for vibes, not for survival.","Autocorrect could not save you here.","The letters looked at that and left.","Spellcheck just rage quit.","That word is now in witness protection.","Vowels were harmed in that attempt.","A bold reimagining of the English language.","The alphabet would like a word. A correct one."];
const PRAISE = ["CLEAN SPELL 🔥","Certified literate.","Dictionary approved ✅","The bomb respects you.","Effortless. Disgusting. Correct.","Spelled it AND ate.","The alphabet fears you.","Letter-perfect. Literally.","Zero hesitation. All correct.","Spelling bee scouts have been notified."];
const TIMEOUT_LINES = ["froze like a Windows 98 PC.","stared into the void. The void won.","ran out of alphabet time.","was buffering… still buffering…","left the letters on read.","achieved peak deer-in-headlights."];
const WARNINGS = ["FUSE UNSTABLE","PASS IT NOW","IT'S GONNA BLOW","WHY ARE YOU STILL HOLDING IT"];
/* FAKEOUT used to live here: it stalled the turn for 1.4s behind a fake
   "the bomb has chosen a sacrifice" line before the word was ever spoken.
   It read as a bug rather than a joke — a dead fuse and a frozen screen —
   so it is gone. Every chaos event left is a rule change you can play
   against, not a pause. */
const CHAOS_EVENTS = [
  { id: "robot", label: "🤖 ROBOT VOICE — beep boop" },
  { id: "double", label: "✌️ DOUBLE WORD — spell two in a row" },
  { id: "speed", label: "⚡ SPEED FUSE — it burns fast now" },
  { id: "norepeat", label: "🔇 NO REPEAT — one listen only" }
];
const GROWTH = { slow: 14, normal: 10, fast: 7, evil: 5 }; // V3: slower difficulty ramp
const CHAOS_CHANCE = { off: 0, on: .25 };
const COLORS = ["#ff4d6d","#ffb703","#3ddc97","#4cc9f0","#7c5cff","#ff8fab","#f4a261","#90e0ef"];
/* Avatars used to be raw emoji strings hardcoded in BOTH this file and the
   client picker. They are now catalog ids validated against the shared
   registry (public/js/avatars.js) — there is no second list to keep in sync,
   and the client can no longer invent one. */
const AVATARS_LIB = require("./public/js/avatars.js");

/* =====================================================================
   PROGRESSION — profiles, gold, Leader Points, cosmetics, chests, daily
   The catalog and every economy number now come from lib/economy.js; this
   file owns only the plumbing (ownership, persistence, sockets).
   ===================================================================== */
/* The avatars everybody owns without buying anything. Sourced from the
   registry, so adding a starter is a one-line change in one file. */
const FREE_AVATARS = AVATARS_LIB.STARTER_IDS;
const DEFAULT_AVATAR = AVATARS_LIB.DEFAULT_AVATAR_ID;
/* The client-facing catalog keeps its historical shape ({avatars, frames,
   bombs, arrows, backgrounds, emotes}) so nothing downstream has to change,
   but every entry — id, key/emoji, name, price — is now sourced from the
   economy module. Every id that ever existed is still present with the same
   id and key, which is what makes existing inventories keep working. */
const SHOP = {
  avatars: ECON.AVATARS_CATALOG,
  frames: ECON.FRAMES_CATALOG,
  bombs: ECON.BOMBS_CATALOG,
  arrows: ECON.ARROWS_CATALOG,
  backgrounds: ECON.BACKGROUNDS_CATALOG,
  // Animated reaction emotes (see lib/rules.js) — unlocked by playing, never
  // bought, and never part of the chest economy.
  emotes: EMOTES
};
const ALL_SHOP_ITEMS = [...SHOP.avatars, ...SHOP.frames, ...SHOP.bombs, ...SHOP.arrows, ...SHOP.backgrounds, ...SHOP.emotes];
const OWNED_KEY = { avatar: "avatars", frame: "frames", bomb: "bombs", arrow: "arrows", background: "backgrounds", emote: "emotes" };
// Secret cosmetics (name-easter-egg unlocks) are never buyable and never
// restorable from a client-supplied backup — a forged backup listing them is
// silently dropped; the legit owner re-earns them the instant they re-use the
// magic name. Keyed by owned-list name → set of ids that must be earned.
// Milestone ("feat") cosmetics ride along for the same reason: they are proof
// of something the server counted, so a client-supplied backup must not be
// able to assert one. The real owner re-earns it from their own counter the
// next time a chest is opened (see awardDuplicateMilestone).
const SECRET_OWNED_IDS = {
  backgrounds: new Set(SHOP.backgrounds.filter(b => b.secret || b.pool === "feat").map(b => b.id))
};
/* Only these two pools may EVER be bought outright. Chest-, daily- and
   ultra-exclusive cosmetics have no price and no purchase path — the shop
   says exactly which chest they come from instead. */
const BUYABLE_POOLS = new Set(["core", "shop"]);

/* Rewards (gold buys cosmetics only — never gameplay advantages).
   Values live in lib/economy.js#GOLD / #LP; these aliases keep the call
   sites below readable. */
const GOLD = ECON.GOLD;
const LP_BY_PLACE = ECON.LP.byPlace;   // 1st / 2nd / 3rd in multiplayer games
const LP_PARTICIPATION = ECON.LP.participation;
const LP_SOLO_FINISH = ECON.LP.soloFinish;
const DAILY_PERFECT_LP = ECON.LP.dailyPerfect;
const DAILY_GOOD_LP = ECON.LP.dailyGood; // 4+ correct (of 7)

/* ---------------- profile store: Postgres (DATABASE_URL) with JSON-file fallback ----------------
   One table, whole profile as JSONB — the game plays from the in-memory Map either way.
   Saves are debounced and only write profiles whose content actually changed. */
const DATA_DIR = path.join(__dirname, "data");
const PROFILE_FILE = path.join(DATA_DIR, "profiles.json");
const profiles = new Map(); // pid -> profile
const DB_URL = process.env.DATABASE_URL || null;
let pgPool = null;
const lastSaved = new Map(); // pid -> JSON string of last persisted state

async function initStorage() {
  if (!DB_URL && IS_PROD) {
    // Loud on purpose: on Render (and most hosts) the local disk is wiped on
    // every deploy and restart, so without a database every player's gold,
    // chests and cosmetics vanish the next time the server restarts.
    console.warn("⚠️  Storage: NODE_ENV=production but DATABASE_URL is not set — player progress is saved to a local file that this host will WIPE on the next deploy/restart. Set DATABASE_URL (a free Neon Postgres works; see docs/LAUNCH.md).");
  }
  if (DB_URL) {
    /* A free serverless Postgres (Neon) can take a few seconds to wake its
       compute on the very first connection. Falling back to the local file
       on one slow handshake would quietly split progress between two stores,
       so try a few times, backing off, before giving up. */
    for (let attempt = 1; attempt <= 4; attempt++) {
      try {
        const { Pool } = require("pg");
        const probe = new Pool({ connectionString: DB_URL, ssl: DB_URL.includes("localhost") ? false : { rejectUnauthorized: false }, max: 1, connectionTimeoutMillis: 15000 });
        probe.on("error", () => {});
        await probe.query("SELECT 1");
        await probe.end();
        break;
      } catch (e) {
        console.warn(`Storage: Postgres not answering yet (attempt ${attempt}/4): ${e.message}`);
        if (attempt < 4) await new Promise(r => setTimeout(r, attempt * 2000));
      }
    }
    try {
      const { Pool } = require("pg");
      pgPool = new Pool({
        connectionString: DB_URL,
        ssl: DB_URL.includes("localhost") ? false : { rejectUnauthorized: false },
        max: 5
      });
      // A Pool is an EventEmitter — an idle client dropped by the DB (network
      // blip, DB restart, etc.) emits 'error' on the pool itself. With no
      // listener, Node's default behavior for an unhandled 'error' event is to
      // throw, crashing the ENTIRE process over a single lost connection the
      // pool would otherwise have just replaced. Logging it is enough; pg
      // already removes the broken client and opens a new one on next use.
      pgPool.on("error", (err) => console.error("[pg-pool] idle client error (pool recovers automatically):", err.message));
      await pgPool.query(`CREATE TABLE IF NOT EXISTS profiles (
        id TEXT PRIMARY KEY,
        data JSONB NOT NULL,
        updated_at TIMESTAMPTZ DEFAULT now()
      )`);
      const res = await pgPool.query("SELECT id, data FROM profiles");
      // migrateAvatar BEFORE stamping lastSaved, so a profile that actually
      // changed is written back on the next flush instead of looking clean.
      for (const row of res.rows) { migrateAvatar(row.data); profiles.set(row.id, row.data); lastSaved.set(row.id, JSON.stringify(row.data)); }
      console.log(`Storage: Postgres connected — loaded ${res.rows.length} profile(s).`);
      return;
    } catch (e) {
      console.error("Storage: Postgres unavailable, falling back to local JSON:", e.message);
      pgPool = null;
    }
  }
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    if (fs.existsSync(PROFILE_FILE)) {
      const raw = JSON.parse(fs.readFileSync(PROFILE_FILE, "utf8"));
      for (const [k, v] of Object.entries(raw)) { migrateAvatar(v); profiles.set(k, v); }
      console.log(`Storage: local JSON — loaded ${profiles.size} profile(s).`);
    }
  } catch (e) { console.error("Could not load profiles:", e.message); }
}

let saveHandle = null;
function saveProfiles() {
  clearTimeout(saveHandle);
  saveHandle = setTimeout(flushProfiles, 400);
}
function flushProfiles() {
  if (pgPool) {
    for (const [pid, prof] of profiles) {
      const json = JSON.stringify(prof);
      if (lastSaved.get(pid) === json) continue; // unchanged, skip the round trip
      lastSaved.set(pid, json);
      pgPool.query(
        "INSERT INTO profiles (id, data, updated_at) VALUES ($1, $2::jsonb, now()) ON CONFLICT (id) DO UPDATE SET data = $2::jsonb, updated_at = now()",
        [pid, json]
      ).catch(e => { lastSaved.delete(pid); console.error("Profile save failed:", e.message); });
    }
    return;
  }
  // Atomic write: serialize to a temp file, then rename it over the live file.
  // rename() is atomic on a POSIX filesystem, so a crash (or two games finishing
  // at the same instant) can never leave a half-written, corrupt profiles.json.
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = PROFILE_FILE + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(profiles)));
    fs.renameSync(tmp, PROFILE_FILE);
  } catch (e) { console.error("Could not save profiles:", e.message); }
}
const validPid = pid => typeof pid === "string" && /^[A-Za-z0-9_-]{6,64}$/.test(pid);

/* ---------------- the right to be forgotten ----------------
   Self-service erasure, because a privacy policy that promises deletion and
   has no mechanism behind it is a lie with extra steps. Reachable from
   Settings → "Delete my data"; the client clears its own localStorage and
   reloads afterwards, so the browser keeps nothing either.

   Two stores hold a player's data and BOTH have to be dealt with:

     profiles          the whole record — name, stats, gold, cosmetics. Deleted
                       outright, from memory AND from whichever backend is live.
                       flushProfiles() only ever writes the profiles still in
                       the Map, so dropping the key alone would leave the
                       Postgres row sitting there forever. Hence the explicit
                       DELETE.

     reward_snapshots  frozen leaderboard boards. These are immutable on
                       purpose — a reward paid for last Sunday must not change
                       because of anything that happens later, which is why the
                       normal write path is ON CONFLICT DO NOTHING. So the row
                       is ANONYMISED rather than removed: the personal data
                       (profileId, name, avatar) goes, the rank and score stay.
                       Deleting the row outright would renumber a closed board
                       and change what OTHER players were already paid.

   Returns false for a pid that was never here, so a double-click or a replayed
   socket message is a clean no-op rather than an error. */
function forgetProfile(pid) {
  if (!validPid(pid) || !profiles.has(pid)) return false;
  profiles.delete(pid);
  lastSaved.delete(pid);
  socketsByProfile.delete(pid);
  if (pgPool) {
    pgPool.query("DELETE FROM profiles WHERE id = $1", [pid])
      .catch(e => console.error("Profile delete failed:", e.message));
  } else {
    flushProfiles();   // rewrite the JSON file without them, now rather than in 400ms
  }
  // Anonymise every frozen board they appear on, and persist only if one changed.
  let touched = false;
  for (const [key, snap] of snapshots) {
    if (!snap || !Array.isArray(snap.rows)) continue;
    let hit = false;
    for (const row of snap.rows) {
      if (row.profileId !== pid) continue;
      row.profileId = null; row.name = "(deleted player)"; row.avatar = null;
      hit = true;
    }
    if (hit) { touched = true; if (pgPool) scrubSnapshotRow(key, snap); }
  }
  if (touched) { snapshotsDirty = true; saveSnapshots(); }
  invalidateLpBoard();
  console.log(`[erasure] pid=${pid} deleted — profile removed, ${touched ? "frozen boards anonymised" : "no frozen boards held them"}`);
  return true;
}
/* The snapshot write path is DO NOTHING, so an anonymised board needs its own
   UPDATE — otherwise the scrub lives in memory and the old name comes straight
   back on the next boot. */
function scrubSnapshotRow(key, snap) {
  pgPool.query("UPDATE reward_snapshots SET data = $2::jsonb WHERE period_key = $1", [key, JSON.stringify(snap)])
    .catch(e => console.error("Snapshot scrub failed:", e.message));
}

/* ---------------- snapshot store: the same two backends as profiles ----------------
   A closed period's frozen board is the ONLY thing a historical reward is ever
   paid from, so it has to outlive the process exactly as profiles do. Postgres
   gets its own tiny table; the JSON fallback gets its own file. Both are
   written through the same debounce as profiles, and both are loaded at boot
   before the first socket can ask to settle anything. */
const SNAPSHOT_FILE = path.join(DATA_DIR, "snapshots.json");
async function loadSnapshots() {
  if (pgPool) {
    try {
      await pgPool.query(`CREATE TABLE IF NOT EXISTS reward_snapshots (
        period_key TEXT PRIMARY KEY,
        data JSONB NOT NULL,
        created_at TIMESTAMPTZ DEFAULT now()
      )`);
      const res = await pgPool.query("SELECT period_key, data FROM reward_snapshots");
      for (const row of res.rows) snapshots.set(row.period_key, row.data);
      console.log(`Snapshots: Postgres — loaded ${res.rows.length} frozen period board(s).`);
      return;
    } catch (e) { console.error("Snapshots: Postgres unavailable, falling back to JSON:", e.message); }
  }
  try {
    if (fs.existsSync(SNAPSHOT_FILE)) {
      const raw = JSON.parse(fs.readFileSync(SNAPSHOT_FILE, "utf8"));
      for (const [k, v] of Object.entries(raw)) snapshots.set(k, v);
      console.log(`Snapshots: local JSON — loaded ${snapshots.size} frozen period board(s).`);
    }
  } catch (e) { console.error("Could not load snapshots:", e.message); }
}
let snapSaveHandle = null;
function saveSnapshots() {
  clearTimeout(snapSaveHandle);
  snapSaveHandle = setTimeout(flushSnapshots, 400);
}
function flushSnapshots() {
  if (!snapshotsDirty) return;
  snapshotsDirty = false;
  if (pgPool) {
    for (const [key, snap] of snapshots) {
      pgPool.query(
        "INSERT INTO reward_snapshots (period_key, data) VALUES ($1, $2::jsonb) ON CONFLICT (period_key) DO NOTHING",
        [key, JSON.stringify(snap)]
      ).catch(e => console.error("Snapshot save failed:", e.message));
    }
    return;
  }
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = SNAPSHOT_FILE + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(snapshots)));
    fs.renameSync(tmp, SNAPSHOT_FILE);
  } catch (e) { console.error("Could not save snapshots:", e.message); }
}

/* ---------------- prize cosmetics ----------------
   Titles, badges, fuse colours, trails, explosion palettes,
   victory flourishes, lobby entrances and announcer packs. They are REAL
   cosmetics — owned in the profile, equipped through the same `equip` socket
   event, sanitised the same way, and rendered by the client — but they can
   only ever arrive from a reward grant, never from the shop and never from a
   chest. See lib/reward-catalog.js for why that separation is load-bearing. */
function ensurePrizeState(prof) {
  if (!prof) return prof;
  if (!prof.owned || typeof prof.owned !== "object") prof.owned = {};
  for (const cat of Object.values(CATALOG.PRIZE_CATEGORY)) {
    if (!Array.isArray(prof.owned[cat])) prof.owned[cat] = [];
  }
  if (!prof.equipped || typeof prof.equipped !== "object") prof.equipped = {};
  for (const [type, def] of Object.entries(CATALOG.PRIZE_DEFAULT)) {
    const cur = prof.equipped[type];
    // Re-validated on every read: a slot can never hold something the profile
    // does not own, however it got there (an old restore, a hand-edited file).
    if (typeof cur !== "string" || (cur !== def && !ownsPrizeKey(prof, type, cur))) prof.equipped[type] = def;
  }
  /* Nameplates were removed. A profile saved before that still carries the
     slot and the owned array, and the equipped key would otherwise sit there
     forever pointing at a cosmetic nothing renders. Drop both on read, so the
     migration happens once per profile with no separate migration pass and no
     stale key riding along on every broadcast. */
  if (prof.owned && prof.owned.nameplates) delete prof.owned.nameplates;
  if (prof.equipped && "nameplate" in prof.equipped) delete prof.equipped.nameplate;
  return prof;
}
/** Every prize cosmetic id this profile owns, flat. */
function prizeOwnedIds(prof) {
  if (!prof || !prof.owned) return [];
  return Object.values(CATALOG.PRIZE_CATEGORY)
    .flatMap(cat => (Array.isArray(prof.owned[cat]) ? prof.owned[cat] : []));
}
/** Does this profile own the prize cosmetic wearing `key` in slot `type`? */
function ownsPrizeKey(prof, type, key) {
  if (key === CATALOG.PRIZE_DEFAULT[type]) return true;
  const cat = CATALOG.PRIZE_CATEGORY[type];
  if (!cat || !prof || !Array.isArray(prof.owned[cat])) return false;
  return CATALOG.PRIZE_COSMETICS.some(c => c.type === type && c.key === key && prof.owned[cat].includes(c.id));
}
/** Grant a prize cosmetic by id. Returns true only if it was actually new. */
function grantPrize(prof, id) {
  const item = CATALOG.PRIZE_BY_ID.get(id);
  if (!item) return false;
  ensurePrizeState(prof);
  const cat = CATALOG.PRIZE_CATEGORY[item.type];
  if (!cat || prof.owned[cat].includes(id)) return false;
  prof.owned[cat].push(id);
  return true;
}
/* The prize slots that are VISIBLE TO OTHER PLAYERS, and therefore the only
   ones that ride along on a room broadcast.

   `announcer` is deliberately not here: it is the local player's own voice
   pack, mixed on their own device, and shipping it would let a client know —
   and act on — something it can never legitimately render. `bomb` follows the
   same rule for the same reason (see myBombSkin() in the client).

   Everything here defaults to the PRIZE_DEFAULT for its slot, so a profile
   that has never won anything broadcasts the same shape as one that has. */
const BROADCAST_PRIZE_SLOTS = ["title", "badge", "fuse", "trail", "boom", "victory", "entrance"];
function prizeLook(prof) {
  const eq = (prof && prof.equipped) || {};
  const out = {};
  for (const slot of BROADCAST_PRIZE_SLOTS) {
    const def = CATALOG.PRIZE_DEFAULT[slot];
    // Re-checked against ownership here as well as in ensurePrizeState: this
    // is the value that reaches every other player's screen, so it is the last
    // place a stale slot could turn into a cosmetic somebody never earned.
    const cur = eq[slot];
    out[slot] = (typeof cur === "string" && (cur === def || ownsPrizeKey(prof, slot, cur))) ? cur : def;
  }
  return out;
}
/** The same shape for a player with no profile at all (bots, guests). */
function defaultPrizeLook() {
  return BROADCAST_PRIZE_SLOTS.reduce((m, slot) => (m[slot] = CATALOG.PRIZE_DEFAULT[slot], m), {});
}

/** How many themed sets this profile has completed, for the collecting feats. */
function completedSetCount(prof) {
  const own = new Set(prizeOwnedIds(prof));
  let done = 0;
  for (const setId of Object.keys(CATALOG.SETS)) {
    const members = CATALOG.PRIZE_COSMETICS.filter(c => c.set === setId);
    if (members.length && members.every(c => own.has(c.id))) done++;
  }
  return done;
}

/* cleanName + the blocklist live in lib/rules.js so the test suite covers them. */
/* A brand-new, zeroed chest inventory / stat block. Shared by newProfile and
   the migration below so the two can never drift apart. */
function emptyChestInventory() { return ECON.CHEST_IDS.reduce((m, id) => (m[id] = 0, m), {}); }
function newProfile(pid, name, avatar) {
  return {
    v: 2, econV: ECON.ECON_VERSION,
    id: pid, name: cleanName(name),
    createdAt: Date.now(), lastPlayed: 0,
    wins: 0, gamesPlayed: 0, bestStreak: 0, totalCorrect: 0,
    survivals: 0, eliminations: 0,
    lp: 0, coins: 0,
    owned: { avatars: [], frames: [], bombs: [], arrows: [], backgrounds: [], emotes: [] }, // .emotes = LEGACY purchases only; unlocks are stat-derived now
    /* ---- chest economy (see lib/economy.js) ---- */
    chests: emptyChestInventory(),                 // unopened chests, by id — no slots, no timers, no expiry
    pity: { sinceEpic: 0, sinceNew: 0 },           // transparent bad-luck protection counters
    chestStats: { earned: emptyChestInventory(), opened: emptyChestInventory() },
    claims: [],                                    // idempotency keys for granted rewards (match ids, daily dates…)
    openLog: [],                                   // recent chest openings — survives refresh/reconnect mid-cinematic
    pendingOpening: null,                          // last opening not yet acknowledged by the client (mid-cinematic refresh recovery)
    milestones: [],                                // collection milestones already paid out
    dupesConverted: 0,                             // lifetime duplicates turned into gold — drives the duplicate milestone
    botChests: { date: null, bronze: 0, ultra: 0 },// visible, generous daily bot-farming guard
    botWins: { easy: 0, medium: 0, hard: 0 },
    /* ---- the reward system (see lib/ranking, lib/reward-ledger) ---- */
    seasons: { daily: {}, weekly: {} },            // LP earned per competitive period
    grants: [],                                    // the reward ledger: minted once, claimed once
    settledPeriods: {},                            // periods already assessed, paid or not
    feats: {},                                     // in-match counters the achievements read
    records: {},                                   // personal bests (longest word, best WPM, best rank)
    goldEarned: 0,                                 // lifetime gold EARNED, not held — spending can't undo an achievement
    equipped: {
      // A brand-new profile can only start on a free starter. resolveAvatarId
      // also lets an old client that still sends an emoji land somewhere sane.
      avatar: (id => FREE_AVATARS.includes(id) ? id : DEFAULT_AVATAR)(AVATARS_LIB.resolveAvatarId(avatar)),
      frame: "none", bomb: "classic", arrow: "classic", background: "none",
      emotes: [...FREE_EMOTE_IDS]   // the loadout: up to MAX_EQUIPPED_EMOTES ids, tray shows exactly these
    },
    daily: { lastDate: null, startedDate: null, startedAt: 0, streak: 0, total: 0,
             bestDate: null, bestCorrect: 0, bestMs: null, todayCorrect: 0, todayMs: null,
             progress: null }, // { date, results:[{guess,correct}], activeMs, wordAt } — mid-run save, server-graded
    /* ---- The Gauntlet (lib/gauntlet.js) ----
       The solo mode the Daily unlocks. `run` is the live run, held server-side
       so a refresh mid-run cannot rewrite history; `bestDepth`/`bestScore` are
       the records the whole mode is played against; `todayGold` is the visible,
       published anti-farm budget. */
    gauntlet: { bestDepth: 0, bestScore: 0, bestAt: 0, runs: 0, totalDepth: 0,
                goldDate: null, todayGold: 0, todayRuns: 0, lastRun: null, run: null },
    /* ---- Comeback (lib/comeback.js) ----
       A gift waiting for a returning player, and the streak freeze they may
       choose to spend. Nothing here ever expires. */
    freeze: 0,          // streak-freeze tokens held (restore a lapsed streak, once each)
    frozenStreak: 0,    // the streak a freeze would restore
    comeback: null      // the undismissed welcome-back card, if any
  };
}
/* ---------------- economy migration (runs once per profile, ever) ----------------
   The chest economy moved prices from a 60–250 range to a 2,500–100,000 range.
   Leaving old balances alone would silently delete every existing player's
   purchasing power, so a legacy balance is converted ONCE by the factor in
   lib/economy.js and the profile is stamped with econV so it can never happen
   twice — not on reconnect, not on a server restart, not on a re-deploy.

   NOTHING is ever taken away here: owned cosmetics, equipped cosmetics, LP,
   stats, daily streaks and secret easter-egg unlocks are all left exactly as
   they are. The migration only ADDS the new chest fields and rescales gold. */
function migrateEconomy(p) {
  if (!p) return p;
  if (p.econV === ECON.ECON_VERSION) return p;   // already migrated — no-op
  const before = p.coins;
  p.coins = Math.max(0, Math.round((Number(p.coins) || 0) * ECON.GOLD_MIGRATION_MULTIPLIER));
  p.econV = ECON.ECON_VERSION;
  if (!p.chests || typeof p.chests !== "object") p.chests = emptyChestInventory();
  for (const id of ECON.CHEST_IDS) if (typeof p.chests[id] !== "number") p.chests[id] = 0;
  if (!p.pity || typeof p.pity !== "object") p.pity = { sinceEpic: 0, sinceNew: 0 };
  if (!p.chestStats || typeof p.chestStats !== "object") p.chestStats = { earned: emptyChestInventory(), opened: emptyChestInventory() };
  if (!Array.isArray(p.claims)) p.claims = [];
  if (!Array.isArray(p.openLog)) p.openLog = [];
  if (p.pendingOpening === undefined) p.pendingOpening = null;
  if (!Array.isArray(p.milestones)) p.milestones = [];
  if (!p.botChests || typeof p.botChests !== "object") p.botChests = { date: null, bronze: 0, ultra: 0 };
  // A returning player gets a welcome-back Golden Chest for the new system —
  // one, once, keyed so it can never be re-granted. Brand-new accounts (which
  // are created already stamped with the current econV) never reach this line.
  if ((p.gamesPlayed || 0) > 0 || before > 0) {
    p.chests.golden = (p.chests.golden || 0) + 1;
    p.chestStats.earned.golden = (p.chestStats.earned.golden || 0) + 1;
    p.econWelcomeChest = true;
  }
  console.log(`[econ-migrate] pid=${p.id} gold ${before} → ${p.coins}${p.econWelcomeChest ? " (+1 welcome Golden Chest)" : ""}`);
  return p;
}

/* ---------------- chest inventory helpers ---------------- */
function chestCount(prof, id) { return (prof && prof.chests && prof.chests[id]) || 0; }
function grantChest(prof, id, n = 1) {
  if (!prof || !ECON.CHESTS[id] || !(n > 0)) return 0;
  if (!prof.chests) prof.chests = emptyChestInventory();
  if (!prof.chestStats) prof.chestStats = { earned: emptyChestInventory(), opened: emptyChestInventory() };
  prof.chests[id] = (prof.chests[id] || 0) + n;
  prof.chestStats.earned[id] = (prof.chestStats.earned[id] || 0) + n;
  return n;
}
/* Every SHOP-ECONOMY id a profile owns — the input to every chest
   duplicate-protection roll and every collection-completion percentage.
   Deliberately does NOT include prize cosmetics: they are not in any chest
   pool and are not buyable, so counting them would let a weekly win inflate a
   collection percentage that is supposed to measure the shop catalog. */
function ownedCosmeticIds(prof) {
  if (!prof || !prof.owned) return [];
  return ["avatars", "frames", "bombs", "arrows", "backgrounds"]
    .flatMap(k => (Array.isArray(prof.owned[k]) ? prof.owned[k] : []));
}
/* Everything a profile owns, shop and prize alike. This is what the reward
   system filters against, so a grant never advertises a crown the player is
   already wearing. */
function allOwnedIds(prof) { return ownedCosmeticIds(prof).concat(prizeOwnedIds(prof)); }
/* IDEMPOTENT REWARD LEDGER. Every reward that could conceivably be requested
   twice (a match result replayed after a reconnect, a daily finalized twice by
   a double-tap, a milestone re-checked on every profile load) goes through
   this. Returns false — and grants nothing — if the key was already paid. */
function claimOnce(prof, key) {
  if (!prof || !key) return false;
  if (!Array.isArray(prof.claims)) prof.claims = [];
  if (prof.claims.includes(key)) return false;
  prof.claims.push(key);
  if (prof.claims.length > ECON.ANTI_FARM.claimHistory) prof.claims.splice(0, prof.claims.length - ECON.ANTI_FARM.claimHistory);
  return true;
}
/* Daily bot-farming guard. Generous, visible in the UI, and it only ever
   downgrades the chest — gold and stats are untouched, so a legitimate player
   grinding bots all afternoon still progresses, just not infinitely. */
function botChestBudget(prof) {
  const today = todayKey();
  if (!prof.botChests || prof.botChests.date !== today) prof.botChests = { date: today, bronze: 0, ultra: 0 };
  return prof.botChests;
}

/* Award the collection-completion milestones a profile has newly reached.
   Checked whenever the collection changes; each milestone pays exactly once. */
function awardCollectionMilestones(prof) {
  const stats = ECON.collectionStats(ownedCosmeticIds(prof));
  const earned = [];
  for (const m of ECON.milestonesReached(stats.pct, prof.milestones || [])) {
    if (!claimOnce(prof, "milestone:" + m.pct)) continue;
    prof.milestones = Array.isArray(prof.milestones) ? prof.milestones : [];
    prof.milestones.push("collection" + m.pct);
    prof.coins += m.gold;
    grantChest(prof, m.chest, 1);
    earned.push({ pct: m.pct, gold: m.gold, chest: m.chest });
  }
  return earned;
}

/* The duplicate milestone. Every duplicate a chest converts to gold is
   counted, and at ECON.DUPLICATE_MILESTONE the "Diminishing Returns"
   background lands — the one cosmetic in the game you can only get by being
   unlucky enough, long enough. Re-checked on every opening and idempotent
   twice over (claimOnce, plus the ownership check), so a replayed opening or
   a reconnect can never grant it twice, and a player who somehow lost the
   item re-earns it the next time this runs. */
function awardDuplicateMilestone(prof) {
  if (!prof || (prof.dupesConverted || 0) < ECON.DUPLICATE_MILESTONE) return null;
  const id = ECON.DUPLICATE_MILESTONE_ITEM;
  const bucket = prof.owned && prof.owned.backgrounds;
  if (!Array.isArray(bucket) || bucket.includes(id)) return null;
  if (!claimOnce(prof, "dupes:" + ECON.DUPLICATE_MILESTONE)) return null;
  bucket.push(id);
  const it = ECON.COSMETIC_BY_ID.get(id);
  return { id, name: it ? it.name : id, type: "background", rarity: it ? it.rarity : "legendary" };
}

/* ---------------- avatar migration (emoji → catalog id) ----------------
   Profiles written before the SVG avatar system stored `equipped.avatar` as
   a raw emoji ("🧙", "🐝"). They now store a catalog id ("av_bomb_bob",
   "av_bee"). This converts one profile in place, and is the ONLY thing this
   migration touches: owned lists, gold, LP, stats, streaks and every other
   equipped slot are left exactly as they are.

   IDEMPOTENT. resolveAvatarId returns a valid id unchanged, so this runs on
   every single profile load forever and does nothing after the first time —
   there is no version stamp to get wrong and no way to double-apply it.

   Ownership is deliberately NOT re-checked here: a player who had a chest
   avatar equipped keeps pointing at the id they own, and if they somehow do
   not own it, allowedAvatar() catches that at the moment it is used. Doing
   it here instead would silently downgrade someone mid-migration. */
/* Also runs over every profile at STORAGE LOAD (both the Postgres and the JSON
   path), not only on getProfile, so a profile that is read by something other
   than a socket handler — the leaderboard, for instance — is already migrated
   by the time anything serialises it. */
function migrateAvatar(p) {
  if (!p || !p.equipped) return false;
  const before = p.equipped.avatar;
  const after = AVATARS_LIB.resolveAvatarId(before);
  if (before === after) return false;
  p.equipped.avatar = after;
  console.log(`[avatar-migrate] pid=${p.id} ${JSON.stringify(before)} → ${after}`);
  return true;
}

function getProfile(pid, name, avatar) {
  if (!validPid(pid)) return null;
  let p = profiles.get(pid);
  if (!p) { p = newProfile(pid, name, avatar); profiles.set(pid, p); saveProfiles(); }
  else if (name) { const nm = cleanName(name); if (nm !== p.name) { p.name = nm; saveProfiles(); } }
  // migrate older profiles that predate the daily-leaderboard fields
  if (p && !p.v) p.v = 2;
  // Add newer memory fields to legacy profiles WITHOUT touching existing data.
  if (p) {
    if (p.lastPlayed === undefined) p.lastPlayed = 0;
    if (p.survivals === undefined) p.survivals = 0;
    if (p.eliminations === undefined) p.eliminations = 0;
    if (p.pendingOpening === undefined) p.pendingOpening = null;
    /* Reward-system state. Purely ADDITIVE, every time: it creates the season
       map, the ledger, the settled-period set, the feat counters and the prize
       slots if they are absent, migrates a profile written by the previous
       drops implementation into the new season shape, and touches nothing that
       already exists — lp, coins, chests, inventory, daily streak, match
       history and equipped cosmetics are all left exactly as they were. */
    RANK.ensureSeasons(p);
    LEDGER.ensureLedger(p);
    SETTLE.ensureSettled(p);
    ensurePrizeState(p);
    if (!p.feats || typeof p.feats !== "object") p.feats = {};
    if (!p.records || typeof p.records !== "object") p.records = {};
    /* Lifetime gold EARNED. A legacy profile has no such record, so it seeds
       from the balance it currently holds — an undercount for anyone who has
       already spent, never an overcount, which is the right direction for a
       number that gates an achievement. */
    if (typeof p.goldEarned !== "number") p.goldEarned = p.coins || 0;
    // V6: emotes unlock by playing (stat-derived, see lib/rules). owned.emotes
    // survives purely as a legacy record of the brief paid era — anything in
    // it stays unlocked forever, but nothing new is ever added to it.
    if (p.owned && !Array.isArray(p.owned.emotes)) p.owned.emotes = [];
    if (p.owned && !Array.isArray(p.owned.backgrounds)) p.owned.backgrounds = [];
    if (!p.botWins || typeof p.botWins !== "object") p.botWins = { easy: 0, medium: 0, hard: 0 };
    // Duplicates are only counted from here forward: there is no historical
    // record to reconstruct one from, and inventing a number would either
    // hand out the milestone background for free or hide it behind a count
    // the player can never see move. Starting at 0 is the honest option.
    if (typeof p.dupesConverted !== "number") p.dupesConverted = 0;
    if (p.equipped && !Array.isArray(p.equipped.emotes)) p.equipped.emotes = [...FREE_EMOTE_IDS];
    if (p.equipped && p.equipped.background === undefined) p.equipped.background = "none";
    if (migrateAvatar(p)) saveProfiles();
    migrateEconomy(p);
  }
  if (p && p.daily) {
    const d = p.daily;
    if (d.startedAt === undefined) d.startedAt = 0;
    if (d.bestDate === undefined) d.bestDate = null;
    if (d.bestCorrect === undefined) d.bestCorrect = 0;
    if (d.bestMs === undefined) d.bestMs = null;
    if (d.todayCorrect === undefined) d.todayCorrect = 0;
    if (d.todayMs === undefined) d.todayMs = null;
    if (d.progress === undefined) d.progress = null;
  }
  /* The Gauntlet and the comeback gift are both purely ADDITIVE on an
     existing profile — a player who has been here since V6 gets the fields
     with everything at zero and loses nothing. `run: null` in particular is
     the honest default: a run that was in flight before this deploy has no
     server state to resume from, so it is simply not offered. */
  if (p) {
    if (!p.gauntlet || typeof p.gauntlet !== "object") {
      p.gauntlet = { bestDepth: 0, bestScore: 0, bestAt: 0, runs: 0, totalDepth: 0,
                     goldDate: null, todayGold: 0, todayRuns: 0, chestKeys: [],
                     lastRun: null, run: null };
    } else {
      const g = p.gauntlet;
      if (typeof g.bestDepth !== "number") g.bestDepth = 0;
      if (typeof g.bestScore !== "number") g.bestScore = 0;
      if (typeof g.bestAt !== "number") g.bestAt = 0;
      if (typeof g.runs !== "number") g.runs = 0;
      if (typeof g.totalDepth !== "number") g.totalDepth = 0;
      if (g.goldDate === undefined) g.goldDate = null;
      if (typeof g.todayGold !== "number") g.todayGold = 0;
      if (typeof g.todayRuns !== "number") g.todayRuns = 0;
      if (!Array.isArray(g.chestKeys)) g.chestKeys = [];
      if (g.lastRun === undefined) g.lastRun = null;
      if (g.run === undefined) g.run = null;
    }
    // A profile from before this deploy may still carry a `rival` pointer and
    // a `rid` handle from the retired rivalry feature. Both are dropped on the
    // next save rather than migrated: nothing reads them any more.
    if (p.rival !== undefined) delete p.rival;
    if (p.rid !== undefined) delete p.rid;
    if (typeof p.freeze !== "number") p.freeze = 0;
    if (typeof p.frozenStreak !== "number") p.frozenStreak = 0;
    if (p.comeback === undefined) p.comeback = null;
    // cbAnchor is stamped on first contact by grantComeback — deliberately
    // NOT back-filled here, so the anchor records when the comeback system
    // actually first saw this profile rather than when it was migrated.
  }
  return p;
}
/* Grant any secret reward for the name this profile is now using. Idempotent:
   a background you already own is a no-op (no re-toast); the coin drop is
   guarded by a persisted one-time flag so it can't be farmed by re-naming.
   Returns an array of human-readable labels actually granted THIS call (for a
   client toast), or null. Called wherever a name is set (profile_hello, join,
   create) — all of which flow through getProfile just before this. */
/* ---------------- secret name codes ----------------
   Type one of these into the home screen's name box and create (or join) a
   room. Most are LIVE IN PRODUCTION — they are secrets to be found, not dev
   tools any more — and the rest stay behind ALLOW_TEST_CHEATS=1.

   THE ONE RULE: NO CODE MAY MOVE THE LEADERBOARD. That is not a promise made
   in a comment and then left to each code to keep — it is enforced below in
   applyNameCode, which snapshots every field a board is built from, runs the
   code, and puts those fields back. A code that touches one is silently undone.
   The fields are the real ones, read off lib/ranking.js rather than guessed:

     · lp                       the all-time board's SCORE
     · seasons                  every period board's score AND its entry bar
     · gamesPlayed              all-time ELIGIBILITY (alltimeEligible: > 0)
     · wins, totalCorrect       compareRows TIEBREAKERS — they move a rank
     · bestStreak               printed on the row

   This matters because a board placement is not just a number: settleRewards
   mints real prizes from it. A code that could nudge someone onto a ladder
   would be paying them, which is why "it only bumps a tiebreaker" is not a
   small thing and is refused too.

   THE CODES:
     bugatti    — +100,000 gold, EVERY use. No cap and no once-flag: it is
                  meant to be re-used
     moneyman   — +50,000 gold, EVERY use. The mid-sized pour — one Ultra
                  Chest's worth at a time
     jackpot    — +5 of every chest, so every tier's opening cinematic is
                  available back-to-back
     bigchest   — +2 of every chest. The small pour, for when five of each is
                  more inventory than you want
     badluck    — arms BOTH pity counters one below their guarantee, so the
                  very next eligible chest is a guaranteed epic+ AND a
                  guaranteed new item
     chadslayer — credits a Chad Bot win (botWins.hard): Ultra Chest
                  eligibility and the beatBot-gated Ghost Jig emote
     onfire     — arms the daily streak one below the 30-day milestone, so
                  today's Daily pays the big streak-milestone chest
     collector  — grants EVERY cosmetic in the catalog and settles whatever
                  collection milestones that reaches
     veteran    — unlocks every emote. It grants them OUTRIGHT, through the
                  owned list emoteUnlocked already honours, rather than by
                  faking the wins/games/words those emotes are gated on —
                  because every one of those counters is a leaderboard field.
                  This is the whole "no board impact" rule in one code: it
                  delivers the THING (a full emote tray) without the STATS
     broke      — sets gold to ZERO, chests and cosmetics untouched, for the
                  can't-afford copy in the shop and the chest sheet

   DEV ONLY (ALLOW_TEST_CHEATS=1):
     resetme    — wipes the CURRENT profile back to brand-new. Deliberately
                  NOT rolled out: it is irreversible, and a real player who
                  happened to type it as a name would lose everything. It is
                  also the one code allowed past the leaderboard guard, since
                  a reset must be able to zero its own board fields — it only
                  ever erases the player who typed it, and can never lift
                  anyone up a ladder

   Adding one: put it in NAME_CODES and nowhere else — the call site, the
   toast, the collision test and the leaderboard-invariant test all read this
   table. Names must be lowercase, stay ≤ 12 characters (the name input's
   maxlength) and must not collide with a lib/rules NAME_EASTER_EGGS key;
   test/dev-cheats.test.js pins all of it. `live:true` means production. */
const LEADERBOARD_FIELDS = ["lp", "wins", "gamesPlayed", "totalCorrect", "bestStreak"];
const NAME_CODES = {
  bugatti: { live: true, label: "🪙 100,000 gold",
    apply(prof) { prof.coins += 100000; } },
  moneyman: { live: true, label: "🪙 50,000 gold",
    apply(prof) { prof.coins += 50000; } },
  jackpot: { live: true, label: "🎁 5 of every chest",
    apply(prof) { for (const id of ECON.CHEST_IDS) grantChest(prof, id, 5); } },
  bigchest: { live: true, label: "🎁 2 of every chest",
    apply(prof) { for (const id of ECON.CHEST_IDS) grantChest(prof, id, 2); } },
  badluck: { live: true, label: "🍀 Your next chest is a guaranteed epic+ and a new item",
    apply(prof) {
      prof.pity = prof.pity || { sinceEpic: 0, sinceNew: 0 };
      prof.pity.sinceEpic = Math.max(0, ECON.PITY.epicAfter - 1);
      prof.pity.sinceNew = Math.max(0, ECON.PITY.newItemAfter - 1);
    } },
  chadslayer: { live: true, label: "👻 A Chad Bot win, credited",
    apply(prof) {
      prof.botWins = prof.botWins || { easy: 0, medium: 0, hard: 0 };
      prof.botWins.hard = (prof.botWins.hard || 0) + 1;
    } },
  onfire: { live: true, label: "🔥 Daily streak armed to 29",
    apply(prof) {
      prof.daily = prof.daily || {};
      prof.daily.streak = 29;
      prof.daily.lastDate = yesterdayKey();
    } },
  /* Ownership is written the same way a real purchase writes it — into
     prof.owned[OWNED_KEY[type]], by id — and the collection milestones are
     then settled off it, so this lands on the state a completed collection
     would actually be in, gold and milestone chests included. */
  collector: { live: true, label: "🖼️ Every cosmetic in the game",
    apply(prof) {
      for (const item of ECON.ALL_COSMETICS) {
        const bucket = prof.owned[OWNED_KEY[item.type]];
        if (Array.isArray(bucket) && !bucket.includes(item.id)) bucket.push(item.id);
      }
      awardCollectionMilestones(prof);
    } },
  /* prof.owned.emotes is the list emoteUnlocked() already honours ("legacy
     purchases honored") — the ONLY route to an unlocked emote that does not
     run through a stat. Every other route is wins / lp / gamesPlayed /
     totalCorrect / bestStreak / eliminations, and the first five of those are
     leaderboard fields the guard below would put straight back. */
  veteran: { live: true, label: "😀 Every emote unlocked",
    apply(prof) {
      if (!Array.isArray(prof.owned.emotes)) prof.owned.emotes = [];
      for (const em of EMOTES)
        if (!prof.owned.emotes.includes(em.id)) prof.owned.emotes.push(em.id);
      prof.botWins = prof.botWins || { easy: 0, medium: 0, hard: 0 };
      for (const lvl of ["easy", "medium", "hard"])
        prof.botWins[lvl] = Math.max(prof.botWins[lvl] || 0, 1);
    } },
  broke: { live: true, label: "🕳️ Gold emptied to zero",
    apply(prof) { prof.coins = 0; } },
  resetme: { live: false, movesBoard: true, label: "♻️ Profile reset to brand new",
    apply(prof) {
      const fresh = newProfile(prof.id, prof.name, prof.equipped && prof.equipped.avatar);
      for (const k of Object.keys(prof)) delete prof[k];
      Object.assign(prof, fresh);
    } }
};
const NAME_CODE_NAMES = Object.keys(NAME_CODES);
const LIVE_NAME_CODES = NAME_CODE_NAMES.filter(n => NAME_CODES[n].live);

/* The leaderboard fields, before and after. seasons is compared as JSON
   because it is a nested object a code could reach into; the others are
   plain numbers. Restoring is unconditional and cheap — cheaper than being
   clever about whether anything changed. */
function boardStateOf(prof) {
  const snap = { seasons: JSON.stringify(prof.seasons || {}) };
  for (const f of LEADERBOARD_FIELDS) snap[f] = prof[f];
  return snap;
}
function restoreBoardState(prof, snap) {
  for (const f of LEADERBOARD_FIELDS) prof[f] = snap[f];
  if (JSON.stringify(prof.seasons || {}) !== snap.seasons) prof.seasons = JSON.parse(snap.seasons);
}
/* Run the secret code this name spells, if any. Returns the toast label for
   what was granted, or null when the name is just a name. */
function applyNameCode(prof, name) {
  if (!prof) return null;
  const key = String(name || "").trim().toLowerCase();
  // hasOwnProperty, not `NAME_CODES[key]`: a player named "constructor" or
  // "toString" must be an ordinary player, not a call into Object.prototype.
  if (!Object.prototype.hasOwnProperty.call(NAME_CODES, key)) return null;
  const code = NAME_CODES[key];
  if (!code.live && !ALLOW_TEST_CHEATS) return null;
  const board = code.movesBoard ? null : boardStateOf(prof);
  code.apply(prof);
  if (board) restoreBoardState(prof, board);
  saveProfiles();
  invalidateLpBoard();
  return code.label;
}
function applyNameEasterEggs(prof, name) {
  if (!prof) return null;
  const egg = nameEasterEgg(name);
  if (!egg) return null;
  const granted = [];
  if (egg.background && Array.isArray(prof.owned.backgrounds) && !prof.owned.backgrounds.includes(egg.background)) {
    prof.owned.backgrounds.push(egg.background);
    granted.push(egg.label);
  }
  if (egg.coins && egg.once && !prof[egg.once]) {
    prof[egg.once] = true;
    prof.coins += egg.coins;
    granted.push(egg.label);
  }
  if (granted.length) saveProfiles();
  return granted.length ? granted : null;
}
/* SERVER-AUTHORITATIVE AVATAR OWNERSHIP.
   The client may ask for an avatar id; this decides whether it gets it. The
   id must (1) exist in the authoritative catalog, (2) be an item of type
   "avatar" — not a frame or bomb id smuggled into the avatar slot — and
   (3) either be a free starter or actually appear in the profile's owned
   list. A path, a symbol name, a chunk of SVG or any other invented string
   fails at step (1). */
function ownsAvatar(prof, avatarId) {
  const item = COSMETIC_BY_ID_SAFE(avatarId);
  if (!item || item.type !== "avatar") return false;
  if (FREE_AVATARS.includes(avatarId)) return true;
  if (!prof || !Array.isArray(prof.owned && prof.owned.avatars)) return false;
  return prof.owned.avatars.includes(avatarId);
}
function COSMETIC_BY_ID_SAFE(id) {
  return typeof id === "string" ? ECON.COSMETIC_BY_ID.get(id) || null : null;
}
function ownsKey(prof, type, key) {
  const freeKey = (type === "frame" || type === "background") ? "none" : "classic";
  if (key === freeKey) return true;
  if (!prof) return false;
  const pool = SHOP[OWNED_KEY[type]] || [];
  return pool.some(it => it.key === key && prof.owned[OWNED_KEY[type]].includes(it.id));
}
/* What a player actually gets to wear. Runs the request through the legacy
   emoji migration first so an old client (or an old room-join payload still
   carrying "🧙") resolves to a real id instead of being rejected, then falls
   back through: what they asked for → what they already have equipped →
   the default starter. Always returns a valid, owned id. */
/* Avatar for a leaderboard row. The boards read profiles straight out of the
   map rather than through getProfile, so this is the serialisation boundary's
   own guarantee that the client is only ever handed a real catalog id — no
   emoji, no null, whatever state the stored record happens to be in. */
function boardAvatar(prof) {
  return AVATARS_LIB.resolveAvatarId(prof && prof.equipped && prof.equipped.avatar);
}
function allowedAvatar(prof, requested) {
  const wanted = AVATARS_LIB.resolveAvatarId(requested);
  if (ownsAvatar(prof, wanted)) return wanted;
  const equipped = prof && prof.equipped ? AVATARS_LIB.resolveAvatarId(prof.equipped.avatar) : null;
  if (equipped && ownsAvatar(prof, equipped)) return equipped;
  return DEFAULT_AVATAR;
}
function dailySummary(prof) {
  const today = todayKey();
  if (!prof) return { date: today, completedToday: false, streak: 0, total: 0, inProgress: false, progressCount: 0 };
  const completedToday = prof.daily.lastDate === today;
  const prog = prof.daily.progress;
  const inProgress = !completedToday && prof.daily.startedDate === today && !!prog && prog.date === today;
  return {
    date: today,
    completedToday,
    streak: prof.daily.streak || 0,
    total: prof.daily.total || 0,
    inProgress,
    progressCount: inProgress ? (prog.results || prog.answers || []).length : 0,
    resetInMs: msToNextDailyReset() // the client counts down from this — one clock, the server's
  };
}
/* ---------------- paying a claim out ----------------
   Gold, chests and prize cosmetics all flow through the same helpers the rest
   of the game uses, so a grant can never mint a chest type, a cosmetic id or a
   gold amount that the catalogs do not know about. A prize cosmetic the player
   somehow already owns is converted to gold rather than silently vanishing. */
function payGrants(prof, grants) {
  const applied = { gold: 0, chests: {}, items: [], dupeGold: 0 };
  for (const g of grants) {
    const c = g.contents || {};
    if (c.gold > 0) { prof.coins += c.gold; prof.goldEarned = (prof.goldEarned || 0) + c.gold; applied.gold += c.gold; }
    for (const [id, n] of Object.entries(c.chests || {})) {
      if (!ECON.CHESTS[id]) continue;
      grantChest(prof, id, n);
      applied.chests[id] = (applied.chests[id] || 0) + n;
    }
    for (const id of c.items || []) {
      if (grantPrize(prof, id)) applied.items.push(id);
      else {
        // Already owned — pay the duplicate value on the same scale the chest
        // economy uses, so a repeat winner is never handed literally nothing.
        const it = CATALOG.PRIZE_BY_ID.get(id);
        const gold = it ? (ECON.DUPLICATE_GOLD[it.rarity] || 0) : 0;
        prof.coins += gold; prof.goldEarned = (prof.goldEarned || 0) + gold;
        applied.gold += gold; applied.dupeGold += gold;
      }
    }
  }
  invalidateBoards();
  return applied;
}

/* ---------------- the Reward Drops payload ----------------

   ONE call, feeding the whole screen: what is claimable now, where this player
   stands in every scope, what each board pays, achievement progress, and the
   claimed history.

   Every rank in here comes from rankedBoard() — the same function the
   Leaderboard page and the header badge use — so the three screens cannot
   disagree. Other players' scores never appear; only the top-10 preview each
   board already shows publicly, plus the viewer's own numbers. */
function rewardsPayload(prof) {
  const now = Date.now();
  const ids = periodIds(now);
  const ladders = CATALOG.LADDERS;
  const standings = {};
  for (const scope of RANK.SCOPES) {
    const isPeriod = scope !== "alltime";
    const ladder = isPeriod ? ladders[scope] : null;
    const id = isPeriod ? ids[scope] : null;
    const rows = rankedBoard(scope, id);
    const tiers = ladder ? ladder.tiers : [];
    const prog = RANK.progressOn(rows, prof.id, tiers);
    const mine = isPeriod ? RANK.seasonScore(prof, scope, id) : null;
    standings[scope] = {
      scope, periodId: id,
      periodLabel: isPeriod ? PERIOD.periodLabel(scope, id, now) : "All time",
      settlesInMs: isPeriod ? PERIOD.msToSettlement(scope, now) : null,
      settlesAt: isPeriod ? (PERIOD.periodBounds(scope, id) || {}).end || 0 : 0,
      settlementLabel: isPeriod ? PERIOD.settlementLabel(scope, now) : null,
      rank: prog.rank,
      // On the board: the ranked score. Below the entry bar: what they have
      // banked so far, so "3 of 10 LP to enter" can be an honest sentence.
      score: prog.rank > 0 ? prog.score : (mine ? mine.lp || 0 : (scope === "alltime" ? prof.lp || 0 : 0)),
      entrants: prog.entrants,
      qualified: prog.rank > 0,
      minLp: ladder ? ladder.minLp : 0,
      toNextRank: prog.toNextRank, nextRankName: prog.nextRankName,
      nextTier: prog.nextTier, toNextTier: prog.toNextTier,
      tier: RANK.tierForRank(tiers, prog.rank),
      top: rows.slice(0, 10).map(r => ({
        rank: r.rank, name: r.name, avatar: r.avatar, frame: r.frame,
        score: r.score, lp: r.lp, wins: r.wins, you: r.profileId === prof.id
      }))
    };
  }
  const stats = statsFor(prof);
  const granted = new Set((prof.grants || []).filter(g => g.sourceType === "achievement").map(g => g.sourceId));
  const grantsById = {};
  for (const g of prof.grants || []) if (g.sourceType === "achievement") grantsById[g.sourceId] = g;
  return {
    generation: boardGeneration,
    serverNow: now,
    pending: LEDGER.sortedPending(prof).map(LEDGER.publicGrant),
    history: LEDGER.sortedHistory(prof, 40).map(LEDGER.publicGrant),
    standings,
    ladders: CATALOG.publicLadders(),
    achievements: ACH.publicList(stats, granted, grantsById),
    achievementSummary: ACH.summary(stats, granted),
    achievementCategories: ACH.CATEGORIES,
    /* Live goal progress for both periods. Derived, never stored: the three
       goals come from the period id and the numbers come from the same
       baseline settleGoals just used, so the card the player reads and the
       payout they receive cannot disagree. */
    goals: goalsPayload(prof, stats, now),
    prizeCatalog: PUBLIC_PRIZES,
    sets: CATALOG.SETS
  };
}

/* The goal cards for both scopes, plus when each period rolls over. */
function goalsPayload(prof, stats, now = Date.now()) {
  const out = {};
  for (const scope of ["daily", "weekly"]) {
    const periodId = PERIOD.periodId(scope, now);
    const state = GOALS.ensureState(prof, scope, periodId, stats);
    out[scope] = {
      periodId,
      resetInMs: PERIOD.msToSettlement(scope, now),
      items: GOALS.listFor(scope, periodId, state.base, stats)
    };
  }
  return out;
}

/* ---------------- in-match feats ----------------

   Achievements about HOW you played ("pass the bomb with under a second left",
   "answer in under 1.5 seconds", "win without a single miss") need counters
   the profile does not otherwise keep. They are accumulated on the ROOM PLAYER
   during the match — cheap, and thrown away with the room if the match never
   finishes — and folded into the profile exactly once, inside the same
   idempotency guard that protects lp and coins. A double game-over therefore
   cannot inflate them any more than it can inflate LP.

   Every value here is measured by the server from its own clock and its own
   word list. The browser reports nothing. */
const FAST_ANSWER_MS = 1500;     // "answered before most people finish reading"
const CLUTCH_MS_LEFT = 1000;     // "passed it with the fuse basically gone"

/** The per-turn counters, created lazily on the room player. */
function playerFeats(p) { return p._feats || (p._feats = {
  passes: 0, fastAnswers: 0, clutch: 0, misses: 0,
  hardWords: 0, bossWords: 0, longestWord: 0, charsTyped: 0, answerMs: 0, sweetDeath: 0, spellWords: 0
}); }

/* Record one correct answer. `msLeft` is how much fuse remained, `totalMs` the
   window it started with — the difference is how long the answer took. */
function notePlayerCorrect(room, p, word, { msLeft, totalMs, boss, obscurity }) {
  const f = playerFeats(p);
  const tookMs = Math.max(0, (totalMs || 0) - (msLeft || 0));
  f.passes++;
  f.answerMs += tookMs;
  f.charsTyped += word.length;
  if (tookMs > 0 && tookMs < FAST_ANSWER_MS) f.fastAnswers++;
  if (msLeft > 0 && msLeft < CLUTCH_MS_LEFT) f.clutch++;
  if (boss) f.bossWords++;
  if ((obscurity || 0) >= 3) f.hardWords++;
  f.longestWord = Math.max(f.longestWord, word.length);
  if (/^spell/i.test(word)) f.spellWords++;
}
/** Record one miss (wrong spelling or timeout). */
function notePlayerMiss(p, word) {
  const f = playerFeats(p);
  f.misses++;
  if (/candy|sweet|sugar/i.test(word || "")) f.sweetDeath++;
}

/* ---- live typing telemetry -------------------------------------------------

   The same two counters the achievement feats already keep (charsTyped over
   answerMs, passes over passes+misses) read as a SPEED and a HIT RATE, and
   those are the two numbers a speller actually wants to know about themselves
   while they are spelling. They used to be folded into a profile record at the
   end of a match and never shown during one.

   Measured entirely from the server's own clock over the time a player spent
   with the bomb — never wall-clock match length, which would punish everybody
   in a big lobby for waiting their turn — so a client cannot inflate either of
   them any more than it can inflate gold. Five characters to a "word", the
   standard convention.

   Both return null when there is not enough evidence yet, and the client draws
   a dash rather than a made-up zero: one word in is not a WPM. */
const WPM_MIN_MS = 900;        // under a second of typing is noise, not a speed
const WPM_SANE_MAX = 400;      // beyond this, a clock skewed or a turn mis-measured
function livePlayerWpm(p) {
  if (p && p.twitchSeat) return null;   // a crowd has no typing speed — and a vote has no keystrokes
  const f = p && p._feats;
  if (!f || !(f.answerMs > WPM_MIN_MS) || !(f.charsTyped > 0)) return null;
  const wpm = Math.round((f.charsTyped / 5) / (f.answerMs / 60000));
  return (wpm > 0 && wpm < WPM_SANE_MAX) ? wpm : null;
}
function livePlayerAccuracy(p) {
  const f = p && p._feats;
  if (!f) return null;
  const tried = (f.passes || 0) + (f.misses || 0);
  if (!tried) return null;
  return Math.round((100 * (f.passes || 0)) / tried);
}

/* Fold a finished match's feats into the profile. Called once per player per
   match, inside the `fresh` guard in grantGameRewards. */
function foldMatchFeats(prof, room, p, { isWin, multi, humansN, winner, wasEliminated }) {
  const f = prof.feats || (prof.feats = {});
  const rec = prof.records || (prof.records = {});
  const m = p._feats || playerFeats(p);
  const add = (k, v) => { if (v > 0) f[k] = (f[k] || 0) + v; };
  add("passes", m.passes);
  add("fastAnswers", m.fastAnswers);
  add("clutch", m.clutch);
  add("misses", m.misses);
  add("hardWords", m.hardWords);
  add("bossWords", m.bossWords);
  add("sweetDeaths", m.sweetDeath);
  add("spellWords", m.spellWords);
  rec.longestWord = Math.max(rec.longestWord || 0, m.longestWord);

  /* Words per minute, measured over the time this player actually spent
     answering — not wall-clock match length, which would punish anyone in a
     big lobby for waiting their turn. Five characters to a "word", the
     standard convention. */
  if (m.answerMs > 2000 && m.charsTyped > 0) {
    const wpm = Math.round((m.charsTyped / 5) / (m.answerMs / 60000));
    if (wpm > 0 && wpm < 400) rec.bestWpm = Math.max(rec.bestWpm || 0, wpm);
  }

  const won = !!(winner && winner.id === p.id);
  if (won) {
    if (m.misses === 0) add("perfect", 1);
    if (multi && humansN >= 2) add("multiWins", 1);
    if (room.players.length >= 6) add("bigLobbyWins", 1);
    // A win from the last heart: the player took damage and still finished
    // alive. `startHearts - hearts` is how much they lost.
    if ((p.hearts || 0) === 1 && (room.settings.hearts || 3) > 1) add("comebacks", 1);
    if (isLateNight()) add("lateWins", 1);
  }
  void isWin; void wasEliminated;
  // When you played, in Pacific time — the two "secret" time-of-day feats.
  const h = PERIOD.zonedParts(Date.now()).hour;
  if (h >= 0 && h < 4) add("nightGames", 1);
  else if (h >= 5 && h < 7) add("dawnGames", 1);
}
function isLateNight() { const h = PERIOD.zonedParts(Date.now()).hour; return h >= 2 && h < 5; }

/* ---------------- Word Rush feats ----------------
   The bomb match and the honeycomb are two different games wearing the same
   profile, and until now only one of them left a mark on it: every achievement
   in the list read counters that only foldMatchFeats ever wrote. So a player
   could win two hundred Word Rush matches and have nothing to show for it
   beyond gold.

   Everything below is read off the slate the SERVER kept during the match —
   the same object the scoreboard and the awards were computed from — so none
   of it is a number the browser could assert. Called from grantRushRewards,
   inside the same `fresh` guard that protects gold and LP, so a duplicated
   game over cannot inflate a single one of them. */
const RUSH_LONG_WORD = 7;      // "a big find" in a five-letter-minimum honeycomb
const RUSH_CLEAN_MIN = 5;      // a clean round has to be a ROUND, not one lucky word
function foldRushFeats(prof, slate, { isWin, wonRoom }) {
  const f = prof.feats || (prof.feats = {});
  const rec = prof.records || (prof.records = {});
  const add = (k, v) => { if (v > 0) f[k] = (f[k] || 0) + v; };
  const rounds = (slate && slate.rounds) || [];
  add("rushGames", 1);
  if (isWin) add("rushWins", 1);
  if (wonRoom) add("rushRoomWins", 1);
  let words = 0, pangrams = 0, clean = 0, longFinds = 0, bestRound = 0, longest = 0;
  for (const r of rounds) {
    const found = r.words || [];
    words += found.length;
    pangrams += r.pangrams || 0;
    if ((r.misses || 0) === 0 && found.length >= RUSH_CLEAN_MIN) clean++;
    bestRound = Math.max(bestRound, r.score || 0);
    for (const w of found) {
      longest = Math.max(longest, w.length);
      if (w.length >= RUSH_LONG_WORD) longFinds++;
    }
  }
  add("rushWords", words);
  add("rushPangrams", pangrams);
  add("rushCleanRounds", clean);
  add("rushLongWords", longFinds);
  add("rushRounds", rounds.length);
  rec.rushBestRound = Math.max(rec.rushBestRound || 0, bestRound);
  rec.rushBestMatch = Math.max(rec.rushBestMatch || 0, slate ? (slate.cumulative || 0) : 0);
  rec.rushBestChain = Math.max(rec.rushBestChain || 0, slate ? (slate.matchBestChain || 0) : 0);
  rec.rushLongestWord = Math.max(rec.rushLongestWord || 0, longest);
}

/* ---------------- Gauntlet feats ----------------
   The Gauntlet already kept records (bestDepth, bestScore, runs, totalDepth)
   because the MODE is played against them. What it never kept is the shape of
   a run — whether the pot was banked or lost, how far it was pushed, how long
   the chain got, how deep it went without a mistake — which is precisely the
   part worth chasing. Folded from the summary lib/gauntlet.js produces, once
   per finished run. */
function foldGauntletFeats(prof, sum) {
  if (!sum) return;
  const f = prof.feats || (prof.feats = {});
  const rec = prof.records || (prof.records = {});
  const add = (k, v) => { if (v > 0) f[k] = (f[k] || 0) + v; };
  add("gauntletRuns", 1);
  add("gauntletDepth", sum.depth || 0);
  add("gauntletCorrect", sum.correct || 0);
  add("gauntletPushed", sum.pushes || 0);
  if ((sum.banked || 0) > 0) add("gauntletBanks", 1);
  if (sum.wiped) add("gauntletWipes", 1);
  if (sum.retired) add("gauntletRetires", 1);
  rec.gauntletBestPot = Math.max(rec.gauntletBestPot || 0, sum.banked || 0);
  rec.gauntletBestChain = Math.max(rec.gauntletBestChain || 0, sum.bestChain || 0);
  rec.gauntletBestPush = Math.max(rec.gauntletBestPush || 0, sum.bestPushed || 0);
  // The deepest run with NOTHING wrong in it. Not "deepest" and not "cleanest"
  // — the two together, which is the only version of this that is hard.
  if (!(sum.wrong > 0)) rec.gauntletCleanDepth = Math.max(rec.gauntletCleanDepth || 0, sum.depth || 0);
}

/* ---------------- live synchronisation ----------------

   A rank, a score or a reward can change while a player is looking at a page.
   Rather than making every screen poll, the sockets belonging to a profile are
   tracked and the new state is PUSHED the moment the server changes it.

   Keyed by profile id, not socket id, so all of a player's open tabs stay in
   step — which is also what stops two tabs from disagreeing about whether a
   reward is still claimable. */
const socketsByProfile = new Map();   // profileId -> Set<socket>
function trackSocket(socket, pid) {
  if (!socket || !pid) return;
  let set = socketsByProfile.get(pid);
  if (!set) socketsByProfile.set(pid, set = new Set());
  set.add(socket);
  socket._rewardPid = pid;            // lets the disconnect handler find it back
}
/* Deliberately NOT its own socket.once("disconnect") listener. The connection
   handler already owns disconnect cleanup in one place, and registering a
   fresh listener on every profile_hello would accumulate them on a client that
   re-announces itself after each reconnect. */
function untrackSocket(socket) {
  const pid = socket && socket._rewardPid;
  if (!pid) return;
  const set = socketsByProfile.get(pid);
  if (!set) return;
  set.delete(socket);
  if (!set.size) socketsByProfile.delete(pid);
}
/* Push the whole reward picture to every tab this player has open. Called
   after anything that can move a rank or mint a grant: a finished match, a
   finished Daily, a claim. The payload is the SAME one rewards_get returns,
   so a pushed update and a requested one can never render differently.

   Prunes as it goes, so a socket that died without a clean disconnect cannot
   keep a profile's entry — or a payload's worth of work — alive forever. */
function pushRewardState(prof) {
  const set = prof && socketsByProfile.get(prof.id);
  if (!set || !set.size) return;
  const live = [];
  for (const s of set) { if (s && s.connected !== false) live.push(s); else set.delete(s); }
  if (!set.size) socketsByProfile.delete(prof.id);
  if (!live.length) return;
  const payload = rewardsPayload(prof);
  const profile = publicProfile(prof);
  for (const s of live) s.emit("rewards_data", { ...payload, profile, pushed: true });
}

/* Why a player is NOT on a board they expected to be on. Returned with every
   leaderboard_data, and it is the single most important sentence on the page:
   an account sitting at #3 all-time that opens today's board and sees itself
   missing now gets told exactly why, instead of concluding the game is broken. */
function missingReason(prof, scope, periodId) {
  if (!prof) return { code: "no_profile", text: "No profile loaded yet." };
  if (scope === "alltime") {
    return (prof.gamesPlayed || 0) > 0
      ? null
      : { code: "no_games", text: "Finish one match and you'll appear here for good." };
  }
  const ladder = CATALOG.LADDERS[scope];
  const s = RANK.seasonScore(prof, scope, periodId);
  const have = s ? s.lp || 0 : 0;
  const label = scope === "weekly" ? "this week" : "today";
  if (!s || !(s.games > 0)) {
    return { code: "not_played", need: ladder.minLp, have: 0,
      text: `This board only counts Leader Points earned ${label} — it resets ${scope === "weekly" ? PERIOD.settlementLabel("weekly") : "every night"}. Play a match to enter.` };
  }
  return { code: "below_min", need: ladder.minLp, have,
    text: `${have} of ${ladder.minLp} LP needed to enter ${label}'s board.` };
}

/* The prize catalog as the client renders it. Built once — it is static. */
const PUBLIC_PRIZES = CATALOG.PRIZE_COSMETICS.map(c => ({
  id: c.id, type: c.type, key: c.key, name: c.name, rarity: c.rarity,
  pool: c.pool, flavor: c.flavor, art: c.art, set: c.set || null, hidden: !!c.hidden
}));
/* The client needs this table on EVERY screen, not just Reward Drops: a title
   under a name on the leaderboard, a badge on a player card in the arena
   and the equip row on the profile all resolve `key -> art` through it. It
   rides on the same `catalog` payload the shop uses so there is exactly one
   place the client learns what a cosmetic looks like.

   It is attached rather than declared inside SHOP because PUBLIC_PRIZES is
   built from the prize catalog, which loads after the shop one. Nothing
   downstream iterates SHOP generically — ALL_SHOP_ITEMS names its five
   buyable lists explicitly — so prizes cannot leak into a purchase path by
   being here. */
SHOP.prizes = PUBLIC_PRIZES;
SHOP.prizeDefaults = CATALOG.PRIZE_DEFAULT;
SHOP.prizeSets = CATALOG.SETS;

function publicProfile(prof) {
  if (!prof) return null;
  // emoteState is DERIVED server-side every time — the client just renders it.
  // equipped is re-sanitized on read so a stat that somehow went backwards
  // (e.g. an old restore) can never leave a locked emote sitting in the loadout.
  const equippedEmotes = sanitizeEquippedEmotes((prof.equipped && prof.equipped.emotes) || [...FREE_EMOTE_IDS], prof);
  /* Internal bookkeeping that never leaves the server: `claims`/`openLog` are
     idempotency keys and the chest recovery log; `grants` is the reward ledger
     (the client gets a curated projection of it from rewardsPayload, never the
     raw rows); `settledPeriods` and the legacy `periods` buckets are settlement
     state; `seasons` is every period score, of which the client only ever needs
     the one it is standing in. */
  const { claims, openLog, grants, settledPeriods, seasons, periods, periodsPrev, pendingDrops, dropLedger,
          gauntlet: rawGauntlet, ...safe } = prof;
  return { ...safe, daily: { ...prof.daily }, owned: { ...prof.owned },
    /* THE GAUNTLET RUN IS NOT A PROFILE FIELD THE CLIENT MAY HAVE.
       `gauntlet.run.current.word` is the answer to the word being spoken
       RIGHT NOW. Spreading the raw profile would have put it in every
       profile_data and profile_update payload — the exact shape of leak
       this project's own critique calls its most serious defect, arriving
       through a back door rather than the front. Only the records and the
       visible budget cross the wire; the live run has its own payload
       (gauntletState) which is built to contain no answer at all. */
    gauntlet: rawGauntlet ? {
      bestDepth: rawGauntlet.bestDepth || 0,
      bestScore: rawGauntlet.bestScore || 0,
      bestAt: rawGauntlet.bestAt || 0,
      runs: rawGauntlet.runs || 0,
      todayGold: rawGauntlet.todayGold || 0,
      todayRuns: rawGauntlet.todayRuns || 0,
      lastRun: rawGauntlet.lastRun || null,
      inRun: !!(rawGauntlet.run && !rawGauntlet.run.over)
    } : null,
    equipped: { ...prof.equipped, emotes: equippedEmotes },
    emoteState: { unlocked: unlockedEmoteIds(prof), equipped: equippedEmotes, max: MAX_EQUIPPED_EMOTES },
    // Chest/collection state is DERIVED here too, so the client never has to
    // (and never gets to) compute what it owns or what it's owed.
    chests: { ...(prof.chests || {}) },
    // How many rewards are waiting. Drives the nav dot and the header pill
    // without forcing a second round trip on every screen change.
    pendingDropCount: LEDGER.pendingCount(prof),
    pityStatus: ECON.pityStatus(prof.pity || {}),
    collection: ECON.collectionStats(ownedCosmeticIds(prof)),
    botChestBudget: (() => {
      const b = botChestBudget(prof);
      return { bronzeLeft: Math.max(0, ECON.ANTI_FARM.botChestsPerDay - b.bronze),
               ultraLeft: Math.max(0, ECON.ANTI_FARM.ultraChestsPerDay - b.ultra),
               bronzeMax: ECON.ANTI_FARM.botChestsPerDay, ultraMax: ECON.ANTI_FARM.ultraChestsPerDay };
    })() };
}

/* The economy, exactly as the server rolls it, projected for the client.
   Odds, guarantees, duplicate values, prices and acquisition labels all come
   straight out of lib/economy.js — the shop cannot show a number the server
   doesn't actually use, because there is only one set of numbers. */
let economyCache = null;
function economyPayload() {
  // Everything below is static — computed once and reused forever — EXCEPT
  // `featured`, which rotates once a day and must be recomputed on every call
  // so a server that's been up for a week still hands out today's deals.
  if (economyCache) return { ...economyCache, featured: ECON.dailyFeaturedDeals() };
  economyCache = {
    rarities: ECON.RARITIES,
    rarityMeta: ECON.RARITY_META,
    chests: ECON.CHEST_IDS.map(id => ECON.chestInfo(id)),
    buyableChests: ECON.BUYABLE_CHEST_IDS,
    maxBuyQty: ECON.MAX_CHEST_PURCHASE_QTY,
    maxOpenBatch: ECON.MAX_CHEST_OPEN_BATCH,
    maxOpenSalvo: ECON.MAX_CHEST_OPEN_SALVO,
    duplicateGold: ECON.DUPLICATE_GOLD,
    // The one cosmetic duplicates themselves pay for — so the shop can show
    // "37 / 50" against it instead of an opaque locked card.
    duplicateMilestone: { count: ECON.DUPLICATE_MILESTONE, item: ECON.DUPLICATE_MILESTONE_ITEM },
    pity: { epicAfter: ECON.PITY.epicAfter, newItemAfter: ECON.PITY.newItemAfter, epicEligible: ECON.PITY.epicEligible },
    milestones: ECON.COLLECTION_MILESTONES,
    antiFarm: {
      minMatchSeconds: Math.round(ECON.ANTI_FARM.minMatchMs / 1000),
      minRoomTurns: ECON.ANTI_FARM.minRoomTurns,
      botChestsPerDay: ECON.ANTI_FARM.botChestsPerDay,
      ultraChestsPerDay: ECON.ANTI_FARM.ultraChestsPerDay
    },
    matchChests: ECON.MATCH_CHESTS,
    dailyStreakMilestones: ECON.DAILY_STREAK_MILESTONES,
    dailyChestMinCorrect: ECON.DAILY_CHEST_MIN_CORRECT,
    gold: ECON.GOLD,
    // Per-cosmetic acquisition truth: rarity, which chests contain it, and the
    // exact sentence the UI shows on a locked card.
    acquisition: ECON.ALL_COSMETICS.reduce((m, c) => {
      m[c.id] = { rarity: c.rarity, pool: c.pool, price: c.price,
        chests: ECON.chestsContaining(c.id), label: ECON.acquisitionLabel(c.id), badge: ECON.sourceBadge(c.id) };
      return m;
    }, {})
  };
  return { ...economyCache, featured: ECON.dailyFeaturedDeals() };
}


/* Restore a browser-side backup into a FRESHLY CREATED profile only — covers the
   "server lost its data" case without letting an existing profile be overwritten.

   COSMETICS ONLY. A browser backup is an UNSIGNED, FULLY CLIENT-CONTROLLED blob:
   there is no way to tell an honest player recovering from a wipe apart from a
   scripted socket posting `{lp:2000, wins:500, coins:50000}`. This function used
   to write those numbers straight in under "modest caps", which meant one socket
   message put a forged account at the top of the all-time LP board and handed it
   a week of gold. Caps do not fix that — they only set the price.

   So nothing competitive and nothing spendable crosses this boundary any more:
   LP, wins, gamesPlayed, bestStreak, totalCorrect, coins and the daily streak
   all stay at their newProfile() defaults. What IS restored is the player's
   LOOK — catalog-filtered cosmetic ownership and equipment — because that is
   the part a wipe victim actually mourns, it cannot be spent, and it cannot
   appear on any leaderboard. Real currency/stat durability is what
   DATABASE_URL is for; the README says so plainly.

   `restoredCosmetics` is stamped on the profile so a wave of forged backups
   is still countable in the logs and in /api/stats. */
function restoreFromBackup(prof, backup) {
  if (!backup || typeof backup !== "object") return false;
  const o = backup.owned || {};
  const ids = list => new Set(list.map(it => it.id));
  prof.owned.avatars = Array.isArray(o.avatars) ? [...new Set(o.avatars)].filter(id => ids(SHOP.avatars).has(id)) : [];
  prof.owned.frames  = Array.isArray(o.frames)  ? [...new Set(o.frames)].filter(id => ids(SHOP.frames).has(id))  : [];
  prof.owned.bombs   = Array.isArray(o.bombs)   ? [...new Set(o.bombs)].filter(id => ids(SHOP.bombs).has(id))   : [];
  prof.owned.arrows  = Array.isArray(o.arrows)  ? [...new Set(o.arrows)].filter(id => ids(SHOP.arrows).has(id))  : [];
  // Backgrounds: catalog ids only, AND never a secret (easter-egg) one — those
  // must be re-earned via the magic name, never forged in through a backup.
  prof.owned.backgrounds = Array.isArray(o.backgrounds)
    ? [...new Set(o.backgrounds)].filter(id => ids(SHOP.backgrounds).has(id) && !SECRET_OWNED_IDS.backgrounds.has(id)) : [];
  const restoredEmotes = Array.isArray(o.emotes) ? [...new Set(o.emotes)].filter(id => ids(SHOP.emotes).has(id)) : [];
  prof.owned.emotes = restoredEmotes; // legacy purchase record only — unlocks are stat-derived (lib/rules.emoteUnlocked)
  const eqB = backup.equipped || {};
  prof.equipped.emotes = sanitizeEquippedEmotes(Array.isArray(eqB.emotes) ? eqB.emotes : [...FREE_EMOTE_IDS], prof);
  const eq = backup.equipped || {};
  // A backup written before the SVG avatars shipped carries an emoji here;
  // migrate it the same way a stored profile is migrated, then apply the
  // usual ownership check so a forged backup still cannot equip anything.
  const restoredAvatar = AVATARS_LIB.resolveAvatarId(eq.avatar);
  if (typeof eq.avatar === "string" && ownsAvatar(prof, restoredAvatar)) prof.equipped.avatar = restoredAvatar;
  for (const t of ["frame", "bomb", "arrow"]) {
    if (typeof eq[t] === "string" && (eq[t] === (t === "frame" ? "none" : "classic") || ownsKey(prof, t, eq[t]))) prof.equipped[t] = eq[t];
  }
  // The daily streak is NOT restored: streak milestones (3/7/14/30) pay out
  // chests, so a forged `daily.streak` is a chest printer. It re-earns from 0.
  prof.restoredCosmetics = true;
  // Every restore is logged so a wave of forged backups is visible in the server logs.
  const n = ["avatars", "frames", "bombs", "arrows", "backgrounds"].reduce((a, k) => a + prof.owned[k].length, 0);
  console.log(`[restore] pid=${prof.id} cosmetics=${n} (stats/currency intentionally NOT restored)`);
  invalidateLpBoard();
  return true;
}

/* ================= THE COMEBACK — a gift, never a bill =================
   lib/comeback.js decides what a returning player is owed. This grants it,
   exactly once, keyed against the same claims set every other reward in the
   game uses.

   Note what is NOT here: nothing decays, nothing expires, and no code path
   can reduce a streak, a balance or a record because somebody was away. The
   only thing an absence can do in this codebase is earn you something.
   ===================================================================== */
function grantComeback(prof) {
  if (!prof) return null;
  // An undismissed card from a previous session is still owed — show it
  // again rather than quietly dropping it. A gift the player never saw is a
  // gift that was not given.
  if (prof.comeback) return prof.comeback;

  /* FIRST CONTACT. A comeback is a claim about an absence, and this system
     can only honestly make that claim about an absence it was present for.

     Two things go wrong without this anchor, and the second is the serious
     one:

       · A legacy profile carrying a sentinel `lastPlayed` (0, or an early
         epoch value from a much older schema) reads as an absence of
         decades and mints the top tier off corrupt data.
       · Far worse: on the day this ships, EVERY existing player whose last
         session was over three days ago is instantly owed a gift. That is
         a large, unplanned, retroactive payout into a live economy, handed
         out for an absence nobody designed a reward for.

     So the first time a profile is seen by this code it is stamped and
     granted nothing. From that moment the absence is real, measured, and
     ours to reward. A genuinely lapsed player is at most one session away
     from the gift they are owed, which is the right price for never paying
     one that was not earned. */
  if (!prof.cbAnchor) {
    prof.cbAnchor = Date.now();
    saveProfiles();
    return null;
  }
  const offer = COMEBACK.comebackFor({
    // The later of the two: a real session, or the moment this system first
    // met them. Never earlier than the anchor, so an absence is only ever
    // counted from a point this server can actually vouch for.
    lastPlayed: Math.max(prof.lastPlayed || 0, prof.cbAnchor || 0),
    now: Date.now(),
    streak: prof.daily ? (prof.daily.streak || 0) : 0,
    dayKey: todayKey()
  });
  if (!offer) return null;
  if (!claimOnce(prof, offer.key)) return null;
  grantChest(prof, offer.chest, 1);
  prof.coins += offer.gold;
  prof.goldEarned = (prof.goldEarned || 0) + offer.gold;
  /* The streak freeze. Granted as a TOKEN the player chooses to spend, not
     applied behind their back: a streak silently restored is a streak that
     never meant anything, and the choice to use it is the part that feels
     like a reprieve rather than a handout. */
  if (offer.freeze) {
    prof.freeze = (prof.freeze || 0) + 1;
    prof.frozenStreak = Math.max(prof.frozenStreak || 0, offer.freeze.streak);
  }
  prof.comeback = {
    ...offer,
    chestInfo: ECON.chestInfo(offer.chest),
    grantedAt: Date.now()
  };
  saveProfiles();
  console.log(`[comeback] pid=${prof.id} away ${offer.days}d → ${offer.tier} (+${offer.gold}g, ${offer.chest})`);
  return prof.comeback;
}

/* ================= THE GAUNTLET — solo mode, unlocked by the Daily =================
   Rules, scoring and every tuning number live in lib/gauntlet.js (pure and
   independently tested). This section owns only the things a pure module
   must not: the word bank, the clock, and the authority over a live run.

   AUTHORITY, STATED ONCE
   The client is told the word (it has to be — it speaks it) and nothing else
   that matters. It never says how deep it got, what it banked, how long it
   took, or what it earned. Depth, pot, lives, the per-word clock and every
   coin are computed here, from the server's own clock, exactly like the
   Daily was hardened. A tampered client can lie about ONE answer being
   right, which the grader immediately checks against the real word.
   ================================================================= */

/* The scored ladder, built ONCE at boot.

   lib/word-difficulty.js already knows how hard a word is to SPELL (not how
   rare it is — see that file's header, it is the distinction the whole
   module exists for). Scoring the bank once at startup turns "what does
   floor 5 want" into an array lookup instead of a scan, and it means the
   Gauntlet's difficulty curve is derived from the same measurements the
   arena's tiers use rather than a second opinion about the same words.

   The proper-noun packs and the Spanish pack are excluded for the same
   reason Word Rush excludes them: a solo ladder that suddenly demands
   `kyoto` or `sombrero` has changed what game it is without asking. */
let GAUNTLET_POOL = null;
function gauntletPool() {
  if (GAUNTLET_POOL) return GAUNTLET_POOL;
  const SKIP = new Set([...(PROPER_PACKS || []), "spanish"]);
  const seen = new Set();
  const out = [];
  for (const [cat, shelves] of Object.entries(WORDS)) {
    if (SKIP.has(cat)) continue;
    for (const shelf of Object.values(shelves || {})) {
      for (const w of shelf || []) {
        const word = String(w || "").toLowerCase();
        // Shelf 5 is the joke tier — novelty entries that exist for the daily
        // and special events. A solo ladder is a test of spelling, not a dare.
        if (!word || seen.has(word) || word.length < 3) continue;
        if (WDIFF.isUnspeakable && WDIFF.isUnspeakable(word)) continue;
        seen.add(word);
        out.push({ word, score: WDIFF.scoreWord(word) });
      }
    }
  }
  out.sort((a, b) => a.score - b.score || a.word.localeCompare(b.word));
  GAUNTLET_POOL = out;
  console.log(`[gauntlet] scored ladder ready: ${out.length} words, difficulty ${out[0].score}..${out[out.length - 1].score}`);
  return GAUNTLET_POOL;
}

/* Is the Gauntlet open to this profile right now?

   The Daily is the key. Finish today's Daily Challenge and the Gauntlet is
   open for the rest of the day — which is the entire retention design in one
   rule: ninety seconds of warm-up buys the mode you actually want to play,
   every single day, and the reason to come back tomorrow is that the key
   turns again.

   Deliberately NOT a permanent unlock. A one-time gate is a tutorial; a
   daily one is a habit. And deliberately not paywalled, timed or purchasable
   — the only currency it accepts is playing the game. */
function gauntletUnlocked(prof) {
  return !!(prof && prof.daily && prof.daily.lastDate === todayKey());
}

/** Roll the visible daily gold budget over at the same instant everything else rolls. */
function gauntletDay(prof) {
  const today = todayKey();
  const g = prof.gauntlet;
  /* `chestKeys` is today's spent rungs of the chest ladder, and it rolls over
     here with everything else.

     IT IS DELIBERATELY NOT IN prof.claims. The general claims list is a FIFO
     capped at ANTI_FARM.claimHistory, and one match mints one key into it —
     so a player who plays forty matches can push the morning's Gauntlet
     claims off the end of it and re-earn rungs they already took. That was a
     one-key exposure when the mode paid a single chest; with a ladder of
     eight it would be a farm. This list is bounded by the ladder itself (at
     most eight entries), self-cleaning on the day boundary, and cannot be
     evicted by anything the player does elsewhere in the game. */
  if (g.goldDate !== today) { g.goldDate = today; g.todayGold = 0; g.todayRuns = 0; g.chestKeys = []; }
  if (!Array.isArray(g.chestKeys)) g.chestKeys = [];
  return g;
}

/* TODAY'S CHEST LADDER, with what is still on the table.

   The rungs and their rewards come from lib/gauntlet.js; the only thing this
   adds is `got`, read from the claims set — the same set the payout spends,
   so the ladder a player reads before a run and the one that pays after it
   can never disagree.

   It is published deliberately and in full. The house position on budgets
   (see lib/economy.js ANTI_FARM, and GOLD_DAILY_CAP above) is that a reward
   a player can see and plan around is a rule, and one they discover by
   watching a payout silently fail to arrive is a betrayal. */
function gauntletLadder(prof) {
  const spent = (prof && prof.gauntlet) ? gauntletDay(prof).chestKeys : [];
  return GAUNTLET.chestLadder().map(rung => ({
    ...rung,
    info: chestBrief(rung.chest),
    got: spent.includes(rung.key)
  }));
}

/* The four fields a chest needs to be NAMED on a screen, and nothing else.
   ECON.chestInfo() builds the full inspector payload — the whole pool, the
   exclusives, the duplicate-gold table — and the ladder is drawn on every
   summary push, for eight rungs at a time. Paying for that eight times to
   print an emoji and a name is how a cheap payload becomes an expensive
   one without anybody noticing. */
function chestBrief(id) {
  const c = ECON.CHESTS[id];
  return c ? { id: c.id, name: c.name, emoji: c.emoji, blurb: c.blurb } : null;
}

/* What the client is allowed to know about the state of the mode. Note what
   is absent: the current word (issued separately, one at a time) and the
   pool. */
function gauntletSummary(prof) {
  const base = {
    unlocked: false, bestDepth: 0, bestScore: 0, runs: 0,
    goldLeft: GAUNTLET.GOLD_DAILY_CAP, goldCap: GAUNTLET.GOLD_DAILY_CAP,
    lives: GAUNTLET.LIVES, floorSize: GAUNTLET.FLOOR_SIZE,
    pushCarry: GAUNTLET.PUSH_CARRY, heatMax: GAUNTLET.HEAT_MAX,
    resetInMs: msToNextDailyReset(), inRun: false, lastRun: null
  };
  if (!prof) return base;
  const g = gauntletDay(prof);
  return {
    ...base,
    unlocked: gauntletUnlocked(prof),
    bestDepth: g.bestDepth || 0,
    bestScore: g.bestScore || 0,
    bestRank: GAUNTLET.rankFor(g.bestDepth || 0),
    runs: g.runs || 0,
    todayRuns: g.todayRuns || 0,
    goldLeft: Math.max(0, GAUNTLET.GOLD_DAILY_CAP - (g.todayGold || 0)),
    inRun: !!(g.run && !g.run.over),
    lastRun: g.lastRun || null,
    chestLadder: gauntletLadder(prof)
  };
}

/* The live view of a run — everything the HUD paints. Derived, never trusted
   from the client, and it never contains the answer to the word in flight. */
function gauntletState(prof) {
  const run = prof.gauntlet.run;
  if (!run) return null;
  const floor = GAUNTLET.floorOf(run.depth);
  return {
    depth: run.depth, floor, lives: run.lives, pot: run.pot, banked: run.banked,
    chain: run.chain, heat: GAUNTLET.heatMult(run.chain),
    floorsPushed: run.floorsPushed, pushMult: GAUNTLET.pushMult(run.floorsPushed),
    floorSize: GAUNTLET.FLOOR_SIZE, awaitingChoice: !!run.awaitingChoice,
    over: !!run.over,
    inFloor: run.depth % GAUNTLET.FLOOR_SIZE,
    rank: GAUNTLET.rankFor(run.depth),
    bestDepth: prof.gauntlet.bestDepth || 0
  };
}

/* ---------------- daily spelling challenge (seeded per calendar day) ---------------- */
/* dailyWords + its seeded RNG live in lib/daily-words.js (pure, independently
   testable). todayKey / yesterdayKey come from lib/rules.js and roll over at a
   fixed UTC-8 boundary (midnight PST) instead of UTC midnight — see rules.js. */

/* ---------------- post-game rewards ----------------
   CHEST SOURCES (all of them server-decided; the client never says what it
   placed, what it beat, or what it earned):
     3+ humans  → 🥇 Golden / 🥈 Silver / 🥉 Bronze for 1st / 2nd / 3rd
     2 humans   → 🥈 Silver for the winner, 🥉 Bronze for the runner-up. A full
                  Golden Chest for winning a heads-up match would make "invite
                  one friend and alternate wins" the most efficient loop in the
                  game, which is exactly the kind of thing this pass avoids.
     vs bots    → 🥉 Bronze for winning, 🌀 Ultra for beating the Chad Bot,
                  nothing at all for losing.
   Every one of those is gated on the match actually having been played
   (matchQualifiesForChest) and on a per-day budget for bot farming. */
/* Did this player actually PLAY a match, or is this a scripted 5-second loop?
   This gate used to gate only the chest, which meant two sockets on
   `hearts: 1` could finish a "match" in about five seconds and collect full LP
   and gold — the top of the all-time board in a few minutes. LP, gold and
   lifetime stats now answer to it too.

   Two tiers, because one threshold cannot serve both jobs:

     · PROOF OF PLAY (always) — was a single word actually spelled in this
       room? A match in which nothing was ever resolved is not a match, and
       that is exactly the shape of an instant scripted loop. It is kept
       deliberately low rather than at the stricter minPlayerTurns /
       minRoomTurns pair, because those are measures a legitimate fast match
       fails — and withholding a real win, a real bot-beat unlock, or real
       gold from a player who sat through a genuine game (including one where
       the last opponent exploded before the bomb ever reached them) is the
       kind of arbitrary punishment that makes people stop trusting the
       economy.
     · STRICT (`strict`) — the room-level turn count AND a full 60 seconds of
       wall clock, on top of the above. Reserved for the rewards where being
       wrong is expensive: chests, and the ranked multiplayer LP that decides
       the all-time ladder. A farm loop is fast by construction, so this is
       the gate it cannot pass.

   Net effect: gold, lifetime stats and the token solo LP follow the honest
   player; the ladder and the chest table do not move for anyone who has not
   demonstrably sat through a real match. */
function matchDisqualification(room, player, { strict } = {}) {
  if ((room.turnsResolved || 0) < 1) return "no-turns-played";
  if (strict) {
    if ((player.turnsTaken || 0) < ECON.ANTI_FARM.minPlayerTurns) return "did-not-play";
    if ((room.turnsResolved || 0) < ECON.ANTI_FARM.minRoomTurns) return "too-few-turns";
    const durationMs = Date.now() - (room.roundStartedAt || Date.now());
    if (durationMs < ECON.ANTI_FARM.minMatchMs) return "short-match";
  }
  return null;
}

function matchChestReason(room, player, { multi, humansN, place, isLastAlive }) {
  // --- abuse gates: a chest requires a real match ---
  const dq = matchDisqualification(room, player, { strict: true });
  if (dq) return { chest: null, blocked: dq };

  if (multi) {
    const table = humansN >= 3 ? ECON.MATCH_CHESTS.podium : ECON.MATCH_CHESTS.duo;
    // Placement is computed against HUMAN placement only, so padding a lobby
    // with bots can't manufacture a podium finish.
    return { chest: (place >= 0 && place < table.length) ? table[place] : null };
  }
  // Practice (one human + bots): only the last one standing gets anything.
  if (!isLastAlive) return { chest: null };
  const beaten = new Set(room.players.filter(b => b.bot).map(b => b.botLevel));
  if (!beaten.size) return { chest: null };
  return { chest: beaten.has("hard") ? ECON.MATCH_CHESTS.chadWin : ECON.MATCH_CHESTS.botWin, vsBots: true };
}

function grantGameRewards(room) {
  // LP and recorded "wins" count only among REAL people — a lobby of one human
  // plus bots is practice (gold still flows, so cosmetics still progress), which
  // keeps the all-time leaderboard honest. Two+ humans = a ranked multiplayer game.
  const humansN = room.players.filter(p => !p.bot).length;
  const multi = humansN >= 2;
  const winner = alivePlayers(room)[0] || null;
  const order = [...(winner ? [winner.id] : []), ...room.eliminationOrder.slice().reverse()]
    .filter(id => playerById(room, id));
  // Human-only placement: bots occupy seats but never a podium slot.
  const humanOrder = order.filter(id => { const pl = playerById(room, id); return pl && !pl.bot; });
  // One match = one reward event, forever. The id is stamped at start_game and
  // every grant below is keyed on it, so a reconnect, a duplicated gameOver, or
  // a replayed room object can never pay a player twice.
  const matchId = room.matchId || ("m" + room.code + (room.roundStartedAt || 0));
  room.players.forEach(p => {
    if (p.bot) return; // bots have no profile and earn no progression
    const prof = p.profileId ? profiles.get(p.profileId) : null;
    if (!prof) return;
    const place = humanOrder.indexOf(p.id); // 0-based among humans, -1 if somehow unplaced
    const isWin = multi && place === 0;
    const wasEliminated = room.eliminationOrder.includes(p.id) || !p.alive;
    const correct = p.correct || 0;
    const rounds = Math.min(GOLD.maxRoundsPaid, Math.max(0, p.outRound || room.round || 1));
    const lp = multi ? (place >= 0 && place < LP_BY_PLACE.length ? LP_BY_PLACE[place] : LP_PARTICIPATION) : LP_SOLO_FINISH;
    const correctCoins = correct * GOLD.perCorrectWord;
    const survivalCoins = rounds * GOLD.perRoundSurvived;
    const winCoins = isWin ? GOLD.winBonus : 0;
    const placeCoins = multi
      ? (place >= 0 && place < GOLD.placement.length ? GOLD.placement[place] : GOLD.participation)
      : (winner && winner.id === p.id ? GOLD.soloFinish : 0);
    const coins = correctCoins + survivalCoins + winCoins + placeCoins;

    /* ---- chest ---- */
    const isLastAlive = !!(winner && winner.id === p.id);
    let { chest, blocked, vsBots } = matchChestReason(room, p, { multi, humansN, place, isLastAlive });
    let chestNote = null;
    if (chest && vsBots) {
      // Generous, visible daily budget on bot farming — it downgrades the
      // chest, it never touches gold, LP, or stats.
      const budget = botChestBudget(prof);
      if (chest === "ultra") {
        if (budget.ultra >= ECON.ANTI_FARM.ultraChestsPerDay) {
          chest = "golden";
          chestNote = `Daily Ultra Chest limit reached (${ECON.ANTI_FARM.ultraChestsPerDay}/day) — here's a Golden Chest instead.`;
        } else budget.ultra++;
      } else if (budget.bronze >= ECON.ANTI_FARM.botChestsPerDay) {
        chest = null;
        chestNote = `Daily bot-chest limit reached (${ECON.ANTI_FARM.botChestsPerDay}/day). Gold still counts — play a friend for more chests!`;
      } else budget.bronze++;
    }
    /* ---- payout gating ----
       `blocked` (from matchChestReason) is the STRICT verdict and governs the
       chest. Gold, stats and the token solo LP use the proof-of-play verdict.
       Ranked multiplayer LP — the only number that decides the all-time
       ladder — is held to the strict standard as well: previously it was
       granted unconditionally, so the fast-loop exploit minted the two things
       that actually matter (ladder position and currency). */
    const payoutDq = matchDisqualification(room, p);          // proof-of-play
    const rankedLpBlocked = multi && !!blocked;               // strict, ladder only
    const lpAwarded = rankedLpBlocked ? 0 : lp;
    // The whole payout is idempotent as one unit — `fresh` is false on a
    // duplicated gameOver, a reconnect, or a replayed room object.
    const fresh = claimOnce(prof, matchId + ":" + p.profileId) && !payoutDq;
    if (fresh) {
      prof.gamesPlayed++;
      if (isWin) prof.wins++;
      if (chest) grantChest(prof, chest, 1);
    } else { chest = null; chestNote = null; }
    /* Every write below is now INSIDE the idempotency guard. They used to sit
       outside it, so a double gameOver (two players losing their last heart in
       the same Everyone-Spells resolve) permanently inflated lifetime stats
       and bot-win counts — and bot wins gate Ultra Chest eligibility. */
    if (fresh) {
      // Persistent memory: how often this player survives vs gets blown up, and when
      // they last played. Counted for every qualifying game (practice included).
      if (wasEliminated) prof.eliminations = (prof.eliminations || 0) + 1;
      else prof.survivals = (prof.survivals || 0) + 1;
      prof.lastPlayed = Date.now();
      prof.bestStreak = Math.max(prof.bestStreak || 0, p.best || 0);
      prof.totalCorrect = (prof.totalCorrect || 0) + correct;
      // V6 progression: "beat the Nerd Bot" style unlocks. Outlasting the whole
      // lobby counts even in solo practice (that's where bot-beating mostly
      // happens) — winner here is last-alive, independent of the multi flag.
      if (winner && winner.id === p.id) {
        if (!prof.botWins || typeof prof.botWins !== "object") prof.botWins = { easy: 0, medium: 0, hard: 0 };
        const levelsBeaten = new Set(room.players.filter(b => b.bot).map(b => b.botLevel));
        for (const lvl of levelsBeaten) prof.botWins[lvl] = (prof.botWins[lvl] || 0) + 1;
      }
      prof.lp += lpAwarded; prof.coins += coins;
      prof.goldEarned = (prof.goldEarned || 0) + coins;
      /* The SAME number, recorded into the daily and weekly season buckets the
         leaderboards rank on. One award, two ledgers, never a client figure —
         which is what keeps the all-time board and the period boards telling
         the same story about the same match. */
      RANK.accrue(prof, { lp: lpAwarded, win: isWin, correct, games: 1 }, periodIds(), Date.now());
      foldMatchFeats(prof, room, p, { isWin, multi, humansN, winner, wasEliminated });
      // A finished match can complete an achievement or close out a period, so
      // settle immediately rather than waiting for the player to open a page.
      const mintedNow = settleRewards(prof);
      invalidateBoards();
      if (mintedNow.length) io.to(p.id).emit("rewards_minted", { grants: mintedNow.map(LEDGER.publicGrant) });
    }
    io.to(p.id).emit("rewards", {
      lp: fresh ? lpAwarded : 0, coins: fresh ? coins : 0,
      place: place >= 0 ? place + 1 : null, isWin, multi, humans: humansN,
      chest, chestNote, chestBlocked: blocked || null,
      chestInfo: chest ? ECON.chestInfo(chest) : null,
      breakdown: {
        correctWords: correct, correctCoins,
        roundsSurvived: rounds, survivalCoins,
        winCoins, placeCoins
      },
      profile: publicProfile(prof)
    });
  });
  invalidateLpBoard();
  saveProfiles();
}

const MIN_TURN_MS = 3000;   // absolute floor for very short words
const TIMER_STEP_MS = 200;  // V3: pressure ramps slower after correct passes
const TICK_MS = 150;        // server heartbeat for bomb-timer broadcasts

/* The pause between an explosion and the next word being read out.

   A pass is a beat (PASS_PAUSE_MS): the bomb moves, the next word starts, and
   the table barely notices the seam — that is the point of a pass.

   A BOOM is not a beat, it is a moment. The client puts the correct spelling
   on screen next to what the player actually wrote, and for 1.2 s nobody could
   read it: the next word was already being spoken over the top of the reveal.
   The pause is now long enough to read four things — who blew up, what they
   wrote, what it should have been, and the roast — and still short enough that
   nobody starts checking their phone. It is deliberately NOT a long
   intermission; the explosion reveal card is timed to land inside it. */
const PASS_PAUSE_MS = 700;
const BOOM_PAUSE_MS = 2600;

// V3 difficulty fairness tuning.
const LONG_WORD_START = 5;             // words longer than this earn extra spelling time
const LONG_WORD_BONUS_MS = 450;        // extra time per letter after LONG_WORD_START
const DOUBLE_WORD_BONUS_MS = 1200;     // extra time when chaos asks for more than one word
const MAX_PRESSURE_RATIO = 0.35;       // later rounds can speed up, but never erase all fairness time

/* V4 — hidden room mastery. The lobby earns harder words by PROVING skill, never by
   letting time pass. Mastery is 0–100 and moves only on answer events. */
const MASTERY_MAX = DIFF.MASTERY_MAX;

/* Streak acceleration, the tier ladder, the obscurity mix, the mastery curve
   and the fuse ratchet all live in lib/difficulty.js — one authoritative,
   pure, monotonic progression module. Nothing in this file may walk any of
   them backward; see the header of that file for why. */
const streakBand = DIFF.streakBand;

/* Boss Words — rare hype rewards when the lobby is hot. Obscurity 4 only: shocking, never absurd. */
const BOSS_MIN_STREAK = 4;        // lobby-wide consecutive correct answers required
const BOSS_MIN_MASTERY = 55;
const BOSS_BASE_CHANCE = 0.10;
const BOSS_MAX_CHANCE = 0.28;     // even a red-hot lobby keeps bosses feeling rare
const BOSS_COOLDOWN_TURNS = 6;
const BOSS_TIME_BONUS = 1.3;      // boss words get 30% more clock — hype moment, not a trap
const RECENT_WORDS_CAP = 140;     // anti-repeat memory per room (persists across rematches)

const rand = a => a[Math.floor(Math.random() * a.length)];
const rrange = (a, b) => a + Math.random() * (b - a);
const now = () => Date.now();
function roomCode() { return Array.from({ length: 4 }, () => rand("ABCDEFGHJKMNPQRSTUVWXYZ".split(""))).join(""); }

/* ---------------- room store ---------------- */
/* How long the results screen is allowed to stand before the room walks
   everybody back to the lobby together. This is the ONLY place the number is
   written down — it is sent to the client on game_over (see gameOver) so the
   visible countdown and the timer that actually fires are the same clock.

   Forty seconds, not twenty-one. The results screen is where the match is
   actually READ — the standings, the rewards card, the match stats, and on a
   good run a chest cinematic on top of all of it — and twenty-one seconds was
   not enough to finish any of that before the room pulled you away from it.
   Both modes share the number: a Word Rush results show has exactly the same
   problem. Nobody is trapped by it — "Play again" and "Back to lobby" are
   right there — it is only the ceiling on how long the room WAITS. */
const LOBBY_RETURN_MS = 40000;
const rooms = new Map(); // code -> room
/* Discord Activity instance -> room code. One launch of the Activity in one
   voice channel is one instance, and everybody who opens it lands on the same
   id — so this map is the whole reason a voice channel ends up in one lobby
   without anybody reading a code out loud. Torn down with the room it points
   at (see removePlayerNow), so a reopened Activity gets a fresh lobby rather
   than a dangling code. */
const discordRooms = new Map(); // instance id -> room code

function newRoom(code) {
  return {
    code, hostId: null,
    // Set only for a room opened by the Discord Activity — the key this room
    // is registered under in discordRooms, kept here so tearing the room down
    // can unregister it without searching the map.
    discordInstance: null,
    // Round clock — tracks THIS round's active gameplay, not the room's lifetime.
    // roundStartedAt is stamped fresh by start_game (see there); roundEndedAt freezes
    // the displayed elapsed time once the round ends, until the next start_game resets it.
    roundStartedAt: null, roundEndedAt: null,
    players: [],           // {id,name,color,hearts,alive,ghost}
    // chaos defaults OFF: a first-time lobby should meet the plain game — a
    // word, a fuse, a pass — before the rules start changing under it. The
    // host turns it on deliberately (and that switch is also what unlocks the
    // live difficulty override, see set_tier).
    settings: { mode: "bomb", rushRounds: "1", hearts: 3, turnStyle: "passed", bombTimer: "mostly",
      growth: "normal", startTier: "easy", chaos: "off", category: "normal", ghosts: false, streamerMode: false },
    // Match identity + play-proof counters. matchId is stamped fresh by
    // start_game and is the idempotency key for every reward this match pays
    // out; turnsResolved is how the server knows a match was actually PLAYED
    // rather than started and instantly thrown (see matchChestReason).
    matchId: null, turnsResolved: 0,
    running: false, round: 1, tier: 0, passes: 0, holder: -1,
    // The authoritative match progression. Monotonic by construction — see
    // lib/difficulty.js. Rebuilt ONLY by start_game, never mid-match, so a
    // reconnect or host migration cannot hand anyone a fresh, easier game.
    diff: DIFF.createProgression({ growth: "normal", startTier: 0 }),
    mastery: 0, lobbyStreak: 0, masteryStage: 0,   // hidden skill pressure + lobby-wide correct streak
    bossCooldown: 0,                                // turns until another Boss Word may trigger
    recentWords: [],                                // FIFO anti-repeat ring, survives rematches
    turn: null,             // {playerId,words,wordIdx,totalMs,deadline,started,repeatUsed,chaos} — THE single bomb timer
    es: null,               // Everyone Spells round: {word,answers:Map,deadline}
    // WORD RUSH. `rush` is the whole live match state for that mode (see the
    // Word Rush section); `rushRecent` is the room's puzzle memory and
    // deliberately OUTLIVES a match, so a lobby that hits "run it back" four
    // times gets four different honeycombs.
    rush: null,
    rushRecent: [],
    spectators: [],         // {id,name} — watch-only sockets that joined after the game started
    eliminationOrder: [],
    duelAnnounced: false,
    tickHandle: null
  };
}
function pub(room) {
  // player-safe snapshot (never leak the current word to non-holders)
  return {
    code: room.code, hostId: room.hostId, running: room.running,
    // Server-authoritative round-elapsed clock: 0 before any round has started,
    // counts up live while a round is running, and freezes at roundEndedAt once
    // it's over — clients tick locally between broadcasts off this baseline.
    roundElapsedMs: room.roundStartedAt == null ? 0
      : (room.running ? Date.now() : (room.roundEndedAt || Date.now())) - room.roundStartedAt,
    roundRunning: room.running,
    settings: room.settings, round: room.round, tier: TIERS[room.tier],
    holder: room.holder, players: room.players.map(p => ({
      id: p.id, name: p.name, avatar: p.avatar, color: p.color, hearts: p.hearts, alive: p.alive, ghost: p.ghost,
      connected: p.connected !== false,
      bot: !!p.bot, botLevel: p.botLevel || null,
      twitch: !!p.twitchSeat,
      frame: p.frame || "none", arrowSkin: p.arrowSkin || "classic",
      background: p.background || "none",
      /* Live typing telemetry for THIS match — see livePlayerWpm. Both are
         null until there is enough evidence to state one, and the client
         draws a dash for null rather than inventing a zero. This payload goes
         out several times a second, so it carries these two and nothing else:
         words-spelled and best-streak already ride on the standings, which is
         the only place anything reads them. */
      wpm: livePlayerWpm(p), acc: livePlayerAccuracy(p),
      /* Prize cosmetics the rest of the room can see. Spread as one object so
         adding a slot to BROADCAST_PRIZE_SLOTS reaches every client without a
         second edit here — the client reads them by name and ignores any it
         does not know, so an old client keeps working unchanged. */
      ...(p.prizes || defaultPrizeLook())
    })),
    spectatorCount: room.spectators.length,
    spectators: room.spectators.map(s => ({ name: s.name })),
    // The linked stream, if any. Channel names are public; nothing else about
    // the chat (no usernames, no message text) rides on the room snapshot.
    twitch: room.twitch ? { channel: room.twitch.channel, status: room.twitch.status, chatters: room.twitch.seen.size } : null
  };
}
function broadcastRoom(room) { io.to(room.code).emit("room_update", pub(room)); }
function sys(room, text, cls) { io.to(room.code).emit("feed", { text, cls }); }
function sanitizePreviewText(text) {
  return String(text || "")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 24);
}
function clearTypingPreview(room) {
  io.to(room.code).emit("typing_preview", { playerId: null, name: "", text: "" });
}
function alivePlayers(room) { return room.players.filter(p => p.alive); }
/* Reconnect-aware pools: a player whose socket dropped keeps their seat for a
   grace window (see the disconnect handler). Turn selection prefers players
   who are actually connected so the bomb never sits in a locked phone's hands. */
function connectedAlive(room) { return room.players.filter(p => p.alive && p.connected !== false); }
function nextAlive(room, fromId) {
  const ids = room.players.map(p => p.id);
  const from = ids.indexOf(fromId);
  let fallback = null;
  for (let s = 1; s <= ids.length; s++) {
    const p = room.players[(from + s) % ids.length];
    if (!p.alive) continue;
    if (p.connected !== false) return p.id;
    if (!fallback) fallback = p.id;
  }
  return fallback || fromId;
}
function playerById(room, id) { return room.players.find(p => p.id === id); }

/* ---------------- turn timer ----------------
   One timer per turn drives the explosion. It starts at the tier's base
   time and shrinks a little with each successful pass THIS round to ramp
   pressure, but is always clamped to MIN_TURN_MS so nobody ever gets an
   unfairly short (or zero) window to answer. */
function wordTimerBonusMs(words) { return DIFF.wordFairnessMs(words); }

/* The one place a turn length is decided. CORE (ratcheted — can never grow)
   plus FAIRNESS (per-word allowance, outside the ratchet). `commit` advances
   the ratchet and must be true exactly once per real turn; previews pass
   false so bot pacing and estimates cannot move the match state. */
function computeTurnMs(room, words = [], opts = {}) {
  return DIFF.turnMs(room.diff, words, { boss: !!opts.boss, commit: opts.commit !== false });
}


/* ---------------- word pool: obscurity engine ----------------
   room.tier paces the CLOCK; obscurity paces the WORDS. Picking a word is
   three decisions, and they live in three places on purpose:

     WHICH SHELF   lib/difficulty.js — the tier's mix, the mastery curve, the
                   monotonic depth floor, and the lobby-age escalation that
                   makes a marathon room stop being offered filler.
     WHICH WORD    trickyPool below, using lib/word-difficulty.js to rank
                   within the chosen shelf. A player on a run meets the top of
                   the shelf rather than a uniform sample of it.
     IS IT FRESH   the anti-repeat memory in pickWords.

   The tier NAME has to match what the tier actually asks of you, so Hard
   never serves the trivial shelf at all and Evil never serves shelves 1-2
   once the lobby has any age on it. Shelf 5 — the championship half of the
   bank — is reachable, but only through a Boss Word or a long-running Evil
   room that has earned it. */
/* The obscurity engine is lib/difficulty.js. These thin wrappers keep the
   call sites in this file readable while the rules stay in one place. */
function obscurityWeights(room, holderStreak) {
  return DIFF.obscurityWeights(room.diff, { holderStreak: holderStreak != null ? holderStreak : room.holderStreak });
}
function pickObscurity(room) {
  return DIFF.pickObscurity(room.diff, { holderStreak: room.holderStreak });
}

function poolFor(catKey, obscurity) {
  const category = WORDS[catKey] || WORDS.normal;
  // Step down the shelf ladder if a category is missing that obscurity level.
  for (let o = obscurity; o >= 1; o--) { if ((category[o] || []).length) return category[o]; }
  return WORDS.normal[1];
}
const MAX_SHELF = 5;
function shelfLadder(obscurity) {
  /* Requested shelf first, then nearest neighbours (easier before harder).

     Shelf 5 — the championship half of the bank — used to be structurally
     UNREACHABLE: pickObscurity never returned 5 and this ladder capped at 4,
     so a shelf of hand-picked monsters sat in words.js that no player could
     ever be asked. It is now reachable two ways, both earned: a Boss Word
     draws from it directly (see pickBossWord), and a long-running Evil lobby
     with real mastery starts meeting it on ordinary turns as the endgame
     arrives (see obscurityWeights in lib/difficulty.js). It is still never
     handed to a fresh room. */
  const order = [obscurity];
  for (let d = 1; d <= 4; d++) {
    if (obscurity - d >= 1) order.push(obscurity - d);
    if (obscurity + d <= MAX_SHELF) order.push(obscurity + d);
  }
  return order;
}
/* Answer comparison, used by every mode.

   The Spanish pack ships 22 words carrying diacritics (día, niño, televisión,
   celebración, electrodoméstico, …). The bomb DICTATES the word — nothing on
   screen tells you an accent is coming — and a US/UK keyboard cannot type one
   without a compose sequence most players do not know. Every one of those
   words was therefore a guaranteed heart loss no matter how well you spelled
   it. Folding diacritics on BOTH sides accepts "dia" and "día" alike, so the
   accent becomes optional flourish rather than a hidden trap. Casing and
   surrounding whitespace are normalised in the same place so the four call
   sites cannot drift apart again. */
function normalizeAnswer(s) {
  return String(s == null ? "" : s)
    .trim().toLowerCase()
    .normalize("NFD").replace(/[̀-ͯ]/g, "");   // strip combining marks
}

/* Is this typed answer correct for this prompt?

   Diacritics are folded by normalizeAnswer above. This adds the other half of
   answer fairness: REGIONAL VARIANTS. `anesthesia` and `anaesthesia` are both
   simply correct, and the spoken prompt cannot possibly tell you which one
   the bank happens to hold — requiring a coin flip is the least fair thing a
   spelling game can do. words.js keeps the alias table (ANSWER_ALIASES) next
   to the data it describes; this is the single place every mode consults it,
   so the four call sites cannot drift apart.

   Note this accepts variants, not misspellings: `miniscule` and `guage` are
   deliberately absent from that table, because they are the errors those
   words are famous for and accepting them would delete the reason the words
   are in the bank at all. */
function answerMatches(guess, word) {
  const g = normalizeAnswer(guess);
  return acceptedAnswers(word).some(a => g === normalizeAnswer(a));
}

/* How many words the room's ACTIVE category can actually offer. Cached per
   room+category because it only changes when the host changes the setting. */
function categoryPoolSize(room) {
  const cat = (room.settings && room.settings.category) || "normal";
  if (room._poolCat === cat && room._poolSize) return room._poolSize;
  let size = 0;
  const shelvesOf = c => Object.values(WORDS[c] || {}).reduce((a, s) => a + (s ? s.length : 0), 0);
  if (cat === "mix" || !WORDS[cat]) for (const c of Object.keys(WORDS)) size += shelvesOf(c);
  else size = shelvesOf(cat);
  room._poolCat = cat; room._poolSize = size;
  return size;
}

/* The anti-repeat memory must never be able to swallow the whole pool.
   RECENT_WORDS_CAP is 140, but SEVEN of the sixteen categories hold fewer
   words than that (spanish 126, athletes 127, anime 128, hardwords 132,
   meme 140, geography 141, names 142). Once the FIFO filled, pass 1 of
   pickWords could never find an unseen word, so anti-repeat silently
   degraded to "anything goes" for the rest of the session — in exactly the
   small, themed packs where repeats are most obvious. Holding the memory to
   half the pool keeps it a real constraint that can always be satisfied. */
function recentCapFor(room) {
  const pool = categoryPoolSize(room);
  if (!pool) return RECENT_WORDS_CAP;
  return Math.max(12, Math.min(RECENT_WORDS_CAP, Math.floor(pool / 2)));
}

function rememberWord(room, w) {
  room.recentWords = room.recentWords || [];
  room.recentWords.push(w);
  const cap = recentCapFor(room);
  while (room.recentWords.length > cap) room.recentWords.shift();
}
/* ---------------- within-shelf selection: "spell THIS" ----------------

   Picking a shelf is only half of picking a word. Every shelf spans a real
   range — `giraffe` and `squirrel` are both shelf 1 — and a player who has
   just spelled eight in a row should meet the top of that range rather than a
   uniform sample of it.

   lib/difficulty.js decides HOW MUCH of the shelf stays eligible (see
   trickinessFrac); lib/word-difficulty.js decides WHICH part that is, ranking
   by how far each word's spelling sits from its sound. A minimum slice size
   keeps a small themed shelf from collapsing onto the same three words every
   time somebody gets hot. */
function trickyPool(catKey, candidates, room) {
  if (!candidates.length) return candidates;
  const frac = DIFF.trickinessFrac(room.diff, { holderStreak: room.holderStreak });
  if (frac >= 1) return candidates;
  const ranked = candidates.slice().sort((a, b) =>
    WD.scoreWord(b, optsFor(catKey, b)) - WD.scoreWord(a, optsFor(catKey, a)));
  return ranked.slice(0, Math.max(8, Math.ceil(ranked.length * frac)));
}

function pickWords(room, n, forceObscurity = null) {
  room.usedWords = room.usedWords || new Set();
  const recent = new Set(room.recentWords || []);
  const out = [];
  while (out.length < n) {
    const obscurity = forceObscurity || pickObscurity(room);
    const catKey = room.settings.category === "mix"
      ? rand(Object.keys(WORDS))
      : room.settings.category;
    const category = WORDS[catKey] || WORDS.normal;
    let chosen = null;
    // Pass 1 — a word nobody has heard this game OR in recent rematches. If the requested
    // shelf is dry, walk neighboring shelves before ever repeating anything.
    for (const o of shelfLadder(obscurity)) {
      const fresh = (category[o] || []).filter(w => !room.usedWords.has(w) && !recent.has(w) && !out.includes(w));
      if (fresh.length) { chosen = rand(trickyPool(catKey, fresh, room)); break; }
    }
    // Pass 2 — relax the cross-rematch memory (pool too small to honor it), still no repeats this game.
    if (!chosen) for (const o of shelfLadder(obscurity)) {
      const fresh = (category[o] || []).filter(w => !room.usedWords.has(w) && !out.includes(w));
      if (fresh.length) { chosen = rand(trickyPool(catKey, fresh, room)); break; }
    }
    // Pass 3 — the entire category is spent this game: recycle the requested shelf.
    if (!chosen) {
      const pool = poolFor(catKey, obscurity);
      pool.forEach(w => room.usedWords.delete(w));
      const fresh = pool.filter(w => !out.includes(w));
      chosen = rand(fresh.length ? fresh : pool);
    }
    room.usedWords.add(chosen);
    rememberWord(room, chosen);
    /* Remember which shelf this word actually came from. The "hard words"
       achievements need to know a word WAS obscure, and the only thing that
       knows is the picker — inferring it later by searching every shelf would
       be both slow and wrong for a word that appears on two of them. Bounded
       so a marathon lobby cannot grow it without limit. */
    room.wordShelf = room.wordShelf || new Map();
    room.wordShelf.set(chosen, obscurity);
    if (room.wordShelf.size > 400) room.wordShelf.delete(room.wordShelf.keys().next().value);
    out.push(chosen);
  }
  return out;
}
/** The obscurity shelf a word was drawn from this match, or 0 if unknown. */
function shelfOf(room, word) {
  return (room.wordShelf && room.wordShelf.get(word)) || 0;
}

/* ---------------- Boss Words ----------------

   A Boss Word is announced, hyped, given 30% more clock and worth a heart.
   The word had better deserve all that. Drawing a random shelf-5 entry does
   not guarantee it does — the deepest shelf still contains words that merely
   look imposing.

   So bosses are chosen for TRAP DENSITY as well as raw difficulty: a word
   that is hard in several independent ways at once (silent letters AND a
   doubling decision AND a French ending) is the one that makes a lobby laugh
   when they hear it. `chiaroscuro` and `prestidigitation` win here;
   `characterization`, which is long and regular, does not.

   Falls back down the shelves if the category has nothing deep enough, and
   respects the same anti-repeat memory as any other pick — the one thing
   worse than a weak boss is the same boss twice. */
const BOSS_SHELF_ORDER = [5, 4, 3];
function pickBossWord(room) {
  const catKey = room.settings.category === "mix" ? rand(Object.keys(WORDS)) : room.settings.category;
  const category = WORDS[catKey] || WORDS.normal;
  const recent = new Set(room.recentWords || []);
  room.usedWords = room.usedWords || new Set();

  for (const relaxRecent of [false, true]) {
    for (const shelf of BOSS_SHELF_ORDER) {
      const pool = (category[shelf] || []).filter(w =>
        !room.usedWords.has(w) && (relaxRecent || !recent.has(w)));
      if (!pool.length) continue;
      /* Rank by difficulty first, then let trap density break ties upward —
         two equally hard words, the one that is hard in more ways wins. */
      const ranked = pool
        .map(w => {
          const o = optsFor(catKey, w);
          return { w, score: WD.scoreWord(w, o) + WD.trapDensity(w, o) * 2 };
        })
        .sort((a, b) => b.score - a.score);
      const top = ranked.slice(0, Math.max(5, Math.ceil(ranked.length * 0.25)));
      const chosen = rand(top).w;
      room.usedWords.add(chosen);
      rememberWord(room, chosen);
      room.wordShelf = room.wordShelf || new Map();
      room.wordShelf.set(chosen, shelf);
      return [chosen];
    }
  }
  return pickWords(room, 1, MAX_SHELF);   // category is spent — fall back to the normal path
}

/* ---------------- hidden mastery pressure ---------------- */
/* Narration only. The numbers themselves are owned by lib/difficulty.js;
   these turn its returned events into lobby feed lines. */
function narrateProgress(room, ev) {
  if (!ev) return;
  if (ev.band) sys(room, `🔥 ${room.diff.lobbyStreak} in a row — ${ev.band}. The game is stepping up.`, "boom");
  if (ev.masteryStage === 2) sys(room, "🧠 This lobby is ON FIRE — the dictionary is reaching for its deepest shelves…", "boom");
  else if (ev.masteryStage === 1) sys(room, "📖 The game is noticing… words are getting more interesting.", "boom");
  if (ev.leveledUp) sys(room, `📈 Difficulty up: ${TIERS[room.diff.tier]}. The lobby is spelling cleanly.`, "boom");
}

function maybeChaos(room) {
  if (room.round < 2) return null;
  if (Math.random() >= CHAOS_CHANCE[room.settings.chaos]) return null;
  return rand(CHAOS_EVENTS);
}
/* A resolved turn. Difficulty only ever moves one way from here. */
function rewardCorrectSpell(room, msLeft, totalMs) {
  room.passes++;
  narrateProgress(room, DIFF.onCorrect(room.diff, { msLeft, totalMs }));
  syncTier(room);
}

/* A miss, a timeout or an explosion.

   It records the turn and clears the streak — and that is ALL. There is no
   ease, no lock, no setback and no recovery round, because a wrong answer
   already costs a heart and must not also rewind difficulty for everyone
   still alive. The next player to hold the bomb inherits the state the match
   has already reached, never an easier one. */
function punishMistake(room, exploded = false) {
  DIFF.onMistake(room.diff, { exploded });
  syncTier(room);
}

/* room.tier is a read-only MIRROR of the authoritative room.diff.tier, kept
   because seventeen call sites (payloads, TIERS[] labels, bot pacing) read it.
   It is written here and nowhere else. */
function syncTier(room) { room.tier = room.diff.tier; room.mastery = room.diff.mastery; room.lobbyStreak = room.diff.lobbyStreak; }

/* =====================================================================
   TURN FLOW (Passed Bomb; Everyone Spells is separate)
   ===================================================================== */
function startTurn(room, playerId, turnMsOverride) {
  if (!room.running) return;
  let p = playerById(room, playerId);
  if (!p || !p.alive || p.connected === false) {
    // Intended holder is gone or mid-reconnect — hand the bomb to someone
    // present. STRICTLY CLOCKWISE, never a random pick: the bomb's path is a
    // promise the table can read off the seating, and "it jumped somewhere
    // random because someone's phone locked" is indistinguishable from a bug
    // to everyone watching. nextAlive already walks the seats in order and
    // prefers a connected player, so skipping the absent seat lands on
    // exactly the person whose turn it would have been next anyway.
    if (!connectedAlive(room).length) {
      room.turn = null; room.resumePending = true;
      sys(room, "⏸️ Everyone lost connection — the bomb is waiting for someone to return…", "bad");
      broadcastRoom(room);
      return;
    }
    playerId = nextAlive(room, playerId);
    p = playerById(room, playerId);
    if (!p) { room.turn = null; broadcastRoom(room); return; }
  }
  room.holder = playerId;
  // Boss Word check — a rare hype reward for a hot lobby, never a random ambush.
  let boss = false;
  if ((room.bossCooldown || 0) > 0) room.bossCooldown--;
  else if ((room.lobbyStreak || 0) >= BOSS_MIN_STREAK && (room.mastery || 0) >= BOSS_MIN_MASTERY) {
    const chance = Math.min(BOSS_MAX_CHANCE, BOSS_BASE_CHANCE + ((room.mastery - BOSS_MIN_MASTERY) / MASTERY_MAX) * 0.5);
    if (Math.random() < chance) { boss = true; room.bossCooldown = BOSS_COOLDOWN_TURNS; }
  }
  // The obscurity engine reads this: whoever is about to hold the bomb has
  // their own run counted, not just the lobby's.
  room.holderStreak = p.streak || 0;
  const chaos = boss ? null : maybeChaos(room);   // bosses stand alone — no chaos stacking on top
  const words = boss ? pickBossWord(room)         // the nastiest word the category can offer
                     : pickWords(room, chaos && chaos.id === "double" ? 2 : 1);
  let totalMs = turnMsOverride != null ? turnMsOverride : computeTurnMs(room, words);
  if (chaos && chaos.id === "speed") totalMs = Math.max(computeTurnMs(room, words) * 0.65, Math.round(totalMs * 0.6));
  if (boss) totalMs = Math.round(totalMs * BOSS_TIME_BONUS); // extra clock: hype moment, not a trap
  // Twitch Chat hears the word through the stream, which runs seconds behind
  // the room. The allowance is the stream's delay, not a difficulty break.
  if (p.twitchSeat && turnMsOverride == null) totalMs += CHAT_DELAY_MS;
  totalMs = Math.round(totalMs);
  room.turn = {
    playerId, words, wordIdx: 0, boss,
    totalMs, deadline: null, started: false, repeatUsed: false, chaos: chaos ? chaos.id : null
  };

  clearTypingPreview(room);
  broadcastRoom(room);
  io.to(room.code).emit("turn_start", {
    playerId, name: p.name, wordLength: room.turn.words[0].length,
    tier: TIERS[room.tier], round: room.round, chaos: chaos ? chaos.label : null,
    turnTime: totalMs / 1000, boss
  });
  if (boss) sys(room, `👑 BOSS WORD! ${p.name} faces a legend — spell it for +1 ❤️. Miss it? Just a normal boom, no extra pain.`, "boom");
  if (chaos) sys(room, `🌀 CHAOS: ${chaos.label}`, "boom");

  speakToHolder(room);
}

function speakToHolder(room) {
  const t = room.turn; if (!t) return;
  const word = t.words[t.wordIdx];
  /* HONEST DESCRIPTION OF THE TRUST BOUNDARY — read before "hardening" this.

     The word is READ ALOUD to the whole room, because that is the game: your
     friends hear what you are being made to spell. Pronunciation happens in
     each browser via speechSynthesis, which takes TEXT. So every client that
     is meant to hear the word necessarily receives the string, and `audioOnly`
     is a rendering hint to the client — NOT a security control. A player who
     opens devtools can read the answer off the socket. This comment used to
     claim non-holders "never store the letters", which was simply untrue.

     Why it is nonetheless acceptable HERE: in Passed Bomb only the holder is
     being scored, and the next player draws a different word. Reading a word
     you will never be asked confers no scoring advantage — and anyone in the
     voice chat this game is built for could just say it out loud anyway.

     Where it is NOT acceptable is Everyone Spells, in which every player is
     graded on this exact string; there the server sends only the studio-voice
     token (speakPayload with reveal:false), never the text. See the README
     under "What the server does and does not hide". */
  io.to(t.playerId).emit("speak_word", speakPayload(room, word, { robot: t.chaos === "robot" }));
  io.to(room.code).except(t.playerId).emit("speak_word", speakPayload(room, word, { robot: t.chaos === "robot", audioOnly: true }));
  io.to(room.code).emit("word_hint", { length: word.length, part: t.words.length > 1 ? t.wordIdx + 1 : 0 });
  t.started = true;
  t.deadline = now() + t.totalMs;                // <-- the ONE deadline that can trigger an explosion
  // `now` travels with every deadline. The deadline is a timestamp on THIS
  // machine's clock, and a browser's clock can be minutes away from it — so a
  // client with only the deadline cannot work out how long is left. Sending
  // the server's own clock alongside it makes the pair self-describing: the
  // client subtracts one from the other and gets a duration, on any device.
  // (Passed Bomb paints from fuse broadcasts and doesn't need it; Everyone
  // Spells has no fuse broadcasts and needs it badly. Same payload for both,
  // so the two modes can't drift apart.)
  io.to(room.code).emit("typing_open", { deadline: t.deadline, playerId: t.playerId, now: now() });
  // Authoritative "fuse lit" zero-tick: every client starts the turn with a
  // full bar driven by the server, not by a local guess. Mirrors the ticker's
  // payload shape. `seconds` is always null on the wire: the removed
  // bomb-timer visibility option is pinned to its "mostly" default (the key
  // survives for payload-shape compatibility).
  io.to(room.code).emit("fuse", { frac: 0, seconds: null, label: "stable", warn: null });
  scheduleBotAnswer(room, t); // no-op for humans; a bot holder now answers itself
}

function submitAnswer(room, socketId, guess) {
  const t = room.turn;
  if (!t || t.playerId !== socketId || !t.started) return;
  const p = playerById(room, socketId);
  const word = t.words[t.wordIdx];
  guess = normalizeAnswer(guess).slice(0, 64);   // length-capped: an unbounded guess is free work for the server

  if (answerMatches(guess, word)) {
    if (t.wordIdx < t.words.length - 1) {          // double-word chaos: same timer window, next word
      p.correct = (p.correct || 0) + 1;
      // Half a word solved on a DOUBLE WORD: credit it as a resolved turn so
      // the match keeps advancing, never as a reason to slow down.
      narrateProgress(room, DIFF.onCorrect(room.diff, { msLeft: 0, totalMs: t.totalMs })); syncTier(room);
      t.wordIdx++; t.started = false;
      io.to(room.code).emit("feed", { text: `✅ ${p.name} nailed word 1… one more!`, cls: "good" });
      io.to(room.code).emit("sfx", { name: "correct", streak: 1 });
      speakToHolder(room);
      return;
    }
    const msLeft = Math.max(0, (t.deadline || now()) - now()); // how close to the boom the pass was (clutch moments)
    room._lastMsLeft = msLeft; room._lastTotalMs = t.totalMs;  // handed to the progression on the pass below
    // Achievement counters for THIS answer, measured by the server's own clock.
    notePlayerCorrect(room, p, word, { msLeft, totalMs: t.totalMs, boss: !!t.boss, obscurity: shelfOf(room, word) });
    p.streak = (p.streak || 0) + 1; p.best = Math.max(p.best || 0, p.streak);
    p.correct = (p.correct || 0) + 1;
    p.turnsTaken = (p.turnsTaken || 0) + 1; room.turnsResolved = (room.turnsResolved || 0) + 1; // proof-of-play for chest eligibility
    // (progression is applied by rewardCorrectSpell on the pass below)
    io.to(room.code).emit("turn_result", { type: "correct", playerId: p.id, msLeft });
    io.to(room.code).emit("sfx", { name: "correct", streak: p.streak });
    if (t.boss) {                                   // BOSS DOWN → +1 heart, capped at the room's starting hearts
      // boss slain — the pass below books the progression
      if (p.hearts < room.settings.hearts) {
        p.hearts++;
        io.to(room.code).emit("heart_gain", { playerId: p.id, hearts: p.hearts, name: p.name });
        sys(room, `👑💖 ${p.name} SLAYED the boss word "${word}" — +1 heart!`, "good");
      } else {
        sys(room, `👑 ${p.name} slayed the boss word "${word}" at full health — pure style points.`, "good");
      }
      broadcastRoom(room);
    } else {
      const praise = pickPraise({ correctStreak: p.streak, isFirstCorrectOfMatch: p.correct === 1 }, PRAISE);
      sys(room, `✅ ${p.name} spelled "${word}" — ${praise}${p.streak >= 3 ? ` 🔥x${p.streak}` : ""}`, "good");
    }
    p.missStreak = 0;                                // a correct spell resets any explosion run this player was on
    endTurn(room);
    passBombCorrect(room);                          // correct spell: pass on, no explosion, timer ramps up
  } else {
    const brokenStreak = p.streak || 0;              // capture BEFORE resetting — "lost a streak of N" needs the old value
    const missStreakBefore = p.missStreak || 0;       // how many times in a row THIS player has already exploded/timed out
    notePlayerMiss(p, word);                          // a miss is what ends a "not a scratch" run
    p.streak = 0;                                   // wrong spelling: drain the timer to 0 and explode now
    p.missStreak = missStreakBefore + 1;
    p.turnsTaken = (p.turnsTaken || 0) + 1; room.turnsResolved = (room.turnsResolved || 0) + 1;
    const isFirstTurnOfMatch = room.turnsResolved === 1;
    t.started = false;
    clearTypingPreview(room);
    const roast = pickRoast({ isFirstTurnOfMatch, wordLen: word.length, missStreakBefore, brokenStreak }, ROASTS);
    io.to(room.code).emit("turn_result", { type: "wrong", playerId: p.id });
    io.to(room.code).emit("fuse", { frac: 1, seconds: 0, label: "BOOM", warn: "BOOM!" });
    io.to(room.code).emit("sfx", { name: "wrong" });
    io.to(room.code).emit("explosion_reveal", { type: "wrong", name: p.name, guess: guess || "(nothing)", word, roast, meaning: meaningFor(word) });
    explodeBomb(room, `❌ ${p.name} wrote "${escapeHtml(guess || "(nothing)")}" — it was "${word}". ${roast}`);
  }
}

function timeoutTurn(room) {
  const t = room.turn; if (!t) return;
  const p = playerById(room, t.playerId);
  // The holder can be GONE by the time their fuse runs out — kicked, or left,
  // or dropped inside the last tick of their own turn. Every read below
  // dereferences `p`, so without this guard the 150 ms ticker throws a
  // TypeError, which the process-level uncaughtException handler turns into
  // process.exit(1) — one player rage-quitting at the wrong moment took every
  // room on the server down with them. Nobody is left to punish: clear the
  // turn and move the bomb along.
  if (!p) { room.turn = null; passBomb(room); return; }
  const brokenStreak = p.streak || 0;
  const missStreakBefore = p.missStreak || 0;
  p.streak = 0;
  p.missStreak = missStreakBefore + 1;
  p.turnsTaken = (p.turnsTaken || 0) + 1; room.turnsResolved = (room.turnsResolved || 0) + 1;
  const isFirstTurnOfMatch = room.turnsResolved === 1;
  t.started = false;
  clearTypingPreview(room);
  const word = t.words[t.wordIdx];
  notePlayerMiss(p, word);                            // a timeout is a miss too
  const roast = pickRoast({ isFirstTurnOfMatch, wordLen: word.length, missStreakBefore, brokenStreak }, ROASTS);
  io.to(room.code).emit("turn_result", { type: "timeout", playerId: p.id });
  io.to(room.code).emit("fuse", { frac: 1, seconds: 0, label: "BOOM", warn: "BOOM!" });
  io.to(room.code).emit("explosion_reveal", { type: "timeout", name: p.name, guess: "(nothing)", word, roast, meaning: meaningFor(word) });
  explodeBomb(room, `⏰ ${p.name} ${rand(TIMEOUT_LINES)} It was "${word}". ${roast}`);
}

/* The ONE way a next turn is ever scheduled.

   Every pass used to be a bare `setTimeout(() => startTurn(...), 700)` with no
   handle and no clearing of `room.turn`. Two consequences, both shipped:
     · `room.turn` stayed non-null through the gap, so a holder who dropped
       inside that 700 ms still matched the disconnect handler's
       `room.turn.playerId === socket.id` test and scheduled a SECOND pass —
       two words read aloud back to back, the fuse restarting, a seat skipped;
     · an aborted turn left the 150 ms ticker counting toward a dead deadline.
   Clearing the turn and keeping a single cancellable handle makes a double
   pass unrepresentable rather than merely unlikely. */
function scheduleTurn(room, playerId, delayMs) {
  clearTimeout(room.nextTurnHandle);
  room.turn = null;                    // no live turn during the gap
  room.nextTurnHandle = setTimeout(() => {
    room.nextTurnHandle = null;
    if (!room.running) return;         // match ended inside the gap
    startTurn(room, playerId);
  }, delayMs);
}

function endTurn(room) {
  room.turn = null;                    // the turn is over — nothing may fire against it
  io.to(room.code).emit("typing_close");
  clearTypingPreview(room);
}

/* generic pass with no pressure change — used when a turn is aborted (e.g. holder disconnects).
   (The removed Hot Seat turn style used to randomize the pick here; only
   Passed Bomb's clockwise nextAlive order remains.) */
function passBomb(room) {
  if (!room.running) return;
  io.to(room.code).emit("typing_close");
  clearTypingPreview(room);
  const next = nextAlive(room, room.holder);
  scheduleTurn(room, next, PASS_PAUSE_MS);
}

/* successful spell: ramp pressure for THIS round, then pass with the new (shorter, floor-clamped) timer */
function passBombCorrect(room) {
  rewardCorrectSpell(room, room._lastMsLeft || 0, room._lastTotalMs || 0);  // difficulty only ever rises
  if (!room.running) return;
  const next = nextAlive(room, room.holder);
  scheduleTurn(room, next, PASS_PAUSE_MS);
}

/* ---------------- hearts / elimination / explosion ---------------- */
function loseHeart(room, p, msg) {
  p.hearts = Math.max(0, p.hearts - 1);
  if (msg) sys(room, msg, "bad");
  io.to(room.code).emit("hit", { playerId: p.id, hearts: p.hearts });
  if (p.hearts <= 0) {
    p.alive = false; room.eliminationOrder.push(p.id); p.outRound = room.round;
    sys(room, `💀 ${p.name} is eliminated!`, "bad");
  }
  const alive = alivePlayers(room);
  // gameOver() broadcasts its own (later, more complete) room_update, so don't
  // double-emit one here when this heart loss is what ends the game.
  if (alive.length <= (room.players.length === 1 ? 0 : 1)) { gameOver(room); return; }
  broadcastRoom(room);
  if (alive.length === 2 && !room.duelAnnounced) { room.duelAnnounced = true; io.to(room.code).emit("sfx", { name: "duel" }); sys(room, "⚔️ FINAL DUEL — two spellers remain!", "boom"); }
}

function explodeBomb(room, message) {
  if (!room.running || !room.turn) return;       // <-- guard: already exploded / turn already resolved
  const holderId = room.turn.playerId;
  const p = playerById(room, holderId);
  // Same disappearing-holder guard as timeoutTurn: the seat can be gone by the
  // time the boom resolves, and every line below dereferences `p`.
  if (!p) { room.turn = null; passBomb(room); return; }
  const lethal = p.hearts <= 1;                  // this boom will eliminate them — the client goes bigger
  room.turn = null;                              // clear FIRST so no other path can fire a second explosion
  io.to(room.code).emit("typing_close");
  clearTypingPreview(room);
  io.to(room.code).emit("sfx", { name: "explosion" });
  io.to(room.code).emit("boom", { playerId: holderId, lethal });
  if (message) sys(room, message, "bad");
  sys(room, `💥 KABOOM! The bomb exploded in ${p.name}'s hands!`, "boom");
  loseHeart(room, p, null);                      // <-- exactly one heart lost per explosion
  if (!room.running) return;                     // game may have just ended (elimination/winner)
  punishMistake(room, true);                         // V3: explosions ease difficulty instead of raising it

  room.round++;
  sys(room, "📉 Boom penalty: next words ease up and difficulty progression slows.", "bad");
  /* A boom passes the bomb the SAME way a correct spell does: one seat
     clockwise. This used to be a random draw out of the surviving pool, which
     meant the one moment the whole table is watching — the round reset right
     after an explosion — was also the one moment the bomb's path stopped
     making sense. Nobody could tell "the bomb goes left" from "the bomb goes
     wherever", and in a 2-player room the loser sometimes got it straight
     back, which reads as the game picking on you.

     nextAlive walks the seating from the player who just exploded, skips the
     eliminated and prefers a connected player, so it lands on exactly the
     person whose turn it was going to be anyway. It only returns the exploder
     when they are genuinely the last one left — and by then the match is
     already over. */
  const nextP = playerById(room, nextAlive(room, holderId)) || alivePlayers(room)[0];
  if (!nextP) { room.turn = null; return; }   // nobody left to hand it to
  sys(room, `💣 Round ${room.round}! The bomb passes to ${nextP.name}…`, "boom");
  io.to(room.code).emit("sfx", { name: "roundStart" });
  scheduleTurn(room, nextP.id, BOOM_PAUSE_MS);
}

function gameOver(room) {
  room.running = false; room.roundEndedAt = Date.now(); // freeze the round clock right where it ended
  endTurn(room);
  stopTicker(room); clearBotTimers(room);
  analytics.gamesCompleted++;
  const winner = alivePlayers(room)[0] || null;
  const order = [...(winner ? [winner.id] : []), ...room.eliminationOrder.slice().reverse()];
  // correct/best (words spelled and best streak, THIS game) ride along on standings
  // for the results screen's "memorable match stats" — both already tracked live
  // during play (rewardCorrectSpell / submit_answer), nothing new to compute here.
  // `id` rides along so each client can find ITSELF in the standings and show
  // its own placement art. Names can legitimately collide in one room (join
  // doesn't de-dupe them the way spectator promotion does), so matching by
  // name would hand the wrong trophy to the wrong person. Player ids are
  // already public in every room_update — this leaks nothing new.
  const standings = order.map(id => playerById(room, id)).filter(Boolean)
    // Worn prize cosmetics ride along too, so the results screen can dress the
    // standings and play the winner's victory flourish from the payload it was
    // handed. It used to read them back off the live room, which is a race: a
    // player who disconnects between game_over and the render would lose their
    // own trophy on their own results screen.
    .map(pl => ({ id: pl.id, name: pl.name, color: pl.color, bot: !!pl.bot, botLevel: pl.botLevel || null,
      correct: pl.correct || 0, best: pl.best || 0,
      // The match's typing telemetry, so the results screen can name the
      // fastest speller and the cleanest one from the same measurement the
      // live readout was showing all game.
      wpm: livePlayerWpm(pl), acc: livePlayerAccuracy(pl),
      ...(pl.prizes || defaultPrizeLook()) }));
  const matchDurationMs = Date.now() - (room.roundStartedAt || Date.now());
  // The results screen is where a match is actually digested: the standings,
  // the placement art, the chest that just dropped, the stats, and the share
  // button. Fifteen seconds was not enough to read any of that before the room
  // yanked everybody back to the lobby — people were being pulled off the
  // screen mid-sentence. `lobbyReturnMs` rides along on game_over so the
  // on-screen countdown is reading the SAME clock that will actually fire,
  // rather than a second number written down on the client that has to be
  // remembered to keep in step with this one.
  io.to(room.code).emit("game_over", { winnerName: winner ? winner.name : "Nobody", standings, matchDurationMs, roundsPlayed: room.round, lobbyReturnMs: LOBBY_RETURN_MS });
  grantGameRewards(room);
  promoteSpectators(room); // late arrivals get a real seat for the next game
  broadcastRoom(room);
  // After the results linger for a bit, pull everyone back to the lobby together.
  clearTimeout(room.lobbyTimer);
  room.lobbyTimer = setTimeout(() => {
    const r = rooms.get(room.code);
    if (!r || r.running) return;
    io.to(r.code).emit("back_to_lobby");
  }, LOBBY_RETURN_MS);
}

/* =====================================================================
   EVERYONE SPELLS — same word, secret simultaneous answers, big reveal
   ===================================================================== */
function startEveryoneRound(room) {
  if (!room.running) return;
  if (!connectedAlive(room).length) {
    room.es = null; room.resumePending = true;
    sys(room, "⏸️ Everyone lost connection — waiting for someone to return…", "bad");
    broadcastRoom(room);
    return;
  }
  clearTypingPreview(room);
  const chaos = maybeChaos(room);
  const word = pickWords(room, 1)[0];
  let totalMs = computeTurnMs(room, [word]);
  if (chaos && chaos.id === "speed") totalMs = Math.round(Math.max(computeTurnMs(room, [word]) * 0.65, totalMs * 0.6));
  // A live chat seat hears the word late (stream delay) — the shared clock
  // stretches for everybody rather than the audience never making it in.
  const seatForEs = chatSeat(room);
  if (seatForEs && seatForEs.alive) totalMs += CHAT_ES_DELAY_MS;
  /* `at` stamps WHEN each answer landed, alongside `answers` which holds what
     it was. Only the last write before the deadline counts in this mode, so
     the last stamp is the one that measures how long that player actually
     took — which is what the live WPM readout is built from. Without it
     Everyone Spells was the one mode that never reported a typing speed. */
  room.es = { word, answers: new Map(), at: new Map(), deadline: now() + totalMs, chaos: chaos ? chaos.id : null, totalMs };
  broadcastRoom(room);
  io.to(room.code).emit("es_round_start", { round: room.round, tier: TIERS[room.tier], turnTime: totalMs / 1000, chaos: chaos ? chaos.label : null });
  if (chaos) sys(room, `🌀 CHAOS: ${chaos.label}`, "boom");
  // V3: one shared lobby prompt; everyone hears what is being spelled.
  // Audio token only, no text: the whole room is graded on this word.
  io.to(room.code).emit("speak_word", speakPayload(room, word, { reveal: false, robot: !!(chaos && chaos.id === "robot") }));
  // Everyone Spells used to send no word_hint at all, so the whole room typed
  // blind: no letter count, nothing on screen, one spoken word and eight
  // seconds. Passed Bomb has published the length since forever and the mode
  // is no more secret than that one — the length is what turns "I think I
  // misheard" into a playable turn.
  io.to(room.code).emit("word_hint", { length: word.length, part: 0 });
  io.to(room.code).emit("typing_open", { deadline: room.es.deadline, everyone: true, now: now() });
  scheduleBotEsAnswers(room); // bots submit their own guesses before the reveal
  // Bind the timer to THIS round object. `resolveEveryoneRound` only checked
  // that *some* round was live, so a timer left over from round N could resolve
  // round N+1 early (cutting its clock short) whenever a resumePending restart
  // overlapped a live round. scheduleBotEsAnswers already guards this way.
  const es = room.es;
  setTimeout(() => { if (room.es === es) resolveEveryoneRound(room); }, totalMs + 50);
}
function esSubmit(room, socketId, guess) {
  if (!room.es) return;
  if (now() > room.es.deadline) return; // the bomb already went off — no post-deadline edits
  const p = playerById(room, socketId); if (!p || !p.alive) return;
  // Answers can be OVERWRITTEN until the deadline — a typo submitted early is no
  // longer a locked-in death sentence. Last write before the bomb wins.
  room.es.answers.set(socketId, normalizeAnswer(guess).slice(0, 64));
  room.es.at.set(socketId, now());          // the clock this answer stopped on
  // The room sees THAT you answered, never WHAT you answered — the letters stay
  // sealed until the reveal, which is the entire mode. Without this the table
  // was silent right up to the bang and you couldn't tell a room that was
  // frantically typing from one that had disconnected.
  io.to(room.code).emit("es_locked", { playerId: socketId, name: p.name, answered: room.es.answers.size, of: alivePlayers(room).filter(x => x.connected !== false).length });
}
function resolveEveryoneRound(room) {
  if (!room.es || !room.running) return;
  const { word } = room.es;
  const esTotalMs = room.es.totalMs || 0;
  const esObscurity = shelfOf(room, word);
  const results = [];
  alivePlayers(room).filter(p => p.connected !== false).forEach(p => {
    // The list was snapshotted before the loop. If two players on their last
    // heart both miss, the first loseHeart() ends the match — and without this
    // guard the loop kept going and called gameOver() a second time, rendering
    // the results modal twice and (before the fix in grantGameRewards) double
    // -counting lifetime stats and bot wins.
    if (!room.running) return;
    const guess = room.es.answers.get(p.id);
    const correct = answerMatches(guess, word);
    // How long this player took, measured from the round's own start to the
    // stamp on the answer that actually stands. A player who never answered
    // gets the whole round, which is exactly what a timeout costs elsewhere.
    const answeredAt = room.es.at.get(p.id);
    const esMsLeft = Math.max(0, room.es.deadline - (answeredAt || room.es.deadline));
    results.push({ id: p.id, name: p.name, guess: guess || "(no answer)", correct });
    p.turnsTaken = (p.turnsTaken || 0) + 1; room.turnsResolved = (room.turnsResolved || 0) + 1; // proof-of-play
    const brokenStreak = p.streak || 0, missStreakBefore = p.missStreak || 0;
    if (!correct) {
      p.streak = 0; p.missStreak = missStreakBefore + 1;
      const roast = pickRoast({ isFirstTurnOfMatch: room.round === 1, wordLen: word.length, missStreakBefore, brokenStreak }, ROASTS);
      notePlayerMiss(p, word);
      loseHeart(room, p, `❌ ${p.name} wrote "${escapeHtml(guess || "(nothing)")}" — ${roast}`);
    } else {
      notePlayerCorrect(room, p, word, { msLeft: esMsLeft, totalMs: esTotalMs, boss: false, obscurity: esObscurity });
      p.missStreak = 0; p.streak = (p.streak || 0) + 1; p.best = Math.max(p.best || 0, p.streak); p.correct = (p.correct || 0) + 1;
      const praise = pickPraise({ correctStreak: p.streak, isFirstCorrectOfMatch: p.correct === 1 }, PRAISE);
      sys(room, `✅ ${p.name} spelled it — ${praise}`, "good");
    }
  });
  io.to(room.code).emit("es_reveal", { word, results, meaning: meaningFor(word) });
  io.to(room.code).emit("typing_close");
  const anyWrong = results.some(r => !r.correct);
  const allCorrect = results.length > 0 && results.every(r => r.correct);
  /* Everyone Spells resolves ONE shared turn. It advances the same monotonic
     progression a Passed Bomb turn does, in the same direction: a round with a
     miss in it still moves the match forward, it just does not earn the
     streak. Nothing here may relax the clock — the old code reset the timer
     squeeze on any wrong answer, which handed the whole lobby a longer fuse
     for failing. */
  if (anyWrong) punishMistake(room, false);
  else if (allCorrect) rewardCorrectSpell(room, 0, room.es ? room.es.totalMs : 0);
  room.es = null; room.round++;
  if (!room.running) return;
  setTimeout(() => startEveryoneRound(room), 2600);
}

/* =====================================================================
   WORD RUSH — sixty seconds, one honeycomb, everybody racing at once.

   This is a full SpellBomb game mode, not a side minigame: it runs in the
   same rooms, with the same players, spectators, reconnects, cosmetics,
   bots, chests and leaderboards as Passed Bomb. What changes is the shape of
   a "turn" — there isn't one. Everybody types at the same time for sixty
   seconds and the scoreboard moves under them the whole way.

   THE SERVER IS THE ONLY AUTHORITY, and deliberately so, because every single
   thing that matters in this mode is contestable:

     · the CLOCK — one deadline, stamped here, broadcast with the server's own
       `now` so eight devices with eight wrong clocks still stop together
     · VALIDATION — the client never holds an answer list. It cannot, or the
       whole board would be one devtools console away
     · SCORING — heat multipliers are time-based, and the time is this
       process's time
     · RANKINGS and RESULTS — computed here, in lib/word-rush.js, from state
       that never left this process

   WHAT THE CLIENT IS TOLD, AND WHEN, is the other half of the design. During
   a live round the room sees scores, word COUNTS and pangram counts — never a
   single letter of anybody else's answer. The words are revealed all at once,
   for everybody, when the round locks. That is not a privacy feature; it is
   the mode: reading a friend's answers off the scoreboard would end it in one
   round.
   ===================================================================== */

const RUSH_INTRO_MS = 4600;        // 3 · 2 · 1 · GO — long enough to read the board
const RUSH_LOCK_MS = 2400;         // the bang, and the beat of silence after it
const RUSH_TICK_MS = 400;          // scoreboard heartbeat (and the announcer's pulse)
const RUSH_CALL_GAP_MS = 950;      // never two announcements on top of each other
const RUSH_CALL_REPEAT_MS = 5000;  // the same call cannot re-fire inside this
const RUSH_RECENT_PUZZLES = 60;    // per-room memory, so a lobby doesn't re-play a board
const RUSH_MAX_SUBMIT_LEN = 24;

/* One player's slate. Lives on the player object, which means it survives a
   reconnect for free — resumeSeat re-points `p.id` and everything below rides
   along, so a dropped phone comes back to its own score and its own words. */
function rushSlate(p) {
  if (!p.rush) p.rush = {
    cumulative: 0,          // points banked from completed rounds
    roundScores: [],        // one entry per completed round
    rounds: [],             // {puzzleId, words[], score, pangrams, misses}
    /* live round */
    score: 0, found: [], chain: 0, bestChain: 0,
    lastFindAt: 0, misses: 0, firstFindMs: null, pangrams: 0,
    /* match totals */
    totalMisses: 0, matchBestChain: 0,
    // When this player's very first word of the match landed, measured from
    // the start of round one. Recorded once, live, because the Fast Starter
    // award cannot be reconstructed later from state that no longer exists.
    matchFirstFindMs: null
  };
  return p.rush;
}
function resetRushRound(p) {
  const r = rushSlate(p);
  r.score = 0; r.found = []; r.chain = 0; r.bestChain = 0;
  r.lastFindAt = 0; r.misses = 0; r.firstFindMs = null; r.pangrams = 0;
}
function rushPlayers(room) {
  // Everybody seated is in the race. There are no hearts and no elimination in
  // Word Rush — losing a round is a score, not a death — so a player who is
  // mid-reconnect keeps their seat, their slate and their place on the board.
  return room.players;
}

/* Pick a board this lobby has not just played. The book is 260 puzzles deep,
   so the memory can be generous without ever running out of choices. */
function pickRushPuzzle(room) {
  // Test seam: a staged match needs to KNOW the answer list to submit against
  // it, so the integration suite can pin the board. Never set in a real room.
  if (room.rushForce && RUSH_PUZZLES.BY_ID.has(room.rushForce)) return RUSH_PUZZLES.BY_ID.get(room.rushForce);
  const recent = room.rushRecent || (room.rushRecent = []);
  const pool = RUSH_PUZZLES.PUZZLES.filter(p => !recent.includes(p.id));
  const puzzle = rand(pool.length ? pool : RUSH_PUZZLES.PUZZLES);
  recent.push(puzzle.id);
  while (recent.length > RUSH_RECENT_PUZZLES) recent.shift();
  return puzzle;
}

/* The board as the client is allowed to see it: seven letters and the count of
   what is findable. Never the answers — those are the game. */
function rushBoardPayload(puzzle) {
  return {
    id: puzzle.id, center: puzzle.center, outer: puzzle.outer.split(""),
    totalWords: puzzle.words.length, totalPangrams: puzzle.pangrams.length,
    perfectScore: puzzle.perfectScore
  };
}

/* The live scoreboard. Cumulative match score FIRST (that is what people are
   actually racing), with the round's own score riding alongside so the round
   still reads as its own contest. Words and pangrams are COUNTS. */
function rushStandings(room) {
  const rows = rushPlayers(room).map(p => {
    const r = rushSlate(p);
    return {
      id: p.id, name: p.name, avatar: p.avatar, color: p.color,
      bot: !!p.bot, connected: p.connected !== false,
      frame: p.frame || "none", background: p.background || "none",
      ...(p.prizes || defaultPrizeLook()),
      score: r.cumulative + r.score,
      roundScore: r.score,
      words: r.found.length,
      totalWords: r.rounds.reduce((n, x) => n + x.words.length, 0) + r.found.length,
      pangrams: r.pangrams,
      chain: r.chain,
      longest: r.found.reduce((best, w) => (w.length > best ? w.length : best), 0)
    };
  });
  return RUSH.standings(rows);
}

/* ---------------- the announcer ----------------
   Calls are queued rather than emitted, for one reason: three things
   happening in the same 400ms tick is normal in this mode, and three banners
   stacking on top of each other reads as a bug. The queue drains one call per
   RUSH_CALL_GAP_MS, newest-loudest first, and a repeated key is dropped. */
const CALL_PRIORITY = { jackpot: 5, big: 4, danger: 4, hot: 3, tense: 3, good: 2 };
function pushRushCall(room, call) {
  const rs = room.rush; if (!rs) return;
  const last = rs.callSeen.get(call.key) || 0;
  if (now() - last < RUSH_CALL_REPEAT_MS) return;
  rs.callSeen.set(call.key, now());
  rs.callQueue.push(call);
}
function drainRushCalls(room) {
  const rs = room.rush; if (!rs || !rs.callQueue.length) return;
  if (now() - rs.lastCallAt < RUSH_CALL_GAP_MS) return;
  rs.callQueue.sort((a, b) => (CALL_PRIORITY[b.tone] || 1) - (CALL_PRIORITY[a.tone] || 1));
  const call = rs.callQueue.shift();
  // A stale queue is worse than a quiet one: if the announcer has fallen more
  // than a couple of calls behind, drop the rest rather than narrating the
  // past. The scoreboard is already telling the true story.
  if (rs.callQueue.length > 3) rs.callQueue.length = 3;
  rs.lastCallAt = now();
  io.to(room.code).emit("rush_call", call);
}

/* ---------------- match + round lifecycle ---------------- */
function startRushMatch(room) {
  clearRushTimers(room);
  const rounds = RUSH.sanitizeRounds(Number(room.settings.rushRounds));
  room.rush = {
    rounds, roundIdx: 0, phase: "intro",
    puzzle: null, endsAt: 0, startedAt: 0, startsAt: 0,
    puzzles: [],                    // every board this match has played
    callSeen: new Map(), callQueue: [], lastCallAt: 0,
    lastSnapshot: [],
    tickHandle: null, timers: []
  };
  room.players.forEach(p => { p.rush = null; rushSlate(p); });
  io.to(room.code).emit("rush_match_start", {
    rounds, roundMs: RUSH.ROUND_MS,
    // The rules, sent rather than hardcoded on the client, so a tuning change
    // here can never leave the on-screen explanation lying.
    rules: {
      minLen: RUSH.MIN_WORD_LEN, letters: RUSH.LETTERS,
      pangramBonus: RUSH.PANGRAM_BONUS, heatLadder: RUSH.HEAT_LADDER,
      heatWindowMs: RUSH.HEAT_WINDOW_MS, baseByLen: RUSH.BASE_BY_LEN,
      finalCountdownMs: RUSH.FINAL_COUNTDOWN_MS,
      // The named combo rungs, so the badge on a player's screen and the
      // banner the announcer throws at the room are the same list.
      comboTiers: RUSH.COMBO_TIERS
    }
  });
  startRushRound(room);
}

function startRushRound(room) {
  const rs = room.rush; if (!rs || !room.running) return;
  clearRushTimers(room, { keepTick: false });
  const puzzle = pickRushPuzzle(room);
  rs.puzzle = puzzle; rs.puzzles.push(puzzle);
  rs.phase = "intro";
  rs.callSeen.clear(); rs.callQueue.length = 0; rs.lastSnapshot = [];
  room.round = rs.roundIdx + 1;
  room.players.forEach(resetRushRound);
  const startsAt = now() + RUSH_INTRO_MS;
  rs.startsAt = startsAt;
  io.to(room.code).emit("rush_round_intro", {
    round: rs.roundIdx + 1, rounds: rs.rounds,
    board: rushBoardPayload(puzzle),
    startsAt, now: now(),
    standings: rushStandings(room)
  });
  /* A one-round match never says "round". There is no second one to be
     counting towards, and naming a round in a game that has exactly one is how
     players come away thinking they missed something. */
  sys(room, rs.rounds > 1
    ? `🍯 Round ${rs.roundIdx + 1} of ${rs.rounds} — ${puzzle.words.length} words are hiding in there.`
    : `🍯 Sixty seconds — ${puzzle.words.length} words are hiding in there.`, "boom");
  broadcastRoom(room);
  rs.timers.push(setTimeout(() => goRushRound(room), RUSH_INTRO_MS));
}

function goRushRound(room) {
  const rs = room.rush; if (!rs || !room.running || rs.phase !== "intro") return;
  rs.phase = "live";
  rs.startedAt = now();
  rs.endsAt = now() + RUSH.ROUND_MS;
  io.to(room.code).emit("rush_go", {
    round: rs.roundIdx + 1, rounds: rs.rounds,
    endsAt: rs.endsAt, now: now(), roundMs: RUSH.ROUND_MS,
    board: rushBoardPayload(rs.puzzle)
  });
  io.to(room.code).emit("sfx", { name: "roundStart" });
  scheduleRushBots(room);
  startRushTicker(room);
  // The one authoritative end of the round. Everything else — the client
  // countdown, the fuse, the music — is decoration on top of this timeout.
  rs.timers.push(setTimeout(() => lockRushRound(room), RUSH.ROUND_MS + 40));
}

function startRushTicker(room) {
  const rs = room.rush; if (!rs) return;
  if (rs.tickHandle) clearInterval(rs.tickHandle);
  rs.tickHandle = setInterval(() => {
    const r = rooms.get(room.code);
    if (!r || r.rush !== rs) { clearInterval(rs.tickHandle); rs.tickHandle = null; return; }
    if (rs.phase !== "live") { drainRushCalls(room); return; }
    const msLeft = Math.max(0, rs.endsAt - now());
    const snapshot = rushStandings(room);
    /* The announcer runs off the SAME snapshot the scoreboard is drawn from,
       diffed against the previous tick — so a banner can never disagree with
       the numbers underneath it. */
    for (const call of RUSH.raceCalls(rs.lastSnapshot, snapshot, { msLeft })) pushRushCall(room, call);
    rs.lastSnapshot = snapshot;
    io.to(room.code).emit("rush_tick", {
      msLeft, now: now(), endsAt: rs.endsAt,
      round: rs.roundIdx + 1, rounds: rs.rounds,
      standings: snapshot
    });
    drainRushCalls(room);
  }, RUSH_TICK_MS);
}
function stopRushTicker(room) {
  const rs = room.rush; if (!rs || !rs.tickHandle) return;
  clearInterval(rs.tickHandle); rs.tickHandle = null;
}
function clearRushTimers(room, { keepTick = false } = {}) {
  const rs = room.rush; if (!rs) return;
  rs.timers.forEach(t => clearTimeout(t));
  rs.timers = [];
  room.players.forEach(p => { if (p.rushBotTimers) { p.rushBotTimers.forEach(t => clearTimeout(t)); p.rushBotTimers = []; } });
  if (!keepTick) stopRushTicker(room);
}

/* ---------------- submissions ---------------- */
function rushSubmit(room, socketId, text) {
  const rs = room.rush;
  if (!rs || rs.phase !== "live") return;
  if (now() > rs.endsAt) return;                     // the bomb has already gone off
  const p = playerById(room, socketId); if (!p) return;
  applyRushGuess(room, p, text);
}

/* The one scoring path — humans and bots alike. Returns the verdict so a
   caller can decide whether to bother telling anybody. */
function applyRushGuess(room, p, text) {
  const rs = room.rush; if (!rs || !rs.puzzle) return null;
  const slate = rushSlate(p);
  const at = now();
  const verdict = RUSH.judge(rs.puzzle, String(text || "").slice(0, RUSH_MAX_SUBMIT_LEN), slate, at);
  if (!verdict.ok) {
    // A duplicate is not a mistake — everybody re-types a word they already
    // have when they are moving fast, and counting it against them would make
    // Perfect Run a lottery. Only genuinely wrong words are misses.
    if (verdict.reason !== RUSH.REJECT.DUPLICATE && verdict.word.length >= RUSH.MIN_WORD_LEN) {
      slate.misses++; slate.totalMisses++;
    }
    if (!p.bot) {
      io.to(p.id).emit("rush_word", {
        ok: false, word: verdict.word, reason: verdict.reason,
        score: slate.cumulative + slate.score, roundScore: slate.score,
        found: slate.found.length, chain: slate.chain
      });
    }
    return verdict;
  }
  slate.found.push(verdict.word);
  slate.score += verdict.points;
  slate.chain = verdict.chain;
  slate.bestChain = Math.max(slate.bestChain, verdict.chain);
  slate.matchBestChain = Math.max(slate.matchBestChain, verdict.chain);
  slate.lastFindAt = at;
  if (verdict.pangram) slate.pangrams++;
  if (slate.firstFindMs == null) {
    slate.firstFindMs = Math.max(0, at - rs.startedAt);
    // Fast Starter is about the opening of the MATCH, so only round one can
    // set it — otherwise a player who sat out round one and opened round two
    // quickly would out-"start" everyone who actually started.
    if (rs.roundIdx === 0) slate.matchFirstFindMs = slate.firstFindMs;
  }
  // Proof-of-play, in the currency the reward system already counts. A found
  // word is this mode's resolved turn, which is what lets Word Rush pay
  // chests through exactly the same anti-farm gate every other match uses.
  p.turnsTaken = (p.turnsTaken || 0) + 1;
  p.correct = (p.correct || 0) + 1;
  p.best = Math.max(p.best || 0, verdict.chain);
  room.turnsResolved = (room.turnsResolved || 0) + 1;

  const ladder = RUSH.ladderRank(slate.score, rs.puzzle.perfectScore);
  if (!p.bot) {
    io.to(p.id).emit("rush_word", {
      ok: true, word: verdict.word, points: verdict.points,
      base: verdict.base, bonus: verdict.bonus, mult: verdict.mult,
      chain: verdict.chain, pangram: verdict.pangram,
      score: slate.cumulative + slate.score, roundScore: slate.score,
      found: slate.found.length, ladder,
      /* The combo, as facts rather than as a duration the client starts
         counting on arrival: which rung, and the instant it dies. Clamped to
         the end of the round, because a meter promising four more seconds
         through the explosion is a meter promising something the round is not
         going to be around to honour. `now` lets the client fold out its own
         clock skew — the same trick rush_tick already uses. */
      tier: verdict.tier,
      chainEndsAt: Math.min(verdict.chainEndsAt, rs.endsAt),
      now: at,
      msLeft: Math.max(0, rs.endsAt - at)
    });
  }
  /* A pangram is the only in-round event loud enough to interrupt the room,
     and it is announced by NAME with no letters attached — everybody learns
     that Mia found one, nobody learns what it was. */
  if (verdict.pangram) {
    io.to(room.code).emit("sfx", { name: "rare_unlock" });
  }
  return verdict;
}

/* ---------------- bots ----------------
   A rush bot plays a schedule drawn once, at the top of the round, from the
   real answer list. Every find goes through applyRushGuess, so a bot's points,
   heat and pangrams are computed by exactly the same code a human's are —
   there is no separate bot scoring path that could drift. */
function scheduleRushBots(room) {
  const rs = room.rush; if (!rs) return;
  room.players.filter(p => p.bot && !p.twitchSeat).forEach(bot => {
    bot.rushBotTimers = bot.rushBotTimers || [];
    const plan = RUSH.botFindPlan(rs.puzzle, bot.botLevel, RUSH.ROUND_MS, botRng);
    for (const step of plan) {
      bot.rushBotTimers.push(setTimeout(() => {
        const r = rooms.get(room.code);
        if (!r || r.rush !== rs || rs.phase !== "live") return;
        applyRushGuess(room, bot, step.word);
      }, step.atMs));
    }
  });
}

/* ---------------- the bang ---------------- */
function lockRushRound(room) {
  const rs = room.rush; if (!rs || rs.phase !== "live") return;
  rs.phase = "locked";
  rs.endsAt = now();
  clearRushTimers(room, { keepTick: true });
  // Every answer is dead the instant this lands — the client stops accepting
  // input on the same event, but the server is what actually enforces it (see
  // the phase check in rushSubmit).
  io.to(room.code).emit("rush_lock", { round: rs.roundIdx + 1, rounds: rs.rounds, now: now() });
  io.to(room.code).emit("sfx", { name: "bomb_explosion" });
  rs.timers.push(setTimeout(() => finishRushRound(room), RUSH_LOCK_MS));
}

function finishRushRound(room) {
  const rs = room.rush; if (!rs || rs.phase !== "locked") return;
  stopRushTicker(room);
  rs.phase = "recap";
  const puzzle = rs.puzzle;
  // Bank the round. From here the round's score is history and the cumulative
  // total is what the next round races against.
  const rows = rushPlayers(room).map(p => {
    const r = rushSlate(p);
    r.rounds.push({ puzzleId: puzzle.id, words: r.found.slice(), score: r.score, pangrams: r.pangrams, misses: r.misses });
    r.roundScores.push(r.score);
    r.cumulative += r.score;
    const row = {
      id: p.id, name: p.name, avatar: p.avatar, color: p.color, bot: !!p.bot,
      frame: p.frame || "none", background: p.background || "none",
      ...(p.prizes || defaultPrizeLook()),
      roundScore: r.score, score: r.cumulative,
      words: r.found.slice().sort((a, b) => b.length - a.length || a.localeCompare(b)),
      pangrams: r.found.filter(w => RUSH.isPangram(w)),
      misses: r.misses, bestChain: r.bestChain,
      ladder: RUSH.ladderRank(r.score, puzzle.perfectScore)
    };
    /* Bank and CLEAR in the same breath. The live-round fields are what
       rushStandings adds on top of `cumulative`, so leaving them populated
       through the intermission would show everybody their round-one score
       twice — once banked and once still "live". */
    resetRushRound(p);
    return row;
  });
  const roundStandings = RUSH.standings(rows.map(r => ({
    id: r.id, name: r.name, score: r.roundScore, words: r.words.length,
    longest: r.words.length ? r.words[0].length : 0
  })));
  const cumulative = RUSH.standings(rows.map(r => ({
    id: r.id, name: r.name, avatar: r.avatar, color: r.color, bot: r.bot,
    frame: r.frame, background: r.background,
    score: r.score, words: r.words.length,
    longest: r.words.length ? r.words[0].length : 0
  })));
  // The round's own little word wall. The FULL wall — every board, every
  // unique, everything missed — is saved for the end of the match.
  const wall = RUSH.wordWall([puzzle], rows.map(r => ({ id: r.id, name: r.name, words: r.words })));
  const last = rs.roundIdx + 1 >= rs.rounds;
  io.to(room.code).emit("rush_round_result", {
    round: rs.roundIdx + 1, rounds: rs.rounds, last,
    board: { ...rushBoardPayload(puzzle), pangrams: puzzle.pangrams },
    rows, roundStandings, standings: cumulative, wall,
    nextInMs: last ? 0 : RUSH.INTERMISSION_MS
  });
  const top = roundStandings[0];
  // On a single-round match the results screen is two seconds away and says
  // this better than a log line can, so it is left to do the job alone.
  if (top && top.score > 0 && rs.rounds > 1) sys(room, `🏁 Round ${rs.roundIdx + 1}: ${top.name} takes it with ${top.score} points.`, "good");
  rs.roundIdx++;
  if (last) {
    /* Short, because the client is no longer staring at nothing while it
       waits: the last round's result puts a tally on screen (see the
       rush_round_result handler in public/js/word-rush.js) and the show
       replaces it. This is the length of that tally, not a gap. */
    rs.timers.push(setTimeout(() => rushMatchOver(room), 1100));
  } else {
    rs.timers.push(setTimeout(() => startRushRound(room), RUSH.INTERMISSION_MS));
  }
}

/* ---------------- the show ---------------- */
function rushMatchOver(room) {
  const rs = room.rush; if (!rs) return;
  clearRushTimers(room);
  rs.phase = "over";
  room.running = false; room.roundEndedAt = Date.now();
  analytics.gamesCompleted++;

  const perPlayer = rushPlayers(room).map(p => {
    const r = rushSlate(p);
    const words = r.rounds.reduce((all, x) => all.concat(x.words), []);
    return { id: p.id, name: p.name, words };
  });
  const wall = RUSH.wordWall(rs.puzzles, perPlayer);
  const uniqueBy = new Map(wall.uniques.map(u => [u.id, u.words]));

  const rows = rushPlayers(room).map(p => {
    const r = rushSlate(p);
    const words = r.rounds.reduce((all, x) => all.concat(x.words), []);
    const longest = words.reduce((best, w) => (w.length > best.length ? w : best), "");
    return {
      id: p.id, name: p.name, avatar: p.avatar, color: p.color, bot: !!p.bot,
      botLevel: p.botLevel || null,
      frame: p.frame || "none", arrowSkin: p.arrowSkin || "classic", background: p.background || "none",
      score: r.cumulative, roundScores: r.roundScores.slice(),
      words, pangrams: words.filter(w => RUSH.isPangram(w)).length,
      misses: r.totalMisses, bestChain: r.matchBestChain,
      longest, uniques: uniqueBy.get(p.id) || [],
      firstFindMs: Number.isFinite(r.matchFirstFindMs) ? r.matchFirstFindMs : null,
      prizes: p.prizes || defaultPrizeLook()
    };
  });

  /* The standings the results show is built from. Worn cosmetics ride along
     (spread from the prize object, so adding a broadcast slot reaches the
     podium with no edit here) — the winner's celebration is drawn from THIS
     payload, never read back off a live room that a disconnect could empty. */
  const finalStandings = RUSH.standings(rows.map(r => ({
    id: r.id, name: r.name, avatar: r.avatar, color: r.color, bot: r.bot,
    botLevel: r.botLevel, frame: r.frame, arrowSkin: r.arrowSkin, background: r.background,
    ...r.prizes,
    score: r.score, roundScores: r.roundScores,
    words: r.words.length, pangrams: r.pangrams,
    longest: r.longest ? r.longest.length : 0, longestWord: r.longest,
    bestChain: r.bestChain, misses: r.misses,
    uniques: (r.uniques || []).length
  })));
  const awards = RUSH.awardsFor(rows);
  const matchDurationMs = Date.now() - (room.roundStartedAt || Date.now());

  io.to(room.code).emit("rush_match_over", {
    standings: finalStandings, awards, wall,
    rounds: rs.rounds, roundBoards: rs.puzzles.map(p => ({ ...rushBoardPayload(p), pangrams: p.pangrams })),
    matchDurationMs, lobbyReturnMs: LOBBY_RETURN_MS
  });
  grantRushRewards(room, finalStandings);
  promoteSpectators(room);
  broadcastRoom(room);
  clearTimeout(room.lobbyTimer);
  room.lobbyTimer = setTimeout(() => {
    const r = rooms.get(room.code);
    if (!r || r.running) return;
    io.to(r.code).emit("back_to_lobby");
  }, LOBBY_RETURN_MS);
}

/* ---------------- rewards ----------------
   Word Rush pays through the SAME economy as every other match: the same
   placement table, the same chest ladder, the same anti-farm gate, the same
   idempotent ledger key. What differs is only what counts as "playing" —
   words found instead of turns survived — and that mapping is done once, in
   applyRushGuess, by writing to the counters the rest of the server already
   reads. Nothing here invents an economy number. */
function grantRushRewards(room, finalStandings) {
  const humansN = room.players.filter(p => !p.bot).length;
  const multi = humansN >= 2;
  const humanOrder = finalStandings.filter(s => !s.bot).map(s => s.id);
  const matchId = room.matchId || ("r" + room.code + (room.roundStartedAt || 0));
  const topHumanId = humanOrder[0] || null;
  room.players.forEach(p => {
    if (p.bot) return;
    const prof = p.profileId ? profiles.get(p.profileId) : null;
    if (!prof) return;
    const slate = rushSlate(p);
    const place = humanOrder.indexOf(p.id);
    const isWin = multi && place === 0;
    const wordsFound = slate.rounds.reduce((n, r) => n + r.words.length, 0);
    const roundsPlayed = Math.min(GOLD.maxRoundsPaid, slate.rounds.length);
    const lp = multi ? (place >= 0 && place < LP_BY_PLACE.length ? LP_BY_PLACE[place] : LP_PARTICIPATION) : LP_SOLO_FINISH;
    const correctCoins = wordsFound * GOLD.perCorrectWord;
    const survivalCoins = roundsPlayed * GOLD.perRoundSurvived;
    const winCoins = isWin ? GOLD.winBonus : 0;
    const placeCoins = multi
      ? (place >= 0 && place < GOLD.placement.length ? GOLD.placement[place] : GOLD.participation)
      : (topHumanId === p.id ? GOLD.soloFinish : 0);
    const coins = correctCoins + survivalCoins + winCoins + placeCoins;

    const isLastAlive = topHumanId === p.id;   // "beat the room" — the rush equivalent
    let { chest, blocked, vsBots } = matchChestReason(room, p, { multi, humansN, place, isLastAlive });
    let chestNote = null;
    if (chest && vsBots) {
      const budget = botChestBudget(prof);
      if (chest === "ultra") {
        if (budget.ultra >= ECON.ANTI_FARM.ultraChestsPerDay) {
          chest = "golden";
          chestNote = `Daily Ultra Chest limit reached (${ECON.ANTI_FARM.ultraChestsPerDay}/day) — here's a Golden Chest instead.`;
        } else budget.ultra++;
      } else if (budget.bronze >= ECON.ANTI_FARM.botChestsPerDay) {
        chest = null;
        chestNote = `Daily bot-chest limit reached (${ECON.ANTI_FARM.botChestsPerDay}/day). Gold still counts — play a friend for more chests!`;
      } else budget.bronze++;
    }
    const payoutDq = matchDisqualification(room, p);
    const rankedLpBlocked = multi && !!blocked;
    const lpAwarded = rankedLpBlocked ? 0 : lp;
    const fresh = claimOnce(prof, matchId + ":" + p.profileId) && !payoutDq;
    if (fresh) {
      prof.gamesPlayed++;
      if (isWin) prof.wins++;
      if (chest) grantChest(prof, chest, 1);
    } else { chest = null; chestNote = null; }
    if (fresh) {
      // Word Rush has no elimination, so "survival" is winning the room.
      if (isLastAlive) prof.survivals = (prof.survivals || 0) + 1;
      else prof.eliminations = (prof.eliminations || 0) + 1;
      prof.lastPlayed = Date.now();
      prof.bestStreak = Math.max(prof.bestStreak || 0, slate.matchBestChain || 0);
      prof.totalCorrect = (prof.totalCorrect || 0) + wordsFound;
      if (isLastAlive) {
        if (!prof.botWins || typeof prof.botWins !== "object") prof.botWins = { easy: 0, medium: 0, hard: 0 };
        const levelsBeaten = new Set(room.players.filter(b => b.bot).map(b => b.botLevel));
        for (const lvl of levelsBeaten) prof.botWins[lvl] = (prof.botWins[lvl] || 0) + 1;
      }
      prof.lp += lpAwarded; prof.coins += coins;
      prof.goldEarned = (prof.goldEarned || 0) + coins;
      RANK.accrue(prof, { lp: lpAwarded, win: isWin, correct: wordsFound, games: 1 }, periodIds(), Date.now());
      foldMatchFeats(prof, room, p, { isWin, multi, humansN, winner: isLastAlive ? p : null, wasEliminated: !isLastAlive });
      // …and the half of the achievement list that is about the HONEYCOMB
      // rather than about the bomb. Same guard, same match, same clock.
      foldRushFeats(prof, slate, { isWin, wonRoom: isLastAlive });
      const mintedNow = settleRewards(prof);
      invalidateBoards();
      if (mintedNow.length) io.to(p.id).emit("rewards_minted", { grants: mintedNow.map(LEDGER.publicGrant) });
    }
    io.to(p.id).emit("rewards", {
      lp: fresh ? lpAwarded : 0, coins: fresh ? coins : 0,
      place: place >= 0 ? place + 1 : null, isWin, multi, humans: humansN,
      chest, chestNote, chestBlocked: blocked || null,
      chestInfo: chest ? ECON.chestInfo(chest) : null,
      breakdown: {
        correctWords: wordsFound, correctCoins,
        roundsSurvived: roundsPlayed, survivalCoins,
        winCoins, placeCoins
      },
      profile: publicProfile(prof)
    });
  });
  invalidateLpBoard();
  saveProfiles();
}

/* ---------------- catch-up ----------------
   Everything a socket needs to draw a live Word Rush, whether it is a player
   whose phone just came back or a spectator who arrived thirty seconds in.
   Both get the same payload: the board, the true remaining time (never a
   fresh sixty seconds), the scoreboard, and — for a returning PLAYER only —
   their own words back. */
function rushResync(socket, room, { player = null } = {}) {
  const rs = room.rush; if (!rs || !rs.puzzle) return;
  const payload = {
    phase: rs.phase, round: rs.roundIdx + 1, rounds: rs.rounds,
    board: rushBoardPayload(rs.puzzle),
    endsAt: rs.endsAt, startsAt: rs.startsAt, now: now(), roundMs: RUSH.ROUND_MS,
    standings: rushStandings(room),
    rules: {
      minLen: RUSH.MIN_WORD_LEN, letters: RUSH.LETTERS,
      pangramBonus: RUSH.PANGRAM_BONUS, heatLadder: RUSH.HEAT_LADDER,
      heatWindowMs: RUSH.HEAT_WINDOW_MS, baseByLen: RUSH.BASE_BY_LEN,
      finalCountdownMs: RUSH.FINAL_COUNTDOWN_MS,
      // The named combo rungs, so the badge on a player's screen and the
      // banner the announcer throws at the room are the same list.
      comboTiers: RUSH.COMBO_TIERS
    },
    you: null
  };
  if (player) {
    const r = rushSlate(player);
    payload.you = {
      score: r.cumulative + r.score, roundScore: r.score,
      words: r.found.slice(), chain: r.chain,
      /* A reconnect lands back INSIDE its own combo if the window has not run
         out yet — the meter picks up where it was rather than resetting a
         streak the server still believes in. `lastFindAt` of 0 means no find
         yet this round, which is not a combo that is about to expire. */
      tier: RUSH.comboTier(r.chain),
      chainEndsAt: r.lastFindAt ? Math.min(r.lastFindAt + RUSH.HEAT_WINDOW_MS, rs.endsAt) : 0,
      ladder: RUSH.ladderRank(r.score, rs.puzzle.perfectScore)
    };
  }
  socket.emit("rush_resync", payload);
}

/* ---------------- server tick: bomb-timer pressure + the one explosion trigger ---------------- */
function startTicker(room) {
  stopTicker(room);
  room.tickHandle = setInterval(() => {
    if (!room.running) return;
    const t = room.turn;
    if (room.settings.turnStyle !== "everyone" && t && t.started && t.deadline) {
      const elapsed = t.totalMs - (t.deadline - now());
      const frac = Math.max(0, Math.min(1, elapsed / t.totalMs));
      // `seconds` is always null: the removed bomb-timer visibility option is
      // pinned to "mostly" (key kept for payload-shape compatibility).
      io.to(room.code).emit("fuse", {
        frac,
        seconds: null,
        label: frac < .4 ? "stable" : frac < .7 ? "warm" : frac < .9 ? "HOT" : "CRITICAL",
        warn: frac > .85 ? rand(WARNINGS) : null
      });
      if (now() >= t.deadline) timeoutTurn(room);  // <-- the ONLY place a timeout-explosion is triggered
    }
  }, TICK_MS);
}
function stopTicker(room) { if (room.tickHandle) clearInterval(room.tickHandle); room.tickHandle = null; }

/* Final removal after the reconnect grace window expires (or for players
   with no rejoin identity). Mirrors the old immediate-removal behavior. */
function removePlayerNow(room, p, opts) {
  clearTimeout(p.dcTimer); p.dcTimer = null;
  const idx = room.players.indexOf(p);
  if (idx === -1) return;
  room.players.splice(idx, 1);
  // The chat seat leaving (kicked, or the host unlinked) takes the stream
  // connection with it — a seat nobody can see should not keep reading chat.
  if (p.twitchSeat && room.twitch) unlinkTwitch(room);
  /* Walking out of a LIVE round is not the same news as leaving a lobby, and
     the people still playing should not have to guess which one just happened
     to the name that vanished off the board. Announcement only: the seat is
     released identically either way, and nothing below is allowed to read this
     flag — a player who forfeits while second-to-last still ends the match for
     the survivor, exactly as a disconnect would. */
  if (opts && opts.forfeit && room.running && p.alive) sys(room, `🏳️ ${p.name} forfeited and left the match.`, "bad");
  else sys(room, `👋 ${p.name} left.`);
  // No humans left (room empty, or only bots) → tear the room down. Bots never
  // play on their own, and an abandoned bot room should not linger in memory.
  if (humanCount(room) === 0) {
    room.running = false;
    stopTicker(room); clearTimeout(room.lobbyTimer); clearBotTimers(room);
    clearRushTimers(room); room.rush = null;   // a Word Rush round is a pile of timers — none may outlive the room
    room.players.forEach(pl => clearTimeout(pl.dcTimer));
    if (room.twitch) unlinkTwitch(room);
    rooms.delete(room.code);
    // A Discord instance must not outlive its room, or the next person to
    // open the Activity would be sent to a lobby that no longer exists.
    if (room.discordInstance) discordRooms.delete(room.discordInstance);
    return;
  }
  if (room.hostId === p.id) {
    // Host role only ever passes to a real person.
    const next = room.players.find(pl => !pl.bot && pl.connected !== false) || room.players.find(pl => !pl.bot);
    room.hostId = next ? next.id : null;
  }
  if (room.running && room.turn && room.turn.playerId === p.id) passBomb(room);
  // gameOver() broadcasts its own room_update — don't double-emit one here.
  // Word Rush is exempt: nobody is eliminated in it, so "one player left" means
  // the others walked out, and the person still typing gets to finish their
  // minute rather than having the match yanked out from under them.
  if (room.running && !room.rush && p.alive && alivePlayers(room).length <= 1) { gameOver(room); return; }
  broadcastRoom(room);
}

/* Seat every waiting spectator as a real lobby player (up to the 8-seat cap).
   Called when a game ends / the room returns to the lobby, so late arrivals
   are auto-filled into the next game instead of being stuck "watching". */
function promoteSpectators(room) {
  if (!room.spectators.length) return false;
  let changed = false;
  const keep = [];
  while (room.spectators.length) {
    const s = room.spectators.shift();
    const sock = io.sockets.sockets.get(s.id);
    if (!sock || !sock.connected) { changed = true; continue; } // seat only live sockets; drop dead ones
    if (room.players.length >= 8) { keep.push(s); continue; }   // room full — they stay watching
    // De-dupe the display name against players already seated.
    const base = cleanName(s.name || "Guest") || "Guest"; let nm = base, n = 2;
    while (room.players.some(p => p.name.toLowerCase() === nm.toLowerCase())) nm = `${base} ${n++}`;
    const prof = getProfile(s.pid, nm, s.avatar);
    const player = { id: s.id, name: nm,
      connected: true, dcTimer: null,
      avatar: allowedAvatar(prof, s.avatar),
      color: COLORS[room.players.length % COLORS.length], hearts: room.settings.hearts,
      alive: true, ghost: false, streak: 0, best: 0,
      profileId: prof ? prof.id : null, correct: 0, outRound: null,
      frame: prof ? prof.equipped.frame : "none",
      arrowSkin: prof ? prof.equipped.arrow : "classic",
      background: prof ? prof.equipped.background : "none",
      prizes: prof ? prizeLook(prof) : defaultPrizeLook() };
    room.players.push(player);
    sock.emit("promoted", { name: nm });
    sys(room, `🎟️ ${nm} left the spectator seats and joined the lobby.`);
    changed = true;
  }
  room.spectators = keep;
  return changed;
}

function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }

/* =====================================================================
   PRACTICE BOTS
   Bots are real entries in room.players (so turn order, bomb passing,
   animations, elimination, and final standings all treat them exactly
   like humans) — they simply have no socket and answer themselves on a
   timer whose speed/accuracy is set by difficulty. See lib/rules.js for
   the tuned personalities.
   ===================================================================== */
function humanCount(room) { return room.players.filter(p => !p.bot).length; }

function makeBot(room, level) {
  const cfg = BOT_LEVELS[level] || BOT_LEVELS.medium;
  const taken = new Set(room.players.map(p => p.name.toLowerCase()));
  const pool = BOT_NAME_POOL[level] || BOT_NAME_POOL.medium;
  let name = pool.find(n => !taken.has(n.toLowerCase()));
  if (!name) { let n = 2; const base = cfg.label; do { name = `${base} ${n++}`; } while (taken.has(name.toLowerCase())); }
  return {
    id: "bot_" + Math.random().toString(36).slice(2, 10),
    name, bot: true, botLevel: level,
    connected: true, dcTimer: null, _actT: null, _esT: null, _typT: [],
    avatar: cfg.avatar, color: cfg.color,
    hearts: room.settings.hearts, alive: true, ghost: false, streak: 0, best: 0,
    profileId: null, correct: 0, outRound: null,
    frame: "none", arrowSkin: "classic", background: "none"
  };
}

/* Passed Bomb: if the current holder is a bot, make it answer itself.
   Called from speakToHolder (once per word, including the second word of
   double-word chaos) right after the fuse is lit. */
function scheduleBotAnswer(room, t) {
  const bot = playerById(room, t.playerId);
  if (!bot || !bot.bot) return;
  if (bot.twitchSeat) return startChatTurn(room, t);   // the audience answers, not a timer
  clearBotTypingTimers(bot);
  clearTimeout(bot._actT); bot._actT = null;
  const plan = botPlan(bot.botLevel, botRng);
  const window = t.totalMs || 8000;
  let thinkMs = Math.round(window * plan.thinkFrac);
  thinkMs = Math.min(thinkMs, Math.max(250, window - 500)); // always beat the buzzer when actually answering (V5.3: lower floor so fast tiers actually feel fast)
  const word = t.words[t.wordIdx];
  const guess = plan.correct ? word : botWrongGuess(word, botRng);

  // Visible typing: humans stream typing_preview per keystroke; bots now do
  // the same via a pre-built keystroke timeline (lib/rules.botTypingFrames).
  // A frozen bot types a few letters then clears — it chokes on camera
  // instead of sitting blank until the fuse pops.
  const frames = botTypingFrames(guess, bot.botLevel, { answer: plan.answer }, botRng);
  const frameWindow = plan.answer ? Math.max(180, thinkMs) : window; // freeze frames pace against the whole fuse
  frames.forEach(f => {
    bot._typT.push(setTimeout(() => {
      if (!room.running || room.turn !== t || t.playerId !== bot.id || !t.started) return;
      io.to(room.code).emit("typing_preview", { playerId: bot.id, name: bot.name, text: sanitizePreviewText(f.text) });
    }, Math.round(frameWindow * f.atFrac)));
  });

  if (!plan.answer) return;                         // freeze → the tick loop times the bot out, like a human
  bot._actT = setTimeout(() => {
    // Only act if this exact turn is still live and still the bot's.
    if (!room.running || room.turn !== t || t.playerId !== bot.id || !t.started) return;
    clearTypingPreview(room);                       // mirror the human enter-key clear
    submitAnswer(room, bot.id, guess);
  }, Math.max(180, thinkMs));
}

function clearBotTypingTimers(bot) {
  (bot._typT || []).forEach(h => clearTimeout(h));
  bot._typT = [];
}

/* Everyone Spells: every alive bot submits its own guess before the deadline. */
function scheduleBotEsAnswers(room) {
  const es = room.es; if (!es) return;
  room.players.filter(p => p.alive && p.bot && !p.twitchSeat).forEach(bot => {
    clearTimeout(bot._esT); bot._esT = null;
    clearBotTypingTimers(bot);
    const plan = botPlan(bot.botLevel, botRng);
    const window = es.totalMs || 8000;
    const thinkMs = Math.min(Math.round(window * plan.thinkFrac), Math.max(400, window - 400));
    const guess = plan.correct ? es.word : botWrongGuess(es.word, botRng);
    /* Visible typing, exactly as bots do it in Passed Bomb — except this mode
       broadcasts a LENGTH and no letters, so a bot cannot hand a human the
       spelling. Without it a room full of bots sat perfectly still until the
       reveal, which is precisely the "nobody else is even here" feeling the
       masked previews exist to fix. */
    const frames = botTypingFrames(guess, bot.botLevel, { answer: plan.answer }, botRng);
    const frameWindow = plan.answer ? Math.max(180, thinkMs) : window;
    frames.forEach(f => {
      bot._typT.push(setTimeout(() => {
        if (!room.running || room.es !== es || now() > es.deadline) return;
        io.to(room.code).emit("typing_preview", {
          playerId: bot.id, name: bot.name, text: "",
          length: sanitizePreviewText(f.text).replace(/\s+/g, "").length, masked: true
        });
      }, Math.round(frameWindow * f.atFrac)));
    });
    if (!plan.answer) return;                       // no submission → a miss at reveal
    bot._esT = setTimeout(() => { if (room.running && room.es === es) esSubmit(room, bot.id, guess); }, Math.max(300, thinkMs));
  });
}

function clearBotTimers(room) {
  room.players.forEach(p => { if (p.bot) { clearTimeout(p._actT); clearTimeout(p._esT); p._actT = p._esT = null; clearBotTypingTimers(p); } });
}

/* =====================================================================
   TWITCH CHAT SEAT — see lib/twitch.js for the why.
   One seat per room, added by the host typing a channel name in the lobby.
   It is a "bot" to every reward and ownership rule (no profile, never host,
   never counted as a human, so it can't pad a podium) — but its answers come
   from the audience instead of a timer.
   ===================================================================== */
const CHAT_DELAY_MS = 5000;               // stream latency allowance on chat's own turn
const CHAT_ES_DELAY_MS = 3500;            // ... and on a shared Everyone Spells clock
const CHAT_LOCK_AFTER_FIRST_MS = 4200;    // a small chat locks this long after its first vote
const CHAT_LOCK_BEFORE_DEADLINE_MS = 900; // everybody else locks with this much fuse left
const CHAT_MIN_DECIDE_MS = 1200;          // a landslide still waits this long for latecomers
const CHAT_RUSH_GAP_MS = 1100;            // chat finds Word Rush words at a human pace, not a firehose
const CHAT_SEEN_CAP = 20000;
const twitchHub = TWITCH.createTwitchHub({
  connect: process.env.SPELLBOMB_TEST === "1"
    ? (global.__twitchConnect || (() => { const E = require("events"); const e = new E(); e.write = () => {}; e.destroy = () => {}; return e; }))
    : undefined,
  log: (...a) => console.warn("[twitch]", ...a)
});

function chatSeat(room) { return room.players.find(p => p.twitchSeat) || null; }

function makeChatSeat(room, channel) {
  return {
    id: "twitch_" + Math.random().toString(36).slice(2, 10),
    name: "Twitch Chat", bot: true, botLevel: "twitch", twitchSeat: true, channel,
    connected: true, dcTimer: null, _actT: null, _esT: null, _typT: [],
    avatar: "av_orb", color: "#9146ff",
    hearts: room.settings.hearts, alive: true, ghost: false, streak: 0, best: 0,
    profileId: null, correct: 0, outRound: null,
    frame: "none", arrowSkin: "classic", background: "none"
  };
}

function chatName(tw, login) { return (tw && tw.names.get(login)) || login; }

function linkTwitch(room, channel) {
  const name = TWITCH.normalizeChannel(channel);
  if (!name) return "That isn't a Twitch channel name — use the name from twitch.tv/yourname.";
  if (room.twitch && room.twitch.channel === name) return null;
  if (!room.twitch && room.players.length >= 8) return "Room is full (8 players max) — free a seat for chat.";
  const prev = room.twitch;
  const tw = { channel: name, status: "connecting", names: new Map(), seen: new Set(), unsub: null, voteT: null, pulseT: null, pulse: null, rushNextAt: 0 };
  room.twitch = tw;
  const unsub = twitchHub.subscribe(name, {
    onMessage: m => onTwitchMessage(room, tw, m),
    onStatus: st => { if (room.twitch !== tw) return; const was = tw.status; tw.status = st; if (was !== st && rooms.get(room.code) === room) broadcastRoom(room); }
  });
  if (!unsub) { room.twitch = prev; return "Twitch chat is busy on this server right now — try again in a minute."; }
  tw.unsub = unsub;
  if (prev) { try { prev.unsub && prev.unsub(); } catch (_) {} clearTimeout(prev.voteT); clearTimeout(prev.pulseT); }
  let seat = chatSeat(room);
  if (!seat) { seat = makeChatSeat(room, name); room.players.push(seat); }
  seat.channel = name;
  sys(room, `📺 Twitch Chat (#${name}) took a seat. When the bomb lands on chat, everybody types the word — the most popular spelling is chat's answer.`, "good");
  return null;
}

function unlinkTwitch(room) {
  const tw = room.twitch; if (!tw) return;
  room.twitch = null;
  try { tw.unsub && tw.unsub(); } catch (_) {}
  clearTimeout(tw.voteT); clearTimeout(tw.pulseT);
  const seat = chatSeat(room);
  if (seat) removePlayerNow(room, seat);          // re-enters with room.twitch already null
}

function clearChatTimers(t) { (t.chatTimers || []).forEach(h => clearTimeout(h)); t.chatTimers = []; }

/* Passed Bomb: the bomb just landed on chat. */
function startChatTurn(room, t) {
  clearChatTimers(t);
  t.chatVote = new TWITCH.ChatVote();
  t.chatLocked = false;
  t.chatStartedAt = now();
  const seat = playerById(room, t.playerId);
  // Say it twice. The stream may have been mid-sentence, mid-ad, or buffering
  // when the first read went out — viewers deserve the same "say it again"
  // a player at the keyboard has.
  t.chatTimers.push(setTimeout(() => {
    if (room.turn !== t || !t.started) return;
    io.to(room.code).emit("speak_word", speakPayload(room, t.words[t.wordIdx], { robot: t.chaos === "robot", audioOnly: true, repeat: true }));
  }, 2600));
  t.chatTimers.push(setTimeout(() => lockChat(room, t), Math.max(600, (t.deadline - now()) - CHAT_LOCK_BEFORE_DEADLINE_MS)));
  io.to(room.code).emit("chat_turn", { playerId: seat ? seat.id : null, channel: room.twitch ? room.twitch.channel : null, deadline: t.deadline, now: now() });
}

function lockChat(room, t) {
  if (room.turn !== t || !t.started || t.chatLocked || !t.chatVote) return;
  const lead = t.chatVote.leader();
  if (!lead) return;                                 // silence: the fuse times chat out like anybody
  t.chatLocked = true;
  clearChatTimers(t);
  const tw = room.twitch;
  const first = lead.first ? chatName(tw, lead.first) : null;
  io.to(room.code).emit("chat_lock", { text: lead.text, count: lead.count, voters: t.chatVote.voters, first });
  sys(room, `📺 Chat locked in with ${lead.count} of ${t.chatVote.voters} vote${t.chatVote.voters === 1 ? "" : "s"}${first ? ` — first called by ${first}` : ""}.`);
  clearTypingPreview(room);
  submitAnswer(room, t.playerId, lead.text);
}

function emitChatVotes(room, tw, mode, vote) {
  if (tw.voteT) return;                              // trailing throttle: ~5 paints a second
  tw.voteT = setTimeout(() => {
    tw.voteT = null;
    if (room.twitch !== tw) return;
    // Everyone Spells grades every player on the same word, so chat's
    // spellings stay sealed there exactly like a human's: a count, no letters.
    if (mode === "es") io.to(room.code).emit("chat_votes", { mode, voters: vote.voters });
    else {
      io.to(room.code).emit("chat_votes", { mode, voters: vote.voters, top: vote.top(3).map(v => ({ text: v.text, count: v.count })) });
      // The leading spelling also drives the ordinary live-typing preview, so
      // every board that already shows a player typing shows chat typing too.
      const seat = chatSeat(room), lead = vote.leader();
      if (seat && lead && room.turn && room.turn.playerId === seat.id) io.to(room.code).emit("typing_preview", { playerId: seat.id, name: seat.name, text: sanitizePreviewText(lead.text) });
    }
  }, 200);
}

function onTwitchMessage(room, tw, msg) {
  if (room.twitch !== tw || rooms.get(room.code) !== room) return;
  if (tw.seen.size < CHAT_SEEN_CAP && !tw.seen.has(msg.user)) tw.seen.add(msg.user);
  if (tw.names.size < CHAT_SEEN_CAP) tw.names.set(msg.user, msg.display);
  if (!room.running) return;
  const seat = chatSeat(room);
  if (!seat || !seat.alive) return;

  if (room.rush) {                                   // WORD RUSH: chat hunts words too
    const rs = room.rush; if (!rs || rs.phase !== "live" || now() > rs.endsAt) return;
    const g = TWITCH.chatGuess(msg.text);
    if (!g || g.includes(" ") || now() < tw.rushNextAt) return;
    tw.rushNextAt = now() + CHAT_RUSH_GAP_MS;
    applyRushGuess(room, seat, g);
    return;
  }

  if (room.settings.turnStyle === "everyone") {      // EVERYONE SPELLS: chat's answer is its plurality
    const es = room.es; if (!es || now() > es.deadline) return;
    const g = TWITCH.chatGuess(msg.text); if (!g) return;
    es.chatVote = es.chatVote || new TWITCH.ChatVote();
    if (!es.chatVote.add(msg.user, g, now())) return;
    esSubmit(room, seat.id, es.chatVote.leader().text);
    emitChatVotes(room, tw, "es", es.chatVote);
    return;
  }

  const t = room.turn;
  if (!t || !t.started) return;
  if (t.playerId === seat.id) {                      // PASSED BOMB, chat's turn: vote
    if (t.chatLocked || !t.chatVote) return;
    const g = TWITCH.chatGuess(msg.text); if (!g) return;
    const firstVote = t.chatVote.firstAt == null;
    if (!t.chatVote.add(msg.user, g, now())) return;
    emitChatVotes(room, tw, "bomb", t.chatVote);
    if (firstVote) t.chatTimers.push(setTimeout(() => lockChat(room, t), Math.min(CHAT_LOCK_AFTER_FIRST_MS, Math.max(300, t.deadline - now() - CHAT_LOCK_BEFORE_DEADLINE_MS))));
    if (t.chatVote.decided() && now() - t.chatStartedAt >= CHAT_MIN_DECIDE_MS) lockChat(room, t);
    return;
  }

  // Somebody else is holding the bomb: chat is the crowd. BOOM or SAFE.
  const call = TWITCH.chatCall(msg.text); if (!call) return;
  if (!tw.pulse || tw.pulse.turn !== t) tw.pulse = { turn: t, boom: new Set(), safe: new Set() };
  tw.pulse.boom.delete(msg.user); tw.pulse.safe.delete(msg.user);
  tw.pulse[call].add(msg.user);
  if (tw.pulseT) return;
  tw.pulseT = setTimeout(() => {
    tw.pulseT = null;
    if (room.twitch !== tw || !tw.pulse || room.turn !== tw.pulse.turn) return;
    io.to(room.code).emit("chat_pulse", { playerId: t.playerId, boom: tw.pulse.boom.size, safe: tw.pulse.safe.size });
  }, 250);
}

/* =====================================================================
   SOCKET WIRING
   ===================================================================== */
/* Per-IP connection cap — a coarse ceiling against one runaway/malicious
   client opening unbounded sockets, not a precision limiter. Deliberately
   generous: a party/office WiFi's whole household or LAN can share one
   public IP behind NAT, and this is a party game meant to be played that
   way. Honors X-Forwarded-For (set by Render/most PaaS reverse proxies)
   since the raw socket address would otherwise be the proxy's IP for
   every single client. */
const MAX_SOCKETS_PER_IP = 40;
const socketsByIp = new Map(); // ip -> live socket count
/* X-Forwarded-For is a CLIENT-SETTABLE HEADER. Trusting it unconditionally
   meant any direct connection could hand us a fresh fake IP per socket, which
   made MAX_SOCKETS_PER_IP unenforceable and every logged address fiction.

   It is now opt-in via TRUST_PROXY, because only the operator knows whether
   something is actually in front of this process. When enabled we take the
   LAST hop rather than the first: a client can prepend entries to the header,
   but it cannot stop the trusted proxy from appending the address it really
   saw. When disabled we use the socket's own address, which cannot be forged. */
const TRUST_PROXY = /^(1|true|yes)$/i.test(process.env.TRUST_PROXY || "");
function clientIp(socket) {
  if (TRUST_PROXY) {
    const xff = socket.handshake.headers["x-forwarded-for"];
    if (xff) {
      const hops = String(xff).split(",").map(h => h.trim()).filter(Boolean);
      if (hops.length) return hops[hops.length - 1];
    }
  }
  return socket.handshake.address;
}
/* The one way a match starts — the host's Start button and the front door's
   PLAY NOW both come through here. Returns an error to show, or null. */
function startMatch(room) {
  clearTimeout(room.lobbyTimer);
  promoteSpectators(room); // safety net — never start a game with someone stuck watching a lobby
  // A lone player can no longer start: they add bots (or wait for a friend).
  if (room.players.length < 2) return "Add a bot or a friend — you need at least 2 players to start.";
  // `_feats` is the per-match counter block behind the live WPM/accuracy
  // readout and the end-of-match stats. It is cleared HERE, with every other
  // per-match field, so a rematch starts from a clean speed and a clean hit
  // rate instead of inheriting the last game's — the previous match's totals
  // were already folded into the profile at its game over.
  room.players.forEach(p => { p.hearts = room.settings.hearts; p.alive = true; p.ghost = false; p.streak = 0; p.best = 0; p.correct = 0; p.outRound = null; p.turnsTaken = 0; p.missStreak = 0; p._feats = null; });
  // One id per match — every chest and every gold payout is keyed on it, so
  // no reconnect, retry or duplicated game_over can ever pay twice.
  room.matchId = "m_" + room.code + "_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8);
  room.turnsResolved = 0;
  room.running = true; room.round = 1; room.passes = 0; room.eliminationOrder = []; room.duelAnnounced = false;
  // A NEW match gets a new progression. This is the only place one is built.
  // Starting Level picks WHERE the ladder begins; growth paces how fast it
  // climbs from there. This is the ONLY place a progression is constructed —
  // mid-match nothing may rebuild it, which is what stops a reconnect or a
  // host migration from handing anyone a fresh, easier game.
  room.diff = DIFF.createProgression({
    growth: room.settings.growth,
    startTier: Math.max(0, TIERS.findIndex(t => t.toLowerCase() === room.settings.startTier))
  });
  syncTier(room);
  room.masteryStage = 0; room.bossCooldown = 2; // small grace: no boss in the first couple of turns
  room.usedWords = new Set(); // recentWords is NOT reset — anti-repeat carries across rematches
  room.roundStartedAt = Date.now(); room.roundEndedAt = null; // round clock: 00:00, resumes live for everyone
  /* WORD RUSH takes the whole match from here. It shares the match id, the
     proof-of-play counters and the reward path with Passed Bomb — it just
     does not have turns, a bomb timer or hearts, so none of the machinery
     below (the tick loop, the fuse, the turn scheduler) is started for it. */
  if (room.settings.mode === "rush") {
    room.turn = null; room.es = null;
    startRushMatch(room);
    return null;
  }
  room.rush = null;
  startTicker(room);
  io.to(room.code).emit("sfx", { name: "roundStart" });
  if (room.settings.turnStyle === "everyone") {
    sys(room, `📢 EVERYONE SPELLS (${TIERS[room.tier]}) — same word, secret answers, big reveal.`, "boom");
    broadcastRoom(room);
    setTimeout(() => startEveryoneRound(room), 900);
  } else {
    const firstPool = connectedAlive(room);
    const first = rand(firstPool.length ? firstPool : alivePlayers(room)).id;
    sys(room, `💣 Round 1 (${TIERS[room.tier]})! The bomb lands on ${playerById(room, first).name}…`, "boom");
    broadcastRoom(room);
    setTimeout(() => startTurn(room, first), 900);
  }
  return null;
}

const QUICK_PLAY_BOTS = ["easy", "medium"];
const QUICK_PLAY_LEAD_MS = 1600;   // long enough to see the seats fill, short enough to feel instant

io.on("connection", socket => {
  const ip = clientIp(socket);
  const ipCount = (socketsByIp.get(ip) || 0) + 1;
  if (ipCount > MAX_SOCKETS_PER_IP) { socket.disconnect(true); return; }
  socketsByIp.set(ip, ipCount);
  analytics.peakConcurrentSockets = Math.max(analytics.peakConcurrentSockets, io.engine?.clientsCount || socketsByIp.size);
  socket.on("disconnect", () => {
    const left = (socketsByIp.get(ip) || 1) - 1;
    if (left <= 0) socketsByIp.delete(ip); else socketsByIp.set(ip, left);
    untrackSocket(socket);   // stop pushing reward updates at a socket that left
  });

  let roomCodeRef = null;
  // light per-socket rate limiting: true = "too fast, ignore this one"
  const lastAt = {};
  let badJoins = 0;                 // failed room-code attempts on this socket
  function tooFast(key, ms) {
    const now = Date.now();
    if (lastAt[key] && now - lastAt[key] < ms) return true;
    lastAt[key] = now; return false;
  }

  /* ---------------- Discord identity ----------------
     Null until this socket has proved, with a token this server signed, that
     it belongs to a particular Discord user. Everything Discord-shaped on
     this connection hangs off it. */
  let discordUser = null;

  /* The Activity client presents the identity it got back from
     /api/discord/token. Verification is a local HMAC check — no round trip to
     Discord — so a reconnecting socket re-proves itself instantly. */
  socket.on("discord_identify", ({ token } = {}) => {
    if (tooFast("discord_identify", 400)) return;
    const id = DISCORD.verifyIdentity(token);
    discordUser = id;
    socket.emit("discord_identified", id
      ? { ok: true, pid: id.pid, name: id.name }
      : { ok: false });
  });

  /* THE PROFILE-THEFT GUARD.
     A web pid is a random UUID: knowing it IS being that player, which is
     what makes it usable as a transfer code. A Discord pid is derived from a
     Discord user id, which anybody can read off a profile — so it is only
     ever honoured on a socket that has presented a valid identity for that
     exact user.

     Returns the pid to use, or false to reject the whole request. Ordinary
     web pids (and no pid at all) pass through untouched. */
  function guardPid(pid) {
    if (!DISCORD.isDiscordPid(pid)) return pid;
    if (discordUser && discordUser.pid === pid) return pid;
    return false;
  }
  function rejectPid() {
    socket.emit("error_msg", "That Discord profile isn't yours to use — reopen the activity to sign in.");
  }

  socket.on("create_room", ({ name, avatar, pid, src }) => {
    if (tooFast("create_room", 1500)) return;
    pid = guardPid(pid); if (pid === false) return rejectPid();
    let code; do { code = roomCode(); } while (rooms.has(code));
    const room = newRoom(code); rooms.set(code, room);
    countJoin(src === "daily" || src === "stream" ? src : "created");
    joinRoom(socket, room, name, true, avatar, pid);
  });

  socket.on("join_room", ({ code, name, avatar, pid, src }) => {
    // Room codes are 4 characters over a 23-letter alphabet — 279,841 of them.
    // Unthrottled, one socket could walk the entire space in seconds and find
    // every live private lobby on the server. Throttle the attempt, and hang
    // up on a socket that is clearly enumerating rather than mistyping.
    if (tooFast("join_room", 750)) return;
    pid = guardPid(pid); if (pid === false) return rejectPid();
    const room = rooms.get((code || "").toUpperCase());
    if (!room) {
      badJoins++;
      if (badJoins > 12) { socket.emit("error_msg", "Too many bad room codes."); socket.disconnect(true); return; }
      return socket.emit("error_msg", "Room not found. Check the code and try again.");
    }
    // Same person coming back (page reload, new tab, iOS re-opened the site)?
    // Resume their held seat instead of rejecting them or making them spectate.
    if (pid && room.players.some(pl => pl.profileId === pid && pl.connected === false)) {
      countJoin("rejoin");
      return resumeSeat(socket, room, pid);
    }
    if (room.running) { countJoin(typeof src === "string" ? src : "typed"); return joinSpectator(socket, room, name, avatar, pid); } // late arrivals watch live instead of bouncing
    if (room.players.length >= 8) return socket.emit("error_msg", "Room is full (8 players max).");
    if (room.players.some(p => p.name.toLowerCase() === cleanName(name).toLowerCase()))
      return socket.emit("error_msg", "That name is taken in this room.");
    countJoin(typeof src === "string" ? src : "typed");
    joinRoom(socket, room, name, false, avatar, pid);
  });

  /* ---------------- the Discord front door ----------------
     One event that replaces "type a name, press Create, read the code out
     loud, everyone types it": the Activity hands over its instance id and the
     server works out whether that voice channel already has a lobby.

     Deliberately built on the SAME joinRoom/joinSpectator/resumeSeat the
     website uses. The room it lands in is an ordinary room with an ordinary
     4-letter code, so a friend who is not in the voice channel — or not on
     Discord at all — can join it from the website and play in the same match.
     That is the whole compatibility story, and it is one shared code path
     rather than two implementations that have to be kept in step. */
  socket.on("discord_room", ({ instanceId, name, avatar, pid } = {}) => {
    if (tooFast("discord_room", 750)) return;
    if (!DISCORD.ENABLED) return socket.emit("error_msg", "This server isn't set up for Discord activities.");
    // No identity, no instance room: otherwise anyone who can guess an
    // instance id could drop into a private voice channel's game.
    if (!discordUser) return socket.emit("error_msg", "Discord sign-in hasn't finished — give it a second and try again.");
    if (!DISCORD.isInstanceId(instanceId)) return socket.emit("error_msg", "Discord didn't say which activity this is.");
    pid = guardPid(pid); if (pid === false) return rejectPid();

    const existing = rooms.get(discordRooms.get(instanceId) || "");
    if (!existing) {
      // First one in from this voice channel opens the lobby and hosts it.
      let code; do { code = roomCode(); } while (rooms.has(code));
      const room = newRoom(code);
      room.discordInstance = instanceId;
      rooms.set(code, room);
      discordRooms.set(instanceId, code);
      countJoin("discord");
      return joinRoom(socket, room, name, true, avatar, pid);
    }
    // Their own seat, held open across a reload or a dropped connection.
    if (pid && existing.players.some(pl => pl.profileId === pid && pl.connected === false)) {
      countJoin("rejoin");
      return resumeSeat(socket, existing, pid);
    }
    countJoin("discord");
    if (existing.running) return joinSpectator(socket, existing, name, avatar, pid);
    if (existing.players.length >= 8) return socket.emit("error_msg", "This activity's lobby is full (8 players max).");
    // Nobody chose this name — it came off their Discord account — so a
    // collision is not their mistake to fix. Two people called "Sam" become
    // Sam and Sam2 rather than one of them being turned away at the door.
    joinRoom(socket, existing, uniqueNameIn(existing, name), false, avatar, pid);
  });

  /* Free variant of `name` within a room, for names the player did not type.
     Clipped to 11 characters before the digit so the result still survives
     cleanName()'s 12-character limit intact. */
  function uniqueNameIn(room, name) {
    const taken = n => room.players.some(p => p.name.toLowerCase() === cleanName(n).toLowerCase());
    const base = String(name || "Player").trim() || "Player";
    if (!taken(base)) return base;
    for (let i = 2; i <= 9; i++) {
      const candidate = base.slice(0, 11) + i;
      if (!taken(candidate)) return candidate;
    }
    return base.slice(0, 8) + String(Date.now() % 1000);
  }

  function joinRoom(socket, room, name, isHost, avatar, pid) {
    roomCodeRef = room.code; socket.join(room.code);
    const prof = getProfile(pid, name, avatar);
    // Shop-testing shortcut: joining named "rich" tops the balance up to
    // 400,000 gold and hands over a few of every chest. DEV ONLY — it exists so
    // the shop and the chest-opening flow can be exercised without grinding,
    // and is dead in production unless ALLOW_TEST_CHEATS=1 is set in the env.
    if (ALLOW_TEST_CHEATS && prof && /^rich$/i.test((name || "").trim()) && prof.coins < 400000) {
      prof.coins = 400000;
      for (const id of ECON.CHEST_IDS) grantChest(prof, id, 5);
      saveProfiles();
      socket.emit("profile_update", { profile: publicProfile(prof) });
    }
    // The secret name codes — bugatti / moneyman / jackpot / bigchest / badluck
    // / chadslayer / onfire / collector / veteran / broke are LIVE, resetme is
    // dev-only. See NAME_CODES above. None of them can move the leaderboard.
    // Announced the same way the older name easter eggs are, because that is
    // what they are now: a found secret should say what it gave you.
    const codeLabel = applyNameCode(prof, name);
    if (codeLabel) {
      socket.emit("profile_update", { profile: publicProfile(prof) });
      socket.emit("easter_egg", { unlocked: [codeLabel] });
    }
    // Name easter eggs (production): "rich" +1000 coins one-time, "cvree"/"kurbo"
    // unlock secret profile backgrounds. Idempotent — see applyNameEasterEggs.
    const eggs = applyNameEasterEggs(prof, name);
    if (eggs) { socket.emit("profile_update", { profile: publicProfile(prof) }); socket.emit("easter_egg", { unlocked: eggs }); }
    // Display names go through the same profanity filter as profile names —
    // previously raw input skipped cleanName and blocklisted words showed in the lobby.
    const player = { id: socket.id, name: cleanName(name),
      connected: true, dcTimer: null,
      avatar: allowedAvatar(prof, avatar),
      color: COLORS[room.players.length % COLORS.length], hearts: room.settings.hearts,
      alive: true, ghost: false, streak: 0, best: 0,
      profileId: prof ? prof.id : null, correct: 0, outRound: null,
      frame: prof ? prof.equipped.frame : "none",
      arrowSkin: prof ? prof.equipped.arrow : "classic",
      background: prof ? prof.equipped.background : "none",
      prizes: prof ? prizeLook(prof) : defaultPrizeLook() };
    room.players.push(player);
    if (isHost) room.hostId = socket.id;
    socket.emit("joined", { code: room.code, you: socket.id, host: isHost });
    broadcastRoom(room);
    sys(room, `👋 ${player.name} joined the lobby.`);
  }

  function joinSpectator(socket, room, name, avatar, pid) {
    if (room.spectators.length >= 20) return socket.emit("error_msg", "Spectator seats are full for this room.");
    roomCodeRef = room.code; socket.join(room.code);
    // avatar + pid are kept so the spectator can be seated as a full player when the game ends
    const spec = { id: socket.id, name: (name || "").trim() ? cleanName(name) : "Guest", avatar, pid: pid || null };
    room.spectators.push(spec);
    socket.emit("joined", { code: room.code, you: socket.id, spectator: true });
    broadcastRoom(room);
    sys(room, `👀 ${spec.name} is watching.`);
    // Catch the spectator up on the live turn so their game screen isn't blank
    // (previously only reconnecting players got this resync — spectators saw nothing).
    if (room.running && room.turn) {
      const t = room.turn;
      const hp = playerById(room, t.playerId);
      socket.emit("turn_start", {
        playerId: t.playerId, name: hp ? hp.name : "?",
        wordLength: (t.words[t.wordIdx] || "").length,
        tier: TIERS[room.tier], round: room.round,
        chaos: null, turnTime: t.totalMs / 1000, boss: !!t.boss, resync: true
      });
      if (t.started && t.deadline) socket.emit("typing_open", { deadline: t.deadline, playerId: t.playerId, now: now() });
      // Let them hear the word that's currently in play (audio only — no letters stored).
      if (t.started) socket.emit("speak_word", speakPayload(room, t.words[t.wordIdx], { robot: t.chaos === "robot", audioOnly: true }));
    }
    /* A spectator arriving thirty seconds into a Word Rush round sees thirty
       seconds left, the same board and the same live scoreboard everyone else
       is looking at — and, since `player` is not passed, nobody's words. */
    if (room.running && room.rush) rushResync(socket, room);
    if (room.running && room.es) {
      socket.emit("es_round_start", { round: room.round, tier: TIERS[room.tier], turnTime: room.es.totalMs / 1000, chaos: null });
      socket.emit("word_hint", { length: room.es.word.length, part: 0 });
      // The round's ORIGINAL deadline, not a fresh one: a spectator arriving
      // with two seconds left sees two seconds left. `turnTime` above is still
      // the full round length, so the client has both numbers it needs to draw
      // a part-spent bar instead of restarting the countdown at full.
      socket.emit("typing_open", { deadline: room.es.deadline, everyone: true, now: now() });
      socket.emit("speak_word", speakPayload(room, room.es.word, { reveal: false, robot: room.es.chaos === "robot", audioOnly: true }));
    }
  }



  /* ---------------- reconnect: resume a held seat ---------------- */
  socket.on("rejoin_room", ({ code, pid } = {}) => {
    if (tooFast("rejoin_room", 1000)) return;   // a held seat is claimed by pid — don't allow guessing at speed
    pid = guardPid(pid); if (pid === false) return socket.emit("rejoin_failed");
    const room = rooms.get((code || "").toUpperCase());
    if (!room || !pid) return socket.emit("rejoin_failed");
    if (!room.players.some(pl => pl.profileId === pid && pl.connected === false)) return socket.emit("rejoin_failed");
    resumeSeat(socket, room, pid);
  });

  function resumeSeat(socket, room, pid) {
    const p = room.players.find(pl => pl.profileId === pid && pl.connected === false);
    if (!p) return socket.emit("rejoin_failed");
    clearTimeout(p.dcTimer); p.dcTimer = null;
    const oldId = p.id;
    p.id = socket.id; p.connected = true;
    // Re-point every reference that used the old socket id.
    if (room.hostId === oldId) room.hostId = socket.id;
    if (room.holder === oldId) room.holder = socket.id;
    room.eliminationOrder = room.eliminationOrder.map(id => (id === oldId ? socket.id : id));
    if (room.es && room.es.answers.has(oldId)) { room.es.answers.set(socket.id, room.es.answers.get(oldId)); room.es.answers.delete(oldId); }
    roomCodeRef = room.code; socket.join(room.code);
    socket.emit("joined", { code: room.code, you: socket.id, host: room.hostId === socket.id, rejoined: true });
    sys(room, `🔌 ${p.name} reconnected.`);
    broadcastRoom(room);
    // Catch the rejoiner up on a live turn so their screen isn't blank.
    if (room.running && room.turn) {
      const t = room.turn;
      const hp = playerById(room, t.playerId);
      socket.emit("turn_start", {
        playerId: t.playerId, name: hp ? hp.name : "?",
        wordLength: (t.words[t.wordIdx] || "").length,
        tier: TIERS[room.tier], round: room.round,
        chaos: null, turnTime: t.totalMs / 1000, boss: !!t.boss, resync: true
      });
      if (t.started && t.deadline) socket.emit("typing_open", { deadline: t.deadline, playerId: t.playerId, now: now() });
    }
    // …and on a live Everyone Spells round, which had NO resync at all: a
    // player who dropped and came back mid-round landed on an arena with no
    // word, no countdown and no way to answer, and simply lost the round. A
    // spectator joining got all of this already (see joinSpectator); the
    // person who actually holds the seat now gets the same catch-up, deadline
    // included, so their bar resumes where the round really is.
    if (room.running && room.es) {
      socket.emit("es_round_start", { round: room.round, tier: TIERS[room.tier], turnTime: room.es.totalMs / 1000, chaos: null });
      socket.emit("word_hint", { length: room.es.word.length, part: 0 });
      socket.emit("typing_open", { deadline: room.es.deadline, everyone: true, now: now() });
      socket.emit("speak_word", speakPayload(room, room.es.word, { reveal: false, robot: room.es.chaos === "robot", audioOnly: true }));
      // Their answer survived the drop — it was re-keyed to the new socket id
      // above. es_round_start has just reset the client to "not sent", which
      // would be a lie about an answer the server is holding and would push
      // them to retype one they already have. Same event the room gets when
      // anyone locks in, so the client needs no special case for it.
      if (room.es.answers.has(socket.id)) {
        socket.emit("es_locked", {
          playerId: socket.id, name: p.name,
          answered: room.es.answers.size,
          of: alivePlayers(room).filter(x => x.connected !== false).length
        });
      }
    }
    /* WORD RUSH catch-up. There is no turn to rejoin — the round is running
       with or without you — so this hands back the board, the REAL remaining
       time, the live scoreboard and, uniquely to a returning player, the words
       they had already found. Dropping mid-round costs you the seconds you
       were gone and nothing else. */
    if (room.running && room.rush) rushResync(socket, room, { player: p });
    // If the whole lobby had dropped and the game paused, this player restarts it.
    if (room.running && room.resumePending) {
      room.resumePending = false;
      if (room.settings.turnStyle === "everyone") setTimeout(() => startEveryoneRound(room), 900);
      else setTimeout(() => startTurn(room, p.id), 900);
    }
  }

  socket.on("update_settings", settings => {
    const room = rooms.get(roomCodeRef); if (!room || room.hostId !== socket.id || room.running) return;
    // Every key is whitelisted and every value clamped/validated in lib/rules.js —
    // hearts:9999, hearts:"banana", unknown keys, and bogus enums all degrade to a no-op.
    const clean = sanitizeSettings(settings);
    if (!Object.keys(clean).length) return;
    Object.assign(room.settings, clean);
    room.players.forEach(p => p.hearts = room.settings.hearts);
    broadcastRoom(room);
  });

  /* LIVE DIFFICULTY OVERRIDE — the host, mid-match, changing what the bomb
     asks for. Deliberately gated behind chaos events being ON: that switch is
     the room's agreement that the rules may move under it. With chaos off the
     ladder is untouchable, exactly as before, and this handler is a no-op.

     Everything that makes it safe lives in DIFF.setTier — see its comment.
     The tier lands on the NEXT word drawn; the turn already in flight keeps
     the word and the fuse it was dealt. */
  socket.on("set_tier", ({ tier } = {}) => {
    const room = rooms.get(roomCodeRef);
    if (!room || room.hostId !== socket.id || !room.running) return;
    if (room.settings.chaos !== "on") return;
    if (tooFast("set_tier", 400)) return;
    const want = TIERS.findIndex(t => t.toLowerCase() === String(tier || "").toLowerCase());
    if (want < 0 || want === room.tier) return;
    const before = room.tier;
    DIFF.setTier(room.diff, want);
    syncTier(room);
    sys(room, `🎯 The host set the difficulty to ${TIERS[room.tier]}${want > before ? " — good luck." : "."}`, "boom");
    // No sfx emit: every client already plays difficulty_up/down off the tier
    // change in the room_update below, and a second cue would double it.
    broadcastRoom(room);
  });

  socket.on("start_game", () => {
    const room = rooms.get(roomCodeRef); if (!room || room.hostId !== socket.id || room.running) return;
    const err = startMatch(room);
    if (err) socket.emit("error_msg", err);
  });

  /* PLAY NOW — the front door's one button. A room of your own, two bots
     already in their seats, and the match starting by itself a beat after you
     land, so the lobby reads as "match found" rather than a form to fill in.
     Everything after this is the ordinary room: invite a friend from the
     results screen and the next match is a real one. */
  socket.on("quick_play", ({ name, avatar, pid } = {}) => {
    if (tooFast("create_room", 1500)) return;
    pid = guardPid(pid); if (pid === false) return rejectPid();
    let code; do { code = roomCode(); } while (rooms.has(code));
    const room = newRoom(code); rooms.set(code, room);
    countJoin("quick");
    joinRoom(socket, room, name, true, avatar, pid);
    if (!room.players.some(p => p.id === socket.id)) return;
    for (const level of QUICK_PLAY_BOTS) {
      const bot = makeBot(room, level); bot.hearts = room.settings.hearts; room.players.push(bot);
    }
    sys(room, "🎮 Match found — two bots took their seats. Invite friends any time from the results screen.", "good");
    broadcastRoom(room);
    room.quickStartT = setTimeout(() => {
      if (rooms.get(code) !== room || room.running || !room.players.some(p => p.id === socket.id)) return;
      startMatch(room);
    }, QUICK_PLAY_LEAD_MS);
  });

  /* Host-only: add a practice bot (easy / medium / hard) up to the 8-seat cap.
     Bots take a real seat so turn order, standings, and every mode treat them
     like players — they just answer themselves on a difficulty-tuned timer. */
  socket.on("add_bot", ({ level } = {}) => {
    if (tooFast("add_bot", 250)) return;
    const room = rooms.get(roomCodeRef);
    if (!room || room.hostId !== socket.id || room.running) return;
    if (!BOT_LEVEL_KEYS.includes(level)) return;
    if (room.players.length >= 8) return socket.emit("error_msg", "Room is full (8 players max).");
    const bot = makeBot(room, level);
    bot.hearts = room.settings.hearts;
    room.players.push(bot);
    // The system feed is plain text, so it names the bot rather than trying to
    // print its avatar — bot.avatar is a catalog id now, not a glyph.
    sys(room, `🤖 ${bot.name} (${level.toUpperCase()} bot) joined the lobby.`);
    // Hard bots are still a wall (96.5% accuracy after the V5.4 tune-down).
    // Stacking three or more is a legit challenge run — just make sure it's a
    // choice, not a surprise.
    const hardN = room.players.filter(p => p.bot && p.botLevel === "hard").length;
    if (level === "hard" && hardN === 3) sys(room, "⚠️ Three HARD bots — that's a gauntlet. Mix in an easy one if you want mercy.", "boom");
    broadcastRoom(room);
  });

  /* Host-only, lobby-only: seat (or re-point) the Twitch Chat player. */
  socket.on("twitch_link", ({ channel } = {}) => {
    if (tooFast("twitch_link", 1500)) return;
    const room = rooms.get(roomCodeRef);
    if (!room || room.hostId !== socket.id || room.running) return;
    const err = linkTwitch(room, channel);
    if (err) return socket.emit("error_msg", err);
    broadcastRoom(room);
  });
  /* DEV ONLY (ALLOW_TEST_CHEATS=1): speak in this room's linked chat without
     a stream, so the chat seat can be played and screenshot locally. Dead in
     production — the flag is never set there. */
  if (ALLOW_TEST_CHEATS) socket.on("dev_twitch_say", ({ user, text } = {}) => {
    const room = rooms.get(roomCodeRef);
    if (!room || !room.twitch || room.hostId !== socket.id) return;
    const login = String(user || "viewer").toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 25) || "viewer";
    onTwitchMessage(room, room.twitch, { user: login, display: login, text: String(text || "").slice(0, 200) });
  });
  socket.on("twitch_unlink", () => {
    if (tooFast("twitch_unlink", 500)) return;
    const room = rooms.get(roomCodeRef);
    if (!room || room.hostId !== socket.id || room.running || !room.twitch) return;
    unlinkTwitch(room);
    broadcastRoom(room);
  });

  socket.on("submit_answer", ({ text }) => {
    if (tooFast("submit_answer", 120)) return;  // a human cannot submit faster; a script shouldn't
    const room = rooms.get(roomCodeRef); if (!room || !room.running) return;
    if (room.rush) return rushSubmit(room, socket.id, text);
    if (room.settings.turnStyle === "everyone") esSubmit(room, socket.id, text);
    else submitAnswer(room, socket.id, text);
  });

  /* WORD RUSH submissions have their own event, and a faster floor than a
     Passed Bomb answer: in this mode a good player really does land a word
     every second or two, and 120ms of dead time between them is felt. It is
     still a floor — nothing human types eleven distinct words a second, and
     the server-side judge is the thing that actually decides what scores. */
  socket.on("rush_submit", ({ text } = {}) => {
    if (tooFast("rush_submit", 90)) return;
    const room = rooms.get(roomCodeRef); if (!room || !room.running || !room.rush) return;
    rushSubmit(room, socket.id, text);
  });

  socket.on("typing_preview", ({ text }) => {
    // One inbound frame becomes N outbound broadcasts — free amplification
    // against the other seats if left unthrottled. 80ms still looks live.
    if (tooFast("typing_preview", 80)) return;
    const room = rooms.get(roomCodeRef); if (!room || !room.running) return;
    const p = playerById(room, socket.id); if (!p || !p.alive) return;
    /* Everyone Spells is typing in the dark by design — but "in the dark"
       had come to mean the room looked EMPTY while five people hammered at
       their keyboards. So this mode broadcasts the SHAPE of an answer and
       never its letters: a length, nothing else. You can feel the table
       racing you without being handed anyone's spelling, which is the one
       thing that would end the mode (submit, read a better answer off
       someone else's bubble, retype — every round, forever). */
    if (room.settings.turnStyle === "everyone") {
      if (!room.es || now() > room.es.deadline) return;
      const len = sanitizePreviewText(text).replace(/\s+/g, "").length;
      return io.to(room.code).emit("typing_preview", { playerId: socket.id, name: p.name, text: "", length: len, masked: true });
    }
    const t = room.turn;
    if (!t || t.playerId !== socket.id || !t.started) return;
    const clean = sanitizePreviewText(text);
    io.to(room.code).emit("typing_preview", { playerId: socket.id, name: p.name, text: clean });
  });

  socket.on("request_repeat", () => {
    // Re-listens are unlimited — if a player needs to hear it again, they hear it
    // again. tooFast only stops button-mashing from spamming the lobby's audio.
    if (tooFast("request_repeat", 700)) return;
    const room = rooms.get(roomCodeRef); if (!room || !room.running) return;
    const p = playerById(room, socket.id); if (!p || !p.alive) return;
    /* Everyone Spells spoke the word ONCE, to the whole room, with no way to
       hear it again — one cough, one late-loading voice, one phone that hadn't
       finished unlocking audio and your round was already over with nothing on
       screen to fall back on. The replay is private (only the socket that asked
       hears it), so asking for it costs the rest of the table nothing and gives
       nothing away — everyone was read the same word at the same moment. */
    if (room.settings.turnStyle === "everyone") {
      const es = room.es;
      if (!es || now() > es.deadline || es.chaos === "norepeat") return;
      return socket.emit("speak_word", speakPayload(room, es.word, { reveal: false, robot: es.chaos === "robot" }));
    }
    const t = room.turn;
    if (!t || t.playerId !== socket.id || !t.started || t.chaos === "norepeat") return;
    // Replays only for the player who asked — the room hears the word once by default.
    socket.emit("speak_word", speakPayload(room, t.words[t.wordIdx], { robot: t.chaos === "robot" }));
  });

  /* ---------------- reactions: quick responses + animated emotes ----------------
     NOT a chat system. The client sends ONLY an id; everything broadcast is
     resolved server-side from the catalogs in lib/rules.js, so arbitrary text
     can never transit the wire. Ownership is checked per send (free defaults
     pass, shop emotes require the profile to own them), sends are
     rate-limited per socket, and — by construction — nothing in here reads
     or writes room.turn, hearts, round, or any other game state. */
  socket.on("send_emote", ({ id } = {}) => {
    if (tooFast("send_emote", EMOTE_COOLDOWN_MS)) return socket.emit("emote_denied", { reason: "cooldown" });
    const room = rooms.get(roomCodeRef); if (!room) return;
    const p = playerById(room, socket.id); if (!p) return; // players only (ghosts included); spectators watch
    const prof = p.profileId ? profiles.get(p.profileId) : null;
    const usable = prof ? sanitizeEquippedEmotes((prof.equipped && prof.equipped.emotes) || [...FREE_EMOTE_IDS], prof) : [...FREE_EMOTE_IDS];
    const v = validateEmote({ id }, usable);
    if (!v.ok) return socket.emit("emote_denied", { reason: v.error });
    io.to(room.code).emit("emote", {
      playerId: p.id, name: p.name,
      kind: v.kind, id: v.id,
      text: v.kind === "quick" ? v.text : null,
      emoji: v.emoji, effect: v.effect || null
    });
  });

  /* NOTE: the removed ghost mode's "ghost_power" intent is no longer handled.
     Old clients may still emit it (the hidden ghost bar wiring survives on the
     client for DOM-stability reasons); socket.io silently ignores unregistered
     events, which is byte-identical to the old handler's `!p.ghost` early
     return — p.ghost can never be true since sanitizeSettings drops `ghosts`. */

  /* Host-only: remove a player (or spectator) from the room. */
  socket.on("kick_player", ({ id } = {}) => {
    if (tooFast("kick_player", 400)) return;
    const room = rooms.get(roomCodeRef); if (!room || room.hostId !== socket.id) return;
    if (!id || id === socket.id) return; // host can't kick themself
    const target = room.players.find(pl => pl.id === id);
    if (target) {
      const sock = io.sockets.sockets.get(id);
      sys(room, `🥾 ${target.name} was removed by the host.`, "bad");
      removePlayerNow(room, target);
      if (sock) { sock.emit("kicked"); sock.leave(room.code); }
      return;
    }
    const sIdx = room.spectators.findIndex(s => s.id === id);
    if (sIdx !== -1) {
      const [gone] = room.spectators.splice(sIdx, 1);
      const sock = io.sockets.sockets.get(id);
      sys(room, `🥾 ${gone.name} was removed by the host.`, "bad");
      if (sock) { sock.emit("kicked"); sock.leave(room.code); }
      broadcastRoom(room);
    }
  });

  socket.on("play_again", () => {
    const room = rooms.get(roomCodeRef); if (!room || room.hostId !== socket.id) return;
    clearTimeout(room.lobbyTimer);
    room.running = false;
    // "Run it back" during a Word Rush results show cuts the show short, so
    // its timers have to go with it or the next lobby would be interrupted by
    // the previous match's intermission firing.
    clearRushTimers(room); room.rush = null;
    promoteSpectators(room); // anyone still watching gets seated before the rematch
    broadcastRoom(room);
    io.to(room.code).emit("back_to_lobby");
  });

  /* ---------------- progression: profile / shop / equip / leaderboard / daily ---------------- */
  let myPid = null;

  socket.on("profile_hello", ({ pid, name, avatar, backup } = {}) => {
    if (tooFast("profile_hello", 500)) return;
    pid = guardPid(pid); if (pid === false) return rejectPid();
    const existed = validPid(pid) && profiles.has(pid);
    const prof = getProfile(pid, name, avatar);
    if (!prof) return socket.emit("error_msg", "Could not load your profile.");
    // Settle any period that ended while they were away. Doing it on hello
    // means a player who returns after a fortnight still finds the week they
    // won waiting for them, with no cron job that has to never miss a beat.
    settleRewards(prof);
    // Register this socket against the profile so a rank or reward change can
    // be PUSHED to every tab this player has open — see pushRewardState.
    trackSocket(socket, prof.id);
    // Same browser, fresh server data (deploy wipe, DB loss): the client carries a
    // snapshot of coins/LP/wins/items — restore it, but only into a NEW record.
    if (!existed && backup) { restoreFromBackup(prof, backup); saveProfiles(); }
    const eggs = applyNameEasterEggs(prof, name);
    myPid = prof.id;
    // Any collection milestone reached before this system existed is paid out
    // on the first load rather than being silently skipped.
    const milestones = awardCollectionMilestones(prof);
    if (milestones.length) saveProfiles();
    /* THE RETURN. Both of these are computed before lastPlayed is touched by
       anything in this session, because both are questions about the gap
       between then and now — read them late and the gap is always zero.

       The comeback gift is granted here (idempotent, keyed by day+tier). */
    const comeback = grantComeback(prof);
    socket.emit("profile_data", {
      profile: publicProfile(prof),
      catalog: SHOP,
      economy: economyPayload(),
      quickResponses: QUICK_RESPONSES,
      freeAvatars: FREE_AVATARS,
      daily: dailySummary(prof),
      milestones,
      // A one-time "welcome to the new economy" note, stamped during migration
      // and cleared the moment it's delivered so it shows exactly once.
      econWelcome: prof.econWelcomeChest ? { chest: "golden", gold: prof.coins, multiplier: ECON.GOLD_MIGRATION_MULTIPLIER } : null,
      gauntlet: gauntletSummary(prof),
      comeback
    });
    if (prof.econWelcomeChest) { delete prof.econWelcomeChest; saveProfiles(); }
    if (eggs) socket.emit("easter_egg", { unlocked: eggs });
  });

  function myProfile() { return myPid ? profiles.get(myPid) : null; }

  /* keep the player's live room entry in sync when they equip something mid-lobby */
  function syncRoomCosmetics(prof) {
    const room = rooms.get(roomCodeRef); if (!room) return;
    const p = room.players.find(pl => pl.id === socket.id); if (!p) return;
    p.avatar = allowedAvatar(prof, prof.equipped.avatar);
    p.frame = prof.equipped.frame; p.arrowSkin = prof.equipped.arrow;
    p.background = prof.equipped.background;
    // Prize slots equip through the same socket event, so they have to
    // re-sync here too — otherwise equipping a title mid-lobby shows on your
    // own profile and nowhere else until the next join.
    p.prizes = prizeLook(prof);
    broadcastRoom(room);
  }

  socket.on("shop_buy", ({ itemId, featured } = {}) => {
    if (tooFast("shop_buy", 300)) return;
    const prof = myProfile();
    if (!prof) return socket.emit("shop_result", { ok: false, error: "No profile loaded." });
    const item = ALL_SHOP_ITEMS.find(it => it.id === itemId);
    if (!item) return socket.emit("shop_result", { ok: false, error: "That item does not exist." });
    if (item.type === "emote") return socket.emit("shop_result", { ok: false, error: "Emotes can't be bought — unlock them by playing! (" + ((item.unlock && item.unlock.label) || "keep playing") + ")" });
    // The Featured-tab discount only applies when the client actually bought
    // it FROM the Featured tab (the `featured` flag) — the same item still
    // costs its normal price everywhere else in the shop. The flag alone
    // grants nothing: it only matters if the item is genuinely in
    // ECON.dailyFeaturedDeals() RIGHT NOW, so there is no way to fake a
    // discount by sending the flag on an off-sale item — and this is looked
    // up BEFORE the buyable-pool gate below because a deal is the ONE thing
    // that can make a chest/daily/ultra-exclusive item buyable at all.
    const deal = featured ? ECON.featuredDealFor(item.id) : null;
    // Outside a deal, only "core" (shop + chests) and "shop" (prestige)
    // cosmetics have a purchase path at all. Chest-, daily- and
    // ultra-exclusive items have no price, and secret easter-egg items have
    // no price either — a forged shop_buy for any of them (no deal backing
    // it) is refused with the real acquisition method, never silently
    // granted. (`coins < null` is false and `coins -= null` is a no-op, so
    // without this guard they'd be handed over for zero gold.)
    if (!deal && (!BUYABLE_POOLS.has(item.pool) || typeof item.price !== "number" || item.price < 0))
      return socket.emit("shop_result", { ok: false, error: ECON.acquisitionLabel(item.id) });
    const bucket = prof.owned[OWNED_KEY[item.type]];
    if (bucket.includes(item.id)) return socket.emit("shop_result", { ok: false, error: "You already own that." });
    const price = deal ? deal.price : item.price;
    if (prof.coins < price) return socket.emit("shop_result", { ok: false, error: "Not enough gold yet — play a game, finish the Daily, or open a chest!" });
    prof.coins -= price;
    bucket.push(item.id);
    // instant gratification: equip what you just bought (emotes aren't equipped — they're used)
    if (item.type === "avatar") prof.equipped.avatar = item.id;
    else if (item.type !== "emote") prof.equipped[item.type] = item.key;
    const milestones = awardCollectionMilestones(prof);
    saveProfiles();
    syncRoomCosmetics(prof);
    socket.emit("shop_result", { ok: true, item: { ...item, price }, milestones, profile: publicProfile(prof) });
  });

  /* ============ CHESTS ============
     Everything here is server-authoritative and idempotent:
       · the client can ask to buy or open, never to RECEIVE
       · ownership is checked against the profile, never against the request
       · exactly one chest is consumed per opening, before any reward exists
       · the reward is generated, applied and SAVED before it is transmitted,
         so a refresh, crash or reconnect mid-cinematic can neither duplicate
         nor lose it (the client re-fetches it from openLog on reconnect)
       · every opening carries a client nonce; a retried request replays the
         stored result instead of opening a second chest. */

  function chestNonceKey(nonce) {
    const n = String(nonce || "").slice(0, 64);
    return /^[A-Za-z0-9_-]{4,64}$/.test(n) ? n : null;
  }
  function rememberOpening(prof, entry) {
    if (!Array.isArray(prof.openLog)) prof.openLog = [];
    prof.openLog.push(entry);
    if (prof.openLog.length > ECON.ANTI_FARM.openHistory)
      prof.openLog.splice(0, prof.openLog.length - ECON.ANTI_FARM.openHistory);
  }

  /* ---- the chest prize slot ----
     Titles and badges from the `chest` prize pool. This runs
     ALONGSIDE the ordinary chest result rather than inside it, which is the
     whole point: lib/economy.js never learns that prizes exist, so a prize
     can never pick up a price, never pay out as duplicate gold, and never
     count towards collection completion (ownedCosmeticIds covers the shop
     buckets only — prizes live in their own).

     A duplicate is impossible by construction rather than by luck: the pool
     is filtered to what this profile does NOT already own, so once you have
     them all the slot simply stops paying and no "you won a thing you own"
     screen can ever appear. */
  const PRIZE_DROP_CHANCE = { bronze: 0.02, silver: 0.05, golden: 0.10, daily: 0.08, ultra: 0.20 };
  const CHEST_PRIZE_POOL = CATALOG.PRIZE_COSMETICS.filter(c => c.pool === "chest");

  function rollChestPrize(prof, chestId, rng = Math.random) {
    const chance = PRIZE_DROP_CHANCE[chestId] || 0;
    if (rng() >= chance) return null;
    const chest = ECON.CHESTS[chestId];
    const owned = new Set(prizeOwnedIds(prof));
    // A chest never pays above its own ceiling — an Ultra title out of a
    // Bronze chest would make the tier ladder meaningless.
    const ceiling = ECON.rarityOrder(chest.maxRarity);
    const eligible = CHEST_PRIZE_POOL.filter(c =>
      !owned.has(c.id) && ECON.rarityOrder(c.rarity) <= ceiling);
    if (!eligible.length) return null;
    // Weight by the chest's own rarity odds, restricted to bands that
    // actually have something left in them, so the odds panel and the drop
    // agree even when a player has cleaned out one rarity.
    const bands = {};
    for (const c of eligible) (bands[c.rarity] = bands[c.rarity] || []).push(c);
    let total = 0;
    for (const r of Object.keys(bands)) total += (chest.odds[r] || 0);
    let pick = null;
    if (total > 0) {
      let roll = rng() * total;
      for (const r of Object.keys(bands)) {
        roll -= (chest.odds[r] || 0);
        if (roll <= 0) { pick = bands[r][Math.floor(rng() * bands[r].length)]; break; }
      }
    }
    // Every remaining band sits at 0% in this chest's odds (a Bronze holding
    // only epics left): fall back to a flat pick rather than paying nothing,
    // since the drop chance above already decided the player earned one.
    if (!pick) pick = eligible[Math.floor(rng() * eligible.length)];
    return grantPrize(prof, pick.id)
      ? { kind: "prize", id: pick.id, name: pick.name, type: pick.type, rarity: pick.rarity, prize: true }
      : null;
  }

  /* Roll ONE chest and apply it to the profile. Returns the reward payload.
     The profile is mutated (gold, cosmetics, pity) but NOT saved — the caller
     saves once for the whole batch, then transmits. */
  function rollAndApply(prof, chestId) {
    const owned = new Set(ownedCosmeticIds(prof));
    const result = ECON.openChest(chestId, { owned, pity: prof.pity || {} }, Math.random);
    prof.coins += result.gold;
    prof.pity = result.pity;
    prof.chestStats.opened[chestId] = (prof.chestStats.opened[chestId] || 0) + 1;
    for (const r of result.rewards) {
      if (r.kind === "duplicate") { prof.dupesConverted = (prof.dupesConverted || 0) + 1; continue; }
      if (r.kind !== "cosmetic") continue;
      const bucket = prof.owned[OWNED_KEY[r.type]];
      if (Array.isArray(bucket) && !bucket.includes(r.id)) bucket.push(r.id);
    }
    // Appended last so it reads as the finale of the reveal rather than being
    // buried between two gold slots.
    const prize = rollChestPrize(prof, chestId);
    if (prize) result.rewards.push(prize);
    // …and after it, the duplicate milestone, on the one opening that tips the
    // counter over. It rides the same reveal as a normal cosmetic so the
    // payoff lands where the player is already looking.
    const dupeMilestone = awardDuplicateMilestone(prof);
    if (dupeMilestone) result.rewards.push({ kind: "cosmetic", ...dupeMilestone, duplicate: false, milestone: true });
    return result;
  }

  socket.on("chest_buy", ({ chestId, qty } = {}) => {
    if (tooFast("chest_buy", 300)) return;
    const prof = myProfile();
    if (!prof) return socket.emit("chest_result", { ok: false, error: "No profile loaded." });
    const chest = ECON.CHESTS[chestId];
    if (!chest || !ECON.BUYABLE_CHEST_IDS.includes(chestId))
      return socket.emit("chest_result", { ok: false, error: "That chest isn't for sale — it's earned by playing." });
    const n = Math.floor(Number(qty) || 1);
    if (!(n >= 1 && n <= ECON.MAX_CHEST_PURCHASE_QTY))
      return socket.emit("chest_result", { ok: false, error: `You can buy 1–${ECON.MAX_CHEST_PURCHASE_QTY} chests at a time.` });
    const cost = chest.price * n;
    if (prof.coins < cost)
      return socket.emit("chest_result", { ok: false, error: `Not enough gold — that's 🪙 ${cost.toLocaleString("en-US")}. Play a match or the Daily!` });
    prof.coins -= cost;
    grantChest(prof, chestId, n);
    saveProfiles();
    socket.emit("chest_result", { ok: true, action: "buy", chestId, qty: n, cost, profile: publicProfile(prof) });
  });

  /* ---- OPENING, AND OPENING EVERYTHING ----
     Two shapes, one handler:
       { chestId, count }                  one tier
       { plan: [{chestId, count}, …] }     the whole vault, in ONE request

     The plan form is the entire "open all at once" feature. It used to be N
     separate chest_open round trips fired back to back from the client, which
     broke in two ways at once: the 200ms flood guard below silently DROPPED
     every request after the first (no reply at all, so the client sat waiting
     for a response that was never coming and never drew the cinematic), and
     `pendingOpening` — a single slot — was overwritten by each request, so the
     refresh that the player inevitably reached for surfaced only the last
     tier's rewards. Everything was correctly BANKED throughout; it was the
     showing that was lost. One request rolls the whole salvo, answers once,
     and parks one pendingOpening covering all of it. */
  socket.on("chest_open", ({ chestId, count, plan, nonce } = {}) => {
    const key = chestNonceKey(nonce);
    // A dropped request is worse than a slow one here: the client blocks on the
    // reply, so silence strands the cinematic. Say no out loud instead, and let
    // the client re-send the same (idempotent) nonce a moment later.
    if (tooFast("chest_open", 200))
      return socket.emit("chest_opened", { ok: false, throttled: true, nonce: key, error: "One chest at a time — try again." });
    const prof = myProfile();
    if (!prof) return socket.emit("chest_opened", { ok: false, error: "No profile loaded." });

    /* Normalise both shapes into one list of [chestId, count]. Entries for the
       same tier are merged so a malformed plan cannot walk past the per-tier
       cap by naming a tier twice. */
    // Sliced before it is walked: there are only CHEST_IDS.length tiers, so a
    // plan longer than a couple of passes over them is a payload, not a vault.
    const raw = Array.isArray(plan) && plan.length
      ? plan.slice(0, ECON.CHEST_IDS.length * 2)
            .map(e => (Array.isArray(e) ? { chestId: e[0], count: e[1] } : (e || {})))
      : [{ chestId, count }];
    const isSalvo = Array.isArray(plan) && plan.length > 0;
    const wanted = new Map();
    for (const e of raw) {
      const id = e && e.chestId;
      if (!ECON.CHESTS[id]) return socket.emit("chest_opened", { ok: false, error: "Unknown chest." });
      const c = Math.max(1, Math.min(ECON.MAX_CHEST_OPEN_BATCH, Math.floor(Number(e.count) || 1)));
      wanted.set(id, Math.min(ECON.MAX_CHEST_OPEN_BATCH, (wanted.get(id) || 0) + c));
    }

    // Retry / reconnect: an opening we already performed replays verbatim.
    if (key) {
      const prior = (prof.openLog || []).find(o => o.nonce === key);
      if (prior) return socket.emit("chest_opened", { ok: true, replay: true, ...prior.payload, profile: publicProfile(prof) });
    }

    /* What the player actually holds, capped by the salvo ceiling. Richest
       tier first, so a vault that overflows the cap spends it on the chests
       worth opening rather than on ten bronzes. */
    const order = [...wanted.keys()].sort((a, b) => (ECON.CHESTS[b].tier || 0) - (ECON.CHESTS[a].tier || 0));
    const todo = [];
    let budget = ECON.MAX_CHEST_OPEN_SALVO;
    for (const id of order) {
      const n = Math.min(wanted.get(id), chestCount(prof, id), budget);
      if (n > 0) { todo.push([id, n]); budget -= n; }
    }
    if (!todo.length) return socket.emit("chest_opened", { ok: false, error: "You don't have that chest." });

    // 1. consume, 2. roll, 3. apply — in that order, so a crash between them
    //    can only ever cost the server a roll, never the player a chest.
    const openings = [];
    for (const [id, n] of todo) {
      prof.chests[id] = chestCount(prof, id) - n;
      for (let i = 0; i < n; i++) {
        const res = rollAndApply(prof, id);
        openings.push({
          openId: "o_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 10),
          chestId: id, gold: res.gold, rewards: res.rewards,
          guarantees: res.guaranteesApplied, collectionComplete: res.collectionComplete
        });
      }
    }
    // The run's headline tier is the best chest in it: opening an Ultra
    // alongside four Bronzes is an Ultra event, and the client dresses the
    // stage from this.
    const topId = todo[0][0];
    const n = openings.length;
    const milestones = awardCollectionMilestones(prof);
    const payload = {
      action: "open", chestId: topId, opened: n, openings, milestones,
      salvo: isSalvo, plan: todo.map(([id, c]) => ({ chestId: id, count: c })),
      pityStatus: ECON.pityStatus(prof.pity), chestInfo: ECON.chestInfo(topId)
    };
    // 4. BANK IT BEFORE THE CINEMATIC. Gold, cosmetics and pity are already
    //    committed to the authoritative profile — and a save is issued — before
    //    the client is told anything, so the animation is pure presentation.
    //    Closing the tab mid-burst loses nothing; reconnecting replays it.
    if (key) rememberOpening(prof, { nonce: key, at: Date.now(), payload });
    // pendingOpening is the same reward, kept around until the client
    // acknowledges having shown it (chest_ack below). A refresh or dropped
    // connection mid-cinematic finds it on the next profile_data and the
    // client jumps straight to the reward summary — no re-roll, no replay
    // of the buildup, and nothing is ever granted twice.
    prof.pendingOpening = key ? { nonce: key, chestId: topId, openings } : null;
    flushProfiles();
    socket.emit("chest_opened", { ok: true, ...payload, profile: publicProfile(prof) });
  });

  // The client calls this once it has actually shown the player a pending
  // opening (either live or via the refresh-recovery summary screen) — it
  // only clears the flag, never the reward, which was already banked above.
  socket.on("chest_ack", ({ nonce } = {}) => {
    const prof = myProfile();
    if (!prof || !prof.pendingOpening) return;
    if (nonce && prof.pendingOpening.nonce !== nonce) return;
    prof.pendingOpening = null;
    saveProfiles();
  });

  /* Static economy data for the shop: chest tables, odds, prices, duplicate
     values, acquisition labels. This is the SAME data the server rolls
     against — there is no second, prettier table shown to players. */
  socket.on("economy_get", () => {
    if (tooFast("economy_get", 1000)) return;
    socket.emit("economy_data", economyPayload());
  });

  socket.on("equip", ({ type, value } = {}) => {
    if (tooFast("equip", 150)) return;
    const prof = myProfile(); if (!prof) return;
    if (type === "avatar") {
      // Normalise first (an old client may still send an emoji), then let
      // ownsAvatar decide. Only the resolved CATALOG ID is ever persisted —
      // whatever string the client actually sent is discarded.
      const id = AVATARS_LIB.resolveAvatarId(value);
      if (!ownsAvatar(prof, id)) return;
      prof.equipped.avatar = id;
    } else if (type === "frame" || type === "bomb" || type === "arrow" || type === "background") {
      if (!ownsKey(prof, type, value)) return;
      prof.equipped[type] = value;
    } else if (CATALOG.PRIZE_TYPES.includes(type)) {
      /* Prize slots: title, badge, fuse, trail, boom, victory,
         entrance, announcer. Ownership is checked against the profile's own
         prize inventory, so a client that invents a key gets nothing — the
         same rule the shop cosmetics have always had. */
      if (typeof value !== "string" || !ownsPrizeKey(prof, type, value)) return;
      prof.equipped[type] = value;
    } else if (type === "emotes") {
      // value = the whole desired loadout (array of ids). Sanitized hard:
      // known + unlocked + deduped + capped at MAX_EQUIPPED_EMOTES.
      prof.equipped.emotes = sanitizeEquippedEmotes(value, prof);
    } else return;
    saveProfiles();
    syncRoomCosmetics(prof);
    socket.emit("profile_update", { profile: publicProfile(prof) });
  });

  /* ERASURE — Settings → "Delete my data". The privacy policy at /privacy
     promises this, so it has to actually work.

     Authorisation is the same rule as everything else on this socket: it can
     only ever delete the profile THIS socket announced as its own via
     profile_hello. There is no pid parameter, deliberately — a handler that
     took one would let any client erase any account whose id it could guess.

     The client clears its own localStorage and reloads on `data_deleted`, so
     the next thing that happens is a brand-new profile with a brand-new id.
     Leaving the room first means the other players see a normal departure
     rather than a seat belonging to a profile that no longer exists. */
  socket.on("delete_my_data", () => {
    if (tooFast("delete_my_data", 3000)) return;
    const prof = myProfile();
    if (!prof) return socket.emit("data_deleted", { ok: false, error: "No profile loaded." });
    const pid = prof.id;
    const room = rooms.get(roomCodeRef);
    if (room) {
      const seat = room.players.find(pl => pl.id === socket.id);
      if (seat) removePlayerNow(room, seat);
      socket.leave(room.code);
      roomCodeRef = null;
    }
    untrackSocket(socket);
    forgetProfile(pid);
    myPid = null;
    socket.emit("data_deleted", { ok: true });
  });

  /* The header rank pill. Full ranking (not just the top 50), from the SAME
     board the Leaderboard page and Reward Drops read, so the badge can never
     say #3 while another screen says something else. Ships the daily and
     weekly ranks too — the pill's tooltip shows all three, which is what makes
     it obvious that they are different boards. */
  socket.on("my_rank_get", () => {
    if (tooFast("my_rank_get", 1200)) return;
    const me = myPid ? profiles.get(myPid) : null;
    if (!leaderboardEligible(me)) return socket.emit("my_rank", { rank: 0, daily: 0, weekly: 0 });
    const ids = periodIds();
    socket.emit("my_rank", {
      rank: RANK.rankOf(lpBoard(), me.id),
      daily: RANK.rankOf(rankedBoard("daily", ids.daily), me.id),
      weekly: RANK.rankOf(rankedBoard("weekly", ids.weekly), me.id),
      pending: LEDGER.pendingCount(me),
      generation: boardGeneration
    });
  });

  /* All-time board: EVERY profile that has ever finished a game (lifetime
     memory, not "who's online right now" — see lpBoard()/leaderboardEligible).
     `you` carries your TRUE rank computed against the full board, not just
     whatever fit in the top-50 slice, so a #137 player still finds out
     they're #137 instead of silently vanishing. */
  /* `scope` selects which of the THREE boards to send — all-time, today's, or
     this week's. All three come out of rankedBoard(), the same function Reward
     Drops uses, so "what rank am I" has exactly one answer on this server no
     matter which screen is asking. An unknown scope falls back to all-time
     rather than erroring, because an old client must keep working. */
  socket.on("leaderboard_get", ({ scope } = {}) => {
    const wanted = RANK.SCOPES.includes(scope) ? scope : "alltime";
    /* Throttled PER SCOPE. A single shared bucket would silently swallow the
       second request whenever a player flicked between the All-time, Daily and
       Weekly tabs, leaving the page showing the previous board's rows under the
       new board's heading — which is precisely the class of "the two screens
       disagree" bug this rebuild exists to remove. */
    if (tooFast("leaderboard_get:" + wanted, 500)) return;
    const ids = periodIds();
    const periodId = wanted === "alltime" ? null : ids[wanted];
    const board = rankedBoard(wanted, periodId);
    const me = myPid ? profiles.get(myPid) : null;
    const mine = RANK.rowOf(board, myPid);
    const dress = r => {
      const p = profiles.get(r.profileId);
      return {
        rank: r.rank, name: r.name,
        avatar: p ? boardAvatar(p) : DEFAULT_AVATAR,
        frame: r.frame || "none", title: r.title || "none",
        badge: (p && p.equipped && p.equipped.badge) || "none",
        lp: r.lp, score: r.score, wins: r.wins,
        gamesPlayed: r.games, bestStreak: r.bestStreak || 0,
        you: r.profileId === myPid
      };
    };
    socket.emit("leaderboard_data", {
      scope: wanted, periodId,
      periodLabel: wanted === "alltime" ? "All time" : PERIOD.periodLabel(wanted, periodId),
      settlesInMs: wanted === "alltime" ? null : PERIOD.msToSettlement(wanted),
      entrants: board.length,
      generation: boardGeneration,
      rows: board.slice(0, 50).map(dress),
      // Your TRUE rank against the FULL board, not just whatever fit in the
      // top-50 slice — a #137 player still finds out they are #137.
      you: mine ? dress(mine) : null,
      // Why you are not on this board, when you are not. The page used to just
      // show nothing, which is how a #3 player concluded the game was broken.
      youMissing: mine ? null : missingReason(me, wanted, periodId)
    });
  });

  /* ---------------- reward drops ----------------
     The client may ask what it has waiting and may ask to claim ONE named
     grant. It may never assert a rank, a period, a tier or a value: every
     number below is computed here, from LP this server granted, against a
     board this server ranked. */
  socket.on("rewards_get", () => {
    if (tooFast("rewards_get", 400)) return;
    const me = myPid ? profiles.get(myPid) : null;
    if (!me) return socket.emit("rewards_data", null);
    settleRewards(me);
    socket.emit("rewards_data", rewardsPayload(me));
  });

  socket.on("rewards_claim", ({ id } = {}) => {
    if (tooFast("rewards_claim", 200)) return;
    const me = myPid ? profiles.get(myPid) : null;
    if (!me) return socket.emit("rewards_result", { ok: false, error: "No profile loaded." });
    settleRewards(me);
    /* claim() flips the status and hands back the contents FROZEN AT MINT
       TIME, with no I/O in between — so a second tab arriving in the same tick
       observes `claimed` and is refused. The browser's `id` is the only thing
       it contributed, and it is validated against this profile's own ledger. */
    const r = LEDGER.claim(me, typeof id === "string" ? id : "", { now: Date.now() });
    if (!r.ok) return socket.emit("rewards_result", {
      ok: false, error: r.error, alreadyClaimed: !!r.alreadyClaimed,
      ...rewardsPayload(me), profile: publicProfile(me)
    });
    const applied = payGrants(me, [r.grant]);
    saveProfiles();
    pushRewardState(me);
    socket.emit("rewards_result", {
      ok: true, claimed: [LEDGER.publicGrant(r.grant)], totals: applied,
      ...rewardsPayload(me), profile: publicProfile(me)
    });
  });

  socket.on("rewards_claim_all", () => {
    if (tooFast("rewards_claim_all", 500)) return;
    const me = myPid ? profiles.get(myPid) : null;
    if (!me) return socket.emit("rewards_result", { ok: false, error: "No profile loaded." });
    settleRewards(me);
    const r = LEDGER.claimAll(me, { now: Date.now() });
    if (!r.ok) return socket.emit("rewards_result", {
      ok: false, error: "Nothing to claim.", ...rewardsPayload(me), profile: publicProfile(me)
    });
    const applied = payGrants(me, r.claimed);
    saveProfiles();
    pushRewardState(me);
    socket.emit("rewards_result", {
      ok: true, claimed: r.claimed.map(LEDGER.publicGrant), totals: applied,
      ...rewardsPayload(me), profile: publicProfile(me)
    });
  });

  socket.on("daily_leaderboard_get", () => {
    if (tooFast("daily_leaderboard_get", 800)) return;
    const today = todayKey();
    // everyone who completed TODAY's challenge, ranked: most correct, then fastest time as tie-breaker
    const board = [...profiles.values()]
      .filter(p => p.daily && p.daily.lastDate === today && (p.daily.todayCorrect || 0) > 0)
      .sort((a, b) => (b.daily.todayCorrect - a.daily.todayCorrect) ||
        ((a.daily.todayMs == null ? Infinity : a.daily.todayMs) - (b.daily.todayMs == null ? Infinity : b.daily.todayMs)));
    const rows = board
      .slice(0, 50)
      .map(p => ({ id: p.id, name: p.name, avatar: boardAvatar(p), frame: p.equipped.frame,
        // Same worn cosmetics the ranked boards ship, so a title earned on the
        // weekly ladder shows up on the daily challenge board too — one player,
        // one look, on every list that prints their name.
        title: p.equipped.title || "none",
        badge: p.equipped.badge || "none",
        correct: p.daily.todayCorrect, ms: p.daily.todayMs, streak: p.daily.streak || 0 }));
    const myRank = leaderboardRank(board, myPid);
    const me = myRank > 0 ? board[myRank - 1] : null;
    const you = me ? {
      rank: myRank, name: me.name, avatar: boardAvatar(me), frame: me.equipped.frame,
      title: me.equipped.title || "none",
      badge: me.equipped.badge || "none",
      correct: me.daily.todayCorrect, ms: me.daily.todayMs, streak: me.daily.streak || 0
    } : null;
    socket.emit("daily_leaderboard_data", {
      date: today,
      total: dailyWords(today).length, // how many words today's daily actually has
      rows: rows.map(({ id, ...r }, i) => ({ ...r, rank: i + 1, you: id === myPid })),
      you
    });
  });

  socket.on("daily_get", () => {
    const prof = myProfile();
    socket.emit("daily_data", dailySummary(prof));
  });

  /* ============ DAILY CHALLENGE — served one word at a time ============
     The old flow shipped all 7 words to the client upfront and trusted a
     client-supplied activeMs for the leaderboard tie-break — a perfect run
     in 0.1s was a copy-paste away. Now:
       · the client only ever holds the CURRENT word (needed for TTS),
       · every answer is graded server-side,
       · every word is timed server-side (Date.now() deltas, per-word cap),
       · the next word is only released after the current one is answered.
     Resume is simpler too — the server already knows which word you're on. */

  function issueDailyWord(prof, words, { fresh = false } = {}) {
    const prog = prof.daily.progress;
    const idx = prog.results.length;
    // Per-word clock starts when the word is ISSUED. A fresh run gets a grace
    // window for the client's 3-2-1 countdown so word 1 isn't taxed ~2.5s.
    prog.wordAt = Date.now() + (fresh ? 2600 : 0);
    saveProfiles();
    socket.emit("daily_word", {
      date: prog.date, index: idx, total: words.length,
      word: words[idx], say: VOICE.say(words[idx]), fresh,
      dots: prog.results.map(r => !!r.correct) // lets a resumed client repaint its progress dots
    });
  }

  function finishDaily(prof, words) {
    const today = todayKey();
    const prog = prof.daily.progress;
    const results = words.map((w, i) => {
      const r = (prog.results || [])[i] || { guess: "", correct: false };
      return { word: w, guess: r.guess, correct: !!r.correct };
    });
    const correct = results.filter(r => r.correct).length;
    const perfect = correct === words.length;
    // Tie-break time is entirely server-measured: the sum of capped per-word
    // deltas, additionally capped by wall clock and a 1-hour sanity ceiling.
    const wallMs = prof.daily.startedAt ? Math.max(0, Date.now() - prof.daily.startedAt) : null;
    let elapsedMs = Math.max(0, Math.min(Number(prog.activeMs) || 0, 36e5));
    if (wallMs != null) elapsedMs = Math.min(elapsedMs, wallMs);
    prof.daily.streak = nextStreak(prof.daily.streak, prof.daily.lastDate, correct);
    const streakCoins = Math.min(prof.daily.streak, GOLD.dailyStreakCap) * GOLD.dailyStreakStep;
    const coins = correct * GOLD.dailyPerCorrect + (perfect ? GOLD.dailyPerfectBonus : 0) + streakCoins;
    const lp = perfect ? DAILY_PERFECT_LP : (correct >= 4 ? DAILY_GOOD_LP : 0);
    /* ---- Daily Chest ----
       Awarded IMMEDIATELY on a valid completion (the same 4-of-7 bar that keeps
       a streak alive), exactly once per calendar day, keyed on the date so a
       double-submitted final answer or a reconnect mid-result can't mint two.
       Streak milestones (3/7/14/30) pay an EXTRA chest on top, and repeat every
       30 days — a missed day costs the streak, never anything already earned. */
    const chestsAwarded = [];
    const earnedDaily = correct >= ECON.DAILY_CHEST_MIN_CORRECT;
    if (earnedDaily && claimOnce(prof, "daily:" + today)) {
      grantChest(prof, "daily", 1);
      chestsAwarded.push({ chest: "daily", reason: "Daily Challenge complete" });
      const streakMark = prof.daily.streak > 30 ? ((prof.daily.streak - 1) % 30) + 1 : prof.daily.streak;
      for (const m of ECON.DAILY_STREAK_MILESTONES) {
        if (streakMark !== m.streak) continue;
        if (!claimOnce(prof, `streak:${today}:${m.streak}`)) continue;
        grantChest(prof, m.chest, 1);
        chestsAwarded.push({ chest: m.chest, reason: `🔥 ${prof.daily.streak}-day streak milestone` });
      }
    }
    prof.daily.lastDate = today;
    prof.daily.progress = null; // run finished — clear the mid-run save
    prof.daily.total = (prof.daily.total || 0) + 1;
    prof.daily.todayCorrect = correct;
    prof.daily.todayMs = elapsedMs;
    // track personal best (more correct wins; on a tie, faster time wins)
    const better = correct > (prof.daily.bestCorrect || 0) ||
      (correct === (prof.daily.bestCorrect || 0) && elapsedMs != null &&
       (prof.daily.bestMs == null || elapsedMs < prof.daily.bestMs));
    if (better) { prof.daily.bestCorrect = correct; prof.daily.bestMs = elapsedMs; prof.daily.bestDate = today; }
    prof.totalCorrect = (prof.totalCorrect || 0) + correct;
    prof.coins += coins; prof.lp += lp;
    prof.goldEarned = (prof.goldEarned || 0) + coins;
    if (perfect) prof.feats.dailyPerfects = (prof.feats.dailyPerfects || 0) + 1;
    // The Daily counts toward the competitive seasons too — same LP, same
    // ledger, so the boards and the profile can never disagree about a run.
    RANK.accrue(prof, { lp, win: false, correct, games: 1 }, periodIds(), Date.now());
    prof.daily.startedAt = 0;
    prof.lastPlayed = Date.now();
    invalidateBoards();
    settleRewards(prof);
    saveProfiles();
    pushRewardState(prof);
    socket.emit("daily_result", {
      date: today, correct, outOf: words.length, perfect, coins, lp, streakCoins,
      streak: prof.daily.streak, elapsedMs, results,
      chests: chestsAwarded,
      chestInfo: chestsAwarded.length ? ECON.chestInfo(chestsAwarded[0].chest) : null,
      chestMinCorrect: ECON.DAILY_CHEST_MIN_CORRECT,
      /* THE KEY TURNING AND THE DOOR OPENING, IN ONE MESSAGE.
         Finishing the Daily is the exact instant the Gauntlet unlocks, and
         the Gauntlet is a section of the screen the player is looking at
         right now — so its summary rides along with the result rather than
         waiting on a gauntlet_get round trip. Without this the mode appears
         a beat late, under a result the player has already started reading,
         which is the one moment it must not do that. */
      gauntlet: gauntletSummary(prof),
      profile: publicProfile(prof)
    });
  }

  socket.on("daily_start", () => {
    if (tooFast("daily_start", 1000)) return;
    const prof = myProfile();
    if (!prof) return socket.emit("error_msg", "No profile loaded.");
    const today = todayKey();
    if (prof.daily.lastDate === today) return socket.emit("daily_data", dailySummary(prof));
    const words = dailyWords(today);
    let prog = prof.daily.progress;
    // Migrate a pre-hardening save ({answers:[strings]}) into the graded shape once.
    if (prog && prog.date === today && Array.isArray(prog.answers) && !Array.isArray(prog.results)) {
      prog.results = prog.answers.slice(0, words.length).map((g, i) => {
        const guess = normalizeAnswer(g).slice(0, 64);
        return { guess, correct: answerMatches(guess, words[i]) };
      });
      delete prog.answers;
      prog.activeMs = Math.max(0, Math.min(Number(prog.activeMs) || 0, 36e5));
    }
    // Resume a saved run from earlier today instead of restarting from zero.
    if (prof.daily.startedDate === today && prog && prog.date === today && Array.isArray(prog.results)) {
      if (prog.results.length >= words.length) return finishDaily(prof, words); // answered everything, result never landed
      return issueDailyWord(prof, words, { fresh: false });
    }
    prof.daily.startedDate = today; prof.daily.startedAt = Date.now();
    prof.daily.progress = { date: today, results: [], activeMs: 0, wordAt: 0 };
    issueDailyWord(prof, words, { fresh: true });
  });

  /* One answer per event. The server grades it, banks the server-measured
     time for that word, then either releases the next word or finalizes. */
  socket.on("daily_answer", ({ guess } = {}) => {
    if (tooFast("daily_answer", 250)) return;
    const prof = myProfile();
    if (!prof) return socket.emit("error_msg", "No profile loaded.");
    const today = todayKey();
    if (prof.daily.lastDate === today) return socket.emit("daily_data", dailySummary(prof));
    if (prof.daily.startedDate !== today) return socket.emit("error_msg", "Start today's challenge first.");
    const prog = prof.daily.progress;
    if (!prog || prog.date !== today || !Array.isArray(prog.results)) return socket.emit("error_msg", "Start today's challenge first.");
    const words = dailyWords(today);
    const idx = prog.results.length;
    if (idx >= words.length) return finishDaily(prof, words);
    prog.activeMs = (prog.activeMs || 0) + perWordMs(Date.now(), prog.wordAt);
    prog.wordAt = 0;
    const g = normalizeAnswer(guess).slice(0, 64);
    prog.results.push({ guess: g, correct: answerMatches(g, words[idx]) });
    if (prog.results.length >= words.length) return finishDaily(prof, words);
    issueDailyWord(prof, words, { fresh: false });
  });

  /* ============ THE GAUNTLET — the solo mode the Daily unlocks ============
     Same hardening as the Daily, for the same reason: this mode writes to a
     personal-best record and pays real gold, so every fact about a run is
     the server's. The client holds exactly one thing — the word currently
     being spoken — and it is checked against the real answer the moment it
     comes back.

     THE CLOCK. Each word is stamped when ISSUED and a server timer is armed
     for exactly the allowance lib/gauntlet.js gives it. Two things can end a
     word: an answer arriving (graded, and rejected as a timeout if it took
     too long by the server's own measurement) or that timer firing. The
     timer is stamped with the word's token and re-checks it before doing
     anything, so a timer left over from an abandoned run can never reach
     into a live one — the failure mode the arena's ticker exists to prevent,
     solved here the same way. */

  let gauntletTimer = null;
  function clearGauntletTimer() { clearTimeout(gauntletTimer); gauntletTimer = null; }

  /** Issue the next word, arm its clock, and tell the client to speak it. */
  function issueGauntletWord(prof, { resume = false } = {}) {
    const g = prof.gauntlet, run = g.run;
    if (!run || run.over || run.awaitingChoice) return;
    const floor = GAUNTLET.floorOf(run.depth);
    /* RESUMING re-issues the word that was in flight, with a fresh clock —
       it never rolls a new one. Rolling a new word would make dropping the
       connection a free skip past anything you did not like the look of,
       which is the one thing that would make a personal-best record
       meaningless. Handing back the same word costs a cheat nothing it
       could not get by simply guessing, while a real player on a train
       keeps the run they were having. */
    let pick = null;
    if (resume && run.current && run.current.word) {
      pick = { word: run.current.word, score: run.current.score };
    } else {
      const used = new Set((run.words || []).map(w => w.word));
      pick = GAUNTLET.pickForFloor(gauntletPool(), floor, { used });
    }
    if (!pick) { // the bank is exhausted — end honestly rather than hang
      return finishGauntlet(prof, { reason: "out-of-words" });
    }
    const ms = GAUNTLET.msForWord(floor, pick.word);
    const token = (run.token || 0) + 1;
    run.token = token;
    run.current = { word: pick.word, score: pick.score, ms };
    run.wordAt = Date.now();
    saveProfiles();
    socket.emit("gauntlet_word", {
      index: run.depth, floor, word: pick.word, say: VOICE.say(pick.word), ms,
      length: pick.word.length,
      state: gauntletState(prof)
    });
    clearGauntletTimer();
    // +400ms of grace over the published allowance: the clock the player is
    // racing is the one drawn on their screen, and a network round trip must
    // never be the thing that kills a run. The server still refuses anything
    // past the real allowance in resolveGauntletAnswer — this only decides
    // when the server gives up waiting.
    gauntletTimer = setTimeout(() => {
      const cur = prof.gauntlet.run;
      if (!cur || cur.over || cur.token !== token) return;   // stale timer, ignore
      resolveGauntletAnswer(prof, null, { timedOut: true });
    }, ms + 400);
  }

  /* Grade one answer (or a timeout) and advance the run. The single place a
     Gauntlet word is ever resolved, so the pot, the lives and the records
     cannot be moved from anywhere else. */
  function resolveGauntletAnswer(prof, guess, { timedOut = false } = {}) {
    const g = prof.gauntlet, run = g.run;
    if (!run || run.over || run.awaitingChoice || !run.current) return;
    clearGauntletTimer();
    const cur = run.current;
    const took = Math.max(0, Date.now() - (run.wordAt || Date.now()));
    // Late is wrong, however correct the letters were. Measured here, from
    // the server's own issue stamp — a client that lies about its clock is
    // lying to a number nobody reads.
    const late = took > cur.ms;
    const ok = !timedOut && !late && answerMatches(String(guess == null ? "" : guess), cur.word);
    const before = { pot: run.pot, lives: run.lives };
    const res = GAUNTLET.applyAnswer(run, { ok, word: cur.word, difficulty: cur.score, ms: took });
    saveProfiles();
    socket.emit("gauntlet_graded", {
      ok, word: cur.word, guess: normalizeAnswer(guess).slice(0, 64),
      timedOut: timedOut || late,
      meaning: ok ? null : (meaningFor(cur.word) || null),  // the free comedy/education beat after a miss
      gain: res.gain || 0, heat: res.heat || 1,
      lostLife: run.lives < before.lives,
      floorEnd: !!res.floorEnd,
      prompt: res.floorEnd ? GAUNTLET.bankPrompt(run.pot, GAUNTLET.floorOf(run.depth)) : null,
      state: gauntletState(prof)
    });
    if (run.over) return finishGauntlet(prof, {});
    if (!run.awaitingChoice) issueGauntletWord(prof);
  }

  /* End of run: pay out, update records, and say what it was worth.

     The gold is capped by the visible daily budget and the payout says so
     explicitly when the cap bites — a budget that silently stops paying is
     the thing this codebase's anti-farm comments are all written against. */
  function finishGauntlet(prof, { reason = "" } = {}) {
    clearGauntletTimer();
    const g = gauntletDay(prof);
    const run = g.run;
    if (!run) return;
    if (!run.over) { GAUNTLET.retire(run); }
    const sum = GAUNTLET.summarize(run);

    const isBest = sum.depth > (g.bestDepth || 0);
    const gold = GAUNTLET.payableGold(sum.banked, g.todayGold || 0);
    const wanted = GAUNTLET.goldFor(sum.banked);
    const capped = wanted - gold;

    if (gold > 0) {
      prof.coins += gold;
      prof.goldEarned = (prof.goldEarned || 0) + gold;
      g.todayGold = (g.todayGold || 0) + gold;
    }

    /* CHESTS ARE THE PAYOUT. The gold above is the consolation; this is the
       thing the player came back for. lib/gauntlet.js owns which rungs of
       the ladder a run earned (chestsFor) and every rung is spent through
       claimOnce on a per-day key, so:
         · a second run cannot re-earn a rung the first one took,
         · a double-fired game over cannot mint two of anything,
         · and the whole ladder resets with the Daily that unlocks it.
       No rung can be bought, waited out, or farmed by repetition. */
    const chests = [];
    for (const award of GAUNTLET.chestsFor(sum, { isBest })) {
      if (g.chestKeys.includes(award.key)) continue;   // already taken today
      g.chestKeys.push(award.key);
      grantChest(prof, award.chest, 1);
      chests.push({ key: award.key, chest: award.chest, reason: award.reason,
                    info: chestBrief(award.chest) });
    }

    if (isBest) { g.bestDepth = sum.depth; g.bestScore = Math.max(g.bestScore || 0, sum.banked); g.bestAt = Date.now(); }
    else if (sum.banked > (g.bestScore || 0)) g.bestScore = sum.banked;
    g.runs = (g.runs || 0) + 1;
    g.todayRuns = (g.todayRuns || 0) + 1;
    g.totalDepth = (g.totalDepth || 0) + sum.depth;
    prof.totalCorrect = (prof.totalCorrect || 0) + sum.correct;
    prof.lastPlayed = Date.now();
    // The shape of the run — banked or wiped, how far it was pushed, how deep
    // it got with nothing wrong — is what the Gauntlet achievements read.
    foldGauntletFeats(prof, sum);

    const payload = {
      ...sum,
      gold, capped: capped > 0 ? capped : 0,
      goldLeft: Math.max(0, GAUNTLET.GOLD_DAILY_CAP - (g.todayGold || 0)),
      goldCap: GAUNTLET.GOLD_DAILY_CAP,
      isBest, prevBest: isBest ? (g.bestDepth === sum.depth ? null : g.bestDepth) : g.bestDepth,
      chests,
      chestInfo: chests.length ? ECON.chestInfo(chests[0].chest) : null,
      chestLadder: gauntletLadder(prof),
      ending: GAUNTLET.endingLine(sum, { isBest }),
      reason
    };
    g.lastRun = { depth: sum.depth, banked: sum.banked, gold, at: Date.now(), isBest, rank: sum.rank };
    g.run = null;
    settleRewards(prof);
    saveProfiles();
    pushRewardState(prof);
    socket.emit("gauntlet_over", { ...payload, profile: publicProfile(prof), summary: gauntletSummary(prof) });
  }

  /* ---------------- the comeback card ---------------- */

  /* Dismissing the welcome-back card. The gift itself was already banked at
     hello — this only clears the card, so closing it can never cost anybody
     anything they were given. */
  socket.on("comeback_seen", () => {
    const prof = myProfile();
    if (!prof || !prof.comeback) return;
    prof.comeback = null;
    saveProfiles();
    socket.emit("profile_update", publicProfile(prof));
  });

  /* Spend a streak freeze. The player chooses the moment; the server checks
     they hold one and that there is actually a lapsed streak to restore. */
  socket.on("freeze_use", () => {
    if (tooFast("freeze_use", 600)) return;
    const prof = myProfile();
    if (!prof) return;
    if ((prof.freeze || 0) <= 0) return socket.emit("error_msg", "No streak freeze to use.");
    const restore = prof.frozenStreak || 0;
    if (restore <= 0) return socket.emit("error_msg", "There's no streak to bring back.");
    if ((prof.daily.streak || 0) >= restore) {
      return socket.emit("error_msg", "Your streak is already longer than that!");
    }
    /* Refused once today's Daily is already done, and this is a correctness
       guard rather than a rule about fairness. The restore below re-anchors
       `lastDate` to YESTERDAY so today's run continues the streak — but if
       today's run has already been banked, moving that date backwards would
       make today's Daily playable a second time, paying its gold twice.
       Using the freeze before you play is also simply what it is for. */
    if (prof.daily.lastDate === todayKey()) {
      return socket.emit("error_msg", "You've already played today — use the freeze before tomorrow's Daily.");
    }
    prof.freeze -= 1;
    prof.daily.streak = restore;
    /* Anchor it to YESTERDAY so today's Daily continues it rather than
       resetting it. nextStreak() reads lastDate === yesterday as "the streak
       is alive"; without this the restored number would be wiped by the very
       run the player used the freeze to protect. */
    prof.daily.lastDate = yesterdayKey();
    prof.frozenStreak = 0;
    saveProfiles();
    socket.emit("freeze_used", { streak: restore, profile: publicProfile(prof), daily: dailySummary(prof) });
  });

  socket.on("gauntlet_get", () => {
    const prof = myProfile();
    socket.emit("gauntlet_data", { ...gauntletSummary(prof), state: prof ? gauntletState(prof) : null });
  });

  socket.on("gauntlet_start", () => {
    if (tooFast("gauntlet_start", 1000)) return;
    const prof = myProfile();
    if (!prof) return socket.emit("error_msg", "No profile loaded.");
    if (!gauntletUnlocked(prof)) {
      return socket.emit("error_msg", "Finish today's Daily Challenge to open the Gauntlet.");
    }
    const g = gauntletDay(prof);
    // A run already in flight is RESUMED, never restarted. Restarting would
    // hand a player a free escape from a bad run — and quietly delete a pot
    // they were still holding.
    if (g.run && !g.run.over) {
      if (g.run.awaitingChoice) {
        socket.emit("gauntlet_choice", {
          prompt: GAUNTLET.bankPrompt(g.run.pot, GAUNTLET.floorOf(g.run.depth)), state: gauntletState(prof)
        });
        return;
      }
      return issueGauntletWord(prof, { resume: true });
    }
    g.run = GAUNTLET.newRun({ startedAt: Date.now() });
    socket.emit("gauntlet_begin", { state: gauntletState(prof), summary: gauntletSummary(prof) });
    issueGauntletWord(prof);
  });

  socket.on("gauntlet_answer", ({ guess } = {}) => {
    if (tooFast("gauntlet_answer", 120)) return;
    const prof = myProfile();
    if (!prof || !prof.gauntlet.run) return;
    resolveGauntletAnswer(prof, guess, {});
  });

  /* The floor decision. This is the mode's whole design, so it is the one
     handler that refuses to guess: an unrecognised choice is ignored rather
     than defaulted, because defaulting it either steals a pot or hands one
     over, and both are worse than doing nothing. */
  socket.on("gauntlet_choose", ({ choice } = {}) => {
    if (tooFast("gauntlet_choose", 200)) return;
    const prof = myProfile();
    const run = prof && prof.gauntlet.run;
    if (!run || run.over || !run.awaitingChoice) return;
    if (choice !== "bank" && choice !== "push") return;
    const res = choice === "bank" ? GAUNTLET.bank(run) : GAUNTLET.push(run);
    saveProfiles();
    socket.emit("gauntlet_chose", { choice, ...res, state: gauntletState(prof) });
    issueGauntletWord(prof);
  });

  /* Walk away with everything. Always available, never punished, and it is
     a real button in the UI rather than a hidden command — a press-your-luck
     game where cashing out is inconvenient is a slot machine. */
  socket.on("gauntlet_retire", () => {
    if (tooFast("gauntlet_retire", 500)) return;
    const prof = myProfile();
    const run = prof && prof.gauntlet.run;
    if (!run || run.over) return;
    GAUNTLET.retire(run);
    finishGauntlet(prof, { reason: "retired" });
  });

  // Explicit leave (e.g. opening the Daily Challenge). Unlike a socket drop,
  // this is intentional — no reconnect grace, the seat is released immediately.
  socket.on("leave_room", (payload) => {
    const room = rooms.get(roomCodeRef);
    roomCodeRef = null;
    if (!room) return;
    // Leave the broadcast group FIRST. Removing this player can end the game
    // (e.g. they were the second-to-last alive), and gameOver broadcasts
    // final standings to io.to(room.code) — a leaver must already be out of
    // that group so the old room's game-over modal can never reach them.
    socket.leave(room.code);
    const sIdx = room.spectators.findIndex(s => s.id === socket.id);
    if (sIdx !== -1) {
      const [gone] = room.spectators.splice(sIdx, 1);
      sys(room, `👀 ${gone.name} stopped watching.`);
      broadcastRoom(room);
    } else {
      const p = room.players.find(pl => pl.id === socket.id);
      if (p) removePlayerNow(room, p, { forfeit: !!(payload && payload.forfeit) });
    }
  });

  socket.on("disconnect", () => {
    /* A Gauntlet run lives on the profile, not on the socket, so it survives
       this — but its word timer must not. An armed timer belongs to a socket
       that is now gone; leaving it running would fire a timeout into a run
       the player may since have resumed in another tab. Cleared FIRST,
       before the no-room early return below, because a solo player in the
       Gauntlet has no room at all. */
    clearGauntletTimer();
    const room = rooms.get(roomCodeRef); if (!room) return;
    const sIdx = room.spectators.findIndex(s => s.id === socket.id);
    if (sIdx !== -1) {
      const [gone] = room.spectators.splice(sIdx, 1);
      sys(room, `👀 ${gone.name} stopped watching.`);
      broadcastRoom(room);
      return;
    }
    const p = room.players.find(pl => pl.id === socket.id);
    if (!p) return;
    // No rejoin identity → old behavior: remove immediately.
    if (!p.profileId) { removePlayerNow(room, p); return; }
    // MOBILE GRACE: locked screens, backgrounded tabs, and network blips all
    // drop the socket. Hold the seat and let the same profile reclaim it.
    p.connected = false;
    sys(room, `📵 ${p.name} lost connection — holding their seat…`);
    if (room.hostId === socket.id) {
      const other = room.players.find(pl => !pl.bot && pl.connected !== false);
      if (other) room.hostId = other.id;   // lobby stays controllable while they're away
    }
    if (room.running && room.turn && room.turn.playerId === socket.id) passBomb(room);
    broadcastRoom(room);
    clearTimeout(p.dcTimer);
    p.dcTimer = setTimeout(() => {
      const r = rooms.get(room.code);
      if (!r || p.connected) return;
      removePlayerNow(r, p);
    }, room.running ? 75000 : 30000);
  });
});

/* Test seam: the integration suite sets SPELLBOMB_TEST=1 so it can force a
   deterministic bot game (scripted rng) and reach into live room state. Inert
   in every normal run — the hook object is never created without the flag. */
if (process.env.SPELLBOMB_TEST === "1") {
  global.__spellbombTest = {
    rooms,
    discordRooms,      // instance -> room code, so test/discord.test.js can prove one voice channel gets one lobby
    profiles,
    LOBBY_RETURN_MS,   // the results-screen dwell, so a test reads it rather than restating it
    PASS_PAUSE_MS, BOOM_PAUSE_MS,  // the two turn gaps, so a timing test waits the real amount
    livePlayerWpm, livePlayerAccuracy,
    grantGameRewards,
    awardDuplicateMilestone,
    invalidateLpBoard, // lets a test seed profiles.set() directly and still see them ranked
    // The secret name codes, so the tests read the real table instead of
    // restating it — including the leaderboard fields no code may move.
    NAME_CODE_NAMES, LIVE_NAME_CODES, LEADERBOARD_FIELDS,
    forgetProfile,     // erasure, so test/privacy.test.js can prove the delete button really deletes
    setBotRng(fn) { botRng = typeof fn === "function" ? fn : Math.random; },
    // Twitch: feed a chat line straight into a room, as the hub would.
    twitch: {
      say(room, user, text) { if (room.twitch) onTwitchMessage(room, room.twitch, { user, display: user, text }); },
      lockNow(room) { if (room.turn) lockChat(room, room.turn); },
      startTurn(room, id) { clearTimeout(room.nextTurnHandle); startTurn(room, id); },
      hub: twitchHub, CHAT_DELAY_MS
    },
    // Pure helpers, exposed so their edge cases can be tested directly rather
    // than inferred from a whole staged match.
    normalizeAnswer,
    answerMatches,
    recentCapFor,
    categoryPoolSize,
    streakBand,
    obscurityWeights,
    pickWords,
    pickBossWord,
    trickyPool,
    resetBotRng() { botRng = Math.random; },
    /* ---- Word Rush, drivable without waiting out a real minute ----
       The mode's whole contract is a sixty-second server clock, which is
       exactly the thing a test cannot sit through. These reach the REAL
       lifecycle functions: a test pins the board, starts the match, then ends
       the round early and asserts on the results the live code produced. */
    rush: {
      RUSH, PUZZLES: RUSH_PUZZLES,
      pinPuzzle(room, id) { room.rushForce = id; },
      goNow(room) { goRushRound(room); },
      lockNow(room) { lockRushRound(room); },
      finishNow(room) { finishRushRound(room); },
      standings(room) { return rushStandings(room); },
      slate(player) { return rushSlate(player); }
    },
    // Real persistence proof, not a mock: flush the debounced write NOW, then
    // read the actual profiles.json back off disk into a fresh Map — this is
    // the same code path a server restart takes (initStorage's JSON branch).
    flushProfilesSync() {
      clearTimeout(saveHandle);
      flushProfiles();
    },
    reloadProfilesFromDisk() {
      const fresh = new Map();
      try {
        const raw = JSON.parse(fs.readFileSync(PROFILE_FILE, "utf8"));
        for (const [k, v] of Object.entries(raw)) fresh.set(k, v);
      } catch (e) { /* file not written yet — empty map is a valid (failing) result */ }
      return fresh;
    },
    /* ---- the reward system, reachable without a staged match ----
       These are the REAL functions the sockets call, not test doubles: a test
       that proves settlement is idempotent here is proving it about the code
       that actually runs in production. */
    rewards: {
      settleRewards, rewardsPayload, payGrants, statsFor,
      rankedBoard, periodIds, invalidateBoards, missingReason,
      snapshots, snapshotStore,
      flushSnapshotsSync() { clearTimeout(snapSaveHandle); snapshotsDirty = true; flushSnapshots(); },
      reloadSnapshotsFromDisk() {
        const fresh = new Map();
        try {
          const raw = JSON.parse(fs.readFileSync(SNAPSHOT_FILE, "utf8"));
          for (const [k, v] of Object.entries(raw)) fresh.set(k, v);
        } catch (e) { /* not written yet */ }
        return fresh;
      },
      diagnose
    },
    /* ---- the solo & retention stack, reachable without staging a whole day ----
       Again the REAL functions the sockets call. A test that pins the Daily
       gate, the answer-leak projection or the comeback grant here is pinning
       production behaviour, not a double of it. */
    solo: {
      gauntletPool, gauntletUnlocked, gauntletSummary, gauntletState, gauntletDay,
      grantComeback,
      publicProfile, getProfile, todayKey
    }
  };
}

/* =====================================================================
   DEV DIAGNOSTICS — "why am I not getting a reward?"

   The question this whole rebuild started from. Run it against any profile
   and it prints the canonical id, the rank on all three boards, the reason
   it is or is not eligible for each, and what is waiting.

     node scripts/rewards-cli.js explain <pid>

   Never mounted as a route and never reachable from a socket: it is a pure
   function over server state that the CLI (which loads this module in-process)
   calls directly. See scripts/rewards-cli.js.
   ===================================================================== */
function diagnose(pid) {
  const prof = profiles.get(pid);
  if (!prof) return { ok: false, error: `No profile with id "${pid}".`, known: profiles.size };
  RANK.ensureSeasons(prof); LEDGER.ensureLedger(prof); SETTLE.ensureSettled(prof); ensurePrizeState(prof);
  const now = Date.now();
  const ids = periodIds(now);
  const scopes = {};
  for (const scope of RANK.SCOPES) {
    const id = scope === "alltime" ? null : ids[scope];
    const rows = rankedBoard(scope, id);
    const row = RANK.rowOf(rows, prof.id);
    const ladder = CATALOG.LADDERS[scope];
    const season = scope === "alltime" ? null : RANK.seasonScore(prof, scope, id);
    scopes[scope] = {
      periodId: id,
      periodLabel: scope === "alltime" ? "All time" : PERIOD.periodLabel(scope, id, now),
      settlesInMs: scope === "alltime" ? null : PERIOD.msToSettlement(scope, now),
      settlementRule: scope === "alltime" ? "never" : PERIOD.settlementLabel(scope, now),
      rank: row ? row.rank : 0,
      score: row ? row.score : (season ? season.lp : (scope === "alltime" ? prof.lp || 0 : 0)),
      entrants: rows.length,
      eligible: !!row,
      entryBar: ladder ? ladder.minLp : 0,
      wouldEarn: row && ladder ? (CATALOG.tierForRank(scope, row.rank) || null) : null,
      why: row ? "on the board" : (missingReason(prof, scope, id) || {}).text || "-"
    };
  }
  return {
    ok: true,
    profileId: prof.id, name: prof.name,
    lifetime: { lp: prof.lp || 0, wins: prof.wins || 0, games: prof.gamesPlayed || 0, coins: prof.coins || 0 },
    scopes,
    seasonsRecorded: {
      daily: RANK.recordedPeriods(prof, "daily"),
      weekly: RANK.recordedPeriods(prof, "weekly")
    },
    settledPeriods: Object.keys(prof.settledPeriods || {}),
    pending: LEDGER.sortedPending(prof).map(g => ({
      grantId: g.grantId, label: g.label, rank: g.leaderboardRank,
      period: g.periodId, contents: g.contents
    })),
    claimed: LEDGER.claimedGrants(prof).length,
    achievements: (() => { const s = ACH.summary(statsFor(prof)); return { complete: s.complete, total: s.total }; })(),
    snapshotsHeld: snapshots.size
  };
}

// Catch-all 404 — must be the LAST route registered. Previously an unknown
// path fell through to Express's bare default ("Cannot GET /whatever");
// this is a page that at least looks like the rest of the site. There are
// no server-rendered deep links to fall back to (the client is a single
// page that switches screens via ?room=/?ref= query params, not paths).
const PAINT = require("./public/js/patch-art.js");
const LOST_ART = PAINT.errorArt("lost");
app.use((req, res) => {
  // Drawn in the patch notes' MS Paint hand — errors look like the game.
  res.status(404).type("html").send(
    `<!doctype html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<title>404 — SpellBomb</title>` +
    `<style>body{margin:0;min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;` +
    `font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:#120d1d;color:#f6efff;text-align:center;padding:24px}` +
    `.pa{width:min(420px,92vw);border:3px solid #000;box-shadow:6px 6px 0 #000;background:#fff;line-height:0}.pa svg{width:100%;height:auto}` +
    `h1{font-family:"Courier New",monospace;margin:6px 0 0}a{color:#ffb703;font-weight:800}</style></head><body>` +
    `<div class="pa">${LOST_ART}</div><h1>404 — nothing here</h1>` +
    `<p style="color:#a291c9">The bomb looked everywhere. That page doesn't exist. <a href="/">Back to SpellBomb</a></p>` +
    `</body></html>`
  );
});
// Express error-handling middleware (4-arg signature) — a thrown/next(err)
// error in any route handler above used to have no explicit handling; it
// would bubble to Express's own default handler, which can leak a stack
// trace to the client in some configurations. This always returns a plain,
// safe response instead, and the real error still goes to the server log.
app.use((err, req, res, next) => {
  console.error("[http-error]", err);
  if (res.headersSent) return next(err);
  res.status(500).json({ error: "Something went wrong on our end." });
});

/* Snapshots load AFTER profiles (they need pgPool decided) and BEFORE the
   first connection, so a settlement that runs on the very first hello reads
   the frozen board it wrote last week instead of rebuilding one. */
initStorage()
  .then(loadSnapshots, loadSnapshots)
  .finally(() => {
    server.listen(PORT, () => console.log(`SpellBomb online — listening on port ${PORT}`));
  });

/* ---------------- graceful shutdown ----------------
   Render (and most PaaS) sends SIGTERM, waits a grace period, then SIGKILLs
   anything still alive — Ctrl-C in local dev sends SIGINT. Both now: stop
   taking new HTTP/socket connections, flush any pending profile writes, and
   close the DB pool cleanly, instead of just flushing writes and hard-exiting
   with in-flight connections and an open pool left to die mid-operation. A
   safety-net timer force-exits if anything hangs (a lingering keep-alive
   socket can otherwise keep server.close()'s callback from ever firing). */
let shuttingDown = false;
function gracefulShutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${signal} received — shutting down gracefully…`);
  clearTimeout(saveHandle);
  flushProfiles();
  /* Frozen period boards are written through the same 400ms debounce as
     profiles, so a redeploy landing inside that window would otherwise drop a
     snapshot that had already been used to mint grants — the grants would
     survive and the board they were paid from would not. */
  clearTimeout(snapSaveHandle);
  flushSnapshots();
  const forceExit = setTimeout(() => { console.error("Shutdown timed out — forcing exit."); process.exit(1); }, 8000);
  forceExit.unref();
  io.close(() => {
    server.close(() => {
      const done = () => process.exit(0);
      if (pgPool) pgPool.end().then(done, done);
      else done();
    });
  });
}
process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
process.on("SIGINT", () => gracefulShutdown("SIGINT"));

// Visibility over what actually killed the process — previously an uncaught
// exception or a rejected promise nobody awaited would print a default Node
// stack trace (or, for an unhandled rejection, historically nothing at all
// on older Node versions) with no clear signal this was a fatal server event.
process.on("uncaughtException", (err) => { console.error("[fatal] uncaughtException:", err); process.exit(1); });
process.on("unhandledRejection", (reason) => { console.error("[fatal] unhandledRejection:", reason); process.exit(1); });
