// The Gauntlet, driven through the REAL client in a real browser against the
// stubbed socket (test/qa-serve.js).
//
// Run:  npm run test:gauntlet
//
// What this catches that the unit tests cannot: a mode whose rules are
// perfect and whose SCREEN is wrong. The floor decision in particular is the
// one moment SpellBomb asks a player to risk something — if that modal fails
// to open, opens without the real number on it, or can be dismissed into a
// neutral state that silently picks an outcome, the mode is broken no matter
// what lib/gauntlet.js says.
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

const EXE = process.env.QA_CHROMIUM || (() => { try { return chromium.executablePath(); } catch { return undefined; } })();
const PORT = process.env.QA_PORT || 8107;
const BASE = "http://localhost:" + PORT;

let pass = 0, fail = 0;
const fails = [];
function ok(name, cond, extra = "") {
  if (cond) { pass++; console.log("  ✓ " + name); }
  else { fail++; fails.push(name + (extra ? " — " + extra : "")); console.log("  ✗ " + name + (extra ? "  <<< " + extra : "")); }
}
function section(t) { console.log("\n── " + t + " ──"); }

const srv = spawn("node", [new URL("./qa-serve.js", import.meta.url).pathname],
  { env: { ...process.env, QA_PORT: String(PORT) }, stdio: ["ignore", "pipe", "pipe"] });
await new Promise(res => srv.stdout.once("data", res));
await sleep(150);

const browser = await chromium.launch({
  executablePath: EXE, timeout: 25000,
  args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--no-first-run",
    "--disable-component-update", "--disable-background-networking",
    "--disable-features=Translate,OptimizationHints", "--disable-sync",
    "--metrics-recording-only", "--mute-audio"],
});

const PROFILE = {
  id: "qa", name: "QA", coins: 1000, lp: 50, wins: 2, gamesPlayed: 5,
  owned: { avatars: [], frames: [], bombs: [], arrows: [], backgrounds: [], emotes: [] },
  equipped: { avatar: "av_ninja", frame: "none", bomb: "classic", arrow: "classic", background: "none", emotes: [] },
  emoteState: { unlocked: [], equipped: [], max: 3 },
  chests: {}, collection: { pct: 0 }, daily: { streak: 0 }, gauntlet: null, rival: null
};
/* Today's chest ladder, as the server publishes it. The Gauntlet's payout is
   a ladder of chests now rather than one record chest, and every rung is
   once per day — `got` is the server's word on which ones are already spent. */
const ladder = (got = []) => ([
  { key: "run",      chest: "bronze", depth: 5,  reason: "Ran the Gauntlet today",  kind: "depth", info: { id: "bronze", name: "Bronze Chest", emoji: "🥉", blurb: "The entry chest." } },
  { key: "depth10",  chest: "bronze", depth: 10, reason: "Cleared depth 10",        kind: "depth", info: { id: "bronze", name: "Bronze Chest", emoji: "🥉", blurb: "The entry chest." } },
  { key: "depth15",  chest: "silver", depth: 15, reason: "Cleared depth 15",        kind: "depth", info: { id: "silver", name: "Silver Chest", emoji: "🥈", blurb: "Two item slots." } },
  { key: "depth25",  chest: "golden", depth: 25, reason: "Depth 25 — the deep end", kind: "depth", info: { id: "golden", name: "Golden Chest", emoji: "🥇", blurb: "Three item slots." } },
  { key: "depth40",  chest: "ultra",  depth: 40, reason: "Depth 40 — almost nobody gets here", kind: "depth", info: { id: "ultra", name: "Ultra Chest", emoji: "🌀", blurb: "The best chest in the game." } },
  { key: "best",     chest: "silver", depth: null, reason: "New personal best",     kind: "nerve", info: { id: "silver", name: "Silver Chest", emoji: "🥈", blurb: "Two item slots." } },
  { key: "nerve",    chest: "silver", depth: null, reason: "Banked a pot pushed 3 floors", kind: "nerve", info: { id: "silver", name: "Silver Chest", emoji: "🥈", blurb: "Two item slots." } },
  { key: "flawless", chest: "golden", depth: null, reason: "Depth 15+ without a single miss", kind: "nerve", info: { id: "golden", name: "Golden Chest", emoji: "🥇", blurb: "Three item slots." } }
].map(r => ({ ...r, got: got.includes(r.key) })));

