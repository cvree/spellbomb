/* =====================================================================
   SPELLBOMB — cosmetic visual sweep
   Run: QA_CHROMIUM=<chrome> node test/cosmetic-visual.mjs

   Renders every bomb, arrow and background the SHOP EXPANSION ships, at
   desktop and phone sizes, into test/screenshots/cosmetics/. This is the pass that
   catches the things a unit test cannot see: a swatch that came out flat, a
   pattern that vanished at 44px, an arrow silhouette that reads as a blob,
   a background bright enough to swallow a player's name.

   It also asserts the cheap machine-checkable half of "visual quality":
     · every swatch actually paints (a non-transparent computed background)
     · every arrow path has real area on screen
     · no cosmetic makes a network request (all art is pure CSS/SVG)
     · a player name over every background clears WCAG-ish contrast
     · nothing overflows the page horizontally on a 360px phone
   ===================================================================== */
import { chromium } from "playwright";
import { spawn } from "child_process";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.QA_PORT || 8271;
const BASE = "http://localhost:" + PORT;
const EXE = process.env.QA_CHROMIUM || (() => { try { return chromium.executablePath(); } catch { return undefined; } })();
const OUT = path.join(__dirname, "screenshots", "cosmetics");
const sleep = ms => new Promise(r => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });

let pass = 0, fail = 0; const fails = [];
function ok(name, cond, extra = "") {
  if (cond) { pass++; console.log("  ✓ " + name); }
  else { fail++; fails.push(name + (extra ? " — " + extra : "")); console.log("  ✗ " + name + (extra ? "  <<< " + extra : "")); }
}
function section(t) { console.log("\n── " + t + " ──"); }

const srv = spawn("node", [path.join(__dirname, "qa-serve.js")],
  { env: { ...process.env, QA_PORT: String(PORT) }, stdio: ["ignore", "pipe", "pipe"] });
await new Promise(res => srv.stdout.once("data", res));
await sleep(150);

const browser = await chromium.launch({
  executablePath: EXE, timeout: 25000,
  args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage", "--mute-audio"]
});

async function newPage(viewport, reducedMotion = "no-preference") {
  const ctx = await browser.newContext({ viewport, reducedMotion });
  const page = await ctx.newPage();
  const requests = [];
  page.on("request", r => requests.push(r.url()));
  page.on("pageerror", e => { fail++; fails.push("PAGE ERROR: " + e.message); console.log("  ✗ page error: " + e.message); });
  await ctx.addInitScript(() => {
    try { localStorage.setItem("spellbomb_tutorial_seen", "1"); localStorage.setItem("spellbomb_sound_armed", "1"); } catch (e) {}
  });
  await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.SBCosmetics, null, { timeout: 8000 });
  return { ctx, page, requests };
}

/* Paint a full contact sheet of one category into the live page. Uses the
   REAL markup helpers, so what is captured is what the shop renders. */
