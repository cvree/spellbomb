"use strict";
/* =====================================================================
   SPELLBOMB — production static-serving regression test
   Run: node test/static-serve.test.js

   Boots the REAL root server.js (no stubs) as a child process, exactly
   like `npm start` / Render does, and proves the deployed structure is
   the canonical one:

     server.js  →  serves  public/  →  index.html + js/ css/ vendor/

   This test exists because the repo once contained a stale nested copy
   (public/server.js + public/package.json + public/public/index.html).
   Deployments that started THAT server served an outdated game with no
   /js/fx.js, no /css/style.css and no /vendor/* — which is why the
   living background worked locally but 404'd in production.
   ===================================================================== */
const assert = require("assert");
const { spawn } = require("child_process");
const path = require("path");
const fs = require("fs");

const ROOT = path.join(__dirname, "..");
const PORT = 3197;
const BASE = `http://127.0.0.1:${PORT}`;

let passed = 0;
function ok(cond, label) {
  if (!cond) { console.error("  ❌ " + label); process.exitCode = 1; throw new Error(label); }
  console.log("  ✅ " + label);
  passed++;
}

async function waitForServer(timeoutMs = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try { const r = await fetch(BASE + "/", { redirect: "manual" }); if (r.status) return; } catch (e) {}
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error("server did not start within " + timeoutMs + "ms");
}

