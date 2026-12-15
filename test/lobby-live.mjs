// QA suite for the LOBBY and the LIVE TYPING READOUT (v9.3), driven through the
// real client (public/index.html + game.js + style.css) with a stubbed socket
// (test/qa-serve.js) so every assertion is about what a player actually sees.
//
// Run:  npm run test:lobby
//   Requires Playwright + a Chromium build. Point QA_CHROMIUM at a chromium
//   binary, or rely on Playwright's bundled one. Optional: QA_PORT (default 8098).
//
// Two things are being pinned here, and they are the two things this work is
// FOR — so if either regresses it must fail loudly rather than quietly become
// a static screen again:
//
//   1. THE LOBBY REACTS. The code is dealt out and copyable, the seat meter
//      and the state line track the room, open seats are drawn, every host
//      control explains itself, and a settings change is visible to everybody
//      in the room rather than only to the person who made it.
//   2. THE READOUT MEASURES. WPM moves under your own fingers with no round
//      trip, follows whoever is actually typing, refuses to invent a number it
//      does not have, and goes quiet between rounds.

import { chromium, devices } from "playwright";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

const EXE = process.env.QA_CHROMIUM || (() => { try { return chromium.executablePath(); } catch { return undefined; } })();
const PORT = process.env.QA_PORT || 8098;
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
await new Promise((res) => srv.stdout.once("data", res));
await sleep(150);

const browser = await chromium.launch({
  executablePath: EXE, timeout: 25000,
  args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--no-first-run", "--mute-audio"],
});

async function open(device = { viewport: { width: 1100, height: 900 } }) {
  const ctx = await browser.newContext({ ...device, permissions: ["clipboard-read", "clipboard-write"] });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    const t = m.text();
    if (!/Failed to load resource|net::ERR|status of 40|status of 50|fonts\.g/.test(t)) errors.push("console:" + t);
  });
  await page.goto(BASE + "/", { waitUntil: "load" });
  await sleep(80);
  await page.evaluate(() => {
    document.getElementById("tutorSkip")?.click();
    document.getElementById("soundGate")?.classList.remove("show");
  });
  return { ctx, page, errors };
}
const server = (page, ev, payload) => page.evaluate(([e, p]) => window.__mock.server(e, p), [ev, payload]);
const emits = (page) => page.evaluate(() => window.__mock.emits);

const P = (id, name, extra = {}) => ({
  id, name, avatar: "🧙", color: "#ffb703", hearts: 3, alive: true,
  connected: true, bot: false, wpm: null, acc: null, ...extra,
});
const DEFAULTS = { mode: "bomb", rushRounds: "1", hearts: 3, turnStyle: "passed",
  growth: "normal", startTier: "easy", chaos: "off", category: "normal", ghosts: false, streamerMode: false };
const room = (players, settings = {}, extra = {}) => ({
  code: "WXYZ", hostId: "me1", running: false, round: 1, tier: "Easy", holder: -1,
  roundElapsedMs: 0, roundRunning: false,
  settings: { ...DEFAULTS, ...settings },
  spectatorCount: 0, spectators: [], players, ...extra,
});

// ============================================================
section("1. The room code: dealt out, readable, and copyable");
{
  const { page, errors } = await open();
  await server(page, "joined", { code: "WXYZ", you: "me1", host: true });
  await server(page, "room_update", room([P("me1", "Ada")]));
  await sleep(300);

  const code = await page.evaluate(() => {
    const el = document.getElementById("roomCode");
    const r = el.getBoundingClientRect();
    const audio = document.getElementById("audioControl").getBoundingClientRect();
    const overlaps = !(r.right < audio.left || r.left > audio.right || r.bottom < audio.top || r.top > audio.bottom);
    return { text: el.textContent, tiles: el.querySelectorAll(".rc-ch").length,
      tag: el.tagName, dealt: el.classList.contains("deal"), visible: r.width > 0 && r.height > 0, overlaps };
  });
  ok("the code is painted one tile per character", code.tiles === 4, JSON.stringify(code));
  ok("…and its textContent is still exactly the code", code.text === "WXYZ", code.text);
  ok("…dealt out with an entrance the first time it appears", code.dealt === true);
  /* REGRESSION: the code used to sit in the lobby head, on the same line the
     floating volume control is pinned to — painted underneath it, unreadable,
     and once it became a button, unclickable. */
  ok("the code is not hidden underneath the floating volume control", code.visible && !code.overlaps, JSON.stringify(code));
  ok("the code is a real button, so tapping it can copy", code.tag === "BUTTON");

  await page.click("#roomCode");
  await sleep(120);
  const copied = await page.evaluate(() => ({
    marked: document.getElementById("roomCode").classList.contains("copied"),
    clip: navigator.clipboard ? null : "no-clipboard",
  }));
  ok("tapping the code marks it copied on the control itself", copied.marked === true);

  // The same code arriving again must NOT re-deal — room_update lands several
  // times a second and a lobby with a nervous tic is worse than a static one.
  await page.evaluate(() => document.getElementById("roomCode").classList.remove("deal"));
  await server(page, "room_update", room([P("me1", "Ada")]));
  await sleep(120);
  const redeal = await page.evaluate(() => document.getElementById("roomCode").classList.contains("deal"));
  ok("an unchanged code is not re-dealt on every room update", redeal === false);
  ok("no fatal JS errors", errors.length === 0, errors.slice(0, 2).join(" | "));
  await page.context().close();
}

