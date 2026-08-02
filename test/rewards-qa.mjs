/* =====================================================================
   REWARD DROPS — visual + behavioural QA against a REAL running server.

   Not a unit test: this drives the actual page in a real browser at desktop
   and phone sizes, on every tab, with and without prefers-reduced-motion, and
   asserts the things a screenshot cannot — that no layout shifts, that the
   focus ring is visible, that the tablist is keyboard-navigable, that the page
   is never blank, and that nothing scrolls horizontally.

   Run it against a server you started yourself:
     RW_PORT=3000 RW_PID=demo_you_000001 node test/rewards-qa.mjs
   Screenshots land in OUT_DIR (default ./.qa-rewards).
   ===================================================================== */
import { chromium } from "playwright";
import { setTimeout as sleep } from "node:timers/promises";
import fs from "node:fs";
import path from "node:path";

/* Prefer whatever Chromium can actually LAUNCH here. On Windows the full
   `chromium.executablePath()` binary is often present but unspawnable, while
   the headless shell that ships alongside it works — and renders identically
   for everything this file measures. Try the shell first, fall back to the
   full browser, and let QA_CHROMIUM override both. */
const EXE = process.env.QA_CHROMIUM || (() => {
  let base = "";
  try { base = chromium.executablePath(); } catch { return undefined; }
  const shell = base.replace(/chromium-(\d+)([\\/])chrome-win64([\\/])chrome\.exe$/,
    "chromium_headless_shell-$1$2chrome-headless-shell-win64$3chrome-headless-shell.exe");
  for (const c of [shell, base]) { if (c && c !== base + "\0" && fs.existsSync(c)) return c; }
  return base;
})();
const BASE = "http://localhost:" + (process.env.RW_PORT || 3000);
const PID = process.env.RW_PID || "demo_you_000001";
const OUT = process.env.OUT_DIR || path.join(process.cwd(), ".qa-rewards");
fs.mkdirSync(OUT, { recursive: true });

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => {
  if (cond) { pass++; console.log("  ✅ " + name); }
  else { fail++; console.log("  ❌ " + name + (extra ? " — " + extra : "")); }
};

const browser = await chromium.launch({
  executablePath: EXE,
  args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--mute-audio"]
});

async function openRewards({ viewport, reducedMotion = "no-preference", label }) {
  const ctx = await browser.newContext({ viewport, reducedMotion });
  await ctx.addInitScript(pid => {
    try {
      localStorage.setItem("spellbomb_pid", pid);
      localStorage.setItem("spellbomb_name", "You");
      localStorage.setItem("spellbomb_tutorial_seen", "1");
      localStorage.setItem("spellbomb_sound_armed", "1");
      localStorage.removeItem("spellbomb_profile_backup");
    } catch {}
  }, PID);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(String(e)));
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
  await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => typeof PROFILE !== "undefined" && !!PROFILE, null, { timeout: 10000 });
  await page.evaluate(() => {
    for (const id of ["tutorialGate", "soundGate", "reconnectOverlay"]) {
      const el = document.getElementById(id);
      if (el) { el.classList.remove("show"); el.style.display = "none"; }
    }
    showScreen("drops");
  });
  // Wait for the SERVER payload rather than a fixed sleep — the whole point is
  // that nothing on this page is client-computed.
  // `Drops` is a top-level const in a classic script — reachable through the
  // scope chain, but never a property of `window`. Probe it with typeof.
  await page.waitForFunction(() => typeof Drops !== "undefined" && !!Drops.data, null, { timeout: 10000 });
  await sleep(500);
  return { ctx, page, errors, label };
}

/* Horizontal overflow is the classic responsive failure and it is invisible in
   a screenshot taken at exactly the right width. Measured, not eyeballed. */
const noHScroll = page => page.evaluate(() =>
  document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);