async function main() {
  console.log("— production static serving (real root server.js) —");

  // The stale copies must never come back: their mere presence means some
  // deploy, someday, will start the wrong server again.
  ok(!fs.existsSync(path.join(ROOT, "public", "server.js")), "no stale public/server.js in the tree");
  ok(!fs.existsSync(path.join(ROOT, "public", "package.json")), "no stale public/package.json in the tree");
  ok(!fs.existsSync(path.join(ROOT, "public", "public")), "no stale nested public/public/ app in the tree");

  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  ok(pkg.scripts.start === "node server.js", 'root package.json start script is "node server.js"');

  const child = spawn(process.execPath, ["server.js"], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), DATABASE_URL: "" },
    stdio: ["ignore", "pipe", "pipe"]
  });
  let serverLog = "";
  child.stdout.on("data", d => { serverLog += d; });
  child.stderr.on("data", d => { serverLog += d; });

  try {
    await waitForServer();

    // 1) The page players actually get
    const rootRes = await fetch(BASE + "/");
    ok(rootRes.status === 200, "GET / → 200");
    const html = await rootRes.text();
    ok(html.includes('id="fxBackdrop"'), "/ contains the living-background mount (id=\"fxBackdrop\")");
    ok(html.includes("/js/fx.js"), "/ references /js/fx.js");
    const canonical = fs.readFileSync(path.join(ROOT, "public", "index.html"), "utf8");
    ok(html === canonical, "/ serves EXACTLY public/index.html (not any stale copy)");

    // 2) Every asset the living background needs, plus branding/PWA/font assets
    for (const url of ["/js/fx.js", "/js/game.js", "/css/style.css",
                       "/vendor/gsap.min.js", "/vendor/lenis.min.js",
                       "/vendor/ScrollTrigger.min.js", "/vendor/Flip.min.js",
                       "/vendor/three.min.js", "/vendor/vanta.fog.min.js",
                       "/img/chests.svg", "/img/trophy.svg",
                       "/manifest.json", "/css/fonts.css",
                       "/fonts/baloo2-variable-latin.woff2", "/fonts/nunito-variable-latin.woff2",
                       "/icons/icon.svg", "/icons/icon-32.png", "/icons/icon-192.png",
                       "/icons/icon-512.png", "/icons/apple-touch-icon.png", "/icons/og-image.png"]) {
      const r = await fetch(BASE + url);
      ok(r.status === 200, `GET ${url} → 200`);
    }

    // 3) fx.js served is the real one (has the bootVanta loader)
    const fx = await (await fetch(BASE + "/js/fx.js")).text();
    ok(fx.includes("bootVanta"), "/js/fx.js is the current FX layer (contains bootVanta)");

    // 4) Static assets carry a Cache-Control header (returning players skip a
    // re-download within the window; a short-ish maxAge keeps a fresh deploy
    // from being stuck stale for long) and responses are gzip/br-compressed.
    const cssRes = await fetch(BASE + "/css/style.css", { headers: { "accept-encoding": "gzip" } });
    ok(/max-age=\d+/.test(cssRes.headers.get("cache-control") || ""), "/css/style.css carries a Cache-Control max-age");
    ok(cssRes.headers.get("content-encoding") === "gzip", "/css/style.css is served gzip-compressed");

    // 5) /healthz: fast, dependency-free, matches render.yaml's healthCheckPath
    const health = await fetch(BASE + "/healthz");
    ok(health.status === 200, "GET /healthz → 200");
    const healthBody = await health.json();
    ok(healthBody.status === "ok" && Number.isFinite(healthBody.uptime), "/healthz reports status ok + numeric uptime");
    const renderYaml = fs.readFileSync(path.join(ROOT, "render.yaml"), "utf8");
    ok(renderYaml.includes("healthCheckPath: /healthz"), "render.yaml points its health check at /healthz");

    // 6) Unknown routes get a real 404 page, not Express's bare default
    const missing = await fetch(BASE + "/this-route-does-not-exist");
    ok(missing.status === 404, "GET /unknown-route → 404");
    const missingBody = await missing.text();
    ok(missingBody.includes("404") && missingBody.includes("SpellBomb"), "the 404 page is branded, not Express's bare default");

    // 7) /api/stats is disabled by default (no ADMIN_TOKEN set for this instance)
    const statsOff = await fetch(BASE + "/api/stats");
    ok(statsOff.status === 404, "/api/stats is 404 when ADMIN_TOKEN is unset");

    // 8) Baseline security headers on every response
    const headers = (await fetch(BASE + "/")).headers;
    ok(headers.get("x-content-type-options") === "nosniff", "X-Content-Type-Options: nosniff");
    ok(headers.get("x-frame-options") === "SAMEORIGIN", "X-Frame-Options: SAMEORIGIN");
    ok(!!headers.get("referrer-policy"), "Referrer-Policy is set");
    ok(!!headers.get("permissions-policy"), "Permissions-Policy is set");
  } catch (e) {
    console.error("server log so far:\n" + serverLog);
    throw e;
  } finally {
    // Wait for the child to fully die before we exit — killing it and
    // FORCING exit (process.exit) in the same tick is what trips a libuv
    // assertion on Windows (a race in tearing down the piped-stdio handles).
    // Waiting for "close" and then letting Node exit NATURALLY (exitCode,
    // no process.exit call) avoids forcing the process out from under
    // libuv mid-cleanup — that's the actual fix, not just the wait.
    await new Promise(res => { child.once("close", res); child.kill(); });
    await new Promise(res => setTimeout(res, 50)); // let the closed handles finish unwinding
  }
  console.log(`${passed} checks passed`);
}

// Separate server instance: ALLOWED_ORIGINS set restricts Socket.IO's CORS to
// exactly that allowlist, instead of the wide-open "*" every other test in
// this file runs against (the documented, zero-config default for the many
// hosting methods this project supports — see the CORS comment in server.js).
async function testRestrictedCors() {
  console.log("\n— restricted CORS (ALLOWED_ORIGINS set) —");
  const RPORT = PORT + 1;
  const RBASE = `http://127.0.0.1:${RPORT}`;
  const child = spawn(process.execPath, ["server.js"], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(RPORT), DATABASE_URL: "", ALLOWED_ORIGINS: "https://allowed.example.com" },
    stdio: ["ignore", "pipe", "pipe"]
  });
  try {
    const t0 = Date.now();
    while (Date.now() - t0 < 15000) {
      try { const r = await fetch(RBASE + "/", { redirect: "manual" }); if (r.status) break; } catch (e) {}
      await new Promise(r => setTimeout(r, 200));
    }
    const allowedRes = await fetch(RBASE + "/socket.io/?EIO=4&transport=polling", { headers: { Origin: "https://allowed.example.com" } });
    ok(allowedRes.headers.get("access-control-allow-origin") === "https://allowed.example.com", "an allowlisted Origin is echoed back");
    const blockedRes = await fetch(RBASE + "/socket.io/?EIO=4&transport=polling", { headers: { Origin: "https://not-allowed.example.com" } });
    ok(blockedRes.headers.get("access-control-allow-origin") !== "https://not-allowed.example.com", "a non-allowlisted Origin is NOT echoed back");
  } finally {
    await new Promise(res => { child.once("close", res); child.kill(); });
    await new Promise(res => setTimeout(res, 50));
  }
  console.log(`${passed} checks passed (cumulative)`);
}

