# SpellBomb V14.1 — a way out of the lobby, light on the right things, and the frame budget

_Shipped 2026-12-14. Player-facing notes: patch note 14.1 in `public/js/patch-notes.js`
(+ its drawing in `public/js/patch-art.js`). `package.json` 14.1.0._

## 1. LEAVING A LOBBY COULD TRAP YOU ON A ONE-BUTTON PAGE

`#backHomeBtn` did `location.reload()`, but the lobby had already written
`?room=CODE` into the address (so a refresh can find the room). The reloaded
page read that as a link arrival and set `body.arrived-link`, which hides
PLAY NOW, Party room, Stream room and the door note, leaving only
"Join room CODE". Joining it resumed the seat the player had just left (the
server holds a dropped seat 30 s), or, once the room was gone, "Room not
found", with no way back to the other doors except editing the URL.

* Leave now leaves in place: `leaveRoomForDaily()` (the server frees the seat
  now), `history.replaceState` drops `?room=`, `leaveArrivedLink()`, then
  `showScreen("home",{force:true})`. No reload, so no re-download either.
* `leaveArrivedLink()` retires the one-button mode and restores the Join
  label. It runs on `joined`, on any `error_msg`, and when the code box is
  edited away from the link's code. It also clears a stale `?room=`.
* `forgetRoomInUrl()` on `rejoin_failed` and `giveUpReconnect()`.

## 2. THE SHINE LIT A BOX, NOT THE THING IN IT

* `.logo::after` was an overlay-blended gradient over the h1's rectangle. It is
  now a copy of the word (`data-text` on the h1, `content:attr(data-text) / ""`)
  with the gradient clipped to the glyphs (`background-clip:text`). It sweeps
  in the first 32 % of a 6 s cycle and holds still the rest, so the title is
  not repainted every frame.
* Shop bomb cards (`.shop-item.si-type-bomb`, new class from the card's item
  type): the epic/legendary card sweep and the legendary preview-box sweep are
  off; the same eased band runs on `.live-bomb::after`, a circle the bomb's
  size. The card keeps its static rarity shelf glow.

## 3. THE HOME SCREEN IS THE ORIGINAL SHAPE AGAIN

V14's front door had six controls (dice, PLAY NOW cabinet button, Party room,
Stream room, a code row, a note). It is back to the pre-V14 layout: name,
Create room, "— or —", code, Join. Kept from V14: the avatar face beside the
name (the avatar wall stays folded behind it) and quick play, now a quiet
"Practice vs bots" link (`.home-solo`, still `#playNowBtn`, still
`quick_play`). Removed: `#nameDiceBtn`, `#streamBtn` and its `STREAM_DOOR`
focus hook in `twitch-ui.js` (the Twitch seat is in every lobby), the
`.arcade-play` / `.door-row` / `.code-row` / `.door-note` CSS. A link arrival
still hides Create, "or" and practice so Join is the only button.

## 4. FRAME RATE

Measured in headless Chromium with software WebGL, 1280×800, fog on:

| screen | before | after |
|---|---|---|
| home | 10 fps | 60 fps |
| lobby | 10 fps | 60 fps |
| shop (Featured) | 8 fps | 31 fps |
| game (vs bots) | 26 fps | 55 fps |

* Fog (`fx.js`): Vanta drew at `devicePixelRatio / scale` with `scale:1`.
  `fogScaleFor(dpr)` now targets 0.5 samples per CSS pixel (scaleMobile
  ×1.5). The fog's pattern size is unchanged because Vanta divides both
  `gl_FragCoord` and `iResolution` by `scale`. `capFogFrameRate()` wraps
  Vanta's bound `animationLoop` to draw at most 30 times a second; Vanta's
  clock steps by elapsed time, so drift speed is unchanged.
* Shop: no `backdrop-filter` on `.shop-item`, `.chest-card`, `.feat-offer`,
  `.feat-mystery` or the toolbar. Over an animated canvas every backdrop blur
  is recomputed each fog frame (one pass per card); the translucent glass
  gradient stays.
* Header and volume pill: blur under a 94 %-opaque fill removed.
* `.nav-veil` is `visibility:hidden` when closed.
* `--danger` is `@property … inherits:false` and written by `setDanger()` on
  body and `#bombWrap` only. On body and inherited, every fuse tick
  (150 ms) restyled the whole document. Game-screen style time fell from
  ~58 to ~18 ms/s.
* PLAY NOW's breathing glow animates the opacity of a pre-drawn `::before`
  instead of the button's 48 px `box-shadow`.
* Reduced motion: the global rule now also sets
  `animation-iteration-count:1`. A 1 ms infinite loop ran a thousand cycles a
  second, flickering and repainting every frame.

Known and left alone: the pass-arrow ping animates an SVG circle's `r`, which
lays out that SVG every frame. A `transform: scale` version measured the
same (Blink lays out SVG children on transform changes too), so it was not
shipped.

# SpellBomb V14.0 — the audience gets a seat, and the front door is one button

_Shipped 2026-12-13. Player-facing notes: patch note 14.0 in `public/js/patch-notes.js`
(+ its drawing in `public/js/patch-art.js`). Versions are now in step:
`package.json` 14.0.0, patch note 14.0, this log V14.0._

## 1. TWITCH CHAT SEAT

New `lib/twitch.js` (no new dependencies — Node's `tls`):

* `parseIrcLine` / `parseChatMessage` — IRCv3 tags, CTCP ACTION, and a display
  name that is only trusted if it is `[A-Za-z0-9_]{1,25}` (otherwise the login).
* `normalizeChannel` — URLs, `@handles`, `#channels` → a legal login or null.
* `chatGuess` / `chatCall` — what counts as a spelling attempt (word-shaped,
  ≤ 40 chars, ≤ 3 words) and as a crowd call (BOOM / SAFE and synonyms).
* `ChatVote` — latest message per viewer, ties to the earliest proposal,
  `decided()` = ≥ 3 voters and a ≥ 50 % (min 3) leader.
* `createTwitchHub` — anonymous `justinfan` read-only connections, pooled and
  ref-counted per channel, PING/PONG, RECONNECT, backoff 1–30 s, 60-channel cap.
  Injectable transport; never writes PRIVMSG.

`server.js` — "TWITCH CHAT SEAT" section after the bot code:

* `twitch_link` / `twitch_unlink` (host-only, lobby-only). The seat is a bot
  (`botLevel: "twitch"`, `twitchSeat: true`, avatar `av_orb`) so every reward,
  host and human-count rule already treats it correctly.
* Passed Bomb: `scheduleBotAnswer` hands chat's turns to `startChatTurn` — a
  `ChatVote`, a second read of the word at 2.6 s, and `lockChat` at majority,
  first-vote + 4.2 s, or 0.9 s before the deadline. Chat's fuse gets
  `CHAT_DELAY_MS` (5 s). The leader drives the ordinary `typing_preview`.
* Everyone Spells: chat's plurality goes through `esSubmit` on every change;
  `chat_votes` carries only `voters` in this mode. The shared clock gets
  `CHAT_ES_DELAY_MS` when a live seat is alive.
* Word Rush: chat messages go through `applyRushGuess` at most one per 1.1 s.
* Crowd: `chat_pulse` {boom, safe} on other players' turns (250 ms throttle).
* Teardown: kicking the seat, unlinking, or the room dying all unsubscribe.
* `livePlayerWpm` returns null for the seat (client mirrors it).
* `pub()` gains `twitch: {channel, status, chatters}` and `players[].twitch`.
  No viewer names or messages ride on the snapshot.
* `dev_twitch_say` behind `ALLOW_TEST_CHEATS=1` for local play.

Client: `public/js/twitch-ui.js` (lobby bar, chat dock, stream join chip),
markup in `index.html`, styles in the new `public/css/arcade.css`.
Tests: `test/twitch.test.js` (15) added to `npm test`.

## 2. THE FRONT DOOR

* `quick_play` socket event: a room, two bots (easy + medium), and
  `startMatch` 1.6 s later. `start_game`'s body moved into `startMatch(room)`
  (returns an error string or null) so both paths share one start.
* Home: avatar chip + name + 🎲 on one row; the avatar wall (`#avatarPicker`,
  unchanged element) is `.collapsed` until the chip is tapped and folds back
  after a pick; **▶ PLAY NOW** arcade button; Party room (`#createBtn`) and
  Stream room side by side; code + Join on one row.
* `ensureName()` replaces "Enter your name first!" with a dealt fun name; the
  server's placeholder "Player" no longer overwrites a name in the box.
* `body.arrived-link` (any `?room=`): the page is one Join button, and the
  first-run tutorial is skipped for link and Discord arrivals.
* Join-source counters gain `quick` and `stream`.

## 3. ERRORS, HAND-DRAWN

`patch-art.js` exports `errorArt(kind)` — `napping`, `unplugged`, `lost` —
in the patch-note MS Paint rules. Used by the reconnect overlay, the server's
404 page, and the Pages front door. Error toasts are pencil-on-white.

## 4. GITHUB PAGES FRONT DOOR

`pages/index.html` + `.github/workflows/pages.yml`: instant static doorway that
wakes Render via a `no-cors` `/healthz` ping and forwards `?room=` / `?ref=`.
One server, so one database — see README for why a second live server on the
same database would corrupt profiles.

## 5. ARCADE LAYER

Self-hosted Press Start 2P (OFL, `public/fonts/press-start-2p-OFL.txt`) for
shouts only: PLAY NOW, room code, chat dock counters, stamps. Scanlines as
surface texture, a neon buzz on the logo, cabinet-button press physics.

# SpellBomb V13.4 — the rivalry comes off the board, the frame is the frame, and the paint stops going dark

_Shipped 2026-09-04. Player-facing notes live in the Updates section of the
About page (`public/js/patch-notes.js` + `public/js/patch-art.js`). This file
stays the long engineering version._

Three removals-and-corrections, all of them about a surface saying something
other than what it is.

## 1. RIVALS — the whole system is gone

Shipped in V13.3 and removed here, in full, on both sides of the wire. "Make
them my rival" was the only way to start one, the leaderboard was the only
place it appeared, and the leaderboard is the screen it is being taken off, so
there is nothing left for the rest of it to be attached to. A feature with no
entry point is not a smaller feature, it is dead code with a socket handler.

Removed, client:

* `#rivalStrip` and its whole subtree (`.rv-pin` / `-who` / `-line` / `-gap` /
  `-acts`, `#rivalGoto`, `#rivalDrop`) and `#lbRivalBtn` from `index.html`.
* `RIVAL`, `setRival()`, `paintRivalStrip()`, `lbIsRival()`, `lbRivalMark()`,
  `lbRivalRow()`, `paintLbRivalBtn()` and `rivalBtnHtml()` from `game.js`,
  along with the `rival_set` handler and the three listeners. `.lb-row` and
  `.lb-podium-slot` no longer carry `.rival` / `data-rival-row`, and
  `lbRowLabel()` no longer appends ", your rival".
* The `.rival-strip` / `.rv-*` / `.lb-pin` / `.lb-jump-rival` block from
  `style.css`. `.lb-podium-slot{position:relative}` stayed — it arrived with
  that block but it is the positioning context a prize's name flair lays
  itself out against, not rivalry furniture.

Removed, server:

* `lib/rivals.js`, `test/rivals.test.js` and its line in the `npm test` chain.
* `rivalIdOf`, `profileByRid`/`buildRidIndex`, `rivalRow`, `myRivalRow` and
  `rivalPayload`, plus `rival_pin` / `rival_unpin` / `rival_get` /
  `rival_seen`. `rivalRow`/`myRivalRow`/`rivalPayload` also came off the
  `__test.solo` surface.
* `rid` off both boards. That handle existed for exactly one purpose — letting
  a client name somebody without being handed their profile id, which is the
  credential — so with no pin to point it is one more field on fifty rows that
  says something about a player for no reason. The privacy argument that
  minted it is the same argument for dropping it now.
* `prof.rival` off the profile schema. Migration DELETES `rival` and `rid` on
  any profile that still carries them rather than defaulting them: nothing
  reads either field any more, and a stored pointer to another profile that no
  code path can ever show is worse than no field at all.

`test/leaderboard-qa.mjs` loses section 8 and the `rid` its board fixture
dressed every row with; `test/gauntlet-qa.mjs` loses its section 5 (the
remaining sections renumber). Everything else about the board is untouched:
Find me, the podium, the speller card, both tabs.

## 2. FRAMES — a frame preview was a picture of a face

Every frame in the game is one CSS rule: a `border-color` and a `box-shadow`.
That is the entire item. But every preview of one — the shop card, the item
detail hero, the matching-set icons, the featured rail and the Equipped
picker — was drawn as `AV.avatarMarkup({avatarId: equippedAvatarId(),
frameClass})`, i.e. the player's own avatar wearing it. Eight frames on the
shelf were therefore eight copies of the same face, differing by a few pixels
of colour at the very edge, and the shop's own layout made it worse: `.sb-av`
paints a dark plate, a lit rim and an inset bottom shade so a disc reads as a
portrait, and all three of those sit inside the ring competing with it.

`frameSwatchHtml(key, {size, className})` and `.frame-swatch` replace it at all
five call sites. An empty circle, `box-sizing:border-box`, one base
`border-color` (which `.frame-rainbow` needs, since it animates border-color
and declares none of its own) and nothing in the middle.

The ring is also deliberately SMALLER than the box it sits in — 72% of a
`.si-preview`, 74% of an `.equip-swatch`. Both of those are `overflow:hidden`,
and a frame's glow is drawn outside its border, so a ring at 100% had its
entire glow clipped square — which is most of what separates Fire from Ice.

Not changed: the worn case. On a player card, in the lobby, on the board, in
the speller card and on the profile hero the ring still goes around the actual
avatar, because there it is around a face by definition.

## 3. BACKGROUNDS — brightness is graded now, not remembered

`cosmetics.js` has always generated the readability scrim rather than asking
each painting to remember one: it measures the art's own luminance and lays a
scrim over anything bright enough to swallow a white name. The exact same
failure was happening in the other direction and nothing was catching it.

Written one at a time, background art drifts DOWN. Each new painting is judged
next to the one before it, "readable behind a white name" is the only hard
constraint anybody remembers, and the safe answer to it is always darker.
Forty-eight rows in, over half the line had a base colour of `#03…`–`#12…`:
technically forty-eight different paintings, all reading as the same black
rectangle at the 52px swatch size most of them are ever seen at.

So the grade is generated too. `popColor()` pulls any colour below an HSL
lightness floor (`POP_FLOOR = 0.26`) toward it, in HSL so the hue and the
design survive — Deep Plum is still deep plum, it is just no longer
indistinguishable from Deep Navy — and puts back some of the saturation that
lifting a colour costs it. `popArt()` runs it over a painting's base colour,
every layer gradient and its `::before` overlay.

What is deliberately NOT graded:

* `rgba()` — the sheens, floor glows, star fields and scrims. Those are light
  ON the art, they are already bright, and lifting them only washes it out.
* Anything already at or above the floor. A sunset, a flag red, a legendary
  gold and a white star were all picked to be exactly as bright as they are.
* A neutral's saturation. Charcoal lifts to a lighter charcoal, never to a
  brown.

`needsScrim()` now measures the GRADED colour, so the two passes cannot
disagree about what a painting's base colour is. In practice nothing crossed
the threshold — Warm Cream and Classroom were above the floor and are returned
untouched — but the ordering is the point.

The twenty-two paintings that predate the table are hand-written rules in
`style.css` and cannot be graded at runtime, so the same `popColor()` was run
over their hex colours once, as a source edit. `color:` declarations were
excluded — the Dev Console background's terminal green is text, not paint.

Tests: the whole `npm test` chain, plus the leaderboard, gauntlet, shop,
cosmetic-visual, screens, shop-fit, featured and mobile QA suites.

# SpellBomb V13.3 — the rivalry on the board, the chest in the room, and two modes that finally count

_Shipped 2026-08-30. Player-facing notes live in the Updates section of the
About page (`public/js/patch-notes.js` + `public/js/patch-art.js`). This file
stays the long engineering version._

Three unrelated changes, and each one is the same kind of bug: a feature that
existed, worked, and was invisible where it mattered.

## 1. RIVALS — the pin was in the data and not on the board

`lib/rivals.js` and the whole server side of the rivalry were already right,
and already private: a pin is a pointer, a rival is addressed by an opaque
`rid` minted per profile (`rivalIdOf`), and `rivalRow()` can only ever return
fields the leaderboard already prints. None of that changed.

What was missing is that the LEADERBOARD never said anything. `#rivalStrip`
printed one sentence above the list and the person it was about was rendered
as an ordinary row, indistinguishable from the forty-nine others.

* `lbIsRival(r)` matches on `r.rid === RIVAL.rid`, never on rank. This is
  load-bearing: `rivalPayload()` carries the rival's ALL-TIME rank, and the
  daily board ranks the same person by a completely different number. Matching
  on rank would have marked whoever happened to be #4 today.
* `.lb-row` and `.lb-podium-slot` gain `.rival` + `data-rival-row="1"` and a
  `.lb-pin` glyph inside `.lb-name`. `lbRowLabel()` appends ", your rival", so
  the mark is never colour alone.
* `daily_leaderboard_get` now dresses its rows (and `you`) with
  `rid: rivalIdOf(p)`. Without it the daily board could neither mark a rival
  nor start a rivalry — `rivalBtnHtml()` returns "" for a row with no handle —
  which meant the board most people read every morning was the one board the
  feature did not exist on.
* `#lbRivalBtn` ("Find rival") sits in `.lb-bar` beside Find me, painted by
  `paintLbRivalBtn()` from `lbRivalRow()`: present only when a rival is pinned
  AND is on the board currently rendered. It scrolls and flashes their row
  rather than opening their card — "where are they" is a different question
  from "who are they".
* `#rivalGoto` now prefers `lbRivalRow()` and only falls back to the all-time
  rank (switching tabs first) when they are not on the board in front of you.
  It used to call `openSpellerCard(RIVAL.rank)` unconditionally, which on the
  daily tab opened whoever was standing at that rank.
* `#rivalDrop` unpins from the strip. Unpinning was previously only reachable
  from inside the target's own speller card.
* `#rivalWho` prints the name, rank and LP in the same order and the same
  colours the rows below use.

`test/leaderboard-qa.mjs` gains section 8 (14 assertions), including the two
that matter: exactly one row is marked, and the same pin marks the same person
at a different rank on the daily board.

## 2. THE CHEST — `overflow-y:auto` clips on both axes

`.cs-inner` was `width:min(620px,96vw); max-height:94dvh; overflow-y:auto`,
unconditionally. `overflow-y:auto` computes `overflow-x` to `auto` as well, so
that column was a clipping box in both directions — and the chest, with every
light it throws, lived inside it:

* `.cs-rays` is `width:230%` of the chest, i.e. up to ~500px, inside a column
  that is 96vw (≈374px) on a phone;
* `.cs-chest::before` is `inset:-30%`;
* `.cs-beam` is `height:130%`, upward;
* and `#chestParticles` was a child of `.cs-arena`, sized by
  `canvas.parentElement.getBoundingClientRect()`.

Every one of those was sliced square at the column's edge, which is a
rectangle you can see, twice per open. Fixes:

* `#chestParticles` moved to the stage root. `Particles.resize()` measures
  `#chestStage`; a new `toStage(x, y)` maps the arena-relative 0..1 coordinates
  every call site already speaks (`y:.58` = "out of the mouth") into canvas
  space, so no call site changed. `resize()` is a no-op unless the pixel
  dimensions really changed — writing `canvas.width` clears it, and live
  particle positions are in canvas pixels. `z-index:1` keeps the canvas behind
  `.cs-inner`, exactly where it was when it was the arena's child.
* `.cs-inner` is `overflow:visible` and only `overflow-y:auto` under
  `.is-scrollable` (which `syncDock()` already toggled, for the dock). Its
  gutter moved off `.chest-stage` (`padding:14px` → `0`) and onto itself, so
  the clip edge, when there is one, is the edge of the glass rather than 14px
  inside it. Width is `min(1080px,100vw)`, so a wide screen spreads the haul
  instead of stacking it four to a row.
* `--csz` on `.cs-arena` sizes the chest as
  `clamp(176px, min(26vmax,34dvh), 300px)` (Ultra: `clamp(200px,
  min(31vmax,40dvh), 364px)`), against height as well as width — a chest that
  fills a short laptop leaves nowhere for the loot. `salvoWidth()` scales the
  same way, with the old fixed sizes as the floor.

## 3. …AND THE LIGHT NOW COMES OUT OF THE CHEST

`.cs-vig`, `.cs-flash`, `.cs-shock`/`.cs-shock2` and
`.chest-stage.is-legendary::after` were all centred on a literal `50% 46%` of
the viewport while the chest was wherever the flex layout put it — different
per tier, different once a reward row was under it, different again when a long
summary scrolled.

* `syncLight()` measures `#chestArt` against `#chestStage` and writes `--cx` /
  `--cy` (the mouth, at 42% of the art's height, not its centre). Called from
  `syncDock()`, on resize, and on the frame the lid is released.
* `.cs-vig` was `radial-gradient(closest-side circle …)`: `closest-side`
  measures the SHORT axis, so on any landscape window the lit area was a circle
  a third of the way across and everything either side of it was flat
  near-black. It is `ellipse 78% 78%` now, so it takes the shape of the
  viewport it is on.
* The legendary god rays were `.chest-stage.is-legendary .cs-atmo` with
  `animation: csGloryTurn` — a viewport-sized rectangle, whose three background
  gradients are cut off by its own edges, rotated 360°. Every quarter turn
  dragged those straight edges diagonally across the screen. They are now
  `.cs-godrays`: a `260vmax` square centred on `--cx/--cy`, masked with a
  `radial-gradient` that has reached zero long before the square's own corners
  could matter. `.cs-atmo` goes back to being a still tint that brightens.
* The rays fade in with a keyframe (`csRaysIn`, `both`) rather than a
  `transition`, which a class toggle can leave mid-flight.
* `glory()` no longer calls `releaseGlory()` on entry — it cleared
  `.is-legendary` and put it straight back on, so a second big pull in the same
  chest made every layer keyed on that class fade out and back in. It clears
  its timers only; `releaseGlory()` still owns the class.

### The focus ring nobody asked for

`startCharging()` called `art().focus()`. Focus does have to move into the
dialog — the button that opened it is behind a modal — but Chrome treats a
scripted `.focus()` on a `<button>` as focus-visible even when the player's
last real interaction was a mouse click, so
`.cs-chest:focus-visible{outline:2px solid var(--sky); outline-offset:10px;
border-radius:18px}` painted a ~400px rounded rectangle over the entire
ceremony, on every open, for everybody. Verified against a real
`page.mouse.click()` first, so the modality was genuinely "pointer".

`#chestStage` gains `tabindex="-1"` (and `aria-describedby="chestHint"`, so a
screen reader still hears what to do) and takes the focus instead;
`.chest-stage:focus{outline:none}`. `Space`/`Enter`/`Escape` are bound on
`document` for the life of the stage, so nothing ever depended on where focus
sat, and a player who genuinely Tabs to the chest still gets its ring — which
is the only time it means anything.

`test/ultra-chest.mjs` gains section 8 (8 assertions), section 9 (6 more, for
the focus ring) and
`test/cosmetic-art.test.js` covers the two new full-bleed layers and asserts
that `.cs-atmo` is never given an animation under `.is-legendary` again.

## 4. ACHIEVEMENTS — two modes wrote nothing anything read

`lib/achievements.js` had 114 entries and not one of them read a number that
Word Rush or the Gauntlet produced. `foldMatchFeats()` was the only writer of
`profile.feats`, and it is called from the bomb match and from
`grantRushRewards` — where it folds the BOMB counters, all of which are zero
for a honeycomb match. So a player could win four hundred Word Rush matches
and complete nothing.

Two new writers, both inside the existing `fresh` idempotency guard, both
reading state the server kept itself:

* `foldRushFeats(prof, slate, …)` — `rushGames`, `rushWins`, `rushRoomWins`,
  `rushWords`, `rushPangrams`, `rushCleanRounds` (0 misses, ≥5 finds),
  `rushLongWords` (≥7 letters), `rushRounds`; records `rushBestRound`,
  `rushBestMatch`, `rushBestChain`, `rushLongestWord`.
* `foldGauntletFeats(prof, sum)` — `gauntletRuns`, `gauntletDepth`,
  `gauntletCorrect`, `gauntletPushed`, `gauntletBanks`, `gauntletWipes`,
  `gauntletRetires`; records `gauntletBestPot`, `gauntletBestChain`,
  `gauntletBestPush`, and `gauntletCleanDepth` (deepest run with `wrong === 0`).
* `lib/gauntlet.js` gains `run.pushes`, incremented in `push()` and reported by
  `summarize()`. `bestPushed` is a high-water mark whose live counter `bank()`
  resets, so it cannot answer "how many times did this player take the risk".
* `SETTLE.statsOf()` exposes all of it. `gauntletRuns`/`gauntletTotalDepth` are
  `Math.max` of the mode's own long-standing counters and the new feats, so
  existing profiles do not start from zero.

87 new achievements (114 → 201), two new categories (`rush`, `gauntlet`), and
`fu_void` + `bo_eclipse` — two `feat` prizes that rendered, equipped, and could
never be won — are now what the top of those two ladders pays. The
`unreachable` assertion in `test/prizes.test.js` is `[]`.

Seven of the new entries are a shape this list did not have before: a `min()`
across modes (`all_three_50` is
`Math.min(dailyTotal, rushGames, gauntletRuns)`), so the bar only moves when
the weakest mode does and an enormous number anywhere else is worth nothing.

`test/rewards.test.js` gains five assertions: no declared category is empty and
none is undeclared, every mode has at least five rungs spanning common through
legendary, the cross-mode entries really are gated by the minimum, a Word Rush
match and a Gauntlet run can each actually complete something, and no category
of any size lacks a top rung. The "completes exactly once" test now derives its
above-every-rung number instead of hardcoding 500, which the new `win_1000`
would have quietly broken.

---

# SpellBomb V13.2 — the Ultra Chest is something you open

_Shipped 2026-08-29. Player-facing notes live in the Updates section of the
About page (`public/js/patch-notes.js` + `public/js/patch-art.js`). This file
stays the long engineering version._

Ten sections, and most of them are the same change wearing different clothes:
something the game was doing FOR the player, that the player wanted to be
doing themselves.

## 1. THE ULTRA CEREMONY — the cutscene moves behind the chest

`enterSummoning()` used to open a title card. `setState("SUMMONING")` blanked
`.cs-inner` and `.cs-close` through `.chest-stage.is-summoning`, set the chest
to `opacity:0`, dropped a 12vh letterbox, and ran a ~3s GSAP timeline that
threw the word ULTRA at a near-black `.cs-herald` before `endSummoning()` was
allowed to call `startCharging()`. It was the most expensive beat in
`ChestStage` and the first one anybody learned to dismiss — a returning player
is not watching a title card, they are waiting for it to stop.

The performance is unchanged. Where it plays is not:

* `SUMMONING` is gone as a state. `enterSummoning()` now calls
  `startCharging()` on its own first frame, so the machine is
  `READY → CHARGING → …` for an Ultra exactly as it is for a Bronze.
* `.cs-herald` gains a `.behind` variant: `z-index:1` (under `.cs-inner`'s 2),
  `background:none`, `opacity:.72`, and `pointer-events:none !important`. The
  word is scaled up and pushed to the top of the frame so it surrounds the
  chest rather than sitting behind it.
* The room still darkens, as `.chest-stage.is-heralding::before` — its own
  layer, deliberately not a `--vig` override, because `applyCharge()` writes
  `--vig` inline every frame and a rule redefining a custom property in terms
  of itself is a circular reference anyway.
* `endSummoning()` is no longer re-entrant on state (`if (summonEnded) return`)
  and no longer starts a charge. It has one job: retire the scenery. It is
  called by the herald's own timeline, and by `enterBreakingSeal()` so the
  words are off the screen before the hush takes the room away.
* The herald's `pointerdown` handler is deleted. It existed only because the
  card covered the screen and swallowed taps that would otherwise have hit the
  veil and closed the stage. Nothing is in the way now.
* `heraldTimer` is a new timer, separate from `revealTimer`. Sharing one meant
  a fast charge cancelled the herald's exit with the timer it was using to
  stage the next reward card.
* The letterbox moved from the arrival to the SEALS: `breakSeal(i)` calls
  `bars(4 + i*4)`, so the frame narrows because of something the player did.
  `enterOpening()` still snaps it back to 0 on the lid.

## 2. …AND IT IS OPENED BY HAND

`CHARGE_MS.ultra` was 4600: the chest filled itself in four and a half seconds
whether or not you touched it, and a tap was an optional shortcut. Three
numbers per tier now, so "how a chest fills" is one table rather than a
constant plus two magic numbers buried in `bump()` and the charge ticker:

    CHARGE_MS   drift with no input at all      ultra: 26000 (was 4600)
    TAP_STEP    what one tap is worth           ultra: 1/12 (was a flat 0.15)
    HOLD_RATE   what a held finger adds per ms  ultra: 0.00055 (was 0.0021)

Twelve taps. The drift is a safety net — a player who puts the phone down still
gets their loot, because every reward was banked server-side before the first
frame — but it is no longer the show. `bump()` gives an Ultra a real recoil
(`--land`-independent `--sc` kick plus haptics), and the hint says
`THREE SEALS HOLD — KEEP TAPPING TO BREAK THEM` rather than
"it charges on its own too", which was true and is now a lie.

Reduced motion holds `enterBreakingSeal()` for 1400ms on an Ultra instead of
160: the arrival is not thrown there, it simply appears, and at 160ms the chest
cracked open on top of its own announcement.

### `--land`: why the chest has two scale variables

The arrival tween and the charge now overlap, and both wanted `--sc`. Two
writers on one custom property is a tug-of-war decided by whichever ran last
that frame. `.cs-chest`'s transform multiplies `--sc` (the charge's) by
`--land` (the arrival's). `next()` resets both.

## 3. THE ULTRA'S ODDS

`lib/economy.js`. The endgame chest was paying out like a Golden Chest with a
longer cutscene:

    before  uncommon .300  rare .480  epic .185  legendary .035
    after   uncommon .145  rare .420  epic .320  legendary .115

Epic-or-better goes from 22% to 43.5%; legendary better than 1 in 9. `slots`,
`guaranteedMinRarity`, `guaranteeNew` and `dupeMult` are untouched, and the
table still sums to exactly 1 (`test/economy.test.js` pins that for every
chest, and `chestInfo()` publishes the same object the roll reads).

## 4. THE LEGENDARY AFTERGLOW

A legendary was the loudest single frame in the cinematic and then the run
carried on at the pace a common gets. Loudness is not significance; what says
"rare" is how long the room refuses to go back to normal.

`glory(rar, tier)` / `releaseGlory()` hold `.chest-stage.is-legendary` for
~3.4–4.8s after a legendary (~1.5–2.1s for an epic), carrying a breathing
corona in the rarity's colour, the atmosphere layer turned into a slow sweep,
and a halo on every legendary/epic reward card — `:not(.impact)`, so the card
being held alone by `impactFrame()` keeps its own. Underneath it, a decay train
of four (legendary) or two (epic) softening blooms.

Called from `playRarityStinger()`, from `revealAllAtOnce()` (a legendary buried
in a sixty-card salvo still earns it) and again from `enterSummary()`, so the
summary is read inside the glow. Timings that were cut off by it moved with it:
`impactFrame` 420→760ms base, `REVEAL_AFTER.legendary` 760→1400,
`slamWord`'s hold now scales hard with `power`, and the salvo's tail 1180→1900.

One class, one place that sets it and one that clears it (`clearCeremony`), so
abandoning a run mid-glow cannot leave the stage lit.

## 5. THE RESULTS SCREEN GETS FORTY SECONDS

`LOBBY_RETURN_MS` 21000 → 40000. Twenty-one seconds had to cover the standings,
the rewards card, the match stats and, on a good run, an entire chest opening.
It is still the one place the number is written down: it rides `game_over` as
`lobbyReturnMs` and both clients count against the server's own value (the
hardcoded fallbacks in `game.js` and `word-rush.js` moved with it). Both modes
read the same constant, so Word Rush gets the same room to breathe.

## 6. THE BOTS COME BACK DOWN A STEP

V5.3 made every tier faster AND sharper at once and the two compounded.
`BOT_LEVELS` in `lib/rules.js`:

    easy    acc .72→.65  timeout .05 →.055  think .22–.42 → .28–.52
    medium  acc .90→.82  timeout .025→.035  think .14–.28 → .18–.32
    hard    acc .99→.965 timeout .005→.012  think .08–.18 → .10–.20

The spread and the colour ladder are unchanged; every tier is simply less of
the hard version of itself. `test/rules.test.js` gains a pin that every tier's
accuracy is strictly below its V5.3 value and every think window strictly
above, so a future "make the bots snappier" pass cannot quietly undo this.

## 7. THE MENU STOPS LOOKING BROKEN MID-ROUND

`syncMatchLockUi()` used to add `.locked` to seven of the eight nav rows, which
bought them `opacity:.44`, `saturate(.35)`, a `::after` padlock and
`aria-disabled="true"` — and then a paragraph underneath explaining the
padlocks. Three pieces of furniture for one fact, and every one of those rows
still worked: tapping one calls `askQuitMatch()`.

All of it is gone. The rows are ordinary rows, `aria-disabled` is removed
rather than set to `"false"` (they are not disabled and never were), and
`.nav-lock-note` at the foot of the sheet is the whole of what the lock says.

The header pills are the deliberate exception and keep refusing outright: they
sit over the arena where a thumb catches them by accident, and a mis-tap must
never be one press from a forfeit. `test/match-lock.mjs` pins both halves.

## 8. TWO LAYOUT BUGS

**The lobby roster's phantom scrollbar.** `FXE.gridReveal` starts every seat
8px below where it lands, so while an arrival is in flight the list is taller
than the `overflow-y:auto` box holding it — which threw up a scrollbar,
reflowed every row sideways to make a lane, and took it away again when the
tween settled. Nothing was ever scrollable; the animation was. `paintLobby()`
holds `.is-settling` on `.lobby-seats` for the length of the arrival, and the
lane is reserved permanently with `scrollbar-gutter:stable` so the frame where
a scrollbar legitimately arrives no longer reshapes the box. Both are scoped to
the same media query as the `overflow-y:auto` they manage — applying them
everywhere would MAKE a scroll container out of a box that had none and
reintroduce the bug from the other side. The house scrollbar styling, which
lived inside that query and so left every other window size with Chromium's
own 15px chrome-grey bar in the middle of a neon card, is now unconditional.

**Latest Moments was a peephole.** The open log's height is not set by
`.feed`'s `max-height` at all — `#screen-game.active .feed-shell.open`'s
`min-height` reservation is, because `.feed` is a `flex:0 400 auto` child that
never grows past what the shell was given. That reservation was 150px / 260px;
twenty remembered moments is ~900px of rows. Now 300px / 560px, with `.feed`'s
own ceiling raised to `min(620px, 62dvh)` to match. Measured: 201px → 463px of
visible log on a 1280×860 window. `test/board-fit.test.mjs` and
`test/feed-scroll.mjs` both still pass — the board yields only while the log is
open, which is a choice the player just made.

## 9. THE "ALREADY SAVED" FOOTNOTE

`.cs-foot` / `.cs-safe` are deleted. "✓ Saved the instant the chest opens" was
true and pointless: nobody opening the best chest in the game is worrying about
persistence, and a receipt printed under a legendary stands on top of one. The
promise survives on `#chestClose`'s `aria-label`, which is where somebody who
IS worried looks.

## 10. AND ONE THE TESTS FOUND ON THE WAY PAST

Hardening the shop's skeleton-footprint assertion (below) stopped it measuring
mid-entrance — and the moment it measured honestly it caught a real 8px reflow
that had been there all along. `.featured-head` and `.featured-head.feat-banner`
each declared `min-height:42px` independently, and the real banner's content (a
title beside a two-line countdown) measures 49. So the skeleton reserved seven
pixels less than the thing it was standing in for, and the whole shop grid
dropped 8px the instant today's deals arrived — which is the exact failure a
skeleton exists to prevent. Both states now read one `--feat-head-h`, so they
cannot drift apart again.

## Tests

`npm test` is green. Browser QA: `test:ultra` (55 pass — sections 1 and 1b
rewritten for the new arrival and the tap budget), `test:lock` (60, section 3
rewritten for the un-greyed menu), `test:feed`, `test:lobby`, `test:board`,
`test:shop`, `test:salvo`, `test:screens`, `test:fit`, `test:featured`,
`test:timer`, `test:lb`, `test:gauntlet`, `test:rush`, `test:mobile`,
`test:arena`, `test:discord`, `test:cosmetics` all green.

Three measurement bugs in `test/shop-qa.mjs` were fixed rather than re-run.
All three were the same mistake — sampling something mid-flight and reporting
the test's own timing as a defect:

* the Ultra hover rig was read at a fixed delay, catching all three layers at
  the same fraction of a 0.5s fade — mid-fade-in read as "the rig never lit"
  (rim .53, halo .48), mid-fade-out as "it animates forever" (rim .08). Both
  directions now wait for the opacities to stop changing.
* the skeleton half of the footprint comparison was read the instant the
  skeleton painted: before the webfonts had landed (the page opens on
  `domcontentloaded`) and before the entrance above the grid had started. It
  now awaits `document.fonts.ready`, waits for the full page load before
  opening the shop, and holds for thirty identical frames — long enough for a
  late-starting entrance to both begin and finish.
* the `settled()` helper the real half already used is now shared by both ends
  and takes its frame count as an argument, so the two are measured the same
  way by construction.

Made honest, the assertion immediately failed — correctly, on the real 8px
reflow in §10. It passes on the fix, not on the timing.

`test/ultra-chest.mjs` had one of the same shape: the letterbox is released by
the lid but `.cs-bars i` transitions its height over half a second, so a strict
`=== 0` read on the frame after OPENING was catching the tail of the transition
(0.9px) and calling a released letterbox a stuck one. It waits for the
transition to finish now. Its `forceThrough()` helper also sends `pointerup`
as well as `pointerdown` — pressing without releasing left `holding` true
forever, which filled any chest in a frame or two and measured the hold rather
than the tap.


---

# SpellBomb V13.1 — the round is the only room there is

_Shipped 2026-08-28. Player-facing notes live in the Updates section of the
About page (`public/js/patch-notes.js` + `public/js/patch-art.js`). This file
stays the long engineering version._

A live match was the one thing in the game you could walk out of by accident.
`goNav()` let a seated player open the shop mid-round; the header's coin pill
did it in one tap, with no confirmation, from directly beside the answer box.
The room they left behind had no idea — the seat stayed, the fuse kept burning
on it, and the turn timed out. The only screen that had ever asked a question
first was the Daily, and it asked with `window.confirm()`, which blocks the
main thread: the fuse froze mid-burn while the player decided, and every
`room_update` queued behind the dialog landed at once when they answered.

The controls were not the problem. The absence of a rule about WHERE A PLAYER
IS ALLOWED TO BE was.

## 1. THE LOCK — one chokepoint, one rule

`matchLockActive()` is the whole rule: `ROOM && ROOM.running && !IS_SPECTATOR`.
It is enforced inside `showScreen()` itself, which is deliberate and is the
only reason this is tractable: there are several dozen `showScreen()` call
sites in `game.js` alone — the emote tray's shop link, the vault's "browse
chests", three header pills, a handful of timeouts — and enumerating them
would have been a list to keep in step by hand forever. A refused navigation
either lands on `matchLockRefused()` (one throttled toast and a soft deny) or,
if the player is somehow off the board mid-round, puts them back on it.

`MATCH_LOCK_ALLOWED` is `game`, `rush`, `over`, `rush-over`. The two results
screens are on that list because a match ENDS on them: `game_over` paints them
~800 ms before the `running:false` broadcast lands.

`showScreen(name, {force:true})` is the escape hatch, and it exists for exactly
two classes of caller: the recovery paths (failed rejoin, crash, giving up on
reconnecting), which must be able to put a player somewhere safe whatever state
a broken room is in; and `returnToLobby()` / the results screen's own buttons,
which are the ROOM taking everybody back together rather than one player
wandering off.

**A latent bug this surfaced.** `game.js` hooks `showScreen` a second time near
the bottom, for the wake lock and the sound gate, and that hook was
`function(name){ _showScreenMobile(name); … }` — it dropped every argument after
the first. Nothing had ever passed a second one, so nothing had ever noticed;
`{force:true}` was silently discarded, and `back_to_lobby` arrived at a lock
that refused it and put the player back on an empty board. It forwards
`arguments` now.

## 2. THE PULL — a running room collects everybody

`room_update` used to move a player onto the live screen only from
`screen-lobby` or `screen-home`. It now moves a seated player from ANYWHERE,
which is the other half of the lock: there is nowhere else for them to be, so
there is no such thing as yanking them away from something. A spectator keeps
the old narrow rule — off the waiting room when the round begins, and nothing
after that, because pulling a watcher out of the shop on every broadcast is a
tug of war they cannot win.

The live screen is chosen by `liveScreenName(state)`, from the room's own mode.
It replaces three hand-written `mode === "rush" ? … : "game"` conditionals,
one of which (`goNav("rooms")`) was sending Word Rush players to the bomb arena.

A pull from anywhere that is not the lobby or the home screen announces itself.
Being teleported out of the vault with no explanation reads as a bug; being
teleported out of the lobby is the game starting, and narrating that would be
narrating the game starting.

## 3. THE DOOR — a forfeit, asked properly

`#quitMatchOverlay` replaces `window.confirm()` on this path. It is an ordinary
overlay, so the round keeps running underneath the question — which is the
honest version of it — and "keep playing" is first in the DOM, `.primary`,
focused on open, and what both Escape and a backdrop click mean. `stayInMatch()`
hands the keyboard back to `#answerInput` via `focusAnswer()`, so saying no
does not cost the word you were in the middle of.

The copy differs for an eliminated player (still seated, still owed the
end-of-match payout) from a live one, because the price is different.

`askQuitMatch(dest)` remembers where the player was trying to go, so confirming
finishes that journey instead of dumping them on the home screen.

Deliberate asymmetry: the header pills (`headerCoins`, `headerLp`, `headerRank`)
and the menu's wordmark **refuse outright** rather than offering the dialog.
They are ambient chrome sitting a few pixels from the answer box and are the
easiest things on the page to hit by accident; a mis-tap on a coin count must
never be one button away from forfeiting. The menu rows do offer it — you had
to open the menu on purpose.

## 4. THE MENU wears it

`syncMatchLockUi()` runs from every broadcast and every screen change, so the
chrome can never disagree with `ROOM`. It sets `body.match-locked`, marks every
non-`rooms` nav row `.locked` + `aria-disabled="true"`, and shows `#navLockNote`.

The rows are **not** `disabled`. A dead control would leave a player with no
route out of the room at all; they still answer, and the answer is the forfeit
question.

## 5. WHAT THE SERVER IS TOLD

`leave_room` takes an optional `{ forfeit: true }`. It is announcement only —
`removePlayerNow(room, p, opts)` picks between "🏳️ … forfeited and left the
match." and "👋 … left." and nothing below it reads the flag, so a forfeit while
second-to-last still ends the match for the survivor exactly as a disconnect
does. The seat is released identically either way.

## 6. WORD RUSH HAD NO MUTE

`.audio-control` is hidden on every screen except the arena, the lobby, the
Daily and home. That was survivable while a player could walk to Settings, and
is not once a rush player is held on their board for the whole match. `scr-rush`
is on the list now: a screen you cannot leave has to carry its own volume.

## 7. TESTS

`test/match-lock.mjs` (`npm run test:lock`, wired into CI): 58 assertions in a
real browser against the real client — the pull in both modes, the lock from
every route into it, the menu's affordances, the dialog's safe default and its
exit, the release when the match ends, and the spectator's freedom. Plus one
server-side assertion for the forfeit wording.

Two existing tests were found to be asserting nothing. The Word Rush lobby
section compared settings labels for exact equality against labels that carry
an icon (`"🎮Game mode"`): the positive assertions were honestly red, but the
NEGATIVE ones ("bomb mode does not show the rush settings") were permanently,
invisibly green — a sheet leaking every rush control into bomb mode would have
passed. They match on substance now. The mobile suite's waiting-for-host note
walked to the lobby mid-round, which is a nav that no longer exists; it forces,
which is the one path a player still has to that state and exactly the desync
the note is for.

---

# SpellBomb V13.0 — the match stops hiding behind a button

_Shipped 2026-08-28. Player-facing notes live in the Updates section of the
About page (`public/js/patch-notes.js` + `public/js/patch-art.js`). This file
stays the long engineering version._

Every decision about the game you are about to play — the mode, the hearts, how
fast the words get evil, whether chaos is on — lived behind a 12px grey ghost
button in the corner of somebody else's card, labelled "Match settings". A host
opened it once, if ever. Nobody else in the room knew it existed. "What are we
playing?" was answered out loud, by a person, every single time, in a lobby
whose entire job is to answer that question.

The controls themselves were fine. Their WEIGHT on the page was the bug.

## 1. THE MARQUEE — the match, on the page, moving

`.match-marquee` (`#openSettingsBtn`, now a slab rather than a button-shaped
apology) sits between the room's pulse and the roster and is the widest object
in the lobby column. It does not describe the settings, it **is** them: the
mode medallion, a live chip per setting in force, and an intensity bar.

It is painted by `paintMatchTicket()` — the same function that paints the
sheet's ticket, off the same `matchChips()` list — so the lobby and the sheet
can never disagree about the match. `renderSettings` already ran on every
`room_update` whether the sheet was open or shut; the marquee simply gives that
work somewhere visible to land.

It keeps the id, so every existing wiring (open, focus return, Escape) is
untouched, and it is still open to EVERYONE: a non-host taps it to read the
match rather than to change it, and the CTA says which (`TUNE` / `VIEW`).

**BECKON.** Until somebody in this room has opened the sheet once, the marquee
asks — an expanding ring, removed on the first open, restored by
`resetLobbyEntrances()` when a new room is entered. An invitation, not a
permanently flashing thing.

## 2. INTENSITY — six controls, one number

"Evil growth, one heart, Hard start" is three facts. It is not a feeling, and a
room reading three facts still cannot tell whether the last tap made the match
harder or softer — which is the one thing anybody wants to know while they are
tapping.

`matchHeat()` sums every control into 0-100 and `HEAT_TIERS` names the result
(CHILL → CASUAL → SPICY → BRUTAL → UNHINGED), each with its own colour. It is
painted twice — in the marquee and at the top of the sheet — and the colour
propagates: the marquee's border glow, its left-edge tint and its tier word all
track `--heatc`, so a chill room glows green and an unhinged one glows red
before you have read a word of either.

The weights let the controls that genuinely decide how brutal a match is
(hearts, starting tier, growth) dominate the ones that only flavour it. Rush,
which has no hearts and no ladder, sits in a narrow band rather than pretending
to span the same scale.

The bar's `width` is a **transition, not a repaint**: the marquee is painted in
place rather than replaced, so the fill slides to its new length and a tap
inside a dialog one person has open is visible as motion on the page everybody
else is looking at.

## 3. THE CHANGE IS AN EVENT

`bumpMarquee()` compares `matchHeat(lastSettingsSeen)` to the new heat before
`lastSettingsSeen` is overwritten, and flashes the slab **hot or cold**
accordingly — harder is not the same event as easier and no longer looks like
it. The medallion spins, the chips re-deal in order, and every chip whose
setting actually moved is `.lit` for exactly one paint (repainted, not toggled,
so there is no cleanup and no stuck highlight).

## 4. THE CONTROLS, MADE WORTH TOUCHING

- **Rows are cards** with a face on each (`SETTING_ICONS`, the same icons the
  ticket chips use — the row you tap and the chip it produces are visibly the
  same object). Six rows of equal-weight bold text is a form; a stack of
  hoverable cards is a set of choices.
- **The answer is lit.** The chosen option was `var(--cool)` flat: a slightly
  different blue, findable only by comparison. It is now the only thing in its
  row with a gradient, a glow, a raised inner edge and a slow sheen, and it
  `.pop`s on selection — including on a re-tap of the option already chosen,
  which emits nothing and used to look broken.
- **Hearts are hearts.** `3` in a stepper is a number you have to convert into
  a feeling. Five pips with three lit is the feeling, and taking one away
  visibly empties a heart.
- **The press is answered before the server is.** `settingSpark()` fires a
  spark burst out of the control on the tap itself; the `room_update` that
  actually changes the setting is a round trip away.
- **The rows deal in** on open (a 26ms stagger behind the card animation).

## 5. ROLL A MATCH

`#settingsRoll` (host only) emits `hearts`/`turnStyle`/`startTier`/`growth`/
`chaos` in one patch — every value drawn from `SBSettings.ENUM_VALUES`, so the
server's validator has nothing to reject. It is the control that turns the
sheet from something a host configures once into something a room plays with:
one tap, five things move, and the intensity bar swings somewhere nobody chose.

**The mode is deliberately NOT rolled.** Which game you are playing is a
decision the room made out loud; having the dice change it is a prank.

**A sweep gets one announcement.** `announceSettingChange` fires per changed
key, so a roll was five toasts and five overlapping sounds for every non-host
in the room. Three or more changes in one update now gets a single line and a
single cue; only a deliberate single change gets the per-setting announcement
it is actually informative for.

**The foot sticks.** The panel is eight rows tall on a phone and the dice was
below all of them — a control nobody scrolls to is a control that does not
exist. `.settings-sheet .vs-foot` is `position:sticky`, and the card gives up
its bottom padding to it (a sticky `bottom:0` parks at the scrollport's padding
edge, so padding left on the card is a strip below the buttons that the panel
keeps scrolling through).

## 6. THINGS THAT DID NOT CHANGE

The protocol. `SBSettings` is still the one source of truth for legal values,
`sanitizeSettings` still validates every patch server-side, and nothing above
sends a key or a value that did not already exist.

## 7. THE PARTS THAT ARE ONLY DECORATION SAY SO

The specular sweep across the marquee is a **pseudo-element**, not the `<span>`
it started as: a real element translated to 320% of its own width has a bounding
box past the viewport on a 360px phone, and the lobby's overflow QA
(`lobby-live.mjs` §8) walks real elements. Clipped by `overflow:hidden` it was
never *visible* out there — but invisible overflow is exactly what that check
exists to keep out of the lobby, and a decoration is not worth an exception.

Everything animated here is a transform or an opacity, everything decorative is
`pointer-events:none`, and the whole block folds down under
`prefers-reduced-motion` — the bar keeps its width, the answer keeps its
gradient, the lit chip keeps its border, and the motion simply stops.

## VERIFIED

`npm test` (every unit suite + the 128-check server integration),
`npm run test:lobby` (75), `npm run test:mobile` (172),
`npm run test:screens` (34), `tsc -p tsconfig.json`. The roll was driven
end-to-end through the mock socket: the emitted patch is schema-legal, and
applying it back flips the marquee to BRUTAL at 62%, lights four chips and
raises no console error.

# SpellBomb V12.9 — the film does not end, it becomes the board

_Shipped 2026-08-28. Player-facing notes live in the Updates section of the
About page (`public/js/patch-notes.js` + `public/js/patch-art.js`). This file
stays the long engineering version._

V12.8 gave Word Rush a film. It was a good film and it ended the way a banner
ends: a 170ms fade to nothing, and then a countdown over a board that had been
sitting there the whole time — which is, word for word, the complaint the film
was written to answer, moved two and a half seconds later. The seam was
everywhere. The film rolled one of six palettes and took it with it, so the
mode was two and a half seconds of one colour scheme and then sixty of another.
The film's letterbox retracted inside the film, so the screen changed shape
twice before the round started. And GO then *dealt the board in from nothing*,
four seconds after the film had already slammed it into place.

Nothing in this release is a new feature. It is the join.

## 1. THE FILM DOES NOT END. IT BECOMES THE BOARD.

The last act of the show is a **handoff**: a plain FLIP against the real
element. `handoff()` measures where the seven `.rfxh` of the show are, measures
where the seven `.rush-hex` of the live comb are, and writes `--hx/--hy/--hs`
per hex — centre-to-centre, so it is right whatever the two combs size
themselves to (the show's is deliberately smaller than the board's). Nothing is
cloned, nothing is positioned by hand and nothing assumes a layout, which is
why it keeps working on a phone, in landscape, and at every one of the five
arrivals.

Underneath, `.rush-comb.rfx-taking` brings the real board up to full strength
over the first 62% of the flight, and the ghosts hold full opacity until the
last third and then dissolve. So what lands is the board and what leaves is the
picture — never a board appearing out of nothing when the picture goes.

It is a **dissolve rather than a swap** because the two objects are now the same
object: `.rush-hex.center` is painted from `--rush-a`/`--rush-b` with the same
gradient and the same angle as `.rfxh.ctr`.

**It refuses rather than guesses.** No destination, a different number of seats,
or any rect with no width or height (a screen nobody is on, a comb not painted
yet) returns `false`, and the caller falls back to exactly the fade it did
before. Three `return false`s, pinned in `client-ui.test.js`.

The QA does not assert this by class name. It samples the seven ghosts and the
seven seats in mid-air, twice, and asserts the worst centre-to-centre distance
is **converging** and finishes **under 6px**.

## 2. AND IT IS PAID FOR OUT OF THE FILM'S OWN BUDGET

The 3·2·1 is the part that tells a player when to start typing, and it is never
allowed to be the part that gets shortened. A tail that grew from 170ms to
420ms and took the difference out of the reserve would be the film costing the
round exactly what it promises never to cost it.

So the budget is **split**, not extended:

```
FULL_MS   = 2500                       // the whole opening, unchanged
HANDOFF_MS= 420 ; SHOW_MS = FULL_MS - HANDOFF_MS
r.handMs  = min(HANDOFF_MS, budget * 0.32)
r.showMs  = budget - r.handMs          // and --rfx-t = showMs / SHOW_MS
```

The total wait is what it always was, `COUNTDOWN_RESERVE_MS` is untouched, and
on a short window the flight shrinks with everything else rather than being the
one thing that does not scale. The film's own tail was tightened to match
(title 1.02→.96s, tag 1.34→1.16s, stats 1.46→1.30s, skip 1.7→1.48s) so the
show is settled before the flight starts rather than still arriving into it.

The QA asserts the arithmetic (`SHOW_MS + HANDOFF_MS === FULL_MS`,
`showMs + handMs === ms`) and then the property that actually matters, in
milliseconds rather than in which digit is on screen: **the countdown is still
handed its full reserve** off the room's clock the moment it is armed.

### …and seven letters in the air still count as a film on screen

`playing()` is what `rush_go`, `rush_resync` and `RUSH.reset` ask before killing
whatever is up. It used to go false when `finish()` ran — which, with a 170ms
fade, was close enough to true. With a 420ms flight it is a bug: a round could
start underneath letters still moving, which is the one thing those three
deadlines exist to stop. `live` now stays armed until the last node is gone,
and calling it ends the flight *this frame* instead of waiting it out. The QA
waits for the `.fly` class, then fires `rush_go`, and asserts the overlay is
hidden, empty and the board typable 60ms later.

Three ways out, differing only in how the board is left behind:

| exit | when | what happens |
|---|---|---|
| `hand` | the show ran its length | the letters fly home over `handMs` |
| `fast` | the player skipped | they still fly home, capped at `SKIP_MS` (170) |
| `cut` | the ROUND took the screen back | the old hard fade, no flight |

A skip is the player saying "get out of the way", not a request to be punished
with a hard cut — but a `cut` is `rush_go` arriving, and a flight there would be
a cinematic playing over a live round.

## 3. THE MATCH KEEPS THE COLOUR IT WAS OPENED IN

`keepTheRoom(roll)` writes the roll onto `#screen-rush` as `--rush-a` (hero),
`--rush-b` (accent) and `--rush-c` (ground), and every accent in the mode's
stylesheet now reads off those three instead of a hardcoded honey: the centre
hex and its hover/used/hit/note states, the clock and its glow, the fuse, the
countdown digit, the board hint, the word box's border and its worth readout,
and the per-word rings.

**The safety property is the defaults.** `#screen-rush` declares
`--rush-a:var(--fuse); --rush-b:#ff9e00; --rush-c:#1a1030` — the exact values
that were hardcoded in those rules before this existed. No film (declined,
reduced motion, a late join, `rush-fx.js` failing to load) means no roll, means
every rule computes to what it always computed to. A whole QA section
(`3j`) plays the no-film path and asserts the board and the clock are still
`rgb(255, 183, 3)`.

`--rush-accent`, declared in V12.1 and read by nothing, now points at
`--rush-a` and is finally true.

**Two things never follow the roll.** `#screen-rush.final` is red and `.rush-go`
is green, whatever was rolled, because a signal that changes colour between
matches is one a player has to re-read instead of recognise. Both are pinned:
the escalation block must not mention `--rush-a`, and neither must GO.

`dropTheRoom()` runs on `rush_match_start` and on `RUSH.reset` — a palette left
behind is a screen that is a different colour for reasons nobody can see, two
matches later.

### The room itself

`#screen-rush::before` was the last-ten-seconds vignette and is now the base
layer too: a `--rush-c` wash that is **transparent across the middle 40%** and
only paints the periphery, for the same reason the red one is — nothing a
player reads for sixty seconds may ever be tinted. `.final` overrides it
outright rather than blending with it.

## 4. THE SCREEN CHANGES SHAPE TWICE IN A MATCH, NOT FIVE TIMES

The letterbox was the tell that something was about to happen, and it was
throwing itself away: `rfxBarTop`/`rfxBarBot` retracted at 82% of the film, so
the bars lifted *before* the thing they were announcing, and the countdown then
had no letterbox at all.

They now close once and hold. `.rush-curtain` — one element, two `<i>`, off
screen and `visibility:hidden` by default — takes over the identical rectangles
in the identical place when the overlay tears down, and `#screen-rush.opening`
holds them down through the 3·2·1. **GO is the only thing that lifts them**,
which is also the frame a player may start typing in.

They are on an element rather than on `.rush-overlay` for a specific reason: the
overlay is cleared when the count hits zero and rebuilt when `rush_go` lands,
and bars living on it would blink out in that gap — one frame of the screen
changing shape twice, which is the opposite of what they are for. At `z-index:98`
they sit above the app header (96) and below the film (120), because a letterbox
that stops at the top of the page chrome is not a letterbox.

### The countdown is the same shot

Under `.lit`, `.rush-overlay.intro` stops being a flat `rgba(10,7,20,.7)` scrim
and becomes the film's own ground in the film's own rolled colour, at **exactly**
the alpha `.rfx.hand` settles that ground to (.88 both sides — the film's ground
moved onto `.rfx::before` so it could be faded rather than only cut). The film
tears down and the overlay takes over inside one frame, painting the identical
pixels — so what the player sees is the ground they already had, now with the
board they were just handed showing through it.

`keepTheRoom` is called by `onHand`, a callback `rush-fx.js` fires the instant
the last act begins, **not** on the promise. Waiting for the promise meant the
film handing over to a screen that was still the old colour with no letterbox
on it: one frame of flicker in the exact place this is trying to be seamless.
It is still called on `.then()` as well — it is idempotent, and the belt costs
nothing.

The board also stops being dimmed twice. `.rush-comb.dead` puts the hexes at
50% for the whole intro and the scrim is already saying "not yet"; under
`.lit.opening` the hexes stay at full, so the seven letters land on a solid
board. Still not clickable — `pointer-events:none` is untouched.

## 5. GO NO LONGER DEALS A BOARD THAT IS ALREADY THERE

`combArrive` deals the seven hexes in from `scale:.2, y:-26`, which is right
when GO is the first time a player has seen them and wrong when the film put
them there four seconds ago. Dealing it twice is the film and the round
disagreeing about what just happened.

`combIgnite` is the handed-over case: one beat outward from the centre seat —
the seat every word has to start on — over hexes that never leave their places
(`[3,1,4,0,2,5,6]`, centre first, then the two seats it touches, then the
corners). Same seven elements, no new ones, and the eye follows the path the
arrival taught it. `S.handedOff` chooses, and is cleared by the round starting,
by a resync, and by `dropTheRoom`.

## 6. HOUSE RULES, unchanged and re-observed

* **Transform and opacity only.** The flight writes three custom properties and
  nothing else; `client-ui.test.js` asserts `handoff()` never touches `top`,
  `left`, `width` or `height`. The copy around the board fades and drifts but
  keeps its box, so the comb the ghosts fly out of cannot move under them.
* **Nothing is left running behind a screen nobody is on.** `teardown` gained
  one job — giving `.rfx-taking` back to the live comb — and it is unconditional
  on every exit, including the mid-flight kill.
* **Reduced motion does not play at all.** It never reaches any of this: the
  film declines, so no roll is ever kept, so `.lit` never goes on and every gate
  in the blend hangs off `.lit`. The belt-and-braces block names the new layers
  anyway.
* **Progressive enhancement.** `onHand` is called inside a `try/catch`: a caller
  that throws must not be able to strand a cinematic on screen.

## Tests

`npm test` (27 suites, 1146 checks), `test:rush` (223, up from 194),
`test:screens` (34), `test:mobile` (172) and `test:board` (94) all green.

New QA sections: **3i** (the handoff, measured in the air), **3i·2** (the round
starting kills a flight mid-air) and **3j** (no film means the mode is exactly
what it was). Seven new `client-ui.test.js` cases cover the FLIP's refusals, the
budget split, `playing()` through the flight, the kept palette and its defaults,
the two signals that never follow the roll, `combIgnite`, and the curtain.

One existing test was repaired rather than relaxed: the "runIntro is armed on
all three paths" case sliced `openTheMatch` to a fixed 1400 characters, which a
longer comment walked past. It is bounded by the function's own closing brace
now — a window that has to be widened every time a comment is added is a window
that will one day be widened past the thing it is guarding.

---

# SpellBomb V12.8 — Word Rush opens with a film, and it is about your board

_Shipped 2026-08-28. Player-facing notes live in the Updates section of the
About page (`public/js/patch-notes.js` + `public/js/patch-art.js`). This file
stays the long engineering version._

Word Rush started the way a form starts: a countdown appeared over a board that
was already sitting there. The Gauntlet gets a film when it opens and Word Rush
got a number, which is exactly the wrong way round — the Gauntlet is a mode you
unlock once a day, and this is the one people race their friends in.

`public/js/rush-fx.js` is new: the match opening.

## 1. IT IS ABOUT THE BOARD, NOT ABOUT THE MODE

The obvious version of this feature is a title card — the name of the mode over
some particles. That is a splash screen, and a splash screen is a toll booth
you pay every match, which is why the Gauntlet's own note calls a memorised
cinematic "a loading screen".

So this one is a BRIEFING. The seven letters you are about to play come out of
a storm of letters and slam into their **real seats** — same three-column grid,
same centre — the centre ignites last because it is the letter every word has
to start with, and the strip underneath is the actual board payload: how many
words are hiding in there, how many pangrams, which round. Every board is
different, so it has new content every single time by construction rather than
by authoring.

`buildComb` reads `board.outer` and `board.center`; `buildStats` reads
`totalWords` / `totalPangrams`. Both are pinned in `client-ui.test.js`, and the
QA asserts the rendered letters are the board's own (`ACITPNL`, centre `T`).

## 2. IT CANNOT COST THE PLAYER A SECOND OF THEIR ROUND

This is the part that took the design work. `startRushRound` emits
`rush_round_intro` with `startsAt = now() + RUSH_INTRO_MS` (4.6s) and schedules
`goRushRound` on the same timer. **The clock starts when the clock starts,
whatever the client is doing.** A cinematic that thinks in durations therefore
eats the 3·2·1 — the part that tells a player when to start typing.

So `RushFX.open()` is told when the round begins and works backwards:

```
budget = min(FULL_MS, msLeft - COUNTDOWN_RESERVE_MS)   // 2500, reserve 1900
if (budget < MIN_MS) return null                        // 1100
```

* The countdown is reserved **first**, always.
* A window too short for the letters to land is **declined outright**, not
  truncated — half a cinematic is worse than none. A late join, a slow load or
  a resync into a running round simply gets the countdown it always got.
* The whole timeline is scaled by `--rfx-t` (`budget / FULL_MS`), so a short
  window plays a *faster* version of the same film rather than a clipped one.
  Every duration in the CSS is written as `calc(… * var(--rfx-t))`.

And `runIntro` is armed on **all three paths** — declined, resolved, rejected —
so a cinematic that throws cannot swallow the countdown. `client-ui.test.js`
counts the three call sites; the QA drives a 2200ms window and asserts no film
plays and the countdown is intact.

Three more hard deadlines kill a film that is somehow still on screen:
`rush_go` (the round is running), `rush_resync` (catching up is not a moment
for a film) and `RUSH.reset`.

## 3. ONCE PER MATCH

Rounds two and three of a best-of are the same sixty seconds continuing; a film
in front of each is a toll booth. Gated to round one, pinned in both suites.

## 4. NEVER THE SAME TWICE

Six palettes × five arrivals (`slam`, `spiral`, `cascade`, `swarm`, `fold`) ×
six screen effects, before the kickers and taglines are counted — over a
thousand combinations. The storm is always **letters**, never emoji the way the
Gauntlet's is: the mode is a word game and the debris should be the raw
material.

## 5. THE BOARD TUNES UP IN FRONT OF YOU

`rushCinemaCue` is the one cue in the mode allowed to be a performance rather
than feedback — it plays once, over something nobody is trying to type through
(everything else in Word Rush is held under 0.13; this peaks at 0.38, still
under the leaderboard fanfare's 0.64). The seven letters land on the **exact
notes those seats will own for the whole round**, so by the time a player types
their first letter they have already heard it.

## 6. HOUSE RULES

Straight from `gauntlet-fx.js`, because they are load-bearing: transform and
opacity only; every node the roll builds is torn down when it ends; reduced
motion means it does not play **at all** rather than playing slowly; and any
input skips it — with `stopPropagation` in the capture phase, so the key that
skips the film does not also land in the word box. That last one is asserted
directly: after a keypress, the input is still empty.

It is a progressive enhancement in the strictest sense. `word-rush.js` calls it
inside a guard and ignores the result; if `rush-fx.js` fails to load, the round
opens exactly as it did before.

## 7. TESTS

* `word-rush-qa.mjs` — three new sections (20 checks): the film plays with a
  rolled palette/arrival/effect and shows the board's own letters, centre and
  counts; it hands over to the countdown and tears down every node; round two
  does not replay it; a short window declines with the countdown intact; a
  keypress skips it and does nothing else; a round starting kills it and the
  board is immediately playable.
* `client-ui.test.js` — four structural pins: the countdown is reserved by
  name, a short window is declined rather than rushed, `runIntro` is armed on
  all three paths, the film is gated to round one, teardown both empties and
  hides, all three skip sites exist, and the comb/stats are built from the
  board payload.
* `audio.test.js` — the opening cue is swept with the rest (880 variants now).

npm test (27 suites, 1136 checks), test:rush (194), test:screens (34),
test:mobile (172) and test:board (94) all green.

# SpellBomb V12.7 — Word Rush: the box knows what a word is worth, and the round arrives

_Shipped 2026-08-28. Player-facing notes live in the Updates section of the
About page (`public/js/patch-notes.js` + `public/js/patch-art.js`). This file
stays the long engineering version._

Everything here is around the game rather than in it. No rule, no number and no
scoring path moved; `lib/word-rush.js` is untouched apart from what shipped last
release. What changed is what the player can see and hear while the same minute
plays out.

## 1. TYPING WAS NEUTRAL

You assembled letters in silence and found out what happened after the enter
key. Every keystroke is now forward-looking: the box says what a word of that
shape would pay, the border warms as the value climbs, and the moment all seven
letters are in play the whole thing turns gold and says PANGRAM — with the
jackpot already in the number — before you have committed to anything.

The live combo multiplier rides along, so the same word is visibly worth more
while you are hot. Watching that number sit next to a draining combo meter is
the clearest argument the mode can make for typing faster.

### It is not a hint, and that is enforced

This is the one thing worth being careful about, so it is stated in the code
and pinned twice:

* `paintWorth` is arithmetic on the letters **you** typed against the scoring
  table the server already sent in `rules`. It never consults anything about
  which words exist.
* A real word and a nonsense word of the same shape are told exactly the same
  thing. `word-rush-qa.mjs` asserts `TACIT` and `TACIP` produce identical
  output; `client-ui.test.js` asserts the function's source never mentions the
  answer list.
* It stays silent about anything that could not score anyway — too short, off
  the board, or not opening on the centre — which is also what keeps the
  readout meaningful when it does appear.

`wordBase` mirrors `baseScore` in the rules engine, per-letter tail included,
so the number the box promises is the number the server pays.

## 2. THE ROUND INTRO COULD NOT FEEL LIKE ANYTHING

`runIntro` rebuilt the entire overlay's `innerHTML` **every 120ms** — eight
times a second, on the largest piece of text on the screen. Every CSS animation
on it was therefore restarted before it had played two frames. The countdown
was not landing; it was being retyped.

Built once now, with only the digit node touched, and only when the digit
actually changes. Which finally buys the intro the thing it should always have
had: each number punches in, the count is played in the BOARD's key rather than
as three generic beeps, and the hint says what is actually in the board you are
about to play (`40 words · 1 pangram`).

`.ri-count` also had to learn two jobs, because "GET READY" at digit size does
not fit a phone.

## 3. THE MINUTE HAS TWO ENDS

`combArrive()` deals the seven hexes into their seats on GO, in the same reading
order the seats are numbered in. `combSlam()` shuts them at 0:00, stagger
reversed, so the round reads as a thing that started and finished rather than a
screen that stopped accepting input. Both reuse the hexes already on screen and
add no elements.

## 4. THE ANNOUNCER JOINED THE BAND

The banner fires constantly during a round — lead changes, pangrams, streaks,
milestones, your own place moving — and was reaching for whatever stock sample
was nearest: `rare_unlock` for a jackpot, `bomb_critical` for danger,
`hard_word` for tension. Six borrowed samples from three different parts of the
game, landing on top of an instrument that is in a specific key.

`rushCallCue(tone)` gives each tone its own cue in the board's key, and each is
a SHAPE rather than a pitch, because a player learns what a banner means from
the shape long before they finish reading it: a jackpot rises and opens the
room, a lead change lands on a floor, danger falls onto one, and the tense cue
deliberately has no floor at all — nothing answers it, which is the point.

All of them are captions, not events (≤ 0.13 peak): the thing being captioned
already made its own noise. `local` calls — a rung, a combo break, your own
place changing — stay silent here for exactly that reason; they played their
sound at the moment they happened.

## 5. TESTS

* `word-rush-qa.mjs` — a new section 3e (15 checks): the intro is one node that
  survives a second rather than an overlay being rebuilt; the worth readout
  climbs with length, escalates the box, includes the jackpot, applies the live
  multiplier, stays silent on anything unscoreable, and reads identically for a
  real and a fake word of the same shape.
* `audio.test.js` — the six announcer tones are distinct, are captions rather
  than events, and hold their shapes (danger falls onto a floor, a jackpot
  rises, tension is never given one). The whole-game sweeps now cover **856**
  cue variants.
* `client-ui.test.js` — `paintWorth` may not consult the answer list; the intro
  builds its overlay exactly once.

npm test (27 suites, 1136 checks), test:rush (174), test:screens (34),
test:mobile (172) and test:board (94) all green.

# SpellBomb V12.6 — Word Rush: something to chase when you are losing, and a room you can feel

_Shipped 2026-08-27. Player-facing notes live in the Updates section of the
About page (`public/js/patch-notes.js` + `public/js/patch-art.js`). This file
stays the long engineering version._

The brief was "max out user satisfaction". The useful way to read that is: find
where satisfaction is LEAKING, rather than add another effect on top of the
ones that are already landing. Two leaks, and they are both structural.

## 1. THE LADDER — the mode had nothing to say to a losing player

Word Rush is a race, and in a sixty-second race with four people, three of them
are not winning. `lib/word-rush.js` has always had the answer to that: the
progress ladder, a private climb measured against the BOARD rather than against
the other players — Warming Up → Solid → Sharp → On Fire → Wicked → GENIUS →
LEGENDARY. You can be dead last and having a LEGENDARY minute.

It shipped as this:

```html
<span id="rushLadderLabel" class="rush-ladder-label"></span>
```

Six characters of grey text in the corner of the found-words header, showing
only the CURRENT rung name. No indication that there was a next one, no
indication of how far away it was, and a "climb" that consisted of the word
quietly changing. Nobody was chasing it because there was nothing there to
chase.

### What it is now

A rail: the rung, the next rung, **and the exact points between you and it**.
"GENIUS in 105" is a goal; "Wicked" is a word. The bar fills through the
*current* rung rather than across the whole board, so there is always a finish
line inside sprinting distance — a bar that creeps 4% per word for sixty
seconds is a bar nobody looks at twice.

Climbing a rung is now an event on the scale of a lead change (flash, sound,
haptic, a line across the screen), because for most of the room it is the only
event they are going to get.

### The server sends both thresholds

`ladderRank` returned `frac` (score ÷ perfect) and `next.at` (the next rung's
absolute score). Drawing a bar through the *current* rung from that means
reverse-engineering the rung's start out of a fraction and a board total, and a
bar that computes its own origin will eventually disagree with the label above
it. So `ladderRank` now also returns `at` — the score this rung began at — and
the client's arithmetic is `(score - at) / (next.at - at)`. Two numbers on the
wire, no derivation, impossible to drift.

### …and it has to be on screen

Putting it under the honeycomb, where the old label was, is where I first put
it, and it was below the fold on a 1100×880 window — the board plus the input
already fills a laptop. So it lives in the side rail beside the standings,
which was half empty on desktop and is the strip that rides ABOVE the board on
a phone: the one place in the layout visible in both. It also belongs there by
meaning — it is the half of "how am I doing" that is not about anybody else.

## 2. FEELING THE ROOM — the dead air was the biggest leak

The worst fifteen seconds in Word Rush are the ones where you cannot see a
word. The board is static, nothing happens, and the mode goes completely dead
in exactly the moment it most needs to hold on to you.

But the room is not dead in those fifteen seconds — three other people are
finding words, and the server has been sending their word counts on every tick
the entire time. That was arriving as a number quietly changing in a list
nobody watches. Now every word somebody else finds pulses their row, so the
dead air fills with people racing you.

It reveals nothing new: a COUNT, never a letter, exactly as the scoreboard
already showed. The mode's one real secret-keeping rule is not being bent, and
the QA asserts no rival letters ever reach the screen.

One sound per TICK rather than per rival — four bots finding a word on the same
tick is four rows lighting up, and four separate clicks is a machine gun.

### Your own place changing

The most personal thing that can happen in a race, and it was a two-character
label quietly rewriting itself in a corner. It is now called by name in both
directions — "YOU PASSED BOB!", "MIA JUST PASSED YOU" — with taking the lead
outright getting its own headline. Both directions matter: the first is the
payoff for the last ten seconds of typing, the second is the reason to type for
the next ten.

## 3. THE SCORE CLIMBS, AND A COUNT-UP BUG WORTH RECORDING

The score snapped from 340 to 395. A number that lands already correct is
information, not a reward, so it now rolls over ~340ms.

`FXE.countTo` could not be used as-is, and the reason is a real trap: it tweens
a **fresh object** each call, so its own `killTweensOf(o)` has nothing to kill.
Two words 200ms apart start two tweens that both write `textContent` every
frame; they fight, and the number can settle on the older one's target. Word
Rush therefore owns its counter, keeps it on the element, and a new find kills
the one in flight and starts from **whatever is on screen right now** — which
is also what makes a fast run read as one continuously climbing number instead
of a series of restarts.

The QA now waits for the roll to settle and asserts the property that actually
matters: wherever it travels, it lands exactly on the server's number.

## 4. HAPTICS, AND ONE MORE FLOURISH

A sixty-second mode played mostly on a thumb had one whole feedback channel
switched off. Every pattern is short — a find is a tap, not a rumble — and all
of them are gated by the same `window.SHAKE_ON` switch as the screen shake,
which is the control a player reaches for when they want the game to stop
hitting them. A find scales with the word, a rung is a double tap, a lost combo
is the shape of something letting go, a pangram is a five-beat thump, and each
of the last three seconds gets its own.

Seven letters and up also throws the WORD itself across the middle of the
board. Only seven-plus: a flourish common enough to become background has
stopped being a flourish.

## 5. TWO LAYOUT BUGS THE LADDER EXPOSED

Both pre-existing, both invisible until something with text in it was put in
that panel:

* **`.rush-side` had no `min-width: 0`.** A grid item defaults to
  `min-width: auto`, so the horizontally-scrolling rank strip inside it forced
  the whole panel 110px wider than its column on a phone. The scroller is
  allowed to scroll; the panel is not allowed to grow. `.rush-main` had always
  had the fix; the side rail had never needed it because nothing in it reached
  its right edge.
* **The ladder's points-to-next was the thing being squeezed.** In a row too
  narrow for both, flex squeezes whatever can be squeezed — which collapsed
  "GENIUS in 105" to **zero width** and kept the rung name. That is exactly the
  wrong way round: the name is a word, the number is the goal. The number is
  now `flex: 0 0 auto` and the name truncates instead.

## 6. TESTS

* `word-rush-qa.mjs` — a new section 3d (16 checks): the ladder names its rung,
  its next rung and the points between, fills through the current rung only,
  and reacts when climbed; a rival finding a word pulses their row and one who
  did not is untouched; no rival letters ever reach the screen; being passed
  names the passer and taking the lead is its own headline; an eight-letter
  word is thrown across the screen and a four-letter one is not. Every score
  read in the file now goes through `settledScore`, which waits for the roll
  and asserts it lands on the server's number.
* `word-rush.test.js` / `audio.test.js` / `client-ui.test.js` unchanged and
  green.

npm test (27 suites, 1133 checks), test:rush (159), test:screens (34),
test:mobile (172) and test:board (94) all green.

# SpellBomb V12.5 — Word Rush had no sound at all, and now the board is an instrument

_Shipped 2026-08-27. Player-facing notes live in the Updates section of the
About page (`public/js/patch-notes.js` + `public/js/patch-art.js`). This file
stays the long engineering version._

The brief was "the SFX need an utter overhaul". Investigating it turned up
something better than a brief: there were no SFX. Word Rush has been shipping
**completely silent** — and it silently swallowed every sound rather than
failing, which is why nobody had a bug to file.

## 0. THE BUG — the whole mode was mute, and nothing ever threw

`game.js` declares the mixer as:

```js
const AudioFX = (() => { … })();
```

at the top level of a **classic script**. A top-level `const` goes into the
global *lexical* environment and **never onto the global object**. The binding
is perfectly visible to every later script in the same global scope — and
`window.AudioFX` is, and always was, `undefined`.

`public/js/word-rush.js` reached for it through `window` **22 times**:

```js
if (window.AudioFX) AudioFX.play("bomb_explosion", { vol: .55 });
```

That reads like a defensive guard. It is a guard that can never open. Every
sound in the mode — the keystrokes, every find, the pangram, the countdown,
the explosion, the results show, and the combo cues added in V12.4 — was
behind it. Nothing threw, because the call inside was never reached; nothing
logged, because there was nothing to log. The mode was not quiet. It was mute.

`public/js/gauntlet-fx.js` had the same line once (`const A =
window.AudioFX`), silently killing the entire ignition cinematic's audio.

**The fix** is one accessor in each file, reading the binding rather than the
object, `typeof`-guarded because a temporal-dead-zone reference to an
unevaluated `const` *throws* rather than returning undefined:

```js
const AFX = () => (typeof AudioFX !== "undefined" && AudioFX) || null;
```

**The pin** matters more than the fix. This class of bug is invisible in review
(the call inside the guard is correct), invisible at runtime (nothing throws),
and invisible to every unit test (jsdom has no audio anyway). Only a source
scan catches it, so `client-ui.test.js` now scans five client files for
`window.AudioFX` and additionally asserts that `AudioFX` is still declared as a
top-level `const` — because the other way to "fix" this is to assign it to
`window` as well, which leaves two truths and one of them going stale.

The QA harness asserts the live shape too: `typeof AudioFX === "object" &&
typeof window.AudioFX === "undefined"`, in a real page.

## 1. THE BOARD IS AN INSTRUMENT

With the mode audible again, turning the old sounds back on was the least
interesting thing available. The rest of this is a rescore, and it rests on
something V12.4 made possible without meaning to: **the letters no longer
move.** A seat that never moves can own a NOTE that never moves.

### 1a. Seven seats, seven notes

`RUSH_SEATS = [0, 1, 2, -5, 3, 4, 5]`. The six petals climb the scale in
reading order, so the board's geography and its pitch agree — a run of letters
left-to-right sounds like a run of letters left-to-right.

The centre is **not a seventh petal**: it is the root an octave below the run
(−5 is one octave in a five-note scale). Every legal word therefore opens on
the same low grounding note, and the one rule of the mode is something you can
hear rather than something you have to be told.

`S.seat` in the client is the letter → seat map, rebuilt with the board and
stamped onto each hex as `data-seat`. Both the note played and the hex lit come
from that one lookup, so the tune and the light cannot drift apart.

### 1b. Typing plays notes; a word plays back as a melody

`rushLetterCue(slot)` is the quietest cue in the game (peak ≤ 0.03, held to the
same ceiling as a hover) because it fires on every keystroke of every word.
Off-board letters get the game's plain keystroke instead — they are not on this
instrument, so they do not get one of its notes.

`rushWordCue(slots, …)` plays the word BACK: one note per letter, in the typed
order, on that letter's seat, in time with the ripple already crossing the
honeycomb. TAIL and PLATINUM are different tunes and nobody authored either —
the player writes them by playing. This is the answer to "more variation" that
does not involve shipping more WAVs.

Keyboard input goes through the `input` event rather than `keydown`, because
that is the only signal covering every way a character can arrive (physical
keys, phone keyboards, autocorrect, paste). A `rush-cleared` event re-syncs the
tracker to the box's **current** value on submit/backspace — snapping it to `""`
would make the next keystroke look like a whole word arriving and play every
letter of it.

### 1c. Length is the curve, and the curve had to be monotonic

Length is the scoring curve, so it has to be the loudest signal in the cue.
Getting there took two corrections that are worth recording, because both were
found by measurement rather than by ear:

* **Overlapping notes sum.** A phrase is played faster than any of its notes
  decay, so nine notes at the four-letter level summed to a wall — the first
  draft had a nine-letter word peaking at 0.49, louder than the pangram.
* **Over-correcting that inverted the curve.** Cutting per-note level with
  length made a *six*-letter word land quieter than a four — the cue telling
  the player the exact opposite of what the scoreboard was.

The fix is to thin the phrase rather than turn it down: `ring = min(dur, gap*5)`
caps how many notes can sound at once (a fast phrase is played staccato, which
is also just how phrases are played), and `packed = (4/density)^0.55` scales the
strike by how densely the roll packed them. With overlap bounded, level is free
to climb with length, and it does — 0.124 → 0.211 across four to ten letters,
monotonic, pinned per step.

### 1d. One board, one performance

`rushPerformance(seed)` rolls the instrument (mallet / glass / harp / music
box), the key, the phrasing and a few cents of drift — **seeded by the puzzle
id**. Two consequences, both load-bearing:

* the same board always sounds like itself, so a room is never split across two
  performances of the same race; and
* 260 boards roll 40+ distinct performances, so the hundredth round is not the
  first.

A performance changes how a board is PLAYED and never how loud it is — the same
rule the chest is held to. That is not free: a harp rings 0.34s and glass 0.19s,
so the same phrase sums half again as loud on one as the other, and a tight
arpeggio packs notes closer than a spilled one. `RUSH_VOICES.gain` answers the
first (a longer-ringing instrument is struck more softly, as in any real
arrangement) and `packed` the second. The test sweeps every voice × arp × key at
three word lengths and holds the spread inside 1.4×.

### 1e. The rest of the beats

* **Pangram** — all seven seats struck as one chord, which is literally what a
  pangram is, over a floor and under a tower of bells. The loudest cue in the
  mode (0.45) and the only one allowed to be; still under the leaderboard
  fanfare (0.64), the one cue in the game permitted to be a performance.
* **Rejections** — five mistakes, five sounds, each *about* its own mistake.
  `no-center` plays the centre's own note back at you, so the rule is learned in
  the time it takes to be told off for breaking it. `off-board` gets no pitched
  note at all, because a letter that is not on the board is not on the
  instrument. `duplicate` is the same note twice. All ≤ 0.1: being wrong is
  already punished by the clock, and a loud rejection teaches people to stop
  typing.
* **The last ten seconds** — one note per second, climbing as the number falls,
  in the board's key, so a round resolves upward instead of rattling.
* **The board arriving** — played once at GO: the instrument introducing its own
  range before anybody plays it.
* **The combo ladder moved.** It fired on every word, which made it wallpaper.
  It now fires only on a change of RUNG — the thing that actually changed — and
  is transposed into the board's key so the ladder and the melody are one
  instrument rather than two things happening at once.

## 2. SCREEN FX, WITHOUT THE CLUTTER

The rule applied throughout: **every effect is anchored to something already on
screen, and it leaves.**

* **One ring per word**, out of the honeycomb, sized by what the word was
  worth. It is the mode's only new per-word element, because everything else is
  already said by something that was there anyway — the pop says the number,
  the chip says the word, the comb says the letters. Hard-capped at three alive
  at once, so a fast player cannot bury the board.
* **The note bloom** — the hex you just played lifts, briefly. Deliberately
  much lighter than the find-ripple's `.hit`, because it fires on every
  keystroke and anything with a glow would strobe under a fast typist.
* **The pangram detonates the honeycomb** — the seven hexes blow outward and
  spring back on an elastic. No new elements at all, which is why the loudest
  moment in the mode costs nothing in clutter.

All three are skipped entirely under reduced motion, and the classes are pinned
so they cannot move a hex even if one is left behind by a torn-down animation.

## 3. TESTS

* `audio.test.js` — five new cases: the seats climb and the centre is exactly
  an octave under them; a word is its own letters and the length curve never
  goes backwards; the roll never moves the level (swept over every voice × arp ×
  key at three lengths); every rejection is distinct and `no-center` really is
  the centre's note; the clock resolves upward. The whole-game sweeps (one key,
  renderable voices, nothing silent, nothing scheduled in the past) now cover
  **820** cue variants, up from 500.
* `client-ui.test.js` — the `window.AudioFX` scan, an audibility check naming
  every beat against the call that makes it, and a pin that the note and the
  hex come from one seat lookup.
* `word-rush-qa.mjs` — a new section 3c driving the instrument in a real
  browser: AudioFX is reachable and is NOT on window, the performance is rolled
  from the puzzle id, typing "tail" plays seats [3,0,2,6], the find plays the
  same four back, one ring becomes at most three under six rapid words, the
  ladder fires once across two words inside a rung, the pangram fires, and all
  five rejections route distinctly.

npm test (27 suites), test:rush (143), test:screens and test:mobile all green.

# SpellBomb V12.4 — Word Rush: one board for everybody, and a combo you can watch running out

_Shipped 2026-08-27. Player-facing notes live in the Updates section of the
About page (`public/js/patch-notes.js` + `public/js/patch-art.js`). This file
stays the long engineering version._

The report was "Word Rush does not feel like anything". That is not a bug with
a stack trace, so this is two arguments rather than a fix.

The first is a **deletion**: the Shuffle button was quietly cancelling the one
thing that makes the mode social. The second is that the mode's central
mechanic — the streak — was being *reported* rather than *played*.

## 1. THE SHUFFLE IS GONE

`shuffleLetters()` re-ordered `S.petals` locally and repainted the honeycomb.
It was cheap, it animated nicely, and it was wrong.

Word Rush's whole pitch is **everyone gets the same seven letters**. The
social payload of that is not fairness — the word list is identical either way
— it is that the person next to you was staring at *exactly what you were
staring at* and did not see it. That is the sentence people say out loud when
the round ends, and it is the reason the mode is worth playing in a room:

> "How did you not see TRIPLICATE? It was in the top-left the whole time."

A shuffle button makes that sentence impossible. The moment two honeycombs
read differently, there is no shared "top-left" to point at, and every player
is running a private game that happens to share a word list. Worse, it
introduces a decision that has no right answer — should I re-roll? am I losing
time by not re-rolling? did they find it because their layout was better? —
which is a tax on the exact seconds the mode is asking players to spend
typing.

So: the seven letters arrive from the server in the server's order and stay
there, for everybody, for the whole round. No button, no handler, no local
re-ordering anywhere.

`S.petals` still exists and is still the outer six letters — it is now
*always* a straight copy of `board.outer`, which is pinned structurally in
`client-ui.test.js`: every assignment to it must mention `.outer`, and neither
`rushShuffleBtn` nor `shuffleLetters` may appear in the page or the client.
The removal is a rule, not an omission, and the tests say so.

## 2. THE STREAK BECOMES A COMBO

The old HEAT meter did three things wrong, and they compound:

* **The bar measured the wrong quantity.** Its width was
  `chain / heatLadder.length` — how long your streak is. That number only ever
  goes up, so the bar was a scoreboard: it never created a single moment of
  tension, because nothing about it could be *lost* while you were looking at
  it.
* **The multiplier vanished in silence.** A `setTimeout` fired at
  `heatWindowMs` and set the width to `0%`. Full one frame, empty the next,
  no sound, no line. That does not read as "you let it go"; it reads as a
  rendering glitch.
* **The rung had no name.** `🔥 HEAT ×2` is a fact. Facts are not what people
  shout at each other across a table.

### 2a. The rungs, named — `lib/word-rush.js`

`COMBO_TIERS` is a new ladder in the rules engine: NICE (2), SWEET (3), ON
FIRE (4), BLAZING (5), UNREAL (6), UNSTOPPABLE (7), SPELLBOUND (9). `comboTier(chain)`
returns the rung *with the multiplier riding along*, so a caller can never pair
the right name with the wrong number — pinned across chains 0–20.

The ladder deliberately starts at **two**, one rung *below* the first
multiplier. The moment a combo is worth chasing is the moment it is first
acknowledged, not the moment it first pays; a mechanic whose on-ramp and whose
payout are the same event has no on-ramp. Two words back to back earns a NICE
and zero extra points, and that is the hook.

The names live server-side because `raceCalls` says them to the whole room. The
announcer used to hardcode `IS ON FIRE` at every even rung from four, which
meant a player whose own badge read UNSTOPPABLE heard the room told something
else. It now calls `comboTier(chain).label` — one list, one vocabulary.

### 2b. The deadline, on the wire — `judge` → `chainEndsAt`

`judge()` now returns `chainEndsAt: nowMs + HEAT_WINDOW_MS` and the `tier` the
find earned. `rush_word` carries both, plus `now`, with the deadline clamped to
`rs.endsAt` — a meter promising four more seconds through the explosion is
promising something the round will not be around to honour.

**Why an absolute instant rather than a duration.** A client told "6500ms" has
to start counting when the packet lands, which is 40ms after the find on a good
connection and 400ms after it on a train. That difference is free combo time,
handed out in inverse proportion to connection quality. The deadline is the
server's, and `noteNow()` (already in the client, already used by `rush_tick`)
folds out the skew, so the bar falls at the same rate everywhere.

`rush_resync` carries the same two fields for a returning player, computed from
`lastFindAt`: a reconnect with two seconds of window left gets a meter that is
one-third full and falling — the truth — rather than a fresh six and a half
seconds of free heat. `lastFindAt` of `0` means no find yet this round, which is
not an expiring combo, and is sent as `0`.

### 2c. The meter, draining — `public/js/word-rush.js`

`bumpHeat` is now the front of a small system (`paintCombo`, `comboRung`,
`startComboDrain`, `comboBreak`, `resetCombo`) and the width is
`(chainEndsAt - serverNow()) / heatWindowMs`. It is full when a word lands and
empty when the streak dies, and it is redrawn **every frame** by one
`requestAnimationFrame` loop that arms on a find and stops itself the moment the
combo is over, so an idle screen costs nothing.

`transition:width` was **removed** from `.rush-heat-fill` and its absence is
pinned. A 250ms ease makes the bar lag the truth it exists to tell and smears
the last, most important tenth of a second into a slide.

Four states, all set in one place: `.live`, `.hot`, `.blazing`, and `.dying`
(the last fifth of the window — the panic zone, which flashes). One warning
sound fires once per combo at 1.5s out, not once per frame.

### 2d. The break, announced

`comboBreak()` is its own beat: the falling sting, the badge dropping away, the
screen cooling, and — for a run of four or more — a `COMBO GONE — N IN A ROW`
line. The client is allowed to declare this itself because the rule is a pure
function of a deadline the server already sent, and the next find carries the
server's own chain number anyway.

`rush_lock` does **not** use it. A player sitting on a nine when the bomb goes
off did not lose their combo; time ran out. That path calls `resetCombo()`,
which tears down with no funeral, and the distinction is pinned in both
`client-ui.test.js` and the QA harness.

### 2e. The badge, and the room getting hotter

`#rushCombo` is a new element between the meter and the board: `×N`, the rung's
name, and what it is paying. Each rung owns a colour keyed off the *server's*
tier key, and `#screen-rush` gains `.combo-1`…`.combo-4` — a rim glow only,
never a wash over the letters people are reading. It coexists with `.final`
(`::after` vs `::before`), because a nine-combo in the last ten seconds should
look like a nine-combo in the last ten seconds.

The badge has a **reserved `min-height`**. A badge that appears on the second
word of a streak and pushes the honeycomb down the screen would move the board
under somebody's thumb at the exact moment they are typing fastest. Pinned.

### 2f. The mode gets its own voice — `audio-core.js` + `game.js`

`rushComboCue(n)` and `rushComboBreakCue(n)` are new scored cues, and
`AudioFX.rushCombo(chain)` / `AudioFX.rushComboBreak(chain)` render them.

The combo cue climbs **exactly one scale step per word** — the arena's
`streakCue` climbs 1.2 steps and rounds, which is fine for decorating a single
right answer but means two consecutive words can land on the same note. A rush
combo has to be *countable by ear*: the fourth word is audibly the fourth. A
bell is hung over the top from the third rung, a sub floor goes under it at the
fifth, and at the ceiling the pitch stops and the room opens instead. The
`word_correct` sample is pitch-bent up with the chain rather than swapped, so an
eight-combo is the same "right!" played by somebody who has stopped being
careful.

`rushComboBreakCue` is the only cue in the game that deliberately goes **down**.
It is quieter than half the rung it ends: a disappointment, not a punishment —
the player has already been punished by watching the meter reach zero.

Both are registered in `allCues()`, so the whole-game sweeps (G pentatonic,
renderable voices, no silent events, no scheduling in the past) cover them.

### 2g. The board agrees with you

`rippleWord()` walks the letters of an accepted word *in order* and flashes each
hex. Half a second of the honeycomb itself confirming the find, skipped entirely
under reduced motion, where the chip and the score have already said everything
it repeats.

## 3. TESTS

* `word-rush.test.js` — five new cases: the rungs are named before they pay, the
  rung and the multiplier come from one call, the ladder never descends, a find
  states its deadline on the server's clock, and the announcer uses the same
  vocabulary as the badge.
* `audio.test.js` — the rush ladder climbs exactly one step per rung and stops
  climbing at the ceiling, is louder than the arena streak but still under the
  feedback ceiling, and the break cue falls and stays quiet.
* `client-ui.test.js` — eight structural pins: no shuffle in the page or the
  client, `S.petals` may only ever be `board.outer`, the meter reads the
  deadline, the fill has no transition, the break is audible and spoken, the
  lock is silent, the badge reserves its height, and the mode calls its own cue.
* `word-rush-qa.mjs` — the shuffle section is replaced by "the board never
  moves" (server order, unchanged after taps, deletes and a scoring word), plus
  a new section 3b driving a real combo through its whole life: a 900ms window
  drawn as nearly empty, the panic class, expiry, the spoken break, the screen
  cooling, and time running out **not** reading as a loss. The resync case now
  lands mid-combo.

Reduced motion and forced colours are handled: the panic zone keeps its colour
and border but stops pulsing, and in forced colours the badge takes a border
because colour alone carries the rung everywhere else.

# SpellBomb V12.3 — open everything actually opens everything, and the Ultra Chest arrives

_Shipped 2026-08-27. Player-facing notes live in the Updates section of the
About page (`public/js/patch-notes.js` + `public/js/patch-art.js`). This file
stays the long engineering version._

Two things, and they are opposite kinds of work. One is a bug that had been
quietly eating the best feature in the vault. The other is the argument that
the endgame chest should not behave like the entry chest.

## 0. THE BUG — "open all at once" opened one pile and stopped

`Vault.openEverything` gathered the whole vault and handed it to
`openChestSalvo`, which fired **one `chest_open` per tier, back to back**, and
showed nothing until they had all landed. On paper that is one cinematic for
five requests. In practice it was one request.

`server.js` guards `chest_open` with `tooFast("chest_open", 200)`, and
`tooFast` **returned without emitting anything at all**. The client blocks on
the reply — `pendingChestNonce` is held until `chest_opened` arrives — so on
any connection quicker than 200ms per round trip, which is all of them:

* request 1 lands, rolls, banks, replies;
* request 2 arrives inside the window and is **dropped in silence**;
* `nextSalvoRequest` never runs again, `finishSalvo` never runs, the stage
  never opens;
* the player sits looking at a shop, reloads the page, and `pendingOpening`
  hands them their loot on the next `profile_data`.

Hence the report: *"see items on page refresh."* Nothing was ever lost — the
reward is committed to the authoritative profile before the client is told
anything — but the ceremony was, and so was any sense that the button worked.

There was a second bug hiding behind the first. `prof.pendingOpening` is a
**single slot**, overwritten per request. Even on a connection slow enough for
all five to get through, a refresh mid-run recovered only the LAST tier's
openings; the other four were banked and never shown.

### The fix: one request, one roll pass, one answer

`chest_open` now takes either shape:

```js
{ chestId, count }                    // one tier, unchanged
{ plan: [{ chestId, count }, …] }     // the whole vault
```

Both normalise into one `[chestId, count]` list (entries for the same tier are
merged, so a hostile plan cannot walk past the per-tier cap by naming a tier
twice), are clamped tier-by-tier against `chestCount(prof, id)`, and are
bounded overall by a new `ECON.MAX_CHEST_OPEN_SALVO` (60 — a full vault at the
per-tier cap is 50, so the number the vault button promises is always a number
the server will actually roll). Richest tier first, so a vault that overflows
the cap spends it on the chests worth opening.

One reply carries every opening, one `pendingOpening` covers the whole haul,
one `openLog` entry makes the whole salvo idempotent under its single nonce.

And the guard **answers out loud**: `{ ok:false, throttled:true }`. Silence is
the failure mode that broke this, so it is now impossible by construction —
`retryChestRequest` re-sends the same (idempotent) nonce after 240ms, up to
four times, then toasts. A dropped request cannot strand a run any more
because there is no dropped request.

`Vault.render` also caps its label by `maxOpenSalvo`, so the button and the
run still agree.

Pinned in `server.integration.js` (five new cases, including the flood-window
one) and rewritten in `test/chest-salvo.mjs`, whose old assertion —
*"one request per tier held, and no more"* — was pinning the bug.

## 1. THE ULTRA CEREMONY — a switch, not a dial

The four screen layers (`atmo`/`vig`/`shock`/`flash`) are a **dial**: every
tier gets all of them, multiplied by `CHEST_POWER × kickFor(rar)`. That is the
right design for those layers and it stays exactly as it was.

It is the wrong design for the top of the ladder, because a dial has no top —
an Ultra open was a Golden open with bigger numbers on the same five beats. So
everything below is a **switch**. Nothing under `tierPower() >= 1` draws any of
it, at any strength, ever. A ceremony every tier gets a cheaper version of is a
ceremony no tier owns.

**THE ARRIVAL** (`SUMMONING`, a new state before `CHARGING`). The stage's
content column steps out (`.is-summoning`), a herald carrying its own
near-black covers the room, letterbox bars slide to 12vh, and the chest is
NAMED before it is shown: a kicker, `ULTRA`, and a promise, the outer two
picked from six and five strings by a hash of `perfSeed(current)` — the same
seed the audio performance uses, so a chest always announces itself the same
way and a reconnect resumes into the same one. `AudioFX.chestSummon` puts the
tier root two octaves down under it with a second oscillator a hair flat, so
the beating is the dread. Then the chest DROPS in on `--drop` and lands with a
seal hit, a shake and a shockwave. ~2.8s, and any tap, key or click skips it.

**THREE SEALS** (`ULTRA_SEAL_AT = [.34, .63, .88]`). The charge stops being a
bar filling and becomes a count: three locks, each a semitone band higher and
louder than the last (`AudioFX.chestLock`), pips under the charge bar, and the
hint line counting down to `NOTHING IS HOLDING IT NOW`. `CHARGE_MS.ultra`
4600 (was 3100) to give them room. **One lock per frame, minimum
`SEAL_MIN_GAP` 150ms apart** — a tap adds 15% of the whole charge, so a player
hammering it could otherwise cross two thresholds and the finish line inside
one frame and get one crack with three sounds stacked on it. And
`enterBreakingSeal` **holds the charge open until every seal has had its
beat**: hammering gets you there faster, it does not get you fewer locks.

**THE SILENCE**. The hitch (`t > .5` → a 100–220ms hold) becomes, at `t >= 1`,
a real beat: `Music.setDuck(0)`, the tick bus to zero, the vignette shut to 1,
`.is-held` stopping every ambient animation on the stage, a sub falling away
and a heart beating twice — 760ms of deliberate nothing. The ear has just spent
four and a half seconds being filled; another layer of riser adds nothing to a
full room, and taking the room away is the only move left.

**THE RELEASE**. Out of the silence: the flash floor goes to
`.62 + .33·kick` (from `.34 + .56·kick`), the punch base doubles, particles
×1.6, a **second shell** (`#chestShock2`, wider, 140ms behind the first) so
the detonation is still happening a beat later, and the **letterbox snaps
back** — after 760ms of a narrowed frame, the screen physically opening is the
payoff. `enterSummary` adds a third shell, holds `--heat` at 1 so the summary
is read in the same weather as the charge, and drops a second wave of confetti.

## 2. WEIGHT ON THE PULL — and this part is NOT ultra-only

The gate here is **rarity**, not tier. A legendary out of a Bronze is still
the rarest thing that player has seen today; the tier only scales how long it
hangs on the screen.

* **The word.** Epic and above are thrown across the whole screen in their own
  colour (`#chestSlam`), out of a blur at 2.4–3.3× and back, over
  `AudioFX.chestSlam` — a struck bell on the rarity's own chord with the full
  overtone tower voiced for a legendary. `PRIZE` for a chest prize at any
  rarity, because it cannot be bought at any price.
* **The impact frame.** The card that landed is held alone at 116% with a
  rarity-coloured rim while the room is stopped, 280–680ms by tier.
  `releaseImpact()` is called from `enterSummary`, `next`, `showSummary` and
  `close` — a player who tapped through asked to move on.
* **Weight in the flight.** `flyCardIn` reads the card's own rarity: a
  legendary starts smaller, travels 40% longer and settles on `power3.out`
  instead of `back.out`, which is what a heavy object looks like.
* **Room either side.** The old single `hold` table becomes `REVEAL_BEFORE`
  (anticipation in front of a card) and `REVEAL_AFTER` (weight behind the one
  that just landed); each step spends `max(before, after)`, both scaled by
  `1 + tierPower()·.55`, and the LAST card gets its tail too so a legendary is
  not cut off by its own summary. A common is still 0 either side.
* **The salvo** names the best thing in the haul once, over the whole grid,
  rather than firing sixty stingers — a legendary buried in sixty cards was a
  legendary nobody saw.

## 3. THE ULTRA CHEST IS BOUGHT, NOT NEGOTIATED

`BIG_PURCHASE` (25,000) put a `window.confirm()` in front of anything dearer,
which meant the 60,000-gold endgame chest — the one thing on the shelf a player
saves FOR — answered the biggest moment in the shop with the least ceremonious
object a computer can draw. `isUltraChest(id)` exempts it on both chest-buy
paths (the shelf card and the detail sheet). The "not enough gold" check above
each is the only guard that ever protected anybody. Every other chest keeps its
receipt, because a stack of ten Goldens is a slip of the finger, not a decision.

## 4. THE CINEMATIC NOW SURVIVES BEING ABANDONED

Found by the new QA suite, and it predates this work: **closing the stage
mid-open threw**. Every beat after `BREAKING_SEAL` is a gsap callback that
reads `current`, and `close()` nulls it — so `enterRevealing` blew up inside
gsap's own ticker, leaving the room held, dark and unusable.

* the seal/lid timeline is kept as `stageTl` and **killed** by `close()`,
  `next()` and `showSummary()`;
* `enterOpening`, `enterRevealing`, `revealAllAtOnce`, `enterSummary`,
  `scheduleNextReveal`, `revealStep` and `lootBurst` all guard on `current`;
* `endSummoning` is **idempotent** (`summonEnded`). It was not, and every tap
  during the arrival started another landing — each of which called
  `startCharging`, so four charge tickers reached full four times: four seal
  beats, four hushes, four lids, one of them still running after the stage had
  been closed. `startCharging` now calls `stopCharging()` first and
  `enterBreakingSeal` refuses to fire outside `CHARGING`;
* `#chestVeil` no longer closes the stage during `SUMMONING` — the herald
  takes the pointer and skips instead, so a player tapping to hurry it along
  cannot lose the chest.

## 5. TESTS

* `test/ultra-chest.mjs` — **new**, `npm run test:ultra`. 45 assertions across
  seven sections in a real browser: the arrival exists and only for the Ultra,
  a tap skips it and does not close the stage, the seals count down, the hush
  holds with the vignette shut, the letterbox releases on the lid, a legendary
  from a **Silver** still gets the word and the impact frame, a common never
  does, nothing bleeds into the next chest, reduced motion keeps the words and
  loses the motion, and the whole thing fits a 390px phone.
* `test/chest-salvo.mjs` — rewritten around the one-request contract, plus the
  throttle-and-retry path and a hard refusal.
* `test/server.integration.js` — five cases on the plan form.
* `test/cosmetic-art.test.js` — nine structural pins on the ceremony, the
  abandonment guards and the Ultra buy.

`npm test` (27 suites), `test:salvo`, `test:ultra` and `test:screens` green.

# SpellBomb V12.2 — the chest opening loses its furniture and gains a band

_Shipped 2026-08-26. Player-facing notes live in the Updates section of the
About page (`public/js/patch-notes.js` + `public/js/patch-art.js`). This file
stays the long engineering version._

The chest cinematic was already the most carefully built thirty seconds in the
game — seven states, four screen layers, a pooled particle system, a salvo that
throws forty lids on one frame. It also had a **black bar painted across the
bottom of it on every single open**, and it played **exactly the same score
every time**, so the tenth chest of an evening was a recording of the first.

Both of those are the same failure in different materials: a ceremony that
does not vary is a notification, and a notification is allowed to have
furniture in it.

## 0. THE BAR — a scrim that only exists when it is load-bearing

`.cs-actions` is `position:sticky` for a good reason: a fifty-chest salvo is
taller than the window and the one control that ENDS it must never be the
thing you have to go looking for. It paid for that with:

```css
background:linear-gradient(to top,rgba(9,5,18,.92) 45%,rgba(9,5,18,0))
```

…unconditionally, at `width:100%`. On a three-card open — which is most opens
— that is a 620px near-black rectangle with a hard edge, sitting under a
payoff that has nothing scrolling behind it. It was hiding nothing and it was
the only rectangle on the stage.

Now:

* `.cs-actions` is `width:auto` with **no background at all** by default;
* `ChestStage.syncDock()` sets `.is-scrollable` on `.cs-inner` when
  `scrollHeight > clientHeight + 2`, and only then does the row become a
  rounded, blurred **dock that hugs the buttons** —
  `.cs-inner.is-scrollable .cs-actions`;
* `syncDock()` runs at every point the stage's height can change (reveal,
  summary, resumed summary) and on resize.

Pinned by `test/client-ui.test.js` — "the chest cinematic has no black bar in
it" asserts the sticky positioning survives, the unconditional scrim does not,
and that the decision is made from a real measurement rather than a guess.

## 1. THE VEIL — the room actually goes dark

At `rgba(30,12,60,.86)` you could read the home screen's SpellBomb wordmark
and its "Create room" button THROUGH the payoff. A moment you can read a
button through is a moment sharing the stage. `.cs-veil` is now
`.94 → .985` with `blur(11px) saturate(.85)`: for those few seconds the chest
is the only thing on screen.

## 2. ONE OPENING, ONE PERFORMANCE

The chest score lived in `audio-core.js` as a fixed sequence — right for a UI
click you will hear four thousand times, wrong for the one thing in the game
that is supposed to feel like an event.

`SBAudioCore.chestPerformance(seed)` now returns the performance for an
opening, and every beat of that opening is played by it:

| field | what it moves |
|---|---|
| `key` | which degree of the game's pentatonic the ceremony sits on |
| `payoff` | `rise` / `bloom` / `swell` / `spark` — how the summary chord is voiced |
| `reveal` | `mallet` / `glass` / `harp` — what a landing card is played on |
| `coins` | `climb` / `tumble` / `scatter` / `roll` — which way the gold runs |
| `seal` | `wood` / `metal` / `crystal` — what the seal is made of |
| `lid` | `heave` / `burst` / `unlatch` — how the lid left |
| `riser` | `pull` / `breath` / `swarm` — the bed under the charge |
| `drift` | ±11 **cents of detune** — never a different note |
| `flourish` | ~1 opening in 8 gets a high answer off the top of the chord |

Three rules hold the whole thing together, and each of them is a test:

1. **A key is a rotation WITHIN the scale, never a chromatic transpose.**
   Every pitched cue in the game is in G pentatonic so that any two of them
   landing together is a chord rather than an accident (`shiftHz` walks
   `SCALE` by degrees). The sweeping "every pitched note IN THE GAME is in one
   key" test now covers every key × every shape × every rarity.
2. **Variance never touches the level.** How loud a chest is allowed to be is
   decided by the tier and the roll (`CHEST_POWER` / `kickFor`) and by nothing
   else. `chestPayoffCue` keeps the rarity's tower and the rarity's volumes
   whichever way it is struck; the test asserts the rarity ladder stays
   monotonic for all 24 key/shape combinations and that no variant exceeds the
   house arrangement by more than 25%.
3. **Deterministic in the seed.** `ChestStage.perfSeed()` derives it from the
   HAUL (`openId`, else chest + gold + reward ids), so a given chest always
   sounds like itself, a reconnect that lands straight on `SUMMARY` resumes
   into the ceremony it would have had, and a report can be reproduced.

The drift is a `det` field in **cents**, applied as `oscillator.detune` by
`bell()` and `pluck()` in game.js — an instrument struck slightly differently,
not a note off the scale. That distinction is what lets the in-key sweep stay
strict.

### The physical half varies too, without moving the tier

`chestSeal`, `chestLid`, `chestRiser` and `chestCharge` are noise and sweeps
rather than notes, so they vary by **material and gesture** instead of by key —
`CHEST_ROOT` is the tier's identity and a performance must never move it, or
an Ultra would sometimes open in a Bronze's voice. They get the same few cents
of bend and nothing more. `chest_open` (the pack's single hit) is pitched
±8% per play, the coin cascade's jitter and pitch spread are both wider, and
the common-card click is no longer the same click four times in a row.

## 3. THE VERDICT — the chest says what came out of it

`#chestQueue` spent the entire cinematic saying `1 of 3` (or nothing), and
then the payoff arrived and it went on saying it. At `SUMMARY` it becomes the
verdict: `LEGENDARY PULL`, `PRIZE PULL · not sold in the shop`, or plainly
`Duplicates — paid out in gold` when that is what happened. Coloured from
`.chest-stage[data-top]`, gold when a prize is in the haul whatever rarity
carried it — and always spelled out in words, because colour is never the only
carrier of meaning here.

## 4. THE HITCH, ONE LAYER DOWN

`BREAKING_SEAL` already holds still longer the better the chest is. The reveal
now does the same per CARD: the gap before a card is set by what that card IS
(0ms for a common, 235ms extra for a legendary, plus jitter so four commons do
not read as a metronome). The run is exactly as long as the rewards it is
showing — it just spends its time where the value is.

## 5. HAPTICS — the phone agrees with the screen

The seal, the lid, every rare-or-better card and the finale each get a pulse,
scaled by the same `kick` the flash, the shockwave and the screen shake are.
Gated on `window.SHAKE_ON` and `prefers-reduced-motion` — the switch a player
reaches for when they want the game to stop hitting them — and silently absent
on any device without a motor.

## 6. THE SHINE

One pass of light across a card the moment it lands, on rare-or-better and on
prizes only. A `::before` (the NEW/PRIZE ribbon keeps `::after`), clipped to
the card's radius, run exactly once — a card that keeps glinting is a slot
machine, and this is a reward you already own.

## Tests

* `test/audio.test.js` — three new suites: the performance is deterministic
  and every field is a real choice; a performance changes how the chest is
  played and never how loud it is; every instrument still plays the same climb
  and the coins still pour. `allCues()` now emits every key × shape variant, so
  the existing in-key, level and length sweeps cover all of them (84 → 87).
* `test/client-ui.test.js` — the black bar cannot come back.
* `npm test`, `npm run test:salvo` and `npm run test:screens` all green.


# SpellBomb V12.1 — the Gauntlet leaves the menu, arrives like a film, and pays in chests

_Shipped 2026-08-26. Player-facing notes live in the Updates section of the
About page (`public/js/patch-notes.js` + `public/js/patch-art.js`). This file
stays the long engineering version._

V12.0 shipped the Gauntlet as a **nav destination**. That was wrong in two
directions at once, and the two mistakes were the same mistake: the mode was a
row in a menu that already had eight rows in it, and one of those rows was a
locked door. A player who had not done today's Daily could open the Gauntlet,
read a card explaining that they could not play it, and leave. A locked room
you can walk into is not a gate — it is a dead end with a sign on it.

## 0. ONE FEWER TAB — the Gauntlet is now a section of the Daily

The `#screen-gauntlet` section is gone. Its states live inside `#screen-daily`,
in `#gaHost`, directly under today's result — and `#gaHost` is `hidden` until
`renderGauntlet()` takes it off, which happens only when the server's summary
says `unlocked`. There is no locked state and there are no styles for one.

That is the whole retention design restated as markup:

* the mode is **not on the page** before today's Daily is done, so there is
  nothing to poke at, nothing to bounce off, and no dead end to leave from;
* the only route to it is through the Daily, so the Daily is what gets played;
* `NAV_SCREENS` loses an entry, and the nav sheet loses a row.

The encouragement the locked tab was trying to be is now one line on the Daily
hero (`.gauntlet-tease`): *finish it and The Gauntlet opens right here — a
chest ladder, once a day.* It names the prize without putting the door on
screen.

### The handoff got a beat shorter

`daily_result` now carries `gauntlet: gauntletSummary(prof)`. Finishing the
Daily is the exact instant the mode unlocks, and the mode is a section of the
screen the player is already looking at — waiting on a `gauntlet_get` round
trip made it appear a beat late, underneath a result they had already started
reading. The key turning and the door opening are one message now.

### A live run owns the screen

`body.ga-in-run` hides the Daily's own cards and collapses the banner to a
strip while the fuse is burning. On a 430px phone the Daily hero was pushing
the answer box below the fold at the exact moment it had to be typed into.

The reckoning also **replaces** the ready card rather than appending under it —
`renderGauntlet()` now decides between three mutually exclusive states, and it
is called *after* `#gaOver` has content rather than before, which is what used
to leave the rules panel sitting on top of the result the player just earned.

## 1. THE CHEST LADDER — the mode's payout stops being a coin trickle

The Gauntlet paid **one** chest, on one condition (a personal best past depth
10), and everything else it gave you was gold. That is backwards for a
press-your-luck mode: gold is a number that goes up, a chest is a thing that
gets *opened*, and the opening is the payoff people come back for.

`lib/gauntlet.js` now owns a ladder of eight rungs, in two deliberate kinds —
a ladder of one kind is one strategy wearing eight hats:

| rung | chest | earned by | kind |
|---|---|---|---|
| `run` | Bronze | clear floor one | depth |
| `depth10` | Bronze | depth 10 | depth |
| `depth15` | Silver | depth 15 | depth |
| `depth25` | Golden | depth 25 | depth |
| `depth40` | Ultra | depth 40 | depth |
| `best` | Silver / Golden | a new personal best past depth 10 | nerve |
| `nerve` | Silver | bank a pot you pushed 3 floors | nerve |
| `flawless` | Golden | depth 15+ with zero misses | nerve |

**Every rung is once per day.** Each carries a stable `key` and the server
spends it through `claimOnce("gauntlet:<day>:<key>")`, so a second run cannot
re-earn a rung the first one took, a double-fired game over cannot mint two,
and the whole ladder resets with the Daily that unlocks it. Nothing on it can
be bought, waited out, or farmed by repetition.

`chestsFor(sum, {isBest})` is pure and knows nothing about claims — that stays
on the server, which means the function has exactly one behaviour to test.

### The one rule that made `nerve` work

`nerve` pays for pushing **and banking**. Pushing and losing it all pays
nothing here for the same reason it pays nothing in gold. But `bank()` resets
`floorsPushed` to zero, so the number the chest reads had to survive the bank
that earns it — hence `run.bestPushed`, a high-water mark set in `push()` and
surfaced through `summarize()`. A unit test pins exactly that sequence.

### It is published BEFORE the run, not discovered after it

`gauntletLadder(prof)` rides on every summary and on the results payload, with
`got` read from the same claims set the payout spends. The ready card draws it
as a rail of real buttons (press one, it tells you what is in that chest); the
run HUD draws the *next* rung live (`🥉 Bronze Chest in 2 words`); the results
screen lists every chest won, each openable where it was won, and names the one
the run just missed and by how much.

Same house rule as `GOLD_DAILY_CAP`: a reward you can see and plan around is a
rule, and one you discover by its silent absence is a betrayal.

`chestBrief()` exists because `ECON.chestInfo()` builds the full inspector
payload — the whole pool, the exclusives, the duplicate-gold table — and the
ladder is drawn on every summary push, eight rungs at a time.

## 2. THE IGNITION — a cinematic that is never the same twice

`public/js/gauntlet-fx.js`. A mode that *appears* has to arrive like it means
it, or it reads as a card you had not scrolled to.

Every entry rolls a fresh combination: **8 palettes × 7 title treatments × 7
screen effects** (392 combinations), plus a glyph set, ring count, storm
density, kicker, tagline, spin direction, letterbox axis and sound stack. The
JS owns *which* combination; `style.css` owns what each one looks like, which
is what lets "the intro feels stale" be a two-line change.

The rule it is built around: **a cinematic you have memorised is a loading
screen.**

### Two lengths, and the second one is the interesting one

* `ignite()` — the full show, ~2.6s. First reveal of a session, or on demand
  from the 🎬 button.
* `reprise()` — ~0.9s. Every open after that. Deliberately not the same show
  at lower volume: a different, denser beat that hands the screen straight
  back, over a ready card carrying *more* (the chest ladder, a last-run recap).

The satisfaction on visit one is the show; on visit five it is a screen that
already knows you and gets out of the way. A cinematic that plays in full every
time you tap into a section is a toll booth, and by visit three nobody is
watching it — they are waiting for it.

### What it is not allowed to do

* **L1** — nothing outlives the show. Every node the roll builds is destroyed
  at teardown; `skip()` tears it down immediately; leaving the Daily calls it.
* **L4** — transform and opacity only.
* **prefers-reduced-motion** — it does not play at all, in the JS *and* in a
  belt-and-braces `display:none` so a stale cached script cannot either.
  Reduced motion means no motion, not slower motion.
* It never traps focus and never gates a decision.
* Any input skips it — and **that input does nothing else**. Capture phase
  plus `stopPropagation`, because without it the Escape that skipped the show
  would go straight on to throw the nav sheet open behind it.
* If the file fails to load, `await` resolves against `undefined` and the mode
  simply opens. It is never the reason a run cannot start.

The one place it is forbidden to fire on its own: while the Daily's **result
card** is on screen. That is precisely the moment the player is reading what
they just scored, and a full-screen cinematic over it is a cinematic nobody
watches and a result nobody finishes reading. There, the reveal is quiet and
the "🔥 Enter the Gauntlet" button plays the show — a press, then the payoff.

`FXE.mood(name)` is new: the mood half of `screenChange()` with the arrival
half left out (no scroll, no bloom, no title sheen, because nothing arrived).
The Gauntlet's weather and accent have existed in `fx.js` since V12.0 and had
no screen to hang off once the mode moved indoors; a live run now lights the
room with them and hands it back to the Daily when it ends.

## 3. Enter on an empty box says the word again

Under a five-second clock, the reflex when you did not catch the word is to hit
the one key your hands are already on. The old behaviour answered that reflex
with `toast("Type the word first — then GO.")` — useless (you would if you
could) and expensive (it costs the second you spent reading it).

Enter on an empty `#gaInput` now re-speaks the word, sharing one debounced
`gaRepeat()` with the Re-listen button. Enter with something in the box still
submits, unchanged. The Daily has behaved this way for a while; this is the
same rule reaching the mode that actually has a clock on it.

## Tests

* `test/gauntlet.test.js` — 11 new cases on the ladder: every rung is
  published, keys are unique (they are claim ids), depth rungs pay at exactly
  their depth and not one word short, the chests never get worse as you go
  deeper, `nerve` refuses a reckless run and a timid one, `flawless` refuses
  one miss, a first-ever run is not a payable "record", no award is ever
  invented that was not on the published ladder, and `bestPushed` survives the
  bank that earns it. 37 passing.
* `test/gauntlet-qa.mjs` — rewritten for the merged screen and extended to 86
  checks: no nav entry and no screen to deep-link to; the host absent before
  the Daily is done; the ladder drawn, interrogable and honest about spent
  rungs; Enter-on-empty re-speaking without burning the answer; the next rung
  counting down in words during a run; every earned chest listed and openable;
  the missed rung named; and the ignition — on screen, carrying its rolled
  classes, per-letter title, skippable by any press that then does nothing
  else, torn down to zero nodes, and reprising rather than repeating.

# SpellBomb V12.0 — the Daily opens a door, the rival gets a name, and coming back is a gift

_Shipped 2026-08-26. Player-facing notes live in the Updates section of the
About page (`public/js/patch-notes.js` + `public/js/patch-art.js`). This file
stays the long engineering version._

Three features aimed at one structural problem, stated bluntly in this repo's
own critique: **every good reward in this game required three humans in a lobby
at the same time.** The daily habit hooks (streaks, milestones, a Daily
Challenge) are habit-shaped machinery bolted onto an event-shaped game, and a
player who opened SpellBomb alone on a Tuesday did ninety seconds of Daily and
had nothing else worth doing.

## 0. THE GAUNTLET — and the number that makes it a game

The Daily is now a **key**, not a destination: finish today's Daily and the
Gauntlet opens for the rest of the day. Ninety seconds of warm-up buys the mode
you actually want to play, and the reason to come back tomorrow is that the key
turns again. Deliberately not a permanent unlock — a one-time gate is a
tutorial, a daily one is a habit.

The mode itself is press-your-luck. Three lives, one word at a time, difficulty
climbing and the clock tightening every floor; every five words you clear a
floor and choose: **bank the pot, or push deeper.**

### The bug that would have shipped

The first cut paid the push bonus on *future words only*. A 500-run simulation
per strategy said this:

```
always bank : 333 gold      greedy : 0 gold      push if 3 lives : 316 gold
```

Banking every single floor was **strictly optimal**. The choice the entire mode
is built around was decoration — a prompt that looked like a decision and had
exactly one right answer. Nothing in a conventional unit test would have caught
that; the rules were all individually correct.

The fix is the one every press-your-luck game that works uses: **the thing you
are risking has to grow when you risk it.** `PUSH_CARRY = 1.5` — push, and the
pot you are already holding goes up by half, immediately, before a new word is
asked. Re-simulated at 800 runs per cell:

| strategy | weak (0.75) | mid (0.88) | strong (0.95) |
|---|---|---|---|
| always bank | 136 | 330 | 581 |
| push while 3 lives | **147** | **399** | **813** |
| never bank | 0 | 0 | 0 |

Bravery now beats safety by ~8% for a weak speller and ~40% for a strong one —
**it pays more the better you are** — while pure recklessness still pays
exactly nothing, forever. Skill spans 136→813 gold. `test/gauntlet.test.js`
runs those simulations as permanent assertions, because a future tweak to the
heat curve or the floor bands could quietly make banking optimal again and no
other test in the suite would notice.

1.5 was also chosen over the marginally better-performing 1.55 because
"**your pot grows 50%**" is a rule a player can hold in their head mid-run.

### The rest of the tuning

* **The ladder is derived, not invented.** `lib/word-difficulty.js` already
  measures how hard a word is to *spell* (not how rare it is — that distinction
  is the reason that module exists). Scoring the bank once at boot turns "what
  does floor 5 want" into an array lookup and means the Gauntlet's curve comes
  from the same measurements the arena's tiers use. 5,222 words; floor 1 offers
  `laugh`, floor 6 offers `tergiversation`. Proper-noun and Spanish packs are
  excluded, matching the decision Word Rush already made.
* **Length grace is fairness, not generosity.** At 4.5 seconds a fourteen-letter
  word tests typing speed, not spelling, so every letter past eight buys back
  260ms and the clock keeps measuring the thing it is for.
* **Gold is capped per day, and the cap is published before it bites.** A budget
  a player can see is a rule; a budget that silently stops paying is a betrayal.
  A record run still counts for records after the gold is spent, and the results
  screen says so in words.

## 1. Authority, and the leak that nearly shipped

Same hardening as the Daily: the client holds exactly one thing — the word
being spoken — and the server owns depth, pot, lives, heat, the clock and every
coin. Each word is stamped when issued and a server timer is armed for its
allowance; the timer carries the word's token and re-checks it before firing, so
a timer left over from an abandoned run can never reach into a live one.

**`publicProfile` spreads the profile object.** Adding `gauntlet` to the profile
put `gauntlet.run.current.word` — the answer to the word being spoken *right
now* — into every `profile_data` and `profile_update` payload. That is the exact
defect this repo's critique calls its most serious, arriving through a back door
rather than the front. `publicProfile` now projects the Gauntlet explicitly:
records and the visible budget cross the wire, the live run never does.
`test/rivals.test.js` asserts the projection against the real source.

**Resuming re-issues the same word**, never a new one. Rolling a new word on
reconnect would make dropping the connection a free skip past anything you did
not like the look of, which is the one thing that would make a personal-best
record meaningless.

## 2. RIVALS — and why a pin cannot be a profile id

One pointer to one other player, plus the snapshot last shown so the same news
is never told twice. The retention effect of "Bonkerton passed you" does not
scale with list length; it comes entirely from there being exactly one name you
care about.

**The identifier problem.** The one identifier this server has for a profile is
its `id` — which is *also the credential*. `getProfile` is the whole auth model:
possession of that string is being that player, and the Profile screen prints it
as the transfer code. Putting it on a leaderboard row so the client could pin it
would have published every player's account key to anyone who opened the
Leaderboard. The existing code already knows this — the daily board computes
`you` from the pid and destructures it back out before sending.

So a rival is addressed by `rid`: a random per-profile handle with **no
derivation from the id at all** — not a hash, so there is nothing to reverse or
brute-force back toward the credential. Knowing a rid lets you do exactly one
thing: point your own pin at that player. No read, no write, no session.

A report may only ever contain what the leaderboard already prints — name, worn
cosmetics, LP, rank. Pinning grants no visibility, the target is never told, and
`RIVALS.snapshot()` is asserted to pass through exactly four public fields.

## 3. THE COMEBACK — a gift, never a bill

Every standard lapsed-player tool is a punishment dressed as a reminder: the
streak you LOST, the countdown, the offer expiring while you read it. This
project's README stakes out a position against exactly that, and a guilt trip on
the login screen is the same dark pattern in a friendlier font. The rule for
`lib/comeback.js` is one sentence: **coming back is only ever rewarded, never
billed.** Nothing in it can subtract, expire, or decay; the streak freeze is a
token you choose to spend, not a resurrection applied behind your back.

**The deploy-day payout.** The integration suite caught this: a legacy profile
with `lastPlayed: 5000` read as a 20,691-day absence and minted the top tier.
The real problem was larger than one test — on the day this shipped, *every*
existing player whose last session was over three days ago would have been
instantly owed a gift. A large, unplanned, retroactive payout into a live
economy, for an absence nobody designed a reward for.

`cbAnchor` fixes it: the first time a profile is seen by this code it is stamped
and granted nothing, and every absence afterwards is measured from a point the
server can actually vouch for. A genuinely lapsed player is at most one session
away from the gift they are owed, which is the right price for never paying one
that was not earned.

**The freeze had an exploit.** Restoring a streak re-anchors `daily.lastDate` to
yesterday so today's run continues it — but if today's Daily was already banked,
moving that date backwards makes it playable again, paying its gold twice. The
handler now refuses once today's Daily is done.

## 4. One real UI bug, of a class this codebase already documents

Escape, pressed while the Gauntlet's floor decision was open, **threw the nav
sheet open on top of the decision**. The global Escape router has a documented
guard list for exactly this ("the press that dismissed something must not also
do the NEXT thing on the way out") and the new modals were not on it.

The floor decision is the strictest case in that contract: it is the only modal
in the game with *no neutral outcome*, so Escape must neither resolve it nor
open anything behind it. It swallows the press and leaves the player where they
were. Caught by `test/gauntlet-qa.mjs` driving the real client; pinned in
`test/client-ui.test.js`, whose harness now covers both new modals.

## 5. What proves it

* **`test/gauntlet.test.js`** (26) — the rules, and the four-strategy simulation
  that proves the bank/push decision is real, that recklessness pays zero, that
  bravery scales with skill, and that skill dominates the payout.
* **`test/rivals.test.js`** (20) — the sentences, the privacy contract (a
  snapshot is exactly four public fields; no report contains a pid), the
  server's rid handling asserted against real source, the `publicProfile`
  projection, the first-contact anchor, and the freeze's Daily guard.
* **`test/gauntlet-qa.mjs`** (`npm run test:gauntlet`, 55) — the real client in
  Playwright: the Daily gate, the HUD tracking the server, **the answer never
  being printed on screen**, the floor decision naming the real pot and the real
  consequence, Escape resolving nothing, the pot visibly growing on a push, the
  reckoning stating what the wipe cost, the rival strip, the comeback card
  containing no loss/expiry language, no sideways scroll at 420px, and reduced
  motion keeping every number and dropping every movement.
* `test/audio.test.js` — the Gauntlet's arrival cue passes the existing sweep:
  in G pentatonic like all 44 others, under the peak ceiling, and fingerprinted
  distinct from every other screen.

---

# SpellBomb V11.10 — the toast finally reacts

V11.9 gave every screen its own light and sound. The one piece of feedback
that fires on almost every action in the game — the toast at the bottom of
the screen, 56 call sites deep, "Not enough gold", "Transfer code copied!",
"Left the room" — never got the same treatment. It was one flat panel, an
opacity fade, and nothing else.

**The actual bug:** `toast(msg, {error:true})` toggled a `bad` class onto the
element. Nothing in the 7,600-line stylesheet ever styled `.toast.bad`. A
purchase failure and a copy confirmation rendered pixel-identical — same
background, same border, same everything. The `error` flag only ever
controlled how long the message stayed up (5s vs 2s), never how it looked.

**The fix, in the same spirit as V11.9:**

- `.toast.bad` now reads as an error at a glance — a `--hot` left accent and
  a matching glow — regardless of which screen it's on.
- A normal toast ties into the per-screen accent (`--scr-accent`) V11.9
  already publishes on `<html>` for everything else: an info message now
  glows the colour of the room you're in, instead of sitting outside the
  system every other piece of feedback belongs to.
- The flat opacity fade became real motion — a settle-in transform on a
  spring-ish easing — so the toast now arrives instead of just appearing.
- A second toast landing on top of one still on screen used to silently
  swap the text with nothing to say a new message had arrived. It now gets
  a quick "look again" pulse instead of restarting the whole entrance,
  which would read as a reset rather than an update.
- All of it is suppressed under `prefers-reduced-motion`, same as
  everything else in the game — the colour and the words still change, the
  motion doesn't.

`test/toast-fx.test.js` (new, wired into `npm test`) pins the fix at the
source level: `.toast.bad` actually has a rule and it's not empty, the error
colour is `--hot` and the info colour is `--scr-accent`, the pulse keyframes
exist and are turned off under reduced motion, and `toast()` only pulses
when a toast is already showing.

---

# SpellBomb V11.9 — one room for the whole game, and a light in every room

_Shipped 2026-08-25. Player-facing notes live in the Updates section of the
About page (`public/js/patch-notes.js` + `public/js/patch-art.js`). This file
stays the long engineering version._

V11.8 gave the leaderboard a house band. This is the band playing everywhere —
and the visual half of the same idea, because "every screen sounds like itself"
and "every screen looks like itself" are one problem.

## 0. What was actually wrong

Two flatnesses, both structural rather than aesthetic.

**Audio.** The studio built in V11.8 — a convolution room and six voices —
was reachable only by the seven leaderboard cues. Everything else went
`buffer → gain → master`, dead dry. A dry click next to a reverberant fanfare
does not read as "restrained"; it reads as two applications stitched together.
And four of the game's biggest moments were still literally oscillator
arpeggios: `victoryFanfare` (a triangle-wave triad), `tabSwitch` (two bare
tones), `chestReveal`/`chestPayoff` (a `chord()` of sines).

**Visual.** `screenChange` routed the fog with a hand-maintained allow-list:

```js
setMood(["home","lobby","game","over","daily","shop","rush","rush-over"].includes(name) ? name : "page");
```

Seven nav pages were not on that list, so the Leaderboard, Reward Drops,
Profile, Settings, About and the word list all shared **one** fog, one
spotlight colour and one flat arrival. That is most of the reason walking
around the game felt like paging through a single document.

## 1. One room, for everything

`SFX_SPACE_RULES` in `audio-core.js` gives every sample a reverb **send**,
resolved longest-prefix-first so a variant inherits its family
(`ui_click_hi` → `ui_click`). `play()` reads it:

```js
if(bus!=="tick") send(g, verb==null ? SBAudioCore.sfxVerb(name) : verb);
```

Three families are pinned at **exactly zero**, and the test says why in the
name — *reverb on a clock is a gameplay bug*:

| family | why it is dry |
|---|---|
| `fuse_tick*` | you are **counting** it |
| `type_tick*` | it has to land under your finger |
| `letter_correct` / `letter_wrong` | it answers a keystroke, mid-word |

Everything else runs 0.07 (a button answering a press: it should sound like it
happened *here*) to 0.48 (`rare_unlock`). `SFX_SPACE_MAX` caps it at 0.5 —
past that the pack stops sounding like a pack. The tick bus is excluded
structurally, not by table lookup: it is ducked under speech and it is a
clock, whatever anyone writes in a config.

## 2. Every screen arrives differently

`SCREEN_CUES` scores one arrival per screen. They are all in the same G
pentatonic — walking from the shop to the leaderboard must not sound like
changing radio station — so what differs is **register, timbre and shape**:

* **home** — warm, wide, resolved. The one cue allowed to sound glad you are back.
* **lobby** — an open fifth and nothing on top of it. Deliberately unresolved: the room has not started yet.
* **shop** — the vault. Low, slow, widest thing in the game, so the cards on the shelf are the bright objects.
* **drops** — a gift: a bright cluster arriving at once, then shimmer off the top. The only arrival that sparkles.
* **daily** — three steps up, no chord. The Daily is a climb.
* **profile** — one warm note and a bed. The smallest arrival that is still somewhere.
* **settings** — two small dry taps, and *nothing else*. Pinned by test as the quietest cue in the game: the screen you open to turn things **down** must not shout on the way in.
* **about**, **words**, **page** — soft, curious, quiet.

The arena, the results screen and Word Rush are absent from `SCORED_ARRIVALS`
on purpose: they announce themselves by happening, and a nav jingle over a
countdown is one cue too many.

## 3. The four remaining arpeggios

* **`victoryCue(place)`** — the old fanfare's *intent* was right (placement
  drives key and shape, not just loudness); its instruments were wrong. First
  place: air → sub → impact → G/D/B/G bells with the third landing late, over
  a pad, with shimmer off the top. Second and third are the same shape
  transposed (A and E). Off the podium is a minor fall with **no impact** —
  asserted, because a results screen must not applaud a sixth place.
* **`tabCue(i)`** — one flick, now shared by the shop *and* the leaderboard.
  Two versions of one gesture is how a game starts sounding like several games.
  `lbTabCue` is deleted.
* **`chestPayoffCue(rarity)` / `chestRevealCue(rarity, i)`** — rarity decides
  how much of the tower is voiced and how long the room rings; the shape is
  identical every time, which is what makes a common and a legendary read as
  the same ritual at different stakes. A run of cards climbs and then stops
  climbing at six. `tier` no longer transposes the payoff: rarity already says
  what this was worth, and two things saying it disagreed whenever a Bronze
  coughed up a legendary.
* **`coinCue(n)`** — the samples are the metal, the ladder is the melody.
  Neither half works alone: the ladder without the samples is a xylophone, the
  samples without the ladder are a jar of change being shaken. Capped at 12.

## 4. New: the streak ladder

The oldest dopamine trick there is, and the game did not have it. `streakCue(n)`
takes the next step up the scale for each consecutive correct word, **layered
over** `word_correct` rather than replacing it. Past `STREAK_TOP` the pitch is
pinned and the cue pays out in **weight and space** instead — a sub at 6, air
at 8 — which is how you keep escalating without eventually playing a dog
whistle. `streak_bonus` moved from ≥3 to ≥5: below that the ladder is already
saying it, and two cues saying one thing is how the old mix got muddy.

`tierCue(up)` does the same job for a difficulty change: up is a riser with a
floor under it, down is the same gesture inverted, quieter, with no sub —
nobody needs a fanfare for relief.

## 5. Every room has its own light

* **The mood routing is derived, not listed**: `setMood(MOODS[name] ? name : "page")`.
  Six new moods (leaderboard, drops, profile, settings, about, words) — and a
  screen now gets its own weather the moment it is given one, with no second
  list to keep in step. Settings is deliberately the flattest, slowest sky in
  the game; nothing there should compete with a checkbox.
* **`SCREEN_ACCENT` → `--scr-accent` on `<html>`**, published on every screen
  change *including under reduced motion* — it is a colour, not an animation.
  Everything reads it: the arrival bloom, the header sweep, the cursor
  spotlight and the click sparks.
* **The bloom** — one reused element, a radial wash of the room's accent that
  swells behind the arriving content and is gone in ~0.7s. `z-index:-1`, which
  works because `html` declares no background: body's background propagates to
  the canvas, so everything at -1 paints in front of the page colour and behind
  every piece of content. `xPercent:-50` is carried on **every** keyframe —
  a `translateX(-50%)` in the stylesheet would be wiped by the first scale
  tween and the bloom would jump sideways.
* **The header sweep** — one light across `.page-head`, once, on arrival. On
  the header block and never the `h1`, whose glow the required `overflow:hidden`
  would cut off.
* **One spotlight rule, four surfaces** (`#shopGrid`, `#lbList`, `#rwPanels`,
  `#patchList`), tinted with `color-mix(… var(--scr-accent) …)` so the glow
  following your cursor is the colour of the room it is in. `bootGridLight`
  already took a list of ids; this is two more entries and one merged CSS rule
  replacing two hand-tuned copies.
* Click sparks take `accentNow` instead of a hardcoded gold.

All of it is transform + opacity (L4), fired by a navigation and never by a
timer (L1), and finished well inside the motion budget. Reduced motion drops
the bloom (`display:none`) and the sweep, and keeps the accent and the sound.

## 6. What proves it

* **`test/audio.test.js`** — 12 new assertions. The two sweeping tests (one
  key; every event names a renderable voice) were widened from `lbAllCues()` to
  `allCues()`, so **all 44 cues in the game** are now checked against G
  pentatonic. Plus: the zero-wet families by name, the send ceiling, every
  sample name in `SFX_NAMES` resolving, each screen arrival being unique
  (fingerprinted on pitches + entry times) and under 2.4s, Settings being the
  quietest, the streak ladder's monotonicity and its cap, first place beating
  second beating off-the-podium, rarity ordering the chest payoff, the coin
  cap, and `hz()`.
* **`test/screens-qa.mjs`** (`npm run test:screens`, **34 assertions**) — the
  real client in Playwright. It patches `AudioContext.prototype` before any
  client script runs and counts the nodes each arrival actually builds, so
  "the shop's arrival is a bigger event than Settings'" is measured rather
  than asserted from source. Also: every screen publishes a distinct accent,
  the bloom exists at `z-index:-1` with `pointer-events:none` and is tinted by
  the room, the header sweep runs, all four card walls light under the cursor,
  and — the section that matters most — under `reducedMotion: "reduce"` the
  bloom and sweep are gone while the accent **and the sound** remain.
* `test/shop-qa.mjs`'s mood pin was rewritten: it used to require the
  hand-maintained allow-list inside `screenChange` (exactly the second list
  that drifted), and now requires the derived routing plus each formerly-shared
  page having weather of its own.
* `test/client-ui.test.js`'s tab pin now protects what it was always really
  protecting — one press, one clean gesture — rather than "exactly two `tone()`
  calls".

---

# SpellBomb V11.8 — the trophy room gets a house band, and every rank becomes a control

_Shipped 2026-08-25. Player-facing notes live in the Updates section of the
About page (`public/js/patch-notes.js` + `public/js/patch-art.js`). This file
stays the long engineering version._

The report was three words: **the leaderboard sounds corny**. That is a taste
complaint with a technical cause, and the cause is worth writing down because
it is the same mistake in two places.

## 0. Why the old screen read as cheap

`AudioFX.leaderboardOpen()` was a rising triangle-wave arpeggio up a G major
triad, plus a `chord()` of the same triad, over a 170 ms feedback delay. Every
one of those choices is the sound of a 1985 coin-op cabinet:

* **A delay line is not a room.** `echo` (delay 0.17 s, feedback 0.32, wet
  0.22) *repeats* a sound. Reverb *surrounds* one. Repeats are what make a cue
  sound like it is coming out of a small box.
* **A bare oscillator is not an instrument.** A triangle wave with an
  exponential gain decay has no attack, no inharmonic content, no body. There
  is nothing in it that a listener can identify as a thing being struck.
* **A full major triad on beat one is an announcement, not a cue.** Nothing
  resolves, because nothing was ever unresolved.
* **Eight copies of one blip 60 ms apart is a rattle.** That had already been
  cut back to three, but the three were still the wav pack's `leaderboard_row`
  fired top-down — a countdown *away* from the champion.

And the screen itself was a printout: fifty `<div>` rows that could not be
hovered, focused, pressed or walked. A leaderboard whose rows do nothing is a
scoreboard photo.

## 1. The score moved into `audio-core.js`

The house rule in this codebase is that *every number a player hears is a
number a test can assert* — which is why the mix lives in `public/js/audio-core.js`
as pure data. The leaderboard's music now lives there too, under **THE TROPHY
ROOM'S VOICE**: `lbOpenCue()`, `lbRowCue(place)`, `lbHoverCue(rank)`,
`lbCardCue(place)`, `lbCardCloseCue()`, `lbLocateCue()` and `lbTabCue(i)` each
return an ordered list of `{v, when, dur, vol, …}` events. `game.js` owns the
instruments; the core owns the music.

Four rules, all of them audible, all of them pinned by `test/audio.test.js`:

1. **One key.** Every pitch on the screen is G major pentatonic. This screen
   fires cues *on top of each other* constantly — you can hover a row while
   the fanfare is still ringing — so the fix is not fewer sounds, it is sounds
   that cannot clash. `inKey()` in the test converts every event's frequency to
   a MIDI number and rejects anything more than 2 cents off a G/A/B/D/E.
2. **Sus before major.** `lbOpenCue()` puts the root (G4), the fifth (D5) and
   the ninth (A5) down at 0.50–0.69 s and only lands the third (B4) at 1.03 s.
   The test asserts the gap is ≥ 0.4 s and that no full triad exists on beat
   one.
3. **No voice plays alone.** A note is a bell *plus* a bed *plus* air *plus* a
   floor.
4. **Quiet.** `cuePeak(events)` — the loudest instant in a cue, computed as the
   sum of everything still sounding at each event start — is capped at 0.7 for
   the open fanfare (which carries a transient) and **0.3 for everything else**,
   because everything else is feedback, not a performance. A hover is capped at
   0.05: it is the one cue that can fire dozens of times a minute.

`cueLength`, `cuePeak` and `lbAllCues()` are exported for exactly this.

## 2. The studio bus in `game.js`

Six new voices and a room, added *beside* the existing toolkit rather than
replacing it. Nothing outside the leaderboard is touched, so a regression here
can only ever be a leaderboard regression.

* **`buildRoom()`** — a real `ConvolverNode`. The impulse response is generated
  on the first gesture: 2.1 s of noise decaying on `(1-t)^2.6`, a 14 ms
  pre-delay so the direct sound always lands first, an early-reflection ripple
  offset per channel (**the two channels are decorrelated — that is the whole
  reason a convolver sounds wide and a delay does not**), damped at 5.2 kHz so
  the tail is a hall and not a hiss. Voices reach it through per-note *send*
  gains; a wet master would drown the fuse ticks and the typing.
  Wrapped in `try/catch` — a browser with no convolver plays everything dry
  rather than nothing.
* **`bell()`** — FM: a sine carrier modulated by an inharmonic partner (ratios
  2.02–3.01, never a whole number) whose index collapses over the first third
  of the note. That collapse *is* the strike.
* **`pad()`** — two oscillators per note, ±6 cents apart, through one slowly
  opening lowpass. `vol` is the peak of the **summed** pad, so adding notes
  never makes the bed louder.
* **`sub()`** — one sine below the root with a downward pitch drift. Never sent
  to the room: reverb on a sub is mud on every speaker smaller than a cinema.
* **`air()`** — band-passed noise swept up (breath) or down (`fall`, shimmer).
* **`impact()`** — a felt mallet: noise transient for contact, a sine body
  dropping a fifth for weight. The screen's one loud moment, 300 ms long.
* **`pluck()`** — marimba-ish: triangle body, noise chiff, a lowpass that slams
  shut. Rows, tabs and hovers are played on this.
* **`renderCue(events)`** — the conductor. An unknown voice name is ignored
  rather than thrown: a cue is decoration, and decoration must never be able to
  take a screen down with it.

The seven `AudioFX.leaderboard*` methods are each one line: render the cue.

**The medals now climb.** `lbRowCue` is called bronze → silver → gold, the
pitches rise D5 → G5 → B5, the gains rise, and only gold gets a sub and a
shimmer. Silver and bronze deliberately do not, or all three sound like the
winner. Nothing below the podium makes a sound at all (`lbRowCue(4) === []`).

## 3. Every rank is a control

`renderLeaderboardBoard()` was rewritten around `LB_BOARD` — the last payload
the server sent — and `LB_VIEW`, one entry per tab holding the headline stat,
the flair line, the card's fact table and the two comparison sentences. The
two boards rank different things out of different payloads but they are the
same *screen*, so everything that differs between them is in one object.
Adding weekly (already ranked server-side) is a new entry in it and nothing
else.

* Podium slots, ranked rows and the out-of-top-50 card are `<button>`s with
  `data-rank`, an `aria-label` that reads as one sentence, a hover chevron and
  a 180 ms transform-only lift.
* **One delegated listener set** on `#lbList`, wired once for the life of the
  page (the element is never replaced, only its contents are). Fifty rows must
  never mean fifty listeners — design law L5.
* **Arrow keys walk by RANK, not by DOM order.** The podium is laid out
  2nd–1st–3rd, so a naive walk jumps sideways at the top; the handler sorts by
  `data-rank` first. `Home` lands on #1, and the QA suite asserts exactly that.
* **The speller card** (`#lbCardSheet`, built on the item-detail shell) shows
  the cosmetics they wear everywhere else, their real numbers, `chase(r, above)`
  — how far they are from the rung above — and `gap(r, you)` — how far they are
  from you. `↑`/`↓` walk the board from inside it. Escape is owned here and
  registered in the capture phase, exactly like the item-detail drawer, so the
  press that dismisses it cannot also open the nav behind it.
* **The medal is a toy, on purpose**: one control on the screen that exists
  only to feel good when pressed. `FXE.sparkBurst` from its measured rect,
  plus that place's own landing cue.
* **`#lbBar`** finally reads the payload fields the client had been throwing
  away: `entrants` (the true board size, not the length of the top-50 slice)
  and `youMissing` (the server's own reason you are not on it, printed
  verbatim). **Find me** scrolls to your row, rings it with a pseudo-element
  (transform + opacity, never an animated `box-shadow` spread — L4) and focuses
  it so the keyboard carries on from there.
* `FXE.bootGridLight` now serves `#lbList` as well as `#shopGrid` — one
  function over a list of ids rather than a second copy, one spotlight across
  the whole board.
* A skeleton holds the board's shape during the round trip. An empty card for
  half a second reads as *broken*, not as *loading*.

**One press, one sound**, extended: the generic click sample and the flat hover
blip both stand aside for `#lbBar`, `#lbList` and `#lbCardSheet`, because every
control in there answers with a cue of its own.

## 4. What proves it

* `test/audio.test.js` — ten new assertions under *the trophy room's voice*:
  one key, the late third, the peak ceilings, the hover ladder's monotonicity
  and two-octave span, the medals' order/pitch/gain, the tab climb and its
  clamping, and a source check that `leaderboardOpen` renders the scored cue
  and contains no `tone(`/`chord(` fallback.
* `test/leaderboard-qa.mjs` (`npm run test:lb`) — **44 assertions** driving the
  real client through Playwright against the stubbed socket. Seven sections:
  the board paints as controls, pressing a rank opens the speller, the board is
  walkable with a keyboard alone, Find me, the empty/unranked/daily payload
  shapes, one finger on a 390 px phone, and — the one that could not be faked —
  **section 7 patches `AudioContext.prototype` before any client script runs
  and counts the nodes the cues actually build.** A screen whose cues silently
  stopped firing looks identical to a perfect one in every other kind of test.
  It asserts `createConvolver` ran at least once (a delay line is not a room)
  and that hover, card-open, card-close and tab each add oscillators.
* `test/client-ui.test.js` gains the speller card to the Escape-routing spec.
* `test/prizes.test.js` counts four leaderboard surfaces dressing a name now,
  not three.

---

# SpellBomb V11.7 — a lobby that fits the window, and a vault that opens on one frame

_Shipped 2026-08-22. Player-facing notes live in the Updates section of the
About page (`public/js/patch-notes.js` + `public/js/patch-art.js`). This file
stays the long engineering version._

Two things that were making people wait, for two different reasons. The lobby
was a **scrolling page** whose two columns could not be balanced because they
were never the same height. "Open everything" was a **queue of cinematics**
pretending to be one gesture.

## 0. Why the lobby's two columns never balanced

The old `#screen-lobby` was `head → invite band → seat meter → six rule chips →
.lobby-grid{1fr 1fr}` — a Players roster on the left and the whole host-settings
stack on the right. Those two cards are structurally different heights: the
roster is `players + up to 3 open seats`, the settings column is nine rows of
label-plus-control plus a ticket. `align-self:start` stopped the short one from
stretching, which just replaced "a card padded out with 400px of nothing" with
"a card floating in 400px of nothing". No amount of styling fixes a grid whose
two children are 300px and 900px tall; the fix is to stop putting them side by
side.

So:

* the **rule chips are gone** (`.lobby-rules`, `.rule-chip`, both mode variants
  and every stylesheet rule that served them). Nobody reads a manual in a room
  they are about to play in, and the first-run tutorial already teaches the loop
  by playing one turn of it.
* the **host controls moved into a sheet** (`#settingsSheet`, built on the same
  `.vault-sheet`/`.vs-card` shell the vault already uses). `renderSettings()` is
  untouched and still paints `#settingsPanel` on every `room_update` whether the
  sheet is open or shut, so opening it is instant and never stale. It opens for
  **everyone** — a non-host gets the same ticket and the same disabled rows,
  because "what are we playing?" is the whole room's question.
* `.lobby-grid` is gone entirely; the roster is a plain `.card.lobby-card`.

## 1. The lobby is measured against the viewport, not against itself

`#screen-lobby.active` is a centred flex column with `height:100dvh` and
`overflow:hidden`, scoped to `@media (min-width:720px) and (min-height:560px)`.

* **`justify-content:center`, not a stretched roster.** The first attempt gave
  the roster `flex:1` so the start bar sat on the bottom edge. That fits the
  window and pays for it with a 200px hole between the last seat and the bot bar
  on a 1080p screen — the card stretched, its contents did not. Every row is
  content-sized now and the leftover height is split evenly above and below.
* **The roster is the row that gives.** `.lobby-card{flex:0 1 auto;min-height:0}`
  and `.lobby-seats{flex:1 1 auto;min-height:0;overflow-y:auto}`. `min-height:0`
  is load-bearing on both: a flex child's default `min-height:auto` refuses to
  shrink below its content, which is exactly how the roster used to push the
  start button off the bottom of the screen.
* **Two columns of seats** at ≥720px (`grid-template-columns:1fr 1fr`, watchers
  row spanning both). Eight seats in one column is a 500px ladder; in two it is
  a block of four rows that reads as the shape of a full table. This is where
  the symmetry actually comes from.
* **Height-driven breakpoints**, not width-driven: at ≤820px the invite hint and
  some padding go, at ≤680px the title and rows tighten. A wide, short window is
  the case a width-only ladder gets wrong.
* **An escape hatch, not a squeeze.** Below 720×560 the fitted layout does not
  apply at all and the lobby is an ordinary scrolling page. A phone stacks the
  invite band and drops the seats to one column; forcing that into one screen is
  worse than scrolling it. `body.scr-lobby{overflow:hidden}` lives inside the
  same query, so the page can never be locked while the lobby is allowed to grow.

`💣 Lobby` is now just `Lobby`.

`fx.js`'s screen-entrance selector followed the markup (`.lobby-rules` and
`.lobby-grid > .card` out, `.invite-band` and `.lobby-pulse` in).

## 2. "Open everything" now opens everything at once

The old run was a **chain**: `Vault.openEverything()` queued `[chestId, count]`
per tier and used `ChestStage.setOnEmpty()` to fire the next request when the
previous cinematic finished. Five tiers deep that is charge → seal → open →
reveal → *press Open next* → repeat, about a minute of the same four beats for
loot that was banked server-side before the first lid moved.

The server still answers one `chest_open` at a time and must — each roll
consumes real chests against one authoritative profile. What changed is that
**nothing is drawn until they have all landed**:

* `openChestSalvo(plan)` walks the plan one request at a time; `chestSalvo`
  collects the openings and `socket.on("chest_opened")` diverts into it instead
  of showing anything.
* `finishSalvo()` hands the whole collection to `ChestStage.showSalvo()`, which
  merges every opening into a single `current` and runs the existing state
  machine **once**.
* A refused request (a second tab already spent the chest) clears the plan and
  shows what was gathered rather than swallowing it. `openChests()` also refuses
  silently when the client's own profile no longer holds the chest, so
  `nextSalvoRequest()` re-enters immediately rather than waiting for a response
  to a request that was never sent.

### What "at once" means on stage

`#chestArt` stops being one chest and becomes the grid of them (`.cs-salvo`,
one `.sv-chest` rig per opening, in its own tier art, richest first). Everything
the cinematic drives — `--heat`, `--glow`, `--open`, `--rays`, `--sc`, `--rot` —
already lived on that one element as custom properties, and custom properties
inherit, so one tap heats forty chests with no new plumbing.

* **Every lid on the same frame.** The lid tween takes the whole `NodeList` with
  `stagger:0`. A 30ms stagger across twelve chests reads as a ripple, and a
  ripple is a queue with better manners. The blow-off that follows is randomised
  per lid instead, so they leave together and go different ways.
  `.cs-salvo .cs-chest-lidcap{transition:none}` — a CSS transition on the same
  property turns that one frame into forty smears.
* **Every chest throws its own sparks.** `salvoBurst()` splits the particle
  budget across the measured rig positions rather than multiplying it: the pool
  is fixed-size, so forty chests must not starve the first three.
* **The whole haul is revealed together.** `revealAllAtOnce()` replaces the
  230ms-per-card stagger with one `fromTo` at `stagger:0`, and one stinger for
  the best thing in the haul instead of forty overlapping ones. Past twelve
  cards `.cs-rewards.dense` tightens them so the take is one picture.
* **Loudness scales with the count**, capped at +0.30 on the existing `kick`, so
  a salvo is bigger than the best chest in it without ever out-shouting a solo
  Ultra legendary. A salvo always earns the finale — confetti included.
* The grid caps at 24 drawn rigs with a `+N` chip; `.cs-actions` is now sticky
  so `Done` stays on the glass for a fifty-chest haul.

`test/chest-salvo.mjs` (`npm run test:salvo`, 31 checks) pins all of it,
including the one that is easy to fake: it snapshots every lid's computed
rotation 70ms into the throw — inside the tween, before the scattered blow-off —
and asserts the spread is under two degrees.


---

# SpellBomb V11.6 — the lobby answers back, and the typing gets measured out loud

_Shipped 2026-08-22. Player-facing notes live in the Updates section of the
About page (`public/js/patch-notes.js` + `public/js/patch-art.js`). This file
stays the long engineering version._

Two screens, one complaint about both of them: **nothing on them moved when you
touched it.** The lobby was a static code, a static list and six abstract
toggles; the arena measured two genuinely interesting things about every player
and then showed neither of them until the match was over and they had stopped
mattering. Plus one timing bug that had been there since the first explosion.

## 0. The bug that made the rest of it worth doing

`.room-code` lived in `.lobby-head`, which is the row `.audio-control` is pinned
over (`position:fixed; top:62px; right:12px`). On any desktop the room code —
the single thing a lobby exists to hand around — was painted **underneath** the
volume widget. Measured, not guessed: the code's box was `x:894 w:119` and the
control's was `x:890 w:197`. It had presumably been unreadable for as long as
the floating control has existed, and turning the code into a copy *button*
would have made it unclickable as well.

So the code stopped living in that row. It has its own full-width **invite
band** now, out of the `--float-gutter` entirely, beside the link it is an
alternative to. `.lobby-head` also takes `padding-right: var(--float-gutter)`,
so the title and the mode tag can never drift back under the control either.
The third copy of the code (`#codeShare` in the Players card) is gone: the same
four letters in three corners was not redundancy, it was noise.

`test/lobby-live.mjs` pins the overlap directly — it takes both bounding boxes
and asserts they do not intersect — because "is it visible" is exactly the kind
of thing that reads fine in a diff and is wrong on screen.

## 1. The lobby, made of things that answer back

**The code is dealt out.** `setRoomCode()` paints one `.rc-ch` tile per
character with a staggered `rcDeal` keyframe, and is the only writer for both
homes so they cannot disagree. It early-returns when the code has not changed:
`room_update` arrives several times a second and re-dealing the same four
letters on that cadence is a lobby with a nervous tic. Both the code and the
copy buttons take a `.copied` receipt on the control itself for 1.5 s —
`flashCopied()` — because a toast alone is a copy you have to take on faith.
`navigator.share` gets a real button where the OS has a sheet, with an
`AbortError` guard so closing the sheet is not treated as a failure.

**The room has a pulse.** `paintLobbyPulse()` paints the seat count, eight pips
(one lit per player) and a state line in one pass, so the number, the meter and
the sentence can never disagree about how full the room is. `lobbyStateText()`
answers the only question a lobby raises — waiting on people, on the host, or
on you — and `startNoteText()` says what the start bar is waiting for, in the
right words for the mode. Below the roster, up to three **open seats**: a
two-player lobby used to be two rows and a lot of nothing, which reads as "this
is all there is".

**Every setting explains itself.** `SETTING_BLURBS` gives each option one
sentence, rewritten as the value changes; `paintMatchTicket()` writes the whole
configured match out in chips above the controls that build it, and `matchVibe()`
adds an opinion about it. One heart and Evil growth now gets told, flatly, that
this is not a party game any more.

**A settings change is visible to the room.** The panel is rebuilt with
`innerHTML` on every `room_update`, so a change leaves no trace unless it is
spotted *before* the repaint — which is how the host used to be able to flip
the whole match to Evil with nobody else finding out until the words got hard.
`lastSettingsSeen` is diffed on every render: changed rows get `.just-changed`,
the ticket bumps, non-hosts get told in words, and growth/tier moves play
`difficulty_up`/`difficulty_down` in the right direction. `null` means "first
paint of this room" so nobody is told six things on the way in — and
`resetLobbyEntrances()` (now also called on a fresh, non-rejoin `joined`) is
what makes a *new* room a clean slate without a *reconnect* re-announcing the
room to itself.

**Layout fix that came out of the same pass:** `.setting` is `display:flex`
with the label at `flex:1`. The word-category picker is seventeen buttons, and
its min-content width won the argument outright — the label resolved to a width
of **zero** and the control painted over the top of it. The row wraps now, the
text keeps a floor, and the QA suite asserts the label is wider than 60px.

## 2. The typing readout

The server has counted `charsTyped` over `answerMs` and `passes` over
`passes + misses` since the achievement feats went in. Those two ratios are a
**speed** and a **hit rate**, and they were being folded into a profile record
at game over and shown to nobody during the match they described.

`livePlayerWpm()` / `livePlayerAccuracy()` expose them, and `pub()` ships them
per player on every `room_update`. Three rules, all tested:

- **Both return `null` when there is not enough evidence** — no characters, a
  sub-second sample, nothing attempted. The client draws a dash. One word in is
  not a typing speed, and a fabricated `0` next to somebody's real `74` is
  worse than an empty space.
- **An implausible figure is discarded, not broadcast.** A skewed clock or a
  mis-measured window must not mint a 4,000 wpm record on a player's card.
- **Accuracy is always the server's.** It is a claim about whether words were
  spelled correctly, and the client is not allowed to make that claim.

`start_game` clears `p._feats` with every other per-match field, so a rematch
starts from a clean speed instead of inheriting the last game's — the previous
match's totals were already folded into the profile at its own game over.

Everyone Spells was the one mode that recorded no feats at all. `room.es.at`
now stamps when each answer landed (last write before the deadline wins, which
is the answer that stands), and `resolveEveryoneRound` calls the same
`notePlayerCorrect` / `notePlayerMiss` Passed Bomb does. That mode now has a
WPM, an accuracy, and the achievement counters it should always have had.

**On the client** (`#typeMeter`, in the turn zone above the letter count):

- **Your own speed is measured in the browser**, from your own keystrokes, off
  the `input` event — not off the echo of it that comes back from the server. A
  speed that arrived 200 ms after the letter that caused it is not a speed you
  can feel. `(chars - 1) / 5` over elapsed, because the first letter costs no
  time and starting the clock *on* it and counting it too is how a three-letter
  word reports 400 wpm. A minimum of three characters; backspacing never
  restarts the clock or walks the count backwards into a fake burst.
- **Everyone else's** is estimated the same way from the typing previews the
  room already broadcasts, and falls back to the server's match-long figure
  between words. Suppressed in Everyone Spells, where the readout is about you
  because the whole room is typing at once.
- **A correct word gets one flourish** — `tmSettleMyWord()` floats the speed it
  was spelled at, gold on a personal best (`localStorage`, `spellbomb_best_wpm`).
  Only yours, only when it was right: celebrating the speed of a misspelling
  celebrates the wrong thing.
- **Restraint is the design.** One thin line, tabular digits so a changing
  number does not shove the layout, dim by default and `.live` only while
  letters are landing, and deliberately **no `aria-live`** — a speed that
  announced itself on every change would be the loudest thing on a screen that
  already has a burning fuse on it. The 180 ms ticker exists only while a round
  is open and is stopped on `typing_close`, `game_over` and any screen change
  away from the arena.

Player cards carry their own match speed in the corner (`.pc-wpm`, absolutely
positioned so it costs the card no layout, and empty — therefore invisible —
until the server has measured one). The results screen gains **Fastest fingers**
and **Cleanest speller**, both skipped when nobody has a measurable figure.

## 3. An explosion gets a second to land

`explodeBomb` scheduled the next turn 1,200 ms later. The client shows the
explosion reveal — what the player wrote, what it should have been, the roast —
for 2,250 ms in its compact form, so for a second the next word was being
*spoken over the top of the reveal*. The two gaps are named constants now,
`PASS_PAUSE_MS` (700, unchanged) and `BOOM_PAUSE_MS` (2,600), because they do
different jobs: a pass is a beat, a boom is a moment.

Deliberately still a beat and not an intermission. The integration suite pins
both ends — longer than the reveal card, no longer than 3,500 ms — and reads
the constant rather than restating it, so a future change to the pause cannot
turn into a mystery failure in an unrelated turn-order test.

## 4. Tests

- `test/lobby-live.mjs` (new, `npm run test:lobby`) — 67 assertions through the
  real client: the code deals/copies/does-not-re-deal and does not overlap the
  volume control, the seat meter and state line track the room, open seats, the
  blurbs and the ticket, the change flash and the non-host announcement, the
  mode switch, the start launch emitting exactly one `start_game`, the readout
  measuring your own typing and following someone else's previews, the card
  badges, and no sideways scroll at 360px.
- `test/server.integration.js` — the telemetry helpers' edge cases (no
  evidence, sub-second samples, implausible speeds), `room_update` carrying
  both fields, `start_game` clearing them, and the boom-pause bounds.
- `test/mobile-qa.mjs`, `test/prizes.test.js` — updated for the open seats in
  the roster and the fourth `resetLobbyEntrances()` call site.

# SpellBomb V11.5 — Word Rush, and a lobby with one fewer thing in it

_Shipped 2026-08-18. Player-facing notes live in the Updates section of the
About page (`public/js/patch-notes.js` + `public/js/patch-art.js`). This file
stays the long engineering version._

Two changes. One is a whole second game mode; the other is a deletion.

> **Word Rush is a SpellBomb game mode, not a minigame bolted to the side.**
> It runs in the same rooms, with the same players, spectators, reconnects,
> cosmetics, bots, chests, ranks and audio as Passed Bomb. What it does not
> share is the shape of a turn — because it does not have one.

## 0. The deletion: quick presets are gone

The lobby's four preset buttons (Classic / Casual / Sweat / Party) bulk-applied
a bundle of settings in one emit. They were removed outright — markup, the
`SETTING_PRESETS` table, `renderPresetRow`, the CSS, and the QA assertions that
covered them. Nothing replaced them: the settings panel is short enough to read,
and a row of buttons whose only job is to press other buttons for you is a row
of buttons that has to be kept in step with the buttons it presses. Adding the
game-mode switch below is exactly the kind of change that would have quietly
made "Party" mean something wrong.

## 1. Word Rush, and the one thing that decides whether it is fun

Seven letters, one required centre letter, sixty seconds, everybody typing at
once. The design target was blunt: **every few seconds something should make a
player say "oh shit" out loud** — and every mechanic below exists because of a
specific way a race like this stops being one.

**The scoring curve is steep on purpose.** 4 letters = 10, 5 = 20, 6 = 35,
7 = 55, 8 = 80, 9 = 110, +40 for each letter past nine. If long words were
worth only a little more, the optimal play would be spamming four-letter words
and the mode would be a typing-speed test with a dictionary attached.

**A pangram is a flat +150**, more than any single word on any board is worth.

**HEAT is the comeback lever.** Finds within 6.5s of each other chain, and the
chain drives a multiplier up to ×3 — applied to *the pangram bonus as well as
the base*. That single decision is what makes a player who is 300 points down
still dangerous, and it is the reason the last twenty seconds are worth
watching. The chain decays on the **clock, not on accuracy**: a wrong guess
already costs time, and stacking a scoring penalty on top of it is what would
make people stop typing, which is the one failure mode the mode cannot survive.

**Nobody sees anybody's words while the clock runs.** The live scoreboard
carries scores, word *counts* and pangram *counts*. This is not a privacy
feature; it is load-bearing. One round of reading a friend's answers off the
scoreboard, retyping them, and the mode is over forever. It is enforced by
payload *shape* rather than by discipline — `rushStandings` has no field that
could hold a word — and asserted directly in the integration suite, which
JSON-stringifies the live payloads and greps them for the board's answers.

**The announcer.** `raceCalls` diffs two scoreboard snapshots and returns what
is worth yelling about: first blood, an overtake, a pangram, a heat streak, a
points milestone, a closing gap, the ten-second mark. Every line names a
person, because you are not racing a number, you are racing Bob. Calls are
queued rather than emitted — three things landing in the same 400ms tick is
normal here, and three banners stacking reads as a bug — and drained one per
950ms, loudest first, with a repeated key suppressed for five seconds.

## 2. Where the authority lives, and why the puzzles are pre-generated

The server owns the clock, validation, scoring, rankings, results and rewards.
The client owns the fireworks and none of the facts. Every payload the client
draws from carries the server's own `now`, so eight devices with eight wrong
clocks still stop together.

The client cannot hold the dictionary — the whole board would be one devtools
console away — so validation is server-side by construction. What is less
obvious is why the *server* does not hold one either.

`lib/rush-puzzles.js` ships **260 pre-generated honeycombs, each carrying its
complete answer list**. That is a build-time decision with three runtime
consequences:

- validation is a `Set.has` on a list of ~47 words, not a scan of 27,000
- "great words everybody missed" is a set difference, not a search
- the quality bar is enforced once, offline, where it can be *checked*, rather
  than hoped for at request time

`scripts/build-rush-puzzles.js` is the generator and the documentation. The
dictionary is SCOWL levels 10/20/35 (English + American, via the
`wordlist-english` devDependency — level 35 is the standard "an educated adult
knows this" cutoff, and 40+ is where the archaic and technical tail starts)
unioned with SpellBomb's own hand-curated bank **minus its proper-noun packs
and its Spanish pack**. A honeycomb whose answer list quietly contains `angela`
and `kyoto` reads as broken: "is it a word or isn't it" has to have exactly one
answer.

Two house rules are borrowed from the genre and both are load-bearing:

- **no S on any board.** With an S present every noun on the board is also a
  word and the mode collapses into typing plurals.
- **four letters minimum.** Three-letter words turn the opening ten seconds
  into an alphabet crawl.

Every board is seeded from a real seven-distinct-letter word (which guarantees
a pangram exists), then held to: 22–58 answers, 1–3 pangrams, at least five
words of 6+ letters, at least one word of 8+, and 2–3 vowels. The generator is
seeded (mulberry32), so re-running it without changing the inputs reproduces
the book byte for byte rather than churning a committed file.

## 3. The minute, as the client draws it

- **Instant feedback.** A valid word answers in under 100ms — chip, score pop,
  sound, heat bump — because the server sends the running total *with the
  word*. The optimistic count and the authoritative one cannot disagree.
- **Live letter feedback.** An off-board letter or a word still missing the
  centre is visible *before* you press enter. This is the single largest
  quality-of-life difference between a fun minute and a minute of "why was that
  rejected".
- **The rank rail physically swaps.** Rows are keyed by player id and *reused*;
  only their `order` changes, which is the one arrangement GSAP Flip can
  measure a delta across. A rebuild via `innerHTML` would hand Flip seven
  strangers and the overtake would be invisible.
- **Escalation is three class flips** on `#screen-rush`, all driven off the
  server's clock: the minute, `.tense` under twenty seconds, `.final` for the
  last ten — red vignette, per-second countdown numbers across the screen, and
  the music handing over to the finals track (the same cue Passed Bomb saves
  for its final two, because it is the same feeling). Nothing in the escalation
  moves any layout: a screen that turns red must never reflow under a player
  mid-word.
- **0:00 is a show, not a screen.** The bomb explodes, input dies (enforced
  server-side by the round's phase, not by a disabled attribute), and then:
  scores count up on a *time-driven* curve while the rows re-sort underneath
  them, the podium slams in, the winner is celebrated wearing their own
  cosmetics via the same `playVictoryFlourish` Passed Bomb uses, awards deal
  out one at a time, and the word wall opens last.

The count-up is driven by elapsed time rather than a step counter for a
specific reason: a `setTimeout(65)` ladder finishes however late the browser
throttled it, and "the scores are still climbing" is a bad thing for the
results screen to be doing when the podium arrives.

## 4. What it reuses rather than reinvents

- **Rewards.** The same placement table, chest ladder, anti-farm gate and
  idempotent ledger key as any other match. Only the definition of "playing"
  differs — words found instead of turns survived — and that mapping happens
  once, in `applyRushGuess`, by writing to the counters the rest of the server
  already reads (`p.turnsTaken`, `p.correct`, `room.turnsResolved`). No second
  economy exists to drift.
- **Reconnect.** A player's slate lives on the player object, so `resumeSeat`
  re-pointing `p.id` carries their score and their words for free. They get the
  board back, the *real* remaining time, and their own words — dropping
  mid-round costs the seconds you were gone and nothing else.
- **Spectators.** The same catch-up payload minus the `you` block: the live
  race, and nobody's letters.
- **Bots.** A rush bot plays a schedule drawn once from the real answer list,
  and every find goes through `applyRushGuess` — so a bot's points, heat and
  pangrams are computed by the same code a human's are. There is no second
  scoring path that could drift. They are deliberately weighted toward short
  words: a human's big word should always be the biggest thing on the board.
- **Settings.** `mode` and `rushRounds` go through the same
  `settings-schema.js` → `sanitizeSettings` pipeline as every other setting, so
  a hostile payload is a no-op by the same code that already made
  `hearts: "banana"` one. The lobby panel filters rows by mode, and the house
  rules on the lobby swap with it: a lobby explaining how to pass a bomb while
  everybody is about to play Word Rush is worse than one explaining nothing.

## 5. Tests

- `test/word-rush.test.js` — the pure rules (curve, heat, judging, standings
  order, the announcer's actual sentences, awards, the wall, bot plans) **and**
  a full re-validation of the 260 shipped boards. Generated data rots silently;
  it is now checked in the same run as the code that reads it.
- the Word Rush section of `test/server.integration.js` — the real lifecycle,
  driven through a test seam that pins the board and ends the round early
  rather than sitting through sixty seconds. Asserts scoring, every rejection
  reason, that a duplicate is not a miss, that nothing scores after the lock,
  that the live payloads contain no words, the recap, the awards, the wall, the
  cumulative three-round score, reconnect, spectate, and that the payout is
  idempotent.
- `test/word-rush-qa.mjs` (`npm run test:rush`) — the real client in a real
  browser on a phone profile: the honeycomb, tapping/typing/shuffling, instant
  feedback, each rejection message, the rank swap reusing its rows, the last
  ten seconds, the lock killing every input, the recap, the whole show, the
  reconnect and spectator screens, and the lobby's mode switch.

---

# SpellBomb V11.4 — the game becomes a Discord activity, without becoming a second game

_Shipped 2026-08-16. Player-facing notes live in the Updates section of the
About page (`public/js/patch-notes.js` + `public/js/patch-art.js`). This file
stays the long engineering version._

SpellBomb now runs as a Discord Activity: start it in a voice channel and
everyone in that channel is in the same lobby. The design constraint that
shaped every decision below is the one thing that could have gone wrong and
did not:

> **There is no Discord version of SpellBomb.** There is SpellBomb, and there
> is a door into it that happens to be inside Discord.

Same `public/index.html`, same `game.js`, same Socket.IO protocol, same
`rooms` map, same economy, same leaderboard. A Discord lobby is an ordinary
room with an ordinary 4-letter code, so a browser player can join it and a
Discord player can join a browser player's room. `test/discord.test.js` puts
one of each in a single lobby and asserts the room has three players in it,
because that assertion is the entire point of the feature.

## 1. The proxy prefix, and why it is not a middleware

Discord does not serve an Activity from your domain. It serves it from
`https://<application id>.discordsays.com` and proxies through to you
according to URL mappings set in the developer portal. The documented way for
the page to reach its own backend through that proxy is a `/.proxy` path
prefix — so inside Discord the client asks for `/.proxy/socket.io` and
`/.proxy/api/discord/token`.

Whether that prefix survives the trip depends on how the mapping is
configured, which is not ours to control. So the server accepts both
spellings by stripping a leading `/.proxy` off every request before anything
else sees it:

```js
const rawEmit = server.emit.bind(server);
server.emit = function (event, ...args) {
  if (event === "request" || event === "upgrade") {
    const req = args[0];
    if (req && typeof req.url === "string" && req.url.startsWith("/.proxy/")) {
      req.url = req.url.slice("/.proxy".length);
    }
  }
  return rawEmit(event, ...args);
};
```

It wraps `emit` rather than being an Express middleware, and that is the whole
trick. Socket.IO does not go through Express: `engine.attach()` captures the
HTTP server's existing `request` listeners, removes them, and installs its own
that matches `req.url` against its configured path first — so an Express
middleware registered before it still runs *after* it, and would never see
`/.proxy/socket.io` in time. The `upgrade` event does not reach Express at
all. Wrapping `emit` is the one hook guaranteed to run ahead of every listener
for both events.

The payoff is that nothing else in the codebase knows Discord exists: routes,
`express.static`, `cachePolicy()`, the `?v=` asset stamps and Socket.IO's own
path matching all work unchanged, on both spellings. The test walks `/`,
`/js/game.js`, `/js/discord.js`, `/healthz`, `/api/discord/config` and the
Socket.IO polling handshake under both.

## 2. Identity: a public id needs a signature

This is the part that is a security decision, not plumbing.

A SpellBomb profile is addressed by a `pid`. On the web that pid is a random
UUID the browser generates — unguessable, which is deliberate: knowing it *is*
being that player, and it doubles as the profile transfer code.

A Discord player's profile should follow their Discord **account** rather than
a browser's storage (three Discord clients, three origins, and an iframe whose
storage may be partitioned — a browser-local id would lose progress on all of
them). The obvious id is the Discord user id. But a snowflake is *public*.
Deriving a pid from it and accepting it the way web pids are accepted would
mean anyone could type someone else's snowflake and take their gold.

So:

- `lib/discord.js` mints an HMAC-signed identity token (`v1.<payload>.<mac>`,
  12-hour expiry, key derived from the client secret) after — and only after —
  the OAuth code has been exchanged with Discord and `/users/@me` has
  confirmed who the token belongs to.
- The client presents that token on `discord_identify`, on every connect and
  reconnect. Verification is a local constant-time MAC check, so a reconnect
  costs nothing and does not rate-limit against Discord.
- `guardPid()` in `server.js` sits in front of `create_room`, `join_room`,
  `rejoin_room`, `profile_hello` and `discord_room`: a `dc_`-prefixed pid is
  honoured only from a socket that has proved it owns that exact one, and
  rejected otherwise. Ordinary web pids pass through untouched.

The prefix is `dc_` rather than the more readable `discord:` because
`validPid()` is `/^[A-Za-z0-9_-]{6,64}$/` — a colon would have been rejected
by the existing validator, which is the correct outcome for a value that
reaches storage keys.

The test covers the round trip, a re-pointed payload carrying a valid old
signature, a tampered MAC, a malformed token, and a correctly signed but
expired one (forged in the test by deriving the same key, so it is a genuine
expiry check rather than a shape check).

## 3. One voice channel, one lobby

`discordRooms` maps an Activity instance id — one launch of the Activity in
one voice channel — to a room code. First person in creates a room and hosts
it; everyone after joins it. Nothing new happens to the room: the handler ends
in the same `joinRoom()` / `joinSpectator()` / `resumeSeat()` the website's
Join button ends in, which is why cross-play needed no work at all.

Two details worth writing down:

- **The mapping dies with the room.** `removePlayerNow()` already tears down a
  room once the last human leaves; it now unregisters the instance too.
  Without that, reopening the Activity would send everyone to a room code that
  no longer exists.
- **Duplicate names are disambiguated, not rejected.** `join_room` refuses a
  name already taken in the room, which is right when the player typed it and
  wrong when it came off their Discord account. Two people called Sam become
  Sam and Sam2. The suffix is applied at 11 characters so the result still
  survives `cleanName()`'s 12-character clip.

## 4. The SDK, with no build step

`@discord/embedded-app-sdk` is a real dependency now, and the server serves it
to the browser straight out of `node_modules` at `/vendor/discord-sdk/` —
`.mjs` files only, nothing else exposed. Its ESM build is a 70-file tree whose
imports are entirely relative, so a browser loads it as-is and this project's
"no bundler, no build step" promise survives intact. The test asserts the
relative-imports property, because that is the property the whole approach
rests on.

It is fetched with a dynamic `import()` that only ever runs inside Discord. A
player on the website downloads none of it.

## 5. The client, and every way it can fail

`public/js/discord.js` (`window.SBDiscord`) is the only file in the client
that knows Discord exists. It answers the synchronous question — *are we in
Discord?*, from the `frame_id` query parameter — before `game.js` opens its
socket, because that decides the socket path. Everything slow (SDK handshake,
OAuth, token exchange) happens in the background and lands later.

`game.js` gained a `onSocketReady()` seam: the connect handler and the Discord
boot block reach the same place by different routes, because the identity
handshake can still be in flight when the socket comes up. Until it lands,
nothing is sent — otherwise `profile_hello` would run under a throwaway random
pid and mint a junk profile before the real one is known.

Failure paths all end somewhere honest rather than at a spinner:

- No credentials configured, OAuth refused, token exchange failed → the
  ordinary home screen, with the reason on it. Type a name, join a code.
- `sdk.ready()` never answers (a stale iframe, a bookmarked URL with a
  leftover `?frame_id=`) → a 15-second deadline, then the same fallback. A
  postMessage handshake with a host that is not there has no natural end.
- Seat expired while away → in an Activity, back to the voice channel's
  current lobby rather than to the home screen.

Three web behaviours are wrong inside an iframe and are now conditional:

- `history.replaceState("?room=CODE")` would overwrite Discord's own handshake
  parameters and break the SDK on the next reload.
- The share link is built from `location.origin`, which inside Discord is the
  proxy domain and reaches nobody. It uses `SITE_URL` there, handed to the
  client by `/api/discord/config`.
- `<a href="/privacy">` would replace the game with a policy page in a frame
  with no back button. A delegated click handler routes links through
  `openExternalLink` instead.
- "Back to home" reloaded the page, which in an Activity re-runs the handshake
  and drops the player straight back into the lobby they just left. It leaves
  the room for real instead, and turns auto-join off so a later reconnect does
  not undo the decision.

## 6. Configuration

Two variables, both unset by default: `DISCORD_CLIENT_ID` and
`DISCORD_CLIENT_SECRET`. Without them `/api/discord/config` reports
`enabled: false`, no SDK is fetched, and the website is byte-for-byte what it
was. `SITE_URL` becomes load-bearing when the Activity is on — it is the only
address the game can share with someone outside the voice channel.

Two existing settings grew a Discord clause:

- `FRAME_ANCESTORS` now also allows `https://*.discordsays.com`. The Activity
  is served from the proxy origin and can sit a frame deeper than
  `discord.com`; `frame-ancestors` checks the whole chain.
- `ALLOWED_ORIGINS`, when set, additionally accepts any
  `https://*.discordsays.com` origin — but only while the Activity is
  configured. An operator cannot be expected to guess their own Activity's
  proxy origin in advance. Matched by exact host suffix over https, so
  `discordsays.com.evil.test` and a plain-http lookalike both fail.

Scopes requested: `identify`, and nothing else. Every extra scope is another
line on a consent screen the player has to agree to before they can play a
word game.

## 7. The panel is short, and the gameplay screen has to fit it

A Discord Activity is not a browser window. Discord hands the game the call
area of its client, so a maximised Discord on a 1080p monitor is a ~1280×720
panel, a windowed one is ~940×530, and a Discord dragged down to its minimum
is closer to 730×412 — heights no browser window ever reports. The gameplay
screen did not fit any of the short ones: the answer box, Re-listen and Latest
Moments all sat below the fold of an iframe nobody can comfortably scroll.

The cause was two assumptions, both true of a browser and false of a panel.

**The board had a 300px floor.** `--board-h` is `clamp(300px, 100dvh −
--game-chrome, 780px)`, and `--game-chrome` (the measured height of everything
that is *not* the board) bottomed out at 292px for windows 720px tall — the
shortest case that existed. A 412px panel has 120px left after that chrome and
takes the 300px floor instead, which is 180px more than it owns. Every floor in
the sizing block — the board, the bomb, the card, its avatar, its rows — is now
capped by a share of the viewport height as well (`min(94px, 13dvh)` and
friends). Above roughly 700px of viewport every one of those expressions is
exactly the constant it always was, so no window that worked before moves at
all. Below it, the whole arena scales down together instead of one part of it
holding its size and pushing the rest off the screen. The `--game-chrome`
ladder gained four more rungs on the way down (700 / 620 / 540 / 470), each
shrinking the panel and handing the room it saves straight to the board, and
they are width-agnostic — a phone in landscape is short *and* narrow, and the
old rungs were all scoped to `min-width:721px`.

**Latest Moments was pure addition.** The board was sized as though the log
were always empty, so every message made the page taller. One message was
enough to put a scrollbar on a 1920×1080 browser window — this was never a
Discord-only bug, it just took a small panel to make it unmissable.

So the gameplay screen is a flex column exactly `100dvh` tall (`#screen-game`
only; every other screen scrolls as it always did), and the log is the column's
flexible member: a scroll box that gives up its scrollback, down to just its
header, to whatever else needs the room. Two details make that work:

- **`min-height:0`.** A flex item will not shrink below its content's
  intrinsic height without it, which is the ordinary way a column like this
  overflows. `.stage` and `.feed` carry it; `.feed-shell` deliberately does
  not, because its automatic minimum already resolves to its header alone (a
  scroll container contributes zero).
- **Shrink weights of 1 and 400, not 0.05 and 60.** Flex distributes shrinkage
  in proportion, never in priority order, so the lopsided ratio is what makes
  the log yield ~99.9% of any shortfall before the board yields a pixel — the
  difference between a board that holds still all match and one that flinches
  every time a message arrives. Both weights have to be ≥ 1: when the shrink
  factors still in play sum to *less* than one, the items absorb only that
  fraction of the shortfall and the rest silently overflows. A `.05` "resist
  shrinking" weight reads to the layout engine as "let 95% of the overflow
  through", which is what happened the moment the log hit its floor and the
  stage was the only flexible item left.

One thing in the arena is not CSS. `arrangeArena` seats the player cards on an
ellipse inset from the board, with a floor of 140×150px so a modest board still
pushes the ring clear of the bomb. That floor assumed a board ~420px tall; on a
200px board it seats a 280px ring *outside* the board, over the answer panel.
It is now the clearance it was always standing in for — half the bomb plus half
a card plus a gap, measured off the real elements with `offsetWidth`/
`offsetHeight` (the bomb wobbles, and a rotating box reports a bounding rect
that breathes) — capped at the old constants, so any board big enough for them
is seated exactly as before.

Below 470px of height a seat drops its fourth row (the earned title, or a bot's
BOT tag: the one part of a card that is flavour rather than game state), and
below 400px Latest Moments goes altogether. Everything else on the screen is
something the round needs, and all of it stays: the header pills, the board,
the bomb, the fuse timer, the answer box, GO and Re-listen.

## Tests
```
npm test                     # now includes test/discord.test.js (51 checks)
node test/discord.test.js    # boots the real server twice: without and with credentials
npm run test:discord         # test/discord-fit.test.mjs — the panel fits (352 checks)
```

`test/discord-fit.test.mjs` drives the real client inside seven Discord-shaped
panels (1280×720 down to 730×412, plus a narrow 620×480) at three player
counts, with the log full, and asserts the things a player would notice: no
scrollbar, nothing clipped to fake one, and the answer box, GO, Re-listen, the
bomb and the fuse timer all above the fold. It also asserts the board is the
same height empty, after one message and after nine — the jitter check — and
walks one live match through twelve window sizes, because dragging the Discord
window is where a stale board height would show up and a fresh page per size
would not.

---

# SpellBomb V11.3 — the fuse stops coming loose, 100% zoom becomes the real layout, and Featured becomes a storefront

_Shipped 2026-08-15. Player-facing notes live in the Updates section of the
About page (`public/js/patch-notes.js` + `public/js/patch-art.js`). This file
stays the long engineering version._

Three things, and only the third is a feature. The first two are the same class
of bug wearing different clothes: a value that was measured once, written down
as a literal, and then left behind when the thing it was measured against
started scaling.

## 1. The flame that was not attached to the bomb

The bomb is `.bomb-wrap` containing `.bomb-body`, `.bomb-cap`, and the fuse rig.
V11.2 made the body and the cap responsive:

```css
.bomb-body{width:clamp(146px,11.4vw,204px); bottom:7px}
.bomb-cap {bottom:clamp(138px,10.8vw,193px)}
```

The wick was not made responsive with them. It stayed where it had been written
for the old fixed 160×180 bomb:

```css
.bomb-fuse{bottom:130px; width:150px; height:58px;
           transform:translateX(-18px) rotate(-24deg); transform-origin:18px 33px}
```

The comment above it explained its own arithmetic — "the cap's top is at 158px,
and 130px lands the root 3px inside the cap" — and that arithmetic was true of a
bomb that no longer existed. On a 1920px-wide window the cap's top had climbed
to ~213px while the wick's root stayed at ~155px. Measured with the fuse
element's own bounding rect: the wick's anchor sat **60–75px clear of the cap**,
so the flame burned in mid-air above the bomb. Four breakpoints re-guessed the
same three numbers independently, which is why the gap had a different size at
every width and why fixing it at one width always re-opened it at another.

`setTimerFill()` had the matching version of the bug in JavaScript:

```js
const max = mobile ? (window.innerWidth <= 430 ? 88 : 98) : 132;
line.style.width = (max * clamped) + "px";
spark.style.left = (sparkBase + max * clamped) + "px";
```

Three hard-coded wick lengths, chosen off `window.innerWidth`, in a function
that runs on every animation frame — and never re-evaluated on a resize that did
not happen to cross a breakpoint.

### The rig

Everything about the bomb is now a multiple of one number, `--bomb-d`, the
body's own diameter. The body is `1.0 × d`, the cap spans `.955d` to `1.067d`,
and the wick's anchor sits at `1.042d`, just inside the cap's mouth. Change
`--bomb-d` and the entire rig moves together; there is no second coordinate
system to disagree with.

The fuse itself is three pieces with one job each:

* **`.bomb-fuse`** — a **zero-size** element. Because its box is a point,
  `transform-origin:0 0` *is* that point: the −24° tilt pivots exactly where the
  wick enters the cap, and no compensating `translateX` is needed. It is a plain
  child of `.bomb-wrap`, so `panic`, `pass-pop`, `success-pop`, `explode-pop`
  and every bomb skin carry it along for free.
* **`.fuse-line`** — the wick, growing out of that point. It burns tip-to-root,
  so its left edge is fixed and only its width changes.
* **`.fuse-tip`** — the flame's carriage, riding the same distance along the
  wick and counter-rotating so the flame stays upright at any tilt.

The wick's length and the flame's offset are both `--fuse-len × --fuse-burn`, so
they cannot disagree: they are the same expression. `setTimerFill()` now writes
one unitless number and nothing else.

### Two things this ran into, worth writing down

**An unregistered custom property cannot be interpolated.** The first version
kept `transition:width .12s` on `.fuse-line`. Because the width came from
`calc(var(--fuse-len) * var(--fuse-burn))` and `--fuse-burn` was an ordinary
custom property — a token stream, not a typed value — the engine could not
interpolate it. Measured directly: the wick rendered at the *previous* tick's
length, and stuck at 0 on the first tick. `@property --fuse-burn` fixes the
typing, but the transition was dropped anyway: the wick is a readout of how much
time is left, the server broadcasts it every 150ms, and a tween on top of that
draws a length the player does not actually have.

**Per-frame custom-property writes are not free.** `--fuse-burn` is inherited
and registered, so every write invalidates the bomb's whole subtree.
`setTimerFill` runs on every frame in Everyone Spells, so it now writes at 3dp
(a fifth of a pixel on a 200px wick) and only when the value actually changed.

### Dead rules removed

`.spark` was shared between the bomb's flame and the FX particle layer. The
bomb's half of it — `bottom:158px`, and an infinite `sparkle` animation on
`transform` — was landing on every explosion spark `sparkBurst()` throws, where
an animated transform overrides the inline one GSAP is using to fly the
particle. The bomb's flame is `.fuse-flame` now and `.spark` belongs solely to
the particle layer.

Covered by `test/board-fit.test.mjs`: `.bomb-fuse` is zero-size, so its bounding
rect *is* its transform-origin. The test asserts that point lands inside the
cap at six viewport sizes, mid-`panic`/`pass-pop`/`success-pop`/`explode-pop`,
across the full burn range, in the fuse-low state, and under every bomb skin.

## 2. 100% browser zoom is now the layout, not a lucky case

The gameplay screen is a vertical stack — board, input panel, Latest Moments —
so the dimension it runs out of is **height**. V11.2 sized the board off `vw`
alone, which made 100% zoom the broken case for a reason that is obvious once
stated: a 1920×1080 window at 100% and at 90% have the *same* width, but the
90% one reports ~110 more CSS pixels of height. The board kept its full size at
both, and at 100% the input panel went off the bottom of the screen.

Measured before, at 1920×1080 / 100% zoom: the page ran **69px past the
viewport**, and Latest Moments was entirely below the fold. At 1366×768 / 110%
it ran 198px past, taking the input row with it. At 2560×1440 the arena was a
2100×900 letterbox with a 264px bomb marooned in the middle of it.

`--game-chrome` is now the measured height of everything on the screen that is
*not* the board — the fixed header, the gap, the input panel, Latest Moments,
the bottom padding — so `--board-h` is the honest leftover rather than a guess:

```css
--game-chrome:400px;
--board-h:clamp(300px, calc(100dvh - var(--game-chrome)), 780px);
--board-w:min(94vw, calc(var(--board-h) * 2.35), 1560px);
```

Width follows from height, ratio-capped, which is what stops a 1440p monitor
getting a letterbox. Three `max-height` steps shave `--game-chrome` further, and
each one shrinks the panel by the same amount it hands back to the board, so the
two can never disagree.

Everything that sits *on* the board is a fraction of the board. The bomb and the
player cards come off `--board-h` rather than `vw` — which is the whole point:
on a 1920×1080 window at 100% the board is much shorter than its width implies,
and the cards have to shrink with it.

One correction found by `test/arena-layout.test.mjs`: the first version drove
the cards off height alone, which inflated them on a phone (390×844 → a 113px
card where the old formula gave 81px) until they collided with the bomb's
top-centre corridor. The tokens now take `min()` of **both** constraints —
whichever dimension is actually scarce wins, which is the only rule that holds
on a laptop and a phone at once.

No `zoom`, no `transform:scale()`, no browser sniffing. `test/board-fit.test.mjs`
runs the checks at the CSS viewport a real browser reports at 90 / 100 / 110%
zoom on 1366×768, 1920×1080 and 2560×1440: no horizontal overflow, the whole
screen fits without scrolling, the input row is above the fold, the board does
not overlap the panel, every player card is on-screen, and the bomb holds its
share of the board.

## 3. Featured stops being a grid of discounted cards

Everything else in the shop — Chests, the six category tabs, Emotes, Collection,
the filters, the search, the preview rail — is untouched. This is Featured only.

`ECON.dailyFeaturedDeals()` already picked the day's eight items and their
discounts, identically for every player until the next UTC day. What the client
did with that was lay all eight out as equal `.shop-item` cards ranked **purely
by discount percentage** — which let a 40%-off Common outrank a 20%-off Ultra. A
storefront sorting itself by the least interesting fact about its own stock.

### The composition

One dominant billing card, a support column of three, a back shelf of four.
Three genuinely different card *shapes* rather than one card at three scales —
a tall billing card, a horizontal support card, a small shelf tile — which is
what makes the page read as an edited spread at a glance, and also what lets
three support cards stand exactly as tall as the hero beside them.

Billing is ranked by **tier first, discount second**. Tier is not plain rarity:
an Ultra-Chest legendary is a far rarer thing to be offered than a legendary you
could already buy with gold, so the ladder runs
`common → uncommon → rare → epic → legendary → prestige → ultra`, the same
ranking `rarityAtmosphereFor()` already used for the backdrop.

Rarity is carried by the card's *light*, not by a coloured label bolted onto a
grey box: `--rar` is the item's tier colour and every accent reads from it.
Escalation is attached to the tier — an extra ring at legendary, a live
gradient rim at prestige, a slow aurora at ultra. Common and Uncommon get
nothing beyond the base card, on purpose: if every tier glows, no tier does.

Every card answers the same seven questions: what it is, how rare, where else
you could get it, what it cost, what it costs now, how much that saves in gold,
and whether you already own it. The layout measures itself with an
`inline-size` container query rather than viewport width, because `#shopGrid`
sits beside a 360px sticky rail on wide screens and a media query would flip at
the wrong moment.

Search, filters and sort are hidden on Featured. They belong to the catalog
tabs; filtering a curated shelf of eight is a control with nothing to do.

### The sealed crate

One of the eight starts hidden every rotation, behind a wrapped SpellBomb crate
with a golden ribbon cross and light already straining at the seams. Which one
is derived from the UTC day number through the same seeded xorshift the server
uses to pick the shelf itself, so it is the same crate hiding the same reward
for every player, and refreshing cannot reroll it.

The pick is drawn **first, from the unsorted list**, so concealment is
independent of quality — the crate is as likely to be hiding a Common as an
Ultra. Across 60 consecutive rotations the hidden pick spans several rarities;
that is asserted, because the excitement has to come from not knowing rather
than from the shelf quietly rigging a good result.

Two things are spoilers, and both are handled. The sealed markup carries no
trace of what is inside — not the id, not the name, not the rarity, not the
discount, and its accessible name is an invitation rather than an announcement.
And **position** is a spoiler too: while sealed the crate sits in a fixed slot
regardless of what it holds, because a crate whose placement announced its tier
would be readable from across the room.

Once open, the reward takes the billing its rarity actually earns, like every
other card, carrying a "today's hidden deal" tab wherever it lands. If it
outranks the current hero the storefront re-forms around it on the spot — which
only ever happens when there is genuinely something to celebrate, so the layout
never moves for nothing. The slot geometry is identical sealed or open, so the
page does not change shape.

The reveal is five beats: **shake** → **crack** (light through the seams) →
**burst** (the rarity's colour floods in, with particles, and light rays from
legendary up) → the cosmetic → and only *then* the discount badge, as a second
payoff. Legendary and above announce their own rarity mid-burst.

Spectacle scales in four steps, not seven — the player has to be able to *feel*
the difference, and seven barely distinguishable tiers of fanfare is the same as
one:

| tier | treatment | to reward | total |
|---|---|---|---|
| common, uncommon | quick playful pop | 540ms | 960ms |
| rare, epic | stronger glow, particles | 810ms | 1400ms |
| legendary | golden reveal, light rays | 1120ms | 1830ms |
| prestige, ultra | cinematic, rarity announcement | 1460ms | 2260ms |

Time-to-reward is the number that decides whether this is exciting or tedious,
and it tops out at 1.46s; the rest is dwell time the player spends reading what
they got. Under `prefers-reduced-motion` the crate opens straight to the reward
with its discount already on it — the payoff is the information, not the
animation.

Revealed stays revealed for the rotation, keyed to the rotation itself, so
tomorrow's crate is sealed again without anything having to clear yesterday's
flag.

### The rotation timer

The banner is the reason to come back tomorrow, so it is a real object on the
page rather than a grey caption: hours and minutes normally, switching to
minutes-and-seconds inside the last hour, where a ticking clock is the
difference between "later" and "now". It ticks every second but only paints
while the Featured tab is actually on screen.

### Skeleton

The loading skeleton mirrors the storefront's real composition — one billing
card, a support column of three, a back shelf — rather than a uniform grid, and
renders the banner in full with only the countdown's digits missing. Two things
were making real content land ~14px off its skeleton's footprint: the toolbar
was up during the skeleton and gone afterwards, and the skeleton's card heights
were a second set of numbers that had already drifted a `cqi` from the real
ones. Both fixed at the source — the skeleton hides the toolbar too, and its
shimmer boxes read the same `--stage-h` the real stage does.

## Test-suite corrections

`test/prizes.test.js` asserted that every prize entrance animation is opted out
of reduced motion by slicing the stylesheet from `lastIndexOf("@media(prefers-
reduced-motion:reduce)")` — the *last* such block, run to end of file. That
silently assumed the prize rules were the last thing in `style.css` that opts
out of motion, so appending anything after them broke the assertion for a reason
that had nothing to do with prizes. It now collects every reduced-motion block
in the file with braces matched, which is the question it meant to ask.

`test/shop-qa.mjs`'s Featured assertions were rewritten against the storefront's
markup; its catalog-tab assertions are unchanged.

New: `test/board-fit.test.mjs` (`npm run test:board`) and
`test/featured-qa.mjs` (`npm run test:featured`).

# SpellBomb V11.2 — the arena stops floating in the middle of the screen

_Shipped 2026-08-15. Player-facing notes live in the Updates section of the
About page (`public/js/patch-notes.js` + `public/js/patch-art.js`). This file
stays the long engineering version._

The gameplay screen was built and tuned for a phone, then never revisited for
a monitor: `#screen-game{max-width:1120px}` and `.arena{height:clamp(330px,
52vw,470px)}` meant the board looked identical — a small panel with a lot of
black around it — on a 1366px laptop and a 2560px ultrawide. Measured before
this change, the arena used roughly 51% of the viewport's width and left over
half its height empty on a 2560×1440 display.

Separately, a real bug report: a player card's rendered size depended on
whether the player had an equipped title or a bot tag. Both traced to the same
root cause once found, which is why they're one change.

## The card that wasn't the same size as its neighbours

`.pc-title` and `.pc-bot` were `:empty{display:none}` — deliberately, per the
comment removed in this change: "a human card keeps exactly the height it
always had." That was true for a SINGLE card in isolation and false for the
room: a plain player (neither row populated) rendered measurably shorter than
a titled one (title row populated) or a bot (bot-tag row populated), and since
`.pcard` is centred on its own box via `transform:translate(-50%,-50%)`, a
different height also meant a different vertical anchor — the shorter card's
visual centre sat lower than a taller neighbour's. Measured directly: a plain
player's card rendered 87.7px tall against 103–104px for a titled or bot card,
at the same viewport width.

`.pcard` now has a fixed `height` (not `min-height`) laid out as a 4-row CSS
Grid — avatar / name / a bot-tag-or-title row shared between the two (mutually
exclusive in practice: a bot never carries a prize title) / hearts — with
every row's track a fixed size, populated or not. A bot, a titled player, and
a plain player now render pixel-identical outer boxes; verified directly by a
new Playwright scene (`test/arena-layout.test.mjs`, "card sizing") that
measures all three side by side, including with an artificially long forced
title, at all four of the suite's viewport widths.

### Two Grid pitfalls this actually ran into, not just avoided in theory

**A grid item's own `min-height` doesn't protect an `auto`-sized TRACK.** The
first fix attempt set `grid-template-rows: ... auto auto auto` and gave `.nm`
an explicit `min-height`. It didn't work: `overflow:hidden` (needed for the
name's ellipsis) makes the CSS Grid spec's "automatic minimum size" resolve to
zero for that item, and that's a property of the auto-sized TRACK, which an
item's own `min-height` doesn't override — the item's min-height constrains
the item, not what the track is willing to shrink to. Under space pressure
(five rows fighting the avatar's fixed track for whatever height was left),
the algorithm took the whole deficit out of the one row it was allowed to
zero, and the player's name rendered at `height:0` — present in the DOM,
fully opaque, visible in the accessibility tree, invisible on screen.
Confirmed on a real render: `grid-template-rows` reported `"56px 0px 20px
20px"` — followed by a full-page screenshot of a genuinely nameless card.
Fixed by making every row track an explicit fixed length instead of `auto` —
`grid-template-rows: var(--pcard-avatar) var(--pcard-row) var(--pcard-row)
var(--pcard-row)` — which isn't subject to the automatic-minimum-size clause
at all, since it never depends on content sizing in the first place.

**Two items sharing a `grid-row` without a matching `grid-column` isn't the
same as two items sharing a cell.** Giving `.pc-bot` and `.pc-title` the same
`grid-row: 3` (intending them to overlay, since only one is ever populated for
a real player) without ALSO pinning `grid-column: 1` made the auto-placement
algorithm treat the second one as conflicting with the first — and rather than
overlapping them, it invented a second implicit column for whichever placed
second. That stray column then pulled every auto-placed item into a
two-column layout: avatar and name, both left as `grid-row/column: auto`,
ended up side by side in row 1 instead of stacked in rows 1 and 2. Confirmed
directly: `getComputedStyle(card).gridTemplateColumns` reported two columns
(`"48.6875px 43.3125px"`) where none had been declared. Fixed by giving every
row — avatar, name, the shared bot/title row, hearts — an explicit
`grid-row` AND `grid-column`, so nothing is left to auto-placement's
discretion.

Both of these were caught by literally looking at the rendered page rather
than trusting `getComputedStyle` numbers in isolation — several rounds of this
investigation reasoned from computed-style output that turned out to be
consistent with a real bug (`0px` track) and, separately, consistent with a
correct-but-misread number (a `.current` card's `transform:scale(1.09)` makes
`getBoundingClientRect()` report a bigger box than a sibling's — expected, not
a regression, and indistinguishable from one without a screenshot to check
against).

## Positioning: `transform`, not `left`/`top`

`arrangeArena()` (game.js) used to write `card.style.left`/`card.style.top` as
absolute pixel coordinates, with `.pcard{transition:left .45s, top .45s}`
animating a reseat. Both are layout properties — animating them forces a
layout pass on every one of sixty animated frames, for every card on screen,
for the full .45s of every pass, seat-shuffle, or window resize.

`.pcard`'s own `left`/`top` are now the constant `50%`/`50%` at every seat.
`arrangeArena()` writes two CSS custom properties instead — `--px`/`--py`, the
seat's offset from the arena's centre — and `.pcard`'s `transform` composes
them: `translate(calc(-50% + var(--px,0px)), calc(-50% + var(--py,0px)))
scale(var(--pcard-scale,1))`. `--pcard-scale` folds in what used to be a
literal `scale(1.09)`/`scale(.98)` written directly into `.current`'s and
`:not(.current)`'s `transform`, so a single formula on the base rule handles
both the seat and the current-turn glow without either state needing to
restate the translate math. The three keyframes that animate a card mid-pass
or mid-explosion (`cardPassIn`, `cardPassOut`, `cardExplodeShake`) had to be
updated too — they hardcoded `translate(-50%,-50%)`, which without the
`--px`/`--py` term would have snapped a mid-animation card to the arena's dead
centre for the animation's duration instead of animating around its actual
seat.

One dependent fix: the `transitionend` listener that re-measures the pass
arrow once a reseat settles was filtering on `e.propertyName==="left"||"top"`.
Updated to `"transform"` — the property that now actually transitions — or
the arrow would never re-measure after a seat change again.

## The board itself: sized off the viewport, not a guess

`--board-w: min(92vw, 2100px)` and `--board-h: clamp(420px, calc(100vh -
340px), 900px)` replace the old fixed clamp caps. The height formula
deliberately isn't a flat `vh` percentage — that was tried first (`78vh`) and
overflowed a 768px-tall laptop window, pushing the answer input below the
fold, which is the one element on this screen that must never require a
scroll to reach. Subtracting a fixed estimate of the surrounding chrome
(header, turn zone, input row, Latest Moments) from `100vh` instead means the
board's height adapts to what's actually left over on any given window,
verified by measuring `answerInput`'s bottom edge against the viewport at
five representative window sizes down to 720px tall.

`--pcard-w`/`--pcard-h`/`--pcard-avatar`/`--pcard-row` all moved from a bare
`Nvw` middle term to `calc(px + vw)`. A bare `8.6vw` puts the clamp's FLOOR in
effect for every viewport under ~1300px wide — including a 320px phone, where
a 112px-floor card is close to half the arena's own placement radius and
leaves `topExclusionHalfAngle()` (the function that keeps cards clear of the
centered typing preview) no room to work with; the angle degenerates to 90°
and cards start intruding on the corridor. `calc(px + vw)` fits two real
points — a phone-sized card and a desktop-sized one — instead of one, so the
floor only binds at genuinely tiny viewports and the space between is an
actual slope. Regressed and re-fixed twice while tuning this: `test:arena`
(`test/arena-layout.test.mjs`) caught it both times, at 16 and then 7
failures, before landing at 0 across all four viewport widths × nine player
counts.

## Spacing

A `--sp-1` through `--sp-8` scale (4/8/12/16/24/32px) added to `:root`. The
gameplay screen's paddings and margins — the board's outer padding, the turn
zone, the answer row, the repeat row, the ghost bar, the volume control — now
draw from it instead of each carrying its own one-off px value. The two gaps
that separate the arena from the input panel and the input panel from Latest
Moments are both `--sp-6` on purpose: they're the same kind of gap (between
major sections of the screen) and are now the literal same size rather than
two nearby-but-different numbers (14px vs 18px, previously).

## Tests

`test/arena-layout.test.mjs` gained two new sections, both driving the real
served client (not a re-implementation):

- **Card sizing** — a titled player, a plain player, and a bot, at all four
  viewport widths. Asserts identical outer width/height across all three, a
  non-zero name-row height (the auto-track-collapse regression), avatar
  strictly above name rather than beside it (the implicit-second-column
  regression), and no self-overflow with a long forced title.
- **Positioning architecture** — asserts `arrangeArena()` writes no inline
  `left`/`top` on a card, writes `--px`/`--py` instead, and that
  `transitionProperty` includes `transform` and excludes `left`/`top`.

Full sweep: `npm test` (unit/integration), `npm run test:arena` (169
assertions, 0 failures — up from the existing 117 corridor/overlap checks),
`npm run test:mobile` (174), `npm run test:shop` (213), `npm run test:timer`
(24, unaffected — confirms the Everyone Spells countdown work from V11.1
survived this pass untouched), all green.

## Explicitly out of scope

No changes to the arena's radial player-placement formula for counts other
than the size tokens it reads (still handles 1–10 players, unchanged
algorithm), the answer input's own behaviour, the difficulty system, audio, or
game rules. The visual identity — dark purple background, neon borders, pink
bomb, green progress bar, gold current-turn glow — is unchanged; this was a
layout and sizing pass.


# SpellBomb V11.1 — the Everyone Spells countdown, and the letter count becomes a choice

_Shipped 2026-08-14. Player-facing notes live in the Updates section of the
About page (`public/js/patch-notes.js` + `public/js/patch-art.js`). This file
stays the long engineering version._

Two changes that happen to touch the same three metres of screen: the timer bar
under the bomb, which in Everyone Spells did not move, and the letter count
above the answer box, which nobody had asked for and nobody could switch off.

## The timer that didn't count

Passed Bomb paints its bar from `fuse` broadcasts — the server sends a `frac`
several times a second and the client renders it. Everyone Spells has no fuse
broadcasts at all: one shared word, one shared deadline, one resolve. So it
draws its own bar, and it drew a bar that sat at 100% for the whole round.

Four separate faults, any one of which was enough on its own.

### 1. Two clocks, never reconciled (the actual freeze)

    const left = deadline - Date.now();
    const total = window._turnTimeMs || 8000;
    setTimerFill(Math.max(0, Math.min(1, left/total)));

`deadline` is `now() + totalMs` computed **on the server**. `Date.now()` is the
**browser's** clock. Those are different clocks, and consumer devices are
routinely minutes away from NTP — a laptop resumed from sleep, a phone that
crossed a timezone, a VM whose clock drifted while suspended.

If the browser is slow by more than the round is long, `left` exceeds `total`
for every frame of the round, `Math.min(1, …)` returns `1` every time, and the
bar renders full until the bomb lands. That is the reported bug exactly: *a bar
that never visibly decreases*. Fast by the same margin gives `left < 0` and a
bar pinned empty from the first frame.

Nothing local can fix this, because the client has no way to know the offset.
The server now sends what time it thinks it is, alongside the deadline it just
computed:

    io.to(room.code).emit("typing_open", { deadline, everyone: true, now: now() });

and the client turns that into a standing offset:

    function noteServerNow(t){
      const n = Number(t);
      if (Number.isFinite(n) && n > 0) SERVER_CLOCK_SKEW = n - Date.now();
    }
    function serverNow(){ return Date.now() + SERVER_CLOCK_SKEW; }

One subtraction, at the only moment both timestamps are in the same message.
Network latency folds into the skew as a fraction of a second, which does not
matter to a bar that is 400px wide and an 8-second round.

`now` is added to **every** `typing_open`, including the Passed Bomb ones that
don't currently need it. A payload that differs by mode is a payload that grows
a mode-specific bug later.

### 2. No initial render

The old `startEsTimer()` scheduled a frame and painted nothing. Between
`typing_open` and the first `requestAnimationFrame` callback, the bar showed
whatever the previous round had left in it — and for the specific case of a
round opening while the game screen was still being switched to, that first
frame did nothing either (see below), so "whatever was there before" was the
entire round's rendering.

`startEsTimer()` now calls `setTimerFill(esRemainingRatio())` synchronously
before it schedules anything.

### 3. Parking on `CURRENT_SCREEN`, re-armed from one place only

    if(!(deadline && isEveryoneTurn && CURRENT_SCREEN==="game")) return;   // parked

The loop treated "not on the game screen" as "this round is over" and stopped.
Its only re-arm was `onScreenShown("game")`. So the countdown depended on the
ordering between `es_round_start`, `typing_open`, `deadline` being assigned and
`showScreen("game")` having already run — and any ordering that put a frame
between the round opening and the arena becoming active stranded it for the
rest of the round, with no path back.

The loop now stays alive for the round and skips only the **paint** while the
arena is off screen:

    function esTimerTick(){
      esTimerRaf = null;
      if(!(esDeadlineAt > 0 && isEveryoneTurn)) return;   // the round is over
      if(CURRENT_SCREEN === "game") setTimerFill(esRemainingRatio());
      esTimerRaf = requestAnimationFrame(esTimerTick);
    }

The condition it parks on is now the round's own liveness and nothing else, so
no ordering between the four events can strand it. This does **not** reintroduce
the always-on rAF that V10.8 removed: it is bounded by the round, and the round
ends within seconds.

### 4. Nothing ever cancelled the frame

`typing_close` cleared `deadline` and let the loop notice on its next tick. That
works only as long as every guard is reset in the right order by every path, and
the frame stayed queued in the meantime. `stopEsTimer()` now calls
`cancelAnimationFrame` outright, and is called from `typing_close`, from
`es_round_start` (a new round is a new clock), and from both room-teardown paths
(`kicked`, `leaveRoomForDaily`).

### Reset and resync

`es_round_start` now does two things it didn't: `stopEsTimer(); setTimerFill(1)`
so the gap before `typing_open` shows a fresh round rather than the burnt-out
end of the previous one, and it sets `window._turnTimeMs` **itself**.

That last one closed a real ordering hazard. `_turnTimeMs` was assigned by a
*second* `es_round_start` listener registered ~380 lines further down the file.
Both fired, in registration order, so it happened to work — but the value is
read by the `typing_open` that follows, and "the handler that sets it is the
second of two listeners for the same event" is one reorder away from sizing a
bar against the previous round's duration. There is now exactly one
`es_round_start` handler, and a test asserts there is exactly one.

`startEsTimer(opts)` takes the deadline and duration explicitly, and derives the
fraction from them rather than assuming a round starts at 100%:

    esTotalMs = total > 0 ? total : Math.max(1000, esDeadlineAt - serverNow());

A resync mid-round (deadline close, `turnTime` still the full round length) draws
a part-spent bar. Called with no arguments — which is what `onScreenShown` does
— it repaints from state it already holds and cannot restart the clock.

The `|| 8000` fallback is gone. A round whose duration never arrived is now
measured from what is left of it, which is at worst a bar that starts part-full;
the old constant drew the wrong *slope* for every round that wasn't 8 seconds.

### The reconnect had no Everyone Spells resync at all

`joinSpectator` caught a spectator up on a live `room.es` — word, hint, deadline.
`resumeSeat`, the path an actual player takes when their connection drops and
recovers, only ever resynced `room.turn`. A player who dropped mid-round came
back to an arena with no word, no countdown and no way to answer, and lost the
round. `resumeSeat` now sends the same four events, with the round's **original**
deadline.

It sends a fifth that the spectator path does not need. `es_round_start` resets
the client to "not sent", and a reconnecting player's answer is still on the
server — `room.es.answers` is re-keyed to the new socket id a few lines above.
Leaving it at that would tell them to retype an answer the server is already
holding, and an Everyone Spells answer is overwritable right up to the
deadline, so a retype under time pressure is a real way to lose a round you had
already won. If they have one stored, it is re-announced with the same
`es_locked` the room gets when anyone locks in — no new event, no client
special case, and the answer still never crosses the wire.

`test/server.integration.js` drives the whole thing through the real server:
answer, disconnect, rejoin, and assert the seat is held, the round reopens on
its original deadline, `open.deadline - open.now` is by then less than a full
round, the word is resent, and the stored answer both survives the re-key and
is announced back.

## Word Length Helper

`7 letters` on the hint line, and the strip of empty letter tiles above the
answer box, are the same assist wearing two hats — you can count the boxes. Both
were unconditional.

    window.WORD_LENGTH_HELPER = localStorage.getItem("spellbomb_word_length_helper") === "on";

Off unless the string is exactly `"on"`, so every existing player gets the
unassisted game and opts back in from Settings → Word Length Helper.

Three read sites, one flag:

    renderWordHint()    the `${length} letters` chip, and `wordSlots`, which is
                        what the tile strip is drawn from — so gating the count
                        gates the tiles through the value they share.
    renderAnswerEcho()  returns empty immediately. Hiding the text and keeping
                        the boxes would have hidden nothing.
    startDailyWord()    the Daily's `· 7 letters ·` segment.

**The round state is not part of the helper.** `✏️ not sent`, `✅ answer in`,
`2/3 answered` describe what the game is doing, not what the answer is, and they
are the only feedback Everyone Spells has — `.turn-status` is `display:none` in
the turn zone, so `#wordHint` is the one line a player actually reads. Dropping
the count out of `bits` and letting `join(" · ")` close up leaves
`✅ answer in · 2/3 answered` rather than a line with a hole in it.

It is **client-side and personal**. The server has no knowledge of it, it is not
in `settings-schema.js`, and a host cannot set it for the room — same rule the
"see the word" accessibility mode follows. A test asserts the server source
never mentions the key.

## Tests

`test/everyone-spells.test.js` went from 12 to 48 assertions. It previously
asserted the slot/letter-count helper *existed*; those tests now run with the
helper explicitly on, and a new section asserts its absence with it off.

The default is not restated in the test — it is regex'd out of `game.js` and
evaluated against a real `localStorage`, so "OFF by default" can only pass if the
shipped line really says so. `"on"` → on; `"off"`, `""`, `"true"` and a missing
key → off.

The countdown gets a harness with a clock the test owns (`Date.now` replaced)
and a hand-pumped `requestAnimationFrame` queue, so "a frame happened" is an
instruction rather than a race. It drives the **real** extracted `setTimerFill`,
`esTimerTick`, `startEsTimer`, `stopEsTimer`, `serverNow` and `esRemainingRatio`
against real DOM nodes under their shipped ids. It covers: a bar that moves on
every 16ms frame; a full round ending empty; ±5 minutes of clock skew in both
directions; a server that sends no `now` at all; the arena off screen; a
reconnect at 25%; `stopEsTimer` cancelling rather than expiring; the mobile ring
winding with the bar; and a fuse value surviving untouched after the mode flips,
which is the one way this loop could damage Passed Bomb.

`test/es-timer-qa.mjs` (`npm run test:timer`) is the outside view: it boots
`server.js` for real, plays an actual round in a browser, and samples the
shipped bar at three clock offsets. It samples **one round**, bounded by the
bar going back up (the next round resetting it) or ceasing to change
(`typing_close` freezing the last frame), rather than a fixed number of ticks —
a round is as long as its word is hard, so a fixed window either stops
three-quarters of the way down a long one or runs into the next one and reads
its reset as the countdown jumping backwards.

`test/mobile-qa.mjs` section 17 ("the answer is never printed on screen")
asserted the length hint was still shown, as a check that the section had not
gone so far as to blank the hint line. That assertion is inverted rather than
dropped: a default player is now told no length at all — strictly less leakage
than the section guards against — and turning the helper on brings back the
length and only the length.


# SpellBomb V11.0 — a published privacy position, and a delete button behind it

_Shipped 2026-08-08. Player-facing notes live in the Updates section of the
About page (`public/js/patch-notes.js` + `public/js/patch-art.js`). This file
stays the long engineering version._

The game already had an unusually clean data position — no accounts, no
passwords, no cookies, no analytics vendor, no ad network — and nowhere that
said so. This publishes it, and adds the one thing that turns a privacy claim
into a privacy right: a working delete button.

It also fixes a connection-cap bug that would have capped the whole server at
40 concurrent players on the first real deploy.

## The two documents

`public/privacy.html` and `public/terms.html`, served on clean URLs by
`server.js` (`/privacy` and `/terms`, with the `.html` spellings mapping to the
same files) and listed in `sitemap.xml`.

They are **entirely self-contained**: no stylesheet, no script, no web font, no
remote image, no iframe. A policy page has to render for a portal reviewer or a
regulator on a dead connection, it must never be the thing that leaks a request
to a third party, and it must not break when the game's CSS is refactored. A
test asserts every `href`/`src` on both pages is same-origin or `mailto:`.

Both are linked from About and from the new data card in Settings.

### Cache policy needed a special case

`cachePolicy()` gave `no-cache` to `/` and anything ending `.html`, and a
day-long `max-age` to everything else. The canonical policy URLs are
extensionless, so they landed in the catch-all — meaning a corrected policy
would stay stale for 24 hours on the exact URL printed on every portal listing.
Both paths are now named explicitly in the `no-cache` branch.

## Erasure

`forgetProfile(pid)` in `server.js`, reached by the `delete_my_data` socket
event, reached by Settings → Your data → Delete everything.

**The handler takes no arguments.** That is the whole security design: it can
only ever delete the profile the socket already announced as its own via
`profile_hello`. A handler with a `pid` parameter would let any client erase
any account whose id it could guess, and the id space is the only thing
standing between a player and their inventory.

Three stores had to be dealt with, and they do not behave alike:

    profiles           deleted outright, memory AND backend. flushProfiles()
                       only writes profiles still in the Map, so dropping the
                       key alone would leave the Postgres row behind forever —
                       hence an explicit DELETE.

    reward_snapshots   ANONYMISED, not deleted. Frozen boards are written
                       ON CONFLICT DO NOTHING because a reward paid for last
                       Sunday must not change afterwards. So the row keeps its
                       rank and score and loses its profileId, name and avatar.
                       Deleting the row would renumber a closed board and
                       change what OTHER players were already paid. The scrub
                       needs its own UPDATE precisely because the normal write
                       path refuses to overwrite.

    localStorage       every `spellbomb_*` key, client-side, AFTER the server
                       confirms. Includes `spellbomb_profile_backup`, which
                       exists to resurrect a profile after a server wipe and
                       would otherwise undo the whole deletion on the next page
                       load. Clearing it before the confirmation would orphan
                       the profile by throwing away the only id that reaches it.

Two `window.confirm`s, because it is irreversible and there is no export, no
grace period and no support inbox that can put it back.

## The 40-player ceiling

`clientIp()` reads `socket.handshake.address` unless `TRUST_PROXY` is set, and
`render.yaml` never set it. Behind a load balancer that address is the
*balancer* for every player alive, so `MAX_SOCKETS_PER_IP = 40` stopped being a
per-player cap and became a server-wide ceiling — player 41 got
`socket.disconnect(true)` with no message and no log line.

`app.set("trust proxy", 1)` at the top of the file does **not** cover this; it
fixes Express's `req.ip`, and the socket path deliberately has its own flag
because only the operator knows whether something is actually in front of the
process. The fix is one line of `render.yaml` plus the README row explaining
when to set it and when not to (LAN play wants it off — there the raw socket
address is the honest one).

## test/privacy.test.js

17 checks in three groups, and the second group is the point of the file:

  1. The pages exist, are reachable, agree on their last-updated date, publish
     a contact address, and make no outbound request.

  2. **The claims are true of the code.** No `res.cookie`, no socket.io cookie
     config, no `document.cookie`. None of a list of thirteen analytics and ad
     vendors anywhere in the client. No script from another origin. Quick
     responses are a fixed server-side list and no socket handler accepts
     free-text player messages. No payment integration. No log line or SQL
     statement writes an IP.

  3. Erasure erases — driven against the real `server.js` through the same stub
     harness the integration suite uses, proving the profile leaves memory and
     disk, that reusing the id afterwards yields a zeroed profile, and that a
     frozen board keeps its ranks while losing the deleted player's identity.

A policy is a promise, and an untested promise is a press release. If a future
change makes one of these claims false, this file fails and the document gets
corrected in the same commit as the behaviour.

One thing the test caught while being written: the first draft named its test
player "Rich", which is a `NAME_EASTER_EGGS` key worth 25,000 gold on sight —
so a correctly-deleted profile came back holding 25,000 gold and looked like a
deletion failure. The test now says so in a comment.

# SpellBomb V10.9 — the shop restock

_Shipped 2026-08-07. Player-facing notes live in the Updates section of the
About page (`public/js/patch-notes.js` + `public/js/patch-art.js`). This file
stays the long engineering version._

The shop held 78 cosmetics, of which the cheapest thing worth wearing cost
2,500 gold. This adds 176 more — 60 bombs, 72 arrows, 44 card backgrounds —
weighted hard toward the tiers a two-day-old account can actually reach.

## The registry is ADDITIVE

This is the load-bearing constraint of the whole change. Every cosmetic that
already shipped keeps its hand-written row in `lib/economy.js` and its
hand-written art in `public/css/style.css`, and none of it is touched. The new
assets live in three data tables under `public/js/`:

    cosmetics-bombs.js        60 rows
    cosmetics-arrows.js       72 rows
    cosmetics-backgrounds.js  44 rows
    cosmetics.js              the engine that reads them

`lib/economy.js` spreads `registryOf(type)` onto the end of each catalog; the
client spreads `COS.bombKeys()` onto the end of each whitelist. A test pins
all 42 pre-existing ids and asserts the registry claims none of their ids or
keys, because a row that reused one would silently shadow it.

They live under `public/js/` for the same reason `avatars.js` does: the server
needs rarity/pool/weight, the browser needs the art, and the client has no
bundler, so the only way to have one copy is a file that is both a CommonJS
module and a classic `<script>`.

## The stylesheet is generated, and so is the reduced-motion block

Every `.bombskin-*`, `.mini-bomb.bs-*`, `.pcbg-*` and `.arrowskin-*` rule the
new assets need is built from their art specs by `buildStylesheet()` and
injected once — using exactly the selectors and the element contract the
hand-written rules already use, so the two halves cannot collide.

The point is not brevity. **The reduced-motion opt-out is generated from the
same list that generated the animations**, so "every animated cosmetic has a
still fallback" is structural rather than a review checklist. The same trick
covers readability: the generator measures each background's own base
luminance and lays a scrim over anything pale enough to swallow a white player
name, so a future light background cannot forget one.

Bomb art is four fields — a base colour, a cap, a fuse, an optional pattern —
and the engine derives the highlight, the bounce light, the rim shade and the
edge. Every stop is a **percentage**, so one rule paints a 44px shop swatch and
a 146px arena bomb with no second breakpoint and no stretched pixel.

## Arrows got silhouettes without touching the fan

The arena draws one `<path>`, one `<line>` and one `<circle>` per target,
cloned across the Everyone-Spells fan, with tuned tip/tail clearances and one
shared radial gradient. All of that is untouched.

A registry skin changes exactly one thing: the outline drawn between the
endpoints `updatePassArrow` already computed. `geomFor()` returns `null` for
the classic arrow and the six original skins, and that null is what routes them
down the original code path, byte for byte.

Silhouettes are authored in **local space** (`t` along the arrow, `s` across)
and mapped into the arena at the end, which is how twenty shapes — chevron,
double chevron, curve, pixel staircase, wand, rocket, sword, bolt, feather,
dragon, crystal — exist without twenty copies of the vector maths. Accents
(wings, crowns, fins, a crossguard, horns, fletching) are folded into the body
path rather than shipped as extra elements, because extra elements would have
meant rewriting the fan's slot management.

Gradient skins ship their own `<radialGradient>` into the same `<defs>`;
`syncArrowGradients()` copies the live centre, radius and pushed-out first stop
onto them each frame, so a gradient arrow fades tail→tip correctly for every
arrow in the fan without knowing where any of them are.

Shop previews call the same `buildArrowPaths()`, so a preview cannot flatter
the real thing. They carry their own gradient def with an **inline** fill —
a presentation attribute loses to the generated stylesheet rule, which points
at the arena's copy and would leave a preview unpainted. There is now a test
that walks every preview and fails on a fill that does not resolve inside its
own SVG.

## Lower tiers worth claiming

Plain colours are flagged `basic` and priced at 900 gold, under the 2,500
common tier — roughly one match. They also carry double loot weight, and
`pickCosmetic` is weighted rather than uniform, so basics hold >40% of Bronze's
common weight and an early chest tends to hand out something wearable.

Fourteen themed sets run *across* bombs, arrows and backgrounds; a test
enforces that every set spans at least two categories. `collectionSets()`
reports per-set progress and excludes the untracked pools, so `feat` and
`secret` items still cannot make anyone's collection look unfinished.

## Tests

* `test/cosmetic-registry.test.js` (new) — registry integrity, the additive
  promise, generated-CSS completeness, reduced-motion coverage, the readability
  scrim, loot weights, and the arrow path builder including "an accent must
  arrive inside the body path".
* `test/cosmetic-art.test.js` — its three-way parity checks now read the
  generated stylesheet alongside `style.css`, and assert the client's key lists
  still spread the registry.
* `test/cosmetic-visual.mjs` (new, `npm run test:cosmetics`) — renders all 176
  at desktop and phone widths, asserts every swatch paints, that no cosmetic
  fetches a bitmap, that reduced motion stills everything, that every arrow
  fill resolves inside its own SVG, and that a pre-existing arrow is never
  reshaped.

---

# SpellBomb V10.8 — the page scrolls again, and stops doing invisible work

_Shipped 2026-08-07. Player-facing notes live in the Updates section of the
About page (`public/js/patch-notes.js` + `public/js/patch-art.js`). This file
stays the long engineering version._

## `html{height:100%}` had frozen the scroll limit of the whole app

Reported as "opening old update patches, you are unable to scroll down". The
About page is where it bites hardest, but it was never an About bug.

`html,body{height:100%}` pins the ROOT element's box to the viewport. Lenis —
the smooth scroller that owns the wheel on desktop — watches
`document.documentElement` with a `ResizeObserver` to know how far the page can
scroll. A pinned box never resizes, so that observer never fired after boot and
Lenis's scroll limit stayed frozen at whatever the FIRST screen needed: the
home screen, about 70px past the fold. Every long page in the game — About, the
Shop, the leaderboard — stopped dead at 71px under a wheel. Opening an older
update made it unmissable, because that is the case where the page grows while
you are standing on it, under a scroller that had stopped listening.

The declaration is gone. Nothing needed it: `min-height:100dvh` on body and
`.screen` already provide the full-height layout, and the keyboard frame is
`position:fixed` with its own explicit height. Verified across every screen at
phone and desktop width, plus the keyboard-open game frame, which is the layout
most exposed to a body-height change.

Pinned by `test/mobile-qa.mjs` §23, which drives a REAL wheel on a desktop
viewport — the only place Lenis takes the scroll over, since `syncTouch` is off
and touch scrolling never reproduced it. Reverting the CSS fails it at exactly
`71/1587` and `71/3162`.

## Hidden lobby panels were being rebuilt several times a second

`room_update` arrives continuously for the whole length of a match. Every one
of them rebuilt the lobby player list (a full `innerHTML` parse with an inline
avatar SVG per player), the host settings panel (`innerHTML` plus a fresh click
listener on every button), the preset row and the spectator row — into
`#screen-lobby`, which is `display:none` for the entire game.

Extracted to `paintLobby(state)`, which paints when the lobby is the visible
screen and otherwise marks itself dirty and paints once on the way in. It draws
from `ROOM`, which is always current, so a deferred paint cannot show stale
values, and the kick handler is delegated on `#lobbyList` itself so it survives
any number of re-renders. Measured: 25 in-game updates now produce 0 lobby
paints, down from 25 list rebuilds and 25 settings rebuilds. Pinned by
`test/mobile-qa.mjs` §24, including the round trip back into a fully correct
lobby.

## The Everyone Spells clock stopped waking up for nothing

It was an unconditional `requestAnimationFrame` started at page load and never
stopped: sixty wakeups a second for the whole session — on the home screen, in
the Shop, while reading About — each one running a full-document
`.screen.active` query to check whether an Everyone Spells round happened to be
live. It now parks itself the moment its condition stops holding and is
re-armed by `typing_open` and by returning to the game screen, the same way the
arena's own motion loop already worked. The screen test reads `CURRENT_SCREEN`
instead of querying the DOM — same answer, and it can no longer throw when no
screen is active, which `querySelector(...).id` would have.

## Also

- `FXE.screenChange` still animated `:scope > .patch-list > .patch`, a selector
  that stopped matching when the update log moved inside About's
  `.updates-block`. The entrance had been silently doing nothing there; it now
  targets the block.

---

# SpellBomb V10.7 — Everyone Spells becomes playable

_Shipped 2026-08-06 21:40 UTC. Player-facing notes live on the in-game
**Updates** section (`public/js/patch-notes.js` + `public/js/patch-art.js`),
which now sits at the foot of the About page rather than on a page of its own.
This file stays the long engineering version._

## The turn zone had no visible text at all

The root cause behind most of "Everyone Spells is extremely bugged". The turn
zone's `.turn-name` and `.turn-status` are `display:none !important` (style.css,
the party-UI layer) — a deliberate decluttering, since the arena's own badges
carry who-has-the-bomb. But every piece of feedback the mode wrote went into
`.turn-status`: "type it and hit GO", "answer saved", "waiting on them". None of
it had been reaching a player for as long as that rule has existed. Pressing GO
in Everyone Spells changed nothing on screen anywhere, which is indistinguishable
from a broken button.

`#wordHint` is now the turn zone's single status line — it was already visible,
already styled, already carrying the letter count — and it gained
`role="status" aria-live="polite"`. `renderWordHint` remembers its last
arguments so the Everyone Spells round state can be re-appended without the
letter count being lost, and prints `7 letters · ✅ answer in · 2/3 answered`.
`.turn-status` is still written for the day someone un-hides it.

## Your own answer, on screen

New `#answerEcho` above the answer row: one tile per letter of the word, filled
left to right, with a dashed caret on the slot the next letter lands in and a
red tile for anything typed past the word's length. Words longer than 13 letters
fall back to plain large text instead of wrapping into a wall of boxes on a
phone. It is a mirror of the player's own `#answerInput` and reveals nothing
that was not already in that browser. Repainted from `updateAnswerUI` and the
input handler, so it cannot drift from the box it mirrors.

This is a mobile problem first: the input is one line of ~1rem centred text with
the soft keyboard parked directly under it, and in Everyone Spells it was also
what other players' previews landed on top of.

## Remote previews wait their turn

`showTypingPreview` now holds an incoming preview while `midAnswer()` is true —
the local player has unsent text in a live, typeable box — and `flushHeldPreview`
releases it on submit, on an emptied box, or on turn close. In Passed Bomb the
box is readOnly unless it is your turn, so this only ever engages for the person
actually spelling. Previews no longer overwrite `.turn-status` in Everyone
Spells, where that line carries the local player's own round state.

## Everyone Spells: masked previews, lock-in, letter count, re-listen

- **`typing_preview` (server)** branches on `turnStyle`. Everyone Spells
  broadcasts `{text:"", length, masked:true}` — a length and no letters. The
  room can feel the race; nobody can read a spelling off a bubble, submit, and
  retype, which would end the mode. Passed Bomb is unchanged (the holder's
  letters are already public there).
- **`es_locked`** is emitted from `esSubmit` with `{playerId, name, answered,
  of}`. The room learns *that* an answer is in, never what it was. Drives the
  ✅ on the player card (a real `.pc-lock` element — `.pcard::after` is blanked
  globally) and the `answered/of` counter.
- **`word_hint`** is emitted on `startEveryoneRound` and on spectator resync.
  The mode had sent no letter count at all: one spoken word, eight seconds, and
  nothing on screen. Passed Bomb has published the length since forever.
- **`request_repeat`** works in Everyone Spells. The word was spoken once, to
  the whole room, with no replay — one cough, one late-loading voice, one phone
  still unlocking audio, and the round was unplayable. The replay is private to
  the socket that asked, so it costs the rest of the table nothing and gives
  nothing away: everyone was read the same word at the same moment.
- **GO confirms.** `submitAnswer` sets the locked state optimistically (the
  `es_locked` round trip confirms a moment later with the room's count),
  flashes the input, and plays a cue. Editing after locking in drops back to
  "not sent" so a tick never sits over a changed answer. GO on an empty box
  toasts instead of silently doing nothing.
- **Bots type too.** `scheduleBotEsAnswers` now streams `botTypingFrames`
  through the same masked shape humans get. A room of bots used to sit
  perfectly still until the reveal, which is exactly the "nobody else is here"
  feeling the previews exist to fix — and since the frames are masked, a bot
  still cannot hand a human the spelling.
- Between rounds, the re-listen button, the letter count and the status line
  are all cleared rather than left claiming a closed round is live.

## Google UK English Male is what Automatic means

`pickEnglishVoice` was `getVoices().find(default) || find(en)` — whatever the OS
handed back first, which is why the same word was crisp on one machine and a fax
machine on the next. It now resolves a named preference ladder, headed by
**Google UK English Male** (present on Chrome), then a short fallback list, then
the old behaviour. Matching is by `name`, not `voiceURI`: the URI for the same
Google voice differs per platform while the name is stable. An explicit pick in
Settings still wins over all of it; this only decides what Automatic means. The
Settings hint and the "Automatic" option label both name the voice actually in
use, so a device without it says so rather than silently sounding different.

## 21 seconds on the results screen

`LOBBY_RETURN_MS = 21000` (was a bare `15000` inside `gameOver`), sent to the
client on `game_over` as `lobbyReturnMs`. The visible countdown reads the
server's number instead of keeping its own copy in step by hand, so it cannot
promise a different amount of time than the room is going to give you. Fifteen
seconds was not enough to read the standings, the placement art, the chest that
just dropped and the share button before the room pulled everyone away.

## Updates moved into About, with MS Paint drawings

`#screen-updates` and its nav entry are gone; the patch list renders at the foot
of `#screen-about`. The newest update is a full card with its drawing; every
older one is a `<details>` row — version, title, date — so arriving there is
reading one update rather than forty.

New `public/js/patch-art.js`: hand-authored SVG, one drawing per version, drawn
the way things get drawn in MS Paint. `shape-rendering="crispEdges"` (no
anti-aliasing — the staircase diagonal is the most Paint thing about Paint),
square line caps and joins, flat bucket fills from the default 16-colour
palette, and no external anything. A version with no entry falls back to a
generic drawing, so a patch note can never break for want of art; a test asserts
every shipped version has its own.

---

# SpellBomb V10.6 — the last mile

_Shipped 2026-08-06 17:45 UTC. From this release on, every update is also
written down for players on the in-game **Updates** page
(`public/js/patch-notes.js`) — this file stays the long engineering version._

## A boom passes the bomb clockwise too

V10.5 claimed "the bomb only ever goes clockwise" and it was nearly true: a
correct spell moved it one seat, and a disconnected holder was skipped in seat
order. But an EXPLOSION — a miss or a burnt fuse — still drew the next holder
at random out of the survivors (`rand(others)` in `explodeBomb`). So the one
moment the whole table is watching, the round reset right after a boom, was the
one moment the bomb's path meant nothing. It also occasionally handed the bomb
straight back to the player it had just blown up, which the old code excluded
by hand precisely because it reads as the game picking on you.

It now walks `nextAlive` from the seat that exploded, exactly like every other
pass: skip the eliminated, prefer a connected player, land on the person whose
turn it was going to be. Excluding the exploder is no longer a special case —
clockwise gives it for free, and only returns them when they are genuinely the
last one standing, by which point the match is already over. Seats are the
`room.players` order, which is the order the arena draws them in, so the path
on screen is the path the server walks. The feed line changed with it: "the
bomb passes to X" rather than "lands on X", because it is a pass now.

Pinned by a new integration test with three human sockets (two players cannot
tell "clockwise" from "anyone but the exploder").

## Pick the voice that reads the words

Settings has a **Word voice** list built from `speechSynthesis.getVoices()` —
every voice the player's own device has installed, grouped by language with
their own language first, because a flat list of sixty entries is not a choice.
The pick is stored as a `voiceURI` and re-resolved against the live list on
every `speak()`, which matters more than it sounds: Chrome returns an empty
list on first call and fires `voiceschanged` later (the picker repaints on it),
an OS language pack can add voices mid-session, and an uninstalled one can take
a chosen voice away. That last case falls back to Automatic silently and keeps
the stored pick, so reinstalling the voice restores the choice. The setting is
per-device on purpose — it lives in `localStorage`, because a `voiceURI` means
nothing on a device that does not have that voice. Automatic behaves exactly as before: an English voice, or a
Spanish one in a Spanish-pack room. `PRONOUNCE_OVERRIDES` now keys off the
voice actually about to speak rather than off "did we pick the Spanish voice",
so a player who deliberately chooses a Spanish voice gets real pronunciation
instead of respelled English.

## The Profile stopped explaining itself

Every prize row under Equipped carried a sentence under its heading restating
what the swatch already showed — "a word under your name" beneath the title
swatch, which IS the word; "the colour of the burning wick" beneath a drawn,
lit fuse. Gone, along with `PRIZE_SLOT_META.blurb`, the `g.hint` branch in the
equip renderer, and the `.equip-group h3 small` rule. The labels stay.

## About reads like a person wrote it

Four dense paragraphs of feature list, each with the same copy-pasted inline
style attribute, became a page with a lead line, two headings, and sentences
about what a game actually feels like. It opens on the pitch — "Spell the word.
Pass the bomb. One player hosts a room, friends join from any device with a
4-letter code, and the server keeps every bomb, heart, and fuse in sync" — and
closes with the credit it should always have had: **Made by: Cvree**.

## Updates: patch notes, in the game

A new page in the menu. Entries live in `public/js/patch-notes.js`, newest
first, each with a UTC timestamp carrying a real time that the page prints back
in the reader's own timezone. `test/ui.test.js` fails the build if an entry has
no parseable time or if the list falls out of order. V10.5 is recorded there
too, timestamped from its commit, so the list does not begin mid-story.

# SpellBomb V10.5 — the final overhaul

## The arrow tells the truth again

**Everyone Spells aims at everybody.** That mode has no holder — one word goes
to the whole room and everyone races it — but the arrow kept pointing at
whoever happened to hold the bomb last, which is a lie about whose turn it is.
The arena now fans an arrow to every living player at once. Arrows are pooled
(`ARROW_SLOTS`) so a turn change never allocates DOM, they all carry the same
`.pass-arrow-*` classes so every arrow skin in the shop styles the whole fan
with no new CSS, and the gradient became RADIAL — centred on the bomb, ending
at the furthest tip — which colours every arrow correctly from one definition.
Along a radial arrow, "distance from the bomb" and "distance along the arrow"
are the same thing, so the single-arrow case looks exactly as it always did.

**The seat under the bomb gets a real arrow.** It used to collapse to a ~20px
stub (or invert entirely) because the bomb's clearance plus the card's
clearance was larger than the distance between them — worst in the moment that
matters most, "is it me?". Two changes: the tip now clears the card's REAL EDGE
along the ray rather than a fixed radius from its centre (a fixed radius lands
the arrowhead on the avatar of a card below the bomb), and the TAIL sinks
toward the bomb to buy the length back. The arrow is painted above the bomb
art, so a tail inside it reads as the arrow being fired out of the bomb. The
head and shaft keep high width floors, so a short arrow is stubby and bold
rather than a hairline.

**And it no longer freezes mid-slide.** Cards slide to their seats over .45s;
an arrow measured during that points at where a card was. The fixed 120ms/460ms
re-measures were a guess. There is now a delegated `transitionend` listener on
the card container — one listener for any room size — and updatePassArrow
refuses to draw against a card still sitting at the arena's centre.

## The bomb only ever goes clockwise

Passed Bomb was already strictly clockwise, with one exception: if the intended
holder had disconnected, `startTurn` picked a random present player. That is
indistinguishable from a bug to everyone watching. It now walks `nextAlive`
from the absent seat, landing on exactly the person whose turn it would have
been anyway.

## FAKEOUT is gone

It stalled the turn for 1.4s behind a fake "the bomb has chosen a sacrifice"
line before the word was ever spoken — a dead fuse and a frozen screen. Every
chaos event left is a rule change you can play against, not a pause.

## Chaos events default OFF

A first-time lobby meets the plain game — a word, a fuse, a pass — before the
rules start changing under it. The Classic preset matches the room default now,
so "Classic" and "what a fresh room already is" can't disagree.

## The host can change the difficulty mid-match

Tap the 🎯 pill in the header and the four levels fan out sideways under it.
Horizontal on purpose: the levels are one ordered ladder, and a row reads as a
ladder in a way a stacked menu does not.

GATED ON CHAOS EVENTS BEING ON, deliberately. With chaos off the difficulty
ladder is a promise — it only ever climbs, and it climbs because of how the
room is playing. Turning chaos on is the room agreeing that the rules may move
under it, so that switch (and only that switch) turns the readout into a
control. `DIFF.setTier` is the one sanctioned override in a module built to be
monotonic, and it rewrites the whole ladder state into something coherent for
the chosen tier — progress resets, mastery is parked inside that tier's band so
the automatic ladder doesn't instantly re-level past the host's choice, and the
depth floor is recomputed, which is what actually changes the words. The
match's high-water records are left alone: history does not get edited. The
server re-checks host, running, and chaos before touching anything.

## The BOT badge fits

It rode inside the card's name row — one ellipsised, nowrap, ~100px row — so
any bot named longer than about seven characters had its badge sliced in half
("BO") or lost entirely, and it ate the name's space on the way out. It has its
own row now, like the earned title does, and the name gets the whole row back.

## Chests: one at a time, and the count is honest

Opening is a ceremony — the charge, the lid, the reveal — and firing five off a
store card turned it into a spreadsheet. Every chest surface except the vault
now opens exactly ONE, with "N in vault" under the button as context rather
than a second action. Batch opening still lives in the vault behind the "chests
waiting" pill, where "empty my whole vault" is the thing you came to do.

The vault's own label used to read a number off the total while each row capped
its batch separately, so a vault past the cap advertised a number the run would
never reach. It states what "open everything" will actually get through.

**A batch now looks like a batch.** Opening four chests used to be visually
identical to opening one. There is a tier-coloured ×N counting down beside the
title and a bar that fills a segment per chest — both hidden entirely for a
single chest.

## A legendary you can only get by being unlucky

**Diminishing Returns**, a legendary card background, unlocks at 50 duplicates
converted to gold. It is the one thing a wall of duplicates never paid out: a
reason to have seen them.

It introduces a `feat` pool in the economy — earned by a play milestone, no
price, in no chest, and (like `secret`) kept OUT of collection completion so a
player who hasn't hit the milestone isn't shown a collection they can't buy
their way out of. The counter starts at zero for existing profiles: there is no
historical record to reconstruct, and inventing one would either hand the
background out free or hide it behind a number nobody can see move. The grant
is idempotent twice over (ledger claim + ownership check) because the checker
re-runs on every single chest opening, and a client-supplied backup cannot
assert it.

The art is three moving layers of pure CSS: a vault field with the gold piled
at the bottom, fixed vertical streaks on non-multiple periods lit by a warm
band washing down them, and one hard specular pass. Static streaks plus moving
light reads as falling far better than moving streaks do.

## One press, one sound

The shop tabs played the climbing `tabSwitch` flick AND the generic UI click
sample AND a noise burst, all at the same instant. The click now stands aside
for anything that plays its own cue, and the noise burst is gone: the two-note
scale step is the whole idea. The leaderboard tabs fire the same climb.

**Opening the Leaderboard is a fanfare now**, not eight copies of the same row
blip 60ms apart. Three rising brass steps over a low swell, resolving on a wide
major chord. Only the podium gets a row cue, spaced far enough apart to read as
three arrivals.

**You can hear other people typing.** The preview already showed you WHAT they
were typing; the sound is what makes it feel like someone on the other end
hammering keys. Much quieter and duller than your own tick, so it sits under
the fuse rather than on top of it, and it only fires on a real length change.

## Smaller things

- The wordmark at the top of the menu is a button, and it goes home. Your seat
  is not given up — the "Return to game" chip follows you onto the home screen.
- **Escape closes the item/chest details drawer.** The document-level Escape
  handler deliberately steps aside for that panel, but nothing was listening on
  the other side, so Escape did nothing and ✕ was the only way out.
- **The profile stops restarting its own animations.** Half the equip swatches
  are live art — the animated backgrounds run keyframe loops — and renderProfile
  reassigned `innerHTML` on every profile update, which is to say on every tap
  in there. That destroyed and recreated every node, restarting every animation
  from frame zero, so tapping ANY swatch made the whole wall jump back to the
  start together. The structure is rebuilt only when the structure actually
  changed; a selection change just moves the `.on` class.
- "Add Derpy Bot" → **"Add Durpee Bot"** (and the bot's own label with it).
- The **Sweaty** preset is now **Sweat**.
- The shop's 🛍️ handbag is a 🛒 cart — legible at header size.

# SpellBomb V10.4 — the fuse reconnects, nameplates go, goals arrive

## The fuse was not attached to the bomb

The wick rotated around an arbitrary point in its own box, which left its left
end floating 19px above the cap — measured, not guessed. It now pivots around
the wick's ROOT: `.fuse-line` sits at left:18px with its centre 33px down, so a
transform-origin of `18px 33px` holds that point still while the -24deg
rotation swings the rest away, and `bottom` only has to place that one point
3px inside the cap. Verified at every width where the linear fuse is visible;
below 720px the game uses the ring instead and the linear fuse is hidden, which
is why this was a desktop-only bug.

## Nameplates are gone

The whole slot, not just the items: 19 catalog entries, the type in
PRIZE_TYPES / PRIZE_CATEGORY / PRIZE_DEFAULT, the broadcast slot, the render
path in prizeNameHtml, the equip row, the swatch branch, the five plate
animations and their keyframes, and every test that pinned them. Twelve
achievements granted one; three kept another cosmetic and simply lost the
plate, and the nine whose ONLY reward was a nameplate now pay a chest scaled to
their rarity instead — the payout is redistributed, not deleted. Four ladder
tiers lost their plate the same way.

Profiles saved before this carry a dead `nameplates` array and an equipped
`nameplate` key; ensurePrizeState drops both on read, so the migration happens
once per profile with no migration pass and no stale key on broadcasts.

## Daily and weekly goals

Three of each, rotating. They live in Reward Drops, in that screen's existing
Daily and Weekly tabs, above the board for the same period — what you can still
do this period, then where you stand in it. The Daily Challenge screen shows
the challenge and nothing else.

Three of each, rotating. Daily pays 300-500 gold or a Bronze Chest; weekly pays
up to 3,000 gold, a Silver Chest, or gold plus a Bronze.

Progress cannot read a lifetime counter directly, so each period stores a
BASELINE of the relevant stats the first time it is seen and progress is
`current - baseline`. The rollover is an id comparison, not a cron: when the
period id moves, the baseline is retaken. Only monotonic counters are allowed —
a goal on `bestStreak` or `accuracyPct` would be meaningless under subtraction,
and GOAL_STATS pins the permitted set.

Which three appear is derived by hashing the period id (FNV-1a seeding an
xorshift shuffle), so the server, a test and the client all compute the same
answer from the id alone and nothing has to be stored.

A finished goal MINTS INTO THE EXISTING REWARD LEDGER under
`goal:<id>:<scope>:<periodId>:<profileId>`. That deterministic id is what makes
it one-time, so — exactly like achievements — the checker runs on every profile
read, can never pay twice, and a goal finished offline is waiting on return.
Goals pay gold and chests only; cosmetics stay tied to placing, achieving or
opening.

## The chest card is clickable, and says what it holds

The card's art and empty space did nothing; only the small "View contents"
button worked. The whole card now opens the details via a delegated click that
ignores anything landing on a control — deliberately not `role="button"` on the
card, because the card already contains buttons and a button inside a button is
invalid and confuses assistive tech. Mouse users get the whole surface,
keyboard and screen-reader users keep the real button.

Chest copy is now factual. "A beat-up crate with sparks leaking out of the
seams" said nothing a player could act on; "The entry chest. Common and
uncommon items, with a small chance of rare" says what the thing is and what it
pays. Same for the other four, and for the twelve set blurbs, which now state
how the set is earned instead of describing its mood.

## Tests

The goal path is proven end to end through the real socket handler: stats are
pushed past each live goal's target, the grant appears with gold or chests and
never a cosmetic, and three further reads mint nothing more. Full suite green:
npm test (18 suites), mobile QA 161, shop QA 211.

---

# SpellBomb V10.3 — 50 earned-only cosmetics, and a profile with no Save button

## The bomb loses its face

The bomb carried an emoji that swapped 😐→😬→😱→🤯 as the fuse burned. The
fuse ring, the `--danger` tint and the panic shake were already saying the
same thing, louder and without a second symbolic channel competing with the
word the player is trying to spell. The face is gone — markup, both drivers,
and its four responsive rules.

## The profile saves itself

Equipping already persisted on tap; the name did not, and one Save button was
enough to make the whole screen feel like it had unsaved state. It does not
now. Typing is debounced so a pause writes once instead of once per keystroke,
blur and Enter flush the pending write, and an empty name is never saved —
that would erase an identity rather than change it. Equip taps paint the new
selection immediately instead of waiting for the server echo, so a tap reads
as instant on a slow connection, and a small live-region hint confirms each
save rather than asking the player to trust it.

Verified rather than assumed: a probe drove the real client, clicked an avatar,
reloaded, and checked what came back. Avatar equips already persisted before
this change — the name was the only real gap, and it now survives a reload with
no Save step.

## Fifty cosmetics you cannot buy

Thirty titles, ten nameplates and ten badges, in two pools:

  chest  32 items, rolled when a chest is opened
  feat   18 items, named by a new achievement

Six new sets group them — The Vault, Arcade Row, Tempest, The Archive, Gremlin
Tier and Apex — so a finished set reads as one look rather than five unrelated
colours. Nameplates reuse the five whitelisted plate animations, so nothing
here needs a new render path or a new asset.

Fourteen new achievements carry the eighteen `feat` items. They sit deliberately
above the existing ceilings — 150 WPM, 25,000 correct words, 5,000 matches — so
each is a number a committed player passes eventually and a casual one never
sees, which is what makes the prize attached to it worth wearing.

## Why the chest prizes are not in the chest pools

The obvious implementation is to add these to `CHESTS[*].pools`. That list
feeds lib/economy.js, whose cosmetics are priced, converted to gold as
duplicates, and counted towards collection completion. A prize must be none of
those things, so the roll happens separately in server.js after the ordinary
chest result, and lib/economy.js still knows nothing about the prize catalog.
That separation is the property that stops a prize ever appearing with a price
on it — which is also why there is no prize tab in the shop.

A duplicate is impossible by construction rather than by luck: the pool is
filtered to what the profile does not already own, so once a player has them
all the slot goes quiet instead of showing a prize they are already wearing.
Drop rates run 2% (Bronze) to 20% (Ultra), and no chest can pay above its own
rarity ceiling.

## Tests

`npm test` covers it end to end: the integration harness opens real chests
through the real socket handler and asserts the prize is banked in the prize
inventory, is never a shop item, and never repeats for a fully-collected
player. Catalog tests pin that no chest prize is priced, in a shop chest pool,
or in the shop catalog, and that the set of achievement prizes without an
achievement has not changed — `fu_void` and `bo_eclipse` are pre-existing
orphans, unreachable before this work and still unreachable after it.

Full suite green: npm test (18 suites), mobile QA 163, shop QA 211.

---

# SpellBomb V10.2 — cache correctness, HTTPS/CSP hardening, SEO surface

Two of the "what's left" items from the final-steps plan, done together
because they overlap: the caching fix and the security pass. The third
(Discord) is unblocked by what's here but not attempted.

## Caching: this was a correctness bug, not a performance tweak

Every asset was served by one line — `express.static(public, { maxAge: "1h" })`
— which meant `index.html` and `game.js` were both cached for an hour with no
fingerprinting and no revalidation until that window expired. For up to an hour
after a deploy, a returning player ran the **old client against the new
server**. That is a protocol-mismatch window, not a stale-looking button.

The fix is the standard two-bucket split, with **no build step**:

- `index.html` is `no-cache`. It is small, and it is the file that names
  everything else.
- Its `/js` and `/css` references are stamped `?v=<10-char sha1 of every file
  in those two directories>`, computed at boot. A stamped URL is
  `max-age=31536000, immutable` — cached forever, and the URL changes exactly
  when the bytes do.
- The same file requested *without* a stamp gets `max-age=300`: it is
  deploy-coupled, so nothing guarantees a hand-typed URL is current.
- Media that does not change between deploys (`/audio` — 9.2 MB of it —
  `/fonts`, `/vendor`) is cached for a month instead of costing a revalidation
  round-trip per file per hour. Art that might change (`/icons`, `/img`,
  `/assets`) gets a day, because it is unstamped: `avatars.js` fetches the
  sprite by a URL the server never rewrites, so a swapped avatar has to be
  able to land.
- `/healthz` and `/api/*` are `no-store` — they are live gauges.

`express.static` is now mounted with `cacheControl: false` so it cannot
overwrite the policy, which is set in one middleware that can see the query
string (serve-static's own `setHeaders` hook never sees it). Storage-layer
caching needed nothing: profiles were already an in-memory `Map` with
debounced, dirty-only writes.

## Security: HTTPS, HSTS, and a CSP that Discord can actually live with

- **`FORCE_HTTPS=1`** (opt-in) 308-redirects plain http and sends
  `Strict-Transport-Security` on secure requests. Opt-in on purpose: the
  README's headline setup is LAN play over plain `http://<your-ip>:3000`, and
  defaulting this on would break the living-room case the game exists for.
  `/healthz` is exempt from the redirect — a platform health check may arrive
  over plain http internally, and a redirect there reads as an unhealthy
  service. HSTS is only ever sent over an already-secure connection, so a LAN
  dev box can never pin its hostname to https in a developer's browser. The
  redirect target prefers `SITE_URL`'s host over the request's own `Host`
  header: `Host` is client-controllable, so a naive https redirect is an open
  redirector that will bounce a player to any hostname an attacker supplies.
- **`app.set("trust proxy", 1)`** so `req.protocol`/`req.secure` honour
  Render's `X-Forwarded-Proto` — exactly one hop, not a client-supplied chain.
  Nothing security-critical reads `req.ip`; the per-IP socket cap parses the
  socket handshake itself and is untouched.
- **`X-Frame-Options: SAMEORIGIN` is replaced by CSP `frame-ancestors`.** This
  is the change that unblocks a Discord Activity: an Activity *is* this client
  inside Discord's iframe, and the old header blocked it outright. XFO has no
  syntax for "this origin plus discord.com", and shipping both headers would
  be contradictory. Overridable with `FRAME_ANCESTORS`. Deliberately a
  `frame-ancestors`-only policy — a full `script-src`/`style-src` needs an
  audit of the page's inline styles and the WebGL vendor libs first, and a
  wrong CSP fails silently in a player's browser.
- **Dependabot** (`.github/dependabot.yml`, npm + pinned Actions, weekly,
  patch/minor grouped) and **`npm audit --audit-level=high`** in CI. Not
  `--audit-level=low`: a low-severity advisory in a transitive devDependency
  should not block a gameplay fix. GitHub secret scanning is a repo setting,
  not a file — it is called out in the README as the one item that cannot live
  in the tree.

## SEO surface

`robots.txt` and `sitemap.xml` are generated, not committed, so the sitemap's
absolute URL is whatever host actually served it — Render, a custom domain or
localhost, with no hardcoded hostname to forget. `SITE_URL` overrides it when
the canonical host differs.

Setting `SITE_URL` also absolute-ises `og:image`/`twitter:image` and adds
`rel=canonical`. They were relative, and most link unfurlers — Discord's
included — will not resolve a relative social image, so the card rendered
blank. Left untouched when `SITE_URL` is unset: guessing the host from a
request would bake whatever hostname the first visitor used into the page.

## Tests

`npm test` is **500 assertions** (was 474), all green, plus
`npm run test:mobile` (98). The static-serving suite grew from 52 to 78 checks:
the stamp is present on every `/js` and `/css` reference and stable across
requests; a stamped URL is immutable for a year while the same file unstamped
is not; `/` is never cached; media and art land in their intended buckets;
`/healthz` is `no-store`; `robots.txt` and `sitemap.xml` point at the serving
host; `frame-ancestors` allows self and Discord while `X-Frame-Options` is
*absent*; no HSTS on plain http; and a new `FORCE_HTTPS` instance proves the
308, the HSTS on a proxied-https request, and the `/healthz` exemption.

The existing "/ serves EXACTLY public/index.html" assertion — the one guarding
against the old stale-nested-copy deploy bug — now strips the stamps and still
demands a byte-for-byte match, so it keeps catching what it was written to
catch.

## Not done here

No service worker: it should come after fingerprinting exists, not before, or
it is a cache that cannot be invalidated. No `schema.org` structured data, no
landing page, no Discord app registration — the CSP is the server-side
prerequisite for the Activity, not the Activity.

---

# SpellBomb V10.1 — the rest of the surfaces, and a QA suite that had stopped running

V10 made the 67 prize cosmetics render. It did not make them render
*everywhere*, and it left the one thing the catalog calls pure metadata —
themed sets — shipped to the client and used by nothing.

## Where a prize now appears that it did not

**The lobby list.** An entrance is described in the catalog as "how your card
arrives in the lobby", and it was playing on the arena card instead. It now
plays on both. That took one change of shape rather than a second copy of five
animations: an arena card is absolutely positioned and rests at
`translate(-50%,-50%)`, a lobby row is a flex child and rests at `0,0`, so the
resting offset became a pair of custom properties the keyframes read. Every
frame is expressed relative to wherever the host element actually sits.

The lobby list is rebuilt with `innerHTML` on **every** room update, several
times a second, so an entrance class written into that markup would restart
the animation on every tick for everyone forever. It is gated on a set of ids
already drawn — an entrance plays exactly once, when the player genuinely
arrives, which is the only thing an entrance means. Leaving a room clears the
set. Verified with a `MutationObserver`: the class is present on the first
render of a row and on none of the five after it.

**The final standings.** Dressed like every other list that prints a name —
and dressed from the `game_over` payload rather than from the live room, which
was a race: the room is re-broadcast *after* `game_over`, so a player who
dropped in between would have lost their own trophy on their own results
screen. The winner's victory flourish now reads from the same payload.

## The trophy case

Prize cosmetics are deliberately outside the collection percentage — you
cannot buy your way to a Champion's crown, so counting them would leave most
players permanently "incomplete". That decision left them with nowhere to be
*seen* except the slots you happened to have filled. You could not find out
what existed, what a set was, or how close you were to one.

The Collection tab now ends with a trophy case: every prize grouped by themed
set, owned pieces showing their real swatch, unwon ones locked and saying how
they are earned ("Leaderboard placement", "Achievement", "Seasonal event"),
and a completed set lighting its border in the set's own accent — the one
visible payoff for finishing one, since completing a set grants nothing else
by design. Nothing in it links to a purchase, and a test asserts that: a
Champion's crown you can buy is not a Champion's crown.

Hidden prizes (MADE OF GLASS, Bomb Skull, The Goat) stay out of the case until
they are owned, the same rule the secret backgrounds follow. Set completion
still counts them, so a hidden piece cannot quietly make a set read finished.

## The test that was passing because it had stopped meaning anything

The V10 assertion "every entrance keyframe ends on the card's resting
transform" was matching **6,790 characters** — the naive
`@keyframes NAME\{[\s\S]*?\n\}` regex ran past the end of its own block
(keyframe bodies end `}}` on the last frame's line, so there is no line
starting with `}`) and on to the reduced-motion rule at the end of the file.
Every assertion built on that string was vacuously true. It is now a
brace-balanced reader with a test *of the reader*, and a mutation check
confirms the assertion fails when the keyframes are actually broken.

## The mobile QA suite had been dead since the previous phase

`npm run test:mobile` crashed at section 21 with
`Cannot read properties of null (reading 'hidden')` and never reached the end.
Sections 21–22 were driving the **original** Reward Drops screen — `drops_data`,
`#dropsEmpty`, `.drop-card`, `#claimTheatre` — all of which the rewards rebuild
removed. This predates V10; the suite has not completed a run since `d62117d`.

Both sections are replaced with what mobile QA uniquely owns and
`test/rewards-qa.mjs` does not: these surfaces at **phone width**. The five-tab
shell, its tablist and roving tabindex at 360px; and the worn cosmetics —
whether a dressed name still fits a 96px player card, whether an equip row
overflows, whether the trophy case scrolls sideways. A nameplate behind a name
is exactly the kind of thing that fits at 1280px and breaks at 360px.

## Tests

`test/prizes.test.js` 30 → **42**: the brace-balanced keyframes reader and its
own guard, both entrance surfaces, entrance gating, standings dressed from the
payload, every name-printing surface named explicitly, and seven trophy-case
assertions including "nothing here offers a way to buy a prize".

Everything green: unit/integration **18 suites**, mobile QA **163**, shop QA
**211**, rewards QA **62**. Verified in a real browser: the trophy case with a
completed set beside a partial one and an untouched one, entrance timing under
a MutationObserver, and the dressed standings.

---

# SpellBomb V10 — the prizes you won become things you wear

The Reward Drops rebuild shipped 67 prize cosmetics. The server granted them,
the ledger recorded them, the Reward Drops page showed the chip, and the
`equip` socket accepted them. **Nothing rendered any of them.** You could win
the Champion's crown, equip it, and look exactly like somebody who had never
played — with every test in the suite still green, because the failure was in
the one place nothing asserted: the gap between owning a cosmetic and wearing
one.

`server.js` even said so in a comment — "rendered by the client" — next to code
that did everything except that. This phase makes the comment true.

## What a prize now does

| Type | Where it renders | Whose it is |
| --- | --- | --- |
| `title` | under the name — player cards, leaderboard, profile | the wearer's |
| `nameplate` | the plate behind the name, same three surfaces | the wearer's |
| `badge` | beside the name, same three surfaces | the wearer's |
| `fuse` | the burning wick and the spark | the **holder's** |
| `trail` | the pass arrow's gradient, flow and ping | the **holder's** |
| `boom` | the full-screen explosion flash | the **exploding player's** |
| `victory` | glyph rain over the trophy | the **winner's** |
| `entrance` | how your card arrives in the lobby | the wearer's |
| `announcer` | the variant and pitch of the game's calls | **yours, locally** |

Ownership of a cosmetic is a design decision, not a default. A bomb skin is
deliberately viewer-local (you never see anyone else's). A fuse and a trail are
the **holder's**, because the bomb is in their hands and the arrow points at
them. A boom belongs to whoever just exploded. A victory belongs to the winner
and plays on *everyone's* screen — a trophy only its owner can see is a trophy
in a locked room. The announcer is the one prize nobody else can hear, so it is
the one prize that is never broadcast.

## Art is data, never markup

Every catalog entry carries a small token — `{color}`, `{from,to,anim}`,
`{glyph}`, `{a,b,c}`, `{variant,pitch}` — and the client turns it into a CSS
custom property, a class name **from a closed set**, or escaped text. There is
no per-item CSS: 67 prizes would be 67 rules that drift the moment somebody
adds a 68th, so the stylesheet names only the five nameplate animations and the
five entrances, and everything else arrives as a variable.

Colours land in a style attribute, so they go through `pzColor()` first —
literal hex or `rgb()`/`rgba()` of plain numbers, anything else falls back.
A test feeds it `url(javascript:…)`, `red;background:url(x)`, `var(--x)` and
`expression(…)` and asserts each comes back as the fallback, then asserts that
every render path that writes a catalog colour actually calls it. Glyphs are
`escapeHtml`'d or set as `textContent`.

## The two rules a cosmetic may never break

**It may not hide information.** The fuse ring keeps its green→amber→red ramp
under every fuse prize — it is the only readout of how much time is left, and a
cosmetic that could paint it a flat colour would be a cosmetic that makes the
game harder to read. What a fuse prize recolours is the wick and the spark: the
part that is literally burning and carries no information. Panic still
overrides everything. An announcer bends only the calls in `ANNOUNCER_SFX` —
never the tick engine, because a pack that slowed the ticking would be a
gameplay advantage.

**It may not be legible to nobody.** Nameplates are a fixed palette that
includes the brightest golds in the game, so the plate carries its own
darkening scrim and the name a hard shadow. Without both, white text on Laurel
Plate is unreadable — and "only use dark plates" is not an option when the
brightest ones are the rarest prizes.

## Where they show up

The eight visible slots ride on the room snapshot, spread as one block so a
ninth reaches every client without a second edit. `prizeLook()` re-checks each
one against the wearer's own inventory *on the way out*, because that is the
last point a stale slot could become a cosmetic somebody never earned.
Equipping mid-lobby re-syncs immediately (a title that only appeared after your
next join would read as broken).

Player cards keep their keyed-patch discipline: the whole name block is one
diffed string, so the several-times-a-second room update still touches the DOM
only when the rendered result actually changed. The daily leaderboard, which
built its own rows, now carries the same three worn fields as the ranked
boards — one player, one look, on every list that prints their name.

On the profile, prize slots are just more equip groups, through the same socket
event and the same swatch pattern as shop cosmetics. A slot you have won
nothing in is omitted entirely: nine empty rows would turn the Equipped card
into a list of things you do not have. Titles get a wider button than the 52px
square, because a title is a word and "CERTIFIED SPELLER" does not fit in one.

## Tests

`test/prizes.test.js` — 30 assertions across catalog↔client parity, art tokens
↔ CSS, the wire, injection, and readability. Full suite green (18 suites, 505
assertions). Verified in a real browser against a running server: the profile
equip rows, the leaderboard podium, a live three-player bot match (nameplate,
title, badge, gold fuse, comet trail all rendering, zero console errors), and
the victory flourish and boom palette on the results screen.

The thing this phase is a lesson about: the previous phase's tests asserted
that grants were minted, ledgers were idempotent and settlement was
DST-correct — 61 assertions, all passing, over a feature that was invisible.
A test that a cosmetic can be *granted* is not a test that it can be *seen*.

---

# SpellBomb V9.1 — the avatars become profile pictures

V9 gave the game 29 original characters. It did not give them a *photo*. Every
avatar was a transparent character floating on whatever panel happened to be
behind it, which is why they read as stickers rather than as someone's picture:
a face on a dark violet card next to a face on a dark violet card next to a
face on a dark violet card. Kahoot's avatars — and every other product whose
profile pictures feel official — solve this the same way, and it is not the
drawing: **each character owns a colour, and sits on it, cropped by a circle.**

## The colour plate

Every `<symbol>` now opens with a full-bleed colour plate before any character
art (`<use href="#pl-gold"/>`). A plate is three stacked 64×64 rects: the flat
signature colour, a shared spotlight (`#sbPlateGlow`) behind where the head
sits, and a shared top-sheen/bottom-weight (`#sbPlateShade`). The two overlays
are identical on all fourteen plates, so the whole cast is lit the same way and
31 backgrounds still read as one set.

**Plates are a fixed palette, never hand-mixed per character.** That is the
rule a future avatar is most likely to break, so a test enforces it — along
with "every symbol has one", "every plate named is defined", and "no palette
entry is dead weight".

**The plate is a rect, not a disc.** A circle baked into the art would lock
every surface to circles forever and would show its own edge inside a rounded
host. A full-bleed rect lets the *container* decide the silhouette: `.sb-av`'s
`border-radius` crops it to a circle on the picker, a player card, the
leaderboard and the profile hero, and to a rounded tile in the equip row —
with nothing in the sprite needing to know which.

**Colours are assigned for contrast, not variety.** Dark characters get a
bright plate (Bomb Bob on gold, Panic Penguin on cyan); pale ones get a deep
plate (Chaos Bunny on pink, Frost Fuse on red). The one job a plate must never
do is let a character disappear into its own background at 28px.

## The finish

`.sb-av` gets a hairline light rim and an inset bottom shade — the thing that
separates "a coloured disc" from "a profile picture". It is declared on
`.sb-av::after`, **not** as `box-shadow` on `.sb-av` itself: every `.frame-*`
cosmetic sets its glow with `box-shadow: … !important` on exactly that element,
so a rim declared there would look perfect until a player equipped a frame and
then vanish from the profile, the leaderboard and every player card at once.
Pinned by a regression test.

Every `.sb-av--*` size is now a circle (`--lg`/`--xl` were squircles), so the
same character is the same shape on every surface. The picker tile's ring went
from near-white to near-black — with bright plates, a pale ring washed straight
into the art and neighbouring discs bled together. Locked art desaturates less
(`grayscale(.32)`), because the plate is now half of what identifies an avatar
at a glance and a fully greyed shop is 23 identical brown circles.

## The bug this pass caught

The sprite's well-formedness test was a counting proxy — "every `<symbol>` is
closed", "exactly one `<svg>`". It cannot see what actually breaks this file. A
`--` run inside an XML comment (a divider line in a new comment block) makes
`DOMParser("image/svg+xml")` return a `<parsererror>` instead of an `<svg>`,
`ensureSprite()` throws, the `catch` logs a warning nobody reads, and **every
avatar in the app renders as an empty circle** — with the catalog, the registry
and every other assertion in the file still perfectly green. It shipped exactly
that far in this pass before a screenshot of the running app caught it.

The test now parses the sprite with the same `DOMParser` the client uses, so
malformed XML fails the build rather than blanking the game.

## Tests

`test/avatars.test.js` grows 9 assertions (51 total): plate presence and
ordering, palette integrity, full-bleed geometry, the rim's pseudo-element
regression, circular sizing, the tile ring, and the locked-state bounds. Full
suite green (`npm test`, 15 suites). Verified visually against the running
server on the home picker, shop, and profile.

---

# SpellBomb V9 — Custom SVG avatars replace the emoji roster

Every avatar in the game was an emoji character, rendered as **text**, in nine
different places. That meant SpellBomb's most personal cosmetic looked
different on every OS, carried no brand identity whatsoever, and could not be
styled, framed or animated. This phase replaces the whole thing with 29
original SpellBomb characters drawn as one self-hosted SVG sprite.

## The architecture

**One art file.** `public/assets/avatars/spellbomb-avatars.svg` — 37.9 KB raw,
**8.3 KB over the wire** (the existing `compression` middleware gzips it), one
HTTP request, no CDN, no icon package, no per-avatar files, no base64 blobs in
JavaScript. It holds 29 avatar `<symbol>`s plus two system ones (`avatar-unknown`
for an unresolvable id, `avatar-ghosted` for an eliminated player).

**External `<use>` does not work.** The obvious implementation —
`<use href="/assets/…svg#avatar-bomb-bob">` — renders nothing in WebKit, which
means every avatar would be an empty box on every iPhone. The sprite is instead
fetched once and injected into the document (via `DOMParser`, so the response is
treated as data and never as markup to execute), turning every reference into a
same-document one. Same single request, same caching, works everywhere. A
`<link rel="preload">` starts the fetch alongside the stylesheet so the home
picker has art on first paint.

**One registry, two runtimes.** `public/js/avatars.js` is both a CommonJS module
and a classic script. `server.js` and `lib/economy.js` `require()` it; the
browser loads it with a `<script>` tag. Avatar identity (id ⇄ symbol ⇄ name) is
therefore written down exactly once — there is no client copy to drift.
`lib/economy.js` still owns the economy half (rarity, pool, price) and joins the
two by id, throwing at boot if either side names an avatar the other doesn't.

**One renderer, everywhere.** `SBAvatars.avatarMarkup()` / `createAvatarEl()` /
`updateAvatarEl()` back all fourteen surfaces: picker, profile, profile equip
row, lobby list, player cards, shop grid, shop preview rail, item detail,
matching-set icons, chest reward cards, chest loot burst, leaderboard rows,
podium, and bot cards. The rendered element is always the *container*, so every
surface keeps its existing class, size and `.frame-*` cosmetic ring and nothing
had to be re-specified per surface. Player cards patch the `<use href>` in place
rather than rebuilding the node, so the several-times-a-second arena updates
don't churn the DOM.

## Ownership, migration, and what did NOT change

Avatars were persisted as raw emoji in `equipped.avatar` while *ownership* was
already keyed on catalog ids (`av_bee`). The ids are unchanged. Every rarity,
pool and price is unchanged. Chest pools, drop odds, duplicate values,
collection totals (69, exactly as before) and the economy simulator are
therefore all untouched — replacing the artwork is invisible to the economy.

`equipped.avatar` now stores the catalog id. `resolveAvatarId()` migrates a
stored value on load, and is idempotent by construction: a valid id is returned
unchanged, so it can run on every profile load forever. All 35 historical emoji
map deterministically — the 23 catalog ones to the id that profile already
owned, and the 12 free ones to a **starter**, so nobody is ever migrated into an
avatar they can't equip. Migration runs at storage load (both the Postgres and
JSON paths) as well as in `getProfile`, so a profile read by something other
than a socket handler is already migrated before anything serialises it.

Six free **starter** avatars replace the 12 hardcoded free emoji, which used to
be duplicated by hand in both `server.js` and `game.js`. They live in a new
`starter` pool: never in a chest, never purchasable, and excluded from
collection completion so they can't hand every account free percentage.

## Server stays authoritative

`ownsAvatar()` now verifies the id exists in the catalog, is genuinely of type
`avatar` (a frame or bomb id in the avatar slot is refused), and is either a
starter or actually in the profile's owned list. Only the resolved catalog id is
ever persisted — whatever string the client sent is discarded. Sprite symbol
names are deliberately a *separate namespace* from avatar ids, so a client
cannot name sprite internals, a path, a URL or markup.

## Tests

New `test/avatars.test.js` (29 assertions) parses the real sprite and
cross-checks it against the real catalog — a catalog entry naming a missing
symbol now **fails the build** instead of shipping a blank avatar. It also pins
migration determinism and idempotency, hostile-input fallback, and that no
emoji-avatar rendering remains in the shipped UI. 11 new server-integration
assertions drive the live socket handlers for unowned-equip refusal, starter
equippability, forged backups, bot ids and wire serialisation.

Verified with `npm test` (461 assertions), `npm run test:shop` (211),
`npm run test:mobile` (98) and `npm run test:arena` (117).

---

# SpellBomb V8.2 — Featured deals actually unlock exclusives

Follow-up to the Escape-key routing and daily Featured-deals shelf that
shipped just before this. The shelf existed but was scoped to items that
were already directly buyable (`core`/`shop` pool) — a real discount, but
not the thing that makes a rotating "on sale today" shelf interesting: a
chest/daily/ultra-exclusive cosmetic with no purchase path at all becoming
buyable, for gold, while it's featured.

## What changed
`lib/economy.js`'s `dailyFeaturedDeals()` now draws from every pool except
`secret` (name easter-eggs — nobody but their name-matched owner could ever
unlock one, deal or not) and `emote` (not part of the gold economy at all).
An exclusive item has no catalog price to discount, so its "original" price
for the sale is the same rarity-ladder number a direct purchase would use.

Two real client bugs surfaced once exclusives could actually appear on the
shelf, both now covered by browser tests that exercise the exact purchase
flow (grid click + rail click) rather than just checking the tab renders:

- **`tryBuy()`** bailed to the item-detail panel *before* checking for a
  deal whenever the item had no normal price — which is every exclusive,
  always. Clicking Buy on a featured exclusive did nothing but reopen its
  detail card; the purchase was never attempted.
- **`railHtml()`** had no deal awareness at all. Selecting a featured
  exclusive into the preview rail showed "🔒 Unlock by playing" — a locked
  card sitting right next to a grid card offering to sell the same item.

Server-side, `shop_buy`'s buyable-pool gate now yields to a verified deal
(looked up against the server's own memoized shelf, never a client-supplied
price) before refusing a chest/daily/ultra-exclusive purchase; without the
`featured` flag — or with it on an item that isn't genuinely on sale — the
refusal is exactly what it was before any of this existed.

Verified with `npm test` (11 new economy assertions across two rewritten
tests, 1 new server-integration assertion) and `npm run test:shop` (8 new
browser assertions: badge, discounted price, struck original, both purchase
paths emitting the right request, and the balance actually landing where
the discount says it should).

---

# SpellBomb V8.1 — the reward layer

Everything the shop does when it hands you something now has weight behind it:
the chest opens like a chest, the rarest items change the room around them, and
the categories stop moving out from under your finger.

Verified with `npm test` (271 assertions), `npm run test:shop` (203 browser
assertions against the real UI) and `npm run test:mobile` (95). No gameplay,
scoring, timing, odds or difficulty behavior changed.

## Category tabs stay put
Picking a category used to morph the active pill with GSAP Flip, which works by
absolutely positioning the element it morphs. For the length of every tween the
active tab left the flex row, its neighbours slid over to close the gap, and the
pill visibly passed *behind* the tab next to it before landing. The highlight is
now its own element sliding underneath a row of buttons that never move — and
each category plays a two-note flick that steps up the row, so moving right
walks up a scale and moving left walks back down.

## One lid
The chest rig overlaid a rotatable lid cap on the *full* chest artwork, so the
body kept its own painted-on lid: the cap swung open and an identical second lid
stayed behind. `chests.svg` now ships three symbols per tier — the full closed
chest, a **lidless base** with the cavity that the lid was hiding, and the one
real, fully decorated lid with its latch. The lock is split at the seam: the
plate belongs to the body, the hasp swings away with the lid.

## Good loot flies out
Rare-or-better keeps the opened chest on stage with light pouring out of the
cavity, throws the actual reward icons up out of the mouth, and flies every
reward card out of the chest into its place. Epic and above blow the lid clean
off — it tumbles away and does not come back. Quiet rolls keep the short version;
if every open is a spectacle, none of them are.

## The chest sounds like a chest
Five scored moments — riser, seal, lid, reveal, payoff — all built from the
tier's own root note, so a Bronze open and an Ultra open are recognisably the
same ceremony at different stakes. Rarity picks the chord voicing, gold pours
out as a cascade rather than one flat blip, and the sample pack now layers
*under* the synth instead of carrying a twelve-second cinematic by itself.

## Rarity atmospheres that hold
Selecting a legendary used to fire one warm pulse through the fog that drained
before you had finished looking at it. The backdrop now takes on the item's
atmosphere and **stays there** until you deselect. Ultra-exclusive items get
their own signature — an iridescent violet/magenta bloom lit from inside with
cyan, churning at nearly triple the shop's resting speed, unlike anything else
in the game. A colour wash carries the same effect on machines without WebGL,
which also fixed a real bug: the fog mood was only ever updated inside the vanta
branch, so on any machine without WebGL it was stuck at "home" forever.

## The vault
"12 chests waiting" used to jump to the store shelf, where the chests you
already own were scattered across the ones you don't. It now opens a viewer of
exactly what you're holding, openable on the spot, with "Open everything"
chaining richest tier first through the cinematic's own completion hook.

## More shine on epic
Epic carried one hover sweep and otherwise read as a card. It now has a live
aura and a slow travelling sheen; legendary has a brighter one plus a rotating
conic rim on the preview rail; a legendary purchase flashes its atmosphere and
the prestige anchors take confetti.

## Twelve new backgrounds
Backgrounds are the one cosmetic slot with room to say something about the
person wearing it, so these are drawn from real interests rather than five more
gradients: Vitals, Ribeye, Game Jam, Neural Net, Overtime, Contour, XP Bar, Lap
Lane, Trailhead, Talavera, Wireframe and Swatches. Roughly half animate, weighted
toward the rarer tiers, and every one of them stops under reduced motion.

## Copy
"Earned, not sold" and friends are gone — locked items say what they are, an
unlock. The shop subtitle, the chest blurbs, the source labels and the item
flavor lines were rewritten to stop sounding written by a machine.

## One economy fix
A chest slot with a published rarity floor (Ultra's first slot, and any
guaranteed-minimum re-roll) cannot reach beneath it, so it can be forced into a
duplicate while unowned Commons remain. That was always true and indistinguishable
from ordinary bad luck; the reward now records the floor that caused it, and the
duplicate-protection test asserts against the *reachable* band rather than the
whole pool.

---

# SpellBomb V8.0 — chest economy, reward overhaul, shop & collection redesign

Cosmetic progression is now driven by **chests you earn by playing**, not by
grinding a flat coin balance. Placement, bots, the Chad Bot and the Daily all
award chests; chests hold cosmetics and gold with published odds, real
duplicate protection and visible bad-luck protection; and the shop/collection
browser was rebuilt around it. Direct purchases survive as deliberately
expensive prestige options (Disco Bomb 100,000 gold, Golden Bomb 50,000).

Verified with `npm test` (271 assertions), `npm run test:shop` (87 browser
assertions against the real UI) and `npm run test:mobile` (95). No gameplay,
scoring, timing or difficulty behavior changed.

## 1. One file owns the economy — `lib/economy.js` (new)
Chest tables, drop odds, rarity ceilings, direct prices, gold rewards, pity
thresholds, duplicate values, placement/bot/daily rewards, collection
milestones and every anti-farming constant now live in a single pure module.
Every random draw goes through an injectable rng, so the whole economy is
unit-testable and simulatable without sockets, a database or a browser.
`server.js` reads from it; the client is shipped a projection of the *same
objects*, so the odds the shop renders cannot drift from the odds the server
rolls.

## 2. Chests
Five tiers with distinct identities, sources and reward pools: 🥉 Bronze,
🥈 Silver, 🥇 Golden, 📅 Daily, 🌀 Ultra.

- **Placement:** 1st/2nd/3rd in a 3+ human match → Golden/Silver/Bronze.
  A 2-player lobby pays Silver/Bronze instead — a Golden Chest for winning
  heads-up would make "invite one friend and alternate wins" the most
  efficient loop in the game.
- **Bots:** winning pays Bronze; **beating the Chad Bot pays an Ultra Chest**;
  losing to bots pays no chest (gold still flows).
- **Daily:** completing the Daily Challenge (4+ of 7) grants a Daily Chest
  *immediately* — no returning hours later to unlock it. Streak milestones at
  3/7/14/30 days pay an extra chest, and repeat every 30 days.
- **Rarity ceilings** (`maxRarity`) are what keep rarity meaningful: a Bronze
  Chest cannot produce an Epic at any price. The simulator caught the
  alternative — without ceilings, duplicate protection quietly turned every
  slot into a guaranteed new item and a fresh account completed the entire
  collection in ~18 Golden Chests.

## 3. Duplicate, guarantee and pity rules — all stated in the UI
- Unowned items are always preferred; a duplicate is only ever handed out when
  the chest's whole reachable band is already owned, and it always converts to
  gold (300–24,000 by rarity × chest tier).
- Golden Chests guarantee Uncommon-or-better. Ultra Chests guarantee
  Rare-or-better **and** something unowned.
- Bad-luck protection: Epic-or-better guaranteed within 12 Silver/Golden/
  Daily/Ultra chests; a new cosmetic guaranteed within 5 chests of any type.
  A pity-forced Epic is passed as a floor into the picker so it can never be
  silently walked down into a Rare.
- Owning everything pays *more*, not less (`COLLECTION_COMPLETE_BONUS`).

## 4. Server-authoritative, idempotent rewards
- Every match stamps a `matchId` at `start_game`; every payout is keyed on it
  via a per-profile claim ledger, so a reconnect, a retry or a duplicated
  `game_over` can never pay twice (proven by a test that replays a finished
  match four times).
- `chest_open` carries a client nonce: a retried request replays the stored
  result instead of consuming a second chest.
- Openings are **consumed → rolled → applied → saved** before the client is
  told anything, so refreshing or crashing mid-cinematic can neither duplicate
  nor lose a reward. The animation is pure presentation.
- Chest-, Daily- and Ultra-exclusive cosmetics have no purchase path at all;
  a forged `shop_buy` is refused with the real acquisition method.

## 5. Anti-farming (generous, visible, never silent)
Minimum match length (60s), minimum resolved turns (6), minimum turns taken by
the player (2), and daily budgets on bot farming (8 Bronze, 2 Ultra). Budgets
only ever *downgrade the chest* — gold, LP and stats are untouched — and the
result screen says exactly what happened and why.

## 6. New cosmetics + rarity tiers
Five tiers (Common → Legendary), 52 tracked cosmetics. 20 new items added,
including chest-exclusive (Plasma Bomb, Void Ring, Void Arrow, Lava Flow,
Gemhead, Oracle), Daily-exclusive (Solar Crown, Sunbeam Arrow, First Light,
Flamingo, Sunrise) and Ultra/Chad-exclusive (Chad Core, Chad Halo, Chad Arena,
Moai, Trophy). Every legacy item keeps its id, key and emoji.

## 7. Shop & collection redesign
Nine tabs (Featured, Chests, Bombs, Avatars, Frames, Backgrounds, Arrows,
Emotes, Collection) with search, rarity/ownership/source filters behind a
filter button, five sort orders, live previews, a polished detail panel, and a
Collection tab with completion rings by category and rarity, milestone
rewards and upcoming pity guarantees.

**Interaction change:** a card is now a *preview*, never a purchase. Tapping a
card opens its detail panel; only the explicit Buy/Equip button acts. This
removes the old arm-then-confirm model entirely, which is what makes
drag-to-scroll safe — there is no longer any armed state for a stray release
to confirm. Purchases at or above 25,000 gold ask for confirmation and state
the balance you'll be left with.

Every card states its rarity **and** its acquisition source in words, never by
colour alone.

## 8. Chest-opening cinematic
Spam-clickable, hold-to-charge, keyboard-drivable (Space/Enter/Escape/R), with
Skip, Reveal All, multi-open batches, a persisted Quick Open preference,
reduced-motion and muted-audio support, throttled audio so fast clicking never
stacks, and restrained 4px screen shake gated on the existing shake setting.
There is no click quota and no fixed timer — faster input is genuinely faster.
The player can leave at any moment without losing anything.

## 9. Migration (existing players lose nothing)
Direct prices moved from a 60–250 range to 2,500–100,000, so every existing
gold balance is converted **once** by ×40 and the profile is stamped with
`econV` so it can never happen twice. Owned cosmetics, equipped cosmetics, LP,
stats, daily streaks and secret easter-egg unlocks are untouched. Returning
players get a one-time welcome Golden Chest. Pre-economy browser backups are
clamped by the *original* restore cap and then converted, so a stale forged
backup is worth no more than a current one.

## 10. Tests
- `test/economy.test.js` (new, 32): odds/guarantees/pity/ceilings/duplicates.
- `test/server.integration.js` (+23, 64 total): placement chests, Chad Ultra,
  bot budgets, abandonment, idempotent replay, buy/open flows, forged opens.
- `test/shop-qa.mjs` (new, 87): the real shop UI and chest cinematic driven in
  Chromium against the real economy tables.
- `test/client-ui.test.js` rewritten around the new preview-first card model.
- `scripts/economy-sim.js` (new): `npm run sim`.

---

# SpellBomb V7.0 — production-polish pass: content, onboarding, hardening, docs

The largest single pass in the project's history, spanning eight areas end
to end: stale-content cleanup, a much bigger word bank with pronunciation
overrides, a new host-configurable starting difficulty, onboarding, match
presentation, lobby/spectator/rematch polish, branding/PWA/performance, and
production hardening. Every change was verified against the full test suite
(`npm test` + `npm run test:mobile`) before and after. No gameplay, scoring,
timing, or difficulty-curve behavior changed except where explicitly called
out below as a deliberate, requested feature.

## 1. Stale copy, dead code, dependency placement, versioning
- Fixed the About-page and README copy still describing Hot Seat and ghost
  powers as available modes — both were removed in the prior V6.7 refactor.
- Removed two duplicate `room_update` broadcasts: `loseHeart()` and
  `removePlayerNow()` each fired an extra broadcast immediately before
  calling `gameOver()`, which broadcasts its own (later, more complete)
  state — the earlier one was redundant, causing a double client-side
  re-render + double `soundDiff()` pass on every elimination-ending game.
- Removed a dead `room.startedCount` field: set on every game start/end,
  never read anywhere — `grantGameRewards` already recomputes solo/multi
  status fresh from `room.players`.
- Cleaned up obsolete "Hot Seat" comments describing code paths that are
  Passed-Bomb-only now that Hot Seat is unreachable.
- Moved `playwright` from `dependencies` to `devDependencies` — it's a
  test-only tool, never required at runtime.
- `package.json`'s version now tracks this changelog's convention instead
  of a stale, never-updated `1.0.0`.

## 2. Word bank expansion + pronunciation
- Every category in `words.js` grows roughly 1.4–1.9x (from ~1,508 words to
  2,503), spread proportionally across each category's existing obscurity
  shelves so difficulty pacing is unaffected. Every addition was audited
  for: duplicates (within a shelf, across a category's shelves, and against
  the existing pool), category fit, spelling (aspell-verified for real-word
  categories; franchise/proper-noun categories — Overwatch, Pokémon,
  athletes, anime — verified name-by-name), and diversity (no single
  sub-theme dominating a category's additions).
- New `PRONOUNCE_OVERRIDES` table in `game.js` (100 entries): words where a
  US-English TTS voice says something different enough from the real
  pronunciation to risk misleading a listening player — mostly foreign
  loanwords (gyoza, croissant, gnocchi) plus a handful of English words with
  irregular spelling (colonel, sergeant, chartreuse). Only the SPOKEN
  utterance changes; the word compared against the typed answer is always
  the real spelling from `words.js`, completely unaffected.
- The Spanish word category now picks an actual Spanish TTS voice when the
  device has one installed, falling back to the override table otherwise —
  previously every word in every category was always forced through an
  English voice, and Spanish words were the single biggest mispronunciation
  risk in the whole word bank.

## 3. Host-configurable starting difficulty
- New host setting, **Starting Level** (Easy/Medium/Hard/Evil), picks which
  tier the difficulty ladder begins at; Difficulty Growth still paces how
  fast it climbs from there — the existing gradual-progression logic
  (`difficultyProgress`, the mastery gate, `levelUp`) is entirely tier-
  generic and needed no changes. Validated server-side through the same
  shared settings-schema pattern as every other enum setting, shown in the
  lobby settings panel same as any other control.
- This replaces the old implicit "evil growth starts at Medium" special-
  case with an explicit, host-visible control (default Easy matches prior
  default behavior for every other growth setting).
- Round-1 (and Everyone Spells) opening announcements now name the chosen
  starting tier, reinforcing the setting's visibility in play.

## 4. Onboarding
- The sound-unlock gate now speaks an actual sample word when tapped
  instead of only playing a UI chime — the exact moment a new player needs
  to confirm the word voice works, before it matters in a real game.
- New **Test voice** button in Settings re-tests the spoken word anytime
  (useful after changing device volume or voice speed), with a clear toast
  if nothing was heard.
- New **Quick practice vs a bot** button on the home screen collapses
  create-room → add-bot → start-game into one tap for a brand-new solo
  player who just wants to see the game work right now.
- New tiny first-visit tutorial overlay (listen / type / pass-or-boom /
  practice solo), shown once ever, dismissed and remembered via
  localStorage.

## 5. Match openings, results, personal records, unlocks, share cards
- `game_over` gains additive wire fields: `matchDurationMs`, `roundsPlayed`,
  and per-player `correct`/`best` on standings (all already tracked live
  during play — nothing new measured, just surfaced). Powers a new **Match
  stats** card on the results screen (top speller, hottest streak, rounds
  played, match length).
- A new best streak now gets a visible personal-record banner + confetti
  on the results screen, not just the pre-existing sound cue.
- New unlock celebration: diffing `profile.emoteState.unlocked` before/
  after a game's rewards catches any newly-unlocked emote (streaks, wins,
  beating a bot tier, …) and shows a dedicated full-screen celebration,
  queued so multiple unlocks don't overlap.
- New **Share result card** button generates a canvas PNG (winner, top 3,
  one match stat, branding) and posts it via the Web Share API when files
  are supported, falling back to a direct PNG download.

## 6. Lobby, spectators, Everyone Spells, rematches, invites, reconnect
- Fixed a real bug: Everyone Spells' reveal never showed who got it right
  or wrong — `results.forEach(r=>flashCard && null)` was dead code, never
  actually calling `flashCard`. The server now includes each player's id in
  the reveal payload; the client flashes their own card green (correct) or
  the existing hit/hurt flash (wrong).
- New settings presets (Classic/Casual/Sweaty/Party) in the lobby — bulk-
  applies a bundle of already-validated settings in one `update_settings`
  emit; no server changes needed, `sanitizeSettings` already accepts
  multi-key patches.
- `copyBtn`/`copyCodeBtn` now fall back to a visible toast with the raw
  link/code when `navigator.clipboard` is unavailable or the write is
  rejected — previously these failed completely silently.
- Reconnect overlay copy now reflects the actual grace period (75s
  mid-game vs 30s in the lobby) instead of a hardcoded "75 seconds" that
  was wrong half the time.
- New "waiting for host" note in the lobby for a non-host whose "back to
  lobby (just me)" click doesn't itself restart anything — only the host's
  Play Again does, and the room stays running server-side until they act.
- New **Stop watching** chip for spectators — previously the only path
  that actually called `leave_room` was opening Daily Challenge, a
  non-obvious detour for someone who just wants to stop spectating.
- Mobile tap targets for the lobby's stepper/segmented setting buttons
  bumped from 38px to the same 44px used everywhere else in the UI.

## 7. Branding, PWA, social previews, fonts, caching, accessibility
- Real branding for the first time: a custom bomb-icon favicon (SVG +
  16/32/180/192/512px PNGs) and a PWA manifest (name, icons, standalone
  display, theme color) backing up the `mobile-web-app-capable` meta tags
  that previously had nothing behind them. No service worker added — a
  realtime multiplayer game gets little from offline support, and a broken
  one risks serving stale assets after a deploy.
- Open Graph + Twitter Card meta tags plus a generated 1200×630 social
  preview image — sharing a room link previously showed no preview at all
  on any platform.
- Self-hosted fonts: Baloo 2 and Nunito (both variable fonts, one file
  each covers every weight already in use) replace the Google Fonts CDN —
  no more preconnect + external stylesheet round-trip.
- `compression` middleware + a 1-hour `Cache-Control` on static assets
  (ETags still let a client revalidate for free before that window is up).
- New `/healthz` endpoint (no DB/room dependency) — `render.yaml`'s
  `healthCheckPath` now points here instead of `/`.
- A real 404 page and an Express error-handling middleware replace the
  previous bare-default behavior for unknown routes and thrown errors. A
  `connect_error` handler now updates the connection pill when a connection
  attempt itself never succeeds, previously silent.
- Added a meta description and fixed one borderline-contrast color (a
  bot-tag fallback state at 4.39:1, just under the 4.5:1 AA threshold)
  found during a contrast audit of the existing palette — everything else
  already passed AA comfortably.

## 8. Production hardening
- Fixed a real crash risk: the Postgres pool had no `'error'` listener — an
  idle client dropped by the DB would throw an unhandled error and crash
  the entire process over a single lost connection `pg` would otherwise
  have just replaced on next use.
- CORS stays wide open (`*`) by default so every hosting method this
  project documents keeps working with zero setup, but setting
  `ALLOWED_ORIGINS` now restricts Socket.IO's CORS to an explicit allowlist.
- Baseline security headers on every response (X-Content-Type-Options,
  X-Frame-Options, Referrer-Policy, Permissions-Policy). No CSP — deliberate,
  see README.
- New per-IP connection cap (40, generous — a party/office WiFi's whole
  household can share one public IP behind NAT) against one runaway client
  opening unbounded sockets, honoring `X-Forwarded-For`.
- Graceful shutdown now handles both `SIGTERM` and `SIGINT`: stops new
  connections, flushes pending profile writes, and closes the DB pool
  cleanly, with an 8s safety-net force-exit. `uncaughtException`/
  `unhandledRejection` handlers log clearly before exiting.
- New `/api/stats` endpoint (disabled unless `ADMIN_TOKEN` is set, then
  token-gated): live room/connection counts, lifetime games completed,
  peak concurrent sockets, storage backend, and the existing `joinStats`
  counters — a self-hosted, no-vendor answer to "add analytics."
- New CI workflow (`.github/workflows/ci.yml`): runs the full test suite
  plus the mobile QA suite on every push and pull request.
- New `scripts/load-test.js` (`npm run load-test`): opens many concurrent
  Socket.IO clients against a running server and reports connect/join
  timings and error rates, using the `socket.io-client` devDependency that
  was already installed but previously unused by anything.
- README gains a full "Production hardening" section documenting every env
  var, the health check, graceful shutdown, backup guidance for both
  storage backends, load testing, CI, monitoring, and the deliberate scope
  lines (no service worker, no CSP, no visual-regression tooling).

Tests: **255/255** in `npm test` (up from 221 at the start of this pass —
every area above added targeted coverage, none weakened or removed any
existing check). **89/89** in `npm run test:mobile` (up from 54).

---

# SpellBomb V6.7 — behavior-preserving refactor: dead code out, settings de-duped, daily words extracted

A structural cleanup pass with zero intended behavior change. Every change
was verified against the full test suite (`npm test` + `npm run test:mobile`)
before and after; the only test that changed status is the one described below.

## Dead code removed (all confirmed unreachable via `sanitizeSettings`)
Ghost mode, Hot Seat turn style, and the bomb-timer visibility option were
already fully disabled at the settings layer — `lib/rules.js#sanitizeSettings`
silently drops `ghosts`, `hotseat`, `streamerMode`, and `bombTimer` patches, so
their server-side branches could never execute. Removed: the `ghost_power`
socket handler, the ghost-grant branch in `loseHeart`, `pickNextHolder`'s
Hot Seat random-pick path (inlined back to plain `nextAlive`), and the
`bombTimer` ternaries in both `fuse` broadcasts (constant-folded — **payload
keys and values are unchanged on the wire**). The client's inert `p.ghost`
rendering and `.streamer-mode` CSS were left alone: they're driven by
`room_update` fields that still exist on the wire (`settings.streamerMode`,
`p.ghost`), so touching them would be a protocol/DOM change, not a cleanup.

## Settings mirror de-duplicated
`SETTING_DEFS` (client) and `sanitizeSettings`'s `SETTING_ENUMS` (server) hand-
typed the same enum value lists in two files, free to drift. New
`public/js/settings-schema.js` (UMD, same dual Node/browser pattern as
`audio-core.js`) is now the one source of truth for those values and the
hearts min/max; both sides derive from it. Labels and on-screen button order
stay client-side (presentation, not protocol); `category` still derives from
`WORDS` server-side. Verified byte-identical `renderSettings()` HTML output
for host and non-host before/after.

## `lib/daily-words.js` extracted
The daily-challenge word generator (`hashStr`, `mulberry32`, `DAILY_RARE`,
`dailyWords`) was the one fully self-contained, io-free cluster in
`server.js` — moved out with no behavior change (seeded output verified
identical). The rest of `server.js`'s turn engine stays put: it's tightly
closure-coupled to `io`/`rooms`/`profiles`, and `test/ui.test.js` asserts on
`newRoom`/`pub()` source text living in `server.js` itself, so a further split
would require test rewrites — out of scope for a behavior-preserving pass.

## Mobile music default fixed (the one real behavior change, and it was a bug fix)
`test/mobile-qa.mjs` expected a first-run mobile music volume of **0.10**
but shipped **0.12** — the flat desktop default, never actually wired to
`IS_MOBILE`. `SBAudioCore.resolveMusicVol(saved, isMobile)` now takes an
optional second argument; omitted (as the existing Node-side unit test calls
it), behavior is byte-identical to before (`resolveMusicVol(null) === 0.12`
still holds). Passed `window.IS_MOBILE` at the one browser call site in
`game.js`. A saved preference — including an explicit `0` — still always
wins over either default, on any device.

Tests: 221 checks green in `npm test` (unchanged from baseline). Mobile QA
went from 53 passed / 1 failed to **54 passed / 0 failed** — the only test
outcome this pass changed, and it changed from red to green.

---



The all-time and daily boards were already built from every profile that
ever finished a game (`leaderboardEligible` = `gamesPlayed > 0`, checked
against the persisted profile store — never "who's currently connected").
The real gap was that a player outside the visible top 50 could never learn
their actual rank: both `leaderboard_get` and `daily_leaderboard_get`
computed `myRank` by searching the already-sliced 50-row array, so the
result was mathematically capped at 50 (or 0 if you weren't in the slice) —
dead code, since the `myRank>50` check in the client could never be true.

## Root cause + fix
- `server.js`: both handlers now compute rank against the **full sorted
  board**, before slicing to the top 50, via a new pure
  `lib/rules.js#leaderboardRank(sortedList, id)` helper (unit-tested).
  Each response now carries a `you` object (rank + stats) instead of the
  broken `myRank` number, present whenever the player has ever ranked —
  even at position #4,000.
- All-time rows also now carry `gamesPlayed` and `bestStreak` so the top-3
  cards have something to say beyond a bare LP number.

## Aesthetic pass
- Top 3 get an actual **podium** (2nd–1st–3rd), not just bigger list rows:
  a crown on #1, gold/silver/bronze pedestal blocks with medals, a bigger
  glowing avatar for #1, staggered pop-in entrance. Existing avatar-frame
  cosmetics (`.frame-gold`, `.frame-neon`, etc.) render correctly at podium
  scale with no extra work — they were already just border/box-shadow rules.
- Ranks 4–50 stay a compact list, unchanged in spirit from before.
- Falling outside the top 50 now shows a distinct, clearly-marked **your
  rank** card below a "⋯" gap — instead of silently showing nothing.
- Shared one `renderLeaderboardBoard()` renderer for both tabs so the
  podium/list/your-rank layout can't drift between all-time and daily.

Tests: 227 checks green (`leaderboardRank` unit tests in `lib/rules.js` +
`test/rules.test.js`; new `test/server.integration.js` coverage seeding 60
and 55 synthetic profiles to prove the top-50 cutoff and true-rank-beyond-it
math against the REAL socket handlers, with cleanup so the giant synthetic
LP values can't leak into a local dev server's persisted `./data/profiles.json`
via a later test's autosave). Playwright-verified: synthetic 50-row boards
render the podium/gap/your-rank-card correctly on desktop and mobile, and a
real end-to-end game (fresh server, clean data) produces a correct single-
player podium with live stats.

---

# SpellBomb V6.5 — Master Volume no longer touches the spoken word

The spoken word is decoupled from Master Volume entirely: `voice = voiceVol`
(no master factor anywhere in the formula). Master Volume still scales
music, sound effects, and bomb ticks exactly as before. The only things
that can now silence or lower the spoken word are the discrete **Sound**
mute toggle and its own **Word voice volume** slider in Settings.
- New `SBAudioCore.resolveVoiceVol`/`VOICE_VOL_MIN`/`VOICE_VOL_MAX`/
  `DEFAULT_VOICE_VOL`, mirroring the existing `resolveMaster`/
  `resolveMusicVol` pattern. Default for a missing preference is now
  **max (1.0)** — the word reader plays at full volume until a player
  explicitly turns it down in Settings. A saved value, including a
  deliberately low one, is always preserved.
- `speak()` no longer early-returns on `MASTER_VOLUME<=0`; the Daily
  Challenge's "turn sound on first" gate now checks the Word Voice
  Volume / mute state instead of Master Volume, since master can no
  longer be the reason the word wouldn't play.
- The Word voice volume slider now applies on touch `change` events too
  (previously only guaranteed on `input`), matching the mobile fix already
  applied to the other sliders.
- Added `title` tooltips on the Master volume and Word voice volume
  controls clarifying which sounds each one governs.

Tests: 216 checks green (`voiceVolume` no longer accepts a `master` factor;
new coverage pins the max default, saved-value preservation, master-sweep
independence, and that mute still silences voice). Playwright-verified on
desktop and 375×812 mobile: dragging Master Volume from 0 to 1.1 never
changed the spoken word's volume, moving the Word Voice Volume slider
(including touch-only `change`) did, and Sound mute silenced it.

---

# SpellBomb V6.4 — mobile volume fixed for real, leaner arena, room clock

## Mobile volume: the sliders finally work on phones
Root cause: iOS Safari makes `HTMLMediaElement.volume` **read-only** — every
slider write to `el.volume` was silently ignored, so Master and Music Volume
"moved but did nothing" while music played. Two smaller compounders: some
touch interactions only fire `change` (not `input`), and mid-crossfade
slider moves waited for the fade to finish.
- Every music element now routes through a Web Audio **GainNode**
  (`AudioFX.wireMedia`, wired exactly once per element — a second
  `createMediaElementSource` would throw), and all level changes go through
  `SBAudioCore.applyMusicLevel`, which prefers the gain and falls back to
  element volume only when no AudioContext exists.
- All volume sliders (top-right master, Settings master, Music, Voice)
  handle **`change` as well as `input`**, so touch-lift slides land.
- Saved values — including an explicit `0` — are preserved; zero is real
  silence. Foregrounding resumes the same element on the same gain (no
  duplicate tracks, contexts, listeners, or tick loops; verified by a
  re-unlock/refresh storm in Playwright).

## Leaner arena
- The separate **"Current holder" card is removed** (page, JS, CSS). The
  bomb's position, the pass arrow, the glowing current card, and
  holder-weighted ticking already carry ownership. Arena geometry untouched.
- The **STABLE/WARM/HOT/CRITICAL status chip** under the bomb is removed,
  wrapper space and CSS included — the fuse ring, timebar, and bomb face
  tell the same story. Explosion/elimination/streak/new-round/victory
  feedback all untouched.
- A small static **YOU** badge sits under the local player's own card
  (absolutely positioned — zero layout shift).

## Room clock
- Compact **server-synced room timer** (⏱ header pill) in lobby and game.
  The server stamps every `room_update` with authoritative `ageMs`
  (`room.createdAt`); the client ticks locally on Date.now() between
  broadcasts and resyncs on every broadcast — so it survives rounds, booms,
  rematches, reconnects, reloads, and tab suspension, and resets only for a
  brand-new room.

## Leaner copy
Home "Spell the word. Pass the bomb." · Settings "Sound and comfort." ·
Shop "Customize your look." · Leaderboard "See who's on top." Removed the
duplicated coin/cosmetics disclaimers (nav footer, shop, About), "Game
rules live in the room lobby," "Don't explode," and the Daily page's
doubled description. Functional copy (lobby rule chips, coin sources,
transfer-code warning) stays.

Tests: 211 checks green (new: gain-path routing incl. a read-only-volume
iOS simulation, change-event wiring, room-timer math + live server ageMs,
removed-UI and copy pins). Playwright-verified on desktop and 375×812
through a full match, reconnect, suspension, rematch, and reload.

---

# SpellBomb V6.3 — audio overhaul: real soundtrack, true master volume, bomb ticks

The audio layer had four structural problems:
1. **The "VOL" slider wasn't a master.** It only drove the Web Audio SFX
   gain — music had its own flat volume that ignored it entirely, and the
   spoken word's volume ignored it too. Worse, `setVolume(0)` ran
   `Number(v)||1`, so sliding to ZERO silenced music but left every effect
   at FULL volume.
2. **Music was too loud and all one placeholder.** The six old tracks were
   six differently-named copies of near-identical loops at a flat 0.16
   volume that sat on top of the word voice — the one sound that decides
   whether you live.
3. **Bomb ticks were network-driven.** Each server fuse broadcast maybe
   played a tick if enough time had passed — cadence was socket jitter, not
   tension. Nothing ducked under the spoken word, and nothing owned cleanup.
4. **Backgrounding a phone stopped music forever** (browsers pause
   HTMLAudio on hide and nothing resumed it).

## What changed
- **`public/js/audio-core.js`** — new, dependency-free module holding the
  entire mix as pure logic (mixing formulas, track map + loudness
  normalization gains, tick curves, duck constants, music state machine,
  overlap-proof `TickScheduler`). Loaded before `game.js` in the browser and
  `require()`d directly by the new `test/audio.test.js` (45 assertions), so
  every number a player hears is a number a test pins.
- **True master volume:** `music = master × musicVol × trackGain`,
  `voice = master × voiceVol`, `sfx = master × effect gain`,
  `ticks = master × tick curve`. The saved Music Volume and Word Voice
  Volume keys are untouched. Master 0 = actual silence everywhere.
- **Nine real tracks** (all supplied MP3s, one role each, loudness-measured
  with ffmpeg and gain-normalized to the quietest at −12.1 LUFS):
  menu, tutorial (first-ever visit), lobby, early game, rising tension
  (Hard/Evil), finals (last two), victory, results, and Daily. Crossfaded
  per state; a routine bomb pass can never restart or duplicate a track.
  Default music volume for new/missing prefs dropped to 0.12 (~22% of the
  slider) — saved values, including an explicit 0, are preserved.
- **Bomb tick engine:** self-running accelerating clock (750→150ms,
  0.10→0.26 volume, slight pitch climb, +25% urgency for the actual
  holder), fed by server fuse broadcasts, routed through a duckable tick
  bus. Ticks duck (with music) while the word is spoken, cut at 96.5% fuse
  so the boom lands on silence, and stop on pass, boom, elimination,
  reconnect, tab hide, lobby/room exit, game over, and mute/zero-master.
  New persistent **Bomb ticks On/Off** setting (`spellbomb_ticks`, default
  On, independent of Music).
- **Mobile:** slider changes land on the playing track immediately,
  foregrounding resumes music explicitly (`Music.resume()`), backgrounding
  cancels half-spoken words and un-ducks, and tick loops self-heal from the
  next fuse broadcast. One AudioContext, one element per track, one
  scheduler — by construction.

Verified with the full node suite (185 checks green) plus Playwright
runs on desktop and 375×812 mobile viewports covering a full bot match:
explosion, elimination, finals music, victory music, rematch return,
socket reconnect, simulated tab suspension, and zero-volume silence.

---

# SpellBomb V6.2 — routine passes stopped feeling like new rounds

Every correct answer used to trigger the SAME full-size treatment as a
genuinely new round: a center-screen "BOMB PASSED!"/"YOUR TURN!" banner via
`turn_start`, a SECOND "PASSED!" banner via `turn_result`'s `successPassFx()`,
and a complete `#playerCards` innerHTML rebuild on every `room_update` (which
fires on every single pass, since the holder changes). Visually it read as
the whole arena reloading several times a minute.

## The fix
- **Routine vs. new round is now a real distinction, not a guess.** The
  server already sends a `round` number with every `turn_start`; the client
  compares it against the last one it saw
  (`computeIsNewRound`/`lastKnownRound` in `public/js/game.js`). Only a
  genuinely new round (or the game's first turn, or rejoining) shows the big
  banner — a routine same-round pass relies on the bomb's own flight
  animation, the card glow, the pass sound, and the correct-answer particles
  instead. `successPassFx()`'s "PASSED!" banner is gone outright — a correct
  answer never starts a new round, so that call site was ALWAYS the routine
  case.
- **Player cards keep DOM identity for the life of the game.** `renderPlayers`
  no longer does `#playerCards.innerHTML = ...` on every state broadcast; it
  now finds each existing card by id and patches only what changed (holder,
  hearts, connection state, avatar, name) via a new `patchPlayerCard`. A
  brand-new card (an actual join) still gets an entrance pop; an existing
  card never replays one just because its hearts changed. Verified live: a
  custom marker set on a player's card survived 12+ seconds of continuous
  real gameplay, eliminations included.
- **The bomb was already a single persistent DOM element** (`#bombWrap` is
  static markup, only ever class-toggled) — confirmed, no change needed.
- A previously-designed but never-mounted compact turn indicator
  (`.turn-card` / `#turnCardName` etc. — full CSS existed, the HTML element
  didn't) is now actually in the page, giving routine turns a small
  always-visible "who's holding it" readout instead of relying on the
  removed banner.
- Explosion, elimination, sudden-death, and victory/game-over are untouched
  — verified live: BOOM/-1 HEART/💀 ELIMINATED! all still fire every time,
  full screenshake, confetti, and the rewards/standings screen all intact.
- **Layout stability** (2–3 player centering, no jump on text changes) was
  already handled by prior work in this repo — verified visually across
  many real turns rather than re-guessed.
- **Living-background Settings help**: the toggle, status text, and an
  expandable "How to fix" (DevTools + Windows reduced-motion steps) now
  read `FXE`'s actual runtime state instead of just the saved toggle value,
  distinguishing "off", "paused by reduced motion", "loading", "running",
  and "failed to load" — with a Retry button for the last case that
  re-runs the same init path (no reload, no duplicate canvas). Caught and
  fixed a real bug in this same pass: the toggle was reading
  `FXE.backdropOn()` (effective state, false during reduced motion) instead
  of the saved preference, so a player with "on" saved would see the
  control painted as "Off" — now reads `FXE.getStatus().saved`.
- +29 tests (`test/turn-flow.test.js`, `test/living-background.test.js`),
  most executing the real extracted source (not reimplementations) inside
  jsdom. 140 checks total, all green.

---

# SpellBomb V6.1 — one app, one server: living-background deployment fix

The living Vanta fog worked locally but never appeared on the deployed
site. Root cause: the repo contained a **second, stale copy of the app**
(`public/server.js` + `public/package.json` + `public/public/index.html`,
re-introduced by an old "unzip this over your project" drop-in). Any deploy
that started `public/server.js` — e.g. Render with its root directory set
to `public/` — served the outdated nested `public/public/index.html` and
404'd every modern asset: `/js/fx.js`, `/css/style.css`, `/vendor/*`.

## The fix
- **Removed the stale copies for good**: `public/server.js`,
  `public/package.json`, `public/public/` (incl. its duplicate audio),
  `public/README.md`, `public/.gitattributes`.
- Root `index.html` (a third stale single-file copy of the game) replaced
  with a loud developer notice pointing at `public/index.html`.
- **`render.yaml` added**: builds with `npm ci`, starts with `npm start`
  from the repo root. Never set Render's root directory to `public/`.
- `.gitignore` added; the accidentally committed `node_modules/` (~3,200
  files) and runtime `data/profiles.json` are no longer tracked.
- `fx.js` `bootVanta()` no longer fails silently: it verifies
  `window.THREE` / `window.VANTA.FOG` after each script load and logs
  `[SpellBomb FX] Living background failed: …` naming the missing asset,
  with `finally` guaranteeing the loading flag resets.
- **New regression test** (`test/static-serve.test.js`, in `npm test`):
  boots the REAL root server as a child process and asserts `/` serves
  exactly `public/index.html` (with `id="fxBackdrop"` and `/js/fx.js`),
  every FX asset returns 200, and the stale copies never return.
- Verified in a real browser (reduced motion off, storage cleared): fog
  canvas boots, `.live` set, z-index:-1 stacking renders correctly, the
  Settings "Living background" toggle destroys/recreates the canvas and
  survives refresh, and reduced-motion users still get the static gradient.

---

# SpellBomb V6 — emotes are progression unlocks now, not purchases

Per request: since the shop's buy flow was still unreliable on your
deployment despite two rounds of fixes, emotes are no longer bought at all.
They unlock by playing. This sidesteps whatever was still wrong with the
purchase path entirely, and — worth saying — progression unlocks are
genuinely a better fit for a party game's cosmetic emotes than a coin shop.

## How it works
Each emote has one declarative unlock condition, derived from existing
profile stats (nothing new to track for most of them):

| Emote | Unlocks at |
|---|---|
| Wave, Thumbs Up, Heart | Free — day one |
| Confetti | Win 1 game |
| On Fire | Spell an 8-word streak |
| Dead 💀 | Get eliminated 10 times |
| Popcorn | Play 15 games |
| Mind Blown | Spell 100 words total |
| Clownery | Beat a Nerd Bot (medium) |
| Crowned | Reach 30 LP |
| Ghost Jig | Beat a Chad Bot (hard) |

Unlocks are computed server-side, fresh, every time (`lib/rules.emoteUnlocked`)
— never stored as a flag — so they can't desync and can't be forged through
a profile backup. "Beat a bot" is tracked via a new `botWins` stat that
increments when the winner of any game (solo included, since that's where
bot-beating happens) outlasts a bot at that difficulty.

## Equip, up to 3
Unlocking an emote makes it available; equipping puts it in your in-game
tray. `MAX_EQUIPPED_EMOTES = 3` — the loadout is a simple array of ids,
sanitized server-side on every write (unknown/locked ids dropped, capped at
3, order preserved) via `lib/rules.sanitizeEquippedEmotes`, so the cap holds
even if a client is tampered with. Sending an emote checks the EQUIPPED
loadout, not raw unlock status — unequip one and it's immediately unusable
even though it stays unlocked.

In the shop: unlocked emotes are a one-tap toggle (click anywhere on the
card — no arming step, unlike the other cosmetic categories). Locked
emotes show a quest label naming the actual condition ("🔒 Win 1 game"),
not a generic "locked," and the icon itself is a real, only slightly dimmed
emoji — not a black silhouette.

## Buying is refused with a specific message
`shop_buy` on any emote id now returns a clean refusal that names the
unlock condition, regardless of coin balance — no accidental deduction is
possible because the check happens before any balance comparison.

## Legacy purchases honored
Anyone who bought an emote during the brief paid era keeps it forever —
`owned.emotes` survives as a pure legacy record, still checked first, just
never added to again.

## Migration
Existing profiles get a `botWins` stat bucket and a starter equipped
loadout, added without touching anything else. Since unlocks are
stat-derived, existing high-stat profiles retroactively unlock whatever
they've already earned (a returning player with 7 wins sees Confetti
already unlocked the moment they load).

## Tests
51 unit / 13 client-UI / 31 integration, all green. Rewritten from the
ground up for the progression model: every unlock condition flips exactly
at its threshold; starters unlock at zero stats; legacy purchases are
honored; the loadout sanitizer caps/dedupes/drops-locked/preserves-order
and never throws on garbage input; `shop_buy` refuses every emote with the
real condition named and zero balance impact; winning a real (fully
played, not shortcut) game unlocks a win-gated emote with no reconnect
needed; beating a real bot at a given tier unlocks its emote; the 3-slot
equip cap is enforced server-side even when 5 unlocked ids are requested
at once; unequipping immediately blocks sending even though the emote
stays unlocked. Client-UI: single-tap toggle on the button and anywhere
else on an unlocked card; locked cards render no clickable control at all.

---

# SpellBomb V5.5 — shop clicks fully fixed, locked emotes de-silhouetted, per-item parallax

To be clear on one report: emotes do NOT use a different purchase system —
they go through the exact same shop_buy handler, owned-bucket storage, and
coin balance as avatars/frames/bombs/arrows (pinned by the V5.2 integration
suite). Two visual/interaction problems made them LOOK like a separate,
broken system, and both are fixed here.

## Locked emotes are no longer black silhouettes
The V5.2 locked style used brightness(0) — a pure-black shape that read as
a broken/placeholder asset from a different system. Locked emotes now show
the real emoji, dimmed via grayscale + reduced brightness, with the 🔒 and
rarity badge on top: clearly locked, clearly the same shop as everything
else. A regression test now fails the build if brightness(0) ever returns
to that rule.

## The click model is now complete
V5.4 fixed the direct-BUY tap; this closes the remaining hole ("clicking in
the open space after clicking it the first time does nothing"):
- a tap DIRECTLY on Buy/Equip acts immediately, first tap
- a tap elsewhere on an un-armed card arms it (glow + sound)
- a tap ANYWHERE on an already-armed card now CONFIRMS — buys if unowned,
  equips if owned (owned emotes just replay their pop; nothing to equip)
Every path to a purchase now works; the glow is feedback, never a gate.

## Per-item parallax
- Desktop (fine pointer): the existing tilt/light/magnetic juice now also
  drives two custom props (--lx/--ly) per card, and the card's inner layers
  shift at different rates — preview most, name less, rarity badge and lock
  counter-drift — for genuine depth as the cursor moves across a card.
- Mobile (coarse pointer): a new scroll-driven companion shifts the same
  layers vertically based on each card's distance from viewport center, so
  the shop has depth on phones too. rAF-throttled, transform-only,
  re-hooks itself after every grid re-render via MutationObserver.
- Both fully disabled under prefers-reduced-motion (with the rarity badge
  keeping its centering transform).

## Tests
49 unit / 9 client-UI / 32 integration, all green. New client-UI pins:
armed card + tap on open space = purchase; armed owned non-emote = equip;
armed owned emote emits nothing; locked-emote CSS is dimmed-not-blacked.

---

# SpellBomb V5.4 — the real "Buy does nothing" bug, found and fixed

A user reported: clicking Buy on an emote glows the card and plays a sound,
but never purchases. This was a real client-side bug, confirmed by an exact
minimal reproduction (see test/client-ui.test.js) — not a server issue, not
a misunderstanding, and not something the V5.2 purchase-flow audit could
have caught, because that audit only exercised the server over raw sockets.

## Root cause
The shop's "tap to arm, tap again to buy" interaction ran its arming logic
in the event CAPTURE phase and called `stopPropagation()` on a card's first
click — including when that click landed directly on the BUY button. Since
stopPropagation() during the capture phase prevents the event from ever
reaching the target, the button's OWN click listener (bubble phase) could
not fire on that first tap, no matter where on the card you clicked. A
single, direct tap on BUY produced the glow/sound (arming) and zero
purchases — exactly what was reported. It affected every shop category,
not just emotes; emotes were simply the newest and most-clicked category
when this surfaced.

## Fix
A click that lands on the BUY (or Equip) button now always runs that
button's own handler immediately, on the first tap — no arming required.
Tapping elsewhere on the card still gives a lightweight highlight/glow, but
that's now cosmetic only, never a gate on purchasing. The BUY button also
now always displays its "BUY · price" label (previously it showed only the
price until armed, so it didn't even look clickable pre-arm).

## Tests
New `test/client-ui.test.js` (6 tests, wired into `npm test`) uses a real
DOM (jsdom) and real dispatched click events to pin the exact bug pattern:
a single direct click on BUY purchases immediately; a click elsewhere on
the card only arms it; a click on the button's nested label span still
counts as a button click; insufficient coins refuses cleanly; owned/equipped
items render no buy control at all. Full suite: 49 unit / 6 client-UI / 32
integration, all green.

---

# SpellBomb V5.3 — bots type faster and hit harder

One change: bot pacing and difficulty, tuned again on top of V5.

## Faster
- Think-time fractions cut roughly in half across all three tiers
  (e.g. hard: 0.15-0.35 of the turn -> 0.08-0.18), and since the visible
  typing frames pace against that same think window, bots now visibly
  type noticeably faster too, not just answer sooner.
- The pre-typing "listening" beat before the first keystroke shortened
  (0.12-0.22 of the window -> 0.06-0.14).
- Server-side timing floors lowered (400ms/350ms -> 250ms/180ms) so the
  faster tiers aren't silently clamped back up to the old pace on short
  turns.

## Harder
| Tier | accuracy | freeze chance |
|---|---|---|
| Easy  | 0.62 -> 0.72 | 0.07 -> 0.05 |
| Medium| 0.85 -> 0.90 | 0.04 -> 0.025 |
| Hard  | 0.97 -> 0.99 | 0.01 -> 0.005 |

Tier spread is preserved (easy still clearly loses to medium loses to
hard) — hard is now close to a lock, easy is still the visibly weaker
tier but wins most turns.

## Tests
49 unit / 32 integration, all green. New: thinkMax cut by >40% per tier
vs. the V5 baseline (pins the speed claim, not just the difficulty one),
tier ordering on both think time and accuracy, and the freeze-rate/
effective-accuracy assertions re-pinned to the new numbers. The visible
bot-typing integration test — the one most sensitive to this timing
change — still passes against the real server.

---

# SpellBomb V5.2 — purchase-flow audit + lightweight reactions

Two changes only, per spec.

## 1. Purchase flow: audited end-to-end, real bugs found and fixed
A real (non-stubbed) socket.io client against a live server confirmed the
CORE purchase path already worked — but the audit surfaced three real gaps,
now fixed:

- **Broadcast still carried a dead field.** `send_emote` was emitting
  `anim: v.anim` after `validateEmote` had already been renamed to return
  `effect` (V5.1→V5.2 drift). Every emote broadcast silently carried
  `anim: null`. Fixed: broadcasts now carry `effect`.
- **Backup restore silently dropped purchased emotes.** `restoreFromBackup`
  restores avatars/frames/bombs/arrows from a browser backup but never had
  an `owned.emotes` line — a legit player recovering their profile after a
  server wipe would keep their bombs and frames but lose every emote they'd
  bought. Fixed, filtered against the catalog like every other cosmetic
  type, and always re-unioned with the free defaults.
- **Misleading confirmation toast.** Buying an emote said "Unlocked &
  equipped" even though emotes aren't equipped, they're used. Now says
  "Unlocked: X!" for emotes specifically.

Everything else on the checklist (catalog has an emote type, handler
accepts emote ids, client sends `{itemId}`, currency reads the real
`prof.coins` field, ownership is saved and debounce-flushed to disk,
double-buy and free-buy are blocked, insufficient funds deducts nothing)
was already correct and is now pinned by tests below.

## Migration
Every existing profile now automatically owns the 3 free default emotes
(merged into `owned.emotes` on next load, existing data untouched) and paid
emotes default to locked, exactly as before. New profiles are created with
the free defaults pre-owned.

## 2. Reactions are lightweight now — no animated video/GIF direction
Scrapped the 11 bespoke per-emote CSS animations (rattle/spin/shine/float/
etc.) entirely. Every emote now uses ONE of exactly 3 shared, cheap effects:
**pop**, **bounce**, **sparkle** (a plain emoji plus two tiny ✨ that fade in
~0.5s). No per-emote animation files, no `anim` field in the catalog at all.
- In-game bubbles: same pointer-events:none anchoring above the player
  card, same one-reaction-per-player rule, same cooldown — auto-clear
  dropped from ~2.1s to ~1.7–2.0s per the spec's "1.5–2s" target.
- Shop: emote tiles show a static icon, rarity badge, and lock/silhouette
  when unowned — no animation preview. Owned tiles just say "Owned"
  (previously "✔ Unlocked", which read like a state emotes don't have).
  Double-clicking an owned emote replays a quick pop, not a full effect.
- Added `prefers-reduced-motion` support — all three effects and the shop
  hover-pop are disabled for players who've asked for reduced motion.

## Tests (47 unit / 32 integration, all green)
New this pass: exact purchase-flow checklist against the REAL server (buy
with enough currency, refuse without deducting, refuse free-default
re-buy, refuse double-buy with no double charge, survive a real
flush-to-disk-and-reload cycle — not a mock, purchased emote usable in the
same tick with no reconnect, still-locked after a failed attempt) plus a
migration test that seeds a literal legacy (pre-emote) profile shape into
the server's live profile store and verifies free defaults are granted,
paid stays locked, and every pre-existing stat is untouched. Catalog
integrity test now asserts there is no `anim` field anywhere and exactly 3
shared effects exist.

---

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
