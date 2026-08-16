"use strict";
/* =====================================================================
   SPELLBOMB — privacy, terms, and the right to be forgotten
   Run: node test/privacy.test.js

   A privacy policy is a promise, and an untested promise is a press
   release. This file holds the two policy pages to the code:

     1. The pages exist, are reachable on clean URLs, and are entirely
        self-contained (a policy must render with no network available).
     2. The specific factual claims they make — no cookies, no trackers,
        no analytics, no free-text chat, no in-app purchase — are TRUE of
        the code as it actually stands.
     3. "Delete everything" really deletes everything: the profile is gone
        from memory and from disk, and the player's name is scrubbed off
        any frozen leaderboard rather than left sitting there.

   If a future change makes one of these claims false, this file fails and
   the policy gets corrected in the same commit as the behaviour. That is
   the whole point of it.
   ===================================================================== */
const assert = require("assert");
const path = require("path");
const fs = require("fs");
const Module = require("module");

const ROOT = path.join(__dirname, "..");
const read = p => fs.readFileSync(path.join(ROOT, p), "utf8");

let passed = 0, failed = 0;
function t(name, fn) {
  try { fn(); console.log("  ✅ " + name); passed++; }
  catch (e) { console.error("  ❌ " + name + "\n     " + (e && e.message)); failed++; process.exitCode = 1; }
}

const privacy = read("public/privacy.html");
const terms = read("public/terms.html");
const indexHtml = read("public/index.html");
const gameJs = read("public/js/game.js");
const serverJs = read("server.js");

console.log("\n— the policy pages exist and stand on their own —");

t("both pages are real files in public/", () => {
  assert.ok(privacy.length > 2000, "privacy.html has substance");
  assert.ok(terms.length > 2000, "terms.html has substance");
  assert.ok(/<title>Privacy Policy — SpellBomb<\/title>/.test(privacy), "privacy page is titled");
  assert.ok(/<title>Terms of Use — SpellBomb<\/title>/.test(terms), "terms page is titled");
});