const summary = (over, got = []) => ({
  unlocked: true, bestDepth: 12, bestScore: 3400, runs: 4, todayRuns: over ? 1 : 0,
  goldLeft: 2500, goldCap: 2500, lives: 3, floorSize: 5, pushCarry: 1.5, heatMax: 3,
  bestRank: { title: "Sharp Tongue", ico: "🗣️" }, inRun: false, lastRun: null, resetInMs: 6e6,
  chestLadder: ladder(got)
});

/* The ignition cinematic is a full-screen overlay that swallows input while
   it plays — by design; any press skips it and does nothing else. Every
   interaction below therefore settles it first rather than racing it. */
const settleCinema = async (page) => {
  await page.evaluate(() => { try { window.GauntletFX && window.GauntletFX.skip(); } catch (e) {} });
  await sleep(260);
};
const state = (o = {}) => ({
  depth: 0, floor: 1, lives: 3, pot: 0, banked: 0, chain: 0, heat: 1,
  floorsPushed: 0, pushMult: 1, floorSize: 5, awaitingChoice: false, over: false,
  inFloor: 0, rank: { title: "Fuse Fodder", ico: "🧨" }, bestDepth: 12, ...o
});

async function boot({ reducedMotion } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 420, height: 880 }, reducedMotion });
  // The first-visit tutorial is a modal gate over the whole app. It is not
  // what this suite is testing, and it intercepts every click — same
  // treatment the other QA suites give it.
  await ctx.addInitScript(() => {
    try {
      localStorage.setItem("spellbomb_tutorial_seen", "1");
      localStorage.setItem("spellbomb_sound_armed", "1");
    } catch (e) {}
  });
  const page = await ctx.newPage();
  page.on("pageerror", e => { fail++; fails.push("PAGE ERROR: " + e.message); console.log("  ✗ page error: " + e.message); });
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => window.__mock && window.__mock.socket, null, { timeout: 8000 });
  await page.evaluate(() => { document.getElementById("tutorSkip")?.click(); });
  return { ctx, page };
}
const srvEmit = (page, ev, payload) => page.evaluate(([e, p]) => window.__mock.server(e, p), [ev, payload]);
const emits = (page, ev) => page.evaluate(e => window.__mock.emits.filter(x => x.ev === e).map(x => x.payload), ev);

const { ctx, page } = await boot();
await srvEmit(page, "profile_data", {
  profile: PROFILE, catalog: { avatars: [], frames: [], bombs: [], arrows: [], backgrounds: [] },
  economy: { chests: {} }, freeAvatars: ["av_ninja"], daily: { streak: 0, completedToday: false },
  quickResponses: [], milestones: [], gauntlet: { ...summary(false), unlocked: false }
});
await sleep(200);

section("1. The Daily is the key — and the ONLY door");

await page.evaluate(() => showScreen("daily"));
await sleep(300);
ok("the Gauntlet is NOT a tab any more — there is no nav entry to it",
  !(await page.$('.nav-item[data-nav="gauntlet"]')));
ok("…and no screen of its own to deep-link to",
  !(await page.$("#screen-gauntlet")));
ok("it lives inside the Daily screen",
  await page.$eval("#gaHost", el => !!el.closest("#screen-daily")));
/* The whole retention design, asserted: before today's Daily is done the
   mode is not hidden behind a locked card you can stand and look at — it is
   not on the page at all. */
ok("BEFORE the Daily is done the mode does not exist on the page",
  await page.$eval("#gaHost", el => el.hidden));
ok("there is no locked card to poke at",
  !(await page.$("#gaLocked")) && !(await page.$("#gaGoDaily")));
ok("the Daily says what finishing it opens — the tease, without the door",
  /Gauntlet/i.test(await page.$eval(".gauntlet-tease", el => el.textContent)));

await srvEmit(page, "gauntlet_data", summary(false));
await sleep(400);
await settleCinema(page);
ok("finishing the Daily makes it appear, right there under the Daily",
  await page.$eval("#gaHost", el => !el.hidden) &&
  await page.$eval("#gaReady", el => getComputedStyle(el).display !== "none"));
