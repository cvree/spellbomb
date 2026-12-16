"use strict";
/* =====================================================================
   SPELLBOMB — Discord Activity regression test
   Run: node test/discord.test.js

   Three things have to be true for the Discord version of SpellBomb to be
   worth shipping, and this file pins all three:

     1. IT IS THE SAME GAME. A player who arrives through a Discord voice
        channel and a player who types a 4-letter code on the website end
        up in the SAME ROOM, on the same server, in the same match. The
        last section of this test proves it by putting one of each in one
        lobby.

     2. A DISCORD PROFILE CANNOT BE STOLEN. A Discord profile id is derived
        from a public snowflake, so — unlike the website's random pid — it
        is guessable. The server must refuse it from any socket that cannot
        present an identity this server itself signed.

     3. THE PROXY PREFIX IS INVISIBLE. Inside Discord every request arrives
        under /.proxy/…; the whole app has to answer on both spellings, or
        the Activity gets a blank screen and the website gets nothing.

   Boots the REAL root server.js twice as a child process — once without
   Discord credentials (the default deploy) and once with fake ones — so
   both halves of every "…when configured / …when not" pair are checked
   against the actual server rather than a stub of it.
   ===================================================================== */
const assert = require("assert");
const { spawn } = require("child_process");
const path = require("path");
const crypto = require("crypto");

const ROOT = path.join(__dirname, "..");
const PLAIN_PORT = 3198;                 // no Discord credentials — the default deploy
const ACTIVITY_PORT = 3199;              // Discord configured
const PLAIN = `http://127.0.0.1:${PLAIN_PORT}`;
const ACTIVITY = `http://127.0.0.1:${ACTIVITY_PORT}`;

// Fake credentials. The secret never leaves this process either — it is only
// used to derive the same signing key the server derives, so the test can mint
// an identity without standing up a fake Discord.
const FAKE_ID = "123456789012345678";
const FAKE_SECRET = "test-client-secret-not-a-real-one";
process.env.DISCORD_CLIENT_ID = FAKE_ID;
process.env.DISCORD_CLIENT_SECRET = FAKE_SECRET;
const DISCORD = require("../lib/discord");

let passed = 0;
function ok(cond, label) {
  if (!cond) { console.error("  ❌ " + label); process.exitCode = 1; throw new Error(label); }
  console.log("  ✅ " + label);
  passed++;
}

function boot(port, env) {
  const child = spawn(process.execPath, ["server.js"], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(port), DATABASE_URL: "", ...env },
    stdio: ["ignore", "pipe", "pipe"]
  });
  child.log = "";
  child.stdout.on("data", d => { child.log += d; });
  child.stderr.on("data", d => { child.log += d; });
  return child;
}

async function waitForServer(base, timeoutMs = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try { const r = await fetch(base + "/healthz"); if (r.status === 200) return; } catch (e) {}
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error("server did not start within " + timeoutMs + "ms: " + base);
}

/* A socket.io client, with the handful of helpers every scenario below
   needs: wait for one named event, or fail loudly instead of hanging. */