t("neither page makes a single network request", () => {
  // A policy page has to render for a portal reviewer on a bad connection, and
  // must never be the thing that leaks a request to a third party. No external
  // scripts, no CDN stylesheets, no web fonts, no remote images, no iframes.
  for (const [name, html] of [["privacy", privacy], ["terms", terms]]) {
    assert.ok(!/<script/i.test(html), `${name}.html has no script at all`);
    assert.ok(!/<iframe/i.test(html), `${name}.html embeds nothing`);
    assert.ok(!/<link[^>]+stylesheet/i.test(html), `${name}.html loads no external stylesheet`);
    // The only href/src values allowed are same-origin paths, mailto:, and
    // anchors. Anything with a scheme+host is an outbound request.
    const urls = [...html.matchAll(/(?:href|src)="([^"]+)"/g)].map(m => m[1]);
    for (const u of urls) {
      assert.ok(/^(\/|#|mailto:)/.test(u), `${name}.html links only to same-origin or mailto (found: ${u})`);
    }
  }
});

t("both pages carry the same last-updated date, and link to each other", () => {
  const dateRe = /Last updated: (\d{1,2} \w+ \d{4})/;
  const pd = privacy.match(dateRe), td = terms.match(dateRe);
  assert.ok(pd && td, "both pages state when they were last updated");
  assert.strictEqual(pd[1], td[1], "the two pages were updated together");
  assert.ok(privacy.includes('href="/terms"'), "privacy links to terms");
  assert.ok(terms.includes('href="/privacy"'), "terms links to privacy");
  assert.ok(privacy.includes('href="/"') && terms.includes('href="/"'), "both link back to the game");
});

t("a contact address for data requests is published", () => {
  // GDPR and COPPA both assume a human can be reached. A policy with no
  // contact route is not a policy.
  assert.ok(/mailto:[^"]+@[^"]+/.test(privacy), "privacy page publishes a contact address");
  assert.ok(/mailto:[^"]+@[^"]+/.test(terms), "terms page publishes a contact address");
});

console.log("\n— the claims the policy makes are true of the code —");

t("the game really does set no cookies", () => {
  // Claimed in the "short version" and load-bearing for the COPPA section.
  assert.ok(!/res\.cookie\(/.test(serverJs), "the server never calls res.cookie");
  assert.ok(!/cookie:\s*(true|\{)/.test(serverJs), "socket.io is not configured to set its session cookie");
  assert.ok(!/document\.cookie\s*=/.test(gameJs), "the client never writes document.cookie");
});

t("there is no third-party analytics, tracker or ad network on the page", () => {
  const forbidden = [
    "google-analytics", "googletagmanager", "gtag(", "connect.facebook",
    "doubleclick", "hotjar", "mixpanel", "segment.com", "amplitude",
    "sentry.io", "plausible.io", "fathom", "matomo"
  ];
  for (const needle of forbidden) {
    assert.ok(!indexHtml.includes(needle), `index.html contains no ${needle}`);
    assert.ok(!gameJs.includes(needle), `game.js contains no ${needle}`);
  }
  // Nothing on the page may load script from another origin, either.
  const externalScripts = [...indexHtml.matchAll(/<script[^>]+src="(https?:)?\/\/[^"]+"/g)];
  assert.strictEqual(externalScripts.length, 0, "no script is loaded from another origin");
});

t("there is no free-text chat — the child-safety claim the policy leans on", () => {
  const RULES = require("../lib/rules");
  assert.ok(Array.isArray(RULES.QUICK_RESPONSES), "quick responses are a fixed list");
  assert.ok(RULES.QUICK_RESPONSES.length > 0 && RULES.QUICK_RESPONSES.length <= 12,
    "a short fixed list, not an open channel");
  for (const q of RULES.QUICK_RESPONSES) {
    assert.strictEqual(typeof q.text, "string", "every response is canned server-side text");
  }
  // The claim is "nobody can type a message to anybody" — so no socket handler
  // may accept arbitrary player text and rebroadcast it. send_emote takes an
  // id; quick responses take an id. Neither takes a body.
  assert.ok(!/socket\.on\("(chat|say|message|send_message)"/.test(serverJs),
    "there is no chat/message socket handler");
  assert.ok(/socket\.on\("send_emote", \(\{ id \}/.test(serverJs),
    "emotes are sent by id, never as free text");
});

t("there is no in-app purchase — cosmetics cannot be bought with money", () => {
  // Claimed in both documents and central to the COPPA position.
  for (const needle of ["stripe", "paypal", "checkout.session", "iap", "in_app_purchase"]) {
    assert.ok(!serverJs.toLowerCase().includes(needle), `the server has no ${needle} integration`);
  }
  assert.ok(terms.includes("no in-app purchase") || terms.includes("no paid currency"),
    "the terms say so plainly");
});

t("the IP claim holds: counted in memory, never persisted, never logged", () => {
  // The policy promises the address is used only to cap concurrent connections
  // and is never written anywhere. socketsByIp is a Map that lives and dies
  // with the process; nothing may write an address to storage or to a log.
  assert.ok(/const socketsByIp = new Map\(\)/.test(serverJs), "connection counting is an in-memory Map");
  assert.ok(!/console\.log\([^)]*\bip\b[^)]*\)/.test(serverJs), "no log line prints an IP");
  assert.ok(!/INSERT INTO[^"]*ip/i.test(serverJs), "no SQL writes an IP");
});

console.log("\n— the game points players at the policy, and at the delete button —");

t("Settings carries the data card, the two links and the delete button", () => {
  assert.ok(indexHtml.includes('id="deleteDataBtn"'), "the delete button exists");
  assert.ok(/class="btn danger"/.test(indexHtml), "it is the one destructive button in the game, styled as such");
  const settings = indexHtml.slice(indexHtml.indexOf('id="screen-settings"'));
  const body = settings.slice(0, settings.indexOf("</section>"));
  assert.ok(body.includes('href="/privacy"'), "Settings links to the privacy policy");
  assert.ok(body.includes('href="/terms"'), "Settings links to the terms");
  assert.ok(body.includes('id="deleteDataBtn"'), "and the delete button is on the Settings screen itself");
});

t("About explains the data position and links to both documents", () => {
  const about = indexHtml.slice(indexHtml.indexOf('id="screen-about"'));
  const body = about.slice(0, about.indexOf("</section>"));
  assert.ok(body.includes('href="/privacy"'), "About links to the privacy policy");
  assert.ok(body.includes('href="/terms"'), "About links to the terms");
});

t("the delete button is wired, double-confirmed, and clears the browser", () => {
  assert.ok(/\$\("deleteDataBtn"\)\?\.addEventListener\("click",deleteMyData\)/.test(gameJs),
    "the button calls deleteMyData");
  const fn = gameJs.slice(gameJs.indexOf("function deleteMyData"), gameJs.indexOf('socket.on("data_deleted"'));
  assert.strictEqual((fn.match(/window\.confirm\(/g) || []).length, 2,
    "irreversible destruction asks twice");
  assert.ok(fn.includes('socket.emit("delete_my_data")'), "and then tells the server");
  const handler = gameJs.slice(gameJs.indexOf('socket.on("data_deleted"'));
  assert.ok(/startsWith\("spellbomb"\)/.test(handler.slice(0, 900)),
    "every spellbomb_* key is cleared, including the profile backup that would otherwise restore it");
  assert.ok(/window\.location\.reload\(\)/.test(handler.slice(0, 900)), "and the page reloads into a fresh profile");
});

t("the erasure handler cannot be pointed at somebody else's profile", () => {
  // The single most important property of this feature: it takes no pid.
  const h = serverJs.slice(serverJs.indexOf('socket.on("delete_my_data"'));
  const body = h.slice(0, h.indexOf("\n  });"));
  assert.ok(/socket\.on\("delete_my_data", \(\) =>/.test(body),
    "the handler accepts no arguments at all — no pid to forge");
  assert.ok(body.includes("myProfile()"), "it deletes only the profile this socket announced as its own");
});

console.log("\n— erasure actually erases (driving the real server) —");

/* Boot the real server.js against the same stub harness the integration suite
   uses, so these are the production code paths, not doubles. */
const socketRegistry = new Map();
let connectionHandler = null;
const stubs = {
  express: Object.assign(() => ({ set() {}, use() {}, get() {}, post() {} }),
    { static: () => (req, res, next) => {}, json: () => (req, res, next) => {} }),
  "socket.io": {
    Server: class {
      constructor() { this.sockets = { sockets: socketRegistry }; }
      on(ev, cb) { if (ev === "connection") connectionHandler = cb; }
      to() { return { except() { return this; }, emit() {} }; }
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
process.env.SPELLBOMB_TEST = "1";   // exposes global.__spellbombTest
delete process.env.DATABASE_URL;
delete process.env.ALLOW_TEST_CHEATS;
fs.rmSync(path.join(ROOT, "data"), { recursive: true, force: true });
const quiet = console.log;
console.log = () => {};
require(path.join(ROOT, "server.js"));
console.log = quiet;

const HOOK = global.__spellbombTest;
let ipc = 0;
function fakeSocket(id) {
  const s = {
    id, handlers: {}, sent: [], connected: true, _rooms: new Set([id]),
    handshake: { headers: {}, address: `10.9.0.${++ipc}` },
    on(ev, cb) { this.handlers[ev] = cb; },
    emit(ev, payload) { this.sent.push({ ev, payload }); },
    join(r) { this._rooms.add(r); }, leave(r) { this._rooms.delete(r); },
    fire(ev, payload) { return this.handlers[ev](payload); },
    last(ev) { const m = this.sent.filter(x => x.ev === ev); return m.length ? m[m.length - 1].payload : null; }
  };
  socketRegistry.set(id, s);
  connectionHandler(s);
  return s;
}

t("delete_my_data removes the profile from memory and from disk", () => {
  const pid = "erase-me-000001";
  const s = fakeSocket("sock-erase-1");
  s.fire("profile_hello", { pid, name: "Doomed" });
  const prof = HOOK.profiles.get(pid);
  assert.ok(prof, "the profile exists before deletion");
  prof.coins = 12345;
  HOOK.flushProfilesSync();
  assert.ok(HOOK.reloadProfilesFromDisk().has(pid), "and it is on disk before deletion");

  s.fire("delete_my_data");
  const reply = s.last("data_deleted");
  assert.ok(reply && reply.ok === true, "the server confirms the deletion");
  assert.ok(!HOOK.profiles.get(pid), "the profile is gone from memory");
  HOOK.flushProfilesSync();
  assert.ok(!HOOK.reloadProfilesFromDisk().has(pid), "and gone from disk");
});

t("the same id afterwards is a brand-new profile, not the old one", () => {
  const pid = "erase-me-000002";
  const a = fakeSocket("sock-erase-2");
  // NB: not "rich" / "bugatti" / any other NAME_EASTER_EGGS key — those grant
  // gold on sight and would make a fresh profile look like a surviving one.
  a.fire("profile_hello", { pid, name: "Hoarder" });
  HOOK.profiles.get(pid).coins = 999999;
  a.fire("delete_my_data");

  const b = fakeSocket("sock-erase-3");
  b.fire("profile_hello", { pid, name: "Hoarder" });
  const fresh = HOOK.profiles.get(pid);
  assert.ok(fresh, "a profile exists again (they kept playing)");
  assert.strictEqual(fresh.coins, 0, "but it starts from zero — nothing survived");
  assert.strictEqual(fresh.lp, 0, "no Leader Points carried over");
  assert.strictEqual(fresh.gamesPlayed, 0, "no history carried over");
});

t("a frozen leaderboard keeps its ranks but loses the deleted player's name", () => {
  // The subtle half of erasure: other players were PAID from these boards, so
  // the rows cannot simply vanish — but the personal data has to.
  const pid = "erase-me-000003";
  HOOK.profiles.set(pid, { v: 2, id: pid, name: "Vanishing", coins: 0, lp: 500 });
  HOOK.rewards.snapshots.set("weekly|2026-W30", {
    periodType: "weekly", periodId: "2026-W30", entrants: 2,
    rows: [
      { profileId: pid, name: "Vanishing", avatar: "av_x", rank: 1, score: 500 },
      { profileId: "someone-else-01", name: "Bystander", avatar: "av_y", rank: 2, score: 400 }
    ]
  });

  HOOK.forgetProfile(pid);

  const snap = HOOK.rewards.snapshots.get("weekly|2026-W30");
  const mine = snap.rows.find(r => r.rank === 1);
  const theirs = snap.rows.find(r => r.rank === 2);
  assert.strictEqual(mine.profileId, null, "the deleted player's id is gone from the frozen board");
  assert.strictEqual(mine.name, "(deleted player)", "and so is their name");
  assert.strictEqual(mine.avatar, null, "and their avatar");
  assert.strictEqual(mine.rank, 1, "but the rank stays — history is not rewritten");
  assert.strictEqual(mine.score, 500, "and so does the score it was paid from");
  assert.strictEqual(theirs.name, "Bystander", "the other player is untouched");
  assert.strictEqual(theirs.rank, 2, "and keeps the placement they were paid for");
});

t("deleting a profile that was never here is a clean no-op", () => {
  assert.strictEqual(HOOK.forgetProfile("never-existed-here"), false, "returns false rather than throwing");
  assert.strictEqual(HOOK.forgetProfile("!!bad pid!!"), false, "an invalid id is rejected too");
});

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exitCode = 1;
// The stub harness leaves server.js's timers and listeners live; nothing else
// runs after this file, so exit rather than hanging on an open handle.
setImmediate(() => process.exit(failed ? 1 : 0));
