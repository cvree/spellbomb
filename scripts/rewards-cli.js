#!/usr/bin/env node
"use strict";
/* =====================================================================
   SPELLBOMB — REWARDS CLI (development only)

   The tool for answering "the leaderboard says I'm #3, so why does Reward
   Drops say nothing is waiting?" without guessing. It boots the real server
   module in-process (so it reads the real storage backend and runs the real
   settlement code), then reports or manipulates reward state.

     node scripts/rewards-cli.js whoami                  canonical ids of every profile
     node scripts/rewards-cli.js explain <pid>           the full eligibility report
     node scripts/rewards-cli.js board <scope> [n]       a ranked board (alltime|daily|weekly)
     node scripts/rewards-cli.js settle <pid>            force settlement now
     node scripts/rewards-cli.js close <type> [pid]      settle the CURRENT period early
     node scripts/rewards-cli.js seed <pid> <lp>         give a test profile period LP
     node scripts/rewards-cli.js grant <pid> <type> <rank>   mint a test placement
     node scripts/rewards-cli.js reset <pid>             clear THIS profile's reward state
     node scripts/rewards-cli.js periods                 the current period clock

   REFUSES TO RUN IN PRODUCTION. `seed`, `grant`, `close` and `reset` mutate
   reward state, so the whole tool requires SPELLBOMB_TEST=1 (which is also
   what exposes the server's test seam) and bails if DATABASE_URL points at
   something that is not localhost.
   ===================================================================== */

process.env.SPELLBOMB_TEST = "1";
process.env.PORT = process.env.PORT || "0";      // ephemeral: never fight a real server for a port

const DB = process.env.DATABASE_URL || "";
if (DB && !/localhost|127\.0\.0\.1/.test(DB)) {
  console.error("Refusing to run against a non-local DATABASE_URL. Unset it, or point it at localhost.");
  process.exit(2);
}

const path = require("path");
require(path.join(__dirname, "..", "server.js"));

const PERIOD = require("../lib/period.js");
const RANK = require("../lib/ranking.js");
const CATALOG = require("../lib/reward-catalog.js");
const LEDGER = require("../lib/reward-ledger.js");

const [, , cmd, ...args] = process.argv;
const T = () => global.__spellbombTest;
const money = n => "🪙 " + Number(n || 0).toLocaleString();
const dur = ms => {
  if (ms == null) return "—";
  const h = Math.floor(ms / 36e5), m = Math.floor(ms % 36e5 / 6e4);
  return h >= 24 ? Math.floor(h / 24) + "d " + (h % 24) + "h" : h + "h " + m + "m";
};

/* Storage loads asynchronously; give it a beat before touching profiles. */
setTimeout(() => { try { run(); } catch (e) { console.error(e.message); process.exit(1); } }, 900);

