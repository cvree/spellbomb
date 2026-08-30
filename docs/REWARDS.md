# Reward Drops — architecture

How SpellBomb decides what a player has earned, freezes it, and pays it out.

---

## The bug this replaced

An account sitting visibly at **#3 on the Leaderboard** opened Reward Drops and
was told **"Nothing waiting"**. That was not one bug; it was five, and every one
of them came from the same structural mistake — **two ranking implementations
that did not know about each other**.

| # | Defect | Why it happened |
|---|---|---|
| 1 | The two pages ranked different things | `rules.sortLeaderboard()` ranked **lifetime** LP (Leaderboard, header badge). `drops.periodBoard()` ranked **per-period** LP (Reward Drops). Neither page said which board it was showing, so a real #3 looked like a system failure. |
| 2 | The page could show a rank it would never pay | The live standing was built with `minLp: 0`; settlement used `minLp: 10`. A player with 0 LP was shown as **#1** and then paid nothing. |
| 3 | Ties resolved in opposite directions | `rules.js` sorted ties by `lastPlayed` **descending**, `drops.js` **ascending**. The same three tied players came out in a different order per screen — and rank moved when somebody merely opened the game, with nobody scoring. |
| 4 | Pre-existing profiles were invisible to the period boards | Profiles written before the feature had no `periods` field at all, so `scoreFor()` returned `null` and they were excluded from every board and every settlement. |
| 5 | A player away >2 periods lost what they won | Only a `live` + `previous` **pair** of period buckets was kept. Placing on Monday and next opening the game on Thursday overwrote the record before anything read it. |

Two more, found while fixing those:

- The Rewards screen had **no entry hook at all** in `onScreenShown()` — it only
  ever had data if a push happened to arrive first.
- The weekly clock ran **Monday→Sunday on a hardcoded UTC-8**, so it drifted an
  hour for the eight months a year California is on PDT, and did not settle at
  the same moment as the daily reset.

---

## The modules

```
lib/period.js          what "today" and "this week" mean, in real Pacific time
lib/ranking.js         THE ranking service — one comparator, three scopes
lib/reward-catalog.js  every tier and prize cosmetic, as data
lib/reward-ledger.js   grant rows: minted once, claimed once, kept as history
lib/settlement.js      frozen snapshots -> grants; achievement bars -> grants
lib/achievements.js    201 achievement definitions
scripts/rewards-cli.js dev diagnostics ("why am I not getting a reward?")
```

`server.js` wires them together and owns the only I/O.

### `lib/period.js`

Anchored to `America/Los_Angeles` through `Intl`, not to a fixed offset, so
PST/PDT is handled automatically and forever.

| Period | Settles | Id |
|---|---|---|
| `daily` | 00:00 America/Los_Angeles | `2026-08-02` |
| `weekly` | **Sunday 00:00** America/Los_Angeles | `2026-W30` |

Both settle at the **same wall-clock moment** — midnight Pacific — so a player
only has to remember one reset time; on a Sunday the daily and weekly periods
turn over together. The daily boundary stops the reset drifting to 01:00 in
summer, which a fixed UTC-8 offset used to do. The weekly id is the ISO week of
the period's *opening Sunday*, so ids are unique, chronological, and sort
lexicographically across year boundaries (`2026-W53` → `2027-W02`).

Nothing reads the clock implicitly: every function takes an explicit `ts`.
Verified contiguous, monotonic and round-tripping across a six-year sweep,
including both DST transitions (a spring-forward day is 23 hours, a fall-back
day is 25 — never a hardcoded 24).

`lib/rules.js` now delegates `dayKey` / `weekKey` / both countdowns here, so the
Daily Challenge, the leaderboards and every countdown share one definition.

### `lib/ranking.js`

One projection, one comparator, one eligibility rule per scope. **Every board in
the game comes from here** — the Leaderboard page, the header rank badge and
Reward Drops call the same function with the same config, so they cannot
disagree.

Scopes: `alltime` (lifetime LP, never resets), `daily`, `weekly`.

**Tie-breaking** — deterministic, total, and clock-free:

1. score desc → 2. wins desc → 3. correct desc → 4. **games asc** (the same
result in fewer games is the better run) → 5. **profileId asc**.

Step 5 guarantees a total order, so identical inputs always produce an identical
board. `lastPlayed` is deliberately **absent**: ranking on it meant your rank
could change because somebody else opened the game.

**Identity is `profile.id`.** Never a display name (two players may share one),
never a socket id (it changes every reconnect), never a cached UI row.

**Bots** have no profile, so they cannot reach a board. `isRankable()` asserts
that as a hard guard rather than trusting the absence.

