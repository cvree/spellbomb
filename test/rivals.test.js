"use strict";
/* =====================================================================
   RIVALS + THE COMEBACK — the two retention systems, and the rules that
   keep them from becoming dark patterns.
   Run: node test/rivals.test.js

   The privacy section is the important one. A rival report may only ever
   contain what the leaderboard already prints, and a pin must never be
   addressable by profile id — because in this game the profile id IS the
   credential (getProfile is the whole auth model, and the Profile screen
   prints it as the transfer code). A leaderboard row carrying a pid would
   publish every player's account key. That is asserted here against the
   real server projection, not just against the pure module.
   ===================================================================== */
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const R = require("../lib/rivals.js");
const C = require("../lib/comeback.js");

let passed = 0, failed = 0;
function t(name, fn) {
  try { fn(); console.log("  ✅ " + name); passed++; }
  catch (e) { console.log("  ❌ " + name + "\n     " + e.message); failed++; }
}
const SERVER = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");

console.log("\n— rivals: one pointer, never a list —");

t("a pin holds ONE rival and the snapshot last shown", () => {
  const pin = R.newPin("abc123", { name: "Bonkerton", lp: 500, rank: 4 }, 1000);
  assert.strictEqual(pin.pid, "abc123");
  assert.strictEqual(pin.seen.lp, 500);
  assert.strictEqual(pin.seen.rank, 4);
  assert.ok(!Array.isArray(pin.pid), "a pin is a pointer, not a collection");
});

t("you cannot make a rival of yourself, or of someone who has never played", () => {
  assert.strictEqual(R.pinnable({ id: "me", gamesPlayed: 5 }, "me").ok, false);
  assert.strictEqual(R.pinnable({ id: "them", gamesPlayed: 0 }, "me").ok, false);
  assert.strictEqual(R.pinnable(null, "me").ok, false);
  assert.strictEqual(R.pinnable({ id: "them", gamesPlayed: 1 }, "me").ok, true);
  // every refusal explains itself in words a player can read
  for (const bad of [[{ id: "me", gamesPlayed: 5 }, "me"], [{ id: "t", gamesPlayed: 0 }, "me"], [null, "me"]]) {
    const r = R.pinnable(bad[0], bad[1]);
    assert.ok(r.reason && r.reason.length > 8, "a refusal says why: " + JSON.stringify(r));
  }
});

console.log("\n— rivals: the sentence —");

t("being overtaken is the one thing worth interrupting somebody for", () => {
  const pin = R.newPin("x", { name: "Derp", lp: 100, rank: 5 }, 0);
  // they were behind you (rank 5 vs your 3); now they are ahead (rank 2 vs your 4)
  const rep = R.report(pin, { name: "Derp", lp: 900, rank: 2 }, { rank: 3 }, { rank: 4 });
  assert.strictEqual(rep.kind, "passed_you");
  assert.ok(rep.urgent, "an overtake is urgent");
  assert.ok(/passed you/i.test(rep.line), rep.line);
});

t("passing them is reported too — a rivalry cuts both ways", () => {
  const pin = R.newPin("x", { name: "Derp", lp: 900, rank: 2 }, 0);
  const rep = R.report(pin, { name: "Derp", lp: 900, rank: 6 }, { rank: 4 }, { rank: 3 });
  assert.strictEqual(rep.kind, "you_passed");
  assert.ok(/you passed/i.test(rep.line), rep.line);
});

t("no movement still says something useful — the gap, in the right direction", () => {
  const pin = R.newPin("x", { name: "Derp", lp: 500, rank: 4 }, 0);
  const behind = R.report(pin, { name: "Derp", lp: 500, rank: 4 }, { rank: 6, lp: 200 }, { rank: 6, lp: 200 });
  assert.strictEqual(behind.kind, "quiet");
  assert.ok(/behind/i.test(behind.line), behind.line);
  const ahead = R.report(pin, { name: "Derp", lp: 500, rank: 4 }, { rank: 2, lp: 900 }, { rank: 2, lp: 900 });
  assert.ok(/ahead/i.test(ahead.line), ahead.line);
  const level = R.gapText({ name: "Derp", lp: 500 }, { lp: 500 });
  assert.ok(/level/i.test(level), level);
});

t("LP they gained while you were away is reported with the real number", () => {
  const pin = R.newPin("x", { name: "Derp", lp: 500, rank: 4 }, 0);
  const rep = R.report(pin, { name: "Derp", lp: 740, rank: 4 }, { rank: 4 }, { rank: 4 });
  assert.strictEqual(rep.kind, "gained");
  assert.ok(rep.line.includes("240"), "names the actual LP gained: " + rep.line);
});

