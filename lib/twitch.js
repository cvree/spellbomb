"use strict";
/* =====================================================================
   TWITCH CHAT — the audience gets a seat at the table.

   A streamer types their channel name into the lobby and "Twitch Chat"
   sits down as a player. When the bomb lands on it, the whole chat
   spells together: every viewer's message is a vote, the most popular
   spelling is what gets submitted, and the server judges it exactly as
   it judges anybody else. Chat can win. Chat can blow up. Chat is one
   seat no matter whether five people are watching or fifty thousand —
   a vote, not a race, is what keeps a huge chat from being unbeatable.

   This file has three parts and only the last one touches the network:

     1. parseIrcLine / parseChatMessage — Twitch chat is IRC. Pure parsers.
     2. ChatVote — one viewer, one vote (their latest message counts),
        a leader, and the "has chat made up its mind" rule. Pure.
     3. createTwitchHub — read-only, ANONYMOUS connections to Twitch chat,
        pooled by channel and reference counted, with reconnect + backoff.
        Anonymous ("justinfan") logins are Twitch's own documented way to
        read a public chat without an account, a token or an app id: there
        is nothing to configure and no secret to leak. The transport is
        injectable so the test suite never opens a socket.

   Read-only by construction: this module never sends a PRIVMSG. It
   cannot post in anybody's chat, so linking a channel you do not own
   can, at worst, let that chat play in your lobby.
   ===================================================================== */

const CHANNEL_RE = /^[a-z0-9_]{3,25}$/;

/* "https://twitch.tv/SomeOne", "@SomeOne", "#someone", " someone " → "someone".
   Anything that is not a legal Twitch login after that → null. */