// A SIGTERM (what Render/most PaaS send before a SIGKILL) should exit clean
// and reasonably fast — not hang until the 8s safety-net force-exit, and not
// crash with a non-zero code from something not closing properly.
async function testGracefulShutdown() {
  console.log("\n— graceful shutdown (SIGTERM) —");
  const GPORT = PORT + 2;
  const GBASE = `http://127.0.0.1:${GPORT}`;
  const child = spawn(process.execPath, ["server.js"], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(GPORT), DATABASE_URL: "" },
    stdio: ["ignore", "pipe", "pipe"]
  });
  const t0 = Date.now();
  while (Date.now() - t0 < 15000) {
    try { const r = await fetch(GBASE + "/healthz"); if (r.status === 200) break; } catch (e) {}
    await new Promise(r => setTimeout(r, 200));
  }
  const shutdownStart = Date.now();
  const exitCode = await new Promise((res) => { child.once("exit", (code) => res(code)); child.kill("SIGTERM"); });
  const shutdownMs = Date.now() - shutdownStart;
  ok(exitCode === 0, `SIGTERM exits with code 0 (got ${exitCode})`);
  ok(shutdownMs < 5000, `shutdown finished well under the 8s force-exit safety net (took ${shutdownMs}ms)`);
  console.log(`${passed} checks passed (cumulative)`);
}

// /api/stats: disabled by default (checked above against the main instance),
// token-gated when ADMIN_TOKEN is set — never publicly readable either way.
async function testAdminStats() {
  console.log("\n— /api/stats (ADMIN_TOKEN set) —");
  const APORT = PORT + 3;
  const ABASE = `http://127.0.0.1:${APORT}`;
  const child = spawn(process.execPath, ["server.js"], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(APORT), DATABASE_URL: "", ADMIN_TOKEN: "test-secret-token" },
    stdio: ["ignore", "pipe", "pipe"]
  });
  try {
    const t0 = Date.now();
    while (Date.now() - t0 < 15000) {
      try { const r = await fetch(ABASE + "/healthz"); if (r.status === 200) break; } catch (e) {}
      await new Promise(r => setTimeout(r, 200));
    }
    const noToken = await fetch(ABASE + "/api/stats");
    ok(noToken.status === 401, "no token → 401");
    const wrongToken = await fetch(ABASE + "/api/stats?token=nope");
    ok(wrongToken.status === 401, "wrong token → 401");
    const rightToken = await fetch(ABASE + "/api/stats?token=test-secret-token");
    ok(rightToken.status === 200, "correct token → 200");
    const body = await rightToken.json();
    ok(body.storage === "json-file", "reports the active storage backend");
    ok(Number.isFinite(body.liveRooms) && Number.isFinite(body.liveConnections), "reports live room/connection gauges");
    ok(typeof body.joinStats === "object", "reports the existing joinStats counters");
  } finally {
    await new Promise(res => { child.once("close", res); child.kill(); });
    await new Promise(res => setTimeout(res, 50));
  }
  console.log(`${passed} checks passed (cumulative)`);
}

main()
  .then(testRestrictedCors)
  .then(testGracefulShutdown)
  .then(testAdminStats)
  .then(() => { process.exitCode = 0; }, e => { console.error(e.message || e); process.exitCode = 1; });