function run() {
  const t = T();
  if (!t) { console.error("Test seam missing — SPELLBOMB_TEST was not honoured."); process.exit(2); }
  const { profiles } = t;
  const R = t.rewards;

  switch (cmd) {
    case "whoami": {
      console.log(`\n${profiles.size} profile(s) in ${process.env.DATABASE_URL ? "Postgres" : "local JSON"}:\n`);
      const rows = [...profiles.values()].sort((a, b) => (b.lp || 0) - (a.lp || 0));
      for (const p of rows.slice(0, Number(args[0]) || 40)) {
        console.log(`  ${p.id.padEnd(26)} ${String(p.name || "").padEnd(18)} lp=${String(p.lp || 0).padStart(7)}  games=${String(p.gamesPlayed || 0).padStart(4)}  pending=${LEDGER.pendingCount(p)}`);
      }
      console.log("\nThe FIRST column is the canonical profile id. It is the only identity the\nreward system uses — never the display name.\n");
      break;
    }

    case "explain": {
      const pid = need(args[0], "explain <pid>");
      R.settleRewards(profiles.get(pid));
      const d = R.diagnose(pid);
      if (!d.ok) { console.error(d.error); process.exit(1); }
      console.log(`\n══ ${d.name}  ·  ${d.profileId} ══`);
      console.log(`   lifetime: ${money(d.lifetime.lp).replace("🪙", "LP")}  ·  ${d.lifetime.wins} wins  ·  ${d.lifetime.games} games  ·  ${money(d.lifetime.coins)}\n`);
      for (const [scope, s] of Object.entries(d.scopes)) {
        console.log(`   ${scope.toUpperCase().padEnd(8)} ${s.periodLabel}`);
        console.log(`     rank ........ ${s.rank || "— (not on this board)"}  of ${s.entrants} entrant(s)`);
        console.log(`     score ....... ${s.score} LP` + (s.entryBar ? `   (entry bar: ${s.entryBar} LP)` : ""));
        console.log(`     eligible .... ${s.eligible ? "yes" : "NO"}`);
        console.log(`     why ......... ${s.why}`);
        if (s.wouldEarn) console.log(`     would earn .. ${s.wouldEarn.badge} ${s.wouldEarn.label} — ${money(s.wouldEarn.gold)}` +
          (Object.keys(s.wouldEarn.chests).length ? " + " + Object.entries(s.wouldEarn.chests).map(([c, n]) => `${n}× ${c}`).join(", ") : ""));
        if (s.settlesInMs != null) console.log(`     settles ..... in ${dur(s.settlesInMs)}  (${s.settlementRule})`);
        console.log("");
      }
      console.log(`   periods recorded: daily=[${d.seasonsRecorded.daily.join(", ") || "none"}]  weekly=[${d.seasonsRecorded.weekly.join(", ") || "none"}]`);
      console.log(`   periods already settled: ${d.settledPeriods.length}`);
      console.log(`   achievements: ${d.achievements.complete}/${d.achievements.total} complete`);
      console.log(`   frozen snapshots held by this server: ${d.snapshotsHeld}\n`);
      if (!d.pending.length) console.log("   NOTHING WAITING TO CLAIM.\n");
      else {
        console.log(`   ${d.pending.length} REWARD(S) WAITING:`);
        for (const g of d.pending) console.log(`     · ${g.label} (#${g.rank ?? "—"} ${g.period || ""}) — ${money(g.contents.gold)}` +
          (Object.keys(g.contents.chests).length ? " + " + Object.entries(g.contents.chests).map(([c, n]) => `${n}× ${c}`).join(", ") : "") +
          (g.contents.items.length ? ` + ${g.contents.items.length} cosmetic(s)` : ""));
        console.log("");
      }
      break;
    }

    case "board": {
      const scope = RANK.SCOPES.includes(args[0]) ? args[0] : "alltime";
      const ids = R.periodIds();
      const id = scope === "alltime" ? null : ids[scope];
      const rows = R.rankedBoard(scope, id);
      console.log(`\n${scope} board${id ? " · " + id : ""} — ${rows.length} entrant(s)\n`);
      for (const r of rows.slice(0, Number(args[1]) || 25)) {
        console.log(`  #${String(r.rank).padStart(3)}  ${String(r.score).padStart(7)} LP  ${String(r.name || "").padEnd(18)} ${r.profileId}`);
      }
      console.log("");
      break;
    }

    case "settle": {
      const pid = need(args[0], "settle <pid>");
      const prof = profiles.get(pid); if (!prof) fail(`No profile "${pid}".`);
      const minted = R.settleRewards(prof);
      console.log(minted.length
        ? `\nMinted ${minted.length} grant(s):\n` + minted.map(g => `  · ${g.label} — ${g.grantId}`).join("\n") + "\n"
        : "\nNothing new to settle. (That is the correct answer on the second run — settlement is idempotent.)\n");
      break;
    }

    /* Force-settle the CURRENT period by pretending time has moved past it.
       The season record is copied onto the PREVIOUS period id, which is
       genuinely closed, so the real settlement path runs unmodified. */
    case "close": {
      const type = args[0] === "weekly" ? "weekly" : "daily";
      const only = args[1] || null;
      const cur = R.periodIds()[type];
      const prev = PERIOD.previousPeriodId(type, cur);
      let moved = 0;
      for (const p of profiles.values()) {
        if (only && p.id !== only) continue;
        RANK.ensureSeasons(p);
        const s = p.seasons[type][cur];
        if (!s) continue;
        p.seasons[type][prev] = { ...s };
        delete p.seasons[type][cur];
        delete (p.settledPeriods || {})[type + ":" + prev];
        moved++;
      }
      R.invalidateBoards();
      R.snapshots.delete(type + "|" + prev);
      let minted = 0;
      for (const p of profiles.values()) { if (only && p.id !== only) continue; minted += R.settleRewards(p).length; }
      console.log(`\nMoved ${moved} profile(s) from ${cur} into the closed period ${prev} and settled it.`);
      console.log(`Minted ${minted} grant(s). Run "explain <pid>" to see them.\n`);
      break;
    }

    case "seed": {
      const pid = need(args[0], "seed <pid> <lp>");
      const lp = Number(args[1] || 100);
      const prof = profiles.get(pid); if (!prof) fail(`No profile "${pid}".`);
      RANK.accrue(prof, { lp, win: true, correct: Math.round(lp / 2), games: 1 }, R.periodIds(), Date.now());
      prof.lp = (prof.lp || 0) + lp;
      prof.gamesPlayed = (prof.gamesPlayed || 0) + 1;
      R.invalidateBoards();
      console.log(`\nGave ${prof.name} (${pid}) ${lp} LP in the current daily AND weekly period.\n`);
      break;
    }

    case "grant": {
      const pid = need(args[0], "grant <pid> <daily|weekly> <rank>");
      const type = args[1] === "weekly" ? "weekly" : "daily";
      const rank = Number(args[2] || 1);
      const prof = profiles.get(pid); if (!prof) fail(`No profile "${pid}".`);
      const tier = CATALOG.tierForRank(type, rank);
      if (!tier) fail(`Rank ${rank} earns nothing on the ${type} ladder (max ${CATALOG.LADDERS[type].maxRanked}).`);
      const periodId = PERIOD.previousPeriodId(type, R.periodIds()[type]);
      const g = LEDGER.mintLeaderboard(prof, {
        periodType: type, periodId, rank, tier,
        contents: CATALOG.contentsForTier(tier, []), entrants: 0, now: Date.now()
      });
      console.log(g
        ? `\nMinted test grant: ${g.label} (#${rank}, ${periodId}) — ${g.grantId}\n`
        : `\nAlready exists for ${type} ${periodId} rank tier ${tier.id} — that is idempotency doing its job.\n`);
      break;
    }

    case "reset": {
      const pid = need(args[0], "reset <pid>");
      const prof = profiles.get(pid); if (!prof) fail(`No profile "${pid}".`);
      const had = (prof.grants || []).length;
      prof.grants = [];
      prof.settledPeriods = {};
      prof.seasons = { daily: {}, weekly: {} };
      R.invalidateBoards();
      console.log(`\nCleared ${had} grant(s), every settled-period mark and every season score for ${prof.name}.`);
      console.log("Coins, LP, chests, inventory and match history were NOT touched.\n");
      break;
    }

    case "periods": {
      const now = Date.now();
      console.log(`\nserver clock: ${new Date(now).toISOString()}`);
      console.log(`zone: ${PERIOD.ZONE} — currently ${PERIOD.zoneAbbrev(now)} (DST ${PERIOD.isDST(now) ? "on" : "off"})\n`);
      for (const type of PERIOD.PERIOD_TYPES) {
        const id = PERIOD.periodId(type, now);
        const b = PERIOD.periodBounds(type, id);
        console.log(`  ${type.padEnd(7)} id=${id}`);
        console.log(`          opened  ${new Date(b.start).toISOString()}`);
        console.log(`          settles ${new Date(b.end).toISOString()}  (${PERIOD.settlementLabel(type, now)})`);
        console.log(`          in      ${dur(PERIOD.msToSettlement(type, now))}\n`);
      }
      break;
    }

    default:
      console.log(require("fs").readFileSync(__filename, "utf8").split("=====")[1].replace(/^\s*SPELLBOMB.*\n/, ""));
  }

  T().rewards.flushSnapshotsSync();
  global.__spellbombTest.flushProfilesSync();
  process.exit(0);
}

function need(v, usage) { if (!v) fail("usage: node scripts/rewards-cli.js " + usage); return v; }
function fail(msg) { console.error("\n" + msg + "\n"); process.exit(1); }
