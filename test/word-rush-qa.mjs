// Word Rush client QA. Drives the REAL served client (public/index.html +
// public/js/word-rush.js) through Playwright against a stubbed socket
// (test/qa-serve.js), on a phone profile, and asserts the things that decide
// whether the mode is playable at all:
//
//   · the honeycomb renders seven letters with the centre marked, in the
//     SERVER's order, and nothing in the client can ever re-order them
//   · typing, tapping hexes, deleting and submitting all work, and a
//     submission leaves as ONE rush_submit emit
//   · a valid word lands instantly: chip, score, combo
//   · the combo names its rung, drains toward the server's deadline, and
//     announces itself when it dies
//   · every rejection says something different and specific
//   · the clock escalates on the SERVER's numbers, not the browser's
//   · the round locks at 0:00 and the input dies with it
//   · the results show reaches the podium, the awards and the word wall
//   · a spectator can watch and cannot type
//
// Run:  npm run test:rush
//   Requires Playwright + Chromium. QA_CHROMIUM overrides the binary,
//   QA_PORT the port (default 8103).

import { chromium, devices } from "playwright";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

const EXE = process.env.QA_CHROMIUM || (() => { try { return chromium.executablePath(); } catch { return undefined; } })();
const PORT = process.env.QA_PORT || 8103;
const BASE = "http://localhost:" + PORT;

let pass = 0, fail = 0;
const fails = [];
function ok(name, cond, extra = "") {
  if (cond) { pass++; console.log("  ✓ " + name); }
  else { fail++; fails.push(name + (extra ? " — " + extra : "")); console.log("  ✗ " + name + (extra ? "  <<< " + extra : "")); }
}
function section(t) { console.log("\n── " + t + " ──"); }

const srv = spawn("node", [new URL("./qa-serve.js", import.meta.url).pathname], { env: { ...process.env, QA_PORT: String(PORT) }, stdio: ["ignore", "pipe", "pipe"] });
await new Promise(res => srv.stdout.once("data", res));
await sleep(150);

const browser = await chromium.launch({
  executablePath: EXE, timeout: 25000,
  args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--no-first-run",
    "--disable-component-update", "--disable-background-networking",
    "--disable-features=Translate,OptimizationHints", "--disable-sync",
    "--metrics-recording-only", "--mute-audio"],
});
const iPhone = devices["iPhone 13"];

// The board every test plays. Mirrors the shape lib/rush-puzzles.js ships.
const BOARD = { id: "qa1", center: "t", outer: ["a", "c", "i", "p", "n", "l"], totalWords: 40, totalPangrams: 1, perfectScore: 1500 };
const RULES = { minLen: 4, letters: 7, pangramBonus: 150, heatLadder: [1, 1, 1, 1.25, 1.5, 2, 2.5, 3], heatWindowMs: 6500, baseByLen: { 4: 10, 5: 20, 6: 35, 7: 55, 8: 80, 9: 110 }, finalCountdownMs: 10000,
  // The named rungs, exactly as lib/word-rush.js sends them.
  comboTiers: [
    { at: 2, key: "nice", label: "NICE", emoji: "\u2728" },
    { at: 3, key: "sweet", label: "SWEET", emoji: "\uD83D\uDCAB" },
    { at: 4, key: "fire", label: "ON FIRE", emoji: "\uD83D\uDD25" },
    { at: 5, key: "blazing", label: "BLAZING", emoji: "\uD83C\uDF0B" },
    { at: 6, key: "unreal", label: "UNREAL", emoji: "\u26A1" },
    { at: 7, key: "godly", label: "UNSTOPPABLE", emoji: "\uD83D\uDC51" },
    { at: 9, key: "cosmic", label: "SPELLBOUND", emoji: "\uD83C\uDF1F" }
  ] };

async function newClient() {
  const ctx = await browser.newContext({ ...iPhone, permissions: ["clipboard-read", "clipboard-write"] });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(String(e)));
  page.on("console", m => {
    if (m.type() !== "error") return;
    const t = m.text();
    if (!/Failed to load resource|net::ERR|status of 40|status of 50|fonts\.g/.test(t)) errors.push("console:" + t);
  });
  await page.goto(BASE + "/", { waitUntil: "load" });
  await sleep(120);
  await page.evaluate(() => { const b = document.getElementById("tutorSkip"); if (b && document.getElementById("tutorialGate")?.classList.contains("show")) b.click(); });
  await page.evaluate(() => { const b = document.getElementById("soundGateBtn"); if (b && document.getElementById("soundGate")?.classList.contains("show")) b.click(); });
  return { ctx, page, errors };
}
const server = (page, ev, payload) => page.evaluate(([e, p]) => window.__mock.server(e, p), [ev, payload]);
/* The score ROLLS to its new value over ~340ms rather than snapping (a number
   that lands already correct is information, not a reward). So every read of
   it here waits for the roll to settle first — and the thing being asserted is
   the property that actually matters: wherever it travels, it lands exactly on
   the server's number. */
const settledScore = async (page, id = "rushScore") => {
  await page.waitForFunction(el => {
    const n = document.getElementById(el);
    return n && n.dataset.v != null && n.textContent.trim() === n.dataset.v;
  }, id, { timeout: 3000 }).catch(() => {});
  return page.evaluate(el => document.getElementById(el).textContent.trim(), id);
};
const emits = page => page.evaluate(() => window.__mock.emits.map(x => ({ ev: x.ev, payload: x.payload })));

/* Land in a live round, as a seated player, with the clock running. `left` is
   how many ms of the minute remain — the client is told this by the SERVER,
   which is the whole point of the test. */
async function intoRound(page, { left = 60000, spectator = false } = {}) {
  await server(page, "joined", { code: "QABC", you: "me1", host: true, spectator });
  await server(page, "room_update", {
    code: "QABC", hostId: "me1", running: true, round: 1, tier: "Easy", holder: -1,
    settings: { mode: "rush", rushRounds: "3", hearts: 3, turnStyle: "passed" },
    spectatorCount: 0, spectators: [],
    players: [
      { id: "me1", name: "Me", avatar: "av_bomb_bob", color: "#ffb703", hearts: 3, alive: true, connected: true, bot: false },
      { id: "p2", name: "Bea", avatar: "av_ninja", color: "#3ddc97", hearts: 3, alive: true, connected: true, bot: false }
    ]
  });
  await server(page, "rush_match_start", { rounds: 3, roundMs: 60000, rules: RULES });
  await server(page, "rush_round_intro", {
    round: 1, rounds: 3, board: BOARD, startsAt: Date.now(), now: Date.now(),
    standings: [{ id: "me1", name: "Me", score: 0, words: 0, place: 1 }, { id: "p2", name: "Bea", score: 0, words: 0, place: 2 }]
  });
  await server(page, "rush_go", { round: 1, rounds: 3, endsAt: Date.now() + left, now: Date.now(), roundMs: 60000, board: BOARD });
  await sleep(120);
}