// ============================================================
section("2. The room's pulse: seats, state, and the seats nobody is in yet");
{
  const { page, errors } = await open();
  await server(page, "joined", { code: "WXYZ", you: "me1", host: true });
  await server(page, "room_update", room([P("me1", "Ada")]));
  await sleep(250);

  let ui = await page.evaluate(() => ({
    n: document.getElementById("lobbySeatN").textContent,
    pips: document.querySelectorAll("#lobbySeatTrack .lp-pip").length,
    lit: document.querySelectorAll("#lobbySeatTrack .lp-pip.on").length,
    state: document.getElementById("lobbyStateLine").textContent,
    seats: document.querySelectorAll("#lobbyList .empty-seat").length,
    people: document.querySelectorAll("#lobbyList .lobby-item:not(.empty-seat)").length,
    startNote: document.getElementById("startNote").textContent,
  }));
  ok("the seat meter draws all eight seats", ui.pips === 8, JSON.stringify(ui));
  ok("…with one lit per player", ui.lit === 1 && ui.n === "1", JSON.stringify(ui));
  ok("a one-player room says what it is waiting for", /bot|code/i.test(ui.state), ui.state);
  ok("the roster shows open seats beside the one person in it", ui.seats === 3 && ui.people === 1, JSON.stringify(ui));
  ok("the start bar explains the two-speller minimum", /two spellers/i.test(ui.startNote), ui.startNote);

  await server(page, "room_update", room([P("me1", "Ada"), P("p2", "Bea"), P("p3", "Cy")]));
  await sleep(200);
  ui = await page.evaluate(() => ({
    lit: document.querySelectorAll("#lobbySeatTrack .lp-pip.on").length,
    ready: document.getElementById("lobbyPulse").classList.contains("ready"),
    state: document.getElementById("lobbyStateLine").textContent,
    armed: document.getElementById("startBtn").classList.contains("armed"),
    startNote: document.getElementById("startNote").textContent,
  }));
  ok("the meter fills as people arrive", ui.lit === 3, JSON.stringify(ui));
  ok("a startable room says so, and the button lights up", ui.ready && ui.armed, JSON.stringify(ui));
  ok("…and the state line counts the room", /3 spellers/i.test(ui.state), ui.state);
  ok("the start bar now promises the first word", /first word/i.test(ui.startNote), ui.startNote);

  // A full room, and a running one.
  const eight = Array.from({ length: 8 }, (_, i) => P("p" + i, "P" + i));
  eight[0].id = "me1";
  await server(page, "room_update", room(eight));
  await sleep(200);
  ui = await page.evaluate(() => ({
    full: document.getElementById("lobbyPulse").classList.contains("full"),
    seats: document.querySelectorAll("#lobbyList .empty-seat").length,
    state: document.getElementById("lobbyStateLine").textContent,
  }));
  ok("a full room says it is full and draws no open seats", ui.full && ui.seats === 0, JSON.stringify(ui));
  ok("…in the room's own words", /room full/i.test(ui.state), ui.state);
  ok("no fatal JS errors", errors.length === 0, errors.slice(0, 2).join(" | "));
  await page.context().close();
}

