"use strict";
/* =====================================================================
   SPELLBOMB — living-background status/retry regression tests
   Run: node test/living-background.test.js

   Loads the REAL public/js/fx.js in a jsdom window (with lightweight
   stubs for GSAP, THREE and VANTA.FOG standing in for the vendored
   libraries) and exercises FXE's actual status/retry API. This exists
   because the Settings toggle alone can't tell a player WHY the fog isn't
   visible — "on" and "paused by reduced motion" used to look identical.
   ===================================================================== */
const { JSDOM } = require("jsdom");
const assert = require("assert");
const fs = require("fs");
const path = require("path");

let passed = 0, failed = 0;
const pending = [];
function t(name, fn) {
  pending.push(async () => {
    try { await fn(); console.log("  ✅ " + name); passed++; }
    catch (e) { console.log("  ❌ " + name + "\n     " + (e && e.stack ? e.stack.split("\n").slice(0, 3).join("\n     ") : e)); failed++; }
  });
}
async function runAll() { for (const fn of pending) await fn(); }
function section(title) { pending.push(async () => console.log("\n— " + title + " —")); }

const FX_JS = fs.readFileSync(path.join(__dirname, "..", "public", "js", "fx.js"), "utf8");

/* Builds a fresh window with fx.js loaded for real. `reduced` controls what
   matchMedia("(prefers-reduced-motion: reduce)") reports; `failVanta` makes
   the stub VANTA.FOG throw, simulating a real init failure (e.g. no WebGL). */
function makeFxWindow({ reduced = false, failVanta = false, savedPref = null } = {}) {
  const dom = new JSDOM(`<!doctype html><html><body><div id="fxBackdrop"></div></body></html>`, {
    runScripts: "dangerously", pretendToBeVisual: true, url: "https://example.test/"
  });
  const w = dom.window;
  if (savedPref !== null) w.localStorage.setItem("spellbomb_fancy_bg", savedPref);

  // matchMedia stub with a live-updatable "reduced" flag and change-listener support,
  // so tests can flip the OS preference mid-session exactly like a real browser would.
  w.eval(`
    window.__reduced = ${JSON.stringify(reduced)};
    window.matchMedia = function(q){
      const mql = {
        get matches(){ return q.includes("reduced-motion") ? window.__reduced : false; },
        media: q, _listeners: [],
        addEventListener(ev, fn){ if(ev==="change") this._listeners.push(fn); },
        removeEventListener(ev, fn){ this._listeners = this._listeners.filter(f=>f!==fn); }
      };
      window.__mqls = window.__mqls || [];
      window.__mqls.push(mql);
      return mql;
    };
    window.__flipReducedMotion = function(v){
      window.__reduced = v;
      (window.__mqls||[]).forEach(m => m._listeners.forEach(fn => fn()));
    };
  `);

  // Minimal GSAP stub — just enough surface for fx.js's ticker/tween calls used
  // during init; the living-background logic itself never touches gsap directly.
  w.gsap = { ticker: { add(){}, lagSmoothing(){} }, set(){}, to(){}, fromTo(){}, killTweensOf(){}, timeline(){ return { to(){ return this; } }; } };
  w.Lenis = undefined; // not under test here

  // Stand-ins for the vendored /vendor/three.min.js and /vendor/vanta.fog.min.js —
  // fx.js's loadScript() appends a <script src="/vendor/..."> tag; jsdom has no
  // network, so intercept script insertion and synthesize the load instead.
  w.__scriptLoads = [];
  const origCreateElement = w.document.createElement.bind(w.document);
  w.document.createElement = (tag) => {
    const el = origCreateElement(tag);
    if (tag === "script") {
      let _src = "";
      Object.defineProperty(el, "src", {
        get() { return _src; },
        set(v) {
          _src = v;
          w.__scriptLoads.push(v);
          setTimeout(() => {
            if (v.includes("three.min.js")) { w.THREE = { fakeThree: true }; el.onload && el.onload(); }
            else if (v.includes("vanta.fog.min.js")) {
              w.VANTA = { FOG(opts) {
                if (failVanta) throw new Error("simulated WebGL init failure");
                const canvas = w.document.createElement("canvas");
                opts.el.appendChild(canvas);
                return { setOptions(){}, destroy(){ canvas.remove(); } };
              } };
              el.onload && el.onload();
            } else { el.onerror && el.onerror(); }
          }, 0);
        }
      });
    }
    return el;
  };

  w.eval(FX_JS);
  return { dom, w };
}
async function tick(w, ms = 30) { await new Promise(r => w.setTimeout(r, ms)); }
/* jsdom has no requestIdleCallback, so fx.js's real init() falls back to
   `setTimeout(bootVanta, 900)` for the automatic (page-load) boot path —
   polling for "attempted" is both correct and faster than a blind sleep for
   whichever path (automatic or an explicit setBackdrop/retryBackdrop call)
   a given test is exercising. */