ok("the records are shown before the run, not after",
  (await page.$eval("#gaBestDepth", el => el.textContent)) === "12");
ok("the push carry is stated as a real percentage in the rules",
  /50%/.test(await page.$eval("#gaCarryPct", el => el.textContent)));
ok("the daily gold budget is published BEFORE it bites",
  /2,500/.test(await page.$eval("#gaBudget", el => el.textContent)));

section("1b. Today's chest ladder is published before the run, not after");

ok("every rung of the ladder is drawn",
  (await page.$$eval(".gal-rung", els => els.length)) === 8);
ok("…and each one is a real control you can interrogate",
  await page.$eval(".gal-rung", el => el.tagName === "BUTTON"));
ok("the depth rungs say the depth they want",
  /depth 25/.test(await page.$eval("#gaLadder", el => el.textContent)));
ok("how many are still open today is stated plainly",
  /8 still open/.test(await page.$eval("#gaLadderLeft", el => el.textContent)));
await page.click('.gal-rung[data-rung="depth25"]');
await sleep(200);
ok("pressing a rung says what is in that chest — an economy that teaches itself",
  /Golden Chest/.test(await page.$eval("#gaLadderDetail", el => el.textContent)));

await srvEmit(page, "gauntlet_data", summary(false, ["run", "depth10"]));
await sleep(300);
ok("a rung already earned today is shown as spent, not silently missing",
  (await page.$$eval(".gal-rung.got", els => els.length)) === 2 &&
  /6 still open/.test(await page.$eval("#gaLadderLeft", el => el.textContent)));
await srvEmit(page, "gauntlet_data", summary(false));
await sleep(250);

section("2. A run: the HUD tracks the server, and only the server");

await srvEmit(page, "gauntlet_begin", { state: state(), summary: summary(false) });
await sleep(200);
ok("the run HUD replaces the ready card",
  await page.$eval("#gaRun", el => getComputedStyle(el).display !== "none"));
ok("three lives are drawn as pips, none spent",
  (await page.$$eval(".ga-life", els => els.filter(e => !e.classList.contains("gone")).length)) === 3);

await srvEmit(page, "gauntlet_word", { index: 0, floor: 1, word: "rhythm", ms: 12000, length: 6, state: state() });
await sleep(200);
ok("the word length is shown, never the word",
  (await page.$eval("#gaWordHint", el => el.textContent.trim().split(/\s+/).length)) === 6);
const hudHtml = await page.$eval("#gaHost", el => el.textContent);
ok("THE ANSWER IS NEVER PRINTED ON SCREEN", !/rhythm/i.test(hudHtml), hudHtml.slice(0, 120));
ok("the input is live and focused for typing",
  await page.$eval("#gaInput", el => !el.disabled));

await srvEmit(page, "gauntlet_graded", {
  ok: true, word: "rhythm", guess: "rhythm", timedOut: false, meaning: null,
  gain: 120, heat: 1.15, lostLife: false, floorEnd: false,
  state: state({ depth: 1, pot: 120, chain: 2, heat: 1.15, inFloor: 1 })
});
await sleep(200);
ok("a correct answer shows the gain", /\+120/.test(await page.$eval("#gaFlash", el => el.textContent)));
ok("the pot tracks the server's number",
  (await page.$eval("#gaPot", el => el.textContent)) === "120");
ok("heat is rendered", /1\.[12]/.test(await page.$eval("#gaHeat", el => el.textContent)));

await srvEmit(page, "gauntlet_graded", {
  ok: false, word: "colonel", guess: "kernel", timedOut: false,
  meaning: "an army officer ranking above a lieutenant colonel",
  gain: 0, heat: 1, lostLife: true, floorEnd: false,
  state: state({ depth: 2, pot: 120, lives: 2, chain: 0, inFloor: 2 })
});
await sleep(200);
const missText = await page.$eval("#gaFlash", el => el.textContent);
ok("a miss reveals the word that beat you", /colonel/.test(missText), missText);
ok("…and what it MEANT — the free education beat after a death",
  /army officer/i.test(missText), missText);
ok("a lost life puts a pip out",
  (await page.$$eval(".ga-life", els => els.filter(e => e.classList.contains("gone")).length)) === 1);

section("2b. ENTER ON AN EMPTY BOX SAYS IT AGAIN — the reflex under a clock");