// ============================================================
section("3. Host settings explain themselves — and announce themselves");
{
  const { page, errors } = await open();
  await server(page, "joined", { code: "WXYZ", you: "me1", host: true });
  await server(page, "room_update", room([P("me1", "Ada"), P("p2", "Bea")]));
  await sleep(250);
  /* The host controls live in a sheet now, not in a second lobby column, so
     everything below has to open it first — and the fact that it opens at all
     is itself the first assertion. */
  await page.click("#openSettingsBtn");
  await sleep(200);
  ok("one button opens the host controls", await page.evaluate(() =>
    !document.getElementById("settingsSheet").hidden), "settings sheet did not open");

  let ui = await page.evaluate(() => ({
    blurbs: document.querySelectorAll("#settingsPanel .setting-blurb").length,
    rows: document.querySelectorAll("#settingsPanel .setting[data-k]").length,
    growth: document.querySelector('.setting[data-k="growth"] .setting-blurb')?.textContent || "",
    chips: [...document.querySelectorAll("#matchTicket .mt-chip")].map((c) => c.textContent.trim()),
    vibe: document.querySelector("#matchTicket .mt-vibe")?.textContent || "",
    labelWidth: document.querySelector('.setting[data-k="category"] .s-text')?.getBoundingClientRect().width || 0,
  }));
  ok("every host control carries a sentence about what it does", ui.blurbs >= ui.rows - 1, JSON.stringify({ b: ui.blurbs, r: ui.rows }));
  ok("…in the room's own language, not the setting's name", /party/i.test(ui.growth), ui.growth);
  ok("the ticket writes the match out in plain English", ui.chips.length >= 5, JSON.stringify(ui.chips));
  ok("…including hearts and the starting level", ui.chips.some((c) => /3 hearts/.test(c)) && ui.chips.some((c) => /starts Easy/i.test(c)), JSON.stringify(ui.chips));
  ok("…and says something opinionated about it", ui.vibe.length > 8, ui.vibe);
  /* REGRESSION: the seventeen-button word-category picker used to win the row
     outright, resolving the label's flex basis to a width of zero and painting
     the control straight over the top of it. */
  ok("a wide control never squeezes its own label to nothing", ui.labelWidth > 60, String(ui.labelWidth));

  // Changing a setting must reach the whole room — the flash and the ticket.
  await server(page, "room_update", room([P("me1", "Ada"), P("p2", "Bea")], { growth: "evil", hearts: 1 }));
  await sleep(150);
  ui = await page.evaluate(() => ({
    flashed: [...document.querySelectorAll("#settingsPanel .setting.just-changed")].map((r) => r.dataset.k),
    bumped: document.getElementById("matchTicket").classList.contains("bumped"),
    vibe: document.querySelector("#matchTicket .mt-vibe")?.textContent || "",
    growth: document.querySelector('.setting[data-k="growth"] .setting-blurb')?.textContent || "",
  }));
  ok("the rows that moved are flashed", ui.flashed.includes("growth") && ui.flashed.includes("hearts"), JSON.stringify(ui.flashed));
  ok("…and the ticket reacts with them", ui.bumped === true);
  ok("the blurb is rewritten for the new value", /mercy/i.test(ui.growth), ui.growth);
  ok("…and so is the verdict on the match", /one mistake/i.test(ui.vibe), ui.vibe);

  // An unchanged payload must flash nothing: room_update arrives constantly.
  await page.evaluate(() => document.querySelectorAll(".just-changed").forEach((r) => r.classList.remove("just-changed")));
  await server(page, "room_update", room([P("me1", "Ada"), P("p2", "Bea")], { growth: "evil", hearts: 1 }));
  await sleep(150);
  const quiet = await page.evaluate(() => document.querySelectorAll("#settingsPanel .setting.just-changed").length);
  ok("an unchanged settings payload flashes nothing", quiet === 0, String(quiet));

  // Switching mode swaps the rules, the tag and the whole panel.
  await server(page, "room_update", room([P("me1", "Ada"), P("p2", "Bea")], { mode: "rush", rushRounds: "3" }));
  await sleep(200);
  ui = await page.evaluate(() => ({
    tag: document.getElementById("lobbyModeTag").textContent,
    rulesGone: !document.querySelector(".lobby-rules, .rule-chip"),
    chips: [...document.querySelectorAll("#matchTicket .mt-chip")].map((c) => c.textContent.trim()),
    hasHearts: !!document.querySelector('.setting[data-k="hearts"]'),
    note: document.getElementById("startNote").textContent,
  }));
  ok("the mode tag follows the host's pick", /rush/i.test(ui.tag), ui.tag);
  ok("the lobby ships no how-to-play chips in either mode", ui.rulesGone);
  ok("the ticket describes a Word Rush match", ui.chips.some((c) => /Best of 3/i.test(c)), JSON.stringify(ui.chips));
  ok("hearts (which Word Rush does not have) leave the panel", ui.hasHearts === false);
  ok("the start bar promises the honeycomb, not a word", /honeycomb/i.test(ui.note), ui.note);
  ok("no fatal JS errors", errors.length === 0, errors.slice(0, 2).join(" | "));
  await page.context().close();
}

