# Hand-off — Reward Drops rebuild

One-page orientation for whoever picks this up next. The full architecture
reference is [`docs/REWARDS.md`](./REWARDS.md) — read that for how the system
works. This doc is about *what just happened* and *what to watch*.

## What shipped

A ground-up rebuild of SpellBomb's Reward Drops system, triggered by a bug
report: an account visibly ranked **#3 on the Leaderboard** opened Reward
Drops and saw **"Nothing waiting."** Root cause and fix are in
`docs/REWARDS.md` §"The bug this replaced" — short version: two independent
ranking implementations existed, disagreed with each other, and nothing on
screen ever said which one you were looking at. There is now exactly one
ranking service (`lib/ranking.js`) that every page reads.

Beyond the fix, this is a complete reward center: claimable rewards, daily +
weekly leaderboard tiers, 99 achievements, 67 new prize cosmetics, a
server-authoritative grant ledger, live sync, and a rebuilt five-tab UI.

**New modules:** `lib/period.js`, `lib/ranking.js`, `lib/reward-catalog.js`,
`lib/reward-ledger.js`, `lib/settlement.js`, `lib/achievements.js`,
`scripts/rewards-cli.js`.
**Removed:** `lib/drops.js` and `test/drops.test.js` — the old, competing
implementation. Nothing else in the codebase referenced it after the rewrite.

## The one thing that changed after the first hand-off

The original spec (still in `docs/REWARDS.md`'s history) called for weekly
settlement at **Sunday 8:00 AM Pacific**. The user later corrected this:
weekly should settle at the **same instant as the daily reset — midnight
Pacific** — so there's only one reset time to remember, and on a Sunday the
daily and weekly periods turn over together.

That's now the implementation. `WEEKLY_SETTLE` in `lib/period.js` is
`{ weekday: 0, hour: 0, minute: 0 }`, identical in hour/minute to
`DAILY_SETTLE`. The period-boundary *logic* in `weeklyStart()` /
`periodBounds()` was already written generically against the `WEEKLY_SETTLE`
constant (never hardcoded `8`), so this was a one-constant change; the work was
updating every comment, doc line, blurb string, and test assertion that had
the old 8:00 AM number baked into its prose. Verified with a fresh six-year
boundary sweep (85,311 samples, 0 errors) and the full test suite.

If you're reading old design notes, PR descriptions, or Slack history that say
"8 AM," they predate this correction — the code and `docs/REWARDS.md` are
current.

## Verify before you trust it

```bash
npm test                              # full suite, ~97 integration + 61 reward tests
node scripts/rewards-cli.js periods   # prints the live period clock — confirm both
                                       # "daily" and "weekly" show settle time = midnight
node scripts/rewards-cli.js explain <pid>   # eligibility/rank/reward for any profile
npm run test:rewards                  # visual QA in a real browser (needs a server running)
```

One pre-existing, unrelated test failure: `SIGTERM exits with code 0 (got
null)` in `test/static-serve.test.js`. Confirmed to be a Windows platform
limitation (Node cannot deliver a real SIGTERM to a child process on Windows,
independent of any server code) — not a regression. Should pass on Linux CI.

## Where the money is, if you need to change a number

Everything reward-related is data, not scattered constants:

- Tier payouts (gold/chests/prize items per rank) → `lib/reward-catalog.js`,
  `LADDERS.daily` / `LADDERS.weekly`.
- Entry bars (`minLp`) → same file, read by *both* the ranked board and the
  payout — there is no second, more permissive filter anymore.
- Achievement goals/rewards → `lib/achievements.js`.
- Settlement times → `lib/period.js`, `DAILY_SETTLE` / `WEEKLY_SETTLE`.
  Labels (`settlementLabel()`) derive from these automatically — you cannot
  change the time without the UI copy updating too.

## Known trade-off, not a bug

Real Pacific-time midnight (with DST) replaces the old fixed UTC-8 offset. In
winter this is identical to before; in summer the reset moves from 1:00 AM
PDT to true midnight PDT — an hour earlier. This was flagged to and confirmed
by the user as the intended behavior ("reset as soon as a new day starts in
PST" → midnight, every day, DST-aware).