// ============================================================
section("1. The board");
{
  const { page, errors, ctx } = await newClient();
  await intoRound(page);
  const board = await page.evaluate(() => ({
    screen: document.querySelector(".screen.active")?.id,
    hexes: [...document.querySelectorAll("#rushComb .rush-hex")].map(h => h.dataset.letter),
    center: document.querySelector("#rushComb .rush-hex.center")?.dataset.letter,
    inputOn: !document.getElementById("rushInput").disabled,
    clock: document.getElementById("rushClock").textContent
  }));
  ok("a rush round opens the Word Rush screen, not the arena", board.screen === "screen-rush", board.screen);
  ok("seven hexes are on the board", board.hexes.length === 7, JSON.stringify(board.hexes));
  ok("the centre letter is marked as the centre", board.center === "t", board.center);
  ok("all seven letters are the server's letters", new Set(board.hexes).size === 7 && board.hexes.includes("t"), JSON.stringify(board.hexes));
  ok("the input is live once the round starts", board.inputOn);
  ok("the clock shows the round length", /0?1:00|0:5\d/.test(board.clock), board.clock);
  ok("no fatal JS errors bringing up the board", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

// ============================================================
section("2. Typing, tapping, and a board that never moves");
{
  const { page, errors, ctx } = await newClient();
  await intoRound(page);
  await page.evaluate(() => { document.querySelectorAll("#rushComb .rush-hex").forEach((h, i) => { if (i < 2) h.click(); }); });
  const afterTaps = await page.inputValue("#rushInput");
  ok("tapping hexes types letters", afterTaps.length === 2, JSON.stringify(afterTaps));
  await page.click("#rushDeleteBtn");
  ok("delete removes one letter", (await page.inputValue("#rushInput")).length === 1);

  /* THE BOARD IS THE BOARD. There is no shuffle, and there must not be: the
     whole social payload of the mode is that everybody in the room stared at
     the same seven letters in the same seven places. Two things are pinned —
     the layout is the server's own order, and nothing a player does to the
     screen can change it. */
  const petals = () => page.evaluate(() => [...document.querySelectorAll("#rushComb .rush-hex:not(.center)")].map(h => h.dataset.letter).join(""));
  const before = await petals();
  ok("the petals are in the SERVER's order, not a local one", before === BOARD.outer.join(""), before);
  ok("there is no shuffle control on the screen", await page.locator("#rushShuffleBtn").count() === 0);

  await page.evaluate(() => { document.querySelectorAll("#rushComb .rush-hex").forEach(h => h.click()); });
  await page.click("#rushDeleteBtn");
  await server(page, "rush_word", {
    ok: true, word: "captain", points: 55, base: 55, bonus: 0, mult: 1, chain: 1,
    pangram: false, score: 55, roundScore: 55, found: 1, chainEndsAt: Date.now() + 6500, now: Date.now(),
    ladder: { key: "solid", label: "Solid", index: 1, frac: .1, next: null }
  });
  await sleep(120);
  ok("…and nothing a player does moves them", (await petals()) === before, await petals());
  const centreStill = await page.evaluate(() => document.querySelector("#rushComb .rush-hex.center")?.dataset.letter);
  ok("…and the centre is still the centre", centreStill === "t", centreStill);
  await page.fill("#rushInput", "");

  await page.fill("#rushInput", "tail");
  await page.click("#rushEnterBtn");
  await sleep(60);
  const subs = (await emits(page)).filter(e => e.ev === "rush_submit");
  ok("submitting sends exactly one rush_submit with the typed word", subs.length === 1 && subs[0].payload.text === "tail", JSON.stringify(subs));
  ok("…and clears the box for the next word", (await page.inputValue("#rushInput")) === "");

  await page.fill("#rushInput", "tail");
  await page.press("#rushInput", "Enter");
  await sleep(60);
  ok("Enter submits too", (await emits(page)).filter(e => e.ev === "rush_submit").length === 2);
  ok("no fatal JS errors while typing", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

// ============================================================
section("3. A valid word lands instantly");
{
  const { page, errors, ctx } = await newClient();
  await intoRound(page);
  await server(page, "rush_word", {
    ok: true, word: "captain", points: 55, base: 55, bonus: 0, mult: 1, chain: 1,
    pangram: false, score: 55, roundScore: 55, found: 1,
    ladder: { key: "solid", label: "Solid", index: 1, frac: .1, next: null }, msLeft: 40000
  });
  await sleep(80);
  const settled = await settledScore(page);
  const after = await page.evaluate(() => ({
    chips: [...document.querySelectorAll("#rushFound .rush-chip")].map(c => c.textContent),
    count: document.getElementById("rushFoundCount").textContent,
    ladder: document.getElementById("rushLadderLabel").textContent
  }));
  ok("the score rolls up and lands on the server's number", settled === "55", settled);
  ok("the word appears in your own list", after.chips.length === 1 && /CAPTAIN/.test(after.chips[0]), JSON.stringify(after.chips));
  ok("with its points on it", /\+55/.test(after.chips[0]), after.chips[0]);
  ok("the word count updates", /1 word/.test(after.count), after.count);
  ok("the progress ladder shows its rung", after.ladder === "Solid", after.ladder);

  const NOW = () => Date.now();
  await server(page, "rush_word", { ok: true, word: "platinum", points: 240, base: 80, bonus: 0, mult: 3, chain: 6, pangram: false, score: 295, roundScore: 295, found: 2,
    tier: { key: "unreal", label: "UNREAL", emoji: "\u26A1", at: 6, chain: 6, mult: 3 },
    now: NOW(), chainEndsAt: NOW() + 6500,
    ladder: { key: "hot", label: "On Fire", index: 3, frac: .2, next: null } });
  await sleep(80);
  const heat = await page.evaluate(() => ({
    label: document.getElementById("rushHeatLabel").textContent,
    width: parseFloat(document.getElementById("rushHeatFill").style.width),
    cls: document.getElementById("rushHeat").className,
    badge: document.getElementById("rushCombo").textContent.replace(/\s+/g, " ").trim(),
    tier: document.getElementById("rushCombo").dataset.tier,
    shown: document.getElementById("rushCombo").classList.contains("show"),
    screen: document.getElementById("screen-rush").className
  }));
  ok("a multiplier is shown when one is earned", /\u00D73/.test(heat.label), heat.label);
  ok("…the streak is counted out in words, not in jargon", /6 IN A ROW/.test(heat.label), heat.label);
  ok("…the meter starts full, because the window has just been refilled", heat.width > 90, String(heat.width));
  ok("…the meter marks a blazing streak", /blazing/.test(heat.cls), heat.cls);
  ok("the combo badge names the rung the server sent", heat.shown && /UNREAL/.test(heat.badge), heat.badge);
  ok("…and wears that rung's own colour", heat.tier === "unreal", heat.tier);
  ok("…and the whole screen runs hotter with the run", /combo-\d/.test(heat.screen), heat.screen);

  await server(page, "rush_word", { ok: true, word: "catnip", points: 555, base: 35, bonus: 150, mult: 3, chain: 7, pangram: true, score: 850, roundScore: 850, found: 3, ladder: { key: "genius", label: "GENIUS", index: 5, frac: .5, next: null } });
  await sleep(80);
  const pangScore = await settledScore(page);
  const pang = await page.evaluate(() => ({
    flash: !!document.querySelector(".rush-pangram-flash"),
    chip: !!document.querySelector("#rushFound .rush-chip.pangram")
  }));
  pang.score = pangScore;
  ok("a pangram fires the jackpot moment", pang.flash);
  ok("…is marked in your word list", pang.chip);
  ok("…and the total is the server's", pang.score === "850", pang.score);
  ok("no fatal JS errors on a scoring word", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

// ============================================================
section("3b. The combo drains, and dying is an event");
{
  const { page, errors, ctx } = await newClient();
  await intoRound(page);
  /* A combo with 900ms left on it, sent as the SERVER's deadline. The client
     must draw it as nearly empty rather than nearly full: the meter is the
     window remaining, and a client that restarted the window on arrival would
     hand every player an extra six seconds of heat per reconnect. */
  const now = Date.now();
  await server(page, "rush_word", {
    ok: true, word: "captain", points: 55, base: 55, bonus: 0, mult: 1.5, chain: 4, pangram: false,
    score: 300, roundScore: 300, found: 4,
    tier: { key: "fire", label: "ON FIRE", emoji: "🔥", at: 4, chain: 4, mult: 1.5 },
    now, chainEndsAt: now + 900,
    ladder: { key: "sharp", label: "Sharp", index: 2, frac: .15, next: null }
  });
  await sleep(120);
  const mid = await page.evaluate(() => ({
    width: parseFloat(document.getElementById("rushHeatFill").style.width),
    cls: document.getElementById("rushHeat").className
  }));
  ok("the meter shows the time the SERVER says is left, not a fresh window", mid.width < 30, String(mid.width));
  ok("…and the last of the window reads as a panic zone", /dying/.test(mid.cls), mid.cls);

  await sleep(1100);
  const dead = await page.evaluate(() => ({
    width: parseFloat(document.getElementById("rushHeatFill").style.width),
    label: document.getElementById("rushHeatLabel").textContent,
    call: document.getElementById("rushCall").textContent,
    screen: document.getElementById("screen-rush").className,
    badge: document.getElementById("rushCombo").classList.contains("show")
  }));
  ok("the combo expires on the server's clock", dead.width === 0, String(dead.width));
  ok("…and says so out loud rather than just emptying", /COMBO GONE/i.test(dead.call), dead.call);
  ok("…and the meter stops promising a multiplier", dead.label === "", JSON.stringify(dead.label));
  ok("…and the screen cools back down", !/combo-\d/.test(dead.screen), dead.screen);
  ok("…and the badge leaves with it", !dead.badge);

  /* The round ending is NOT the combo breaking: a player sitting on a streak
     when the bomb goes off did not lose it, and must not be told they did. */
  await server(page, "rush_word", {
    ok: true, word: "platinum", points: 80, base: 80, bonus: 0, mult: 2, chain: 6, pangram: false,
    score: 380, roundScore: 380, found: 5,
    tier: { key: "unreal", label: "UNREAL", emoji: "⚡", at: 6, chain: 6, mult: 2 },
    now: Date.now(), chainEndsAt: Date.now() + 6500,
    ladder: { key: "sharp", label: "Sharp", index: 2, frac: .15, next: null }
  });
  await sleep(80);
  await page.evaluate(() => { document.getElementById("rushCall").textContent = ""; });
  await server(page, "rush_lock", {});
  await sleep(200);
  const locked = await page.evaluate(() => ({
    call: document.getElementById("rushCall").textContent,
    badge: document.getElementById("rushCombo").classList.contains("show")
  }));
  ok("time running out never reads as losing your combo", !/COMBO GONE/i.test(locked.call), locked.call);
  ok("…the badge is simply put away", !locked.badge);
  ok("no fatal JS errors across a whole combo's life", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

// ============================================================
section("3c. The board is an instrument, and it is actually audible");
{
  const { page, errors, ctx } = await newClient();
  /* Word Rush shipped SILENT: every sound sat behind `if (window.AudioFX)`,
     and AudioFX is a top-level const in a classic script, so it is not on
     `window` and never was. Nothing threw; the mode simply made no noise. So
     the first thing asserted here is the thing no unit test can see — that
     the calls actually happen in a real page. */
  await page.evaluate(() => {
    window.__cues = { letter: [], word: [], reject: [], combo: [], pangram: 0, board: 0, perform: [] };
    const spy = (name, take) => { const o = AudioFX[name].bind(AudioFX);
      AudioFX[name] = (...a) => { take(a); return o(...a); }; };
    spy("rushLetter", a => window.__cues.letter.push(a[0]));
    spy("rushWord", a => window.__cues.word.push(a[0]));
    spy("rushReject", a => window.__cues.reject.push(a[0]));
    spy("rushCombo", a => window.__cues.combo.push(a[0]));
    spy("rushPangram", () => window.__cues.pangram++);
    spy("rushBoard", () => window.__cues.board++);
    spy("rushPerform", a => window.__cues.perform.push(a[0]));
  });
  ok("AudioFX is reachable at all (it is NOT on window — that was the bug)",
    await page.evaluate(() => typeof AudioFX === "object" && typeof window.AudioFX === "undefined"));
  await intoRound(page);
  await sleep(320);
  const opened = await page.evaluate(() => window.__cues);
  ok("the board rolls its own performance, seeded by the puzzle", opened.perform.includes(BOARD.id), JSON.stringify(opened.perform));
  ok("…and the instrument introduces its range once", opened.board === 1, String(opened.board));
  const perf = await page.evaluate(() => AudioFX.rushPerf());
  ok("…a real performance: a voice, a phrasing and a key", !!(perf && perf.voice && perf.arp && Number.isFinite(perf.key)), JSON.stringify(perf));

  await page.click("#rushInput");
  await page.type("#rushInput", "tail", { delay: 45 });
  await sleep(140);
  const typed = await page.evaluate(() => window.__cues.letter);
  /* t is the centre (seat 3), a/i/l are petals. Typing plays the SEAT, which
     is what makes the honeycomb an instrument rather than a keyboard. */
  ok("typing plays each letter's own note", typed.length === 4, JSON.stringify(typed));
  ok("…and the centre letter is the centre seat", typed[0] === 3, JSON.stringify(typed));
  ok("…in the board's own seat order", JSON.stringify(typed) === JSON.stringify([3, 0, 2, 6]), JSON.stringify(typed));

  await server(page, "rush_word", { ok: true, word: "tail", points: 15, base: 10, bonus: 0, mult: 1, chain: 1,
    pangram: false, score: 15, roundScore: 15, found: 1, now: Date.now(), chainEndsAt: Date.now() + 6500,
    ladder: { key: "solid", label: "Solid", index: 1, frac: .1, next: null } });
  await sleep(160);
  const found = await page.evaluate(() => ({ word: window.__cues.word, rings: document.querySelectorAll(".rush-ring").length }));
  ok("a found word is played back as its own letters", JSON.stringify(found.word[0]) === JSON.stringify([3, 0, 2, 6]), JSON.stringify(found.word));
  ok("…and throws exactly one ring", found.rings === 1, String(found.rings));

  // A fast player must not be able to bury the board under rings.
  for (let i = 0; i < 6; i++)
    await server(page, "rush_word", { ok: true, word: "tail", points: 240, base: 10, bonus: 0, mult: 1, chain: 1,
      pangram: false, score: 15, roundScore: 15, found: 1, now: Date.now(), chainEndsAt: Date.now() + 6500,
      ladder: { key: "solid", label: "Solid", index: 1, frac: .1, next: null } });
  ok("…and six words in a row still never stack more than three",
    await page.evaluate(() => document.querySelectorAll(".rush-ring").length) <= 3);

  await page.evaluate(() => { window.__cues.combo = []; });
  await server(page, "rush_word", { ok: true, word: "captain", points: 55, base: 55, bonus: 0, mult: 1, chain: 2,
    pangram: false, score: 70, roundScore: 70, found: 2, tier: { key: "nice", label: "NICE", emoji: "✨", at: 2, chain: 2, mult: 1 },
    now: Date.now(), chainEndsAt: Date.now() + 6500, ladder: { key: "solid", label: "Solid", index: 1, frac: .1, next: null } });
  await server(page, "rush_word", { ok: true, word: "captain", points: 55, base: 55, bonus: 0, mult: 1, chain: 3,
    pangram: false, score: 125, roundScore: 125, found: 3, tier: { key: "nice", label: "NICE", emoji: "✨", at: 2, chain: 3, mult: 1 },
    now: Date.now(), chainEndsAt: Date.now() + 6500, ladder: { key: "solid", label: "Solid", index: 1, frac: .1, next: null } });
  await sleep(140);
  ok("the combo ladder belongs to the RUNG, not to every word",
    (await page.evaluate(() => window.__cues.combo)).length === 1, JSON.stringify(await page.evaluate(() => window.__cues.combo)));

  await server(page, "rush_word", { ok: true, word: "catnip", points: 555, base: 35, bonus: 150, mult: 3, chain: 4,
    pangram: true, score: 680, roundScore: 680, found: 4, now: Date.now(), chainEndsAt: Date.now() + 6500,
    ladder: { key: "genius", label: "GENIUS", index: 5, frac: .5, next: null } });
  await sleep(200);
  ok("a pangram plays the whole board as one chord", (await page.evaluate(() => window.__cues.pangram)) === 1);

  for (const r of ["short", "no-center", "off-board", "unknown", "duplicate"])
    await server(page, "rush_word", { ok: false, word: "zzzz", reason: r, score: 680, roundScore: 680, found: 4, chain: 0 });
  await sleep(150);
  const rej = await page.evaluate(() => window.__cues.reject);
  ok("every way of being wrong routes to its own sound",
    JSON.stringify(rej) === JSON.stringify(["short", "no-center", "off-board", "unknown", "duplicate"]), JSON.stringify(rej));
  ok("no fatal JS errors anywhere in the instrument", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

// ============================================================
section("3d. The ladder, the room, and your own place");
{
  const { page, errors, ctx } = await newClient();
  await intoRound(page);
  /* THE LADDER is the mode's only solo progression: it measures you against
     the BOARD, not the other players, so it keeps paying out to somebody in
     last place having a great minute. It shipped as a six-character label in
     the corner of a header, which is why nobody chased it. */
  await server(page, "rush_word", { ok: true, word: "captain", points: 200, base: 55, bonus: 0, mult: 1, chain: 1,
    pangram: false, score: 200, roundScore: 200, found: 1, now: Date.now(), chainEndsAt: Date.now() + 6500,
    ladder: { key: "sharp", label: "Sharp", index: 2, frac: .13, at: 195, next: { key: "hot", label: "On Fire", at: 330 } } });
  await settledScore(page);
  const lad = await page.evaluate(() => ({
    rung: document.getElementById("rushLadderLabel").textContent,
    next: document.getElementById("rushLadderNext").textContent,
    fill: parseFloat(document.getElementById("rushLadderFill").style.width),
    tag: document.getElementById("rushLadder").dataset.rung
  }));
  ok("the ladder names the rung you are on", lad.rung === "Sharp", lad.rung);
  ok("…and how many points to the next one", /ON FIRE IN 130|On Fire in 130/i.test(lad.next), lad.next);
  ok("…and fills through the CURRENT rung, not the whole board", lad.fill > 0 && lad.fill < 10, String(lad.fill));
  ok("…and the rail is tagged with the rung, so colour can carry it", lad.tag === "sharp", lad.tag);

  await server(page, "rush_word", { ok: true, word: "platinum", points: 400, base: 80, bonus: 0, mult: 1, chain: 1,
    pangram: false, score: 600, roundScore: 600, found: 2, now: Date.now(), chainEndsAt: Date.now() + 6500,
    ladder: { key: "wicked", label: "Wicked", index: 4, frac: .33, at: 495, next: { key: "genius", label: "GENIUS", at: 720 } } });
  await sleep(140);
  const climbed = await page.evaluate(() => ({
    call: document.getElementById("rushCall").textContent,
    up: document.getElementById("rushLadder").className,
    rung: document.getElementById("rushLadderLabel").textContent
  }));
  ok("climbing a rung is an event, not a relabel", /WICKED/i.test(climbed.call), climbed.call);
  ok("…and the rail itself reacts", /\bup\b/.test(climbed.up), climbed.up);
  ok("…and the new rung is shown", climbed.rung === "Wicked", climbed.rung);

  /* FEELING THE ROOM. The worst seconds in the mode are the ones where you
     cannot see a word — and the room is not idle in them. Rivals' word COUNTS
     were already on the wire every tick; now finding one is felt. Never a
     letter: the mode's one secret is not bent here. */
  const stand = (w1, w2) => ([
    { id: "me1", name: "Me", score: 600, words: 2, pangrams: 0 },
    { id: "p2", name: "Bob", score: 400, words: w1, pangrams: 0 },
    { id: "p3", name: "Mia", score: 300, words: w2, pangrams: 0 }
  ]);
  await server(page, "rush_tick", { msLeft: 30000, now: Date.now(), endsAt: Date.now() + 30000, standings: stand(3, 2) });
  await sleep(80);
  await server(page, "rush_tick", { msLeft: 29000, now: Date.now(), endsAt: Date.now() + 29000, standings: stand(4, 2) });
  await sleep(80);
  const pulsed = await page.evaluate(() => ({
    bob: document.querySelector('[data-rid="p2"]').className,
    mia: document.querySelector('[data-rid="p3"]').className
  }));
  ok("a rival finding a word pulses their row", /scored/.test(pulsed.bob), pulsed.bob);
  ok("…and a rival who found nothing does not", !/scored/.test(pulsed.mia), pulsed.mia);
  ok("…and no letters of theirs ever reach the screen",
    !/[a-z]{4,}/.test(await page.evaluate(() => document.getElementById("rushRanks").textContent.replace(/Me|Bob|Mia/g, ""))));

  /* YOUR OWN PLACE CHANGING — the most personal thing in a race, and
     previously two characters quietly rewriting themselves in a corner. */
  await server(page, "rush_tick", { msLeft: 28000, now: Date.now(), endsAt: Date.now() + 28000, standings: [
    { id: "p2", name: "Bob", score: 900, words: 6, pangrams: 0 },
    { id: "me1", name: "Me", score: 600, words: 2, pangrams: 0 },
    { id: "p3", name: "Mia", score: 300, words: 2, pangrams: 0 }] });
  await sleep(120);
  const passed = await page.evaluate(() => document.getElementById("rushCall").textContent);
  ok("being overtaken names the person who did it", /BOB JUST PASSED YOU/i.test(passed), passed);
  await server(page, "rush_tick", { msLeft: 27000, now: Date.now(), endsAt: Date.now() + 27000, standings: [
    { id: "me1", name: "Me", score: 1200, words: 4, pangrams: 0 },
    { id: "p2", name: "Bob", score: 900, words: 6, pangrams: 0 },
    { id: "p3", name: "Mia", score: 300, words: 2, pangrams: 0 }] });
  await sleep(120);
  const took = await page.evaluate(() => ({ call: document.getElementById("rushCall").textContent,
    place: document.getElementById("rushPlace").className }));
  ok("taking the lead is its own headline", /YOU TOOK THE LEAD/i.test(took.call), took.call);
  ok("…and your place badge reacts to the climb", /\bup\b/.test(took.place), took.place);

  // A big word takes the middle of the screen — but only a genuinely big one.
  await server(page, "rush_word", { ok: true, word: "platinum", points: 240, base: 80, bonus: 0, mult: 1, chain: 1,
    pangram: false, score: 1440, roundScore: 1440, found: 5, now: Date.now(), chainEndsAt: Date.now() + 6500,
    ladder: { key: "wicked", label: "Wicked", index: 4, frac: .33, at: 495, next: { key: "genius", label: "GENIUS", at: 720 } } });
  await sleep(120);
  ok("an eight-letter word is thrown across the screen",
    await page.evaluate(() => { const n = document.querySelector(".rush-bigword"); return !!n && n.textContent === "PLATINUM"; }));
  await server(page, "rush_word", { ok: true, word: "tail", points: 10, base: 10, bonus: 0, mult: 1, chain: 1,
    pangram: false, score: 1450, roundScore: 1450, found: 6, now: Date.now(), chainEndsAt: Date.now() + 6500,
    ladder: { key: "wicked", label: "Wicked", index: 4, frac: .33, at: 495, next: { key: "genius", label: "GENIUS", at: 720 } } });
  await sleep(1200);
  ok("…a four-letter one is not — a flourish that is common is background",
    await page.evaluate(() => document.querySelectorAll(".rush-bigword").length) === 0);
  ok("no fatal JS errors across the ladder and the rail", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

// ============================================================
section("3e. Typing is forward-looking, and the round arrives");
{
  const { page, errors, ctx } = await newClient();
  await server(page, "joined", { code: "QABC", you: "me1", host: true });
  await server(page, "room_update", {
    code: "QABC", hostId: "me1", running: true, round: 1, tier: "Easy", holder: -1,
    settings: { mode: "rush", rushRounds: "1", hearts: 3, turnStyle: "passed" },
    spectatorCount: 0, spectators: [],
    players: [{ id: "me1", name: "Me", avatar: "av_bomb_bob", color: "#ffb703", hearts: 3, alive: true, connected: true, bot: false }]
  });
  await server(page, "rush_match_start", { rounds: 1, roundMs: 60000, rules: RULES });
  await server(page, "rush_round_intro", { round: 1, rounds: 1, board: BOARD, startsAt: Date.now() + 2600, now: Date.now(), standings: [] });
  await sleep(250);
  /* THE INTRO used to rebuild the whole overlay's innerHTML eight times a
     second, which restarted every animation on it before it had played two
     frames. Built once now; only the digit is touched. */
  const intro = await page.evaluate(() => ({
    hasNode: !!document.getElementById("rushIntroCount"),
    hint: document.querySelector(".ri-hint") ? document.querySelector(".ri-hint").textContent : ""
  }));
  ok("the countdown is one node that is updated, not an overlay rebuilt", intro.hasNode);
  ok("…and the round is introduced by what is actually in the board", /40 words/.test(intro.hint), intro.hint);
  const first = await page.evaluate(() => document.getElementById("rushIntroCount"));
  await sleep(1100);
  ok("…and that same node survives the next second (nothing is being re-created)",
    await page.evaluate(() => !!document.getElementById("rushIntroCount")));

  await server(page, "rush_go", { endsAt: Date.now() + 38000, now: Date.now(), roundMs: 60000, board: BOARD, round: 1, rounds: 1 });
  await sleep(350);

  /* WHAT YOU ARE TYPING IS WORTH. Arithmetic on the player's OWN letters
     against the scoring table the server already sent — it must never become
     a hint, so the two things asserted hardest here are that it says the same
     thing about a real word and a fake one, and that it stays silent about
     anything that could not score at all. */
  const worth = async w => {
    await page.fill("#rushInput", "");
    await page.type("#rushInput", w, { delay: 10 });
    await sleep(80);
    return page.evaluate(() => ({ t: document.getElementById("rushWorth").textContent,
      box: document.getElementById("rushBox").className }));
  };
  ok("a word too short to score says nothing", (await worth("ta")).t === "");
  const tail = await worth("tail");
  ok("a four-letter word shows what it would pay", /4/.test(tail.t) && /\+10/.test(tail.t), JSON.stringify(tail));
  const five = await worth("tacit");
  ok("…and the number climbs with the length", /\+20/.test(five.t), five.t);
  ok("…and the box escalates with it", /worth-/.test(five.box), five.box);
  ok("a word that does not open on the centre says nothing", (await worth("catnip")).t === "");
  ok("a word using a letter off the board says nothing", (await worth("zzzz")).t === "");
  const pang = await worth("taclipn");
  ok("all seven letters says PANGRAM before you commit", /PANGRAM/.test(pang.t), pang.t);
  ok("…with the jackpot included in the number", /\+205/.test(pang.t), pang.t);
  ok("…and the whole box goes gold", /pangram/.test(pang.box), pang.box);
  /* THE LINE THAT MATTERS: a real word and a nonsense word of the same shape
     are told the same thing. The readout describes the SHAPE of what you
     typed, never whether this board contains it. */
  const real = await worth("tacit"), fake = await worth("tacip");
  ok("a real word and a fake one of the same shape read identically — it is not a hint",
    real.t === fake.t && real.box === fake.box, real.t + " vs " + fake.t);

  // The live multiplier rides along: a word is worth more while you are hot.
  await server(page, "rush_word", { ok: true, word: "tail", points: 20, base: 10, bonus: 0, mult: 2, chain: 5,
    pangram: false, score: 20, roundScore: 20, found: 1, now: Date.now(), chainEndsAt: Date.now() + 90000,
    tier: { key: "blazing", label: "BLAZING", emoji: "🌋", at: 5, chain: 5, mult: 2 },
    ladder: { key: "solid", label: "Solid", index: 1, frac: .1, at: 0, next: { key: "sharp", label: "Sharp", at: 195 } } });
  await sleep(120);
  const hot = await worth("tacit");
  ok("…and a combo makes the same word visibly worth more", /\+40/.test(hot.t), hot.t);
  ok("no fatal JS errors while typing", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

// ============================================================
section("3f. The match opens with a film — that never costs a second");
{
  const { page, errors, ctx } = await newClient();
  await server(page, "joined", { code: "QABC", you: "me1", host: true });
  await server(page, "room_update", {
    code: "QABC", hostId: "me1", running: true, round: 1, tier: "Easy", holder: -1,
    settings: { mode: "rush", rushRounds: "3", hearts: 3, turnStyle: "passed" },
    spectatorCount: 0, spectators: [],
    players: [{ id: "me1", name: "Me", avatar: "av_bomb_bob", color: "#ffb703", hearts: 3, alive: true, connected: true, bot: false }]
  });
  await server(page, "rush_match_start", { rounds: 3, roundMs: 60000, rules: RULES });
  await server(page, "rush_round_intro", { round: 1, rounds: 3, board: BOARD, startsAt: Date.now() + 4600, now: Date.now(), standings: [] });
  await sleep(600);

  const show = await page.evaluate(() => {
    const r = RushFX.lastRoll();
    return {
      playing: RushFX.playing(), rolls: RushFX.rolls(),
      roll: r && { pal: r.palette.name, arrival: r.arrival, effect: r.effect, ms: r.ms },
      letters: [...document.querySelectorAll("#rfxComb .rfxh")].map(h => h.textContent).join(""),
      centre: (document.querySelector("#rfxComb .rfxh.ctr") || {}).textContent,
      stats: [...document.querySelectorAll("#rfxStats .rfxs b")].map(b => b.textContent),
      title: [...document.querySelectorAll("#rfxTitle .rfxt")].map(t => t.textContent).join("")
    };
  });
  ok("a match opens with a film", show.playing && show.rolls === 1, JSON.stringify(show.roll));
  /* IT IS ABOUT THIS BOARD, not about the mode. A cinematic that announces a
     title over a picture of nothing is a splash screen, and a splash screen is
     a toll booth you pay every match. */
  ok("…showing the REAL letters you are about to play", show.letters === "ACITPNL", show.letters);
  ok("…with the centre letter in the centre seat", show.centre === "T", show.centre);
  ok("…and what is actually hiding in this board", show.stats.includes("40") && show.stats.includes("1"), JSON.stringify(show.stats));
  ok("…and it does say its own name", show.title.replace(/\s+/g, " ") === "WORD RUSH", JSON.stringify(show.title));

  // It hands over to the countdown and takes all of its own nodes with it.
  await sleep(2500);
  const after = await page.evaluate(() => ({
    playing: RushFX.playing(),
    hidden: document.getElementById("rushCinema").hidden,
    children: document.getElementById("rfxStorm").children.length + document.getElementById("rfxComb").children.length,
    countdown: !!document.getElementById("rushIntroCount")
  }));
  ok("the film ends and hands over to the countdown", !after.playing && after.countdown);
  ok("…and tears down every node it built", after.hidden && after.children === 0, JSON.stringify(after));

  /* ONCE PER MATCH, not once per round. Rounds two and three are the same
     sixty seconds continuing; a film in front of each is a toll booth. */
  await server(page, "rush_go", { endsAt: Date.now() + 1500, now: Date.now(), roundMs: 60000, board: BOARD, round: 1, rounds: 3 });
  await sleep(150);
  await server(page, "rush_round_intro", { round: 2, rounds: 3, board: BOARD, startsAt: Date.now() + 4600, now: Date.now(), standings: [] });
  await sleep(500);
  ok("round two of the same match does not replay it",
    (await page.evaluate(() => RushFX.rolls())) === 1);
  ok("…and round two still gets its countdown", await page.evaluate(() => !!document.getElementById("rushIntroCount")));
  await ctx.close();
}

// ============================================================
section("3g. The film is decoration over the wait, never a cost");
{
  /* The server starts the clock at a fixed instant whatever this client is
     doing. So the film is given a DEADLINE, not a length: it reserves the
     3·2·1 out of what is left and fits into the remainder — and if there is
     not enough for the letters to land, it declines entirely. Half a
     cinematic is worse than none. */
  const { page, errors, ctx } = await newClient();
  await server(page, "joined", { code: "QABC", you: "me1", host: true });
  await server(page, "room_update", {
    code: "QABC", hostId: "me1", running: true, round: 1, tier: "Easy", holder: -1,
    settings: { mode: "rush", rushRounds: "1", hearts: 3, turnStyle: "passed" },
    spectatorCount: 0, spectators: [],
    players: [{ id: "me1", name: "Me", avatar: "av_bomb_bob", color: "#ffb703", hearts: 3, alive: true, connected: true, bot: false }]
  });
  await server(page, "rush_match_start", { rounds: 1, roundMs: 60000, rules: RULES });
  const timing = await page.evaluate(() => RushFX.TIMING);
  ok("the countdown is reserved before the film gets anything", timing.COUNTDOWN_RESERVE_MS >= 1800, JSON.stringify(timing));

  // A window too short for the letters to land: declined, countdown intact.
  await server(page, "rush_round_intro", { round: 1, rounds: 1, board: BOARD, startsAt: Date.now() + 2200, now: Date.now(), standings: [] });
  await sleep(400);
  ok("a short window plays no film at all", (await page.evaluate(() => RushFX.rolls())) === 0);
  ok("…and the countdown runs exactly as it always did",
    await page.evaluate(() => !!document.getElementById("rushIntroCount")));
  ok("…with the overlay never shown", await page.evaluate(() => document.getElementById("rushCinema").hidden));
  await ctx.close();
}

// ============================================================
section("3h. Any input skips the film — and does nothing else");
{
  const { page, errors, ctx } = await newClient();
  await server(page, "joined", { code: "QABC", you: "me1", host: true });
  await server(page, "room_update", {
    code: "QABC", hostId: "me1", running: true, round: 1, tier: "Easy", holder: -1,
    settings: { mode: "rush", rushRounds: "1", hearts: 3, turnStyle: "passed" },
    spectatorCount: 0, spectators: [],
    players: [{ id: "me1", name: "Me", avatar: "av_bomb_bob", color: "#ffb703", hearts: 3, alive: true, connected: true, bot: false }]
  });
  await server(page, "rush_match_start", { rounds: 1, roundMs: 60000, rules: RULES });
  await server(page, "rush_round_intro", { round: 1, rounds: 1, board: BOARD, startsAt: Date.now() + 4600, now: Date.now(), standings: [] });
  await sleep(500);
  ok("the film is playing", await page.evaluate(() => RushFX.playing()));
  await page.keyboard.press("KeyQ");
  await sleep(350);
  const skipped = await page.evaluate(() => ({
    playing: RushFX.playing(),
    typed: document.getElementById("rushInput").value,
    countdown: !!document.getElementById("rushIntroCount")
  }));
  ok("a keypress skips it", !skipped.playing);
  /* The press that dismisses an overlay must not ALSO reach the page behind
     it — or the key that skipped the show lands in the word box. */
  ok("…and that keypress does nothing else", skipped.typed === "", JSON.stringify(skipped.typed));
  ok("…and the countdown is armed the moment the film is gone", skipped.countdown);

  // The round starting is the hard deadline, whatever the film's own timer thinks.
  await server(page, "rush_round_intro", { round: 1, rounds: 1, board: BOARD, startsAt: Date.now() + 4600, now: Date.now(), standings: [] });
  await sleep(400);
  await server(page, "rush_go", { endsAt: Date.now() + 30000, now: Date.now(), roundMs: 60000, board: BOARD, round: 1, rounds: 1 });
  await sleep(250);
  ok("a round starting kills any film still on screen", !(await page.evaluate(() => RushFX.playing())));
  ok("…and the board is playable immediately", await page.evaluate(() => !document.getElementById("rushInput").disabled));
  ok("no fatal JS errors across the whole opening", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

// ============================================================
section("3i. The film does not end — it becomes the board");
{
  /* The complaint the film was written to answer was "a countdown appears
     over a board that was already sitting there". A film that FADES OUT and
     hands over to that same countdown moves the complaint 2.5 seconds later
     rather than answering it. So the last act of the show is a handoff: the
     seven letters fly onto the seats the LIVE comb is really using, and the
     match keeps the colour it was opened in. These pin all of it — and pin,
     first and hardest, that none of it costs the round a millisecond. */
  const { page, errors, ctx } = await newClient();
  await server(page, "joined", { code: "QABC", you: "me1", host: true });
  await server(page, "room_update", {
    code: "QABC", hostId: "me1", running: true, round: 1, tier: "Easy", holder: -1,
    settings: { mode: "rush", rushRounds: "1", hearts: 3, turnStyle: "passed" },
    spectatorCount: 0, spectators: [],
    players: [{ id: "me1", name: "Me", avatar: "av_bomb_bob", color: "#ffb703", hearts: 3, alive: true, connected: true, bot: false }]
  });
  await server(page, "rush_match_start", { rounds: 1, roundMs: 60000, rules: RULES });

  // The split is arithmetic, and it has to add back up to the budget the film
  // always had: the flight comes out of the SHOW, never out of the countdown.
  const split = await page.evaluate(() => {
    const T = RushFX.TIMING;
    return { T, sum: T.SHOW_MS + T.HANDOFF_MS };
  });
  ok("the handoff is paid for out of the film's own budget", split.sum === split.T.FULL_MS,
    JSON.stringify(split));

  await server(page, "rush_round_intro", { round: 1, rounds: 1, board: BOARD, startsAt: Date.now() + 4600, now: Date.now(), standings: [] });
  await sleep(300);
  const budget = await page.evaluate(() => {
    const r = RushFX.lastRoll();
    return { ms: r.ms, showMs: r.showMs, handMs: r.handMs, pal: r.palette.name };
  });
  ok("…and the show plus the flight is exactly what the show used to be",
    budget.showMs + budget.handMs === budget.ms, JSON.stringify(budget));

  /* THE FLIGHT ITSELF. Sampled in the air: the seven letters have to be
     CONVERGING on the live comb's real seats, and by the last frame they have
     to be on them. Measured off both real elements, because a handoff that is
     asserted by class name is a handoff that can silently land in the wrong
     place. */
  await page.waitForFunction(() => document.getElementById("rushCinema").classList.contains("fly"),
    null, { timeout: 4000 }).catch(() => {});
  const gap = () => page.evaluate(() => {
    const g = [...document.querySelectorAll("#rfxComb .rfxh")];
    const s = [...document.querySelectorAll("#rushComb .rush-hex")];
    if (g.length !== 7 || s.length !== 7) return null;
    // Worst centre-to-centre distance between a flying letter and its seat.
    return Math.max(...g.map((n, i) => {
      const a = n.getBoundingClientRect(), b = s[i].getBoundingClientRect();
      return Math.hypot((a.left + a.width / 2) - (b.left + b.width / 2),
                        (a.top + a.height / 2) - (b.top + b.height / 2));
    }));
  });
  const early = await gap();
  await sleep(300);
  const late = await gap();
  ok("the seven letters fly to the seats the LIVE comb is using",
    early != null && late != null && late < early, `${early} → ${late}`);
  ok("…and land on them", late != null && late < 6, String(late));

  // …and the countdown is armed on the other side of it, with its full 3·2·1.
  await page.waitForFunction(() => !RushFX.playing(), null, { timeout: 4000 }).catch(() => {});
  const after = await page.evaluate(() => {
    const S = window.WordRush.state;
    return {
      handed: RushFX.lastRoll().handed,
      hidden: document.getElementById("rushCinema").hidden,
      ghosts: document.getElementById("rfxComb").children.length,
      borrowed: document.getElementById("rushComb").classList.contains("rfx-taking"),
      count: (document.getElementById("rushIntroCount") || {}).textContent,
      // What the countdown has left on the ROOM's clock the moment it is armed.
      left: S.startsAt - (Date.now() + S.skew),
      reserve: RushFX.TIMING.COUNTDOWN_RESERVE_MS
    };
  });
  ok("the film reports that it handed the board over", after.handed === true);
  ok("…and still tears down every node it built", after.hidden && after.ghosts === 0, JSON.stringify(after));
  ok("…and hands the live comb straight back", after.borrowed === false);
  /* THE ONE THAT MATTERS, and the reason it is measured in MILLISECONDS LEFT
     rather than in which digit is on screen. The film is given a budget and
     the flight is taken out of it, so the countdown must still be handed the
     whole reserve it was promised — that is the contract, and it is the thing
     a longer tail could quietly eat. (Which digit that reserve buys is a
     separate design question: at 1.9s it buys 2·1 and a glimpse of 3, and
     asserting the glimpse would be asserting harness latency.) */
  ok("…and the countdown is still handed its full reserve",
    after.left >= after.reserve - 80, `${Math.round(after.left)}ms left of ${after.reserve}`);
  ok("…and is genuinely counting when it gets there", /^[123]$/.test(after.count || ""), after.count);

  /* THE MATCH KEEPS THE COLOUR IT WAS OPENED IN. Not "a class is set" — the
     centre hex a player is about to type into is painted in the colour the
     film's centre hex was painted in. */
  await sleep(560);          // the clock eases into the board's colour over half a second
  const room = await page.evaluate(() => {
    const scr = document.getElementById("screen-rush");
    const cs = getComputedStyle(scr);
    const hex = document.querySelector("#rushComb .rush-hex.center");
    return {
      lit: scr.classList.contains("lit"),
      opening: scr.classList.contains("opening"),
      name: scr.dataset.palette,
      a: cs.getPropertyValue("--rush-a").trim(),
      clock: getComputedStyle(document.getElementById("rushClock")).color,
      centre: getComputedStyle(hex).backgroundImage,
      curtain: getComputedStyle(document.querySelector(".rush-curtain")).visibility,
      bar: getComputedStyle(document.querySelector(".rush-curtain i")).transform
    };
  });
  const hex2rgb = h => `rgb(${parseInt(h.slice(1, 3), 16)}, ${parseInt(h.slice(3, 5), 16)}, ${parseInt(h.slice(5, 7), 16)})`;
  const rolled = await page.evaluate(() => RushFX.lastRoll().palette);
  ok("the match keeps the palette it was opened in", room.lit && room.a === rolled.a,
    JSON.stringify({ kept: room.a, rolled: rolled.a, name: room.name }));
  ok("…so the board is the one the film handed over, not a repaint of it",
    room.centre.includes(hex2rgb(rolled.a)), room.centre);
  ok("…and the clock is lit by the same roll", room.clock === hex2rgb(rolled.a), room.clock);
  /* The letterbox was the tell that something was about to happen. Taking it
     away before the thing happens throws the tell away, so it stays down
     across the countdown — one element, so it cannot blink between the
     overlays that would otherwise own it. */
  ok("the letterbox stays down through the countdown",
    room.opening && room.curtain === "visible" && /matrix\(1, 0, 0, 1, 0, 0\)|none/.test(room.bar),
    JSON.stringify({ curtain: room.curtain, bar: room.bar }));

  /* GO IS THE CURTAIN GOING UP — and a board that was flown into its seats
     four seconds ago is never dealt a second time. */
  await server(page, "rush_go", { endsAt: Date.now() + 60000, now: Date.now(), roundMs: 60000, board: BOARD, round: 1, rounds: 1 });
  await sleep(80);
  const go = await page.evaluate(() => {
    const scr = document.getElementById("screen-rush");
    return { opening: scr.classList.contains("opening"), up: scr.classList.contains("curtain-up"),
             lit: scr.classList.contains("lit"),
             bar: getComputedStyle(document.querySelector(".rush-curtain i")).transform };
  });
  ok("GO takes the letterbox up", !go.opening && go.up, JSON.stringify(go));
  ok("…and the room stays lit for the whole match", go.lit);
  await sleep(900);
  ok("…and the curtain is gone once it is up",
    (await page.evaluate(() => getComputedStyle(document.querySelector(".rush-curtain")).visibility)) === "hidden");

  /* The room belongs to the MATCH. A screen left a different colour for
     reasons nobody can see is a bug that only shows up two matches later. */
  await server(page, "back_to_lobby", {});
  await sleep(80);
  const gone = await page.evaluate(() => {
    const scr = document.getElementById("screen-rush");
    return { lit: scr.classList.contains("lit"), a: scr.style.getPropertyValue("--rush-a"),
             pal: scr.dataset.palette };
  });
  ok("leaving takes the room with it", !gone.lit && !gone.a && !gone.pal, JSON.stringify(gone));
  ok("no fatal JS errors across the handoff", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

// ============================================================
section("3i·2. The round starting kills a flight in mid-air");
{
  /* The flight is the last 420ms of the show, and for those 420ms there are
     seven letters moving across the screen. `playing()` is what rush_go, a
     resync and a lobby exit ask before killing whatever is up — so if it went
     false when the FLIGHT started rather than when the last node went, a
     round could start underneath letters still in the air, which is the one
     thing the film's three hard deadlines exist to prevent. */
  const { page, errors, ctx } = await newClient();
  await server(page, "joined", { code: "QABC", you: "me1", host: true });
  await server(page, "room_update", {
    code: "QABC", hostId: "me1", running: true, round: 1, tier: "Easy", holder: -1,
    settings: { mode: "rush", rushRounds: "1", hearts: 3, turnStyle: "passed" },
    spectatorCount: 0, spectators: [],
    players: [{ id: "me1", name: "Me", avatar: "av_bomb_bob", color: "#ffb703", hearts: 3, alive: true, connected: true, bot: false }]
  });
  await server(page, "rush_match_start", { rounds: 1, roundMs: 60000, rules: RULES });
  await server(page, "rush_round_intro", { round: 1, rounds: 1, board: BOARD, startsAt: Date.now() + 4600, now: Date.now(), standings: [] });
  // Wait until the letters are actually in the air, then take the screen back.
  await page.waitForFunction(() => document.getElementById("rushCinema").classList.contains("fly"),
    null, { timeout: 4000 }).catch(() => {});
  ok("the show is still 'playing' while the letters are in the air",
    await page.evaluate(() => RushFX.playing()));
  await server(page, "rush_go", { endsAt: Date.now() + 60000, now: Date.now(), roundMs: 60000, board: BOARD, round: 1, rounds: 1 });
  await sleep(60);
  const killed = await page.evaluate(() => ({
    playing: RushFX.playing(),
    hidden: document.getElementById("rushCinema").hidden,
    ghosts: document.getElementById("rfxComb").children.length,
    borrowed: document.getElementById("rushComb").classList.contains("rfx-taking"),
    typable: !document.getElementById("rushInput").disabled
  }));
  ok("…and the round starting ends it that frame, mid-flight",
    !killed.playing && killed.hidden && killed.ghosts === 0, JSON.stringify(killed));
  ok("…giving the live comb back on the way out", killed.borrowed === false);
  ok("…and the board is playable immediately", killed.typable);
  ok("no fatal JS errors killing a flight", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

// ============================================================
section("3j. No film means the mode is exactly what it was");
{
  /* The whole blend is gated on a palette actually having been kept. A window
     too short to play a film, a reduced-motion player, a late join, the script
     failing to load — all of them land here, and here has to be the mode
     before any of this existed: the old honey, no letterbox, no room. */
  const { page, errors, ctx } = await newClient();
  await server(page, "joined", { code: "QABC", you: "me1", host: true });
  await server(page, "room_update", {
    code: "QABC", hostId: "me1", running: true, round: 1, tier: "Easy", holder: -1,
    settings: { mode: "rush", rushRounds: "1", hearts: 3, turnStyle: "passed" },
    spectatorCount: 0, spectators: [],
    players: [{ id: "me1", name: "Me", avatar: "av_bomb_bob", color: "#ffb703", hearts: 3, alive: true, connected: true, bot: false }]
  });
  await server(page, "rush_match_start", { rounds: 1, roundMs: 60000, rules: RULES });
  // Too short a window for the letters to land: the film declines outright.
  await server(page, "rush_round_intro", { round: 1, rounds: 1, board: BOARD, startsAt: Date.now() + 2200, now: Date.now(), standings: [] });
  await sleep(400);
  const plain = await page.evaluate(() => {
    const scr = document.getElementById("screen-rush");
    return {
      rolls: RushFX.rolls(),
      lit: scr.classList.contains("lit"),
      countdown: !!document.getElementById("rushIntroCount"),
      curtain: getComputedStyle(document.querySelector(".rush-curtain")).visibility,
      centre: getComputedStyle(document.querySelector("#rushComb .rush-hex.center")).backgroundImage,
      clock: getComputedStyle(document.getElementById("rushClock")).color
    };
  });
  ok("no film, no room", plain.rolls === 0 && !plain.lit, JSON.stringify(plain));
  ok("…and no letterbox to lift", plain.curtain === "hidden", plain.curtain);
  ok("…and the countdown runs exactly as it always did", plain.countdown);
  /* The defaults in the stylesheet ARE the values that were hardcoded there,
     so an unlit board is the board the mode always had — honey #ffb703. */
  ok("…and the board is the honey it always was",
    plain.centre.includes("rgb(255, 183, 3)"), plain.centre);
  ok("…and so is the clock", plain.clock === "rgb(255, 183, 3)", plain.clock);
  ok("no fatal JS errors on the plain path", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

// ============================================================
section("4. Every rejection says something different");
{
  const { page, errors, ctx } = await newClient();
  await intoRound(page);
  const cases = [
    ["short", /four letters/i],
    ["no-center", /centre letter/i],
    ["off-board", /isn't on the board/i],
    ["unknown", /word list/i],
    ["duplicate", /already found/i]
  ];
  for (const [reason, re] of cases) {
    await server(page, "rush_word", { ok: false, word: "zzzz", reason, score: 0, roundScore: 0, found: 0, chain: 0 });
    await sleep(40);
    const text = await page.textContent("#rushReason");
    ok(`"${reason}" gets its own message`, re.test(text || ""), text);
  }
  const dupeClass = await page.getAttribute("#rushReason", "class");
  ok("a duplicate reads as a duplicate, not as an error", /dupe/.test(dupeClass || ""), dupeClass);
  ok("no fatal JS errors on rejections", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

// ============================================================
section("5. Live rankings, announcements, and the clock");
{
  const { page, errors, ctx } = await newClient();
  await intoRound(page);
  await server(page, "rush_tick", {
    msLeft: 40000, now: Date.now(), endsAt: Date.now() + 40000,
    standings: [{ id: "p2", name: "Bea", score: 300, words: 5, pangrams: 1, place: 1 }, { id: "me1", name: "Me", score: 120, words: 3, pangrams: 0, place: 2 }]
  });
  await sleep(80);
  const ranks = await page.evaluate(() => ({
    rows: [...document.querySelectorAll("#rushRanks .rush-rank")].map(r => ({ id: r.dataset.rid, order: r.style.order, name: r.querySelector(".rr-name").textContent, score: r.querySelector(".rr-score").textContent })),
    place: document.getElementById("rushPlace").textContent,
    leaks: document.getElementById("rushRanks").textContent
  }));
  ok("the rank rail shows everybody", ranks.rows.length === 2, JSON.stringify(ranks.rows));
  ok("in the server's order", ranks.rows.find(r => r.id === "p2").order === "0", JSON.stringify(ranks.rows));
  ok("with their scores", ranks.rows.find(r => r.id === "p2").score === "300");
  ok("and your own place called out", ranks.place === "#2", ranks.place);

  // The overtake: the same rows, re-ordered. Nodes must be REUSED, or Flip has
  // nothing to animate and the swap is invisible.
  const idsBefore = await page.evaluate(() => [...document.querySelectorAll("#rushRanks .rush-rank")].map(r => r.dataset.rid).join(","));
  await server(page, "rush_tick", {
    msLeft: 30000, now: Date.now(), endsAt: Date.now() + 30000,
    standings: [{ id: "me1", name: "Me", score: 900, words: 8, pangrams: 1, place: 1 }, { id: "p2", name: "Bea", score: 300, words: 5, pangrams: 1, place: 2 }]
  });
  await sleep(80);
  const swapped = await page.evaluate(() => [...document.querySelectorAll("#rushRanks .rush-rank")].map(r => ({ id: r.dataset.rid, order: r.style.order })));
  const idsAfter = swapped.map(r => r.id).join(",");
  ok("an overtake re-orders the rail", swapped.find(r => r.id === "me1").order === "0", JSON.stringify(swapped));
  ok("…by moving the same rows, not rebuilding them", idsAfter === idsBefore, idsAfter + " vs " + idsBefore);

  await server(page, "rush_call", { key: "lead", tone: "big", text: "YOU TOOK THE LEAD!" });
  // The overtake above raised its own call, and a call keeps the bar for a
  // third of a second before the next one may replace it (CALL_DWELL).
  await sleep(450);
  const call = await page.evaluate(() => ({ text: document.getElementById("rushCall").textContent, cls: document.getElementById("rushCall").className }));
  ok("an announcement is shown", /TOOK THE LEAD/.test(call.text), call.text);
  ok("…styled by its tone", /tone-big/.test(call.cls) && /show/.test(call.cls), call.cls);
  ok("no fatal JS errors on the scoreboard", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

// ============================================================
section("6. The last ten seconds, and the bang");
{
  const { page, errors, ctx } = await newClient();
  await intoRound(page, { left: 8000 });
  await sleep(260);
  const finalState = await page.evaluate(() => ({
    cls: document.getElementById("screen-rush").className,
    clock: document.getElementById("rushClock").textContent,
    // Visibility, not existence: the countdown used to be appended into a
    // hidden overlay, which is a number nobody can see.
    counting: (() => { const n = document.querySelector(".rush-bigcount"); return !!n && n.getBoundingClientRect().height > 40; })()
  }));
  ok("the last ten seconds turn the screen", /final/.test(finalState.cls), finalState.cls);
  ok("the clock reads the server's remaining time, not a fresh minute", /0:0[0-8]/.test(finalState.clock), finalState.clock);
  ok("a big countdown number is shown", finalState.counting);

  await server(page, "rush_lock", { round: 1, rounds: 3, now: Date.now() });
  await sleep(120);
  const locked = await page.evaluate(() => ({
    cls: document.getElementById("screen-rush").className,
    clock: document.getElementById("rushClock").textContent,
    inputDead: document.getElementById("rushInput").disabled,
    enterDead: document.getElementById("rushEnterBtn").disabled,
    combDead: document.getElementById("rushComb").classList.contains("dead"),
    boom: !!document.querySelector(".rush-boom")
  }));
  ok("0:00 explodes", locked.boom);
  ok("…the clock stops at zero", locked.clock === "0:00", locked.clock);
  ok("…and every way of answering dies with it", locked.inputDead && locked.enterDead && locked.combDead, JSON.stringify(locked));
  ok("no fatal JS errors through the explosion", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

// ============================================================
section("7. Between rounds");
{
  const { page, errors, ctx } = await newClient();
  await intoRound(page);
  await server(page, "rush_lock", { round: 1, rounds: 3, now: Date.now() });
  await server(page, "rush_round_result", {
    round: 1, rounds: 3, last: false,
    board: { ...BOARD, pangrams: ["catnip"] },
    rows: [
      { id: "me1", name: "Me", roundScore: 320, score: 320, words: ["captain", "plant", "tail"], pangrams: [], misses: 1, bestChain: 3 },
      { id: "p2", name: "Bea", roundScore: 500, score: 500, words: ["catnip", "plantain"], pangrams: ["catnip"], misses: 0, bestChain: 2 }
    ],
    roundStandings: [{ id: "p2", name: "Bea", score: 500, place: 1 }, { id: "me1", name: "Me", score: 320, place: 2 }],
    standings: [{ id: "p2", name: "Bea", score: 500, place: 1 }, { id: "me1", name: "Me", score: 320, place: 2 }],
    wall: { everyone: [], uniques: [], longest: [{ word: "plantain", by: ["Bea"] }], pangrams: [{ word: "catnip", found: true, by: ["Bea"] }], missed: ["capital", "platinum"], foundTotal: 5 },
    nextInMs: 9000
  });
  await sleep(120);
  const recap = await page.evaluate(() => {
    const o = document.getElementById("rushOverlay");
    return { shown: o.classList.contains("show"), text: o.textContent, lines: o.querySelectorAll(".rr-line").length, next: document.getElementById("rushNextIn")?.textContent };
  });
  ok("the between-rounds recap appears", recap.shown && /ROUND 1 DONE/.test(recap.text), recap.text.slice(0, 80));
  ok("…names who took the round", /Bea took the round/i.test(recap.text), recap.text.slice(0, 160));
  ok("…shows your own haul", /You: /.test(recap.text));
  ok("…shows what the room missed", /capital/i.test(recap.text));
  ok("…lists the cumulative standings", recap.lines === 2, String(recap.lines));
  ok("…and counts down to the next round", /Round 2 in/.test(recap.next || ""), recap.next);
  ok("no fatal JS errors in the recap", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

// ============================================================
section("8. The show");
{
  const { page, errors, ctx } = await newClient();
  await intoRound(page);
  await server(page, "rush_lock", { round: 3, rounds: 3, now: Date.now() });
  await server(page, "rush_match_over", {
    rounds: 3,
    standings: [
      { id: "p2", name: "Bea", avatar: "av_ninja", color: "#3ddc97", bot: false, score: 1450, words: 22, pangrams: 2, longestWord: "plantain", place: 1 },
      { id: "me1", name: "Me", avatar: "av_bomb_bob", color: "#ffb703", bot: false, score: 1290, words: 19, pangrams: 1, longestWord: "captain", place: 2 },
      { id: "b1", name: "Bonk.exe", avatar: "av_bonk_bot", color: "#4cc9f0", bot: true, score: 400, words: 9, pangrams: 0, longestWord: "plant", place: 3 }
    ],
    awards: [
      { id: "pangram_hunter", emoji: "🐝", label: "Pangram Hunter", blurb: "found the most pangrams", playerId: "p2", name: "Bea", detail: null },
      { id: "word_machine", emoji: "⚙️", label: "Word Machine", blurb: "found the most words", playerId: "me1", name: "Me", detail: null },
      { id: "longest_word", emoji: "📏", label: "Longest Word", blurb: "the biggest word", playerId: "p2", name: "Bea", detail: "PLANTAIN" }
    ],
    wall: {
      everyone: ["tail", "plant"], uniques: [{ id: "me1", name: "Me", words: ["capital"] }],
      longest: [{ word: "plantain", by: ["Bea"] }], pangrams: [{ word: "catnip", found: true, by: ["Bea"] }],
      missed: ["platinum", "captain"], foundTotal: 30
    },
    roundBoards: [{ ...BOARD, pangrams: ["catnip"] }],
    matchDurationMs: 200000, lobbyReturnMs: 40000
  });
  await sleep(200);
  const early = await page.evaluate(() => ({
    screen: document.querySelector(".screen.active")?.id,
    rows: document.querySelectorAll("#rushFinalBoard .rf-row").length,
    firstScore: document.querySelector("#rushFinalBoard .rf-score")?.textContent
  }));
  ok("the explosion lands on the results show", early.screen === "screen-rush-over", early.screen);
  ok("everybody is on the board", early.rows === 3, String(early.rows));
  ok("…starting at zero, so the scores can climb", Number(early.firstScore) < 1450, early.firstScore);

  await sleep(3400);   // the count-up runs 2.2s from a 0.5s start; a little slack for a busy CI box
  const counted = await page.evaluate(() => [...document.querySelectorAll("#rushFinalBoard .rf-row")].map(r => ({ id: r.dataset.rid, order: r.style.order, score: r.querySelector(".rf-score").textContent })));
  ok("the scores finish on the server's numbers", counted.find(r => r.id === "p2").score === "1450", JSON.stringify(counted));
  ok("…and the rows end in the right order", counted.find(r => r.id === "p2").order === "0", JSON.stringify(counted));

  await sleep(1500);
  const podium = await page.evaluate(() => ({
    cols: document.querySelectorAll("#rushPodium .rp-col").length,
    winner: document.getElementById("rushWinner").textContent,
    shown: document.getElementById("rushWinner").classList.contains("show")
  }));
  ok("the podium slams into place", podium.cols === 3, String(podium.cols));
  ok("the winner gets their own celebration", podium.shown && /Bea/.test(podium.winner), podium.winner.slice(0, 80));
  ok("…named with what they actually did", /1450/.test(podium.winner) && /22 words/.test(podium.winner), podium.winner.slice(0, 140));

  await sleep(2200);
  const end = await page.evaluate(() => ({
    awards: [...document.querySelectorAll("#rushAwards .ra-card")].map(c => c.textContent),
    wall: document.getElementById("rushWall").textContent,
    mine: !!document.querySelector("#rushAwards .ra-card.mine"),
    countdown: document.getElementById("rushCountdownNote").textContent
  }));
  ok("awards are dealt out", end.awards.length === 3, JSON.stringify(end.awards.length));
  ok("…including one that is yours", end.mine);
  ok("the word wall opens", /THE WORD WALL/.test(end.wall), end.wall.slice(0, 60));
  ok("…with the pangram, by name", /CATNIP/.test(end.wall));
  ok("…with words only you found", /CAPITAL/.test(end.wall));
  ok("…and the great words everyone missed", /PLATINUM/.test(end.wall));
  ok("the room is told when it walks back to the lobby", /returns to the lobby/.test(end.countdown), end.countdown);
  ok("no fatal JS errors across the whole show", errors.length === 0, errors.slice(0, 3).join(" | "));
  await ctx.close();
}

// ============================================================
/* The two bugs this suite did not catch, and now does.

   Everything the show needs is on screen from the FIRST frame — the beats only
   fade sections in. Build a section per beat, as it used to, and the page grows
   under the reader: the action bar walked 1200px down the screen, and while the
   count-up was running Flip's absolute mode took the board's rows out of flow,
   collapsed the board to nothing, and let the buttons render UNDERNEATH them. */
section("8b. The show holds still while it plays");
{
  const { page, errors, ctx } = await newClient();
  await intoRound(page);
  const OVER = {
    rounds: 3,
    standings: [
      { id: "p2", name: "Bea", avatar: "av_ninja", color: "#3ddc97", bot: false, score: 1450, words: 22, pangrams: 2, longestWord: "plantain", place: 1 },
      { id: "me1", name: "Me", avatar: "av_bomb_bob", color: "#ffb703", bot: false, score: 1290, words: 19, pangrams: 1, longestWord: "captain", place: 2 },
      { id: "b1", name: "Bonk.exe", avatar: "av_bonk_bot", color: "#4cc9f0", bot: true, score: 400, words: 9, pangrams: 0, longestWord: "plant", place: 3 }
    ],
    awards: [{ id: "pangram_hunter", emoji: "🐝", label: "Pangram Hunter", blurb: "found the most pangrams", playerId: "p2", name: "Bea", detail: null }],
    wall: {
      everyone: ["tail", "plant"], uniques: [{ id: "me1", name: "Me", words: ["capital"] }],
      longest: [{ word: "plantain", by: ["Bea"] }], pangrams: [{ word: "catnip", found: true, by: ["Bea"] }],
      missed: ["platinum", "captain"], foundTotal: 30
    },
    roundBoards: [{ ...BOARD, pangrams: ["catnip"] }],
    matchDurationMs: 200000, lobbyReturnMs: 40000
  };
  const geometry = () => page.evaluate(() => {
    const box = n => { if (!n) return null; const b = n.getBoundingClientRect(); return { top: Math.round(b.top + scrollY), h: Math.round(b.height) }; };
    return {
      bar: box(document.querySelector(".rush-show-bar")),
      board: box(document.getElementById("rushFinalBoard")),
      docH: Math.round(document.body.scrollHeight),
      floating: [...document.querySelectorAll("#rushFinalBoard .rf-row")].filter(n => getComputedStyle(n).position !== "static").length,
      dark: ["rushPodium", "rushWinner", "rushFinalBoard", "rushAwards", "rushWall"]
        .filter(id => Number(getComputedStyle(document.getElementById(id)).opacity) < .9)
    };
  });
  await server(page, "rush_match_over", OVER);
  await sleep(120);
  const first = await geometry();
  // Sampled straight through the count-up, the podium, the winner and the wall.
  const frames = [];
  for (let i = 0; i < 12; i++) { await sleep(300); frames.push(await geometry()); }
  const moved = frames.filter(f => !f.bar || !first.bar || f.bar.top !== first.bar.top);
  const collapsed = frames.filter(f => !f.board || f.board.h < first.board.h);
  const loose = frames.filter(f => f.floating > 0);
  const grew = frames.filter(f => Math.abs(f.docH - first.docH) > 2);
  ok("the whole results page is laid out on the first frame", first.docH > 800 && first.board.h > 0, JSON.stringify(first));
  ok("…so the action bar never moves once", moved.length === 0, JSON.stringify(moved.slice(0, 2)));
  ok("…the page never grows underneath the reader", grew.length === 0, JSON.stringify(grew.map(f => f.docH)));
  ok("…the board never collapses mid-count", collapsed.length === 0, JSON.stringify(collapsed.slice(0, 2)));
  ok("…and no row is ever taken out of flow to reorder it", loose.length === 0, JSON.stringify(loose.slice(0, 2)));
  /* The other half of a stable layout: because a section that has not been
     revealed is holding its space INVISIBLY, a slow drip does not shove the
     page any more — it leaves a hole exactly the section's size, which reads
     as a results screen that has not loaded. So the whole show has to be
     painted almost at once. `frames[1]` is roughly 700ms in. */
  ok("the whole show is painted inside the first second", frames[1].dark.length === 0, JSON.stringify(frames[1].dark));
  ok("…and stays painted", frames[frames.length - 1].dark.length === 0, JSON.stringify(frames[frames.length - 1].dark));
  ok("no fatal JS errors while the show plays", errors.length === 0, errors.slice(0, 3).join(" | "));
  await ctx.close();
}

// ============================================================
section("8c. The room walks itself back to the lobby");
{
  /* The server broadcasts back_to_lobby once, on a timer, and a client that is
     not listening at that exact moment — a locked phone, a backgrounded tab, a
     few seconds of dead wifi — used to sit on the Word Rush results screen
     forever. The deadline is now held on the client too, exactly as Passed Bomb
     already held it. Nothing is sent to this client after the show. */
  const { page, errors, ctx } = await newClient();
  await intoRound(page);
  await server(page, "rush_match_over", {
    rounds: 1,
    standings: [{ id: "me1", name: "Me", avatar: "av_bomb_bob", color: "#ffb703", bot: false, score: 300, words: 5, pangrams: 0, longestWord: "plant", place: 1 }],
    awards: [], wall: { everyone: [], uniques: [], longest: [], pangrams: [], missed: [], foundTotal: 5 },
    roundBoards: [{ ...BOARD, pangrams: ["catnip"] }], matchDurationMs: 60000,
    lobbyReturnMs: 4000
  });
  await sleep(400);
  const during = await page.evaluate(() => ({
    screen: document.querySelector(".screen.active")?.id,
    note: document.getElementById("rushCountdownNote").textContent
  }));
  ok("the show says when the room walks back", /returns to the lobby/.test(during.note), during.note);
  ok("…and is still on the results screen while it counts", during.screen === "screen-rush-over", during.screen);
  await sleep(4200);
  const after = await page.evaluate(() => document.querySelector(".screen.active")?.id);
  ok("the deadline takes the player back on its own, with no packet", after === "screen-lobby", after);
  ok("no fatal JS errors on the way back", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}
{
  // …and the server's own broadcast still wins whenever it does arrive.
  const { page, errors, ctx } = await newClient();
  await intoRound(page);
  await server(page, "rush_match_over", {
    rounds: 1,
    standings: [{ id: "me1", name: "Me", avatar: "av_bomb_bob", color: "#ffb703", bot: false, score: 300, words: 5, pangrams: 0, longestWord: "plant", place: 1 }],
    awards: [], wall: { everyone: [], uniques: [], longest: [], pangrams: [], missed: [], foundTotal: 5 },
    roundBoards: [{ ...BOARD, pangrams: ["catnip"] }], matchDurationMs: 60000, lobbyReturnMs: 40000
  });
  await sleep(300);
  await server(page, "back_to_lobby", {});
  await sleep(200);
  const state = await page.evaluate(() => ({
    screen: document.querySelector(".screen.active")?.id,
    note: document.getElementById("rushCountdownNote").textContent
  }));
  ok("back_to_lobby still takes the room back immediately", state.screen === "screen-lobby", state.screen);
  ok("…and clears the countdown behind it", state.note === "", JSON.stringify(state.note));
  ok("no fatal JS errors on the packet path", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

// ============================================================
section("8d. Nothing between the bang and the show is a blank screen");
{
  const { page, errors, ctx } = await newClient();
  await intoRound(page, { left: 800 });
  await server(page, "rush_lock", { round: 1, rounds: 1, now: Date.now() });
  await sleep(120);
  const boom = await page.evaluate(() => document.getElementById("rushOverlay").textContent);
  ok("0:00 is the explosion", /TIME/.test(boom), boom.slice(0, 40));
  await server(page, "rush_round_result", {
    round: 1, rounds: 1, last: true, board: { ...BOARD, pangrams: ["catnip"] },
    rows: [], roundStandings: [], standings: [],
    wall: { everyone: [], uniques: [], longest: [], pangrams: [], missed: [], foundTotal: 30 },
    nextInMs: 0
  });
  await sleep(120);
  const gap = await page.evaluate(() => ({
    shown: document.getElementById("rushOverlay").classList.contains("show"),
    text: document.getElementById("rushOverlay").textContent.replace(/\s+/g, " ").trim()
  }));
  ok("the last round hands the bang over to a tally, not to nothing", gap.shown && /COUNTING IT UP/.test(gap.text), JSON.stringify(gap));
  ok("…and the tally says something true about the room", /30 words found/.test(gap.text), gap.text.slice(0, 80));
  ok("no fatal JS errors across the handover", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

// ============================================================
section("9. Reconnect and spectate");
{
  const { page, errors, ctx } = await newClient();
  await server(page, "joined", { code: "QABC", you: "me1", host: false });
  await server(page, "room_update", {
    code: "QABC", hostId: "p2", running: true, round: 2, tier: "Easy", holder: -1,
    settings: { mode: "rush", rushRounds: "3", hearts: 3, turnStyle: "passed" },
    spectatorCount: 0, spectators: [],
    players: [{ id: "me1", name: "Me", avatar: "av_bomb_bob", color: "#ffb703", hearts: 3, alive: true, connected: true, bot: false }]
  });
  await server(page, "rush_resync", {
    phase: "live", round: 2, rounds: 3, board: BOARD,
    endsAt: Date.now() + 24000, startsAt: Date.now() - 36000, now: Date.now(), roundMs: 60000,
    standings: [{ id: "me1", name: "Me", score: 210, words: 4, pangrams: 0, place: 1 }],
    rules: RULES,
    you: { score: 210, roundScore: 210, words: ["tail", "plant", "captain", "capital"], chain: 2,
      // Mid-combo, with about a third of the window left on the server's clock.
      tier: { key: "nice", label: "NICE", emoji: "\u2728", at: 2, chain: 2, mult: 1 },
      chainEndsAt: Date.now() + 2200,
      ladder: { key: "sharp", label: "Sharp", index: 2, frac: .15, next: null } }
  });
  await sleep(200);
  const back = await page.evaluate(() => ({
    screen: document.querySelector(".screen.active")?.id,
    round: document.getElementById("rushRoundPill").textContent,
    clock: document.getElementById("rushClock").textContent,
    chips: document.querySelectorAll("#rushFound .rush-chip").length,
    canType: !document.getElementById("rushInput").disabled
  }));
  back.score = await settledScore(page);
  ok("a reconnect lands straight back on the live board", back.screen === "screen-rush", back.screen);
  ok("…on the right round", /ROUND 2/.test(back.round), back.round);
  ok("…with the real remaining time, not a fresh minute", /0:2[0-4]/.test(back.clock), back.clock);
  ok("…their own words back", back.chips === 4, String(back.chips));
  ok("…their score back", back.score === "210", back.score);
  ok("…and able to keep playing", back.canType);
  const combo = await page.evaluate(() => ({
    shown: document.getElementById("rushCombo").classList.contains("show"),
    width: parseFloat(document.getElementById("rushHeatFill").style.width)
  }));
  ok("…and back INSIDE their combo, not handed a fresh window", combo.shown && combo.width > 5 && combo.width < 60, JSON.stringify(combo));
  await ctx.close();

  const spec = await newClient();
  await server(spec.page, "joined", { code: "QABC", you: "spec1", spectator: true, host: false });
  await server(spec.page, "room_update", {
    code: "QABC", hostId: "p2", running: true, round: 1, tier: "Easy", holder: -1,
    settings: { mode: "rush", rushRounds: "3", hearts: 3, turnStyle: "passed" },
    spectatorCount: 1, spectators: [{ name: "Watcher" }],
    players: [{ id: "p2", name: "Bea", avatar: "av_ninja", color: "#3ddc97", hearts: 3, alive: true, connected: true, bot: false }]
  });
  await server(spec.page, "rush_resync", {
    phase: "live", round: 1, rounds: 3, board: BOARD,
    endsAt: Date.now() + 30000, startsAt: Date.now() - 30000, now: Date.now(), roundMs: 60000,
    standings: [{ id: "p2", name: "Bea", score: 400, words: 7, pangrams: 1, place: 1 }],
    rules: RULES, you: null
  });
  await sleep(160);
  const watching = await spec.page.evaluate(() => ({
    screen: document.querySelector(".screen.active")?.id,
    ranks: document.querySelectorAll("#rushRanks .rush-rank").length,
    canType: !document.getElementById("rushInput").disabled,
    chips: document.querySelectorAll("#rushFound .rush-chip").length
  }));
  ok("a spectator sees the live race", watching.screen === "screen-rush" && watching.ranks === 1, JSON.stringify(watching));
  ok("…and cannot type into it", watching.canType === false);
  ok("…and is handed nobody's words", watching.chips === 0, String(watching.chips));
  ok("no fatal JS errors on catch-up", errors.length === 0, errors.slice(0, 2).join(" | "));
  await spec.ctx.close();
}

// ============================================================
section("10. The lobby knows about the mode");
{
  const { page, errors, ctx } = await newClient();
  await server(page, "joined", { code: "QABC", you: "me1", host: true });
  const lobbyState = mode => ({
    code: "QABC", hostId: "me1", running: false, round: 1, tier: "Easy", holder: -1,
    settings: { mode, rushRounds: "3", hearts: 3, turnStyle: "passed", startTier: "easy", growth: "normal", chaos: "off", category: "normal" },
    spectatorCount: 0, spectators: [],
    players: [{ id: "me1", name: "Me", avatar: "av_bomb_bob", color: "#ffb703", hearts: 3, alive: true, connected: true, bot: false }]
  });
  await server(page, "room_update", lobbyState("bomb"));
  await sleep(80);
  const bombPanel = await page.evaluate(() => [...document.querySelectorAll("#settingsPanel .setting label")].map(l => l.textContent));
  /* Matched as a substring, because these labels carry an icon ("🎮Game mode")
     and an exact compare quietly stopped finding any of them. The positive
     assertions went red, which was at least honest — but the NEGATIVE ones
     ("…and not the rush ones") went permanently, invisibly green, which is
     worse: a settings sheet that leaked every rush control into bomb mode
     would have passed this section. */
  const has = (labels, s) => labels.some(l => l.includes(s));
  ok("the host can pick a game mode", has(bombPanel, "Game mode"), JSON.stringify(bombPanel));
  ok("bomb mode shows the bomb settings", has(bombPanel, "Hearts") && has(bombPanel, "Turn style"), JSON.stringify(bombPanel));
  ok("…and not the rush ones", !has(bombPanel, "Match length"), JSON.stringify(bombPanel));

  await server(page, "room_update", lobbyState("rush"));
  await sleep(80);
  const rushPanel = await page.evaluate(() => ({
    labels: [...document.querySelectorAll("#settingsPanel .setting label")].map(l => l.textContent),
    rule: document.querySelector("#settingsPanel .static-rule span")?.textContent
  }));
  ok("rush mode offers a match length", has(rushPanel.labels, "Match length"), JSON.stringify(rushPanel.labels));
  ok("…and hides settings that mean nothing in it", !has(rushPanel.labels, "Hearts") && !has(rushPanel.labels, "Chaos events"), JSON.stringify(rushPanel.labels));
  ok("…and explains the mode instead of the bomb's rule", /PANGRAM/.test(rushPanel.rule || ""), rushPanel.rule);

  /* The lobby's house-rules chips are gone — a room nobody has to read a manual
     in. The mode tag is what names the game now, and the settings sheet's
     static-rule row (checked above) is what still explains the honeycomb. */
  const tag = await page.evaluate(() => ({
    text: document.getElementById("lobbyModeTag").textContent,
    rush: document.getElementById("lobbyModeTag").classList.contains("rush"),
    chipsGone: !document.querySelector(".lobby-rules, .rule-chip")
  }));
  ok("the lobby names the mode the host picked", /rush/i.test(tag.text) && tag.rush, JSON.stringify(tag));
  ok("…and ships no how-to-play chips to explain it", tag.chipsGone);

  await page.evaluate(() => {
    const seg = [...document.querySelectorAll("#settingsPanel .seg")].find(s => s.dataset.k === "rushRounds");
    seg.querySelector('[data-v="1"]').click();
  });
  await sleep(40);
  const emitted = (await emits(page)).filter(e => e.ev === "update_settings").pop();
  ok("picking a quick match sends it to the server", emitted && emitted.payload.rushRounds === "1", JSON.stringify(emitted));
  ok("no fatal JS errors in the lobby", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fails.length) console.log("failures:\n  - " + fails.join("\n  - "));
await browser.close();
srv.kill();
process.exit(fail ? 1 : 0);
