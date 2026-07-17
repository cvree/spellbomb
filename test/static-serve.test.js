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

    // 2) Every asset the living background needs
    for (const url of ["/js/fx.js", "/js/game.js", "/css/style.css",
                       "/vendor/gsap.min.js", "/vendor/lenis.min.js",
                       "/vendor/three.min.js", "/vendor/vanta.fog.min.js"]) {
      const r = await fetch(BASE + url);
      ok(r.status === 200, `GET ${url} → 200`);
    }

    // 3) fx.js served is the real one (has the bootVanta loader)
    const fx = await (await fetch(BASE + "/js/fx.js")).text();
    ok(fx.includes("bootVanta"), "/js/fx.js is the current FX layer (contains bootVanta)");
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

main().then(() => { process.exitCode = 0; }, e => { console.error(e.message || e); process.exitCode = 1; });
