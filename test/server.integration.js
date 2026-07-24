"use strict";
/* =====================================================================
   SPELLBOMB — server integration harness
   Run: node test/server.integration.js
   Loads the REAL server.js with tiny in-memory stubs for express and
   socket.io, then drives the actual socket handlers to prove:
     1. The daily serves ONE word per event — never the full list.
     2. Answers are graded and timed server-side; there is no client
        activeMs input anymore (the old daily_submit is gone).
     3. A finished daily emits daily_result with correct rewards.
     4. update_settings survives hostile payloads.
     5. Blocklisted display names are filtered in-room.
     6. A forged backup restores only capped values.
   ===================================================================== */
const assert = require("assert");
const path = require("path");
const Module = require("module");

/* ---- stub express + socket.io before server.js loads ----
   The socket.io stub now MODELS room membership: io.to(room).emit delivers to
   every socket that has join()ed that room (and honors .except() + leave()), so
   a test can prove that a player who left a room no longer receives its
   broadcasts (e.g. a stale game_over). io.to(socketId) also works because each
   socket auto-joins a room named after its own id, mirroring real socket.io. */
let connectionHandler = null;
const broadcasts = []; // every io.to(room).emit(...) lands here (global tap)
const socketRegistry = new Map(); // id -> fakeSocket
function makeEmitter(targets, excepts) {
  return {
    except(id) { return makeEmitter(targets, excepts.concat(id)); },
    emit(ev, payload) {
      broadcasts.push({ target: targets[0], ev, payload });
      for (const s of socketRegistry.values()) {
        if (excepts.includes(s.id)) continue;
        if (targets.some(t => s._rooms.has(t))) s.sent.push({ ev, payload });
      }
    }
  };
}
const stubs = {
  express: Object.assign(() => ({ use() {}, get() {}, post() {} }), { static: () => (req, res, next) => {} }),
  "socket.io": {
    Server: class {
      constructor() { this.sockets = { sockets: socketRegistry }; }
      on(ev, cb) { if (ev === "connection") connectionHandler = cb; }
      to(target) { return makeEmitter([target], []); }
    }
  }
};
function lastBroadcast(ev) {
  const m = broadcasts.filter(b => b.ev === ev);
  return m.length ? m[m.length - 1].payload : null;
}
// Profile-audit helpers — read the REAL server's live state, not a copy.
function profiles() { return global.__spellbombTest.profiles; }
function profileCoins(pid) { const p = profiles().get(pid); return p ? p.coins : undefined; }
function ownsEmote(pid, id) { const p = profiles().get(pid); return !!(p && p.owned && p.owned.emotes.includes(id)); }
function reloadProfilesFromDisk() {
  global.__spellbombTest.flushProfilesSync();
  return global.__spellbombTest.reloadProfilesFromDisk();
}
function grantGameRewardsForTest(room) { return global.__spellbombTest.grantGameRewards(room); }
function invalidateLpBoard() { return global.__spellbombTest.invalidateLpBoard(); }
// Seed a synthetic ALREADY-ELIGIBLE profile directly (skips actually playing
// a game) so leaderboard-scale tests (top-50 cutoff, ranks past it) don't
// need to run dozens of real matches. LP is deliberately huge so these
// profiles land at the very top of the board regardless of whatever other
// tests in this run have already granted small amounts of real LP.
function seedLbProfile(pid, { lp, name, wins = 0, gamesPlayed = 3, bestStreak = 5, totalCorrect = 0, lastPlayed = Date.now(), daily = null } = {}) {
  profiles().set(pid, {
    v: 2, id: pid, name, createdAt: Date.now(), lastPlayed,
    wins, gamesPlayed, bestStreak, totalCorrect, survivals: 0, eliminations: 0,
    lp, coins: 0,
    owned: { avatars: [], frames: [], bombs: [], arrows: [], emotes: [] },
    botWins: { easy: 0, medium: 0, hard: 0 },
    equipped: { avatar: "🧙", frame: "none", bomb: "classic", arrow: "classic", emotes: [] },
    daily: daily || { lastDate: null, startedDate: null, startedAt: 0, streak: 0, total: 0,
      bestDate: null, bestCorrect: 0, bestMs: null, todayCorrect: 0, todayMs: null, progress: null }
  });
}
const realResolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  if (stubs[request]) return request;
  return realResolve.call(this, request, ...rest);
};
const realLoad = Module._load;
Module._load = function (request, ...rest) {
  if (stubs[request]) return stubs[request];
  return realLoad.call(this, request, ...rest);
};

/* ---- quiet env: fresh JSON storage every run, no port conflicts, no cheats ---- */
process.env.PORT = "0";
process.env.SPELLBOMB_TEST = "1"; // exposes the deterministic-bot test hook
delete process.env.DATABASE_URL;
delete process.env.ALLOW_TEST_CHEATS;
// server.js persists profiles to ./data — wipe it so every test run is hermetic
require("fs").rmSync(path.join(__dirname, "..", "data"), { recursive: true, force: true });

const logs = [];
const realLog = console.log;
console.log = (...a) => { logs.push(a.join(" ")); realLog(...a); }; // tee: capture AND print

require(path.join(__dirname, "..", "server.js"));
assert.ok(connectionHandler, "server registered a connection handler");