Per-period scores live in `profile.seasons[type][periodId]` — a **map**, not the
live+previous pair, capped at 40 periods. Profiles written by the old
implementation are migrated in place on first read (`ensureSeasons`), additively:
lp, coins, chests, inventory, streaks and history are never touched.

### `lib/reward-catalog.js`

Every reward value, as data. Nothing in `server.js`, the client, or a test may
state an amount of its own.

**Weekly ladder** (the intended schedule, preserved):

| Rank | Gold | Chests | Prize cosmetics |
|---|---|---|---|
| #1 | 12,000 | **Ultra + 3× Golden** | the full 8-piece Champion's Regalia |
| #2 | 7,000 | **Ultra** | 6-piece Podium set |
| #3 | 5,000 | **2× Golden** | 4 pieces |
| Top 10 | 2,800 | **Silver** | 3 pieces |
| Top 25 | 1,400 | Bronze | 1 piece |
| Top 50 | 700 | — | — |

**Daily ladder**: #1 2,500 + Golden · #2 1,700 + 2× Silver · #3 1,200 + Silver ·
Top 10 700 + Bronze · Top 25 350 · Top 50 150.

Entry bars (`minLp`: 10 daily, 60 weekly) are read by **both** the board a
player sees and the board a reward is paid from — defect #2 cannot recur.

**67 prize cosmetics** across nine new types, in three prize-only pools
(`ladder`, `feat`, `season`). None is in a chest pool, none has a price, and
none affects gameplay — they are colour, flourish and identity only.

| Type | Renders as |
|---|---|
| `title` | a word under your name |
| `nameplate` | the plate your name sits on |
| `badge` | an emblem beside your name |
| `fuse` | the bomb's fuse-ring colour |
| `trail` | the pass arrow's trail |
| `boom` | the explosion flash palette |
| `victory` | the victory-screen flourish |
| `entrance` | how your card arrives in the lobby |
| `announcer` | which voice-pack variant calls the game |

Six themed sets (Champion's Regalia, Podium, Streakburn, Bookworm, Midnight Oil,
Chad Dynasty) so a weekly winner ends up looking like a weekly winner.

### `lib/reward-ledger.js`

Every reward the game owes is an immutable **grant**:

```
grantId  profileId  sourceType  sourceId  periodType  periodId
leaderboardRank  tierId  contents{gold,chests,items}
label  badge  rarity  entrants  createdAt  claimedAt  status
```

**Exactly once, four ways:**

1. **Minting is keyed.** `grantIdFor()` is a pure function of
   `sourceType:sourceId:periodType:periodId:profileId:tierId`, so a job that
   runs twice, a server that restarts mid-settle, a reconnect, or six open tabs
   all compute the *same* id — and `mint()` refuses an id that already exists.
2. **Claiming checks status, not presence.** A claimed grant stays in the ledger
   forever (it is the history the player reads). Deleting on claim — which the
   previous implementation did — is what makes a double-claim look like a fresh
   grant after a race.
3. **Claiming is atomic.** `claim()` flips the status and returns the frozen
   contents in one synchronous step with no I/O between, so a second tab
   arriving in the same tick observes `claimed`.
4. **Contents are server-minted.** The browser sends a grant id and nothing else.

Grants live on the profile document — the persisted unit in **both** backends —
so a claim mutates exactly one record and survives a restart as an
all-or-nothing write. History is capped at 120; **pending grants are never
evicted.**

### `lib/settlement.js`

When a period closes its board is **frozen into a snapshot**, and every reward
is paid from the snapshot — never from the live board. A player who renames
themselves on Tuesday cannot change what last Sunday paid.

Snapshots are safe to build **lazily** because per-period scores only ever
accrue to the *current* period: nothing can be added to a closed one, so a
snapshot built on Tuesday for Sunday's week is identical to one built at the
stroke of settlement. **That is what removes the need for a cron job that must
never miss a beat** — a player away a fortnight settles the moment they return.

A period that paid nothing is recorded in `profile.settledPeriods` so it is not
re-ranked against a large board on every page load.

### `lib/achievements.js`

201 achievements over 18 categories and all five rarity bands (28 common, 44
rare, 41 epic, 78 legendary, 10 secret; 16 hidden until completed).

Every mode has a ladder rather than a token entry or two — `rush` and
`gauntlet` are categories in their own right, fed by `foldRushFeats()` and
`foldGauntletFeats()` in `server.js` (both inside the same `fresh` guard that
protects gold and LP). The legendary band is large on purpose: it is where the
long tail lives, above the ceilings a committed player has already passed.