function normalizeChannel(input) {
  let s = String(input || "").trim().toLowerCase();
  s = s.replace(/^https?:\/\//, "").replace(/^(www\.|m\.)?twitch\.tv\//, "");
  s = s.replace(/^[#@]/, "").split(/[/?#]/)[0];
  return CHANNEL_RE.test(s) ? s : null;
}

/* ---------------- 1. IRC ---------------- */
function unescapeTag(v) {
  return String(v).replace(/\\(.)/g, (_, c) => ({ s: " ", ":": ";", "\\": "\\", r: "\r", n: "\n" }[c] ?? c));
}
function parseIrcLine(line) {
  let rest = String(line || "").replace(/\r?\n$/, "");
  if (!rest) return null;
  const msg = { tags: {}, prefix: null, command: null, params: [], trailing: null };
  if (rest[0] === "@") {
    const sp = rest.indexOf(" "); if (sp < 0) return null;
    for (const kv of rest.slice(1, sp).split(";")) {
      const eq = kv.indexOf("=");
      if (eq < 0) msg.tags[kv] = true; else msg.tags[kv.slice(0, eq)] = unescapeTag(kv.slice(eq + 1));
    }
    rest = rest.slice(sp + 1);
  }
  if (rest[0] === ":") {
    const sp = rest.indexOf(" "); if (sp < 0) return null;
    msg.prefix = rest.slice(1, sp); rest = rest.slice(sp + 1);
  }
  const ti = rest.indexOf(" :");
  if (ti >= 0) { msg.trailing = rest.slice(ti + 2); rest = rest.slice(0, ti); }
  const parts = rest.split(" ").filter(Boolean);
  msg.command = parts.shift() || null;
  msg.params = parts;
  return msg.command ? msg : null;
}

/* Display names reach every browser in the room, so they are reduced to the
   characters a Twitch login can contain. A display-name tag with anything
   else in it (Twitch allows localized names) falls back to the login. */
const SAFE_NAME_RE = /^[A-Za-z0-9_]{1,25}$/;
function parseChatMessage(line) {
  const m = parseIrcLine(line);
  if (!m || m.command !== "PRIVMSG" || m.trailing == null) return null;
  const login = String(m.prefix || "").split("!")[0].toLowerCase();
  if (!CHANNEL_RE.test(login) && !/^[a-z0-9_]{1,25}$/.test(login)) return null;
  const tagName = m.tags["display-name"];
  const display = (typeof tagName === "string" && SAFE_NAME_RE.test(tagName)) ? tagName : login;
  let text = m.trailing;
  // "/me waves" arrives wrapped in CTCP ACTION; treat it as plain text.
  const act = /^\u0001ACTION (.*)\u0001$/.exec(text); if (act) text = act[1];
  return { user: login, display, text: text.slice(0, 200), channel: String(m.params[0] || "").replace(/^#/, "") };
}

/* ---------------- 2. the vote ---------------- */
/* What counts as a spelling attempt from chat: one word of letters (an
   apostrophe or hyphen inside is fine, multi-word answers allow spaces),
   no links, no emotes-with-digits, nothing longer than any word we ask. */
function chatGuess(text) {
  const s = String(text || "").trim().toLowerCase().replace(/^[!>]+/, "");
  if (!s || s.length > 40) return null;
  if (!/^[a-z][a-z' -]*[a-z]$|^[a-z]$/.test(s)) return null;
  if (s.split(" ").length > 3) return null;
  return s.replace(/\s+/g, " ");
}

/* Call words — anybody can shout these during somebody ELSE's turn. They do
   not touch the game; they are the crowd. */
function chatCall(text) {
  const s = String(text || "").trim().toLowerCase().replace(/[^a-z]/g, "");
  if (/^(boom|kaboom|explode|ff)$/.test(s)) return "boom";
  if (/^(safe|clutch|saved|pass|gg)$/.test(s)) return "safe";
  return null;
}

class ChatVote {
  /* Counts are kept incrementally, so a raid of thousands of viewers costs a
     map update per message — never a recount of every vote. */
  constructor() { this.byUser = new Map(); this.counts = new Map(); this.firstBy = new Map(); this.order = new Map(); this.firstAt = null; }
  /* Latest message per viewer is their vote — a viewer who typos and fixes it
     moves their own vote instead of splitting the room. Returns true when the
     tally changed. */
  add(user, guess, at = Date.now()) {
    if (!user || !guess) return false;
    const prev = this.byUser.get(user);
    if (prev === guess) return false;
    if (prev !== undefined) { const c = this.counts.get(prev) - 1; if (c > 0) this.counts.set(prev, c); else this.counts.delete(prev); }
    this.byUser.set(user, guess);
    this.counts.set(guess, (this.counts.get(guess) || 0) + 1);
    if (!this.firstBy.has(guess)) { this.firstBy.set(guess, user); this.order.set(guess, this.order.size); }
    if (this.firstAt == null) this.firstAt = at;
    return true;
  }
  get voters() { return this.byUser.size; }
  // ties go to whichever spelling chat proposed FIRST — the person who called
  // it early should not lose it to a late pile-on of the same size
  _better(a, b) { return a.count !== b.count ? a.count > b.count : this.order.get(a.text) < this.order.get(b.text); }
  top(n = 3) {
    const best = [];
    for (const [text, count] of this.counts) {
      const row = { text, count, first: this.firstBy.get(text) || null };
      let k = best.length;
      while (k > 0 && this._better(row, best[k - 1])) k--;
      if (k < n) { best.splice(k, 0, row); if (best.length > n) best.pop(); }
    }
    return best;
  }
  tally() { return this.top(Infinity); }
  leader() { return this.top(1)[0] || null; }
  /* Has chat made up its mind early? A clear majority of a real crowd. With
     a tiny chat this never fires and the deadline rule in the server does. */
  decided() {
    const l = this.leader(); if (!l) return false;
    return this.voters >= 3 && l.count >= Math.max(3, Math.ceil(this.voters * 0.5));
  }
}

/* ---------------- 3. the connection hub ---------------- */
const IRC_HOST = "irc.chat.twitch.tv";
const IRC_PORT = 6697;
const MAX_CHANNELS = 60;          // one server, sixty linked streams is plenty
const BACKOFF_MS = [1000, 2000, 5000, 10000, 20000, 30000];

function defaultConnect() {
  const tls = require("tls");
  return tls.connect({ host: IRC_HOST, port: IRC_PORT, servername: IRC_HOST });
}

function createTwitchHub({ connect = defaultConnect, log = () => {}, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  const chans = new Map();   // channel -> { subs:Set, sock, status, retry, timer, buf }

  function setStatus(ch, status) {
    if (ch.status === status) return;
    ch.status = status;
    for (const s of ch.subs) { try { s.onStatus && s.onStatus(status); } catch (_) {} }
  }

  function open(name, ch) {
    if (!ch.subs.size) return;
    setStatus(ch, ch.retry ? "reconnecting" : "connecting");
    let sock;
    try { sock = connect(); } catch (e) { log("twitch connect threw:", e.message); return schedule(name, ch); }
    ch.sock = sock; ch.buf = "";
    const send = l => { try { sock.write(l + "\r\n"); } catch (_) {} };
    const hello = () => {
      send("CAP REQ :twitch.tv/tags");
      send("PASS SCHMOOPIIE");
      send("NICK justinfan" + (10000 + Math.floor(Math.random() * 89999)));
      send("JOIN #" + name);
    };
    // Node queues writes made while a socket is still connecting, so the
    // handshake can be written immediately rather than on 'secureConnect'.
    hello();
    sock.on("data", chunk => {
      ch.buf += chunk.toString("utf8");
      if (ch.buf.length > 1 << 20) ch.buf = "";       // a runaway line is not a chat message
      let i;
      while ((i = ch.buf.indexOf("\n")) >= 0) {
        const line = ch.buf.slice(0, i).replace(/\r$/, ""); ch.buf = ch.buf.slice(i + 1);
        if (line.startsWith("PING")) { send("PONG" + line.slice(4)); continue; }
        const m = parseIrcLine(line); if (!m) continue;
        if (m.command === "366" || (m.command === "JOIN" && /^justinfan/.test(String(m.prefix)))) { ch.retry = 0; setStatus(ch, "live"); continue; }
        if (m.command === "RECONNECT") { try { sock.destroy(); } catch (_) {} continue; }
        if (m.command !== "PRIVMSG") continue;
        const msg = parseChatMessage(line); if (!msg) continue;
        for (const s of ch.subs) { try { s.onMessage(msg); } catch (e) { log("twitch subscriber threw:", e.message); } }
      }
    });
    const down = () => {
      if (ch.sock !== sock) return;
      ch.sock = null;
      if (ch.subs.size) schedule(name, ch);
    };
    sock.on("error", e => { log(`twitch #${name} error:`, e && e.message); });
    sock.on("close", down);
    sock.on("end", down);
  }

  function schedule(name, ch) {
    setStatus(ch, "reconnecting");
    const wait = BACKOFF_MS[Math.min(ch.retry || 0, BACKOFF_MS.length - 1)];
    ch.retry = (ch.retry || 0) + 1;
    clearTimer(ch.timer);
    ch.timer = setTimer(() => { ch.timer = null; if (ch.subs.size && !ch.sock) open(name, ch); }, wait);
  }

  /* Returns an unsubscribe function, or null when the name is not a legal
     channel or the server is already holding its maximum. */
  function subscribe(channel, { onMessage, onStatus } = {}) {
    const name = normalizeChannel(channel);
    if (!name || typeof onMessage !== "function") return null;
    let ch = chans.get(name);
    if (!ch) {
      if (chans.size >= MAX_CHANNELS) return null;
      ch = { subs: new Set(), sock: null, status: "idle", retry: 0, timer: null, buf: "" };
      chans.set(name, ch);
    }
    const sub = { onMessage, onStatus };
    ch.subs.add(sub);
    if (!ch.sock && !ch.timer) open(name, ch);
    else if (onStatus) { try { onStatus(ch.status); } catch (_) {} }
    let done = false;
    return function unsubscribe() {
      if (done) return; done = true;
      ch.subs.delete(sub);
      if (ch.subs.size) return;
      clearTimer(ch.timer); ch.timer = null;
      const s = ch.sock; ch.sock = null;
      if (s) { try { s.write("PART #" + name + "\r\n"); } catch (_) {} try { s.destroy(); } catch (_) {} }
      chans.delete(name);
    };
  }

  return { subscribe, size: () => chans.size, statusOf: n => (chans.get(n) || {}).status || null };
}

module.exports = {
  normalizeChannel, parseIrcLine, parseChatMessage, chatGuess, chatCall,
  ChatVote, createTwitchHub, MAX_CHANNELS
};
