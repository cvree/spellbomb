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
  // set() is the trust-proxy call; the rest are route/middleware registrations
  // this harness deliberately never drives (it exercises socket handlers, not
  // HTTP). They only need to exist and swallow their arguments.
  express: Object.assign(() => ({ set() {}, use() {}, get() {}, post() {} }), {
    static: () => (req, res, next) => {},
    json: () => (req, res, next) => {}      // the Discord token route's body parser
  }),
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
/* Everyone Spells dictation: the studio-voice token, and NOT the text, since
   every player is graded on this exact word. The token must resolve to the
   round's word on the server. (Text only travels when no recording exists.) */
function assertSpeaksWord(ev, word, msg) {
  assert.ok(ev, msg + " (no speak_word)");
  const VOICE = require("../lib/voice.js");
  if (ev.say) {
    assert.ok(!("word" in ev), msg + ": Everyone Spells must not send the word as text");
    const entry = VOICE._tokens.get(ev.say);
    assert.ok(entry && entry.word === word, msg + ": the token resolves to the round's word");
  } else {
    assert.strictEqual(ev.word, word, msg + " (no recording, so the text is the fallback)");
  }
}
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
const ECON = require("../lib/economy");
const CATALOG = require("../lib/reward-catalog");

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
    // rewards: gold/correct + streak day 1 bonus, no perfect bonus
    assert.strictEqual(res.coins, res.correct * ECON.GOLD.dailyPerCorrect + res.streakCoins);
    assert.strictEqual(res.lp, ECON.LP.dailyGood, "6/7 = good-run LP");
    // …and the Daily Chest itself: 6 correct clears the 4-of-7 bar.
    assert.ok(Array.isArray(res.chests) && res.chests.some(c => c.chest === "daily"),
      "a Daily Chest was awarded immediately on completion: " + JSON.stringify(res.chests));
    assert.strictEqual(res.profile.chests.daily, 1, "the chest is in the inventory, unopened, with no timer on it");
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

  /* ---- the host's live difficulty override ----
     The tier ladder is monotonic and untouchable by design. `set_tier` is the
     one sanctioned exception, and it is gated on the room having turned CHAOS
     EVENTS ON — that switch is the room agreeing that the rules may move.
     These pin every side of that gate, because the whole safety argument is
     the gate. */
  await t("set_tier is refused outright while chaos events are off", async () => {
    const host = fakeSocket("sock-settier-1");
    host.fire("profile_hello", { pid: "testpid_settier_01", name: "NoChaos", avatar: "🧙" });
    await sleep(200);
    host.fire("create_room", { name: "NoChaos", avatar: "🧙", pid: "testpid_settier_01" });
    assert.strictEqual(lastBroadcast("room_update").settings.chaos, "off", "chaos defaults OFF for a fresh room");
    host.fire("add_bot", { level: "easy" });
    host.fire("start_game");
    assert.strictEqual(lastBroadcast("room_update").tier, "Easy");
    host.fire("set_tier", { tier: "evil" });
    assert.strictEqual(lastBroadcast("room_update").tier, "Easy", "no chaos, no override");
    host.fire("leave_room");
  });

  await t("with chaos on the host can move the tier in BOTH directions, mid-match", async () => {
    const host = fakeSocket("sock-settier-2");
    host.fire("profile_hello", { pid: "testpid_settier_02", name: "Chaos", avatar: "🧙" });
    await sleep(200);
    host.fire("create_room", { name: "Chaos", avatar: "🧙", pid: "testpid_settier_02" });
    host.fire("update_settings", { chaos: "on" });
    host.fire("add_bot", { level: "easy" });
    host.fire("start_game");
    assert.strictEqual(lastBroadcast("room_update").tier, "Easy");
    host.fire("set_tier", { tier: "evil" });
    assert.strictEqual(lastBroadcast("room_update").tier, "Evil", "the host raised it");
    // Coming back DOWN is the part the ordinary ladder can never do — this is
    // the whole reason setTier exists as an explicit override.
    await sleep(450); // clear the set_tier rate limit
    host.fire("set_tier", { tier: "easy" });
    assert.strictEqual(lastBroadcast("room_update").tier, "Easy", "and lowered it again");
    await sleep(450);
    host.fire("set_tier", { tier: "not-a-tier" });
    assert.strictEqual(lastBroadcast("room_update").tier, "Easy", "a bogus tier is a no-op");
    host.fire("leave_room");
  });

  await t("a non-host cannot set the tier, even in a chaos room", async () => {
    const host = fakeSocket("sock-settier-3");
    host.fire("profile_hello", { pid: "testpid_settier_03", name: "ChaosHost", avatar: "🧙" });
    await sleep(200);
    host.fire("create_room", { name: "ChaosHost", avatar: "🧙", pid: "testpid_settier_03" });
    const code = host.last("joined").code;
    host.fire("update_settings", { chaos: "on" });
    const guest = fakeSocket("sock-settier-3b");
    guest.fire("join_room", { code, name: "Guest", avatar: "🦊", pid: "testpid_settier_03b", src: "link" });
    host.fire("start_game");
    assert.strictEqual(lastBroadcast("room_update").tier, "Easy");
    guest.fire("set_tier", { tier: "evil" });
    assert.strictEqual(lastBroadcast("room_update").tier, "Easy", "only the host may reach in");
    host.fire("leave_room"); guest.fire("leave_room");
  });

  /* ---- the duplicate milestone ----
     50 duplicates converted to gold earns one legendary background, once,
     ever. Both idempotency layers matter: the ledger claim AND the ownership
     check, because the checker re-runs on every single chest opening. */
  await t("the duplicate milestone grants its background exactly once, at the threshold", async () => {
    const ECON = require("../lib/economy");
    const hook = global.__spellbombTest;
    const host = fakeSocket("sock-dupes-1");
    host.fire("profile_hello", { pid: "testpid_dupes_001", name: "Unlucky", avatar: "🧙" });
    await sleep(200);
    const prof = profiles().get("testpid_dupes_001");
    assert.ok(prof, "profile exists");
    assert.strictEqual(prof.dupesConverted, 0, "a fresh profile has converted nothing");

    prof.dupesConverted = ECON.DUPLICATE_MILESTONE - 1;
    assert.strictEqual(hook.awardDuplicateMilestone(prof), null, "one short of the threshold pays nothing");
    assert.ok(!prof.owned.backgrounds.includes(ECON.DUPLICATE_MILESTONE_ITEM), "and grants nothing");

    prof.dupesConverted = ECON.DUPLICATE_MILESTONE;
    const won = hook.awardDuplicateMilestone(prof);
    assert.ok(won && won.id === ECON.DUPLICATE_MILESTONE_ITEM, "the threshold pays out: " + JSON.stringify(won));
    assert.strictEqual(won.rarity, "legendary", "it is a legendary");
    assert.ok(prof.owned.backgrounds.includes(ECON.DUPLICATE_MILESTONE_ITEM), "and it lands in the inventory");

    prof.dupesConverted += 500;
    assert.strictEqual(hook.awardDuplicateMilestone(prof), null, "re-checking never pays twice");
    assert.strictEqual(prof.owned.backgrounds.filter(id => id === ECON.DUPLICATE_MILESTONE_ITEM).length, 1,
      "and never duplicates the entry");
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
    // The dev shortcut mints 400,000 gold + chests — it must never fire in production.
    assert.notStrictEqual(prof.coins, 400000, "the dev top-up did not fire");
    assert.strictEqual(prof.chests.ultra, 0, "the dev chest grant did not fire either");
  });

  await t("the LIVE secret name codes fire in production — no flag needed", async () => {
    // ALLOW_TEST_CHEATS is deleted for this whole file (see the top), which is
    // exactly the production configuration. These codes are rolled out, so
    // they must work HERE, with the flag off.
    const live = global.__spellbombTest.LIVE_NAME_CODES;
    assert.ok(live.length >= 10, "sanity: the real live list is being read");
    let n = 0;
    const seen = {};
    for (const name of live) {
      const s = fakeSocket("sock-livecode-" + (n++));
      const pid = "testpid_livecode_" + name;
      s.fire("profile_hello", { pid, name, avatar: "🧙" });
      await sleep(60);
      s.fire("create_room", { name, avatar: "🧙", pid, src: "created" });
      // profile_data is emitted when the socket is seated, BEFORE the code
      // runs — the grant rides on profile_update. Read the authoritative
      // profile rather than whichever payload happened to be last.
      seen[name] = profiles().get(pid);
      assert.ok(s.last("profile_update"), `"${name}": should have pushed a profile_update`);
      // A found secret announces itself, the same way the older name eggs do.
      const egg = s.last("easter_egg");
      assert.ok(egg && Array.isArray(egg.unlocked) && egg.unlocked.length,
        `"${name}": should have announced what it granted`);
    }
    assert.strictEqual(seen.moneyman.coins, 50000, "moneyman paid out in production");
    assert.strictEqual(seen.bugatti.coins, 100000, "bugatti paid out in production");
    assert.strictEqual(seen.bigchest.chests.ultra, 2, "bigchest granted chests in production");
    assert.strictEqual(seen.jackpot.chests.ultra, 5, "jackpot granted chests in production");
    assert.ok(seen.collector.owned.backgrounds.length > 0, "collector granted cosmetics in production");
  });

  await t("…but the dev-only codes stay dead without the flag", async () => {
    const devOnly = global.__spellbombTest.NAME_CODE_NAMES
      .filter(n => !global.__spellbombTest.LIVE_NAME_CODES.includes(n));
    assert.deepStrictEqual(devOnly, ["resetme"], "resetme is the only code held back");
    const s = fakeSocket("sock-devonly-resetme");
    const pid = "testpid_devonly_resetme";
    s.fire("profile_hello", { pid, name: "resetme", avatar: "🧙" });
    await sleep(60);
    // Give the profile something a reset would destroy, then try to reset it.
    const prof = profiles().get(pid);
    prof.coins = 4242;
    s.fire("create_room", { name: "resetme", avatar: "🧙", pid, src: "created" });
    assert.strictEqual(profiles().get(pid).coins, 4242,
      "resetme must not wipe a real player's profile in production");
  });

  await t("NO name code can move the leaderboard, with the flag off either", async () => {
    // The same invariant test/dev-cheats.test.js runs with the flag ON. The
    // board is not just LP: gamesPlayed is all-time ELIGIBILITY and
    // wins/totalCorrect are compareRows TIEBREAKERS, and a placement mints
    // real prizes — so a code that nudged any of them would be paying people.
    const PERIODLIB2 = require("../lib/period");
    const FIELDS = global.__spellbombTest.LEADERBOARD_FIELDS;
    const SEED = { lp: 1234, wins: 7, gamesPlayed: 22, totalCorrect: 310, bestStreak: 9 };
    const ids = { daily: PERIODLIB2.periodId("daily"), weekly: PERIODLIB2.periodId("weekly") };
    let n = 0;
    for (const name of global.__spellbombTest.NAME_CODE_NAMES) {
      const s = fakeSocket("sock-boardguard-" + (n++));
      const pid = "testpid_boardguard_" + name;
      s.fire("profile_hello", { pid, name: "SeedPlayer", avatar: "🧙" });
      await sleep(60);
      const prof = profiles().get(pid);
      Object.assign(prof, SEED);
      prof.seasons = {
        daily: { [ids.daily]: { lp: 50, wins: 1, correct: 5, games: 1, firstAt: 1, lastAt: 1 } },
        weekly: { [ids.weekly]: { lp: 90, wins: 2, correct: 9, games: 2, firstAt: 1, lastAt: 1 } }
      };
      const seasonsBefore = JSON.stringify(prof.seasons);
      s.fire("create_room", { name, avatar: "🧙", pid, src: "created" });
      for (const f of FIELDS)
        assert.strictEqual(prof[f], SEED[f], `"${name}" moved ${f}: ${SEED[f]} → ${prof[f]}`);
      assert.strictEqual(JSON.stringify(prof.seasons), seasonsBefore, `"${name}" moved the season ladders`);
    }
  });

  await t("the 'rich' name easter egg grants exactly the configured gold, once (not farmable)", async () => {
    const EGG = RULES.NAME_EASTER_EGGS.rich.coins;
    const s = fakeSocket("sock-rich-egg");
    s.fire("profile_hello", { pid: "testpid_rich_egg", name: "rich", avatar: "🧙" });
    await sleep(200);
    const prof = s.last("profile_data").profile;
    assert.strictEqual(prof.coins, EGG, "first 'rich' hello grants the configured gold");
    const egg = s.last("easter_egg");
    assert.ok(egg && Array.isArray(egg.unlocked) && egg.unlocked.length, "an easter_egg event announced the gold");
    // Re-sending profile_hello (reconnect, name re-save) must NOT grant again.
    await sleep(600); // clear the profile_hello throttle
    s.fire("profile_hello", { pid: "testpid_rich_egg", name: "rich", avatar: "🧙" });
    await sleep(50);
    const prof2 = s.last("profile_data").profile;
    assert.strictEqual(prof2.coins, EGG, "a second 'rich' hello does NOT grant again — the gold drop is one-time");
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

  /* ================= turn loop: which seat gets the bomb next ================= */
  await t("a boom passes the bomb one seat clockwise, not to a random survivor", async () => {
    // The bomb's path is a promise the table reads off the seating. A correct
    // spell always moved it one seat along; a MISS used to draw a random name
    // out of the survivors, so the one moment everyone is watching — the reset
    // right after an explosion — was the one moment the order stopped meaning
    // anything. Three humans, because with two players "clockwise" and
    // "anyone but the exploder" are the same seat and prove nothing.
    const socks = ["cw-a", "cw-b", "cw-c"].map((n, i) => {
      const s = fakeSocket("sock-" + n);
      s.fire("profile_hello", { pid: "testpid_" + n, name: "Seat" + i, avatar: "🧙" });
      return s;
    });
    await sleep(220);
    socks[0].fire("create_room", { name: "Seat0", avatar: "🧙", pid: "testpid_cw-a" });
    const code = socks[0].last("joined").code;
    socks[1].fire("join_room", { code, name: "Seat1", avatar: "🦊", pid: "testpid_cw-b", src: "typed" });
    socks[2].fire("join_room", { code, name: "Seat2", avatar: "🐸", pid: "testpid_cw-c", src: "typed" });
    await sleep(220);
    socks[0].fire("start_game");
    await sleep(1500);

    const room = global.__spellbombTest.rooms.get(code);
    assert.ok(room && room.turn, "a turn is live");
    const holderId = room.turn.playerId;
    const seat = room.players.findIndex(p => p.id === holderId);
    const expected = room.players[(seat + 1) % room.players.length].id;
    assert.notStrictEqual(expected, holderId, "the next seat is somebody else");

    room.turn.deadline = Date.now() - 1;   // the fuse is out — this is a real miss
    // Boom → next word: the 150 ms ticker notices the dead fuse, then the room
    // holds still for BOOM_PAUSE_MS so the table can read the reveal. Read the
    // real constant rather than restating it — a longer pause must not turn
    // into a mystery failure here.
    await sleep(400 + global.__spellbombTest.BOOM_PAUSE_MS);

    assert.ok(room.turn, "the next turn started");
    assert.strictEqual(room.turn.playerId, expected,
      "after a boom the bomb must land on the very next seat, not a random one");
    socks.forEach(s => s.fire("leave_room"));
  });

  /* ================= turn loop: the holder can vanish ================= */
  await t("the fuse running out on a player who already left does not crash the server", async () => {
    // REGRESSION (critical): timeoutTurn/explodeBomb dereferenced the holder,
    // who can already be gone — kicked, left, or dropped inside the final tick
    // of their own turn. The TypeError landed inside a setInterval, and the
    // process-level uncaughtException handler calls process.exit(1): one
    // player leaving at the wrong moment took EVERY room on the server down.
    // If this regresses, this test does not merely fail — the runner dies.
    const a = fakeSocket("sock-vanish-a");
    a.fire("profile_hello", { pid: "testpid_vanish_a", name: "Stayer", avatar: "\ud83e\uddd9" });
    await sleep(200);
    a.fire("create_room", { name: "Stayer", avatar: "\ud83e\uddd9", pid: "testpid_vanish_a" });
    const code = a.last("joined").code;
    const b = fakeSocket("sock-vanish-b");
    b.fire("profile_hello", { pid: "testpid_vanish_b", name: "Vanisher", avatar: "\ud83e\udd8a" });
    await sleep(200);
    b.fire("join_room", { code, name: "Vanisher", avatar: "\ud83e\udd8a", pid: "testpid_vanish_b", src: "typed" });
    await sleep(200);
    a.fire("start_game");
    await sleep(1600);

    const room = global.__spellbombTest.rooms.get(code);
    assert.ok(room && room.turn, "a turn is live");
    const holderId = room.turn.playerId;
    // Rip the holder out of the seat list WITHOUT touching room.turn — exactly
    // the state removePlayerNow/kick could leave behind mid-turn.
    room.players = room.players.filter(p => p.id !== holderId);
    room.turn.deadline = Date.now() - 1;        // fuse is already out
    await sleep(900);                            // let the 150ms ticker run over it

    assert.ok(global.__spellbombTest.rooms.get(code), "the room survived");
    assert.ok(!room.turn || room.turn.playerId !== holderId,
      "the dead player no longer holds a live turn");
    a.fire("leave_room"); b.fire("leave_room");
  });

  /* ================= Everyone Spells: playable, and still secret ================= */
  await t("Everyone Spells gives the room a letter count, a replay, and a lock-in — but never anyone's letters", async () => {
    // The mode used to send ONE spoken word and nothing else: no length, no
    // way to hear it again, and no sign that a submitted answer had landed.
    // Everything added here has to stay on the right side of one line — the
    // room may learn the SHAPE of an answer, never its spelling. Reading a
    // better answer off another player's preview and retyping yours would end
    // the mode outright, since answers stay editable until the deadline.
    const a = fakeSocket("sock-es-a"), b = fakeSocket("sock-es-b");
    a.fire("profile_hello", { pid: "testpid_es_a", name: "EsA", avatar: "🧙" });
    b.fire("profile_hello", { pid: "testpid_es_b", name: "EsB", avatar: "🦊" });
    await sleep(220);
    a.fire("create_room", { name: "EsA", avatar: "🧙", pid: "testpid_es_a" });
    const code = a.last("joined").code;
    b.fire("join_room", { code, name: "EsB", avatar: "🦊", pid: "testpid_es_b", src: "typed" });
    await sleep(220);
    a.fire("update_settings", { turnStyle: "everyone", hearts: 3, startTier: "easy", growth: "normal", chaos: "off", category: "mix" });
    await sleep(120);
    a.fire("start_game");
    await sleep(1400);

    const room = global.__spellbombTest.rooms.get(code);
    assert.ok(room && room.es, "an Everyone Spells round is live");
    const word = room.es.word;

    const hint = a.last("word_hint");
    assert.ok(hint && hint.length === word.length,
      "the room is told how many letters the word has — it used to be told nothing");

    // Re-listen: private to the asker, and it really is the round's word.
    const spokenBefore = a.sent.filter(m => m.ev === "speak_word").length;
    const bSpokenBefore = b.sent.filter(m => m.ev === "speak_word").length;
    a.fire("request_repeat");
    await sleep(60);
    assert.strictEqual(a.sent.filter(m => m.ev === "speak_word").length, spokenBefore + 1,
      "asking for the word again gets it again in this mode");
    assertSpeaksWord(a.last("speak_word"), word, "…and it is this round's word");
    assert.strictEqual(b.sent.filter(m => m.ev === "speak_word").length, bSpokenBefore,
      "the replay is private — the rest of the table hears nothing");

    // A preview crossing the room carries a length and no letters.
    a.fire("typing_preview", { text: word.slice(0, 3) });
    await sleep(60);
    const prev = b.last("typing_preview");
    assert.ok(prev && prev.masked === true, "previews are masked in this mode");
    assert.strictEqual(prev.text, "", "no letters cross the wire");
    assert.strictEqual(prev.length, 3, "…only how many were typed");

    // Submitting is announced as a fact, not as an answer.
    a.fire("submit_answer", { text: word });
    await sleep(60);
    const lock = b.last("es_locked");
    assert.ok(lock, "the room is told an answer went in");
    assert.strictEqual(lock.playerId, a.id, "…and by whom");
    assert.strictEqual(lock.answered, 1, "…and how many are in");
    assert.ok(lock.of >= 2, "…out of how many are playing");
    const folded = global.__spellbombTest.normalizeAnswer(word);
    const wire = JSON.stringify(lock).toLowerCase();
    assert.ok(!wire.includes(word.toLowerCase()) && !wire.includes(folded),
      "the answer itself is NOT in the lock-in broadcast");
    // The answer is still editable — that is exactly why letters must not leak.
    assert.strictEqual(room.es.answers.get(a.id), folded, "the server stored it");

    a.fire("leave_room"); b.fire("leave_room");
  });

  await t("dropping out of an Everyone Spells round and coming back puts you back INTO it", async () => {
    // resumeSeat only ever resynced room.turn. In Everyone Spells there is no
    // room.turn — the round lives on room.es — so a player whose connection
    // blipped came back to an arena with no word, no countdown and no way to
    // answer, and lost the round for nothing. A spectator walking in got the
    // full catch-up; the person actually holding the seat got none of it.
    const a = fakeSocket("sock-esrc-a"), b = fakeSocket("sock-esrc-b");
    a.fire("profile_hello", { pid: "testpid_esrc_a", name: "EsrcA", avatar: "🧙" });
    b.fire("profile_hello", { pid: "testpid_esrc_b", name: "EsrcB", avatar: "🦊" });
    await sleep(220);
    a.fire("create_room", { name: "EsrcA", avatar: "🧙", pid: "testpid_esrc_a" });
    const code = a.last("joined").code;
    b.fire("join_room", { code, name: "EsrcB", avatar: "🦊", pid: "testpid_esrc_b", src: "typed" });
    await sleep(220);
    a.fire("update_settings", { turnStyle: "everyone", hearts: 3, startTier: "easy", growth: "normal", chaos: "off", category: "mix" });
    await sleep(120);
    a.fire("start_game");
    await sleep(1400);

    const room = global.__spellbombTest.rooms.get(code);
    assert.ok(room && room.es, "an Everyone Spells round is live");
    const word = room.es.word, deadline = room.es.deadline;

    // B answers, then drops mid-round.
    b.fire("submit_answer", { text: word });
    await sleep(60);
    b.disconnect();
    await sleep(80);
    assert.strictEqual(room.players.find(p => p.profileId === "testpid_esrc_b").connected, false,
      "the seat is held, not freed");

    // …and reconnects while the same round is still running.
    const b2 = fakeSocket("sock-esrc-b2");
    b2.fire("rejoin_room", { code, pid: "testpid_esrc_b" });
    await sleep(120);
    assert.ok(b2.last("joined") && b2.last("joined").rejoined, "the seat came back");

    const open = b2.last("typing_open");
    assert.ok(open, "the round is reopened for them — this used to arrive never");
    assert.strictEqual(open.everyone, true, "…as an Everyone Spells round");
    assert.strictEqual(open.deadline, deadline,
      "…on the round's ORIGINAL deadline, so their bar resumes rather than restarting");
    assert.ok(open.deadline - open.now < room.es.totalMs,
      "…which is by now less than a full round away");
    assert.ok(Number.isFinite(open.now), "the server's clock rides along, as it must for any deadline");

    const start = b2.last("es_round_start");
    assert.ok(start && start.turnTime === room.es.totalMs / 1000,
      "the full round length comes too — both numbers are needed to draw a part-spent bar");
    assert.ok(b2.last("word_hint") && b2.last("word_hint").length === word.length,
      "the length is resent (what the client does with it is the player's setting)");
    assertSpeaksWord(b2.last("speak_word"), word, "and they hear the word they missed");

    // Their answer survived, and they are told so — es_round_start has just
    // reset their client to "not sent", which would otherwise have them
    // retyping an answer the server is already holding.
    const folded = global.__spellbombTest.normalizeAnswer(word);
    assert.strictEqual(room.es.answers.get(b2.id), folded, "the stored answer moved to the new socket");
    const lock = b2.last("es_locked");
    assert.ok(lock && lock.playerId === b2.id, "…and they are told it is still in");
    const wire = JSON.stringify(lock).toLowerCase();
    assert.ok(!wire.includes(word.toLowerCase()) && !wire.includes(folded),
      "still without the answer itself crossing the wire");

    a.fire("leave_room"); b2.fire("leave_room");
  });

  await t("the results screen stands for 40 seconds, and says so with the server's own number", async () => {
    // The countdown on the client used to be its own hardcoded 15 kept in step
    // with the server's by hand. Now the server sends the number it will
    // actually fire on, so the two cannot disagree.
    //
    // Forty, not twenty-one: the standings, the rewards card, the match stats
    // and a chest cinematic all have to fit inside this window, and the old
    // one pulled the room away in the middle of them. Both modes read the same
    // constant, so Word Rush gets the same room to breathe.
    const { LOBBY_RETURN_MS } = global.__spellbombTest;
    assert.strictEqual(LOBBY_RETURN_MS, 40000, "the results screen gets 40 seconds");
    const js = require("fs").readFileSync(path.join(__dirname, "..", "public", "js", "game.js"), "utf8");
    assert.ok(/game_over".*lobbyReturnMs/s.test(js.slice(js.indexOf('socket.on("game_over"'), js.indexOf('socket.on("game_over"') + 400)),
      "the client reads the duration off game_over rather than hardcoding one");
  });

  /* ================= answer normalisation ================= */
  await t("accented words are answerable without the accents (and still with them)", async () => {
    const { normalizeAnswer } = global.__spellbombTest;
    // REGRESSION: the Spanish pack ships 22 diacritic-carrying words. The bomb
    // DICTATES the word — nothing on screen warns you an accent is coming —
    // and a US/UK keyboard cannot produce one without a compose sequence, so
    // every one of those words used to be a guaranteed heart loss.
    const pairs = [["dia", "d\u00eda"], ["nino", "ni\u00f1o"], ["television", "televisi\u00f3n"],
                   ["celebracion", "celebraci\u00f3n"], ["electrodomestico", "electrodom\u00e9stico"]];
    for (const [plain, accented] of pairs) {
      assert.strictEqual(normalizeAnswer(plain), normalizeAnswer(accented),
        "typing '" + plain + "' must grade the same as '" + accented + "'");
      assert.strictEqual(normalizeAnswer("  " + accented.toUpperCase() + " "), normalizeAnswer(plain),
        "case and surrounding whitespace are normalised too");
    }
    assert.strictEqual(normalizeAnswer("Rhythm"), "rhythm", "ordinary words are untouched");
    assert.strictEqual(normalizeAnswer(null), "", "null guesses do not throw");
    assert.notStrictEqual(normalizeAnswer("cat"), normalizeAnswer("cot"), "still grades real misspellings wrong");
  });

  /* ================= live typing telemetry ================= */
  console.log("\n— live typing telemetry: WPM and accuracy, while it still matters —");
  await t("WPM and accuracy are computed from the server's own counters, and refuse to guess", async () => {
    const { livePlayerWpm, livePlayerAccuracy } = global.__spellbombTest;
    // No evidence at all → no number. The client draws a dash for null, and
    // that is the point: one word in is not a typing speed, and a made-up 0
    // on the board next to a real 74 is worse than nothing at all.
    assert.strictEqual(livePlayerWpm({}), null, "a player with no feats has no speed");
    assert.strictEqual(livePlayerAccuracy({}), null, "a player with no feats has no accuracy");
    assert.strictEqual(livePlayerWpm({ _feats: { charsTyped: 0, answerMs: 8000 } }), null,
      "time spent with nothing typed is not a speed");
    assert.strictEqual(livePlayerWpm({ _feats: { charsTyped: 25, answerMs: 300 } }), null,
      "a sub-second sample is noise, not a measurement");
    assert.strictEqual(livePlayerAccuracy({ _feats: { passes: 0, misses: 0 } }), null,
      "nothing attempted, nothing to be accurate about");

    // 25 characters in 30 seconds = 5 "words" in half a minute = 10 wpm.
    assert.strictEqual(livePlayerWpm({ _feats: { charsTyped: 25, answerMs: 30000 } }), 10,
      "five characters to a word, over the time actually spent answering");
    assert.strictEqual(livePlayerAccuracy({ _feats: { passes: 3, misses: 1 } }), 75,
      "accuracy is passes over everything attempted");
    assert.strictEqual(livePlayerAccuracy({ _feats: { passes: 4, misses: 0 } }), 100, "a clean match is 100%");

    // A wildly implausible figure is thrown away rather than shipped: a clock
    // that jumped, or a turn whose window was mis-measured, must not mint a
    // 4,000 wpm world record on somebody's card.
    assert.strictEqual(livePlayerWpm({ _feats: { charsTyped: 4000, answerMs: 1000 } }), null,
      "an impossible speed is discarded, not broadcast");
  });

  await t("every room_update carries each player's live speed and accuracy, and a rematch resets them", async () => {
    const a = fakeSocket("sock-tele-a"), b = fakeSocket("sock-tele-b");
    a.fire("profile_hello", { pid: "testpid_tele_a", name: "TeleA", avatar: "\ud83e\uddd9" });
    b.fire("profile_hello", { pid: "testpid_tele_b", name: "TeleB", avatar: "\ud83e\udd8a" });
    await sleep(220);
    a.fire("create_room", { name: "TeleA", avatar: "\ud83e\uddd9", pid: "testpid_tele_a" });
    const code = a.last("joined").code;
    b.fire("join_room", { code, name: "TeleB", avatar: "\ud83e\udd8a", pid: "testpid_tele_b", src: "typed" });
    await sleep(220);

    const first = a.last("room_update");
    assert.ok(first && first.players.length === 2, "both players are in the room");
    for (const p of first.players) {
      assert.ok("wpm" in p && "acc" in p, "the payload carries both telemetry fields");
      assert.strictEqual(p.wpm, null, "a lobby has no speed yet");
      assert.strictEqual(p.acc, null, "a lobby has no accuracy yet");
    }

    // Hand the room a finished match's worth of counters, then prove that
    // starting a NEW match wipes them: inheriting the last game's speed would
    // make the readout a lie from the first word of every rematch.
    const room = global.__spellbombTest.rooms.get(code);
    room.players[0]._feats = { passes: 3, misses: 1, charsTyped: 25, answerMs: 30000 };
    a.fire("start_game");
    await sleep(400);
    const fresh = global.__spellbombTest.rooms.get(code).players[0];
    assert.ok(!fresh._feats || !fresh._feats.charsTyped,
      "start_game clears the per-match counters behind the readout");
    a.fire("leave_room"); b.fire("leave_room");
    await sleep(120);
  });

  await t("a boom holds the room still long enough to read the reveal — a pass does not", async () => {
    const { PASS_PAUSE_MS, BOOM_PAUSE_MS } = global.__spellbombTest;
    // These two gaps do different jobs and must not drift into each other. A
    // pass is a BEAT: the bomb moves and the next word starts before the table
    // notices the seam. A boom is a MOMENT: the client is putting the correct
    // spelling on screen next to what the player actually wrote, and the next
    // word must not be spoken over the top of it.
    assert.ok(BOOM_PAUSE_MS > PASS_PAUSE_MS * 2,
      "the boom pause is meaningfully longer than a pass, not a rounding difference");
    assert.ok(BOOM_PAUSE_MS >= 2250,
      "it must outlast the compact explosion-reveal card the client shows (2250ms)");
    assert.ok(BOOM_PAUSE_MS <= 3500,
      "…and stay a beat, not an intermission somebody checks their phone through");
  });

  /* ================= reward drops (over real sockets) =================
     The socket surface of the reward system: what a client may ask for, what
     it may assert (nothing), and what comes back. The pure logic is covered in
     test/rewards.test.js; these are the wire contracts. */
  console.log("\n— reward drops —");
  const PERIODLIB = require("../lib/period.js");
  const RANKING = require("../lib/ranking.js");

  /* Seed a FINISHED period this profile competed in, the way real play would
     have. Written through the ranking service's own shape so the fixture can
     never drift from what the server actually reads. */
  function seedClosedPeriod(prof, type, periodId, sc) {
    RANKING.ensureSeasons(prof);
    prof.seasons[type][periodId] = { lp: sc.lp, wins: sc.wins, correct: sc.correct, games: sc.games || 1, firstAt: 0, lastAt: 0 };
  }
  const closedDaily = () => PERIODLIB.previousPeriodId("daily", PERIODLIB.periodId("daily"));
  const closedWeekly = () => PERIODLIB.previousPeriodId("weekly", PERIODLIB.periodId("weekly"));

  await t("rewards_get returns your own standings and never anyone else's score", async () => {
    const s = fakeSocket("sock-drop-1");
    s.fire("profile_hello", { pid: "testpid_drop_1", name: "Dropper", avatar: "🧙" });
    await sleep(700);
    s.fire("rewards_get");
    await sleep(250);
    const d = s.last("rewards_data");
    assert.ok(d, "rewards_data responded");
    assert.ok(Array.isArray(d.pending), "pending grants are a list");
    assert.ok(Array.isArray(d.history), "history is a list");
    assert.ok(d.standings && d.standings.alltime && d.standings.daily && d.standings.weekly,
      "all THREE scopes are reported — the original bug was only ever showing two");
    assert.ok(d.ladders && d.ladders.daily && d.ladders.weekly, "both reward ladders are published");
    assert.ok(Array.isArray(d.achievements) && d.achievements.length >= 60, "achievements ride along");
    for (const scope of ["daily", "weekly"]) {
      const st = d.standings[scope];
      assert.strictEqual(typeof st.periodId, "string", scope + " carries a server-derived period id");
      assert.ok(st.settlesInMs > 0, scope + " reports when it settles");
      assert.strictEqual(st.minLp, d.ladders[scope].minLp,
        scope + " shows the SAME entry bar it is judged against");
      // The visible top-10 is public by design, but it must never carry ids.
      for (const row of st.top) {
        assert.ok(!("id" in row) && !("profileId" in row), scope + " leaked a profile id");
        assert.strictEqual(typeof row.lp, "number");
      }
    }
  });

  await t("a forged claim is refused, and the reward value is never client-supplied", async () => {
    const s = fakeSocket("sock-drop-2");
    s.fire("profile_hello", { pid: "testpid_drop_2", name: "Forger2", avatar: "🦊" });
    await sleep(700);
    // Invent a grant that was never minted, with a fat payout attached.
    s.fire("rewards_claim", { id: "leaderboard:weekly:weekly:2026-W31:testpid_drop_2:w1", gold: 999999, chest: "ultra" });
    await sleep(250);
    const r = s.last("rewards_result");
    assert.ok(r && r.ok === false, "a grant that was never minted must be refused");
    assert.strictEqual(profileCoins("testpid_drop_2"), 0, "no gold was minted by the forged claim");
    const prof = profiles().get("testpid_drop_2");
    assert.strictEqual(Object.values(prof.chests || {}).reduce((a, b) => a + b, 0), 0, "no chest was minted");
  });

  await t("an earned drop pays exactly once over the wire, then disappears", async () => {
    const pid = "testpid_drop_3";
    const s = fakeSocket("sock-drop-3");
    s.fire("profile_hello", { pid, name: "Winner3", avatar: "🐸" });
    await sleep(700);
    const prof = profiles().get(pid);
    const period = closedDaily();
    seedClosedPeriod(prof, "daily", period, { lp: 5000, wins: 9, correct: 40, games: 6 });
    const before = prof.coins;

    s.fire("rewards_get");
    await sleep(300);
    const data = s.last("rewards_data");
    const mine = data.pending.filter(g => g.periodId === period && g.periodType === "daily");
    assert.strictEqual(mine.length, 1, "the finished period settled into exactly one grant");
    const grant = mine[0];
    assert.strictEqual(grant.leaderboardRank, 1, "sole entrant on that day ranked 1st");
    assert.ok(grant.contents.gold > 0 && Object.keys(grant.contents.chests).length, "rank 1 pays gold and a chest");
    const chestId = Object.keys(grant.contents.chests)[0];
    const chestN = grant.contents.chests[chestId];
    const chestBefore = (prof.chests && prof.chests[chestId]) || 0;

    s.fire("rewards_claim", { id: grant.grantId });
    await sleep(300);
    const r1 = s.last("rewards_result");
    assert.ok(r1.ok, "the claim paid: " + (r1.error || ""));
    const coinsAfter = profileCoins(pid);
    assert.ok(coinsAfter >= before + grant.contents.gold, "gold landed");
    assert.strictEqual(prof.chests[chestId], chestBefore + chestN, "the chest landed exactly once");

    // Hammer it: double clicks, a duplicated socket, a reconnect mid-claim.
    for (let i = 0; i < 6; i++) { s.fire("rewards_claim", { id: grant.grantId }); await sleep(60); }
    const s2 = fakeSocket("sock-drop-3b");
    s2.fire("profile_hello", { pid, name: "Winner3", avatar: "🐸" });
    await sleep(700);
    s2.fire("rewards_claim", { id: grant.grantId });
    await sleep(300);
    assert.strictEqual(prof.chests[chestId], chestBefore + chestN, "a chest was granted twice");

    s2.fire("rewards_get");
    await sleep(250);
    const after = s2.last("rewards_data");
    assert.ok(!after.pending.some(g => g.grantId === grant.grantId), "the claimed grant is still being advertised");
    assert.ok(after.history.some(g => g.grantId === grant.grantId), "…and it is missing from the history");
  });

  await t("claim-all sweeps every waiting drop in one atomic payout", async () => {
    const pid = "testpid_drop_4";
    const s = fakeSocket("sock-drop-4");
    s.fire("profile_hello", { pid, name: "Sweeper", avatar: "🦊" });
    await sleep(700);
    const prof = profiles().get(pid);
    seedClosedPeriod(prof, "daily", closedDaily(), { lp: 4000, wins: 5, correct: 30, games: 5 });
    seedClosedPeriod(prof, "weekly", closedWeekly(), { lp: 9000, wins: 12, correct: 90, games: 14 });
    const before = prof.coins;

    s.fire("rewards_get"); await sleep(300);
    const waiting = s.last("rewards_data").pending;
    assert.ok(waiting.length >= 2, "both a daily and a weekly grant are waiting (got " + waiting.length + ")");
    const expectedGold = waiting.reduce((a, g) => a + g.contents.gold, 0);

    s.fire("rewards_claim_all"); await sleep(350);
    const r = s.last("rewards_result");
    assert.ok(r.ok, "claim-all paid");
    assert.strictEqual(r.claimed.length, waiting.length, "every waiting grant was claimed");
    assert.ok(r.totals.gold >= expectedGold, "the reported total covers the sum of the grants");
    assert.strictEqual(profileCoins(pid), before + r.totals.gold, "gold landed once");

    const afterFirst = profileCoins(pid);
    s.fire("rewards_claim_all"); await sleep(300);
    assert.strictEqual(profileCoins(pid), afterFirst, "the second sweep paid again");
    assert.strictEqual(r.profile.pendingDropCount !== undefined, true, "the profile carries a pending count for the UI");
  });

  await t("match LP accrues into the live season buckets — one award, both boards", async () => {
    const pid = "testpid_drop_5";
    const s = fakeSocket("sock-drop-5");
    s.fire("profile_hello", { pid, name: "Accruer", avatar: "🧙" });
    await sleep(700);
    const prof = profiles().get(pid);
    const dayId = PERIODLIB.periodId("daily"), weekId = PERIODLIB.periodId("weekly");
    const beforeDaily = (RANKING.seasonScore(prof, "daily", dayId) || {}).lp || 0;
    const room = stagedMatch({ humans: [{ pid, name: "Accruer" }], bots: ["easy"], winnerIdx: 0 });
    grantGameRewardsForTest(room);
    await sleep(200);
    const day = RANKING.seasonScore(prof, "daily", dayId);
    const week = RANKING.seasonScore(prof, "weekly", weekId);
    assert.ok(day && day.lp > beforeDaily, "the day's bucket did not move");
    assert.ok(week, "the week's bucket was not created");
    assert.strictEqual(day.lp, week.lp, "a first match should credit the day and the week identically");
  });

  await t("the header badge, the Leaderboard page and Reward Drops all report the SAME rank", async () => {
    const pid = "testpid_drop_6";
    const s = fakeSocket("sock-drop-6");
    s.fire("profile_hello", { pid, name: "Consistent", avatar: "🐸" });
    await sleep(700);
    const room = stagedMatch({ humans: [{ pid, name: "Consistent" }], bots: ["easy"], winnerIdx: 0 });
    grantGameRewardsForTest(room);
    await sleep(200);

    s.fire("my_rank_get"); await sleep(200);
    const badge = s.last("my_rank");
    s.fire("leaderboard_get", { scope: "alltime" }); await sleep(200);
    const page = s.last("leaderboard_data");
    s.fire("rewards_get"); await sleep(300);
    const rewards = s.last("rewards_data");

    assert.ok(badge.rank > 0, "the header badge has a rank");
    assert.strictEqual(page.you.rank, badge.rank, "Leaderboard page disagrees with the header badge");
    assert.strictEqual(rewards.standings.alltime.rank, badge.rank, "Reward Drops disagrees with the header badge");
  });

  await t("each board scope is throttled apart, so switching tabs is never swallowed", async () => {
    const s = fakeSocket("sock-drop-7");
    s.fire("profile_hello", { pid: "testpid_drop_7", name: "Scoper", avatar: "🦊" });
    await sleep(700);
    for (const scope of ["alltime", "daily", "weekly"]) {
      s.fire("leaderboard_get", { scope });
      await sleep(60);
      // Flicking between tabs must not silently drop the second request and
      // leave the previous board's rows under the new board's heading.
      assert.strictEqual(s.last("leaderboard_data").scope, scope, scope + " request was swallowed or substituted");
    }
    await sleep(600);
    s.fire("leaderboard_get", { scope: "nonsense" });
    await sleep(150);
    assert.strictEqual(s.last("leaderboard_data").scope, "alltime", "an unknown scope falls back to all-time");
  });

  await t("a player off a board is told WHY, instead of just vanishing", async () => {
    const s = fakeSocket("sock-drop-8");
    s.fire("profile_hello", { pid: "testpid_drop_8", name: "Curious", avatar: "🐢" });
    await sleep(700);
    s.fire("leaderboard_get", { scope: "daily" });
    await sleep(250);
    const d = s.last("leaderboard_data");
    assert.strictEqual(d.you, null, "not on today's board");
    assert.ok(d.youMissing && typeof d.youMissing.text === "string" && d.youMissing.text.length > 20,
      "the page must explain the absence — this is the sentence the bug report was missing");
    assert.match(d.youMissing.text, /today/i, "…and it must say which board it is talking about");
  });

  /* ================= streak-driven difficulty ================= */
  await t("a streak accelerates BOTH the clock ladder and the word depth", async () => {
    const { streakBand } = global.__spellbombTest;
    // A clean run used to be worth exactly as much as a scrappy one: every
    // correct answer moved progress by 1 and mastery by a flat amount, so a
    // lobby rattling off twelve words in a row climbed no faster than one
    // squeaking past every turn.
    const cold = streakBand(0), warm = streakBand(5), hot = streakBand(8), blazing = streakBand(14);
    assert.strictEqual(cold.progress, 1, "a cold lobby still advances at the base rate");
    assert.strictEqual(cold.mastery, 1, "a cold lobby gets no mastery bonus");
    assert.ok(warm.progress > cold.progress, "5-streak climbs faster than 0");
    assert.ok(hot.progress > warm.progress, "8-streak climbs faster than 5");
    assert.ok(blazing.progress > hot.progress, "12+ climbs faster still");
    assert.ok(blazing.mastery >= 2, "a long run roughly doubles word-depth gain");
    // Monotonic in both channels — no band may ever be a downgrade.
    let prev = null;
    for (const n of [0, 3, 5, 7, 8, 11, 12, 20]) {
      const b = streakBand(n);
      if (prev) {
        assert.ok(b.progress >= prev.progress, "progress must not fall at streak " + n);
        assert.ok(b.mastery >= prev.mastery, "mastery must not fall at streak " + n);
      }
      prev = b;
    }
    assert.strictEqual(streakBand(-5).progress, 1, "a negative/garbage streak falls back to the base band");
  });

  await t("a player's OWN streak reaches for deeper shelves", async () => {
    const DIFF = require("../lib/difficulty.js");
    const at = (tier, mastery = 0) => { const p = DIFF.createProgression({}); p.tier = tier; p.mastery = mastery; p.depthFloor = 1; return p; };
    const obscurityWeights = (o) => DIFF.obscurityWeights(at(o.tier, o.mastery), { holderStreak: o.holderStreak });
    // The room-wide mastery number can stay lukewarm while one player quietly
    // runs away with the game — they used to keep getting everyone else's
    // words. Their own run now pulls the deep shelves toward them.
    const base = obscurityWeights({ tier: 2, mastery: 0, holderStreak: 0 });
    const onFire = obscurityWeights({ tier: 2, mastery: 0, holderStreak: 10 });
    const deep = w => (w[3] || 0) + (w[4] || 0);
    const shallow = w => (w[1] || 0) + (w[2] || 0);
    assert.ok(deep(onFire) > deep(base),
      `a personal streak must raise deep-shelf weight (${deep(base)} -> ${deep(onFire)})`);
    assert.ok(shallow(onFire) < shallow(base),
      `...and lower the easy-shelf weight (${shallow(base)} -> ${shallow(onFire)})`);
    // Below the threshold nothing changes — this is earned, not ambient.
    const barely = obscurityWeights({ tier: 2, mastery: 0, holderStreak: 2 });
    assert.deepStrictEqual(barely, base, "a 2-streak is not yet a streak");
  });

  await t("Medium and Hard actually ask for harder words than Easy", async () => {
    const DIFF = require("../lib/difficulty.js");
    const at = (tier, mastery = 0) => { const p = DIFF.createProgression({}); p.tier = tier; p.mastery = mastery; p.depthFloor = 1; return p; };
    const obscurityWeights = (o) => DIFF.obscurityWeights(at(o.tier, o.mastery), { holderStreak: o.holderStreak });
    // The tier NAME must match what the tier asks of you. Medium used to draw
    // 30% of its words from shelf 1 — the same trivial pool as Easy — so it
    // was really just Easy with a shorter clock.
    const mean = w => {
      const tot = Object.values(w).reduce((a, b) => a + b, 0);
      return Object.entries(w).reduce((a, [k, v]) => a + Number(k) * v, 0) / tot;
    };
    const easy = mean(obscurityWeights({ tier: 0, mastery: 0, holderStreak: 0 }));
    const medium = mean(obscurityWeights({ tier: 1, mastery: 0, holderStreak: 0 }));
    const hard = mean(obscurityWeights({ tier: 2, mastery: 0, holderStreak: 0 }));
    const evil = mean(obscurityWeights({ tier: 3, mastery: 0, holderStreak: 0 }));
    assert.ok(medium > easy + 0.5, `Medium (${medium.toFixed(2)}) must be clearly deeper than Easy (${easy.toFixed(2)})`);
    assert.ok(hard > medium, `Hard (${hard.toFixed(2)}) must be deeper than Medium (${medium.toFixed(2)})`);
    assert.ok(evil > hard, `Evil (${evil.toFixed(2)}) must be deeper than Hard (${hard.toFixed(2)})`);
    const mediumW = obscurityWeights({ tier: 1, mastery: 0, holderStreak: 0 });
    assert.ok((mediumW[1] || 0) <= 10, "Medium must not lean on the trivial shelf (got " + mediumW[1] + ")");
    assert.ok(!obscurityWeights({ tier: 2, mastery: 0, holderStreak: 0 })[1], "Hard must never serve shelf 1");
  });

  /* ================= anti-repeat memory ================= */
  await t("anti-repeat memory can never exceed half of the category it draws from", async () => {
    const { recentCapFor, categoryPoolSize } = global.__spellbombTest;
    const { WORDS } = require("../words.js");
    // REGRESSION: the cap was a flat 140, but SEVEN of the sixteen categories
    // hold fewer words than that. Once the FIFO filled, the "unseen word" pass
    // could never be satisfied and anti-repeat silently switched itself off —
    // in exactly the small themed packs where repeats are most obvious.
    for (const cat of Object.keys(WORDS)) {
      const room = { settings: { category: cat } };
      const pool = categoryPoolSize(room);
      const cap = recentCapFor(room);
      assert.ok(pool > 0, cat + " has a measurable pool");
      assert.ok(cap <= Math.max(12, Math.floor(pool / 2)),
        cat + ": cap " + cap + " must stay within half its pool of " + pool);
      assert.ok(cap >= 12, cat + ": cap stays a meaningful constraint (got " + cap + ")");
    }
    const mix = { settings: { category: "mix" } };
    assert.ok(categoryPoolSize(mix) > categoryPoolSize({ settings: { category: "spanish" } }),
      "mix draws from a larger pool than a single pack");
  });

  /* ================= what actually travels on the wire =================
     The README makes specific claims about which clients receive the answer
     string. These tests read REAL emitted socket payloads and pin those
     claims, so that a future change to the dictation path has to update the
     documented trust boundary deliberately rather than silently. */
  await t("wire audit: a non-holder's speak_word is flagged audioOnly, and the word_hint leaks only a length", async () => {
    const host = fakeSocket("sock-wire-host");
    host.fire("profile_hello", { pid: "testpid_wire_h", name: "WireHost", avatar: "\ud83e\uddd9" });
    await sleep(200);
    host.fire("create_room", { name: "WireHost", avatar: "\ud83e\uddd9", pid: "testpid_wire_h" });
    const code = host.last("joined").code;
    const other = fakeSocket("sock-wire-other");
    other.fire("profile_hello", { pid: "testpid_wire_o", name: "WireOther", avatar: "\ud83e\udd8a" });
    await sleep(200);
    other.fire("join_room", { code, name: "WireOther", avatar: "\ud83e\udd8a", pid: "testpid_wire_o", src: "typed" });
    await sleep(200);
    host.fire("start_game");
    await sleep(1600);

    const hints = host.all("word_hint").concat(other.all("word_hint"));
    assert.ok(hints.length, "a word_hint was broadcast");
    for (const h of hints) {
      assert.strictEqual(typeof h.length, "number", "word_hint carries a length");
      assert.ok(!("word" in h), "word_hint must never carry the word itself");
      assert.ok(!Object.values(h).some(v => typeof v === "string" && v.length > 2),
        "word_hint carries no string payload that could be the answer: " + JSON.stringify(h));
    }

    // Exactly one of the two players is the holder this turn. The holder's
    // payload is un-flagged; the spectator-of-this-turn's is audioOnly.
    const all = [...host.all("speak_word"), ...other.all("speak_word")];
    assert.ok(all.length >= 2, "both clients were sent the dictation event");
    assert.ok(all.some(e => !e.audioOnly), "the holder's copy is not flagged audioOnly");
    assert.ok(all.some(e => e.audioOnly === true), "the non-holder's copy IS flagged audioOnly");
    // Passed Bomb: every copy carries the studio-voice token, and the text too
    // (only the holder is graded, so a non-holder reading it gains nothing,
    // and it lets a player who picked "Device voice" hear it). Everyone
    // Spells is the mode that withholds the text; see assertSpeaksWord.
    assert.ok(all.every(e => typeof e.word === "string" && e.word.length),
      "every Passed Bomb dictation payload carries the word (see README: what the server does and does not hide)");
    assert.ok(all.every(e => typeof e.say === "string" && e.say.length >= 12),
      "…and a studio-voice token for it");
    host.fire("leave_room"); other.fire("leave_room");
  });

  await t("a client backup can never mint stats, currency or a daily streak", async () => {
    // REGRESSION: this test used to assert that a forged backup restored
    // "capped" values — 200,000 gold, 2000 LP (the literal top of the all-time
    // board), 500 wins, a 365-day streak — from a single unauthenticated
    // socket message. Caps were never a defense; they only set the price of
    // the exploit. A browser backup is an unsigned client-controlled blob, so
    // nothing competitive and nothing spendable may cross that boundary.
    const s = fakeSocket("sock-forge-1");
    s.fire("profile_hello", {
      pid: "testpid_forge_001", name: "Forger", avatar: "🧙",
      backup: { coins: 9_999_999, lp: 9_999_999, wins: 9_999_999, gamesPlayed: 9_999_999,
                bestStreak: 9_999_999, totalCorrect: 9_999_999, daily: { streak: 99999, total: 99999 } }
    });
    const prof = s.last("profile_data").profile;
    assert.strictEqual(prof.coins, 0, "no gold minted");
    assert.strictEqual(prof.lp, 0, "no ladder points minted");
    assert.strictEqual(prof.wins, 0, "no wins minted");
    assert.strictEqual(prof.gamesPlayed, 0, "no games minted");
    assert.strictEqual(prof.bestStreak, 0, "no best streak minted");
    assert.strictEqual(prof.totalCorrect, 0, "no lifetime correct minted");
    // A forged daily streak is a chest printer (milestones at 3/7/14/30).
    assert.strictEqual(prof.daily.streak, 0, "no daily streak minted");
    assert.ok(logs.some(l => l.includes("[restore] pid=testpid_forge_001")), "restore was logged");
  });

  await t("a client backup still restores cosmetic ownership (the honest wipe case)", async () => {
    // The recovery path that justifies the feature at all must keep working:
    // catalog-filtered cosmetics come back so a wiped player keeps their look.
    const ownedAvatar = ECON.AVATARS_CATALOG.find(a => a.id).id;
    const s = fakeSocket("sock-forge-2");
    s.fire("profile_hello", {
      pid: "testpid_restore_cosmetic", name: "Wiped", avatar: "🧙",
      backup: { coins: 9_999_999, owned: { avatars: [ownedAvatar, "definitely-not-a-real-id"] } }
    });
    const prof = s.last("profile_data").profile;
    assert.ok(prof.owned.avatars.includes(ownedAvatar), "a real catalog cosmetic came back");
    assert.ok(!prof.owned.avatars.includes("definitely-not-a-real-id"), "a forged id did not");
    assert.strictEqual(prof.coins, 0, "cosmetic restore still mints no gold");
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

  /* The client-side MATCH LOCK (see THE MATCH LOCK in public/js/game.js) makes
     walking out of a live round a deliberate, asked-about act, and it tells the
     server so. The room hears about it in the right words: a forfeit and a
     lobby walk-out are different news to the people still playing. */
  await t("forfeiting a LIVE round is announced as a forfeit, not as 'left'", async () => {
    const a = fakeSocket("sock-forfeit-a");
    a.fire("profile_hello", { pid: "testpid_forfeit_a", name: "Ada", avatar: "🧙" });
    const b = fakeSocket("sock-forfeit-b");
    b.fire("profile_hello", { pid: "testpid_forfeit_b", name: "Bea", avatar: "🦊" });
    const c = fakeSocket("sock-forfeit-c");
    c.fire("profile_hello", { pid: "testpid_forfeit_c", name: "Cy", avatar: "🐉" });
    await sleep(200);
    a.fire("create_room", { name: "Ada", avatar: "🧙", pid: "testpid_forfeit_a" });
    const code = a.last("joined").code;
    b.fire("join_room", { code, name: "Bea", avatar: "🦊", pid: "testpid_forfeit_b", src: "typed" });
    c.fire("join_room", { code, name: "Cy", avatar: "🐉", pid: "testpid_forfeit_c", src: "typed" });
    a.fire("start_game"); // 3 humans, so one leaving does NOT end the match

    broadcasts.length = 0;
    c.fire("leave_room", { forfeit: true });
    const feed = broadcasts.filter(x => x.ev === "feed").map(x => x.payload.text).join(" | ");
    assert.ok(/forfeit/i.test(feed), "the room was told it was a forfeit — got: " + feed);
    assert.ok(/Cy/.test(feed), "…and who forfeited");
    assert.ok(!lastBroadcast("room_update").players.some(p => p.name === "Cy"), "the seat is released either way");

    // The same walk-out WITHOUT the flag is still the plain, quieter message —
    // a lobby exit and a mid-round bail must not read identically.
    broadcasts.length = 0;
    b.fire("leave_room");
    const plain = broadcasts.filter(x => x.ev === "feed").map(x => x.payload.text).join(" | ");
    assert.ok(!/forfeit/i.test(plain), "an unflagged leave is not announced as a forfeit — got: " + plain);

    a.fire("leave_room"); // tidy up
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
    // pre-existing data is preserved — migration only ADDS fields, with the
    // single deliberate exception of the one-time gold rescale (prices moved
    // from a 60–250 range to 2,500–100,000, so purchasing power is carried
    // across rather than silently deleted).
    assert.strictEqual(migrated.wins, 7);
    assert.strictEqual(migrated.coins, 233 * ECON.GOLD_MIGRATION_MULTIPLIER, "legacy gold rescaled exactly once");
    assert.strictEqual(migrated.econV, ECON.ECON_VERSION, "profile stamped so the rescale can never repeat");
    assert.strictEqual(migrated.lp, 40); assert.strictEqual(migrated.totalCorrect, 88);
    assert.deepStrictEqual(migrated.owned.avatars, ["av_bee"], "owned cosmetics untouched");
    assert.strictEqual(migrated.equipped.avatar, "av_bee", "equipped cosmetic untouched");
    assert.strictEqual(migrated.chests.golden, 1, "returning player got the one-time welcome Golden Chest");
    // this profile already has wins:7 and lp:40 — em_confetti (1 win) and em_crown (30 lp) should read as unlocked
    s.fire("create_room", { name: "Legacy", avatar: "🐝", pid });
    const prof = s.last("profile_data").profile;
    assert.ok(prof.emoteState.unlocked.includes("em_confetti"), "1+ win already unlocks Confetti retroactively");
    assert.ok(prof.emoteState.unlocked.includes("em_crown"), "40 LP already unlocks Crowned retroactively");
  });

  await t("emotes cannot be bought — shop_buy refuses with a clean, specific message", async () => {
    const s = fakeSocket("sock-em-nobuy");
    // Gold is seeded server-side: a client backup deliberately cannot mint any
    // (see "a client backup can never mint stats, currency or a daily streak").
    s.fire("profile_hello", { pid: "testpid_em_nobuy1", name: "NoBuy", avatar: "🐸" });
    await sleep(1600);
    profiles().get("testpid_em_nobuy1").coins = 50000;
    const before = profileCoins("testpid_em_nobuy1");
    assert.ok(before >= 50000, "test profile is genuinely rich enough to afford it (" + before + ")");
    s.fire("create_room", { name: "NoBuy", avatar: "🐸", pid: "testpid_em_nobuy1" });
    s.fire("shop_buy", { itemId: "em_confetti" });
    const res = s.last("shop_result");
    assert.strictEqual(res.ok, false, "purchase refused regardless of balance");
    assert.ok(/can't be bought/i.test(res.error), "clean message: " + res.error);
    assert.ok(/win 1 game/i.test(res.error), "message names the actual unlock condition: " + res.error);
    assert.strictEqual(profileCoins("testpid_em_nobuy1"), before,
      "gold untouched — no accidental deduction");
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
    // Forced outcome → stand in for the proof-of-play the payout gate requires.
    room.players.forEach(p => { p.turnsTaken = Math.max(p.turnsTaken || 0, 2); });
    room.turnsResolved = Math.max(room.turnsResolved || 0, 4);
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
    // This fixture forces the outcome instead of playing it out, so it must
    // also stand in for the proof-of-play the payout gate requires: a match in
    // which no word was ever spelled earns nothing (matchDisqualification in
    // server.js). Mirrors what a real match of this length would have logged.
    room.players.forEach(p => { p.turnsTaken = Math.max(p.turnsTaken || 0, 2); });
    room.turnsResolved = Math.max(room.turnsResolved || 0, 4);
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

  /* ================= CHEST ECONOMY =================
     Everything below drives the REAL socket handlers and the REAL
     grantGameRewards(), so what is proven here is what ships. */
  console.log("\n— chest rewards: placement, bots, and the Chad Bot —");

  /* Build a finished, LEGITIMATELY PLAYED match without waiting a real minute:
     seats, a match id, enough resolved turns, and a start time far enough in
     the past to clear the minimum-duration gate. */
  function stagedMatch({ humans = [], bots = [], winnerIdx = 0, playedMs = 90000, turns = 20 } = {}) {
    const code = "TST" + Math.random().toString(36).slice(2, 5).toUpperCase();
    const players = [
      ...humans.map((h, i) => ({ id: "p" + i, name: h.name, profileId: h.pid, bot: false,
        alive: true, correct: 5, best: 3, outRound: 3, turnsTaken: 6 })),
      ...bots.map((lvl, i) => ({ id: "b" + i, name: "Bot" + i, profileId: null, bot: true, botLevel: lvl,
        alive: true, correct: 4, best: 2, outRound: 3, turnsTaken: 6 }))
    ];
    const room = {
      code, players, matchId: "m_test_" + Math.random().toString(36).slice(2, 10),
      turnsResolved: turns, round: 3, eliminationOrder: [],
      roundStartedAt: Date.now() - playedMs, settings: { hearts: 3 }
    };
    // Everyone except the winner is eliminated, in reverse podium order.
    const order = players.map((p, i) => i).filter(i => i !== winnerIdx).reverse();
    for (const i of order) { players[i].alive = false; room.eliminationOrder.push(players[i].id); }
    room.eliminationOrder.reverse(); // eliminationOrder is oldest-first
    return room;
  }
  function seedPlayer(pid, name) {
    const s = fakeSocket("sock-" + pid);
    s.fire("profile_hello", { pid, name, avatar: "🧙" });
    return s;
  }

  await t("3+ humans: 1st gets a Golden Chest, 2nd Silver, 3rd Bronze", async () => {
    const pids = ["testpid_chest_a", "testpid_chest_b", "testpid_chest_c"];
    pids.forEach((p, i) => seedPlayer(p, "Pod" + i));
    await sleep(200);
    // winner = index 0; eliminationOrder reversed gives 2nd = index 1, 3rd = index 2
    const room = stagedMatch({ humans: pids.map((pid, i) => ({ pid, name: "Pod" + i })), winnerIdx: 0 });
    room.eliminationOrder = [room.players[2].id, room.players[1].id]; // 3rd out first, then 2nd
    grantGameRewardsForTest(room);
    await sleep(100);
    assert.strictEqual(profiles().get(pids[0]).chests.golden, 1, "1st place → Golden Chest");
    assert.strictEqual(profiles().get(pids[1]).chests.silver, 1, "2nd place → Silver Chest");
    assert.strictEqual(profiles().get(pids[2]).chests.bronze, 1, "3rd place → Bronze Chest");
  });

  await t("a 2-player lobby pays Silver/Bronze, never a Golden Chest (anti-collusion)", async () => {
    const pids = ["testpid_duo_a", "testpid_duo_b"];
    pids.forEach((p, i) => seedPlayer(p, "Duo" + i));
    await sleep(200);
    const room = stagedMatch({ humans: pids.map((pid, i) => ({ pid, name: "Duo" + i })), winnerIdx: 0 });
    grantGameRewardsForTest(room);
    await sleep(100);
    assert.strictEqual(profiles().get(pids[0]).chests.golden, 0, "heads-up winner gets NO Golden Chest");
    assert.strictEqual(profiles().get(pids[0]).chests.silver, 1, "heads-up winner gets a Silver Chest");
    assert.strictEqual(profiles().get(pids[1]).chests.bronze, 1, "runner-up gets a Bronze Chest");
  });

  await t("beating normal bots pays a Bronze Chest; beating the Chad Bot pays an Ultra Chest", async () => {
    seedPlayer("testpid_bot_norm", "BotNorm");
    seedPlayer("testpid_bot_chad", "BotChad");
    await sleep(200);
    const easy = stagedMatch({ humans: [{ pid: "testpid_bot_norm", name: "BotNorm" }], bots: ["easy", "medium"], winnerIdx: 0 });
    grantGameRewardsForTest(easy);
    const chad = stagedMatch({ humans: [{ pid: "testpid_bot_chad", name: "BotChad" }], bots: ["hard"], winnerIdx: 0 });
    grantGameRewardsForTest(chad);
    await sleep(100);
    const norm = profiles().get("testpid_bot_norm"), ch = profiles().get("testpid_bot_chad");
    assert.strictEqual(norm.chests.bronze, 1, "normal bot win → Bronze Chest");
    assert.strictEqual(norm.chests.ultra, 0, "normal bot win → definitely not Ultra");
    assert.strictEqual(ch.chests.ultra, 1, "Chad Bot win → Ultra Chest");
  });

  await t("LOSING to bots pays no chest at all (gold still flows)", async () => {
    seedPlayer("testpid_bot_lose", "BotLose");
    await sleep(200);
    const room = stagedMatch({ humans: [{ pid: "testpid_bot_lose", name: "BotLose" }], bots: ["hard"], winnerIdx: 1 });
    const before = profileCoins("testpid_bot_lose");
    grantGameRewardsForTest(room);
    await sleep(100);
    const p = profiles().get("testpid_bot_lose");
    assert.strictEqual(Object.values(p.chests).reduce((a, b) => a + b, 0), 0, "no chest for losing to a bot");
    assert.ok(p.coins > before, "gold still awarded — losing is not punished");
  });

  console.log("\n— anti-farming: a chest requires a match that was actually played —");

  await t("an instantly abandoned match awards no chest", async () => {
    seedPlayer("testpid_short", "Shorty");
    await sleep(200);
    const room = stagedMatch({ humans: [{ pid: "testpid_short", name: "Shorty" }], bots: ["easy"], winnerIdx: 0, playedMs: 4000 });
    grantGameRewardsForTest(room);
    await sleep(50);
    const p = profiles().get("testpid_short");
    assert.strictEqual(Object.values(p.chests).reduce((a, b) => a + b, 0), 0, "a 4-second match mints nothing");
  });

  await t("a long match with almost no turns awards no chest either", async () => {
    seedPlayer("testpid_idle", "Idler");
    await sleep(200);
    const room = stagedMatch({ humans: [{ pid: "testpid_idle", name: "Idler" }], bots: ["easy"], winnerIdx: 0, turns: 1 });
    grantGameRewardsForTest(room);
    await sleep(50);
    assert.strictEqual(Object.values(profiles().get("testpid_idle").chests).reduce((a, b) => a + b, 0), 0);
  });

  await t("a player who never took a turn gets no chest even if the match was long", async () => {
    seedPlayer("testpid_afk", "Afk");
    await sleep(200);
    const room = stagedMatch({ humans: [{ pid: "testpid_afk", name: "Afk" }], bots: ["easy"], winnerIdx: 0 });
    room.players[0].turnsTaken = 0;
    grantGameRewardsForTest(room);
    await sleep(50);
    assert.strictEqual(Object.values(profiles().get("testpid_afk").chests).reduce((a, b) => a + b, 0), 0);
  });

  await t("REPLAYING a finished match pays nothing twice — rewards are idempotent", async () => {
    seedPlayer("testpid_replay", "Replayer");
    await sleep(200);
    const room = stagedMatch({ humans: [{ pid: "testpid_replay", name: "Replayer" }], bots: ["hard"], winnerIdx: 0 });
    grantGameRewardsForTest(room);
    await sleep(50);
    const after1 = profiles().get("testpid_replay");
    const gold1 = after1.coins, chests1 = { ...after1.chests }, games1 = after1.gamesPlayed;
    // Same room object, replayed three more times (reconnect storm / duplicated game_over).
    grantGameRewardsForTest(room);
    grantGameRewardsForTest(room);
    grantGameRewardsForTest(room);
    await sleep(50);
    const after2 = profiles().get("testpid_replay");
    assert.strictEqual(after2.coins, gold1, "gold not paid twice");
    assert.deepStrictEqual(after2.chests, chests1, "chests not granted twice");
    assert.strictEqual(after2.gamesPlayed, games1, "the match is not counted twice either");
  });

  await t("the daily bot-chest budget downgrades the chest but never the gold", async () => {
    const pid = "testpid_farm";
    seedPlayer(pid, "Farmer");
    await sleep(200);
    let lastGold = 0;
    for (let i = 0; i < ECON.ANTI_FARM.botChestsPerDay + 3; i++) {
      const room = stagedMatch({ humans: [{ pid, name: "Farmer" }], bots: ["easy"], winnerIdx: 0 });
      const before = profileCoins(pid);
      grantGameRewardsForTest(room);
      lastGold = profileCoins(pid) - before;
    }
    await sleep(50);
    const p = profiles().get(pid);
    assert.strictEqual(p.chests.bronze, ECON.ANTI_FARM.botChestsPerDay,
      `bot chests capped at the published ${ECON.ANTI_FARM.botChestsPerDay}/day`);
    assert.ok(lastGold > 0, "gold keeps flowing past the cap — the guard never punishes playing");
  });

  await t("Chad Bot Ultra Chests are capped per day and downgrade to Golden, not to nothing", async () => {
    const pid = "testpid_chadfarm";
    seedPlayer(pid, "ChadFarm");
    await sleep(200);
    for (let i = 0; i < ECON.ANTI_FARM.ultraChestsPerDay + 2; i++) {
      grantGameRewardsForTest(stagedMatch({ humans: [{ pid, name: "ChadFarm" }], bots: ["hard"], winnerIdx: 0 }));
    }
    await sleep(50);
    const p = profiles().get(pid);
    assert.strictEqual(p.chests.ultra, ECON.ANTI_FARM.ultraChestsPerDay, "Ultra capped at the published daily budget");
    assert.strictEqual(p.chests.golden, 2, "the overflow became Golden Chests instead of nothing");
  });

  console.log("\n— buying chests —");

  await t("buying one chest deducts exactly its price and adds exactly one chest", async () => {
    const pid = "testpid_buy1";
    const s = seedPlayer(pid, "Buyer1");
    await sleep(200);
    profiles().get(pid).coins = 100000;
    s.fire("chest_buy", { chestId: "bronze", qty: 1 });
    await sleep(50);
    const res = s.last("chest_result");
    assert.strictEqual(res.ok, true, res.error);
    assert.strictEqual(res.cost, ECON.CHESTS.bronze.price);
    assert.strictEqual(profiles().get(pid).coins, 100000 - ECON.CHESTS.bronze.price);
    assert.strictEqual(profiles().get(pid).chests.bronze, 1);
  });

  await t("buying several at once charges price × quantity, capped at the published max", async () => {
    const pid = "testpid_buyN";
    const s = seedPlayer(pid, "BuyerN");
    await sleep(200);
    profiles().get(pid).coins = 500000;
    s.fire("chest_buy", { chestId: "silver", qty: 4 });
    await sleep(50);
    assert.strictEqual(profiles().get(pid).chests.silver, 4);
    assert.strictEqual(profiles().get(pid).coins, 500000 - ECON.CHESTS.silver.price * 4);
    await sleep(350);
    s.fire("chest_buy", { chestId: "silver", qty: 999 });
    await sleep(50);
    assert.strictEqual(s.last("chest_result").ok, false, "an over-cap quantity is refused, not silently clamped");
    assert.strictEqual(profiles().get(pid).chests.silver, 4, "nothing extra was granted");
  });

  await t("insufficient gold refuses the purchase and changes nothing", async () => {
    const pid = "testpid_broke";
    const s = seedPlayer(pid, "Broke");
    await sleep(200);
    profiles().get(pid).coins = 10;
    s.fire("chest_buy", { chestId: "ultra", qty: 1 });
    await sleep(50);
    const res = s.last("chest_result");
    assert.strictEqual(res.ok, false);
    assert.match(res.error, /Not enough gold/);
    assert.strictEqual(profiles().get(pid).coins, 10, "balance untouched");
    assert.strictEqual(profiles().get(pid).chests.ultra, 0, "no chest granted");
  });

  await t("the Daily Chest cannot be bought at any price", async () => {
    const pid = "testpid_nobuydaily";
    const s = seedPlayer(pid, "NoDaily");
    await sleep(200);
    profiles().get(pid).coins = 999999;
    s.fire("chest_buy", { chestId: "daily", qty: 1 });
    await sleep(50);
    assert.strictEqual(s.last("chest_result").ok, false);
    assert.strictEqual(profiles().get(pid).chests.daily, 0);
    assert.strictEqual(profiles().get(pid).coins, 999999, "gold untouched");
  });

  console.log("\n— opening chests —");

  await t("opening one chest consumes exactly one and banks the reward before replying", async () => {
    const pid = "testpid_open1";
    const s = seedPlayer(pid, "Opener");
    await sleep(200);
    const p = profiles().get(pid);
    p.chests.golden = 3;
    const goldBefore = p.coins;
    s.fire("chest_open", { chestId: "golden", count: 1, nonce: "open-nonce-001" });
    await sleep(50);
    const res = s.last("chest_opened");
    assert.strictEqual(res.ok, true, res.error);
    assert.strictEqual(res.opened, 1);
    assert.strictEqual(profiles().get(pid).chests.golden, 2, "exactly one chest consumed");
    assert.ok(res.openings[0].rewards.length > 0, "the chest produced rewards");
    // The reward is already applied to the profile the client is handed.
    assert.ok(res.profile.coins > goldBefore, "gold already banked in the returned profile");
    const cosmetics = res.openings[0].rewards.filter(r => r.kind === "cosmetic");
    for (const c of cosmetics) {
      const bucket = { avatar: "avatars", frame: "frames", bomb: "bombs", arrow: "arrows", background: "backgrounds" }[c.type];
      assert.ok(profiles().get(pid).owned[bucket].includes(c.id), c.id + " already in the inventory, before any animation");
    }
  });

  await t("REPEATING an open request with the same nonce replays it — it never opens a second chest", async () => {
    const pid = "testpid_openidem";
    const s = seedPlayer(pid, "Idem");
    await sleep(200);
    profiles().get(pid).chests.silver = 5;
    s.fire("chest_open", { chestId: "silver", count: 1, nonce: "dupe-nonce-77" });
    await sleep(50);
    const first = s.last("chest_opened");
    const left = profiles().get(pid).chests.silver;
    const gold = profiles().get(pid).coins;
    // Three retries — a flaky connection, an impatient double-tap, a reconnect.
    for (let i = 0; i < 3; i++) { s.fire("chest_open", { chestId: "silver", count: 1, nonce: "dupe-nonce-77" }); await sleep(250); }
    const again = s.last("chest_opened");
    assert.strictEqual(again.ok, true);
    assert.strictEqual(again.replay, true, "the server said it was a replay");
    assert.deepStrictEqual(again.openings, first.openings, "identical rewards, not new ones");
    assert.strictEqual(profiles().get(pid).chests.silver, left, "no extra chest consumed");
    assert.strictEqual(profiles().get(pid).coins, gold, "no extra gold minted");
  });

  await t("multi-open opens the requested batch and never more than you own", async () => {
    const pid = "testpid_openmany";
    const s = seedPlayer(pid, "Many");
    await sleep(200);
    profiles().get(pid).chests.bronze = 4;
    s.fire("chest_open", { chestId: "bronze", count: 10, nonce: "batch-nonce-1" });
    await sleep(50);
    const res = s.last("chest_opened");
    assert.strictEqual(res.opened, 4, "clamped to what the player actually owns");
    assert.strictEqual(res.openings.length, 4);
    assert.strictEqual(profiles().get(pid).chests.bronze, 0);
    await sleep(250);
    s.fire("chest_open", { chestId: "bronze", count: 1, nonce: "batch-nonce-2" });
    await sleep(50);
    assert.strictEqual(s.last("chest_opened").ok, false, "opening with an empty inventory is refused");
  });

  /* ---- OPEN EVERYTHING, IN ONE REQUEST ----
     "Open all at once" used to be one chest_open per tier, fired back to back
     from the client. The flood guard below drops a second chest_open inside
     200ms — and it used to drop it SILENTLY, with no reply at all, so on any
     connection faster than that the run stalled after the first tier: the
     client sat waiting on an answer that never came and never drew the
     cinematic. The rewards were banked the whole time, which is exactly why
     they turned up on the next page refresh. Both halves are pinned here. */
  await t("a whole vault opens in ONE request, every tier, in one reply", async () => {
    const pid = "testpid_salvo1";
    const s = seedPlayer(pid, "Salvo");
    await sleep(200);
    const p = profiles().get(pid);
    Object.assign(p.chests, { bronze: 3, silver: 2, golden: 2, daily: 1, ultra: 1 });
    const goldBefore = p.coins;
    s.fire("chest_open", { plan: [
      { chestId: "bronze", count: 3 }, { chestId: "silver", count: 2 },
      { chestId: "golden", count: 2 }, { chestId: "daily", count: 1 }, { chestId: "ultra", count: 1 }
    ], nonce: "salvo-nonce-1" });
    await sleep(50);
    const res = s.last("chest_opened");
    assert.strictEqual(res.ok, true, res.error);
    assert.strictEqual(res.salvo, true, "the reply says this was a salvo, so the client shows one cinematic");
    assert.strictEqual(res.opened, 9, "every chest in the vault was opened: " + res.opened);
    assert.strictEqual(res.openings.length, 9);
    assert.deepStrictEqual([...new Set(res.openings.map(o => o.chestId))].sort(),
      ["bronze", "daily", "golden", "silver", "ultra"], "every tier is in the haul");
    const left = profiles().get(pid).chests;
    for (const id of ["bronze", "silver", "golden", "daily", "ultra"])
      assert.strictEqual(left[id], 0, id + " was not fully consumed");
    assert.ok(res.profile.coins > goldBefore, "the whole haul's gold is banked before the client is told anything");
    // The headline tier is the best chest in the run — the client dresses the
    // stage from it, and an Ultra alongside four Bronzes is an Ultra event.
    assert.strictEqual(res.chestId, "ultra", "the run is named after its best chest");
  });

  await t("…and ONE pendingOpening covers the whole haul, so a refresh shows all of it", async () => {
    const pid = "testpid_salvo2";
    const s = seedPlayer(pid, "Salvo2");
    await sleep(200);
    Object.assign(profiles().get(pid).chests, { bronze: 2, ultra: 1 });
    s.fire("chest_open", { plan: [{ chestId: "bronze", count: 2 }, { chestId: "ultra", count: 1 }], nonce: "salvo-nonce-2" });
    await sleep(50);
    const pending = profiles().get(pid).pendingOpening;
    assert.ok(pending, "nothing was parked for a refresh to recover");
    /* THE OLD BUG, PINNED. pendingOpening is a single slot, and one request
       per tier overwrote it each time — so the refresh a stalled player
       inevitably reached for surfaced only the LAST tier's rewards. */
    assert.strictEqual(pending.openings.length, 3, "the pending opening lost part of the haul");
    assert.strictEqual(pending.nonce, "salvo-nonce-2");
    // And it is retired once the client says it showed it.
    s.fire("chest_ack", { nonce: "salvo-nonce-2" });
    await sleep(20);
    assert.strictEqual(profiles().get(pid).pendingOpening, null, "ack did not clear the flag");
  });

  await t("a plan is clamped by what you own, per tier and overall — it can never mint a chest", async () => {
    const pid = "testpid_salvo3";
    const s = seedPlayer(pid, "Salvo3");
    await sleep(200);
    Object.assign(profiles().get(pid).chests, { bronze: 1, ultra: 2 });
    // Asks for more than it holds, more than the per-tier cap, and the same
    // tier twice — none of which may produce a single extra opening.
    s.fire("chest_open", { plan: [
      { chestId: "bronze", count: 99 }, { chestId: "ultra", count: 99 }, { chestId: "ultra", count: 99 }
    ], nonce: "salvo-nonce-3" });
    await sleep(50);
    const res = s.last("chest_opened");
    assert.strictEqual(res.opened, 3, "opened more than the player owned: " + res.opened);
    const left = profiles().get(pid).chests;
    assert.strictEqual(left.bronze, 0);
    assert.strictEqual(left.ultra, 0);
    assert.ok(!Object.values(left).some(n => n < 0), "an inventory went negative: " + JSON.stringify(left));
  });

  await t("a plan naming an unknown chest is refused outright", async () => {
    const pid = "testpid_salvo4";
    const s = seedPlayer(pid, "Salvo4");
    await sleep(200);
    profiles().get(pid).chests.bronze = 2;
    await sleep(250);
    s.fire("chest_open", { plan: [{ chestId: "bronze", count: 1 }, { chestId: "diamond", count: 1 }], nonce: "salvo-nonce-4" });
    await sleep(50);
    const res = s.last("chest_opened");
    assert.strictEqual(res.ok, false, "an unknown tier was accepted");
    assert.strictEqual(profiles().get(pid).chests.bronze, 2, "nothing was consumed by a refused plan");
  });

  await t("a request inside the flood window is REFUSED OUT LOUD, never dropped in silence", async () => {
    const pid = "testpid_salvo5";
    const s = seedPlayer(pid, "Salvo5");
    await sleep(300);
    profiles().get(pid).chests.bronze = 4;
    s.fire("chest_open", { chestId: "bronze", count: 1, nonce: "flood-a" });
    await sleep(10);
    const before = s.sent.filter(m => m.ev === "chest_opened").length;
    s.fire("chest_open", { chestId: "bronze", count: 1, nonce: "flood-b" });   // well inside 200ms
    await sleep(20);
    const after = s.sent.filter(m => m.ev === "chest_opened").length;
    /* THE STALL. Silence here is what broke "open all": the client blocks on
       the reply, so a dropped request is a run that never finishes and a
       player who only sees the loot after refreshing the page. */
    assert.strictEqual(after, before + 1, "the throttled request got no reply at all");
    const res = s.last("chest_opened");
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.throttled, true, "the client cannot tell this apart from a real refusal");
    assert.strictEqual(profiles().get(pid).chests.bronze, 3, "the throttled request must not have opened anything");
    // The same nonce, re-sent after the window, is honoured rather than lost.
    await sleep(250);
    s.fire("chest_open", { chestId: "bronze", count: 1, nonce: "flood-b" });
    await sleep(50);
    assert.strictEqual(s.last("chest_opened").ok, true, "the re-send was not honoured");
    assert.strictEqual(profiles().get(pid).chests.bronze, 2, "the re-send opened exactly one chest");
  });

  await t("a finished goal mints a reward drop, once, with gold or chests", async () => {
    const pid = "testpid_goals";
    const s = seedPlayer(pid, "Goalie");
    await sleep(200);
    const p = profiles().get(pid);
    // Which goals are live is derived from the period id, so the test asks the
    // same function the server does rather than hardcoding today's three.
    const GOALS = require("../lib/goals");
    const PERIOD = require("../lib/period");
    const scope = "daily", periodId = PERIOD.periodId(scope, Date.now());
    const live = GOALS.goalsFor(scope, periodId);
    // rewards_get is rate-limited at 400ms, so every fire below is spaced
    // past it — otherwise the settle simply never runs and this test would
    // "fail" on a limiter rather than on the behaviour under test.
    s.fire("rewards_get", {});
    await sleep(500);
    const before = (profiles().get(pid).grants || []).filter(g => g.sourceType === "goal").length;
    // Push every live goal's stat past its target. The baseline was taken on
    // the read above, so this is a genuine in-period gain.
    // Where each goal stat actually lives on the profile (see SETTLE.statsOf).
    const setStat = (prof, stat, v) => {
      prof.feats = prof.feats || {}; prof.botWins = prof.botWins || {};
      prof.chestStats = prof.chestStats || { opened: {} };
      prof.chestStats.opened = prof.chestStats.opened || {};
      prof.daily = prof.daily || {};
      switch (stat) {
        case "games": prof.gamesPlayed = v; break;
        case "wins": prof.wins = v; break;
        case "correct": prof.totalCorrect = v; break;
        case "survivals": prof.survivals = v; break;
        case "eliminations": prof.eliminations = v; break;
        case "dailyTotal": prof.daily.total = v; break;
        case "botHard": prof.botWins.hard = v; break;
        case "chestsOpened": prof.chestStats.opened.bronze = v; break;
        default: prof.feats[stat] = v;            // passes, fastAnswers, clutch, perfect, hardWords, multiWins
      }
    };
    const base = profiles().get(pid).goalState[scope].base;
    for (const g of live) setStat(p, g.stat, base[g.stat] + g.goal + 5);
    s.fire("rewards_get", {});
    await sleep(500);
    const grants = (profiles().get(pid).grants || []).filter(g => g.sourceType === "goal");
    assert.ok(grants.length >= before + live.length,
      "expected " + live.length + " goal grants, got " + (grants.length - before));
    for (const g of grants) {
      assert.strictEqual(g.periodType && g.periodId ? true : false, true, "goal grant is not period-scoped");
      const paid = (g.contents.gold || 0) + Object.keys(g.contents.chests || {}).length;
      assert.ok(paid > 0, g.sourceId + " paid nothing");
      assert.deepStrictEqual(g.contents.items, [], g.sourceId + " paid a cosmetic — goals must not");
    }
    // Idempotent: re-reading the profile must not mint a second copy.
    const n1 = grants.length;
    for (let i = 0; i < 3; i++) { s.fire("rewards_get", {}); await sleep(500); }
    const n2 = (profiles().get(pid).grants || []).filter(g => g.sourceType === "goal").length;
    assert.strictEqual(n2, n1, "goals re-minted on a second read");
  });

  await t("chests drop prize cosmetics, and they land in the prize inventory", async () => {
    /* The drop is a low-probability slot, so this opens a large batch of the
       chest with the best rate rather than asserting on a single open — the
       claim under test is "this path pays out at all and pays out correctly",
       not "it pays out on any given chest". */
    const pid = "testpid_chestprize";
    const s = seedPlayer(pid, "Prizer");
    await sleep(200);
    const p = profiles().get(pid);
    const seen = [];
    for (let batch = 0; batch < 12 && !seen.length; batch++) {
      p.chests.ultra = 20;
      s.fire("chest_open", { chestId: "ultra", count: 20, nonce: "prize-batch-" + batch });
      await sleep(60);
      const res = s.last("chest_opened");
      assert.strictEqual(res.ok, true, res.error);
      for (const o of res.openings) seen.push(...(o.rewards || []).filter(r => r.kind === "prize"));
      await sleep(220);
    }
    assert.ok(seen.length, "240 Ultra chests produced no prize at all — the slot is not wired up");
    const prof = profiles().get(pid);
    for (const r of seen) {
      const item = CATALOG.PRIZE_BY_ID.get(r.id);
      assert.ok(item, r.id + " is not in the prize catalog");
      assert.strictEqual(item.pool, "chest", r.id + " came from a chest but is not a chest-pool prize");
      assert.strictEqual(item.price, null, r.id + " has a price — a prize must never be buyable");
      const bucket = CATALOG.PRIZE_CATEGORY[item.type];
      assert.ok(prof.owned[bucket].includes(r.id), r.id + " was announced but never banked in " + bucket);
    }
    // The whole reason this is rolled outside economy.js: prizes must not
    // count towards the shop collection the player is trying to complete.
    const shopIds = new Set(ECON.ALL_COSMETICS.map(c => c.id));
    for (const r of seen) assert.ok(!shopIds.has(r.id), r.id + " leaked into the shop catalog");
  });

  await t("a chest prize is never a duplicate of one you already own", async () => {
    const pid = "testpid_prizedupe";
    const s = seedPlayer(pid, "NoDupes");
    await sleep(200);
    const p = profiles().get(pid);
    // Own every chest-pool prize, then open a lot: the slot must go quiet
    // rather than re-award something, because a duplicate prize pays nothing.
    for (const c of CATALOG.PRIZE_COSMETICS.filter(c => c.pool === "chest")) {
      const bucket = CATALOG.PRIZE_CATEGORY[c.type];
      if (!p.owned[bucket].includes(c.id)) p.owned[bucket].push(c.id);
    }
    let prizes = 0;
    for (let batch = 0; batch < 4; batch++) {
      p.chests.ultra = 20;
      s.fire("chest_open", { chestId: "ultra", count: 20, nonce: "prize-full-" + batch });
      await sleep(60);
      for (const o of s.last("chest_opened").openings) prizes += (o.rewards || []).filter(r => r.kind === "prize").length;
      await sleep(220);
    }
    assert.strictEqual(prizes, 0, "a fully-collected player was still handed " + prizes + " prize(s)");
  });

  await t("a forged open for a chest you don't own is refused", async () => {
    const pid = "testpid_forgeopen";
    const s = seedPlayer(pid, "Forge");
    await sleep(200);
    s.fire("chest_open", { chestId: "ultra", count: 5, nonce: "forged-1" });
    await sleep(50);
    assert.strictEqual(s.last("chest_opened").ok, false);
    assert.strictEqual(profiles().get(pid).chests.ultra, 0);
    await sleep(250);
    s.fire("chest_open", { chestId: "definitely_not_a_chest", nonce: "forged-2" });
    await sleep(50);
    assert.strictEqual(s.last("chest_opened").ok, false, "unknown chest ids are refused");
  });

  await t("duplicates convert to gold, and a complete collection still pays out", async () => {
    const pid = "testpid_dupes";
    const s = seedPlayer(pid, "Dupes");
    await sleep(200);
    const p = profiles().get(pid);
    // Own everything a Golden Chest could give.
    for (const c of ECON.chestPool("golden")) {
      const bucket = { avatar: "avatars", frame: "frames", bomb: "bombs", arrow: "arrows", background: "backgrounds" }[c.type];
      if (!p.owned[bucket].includes(c.id)) p.owned[bucket].push(c.id);
    }
    p.chests.golden = 1;
    const before = p.coins;
    s.fire("chest_open", { chestId: "golden", count: 1, nonce: "dupe-open-1" });
    await sleep(50);
    const res = s.last("chest_opened");
    assert.strictEqual(res.ok, true);
    assert.ok(res.openings[0].collectionComplete, "the server knows the pool is exhausted");
    assert.ok(profiles().get(pid).coins > before, "a fully-collected player still gets paid");
    for (const r of res.openings[0].rewards)
      if (r.kind === "duplicate") assert.ok(r.gold > 0, "every duplicate carries real gold");
  });

  console.log("\n— chest-exclusive cosmetics have no purchase path —");

  await t("a chest/daily/ultra-exclusive cosmetic can never be bought, at any balance", async () => {
    const pid = "testpid_exclusive";
    const s = seedPlayer(pid, "Excl");
    await sleep(200);
    profiles().get(pid).coins = 9999999;
    for (const id of ["bs_plasma", "fr_chad", "bg_dawn", "av_gem"]) {
      s.fire("shop_buy", { itemId: id });
      await sleep(320);
      const res = s.last("shop_result");
      assert.strictEqual(res.ok, false, id + " must not be purchasable");
      assert.ok(res.error && res.error.length > 5, id + " refusal explains how to actually get it: " + res.error);
      const c = ECON.COSMETIC_BY_ID.get(id);
      const bucket = { avatar: "avatars", frame: "frames", bomb: "bombs", arrow: "arrows", background: "backgrounds" }[c.type];
      assert.ok(!profiles().get(pid).owned[bucket].includes(id), id + " was not granted");
    }
    assert.strictEqual(profiles().get(pid).coins, 9999999, "not a single gold piece was deducted");
  });

  await t("the prestige anchors ARE purchasable at their published prices", async () => {
    const pid = "testpid_prestige";
    const s = seedPlayer(pid, "Prestige");
    await sleep(200);
    profiles().get(pid).coins = 200000;
    // No `featured` flag on this request, so this is an ordinary category-tab
    // purchase — full catalog price always, regardless of whether either
    // anchor happens to be in today's rotating Featured deals.
    s.fire("shop_buy", { itemId: "bs_disco" });
    await sleep(320);
    assert.strictEqual(s.last("shop_result").ok, true, "the Disco Bomb is buyable");
    assert.strictEqual(profiles().get(pid).coins, 200000 - 100000, "…for exactly 100,000 gold");
    s.fire("shop_buy", { itemId: "bs_gold" });
    await sleep(320);
    assert.strictEqual(profiles().get(pid).coins, 100000 - 50000, "the Golden Bomb costs exactly 50,000");
    assert.strictEqual(profiles().get(pid).equipped.bomb, "gold", "a purchase equips instantly");
  });

  await t("a Featured-tab purchase honors today's discount; the SAME item off Featured still costs full price", async () => {
    const pid = "testpid_featured_buy";
    const s = seedPlayer(pid, "FeaturedBuy");
    await sleep(200);
    const prof = profiles().get(pid);
    prof.coins = 500000;
    const deals = ECON.dailyFeaturedDeals();
    assert.ok(deals.items.length > 0, "there is at least one deal to test against");
    const deal = deals.items[0];
    const before = prof.coins;
    s.fire("shop_buy", { itemId: deal.id, featured: true });
    await sleep(320);
    assert.strictEqual(s.last("shop_result").ok, true, "the featured item is buyable");
    assert.strictEqual(prof.coins, before - deal.price, "charged the discounted Featured price");
    assert.strictEqual(s.last("shop_result").item.price, deal.price, "the receipt echoes the discounted price");
    // Sending the flag on an item that ISN'T on sale must not fabricate a discount.
    const offSaleId = ECON.ALL_COSMETICS.find(c =>
      (c.pool === "core" || c.pool === "shop") && !deals.items.some(d => d.id === c.id))?.id;
    if (offSaleId) {
      const c = ECON.COSMETIC_BY_ID.get(offSaleId);
      const before2 = prof.coins;
      s.fire("shop_buy", { itemId: offSaleId, featured: true });
      await sleep(320);
      assert.strictEqual(s.last("shop_result").ok, true, "still buyable");
      assert.strictEqual(prof.coins, before2 - c.price, "full price — the flag alone grants no discount");
    }
  });

  await t("a featured deal is the ONE thing that can buy a chest/daily/ultra-exclusive item — refused without the flag, granted with it", async () => {
    const pid = "testpid_featured_exclusive";
    const s = seedPlayer(pid, "FeaturedExclusive");
    await sleep(200);
    const prof = profiles().get(pid);
    // Must use REAL "now" — the server's own featuredDealFor() defaults to
    // Date.now() with no way for this test to inject a different clock, so
    // whatever shelf we check against here has to be the exact one the
    // server will actually validate the purchase against.
    const deals = ECON.dailyFeaturedDeals();
    const exclusiveDeal = deals.items.find(d => {
      const c = ECON.COSMETIC_BY_ID.get(d.id);
      return c.pool !== "core" && c.pool !== "shop";
    });
    if (!exclusiveDeal) {
      // Roughly a 1-in-70 chance today's real 8-slot shelf rolls zero
      // exclusives (see economy.test.js's 100-day sample for the general
      // guarantee, which IS pinned and deterministic) — skip rather than
      // fail so this test can never be flaky against the real calendar.
      console.log("    (skipped — today's real shelf happens to have no chest/daily/ultra-exclusive item)");
      return;
    }
    const c = ECON.COSMETIC_BY_ID.get(exclusiveDeal.id);
    prof.coins = 9999999;
    // Without the flag, this is an ordinary category-tab request — the item
    // has no normal purchase path at all and must be refused exactly like
    // any other chest/daily/ultra exclusive, deal or no deal.
    s.fire("shop_buy", { itemId: exclusiveDeal.id });
    await sleep(320);
    let res = s.last("shop_result");
    assert.strictEqual(res.ok, false, exclusiveDeal.id + " must be refused off the Featured tab — it has no normal price");
    const bucket = { avatar: "avatars", frame: "frames", bomb: "bombs", arrow: "arrows", background: "backgrounds" }[c.type];
    assert.ok(!prof.owned[bucket].includes(exclusiveDeal.id), "nothing was granted");
    // With the flag — and the item genuinely on today's shelf — it's the one
    // path that actually grants it.
    const before = prof.coins;
    s.fire("shop_buy", { itemId: exclusiveDeal.id, featured: true });
    await sleep(320);
    res = s.last("shop_result");
    assert.strictEqual(res.ok, true, "the featured deal unlocks the purchase: " + (res.error || ""));
    assert.strictEqual(prof.coins, before - exclusiveDeal.price, "charged exactly the discounted price");
    assert.ok(prof.owned[bucket].includes(exclusiveDeal.id), "the exclusive item was actually granted");
  });

  await t("a cosmetic won from a chest can be equipped immediately", async () => {
    const pid = "testpid_equipnew";
    const s = seedPlayer(pid, "EquipNew");
    await sleep(200);
    profiles().get(pid).chests.golden = 8;
    // Take whatever the first chest actually gives — the point is that ANY
    // freshly-won cosmetic is immediately equippable, not that a particular
    // rarity shows up (that would make this test a coin flip).
    s.fire("chest_open", { chestId: "golden", count: 8, nonce: "equip-nonce-batch" });
    await sleep(80);
    const res = s.last("chest_opened");
    const won = (res.openings || []).flatMap(o => o.rewards).find(r => r.kind === "cosmetic");
    assert.ok(won, "a Golden Chest batch produced at least one new cosmetic");
    const cosmetic = ECON.COSMETIC_BY_ID.get(won.id);
    // Avatars are equipped by catalog id; everything else by its CSS key.
    const value = cosmetic.type === "avatar" ? cosmetic.id : cosmetic.key;
    s.fire("equip", { type: cosmetic.type, value });
    await sleep(60);
    assert.strictEqual(profiles().get(pid).equipped[cosmetic.type], value,
      `the freshly-won ${cosmetic.type} (${cosmetic.name}) equipped straight away`);
  });

  await t("the economy payload the client renders is the table the server rolls", async () => {
    const s = seedPlayer("testpid_econ", "Econ");
    await sleep(200);
    s.fire("economy_get");
    await sleep(50);
    const econ = s.last("economy_data");
    assert.ok(econ && Array.isArray(econ.chests), "economy_data delivered");
    for (const info of econ.chests) {
      assert.deepStrictEqual(info.odds, ECON.CHESTS[info.id].odds, info.id + " odds match the server's table exactly");
      assert.strictEqual(info.price, ECON.CHESTS[info.id].price, info.id + " price matches");
      assert.strictEqual(info.guaranteedMinRarity, ECON.CHESTS[info.id].guaranteedMinRarity, info.id + " guarantee matches");
    }
    assert.strictEqual(econ.acquisition.bs_disco.label, ECON.acquisitionLabel("bs_disco"));
    assert.strictEqual(econ.pity.epicAfter, ECON.PITY.epicAfter, "the published pity threshold is the real one");
  });

  /* ================= bomb skin: private, never broadcast ================= */
  console.log("\n— cosmetics: bomb skin is per-viewer, never shipped over the wire —");
  await t("equipping a bomb skin never appears in room_update — no player's cosmetics leak to anyone else", async () => {
    const flexer = seedPlayer("testpid_bombflex", "Flexer");
    await sleep(200);
    profiles().get("testpid_bombflex").coins = 100000;
    flexer.fire("shop_buy", { itemId: "bs_gold" }); // the priciest directly-buyable bomb skin
    const bought = flexer.last("shop_result");
    assert.ok(bought && bought.ok, "purchase succeeded: " + JSON.stringify(bought));
    flexer.fire("equip", { type: "bomb", value: "gold" });
    assert.strictEqual(profiles().get("testpid_bombflex").equipped.bomb, "gold", "the profile itself remembers the equip");

    const plain = seedPlayer("testpid_bombplain", "Plain");
    await sleep(200);
    flexer.fire("create_room", { name: "Flexer", avatar: "🧙", pid: "testpid_bombflex", src: "created" });
    const code = flexer.last("joined").code;
    plain.fire("join_room", { code, name: "Plain", avatar: "🦊", pid: "testpid_bombplain", src: "typed" });

    const room = flexer.last("room_update");
    assert.strictEqual(room.players.length, 2, "both seated");
    for (const p of room.players) {
      assert.strictEqual("bombSkin" in p, false, `player ${p.name}'s bomb skin was not put on the wire at all — it's a local-only render choice, not room state`);
    }
    // The room broadcast is identical for every socket in it — Plain's copy carries
    // no more of Flexer's cosmetic data than Flexer's own copy does.
    assert.deepStrictEqual(plain.last("room_update").players.map(p => p.id).sort(), room.players.map(p => p.id).sort());
  });

  /* ================= word meanings ride along on explosion_reveal ================= */
  console.log("\n— cosmetics: word meanings ride along on the wire —");
  await t("explosion_reveal carries a real meaning for a common word and null for an unmapped one", async () => {
    const { meaningFor } = require("../lib/word-meanings");
    const h = seedPlayer("testpid_meaning_a", "MeanA");
    const g = seedPlayer("testpid_meaning_b", "MeanB");
    await sleep(200);
    h.fire("create_room", { name: "MeanA", avatar: "🧙", pid: "testpid_meaning_a", src: "created" });
    const code = h.last("joined").code;
    g.fire("join_room", { code, name: "MeanB", avatar: "🦊", pid: "testpid_meaning_b", src: "typed" });
    h.fire("update_settings", { hearts: 5 });
    h.fire("start_game");
    await sleep(950); // startTurn() fires 900ms after start_game (server.js) — see the "Round 1" setTimeout
    const t1 = h.last("turn_start");
    const holder = t1.playerId === h.id ? h : g;
    holder.fire("submit_answer", { text: "definitely-the-wrong-spelling" });
    await sleep(50);
    const reveal = h.last("explosion_reveal");
    assert.ok(reveal, "explosion_reveal emitted");
    assert.ok("meaning" in reveal, "the field exists on the payload even if null");
    assert.strictEqual(reveal.meaning, meaningFor(reveal.word), "server's own lookup matches what went out on the wire");
  });

  /* ================= contextual roasts reach the wire ================= */
  console.log("\n— cosmetics: contextual roasts reach explosion_reveal —");
  await t("missing the very first word of a match produces a first-miss roast, not a generic one", async () => {
    const h = seedPlayer("testpid_roast_a", "RoastA");
    const g = seedPlayer("testpid_roast_b", "RoastB");
    await sleep(200);
    h.fire("create_room", { name: "RoastA", avatar: "🧙", pid: "testpid_roast_a", src: "created" });
    const code = h.last("joined").code;
    g.fire("join_room", { code, name: "RoastB", avatar: "🦊", pid: "testpid_roast_b", src: "typed" });
    h.fire("start_game");
    await sleep(950);
    const t1 = h.last("turn_start");
    const holder = t1.playerId === h.id ? h : g;
    holder.fire("submit_answer", { text: "definitely-the-wrong-spelling" });
    await sleep(50);
    const reveal = h.last("explosion_reveal");
    // Turn 1 can ALSO be a short word (shelf-1 words often are), so more than
    // one specialized pool may legitimately apply — pickRoast picks randomly
    // among whichever pools match (exact selection logic is unit-tested in
    // rules.test.js). What this integration test pins is simpler: turn 1 of
    // a match must never fall through to the plain, context-blind pool.
    const eligible = [...RULES.ROASTS_FIRST_MISS, ...RULES.ROASTS_SHORT_WORD];
    assert.ok(eligible.includes(reveal.roast), "expected a contextual (first-miss and/or short-word) line, got: " + reveal.roast);
  });

  /* ================= avatars: server-authoritative ownership =================
     The client sends an avatar id and the server decides. These drive the REAL
     equip / shop_buy / profile_hello handlers, so what is being proved is the
     live plumbing, not a re-implementation of it. Catalog, sprite and
     migration-table correctness are covered in test/avatars.test.js. */
  console.log("\n— avatars: ownership, migration, serialization —");

  const AVATARS = require("../public/js/avatars.js");
  const equippedAvatar = pid => { const p = profiles().get(pid); return p && p.equipped.avatar; };

  await t("a legacy profile's emoji avatar migrates to a catalog id on load, and only that field changes", async () => {
    const pid = "testpid_av_legacy";
    profiles().set(pid, {
      v: 2, id: pid, name: "OldTimer", createdAt: 1000, lastPlayed: 5000,
      wins: 3, gamesPlayed: 9, bestStreak: 4, totalCorrect: 50,
      survivals: 2, eliminations: 3, lp: 25, coins: 100,
      owned: { avatars: ["av_pumpkin"], frames: ["fr_gold"], bombs: [], arrows: [], emotes: [] },
      equipped: { avatar: "🎃", frame: "gold", bomb: "classic", arrow: "classic", emotes: [] },
      daily: { lastDate: null, startedDate: null, startedAt: 0, streak: 0, total: 0,
               bestDate: null, bestCorrect: 0, bestMs: null, todayCorrect: 0, todayMs: null, progress: null }
    });
    const s = fakeSocket("sock-av-legacy");
    s.fire("profile_hello", { pid, name: "OldTimer" });
    await sleep(200);
    const p = profiles().get(pid);
    assert.strictEqual(p.equipped.avatar, "av_pumpkin", "🎃 migrated to the id this profile already owned");
    // Everything else is untouched — this migration is deliberately narrow.
    assert.deepStrictEqual(p.owned.avatars, ["av_pumpkin"], "ownership untouched");
    assert.deepStrictEqual(p.owned.frames, ["fr_gold"], "other cosmetics untouched");
    assert.strictEqual(p.equipped.frame, "gold", "other equipped slots untouched");
    assert.strictEqual(p.wins, 3); assert.strictEqual(p.lp, 25);
  });

  await t("migration is idempotent across repeated loads", async () => {
    const pid = "testpid_av_legacy";
    const s = fakeSocket("sock-av-legacy2");
    s.fire("profile_hello", { pid, name: "OldTimer" });
    await sleep(200);
    s.fire("profile_hello", { pid, name: "OldTimer" });
    await sleep(200);
    assert.strictEqual(equippedAvatar(pid), "av_pumpkin", "still the same id after two more loads");
  });

  await t("a free emoji avatar migrates to a STARTER the player can actually still equip", async () => {
    const pid = "testpid_av_free";
    profiles().set(pid, {
      v: 2, id: pid, name: "Freebie", createdAt: 1000, lastPlayed: 5000,
      wins: 0, gamesPlayed: 1, bestStreak: 0, totalCorrect: 0, survivals: 0, eliminations: 0, lp: 0, coins: 0,
      owned: { avatars: [], frames: [], bombs: [], arrows: [], emotes: [] },
      equipped: { avatar: "🐱", frame: "none", bomb: "classic", arrow: "classic", emotes: [] },
      daily: { lastDate: null, startedDate: null, startedAt: 0, streak: 0, total: 0,
               bestDate: null, bestCorrect: 0, bestMs: null, todayCorrect: 0, todayMs: null, progress: null }
    });
    const s = fakeSocket("sock-av-free");
    s.fire("profile_hello", { pid, name: "Freebie" });
    await sleep(200);
    const id = equippedAvatar(pid);
    assert.strictEqual(id, "av_blast_cat", "🐱 became Blast Cat");
    assert.ok(AVATARS.STARTER_IDS.includes(id), "and it is a starter, so they keep it for free");
  });

  await t("a client CANNOT equip an avatar it does not own", async () => {
    const pid = "testpid_av_thief";
    const s = fakeSocket("sock-av-thief");
    s.fire("profile_hello", { pid, name: "Thief" });
    await sleep(200);
    const before = equippedAvatar(pid);
    s.fire("equip", { type: "avatar", value: "av_gem" });      // legendary, chest-only
    await sleep(120);
    assert.strictEqual(equippedAvatar(pid), before, "unowned legendary was refused");
    s.fire("equip", { type: "avatar", value: "av_crown" });     // buyable, but unpaid
    await sleep(120);
    assert.strictEqual(equippedAvatar(pid), before, "unowned buyable avatar was refused");
  });

  await t("starter avatars are always equippable, by anyone, with no purchase", async () => {
    const pid = "testpid_av_starter";
    const s = fakeSocket("sock-av-starter");
    s.fire("profile_hello", { pid, name: "Starter" });
    await sleep(200);
    for (const id of AVATARS.STARTER_IDS) {
      s.fire("equip", { type: "avatar", value: id });
      await sleep(220);
      assert.strictEqual(equippedAvatar(pid), id, id + " must be equippable for free");
    }
  });

  await t("the server never persists anything but an approved catalog id", async () => {
    const pid = "testpid_av_hostile";
    const s = fakeSocket("sock-av-hostile");
    s.fire("profile_hello", { pid, name: "Hostile" });
    await sleep(200);
    s.fire("equip", { type: "avatar", value: "av_bomb_bob" });
    await sleep(80);
    const hostile = [
      "avatar-ultra-chad",                                     // a sprite symbol, not an id
      "/assets/avatars/spellbomb-avatars.svg#avatar-ultra-chad",
      "../../../etc/passwd",
      '<svg onload="alert(1)"/>',
      "fr_gold",                                               // a real id, but the WRONG TYPE
      "bs_disco",
      { id: "av_gem" }, ["av_gem"], 42, null
    ];
    for (const v of hostile) {
      s.fire("equip", { type: "avatar", value: v });
      await sleep(40);
      const now = equippedAvatar(pid);
      assert.strictEqual(now, "av_bomb_bob", `equip refused for ${JSON.stringify(v)} — got "${now}"`);
      assert.ok(AVATARS.isAvatarId(now), "stored value is always a real catalog id");
    }
  });

  await t("buying an avatar grants and equips the ID, never a glyph", async () => {
    const pid = "testpid_av_buyer";
    const s = fakeSocket("sock-av-buyer");
    s.fire("profile_hello", { pid, name: "Buyer" });
    await sleep(200);
    profiles().get(pid).coins = 99999;
    s.fire("create_room", { name: "Buyer", avatar: "av_bomb_bob", pid });
    await sleep(80);
    s.fire("shop_buy", { itemId: "av_turtle" });
    await sleep(120);
    const res = s.last("shop_result");
    assert.strictEqual(res.ok, true, "purchase succeeded: " + JSON.stringify(res.error));
    const p = profiles().get(pid);
    assert.ok(p.owned.avatars.includes("av_turtle"), "id landed in the owned list");
    assert.strictEqual(p.equipped.avatar, "av_turtle", "and was auto-equipped by id");
    assert.ok(AVATARS.isAvatarId(p.equipped.avatar), "equipped value is a catalog id");
  });

  await t("room state and the leaderboard both serialize avatars as renderable ids", async () => {
    const pid = "testpid_av_wire";
    const s = fakeSocket("sock-av-wire");
    s.fire("profile_hello", { pid, name: "Wire" });
    await sleep(200);
    s.fire("create_room", { name: "Wire", avatar: "av_chaos_bunny", pid, src: "created" });
    await sleep(120);
    const room = s.last("room_update");
    for (const p of room.players) {
      assert.ok(AVATARS.isAvatarId(p.avatar), `room_update sent "${p.avatar}", which nothing can render`);
    }
    s.fire("leaderboard_get");
    await sleep(120);
    const lb = s.last("leaderboard_data");
    for (const r of (lb && lb.rows) || []) {
      assert.ok(AVATARS.isAvatarId(r.avatar), `leaderboard sent "${r.avatar}", which nothing can render`);
    }
  });

  await t("bots are seated with valid catalog avatar ids", async () => {
    const pid = "testpid_av_bots";
    const s = fakeSocket("sock-av-bots");
    s.fire("profile_hello", { pid, name: "BotBoss" });
    await sleep(200);
    s.fire("create_room", { name: "BotBoss", avatar: "av_bomb_bob", pid });
    await sleep(80);
    for (const level of ["easy", "medium", "hard"]) { s.fire("add_bot", { level }); await sleep(300); }
    const bots = s.last("room_update").players.filter(p => p.bot);
    assert.strictEqual(bots.length, 3, "three bots seated");
    for (const b of bots) assert.ok(AVATARS.isAvatarId(b.avatar), `${b.name} has "${b.avatar}", which is not a catalog id`);
  });

  await t("a forged backup cannot equip an avatar it does not legitimately own", async () => {
    const pid = "testpid_av_forge";
    const s = fakeSocket("sock-av-forge");
    // Brand-new pid, so the backup restore path actually runs.
    s.fire("profile_hello", { pid, name: "Forger",
      backup: { coins: 100, owned: { avatars: [] }, equipped: { avatar: "av_trophy" } } });
    await sleep(200);
    const p = profiles().get(pid);
    assert.notStrictEqual(p.equipped.avatar, "av_trophy", "an unowned Ultra avatar was NOT restored");
    assert.ok(AVATARS.isAvatarId(p.equipped.avatar), "fell back to a real id");
    assert.ok(AVATARS.STARTER_IDS.includes(p.equipped.avatar), "specifically, to a free starter");
  });

  await t("a backup written before the SVG roster still restores its emoji avatar", async () => {
    const pid = "testpid_av_oldbackup";
    const s = fakeSocket("sock-av-oldbackup");
    s.fire("profile_hello", { pid, name: "OldBackup",
      backup: { coins: 100, owned: { avatars: ["av_ninja"] }, equipped: { avatar: "🥷" } } });
    await sleep(200);
    const p = profiles().get(pid);
    assert.ok(p.owned.avatars.includes("av_ninja"), "the owned id restored");
    assert.strictEqual(p.equipped.avatar, "av_ninja", "and the legacy emoji resolved onto it");
  });

  /* ================= WORD RUSH =================
     The mode's contract is a sixty-second SERVER clock, which is the one thing
     a test cannot sit through — so these pin the board, start the round, and
     then end it early through the real lifecycle functions. Everything
     asserted below is produced by the code that runs in production. */
  console.log("\n— Word Rush: the sixty-second honeycomb race —");
  const RUSHSEAM = global.__spellbombTest.rush;
  const RUSHLIB = RUSHSEAM.RUSH;

  // The server floors submissions at 90ms apart (see the rush_submit handler),
  // so a test that fires faster than a human can type reads a stale reply.
  const RUSH_SUBMIT_GAP = 120;

  // One board, used by every test in this section, so the answers are known.
  const RUSH_BOARD = RUSHSEAM.PUZZLES.PUZZLES[0];

  async function stageRush(prefix, { rounds = "1", bots = 0 } = {}) {
    const host = fakeSocket(prefix + "-host");
    host.fire("profile_hello", { pid: prefix + "-pid-a", name: "Rusher" });
    await sleep(120);
    host.fire("create_room", { name: "Rusher", avatar: "av_bomb_bob", pid: prefix + "-pid-a" });
    await sleep(60);
    const code = host.last("joined").code;
    const guest = fakeSocket(prefix + "-guest");
    guest.fire("profile_hello", { pid: prefix + "-pid-b", name: "Chaser" });
    await sleep(120);
    guest.fire("join_room", { code, name: "Chaser", avatar: "av_ninja", pid: prefix + "-pid-b" });
    await sleep(60);
    for (let i = 0; i < bots; i++) { host.fire("add_bot", { level: "easy" }); await sleep(60); }
    host.fire("update_settings", { mode: "rush", rushRounds: rounds });
    await sleep(40);
    const room = global.__spellbombTest.rooms.get(code);
    RUSHSEAM.pinPuzzle(room, RUSH_BOARD.id);
    host.fire("start_game");
    await sleep(40);
    RUSHSEAM.goNow(room);           // skip the 3-2-1 intro
    await sleep(40);
    return { host, guest, room, code };
  }

  await t("a rush match deals the same board to everybody, and never the answers", async () => {
    const { host, guest, room } = await stageRush("rush1");
    const go = host.last("rush_go");
    assert.ok(go, "the round started");
    assert.strictEqual(go.board.id, RUSH_BOARD.id, "the pinned board was dealt");
    assert.strictEqual(guest.last("rush_go").board.id, RUSH_BOARD.id, "…to both players");
    assert.strictEqual(go.board.center, RUSH_BOARD.center);
    assert.strictEqual(go.board.outer.length, 6, "six petals around the centre");
    const serialized = JSON.stringify(go);
    for (const w of RUSH_BOARD.words.slice(0, 12)) {
      assert.ok(!serialized.includes(`"${w}"`), `the answer "${w}" did not ride along in the payload`);
    }
    assert.strictEqual(room.rush.phase, "live");
  });

  await t("valid words score, and the scoring is the pure module's", async () => {
    const { host, room } = await stageRush("rush2");
    const word = RUSH_BOARD.words.find(w => w.length === 4) || RUSH_BOARD.words[0];
    host.fire("rush_submit", { text: word.toUpperCase() + "  " });
    await sleep(RUSH_SUBMIT_GAP);
    const res = host.last("rush_word");
    assert.ok(res.ok, "the word was accepted (and case/whitespace folded)");
    assert.strictEqual(res.word, word);
    assert.strictEqual(res.points, RUSHLIB.scoreFor(word, { pangram: RUSHLIB.isPangram(word), chain: 1 }).points);
    assert.strictEqual(RUSHSEAM.slate(room.players[0]).score, res.points);
  });

  await t("every way of being wrong has its own answer, and only real misses count as misses", async () => {
    const { host, room } = await stageRush("rush3");
    const board = new Set(RUSH_BOARD.letters);
    const offBoard = "abcdefghijklmnopqrstuvwxyz".split("").find(c => !board.has(c));
    const good = RUSH_BOARD.words[0];
    const cases = [
      [RUSH_BOARD.center + RUSH_BOARD.center, RUSHLIB.REJECT.SHORT],
      [RUSH_BOARD.outer.slice(0, 4), RUSHLIB.REJECT.NO_CENTER],
      [RUSH_BOARD.center + offBoard.repeat(3), RUSHLIB.REJECT.OFF_BOARD]
    ];
    for (const [text, reason] of cases) {
      host.fire("rush_submit", { text });
      await sleep(RUSH_SUBMIT_GAP);
      assert.strictEqual(host.last("rush_word").reason, reason, `"${text}" → ${reason}`);
    }
    host.fire("rush_submit", { text: good }); await sleep(RUSH_SUBMIT_GAP);
    host.fire("rush_submit", { text: good }); await sleep(RUSH_SUBMIT_GAP);
    assert.strictEqual(host.last("rush_word").reason, RUSHLIB.REJECT.DUPLICATE, "a re-typed word is a duplicate");
    const slate = RUSHSEAM.slate(room.players[0]);
    assert.strictEqual(slate.found.length, 1, "the duplicate did not score twice");
    assert.strictEqual(slate.misses, 2, "the duplicate is NOT a miss; the two real rejects are");
  });

  await t("nobody can score after the bomb goes off", async () => {
    const { host, room } = await stageRush("rush4");
    RUSHSEAM.lockNow(room);
    await sleep(RUSH_SUBMIT_GAP);
    assert.ok(host.last("rush_lock"), "the room was told the round is locked");
    const before = RUSHSEAM.slate(room.players[0]).score;
    host.fire("rush_submit", { text: RUSH_BOARD.words[0] });
    await sleep(RUSH_SUBMIT_GAP);
    assert.strictEqual(RUSHSEAM.slate(room.players[0]).score, before, "a post-lock submission scored nothing");
  });

  await t("the live scoreboard carries scores and counts — never a single letter", async () => {
    const { host, guest, room } = await stageRush("rush5");
    host.fire("rush_submit", { text: RUSH_BOARD.words[0] });
    await sleep(500);   // one scoreboard tick
    const tick = guest.last("rush_tick");
    assert.ok(tick, "the scoreboard ticks");
    const mine = tick.standings.find(r => r.id === room.players[0].id);
    assert.ok(mine.score > 0 && mine.words === 1, "the opponent sees a score and a count");
    assert.ok(!JSON.stringify(tick).includes(RUSH_BOARD.words[0]), "and not the word itself");
  });

  await t("the round result reveals every word, and the match show hands out awards and a wall", async () => {
    const { host, guest, room } = await stageRush("rush6");
    const short = RUSH_BOARD.words.find(w => w.length === 4);
    /* Deliberately the longest NON-pangram answer. A pangram would win its own
       award first, and awardsFor hands each player only one until every award
       has had a chance — so picking the outright longest word would test the
       spread rule rather than the Longest Word rule asserted below. */
    const long = RUSH_BOARD.words.filter(w => !RUSH_BOARD.pangrams.includes(w))
      .sort((a, b) => b.length - a.length)[0];
    host.fire("rush_submit", { text: short }); await sleep(RUSH_SUBMIT_GAP);
    host.fire("rush_submit", { text: long }); await sleep(RUSH_SUBMIT_GAP);
    guest.fire("rush_submit", { text: short }); await sleep(RUSH_SUBMIT_GAP);
    RUSHSEAM.lockNow(room);
    RUSHSEAM.finishNow(room);
    await sleep(RUSH_SUBMIT_GAP);
    const recap = guest.last("rush_round_result");
    assert.ok(recap, "the recap landed");
    const hostRow = recap.rows.find(r => r.id === room.players[0].id);
    assert.ok(hostRow.words.includes(long), "the words are revealed once the round is over");
    assert.strictEqual(recap.standings[0].id, room.players[0].id, "the bigger word won the round");
    assert.ok(recap.wall.everyone.includes(short), "the shared word is on the 'everyone found it' wall");
    await sleep(2700);   // the match-over beat
    const over = host.last("rush_match_over");
    assert.ok(over, "the results show fired");
    assert.strictEqual(over.standings[0].name, "Rusher");
    assert.ok(over.awards.length > 0, "awards were handed out");
    assert.ok(over.awards.some(a => a.id === "longest_word" && a.playerId === room.players[0].id), "Longest Word went to the long word");
    assert.ok(over.wall.uniques.some(u => u.words.includes(long)), "a word only one player found is a unique");
    assert.ok(over.wall.missed.length > 0, "and the room is shown what it walked past");
    assert.strictEqual(room.running, false, "the match is over");
  });

  await t("a rush match pays out through the normal economy, once", async () => {
    const pidA = "rush7-pid-a";
    const { host, room } = await stageRush("rush7");
    const coinsBefore = profileCoins(pidA);
    for (const w of RUSH_BOARD.words.slice(0, 4)) { host.fire("rush_submit", { text: w }); await sleep(RUSH_SUBMIT_GAP); }
    RUSHSEAM.lockNow(room); RUSHSEAM.finishNow(room);
    await sleep(2800);
    const paid = host.last("rewards");
    assert.ok(paid, "a rewards payload arrived");
    assert.strictEqual(paid.breakdown.correctWords, 4, "words found are what gold is paid on");
    assert.ok(profileCoins(pidA) > coinsBefore, "gold landed on the profile");
    const afterFirst = profileCoins(pidA);
    global.__spellbombTest.rush.finishNow(room);   // a replayed finish must pay nothing
    await sleep(RUSH_SUBMIT_GAP);
    assert.strictEqual(profileCoins(pidA), afterFirst, "a duplicated match end paid nothing twice");
  });

  await t("a three-round match keeps a cumulative score across different boards", async () => {
    const { host, room } = await stageRush("rush8", { rounds: "3" });
    host.fire("rush_submit", { text: RUSH_BOARD.words[0] });
    await sleep(RUSH_SUBMIT_GAP);
    const firstRoundScore = RUSHSEAM.slate(room.players[0]).score;
    assert.ok(firstRoundScore > 0);
    RUSHSEAM.lockNow(room); RUSHSEAM.finishNow(room);
    await sleep(RUSH_SUBMIT_GAP);
    const recap = host.last("rush_round_result");
    assert.strictEqual(recap.last, false, "there are rounds left");
    assert.strictEqual(recap.rounds, 3);
    const slate = RUSHSEAM.slate(room.players[0]);
    assert.strictEqual(slate.cumulative, firstRoundScore, "round one is banked");
    assert.strictEqual(slate.score, 0, "and the live round score is reset for the next board");
  });

  await t("a reconnecting player gets the real clock and their own words back", async () => {
    const { host, room, code } = await stageRush("rush9");
    host.fire("rush_submit", { text: RUSH_BOARD.words[0] });
    await sleep(RUSH_SUBMIT_GAP);
    host.disconnect();
    await sleep(RUSH_SUBMIT_GAP);
    const back = fakeSocket("rush9-back");
    back.fire("rejoin_room", { code, pid: "rush9-pid-a" });
    await sleep(40);
    const sync = back.last("rush_resync");
    assert.ok(sync, "the returning player was caught up");
    assert.strictEqual(sync.board.id, RUSH_BOARD.id);
    assert.ok(sync.endsAt - Date.now() < RUSHLIB.ROUND_MS, "with the REAL remaining time, not a fresh minute");
    assert.deepStrictEqual(sync.you.words, [RUSH_BOARD.words[0]], "and their own words handed back");
  });

  await t("a spectator sees the live race but none of the words", async () => {
    const { host, room, code } = await stageRush("rush10");
    host.fire("rush_submit", { text: RUSH_BOARD.words[0] });
    await sleep(RUSH_SUBMIT_GAP);
    const spec = fakeSocket("rush10-spec");
    spec.fire("join_room", { code, name: "Watcher", avatar: "av_ninja", pid: "rush10-pid-spec" });
    await sleep(60);
    const sync = spec.last("rush_resync");
    assert.ok(sync, "the spectator was caught up");
    assert.strictEqual(sync.you, null, "with no slate of their own");
    assert.ok(sync.standings.some(r => r.score > 0), "they can see the race");
    assert.ok(!JSON.stringify(sync).includes(RUSH_BOARD.words[0]), "but not what anyone typed");
  });

  console.log(`\n${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
})();