Seven entries are a **minimum across modes** rather than a counter —
`all_three_50` is `Math.min(dailyTotal, rushGames, gauntletRuns)` — so the bar
only moves when the weakest mode does and no amount of one mode can finish
them.

Each is a **pure function of a stats snapshot**, so progress can be recomputed
from scratch at any time and always lands on the same answer. There is no
per-achievement "claimed" flag: completing one mints a grant under
`achievement:<id>:<profileId>`, and the *ledger* is what makes it one-time.

Achievements can **cascade**: claiming a reward that grants cosmetics can
complete a collection achievement, which mints a new grant. That is intended;
each round is strictly smaller and it terminates.

---

## Storage

| | Postgres | JSON fallback |
|---|---|---|
| Profiles (incl. grants, seasons, feats) | `profiles` table, JSONB | `data/profiles.json` |
| Frozen period boards | `reward_snapshots` table, JSONB | `data/snapshots.json` |

Both are debounced 400ms and both are flushed on `SIGTERM`/`SIGINT`. The JSON
path writes to a temp file and `rename()`s over the live one, so a crash cannot
leave a half-written file.

Snapshots load **after** profiles and **before** the first connection.

---

## Live synchronisation

Sockets are tracked **by profile id**, so all of a player's open tabs stay in
step. `pushRewardState()` sends the *same payload* `rewards_get` returns, so a
pushed update and a requested one can never render differently. It fires after a
finished match, a finished Daily, and any claim; the client additionally
re-asks on open, on reconnect, on window focus, on `visibilitychange`, and when a
countdown reaches zero.

### Socket API

| Event | Direction | Payload |
|---|---|---|
| `rewards_get` | → | — |
| `rewards_data` | ← | pending, history, standings (all 3 scopes), ladders, achievements, prize catalog |
| `rewards_claim` | → | `{ id }` — **the only thing a client ever sends** |
| `rewards_claim_all` | → | — |
| `rewards_result` | ← | claimed grants, applied totals, refreshed payload, profile |
| `rewards_minted` | ← | grants created while the player was elsewhere |
| `leaderboard_get` | → | `{ scope: "alltime" \| "daily" \| "weekly" }` |
| `leaderboard_data` | ← | rows, your true rank, and `youMissing` — *why* you are not on this board |
| `my_rank_get` / `my_rank` | ↔ | all three ranks at once |

`leaderboard_get` is throttled **per scope**; a single shared bucket silently
swallowed the second request when a player flicked between tabs.

---

## The UI

Five tabs over one payload: **Ready · Daily · Weekly · Achievements · History**.

The **status rail** above the tabs always shows all three ranks side by side,
labelled. That is the direct answer to the original bug: a player who is #3
all-time and unranked today can see both facts at once.

The page is **never empty**. With nothing claimable, Ready shows the projected
reward on each live board, the distance to the next tier, and the three
achievements closest to completing.

Accessibility: a real `tablist` with roving tabindex and arrow/Home/End keys,
visible focus rings, hidden panels emptied so no invisible control is
focusable, `aria-valuenow` on every progress bar, and no horizontal scroll at
any width. Under `prefers-reduced-motion` the pointer-tilt rig never attaches,
entrance animations are off, and the claim reveal is instant.

---

## Wearing what you won

A prize is granted here and **worn everywhere else**. Every one of the nine
prize types resolves through one lookup in `public/js/game.js` (`prizeItem` →
`prizeArtOf`), so the same cosmetic looks identical on a player card, a
leaderboard row and the profile without any of those surfaces knowing what the
others do.

| Type | Where it renders | Whose it is |
| --- | --- | --- |
| `title` | under the name — arena cards, lobby list, leaderboard, standings, profile | the wearer's |
| `nameplate` | the plate behind the name, same five surfaces | the wearer's |
| `badge` | beside the name, same five surfaces | the wearer's |
| `fuse` | the burning wick + spark on the bomb | the **holder's** |
| `trail` | the pass arrow's gradient, flow and ping | the **holder's** |
| `boom` | the full-screen explosion flash | the **exploding player's** |
| `victory` | glyph rain over the trophy on the results screen | the **winner's** |
| `entrance` | how a row arrives in the lobby, and a card in the arena | the wearer's |
| `announcer` | the sfx variant + pitch of the game's calls | **yours, locally** |

**Entrances run on two surfaces with different resting transforms** — an arena
card is absolutely positioned (`translate(-50%,-50%)`), a lobby row is a flex
child (`0,0`). Rather than duplicate five animations, the resting offset is a
pair of custom properties (`--pz-rest-x` / `--pz-rest-y`) that the keyframes
read, so every frame is relative to wherever the host element sits and each
animation ends exactly there.