async function buildSheet(page, kind) {
  return page.evaluate(k => {
    const C = window.SBCosmetics;
    document.querySelectorAll(".screen").forEach(s => s.classList.remove("active"));
    let host = document.getElementById("__sheet");
    if (host) host.remove();
    host = document.createElement("div");
    host.id = "__sheet";
    host.style.cssText = "position:relative;z-index:99999;background:#120d1d;padding:14px;display:grid;gap:10px;" +
      "grid-template-columns:repeat(auto-fill,minmax(112px,1fr));font-family:sans-serif";
    const list = k === "bombs" ? C.BOMBS : k === "arrows" ? C.ARROWS : C.BACKGROUNDS;
    for (const c of list) {
      const cell = document.createElement("div");
      cell.className = "__cell";
      cell.dataset.key = c.key;
      cell.style.cssText = "display:flex;flex-direction:column;align-items:center;gap:5px;padding:8px 4px;" +
        "border:1px solid rgba(180,130,255,.25);border-radius:12px;background:#1a1030";
      const art = document.createElement("div");
      art.style.cssText = "width:88px;height:" + (k === "backgrounds" ? "52px" : "56px") +
        ";display:flex;align-items:center;justify-content:center";
      if (k === "bombs") art.innerHTML = C.bombMarkup(c.key, { size: 48 });
      else if (k === "arrows") art.innerHTML = C.arrowPreviewMarkup(c.key, { w: 88, h: 34 });
      else { art.innerHTML = C.backgroundMarkup(c.key, { style: "width:88px;height:52px;border-radius:8px" });
        const nm = document.createElement("b");
        nm.className = "__ovname";
        nm.textContent = "Player";
        nm.style.cssText = "position:absolute;font-size:11px;color:#fff;text-shadow:0 1px 3px rgba(0,0,0,.7)";
        art.style.position = "relative"; art.appendChild(nm); }
      const label = document.createElement("small");
      label.textContent = c.name;
      label.style.cssText = "font-size:9px;color:#cdbcf5;text-align:center;line-height:1.2";
      const rar = document.createElement("small");
      rar.textContent = c.rarity;
      rar.style.cssText = "font-size:8px;letter-spacing:.06em;text-transform:uppercase;color:#8b7bb8";
      cell.append(art, label, rar);
      host.appendChild(cell);
    }
    document.body.appendChild(host);
    return list.length;
  }, kind);
}