async function tabTour(page, label) {
  const tabs = ["ready", "daily", "weekly", "ach", "history"];
  const seen = {};
  for (const t of tabs) {
    await page.click(`.rw-tab[data-tab="${t}"]`);
    /* Long enough for the entrance stagger to have finished everywhere — a
       screenshot taken mid-animation shows half the page blank and reads as a
       rendering bug when it is only a frame of a transition. */
    await sleep(1100);
    const info = await page.evaluate(name => {
      const p = document.getElementById("rwpanel-" + name);
      const others = [...document.querySelectorAll(".rw-panel")].filter(x => x.id !== "rwpanel-" + name);
      return {
        visible: !!p && !p.hidden,
        text: (p ? p.innerText : "").replace(/\s+/g, " ").trim().length,
        selected: document.querySelector(`.rw-tab[data-tab="${name}"]`).getAttribute("aria-selected"),
        // A hidden panel must not keep focusable controls — a keyboard user
        // would otherwise tab into an invisible tab's buttons.
        strayFocusables: others.reduce((n, x) => n + x.querySelectorAll("button,a,[tabindex]").length, 0)
      };
    }, t);
    seen[t] = info;
    ok(`${label} · ${t} panel renders content`, info.visible && info.text > 40, `${info.text} chars`);
    ok(`${label} · ${t} aria-selected=true`, info.selected === "true");
    ok(`${label} · ${t} hidden panels hold no focusables`, info.strayFocusables === 0, String(info.strayFocusables));
    ok(`${label} · ${t} no horizontal scroll`, await noHScroll(page));
    await page.screenshot({ path: path.join(OUT, `${label}-${t}.png`), fullPage: true });
  }
  return seen;
}

