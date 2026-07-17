# SpellBomb V5.1 — reactions: quick responses & animated emotes

A discreet party-game reaction layer. **Not a chat app**: there is no text
input anywhere, and no free text can transit the wire by construction.

## What players get
- A small smiley button next to Re-listen opens a compact tray: 8 default
  quick responses ("Good spell!", "Good game!", "Wow!", "Oops!", "Haha!",
  "Close one!", "Nice try!", "Uh oh!") plus every animated emote the player
  can use. A plus tile deep-links to the shop's Emotes tab.
- Quick responses appear as small white speech bubbles above the sender's
  player card; animated emotes play a one-shot animation there (~2s), then
  auto-clear. One live reaction per player, newest wins. Bubbles are
  pointer-events:none and never block gameplay.
- 11 emotes: 3 free defaults (Wave, Thumbs Up, Heart) and 8 shop unlocks
  with rarity tiers (rare / epic / legendary). Locked emotes render as
  silhouettes with a lock and rarity badge; owned ones play their animation
  in the shop preview (double-click replays). Each has a name, rarity,
  price, and animation file path.

## Security model
- Client may send ONLY send_emote { id }; the server resolves the id
  against the catalogs in lib/rules.js and broadcasts catalog text/emoji.
  A smuggled text field is discarded; unknown ids denied; ids over 32
  chars rejected outright.
- Ownership validated server-side per send. Per-player 1.5s rate limit,
  mirrored by a client cooldown bar. Broadcasts reach the sender's room
  only; spectators watch but cannot send.
- The handler reads/writes zero game state: turn, hearts, round, bomb,
  scoring untouchable from this code path (pinned by test).

## Plumbing
- SHOP.emotes (type "emote"); owned.emotes on new profiles, migrated onto
  legacy profiles, filtered against the catalog on backup restore. Buying
  an emote does NOT auto-equip; free defaults cannot be bought.
- profile_data ships quickResponses so the tray never hardcodes text.

## Tests (44 unit / 25 integration, all green)
Unit: exact default texts; custom/XSS ids rejected; smuggled text ignored;
locked-vs-owned; free defaults with zero ownership; catalog integrity.
Integration: room-only broadcast; free-text denial; per-player spam limit;
locked refusal; purchase-then-use; mid-game emote leaves game state
byte-identical with zero extra room_updates.

---

# SpellBomb V5 — bots that fight back, a leaderboard that never forgets

Drop-in over the project root. Server-only logic changes plus one client line;
no gameplay text was made smaller or slower.

## Bots
- **Visible typing.** Bot holders now stream `typing_preview` frames like a
  human keystroke-by-keystroke — text builds toward the guess, derp-tier bots
  visibly stumble (typo → pause → backspace), and a frozen bot types a few
  letters then clears instead of sitting blank until the fuse pops.
  Pure frame generator: `lib/rules.botTypingFrames` (unit-tested).
- **Buffed personalities.** Easy 50%→62% accuracy, freeze rate 16%→7%;
  Medium 78%→85%; Hard 93%→97%, and think times tightened. Every tier now
  almost always makes a visible attempt; difficulty lives in accuracy and
  speed, not silent freezes. Tier spread (easy < medium < hard) is pinned by
  tests.
- **New name pools.** Easy: 20 derp names (OopsieBot, Bonk.exe, Derp Vader,
  Potato CPU, SirTripsALot…). Medium/Hard: 20 nerd names split by eliteness
  (TerminalTim, Debug Doug… / CtrlAltElite, Algorithm Al, QuizKid3000…).
  All fit the 12-char display budget; de-duped per room as before.
- **Gauntlet warning.** Adding a 3rd HARD bot posts a lobby heads-up — the
  buffed hard tier is a real challenge now.

## Leaderboard — lifetime memory
- Eligibility is now **"has ever finished a game"** (`gamesPlayed > 0`), not
  `lp > 0`. Solo-only players were permanently invisible before because
  practice games award 0 LP; profiles were always stored forever — the board
  just refused to show them. Sort: LP → wins → correct words → last seen.
  Pure + tested: `lib/rules.leaderboardEligible` / `sortLeaderboard`.
- **Solo finish = 1 ⭐** token LP (never enough to climb by farming bots),
  so lifetime solo players aren't all tied at zero. The rewards card now
  shows it instead of "no ⭐".
