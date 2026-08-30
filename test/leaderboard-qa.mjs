// Leaderboard QA suite for the served SpellBomb client (public/index.html,
// public/js/game.js, public/css/style.css). Drives the REAL client through
// Playwright against the stubbed socket in test/qa-serve.js, and asserts the
// thing this screen was rebuilt for: every rank is a control, the board always
// says where YOU are, and none of it is silent or unreachable by keyboard.
//
// Run:  npm run test:lb
//   Requires Playwright + a Chromium build. Point QA_CHROMIUM at a chromium
//   binary, or rely on Playwright's bundled one. Optional: QA_PORT.
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

const EXE = process.env.QA_CHROMIUM || (() => { try { return chromium.executablePath(); } catch { return undefined; } })();
const PORT = process.env.QA_PORT || 8102;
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

/* A board big enough to have a podium, a long tail, and a you-row that is
   nowhere near the top 50 — the three shapes the renderer has to handle. */
const NAMES = ["Ada", "Bea", "Cyd", "Dov", "Eli", "Fen", "Gus", "Hal", "Ivy", "Jax"];
function board(n = 12) {
  return Array.from({ length: n }, (_, i) => ({
    rank: i + 1, name: NAMES[i % NAMES.length] + (i > 9 ? i : ""),
    avatar: "av_wizard", frame: "none", title: "none", badge: "none",
    // The opaque rival handle the server mints per profile. Every ranked row
    // carries one; it is the only thing a client needs in order to pin.
    rid: "rid" + (i + 1),
    lp: 5000 - i * 137, score: 0, wins: 40 - i, gamesPlayed: 60 - i,
    bestStreak: 9 - (i % 7), you: false
  }));
}
const YOU_FAR = { rank: 137, name: "You", avatar: "av_wizard", frame: "none", title: "none",
  badge: "none", lp: 210, wins: 3, gamesPlayed: 19, bestStreak: 2, you: true };

const server = (page, ev, payload) => page.evaluate(([e, p]) => window.__mock.server(e, p), [ev, payload]);

/* Counts what the Web Audio graph actually BUILDS, installed before any of the
   client's scripts run. A screen whose cues silently stopped firing looks
   identical to one whose cues are perfect, in every other kind of test — this
   is the only thing that can tell the difference. */
function countAudioNodes() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  window.__audio = { osc: 0, buf: 0, conv: 0 };
  for (const [fn, key] of [["createOscillator", "osc"], ["createBufferSource", "buf"], ["createConvolver", "conv"]]) {
    const orig = AC.prototype[fn];
    AC.prototype[fn] = function (...a) { window.__audio[key]++; return orig.apply(this, a); };
  }
}
const audio = page => page.evaluate(() => window.__audio || { osc: 0, buf: 0, conv: 0 });

async function openBoard({ rows = board(), you = YOU_FAR, entrants = 1384 } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(String(e)));
  page.on("console", m => { if (m.type() === "error" && !/Failed to load resource|net::ERR|fonts\.g/.test(m.text())) errors.push("console:" + m.text()); });
  await page.addInitScript(countAudioNodes);
  await page.goto(BASE + "/", { waitUntil: "load" });
  await sleep(120);
  await page.evaluate(() => { const b = document.getElementById("tutorSkip"); if (b && document.getElementById("tutorialGate")?.classList.contains("show")) b.click(); });
  // The nav lives in a slide-out sheet; goNav is the same entry point it calls.
  await page.evaluate(() => window.goNav("leaderboard"));
  await sleep(80);
  await server(page, "leaderboard_data", { scope: "alltime", rows, you, entrants, youMissing: null });
  await sleep(200);
  return { ctx, page, errors };
}