// ============================================================
section("4. A non-host is told what the host just did");
{
  const { page, errors } = await open();
  await server(page, "joined", { code: "WXYZ", you: "p2", host: false });
  await server(page, "room_update", room([P("me1", "Ada"), P("p2", "Bea")]));
  await sleep(250);
  const guest = await page.evaluate(() => ({
    startShown: getComputedStyle(document.getElementById("startBtn")).display !== "none",
    note: document.getElementById("startNote").textContent,
    disabled: [...document.querySelectorAll("#settingsPanel .seg button")].every((b) => b.disabled),
    ticket: [...document.querySelectorAll("#matchTicket .mt-chip")].length,
  }));
  ok("a guest gets no start button", guest.startShown === false);
  ok("…and is told why", /only the host/i.test(guest.note), guest.note);
  ok("…and cannot touch the controls", guest.disabled === true);
  ok("…but reads the same ticket the host is building", guest.ticket >= 5, String(guest.ticket));

  await server(page, "room_update", room([P("me1", "Ada"), P("p2", "Bea")], { startTier: "evil" }));
  await sleep(200);
  const told = await page.evaluate(() => document.getElementById("toast").textContent);
  ok("a settings change is announced to the room, in words", /host set/i.test(told) && /evil/i.test(told), told);
  ok("no fatal JS errors", errors.length === 0, errors.slice(0, 2).join(" | "));
  await page.context().close();
}

// ============================================================
section("5. Start is a launch, and it emits exactly one start_game");
{
  const { page, errors } = await open();
  await server(page, "joined", { code: "WXYZ", you: "me1", host: true });
  await server(page, "room_update", room([P("me1", "Ada"), P("p2", "Bea")]));
  await sleep(250);
  await page.click("#startBtn");
  await sleep(80);
  const state = await page.evaluate(() => ({
    launching: document.getElementById("startBtn").classList.contains("launching"),
    screen: document.getElementById("screen-lobby").classList.contains("launching"),
  }));
  ok("pressing start commits visibly on the pressing device", state.launching && state.screen, JSON.stringify(state));
  const started = (await emits(page)).filter((e) => e.ev === "start_game");
  ok("…and emits exactly one start_game", started.length === 1, String(started.length));
  // The class must clear itself even when the server refuses to start.
  await sleep(1700);
  const cleared = await page.evaluate(() => document.getElementById("startBtn").classList.contains("launching"));
  ok("a refused start never strands the button in a launching state", cleared === false);
  ok("no fatal JS errors", errors.length === 0, errors.slice(0, 2).join(" | "));
  await page.context().close();
}

