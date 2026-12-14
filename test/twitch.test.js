"use strict";
/* =====================================================================
   SPELLBOMB — Twitch Chat seat
   Run: node test/twitch.test.js

   Pins the three things the feature promises:
     1. Twitch chat is READ, never written, through an anonymous login, and
        the parsers turn hostile IRC into nothing worse than a skipped line.
     2. Chat is ONE seat with ONE answer: a vote, latest message per viewer,
        ties to whoever called it first — never a race a big chat always wins.
     3. Everyone Spells keeps chat's spellings sealed like a human's, and the
        stream connection dies with the seat or the room.
   ===================================================================== */
const assert = require("assert");
const path = require("path");
const fs = require("fs");
const Module = require("module");
const { EventEmitter } = require("events");
const ROOT = path.join(__dirname, "..");
const T = require("../lib/twitch");

let passed = 0, failed = 0;
async function t(label, fn) {
  try { await fn(); console.log("  ✅ " + label); passed++; }
  catch (e) { console.error("  ❌ " + label + "\n     " + (e && e.stack || e)); failed++; }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* A fake Twitch IRC socket: records what we write, lets the test push lines. */
const fakeSockets = [];
function fakeConnect() {
  const s = new EventEmitter();
  s.written = []; s.destroyed = false;
  s.write = l => { s.written.push(String(l).trim()); };
  s.destroy = () => { s.destroyed = true; s.emit("close"); };
  s.push = line => s.emit("data", Buffer.from(line + "\r\n"));
  fakeSockets.push(s);
  return s;
}

(async () => {
  console.log("— lib/twitch.js —");

  await t("channel names normalise from URLs, @handles and #channels — and nothing else gets through", () => {
    assert.strictEqual(T.normalizeChannel("https://www.twitch.tv/SomeStreamer"), "somestreamer");
    assert.strictEqual(T.normalizeChannel("twitch.tv/abc_123/videos"), "abc_123");
    assert.strictEqual(T.normalizeChannel("@Foo_Bar"), "foo_bar");
    assert.strictEqual(T.normalizeChannel("#chan"), "chan");
    for (const bad of ["", "ab", "has space", "x".repeat(26), "evil\r\nPRIVMSG #x :hi", "../etc"]) {
      assert.strictEqual(T.normalizeChannel(bad), null, JSON.stringify(bad));
    }
  });

  await t("PRIVMSG parses with tags, and an unsafe display name falls back to the login", () => {
    const m = T.parseChatMessage("@display-name=CoolGuy;color=#fff :coolguy!coolguy@coolguy.tmi.twitch.tv PRIVMSG #chan :necessary");
    assert.deepStrictEqual(m, { user: "coolguy", display: "CoolGuy", text: "necessary", channel: "chan" });
    const x = T.parseChatMessage("@display-name=<img\\ssrc=x> :bob!bob@bob PRIVMSG #chan :hi");
    assert.strictEqual(x.display, "bob");
    const act = T.parseChatMessage(":amy!amy@amy PRIVMSG #chan :\u0001ACTION waves\u0001");
    assert.strictEqual(act.text, "waves");
    assert.strictEqual(T.parseChatMessage(":tmi.twitch.tv 001 justinfan1 :Welcome"), null);
    assert.strictEqual(T.parseChatMessage("garbage"), null);
  });

  await t("only word-shaped messages are spelling attempts", () => {
    assert.strictEqual(T.chatGuess("  Necessary "), "necessary");
    assert.strictEqual(T.chatGuess("ice cream"), "ice cream");
    assert.strictEqual(T.chatGuess("don't"), "don't");
    for (const bad of ["lol 123", "https://x.y", "Kappa123", "", "a b c d", "!!!"]) assert.strictEqual(T.chatGuess(bad), null, bad);
    assert.strictEqual(T.chatCall("BOOM!!!"), "boom");
    assert.strictEqual(T.chatCall("clutch"), "safe");
    assert.strictEqual(T.chatCall("boomer"), null);
  });

  await t("a vote is one viewer, one (latest) spelling — and ties go to whoever called it first", () => {
    const v = new T.ChatVote();
    v.add("a", "seperate"); v.add("b", "separate"); v.add("c", "seperate"); v.add("d", "separate");
    assert.strictEqual(v.leader().text, "seperate", "2–2 tie: the spelling proposed first leads");
    v.add("a", "separate");                       // viewer a fixes their typo
    assert.strictEqual(v.voters, 4, "changing your mind does not add a voter");
    assert.deepStrictEqual(v.leader(), { text: "separate", count: 3, first: "b" });
    assert.ok(v.decided(), "3 of 4 is a decision");
    const small = new T.ChatVote(); small.add("solo", "word");
    assert.ok(!small.decided(), "one viewer is never an early landslide — the clock decides");
  });

  await t("the hub logs in anonymously, joins, answers PING, and never speaks in chat", () => {
    const hub = T.createTwitchHub({ connect: fakeConnect });
    const got = [], status = [];
    const unsub = hub.subscribe("Some_Streamer", { onMessage: m => got.push(m), onStatus: s => status.push(s) });
    const s = fakeSockets[fakeSockets.length - 1];
    assert.ok(s.written.some(l => /^NICK justinfan\d+$/.test(l)), "anonymous justinfan nick");
    assert.ok(s.written.includes("JOIN #some_streamer"), "joins the normalised channel");
    s.push(":tmi.twitch.tv 366 justinfan1 #some_streamer :End of /NAMES list");
    assert.strictEqual(status[status.length - 1], "live");
    s.push("PING :tmi.twitch.tv");
    assert.ok(s.written.includes("PONG :tmi.twitch.tv"), "keeps the connection alive");
    s.push(":viewer!viewer@viewer PRIVMSG #some_streamer :hello");
    assert.strictEqual(got.length, 1);
    assert.ok(!s.written.some(l => l.startsWith("PRIVMSG")), "read-only: nothing is ever posted");
    unsub();
    assert.ok(s.destroyed && hub.size() === 0, "last subscriber gone → connection closed");
  });

  await t("two lobbies on one channel share one connection, and a dropped one reconnects", () => {
    let timers = [];
    const hub = T.createTwitchHub({ connect: fakeConnect, setTimer: (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearTimer: () => {} });
    const before = fakeSockets.length;
    const a = [], b = [];
    const ua = hub.subscribe("shared", { onMessage: m => a.push(m) });
    const ub = hub.subscribe("shared", { onMessage: m => b.push(m) });
    assert.strictEqual(fakeSockets.length, before + 1, "one socket for both");
    fakeSockets[fakeSockets.length - 1].push(":v!v@v PRIVMSG #shared :hey");
    assert.ok(a.length === 1 && b.length === 1, "both lobbies hear it");
    fakeSockets[fakeSockets.length - 1].emit("close");
    assert.strictEqual(timers.length, 1, "a reconnect is scheduled");
    timers[0].fn();
    assert.strictEqual(fakeSockets.length, before + 2, "and it reconnects");
    ua(); ub();
    assert.strictEqual(hub.size(), 0);
    assert.strictEqual(hub.subscribe("no way", { onMessage() {} }), null, "illegal channel → no connection");
  });

  /* ---------------- the real server ---------------- */
  console.log("\n— the chat seat, driving the real server —");
  const socketRegistry = new Map();
  const broadcasts = [];
  let connectionHandler = null;
  function makeEmitter(targets, excepts) {
    return {
      except(id) { return makeEmitter(targets, excepts.concat(id)); },
      emit(ev, payload) {
        broadcasts.push({ target: targets[0], ev, payload });
        for (const s of socketRegistry.values()) {
          if (excepts.includes(s.id)) continue;
          if (targets.some(x => s._rooms.has(x))) s.sent.push({ ev, payload });
        }
      }
    };
  }
  const stubs = {
    express: Object.assign(() => ({ set() {}, use() {}, get() {}, post() {} }),
      { static: () => (req, res, next) => {}, json: () => (req, res, next) => {} }),
    "socket.io": {
      Server: class {
        constructor() { this.sockets = { sockets: socketRegistry }; }
        on(ev, cb) { if (ev === "connection") connectionHandler = cb; }
        to(target) { return makeEmitter([target], []); }
      }
    }
  };
  const realResolve = Module._resolveFilename;
  Module._resolveFilename = function (request, ...rest) { return stubs[request] ? request : realResolve.call(this, request, ...rest); };
  const realLoad = Module._load;
  Module._load = function (request, ...rest) { return stubs[request] ? stubs[request] : realLoad.call(this, request, ...rest); };
  process.env.PORT = "0";
  process.env.SPELLBOMB_TEST = "1";
  delete process.env.DATABASE_URL;
  fs.rmSync(path.join(ROOT, "data"), { recursive: true, force: true });
  global.__twitchConnect = fakeConnect;
  const quiet = console.log; console.log = () => {};
  require(path.join(ROOT, "server.js"));
  console.log = quiet;
  const HOOK = global.__spellbombTest;

  let ipc = 0;
  function fakeSocket(id) {
    const s = {
      id, handlers: {}, sent: [], connected: true, _rooms: new Set([id]),
      handshake: { headers: {}, address: `10.7.0.${++ipc}` },
      on(ev, cb) { this.handlers[ev] = cb; },
      emit(ev, payload) { this.sent.push({ ev, payload }); },
      join(r) { this._rooms.add(r); }, leave(r) { this._rooms.delete(r); },
      fire(ev, payload) { return this.handlers[ev] && this.handlers[ev](payload); },
      last(ev) { const m = this.sent.filter(x => x.ev === ev); return m.length ? m[m.length - 1].payload : null; }
    };
    socketRegistry.set(id, s);
    connectionHandler(s);
    return s;
  }
  const roomOf = s => [...HOOK.rooms.values()].find(r => r.players.some(p => p.id === s.id));
  const seatOf = r => r.players.find(p => p.twitchSeat);
  const lastB = ev => { const m = broadcasts.filter(b => b.ev === ev); return m.length ? m[m.length - 1].payload : null; };

  const host = fakeSocket("tw-host");
  host.fire("create_room", { name: "Streamer", pid: "twitch-host-0001" });
  const room = roomOf(host);
  assert.ok(room, "room created");

  await t("the host seats Twitch Chat by typing a channel name", () => {
    host.fire("twitch_link", { channel: "https://twitch.tv/MyStream" });
    const seat = seatOf(room);
    assert.ok(seat && seat.bot && seat.name === "Twitch Chat", "a chat seat sits down");
    assert.strictEqual(room.twitch.channel, "mystream");
    const snap = host.last("room_update");
    assert.ok(snap.twitch && snap.twitch.channel === "mystream", "the room snapshot shows the stream");
    assert.ok(snap.players.some(p => p.twitch), "and marks the seat");
    assert.ok(!JSON.stringify(snap).includes("names"), "no viewer data rides on the snapshot");
  });

  await t("only the host can link, and nonsense is refused", () => {
    const guest = fakeSocket("tw-guest");
    guest.fire("join_room", { code: room.code, name: "Guest", pid: "twitch-guest-001" });
    guest.fire("twitch_link", { channel: "someoneelse" });
    assert.strictEqual(room.twitch.channel, "mystream", "a guest cannot re-point the stream");
    guest.fire("leave_room");
    host.sent.length = 0;
    // the link handler is throttled; wait it out
    return sleep(1600).then(() => {
      host.fire("twitch_link", { channel: "not a channel!" });
      assert.ok(/Twitch channel/.test(host.last("error_msg") || ""), "the host is told why");
    });
  });

  async function chatHoldsBomb() {
    if (!room.running) { host.fire("start_game"); await sleep(1000); }
    const seat = seatOf(room);
    if (!room.turn || room.turn.playerId !== seat.id) HOOK.twitch.startTurn(room, seat.id);
    return room.turn;
  }

  await t("chat's turn gets the stream-delay allowance and a live vote", async () => {
    const turn = await chatHoldsBomb();
    assert.ok(turn.totalMs >= HOOK.twitch.CHAT_DELAY_MS + 2000, "the fuse is stretched for stream latency");
    const word = turn.words[turn.wordIdx];
    broadcasts.length = 0;
    HOOK.twitch.say(room, "a", word + "x");
    HOOK.twitch.say(room, "b", word);
    await sleep(260);
    const v = lastB("chat_votes");
    assert.ok(v && v.mode === "bomb" && v.voters === 2 && v.top.length === 2, "the board sees the vote");
  });

  await t("a correct plurality passes the bomb for chat", async () => {
    const turn = room.turn, seat = seatOf(room), word = turn.words[turn.wordIdx];
    HOOK.twitch.say(room, "c", word);
    HOOK.twitch.lockNow(room);
    const res = broadcasts.filter(b => b.ev === "turn_result").pop();
    assert.ok(res && res.payload.type === "correct" && res.payload.playerId === seat.id, "chat spelled it");
    assert.ok(lastB("chat_lock") && lastB("chat_lock").count === 2, "the lock names how many agreed");
  });

  await t("a wrong plurality blows chat up like anybody else", async () => {
    await sleep(900);
    const turn = await chatHoldsBomb(), seat = seatOf(room);
    const hearts = seat.hearts, word = turn.words[turn.wordIdx];
    HOOK.twitch.say(room, "x", word + "zz"); HOOK.twitch.say(room, "y", word + "zz");
    HOOK.twitch.lockNow(room);
    assert.strictEqual(seat.hearts, hearts - 1, "one heart gone");
  });

  await t("during somebody else's turn chat is the crowd: BOOM or SAFE", async () => {
    await sleep(2800);
    if (!room.running) return;                       // chat ran out of hearts — nothing to cheer
    HOOK.twitch.startTurn(room, host.id);
    broadcasts.length = 0;
    HOOK.twitch.say(room, "p", "BOOM"); HOOK.twitch.say(room, "q", "boom"); HOOK.twitch.say(room, "r", "safe");
    await sleep(300);
    const pulse = lastB("chat_pulse");
    assert.ok(pulse && pulse.boom === 2 && pulse.safe === 1 && pulse.playerId === host.id);
  });

  await t("Everyone Spells keeps chat's spellings sealed", async () => {
    room.running = false; room.turn = null;
    host.fire("play_again");
    await sleep(50);
    host.fire("update_settings", { turnStyle: "everyone" });
    host.fire("start_game");
    await sleep(1000);
    assert.ok(room.es, "an Everyone Spells round is live");
    broadcasts.length = 0;
    HOOK.twitch.say(room, "a", room.es.word); HOOK.twitch.say(room, "b", "wrong");
    await sleep(260);
    const v = lastB("chat_votes");
    assert.ok(v && v.mode === "es" && v.voters === 2 && !("top" in v), "a count, no letters");
    assert.strictEqual(room.es.answers.get(seatOf(room).id), room.es.word, "chat's plurality is its answer");
  });

  await t("kicking the seat closes the stream connection", async () => {
    room.running = false; room.es = null;
    host.fire("play_again");
    await sleep(450);
    host.fire("kick_player", { id: seatOf(room).id });
    assert.ok(!seatOf(room) && !room.twitch, "seat and link both gone");
    assert.strictEqual(HOOK.twitch.hub.size(), 0, "no Twitch connection left open");
  });

  await t("the room closing closes the stream too", async () => {
    await sleep(1600);
    host.fire("twitch_link", { channel: "anotherstream" });
    assert.strictEqual(HOOK.twitch.hub.size(), 1);
    host.fire("leave_room");
    assert.strictEqual(HOOK.twitch.hub.size(), 0, "no orphaned reader");
  });

  console.log(`\n${passed} passed, ${failed} failed`);
  setImmediate(() => process.exit(failed ? 1 : 0));
})();