/* Under a five-second clock the reflex when you did not catch the word is to
   hit the one key your hands are already on. Answering that with "type the
   word first" is both useless and expensive: it costs the second the player
   spent reading it. */
await page.evaluate(() => {
  window.__spoke = 0;
  const ss = window.speechSynthesis;
  if (ss && !ss.__wrapped) { const real = ss.speak.bind(ss); ss.speak = u => { window.__spoke++; return real(u); }; ss.__wrapped = true; }
});
await srvEmit(page, "gauntlet_word", { index: 2, floor: 1, word: "vacuum", ms: 12000, length: 6, state: state({ depth: 2, lives: 2, inFloor: 2 }) });
await sleep(250);
const spokeBefore = await page.evaluate(() => window.__spoke);
const answersBefore = (await emits(page, "gauntlet_answer")).length;
await page.focus("#gaInput");
await page.keyboard.press("Enter");
await sleep(250);
ok("Enter on an empty box re-speaks the word instead of scolding you",
  (await page.evaluate(() => window.__spoke)) > spokeBefore);
ok("…and does NOT burn the answer — an empty guess is never submitted",
  (await emits(page, "gauntlet_answer")).length === answersBefore);
ok("…and the box is still live, so the clock was not spent on a toast",
  await page.$eval("#gaInput", el => !el.disabled));
await page.fill("#gaInput", "vacuum");
await page.keyboard.press("Enter");
await sleep(200);
ok("Enter WITH something in the box still submits, unchanged",
  (await emits(page, "gauntlet_answer")).length === answersBefore + 1);
await srvEmit(page, "gauntlet_graded", {
  ok: true, word: "vacuum", guess: "vacuum", timedOut: false, meaning: null,
  gain: 140, heat: 1.2, lostLife: false, floorEnd: false,
  state: state({ depth: 3, pot: 260, lives: 2, chain: 1, inFloor: 3 })
});
await sleep(200);

section("2c. The next chest is the reason to keep typing");
ok("the rung you are closest to is named live, during the run",
  await page.$eval("#gaNextChest", el => !el.hidden && /Bronze Chest/.test(el.textContent)),
  await page.$eval("#gaNextChest", el => el.textContent));
ok("…and it counts down in WORDS, not in points — at depth 3 the floor-one rung is 2 away",
  /\b2 words\b/.test(await page.$eval("#gaNextChest", el => el.textContent)),
  await page.$eval("#gaNextChest", el => el.textContent));

section("3. THE DECISION — the moment the mode exists for");

await srvEmit(page, "gauntlet_graded", {
  ok: true, word: "gnocchi", guess: "gnocchi", timedOut: false, meaning: null,
  gain: 300, heat: 1.3, lostLife: false, floorEnd: true,
  prompt: { floor: 1, pot: 1240, bank: { label: "BANK 1,240", sub: "Lock it in. It's yours." },
            push: { label: "PUSH DEEPER", grows: 1860, sub: "Pot becomes 1,860. Lose your lives and it's all gone." } },
  state: state({ depth: 5, pot: 1240, lives: 2, awaitingChoice: true, inFloor: 0, floor: 2 })
});
await sleep(400);
ok("clearing a floor opens the decision",
  await page.$eval("#gaSheet", el => !el.hidden));
const sheet = await page.$eval("#gaSheet", el => el.textContent);
ok("the sheet names the REAL pot, not a vague 'your winnings'", /1,240/.test(sheet), sheet.slice(0, 160));
ok("the push option says what the pot BECOMES", /1,860/.test(sheet), sheet.slice(0, 200));
ok("…and what being wrong costs", /gone/i.test(sheet));
ok("both choices are reachable controls",
  await page.$eval("#gaBankBtn", el => el.offsetParent !== null) &&
  await page.$eval("#gaPushBtn", el => el.offsetParent !== null));
ok("the bank button is focused — the safe option is the default",
  await page.evaluate(() => document.activeElement && document.activeElement.id === "gaBankBtn"));

// Escape must NOT resolve the decision: there is no neutral outcome here.
await page.keyboard.press("Escape");
await sleep(200);
ok("Escape does NOT silently pick an outcome",
  await page.$eval("#gaSheet", el => !el.hidden));
