"use strict";
/* =====================================================================
   DISCORD ACTIVITY — the server half
   =====================================================================
   SpellBomb runs inside Discord as an *Activity*: the exact same web
   client, loaded in Discord's iframe, talking to the exact same server
   over the exact same Socket.IO protocol. There is no second game and no
   second set of rules — a player in a Discord voice channel and a player
   on the website can sit in the same room, in the same match, and neither
   one can tell which door the other came through.

   This file owns the three things that are genuinely Discord-specific:

     1. CONFIG        — is the Activity configured at all, and with what.
     2. OAuth EXCHANGE — turning the SDK's one-time `code` into an access
                        token. This is the only step that needs the client
                        SECRET, which is why it happens here and never in
                        the browser.
     3. IDENTITY      — a short-lived, HMAC-signed token that lets a socket
                        prove "I really am Discord user 123" without the
                        server re-asking Discord on every reconnect.

   WHY THE SIGNED IDENTITY MATTERS
   A SpellBomb profile is addressed by a `pid`. On the web that pid is a
   random UUID the browser generates and keeps — unguessable, so knowing
   someone's pid is the same as being them (that is deliberate; it is also
   the profile-transfer code). A Discord player's pid, by contrast, is
   derived from their Discord user id, which is *public*. Anyone could type
   someone else's snowflake and walk off with their gold.

   So: a `dc_` pid is only ever accepted from a socket that has presented a
   valid identity token for that exact user, and the only way to get one is
   to complete the OAuth handshake with this server. See guardPid() in
   server.js for the enforcement.
   ===================================================================== */
const crypto = require("crypto");

/* ---------------- configuration ----------------
   Both halves come from the Discord developer portal (Applications →
   your app → OAuth2). The id is public and gets shipped to the client;
   the secret never leaves this process. With neither set, everything
   below reports "not configured" and the game runs as a plain website —
   which is exactly what a LAN/localhost dev run should do. */
const CLIENT_ID = (process.env.DISCORD_CLIENT_ID || "").trim();
const CLIENT_SECRET = (process.env.DISCORD_CLIENT_SECRET || "").trim();
const ENABLED = !!(CLIENT_ID && CLIENT_SECRET);

/* The scopes the Activity asks for, and the smallest set that works:
   `identify` is who you are (id, name, avatar) and nothing else — no email,
   no guild list, no message access. Every extra scope is one more line on
   the consent screen a player has to say yes to, so the list stays short. */
/* `rpc.activities.write` lets the Activity set the player's own status line
   ("Playing SpellBomb · In the lobby, 3 of 8") — it can write that one line
   and read nothing. That is the only reason it is here. */
const SCOPES = ["identify", "rpc.activities.write"];

const TOKEN_URL = "https://discord.com/api/oauth2/token";
const USER_URL = "https://discord.com/api/users/@me";

/* How long a minted identity token stays good. Long enough to outlive a
   whole session of play (and any number of Socket.IO reconnects) without
   another round trip to Discord; short enough that a leaked one is stale
   by the time it is useful. The client re-runs the handshake on reload. */
const IDENTITY_TTL_MS = 12 * 60 * 60 * 1000;   // 12 hours

/* The HMAC key. Derived from the client secret rather than being its own
   env var so there is one fewer thing to configure and no way to end up
   with a signing key of "" — if the secret is missing, ENABLED is false
   and nothing here ever runs. */
const SIGNING_KEY = ENABLED
  ? crypto.createHash("sha256").update(CLIENT_SECRET + "|spellbomb-discord-identity").digest()
  : null;

/* ---------------- pids ----------------
   validPid() in server.js is /^[A-Za-z0-9_-]{6,64}$/ — no colons — so the
   namespace marker is a `dc_` prefix rather than the more obvious
   "discord:". Snowflakes are 17-20 digits, which lands comfortably inside
   the length bounds. */
const PID_PREFIX = "dc_";
const isDiscordPid = pid => typeof pid === "string" && pid.startsWith(PID_PREFIX);
const pidFor = userId => PID_PREFIX + String(userId);
const userIdFromPid = pid => (isDiscordPid(pid) ? pid.slice(PID_PREFIX.length) : null);
/** Snowflakes are decimal ids. Anything else is not a Discord user. */
const isSnowflake = v => typeof v === "string" && /^\d{15,25}$/.test(v);

/* ---------------- display name ----------------
   Discord's own precedence: the per-account display name ("global_name")
   if the user set one, otherwise the legacy username. cleanName() in
   lib/rules.js still runs on top of this — a Discord display name goes
   through the same profanity filter and the same 12-character clip as a
   name typed on the website, because it lands in the same lobby. */
function displayName(user) {
  if (!user) return "";
  return String(user.global_name || user.username || "").trim();
}

/* ---------------- signed identity tokens ----------------
   Format: v1.<base64url(payload)>.<base64url(hmac)>
   Deliberately not a JWT: no algorithm field to confuse, no library, one
   MAC over exactly the bytes that are read back. */