t("marking seen moves the baseline, so the same news is never told twice", () => {
  const pin = R.newPin("x", { name: "Derp", lp: 100, rank: 5 }, 0);
  const now = { name: "Derp", lp: 900, rank: 2 };
  const first = R.report(pin, now, { rank: 3 }, { rank: 4 });
  assert.strictEqual(first.kind, "passed_you");
  R.markSeen(pin, now, 123);
  const second = R.report(pin, now, { rank: 4 }, { rank: 4 });
  assert.notStrictEqual(second.kind, "passed_you", "the overtake is old news now");
});

t("an unranked rival (rank 0) is never treated as being ahead of you", () => {
  assert.strictEqual(R.betterRank(0, 5), false, "unranked is not better than #5");
  assert.strictEqual(R.betterRank(5, 0), true, "#5 beats unranked");
  assert.strictEqual(R.betterRank(3, 9), true);
});

console.log("\n— rivals: PRIVACY (the rule that shaped the feature) —");

t("a snapshot carries ONLY public leaderboard fields", () => {
  const snap = R.snapshot({
    name: "Derp", lp: 5, rank: 2, wins: 1,
    // none of these may survive
    id: "SECRET_PID", coins: 99999, email: "a@b.c", claims: ["x"], daily: { streak: 4 }
  });
  assert.deepStrictEqual(Object.keys(snap).sort(), ["lp", "name", "rank", "wins"],
    "a rival snapshot is exactly four public fields, got: " + Object.keys(snap));
});

t("a report never contains a profile id", () => {
  const pin = R.newPin("SECRET_PID", { name: "Derp", lp: 1, rank: 9 }, 0);
  const rep = R.report(pin, { name: "Derp", lp: 500, rank: 2 }, { rank: 3 }, { rank: 5 });
  assert.ok(!JSON.stringify(rep).includes("SECRET_PID"),
    "the pinned player's id must never reach a payload: " + JSON.stringify(rep));
});