// ============================================================
section("6. The typing readout: your own speed, measured here");
{
  const { page, errors } = await open();
  await server(page, "joined", { code: "WXYZ", you: "me1", host: true });
  const players = [P("me1", "Ada", { wpm: null, acc: null }), P("p2", "Bea", { wpm: 58, acc: 80 })];
  await server(page, "room_update", room(players, {}, { running: true, holder: "me1", roundRunning: true }));
  await sleep(150);
  await page.evaluate(() => document.getElementById("soundGateSkip")?.click());
  await sleep(150);

  let m = await page.evaluate(() => ({
    on: document.getElementById("typeMeter").classList.contains("on"),
    wpm: document.getElementById("tmWpm").textContent,
    acc: document.getElementById("tmAcc").textContent,
  }));
  ok("the readout appears once a match is live", m.on === true, JSON.stringify(m));
  ok("…and refuses to invent numbers it does not have", m.wpm === "—" && m.acc === "—", JSON.stringify(m));

  await server(page, "turn_start", { playerId: "me1", name: "Ada", wordLength: 7, tier: "Medium", round: 2, turnTime: 8 });
  await server(page, "typing_open", { deadline: Date.now() + 8000, playerId: "me1", everyone: false, now: Date.now() });
  await sleep(60);
  // Type it out over real time, the way fingers do — the speed has to come out
  // of the elapsed time, not out of a constant.
  for (const t of ["q", "qu", "qua", "quar", "quart", "quartz"]) {
    await page.evaluate((v) => {
      const i = document.getElementById("answerInput");
      i.value = v; i.dispatchEvent(new Event("input", { bubbles: true }));
    }, t);
    await sleep(90);
  }
  m = await page.evaluate(() => ({
    who: document.getElementById("tmWho").textContent,
    wpm: document.getElementById("tmWpm").textContent,
    live: document.getElementById("typeMeter").classList.contains("live"),
    mine: document.getElementById("typeMeter").classList.contains("mine"),
    spark: document.getElementById("tmSparkFill").style.width,
  }));
  const n = Number(m.wpm);
  ok("your own speed is measured in the browser, with no round trip", Number.isFinite(n) && n > 0, JSON.stringify(m));
  ok("…and is a plausible human number, not a burst artefact", n > 5 && n < 400, m.wpm);
  ok("the readout says it is about you", m.who === "you" && m.mine === true, JSON.stringify(m));
  ok("…and brightens while letters are landing", m.live === true);
  ok("the speed bar tracks it", /%/.test(m.spark) && parseFloat(m.spark) > 0, m.spark);

  // A correct word settles into one flourish, and the meter goes quiet.
  await server(page, "turn_result", { type: "correct", playerId: "me1", msLeft: 3000 });
  await sleep(120);
  const popped = await page.evaluate(() => ({
    pops: document.querySelectorAll("#typeMeter .tm-pop").length,
    text: document.querySelector("#typeMeter .tm-pop")?.textContent || "",
  }));
  ok("a correctly spelled word floats its own speed, once", popped.pops === 1, JSON.stringify(popped));
  ok("…as a wpm figure", /wpm/.test(popped.text), popped.text);

  await server(page, "typing_close", {});
  await sleep(120);
  const quiet = await page.evaluate(() => ({
    live: document.getElementById("typeMeter").classList.contains("live"),
    on: document.getElementById("typeMeter").classList.contains("on"),
  }));
  ok("between rounds the readout goes quiet but stays put", quiet.live === false && quiet.on === true, JSON.stringify(quiet));
  ok("no fatal JS errors", errors.length === 0, errors.slice(0, 2).join(" | "));
  await page.context().close();
}

// ============================================================
section("7. The readout follows whoever is actually typing");
{
  const { page, errors } = await open();
  await server(page, "joined", { code: "WXYZ", you: "me1", host: true });
  const players = [P("me1", "Ada", { wpm: 74, acc: 92 }), P("p2", "Bea", { wpm: 58, acc: 80 })];
  await server(page, "room_update", room(players, {}, { running: true, holder: "p2", roundRunning: true }));
  await sleep(150);
  await page.evaluate(() => document.getElementById("soundGateSkip")?.click());
  await server(page, "turn_start", { playerId: "p2", name: "Bea", wordLength: 7, tier: "Medium", round: 2, turnTime: 8 });
  await server(page, "typing_open", { deadline: Date.now() + 8000, playerId: "p2", everyone: false, now: Date.now() });
  await sleep(80);

  let m = await page.evaluate(() => ({
    who: document.getElementById("tmWho").textContent,
    wpm: document.getElementById("tmWpm").textContent,
    acc: document.getElementById("tmAcc").textContent,
    mine: document.getElementById("typeMeter").classList.contains("mine"),
  }));
  ok("with the bomb elsewhere the readout names that player", m.who === "Bea" && m.mine === false, JSON.stringify(m));
  ok("…and shows the server's own match figures for them", m.wpm === "58" && m.acc === "80%", JSON.stringify(m));

  for (const t of ["q", "qu", "qua", "quar", "quart"]) {
    await server(page, "typing_preview", { playerId: "p2", name: "Bea", text: t });
    await sleep(90);
  }
  m = await page.evaluate(() => ({
    wpm: Number(document.getElementById("tmWpm").textContent),
    live: document.getElementById("typeMeter").classList.contains("live"),
  }));
  ok("their keystrokes drive a live estimate off the room's own previews", m.live === true && m.wpm > 0, JSON.stringify(m));

  // Each card carries its own speed; a player with none shows nothing.
  const cards = await page.evaluate(() => [...document.querySelectorAll(".pcard")].map((c) => ({
    id: c.dataset.playerId, text: c.querySelector('[data-role="wpm"]').textContent,
    shown: c.querySelector('[data-role="wpm"]').classList.contains("has"),
  })));
  ok("every player's card carries their own speed", cards.every((c) => c.shown && /\d/.test(c.text)), JSON.stringify(cards));

  await server(page, "room_update", room([P("me1", "Ada"), P("p2", "Bea")], {}, { running: true, holder: "p2", roundRunning: true }));
  await sleep(120);
  const blank = await page.evaluate(() => [...document.querySelectorAll(".pcard [data-role=\"wpm\"]")].map((e) => e.classList.contains("has")));
  ok("…and shows nothing at all for a player it has not measured yet", blank.every((h) => h === false), JSON.stringify(blank));
  ok("no fatal JS errors", errors.length === 0, errors.slice(0, 2).join(" | "));
  await page.context().close();
}