// ============================================================
section("1. The board paints, and every rank is a control");
{
  const { ctx, page, errors } = await openBoard();
  ok("no fatal JS errors opening the leaderboard", errors.length === 0, errors.slice(0, 2).join(" | "));
  const podium = await page.$$eval(".lb-podium-slot", els => els.map(e => e.tagName + ":" + e.dataset.rank));
  ok("three podium slots, and all three are buttons", podium.length === 3 && podium.every(p => p.startsWith("BUTTON")), podium.join(","));
  const rows = await page.$$eval("#lbList .lb-row", els => els.map(e => e.tagName));
  ok("ranked rows are buttons too", rows.length > 0 && rows.every(t => t === "BUTTON"), rows.slice(0, 3).join(","));
  const labelled = await page.$$eval("#lbList [data-rank]", els => els.every(e => (e.getAttribute("aria-label") || "").length > 8));
  ok("every rank carries an accessible name", labelled);
  const meta = await page.textContent("#lbMeta");
  ok("the meta bar reports the entrant count and your rank", /1,384/.test(meta) && /#137/.test(meta), meta);
  const jumpHidden = await page.getAttribute("#lbJumpBtn", "hidden");
  ok("Find me is offered when you are on the board", jumpHidden === null);
  const youCard = await page.$$eval('#lbList [data-you="1"]', els => els.length);
  ok("your out-of-top-50 rank still gets its own row", youCard === 1, "found " + youCard);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  ok("the board never scrolls the page sideways", overflow);
  await ctx.close();
}

// ============================================================
section("2. Pressing a rank opens the speller behind it");
{
  const { ctx, page, errors } = await openBoard();
  await page.click('#lbList .lb-row[data-rank="5"]');
  await sleep(160);
  ok("the speller card opens", await page.isVisible("#lbCardSheet"));
  const name = await page.textContent("#lbCardName");
  ok("it is the speller you pressed", /Eli/.test(name), name);
  const facts = await page.$$eval(".lbc-fact", els => els.length);
  ok("their real numbers are on it", facts >= 4, "facts: " + facts);
  const lines = await page.$$eval(".lbc-line", els => els.map(e => e.textContent));
  ok("it says how far they are from the rung above", lines.some(l => /#4/.test(l)), lines.join(" | "));
  ok("…and how they compare to you", lines.some(l => /ahead of you|ahead of them|level/i.test(l)), lines.join(" | "));
  // walk the board from inside the card
  await page.click('.lbc-nav .btn:not([disabled])');
  await sleep(140);
  const walked = await page.textContent("#lbCardName");
  ok("↑/↓ walk the board without going back to the list", walked !== name, walked);
  await page.keyboard.press("Escape");
  await sleep(140);
  ok("Escape closes the card", !(await page.isVisible("#lbCardSheet")));
  ok("…and does not throw the nav sheet open behind it", !(await page.evaluate(() => document.getElementById("navSheet").classList.contains("open"))));
  ok("still no fatal JS errors", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

// ============================================================
section("3. The board is walkable with a keyboard alone");
{
  const { ctx, page, errors } = await openBoard();
  await page.focus('#lbList .lb-row[data-rank="6"]');
  await page.keyboard.press("ArrowDown");
  await sleep(60);
  ok("ArrowDown moves down the board", await page.evaluate(() => document.activeElement?.dataset?.rank) === "7");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  await sleep(60);
  ok("ArrowUp moves back up it", await page.evaluate(() => document.activeElement?.dataset?.rank) === "5");
  await page.keyboard.press("Home");
  await sleep(60);
  // Home lands on rank 1 — which lives in the podium, laid out 2nd-1st-3rd,
  // so this also proves the walk is by RANK and not by DOM order.
  ok("Home lands on #1 even though the podium is laid out 2-1-3",
    await page.evaluate(() => document.activeElement?.dataset?.rank) === "1");
  await page.keyboard.press("Enter");
  await sleep(160);
  ok("Enter on a focused rank opens their card", await page.isVisible("#lbCardSheet"));
  ok("no fatal JS errors", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

// ============================================================
section("4. Find me answers the only question a board exists to answer");
{
  const { ctx, page, errors } = await openBoard();
  await page.click("#lbJumpBtn");
  await sleep(400);
  const found = await page.$$eval(".lb-found", els => els.length);
  ok("your row is lit up", found === 1, "lit: " + found);
  const focused = await page.evaluate(() => document.activeElement?.dataset?.you);
  ok("…and focused, so the keyboard carries on from there", focused === "1");
  ok("no fatal JS errors", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

// ============================================================
section("5. The empty, the unranked and the daily board");
{
  const { ctx, page, errors } = await openBoard({ rows: [], you: null, entrants: 0 });
  const empty = await page.textContent("#lbList");
  ok("an empty board explains itself", /No spellers ranked yet/.test(empty), empty.slice(0, 60));
  ok("Find me is not offered when you are not on the board",
    await page.getAttribute("#lbJumpBtn", "hidden") !== null);

  // …and the server's own reason for your absence is shown, not swallowed
  await server(page, "leaderboard_data", { scope: "alltime", rows: board(4), you: null, entrants: 4,
    youMissing: { code: "no_games", text: "Finish one match and you'll appear here for good." } });
  await sleep(150);
  ok("the server's reason for your absence is printed verbatim",
    /Finish one match/.test(await page.textContent("#lbList")));

  // switch to the daily tab and answer with the daily payload
  await page.click('#lbTabs button[data-lb="daily"]');
  await sleep(80);
  await server(page, "daily_leaderboard_data", {
    date: "2026-08-25", total: 7,
    rows: [1, 2, 3, 4].map(i => ({ rank: i, name: NAMES[i], avatar: "av_wizard", frame: "none",
      title: "none", badge: "none", correct: 8 - i, ms: 12000 + i * 900, streak: i, you: i === 2 })),
    you: { rank: 2, name: NAMES[2], avatar: "av_wizard", frame: "none", title: "none", badge: "none",
      correct: 6, ms: 13800, streak: 2 }
  });
  await sleep(200);
  const dailyStat = await page.textContent("#lbList .lb-podium-slot.place-1 .lb-podium-stat");
  ok("the daily board scores out of today's word count", /\/7/.test(dailyStat), dailyStat);
  await page.click('#lbList [data-rank="4"]');
  await sleep(160);
  const dailyFacts = await page.$$eval(".lbc-fact span", els => els.map(e => e.textContent).join("|"));
  ok("a daily speller card talks about words and speed, not Leader Points",
    /Words right/.test(dailyFacts) && /Solve time/.test(dailyFacts) && !/Leader Points/.test(dailyFacts), dailyFacts);
  ok("no fatal JS errors across three payload shapes", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

// ============================================================
section("6. It still works with one finger on a phone");
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(String(e)));
  await page.goto(BASE + "/", { waitUntil: "load" });
  await sleep(120);
  await page.evaluate(() => { const b = document.getElementById("tutorSkip"); if (b && document.getElementById("tutorialGate")?.classList.contains("show")) b.click(); });
  await page.evaluate(() => window.goNav("leaderboard"));
  await sleep(80);
  await server(page, "leaderboard_data", { scope: "alltime", rows: board(9), you: YOU_FAR, entrants: 900, youMissing: null });
  await sleep(200);
  ok("no page-level horizontal scroll on a 390px phone",
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
    await page.evaluate(() => document.documentElement.scrollWidth + " vs " + window.innerWidth));
  await page.tap('#lbList .lb-row[data-rank="7"]');
  await sleep(180);
  ok("a tap opens the speller card", await page.isVisible("#lbCardSheet"));
  const w = await page.evaluate(() => document.querySelector(".lbc-card").getBoundingClientRect().width);
  ok("the card fits the phone", w <= 390, "card width " + w);
  // The card is nearly full-height on a phone, so tap the veil where a thumb
  // actually reaches it — the corner outside the card, not the dead centre.
  await page.tap("#lbCardVeil", { position: { x: 5, y: 5 } });
  await sleep(160);
  ok("tapping the veil beside the card closes it", !(await page.isVisible("#lbCardSheet")));
  ok("no fatal JS errors on mobile", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

// ============================================================
section("7. It is not silent — and the room is a real room");
{
  const { ctx, page, errors } = await openBoard();
  const opened = await audio(page);
  ok("a convolution reverb was built, not a delay line pretending to be one", opened.conv >= 1, JSON.stringify(opened));
  ok("the open fanfare and the podium actually reached the audio graph", opened.osc >= 8, JSON.stringify(opened));
  ok("…including its noise voices (air, impact, the mallet chiffs)", opened.buf >= 3, JSON.stringify(opened));

  const beforeHover = (await audio(page)).osc;
  await page.hover('#lbList .lb-row[data-rank="7"]');
  await sleep(120);
  ok("hovering a rank plays its note", (await audio(page)).osc > beforeHover);

  const beforeCard = (await audio(page)).osc;
  await page.click('#lbList .lb-row[data-rank="7"]');
  await sleep(160);
  ok("opening a speller card plays its cue", (await audio(page)).osc > beforeCard);

  const beforeClose = (await audio(page)).osc;
  await page.keyboard.press("Escape");
  await sleep(160);
  ok("closing it plays the smaller cue rather than nothing", (await audio(page)).osc > beforeClose);

  const beforeTab = (await audio(page)).osc;
  await page.click('#lbTabs button[data-lb="daily"]');
  await sleep(140);
  ok("the tabs are not silent (the generic click is suppressed for them)", (await audio(page)).osc > beforeTab);
  ok("no fatal JS errors while the whole score plays", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

// ============================================================
section("8. The rivalry lives ON the board");
{
  /* A rival is not a system with a screen of its own — it is one more thing
     the leaderboard says. So all of it has to be true HERE: the strip names
     them, their own row is marked, Find rival jumps to it, and the pin can be
     dropped without going looking for the person you are trying to forget. */
  const { ctx, page, errors } = await openBoard();
  const RIVAL = { rid: "rid4", name: "Dov", lp: 4589, rank: 4, wins: 37,
    gap: "You're 4,379 LP behind Dov.",
    report: { kind: "gained", line: "Dov picked up 300 LP while you were away.", urgent: true } };

  ok("no rival pinned: the strip and the jump are both absent",
    await page.evaluate(() => document.getElementById("rivalStrip").hidden &&
                              document.getElementById("lbRivalBtn").hidden));

  await server(page, "rival_set", RIVAL);
  await sleep(220);

  ok("the strip names them, their rank and their LP",
    await page.evaluate(() => {
      const t = document.getElementById("rivalWho").textContent || "";
      return t.includes("Dov") && t.includes("#4") && t.includes("4,589");
    }), await page.evaluate(() => document.getElementById("rivalWho").textContent));
  ok("…and says what they did while you were gone",
    (await page.textContent("#rivalLine") || "").includes("picked up"));

  ok("their ROW on the board is marked as the rival",
    await page.evaluate(() => {
      const r = document.querySelector('#lbList [data-rank="4"]');
      return !!r && r.classList.contains("rival") && r.dataset.rivalRow === "1" && !!r.querySelector(".lb-pin");
    }));
  ok("…and exactly one row is",
    await page.$$eval('#lbList [data-rival-row="1"]', n => n.length) === 1);
  ok("…and a screen reader is told which one, not just shown a colour",
    (await page.getAttribute('#lbList [data-rank="4"]', "aria-label") || "").includes("your rival"));

  ok("Find rival is offered, by name", 
    await page.evaluate(() => {
      const b = document.getElementById("lbRivalBtn");
      return !b.hidden && (b.textContent || "").includes("Dov");
    }));
  await page.click("#lbRivalBtn");
  await sleep(260);
  ok("…and pressing it lights their row up", 
    await page.evaluate(() => document.querySelector('#lbList [data-rank="4"]').classList.contains("lb-found")));

  // The pin still lives inside a speller card — the moment you want a rival is
  // the moment you are looking at somebody beating you — and it reads as taken.
  await page.click('#lbList .lb-row[data-rank="4"]');
  await sleep(180);
  ok("their speller card offers to UNPIN, not to pin again",
    await page.evaluate(() => {
      const b = document.querySelector("#lbCardBody [data-rival]");
      return !!b && b.dataset.pinned === "1" && /unpin/i.test(b.textContent || "");
    }));
  await page.keyboard.press("Escape");
  await sleep(120);
  ok("a row that is NOT the rival still offers the pin, worded as the game words it",
    await page.evaluate(async () => {
      document.querySelector('#lbList .lb-row[data-rank="6"]').click();
      await new Promise(r => setTimeout(r, 160));
      const b = document.querySelector("#lbCardBody [data-rival]");
      return !!b && b.dataset.pinned === "0" && /make them my rival/i.test(b.textContent || "");
    }));
  await page.keyboard.press("Escape");
  await sleep(120);

  ok("unpinning is one press, from the strip itself",
    await page.evaluate(() => {
      document.getElementById("rivalDrop").click();
      return (window.__mock.lastEmit("rival_unpin") ?? null) !== undefined;
    }));
  await server(page, "rival_set", null);
  await sleep(200);
  ok("…and the board forgets them everywhere at once",
    await page.evaluate(() => document.getElementById("rivalStrip").hidden &&
                              document.getElementById("lbRivalBtn").hidden &&
                              !document.querySelector('#lbList [data-rival-row="1"]')));

  // The daily tab ships `rid` too, so the SAME pin marks the same person on a
  // board that ranks them by a completely different number.
  await server(page, "rival_set", RIVAL);
  await sleep(120);
  await page.click('#lbTabs button[data-lb="daily"]');
  await sleep(120);
  await server(page, "daily_leaderboard_data", {
    date: "2026-01-01", total: 7,
    rows: [
      { rank: 1, name: "Ada", avatar: "av_wizard", frame: "none", title: "none", badge: "none", rid: "rid1", correct: 7, ms: 30000, streak: 4, you: false },
      { rank: 2, name: "Dov", avatar: "av_wizard", frame: "none", title: "none", badge: "none", rid: "rid4", correct: 6, ms: 41000, streak: 2, you: false }
    ],
    you: null
  });
  await sleep(220);
  ok("the same rivalry marks them on the DAILY board, at their daily rank",
    await page.evaluate(() => {
      const r = document.querySelector('#lbList [data-rank="2"]');
      return !!r && r.dataset.rivalRow === "1" && !document.querySelector('#lbList [data-rank="1"][data-rival-row="1"]');
    }));
  ok("no fatal JS errors anywhere in the rivalry", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

await browser.close();
srv.kill();
console.log(`\n${pass} passed, ${fail} failed`);
if (fail) { console.log("\nFailures:\n  - " + fails.join("\n  - ")); process.exit(1); }
