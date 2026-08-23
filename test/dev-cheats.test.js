"use strict";
/* =====================================================================
   SPELLBOMB — dev/test name cheats
   Run: node test/dev-cheats.test.js

   Covers applyNameCode (server.js): bugatti / moneyman / jackpot /
   bigchest / badluck / chadslayer / onfire / collector / veteran /
   broke (all LIVE in production) and resetme (dev-only). This file runs with
   ALLOW_TEST_CHEATS=1 so it can reach resetme as well; the production-gate
   half — which codes fire WITHOUT the flag — lives in
   test/server.integration.js, which deletes it. The rule that no code may
   move the leaderboard is pinned in BOTH, on both sides of the flag.

   The dev-only half is gated behind
   ALLOW_TEST_CHEATS=1 — this file is the one place that flag is actually
   turned ON (test/server.integration.js deliberately deletes it, so it
   only ever proves the OFF/production path). Loads its own copy of
   server.js with the flag set at require time, since ALLOW_TEST_CHEATS is
   read into a load-time const and can't be toggled after the fact.
   ===================================================================== */
const assert = require("assert");
const path = require("path");
const Module = require("module");

let connectionHandler = null;
const socketRegistry = new Map();
function makeEmitter(targets, excepts) {
  return {
    except(id) { return makeEmitter(targets, excepts.concat(id)); },
    emit(ev, payload) {
      for (const s of socketRegistry.values()) {
        if (excepts.includes(s.id)) continue;
        if (targets.some(t => s._rooms.has(t))) s.sent.push({ ev, payload });
      }
    }
  };
}
const stubs = {
  // set() is server.js's trust-proxy call. This harness drives socket handlers,
  // never HTTP, so these only need to exist and swallow their arguments.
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
Module._resolveFilename = function (request, ...rest) {
  if (stubs[request]) return request;
  return realResolve.call(this, request, ...rest);
};
const realLoad = Module._load;
Module._load = function (request, ...rest) {
  if (stubs[request]) return stubs[request];
  return realLoad.call(this, request, ...rest);
};

process.env.PORT = "0";
process.env.SPELLBOMB_TEST = "1";
process.env.ALLOW_TEST_CHEATS = "1"; // the whole point of this file — everything else deletes this
delete process.env.DATABASE_URL;
require("fs").rmSync(path.join(__dirname, "..", "data"), { recursive: true, force: true });

const realLog = console.log;
console.log = () => {}; // this suite deliberately spams create_room — keep the run output readable

require(path.join(__dirname, "..", "server.js"));
assert.ok(connectionHandler, "server registered a connection handler");

let fakeSocketIpCounter = 0;
function fakeSocket(id) {
  const s = {
    id, handlers: {}, sent: [], connected: true, _rooms: new Set([id]),
    handshake: { headers: {}, address: `10.1.0.${++fakeSocketIpCounter}` },
    on(ev, cb) { this.handlers[ev] = cb; },
    emit(ev, payload) { this.sent.push({ ev, payload }); },
    join(r) { this._rooms.add(r); }, leave(r) { this._rooms.delete(r); },
    fire(ev, payload) { return this.handlers[ev](payload); },
    last(ev) { const m = this.sent.filter(x => x.ev === ev); return m.length ? m[m.length - 1].payload : null; },
  };
  socketRegistry.set(id, s);
  connectionHandler(s);
  return s;
}
const profiles = () => global.__spellbombTest.profiles;
const RULES = require("../lib/rules");
const ECON = require("../lib/economy");
const PERIOD = require("../lib/period");

// Each cheat is exercised with a FRESH socket per call (create_room's 1.5s
// per-socket cooldown would otherwise make "every time" hard to assert
// quickly — a real player hits the same cooldown a real human easily clears).
function createAs(pid, name, socketId) {
  const s = fakeSocket(socketId || "sock-" + pid + "-" + Math.random().toString(36).slice(2, 7));
  s.fire("profile_hello", { pid, name, avatar: "🧙" });
  s.fire("create_room", { name, avatar: "🧙", pid, src: "created" });
  return s;
}

let passed = 0, failed = 0;
function t(name, fn) {
  try { fn(); passed++; realLog("  ✅ " + name); }
  catch (e) { failed++; realLog("  ❌ " + name + "\n     " + e.message); }
}

realLog("\n— dev name cheats (ALLOW_TEST_CHEATS=1) —");

t("bugatti grants +100,000 gold, and does it again on a second, unrelated join (no cap, no once-flag)", () => {
  const pid = "testpid_bugatti";
  createAs(pid, "bugatti");
  assert.strictEqual(profiles().get(pid).coins, 100000, "first join grants exactly 100k");
  createAs(pid, "bugatti");
  assert.strictEqual(profiles().get(pid).coins, 200000, "a second join grants ANOTHER 100k — this one is deliberately repeatable");
});

t("jackpot grants 5 of every chest type, every time it's invoked", () => {
  const pid = "testpid_jackpot";
  createAs(pid, "jackpot");
  const chests = profiles().get(pid).chests;
  for (const id of ECON.CHEST_IDS) assert.strictEqual(chests[id], 5, `${id} should be 5, got ${chests[id]}`);
  createAs(pid, "jackpot");
  for (const id of ECON.CHEST_IDS) assert.strictEqual(chests[id], 10, `${id} should stack to 10 on a second grant`);
});

t("badluck arms both pity counters to exactly one below their guarantee threshold", () => {
  const pid = "testpid_badluck";
  createAs(pid, "badluck");
  const pity = profiles().get(pid).pity;
  assert.strictEqual(pity.sinceEpic, ECON.PITY.epicAfter - 1);
  assert.strictEqual(pity.sinceNew, ECON.PITY.newItemAfter - 1);
  // and the published pityStatus() text actually reflects "next chest guarantees it"
  const status = ECON.pityStatus(pity);
  assert.strictEqual(status.epicIn, 1, "one more eligible chest should clear the epic guarantee");
  assert.strictEqual(status.newIn, 1);
});

t("chadslayer credits a Chad Bot win without requiring a real one, and stacks on repeat", () => {
  const pid = "testpid_chadslayer";
  createAs(pid, "chadslayer");
  assert.strictEqual(profiles().get(pid).botWins.hard, 1);
  createAs(pid, "chadslayer");
  assert.strictEqual(profiles().get(pid).botWins.hard, 2);
  // and it actually unlocks the beatBot-gated emote, same as a real win would
  const ghost = RULES.EMOTES.find(e => e.id === "em_ghost");
  assert.ok(RULES.emoteUnlocked(ghost, profiles().get(pid)), "Ghost Jig should unlock off the credited win");
});

t("onfire arms the daily streak one below the 30-day milestone, dated to yesterday", () => {
  const pid = "testpid_onfire";
  createAs(pid, "onfire");
  const daily = profiles().get(pid).daily;
  assert.strictEqual(daily.streak, 29);
  assert.strictEqual(daily.lastDate, RULES.yesterdayKey());
  const milestone = ECON.DAILY_STREAK_MILESTONES.find(m => m.streak === 30);
  assert.ok(milestone, "sanity: a 30-day milestone actually exists to arm toward");
});

t("resetme wipes the CURRENT profile back to brand-new, preserving only id/name", () => {
  const pid = "testpid_resetme";
  createAs(pid, "bugatti"); // first, dirty the profile with real state
  const before = profiles().get(pid);
  before.name = "Renamed";
  assert.ok(before.coins > 0 && before.chests, "sanity: profile has real state before reset");
  createAs(pid, "resetme");
  const after = profiles().get(pid);
  assert.strictEqual(after.id, pid, "id is preserved");
  assert.strictEqual(after.coins, 0, "coins reset to zero");
  assert.strictEqual(after.wins, 0);
  assert.strictEqual(after.lp, 0);
  for (const cid of ECON.CHEST_IDS) assert.strictEqual(after.chests[cid], 0, `${cid} chests should be zeroed`);
  assert.deepStrictEqual(after.owned.avatars, []);
});

t("moneyman grants +50,000 gold, and stacks on every join", () => {
  const pid = "testpid_moneyman";
  createAs(pid, "moneyman");
  assert.strictEqual(profiles().get(pid).coins, 50000, "first join grants exactly 50k");
  createAs(pid, "moneyman");
  assert.strictEqual(profiles().get(pid).coins, 100000, "a second join pours another 50k — deliberately repeatable");
});

t("bigchest grants 2 of every chest type, every time it's invoked", () => {
  const pid = "testpid_bigchest";
  createAs(pid, "bigchest");
  const chests = profiles().get(pid).chests;
  for (const id of ECON.CHEST_IDS) assert.strictEqual(chests[id], 2, `${id} should be 2, got ${chests[id]}`);
  createAs(pid, "bigchest");
  for (const id of ECON.CHEST_IDS) assert.strictEqual(chests[id], 4, `${id} should stack to 4 on a second grant`);
});

t("bigchest also books the chests as EARNED, so the inventory and the stats agree", () => {
  const pid = "testpid_bigchest_stats";
  createAs(pid, "bigchest");
  const p = profiles().get(pid);
  for (const id of ECON.CHEST_IDS) assert.strictEqual(p.chestStats.earned[id], 2, `${id} earned-count should match the grant`);
});

t("collector owns every cosmetic in the catalog and reads as a 100% collection", () => {
  const pid = "testpid_collector";
  createAs(pid, "collector");
  const p = profiles().get(pid);
  const owned = new Set(Object.values(p.owned).flat());
  for (const c of ECON.ALL_COSMETICS) assert.ok(owned.has(c.id), `${c.id} (${c.type}) should be owned`);
  assert.strictEqual(ECON.collectionStats([...owned]).pct, 100, "the tracked collection reads complete");
});

t("collector settles the collection milestones it just reached (gold + milestone chests)", () => {
  const pid = "testpid_collector_ms";
  createAs(pid, "collector");
  const p = profiles().get(pid);
  assert.ok(p.milestones.length > 0, "milestones were recorded, not silently skipped");
  assert.ok(p.coins > 0, "the milestone gold actually landed");
  // and it is idempotent — a second join must not pay the same milestones twice
  const coinsAfterFirst = p.coins, msAfterFirst = p.milestones.length;
  createAs(pid, "collector");
  assert.strictEqual(p.coins, coinsAfterFirst, "no double payout on a repeat join");
  assert.strictEqual(p.milestones.length, msAfterFirst);
});

t("veteran unlocks every emote in the game", () => {
  const pid = "testpid_veteran";
  createAs(pid, "veteran");
  const p = profiles().get(pid);
  for (const em of RULES.EMOTES) {
    assert.ok(RULES.emoteUnlocked(em, p), `${em.id} (${(em.unlock || {}).label}) should be unlocked`);
  }
});

t("…and does it WITHOUT faking the stats those emotes are gated on", () => {
  // This is the point of the code. Crowned is gated on 30 LP, Popcorn on 15
  // games, Mind Blown on 100 words — all three are leaderboard fields. The
  // emotes are granted outright instead, so the tray fills and the board does
  // not see a thing.
  const pid = "testpid_veteran_stats";
  createAs(pid, "veteran");
  const p = profiles().get(pid);
  assert.strictEqual(p.lp, 0, "no LP was invented to unlock Crowned");
  assert.strictEqual(p.gamesPlayed, 0, "no games were invented to unlock Popcorn");
  assert.strictEqual(p.totalCorrect, 0, "no words were invented to unlock Mind Blown");
  assert.strictEqual(p.wins, 0);
  assert.ok(p.owned.emotes.length >= RULES.EMOTES.length,
    "the emotes are granted outright, through the owned list emoteUnlocked honours");
});

t("broke zeroes the gold and leaves chests and cosmetics alone", () => {
  const pid = "testpid_broke";
  createAs(pid, "bugatti");
  createAs(pid, "bigchest");
  const p = profiles().get(pid);
  assert.ok(p.coins > 0 && p.chests.bronze === 2, "sanity: there is something to take away");
  createAs(pid, "broke");
  assert.strictEqual(p.coins, 0, "gold is gone");
  assert.strictEqual(p.chests.bronze, 2, "chests are untouched — only the wallet is emptied");
});

realLog("\n— the rule: no code may move the leaderboard —");

t("EVERY code leaves every leaderboard field exactly as it found it", () => {
  // The board is not just LP: gamesPlayed decides all-time ELIGIBILITY, and
  // wins/totalCorrect are compareRows TIEBREAKERS that move a real rank. A
  // placement mints real prizes (settleRewards), so "it only nudged a
  // tiebreaker" would still be paying somebody. Seeded with a live profile's
  // worth of board state, then every code is fired at it in turn.
  const SEED = { lp: 1234, wins: 7, gamesPlayed: 22, totalCorrect: 310, bestStreak: 9 };
  const ids = { daily: PERIOD.periodId("daily"), weekly: PERIOD.periodId("weekly") };
  const FIELDS = global.__spellbombTest.LEADERBOARD_FIELDS;
  assert.ok(FIELDS.length >= 5, "sanity: the real field list is being read");
  for (const name of global.__spellbombTest.NAME_CODE_NAMES) {
    // resetme is the documented exception: a reset must be able to zero its
    // own board fields. It only ever erases the player who typed it, and can
    // never lift anyone UP a ladder — see NAME_CODES in server.js.
    if (name === "resetme") continue;
    const pid = "testpid_board_" + name;
    createAs(pid, "SeedPlayer");
    const p = profiles().get(pid);
    Object.assign(p, SEED);
    // The CURRENT periods, so settlement has nothing closed to act on and the
    // only thing that could change these is the code itself.
    p.seasons = {
      daily: { [ids.daily]: { lp: 50, wins: 1, correct: 5, games: 1, firstAt: 1, lastAt: 1 } },
      weekly: { [ids.weekly]: { lp: 90, wins: 2, correct: 9, games: 2, firstAt: 1, lastAt: 1 } }
    };
    const seasonsBefore = JSON.stringify(p.seasons);
    createAs(pid, name);   // fire the code at a profile that is ON the boards
    for (const f of FIELDS)
      assert.strictEqual(p[f], SEED[f], `"${name}" moved ${f}: ${SEED[f]} → ${p[f]}`);
    assert.strictEqual(JSON.stringify(p.seasons), seasonsBefore, `"${name}" moved the season ladders`);
  }
});

t("…and the codes still did their real work on that same profile", () => {
  // The guard puts board fields back; it must not put EVERYTHING back.
  const p = profiles().get("testpid_board_moneyman");
  assert.strictEqual(p.coins, 50000, "moneyman still paid out");
  assert.strictEqual(p.lp, 1234, "…while the LP it was fired at is untouched");
  const c = profiles().get("testpid_board_bigchest");
  assert.strictEqual(c.chests.ultra, 2, "bigchest still granted chests");
  const v = profiles().get("testpid_board_veteran");
  assert.ok(v.owned.emotes.length >= RULES.EMOTES.length, "veteran still unlocked the tray");
  assert.strictEqual(v.gamesPlayed, 22, "…without inventing a single game");
});

t("resetme is the ONLY code allowed past the guard, and it is not live", () => {
  const codes = global.__spellbombTest.NAME_CODE_NAMES;
  const live = global.__spellbombTest.LIVE_NAME_CODES;
  assert.ok(!live.includes("resetme"), "resetme must never be live in production");
  for (const n of codes) if (n !== "resetme") assert.ok(live.includes(n), `"${n}" should be live`);
});

t("every cheat name is reserved — none of them collide with a production NAME_EASTER_EGGS key", () => {
  const cheatNames = global.__spellbombTest.NAME_CODE_NAMES;
  assert.ok(cheatNames.length >= 11, "sanity: the real table is being read, not an empty stand-in");
  for (const n of cheatNames) {
    assert.ok(!Object.prototype.hasOwnProperty.call(RULES.NAME_EASTER_EGGS, n), `"${n}" collides with a production easter egg`);
  }
});

t("every cheat name is actually typeable — 12 characters or fewer, the name input's maxlength", () => {
  for (const n of global.__spellbombTest.NAME_CODE_NAMES) {
    assert.ok(n.length <= 12, `"${n}" is ${n.length} chars — the home screen's name box would truncate it`);
    assert.strictEqual(n, n.toLowerCase(), `"${n}" must be lowercase — lookup lowercases the typed name`);
  }
});

t("an inherited Object.prototype key is not a cheat — \"constructor\" is just a player", () => {
  const pid = "testpid_proto";
  createAs(pid, "constructor");
  const p = profiles().get(pid);
  assert.strictEqual(p.coins, 0, "no grant fired");
  assert.strictEqual(p.lp, 0);
});

t("an unrecognized name is a clean no-op — no profile field is touched", () => {
  const pid = "testpid_noop";
  createAs(pid, "totallyRegularName");
  const p = profiles().get(pid);
  assert.strictEqual(p.coins, 0);
  assert.deepStrictEqual(p.chests, ECON.CHEST_IDS.reduce((m, id) => (m[id] = 0, m), {}));
});

realLog(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