ok("…and no choice was sent to the server",
  (await emits(page, "gauntlet_choose")).length === 0);

await page.click("#gaPushBtn");
await sleep(150);
const chose = await emits(page, "gauntlet_choose");
ok("pressing PUSH sends exactly that choice",
  chose.length === 1 && chose[0].choice === "push", JSON.stringify(chose));

await srvEmit(page, "gauntlet_chose", {
  choice: "push", floorsPushed: 1, mult: 1.08, potBefore: 1240, pot: 1860, carried: 620,
  state: state({ depth: 5, pot: 1860, lives: 2, floor: 2, floorsPushed: 1 })
});
await sleep(300);
ok("the decision closes once it is made", await page.$eval("#gaSheet", el => el.hidden));
ok("the pot visibly GREW — the growth is the reward for pressing",
  (await page.$eval("#gaPot", el => el.textContent)) === "1,860");

section("4. The reckoning");

await srvEmit(page, "gauntlet_over", {
  depth: 18, floor: 4, banked: 4234, wipedPot: 1860, correct: 15, wrong: 3,
  bestChain: 9, lives: 0, retired: false, wiped: true,
  rank: { title: "Bomb Handler", ico: "🧤" }, words: [],
  gold: 705, capped: 0, goldLeft: 1795, goldCap: 2500, isBest: true, prevBest: 12,
  chests: [
    { key: "run",     chest: "bronze", reason: "Ran the Gauntlet today", info: { id: "bronze", name: "Bronze Chest", emoji: "🥉" } },
    { key: "depth10", chest: "bronze", reason: "Cleared depth 10",       info: { id: "bronze", name: "Bronze Chest", emoji: "🥉" } },
    { key: "depth15", chest: "silver", reason: "Cleared depth 15",       info: { id: "silver", name: "Silver Chest", emoji: "🥈" } },
    { key: "best",    chest: "silver", reason: "New personal best",      info: { id: "silver", name: "Silver Chest", emoji: "🥈" } }
  ],
  chestInfo: { name: "Silver Chest", emoji: "🥈" },
  chestLadder: ladder(["run", "depth10", "depth15", "best"]),
  ending: "New record. The old you is embarrassed.",
  profile: PROFILE, summary: summary(true, ["run", "depth10", "depth15", "best"])
});
await sleep(400);
const over = await page.$eval("#gaOver", el => el.textContent);
ok("the depth reached is the headline", /18/.test(over));
ok("a personal best is called out", /PERSONAL BEST/i.test(over), over.slice(0, 120));
ok("the rank title is a name, not a number", /Bomb Handler/.test(over));
ok("the gold earned is shown", /705/.test(over));
ok("THE POT LOST IS SHOWN — press-your-luck must say what it cost",
  /1,860/.test(over), over.slice(0, 300));
ok("the chest is named", /Silver Chest/.test(over));
ok("EVERY chest the run earned is listed, not just the best one",
  (await page.$$eval("#gaOver .ga-chest", els => els.length)) === 4, over.slice(0, 200));
ok("…each with the reason it was earned",
  /Cleared depth 10/.test(over) && /Ran the Gauntlet today/.test(over));
ok("…and each openable where it was won, not 'come back later'",
  (await page.$$eval("#gaOver [data-openchest]", els => els.length)) === 4);
ok("the rung the run just missed is named, with how close it was",
  /Golden Chest/.test(over) && /7 words away/.test(over), over.slice(0, 400));
ok("a run can be restarted from the results", !!(await page.$("#gaAgainBtn")));
await page.click("#gaAgainBtn");
await sleep(150);
ok("…and Again asks the server for a new run",
  (await emits(page, "gauntlet_start")).length >= 1);

section("4b. THE IGNITION — an event, and never the same one twice");

await page.evaluate(() => { document.getElementById("gaOver").innerHTML = ""; });
await srvEmit(page, "gauntlet_data", summary(false));
await sleep(300);
await settleCinema(page);

/* The roll table is the whole promise: a cinematic you have memorised is a
   loading screen. This asserts the variety is REAL rather than nominal. */
const table = await page.evaluate(() => window.GauntletFX.TABLE);
ok("there are many palettes, treatments and effects to roll from",
  table.PALETTES.length >= 6 && table.TREATMENTS.length >= 5 && table.EFFECTS.length >= 5,
  JSON.stringify({ p: table.PALETTES.length, t: table.TREATMENTS.length, e: table.EFFECTS.length }));
