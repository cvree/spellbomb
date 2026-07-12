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

/* ---- stub express + socket.io before server.js loads ---- */
let connectionHandler = null;
const broadcasts = []; // every io.to(room).emit(...) lands here
const stubs = {
  express: Object.assign(() => ({ use() {}, get() {}, post() {} }), { static: () => (req, res, next) => {} }),
  "socket.io": {
    Server: class {
      constructor() {}
      on(ev, cb) { if (ev === "connection") connectionHandler = cb; }
      to(target) { return { emit(ev, payload) { broadcasts.push({ target, ev, payload }); } }; }
    }
  }
};
function lastBroadcast(ev) {
  const m = broadcasts.filter(b => b.ev === ev);
  return m.length ? m[m.length - 1].payload : null;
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
function fakeSocket(id) {
  const s = {
    id, handlers: {}, sent: [],
    on(ev, cb) { this.handlers[ev] = cb; },
    emit(ev, payload) { this.sent.push({ ev, payload }); },
    join() {}, leave() {},
    fire(ev, payload) { return this.handlers[ev](payload); },
    last(ev) { const m = this.sent.filter(x => x.ev === ev); return m.length ? m[m.length - 1].payload : null; },
    all(ev) { return this.sent.filter(x => x.ev === ev).map(x => x.payload); }
  };
  connectionHandler(s);
  return s;
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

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

  await t("the 'rich' coin cheat is dead without ALLOW_TEST_CHEATS=1", async () => {
    const host = fakeSocket("sock-host-3");
    host.fire("profile_hello", { pid: "testpid_rich_001", name: "rich", avatar: "🧙" });
    await sleep(200);
    host.fire("create_room", { name: "rich", avatar: "🧙", pid: "testpid_rich_001" });
    const prof = host.last("profile_data").profile;
    const upd = host.last("profile_update");
    assert.strictEqual(prof.coins, 0);
    assert.strictEqual(upd, null, "no coin top-up was pushed");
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

  console.log(`\n${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
})();
