"use strict";
/* =====================================================================
   SBCalm — nothing moves unless somebody can see it

   The game has over a hundred looping CSS animations. The browser keeps
   running the ones that are scrolled out of sight, and keeps running all of
   them on a page nobody has touched for minutes. Both are pure battery.

     OFF SCREEN  Every endless animation is found when it starts (the
                 browser's own `animationstart` event, no polling) and pauses
                 while the box it lives in is out of view.
     AT REST     After a minute and a half without a touch, key or scroll on
                 a menu page, the endless ones pause and the fog holds still.
                 The first sign of life starts everything again. Never in a
                 lobby, a match or on a results screen: things happen there
                 without you.

   Only endless animations are touched. An entrance that stopped halfway
   would leave its card invisible.
   ===================================================================== */
window.SBCalm = (() => {
  const REST_MS = 90 * 1000;
  const NEVER_REST = ["scr-lobby", "scr-game", "scr-over", "scr-rush", "scr-rush-over"];
  const root = document.documentElement;
  const ok = typeof IntersectionObserver === "function" && typeof document.getAnimations === "function";

  /* ---- off screen ---- */
  const regionOf = new WeakMap();   // animated element -> the box it is judged by
  const hostsIn = new WeakMap();    // that box -> its animated elements
  const io = !ok ? null : new IntersectionObserver(entries => {
    for (const e of entries) {
      const hosts = hostsIn.get(e.target);
      if (!hosts) continue;
      if (!e.target.isConnected) { io.unobserve(e.target); hostsIn.delete(e.target); continue; }
      for (const h of hosts) h.toggleAttribute("data-offview", !e.isIntersecting);
    }
  }, { rootMargin: "120px" });

  /* The element itself is the wrong thing to watch: many of these slide
     themselves right out of their own clipped box, which would read as "off
     screen", pause them there, and never let them back. Watch the nearest
     ancestor that has a real size instead. */
  function regionFor(el) {
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      if (p instanceof HTMLElement && p.offsetWidth > 24 && p.offsetHeight > 24) return p;
    }
    return null;
  }
  function watch(el, region) {
    el.setAttribute("data-loop", "");
    regionOf.set(el, region);
    let hosts = hostsIn.get(region);
    if (!hosts) hostsIn.set(region, hosts = new Set());
    hosts.add(el);
    io.unobserve(region); io.observe(region);   // re-observing reports the current state at once
  }
  let scanTimer = 0;
  function scan() {
    scanTimer = 0;
    for (const a of document.getAnimations()) {
      const fx = /** @type {KeyframeEffect|null} */ (a.effect);
      const el = fx && fx.target;
      if (!el || !(/** @type {any} */ (a).animationName) || fx.getTiming().iterations !== Infinity) continue;
      const known = regionOf.get(el);
      if (known && known.isConnected) continue;
      const region = regionFor(el);
      if (!region) continue;
      watch(el, region);
    }
    scanChests();
  }
  /* Chest artwork animates inside its own SVG file, where getAnimations()
     cannot see it. It is watched directly; style.css passes the pause on. */
  function scanChests() {
    for (const el of document.querySelectorAll(".screen.active .chest-art:not([data-loop])")) {
      const region = regionFor(el);
      if (region) watch(el, region);
    }
  }
  function queueScan() { if (!scanTimer) scanTimer = setTimeout(scan, 250); }

  /* ---- at rest ---- */
  let lastInput = performance.now(), restTimer = 0, resting = false;
  function mayRest() { return !NEVER_REST.some(c => document.body.classList.contains(c)); }
  function check() {
    restTimer = 0;
    const left = REST_MS - (performance.now() - lastInput);
    if (left > 0 || !mayRest()) { restTimer = setTimeout(check, Math.max(left, 15000)); return; }
    resting = true;
    root.setAttribute("data-rest", "");
    if (window.FXE && FXE.rest) FXE.rest(true);
  }
  function wake() {
    lastInput = performance.now();
    if (resting) {
      resting = false;
      root.removeAttribute("data-rest");
      if (window.FXE && FXE.rest) FXE.rest(false);
    }
    if (!restTimer) restTimer = setTimeout(check, REST_MS);
  }

  if (ok) {
    document.addEventListener("animationstart", queueScan, { capture: true, passive: true });
    queueScan();
    for (const ev of ["pointerdown", "pointermove", "keydown", "wheel", "scroll", "touchstart", "focus"]) {
      window.addEventListener(ev, wake, { capture: true, passive: true });
    }
    wake();
  }
  return { wake, resting: () => resting, REST_MS };
})();
