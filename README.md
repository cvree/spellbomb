# SpellBomb — live multiplayer

Real-time party spelling game. One person hosts a room, everyone else joins
from their own phone/laptop with a link or a 4-letter code, and the server
keeps everyone's bomb, hearts, and timers in sync.

Two game modes share those rooms, those players, and everything around them
(reconnects, spectators, cosmetics, chests, the leaderboard):

- **💣 Spell Bomb** — the original. A word, a fuse, and a bomb that gets
  passed. Spell it or it goes off. Play it as *Passed Bomb* (one player at a
  time) or *Everyone Spells* (the same word, secret answers, one big reveal).
- **🐝 Word Rush** — sixty seconds, one seven-letter honeycomb, everybody
  racing at once. See [Word Rush](#word-rush) below.

**Pass grace period:** whenever the bomb lands on someone (a fresh round or a
pass), the server guarantees at least **3 seconds** before it can explode —
see `MIN_TURN_MS` in `server.js`. No more "I got the bomb and it just went off."

**The two gaps between turns** are `PASS_PAUSE_MS` (700 ms) and `BOOM_PAUSE_MS`
(2,600 ms), both in `server.js`, and they do different jobs. A pass is a *beat*:
the bomb moves and the next word starts before the table notices the seam. A
boom is a *moment* — the client is putting the correct spelling on screen next
to what the player actually wrote — so the room holds still long enough to read
it. `BOOM_PAUSE_MS` must outlast the compact explosion-reveal card the client
shows (2,250 ms) and stay short enough not to be an intermission;
`test/server.integration.js` pins both ends of that range.

**Live typing readout:** every `room_update` carries a `wpm` and an `acc` per
player, computed by `livePlayerWpm` / `livePlayerAccuracy` in `server.js` from
the same per-match counters the achievement feats already keep — characters
typed over the time actually spent answering (five characters to a "word"), and
passes over everything attempted. Both are `null` until there is enough evidence
to state one, and the client draws a dash rather than inventing a zero. The
client measures *your own* speed locally off your own keystrokes so it moves
with no round trip; the server's figure is the only authoritative one, and
nothing the browser measures is ever sent back to it.

## Patch notes

Every update is written down for players in the **Updates** section at the foot
of the in-game **About** page. Two files: `public/js/patch-notes.js` (the words)
and `public/js/patch-art.js` (the drawing). When you ship something, add an
entry at the TOP of `NOTES`:

```js
{
  version: "8.2",
  title: "Short name for the update",
  at: "2026-08-09T20:15:00Z",   // UTC, date AND time — shown in the reader's timezone
  intro: "One or two sentences on what this update is about.",
  notes: [
    { ico: "💣", head: "The short version.", text: "The why, in plain language." }
  ]
}
```

Write it for the person playing, not the person reading the diff — "the bomb
now moves in a circle", not "refactored `explodeBomb()`". `test/ui.test.js`
checks that every entry has a parseable timestamp with a time on it and that
the list stays newest-first. `CHANGES.md` is the separate, much longer
engineering log; the Updates section is the human-sized version.

Then give it a drawing. `public/js/patch-art.js` keys one hand-authored SVG per
`version`; a version with no entry falls back to a generic one, but
`test/ui.test.js` requires every shipped version to have its own. They are
drawn the way things get drawn in MS Paint — `shape-rendering="crispEdges"`
(no anti-aliasing), square caps and joins, flat fills from the default
16-colour palette, nothing external — and that constraint is the point, so keep
to it. Draw the update: the thing that changed, as a picture a player would
recognise. On the page, the newest entry is open with its drawing and every
older one collapses to a single row.

## Run it locally

```
npm install
npm start
```

Open `http://localhost:3000`. Anyone on your same Wi-Fi can join at
`http://<your-computer's-local-IP>:3000` (find your IP with `ipconfig`/`ifconfig`).

## Persistent storage (profiles, gold, chests, leaderboard)

By default profiles save to `data/profiles.json` on disk. **On Render, that disk
is wiped every redeploy** — so for anything you want to keep, set a
`DATABASE_URL` environment variable pointing at a Postgres database (a free
[Neon](https://neon.tech) project works well). The server creates its own
table on first boot — no migrations to run by hand.

- **No `DATABASE_URL` set** → falls back to the local JSON file automatically.
  Nothing to configure for local dev.
- **`DATABASE_URL` set but unreachable** (bad password, typo, network hiccup)
  → the server logs a warning and falls back to JSON rather than crashing.
- Once it's working, reset the database password in Neon's dashboard if it
  was ever shared or pasted anywhere outside your own `.env`/Render settings.

### Setting it up on Render
1. Create a free Postgres project at neon.tech, copy its connection string.
2. Render dashboard → your service → **Environment** → add `DATABASE_URL`
   with that connection string as the value.
3. Redeploy. Check the deploy logs for `Storage: Postgres connected`.

## Economy & chests

Everything about the progression loop — chest tables, drop odds, prices, gold
rewards, pity thresholds, duplicate values, placement rewards and the
anti-farming guards — lives in **one file**: [`lib/economy.js`](lib/economy.js).
Nothing else in the codebase invents an economy number, and the odds table the
shop renders is literally the same object the server rolls against.

**Prize cosmetics** are a separate catalog ([`lib/reward-catalog.js`](lib/reward-catalog.js)):
titles, nameplates, badges, fuse colours, pass trails, explosion palettes,
victory flourishes, lobby entrances and announcer packs. They can only be
*earned* — from a leaderboard placement or an achievement — never bought and
never rolled from a chest, and they are worn through the same Equipped card on
the profile as everything else. See [`docs/REWARDS.md`](docs/REWARDS.md) for
where each one renders and whose it is.

**Chest sources** (all server-decided; the client can never claim a placement,
a chest, or a reward):

| Source | Chest |
| --- | --- |
| 1st place, 3+ human players | 🥇 Golden |
| 2nd place, 3+ human players | 🥈 Silver |
| 3rd place, 3+ human players | 🥉 Bronze |
| Winning a 2-player match | 🥈 Silver (runner-up gets 🥉 Bronze) |
| Beating Derp / Nerd bots | 🥉 Bronze |
| **Beating the Chad Bot** | 🌀 **Ultra** |
| Completing the Daily Challenge (4+ of 7) | 📅 Daily |
| Daily streak milestones (3 / 7 / 14 / 30) | 🥉 / 🥈 / 🥈 / 🥇 |
| Collection milestones (25 / 50 / 75 / 100%) | 🥈 / 🥇 / 🥇 / 🌀 |

Bronze, Silver, Golden and Ultra chests can also be bought with earned gold.
The Daily Chest cannot be bought at any price — that is what keeps its
exclusive cosmetics meaningful.

**Guarantees, in writing:** Golden Chests always contain Uncommon-or-better.
Ultra Chests always contain Rare-or-better *and* something you don't already
own — and their table is weighted at the top of the ladder, so an
Epic-or-better lands on roughly 44% of Ultra pulls and a Legendary on better
than one in nine. Duplicates always convert to gold (300–24,000 depending on rarity and
chest tier). An Epic-or-better is guaranteed within 12 Silver/Golden/Daily/Ultra
chests, and a brand-new cosmetic within 5 chests of any type. All of it is shown
to the player in plain language in the Chests and Collection tabs.

**No dark patterns:** no timers, no chest slots, no expiry, no forced opening,
no paid currency, no fake scarcity, no countdowns, no hidden odds.

### Tuning and simulating

```
npm run sim               # 1,000 openings of every chest, dupe rates, pity behavior
npm run sim -- --n 10000  # …at whatever scale you like
```

The simulator prints average gold per chest, duplicate rates, how many chests a
full collection actually takes, whether the pity system ever fails to fire, and
a sanity check over every table. Change a number in `lib/economy.js`, re-run it,
and the whole economy re-derives.

### Tests

```
npm test              # unit + integration, including test/economy.test.js
npm run test:shop     # Playwright: the real shop UI + chest cinematic in a browser
npm run test:featured # Playwright: the Featured storefront + the hidden daily reveal
npm run test:mobile
npm run test:arena    # Playwright: the top-center exclusion corridor, every player count
npm run test:board    # Playwright: fuse anchoring, and the board at 90/100/110% zoom
npm run test:timer    # Playwright: the Everyone Spells countdown, against the real server
npm run test:rush     # Playwright: the Word Rush board, the escalation, and the results show
npm run test:lobby    # Playwright: the reactive lobby + the live WPM/accuracy readout
npm run test:salvo    # Playwright: "open all chests" opening every chest on one frame
npm run test:lb       # Playwright: the leaderboard's controls, keyboard walk, and that its cues actually reach the audio graph
npm run test:screens  # Playwright: every screen's own arrival cue, accent, bloom and spotlight (and that reduced motion drops the light, not the sound)
```

`npm test` covers Word Rush twice over: `test/word-rush.test.js` pins the pure
rules (the scoring curve, the heat ladder, the announcer's lines, the awards,
the wall) *and* re-validates all 260 shipped honeycombs against the rules they
claim to obey — seven distinct letters, no S, a real pangram, every answer
actually playable on its own board. Generated data is exactly the kind that
rots silently, so it is checked in the same run as the code that reads it. The
Word Rush section of `test/server.integration.js` then drives the real
lifecycle: it pins a board, plays a round, ends it early through the same
functions the timer would have called, and asserts on what the live code
produced — including that no payload sent to the room during a live round
contains anybody's word.

`test:board` is the regression guard for two bugs that were the same bug twice:
a value measured once against a fixed-size layout, then left behind when that
layout started scaling. It asserts the fuse's pivot lands on the bomb's cap at
every size, animation and skin, and that the gameplay screen fits the viewport
at the CSS dimensions a real browser reports at 90 / 100 / 110% zoom on
1366×768, 1920×1080 and 2560×1440 — 100% being the one the layout is tuned for.

`test:timer` is the odd one out: it boots `server.js` for real rather than
stubbing the socket, plays an actual Everyone Spells round in a browser, and
samples the shipped timer bar across it — three times, with the *browser's*
clock left alone, put five minutes behind the server and five minutes ahead.
The mode's countdown is drawn from a server timestamp, so a disagreement
between the two clocks used to freeze the bar at a flat 100% (or 0%) for the
whole round, and a stubbed single-clock harness cannot see that at all.

### Secret name codes

Type one of these into the home screen's name box and create (or join) a room.
The grant lands the moment you're seated, the header updates on the spot, and
the game says what it gave you. **These are live in production** — they are
secrets to be found, not dev tools.

| Name | What it does |
|---|---|
| `bugatti` | +100,000 gold. No cap, every time. |
| `moneyman` | +50,000 gold, every time — one Ultra Chest's worth at a time. |
| `jackpot` | +5 of every chest type. |
| `bigchest` | +2 of every chest type. |
| `badluck` | Arms both pity counters one below their guarantee, so the next eligible chest is a guaranteed epic+ **and** a guaranteed new item. |
| `chadslayer` | Credits a Chad Bot win — Ultra Chest eligibility and the Ghost Jig emote, without beating one. |
| `onfire` | Sets the daily streak to 29, dated yesterday, so today's Daily pays the 30-day milestone. |
| `collector` | Every cosmetic in the catalog, and the collection milestones that reaches — a 100% collection, and a state where every chest item is a duplicate. |
| `veteran` | Unlocks every emote. |
| `broke` | Sets gold to zero, chests and cosmetics untouched. |

The pours (`bugatti`, `moneyman`, `jackpot`, `bigchest`, `chadslayer`) stack —
use one twice, get it twice. The rest set a value, so a second use lands where
the first one did.

**No code can touch the leaderboard.** That is not a convention each code is
trusted to keep — `applyNameCode` in `server.js` snapshots every field a board
is built from, runs the code, and puts those fields back, so a code that
touched one is silently undone. The fields are read off `lib/ranking.js`
rather than guessed: `lp` (the all-time score), `seasons` (every period score
*and* its entry bar), `gamesPlayed` (all-time eligibility), and `wins` /
`totalCorrect` (the `compareRows` tiebreakers, which move a real rank).
It matters because a placement is not just a number — `settleRewards` mints
real prizes from it, so a code that nudged a tiebreaker would be paying
people.

That rule is why `veteran` grants its emotes outright, through the owned list
`emoteUnlocked()` already honours, instead of faking the wins, games and words
they are gated on: it delivers the full tray without inventing a single stat
the board can see. The old `topdog` code, which existed only to put LP on the
ladders, is gone for the same reason.

Both halves are pinned by tests. `test/server.integration.js` runs with the
flag off — the production configuration — and proves the live codes *do* fire,
that `resetme` does *not*, and that no code moves a board field.
`test/dev-cheats.test.js` turns the flag on and pins what each code actually
does, plus the same leaderboard invariant from the other side. To add one, put
it in `NAME_CODES` in `server.js` — the call site, the toast and both tests all
read that table.

#### Dev-only (`ALLOW_TEST_CHEATS=1`)

```
ALLOW_TEST_CHEATS=1 npm start
```

| Name | What it does |
|---|---|
| `resetme` | Wipes the current profile back to brand-new, for testing first-run onboarding again. |

`resetme` is deliberately **not** rolled out: it is irreversible, and a real
player who happened to type it as a name would lose everything. It is also the
one code allowed past the leaderboard guard — a reset has to be able to zero
its own board fields — which is safe because it only ever erases the player who
typed it and can never lift anyone *up* a ladder.

## Moving your profile to a new device

Profile → **🔑 Transfer code** shows a code (your profile's ID). On a new
phone or browser, paste that code into **Link existing profile** on the same
page. This *replaces* the profile on the new device with the one from the
code — it doesn't merge the two, so treat the code like a bearer token and
only share it with yourself.

## Get a real link you can send to friends anywhere (not just same Wi-Fi)

You need the server reachable on the public internet. Easiest options, free:

### Option A — instant, no signup (great for a one-off game night)
```
npm install
npm start
# in a second terminal:
npx localtunnel --port 3000
```
It prints a public URL like `https://short-name.loca.lt`. Send that link —
friends open it, type a name, and create/join a room. Keep both terminals
running for the session.

### Option B — a real hosted deployment (stays up, reusable link)
1. Push this folder to a GitHub repo.
2. Go to [render.com](https://render.com) → New → Web Service → connect the repo.
3. Build command: `npm install`. Start command: `npm start`. Free tier is fine.
4. Deploy — Render gives you a permanent URL like `https://spellbomb.onrender.com`.

Railway.app and Fly.io work the same way if you prefer those.

### The GitHub Pages front door (a second address that shares everything)

`pages/` is a single static page published to GitHub Pages by
`.github/workflows/pages.yml`. It is **not** a second copy of the game: it
loads instantly from GitHub's CDN, pings the Render server's `/healthz` to wake
it from a free-tier nap (showing a hand-drawn sleeping bomb meanwhile), and
then forwards the player to it — carrying `?room=CODE` along, so an invite
link works from either address. Because there is only ever one game server,
both addresses share the same rooms, profiles and database automatically.

Why not run a second server against the same database instead? Because each
server holds every profile in memory and writes whole profiles back
(`initStorage` / `flushProfiles` in `server.js`), two live servers would
silently overwrite each other's coins and chests, and players on different
servers could never be in the same room.

Setup, once: repository **Settings → Pages → Source: GitHub Actions**, then
push to `main` (or run the workflow by hand). The server address lives in one
`<meta name="spellbomb-server">` tag at the top of `pages/index.html`.
GitHub Pages on a *private* repository needs a paid GitHub plan; the same
`pages/` folder also deploys as-is to Netlify or Cloudflare Pages for free.

## Twitch Chat plays (the chat seat)

A host types their Twitch channel into the lobby's **Let your Twitch chat
play** box (or opens a **Stream room** from the home screen, which focuses it)
and a player called **Twitch Chat** sits down. Everything lives in
`lib/twitch.js` (connection, parsing, the vote) and the "TWITCH CHAT SEAT"
section of `server.js` (the seat in the game); the client is
`public/js/twitch-ui.js`.

- **Read-only and anonymous.** The server joins the channel's chat with
  Twitch's documented anonymous `justinfan` login over TLS. No account, app
  id, token or secret — nothing to configure, and the code never sends a chat
  message, so it cannot post in anybody's channel. One connection per channel,
  shared by every lobby linked to it, reconnecting with backoff; it closes the
  moment the seat is kicked or the room ends.
- **Chat's turn is a vote, not a race.** Each viewer's latest message is their
  vote; the most popular spelling is submitted and judged by the same
  `submitAnswer` as everybody else. It locks on a clear majority of a real
  crowd, ~4 s after a small chat's first vote, or 0.9 s before the fuse, and
  ties go to whoever proposed that spelling first. A chat of 5 and a chat of
  50,000 are both one fair seat.
- **Stream delay is given back.** Chat's own fuse is `CHAT_DELAY_MS` (5 s)
  longer and the word is spoken a second time ~2.6 s in, because viewers hear
  it through the stream. In Everyone Spells the shared clock stretches by
  `CHAT_ES_DELAY_MS`, and chat's spellings stay sealed (a vote count, never
  letters) exactly like a human's answer. In Word Rush chat hunts words too, at
  one attempt per `CHAT_RUSH_GAP_MS`.
- **The crowd.** On anybody else's turn, chat messages that say BOOM or SAFE
  (and a few synonyms) feed a tug-of-war meter on the board.
- **Rewards.** The seat is a bot to every reward rule — no profile, never the
  host, never counted as a human, so it cannot pad a podium. Beating it pays
  what beating a practice bot pays.
- **Local testing.** With `ALLOW_TEST_CHEATS=1` the host can call
  `socket.emit("dev_twitch_say", {user, text})` to speak in the linked chat
  without a stream. `test/twitch.test.js` covers the parser, the vote, the
  hub (against a fake IRC socket) and the seat end to end.

## Playing inside Discord (the Activity)

SpellBomb runs as a **Discord Activity**: start it in a voice channel and
everybody in that channel lands in the same lobby, with no name to type and
no code to read out.

**It is not a separate game.** The Activity *is* this client — same
`public/index.html`, same `game.js`, same Socket.IO protocol, same server,
same rooms. A Discord lobby has an ordinary 4-letter room code shown in the
lobby like any other, so:

- a friend who isn't in the voice channel (or isn't on Discord at all) can
  join the same match from the website with that code;
- a Discord player can type a *web* player's code and join **their** room
  instead;
- host settings, chests, gold, the leaderboard and the Daily are one shared
  world — there is no "Discord economy" and no separate ranking.

That compatibility isn't a feature bolted on the side. It falls out of there
being exactly one server and one kind of room: `discord_room` in `server.js`
ends in the same `joinRoom()` the website's Join button does.

### What's different inside Discord

| | Website | Discord Activity |
|---|---|---|
| Who you are | a name you type | your Discord display name |
| Your profile | random id in this browser's storage | `dc_<your Discord user id>` — follows the **account**, so it survives a new device or a cleared cache |
| Getting into a room | create one, or type a code | the voice channel's lobby, automatically |
| Sharing | the URL in the address bar | `SITE_URL` + the room code (Discord's own URL is unreachable from outside) |

Because a Discord user id is *public*, a `dc_` profile is only ever handed
over to a socket that has presented an identity token **this server signed**
(`lib/discord.js`, enforced by `guardPid()` in `server.js`). Guessing
somebody's snowflake gets you nothing.

### Setting it up

1. **Deploy the game somewhere public over HTTPS** (see the Render option
   above). Set `SITE_URL` to that address — inside Discord it is the only
   address the game knows how to share with people outside the channel.
2. In the [Discord developer portal](https://discord.com/developers/applications),
   create an application. Copy its **Application ID** and, under **OAuth2**,
   its **Client Secret**.
3. Set both on your host (Render → Environment; never in the repo):
   `DISCORD_CLIENT_ID` and `DISCORD_CLIENT_SECRET`. Redeploy.
4. In the portal, open **Activities → Settings** and enable the Activity.
   Under **URL Mappings**, map the root prefix `/` to your host
   (`spellbomb.onrender.com` — hostname only, no scheme).
5. Under **Activities → Settings**, set the supported platforms (desktop
   and/or mobile) and save.
6. Open a voice channel → the rocket/activity button → your app. Check
   `GET https://your-host/api/discord/config` first if it doesn't appear:
   it should report `"enabled": true`.

Nothing above is required to run the game normally. With the two variables
unset, `/api/discord/config` reports `enabled: false`, the client never
loads a byte of the Discord SDK, and the website behaves exactly as it did.

### How it works, and the one piece of plumbing worth knowing

Discord doesn't serve the Activity from your domain — it serves it from
`https://<application id>.discordsays.com` and proxies requests through to
you. The documented way for the page to reach its own backend through that
proxy is a `/.proxy` path prefix, so inside Discord the client asks for
`/.proxy/socket.io` and `/.proxy/api/discord/token`.

The server **strips a leading `/.proxy` off every incoming request** before
anything else sees it (`PROXY_PREFIX` in `server.js`). Both spellings reach
the same routes, the same static files and the same Socket.IO handshake, so
no route, no cache rule and no test has to know Discord exists. It is done by
wrapping the HTTP server's `emit` rather than with a middleware, because
Socket.IO matches its own path on the raw request — including the WebSocket
upgrade, which never reaches Express at all.

The client half is `public/js/discord.js` (`window.SBDiscord`). It answers
"are we in Discord?" synchronously from the `frame_id` query parameter
Discord adds to the URL, and does the slow part — the SDK handshake and
OAuth — in the background. Every failure path ends at the ordinary home
screen with an honest message rather than a spinner: a degraded Activity
that still plays beats a blank iframe.

`test/discord.test.js` boots the real server twice (with and without
credentials) and puts a Discord player and a website player in one lobby.

## Word Rush

Everyone gets the **same seven letters** with one required centre letter, and
for **sixty seconds** the whole room races to find as many words as they can at
the same time. No turns, no elimination, nobody watching somebody else's fuse.

**The rules**

- every word must use the centre letter, and be at least **4 letters** long
- letters may repeat as often as you like
- longer words are worth much more: 4 letters is 10 points, 9 is 110, and it
  keeps climbing from there
- a word using **all seven letters is a PANGRAM** — a flat +150 on top, which
  is more than any single word is worth
- finding words back-to-back builds a **COMBO**. Every rung has a name — NICE,
  SWEET, ON FIRE, BLAZING, UNREAL, UNSTOPPABLE, SPELLBOUND — and from the
  fourth word it is also a multiplier, up to ×3, which applies to the pangram
  bonus too. The combo decays on the clock, never on a wrong guess, so typing
  fast and missing costs you nothing but time
- **the board is an instrument.** Every seat owns a note — the six petals
  climb left-to-right, top-to-bottom, and the centre letter is the root an
  octave below, because it is the letter every legal word opens on. Typing
  plays those notes, and a word you find is played BACK as a melody: its own
  letters, in the order you spelled them, in time with the ripple crossing the
  honeycomb. TAIL and PLATINUM are different tunes and nobody wrote either of
  them. This is only possible because there is no shuffle: a seat that never
  moves can own a note that never moves
- **no two boards sound the same.** Each board rolls its own performance — the
  instrument (mallet, glass, harp, music-box), the key, and how a word is
  spread in time — seeded by the puzzle id, so every screen in the room is
  playing the same instrument at the same moment. The roll changes how a board
  is played and never how loud it is
- **the box tells you what you are typing is worth.** The number climbs as the
  word grows, the border warms with it, and the whole box turns gold the moment
  you have used all seven letters — PANGRAM, before you have committed to
  anything. It is arithmetic on *your* letters against the scoring table, never
  a hint: a real word and a nonsense word of the same shape are told exactly
  the same thing, so it says nothing about what this board contains
- **the ladder is the reason to keep typing when you are losing.** It measures
  you against the BOARD, not the other players — Warming Up → Solid → Sharp →
  On Fire → Wicked → GENIUS → LEGENDARY — so it keeps paying out to somebody
  in last place having a great minute. The rail names the rung you are on, how
  many points to the next one, and fills through the *current* rung so there is
  always a finish line inside reach
- **you feel the room race you.** Every word somebody else finds pulses their
  row on the scoreboard — a count, never a letter — so the fifteen seconds
  where you cannot see a word are full of other people finding them instead of
  being dead air. Your own place changing gets called by name in both
  directions: "YOU PASSED BOB", "MIA JUST PASSED YOU"
- **the combo bar is time, not length.** It fills the instant a word lands and
  drains toward the moment the streak dies, so the thing on screen is how long
  you have left rather than how well you have done. The last fifth turns red,
  and when it runs out the combo is announced as gone rather than quietly
  vanishing. Every rung climbs one step of a scale, so a run is countable by ear
- **there is no shuffle, on purpose.** The seven letters arrive in the server's
  order and stay exactly where they are, on every screen in the room, for the
  whole round. That is what makes "how did you not see it in the top-left" a
  sentence anyone can say — the moment two boards read differently, everybody is
  playing a private game that happens to share a word list
- a match is **3 rounds × 60s** on three different honeycombs with cumulative
  scores (a 1-round quick match is a setting away). Because every round is
  worth full points, round three is genuinely winnable from behind

**What the room can see, and when.** During a live round everybody sees scores,
word *counts* and pangram *counts* — never a letter of anyone's actual answer.
The announcer calls the race by name ("BOB TOOK THE LEAD!", "MIA FOUND A
PANGRAM!", "2 POINTS SEPARATE THE TOP TWO!") while the ranks physically swap
places. At 0:00 the bomb goes off, every answer locks, and the results become a
show: scores counting up while players reorder underneath them, a podium, the
winner's celebration in their own cosmetics, awards for everybody (Pangram
Hunter, Word Machine, Longest Word, Rare Find, Perfect Run — and a couple you
would rather not be handed), and finally the shared **word wall**: what
everyone found, what only you found, the biggest words in the room, whether
anybody got the pangram, and the great words the whole room walked past.

**The opening.** A match starts with a short film (`public/js/rush-fx.js`),
and it is deliberately not a title card: the seven letters you are about to
play fly out of a storm of letters into their real seats, the centre ignites,
and a strip underneath names what is hiding in this board. Palette, arrival,
screen effect and copy are rolled fresh every time. It is **deadline-driven,
not duration-driven** — the server starts the clock at a fixed instant, so the
film reserves the 3·2·1 out of the intro budget first and fits into what is
left; too little left (a late join, a slow load, a resync into a live round)
and it declines to play rather than truncating. Any input skips it, reduced
motion never sees it, and the round starts on time on every path.

**And the film does not end — it becomes the board.** Its last act is a
handoff: the seven letters fly onto the seats the live honeycomb is actually
using (measured off the real element, so it is right at every size), the board
comes up to meet them, and what dissolves is the picture while the thing is
left. The match then **keeps the colour it was opened in** — the rolled palette
stays on `#screen-rush` for the whole minute, so the centre letter, the clock,
the fuse, the countdown, the rings and the word box are all the colours the
letters arrived in, and the letterbox stays down across the 3·2·1 and goes up
once, on GO, which is also the frame you may start typing in. Two things never
follow the roll: the last ten seconds are red and GO is green, because a signal
that changes colour between matches is one you have to re-read instead of
recognise. The flight is paid for out of the film's own budget, so the
countdown reserve is untouched; a match with no film gets the mode exactly as
it was, down to the honey.

**Where it lives**

- `lib/word-rush.js` — the rules engine. Pure: scoring, the combo (the
  multiplier, the named rungs, and the instant a streak expires), the
  announcer, the awards, the word wall, the bot schedules. Nothing in it can
  reach a socket, which is why "who won" is a unit test rather than an
  argument. The combo's deadline is sent as an absolute instant on the room's
  clock rather than as a duration, so a slow connection is never quietly
  granted extra heat.
- `lib/rush-puzzles.js` — **generated data**, 260 pre-built honeycombs, each
  carrying its complete answer list. Do not edit by hand.
- `scripts/build-rush-puzzles.js` — the generator. Documents the dictionary
  (SCOWL levels 10/20/35 via the `wordlist-english` devDependency, unioned with
  SpellBomb's own bank minus its proper nouns), the quality bar every board has
  to clear, and the two house rules borrowed from the genre: no **S** on any
  board, and a four-letter minimum. Deterministic — re-running it without
  changing the inputs reproduces the same book. `node scripts/build-rush-puzzles.js`
- the Word Rush section of `server.js` — the authority: the clock, validation,
  scoring, rankings, results, rewards, reconnect and spectator catch-up.
- `public/js/word-rush.js` + the `#screen-rush` / `#screen-rush-over` screens —
  the client. It owns the fireworks and none of the facts.
- `public/js/rush-fx.js` — the match opening, and the handoff that turns it
  into the live board. Pure decoration over the wait in front of a round: it
  can decline to play, be skipped, or fail to load, and the round opens
  identically. The handoff refuses rather than guesses — no destination, a
  different number of seats, or a destination with no box (a screen nobody is
  on) all fall back to the plain fade. Never called on the critical path.
- the Word Rush section of `public/js/audio-core.js` ("THE BOARD IS AN
  INSTRUMENT") — the mode's whole score as pure data: the seats, the four
  instruments, the phrasings, the per-board performance, and a cue for every
  beat (a keystroke, a word, a pangram, each of the five ways to be wrong, and
  each of the last ten seconds). Rendered by `AudioFX` in `game.js`, asserted
  in Node by `test/audio.test.js` — 820 cue variants swept for key, voice and
  level, so a board a player can actually be dealt is a board that has been
  tested. **Note for anyone adding sound here:** `AudioFX` is a top-level
  `const` in a classic script, so it is NOT on `window` — reaching for
  `window.AudioFX` returns undefined and silently swallows the call, which is
  how this mode came to ship completely silent. `client-ui.test.js` pins it.

**Rewards.** A rush match pays through exactly the same economy as any other:
the same placement table, the same chest ladder, the same anti-farm gate, the
same idempotent ledger key. Only the definition of "playing" differs — words
found instead of turns survived — and that mapping happens once, in
`applyRushGuess`, by writing to the counters the rest of the server already
reads.

## How multiplayer works

- `server.js` is authoritative: it owns rounds, hearts, the fuse timer, and
  word selection, and pushes state to every client over Socket.IO.
- In Passed Bomb the bomb always moves **one seat clockwise**, whether the
  word was spelled or blown. Seats are the `room.players` order, which is the
  order the arena draws them in, so the path on screen is the path the server
  walks (`nextAlive` in `server.js`). Eliminated and disconnected seats are
  skipped; only the very first holder of a match is drawn at random.
- Clients (`public/index.html`) only send intents (join, start, type a
  guess, request repeat) and render whatever the server broadcasts — so
  everyone always sees the same bomb at the same time, even on different
  devices/networks.
### What the server does and does not hide

Being precise about this, because an earlier version of this README claimed
the word was sent "only to whoever's turn it is", and that was not true.

**The server is authoritative** for rounds, hearts, the fuse, word selection,
grading, placements, gold, LP, inventory, chests and every reward. A client
sends intents; it cannot claim an outcome. That part holds.

**The word is read by a studio voice, and in Everyone Spells it never travels as text.**
Every word in the bank is pre-recorded on the server (see *Word voices* below).
When a word is dictated, the server sends a random, short-lived token; the
browser fetches the audio for that token from `/api/voice/say/<token>` and
plays it. There is no endpoint that maps a word to its audio (apart from a few
fixed Settings sample words), so the clips cannot be fingerprinted in bulk.

| Mode | Who is graded on the word | What goes over the wire |
| --- | --- | --- |
| **Passed Bomb** | the holder only | token **and** text. The holder needs the text for the per-letter typing sounds; non-holders draw a different word on their own turn, so reading this one wins them nothing, and it lets a player who picked *Device voice* hear it. |
| **Everyone Spells** | *everyone, simultaneously* | **token only.** Everyone hears a studio voice, even players who picked *Device voice*. The text is sent only if a word somehow has no recording, so the round still works. |
| **Daily / Gauntlet** | you, solo | token and text (solo practice, the word is yours). |

A very determined player could still run speech recognition on the audio;
that is the same position every listening game is in. The **all-time LP
ladder**, the one competitive surface, is fed by Passed Bomb placement, and is
additionally gated behind a minimum match duration and turn count so it cannot
be farmed by fast scripted loops.

**Client backups cannot mint anything.** The browser keeps a snapshot so a
player survives a server wipe, but it restores *cosmetics only* — catalog
-filtered ownership and equipment. Gold, LP, wins, games played, streaks and
lifetime stats are never taken from it, because an unsigned client blob is
indistinguishable from a forged one. Set `DATABASE_URL` if you want currency
and ladder position to actually survive a redeploy.

## Word voices

Every word is read aloud by a pre-recorded studio voice instead of whatever
voice the player's browser happens to have. The recordings are made offline
with [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M), an open-weight
text-to-speech model under the Apache 2.0 license: free to use in the game,
no account, no API bill, and it runs on an ordinary CPU.

| Voice | Reads English with | Reads the Spanish pack with |
| --- | --- | --- |
| **Aria** (default, the house voice) | `af_heart`, Kokoro's best-rated voice | `ef_dora` |
| Michael | `am_michael` | `em_alex` |
| Emma (British) | `bf_emma` | `ef_dora` |
| Device | the browser's own voice, picked in Settings | the browser's Spanish voice |

Players pick under **Settings → Reading voice**. Clips are trimmed, levelled
to the same loudness, and stored as one MP3 pack per voice in `voices/`
(`<voice>.bin` + a `<voice>.json` index of byte ranges); `lib/voice.js` serves
them. The client side is `public/js/word-voice.js`.

**After adding words to the bank**, render the new ones (only missing words are
rendered, a few minutes for a handful). `test/voice.test.js` fails until every
word has a recording in the house voice:

```
python3.12 -m venv /opt/kvenv && /opt/kvenv/bin/pip install kokoro soundfile "misaki[en]"
apt-get install espeak-ng ffmpeg
node scripts/word-voice-list.js > /tmp/words.json
/opt/kvenv/bin/python scripts/build-word-voices.py /tmp/words.json --prune
```

If a word is read wrong, add how to *say* it to `SAY` in
`scripts/build-word-voices.py`, delete it from the packs (or pass `--force`),
and render again.

## Player data, and deleting it

Two published documents, both plain files in `public/` and both served on clean
URLs by `server.js`: [`/privacy`](public/privacy.html) and
[`/terms`](public/terms.html). They are linked from About and from Settings,
listed in `sitemap.xml`, and deliberately self-contained — no stylesheet, no
script, no font, no network request of any kind, so a policy page renders for a
portal reviewer on a dead connection and can never break when the game's CSS
changes.

What the game actually holds is short: a random ID the browser generated, the
display name the player typed, and their progress. No email, no password, no
age, no location, no cookies (not one — check `test/privacy.test.js`), no
third-party analytics and no ad network. The player's IP is counted in memory
for the connection cap and is never written to storage or to a log.

**Settings → Your data → Delete everything** is real and it is the thing the
policy promises. It removes the profile from memory *and* from whichever
backend is live, and clears every `spellbomb_*` key in the browser — including
`spellbomb_profile_backup`, which exists to resurrect a profile after a server
wipe and would otherwise undo the deletion on the next page load. Frozen
leaderboard rows are **anonymised, not removed**: the id and name go, the rank
and score stay, because other players were paid from that board and renumbering
a closed period would change what they earned.

`test/privacy.test.js` holds the documents to the code — it asserts the pages
make no outbound request, that the specific claims (no cookies, no trackers, no
free-text chat, no IAP) are true of the source as it stands, and it drives the
real server to prove erasure erases. If a change makes the policy untrue, the
suite fails and both get fixed in the same commit.

## Settings (host-only, behind the lobby's ⚙️ Match settings button)

They used to be a permanent second column in the lobby, about three times the
height of the roster beside them — which is why the two halves of that screen
never balanced. They are the same controls in the same order, in a sheet, one
button away. Anyone in the room can open it; only the host can move anything,
and the match ticket at the top of it is how everybody else finds out what they
are about to play.

**Game mode** comes first, and it decides which of the rest are even shown:
picking 🐝 Word Rush leaves one setting (Match length: 1 or 3 rounds) because
none of the others mean anything in it — there are no hearts, no turns and no
difficulty ladder in a race against a clock. Everything below is 💣 Spell Bomb.

Hearts (1–5) · Turn Style (Passed Bomb / Everyone Spells) · Starting Level
(Easy/Medium/Hard/Evil — where the tier ladder begins) · Difficulty
Growth (Slow/Normal/Fast/Evil — how fast it climbs from there) · Chaos
Events (Off/On, **off by default**) · Word Category
(Normal/Meme/School/Medical/…and more).

Turning Chaos Events on does one extra thing: it makes the 🎯 difficulty pill
in the header a live control for the host, who can then move the room's word
difficulty mid-match. With chaos off, the difficulty ladder only ever climbs,
and it climbs only because of how the room is playing — that promise is exactly
what the switch is agreeing to suspend.

The bomb timer is fixed to its default ("mostly hidden"). Hot Seat, Ghost
Mode, and Streamer Mode were removed to keep the lobby simple.

One player in the room = solo practice automatically (no elimination
opponents needed — the "last player alive" is just you surviving rounds).

### Per-player settings (the ⚙️ Settings page)

Volumes, music, bomb ticks, dyslexia-friendly text, screen shake, the living
background, the **Word Length Helper** — and the **word voice**. The last one is a live list of the
voices installed on the player's own device (`speechSynthesis.getVoices()`),
grouped by language, stored as a `voiceURI` in `localStorage` and re-resolved
on every spoken word. A stored voice the current device does not have falls
back to Automatic without losing the preference, so the same profile can be
opened on a phone and a laptop with different voice packs.

**Word Length Helper** (`spellbomb_word_length_helper`, **off by default**) is
the one that changes how the game plays for the person who sets it. On, the
hint line prints `7 letters` and the strip above the answer box draws one empty
tile per letter, filling in as you type — what every player used to get with no
say in it. Off, neither exists: the word's length is not published to the
active answer UI at all, in Passed Bomb, Everyone Spells or the Daily. Anything
that isn't the exact string `"on"` reads as off, so a browser that has never
seen the toggle gets the unassisted game.

It is deliberately **not** a room setting. It lives entirely in the client, the
server knows nothing about it, and it is absent from `settings-schema.js` — one
player turning it on cannot make the round easier or harder for anyone else at
the table, which is the same rule the "see the word" accessibility mode follows.
Round *state* is not part of it: `answer in`, `not sent` and `2/3 answered`
still reach the player with the helper off, because those describe what the game
is doing rather than what the answer is.

## Production hardening

Everything below is opt-in via environment variables — the zero-config
defaults keep every hosting method this README documents (same-machine LAN
play, localtunnel, Render, Railway, Fly.io, all with unpredictable or
dynamic origins) working exactly as before.

| Env var | Default | Effect |
|---|---|---|
| `DATABASE_URL` | unset (JSON file) | Postgres connection string — see above. |
| `ALLOWED_ORIGINS` | unset (`*`, wide open) | Comma-separated origin allowlist for Socket.IO's CORS. Set this to your real domain(s) in production. |
| `ADMIN_TOKEN` | unset (`/api/stats` disabled) | Shared-secret token gating the `/api/stats` operational endpoint (live room/connection counts, join-source counters, storage backend — no third-party analytics SaaS, nothing shipped to a vendor). Query it with `?token=...`. |
| `ALLOW_TEST_CHEATS` | unset (off) | Unlocks the dev-only half of the [secret name codes](#secret-name-codes) — currently just `resetme`, which wipes a profile irreversibly. The live codes need no flag. Leave this unset in production. |
| `PORT` | `3000` | HTTP port. Render/most PaaS set this for you. |
| `TRUST_PROXY` | unset (off) | **Set this to `1` on any host that terminates TLS in front of the process** (Render, Fly, Railway, a reverse proxy). The per-IP socket cap reads the raw socket address by default, which behind a load balancer is *the balancer* for every player — turning a 40-sockets-per-player cap into a 40-sockets-per-server ceiling that silently disconnects everyone after the fortieth. With it on, `clientIp()` takes the **last** hop of `X-Forwarded-For`, which a client can prepend to but cannot truncate. Leave it unset for LAN/local play, where the socket address is the honest one. |
| `FORCE_HTTPS` | unset (off) | `1` redirects plain http to https (308) and sends HSTS on secure requests. **Off by default on purpose:** the LAN setup above is plain `http://<your-ip>:3000`, and defaulting this on would break it. Turn it on for a real public deploy. |
| `SITE_URL` | unset | Canonical origin, e.g. `https://spellbomb.onrender.com`. Makes `og:image`/`twitter:image` absolute (relative ones don't render in most link unfurlers, Discord's included) and adds `rel=canonical`. `robots.txt`/`sitemap.xml` fall back to the requesting host when it's unset. |
| `FRAME_ANCESTORS` | `'self' https://discord.com https://*.discord.com https://*.discordsays.com` | Who may embed the game in an `<iframe>`, via CSP. The Discord entries are what let the Discord Activity load the client; set to `'self'` to forbid outside embedding entirely. |
| `DISCORD_CLIENT_ID` | unset (Activity off) | Your Discord application id. Public — it is shipped to the client and appears in the Activity's own URL. |
| `DISCORD_CLIENT_SECRET` | unset (Activity off) | The matching OAuth2 client secret. **Never leaves the server**: it exists only to turn the SDK's one-time code into an access token, and to sign the identity tokens a socket presents. Both variables must be set for the Activity to work — see "Playing inside Discord" above. |

**Security headers:** `X-Content-Type-Options`, `Referrer-Policy`,
`Permissions-Policy` and a `frame-ancestors` CSP on every response.
Embedding is governed by that CSP rather than `X-Frame-Options`, which has no
syntax for "this origin *plus* Discord" — shipping both would be
contradictory. The CSP is deliberately `frame-ancestors`-only: a full
`script-src`/`style-src` policy needs an audit of the page's inline styles and
the WebGL vendor libs first, and a wrong one fails silently in a player's
browser.

**Caching:** `index.html` is never cached (`no-cache`), and the `/js` and
`/css` URLs it references are stamped with `?v=<hash of those files>` and
served `immutable` for a year — so a deploy changes the URL, and a returning
player can never run last deploy's `game.js` against this deploy's server.
Media that doesn't change between deploys (`/audio`, `/fonts`, `/vendor`) is
cached for a month; art that might (`/icons`, `/img`, `/assets`) for a day.
No build step: the hash is computed at boot. See `ASSET VERSIONING` in
`server.js`.

**Dependencies:** `.github/dependabot.yml` opens weekly update PRs (npm +
pinned GitHub Actions), and CI fails on a known high/critical advisory
(`npm audit --audit-level=high`). Turning on GitHub's free **secret scanning**
is a one-click repo setting (Settings → Code security) and is worth doing —
it's the one item here that can't live in the repo.

**Health check:** `GET /healthz` returns `{status:"ok",uptime}` with no DB or
room dependency, so it stays fast and green even if storage is degraded.
`render.yaml` already points its `healthCheckPath` here.

**Graceful shutdown:** both `SIGTERM` (what Render/most PaaS send before a
`SIGKILL`) and `SIGINT` (local Ctrl-C) stop new connections, flush any
pending profile writes, and close the DB pool cleanly before exiting — with
an 8-second safety-net force-exit if anything hangs.

**Backups:**
- **Postgres**: back it up the normal Postgres way — `pg_dump` on a schedule,
  or your provider's built-in backup/point-in-time-recovery feature (Neon,
  Render Postgres, and Railway all offer one). The schema is one table
  (`profiles`, `id TEXT PRIMARY KEY, data JSONB`), so a restore is just
  re-running the dump into a fresh database and setting `DATABASE_URL`.
- **JSON-file fallback**: back up `data/profiles.json` (a plain file copy —
  writes are atomic via write-temp-then-rename, so it's always valid JSON,
  never a half-written file). Remember this disk is ephemeral on Render —
  it's wiped every redeploy, which is the whole reason `DATABASE_URL` exists.
- Either way, an individual player never needs a server-side restore for
  *their own* data — the in-app **Transfer Code** (see above) moves one
  profile between devices without any operator involvement.

**Load testing:** `npm run load-test` (or `node scripts/load-test.js
--clients=200 --url=https://your-deploy`) opens many concurrent Socket.IO
clients against a running server and reports connect/join timings and error
rates — see the script's header comment for the per-IP connection cap
caveat when testing from a single machine.

**CI:** `.github/workflows/ci.yml` runs the full test suite (`npm test` +
`npm run test:mobile`) on every push and pull request.

**Monitoring:** no third-party APM is wired up (Sentry/Datadog/etc. would
need your own account and DSN/API key — add one the normal way for that
service if you want it). What's already here: `uncaughtException` and
`unhandledRejection` handlers log clearly before exiting instead of a bare
stack trace, the `pg` pool logs (rather than crashes on) a dropped idle
connection, and `/api/stats` gives you live gauges without any vendor.

**Not included, deliberately:** a service worker (a realtime multiplayer
game gets little from offline support, and a broken one risks serving stale
assets after a deploy), a strict Content-Security-Policy (this app has no
user-generated HTML and no remaining third-party scripts, so the main risk
of a hand-tuned CSP was breaking the living background's WebGL libs or
Socket.IO's transport for marginal benefit over the security headers that
are on), and visual-regression screenshot testing (would need a new
tool/dependency and a maintained baseline-image set).

## Files

- `server.js` — Express + Socket.IO entry point; owns live game state (rooms,
  turn flow, the fuse ticker, socket wiring, profiles/rewards).
- `lib/rules.js` — pure, zero-dependency game logic shared with the test suite
  (name filter, settings validation, bots, leaderboard, emotes, daily clock).
- `lib/word-rush.js` — the Word Rush rules engine (pure: scoring, the combo,
  announcements, awards, the word wall, bot schedules).
- `lib/rush-puzzles.js` — the generated Word Rush puzzle book (260 honeycombs
  with their complete answer lists). Rebuild with
  `node scripts/build-rush-puzzles.js`; never edit it by hand.
- `lib/daily-words.js` — seeded daily-challenge word generator (pure).
- `lib/economy.js` — the shop economy (prices, chests, odds, pity, duplicates).
- `lib/reward-catalog.js`, `lib/reward-ledger.js`, `lib/ranking.js`,
  `lib/period.js`, `lib/settlement.js`, `lib/achievements.js` — Reward Drops:
  the prize catalog, the grant ledger, the one ranking service every board
  reads, period clocks, settlement and achievements. See `docs/REWARDS.md`.
- `words.js` — the word pool, keyed by category and obscurity shelf.
- `public/index.html` — client UI, neon bomb visuals, Web Audio SFX, browser TTS.
- `public/js/game.js` — the client app (rendering, socket handlers, screens).
- `public/js/word-rush.js` — the Word Rush client: the honeycomb, the live
  scoreboard, the last-ten-seconds escalation and the results show. Loads after
  `game.js` and borrows its socket, screens and cosmetic helpers.
- `public/js/audio-core.js` — the audio mix model (shared with the audio tests).
- `public/js/settings-schema.js` — the single source of truth for host-editable
  setting values, shared by the client's `SETTING_DEFS` and the server validator.
- `public/js/patch-notes.js` — the player-facing patch notes shown in the
  Updates section of the About page. Add a new entry at the top of `NOTES`
  whenever something ships (see "Patch notes" above).
- `public/js/patch-art.js` — one MS Paint-style SVG drawing per update, keyed
  by `version`. Add one alongside every new patch note.
- `public/js/fx.js` — motion and juice effects (GSAP); starts the living background.
- `public/js/fog.js` — the living background: one WebGL shader, with quality levels that step down on a slow device.
- `public/js/calm.js` — pauses endless animations that are off screen, or on a page nobody is touching.
- `lib/discord.js` / `public/js/discord.js` — the Discord Activity, server half
  and client half: OAuth exchange, signed identities, the `dc_` profile
  namespace, and the bridge that puts a voice channel into one lobby. Both are
  inert without `DISCORD_CLIENT_ID`/`DISCORD_CLIENT_SECRET`. See "Playing
  inside Discord" above.
- `public/manifest.json`, `public/icons/`, `public/fonts/`, `public/css/fonts.css`
  — PWA manifest, favicon/app icons + social preview image, and the
  self-hosted Baloo 2 / Nunito font files (replacing the Google Fonts CDN).
- `scripts/load-test.js` — manual ops tool, not part of `npm test` (see
  "Production hardening" above).
- `.github/workflows/ci.yml` — runs the full test suite on push/PR.
- `package.json` — runtime deps: `express`, `socket.io`, `pg` (optional
  Postgres), `compression`, `@discord/embedded-app-sdk` (the Activity's client
  library — a runtime dep because the *server* serves it to the browser out of
  `node_modules`, as an ES module tree with no build step).
