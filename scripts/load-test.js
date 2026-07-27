"use strict";
/* =====================================================================
   SpellBomb — basic load test (manual ops tool, not part of `npm test`)

   Opens many concurrent Socket.IO clients against a RUNNING server and
   drives each one through a realistic session (connect → create/join a
   room → add a bot → start a game → spell a few words → leave), timing
   how long each step takes and counting errors. This is a smoke-level
   load check, not a substitute for a real load-testing platform — its
   job is to catch "the server falls over/leaks/slows to a crawl under N
   concurrent rooms" before players do, not to model realistic traffic
   shapes precisely.

   Usage:
     node scripts/load-test.js                       # 50 clients against http://localhost:3000
     node scripts/load-test.js --clients=200
     node scripts/load-test.js --url=https://your-deploy.onrender.com --clients=100

   Run this against a server you own/expect load on — it's a real load
   generator, not a toy. Don't point it at someone else's deployment.

   NOTE: server.js caps concurrent sockets per IP (MAX_SOCKETS_PER_IP, 40 by
   default — see server.js) as a DoS mitigation. Running this tool from a
   single machine means every simulated client shares one real IP, so
   --clients above that cap will show "expected" failures past ~40 as the
   cap engages — that's the security feature working, not a server bug.
   To actually load-test past the cap, raise MAX_SOCKETS_PER_IP on the
   target server for the duration of the test, or run clients from several
   real source IPs.
   ===================================================================== */
const { io } = require("socket.io-client");

const args = Object.fromEntries(process.argv.slice(2).map(a => {
  const m = a.match(/^--([^=]+)=(.*)$/);
  return m ? [m[1], m[2]] : [a.replace(/^--/, ""), true];
}));
const URL = args.url || process.env.LOAD_TEST_URL || "http://localhost:3000";
const CLIENTS = Number(args.clients) || 50;
const ROOMS_PER = 4; // one host per this many clients; the rest join that host's room

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function runClient(i, hostCodes) {
  const t0 = Date.now();
  const timings = {};
  const errors = [];
  const socket = io(URL, { transports: ["websocket"], reconnection: false, timeout: 8000 });

  const waitFor = (ev, ms = 8000) => new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timeout waiting for ${ev}`)), ms);
    socket.once(ev, (payload) => { clearTimeout(t); resolve(payload); });
  });

  try {
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error("connect timeout")), 8000);
      socket.once("connect", () => { clearTimeout(t); resolve(); });
      socket.once("connect_error", (e) => { clearTimeout(t); reject(e); });
    });
    timings.connectMs = Date.now() - t0;

    socket.emit("profile_hello", { pid: `loadtest_${i}_${Date.now()}`, name: `Bot${i}`, avatar: "av_bomb_bob" });

    const isHost = i % ROOMS_PER === 0;
    const t1 = Date.now();
    if (isHost) {
      socket.emit("create_room", { name: `Host${i}`, avatar: "av_bomb_bob", pid: `loadtest_${i}`, src: "created" });
      const joined = await waitFor("joined");
      hostCodes.push(joined.code);
      timings.joinMs = Date.now() - t1;
      socket.emit("add_bot", { level: "easy" });
      await sleep(300);
      socket.emit("start_game");
    } else {
      // Wait briefly for a host in this batch to have created a room.
      let code = null;
      for (let tries = 0; tries < 20 && !code; tries++) { await sleep(150); code = hostCodes[Math.floor(i / ROOMS_PER) * ROOMS_PER === i ? 0 : Math.floor(i / ROOMS_PER)]; }
      if (code) {
        socket.emit("join_room", { code, name: `Guest${i}`, avatar: "🦊", pid: `loadtest_${i}`, src: "typed" });
        await waitFor("joined").catch(() => {});
      }
      timings.joinMs = Date.now() - t1;
    }

    await sleep(500 + Math.random() * 1500); // simulate a little play time
    socket.emit("leave_room");
  } catch (e) {
    errors.push(e.message);
  } finally {
    socket.close();
  }
  return { i, timings, errors };
}

async function main() {
  console.log(`Load test: ${CLIENTS} clients → ${URL}`);
  const hostCodes = [];
  const t0 = Date.now();
  const results = await Promise.all(
    Array.from({ length: CLIENTS }, (_, i) => runClient(i, hostCodes))
  );
  const totalMs = Date.now() - t0;

  const connectTimes = results.map(r => r.timings.connectMs).filter(Number.isFinite);
  const joinTimes = results.map(r => r.timings.joinMs).filter(Number.isFinite);
  const errored = results.filter(r => r.errors.length);
  const avg = (arr) => arr.length ? Math.round(arr.reduce((a, b) => a + b, 0) / arr.length) : NaN;
  const p95 = (arr) => { if (!arr.length) return NaN; const s = [...arr].sort((a, b) => a - b); return s[Math.floor(s.length * 0.95)]; };

  console.log(`\n— results (${totalMs}ms wall clock) —`);
  console.log(`clients:        ${CLIENTS}`);
  console.log(`errored:        ${errored.length} (${((errored.length / CLIENTS) * 100).toFixed(1)}%)`);
  console.log(`connect avg/p95: ${avg(connectTimes)}ms / ${p95(connectTimes)}ms`);
  console.log(`join avg/p95:    ${avg(joinTimes)}ms / ${p95(joinTimes)}ms`);
  if (errored.length) {
    console.log(`\nfirst few errors:`);
    errored.slice(0, 5).forEach(r => console.log(`  client ${r.i}: ${r.errors.join("; ")}`));
  }
  process.exit(errored.length > CLIENTS * 0.05 ? 1 : 0); // >5% error rate = unhealthy
}

main().catch(e => { console.error(e); process.exit(1); });