ok("the roll space is large enough that a repeat is rare",
  table.PALETTES.length * table.TREATMENTS.length * table.EFFECTS.length >= 200,
  String(table.PALETTES.length * table.TREATMENTS.length * table.EFFECTS.length) + " combinations");

const rollsBefore = await page.evaluate(() => window.GauntletFX.rolls());
await page.evaluate(() => window.GauntletFX.skip());
await page.click("#gaReplayIntro");
await sleep(220);
ok("the overlay is really on screen when the mode ignites",
  await page.$eval("#gaCinema", el => !el.hidden && el.classList.contains("on")));
ok("…and it carries the rolled palette and effect as real classes",
  await page.$eval("#gaCinema", el => !!el.dataset.palette && /\be-/.test(el.className)),
  await page.$eval("#gaCinema", el => el.className + " | " + el.dataset.palette));
ok("the title is built per-letter, so every treatment can stagger it",
  (await page.$$eval("#gaCinemaTitle .gact", els => els.length)) >= 10);
ok("it shows the player their OWN record — this is about them, not a splash",
  /12/.test(await page.$eval("#gaCinemaStats", el => el.textContent)),
  await page.$eval("#gaCinemaStats", el => el.textContent));
ok("it says how to get rid of it", !!(await page.$("#gaCinemaSkip")));

/* Any input skips it — and that input must do NOTHING else. Escape is the
   sharp case: without the swallow it would skip the show and then throw the
   nav sheet open behind it. */
const navBefore = await page.$eval("#navSheet", el => el.classList.contains("open"));
await page.keyboard.press("Escape");
await sleep(360);
ok("any press skips the show", await page.$eval("#gaCinema", el => el.hidden));
ok("…and the press that skipped it did nothing else",
  (await page.$eval("#navSheet", el => el.classList.contains("open"))) === navBefore);
ok("nothing is left animating behind it — the overlay is emptied, not paused",
  (await page.$$eval("#gaCinemaStorm i, #gaCinemaRings i", els => els.length)) === 0);

/* The second visit trades the show for a screen that knows you. */
const secondRoll = await page.evaluate(async () => {
  window.GauntletFX.skip();
  const p = window.GauntletFX.reprise({ summary: { bestDepth: 12 } });
  const cls = document.getElementById("gaCinema").className;
  window.GauntletFX.skip();
  await p;
  return cls;
});
ok("a repeat visit gets the REPRISE, not the full show again",
  /m-reprise/.test(secondRoll), secondRoll);
ok("the mode was rolled fresh every single time it opened",
  (await page.evaluate(() => window.GauntletFX.rolls())) > rollsBefore + 1);

await srvEmit(page, "gauntlet_data", {
  ...summary(true),
  lastRun: { depth: 18, banked: 4234, gold: 705, at: Date.now(), isBest: true, rank: { title: "Bomb Handler", ico: "🧤" } }
});
await sleep(300);
await settleCinema(page);
ok("…and the screen is MORE developed instead: the last run is recapped",
  await page.$eval("#gaLastRun", el => !el.hidden && /depth 18/.test(el.textContent)),
  await page.$eval("#gaLastRun", el => el.textContent));

section("5. Rivals");

await srvEmit(page, "rival_set", {
  rid: "abc123def", name: "Bonkerton", lp: 900, rank: 3, avatar: "av_ninja",
  frame: "none", title: "none", gap: "You're 400 LP behind Bonkerton.",
  report: { kind: "passed_you", urgent: true, line: "Bonkerton passed you. They're #3 now.", name: "Bonkerton" }
});
await sleep(250);
ok("the rival strip appears once something is pinned",
  await page.$eval("#rivalStrip", el => !el.hidden));
ok("it leads with what CHANGED, not with a standing",
  /passed you/i.test(await page.$eval("#rivalLine", el => el.textContent)));
ok("an overtake is styled as bad news",
  await page.$eval("#rivalStrip", el => el.classList.contains("bad")));
ok("the client confirms it SHOWED the news, so it is never told twice",
  (await emits(page, "rival_seen")).length === 1);