/* ---------------- desktop ---------------- */
console.log("\n── desktop 1280×900 ──");
{
  const { ctx, page, errors } = await openRewards({ viewport: { width: 1280, height: 900 }, label: "desktop" });

  const rail = await page.evaluate(() => [...document.querySelectorAll("#rwRail .rw-stat")]
    .map(c => c.innerText.replace(/\s+/g, " ").trim()));
  ok("desktop · rail shows all three boards", rail.length === 3, JSON.stringify(rail));
  ok("desktop · rail labels each board", /ALL TIME/i.test(rail[0]) && /TODAY/i.test(rail[1]) && /WEEK/i.test(rail[2]));

  /* NO LAYOUT SHIFT. The rail is measured before and after a re-render; a page
     that resizes when data lands is the single most common "feels broken" bug
     on a screen like this. */
  const before = await page.evaluate(() => document.getElementById("rwRail").getBoundingClientRect().height);
  await page.evaluate(() => Drops.render());
  await sleep(250);
  const after = await page.evaluate(() => document.getElementById("rwRail").getBoundingClientRect().height);
  ok("desktop · rail height stable across re-render", Math.abs(before - after) < 2, `${before} -> ${after}`);

  await tabTour(page, "desktop");

  /* Keyboard: the tablist must be arrow-navigable and show a visible ring. */
  await page.click('.rw-tab[data-tab="ready"]');
  await page.keyboard.press("ArrowRight");
  await sleep(250);
  const kb = await page.evaluate(() => {
    const a = document.activeElement;
    const cs = getComputedStyle(a);
    return {
      tab: a && a.dataset ? a.dataset.tab : null,
      outline: cs.outlineStyle + " " + cs.outlineWidth,
      // roving tabindex: exactly one stop for the whole strip
      stops: [...document.querySelectorAll(".rw-tab")].filter(b => b.tabIndex === 0).length
    };
  });
  ok("desktop · ArrowRight moves to the next tab", kb.tab === "daily", String(kb.tab));
  ok("desktop · focused tab has a visible focus ring", kb.outline !== "none 0px", kb.outline);
  ok("desktop · tablist is one tab stop (roving tabindex)", kb.stops === 1, String(kb.stops));

  ok("desktop · no page errors", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

/* ---------------- phone ---------------- */
console.log("\n── phone 390×844 ──");
{
  const { ctx, page, errors } = await openRewards({ viewport: { width: 390, height: 844 }, label: "phone" });
  ok("phone · no horizontal scroll on open", await noHScroll(page));
  const grid = await page.evaluate(() => {
    const g = document.querySelector(".drop-grid");
    return g ? getComputedStyle(g).gridTemplateColumns.split(" ").length : 0;
  });
  ok("phone · claim cards collapse to one column", grid === 1, String(grid) + " columns");
  const touch = await page.evaluate(() => {
    const small = [...document.querySelectorAll(".rw-tab, .dc-claim, .ach-chip")]
      .map(b => b.getBoundingClientRect().height).filter(h => h > 0 && h < 40);
    return small.length;
  });
  ok("phone · every control is at least 40px tall", touch === 0, touch + " too small");
  await tabTour(page, "phone");
  ok("phone · no page errors", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

/* ---------------- reduced motion ---------------- */
console.log("\n── prefers-reduced-motion: reduce ──");
{
  const { ctx, page, errors } = await openRewards({
    viewport: { width: 1280, height: 900 }, reducedMotion: "reduce", label: "reduced"
  });
  const m = await page.evaluate(() => {
    const card = document.querySelector(".drop-card");
    const sheen = document.querySelector(".ca-sheen");
    return {
      cardAnim: card ? getComputedStyle(card).animationName : "none",
      sheen: sheen ? getComputedStyle(sheen).display : "none",
      // The pointer-tilt rig must not even attach its listeners.
      tilt: card ? getComputedStyle(card).transform : "none"
    };
  });
  ok("reduced · claim cards do not animate in", m.cardAnim === "none", m.cardAnim);
  ok("reduced · the Claim All sheen is removed", m.sheen === "none", m.sheen);
  ok("reduced · cards are not tilted", m.tilt === "none" || m.tilt === "matrix(1, 0, 0, 1, 0, 0)", m.tilt);

  /* The claim moment must still be readable instantly under reduced motion:
     every row revealed at once, nothing waiting on a timer. */
  await page.evaluate(() => Drops.claimAll());
  await page.waitForSelector("#claimTheatre:not([hidden])", { timeout: 8000 });
  await sleep(400);
  const th = await page.evaluate(() => ({
    hiddenRows: document.querySelectorAll("#ctList .ctl-row[data-hide]").length,
    rows: document.querySelectorAll("#ctList .ctl-row").length,
    gold: document.getElementById("ctGold").textContent
  }));
  ok("reduced · claim reveal is instant, no staged rows", th.hiddenRows === 0, th.hiddenRows + " still hidden");
  ok("reduced · claim summary lists every grant", th.rows > 0, String(th.rows));
  await page.screenshot({ path: path.join(OUT, "reduced-claim.png"), fullPage: true });
  ok("reduced · no page errors", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

/* ---------------- the claimed state is real ---------------- */
console.log("\n── after claiming ──");
{
  const { ctx, page, errors } = await openRewards({ viewport: { width: 1280, height: 900 }, label: "after" });
  /* Claiming can CASCADE: a payout that hands over prize cosmetics or chests
     can complete a collection achievement, which mints a fresh grant. That is
     the intended behaviour, so drain the cascade rather than asserting a
     single sweep empties the tab. It must terminate — each round strictly
     reduces what is left to earn — so a round cap catches a real runaway. */
  const state = await page.evaluate(async () => {
    const rounds = [];
    for (let i = 0; i < 6; i++) {
      const n = Drops.data.pending.length;
      rounds.push(n);
      if (!n) break;
      Drops.claimAll();
      await new Promise(r => setTimeout(r, 900));
      Drops.closeTheatre();
      await new Promise(r => setTimeout(r, 200));
    }
    return { rounds, pending: Drops.data.pending.length, history: Drops.data.history.length };
  });
  ok("after · claiming drains to empty (cascades settle)", state.pending === 0,
     "rounds: " + state.rounds.join(" -> ") + ", left " + state.pending);
  ok("after · each cascade round is smaller than the last",
     state.rounds.every((n, i) => i === 0 || n < state.rounds[i - 1]), state.rounds.join(" -> "));
  ok("after · everything claimed is now in History", state.history > 0, String(state.history));
  await page.click('.rw-tab[data-tab="ready"]');
  await sleep(300);
  const empty = await page.evaluate(() => {
    const p = document.getElementById("rwpanel-ready");
    return { text: p.innerText.replace(/\s+/g, " ").trim(), projections: p.querySelectorAll(".proj-card").length };
  });
  ok("after · the empty Ready tab still shows progress, not a blank panel",
     empty.projections >= 2 && empty.text.length > 120, `${empty.projections} projections, ${empty.text.length} chars`);
  await page.screenshot({ path: path.join(OUT, "after-empty-ready.png"), fullPage: true });
  await page.click('.rw-tab[data-tab="history"]');
  await sleep(300);
  await page.screenshot({ path: path.join(OUT, "after-history.png"), fullPage: true });
  ok("after · no page errors", errors.length === 0, errors.slice(0, 2).join(" | "));
  await ctx.close();
}

await browser.close();
console.log(`\n${pass} passed, ${fail} failed`);
console.log("screenshots: " + OUT);
process.exit(fail ? 1 : 0);