The lobby list is rebuilt with `innerHTML` on every room update, so the
entrance class is gated on a set of already-drawn ids (`lobbySeen`) — it plays
once per genuine arrival, not on every tick. Leaving a room clears the set.

The **final standings** are dressed from the `game_over` payload, not from the
live room: the room is re-broadcast *after* `game_over`, so reading cosmetics
back off it loses them for anyone who disconnects in between.

**Art is data, never markup.** Each catalog entry carries a small token — a
colour, a gradient pair, an animation name, a glyph — and the client turns it
into a CSS custom property, a class name from a closed set, or escaped text.
Colours are validated as literal hex/`rgb()` by `pzColor()` before they reach a
style attribute; animation names that are not in `NP_ANIMS` / `ENTRANCE_ANIMS`
resolve to no animation rather than to somebody else's class.

**Two rules a prize cosmetic may never break**, both pinned by tests:

1. *It may not hide information.* The fuse ring keeps its green→amber→red
   ramp under every fuse prize — it is the only readout of remaining time —
   and panic still overrides an equipped colour. An announcer pack bends only
   the calls in `ANNOUNCER_SFX`, never the tick engine.
2. *It may not be visible to nobody or to everybody wrongly.* Only the eight
   slots in `BROADCAST_PRIZE_SLOTS` ride on a room snapshot; `announcer` is
   local because no other client could render it. Every broadcast value is
   re-checked against the wearer's own inventory in `prizeLook()`.

Equipping happens through the **same `equip` socket event** as shop cosmetics,
from the same Equipped card on the profile — a slot with nothing won in it is
omitted entirely rather than shown as a lone "none".

### The trophy case

Prize cosmetics are excluded from the collection percentage on purpose (you
cannot buy one, so counting them would leave most players permanently
"incomplete"). The **Collection tab** ends with a trophy case so they still
have somewhere to be seen: every prize grouped by themed set, owned pieces
showing their real swatch, unwon ones locked with how they are earned, and a
completed set lit in its own accent — the only payoff for finishing one, since
`SETS` grants nothing by design.

- Nothing in the case links to a purchase. A prize with a buy path is not a
  prize; a test asserts the markup contains no `shop_buy` / `tryBuy` /
  `data-buy` / `econOf`.
- `hidden` prizes stay out of the case until owned (the secret-background
  rule), but set completion counts them — otherwise a hidden piece would
  quietly make a set read finished.
- Prizes with no set fall into a "Standalone prizes" group, so nothing in the
  catalog is silently absent.

---

## Diagnostics

```bash
node scripts/rewards-cli.js explain <pid>
```

Prints the canonical profile id, the rank on all three boards, what each would
pay, why the profile is or is not eligible, and what is waiting. Also:
`whoami`, `board <scope>`, `settle <pid>`, `close <daily|weekly> [pid]`,
`seed <pid> <lp>`, `grant <pid> <type> <rank>`, `reset <pid>`, `periods`.

Requires `SPELLBOMB_TEST=1` (set automatically) and refuses to run against a
non-local `DATABASE_URL`.

---

## Tests

```bash
npm test                # includes test/rewards.test.js (60 assertions)
npm run test:rewards    # visual + a11y QA in a real browser (62 assertions)
```

`test/prizes.test.js` (42 assertions) covers the render layer: catalog ↔ client
slot parity, every art token's animation existing in the stylesheet, what is
and is not broadcast, the colour validator against real injection payloads, the
two rules above, every surface that prints a name, entrance gating, and the
trophy case.

`npm run test:mobile` sections 21–22 cover the rewards shell and the worn
cosmetics at **360px** — whether a dressed name still fits a 96px player card,
whether an equip row overflows, whether the case scrolls sideways. (Those two
sections previously drove the pre-rebuild Reward Drops DOM and crashed the
whole suite before it reached the end; they were rewritten against the current
UI.)

`test/rewards.test.js` covers the third-place bug, board parity, period
boundaries either side of both DST transitions, Sunday-midnight settlement,
tie determinism, bot exclusion, every tier boundary, repeat settlement,
restart convergence, snapshot immutability, multi-tab claiming, JSON round
trips, achievement one-time completion, duplicate cosmetics and empty states.

`test/rewards-qa.mjs` drives the real page at desktop and phone sizes, on every
tab, with and without reduced motion, and writes screenshots to `.qa-rewards/`.

`test/server.integration.js` covers the socket contracts over the real handlers.

---

## Deployment

No manual steps. The `reward_snapshots` table is created on boot
(`CREATE TABLE IF NOT EXISTS`), and every profile field the system needs is
added additively on first read. Existing profiles keep their lp, coins, chests,
inventory, streaks and history untouched.
