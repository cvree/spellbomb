#!/usr/bin/env node
"use strict";
/* =====================================================================
   CI dependency gate — `npm audit --audit-level=high`, with a written
   exception list instead of a silent one.

   Fails the build on any high/critical advisory EXCEPT the ones below,
   each of which must say why it cannot reach a player or the server.
   An exception is matched by advisory id AND package, so a new advisory
   on the same package still fails the build. Revisit every entry whenever
   the dependency it names is bumped.
   ===================================================================== */
const { execSync } = require("child_process");

const ACCEPTED = [
  {
    id: "GHSA-mrhx-c7xc-m3w5",
    pkg: "zod",
    via: "@discord/embedded-app-sdk",
    why: "The Discord Embedded App SDK vendors its own build of zod 3 inside " +
         "its output/ folder (output/lib/zod). The server never imports zod; " +
         "that copy runs only in a Discord player's browser, validating " +
         "messages from Discord's own client. No zod 3.x release is patched " +
         "and the SDK pins zod ^3, so neither an upgrade nor an override " +
         "would change the bytes players receive. Drop this entry when the " +
         "SDK ships a fixed build."
  }
];

let report;
try {
  report = JSON.parse(execSync("npm audit --json", { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }));
} catch (e) {
  // npm audit exits non-zero whenever it finds anything; the JSON is still on stdout.
  try { report = JSON.parse(e.stdout); } catch (_) { console.error("npm audit produced no JSON:\n" + (e.stderr || e.message)); process.exit(1); }
}

const SEVERE = new Set(["high", "critical"]);
const blocking = [], accepted = [];
for (const [name, v] of Object.entries(report.vulnerabilities || {})) {
  if (!SEVERE.has(v.severity)) continue;
  // Direct advisories on this package (objects), and packages that are only
  // flagged because they depend on one (strings).
  const advisories = (v.via || []).filter(x => typeof x === "object");
  const viaPkgs = (v.via || []).filter(x => typeof x === "string");
  if (!advisories.length) {
    // Severe only through its dependencies: blocking unless every one of them
    // is itself fully accepted (checked after the loop).
    blocking.push({ name, viaOnly: viaPkgs });
    continue;
  }
  for (const a of advisories) {
    if (!SEVERE.has(a.severity)) continue;
    const ghsa = String(a.url || "").split("/").pop();
    const ok = ACCEPTED.find(x => x.id === ghsa && x.pkg === name);
    (ok ? accepted : blocking).push({ name, ghsa, title: a.title, why: ok && ok.why });
  }
}
const acceptedPkgs = new Set(accepted.map(a => a.name));
const realBlocking = blocking.filter(b => !b.viaOnly || !b.viaOnly.every(p => acceptedPkgs.has(p) && !blocking.some(x => x.name === p && !x.viaOnly)));

for (const a of accepted) console.log(`accepted  ${a.name}  ${a.ghsa}  — ${a.title}\n          ${a.why}`);
if (realBlocking.length) {
  console.error("\nBLOCKING high/critical advisories:");
  for (const b of realBlocking) console.error(b.viaOnly ? `  ${b.name} (via ${b.viaOnly.join(", ")})` : `  ${b.name}  ${b.ghsa}  — ${b.title}`);
  console.error("\nRun `npm audit` for details. Fix it, or add a justified entry to ACCEPTED in scripts/audit-gate.js.");
  process.exit(1);
}
console.log(`\nDependency gate passed (${accepted.length} documented exception${accepted.length === 1 ? "" : "s"}).`);