async function waitForAttempt(w, timeoutMs = 1500) {
  const t0 = Date.now();
  while (!w.FXE.getStatus().attempted && Date.now() - t0 < timeoutMs) await tick(w, 20);
  await tick(w, 20); // let the resolved script-load promise chain settle fully
}

section("living background: status classification");

t("player-disabled: saved=off reports as such even with motion allowed", async () => {
  const { w } = makeFxWindow({ reduced: false, savedPref: "off" });
  const s = w.FXE.getStatus();
  assert.strictEqual(s.saved, false);
  assert.strictEqual(s.reducedMotion, false);
});

t("reduced-motion: saved=on but the browser/OS reports reduced motion — paused, not 'failed'", async () => {
  const { w } = makeFxWindow({ reduced: true, savedPref: "on" });
  const s = w.FXE.getStatus();
  assert.strictEqual(s.saved, true);
  assert.strictEqual(s.reducedMotion, true);
  assert.strictEqual(s.live, false, "must not be running while motion is reduced");
});

t("running: saved=on, motion allowed — boots to a live canvas", async () => {
  const { w } = makeFxWindow({ reduced: false, savedPref: "on" });
  await waitForAttempt(w);
  const s = w.FXE.getStatus();
  assert.strictEqual(s.attempted, true);
  assert.strictEqual(s.live, true);
  assert.ok(w.document.querySelector("#fxBackdrop canvas"), "a real canvas exists");
  assert.ok(w.document.getElementById("fxBackdrop").classList.contains("live"));
});

t("failed: saved=on, motion allowed, but VANTA.FOG throws — reports failed, not stuck loading", async () => {
  const { w } = makeFxWindow({ reduced: false, savedPref: "on", failVanta: true });
  await waitForAttempt(w);
  const s = w.FXE.getStatus();
  assert.strictEqual(s.live, false);
  assert.strictEqual(s.attempted, true);
  assert.strictEqual(s.loading, false);
  assert.ok(s.error && /simulated WebGL init failure/.test(s.error), "the actual failure reason is surfaced, not swallowed");
});

section("living background: toggle on/off");

t("turning the setting off destroys the running background", async () => {
  const { w } = makeFxWindow({ reduced: false, savedPref: "on" });
  await waitForAttempt(w);
  assert.strictEqual(w.FXE.getStatus().live, true);
  w.FXE.setBackdrop(false);
  const s = w.FXE.getStatus();
  assert.strictEqual(s.live, false);
  assert.strictEqual(s.saved, false);
  assert.strictEqual(w.document.getElementById("fxBackdrop").classList.contains("live"), false);
  assert.strictEqual(w.document.querySelector("#fxBackdrop canvas"), null, "the canvas is actually removed, not just hidden");
});

t("turning it back on recreates the canvas (only one — no duplicates)", async () => {
  const { w } = makeFxWindow({ reduced: false, savedPref: "off" });
  w.FXE.setBackdrop(true);
  await waitForAttempt(w);
  const s = w.FXE.getStatus();
  assert.strictEqual(s.live, true);
  assert.strictEqual(w.document.querySelectorAll("#fxBackdrop canvas").length, 1);
});

section("living background: retry");

t("retry after a failure recovers without a page reload and without duplicate canvases", async () => {
  const { w } = makeFxWindow({ reduced: false, savedPref: "on", failVanta: true });
  await waitForAttempt(w);
  assert.strictEqual(w.FXE.getStatus().live, false, "fails on the first attempt (simulated GPU/driver hiccup)");
  assert.ok(w.VANTA && w.VANTA.FOG, "the vendor script itself loaded fine — only init failed");
  // Swap in a working FOG implementation, exactly like a transient failure
  // clearing up. Retry re-runs the SAME init path bootVanta always uses —
  // no separate code path, no page reload, no reconnect.
  w.VANTA.FOG = (opts) => {
    const canvas = w.document.createElement("canvas");
    opts.el.appendChild(canvas);
    return { setOptions(){}, destroy(){ canvas.remove(); } };
  };
  await w.FXE.retryBackdrop();
  const s = w.FXE.getStatus();
  assert.strictEqual(s.live, true, "retry recovered once the failure condition cleared");
  assert.strictEqual(w.document.querySelectorAll("#fxBackdrop canvas").length, 1, "exactly one canvas — no stacked duplicates from the failed attempt");
});