/* ---- fake socket ---- */
let fakeSocketIpCounter = 0;
function fakeSocket(id, ip) {
  const s = {
    id, handlers: {}, sent: [], connected: true, _rooms: new Set([id]), // auto-joined to its own id room
    // A distinct fake IP per socket by default — server.js's per-IP connection
    // cap would otherwise see every test socket as the same client (this stub
    // has no real network layer) and start refusing them once a test file
    // creates more than MAX_SOCKETS_PER_IP of them across its whole run. A
    // test can pass an explicit `ip` to deliberately exercise the cap itself.
    handshake: { headers: {}, address: ip || `10.0.0.${++fakeSocketIpCounter}` },
    on(ev, cb) { this.handlers[ev] = cb; },
    emit(ev, payload) { this.sent.push({ ev, payload }); },
    join(r) { this._rooms.add(r); }, leave(r) { this._rooms.delete(r); },
    fire(ev, payload) { return this.handlers[ev](payload); },
    last(ev) { const m = this.sent.filter(x => x.ev === ev); return m.length ? m[m.length - 1].payload : null; },
    all(ev) { return this.sent.filter(x => x.ev === ev).map(x => x.payload); },
    disconnect() { this.connected = false; if (this.handlers.disconnect) this.handlers.disconnect(); }
  };
  socketRegistry.set(id, s);
  connectionHandler(s);
  return s;
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const RULES = require("../lib/rules");

(async () => {
  let passed = 0, failed = 0;
  const t = (name, fn) => Promise.resolve().then(fn)
    .then(() => { passed++; console.log("  ✅ " + name); })
    .catch(e => { failed++; console.error("  ❌ " + name + "\n     " + e.message); });

  /* ================= DAILY: one word at a time, server-timed ================= */
  console.log("\n— daily challenge hardening —");
  const s1 = fakeSocket("sock-daily-1");
  s1.fire("profile_hello", { pid: "testpid_daily_001", name: "Tester", avatar: "🧙" });
  assert.ok(s1.last("profile_data"), "profile loaded");

  await t("daily_start issues exactly ONE word, never the full list", async () => {
    await sleep(1100); // clear the tooFast throttle from profile_hello ordering
    s1.fire("daily_start");
    const w = s1.last("daily_word");
    assert.ok(w, "daily_word emitted");
    assert.strictEqual(typeof w.word, "string");
    assert.strictEqual(w.index, 0);
    assert.strictEqual(w.total, 7);
    assert.ok(!("words" in w), "no full word list in the payload");
    assert.strictEqual(w.fresh, true);
    // the old all-words-upfront event must be gone
    assert.strictEqual(s1.all("daily_words").length, 0);
  });

  let served = [];
  await t("each daily_answer is graded server-side and releases only the next word", async () => {
    for (let i = 0; i < 6; i++) {
      const cur = s1.last("daily_word");
      served.push(cur.word);
      await sleep(300); // rate limit + measurable server-side time
      // answer words 1-5 correctly, word 6 wrong on purpose
      s1.fire("daily_answer", { guess: i === 5 ? "wrongzz" : cur.word.toUpperCase() });
      const next = s1.last("daily_word");
      assert.strictEqual(next.index, i + 1, "server advanced to word " + (i + 2));
      assert.strictEqual(next.dots.length, i + 1);
      assert.strictEqual(next.dots[i], i !== 5, "server graded word " + (i + 1));
    }
  });

  await t("final answer finalizes with server-measured time and correct rewards", async () => {
    const cur = s1.last("daily_word");
    served.push(cur.word);
    await sleep(300);
    s1.fire("daily_answer", { guess: cur.word });
    const res = s1.last("daily_result");
    assert.ok(res, "daily_result emitted");
    assert.strictEqual(res.correct, 6);
    assert.strictEqual(res.outOf, 7);
    assert.strictEqual(res.perfect, false);
    assert.ok(res.elapsedMs > 0 && res.elapsedMs < 60000, "server measured a sane elapsed time: " + res.elapsedMs);
    assert.strictEqual(res.streak, 1, "6/7 keeps the streak alive → streak 1");
    assert.strictEqual(res.results.length, 7);
    assert.strictEqual(res.results[5].correct, false);
    // rewards: 8/correct + streak day 1 bonus, no perfect bonus
    assert.strictEqual(res.coins, res.correct * 8 + res.streakCoins);
    assert.strictEqual(res.lp, 4, "6/7 = good-run LP");
  });

  await t("forged daily_submit / daily_progress events no longer exist", () => {
    assert.strictEqual(s1.handlers["daily_submit"], undefined);
    assert.strictEqual(s1.handlers["daily_progress"], undefined);
  });

  await t("replaying the daily after completion is rejected", async () => {
    await sleep(1100);
    const before = s1.all("daily_word").length;
    s1.fire("daily_start");
    assert.strictEqual(s1.all("daily_word").length, before, "no new word issued");
    assert.ok(s1.last("daily_data").completedToday);
  });

  await t("daily_answer without a started run is rejected", async () => {
    const s = fakeSocket("sock-daily-2");
    s.fire("profile_hello", { pid: "testpid_daily_002", name: "NoRun", avatar: "🦊" });
    await sleep(300);
    s.fire("daily_answer", { guess: "anything" });
    assert.strictEqual(s.all("daily_word").length, 0);
    assert.strictEqual(s.all("daily_result").length, 0);
  });

  await t("mid-run resume re-serves the CURRENT word only, with graded dots", async () => {
    const s = fakeSocket("sock-daily-3");
    s.fire("profile_hello", { pid: "testpid_daily_003", name: "Resumer", avatar: "🐸" });
    await sleep(1100);
    s.fire("daily_start");
    const w0 = s.last("daily_word");
    await sleep(300);
    s.fire("daily_answer", { guess: w0.word }); // answer word 1 correctly, then "leave"
    // fresh socket, same pid = reopened app
    const s2 = fakeSocket("sock-daily-3b");
    s2.fire("profile_hello", { pid: "testpid_daily_003", name: "Resumer", avatar: "🐸" });
    await sleep(1100);
    s2.fire("daily_start");
    const w = s2.last("daily_word");
    assert.strictEqual(w.index, 1, "resumed at word 2");
    assert.deepStrictEqual(w.dots, [true], "prior grading came back");
    assert.strictEqual(w.fresh, false);
    assert.ok(!("words" in w));
  });

  /* ================= settings / names / restore ================= */
  console.log("\n— rooms & trust —");
  await t("update_settings shrugs off hostile payloads in a live room", async () => {
    const host = fakeSocket("sock-host-1");
    host.fire("profile_hello", { pid: "testpid_host_001", name: "Host", avatar: "🧙" });
    await sleep(200);
    host.fire("create_room", { name: "Host", avatar: "🧙", pid: "testpid_host_001", src: "created" });
    assert.ok(host.last("joined"), "room created");
    host.fire("update_settings", { hearts: 9999, turnStyle: "hack", nukes: true, category: "notreal" });
    let room = lastBroadcast("room_update");
    assert.strictEqual(room.settings.hearts, 5, "9999 hearts clamped to 5");
    assert.strictEqual(room.settings.turnStyle, "passed", "bogus enum ignored");
    assert.ok(!("nukes" in room.settings), "unknown key dropped");
    host.fire("update_settings", { hearts: "banana" });
    host.fire("update_settings", { hearts: 2, category: "pokemon" });
    room = lastBroadcast("room_update");
    assert.strictEqual(room.settings.hearts, 2);
    assert.strictEqual(room.settings.category, "pokemon");
    assert.strictEqual(room.players[0].hearts, 2, "player hearts follow the clamped setting");
  });

  await t("startTier sets where the difficulty ladder begins, growth still paces the climb", async () => {
    const host = fakeSocket("sock-tier-1");
    host.fire("profile_hello", { pid: "testpid_tier_001", name: "TierHost", avatar: "🧙" });
    await sleep(200);
    host.fire("create_room", { name: "TierHost", avatar: "🧙", pid: "testpid_tier_001" });
    assert.strictEqual(lastBroadcast("room_update").settings.startTier, "easy", "defaults to easy");
    host.fire("update_settings", { startTier: "not-a-tier" });
    assert.strictEqual(lastBroadcast("room_update").settings.startTier, "easy", "bogus value ignored");
    host.fire("update_settings", { startTier: "hard" });
    assert.strictEqual(lastBroadcast("room_update").settings.startTier, "hard", "valid value accepted");
    await sleep(300);
    host.fire("add_bot", { level: "easy" }); // 2 players so start_game is allowed
    host.fire("start_game");
    assert.strictEqual(lastBroadcast("room_update").tier, "Hard", "game began at the chosen starting tier");
    host.fire("leave_room"); // tears down (no humans left)
  });

  await t("blocklisted display names are filtered in the room", async () => {
    const host = fakeSocket("sock-host-2");
    host.fire("profile_hello", { pid: "testpid_host_002", name: "Clean", avatar: "🧙" });
    await sleep(200);
    host.fire("create_room", { name: "Clean", avatar: "🧙", pid: "testpid_host_002" });
    const code = host.last("joined").code;
    const bad = fakeSocket("sock-bad-1");
    bad.fire("join_room", { code, name: "shithead", avatar: "🦊", pid: "testpid_bad_0001", src: "link" });
    const room = lastBroadcast("room_update");
    const names = room.players.map(p => p.name);
    assert.ok(names.includes("Speller"), "blocked name became Speller: " + JSON.stringify(names));
    assert.ok(!names.some(n => /shit/i.test(n)), "no blocklisted word in the lobby");
  });

  await t("the DEV 'rich' 10k top-up stays gated off without ALLOW_TEST_CHEATS=1", async () => {
    const host = fakeSocket("sock-host-3");
    host.fire("profile_hello", { pid: "testpid_rich_001", name: "rich", avatar: "🧙" });
    await sleep(200);
    host.fire("create_room", { name: "rich", avatar: "🧙", pid: "testpid_rich_001" });
    const prof = host.last("profile_data").profile;
    // The dev shortcut mints 10,000 coins — it must never fire in production.
    assert.notStrictEqual(prof.coins, 10000, "the 10k dev top-up did not fire");
  });

  await t("the 'rich' name easter egg grants exactly 1000 coins, once (not farmable)", async () => {
    const s = fakeSocket("sock-rich-egg");
    s.fire("profile_hello", { pid: "testpid_rich_egg", name: "rich", avatar: "🧙" });
    await sleep(200);
    const prof = s.last("profile_data").profile;
    assert.strictEqual(prof.coins, 1000, "first 'rich' hello grants 1000 coins");
    const egg = s.last("easter_egg");
    assert.ok(egg && Array.isArray(egg.unlocked) && egg.unlocked.some(x => /1000/.test(x)), "an easter_egg event announced the coins");
    // Re-sending profile_hello (reconnect, name re-save) must NOT grant again.
    await sleep(600); // clear the profile_hello throttle
    s.fire("profile_hello", { pid: "testpid_rich_egg", name: "rich", avatar: "🧙" });
    await sleep(50);
    const prof2 = s.last("profile_data").profile;
    assert.strictEqual(prof2.coins, 1000, "a second 'rich' hello does NOT grant again — the coin drop is one-time");
  });

  await t("'cvree' and 'kurbo' names unlock secret profile backgrounds (idempotent)", async () => {
    const s = fakeSocket("sock-egg-bg");
    s.fire("profile_hello", { pid: "testpid_egg_bg", name: "cvree", avatar: "🧙" });
    await sleep(200);
    let prof = s.last("profile_data").profile;
    assert.ok(prof.owned.backgrounds.includes("bg_dev"), "cvree unlocked the Dev Vibes background");
    assert.ok(!prof.owned.backgrounds.includes("bg_mexico"), "cvree did NOT unlock the México background");
    // Rename to kurbo: keeps bg_dev, adds bg_mexico (unlocks stack, never revoke).
    await sleep(600);
    s.fire("profile_hello", { pid: "testpid_egg_bg", name: "kurbo", avatar: "🧙" });
    await sleep(50);
    prof = s.last("profile_data").profile;
    assert.ok(prof.owned.backgrounds.includes("bg_dev") && prof.owned.backgrounds.includes("bg_mexico"), "kurbo added the México background, kept Dev Vibes");
  });

  await t("secret backgrounds can't be bought for 0 coins, nor forged via a backup restore", async () => {
    // Buy attempt: price:null must be refused, never granted for free.
    const buyer = fakeSocket("sock-egg-buy");
    buyer.fire("profile_hello", { pid: "testpid_egg_buy", name: "Buyer", avatar: "🧙" });
    await sleep(200);
    buyer.fire("shop_buy", { itemId: "bg_dev" });
    const res = buyer.last("shop_result");
    assert.ok(res && res.ok === false, "buying a secret background is refused");
    const bp = buyer.last("profile_data").profile;
    assert.ok(!bp.owned.backgrounds.includes("bg_dev"), "the refused secret background was not granted");
    // Forged backup: a brand-new pid supplying owned.backgrounds:[bg_dev] must be dropped.
    const forger = fakeSocket("sock-egg-forge");
    forger.fire("profile_hello", { pid: "testpid_egg_forge", name: "Forger", avatar: "🧙",
      backup: { coins: 50, owned: { backgrounds: ["bg_dev", "bg_mexico", "bg_sunset"] } } });
    await sleep(200);
    const fp = forger.last("profile_data").profile;
    assert.ok(!fp.owned.backgrounds.includes("bg_dev") && !fp.owned.backgrounds.includes("bg_mexico"), "secret backgrounds are stripped from a forged backup");
    assert.ok(fp.owned.backgrounds.includes("bg_sunset"), "a legit (buyable) background in the backup still restores");
  });

  await t("a forged backup restores only capped values", async () => {
    const s = fakeSocket("sock-forge-1");
    s.fire("profile_hello", {
      pid: "testpid_forge_001", name: "Forger", avatar: "🧙",
      backup: { coins: 9_999_999, lp: 9_999_999, wins: 9_999_999, daily: { streak: 99999 } }
    });
    const prof = s.last("profile_data").profile;
    assert.strictEqual(prof.coins, 5000);
    assert.strictEqual(prof.lp, 2000);
    assert.strictEqual(prof.wins, 500);
    assert.strictEqual(prof.daily.streak, 365);
    assert.ok(logs.some(l => l.includes("[restore] pid=testpid_forge_001")), "restore was logged");
  });

  await t("join sources are being counted", () => {
    assert.ok(logs.some(l => l.includes("[join-source] created")), "created counted");
    assert.ok(logs.some(l => l.includes("[join-source] link")), "link join counted");
  });

  /* ================= clean room exit (leave to Daily) ================= */
  console.log("\n— clean room exit —");
  await t("leaving an active room removes you and never sends you the final standings", async () => {
    const stayer = fakeSocket("sock-exit-stay");
    stayer.fire("profile_hello", { pid: "testpid_exit_stay", name: "Stayer", avatar: "🧙" });
    await sleep(200);
    stayer.fire("create_room", { name: "Stayer", avatar: "🧙", pid: "testpid_exit_stay" });
    const code = stayer.last("joined").code;
    const leaver = fakeSocket("sock-exit-leave");
    leaver.fire("profile_hello", { pid: "testpid_exit_leave", name: "Leaver", avatar: "🦊" });
    await sleep(200);
    leaver.fire("join_room", { code, name: "Leaver", avatar: "🦊", pid: "testpid_exit_leave", src: "typed" });
    stayer.fire("start_game"); // 2 humans → a real game
    // The leaver opens Daily → clean exit. This drops the room to 1 alive, ending it.
    broadcasts.length = 0; leaver.sent.length = 0; stayer.sent.length = 0;
    leaver.fire("leave_room");
    const room = lastBroadcast("room_update");
    assert.ok(!room.players.some(p => p.name === "Leaver"), "leaver is gone from room state");
    const go = lastBroadcast("game_over");
    assert.ok(go, "the game ended when the leaver left");
    assert.ok(!go.standings.some(s => s.name === "Leaver"), "leaver is not in the standings");
    assert.strictEqual(go.winnerName, "Stayer");
    // THE fix: the leaver left the socket room first, so game_over never reached them,
    // while the player who stayed did receive it.
    assert.strictEqual(leaver.all("game_over").length, 0, "leaver received NO standings broadcast");
    assert.ok(stayer.all("game_over").length >= 1, "the remaining player did get standings");
    // And no reconnect/resume seat lingers for the leaver.
    stayer.fire("leave_room"); // tidy up (tears the room down — no humans left)
  });

  /* ================= practice bots ================= */
  console.log("\n— practice bots —");
  await t("host can add bots up to 8 total; the 9th is refused", async () => {
    const host = fakeSocket("sock-bot-host");
    host.fire("profile_hello", { pid: "testpid_bot_host", name: "BotBoss", avatar: "🧙" });
    await sleep(200);
    host.fire("create_room", { name: "BotBoss", avatar: "🧙", pid: "testpid_bot_host" });
    for (let i = 0; i < 7; i++) { host.fire("add_bot", { level: ["easy", "medium", "hard"][i % 3] }); await sleep(300); }
    let room = lastBroadcast("room_update");
    assert.strictEqual(room.players.length, 8, "1 human + 7 bots = 8");
    const bots = room.players.filter(p => p.bot);
    assert.strictEqual(bots.length, 7);
    bots.forEach(b => {
      assert.ok(["easy", "medium", "hard"].includes(b.botLevel), "bot carries its level");
      assert.ok(typeof b.avatar === "string" && b.avatar.length, "bot has a robotic avatar");
    });
    assert.strictEqual(new Set(bots.map(b => b.name)).size, 7, "bot names are all distinct");
    host.fire("add_bot", { level: "easy" }); // 9th
    assert.strictEqual(lastBroadcast("room_update").players.length, 8, "cannot exceed 8");
    assert.ok(/full/i.test(host.last("error_msg") || ""), "got a room-full message");
  });

  await t("a lone player cannot start; adding a bot makes it startable", async () => {
    const solo = fakeSocket("sock-bot-solo");
    solo.fire("profile_hello", { pid: "testpid_bot_solo", name: "Solo", avatar: "🧙" });
    await sleep(200);
    solo.fire("create_room", { name: "Solo", avatar: "🧙", pid: "testpid_bot_solo" });
    solo.fire("start_game");
    assert.strictEqual(lastBroadcast("room_update").running, false, "solo start refused");
    assert.ok(/at least 2/i.test(solo.last("error_msg") || ""), "told to add a bot or friend");
    await sleep(300);
    solo.fire("add_bot", { level: "easy" });
    solo.fire("start_game");
    assert.strictEqual(lastBroadcast("room_update").running, true, "1 human + 1 bot starts");
    solo.fire("leave_room"); // tears down (no humans left) → stops bot timers
  });

  await t("a bot takes its turn, can be eliminated, and appears in final standings", async () => {
    const hooks = global.__spellbombTest;
    assert.ok(hooks && typeof hooks.setBotRng === "function", "deterministic test hook present");
    // Force the bot to answer, get it wrong, and do so quickly → it booms on its turn.
    const seq = [0.99, 0.99, 0.0]; let si = 0;
    hooks.setBotRng(() => seq[(si++) % seq.length]);
    // Force the bot to be the FIRST holder: firstPool = [human, bot], rand picks
    // index floor(0.6 * 2) = 1 = the bot.
    const realRandom = Math.random;
    Math.random = () => 0.6;
    try {
      const gh = fakeSocket("sock-botgame");
      gh.fire("profile_hello", { pid: "testpid_botgame", name: "HumanH", avatar: "🧙" });
      gh.fire("create_room", { name: "HumanH", avatar: "🧙", pid: "testpid_botgame" });
      await sleep(300);
      gh.fire("add_bot", { level: "hard" });
      gh.fire("update_settings", { hearts: 1 }); // one boom ends a player
      gh.fire("start_game");
    } finally {
      // startTurn is scheduled (900ms) and reads Math.random for word picks — keep
      // the override until the bot has acted, then restore.
      await sleep(3200);
      Math.random = realRandom;
      hooks.resetBotRng();
    }
    const go = lastBroadcast("game_over");
    assert.ok(go, "the bot game reached game over");
    assert.strictEqual(go.winnerName, "HumanH", "the human outlived the bot");
    assert.strictEqual(go.standings.length, 2, "human + bot both in standings");
    assert.ok(go.standings.some(s => s.name === "HumanH"), "human present");
    const botRow = go.standings.find(s => s.bot);
    assert.ok(botRow, "bot present in standings");
    assert.strictEqual(botRow.botLevel, "hard", "standings carry the bot's difficulty");
    assert.strictEqual(go.standings[0].name, "HumanH", "winner listed first");
    assert.ok(go.standings[1].bot, "the eliminated bot is placed last");
    // Match stats (results-screen "memorable stats"): additive fields, existing shape untouched.
    assert.ok(go.standings.every(s => Number.isFinite(s.correct) && Number.isFinite(s.best)), "every standings row carries correct/best");
    assert.ok(Number.isFinite(go.matchDurationMs) && go.matchDurationMs >= 0, "game_over carries a non-negative matchDurationMs");
    assert.ok(Number.isInteger(go.roundsPlayed) && go.roundsPlayed >= 1, "game_over carries the number of rounds played");
  });

  /* ================= visible bot typing (V5) ================= */
  console.log("\n— visible bot typing —");
  await t("a bot holder streams typing_preview frames before it answers", async () => {
    const hooks = global.__spellbombTest;
    const seq = [0.99, 0.99, 0.0]; let si = 0;
    hooks.setBotRng(() => seq[(si++) % seq.length]);
    const realRandom = Math.random;
    let watcher;
    try {
      watcher = fakeSocket("sock-bottype");
      watcher.fire("profile_hello", { pid: "testpid_bottype", name: "Watcher", avatar: "🧙" });
      watcher.fire("create_room", { name: "Watcher", avatar: "🧙", pid: "testpid_bottype" });
      await sleep(300);
      watcher.fire("add_bot", { level: "hard" });
      watcher.fire("update_settings", { hearts: 1 });
      // Override rng ONLY now: room-code generation loops until it finds an
      // unused code, and a constant rng would spin forever against a code an
      // earlier test's still-open room already owns. The first-holder pick
      // happens 900ms after start_game, so the override still lands the bomb
      // in the bot's hands (floor(0.6 * 2) = index 1 = the bot).
      Math.random = () => 0.6;
      watcher.fire("start_game");
    } finally {
      await sleep(3200);
      Math.random = realRandom;
      hooks.resetBotRng();
    }
    const frames = watcher.all("typing_preview").filter(f => f.playerId && String(f.playerId).startsWith("bot_"));
    assert.ok(frames.length >= 2, "the room saw the bot typing (got " + frames.length + " frames)");
    assert.ok(frames.some(f => (f.text || "").length > 0), "at least one frame had visible text");
    const lens = frames.map(f => (f.text || "").length).filter(n => n > 0);
    assert.ok(Math.max(...lens) > Math.min(...lens) || lens.length === 1, "text builds up over frames");
    assert.ok(frames.every(f => typeof f.name === "string" && f.name.length), "frames carry the bot's name");
    watcher.fire("leave_room");
  });

  /* ================= lifetime leaderboard memory ================= */
  console.log("\n— lifetime leaderboard memory —");
  await t("a one-time solo player appears on the board forever (lp no longer gates)", async () => {
    // testpid_botgame finished exactly ONE solo game (vs a bot) earlier in this
    // run. Under the old lp>0 rule they were invisible; now they must be ranked.
    const back = fakeSocket("sock-lb-return");
    back.fire("profile_hello", { pid: "testpid_botgame", name: "HumanH", avatar: "🧙" });
    await sleep(900);
    back.fire("leaderboard_get");
    const lb = back.last("leaderboard_data");
    assert.ok(lb, "leaderboard responded");
    const meRow = lb.rows.find(r => r.you);
    assert.ok(meRow, "the solo-only player is ON the board");
    assert.strictEqual(meRow.name, "HumanH");
    assert.ok(meRow.lp >= 1, "solo finish granted the token LP (got " + meRow.lp + ")");
    await sleep(1600);
    back.fire("my_rank_get");
    const rank = back.last("my_rank");
    assert.ok(rank && rank.rank >= 1, "my_rank sees the solo player (rank " + (rank && rank.rank) + ")");
  });

  /* ================= leaderboard: top 50 cutoff + TRUE rank beyond it ================= */
  console.log("\n— leaderboard: top 50 + rank beyond the slice —");
  await t("all-time board caps rows at 50, and a #60 player still gets their real rank", async () => {
    // 60 synthetic profiles, all with LP far above anything a real test game
    // grants, ranked #1..#60 by construction (lp descends 1..1).
    for (let i = 0; i < 60; i++) {
      seedLbProfile("synth_lb_" + i, { lp: 900000 - i, name: "Synth" + i });
    }
    invalidateLpBoard();
    const top = fakeSocket("sock-lb-top");
    top.fire("profile_hello", { pid: "synth_lb_0", name: "Synth0", avatar: "🧙" });
    await sleep(300);
    top.fire("leaderboard_get");
    const topLb = top.last("leaderboard_data");
    assert.strictEqual(topLb.rows.length, 50, "rows are capped at the top 50");
    assert.strictEqual(topLb.rows[0].rank, 1);
    assert.strictEqual(topLb.rows[0].you, true);
    assert.strictEqual(topLb.rows[49].rank, 50, "the 50th row is really rank 50");
    assert.ok(topLb.you && topLb.you.rank === 1, "the `you` payload matches — rank 1");
    assert.strictEqual(topLb.rows[0].gamesPlayed, 3, "row carries gamesPlayed for the card");
    assert.strictEqual(topLb.rows[0].bestStreak, 5, "row carries bestStreak for the card");

    const outside = fakeSocket("sock-lb-outside");
    outside.fire("profile_hello", { pid: "synth_lb_59", name: "Synth59", avatar: "🦊" });
    await sleep(300);
    outside.fire("leaderboard_get");
    const outLb = outside.last("leaderboard_data");
    assert.strictEqual(outLb.rows.length, 50, "still exactly 50 rows — the list itself never grows");
    assert.ok(outLb.rows.every(r => !r.you), "the #60 player is not among the visible rows");
    assert.ok(outLb.you, "a `you` payload exists even though they're off the visible list");
    assert.strictEqual(outLb.you.rank, 60, "their TRUE rank — the old bug capped this at 0");
    assert.strictEqual(outLb.you.name, "Synth59");
    assert.strictEqual(outLb.you.lp, 900000 - 59);

    // Clean up: these giant-LP synthetic profiles only need to exist for this
    // test. A later saveProfiles() call (any subsequent test creating a NEW
    // profile) snapshots the WHOLE map to ./data/profiles.json — leaving them
    // in would permanently bury a real local dev server's leaderboard under
    // 60 fake #1-60 entries the next time someone runs `node server.js`.
    for (let i = 0; i < 60; i++) profiles().delete("synth_lb_" + i);
    invalidateLpBoard();
  });

  await t("daily board caps rows at 50 and also reports a true rank beyond it", async () => {
    const today = RULES.todayKey();
    for (let i = 0; i < 55; i++) {
      seedLbProfile("synth_daily_" + i, {
        lp: 0, name: "Daily" + i,
        daily: { lastDate: today, startedDate: today, startedAt: Date.now(), streak: 1, total: 7,
          bestDate: today, bestCorrect: 7, bestMs: 1000, todayCorrect: 7, todayMs: 1000 + i, progress: null }
      });
    }
    const last = fakeSocket("sock-lb-daily-last");
    // slowest of the 55 (highest todayMs) → guaranteed last place among them
    last.fire("profile_hello", { pid: "synth_daily_54", name: "Daily54", avatar: "🐢" });
    await sleep(300);
    last.fire("daily_leaderboard_get");
    const dl = last.last("daily_leaderboard_data");
    assert.strictEqual(dl.rows.length, 50, "daily rows are ALSO capped at 50");
    assert.ok(dl.rows.every(r => !r.you), "rank 55 isn't in the visible top 50");
    assert.ok(dl.you, "the daily board also reports a `you` when you're off the list");
    assert.strictEqual(dl.you.rank, 55);
    assert.strictEqual(dl.you.correct, 7);
    assert.strictEqual(dl.you.ms, 1000 + 54);

    // Same cleanup reasoning as the all-time test above — these are also
    // gamesPlayed>0, so they'd otherwise ride along into the all-time board too.
    for (let i = 0; i < 55; i++) profiles().delete("synth_daily_" + i);
    invalidateLpBoard();
  });

  await t("a player who never played has no rank on either board — no crash, no false entry", async () => {
    const ghost = fakeSocket("sock-lb-ghost");
    ghost.fire("profile_hello", { pid: "testpid_never_ranked_001", name: "NeverPlayed", avatar: "👻" });
    await sleep(300);
    ghost.fire("leaderboard_get");
    const lb = ghost.last("leaderboard_data");
    assert.strictEqual(lb.you, null, "no all-time rank for a profile that never finished a game");
    await sleep(300);
    ghost.fire("daily_leaderboard_get");
    const dl = ghost.last("daily_leaderboard_data");
    assert.strictEqual(dl.you, null, "no daily rank for a profile that hasn't finished today's daily");
  });

  /* ================= reactions: emotes & quick responses ================= */
  console.log("\n— reactions: emotes & quick responses —");
  // Shared fixture: emoteHost + emoteGuest in one room, outsider alone in another.
  const emoteHost = fakeSocket("sock-em-host");
  emoteHost.fire("profile_hello", { pid: "testpid_em_host1", name: "EmoteHost", avatar: "🧙" });
  await sleep(200);
  emoteHost.fire("create_room", { name: "EmoteHost", avatar: "🧙", pid: "testpid_em_host1" });
  const emoteCode = emoteHost.last("joined").code;
  const emoteGuest = fakeSocket("sock-em-guest");
  emoteGuest.fire("join_room", { code: emoteCode, name: "EmoteGuest", avatar: "🦊", pid: "testpid_em_guest", src: "typed" });
  const outsider = fakeSocket("sock-em-outside");
  outsider.fire("profile_hello", { pid: "testpid_em_outsdr", name: "Outsider", avatar: "🐸" });
  await sleep(1600);
  outsider.fire("create_room", { name: "Outsider", avatar: "🐸", pid: "testpid_em_outsdr" });

  await t("a default quick response broadcasts to the room — and ONLY the room", async () => {
    emoteHost.fire("send_emote", { id: "qr_goodspell" });
    const got = emoteGuest.last("emote");
    assert.ok(got, "roommate received the emote");
    assert.strictEqual(got.kind, "quick");
    assert.strictEqual(got.text, "Good spell!");
    assert.strictEqual(got.name, "EmoteHost");
    assert.ok(emoteHost.last("emote"), "sender sees their own bubble too");
    assert.strictEqual(outsider.all("emote").length, 0, "a different room heard nothing");
  });

  await t("custom text cannot be sent: unknown ids are denied, smuggled text is discarded", async () => {
    await sleep(1600); // clear cooldown
    const before = emoteGuest.all("emote").length;
    emoteHost.fire("send_emote", { id: "hey guys custom message!!" });
    assert.strictEqual(emoteGuest.all("emote").length, before, "free text never broadcast");
    assert.strictEqual((emoteHost.last("emote_denied") || {}).reason, "invalid");
    await sleep(1600);
    emoteHost.fire("send_emote", { id: "qr_haha", text: "<img onerror=alert(1)>", emoji: "☠️" });
    const got = emoteGuest.last("emote");
    assert.strictEqual(got.text, "Haha!", "broadcast text is catalog-resolved, not the client's");
    assert.strictEqual(got.emoji, "😂", "broadcast emoji is catalog-resolved too");
  });

  await t("emote spam is rate-limited per player", async () => {
    await sleep(1600);
    const before = emoteGuest.all("emote").length;
    emoteHost.fire("send_emote", { id: "qr_wow" });   // lands
    emoteHost.fire("send_emote", { id: "qr_oops" });  // inside cooldown → denied
    emoteHost.fire("send_emote", { id: "em_wave" });  // still inside → denied
    assert.strictEqual(emoteGuest.all("emote").length, before + 1, "only the first send got through");
    assert.strictEqual((emoteHost.last("emote_denied") || {}).reason, "cooldown");
    // a DIFFERENT player is not throttled by the host's cooldown
    emoteGuest.fire("send_emote", { id: "qr_haha" });
    assert.strictEqual(emoteGuest.all("emote").length, before + 2, "per-player, not per-room");
  });

  await t("a locked (not-yet-earned) emote is refused; a starter works with zero stats", async () => {
    await sleep(1600);
    const before = emoteGuest.all("emote").length;
    emoteHost.fire("send_emote", { id: "em_crown" }); // legendary, requires 30 LP, unearned
    assert.strictEqual(emoteGuest.all("emote").length, before, "locked emote never broadcast");
    assert.strictEqual((emoteHost.last("emote_denied") || {}).reason, "locked");
    await sleep(1600);
    emoteHost.fire("send_emote", { id: "em_wave" }); // starter, equipped by default
    const got = emoteGuest.last("emote");
    assert.ok(got && got.kind === "emote" && got.id === "em_wave", "starter emote broadcast");
    assert.strictEqual(got.effect, "pop", "broadcast carries the shared lightweight effect");
    for (const e of emoteGuest.all("emote")) assert.ok(!("anim" in e) && !("price" in e), "no stale fields: " + JSON.stringify(e));
  });

  await t("migration: a legacy profile (no emotes/botWins field) gets the starter loadout, earned stays locked, old data untouched", async () => {
    const pid = "testpid_em_legacy1";
    profiles().set(pid, {
      v: 2, id: pid, name: "Legacy", createdAt: 1000, lastPlayed: 5000,
      wins: 7, gamesPlayed: 12, bestStreak: 3, totalCorrect: 88,
      survivals: 4, eliminations: 8, lp: 40, coins: 233,
      owned: { avatars: ["av_bee"], frames: [], bombs: [], arrows: [] }, // no .emotes key, no .botWins at all
      equipped: { avatar: "av_bee", frame: "none", bomb: "classic", arrow: "classic" }, // no .emotes loadout either
      daily: { lastDate: null, startedDate: null, startedAt: 0, streak: 0, total: 0,
               bestDate: null, bestCorrect: 0, bestMs: null, todayCorrect: 0, todayMs: null, progress: null }
    });
    const s = fakeSocket("sock-em-legacy");
    s.fire("profile_hello", { pid, name: "Legacy", avatar: "🐝" }); // triggers getProfile's migration path
    await sleep(200);
    const migrated = profiles().get(pid);
    assert.ok(Array.isArray(migrated.owned.emotes), "legacy owned.emotes array now exists (empty, no purchases to honor)");
    assert.ok(migrated.botWins && typeof migrated.botWins === "object", "botWins stat bucket added");
    assert.deepStrictEqual(migrated.equipped.emotes, ["em_wave", "em_thumbs", "em_heart"], "starter loadout defaulted in");
    // pre-existing data is byte-identical — migration only ADDS fields
    assert.strictEqual(migrated.wins, 7); assert.strictEqual(migrated.coins, 233);
    assert.strictEqual(migrated.lp, 40); assert.strictEqual(migrated.totalCorrect, 88);
    assert.deepStrictEqual(migrated.owned.avatars, ["av_bee"]);
    // this profile already has wins:7 and lp:40 — em_confetti (1 win) and em_crown (30 lp) should read as unlocked
    s.fire("create_room", { name: "Legacy", avatar: "🐝", pid });
    const prof = s.last("profile_data").profile;
    assert.ok(prof.emoteState.unlocked.includes("em_confetti"), "1+ win already unlocks Confetti retroactively");
    assert.ok(prof.emoteState.unlocked.includes("em_crown"), "40 LP already unlocks Crowned retroactively");
  });

  await t("emotes cannot be bought — shop_buy refuses with a clean, specific message", async () => {
    const s = fakeSocket("sock-em-nobuy");
    s.fire("profile_hello", { pid: "testpid_em_nobuy1", name: "NoBuy", avatar: "🐸",
      backup: { coins: 50000, owned: {}, equipped: {} } }); // even with a lot of coins (capped to 5000 on restore)
    await sleep(1600);
    s.fire("create_room", { name: "NoBuy", avatar: "🐸", pid: "testpid_em_nobuy1" });
    s.fire("shop_buy", { itemId: "em_confetti" });
    const res = s.last("shop_result");
    assert.strictEqual(res.ok, false, "purchase refused regardless of balance");
    assert.ok(/can't be bought/i.test(res.error), "clean message: " + res.error);
    assert.ok(/win 1 game/i.test(res.error), "message names the actual unlock condition: " + res.error);
    assert.strictEqual(profileCoins("testpid_em_nobuy1"), 5000, "coins untouched (still at the capped restore value) — no accidental deduction");
    assert.ok(!ownsEmote("testpid_em_nobuy1", "em_confetti"), "not granted");
  });

  await t("winning a game unlocks a win-gated emote immediately (no reconnect needed)", async () => {
    const winner = fakeSocket("sock-em-winner");
    winner.fire("profile_hello", { pid: "testpid_em_winner1", name: "Winner", avatar: "🐸" });
    const loser = fakeSocket("sock-em-loser");
    await sleep(1600);
    winner.fire("create_room", { name: "Winner", avatar: "🐸", pid: "testpid_em_winner1" });
    const code = winner.last("joined").code;
    loser.fire("join_room", { code, name: "Loser", avatar: "🦊", pid: "testpid_em_loser01", src: "typed" });
    await sleep(300);
    winner.fire("update_settings", { hearts: 1 });
    winner.fire("start_game");
    await sleep(500);
    // force the outcome: eliminate the loser, leave winner alive
    const room = global.__spellbombTest.rooms.get(code);
    const loserP = room.players.find(p => p.name === "Loser");
    loserP.hearts = 0; loserP.alive = false;
    room.eliminationOrder.push(loserP.id);
    grantGameRewardsForTest(room);
    await sleep(200);
    const fresh = profiles().get("testpid_em_winner1"); // read live server state directly — a second create_room would be rate-limited (tooFast) and silently no-op
    assert.ok(fresh.wins >= 1, "a win was recorded");
    assert.ok(RULES.unlockedEmoteIds(fresh).includes("em_confetti"), "Confetti (1 win) unlocked right after the game, no reconnect");
  });

  await t("beating a specific bot tier unlocks its emote (beatBot unlock type)", async () => {
    const s = fakeSocket("sock-em-botbeat");
    s.fire("profile_hello", { pid: "testpid_em_botbeat", name: "BotBeater", avatar: "🐸" });
    await sleep(1600);
    s.fire("create_room", { name: "BotBeater", avatar: "🐸", pid: "testpid_em_botbeat" });
    s.fire("add_bot", { level: "medium" });
    s.fire("update_settings", { hearts: 1 });
    const code = s.last("joined").code;
    const room = global.__spellbombTest.rooms.get(code);
    s.fire("start_game");
    await sleep(500);
    const bot = room.players.find(p => p.bot);
    bot.hearts = 0; bot.alive = false;
    room.eliminationOrder.push(bot.id);
    grantGameRewardsForTest(room);
    await sleep(200);
    const fresh = profiles().get("testpid_em_botbeat");
    assert.ok(fresh.botWins.medium >= 1, "botWins.medium incremented");
    assert.ok(RULES.unlockedEmoteIds(fresh).includes("em_clown"), "Clownery (beat a Nerd Bot) unlocked");
  });

  await t("equip loadout: can equip up to 3, the 4th is rejected server-side (sanitized, not just UI-blocked)", async () => {
    const s = fakeSocket("sock-em-loadout");
    // seed a profile that has already earned several emotes, directly, to
    // test the equip cap independent of the unlock tests above
    const pid = "testpid_em_loadout1";
    s.fire("profile_hello", { pid, name: "Loadout", avatar: "🐸" });
    await sleep(1600);
    profiles().set(pid, { ...profiles().get(pid), wins: 5, lp: 50, gamesPlayed: 20, totalCorrect: 200, bestStreak: 10, eliminations: 20, botWins: { medium: 1, hard: 1 } });
    s.fire("create_room", { name: "Loadout", avatar: "🐸", pid });
    // try to equip 5 unlocked emotes at once — server must cap at 3
    s.fire("equip", { type: "emotes", value: ["em_confetti", "em_fire", "em_skull", "em_popcorn", "em_mind"] });
    await sleep(200);
    const prof = profiles().get(pid);
    assert.strictEqual(prof.equipped.emotes.length, 3, "capped at MAX_EQUIPPED_EMOTES even though 5 were unlocked and requested");
    assert.deepStrictEqual(prof.equipped.emotes, ["em_confetti", "em_fire", "em_skull"], "first 3 in requested order, extras dropped");
  });

  await t("equip loadout: a locked or unknown id in the request is silently dropped, never equipped", async () => {
    const pid = "testpid_em_loadout2";
    const s = fakeSocket("sock-em-loadout2");
    s.fire("profile_hello", { pid, name: "Loadout2", avatar: "🐸" });
    await sleep(1600);
    s.fire("create_room", { name: "Loadout2", avatar: "🐸", pid }); // 0 stats — only starters unlocked
    s.fire("equip", { type: "emotes", value: ["em_crown", "totally-fake-id", "em_wave"] });
    await sleep(200);
    const prof = profiles().get(pid);
    assert.deepStrictEqual(prof.equipped.emotes, ["em_wave"], "locked em_crown and the fake id both dropped");
  });

  await t("only equipped emotes are sendable — unequipping one immediately blocks it, even though it stays unlocked", async () => {
    const pid = "testpid_em_toggle1";
    const s = fakeSocket("sock-em-toggle");
    s.fire("profile_hello", { pid, name: "Toggle", avatar: "🐸" });
    await sleep(1600);
    profiles().set(pid, { ...profiles().get(pid), wins: 5 }); // unlocks em_confetti
    s.fire("create_room", { name: "Toggle", avatar: "🐸", pid });
    s.fire("equip", { type: "emotes", value: ["em_wave", "em_confetti"] });
    await sleep(200);
    s.fire("send_emote", { id: "em_confetti" });
    assert.ok(s.last("emote"), "equipped + unlocked → sendable");
    await sleep(1600);
    s.fire("equip", { type: "emotes", value: ["em_wave"] }); // unequip confetti
    await sleep(200);
    s.fire("send_emote", { id: "em_confetti" });
    assert.strictEqual((s.last("emote_denied") || {}).reason, "locked", "unequipped emote is refused even though still unlocked by stats");
  });

  await t("emotes never touch game state: turn, hearts, round, holder all unchanged", async () => {
    await sleep(1600);
    emoteHost.fire("start_game"); // 2 humans → real game
    await sleep(1400);            // startTurn fires at ~900ms
    const turnBefore = lastBroadcast("turn_start");
    assert.ok(turnBefore, "game reached a live turn");
    const roomBefore = lastBroadcast("room_update");
    const updatesBefore = broadcasts.filter(b => b.ev === "room_update").length;
    const boomsBefore = broadcasts.filter(b => b.ev === "boom").length;
    emoteGuest.fire("send_emote", { id: "qr_closeone" }); // react mid-turn
    await sleep(250);
    assert.ok(emoteHost.last("emote"), "the reaction itself arrived");
    const turnAfter = lastBroadcast("turn_start");
    const roomAfter = lastBroadcast("room_update");
    assert.strictEqual(turnAfter, turnBefore, "no new turn started");
    assert.strictEqual(broadcasts.filter(b => b.ev === "room_update").length, updatesBefore, "no room_update emitted by the emote");
    assert.strictEqual(broadcasts.filter(b => b.ev === "boom").length, boomsBefore, "no boom triggered");
    assert.deepStrictEqual(
      roomAfter.players.map(p => ({ h: p.hearts, a: p.alive })),
      roomBefore.players.map(p => ({ h: p.hearts, a: p.alive })),
      "hearts and alive flags untouched");
    assert.strictEqual(roomAfter.round, roomBefore.round, "round untouched");
    emoteHost.fire("leave_room"); emoteGuest.fire("leave_room");
  });

  /* ================= persistent memory fields ================= */
  console.log("\n— persistent memory —");
  await t("profiles gain survivals / eliminations / lastPlayed, preserving old data", async () => {
    const s = fakeSocket("sock-mem-1");
    s.fire("profile_hello", { pid: "testpid_mem_001", name: "Memo", avatar: "🧙" });
    const prof = s.last("profile_data").profile;
    assert.strictEqual(prof.survivals, 0);
    assert.strictEqual(prof.eliminations, 0);
    assert.ok("lastPlayed" in prof, "lastPlayed field present");
    // existing fields still there (nothing clobbered by the migration)
    assert.ok("coins" in prof && "wins" in prof && "daily" in prof);
  });

  /* ================= round timer: server-authoritative roundElapsedMs ================= */
  console.log("\n— round timer (elapsed time for THIS round, not the room's lifetime) —");
  await t("roundElapsedMs stays at 0 in the lobby, starts live on start_game, freezes on game_over, resets on rematch", async () => {
    const host = fakeSocket("sock-timer-1");
    host.fire("profile_hello", { pid: "testpid_timer_01", name: "Timer", avatar: "🧙" });
    await sleep(1600); // create_room throttle
    host.fire("create_room", { name: "Timer", avatar: "🧙", pid: "testpid_timer_01" });
    const first = host.last("room_update");
    assert.ok(first && Number.isFinite(first.roundElapsedMs), "room_update includes numeric roundElapsedMs");
    assert.strictEqual(first.roundElapsedMs, 0, "no round has started yet — clock reads 00:00");
    assert.strictEqual(first.roundRunning, false, "not running before start_game");

    // Adding a bot (a routine lobby action) must NOT start the clock.
    host.fire("add_bot", { level: "easy" });
    const afterBot = host.last("room_update");
    assert.strictEqual(afterBot.roundElapsedMs, 0, "still 00:00 — only active gameplay starts the count");
    assert.strictEqual(afterBot.roundRunning, false);

    host.fire("update_settings", { hearts: 1 }); // one boom ends the round quickly, below
    const hooks = global.__spellbombTest;
    const seq = [0.99, 0.99, 0.0]; let si = 0;
    hooks.setBotRng(() => seq[(si++) % seq.length]);
    const realRandom = Math.random;
    Math.random = () => 0.6; // deterministic first holder = the bot (see the game_over test above)
    try {
      host.fire("start_game");
      await sleep(300);
      const running = broadcasts.filter(b => b.ev === "room_update").map(b => b.payload).filter(p => p.code === first.code).pop();
      assert.strictEqual(running.roundRunning, true, "start_game sets the round running");
      assert.ok(running.roundElapsedMs < 2000, "reset to (near) 00:00 by the fresh round, not carried over from the lobby");

      await sleep(700);
      const later = broadcasts.filter(b => b.ev === "room_update").map(b => b.payload).filter(p => p.code === first.code).pop();
      assert.ok(later.roundElapsedMs >= running.roundElapsedMs + 600, `elapsed grows with real time while running (${running.roundElapsedMs} → ${later.roundElapsedMs})`);

      // Let the bot boom and end the game.
      await sleep(2500);
    } finally {
      Math.random = realRandom;
      hooks.resetBotRng();
    }
    const go = lastBroadcast("game_over");
    assert.ok(go, "the round ended");
    const overState = broadcasts.filter(b => b.ev === "room_update").map(b => b.payload).filter(p => p.code === first.code).pop();
    assert.strictEqual(overState.roundRunning, false, "frozen — game_over stops the clock");
    const frozenAt = overState.roundElapsedMs;
    assert.ok(Number.isFinite(frozenAt) && frozenAt > 0, "froze at a real elapsed value, not reset to 0");
    await sleep(400);
    const stillFrozen = broadcasts.filter(b => b.ev === "room_update").map(b => b.payload).filter(p => p.code === first.code).pop();
    assert.strictEqual(stillFrozen.roundElapsedMs, frozenAt, "a paused round does not keep counting on its own");

    // Rematch: play_again returns to the lobby (host + bot are still seated from
    // the last game), a fresh start_game resets the clock again.
    host.fire("play_again");
    host.fire("update_settings", { hearts: 3 });
    host.fire("start_game");
    await sleep(300);
    const rematch = broadcasts.filter(b => b.ev === "room_update").map(b => b.payload).filter(p => p.code === first.code).pop();
    assert.strictEqual(rematch.roundRunning, true, "rematch is running again");
    assert.ok(rematch.roundElapsedMs < 2000, "rematch resets back to (near) 00:00, not continuing the previous round's time");

    host.fire("leave_room");
  });

  await t("a brand-new room starts its round clock at 0 too (independent per room)", async () => {
    const host = fakeSocket("sock-timer-2");
    host.fire("profile_hello", { pid: "testpid_timer_02", name: "Timer2", avatar: "🧙" });
    await sleep(1600);
    host.fire("create_room", { name: "Timer2", avatar: "🧙", pid: "testpid_timer_02" });
    const fresh = host.last("room_update");
    assert.strictEqual(fresh.roundElapsedMs, 0, "new room, round clock at 00:00");
    assert.strictEqual(fresh.roundRunning, false);
    host.fire("leave_room");
  });

  await t("a per-IP connection cap refuses sockets past the limit, from a fresh IP a new one connects fine", async () => {
    const floodIp = "203.0.113.9";
    const sockets = [];
    for (let i = 0; i < 40; i++) sockets.push(fakeSocket(`sock-flood-${i}`, floodIp));
    assert.ok(sockets.every(s => s.connected !== false), "the first 40 from one IP all stay connected");
    const over = fakeSocket("sock-flood-41", floodIp);
    assert.strictEqual(over.connected, false, "the 41st socket from the SAME IP is disconnected");
    const fresh = fakeSocket("sock-flood-fresh", "203.0.113.10");
    assert.notStrictEqual(fresh.connected, false, "a socket from a DIFFERENT IP is unaffected by another IP's cap");
    sockets.forEach(s => s.fire("leave_room"));
  });

  console.log(`\n${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
})();
