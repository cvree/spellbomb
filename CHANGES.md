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