t("retry does not override an active reduced-motion preference", async () => {
  const { w } = makeFxWindow({ reduced: true, savedPref: "on" });
  await tick(w, 30);
  assert.strictEqual(w.FXE.getStatus().live, false);
  const result = await w.FXE.retryBackdrop();
  assert.strictEqual(result.live, false, "retry must not force the background on while motion is reduced");
  assert.strictEqual(result.reducedMotion, true);
});

section("living background: reduced motion changes live, mid-session");

t("motion becoming reduced while running immediately pauses it (respecting the preference, not overriding it)", async () => {
  const { w } = makeFxWindow({ reduced: false, savedPref: "on" });
  await waitForAttempt(w);
  assert.strictEqual(w.FXE.getStatus().live, true);
  w.__flipReducedMotion(true);
  const s = w.FXE.getStatus();
  assert.strictEqual(s.reducedMotion, true);
  assert.strictEqual(s.live, false, "the fog stops as soon as reduced motion is detected");
  assert.strictEqual(w.document.getElementById("fxBackdrop").classList.contains("live"), false);
});

t("motion becoming allowed again does NOT auto-resume the background — it waits for Retry", async () => {
  const { w } = makeFxWindow({ reduced: true, savedPref: "on" });
  await tick(w, 30);
  assert.strictEqual(w.FXE.getStatus().live, false);
  w.__flipReducedMotion(false);
  await tick(w, 30);
  assert.strictEqual(w.FXE.getStatus().live, false, "no automatic resume — SpellBomb never overrides the player's motion preference on its own");
});

section("living background: saved preference survives across a fresh load (refresh)");

t("a fresh window reading the same localStorage boots straight to live when allowed", async () => {
  const { w: w1 } = makeFxWindow({ reduced: false, savedPref: "on" });
  await waitForAttempt(w1);
  assert.strictEqual(w1.FXE.getStatus().live, true);
  // Simulate "refresh": a brand-new window/document, same localStorage value.
  const { w: w2 } = makeFxWindow({ reduced: false, savedPref: "on" });
  await waitForAttempt(w2);
  assert.strictEqual(w2.FXE.getStatus().live, true, "the ON preference survived a fresh load");
});

t("a fresh window reading a saved OFF preference never even attempts to boot", async () => {
  const { w } = makeFxWindow({ reduced: false, savedPref: "off" });
  await tick(w, 50);
  const s = w.FXE.getStatus();
  assert.strictEqual(s.attempted, false, "OFF means bootVanta never runs at all — no wasted three.js download");
  assert.strictEqual(s.live, false);
});

section("living background: accessible retry control markup exists");

t("the Retry button and How-to-fix toggle have the required accessible attributes", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "public", "index.html"), "utf8");
  assert.ok(/id="bgRetryBtn"[^>]*aria-label="[^"]+"/.test(html), "Retry has an aria-label");
  assert.ok(/id="bgHowtoToggle"[^>]*aria-expanded="false"[^>]*aria-controls="bgHowtoBody"/.test(html), "How-to-fix toggle has aria-expanded + aria-controls");
  assert.ok(/id="bgHowtoBody"[^>]*hidden/.test(html), "the how-to-fix body starts hidden via the semantic `hidden` attribute");
});

section("living background: toggle reflects the SAVED preference, not the effective runtime state");

t("the Settings toggle reads getStatus().saved, not backdropOn() — a real bug caught in live-browser testing: a player whose saved preference is 'on' but who currently has reduced-motion active would see the toggle painted as 'Off' (backdropOn() is false in that case), even though they never turned it off", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "public", "js", "game.js"), "utf8");
  const idx = src.indexOf('segInit("setFancyBg"');
  assert.ok(idx !== -1, 'segInit("setFancyBg", ...) call not found — did the Settings wiring get renamed?');
  const line = src.slice(idx, src.indexOf("\n", idx));
  assert.ok(/FXE\.getStatus\(\)\.saved/.test(line), "setFancyBg's initial on/off must come from getStatus().saved (the raw stored preference)");
  assert.ok(!/FXE\.backdropOn\(\)/.test(line), "must NOT use backdropOn() to paint the toggle — that reflects effective state (false during reduced motion), not the saved preference");
});

runAll().then(() => {
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
});