// ============================================================
section("8. Nothing about the lobby overflows a 360px phone");
{
  const { page, errors } = await open({ ...devices["iPhone 13"], viewport: { width: 360, height: 740 } });
  await server(page, "joined", { code: "WXYZ", you: "me1", host: true });
  await server(page, "room_update", room([P("me1", "Ada"), P("p2", "Bea")], { category: "pokemon" }));
  await sleep(350);
  const fit = await page.evaluate(() => {
    const w = document.documentElement.clientWidth;
    const wide = [...document.querySelectorAll("#screen-lobby *")]
      .filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && (r.right > w + 1 || r.left < -1); })
      .map((el) => el.className || el.id).slice(0, 5);
    return { scrollW: document.documentElement.scrollWidth, w, wide };
  });
  ok("the lobby does not scroll sideways at 360px", fit.scrollW <= fit.w + 1, JSON.stringify(fit));
  ok("…and nothing on it hangs off the edge", fit.wide.length === 0, JSON.stringify(fit.wide));
  ok("no fatal JS errors", errors.length === 0, errors.slice(0, 2).join(" | "));
  await page.context().close();
}

// ============================================================
section("9. Opening a room commits, and always releases");
{
  const { page, errors } = await open();
  await page.fill("#nameInput", "Ada");
  await page.click("#createBtn");
  await sleep(80);
  let btn = await page.evaluate(() => ({
    working: document.getElementById("createBtn").classList.contains("working"),
    disabled: document.getElementById("createBtn").disabled,
    label: document.getElementById("createBtn").textContent,
  }));
  ok("Create commits for the round trip instead of looking untouched", btn.working && btn.disabled, JSON.stringify(btn));
  ok("…and says what it is doing", /opening a room/i.test(btn.label), btn.label);
  /* One tap must stay one room: a button that looks broken gets pressed
     again, and the second press used to emit a second create_room. */
  await page.evaluate(() => document.getElementById("createBtn").click());
  await sleep(60);
  const creates = (await emits(page)).filter((e) => e.ev === "create_room");
  ok("a second press while it is working emits nothing", creates.length === 1, String(creates.length));

  await server(page, "joined", { code: "WXYZ", you: "me1", host: true });
  await sleep(80);
  btn = await page.evaluate(() => ({
    working: document.getElementById("createBtn").classList.contains("working"),
    disabled: document.getElementById("createBtn").disabled,
    label: document.getElementById("createBtn").textContent,
  }));
  ok("the room opening releases the button and restores its label", !btn.working && !btn.disabled && /create room/i.test(btn.label), JSON.stringify(btn));

  // …and so does a refusal, which is the case that would otherwise strand it.
  await page.evaluate(() => { showScreen("home"); document.getElementById("codeInput").value = "ZZZZ"; });
  await page.click("#joinBtn");
  await sleep(60);
  ok("Join commits the same way", await page.evaluate(() => document.getElementById("joinBtn").classList.contains("working")));
  await server(page, "error_msg", "No room with that code.");
  await sleep(80);
  ok("a refused join releases the button rather than stranding it",
    await page.evaluate(() => !document.getElementById("joinBtn").classList.contains("working") && !document.getElementById("joinBtn").disabled));
  ok("no fatal JS errors", errors.length === 0, errors.slice(0, 2).join(" | "));
  await page.context().close();
}

// ============================================================
await browser.close();
srv.kill();
console.log("\n" + "=".repeat(48));
console.log(`RESULT: ${pass} passed, ${fail} failed`);
if (fail) { console.log("\nFailures:"); fails.forEach((f) => console.log("  - " + f)); }
process.exit(fail ? 1 : 0);