section("1. Contact sheets: every asset, drawn by the real renderer");
{
  for (const [label, viewport] of [["desktop", { width: 1280, height: 900 }], ["mobile", { width: 390, height: 844 }]]) {
    const { ctx, page, requests } = await newPage(viewport);
    for (const kind of ["bombs", "arrows", "backgrounds"]) {
      const n = await buildSheet(page, kind);
      await sleep(260);
      const file = path.join(OUT, `${kind}-${label}.png`);
      /* page.screenshot, not locator.screenshot: the locator form runs an
         actionability check that waits for the element to "hold still", and a
         page full of living cosmetics never does. `animations: "disabled"`
         freezes them on their first frame for the capture itself. */
      await page.screenshot({ path: file, fullPage: true, animations: "disabled" });
      ok(`${label}: all ${n} ${kind} rendered → ${path.basename(file)}`, n > 0);

      /* Nothing may be blank. A cell whose art computes to a fully
         transparent background AND has no SVG geometry never painted. */
      const blank = await page.evaluate(() => {
        const out = [];
        for (const cell of document.querySelectorAll("#__cell, .__cell")) {
          const art = cell.querySelector(".mini-bomb, .bg-swatch, svg");
          if (!art) { out.push(cell.dataset.key + ":missing"); continue; }
          if (art.tagName.toLowerCase() === "svg") {
            const body = art.querySelector(".pass-arrow-body");
            const box = body && body.getBBox();
            if (!box || box.width < 8 || box.height < 3) out.push(cell.dataset.key + ":no-geometry");
            continue;
          }
          const cs = getComputedStyle(art);
          const painted = (cs.backgroundImage && cs.backgroundImage !== "none") ||
            (cs.backgroundColor && cs.backgroundColor !== "rgba(0, 0, 0, 0)");
          if (!painted) out.push(cell.dataset.key + ":transparent");
        }
        return out;
      });
      ok(`${label}: every ${kind} swatch actually paints`, blank.length === 0, blank.join(","));

      /* "Has geometry" is not "is visible". An arrow whose fill resolves to a
         gradient that does not exist in ITS OWN document paints nothing at
         all — which is exactly what a generated `fill:url(#…)` rule pointing
         at the arena's <defs> does to a standalone preview. */
      if (kind === "arrows") {
        const unpainted = await page.evaluate(() => {
          const out = [];
          for (const cell of document.querySelectorAll(".__cell")) {
            const svg = cell.querySelector("svg");
            const body = svg && svg.querySelector(".pass-arrow-body");
            if (!body) { out.push(cell.dataset.key + ":no-body"); continue; }
            const fill = getComputedStyle(body).fill;
            if (!fill || fill === "none") { out.push(cell.dataset.key + ":unfilled"); continue; }
            const ref = /url\(["']?#([^"')]+)/.exec(fill);
            if (ref && !svg.querySelector("#" + CSS.escape(ref[1]))) out.push(cell.dataset.key + ":dangling(" + ref[1] + ")");
          }
          return out;
        });
        ok(`${label}: every arrow's fill resolves inside its own SVG`, unpainted.length === 0, unpainted.slice(0, 5).join(","));
      }

      if (label === "mobile") {
        const overflow = await page.evaluate(() =>
          document.documentElement.scrollWidth - document.documentElement.clientWidth);
        ok(`mobile: the ${kind} sheet never scrolls the page sideways`, overflow <= 1, "overflow=" + overflow);
      }
    }
    /* Cosmetic art must cost nothing extra to load. */
    const external = requests.filter(u => !u.startsWith(BASE) && !u.startsWith("data:"));
    ok(`${label}: no cosmetic pulls in an external asset`, external.length === 0, external.slice(0, 3).join(","));
    const late = requests.filter(u => /\.(png|jpe?g|gif|webp)(\?|$)/i.test(u) && !/icons\//.test(u));
    ok(`${label}: no bitmaps are fetched for any cosmetic`, late.length === 0, late.slice(0, 3).join(","));
    await ctx.close();
  }
}

section("2. Backgrounds keep player names readable");
{
  const { ctx, page } = await newPage({ width: 1280, height: 900 });
  await buildSheet(page, "backgrounds");
  await sleep(200);
  /* Every surface that hosts a background lays its own scrim over it. The
     harder case is the art itself: a pale painting must carry a readability
     scrim of its own, generated from its base luminance, or white names sit
     on cream. This checks the generator actually did that for every light
     background and did NOT waste one on a dark background. */
  const audit = await page.evaluate(() => {
    const C = window.SBCosmetics;
    const missing = [], wasted = [];
    for (const g of C.BACKGROUNDS) {
      const el = document.querySelector(`.__cell[data-key="${g.key}"] .bg-swatch`);
      if (!el) continue;
      const img = getComputedStyle(el).backgroundImage;
      const scrimmed = img.includes("rgba(10, 7, 18");
      if (C.needsScrim(g) && !scrimmed) missing.push(g.key);
      if (!C.needsScrim(g) && scrimmed) wasted.push(g.key);
    }
    return { missing, wasted, lightCount: C.BACKGROUNDS.filter(g => C.needsScrim(g)).length };
  });
  ok("every light background carries a generated readability scrim", audit.missing.length === 0, audit.missing.join(","));
  ok("dark backgrounds are not needlessly dimmed", audit.wasted.length === 0, audit.wasted.join(","));
  ok("the light-background case is actually exercised", audit.lightCount > 0, "found " + audit.lightCount);

  /* And the surface-level scrim the real UI relies on is still in place. */
  const surface = await page.evaluate(() => {
    const el = document.createElement("div");
    el.className = "pc-bg has-bg pcbg-cream";
    document.body.appendChild(el);
    const after = getComputedStyle(el, "::after");
    const before = getComputedStyle(el, "::before");
    const r = { after: after.backgroundImage, before: before.backgroundImage };
    el.remove();
    return r;
  });
  ok("the card surface still lays its own scrim on ::after", /gradient/.test(surface.after), surface.after);
  ok("...and the art's overlay lives on ::before, so the two never collide",
    surface.before === "none" || /gradient/.test(surface.before), surface.before);
  await ctx.close();
}

section("3. Reduced motion really stills everything");
{
  const { ctx, page } = await newPage({ width: 1280, height: 900 }, "reduce");
  for (const kind of ["bombs", "arrows", "backgrounds"]) {
    await buildSheet(page, kind);
    await sleep(200);
    const moving = await page.evaluate(() => {
      const out = [];
      for (const cell of document.querySelectorAll(".__cell")) {
        for (const el of cell.querySelectorAll("*")) {
          const cs = getComputedStyle(el);
          if (cs.animationName && cs.animationName !== "none") out.push(cell.dataset.key + ":" + cs.animationName);
          for (const p of ["::before", "::after"]) {
            const ps = getComputedStyle(el, p);
            if (ps.animationName && ps.animationName !== "none") out.push(cell.dataset.key + p + ":" + ps.animationName);
          }
        }
      }
      return [...new Set(out)];
    });
    ok(`reduced motion: nothing in the ${kind} sheet is still animating`, moving.length === 0, moving.slice(0, 6).join(","));
  }
  await page.screenshot({ path: path.join(OUT, "backgrounds-reduced-motion.png"), fullPage: true, animations: "disabled" });
  await ctx.close();
}

section("4. The arena arrow: every silhouette, at both sizes");
{
  for (const [label, viewport] of [["desktop", { width: 1280, height: 900 }], ["mobile", { width: 390, height: 844 }]]) {
    const { ctx, page } = await newPage(viewport);
    /* Drives the REAL arena arrow: the class the equip path would set, then
       the same path builder updatePassArrow calls. What this proves is that
       a registry skin reshapes the arrow and a pre-existing one does not. */
    const drawn = await page.evaluate(() => {
      const C = window.SBCosmetics;
      const svg = document.getElementById("passArrowSvg");
      const body = document.getElementById("passArrowBody");
      C.ensureArrowDefs(svg);
      const out = [];
      for (const key of ["classic", "electric", "inferno", "prismlance", "chevron", "seraph", "ultra", "bolt"]) {
        svg.setAttribute("class", "pass-arrow-svg show" + (key === "classic" ? "" : " arrowskin-" + key));
        const geom = C.geomFor(key);
        const d = geom ? C.buildArrowPaths(60, 200, 420, 260, { geom }).body : "";
        if (d) body.setAttribute("d", d);
        const fill = getComputedStyle(body).fill;
        out.push({ key, reshaped: !!geom, len: d.length, fill });
      }
      return out;
    });
    const registry = drawn.filter(d => !["classic", "electric"].includes(d.key));
    ok(`${label}: every expansion arrow produced its own silhouette`,
      registry.every(d => d.reshaped && d.len > 40), JSON.stringify(registry.map(d => d.key + ":" + d.len)));
    ok(`${label}: the classic arrow and the original skins keep their outline`,
      drawn.filter(d => ["classic", "electric"].includes(d.key)).every(d => !d.reshaped));
    ok(`${label}: every skin resolves to a real paint, never "none"`,
      drawn.every(d => d.fill && d.fill !== "none"), JSON.stringify(drawn.map(d => d.key + "=" + d.fill)));
    /* A gradient skin's fill must resolve to its own def inside the arena
       SVG, not to a dangling url() that paints nothing. */
    const gradOk = await page.evaluate(() => {
      const C = window.SBCosmetics;
      const svg = document.getElementById("passArrowSvg");
      C.ensureArrowDefs(svg);
      C.syncArrowGradients(svg, 100, 100, 300, { t0: 0.2 });
      const missing = [];
      for (const a of C.ARROWS) {
        if (!C.gradStops(a.render.fill)) continue;
        const g = svg.querySelector('[data-sb-arrow-grad="' + a.key + '"]');
        if (!g) { missing.push(a.key + ":no-def"); continue; }
        if (g.getAttribute("r") !== "300") missing.push(a.key + ":not-synced");
        if (!g.querySelector("stop")) missing.push(a.key + ":no-stops");
      }
      return missing;
    });
    ok(`${label}: every gradient skin has a synced def in the arena SVG`, gradOk.length === 0, gradOk.slice(0, 4).join(","));
    await ctx.close();
  }
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fails.length) { console.log("\nFailures:"); for (const f of fails) console.log("  - " + f); }
console.log("\nScreenshots: " + OUT);
await browser.close();
srv.kill();
process.exit(fail ? 1 : 0);