- `my_rank_get` uses the same eligibility rule; the cached board still
  invalidates on every reward write.

## Cleanup / security
- Deleted the stale root `index.html` (172KB).
- **Removed a stale build accidentally nested inside `public/`** —
  `public/server.js`, `public/package.json`, `public/README.md`, and the
  whole `public/public/` tree (96 files, 7.3MB). Because `express.static`
  serves everything under `public/`, the old **server source was publicly
  downloadable at `/server.js`**. It no longer is. The live client references
  only `/audio/...`, `/css/...`, `/js/...` — verified before removal.

## Tests
- +9 unit tests: typing frames (build-up, monotonic timing, freeze choke,
  derp-vs-chad stumble rates), buffed-tier invariants, name-pool budget,
  leaderboard eligibility/sort/no-mutation. 38 pass.
- +2 integration tests against the real server: a bot holder streams typing
  frames to the room before answering; a one-time solo player appears on the
  leaderboard with rank and token LP. 19 pass.
- One legacy assertion updated: "easy misses often" (< 0.6) encoded the old
  tuning; now pinned as "< 0.7 and clearly weaker than medium."

---

# SpellBomb — gameplay/system update (drop-in)

Unzip this over your existing `spellbomb/` project root; it overwrites 8 files
and adds nothing else. **No security work was touched.** The app is served by
the root `server.js` out of `public/`, so every change lands in the files that
are actually live — the stale root `index.html`, `public/server.js`, and
`public/public/` copies were left alone on purpose.

## Files changed
- `server.js` — room-exit hardening, bots, persistent-memory fields, atomic writes
- `lib/rules.js` — pure bot logic (levels, names, plan, wrong-guess)
- `public/js/game.js` — game_over guard, mobile music default, bot lobby UI, profile stats
- `public/index.html` — add-bot bar in the lobby
- `public/css/style.css` — bot buttons / badges (difficulty colors)
- `test/rules.test.js` — bot-logic unit tests
- `test/server.integration.js` — clean-exit + bot + memory integration tests
- `test/mobile-qa.mjs` — mobile-music-default + bot-lobby-UI browser tests

## 1. Full lobby exit (no stale standings after leaving)
- `leave_room` now leaves the socket.io room **before** removing the player, so a
  departure that ends the game can't broadcast final standings back to the leaver.
- The client `game_over` handler now bails if you're no longer in a room
  (`if(!ROOM) return`), mirroring `back_to_lobby`. Opening Daily already calls the
  clean exit path; leaving fully drops you from the player list, socket room, game
  state, standings targets, and any reconnect seat (the player is spliced entirely,
  so no `connected:false` slot lingers).

## 2. Mobile music default = 10%
- On mobile (coarse pointer / mobile UA) music defaults to `0.10` when there is **no
  saved preference**; desktop stays `0.16`. A user's saved value is never overwritten.
- SFX (master) and word-voice volumes are untouched.

## 3. Persistent memory / leaderboard
- Profiles now also store `lastPlayed`, `survivals`, and `eliminations` (added to old
  profiles by migration without touching existing data). Shown on the Profile screen.
- JSON persistence is now an **atomic write** (temp file + `rename`), so two games
  finishing at once — or a crash mid-write — can't corrupt `profiles.json`.
- Postgres/JSON persistence already survives restarts. The leaderboard already ships
  Top-50 All-Time + Top-50 Today's Daily with labeled tabs and your rank when you're
  outside the top 50; daily resets by calendar day, all-time never resets.

## 4. Bots replace "Start Solo Practice"
- A lone player can no longer start (min 2). The lobby shows **Add Derpy Bot (EASY,
  green)**, **Add Nerd Bot (MEDIUM, amber)**, **Add Chad Bot (HARD, red)** — up to 8
  total (humans + bots).
- Bots are real seats: robotic avatars, funny names, colored BOT badges in the lobby,
  arena, and standings. They play the normal flow (Passed Bomb, Hot Seat, Everyone
  Spells, boss words), answering themselves on a difficulty-tuned timer: easy misses
  often and is slow, medium is beatable, hard is strong but imperfect.
- Bot games are practice: coins still flow, but LP/wins only count with 2+ humans, so
  the all-time leaderboard stays honest.

## Tests
```
npm test            # rules + integration (46 assertions, no deps)
npm run test:mobile # Playwright client suite (needs Chromium)
```