function b64url(buf) {
  return Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function unb64url(s) {
  return Buffer.from(String(s).replace(/-/g, "+").replace(/_/g, "/"), "base64");
}
function sign(body) {
  return b64url(crypto.createHmac("sha256", SIGNING_KEY).update(body).digest());
}

/**
 * Mint an identity token for a Discord user we have just verified with
 * Discord itself. Returns null when the Activity is not configured.
 * @param {{id?: string, username?: string, global_name?: string, avatar?: string}} user
 */
function mintIdentity(user) {
  if (!ENABLED || !user || !isSnowflake(String(user.id))) return null;
  const payload = {
    id: String(user.id),
    name: displayName(user),
    exp: Date.now() + IDENTITY_TTL_MS
  };
  const body = b64url(JSON.stringify(payload));
  return `v1.${body}.${sign(body)}`;
}

/**
 * Verify a token minted by mintIdentity(). Returns the identity
 * ({id, name}) or null — null for a bad shape, a bad signature, an expired
 * token, or when the Activity is not configured at all.
 */
function verifyIdentity(token) {
  if (!ENABLED || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return null;
  const [, body, mac] = parts;
  const expected = sign(body);
  // Constant-time: a plain !== leaks the signature a character at a time to
  // anyone who can measure how long a rejection takes.
  const a = Buffer.from(mac), b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  let payload;
  try { payload = JSON.parse(unb64url(body).toString("utf8")); }
  catch { return null; }
  if (!payload || !isSnowflake(String(payload.id))) return null;
  if (!(payload.exp > Date.now())) return null;
  return { id: String(payload.id), name: String(payload.name || ""), pid: pidFor(payload.id) };
}

/* ---------------- OAuth ----------------
   The Embedded App SDK's authorize() hands the browser a one-time `code`.
   Only a party holding the client secret can turn that into an access
   token, which is the whole point: the browser cannot mint an identity for
   itself, it has to come through here.

   No redirect_uri is sent — an Activity's authorization grant does not use
   one, and Discord rejects the exchange if a mismatched one is supplied. */
async function exchangeCode(code) {
  if (!ENABLED) throw new Error("Discord Activity is not configured on this server.");
  if (typeof code !== "string" || !code || code.length > 512) throw new Error("Bad code.");
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET,
      grant_type: "authorization_code",
      code
    })
  });
  if (!res.ok) {
    // Discord's error bodies are small and safe to log, but never to
    // forward: they can echo request parameters back.
    const detail = await res.text().catch(() => "");
    throw new Error(`Discord token exchange failed (${res.status}) ${detail.slice(0, 200)}`);
  }
  const json = await res.json();
  if (!json || typeof json.access_token !== "string") throw new Error("Discord returned no access token.");
  return json;
}

/** Who does this access token belong to? Asked of Discord, not of the client. */
async function fetchUser(accessToken) {
  const res = await fetch(USER_URL, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!res.ok) throw new Error(`Discord user lookup failed (${res.status})`);
  const user = await res.json();
  if (!user || !isSnowflake(String(user.id))) throw new Error("Discord returned no user.");
  return user;
}

/* ---------------- CORS ----------------
   Inside Discord the page's origin is https://<application id>.discordsays.com
   — Discord's proxy domain, not ours. A deploy that has locked Socket.IO
   down with ALLOWED_ORIGINS would otherwise reject its own Activity, so
   that one extra origin is allowed whenever the Activity is configured.
   Exact-suffix matched, https only: "discordsays.com.evil.test" must not
   pass, and neither must a plain-http lookalike. */
function isDiscordProxyOrigin(origin) {
  if (typeof origin !== "string") return false;
  let host;
  try {
    const u = new URL(origin);
    if (u.protocol !== "https:") return false;
    host = u.host;
  } catch { return false; }
  return host === "discordsays.com" || host.endsWith(".discordsays.com");
}

/* ---------------- activity instances ----------------
   An "instance" is one launch of the Activity in one voice channel: every
   person who joins that Activity shares an instance id, and it changes when
   the Activity is closed and reopened. Mapping instance -> room code is what
   makes "start SpellBomb in a voice channel" put the whole channel in the
   same lobby without anyone typing a code.

   The id itself is opaque and comes from the client, so it is length-capped
   and character-checked before it is ever used as a map key. */
const isInstanceId = v => typeof v === "string" && v.length > 0 && v.length <= 100 && /^[A-Za-z0-9_.:-]+$/.test(v);

module.exports = {
  CLIENT_ID, ENABLED, SCOPES, IDENTITY_TTL_MS, PID_PREFIX,
  isDiscordPid, pidFor, userIdFromPid, isSnowflake, isInstanceId,
  displayName, mintIdentity, verifyIdentity, exchangeCode, fetchUser,
  isDiscordProxyOrigin
};
