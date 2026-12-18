"use strict";
/* =====================================================================
   SpellBomb patch notes — the one place an update is written down.

   HOW TO ADD ONE (and please do, every time something ships):

     1. Put the new entry at the TOP of NOTES. Newest first, always.
     2. `at` is an ISO timestamp in UTC — date AND time, e.g.
        "2026-08-06T17:45:00Z". The page prints it back in whatever
        timezone the reader is in, so nobody has to do the maths.
     3. Write it for the person who plays the game, not the person who
        wrote the code. "The bomb now moves in a circle" beats "refactored
        explodeBomb() to call nextAlive()". If a change means nothing at
        the table, it does not need a line here.
     4. `head` is the short version, `text` is the why. Someone skimming
        the bold text alone should still come away knowing what changed.

   `version` is free text — it names the update on the card, and it is the
   only thing here that is allowed to be a little bit silly.

   Loaded straight into the page (window.SBPatchNotes) and require()-able
   from Node so a test can check the list stays sorted and well-formed.
   ===================================================================== */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.SBPatchNotes = factory();
})(typeof self !== "undefined" ? self : this, function () {
  const NOTES = [
    {
      version: "14.4",
      title: "The game opens twice as fast, and two new voices",
      at: "2026-12-18T03:00:00Z",
      intro: "SpellBomb now gets onto your screen in about half the time. On a slow phone connection the home screen used to take three and a half seconds to show up. Now it takes under two.",
      notes: [
        { ico: "\u26A1", head: "Much less to download.",
          text: "The game's code is now packed down before it is sent to you, so your phone downloads about a third of what it used to before the home screen appears." },
        { ico: "\uD83D\uDD0A", head: "Same sounds, smaller files.",
          text: "Every sound effect now comes in a smaller file that sounds exactly the same, bit for bit. And the sounds wait until the page has loaded before they download, so they never slow down the first screen." },
        { ico: "\uD83C\uDFA7", head: "Two new voices join Aria.",
          text: "Open Settings and pick a Reading voice: Aria, Michael (calm and low) or Emma (British). Every word in the game is recorded in all three." },
        { ico: "\uD83D\uDCF6", head: "Kinder to slow connections.",
          text: "The connection to the game server starts with a smaller file too, so joining a room on bad Wi-Fi or in Discord is quicker." }
      ]
    },
    {
      version: "14.3",
      title: "A real voice reads every word",
      at: "2026-12-18T02:00:00Z",
      intro: "Every word in SpellBomb now has a real voice. Before, the game used whatever voice your phone or browser came with, so the same word could sound clear on one device and like a robot on the next. Now all of it is read by a warm, clear studio voice, the same voice on every device.",
      notes: [
        { ico: "\uD83C\uDF99\uFE0F", head: "Meet Aria, the voice of SpellBomb.",
          text: "Every word in the game, all six thousand of them, was recorded ahead of time in one clear, friendly voice. She says each word slowly and plainly, like the person reading words out at a spelling bee, and every word comes out just as loud as the last one." },
        { ico: "\uD83C\uDFA7", head: "Pick your reader.",
          text: "Open Settings and choose your Reading voice. More studio voices are joining Aria there, and if you liked the old way, pick Device and your browser's own voice reads the words again." },
        { ico: "\uD83C\uDDEA\uD83C\uDDF8", head: "Spanish words get a Spanish speaker.",
          text: "Words in the Spanish pack are read by a real Spanish voice, so cerveza and biblioteca sound the way they are spelled." },
        { ico: "\uD83D\uDD12", head: "No more peeking in Everyone Spells.",
          text: "In Everyone Spells the whole room spells the same word at the same time. Until now the word was hidden in your browser where a sneaky player could dig it out. Now the game only sends the sound, never the letters, so nobody can peek." },
        { ico: "\uD83E\uDD16", head: "Robot chaos still sounds like a robot.",
          text: "When the chaos wheel lands on Robot, the studio voice slows down and drops low. Good luck." }
      ]
    },
    {
      version: "14.2",
      title: "Every sound, redone: quieter clicks, happier coins, and a chest that goes BOOM",
      at: "2026-12-15T19:30:00Z",
      intro: "The whole game has a new voice. The sounds you hear a hundred times a match (clicks, hovers, menus, coins, someone sitting down) are small and soft now, so they never shout at you. That leaves the big moments plenty of room, and the biggest moment of all, opening a chest, has been rebuilt from the first tap to the last sparkle.",
      notes: [
        { ico: "\uD83E\uDD2B", head: "Clicks, hovers and menus are much quieter.",
          text: "Every button is now a soft little pop instead of a sharp click, and it plays at a small fraction of its old volume. Hovering is barely a whisper. Opening menus, flipping toggles and copying a room code are all gentle and round." },
        { ico: "\uD83E\uDE99", head: "Coins stopped yelling.",
          text: "Watching your gold count up used to fire a coin sound on almost every frame, which on a big payout was a wall of noise. Now it's a soft trickle that settles as the number lands, and every coin is a warm little chime instead of a bright one." },
        { ico: "\uD83D\uDCE6", head: "Buying a chest feels like buying a chest.",
          text: "A handful of coins hits the counter, a sparkly run climbs up, and a big warm chord opens out. You'll know you just got something." },
        { ico: "\uD83D\uDCA5", head: "Opening a chest builds all the way to the top.",
          text: "Every tap of the charge is a musical note that climbs higher and brighter as the chest heats up, over a swell that speeds up like a drum roll. Then the lid BURSTS: a deep thump, a huge bright chord and a shower of sparkles. Every card that lands rings out, and the haul ends on a fanfare. Even a common chest opens on a happy note." },
        { ico: "\uD83E\uDD16", head: "Adding a bot is one friendly \u201cbloop\u201d, not three.",
          text: "Players and bots joining, leaving and readying up each have their own little sound, and they no longer stack on top of each other when you fill a lobby." },
        { ico: "\uD83C\uDFB5", head: "Everything is in the same key, and nothing repeats exactly.",
          text: "Every reward, click and chime now comes from one set of instruments in one musical key, so sounds that overlap always fit together. Each one also plays a tiny bit differently every time, so the twentieth coin of the night doesn't sound like a copy of the first. Mistakes are a soft \u201cboop\u201d now, never a buzzer." }
      ]
    },
    {
      version: "14.1",
      title: "A way out of the lobby, light on the right things, and a smoother game",
      at: "2026-12-14T23:30:00Z",
      intro: "A fix-up update. Leaving a lobby could trap you on a home screen with nothing on it but a Join button for the room you had just left. The shine on the title and on the rarest bombs was lighting up a box instead of the thing in it. And the whole game asks a lot less of your computer now.",
      notes: [
        { ico: "\uD83D\uDEAA", head: "Leaving a lobby takes you home. Properly.",
          text: "Pressing Leave used to reload the page with the room still in the address, so you came back to a screen with only \u201cJoin room ABCD\u201d on it \u2014 which put you straight back in the lobby you left, or said the room was gone. Now Leave tells the room you have gone and lands you on the normal home screen with PLAY NOW and every door back." },
        { ico: "\uD83C\uDFE0", head: "The home screen is simple again.",
          text: "Back to how it started: your name, Create room, or type a code and Join. Your face sits next to your name \u2014 tap it to change avatar. Playing alone? \u201cPractice vs bots\u201d is right under Join. Streamers can still seat their Twitch chat from any lobby." },
        { ico: "\uD83D\uDD17", head: "An invite link never locks you in.",
          text: "Arriving on a friend's link still gives you one big Join button. But if that room has closed or filled up, or you type a different code, the rest of the home screen comes back straight away instead of leaving you stuck." },
        { ico: "\u2728", head: "The shine is on the letters and the bombs.",
          text: "The light that sweeps across the SpellBomb title now only lights up the letters, not a pale rectangle behind them. On Epic and Legendary bombs in the shop, the glint runs across the bomb itself instead of across the empty square around it." },
        { ico: "\uD83D\uDE80", head: "Much smoother on ordinary computers.",
          text: "The moving fog behind every screen was drawn in full detail at your screen's full refresh rate, which is a lot of work for a blur. It now draws at a sensible size and speed and looks the same. The shop stopped re-blurring that fog behind every single card, and the bomb's heat no longer makes the browser recheck the whole page every tick. Same game, far fewer dropped frames." }
      ]
    },
    {
      version: "14.0",
      title: "Your chat gets a seat, and the front door is one button",
      at: "2026-12-13T23:30:00Z",
      intro: "The biggest update SpellBomb has had. If you stream, your Twitch chat can now sit at the table and play as one player \u2014 and lose, loudly. If you have never played, the first thing you see is a button that starts a real match. And when something goes wrong, it looks like the patch notes do.",
      notes: [
        { ico: "\uD83D\uDCFA", head: "Twitch Chat is a player now.",
          text: "Open a Stream room (or any room), type your channel name, and \u201cTwitch Chat\u201d sits down. When the bomb lands on chat, every viewer types the word in chat \u2014 and the most popular spelling is chat's answer. Get it right and the bomb passes. Get it wrong and chat explodes, on stream, with everyone watching. It is a vote, not a race, so a chat of five and a chat of fifty thousand are both exactly one fair seat." },
        { ico: "\u23F1\uFE0F", head: "Chat gets the stream delay back.",
          text: "Your viewers hear the word seconds after you do, so chat's fuse is five seconds longer and the word is said twice. It is not a head start \u2014 it is the stream catching up." },
        { ico: "\uD83D\uDCA5", head: "On everybody else's turn, chat is the crowd.",
          text: "Chat can shout BOOM or SAFE while somebody else holds the bomb, and a little tug-of-war on the board shows which way the room is leaning. When the turn ends you find out whether chat called it \u2014 or got it hilariously wrong." },
        { ico: "\uD83C\uDFAE", head: "PLAY NOW starts a real match.",
          text: "The home screen used to ask you for a name, an avatar out of a wall of thirty, and whether you wanted to create or join. Now there is one big arcade button: press it and two bots sit down and the match starts by itself. Your avatar folds away behind your own face (tap it to change), and a new player is handed a silly name instead of a blank box." },
        { ico: "\uD83D\uDD17", head: "A friend's link is one button.",
          text: "Arrive on somebody's invite \u2014 from Discord, from a stream, from a text \u2014 and the whole page becomes \u201cJoin room ABCD\u201d. No tutorial in the way either: the room you were invited to is the tutorial." },
        { ico: "\u270F\uFE0F", head: "Errors are drawn now, not spun.",
          text: "Losing connection shows a bomb that has pulled its own plug out of the wall. A page that does not exist shows a bomb holding a map upside down. Error messages are pencil on white. Same MS Paint, same sixteen crayons, as these notes." },
        { ico: "\uD83D\uDE34", head: "A second address that never naps.",
          text: "SpellBomb now has a doorway on GitHub Pages that opens instantly, wakes the game server if it is asleep (with a very sleepy bomb to watch while it does) and walks you straight in \u2014 carrying your room code with it. Same game, same rooms, same profile behind both addresses." }
      ]
    },
    {
      version: "11.0",
      title: "Your rival, on the board \u2014 and eighty-seven new things to chase",
      at: "2026-08-30T20:30:00Z",
      intro: "Three things you can see. The person you pinned is now marked on the leaderboard itself instead of only in a line above it. The chest cinematic has stopped happening inside an invisible box in the middle of your screen. And Word Rush and the Gauntlet \u2014 two whole modes \u2014 finally have achievements of their own, which they have never had.",
      notes: [
        { ico: "\uD83D\uDCCC", head: "Your rival is marked on the board, on both tabs.",
          text: "Pinning somebody used to change one sentence at the top of the leaderboard and nothing else \u2014 the person you actually cared about was just another row. Now their row is theirs: a pin on it, a border round it, and \"your rival\" read out to a screen reader rather than a colour nobody can hear. It follows them, not their rank, so the same pin lights up the right person on the all-time board and on today's daily even though those two boards number them completely differently." },
        { ico: "\uD83D\uDD0D", head: "Find rival sits next to Find me.",
          text: "One press and the board scrolls to them and flashes their row, by name, and the button is only there when they are actually on the board in front of you. The daily board can start a rivalry now too, which it never could \u2014 and the strip can end one, so you no longer have to go and find the person you are trying to stop thinking about in order to unpin them." },
        { ico: "\uD83D\uDCA1", head: "The chest opens in the whole room, not in a box in the middle of it.",
          text: "The cinematic was happening inside a fixed 620-pixel column that clipped everything, so every light the chest threw was cut off square at that column's edge: the god-ray fan, the halo, the beam, and every single spark \u2014 which is why they always seemed to die a few hundred pixels out. The sparks are full-screen now, the column does not clip unless there is something to scroll, and the chest itself grows with your screen instead of being a 220-pixel stamp in the middle of a monitor." },
        { ico: "\u2728", head: "And the light comes out of the chest.",
          text: "The flash, the vignette, the shockwave rings and the legendary afterglow were all thrown from a fixed point near the top of the screen while the chest sat wherever the layout had put it. They come out of the lid now, wherever it is. The vignette was also a circle measured against the short side of the window, which on any laptop meant a dark rectangle with a round hole in it; it takes the shape of your screen now. And the legendary god rays are no longer a screen-sized rectangle being spun round \u2014 which is exactly why you could see its corners sweep past." },
        { ico: "\uD83D\uDD32", head: "And the blue rectangle around the chest is gone.",
          text: "There was a thin blue outline in a rounded rectangle about four hundred pixels across, sitting over the whole ceremony, every single open. It was the keyboard focus ring \u2014 the game moves focus into the chest window when it opens, and the browser could not tell that you had got there with a mouse. Focus now lands on the window rather than on the chest, so it is only drawn for somebody who actually tabbed to it. Space and Enter still work exactly as before, wherever you are." },
        { ico: "\uD83C\uDFC5", head: "Word Rush and the Gauntlet have achievements. Forty-eight of them.",
          text: "Neither mode wrote a single number any achievement read, so four hundred Word Rush matches and a hundred Gauntlet runs completed precisely nothing. Both now have a full ladder: pangrams, clean rounds, chains, the biggest word you have ever pulled out of a honeycomb; depth, banked pots, the nerve to keep pushing, and the deepest run you have ever made without one wrong answer. Two prize cosmetics that existed but could never be won are what the top of those two ladders pays." },
        { ico: "\uD83E\uDE9C", head: "And nothing on the list tops out where you are standing.",
          text: "Eighty-seven new achievements in all, and the ones on top of the old ceilings go a long way past them \u2014 a thousand wins, a year-long daily streak, a hundred thousand words spelled correctly. Seven of them are a different shape entirely: they measure your WEAKEST mode, so the bar only moves when the thing you have been avoiding does." }
      ]
    },
    {
      version: "10.9",
      title: "The Ultra Chest is something you open, not something you watch",
      at: "2026-08-29T00:45:00Z",
      intro: "The best chest in the game cost 60,000 gold and then made you sit through three seconds of black screen before it would even show you the box. After that a bar filled itself in, on its own, and the loot arrived. You paid for the rarest moment in SpellBomb and got a cutscene with a progress bar. Every part of that has changed \u2014 and the room now waits long enough for you to actually read what you won.",
      notes: [
        { ico: "\uD83C\uDFAC", head: "The title card is gone. The chest is there from the first frame.",
          text: "\"ULTRA\" still lands across the screen, still with a different line under it every time \u2014 it just plays BEHIND the chest now instead of instead of it. Nothing to sit through, nothing to tap past, no black screen. The box is on the floor and taking your thumb before the words have finished arriving." },
        { ico: "\uD83D\uDD28", head: "And the seals come off because YOU take them off.",
          text: "It used to fill itself in four and a half seconds whether you touched it or not. Now it is twelve real hits: the chest kicks back on every one, the frame narrows as each of the three locks gives, and the last one goes with the whole room holding still. Walk away mid-open and it still finishes on its own \u2014 nothing is ever lost by not tapping \u2014 but it is a safety net now, not the show." },
        { ico: "\uD83D\uDC8E", head: "It pays like the endgame chest it is charging you for.",
          text: "An Ultra used to hand you a rare and a couple of uncommons more often than not, which is a Golden Chest with a longer cutscene. Epic-or-better is now a coin flip on every pull, and a legendary is better than one in nine \u2014 nothing else in the game is close, which is the whole argument for the price." },
        { ico: "\u2728", head: "A legendary does not end. It burns down.",
          text: "The rarest thing in the game used to be the loudest single frame in the cinematic and then the run carried on at exactly the pace a common gets. Now the room stays LIT: the word hangs, the card is held alone, and a slow train of light decays behind the whole summary for the next few seconds. Loud is not the same as rare. Rare is the part that outlasts your reaction to it." },
        { ico: "\u23F1\uFE0F", head: "Forty seconds on the results screen, in both modes.",
          text: "Twenty-one seconds had to cover the standings, the rewards card, the match stats and \u2014 on a good run \u2014 a whole chest opening on top of them. It didn't. Passed Bomb and Word Rush now both hold the room for forty. Play again is still right there the moment anybody wants it." },
        { ico: "\uD83E\uDD16", head: "The bots were beating you a bit too honestly.",
          text: "Every tier got faster AND sharper at the same time last patch and the two compounded. All three have come back down a step \u2014 lower accuracy, a wider think window before they commit \u2014 so the Durpee Bot is a tier a new player beats again and the Chad Bot is a wall rather than a formality." },
        { ico: "\uD83D\uDCDC", head: "The menu stops looking broken mid-round.",
          text: "It used to grey out seven of its eight rows, drop a padlock on each and then explain the padlocks underneath. Every one of those rows worked \u2014 tapping one asks whether you mean to forfeit. So the padlocks are gone, the rows are ordinary rows, and one line at the foot of the sheet says a round is running and what leaving costs." },
        { ico: "\uD83E\uDE91", head: "Two small things that were quietly awful.",
          text: "Someone joining the lobby made a scrollbar flash into the players panel and shove every row sideways for a third of a second \u2014 that was the arrival animation, not the list, and it no longer shows. And Latest Moments, opened, is now more than twice as tall: the log remembers twenty moments and you can finally read them without dragging a thumb through a peephole." }
      ]
    },
    {
      version: "10.8",
      title: "The round is the only room there is",
      at: "2026-08-28T23:59:00Z",
      intro: "A live game was the one thing in SpellBomb you could walk out of by accident. The shop, the vault, your profile and the ladder were all one tap away from the arena, and the room you left behind had no idea \u2014 it just watched a fuse burn down on somebody who had gone shopping. A match is seven other people waiting on you. It now behaves like one.",
      notes: [
        { ico: "\uD83D\uDCA3", head: "The round starts, and it comes and gets you.",
          text: "Wherever you are when the host hits start \u2014 halfway through the vault, reading the leaderboard, three screens deep in the shop \u2014 the match puts you on the board with everybody else and tells you that is what just happened. Word Rush players land on the honeycomb rather than in an empty bomb arena, which is where they used to be sent." },
        { ico: "\uD83D\uDD12", head: "And while it is running, that is where you stay.",
          text: "Every other screen is shut for the length of the match \u2014 shut, not hidden: the menu rows stay exactly where your thumb expects them, wearing a padlock, with a line saying why. Tapping your coins or your rank mid\u2011word does nothing but say \"later\", because a mis\u2011tap on a number in the corner should never be one button away from leaving a game." },
        { ico: "\uD83C\uDFF3\uFE0F", head: "There is one way out, and it asks first.",
          text: "Leaving a live round is a forfeit. You are asked \u2014 in a window that does not freeze the game underneath it, unlike the browser box that used to ask \u2014 and you are told the price: your seat goes to whoever is watching, the room is told you forfeited, and the coins, chest and Leader Points that land at the end of a match land without you. Keep playing is the button under your thumb, and it is what Escape means. Say no and the answer box takes the keyboard straight back, mid\u2011word." },
        { ico: "\uD83D\uDC40", head: "Watching is still watching.",
          text: "A spectator holds no seat, so nothing is waiting on them: they get dropped onto the board when a round begins, and they are free to wander off to the shop and back whenever they like." },
        { ico: "\uD83D\uDD0A", head: "Word Rush has a volume knob now.",
          text: "It never had one \u2014 the floating mute lives on the arena, the lobby, the Daily and the home screen, and turning the sound down meant walking to Settings. That was survivable until a rush match started holding you on your board for the whole minute. A screen you cannot leave has to carry its own volume." }
      ]
    },
    {
      version: "10.7",
      title: "The match settings stop hiding \u2014 the lobby says what you are about to play",
      at: "2026-08-28T23:40:00Z",
      intro: "Everything about the game you are about to play \u2014 the mode, the hearts, how fast the words turn evil, whether chaos is on \u2014 was behind one small grey button in the corner of the Players card. Most hosts opened it once. Most rooms never knew it was there, and \"what are we playing?\" got shouted across the table every single time. The controls have not changed. Where they live has.",
      notes: [
        { ico: "\uD83C\uDFAB", head: "The match is on the lobby now, not behind a button.",
          text: "There is a wide panel above the players list showing the match itself: the mode, and one tag for every setting in force \u2014 how many hearts, what it starts on, how fast it climbs, chaos, the word category. You can read the whole game from the lobby without opening anything. Tapping it still opens the full controls, and everybody can open it \u2014 if you are not the host it says VIEW instead of TUNE, and it is how you find out what you have been signed up for." },
        { ico: "\uD83C\uDF21\uFE0F", head: "And it tells you how brutal it is, in one bar.",
          text: "\"Evil growth, one heart, starts Hard\" is three facts and no feeling. Every setting now adds up to a single intensity bar that runs from CHILL through CASUAL, SPICY and BRUTAL to UNHINGED \u2014 and the whole panel glows the colour of wherever you have landed. Green room, easy night. Red room, you did that to yourselves." },
        { ico: "\u26A1", head: "Change one thing and the whole room sees it move.",
          text: "The bar slides to its new place, the panel flashes \u2014 hot if the match just got harder, cold if it got kinder \u2014 and every tag that actually changed lights up so you can see which ones moved. That happens on everybody's screen, not just the host's, whether or not their settings sheet is even open." },
        { ico: "\uD83C\uDFB2", head: "Roll a match.",
          text: "One button in the settings, for the host: hearts, turn style, starting level, growth and chaos, all rolled at once. It will not touch the mode \u2014 which game you are playing is a decision the room made out loud \u2014 but everything else is fair game, and watching the intensity bar swing somewhere nobody chose is the fastest way to stop playing 3 hearts / Normal / Normal for the rest of your life." },
        { ico: "\u2764\uFE0F", head: "And the controls are worth touching.",
          text: "Hearts are drawn as hearts \u2014 five of them, lit for what you have got \u2014 so taking one away empties a heart instead of counting down a number. Every setting has its own face, the option you have picked is the only lit thing in its row instead of a slightly different blue, and every tap sparks under your finger the instant you make it." }
      ]
    },
    {
      version: "10.6",
      title: "Word Rush: the film does not end \u2014 it becomes your board",
      at: "2026-08-28T21:00:00Z",
      intro: "Last update gave Word Rush a proper opening film. It was a good film and it ended like a banner: it faded out, and then a countdown appeared over a board that had been sitting there the whole time \u2014 which is exactly the thing the film was made to fix, two and a half seconds later. Nothing new has been added here. The seam between the film and the round has been taken out.",
      notes: [
        { ico: "\uD83E\uDDF2", head: "The seven letters fly into your actual board.",
          text: "The film does not fade any more. Its last act is to take the seven letters it just slammed into place and fly them onto the real honeycomb you are about to play \u2014 the real seats, at the real size \u2014 while the board comes up underneath to meet them. What dissolves is the picture. What is left is the thing." },
        { ico: "\uD83C\uDFA8", head: "And the match keeps the colour it was opened in.",
          text: "The opening rolls one of six palettes and it used to take it with it: two and a half seconds of one colour scheme, then sixty seconds of another. That roll now stays for the whole match. The centre letter, the clock, the fuse, the countdown, the rings and the word box are all the colours the letters arrived in, so every match looks like the film that opened it." },
        { ico: "\uD83C\uDFAC", head: "The letterbox stays down until GO.",
          text: "The black bars used to lift halfway through the film, so the screen changed shape before the thing they were announcing had happened. They now close once and hold \u2014 through the flight, through the 3\u00B72\u00B71 \u2014 and go up exactly once, on GO, which is also the moment you can start typing." },
        { ico: "\u26A1", head: "…and your board is not dealt to you twice.",
          text: "GO used to drop the seven hexes in from nothing, which was odd when the film had put them there four seconds earlier. If the film handed your board over, GO now lights it up from the centre outwards instead \u2014 the letter every word has to start with, first." },
        { ico: "\u23F1\uFE0F", head: "None of it costs you a millisecond.",
          text: "The flight is taken out of the film's own time, not out of your countdown \u2014 the wait in front of a round is exactly as long as it was. And every part of this only happens if a film actually played: skip it, join late, or turn on reduced motion and Word Rush is precisely the mode it has always been, right down to the honey." }
      ]
    },
    {
      version: "10.5",
      title: "Word Rush opens with a film \u2014 and it is about YOUR board",
      at: "2026-08-28T03:30:00Z",
      intro: "Word Rush used to start the way a form starts: a countdown appeared over a board that was already sitting there. The Gauntlet gets a film when it opens and Word Rush got a number, which is the wrong way round \u2014 the Gauntlet is a mode you unlock once a day, and this is the one you race your friends in. So a match now opens with a proper cinematic. It is not a title card: the seven letters you are about to play come out of a storm of letters and slam into their seats, the centre letter ignites, and the strip underneath tells you what is actually hiding in there.",
      notes: [
        { ico: "\uD83C\uDFAC", head: "A match opens with a film now.",
          text: "Letterbox bars close in, a storm of letters blows past, shockwaves go out from the middle, and the honeycomb assembles itself in front of you \u2014 then WORD RUSH lands over the top of it. It takes about two and a half seconds and any tap or key skips it." },
        { ico: "\uD83C\uDFAF", head: "It is about YOUR board, not about the mode.",
          text: "Those are the real seven letters, in the real seven seats you are about to play them in, with the real centre letter glowing gold in the middle. Underneath it tells you how many words are hiding in this board and how many pangrams. A cinematic that just says the name of the game over a picture of nothing is a splash screen \u2014 this one is a briefing, and because every board is different it has something new to say every single time." },
        { ico: "\uD83C\uDFB2", head: "It is never the same twice.",
          text: "The palette, the way the letters fly in (they slam, spiral, cascade, swarm or fold), the effect over the whole screen, the storm, the line at the top and the line at the bottom are all rolled fresh \u2014 over a thousand combinations before the wording is counted. A cinematic you have memorised is a loading screen." },
        { ico: "\u23F1\uFE0F", head: "And it never costs you a second of your round.",
          text: "The clock starts when the clock starts, whatever your screen is doing. So the film is given a deadline rather than a length: it takes the 3\u00B72\u00B71 out of the budget first and fits itself into whatever is left. Join late, load slowly, or come back into a round already running and it simply does not play \u2014 you get the countdown exactly as before. Half a cinematic is worse than none." },
        { ico: "\uD83D\uDD0A", head: "And the board tunes up in front of you.",
          text: "The opening is scored on the same instrument the board is played on \u2014 the seven letters land on the exact notes those seats will keep for the whole round. By the time you type your first letter you have already heard it." }
      ]
    },
    {
      version: "10.4",
      title: "Word Rush: the box tells you what a word is worth before you send it",
      at: "2026-08-28T01:20:00Z",
      intro: "Typing in Word Rush was neutral \u2014 you assembled letters in silence and found out what happened after you pressed enter. Now every keystroke looks forward: the box shows what the word you are building would pay, warms up as it gets bigger, and turns gold the instant you have used all seven letters. Nothing about the game itself has changed \u2014 the scoring, the board and the rules are exactly what they were. It is the same minute, with the anticipation that was always implied by the scoring curve finally made visible.",
      notes: [
        { ico: "\uD83D\uDCB0", head: "The box shows what you are typing is worth.",
          text: "Four letters says +10. Eight says +80. And while a combo is running it shows the multiplied number, so you can watch the same word become worth more because you are hot. It is pure arithmetic on the letters YOU typed \u2014 it knows the points table, it does not know the answer list, so a real word and a made-up one of the same shape show exactly the same number. It cannot tell you whether a word exists, only what a word of that size would pay." },
        { ico: "\uD83D\uDC1D", head: "And it tells you when you are ON a pangram.",
          text: "The moment your word contains all seven letters the whole box goes gold and starts breathing, and the readout says PANGRAM with the full jackpot already included. Realising you are sitting on one is the best moment the mode has, and it no longer has to wait for you to press enter to find out." },
        { ico: "\uD83C\uDFAC", head: "The round now arrives instead of being retyped.",
          text: "The countdown before a round was rebuilding itself eight times a second, which meant nothing on it could ever animate \u2014 the number was being retyped rather than landing. It is built once now: each number punches in, the board is dealt into place on GO, and the intro tells you what is actually in the board you are about to play (how many words, how many pangrams)." },
        { ico: "\uD83D\uDCA5", head: "And the minute has two ends.",
          text: "At 0:00 the board shuts \u2014 the hexes fall back one after another from the last one to the first, mirroring the way they were dealt in. The round now reads as a thing that started and finished rather than a screen that stopped accepting input." },
        { ico: "\uD83D\uDCE2", head: "The announcer joined the band.",
          text: "The banner across the top was borrowing sound effects from three other parts of the game \u2014 a chest unlock for a pangram, a bomb warning for danger. Each kind of announcement now has its own short cue in the same key the board is being played in, and each one is a SHAPE you learn: a jackpot rises and opens, danger falls onto a floor, and the tense one deliberately never resolves." }
      ]
    },
    {
      version: "10.3",
      title: "Word Rush: something to chase when you are losing, and a room you can feel",
      at: "2026-08-27T23:40:00Z",
      intro: "Most people in a sixty-second race are not winning it, and Word Rush had almost nothing to say to them. The ladder \u2014 the private climb from Warming Up all the way to LEGENDARY \u2014 existed, but it was six characters of grey text in the corner of a header, so nobody was chasing it. It is now a proper rail with the next rung and the exact points to it, and it sits next to the scoreboard where you can actually see it. The other change is about the worst fifteen seconds in the mode: the ones where you cannot see a word. The room is not idle in those seconds, and now you can feel it.",
      notes: [
        { ico: "\uD83E\uDDD7", head: "The ladder is a real thing now, and it tells you the number.",
          text: "WICKED \u2014 GENIUS IN 105. That is a goal. \u201CWicked\u201D on its own was a word. The bar fills through the rung you are currently on rather than across the whole board, so there is always a finish line close enough to sprint for, and climbing one is now an event with a sound, a flash and a line across the screen instead of a label quietly changing. It measures you against the BOARD, not the other players \u2014 which is the point: you can be dead last and still be having a LEGENDARY minute." },
        { ico: "\uD83D\uDC40", head: "You can feel the other players finding words.",
          text: "Every word somebody else lands now pulses their row on the scoreboard. It was always there as a number quietly ticking up in a list nobody watches; now it is something you notice out of the corner of your eye while you are stuck. Still a count and never a letter \u2014 nobody learns what anyone found until the round ends. It just means the seconds where you cannot see a word are full of other people finding them." },
        { ico: "\u2694\uFE0F", head: "Overtaking somebody is finally an event.",
          text: "\u201CYOU PASSED BOB!\u201D \u2014 by name. Taking the lead outright gets its own headline. And it works in the other direction too, because being passed is the reason to keep typing: \u201CMIA JUST PASSED YOU\u201D. Previously the only sign was a small #2 quietly becoming a #3 in the corner." },
        { ico: "\uD83D\uDD22", head: "Your score climbs instead of jumping.",
          text: "It used to snap from 340 to 395, which tells you the number changed and nothing else. It now rolls up over a third of a second \u2014 and a fast run reads as one continuously climbing number rather than a series of jumps, because a new word takes over the count already in progress instead of restarting it." },
        { ico: "\uD83D\uDCA5", head: "A really big word takes over the screen.",
          text: "Seven letters or more and the word itself is thrown across the middle of the board for half a second. Only seven-plus \u2014 a flourish you see every few seconds stops being a flourish and becomes the background." },
        { ico: "\uD83D\uDCF3", head: "Your phone feels all of it.",
          text: "A find is a tap that scales with the word, a new combo rung is a double-tap, losing a big combo is the feeling of something letting go, a pangram is a five-beat thump, and the last three seconds each get their own. Rides the same Screen shake setting as everything else, so turning that off turns this off." },
        { ico: "\uD83D\uDCD0", head: "…and the ladder actually fits on your phone.",
          text: "Two layout bugs went with it: the scoreboard strip was quietly forcing its own panel wider than the screen on a phone, and in the ladder the points-to-next-rung was the bit being squeezed to nothing when space ran short \u2014 keeping the label and throwing away the goal, which is exactly the wrong way round." }
      ]
    },
    {
      version: "10.2",
      title: "Word Rush had no sound at all. Now the board is an instrument.",
      at: "2026-08-27T21:15:00Z",
      intro: "Start with the embarrassing part: Word Rush has been completely SILENT since it shipped. Not quiet \u2014 silent. Every sound in the mode sat behind a check that could never be true, so the keystrokes, the finds, the pangram, the countdown and the explosion all did nothing, and nothing ever went wrong loudly enough for anyone to notice. That is fixed. And rather than just switching the old sounds back on, the whole mode has been rescored around one idea: the honeycomb is an instrument, and you are playing it.",
      notes: [
        { ico: "\uD83D\uDD07", head: "The mode was silent. That was a bug, not a style.",
          text: "Every line of audio in Word Rush was written as \u201Cif the sound system exists, play this\u201D \u2014 and the way it asked for the sound system always came back empty. So the check never passed, the sound never played, and nothing ever threw an error to tell anyone. If you played Word Rush and thought it felt flat: it was, and you were right." },
        { ico: "\uD83C\uDFB9", head: "Every letter on the board is now a note.",
          text: "The six outer letters climb left to right, top to bottom, and the centre letter is the low root underneath them \u2014 because it is the letter every word has to start with. Tap or type a letter and you hear its note. Hunting for a word is now something you are audibly doing instead of silence with a verdict at the end of it. This only works because there is no shuffle: a letter that never moves can own a note that never moves." },
        { ico: "\uD83C\uDFB6", head: "Your word is played back as a tune.",
          text: "Land a word and the board plays it: its own letters, in the order you spelled them, in time with the light running across the honeycomb. TAIL and PLATINUM are different tunes. Nobody wrote either of them \u2014 you did, by finding them. Longer words play faster, land harder and finish on a bell, so a nine-letter word is audibly an event and a four-letter word is a heartbeat." },
        { ico: "\uD83C\uDFB2", head: "No two boards sound the same.",
          text: "Every board rolls its own instrument \u2014 mallet, glass, harp or music box \u2014 plus its own key and its own way of spreading a word out in time. It is rolled from the board itself, which means everyone in the room is playing the same instrument at the same moment, and the board you played on Tuesday sounds like that board again. The roll changes how a board is played and never how loud it is." },
        { ico: "\uD83D\uDCA5", head: "A pangram is the whole board struck at once.",
          text: "Which is exactly what a pangram is. All seven letters as one chord, a floor under it, and a tower of bells over the top \u2014 and the honeycomb itself blows apart and springs back. It is the loudest thing in the mode and the only thing allowed to be." },
        { ico: "\u274C", head: "Being wrong now tells you HOW you were wrong.",
          text: "Five mistakes, five different sounds, each one about its own mistake. Forgot the centre letter? You get the centre letter played back at you \u2014 the rule, learned in the time it takes to be told off for breaking it. Used a letter that is not on the board? No note at all, because that letter is not on this instrument. Already found it? The same note twice. All of them quiet: the clock is punishment enough." },
        { ico: "\u23F1\uFE0F", head: "The last ten seconds are a countdown you can hear.",
          text: "One note per second, climbing as the number falls, in whatever key the board is in \u2014 so the end of a round resolves upward instead of rattling. The last three seconds get a thump under them." },
        { ico: "\u2728", head: "One ring per word, and never more than three.",
          text: "A found word throws a single ring out of the honeycomb, sized by what it was worth, and it is gone in half a second. That is the only new thing on screen, on purpose: the pop already says the number, the chip already says the word, the board already says the letters. Fast players never end up with more than three on screen at once." }
      ]
    },
    {
      version: "10.1",
      title: "Word Rush: one board for everybody, and a combo you can watch running out",
      at: "2026-08-27T18:30:00Z",
      intro: "Word Rush was a good minute that did not feel like anything. Two changes, and they pull in the same direction. The Shuffle button is gone \u2014 the seven letters now sit in the same seven places on every screen in the room, all round, which is the entire reason it is fun to lose to the person sitting next to you. And the streak has become a real COMBO: it has a name at every rung, it climbs a note every time you land another word, and the meter is no longer \u201Chow long is your streak\u201D but HOW LONG YOU HAVE LEFT \u2014 draining, in front of you, toward the second it dies.",
      notes: [
        { ico: "\uD83D\uDD00", head: "Shuffle is gone, and that is the feature.",
          text: "Everyone gets the same seven letters \u2014 that was always the pitch \u2014 but a shuffle button quietly made it untrue: the moment two people\u2019s honeycombs read differently, \u201Chow did you not see that in the top-left\u201D stops being a sentence anybody can say. The board now arrives in one order and stays in it, for the whole room, for the whole round. Same letters, same seats, same options. Nothing to re-roll, so nothing to wonder whether you should have re-rolled." },
        { ico: "\uD83D\uDD25", head: "Every rung of a combo has a name now.",
          text: "Two words back to back is NICE. Then SWEET, ON FIRE, BLAZING, UNREAL, UNSTOPPABLE, and at nine, SPELLBOUND. The badge slams in over the board in that rung\u2019s own colour, and the whole screen runs hotter as you climb. The naming deliberately starts one rung BELOW the points \u2014 you are told you have started something before it pays, because that is the moment worth chasing." },
        { ico: "\u23F3", head: "The combo bar is time, not score.",
          text: "It used to fill up as your streak got longer, which is a scoreboard \u2014 it only ever went up, and then one day your multiplier was just gone. It is now the window you have left: full the instant a word lands, draining every frame, red and flashing in the last fifth. It counts down against the room\u2019s own clock, so it runs at exactly the same speed on a phone on a train as it does on a desktop." },
        { ico: "\uD83D\uDC94", head: "And when a combo dies, you are told.",
          text: "It used to vanish in silence, which reads as a bug rather than as something that happened to you. Losing a run of four or more now gets a falling two-note sting \u2014 the only sound in the game that goes down \u2014 and a line across the screen naming what you just lost. Time running out at 0:00 does not count: you did not lose that one, and the game no longer pretends you did." },
        { ico: "\uD83C\uDFB5", head: "A combo climbs a scale, so you can hear how deep you are.",
          text: "Every word in a run steps up exactly one note, with a bell hung over the top from ON FIRE and a floor put under it at UNREAL. It is countable by ear: the fourth word audibly IS the fourth. And the honeycomb itself now lights up letter by letter through the word you just found, in the order you spelled it." },
        { ico: "\uD83D\uDCE2", head: "The room hears your streak by the same name you do.",
          text: "The announcer used to shout \u201COn fire \u2014 6 in a row!\u201D at everybody regardless of what your own screen said. It now calls the actual rung: if your badge says UNREAL, that is the word the room gets." }
      ]
    },
    {
      version: "10.0",
      title: "Open everything actually opens everything, and the Ultra Chest arrives",
      at: "2026-08-27T02:10:00Z",
      intro: "Two things. \u201COpen all at once\u201D was quietly broken \u2014 it opened the first pile and then stopped, and the rest of your loot only turned up when you refreshed the page. That is fixed: the whole vault now goes to the server as a single request and comes back as a single opening. And the Ultra Chest has stopped behaving like every other chest. It gets announced, it gets three locks, it gets a silence, and then it gets out of the way. Also: it no longer asks you \u201Care you sure\u201D when you buy one.",
      notes: [
        { ico: "\u26A1", head: "Open all at once now opens all of it, at once.",
          text: "It used to send one request per chest tier, back to back, and the server\u2019s flood guard threw away everything after the first one \u2014 so the run stalled, the cinematic never played, and you only saw what you had won after reloading the page. Nothing was ever lost (it was banked the moment it rolled) but you had to go looking for it. The whole vault is now one request and one opening: every lid on the same frame, the entire haul on one screen." },
        { ico: "\uD83C\uDF00", head: "The Ultra Chest arrives before it opens.",
          text: "The screen goes black, the frame narrows, and the chest is named before you ever see it \u2014 with a different line above the name every single time. Then it drops in and lands. It takes about three seconds and any tap skips it, but the first time you open one it should be obvious you are not opening a Bronze." },
        { ico: "\uD83D\uDD10", head: "Three locks, not a loading bar.",
          text: "An Ultra charge is now a countdown you can hear: three seals, broken one at a time, each one lower and louder than the last, with the room getting darker between them. The hint under the chest tells you how many are still holding. Hammering it gets you there faster \u2014 it does not get you fewer locks." },
        { ico: "\uD83E\uDD2B", head: "Then everything stops.",
          text: "Right before the lid goes, the music cuts to nothing, the screen shuts down to a pinhole, and a heart beats twice in the gap. It is three quarters of a second of deliberate silence, and it is there so the lid coming off lands like something breaking rather than something finishing." },
        { ico: "\uD83D\uDCA5", head: "A legendary gets its name said out loud.",
          text: "Pull an epic or better out of any chest and the rarity is thrown across the whole screen in its own colour while the card is held alone, lit, at full size, with the room frozen behind it. Better cards are also heaved out of the chest rather than flicked \u2014 a legendary travels slower and settles heavier than a common, and takes longer before the next card is allowed to follow it." },
        { ico: "\uD83D\uDED2", head: "Buying an Ultra Chest no longer asks twice.",
          text: "The endgame chest is the one thing on the shelf you save 60,000 gold FOR, and it was answering that with a browser dialog asking whether you were sure. It is gone. The price is on the button, your gold is in the header, and the only check left is the one that stops you spending money you do not have. Every other chest keeps its receipt, because a stack of ten Goldens is a slip of the finger rather than a decision." }
      ]
    },
    {
      version: "9.9",
      title: "Opening a chest, cleaned up and played live",
      at: "2026-08-26T23:15:00Z",
      intro: "Opening a chest is the best thirty seconds the game has, and it had a black bar sitting across the bottom of it and a soundtrack you had already heard. Both are fixed. The bar is gone \u2014 it only appears now if there is genuinely something scrolling underneath it, and when it does it is a small piece of glass under the button rather than a slab across the screen. And every chest is now PLAYED rather than replayed: the key, the chord, the instrument the cards land on, what the seal is made of, which way the gold pours \u2014 all of it is rolled fresh for every single opening.",
      notes: [
        { ico: "\uD83E\uDDF9", head: "The black bar is gone.",
          text: "The Done button had a near-black scrim painted behind it on every open, whether or not there was anything to scroll \u2014 a piece of furniture parked in the middle of the best moment in the game. It now appears only when the haul is actually taller than the window, and it is a rounded piece of frosted glass hugging the button instead of a bar spanning the stage." },
        { ico: "\uD83C\uDFB5", head: "No two chests sound the same any more.",
          text: "Every opening picks its own performance before the first frame: which degree of the scale the payoff sits on, whether the final chord is struck from the bottom, dropped from the top, spread wide or hit all at once, whether the cards land on a mallet, on glass or on a harp, and whether the seal is wood, metal or something crystalline shearing. About one opening in eight adds a high shimmer at the end that the others do not get." },
        { ico: "\uD83C\uDFC6", head: "The chest now tells you what you actually got.",
          text: "The line under the chest title spent the whole cinematic saying \u201C1 of 3\u201D and then went on saying it through the payoff. At the end it now names the best thing in the chest \u2014 LEGENDARY PULL, PRIZE PULL, or plainly \u201Cduplicates, paid out in gold\u201D when that is what happened \u2014 in that thing's own colour." },
        { ico: "\u23F3", head: "The good cards make you wait for them.",
          text: "A common card follows the last one straight away. A legendary is held back nearly a quarter of a second longer, so it lands a beat after your ear expects it. The reveal takes exactly as long as it always did \u2014 it just spends its time where the value is." },
        { ico: "\uD83D\uDCF3", head: "Your phone feels the lid come off.",
          text: "The seal, the lid, every rare-or-better card and the finale each get their own pulse on a phone, scaled by the same number the flash and the screen shake are \u2014 a bronze common is a tap, an ultra legendary is a three-beat thump. Rides the Screen shake setting, so turning that off turns this off too." },
        { ico: "\uD83C\uDF11", head: "And the room actually goes dark now.",
          text: "You could read the home screen's buttons straight through the chest cinematic. Everything behind the stage is now pushed down to a suggestion of a room, so for those few seconds the chest is the only thing on screen. Rare and better cards also catch one pass of light as they land." }
      ]
    },
    {
      version: "9.8",
      title: "The Gauntlet leaves the menu, arrives like a film, and pays in chests",
      at: "2026-08-26T21:30:00Z",
      intro: "The Gauntlet was a tab you could open before you had earned it \u2014 a locked door sitting in a menu that already had too many things in it. It is not a tab any more. Finish today's Daily and the mode appears underneath your result, right where you are standing, with a full-screen ignition that is different every single time it fires. And it pays in CHESTS now: a ladder of eight of them, every rung once a day, published before the run instead of after it.",
      notes: [
        { ico: "\uD83D\uDEAA", head: "One fewer tab. The Daily is the only door.",
          text: "The Gauntlet has left the menu. It lives inside the Daily Challenge now, directly under today's result \u2014 and it is not hidden behind a locked card you can stand and look at, it simply is not on the page until today's Daily is done. Finish the Daily and it is there. That is the whole deal, and it is worth playing seven words for." },
        { ico: "\uD83C\uDFAC", head: "It arrives like a film, and never the same one twice.",
          text: "Opening the Gauntlet fires a full-screen ignition: a storm of letters, shockwaves, letterbox bars and a title that slams, glitches, shatters or spins its way in. The palette, the treatment, the screen effect, the tagline and the sound are all rolled fresh every time, out of hundreds of combinations, so it never becomes a loading screen. Any press skips it, and there is a \uD83C\uDFAC button if you want to see it again." },
        { ico: "\u26A1", head: "Been in already? Then you get the short version, and a better screen.",
          text: "The second time you open it in a session you get a fast re-entry beat instead of the whole show \u2014 and the screen underneath is denser to make up for it: today's chest ladder, what is still on the table, and a recap of your last run. The satisfaction on the first visit is the fireworks. On the fifth it is a screen that already knows you and gets out of the way." },
        { ico: "\uD83C\uDF81", head: "Chests are the payout now, not a coin trickle.",
          text: "The mode used to pay one chest, on one condition. It pays a ladder of eight now: clearing floor one, depth 10, 15, 25 and 40, a new personal best, banking a pot you pushed three floors, and getting to depth 15 without a single miss. Every rung is once a day and the screen tells you which ones are still open BEFORE you press start \u2014 and during the run it tells you how many words away the next one is." },
        { ico: "\uD83D\uDD01", head: "Enter on an empty box says the word again.",
          text: "Under a five-second clock the reflex when you did not catch the word is to hit the one key your hands are already on. That used to answer you with a message telling you to type something first, which cost you the second you spent reading it. It re-speaks the word now. Enter with something in the box still submits, exactly as before." },
        { ico: "\uD83D\uDCF1", head: "And a live run owns the screen.",
          text: "While the fuse is burning, the Daily's own cards get out of the way and the banner shrinks to a strip, so the answer box is never pushed below the fold at the exact moment you need to be typing into it. The reckoning at the end replaces the menu instead of hiding underneath it." }
      ]
    },
    {
      version: "9.7",
      title: "The Daily opens a door, your rival gets a name, and coming back is worth something",
      at: "2026-08-26T18:00:00Z",
      intro: "Three things, all pointed at the same problem: SpellBomb was best with friends and thin without them. Finishing the Daily now unlocks THE GAUNTLET \u2014 a solo run that gets harder every five words and asks you one question over and over: bank what you are holding, or push deeper? You can pin one player from the Leaderboard as your rival and hear about it when they pass you. And if you have been away, there is something waiting when you get back. No timer on it, no catch, nothing expiring.",
      notes: [
        { ico: "\uD83D\uDD25", head: "THE GAUNTLET \u2014 finish the Daily, and the real solo mode opens.",
          text: "Seven words and ninety seconds is the warm-up. The Gauntlet is the rest of the night: one word at a time, three lives, words that get harder and a clock that gets shorter every floor. Your best depth is the score, and it is the only thing you are really playing against." },
        { ico: "\uD83C\uDFE6", head: "Every five words, one question: bank or push?",
          text: "Correct answers pile into a POT. Every five words you clear a floor and choose \u2014 bank it, and it is yours for good, or push deeper and the pot grows by half right there in front of you. Lose all three lives and the pot is gone; everything you banked is safe. That decision is the whole mode, and being brave is worth more the better you spell." },
        { ico: "\uD83D\uDD25", head: "Heat, ranks, and a word that explains itself when it kills you.",
          text: "Every word in a row is worth more than the last, up to triple. Get deep enough and the results screen stops calling you Fuse Fodder and starts calling you things like Dictionary Diver and Gauntlet Ghost. And when a word finally gets you, it tells you what it meant \u2014 which is the least it can do." },
        { ico: "\uD83D\uDCCC", head: "Pin one rival. Just one.",
          text: "Open anybody on the Leaderboard and make them your rival. Next time you come back, one line tells you what they did while you were gone \u2014 whether they passed you, whether you passed them, and exactly how far apart you are now. They are never told, it is not a friend request, and you can unpin them the moment you beat them." },
        { ico: "\uD83D\uDC4B", head: "Been away? There is something waiting.",
          text: "Come back after a few days and there is a chest and some gold sitting there, and the longer you were gone the better it is. If you had a Daily streak going, it is on ice \u2014 a freeze you can spend whenever you like to pick it back up where it left off. No countdown, no last chance, nothing expiring while you read this. It will still be there in March." },
        { ico: "\uD83E\uDDCA", head: "And nothing here can take anything away from you.",
          text: "The Gauntlet costs nothing to enter and cannot lose you gold you already had \u2014 only the pot you chose to risk, in a run you chose to start. Gauntlet gold has a daily ceiling and the screen tells you what is left before you hit it, not after. Records keep counting either way." }
      ]
    },
    {
      version: "9.6",
      title: "The whole game moves into one room, and every screen gets its own light",
      at: "2026-08-25T23:15:00Z",
      intro: "Last week the Leaderboard got a house band. This week the band plays everywhere. Every sound in SpellBomb \u2014 all eighty-nine of them \u2014 now shares one acoustic space, which is the single thing that stops a dry little click next to a big reverberant fanfare sounding like two different apps stitched together. The four moments that were still cheap arcade jingles (the victory fanfare, the chest payoff, the coin cascade, the tab flick) have been re-scored for real instruments. And every screen now arrives as ITSELF: its own cue, its own colour, its own weather, its own wash of light.",
      notes: [
        { ico: "\ud83c\udfdb\ufe0f", head: "One room, for everything.",
          text: "Every sample in the game is now placed in the same space \u2014 a hint of it on a button, half of it on a fanfare \u2014 so the whole game sounds like it is happening somewhere instead of like a folder of sound files. Three families are deliberately left completely dry, because reverb on a timing cue is not a mix decision, it is a bug: the fuse tick you are counting, the typing tick under your finger, and the letter feedback that answers a keystroke mid-word." },
        { ico: "\ud83d\udeaa", head: "Every screen arrives as itself.",
          text: "Nine screens used to share one flat whoosh, which is most of the reason walking around the game felt like paging through a single document. They each have their own arrival now, all in the same key so it never sounds like changing radio station: the Shop is low and wide, Reward Drops is a bright cluster that sparkles off the top, the Daily climbs because the Daily is a climb, and Settings is two small taps and nothing else \u2014 the screen you open to turn things DOWN should not shout on the way in." },
        { ico: "\ud83d\udca1", head: "\u2026and every screen has its own light.",
          text: "Each room now has a colour of its own, and everything on screen agrees about it: the fog behind it, the wash of light that blooms up as it arrives, the sweep across its title, the glow that follows your cursor across a wall of cards, and the sparks that come off every tap. Gold in the trophy room, green over the drops, purple on the shelf." },
        { ico: "\ud83d\udd25", head: "A run of correct answers CLIMBS.",
          text: "The oldest trick in games and SpellBomb did not have it. Every consecutive word you get right takes the next step up the scale, so the fourth one in a row is audibly a bigger deal than the first \u2014 and at the top of the ladder the note stops climbing and the room opens up instead, which is how you keep escalating without eventually playing a dog whistle." },
        { ico: "\ud83c\udfc6", head: "Winning sounds like winning.",
          text: "The victory fanfare was three oscillators and a delay. It is a real one now: a swell, a drum, struck bells and a chord that resolves \u2014 and first place is the only cue in the game that plays a full major chord at that volume. Second and third are the same shape in lower keys. Sixth place still gets a quiet fall that resolves nowhere, because a results screen should not applaud a sixth place." },
        { ico: "\ud83d\udc8e", head: "Chests pay out in proportion, and gold pours as a melody.",
          text: "The chest ceremony's two payoff moments were the last raw oscillators in the game's biggest reward. Rarity now decides how much of the chord is voiced and how long the room is allowed to ring, a haul of cards climbs instead of hammering one note, and a cascade of coins is a run up the scale with the last one left ringing \u2014 real metal on top, actual music underneath." },
        { ico: "\u2696\ufe0f", head: "And the words getting harder finally moves the floor.",
          text: "A tier change used to be one sample. Going up is a riser that lands with weight under it; coming back down is the same gesture inverted and quieter, because nobody needs a fanfare for relief." }
      ]
    },
    {
      version: "9.5",
      title: "The trophy room stops sounding like a toy, and every name on it opens",
      at: "2026-08-25T21:30:00Z",
      intro: "The Leaderboard was fifty rows of text you could look at and nothing else, under a little arcade jingle that did not sound like the rest of the game. Both halves of that are fixed. Every rank on the board is now something you press \u2014 podium, row, or your own card at the bottom \u2014 and the person behind it opens: their look, their real numbers, how far ahead of you they are and exactly how far they are from the rung above them. And the whole screen was re-scored: a proper fanfare with a room around it, a note pitched to each rank as you run down the list, and a champion whose medal lands last.",
      notes: [
        { ico: "\ud83c\udfc6", head: "Press any rank. The speller opens.",
          text: "Their avatar, frame and title at full size, their Leader Points, wins, games, win rate and best streak, and two lines that are the whole reason you looked: how far they are from the rank above them, and how far they are from you. \u2191 and \u2193 walk the board from inside the card, so \u201cwho is beating them?\u201d never means going back to the list." },
        { ico: "\ud83d\udccd", head: "Find me.",
          text: "One button that scrolls the board to you and lights your row up \u2014 whether you are on the podium or #1,384. The line under the tabs always says how many spellers are ranked and where you sit among them, and if you are not on the board at all it says exactly why." },
        { ico: "\ud83c\udfb5", head: "It sounds like a game now, not a toy.",
          text: "The old fanfare was three oscillators playing a major chord, with eight copies of the same little blip rattling underneath it. It has been re-scored from scratch: struck bells, a warm bed, a real room around them, and a chord that resolves half a second late instead of announcing itself. The eight blips are three \u2014 bronze, silver, gold \u2014 arriving bottom-up so the medals climb to the champion." },
        { ico: "\ud83c\udfb9", head: "The board plays as a ladder.",
          text: "Every rank has its own note, pitched by position, so running the cursor down the list plays a descending run and coming back up climbs. Everything on this screen \u2014 the hovers, the tabs, the card, the Find me ping \u2014 is in one key, which is why two of them landing together sounds like a chord instead of a mess." },
        { ico: "\u2328\ufe0f", head: "Walkable with a keyboard, readable with a screen reader.",
          text: "Arrow keys move up and down the board by RANK (the podium is laid out 2\u20131\u20133, so that matters), Home and End jump to the top and the bottom, Enter opens a card and Escape closes it. Every rank reads out as one sentence." },
        { ico: "\u2728", head: "\u2026and the medal is a toy, on purpose.",
          text: "The one thing on the card that does nothing useful: press the medal and it throws its own sparks and plays that place\u2019s landing note again. Gold, silver and bronze each sound like themselves." }
      ]
    },
    {
      version: "9.4",
      title: "The lobby holds still, and the whole vault opens on one frame",
      at: "2026-08-22T20:10:00Z",
      intro: "Two things that were making you wait. The lobby was a page you scrolled \u2014 a room code, a seat meter, six chips explaining a game you were already in, and then a short Players card sitting next to a tall stack of host controls, which is why the two halves never looked like they belonged on the same screen. It fits the window now: one centred column, the roster in the middle of it, the start button always in the same place, and the host controls one button away instead of permanently in the way. And \u201cOpen everything\u201d finally means everything: every chest you own goes on stage together and every lid leaves on the same frame.",
      notes: [
        { ico: "\ud83e\uddf9", head: "The lobby fits on the screen. All of it.",
          text: "No scrolling to find the start button, on any window worth having. Every row is measured against the viewport rather than against its own content, and the roster is the one part that gives \u2014 a full room of eight scrolls inside the Players card instead of pushing the start button off the bottom of the page." },
        { ico: "\ud83e\ude91", head: "Eight seats, drawn as a table.",
          text: "The roster is two columns now, so a full room is a block of four rows sitting centred under the seat meter instead of a five-hundred-pixel ladder down one side of the screen. The open seats fill the same grid, which is what makes a half-empty room look like a table with places still set at it." },
        { ico: "\u2699\ufe0f", head: "Host settings moved into their own sheet.",
          text: "They were a second column, permanently open, about three times the height of the thing next to them \u2014 the actual reason the lobby never balanced. Same controls, same order, same live ticket writing out the match in plain English; they just wait behind one button now. Everyone in the room can open it to read what the host has set." },
        { ico: "\ud83d\udcd6", head: "The how-to-play chips are gone.",
          text: "Nobody reads a manual in a room they are about to play in, and the game teaches itself in the first thirty seconds anyway. That is a third of the old lobby's height back." },
        { ico: "\u26a1", head: "Open everything opens everything AT ONCE.",
          text: "It used to be a queue: charge a chest, break it, read it, press Open next, and do that once per tier \u2014 about a minute of the same four beats for loot that was already yours before the first lid moved. Now the whole vault goes on stage together, one charge heats every chest, every lid leaves on the same frame, and the entire haul lands in one wall of cards with one running total under it." },
        { ico: "\ud83c\udfc6", head: "\u2026and it is louder the more you open.",
          text: "A salvo gets the finale \u2014 the flash, the shockwave, the confetti \u2014 whatever the individual rolls were, because emptying the vault in one gesture is an ending. Opening a single chest is exactly as loud as it always was." }
      ]
    },
    {
      version: "9.3",
      title: "The lobby answers back, and you can finally see how fast you spell",
      at: "2026-08-22T18:30:00Z",
      intro: "Two screens got the same treatment: everything on them that was sitting still now moves when you touch it. The lobby deals its room code out, fills its seats in front of you, explains what every host setting actually does, and writes the match you are about to play in plain English above the controls that build it \u2014 and when the host changes something, the whole room sees it happen instead of finding out when the words get hard. In the game, the two numbers SpellBomb has quietly been measuring since forever \u2014 how fast you type and how much of it you get right \u2014 are on screen while they still matter, in one thin line above the box you type in. And an explosion finally gets a second to land: the correct spelling stays up long enough to read before the next word is spoken.",
      notes: [
        { ico: "🔢", head: "The room code is huge, it deals itself out, and tapping it copies it.",
          text: "It used to be four characters of small text pinned to the top-right corner of the lobby \u2014 which, on a desktop, is exactly where the floating volume control sits, so it was painted underneath it and could not be read OR clicked. It has its own band now, next to the share link, one tile per character flipping in as the room opens. Tap it and it copies, and the button itself says so." },
        { ico: "🪑", head: "You can see the room filling up.",
          text: "Eight seats, drawn as eight seats: a meter that lights one per player, a count, and the places nobody is in yet sitting in the roster breathing quietly. Under it, one line that always answers the only question a lobby raises \u2014 whether it is waiting on more people, on the host, or on you." },
        { ico: "\u2699\ufe0f", head: "Every host setting says what it does.",
          text: "\u201cEvil growth\u201d told a returning player everything and a new one nothing at all. Every option now carries a sentence, rewritten the moment the choice changes \u2014 so tapping through them is how you find out what this game can be, instead of something you did once and never touched again." },
        { ico: "🎫", head: "\u2026and the match is written out before you start it.",
          text: "Above the controls, the match they add up to, in the room\u2019s own words: mode, hearts, starting level, growth, chaos, word pack \u2014 and a verdict on the whole thing. Set one heart and Evil growth and it tells you, flatly, that this is not a party game any more." },
        { ico: "📢", head: "When the host changes something, the room finds out.",
          text: "It used to be invisible: the host could flip the whole match to Evil and nobody else knew until the words started biting. The row that moved flashes on everybody\u2019s screen, the ticket reacts, and anyone who is not the host is told in words what just changed." },
        { ico: "\u2328\ufe0f", head: "Your words per minute and your accuracy, while you are still spelling.",
          text: "One thin line above the answer box: how fast the person with the word is typing it, and how much of what they have sent this match was right. Your own speed is measured in your own browser off your own keystrokes, so it moves under your fingers with no delay. Everyone else\u2019s comes from the server, which is the only measurement anybody can trust. It brightens while letters are landing and goes quiet between rounds \u2014 it is a readout, not another thing shouting at you." },
        { ico: "\u2b50", head: "Spell one cleanly and fast, and it tells you how fast.",
          text: "A word you get RIGHT floats the speed you spelled it at, once. Beat your own best and it comes back gold. Every player card carries their own speed for the match in its corner, and at the end of it the results name the fastest fingers and the cleanest speller alongside the streaks." },
        { ico: "💥", head: "An explosion gets a second to land.",
          text: "The reveal card puts what you wrote next to what it should have been \u2014 and for a second and a bit, nobody could read it, because the next word was already being spoken over the top. The room now holds still for a beat longer after a boom. Long enough to read all four things and groan about them; short enough that nobody reaches for their phone." },
        { ico: "📐", head: "The word-category picker no longer sits on top of its own label.",
          text: "Seventeen buttons in one row won that argument outright, squeezing \u201cWord category\u201d to nothing and painting straight over it. The row wraps now, everywhere, down to a 360-pixel phone." }
      ]
    },
    {
      version: "9.2",
      title: "The shop gets a display case, and Word Rush stops arguing with you",
      at: "2026-08-22T04:00:00Z",
      intro: "Two rebuilds and a pile of things that were quietly driving people mad. The shop is a different room now \u2014 one shelf that scrolls instead of four pages of clicking, every card the same size on every tab, everything sorted rarest-first, and a display case that blows an item up to fill the screen and tells you exactly how much more gold you need for it. Word Rush got the fix it needed most: it accepts every real word the honeycomb can spell now, not just the common ones the board was built from, which is about five thousand more words across the whole puzzle book. And the end of a rush no longer strands you \u2014 the results show turns up all at once instead of assembling itself in front of you, and the room walks back to the lobby whether or not your phone happened to be awake to hear about it.",
      notes: [
        { ico: "\ud83d\udcd6", head: "Word Rush takes real words now, not just common ones.",
          text: "The honeycomb used to be judged against the same short word list it was BUILT from, so a word you know perfectly well is a word could come back rejected \u2014 which is the single most infuriating thing a word game can do. There are two lists now. Boards are still built from the common one, so the scores and the \u201cyou all walked past this\u201d wall still mean something, but ANY real word those seven letters spell is accepted: British, American, Canadian and Australian spellings, plurals, tenses, the lot. An average board goes from 24 valid answers to 44." },
        { ico: "\ud83d\udc1d", head: "The centre letter STARTS every word.",
          text: "It used to just have to appear somewhere in the word. Starting on it is a sharper rule and a much better one to play: you know whether a word counts on the first keystroke instead of somewhere in the middle, and the live feedback under the input says so immediately." },
        { ico: "\ud83c\udfc1", head: "A rush is one round unless you ask for three.",
          text: "Sixty seconds, one board, done \u2014 that is the default now, and nothing on screen mentions rounds unless the lobby has actually asked for a best-of-three. Three rounds is still there, one setting away, for when you want the comeback." },
        { ico: "\ud83d\udca5", head: "The results show turns up all at once.",
          text: "It used to build itself in front of you over eight seconds \u2014 podium, then winner, then awards, then the wall \u2014 which walked the buttons more than a thousand pixels down the page while you were reading, and for a moment the scoreboard rows sat on top of them in a stack. The whole screen is there the instant the bomb goes off now. The scores still climb and the podium still slams; nothing moves under your thumb while they do." },
        { ico: "\ud83d\udeaa", head: "\u2026and the room actually walks back to the lobby.",
          text: "Going back used to be one message from the server. If your phone was locked, your tab was in the background, or your wifi blinked at the wrong second, you never got it \u2014 and you sat on the results screen until you worked out for yourself that the game was over. Your own copy of the clock takes you back now, in both game modes. There is also no longer a dead, empty screen between the explosion and the podium." },
        { ico: "\ud83c\udfec", head: "The shop is one scrolling shelf, not four pages.",
          text: "73 bombs used to be four pages of clicking through a pager, and a card was a different size on every tab depending on how much room was left over. One shelf now: the chrome stays put, the goods scroll under it, every card is the same size everywhere, and each tab opens rarest-first \u2014 Legendary at the top, down to Common. The chests live on that same shelf instead of in a grid of their own." },
        { ico: "\ud83d\udd0d", head: "Pick something up and it fills the screen.",
          text: "The preview rail was a small card with a lot of empty gloss under it. It is a display case now: the piece is lifted onto a plinth, lit with a halo in its own rarity colour, and epic-and-above throws sparks as it lands. Underneath it, the thing that actually helps you decide \u2014 what it normally costs, what it costs today, and how far your gold has already got: \u201c7,360 more to go\u201d. Items you can only get from chests say which chests, and things you already own say so." },
        { ico: "\u2728", head: "Every panel is glass, and the shine lost its edges.",
          text: "The shop used to read as stickers stuck on a photograph \u2014 flat opaque paint with a hard border, sitting on a living backdrop. The panels are translucent and blurred now, lit along the top edge. And every highlight in the game (the bomb's, the cards', the logo's) used to have a traceable rectangle around it, because the light ramp had corners in it. It doesn't any more \u2014 the shine fades to nothing before it reaches anything it could be cut against." },
        { ico: "\ud83c\udf81", head: "The Ultra Chest behaves like the best thing in the game.",
          text: "It shared a hover with the Bronze, which on a shelf of five thumbnails made it read as \u201cthe purple one\u201d. It moves on its own, heavier timing now, with two rings collapsing inward onto it and the screen answering the lid when it opens. Also: the odd little hoop stuck across its lock is gone." },
        { ico: "\ud83d\udcdc", head: "Latest Moments keeps twenty, and can actually be scrolled.",
          text: "It kept six, and the box it lived in refused to scroll at all \u2014 894 pixels of moments in a 201 pixel window with a scrollbar that did nothing. It holds twenty now, it opens on the newest one, and reading back through them holds your place instead of yanking you to the bottom every time something new lands." },
        { ico: "\ud83d\udcfa", head: "The LIVE banner isn't hidden behind the audio button.",
          text: "On anything narrower than a big monitor the floating audio control sat directly on top of the SPELLBOMB LIVE banner \u2014 covering most of it, watcher count included. The banner now keeps clear of whatever the top-right controls actually take up, at every width from a small phone to a 1600px window." }
      ]
    },
    {
      version: "9.1",
      title: "Word Rush — sixty seconds, seven letters, everybody at once",
      at: "2026-08-18T21:00:00Z",
      intro: "There is a second way to play SpellBomb now, and it is loud. Everyone gets the SAME seven letters with one required centre letter, and for sixty frantic seconds you all race to find as many words as you can at the same time — no turns, no waiting, no watching someone else's fuse burn. Longer words are worth far more, a word that uses all seven letters is a PANGRAM and pays like a jackpot, and finding words back-to-back builds HEAT that multiplies everything. Nobody sees anybody else's words while the clock is running — only the scoreboard, which moves the entire minute. At 0:00 the bomb goes off, every answer locks, and the whole thing turns into a results show: scores counting up, players overtaking each other on screen, a podium, awards, and the shared word wall where you finally find out what everyone missed.",
      notes: [
        { ico: "\ud83d\udc1d", head: "One honeycomb, sixty seconds, everybody typing.",
          text: "Seven letters, one of them required in every word, four letters minimum. There are no turns and nobody is eliminated — you are racing the clock and each other at the same time, which means nobody in the room is ever sitting there doing nothing." },
        { ico: "\ud83c\udfaf", head: "Long words swing it, and a pangram can steal the match.",
          text: "A four-letter word is a heartbeat and a nine-letter word is an event. Find all seven letters in one word and it pays more than any single word can — and if you are on a hot streak when you land it, the multiplier applies to that too. Somebody who is 300 points down is never actually out of it." },
        { ico: "\ud83d\udd25", head: "Words back-to-back build HEAT.",
          text: "Keep finding words within a few seconds of each other and the multiplier climbs to \u00d73. It decays on the clock and not on mistakes, so typing fast and being wrong never costs you the streak — only stopping does." },
        { ico: "\ud83d\udce2", head: "The scoreboard shouts.",
          text: "\u201cBOB TOOK THE LEAD!\u201d \u201cMIA FOUND A PANGRAM!\u201d \u201c2 POINTS SEPARATE THE TOP TWO!\u201d Every overtake, every jackpot and every closing gap is called out by name while the ranks physically swap places on screen. What is never shown is anybody's actual words \u2014 that would end the mode in one round." },
        { ico: "\ud83d\udca5", head: "0:00 is a show, not a screen.",
          text: "The bomb explodes, everything locks, and then the scores count up while the players reorder underneath them, the podium slams into place, the winner gets a celebration wearing their own cosmetics, and everybody collects an award \u2014 Pangram Hunter, Word Machine, Longest Word, Rare Find, Perfect Run, and a couple you would rather not be handed." },
        { ico: "\ud83d\udcd6", head: "Then the word wall opens and the arguing starts.",
          text: "Words everybody found, words only YOU found, the biggest words in the room, whether anyone got the pangram, and the beautiful long words the entire room walked straight past. This is the part that starts the next match." },
        { ico: "\ud83c\udfc6", head: "Best of three, with real comeback potential.",
          text: "A match is three rounds on three different honeycombs with cumulative scores, so round three is genuinely winnable from behind. In a hurry? A one-round quick match is a setting away." }
      ]
    },
    {
      version: "9.0",
      title: "SpellBomb is a Discord activity now",
      at: "2026-08-16T18:30:00Z",
      intro: "You can start SpellBomb straight from a Discord voice channel. Everyone in the channel lands in the same lobby — nobody types a name, nobody reads a code out loud, and the game just starts. The part worth saying twice: it is the same game. A Discord lobby has an ordinary 4-letter code like every other room, so your friend who is playing in a browser can join it, and you can join theirs. One server, one set of rooms, one leaderboard, one shopping list of chests. There is no second SpellBomb.",
      notes: [
        { ico: "🎮", head: "Start it in a voice channel and everyone's already in.",
          text: "Open the activity from a voice call and you land in that channel's lobby automatically — hosted by whoever opened it first, with your Discord name and your avatar already filled in. The bit where three people type a code wrong and one person joins the wrong room is gone." },
        { ico: "🔗", head: "Discord players and browser players share the same game.",
          text: "The lobby still has its 4-letter code, and it still works. A friend who isn't in the call — or isn't on Discord at all — can open the website, type the code, and sit down at the same table. It works the other way too: from inside Discord you can type a friend's code and join the room they made in their browser." },
        { ico: "👤", head: "Your stuff follows your Discord account, not your browser.",
          text: "Gold, chests, cosmetics, streaks and rank belong to the Discord account you're signed into, so they're the same on desktop, on the phone app and on the web player — no transfer code, nothing to lose when a cache gets cleared. And nobody can pick up your profile by knowing your username: the game only hands it over after Discord has confirmed you're you." },
        { ico: "🌍", head: "One leaderboard, one economy, one everything.",
          text: "There's no separate Discord ranking and no separate Discord shop. A match you play in a voice channel counts exactly as much as one you play in a browser tab, pays the same chests, and moves you up the same board." }
      ]
    },
    {
      version: "8.9",
      title: "The bomb keeps its fuse, and Featured gets a mystery box",
      at: "2026-08-15T23:00:00Z",
      intro: "Two of these are things you probably never consciously clocked as wrong, and one is a whole new reason to check the shop. The bomb's flame used to drift away from the fuse on some screens — it's welded on now, at every size, every skin, every animation. The gameplay screen was tuned for a phone and never revisited for a real monitor, so 100% browser zoom could look cramped or oversized depending on what your browser happened to be doing — that's fixed at the source, not papered over with a zoom trick. And the Featured tab stopped being a plain grid of discount tags: it's a real daily storefront now, with one reward sealed inside a mystery crate every rotation until you crack it open.",
      notes: [
        { ico: "🔥", head: "The bomb's fuse is actually attached to the bomb now.",
          text: "The flame was positioned with old fixed pixel numbers while the rest of the bomb had already gone responsive around it, so at some screen sizes it burned in mid-air a good 60-plus pixels clear of the wick. It's one piece now, sized off the bomb itself — resize the window, switch skins, watch it burn down to nothing, the flame rides the fuse the whole way." },
        { ico: "🖥️", head: "100% browser zoom is the real layout now, not the lucky one.",
          text: "The board used to be sized off window width alone, which happened to look right around 90% zoom and cropped the answer box off the bottom of the screen at 100%. It's sized off how much vertical room you actually have instead, so 90/100/110% zoom — and anything from a 1366×768 laptop to a 2560×1440 monitor — all land correctly, centered, nothing overlapping." },
        { ico: "✨", head: "Featured is a real storefront now, not a grid of discount tags.",
          text: "One reward gets top billing, three more sit beside it, and the rest line a shelf underneath — ranked by how rare they actually are, not just by the size of the discount. A live countdown up top says exactly when the shelf turns over." },
        { ico: "🎁", head: "One deal a day starts hidden in a sealed crate.",
          text: "Which item it's hiding is locked in the moment the shelf rotates — refreshing the page can't reroll it — and it stays a mystery until you tap the crate open. Crack it: a shake, a crack of light through the seams, and a reveal that gets more dramatic the rarer what's inside turns out to be." }
      ]
    },
    {
      version: "8.8",
      title: "The arena finally uses the screen you gave it",
      at: "2026-08-15T20:00:00Z",
      intro: "The gameplay screen was a small floating panel in the middle of a lot of empty page — on a real monitor, most of your screen was just background. It's a real board now, sized off your actual window instead of a guess tuned for a phone. While rebuilding it: a player card's size used to depend on whether they had a title equipped or a bot tag, which is why a plain player's card could look subtly wrong next to a decorated one. Every card is one fixed size now, no matter who's on it.",
      notes: [
        { ico: "🖥️", head: "The board fills the screen you're actually playing on.",
          text: "On a 1080p window it's roughly the size a game board should be — most of the screen, not a third of it. On a wider monitor it keeps growing instead of hitting the same cap a laptop would. It still scales down cleanly on a phone; nothing about small screens changed." },
        { ico: "🪪", head: "Every player card is the exact same size.",
          text: "A card used to be exactly as tall as its own content — a bot's badge row or a player's earned title added height that a plain card didn't have, so cards were quietly different sizes depending on who was on them, and since each card is centered on its own box, a different size meant a different position too. Every card now reserves the same rows whether they're filled in or not, so a bot, a titled player, and a plain one all draw identically — just with different rows lit up." },
        { ico: "✂️", head: "A long title can no longer catch a card off guard.",
          text: "Something like \"CERTIFIED SPELLING CHAMPION\" now behaves exactly like a long username already did: it ellipsizes cleanly inside its own row and stops, never pushing the card wider or taller than its neighbors." },
        { ico: "🎯", head: "A reseated card moves without nudging anything else.",
          text: "Passing the bomb, a card sliding into a new spot, the current-turn glow — all of that used to animate by changing the card's actual on-page position, which is one of the more expensive ways a browser can move something. It's a single transform now, which is also just a cleaner way to say \"this card is sliding,\" not \"this card's coordinates changed.\"" },
        { ico: "📏", head: "One spacing scale for the whole gameplay screen.",
          text: "The board's padding, the gap around the bomb, the input panel, the buttons, Latest Moments, the volume control — all pulled from the same small set of spacing values instead of each picking its own number. The gap above the answer box and the gap above Latest Moments are deliberately the same size now, being the same kind of gap." },
        { ico: "🎨", head: "Nothing about how it looks changed.",
          text: "Same dark purple, same neon borders, same pink bomb, same gold current-turn glow. This was a layout and sizing pass — the personality stayed exactly where it was." }
      ]
    },
    {
      version: "8.7",
      title: "A clock that actually moves",
      at: "2026-08-14T18:30:00Z",
      intro: "The timer bar in Everyone Spells didn't count down. It sat there full and green for the whole round and then the bomb went off, which is a fairly hostile way to run a game about racing a fuse. It counts down now. While in there: the game has stopped telling you how many letters are in the word, and put that back in your hands as a setting.",
      notes: [
        { ico: "⏱️", head: "The Everyone Spells timer burns down for the whole round.",
          text: "Full when the word is read out, empty when the bomb lands, and moving every single frame in between — the bar on a desktop, the ring on a phone, both from the server's real deadline. You can play the last two seconds like they're the last two seconds instead of being ambushed by a bar that was still bright green." },
        { ico: "🕰️", head: "It was your device's clock that broke it.",
          text: "The round's end time came from the server and was being measured against your own computer's clock. If those two disagreed by more than the round was long — and a laptop that hasn't been synced in a while is off by minutes, not seconds — the sum came out as \"more time left than the whole round\", every frame, forever. The server now sends what time IT thinks it is alongside the deadline, so the two numbers are finally on the same clock." },
        { ico: "🔌", head: "Drop out mid-round and you come back into it.",
          text: "A reconnect during an Everyone Spells round used to drop you into an arena with no word, no clock and no way to answer — you just lost the round. You now get caught up the way a spectator already was: the word spoken again, and a bar that resumes where the round actually is. Two seconds left looks like two seconds left, not a fresh full one." },
        { ico: "🔢", head: "The game no longer tells you how many letters the word has.",
          text: "\"7 letters\" and the row of empty letter boxes above the answer box are gone from the default game. Knowing the length rules out most of the ways you could be wrong, and it was switched on for everybody with no way to decline it. You hear the word and you spell it." },
        { ico: "⚙️", head: "…unless you want it, in which case it's a setting.",
          text: "Settings → Word Length Helper. Off unless you turn it on, and turning it on brings back exactly what was there before — the count and the letter slots, in both modes and the Daily. It's yours alone: a host can't set it for the room, and switching it on doesn't make anyone else's game easier or harder." },
        { ico: "✅", head: "You still get told what the round is doing.",
          text: "None of the actual feedback went anywhere. \"Answer not sent\", \"answer in\", how much of the room has answered, whether re-listen is available — all still there, just without the word's length riding along on the front of it." }
      ]
    },
    {
      version: "8.6",
      title: "Your data, and the button that deletes it",
      at: "2026-08-08T19:00:00Z",
      intro: "SpellBomb has never asked you for an email, a password, or your real name, and it has never had a page saying so out loud. Now it does — a plain-English Privacy Policy and Terms of Use, both linked from About and Settings. The more useful half of this update is the button underneath them: you can now erase everything the game knows about you, yourself, in about five seconds, without asking anyone's permission.",
      notes: [
        { ico: "🗑️", head: "Settings → Your data → Delete everything.",
          text: "It wipes your profile off the server — name, gold, chests, cosmetics, daily streak, Leader Points, the lot — and clears this browser on the way out. It asks twice, because there is no undo, no backup and no way to get any of it back afterwards. If you are a parent who wants your kid's data gone, that button is the whole process; you don't have to email anybody." },
        { ico: "📜", head: "A privacy policy that fits on one page.",
          text: "No accounts. No cookies — not one, not even for analytics. No trackers, no ad networks, nothing sold to anyone. What's actually kept is a random number your browser made up, the name you typed, and what you've won. That's the entire list, and it's written down now at /privacy instead of living in my head." },
        { ico: "🏆", head: "Deleting yourself doesn't rewrite anyone else's history.",
          text: "If you'd already placed on a finished leaderboard, your name there becomes \"(deleted player)\" and your ID goes — but the ranking itself stays exactly as it was. Other people were paid rewards based on where they finished against you, and quietly renumbering a closed board would change what they earned." },
        { ico: "🔌", head: "The server was quietly capping itself at 40 players.",
          text: "Behind a host's load balancer every player looked like they were arriving from the same address, so the anti-abuse limit meant to stop one person opening a thousand connections was counting the whole world as one person. Player 41 just got hung up on. It now reads the real address it was given." },
        { ico: "🔒", head: "Nothing about how the game plays has changed.",
          text: "No words moved, no prices moved, no odds moved. This is the paperwork update — the kind you only notice when you go looking for it, and the kind that has to exist before the game can be put anywhere new." }
      ]
    },
    {
      version: "8.5",
      title: "Every word, reconsidered",
      at: "2026-08-07T21:30:00Z",
      intro: "The game had been picking words by how RARE they are, which turns out to be a completely different thing from how hard they are to spell. That is why Easy kept handing you \"cat\" and \"age\", and why the hardest shelf in the game was full of words like \"judo\" — obscure, sure, but you spell them exactly as they sound. Every word in the game has been re-judged on the only thing that actually matters: how far the spelling is from what you hear.",
      notes: [
        { ico: "🎧", head: "Difficulty is now about the sound, not the word count.",
          text: "\"Entertainment\" is thirteen letters and a fifth-grader spells it. \"Yacht\" is five and adults miss it. The game finally knows the difference — it looks for silent letters, doubled consonants you can't hear, unstressed vowels, and the French, Greek and Italian spellings that never learned English rules. A long word is no longer a hard word." },
        { ico: "📖", head: "Easy is a spelling word now, not a typing test.",
          text: "\"Cat\", \"all\", \"age\", \"car\", \"red\" and about 270 others are gone from the game entirely. Easy now looks like photograph, souvenir, croissant, tournament — the sort of thing a good fifth-grader gets asked. It should be manageable and still actually be about spelling." },
        { ico: "📈", head: "Normal, Hard and Evil each moved up a real step.",
          text: "Normal will catch a competent adult (occurrence, embarrass, acquaintance). Hard is where good spellers start dying (connoisseur, silhouette, pneumonia). Evil takes championship words as its BASELINE rather than its ceiling. Every category is graded the same way, so switching from Normal to Pokémon changes the subject and nothing else — no more finding an easy pack to hide in." },
        { ico: "🔥", head: "Spell a few in a row and the game notices.",
          text: "Three correct and it leans toward the nastier end of what it's allowed to ask. Five and you'll feel it. Twelve and it is openly hunting for something to end you with. It never picks from a harder shelf than you've earned — it just stops giving you the kind ones." },
        { ico: "⏳", head: "A long lobby earns worse words.",
          text: "Minute 25 no longer feels like minute 2. The longer a room survives, the more the easy shelves drop out of consideration on their own — and deep into a long Evil game, the championship words start turning up on ordinary turns. Not by taking your time away; by getting meaner." },
        { ico: "👑", head: "Boss Words are genuinely frightening now.",
          text: "A Boss Word used to be whatever long thing came up. It now goes looking for words that are hard in several ways at once — chiaroscuro, prestidigitation, sphygmomanometer, triskaidekaphobia. When you hear one, the whole table will know." },
        { ico: "⚖️", head: "No more losing a heart to the wrong country.",
          text: "If a word has two correct spellings on different sides of the Atlantic — anaesthesia and anesthesia, jewellery and jewelry — both are accepted, because the spoken word can't possibly tell you which one we meant. Actual misspellings still count as misspellings; \"miniscule\" is not a variant of \"minuscule\" and never will be." },
        { ico: "🗣️", head: "Nothing gets in that the voice can't say.",
          text: "A word the browser mangles isn't a hard word, it's an unwinnable one. Eighty new pronunciations were written for the borrowings this update added — wienerschnitzel, orecchiette, ouagadougou, weimaraner — and anything that couldn't be said convincingly was left out of the game instead." },
        { ico: "📚", head: "6,196 words, and a lot more of them are good.",
          text: "The bank got smaller and much sharper: thousands of rare-but-boring entries removed, hundreds of genuinely difficult ones added across all sixteen packs. Food leans on its French and Italian traps, Medical gets properly brutal late, Animals discovered that dog breeds are a nightmare, and Spanish is judged on Spanish spelling rather than a translated English rulebook." }
      ]
    },
    {
      version: "8.4",
      title: "The shop restock",
      at: "2026-08-07T18:15:00Z",
      intro: "176 new bombs, arrows and card backgrounds — and most of them are cheap on purpose. The shop used to be a short list where nearly everything worth wearing was thousands of gold away; now there is a whole wall of clean, plain colours you can buy after one good match, and the fancy stuff still sits at the top for the people chasing it.",
      notes: [
        { ico: "🎨", head: "60 new bombs, 72 new arrows, 44 new backgrounds.",
          text: "Weighted hard toward the bottom of the ladder: 23 of the bombs, 28 of the arrows and 20 of the backgrounds are Common. Crimson, True Blue, Lemon Drop, Deep Plum — plain, clean colours, each one properly lit and shaded rather than a hue slider dragged sideways." },
        { ico: "🪙", head: "Plain colours cost 900 gold.",
          text: "Under a third of what a Common used to cost, which is about one good match. They also turn up more often in Bronze and Silver Chests than the fancier Commons do, so an early chest tends to hand you something you would actually wear instead of something you tolerate." },
        { ico: "➤", head: "Arrows are a real collection now.",
          text: "Not just colours: chevrons, a lightning bolt, a magic wand, a shortsword, a rocket, a crystal lance, winged ones, crowned ones and a dragon. Every one of them is a different shape, not the same arrow in a different paint — and the shop card shows you the actual arrow, drawn the same way the game draws it." },
        { ico: "🧩", head: "Fourteen themed sets to finish.",
          text: "Classic Colors, Candy Shop, Arctic, Molten, Arcade, Classroom, Forest, Ocean, Royal, Cosmic, Haunted, Storm, Workshop and Ultra Champion. Each one runs across bombs, arrows AND backgrounds, so finishing a set is a real goal rather than buying every bomb in the game." },
        { ico: "🌗", head: "Nothing new moves if you have asked it not to.",
          text: "Every one of the new cosmetics that animates has a still version, and pale backgrounds are dimmed just enough that a white player name still reads over them. Nothing you already own has changed — same items, same prices, same look." }
      ]
    },
    {
      version: "8.3",
      title: "The page scrolls again",
      at: "2026-08-07T10:30:00Z",
      intro: "Opening an older update left you stuck — the page grew but wouldn't scroll. That turned out not to be an About problem at all: every long page in the game had been stopping about seventy pixels past the fold. Fixed, along with a pile of work the game was doing where nobody could see it.",
      notes: [
        { ico: "📜", head: "Long pages scroll all the way down.",
          text: "The smooth scroller measures how far a page can go once, when it loads, and was being told the page never changes size — so it kept using the very first screen's answer forever. Open an older update, or a full shop, and the wheel just stopped. It measures properly now, so the page keeps up with whatever you open." },
        { ico: "🧹", head: "The game stopped rebuilding the lobby during matches.",
          text: "Every update from the server — several a second, all match long — was redrawing the lobby player list and the whole host settings panel behind the scenes, into a screen you weren't even looking at. It's drawn when you're actually in the lobby now. Nothing looks different; there's just a lot less happening on your phone while you play." },
        { ico: "🔋", head: "…and stopped running a clock it wasn't using.",
          text: "A timer was ticking sixty times a second from the moment the game loaded — on the menu, in the shop, while reading this page — to check for something that only happens during an Everyone Spells round. It now runs during those rounds and sleeps the rest of the time." }
      ]
    },
    {
      version: "8.2",
      title: "You can see what you're typing",
      at: "2026-08-06T21:40:00Z",
      intro: "Everyone Spells was a mode you played blind: one spoken word, no letter count, no way to hear it again, and other people's typing landing on top of the only line telling you what you'd written. All of that is fixed. Also: the update log moved in here, with drawings.",
      notes: [
        { ico: "🔠", head: "Your own answer, big, above the box.",
          text: "One tile per letter of the word, filling in as you type, with the next slot lit so you can see where you are. The answer box is a single line of small text with a phone keyboard parked under it — this is where you actually read your own word back now. It's in both modes, and it shows you when you've typed past the word's length before the bomb does." },
        { ico: "🙈", head: "Nobody's typing covers yours.",
          text: "Somebody else's progress used to land on the same line that was telling you what you'd typed. Now it waits: while you have an unsent answer, other people's typing is held back, and it goes up the moment you hit GO. You never lose sight of your own word to watch someone else lose theirs." },
        { ico: "🤫", head: "Everyone Spells shows the race, not the answers.",
          text: "You can see how many letters each player has entered and who has locked an answer in — as dots and a ✅, never as letters. The room feels like a room again instead of four silent strangers, and you still can't read anyone's spelling off their bubble and copy it." },
        { ico: "🔁", head: "Re-listen works in Everyone Spells.",
          text: "The word used to be spoken once, to the whole room, with no replay — one cough and your round was over with nothing on screen to fall back on. The button works in this mode now, and the replay is private, so asking for it costs the rest of the table nothing." },
        { ico: "🔢", head: "…and it tells you how many letters.",
          text: "Everyone Spells sent no letter count at all. Passed Bomb has published one forever; this mode does now too." },
        { ico: "✅", head: "GO tells you it worked.",
          text: "Pressing GO in Everyone Spells now confirms out loud — the box flashes, the status line says your answer is locked in, and it shows how much of the room has answered. Editing after that drops you back to unsent until you press GO again, so a green tick never sits over a changed answer. Pressing GO on an empty box says so instead of doing nothing." },
        { ico: "⏱️", head: "21 seconds on the results screen.",
          text: "The standings, your placement, the chest that just dropped and the share button all had fifteen seconds before the room dragged everyone back to the lobby. It's 21 now, and the countdown on screen is reading the server's real clock rather than its own copy of it." },
        { ico: "🗣️", head: "Google UK English Male is the default voice.",
          text: "Left to itself the browser picks whatever English voice the machine hands back first, which is why the same word sounded clear on one device and like a fax machine on the next. On Chrome, Automatic now means Google UK English Male — it lands the consonant pairs a speller has to hear. Any other browser falls back to the best voice it actually has, and your own pick in Settings still wins over all of it." },
        { ico: "🎨", head: "Updates moved into About — with MS Paint drawings.",
          text: "One destination instead of two menu entries nobody visited separately. The newest update is open with its picture; everything older is a single row you can tap. Every drawing is done in MS Paint, which you will be able to tell." }
      ]
    },
    {
      version: "8.1",
      title: "The bomb goes round the table",
      at: "2026-08-06T17:45:00Z",
      intro: "A pile of small things that were quietly bugging people. The bomb now travels in one honest direction, you can pick the voice that reads the words, and the Profile stopped explaining itself.",
      notes: [
        { ico: "💣", head: "A miss passes the bomb clockwise, like everything else does.",
          text: "Spell it right and the bomb moves one seat along — that was already true. Miss it, or let the fuse run out, and the bomb used to jump to a random survivor instead, which made the biggest moment of the round the one moment nobody could predict. Now every pass goes the same way around the table: one seat clockwise, skipping anyone who's out. You can watch it coming, and you can plan for it." },
        { ico: "🗣️", head: "Pick the voice that reads the words.",
          text: "Settings has a Word voice list holding every voice your device actually has installed, grouped by language and with your own language first. Pick one and you'll hear it straight away. Leave it on Automatic and nothing changes. The choice is remembered on that device — and if the voice ever stops being available, the words keep coming in the automatic voice rather than going quiet." },
        { ico: "👤", head: "The Profile stopped over-explaining.",
          text: "Every row under Equipped had a line of text underneath telling you what it was — that a title is a word under your name, that a fuse is the colour of the fuse. The swatches already show you. The lines are gone and the page is shorter for it." },
        { ico: "ℹ️", head: "A rewritten About page.",
          text: "It reads like a person wrote it now: what a game actually feels like, the two modes, and what you earn — instead of four dense paragraphs of feature list." },
        { ico: "📝", head: "This page.",
          text: "Every update from here on gets written down, with the date and time, in plain language. Scroll down for the story so far." }
      ]
    },
    {
      version: "8.0",
      title: "Honest arrows, one-press sounds, a host who can steer",
      at: "2026-08-05T03:22:13Z",
      intro: "The last big pass before patch notes existed, written down here so the list doesn't start halfway through the story. Its timestamp is the commit's — everything from 8.1 on is recorded as it ships.",
      notes: [
        { ico: "➤", head: "The pass arrow points where the bomb really is.",
          text: "It's measured against the live card positions every frame instead of a remembered guess, so it can't stay pointing at whoever held the bomb last." },
        { ico: "🔊", head: "One press, one sound.",
          text: "Buttons that fired two overlapping cues when you tapped them now fire exactly one." },
        { ico: "🎯", head: "Hosts can change the difficulty mid-match.",
          text: "Turn chaos events on and the difficulty pill in the header becomes a control for the host — useful when the room turns out to be much better, or much worse, than the starting level assumed." },
        { ico: "🎁", head: "Goals moved to Reward Drops.",
          text: "Daily and weekly goals live in their own tabs in the trophy room rather than being buried inside the Daily Challenge." },
        { ico: "✨", head: "50 earned-only cosmetics, and a profile that saves itself.",
          text: "Titles, badges, fuses, trails, explosions, victories, entrances and announcers — all won by playing, none of them purchasable. The profile writes every change the moment you make it, so there's no Save button to forget." }
      ]
    }
  ];
  return { NOTES };
});