const { io } = require("socket.io-client");
function connect(base, opts) {
  const s = io(base, Object.assign({ transports: ["websocket"], forceNew: true }, opts || {}));
  s.waitFor = (ev, ms = 4000) => new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timed out waiting for "${ev}"`)), ms);
    s.once(ev, payload => { clearTimeout(t); resolve(payload); });
  });
  // "nothing happened" is a real assertion here: it is how we prove a guard
  // rejected something rather than quietly letting it through.
  s.expectNot = async (ev, ms = 700) => {
    let fired = false;
    const mark = () => { fired = true; };
    s.on(ev, mark);
    await new Promise(r => setTimeout(r, ms));
    s.off(ev, mark);
    return !fired;
  };
  return s;
}

/* ===================================================================== */
function unitTests() {
  console.log("— lib/discord.js —");

  ok(DISCORD.ENABLED, "credentials in the environment turn the Activity on");
  ok(DISCORD.pidFor(FAKE_ID) === "dc_" + FAKE_ID, "a Discord profile id is dc_<snowflake>");
  ok(DISCORD.isDiscordPid("dc_" + FAKE_ID) && !DISCORD.isDiscordPid("f81d4fae-7dec-11d0"),
     "dc_ pids are recognised and ordinary web pids are not");
  // The prefix exists because server.js's validPid() is [A-Za-z0-9_-] — a
  // "discord:123" pid would be rejected before any of this ran.
  ok(/^[A-Za-z0-9_-]{6,64}$/.test(DISCORD.pidFor(FAKE_ID)), "a Discord pid passes the server's own pid shape check");
  ok(DISCORD.userIdFromPid(DISCORD.pidFor(FAKE_ID)) === FAKE_ID, "the snowflake reads back out of the pid");

  ok(DISCORD.displayName({ username: "olduser", global_name: "New Name" }) === "New Name",
     "the account display name wins over the legacy username");
  ok(DISCORD.displayName({ username: "olduser" }) === "olduser", "…and the username is the fallback");

  const token = DISCORD.mintIdentity({ id: FAKE_ID, global_name: "Tester" });
  const back = DISCORD.verifyIdentity(token);
  ok(back && back.id === FAKE_ID && back.pid === "dc_" + FAKE_ID, "an identity round-trips through mint → verify");

  // Tamper with the payload, keep the signature: this is the exact attack the
  // signature exists to stop — claiming to be a different Discord user.
  const [, body, mac] = token.split(".");
  const stolen = JSON.parse(Buffer.from(body.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString());
  stolen.id = "999999999999999999";
  const forgedBody = Buffer.from(JSON.stringify(stolen)).toString("base64")
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  ok(!DISCORD.verifyIdentity(`v1.${forgedBody}.${mac}`), "a re-pointed payload with the old signature is rejected");
  ok(!DISCORD.verifyIdentity(`v1.${body}.${mac.slice(0, -1)}x`), "a tampered signature is rejected");
  ok(!DISCORD.verifyIdentity("v1." + body), "a malformed token is rejected");
  ok(!DISCORD.verifyIdentity(null) && !DISCORD.verifyIdentity(""), "no token is not an identity");

  // Expiry, forged properly: the test derives the SAME key the server does, so
  // this is a genuinely well-signed token that is simply too old.
  const key = crypto.createHash("sha256").update(FAKE_SECRET + "|spellbomb-discord-identity").digest();
  const staleBody = Buffer.from(JSON.stringify({ id: FAKE_ID, name: "Tester", exp: Date.now() - 1000 }))
    .toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const staleMac = crypto.createHmac("sha256", key).update(staleBody).digest("base64")
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  ok(DISCORD.verifyIdentity(`v1.${staleBody}.${staleMac}`) === null, "a correctly signed but EXPIRED identity is rejected");

  ok(DISCORD.isDiscordProxyOrigin("https://1234567890.discordsays.com"), "the Activity's own proxy origin is allowed");
  ok(!DISCORD.isDiscordProxyOrigin("http://1234567890.discordsays.com"), "…over https only");
  ok(!DISCORD.isDiscordProxyOrigin("https://discordsays.com.evil.test"), "…and a lookalike suffix does not pass");
  ok(!DISCORD.isDiscordProxyOrigin("https://spellbomb.example"), "…and an unrelated origin does not pass");

  ok(DISCORD.isInstanceId("abc-123.def:456"), "a plausible instance id is accepted");
  ok(!DISCORD.isInstanceId("x".repeat(200)) && !DISCORD.isInstanceId("") && !DISCORD.isInstanceId("../etc"),
     "an over-long, empty or path-shaped instance id is not");
}

/* ===================================================================== */
async function plainServerTests() {
  console.log("\n— a deploy with no Discord credentials (the default) —");

  const cfg = await (await fetch(PLAIN + "/api/discord/config")).json();
  ok(cfg.enabled === false, "/api/discord/config reports the Activity as off");
  ok(cfg.clientId === null, "…and hands out no application id");
  const tokenRes = await fetch(PLAIN + "/api/discord/token", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code: "x" })
  });
  ok(tokenRes.status === 503, "the OAuth exchange is unavailable rather than half-working");

  // The SDK is a normal dependency, so it is served whether or not this
  // particular deploy has credentials — the client asks for it by URL.
  const sdk = await fetch(PLAIN + "/vendor/discord-sdk/index.mjs");
  ok(sdk.status === 200, "the Embedded App SDK is served from /vendor/discord-sdk/index.mjs");
  ok((sdk.headers.get("content-type") || "").includes("javascript"), "…as JavaScript, so the browser will import() it");
  const sdkBody = await sdk.text();
  ok(sdkBody.includes("DiscordSDK"), "…and it is the real SDK entry point");
  ok(!/from ['"][^.]/.test(sdkBody), "…whose imports are all relative, so no bundler is needed");
  ok((await fetch(PLAIN + "/vendor/discord-sdk/package.json")).status === 404,
     "nothing but .mjs is exposed out of node_modules");

  console.log("\n— the /.proxy prefix (how every Discord request arrives) —");
  for (const p of ["/", "/js/game.js", "/js/discord.js", "/healthz", "/api/discord/config"]) {
    const direct = await fetch(PLAIN + p);
    const proxied = await fetch(PLAIN + "/.proxy" + p);
    ok(proxied.status === direct.status && direct.status === 200,
       `/.proxy${p} answers exactly like ${p}`);
  }
  // The one that is not an Express route: Socket.IO does its own path matching
  // on the raw request, which is why the prefix is stripped at the server
  // rather than in a middleware.
  const handshake = await fetch(PLAIN + "/.proxy/socket.io/?EIO=4&transport=polling");
  ok(handshake.status === 200, "the Socket.IO handshake works under /.proxy too");
  ok((await handshake.text()).includes("sid"), "…and returns a real session");

  const csp = (await fetch(PLAIN + "/")).headers.get("content-security-policy") || "";
  ok(csp.includes("https://*.discordsays.com"),
     "frame-ancestors allows Discord's proxy origin, so the Activity iframe can load the page");
}

/* ===================================================================== */
async function activityTests() {
  console.log("\n— a configured Activity, end to end —");

  const cfg = await (await fetch(ACTIVITY + "/api/discord/config")).json();
  ok(cfg.enabled === true, "/api/discord/config reports the Activity as live");
  ok(cfg.clientId === FAKE_ID, "…and names the application the client should hand to the SDK");
  ok(cfg.scopes.length === 2 && cfg.scopes[0] === "identify" && cfg.scopes[1] === "rpc.activities.write",
     "…asking for identify + rpc.activities.write and nothing else (every extra scope is another consent line)");
  ok(cfg.siteUrl === "https://spellbomb.example",
     "…and tells the client the game's real public address, which is what a shared link has to be");
  ok(!JSON.stringify(cfg).includes(FAKE_SECRET), "the client secret is nowhere in the client's config");

  const instance = "instance-" + Date.now();
  const identity = DISCORD.mintIdentity({ id: FAKE_ID, global_name: "Voicechat Vic" });

  /* ---- the guard: a dc_ profile without an identity ---- */
  const impostor = connect(ACTIVITY);
  await impostor.waitFor("connect");
  impostor.emit("profile_hello", { pid: "dc_" + FAKE_ID, name: "Thief" });
  const refusal = await impostor.waitFor("error_msg");
  ok(/isn't yours/.test(refusal), "a socket with no identity cannot load someone's Discord profile");
  ok(await impostor.expectNot("profile_data"), "…and gets no profile data at all");
  impostor.emit("discord_room", { instanceId: instance, name: "Thief" });
  const refusal2 = await impostor.waitFor("error_msg");
  ok(/sign-in/.test(refusal2), "…nor can it walk into a voice channel's lobby");

  impostor.emit("discord_identify", { token: "v1.not.real" });
  const bad = await impostor.waitFor("discord_identified");
  ok(bad.ok === false, "a forged identity is refused at the door");
  impostor.close();

  /* ---- the real thing ---- */
  const vic = connect(ACTIVITY);
  await vic.waitFor("connect");
  vic.emit("discord_identify", { token: identity });
  const idOk = await vic.waitFor("discord_identified");
  ok(idOk.ok === true && idOk.pid === "dc_" + FAKE_ID, "a valid identity is accepted and names the profile");

  vic.emit("discord_room", { instanceId: instance, name: "Voicechat Vic", pid: "dc_" + FAKE_ID });
  const vicJoined = await vic.waitFor("joined");
  ok(/^[A-Z]{4}$/.test(vicJoined.code), "opening the Activity creates an ORDINARY 4-letter room");

  /* ---- a second person in the same voice channel ---- */
  const otherId = "876543210987654321";
  const pal = connect(ACTIVITY);
  await pal.waitFor("connect");
  pal.emit("discord_identify", { token: DISCORD.mintIdentity({ id: otherId, global_name: "Voicechat Vic" }) });
  await pal.waitFor("discord_identified");
  pal.emit("discord_room", { instanceId: instance, name: "Voicechat Vic", pid: "dc_" + otherId });
  const palJoined = await pal.waitFor("joined");
  ok(palJoined.code === vicJoined.code, "a second person in the same voice channel lands in the SAME room — no code typed");
  // Nobody chose these names; they came off two Discord accounts that happen
  // to match. Turning the second player away would be blaming them for it.
  const room = await pal.waitFor("room_update");
  const names = room.players.map(p => p.name);
  ok(names.length === 2 && new Set(names).size === 2,
     `two identical Discord display names are disambiguated rather than rejected (${names.join(", ")})`);

  /* ---- THE POINT: a website player joins the same match ---- */
  const web = connect(ACTIVITY);
  await web.waitFor("connect");
  web.emit("join_room", { code: vicJoined.code, name: "Browser Bo", pid: "web-player-0001", src: "typed" });
  const webJoined = await web.waitFor("joined");
  ok(webJoined.code === vicJoined.code, "a player on the website joins the Discord lobby with its ordinary code");
  const shared = await web.waitFor("room_update");
  ok(shared.players.length === 3,
     "Discord players and web players sit in one room, in one match, on one server");

  /* ---- a different voice channel is a different lobby ---- */
  const elsewhere = connect(ACTIVITY);
  await elsewhere.waitFor("connect");
  elsewhere.emit("discord_identify", { token: DISCORD.mintIdentity({ id: "111111111111111111", global_name: "Elsewhere" }) });
  await elsewhere.waitFor("discord_identified");
  elsewhere.emit("discord_room", { instanceId: instance + "-other", name: "Elsewhere", pid: "dc_111111111111111111" });
  const elsewhereJoined = await elsewhere.waitFor("joined");
  ok(elsewhereJoined.code !== vicJoined.code, "a different voice channel gets its own lobby");

  for (const s of [vic, pal, web, elsewhere]) s.close();
}

/* ===================================================================== */
async function main() {
  unitTests();

  const plain = boot(PLAIN_PORT, { DISCORD_CLIENT_ID: "", DISCORD_CLIENT_SECRET: "" });
  const activity = boot(ACTIVITY_PORT, {
    DISCORD_CLIENT_ID: FAKE_ID,
    DISCORD_CLIENT_SECRET: FAKE_SECRET,
    SITE_URL: "https://spellbomb.example"
  });
  try {
    await waitForServer(PLAIN);
    await waitForServer(ACTIVITY);
    await plainServerTests();
    await activityTests();
  } catch (e) {
    console.error("plain server log:\n" + plain.log);
    console.error("activity server log:\n" + activity.log);
    throw e;
  } finally {
    for (const child of [plain, activity]) {
      const closed = new Promise(r => child.once("close", r));
      child.kill("SIGTERM");
      await closed;
    }
  }

  console.log(`\n✅ Discord Activity: ${passed} checks passed`);
}

main().catch(e => { console.error("\n❌ " + e.message); process.exitCode = 1; });