await srvEmit(page, "rival_set", null);
await sleep(200);
ok("unpinning hides the strip entirely — no empty-state nag",
  await page.$eval("#rivalStrip", el => el.hidden));

section("6. The comeback: a gift, never a bill");

await srvEmit(page, "profile_data", {
  profile: PROFILE, catalog: { avatars: [], frames: [], bombs: [], arrows: [], backgrounds: [] },
  economy: { chests: {} }, freeAvatars: ["av_ninja"], daily: { streak: 0, completedToday: false },
  quickResponses: [], milestones: [], gauntlet: summary(false),
  comeback: {
    key: "comeback:x:week", days: 9, tier: "week", head: "There you are.",
    line: "A week away. The bomb missed you — take this.",
    chest: "silver", gold: 400, chestInfo: { name: "Silver Chest", icon: "🥈" },
    freeze: { streak: 12, line: "Your 12-day streak is on ice. Finish today's Daily and it picks up right where it left off." },
    fine: "No timer. No catch. It'll still be here whenever you play."
  }
});
await sleep(500);
ok("a returning player is met with a card", await page.$eval("#cbCard", el => !el.hidden));
const cb = await page.$eval("#cbCard", el => el.textContent);
ok("it opens warmly, not with a guilt trip", /There you are/.test(cb));
ok("NOTHING on it mentions losing, missing out, or expiring",
  !/lost|expire|miss(ed|ing) out|don't lose|hurry|last chance/i.test(cb), cb.slice(0, 240));
ok("the gift is concrete", /Silver Chest/.test(cb) && /400/.test(cb));
ok("the streak freeze is OFFERED, not silently applied", /on ice/i.test(cb));
ok("and it says there is no catch", /No timer\. No catch/.test(cb));
await page.click("#cbOk");
await sleep(250);
ok("dismissing it tells the server, so it is shown exactly once",
  (await emits(page, "comeback_seen")).length === 1);
ok("…and the card is gone", await page.$eval("#cbCard", el => el.hidden));

section("7. No sideways scroll on a phone");
ok("the Gauntlet fits a 420px screen",
  await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
  await page.evaluate(() => document.documentElement.scrollWidth + " > " + window.innerWidth));

await ctx.close();

section("8. Reduced motion keeps the game and drops the movement");
{
  const { ctx: c2, page: p2 } = await boot({ reducedMotion: "reduce" });
  await srvEmit(p2, "profile_data", {
    profile: PROFILE, catalog: { avatars: [], frames: [], bombs: [], arrows: [], backgrounds: [] },
    economy: { chests: {} }, freeAvatars: ["av_ninja"], daily: { streak: 0, completedToday: false },
    quickResponses: [], milestones: [], gauntlet: summary(false)
  });
  await p2.evaluate(() => showScreen("daily"));
  await sleep(300);
  await srvEmit(p2, "gauntlet_begin", { state: state(), summary: summary(false) });
  await srvEmit(p2, "gauntlet_graded", {
    ok: true, word: "x", guess: "x", gain: 300, heat: 1.3, floorEnd: true,
    prompt: { floor: 1, pot: 1240, bank: { label: "BANK 1,240", sub: "s" },
              push: { label: "PUSH DEEPER", grows: 1860, sub: "Pot becomes 1,860." } },
    state: state({ depth: 5, pot: 1240, awaitingChoice: true })
  });
  await sleep(400);
  ok("the decision still opens and is still readable under reduced motion",
    await p2.$eval("#gaSheet", el => !el.hidden) &&
    /1,240/.test(await p2.$eval("#gaSheet", el => el.textContent)));
  const anim = await p2.$eval("#gaSheet", el => getComputedStyle(el).transitionDuration);
  ok("…with the springy entrance reduced", parseFloat(anim) <= 0.25, anim);
  const potAnim = await p2.evaluate(() => {
    const el = document.getElementById("gaPotBox");
    el.classList.add("grew");
    return getComputedStyle(el).animationName;
  });
  ok("the pot-grew bounce is suppressed", potAnim === "none", potAnim);
  await c2.close();
}

await browser.close();
srv.kill();
console.log(`\n${pass} passed, ${fail} failed`);
if (fail) { console.log("\nFailures:\n - " + fails.join("\n - ")); process.exit(1); }