t("THE SERVER addresses rivals by an opaque handle, never by the profile id", () => {
  // The id is the credential — see rivalIdOf()'s comment in server.js.
  assert.ok(/function rivalIdOf/.test(SERVER), "there is a handle minter");
  assert.ok(/crypto\.randomBytes/.test(SERVER.slice(SERVER.indexOf("function rivalIdOf"), SERVER.indexOf("function rivalIdOf") + 400)),
    "the handle is RANDOM, not derived from the id — there is nothing to reverse");
  assert.ok(/socket\.on\("rival_pin", \(\{ rid \}/.test(SERVER),
    "pinning takes a rid, not a pid");
  const rowFn = SERVER.slice(SERVER.indexOf("function rivalRow"), SERVER.indexOf("function myRivalRow"));
  assert.ok(!/pid:\s*p\.id/.test(rowFn), "a rival row must not carry the raw profile id");
  assert.ok(/rid:\s*rivalIdOf\(p\)/.test(rowFn), "it carries the handle instead");
});

t("THE SERVER never spreads a raw gauntlet run into a profile payload", () => {
  // gauntlet.run.current.word is the answer to the word being spoken RIGHT NOW.
  const pp = SERVER.slice(SERVER.indexOf("function publicProfile"), SERVER.indexOf("function publicProfile") + 3000);
  assert.ok(/gauntlet:\s*rawGauntlet/.test(pp),
    "publicProfile must project the gauntlet explicitly rather than spreading it");
  assert.ok(!/\.\.\.prof\.gauntlet/.test(pp), "the raw run object is never spread into a payload");
  // the projection names only record/budget fields — never `run` or `current`
  const proj = pp.slice(pp.indexOf("gauntlet: rawGauntlet"), pp.indexOf("rival: rawRival"));
  assert.ok(!/\brun\b\s*:/.test(proj) && !/current/.test(proj),
    "the live run and the word in flight never cross the wire: " + proj.slice(0, 200));
});

console.log("\n— the comeback: a gift, never a bill —");

t("a short absence is not a comeback — no banner for someone who played yesterday", () => {
  const now = Date.now();
  for (const d of [0, 1, 2]) {
    assert.strictEqual(C.comebackFor({ lastPlayed: now - d * C.DAY_MS, now, dayKey: "k" }), null,
      d + " days away must not trigger a card");
  }
  assert.ok(C.comebackFor({ lastPlayed: now - C.AWAY_DAYS_MIN * C.DAY_MS, now, dayKey: "k" }),
    "the documented threshold does trigger");
});

t("a profile that has NEVER played is not a returning player", () => {
  assert.strictEqual(C.daysAway(0, Date.now()), 0, "lastPlayed 0 means no session to be away from");
  assert.strictEqual(C.comebackFor({ lastPlayed: 0, now: Date.now(), dayKey: "k" }), null);
});

t("the gift grows with the absence and every tier is reachable", () => {
  let prevGold = -1;
  for (const tier of C.TIERS) {
    const got = C.tierFor(tier.days);
    assert.strictEqual(got.key, tier.key, "exactly " + tier.days + " days lands on " + tier.key);
    assert.ok(tier.gold > prevGold, "each tier pays more than the last");
    assert.ok(tier.chest && tier.head && tier.line, "every tier has a gift and something to say");
    prevGold = tier.gold;
  }
});

t("NOTHING in the comeback can take anything away", () => {
  const raw = fs.readFileSync(path.join(__dirname, "..", "lib", "comeback.js"), "utf8");
  /* Comments are stripped first, deliberately. The module's header discusses
     expiry and countdowns at length in order to explain why it refuses to
     implement them — banning the WORDS would ban the reasoning, which is the
     most valuable thing in the file. What must not exist is the mechanism. */
  const code = raw.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
  assert.ok(!/expire|expiry|deadline|countdown|forfeit|decay|penal/i.test(code),
    "no expiry, countdown or penalty MECHANISM may exist in the comeback module");
  assert.ok(!/-=|\bMath\.min\(.*streak/i.test(code),
    "nothing in it subtracts from a player's holdings");
  const offer = C.comebackFor({ lastPlayed: Date.now() - 40 * C.DAY_MS, now: Date.now(), streak: 9, dayKey: "k" });
  assert.ok(offer.gold > 0 && offer.chest, "it only ever grants");
  assert.ok(/no catch|no timer/i.test(offer.fine), "and says so plainly: " + offer.fine);
});

t("the streak freeze is offered only when there is a real streak to protect", () => {
  assert.strictEqual(C.freezeOffer(0, 10), null, "no streak, no freeze");
  assert.strictEqual(C.freezeOffer(2, 10), null, "a 2-day streak is below the bar");
  assert.strictEqual(C.freezeOffer(9, 1), null, "not away long enough to have lost it");
  const f = C.freezeOffer(9, 10);
  assert.strictEqual(f.streak, 9, "it restores the streak they actually had");
  assert.ok(/streak/i.test(f.line));
});

t("the claim key is per-day AND per-tier, so one lapse pays exactly once", () => {
  const now = Date.now();
  const a = C.comebackFor({ lastPlayed: now - 10 * C.DAY_MS, now, dayKey: "2026-08-26" });
  const b = C.comebackFor({ lastPlayed: now - 10 * C.DAY_MS, now, dayKey: "2026-08-26" });
  assert.strictEqual(a.key, b.key, "the same lapse on the same day is the same claim");
  const later = C.comebackFor({ lastPlayed: now - 10 * C.DAY_MS, now, dayKey: "2026-09-30" });
  assert.notStrictEqual(a.key, later.key, "a genuinely separate lapse later is a separate claim");
});

console.log("\n— the comeback: the server's first-contact anchor —");

t("a profile is stamped on first contact and granted NOTHING", () => {
  /* Without this, shipping the feature would hand a gift to every existing
     player whose last session happened to be over three days ago — a large,
     unplanned, retroactive payout into a live economy. */
  const fn = SERVER.slice(SERVER.indexOf("function grantComeback"), SERVER.indexOf("function grantComeback") + 2600);
  assert.ok(/cbAnchor/.test(fn), "there is a first-contact anchor");
  assert.ok(/if \(!prof\.cbAnchor\)[\s\S]{0,220}return null/.test(fn),
    "first contact stamps the anchor and returns nothing");
  assert.ok(/Math\.max\(prof\.lastPlayed \|\| 0, prof\.cbAnchor \|\| 0\)/.test(fn),
    "an absence is measured from a point the server can actually vouch for");
});

t("the streak freeze cannot be used to replay a Daily that was already banked", () => {
  const fn = SERVER.slice(SERVER.indexOf('socket.on("freeze_use"'), SERVER.indexOf('socket.on("freeze_use"') + 2000);
  assert.ok(/yesterdayKey\(\)/.test(fn), "a restored streak is anchored to yesterday so today continues it");
  assert.ok(/prof\.daily\.lastDate === todayKey\(\)/.test(fn),
    "…and the handler refuses once today's Daily is already done, or that re-anchoring would pay its gold twice");
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
