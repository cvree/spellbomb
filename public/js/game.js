"use strict";
/* =====================================================================
   SPELLBOMB — client app (public/js/game.js)
   Loaded after audio-core.js and settings-schema.js (see index.html) as a
   plain global-scope script — no build step, no modules. This file is one
   monolith by necessity (see CHANGES.md / the refactor notes): several tests
   (turn-flow.test.js, ui.test.js, audio.test.js) extract specific named
   top-level functions or assert on this file's raw source text, so splitting
   it into real modules would require rewriting those tests. What follows is
   a table of contents to the section comments already in the file below —
   search for the quoted text to jump to a section (line numbers drift as the
   file changes, section labels don't).

   CORE GAME (arena, lobby, live turn flow)
     "progression state"          — PID/profile globals set before first render
     "audio (dopamine-tuned...)"  — Web Audio graph, SFX, TTS speak()
     "bomb tick engine"           — the accelerating tick-tock under the fuse
     "speech ducking"             — music/ticks dip while a word is spoken
     "arena + turn visual helpers"— player-ring layout, pass arrow, fx bursts
     "socket + state"             — ME/ROOM/IS_HOST + connect/disconnect
     "home"                       — name/avatar entry, create/join room
     "lobby / settings"           — SETTING_DEFS, host controls, bot bar
     "room timer"                 — compact server-synced elapsed clock
     "feed"                       — the scrolling system-message log
     "player cards"               — build/patch/render the arena player cards
     "turn / typing"              — turn_start/typing_open, answer submission
     "fuse / bomb pressure"       — the `fuse` socket handler, panic state
     "sfx dispatcher + streak juice"
     "timer rendering"
     "ghost powers"               — inert; see CHANGES.md, kept for DOM parity
     "game over"                  — standings, confetti, back-to-lobby

   PROGRESSION / META  (banner: "================= PROGRESSION / META =================")
     "browser-side profile memory"— localStorage backup of coins/LP/items
     "profile transfer"           — the PID-as-transfer-code flow
     "header"                     — top bar: rank pill, coins, streak
     "nav"                        — side/bottom nav between screens
     "music (looping tracks...)"  — per-scene track selection + crossfade
     "state-diff sounds"          — lobby joins, round/tier/duel/elim stingers
     "per-letter micro feedback"  — typing blips while spelling
     "soft hover blips"           — desktop-only pointer sounds
     "profile data"               — profile_data / profile_update handlers
     "shop"                       — renderShop + buy flow
     "shop juice"                 — tilt/parallax/magnetic-button effects
     "profile page"
     "leaderboard"                — global + daily boards
     "daily challenge"            — one-word-at-a-time resumable flow
     "post-game rewards"          — the `rewards` toast/animation
     "reactions"                  — quick responses + animated emotes
     "words page"                 — dead API-gated feature, hidden nav item
     "settings"                   — the Settings screen (not the lobby panel)
     "living-background status"   — Settings toggle for fx.js's backdrop

   MOBILE RUNTIME  (banner: "================= MOBILE RUNTIME =================")
     "always-live answer bar"     — readonly-not-disabled input between turns
     "audio + voice unlock gate"  — the one-tap gesture mobile browsers require
     "screen wake lock"           — keep the screen on during a live game
     "hook screen changes"        — gate + wake lock lifecycle
     "tab suspension / returning" — resync after backgrounding
     "on-screen keyboard detection" — compact the arena so nothing gets shoved
   ===================================================================== */
const $ = id => document.getElementById(id);
const rand = a => a[Math.floor(Math.random()*a.length)];
const rrange = (a,b) => a + Math.random()*(b-a);
/* ---- progression state (must be declared before any load-time render calls) ---- */
let PID = localStorage.getItem("spellbomb_pid");
if(!PID){ PID = (window.crypto && crypto.randomUUID ? crypto.randomUUID() : "p"+Date.now()+Math.random().toString(36).slice(2,10)); localStorage.setItem("spellbomb_pid", PID); }
let PROFILE=null, CATALOG=null, FREE_AVIS=null, DAILY=null, LAST_REWARDS=null, QUICKS=null;
/* ECONOMY is the server's own chest/odds/price table, shipped verbatim with
   profile_data (see economyPayload in server.js). The client never computes an
   odd, a price, or an acquisition rule — it only renders what the server sent,
   which is the same table the server rolls against. */
let ECONOMY=null;
const FRAME_KEYS=["gold","neon","fire","ice","rainbow","void","solar","chad"];
/* The cosmetic registry (public/js/cosmetics*.js) — the shop expansion's
   bombs, arrows and backgrounds, their art, and the arrow path builder. The
   original keys stay written out here; the expansion's are appended from the
   registry so a new asset can never ship as an invisible cosmetic that
   equips to nothing. */
const COS = window.SBCosmetics;
const BOMB_KEYS=["gold","pumpkin","beach","disco","melon","bubble","plasma","core","static","fuse","ink","glitch","nova",
  ...COS.bombKeys()];
const ARROW_KEYS=["electric","toxic","candy","royal","void","sun", ...COS.arrowKeys()];
const BG_KEYS=["sunset","galaxy","grid","aurora","dev","mexico","lava","dawn","chad",
  "vitals","ribeye","gamejam","neural","overtime","contour","xp","lane","trail","talavera","wireframe","swatch",
  "dupes", ...COS.backgroundKeys()];
const RARITY_ORDER=["common","uncommon","rare","epic","legendary"];
function bgClass(k){ return BG_KEYS.includes(k) ? "pcbg-"+k : ""; }
/* Shared cosmetic-background helper: paints an equipped card background (a
   .pcbg-* CSS class, no images/URLs — see BG_KEYS) onto any element, with the
   readability treatment gated behind .has-bg. Used by the profile hero AND
   every in-game player card, so there's one place that decides what counts
   as a valid background. Anything not in BG_KEYS (including "none", missing,
   or a bogus value) falls back to the element's normal default look. */
function applyCardBackground(el, bg){
  if(!el) return;
  BG_KEYS.forEach(k=>el.classList.remove("pcbg-"+k));
  const has = !!bg && BG_KEYS.includes(bg);
  if(has) el.classList.add(bgClass(bg));
  el.classList.toggle("has-bg", has);
}
/* The Gauntlet is deliberately NOT in this list any more. It stopped being
   a destination the day it moved inside the Daily: there is no route to it
   that is not through today's Daily Challenge, which is the whole point of
   the mode existing. See #gaHost in index.html. */
const NAV_SCREENS=["daily","leaderboard","drops","shop","profile","settings","about"]; // "words" hidden for now; updates live inside About
/* Screens that get a SCORED arrival (SBAudioCore.SCREEN_CUES) rather than the
   flat page-open whoosh. The leaderboard is handled separately — it owns a
   bigger cue than any of these — and the arena, the results screen and Word
   Rush are absent on purpose: they announce themselves by happening. */
const SCORED_ARRIVALS=new Set(["home","lobby","daily","drops","shop","profile","settings","about","words"]);
window.VOICE_RATE = parseFloat(localStorage.getItem("spellbomb_rate")||"1")||1;
window.SHAKE_ON = localStorage.getItem("spellbomb_shake")!=="off";
/* ---- Word Length Helper (personal, default OFF) ---------------------------
   The letter count on the hint line ("7 letters") and the row of empty letter
   slots above the answer box are the same piece of help wearing two hats: both
   tell you how long the word is before you have spelled any of it. That is a
   real assist — knowing a word is seven letters rules out most of the ways you
   could be wrong — and it was on for everybody with no way to turn it off, so
   the default game was quietly the assisted one.

   It is now a preference, and it is OFF unless this browser has explicitly
   said otherwise: anything that isn't the string "on" (including a player who
   has never seen the toggle) reads as off, so existing players get the plain
   game and opt back in if they want it. Client-side and personal — a host
   cannot set it for the room, and turning it on does not change anyone else's
   game. Both modes and the Daily read this one flag. */
window.WORD_LENGTH_HELPER = localStorage.getItem("spellbomb_word_length_helper")==="on";
let CURRENT_SCREEN=null;
/* Coarse pointer OR a mobile UA — used to pick a quieter default music level. */
const IS_MOBILE = (window.matchMedia && matchMedia("(pointer:coarse)").matches)
  || /Mobi|Android|iPhone|iPad|iPod|Windows Phone/i.test(navigator.userAgent||"");
window.IS_MOBILE = IS_MOBILE;
/* ================= THE MATCH LOCK =========================================
   A live round is the one place in SpellBomb where wandering off is not a
   private decision. Seven other people are watching a fuse burn down with your
   name on it; a seat that has gone shopping is a seat the whole room waits on,
   and "sorry, I was in the vault" is not a thing anybody wants to read in the
   room chat.

   So while a match you hold a seat in is RUNNING:
     · every screen that is not the live board is closed to you — not hidden,
       closed: showScreen() itself refuses, so it does not matter which of the
       several dozen call sites asked (a header pill, the emote tray's shop
       link, the vault's "browse chests", a stale timeout from three screens
       ago). One chokepoint, one rule, nothing to keep in step by hand;
     · every room_update PULLS you back onto the board, so a round that starts
       while you happen to be reading the patch notes lands you in the arena
       with everybody else rather than leaving you to notice on your own;
     · the one door out is a forfeit, and it says so before you walk through.

   Spectators are deliberately NOT locked. They hold no seat, nothing waits on
   them, and locking a watcher into a match they are not playing would be a
   cage with no game in it. They are still pulled off the lobby when the round
   starts — that is where watching happens — but they may leave whenever.

   Everything here reads ROOM/IS_SPECTATOR live, so the lock lifts the instant
   the match ends (running:false), the seat is given up, or the room is handed
   back. `force` exists for exactly one class of caller: the recovery paths (a
   failed rejoin, a crash, giving up on reconnecting) that have to be able to
   put a player somewhere safe no matter what state a broken room is in. */
/* The two results screens are reachable during a lock because a match ENDS on
   them: game_over paints them ~800ms before the running:false broadcast lands,
   and refusing that would strand the winner on the board. */
const MATCH_LOCK_ALLOWED=new Set(["game","rush","over","rush-over"]);
/* Which board a room is played on. Read from the room's own mode rather than
   assumed to be the bomb arena — Word Rush is a running match too, and every
   place that guessed "game" was a rush player sent to an empty arena. */
function liveScreenName(state){
  const st=state||ROOM;
  return (st && st.settings && st.settings.mode==="rush") ? "rush" : "game";
}
/* True when this browser holds a seat in a match that is currently running. */
function matchLockActive(){ return !!(ROOM && ROOM.running && !IS_SPECTATOR); }
function showScreen(name,opts){
  /* THE LOCK, enforced at the one chokepoint every navigation goes through. */
  if(matchLockActive() && !MATCH_LOCK_ALLOWED.has(name) && !(opts&&opts.force)){
    const live=liveScreenName();
    /* Already on the board: say why nothing moved and stay put. Re-entering
       the screen you are already looking at would replay its entrance over a
       live fuse, which is a worse answer than not moving at all. */
    if(CURRENT_SCREEN===live){ matchLockRefused(); return; }
    showScreen(live);   // somehow off the board mid-round — put them back on it
    return;
  }
  onScreenLeaving(CURRENT_SCREEN, name); // clean up whatever we're leaving before switching
  const leaving=document.querySelector(".screen.active"), leftAt=scrollY;
  document.querySelectorAll(".screen").forEach(s=>s.classList.remove("active"));
  $("screen-"+name).classList.add("active");
  [...document.body.classList].filter(c=>c.startsWith("scr-")).forEach(c=>document.body.classList.remove(c));
  document.body.classList.add("scr-"+name);
  if(name==="game") requestAnimationFrame(()=>arrangeArena(ROOM));
  CURRENT_SCREEN=name;
  onScreenShown(name); // nav highlight, return chip, lazy page loads (defined below)
  if(window.FXE) FXE.screenChange(name,leaving,leftAt); // GSAP entrance + backdrop mood shift
}
function onScreenLeaving(prevName,nextName){
  if(prevName==="daily" && nextName!=="daily") abandonDailyRun();
  /* The Gauntlet run itself lives on the SERVER and is resumed on the way
     back in — but the fuse animation, the floor sheet and the ignition
     cinematic are local, and a RAF left running behind another screen is
     exactly the kind of timer design law L1 exists to forbid. It hangs off
     the DAILY now, because that is the only screen it lives on. */
  if(prevName==="daily" && nextName!=="daily" && typeof abandonGauntletView!=="undefined") abandonGauntletView();
  // The match settings sheet belongs to the lobby. Leaving for the game with
  // it still open would leave a modal (and body.settings-open's scroll lock)
  // sitting over the arena.
  if(prevName==="lobby" && nextName!=="lobby" && typeof SettingsSheet!=="undefined") SettingsSheet.close();
  if(prevName==="settings" && nextName!=="settings" && unsubBgStatus){ unsubBgStatus(); unsubBgStatus=null; }
  /* The chest shelf's random flourish is a self-re-arming timeout, so leaving
     the shop has to cancel it — otherwise it goes on firing into a screen that
     is not there, and comes back to a grid whose cards it no longer holds. */
  if(prevName==="shop" && nextName!=="shop") stopChestPulse();
  /* A speller card is a modal over the board. Walking away from the board
     with it open would leave it (and its scroll lock) sitting over whatever
     screen you walked to. */
  if(prevName==="leaderboard" && nextName!=="leaderboard" && typeof closeSpellerCard!=="undefined") closeSpellerCard(true);
}
function abandonDailyRun(){
  if(!dailyState) return; // nothing in progress, nothing to clean up
  clearInterval(dailyCountdownTimer); dailyCountdownTimer=null;
  const done=dailyState.dots.length;
  dailyState=null;
  // Every answered word is graded and saved server-side the moment it's submitted,
  // so pausing costs nothing — the next visit to Daily resumes exactly where they left off today.
  if(done>0) toast(`Daily paused at ${done}/7 — progress saved. Come back anytime today!`);
  else toast("Daily paused — come back anytime today!");
}
/* The lock's "no" — one toast, one soft deny, throttled so a player mashing a
   locked control cannot stack six of them over the arena. */
function matchLockRefused(msg){
  const now=Date.now();
  if(matchLockRefused._at && now-matchLockRefused._at<1200) return;
  matchLockRefused._at=now;
  toast(msg||"🔒 You're in a live round — that can wait until the match ends.");
  AudioFX.deny();
}
/* ---- the one door out of a live match ------------------------------------
   Deliberately NOT window.confirm(). A native confirm blocks the whole main
   thread: the fuse stops animating, the ticker stops ticking and incoming
   room_updates queue up behind a modal the browser drew — so the game you are
   being asked whether to leave is frozen while you decide, and the bomb you
   are still holding goes off in the backlog the moment you answer. This one is
   a normal overlay: the round keeps running underneath it, which is the honest
   version of the question, and the default answer is to keep playing.

   `dest` is where they were trying to go, so answering "leave" finishes the
   journey they started instead of dumping them on the home screen. */
let quitMatchDest=null;
function askQuitMatch(dest){
  const ov=$("quitMatchOverlay"); if(!ov){ quitLiveMatch(); showScreen(dest||"home"); return; }
  quitMatchDest=dest||"home";
  const me=ROOM && Array.isArray(ROOM.players) ? ROOM.players.find(p=>p.id===ME) : null;
  const out=!!(me && me.alive===false);
  const msg=$("quitMatchMsg");
  if(msg) msg.textContent = out
    // Already eliminated: the room does not need them, but the rewards do.
    ? "You're out of this round, but the match isn't over. Leaving now gives up your seat for the rematch and forfeits the coins, chest and Leader Points that land when the match ends."
    : "The round is live and it's still your bomb to hold. Leaving forfeits it: your seat goes to a spectator, the room is told, and you get none of the end-of-match rewards.";
  ov.classList.add("show");
  AudioFX.play("ui_error",{vol:.16});
  // Focus the safe answer, so Enter and a mistaken tap both mean "keep playing".
  setTimeout(()=>{ try{ $("quitMatchStay").focus(); }catch(e){} },40);
}
function closeQuitMatch(){
  const ov=$("quitMatchOverlay"); if(ov) ov.classList.remove("show");
  quitMatchDest=null;
}
function toast(msg,{error=false}={}){
  const t=$("toast"); const wasShowing=t.classList.contains("show");
  t.textContent=msg; t.classList.toggle("bad",!!error); t.classList.add("show");
  // A toast landing on top of one still on screen used to swap the text with
  // no signal that anything changed — restarting the whole entrance for that
  // is jarring, so it gets a quick settle instead (skipped under reduced motion;
  // the CSS animation is already suppressed there, this just avoids the reflow).
  if(wasShowing && !prefersReducedMotion()){
    t.classList.remove("pulse"); void t.offsetWidth; t.classList.add("pulse");
  }
  // Errors were vanishing in the same 2s as "copied!" — long enough to miss and
  // short enough to be unreadable if you looked away. They now hold for 5s.
  clearTimeout(toast._h); toast._h=setTimeout(()=>t.classList.remove("show"),error?5000:2000);
}
function escapeHtml(s){ return String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c])); }

/* ---------------- audio (dopamine-tuned, Web Audio + sample pack) ----------------
   Routing: every effect → master gain (the true Master Volume). Bomb ticks get
   their own bus under master so speech ducking can dip them without touching
   UI sounds or explosions. sfx = master × per-effect gain.                    */
const AudioFX = (() => {
  let ctx=null, master=null, muted=false, echo=null, volume=.5, tickBus=null;
  /* The performance of the Word Rush board currently on screen — which key it
     is in, which instrument it is played on, how a word is spread in time.
     Rolled from the puzzle id when the letters land (AudioFX.rushPerform), so
     every player in the room is holding the same instrument. Null outside the
     mode, and every rush cue falls back to the home key without one. */
  let rushPerf=null;
  /* --- sample engine: real SFX pack, routed through the same master gain --- */
  const SFX_NAMES=["ui_hover","ui_click","ui_click_hi","ui_click_lo","ui_page_open","ui_dropdown_open","ui_dropdown_close","ui_error","ui_success","ui_toggle_on","ui_toggle_off",
    "room_create","room_join","room_copy_code","lobby_player_join","lobby_player_join_hi","lobby_player_join_lo","lobby_player_leave","lobby_ready","lobby_unready","countdown_start","countdown_1","countdown_2","countdown_3","game_start",
    "word_incoming","word_ping","type_tick","type_tick_hi","type_tick_lo","letter_correct","letter_correct_hi","letter_correct_lo","letter_wrong","word_correct","word_correct_alt1","word_failed","word_repeat","turn_change","bomb_pass","bomb_pass_hi","bomb_pass_lo","bomb_catch","pass_near_miss","pass_clutch",
    "fuse_tick","fuse_tick_hi","fuse_tick_lo","bomb_half","bomb_low","bomb_critical","bomb_final","bomb_explosion","post_boom_pop","player_eliminated","player_survive",
    "difficulty_up","difficulty_down","new_round","hard_word","boss_word","final_two","sudden_death",
    "win_sting","lose_sting","round_over","game_over","leaderboard_row","leaderboard_row_hi","leaderboard_row_lo","personal_best","streak_bonus","coin","coin_hi","coin_lo","leader_points","chest_open",
    "profile_open","equip_avatar","equip_arrow","equip_bomb_skin","shop_buy","shop_broke","rare_unlock","chest_buy","reward_fanfare","reward_fanfare_small","daily_open","daily_start","daily_complete","daily_failed","daily_streak",
    /* more takes of the above, the transition whoosh, and the raw instruments */
    "bomb_catch_2","bomb_catch_3","bomb_catch_4","bomb_catch_5","bomb_explosion_2","bomb_explosion_3","bomb_pass_2","bomb_pass_3","chest_lock","chest_lock_2",
    "chest_lock_3","chest_open_2","chest_open_3","chest_riser","chest_riser_2","coin_2","coin_3","equip_avatar_2","equip_bomb_skin_2","heartbeat","inst_bell",
    "inst_noise","inst_thump","leaderboard_row_2","leaderboard_row_3","letter_correct_2","letter_correct_3","letter_wrong_2","lobby_player_join_2","lobby_player_join_3",
    "new_round_2","post_boom_pop_2","shop_buy_2","shop_buy_3","streak_bonus_2","travel","travel_2","travel_3","travel_4","type_tick_2","type_tick_3","ui_click_2",
    "ui_click_3","ui_dropdown_close_2","ui_dropdown_open_2","ui_error_2","ui_hover_2","ui_hover_3","ui_page_open_2","ui_page_open_3","ui_success_2","ui_success_3",
    "word_correct_2","word_correct_3","word_correct_4","word_correct_alt1_2","word_correct_alt1_3","word_failed_2","word_failed_3"];
  const raw={}, buffers={};
  /* --- takes ---
     Most sounds ship as several takes cut from different recordings
     (scripts/build-cv-sfx.py). Asking for the plain name plays any of them
     except the one that played last; asking for a take by its full name
     still plays exactly that one. The countdown is numbered, not takes. */
  const TAKES={}, lastTake={};
  for(const n of SFX_NAMES){
    const base=/^countdown_/.test(n) ? n : n.replace(/_(hi|lo|\d)$/,"");
    (TAKES[base]=TAKES[base]||[]).push(n);
  }
  function pickTake(name){
    const all=TAKES[name]; if(!all || all.length<2) return name;
    const ready=all.filter(n=>buffers[n]); if(ready.length<2) return ready[0]||name;
    const fresh=ready.filter(n=>n!==lastTake[name]);
    return (lastTake[name]=fresh[Math.floor(Math.random()*fresh.length)]);
  }
  /* --- two-stage loading -------------------------------------------------
     The full pack is 89 sounds, so fetching it all at module scope used to put ~2.8 MB of uncompressed
     audio on the wire before the player had typed their name — competing
     with the socket handshake and the avatar sprite for the first connection.
     Now only the handful of sounds the HOME SCREEN can actually trigger are
     fetched up front; the other ~80 are pulled the moment the AudioContext
     is created, which by browser policy is the first real user gesture —
     i.e. once someone is committed to playing, not while they are reading. */
  const EAGER_NAMES=["ui_hover","ui_click","ui_click_hi","ui_click_lo","ui_page_open","ui_error","ui_success","room_create","room_join"];
  let restRequested=false;
  /* Opus at 96 kbps (mono) first: past the point where anyone can pick it from the
     original, at a fraction of the bytes. FLAC (lossless) is next for a
     browser that cannot decode Ogg Opus, which is mostly Safari before 18.4,
     and WAV after that. A file that fails to load or decode moves down one. */
  const FORMATS=["ogg","flac","wav"];
  const firstFormat=(()=>{ try{ return new Audio().canPlayType('audio/ogg; codecs="opus"')?0:1; }catch(e){ return 1; } })();
  const formatOf={};
  function fetchOne(n){
    if(formatOf[n]===undefined) load(n,firstFormat);
  }
  function load(n,f){
    formatOf[n]=f;
    fetch("/audio/sfx/"+n+"."+FORMATS[f]).then(r=>r.ok?r.arrayBuffer():null).then(b=>{
      if(b){ raw[n]=b; if(ctx) decode(n); }
      else nextFormat(n,f);
    }).catch(()=>nextFormat(n,f));
  }
  function nextFormat(n,from){
    if(formatOf[n]!==from || from+1>=FORMATS.length) return;
    delete raw[n]; load(n,from+1);
  }
  // Not before the page has loaded: the home screen's CSS, fonts and code
  // come first, and no sound can play before the first tap anyway.
  if(document.readyState==="complete") EAGER_NAMES.forEach(n=>fetchOne(n));
  else addEventListener("load",()=>EAGER_NAMES.forEach(n=>fetchOne(n)),{once:true});
  function fetchRest(){ if(restRequested) return; restRequested=true; SFX_NAMES.forEach(n=>fetchOne(n)); }
  // Safety net: if the player somehow reaches gameplay without ever tripping
  // ensure() (all audio muted from a saved setting), still warm the pack when
  // the tab has been idle for a moment so a later unmute isn't silent.
  // Not on a connection that asked to save data: there the first tap decides.
  if(!(navigator.connection && navigator.connection.saveData)) (window.requestIdleCallback||(f=>setTimeout(f,3000)))(()=>fetchRest(),{timeout:8000});
  function decode(n){
    if(!raw[n]||buffers[n]) return;
    const f=formatOf[n];
    const p=ctx.decodeAudioData(raw[n].slice(0), buf=>{ buffers[n]=buf; delete raw[n]; }, ()=>nextFormat(n,f));
    if(p&&p.catch) p.catch(()=>{});   // the error callback above already handled it
  }
  function decodeAll(){ SFX_NAMES.forEach(decode); }
  function ensure(){
    fetchRest(); // first gesture → pull the rest of the pack
    if(!ctx){ ctx=new (window.AudioContext||window.webkitAudioContext)();
      master=ctx.createGain(); master.gain.value=volume; master.connect(ctx.destination);
      tickBus=ctx.createGain(); tickBus.gain.value=1; tickBus.connect(master);
      echo=ctx.createDelay(1); echo.delayTime.value=.17;
      const fb=ctx.createGain(); fb.gain.value=.32; const wet=ctx.createGain(); wet.gain.value=.22;
      echo.connect(fb); fb.connect(echo); echo.connect(wet); wet.connect(master);
      buildRoom();          // the convolution reverb the scored cues are voiced into
      decodeAll(); }
    if(ctx.state==="suspended") ctx.resume();
  }
  /* ---- announcer voice packs (a prize cosmetic) ----
     An announcer is NOT new audio. Every call in ANNOUNCER_SFX already ships
     hi/base/lo variants and a playback rate, so a pack is just a standing
     preference over those two dials: which variant to reach for, and how far
     to bend the pitch. Nothing outside this set is touched — the fuse tick,
     the typing clicks and every UI sound keep their own timing and pitch,
     because a pack that slowed the tick engine down would be a gameplay
     advantage and prize cosmetics are never allowed to be one. */
  const ANNOUNCER_SFX=new Set(["countdown_start","countdown_1","countdown_2","countdown_3","game_start",
    "new_round","round_over","game_over","win_sting","lose_sting","final_two","sudden_death",
    "boss_word","player_eliminated","player_survive","personal_best"]);
  let announcer=null;
  /* Variant suffixes are stripped so "game_over_hi" is still recognised as the
     "game_over" call — playV resolves the variant before play() sees it. */
  function announcerRate(name){
    if(!announcer) return 1;
    return ANNOUNCER_SFX.has(String(name).replace(/_(hi|lo)$/,"")) ? announcer.pitch : 1;
  }
  /* `verb` is how much of this sample is sent to the room (see buildRoom).
     It defaults to SBAudioCore.sfxVerb(name) — the per-sound table that puts
     the WHOLE pack in one space, which is the single thing that stops a dry
     click next to a reverberant fanfare reading as two different apps. Pass
     an explicit number to override, including 0 for bone dry. */
  function play(name,{vol=1,rate=1,when=0,lp=null,bus=null,verb=null}={}){
    if(muted) return false; ensure();
    name=pickTake(name);
    const b=buffers[name]; if(!b) return false;
    /* The reward kit is humanized: a few cents and a few ms, fresh every
       play, so repeats never sound copy-pasted (SBAudioCore.rewardVary). */
    const hv=SBAudioCore.rewardVary ? SBAudioCore.rewardVary(name) : null;
    const t=ctx.currentTime+when+(hv?hv.delay:0), src=ctx.createBufferSource(), g=ctx.createGain();
    src.buffer=b; src.playbackRate.value=rate*announcerRate(name)*(hv?hv.rate:1);
    g.gain.value=vol*(SBAudioCore.sfxLevel ? SBAudioCore.sfxLevel(name) : 1);   // the family's place in the mix
    if(lp){ const f=ctx.createBiquadFilter(); f.type="lowpass"; f.frequency.value=lp; src.connect(f); f.connect(g); }
    else src.connect(g);
    g.connect(bus==="tick"?tickBus:master);
    /* The tick bus is ducked under speech and is a CLOCK — it is never in a
       room, whatever the table says. Everything else takes its send. */
    if(bus!=="tick") send(g, verb==null ? SBAudioCore.sfxVerb(name) : verb);
    src.start(t);
    return true;
  }
  function playV(base,opts={}){ // a take of `base`; an equipped announcer pins which one for its own calls
    if(announcer && ANNOUNCER_SFX.has(base)){
      const pinned=base+"_"+announcer.variant;
      if(buffers[pinned]) return play(pinned,opts);
    }
    return play(base,opts);
  }
  /* --- the instruments are recordings too ---
     cv's bell, steam and boom, prepared as loopable instruments by the build
     script. Every voice below asks for one of these first and only falls back
     to an oscillator or white noise while the pack is still loading, so the
     scored cues and the sample pack are made of the same stuff. The gains
     bring each recording to the level of the oscillator it stands in for. */
  const INST={
    bell:  {hz:523.25, start:.30, loop:100/523.25, gain:1.1},
    noise: {start:.12, loop:.45, gain:1.5}
  };
  /* A held, looping source at `freq`, or null if it is not loaded. Below 150 Hz
     a slowed-down bell is mud, so the low voices keep their sine. */
  function bellSrc(freq,det=0){
    const b=buffers.inst_bell; if(!b || !(freq>=150)) return null;
    const s=ctx.createBufferSource(); s.buffer=b; s.loop=true;
    s.loopStart=INST.bell.start; s.loopEnd=INST.bell.start+INST.bell.loop;
    s.playbackRate.value=freq/INST.bell.hz*Math.pow(2,det/1200);
    return s;
  }
  /* A stretch of noise. A random speed each time, so no two bursts match. */
  function noiseSrc(){
    const b=buffers.inst_noise; if(!b) return null;
    const s=ctx.createBufferSource(); s.buffer=b; s.loop=true;
    s.loopStart=INST.noise.start; s.loopEnd=INST.noise.start+INST.noise.loop;
    s.playbackRate.value=.92+Math.random()*.16;
    return s;
  }
  function gainOf(v){ const g=ctx.createGain(); g.gain.value=v; return g; }
  function tone(freq,dur,{type="sine",vol=.25,slide=null,when=0,wet=false,bus=null}={}){
    if(muted) return; ensure();
    const t=ctx.currentTime+when, g=ctx.createGain();
    const smp=bellSrc(freq), o=smp||ctx.createOscillator();
    if(smp){ if(slide) o.playbackRate.exponentialRampToValueAtTime(Math.max(.06,slide/INST.bell.hz),t+dur); vol*=INST.bell.gain; }
    else {
      o.type=type; o.frequency.setValueAtTime(freq,t);
      if(slide) o.frequency.exponentialRampToValueAtTime(Math.max(30,slide),t+dur);
    }
    /* 4ms onset, not a step: a gain that jumps from 0 to `vol` in one sample
       is a click on every speaker, and it was on every raw tone in the game. */
    const atk=Math.min(.004,dur*.2);
    g.gain.setValueAtTime(.0001,t); g.gain.exponentialRampToValueAtTime(Math.max(.0002,vol),t+atk);
    g.gain.exponentialRampToValueAtTime(.0001,t+dur);
    o.connect(g); g.connect(bus==="tick"?tickBus:master); if(wet) g.connect(echo); o.start(t); o.stop(t+dur+.05);
  }
  function noise(dur,{vol=.5,when=0,lp=null,hp=null,rise=false}={}){
    if(muted) return; ensure();
    const t=ctx.currentTime+when, smp=noiseSrc();
    if(smp) return void steam(smp,t,dur,{vol,lp,hp,rise});
    const len=ctx.sampleRate*dur, buf=ctx.createBuffer(1,len,ctx.sampleRate);
    const d=buf.getChannelData(0);
    // `rise` inverts the envelope: a swell into the hit instead of a decay away
    // from it — the difference between a riser and a crash.
    for(let i=0;i<len;i++) d[i]=(Math.random()*2-1)*(rise? i/len : 1-i/len);
    const src=ctx.createBufferSource(); src.buffer=buf;
    const g=ctx.createGain();
    if(rise){ g.gain.setValueAtTime(.0001,t); g.gain.exponentialRampToValueAtTime(Math.max(.0002,vol),t+dur); }
    else { g.gain.setValueAtTime(.0001,t); g.gain.exponentialRampToValueAtTime(Math.max(.0002,vol),t+Math.min(.003,dur*.2));
           g.gain.exponentialRampToValueAtTime(.0001,t+dur); }
    let node=src;
    if(lp){ const f=ctx.createBiquadFilter(); f.type="lowpass"; f.frequency.value=lp; node.connect(f); node=f; }
    if(hp){ const f=ctx.createBiquadFilter(); f.type="highpass"; f.frequency.value=hp; node.connect(f); node=f; }
    node.connect(g).connect(master); src.start(t);
  }
  /* noise(), played on the steam recording. A burst eases in over 8ms instead
     of snapping, and tops out at 4.5 kHz: this is where most of the old hiss was. */
  function steam(src,t,dur,{vol,lp,hp,rise}){
    const g=ctx.createGain(), peak=Math.max(.0002,vol*INST.noise.gain), top=ctx.createBiquadFilter();
    top.type="lowpass"; top.frequency.value=Math.min(4500,lp||4500);
    g.gain.setValueAtTime(.0001,t);
    if(rise) g.gain.exponentialRampToValueAtTime(peak,t+dur*.92);
    else g.gain.linearRampToValueAtTime(peak,t+Math.min(.008,dur*.25));
    g.gain.exponentialRampToValueAtTime(.0001,t+dur);
    let node=src.connect(top);
    if(hp){ const f=ctx.createBiquadFilter(); f.type="highpass"; f.frequency.value=Math.min(1200,hp); node=node.connect(f); }
    node.connect(g).connect(master); src.start(t); src.stop(t+dur+.03);
  }
  /* A chord, struck or rolled. `spread` is the per-note delay, so the same
     call covers a stab (0) and an arpeggio (0.06) without a second helper. */
  function chord(freqs,{type="triangle",vol=.1,dur=.5,spread=0,when=0,wet=false,detune=1}={}){
    freqs.forEach((f,i)=>tone(f*detune,dur,{type,vol,when:when+i*spread,wet}));
  }
  /* A filtered sweep — the "whoomph" under a lid flying open. Separate from
     noise() because it is pitched: an oscillator swept through a moving
     lowpass reads as air moving, white noise alone reads as static. */
  function sweep(from,to,dur,{vol=.16,type="sawtooth",when=0,lp=2600}={}){
    if(muted) return; ensure();
    const t=ctx.currentTime+when, o=ctx.createOscillator(), g=ctx.createGain(), f=ctx.createBiquadFilter();
    o.type=type; o.frequency.setValueAtTime(from,t); o.frequency.exponentialRampToValueAtTime(Math.max(30,to),t+dur);
    f.type="lowpass"; f.frequency.setValueAtTime(Math.min(lp,from*4),t); f.frequency.exponentialRampToValueAtTime(lp,t+dur);
    g.gain.setValueAtTime(.0001,t); g.gain.exponentialRampToValueAtTime(vol,t+dur*.28); g.gain.exponentialRampToValueAtTime(.0001,t+dur);
    o.connect(f); f.connect(g); g.connect(master); o.start(t); o.stop(t+dur+.05);
  }
  /* ================= the studio bus: a room, and instruments ==============
     Everything above this line is the game's original toolkit — oscillators
     and noise straight into the master, with one 170ms feedback delay called
     `echo` standing in for reverb. That toolkit is correct for a fuse tick
     and a keystroke, and it is exactly why the leaderboard sounded cheap: a
     delay line REPEATS a sound, it does not surround it, and a bare
     oscillator playing a major triad is a jingle no matter how it is mixed.

     What follows is a small studio: one convolution reverb on a send, and
     six voices built the way real instruments are built (a strike, a body, a
     decay, and something moving underneath). The leaderboard is
     scored entirely out of these; nothing else in the game is touched, so a
     regression here can only ever be a leaderboard regression.
     ===================================================================== */

  /* ---- the room ----
     A procedurally generated impulse response: exponentially decaying noise
     with a 14ms pre-delay (so the direct sound always lands first and the
     room arrives behind it) and the two channels decorrelated, which is the
     entire reason a convolver sounds wide and a delay does not. Damped at
     5.2kHz because an undamped IR is a hiss, not a hall.

     Built once, on the same first gesture that builds the AudioContext.
     Voices reach it through per-voice SEND gains, so each note chooses how
     wet it is — the alternative (a wet master) drowns the ticks and the
     typing along with the fanfare. */
  let verbIn=null;
  function buildRoom(){
    if(!ctx || verbIn) return;
    const secs=2.1, rate=ctx.sampleRate, len=Math.max(1,Math.floor(secs*rate)), pre=Math.floor(.014*rate);
    const ir=ctx.createBuffer(2,len,rate);
    for(let ch=0;ch<2;ch++){
      const d=ir.getChannelData(ch);
      // (1-t)^2.6 is the tail; the slow sine on top is early reflections,
      // offset per channel so the two ears never hear the same room. Both move
      // far slower than the noise under them, so they are worked out every 64
      // samples and joined with straight lines: this runs inside the player's
      // very first tap, and per-sample it held a phone up for 150 ms.
      const env=i=>{ const t=Math.min(1,(i-pre)/(len-pre)); return Math.pow(1-t,2.6)*(1+.35*Math.sin(t*90+ch*2.1)); };
      for(let i=pre,e=env(pre);i<len;i+=64){
        const next=env(i+64), step=(next-e)/64;
        for(let k=0;k<64 && i+k<len;k++) d[i+k]=(Math.random()*2-1)*(e+step*k);
        e=next;
      }
    }
    try{
      const conv=ctx.createConvolver(); conv.buffer=ir; conv.normalize=true;
      const damp=ctx.createBiquadFilter(); damp.type="lowpass"; damp.frequency.value=5200;
      const wet=ctx.createGain(); wet.gain.value=.9;
      verbIn=ctx.createGain(); verbIn.gain.value=1;
      verbIn.connect(damp); damp.connect(conv); conv.connect(wet); wet.connect(master);
    }catch(e){ verbIn=null; }   // no convolver (very old Safari): the voices still play dry
  }
  /* One send from a voice's output into the room. Amount is per-note. */
  function send(node,amount){
    if(!verbIn || !(amount>0)) return;
    const s=ctx.createGain(); s.gain.value=Math.min(1,amount);
    node.connect(s); s.connect(verbIn);
  }
  /* Stereo placement. Two bells 0.3 apart stop being one sound in the middle
     of your head and start being two players on a stage. */
  function outTo(node,{pan=0,verb=0}={}){
    let tail=node;
    if(pan && ctx.createStereoPanner){
      const p=ctx.createStereoPanner(); p.pan.value=Math.max(-1,Math.min(1,pan));
      node.connect(p); tail=p;
    }
    tail.connect(master); send(tail,verb);
  }

  /* ---- bell: struck FM metal ----
     A sine carrier whose frequency is modulated by an INHARMONIC partner
     (ratio 2.02–3.01, never a whole number), with the modulation index
     collapsing in the first third of the note. That collapse is the strike:
     bright and clangy for 200ms, then a pure ringing tone. It is the
     difference between a bell and a beep, and it is one extra oscillator. */
  function bell(freq,{dur=1.6,vol=.08,when=0,ratio=2.74,index=1.8,verb=.55,pan=0,tone=1,det=0}={}){
    if(muted) return; ensure(); if(!ctx) return;
    const t=ctx.currentTime+when;
    const smp=bellSrc(freq,det);
    if(smp){
      const g=ctx.createGain(), lp=ctx.createBiquadFilter();
      lp.type="lowpass";
      lp.frequency.setValueAtTime(Math.min(7000,freq*8*tone),t);
      lp.frequency.exponentialRampToValueAtTime(Math.max(300,freq*2.2),t+dur);
      g.gain.setValueAtTime(.0001,t);
      g.gain.exponentialRampToValueAtTime(Math.max(.0002,vol*INST.bell.gain),t+.006);
      g.gain.exponentialRampToValueAtTime(.0001,t+dur);
      smp.connect(lp); lp.connect(g); outTo(g,{pan,verb});
      smp.start(t); smp.stop(t+dur+.06);
      return;
    }
    const car=ctx.createOscillator(), mod=ctx.createOscillator();
    const mg=ctx.createGain(), g=ctx.createGain(), lp=ctx.createBiquadFilter();
    /* `det` is CENTS, and it is deliberately not a change of frequency: a
       struck instrument is never twice struck identically, and ±11 cents is
       that — the note is the note (see the in-key test in audio.test.js), it
       just stops two performances of one cue phasing into each other. */
    car.type="sine"; car.frequency.value=freq; car.detune.value=det;
    mod.type="sine"; mod.frequency.value=freq*ratio; mod.detune.value=det;
    mg.gain.setValueAtTime(freq*index,t);
    mg.gain.exponentialRampToValueAtTime(Math.max(1,freq*index*.02),t+Math.min(.55,dur*.34));
    mod.connect(mg); mg.connect(car.frequency);
    lp.type="lowpass";
    lp.frequency.setValueAtTime(Math.min(16000,freq*9*tone),t);
    lp.frequency.exponentialRampToValueAtTime(Math.max(300,freq*2.2),t+dur);
    g.gain.setValueAtTime(.0001,t);
    g.gain.exponentialRampToValueAtTime(Math.max(.0002,vol),t+.006);   // struck, not faded in
    g.gain.exponentialRampToValueAtTime(.0001,t+dur);
    car.connect(lp); lp.connect(g);
    outTo(g,{pan,verb});
    car.start(t); mod.start(t); car.stop(t+dur+.06); mod.stop(t+dur+.06);
  }

  /* ---- pad: the bed ----
     Two detuned oscillators per note through ONE slowly-opening lowpass.
     The detune (±6 cents) is what stops a chord sounding like a synth preset:
     real players are never exactly in tune with each other. `vol` is the
     peak of the SUMMED pad, so adding notes never makes the bed louder. */
  function pad(freqs,{dur=2,vol=.05,when=0,detune=6,type="sawtooth",cut=[320,2200],verb=.6,pan=0}={}){
    if(muted) return; ensure(); if(!ctx) return;
    const list=(freqs||[]).filter(f=>f>0); if(!list.length) return;
    const t=ctx.currentTime+when, g=ctx.createGain(), f=ctx.createBiquadFilter();
    f.type="lowpass"; f.Q.value=.7;
    f.frequency.setValueAtTime(cut[0],t);
    f.frequency.exponentialRampToValueAtTime(Math.max(60,cut[1]),t+dur*.45);
    f.frequency.exponentialRampToValueAtTime(Math.max(60,cut[0]*.8),t+dur);
    list.forEach(fr=>[-detune,detune].forEach(d=>{
      let o=bellSrc(fr,d);
      if(o) o.connect(gainOf(INST.bell.gain)).connect(f);
      else { o=ctx.createOscillator(); o.type=type; o.frequency.value=fr; o.detune.value=d; o.connect(f); }
      o.start(t); o.stop(t+dur+.06);
    }));
    const peak=Math.max(.0002,vol/(list.length*2));
    g.gain.setValueAtTime(.0001,t);
    g.gain.exponentialRampToValueAtTime(peak,t+dur*.32);               // a swell, never a stab
    g.gain.setValueAtTime(peak,t+dur*.62);
    g.gain.exponentialRampToValueAtTime(.0001,t+dur);
    f.connect(g); outTo(g,{pan,verb});
  }

  /* ---- sub: the floor ----
     One sine below the root with a small downward pitch drift, which is what
     makes a low note read as WEIGHT rather than as a hum. Never sent to the
     room: reverb on a sub is mud on every speaker smaller than a cinema. */
  function sub(freq,{dur=1.2,vol=.16,when=0,drop=.9}={}){
    if(muted) return; ensure(); if(!ctx) return;
    const t=ctx.currentTime+when, o=ctx.createOscillator(), g=ctx.createGain();
    o.type="sine"; o.frequency.setValueAtTime(freq,t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20,freq*drop),t+dur);
    g.gain.setValueAtTime(.0001,t);
    g.gain.exponentialRampToValueAtTime(Math.max(.0002,vol),t+.03);
    g.gain.exponentialRampToValueAtTime(.0001,t+dur);
    o.connect(g); g.connect(master); o.start(t); o.stop(t+dur+.06);
  }

  /* ---- air: breath ----
     Band-passed noise swept across the spectrum. `rise` (the default) is the
     inhale before an arrival; `fall` is the shimmer that comes off the top of
     a chord once it has landed. Both are quiet by construction — air is felt
     more than heard, and the moment you can pick it out it is too loud. */
  function air(dur,{vol=.04,when=0,from=400,to=5200,q=.8,verb=.4,pan=0,fall=false}={}){
    if(muted) return; ensure(); if(!ctx) return;
    const t=ctx.currentTime+when;
    let src=noiseSrc();
    if(src){ from=Math.min(from,3600); to=Math.min(to,3600); vol*=INST.noise.gain; }   // air you feel, not hiss
    else {
      const len=Math.max(1,Math.floor(ctx.sampleRate*dur));
      const buf=ctx.createBuffer(1,len,ctx.sampleRate), d=buf.getChannelData(0);
      for(let i=0;i<len;i++) d[i]=Math.random()*2-1;
      src=ctx.createBufferSource(); src.buffer=buf;
    }
    const bp=ctx.createBiquadFilter(); bp.type="bandpass"; bp.Q.value=q;
    bp.frequency.setValueAtTime(Math.max(40,from),t);
    bp.frequency.exponentialRampToValueAtTime(Math.max(40,to),t+dur);
    const g=ctx.createGain();
    if(fall){ g.gain.setValueAtTime(Math.max(.0002,vol),t); g.gain.exponentialRampToValueAtTime(.0001,t+dur); }
    else { g.gain.setValueAtTime(.0001,t); g.gain.exponentialRampToValueAtTime(Math.max(.0002,vol),t+dur*.82);
           g.gain.exponentialRampToValueAtTime(.0001,t+dur); }
    src.connect(bp); bp.connect(g); outTo(g,{pan,verb}); src.start(t); src.stop(t+dur+.05);
  }

  /* ---- impact: the arrival ----
     A felt mallet on a big drum, not an explosion: a short filtered noise
     transient for the contact, a sine body that drops a fifth as it decays
     for the weight. The leaderboard's one loud moment, and it lasts 250ms. */
  function impact({vol=.24,when=0,f=88,verb=.3}={}){
    if(muted) return; ensure(); if(!ctx) return;
    const t=ctx.currentTime+when;
    if(buffers.inst_thump){
      const s=ctx.createBufferSource(), sg=gainOf(vol*1.1);
      s.buffer=buffers.inst_thump; s.playbackRate.value=Math.max(.6,Math.min(1.6,f/88))*(.96+Math.random()*.08);
      s.connect(sg); outTo(sg,{verb}); s.start(t); return;
    }
    noise(.075,{vol:vol*.42,lp:1300,when});                        // contact
    const o=ctx.createOscillator(), g=ctx.createGain();
    o.type="sine"; o.frequency.setValueAtTime(f,t);
    o.frequency.exponentialRampToValueAtTime(Math.max(24,f*.62),t+.26);
    g.gain.setValueAtTime(.0001,t);
    g.gain.exponentialRampToValueAtTime(Math.max(.0002,vol),t+.008);
    g.gain.exponentialRampToValueAtTime(.0001,t+.30);
    o.connect(g); outTo(g,{verb}); o.start(t); o.stop(t+.36);
  }

  /* ---- pluck: the mallet ----
     Marimba-ish: a triangle body plus a noise chiff at the very front,
     through a lowpass that slams shut. Short, warm, and — unlike the game's
     old `tone()` blip — it has an attack you can hear, which is what makes
     fifty of them in a row read as an instrument being played rather than a
     UI repeating itself. `tone` opens the filter for the brighter ranks. */
  function pluck(freq,{dur=.4,vol=.06,when=0,verb=.35,pan=0,tone=6,det=0}={}){
    if(muted) return; ensure(); if(!ctx) return;
    const t=ctx.currentTime+when;
    const smp=bellSrc(freq,det);
    if(smp){   // the bell with a hand on it: same strike, damped
      const g=ctx.createGain(), lp=ctx.createBiquadFilter();
      lp.type="lowpass";
      lp.frequency.setValueAtTime(Math.min(6000,freq*tone),t);
      lp.frequency.exponentialRampToValueAtTime(Math.max(240,freq*1.4),t+dur*.7);
      g.gain.setValueAtTime(.0001,t);
      g.gain.exponentialRampToValueAtTime(Math.max(.0002,vol*INST.bell.gain),t+.004);
      g.gain.exponentialRampToValueAtTime(.0001,t+dur);
      smp.connect(lp); lp.connect(g); outTo(g,{pan,verb});
      smp.start(t); smp.stop(t+dur+.05);
      if(vol>.03) noise(.03,{vol:vol*.3,hp:900,lp:3200,when});
      return;
    }
    const o=ctx.createOscillator(), o2=ctx.createOscillator();
    const g=ctx.createGain(), lp=ctx.createBiquadFilter();
    o.type="triangle"; o.frequency.value=freq; o.detune.value=det;        // `det` is cents — see bell()
    o2.type="sine"; o2.frequency.value=freq*2.01; o2.detune.value=4+det;  // a touch of shell
    const g2=ctx.createGain(); g2.gain.value=.28; o2.connect(g2);
    lp.type="lowpass";
    lp.frequency.setValueAtTime(Math.min(15000,freq*tone),t);
    lp.frequency.exponentialRampToValueAtTime(Math.max(240,freq*1.4),t+dur*.7);
    g.gain.setValueAtTime(.0001,t);
    g.gain.exponentialRampToValueAtTime(Math.max(.0002,vol),t+.004);
    g.gain.exponentialRampToValueAtTime(.0001,t+dur);
    o.connect(lp); g2.connect(lp); lp.connect(g);
    outTo(g,{pan,verb});
    o.start(t); o2.start(t); o.stop(t+dur+.05); o2.stop(t+dur+.05);
    if(vol>.03) noise(.02,{vol:vol*.3,hp:1200,lp:4200,when});                     // the chiff of the strike
  }

  /* ---- the conductor ----
     Renders one scored cue — an ordered list of {v, when, …} events from
     SBAudioCore — through the voices above. The score lives in audio-core.js
     precisely so it can be asserted in Node without a browser; this is the
     only place that turns it into sound. An unknown voice name is ignored
     rather than thrown: a cue is decoration, and decoration must never be
     able to take a screen down with it. */
  function renderCue(events,level){
    if(muted || !events || !events.length) return;
    ensure(); if(!ctx) return;
    /* Everyday cues sit at CUE_CALM; the big moments pass level 1. */
    const lv=level==null ? (SBAudioCore.CUE_CALM||1) : level;
    for(const raw of events){
      const e=(lv!==1 && raw && raw.vol!=null) ? Object.assign({},raw,{vol:raw.vol*lv}) : raw;
      switch(e && e.v){
        case "bell":   bell(e.f,e); break;
        case "pad":    pad(e.f,e); break;
        case "sub":    sub(e.f,e); break;
        case "pluck":  pluck(e.f,e); break;
        case "air":    air(e.dur,e); break;
        case "impact": impact(e); break;
        default: break;
      }
    }
  }

  /* ---- chest scoring ----
     One place decides what a chest SOUNDS like at each beat, so the cinematic
     never has to hand-pick frequencies inline. Every tier and rarity is the
     same five moments — riser, seal, lid, reveal, payoff — transposed and
     re-voiced rather than reinvented, which is what makes a Bronze open and
     an Ultra open feel like the same ceremony at different stakes. */
  const CHEST_ROOT={bronze:196,silver:220,daily:233.08,golden:261.63,ultra:174.61}; // G3 A3 A#3 C4 F3
  /* ---- the performance of THIS opening ----
     One seed, chosen when the chest goes on stage (ChestStage.next), decides
     how every beat of the ceremony is played: which degree of the scale the
     payoff sits on, how the chord is voiced, what the seal is MADE of, which
     way the gold runs. See "ONE OPENING, ONE PERFORMANCE" in audio-core.js
     for why, and for the one thing it is never allowed to touch (the level).

     Nothing here is required: with no performance set, every cue falls back
     to the house arrangement, which is the score exactly as it was. */
  let chestPerf=null;
  function perf(){
    if(chestPerf) return chestPerf;
    if(!SBAudioCore.chestPerformance) return null;
    return (chestPerf=SBAudioCore.chestPerformance(Math.random()));
  }
  /* The physical half of the chest is noise and sweeps rather than notes, so
     it varies by MATERIAL and GESTURE instead of by key — the tier's root is
     the tier's identity and a performance must never move it, or an Ultra
     would sometimes open in a Bronze's voice. A few cents of detune is all
     the pitch variance it gets. */
  function chestDet(){ const p=perf(); return p?p.drift:0; }
  function chestBend(){ return Math.pow(2,chestDet()/1200); }
  const RARITY_CHORD={
    common:    [1, 1.5, 2],                 // root–fifth–octave: plain, resolved
    uncommon:  [1, 1.25, 1.5, 2],           // major triad
    rare:      [1, 1.25, 1.5, 2, 2.5],      // add the ninth up top
    epic:      [1, 1.2, 1.5, 1.8, 2, 2.4],  // minor-ish stack, wider and richer
    legendary: [1, 1.25, 1.5, 2, 2.5, 3, 4] // full overtone tower
  };
  return {
    ensure, play, playV,
    /* one bomb tick, routed to the duckable tick bus; TickEngine owns the cadence */
    playTick({vol=.15,rate=1}={}){ if(vol<=0) return; if(playV("fuse_tick",{vol,rate,bus:"tick"})) return; tone(700+rate*600,.04,{type:"square",vol:Math.min(.14,vol*.7),bus:"tick"}); },
    /* speech ducking for ticks: smooth ramp so the dip never clicks */
    duckTicks(down,{to=.4,ms=200}={}){ if(!ctx||!tickBus) return; const t=ctx.currentTime;
      tickBus.gain.cancelScheduledValues(t); tickBus.gain.setValueAtTime(tickBus.gain.value,t);
      tickBus.gain.linearRampToValueAtTime(down?to:1, t+ms/1000); },
    heartbeat(){ if(play("heartbeat",{vol:.35})) return; tone(58,.14,{type:"sine",vol:.5}); tone(52,.14,{type:"sine",vol:.4,when:.17}); },
    /* A run of correct answers CLIMBS. The ladder (SBAudioCore.streakCue) is
       layered ON TOP of whichever sample plays, never instead of it: the
       sample is the "right!", the ladder is the "…again, and again, and
       again". streak_bonus now waits until 5 — below that the ladder is
       already saying it, and two cues saying one thing is how the old mix
       got muddy. */
    correct(streak=1){
      const s=Math.max(1,streak|0);
      renderCue(SBAudioCore.streakCue && SBAudioCore.streakCue(s));
      const alt = s>=3 && buffers["word_correct_alt1"] ? "word_correct_alt1" : "word_correct";
      if(play(alt,{vol:.4})){ if(s>=5) play("streak_bonus",{vol:.2,when:.3}); return; }
      const cap=Math.min(s,8), base=1+(cap-1)*.06;
      [523,659,784,1047].forEach((f,i)=>tone(f*base,.16,{type:"triangle",vol:.14,when:i*.055,wet:true}));
      tone(1568*base,.32,{type:"sine",vol:.08,when:.26,wet:true}); noise(.14,{vol:.05,lp:7000,when:.04});
      if(s>=3) [1319,1568,2093].forEach((f,i)=>tone(f*base,.12,{type:"sine",vol:.07,when:.32+i*.05,wet:true}));
      if(s>=5) tone(2637*base,.4,{type:"sine",vol:.06,when:.5,wet:true}); },
    /* ---- Word Rush: the board is an instrument ----
       See "THE BOARD IS AN INSTRUMENT" in audio-core.js for the design. Every
       call here takes the ROUND's performance (`perf`) — the key, the voice
       and the phrasing that board is being played in — so the same word on
       two different boards is two different tunes, and every screen in the
       room is playing the same instrument.

       All of these are pure cues with no sample under them. That is
       deliberate: the wav pack has one "correct" hit, and one hit cannot be a
       melody. The pack is still used where a pack is right (the explosion,
       the countdown voice); the board itself is played. */
    /* The performance of THIS board. Set once when the letters land. */
    rushPerform(seed){ rushPerf = SBAudioCore.rushPerformance ? SBAudioCore.rushPerformance(seed) : null; return rushPerf; },
    rushPerf(){ return rushPerf; },
    /* The board arriving — the instrument introducing its own range. */
    rushBoard(){ renderCue(SBAudioCore.rushBoardCue && SBAudioCore.rushBoardCue(rushPerf)); },
    /* One keystroke. The quietest thing in the mode: it fires on every letter
       of every word anybody types, so it is texture, never an effect. */
    rushLetter(slot){ renderCue(SBAudioCore.rushLetterCue && SBAudioCore.rushLetterCue(slot, rushPerf)); },
    /* A word, played back as its own melody. `slots` is the seat of each
       letter in the order it was typed — the tune is the player's, not
       ours. */
    rushWord(slots,{chain=1,pangram=false}={}){
      renderCue(SBAudioCore.rushWordCue && SBAudioCore.rushWordCue(slots,{...(rushPerf||{}),chain,pangram}));
      /* The pack's "right!" still lands underneath, bent up with the chain —
         it is the transient the melody hangs on, and without it a find has no
         attack on a phone speaker. Quiet: the tune is the reward. */
      const climb=Math.min(Math.max(1,chain|0)-1,8);
      play(climb>=2&&buffers["word_correct_alt1"]?"word_correct_alt1":"word_correct",{vol:.20+climb*.008,rate:1+climb*.03,verb:.2});
    },
    /* The jackpot: the whole board struck as one chord, which is what a
       pangram is. The loudest cue in the mode, and the only one allowed. */
    rushPangram(){
      renderCue(SBAudioCore.rushPangramCue && SBAudioCore.rushPangramCue(rushPerf),1);
      play("rare_unlock",{vol:.34});
    },
    /* Being told no — five mistakes, five sounds, each about its own mistake.
       No sample: the pack's error buzz is the same buzz for all five, which is
       the thing this replaces. */
    rushReject(reason){ renderCue(SBAudioCore.rushRejectCue && SBAudioCore.rushRejectCue(reason, rushPerf)); },
    /* One second of the last ten, climbing as the number falls. */
    rushClock(secs){ renderCue(SBAudioCore.rushClockCue && SBAudioCore.rushClockCue(secs, rushPerf)); },
    /* The announcer's banner, one cue per TONE, in the board's key — see the
       announcer note in audio-core.js for why six borrowed samples from three
       other parts of the game had to go. */
    rushCall(tone){ renderCue(SBAudioCore.rushCallCue && SBAudioCore.rushCallCue(tone, rushPerf)); },
    /* The match opening. The one cue in the mode allowed to be a performance
       — it plays once, over a cinematic nobody is trying to type through. */
    rushCinema(){ renderCue(SBAudioCore.rushCinemaCue && SBAudioCore.rushCinemaCue(rushPerf)); },

    /* ---- Word Rush: the combo ----
       The arena celebrates a correct word. Word Rush celebrates a RUN, and
       it needs its own voice or the mode sounds like a reskin of the arena.
       Two parts, both scaled by the chain: the hit (the word_correct sample,
       bent up a little further with every rung so the pack itself climbs)
       and the score (SBAudioCore.rushComboCue — a whole scale step per word,
       with a bell over it and a floor under it once the run gets real).

       The sample is bent, not swapped: an eight-word combo is the same
       "right!" the first word got, played by somebody who has stopped being
       careful. Capped at a fifth so the top of a combo is still a sound and
       not a chipmunk. */
    rushCombo(chain=1){
      const n=Math.max(1,chain|0), climb=Math.min(n-1,8);
      renderCue(SBAudioCore.rushComboCue && SBAudioCore.rushComboCue(n, rushPerf));
      const alt = n>=3 && buffers["word_correct_alt1"] ? "word_correct_alt1" : "word_correct";
      if(play(alt,{vol:.36+climb*.012,rate:1+climb*.037})) return;
      // No pack loaded: the cue above is already the whole feedback, so all
      // that is missing is a transient to hang it on.
      tone(520*(1+climb*.05),.05,{type:"triangle",vol:.1});
    },
    /* The combo running out. Deliberately small — see rushComboBreakCue. */
    rushComboBreak(chain=0){ renderCue(SBAudioCore.rushComboBreakCue && SBAudioCore.rushComboBreakCue(chain, rushPerf)); },
    wrong(){ if(play("word_failed",{vol:.42})) return;
      tone(220,.3,{type:"sawtooth",vol:.16,slide:95}); tone(160,.45,{type:"square",vol:.1,slide:60,when:.08}); },
    deny(){ if(play("ui_error",{vol:.38})) return; tone(220,.25,{type:"square",vol:.12,slide:120}); },
    crack(){ noise(.12,{vol:.35,lp:1800}); tone(180,.15,{type:"square",vol:.2,slide:80}); },

    /* ---- chest ceremony ----
       Five scored moments, all built from the tier's root note so a Bronze
       open and an Ultra open are recognisably the same ritual at different
       stakes. Samples are layered UNDER the synth (never instead of it) —
       the wav pack has one chest_open hit, and one hit cannot carry a
       twelve-second cinematic on its own. */
    /* The cursor landing on a chest that is worth a ceremony. Deliberately
       NOT the shelf's ui_hover click: a low swell on the tier's own root,
       one octave down, with the fifth ghosted over it. Quiet enough to sit
       under a conversation, long enough that moving the mouse across the
       shelf never machine-guns it (the caller throttles too). */
    chestHover(tier){
      const root=(CHEST_ROOT[tier]||220)*(1+(Math.random()-.5)*.008);
      tone(root*.5,.9,{type:"sine",vol:.075});
      tone(root*1.5,.7,{type:"triangle",vol:.028,when:.06,wet:true});
      noise(.5,{vol:.02,lp:700,rise:true});
    },
    /* Start a new performance. Seeded by the opening's own id, so a chest
       sounds the way that chest sounds — a reconnect resumes into the same
       ceremony rather than a different one — and every beat below reads from
       the same choice. */
    chestPerform(seed){ chestPerf=SBAudioCore.chestPerformance?SBAudioCore.chestPerformance(seed):null; return chestPerf; },
    /* One tap of the charge. Every tap is a NOTE, climbing a pentatonic
       ladder as the chest heats, played on mallet and glass so the run reads
       as music filling up rather than a meter ticking. Near the top it gets
       brighter, gains a glassy octave and a breath of sparkle: the chest is
       about to give, and you can hear it wanting to. */
    chestCharge(tier,heat){
      const root=(CHEST_ROOT[tier]||220)*chestBend();
      const h=Math.max(0,Math.min(1,heat||0));
      const p=perf();
      const LADDERS=[[1,1.125,1.25,1.5,1.6875,2,2.25,2.5,3,3.375,3.75,4],
                     [1,1.25,1.5,1.6875,2,2.25,2.5,3,3.375,4,4.5,5],
                     [1,1.125,1.5,1.6875,2,2.25,2.5,3,3.375,3.75,4,4.5]];
      const ladder=LADDERS[p?p.seed%LADDERS.length:0];
      const f=root*ladder[Math.min(ladder.length-1,Math.floor(h*ladder.length))];
      const det=(Math.random()-.5)*10;
      pluck(f*2,{dur:.32+h*.2,vol:.07+h*.08,verb:.25+h*.2,tone:4+h*3,det,pan:(Math.random()-.5)*.3});
      if(h>.35) bell(f*4,{dur:.5+h*.5,vol:.02+h*.04,ratio:2.4,index:.9,verb:.45,det,when:.015});
      if(h>.7)  air(.18,{vol:.012+h*.02,from:3200,to:7800,verb:.4,fall:true,when:.02});
    },
    /* ---- THE ULTRA CEREMONY ----
       Four cues that only the endgame chest ever spends, because the whole
       point of them is that most opens do NOT get them. Every other tier
       walks straight from the shelf into CHARGING; an Ultra gets an arrival,
       three seals struck one at a time, a silence, and a detonation.

       1 — THE ARRIVAL. Under a black screen with nothing on it: the tier root
       two octaves down, held long enough to be felt rather than heard, a slow
       inhale over the top of it, and the chest's own chord ghosted in behind.
       It is three seconds of the game refusing to get on with it, which is the
       only way to make the next ten feel expensive. */
    chestSummon(tier){
      const root=CHEST_ROOT[tier]||220;
      tone(root*.25,2.6,{type:"sine",vol:.36});
      tone(root*.5,2.0,{type:"sine",vol:.15,when:.06});
      tone(root*.2495,2.6,{type:"sine",vol:.20,when:.02});   // a hair flat: the beating IS the dread
      sweep(root*.25,root*.6,1.9,{vol:.10,type:"sawtooth",lp:520});
      noise(2.1,{vol:.075,lp:640,hp:50,rise:true});
      chord([root,root*1.5,root*2,root*3],{type:"sine",vol:.035,dur:2.4,spread:.16,wet:true});
      play("rare_unlock",{vol:.14,rate:.5});
    },
    /* 2 — A SEAL GIVING. Three of these across the charge, each a semitone
       band higher and louder than the last, so the build is a COUNT and not a
       ramp: you can hear how many are left. The last one is nearly the lid. */
    chestLock(tier,i,total){
      const root=(CHEST_ROOT[tier]||220)*chestBend();
      const k=(i+1)/Math.max(1,total);                 // 1/3, 2/3, 1
      const up=Math.pow(2,i*2/12);
      if(play("chest_lock",{vol:.34+k*.2,rate:.94+k*.1})){
        tone(root*2*up,.3,{vol:.05+k*.04,when:.02,wet:true});     // which seal this was, as a note
        if(i+1>=total) chord([root*2,root*3,root*4],{vol:.05,dur:.9,spread:.03,wet:true});
        return;
      }
      noise(.13,{vol:.22+k*.16,lp:3400+k*3200,hp:260});
      tone(root*.5*up,.30,{type:"triangle",vol:.15+k*.10,slide:root*.3});
      tone(root*2*up,.16,{type:"triangle",vol:.07+k*.05,when:.02,wet:true});
      tone(root*.25,.5,{type:"sine",vol:.16+k*.16,when:.01});     // the floor drops a little each time
      if(i+1>=total){ // the last seal rings the room
        chord([root*2,root*3,root*4],{type:"sine",vol:.05,dur:.9,spread:.03,wet:true});
        noise(.32,{vol:.09,lp:9000,hp:3000,when:.05});
      }
    },
    /* 3 — THE SILENCE. Not an absence of cues: an actual, audible vacuum. The
       music ducks to nothing, a sub tone falls away under it, and one heart
       beats twice in the gap. Three quarters of a second of this is worth more
       than another layer of riser, because the ear has spent four and a half
       seconds being filled and the only thing left that can surprise it is
       emptiness. */
    chestHush(tier,ms){
      const root=CHEST_ROOT[tier]||220, s=Math.max(.2,(ms||500)/1000);
      Music.setDuck(0); AudioFX.duckTicks(true,{to:0,ms:60});
      sweep(root*.5,root*.16,s*.9,{vol:.13,type:"sine",lp:340});
      if(!play("heartbeat",{vol:.6,when:s*.18})){
        tone(58,.16,{type:"sine",vol:.30,when:s*.18});
        tone(52,.18,{type:"sine",vol:.24,when:s*.34});
      }
      setTimeout(()=>{ Music.setDuck(1); AudioFX.duckTicks(false,{ms:260}); }, Math.round(ms||500)+60);
    },
    /* 4 — THE WORD. An Epic or better landing off a chest good enough to
       deserve saying so out loud. A struck bell over the rarity's own chord,
       with the whole overtone tower voiced for a legendary and a short, hard
       stack for an epic. Deliberately louder than a card stinger and quieter
       than the lid: this is the sentence, not the paragraph. */
    chestSlam(rar,tier){
      const root=(CHEST_ROOT[tier]||220)*chestBend();
      const leg=rar==="legendary";
      noise(.09,{vol:leg?.26:.18,lp:8000,hp:1400});
      tone(root*.25,leg?.85:.6,{type:"sine",vol:leg?.34:.24});
      tone(root*4,leg?.5:.34,{type:"sine",vol:leg?.11:.07,wet:true});
      chord((RARITY_CHORD[rar]||RARITY_CHORD.epic).map(m=>root*m*2),
        {type:"sine",vol:leg?.075:.055,dur:leg?1.3:.85,spread:leg?.035:.022,wet:true});
      play(leg?"rare_unlock":"personal_best",{vol:leg?.42:.32,rate:.98});
    },
    /* The bed under CHARGING. One swell under the whole charge, in one of
       three shapes: air pulled inward, a slow breath, or a swarm gathering. */
    chestRiser(tier,ms){
      /* The anticipation. A swell of air and a warm rising sweep, and over it
         a run of glass notes up the chest's own pentatonic that gets FASTER
         and LOUDER as it climbs — the musical version of a drum roll. The
         shape (pull / breath / swarm) still decides the texture underneath. */
      const root=(CHEST_ROOT[tier]||220)*chestBend(), s=Math.max(.4,ms/1000);
      const p=perf(), shape=p?p.riser:"pull";
      /* The riser recording is 2 s long and peaks at its end: play it at the
         speed that lands the peak on the lid. */
      if(!play("chest_riser",{vol:.42,rate:Math.max(.5,Math.min(1.6,2/s)),when:Math.max(0,s-4)})){
        noise(s,{vol:shape==="swarm"?.035:.045,lp:shape==="breath"?900:1300,hp:180,rise:true});
        sweep(root*.5,root*(shape==="swarm"?2.6:2),s*(shape==="breath"?.7:1),{vol:.04,type:"triangle",lp:1500});
      }
      sub(root*.5,{dur:s,vol:.09,drop:1.5});
      const PENTA=[1,1.125,1.25,1.5,1.6875];
      const n=Math.max(6,Math.min(18,Math.round(s*7)));
      let t=0;
      for(let i=0;i<n;i++){
        const k=i/(n-1), oct=Math.floor(i/5), f=root*2*PENTA[i%5]*Math.pow(2,oct);
        if(t>s-.02) break;
        bell(Math.min(f,2400),{dur:.35,vol:.016+k*.05,ratio:2.4,index:.6+k*.5,verb:.35+k*.2,when:t,pan:(i%2?.18:-.18)});
        t+=(s/n)*1.7*(1-k*.75);           // accelerando: wide steps first, a flurry at the top
      }
    },
    /* The seal giving way. Same gesture every time — strain, crack, debris —
       played on one of three materials, so the moment before the lid is not
       a recording you have already heard tonight. */
    chestSeal(tier){
      const root=(CHEST_ROOT[tier]||220)*chestBend();
      const p=perf(), mat=p?p.seal:"wood";
      const j=()=>1+(Math.random()-.5)*.12;                    // the strike is never twice the same
      if(play("chest_lock",{vol:.46,rate:(mat==="metal"?1.12:mat==="crystal"?1.24:.94)*j()})){
        if(mat==="crystal") tone(root*4*j(),.3,{vol:.06,wet:true});
      } else if(mat==="metal"){                                       // a latch snapping off a hasp
        noise(.10,{vol:.20,lp:3800,hp:700});
        tone(root*2*j(),.13,{type:"triangle",vol:.12,slide:root*1.1});
        tone(root*.5,.24,{type:"sine",vol:.14,slide:root*.36,when:.02});
        noise(.13,{vol:.06,lp:5000,hp:2000,when:.06});         // the ring off the metal
      } else if(mat==="crystal"){                              // something set into the lid shearing
        noise(.07,{vol:.12,lp:5500,hp:2200});
        tone(root*4*j(),.16,{type:"sine",vol:.10,slide:root*3});
        tone(root*6*j(),.11,{type:"triangle",vol:.06,when:.03,wet:true});
        tone(root*.5,.26,{type:"sine",vol:.13,slide:root*.4,when:.01});
        noise(.16,{vol:.045,lp:6000,hp:3000,when:.08});        // shards falling back in
      } else {                                                 // wood: the original, and still the best
        noise(.16,{vol:.24,lp:2200,hp:120});
        tone(root*.5*j(),.22,{type:"triangle",vol:.16,slide:root*.34});
        tone(root*1.5,.1,{type:"triangle",vol:.09,when:.04});
        noise(.09,{vol:.10,lp:3600,when:.07});
      }
    },
    /* The lid leaves the chest. The sample is the hit; the sweep under it is
       HOW it left — heaved, blown off, or simply unlatched and swung. */
    chestLid(tier,rar){
      const root=(CHEST_ROOT[tier]||220)*chestBend(), big=rar==="epic"||rar==="legendary";
      const p=perf(), shape=p?p.lid:"heave";
      // one chest_open hit; play() humanizes it, and the sweep below is the variety
      if(!play("chest_open",{vol:big?.5:.4})) noise(.3,{vol:.3,lp:3000});
      if(shape==="burst"){          // straight up and gone: short, bright, no swing
        sweep(root*.75,root*5,big?.34:.26,{vol:big?.17:.11,type:"triangle",lp:2800});
        noise(.26,{vol:big?.16:.1,lp:7000,hp:800,when:.02});
        tone(root*.5,.46,{type:"sine",vol:big?.28:.17,slide:root*.3});
      } else if(shape==="unlatch"){ // the hinge takes it: slower, heavier, further down
        sweep(root*3,root*.6,big?.62:.44,{vol:big?.19:.12,type:"triangle",lp:2600});
        tone(root*.5,.6,{type:"sine",vol:big?.3:.18,slide:root*.28,when:.03});
        noise(.2,{vol:.09,lp:1800,when:.12});                  // the lid meeting its own weight
      } else {                      // heave: the original whoomph
        sweep(root*4,root*.75,big?.5:.34,{vol:big?.2:.13,type:"triangle",lp:2400});
        tone(root*.5,.5,{type:"sine",vol:big?.3:.18,slide:root*.35});
      }
      /* Every chest opens onto a major chord — a common is still a GIFT. The
         good ones get the whole tower, longer, and a second bloom an octave up. */
      const tower=(RARITY_CHORD[rar]||RARITY_CHORD.uncommon);
      tower.forEach((m,i)=>bell(root*m*2,{dur:big?2.2:1.4,vol:(big?.05:.036)-i*.003,ratio:2.02,index:.9,
        verb:.55,when:.04+i*(shape==="burst"?.012:.022),pan:(i%2?.2:-.2)}));
      pad([root,root*1.5,root*2,root*2.5],{dur:big?2.4:1.6,vol:big?.07:.05,type:"triangle",cut:[500,2600],verb:.6,when:.03});
      air(big?1.4:.9,{vol:big?.03:.02,from:7000,to:3000,verb:.5,fall:true,when:.05});
      if(big) tower.slice(-3).forEach((m,i)=>bell(root*m*4,{dur:1.4,vol:.018,ratio:2.4,index:.8,verb:.6,when:.28+i*.06}));
    },
    /* One card landing, and the summary sting once the whole haul has. These
       were the last two raw-oscillator moments in the game's biggest payoff,
       so they moved to the studio with everything else: the rarity decides
       how much of the overtone tower is voiced and how long the room is
       allowed to ring, and the shape is identical every time — which is what
       makes a common drop and a legendary read as the same ritual at
       different stakes. (`tier` no longer transposes the payoff: rarity
       already says what this was worth, and two things saying it disagreed
       whenever a Bronze coughed up a legendary.) */
    chestReveal(rar,i=0){
      const p=perf();
      renderCue(SBAudioCore.chestRevealCue && SBAudioCore.chestRevealCue(rar,i,
        p?{key:p.key,shape:p.reveal,drift:p.drift}:null),1);
    },
    chestPayoff(rar){
      const p=perf();
      renderCue(SBAudioCore.chestPayoffCue && SBAudioCore.chestPayoffCue(rar,
        p?{key:p.key,shape:p.payoff,flourish:p.flourish}:null),1);
      /* The peak. The scored tower above is the chord; the fanfare is the
         cheer — da-da-da DAAAH with a sparkle shower for the good stuff, a
         short happy version for everything else. Nobody leaves a chest sad. */
      const good=rar==="rare"||rar==="epic"||rar==="legendary";
      play(good?"reward_fanfare":"reward_fanfare_small",{vol:good?(rar==="legendary"?.55:.46):.34});
    },
    /* ---- victory fanfare ----
       The match payoff. Placement drives KEY and SHAPE, not just loudness —
       first place is the only cue in the game that plays a full resolved
       major chord at this level, second and third are shorter and sit lower,
       and anything off the podium gets a soft unresolved fall instead of a
       consolation jingle pretending it was a good result.

       That intent came from the old synth fanfare, which got it right; what
       it got wrong was the instruments. The score now lives in
       SBAudioCore.victoryCue and is played by the studio, in the room.
       `place` is 1-based; 0 means "not in the standings" (spectator). */
    victoryFanfare(place=0){ renderCue(SBAudioCore.victoryCue && SBAudioCore.victoryCue(place),1); },
    /* Gold pouring out. The samples are the metal — real coins, struck — and
       the scored ladder underneath them is the MELODY, so a cascade climbs
       instead of rattling. Neither half works alone: the ladder without the
       samples is a xylophone, the samples without the ladder are a jar of
       change being shaken. */
    coinCascade(n=6){
      const p=perf();
      renderCue(SBAudioCore.coinCue && SBAudioCore.coinCue(n, p?{key:p.key,shape:p.coins}:null));
      for(let i=0;i<n;i++){
        /* The metal is looser in TIME than the melody under it: coins land
           when they land. It is not looser in PITCH — the coins are in the
           house key now, and the old ±15% rate spread pulled them off it,
           which is what made a cascade sound like a jar of change being
           shaken. play() adds a few cents of life on its own. */
        const when=i*.052+Math.random()*.034;
        const v=Math.random();
        if(!play("coin"+(v<.34?"_hi":v<.67?"_lo":""),{vol:.09+Math.random()*.03,when}))
          tone(880+Math.random()*500,.08,{type:"triangle",vol:.05,when,wet:true});
      }
    },
    /* Category tabs, everywhere. Moving right walks up the scale and moving
       left walks back down, so a row of tabs is an instrument you can play.
       Shop and leaderboard share one flick (SBAudioCore.tabCue) — they are
       the same gesture, and two versions of one gesture is how a game starts
       sounding like several games. The generic UI click is suppressed for
       both rows, so this is the whole sound of a tab press. */
    tabSwitch(i=0){ renderCue(SBAudioCore.tabCue && SBAudioCore.tabCue(i)); },
    /* ---- the leaderboard, scored ----
       Every sound the trophy room can make is a cue from SBAudioCore (one
       key, one band, written to be consonant when two of them collide)
       rendered through the studio voices above. The old versions of these
       were oscillator arpeggios; see the long note on the score in
       audio-core.js for why that had to go.

       All six are no-ops when SBAudioCore is missing, which it never is —
       but a screen must not depend on a decoration to render. */
    leaderboardOpen(){ renderCue(SBAudioCore.lbOpenCue && SBAudioCore.lbOpenCue()); },
    /* One podium place landing. Called bronze→silver→gold so the medals are
       a rising figure that ends on the champion. */
    leaderboardRow(place){ renderCue(SBAudioCore.lbRowCue && SBAudioCore.lbRowCue(place)); },
    /* A hovered/focused row. Pitched by rank, so running down the board
       plays a descending pentatonic run. Throttled by the caller. */
    leaderboardHover(rank){ renderCue(SBAudioCore.lbHoverCue && SBAudioCore.lbHoverCue(rank)); },
    /* Opening and closing somebody's speller card. */
    leaderboardCard(place){ renderCue(SBAudioCore.lbCardCue && SBAudioCore.lbCardCue(place)); },
    leaderboardCardClose(){ renderCue(SBAudioCore.lbCardCloseCue && SBAudioCore.lbCardCloseCue()); },
    /* "Find me" — the board scrolling to your own row. */
    leaderboardLocate(){ renderCue(SBAudioCore.lbLocateCue && SBAudioCore.lbLocateCue()); },
    /* The board's tabs. The shop keeps tabSwitch's two bare tones; here the
       same gesture is played by the same instruments as everything else on
       the screen, which is the entire point of a house band. */
    leaderboardTab(i){ renderCue(SBAudioCore.tabCue && SBAudioCore.tabCue(i)); },
    explosion(){ if(play("bomb_explosion",{vol:.55})){ play("post_boom_pop",{vol:.3,when:1.05}); return; }
      noise(.9,{vol:.5,lp:800}); tone(65,.9,{type:"sine",vol:.42,slide:30});
      tone(38,1.2,{type:"triangle",vol:.28,slide:24,when:.05}); noise(.4,{vol:.18,lp:4000,when:.08}); },
    roundStart(){ if(play("new_round",{vol:.32})) return; [392,523,659].forEach((f,i)=>tone(f,.16,{type:"triangle",vol:.12,when:i*.09,wet:true})); },
    whoosh(){ if(play("travel",{vol:.4})) return; noise(.3,{vol:.13,lp:2500}); tone(280,.28,{type:"sine",vol:.07,slide:900}); },
    duel(){ if(play("final_two",{vol:.45})) return; [220,220,220,330].forEach((f,i)=>tone(f,.18,{type:"sawtooth",vol:.13,when:i*.2})); },
    spooky(){ tone(300,.8,{type:"sine",vol:.15,slide:150}); },
    pop(){ if(playV("ui_click",{vol:.28})) return; tone(520,.05,{type:"triangle",vol:.1}); tone(780,.06,{type:"sine",vol:.06,when:.02}); },
    /* Your own keystroke. `gain` scales the whole thing so the SAME sound can
       be used for somebody else's keystrokes at a lower level — see keyRemote. */
    key(m=1,gain=1){ if(playV("type_tick",{vol:.16*gain,rate:.94+Math.random()*.12})) return; tone(430*m+(Math.random()*30-15),.04,{type:"triangle",vol:.07*gain}); },
    /* Somebody ELSE typing. Deliberately the same tick, deliberately quieter
       and a little duller: you should be able to HEAR the person on the bomb
       hammering the keyboard — that panic is half the game — without it
       competing with your own typing or the fuse. */
    keyRemote(){ if(play("type_tick_lo",{vol:.055,rate:.86+Math.random()*.14,lp:2600})) return;
      if(play("type_tick",{vol:.05,rate:.84+Math.random()*.14,lp:2400})) return;
      tone(300+(Math.random()*40-20),.035,{type:"triangle",vol:.022}); },
    /* The whoosh a screen change rides on. Going back is the same air, slower. */
    travel(back=false,gain=1){ play("travel",{vol:.3*gain,rate:back?.88:1}); },
    /* ---- every screen arrives differently ----
       One scored arrival per screen (SBAudioCore.SCREEN_CUES): all in the
       same key, each in its own register, timbre and shape. Before this,
       nine of the game's screens shared one flat ui_page_open sample, which
       is why walking around it felt like paging through a single document. */
    screenArrive(name){ renderCue(SBAudioCore.screenCue && SBAudioCore.screenCue(name)); },
    /* The words got harder (or easier). The sample says WHAT happened; the
       cue moves the floor, which is what makes it feel like it happened to
       you rather than to a counter. */
    tierChange(up){
      play(up?"difficulty_up":"difficulty_down",{vol:up?.26:.22});
      renderCue(SBAudioCore.tierCue && SBAudioCore.tierCue(!!up));
    },
    setMuted(m){ muted=m; },
    /* Equip an announcer pack. `art` is the catalog's own token
       ({variant:"hi"|"lo", pitch:Number}) — anything else, including the
       default "classic", clears back to the stock mix. The pitch is clamped
       hard: a pack is a flavour, not a way to make the countdown unreadable. */
    setAnnouncer(art){
      const v=art&&art.variant;
      if(v!=="hi"&&v!=="lo"){ announcer=null; return; }
      const p=Number(art.pitch);
      announcer={ variant:v, pitch: Number.isFinite(p) ? Math.max(.8,Math.min(1.25,p)) : 1 };
    },
    // NB: not `Number(v)||1` — that turned an explicit 0 into full volume,
    // so sliding the master to zero silenced music/ticks but NOT effects.
    setVolume(v){ const n=Number(v); volume=Math.max(0,Math.min(1.35,Number.isFinite(n)?n:1)); if(master) master.gain.value=volume; },
    /* Route a music HTMLAudio element through a Web Audio GainNode. iOS
       ignores writes to el.volume — a gain node is the only volume control
       that actually works there. Wired exactly once per element (a second
       createMediaElementSource on the same element throws); the gain feeds
       ctx.destination directly because the music mix formula already
       includes the master. */
    wireMedia(el){
      if(!ctx || !el) return null;
      if(!el._sbGain && !el._sbWireFailed){
        try{
          const src=ctx.createMediaElementSource(el);
          const g=ctx.createGain(); g.gain.value=0;
          src.connect(g); g.connect(ctx.destination);
          el._sbSrc=src; el._sbGain=g;
          try{ el.volume=1; }catch(e){}   // gain owns loudness now — no double attenuation
        }catch(e){ el._sbWireFailed=true; }
      }
      return el._sbGain||null;
    },
    hasCtx(){ return !!ctx; },
    getVolume(){ return volume; }
  };
})();
let MUTED = localStorage.getItem("spellbomb_muted")==="1";
/* Word voice volume is its OWN control, independent of Master: it defaults
   to max and only changes when the player touches the "Word voice volume"
   slider in Settings. Master Volume never scales it. */
window.VOICE_VOLUME = SBAudioCore.resolveVoiceVol(localStorage.getItem("spellbomb_voice_vol"));
/* The top-right slider is the TRUE master: it scales SFX (via the Web Audio
   master gain), music, and bomb ticks — but deliberately NOT the spoken
   word (see VOICE_VOLUME above). The saved Music Volume and Word Voice
   Volume preferences are their own keys and stay untouched. */
let MASTER_VOLUME = SBAudioCore.resolveMaster(localStorage.getItem("spellbomb_volume"));
AudioFX.setVolume(MASTER_VOLUME);
AudioFX.setMuted(MUTED);
$("volumeSlider").value=String(MASTER_VOLUME);
$("muteBtn").textContent = MUTED ? "🔇" : "🔊";
$("volumeSlider").addEventListener("input",e=>{ MASTER_VOLUME=Math.max(0,Math.min(1.1,Number(e.target.value)||0)); localStorage.setItem("spellbomb_volume",String(MASTER_VOLUME)); AudioFX.setVolume(MASTER_VOLUME); if(MASTER_VOLUME<=0 && window.TickEngine) TickEngine.stop(); if(MASTER_VOLUME>0 && MUTED){ MUTED=false; AudioFX.setMuted(false); localStorage.setItem("spellbomb_muted","0"); $("muteBtn").textContent="🔊"; } });
$("muteBtn").addEventListener("click",()=>{ MUTED=!MUTED; AudioFX.setMuted(MUTED); localStorage.setItem("spellbomb_muted",MUTED?"1":"0");
  if(MUTED){ if(window.WordVoice) WordVoice.stop(); if(window.speechSynthesis) speechSynthesis.cancel(); if(window.TickEngine) TickEngine.stop(); if(window.SpeechDuck) SpeechDuck.release(true); }
  $("muteBtn").textContent = MUTED ? "🔇" : "🔊"; });

/* ---------------- bomb tick engine ----------------
   One scheduler (SBAudioCore.TickScheduler — overlap-proof by design) that
   runs ONLY while the server has a fuse burning. The server broadcasts fuse
   fracs every 150ms; the scheduler free-runs between broadcasts using its
   own accelerating cadence, so ticking is smooth even on a jittery socket.
   Ticks: follow Master Volume + Sound mute + the Bomb Ticks setting, are
   independent of Music, get slightly faster/louder toward the explosion,
   lean harder when YOU hold the bomb, duck under the spoken word, and cut
   just before impact so the boom lands on clean silence.               */
const TickEngine=(()=>{
  let enabled = SBAudioCore.ticksEnabled(localStorage.getItem(SBAudioCore.TICKS_STORAGE_KEY));
  const sched = new SBAudioCore.TickScheduler({
    play: ({vol,rate}) => AudioFX.playTick({vol,rate})
  });
  function update(frac, holder){
    sched.update({frac, holder});
    if(!enabled || MUTED || MASTER_VOLUME<=0 || document.visibilityState==="hidden"){ sched.stop(); return; }
    if(!sched.active && frac>=SBAudioCore.TICK_MIN_FRAC && frac<SBAudioCore.TICK_CUTOFF_FRAC) sched.start();
  }
  function stop(){ sched.stop(); }
  function setOn(v){
    enabled=!!v;
    localStorage.setItem(SBAudioCore.TICKS_STORAGE_KEY, enabled?"on":"off");
    if(!enabled) stop();
  }
  return { update, stop, setOn, isOn:()=>enabled, isTicking:()=>sched.active };
})();
window.TickEngine=TickEngine;
/* The generic UI click. Skipped for anything that already plays a sound OF ITS
   OWN for the same press — the shop/leaderboard category tabs fire the
   climbing tabSwitch flick, and stacking the flat click sample underneath it
   just muddied the note. One press, one sound. */
document.addEventListener("click",e=>{
  const b=e.target.closest("button"); if(!b || b.id==="menuBtn") return;
  /* The leaderboard is scored end to end — a row, a podium slot, a tab, the
     speller card's own controls each play their own cue — so the flat click
     sample would land on top of every one of them. */
  if(b.closest("#shopTabs,#lbTabs,#lbBar,#lbList,#lbCardSheet")) return;
  AudioFX.pop();
},true);
document.addEventListener("keydown",e=>{
  const el=e.target;
  if(el.tagName==="INPUT"&&el.type==="text"){
    if(e.key==="Backspace") AudioFX.key(.7);
    else if(e.key==="Enter") AudioFX.key(1.4);
    else if(e.key.length===1) AudioFX.key(1+Math.min(14,el.value.length)*.035);
  }
},true);
/* Set by any overlay that swallowed an Escape, read by the global handler
   below. A press that dismissed something must not also do the NEXT thing on
   the way out — see the note in that handler. */
let ESC_CONSUMED_AT=0;
const ESC_GRACE_MS=450;
function consumeEscape(){ ESC_CONSUMED_AT=Date.now(); }
document.addEventListener("keydown",e=>{
  if(e.key!=="Escape") return;
  // Popup menus (vault, item detail, chest opening, emote tray, the shop's
  // display case) own their own Escape handling and close themselves — don't
  // also fight over nav/settings.
  //
  // The display case needs BOTH halves of this guard. While it is open the
  // first clause keeps the nav out of it; the grace period is for the frame
  // AFTER it closes, because one Escape press reaches this listener (on
  // document) and the case's own listener (on window) in that order, and
  // without it the single press that dismissed the case went straight on to
  // throw the nav sheet open behind it. Pressing Escape to leave something
  // should leave you where you were, not somewhere new.
  if((typeof Vault!=="undefined" && Vault.isOpen())
     || (typeof ChestStage!=="undefined" && ChestStage.isOpen())
     || (typeof SettingsSheet!=="undefined" && SettingsSheet.isOpen())
     || !$("itemDetail").hidden
     || !$("lbCardSheet").hidden
     /* The Gauntlet's floor decision. It is the one modal in the game with
        NO neutral outcome — banking and pushing are both real, irreversible
        choices — so Escape must neither resolve it nor, as it did before
        this line existed, throw the nav sheet open on top of the decision
        the player is still in the middle of making. It swallows the press
        and leaves them exactly where they were. */
     || $("gaSheet")?.hidden === false
     || $("cbCard")?.hidden === false
     || $("shopRail")?.classList.contains("open")
     || Date.now()-ESC_CONSUMED_AT < ESC_GRACE_MS
     || $("emoteTray")?.classList.contains("open")) return;
  if(document.activeElement && document.activeElement.blur) document.activeElement.blur();
  if($("navSheet").classList.contains("open")){ navOpen(false); return; }
  if(CURRENT_SCREEN==="game" || CURRENT_SCREEN==="lobby"){ goNav("settings"); return; }
  if(CURRENT_SCREEN==="settings" && ROOM){ goNav("rooms"); return; }
  navOpen(!$("navSheet").classList.contains("open"));
});
/* ---- room for the floating controls ----
   The audio control is fixed to the top-right and paints above everything in
   the game screen, which put it straight on top of the SPELLBOMB LIVE banner
   from ~1280px down. The banner has to keep clear of it, and "clear" is a
   number only the browser knows: the control's own width changes with its
   breakpoints, so a vw clamp is wrong at some size. Measure it, publish it,
   let CSS lay out against the truth.

   Cheap by construction: one ResizeObserver on one element, and the value is
   only written when it actually changes, so a resize storm costs one style
   write rather than one per frame. */
function reserveFloatingGutter(){
  const ctrl=document.querySelector(".audio-control");
  const root=document.documentElement;
  if(!ctrl){ root.style.setProperty("--float-gutter","0px"); return; }
  const cs=getComputedStyle(ctrl);
  if(cs.display==="none" || cs.position!=="fixed"){ root.style.setProperty("--float-gutter","0px"); return; }
  const b=ctrl.getBoundingClientRect();
  if(!b.width){ root.style.setProperty("--float-gutter","0px"); return; }
  // From the control's left edge to the viewport's right edge, plus a margin
  // so the banner never touches it.
  const need=Math.ceil(innerWidth-b.left)+12;
  const now=root.style.getPropertyValue("--float-gutter");
  const next=need+"px";
  if(now!==next) root.style.setProperty("--float-gutter",next);
}
addEventListener("resize",reserveFloatingGutter);
addEventListener("DOMContentLoaded",reserveFloatingGutter);
if(typeof ResizeObserver!=="undefined"){
  const ctrl=document.querySelector(".audio-control");
  if(ctrl) new ResizeObserver(reserveFloatingGutter).observe(ctrl);
}
reserveFloatingGutter();

let TTS_OK=null; // null = untested, true = confirmed speaking, false = confirmed broken
function allVoices(){ try{ return speechSynthesis.getVoices()||[]; }catch(e){ return []; } }
function isLang(v,prefix){ return !!v && new RegExp("^"+prefix+"([-_]|$)","i").test(v.lang||""); }
function pickVoiceForLang(prefix){
  const vs=allVoices();
  return vs.find(v=>isLang(v,prefix)&&v.default) || vs.find(v=>isLang(v,prefix)) || null;
}
/* ---- the house voice ----
   Left entirely to the browser, "the default English voice" is whatever the
   OS happens to hand back first, which is how the same word ends up read by
   a flat robot on one machine and a clear speaker on the next. Chrome ships
   its own network voices, and Google UK English Male is the one SpellBomb is
   tuned around: it lands the consonants a speller has to hear (the p/b, t/d,
   s/z pairs that decide a word) far more reliably than the generic system
   voice. So on any device that has it — Chrome, essentially — that is the
   voice Automatic picks.

   Names are matched, not voiceURIs: the URI for the same Google voice differs
   between platforms, while the name is stable. Everything below it is a
   fallback ladder, so a browser without the Google voices (Safari, Firefox,
   an offline Chrome) still gets the best English voice it actually owns
   rather than nothing. And a player's explicit pick in Settings always wins
   over all of it — this only decides what "Automatic" means. */
const HOUSE_VOICE_NAMES=["Google UK English Male"];
const FALLBACK_EN_VOICE_NAMES=["Google US English","Microsoft George - English (United Kingdom)","Daniel"];
function voiceByName(name){
  const want=String(name||"").toLowerCase();
  return allVoices().find(v=>String(v.name||"").toLowerCase()===want) || null;
}
/* The voice "Automatic" resolves to on this device, in preference order. */
function houseEnglishVoice(){
  for(const n of HOUSE_VOICE_NAMES){ const v=voiceByName(n); if(v) return v; }
  return null;
}
function pickEnglishVoice(){
  const house=houseEnglishVoice(); if(house) return house;
  for(const n of FALLBACK_EN_VOICE_NAMES){ const v=voiceByName(n); if(v) return v; }
  return pickVoiceForLang("en");
}
/* ---- the player's own choice of voice ----
   Which voices exist is a property of the DEVICE, not of SpellBomb: a phone,
   a laptop and a second browser on that same laptop all hand back different
   lists, and a voice can appear (or vanish) when the OS installs a language
   pack. So the pick is stored as the voiceURI string and resolved against the
   live list every time we speak. A stored voice that isn't installed here
   simply falls back to the automatic pick instead of going silent, so an
   uninstalled language pack costs the player a preference, not the game. The
   pick is per-device by nature: it lives in this browser's localStorage,
   because a voice id means nothing on a device that doesn't have it. */
window.VOICE_URI = localStorage.getItem("spellbomb_voice_uri") || "";
function chosenVoice(){
  if(!window.VOICE_URI) return null;
  return allVoices().find(v=>v.voiceURI===window.VOICE_URI) || null;
}
/* The voice that will actually read the next word, given the room. A player's
   explicit pick wins; "Automatic" means English, or a Spanish voice when the
   room is on the Spanish pack (reading Spanish spelling with an English engine
   is exactly the mispronunciation PRONOUNCE_OVERRIDES exists to avoid). */
function voiceForWord({spanish=false}={}){
  const mine=chosenVoice();
  if(spanish) return (isLang(mine,"es") ? mine : pickVoiceForLang("es")) || mine || pickEnglishVoice();
  return mine || pickEnglishVoice();
}
/* ---- pronunciation overrides ----
   Browser TTS reads plain spelling, so foreign loanwords and a handful of
   English words with silent/irregular letters (colonel, sergeant, chartreuse…)
   come out wrong enough to mislead a LISTENING player about which word they're
   being asked to spell. This only swaps what gets SPOKEN — the word compared
   against the typed answer is always the real, unmodified spelling from
   words.js. Keyed lowercase; looked up by the literal word being spoken. */
const PRONOUNCE_OVERRIDES={
  "aeropuerto":"ah-eh-roh-pwehr-toh","albuquerque":"al-buh-kur-kee","autobús":"ow-toh-boos",
  "axolotl":"ak-suh-lot-ul","beignet":"ben-yay","biblioteca":"bee-blee-oh-teh-kah",
  "bienvenido":"byen-veh-nee-doh","bologna":"buh-loh-nee","bouillabaisse":"boo-yuh-bayss",
  "bouillon":"bool-yawn","bourgeois":"boor-zhwah","bourguignon":"boor-gheen-yohn",
  "bruschetta":"broo-sketta","carpaccio":"kar-pah-choh","cerveza":"sehr-beh-sah",
  "charcuterie":"shar-koo-tuh-ree","chartreuse":"shar-trooz","chiaroscuro":"kee-ah-ruh-skyoor-oh",
  "chicanery":"shi-kay-nuh-ree","ciabatta":"chuh-bah-tah","coelacanth":"see-luh-kanth",
  "colonel":"kernel","connoisseur":"kon-uh-sur","construcción":"kon-strook-see-ohn",
  "croissant":"kwah-sahnt","croquembouche":"kroh-kem-boosh","daemon":"dee-mun",
  "delulu":"deh-loo-loo","desayuno":"deh-sah-yoo-noh","día":"dee-ah",
  "edamame":"ed-uh-mah-may","enfermedad":"en-fehr-meh-dahd","escargot":"es-kar-goh",
  "escritorio":"es-kree-toh-ree-oh","fajita":"fah-hee-tah","fjord":"fyord",
  "focaccia":"foh-kah-chuh","gazpacho":"gahz-pah-choh","geografía":"heh-oh-grah-fee-ah",
  "gerenuk":"gair-eh-nook","gnocchi":"nyoh-kee","gochujang":"goh-choo-jahng",
  "gyoza":"gyoh-zah","hange":"HAHN-jee","información":"een-for-mah-see-ohn",
  "insouciance":"in-soo-see-ahns","isthmus":"iss-muss","jardín":"har-deen",
  "knish":"kuh-nish","kubernetes":"koo-ber-net-eez","kyrgyzstan":"keer-gih-stan",
  "liaison":"lee-ay-zon","liechtenstein":"lick-ten-stine","ljubljana":"loo-blee-ah-nah",
  "marrakech":"mar-uh-kesh","mascarpone":"mas-kar-poh-nay","matemáticas":"mah-teh-mah-tee-kahs",
  "millefeuille":"meel-foy","minutiae":"mi-noo-shee-ee","murcielago":"moor-see-eh-lah-goh",
  "médico":"meh-dee-koh","niña":"neen-yah","niño":"neen-yoh",
  "nouakchott":"noo-ahk-shot","npc":"en-pee-see","obeisance":"oh-bay-sans",
  "organización":"or-gah-nee-sah-see-ohn","ouagadougou":"wah-guh-doo-goo","paella":"pie-ay-yah",
  "panadería":"pah-nah-deh-ree-ah","pantalón":"pahn-tah-lohn","pappardelle":"pah-par-dell-ay",
  "periódico":"peh-ree-oh-dee-koh","popocatepetl":"poh-poh-kah-teh-pet-ul","prosciutto":"pro-shoo-toh",
  "quetzal":"ket-sahl","quinoa":"keen-wah","ratatouille":"rat-uh-too-ee",
  "ratioed":"ray-shee-ohd","rendezvous":"ron-day-voo","restaurante":"res-tow-rahn-teh",
  "restaurateur":"res-ter-uh-tur","reykjavik":"ray-kyuh-vik","saola":"sow-lah",
  "schadenfreude":"shah-den-froy-duh","sergeant":"sar-jent","souvlaki":"soov-lah-kee",
  "spaetzle":"shpets-luh","sriracha":"see-rah-chah","tabbouleh":"tuh-boo-leh",
  "takahe":"tah-kah-heh","tartare":"tar-tar","tecnología":"tek-noh-loh-hee-ah",
  "televisión":"teh-leh-vee-see-ohn","teléfono":"teh-leh-foh-noh","tzatziki":"tsah-tsee-kee",
  "universidad":"oo-nee-vehr-see-dahd","vichyssoise":"vee-shee-swahz","worcestershire":"wooster-sher",
  "zeitgeist":"zite-gyst",

  /* ---- the word-bank overhaul's borrowings ----
     Every entry below is a word the rebuilt bank added whose ENGLISH TTS
     reading would mislead a listening player about which word they are being
     asked to spell — a French silent final consonant, an Italian `cch`/`gli`,
     a German `sch`/`pf`, a Greek transliteration. A word the voice mangles is
     not a hard word, it is an unwinnable one, so anything here that could not
     be respelled convincingly was left out of words.js instead.
     test/word-bank.test.js asserts this table keeps up with the bank. */

  // French
  "andouille":"an-doo-ee","andouillette":"an-doo-yet","bearnaise":"bair-nayz",
  "bechamel":"bay-shuh-mel","cassoulet":"kas-oo-lay","chateaubriand":"shah-toh-bree-ahn",
  "chaussons":"shoh-sohn","choucroute":"shoo-kroot","clafoutis":"kla-foo-tee",
  "consomme":"kon-suh-may","coquilles":"koh-kee","gougeres":"goo-zhair",
  "madeleine":"mad-uh-len","mirepoix":"meer-pwah","paupiette":"poh-pyet",
  "piperade":"pee-peh-rahd","quenelles":"kuh-nel","remoulade":"ray-moo-lahd",
  "rillettes":"ree-yet","roquefort":"rohk-for","tournedos":"toor-nuh-doh",
  "brandade":"brahn-dahd","galette":"gah-let","financier":"fee-nahn-syay",
  "papillon":"pap-ee-yon","gruyere":"groo-yair","camembert":"kam-em-bair",

  // Italian
  "amatriciana":"ah-mah-tree-chah-nah","bocconcini":"bok-kon-chee-nee",
  "bresaola":"breh-zah-oh-lah","cacciatore":"kah-chuh-tor-ay",
  "caciocavallo":"kah-choh-kah-vah-loh","culatello":"koo-lah-tel-loh",
  "finocchiona":"fee-noh-kee-oh-nah","guanciale":"gwahn-chah-lay",
  "limoncello":"lee-mon-chel-loh","macchiato":"mah-kee-ah-toh",
  "orecchiette":"oh-reh-kee-et-ay","pancetta":"pan-chet-tah",
  "panettone":"pan-eh-toh-nay","provolone":"proh-vuh-loh-nee",
  "saltimbocca":"sahl-tim-boh-kah","scamorza":"skah-mor-tsah",
  "sfogliatella":"sfohl-yah-tel-lah","soppressata":"soh-preh-sah-tah",
  "stracchino":"strah-kee-noh","stracciatella":"strah-chah-tel-lah",
  "taleggio":"tah-lej-oh","zabaglione":"zah-bahl-yoh-nay",
  "biscotti":"bis-kot-tee","vermicelli":"ver-mih-chel-ee",

  // German / Central European
  "bienenstich":"bee-nen-shtikh","gugelhupf":"goo-gel-hoopf",
  "kaiserschmarrn":"ky-zer-shmarn","knackebrod":"knek-uh-brud",
  "lebkuchen":"layb-koo-khen","pfeffernusse":"pfef-er-noo-suh",
  "sachertorte":"zah-kher-tor-tuh","streuselkuchen":"shtroy-zel-koo-khen",
  "wienerschnitzel":"vee-ner-shnit-sel","golabki":"go-womp-kee",
  "kielbasa":"keel-bah-sah","pierogi":"pee-roh-gee",
  "weimaraner":"vy-mah-rah-ner","schnauzer":"shnow-zer",
  "affenpinscher":"af-en-pin-sher","schipperke":"skip-er-kee",
  "leonberger":"lay-on-ber-ger","keeshond":"kayz-hond",

  // Greek / Spanish / other
  "avgolemono":"av-go-lem-oh-no","galaktoboureko":"gah-lahk-toh-boo-reh-koh",
  "loukoumades":"loo-koo-mah-thes","moussaka":"moo-sah-kah",
  "spanakopita":"span-uh-koh-pit-uh","chicharron":"chee-chah-rohn",
  "chilaquiles":"chee-lah-kee-lays","cochinita":"koh-chee-nee-tah",
  "escabeche":"es-kah-beh-cheh","horchata":"or-chah-tah",
  "picadillo":"pee-kah-dee-yoh","chimichurri":"chee-mee-choo-ree",
  "espagnole":"es-pah-nyol","sachet":"shah-shay","croquet":"kroh-kay",
  "cocciaretto":"koh-chah-ret-toh","weltschmerz":"velt-shmairts",
  "doppelganger":"dop-el-gang-er","gesundheit":"guh-zoont-hite",

  // zoology and place names the voice would otherwise invent
  "gyrfalcon":"jer-fal-kon","capercaillie":"kap-er-kay-lee",
  "guillemot":"gil-uh-mot","ichneumon":"ik-new-mon","psittacine":"sit-uh-seen",
  "nudibranch":"noo-dih-brank","archaeopteryx":"ar-kee-op-ter-ix",
  "pekingese":"pee-kin-eez","dachshund":"daks-hoond","borzoi":"bor-zoy",
  "saluki":"sah-loo-kee","tuatara":"too-ah-tah-rah","gharial":"gar-ee-al",
  "vatnajokull":"vat-nah-yuh-kutl","yekaterinburg":"yeh-kat-er-in-burg",
  "tegucigalpa":"teh-goo-see-gal-pah","peloponnese":"pel-uh-puh-neez",
  "peloponnesian":"pel-uh-puh-nee-zhun","dardanelles":"dar-duh-nelz",
  "bosphorus":"bos-fuh-rus","aconcagua":"ah-kon-kah-gwah",
  "mississauga":"mis-ih-saw-gah","chisinau":"kee-shee-now",
  "podgorica":"pod-gor-eet-sah","ashgabat":"ash-gah-bat",
  "dushanbe":"doo-shan-beh","bishkek":"bish-kek","tbilisi":"tuh-bil-ee-see",
  "pyongyang":"pyong-yang","ljubljana":"loo-blee-ah-nah",
  "thessaloniki":"thes-uh-lon-ee-kee","kamchatka":"kam-chat-kah",
  "novosibirsk":"noh-voh-sih-beersk","vladivostok":"vlad-ih-vos-tok",
  "altiplano":"al-tee-plah-noh","cordillera":"kor-dee-yair-uh"
};
/* Chrome returns an empty voice list on the first call and fires this once the
   engine has loaded them; installing an OS voice pack fires it again. Both are
   the same event as far as the Settings dropdown is concerned: re-read, and
   re-paint the picker if it is already on screen. */
if(window.speechSynthesis && "onvoiceschanged" in speechSynthesis) speechSynthesis.onvoiceschanged=()=>{
  speechSynthesis.getVoices();
  if(typeof renderVoiceOptions==="function") try{ renderVoiceOptions(); }catch(e){}
};
function showTtsWarn(){ const w=$("ttsWarn"); if(w) w.classList.add("show"); }
function hideTtsWarn(){ const w=$("ttsWarn"); if(w) w.classList.remove("show"); }
/* ---- speech ducking: music + ticks dip while a word is spoken, then recover ----
   Reference-counted with a failsafe: an utterance that never fires onend (a real
   mobile Safari failure mode) can never leave the mix stuck at duck level. */
const SpeechDuck=(()=>{
  let active=false, failsafe=null;
  function begin(){
    clearTimeout(failsafe);
    if(!active){ active=true; Music.setDuck(SBAudioCore.DUCK.music); AudioFX.duckTicks(true,{to:SBAudioCore.DUCK.ticks,ms:SBAudioCore.DUCK.attackMs}); }
    failsafe=setTimeout(()=>release(true), 9000);
  }
  function release(force){
    if(!active && !force) return;
    clearTimeout(failsafe); failsafe=null; active=false;
    Music.setDuck(1); AudioFX.duckTicks(false,{ms:SBAudioCore.DUCK.releaseMs});
  }
  return { begin, release, isActive:()=>active };
})();
window.SpeechDuck=SpeechDuck;
/* ---- the studio voice ----
   The server sends a `say` token with every word: a pre-recorded clip in the
   SpellBomb voice (see public/js/word-voice.js and lib/voice.js). That is what
   plays, unless the player picked "Device voice" in Settings. Everyone Spells
   sends ONLY the token — no text — so there the studio voice always plays.
   If a clip can't play and the text is here, the browser's voice steps in. */
function speak(word,opts={}){
  const {volume=1,robot=false,say=null}=opts;
  // opts.sample: a fixed preview word (Settings, the first-run demo) that the
  // server keeps a public clip of, so it can be heard in the studio voice too.
  if(MUTED||window.VOICE_VOLUME<=0){ if(CURRENT_SCREEN==="game"&&!MUTED) showTtsWarn(); return; }
  const WV=window.WordVoice;
  const sample = opts.sample && !say && word && WV && WV.isSample(word) ? word : null;
  const forced = !!say && !word;                      // no text: studio or nothing
  if(WV && (say||sample) && (forced || WV.enabled())){
    try{ if(window.speechSynthesis) speechSynthesis.cancel(); }catch(e){}
    clearTimeout(speak._pending); clearTimeout(speak._watch);
    AudioFX.play("word_incoming",{vol:.06,lp:5000});
    SpeechDuck.begin();
    const vol = SBAudioCore.voiceVolume({voiceVol:window.VOICE_VOLUME??SBAudioCore.DEFAULT_VOICE_VOL, base:volume});
    WV.play({ say, sample, volume:vol, rate:(window.VOICE_RATE||1)*0.95, robot, onEnd:()=>SpeechDuck.release() }).then(ok=>{
      if(ok){ TTS_OK=true; hideTtsWarn(); return; }
      SpeechDuck.release(true);
      if(word && window.speechSynthesis) deviceSpeak(word,{volume,robot});
      else if(CURRENT_SCREEN==="game") showTtsWarn();
    });
    return;
  }
  if(word) deviceSpeak(word,{volume,robot});
}
function deviceSpeak(word,{volume=1,robot=false}={}){
  // Master Volume deliberately does NOT gate the spoken word — only the
  // discrete Sound mute toggle and the word's own Voice Volume slider do.
  if(MUTED||window.VOICE_VOLUME<=0||!window.speechSynthesis){ if(CURRENT_SCREEN==="game"&&!MUTED) showTtsWarn(); return; }
  if(window.WordVoice) WordVoice.stop();
  speechSynthesis.cancel();
  AudioFX.play("word_incoming",{vol:.06,lp:5000});
  SpeechDuck.begin(); // duck music + ticks under the spoken word
  // Phones default to the DEVICE language voice — a Spanish-locale phone would
  // read English words with Spanish pronunciation — so the voice is always
  // pinned explicitly: the player's pick from Settings, or the automatic one.
  const wantsSpanish = !!(ROOM && ROOM.settings && ROOM.settings.category==="spanish");
  const v=voiceForWord({spanish:wantsSpanish});
  // A real Spanish voice is strictly more correct than any respelling, so the
  // override table only steps in when the voice about to speak isn't Spanish.
  const spoken = isLang(v,"es") ? word : (PRONOUNCE_OVERRIDES[word.toLowerCase()] || word);
  const u=new SpeechSynthesisUtterance(spoken);
  if(v) u.voice=v;
  u.lang=(v&&v.lang)||(wantsSpanish?"es-ES":"en-US");
  u.rate = (robot?0.75:0.85) * (window.VOICE_RATE||1);
  // voice = word-voice volume only (× per-word emphasis from the server) — Master Volume never scales it
  u.volume = SBAudioCore.voiceVolume({voiceVol:window.VOICE_VOLUME??SBAudioCore.DEFAULT_VOICE_VOL, base:volume});
  u.pitch = robot?0.1:1;
  u.onstart=()=>{ TTS_OK=true; hideTtsWarn(); };
  u.onend=()=>SpeechDuck.release();
  u.onerror=()=>SpeechDuck.release();
  // The actual speak is deferred, so speechSynthesis.cancel() above cannot
  // reach an utterance that has not been queued yet. Without a handle to
  // clear, two speak() calls less than 240ms apart — a speak_word racing a
  // reconnect resync, say — both fired and the word was read aloud twice,
  // over itself. One pending utterance at a time, always the newest.
  clearTimeout(speak._pending);
  speak._pending=setTimeout(()=>speechSynthesis.speak(u), 240);
  // Watchdog: if nothing is audibly speaking shortly after, the voice engine is
  // blocked/broken on this device — tell the player instead of letting them lose
  // hearts wondering why the bomb is silent.
  clearTimeout(speak._watch);
  speak._watch=setTimeout(()=>{
    try{
      if(TTS_OK!==true && !speechSynthesis.speaking && CURRENT_SCREEN==="game"){ TTS_OK=false; showTtsWarn(); SpeechDuck.release(true); }
    }catch(e){}
  }, 1700);
}
function burstFX(n=10,ems=["✨","⭐","💥","🎉","🔥"],target=null){
  const layer=$("fxLayer"), b=target||$("bombWrap"), r=b.getBoundingClientRect();
  const cx=r.left+r.width/2, cy=r.top+r.height/2;
  for(let i=0;i<n;i++){ const s=document.createElement("span"); s.className="fx"; s.textContent=rand(ems);
    s.style.left=cx+"px"; s.style.top=cy+"px";
    s.style.setProperty("--dx",rrange(-150,150)+"px"); s.style.setProperty("--dy",rrange(-190,40)+"px");
    s.style.setProperty("--rot",rrange(-180,180)+"deg"); layer.appendChild(s); setTimeout(()=>s.remove(),950); }
}
function comboPop(n){ const d=document.createElement("div"); d.className="combo-pop"; d.textContent=`🔥 COMBO x${n}`;
  document.body.appendChild(d); setTimeout(()=>d.remove(),900); }


/* ---------------- arena + turn visual helpers ---------------- */
let currentHolderId=null, lastHolderId=null, currentTurnName="", lastFuseFrac=0, turnTimerActive=false;
function setTimerFill(ratio){
  const clamped=Math.max(0,Math.min(1,ratio));
  if(window.FXE) FXE.danger(1-clamped); // fog heats up as the fuse burns (throttled inside)
  const fill=$("timeFill");
  if(fill){
    fill.style.width=(clamped*100).toFixed(1)+"%";
    // A flat colour, because that can fade into the next one; a gradient can't.
    // The sheen over it is in motion-match.css.
    fill.style.backgroundColor = clamped>.55 ? "#3ddc97" : clamped>.30 ? "#ffb703" : "#ff4d6d";
  }

  // The wick uses the same server-driven remaining ratio as the bar, so it
  // visibly burns down at the exact same pace as the real bomb timer.
  //
  // ONE unitless number, published to the bomb's own root. The wick's length
  // and the flame's position are both `--fuse-len × --fuse-burn` in CSS (see
  // "bomb + fuse rig" in style.css), so the burn cannot disagree with the rig
  // it is burning. This used to write pixels — a per-breakpoint `max` of
  // 88/98/132px and a matching spark offset, read off window.innerWidth — which
  // meant the wick was laid out in one coordinate system and the bomb in
  // another: they only lined up at the exact widths those constants were
  // measured at, and drifted apart everywhere else (and never updated at all
  // on a resize that didn't happen to cross a breakpoint). Percentages of the
  // bomb's own size have no such failure mode.
  //
  // Written at 3dp and only when it actually changed. This runs on every
  // animation frame in Everyone Spells, and --fuse-burn is an INHERITED
  // registered property, so each write invalidates the bomb's whole subtree —
  // paying for that on a frame where the wick would not move a visible amount
  // is pure cost. The wick is at most ~200px long, so 0.001 is a fifth of a
  // pixel: past the point where anything could render differently.
  const wrap=$("bombWrap"), arc=$("fuseRingArc");
  const burn=clamped.toFixed(3);
  if(wrap && setTimerFill._burn!==burn){
    setTimerFill._burn=burn;
    wrap.style.setProperty("--fuse-burn", burn);
  }
  if(arc){
    const circumference=515.22;
    arc.style.strokeDashoffset=(circumference*(1-clamped)).toFixed(2);
    /* The RING keeps the green→amber→red ramp no matter what is equipped.
       It is the only thing on screen that says how much time is left, and a
       cosmetic that could paint it a flat colour would be a cosmetic that
       makes the game harder to read — which prize cosmetics are never allowed
       to be. The fuse prize colours the WICK and the SPARK instead: the part
       that is literally burning, and that carries no information. */
    arc.style.stroke = clamped>.55 ? "#3ddc97" : clamped>.30 ? "#ffb703" : "#ff4d6d";
  }
}
/* The holder's fuse colour, not yours: the bomb is in their hands. (Contrast
   with the bomb SKIN, which is deliberately viewer-local — see myBombSkin.) */
function applyFuseCosmetic(holderPlayer){
  const wrap=$("bombWrap"); if(!wrap) return;
  const art=prizeArtOf("fuse",holderPlayer&&holderPlayer.fuse);
  pzVar(wrap,"--pz-fuse", art?pzColor(art.color,null):null);
  pzVar(wrap,"--pz-fuse-glow", art?pzColor(art.glow,null):null);
}
function pulseClass(el,cls,ms=700){
  if(!el) return;
  el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls);
  // One timer per class: an earlier pulse's timer used to cut a later one short.
  const T=el._pulse||(el._pulse={});
  clearTimeout(T[cls]); T[cls]=setTimeout(()=>el.classList.remove(cls),ms);
}
/* The old STABLE/WARM/HOT fuse-status chip is gone: the fuse ring, timebar,
   bomb face, and ticking already tell the same story without a word. */
/* One banner at a time. A new one waits for the old one to leave, except in the
   same instant, where it simply takes its place (a wrong answer IS the boom). */
function showArenaLabel(text,kind="pass",ms=1450){
  const el=$("arenaLabel"); if(!el) return;
  clearTimeout(showArenaLabel._next);
  if(el.classList.contains("show") && performance.now()-(showArenaLabel._at||0)>90){
    hideArenaLabel();
    showArenaLabel._next=setTimeout(()=>showArenaLabel(text,kind,ms),110);
    return;
  }
  if(!el.classList.contains("show")){ el.className="arena-label"; void el.offsetWidth; }
  el.textContent=text; el.className="arena-label show "+kind;
  showArenaLabel._at=performance.now();
  clearTimeout(showArenaLabel._h); showArenaLabel._h=setTimeout(hideArenaLabel,Math.max(0,ms-150));
}
function hideArenaLabel(){
  const el=$("arenaLabel");
  clearTimeout(showArenaLabel._h); clearTimeout(showArenaLabel._next);
  if(!el || !el.classList.contains("show")) return;
  el.classList.replace("show","out");
  showArenaLabel._h=setTimeout(()=>{ el.className="arena-label"; el.textContent=""; },160);
}
// Emptied only once it has faded, so it never collapses to a sliver on the way out.
function clearTypingBubble(){
  const b=$("typingBubble"); if(!b) return;
  b.classList.remove("show");
  clearTimeout(b._h); b._h=setTimeout(()=>{ if(!b.classList.contains("show")){ b.textContent=""; b.classList.remove("masked"); } },150);
}
function setWarn(text){
  const w=$("warnText"); if(!w) return;
  if(text && w.textContent!==text) w.textContent=text;
  w.classList.toggle("on",!!text);
  if(text) $("chaosBanner")?.classList.remove("on");   // read by now, and the danger needs the space
}
function clearTurnVisuals({keepTimer=false}={}){
  turnTimerActive=false;
  clearTypingBubble();
  setWarn(null); hideArenaLabel();
  const bomb=$("bombWrap"); if(bomb) bomb.classList.remove("panic","pass-pop","success-pop","explode-pop");
  document.body.classList.remove("shaking","hard"); document.body.style.setProperty("--shake","0px");
  if(!keepTimer){
    // Fresh turn: full bar, calm bomb.
    pulseClass($("bombCenter"),"refill",360);
    setTimerFill(1);
    lastFuseFrac=0;
    setDanger("0");
  }
}
/* The separate holder panel is gone: the bomb's position, the pass arrow,
   the glowing .current card, and holder-weighted ticking already say who
   owns the bomb. */
function setTurnZoneActive(active){ const z=document.querySelector(".turn-zone"); if(z) z.classList.toggle("my-turn",!!active); }
function heartLossFx(playerId, hearts){
  const card=$("pc-"+playerId); if(!card) return;
  const r=card.getBoundingClientRect();
  const h=document.createElement("div"); h.className="heart-pop"; h.innerHTML="💔 <small>-1</small>";
  h.style.left=(r.left+r.width/2)+"px"; h.style.top=(r.top+18)+"px";
  document.body.appendChild(h); setTimeout(()=>h.remove(),1400);
  // No "-1 HEART" banner: it landed in the same instant as BOOM! and wiped it
  // off the board. The heart leaving the card says it where it happened.
}
function setFeedCount(){ const c=$("feedCount"), f=$("feed"); if(c&&f) c.textContent=String(f.children.length); }
/* Top-center exclusion corridor: a permanent no-go strip directly above the
   bomb, sized to swallow a full player card (plus safe spacing) so nobody
   can be placed where they'd visually merge with the centered typing
   preview. `theta` is the half-angle (in degrees, measured from straight up)
   a card needs to clear the corridor at the arena's actual radius — every
   formation below is built to always stay outside it, never a fixed guess. */
function topExclusionHalfAngle(rx,cardW,spacing){
  const k=Math.min(1,(cardW+spacing)/Math.max(1,rx));
  return Math.asin(k)*180/Math.PI;
}
function slotAngles(count,theta=24){
  const clear=theta+6; // small safety pad past the corridor's edge
  if(count<=1) return [90];                              // solo: bottom, never 12 o'clock
  if(count===2) return [180,0];                           // left / right
  if(count===3){ const d=Math.min(80,Math.max(60,clear)); return [-90-d,-90+d,90]; } // upper-left, upper-right, bottom
  if(count===4){ const d=Math.min(80,Math.max(45,clear)); return [-90-d,-90+d,90-d,90+d]; } // four corners
  // 5+: fan out around the ellipse, entirely skipping the top-center corridor
  const start=-90+clear, span=360-2*clear, step=span/count;
  return Array.from({length:count},(_,i)=>start+step*(i+0.5));
}
function arrangeArena(state=ROOM){
  const arena=$("arena"); if(!arena || !state || !state.players) return;
  const rect=arena.getBoundingClientRect();
  if(rect.width<20 || rect.height<20){ requestAnimationFrame(()=>arrangeArena(state)); return; }
  const count=state.players.length, small=rect.width<520;
  // offsetWidth (not getBoundingClientRect) on purpose: it's the resting box
  // width, untouched by the .current glow scale-up or by the entrance/pass
  // transform animations that can be mid-flight on any given frame — reading
  // a live, animating transform here would make the safe margin flicker with
  // whatever keyframe happened to be on screen at layout time. The turn
  // rotates through every seat, so every slot must stay clear of the LARGEST
  // a card ever gets — the current-turn glow (scale 1.09) — not just its
  // resting size, so that factor is applied as a fixed known constant instead.
  const sampleCard=document.querySelector(".arena-players .pcard");
  const cardW=(sampleCard ? sampleCard.offsetWidth : (small?116:150))*1.1;
  const cardH=(sampleCard ? sampleCard.offsetHeight : (small?120:160))*1.1;
  /* The seating ellipse is the board inset by a card's worth of margin, with a
     floor so that a modest board still pushes the ring clear of the bomb rather
     than stacking the cards on top of it. That floor used to be a flat 140px /
     150px, which assumed a board at least ~420px tall — true of every browser
     window, false of a Discord Activity panel, where the whole game can be
     410px tall and the board around 200px. At that size a 280px-wide ring sits
     entirely outside the board, over the answer panel.

     So the floor is now the clearance it was always standing in for: half the
     bomb plus half a card plus a gap, measured from the real elements, capped
     at the old constants. On any board big enough for those constants the
     constant still wins and nothing moves; on a short one the ring shrinks
     exactly as much as the bomb and the cards did.

     The bomb is measured with offsetWidth/offsetHeight for the same reason the
     card above is: the bomb WOBBLES, and a rotating box reports a bounding rect
     that swells and shrinks on every frame of the animation. Layout read off
     that would breathe along with it. */
  const bombEl=$("bombWrap");
  const clearX=(bombEl?bombEl.offsetWidth:small?120:160)/2 + cardW/2 + 8;
  const clearY=(bombEl?bombEl.offsetHeight:small?130:180)/2 + cardH/2 + 8;
  const rx=Math.max(Math.min(small?112:150, clearX), rect.width/2 - (small?50:76));
  const ry=Math.max(Math.min(small?110:140, clearY), rect.height/2 - (small?52:68));
  const spacing=small?26:40;
  const theta=topExclusionHalfAngle(rx,cardW,spacing);
  const angles=slotAngles(count,theta);
  state.players.forEach((p,i)=>{
    const card=$("pc-"+p.id); if(!card) return;
    const a=(angles[i]??90)*Math.PI/180;
    // Offsets from the arena's centre, not absolute coordinates: .pcard's
    // own left/top stay a constant 50%/50% (see style.css) and these two
    // custom properties are the ONLY thing a reseat changes. A card sliding
    // to a new seat is then a `transform` transition — compositor-only, no
    // layout/paint work — rather than the `left`/`top` transition this used
    // to run, which forced a layout pass on every one of sixty animated
    // frames for however many cards were on screen at once.
    card.style.setProperty("--px",(Math.cos(a)*rx)+"px");
    card.style.setProperty("--py",(Math.sin(a)*ry)+"px");
  });
  updatePassArrow(state.holder);
  clearTimeout(arrangeArena._h);
  arrangeArena._h=setTimeout(()=>updatePassArrow(state.holder),120);
  clearTimeout(arrangeArena._h2);
  arrangeArena._h2=setTimeout(()=>updatePassArrow(state.holder),460);
}
/* ---- the pass arrow(s) ----
   Passed Bomb has exactly one holder, so exactly one arrow. EVERYONE SPELLS
   has no holder at ALL — one word goes to the whole room and everybody races
   it — and a single arrow left pointing at whoever last held the bomb was
   actively lying about whose turn it was. In that mode the bomb now aims at
   every living player at once, which is precisely what the mode does.

   Arrows are POOLED: slot 0 is the markup already in index.html and extra
   slots are created once and then reused/hidden, so a turn change never
   allocates DOM. They all carry the same .pass-arrow-* classes, so every
   arrow skin in the shop styles the whole fan with no extra CSS. */
const ARROW_SLOTS=[];
/* One-time: drop a <radialGradient> into the arena arrow's <defs> for every
   registry skin whose fill is a gradient. Cheap, idempotent, and done here
   rather than in index.html so the markup does not have to restate the
   catalog. */
COS.ensureArrowDefs($("passArrowSvg"));
function arrowSlot(i){
  if(ARROW_SLOTS[i]) return ARROW_SLOTS[i];
  if(i===0){
    ARROW_SLOTS[0]={ body:$("passArrowBody"), flow:$("passArrowFlow"), pulse:$("passArrowPulse") };
    return ARROW_SLOTS[0];
  }
  const layer=$("passArrowLayer"); if(!layer) return null;
  const NS="http://www.w3.org/2000/svg";
  const mk=(tag,cls)=>{ const el=document.createElementNS(NS,tag); el.setAttribute("class",cls); layer.appendChild(el); return el; };
  const slot={ body:mk("path","pass-arrow-body"), flow:mk("line","pass-arrow-flow"), pulse:mk("circle","pass-arrow-pulse") };
  slot.pulse.setAttribute("r","6");
  ARROW_SLOTS[i]=slot;
  return slot;
}
/* The arrow skin currently painted on the arena arrow, read back off its own
   class. applyHolderCosmetics is the only thing that ever writes that class;
   this only reads it, so the silhouette follows whatever the existing
   equip logic already decided to show. */
function currentArrowSkinKey(svg){
  if(!svg) return null;
  for(const c of svg.classList) if(c.startsWith("arrowskin-")) return c.slice(10);
  return null;
}
function hideArrowSlot(s){
  if(!s) return;
  s.body.setAttribute("d","");
  s.flow.setAttribute("x1",-99); s.flow.setAttribute("y1",-99); s.flow.setAttribute("x2",-99); s.flow.setAttribute("y2",-99);
  s.pulse.setAttribute("cx",-99); s.pulse.setAttribute("cy",-99);
}
/* Who the bomb is currently pointing at. One id in Passed Bomb; everyone
   still standing in Everyone Spells. */
function arrowTargets(holderId){
  if(isEveryoneTurn && ROOM && Array.isArray(ROOM.players))
    return ROOM.players.filter(p=>p.alive && !p.ghost).map(p=>p.id);
  return holderId ? [holderId] : [];
}
function updatePassArrow(holderId=currentHolderId){
  const svg=$("passArrowSvg"), arena=$("arena"), grad=document.getElementById("arrowGrad");
  if(!svg || !arena || !ROOM || !ROOM.running){ if(svg) svg.classList.remove("show"); return; }
  if(HANDOFF && !isEveryoneTurn) return;   // it points once the bomb has landed
  const ids=arrowTargets(holderId);
  const cards=ids.map(id=>$("pc-"+id)).filter(Boolean);
  if(!cards.length){ svg.classList.remove("show"); return; }
  const ar=arena.getBoundingClientRect();
  if(ar.width<20 || ar.height<20 || cards[0].getBoundingClientRect().width<10){
    requestAnimationFrame(()=>updatePassArrow(holderId)); return;
  }
  const sx=ar.width/2, sy=ar.height/2;
  /* A card that has not been placed yet still sits at the arena's exact
     centre (its resting position is left:50%/top:50% with --px/--py at their
     0px default, and arrangeArena slides it out from there over .45s via
     transform). Measuring in that instant produces a zero-length direction
     vector and therefore a collapsed arrow, which is exactly what used to be
     left on screen whenever the last update landed mid-slide. Re-measure on
     the next frame instead of drawing a stub — and the transitionend hook
     below covers the settle itself. */
  if(cards.some(c=>{ const r=c.getBoundingClientRect();
      return Math.hypot(r.left-ar.left+r.width/2-sx, r.top-ar.top+r.height/2-sy) < 2; })){
    requestAnimationFrame(()=>updatePassArrow(holderId)); return;
  }
  const small=ar.width<520;
  const P=(x,y)=>x.toFixed(1)+","+y.toFixed(1);
  /* Which silhouette the whole fan is drawn with. Read once from the class
     the arrow is already wearing, so this stays a pure RENDERING detail —
     it does not decide, and cannot change, whose arrow is shown. */
  const arrowGeom=COS.geomFor(currentArrowSkinKey(svg));
  let tailMin=Infinity, tipMax=1;
  cards.forEach((card,i)=>{
    const slot=arrowSlot(i); if(!slot) return;
    const cr=card.getBoundingClientRect();
    const tx=cr.left-ar.left+cr.width/2, ty=cr.top-ar.top+cr.height/2;
    const dx=tx-sx, dy=ty-sy, dist=Math.max(1,Math.hypot(dx,dy));
    const ux=dx/dist, uy=dy/dist, nx=-uy, ny=ux;        // unit direction + normal
    /* The tip clears the card's REAL EDGE along this direction — where the ray
       actually exits the card's box — not a fixed radius from its centre. A
       fixed radius is wrong at every angle except one: too small at the
       corners, and far too small below the bomb, where 62px from the centre
       of a 140px-tall card lands the arrowhead squarely on the avatar. */
    const halfW=cr.width/2, halfH=cr.height/2;
    const edge=Math.min(Math.abs(ux)>1e-4?halfW/Math.abs(ux):Infinity,
                        Math.abs(uy)>1e-4?halfH/Math.abs(uy):Infinity);
    const cardClear=Math.min(dist*.55, edge+(small?8:12));   // + a small gap off the border
    // Nominal breathing room at the tail: just off the bomb art.
    let bombClear=small?66:96;
    /* MINIMUM READABLE ARROW. The seat directly below the bomb is barely
       further away than the bomb and the card are wide, so once both are
       cleared there is almost nothing left — the arrow used to collapse to a
       stub in exactly the moment it matters most ("is it me?"). Buy the
       length back by letting the TAIL sink toward the bomb: the arrow is
       painted above the bomb art, so a tail inside it reads as the arrow
       being fired out of the bomb, which is the story anyway. The tip never
       moves — it is the end that has to stay legible. */
    const minLen=small?58:86;
    const over=bombClear+cardClear+minLen-dist;
    if(over>0) bombClear=Math.max(bombClear*.4, bombClear-over);
    const x1=sx+ux*bombClear, y1=sy+uy*bombClear;
    const x2=tx-ux*cardClear, y2=ty-uy*cardClear;
    const len=Math.max(28,Math.hypot(x2-x1,y2-y1));
    tailMin=Math.min(tailMin,bombClear); tipMax=Math.max(tipMax,dist-cardClear);
    /* Tapered arrow: slim rounded tail widening into the shaft, then a broad
       clean head. The width floors are deliberately high — a short arrow
       (the seat under the bomb) is the one that most needs to be READ, so it
       gets stubby and bold rather than scaled down into a hairline. Only the
       head's LENGTH shrinks much, so a short arrow stays mostly arrowhead. */
    const scale=Math.min(1,len/150);
    const headLen=(small?20:28)*Math.max(.7,scale);
    const headW=(small?12:16)*Math.max(.86,scale);     // half-width of the head barbs
    const shaftW=(small?5.5:7)*Math.max(.9,scale);     // half-width where shaft meets head
    const tailW=Math.max(1.6,shaftW*.38);              // half-width at the tail (taper)
    const bx=x2-ux*headLen, by=y2-uy*headLen;          // where the head begins
    /* SILHOUETTE. The endpoints above — and every clearance rule that
       produced them — are the tuned part and are used verbatim either way.
       All a registry skin changes is the OUTLINE drawn between them: a
       chevron, a lightning bolt, a crystal, a winged arrow. Skins with no
       registry geometry (the classic arrow and the six original ones) take
       the branch below, unchanged, so nothing that worked before moves. */
    const geom=arrowGeom;
    slot.body.setAttribute("d", geom
      ? COS.buildArrowPaths(x1,y1,x2,y2,{geom,small}).body
      : `M ${P(x1+nx*tailW,  y1+ny*tailW)}`+
        ` L ${P(bx+nx*shaftW, by+ny*shaftW)}`+
        ` L ${P(bx+nx*headW,  by+ny*headW)}`+
        ` L ${P(x2,           y2)}`+
        ` L ${P(bx-nx*headW,  by-ny*headW)}`+
        ` L ${P(bx-nx*shaftW, by-ny*shaftW)}`+
        ` L ${P(x1-nx*tailW,  y1-ny*tailW)} Z`);
    // Energy dashes flowing toward the player.
    slot.flow.setAttribute("x1",(x1+ux*6).toFixed(1)); slot.flow.setAttribute("y1",(y1+uy*6).toFixed(1));
    slot.flow.setAttribute("x2",bx.toFixed(1)); slot.flow.setAttribute("y2",by.toFixed(1));
    // Soft ping right where the arrow lands.
    slot.pulse.setAttribute("cx",x2.toFixed(1)); slot.pulse.setAttribute("cy",y2.toFixed(1));
  });
  // Retire any slot the current fan didn't need (a player died, or the mode
  // went back to a single holder).
  for(let i=cards.length;i<ARROW_SLOTS.length;i++) hideArrowSlot(ARROW_SLOTS[i]);
  /* One radial gradient serves the whole fan: centred on the bomb, ending at
     the furthest tip, with the first stop pushed out to where the nearest
     tail begins so the fade still starts at the arrow rather than inside the
     bomb. Along a radial arrow this is identical to the old tail→tip linear
     ramp — it just happens to be right for every arrow at once. */
  if(grad){
    grad.setAttribute("cx",sx.toFixed(1)); grad.setAttribute("cy",sy.toFixed(1));
    grad.setAttribute("r",Math.max(1,tipMax).toFixed(1));
    const t0=Math.max(0,Math.min(.6,(tailMin===Infinity?0:tailMin)/Math.max(1,tipMax)));
    const stops=grad.querySelectorAll("stop");
    [0,.45,.78,1].forEach((base,i)=>{ if(stops[i]) stops[i].setAttribute("offset",(t0+(1-t0)*base).toFixed(3)); });
    /* The registry's gradient skins ship their own <radialGradient> with
       their own stops. They cannot know where the fan is, so they are given
       the same centre, radius and pushed-out first stop this one just got. */
    COS.syncArrowGradients(svg, sx.toFixed(1), sy.toFixed(1), Math.max(1,tipMax).toFixed(1), {t0});
  }
  svg.classList.add("show");
}
function animateBombPass(newHolderId,{isNewRound=false}={}){
  currentHolderId=newHolderId;
  const moved=lastHolderId!==newHolderId;
  if(moved) beginHandoff(newHolderId);
  requestAnimationFrame(()=>{
    if(currentHolderId!==newHolderId) return;   // a newer turn already took over
    arrangeArena(ROOM);
    // The bomb visibly flying, the outgoing/incoming card pop, the bomb's own
    // pass-pop, the arrow, and the catch/whoosh sound ALWAYS play — that's
    // what makes a pass feel alive. Keep every bit of that for every single
    // turn, routine or not. They play in order, though: throw, flight, catch.
    const mine=newHolderId===ME, thrower=lastHolderId && moved ? $("pc-"+lastHolderId) : null;
    lastHolderId=newHolderId;
    const land=()=>{
      landHandoff(newHolderId);
      if(moved) pulseClass($("pc-"+newHolderId),"pass-in",500);
      // Only the big center-screen "YOUR TURN!"/"BOMB PASSED!" banner is gated —
      // that's the one piece that made every routine pass feel like a fresh
      // round. A genuinely new round (or the game's very first turn) still gets
      // the full-size fanfare; a routine same-round pass relies on the card
      // glow, the bomb's own motion, and the sound to carry the moment instead.
      if(isNewRound) showArenaLabel(mine ? "YOUR TURN!" : "BOMB PASSED!", mine ? "your-turn" : "pass", 1450);
      if(moved && mine && navigator.vibrate && window.SHAKE_ON!==false) navigator.vibrate(45);
    };
    // After a boom, and on the first turn, there is no bomb in anybody's hands
    // to throw: the fresh one is dealt from the middle.
    const from=isNewRound || !thrower ? $("bombWrap") : thrower;
    const flying=!!(moved && window.FXE && FXE.bombPass(from, $("pc-"+newHolderId), land));
    if(from===thrower) pulseClass(thrower,"pass-out",380);
    pulseClass($("bombWrap"),"pass-pop",440);
    if(moved){
      /* Heard as it is seen: air while the bomb is flying, hands when it
         lands. A catch in your own hands is closer than one across the table. */
      AudioFX.playV("bomb_pass",{vol:mine?.18:.24}) || AudioFX.whoosh();
      AudioFX.play("bomb_catch",{vol:mine?.34:.2,when:flying ? FXE.passMs()/1000 : 0});
    }
    if(!flying) land();
  });
}
/* While the bomb is in the air the new holder is only `inbound`: the server has
   already named them, but their card, and the arrow at it, wait for the catch.
   Lighting them up on the throw gave the ending away and split the eye in two. */
let HANDOFF=null;
function beginHandoff(id){
  if(HANDOFF===id) return;
  document.querySelectorAll(".pcard.inbound").forEach(c=>c.classList.remove("inbound"));
  HANDOFF=id;
  $("pc-"+id)?.classList.add("inbound");
  $("passArrowSvg")?.classList.remove("show");
  clearTimeout(beginHandoff._h);
  beginHandoff._h=setTimeout(()=>landHandoff(id),1200);   // never strand a holder in the dark
}
function landHandoff(id){
  if(HANDOFF===id){
    clearTimeout(beginHandoff._h); HANDOFF=null;
    document.querySelectorAll(".pcard.inbound").forEach(c=>c.classList.remove("inbound"));
    if(ROOM) paintArrowCosmetics(ROOM.players.find(p=>p.id===id));
  }
  updatePassArrow(id);
}
/* ---- somebody else's typing, shown at the right moment ----------------------
   The bubble over the bomb is a genuinely good thing to watch — right up until
   it is competing with your own answer for your eyes. In Everyone Spells the
   whole room types at once, so what used to happen was: you start spelling,
   four other people's progress lands on top of the one line of text that was
   telling you what YOU had typed, and the round ends with nothing entered.

   So a remote preview is HELD while you are mid-answer, and released the
   moment you're done with yours (submitted, or the box is empty again). You
   never lose sight of your own word to watch somebody else lose theirs.

   `masked` is the Everyone Spells shape: the server sends a LENGTH and no
   letters (see the typing_preview handler in server.js), so the table's race
   is visible without anyone's spelling being readable — reading an answer off
   a bubble and retyping yours would end the mode. */
let heldPreview=null;
/* True while this player has an answer in progress they haven't sent yet. In
   Passed Bomb the box is readOnly unless it's your turn, so this is only ever
   true for the person actually spelling — exactly when interruptions hurt. */
function midAnswer(){
  if(IS_SPECTATOR || !typingOpen) return false;
  if(!(myTurn||isEveryoneTurn)) return false;
  if(isEveryoneTurn && esLockedIn) return false;   // locked in — the table is yours to watch now
  const inp=$("answerInput");
  return !!(inp && !inp.readOnly && !inp.disabled && inp.value.trim());
}
function paintTypingPreview(p){
  const bubble=$("typingBubble"); if(!bubble) return;
  if(!p){ clearTypingBubble(); return; }
  if(p.masked){
    // Length only. Dots, not letters — and the name, because with the whole
    // room typing at once an anonymous bubble says nothing.
    const n=Math.max(0,Math.min(24,Number(p.length)||0));
    if(!n){ clearTypingBubble(); return; }
    bubble.innerHTML=`<span class="tb-who">${escapeHtml(p.name||"someone")}</span><span class="tb-dots">${"●".repeat(n)}</span>`;
    bubble.classList.add("show","masked");
    return;
  }
  const clean=String(p.text||"").slice(0,24);
  if(!clean){ clearTypingBubble(); return; }
  bubble.classList.remove("masked");
  bubble.textContent=`${clean}${clean.length>=24?"…":""}`;  // just the live text — no "x is typing:" prefix
  bubble.classList.add("show");
  // Mirroring into the status line is a Passed Bomb affordance: there, exactly
  // one person is typing and you are watching them. In Everyone Spells the
  // status line is carrying YOUR round state ("locked in", "3 of 5 answered")
  // and must not be overwritten by somebody else's keystrokes.
  if(p.playerId!==ME && !isEveryoneTurn) $("turnStatus").textContent=bubble.textContent;
}
/* Anything held while you were typing goes up the moment you're free. */
function flushHeldPreview(){
  if(!heldPreview || midAnswer()) return;
  const p=heldPreview; heldPreview=null; paintTypingPreview(p);
}
function showTypingPreview(name,text,playerId,extra){
  const p={name,text,playerId,masked:!!(extra&&extra.masked),length:extra&&extra.length};
  const empty = p.masked ? !p.length : !String(text||"").trim();
  // In Passed Bomb the bubble belongs to whoever holds the bomb; a stale frame
  // from the previous holder is dropped. Everyone Spells has no holder at all,
  // so that check is skipped rather than silently swallowing every preview.
  if(empty || (!isEveryoneTurn && currentHolderId && playerId && playerId!==currentHolderId)){
    heldPreview=null; clearTypingBubble(); return;
  }
  if(midAnswer()){ heldPreview=p; return; }   // your answer first — this waits its turn
  heldPreview=null;
  paintTypingPreview(p);
}
function successPassFx(){
  // Fires on EVERY correct answer — and a correct answer never starts a new
  // round (only an explosion advances the round counter), so this path is
  // ALWAYS the routine case. No center-screen "PASSED!" banner here; the
  // bomb's own success-pop plus the "correct" sfx/particles/streak feedback
  // (already dispatched by the "sfx" socket handler) carry the celebration.
  pulseClass($("bombWrap"),"success-pop",560);
}
function explosionFx(playerId){
  setTimerFill(0);
  setWarn(null); $("chaosBanner")?.classList.remove("on");
  $("bombWrap").classList.remove("panic","rattled");  // or the tremble picks up again after the bang
  if(window.FXE) FXE.explosion($("bombWrap"));
  pulseClass($("bombWrap"),"explode-pop",2300);
  showArenaLabel("BOOM!","boom",760);   // gone as the reveal card arrives
  if(playerId) pulseClass($("pc-"+playerId),"exploding",600);
}
window.addEventListener("resize",()=>{ arrangeArena(ROOM); requestAnimationFrame(()=>updatePassArrow(currentHolderId)); });
// Orientation flips can settle layout after the resize event fires — recalc again once the new viewport is stable.
window.addEventListener("orientationchange",()=>{ setTimeout(()=>{ arrangeArena(ROOM); updatePassArrow(currentHolderId); },280); });
// Mobile keyboards resize the visual viewport without always firing window resize.
if(window.visualViewport) window.visualViewport.addEventListener("resize",()=>{ arrangeArena(ROOM); requestAnimationFrame(()=>updatePassArrow(currentHolderId)); });
/* Cards SLIDE to their seats (.45s on transform — see arrangeArena/--px/--py),
   and an arrow measured while one is still in flight points at where it was,
   not where it is. The fixed 120ms/460ms re-measures in arrangeArena are a
   guess at when that ends; this is the actual answer. Delegated on the
   container — CSS transitions bubble — so it costs one listener regardless
   of how many players are in the room.
   `transform` is also what toggling `.current` transitions (the turn glow's
   scale), so this fires on every turn change too — harmless, since
   updatePassArrow() only draws from live geometry and a redundant call here
   is cheap next to a stale arrow. */
$("playerCards")?.addEventListener("transitionend",e=>{
  if(!["translate","scale","transform"].includes(e.propertyName)) return;   // seat, holder's size
  if(!e.target.classList || !e.target.classList.contains("pcard")) return;
  updatePassArrow();
});
// The arena itself can reflow (feed expanding, banners toggling) without a window resize — observe it directly.
if("ResizeObserver" in window){
  const arenaEl=document.getElementById("arena");
  if(arenaEl){
    let roRaf=null;
    new ResizeObserver(()=>{ if(roRaf) return; roRaf=requestAnimationFrame(()=>{ roRaf=null; arrangeArena(ROOM); updatePassArrow(currentHolderId); }); }).observe(arenaEl);
  }
}

/* ---------------- socket + state ----------------
   The options object is empty on the website. Inside a Discord Activity it
   carries the proxied socket path (/.proxy/socket.io) — see public/js/discord.js
   — because the page is served through Discord's proxy domain there. It is the
   same server, the same protocol and the same rooms either way; only the path
   the handshake travels down differs. */
const socket = io(window.SBDiscord ? window.SBDiscord.socketOptions() : {});
let ME=null, ROOM=null, IS_HOST=false, IS_SPECTATOR=false;
let deadline=null, isEveryoneTurn=false, myTurn=false;

/* Everything that has to happen on a live socket, in order. Split out of the
   "connect" handler because the Discord Activity reaches this same point by a
   different route: its identity handshake can still be in flight when the
   socket comes up, so the boot block at the foot of this file calls in here
   once it lands. On the website the two are the same moment. */
function onSocketReady(){
  // Nothing may speak for this player until we know who they are: in Discord
  // the profile id is derived from the Discord account, and the server refuses
  // a dc_ profile from a socket that has not proved it owns it.
  if(discordHandshakePending()) return;
  sendDiscordIdentity();
  sendProfileHello();
  // If we hold a seat in a room (page reload, iOS tab refresh, network blip →
  // socket.io reconnect), reclaim it automatically.
  const savedRoom=sessionStorage.getItem("spellbomb_room");
  if(savedRoom){ socket.emit("rejoin_room",{code:savedRoom,pid:PID}); return; }
  // No seat to reclaim, and we are an Activity: the voice channel's lobby is
  // where this player belongs. See maybeJoinDiscordRoom().
  maybeJoinDiscordRoom();
}
socket.on("connect", ()=>{
  $("connFlag").textContent="🟢 live"; $("connFlag").classList.remove("bad"); $("connFlag").setAttribute("aria-label","Connection: live");
  onSocketReady();
});
// Distinct from "disconnect" (was connected, then dropped) — this fires
// when a connection attempt itself never succeeds (server down, bad
// network, blocked host). Previously silent: the pill just stayed on its
// default "…" forever with no indication anything was wrong.
socket.on("connect_error", ()=>{
  $("connFlag").textContent="🟠 connecting…"; $("connFlag").classList.add("bad"); $("connFlag").setAttribute("aria-label","Connection: connecting");
});
socket.on("disconnect", ()=>{
  $("connFlag").textContent="🔴 offline"; $("connFlag").classList.add("bad"); $("connFlag").setAttribute("aria-label","Connection: offline");
  // No server fuse → no authoritative turn. Kill the tick loop and un-duck;
  // a reconnect's fresh fuse broadcasts will restart ticking cleanly.
  TickEngine.stop(); SpeechDuck.release(true);
  // Show the reconnect overlay only if we actually have a seat to go back to,
  // and only after a beat so sub-second blips never flash it.
  clearTimeout(window._reconnShowT);
  if(sessionStorage.getItem("spellbomb_room")){
    window._reconnShowT=setTimeout(()=>{
      if(!socket.connected && sessionStorage.getItem("spellbomb_room")){
        // The server's actual grace window differs (75s mid-game, 30s in the
        // lobby — see the disconnect handler in server.js) — reflect whichever
        // one applies instead of a single hardcoded number that's wrong half the time.
        const msgEl=$("reconnectMsg");
        if(msgEl) msgEl.textContent = ROOM && ROOM.running
          ? "Getting you back into the game. Your seat, hearts and streak are safe for 75 seconds."
          : "Getting you back into the lobby. Your seat is held for 30 seconds.";
        $("reconnectOverlay").classList.add("show");
        const giveUp=$("reconnectGiveUp"); if(giveUp) giveUp.focus();
        // Hard ceiling: past the server's longest grace window the seat is
        // gone regardless, so stop spinning at the player and go home.
        clearTimeout(window._reconnGiveUpT);
        window._reconnGiveUpT=setTimeout(()=>{ if(!socket.connected) giveUpReconnect(); }, 90000);
      }
    },1200);
  }
});
/* The room in the address bar is gone too: a page that keeps ?room=CODE
   would offer to join it on every refresh. Not inside an Activity, where the
   query string is Discord's handshake. */
function forgetRoomInUrl(){
  if(!(window.SBDiscord && SBDiscord.active) && new URLSearchParams(location.search).has("room")) history.replaceState(null,"",location.pathname);
}
socket.on("rejoin_failed", ()=>{
  // Seat expired (grace window over) or the room is gone — stop trying.
  sessionStorage.removeItem("spellbomb_room");
  forgetRoomInUrl();
  if(typeof leaveArrivedLink==="function") leaveArrivedLink();
  clearRoundTimer();
  clearTimeout(window._reconnShowT);
  clearTimeout(window._reconnGiveUpT);
  const ov=$("reconnectOverlay");
  const inDiscord = !!(window.SBDiscord && SBDiscord.active && DISCORD_AUTOJOIN);
  if(ov.classList.contains("show")){
    ov.classList.remove("show");
    // In an Activity there is somewhere better to send them than the home
    // screen: the voice channel's lobby, which by now may be a new one.
    toast(inDiscord
      ? "That game moved on — putting you back in this channel's lobby."
      : "Couldn't get you back in — the room moved on. Join again with the code.");
    showScreen("home",{force:true});   // the room is gone; the lock must not outlive it
  }
  maybeJoinDiscordRoom();
});
socket.on("error_msg", msg=>{
  releaseRoomButton(); AudioFX.deny(); toast(msg,{error:true});
  // A refused link (the room closed, filled up, or has your name) must not
  // leave a page whose only button is the one that was just refused.
  if(typeof leaveArrivedLink==="function") leaveArrivedLink();
});

/* ---------------- recovery paths that used to not exist ----------------
   Two ways the client could become a dead page with no way out:
     · the reconnect overlay is a full-viewport modal, and if the SERVER is
       down socket.io retries forever, so `rejoin_failed` never arrives and
       the overlay never lifts;
     · any throw inside a socket handler left the bomb frozen mid-fuse with a
       green "live" flag and no message at all.
   Both now end in a visible, actionable state instead of a stare. */
function giveUpReconnect(){
  clearTimeout(window._reconnShowT);
  clearTimeout(window._reconnGiveUpT);
  sessionStorage.removeItem("spellbomb_room");
  forgetRoomInUrl();
  clearRoundTimer();
  $("reconnectOverlay").classList.remove("show");
  showScreen("home",{force:true});     // giving up on a room is exactly the case `force` is for
  toast("Left the room. Rejoin any time with the code.");
}
$("reconnectGiveUp").addEventListener("click", giveUpReconnect);

let CRASHED=false;
function showCrash(detail){
  if(CRASHED) return; CRASHED=true;          // one overlay, however many errors follow
  try{ TickEngine.stop(); SpeechDuck.release(true); if(window.WordVoice) WordVoice.stop(); if(window.speechSynthesis) speechSynthesis.cancel(); }catch(e){}
  const msg=$("crashMsg");
  if(msg && detail) msg.textContent=msg.textContent+" ("+String(detail).slice(0,120)+")";
  $("crashOverlay").classList.add("show");
  const btn=$("crashReload"); if(btn) btn.focus();
}
$("crashReload").addEventListener("click",()=>location.reload());
window.addEventListener("error", e=>{
  // Ignore asset load failures (an <img>/<audio> that 404s is not a dead app).
  if(e && e.target && e.target!==window) return;
  showCrash(e && e.message);
});
window.addEventListener("unhandledrejection", e=>{
  showCrash(e && e.reason && (e.reason.message || e.reason));
});
/* Secret name easter eggs (cvree/kurbo/rich). The server has already applied
   the grant and pushed the updated profile; this is just the celebration. */
socket.on("easter_egg", ({unlocked}={})=>{
  if(!Array.isArray(unlocked) || !unlocked.length) return;
  queueUnlockCelebrations(unlocked.map(label=>({emoji:"🎁", name:label})));
});

/* ---- home ---- */
const params=new URLSearchParams(location.search);
if(params.get("room")) $("codeInput").value=params.get("room").toUpperCase();
// Growth measurement: how did this player arrive? A shared room link, a shared
// daily result, or on their own? Sent with create/join so the server can log the ratio.
const ARRIVED_VIA = params.get("room") ? "link" : (params.get("ref")==="daily" ? "daily" : null);

/* ================= avatars =================
   An avatar is a CATALOG ID ("av_bomb_bob"), never an emoji and never markup.
   All the art is one self-hosted SVG sprite; window.SBAvatars
   (public/js/avatars.js) owns the id → symbol mapping and is the only thing
   in the app that turns an id into something the DOM renders. */
const AV = window.SBAvatars;
AV.ensureSprite();
/* The cached value may still be a pre-SVG emoji. It goes through the very
   same resolveAvatarId() the server runs on stored profiles, so the two can
   never disagree about what "🧙" migrates to. */
let selectedAvatar = AV.resolveAvatarId(localStorage.getItem("spellbombAvatar"));
localStorage.setItem("spellbombAvatar", selectedAvatar);

/** The avatar to draw for "me" wherever the UI previews the player's own look. */
function equippedAvatarId(){
  return AV.resolveAvatarId(PROFILE && PROFILE.equipped && PROFILE.equipped.avatar) || AV.DEFAULT_AVATAR_ID;
}
/* Client-side ownership, used only to decide what the picker offers and how it
   looks. The server checks this again on every equip — see allowedAvatar(). */
function ownsAvatarId(id){
  if(AV.isStarter(id)) return true;
  return !!(PROFILE && PROFILE.owned && (PROFILE.owned.avatars||[]).includes(id));
}
/* The whole roster, in catalog order, with ownership resolved. Locked entries
   are included on purpose: the picker previews them so the collection reads as
   something worth chasing instead of hiding what exists.
   Before profile_data arrives there is no catalog yet, so fall back to the six
   free starters — the home screen is never empty on a cold load. */
function avatarPickerEntries(){
  const catalog=(CATALOG && CATALOG.avatars)||[];
  if(!catalog.length) return AV.STARTER_IDS.map(id=>({id, name:AV.nameFor(id), rarity:"common", owned:true}));
  return catalog.map(it=>({ id:it.id, name:it.name, rarity:it.rarity||"common", owned:ownsAvatarId(it.id) }));
}
/** Just the equippable ids — what the Profile screen's equip row offers. */
function availableAvatars(){ return avatarPickerEntries().filter(e=>e.owned).map(e=>e.id); }

/* Rarity is shown as a small coloured dot, but NEVER as colour alone: the
   rarity word is part of every button's accessible name, and locked state is
   carried by a padlock and the word "locked" as well as by dimming. */
function avatarChoiceLabel(e, on){
  const bits=[rarityLabel(e.rarity)];
  if(on) bits.push("selected");
  if(!e.owned) bits.push("locked");
  return AV.labelFor(e.id, bits.join(", "));
}

function renderAvatarPicker(){
  const picker=$("avatarPicker"); if(!picker) return;
  const entries=avatarPickerEntries();
  // Never leave the selection pointing at something this player can't wear.
  if(!entries.some(e=>e.id===selectedAvatar && e.owned)) selectedAvatar=AV.DEFAULT_AVATAR_ID;
  picker.setAttribute("role","radiogroup");
  picker.innerHTML = entries.map(e=>{
    const on=e.id===selectedAvatar;
    // No printed name here — this picker is a fast character-select grid,
    // not a catalog (the shop/collection/chest/profile screens all still
    // print names). The full identity — name, rarity, locked/selected state
    // — survives in two places instead: aria-label for screen readers, and
    // title for sighted mouse users, since a hover is now the only way to
    // read a name without opening the shop.
    return `<button type="button" role="radio" aria-checked="${on?"true":"false"}" tabindex="${on?"0":"-1"}"
      class="avatar-choice ${on?"on":""} ${e.owned?"":"locked"}"
      data-avatar="${escapeHtml(e.id)}" data-owned="${e.owned?"1":"0"}"
      title="${escapeHtml(e.name)}"
      aria-label="${escapeHtml(avatarChoiceLabel(e,on))}">
      ${AV.avatarMarkup({avatarId:e.id, decorative:true, className:"avatar-choice-art"})}
      <span class="rar-dot rar-${escapeHtml(e.rarity)}" aria-hidden="true"></span>
      ${e.owned?"":'<span class="avatar-choice-lock" aria-hidden="true">🔒</span>'}
    </button>`;
  }).join("");

  const btns=[...picker.querySelectorAll(".avatar-choice")];
  btns.forEach((btn,i)=>{
    btn.addEventListener("click",()=>pickAvatar(btn));
    // Roving tabindex: the grid is ONE tab stop and the arrow keys move
    // within it, which is both the expected radiogroup behaviour and a lot
    // less tabbing than 29 separate stops.
    btn.addEventListener("keydown",ev=>{
      const cols=Math.max(1, Math.round(picker.clientWidth / (btn.offsetWidth||64)));
      const delta={ArrowRight:1,ArrowLeft:-1,ArrowDown:cols,ArrowUp:-cols}[ev.key];
      let next=null;
      if(delta!==undefined) next=btns[Math.max(0,Math.min(btns.length-1,i+delta))];
      else if(ev.key==="Home") next=btns[0];
      else if(ev.key==="End") next=btns[btns.length-1];
      if(!next) return;
      ev.preventDefault();
      btns.forEach(b=>b.tabIndex=-1); next.tabIndex=0; next.focus();
    });
  });
  if(typeof paintYouAvatar==="function") paintYouAvatar();   // the front door's face (absent where this runs alone)
}
/* The front door's own face: the avatar you will walk in wearing, drawn on the
   button that opens the full picker. */
function paintYouAvatar(){
  const face=$("youAvatarFace"); if(!face) return;
  face.innerHTML=AV.avatarMarkup({avatarId:selectedAvatar, decorative:true, className:"ya-art"});
}
function setAvatarPickerOpen(open){
  const picker=$("avatarPicker"), btn=$("youAvatarBtn"); if(!picker) return;
  picker.classList.toggle("collapsed", !open);
  if(btn) btn.setAttribute("aria-expanded", open?"true":"false");
  if(open){ const on=picker.querySelector(".avatar-choice.on"); if(on) try{ on.focus({preventScroll:true}); }catch(e){} }
}
$("youAvatarBtn")?.addEventListener("click",()=>{
  AudioFX.ensure(); AudioFX.play("ui_click",{vol:.3});
  setAvatarPickerOpen($("avatarPicker").classList.contains("collapsed"));
});

function pickAvatar(btn){
  AudioFX.ensure();
  const id=btn.dataset.avatar;
  if(btn.dataset.owned!=="1"){
    // Locked: say exactly how it's obtained rather than silently doing
    // nothing, and offer the shop rather than forcing a detour through it.
    const e=econOf(id);
    AudioFX.play("ui_error",{vol:.22});
    toast(e && e.label ? `${AV.nameFor(id)} — ${e.label}` : `${AV.nameFor(id)} is locked.`);
    return;
  }
  selectedAvatar=id;
  localStorage.setItem("spellbombAvatar", selectedAvatar);
  if(PROFILE) socket.emit("equip",{type:"avatar",value:selectedAvatar});
  AudioFX.play("equip_avatar",{vol:.3});
  renderAvatarPicker();
  // Small tactile confirmation. The class is removed on animation end, and
  // the keyframe itself is disabled under prefers-reduced-motion (style.css).
  const fresh=$("avatarPicker").querySelector('.avatar-choice[data-avatar="'+CSS.escape(id)+'"]');
  if(fresh){
    fresh.classList.add("just-picked");
    fresh.addEventListener("animationend",()=>fresh.classList.remove("just-picked"),{once:true});
    fresh.focus();
  }
  // Picked: fold the wall back behind your face, so the doors are on screen again.
  clearTimeout(pickAvatar._fold);
  pickAvatar._fold=setTimeout(()=>setAvatarPickerOpen(false),420);
}
renderAvatarPicker();
const savedName=localStorage.getItem("spellbomb_name")||""; if(savedName) $("nameInput").value=savedName;
$("nameInput").addEventListener("input",()=>localStorage.setItem("spellbomb_name",$("nameInput").value.trim()));
/* ---- opening a room, and the second before it opens ----------------------
   Create and Join emitted and then did nothing visible until `joined` came
   back. On a good connection that is a blink; on a bad one it is a button that
   looks broken, and a button that looks broken gets pressed again — which is
   how one tap becomes three rooms. Both buttons commit for the duration of the
   round trip and are released by whatever ends it: the room opening, the
   server refusing, or a failsafe for the case where neither ever arrives. */
let roomBtnPending=null;
function armRoomButton(btn,label){
  if(!btn) return;
  releaseRoomButton();
  btn._roomLabel=btn.textContent;
  btn.textContent=label;
  btn.classList.add("working");
  btn.disabled=true;
  roomBtnPending=btn;
  clearTimeout(armRoomButton._h);
  // Neither `joined` nor `error_msg` is guaranteed — a dropped socket produces
  // silence — so the control always frees itself rather than trusting a packet.
  armRoomButton._h=setTimeout(()=>{
    if(roomBtnPending===btn){ releaseRoomButton(); toast("That took too long — check your connection and try again.",{error:true}); }
  },7000);
}
function releaseRoomButton(){
  const btn=roomBtnPending; roomBtnPending=null;
  clearTimeout(armRoomButton._h);
  if(!btn) return;
  btn.classList.remove("working");
  btn.disabled=false;
  if(btn._roomLabel!=null){ btn.textContent=btn._roomLabel; btn._roomLabel=null; }
}
/* ---- names you never have to think about ----------------------------------
   An empty name box used to be a wall ("Enter your name first!") between a
   new player and the game. Now an empty box gets a name dealt into it — a
   silly one, which is half the fun — and the dice re-roll it. */
const FUN_NAMES=["FuseGoblin","VowelThief","TypoTitan","Kaboomer","ComboCat","SpellLord","BoomBard","WordNinja","InkWizard","SyllaBoss","LetterLeech","ClutchKing","QuietRiot","DrSpello","ZapZebra","NeonNoodle","PixelPunk","MegaMoth","TurboToad","HexHound"];
function randomName(){
  const base=FUN_NAMES[Math.floor(Math.random()*FUN_NAMES.length)];
  return base.length<=9 ? base+Math.floor(10+Math.random()*90) : base;
}
function ensureName(){
  const box=$("nameInput");
  let name=box.value.trim();
  if(!name || name==="Player"){ name=randomName(); box.value=name; localStorage.setItem("spellbomb_name",name); }
  return name;
}
// A brand-new player meets the front door already named — a silly name in
// the box is an invitation to change it; an empty box is homework.
if(!$("nameInput").value.trim() || $("nameInput").value.trim()==="Player") ensureName();
/* Practice vs bots — a real match, no lobby to fill in. The server seats two
   bots and starts by itself (see quick_play in server.js). */
$("playNowBtn")?.addEventListener("click",e=>{
  unlockAudio();
  const name=ensureName();
  DISCORD_AUTOJOIN=false;
  armRoomButton(e.currentTarget,"🤖 Finding a match…");
  socket.emit("quick_play",{name, avatar:selectedAvatar, pid:PID});
});
/* Arrived on a friend's (or a streamer's) link: the whole page becomes one
   button. Create room and practice step back; Join is the hero. */
const LINK_CODE=(params.get("room")||"").toUpperCase().slice(0,4);
if(LINK_CODE){
  document.body.classList.add("arrived-link");
  const jb=$("joinBtn"); if(jb) jb.textContent="🔑 Join room "+LINK_CODE;
}
/* The one-button page is a shortcut, never a cage. It stands down — every
   door back, the Join button back to its plain label — the moment it has
   done its job (you are in the room), the moment it cannot (the server says
   no: the room is gone, full, or your name is taken), or the moment you start
   typing a different code, because then it is not the link's room any more
   and a button still reading "Join room SVFX" would be lying about what it
   is going to do. */
function leaveArrivedLink(){
  if(!document.body.classList.contains("arrived-link")) return;
  document.body.classList.remove("arrived-link");
  forgetRoomInUrl();   // `joined` writes the real room back a moment later
  const jb=$("joinBtn");
  if(jb){
    if(jb===roomBtnPending) jb._roomLabel="🔑 Join room";   // released mid-knock: come back plain
    else jb.textContent="🔑 Join room";
  }
}
$("codeInput").addEventListener("input",()=>{
  if(LINK_CODE && $("codeInput").value.trim().toUpperCase()!==LINK_CODE) leaveArrivedLink();
});
$("createBtn").addEventListener("click",e=>{
  unlockAudio();
  const name=ensureName();
  // A deliberate room of their own outranks this channel's lobby from here on.
  DISCORD_AUTOJOIN=false;
  armRoomButton(e.currentTarget,"🎲 Opening a room…");
  socket.emit("create_room",{name, avatar:selectedAvatar, pid:PID, src:ARRIVED_VIA||"created"});
});
$("joinBtn").addEventListener("click",e=>{
  unlockAudio();
  const name=ensureName();
  const code=$("codeInput").value.trim().toUpperCase(); if(code.length!==4) return toast("Enter the 4-letter room code.");
  // Typing a code inside Discord is how you join a friend who is playing on
  // the website — don't drag them back to the voice channel's lobby later.
  DISCORD_AUTOJOIN=false;
  armRoomButton(e.currentTarget,`🔑 Knocking on ${code}…`);
  socket.emit("join_room",{code,name, avatar:selectedAvatar, pid:PID, src:ARRIVED_VIA||"typed"});
});
socket.on("joined", ({code,you,spectator,host,rejoined})=>{
  releaseRoomButton();          // the round trip this was waiting on is over
  leaveArrivedLink();           // the link got you in; the front door is ordinary again
  ME=you; IS_SPECTATOR=!!spectator; document.body.classList.toggle("spectating",IS_SPECTATOR);
  // A genuinely NEW room is a clean slate: everyone in it is an arrival, its
  // code has never been dealt, and its settings are not a change to the last
  // room's. A REJOIN is the opposite — the same room, mid-thought — so it
  // keeps every one of those memories.
  if(!rejoined) resetLobbyEntrances();
  setRoomCode(code);
  clearTimeout(window._reconnShowT); clearTimeout(window._reconnGiveUpT); $("reconnectOverlay").classList.remove("show");
  if(!spectator) sessionStorage.setItem("spellbomb_room", code); else sessionStorage.removeItem("spellbomb_room");
  markPlayed(); // no longer a brand-new player → home screen music graduates from tutorial to menu
  if(rejoined){ toast("🔌 Back in — your seat was saved."); return; }
  AudioFX.play(host?"room_create":"room_join",{vol:.7});
  // Opening a room of your own is the one moment in the lobby worth a little
  // noise. Joining somebody else's is their moment, not yours — it gets the
  // sound and the code deal and nothing more.
  if(host && !spectator && window.FXE) FXE.confetti(26);
  // Inside Discord, location.origin is Discord's proxy domain — a link to it
  // opens nothing for a friend who isn't in this voice channel. The server's
  // SITE_URL is the address that actually works from anywhere, and it is the
  // one that makes a Discord lobby joinable from the website.
  const origin = window.SBDiscord && SBDiscord.active ? SBDiscord.publicOrigin() : location.origin;
  const link = window.SBDiscord && SBDiscord.active
    ? `${origin}/?room=${code}`
    : `${origin}${location.pathname}?room=${code}`;
  $("shareLink").value=link;
  // Not in an Activity: the query string is Discord's handshake (frame_id,
  // instance_id), and rewriting it would break the SDK on the next reload.
  if(!(window.SBDiscord && SBDiscord.active)) history.replaceState(null,"",`?room=${code}`);
  showScreen("lobby");
  if(IS_SPECTATOR) toast("👀 Watching live — you'll be seated for the next game.");
});
/* ---- the room code, dealt out ---------------------------------------------
   The code is the one thing a lobby exists to hand around, and it used to be
   four characters of plain text in the corner of the lobby head — which is the
   row the floating volume control is pinned over, so on a desktop it was
   painted underneath it. It lives in the invite band now (see index.html) and
   it is a copy button.

   It is painted one character per tile, each flipping in a beat after the
   last. ROOM_CODE_HOMES is a list rather than an id because the code has had
   more than one home before and may again — whatever is in it is written by
   this one function, so two copies can never disagree.

   The deal only re-plays when the code actually CHANGED: a room_update arrives
   every time anyone in the room types, and re-dealing the same four letters on
   that cadence would be a lobby with a nervous tic. */
const ROOM_CODE_HOMES=["roomCode"];
let lastPaintedCode=null;
function roomCodeNow(){ return lastPaintedCode && lastPaintedCode!=="----" ? lastPaintedCode : ""; }
function setRoomCode(code){
  const c=String(code||"----").toUpperCase();
  const fresh = c!==lastPaintedCode;
  lastPaintedCode=c;
  if(!fresh) return;
  const tiles=c.split("").map((ch,i)=>`<span class="rc-ch" style="--i:${i}">${escapeHtml(ch)}</span>`).join("");
  ROOM_CODE_HOMES.forEach(id=>{
    const el=$(id); if(!el) return;
    el.innerHTML=tiles;
    el.setAttribute("data-code",c);
    el.classList.remove("deal"); void el.offsetWidth; el.classList.add("deal");
  });
}
/* A copy that says nothing is a copy nobody believes happened. The toast is
   the explanation; this is the receipt, on the control that was actually
   pressed, for long enough to be read. Buttons that carry a word swap it and
   put it back; the code tiles just flash. */
function flashCopied(el,label){
  if(!el) return;
  if(label!=null){
    if(el._copyLabel==null) el._copyLabel=el.textContent;
    el.textContent=label;
  }
  el.classList.add("copied");
  clearTimeout(el._copyT);
  el._copyT=setTimeout(()=>{
    el.classList.remove("copied");
    if(el._copyLabel!=null){ el.textContent=el._copyLabel; el._copyLabel=null; }
  },1500);
}
/* Both copy buttons share one fallback: no navigator.clipboard (insecure
   context, unsupported browser) or a rejected write (permissions) used to
   fail completely silently — no toast, nothing copied, no indication why. */
function copyTextWithFallback(text,successMsg,failMsg){
  if(navigator.clipboard){
    navigator.clipboard.writeText(text).then(()=>toast(successMsg)).catch(()=>toast(failMsg));
  } else toast(failMsg);
}
function copyRoomCode(btn){
  const code=roomCodeNow();
  if(!code) return;
  AudioFX.play("room_copy_code",{vol:.28});
  flashCopied(btn);
  if(window.FXE) FXE.pulse($("roomCode"));
  copyTextWithFallback(code,`Code ${code} copied — friends type it on the home screen.`,`Couldn't auto-copy — the code is: ${code}`);
}
$("copyBtn").addEventListener("click",e=>{
  AudioFX.play("room_copy_code",{vol:.25});
  const link=$("shareLink").value;
  flashCopied(e.currentTarget,"✓ Copied");
  copyTextWithFallback(link,"Link copied — send it to your friends!","Couldn't auto-copy — here's the link: "+link);
});
// The big code in the invite band IS the copy button — the shortest path from
// "what's the code" to "it's in my messages".
$("roomCode")?.addEventListener("click",e=>copyRoomCode(e.currentTarget));
/* The OS share sheet, where there is one. On a phone this collapses copy →
   switch app → paste into a single tap, and it is the single biggest thing
   standing between "I made a room" and "my friends are in it". Hidden
   entirely on desktops that have no sheet, rather than offered and broken. */
if(navigator.share){
  const sb=$("shareNativeBtn");
  if(sb){
    sb.style.display="";
    sb.addEventListener("click",async()=>{
      const link=$("shareLink").value, code=roomCodeNow();
      AudioFX.play("room_copy_code",{vol:.25});
      try{
        await navigator.share({ title:"SpellBomb", text:code?`Join my SpellBomb room — code ${code}`:"Join my SpellBomb room", url:link });
      }catch(err){
        // AbortError = they closed the sheet on purpose. Anything else and the
        // sheet genuinely failed, so fall back to the thing that always works.
        if(err && err.name==="AbortError") return;
        flashCopied(sb,"✓ Copied");
        copyTextWithFallback(link,"Link copied — send it to your friends!","Couldn't auto-copy — here's the link: "+link);
      }
    });
  }
}
/* Inside Discord the best invite is Discord's own sheet: friends get a card
   that drops them straight into this Activity. Shown only there; on the
   website the copy/share buttons above stay the way in. */
if(window.SBDiscord && SBDiscord.active){
  const ib=$("discordInviteBtn");
  if(ib){
    ib.style.display="";
    ib.addEventListener("click",async()=>{
      AudioFX.play("room_copy_code",{vol:.25});
      const opened=await SBDiscord.invite();
      if(!opened){
        const link=$("shareLink").value;
        copyTextWithFallback(link,"Link copied — send it to your friends!","Couldn't auto-copy — here's the link: "+link);
      }
    });
  }
}
/* The player's Discord status line ("In the lobby · 3 of 8"). Called on every
   room_update; SBDiscord.setStatus drops repeats, so it costs nothing. */
function updateDiscordStatus(state){
  if(!(window.SBDiscord && SBDiscord.active && SBDiscord.setStatus)) return;
  if(!state){ SBDiscord.setStatus({details:"On the home screen"}); return; }
  const n=Array.isArray(state.players)?state.players.length:0;
  const mode=(state.settings&&state.settings.mode==="rush")?"Word Rush":"Spell Bomb";
  SBDiscord.setStatus({
    details: state.running ? "Playing "+mode : "In the lobby",
    state: IS_SPECTATOR ? "Watching" : (state.running ? n+" players" : "Waiting for players"),
    partySize: Math.max(1,n), partyMax: 8
  });
}
/* LEAVE THE LOBBY, IN PLACE.
   This used to be location.reload() — and the reload took the page's own
   address with it, which still said ?room=CODE (the lobby writes it there so
   a refresh can find the room). So the "fresh" page woke up believing it had
   just arrived on a friend's link: PLAY NOW, Party room and Stream room were
   hidden, and the only thing on the screen was "Join room CODE". Pressing it
   either put you straight back into the seat you had just left (the server
   holds a dropped seat for 30 seconds) or, once that room was gone, said
   "Room not found" — a loop with no way out but editing the URL by hand.

   Now Leave does what it says: it tells the server (the seat goes now, not
   after a 30-second hold), drops ?room= from the address, puts the front
   door back the way a first visit sees it, and shows home. No reload, so
   no re-download and no re-parse of the whole game either. */
$("backHomeBtn").addEventListener("click",()=>{
  leaveRoomForDaily();
  DISCORD_AUTOJOIN=false;          // they asked to be out; a reconnect must not undo that
  if(typeof stopLobbyCountdown==="function") stopLobbyCountdown();
  // In an Activity the query string is Discord's handshake — leave it alone.
  if(!(window.SBDiscord && SBDiscord.active)) history.replaceState(null,"",location.pathname);
  leaveArrivedLink();
  showScreen("home",{force:true});
});

/* ---- lobby / settings ----
   The VALUE strings and hearts bounds come from the shared settings-schema
   (SBSettings) so the client can never disagree with the server's validator.
   Labels and button order stay here — they're presentation. Enum opts are the
   schema's values zipped with these labels; the label maps therefore just need
   an entry per schema value (order below is cosmetic — the schema fixes it).
   "category" keeps its own hand-ordered list (normal/mix promoted to the front,
   a deliberate UI choice) and is validated server-side against WORDS. */
const SETTING_LABELS = {
  mode:      { bomb: "💣 Spell Bomb", rush: "🐝 Word Rush" },
  rushRounds:{ "1": "Single round", "3": "Best of 3" },
  turnStyle: { passed: "Passed Bomb", everyone: "Everyone Spells" },
  growth:    { slow: "Slow", normal: "Normal", fast: "Fast", evil: "Evil" },
  startTier: { easy: "Easy", medium: "Medium", hard: "Hard", evil: "Evil" },
  chaos:     { off: "Off", on: "On" }
};
const segOpts = key => SBSettings.ENUM_VALUES[key].map(v => [v, SETTING_LABELS[key][v]]);
/* `mode` has no `modes` of its own — it is the switch, so it shows in both.
   Every other row declares which mode(s) it belongs to, because a settings
   panel offering Hearts to a game with no hearts in it is worse than one with
   fewer options. */
const SETTING_DEFS = [
  {key:"mode", label:"Game mode", type:"seg", opts:segOpts("mode")},
  {key:"rushRounds", label:"Match length", type:"seg", opts:segOpts("rushRounds"), modes:["rush"]},
  {key:"hearts", label:"Hearts", type:"stepper", min:SBSettings.HEARTS_MIN, max:SBSettings.HEARTS_MAX, modes:["bomb"]},
  {key:"turnStyle", label:"Turn style", type:"seg", opts:segOpts("turnStyle"), modes:["bomb"]},
  {key:"startTier", label:"Starting level", type:"seg", opts:segOpts("startTier"), modes:["bomb"]},
  {key:"growth", label:"Difficulty growth", type:"seg", opts:segOpts("growth"), modes:["bomb"]},
  {key:"chaos", label:"Chaos events", type:"seg", opts:segOpts("chaos"), modes:["bomb"]},
  {key:"category", label:"Word category", type:"seg", modes:["bomb"], opts:[["normal","Normal"],["mix","🎲 Mix"],["meme","Meme"],["school","School"],["medical","Medical"],["animals","Animals"],["food","Food"],["tech","Tech"],["gaming","Gaming"],["names","Names"],["overwatch","Overwatch"],["pokemon","Pokémon"],["athletes","Athletes"],["anime","Anime"],["hardwords","Hard Words"],["geography","Geography"],["spanish","Spanish"]]},
];
/* ---- what each choice actually MEANS -------------------------------------
   A settings panel of six segmented controls is a quiz about a game you have
   not played yet: "Evil growth" tells a returning player everything and a new
   one nothing at all. Every option now carries one sentence, printed under its
   row and rewritten the instant the choice changes — so tapping through the
   options is how you learn what the game can be, rather than something you do
   once and never touch again. Written for the person about to play, in the
   room's own voice. */
const SETTING_BLURBS = {
  mode:      { bomb:"One word at a time, one bomb, hearts on the line.",
               rush:"Sixty seconds, one honeycomb, the whole room racing at once." },
  rushRounds:{ "1":"One board decides it. Short, loud, done.",
               "3":"Three boards, scores carry across all of them." },
  turnStyle: { passed:"The bomb moves seat to seat — spell it to pass it on.",
               everyone:"The whole room gets the same word. Answers stay sealed until the reveal." },
  growth:    { slow:"Words creep up. Room to breathe, and a long match.",
               normal:"Climbs at the pace of a party. The usual.",
               fast:"Hard, quickly. Two clean rounds and it bites.",
               evil:"Escalates without mercy. Somebody is going to lose a heart to a word they have never seen." },
  startTier: { easy:"Everybody can play from the very first word.",
               medium:"Skips the warm-up and opens on real words.",
               hard:"Opens on words that bite. No easing in.",
               evil:"No mercy from word one. Bring a dictionary." },
  chaos:     { off:"Standard rules, start to finish.",
               on:"Random events mid-match: speed rounds, robot voices, no re-listen." }
};
function settingBlurb(def,settings){
  if(def.key==="hearts"){
    const n=Number(settings.hearts)||3;
    if(n<=1) return "One heart each. One mistake is the whole game.";
    if(n>=5) return `${n} hearts each — a long match with room to be bad at spelling for a while.`;
    return `${n} hearts each. ${n} explosions and you're out.`;
  }
  const map=SETTING_BLURBS[def.key];
  return (map && map[String(settings[def.key])]) || "";
}
/* One opinionated line about the match these settings add up to. It is the
   part of the panel that makes people keep tapping: change a control and the
   room says something back. */
function matchVibe(s){
  if(!s) return "";
  if(s.mode==="rush") return s.rushRounds==="3" ? "A proper tournament. Three boards, one winner." : "One board. Sixty seconds. Go.";
  if(s.startTier==="evil" && s.growth==="evil") return "This is not a party game any more.";
  if(Number(s.hearts)<=1) return "One heart. One mistake. That is the entire match.";
  if(s.growth==="evil") return "It starts kind. It does not stay kind.";
  if(s.chaos==="on") return "Chaos on — the rules will move while you are using them.";
  if(s.turnStyle==="everyone") return "Everybody spells the same word, nobody sees anybody, and it all comes out at once.";
  if(s.startTier==="hard") return "Straight in at the deep end.";
  if(Number(s.hearts)>=5) return "Generous. Nobody is going home early.";
  if(s.growth==="slow") return "A gentle one. Good for a room that is still arriving.";
  return "A good, honest bomb.";
}
/* ---- INTENSITY: six controls, one number ---------------------------------
   "Evil growth, one heart, Hard start" is three facts. It is not a feeling,
   and a room reading three facts still cannot tell whether the last tap made
   the match harder or softer — which is the one thing anybody wants to know
   while they are tapping. The heat meter is every control summed into a single
   0-100 bar that MOVES, in colour, on every change: the fastest possible
   answer to "did that do something?", painted in the sheet AND in the lobby.

   It is deliberately a feel rather than a formula anyone has to trust — the
   weights let the controls that genuinely decide how brutal a match is (how
   many mistakes you get, where the ladder starts, how fast it climbs) dominate
   the ones that only flavour it. */
const HEAT_TIERS=[
  [20,"CHILL","#3ddc97"],[40,"CASUAL","#4cc9f0"],[60,"SPICY","#ffb703"],
  [80,"BRUTAL","#ff7b3d"],[Infinity,"UNHINGED","#ff4d6d"]
];
function matchHeat(s){
  s=s||{};
  // Rush has no hearts and no ladder — its only dial is length, so it sits in
  // a narrow band rather than pretending to span the same scale.
  if(s.mode==="rush") return s.rushRounds==="3" ? 46 : 34;
  let h=6;
  h += ({1:26,2:18,3:10,4:5,5:0})[Number(s.hearts)] ?? 10;
  h += ({easy:0,medium:12,hard:22,evil:32})[s.startTier] ?? 0;
  h += ({slow:0,normal:9,fast:20,evil:30})[s.growth] ?? 0;
  if(s.chaos==="on") h+=10;
  if(s.turnStyle==="everyone") h+=4;
  if(s.category==="hardwords") h+=8;
  return Math.max(0,Math.min(100,h));
}
const heatTier = h => HEAT_TIERS.find(t=>h<t[0]);
/* The chips are the match itself, one fact per pill, and they are built ONCE
   for both the marquee and the sheet — two chip lists painted by two functions
   are two chip lists that drift. Each carries the setting key it came from, so
   the chip that just moved can be lit without re-deriving which one that is. */
function matchChips(s){
  const rush=s.mode==="rush";
  const catOpt=(SETTING_DEFS.find(d=>d.key==="category")?.opts||[]).find(o=>String(o[0])===String(s.category));
  return rush
    ? [["\u{1F41D}","Word Rush","mode"],
       ["⏱️", s.rushRounds==="3" ? "Best of 3" : "Single round","rushRounds"],
       ["\u{1F524}","7 letters, centre required",""],
       ["\u{1F451}","Pangram jackpot",""]]
    : [["\u{1F4A3}", s.turnStyle==="everyone" ? "Everyone Spells" : "Passed Bomb","turnStyle"],
       ["❤️", `${s.hearts} heart${Number(s.hearts)===1?"":"s"}`,"hearts"],
       ["\u{1F3AF}", `starts ${(SETTING_LABELS.startTier||{})[s.startTier]||s.startTier}`,"startTier"],
       ["\u{1F4C8}", `${(SETTING_LABELS.growth||{})[s.growth]||s.growth} growth`,"growth"],
       ...(s.chaos==="on" ? [["\u{1F32A}️","Chaos on","chaos"]] : []),
       ["\u{1F4DA}", catOpt ? `${catOpt[1]} words` : "Normal words","category"]];
}
const chipsHtml = (chips,lit) => chips.map(([ico,txt,key],i)=>
  `<span class="mt-chip${key&&lit&&lit.includes(key)?" lit":""}" style="--ci:${i}" data-k="${key||""}"><i>${ico}</i>${escapeHtml(txt)}</span>`).join("");

/* THE TICKET AND THE MARQUEE: the configured match, in the sheet that builds
   it AND on the lobby page behind it. Rebuilt on every settings change, which
   is exactly when somebody wants to know what they just did — and the reason
   the lobby visibly reacts to a control the tapper may not even have open. */
function paintMatchTicket(settings,lit){
  const s=settings||{}, chips=matchChips(s), h=matchHeat(s), tier=heatTier(h);
  const el=$("matchTicket");
  if(el){
    el.style.setProperty("--heat", h+"%");
    el.style.setProperty("--heatc", tier[2]);
    el.innerHTML =
        `<div class="mt-heat"><span class="mth-cap">INTENSITY</span>`
      + `<span class="mth-track"><i></i></span><span class="mth-tier">${tier[1]}</span></div>`
      + `<div class="mt-chips">${chipsHtml(chips,lit)}</div>`
      + `<div class="mt-vibe">${escapeHtml(matchVibe(s))}</div>`;
  }
  paintMarquee(s,chips,h,tier,lit);
}
/* The lobby's own copy. It is a <button>, so everything inside it is a span;
   the heat bar is set as a custom property rather than redrawn, so the CSS
   transition on it has an old value to travel from and the bar SLIDES to its
   new length instead of teleporting. */
function paintMarquee(s,chips,h,tier,lit){
  const mm=$("openSettingsBtn");
  if(!mm || !mm.classList.contains("match-marquee")) return;
  const rush=s.mode==="rush";
  mm.style.setProperty("--heat", h+"%");
  mm.style.setProperty("--heatc", tier[2]);
  mm.classList.toggle("rush", rush);
  const medal=$("mmMedal"); if(medal) medal.textContent = rush ? "\u{1F41D}" : "\u{1F4A3}";
  const mode=$("mmMode");   if(mode)  mode.textContent  = rush ? "Word Rush" : "Spell Bomb";
  const tierEl=$("mmTier"); if(tierEl) tierEl.textContent = tier[1];
  const cw=$("mmChips");    if(cw)    cw.innerHTML = chipsHtml(chips,lit);
}

/* The settings panel is rebuilt with innerHTML on every room_update, so a
   CHANGE has to be spotted before the repaint or it leaves no trace at all —
   which is how the host used to be able to flip the whole match to Evil and
   nobody else in the room would notice. The previous values are kept here,
   diffed on every render, and every row that actually moved is flashed; a
   non-host is additionally told, in words, what the host just did.

   `null` means "first paint of this room" — nothing is a change yet, or every
   player would be told six things the moment they walked in. */
let lastSettingsSeen=null;
/* Every host control carries a face. Six rows of bold text all weigh the same
   and read as a form; six rows each led by the thing the setting is ABOUT read
   as choices, and the eye can find the one it came for without reading any of
   the others. Same icons as the ticket chips, deliberately — the row you tap
   and the chip it produces are visibly the same object. */
const SETTING_ICONS={mode:"🎮",rushRounds:"⏱️",hearts:"❤️",turnStyle:"🔁",startTier:"🎯",growth:"📈",chaos:"🌪️",category:"📚"};
function announceSettingChange(def,settings){
  const val=settings[def.key];
  const label = def.type==="stepper" ? String(val)
    : ((def.opts||[]).find(o=>String(o[0])===String(val))||[null,String(val)])[1];
  if(!IS_HOST) toast(`⚙️ Host set ${def.label} → ${label}`);
  const GROWTH_LADDER=["slow","normal","fast","evil"], TIER_LADDER=["easy","medium","hard","evil"];
  const ladder = def.key==="growth" ? GROWTH_LADDER : def.key==="startTier" ? TIER_LADDER : null;
  if(ladder && lastSettingsSeen){
    const wasAt=ladder.indexOf(String(lastSettingsSeen[def.key])), nowAt=ladder.indexOf(String(val));
    if(wasAt>=0 && nowAt>=0 && nowAt!==wasAt){ AudioFX.tierChange(nowAt>wasAt); return; }
  }
  AudioFX.play("ui_toggle_on",{vol:.22});
}
/* The lobby reacts to a control the tapper may not even have open. Whoever
   moved it, the marquee behind the sheet flashes, re-deals its chips, and
   swings its bar — so the room sees the match change on the page it is
   already looking at rather than only inside a dialog one person has up. */
function bumpMarquee(intensified){
  const mm=$("openSettingsBtn");
  if(!mm || !mm.classList.contains("match-marquee")) return;
  mm.classList.remove("hit","beckon"); void mm.offsetWidth; mm.classList.add("hit");
  mm.classList.toggle("hotter", intensified===true);
  mm.classList.toggle("cooler", intensified===false);
  setTimeout(()=>mm.classList.remove("hit","hotter","cooler"),900);
}
function renderSettings(settings){
  const mode = (settings && settings.mode) || "bomb";
  const defs = SETTING_DEFS.filter(def=>!def.modes || def.modes.includes(mode));
  /* Which rows actually moved since the last paint. Computed against the
     WHOLE previous settings object, not just the visible rows, so switching
     mode (which changes which rows exist) still reports the mode switch. */
  const changed = lastSettingsSeen
    ? SETTING_DEFS.filter(def=>String(lastSettingsSeen[def.key])!==String(settings[def.key])).map(def=>def.key)
    : [];
  $("settingsPanel").innerHTML = defs.map(def=>{
    let ctrl="";
    if(def.type==="stepper"){
      const n=Number(settings[def.key])||0;
      /* Hearts are the one setting with a natural picture of itself, and "3"
         in a stepper is a number you have to convert into a feeling. The pips
         ARE the feeling: five slots, the lit ones are what you get, and taking
         one away visibly empties a heart rather than decrementing a digit. */
      const pips=`<span class="pips" aria-hidden="true">${
        Array.from({length:def.max},(_,k)=>`<i class="${k<n?"on":""}" style="--pi:${k}">♥</i>`).join("")}</span>`;
      ctrl=`<div class="s-ctrl"><div class="stepper"><button data-k="${def.key}" data-d="-1" aria-label="Fewer ${def.label.toLowerCase()}">−</button><b>${n}</b><button data-k="${def.key}" data-d="1" aria-label="More ${def.label.toLowerCase()}">＋</button></div>${def.key==="hearts"?pips:""}</div>`;
    }
    else ctrl=`<div class="seg" data-k="${def.key}">`+def.opts.map(([v,l])=>`<button data-v="${v}" class="${String(settings[def.key])===String(v)?"on":""}" ${IS_HOST?"":"disabled"}>${l}</button>`).join("")+`</div>`;
    const blurb=settingBlurb(def,settings);
    return `<div class="setting" data-k="${def.key}"><div class="s-text"><label><i class="s-ico" aria-hidden="true">${
      SETTING_ICONS[def.key]||"•"}</i>${def.label}</label>${
      blurb?`<span class="setting-blurb">${escapeHtml(blurb)}</span>`:""}</div>${ctrl}</div>`;
  }).join("") + (mode==="rush"
    ? `<div class="setting static-rule"><label><i class="s-ico" aria-hidden="true">📖</i>How it works</label><span>60s · 7 letters · every word starts with the centre · longer = more · all 7 = PANGRAM</span></div>`
    : `<div class="setting static-rule"><label><i class="s-ico" aria-hidden="true">💥</i>Wrong answer</label><span>Explosion = -1 heart</span></div>`);
  paintMatchTicket(settings, changed);
  // Flash every row that moved, and say what moved. Both are driven off the
  // same diff, so a silent change and an unflashed row are the same bug.
  changed.forEach(key=>{
    const row=$("settingsPanel").querySelector(`.setting[data-k="${key}"]`);
    if(row){
      row.classList.remove("just-changed"); void row.offsetWidth; row.classList.add("just-changed");
      // The chosen option, popped. The row telling you it moved is not the
      // same as the ANSWER telling you it is the one now in force.
      const on=row.querySelector(".seg button.on");
      if(on){ on.classList.remove("pop"); void on.offsetWidth; on.classList.add("pop"); }
    }
  });
  /* A roll of the dice moves five things at once. Announced one by one that is
     five toasts and five overlapping sounds for every non-host in the room —
     so a sweep gets ONE line and one cue, and only a deliberate single change
     gets the per-setting announcement it is actually informative for. */
  if(changed.length>=3){
    if(!IS_HOST) toast("🎲 The host rolled a whole new match");
    AudioFX.play("ui_success",{vol:.26});
  } else changed.forEach(key=>{
    const def=SETTING_DEFS.find(d=>d.key===key);
    if(def) announceSettingChange(def,settings);
  });
  if(changed.length){
    const t=$("matchTicket");
    if(t){ t.classList.remove("bumped"); void t.offsetWidth; t.classList.add("bumped"); }
    // Which way did it move? The marquee flashes hot or cold accordingly, so
    // "harder" and "easier" are different events rather than the same flash.
    const was=lastSettingsSeen?matchHeat(lastSettingsSeen):null, now=matchHeat(settings);
    bumpMarquee(was==null||was===now ? null : now>was);
  }
  lastSettingsSeen={...settings};
  { const note=$("notHostNote");
    if(note) note.textContent = IS_HOST
      ? "Change anything — the whole room sees it the moment you do."
      : "The host sets these. This is what you are about to play."; }
  const roll=$("settingsRoll"); if(roll) roll.hidden=!IS_HOST;
  if(!IS_HOST) return;
  $("settingsPanel").querySelectorAll(".stepper button").forEach(b=>b.addEventListener("click",()=>{
    const def=SETTING_DEFS.find(d=>d.key===b.dataset.k);
    const v=Math.min(def.max,Math.max(def.min,settings[def.key]+ +b.dataset.d));
    // At the end of the ladder the control has nothing left to give — say so
    // with a nudge rather than swallowing the tap and looking broken.
    if(v===settings[def.key]){ AudioFX.play("ui_error",{vol:.16}); pulseClass(b.closest(".stepper"),"at-limit",420); return; }
    settingSpark(b);
    socket.emit("update_settings",{[def.key]:v});
  }));
  $("settingsPanel").querySelectorAll(".seg button").forEach(b=>b.addEventListener("click",()=>{
    const key=b.closest(".seg").dataset.k; let v=b.dataset.v; if(v==="true")v=true; if(v==="false")v=false;
    if(String(v)===String(settings[key])){ AudioFX.play("ui_click",{vol:.14}); pulseClass(b,"pop",300); return; }  // already on it
    settingSpark(b);
    socket.emit("update_settings",{[key]:v});
  }));
}
/* The tap, made physical. The room_update that actually changes the setting is
   a round trip away; this fires on the press itself, so the control answers the
   finger rather than the server. */
function settingSpark(el){
  try{
    const r=el.getBoundingClientRect();
    if(window.FXE && FXE.sparkBurst && !FXE.reduced())
      FXE.sparkBurst(r.left+r.width/2, r.top+r.height/2, 7, "#c9a2ff");
  }catch(e){}
}
/* ---- ROLL A MATCH -------------------------------------------------------
   One tap, a whole match. It is the most-pressed control in the sheet for the
   same reason a slot machine is: it is instant, it is loud, and the intensity
   bar swings somewhere you did not choose — which is exactly the nudge a room
   that always plays 3 hearts / Normal / Normal needs to discover the rest of
   the panel. It only ever emits values from the shared schema, so the server's
   validator has nothing to reject. */
function rollMatch(){
  if(!IS_HOST) return;
  const pick=a=>a[Math.floor(Math.random()*a.length)];
  const E=SBSettings.ENUM_VALUES;
  // The mode is NOT rolled: which game you are playing is a decision the room
  // made out loud, and having the dice change it is a prank, not a feature.
  const rush = (lastSettingsSeen&&lastSettingsSeen.mode)==="rush";
  const patch = rush
    ? {rushRounds:pick(E.rushRounds)}
    : {hearts: SBSettings.HEARTS_MIN + Math.floor(Math.random()*(SBSettings.HEARTS_MAX-SBSettings.HEARTS_MIN+1)),
       turnStyle:pick(E.turnStyle), startTier:pick(E.startTier),
       growth:pick(E.growth), chaos:pick(E.chaos)};
  AudioFX.play("ui_dropdown_open",{vol:.3})||AudioFX.play("ui_click",{vol:.3});
  const btn=$("settingsRoll");
  if(btn){ btn.classList.remove("rolling"); void btn.offsetWidth; btn.classList.add("rolling");
    setTimeout(()=>btn.classList.remove("rolling"),620); }
  socket.emit("update_settings",patch);
}

/* ---- THE MATCH SETTINGS SHEET ----
   The host controls are no longer a permanent second column in the lobby;
   they are a sheet, summoned by one button, over a lobby that fits the window
   without scrolling. Nothing about the controls themselves changed — the sheet
   is only a container, and renderSettings keeps painting into #settingsPanel
   on every room_update whether it is open or shut, so opening it is always
   instant and always current.

   It is deliberately open to EVERYONE. A non-host cannot move anything (the
   rows render disabled), but "what are we actually playing?" is a question the
   whole room has, and the ticket at the top of this sheet is the answer. */
const SettingsSheet=(()=>{
  const sheet=()=>$("settingsSheet");
  let lastFocus=null;
  function open(){
    const s=sheet(); if(!s||!s.hidden) return;
    lastFocus=document.activeElement;
    s.hidden=false;
    document.body.classList.add("settings-open");
    AudioFX.play("ui_page_open",{vol:.24})||AudioFX.whoosh();
    // The marquee spends the whole lobby asking to be opened (see .beckon in
    // style.css). It has been. It can stop now — for this room.
    $("openSettingsBtn")?.classList.remove("beckon");
    $("settingsCard").focus();
    /* The card itself comes and goes in motion-menus.css. The rows deal
       themselves in behind it: the sheet is already readable, and it is the
       difference between a dialog appearing and a panel being handed to you. */
    if(window.FXE && FXE.arrive) FXE.arrive("#settingsPanel .setting",{y:10,delay:60,each:24});
  }
  function close(){
    const s=sheet(); if(!s||s.hidden) return;
    s.hidden=true;
    document.body.classList.remove("settings-open");
    AudioFX.play("ui_click_lo",{vol:.16});
    // Focus goes back to the control that opened it, or the sheet leaves the
    // keyboard stranded on a hidden dialog.
    try{ (lastFocus&&lastFocus.isConnected ? lastFocus : $("openSettingsBtn"))?.focus(); }catch(e){}
  }
  $("openSettingsBtn")?.addEventListener("click",()=>{ AudioFX.ensure(); open(); });
  $("settingsClose")?.addEventListener("click",close);
  $("settingsDone")?.addEventListener("click",()=>{ AudioFX.play("ui_success",{vol:.2}); close(); });
  $("settingsRoll")?.addEventListener("click",()=>{ AudioFX.ensure(); rollMatch(); });
  $("settingsVeil")?.addEventListener("click",close);
  document.addEventListener("keydown",e=>{
    if(e.key==="Escape" && !sheet()?.hidden){ e.preventDefault(); close(); }
  });
  return { open, close, isOpen:()=>!sheet()?.hidden };
})();

/* Pressing start is the biggest moment in the lobby and it used to produce
   nothing at all on the pressing device until the game screen replaced it —
   about a second of a button that looked like it had not registered, which is
   a second in which people press it again. The room lights up, the button
   commits, and the class clears itself whether the match starts or the server
   refuses (a bot left, somebody dropped to one player) so it can never strand
   the control in a launching state. */
$("startBtn").addEventListener("click",e=>{
  const btn=e.currentTarget;
  if(btn.disabled) return;
  socket.emit("start_game");
  AudioFX.play("countdown_start",{vol:.35}) || AudioFX.play("ui_success",{vol:.3});
  btn.classList.add("launching");
  document.getElementById("screen-lobby")?.classList.add("launching");
  clearTimeout($("startBtn")._launchT);
  $("startBtn")._launchT=setTimeout(()=>{
    btn.classList.remove("launching");
    document.getElementById("screen-lobby")?.classList.remove("launching");
  },1600);
});

/* Bot controls: host-only, hidden mid-game and once the room is full (8). Each
   button is difficulty-colored so the choice reads at a glance. */
function renderBotBar(state){
  const bar=$("botBar"); if(!bar) return;
  const show = IS_HOST && !IS_SPECTATOR && !state.running && state.players.length<8;
  bar.style.display = show ? "" : "none";
  const full = state.players.length>=8;
  bar.querySelectorAll("[data-bot]").forEach(b=>{ b.disabled=full; });
  const hint=$("botFullHint"); if(hint) hint.style.display = full ? "" : "none";
}
$("botBar")?.addEventListener("click",e=>{
  const b=e.target.closest("[data-bot]"); if(!b || !IS_HOST) return;
  socket.emit("add_bot",{level:b.dataset.bot});
});

let lastPlayersForCards=[];
/* ---- round timer: compact server-synced elapsed clock for THIS round ----
   The server stamps every room_update with its authoritative roundElapsedMs
   (0 before the first round, live while running, frozen once the round
   ends) plus roundRunning. The client stores {elapsedMs, atLocalMs, running}
   and ticks locally between broadcasts ONLY while running — a frozen round
   just displays its last elapsedMs, it never keeps counting on its own.
   Every broadcast (including the one after a reconnect, explosion, turn
   change, or bomb pass) resyncs the baseline, so nothing but a genuinely new
   round (start_game) ever resets it back to 00:00. */
let roundTimerBase=null, roundTimerIv=null;
function syncRoundTimer(elapsedMs, running){
  if(!Number.isFinite(elapsedMs)) return;
  roundTimerBase={elapsedMs, atLocalMs:Date.now(), running:!!running};
  if(running){ if(!roundTimerIv) roundTimerIv=setInterval(renderRoundTimer,1000); }
  else if(roundTimerIv){ clearInterval(roundTimerIv); roundTimerIv=null; }
  renderRoundTimer();
}
function clearRoundTimer(){ roundTimerBase=null; if(roundTimerIv){ clearInterval(roundTimerIv); roundTimerIv=null; } renderRoundTimer(); }
function renderRoundTimer(){
  const pill=$("roundTimerPill"), val=$("roundTimerVal"); if(!pill||!val) return;
  const show = !!ROOM && !!roundTimerBase && (CURRENT_SCREEN==="lobby"||CURRENT_SCREEN==="game");
  pill.style.display = show ? "" : "none";
  if(show){
    const elapsed = roundTimerBase.running
      ? SBAudioCore.roundTimerElapsed(roundTimerBase, Date.now())
      : roundTimerBase.elapsedMs;
    val.textContent = SBAudioCore.formatElapsed(elapsed);
  }
}
socket.on("room_update", state=>{
  // After an explicit leave (Daily), a broadcast can still be in flight — if we're
  // no longer in the player or spectator list, this update isn't for us anymore.
  // Spectators are NEVER in state.players, so IS_SPECTATOR must bypass this guard,
  // otherwise a watcher's very first update gets dropped and the game never renders.
  if(!ROOM && ME && !IS_SPECTATOR && state && Array.isArray(state.players) && !state.players.some(p=>p.id===ME)) return;
  const prev=ROOM;
  // A brand-new game starting (lobby → running) means the very next turn_start
  // is genuinely round 1 of a new game, even in the rare case where the PREVIOUS
  // game also ended while still on round 1 (a 2-player game can end on round 1) —
  // comparing round numbers alone would miss that. Force the "new round" fanfare
  // for that first turn by forgetting whatever round we last saw.
  // The seats are dealt afresh too. The cards were first built behind the lobby,
  // so their entrance (a prize people equip) had already played to nobody.
  if(prev && !prev.running && state.running){ lastKnownRound=null; lastHolderId=null; $("playerCards").replaceChildren(); }
  // The holder changes here, a moment before turn_start says so. Hold their
  // card back now, or it lights for a frame before the bomb has even left.
  if(prev && prev.running && state.running && lastHolderId && state.holder && state.holder!==lastHolderId
     && !(state.settings && state.settings.turnStyle==="everyone")) beginHandoff(state.holder);
  ROOM=state; IS_HOST = state.hostId===ME; document.body.classList.toggle("streamer-mode",!!(state.settings&&state.settings.streamerMode));
  try{ updateDiscordStatus(state); }catch(e){}
  // Screen sync FIRST so a spectator (or anyone) joining a running game can't get
  // stranded on the lobby screen if anything below hiccups.
  {
    const active=document.querySelector(".screen.active");
    // Word Rush is its own screen (public/js/word-rush.js paints it) — the
    // arena, the bomb and the turn zone have nothing to say about a mode with
    // no turns in it. Everything else about a running room is identical.
    const live = liveScreenName(state);
    /* THE PULL (see THE MATCH LOCK, top of file).

       A running match belongs on one screen and everybody in it belongs on
       that screen together. For a SEATED player this is total: wherever they
       are — the shop, their profile, the leaderboard, the wrong board for the
       mode — a running room drags them onto it, which is the other half of the
       lock. There is nowhere else for them to be, so there is no such thing as
       yanking them away from something.

       A SPECTATOR is not locked, so the pull for them stays what it always
       was: off the waiting room and onto the board when the round begins, and
       nothing after that. Pulling a watcher out of the shop on every broadcast
       would be a tug of war they cannot win. */
    if(state.running && active){
      const onLive = active.id==="screen-"+live;
      const waiting = active.id==="screen-lobby" || active.id==="screen-home";
      if(!onLive && (!IS_SPECTATOR || waiting)){
        /* Being teleported out of the shop with no explanation reads as a bug,
           so the pull says what it was. Not from the lobby or the home screen:
           that is where every round has always started from, and narrating it
           would be narrating the game beginning. */
        if(!waiting) toast(prev && prev.running ? "💣 Back to the match — the round is still live." : "💣 The round started — you're in.");
        showScreen(live);
      }
    }
  }
  soundDiff(prev,state);
  paintLobby(state);
  applyHolderCosmetics(state);
  syncRoundTimer(state.roundElapsedMs, state.roundRunning);
  syncMatchLockUi();
  updateReturnChip();
  updateMusic();
  lastPlayersForCards=state.players;
  renderPlayers(state);
  updateHUD(state);
  paintTypeMeter();   // the server's own WPM/accuracy figures ride on this payload
});

/* ---- the lobby panels ------------------------------------------------------
   Everything in here lives inside #screen-lobby, and room_update arrives
   several times a second for the whole length of a match. Painting it
   unconditionally meant that during every live game the client was rebuilding
   the player list (a full innerHTML parse, with an inline avatar SVG per
   player), the host settings panel (innerHTML plus a fresh click listener on
   every button) and the spectator row — many times a second, into a screen
   that is display:none.

   So it paints when the lobby is the screen you're looking at, and otherwise
   marks itself dirty and paints once on the way in. The state it draws from is
   ROOM, which is always current, so a deferred paint can never show stale
   values. Nothing here is read while hidden: the kick handler is delegated on
   #lobbyList itself and survives any number of re-renders. */
let lobbyDirty=false;
/* Eight seats to a room — the server's own cap (see add_bot / join_room). The
   lobby draws all eight as a meter, because "3 of 8" is a room with space in
   it and "3" is just a number. */
const ROOM_MAX_SEATS=8;
const EMPTY_SEATS_SHOWN=3;   // enough to say "there is room" without a wall of nothing

/* The one line that answers "so what is this room waiting for?". It is the
   difference between a lobby that looks broken and a lobby that is visibly
   holding a door open for somebody. */
function lobbyStateText(state){
  const n=state.players.length;
  if(state.running) return IS_SPECTATOR
    ? "👀 A game is running — you are in for the next one."
    : "🎮 The game is live.";
  if(n<2) return IS_HOST
    ? "Send the code, or add a bot — a match needs two spellers."
    : "Waiting for one more speller…";
  if(n>=ROOM_MAX_SEATS) return "🔥 Room full — eight spellers, one bomb.";
  return IS_HOST ? `Ready when you are — ${n} spellers in.` : `${n} in. Waiting for the host to start…`;
}
/* What the start bar is waiting on, said out loud. The host gets the next
   action; everyone else gets to stop wondering whether their screen is the
   broken one. */
function startNoteText(state){
  if(state.running) return "";
  if(IS_SPECTATOR) return "👀 You are watching — you will be seated for the next game.";
  if(!IS_HOST) return "Only the host can start the match. Stretch your fingers.";
  if(state.players.length<2) return "Two spellers minimum — a bot counts.";
  return (state.settings && state.settings.mode==="rush")
    ? "Three… two… one… and the honeycomb is live."
    : "First word lands about a second after you press it.";
}
/* The seat meter and the state line, painted in one pass so the number, the
   pips and the sentence can never disagree about how full the room is. */
function paintLobbyPulse(state){
  const n=state.players.length;
  const seatN=$("lobbySeatN");
  if(seatN && seatN.textContent!==String(n)){ seatN.textContent=String(n); if(window.FXE) FXE.pulse(seatN); }
  const track=$("lobbySeatTrack");
  if(track){
    if(track.children.length!==ROOM_MAX_SEATS){
      track.innerHTML=Array.from({length:ROOM_MAX_SEATS},(_,i)=>`<i class="lp-pip" style="--i:${i}"></i>`).join("");
    }
    Array.from(track.children).forEach((pip,i)=>pip.classList.toggle("on", i<n));
  }
  const line=$("lobbyStateLine");
  if(line){
    const txt=lobbyStateText(state);
    if(line.textContent!==txt){ line.textContent=txt; line.classList.remove("shift"); void line.offsetWidth; line.classList.add("shift"); }
  }
  const pulse=$("lobbyPulse");
  if(pulse){ pulse.classList.toggle("full", n>=ROOM_MAX_SEATS); pulse.classList.toggle("ready", !state.running && n>=2); }
}
function paintLobby(state=ROOM){
  if(!state) return;
  if(CURRENT_SCREEN!=="lobby"){ lobbyDirty=true; return; }
  lobbyDirty=false;
  setRoomCode(state.code);
  const hostView = IS_HOST && !IS_SPECTATOR;
  $("startBtn").style.display = hostView ? "" : "none";
  const canStart = state.players.length>=2;
  $("startBtn").disabled = hostView && !canStart;
  $("startBtn").textContent = canStart ? "🚀 Start game" : "➕ Add a bot to start";
  // The button lights up the moment the room is actually startable — the state
  // change everybody is waiting for should be readable from across a sofa.
  $("startBtn").classList.toggle("armed", hostView && canStart && !state.running);
  { const note=$("startNote"); if(note) note.textContent=startNoteText(state); }
  renderBotBar(state);
  paintLobbyPulse(state);
  $("lobbyList").innerHTML = state.players.map(p=>`
    <div class="lobby-item ${p.connected===false?"dc":""} ${p.bot?"is-bot "+(p.botLevel||""):""} ${lobbyEntranceClass(p)}">${AV.avatarMarkup({avatarId:p.avatar, className:"lobby-avatar", frameClass:frameClass(p.frame), style:"border-color:"+p.color, decorative:true})}<span class="lobby-name">${prizeNameHtml(p,{name:p.name})}</span>${prizeTitleHtml(p)}
      ${p.bot?`<span class="bot-tag ${p.botLevel||""}">${p.twitch?"📺 LIVE CHAT":(p.botLevel||"bot").toUpperCase()+" BOT"}</span>`:""}
      ${p.id===state.hostId?'<span class="pill" style="background:#3a2c5e;color:var(--fuse)">HOST</span>':""}
      ${p.id===ME?'<span class="pill" style="background:#3a2c5e;color:var(--sky)">YOU</span>':""}
      ${p.connected===false?'<span class="dc-tag">📵 reconnecting…</span>':""}
      ${IS_HOST && p.id!==ME ? `<button type="button" class="kick-x" data-kick="${p.id}" title="Remove ${escapeHtml(p.name)} from the room" aria-label="Remove ${escapeHtml(p.name)} from the room">✕</button>`:""}</div>`).join("");
  /* THE OPEN SEATS. A two-player lobby used to be two rows and a lot of
     nothing, which reads as "this is all there is". Drawing the places that
     are still set — breathing, waiting, labelled — turns the same room into a
     table with room at it, and makes every arrival land in a slot the eye was
     already resting on. Gone once the game is running: mid-match there is no
     seat to take. */
  const openSeats = state.running ? 0 : Math.max(0, Math.min(EMPTY_SEATS_SHOWN, ROOM_MAX_SEATS-state.players.length));
  if(openSeats){
    $("lobbyList").insertAdjacentHTML("beforeend", Array.from({length:openSeats},(_,i)=>
      `<div class="lobby-item empty-seat" style="--i:${i}" aria-hidden="true"><span class="es-ring"></span><span class="es-label">${
        i===0 ? "open seat — send the code" : "open seat"}</span></div>`).join(""));
  }
  // pop the list only when someone actually joined/left — not on every state tick
  if(window.FXE && window._lobbyN!==state.players.length){
    /* THE ENTRANCE MUST NOT SUMMON A SCROLLBAR.
       gridReveal starts every seat 8px lower than it lands, so for the third
       of a second the arrival is in flight the roster is 8px taller than the
       box holding it — and an `overflow-y:auto` box answers that by throwing a
       scrollbar up, reflowing every row sideways to make a lane for it, and
       then taking it away again the moment the tween settles. The seats never
       actually needed to scroll; the animation of them arriving did. So the
       box is clipped for exactly as long as the arrival is in the air. (The
       lane itself is reserved permanently in CSS — see .lobby-seats — so the
       rows do not jump sideways on the open when the box genuinely does
       overflow.) */
    const seats=document.querySelector("#screen-lobby .lobby-seats");
    if(seats){
      seats.classList.add("is-settling");
      clearTimeout(paintLobby._settleT);
      paintLobby._settleT=setTimeout(()=>seats.classList.remove("is-settling"), 700);
    }
    FXE.gridReveal("#lobbyList .lobby-item", 8);
  }
  window._lobbyN=state.players.length;
  renderSettings(state.settings);
  /* The mode tag is the only place the lobby still names the game — the rules
     chips that used to explain it are gone. It stays reactive, so tapping Game
     mode in the settings sheet still visibly changes the room behind it. */
  { const rush = !!(state.settings && state.settings.mode==="rush");
    const tag=$("lobbyModeTag");
    if(tag){ tag.textContent = rush ? "🐝 Word Rush" : "💣 Spell Bomb"; tag.classList.toggle("rush",rush); }
    if(window._lobbyRush!==rush){
      window._lobbyRush=rush;
      if(window.FXE) FXE.pulse(tag);
    }
    /* One marquee, two jobs: the host opens the controls, everybody else opens
       the same sheet to read what the host has set. Saying which it is up
       front stops a non-host tapping it expecting to change something — and
       only the CTA changes, because the match it is displaying is the same
       match either way. */
    const canEdit = IS_HOST && !IS_SPECTATOR;
    const cta=$("mmCta");
    if(cta) cta.textContent = canEdit ? "TUNE" : "VIEW";
    const sb=$("openSettingsBtn");
    if(sb){
      sb.classList.toggle("readonly", !canEdit);
      sb.setAttribute("aria-label", canEdit
        ? "Match settings — open to change the match"
        : "Match setup — open to see what the host has set");
    }
  }
  updateSpectatorUI(state);
}


/* The lobby list is rebuilt with innerHTML on every paint (see paintLobby), so
   an entrance class written into that markup unconditionally would re-play the
   animation for everybody in the room every time the list is redrawn. It is
   gated on a set of ids we have already drawn: an entrance plays exactly once,
   when the player genuinely arrives, which is the only thing an entrance
   means. The set is cleared when the room is left (see resetLobbyEntrances) so
   re-joining plays it again — and a player who joined while you were in-game
   gets theirs on the paint that first draws them, which is the first time you
   could have seen it anyway. */
const lobbySeen=new Set();
function resetLobbyEntrances(){
  lobbySeen.clear();
  // A new room's settings are not a CHANGE to the last room's — without this,
  // walking into a lobby configured differently from the one just left
  // announced every difference as something the host had just done.
  lastSettingsSeen=null;
  // A new room gets the invitation again: the marquee resumes asking to be
  // opened until somebody in THIS room opens it.
  $("openSettingsBtn")?.classList.add("beckon");
  window._lobbyRush=undefined;
  lastPaintedCode=null;      // and its code gets dealt out again, because it is new
}
function lobbyEntranceClass(p){
  if(lobbySeen.has(p.id)) return "";
  lobbySeen.add(p.id);
  if(matchMedia("(prefers-reduced-motion: reduce)").matches) return "";
  const art=prizeArtOf("entrance",p.entrance);
  return art && ENTRANCE_ANIMS.includes(art.anim) ? "pz-enter-"+art.anim : "";
}

/* Host kick: one delegated listener survives every lobbyList re-render */
$("lobbyList").addEventListener("click",e=>{
  const b=e.target.closest("[data-kick]"); if(!b || !IS_HOST) return;
  AudioFX.play("ui_click",{vol:.3});
  socket.emit("kick_player",{id:b.dataset.kick});
});
socket.on("kicked",()=>{
  ROOM=null; IS_SPECTATOR=false; IS_HOST=false; myTurn=false; isEveryoneTurn=false; typingOpen=false;
  currentHolderId=null; deadline=null; turnTimerActive=false; lastKnownRound=null;
  resetLobbyEntrances();   // a fresh room is a fresh arrival for everybody in it
  TickEngine.stop();
  stopEsTimer();           // no room, no round, no countdown still drawing
  clearRoundTimer();
  document.body.classList.remove("spectating");
  sessionStorage.removeItem("spellbomb_room");
  stopLobbyCountdown();
  clearTurnVisuals();
  history.replaceState(null,"",location.pathname); // drop ?room= so a refresh won't rejoin
  showScreen("home");
  toast("You were removed from the room by the host.");
});
/* Spectator → player: the server seats waiting spectators when the game ends */
socket.on("promoted",()=>{
  IS_SPECTATOR=false;
  document.body.classList.remove("spectating");
  const note=$("spectatorNote"); if(note) note.classList.remove("show");
  toast("🎟️ You're in! You'll play in the next game.");
});

function updateSpectatorUI(state){
  const note=$("spectatorNote"); if(note) note.classList.toggle("show",!!IS_SPECTATOR);
  // A non-host who returned to the lobby right after a game (their "back to
  // lobby (just me)" click doesn't itself restart anything — only the host's
  // Play Again does) would otherwise see a static-looking lobby with no
  // indication the game is technically still live until the host acts.
  const waiting=$("waitingHostNote");
  if(waiting) waiting.classList.toggle("show", !!(state.running && !IS_HOST && !IS_SPECTATOR));
  const watchers=(state.spectators||[]).map(s=>escapeHtml(s.name)).join(", ");
  const list=$("lobbyList");
  if(list && state.spectatorCount){
    const existing=$("spectatorLobbyRow"); if(existing) existing.remove();
    const row=document.createElement("div"); row.className="lobby-item watchers-row"; row.id="spectatorLobbyRow";
    row.innerHTML=`<span class="dot" style="background:#4cc9f0"></span>👀 ${state.spectatorCount} watching ${watchers?`<span class="hint" style="margin:0">${watchers}</span>`:""}`;
    // People before places: the watchers belong with the roster, above the
    // seats nobody is in yet, or the list reads as "3 players, 3 empty chairs,
    // and then some more people".
    const firstEmpty=list.querySelector(".empty-seat");
    if(firstEmpty) list.insertBefore(row,firstEmpty); else list.appendChild(row);
  }
}
function updateStreamBanner(state=ROOM){
  if(!state) return;
  const banner=$("streamBanner"), holder=$("streamHolder"), meta=$("streamMeta"), watching=$("streamWatching");
  if(!banner||!holder||!meta||!watching) return;
  const hp=state.players.find(p=>p.id===state.holder);
  holder.textContent = hp ? `💣 ${hp.name} has the bomb` : (state.running ? "bomb is choosing…" : "waiting for start");
  meta.textContent = `Round ${state.round} · ${state.tier}`;
  watching.textContent = `👀 ${state.spectatorCount||0} watching`;
  const showStreamBanner = !!(state.settings&&state.settings.streamerMode) || !!IS_SPECTATOR;
  banner.classList.toggle("show",showStreamBanner);
}
function showClipCard({type="wrong",name="Player",guess="",word="",roast="",msLeft=null,meaning=null}={}){
  const card=$("clipCard"); if(!card) return;
  const isClutch=type==="clutch";
  // "spectating" = joined after the game started; myAliveInRoom() false while
  // ROOM exists = a ghost, eliminated earlier THIS match and now just
  // watching. Both are the same "not racing the clock right now" situation.
  const watching = document.body.classList.contains("spectating") || !myAliveInRoom();
  const fullMoment = document.body.classList.contains("streamer-mode") || watching;
  const compact = !fullMoment;
  const title = isClutch ? "CLUTCH PASS" : (type==="timeout" ? "TIME OUT" : (compact ? "BOOM!" : "SPELLING CRIME"));
  const kicker = isClutch ? "stream moment" : "explosion reveal";
  const safeName=escapeHtml(name), safeGuess=escapeHtml(guess||""), safeWord=escapeHtml(word||""), safeRoast=escapeHtml(roast||"");
  card.className="clip-card show "+(isClutch?"clutch ":"")+(compact?"compact":"");
  // The definition only shows on the FULL card (streamer mode, a true
  // spectator, or a ghost eliminated earlier this match) — the compact card
  // still-racing players see is timed for pace, not reading; a meaning line
  // would fight that.
  const meaningHtml = (!compact && !isClutch && meaning) ? `<div class="clip-meaning">${escapeHtml(meaning)}</div>` : "";
  card.innerHTML = isClutch
    ? `<div class="clip-kicker">${kicker}</div><div class="clip-title">${title}</div><div class="clip-player">${safeName} passed with ${msLeft!=null?(msLeft/1000).toFixed(1):"<1"}s left</div><div class="clip-sub">${compact?"clutch save":"Screenshot-worthy save"}</div>`
    : `<div class="clip-kicker">${kicker}</div><div class="clip-title">${title}</div><div class="clip-player">${safeName} exploded</div><div class="clip-words"><div class="clip-word bad"><b>${type==="timeout"?"typed":"wrote"}</b><span>${safeGuess}</span></div><div class="clip-word good"><b>correct</b><span>${safeWord}</span></div></div>${meaningHtml}<div class="clip-roast">${safeRoast}</div><div class="clip-sub">-1 heart</div>`;
  // Includes the .74s the reveal waits for the bang (motion-match.css). The
  // compact one has to be gone before the next throw, 2.6s after the boom.
  const duration = compact ? (isClutch ? 1720 : 2470) : (meaningHtml ? 4900 : 4100);
  clearTimeout(showClipCard._h); showClipCard._h=setTimeout(()=>{ card.className="clip-card"; card.innerHTML=""; },duration);
}

/* ---- feed ---- */
const FEED_BADGES={good:"PASS",bad:"BOOM",boom:"BOOM",ghost:"GHOST","":"PLAY"};
function feedBadgeFor(text,cls){
  // Refine the generic buckets so the badge parses at a glance:
  // server sends cls ∈ good/bad/boom/ghost/"" — split "bad" into MISS vs BOOM by content.
  if(cls==="good") return /clutch/i.test(text)?"CLUTCH":"PASS";
  if(cls==="boom") return "BOOM";
  if(cls==="bad") return /💥|boom|explod|out of time|misspell/i.test(text)?"BOOM":"MISS";
  if(cls==="ghost") return "GHOST";
  if(/joined|welcome/i.test(text)) return "JOIN";
  if(/left|disconnect/i.test(text)) return "LEFT";
  if(/round/i.test(text)) return "ROUND";
  return "PLAY";
}
/* How far back the log remembers. The scrollback IS the feature — the box only
   ever shows a few lines, so anything beyond this is what the player scrolls to
   when they missed the moment everyone else is talking about. */
const FEED_MAX=20;
function feed(text,cls){
  const d=document.createElement("div"); d.className="msg "+(cls||"");
  const b=document.createElement("span"); b.className="feed-badge fb-"+(cls||"info"); b.textContent=feedBadgeFor(text,cls);
  const t=document.createElement("span"); t.className="msg-text"; t.textContent=text;
  d.append(b,t);
  const f=$("feed"), shell=$("feedShell"); if(!f) return;
  /* Newest first, at the top (see .feed in style.css). Two behaviours fall out
     of that, and both matter once there are twenty moments to walk back:
       · following  → stay stuck to the newest line, which is scrollTop 0.
       · reading back → do not move them. The arriving moment is inserted ABOVE
         everything they are looking at, so their line would slide down by
         exactly its height unless that height is added back to the scroll. */
  const following = f.scrollTop <= 4;
  const before = f.scrollHeight;
  f.prepend(d);
  while(f.children.length>FEED_MAX) f.removeChild(f.lastChild);   // the oldest, below the fold
  if(following) f.scrollTop = 0;
  else f.scrollTop += Math.max(0, f.scrollHeight - before);
  setFeedCount();
  if(shell){ shell.classList.add("has-new"); clearTimeout(feed._h); feed._h=setTimeout(()=>shell.classList.remove("has-new"),900); }
}
socket.on("feed", ({text,cls})=>feed(text,cls));
$("feedToggle")?.addEventListener("click",()=>{
  const shell=$("feedShell"); if(!shell) return;
  const open=shell.classList.toggle("open");
  shell.classList.toggle("collapsed",!open && window.innerWidth>760);
  $("feedToggle").setAttribute("aria-expanded",open?"true":"false");
  // Opening reveals the scrollback, and it should open ON the newest moment —
  // the one that made them look — not on whatever was oldest in memory.
  if(open){ const f=$("feed"); if(f) f.scrollTop=0; }
});

/* ---- player cards ----
   Keyed patch, not innerHTML rebuild. state.players arrives on EVERY
   room_update — including after every single correct answer, since the
   holder changes on each pass. Rebuilding all cards from scratch on that
   cadence used to destroy and recreate every card's DOM node several times
   a minute: it snapped any in-flight CSS transition, and made a routine
   pass look like the whole roster had reloaded. Now an existing player's
   card keeps its DOM identity (same element, found by id) for the life of
   the game — only the bits that actually changed get touched, and class
   toggles like ".current" animate smoothly via the existing CSS transition
   instead of popping in on a brand-new node. */
function buildPlayerCard(p){
  const card=document.createElement("div");
  card.id="pc-"+p.id;
  card.className="pcard";
  card.dataset.playerId=p.id;
  card.innerHTML=
    // Equipped card background — painted behind everything else, same
    // .pcbg-* helper as the profile view (see applyCardBackground). Falls
    // back to the card's normal look when nothing is equipped.
    `<div class="pc-bg" data-role="bg" aria-hidden="true"></div>`+
    `<div class="pc-glow" aria-hidden="true"></div>`+   // the holder's light (motion-match.css)
    `<div class="avatar" data-role="avatar"></div>`+
    `<div class="nm" data-role="name"></div>`+
    // The BOT badge gets its OWN row, for the same reason the title does. It
    // used to ride inside .nm — a single ellipsised, nowrap row about 100px
    // wide — so on any bot whose name was longer than ~7 characters the badge
    // was chopped in half ("BO") or lost entirely, and it ate the name's space
    // on the way out. On its own line it is always fully legible and the name
    // gets the whole row back.
    `<div class="pc-bot" data-role="bot"></div>`+
    // The earned title sits between the name and the hearts, its own line, so
    // it never competes with the name for the card's one ellipsised row.
    `<div class="pc-title" data-role="title"></div>`+
    `<div class="hearts" data-role="hearts"></div>`+
    // This player's typing speed for THIS match, in the corner of their own
    // card. Absolutely positioned (see .pc-wpm) so it costs the card no
    // layout, and empty — therefore invisible — until the server has actually
    // measured one, which is what stops it being a row of zeroes at kickoff.
    `<div class="pc-wpm" data-role="wpm" aria-hidden="true"></div>`+
    // Everyone Spells only: "this player's answer is in". A real element rather
    // than a ::after, because .pcard's pseudo-elements are deliberately blanked
    // out globally (see .pcard::before,.pcard::after in style.css). Empty and
    // invisible until the .locked-in class turns it on.
    `<div class="pc-lock" aria-hidden="true">✅</div>`+
    // Static "YOU" marker under the local player's own card — replaces the
    // removed Current Holder panel as the only who-am-I anchor in the arena.
    (p.id===ME ? `<div class="pc-you" aria-hidden="true">YOU</div>` : "");
  return card;
}
function patchPlayerCard(card,p,holder){
  card.classList.toggle("current", p.id===holder && p.alive);
  card.classList.toggle("dead", !p.alive);
  card.classList.toggle("ghost", !!p.ghost);
  card.classList.toggle("dc", p.connected===false);
  card.classList.toggle("is-bot", !!p.bot);
  ["easy","medium","hard"].forEach(lv=>card.classList.toggle(lv, !!p.bot && p.botLevel===lv));

  applyCardBackground(card.querySelector('[data-role="bg"]'), p.background);

  const avatar=card.querySelector('[data-role="avatar"]');
  if(avatar){
    // Patched in place rather than rebuilt: this runs on every server tick,
    // several times a second during a live round, and updateAvatarEl only
    // touches the <use href> and the class list when they actually changed.
    AV.updateAvatarEl(avatar,{ avatarId:p.avatar, ghost:!!p.ghost, decorative:true,
      className:"avatar", frameClass:frameClass(p.frame) });
    avatar.style.setProperty("--avatar-color",p.color);
  }
  const nm=card.querySelector('[data-role="name"]');
  if(nm){
    // The name block carries the badge with it, so both
    // are one diffed string — the card still only touches the DOM when the
    // rendered result actually changed, on a payload that arrives several
    // times a second.
    const wantName=prizeNameHtml(p,{name:p.name});
    if(nm.dataset.val!==wantName){ nm.innerHTML=wantName; nm.dataset.val=wantName; }
  }
  const botTag=card.querySelector('[data-role="bot"]');
  if(botTag){
    const wantBot=p.bot?`<span class="bot-tag ${p.botLevel||""}">${p.twitch?"📺 LIVE CHAT":(p.botLevel||"bot").toUpperCase()+" BOT"}</span>`:"";
    if(botTag.dataset.val!==wantBot){ botTag.innerHTML=wantBot; botTag.dataset.val=wantBot; }
  }
  const ttl=card.querySelector('[data-role="title"]');
  if(ttl){
    const wantTitle=prizeTitleHtml(p);
    if(ttl.dataset.val!==wantTitle){ ttl.innerHTML=wantTitle; ttl.dataset.val=wantTitle; }
  }
  const speed=card.querySelector('[data-role="wpm"]');
  if(speed){
    const wantSpeed = p.wpm==null ? "" : `${p.wpm}`;
    if(speed.dataset.val!==wantSpeed){
      speed.dataset.val=wantSpeed;
      speed.textContent=wantSpeed;
      speed.classList.toggle("has", !!wantSpeed);
    }
  }
  const hearts=card.querySelector('[data-role="hearts"]');
  if(hearts){
    const wantHearts=p.alive?"❤️".repeat(p.hearts):"💀";
    if(hearts.dataset.val!==wantHearts){
      hearts.textContent=wantHearts; hearts.dataset.val=wantHearts;
      hearts.setAttribute("aria-label", p.alive ? `${p.hearts} hearts` : "eliminated");
    }
  }
}
function renderPlayers(state){
  const holder=state.holder, container=$("playerCards");
  const seen=new Set();
  let dealt=0;
  state.players.forEach(p=>{
    seen.add("pc-"+p.id);
    let card=document.getElementById("pc-"+p.id);
    const isNewCard=!card;
    if(isNewCard){ card=buildPlayerCard(p); container.appendChild(card); }
    patchPlayerCard(card,p,holder);
    // A brand-new card (a player actually joining) gets the same energetic
    // pop used for a bomb catch — routine updates to an EXISTING card never
    // touch this, so nobody's card "re-enters" just because their hearts changed.
    // An equipped ENTRANCE prize replaces that pop with its own arrival; this
    // is the only moment in a match it ever plays, which is the whole point of
    // an entrance.
    if(isNewCard){
      card.style.setProperty("--deal",String(dealt++));   // dealt round the table, not all at once
      pulseClass(card,"dealt",1100);
      playEntrance(card,p);
    }
  });
  // Anyone no longer in the roster (left, kicked, disconnected-and-dropped) —
  // remove only their card, leave every other node untouched.
  [...container.children].forEach(c=>{ if(c.id && !seen.has(c.id)) c.remove(); });
  const ghosts=state.players.filter(p=>p.ghost);
  $("ghostBar").style.display = ghosts.some(g=>g.id===ME) ? "flex" : "none";
  requestAnimationFrame(()=>arrangeArena(state));
}
/* Entrances are motion and nothing else, so reduced motion drops straight
   back to the stock pop — which is itself already disabled by the
   prefers-reduced-motion block in the stylesheet. */
function playEntrance(card,p){
  const art=prizeArtOf("entrance",p&&p.entrance);
  const anim=art&&ENTRANCE_ANIMS.includes(art.anim)?art.anim:null;
  if(!anim || matchMedia("(prefers-reduced-motion: reduce)").matches) return pulseClass(card,"pass-in",760);
  pulseClass(card,"pz-enter-"+anim,1000);
}
// Taken off again when it is over: a leftover .hit outranked every later card animation.
function flashCard(id,cls="hit"){ pulseClass($("pc-"+id),cls,700); }
function updateHUD(state){
  const alive=state.players.filter(p=>p.alive).length;
  $("hudRound").textContent=state.round; $("hudTier").textContent=state.tier;
  $("hudAlive").textContent=alive;
  const w=$("hudWatchers"); if(w) w.textContent=String(state.spectatorCount||0);
  // The old in-arena HUD row is hidden; these header pills are the live copy.
  const set=(id,v)=>{ const el=$(id); if(el) el.textContent=String(v); };
  set("headerRoundVal",state.round); set("headerTierVal",state.tier);
  set("headerAliveVal",alive); set("headerWatchVal",state.spectatorCount||0);
  // Zero-value clutter suppression: no spectators → no "👀 watching" pill at all.
  const watchPill=$("headerWatch");
  if(watchPill) watchPill.style.display = (state.spectatorCount>0) ? "" : "none";
  syncTierPicker(state);
  updateStreamBanner(state);
}

/* ================= LIVE DIFFICULTY PICKER =================
   The host, mid-match, reaching up and changing what the bomb asks for.

   GATED ON CHAOS EVENTS, deliberately. With chaos off the difficulty ladder
   is a promise: it only ever climbs, and it climbs because of how the room
   is playing. Turning chaos on is the room agreeing that the rules may move
   under it — so that switch, and only that switch, is what turns this
   readout into a control. Everyone else (and every host of a no-chaos room)
   sees the same plain pill they always did.

   The server re-checks every one of those conditions before it touches
   anything (see the `set_tier` handler); this is presentation. */
const TIER_CHOICES=[
  {v:"easy",   label:"Easy"},
  {v:"medium", label:"Medium"},
  {v:"hard",   label:"Hard"},
  {v:"evil",   label:"Evil"}
];
function canSetTier(state=ROOM){
  return !!(state && state.running && IS_HOST && !IS_SPECTATOR && state.settings && state.settings.chaos==="on");
}
function tierPopOpen(open){
  const pop=$("tierPop"), pill=$("headerTier");
  if(!pop) return;
  if(open){
    pop.hidden=false;
    // Next frame, so the transition has a "closed" state to animate away from.
    requestAnimationFrame(()=>pop.classList.add("open"));
    AudioFX.play("ui_dropdown_open",{vol:.2,lp:4200});
    pop.querySelector("button.on,button")?.focus();
  } else {
    if(pop.classList.contains("open")) AudioFX.play("ui_dropdown_close",{vol:.16,lp:4200});
    pop.classList.remove("open");
    // Wait out the fade before pulling it from the a11y tree.
    clearTimeout(tierPopOpen._t);
    tierPopOpen._t=setTimeout(()=>{ if(!pop.classList.contains("open")) pop.hidden=true; },220);
  }
  if(pill) pill.setAttribute("aria-expanded", open?"true":"false");
}
function isTierPopOpen(){ return !!$("tierPop")?.classList.contains("open"); }
function renderTierPop(current){
  const pop=$("tierPop"); if(!pop) return;
  const cur=String(current||"").toLowerCase();
  const want=TIER_CHOICES.map(t=>`${t.v}:${cur===t.v}`).join("|");
  if(pop.dataset.val===want) return;      // no needless rebuild while it's open
  pop.dataset.val=want;
  pop.innerHTML=TIER_CHOICES.map(t=>
    `<button type="button" role="option" data-tier="${t.v}" aria-selected="${cur===t.v}" class="${cur===t.v?"on":""}">${t.label}</button>`).join("");
  pop.querySelectorAll("[data-tier]").forEach(b=>b.addEventListener("click",()=>{
    const v=b.dataset.tier;
    tierPopOpen(false);
    if(v===cur) return;                    // already there — the tap is just a close
    AudioFX.ensure();
    socket.emit("set_tier",{tier:v});
  }));
}
function syncTierPicker(state=ROOM){
  const wrap=$("tierPickWrap"), pill=$("headerTier");
  if(!wrap||!pill) return;
  const allowed=canSetTier(state);
  wrap.classList.toggle("can-set",allowed);
  if(allowed){
    pill.setAttribute("role","button");
    pill.setAttribute("tabindex","0");
    pill.setAttribute("aria-haspopup","listbox");
    pill.setAttribute("aria-label","Word difficulty — tap to change it for the room");
    renderTierPop(state && state.tier);
  } else {
    pill.removeAttribute("role"); pill.removeAttribute("tabindex");
    pill.removeAttribute("aria-haspopup"); pill.removeAttribute("aria-expanded");
    pill.setAttribute("aria-label","Current difficulty");
    if(isTierPopOpen()) tierPopOpen(false);
  }
}
$("headerTier")?.addEventListener("click",()=>{
  if(!canSetTier()) return;
  AudioFX.ensure();
  tierPopOpen(!isTierPopOpen());
});
$("headerTier")?.addEventListener("keydown",e=>{
  if(!canSetTier()) return;
  if(e.key==="Enter"||e.key===" "){ e.preventDefault(); AudioFX.ensure(); tierPopOpen(!isTierPopOpen()); }
});
// Click-away and Escape close it, like every other popover in the app.
document.addEventListener("click",e=>{
  if(!isTierPopOpen()) return;
  if(e.target.closest("#tierPickWrap")) return;
  tierPopOpen(false);
});
document.addEventListener("keydown",e=>{
  if(e.key!=="Escape" || !isTierPopOpen()) return;
  e.preventDefault(); e.stopPropagation();
  tierPopOpen(false);
  $("headerTier")?.focus();
},true);

/* ---- turn / typing ----
   A "turn_start" fires for EVERY turn — a routine pass within the same
   round (someone just spelled correctly) and the first turn of a genuinely
   new round (after an explosion) look identical on the wire, both carrying
   a `round` number. The only thing that tells them apart is whether that
   number actually changed since the last turn we saw. That distinction is
   the whole fix: a routine pass updates the word/holder/bomb in place with
   no big interruption; a real new round still gets the full "YOUR
   TURN!"/"BOMB PASSED!" fanfare, same as before. */
let lastKnownRound=null;
function computeIsNewRound(round,lastRound){ return lastRound===null || round!==lastRound; }
socket.on("turn_start", payload=>{
  const isNewRound=computeIsNewRound(payload.round,lastKnownRound);
  lastKnownRound=payload.round;
  applyTurnUpdate({...payload, isNewRound});
});
function applyTurnUpdate({playerId,name,wordLength,tier,round,chaos,turnTime,boss,isNewRound}){
  isEveryoneTurn=false; myTurn = !IS_SPECTATOR && playerId===ME; currentTurnName=name; currentHolderId=playerId; deadline=null; lastFuseFrac=0;
  if(ROOM) applyHolderCosmetics(ROOM, playerId);
  clearTurnVisuals();
  updateWordInPlace({name,boss,wordLength,tier});
  setTurnZoneActive(myTurn);
  $("answerInput").value=""; typingOpen=false; updateAnswerUI();
  $("chaosBanner").classList.toggle("on",!!chaos); if(chaos) $("chaosBanner").textContent=chaos;
  const bb=$("bossBanner");
  bb.classList.remove("show"); void bb.offsetWidth;
  if(boss){ bb.classList.add("show"); AudioFX.play("boss_word",{vol:.4}); }
  const noRepeat = !!(chaos && String(chaos).includes("NO REPEAT"));
  $("repeatBtn").disabled = !myTurn || noRepeat;
  $("repeatBtn").textContent = noRepeat ? "🔇 No re-listen this turn" : "🔁 Re-listen";
  updateStreamBanner(ROOM);
  window._turnTimeMs = (turnTime||8)*1000;
  TM_RUN=null; paintTypeMeter();   // new holder, new word: nobody's speed carries over
  animateBombPass(playerId,{isNewRound});
}
function updateWordInPlace({name,boss,wordLength,tier}){
  $("turnWho").textContent = IS_SPECTATOR ? `WATCHING: ${name} has the bomb` : (myTurn ? "YOU HAVE THE BOMB" : `${name} has the bomb`);
  $("turnStatus").textContent = myTurn ? (boss ? "👑 boss word incoming — breathe, then spell it" : "listen, then type fast…") : `waiting on ${name}…`;
  renderWordHint({length:wordLength, tier, boss});
}
socket.on("word_hint", ({length,part})=>{
  // The length hint is public; it was gated on !myTurn, so on word 2 of a
  // DOUBLE WORD the holder kept staring at word 1's letter count.
  renderWordHint({length,part,tier:myTurn?null:undefined});
});
socket.on("speak_word", ({word,volume,robot,audioOnly,say})=>{
  // Everyone Spells sends no text at all, so there is no word to remember.
  if(!audioOnly) window.CURRENT_WORD=word||null;
  speak(word||null,{volume,robot,say});
});
socket.on("typing_open", ({deadline:dl,playerId,everyone,now:srvNow})=>{
  // Before anything reads the deadline: line the two clocks up. The deadline is
  // a server timestamp and this browser's Date.now() may be minutes away from
  // it (see noteServerNow) — every remaining-time sum below depends on this.
  noteServerNow(srvNow);
  deadline=dl; isEveryoneTurn=!!everyone;
  if(!everyone){ turnTimerActive=true; lastFuseFrac=0; setTimerFill(1); }
  if(everyone){ myTurn = !IS_SPECTATOR && !!(ROOM && ROOM.players.some(p=>p.id===ME&&p.alive));
    $("turnWho").textContent="EVERYONE SPELLS";
    clearTypingBubble();
    // Re-listen used to be switched OFF here, which meant the room heard the
    // word exactly once and a single mistimed cough ended your round with
    // nothing on screen to fall back on. The server replays it privately now
    // (see request_repeat), so the button works in this mode like any other.
    const noRepeat = !!(esChaosLabel && esChaosLabel.includes("NO REPEAT"));
    $("repeatBtn").disabled = noRepeat || !myTurn;
    $("repeatBtn").textContent = noRepeat ? "🔇 No re-listen this round" : "🔁 Re-listen";
    // The word just went to the WHOLE room — repoint the arrows at all of it.
    updatePassArrow(); }
  else {
    $("turnStatus").textContent = myTurn ? "type the word and hit GO" : `waiting on ${currentTurnName || "them"}…`;
  }
  setTurnZoneActive(myTurn);
  typingOpen=true; updateAnswerUI();
  // After typingOpen, not before: the round state this paints ("not sent yet")
  // is only true of an OPEN round, and the hint line reads that flag.
  // This mode gets no fuse ticks — it draws its own countdown, from the
  // authoritative deadline this event just delivered and the round length
  // es_round_start announced. Passing both explicitly is what makes a resync
  // (a deadline already part-spent) resume rather than restart.
  if(everyone){ renderEsStatus(); startEsTimer({deadline:dl, totalMs:window._turnTimeMs}); }
  tmStart();   // a word is open — the readout wakes up and starts measuring
  if(myTurn||isEveryoneTurn) focusAnswer();
});
socket.on("typing_close", ()=>{
  typingOpen=false; updateAnswerUI(); deadline=null; turnTimerActive=false; TickEngine.stop();
  tmStop();    // no open word, no live speed — the readout goes quiet between rounds
  // The Everyone Spells countdown is cancelled here rather than left to notice
  // on its next frame that the round has gone: the loop is the one thing in
  // this mode that keeps running on its own, so the round's end has to be the
  // thing that ends it.
  stopEsTimer();
  clearTypingBubble(); heldPreview=null; setTurnZoneActive(false);
  // Between rounds nothing is live, so nothing should still be claiming to be:
  // no "type it and hit GO" over a closed round, no letter count for a word
  // that's already been revealed, and no re-listen for a word nobody can answer.
  $("repeatBtn").disabled=true;
  if(isEveryoneTurn){ $("turnStatus").textContent="pens down — here comes the reveal…"; lastHintArgs={}; $("wordHint").textContent=""; wordSlots=0; renderAnswerEcho(); }
});

/* ---- Everyone Spells: the round everybody plays at once --------------------
   Tracked here because in this mode the interesting state isn't "whose turn is
   it" (nobody's — it's everyone's) but "have I got an answer in, and how much
   of the room has". Both drive the status line, so the player is never left
   staring at a silent screen wondering whether their GO registered. */
let esLockedIn=false;        // I have an answer stored on the server this round
let esAnswered=0, esOf=0;    // how much of the table has locked one in
let esChaosLabel="";
function renderEsStatus(){
  if(!isEveryoneTurn) return;
  const el=$("turnStatus");
  if(el){
    el.textContent = !myTurn
      ? (IS_SPECTATOR ? "the whole room is spelling this one…" : "watching this round out…")
      : esLockedIn ? "✅ answer locked in — retype and GO to change it before the bomb"
                   : "type it and hit GO — you can change it right up to the bomb";
  }
  // The line above is hidden by the turn-zone's own styling; the hint line is
  // where it actually reaches the player. See renderWordHint.
  renderWordHint();
}
function setEsLocked(v){
  if(esLockedIn===v) return;
  esLockedIn=v;
  // Going from "typing" to "locked in" is exactly the moment held previews are
  // allowed up: your answer is safe, so watching the rest of the table race is
  // fun again instead of a distraction.
  if(v) flushHeldPreview();
}
socket.on("es_round_start", ({round,tier,turnTime,chaos})=>{
  // Submitting no longer clears the box (answers are editable until the bomb),
  // so each new round starts with a clean input instead of last round's word.
  $("answerInput").value="";
  $("wordHint").textContent="";
  // The round length lands HERE, in the handler that runs first, because the
  // typing_open that arrives moments later reads it to size the countdown.
  // It used to be set from a second es_round_start listener registered several
  // hundred lines further down — same event, later in the callback order, and
  // one reordering away from typing_open sizing a bar off the PREVIOUS round.
  window._turnTimeMs = (turnTime||8)*1000;
  // A new round is a new clock: drop the old one and put the bar back to full
  // now, so the gap between this event and its typing_open shows a fresh round
  // rather than the burnt-out end of the last one. typing_open re-arms it a
  // moment later with the real deadline.
  stopEsTimer(); setTimerFill(1);
  wordSlots=0; heldPreview=null; lastHintArgs={};
  esLockedIn=false; esAnswered=0; esOf=0; esChaosLabel=chaos?String(chaos):"";
  document.querySelectorAll(".pcard.locked-in").forEach(c=>c.classList.remove("locked-in"));
  $("chaosBanner").classList.toggle("on",!!chaos); if(chaos)$("chaosBanner").textContent=chaos;
  isEveryoneTurn=true;
  renderAnswerEcho();
  updatePassArrow();
});
/* Somebody's answer reached the server. The room learns THAT, never what it
   was — the letters stay sealed until the reveal. */
socket.on("es_locked", ({playerId,name,answered,of})=>{
  esAnswered=Number(answered)||0; esOf=Number(of)||0;
  if(playerId===ME) setEsLocked(true);
  const card=$("pc-"+playerId); if(card) card.classList.add("locked-in");
  if(playerId!==ME) AudioFX.play("ui_toggle_on",{vol:.12});
  renderEsStatus();
});
socket.on("es_reveal", ({word,results,meaning})=>{
  feed(meaning ? `📣 The word was "${word}" — ${meaning}` : `📣 The word was "${word}"`,"boom");
  // Per-player correct/wrong flash on their own card — previously this loop was
  // a no-op (`flashCard && null`) so the reveal never showed who got it right.
  results.forEach(r=>{ if(r.id) flashCard(r.id, r.correct ? "es-correct" : "hit"); });
  // Everyone's spelling lands in the feed from the server already. What was
  // missing was YOUR verdict, big, where you were looking — the reveal used to
  // be a wall of identical grey feed lines you had to hunt your own name in.
  const mine=results.find(r=>r.id===ME);
  if(mine) showArenaLabel(mine.correct?"YOU GOT IT!":"MISSED IT", mine.correct?"good":"boom", 1500);
  // Everyone Spells resolves the whole room at once, so this reveal is where a
  // correctly spelled word of your own gets its speed, exactly as turn_result
  // does it in Passed Bomb.
  if(mine && mine.correct && !IS_SPECTATOR) tmSettleMyWord(); else TM_RUN=null;
  paintTypeMeter();
  // The ✅ markers said "answer is in", which stops being the interesting fact
  // the instant the answers are public — the correct/wrong flash takes over.
  document.querySelectorAll(".pcard.locked-in").forEach(c=>c.classList.remove("locked-in"));
  esLockedIn=false;
  wordSlots=0; renderAnswerEcho();
});

/* Somebody else's keystrokes, heard. The preview already showed you WHAT they
   were typing; the sound is what makes it feel like a person on the other end
   frantically hammering keys. It is deliberately much quieter than your own
   tick (see AudioFX.keyRemote) so it sits under the fuse rather than on top of
   it, and it only fires on an actual length change — a corrected typo or a
   resent identical preview is not a keypress. */
let lastPreviewLen=0, lastPreviewId=null;
socket.on("typing_preview", ({playerId,name,text,masked,length})=>{
  // Everyone Spells sends a length and no letters (see server.js), so "how much
  // has been typed" is read from whichever field this mode carries.
  const len = masked ? (Number(length)||0) : String(text||"").length;
  if(!len){
    heldPreview=null;
    clearTypingBubble();
    lastPreviewLen=0; lastPreviewId=null;
    if(playerId && playerId!==ME && !isEveryoneTurn) tmNoteChars(playerId,0);
    if(!isEveryoneTurn && currentHolderId && !myTurn) $("turnStatus").textContent=`waiting on ${currentTurnName || "them"}…`;
    return;
  }
  if(playerId && playerId!==ME){
    if(playerId!==lastPreviewId){ lastPreviewId=playerId; lastPreviewLen=0; }
    if(len!==lastPreviewLen) AudioFX.keyRemote();
    lastPreviewLen=len;
    // In Everyone Spells the readout is about YOU (the whole room is typing at
    // once), so somebody else's keystrokes must not take it over.
    if(!isEveryoneTurn) tmNoteChars(playerId,len);
  }
  showTypingPreview(name,text,playerId,{masked,length});
});

function submitAnswer(){
  if(!typingOpen || (!myTurn && !isEveryoneTurn) || IS_SPECTATOR) return;
  const inp=$("answerInput");
  const v=inp.value.trim();
  if(!v){
    // An empty GO used to do nothing at all — no sound, no message, nothing.
    // From the player's side that is indistinguishable from a broken button,
    // which is exactly what "unable to send my answer" feels like.
    toast(isEveryoneTurn ? "Type the word first — then GO." : "Nothing to send yet — type the word.");
    AudioFX.play("ui_error",{vol:.3}) || AudioFX.play("letter_wrong",{vol:.2});
    focusAnswer();
    return;
  }
  socket.emit("typing_preview",{text:""});
  clearTypingBubble();
  socket.emit("submit_answer",{text:v});
  if(isEveryoneTurn){
    // Everyone Spells: the server takes the LAST answer before the deadline,
    // so a typo isn't a locked-in death sentence. The box stays live and keeps
    // your text for quick edits. setEsLocked is optimistic — es_locked confirms
    // it a moment later with the room's count — because a GO that shows nothing
    // until the round trip completes is a GO the player presses again.
    setEsLocked(true); renderEsStatus();
    AudioFX.play("ui_success",{vol:.32}) || AudioFX.play("ui_click",{vol:.3});
    pulseClass(inp,"locked-flash",620);
    return; // typingOpen stays true; the value stays in the box for quick edits
  }
  turnTimerActive=false;
  typingOpen=false; inp.value=""; updateAnswerUI();
  // deliberately NOT blurring — the keyboard stays open for the next turn
}
$("submitBtn").addEventListener("click",submitAnswer);
// Tapping GO / Repeat must never steal focus from the input — that would close
// the mobile keyboard mid-game. pointerdown preventDefault keeps focus put.
["submitBtn","repeatBtn","dailyGoBtn","dailyRepeatBtn"].forEach(id=>{
  const el=$(id); if(el) el.addEventListener("pointerdown",e=>e.preventDefault());
});
function requestRelisten(){
  // Everyone Spells hears the word once, together. The replay the server sends
  // back is private to whoever asked, so this works in both modes now — what
  // it must never do is let a player who ISN'T in the round trigger audio.
  if(!myTurn || IS_SPECTATOR || !typingOpen || $("repeatBtn").disabled) return;
  socket.emit("request_repeat");
  // Re-listens are unlimited — this brief disable is only a debounce so a
  // double-tap can't stack two utterances on top of each other.
  const b=$("repeatBtn"); b.disabled=true;
  clearTimeout(requestRelisten._h);
  requestRelisten._h=setTimeout(()=>{ if(myTurn && typingOpen) b.disabled=false; },800);
}
/* Keep only letters. Answers are always plain words, so anything else typed
   (numbers, brackets, slashes, quotes, punctuation) is an accidental keypress
   we quietly discard rather than let it turn a right answer into a boom.
   \p{L} keeps accented letters too, so future non-English packs still work. */
function stripToLetters(s){ return String(s).replace(/[^\p{L}]/gu,""); }
/* ---- SEE THE WORD (accessibility) ----------------------------------------
   SpellBomb dictates every word through speechSynthesis. That makes a deaf or
   hard-of-hearing player — and anyone in a silent room, on a device with a
   broken voice engine, or who simply muted the tab — unable to play at all:
   the only visible information was a letter count. This mode prints the word
   the player is ALREADY entitled to (their own turn's word, which their
   client necessarily holds in order to speak it), so it reveals nothing that
   was not already on that device. It is deliberately per-player and local:
   turning it on does not weaken anyone else's game. */
window.DYSLEXIC_FONT = localStorage.getItem("spellbomb_dyslexic")==="on";
if(window.DYSLEXIC_FONT) document.body.classList.add("dyslexic");
/* Repaint the hint line from whatever the player is entitled to see.
   This line is the turn zone's ONLY visible text: .turn-name and .turn-status
   are display:none there by design (the arena's own badges and labels carry
   who-has-the-bomb), so anything a player actually needs to READ has to come
   through here. That is why the Everyone Spells round state rides along on the
   end of it rather than living in the status line, where nobody would see it.
   The last call's values are remembered so the state can be re-appended
   without the letter count being lost. */
let lastHintArgs={};
function renderWordHint(args){
  const el=$("wordHint"); if(!el) return;
  if(args) lastHintArgs=args;
  const {length,part,tier,boss}=lastHintArgs||{};
  const bits=[];
  if(boss) bits.push("👑 BOSS WORD");
  else if(tier) bits.push(`${tier} word`);
  // The letter count is the Word Length Helper, and it is off by default. The
  // round state below it is NOT part of the helper — "answer not sent" and
  // "2/3 answered" are feedback about what the game is doing, and they still
  // have to reach the player. So the count drops out of `bits` and everything
  // else closes up around it: "7 letters · ✏️ not sent" becomes "✏️ not sent".
  if(length!=null && window.WORD_LENGTH_HELPER) bits.push(`${length} letters`);
  if(part) bits.push(`word ${part} of 2`);
  // Everyone Spells: whether YOUR answer is in, and how much of the room's is.
  // Without this, pressing GO produced no visible change anywhere on screen.
  if(isEveryoneTurn && typingOpen && myTurn && !IS_SPECTATOR){
    bits.push(esLockedIn ? "✅ answer in" : "✏️ not sent");
    if(esOf>1) bits.push(`${esAnswered}/${esOf} answered`);
  }
  el.textContent=bits.join(" · ");
  // The letter count also shapes the answer tiles below (one empty slot per
  // letter), so the two stay in step from the one place it arrives — including
  // when the helper is off, where the count the tiles would have drawn is
  // exactly the thing being withheld and wordSlots stays at 0.
  wordSlots = (window.WORD_LENGTH_HELPER && Number.isFinite(length) && length>0) ? Math.min(24,length) : 0;
  renderAnswerEcho();
}
/* ---- your own answer, on screen ------------------------------------------
   The answer box is one line of small centred text at the bottom of the game,
   and on a phone the soft keyboard sits directly beneath it — so the single
   thing a speller most needs to check ("did that letter actually land?") was
   the hardest thing on screen to read, and in Everyone Spells it was also the
   thing other players' previews landed on top of.

   This prints what you have typed, big, in letter tiles, immediately above the
   box: one tile per letter of the word once the length is known, so the
   letters still to come are visible as empty slots. Very long words fall back
   to plain big text rather than wrapping into a wall of boxes on a narrow
   phone. It is a mirror of your own input and nothing else — it reveals
   nothing that wasn't already in your hands.

   This whole strip IS the Word Length Helper, so it only exists when the
   helper is on. A row of empty tiles states the word's length just as plainly
   as the words "7 letters" do — you can count the boxes — so hiding the text
   and keeping the boxes would have hidden nothing at all. With the helper off
   the player reads their own word back out of the input, which is where they
   typed it, and the strip is not in the page. */
let wordSlots=0;                 // letters in the word, 0 when unknown
const ECHO_TILE_LIMIT=13;        // beyond this, tiles stop helping and start crowding
function renderAnswerEcho(){
  const box=$("answerEcho"); if(!box) return;
  if(!window.WORD_LENGTH_HELPER){ box.className="answer-echo"; box.textContent=""; return; }
  const inp=$("answerInput");
  const live = !!inp && typingOpen && (myTurn||isEveryoneTurn) && !IS_SPECTATOR && !inp.disabled && !inp.readOnly;
  const typed=(inp ? inp.value : "").toUpperCase();
  if(!live || (!typed && !wordSlots)){ box.className="answer-echo"; box.textContent=""; return; }
  const slots=Math.max(wordSlots,typed.length);
  if(slots>ECHO_TILE_LIMIT){
    box.className="answer-echo show plain"+(typed?"":" empty");
    box.textContent = typed || `${wordSlots} letters`;
    return;
  }
  let html="";
  for(let i=0;i<slots;i++){
    const ch=typed[i]||"";
    const cls=["ae-cell"];
    if(ch) cls.push("filled");
    if(wordSlots && i>=wordSlots) cls.push("over");   // typed past the word's length
    if(!ch && i===typed.length) cls.push("at");       // where the next letter lands
    html+=`<span class="${cls.join(" ")}">${escapeHtml(ch)}</span>`;
  }
  box.className="answer-echo show tiles"+(wordSlots && typed.length>wordSlots?" over":"");
  box.innerHTML=html;
}
/* ---- THE TYPING READOUT ----------------------------------------------------

   Two numbers about whoever currently has the word: how fast they are spelling
   it (WPM) and how much of what they have sent this match was right (ACC).

   SpellBomb has always measured both — the server has counted characters over
   answering time and passes over attempts since the achievement feats went in
   — and then shown neither to anybody until the match was over and the numbers
   had stopped mattering. This is that measurement, on screen, while it is
   still about the word in front of you.

   The design rule is RESTRAINT, because the screen it lives on already has a
   burning fuse on it. One thin line, one colour, tabular digits so the numbers
   change without the layout twitching, and no aria-live — a speed that
   announced itself every time it moved would be the loudest thing in the game.
   It brightens (.live) while a round is open and goes quiet between rounds,
   which is the whole reason it does not become wallpaper.

   WHERE EACH NUMBER COMES FROM, and why they differ:
     · YOUR speed is measured HERE, in this browser, off your own keystrokes,
       so it moves under your fingers with no round trip. A speed that arrived
       200 ms after the letter that caused it is not a speed you can feel.
     · EVERYONE ELSE'S speed is estimated the same way from the typing previews
       the room already broadcasts, and falls back to the server's own
       match-long measurement between words. The server's figure is the only
       authoritative one; nothing here is ever sent back to it, so this cannot
       inflate anybody's record.
     · ACCURACY is always the server's. It is a claim about whether words were
       spelled correctly, and the client is not allowed to make that claim.

   A word finished cleanly gets one flourish and no more: the speed it was
   spelled at floats up once, and a personal best turns it gold. */
const TM_SPARK_MAX=110;          // the wpm at which the little speed bar is full
const TM_MIN_CHARS=3;            // under three letters there is no speed yet, only noise
const TM_TICK_MS=180;            // slow enough to read, fast enough to feel live
let TM_RUN=null;                 // {id, startedAt, chars} — the word being typed right now
let TM_IV=null;
let MY_BEST_WPM=Math.max(0, Number(localStorage.getItem("spellbomb_best_wpm")||0)||0);

/* Who the readout is about. In Everyone Spells the whole room is typing at
   once and only your own numbers are yours to read, so it is always you;
   watching that mode, it stays on the bomb holder like every other mode. */
function tmSubjectId(){
  if(isEveryoneTurn && !IS_SPECTATOR) return ME;
  return currentHolderId;
}
function tmStatsFor(id){
  const p = ROOM && ROOM.players && ROOM.players.find(x=>x.id===id);
  if(!p) return null;
  return { name:p.name, wpm: p.wpm==null?null:Number(p.wpm), acc: p.acc==null?null:Number(p.acc) };
}
/* The speed of the word being typed right now, from the first keystroke.
   (chars - 1) because the first letter costs no time — starting the clock ON
   it and then counting it too is how a three-letter word reports 400 wpm. */
function tmLiveWpm(){
  if(!TM_RUN || TM_RUN.chars<TM_MIN_CHARS) return null;
  const mins=(performance.now()-TM_RUN.startedAt)/60000;
  if(mins<=0) return null;
  const w=Math.round(((TM_RUN.chars-1)/5)/mins);
  return (w>0 && w<400) ? w : null;
}
/* One keystroke's worth of evidence, from whoever produced it. Called for your
   own input and for the room's typing previews alike, so the readout does not
   care which side of the wire the letters came from. */
function tmNoteChars(id,chars){
  if(!id || !typingOpen) return;
  if(!chars){ if(TM_RUN && TM_RUN.id===id) TM_RUN=null; paintTypeMeter(); return; }
  if(!TM_RUN || TM_RUN.id!==id) TM_RUN={ id, startedAt:performance.now(), chars:0 };
  // Backspacing is thinking, not typing: never let a deletion restart the
  // clock or push the character count backwards into a fake burst of speed.
  TM_RUN.chars=Math.max(TM_RUN.chars,chars);
  paintTypeMeter();
}
function tmStart(){ TM_RUN=null; if(!TM_IV) TM_IV=setInterval(paintTypeMeter,TM_TICK_MS); paintTypeMeter(); }
function tmStop(){ TM_RUN=null; if(TM_IV){ clearInterval(TM_IV); TM_IV=null; } paintTypeMeter(); }
/* A finished word, at the speed it was actually spelled. Only your own, only
   when it was RIGHT — celebrating the speed of a misspelling is celebrating
   the wrong thing — and only once, from the run that has just ended. */
function tmSettleMyWord(){
  const w = (TM_RUN && TM_RUN.id===ME) ? tmLiveWpm() : null;
  TM_RUN=null;
  if(w==null) return;
  const isPb = w>MY_BEST_WPM && MY_BEST_WPM>0;
  if(w>MY_BEST_WPM){ MY_BEST_WPM=w; try{ localStorage.setItem("spellbomb_best_wpm",String(w)); }catch(e){} }
  tmWpmPop(w,isPb);
}
function tmWpmPop(wpm,isPb){
  const host=$("typeMeter"); if(!host) return;
  const chip=document.createElement("span");
  chip.className="tm-pop"+(isPb?" pb":"");
  chip.textContent=(isPb?"★ ":"")+wpm+" wpm";
  host.appendChild(chip);
  setTimeout(()=>chip.remove(),1500);
  if(isPb){
    host.classList.remove("pb-hit"); void host.offsetWidth; host.classList.add("pb-hit");
    setTimeout(()=>host.classList.remove("pb-hit"),1600);
    AudioFX.play("personal_best",{vol:.34}) || AudioFX.play("streak_bonus",{vol:.3});
  }
}
function paintTypeMeter(){
  const el=$("typeMeter"); if(!el) return;
  const on = CURRENT_SCREEN==="game" && !!ROOM && !!ROOM.running;
  el.classList.toggle("on",on);
  if(!on) return;
  const id=tmSubjectId();
  const stats=tmStatsFor(id);
  const mine = id===ME && !IS_SPECTATOR;
  // The live run only speaks for the person it belongs to; the moment the bomb
  // moves, the readout falls back to the server's figure for the new holder
  // rather than showing them the last player's speed.
  // Twitch Chat's "typing" is a vote leader changing hands, not keystrokes —
  // there is no speed to measure, so it gets the dash.
  const isChat = !!(ROOM.players||[]).find(p=>p.id===id && p.twitch);
  const live = (!isChat && TM_RUN && TM_RUN.id===id) ? tmLiveWpm() : null;
  const wpm = live!=null ? live : (stats ? stats.wpm : null);
  const acc = stats ? stats.acc : null;
  const who=$("tmWho");
  if(who){
    const label = mine ? "you" : (stats && stats.name ? stats.name : "…");
    if(who.textContent!==label) who.textContent=label;
  }
  const wv=$("tmWpm"); if(wv){ const t=wpm==null?"—":String(wpm); if(wv.textContent!==t) wv.textContent=t; }
  const av=$("tmAcc"); if(av){ const t=acc==null?"—":acc+"%"; if(av.textContent!==t) av.textContent=t; }
  const fill=$("tmSparkFill");
  if(fill) fill.style.width=Math.round(Math.min(1,(wpm||0)/TM_SPARK_MAX)*100)+"%";
  el.classList.toggle("live", !!(typingOpen && live!=null));
  el.classList.toggle("mine", mine);
  // A low hit rate is worth noticing, but only once there is enough of a match
  // behind it to mean anything — see livePlayerAccuracy on the server, which
  // returns null until a player has actually attempted a word.
  el.classList.toggle("shaky", acc!=null && acc<60);
  const pb=$("tmPb");
  if(pb) pb.hidden = !(mine && MY_BEST_WPM>0 && wpm!=null && wpm>=MY_BEST_WPM);
}

/* Mirrors normalizeAnswer() in server.js — keep the two in step. */
function foldAnswer(s){ return String(s==null?"":s).trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,""); }
$("answerInput").addEventListener("keydown",e=>{
  if(e.key!=="Enter") return;
  // Enter with an empty box = "say it again"; Enter with text = submit.
  // Now that Everyone Spells has a working re-listen, that shortcut is the
  // same in both modes rather than doing nothing in one of them.
  if(!$("answerInput").value.trim() && myTurn && typingOpen){ e.preventDefault(); requestRelisten(); return; }
  submitAnswer();
});
$("answerInput").addEventListener("input",()=>{
  // readonly blocks the keyboard, but paste/IME can still fire input — hard-gate it.
  const inp=$("answerInput");
  // Every word in the bank is letters only, so digits/brackets/punctuation
  // (e.g. an accidental "1", ";", "/", "[") are always a fat-finger — drop them
  // silently instead of guaranteeing a wrong answer.
  const cleaned=stripToLetters(inp.value);
  if(cleaned!==inp.value){ const at=inp.selectionStart; inp.value=cleaned; try{inp.setSelectionRange(at-1,at-1);}catch(e){} }
  if(!(myTurn||isEveryoneTurn) || !typingOpen || IS_SPECTATOR){ inp.value=""; renderAnswerEcho(); return; }
  renderAnswerEcho();
  // Both modes report progress; only Passed Bomb reports letters. Everyone
  // Spells is masked down to a length server-side (see the typing_preview
  // handler in server.js) so the room can feel the race without anyone's
  // spelling being readable off someone else's bubble.
  if(myTurn) socket.emit("typing_preview",{text:inp.value.slice(0,24)});
  // Your own speed is measured off this event, not off the echo of it that
  // comes back from the server — the readout has to move under your fingers.
  tmNoteChars(ME, stripToLetters(inp.value).length);
  // Editing after locking in means the stored answer is stale until the next
  // GO — say so rather than leaving a green "locked in" over a changed box.
  if(isEveryoneTurn && esLockedIn){ setEsLocked(false); renderEsStatus(); }
});
$("repeatBtn").addEventListener("click",requestRelisten);

/* ---- fuse / bomb pressure ---- */
/* --danger is written up to seven times a second while a fuse burns, and it
   used to be written on <body>. A custom property set on body is inherited
   by every element in the document — and every screen of the game is in the
   document at once — so each fuse tick restyled thousands of elements to
   move two: the body's red underglow and the bomb. It is registered as a
   NON-inherited property in style.css now, and written on exactly the two
   elements that read it. */
/* Both are big repaints (the body's glow is the whole window, the bomb's is a
   blurred shadow), so each moves in steps just under what the eye can catch:
   twenty shades for the page, fifty for the bomb. */
function setDanger(v){
  const n=Number(v)||0, page=(Math.round(n*20)/20).toFixed(2), bomb=(Math.round(n*50)/50).toFixed(2);
  if(setDanger._page!==page){ setDanger._page=page; document.body.style.setProperty("--danger",page); }
  const w=$("bombWrap");
  if(w && setDanger._bomb!==bomb){ setDanger._bomb=bomb; w.style.setProperty("--danger",bomb); }
}
socket.on("fuse", ({frac,seconds,label,warn})=>{
  const f=Math.max(0,Math.min(1,Number(frac)||0));
  if(f>=1){
    // Authoritative force-empty (wrong answer / timeout). Always honored,
    // even if the turn was already resolved locally.
    turnTimerActive=false;
    TickEngine.stop();      // impact imminent — the boom lands on silence
    lastFuseFrac=1;
    setDanger("1");
    setTimerFill(0);
    return;
  }
  // Normal burn ticks only render while the server has this turn open
  // (typing_open → turn_result/boom/typing_close). A late tick can never
  // repaint a bar that boom/wrong/timeout already forced to empty.
  if(!turnTimerActive){ TickEngine.stop(); return; }
  lastFuseFrac=f;
  // No face on the bomb: the fuse ring, the --danger tint and the panic shake
  // already carry the urgency, and a second emoji channel on top of them read
  // as clutter rather than escalation.
  setDanger(f.toFixed(3));
  const remaining=1-f;
  setTimerFill(remaining);
  const panic=f>.7;
  $("bombWrap").classList.toggle("panic",panic);
  // Bomb ticks: the engine free-runs its own accelerating clock; fuse
  // broadcasts just keep it fed with the authoritative frac + holder.
  TickEngine.update(f, myTurn);
  const tNow=performance.now();
  // one-shot escalation stingers at fuse thresholds (reset when a new turn brings f back down)
  if(f<.3 && socket._fuseStage>0) socket._fuseStage=0;
  const stage = f>=.93?4 : f>=.85?3 : f>=.72?2 : f>=.5?1 : 0;
  if(stage>(socket._fuseStage||0)){
    socket._fuseStage=stage;
    if(stage===1) AudioFX.play("bomb_half",{vol:.3});
    else if(stage===2) AudioFX.play("bomb_low",{vol:.22});
    else if(stage===3) AudioFX.play("bomb_critical",{vol:.26});
    else if(stage===4) AudioFX.play("bomb_final",{vol:.3});
  }
  if(panic && (!socket._lastBeatAt || tNow-socket._lastBeatAt>520)){ AudioFX.heartbeat(); socket._lastBeatAt=tNow; }
  setWarn(panic ? warn || (myTurn ? "PASS IT!" : "FUSE LOW") : null);
});
let LAST_BOOM_AT=-1e9;
socket.on("boom", ({playerId,fake,lethal}={})=>{
  if(fake){
    showArenaLabel("FAKE BOOM!","pass",1100);
    pulseClass($("bombWrap"),"fake-pop",520);
    return;
  }
  LAST_BOOM_AT=performance.now();
  turnTimerActive=false;
  TickEngine.stop();   // cut ticking so the explosion hits clean
  setTimerFill(0);
  explosionFx(playerId || currentHolderId);
  const fl=$("boomFlash");
  applyBoomCosmetic(playerId || currentHolderId);
  fl.classList.remove("go","mega"); void fl.offsetWidth;
  fl.classList.add("go"); if(lethal) fl.classList.add("mega");
  const shakeOk = !matchMedia("(prefers-reduced-motion: reduce)").matches && window.SHAKE_ON!==false;
  if(shakeOk){
    // Every boom costs a heart, so the base hit lands harder now — and a LETHAL boom
    // (someone's last heart) rocks the whole screen.
    document.body.classList.add("shaking");
    document.body.classList.toggle("hard", !!lethal);
    document.body.style.setProperty("--shake", lethal ? "17px" : "9px");
  }
  if(lethal){
    showArenaLabel("💀 ELIMINATED!","damage",760);
    AudioFX.play("bomb_final",{vol:.4,when:.05});
    if(navigator.vibrate && shakeOk) navigator.vibrate([90,50,140]);
  } else if(navigator.vibrate && shakeOk) navigator.vibrate(60);
  setTimeout(()=>{ document.body.classList.remove("shaking","hard"); document.body.style.setProperty("--shake","0px"); $("bombWrap").classList.remove("panic"); }, lethal?1150:720);
});
socket.on("rattle", ()=>pulseClass($("bombWrap"),"rattled",720));

socket.on("turn_result", ({type,playerId,msLeft})=>{
  turnTimerActive=false;
  TickEngine.stop();   // turn resolved (pass, wrong, or timeout) — the fuse clock dies with it
  // The speed that word was spelled at, once, on the way past. Only yours, and
  // only when it was right.
  if(type==="correct" && playerId===ME && !IS_SPECTATOR) tmSettleMyWord();
  else TM_RUN=null;
  paintTypeMeter();
  setWarn(null);   // the danger is over either way; it used to nag until the next turn
  $("bombWrap").classList.remove("panic");
  if(type==="correct"){
    successPassFx();
    const p=ROOM&&ROOM.players.find(pl=>pl.id===playerId);
    if(msLeft!=null && msLeft<=1000 && p) showClipCard({type:"clutch",name:p.name,msLeft});
  } else {
    setTimerFill(0);
    showArenaLabel(type==="timeout" ? "TIME OUT!" : "WRONG SPELLING!", "damage", 950);
    if(playerId) pulseClass($("pc-"+playerId),"exploding",650);
  }
});
socket.on("explosion_reveal", data=>showClipCard(data));

/* ---- sfx dispatcher + streak juice ---- */
let myStreak=0;
socket.on("sfx", ({name,streak})=>{
  if(name==="correct"){ AudioFX.correct(streak||1); burstFX(8+Math.min((streak||1)*2,12));
    if(window.FXE) FXE.correct(streak||1);
    if(lastFuseFrac>.9) AudioFX.play("pass_clutch",{vol:.35,when:.15});
    else if(lastFuseFrac>.75) AudioFX.play("pass_near_miss",{vol:.28,when:.12});
    if((streak||1)>=3) comboPop(streak); }
  else if(AudioFX[name]) AudioFX[name]();
});
socket.on("hit", ({playerId,hearts})=>{ flashCard(playerId); heartLossFx(playerId,hearts); });
socket.on("heart_gain", ({playerId,hearts,name})=>{
  const c=$("pc-"+playerId);
  if(c){ c.classList.remove("heal"); void c.offsetWidth; c.classList.add("heal");
    const r=c.getBoundingClientRect(), h=document.createElement("div");
    h.className="heart-pop gain"; h.innerHTML="💖 <small>+1</small>";
    h.style.left=(r.left+r.width/2)+"px"; h.style.top=(r.top-6)+"px";
    document.body.appendChild(h); setTimeout(()=>h.remove(),1200);
  }
  AudioFX.play("streak_bonus",{vol:.4})||AudioFX.play("chest_open",{vol:.35});
  burstFX(12,["💖","👑","✨","⭐"]);
});

/* ---- timer rendering ----
   Passed Bomb timer visuals are driven by the server's fuse.frac, not local
   Date.now() guesses. Everyone Spells has no fuse broadcasts, so it draws its
   own countdown from the server's deadline for that separate mode. */

/* ---- the server's clock, in this browser's terms --------------------------
   Everyone Spells is the ONE countdown in the game drawn from an absolute
   server timestamp instead of from broadcasts, which made it the one thing
   that could be wrecked by a device whose clock disagreed with the server's.
   `deadline - Date.now()` on a laptop three minutes fast is a negative number
   (bar pinned empty); on one three minutes slow it is larger than the whole
   round (bar pinned full — a timer that visibly never moves, which is exactly
   what was reported). Every typing_open now carries the server's own `now`
   alongside the deadline, so the two timestamps can be compared on the same
   clock. A server that doesn't send one leaves the skew at 0 and behaves
   exactly as before. */
let SERVER_CLOCK_SKEW=0;
function noteServerNow(t){
  const n=Number(t);
  if(Number.isFinite(n) && n>0) SERVER_CLOCK_SKEW = n - Date.now();
}
function serverNow(){ return Date.now() + SERVER_CLOCK_SKEW; }

/* ---- the Everyone Spells countdown ----------------------------------------
   Everything above the bomb has to move for the whole round, and there were
   four separate ways this could quietly stop moving:

     · The clock skew above — the bar computed a ratio that clamped to 1 (or 0)
       and stayed there for the entire round.
     · Nothing painted until the first animation frame ran, so a round that
       opened during a screen change started from whatever the last one left
       behind. startEsTimer paints once, immediately, before scheduling.
     · The loop parked itself on CURRENT_SCREEN!=="game" and could only be
       re-armed from onScreenShown. Any ordering where typing_open landed
       before the arena was on screen stranded the countdown. It now stays
       alive for the round and skips the PAINT while the arena is off screen,
       so no ordering between es_round_start, typing_open, the deadline and
       the screen switch can strand it.
     · Nothing ever cancelled the frame, so the loop leaned entirely on its own
       guard conditions being reset in the right order. typing_close now stops
       it outright.

   It is still bounded by the round — stopEsTimer cancels the frame — so this
   does not go back to being the always-on rAF that 8.3 removed. */
let esTimerRaf=null;
let esDeadlineAt=0;   // server-clock ms this round ends at; 0 when none is live
let esTotalMs=0;      // the round's full length — the 100% the bar counts down from
function esRemainingRatio(){
  if(!(esDeadlineAt>0) || !(esTotalMs>0)) return 0;
  return Math.max(0,Math.min(1,(esDeadlineAt-serverNow())/esTotalMs));
}
function esTimerTick(){
  esTimerRaf=null;
  if(!(esDeadlineAt>0 && isEveryoneTurn)) return;   // the round is over — stay parked
  if(CURRENT_SCREEN==="game") setTimerFill(esRemainingRatio());
  esTimerRaf=requestAnimationFrame(esTimerTick);
}
/* Arm the countdown. Called with the server's `deadline` and total duration at
   the top of a round, and with nothing at all to re-arm an already-armed one
   (coming back to the arena mid-round). Both paths derive the remaining
   fraction from the deadline, so a reconnect halfway through a round comes
   back at 50% rather than snapping to a full bar it has not earned. */
function startEsTimer(opts){
  if(opts && opts.deadline!=null){
    esDeadlineAt = Number(opts.deadline)||0;
    const total = Number(opts.totalMs)||Number(window._turnTimeMs)||0;
    // A round with no announced length is measured from what is left of it —
    // never from a hardcoded 8s that would draw a bar at the wrong speed.
    esTotalMs = total>0 ? total : Math.max(1000, esDeadlineAt-serverNow());
  }
  if(!(esDeadlineAt>0)) return;
  setTimerFill(esRemainingRatio());   // the initial render, before any frame runs
  if(esTimerRaf==null) esTimerRaf=requestAnimationFrame(esTimerTick);
}
function stopEsTimer(){
  if(esTimerRaf!=null){ cancelAnimationFrame(esTimerRaf); esTimerRaf=null; }
  esDeadlineAt=0; esTotalMs=0;
}
socket.on("turn_start", ({turnTime})=>{ window._turnTimeMs = (turnTime||8)*1000; });

/* ---- ghost powers ---- */
$("ghostBar").addEventListener("click",e=>{ const b=e.target.closest("button"); if(!b) return;
  socket.emit("ghost_power",{type:b.dataset.g}); });

/* ---- game over ---- */
let LAST_MATCH_STATS=null; // snapshot for the "Share result card" canvas
function formatMatchDuration(ms){
  const s=Math.max(0,Math.round((ms||0)/1000));
  return Math.floor(s/60)+":"+String(s%60).padStart(2,"0");
}
socket.on("game_over", ({winnerName,standings,matchDurationMs,roundsPlayed,lobbyReturnMs})=>{
  // If we've left this room (e.g. opened Daily), a game_over broadcast can still
  // be in flight from the moment we were the last to leave — ignore it, exactly
  // like back_to_lobby does. No stale standings modal over another screen.
  if(!ROOM) return;
  // A match nearly always ends ON an explosion, in the same instant. Wiping the
  // board then cut the last and biggest bang dead on its first frame. Its reveal
  // card would only flash up as the screen changes, so that one does go.
  if(performance.now()-LAST_BOOM_AT>800) clearTurnVisuals({keepTimer:true});
  else { clearTypingBubble(); $("clipCard").className="clip-card"; }
  const rc=$("rewardsCard"); if(rc){ rc.style.display="none"; rc.innerHTML=""; }
  $("winnerName").textContent=winnerName;
  $("standings").innerHTML=standings.map((p,i)=>`
    <div class="row ${i===0?"first":""}"><span style="color:var(--fuse);font-weight:900;width:34px">${i===0?"🥇":i===1?"🥈":i===2?"🥉":"#"+(i+1)}</span>
    <span class="dot" style="width:12px;height:12px;border-radius:50%;background:${p.color}"></span><span class="st-name">${
      prizeNameHtml(p,{name:p.name,suffix:p.bot?` <span class="bot-tag ${p.botLevel||""}">${p.botLevel==="twitch"?"📺 CHAT":"BOT"}</span>`:""})}</span>${prizeTitleHtml(p)}</div>`).join("");
  // Memorable match stats: top speller + hottest streak, computed from fields
  // already tracked live during play (p.correct/p.best) — nothing new measured,
  // just surfaced. Skipped for a 1-player result (nothing to compare).
  LAST_MATCH_STATS={winnerName,standings,matchDurationMs,roundsPlayed};
  const msc=$("matchStatsCard");
  if(msc){
    if(standings.length>1 && standings.some(p=>(p.correct||0)>0)){
      const topSpell=standings.reduce((a,b)=>(b.correct||0)>(a.correct||0)?b:a);
      const hotStreak=standings.reduce((a,b)=>(b.best||0)>(a.best||0)?b:a);
      /* The two numbers the readout was showing all match, settled. Both are
         the server's own figures and both can be absent — a match nobody
         typed a measurable word in has no fastest speller, and inventing one
         out of a null would put a 0 wpm champion on the results screen. */
      const timed=standings.filter(p=>p.wpm!=null);
      const rated=standings.filter(p=>p.acc!=null);
      const fastest=timed.length?timed.reduce((a,b)=>b.wpm>a.wpm?b:a):null;
      const cleanest=rated.length?rated.reduce((a,b)=>b.acc>a.acc?b:a):null;
      msc.innerHTML=`<div class="match-stats-title">📊 Match stats</div>
        <div class="match-stat-line"><span>✏️ Most words spelled</span><b>${escapeHtml(topSpell.name)} (${topSpell.correct||0})</b></div>
        <div class="match-stat-line"><span>🔥 Hottest streak</span><b>${escapeHtml(hotStreak.name)} (${hotStreak.best||0})</b></div>
        ${fastest?`<div class="match-stat-line"><span>⌨️ Fastest fingers</span><b>${escapeHtml(fastest.name)} (${fastest.wpm} wpm)</b></div>`:""}
        ${cleanest?`<div class="match-stat-line"><span>🎯 Cleanest speller</span><b>${escapeHtml(cleanest.name)} (${cleanest.acc}%)</b></div>`:""}
        <div class="match-stat-line"><span>🔄 Rounds played</span><b>${roundsPlayed||"?"}</b></div>
        <div class="match-stat-line"><span>⏱️ Match length</span><b>${formatMatchDuration(matchDurationMs)}</b></div>`;
      msc.style.display="";
    } else msc.style.display="none";
  }
  const meWon = !!(ROOM && ROOM.players.find(p=>p.id===ME && p.alive));
  LAST_GAME_WON=meWon;              // picks victory vs results music on the over screen
  // Your own finishing position drives the trophy tier. 0 when you aren't in
  // the standings at all (spectator) → the survivor mark, never a podium cup.
  const myPlace = standings.findIndex(s=>s.id===ME)+1;
  renderTrophy(myPlace);
  // The WINNER's flourish, on everyone's screen — a victory cosmetic nobody
  // else can see would be a trophy in a locked room. The trophy tier itself
  // still reflects YOUR placement (see renderTrophy), so a 5th-place finish
  // watches the champion's laurels fall over its own survivor mark.
  playVictoryFlourish(standings[0]);
  TickEngine.stop();                // the fuse is history — no stray tick loop into the standings
  tmStop();                         // and no live speed for a match that has finished
  if(!AudioFX.play(meWon ? "win_sting" : "lose_sting", {vol: meWon ? .5 : .34})){
    AudioFX.correct(1); setTimeout(()=>AudioFX.roundStart(),300);
  }
  // The scored fanfare layers OVER the sample sting (the same "samples under
  // synth" rule the chest ceremony follows) and is tiered by placement, so a
  // win and a 5th-place finish do not share a soundtrack.
  AudioFX.victoryFanfare(myPlace);
  setTimeout(()=>{ document.body.classList.remove("shaking","hard"); showScreen("over"); },800);   // the blast stays on the board
  // Host controls the rematch; everyone else waits for the auto-return.
  $("againBtn").style.display = IS_HOST ? "" : "none";
  $("lobbyBtn").textContent = IS_HOST ? "⚙️ Back to lobby" : "⚙️ Back to lobby (just me)";
  stopLobbyCountdown();
  /* The number counted down here is the server's own (LOBBY_RETURN_MS, sent on
     game_over), not a copy kept in step by hand — the countdown can't promise
     a different amount of time than the room is actually going to give you.
     The 40 is only a fallback for a server too old to send it. */
  startLobbyCountdown(Number(lobbyReturnMs)||40000);
});
let lobbyCountdownIv=null;
/* The moment the room is due to take everyone back, as a wall-clock time. */
let LOBBY_RETURN_AT=0;
/* ---- returning to the lobby is a STATE, not a packet ----
   The server broadcasts back_to_lobby once, on a timer. A single fire-and-
   forget packet is enough right up until the client is not there to hear it:
   a phone that locked, a tab the browser threw into the background, three
   seconds of dead wifi — any of those and the player sits on the results
   screen until they work out for themselves that the game is over and
   navigate away by hand.

   So the deadline is held on the client too. The countdown is measured against
   a wall-clock time rather than by decrementing a counter, which means a
   throttled tab that gets 3 ticks instead of 21 still lands on zero at the
   right moment; and when it reaches zero we take ourselves back rather than
   waiting for a packet that may already have been missed. The server's own
   broadcast still wins whenever it arrives — this only ever runs second. */
/* Both results screens run this ONE clock. Passed Bomb writes it into
   #lobbyCountdown, Word Rush into #rushCountdownNote — the note id is the only
   thing that differs, because a second copy of the deadline is a second thing
   that can be wrong. */
const LOBBY_NOTE_IDS=["lobbyCountdown","rushCountdownNote"];
let LOBBY_NOTE_ID="lobbyCountdown";
function startLobbyCountdown(ms,noteId){
  LOBBY_RETURN_AT=Date.now()+Math.max(1000,ms);
  LOBBY_NOTE_ID=noteId||"lobbyCountdown";
  clearInterval(lobbyCountdownIv);
  const tick=()=>{
    if(!ROOM){ stopLobbyCountdown(); return; }
    const left=Math.ceil((LOBBY_RETURN_AT-Date.now())/1000);
    const el=$(LOBBY_NOTE_ID);
    if(el) el.textContent = left>0 ? `Everyone returns to the lobby in ${left}s…` : "";
    if(left<=0){ stopLobbyCountdown(); returnToLobby(); }
  };
  tick(); lobbyCountdownIv=setInterval(tick,500);
}
function stopLobbyCountdown(){
  clearInterval(lobbyCountdownIv); lobbyCountdownIv=null;
  LOBBY_NOTE_IDS.forEach(id=>{ const el=$(id); if(el) el.textContent=""; });
}
/* Only ever moves a player who is still sitting on the match — never someone
   who has wandered off to the Shop or the Daily in the meantime.

   BOTH modes count as "still sitting on the match". Word Rush ends on its own
   pair of screens (the live honeycomb and the results show), and leaving them
   out of this list is exactly why a rush used to strand the room on the
   results screen until somebody navigated away by hand. */
const MATCH_SCREENS=["screen-over","screen-game","screen-rush-over","screen-rush"];
function returnToLobby(){
  LOBBY_RETURN_AT=0;
  if(!ROOM) return;
  const active=document.querySelector(".screen.active");
  /* Forced past THE MATCH LOCK on purpose. This is not a player wandering off
     — it is the ROOM saying the match is over and taking everybody back
     together, which is the one thing the lock exists to protect. In practice
     running:false has already arrived by now, but this file's whole design
     (see the comment above) is that returning to the lobby must not depend on
     a packet landing: a broadcast lost to a locked phone must not be able to
     leave somebody trapped on a board with no match on it. */
  if(active && MATCH_SCREENS.includes(active.id)) showScreen("lobby",{force:true});
}
/* A tab that comes back from the background has usually missed both the packet
   and every tick that would have caught it, so the deadline is re-checked the
   moment the player is looking again. */
document.addEventListener("visibilitychange",()=>{
  if(document.hidden || !LOBBY_RETURN_AT) return;
  if(Date.now()>=LOBBY_RETURN_AT){ stopLobbyCountdown(); returnToLobby(); }
});
$("againBtn").addEventListener("click",()=>{ socket.emit("play_again"); stopLobbyCountdown(); showScreen("lobby",{force:true}); });
/* One-tap outbound share: the room stays open after game over, so the winner's
   gloat message doubles as the invite to the next lobby. */
$("challengeBtn").addEventListener("click",()=>{
  if(!ROOM) return;
  const link=`${location.origin}${location.pathname}?room=${ROOM.code}`;
  const me=ROOM.players.find(p=>p.id===ME);
  const won=!!(me&&me.alive);
  const text=(won?`🏆 I just survived ${ROOM.round||"?"} rounds of SpellBomb — think you can beat me?`:
                  `💣 We're playing SpellBomb — jump in before the next game starts!`)+`\n${link}`;
  const copyFallback=()=>{
    if(navigator.clipboard){ navigator.clipboard.writeText(text).then(()=>toast("📋 Challenge copied — send it!")).catch(()=>toast("Copy this: "+link)); }
    else toast("Copy this: "+link);
  };
  if(navigator.share){
    // Some browsers expose navigator.share but reject text-only shares, or the
    // sheet fails to open — fall back to clipboard on any real error. A user who
    // deliberately cancels (AbortError) gets left alone, no surprise clipboard write.
    navigator.share({text}).catch(err=>{ if(!err || err.name!=="AbortError") copyFallback(); });
  } else copyFallback();
});
/* Shareable result card: a canvas-rendered PNG (not just text) summarizing the
   match — winner, top 3, one memorable stat, SpellBomb branding. Web Share
   Level 2 (navigator.canShare with files) posts the image directly to
   whatever the OS share sheet offers; anything else downloads the PNG so it
   can still be shared by hand. */
function drawResultCard(){
  const c=$("resultCardCanvas"); const ctx=c.getContext("2d");
  const W=c.width,H=c.height;
  const stats=LAST_MATCH_STATS||{winnerName:"?",standings:[]};
  const g=ctx.createLinearGradient(0,0,W,H);
  g.addColorStop(0,"#1b1230"); g.addColorStop(1,"#0c0816");
  ctx.fillStyle=g; ctx.fillRect(0,0,W,H);
  ctx.textAlign="center";
  ctx.fillStyle="#ffb703"; ctx.font="900 46px 'Baloo 2',sans-serif";
  ctx.fillText("💣 SpellBomb", W/2, 90);
  ctx.fillStyle="#f6efff"; ctx.font="900 64px 'Baloo 2',sans-serif";
  ctx.fillText(`${stats.winnerName} survived!`, W/2, 200);
  ctx.font="700 30px 'Nunito',sans-serif"; ctx.fillStyle="#a291c9";
  const medals=["🥇","🥈","🥉"];
  const top3=stats.standings.slice(0,3);
  top3.forEach((p,i)=>{
    ctx.fillStyle = i===0 ? "#ffd253" : "#c9bde8";
    ctx.fillText(`${medals[i]} ${p.name}${p.correct?` — ${p.correct} words`:""}`, W/2, 280+i*54);
  });
  if(stats.roundsPlayed || stats.matchDurationMs){
    ctx.fillStyle="#4cc9f0"; ctx.font="700 28px 'Nunito',sans-serif";
    ctx.fillText(`🔄 ${stats.roundsPlayed||"?"} rounds · ⏱️ ${formatMatchDuration(stats.matchDurationMs)}`, W/2, 480);
  }
  ctx.fillStyle="#7c5cff"; ctx.font="800 24px 'Nunito',sans-serif";
  ctx.fillText(location.origin+location.pathname, W/2, H-40);
  return c;
}
$("shareCardBtn")?.addEventListener("click",async()=>{
  if(!LAST_MATCH_STATS){ toast("No match result to share yet."); return; }
  const canvas=drawResultCard();
  canvas.toBlob(async blob=>{
    if(!blob){ toast("Couldn't generate the result card on this browser."); return; }
    const file=new File([blob],"spellbomb-result.png",{type:"image/png"});
    const text=`💣 SpellBomb — ${LAST_MATCH_STATS.winnerName} won!`;
    if(navigator.canShare && navigator.canShare({files:[file]})){
      try{ await navigator.share({files:[file],text,title:"SpellBomb result"}); return; }
      catch(err){ if(err && err.name==="AbortError") return; }
    }
    const url=URL.createObjectURL(blob);
    const a=document.createElement("a"); a.href=url; a.download="spellbomb-result.png";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),4000);
    toast("🖼️ Result card downloaded — share it anywhere!");
  }, "image/png");
});
$("lobbyBtn").addEventListener("click",()=>{ if(IS_HOST) socket.emit("play_again"); stopLobbyCountdown(); showScreen("lobby",{force:true}); });
socket.on("back_to_lobby",()=>{
  stopLobbyCountdown();
  returnToLobby();
});

/* ================= PROGRESSION / META ================= */
/* (state declared at top of script) */

/* ---- browser-side profile memory: everything that matters (coins, LP/stars,
   wins, items, daily streak) is snapshotted to localStorage on every change.
   If the server ever comes back with no record of this pid, the snapshot is
   sent with hello and restored — same browser, same stuff. ---- */
function saveProfileBackup(){
  if(!PROFILE) return;
  try{
    localStorage.setItem("spellbomb_profile_backup", JSON.stringify({
      v:1, at:Date.now(),
      coins:PROFILE.coins, lp:PROFILE.lp, wins:PROFILE.wins,
      gamesPlayed:PROFILE.gamesPlayed, bestStreak:PROFILE.bestStreak, totalCorrect:PROFILE.totalCorrect,
      owned:PROFILE.owned, equipped:PROFILE.equipped,
      daily:{streak:PROFILE.daily&&PROFILE.daily.streak, total:PROFILE.daily&&PROFILE.daily.total,
             bestCorrect:PROFILE.daily&&PROFILE.daily.bestCorrect, lastDate:PROFILE.daily&&PROFILE.daily.lastDate}
    }));
  }catch(e){}
}
function loadProfileBackup(){
  try{ return JSON.parse(localStorage.getItem("spellbomb_profile_backup")||"null"); }catch(e){ return null; }
}
function sendProfileHello(){
  socket.emit("profile_hello",{pid:PID, name:(localStorage.getItem("spellbomb_name")||$("nameInput").value||"").trim(), avatar:selectedAvatar, backup:loadProfileBackup()});
}
/* ---- profile transfer: the PID itself is the transfer code, no server change needed ---- */
function linkProfile(code){
  const clean=String(code||"").trim();
  if(!/^[A-Za-z0-9_-]{6,64}$/.test(clean)){ AudioFX.deny(); toast("That doesn't look like a valid transfer code."); return; }
  if(clean===PID){ toast("That's already this device's profile."); return; }
  if(!window.confirm("This replaces the profile on this device with the one from that code. Your current local coins, LP, and cosmetics on this device will no longer be shown here (they aren't deleted — you can always link back with this device's code first). Continue?")) return;
  if(dailyState) abandonDailyRun();
  PID=clean; localStorage.setItem("spellbomb_pid",PID);
  localStorage.removeItem("spellbomb_name"); // this device's old name belongs to the old profile — don't carry it over
  PROFILE=null; // clear stale UI until the new profile arrives
  socket.emit("profile_hello",{pid:PID}); // no name/avatar override — load the linked profile exactly as it is
  toast("Linking profile…");
}
/* ---- erasure: Settings → "Delete my data" ----
   The other half of the /privacy promise. The server drops the profile and
   anonymises the player out of any frozen leaderboard; this side removes every
   trace the BROWSER was keeping — including spellbomb_profile_backup, which
   exists precisely to resurrect a profile after a server wipe and would
   therefore undo the deletion on the very next load if it survived.

   Two confirms, because it is irreversible and there is no undo, no export and
   no support inbox that can put it back. The reload is what gives them a clean
   new profile instead of a half-erased session. */
function deleteMyData(){
  if(!window.confirm("Delete everything?\n\nThis erases your profile from the server — your name, gold, chests, cosmetics, daily streak, Leader Points and leaderboard history — and clears this browser.\n\nIt cannot be undone.")) return;
  if(!window.confirm("Last check: there is no way to get any of it back.\n\nDelete permanently?")) return;
  socket.emit("delete_my_data");
  toast("Deleting…");
}
socket.on("data_deleted",({ok,error})=>{
  if(!ok){ AudioFX.deny(); toast(error||"Could not delete your data."); return; }
  // Wipe every key this game has ever written, then hard-reload into a fresh
  // profile. Done AFTER the server confirms, so a failed delete never orphans
  // a profile by throwing away the only id that could reach it.
  try{
    for(const k of Object.keys(localStorage)) if(k.toLowerCase().startsWith("spellbomb")) localStorage.removeItem(k);
  }catch(e){}
  window.location.reload();
});
function frameClass(f){ return FRAME_KEYS.includes(f) ? "frame-"+f : ""; }
/* ---- A FRAME PREVIEW IS THE FRAME, AND NOTHING ELSE ----
   A frame is a ring: a border colour and a glow, and that is the entire item.
   Every preview of one used to be drawn as the player's own avatar WEARING it,
   which meant the thing on sale was a 2px rim around a large picture of a face
   — and since the face is the same in all eight cards, eight different frames
   read as eight copies of the same avatar. The ring is what changes, so the
   ring is what the swatch shows: an empty circle carrying only the .frame-*
   rules, with nothing in the middle to look at instead.

   Deliberately NOT .sb-av: that container paints a dark disc, a lit rim and an
   inset shade so an avatar reads as a portrait. All three would be furniture
   competing with the one thing being previewed. The worn case — an avatar on a
   card, in the lobby, on the board — is untouched and still goes through
   AV.avatarMarkup with frameClass, because there the ring IS around a face. */
function frameSwatchHtml(key,{size="",className=""}={}){
  const cls=["frame-swatch", size?"frame-swatch--"+size:"", className, frameClass(key)]
    .filter(Boolean).join(" ");
  return `<span class="${cls}" aria-hidden="true"></span>`;
}
function findShopItem(id){
  if(!CATALOG) return null;
  for(const k of ["avatars","frames","bombs","arrows","backgrounds","emotes"]){ const hit=(CATALOG[k]||[]).find(i=>i.id===id); if(hit) return hit; }
  return null;
}
function ownsItem(it){
  if(!PROFILE||!it) return false;
  if(it.type==="emote") return emoteUnlockedClient(it.id); // emotes: "owned" = unlocked by playing
  const key={avatar:"avatars",frame:"frames",bomb:"bombs",arrow:"arrows",background:"backgrounds"}[it.type];
  return (PROFILE.owned[key]||[]).includes(it.id);
}
/* ---------------- prize cosmetics ----------------
   Titles, badges, fuse colours, pass trails, explosion palettes,
   victory flourishes, lobby entrances and announcer packs. They are earned
   from Reward Drops only (see lib/reward-catalog.js) and never bought, so
   they live in their own catalog list — CATALOG.prizes — alongside the shop's.

   THE ONE RULE THIS FILE ENFORCES: art is DATA, never markup. Each catalog
   entry carries a tiny token — a colour, a gradient pair, an animation name,
   a glyph — and everything below turns that into a CSS custom property, a
   known class name, or escaped text. Nothing from the server is ever written
   into the DOM as HTML, which is why a compromised catalog entry can change
   a colour and nothing else.

   Every surface resolves through the SAME lookup, so a prize looks identical
   on a player card, a leaderboard row and the profile hero without any of
   them knowing what the others do. */
const PRIZE_SLOTS=["title","badge","fuse","trail","boom","victory","entrance","announcer"];
/* Slot -> the PROFILE.owned array it lands in. Mirrors PRIZE_CATEGORY on the
   server; asserted against the shipped catalog by test/prizes.test.js. */
const PRIZE_OWNED_KEY={title:"titles",badge:"badges",fuse:"fuses",
  trail:"trails",boom:"booms",victory:"victories",entrance:"entrances",announcer:"announcers"};
function prizeDefault(slot){
  const d=(CATALOG&&CATALOG.prizeDefaults)||null;
  return (d&&d[slot]) || (slot==="title"||slot==="badge" ? "none" : "classic");
}
/** The catalog entry wearing `key` in `slot`, or null for the default/unknown. */
function prizeItem(slot,key){
  if(!CATALOG||!key||key===prizeDefault(slot)) return null;
  return (CATALOG.prizes||[]).find(p=>p.type===slot && p.key===key) || null;
}
function prizeArtOf(slot,key){ const it=prizeItem(slot,key); return (it&&it.art)||null; }
/** What THIS player has equipped in a slot (for the local-only cosmetics). */
function myPrizeKey(slot){ return (PROFILE&&PROFILE.equipped&&PROFILE.equipped[slot]) || prizeDefault(slot); }
/** Every prize this profile owns in a slot, catalog order. */
function ownedPrizes(slot){
  const ids=(PROFILE&&PROFILE.owned&&PROFILE.owned[PRIZE_OWNED_KEY[slot]])||[];
  return (CATALOG&&CATALOG.prizes||[]).filter(p=>p.type===slot && ids.includes(p.id));
}
function allPrizes(){ return (CATALOG&&CATALOG.prizes)||[]; }
function ownsPrize(it){
  const ids=(PROFILE&&PROFILE.owned&&PROFILE.owned[PRIZE_OWNED_KEY[it.type]])||[];
  return ids.includes(it.id);
}
/* `hidden` prizes are the joke ones (MADE OF GLASS, Bomb Skull, The Goat) —
   the same rule the secret backgrounds follow: never advertised, only ever
   revealed by turning up in your inventory. Listing them would turn the
   surprise into a checklist. */
function prizeVisible(it){ return !it.hidden || ownsPrize(it); }
/** Plain-language answer to "how do I get this?", from the pool alone. */
const PRIZE_SOURCE={ ladder:"Leaderboard placement", feat:"Achievement", chest:"Found in a chest", season:"Seasonal event" };
function prizeSourceLabel(it){ return PRIZE_SOURCE[it.pool]||"Reward"; }
/* Colours reach the DOM through a style attribute, so they are validated as
   literal CSS colour LITERALS first — a hex triplet or an rgb()/rgba() of
   plain numbers. Anything else (a url(), a var(), a stray semicolon) falls
   back rather than being written out. Same rule the Reward Drops page uses. */
function pzColor(v,fallback){
  const s=String(v||"").trim();
  if(/^#[0-9a-f]{3,8}$/i.test(s)) return s;
  if(/^rgba?\(\s*[\d.]+\s*,\s*[\d.]+\s*,\s*[\d.]+\s*(,\s*[\d.]+\s*)?\)$/i.test(s)) return s;
  return fallback;
}
/* Animation names are a closed set, not free text: the value becomes a class
   name, so an unknown one has to resolve to "no animation" rather than to a
   class somebody else defined. */
const ENTRANCE_ANIMS=["descend","slide","ignite","fade","boot"];
/* Set (or clear) a CSS custom property — clearing matters as much as setting,
   because a player card is reused for the life of the match and an unequipped
   cosmetic has to actually leave. */
function pzVar(el,name,value){ if(!el) return; if(value) el.style.setProperty(name,value); else el.style.removeProperty(name); }

/* ---- the name block: title + badge ----
   These three always render together, on every surface that shows a name, so
   they are built by one function and the surfaces differ only in class. */
function prizeNameHtml(p,{name,suffix=""}={}){
  const badge=prizeBadgeHtml(p);
  return '<span class="pz-name-text">'+escapeHtml(name||"")+suffix+"</span>"+badge;
}
function prizeBadgeHtml(p){
  const art=prizeArtOf("badge",p&&p.badge);
  const glyph=art&&art.glyph;
  if(!glyph) return "";
  const it=prizeItem("badge",p.badge);
  return '<span class="pz-badge" title="'+escapeHtml((it&&it.name)||"")+'">'+escapeHtml(glyph)+"</span>";
}
function prizeTitleHtml(p){
  const it=prizeItem("title",p&&p.title);
  if(!it) return "";
  return '<span class="pz-title" style="--pz-title:'+pzColor(it.art&&it.art.color,"#cbd5e1")+'"'+
    ' title="'+escapeHtml(it.flavor||"")+'">'+escapeHtml(it.name)+"</span>";
}

/* emoteState is DERIVED server-side (single source of truth) and shipped on
   every profile payload — the client never re-implements unlock rules. */
function emoteUnlockedClient(id){ return !!(PROFILE && PROFILE.emoteState && PROFILE.emoteState.unlocked.includes(id)); }
function equippedEmoteIds(){ return (PROFILE && PROFILE.emoteState && PROFILE.emoteState.equipped) || []; }
function maxEquippedEmotes(){ return (PROFILE && PROFILE.emoteState && PROFILE.emoteState.max) || 3; }
/* The bomb skin is a per-viewer preference now, not something the room agrees
   on: it renders from YOUR OWN equipped bomb, on your own screen, regardless
   of who's holding it or what anyone else owns. Nobody else's client is
   affected by what you have equipped, and you never see anyone else's pick —
   there is no more "the lobby's fanciest bomb wins" flex. */
function myBombSkin(){
  const k = PROFILE && PROFILE.equipped && PROFILE.equipped.bomb;
  return (k && k!=="classic" && BOMB_KEYS.includes(k)) ? k : null;
}
function applyHolderCosmetics(state, holderId){
  const hid = holderId || (state&&state.holder); if(!state) return;
  const hp = state.players.find(p=>p.id===hid);
  const bw=$("bombWrap"), svg=$("passArrowSvg");
  const mine=myBombSkin();
  if(bw){ BOMB_KEYS.forEach(k=>bw.classList.remove("bombskin-"+k)); if(mine) bw.classList.add("bombskin-"+mine); }
  applyFuseCosmetic(hp);
  // Mid-pass the arrow is still fading out in the last holder's skin; landHandoff dresses it.
  if(svg && !(HANDOFF && !isEveryoneTurn)) paintArrowCosmetics(hp);
}
function paintArrowCosmetics(hp){
  const svg=$("passArrowSvg"); if(!svg) return;
  ARROW_KEYS.forEach(k=>svg.classList.remove("arrowskin-"+k)); if(hp && ARROW_KEYS.includes(hp.arrowSkin)) svg.classList.add("arrowskin-"+hp.arrowSkin);
  applyTrailCosmetic(svg,hp);
}
/* A trail is the rarer, earned version of an arrow skin, so it wins when both
   are equipped: the vars land on the same element the arrowskin-* class sits
   on, and the stylesheet's [data-trail] rules outrank the skin's. */
function applyTrailCosmetic(svg,holderPlayer){
  if(!svg) return;
  const art=prizeArtOf("trail",holderPlayer&&holderPlayer.trail);
  if(!art){ svg.removeAttribute("data-trail"); pzVar(svg,"--pz-trail-from",null); pzVar(svg,"--pz-trail-to",null); return; }
  svg.setAttribute("data-trail","on");
  pzVar(svg,"--pz-trail-from",pzColor(art.from,"#ffd166"));
  pzVar(svg,"--pz-trail-to",pzColor(art.to,"#ff4d6d"));
}
/* The explosion belongs to whoever just blew up, so the palette is theirs —
   the same rule the fuse follows. Applied to the flash overlay right before
   the animation is (re)started, so it is in place for the very first frame. */
function applyBoomCosmetic(playerId){
  const fl=$("boomFlash"); if(!fl) return;
  const p=ROOM&&ROOM.players&&ROOM.players.find(pl=>pl.id===playerId);
  const art=prizeArtOf("boom",p&&p.boom);
  pzVar(fl,"--pz-boom-a", art?pzColor(art.a,null):null);
  pzVar(fl,"--pz-boom-b", art?pzColor(art.b,null):null);
  pzVar(fl,"--pz-boom-c", art?pzColor(art.c,null):null);
}

/* ---- header ---- */
function renderHeader(){
  if(!PROFILE) return;
  const c=$("headerCoinsVal"), l=$("headerLpVal");
  const prevC=parseInt(String(c.textContent).replace(/\D/g,""))||0, prevL=parseInt(String(l.textContent).replace(/\D/g,""))||0;
  const spent = PROFILE.coins < prevC ? prevC - PROFILE.coins : 0;
  // Gold reaches six figures in the chest economy — group it, or the header pill
  // becomes an unreadable run of digits.
  const group=n=>Math.round(n).toLocaleString("en-US");
  // Gold is the number players actually watch, so it gets the odometer; LP is
  // a small figure where per-digit wheels would read as fussy, so it count-ups.
  if(window.FXE){ FXE.odometer(c,prevC,PROFILE.coins); FXE.countTo(l,prevL,PROFILE.lp); }
  else { c.textContent=group(PROFILE.coins); l.textContent=group(PROFILE.lp); }
  if(PROFILE.coins>prevC){ bumpPill($("headerCoins")); coinFly($("headerCoins"),"+"+(PROFILE.coins-prevC)+" 🪙"); }
  if(PROFILE.lp>prevL){ bumpPill($("headerLp")); coinFly($("headerLp"),"+"+(PROFILE.lp-prevL)+" ⭐"); }
  // Zero-value clutter suppression: hide the ⭐ LP pill until you've earned any.
  const lpPill=$("headerLp"); if(lpPill) lpPill.style.display = (PROFILE.lp>0) ? "" : "none";
}
function bumpPill(el){ if(window.FXE){ FXE.pulse(el); return; } el.classList.remove("bump"); void el.offsetWidth; el.classList.add("bump"); }
/* global leaderboard rank pill — refreshed when profile data changes, throttled */
function requestRank(){
  const now=Date.now();
  if(requestRank._at && now-requestRank._at<2000) return;
  requestRank._at=now;
  socket.emit("my_rank_get");
}
socket.on("my_rank",({rank})=>{
  const el=$("headerRankVal"); if(!el) return;
  const prev=el.textContent;
  el.textContent = rank>0 ? "#"+rank : "—";
  // Zero-value clutter suppression: hide the 🏆 rank pill until you're ranked.
  const pill=$("headerRank"); if(pill) pill.style.display = (rank>0) ? "" : "none";
  if(prev!==el.textContent && prev!=="—") bumpPill($("headerRank"));
});
/* The header pills are ambient readouts you brush past on the way to the
   answer box, which makes them the easiest things on the page to hit by
   accident. During a live round they REFUSE (a toast and a soft deny) instead
   of opening the forfeit question: a mis-tap on a coin count must never be one
   button away from giving up the match. The deliberate route out is the menu,
   which you have to open on purpose. */
$("headerRank")?.addEventListener("click",()=>{ if(matchLockActive()) return matchLockRefused("🔒 The ladder isn't going anywhere — finish the round."); goNav("leaderboard"); });
function coinFly(anchor, text){
  const r=anchor.getBoundingClientRect(), s=document.createElement("div");
  s.className="coin-fly"; s.textContent=text;
  s.style.left=(r.left+r.width/2)+"px"; s.style.top=(r.bottom+6)+"px";
  document.body.appendChild(s); setTimeout(()=>s.remove(),1300);
}
function animateCount(el, from, to, ms=900, prefix="", suffix="", tick="coin"){
  const t0=performance.now(); let lastTick=0, lastCoinAt=0;
  if(tick==="lp") AudioFX.play("leader_points",{vol:.3});
  function step(t){
    // ms is 0 under reduced motion: 0/0 is NaN, which froze the total at "NaN".
    const k=ms>0 ? Math.max(0,Math.min(1,(t-t0)/ms)) : 1, v=Math.round(from+(to-from)*(1-Math.pow(1-k,3)));
    el.textContent=prefix+v+suffix;
    /* A soft trickle while the number climbs: at most one coin every 90ms,
       getting quieter as the count settles. It used to fire every third
       value on every frame, which on a big payout was a wall of coins. */
    if(tick==="coin" && v!==lastTick && t-lastCoinAt>=90){ AudioFX.playV("coin",{vol:.16*(1-k*.6)}); lastCoinAt=t; lastTick=v; }
    if(k<1) requestAnimationFrame(step);
  }
  requestAnimationFrame(step);
}

/* ---- nav ---- */
function navOpen(open){
  const wasOpen=$("navSheet").classList.contains("open");
  $("navSheet").classList.toggle("open",open);
  $("navVeil").classList.toggle("show",open);
  $("menuBtn").setAttribute("aria-expanded",open?"true":"false");
  if(open!==wasOpen) AudioFX.play(open?"ui_dropdown_open":"ui_dropdown_close",{vol:.22,lp:4200});
}
$("menuBtn").addEventListener("click",()=>navOpen(!$("navSheet").classList.contains("open")));
$("navVeil").addEventListener("click",()=>navOpen(false));
$("headerLogo").addEventListener("click",()=>{ navOpen(false); goNav("rooms"); });
/* The wordmark inside the open menu goes HOME — the front door, not "back to
   whatever room you were in". Your seat is NOT given up: the room is still
   yours and the "Return to game" chip stays on screen (see updateReturnChip),
   so this is a look around, not a walkout. */
$("navHome")?.addEventListener("click",()=>{ AudioFX.ensure(); navOpen(false); if(matchLockActive()) return askQuitMatch("home"); showScreen("home"); });
/* The header pills are the one place that still says a flat no during a round,
   and deliberately so: they sit in the top bar over the arena, they are the
   easiest thing on the screen to catch with a thumb by accident, and a
   mis-tap that puts "leave & forfeit" one press away from a live match is a
   worse outcome than any amount of tidiness. The MENU is where somebody who
   means to leave goes, and the menu asks. */
$("headerCoins").addEventListener("click",()=>{ if(matchLockActive()) return matchLockRefused("🔒 The shop is open after the match — the round is live."); goNav("shop"); });
$("headerLp").addEventListener("click",()=>{ if(matchLockActive()) return matchLockRefused("🔒 Locked into the round — your profile is right here when it's over."); goNav("profile"); });
document.querySelectorAll(".nav-item").forEach(b=>b.addEventListener("click",()=>{ AudioFX.ensure(); goNav(b.dataset.nav); }));
/* Give the seat up for good. Used by every walk-out there is: opening the
   Daily, a spectator stopping watching, and forfeiting a live round. The
   `forfeit` flag is only about what the room is TOLD — the server does the
   same thing to the seat either way, but "🏳️ Ana forfeited" and "👋 Ana left"
   are different pieces of news to the six people still playing. */
function leaveRoomForDaily(opts){
  socket.emit("leave_room", { forfeit: !!(opts && opts.forfeit) });
  // Local teardown mirrors what a fresh page would look like: no room, no seat.
  ROOM=null; IS_HOST=false; IS_SPECTATOR=false; myTurn=false; isEveryoneTurn=false; typingOpen=false;
  currentHolderId=null; deadline=null; turnTimerActive=false; lastKnownRound=null;
  resetLobbyEntrances();   // a fresh room is a fresh arrival for everybody in it
  TickEngine.stop();
  stopEsTimer();           // no room, no round, no countdown still drawing
  clearRoundTimer();
  sessionStorage.removeItem("spellbomb_room");
  document.body.classList.remove("spectating");
  clearTurnVisuals();
  syncMatchLockUi();     // no room, no lock — release the nav in the same breath
  updateReturnChip();
}
/* Forfeiting IS leaving: there is no version of this where you keep the seat
   and skip the round. Kept as its own name because that is what the button
   says, and because the room deserves to hear it as a forfeit. */
function quitLiveMatch(){
  const wasRunning=matchLockActive();
  leaveRoomForDaily({forfeit:wasRunning});
  if(wasRunning){ AudioFX.play("lose_sting",{vol:.22}); toast("🏳️ You left the match — the round went on without you."); }
}
/* Spectators previously had no direct way to stop watching — the only path
   that actually called leave_room was opening Daily Challenge, a non-obvious
   detour for someone who just wants back to the home screen. */
$("stopWatchingBtn")?.addEventListener("click",()=>{
  leaveRoomForDaily();
  history.replaceState(null,"",location.pathname);
  showScreen("home");
  toast("👋 You stopped watching.");
});
function goNav(name){
  navOpen(false);
  // "Rooms" is the way BACK to whatever you are in, so it is never blocked —
  // and it now reads the room's own mode, because a Word Rush player sent to
  // the bomb arena arrives at an empty board with somebody else's match on it.
  if(name==="rooms"){ showScreen(ROOM ? (ROOM.running ? liveScreenName() : "lobby") : "home"); return; }
  /* Every other destination during a live round is a walk-out, and it gets
     asked as one — once, in the room's own voice, with "keep playing" as the
     answer under your thumb. Answering "leave" resumes the journey from
     onQuitMatchConfirmed(), so the trip you started is the trip you finish. */
  if(matchLockActive()){ askQuitMatch(name); return; }
  // Daily is a solo mode: opening it LEAVES your current room entirely (your seat
  // is released so the game isn't held up waiting on you). A lobby seat is not a
  // live round, so this one just goes — the ask above already covered the round.
  if(name==="daily" && CURRENT_SCREEN!=="daily" && ROOM) leaveRoomForDaily();
  showScreen(name);
}
/* ---- the forfeit dialog's two answers ---- */
function onQuitMatchConfirmed(){
  const dest=quitMatchDest||"home";
  closeQuitMatch();
  quitLiveMatch();
  // ROOM is null by now, so the lock is already off and this is an ordinary nav.
  goNav(dest);
}
/* Saying no puts you straight back to work: the answer box takes the keyboard
   again without a second tap, which on a phone is the difference between
   answering the question and losing the word you were in the middle of. */
function stayInMatch(){
  const wasOpen=$("quitMatchOverlay")?.classList.contains("show");
  closeQuitMatch();
  if(!wasOpen) return;
  AudioFX.play("ui_click",{vol:.2});
  if(matchLockActive() && CURRENT_SCREEN==="game" && typeof focusAnswer==="function") focusAnswer();
}
$("quitMatchStay")?.addEventListener("click",stayInMatch);
$("quitMatchGo")?.addEventListener("click",onQuitMatchConfirmed);
$("quitMatchOverlay")?.addEventListener("click",e=>{ if(e.target===$("quitMatchOverlay")) stayInMatch(); });
/* Escape is the safe answer, matching every other overlay in the game. */
document.addEventListener("keydown",e=>{
  if(e.key==="Escape" && $("quitMatchOverlay")?.classList.contains("show")){ e.preventDefault(); stayInMatch(); }
});
/* Closing the tab mid-round is the same walk-out by another door. The browser
   only lets us ask, and only when the player has actually interacted with the
   page — which by definition they have, because they are typing words into it.
   A reload does resume the seat, so this exists for the accidental ⌘W, not to
   nag: it is armed ONLY while a seated match is running. */
window.addEventListener("beforeunload",e=>{
  if(!matchLockActive()) return;
  e.preventDefault();
  e.returnValue="";       // legacy browsers still want a truthy return value
  return "";
});
/* Paint the lock. Deliberately almost nothing: the body flag the few remaining
   locked styles hang off, and the note at the foot of the menu.

   The menu used to grey out seven of its eight rows, drop a padlock on each of
   them and then explain the padlocks in a paragraph underneath. That is three
   pieces of furniture for one fact, and it made the whole menu look broken
   while a match was running — a player mid-round would open it and find the
   app apparently half-dead. The rows are ordinary rows now. Tapping one asks
   the forfeit question (see goNav → askQuitMatch) and answering "leave"
   finishes the trip you started; the note at the bottom is the only thing that
   says a round is in progress, which is all that ever needed saying.

   aria-disabled is gone with the padlocks for the same reason: the rows are
   NOT disabled — every one of them leads somewhere — and telling a screen
   reader otherwise was a lie about a control that answers. */
function syncMatchLockUi(){
  const locked=matchLockActive();
  document.body.classList.toggle("match-locked",locked);
  document.querySelectorAll(".nav-item").forEach(b=>{
    b.classList.remove("locked");
    b.removeAttribute("aria-disabled");
  });
  const note=$("navLockNote"); if(note) note.classList.toggle("show",locked);
}
$("returnChip").addEventListener("click",()=>goNav("rooms"));
function updateReturnChip(){
  const active=document.querySelector(".screen.active"); if(!active) return;
  const name=active.id.replace("screen-","");
  // "home" counts: the menu's wordmark can drop you on the front door while
  // you still hold a seat, and without this the way back would vanish.
  const show = !!ROOM && (name==="home" || NAV_SCREENS.includes(name));
  $("returnChip").classList.toggle("show",show);
  if(show) $("returnChip").textContent = ROOM.running ? "💣 Return to game" : "🎮 Return to lobby";
}
function onScreenShown(name){
  navOpen(false);
  // Coming back to the arena mid-round repaints the Everyone Spells bar at
  // once, from the deadline it already holds, rather than waiting up to a frame
  // to show a stale width. Deliberately NO deadline argument: the round is
  // already running and its clock must not be restarted by walking back in.
  if(name==="game" && isEveryoneTurn) startEsTimer();
  // The typing readout only exists on the arena screen; walking back in has to
  // repaint it, and walking out has to stop its ticker rather than leave a
  // 180 ms interval running behind the shop.
  if(name==="game") paintTypeMeter(); else tmStop();
  // The lobby panels skip painting while they're hidden (see paintLobby) —
  // this is the one paint that matters, on the way in.
  if(name==="lobby" && lobbyDirty) paintLobby();
  document.querySelectorAll(".nav-item").forEach(b=>b.classList.toggle("on", b.dataset.nav===name || (b.dataset.nav==="rooms" && ["home","lobby","game","over","rush","rush-over"].includes(name))));
  syncMatchLockUi();
  updateReturnChip();
  renderRoundTimer();
  updateMusic();
  if(window._screenSeen){ // no sound on first paint
    /* Every screen arrives differently. The page-open whoosh stays underneath
       as the "a screen moved" cue — quietly, because the scored arrival on top
       of it is the part that says WHICH screen you arrived at.

       The gameplay screens are deliberately left out: the arena, the results
       and Word Rush all announce themselves through what is happening on them,
       and a nav jingle on top of a countdown is one cue too many. */
    const back=name==="home";
    if(name==="leaderboard"){ AudioFX.travel(back,.8); AudioFX.leaderboardOpen(); }
    else if(SCORED_ARRIVALS.has(name)){
      AudioFX.travel(back,name==="settings"?.6:.8);
      AudioFX.screenArrive(name);
    }
    else AudioFX.travel(back,1.2);
  }
  window._screenSeen=true;
  if(name==="leaderboard") loadLeaderboard();
  /* Rewards had NO entry hook at all — the screen only ever had data if a
     push happened to arrive first, which is why it so often looked empty.
     Opening it now always asks the server for a fresh settlement. */
  if(name==="drops") Drops.open();
  /* One screen, two modes: opening the Daily asks for today's Daily AND the
     Gauntlet summary, because the Gauntlet is a section of this page now and
     arriving to a blank one while the socket answers is the shape of bug the
     Rewards screen used to have. */
  if(name==="daily"){ socket.emit("daily_get"); socket.emit("gauntlet_get"); renderGauntlet(); }
  if(name==="shop"){ renderShop({enter:true}); if(window.FXE && FXE.shopScroll) FXE.shopScroll(); }
  if(name==="profile") renderProfile();
  if(name==="words") loadWords();
  if(name==="about") renderPatchNotes();   // the update log lives at the bottom of About
  if(name==="settings" && window.FXE){
    renderLivingBgStatus();
    if(!unsubBgStatus) unsubBgStatus=FXE.onStatusChange(renderLivingBgStatus);
  }
}

/* ---- music (looping tracks, crossfaded per scene) ----
   Track map + per-track normalization gains + the state machine live in
   audio-core.js (SBAudioCore) so tests pin every number. This manager only
   owns the HTMLAudio pool, crossfades, ducking ramps, and mobile resume.
   music = master × musicVol × trackGain × duck — always beneath the voice. */
const Music=(()=>{
  const CORE=window.SBAudioCore;
  const TRACKS=CORE.MUSIC_TRACKS;
  const pool={}; let cur=null, curKey=null, wantKey="menu", fadeIv=null, duckIv=null, unlocked=false;
  let musicOn=localStorage.getItem("spellbomb_music_on")!=="off";
  // Default is ~22% of the music slider's range (0.12 of 0–0.55) — the old flat
  // 0.16 sat on top of the spoken words. ONLY applies when there is no saved
  // value: a user's own choice (including an explicit 0) is never overwritten.
  let musicVol = CORE.resolveMusicVol(localStorage.getItem("spellbomb_music_vol"), window.IS_MOBILE);
  let duck=1, duckGoal=1;
  function targetFor(key){
    if(!key || !TRACKS[key]) return 0;
    return CORE.musicTarget({master:MASTER_VOLUME, musicVol, trackGain:TRACKS[key].gain, musicOn, muted:MUTED, duck});
  }
  function el(key){ if(!pool[key]){ const a=new Audio(TRACKS[key].src); a.loop=true; a.preload="auto"; a._k=key; pool[key]=a; } return pool[key]; }
  /* Set an element's audible level through the working knob for this device:
     Web Audio gain when a context exists (the only knob iOS honors — element
     volume is read-only there), element volume otherwise. */
  function applyLevel(a,level){
    if(!a) return;
    AudioFX.wireMedia(a);
    SBAudioCore.applyMusicLevel({gain:a._sbGain||null, el:a}, level);
  }
  function crossfade(next){
    const old=cur; cur=next; curKey=next?next._k:null;
    clearInterval(fadeIv); fadeIv=null;
    if(next && next.paused){ applyLevel(next,0); next.play().catch(()=>{}); }
    const oldKey=old?old._k:null;
    let t=0;
    fadeIv=setInterval(()=>{
      t+=80; const k=Math.min(1,t/700);
      if(next) applyLevel(next,targetFor(curKey)*k);
      if(old && old!==next) applyLevel(old,Math.max(0,targetFor(oldKey)*(1-k)));
      if(k>=1){ clearInterval(fadeIv); fadeIv=null; if(old&&old!==next){ old.pause(); old.currentTime=0; } if(next) applyLevel(next,targetFor(curKey)); }
    },80);
  }
  function set(key){
    wantKey=key;
    if(!unlocked) return;
    if(!musicOn || MUTED){ if(cur) crossfade(null); return; }
    // Same key already playing → just retune the volume. NEVER restart or
    // duplicate the element — routine bomb passes and state broadcasts land here.
    if(curKey===key && cur && !cur.paused){ if(!fadeIv) applyLevel(cur,targetFor(curKey)); return; }
    crossfade(el(key));
  }
  function refresh(){ if(!unlocked) return; if(!musicOn||MUTED){ if(cur) crossfade(null); } else set(wantKey); }
  function unlock(){ if(unlocked) return; unlocked=true; AudioFX.ensure(); set(wantKey); }
  /* Speech ducking: glide the duck factor so the dip and recovery are smooth. */
  function setDuck(goal){
    duckGoal=Math.max(0,Math.min(1,goal));
    clearInterval(duckIv); duckIv=null;
    const ms = duckGoal<duck ? CORE.DUCK.attackMs : CORE.DUCK.releaseMs;
    const from=duck, delta=duckGoal-from;
    if(Math.abs(delta)<.001){ duck=duckGoal; if(cur&&!fadeIv) applyLevel(cur,targetFor(curKey)); return; }
    let t=0;
    duckIv=setInterval(()=>{
      t+=50; const k=Math.min(1,t/ms);
      duck=from+delta*k;
      if(cur&&!fadeIv) applyLevel(cur,targetFor(curKey));
      if(k>=1){ clearInterval(duckIv); duckIv=null; duck=duckGoal; }
    },50);
  }
  /* Mobile background/foreground: browsers pause HTMLAudio on backgrounding
     and won't always resume it — restart the wanted track explicitly. */
  function resume(){
    if(!unlocked || !musicOn || MUTED) return;
    if(cur && cur.paused && targetFor(curKey)>0){ applyLevel(cur,targetFor(curKey)); cur.play().catch(()=>{}); }
    else refresh();
  }
  return { set, refresh, unlock, setDuck, resume,
    isOn:()=>musicOn, setOn(v){ musicOn=v; localStorage.setItem("spellbomb_music_on",v?"on":"off"); refresh(); },
    current:()=>curKey, wanted:()=>wantKey, duckLevel:()=>duck,
    // Effective playing level (gain node when wired, element volume otherwise) — read-only, for QA/diagnostics.
    level:()=>cur ? (cur._sbGain ? cur._sbGain.gain.value : cur.volume) : 0,
    usingGain:()=>!!(cur&&cur._sbGain),
    vol:()=>musicVol, setVol(v){ const n=parseFloat(v); musicVol=Math.max(0,Math.min(CORE.MUSIC_VOL_MAX,Number.isFinite(n)?n:musicVol)); localStorage.setItem("spellbomb_music_vol",String(musicVol)); if(cur&&!fadeIv) applyLevel(cur,targetFor(curKey)); } };
})();
window.Music = Music;
/* First-ever visit hears the tutorial track on home; once you've been in a
   room the home screen switches to the regular menu theme for good. */
let SEEN_LOBBY = localStorage.getItem("spellbomb_played")==="1";
function markPlayed(){ if(!SEEN_LOBBY){ SEEN_LOBBY=true; localStorage.setItem("spellbomb_played","1"); } }
let LAST_GAME_WON=false;
function updateMusic(){
  const active=document.querySelector(".screen.active"); if(!active) return;
  const name=active.id.replace("screen-","");
  Music.set(SBAudioCore.pickMusicKey({
    screen:name,
    // The last ten seconds of a Word Rush round get the finals track. The flag
    // is read off the live mode state rather than recomputed here, so the
    // music and the red screen are driven by the same number.
    rushFinal: !!(window.WordRush && WordRush.state && WordRush.state.phase==="live"
      && WordRush.state.endsAt - (Date.now()+WordRush.state.skew) <= 10000),
    dailyActive: typeof dailyState!=="undefined" && !!dailyState,
    room: ROOM ? {running:!!ROOM.running, tier:ROOM.tier, alive:ROOM.players.filter(p=>p.alive).length, total:ROOM.players.length} : null,
    meWon: LAST_GAME_WON,
    newPlayer: !SEEN_LOBBY
  }));
}
document.addEventListener("click",()=>Music.unlock(),{once:true,capture:true});
/* ---- state-diff sounds: lobby joins, game start, rounds, tiers, duels, eliminations ---- */
const TIER_ORDER={Easy:0,Medium:1,Hard:2,Evil:3};
let finalTwoPlayed=false;
function soundDiff(prev,state){
  if(!prev || prev.code!==state.code) return;
  // lobby fills and empties
  if(!state.running && !prev.running){
    if(state.players.length>prev.players.length) AudioFX.playV("lobby_player_join",{vol:.26});
    else if(state.players.length<prev.players.length) AudioFX.play("lobby_player_leave",{vol:.22});
  }
  // game starts
  if(state.running && !prev.running){ finalTwoPlayed=false; AudioFX.play("game_start",{vol:.42}); }
  if(state.running && prev.running){
    // new round
    if(state.round>prev.round) AudioFX.play("new_round",{vol:.22});
    // difficulty shifts
    const pt=TIER_ORDER[prev.tier]??0, nt=TIER_ORDER[state.tier]??0;
    if(nt>pt) AudioFX.tierChange(true);
    else if(nt<pt) AudioFX.play("difficulty_down",{vol:.2});
    // final two standoff
    const alive=state.players.filter(p=>p.alive).length, prevAlive=prev.players.filter(p=>p.alive).length;
    if(!finalTwoPlayed && state.players.length>2 && alive===2 && prevAlive>2){ finalTwoPlayed=true; AudioFX.play("final_two",{vol:.35,when:.4}); }
    // my elimination / my survival of someone else's boom
    const meNow=state.players.find(p=>p.id===ME), mePrev=prev.players.find(p=>p.id===ME);
    if(mePrev && meNow && mePrev.alive && !meNow.alive) AudioFX.play("player_eliminated",{vol:.35,when:.9});
    else if(meNow && meNow.alive && prevAlive>alive) AudioFX.play("player_survive",{vol:.25,when:1.1});
  }
}
function equipSound(type){
  const m={avatar:"equip_avatar",arrow:"equip_arrow",bomb:"equip_bomb_skin",frame:"ui_success",background:"ui_success"};
  AudioFX.play(m[type]||"ui_success",{vol:.65});
}
/* ---- per-letter micro feedback while spelling (client knows the word for TTS) ---- */
["answerInput","dailyInput"].forEach(id=>{
  const el=$(id); if(!el) return;
  el.addEventListener("input",()=>{
    // Drop accidental non-letter keypresses here too (covers dailyInput; the
    // multiplayer box also strips in its own handler, so this is a harmless
    // second pass for it).
    const cleaned=stripToLetters(el.value);
    if(cleaned!==el.value){ const at=el.selectionStart; el.value=cleaned; try{el.setSelectionRange(at-1,at-1);}catch(e){} }
    // The daily keeps its word scoped inside dailyState (never on window);
    // multiplayer still uses window.CURRENT_WORD, which is holder-only now.
    const target = el.id==="dailyInput" ? (dailyState && dailyState.word) : window.CURRENT_WORD;
    if(!target) return;
    if(el.id==="answerInput" && !myTurn && !isEveryoneTurn) return;
    const v=foldAnswer(el.value); if(!v) return;
    // Same folding the server grades with (normalizeAnswer in server.js) — the
    // accented Spanish words are accepted without their accents, so the typing
    // feedback must not call a correct prefix wrong.
    if(foldAnswer(target).startsWith(v)) AudioFX.playV("letter_correct",{vol:.16});
    else AudioFX.play("letter_wrong",{vol:.16});
  });
});
/* ---- soft hover blips on desktop pointers ---- */
if(matchMedia("(hover: hover) and (pointer: fine)").matches){
  let lastHover=0;
  document.addEventListener("mouseover",e=>{
    if(!e.target.closest("button")) return;
    // …except on the leaderboard, where a row's hover is a note pitched by
    // rank (AudioFX.leaderboardHover) and the flat blip would double it.
    if(e.target.closest("#lbList,#lbCardSheet")) return;
    const n=performance.now(); if(n-lastHover<90) return; lastHover=n;
    AudioFX.play("ui_hover",{vol:.2});
  },true);
}
$("muteBtn").addEventListener("click",()=>Music.refresh());
$("volumeSlider").addEventListener("input",()=>Music.refresh());
// Mobile browsers fire only "change" (finger lift) for some range interactions —
// funnel it through the same input path so touch slides always land.
$("volumeSlider").addEventListener("change",e=>e.target.dispatchEvent(new Event("input")));

/* ---- profile data ---- */
socket.on("profile_data", ({profile,catalog,economy,freeAvatars,daily,quickResponses,milestones,econWelcome,gauntlet,comeback})=>{
  PROFILE=profile; CATALOG=catalog; FREE_AVIS=freeAvatars; DAILY=daily; QUICKS=quickResponses||QUICKS;
  if(gauntlet){ GA=gauntlet; updateGauntletDot(); }
  if(economy) ECONOMY=economy;
  if(econWelcome) announceEconWelcome(econWelcome);
  if(milestones && milestones.length) queueMilestoneToasts(milestones);
  // The server is the authority on what's equipped — mirror it locally so a
  // second device can't leave this one showing a stale pick.
  if(PROFILE.equipped && PROFILE.equipped.avatar){ selectedAvatar=AV.resolveAvatarId(PROFILE.equipped.avatar); localStorage.setItem("spellbombAvatar",selectedAvatar); }
  // The server's placeholder "Player" never overwrites a name already in the box.
  if(PROFILE.name && !(PROFILE.name==="Player" && $("nameInput") && $("nameInput").value.trim())){ localStorage.setItem("spellbomb_name",PROFILE.name); if($("nameInput")) $("nameInput").value=PROFILE.name; }
  // The announcer is the one prize cosmetic that is heard rather than seen, so
  // it is applied here (with the profile) rather than on a room broadcast —
  // it is yours, on your device, on every screen including the Daily.
  AudioFX.setAnnouncer(prizeArtOf("announcer",myPrizeKey("announcer")));
  renderHeader(); renderAvatarPicker(); updateDailyDot(); requestRank(); saveProfileBackup();
  const active=document.querySelector(".screen.active");
  if(active){ const n=active.id.replace("screen-","");
    if(n==="shop") renderShop(); if(n==="profile") renderProfile(); if(n==="daily") renderDailyIntro(); }
  resumePendingChestOpening();
  /* The welcome-back card comes LAST, on purpose: it is a modal, and it must
     land on a painted screen rather than over a half-built one. */
  if(comeback) showComeback(comeback);
});
socket.on("profile_update", ({profile})=>{ PROFILE=profile; renderHeader(); renderAvatarPicker(); requestRank(); saveProfileBackup();
  AudioFX.setAnnouncer(prizeArtOf("announcer",myPrizeKey("announcer"))); // equipping a pack takes effect on the next call, not the next reload
  if(ROOM) applyHolderCosmetics(ROOM); // re-equipping a bomb skin updates YOUR view immediately, mid-lobby or mid-game
  const active=document.querySelector(".screen.active");
  if(active){ const n=active.id.replace("screen-","");
    if(n==="shop"){ renderShop(); refreshRail(); } if(n==="profile") renderProfile(); }
});
/* Set by updateGauntletDot, read here. A plain flag rather than a call into
   the Gauntlet block, because that block's state lives at the bottom of this
   file behind a `let` — reaching down into it from a function this high up
   would be a temporal-dead-zone throw waiting for the first caller that runs
   before the script finishes. */
let gauntletPending = false;
function updateDailyDot(){
  // The Daily's dot now speaks for the Gauntlet too — see updateGauntletDot.
  $("navDailyDot").classList.toggle("show", (!!DAILY && !DAILY.completedToday) || gauntletPending);
  // Reward drops advertise themselves the same way, from the count the server
  // stamps on every profile push — no extra round trip per screen change.
  if(typeof Drops!=="undefined") Drops.updateDot();
}

/* ---- horizontal scroller: shop category tabs ----
   Drop-in enhancement for a horizontally-overflowing row (see .hscroll-wrap
   in style.css): hides the native scrollbar on `track`, redirects vertical
   wheel/trackpad input into horizontal movement, adds click-and-drag +
   touch panning with a short restrained momentum coast, keyboard arrow
   support, and keeps `prevBtn`/`nextBtn` synced to whether there's more
   content in that direction (disabled/hidden at the ends via the
   hscroll-scrollable/hide-fade-l/hide-fade-r classes on `wrap`).
   A drag past a small pixel threshold is remembered and the very next click
   on `track` is swallowed — this is what stops a scroll-drag that happens
   to end over a button from being misread as a tap on it (the same guard
   that would stop a drag from accidentally "buying" an item, if this were
   ever wrapped around a row of shop items instead of tabs). */
function initHScroll(track, wrap, prevBtn, nextBtn){
  if(!track || !wrap) return;
  const reduceMotion = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  let isDown=false, dragged=false, startX=0, startScroll=0, vel=0, lastX=0, lastT=0, momentumRAF=null;

  function updateEdges(){
    const max = track.scrollWidth - track.clientWidth;
    const scrollable = max > 2;
    wrap.classList.toggle("hscroll-scrollable", scrollable);
    wrap.classList.toggle("hide-fade-l", track.scrollLeft <= 1);
    wrap.classList.toggle("hide-fade-r", track.scrollLeft >= max - 1);
    if(prevBtn) prevBtn.disabled = !scrollable || track.scrollLeft <= 1;
    if(nextBtn) nextBtn.disabled = !scrollable || track.scrollLeft >= max - 1;
  }
  const step = () => Math.max(120, Math.round(track.clientWidth * 0.7));
  prevBtn?.addEventListener("click", () => track.scrollBy({ left: -step(), behavior: reduceMotion ? "auto" : "smooth" }));
  nextBtn?.addEventListener("click", () => track.scrollBy({ left: step(), behavior: reduceMotion ? "auto" : "smooth" }));

  track.addEventListener("wheel", e => {
    // Only hijack a mostly-vertical wheel/trackpad gesture, and only when
    // there's actually somewhere horizontal to go — a genuinely horizontal
    // trackpad swipe or a page pinch-zoom passes straight through.
    if(Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
    if(track.scrollWidth - track.clientWidth <= 2) return;
    e.preventDefault();
    track.scrollLeft += e.deltaY;
  }, { passive: false });

  function cancelMomentum(){ if(momentumRAF){ cancelAnimationFrame(momentumRAF); momentumRAF=null; } }
  function pointerX(e){ return e.touches ? e.touches[0].clientX : e.clientX; }
  function onDown(e){
    isDown=true; dragged=false; cancelMomentum();
    startX=pointerX(e); startScroll=track.scrollLeft; lastX=startX; lastT=performance.now(); vel=0;
    track.classList.add("dragging");
  }
  function onMove(e){
    if(!isDown) return;
    const x=pointerX(e), dx=x-startX;
    if(Math.abs(dx) > 6) dragged=true;
    if(dragged && e.cancelable) e.preventDefault();
    track.scrollLeft = startScroll - dx;
    const t=performance.now(), dt=t-lastT;
    if(dt>0){ vel=(x-lastX)/dt; lastX=x; lastT=t; }
  }
  function onUp(){
    if(!isDown) return;
    isDown=false; track.classList.remove("dragging");
    if(dragged){
      if(!reduceMotion && Math.abs(vel)>0.05){
        // A few frames of decay — a restrained coast, not a physics sim.
        let v=vel*16;
        const coast=()=>{
          v*=0.92; track.scrollLeft-=v;
          momentumRAF = Math.abs(v)>0.5 ? requestAnimationFrame(coast) : null;
        };
        momentumRAF=requestAnimationFrame(coast);
      }
      // Swallow the click a browser fires right after a drag release, so
      // releasing over a tab never fires it as a stray tap.
      const swallow=ev=>{ ev.stopPropagation(); ev.preventDefault(); };
      track.addEventListener("click", swallow, { capture:true, once:true });
      setTimeout(()=>track.removeEventListener("click", swallow, { capture:true }), 0);
    }
  }
  track.addEventListener("mousedown", onDown);
  window.addEventListener("mousemove", onMove);
  window.addEventListener("mouseup", onUp);
  track.addEventListener("touchstart", onDown, { passive:true });
  track.addEventListener("touchmove", onMove, { passive:false });
  track.addEventListener("touchend", onUp);
  track.addEventListener("keydown", e=>{
    if(e.key==="ArrowRight"){ track.scrollBy({ left:step(), behavior: reduceMotion?"auto":"smooth" }); e.preventDefault(); }
    else if(e.key==="ArrowLeft"){ track.scrollBy({ left:-step(), behavior: reduceMotion?"auto":"smooth" }); e.preventDefault(); }
  });
  track.addEventListener("scroll", updateEdges, { passive:true });
  window.addEventListener("resize", updateEdges);
  updateEdges();
  return { updateEdges };
}

/* ---- shop & collection browser ----
   One screen, nine tabs, one renderer. Every tab is a filtered projection of
   the same catalog + the same server-sent economy table, so a price, an odd
   or an acquisition rule can only ever be stated one way.

   Interaction model (V7): a card is a PREVIEW, never a purchase. Tapping a
   card anywhere opens its detail panel; only the explicit Buy / Equip button
   on the card acts directly. That is what makes drag-to-scroll safe — there
   is no "armed" state left for a stray release to confirm — and expensive
   purchases additionally require a confirm step inside the panel. */
let shopTab="featured";
const shopFilters={ q:"", rarity:new Set(), owned:"all", source:"all", sort:"rarity" };
// The tabs are hidden (display:none, clientWidth 0) at page load, so the very
// first edge check is a guess — refreshed for real every time the shop is
// actually shown, from renderShop() below.
const shopTabsScroll = initHScroll($("shopTabs"), $("shopTabsWrap"), $("shopTabsPrev"), $("shopTabsNext"));
const shopTabOrder = [...$("shopTabs").querySelectorAll("button")].map(b=>b.dataset.tab);
$("shopTabs").querySelectorAll("button").forEach(b=>b.addEventListener("click",()=>{ setShopTab(b.dataset.tab); }));

/* ---- the active-tab glider ----
   The highlight under the active category is its OWN element, slid between
   buttons. It used to BE the button, morphed with GSAP Flip — and Flip works
   by absolutely positioning the thing it morphs, so for the length of every
   tween the active tab left the flex row, its neighbours slid across to close
   the gap, and the pill visibly travelled *behind* the tab next to it before
   landing. Buttons must never move when you pick one. Now they don't: they
   only change colour, and the pill is the sole thing in motion. */
let tabGlider=null;
function ensureTabGlider(){
  const track=$("shopTabs"); if(!track) return null;
  if(!tabGlider || !tabGlider.isConnected){
    tabGlider=document.createElement("i");
    tabGlider.className="tab-glider";
    tabGlider.setAttribute("aria-hidden","true");
    track.insertBefore(tabGlider, track.firstChild);
  }
  return tabGlider;
}
/* offsetLeft/offsetTop are measured against the track, which is also the
   scroll container — so the pill scrolls with the tabs for free and never
   needs re-syncing on scroll. */
function moveTabGlider(animate){
  const track=$("shopTabs"), g=ensureTabGlider(); if(!track||!g) return;
  // renderShop() re-syncs the pill on every render, including the one that
  // lands mid-switch — snapping it there would cut the travel in half.
  if(!animate && window.gsap && gsap.isTweening && gsap.isTweening(g)) return;
  const btn=track.querySelector("button.on");
  if(!btn || !btn.offsetWidth){ g.style.opacity="0"; return; }
  const box={x:btn.offsetLeft, y:btn.offsetTop, width:btn.offsetWidth, height:btn.offsetHeight};
  g.style.opacity="1";
  const M=window.FXE && FXE.MOTION;
  const moving=animate && window.gsap && M && !(window.FXE && FXE.reduced()) && g.style.transform;
  if(moving) gsap.to(g,{...box,duration:M.panel.d,ease:M.panel.e,overwrite:true});
  else if(window.gsap) gsap.set(g,box);
  else { g.style.transform=`translate(${box.x}px,${box.y}px)`; g.style.width=box.width+"px"; g.style.height=box.height+"px"; }
}
window.addEventListener("resize",()=>moveTabGlider(false));

/* Tab switching is the one render path that gets a full exit → swap → enter.
   Every OTHER caller of renderShop (a profile update, a purchase confirmation)
   deliberately re-renders in place: animating the grid out because someone
   else's socket event arrived would be motion without input, which is exactly
   what design law L1 forbids. */
let shopTabSwitching=false;
function setShopTab(tab){
  if(shopTabSwitching || tab===shopTab){ if(tab!==shopTab) shopTab=tab; else return; }
  shopTabSwitching=true;
  // The case shows one thing off one shelf. Leaving it open across a tab
  // change would leave a bomb standing in the middle of the emote page with
  // nothing behind it lit, and ‹ / › walking a list it is not part of.
  closeRail();
  shopTab=tab;
  resetShelfScroll();   // a new tab always opens at the top of its shelf
  $("shopTabs").querySelectorAll("button").forEach(x=>x.classList.toggle("on",x.dataset.tab===tab));
  const btn=$("shopTabs").querySelector(`[data-tab="${tab}"]`);
  if(btn && btn.scrollIntoView) btn.scrollIntoView({block:"nearest",inline:"nearest"});
  moveTabGlider(true);
  // The sound is fired AFTER the grid has swapped, never before it. Waking the
  // AudioContext is the single most expensive thing the first tab press does,
  // and doing it ahead of the render puts that cost in front of the one thing
  // the player is waiting to see.
  const tabIndex=Math.max(0, shopTabOrder.indexOf(tab));
  const swap=()=>{ renderShop({enter:true}); shopTabSwitching=false; AudioFX.ensure(); AudioFX.tabSwitch(tabIndex); };
  if(window.FXE && FXE.gridExit) FXE.gridExit("#shopGrid > *").then(swap);
  else swap();
}

/* ---- economy lookups: always the server's numbers, never ours ---- */
function econOf(id){ return (ECONOMY && ECONOMY.acquisition && ECONOMY.acquisition[id]) || null; }
/* Today's Featured deal for one cosmetic, if it's on sale — same rotating
   set and same prices ECON.dailyFeaturedDeals() picked server-side, so the
   card and the eventual shop_buy charge can never disagree. */
function featuredDealFor(id){ return (ECONOMY && ECONOMY.featured && ECONOMY.featured.items || []).find(d=>d.id===id) || null; }
/* The discount is a Featured-TAB thing, not a shop-wide one: the same item
   still costs full price on its own category tab. Every buy/preview path
   must ask THIS, never featuredDealFor() directly, so a card never shows (or
   charges) a sale price outside the tab that promised it. */
function activeDealFor(id){ return shopTab==="featured" ? featuredDealFor(id) : null; }
function rarityOf(id){ const e=econOf(id); return (e && e.rarity) || "common"; }
function rarityLabel(r){ return (ECONOMY && ECONOMY.rarityMeta && ECONOMY.rarityMeta[r] && ECONOMY.rarityMeta[r].label) || r; }
function rarityColor(r){ return (ECONOMY && ECONOMY.rarityMeta && ECONOMY.rarityMeta[r] && ECONOMY.rarityMeta[r].color) || "#9fb0c9"; }
function chestInfoOf(id){ return (ECONOMY && ECONOMY.chests || []).find(c=>c.id===id) || null; }
function chestName(id){ const c=chestInfoOf(id); return c ? `${c.emoji} ${c.name}` : id; }
/* Real chest artwork lives in one shared SVG rig (/img/chests.svg) so every
   tier keeps the same silhouette, perspective and lighting — only the fills
   and ornament groups differ (see that file's header comment). Any chest id
   without a matching <symbol> falls back to its catalog emoji so a future
   chest never renders blank. */
const CHEST_ART_TIERS=new Set(["bronze","silver","golden","daily","ultra"]);
function chestArtHtml(id, extraClass){
  if(CHEST_ART_TIERS.has(id))
    return `<svg class="chest-art ${extraClass||""}" data-tier="${id}" viewBox="0 0 200 200" aria-hidden="true" focusable="false"><use href="/img/chests.svg#chest-${id}"></use></svg>`;
  const c=chestInfoOf(id);
  return `<div class="chest-art chest-art-fallback ${extraClass||""}" data-tier="${id}" aria-hidden="true">${c?c.emoji:"🎁"}</div>`;
}
/* The chest-stage rig: a LIDLESS base plus the one real lid, overlaid at the
   same coordinates and rotated independently during the OPENING beat (see
   /img/chests.svg). The base deliberately uses the `-base` symbol, not the
   full chest: overlaying the cap on a chest that still had its own painted-on
   lid produced two lids the moment the cap swung away.

   Between them sits the light layer — the glow that pours out of the cavity
   once the lid lifts. It is a plain element rather than SVG so its intensity
   can be driven straight off the same --glow custom property the charge uses.
   Falls back to the plain art (no separate lid) for any tier without a rig. */
function chestRigHtml(id){
  if(!CHEST_ART_TIERS.has(id)) return `<span class="cs-chest-body">${chestArtHtml(id)}</span>`;
  const sym=(name)=>`<svg class="chest-art" data-tier="${id}" viewBox="0 0 200 200" aria-hidden="true" focusable="false"><use href="/img/chests.svg#chest-${id}-${name}"></use></svg>`;
  // cs-rays is the god-ray fan reserved for an Epic-or-better roll: it sits
  // BEHIND the beam and stays at zero opacity (--rays) for every ordinary
  // open, so a common pull never borrows the ceremony of a legendary one.
  return `<span class="cs-chest-body">${sym("base")}</span>`
    + `<span class="cs-chest-light" aria-hidden="true"><i class="cs-rays"></i><i class="cs-beam"></i><i class="cs-mouth"></i></span>`
    + `<span class="cs-chest-lidcap">${sym("lidcap")}</span>`;
}
/* Victory art lives in its own shared rig (/img/trophy.svg), built to the same
   rules as the chest rig. Which tier you see is YOUR OWN placement, not the
   winner's: showing the gold cup to somebody who came 5th turns their loss
   into a cutscene about someone else. Anything outside the podium gets the
   "survivor" mark — still a real object, still animated, just not a trophy. */
/* Module-level reduced-motion check. The two other `reduceMotion` bindings in
   this file are deliberately local to their own closures (the h-scroll helper
   and the chest cinematic), so anything outside those needs its own — reaching
   for theirs throws a ReferenceError at runtime, which is exactly how the
   trophy's arrival animation once took the whole game_over handler down with
   it before showScreen("over") could run. */
function prefersReducedMotion(){
  return !!(window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches);
}
const TROPHY_TIERS=["gold","silver","bronze"];
function trophyTierFor(place){ return TROPHY_TIERS[place-1] || "survivor"; }
function trophyHtml(tier){
  return `<svg class="trophy-art" data-tier="${tier}" viewBox="0 0 200 200" aria-hidden="true" focusable="false"><use href="/img/trophy.svg#trophy-${tier}"></use></svg>`;
}
const PLACING_LINE={
  gold:     "🥇 You won.",
  silver:   "🥈 Second — one spell away.",
  bronze:   "🥉 Third. On the podium.",
  survivor: ""   // no consolation copy; the snuffed-fuse mark says it without a caption
};
/* Renders the trophy stage for a finished match. `place` is 1-based, 0/null
   when the local player wasn't in the standings at all (e.g. a spectator). */
function renderTrophy(place){
  const stage=$("trophyStage"), line=$("placingLine");
  if(!stage) return;
  const tier=trophyTierFor(place||0);
  stage.innerHTML=trophyHtml(tier);
  stage.dataset.tier=tier;
  if(line) line.textContent=PLACING_LINE[tier]||"";
  if(prefersReducedMotion()||!window.gsap) return;
  const art=stage.querySelector(".trophy-art");
  if(!art) return;
  // The cup lands: drops in, overshoots, settles. Podium finishes get a
  // bigger arrival than a survivor mark — the animation itself is part of
  // the reward, so it scales with the result like everything else here.
  const big = tier==="gold";
  gsap.fromTo(art,{y:-46,scale:.55,opacity:0,rotation:big?-14:-6},
    // Counted from game_over, 800ms before this screen is up. Any sooner and
    // the cup lands behind the board and is just standing there on arrival.
    {y:0,scale:1,opacity:1,rotation:0,duration:big?.85:.65,ease:"back.out(1.7)",delay:.92});
}
/* The winner's victory flourish: their glyphs falling across the trophy stage,
   tinted with the set's accent. `standing` is the row from the game_over
   payload; the equipped cosmetic is read off the live room player, because
   standings carry results, not cosmetics.

   Purely decorative and purely additive — it never replaces the trophy, never
   blocks a control (pointer-events are off in CSS), and cleans itself up.
   Reduced motion skips it entirely rather than showing static glyphs, which
   would just be litter on the results screen. */
function playVictoryFlourish(standing){
  const stage=$("trophyStage");
  if(!stage || !standing || prefersReducedMotion()) return;
  // The standing carries the winner's own cosmetics. The live-room lookup is
  // only a fallback for an older server that does not send them yet.
  const p=ROOM&&ROOM.players&&ROOM.players.find(pl=>pl.id===standing.id);
  const art=prizeArtOf("victory",standing.victory||(p&&p.victory));
  if(!art) return;
  // Glyphs arrive as one string of emoji; Array.from splits by code point so a
  // multi-byte glyph is never cut in half.
  const glyphs=Array.from(String(art.glyphs||"")).filter(g=>g.trim());
  if(!glyphs.length) return;
  const layer=document.createElement("div");
  layer.className="pz-victory";
  layer.setAttribute("aria-hidden","true");
  layer.style.setProperty("--pz-victory-tint",pzColor(art.tint,"#ffb703"));
  for(let i=0;i<14;i++){
    const s=document.createElement("i");
    s.textContent=glyphs[i%glyphs.length];
    s.style.setProperty("--x",(Math.random()*100).toFixed(1)+"%");
    s.style.setProperty("--d",(Math.random()*.9).toFixed(2)+"s");
    s.style.setProperty("--r",(Math.random()*120-60).toFixed(0)+"deg");
    s.style.setProperty("--s",(.7+Math.random()*.6).toFixed(2));
    layer.appendChild(s);
  }
  stage.appendChild(layer);
  setTimeout(()=>layer.remove(),3200);
}
const CHEST_TIER_LABEL={bronze:"Starter Chest",silver:"Mid-Tier Chest",golden:"Premium Chest",daily:"Daily Reward",ultra:"Endgame Chest"};
function chestTierLabel(id){ return CHEST_TIER_LABEL[id]||"Chest"; }
/* The single highest rarity a chest's published odds table can ever roll —
   drives the card's one-line reward highlight. */
function chestTopRarity(c){
  for(let i=RARITY_ORDER.length-1;i>=0;i--) if((c.odds[RARITY_ORDER[i]]||0)>0) return RARITY_ORDER[i];
  return "common";
}
function gold(n){ return "🪙 " + Number(n||0).toLocaleString("en-US"); }
function chestsOwned(){ return (PROFILE && PROFILE.chests) || {}; }
function totalChests(){ return Object.values(chestsOwned()).reduce((a,b)=>a+(b||0),0); }

/* Live-ish previews: light CSS animation only, one element each, nothing that
   keeps running when the card leaves the DOM. */
function shopPreview(it){
  if(it.type==="emote"){
    const unlocked=ownsItem(it);
    const rar=it.rarity||"common";
    return `<div class="si-preview em-preview ${unlocked?"":"em-locked"}">
      <span class="em-icon">${it.emoji}</span>
      <b class="em-rarity rar-${rar}">${rar.toUpperCase()}</b>
      ${unlocked?"":'<span class="em-lock">🔒</span>'}</div>`;
  }
  // No size class: .si-preview sizes the avatar to the card, so the Featured
  // hero/wide variants scale it automatically instead of needing their own case.
  if(it.type==="avatar") return `<div class="si-preview">${AV.avatarMarkup({avatarId:it.id, decorative:true})}</div>`;
  // The ring on its own — see frameSwatchHtml.
  if(it.type==="frame") return `<div class="si-preview">${frameSwatchHtml(it.key)}</div>`;
  if(it.type==="bomb") return `<div class="si-preview"><span class="live-bomb"><i class="live-fuse"></i><span class="mini-bomb bs-${it.key}"></span></span></div>`;
  if(it.type==="background") return `<div class="si-preview"><span class="bg-swatch ${bgClass(it.key)}"></span></div>`;
  return `<div class="si-preview"><span class="arrow-track">${arrowSwatchHtml(it.key,{w:110,h:36})}</span></div>`;
}

/* An arrow swatch. The six original arrows are a coloured ➤ glyph styled by
   .arrow-swatch.as-*; the expansion's are real SVG built by the SAME path
   builder the arena uses, because half of what makes them different is the
   silhouette and a glyph cannot show that. One helper so every surface — the
   shop card, the rail, the detail hero, the matching-set row and the equip
   picker — makes the same choice. */
function arrowNameFor(key){
  const a=COS.arrowByKey(key);
  return a ? a.name+" arrow" : key+" arrow";
}
function arrowSwatchHtml(key, {w=120, h=40, pad, fontSize}={}){
  if(COS.isArrowKey(key)) return COS.arrowPreviewMarkup(key,{w,h,pad});
  return `<span class="arrow-swatch as-${escapeHtml(key)}"${fontSize?` style="font-size:${fontSize}"`:""}>➤</span>`;
}
function isEquipped(it){
  if(!PROFILE) return false;
  const eq=PROFILE.equipped;
  if(it.type==="avatar") return eq.avatar===it.id;
  if(it.type==="emote") return equippedEmoteIds().includes(it.id);
  return eq[it.type]===it.key;
}
/* Every cosmetic in the catalog, flattened, with its economy facts attached. */
/* The free starter avatars are real catalog entries (the picker and every
   renderer need them) but they are not part of the ECONOMY: they cost nothing,
   drop from nothing, and the server excludes them from collection completion.
   Showing them in the shop or the Collection grid would advertise things
   nobody can buy and quietly change everyone's completion percentage, so both
   surfaces filter them out here. */
function isTradeable(it){ return it && it.pool!=="starter"; }
function allCosmetics(){
  if(!CATALOG) return [];
  return ["bombs","avatars","frames","backgrounds","arrows"].flatMap(k=>CATALOG[k]||[]).filter(isTradeable);
}
function catalogFor(tab){
  if(tab==="emotes") return CATALOG.emotes||[];
  const map={bombs:"bombs",avatars:"avatars",frames:"frames",backgrounds:"backgrounds",arrows:"arrows"};
  return (CATALOG[map[tab]]||[]).filter(isTradeable);
}
/* Secret easter-egg cosmetics never appear in the shop — they surface in the
   Profile equip screen once earned, and in Collection once owned. */
function visibleInShop(it){ return !it.secret || ownsItem(it); }

function passesFilters(it){
  if(!visibleInShop(it)) return false;
  const e=econOf(it.id);
  if(shopFilters.q){
    const q=shopFilters.q.toLowerCase();
    if(!String(it.name||"").toLowerCase().includes(q)) return false;
  }
  if(shopFilters.rarity.size && !shopFilters.rarity.has(e?e.rarity:(it.rarity||"common"))) return false;
  const owned=ownsItem(it);
  if(shopFilters.owned==="owned" && !owned) return false;
  if(shopFilters.owned==="unowned" && owned) return false;
  if(shopFilters.source!=="all"){
    const pool=e?e.pool:(it.type==="emote"?"play":"core");
    if(pool!==shopFilters.source) return false;
  }
  return true;
}
/* ---- the default order: the best things first, always ----
   Every tab opens on the top of its own shelf and walks down — Legendary,
   Epic, Rare, Uncommon, Common — because the first row is the only one some
   players will ever see, and a shop that opens on whatever happened to sort
   alphabetically is a shop that hides its own best stock. Rarity leads because
   rarity is the word printed on the card; a grid whose first item says EPIC
   above one that says LEGENDARY reads as broken however defensible the reason.

   Inside one rarity the tie goes to the RARER SOURCE (featTierOf's ladder, the
   same one the Featured shelf ranks by), so the Ultra-Chest Legendary heads the
   Legendaries, and then to price — within eight Legendaries the 100,000-gold
   one is the marquee piece. */
function sortItems(list){
  const rank=it=>{ const e=econOf(it.id); return RARITY_ORDER.indexOf((e&&e.rarity)||it.rarity||"common"); };
  const tier=it=>featTierRank(featTierOf(it));
  const worth=it=>{ const e=econOf(it.id); return (e && typeof e.price==="number") ? e.price : (typeof it.price==="number" ? it.price : 0); };
  const cost=it=>{ const p=worth(it); return p>0 ? p : Infinity; };   // priceless things sort last by price
  const byName=(a,b)=>String(a.name).localeCompare(String(b.name));
  const s=shopFilters.sort;
  return [...list].sort((a,b)=>{
    if(s==="rarity") return (rank(b)-rank(a)) || (tier(b)-tier(a)) || (worth(b)-worth(a)) || byName(a,b);
    if(s==="price")  return (cost(a)-cost(b)) || byName(a,b);
    if(s==="owned")  return ((ownsItem(b)?1:0)-(ownsItem(a)?1:0)) || (rank(b)-rank(a)) || byName(a,b);
    if(s==="newest") return ((econOf(b.id)&&econOf(b.id).pool!=="core"?1:0)-(econOf(a.id)&&econOf(a.id).pool!=="core"?1:0)) || (rank(b)-rank(a)) || byName(a,b);
    return byName(a,b);
  });
}

/* Whether the player can pay for this right now. It is on the price button
   itself so a whole shelf can be read in one pass — "these four are mine to
   take, that one is the thing I'm saving for" — instead of card by card. */
function afford(price){
  if(!PROFILE || typeof price!=="number") return "";
  return PROFILE.coins>=price ? "si-can" : "si-cant";
}

/* ---- the phase seed ----
   Every animated cosmetic in the game carries `animation-delay:calc(var(--sb-phase)
   * -1s)` (see PHASE in cosmetics.js). A negative delay starts an animation
   already part-way through its cycle, so setting this one number on a card
   scatters everything inside it — the shell's breathe, the overlay's sweep,
   the flare's bursts — without a second animation or a frame of JS.

   It is a HASH of the item's id, not Math.random(), and that distinction is
   the whole design:
     · a shelf of sixteen cards stops pulsing in unison, which is the bug this
       exists to fix — a grid that beats as one reads as a loading state;
     · but an item still looks like ITSELF. Re-render the shop, change tab,
       come back tomorrow, take a screenshot for a test: Phoenix is always at
       the same point in its flicker relative to Galaxy Core. Randomising per
       render would make the shelf twitch every time it repainted and would
       make every visual test unrepeatable.
   The spread is 0–8s, which is longer than the longest loop here, so the
   offsets cover a full cycle of even the slowest one. */
function phaseFor(id){
  let h = 2166136261;
  for(let i=0;i<id.length;i++){ h ^= id.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (((h >>> 0) % 8000) / 1000).toFixed(3);
}

/* ---- one item card ---- */
function itemCardHtml(it){
  const owned=ownsItem(it), equipped=owned&&isEquipped(it);
  const e=econOf(it.id);
  const rar=e?e.rarity:(it.rarity||"common");
  // A deal is checked INDEPENDENTLY of the normal buyable gate below, never
  // behind it — it is the one thing that can make a chest/daily/ultra
  // exclusive (which fails that gate) purchasable at all, for as long as
  // today's shelf is up.
  const deal=(!owned && it.type!=="emote") ? activeDealFor(it.id) : null;
  const buyable=!!(deal || (e && (e.pool==="core"||e.pool==="shop") && typeof e.price==="number"));
  const badge=deal ? `🔥 -${deal.discountPct}%` : (e?e.badge:"");
  let action;
  if(it.type==="emote"){
    action = !owned
      ? `<span class="si-action em-quest">🔒 ${escapeHtml((it.unlock&&it.unlock.label)||"Keep playing")}</span>`
      : equipped ? '<button class="btn ghosty si-action em-eq-toggle" data-emote-eq="1">✔ Equipped</button>'
      : `<button class="btn ghosty si-action em-eq-toggle" data-emote-eq="1">Equip ${equippedEmoteIds().length}/${maxEquippedEmotes()}</button>`;
  } else if(equipped){
    action = '<span class="si-action equipped-tag">✔ Equipped</span>';
  } else if(owned){
    action = '<button class="btn ghosty si-action" data-equip="1">Equip</button>';
  } else if(deal){
    action = `<button class="btn si-action si-buy si-sale ${afford(deal.price)}" data-buy="1"><span class="si-buy-label"><s class="si-was">${gold(deal.originalPrice)}</s>🛍️ ${gold(deal.price)}</span></button>`;
  } else if(buyable){
    action = `<button class="btn si-action si-buy ${afford(e.price)}" data-buy="1"><span class="si-buy-label">🛍️ ${gold(e.price)}</span></button>`;
  } else {
    action = '<button class="btn ghosty si-action" data-detail="1">🔒 How to get</button>';
  }
  // The source line is the whole point of "clearly explain how every locked
  // item is obtained" — it is generated from the server's acquisition table.
  const source = owned ? "In your collection"
    : deal ? dealSourceLine(e)
    : (e ? shortSource(e,it.id) : ((it.unlock&&it.unlock.label)||""));
  return `<div class="shop-item si-type-${it.type} ${owned?"owned":""} ${equipped?"equipped":""} ${!owned?"locked":""} ${rar==="legendary"?"legendary-card":""} ${it.type==="emote"&&equipped?"em-in-loadout":""} ${deal?"on-sale":""}"
    data-id="${it.id}" data-rarity="${rar}" style="--sb-phase:${phaseFor(it.id)}"${it.feature?` data-feature="${it.feature}"`:""} tabindex="0" role="button" aria-label="${escapeHtml(it.name)} — ${rarityLabel(rar)}${owned?", owned":""}${deal?`, ${deal.discountPct}% off today`:""}">
    ${badge?`<span class="si-badge">${escapeHtml(badge)}</span>`:""}
    ${!owned&&it.type!=="emote"&&!deal?'<span class="si-lock">🔒</span>':""}
    ${shopPreview(it)}
    <div class="si-name">${escapeHtml(it.name)}</div>
    <b class="si-rarity">${rarityLabel(rar)}</b>
    <span class="si-source">${escapeHtml(source)}</span>
    ${action}
    <button class="si-info" data-detail="1" aria-label="Details for ${escapeHtml(it.name)}" tabindex="-1">i</button>
  </div>`;
}
/* How far along a milestone cosmetic actually is, when the server has shipped
   a counter for it. A locked card that says "convert 50 duplicates" is a rule;
   one that says "37 / 50" is a goal — and the number is the server's own, not
   something the client adds up. Returns null for anything with no counter, so
   every other milestone falls back to its plain unlock sentence. */
function featProgress(id){
  const m=ECONOMY && ECONOMY.duplicateMilestone;
  if(!m || !PROFILE || id!==m.item) return null;
  const have=Math.min(Number(PROFILE.dupesConverted)||0, m.count);
  return `${have} / ${m.count} duplicates converted`;
}
function shortSource(e,id){
  if(e.pool==="secret") return "Secret unlock 🤫";
  // A milestone item's label IS its unlock condition (the server writes it —
  // see acquisitionLabel), so say that rather than a generic "earned" — with
  // live progress in front of it when there is a counter to show.
  if(e.pool==="feat") return featProgress(id) || e.label || "Earned by playing";
  if(e.pool==="shop") return "Bought outright, never dropped";
  const chests=(e.chests||[]).map(id=>{const c=chestInfoOf(id);return c?c.emoji:"";}).join(" ");
  if(e.pool==="core") return `${chests} or ${gold(e.price)}`;
  if(e.pool==="daily") return `${chests} Daily Chest only`;
  if(e.pool==="ultra") return `${chests} Ultra Chest only`;
  return `${chests} Chests only`;
}
/* What a card says about itself while it's on today's featured shelf: still
   honest about how you'd get it any OTHER day, but leading with the fact
   that today it just costs gold. */
function dealSourceLine(e){
  if(!e) return "🔥 Featured deal — today only";
  const chests=(e.chests||[]).map(id=>{const c=chestInfoOf(id);return c?c.emoji+" ":"";}).join("");
  if(e.pool==="core") return "🔥 Featured deal — also in the shop normally";
  if(e.pool==="shop") return "🔥 Featured deal — bought outright, never dropped";
  if(e.pool==="daily") return `🔥 Featured deal — normally ${chests}Daily Chest only`;
  if(e.pool==="ultra") return `🔥 Featured deal — normally ${chests}Ultra Chest only`;
  if(e.pool==="chest") return `🔥 Featured deal — normally ${chests}chests only`;
  return "🔥 Featured deal — today only";
}

/* ---- loading + failure states ----
   Skeletons use the SAME grid spans and the same card geometry as real cards,
   so when content lands nothing moves — the shimmer is replaced in place
   rather than the layout reflowing around it. That is the entire point; a
   skeleton of the wrong shape is worse than a spinner.

   The shimmer animates background-position, which is the one non-transform
   property allowed here: it composites on the paint layer and never reflows.
   Reduced motion gets flat blocks instead. */
function renderShopSkeleton(){
  const grid=$("shopGrid"); if(!grid) return;
  // The skeleton always renders the Featured layout (tabs are inert until data
  // lands), so it mirrors the storefront's real composition — one billing card,
  // a support column of three, a back shelf — rather than a uniform grid. The
  // whole point of a skeleton is that content replaces it IN PLACE; a skeleton
  // of the wrong shape guarantees the reflow it exists to prevent.
  // The banner is rendered in FULL, live copy and all — only the countdown's
  // digits are missing, because they are the one thing that needs the payload.
  // Reserving its real height is the difference between "the shop appeared" and
  // "the shop appeared and then jumped".
  const head=$("featuredHead");
  if(head){ head.hidden=false; head.dataset.built=""; head.className="featured-head feat-banner is-skeleton";
    head.innerHTML=`
      <div class="fb-lead">
        <b class="fb-kicker">✨ Featured</b>
        <h2 class="fb-title">Today's curated shelf</h2>
        <p class="fb-sub">Eight rewards, marked down for one rotation — including chest exclusives that have no other price.</p>
      </div>
      <div class="fb-timer"><small>New shelf in</small><b>—</b></div>`; }
  // Featured has no toolbar (see renderShop), and the skeleton always renders
  // the Featured layout — leaving the toolbar up here and removing it when the
  // data lands is a ~50px jump at exactly the moment the player starts reading.
  const toolbar=$("shopToolbar");
  if(toolbar){ toolbar.style.display="none"; $("shopFilters").hidden=true; }
  const card=(role)=>`<div class="feat-offer sk fo-${role}" aria-hidden="true">
       <div class="sk-box sk-preview"></div>
       <div class="sk-box sk-line sk-line-name"></div>
       <div class="sk-box sk-line sk-line-rar"></div>
       <div class="sk-box sk-line sk-line-src"></div>
       <div class="sk-box sk-action"></div>
     </div>`;
  grid.className="feat-showcase";
  grid.innerHTML=`
    <div class="feat-stage">
      <div class="feat-billing"><span class="feat-eyebrow">Top billing</span>${card("hero")}</div>
      <div class="feat-picks"><span class="feat-eyebrow">Today's picks</span>
        <div class="feat-support">${card("major")}${card("major")}${card("major")}</div></div>
    </div>
    <div class="feat-shelf">
      <div class="feat-shelf-head"><span>Also on the shelf</span><i></i></div>
      <div class="feat-shelf-grid">${[0,0,0,0].map(()=>card("minor")).join("")}</div>
    </div>
    <div class="sr-only-live" role="status">Loading the shop…</div>`;
}
/* Shown when the economy table never arrives — an eternal skeleton is a lie.
   Mirrors the living-background Retry control in Settings. */
function renderShopError(){
  const grid=$("shopGrid"); if(!grid) return;
  const head=$("featuredHead"); if(head) head.hidden=true;
  grid.className="shop-grid";
  grid.innerHTML=`<div class="shop-fail" role="alert">
    <div class="sf-ico" aria-hidden="true">📡</div>
    <h3>The shop couldn't load</h3>
    <p>Your gold, chests and cosmetics are safe on the server — this is just the display.</p>
    <button class="btn primary" id="shopRetryBtn" type="button">Try again</button>
  </div>`;
  $("shopRetryBtn")?.addEventListener("click",()=>{
    AudioFX.play("ui_click",{vol:.2});
    renderShopSkeleton();
    socket.emit("economy_get");
    socket.emit("profile_hello",{pid:PID,name:localStorage.getItem("spellbomb_name")||"",avatar:selectedAvatar});
  });
}
/* If the catalog still hasn't arrived a few seconds after opening the shop,
   stop shimmering and offer a way out. Cleared the moment data lands. */
let shopLoadTimer=null;
function armShopLoadTimeout(){
  clearTimeout(shopLoadTimer);
  if(CATALOG && PROFILE) return;
  shopLoadTimer=setTimeout(()=>{
    if((!CATALOG||!PROFILE) && CURRENT_SCREEN==="shop") renderShopError();
  }, 8000);
}

/* Today's Featured deals reset at a fixed UTC instant (ECONOMY.featured.resetAt)
   rather than a countdown the client owns, so the banner always agrees with
   whatever the server will actually hand out on the next call.

   Shown/hidden purely by TAB, never by whether the economy payload has
   landed yet — the skeleton state renders this same bar (just without a
   countdown), so it already occupies its final height before real content
   arrives and swapping in the real cards never shifts the grid down.

   The countdown is the reason to come back tomorrow, so it is given real
   presence rather than a grey caption: hours and minutes normally, and it
   switches to minutes-and-SECONDS inside the last hour, where a ticking clock
   is the difference between "later" and "now". */
function featResetMsLeft(){
  if(!ECONOMY || !ECONOMY.featured) return null;
  return Math.max(0, ECONOMY.featured.resetAt - Date.now());
}
function featCountdownParts(ms){
  const s=Math.floor(ms/1000);
  return { h:Math.floor(s/3600), m:Math.floor((s%3600)/60), s:s%60 };
}
function updateFeaturedHead(){
  const head=$("featuredHead"); if(!head) return;
  if(shopTab!=="featured"){ head.hidden=true; return; }
  head.hidden=false;
  const ms=featResetMsLeft();
  if(ms===null){
    head.className="featured-head";
    head.innerHTML=`<span class="fh-title">🔥 Today's Deals</span>`;
    return;
  }
  const {h,m,s}=featCountdownParts(ms);
  const last=h<1;
  // Only the digits are rewritten once the shell exists, so a per-second tick
  // never rebuilds (or re-animates) the whole banner underneath the player.
  const clock=$("featClock");
  const time = last ? `${m}:${String(s).padStart(2,"0")}` : `${h}h ${String(m).padStart(2,"0")}m`;
  if(clock && head.dataset.built==="1"){
    clock.textContent=time;
    head.classList.toggle("is-closing", last);
    return;
  }
  head.dataset.built="1";
  head.className="featured-head feat-banner"+(last?" is-closing":"");
  head.innerHTML=`
    <span class="fb-spark" aria-hidden="true"></span>
    <div class="fb-lead">
      <b class="fb-kicker">✨ Featured</b>
      <h2 class="fb-title">Today's curated shelf</h2>
      <p class="fb-sub">Eight rewards, marked down for one rotation — including chest exclusives that have no other price.</p>
    </div>
    <div class="fb-timer" role="timer" aria-label="Time until the shelf rotates">
      <small>${last?"Rotates in":"New shelf in"}</small>
      <b id="featClock">${time}</b>
    </div>`;
}
/* ---- the context row ----
   ONE row of chrome sits between the tabs and the goods, on every tab, at the
   same height. Which of its three occupants is in it depends on the tab:

     search / filters / sort  — the catalog tabs, where there is enough stock
                                for finding to be a real problem
     the rotation banner      — Featured (see updateFeaturedHead)
     this bar                 — Chests and Collection, which have neither

   Before this the row was simply absent on three tabs out of nine, so the
   goods started 51px higher on those and the shop's proportions changed as you
   browsed it. Reserving an empty row would have been worse — a gap is not a
   design — so the row carries the one or two facts that tab is actually about
   instead: what is waiting to be opened, how close the collection is. Those
   are the numbers the old empty display case was holding, on the tab where
   they mean something. */
function shopContextHtml(){
  const coins=(PROFILE&&PROFILE.coins)||0;
  if(shopTab==="chests"){
    const n=totalChests();
    const pity=(PROFILE&&PROFILE.pityStatus)||null;
    // The more urgent of the two guarantees, exactly as the tab's own note used
    // to pick it — one sentence, so it fits the row at any width.
    const sub=pity ? "\u{1F6E1}\uFE0F "+(pity.sinceEpic>=pity.sinceNew?pity.epicText:pity.newText)
      : "Chests come from placing 1st\u20133rd, beating bots, and the Daily Challenge.";
    return `<span class="sx-lead"><span class="sx-ico" aria-hidden="true">\u{1F381}</span>
        <b class="sx-label">Chests</b></span>
      <span class="sx-sub">${escapeHtml(sub)}</span>
      <span class="sx-spacer"></span>
      <span class="sx-stat"><b>${n}</b><small>waiting</small></span>
      <span class="sx-stat"><b class="coin">${gold(coins)}</b><small>to spend</small></span>`;
  }
  if(shopTab==="collection"){
    const c=(PROFILE&&PROFILE.collection)||null;
    const pct=c?Math.max(0,Math.min(100,Number(c.pct)||0)):0;
    return `<span class="sx-lead"><span class="sx-ico" aria-hidden="true">\u{1F4D6}</span>
        <b class="sx-label">Collection</b></span>
      ${c?`<span class="sx-sub">${c.owned} of ${c.total} cosmetics \u2014 every one of them is in here somewhere.</span>`:""}
      <span class="sx-spacer"></span>
      <span class="sx-meter">
        <span class="sx-meter-head"><span>Complete</span><b>${pct}%</b></span>
        <span class="sx-meter-track" style="--p:${pct}%"><i></i></span>
      </span>`;
  }
  return "";
}
function renderShopContext(showToolbar){
  const bar=$("shopContext"); if(!bar) return;
  const html=showToolbar ? "" : shopContextHtml();
  bar.hidden=!html;
  if(html) bar.innerHTML=html;
}

/* Ticks every second, but only paints while the player is actually looking at
   the Featured tab — a countdown nobody can see is just a timer burning wakeups. */
setInterval(()=>{ if(CURRENT_SCREEN==="shop" && shopTab==="featured") updateFeaturedHead(); }, 1000);

/* ---- the renderer ---- */
/* ==========================================================================
   ONE SCREENFUL — the shop pages instead of scrolling

   The shop screen is a fixed column exactly one viewport tall (see "THE SHOP IS
   ONE SCREENFUL" in style.css). That leaves one question this code answers:
   what happens to a tab holding more cards than fit?

   It pages. And the page size is MEASURED, never guessed. Everything is laid
   out for real, then the first child whose bottom crosses the region's floor
   marks the boundary — which is the only method that stays correct across four
   column breakpoints, three card shapes, a Chests tab whose cards live one
   wrapper down, and a Featured tab whose children are whole compositions rather
   than cards. A formula over (rows x columns) would need re-deriving every time
   any of those changed; a measurement does not.

   `.shop-paged` marks the element whose CHILDREN are the pages' contents, for
   the tabs where that is not #shopGrid itself.
   ========================================================================== */
/* Switching tab or changing a filter re-stocks the shelf, and a shelf you have
   never seen always starts at the top — carrying the last tab's scroll offset
   into a shorter list is how you land halfway down a tab you just opened. */
function resetShelfScroll(){
  const grid=$("shopGrid");
  if(grid) grid.scrollTop=0;
}

function shopPageHost(){
  const grid=$("shopGrid");
  return grid ? (grid.querySelector(".shop-paged") || grid) : null;
}
/* The things a page is made of. Usually just the host's children — but a
   wrapper set to display:contents has no box of its own, so its children are
   the real rows on the page and it is paged THROUGH rather than as a unit.
   That is how the Featured composition holds together as one block on a screen
   with room for it, and splits into billing / picks / shelf on one without. */
function shopPageUnits(){
  const host=shopPageHost();
  if(!host) return [];
  const out=[];
  for(const k of host.children){
    if(getComputedStyle(k).display==="contents") out.push(...k.children);
    else out.push(k);
  }
  return out;
}

/* ---- how many columns the shelf has ----
   A card has a SIZE, and the grid has however many columns fit at that size.
   The old bed was 12 columns with cards spanning 3 (or 4, or 6, by
   breakpoint), which meant a card was a fraction of the window: 200px on a
   laptop and 330px on a monitor, and no two window widths produced the same
   shop. Measured off the grid's real width, one card size holds everywhere.

   Deliberately NOT balanced to the item count any more. Re-cutting the columns
   so eight frames landed as 4+4 made the frames tab's cards half again the size
   of the bombs tab's, which is the opposite of what the shop was asked for:
   every tab is meant to feel like the same shop. A partial last row is what
   every real storefront has and reads as "that is the stock"; cards that change
   size when you change tab reads as a bug. */
const SHOP_CARD_TARGET=212;   // what a card is, on every tab, at every width
const SHOP_CARD_MIN=148;      // below this it stops being a card
const SHOP_MIN_COLS=2;        // phones keep two, always
const CHEST_CARD_TARGET=272;  // a chest card carries a blurb and two buttons
const CHEST_CARD_MIN=210;
function fitShopColumns(){
  const grid=$("shopGrid"); if(!grid) return;
  /* Two shelves share this: the catalog tabs and the chest tab. A chest card
     carries far more copy than a cosmetic card (a blurb, a contents line, two
     buttons), so it wants a wider column — but it is the SAME engine, so the
     two tabs stay in proportion with each other instead of drifting apart. */
  const isChests=grid.classList.contains("chest-tab");
  if(!grid.classList.contains("shop-grid") && !isChests){ grid.style.removeProperty("grid-template-columns"); return; }
  const w=grid.clientWidth;
  if(w<80){ grid.style.removeProperty("grid-template-columns"); return; }
  const cs=getComputedStyle(grid);
  const gap=parseFloat(cs.columnGap)||12;
  const widthAt=c=>(w-gap*(c-1))/c;
  const target=isChests?CHEST_CARD_TARGET:SHOP_CARD_TARGET;
  const min=isChests?CHEST_CARD_MIN:SHOP_CARD_MIN;
  const minCols=isChests?1:SHOP_MIN_COLS;
  let cols=Math.max(minCols,Math.round((w+gap)/(target+gap)));
  while(cols>minCols && widthAt(cols)<min) cols--;
  grid.style.gridTemplateColumns=`repeat(${cols},minmax(0,1fr))`;
  /* The card's own width, published for the CSS to size the art from. Nothing
     inflates a card any more (--si-grow went with the pager), so the artwork
     has to be a proportion of the card rather than a fixed 48px that used to
     be grown into something reasonable — that is how the frames tab ended up
     with postage-stamp art hugging the top of an empty screen. Scaling off the
     card means the art is the same size on every tab, at every width, which is
     the whole point of one card size. */
  grid.style.setProperty("--card-w", Math.round(widthAt(cols))+"px");
}

/* ---- the shelf, measured ----
   There is no pager any more. The shelf scrolls (see "the shelf scrolls" in
   style.css), so the only thing left to settle is how wide a card is and
   whether the fade at the bottom edge should be on. Both are cheap, both are
   idempotent, and neither can feed back into the other — which is what the
   three-pass fixed point this replaced existed to handle.

   What went with the pager: --si-grow, which inflated every card by an equal
   share of the leftover height, and align-content:center, which then split
   what the inflation could not use above and below the shelf. Together they
   were why the chests tab wore 150px of dead space at the top AND the bottom
   of a 1920x1080 screen while the bombs tab wore none, and why a card was a
   different height on every tab. A shelf that scrolls needs neither: the cards
   are one size, the rows start at the top, and anything past the fold is one
   scroll away instead of one click. */
function fitShopPages(){
  fitShopColumns();
  fillShopRows();
  markShelfScroll();
}
/* The bottom edge fades while there is more shelf below it and goes hard at
   the end of the list, so "is that everything?" is answered by looking rather
   than by scrolling to find out. */
function markShelfScroll(){
  const grid=$("shopGrid"); if(!grid) return;
  const more = grid.scrollHeight - grid.clientHeight - grid.scrollTop > 8;
  grid.classList.toggle("has-more", more);
}
/* Featured is a composition rather than a shelf: it is built to be looked at
   whole, so when it has room to spare its rows stretch into it instead of
   leaving the remainder on the floor. Card tabs never do this — see above. */
function fillShopRows(){
  const grid=$("shopGrid"); if(!grid) return;
  clearShopRowFill(grid);
  const floor=grid.clientHeight;
  if(floor<40) return;
  /* The CONTENT box. grid.clientHeight is the padding box, and the shelf
     carries a bottom padding — stretching rows into it puts the last row past
     the scrollable extent, where no amount of scrolling reaches it. */
  const gcs=getComputedStyle(grid);
  const inner=floor-(parseFloat(gcs.paddingTop)||0)-(parseFloat(gcs.paddingBottom)||0);
  if(grid.classList.contains("feat-showcase")){
    let bottom=0;
    for(const k of shopPageUnits()){
      if(!(k instanceof HTMLElement)) continue;
      bottom=Math.max(bottom,k.offsetTop+k.offsetHeight);
    }
    if(bottom>40 && inner-bottom>24){ grid.style.alignContent="stretch"; grid.style.gridAutoRows="minmax(0,auto)"; }
    return;
  }
  /* The chest shelf is five cards and never more: it is the one tab whose
     whole stock is a single row, so the row takes the height rather than
     sitting in the top fifth of an empty screen. Capped, so a short list on a
     tall monitor becomes a generous shelf and never a billboard. */
  if(grid.classList.contains("chest-tab")){
    /* The CARDS, not the box they sit in. .chest-grid stretches to the stage
       on its own, so measuring the wrapper says the tab is already full while
       the five chests inside it hug the top of a 780px column — which is
       exactly the "way too much padding" the chest tab was carrying. */
    const cards=[...grid.querySelectorAll(".chest-card")];
    if(!cards.length) return;
    let bottom=0; const rows=new Set();
    for(const k of cards){
      rows.add(k.offsetTop);
      bottom=Math.max(bottom,k.offsetTop+k.offsetHeight);
    }
    const spare=inner-bottom-6;
    const grow=Math.min(CHEST_ROW_FILL_MAX,Math.floor(spare/rows.size));
    if(grow>=8) grid.style.setProperty("--si-grow",grow+"px");
  }
}
const CHEST_ROW_FILL_MAX=190;
function clearShopRowFill(grid){
  grid.style.removeProperty("--si-grow");
  grid.style.removeProperty("--si-grow-n");
  grid.style.removeProperty("align-content");
  grid.style.removeProperty("grid-auto-rows");
}
/* Measured after the browser has actually laid the cards out — reading a box
   in the same frame you wrote the markup reads the PREVIOUS layout. */
function scheduleShopFit(){
  cancelAnimationFrame(scheduleShopFit._h||0);
  scheduleShopFit._h=requestAnimationFrame(()=>requestAnimationFrame(fitShopPages));
}
/* The viewport changing is the one thing that invalidates a measured card
   width, and on a phone it happens every time the address bar slides away. */
addEventListener("resize",()=>{
  clearTimeout(fitShopPages._r);
  fitShopPages._r=setTimeout(()=>{ if(CURRENT_SCREEN==="shop") fitShopPages(); },140);
});
/* The fade at the bottom edge follows the scroll, and the reveal follows it
   too: cards that scroll INTO view animate in when they get there, rather than
   all 73 of them having played their entrance to an empty room while the
   player was still looking at the first row. */
$("shopGrid")?.addEventListener("scroll",()=>{
  markShelfScroll();
  revealShelfInView();
},{passive:true});

/* Two ways in. ARRIVING on a shelf (the screen opening, a tab change) builds it
   and deals it. Everything else (a purchase, an equip, a filter, somebody
   else's profile_update) is the same shelf with something changed on it: the
   cards that did not change stay exactly where they are, the ones that moved
   travel, and only a card you have not seen yet makes an entrance. */
function renderShop({enter=false}={}){
  const grid=$("shopGrid");
  if(enter || !window.FXE || !FXE.glide || !grid || grid._shelf!==shopTab){
    if(grid) grid._cards=null;
    paintShop(); revealShopPage();
  }else{
    FXE.glide(()=>grid.querySelectorAll(SHELF_CARD), paintShop);
    // Rebuilt rather than kept (the curated tabs): already seen, so no entrance.
    if(!grid._cards) for(const el of shelfCardsInView(grid)) el.dataset.revealed="1";
    revealShelfInView();
  }
  scheduleShopFit();
}
/* The catalog shelf, card by card: an unchanged card keeps its node, and with
   it its art mid-loop, its tilt and the keyboard focus. */
function paintItemCards(grid, items){
  const had=grid._cards, now=new Map(), used=document.activeElement;
  const refocus=used && grid.contains(used) ? used.closest(".shop-item")?.dataset.id : null;
  const changed=[];
  for(const it of items){
    const html=itemCardHtml(it), old=had && had.get(it.id);
    if(old && old.html===html && old.el.parentNode===grid){ now.set(it.id,old); continue; }
    const t=document.createElement("template"); t.innerHTML=html;
    const el=/** @type {HTMLElement} */(document.importNode(t.content.firstElementChild,true));
    if(old){
      if(old.el.dataset.revealed) el.dataset.revealed="1";
      // Its own state changed (bought, equipped, taken off), not just the wallet.
      if(["owned","equipped"].some(c=>old.el.classList.contains(c)!==el.classList.contains(c))) changed.push(el);
    }
    now.set(it.id,{html,el});
  }
  const els=[...now.values()].map(c=>c.el);
  if(els.some((el,i)=>grid.children[i]!==el) || grid.children.length!==els.length){
    const top=grid.scrollTop;
    if(had){
      const keep=new Set(els);
      for(const el of [...grid.children]) if(!keep.has(el)) el.remove();
      els.forEach((el,i)=>{ if(grid.children[i]!==el) grid.insertBefore(el, grid.children[i]||null); });
    }else grid.replaceChildren(...els);
    grid.scrollTop=top;
  }
  grid._cards=now;
  changed.forEach(el=>FXE.settle && FXE.settle(el.querySelector(".si-action")));
  if(refocus && !grid.contains(document.activeElement)) now.get(refocus)?.el.focus({preventScroll:true});
}
function paintShop(){
  renderShopBody();
  /* Synchronously, in the same task that wrote the markup: reading a layout
     value forces the browser to lay out on demand, so the page is decided
     BEFORE the first paint. Deferring it by a frame is what makes a shop flash
     four rows of cards and then swallow three of them. The scheduled pass after
     it is idempotent, and catches anything that settles late (a web font, an
     image, the address bar sliding away on a phone). */
  fitShopPages();
}
/* The entrance stagger runs on the cards the player can actually SEE. On a
   shelf of 78 arrows that distinction is the whole thing: staggering all of
   them would spend three and a half seconds animating cards below the fold,
   and the first row would have been forgotten by the time the last one landed.
   Only what is inside the scroller's own viewport plays, and the rest play as
   they are scrolled to (see the scroll handler above). */
const SHELF_CARD=".shop-item, .feat-offer, .feat-mystery, .chest-card, .coll-sec";
function shelfCardsInView(grid){
  const gb=grid.getBoundingClientRect();
  const out=[];
  for(const el of grid.querySelectorAll(SHELF_CARD)){
    if(el.offsetParent===null || el.dataset.revealed==="1") continue;
    const b=el.getBoundingClientRect();
    // A card counts as in view once any part of it is inside the scroller.
    if(b.bottom>gb.top+4 && b.top<gb.bottom-4) out.push(el);
  }
  return out;
}
function revealShopPage(){
  const grid=$("shopGrid"); if(!grid) return;
  for(const el of grid.querySelectorAll(SHELF_CARD)) delete el.dataset.revealed;
  revealShelfInView();
}
function revealShelfInView(){
  const grid=$("shopGrid"); if(!grid) return;
  const shown=shelfCardsInView(grid);
  if(!shown.length) return;
  for(const el of shown) el.dataset.revealed="1";
  if(window.FXE && FXE.gridReveal) FXE.gridReveal(shown);
}
function renderShopBody(){
  const grid=$("shopGrid"), empty=$("shopEmpty");
  if(!CATALOG||!PROFILE){ grid._shelf=null; renderShopSkeleton(); armShopLoadTimeout(); return; }
  clearTimeout(shopLoadTimer);
  grid._shelf=shopTab;
  updateFeaturedHead();
  const sc=$("shopCoins");
  const prevShopCoins=parseInt(String(sc.textContent).replace(/\D/g,""))||0;
  if(window.FXE) FXE.odometer(sc, prevShopCoins, PROFILE.coins, {prefix:"🪙 "});
  else sc.textContent=gold(PROFILE.coins);
  const n=totalChests();
  $("shopVaultCount").textContent=String(n);
  $("shopVaultPill").classList.toggle("has-chests", n>0);
  if(typeof Vault!=="undefined" && Vault.isOpen()) Vault.render();
  renderRarityChips();
  /* Search, filters and sort belong to the CATALOG tabs. Featured is eight
     hand-picked offers that rotate daily — filtering a curated shelf of eight
     is a control with nothing to do, and a toolbar over a storefront is the
     exact "cluttered mobile-game store" this tab is trying not to be. Chests
     and Collection opt out for the same reason. */
  const showToolbar = !["chests","collection","featured"].includes(shopTab);
  $("shopToolbar").style.display=showToolbar?"":"none";
  if(!showToolbar) $("shopFilters").hidden=true;
  renderShopContext(showToolbar);
  if(empty) empty.hidden=true;

  if(shopTab==="chests"){ grid.className="chest-tab"; grid.innerHTML=chestsTabHtml(); wireChestCards(); shopTabsScroll?.updateEdges(); moveTabGlider(false); return; }
  if(shopTab==="collection"){ grid.className="shop-grid"; renderCollectionTab(); shopTabsScroll?.updateEdges(); moveTabGlider(false); return; }
  if(shopTab==="featured"){
    renderFeaturedShowcase();
    if(RAIL_ID) grid.querySelector(`.feat-offer[data-id="${CSS.escape(RAIL_ID)}"]`)?.classList.add("selected");
    shopTabsScroll?.updateEdges(); moveTabGlider(false);
    if(window.FXE && FXE.refreshShopScroll) FXE.refreshShopScroll();
    return;
  }
  grid.className="shop-grid";

  const items = sortItems(catalogFor(shopTab).filter(passesFilters));
  paintItemCards(grid, items);
  if(!items.length && empty){
    // An empty state that only says "nothing here" is a dead end. Say WHY it
    // is empty and give the one action that fixes it.
    empty.hidden=false;
    const filtered = shopFilters.q || shopFilters.rarity.size || shopFilters.owned!=="all" || shopFilters.source!=="all";
    empty.innerHTML = filtered
      ? `<div class="se-ico" aria-hidden="true">🔍</div>
         <p>Nothing matches those filters.</p>
         <button class="btn ghosty" id="shopEmptyReset" type="button">Clear filters</button>`
      : `<div class="se-ico" aria-hidden="true">🎁</div>
         <p>Nothing in this category yet — chests and matches are where these come from.</p>
         <button class="btn ghosty" id="shopEmptyChests" type="button">Browse chests</button>`;
    $("shopEmptyReset")?.addEventListener("click",()=>{ AudioFX.play("ui_click",{vol:.2}); $("shopFilterReset").click(); });
    $("shopEmptyChests")?.addEventListener("click",()=>{ AudioFX.play("ui_click",{vol:.2}); setShopTab("chests"); });
  }
  wireItemCards();
  // The grid was rebuilt from scratch, so the previewed card lost its
  // highlight — restore it rather than leaving the rail pointing at nothing.
  if(RAIL_ID) grid.querySelector(`.shop-item[data-id="${CSS.escape(RAIL_ID)}"]`)?.classList.add("selected");
  shopTabsScroll?.updateEdges(); moveTabGlider(false); // tabs are only ever really visible once the shop is open
  // The cards are brand-new nodes; any scroll trigger still pointing at the
  // old ones is measuring a detached element.
  if(window.FXE && FXE.refreshShopScroll) FXE.refreshShopScroll();
}

/* ==========================================================================
   FEATURED — today's curated storefront

   ECON.dailyFeaturedDeals() on the server already picked WHICH items are on
   the shelf and by how much, identical for every player until the next UTC
   day. Several of them normally have NO purchase path at all outside this
   shelf (chest/daily/ultra exclusives) — buying one here (via activeDealFor
   and shop_buy's `featured` flag) is the only way to get it without opening
   chests, which is the single most valuable thing this tab does and the thing
   the old uniform grid buried. Secret unlocks stay excluded server-side, since
   nobody but their name-matched owner could ever unlock one anyway.

   What this file adds on top of the server's list is EDITING: a composition of
   one top billing, three supporting slots and a back shelf of four, with one of
   the eight sealed inside a crate until the player opens it. The old version
   laid all eight out as equal cards ranked purely by discount, which let a
   40%-off Common outrank a 20%-off Ultra — a storefront sorting itself by the
   least interesting fact about its own stock.
   ========================================================================== */

/* The tier ladder the whole tab reads from. It is deliberately NOT plain
   rarity: an Ultra-Chest legendary is a far rarer thing to be offered than a
   legendary you could already buy with gold, and the shelf should say so. Same
   ranking rarityAtmosphereFor() uses for the backdrop, extended down through
   the ordinary rarities so one scale covers every card. */
const FEAT_TIERS=["common","uncommon","rare","epic","legendary","prestige","ultra"];
const FEAT_TIER_LABEL={prestige:"Prestige", ultra:"Ultra"};
const FEAT_TIER_COLOR={prestige:"#ff5db1", ultra:"#00e5ff"};
function featTierOf(it){
  // Emotes are the one catalog with no economy row of their own: their rarity
  // lives on the item. Falling back to it keeps the Emotes tab ranked by
  // rarity like every other tab, instead of flattening to Common.
  const e=econOf(it.id), rar=(e && e.rarity) || it.rarity || "common";
  if(e && e.pool==="ultra") return "ultra";
  if(rar!=="legendary") return rar;
  return (e && (e.pool==="shop"||e.pool==="feat"||e.pool==="secret")) ? "prestige" : "legendary";
}
function featTierRank(t){ const i=FEAT_TIERS.indexOf(t); return i<0?0:i; }
function featTierLabel(t){ return FEAT_TIER_LABEL[t] || rarityLabel(t); }
function featTierColor(t){ return FEAT_TIER_COLOR[t] || rarityColor(t); }
/* How much ceremony a reveal at this tier is worth. Four steps, not seven —
   the point is that the player can FEEL the difference, and seven barely
   distinguishable tiers of fanfare is the same as one. */
function featSpectacleOf(tier){
  if(tier==="ultra"||tier==="prestige") return "ultra";
  if(tier==="legendary") return "gold";
  if(tier==="epic"||tier==="rare") return "surge";
  return "pop";
}

/* The same xorshift the server seeds its rotation with (see seededRng in
   lib/economy.js), so "which one is hidden" is derived from the UTC day number
   exactly like "which ones are on sale" is. Every player sees the same sealed
   crate hiding the same reward, and a refresh cannot reroll it — the day is
   the only input, and the client does not own the day. */
function featSeededRng(seed){
  let s=(seed>>>0)||1;
  return ()=>{ s^=s<<13; s>>>=0; s^=s>>17; s^=s<<5; s>>>=0; return s/4294967296; };
}
const FEAT_HIDDEN_SALT=0x48494444; // "HIDD" — keeps this roll off the server's stream
function featuredDay(){ return (ECONOMY && ECONOMY.featured && Number(ECONOMY.featured.day)) || 0; }

/* Revealed stays revealed for the whole rotation, and only for it: the stored
   value IS the day number, so tomorrow's crate is sealed again without anything
   having to clear yesterday's flag. */
const FEAT_REVEAL_KEY="spellbomb_featured_reveal";
/* Mirrored in memory as well as in storage. localStorage can be unavailable
   (private browsing, a locked-down embed) and it fails SILENTLY here — which
   would mean the crate re-sealed itself the instant the reveal finished and
   re-rendered, in front of a player who had just watched it open. Storage is
   what carries the reveal across a reload; this is what carries it across the
   next five milliseconds. */
let featRevealedDay=0;
function featIsRevealed(){
  const day=featuredDay();
  if(day && featRevealedDay===day) return true;
  try{ return localStorage.getItem(FEAT_REVEAL_KEY)===String(day); }catch(e){ return false; }
}
function featMarkRevealed(){
  featRevealedDay=featuredDay();
  try{ localStorage.setItem(FEAT_REVEAL_KEY,String(featRevealedDay)); }catch(e){}
}

/* Today's shelf, edited into roles.

   The hidden pick is drawn FIRST, from the UNSORTED list, so concealment is
   independent of quality — the crate is as likely to be hiding a Common as an
   Ultra. That is the whole mechanic: the excitement has to come from not
   knowing, not from the shelf quietly rigging a good result.

   Billing is then ranked by tier first and discount second, so a Legendary
   always outranks a Common no matter how the percentages happened to roll.
   (The old shelf ranked on discount alone, which meant a 40%-off Common took
   top billing over a 20%-off Ultra — a storefront sorting itself by the least
   interesting fact about its own stock.)

   The one subtlety is WHEN the hidden item joins that ranking:

     · Sealed — it is held out of the ranking entirely and the crate sits in a
       FIXED slot in the support column. It has to be fixed. If the crate were
       placed by the rank of what it contains, its position would quietly
       announce the tier before the player ever clicked it, and a crate you can
       read from across the room is not a surprise.
     · Revealed — it takes the billing its rarity actually earns, like every
       other card, and carries the "today's hidden deal" tab wherever it lands.
       So uncovering something extraordinary genuinely rearranges the shelf
       around it, which is the payoff the whole mechanic is for.

   Either way the slot geometry is identical — one hero, three in the support
   column, four on the back shelf — so the page does not change shape. */
function featuredPlan(revealed=featIsRevealed()){
  const deals=(ECONOMY && ECONOMY.featured && ECONOMY.featured.items) || [];
  const entries=[];
  for(const deal of deals){
    const it=findShopItem(deal.id);
    if(it && visibleInShop(it)) entries.push({ it, deal, tier:featTierOf(it) });
  }
  if(!entries.length) return null;
  const rng=featSeededRng((featuredDay() ^ FEAT_HIDDEN_SALT)>>>0);
  const hiddenIdx=Math.floor(rng()*entries.length);
  const hidden=entries[hiddenIdx];
  const byBilling=(a,b)=> (featTierRank(b.tier)-featTierRank(a.tier)) || (b.deal.discountPct-a.deal.discountPct);
  const ranked=(revealed ? [...entries] : entries.filter((_,i)=>i!==hiddenIdx)).sort(byBilling);
  const majorCount = revealed ? 3 : 2;   // the crate takes the third support slot while sealed
  return {
    hidden, sealed:!revealed,
    hero:ranked[0]||null,
    majors:ranked.slice(1,1+majorCount),
    minors:ranked.slice(1+majorCount),
    all:entries,
  };
}

/* ---- the price block ----
   "Make discounts feel meaningful" is mostly arithmetic the player should not
   have to do: what it was, what it is, the percentage, and — the number that
   actually lands — how much gold stays in their pocket. */
function featPriceHtml(deal,{big=false}={}){
  const saved=Math.max(0, deal.originalPrice-deal.price);
  return `<div class="fo-price${big?" fo-price-big":""}">
    <s class="fo-was">${gold(deal.originalPrice)}</s>
    <b class="fo-now">${gold(deal.price)}</b>
    <span class="fo-save">You keep ${gold(saved)}</span>
  </div>`;
}
/* The one line that says how you would EVER get this thing on a day it is not
   featured — the reason a chest exclusive on this shelf is a genuine event and
   a Common at 30% off is a nice-to-have. */
function featSourceHtml(entry){
  const e=econOf(entry.it.id);
  const exclusive=!!(e && ["chest","daily","ultra"].includes(e.pool));
  return `<p class="fo-source${exclusive?" is-exclusive":""}">
    ${exclusive?'<span class="fo-key" aria-hidden="true">🔑</span>':""}
    ${escapeHtml(shortSource(e||{pool:"core"}, entry.it.id))}
  </p>`;
}
/* One offer card, at one of three sizes. Same data at every size — only how
   much of it is given room changes, which is what makes the page read as an
   edited shelf rather than a grid with two of the tiles stretched. */
function featOfferHtml(entry, role){
  const { it, deal, tier }=entry;
  const owned=ownsItem(it), equipped=owned&&isEquipped(it);
  const action = equipped ? '<span class="fo-act is-owned">✔ Equipped</span>'
    : owned ? '<button class="btn ghosty fo-act" data-equip="1" type="button">Equip</button>'
    : `<button class="btn fo-act fo-buy" data-buy="1" type="button">🛍️ ${gold(deal.price)}</button>`;
  return `<article class="feat-offer fo-${role}${owned?" is-owned":""}" data-id="${it.id}"
      data-tier="${tier}" style="--rar:${featTierColor(tier)};--sb-phase:${phaseFor(it.id)}"
      tabindex="0" role="button"
      aria-label="${escapeHtml(it.name)} — ${escapeHtml(featTierLabel(tier))}, ${deal.discountPct}% off today, ${gold(deal.price)}${owned?", already owned":""}">
    <span class="fo-glow" aria-hidden="true"></span>
    ${tier==="prestige"||tier==="ultra"?'<span class="fo-rim" aria-hidden="true"><i></i></span>':""}
    <span class="fo-cut"><b>-${deal.discountPct}%</b><small>off</small></span>
    ${owned?'<span class="fo-ownedpill">In your collection</span>':""}
    <div class="fo-stage">${shopPreview(it)}</div>
    <div class="fo-body">
      <span class="fo-tier">${escapeHtml(featTierLabel(tier))}</span>
      <h3 class="fo-name">${escapeHtml(it.name)}</h3>
      ${featSourceHtml(entry)}
      ${featPriceHtml(deal,{big:role==="hero"})}
      ${action}
    </div>
    <button class="fo-info" data-detail="1" type="button" aria-label="Details for ${escapeHtml(it.name)}" tabindex="-1">i</button>
  </article>`;
}

/* ---- the sealed crate ----
   Concealed markup carries NO trace of what is inside — not the name, not the
   rarity, not even the discount — because an aria-label or a data attribute
   that spoils it is still a spoiler. The revealed card is built from the same
   featOfferHtml() every other offer uses, so a revealed crate is a real offer
   card in a real billing slot, not a special case that behaves differently. */
function featRevealedWrap(entry, role){
  const top=featTierRank(entry.tier)>=4;
  return `<div class="feat-mystery is-revealed is-open" id="featMystery">
    <span class="fm-openedpill${top?" is-top":""}">🔓 ${top?escapeHtml(featTierLabel(entry.tier).toUpperCase())+" — ":""}Today's hidden deal</span>
    ${featOfferHtml(entry,role)}
  </div>`;
}
function featMysteryHtml(){
  return `<div class="feat-mystery" id="featMystery">
    <button class="fm-seal" id="featMysteryBtn" type="button"
        aria-label="Today's hidden featured deal is sealed. Activate to reveal it.">
      <span class="fm-aura" aria-hidden="true"></span>
      <span class="fm-crate" aria-hidden="true">
        <i class="fm-lid"></i>
        <i class="fm-band fm-band-v"></i>
        <i class="fm-band fm-band-h"></i>
        <i class="fm-leak"></i>
        <i class="fm-rays"></i>
        <span class="fm-glyph">?</span>
      </span>
      <span class="fm-particles" aria-hidden="true"></span>
      <span class="fm-copy">
        <b class="fm-kicker">🔒 Sealed today</b>
        <span class="fm-title">The hidden deal</span>
        <span class="fm-sub">One of today's rewards is locked in this crate. Crack the seal to see what it is — and how far its price has fallen.</span>
        <span class="fm-cta">Break the seal</span>
      </span>
    </button>
  </div>`;
}

/* The reveal. Five beats, scaled by tier, and short enough at every tier that
   somebody opening the shop daily is never waiting on it:

     shake  → the crate resists
     crack  → light leaks out of the seams
     burst  → the rarity's own colour floods in (+ particles, + rays)
     reveal → the cosmetic lands
     badge  → and THEN the discount drops, as a second payoff

   Reduced motion skips the theatre and lands on the revealed card, because the
   payoff is the information, not the animation. */
const FEAT_REVEAL_BEATS={
  pop:   { shake:220, crack:150, burst:170, badge:200, hold:220 },
  surge: { shake:330, crack:230, burst:250, badge:250, hold:340 },
  gold:  { shake:450, crack:340, burst:330, badge:290, hold:420 },
  ultra: { shake:560, crack:470, burst:430, badge:340, hold:460 },
};
/* Time-to-reward — shake + crack + burst — is the number that decides whether
   this is exciting or tedious, and it tops out at 1.46s even for the cinematic
   tier. `hold` is only the dwell before the dimmed shelf comes back up, so the
   player is already reading their reward through all of it. */
const FEAT_REVEAL_SFX={
  pop:   { crack:["ui_click_hi",.22],  land:["ui_success",.26] },
  surge: { crack:["chest_open",.22],   land:["coin_hi",.3] },
  gold:  { crack:["chest_open",.3],    land:["rare_unlock",.34] },
  ultra: { crack:["chest_open",.34],   land:["rare_unlock",.4], extra:["personal_best",.3] },
};
let featRevealing=false;
function featSpawnParticles(host,n,spread){
  if(!host) return;
  for(let i=0;i<n;i++){
    const p=document.createElement("i");
    const a=Math.random()*Math.PI*2, d=spread*(.35+Math.random()*.65);
    p.style.setProperty("--dx",(Math.cos(a)*d).toFixed(1)+"px");
    p.style.setProperty("--dy",(Math.sin(a)*d).toFixed(1)+"px");
    p.style.setProperty("--pd",(160+Math.random()*520).toFixed(0)+"ms");
    p.style.setProperty("--ps",(.5+Math.random()*.9).toFixed(2));
    host.appendChild(p);
  }
}
function featRunReveal(entry, sealedHero){
  if(featRevealing) return;
  const box=$("featMystery"), showcase=$("featShowcase");
  if(!box || !entry) return;
  featRevealing=true;
  featMarkRevealed();
  AudioFX.ensure();

  const spectacle=featSpectacleOf(entry.tier);
  const beats=FEAT_REVEAL_BEATS[spectacle];
  const sfx=FEAT_REVEAL_SFX[spectacle];
  const top=featTierRank(entry.tier)>=4;      // legendary, prestige, ultra
  // Did the crate turn out to hold the best thing on the shelf? If so the whole
  // storefront re-forms around it once the reveal settles — which only ever
  // happens when there is genuinely something to celebrate, so the layout never
  // moves for nothing.
  const promotes=!!sealedHero && featTierRank(entry.tier)>featTierRank(sealedHero.tier);
  const landHtml=`<span class="fm-openedpill${top?" is-top":""}">🔓 ${top?escapeHtml(featTierLabel(entry.tier).toUpperCase())+" — ":""}Today's hidden deal</span>${featOfferHtml(entry,"major")}`;

  const land=()=>{
    box.innerHTML=landHtml;
    box.classList.add("is-revealed","is-open");
    // The badge is a separate beat on purpose: the cosmetic lands, the player
    // reads what it is, and only THEN the discount drops on top of it.
    const cut=box.querySelector(".fo-cut");
    if(cut) cut.classList.add("is-pending");
    // Scoped to the crate. Re-running this over the whole grid would stack a
    // SECOND set of listeners on the seven cards that were already wired when
    // the storefront rendered — and two click handlers on a buy button is two
    // shop_buy emits.
    wireItemCards(".feat-offer", box);
    return cut;
  };
  const finish=()=>{
    box.classList.remove("is-revealing");
    showcase?.classList.remove("is-focused");
    box.style.removeProperty("--rar");
    featRevealing=false;
    if(window.FXE && FXE.rarityRelease && featTierRank(entry.tier)>=4) FXE.rarityRelease();
    if(!promotes) return;
    // Re-rank with the reward now in the running — it takes top billing, and
    // says so on the way in.
    renderShop();
    const hero=$("shopGrid")?.querySelector(".feat-billing .feat-offer");
    if(hero){ hero.classList.add("is-promoted"); setTimeout(()=>hero.classList.remove("is-promoted"), 1200); }
  };

  if(window.FXE && FXE.reduced && FXE.reduced()){
    const cut=land();
    if(cut) cut.classList.remove("is-pending");
    finish();
    AudioFX.play(sfx.land[0],{vol:sfx.land[1]});
    return;
  }

  box.style.setProperty("--rar",featTierColor(entry.tier));
  box.classList.add("is-revealing","fm-x-"+spectacle);
  showcase?.classList.add("is-focused");
  AudioFX.play("ui_click_hi",{vol:.18});

  setTimeout(()=>{                                   // 2. light through the seams
    box.classList.add("is-cracking");
    AudioFX.play(sfx.crack[0],{vol:sfx.crack[1]});
  }, beats.shake);

  setTimeout(()=>{                                   // 3. the rarity colour arrives
    box.classList.add("is-bursting");
    // The rarity says its own name at the top tiers. This is the beat that
    // turns "a discount" into "look what was in there" — and it is exactly the
    // beat a Common must NOT get, or it stops meaning anything.
    if(top){
      const say=document.createElement("b");
      say.className="fm-announce";
      say.textContent=featTierLabel(entry.tier).toUpperCase();
      box.querySelector(".fm-seal")?.appendChild(say);
    }
    const host=box.querySelector(".fm-particles");
    if(spectacle!=="pop") featSpawnParticles(host, spectacle==="ultra"?26:spectacle==="gold"?18:12,
      spectacle==="ultra"?150:spectacle==="gold"?120:90);
    // Legendary and above take the whole room with them — the same backdrop
    // atmosphere the rail uses for an item of that tier.
    if(window.FXE && FXE.rarityFlash && featTierRank(entry.tier)>=4)
      FXE.rarityFlash(entry.tier==="epic"?"legendary":(entry.tier==="legendary"?"legendary":entry.tier),
        beats.burst+beats.badge+beats.hold+700);
  }, beats.shake+beats.crack);

  setTimeout(()=>{                                   // 4. the cosmetic
    const cut=land();
    AudioFX.play(sfx.land[0],{vol:sfx.land[1]});
    if(sfx.extra) setTimeout(()=>AudioFX.play(sfx.extra[0],{vol:sfx.extra[1]}), 140);
    setTimeout(()=>{                                 // 5. and then the discount
      if(cut) cut.classList.remove("is-pending");
      AudioFX.play("coin",{vol:.26});
      setTimeout(finish, beats.hold);
    }, beats.badge);
  }, beats.shake+beats.crack+beats.burst);
}

/* ---- the page ---- */
function renderFeaturedShowcase(){
  const grid=$("shopGrid");
  const plan=featuredPlan();
  if(!plan || !plan.hero){
    grid.className="shop-grid";
    grid.innerHTML=`<div class="empty-note">Today's featured shelf is still being stocked — check back in a moment.</div>`;
    return;
  }
  // A revealed hidden deal is drawn in whatever slot it ranked into, still
  // wearing its tab; a sealed one is the crate, always in the support column.
  const card=(e,role)=> (!plan.sealed && e===plan.hidden) ? featRevealedWrap(e,role) : featOfferHtml(e,role);
  grid.className="feat-showcase";
  grid.innerHTML=`
    <div class="feat-stage" id="featShowcase">
      <div class="feat-billing">
        <span class="feat-eyebrow">Top billing</span>
        ${card(plan.hero,"hero")}
      </div>
      <div class="feat-picks">
        <span class="feat-eyebrow">Today's picks</span>
        <div class="feat-support">
          ${plan.sealed?featMysteryHtml():""}
          ${plan.majors.map(e=>card(e,"major")).join("")}
        </div>
      </div>
    </div>
    ${plan.minors.length?`<div class="feat-shelf">
      <div class="feat-shelf-head"><span>Also on the shelf</span><i></i></div>
      <div class="feat-shelf-grid">${plan.minors.map(e=>card(e,"minor")).join("")}</div>
    </div>`:""}`;

  wireItemCards(".feat-offer");
  $("featMysteryBtn")?.addEventListener("click",()=>featRunReveal(plan.hidden, plan.hero));
}

function renderRarityChips(){
  const box=$("sfRarity"); if(!box || box.dataset.built) return;
  box.innerHTML=RARITY_ORDER.map(r=>
    `<button type="button" data-rarity="${r}" style="--chip:${rarityColor(r)}">${rarityLabel(r)}</button>`).join("");
  box.dataset.built="1";
  box.querySelectorAll("button").forEach(b=>b.addEventListener("click",()=>{
    const r=b.dataset.rarity;
    if(shopFilters.rarity.has(r)) shopFilters.rarity.delete(r); else shopFilters.rarity.add(r);
    b.classList.toggle("on",shopFilters.rarity.has(r));
    updateFilterCount(); refilterShop();
  }));
}
/* Any change to WHICH items are on the shelf returns to page one — landing on
   "page 3 of 1" after a search is a dead end the player has to back out of. */
function refilterShop(){ resetShelfScroll(); renderShop(); }
function updateFilterCount(){
  const n=shopFilters.rarity.size + (shopFilters.owned!=="all"?1:0) + (shopFilters.source!=="all"?1:0);
  const el=$("shopFilterCount"); if(!el) return;
  el.textContent=String(n); el.hidden=n===0;
}
$("shopFilterBtn")?.addEventListener("click",()=>{
  const p=$("shopFilters"), flip=()=>{ p.hidden=!p.hidden; };
  if(window.FXE) FXE.glide(()=>[$("shopStage")],flip); else flip();
  if(!p.hidden && window.FXE) FXE.arrive([p],{y:-8});
  $("shopFilterBtn").setAttribute("aria-expanded",p.hidden?"false":"true");
  AudioFX.play(p.hidden?"ui_dropdown_close":"ui_dropdown_open",{vol:.2,lp:4200});
  scheduleShopFit();   // the panel is chrome: opening it takes room off the goods
});
$("shopFilterReset")?.addEventListener("click",()=>{
  shopFilters.rarity.clear(); shopFilters.owned="all"; shopFilters.source="all"; shopFilters.q="";
  $("shopSearch").value=""; $("shopSearchClear").hidden=true;
  document.querySelectorAll("#sfRarity button").forEach(b=>b.classList.remove("on"));
  document.querySelectorAll("#sfOwned button").forEach(b=>b.classList.toggle("on",b.dataset.owned==="all"));
  document.querySelectorAll("#sfSource button").forEach(b=>b.classList.toggle("on",b.dataset.source==="all"));
  updateFilterCount(); refilterShop();
});
$("sfOwned")?.querySelectorAll("button").forEach(b=>b.addEventListener("click",()=>{
  shopFilters.owned=b.dataset.owned;
  $("sfOwned").querySelectorAll("button").forEach(x=>x.classList.toggle("on",x===b));
  updateFilterCount(); refilterShop();
}));
$("sfSource")?.querySelectorAll("button").forEach(b=>b.addEventListener("click",()=>{
  shopFilters.source=b.dataset.source;
  $("sfSource").querySelectorAll("button").forEach(x=>x.classList.toggle("on",x===b));
  updateFilterCount(); refilterShop();
}));
$("shopSort")?.addEventListener("change",e=>{ shopFilters.sort=e.target.value; refilterShop(); });
$("shopSearch")?.addEventListener("input",e=>{
  shopFilters.q=e.target.value.trim();
  $("shopSearchClear").hidden=!shopFilters.q;
  clearTimeout(renderShop._searchT);
  renderShop._searchT=setTimeout(refilterShop,120);
});
$("shopSearchClear")?.addEventListener("click",()=>{
  shopFilters.q=""; $("shopSearch").value=""; $("shopSearchClear").hidden=true; refilterShop(); $("shopSearch").focus();
});
/* ================= THE VAULT =================
   The "N chests waiting" pill used to just jump to the Chests tab, where the
   thing you actually wanted — the chests you already own — was scattered
   across five store cards mixed in with the ones you don't. The vault is the
   answer to one question only: what am I holding, and can I open it right
   now. Store shelves stay where they were.

   Opening from here never leaves the vault behind: the sheet closes and the
   cinematic runs. "Open everything" gathers every tier's request in silence
   and then plays ONE cinematic in which every lid goes on the same frame —
   see openChestSalvo. */
const Vault=(()=>{
  const sheet=()=>$("vaultSheet");

  function rows(){
    const owned=chestsOwned();
    return (ECONOMY&&ECONOMY.chests||[])
      .map(c=>({c, n:owned[c.id]||0}))
      .filter(r=>r.n>0)
      .sort((a,b)=>(b.c.tier||0)-(a.c.tier||0));
  }
  function render(){
    const list=$("vaultList"); if(!list) return;
    const rs=rows(), total=totalChests();
    $("vaultSub").textContent = total
      ? `${total} chest${total===1?"":"s"} waiting · everything inside is yours the moment it opens`
      : "Empty for now — place well, beat a bot, or finish the Daily.";
    /* The label states the ACTUAL number every time. It used to read
       "Open all N" off `total` while each ROW capped its own batch at
       maxOpenBatch, so a vault holding more than the cap advertised a number
       the run would never reach. `openable` is what "open everything" will
       really get through in one go, so the button and the run agree. */
    const openable = Math.min(ECONOMY.maxOpenSalvo||60,
      rs.reduce((sum,{n})=>sum+Math.min(n, ECONOMY.maxOpenBatch||10), 0));
    $("vaultOpenAll").hidden = rs.length===0;
    /* The button says what the gesture actually does now. It is not "start a
       run of N openings" any more — it is one opening of N chests, and the
       label is the promise the cinematic keeps. */
    $("vaultOpenAll").textContent = openable===1 ? "Open it" : `⚡ Open all ${openable} at once`;
    if(!rs.length){
      list.innerHTML=`<div class="vs-empty"><span aria-hidden="true">🕳️</span>
        <p>No chests yet. Placing 1st–3rd, beating a bot and finishing the Daily all pay one out.</p></div>`;
      return;
    }
    list.innerHTML=rs.map(({c,n})=>{
      const batch=Math.min(n, ECONOMY.maxOpenBatch||10);
      return `<div class="vs-row" data-chest="${c.id}">
        <div class="vs-art">${chestArtHtml(c.id)}<b class="vs-count">×${n}</b></div>
        <div class="vs-text">
          <div class="vs-name">${escapeHtml(c.name)}</div>
          <div class="vs-tier">${chestTierLabel(c.id)} · up to <b style="color:${rarityColor(chestTopRarity(c))}">${rarityLabel(chestTopRarity(c))}</b></div>
        </div>
        <div class="vs-acts">
          <button type="button" class="btn good vs-open" data-vopen="${c.id}" data-n="1">Open one</button>
          ${n>1?`<button type="button" class="btn ghosty vs-open-all" data-vopen="${c.id}" data-n="${batch}">Open all ${batch} at once</button>`:""}
        </div>
      </div>`;
    }).join("");
    list.querySelectorAll("[data-vopen]").forEach(b=>b.addEventListener("click",()=>{
      const id=b.dataset.vopen, n=Math.max(1,Number(b.dataset.n)||1);
      close();
      // "Open all 6" of one tier is a salvo too — six lids, one frame.
      if(n>1) openChestSalvo([[id,n]]); else openChests(id,1);
    }));
  }
  /* EVERYTHING, AT ONCE. This used to chain: open one tier, sit through its
     whole cinematic, press Open next, repeat — five tiers deep it was about a
     minute of the same four beats. The requests still go one at a time (the
     server rolls against one authoritative profile and answers one at a time),
     but nothing is drawn until they have ALL landed, and then every lid in the
     vault leaves on the same frame. Richest first, so a capped grid is showing
     the chests worth looking at. */
  function openEverything(){
    const rs=rows(); if(!rs.length) return;
    ChestStage.setOnEmpty(null);
    close();
    openChestSalvo(rs.map(({c,n})=>[c.id, Math.min(n, ECONOMY.maxOpenBatch||10)]));
  }
  function open(){
    AudioFX.ensure();
    if(!PROFILE||!ECONOMY){ toast("Still loading your vault…"); return; }
    render();
    const s=sheet(); if(!s) return;
    s.hidden=false;
    document.body.classList.add("vault-open");
    AudioFX.play("ui_page_open",{vol:.26})||AudioFX.whoosh();
    $("vaultCard").focus();
    // The card itself is CSS (motion-menus.css). Rows rise on opening only, not on every recount.
    if(window.FXE) FXE.arrive("#vaultList .vs-row",{y:10,delay:60,each:30});
  }
  function close(){
    const s=sheet(); if(!s||s.hidden) return;
    s.hidden=true;
    document.body.classList.remove("vault-open");
  }
  $("vaultClose")?.addEventListener("click",()=>{ AudioFX.play("ui_click_lo",{vol:.16}); close(); });
  $("vaultVeil")?.addEventListener("click",()=>{ close(); });
  $("vaultOpenAll")?.addEventListener("click",openEverything);
  $("vaultBrowse")?.addEventListener("click",()=>{ close(); showScreen("shop"); setShopTab("chests"); });
  document.addEventListener("keydown",e=>{
    if(e.key==="Escape" && !sheet()?.hidden){ e.preventDefault(); close(); }
  });
  return { open, close, render, isOpen:()=>!sheet()?.hidden };
})();
$("shopVaultPill")?.addEventListener("click",()=>{ Vault.open(); });

/* ================= THE DISPLAY CASE =================
   Pick something off the shelf and it is lifted out of its 200px card and
   stood up under a spotlight at ten times the size, in light the colour of its
   own rarity, with the shelf still visible behind it.

   It used to be a permanent 360px column bolted to the side of the grid, empty
   until something was selected — a third of the widest part of the widest
   screen in the game, reserved for a question mark, taken off the goods on
   every tab whether or not anybody had picked anything. So it is a
   MAGNIFICATION now, summoned rather than parked: no presence in the layout at
   all until it is asked for, and the whole width goes to the shelf.

   The bands, and why each earns its room:
     stage  — the thing itself, as big as the window can afford, lit, bobbing
              on a plinth over its own reflection
     crest  — what KIND of thing this is and how rare, in words and in pips
     name   — its name and the one sentence on how you get it
     value  — what it costs against what you HAVE: the wallet meter is the
              band that turns a price tag into a decision
     action — exactly one primary button, pinned to the bottom edge

   Everything it shows is derived from the SAME helpers the cards use
   (findShopItem / econOf / ownsItem / isEquipped / rarityLabel / featTierOf),
   so the case can never disagree with the card it was opened from.

   The reason a modal is the right shape here and is not a nuisance: it never
   opens on its own, three separate gestures close it (veil, ✕, Escape), ‹ / ›
   and the arrow keys walk the shelf WITHOUT leaving it — browsing at full size
   is faster than browsing the grid, not slower — and because the shop never
   scrolls there is no position to lose underneath it. */
let RAIL_ID = null;                 // currently previewed cosmetic id
let CASE_ORIGIN = null;             // rect of the card it was opened from, for the zoom
const railEl = () => $("shopRail");

/* Oversized, animated version of shopPreview(). Same CSS primitives the small
   card previews use (.live-bomb, .arrow-track, .equip-swatch, .bg-swatch) —
   scaled up by .sr-stage rather than reimplemented, so a skin fix in one place
   fixes both sizes. */
function railStageHtml(it){
  if(it.type==="avatar"){
    // shown inside the player's OWN equipped frame — this is what it will
    // actually look like on their card, not a decontextualised portrait
    const fr=(PROFILE&&PROFILE.equipped&&PROFILE.equipped.frame)||"none";
    return AV.avatarMarkup({avatarId:it.id, className:"equip-swatch sr-avatar", frameClass:frameClass(fr), decorative:true});
  }
  if(it.type==="frame"){
    // The rail is the biggest a frame is ever drawn, and it is the one place
    // the glow has room to be seen at full size. Ring only — see frameSwatchHtml.
    return frameSwatchHtml(it.key,{className:"sr-frame"});
  }
  if(it.type==="bomb")
    return `<span class="live-bomb sr-bomb"><i class="live-fuse"></i><span class="mini-bomb bs-${it.key}"></span></span>`;
  if(it.type==="background")
    return `<span class="bg-swatch sr-bg ${bgClass(it.key)}"><b class="sr-bg-name">${escapeHtml((PROFILE&&PROFILE.name)||"You")}</b></span>`;
  if(it.type==="emote")
    return `<span class="sr-emote ${ownsItem(it)?"":"em-locked"}">${it.emoji}</span>`;
  return `<span class="arrow-track sr-arrow">${arrowSwatchHtml(it.key,{w:210,h:56})}</span>`;
}

/* What the player would call this thing. "Legendary" alone never said whether
   they were looking at a bomb, a trail or a face. */
const RAIL_KIND={ avatar:"😀 Avatar", frame:"🖼️ Avatar frame", bomb:"💣 Bomb skin",
  background:"🎨 Background", arrow:"➤ Arrow trail", emote:"💬 Emote" };

/* Rarity as a shape, not just a word: five pips, lit up to this item's rank.
   A Legendary reads as "five out of five" across the room, which is the whole
   reason a ladder is worth drawing at all. */
function railPipsHtml(rar){
  const lit=Math.max(0,RARITY_ORDER.indexOf(rar))+1;
  return `<span class="sr-pips" data-lit="${lit}" aria-hidden="true">${
    RARITY_ORDER.map((_,i)=>`<i class="${i<lit?"on":""}"></i>`).join("")}</span>`;
}

/* ---- the value band ----
   The one thing a price tag on its own never answers: can I afford it, and
   what happens to my pile if I do. Owned items celebrate instead, and items
   with no purchase path at all show where they actually come from — so this
   band is never empty and never a wall of dashes. */
function railValueHtml(it,{e,owned,equipped,deal,price}){
  if(owned){
    return `<div class="sr-value is-owned">
      <b class="sv-owned">${equipped?"✓ Equipped right now":"✓ In your collection"}</b>
      <span class="sv-sub">${equipped?"Every opponent sees this one in your matches.":"Equip it and take it into your next match."}</span>
    </div>`;
  }
  if(typeof price==="number"){
    const coins=(PROFILE&&PROFILE.coins)||0;
    const can=coins>=price;
    // The meter is how much of the price the player is already holding, so a
    // nearly-affordable thing LOOKS nearly affordable.
    const pct=price>0 ? Math.max(0,Math.min(100,Math.round(coins/price*100))) : 100;
    const saved=deal?Math.max(0,deal.originalPrice-price):0;
    return `<div class="sr-value ${can?"can-afford":"cant-afford"}">
      <div class="sv-price">
        ${deal?`<s class="sv-was">${gold(deal.originalPrice)}</s>`:""}
        <b class="sv-now">${gold(price)}</b>
        ${deal?`<span class="sv-off">-${deal.discountPct}%</span>`:""}
      </div>
      ${saved?`<span class="sv-keep">🔥 You keep ${gold(saved)} buying it today</span>`:""}
      <div class="sv-meter" style="--p:${pct}%"><i></i></div>
      <span class="sv-note">${can
        ? `${gold(coins)} → <b>${gold(coins-price)}</b> left after this`
        : `<b>${gold(price-coins)}</b> more to go — you have ${gold(coins)}`}</span>
    </div>`;
  }
  const chests=((e&&e.chests)||[]).map(cid=>{
    const c=chestInfoOf(cid);
    return c?`<span class="sv-chest" data-tier="${cid}">${c.emoji} ${escapeHtml(c.name)}</span>`:"";
  }).join("");
  if(chests) return `<div class="sr-value is-locked">
    <span class="sv-label">Comes out of</span>
    <div class="sv-chests">${chests}</div>
  </div>`;
  return `<div class="sr-value is-locked">
    <span class="sv-label">How you get it</span>
    <span class="sv-sub">${escapeHtml((e&&e.label)||(it.unlock&&it.unlock.label)||"Keep playing — it turns up.")}</span>
  </div>`;
}

function railHtml(it){
  const e=econOf(it.id), rar=it.rarity||rarityOf(it.id)||"common";
  const owned=ownsItem(it), equipped=isEquipped(it);
  // Same rule as the card and the detail drawer: a deal is checked
  // independently of the normal buyable gate, since it's the one thing that
  // can make a chest/daily/ultra exclusive purchasable here. Without this,
  // selecting an exclusive that's genuinely on today's shelf into the rail
  // showed "Unlock by playing" right next to a grid card offering to sell it.
  const deal=(!owned && it.type!=="emote") ? activeDealFor(it.id) : null;
  const buyable=!owned && (deal || (e && typeof e.price==="number" && (e.pool==="core"||e.pool==="shop")));
  const price=(deal?deal.price:(buyable&&e?e.price:null));
  const canAfford=PROFILE && typeof price==="number" && PROFILE.coins>=price;
  const tier=featTierOf(it);
  // Exactly ONE primary action, chosen by state — never a row of competing CTAs.
  let action;
  // Deliberately NOT the unlock sentence again: the value band above already
  // carries it, and at this size the same line three times over reads as a
  // rendering bug rather than as emphasis.
  if(it.type==="emote")      action=`<span class="sr-note">${owned?"✓ Unlocked — equip it from the Emotes tab.":"🔒 Earned by playing — emotes are never for sale."}</span>`;
  else if(equipped)          action=`<span class="btn ghosty sr-act" aria-disabled="true">✓ Equipped</span>`;
  else if(owned)             action=`<button class="btn good sr-act" data-rail-equip="${it.id}">Equip it</button>`;
  else if(deal)              action=`<button class="btn ${canAfford?"primary":"ghosty"} sr-act si-sale" data-rail-buy="${it.id}">🔥 Buy · ${gold(price)} <s class="si-was">${gold(deal.originalPrice)}</s></button>`;
  else if(buyable)           action=`<button class="btn ${canAfford?"primary":"ghosty"} sr-act" data-rail-buy="${it.id}">Buy · ${gold(price)}</button>`;
  else                       action=`<span class="btn ghosty sr-act" aria-disabled="true">🔒 Unlock by playing</span>`;
  // shortSource FIRST for a milestone: it is the only branch that can carry
  // live progress, and e.label alone would flatten "37 / 50" back to the rule.
  const how = owned ? "In your collection" : deal ? dealSourceLine(e)
    : (e ? (e.pool==="feat" ? shortSource(e,it.id) : (e.label||shortSource(e,it.id))) : ((it.unlock&&it.unlock.label)||""));
  const flag = equipped ? `<span class="sr-flag is-equipped">✓ Equipped</span>`
    : owned ? `<span class="sr-flag is-owned">Owned</span>`
    : deal ? `<span class="sr-flag is-deal">🔥 ${deal.discountPct}% off today</span>` : "";
  /* The art is rendered TWICE on purpose: once standing, once flipped and
     faded under it as a floor reflection. It is the one detail that makes the
     piece read as standing in a case rather than pasted onto one, and it costs
     nothing — no image, no canvas, the same markup a second time. */
  const art=railStageHtml(it);
  /* The value band and the line under the name can legitimately end up saying
     the same thing (a milestone unlock has exactly one sentence to its name).
     The band is the labelled, more prominent of the two, so the loose line is
     the one that goes — checked against what was actually rendered rather than
     re-deriving the branch it came from. */
  const valueHtml=railValueHtml(it,{e,owned,equipped,deal,price});
  const howHtml=(how && !valueHtml.includes(escapeHtml(how))) ? `<p class="sr-how">${escapeHtml(how)}</p>` : "";
  return `<div class="sr-card ${rar==="legendary"?"star-border":""}" data-rarity="${rar}" data-tier="${tier}"
      data-type="${it.type}" style="--rar:${rarityColor(rar)};--tier:${featTierColor(tier)}">
    <div class="sr-stage" data-type="${it.type}">
      <i class="sc-beam" aria-hidden="true"></i>
      <i class="sr-rays" aria-hidden="true"></i>
      <i class="sr-halo" aria-hidden="true"></i>
      <span class="sr-piece">${art}</span>
      <span class="sr-piece sr-reflect" aria-hidden="true">${art}</span>
      <i class="sr-plinth" aria-hidden="true"></i>
      ${flag}
    </div>
    <div class="sr-body">
      <div class="sr-crest">
        <span class="sr-kind">${RAIL_KIND[it.type]||"Cosmetic"}</span>
        <b class="sr-rarity">${rarityLabel(rar)}</b>
        ${railPipsHtml(rar)}
      </div>
      <div class="sr-info">
        <div class="sr-name">${escapeHtml(it.name)}</div>
        ${howHtml}
      </div>
      ${valueHtml}
      <div class="sr-actions">${action}
        <button class="btn ghosty sr-more" data-rail-detail="${it.id}">Full details</button>
      </div>
    </div>
  </div>`;
}

/* Cross-fade rather than a hard innerHTML cut (Framer Motion AnimatePresence,
   ported): out is faster than in, so the panel never feels like it stalled. */
function swapRail(html,{opening=false}={}){
  const box=$("shopRailInner"); if(!box) return;
  const M=window.FXE && FXE.MOTION;
  clearTimeout(closeRail._t);
  if(window.gsap) gsap.killTweensOf(box);
  box.style.opacity=""; box.style.transform="";
  /* Straight in when there is nothing to fade away from: the case is only now
     opening, or it is the same thing with a new price or button on it. */
  const same=box.firstElementChild && box.dataset.shows===RAIL_ID;
  box.dataset.shows=RAIL_ID||"";
  if(opening || same || !window.gsap || !M || (window.FXE && FXE.reduced())){
    if(box._html===html && box.firstElementChild) return;
    const act=same && box.querySelector(".sr-act")?.outerHTML;
    box.innerHTML=box._html=html; wireRail();
    if(same && window.FXE && FXE.settle){ const b=box.querySelector(".sr-act"); if(b && b.outerHTML!==act) FXE.settle(b); }
    return;
  }
  gsap.timeline()
    .to(box,{opacity:0,duration:.09,ease:"power1.in"})
    .add(()=>{ box.innerHTML=box._html=html; wireRail(); })
    .fromTo(box,{opacity:0,y:6},{opacity:1,y:0,duration:.26,ease:M.panel.e,clearProps:"transform,opacity"});
}

function selectForPreview(id){
  const it=findShopItem(id); if(!it) return;
  const rail=railEl(); if(!rail) return;
  const wasOpen=rail.classList.contains("open");
  if(RAIL_ID===id && wasOpen) return;                      // already showing it
  RAIL_ID=id;
  rail.dataset.rarity=it.rarity||rarityOf(it.id)||"common";
  rail.style.setProperty("--rar",rarityColor(rail.dataset.rarity));
  rail.style.setProperty("--tier",featTierColor(featTierOf(it)));
  document.querySelectorAll("#shopGrid .selected").forEach(c=>c.classList.remove("selected"));
  const card=$("shopGrid").querySelector(`.shop-item[data-id="${CSS.escape(id)}"], .feat-offer[data-id="${CSS.escape(id)}"]`);
  card?.classList.add("selected");
  if(!wasOpen){
    // Where the zoom comes FROM. Captured off the card that was clicked, so
    // the case grows out of the thing you picked rather than appearing from
    // the middle of the screen with no connection to the gesture.
    CASE_ORIGIN=CASE_ORIGIN || (card && card.getBoundingClientRect());
    // Filled first: a case that opens empty is a 40px bar that jumps to full
    // height a few frames into its own entrance.
    swapRail(railHtml(it),{opening:true});
    openCase();
  }else swapRail(railHtml(it));
  markCaseSiblings();
  AudioFX.play("ui_click_hi",{vol:.12});
  // The living backdrop takes on the item's atmosphere and HOLDS it for as
  // long as the item is selected (see fx.js) — the ultra-exclusive one is its
  // own signature, unlike any other screen in the game.
  const atmo=rarityAtmosphereFor(it);
  rail.dataset.atmo=atmo||"";
  if(window.FXE && FXE.rarityHold){ if(atmo) FXE.rarityHold(atmo); else FXE.rarityRelease(); }
  if(atmo==="ultra") AudioFX.play("rare_unlock",{vol:.16});
  railLanding(it);
}

/* ---- opening: the case grows out of the card that was picked ----
   transform-origin is set from the clicked card's centre, so the zoom reads as
   that card being magnified rather than as a dialog arriving. Origins are
   clamped: a card at the far edge of a wide shelf would otherwise pull the
   whole animation off the side of the shell. */
let CASE_RETURN=null;                // what to hand focus back to on close
function openCase(){
  const rail=railEl(), shell=$("shopCaseShell"); if(!rail||!shell) return;
  CASE_RETURN=document.activeElement instanceof HTMLElement ? document.activeElement : null;
  // offset sizes, not the rect: the shell is already part-way through its
  // opening scale (motion-menus.css) by the time anything could measure it.
  const w=shell.offsetWidth, h=shell.offsetHeight;
  const b={width:w, height:h, left:(innerWidth-w)/2, top:(innerHeight-h)/2};
  const o=CASE_ORIGIN;
  if(o && b.width && b.height){
    const clamp=(v)=>Math.max(-25,Math.min(125,v));
    shell.style.setProperty("--sc-ox",clamp((o.left+o.width/2-b.left)/b.width*100)+"%");
    shell.style.setProperty("--sc-oy",clamp((o.top+o.height/2-b.top)/b.height*100)+"%");
  }else{
    shell.style.setProperty("--sc-ox","50%");
    shell.style.setProperty("--sc-oy","50%");
  }
  CASE_ORIGIN=null;
  rail.classList.add("open");
  // Focus moves into the case so Escape, Tab and the arrow keys all land here
  // rather than on whatever card happened to be focused behind it.
  requestAnimationFrame(()=>{ try{ shell.focus({preventScroll:true}); }catch(e){} });
}

/* ---- walking the shelf from inside the case ----
   The point of the whole redesign: at full size, ‹ / › is a better way to go
   through a tab than clicking cards, because the thing you are judging is
   already the size you are judging it at. The shelf scrolls under the case as
   you walk it, so closing the case leaves you looking at the card you stopped
   on rather than back at the top of the tab. */
function caseSiblings(){
  const grid=$("shopGrid"); if(!grid) return [];
  return [...grid.querySelectorAll(".shop-item[data-id], .feat-offer[data-id]")]
    .filter(el=>el.offsetParent!==null && findShopItem(el.dataset.id));
}
function markCaseSiblings(){
  const rail=railEl(); if(!rail) return;
  rail.classList.toggle("has-siblings", caseSiblings().length>1);
}
function stepCase(dir){
  if(!RAIL_ID) return;
  const sibs=caseSiblings(); if(!sibs.length) return;
  const i=sibs.findIndex(el=>el.dataset.id===RAIL_ID);
  const n=i+dir;
  if(i<0 || n<0 || n>=sibs.length) return;   // the ends of the shelf are the ends
  const card=sibs[n];
  /* Keep the shelf underneath in step. The card is scrolled into the middle of
     the scroller rather than just barely into it, so the one you land on after
     closing the case is not hard against the top or bottom edge. */
  const grid=$("shopGrid");
  if(grid && card.offsetParent){
    const target=card.offsetTop-(grid.clientHeight-card.offsetHeight)/2;
    grid.scrollTo({top:Math.max(0,target),behavior:FXE_reduced()?"auto":"smooth"});
  }
  selectForPreview(card.dataset.id);
}
function FXE_reduced(){ return !!(window.FXE && FXE.reduced && FXE.reduced()); }

/* The thing arriving in the case is a small event, and it is scaled to what
   arrived: a Common lands quietly, an Epic throws sparks in its own colour.
   Fired off the stage's own box so it reads as coming OUT of the case. */
function railLanding(it){
  const rar=it.rarity||rarityOf(it.id)||"common";
  if(RARITY_ORDER.indexOf(rar)<3) return;                 // epic and up only
  if(!window.FXE || !FXE.sparkBurst || (FXE.reduced && FXE.reduced())) return;
  requestAnimationFrame(()=>{
    const stage=$("shopRailInner")?.querySelector(".sr-stage");
    if(!stage) return;
    const b=stage.getBoundingClientRect();
    if(!b.width) return;
    FXE.sparkBurst(b.left+b.width/2, b.top+b.height/2, rar==="legendary"?14:10, featTierColor(featTierOf(it)));
  });
}
/* Which backdrop atmosphere an item is worth, in descending order of rarity
   of the SOURCE rather than of the item: an Ultra-Chest legendary is a much
   rarer thing to be holding than a legendary you can simply buy. Anything
   that isn't at least legendary gets nothing — an atmosphere that fires for
   a Common is not an atmosphere, it's a strobe. */
function rarityAtmosphereFor(it){
  const e=econOf(it.id), rar=it.rarity||rarityOf(it.id);
  if(e && e.pool==="ultra") return "ultra";
  if(rar!=="legendary") return null;
  if(e && (e.pool==="shop"||e.pool==="secret"||e.pool==="feat")) return "prestige";
  return "legendary";
}
function closeRail(){
  const wasOpen=RAIL_ID!==null;
  RAIL_ID=null; CASE_ORIGIN=null;
  if(window.FXE && FXE.rarityRelease) FXE.rarityRelease();
  const rail=railEl(); if(!rail) return;
  rail.classList.remove("open","has-siblings");
  rail.dataset.atmo="";
  document.querySelectorAll("#shopGrid .selected").forEach(c=>c.classList.remove("selected"));
  const box=$("shopRailInner");
  if(box){
    // Emptied a beat after the veil has faded, so the case does not blink to
    // nothing on its way out. The class is already off, so nothing is visible
    // during the wait and a second open in the meantime simply overwrites it.
    if(window.gsap) gsap.killTweensOf(box);
    box.style.opacity=""; box.style.transform="";
    clearTimeout(closeRail._t);
    const empty=()=>{
      if(RAIL_ID) return;
      // On a slow frame the fade starts late; wait for it rather than for a clock.
      const shell=$("shopCaseShell");
      if(shell && shell.getAnimations && shell.getAnimations().length) closeRail._t=setTimeout(empty,80);
      else box.innerHTML="";
    };
    closeRail._t=setTimeout(empty,260);
  }
  // Back where they were: the card they opened is still under the pointer and
  // still lit, so closing is a step back rather than a place to get lost.
  if(wasOpen && CASE_RETURN && document.contains(CASE_RETURN)){
    try{ CASE_RETURN.focus({preventScroll:true}); }catch(e){}
  }
  CASE_RETURN=null;
}
function wireRail(){
  const box=$("shopRailInner"); if(!box) return;
  box.querySelector("[data-rail-buy]")?.addEventListener("click",e=>{
    const it=findShopItem(e.currentTarget.dataset.railBuy); if(it) tryBuy(it, railEl());
  });
  box.querySelector("[data-rail-equip]")?.addEventListener("click",e=>{
    const it=findShopItem(e.currentTarget.dataset.railEquip); if(it) doEquipItem(it);
  });
  box.querySelector("[data-rail-detail]")?.addEventListener("click",e=>openItemDetail(e.currentTarget.dataset.railDetail));
}
$("shopRailClose")?.addEventListener("click",()=>{ AudioFX.play("ui_click_lo",{vol:.16}); closeRail(); });
$("shopCaseVeil")?.addEventListener("click",()=>{ AudioFX.play("ui_click_lo",{vol:.16}); closeRail(); });
$("shopCasePrev")?.addEventListener("click",()=>stepCase(-1));
$("shopCaseNext")?.addEventListener("click",()=>stepCase(1));
/* Escape closes, the arrows walk the shelf. Bound on the document rather than
   the case because focus can legitimately be on a button inside it, and
   captured only while the case is actually open so the shop's own keyboard
   shortcuts are untouched the rest of the time. */
addEventListener("keydown",e=>{
  const rail=railEl();
  if(!rail || !rail.classList.contains("open")) return;
  if(e.key==="Escape"){ e.preventDefault(); consumeEscape(); AudioFX.play("ui_click_lo",{vol:.16}); closeRail(); return; }
  if(e.key==="ArrowLeft"){ e.preventDefault(); stepCase(-1); return; }
  if(e.key==="ArrowRight"){ e.preventDefault(); stepCase(1); return; }
  /* A light focus trap. aria-modal tells a screen reader the rest of the page
     is gone; Tab has to agree with it, or the third press lands on a card the
     case is covering. Deliberately not `inert` on everything else — the shop
     underneath stays a live, visible page, and only the keyboard is fenced. */
  if(e.key==="Tab"){
    const f=[...rail.querySelectorAll("button, [href], input, select, textarea, [tabindex]:not([tabindex='-1'])")]
      .filter(el=>!el.disabled && el.offsetParent!==null);
    if(!f.length) return;
    const first=f[0], last=f[f.length-1];
    if(e.shiftKey && (document.activeElement===first || !rail.contains(document.activeElement))){
      e.preventDefault(); last.focus();
    }else if(!e.shiftKey && (document.activeElement===last || !rail.contains(document.activeElement))){
      e.preventDefault(); first.focus();
    }
  }
});
/* Keep the case truthful after a buy/equip changes ownership state. */
function refreshRail(){
  if(RAIL_ID){ const it=findShopItem(RAIL_ID); if(it) swapRail(railHtml(it)); }
}

/* ---- card wiring ----
   A card click PREVIEWS into the rail. Only the explicit action button buys or
   equips, so a drag that happens to end on a card can never spend anybody's
   gold. The "i" button still opens the full details drawer. */
/* `sel` is how the Featured storefront reuses this: its offer cards are a
   different shape, but the CONTRACT is identical — data-id on the card,
   [data-buy]/[data-equip]/[data-detail] inside it — so the behaviour (preview
   on card click, act only on the explicit button, drag-safe) is shared rather
   than reimplemented, and a fix here reaches both surfaces. */
function wireItemCards(sel=".shop-item", root=$("shopGrid")){
  if(!root) return;
  root.querySelectorAll(sel).forEach(card=>{
    const it=findShopItem(card.dataset.id); if(!it) return;
    if(card._wired) return;      // unchanged cards survive a re-render, listeners and all
    card._wired=true;
    const buy=card.querySelector("[data-buy]"), eqb=card.querySelector("[data-equip]"), emEq=card.querySelector("[data-emote-eq]");
    if(buy) buy.addEventListener("click",e=>{ e.stopPropagation(); tryBuy(it,card); });
    if(eqb) eqb.addEventListener("click",e=>{ e.stopPropagation(); doEquipItem(it); });
    if(emEq) emEq.addEventListener("click",e=>{ e.stopPropagation(); toggleEmoteEquip(it,card); });
    card.querySelectorAll("[data-detail]").forEach(b=>b.addEventListener("click",e=>{ e.stopPropagation(); openItemDetail(it.id); }));
    card.addEventListener("click",()=>{ AudioFX.ensure(); CASE_ORIGIN=card.getBoundingClientRect(); selectForPreview(it.id); });
    card.addEventListener("keydown",e=>{
      if(e.key==="Enter"||e.key===" "){ e.preventDefault(); CASE_ORIGIN=card.getBoundingClientRect(); selectForPreview(it.id); }
    });
    card.addEventListener("mouseenter",()=>{
      const now=Date.now();
      if(renderShop._hoverAt && now-renderShop._hoverAt<90) return;
      renderShop._hoverAt=now;
      AudioFX.play("ui_hover",{vol:.15});
    });
  });
}
function doEquipItem(it){
  AudioFX.ensure(); equipSound(it.type);
  socket.emit("equip",{type:it.type, value: it.type==="avatar"?it.id:it.key});
}
function toggleEmoteEquip(it,card){
  AudioFX.ensure();
  const eq=[...equippedEmoteIds()];
  const i=eq.indexOf(it.id);
  if(i>=0){ eq.splice(i,1); AudioFX.play("ui_click",{vol:.2}); }
  else{
    if(eq.length>=maxEquippedEmotes()){ shakeCard(card); toast("Loadout full — unequip one first ("+maxEquippedEmotes()+" max)."); AudioFX.deny&&AudioFX.deny(); return; }
    eq.push(it.id); equipSound("emote");
  }
  socket.emit("equip",{type:"emotes", value:eq});
}
function shakeCard(card){ if(!card) return; card.classList.remove("shake"); void card.offsetWidth; card.classList.add("shake"); }
/* Expensive purchases get a confirm — elegant, one line, not a nag screen. */
const BIG_PURCHASE = 25000;
/* The one chest that never asks twice. Kept as a function rather than an
   `id==="ultra"` sprinkled through three call sites, so the rule is stated
   once and reads as a rule. */
function isUltraChest(id){ return id==="ultra"; }
/* Where a purchase was launched from, captured as a POINT rather than an
   element: confirming a buy re-renders the grid, so by the time the chip
   flies, the card that was clicked is a detached node with a zeroed rect.
   Set on intent, consumed when the server confirms — a rejected buy never
   animates a spend that did not happen. */
let lastSpendPt=null;
function spendOrigin(el){
  const r = el && el.getBoundingClientRect ? el.getBoundingClientRect() : null;
  return (r && r.width) ? { x: r.left + r.width/2, y: r.top + r.height/2 } : null;
}
function tryBuy(it,card){
  AudioFX.ensure();
  lastSpendPt = spendOrigin(card);
  const e=econOf(it.id);
  // A deal is checked BEFORE the "does this even have a normal price" bail —
  // a chest/daily/ultra exclusive has no normal price (e.price is null) and
  // would otherwise always fall through to openItemDetail() here without
  // ever attempting the purchase, even when it's genuinely on today's shelf.
  const deal=(it.type!=="emote") ? activeDealFor(it.id) : null;
  if(!deal && (!e || typeof e.price!=="number")){ openItemDetail(it.id); return; }
  const price=deal?deal.price:e.price;
  if(PROFILE.coins<price){
    shakeCard(card);
    AudioFX.play("shop_broke",{vol:.32})||AudioFX.deny();
    toast(`Not enough gold — ${it.name} costs ${gold(price)}. Play a match, finish the Daily, or open a chest!`);
    return;
  }
  if(price>=BIG_PURCHASE && !window.confirm(`Buy ${it.name} for ${gold(price)}?\n\nYou'll have ${gold(PROFILE.coins-price)} left.`)) return;
  socket.emit("shop_buy",{itemId:it.id, featured:!!deal});
}

/* ---- CHESTS TAB: the chest store + your vault ----
   Cards are deliberately minimal — art, name/tier/flavor, ONE reward
   highlight, one primary action, and a secondary "View contents" that opens
   the full odds/pity/sources drawer (openChestDetail). Everything that used
   to live on the card (odds bars, guarantee list, sources, pity meters) is
   still there — it just lives in the drawer now instead of six lines deep
   on every card. */
function chestsTabHtml(){
  if(!ECONOMY) return '<div class="empty-note">Loading the chest tables…</div>';
  const owned=chestsOwned();
  const pity=(PROFILE&&PROFILE.pityStatus)||null;
  // One honest sentence, not a two-bar panel — the full pity breakdown lives
  // in each chest's "View contents" drawer now.
  /* The pity line used to sit here as a paragraph above the shelf. It says
     exactly what the context row now says (see shopContextHtml), and one
     sentence twice on one screen is a rendering bug with a rationale — so this
     tab is nothing but its chests, and the row above carries the words. */
  const cards=(ECONOMY.chests||[]).map(c=>{
    const have=owned[c.id]||0;
    const buyable=(ECONOMY.buyableChests||[]).includes(c.id);
    const canAfford=PROFILE && PROFILE.coins>=(c.price||Infinity);
    const gap=(c.exclusives||[]).filter(id=>!ownsCosmeticId(id)).length;
    const topRar=chestTopRarity(c);
    // "Recommended" is computed from the player's actual collection gap — it
    // is never a marketing label. Falls back to the chest's rarity ceiling.
    const highlight = gap>0 && have===0
      ? `💡 ${gap} exclusive cosmetic${gap===1?"":"s"} waiting inside`
      : `Up to <b style="color:${rarityColor(topRar)}">${rarityLabel(topRar)}</b> rewards`;
    /* ONE chest at a time from the shelf. Opening is a ceremony — the charge,
       the lid, the reveal — and firing five of them off a store card turned it
       into a spreadsheet. Batch opening still exists, but it lives in the
       vault behind the "chests waiting" pill, where "empty my whole vault" is
       the thing you actually came to do. */
    const primary = have>0
      ? `<button class="btn good cc-primary" data-open="${c.id}" data-n="1">Open one${have>1?` <small class="cc-have">${have} in vault</small>`:""}</button>`
      : buyable
        ? `<button class="btn ${canAfford?"primary":""} cc-primary" data-buychest="${c.id}">Buy · ${gold(c.price)}</button>`
        : `<span class="btn ghosty cc-primary" aria-disabled="true">🔒 Win one to open it</span>`;
    /* --sb-phase scatters everything the card animates; --phase is the same
       number under the name the chest RIG reads, because a <use>'s shadow tree
       can only be reached through inherited custom properties (see the idle
       block in /img/chests.svg). --idle and --lid are pulled apart per tier so
       no two chests on the shelf share a cycle length either — an offset alone
       still leaves five chests moving at one speed. */
    const ph = phaseFor(c.id);
    const tier = (ECONOMY.chests || []).findIndex(x => x.id === c.id);
    const idle = (4.2 + (tier < 0 ? 0 : tier) * 0.37).toFixed(2);
    const lid  = (15.5 + (tier < 0 ? 0 : tier) * 1.31).toFixed(2);
    /* cc-rim / cc-halo / cc-pull are the ULTRA hover rig (see "THE ULTRA
       CHEST ANSWERS A CURSOR" in style.css). They are emitted on every card
       because the shelf is one template, and they cost nothing on the other
       four: at opacity 0 with no animation declared, an element is not an
       animation — the compositor never sees them until an ultra hover turns
       them on. */
    return `<div class="chest-card" data-chest="${c.id}"
      style="--sb-phase:${ph};--phase:${ph};--idle:${idle}s;--lid:${lid}s">
      <span class="cc-rim" aria-hidden="true"></span>
      <div class="cc-art-wrap">
        <span class="cc-pool" aria-hidden="true"></span>
        <i class="cc-halo" aria-hidden="true"></i>
        ${chestArtHtml(c.id)}
        <i class="cc-pull" aria-hidden="true"></i>
        <span class="cc-motes" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i></span>
        <span class="cc-burst" aria-hidden="true"></span>
      </div>
      <div class="cc-body">
        <div class="cc-name">${escapeHtml(c.name)}</div>
        <div class="cc-tier">${chestTierLabel(c.id)}${have>0?` · ${have} in vault`:""}</div>
        <p class="cc-blurb">${escapeHtml(c.blurb)}</p>
        <p class="cc-highlight">${highlight}</p>
      </div>
      <div class="cc-actions">
        ${primary}
        <button type="button" class="btn ghosty cc-view" data-chestinfo="${c.id}">View contents</button>
      </div>
    </div>`;
  }).join("");
  // .shop-paged: the chest CARDS are what pages.
  return `<div class="chest-grid shop-paged">${cards}</div>`;
}
function ownsCosmeticId(id){
  if(!PROFILE||!PROFILE.owned) return false;
  return ["avatars","frames","bombs","arrows","backgrounds"].some(k=>(PROFILE.owned[k]||[]).includes(id));
}
/* ---- the chest shelf's heartbeat ----
   Everything else on a chest card loops: the lid rocks, the pool breathes, the
   embers rise. Loops are what make the shelf feel alive, and they are also
   what makes it feel MECHANICAL after fifteen seconds — you learn the cycle
   and stop seeing it. This is the part you cannot learn: one chest, chosen at
   random, snaps a ring of light outward and takes a small knock, and then
   nothing happens again for somewhere between four and eleven seconds.

   The rules it follows are the ones that keep a random flourish from becoming
   a nuisance:
     · ONE card at a time, never two — two at once reads as a page glitch;
     · never the same card twice running, so it never looks like one chest is
       broken;
     · only while the chest tab is actually on screen. The interval is
       re-armed from inside the timeout rather than set on a loop, so a shop
       left open in a background tab is not queueing up bursts to fire all at
       once when it comes back;
     · off entirely under reduced motion, and off when the document is hidden.
   The class is removed on animationend rather than on a timer, so re-adding it
   always restarts the animation — but it has to wait for the RIGHT one. The
   class starts two animations (the card's knock and the ring's expansion) and
   animationend bubbles, so an unfiltered one-shot listener fires on whichever
   finishes first and cuts the other one off half-drawn. */
let chestPulseTimer = null, chestPulseLast = "";
function stopChestPulse(){
  clearTimeout(chestPulseTimer); chestPulseTimer = null; chestPulseLast = "";
  // The shelf is going away; anything it was holding on the page goes with it.
  holdUltraAtmosphere(false);
}
function startChestPulse(){
  stopChestPulse();
  if(prefersReducedMotion()) return;
  const tick = () => {
    chestPulseTimer = null;
    const grid = $("shopGrid");
    const cards = grid ? [...grid.querySelectorAll(".chest-card")] : [];
    if(!cards.length || CURRENT_SCREEN !== "shop"){ stopChestPulse(); return; }
    if(!document.hidden){
      const pool = cards.length > 1 ? cards.filter(c => c.dataset.chest !== chestPulseLast) : cards;
      const card = pool[Math.floor(Math.random() * pool.length)];
      if(card){
        chestPulseLast = card.dataset.chest || "";
        card.classList.remove("cc-lively");
        void card.offsetWidth;                 // restart the animation, not resume it
        card.classList.add("cc-lively");
        const done = e => {
          if(e.animationName !== "ccBurst") return;   // the longer of the two
          card.removeEventListener("animationend", done);
          card.classList.remove("cc-lively");
        };
        card.addEventListener("animationend", done);
      }
    }
    arm();
  };
  const arm = () => { chestPulseTimer = setTimeout(tick, 4000 + Math.random() * 7000); };
  arm();
}

function wireChestCards(){
  startChestPulse();
  $("shopGrid").querySelectorAll(".chest-card").forEach(card=>{
    const id=card.dataset.chest, info=chestInfoOf(id);
    const buy=card.querySelector("[data-buychest]");
    if(buy) buy.addEventListener("click",()=>{
      AudioFX.ensure();
      lastSpendPt = spendOrigin(buy);
      const cost=info.price;
      if(PROFILE.coins<cost){ shakeCard(card); AudioFX.play("shop_broke",{vol:.32})||AudioFX.deny(); toast(`Not enough gold — that's ${gold(cost)}.`); return; }
      /* No modal in front of the Ultra Chest. It is the endgame purchase, the
         one thing on the shelf a player saves 60,000 gold FOR, and a browser
         confirm() is the least ceremonious object a computer can put on a
         screen — it took the biggest moment in the shop and made it feel like
         a permissions prompt. The price is on the button, the wallet is in the
         header, and the "not enough gold" check above is the only guard that
         ever actually protected anybody. Every other chest keeps the receipt
         because a ×10 Golden is a slip of the finger, not a decision. */
      if(!isUltraChest(id) && cost>=BIG_PURCHASE
         && !window.confirm(`Buy ${info.name} for ${gold(cost)}?\n\nYou'll have ${gold(PROFILE.coins-cost)} left.\nChests go to your vault — nothing opens automatically.`)) return;
      socket.emit("chest_buy",{chestId:id, qty:1});
    });
    const open=card.querySelector("[data-open]");
    if(open) open.addEventListener("click",()=>openChests(id, Math.max(1, Number(open.dataset.n)||1)));
    const info2=card.querySelector("[data-chestinfo]");
    if(info2) info2.addEventListener("click",()=>openChestDetail(id));
    /* The whole card opens the details, not just the "View contents" button —
       the art and the empty space below the blurb are the largest targets on
       the card and clicking them used to do nothing at all.

       Deliberately a delegated click rather than role="button" on the card:
       the card already CONTAINS buttons, and a button inside a button is
       invalid and confuses assistive tech. So mouse users get the whole
       surface, keyboard and screen-reader users keep the real button, and
       clicks that land on any control are left to that control. */
    card.addEventListener("click",e=>{
      if(e.target.closest("button,a,input,[role=button]")) return;
      openChestDetail(id);
    });
    card.addEventListener("mouseenter",()=>{
      const now=Date.now();
      if(wireChestCards._hoverAt && now-wireChestCards._hoverAt<90) return;
      wireChestCards._hoverAt=now;
      /* The Ultra card does not get the shelf's hover blip. It gets the
         room: the living backdrop and the page veil take on the ultra
         atmosphere and HOLD it while the cursor is there (the same hold the
         item rail uses for an ultra-exclusive cosmetic — see
         rarityAtmosphereFor), under a low swell instead of a click.

         The CSS half of this hover is in style.css under "THE ULTRA CHEST
         ANSWERS A CURSOR"; this is the half a stylesheet cannot do, because
         the fog behind the shop is WebGL. */
      if(id==="ultra"){
        holdUltraAtmosphere(true);
        // Its own throttle: the swell runs the best part of a second, and the
        // shelf's 90ms guard would let a cursor wandering on and off the card
        // stack four of them on top of each other.
        if(now-(wireChestCards._ultraAt||0)>1100){ wireChestCards._ultraAt=now; AudioFX.chestHover("ultra"); }
        return;
      }
      AudioFX.play("ui_hover",{vol:.15});
    });
    if(id==="ultra"){
      card.addEventListener("mouseleave",()=>holdUltraAtmosphere(false));
      // A card can be removed mid-hover (a purchase re-renders the shelf), and
      // mouseleave never fires on a node that is already gone — so the tab
      // teardown releases the hold too (see stopChestPulse).
    }
  });
}
/* The ultra hover's page-level half. Kept in one place because three things
   have to agree on whether it is currently held: the card's own pointer
   events, the shelf teardown, and the item rail — which uses the SAME hold
   for an ultra-exclusive cosmetic and would otherwise have its atmosphere
   released out from under it by a stray mouseleave. Only ever releases a
   hold this function is the one that took. */
let ultraHoverHeld=false;
function holdUltraAtmosphere(on){
  if(!window.FXE || !FXE.rarityHold) return;
  if(on){ if(ultraHoverHeld) return; ultraHoverHeld=true; FXE.rarityHold("ultra"); return; }
  if(!ultraHoverHeld) return;
  ultraHoverHeld=false;
  if(RAIL_ID===null && FXE.rarityRelease) FXE.rarityRelease();
}
socket.on("chest_result", res=>{
  if(!res.ok){ AudioFX.play("ui_error",{vol:.3})||AudioFX.deny(); toast(res.error||"Couldn't do that."); return; }
  PROFILE=res.profile; renderHeader(); saveProfileBackup();
  /* Buying a chest is a promise of joy, so it sounds like one: a fistful of
     coins on the counter, a sparkling run up, and the chord blooming open. */
  if(AudioFX.play("chest_buy",{vol:.5})) AudioFX.coinCascade(5);
  else AudioFX.play("shop_buy",{vol:.38})||AudioFX.correct(1);
  if(window.FXE && res.cost>0)
    FXE.deltaChip(lastSpendPt || $("shopGrid"), $("headerCoins"), "− " + gold(res.cost), "spend");
  lastSpendPt=null;
  const info=chestInfoOf(res.chestId);
  toast(`${res.qty} × ${info?info.name:"chest"} added to your vault — open whenever you like.`);
  if(CURRENT_SCREEN==="shop") renderShop();
});

/* ---- COLLECTION TAB ---- */
/* ---- the trophy case ----
   Prize cosmetics are deliberately outside the collection percentage (you
   cannot buy your way to a Champion's crown, so counting them would leave
   most players permanently "incomplete"). That decision left them with
   nowhere to be SEEN except the slots you happen to have filled — you could
   not find out what exists, what a set is, or how close you were to one.

   This is that place. Grouped by themed set, because a set is the only thing
   in the prize catalog that is pure metadata: completing one grants nothing,
   it just means you look like you won a week rather than wearing five
   unrelated colours. Nothing here is buyable and nothing links to the shop —
   the source line is the whole call to action. */
function prizeSetGroups(){
  const sets=(CATALOG&&CATALOG.prizeSets)||{};
  const items=allPrizes().filter(prizeVisible);
  const groups=Object.keys(sets).map(id=>({
    id, name:sets[id].name, blurb:sets[id].blurb, accent:sets[id].accent,
    items:items.filter(p=>p.set===id)
  })).filter(g=>g.items.length);
  const loose=items.filter(p=>!p.set||!sets[p.set]);
  if(loose.length) groups.push({ id:"solo", name:"Standalone prizes",
    blurb:"Earned on their own terms — no set, no matching pieces.", accent:"#9fb0c9", items:loose });
  return groups;
}
function prizeCaseHtml(){
  const groups=prizeSetGroups();
  if(!groups.length) return "";
  const all=allPrizes().filter(prizeVisible);
  const won=all.filter(ownsPrize).length;
  // A set counts as complete only against its FULL membership, hidden pieces
  // included — otherwise a hidden item would quietly make a set look finished.
  const sets=(CATALOG&&CATALOG.prizeSets)||{};
  const setsDone=Object.keys(sets).filter(id=>{
    const members=allPrizes().filter(p=>p.set===id);
    return members.length && members.every(ownsPrize);
  }).length;
  return `
    <h2 style="margin:18px 0 8px">🏆 Trophy case</h2>
    <p class="hint" style="margin:0 0 10px">Won, never bought. ${won} of ${all.length} prizes${
      Object.keys(sets).length?` · ${setsDone} of ${Object.keys(sets).length} sets complete`:""}.</p>
    ${groups.map(g=>{
      const owned=g.items.filter(ownsPrize).length, done=owned===g.items.length;
      return `<div class="pz-set ${done?"done":""}" style="--pz-set:${pzColor(g.accent,"#9fb0c9")}">
        <div class="pz-set-head">
          <b>${escapeHtml(g.name)}</b>
          <span class="pz-set-count">${owned} / ${g.items.length}${done?" ✔":""}</span>
        </div>
        <p class="pz-set-blurb">${escapeHtml(g.blurb)}</p>
        <div class="pz-set-items">${g.items.map(prizeCaseChip).join("")}</div>
      </div>`;
    }).join("")}`;
}
function prizeCaseChip(it){
  const have=ownsPrize(it);
  return `<div class="pz-case ${have?"have":"locked"}" style="--rc:${rarityColor(it.rarity)}"
      title="${escapeHtml(have?(it.flavor||it.name):prizeSourceLabel(it))}">
    <span class="pz-case-art">${have?prizeSwatchHtml(it.type,it,{compact:true}):'<span class="pz-sw pz-sw-locked">🔒</span>'}</span>
    <span class="pz-case-txt">
      <b>${escapeHtml(it.name)}</b>
      <small>${escapeHtml(have?rarityLabel(it.rarity)+" · "+it.type:prizeSourceLabel(it))}</small>
    </span>
  </div>`;
}

function renderCollectionTab(){
  const grid=$("shopGrid");
  const c=(PROFILE&&PROFILE.collection)||{owned:0,total:0,pct:0,byCategory:{},byRarity:{},chestExclusive:{owned:0,total:0}};
  const pity=(PROFILE&&PROFILE.pityStatus)||null;
  const catLabels={avatars:"😀 Avatars",frames:"🖼️ Frames",bombs:"💣 Bombs",arrows:"➤ Arrows",backgrounds:"🎨 Backgrounds"};
  const catBars=Object.entries(c.byCategory||{}).map(([k,v])=>`
    <div class="coll-bar" style="--cbc:var(--cool)"><b>${catLabels[k]||k}</b>
      <div class="cb-track"><i style="width:${v.total?Math.round(v.owned/v.total*100):0}%"></i></div>
      <small>${v.owned} / ${v.total}</small></div>`).join("");
  const rarBars=RARITY_ORDER.map(r=>{
    const v=(c.byRarity||{})[r]||{owned:0,total:0};
    return `<div class="coll-bar" style="--cbc:${rarityColor(r)}"><b>${rarityLabel(r)}</b>
      <div class="cb-track"><i style="width:${v.total?Math.round(v.owned/v.total*100):0}%"></i></div>
      <small>${v.owned} / ${v.total}</small></div>`;
  }).join("");
  const milestones=((ECONOMY&&ECONOMY.milestones)||[]).map(m=>{
    const done=c.pct>=m.pct;
    return `<div class="coll-ms ${done?"done":""}"><b class="ms-pct">${m.pct}%</b>
      <span>${done?"✔ Claimed":"Reward"}: ${gold(m.gold)} + ${chestName(m.chest)}</span></div>`;
  }).join("");
  const pityHtml = pity ? `
    <div class="pity-panel">
      <h3>🛡️ Upcoming guaranteed rewards</h3>
      <div class="pity-row"><span>${escapeHtml(pity.epicText)}</span>
        <div class="pity-bar"><i style="width:${Math.round((pity.sinceEpic/((ECONOMY&&ECONOMY.pity.epicAfter)||1))*100)}%"></i></div></div>
      <div class="pity-row"><span>${escapeHtml(pity.newText)}</span>
        <div class="pity-bar"><i style="width:${Math.round((pity.sinceNew/((ECONOMY&&ECONOMY.pity.newItemAfter)||1))*100)}%"></i></div></div>
    </div>` : "";
  const missing=sortItems(allCosmetics().filter(it=>visibleInShop(it)&&!ownsItem(it))).slice(0,12);
  grid.className="shop-grid";
  /* One section per panel rather than one panel holding all of them. The shop
     is a single screenful now (see fitShopPages), and pages are made of whole
     children — a Collection that arrived as one enormous child could only ever
     be page one of one, with everything past the fold clipped away. Split like
     this it pages the way the card tabs do, a couple of panels at a time. */
  grid.innerHTML=`
    <section class="coll-sec">
      <div class="coll-hero">
        <div class="coll-ring" style="--pct:${c.pct}"><b>${c.pct}%</b></div>
        <div class="ch-text">
          <h3>${c.owned} of ${c.total} cosmetics collected</h3>
          <p>Chest-exclusive: ${c.chestExclusive.owned} / ${c.chestExclusive.total} · Chests in your vault: ${totalChests()}</p>
        </div>
      </div>
    </section>
    ${pityHtml ? `<section class="coll-sec">${pityHtml}</section>` : ""}
    <section class="coll-sec"><h2>By category</h2><div class="coll-bars">${catBars}</div></section>
    <section class="coll-sec"><h2>By rarity</h2><div class="coll-bars">${rarBars}</div></section>
    <section class="coll-sec"><h2>Collection milestones</h2><div class="coll-milestones">${milestones}</div></section>
    <section class="coll-sec">${prizeCaseHtml()}</section>
    <section class="coll-sec"><h2>Still missing</h2></section>
    ${missing.map(itemCardHtml).join("") || '<div class="empty-note" style="grid-column:1/-1">🏆 You own every cosmetic in the game. Absolute legend.</div>'}`;
  wireItemCards();
}

/* ---- ITEM DETAIL PANEL ---- */
let detailPrevFocus=null;
function openItemDetail(id){
  const it=findShopItem(id); if(!it) return;
  const e=econOf(id);
  const rar=e?e.rarity:(it.rarity||"common");
  const owned=ownsItem(it), equipped=owned&&isEquipped(it);
  // A deal is checked independently of the normal buyable gate — it is the
  // one thing that can make a chest/daily/ultra exclusive purchasable here.
  const deal=(!owned && it.type!=="emote") ? activeDealFor(id) : null;
  const buyable=!!(deal || (e && (e.pool==="core"||e.pool==="shop") && typeof e.price==="number"));
  const price=deal?deal.price:(e?e.price:null);
  const chestRows=(e?e.chests:[]||[]).map(cid=>{
    const info=chestInfoOf(cid); if(!info) return "";
    return `<div class="id-row"><span>${info.emoji} ${escapeHtml(info.name)}</span><b>${((info.odds[rar]||0)*100).toFixed(1)}% per ${rarityLabel(rar).toLowerCase()} slot</b></div>`;
  }).join("");
  // Matching set = same rarity + same source, i.e. things that read as a family.
  const set=allCosmetics().filter(x=>x.id!==it.id && econOf(x.id) && econOf(x.id).rarity===rar && econOf(x.id).pool===(e?e.pool:"core")).slice(0,8);
  const catInfo=(PROFILE&&PROFILE.collection&&PROFILE.collection.byRarity&&PROFILE.collection.byRarity[rar])||null;
  detailPrevFocus=document.activeElement;
  $("itemDetailCard").innerHTML=`
    <button class="id-close" id="idClose" aria-label="Close">✕</button>
    <div class="id-hero" style="--rar:${rarityColor(rar)}">${detailPreviewHtml(it)}</div>
    <h2 id="idName">${escapeHtml(it.name)}</h2>
    <b class="id-rar" style="--rar:${rarityColor(rar)}">${rarityLabel(rar)}${e&&e.pool!=="core"&&e.badge?" · "+escapeHtml(e.badge):""}</b>
    <p class="id-flavor">${escapeHtml(itemFlavor(it,rar))}</p>
    <div class="id-rows">
      <div class="id-row"><span>How to get it</span><b>${escapeHtml(e?e.label:((it.unlock&&it.unlock.label)||"Keep playing"))}</b></div>
      ${!owned&&featProgress(it.id)?`<div class="id-row"><span>Your progress</span><b>${escapeHtml(featProgress(it.id))}</b></div>`:""}
      ${deal?`<div class="id-row"><span>🔥 Featured deal, today only</span><b><s style="opacity:.55;font-weight:600">${gold(deal.originalPrice)}</s> ${gold(deal.price)} <small>(-${deal.discountPct}%)</small></b></div>`
        : buyable?`<div class="id-row"><span>Direct price</span><b>${gold(e.price)}</b></div>`:""}
      ${owned?'<div class="id-row"><span>Status</span><b style="color:var(--good)">✔ In your collection</b></div>':""}
      ${catInfo?`<div class="id-row"><span>${rarityLabel(rar)} collected</span><b>${catInfo.owned} / ${catInfo.total}</b></div>`:""}
      ${!owned&&e&&e.chests&&e.chests.length?`<div class="id-row"><span>Duplicate value</span><b>${gold((ECONOMY&&ECONOMY.duplicateGold&&ECONOMY.duplicateGold[rar])||0)}+</b></div>`:""}
    </div>
    ${chestRows?`<h3 style="font-size:.7rem;letter-spacing:.1em;text-transform:uppercase;color:var(--dim);margin-bottom:6px">Chest odds for this rarity</h3><div class="id-rows">${chestRows}</div>`:""}
    <div class="id-actions">
      ${equipped?'<button class="btn ghosty" disabled>✔ Equipped</button>'
        : owned&&it.type!=="emote"?'<button class="btn primary" id="idEquip">Equip it</button>'
        : owned?'<button class="btn primary" id="idEquip">Toggle in loadout</button>'
        : buyable?`<button class="btn primary" id="idBuy">🛍️ Buy for ${gold(deal?deal.price:e.price)}</button>`
        : (e&&e.chests&&e.chests.length?`<button class="btn good" id="idGoChest">🎁 See ${chestName(e.chests[0])}</button>`:"")}
    </div>
    ${set.length?`<h3 style="font-size:.7rem;letter-spacing:.1em;text-transform:uppercase;color:var(--dim);margin:14px 0 6px">Matching set</h3>
      <div class="id-set">${set.map(x=>`<button class="id-set-item ${ownsItem(x)?"owned":""}" data-jump="${x.id}" title="${escapeHtml(x.name)}">${setIcon(x)}</button>`).join("")}</div>`:""}`;
  const panel=$("itemDetail");
  panel.hidden=false;
  $("itemDetailCard").focus();
  AudioFX.play("ui_page_open",{vol:.16});
  $("idClose").addEventListener("click",closeItemDetail);
  $("idEquip")?.addEventListener("click",()=>{ if(it.type==="emote") toggleEmoteEquip(it,null); else doEquipItem(it); closeItemDetail(); });
  $("idBuy")?.addEventListener("click",()=>{ tryBuy(it,null); closeItemDetail(); });
  $("idGoChest")?.addEventListener("click",()=>{ closeItemDetail(); setShopTab("chests"); });
  panel.querySelectorAll("[data-jump]").forEach(b=>b.addEventListener("click",()=>openItemDetail(b.dataset.jump)));
}
function detailPreviewHtml(it){
  if(it.type==="emote") return it.emoji;
  if(it.type==="avatar") return AV.avatarMarkup({avatarId:it.id, size:"xl", decorative:true});
  if(it.type==="frame") return frameSwatchHtml(it.key,{size:"lg"});
  if(it.type==="bomb") return `<span class="live-bomb"><i class="live-fuse"></i><span class="mini-bomb bs-${it.key}" style="width:76px;height:76px"></span></span>`;
  if(it.type==="background") return `<span class="bg-swatch ${bgClass(it.key)}" style="width:180px;height:84px;border-radius:14px"></span>`;
  return `<span class="arrow-track" style="width:180px;height:56px">${arrowSwatchHtml(it.key,{w:180,h:56,fontSize:"2.4rem"})}</span>`;
}
function setIcon(x){
  if(x.type==="emote") return x.emoji;
  if(x.type==="avatar") return AV.avatarMarkup({avatarId:x.id, size:"sm", decorative:true});
  if(x.type==="bomb") return `<span class="mini-bomb bs-${x.key}" style="width:28px;height:28px"></span>`;
  if(x.type==="background") return `<span class="bg-swatch ${bgClass(x.key)}" style="width:28px;height:28px;border-radius:7px"></span>`;
  if(x.type==="frame") return frameSwatchHtml(x.key,{size:"xs"});
  return arrowSwatchHtml(x.key,{w:42,h:20,pad:4,fontSize:"1rem"});
}
function itemFlavor(it,rar){
  const e=econOf(it.id);
  /* The expansion's cosmetics each ship a written line of their own, so use
     it. The generic per-type sentence below stays as the fallback for
     everything that predates them and has nothing to say for itself. */
  if(it.flavor) return [it.flavor, it.collectionName?`Part of the ${it.collectionName} set.`:""].filter(Boolean).join(" ");
  const byType={avatar:"Your face in every lobby.",frame:"The ring around your card.",
    bomb:"The bomb you watch all match. Yours alone — nobody else sees it.",
    arrow:"The trail your pass leaves across the arena.",background:"The art behind your name and avatar.",
    emote:"A reaction, not a chat message."};
  const bySource={chest:"Only found in chests.",daily:"Only found in Daily Chests.",
    ultra:"Only in Ultra Chests, from the Chad Bot's own loot table.",
    shop:"Bought outright. No chest will ever drop it.",secret:"You were not meant to find this one.",
    feat:"Earned, never sold — the receipt for a very long unlucky streak."};
  return [byType[it.type]||"", e&&bySource[e.pool]||"", rar==="legendary"?"People will notice.":""].filter(Boolean).join(" ");
}
function closeItemDetail(){
  $("itemDetail").hidden=true;
  // Emptied once it has faded: a card that blanks first collapses in view.
  clearTimeout(closeItemDetail._t);
  closeItemDetail._t=setTimeout(()=>{ if($("itemDetail").hidden) $("itemDetailCard").innerHTML=""; },260);
  if(detailPrevFocus && detailPrevFocus.focus) detailPrevFocus.focus();
  detailPrevFocus=null;
}
$("itemDetailVeil")?.addEventListener("click",closeItemDetail);
/* Escape closes the details drawer. The document-level Escape handler
   deliberately steps aside for this panel (it owns its own key, like the vault
   and the chest stage do) — but nothing was ever listening on the other side,
   so Escape simply did nothing and the ✕ was the only way out. This is that
   other side. Registered in the capture phase and stopped here so the same
   press cannot also fall through to the nav/settings shortcut underneath. */
document.addEventListener("keydown",e=>{
  if(e.key!=="Escape" || $("itemDetail").hidden) return;
  e.preventDefault(); e.stopPropagation();
  AudioFX.play("ui_click_lo",{vol:.16});
  closeItemDetail();
},true);
function openChestDetail(id){
  const c=chestInfoOf(id); if(!c) return;
  const buyable=(ECONOMY.buyableChests||[]).includes(id);
  const have=chestsOwned()[id]||0;
  const pity=(PROFILE&&PROFILE.pityStatus)||null;
  const epicEligible=(ECONOMY.pity&&ECONOMY.pity.epicEligible||[]).includes(id);
  const exclusives=(c.exclusives||[]).map(cid=>{
    const it=findShopItem(cid); if(!it) return "";
    return `<button class="id-set-item ${ownsCosmeticId(cid)?"owned":""}" data-jump="${cid}" title="${escapeHtml(it.name)}">${setIcon(it)}</button>`;
  }).join("");
  detailPrevFocus=document.activeElement;
  $("itemDetailCard").innerHTML=`
    <button class="id-close" id="idClose" aria-label="Close">✕</button>
    <div class="id-hero id-hero-chest" style="--rar:${rarityColor("legendary")}">${chestArtHtml(c.id)}</div>
    <h2 id="idName">${escapeHtml(c.name)}</h2>
    <b class="id-rar">${chestTierLabel(c.id)} · ${c.slots} reward slot${c.slots===1?"":"s"} · ${c.poolSize} possible cosmetics</b>
    <p class="id-flavor">${escapeHtml(c.blurb)}</p>
    <div class="id-rows">
      <div class="id-row"><span>You have</span><b>${have}</b></div>
      <div class="id-row"><span>Gold, always</span><b>${gold(c.gold[0])} – ${gold(c.gold[1])}</b></div>
      ${c.guaranteedMinRarity?`<div class="id-row"><span>Guaranteed</span><b>${rarityLabel(c.guaranteedMinRarity)}-or-better</b></div>`:""}
      ${c.guaranteeNew?'<div class="id-row"><span>Duplicate rule</span><b>Always something new (while any remain)</b></div>':'<div class="id-row"><span>Duplicate rule</span><b>Unowned items come first, always</b></div>'}
      ${RARITY_ORDER.filter(r=>(c.odds[r]||0)>0).map(r=>
        `<div class="id-row"><span style="color:${rarityColor(r)}">${rarityLabel(r)}</span><b>${(c.odds[r]*100).toFixed(1)}% · dupe pays ${gold(c.duplicateGold[r])}</b></div>`).join("")}
      <div class="id-row"><span>Price</span><b>${c.price?gold(c.price):"Not for sale — win it"}</b></div>
    </div>
    ${pity?`<div class="id-rows"><h3 class="id-subhead">🛡️ Bad-luck protection</h3>
      ${epicEligible?`<div class="id-row"><span>Epic-or-better</span><b>${escapeHtml(pity.epicText)}</b></div>`:""}
      <div class="id-row"><span>New cosmetic</span><b>${escapeHtml(pity.newText)}</b></div>
    </div>`:""}
    <div class="id-rows"><div class="id-row"><span>How to earn it</span><b>${c.sources.map(escapeHtml).join("<br>")}</b></div></div>
    ${exclusives?`<h3 class="id-subhead">Found only in this chest</h3><div class="id-set">${exclusives}</div>`:""}
    <div class="id-actions">
      ${have>0?`<button class="btn good" id="idOpenChest">Open one${have>1?` <small class="cc-have">${have} in vault</small>`:""}</button>`:""}
      ${buyable?`<div class="id-buy-row">
        <div class="cc-qty" id="idQty"><button type="button" data-qty="-1" aria-label="Fewer">−</button><b data-qtyval="1">1</b><button type="button" data-qty="1" aria-label="More">+</button></div>
        <button class="btn primary" id="idBuyChest">Buy · <span data-cost>${gold(c.price)}</span></button>
      </div>`:""}
    </div>`;
  $("itemDetail").hidden=false;
  $("itemDetailCard").focus();
  $("idClose").addEventListener("click",closeItemDetail);
  $("itemDetailCard").querySelectorAll("[data-jump]").forEach(b=>b.addEventListener("click",()=>openItemDetail(b.dataset.jump)));
  $("idOpenChest")?.addEventListener("click",()=>{ closeItemDetail(); openChests(id, 1); });
  if(buyable){
    let qty=1;
    const qtyEl=$("itemDetailCard").querySelector("[data-qtyval]"), costEl=$("itemDetailCard").querySelector("[data-cost]");
    const syncQty=()=>{ qtyEl.textContent=String(qty); costEl.textContent=gold(c.price*qty); };
    $("itemDetailCard").querySelectorAll("[data-qty]").forEach(b=>b.addEventListener("click",()=>{
      qty=Math.max(1,Math.min(ECONOMY.maxBuyQty||10, qty+Number(b.dataset.qty))); syncQty(); AudioFX.play("ui_click",{vol:.16});
    }));
    $("idBuyChest").addEventListener("click",()=>{
      AudioFX.ensure();
      lastSpendPt = spendOrigin($("idBuyChest"));
      const cost=c.price*qty;
      if(!PROFILE || PROFILE.coins<cost){ AudioFX.play("shop_broke",{vol:.32})||AudioFX.deny(); toast(`Not enough gold — that's ${gold(cost)}.`); return; }
      // Same rule as the shelf: the Ultra Chest is bought, not negotiated.
      if(!isUltraChest(id) && cost>=BIG_PURCHASE
         && !window.confirm(`Buy ${qty} × ${c.name} for ${gold(cost)}?\n\nYou'll have ${gold(PROFILE.coins-cost)} left.`)) return;
      socket.emit("chest_buy",{chestId:id, qty});
      closeItemDetail();
    });
  }
}

socket.on("shop_result", res=>{
  if(res.ok){
    PROFILE=res.profile; renderHeader(); renderAvatarPicker(); saveProfileBackup();
    if(CURRENT_SCREEN==="shop"){ renderShop(); refreshRail(); }
    if(!AudioFX.play("shop_buy",{vol:.38})) AudioFX.correct(1);
    // The server echoes back whatever it actually charged — which is the
    // Featured sale price when the item was on sale, and the catalog price
    // otherwise — so the spend chip and FX never disagree with the receipt.
    const price=res.item.price||0;
    if(window.FXE && price>0)
      FXE.deltaChip(lastSpendPt || $("shopGrid"), $("headerCoins"), "− " + gold(price), "spend");
    lastSpendPt=null;
    if(price>=BIG_PURCHASE) AudioFX.play("rare_unlock",{vol:.42,when:.35});
    const card=$("shopGrid").querySelector(`[data-id="${res.item.id}"]`);
    const n=Math.min(46, 12+Math.round(price/2500));
    const ems = price>=BIG_PURCHASE ? ["💎","🪙","✨","👑","🎉","⭐"] : price>=6000 ? ["🪙","✨","🎉","⭐"] : ["✨","🛍️","⭐","🎉"];
    burstFX(n, ems, card||$("shopGrid"));
    if(price>=BIG_PURCHASE) setTimeout(()=>burstFX(Math.round(n*.6), ["🪙","💰","✨"], card||$("shopGrid")), 240);
    // A legendary landing in your collection is the loudest moment the shop
    // has outside a chest: the backdrop flashes its atmosphere and, for the
    // prestige anchors, the whole screen celebrates.
    const rar=(econOf(res.item.id)||{}).rarity;
    if(window.FXE && rar==="legendary"){
      FXE.rarityFlash(rarityAtmosphereFor(res.item)||"legendary", 1600);
      if(price>=BIG_PURCHASE) FXE.confetti(40);
    }
    AudioFX.chestPayoff(rar||"common","golden");
    toast((res.item.type==="emote" ? "Unlocked: " : "Unlocked & equipped: ")+res.item.name+"!");
    if(res.milestones && res.milestones.length) queueMilestoneToasts(res.milestones);
  } else { AudioFX.play("ui_error",{vol:.28})||AudioFX.deny(); toast(res.error||"Couldn't buy that."); }
});

function queueMilestoneToasts(list){
  list.forEach((m,i)=>setTimeout(()=>{
    AudioFX.play("personal_best",{vol:.35});
    toast(`🏅 Collection ${m.pct}% — ${gold(m.gold)} and a ${(chestInfoOf(m.chest)||{}).name||"chest"}!`);
  }, 700*i));
}
function announceEconWelcome(w){
  setTimeout(()=>{
    toast(`✨ New chest economy! Your gold was converted ×${w.multiplier} and a Golden Chest is waiting in your vault.`);
    AudioFX.play("rare_unlock",{vol:.34});
  }, 1400);
}
/* ---- shop juice: tilt, mouse lighting, magnetic buttons, parallax ----
   One delegated pointermove on the grid (survives re-renders), rAF-throttled,
   transform/opacity only. Skipped entirely on touch or reduced-motion. */
(function initShopJuice(){
  const fancy = window.matchMedia && matchMedia("(pointer:fine)").matches
             && !(window.matchMedia && matchMedia("(prefers-reduced-motion:reduce)").matches);
  if(!fancy) return;
  const grid=$("shopGrid"), scr=$("screen-shop");
  if(!grid||!scr) return;
  let raf=0, lastEv=null, lastCard=null;
  const apply=()=>{
    raf=0; const e=lastEv; if(!e) return;
    const card=e.target.closest ? e.target.closest(".shop-item") : null;
    if(lastCard && lastCard!==card) resetCard(lastCard);
    if(card && grid.contains(card)){
      const r=card.getBoundingClientRect();
      const nx=(e.clientX-r.left)/r.width, ny=(e.clientY-r.top)/r.height; // 0..1
      // card tilt: rotate toward the cursor, capped small so text stays readable
      card.style.setProperty("--rx", ((ny-.5)*-9).toFixed(2)+"deg");
      card.style.setProperty("--ry", ((nx-.5)*11).toFixed(2)+"deg");
      // per-item PARALLAX: layers inside the card shift at different rates
      // (preview most, name less, rarity badge opposite) — see the --lx/--ly
      // multipliers in style.css. Cheap: two custom props, transform-only.
      card.style.setProperty("--lx", (nx-.5).toFixed(3));
      card.style.setProperty("--ly", (ny-.5).toFixed(3));
      // mouse-reactive light spot
      card.style.setProperty("--mx", (nx*100).toFixed(1)+"%");
      card.style.setProperty("--my", (ny*100).toFixed(1)+"%");
      card.classList.add("lit");
      // magnetic action button: leans toward the cursor when it's near
      const btn=card.querySelector(".si-action");
      if(btn){
        const br=btn.getBoundingClientRect();
        const dx=e.clientX-(br.left+br.width/2), dy=e.clientY-(br.top+br.height/2);
        const dist=Math.hypot(dx,dy), pull=Math.max(0,1-dist/150);
        btn.style.transform=`translate(${(dx*pull*.18).toFixed(1)}px,${(dy*pull*.18).toFixed(1)}px)`;
      }
      lastCard=card;
    }
  };
  const resetCard=c=>{ if(!c) return; c.classList.remove("lit"); c.style.removeProperty("--rx"); c.style.removeProperty("--ry"); c.style.removeProperty("--lx"); c.style.removeProperty("--ly");
    const b=c.querySelector(".si-action"); if(b) b.style.transform=""; };
  scr.addEventListener("pointermove",e=>{ lastEv=e; if(!raf) raf=requestAnimationFrame(apply); },{passive:true});
  grid.addEventListener("pointerleave",()=>{ resetCard(lastCard); lastCard=null; },{passive:true});
})();

/* ---- shop scroll parallax (touch / coarse pointers) ----
   Mobile-first companion to the cursor juice above: as the shop scrolls,
   each visible card's inner layers drift vertically based on how far the
   card is from the viewport center (--ly only; --lx stays 0). Same CSS
   multipliers as desktop, transform-only, rAF-throttled, and off entirely
   for prefers-reduced-motion. */
(function initShopScrollParallax(){
  const reduced = window.matchMedia && matchMedia("(prefers-reduced-motion:reduce)").matches;
  const coarse = window.matchMedia && matchMedia("(pointer:coarse)").matches;
  if(reduced || !coarse) return; // fine pointers already get the richer cursor version
  const grid=$("shopGrid"); if(!grid) return;
  let raf=0;
  const apply=()=>{
    raf=0;
    const vh=window.innerHeight||1;
    grid.querySelectorAll(".shop-item").forEach(card=>{
      const r=card.getBoundingClientRect();
      if(r.bottom<0 || r.top>vh) return; // off-screen, skip
      const centerOff=((r.top+r.height/2)/vh)-.5;        // -0.5 top … +0.5 bottom
      card.style.setProperty("--ly", Math.max(-.5,Math.min(.5,centerOff*-.9)).toFixed(3));
    });
  };
  const kick=()=>{ if(!raf) raf=requestAnimationFrame(apply); };
  window.addEventListener("scroll",kick,{passive:true});
  window.addEventListener("resize",kick,{passive:true});
  document.addEventListener("visibilitychange",kick);
  // re-run whenever the grid re-renders (buy, tab switch)
  new MutationObserver(kick).observe(grid,{childList:true});
  kick();
})();
/* (the shop_result handler now lives with the rest of the shop, above — it
   needs the economy table for prices and milestone toasts.) */


/* ================= CHEST OPENING =================
   Canonical state machine — every opening moves through the SAME seven
   states in the SAME order, and tap/click/hold-Space are the only inputs
   that exist: they all just push the SAME progress value harder. There is
   no second "skip" path and nothing ever jumps straight to the reward.

     READY → CHARGING → BREAKING_SEAL → OPENING → REVEALING → SUMMARY → COMPLETE

   · Rewards are ALREADY BANKED server-side before the first frame plays
     (see chest_open in server.js) — everything below is presentation.
     Closing the tab, refreshing, or losing the connection mid-cinematic
     cannot cost or duplicate anything. A refresh mid-opening resumes
     straight into SUMMARY via `pendingOpening` on the profile (see
     socket.on("profile_data") below) instead of replaying the animation.
   · CHARGING always resolves on its own, with zero input, so the cinematic
     can never strand a player: ~2.3–3.1s baseline for Bronze/Silver/Daily/
     Golden, where tapping or holding Space just gets there faster. The ULTRA
     is deliberately the other way round — its drift is a 26s safety net and
     the chest is opened by TAPPING it (twelve taps; see CHARGE_MS/TAP_STEP
     below) — but it still gets there on its own, because nothing here may
     require input to finish. REVEALING accelerates the same way: a tap
     reveals the next card immediately instead of waiting out its stagger.
   · Reduced motion gets a short, deliberate reveal (not a blank instant
     state) — rarity is always spelled out in words on the card too, never
     color alone. */
const ChestStage=(()=>{
  const el=id=>$(id);
  const art=()=>el("chestArt");
  const reduceMotion=()=>window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  /* ---- HOW A CHEST FILLS ----
     Three numbers per tier, and between them they decide whether the chest is
     something you WATCH or something you DO.

       CHARGE_MS   how long the chest takes with no input at all
       TAP_STEP    how much of the whole charge one tap is worth
       HOLD_RATE   how much a held finger/Space adds per millisecond

     Everything below the Ultra is unchanged: a Bronze is over before you have
     finished deciding whether to tap, which is right — it is a Bronze.

     THE ULTRA IS THE OPPOSITE, ON PURPOSE. It used to auto-fill in 4.6
     seconds, which meant the best moment in the game was four and a half
     seconds of watching a bar move on its own, with tapping as an optional
     way to make the wait shorter. That is a cutscene wearing a chest's
     clothes. Now the seals come off because YOU take them off: twelve taps,
     three of which break a lock, and the auto-drift is pulled right back to a
     safety net (26 seconds) so a player who puts the phone down still gets
     their loot and a player who is actually here is done in about three
     seconds of real, physical, one-tap-one-thump work.

     The floor under all of it: nothing is ever LOST by not tapping. Every
     reward was banked server-side before the first frame — see the header of
     this file. The taps buy the feeling, never the loot. */
  const CHARGE_MS={bronze:2300,silver:2300,daily:2300,golden:2700,ultra:26000};
  /* Twelve taps to open an Ultra. Deliberately not a round-feeling number of
     big steps: at 1/12 each tap is a visible but small bite, so the bar is
     something you have to keep working at rather than something three flicks
     dismiss. */
  const ULTRA_TAPS=12;
  const TAP_STEP={ultra:1/ULTRA_TAPS};
  const TAP_STEP_DEFAULT=0.15;
  const HOLD_RATE={ultra:0.00055};      // ~1.8s of holding, vs ~0.5s elsewhere
  const HOLD_RATE_DEFAULT=0.0021;
  function tapStep(){ return TAP_STEP[current&&current.chestId] ?? TAP_STEP_DEFAULT; }
  function holdRate(){ return HOLD_RATE[current&&current.chestId] ?? HOLD_RATE_DEFAULT; }
  let queue=[];            // openings still to be shown
  let batchSize=0;         // how many chests this run started with (the ×N multiplier)
  /* ---- THE SALVO ----
     "Open everything" used to be a CHAIN: charge a chest, break it, reveal it,
     press Open next, and do that five more times — a minute of the same four
     beats for a haul you already owned. A salvo is the same run collapsed onto
     one frame: every chest in the vault on stage together, one charge, and
     every lid leaving on the SAME frame, followed by the whole haul landing at
     once. salvoIds is what is on stage; salvoN is how many chests the single
     `current` opening was merged from (0 = an ordinary single-chest run). */
  let salvoIds=[], salvoN=0;
  const SALVO_MAX_RIGS=24;   // past this the grid is confetti, not chests
  let current=null;        // the opening being revealed
  let state="COMPLETE";
  // Mirrored onto #chestStage's [data-state] so devtools/QA can observe the
  // machine directly instead of guessing from timers.
  function setState(s){ state=s; const st=el("chestStage"); if(st) st.dataset.state=s; }
  let progress=0, heat=0, holding=false;
  let revealed=0, revealTimer=0;
  let chargeTick=null, revealHoldTick=null;
  /* The seal/lid timeline, kept so it can be KILLED. Its beats are gsap
     callbacks that all read `current`, and closing the stage sets `current` to
     null — so a stage closed mid-open used to throw out of enterRevealing on
     the next frame, from inside gsap's own ticker. Every entry point below
     guards on `current` as well: between a timer, a ticker and a timeline
     there is no single place that can promise the run is still alive. */
  let stageTl=null;
  let onEmpty=null;

  /* ---- pooled canvas particle burst — the ONLY particle system in the
     cinematic; rarity drives count/color/spread, nothing else spawns DOM
     nodes per-frame. Pool is fixed-size and reused, never reallocated. */
  const Particles=(()=>{
    const POOL_SIZE=160;
    let canvas=null, ctx=null, pool=null, running=false, lastT=0, dpr=1;
    function ensure(){
      if(pool) return;
      canvas=el("chestParticles"); if(!canvas) return;
      ctx=canvas.getContext("2d");
      pool=Array.from({length:POOL_SIZE},()=>({x:0,y:0,vx:0,vy:0,life:0,maxLife:0,size:0,color:"#fff",active:false}));
      resize();
      window.addEventListener("resize",resize);
    }
    /* The canvas is the whole STAGE now, not the arena. It used to be sized to
       .cs-arena — a box a few hundred pixels wide, inside a column with
       `overflow-y:auto` on it — so every spark died on a rectangle you could
       see, twice per open. Sparks are the loudest thing on the screen that is
       allowed to leave it. */
    function resize(){
      if(!canvas) return;
      dpr=Math.min(2,window.devicePixelRatio||1);
      const host=el("chestStage")||canvas.parentElement;
      const r=host.getBoundingClientRect();
      const w=Math.max(1,r.width), h=Math.max(1,r.height);
      const cw=Math.round(w*dpr), ch=Math.round(h*dpr);
      // Writing canvas.width CLEARS it and every live particle's coordinates
      // are in canvas pixels, so this must be a no-op unless the shape really
      // changed — otherwise a burst mid-flight wipes the one before it.
      if(canvas.width===cw && canvas.height===ch) return;
      canvas.width=cw; canvas.height=ch;
      canvas.style.width=w+"px"; canvas.style.height=h+"px";
    }
    /* Every call site below still speaks in the ARENA's 0..1 space, because
       that is the frame a chest lives in ("y:.58" means "out of the mouth").
       One translation, here, keeps all of them honest now that the canvas is
       bigger than the arena. */
    function toStage(x,y){
      const arena=el("chestArena"), host=el("chestStage");
      if(!arena||!host) return { x, y };
      const a=arena.getBoundingClientRect(), h=host.getBoundingClientRect();
      if(!a.width||!a.height||!h.width||!h.height) return { x, y };
      return { x:((a.left-h.left)+x*a.width)/h.width, y:((a.top-h.top)+y*a.height)/h.height };
    }
    function burst(n,{colors=["#fff"],x=.5,y=.42,speed=1,size=1}={}){
      ensure(); if(!ctx||!pool) return;
      resize();                       // the stage may have changed shape since the last open
      const at=toStage(x,y);
      const ox=at.x*canvas.width, oy=at.y*canvas.height;
      let spawned=0;
      for(const p of pool){
        if(p.active || spawned>=n) continue;
        const a=Math.random()*Math.PI*2, sp=(0.6+Math.random()*1.5)*speed*dpr;
        p.x=ox; p.y=oy; p.vx=Math.cos(a)*sp; p.vy=Math.sin(a)*sp-1.1*dpr;
        p.life=0; p.maxLife=380+Math.random()*360;
        p.size=(1.6+Math.random()*2.4)*size*dpr;
        p.color=colors[Math.floor(Math.random()*colors.length)];
        p.active=true; spawned++;
      }
      if(!running){ running=true; lastT=0; gsap.ticker.add(tick); }
    }
    function tick(){
      if(!ctx) return;
      const now2=performance.now(); const dt=lastT?Math.min(48,now2-lastT):16; lastT=now2;
      ctx.clearRect(0,0,canvas.width,canvas.height);
      let any=false;
      for(const p of pool){
        if(!p.active) continue;
        p.life+=dt;
        if(p.life>=p.maxLife){ p.active=false; continue; }
        any=true;
        p.vy+=0.0026*dt; p.x+=p.vx*dt*.06; p.y+=p.vy*dt*.06;
        const k=1-p.life/p.maxLife;
        ctx.globalAlpha=Math.max(0,k); ctx.fillStyle=p.color;
        ctx.beginPath(); ctx.arc(p.x,p.y,p.size*Math.max(.3,k),0,Math.PI*2); ctx.fill();
      }
      ctx.globalAlpha=1;
      if(!any){ running=false; lastT=0; gsap.ticker.remove(tick); }
    }
    function clear(){ if(ctx&&canvas) ctx.clearRect(0,0,canvas.width,canvas.height); }
    return { burst, clear };
  })();

  /* ---- HOW LOUD THIS OPEN IS ALLOWED TO BE ----
     One number, and everything the screen does is multiplied by it: the
     flash, the shockwave, the camera punch, the shake, the particle count,
     the god rays, the confetti.

     It is built from BOTH halves of what just happened, because either one
     alone gets it wrong. Tier alone would give an Ultra full ceremony for
     four duplicates; rarity alone would open a Bronze exactly as hard as an
     Ultra for the same legendary, which throws away the one thing that
     makes the Ultra Chest worth wanting. Tier sets the floor a chest can
     never open below, the roll decides how far above it this one goes, and
     an Ultra legendary — the best possible outcome of the best chest in the
     game — is the only combination that reaches 1.

     Keeping this in one place is what stops the cinematic drifting into
     "every open is the finale", which is the failure mode that costs the
     finale its meaning. */
  const CHEST_POWER={bronze:.24,silver:.4,daily:.5,golden:.68,ultra:1};
  const ROLL_POWER={common:.22,uncommon:.36,rare:.6,epic:.82,legendary:1};
  function tierPower(id){ return CHEST_POWER[id||(current&&current.chestId)] ?? .4; }
  function kickFor(rar){
    const t=tierPower(), r=ROLL_POWER[rar||"common"]??.22;
    return Math.min(1, t*.42 + r*.38 + t*r*.20);
  }

  function rarityOfOpening(o){
    const order=RARITY_ORDER;
    return (o.rewards||[]).reduce((best,r)=>{
      if(r.kind==="gold") return best;
      return (!best || order.indexOf(r.rarity)>order.indexOf(best)) ? r.rarity : best;
    }, null) || "common";
  }

  /* ---- the four screen layers (see "THE SCREEN LAYERS" in style.css) ----
     Deliberately four tiny functions rather than one big timeline: each beat
     of the machine below decides for itself how much of the screen it is
     entitled to, and reads at the call site as exactly that. */
  function stageEl(){ return el("chestStage"); }
  /* ---- WHERE THE LIGHT COMES FROM ----
     The vignette, the flash, the shockwave rings and the legendary corona are
     all radial, and all four used to be centred on a hardcoded "50% 46% of
     the viewport" while the chest itself sat wherever the layout put it —
     higher on a tall phone, lower once a reward row was under it, different
     again per tier and different again the moment a long summary scrolled.
     Light thrown from a point the object is not at does not read as light; it
     reads as a lit panel. One measurement, written as two custom properties,
     and every layer on the stage agrees with the lid. */
  function syncLight(){
    const st=stageEl(), a=art(); if(!st||!a) return;
    const s=st.getBoundingClientRect(), r=a.getBoundingClientRect();
    if(!s.width||!s.height||!r.width) return;
    const cx=((r.left+r.width/2)-s.left)/s.width*100;
    // Not the middle of the art: a chest's mouth is where the lid leaves from,
    // a little above centre, and that is the point everything is thrown out of.
    const cy=((r.top+r.height*0.42)-s.top)/s.height*100;
    st.style.setProperty("--cx",Math.max(0,Math.min(100,cx)).toFixed(2)+"%");
    st.style.setProperty("--cy",Math.max(0,Math.min(100,cy)).toFixed(2)+"%");
  }
  function setVig(k){
    const s=stageEl(); if(s) s.style.setProperty("--vig",Math.max(0,Math.min(1,k)).toFixed(3));
  }
  function flash(k,ms){
    if(reduceMotion()||!window.gsap) return;
    const f=el("chestFlash"); if(!f||k<=0.02) return;
    gsap.killTweensOf(f);
    gsap.set(f,{"--f":Math.min(.95,k)});
    // power3.out, not power2.in: a flash has to fall off the instant it lands
    // and then tail away. Holding it near full for the first third of the
    // tween is not a flash, it is a pink filter you have to wait out.
    gsap.to(f,{"--f":0,duration:(ms||420)/1000,ease:"power3.out"});
  }
  function shock(k){
    if(reduceMotion()||!window.gsap) return;
    const s=el("chestShock"); if(!s||k<=0.05) return;
    gsap.killTweensOf(s);
    // The ring has to clear the corner of the widest viewport it might be on,
    // so the end scale is measured rather than guessed.
    const need=Math.hypot(innerWidth,innerHeight)/220*1.15;
    gsap.fromTo(s,{scale:.12,opacity:Math.min(1,.45+k*.55),borderWidth:2+k*5},
      {scale:need,opacity:0,borderWidth:1,duration:.55+k*.5,ease:"expo.out"});
  }
  /* The camera punch. Scales the stage's own content, not the chest, so the
     rewards and the title lurch with it — that is the difference between the
     chest popping and the SCREEN popping. clearProps on the way out: leaving
     a transform on a scroll container is how you get a summary you cannot
     scroll on a short viewport. */
  function punch(k,dur){
    if(reduceMotion()||!window.gsap) return;
    const inner=stageEl()&&stageEl().querySelector(".cs-inner");
    if(!inner||k<=0.01) return;
    gsap.killTweensOf(inner);
    gsap.fromTo(inner,{scale:1+k,transformOrigin:"50% 42%"},
      {scale:1,duration:dur||.62,ease:"expo.out",clearProps:"transform,transformOrigin"});
  }
  /* THE SECOND SHELL. Only an Ultra release throws it: the same ring, a beat
     behind the first and wider, so the detonation has depth instead of just
     size. A single bigger ring reads as one loud thing; two read as an
     event that is still happening. */
  function shock2(k,delay){
    if(reduceMotion()||!window.gsap) return;
    const s=el("chestShock2"); if(!s||k<=0.05) return;
    gsap.killTweensOf(s);
    const need=Math.hypot(innerWidth,innerHeight)/220*1.55;
    gsap.fromTo(s,{scale:.10,opacity:Math.min(.85,.30+k*.45),borderWidth:1+k*4},
      {scale:need,opacity:0,borderWidth:1,duration:.85+k*.5,ease:"expo.out",delay:delay||.16});
  }
  /* The letterbox. One number, applied to both bars, transitioned in CSS —
     the frame changing shape is the cheapest way there is to tell somebody
     they have stopped playing and started watching. */
  function bars(h){
    const b=el("chestBars"); if(b) b.style.setProperty("--bars", h?h+"vh":"0px");
  }
  /* The stage holds its breath: ambient motion stops, the chest desaturates,
     and nothing on screen moves until it is let go. Used for the hush before
     an Ultra lid and for the impact frame after a big card. */
  function hold(on){ const st=stageEl(); if(st) st.classList.toggle("is-held",!!on); }

  function clearScreenLayers(){
    const st=stageEl(), f=el("chestFlash"), s=el("chestShock"), s2=el("chestShock2");
    const inner=st&&st.querySelector(".cs-inner");
    // The stage itself is in this list because the OPENING beat tweens --vig
    // ON IT: without the kill, chest three of four in a batch would have its
    // charge vignette overwritten frame by frame by chest two's release.
    if(window.gsap){ [f,s,s2,inner,st].forEach(n=>n&&gsap.killTweensOf(n)); }
    if(f) f.style.setProperty("--f","0");
    [s,s2].forEach(n=>{ if(!n) return; n.style.opacity="0"; if(window.gsap) gsap.set(n,{scale:.12,clearProps:"borderWidth"}); });
    if(inner && window.gsap) gsap.set(inner,{clearProps:"transform,transformOrigin"});
    setVig(0);
    if(st) st.style.setProperty("--heat","0");
  }

  /* ================= THE ULTRA CEREMONY =================
     Everything below belongs to ONE chest. The four screen layers are a dial
     every tier turns a little way; these beats are a switch nothing but the
     endgame chest ever throws — an arrival before the charge, three seals
     struck one at a time during it, a silence at the top of it, and a
     two-shell detonation out of the silence.

     The argument for keeping it exclusive is the same argument for the chest
     costing 60,000 gold: a ceremony every tier gets a cheaper version of is a
     ceremony no tier owns, and the moment a Bronze starts announcing itself
     the Ultra has nothing left to say. */
  function isUltra(){ return tierPower()>=1; }
  /* One stable number per opening, from the same seed the audio performance
     uses — so the arrival a chest gets is the arrival that chest gets, every
     time, including after a reconnect, and two Ultras opened back to back
     never announce themselves with the same words. */
  function seedOf(str){
    let h=2166136261;
    for(let i=0;i<str.length;i++){ h^=str.charCodeAt(i); h=Math.imul(h,16777619); }
    return h>>>0;
  }
  function pickBy(list,seed,salt){ return list[((seed>>>salt)>>>0)%list.length]; }
  /* VARIANCE. The line above the word is different every open. It is the
     cheapest possible variety — six strings — and it is the difference
     between a cutscene you watch and a cutscene you skip, because the second
     time you see it you are reading rather than waiting. */
  const ULTRA_KICKERS=["THE VAULT ANSWERS","SOMETHING IS AWAKE IN THERE","SEALED THREE TIMES OVER",
    "OUT OF THE CHAD BOT'S OWN TABLE","IT HAS BEEN WAITING FOR THIS","THE DEEP TABLE OPENS"];
  const ULTRA_SUBS=["four slots · rare guaranteed","the best table in the game","nothing in here is for sale",
    "best legendary odds in SpellBomb","it cannot roll a common"];
  const ULTRA_SEAL_AT=[.34,.63,.88];
  const SEAL_MIN_GAP=150;              // ms between locks, however hard you tap
  let sealsBroken=0, lastSealAt=0, summonTl=null, summonEnded=false;
  /* The background herald's own timer. Deliberately NOT revealTimer: that one
     belongs to the reveal, and sharing it meant a fast charge cancelled the
     herald's exit with the timer it was using to stage the next card. */
  let heraldTimer=0;

  /* ---- THE ARRIVAL, PLAYED BEHIND THE CHEST ----
     This used to be a CUTSCENE. Three seconds of black: the content column
     faded out, the close button gone, the chest not yet on stage, the word
     ULTRA thrown at the middle of the screen, and nothing for the player to do
     but wait it out or find the tap that skipped it. It was the most expensive
     beat in the file and the first one anybody learned to dismiss — because
     the second time you see a title card you are not watching it, you are
     waiting for it to be over, and the thing you are waiting for is the chest
     that was deliberately being kept off the screen.

     Same performance, moved BEHIND the chest. The words still arrive, still
     out of a blur, still off the same seed so no two Ultras announce
     themselves alike, and the room still answers on the frame the word lands.
     What changed is that all of it is now weather: it plays at the back of the
     stage, it never takes the pointer, and the chest is on the floor and
     taking taps from the very first frame. Nothing to skip, because nothing is
     in the way. */
  function enterSummoning(){
    summonEnded=false;
    const st=stageEl(), h=el("chestHerald");
    const sd=seedOf(perfSeed(current));
    el("chestHeraldKicker").textContent = salvoN>1 ? "OPENING EVERYTHING" : pickBy(ULTRA_KICKERS,sd,0);
    el("chestHeraldWord").textContent   = salvoN>1 ? String(salvoN) : "ULTRA";
    el("chestHeraldSub").textContent    = salvoN>1 ? "every lid · one frame" : pickBy(ULTRA_SUBS,sd,7);
    /* .behind is the whole difference: no black-out, no pointer, sat under the
       content column instead of over it (see .cs-herald.behind in style.css). */
    h.classList.add("on","behind");
    st.classList.add("is-heralding");
    art().style.opacity="1";
    AudioFX.chestSummon(current.chestId);
    haptic([0,30,90,30,90,60]);
    /* THE CHEST IS ALREADY YOURS. The charge starts on this frame, not when
       the words are finished with the screen — that is the entire point of
       moving them behind it. */
    startCharging();
    if(reduceMotion()||!window.gsap){
      [el("chestHeraldKicker"),el("chestHeraldWord"),el("chestHeraldSub")].forEach(n=>n&&(n.style.opacity="1"));
      summonTl=null;
      // Its own timer, NOT revealTimer: revealTimer belongs to the reveal, and
      // a charge that finishes early would otherwise be cancelling the herald's
      // fade with the timer it uses to stage the next card.
      clearTimeout(heraldTimer);
      heraldTimer=setTimeout(endSummoning, 2200);
      return;
    }
    /* THE LANDING, on the same frame as the first word. The chest arrives out
       of the top of the frame and HITS, so the first thing the player's thumb
       answers is an object that is already on the floor rather than a title
       card that has not finished talking.
       --drop, not GSAP's `y`: the chest's transform is assembled in CSS out of
       --drop/--sc/--rot, and a tween that writes `transform` directly would
       take the scale and the shake with it the moment it landed. */
    const a=art();
    gsap.timeline()
      .fromTo(a,{opacity:0,"--drop":"-160px","--land":1.62},
                {opacity:1,"--drop":"0px","--land":1,duration:.42,ease:"power3.in"})
      .call(()=>{
        AudioFX.chestSeal(current.chestId);
        flash(.14,240); shock(.28); punch(.045,.5); haptic(26);
        Particles.burst(26,{colors:particleColorsFor(current.topRarity),y:.58,speed:.9,size:1.1});
        if(window.SHAKE_ON){
          document.body.style.setProperty("--shake","7px"); document.body.classList.add("shaking");
          setTimeout(()=>{ document.body.classList.remove("shaking"); document.body.style.setProperty("--shake","0px"); },190);
        }
      })
      // The squash on landing rides --land too, so the charge's own --sc is
      // never fought over: the two multiply instead of overwriting.
      .fromTo(a,{"--land":.86},{"--land":1,duration:.34,ease:"back.out(2.4)"});
    const k=el("chestHeraldKicker"), w=el("chestHeraldWord"), sub=el("chestHeraldSub");
    summonTl=gsap.timeline({onComplete:endSummoning})
      .fromTo(k,{opacity:0,y:10,letterSpacing:"0.9em"},{opacity:1,y:0,letterSpacing:"0.42em",duration:.7,ease:"power2.out"},.15)
      .call(()=>{ flash(.22,380); shock(.30); haptic(40); },null,.55)
      .fromTo(w,{opacity:0,scale:3.1,filter:"blur(22px)"},
                {opacity:1,scale:1,filter:"blur(0px)",duration:.5,ease:"expo.out"},.55)
      .to(w,{scale:1.04,duration:2.2,ease:"sine.inOut"},1.05)
      .fromTo(sub,{opacity:0,y:8},{opacity:1,y:0,duration:.5,ease:"power2.out"},.95)
      // It holds a good while at the back of the stage — it is scenery now, and
      // scenery that leaves in two seconds is a flicker.
      .to({},{duration:1.4},2.6);
  }
  /* ONCE. The herald's own timeline finishes into this, and so does the chest
     cracking open before the words were done — whichever comes first. Without
     the guard a second call would start a second fade on an element the first
     one is already fading, and leave inline opacity behind on the way out. */
  function endSummoning(){
    if(summonEnded) return;
    summonEnded=true;
    if(summonTl){ summonTl.kill(); summonTl=null; }
    clearTimeout(heraldTimer);
    const st=stageEl(), h=el("chestHerald");
    st.classList.remove("is-heralding");
    if(window.gsap && !reduceMotion()){
      gsap.killTweensOf(h);
      gsap.to(h,{opacity:0,duration:.42,ease:"power2.in",
        onComplete:()=>{ h.classList.remove("on","behind"); h.style.opacity=""; }});
    } else { h.classList.remove("on","behind"); h.style.opacity=""; }
  }

  /* ---- THE SEALS ----
     An Ultra charge is not a bar filling. It is three locks giving way, one
     at a time, each lower and louder than the last, with the room getting
     darker between them. The bar was always climbing; this is what makes the
     climb a COUNT — the player can hear how many are left. */
  function resetSeals(){
    sealsBroken=0; lastSealAt=0;
    const row=el("chestSeals"); if(!row) return;
    row.hidden=!isUltra();
    [...row.children].forEach((n,i)=>{ n.className=i===0?"lit":""; });
  }
  function breakSeal(i){
    const row=el("chestSeals");
    if(row){
      const pips=[...row.children];
      if(pips[i]) pips[i].className="broke";
      if(pips[i+1]) pips[i+1].className="lit";
    }
    AudioFX.chestLock(current.chestId,i,ULTRA_SEAL_AT.length);
    haptic([0,18+i*10,40,12+i*8]);
    const left=ULTRA_SEAL_AT.length-(i+1);
    el("chestHint").textContent = left>0
      ? (left===1?"ONE SEAL HOLDS — KEEP GOING":`${left} SEALS HOLD — KEEP GOING`)
      : "NOTHING IS HOLDING IT NOW";
    if(reduceMotion()) return;
    /* THE FRAME CLOSES AS YOU WORK. The letterbox used to arrive with the old
       title card, which meant the screen changed shape for a beat the player
       had no part in. Hung off the seals instead it is the same tonal trick
       doing an honest job: every lock you break narrows the frame a little
       further, so by the last one you are looking at a scene — and the snap
       back to full width on the lid (see enterOpening) is the room opening
       because of something you did. */
    bars(4+i*4);
    flash(.07+i*.05, 200+i*40);
    punch(.018+i*.014, .34);
    shock(.14+i*.10);
    const opts={colors:particleColorsFor(current.topRarity), y:.5, speed:.9+i*.35, size:.9+i*.25};
    const n=14+i*10;
    if(salvoN>1) salvoBurst(n,opts); else Particles.burst(n,opts);
    if(window.SHAKE_ON){
      document.body.style.setProperty("--shake",(3+i*2).toFixed(1)+"px");
      document.body.classList.add("shaking");
      setTimeout(()=>{ document.body.classList.remove("shaking"); document.body.style.setProperty("--shake","0px"); },120+i*40);
    }
  }

  /* ---- THE WORD ----
     An Epic or better, named across the whole screen, in its own colour, on
     the frame it lands. Rarity was always on the card; the card is 132px in a
     row of eight. This is the difference between being told what you got and
     being SHOWN it. Scaled by the tier: the same legendary out of an Ultra
     hangs on the screen half a second longer than out of a Bronze, because
     the tier is the thing that says how unlikely it was. */
  function slamWord(text,color,power){
    const s=el("chestSlam"), b=el("chestSlamWord");
    if(!s||!b) return;
    b.textContent=text;
    s.style.setProperty("--slam",color||"#fff");
    s.classList.add("on");
    if(reduceMotion()||!window.gsap){
      b.style.opacity="1";
      clearTimeout(slamWord._t);
      slamWord._t=setTimeout(()=>{ s.classList.remove("on"); b.style.opacity="0"; }, 900);
      return;
    }
    gsap.killTweensOf(b);
    /* The word HANGS. It used to be up for about a second at full power and
       gone; the hold is now scaled hard by `power`, so a legendary out of an
       Ultra keeps its name on the screen for the better part of two and a
       half seconds while the afterglow burns behind it, and a rare prize out
       of a Bronze still says its piece and gets out of the way. */
    gsap.timeline({onComplete:()=>s.classList.remove("on")})
      .fromTo(b,{opacity:0,scale:2.4+power*.9,filter:"blur(18px)"},
                {opacity:1,scale:1,filter:"blur(0px)",duration:.24,ease:"expo.out"})
      .to(b,{scale:1.06,duration:.5+power*1.3,ease:"sine.out"})
      .to(b,{opacity:0,scale:1.28,filter:"blur(6px)",duration:.34+power*.2,ease:"power2.in"});
  }
  /* ================= THE LEGENDARY AFTERGLOW =================
     A legendary used to be the loudest FRAME in the cinematic and then it was
     over: a flash, a word, a fifth of a second of impact hold, and the run
     carried on at exactly the pace a common gets. Loudness is not the same as
     significance — the thing that tells a player something rare happened is
     how long the room refuses to go back to normal afterwards.

     So the moment the best pull in the game lands, the stage is LIT and stays
     lit: a rarity aurora held on the whole page (FXE.rarityHold), the chest
     atmosphere pinned at full, and a slow train of secondary blooms — each
     softer than the last, each with its own particles — decaying over the
     next few seconds instead of a single hit that is gone in 400ms.

     Everything about it is time, not volume. The flashes get quieter as it
     goes; what makes it feel enormous is that it is still happening.

     Held on the STAGE (a class + one held FX) rather than on a timeline, so
     closing the run kills it in one place — see releaseGlory in clearCeremony. */
  let gloryTimers=[];
  function clearGloryTimers(){ gloryTimers.forEach(clearTimeout); gloryTimers=[]; }
  function glory(rar,tier){
    /* Timers only, NOT the class. This used to call releaseGlory(), which
       takes .is-legendary off and puts it straight back on — and every layer
       keyed on that class has a fade on it, so a second big pull in the same
       chest made the room blink out and light up again instead of simply
       staying lit. The whole argument for the afterglow is that it does not
       go back to normal; restarting it is the one thing it must not do. */
    clearGloryTimers();
    const st=stageEl(); if(!st) return;
    const legendary=rar==="legendary";
    st.classList.add("is-legendary");
    st.style.setProperty("--glory-rar", rarityColor(rar));
    // The page's own weather goes with it, for as long as the stage is lit.
    const MS = legendary ? Math.round(3400+tier*1400) : Math.round(1500+tier*600);
    if(window.FXE && FXE.rarityFlash) FXE.rarityFlash(legendary?"legendary":"epic", MS);
    if(reduceMotion()) { gloryTimers.push(setTimeout(releaseGlory, MS)); return; }
    /* THE DECAY TRAIN. Four waves for a legendary, two for an epic, each
       weaker and wider apart than the one before — a room settling, rather
       than four more hits. */
    const waves = legendary ? [420,1000,1800,2800] : [380,1100];
    waves.forEach((at,i)=>{
      const k=(1-i/(waves.length+.6));
      gloryTimers.push(setTimeout(()=>{
        if(!current) return;
        flash((legendary?.15:.09)*k+.03, 700+i*220);
        Particles.burst(Math.round((legendary?46:26)*k)+8,
          {colors:particleColorsFor(rar), y:.5+i*.04, speed:1.0+k*.5, size:1.2+k*.5});
        if(i===0) shock2(.5*k,.0);
        if(legendary && i===1) haptic([0,20,70,14,60,10]);
      }, at));
    });
    gloryTimers.push(setTimeout(releaseGlory, MS));
  }
  function releaseGlory(){
    clearGloryTimers();
    const st=stageEl(); if(st){ st.classList.remove("is-legendary"); st.style.removeProperty("--glory-rar"); }
  }

  function clearCeremony(){
    releaseGlory();
    if(summonTl){ summonTl.kill(); summonTl=null; }
    clearTimeout(heraldTimer); heraldTimer=0; summonEnded=true;
    bars(0);
    hold(false);
    const st=stageEl();
    if(st) st.classList.remove("is-heralding","is-legendary");
    const h=el("chestHerald");
    if(h){ if(window.gsap) gsap.killTweensOf(h); h.classList.remove("on","behind"); h.style.opacity=""; }
    const sl=el("chestSlam");
    if(sl){ sl.classList.remove("on"); const b=el("chestSlamWord"); if(b){ if(window.gsap) gsap.killTweensOf(b); b.style.opacity="0"; } }
    const row=el("chestSeals"); if(row) row.hidden=true;
  }
  function tierColor(){ const v=getComputedStyle(art()).getPropertyValue("--ct"); return (v&&v.trim())||"#ffb703"; }
  function particleCountFor(rar){ return {common:22,uncommon:30,rare:44,epic:64,legendary:96}[rar]||22; }
  function particleColorsFor(rar){ return [rarityColor(rar), tierColor(), "#ffffff"]; }
  /* "Good" loot is what earns the full treatment: the chest stays on stage
     with its lid gone and the rewards physically fly out of it. Anything
     below Rare gets the short, tidy version — if every open is a spectacle,
     none of them are. */
  function isGoodLoot(rar){ return rar==="rare"||rar==="epic"||rar==="legendary"; }

  /* Charge blips are throttled so spam-clicking never stacks into a wall of
     sound — pitched up as the chest heats. */
  let lastSfxAt=0;
  function chargeSfx(){
    const t=performance.now();
    if(t-lastSfxAt<70) return;
    lastSfxAt=t;
    AudioFX.chestCharge(current?current.chestId:"bronze", heat);
  }
  function duckFor(ms){ Music.setDuck(.4); AudioFX.duckTicks(true,{to:.4,ms:90}); setTimeout(()=>{ Music.setDuck(1); AudioFX.duckTicks(false,{ms:220}); }, ms); }

  /* ---- what this opening SOUNDS like ----
     One seed per opening, handed to the audio core before the first frame,
     and every beat of the ceremony is played by the performance it picks
     (see "ONE OPENING, ONE PERFORMANCE" in audio-core.js). Derived from the
     HAUL rather than from the clock, so the same chest always sounds like
     itself: a reconnect that lands straight on SUMMARY resumes into the same
     performance it would have had, and a bug report can be reproduced.
     Falls back to the openId where the server gave us one. */
  function perfSeed(o){
    if(!o) return "chest";
    if(o.openId) return o.openId;
    return [o.chestId, o.gold||0, (o.rewards||[]).map(r=>r.id||r.kind||"?").join(",")].join("|");
  }

  /* ---- the physical answer ----
     A phone in a hand can do something a screen cannot, and the chest is the
     one moment in the game worth spending it on. Rides the SAME preference as
     the screen shake (Settings → Screen shake), because that is the switch a
     player reaches for when they want the game to stop hitting them, and it
     is silently absent on every device without a motor. */
  function haptic(pattern){
    if(!navigator.vibrate || window.SHAKE_ON===false || reduceMotion()) return;
    try{ navigator.vibrate(pattern); }catch(e){}
  }

  /* The Done button only needs a surface UNDER it when there is something
     scrolling behind it. A vault-sized haul is taller than the window and the
     one control that ends it must stay on the glass; a three-card open is not,
     and painting a black bar across the bottom of a chest cinematic for it —
     which is what this used to do, unconditionally — is a piece of furniture
     sitting in the middle of the best moment in the game. */
  function syncDock(){
    const inner=stageEl() && stageEl().querySelector(".cs-inner");
    if(!inner) return;
    inner.classList.toggle("is-scrollable", inner.scrollHeight > inner.clientHeight + 2);
    // The layout that just settled is the layout the light has to come out of.
    syncLight();
  }
  window.addEventListener("resize",()=>{ if(!el("chestStage").hidden){ syncDock(); syncLight(); } });

  function show(openings, chestId){
    salvoIds=[]; salvoN=0;
    queue=openings.slice();
    batchSize=queue.length;
    const stage=el("chestStage");
    stage.hidden=false;
    stage.dataset.chest=chestId;
    document.body.classList.add("chest-open");
    next();
  }

  /* Every chest in the run, drawn at once, sized so the grid stays a grid.
     One rig per chest, each in its OWN tier art — a mixed haul reads as three
     bronzes, a golden and an ultra rather than as five identical boxes. The
     charge/lid/glow variables all live on the container and every rig inherits
     them, which is what lets one tap heat forty chests and one timeline throw
     forty lids. */
  /* The rigs grow with the screen as well as shrinking with the count: a
     six-chest salvo on a desktop used to draw six 108px chests inside a 560px
     box in the middle of a 1440px stage. Same ladder, scaled by how much room
     the stage actually has, with the old sizes as the floor so a phone is
     unchanged. */
  function salvoWidth(n){
    const base = n<=3?132 : n<=6?108 : n<=12?86 : n<=20?70 : 58;
    const room = Math.min(920, innerWidth*0.88);
    return Math.round(Math.min(base*1.7, Math.max(base, room/Math.min(n,4) - 18)));
  }
  function salvoRigHtml(){
    const ids=salvoIds.slice(0,SALVO_MAX_RIGS), extra=salvoIds.length-ids.length;
    return `<span class="sv-grid" style="--svw:${salvoWidth(ids.length)}px">`
      + ids.map((id,i)=>`<span class="sv-chest" data-chest="${id}" style="--i:${i}">${chestRigHtml(id)}</span>`).join("")
      + (extra>0?`<span class="sv-more">+${extra}</span>`:"")
      + `</span>`;
  }
  /* Where each chest's mouth is, in the particle canvas's own 0..1 space, so a
     salvo throws sparks out of every chest rather than out of the middle of a
     grid nothing is standing in. */
  function salvoBurstPoints(){
    const arena=el("chestArena"); if(!arena) return [];
    const ar=arena.getBoundingClientRect(); if(!ar.width||!ar.height) return [];
    return [...art().querySelectorAll(".sv-chest")].map(n=>{
      const r=n.getBoundingClientRect();
      return { x:(r.left+r.width/2-ar.left)/ar.width, y:(r.top+r.height*.42-ar.top)/ar.height };
    });
  }
  function salvoBurst(count,opts){
    const pts=salvoBurstPoints();
    if(!pts.length){ Particles.burst(count,opts); return; }
    // The pool is fixed-size, so the budget is SPLIT across the chests rather
    // than multiplied by them — forty chests must not starve the first three.
    const per=Math.max(3,Math.round(count/pts.length));
    pts.forEach(p=>Particles.burst(per,{...opts,x:p.x,y:p.y}));
  }

  /* ALL OF IT, AT ONCE. Every opening in the run is merged into one, so the
     state machine below runs exactly once: one charge, one seal, one opening,
     and one reveal carrying the entire haul. A one-chest "salvo" is just an
     ordinary open — there is nothing simultaneous about a single lid. */
  function showSalvo(openings){
    const list=(openings||[]).filter(Boolean);
    if(!list.length) return;
    if(list.length===1){ show(list, list[0].chestId); return; }
    // The stage takes its colour and its ceremony from the BEST chest in the
    // haul: opening an Ultra alongside four Bronzes is an Ultra event.
    const top=list.reduce((best,o)=>(CHEST_POWER[o.chestId]??0)>(CHEST_POWER[best.chestId]??0)?o:best,list[0]);
    salvoIds=list.map(o=>o.chestId)
      .sort((a,b)=>(CHEST_POWER[b]??0)-(CHEST_POWER[a]??0));   // best first, so a capped grid shows the good ones
    salvoN=list.length;
    const merged={
      chestId: top.chestId,
      rewards: list.flatMap(o=>o.rewards||[]),
      gold: list.reduce((s,o)=>s+(o.gold||0),0)
    };
    const stage=el("chestStage");
    stage.hidden=false;
    stage.dataset.chest=merged.chestId;
    document.body.classList.add("chest-open");
    queue=[merged]; batchSize=1;
    next();
  }

  /* The ×N multiplier + the progress bar under the title.
     Opening a batch used to look EXACTLY like opening one chest — same art,
     same charge, same reveal, with only a small "3 more to open" caption to
     tell you a run was underway. Now the run itself is on stage: a live ×N
     counting down, and a bar that fills a segment per chest. Hidden entirely
     for a single chest, which is the default everywhere except the vault. */
  function renderBatch(){
    const mult=el("chestMult"), bar=el("chestBatch");
    const multi=batchSize>1;
    if(mult){ mult.hidden=!multi; if(multi) el("chestMultN").textContent=String(queue.length+1); }
    if(bar){
      bar.hidden=!multi;
      if(multi){
        const done=batchSize-queue.length;      // this one included
        el("chestBatchFill").style.width=Math.round(done/batchSize*100)+"%";
        bar.setAttribute("aria-label",`Chest ${done} of ${batchSize}`);
      }
    }
  }

  /* Jump straight to SUMMARY for an opening that was already granted and
     banked server-side before a refresh/reconnect interrupted the cinematic
     (see chest_pending in socket.on("profile_data")). No re-roll, no replay
     of the buildup — the player just lands where they'd have ended up. */
  function showSummary(opening, chestId){
    if(stageTl){ stageTl.kill(); stageTl=null; }
    releaseImpact();
    queue=[]; batchSize=0; salvoIds=[]; salvoN=0; renderBatch();
    current=opening;
    current.topRarity=rarityOfOpening(opening);
    current.chestId=current.chestId||chestId;
    AudioFX.chestPerform(perfSeed(current));
    const stage=el("chestStage");
    stage.hidden=false;
    stage.dataset.chest=chestId;
    stage.dataset.top=current.topRarity;
    document.body.classList.add("chest-open");
    clearScreenLayers();
    clearCeremony();
    // A resumed opening skips the buildup by design, so it also skips the pop
    // — there is nothing to pop out of. It keeps the atmosphere, which is what
    // tells you at a glance which chest this was.
    stage.style.setProperty("--heat","1");
    const info=chestInfoOf(chestId);
    el("chestTitle").textContent=info?info.name:"Chest";
    el("chestQueue").textContent=`Welcome back · ${verdictText()}`;
    el("chestArena").style.display="none";
    const box=el("chestRewards");
    box.innerHTML=current.rewards.map(rewardCardHtml).join("");
    box.querySelectorAll(".rw-card").forEach(c=>c.classList.add("in"));
    // reward gold rolls up on wheels rather than appearing fully formed
    if(window.FXE) FXE.odometer(el("chestGold"), 0, current.gold, {prefix:"+ 🪙 "});
    else el("chestGold").textContent=`+ ${gold(current.gold)}`;
    el("chestGold").hidden=false;
    setState("SUMMARY");
    markVerdict();
    el("chestNext").hidden=true;
    el("chestDone").hidden=false;
    syncDock();
    ackPending();
  }

  function next(){
    clearTimeout(revealTimer); stopCharging(); stopRevealHold();
    if(stageTl){ stageTl.kill(); stageTl=null; }
    releaseImpact();
    current=queue.shift()||null;
    if(!current){ finishAll(); return; }
    current.topRarity=rarityOfOpening(current);
    AudioFX.chestPerform(perfSeed(current));   // this haul's own performance of the score
    const info=chestInfoOf(current.chestId);
    el("chestStage").dataset.chest=current.chestId;
    /* The stage carries the best thing in the chest from the first frame, so
       the summary can name it without a second element and the reward row can
       be lit in its colour. Set here (not at SUMMARY) so chest four of four
       never inherits chest three's verdict for the length of its charge. */
    el("chestStage").dataset.top=current.topRarity;
    const isSalvo=salvoN>1;
    el("chestTitle").textContent = isSalvo ? `${salvoN} chests` : (info?info.name:"Chest");
    el("chestQueue").textContent = isSalvo ? "every lid, one frame"
      : batchSize>1 ? `${batchSize-queue.length} of ${batchSize}` : "";
    renderBatch();
    el("chestRewards").innerHTML=""; el("chestGold").hidden=true;
    el("chestQueue").classList.remove("cs-verdict","is-prize");
    el("chestNext").hidden=true; el("chestDone").hidden=true;
    syncDock();          // a new chest is a short stage again — the dock goes
    el("chestArena").style.display=""; el("chestArena").classList.remove("opened");
    clearLoot();
    Particles.clear();
    // Every screen layer goes back to zero between chests in a batch, for the
    // same reason --rays does below: chest four of four must not inherit the
    // blown-out screen chest three earned.
    clearScreenLayers();
    clearCeremony();
    const a=art();
    a.className="cs-chest" + (isSalvo?" cs-salvo":""); a.style.opacity="1";
    a.style.setProperty("--glow","0"); a.style.setProperty("--sc",".92"); a.style.setProperty("--rot","0deg");
    a.style.setProperty("--open","0"); a.style.setProperty("--heat","0");
    a.style.setProperty("--drop","0px");   // the Ultra arrival tweens this; nothing else may inherit it
    a.style.setProperty("--land","1");     // …and this: an arrival left mid-tween must not scale the next chest
    // --rays MUST reset here too: a legendary pull leaves it at 1, and an
    // "open everything" run stages the next chest into this same element —
    // without this a common chest would inherit the previous legendary's sky.
    a.style.setProperty("--rays","0");
    a.innerHTML = isSalvo ? salvoRigHtml() : chestRigHtml(current.chestId);
    a.setAttribute("aria-label", isSalvo
      ? `Tap, click, or hold Space to open all ${salvoN} chests at once`
      : isUltra() ? "Tap, click, or hold Space repeatedly to break the three seals and open the Ultra Chest"
      : "Tap, click, or hold Space to open the chest");
    progress=0; heat=0; revealed=0; setState("READY");
    el("chestChargeFill").style.width="0%";
    resetSeals();
    /* The Ultra's hint is a different SENTENCE, not a softer one, because it
       is a different job: everything else charges itself and a tap only makes
       that faster, so the honest instruction is "you don't have to". On an
       Ultra you do — the seals come off because you take them off — and the
       line has to say so before the first tap rather than after the fourth. */
    el("chestHint").textContent = reduceMotion()
      ? "Settling…"
      : isUltra() ? "THREE SEALS HOLD — KEEP TAPPING TO BREAK THEM."
      : isSalvo ? "Tap, click, or hold Space — every lid goes together."
      : "Tap, click, or hold Space — it charges on its own too.";
    /* THE ARRIVAL, or the ordinary walk-on. Everything below the endgame
       chest simply appears and starts charging, exactly as it always has.
       An Ultra is announced first — see enterSummoning. */
    if(isUltra()){ enterSummoning(); return; }
    AudioFX.play("ui_page_open",{vol:.20+Math.random()*.05,rate:.93+Math.random()*.14})||AudioFX.whoosh();
    if(reduceMotion()){
      gsap.set(a,{opacity:0});
      gsap.to(a,{opacity:1,duration:.25,onComplete:startCharging});
      return;
    }
    gsap.set(a,{opacity:0});
    gsap.timeline({onComplete:startCharging})
      .to(a,{opacity:1,duration:.22,ease:"power1.out"})
      .to(a,{"--sc":1,duration:.32,ease:"back.out(1.8)"},"<");
  }

  /* ---- CHARGING: auto-drifts to completion on its own; input just adds
     more per frame. One progress value, one driver — nothing restarts it. ---- */
  function startCharging(){
    // Idempotent by construction: one chest may only ever have one driver, and
    // two of them race to full and fire the seal twice.
    stopCharging();
    setState("CHARGING");
    /* Focus moves INTO the dialog, not onto the chest. Focus has to leave the
       shop button behind the modal, but a scripted .focus() on the chest is
       treated as keyboard focus by the browser even when the player clicked
       with a mouse — which painted a rounded rectangle around the chest for
       the whole ceremony. The stage takes it instead (tabindex="-1", no ring),
       Space and Enter are bound on `document` so they work regardless, and a
       player who actually Tabs to the chest still gets its ring. */
    const st=stageEl(); if(st && !st.contains(document.activeElement)) st.focus({preventScroll:true});
    if(reduceMotion()){ // short, deliberate — not a blank instant skip
      progress=1; applyCharge();
      /* An Ultra gets longer, because under reduced motion the arrival is not
         thrown — it simply appears — and the beat that follows it is the only
         time the words have to be READ. At 160ms the chest cracked open on top
         of its own announcement (enterBreakingSeal retires the herald), so the
         one part of the ceremony reduced motion is meant to keep was the part
         it lost. */
      setTimeout(enterBreakingSeal, isUltra() ? 1400 : 160);
      return;
    }
    const baseMs=CHARGE_MS[current.chestId]||2400;
    AudioFX.chestRiser(current.chestId, baseMs);   // one swell under the whole charge, not a loop
    let last=performance.now();
    chargeTick=()=>{
      // Cap only guards against a pathological gap (tab backgrounded for
      // seconds, debugger paused) instantly finishing the charge on resume.
      // A tight cap here would instead make sustained-but-merely-slow frame
      // rates (a loaded CPU, a low-power device) under-track real elapsed
      // time and stall well past baseMs — the auto-charge promise broken
      // exactly when it matters most.
      const t=performance.now(); const dt=Math.min(1000,t-last); last=t;
      progress=Math.min(1, progress + dt/baseMs + (holding?dt*holdRate():0));
      applyCharge();
      if(progress>=1) enterBreakingSeal();
    };
    gsap.ticker.add(chargeTick);
  }
  function stopCharging(){ if(chargeTick){ gsap.ticker.remove(chargeTick); chargeTick=null; } holding=false; }
  function applyCharge(){
    heat=Math.min(1,progress);
    el("chestChargeFill").style.width=(heat*100).toFixed(1)+"%";
    // The stage reads --heat too, not just the chest: on an Ultra it is what
    // brings the chromatic atmosphere up under the charge (see .cs-atmo).
    const st=stageEl(); if(st) st.style.setProperty("--heat",heat.toFixed(3));
    /* THE SEALS GIVE. Three discrete events inside what used to be one smooth
       ramp, and discrete is the whole point: a bar that fills is information,
       a lock that breaks is a beat.

       One lock per beat, never two on the same frame. Hammering the chest gets
       you there faster; it does not get you fewer locks, and two cracks inside
       one frame is one crack with two sounds stacked on it. Reduced motion has
       no ticker to come back on, so it takes all three at once — quietly, in
       words: breakSeal drops its own flash and shake. */
    if(isUltra() && sealsBroken<ULTRA_SEAL_AT.length && heat>=ULTRA_SEAL_AT[sealsBroken]){
      if(reduceMotion()){ while(sealsBroken<ULTRA_SEAL_AT.length){ breakSeal(sealsBroken); sealsBroken++; } }
      else {
        const now=performance.now();
        if(now-lastSealAt>=SEAL_MIN_GAP){ lastSealAt=now; breakSeal(sealsBroken); sealsBroken++; }
      }
    }
    if(reduceMotion()) return;
    const a=art();
    a.style.setProperty("--heat",heat.toFixed(3));
    a.style.setProperty("--glow",(heat*0.85).toFixed(2));
    a.style.setProperty("--sc",(0.92+heat*0.12).toFixed(3));
    /* The room closes in as the chest fills. This is the half of the charge
       that makes the bar mean something: the number was always climbing, but
       nothing was at stake while it did. Scaled by tier, so a Bronze barely
       dims and an Ultra ends the charge nearly in the dark with one lit
       object in the middle of it. */
    setVig(heat*heat*.62*tierPower());
  }
  /* One tap = a real, visible chunk of progress, added — never a restart.
     Same handler drives REVEALING too: there, a tap just advances the next
     card instead of waiting out its stagger. */
  function bump(){
    if(state==="CHARGING"){
      progress=Math.min(1, progress+tapStep());
      chargeSfx(); applyCharge();
      /* The chest answers every tap physically, and on an Ultra it answers
         harder — twelve taps that each do nothing visible is twelve taps
         nobody makes a thirteenth of. The kick is a real recoil on the rig,
         not just a wobble, and it grows as the seals give. */
      const ultra=isUltra();
      art().style.setProperty("--rot",((Math.random()-0.5)*heat*(ultra?7:4)).toFixed(2)+"deg");
      if(ultra && !reduceMotion() && window.gsap){
        /* The recoil rides --land, NOT --sc. --sc is written every single
           frame by applyCharge() out of `heat`, so a tween on it is overwritten
           before it can be seen — the kick would exist only in the one frame
           between the tap and the next tick. --land is the arrival's variable
           and nothing else touches it during a charge, and CSS multiplies the
           two (see .cs-chest), so the recoil lands on top of the charge's own
           swell instead of fighting it. */
        const a=art();
        gsap.killTweensOf(a,"--land");
        gsap.fromTo(a,{"--land":1.05+heat*.03},{"--land":1,duration:.20,ease:"power2.out"});
        haptic(Math.round(8+heat*14));
      }
      if(progress>=1) enterBreakingSeal();
    } else if(state==="REVEALING"){
      clearTimeout(revealTimer);
      revealStep();
    }
  }

  /* ---- BREAKING_SEAL: short, automatic, non-interruptible crack beat ---- */
  function enterBreakingSeal(){
    // The seal breaks once. Both drivers of the charge (the ticker and a tap)
    // can cross the line on the same frame, and a second crack beat over the
    // top of the first is a chest that opens twice.
    if(!current||state!=="CHARGING") return;
    /* THE LOCKS COME FIRST. A tap adds 15% of the whole charge, so a player
       hammering the chest can cross the last two thresholds and the finish
       line inside a single frame — and then the crack would arrive before the
       chest had finished being unlocked. Hold the charge open until every seal
       has had its beat; the ticker is still running, and each one lands
       SEAL_MIN_GAP later. It costs a third of a second at most, and only to
       somebody who was trying to skip the part that is worth watching. */
    if(isUltra() && sealsBroken<ULTRA_SEAL_AT.length) return;
    stopCharging();
    /* The words go before the silence does. The herald is scenery behind the
       chest, and scenery is exactly what the hush is about to take away — a
       title card still glowing through a room that has stopped moving is the
       one thing that would give the pause away as a pause. */
    endSummoning();
    setState("BREAKING_SEAL");
    AudioFX.chestSeal(current.chestId);
    haptic(16);                     // the latch, in the hand
    duckFor(300);
    const sealOpts={colors:particleColorsFor(current.topRarity), x:.5, y:.46, speed:.7, size:.8};
    const sealN=Math.round(particleCountFor(current.topRarity)*.35);
    if(salvoN>1) salvoBurst(sealN,sealOpts); else Particles.burst(sealN,sealOpts);
    const a=art(), lids=a.querySelectorAll(".cs-chest-lidcap");
    if(reduceMotion()){ setTimeout(enterOpening,90); return; }
    const t=tierPower();
    // A short bright bite as the seal gives, and the vignette pulled all the
    // way shut behind it. This beat is NOT the payoff — it is the inhale
    // before it, so the flash here is a fraction of the one enterOpening
    // spends and the darkness is at its deepest right before the light.
    flash(.10+.20*t, 260);
    setVig(Math.min(.86,.5+.38*t));
    const tl=stageTl=gsap.timeline({onComplete:enterOpening})
      .to(a,{"--rot":"-4deg",duration:.08,ease:"power1.inOut"})
      .to(a,{"--rot":"4deg",duration:.08,ease:"power1.inOut"})
      .to(a,{"--rot":"-2deg",duration:.07,ease:"power1.inOut"})
      .to(a,{"--rot":"0deg",duration:.07,ease:"power1.inOut"});
    // the latch strains against the hinge before it gives — every latch, in a
    // salvo, because the whole grid is one object at this point
    if(lids.length) tl.to(lids,{rotation:-7,transformOrigin:"50% 55%",duration:.14,ease:"power1.out"},0);
    /* THE HITCH. The better the chest, the longer everything holds dead
       still at maximum tension before the lid goes — nothing at all on a
       Bronze. It is the cheapest trick in the file and the one that does the
       most work: a payoff that arrives a beat later than the ear expects
       lands twice as hard. */
    if(t>=1){
      /* THE SILENCE. On an Ultra the hitch stops being a pause and becomes an
         event: the music ducks to NOTHING, the room stops moving, the vignette
         shuts all the way, and a heart beats twice in the gap. Three quarters
         of a second of deliberate emptiness.

         It is the single most valuable three quarters of a second in the
         cinematic, and the reason is that the ear has just spent four and a
         half seconds being filled. Another layer of riser adds nothing to a
         full room. Taking the room away is the only move left. */
      const HUSH=760;
      tl.call(()=>{
        if(!current) return;        // the stage was closed inside the hitch
        // The vignette shuts FIRST, then the room stops: a hold that lands a
        // frame before the dark reads as a stutter rather than a held breath.
        setVig(1);
        hold(true);
        AudioFX.chestHush(current.chestId,HUSH);
        haptic([0,10,120,10]);
        const a2=art(); if(a2 && window.gsap) gsap.to(a2,{"--glow":.25,duration:.22,ease:"power2.out"});
      })
       .to({},{duration:HUSH/1000})
       .call(()=>{ hold(false); });   // released even if the run was abandoned
    }
    else if(t>.5) tl.to({},{duration:.10+.12*t});
  }

  /* ---- OPENING: the lid LEAVES the chest, light pours out of the cavity,
     and on a good roll the loot itself is thrown out of the mouth.

     The lid is animated as a real object here (rotation/x/y on the cap
     element), not as a CSS variable: on an Epic or better it tumbles clear
     off the stage entirely and never comes back, which is only legible
     because the rig has exactly one lid to throw (see chestRigHtml). ---- */
  function enterOpening(){
    if(!current) return;
    setState("OPENING");
    const rar=current.topRarity;
    const good=isGoodLoot(rar), big=rar==="epic"||rar==="legendary";
    const t=tierPower(), ultra=isUltra();
    /* THE SWELL. A salvo is louder than the best chest in it — twelve lids
       leaving together is a bigger event than one, whatever they rolled — but
       it is capped, and capped well short of doubling, so an Ultra legendary
       opened on its own is still the loudest single thing the game does. */
    const kick=Math.min(1, kickFor(rar) + (salvoN>1 ? Math.min(.30,(salvoN-1)*.03) : 0));
    // The god rays used to be an Epic-or-better thing only. An Ultra opens the
    // sky whatever it rolled: it is the endgame chest, and the four seconds it
    // spends on stage are most of what it is FOR.
    const rays = big || t>=1;
    AudioFX.chestLid(current.chestId, rar);
    /* The pop, felt. Scaled by the same `kick` the flash and the shake are —
       a Bronze common is a tap, an Ultra legendary is a three-beat thump —
       so the phone agrees with the screen instead of buzzing identically for
       everything. */
    haptic(big || salvoN>1 ? [0,Math.round(24+kick*30),48,Math.round(16+kick*26),40,Math.round(10+kick*18)]
                           : Math.round(14+kick*34));
    duckFor(big?700:460);
    // The lid is about to go. Everything the room throws in the next fifth of
    // a second is thrown from wherever the chest actually IS right now.
    syncLight();
    const a=art(), lids=a.querySelectorAll(".cs-chest-lidcap");
    if(window.SHAKE_ON && !reduceMotion() && (good || t>=.9 || salvoN>1)){
      // was a flat 4px/8px; now the whole scale, so an Ultra legendary hits
      // the screen roughly twice as hard as the old maximum
      document.body.style.setProperty("--shake", (3+kick*11).toFixed(1)+"px");
      document.body.classList.add("shaking");
      setTimeout(()=>{ document.body.classList.remove("shaking"); document.body.style.setProperty("--shake","0px"); },
        Math.round(150+kick*220));
    }
    if(reduceMotion()){
      a.style.setProperty("--open","1");
      if(rays) a.style.setProperty("--rays","1");   // rarity still reads, it just doesn't move
      setVig(0); bars(0); hold(false);
      const quietOpts={colors:particleColorsFor(rar), speed:1.1};
      if(salvoN>1) salvoBurst(particleCountFor(rar),quietOpts); else Particles.burst(particleCountFor(rar),quietOpts);
      gsap.to(a,{opacity:0,duration:.14,onComplete:()=>enterRevealing(false)});
      return;
    }
    const dur = big?.6 : good?.5 : .4;
    const tl=stageTl=gsap.timeline({onComplete:()=>enterRevealing(good||salvoN>1)})
      .to(a,{"--glow":1,"--open":1,"--sc":1.16,duration:dur*.38,ease:"power2.out"})
      .call(()=>{
        /* THE POP. Everything the room can do, on one frame, at whatever
           fraction of full the tier and the roll earned:
             the screen goes white,
             a ring leaves the frame in every direction,
             the stage itself lurches toward you,
             and the vignette that has been closing for three seconds is
             blown open in a tenth of a second. */
        flash(ultra ? Math.min(.95,.62+.33*kick) : .34+.56*kick, 300+kick*180);
        shock(kick);
        punch((ultra?.075:.035)+.085*kick, .5+kick*.3);
        gsap.to(stageEl(),{"--vig":0,duration:.12,ease:"power3.out"});
        const popN=Math.round(particleCountFor(rar)*(1+kick*.9)*(ultra?1.6:1));
        const popOpts={colors:particleColorsFor(rar), speed:1.7+kick*1.1, size:1.1+kick*.9};
        if(salvoN>1) salvoBurst(popN,popOpts); else Particles.burst(popN,popOpts);
        lootBurst(rar);
        if(ultra){
          /* THE RELEASE, out of the silence. The letterbox snaps back and the
             screen physically gets bigger on the frame the lid leaves — after
             three quarters of a second of nothing, the room opening is the
             payoff, not the box. A second shell follows the first so the
             detonation is still happening a beat later, and the ceremony
             names the chest one last time on the way out. */
          bars(0);
          shock2(kick,.14);
          setTimeout(()=>flash(.22+.2*kick,520),150);
          if(window.FXE && FXE.rarityFlash) FXE.rarityFlash("ultra",1500);
          if(window.SHAKE_ON && !reduceMotion()){
            setTimeout(()=>{
              document.body.style.setProperty("--shake",(4+kick*7).toFixed(1)+"px");
              document.body.classList.add("shaking");
              setTimeout(()=>{ document.body.classList.remove("shaking"); document.body.style.setProperty("--shake","0px"); },200);
            },170);
          }
        }
      })
      .to(a,{"--sc":good?1.04:.98,duration:dur*.3,ease:"power2.out"});
    // The sky opens behind the chest. Ramped in slightly after the lid lets go
    // so the rays feel like a consequence of the opening, not part of the lid
    // animation itself.
    if(rays) tl.fromTo(a,{"--rays":0},{"--rays":Math.max(.55,kick),duration:dur*.7,ease:"power2.out"}, dur*.25);
    if(lids.length){
      /* stagger:0 is the whole feature. Every lid on the same frame is what
         "they all open at the same time" MEANS — a 30ms stagger across twelve
         chests reads as a ripple, and a ripple is a queue with better
         manners. The blow-off scatter is randomised per lid instead, so they
         leave together and go different ways. */
      tl.to(lids,{rotation:big?-132:-112, y:big?-14:-5, transformOrigin:"50% 55%",
                 duration:dur*.55, ease:"back.out(1.5)", stagger:0},0);
      // a big roll (or any salvo) blows the lids clean off — they tumble away
      if(big || salvoN>1)
        tl.to(lids,{x:()=>(Math.random()*2-1)*260, y:()=>-220-Math.random()*180,
                    rotation:()=>(Math.random()*2-1)*560, opacity:0,
                    duration:.8, ease:"power2.out", stagger:0}, dur*.55);
    }
    // Only a quiet chest gets faded out; a good one stays on stage, open,
    // and the rewards fly out of it. A salvo always stays: the grid of open
    // chests IS the picture.
    if(!good && salvoN<=1) tl.to(a,{opacity:0,duration:dur*.35,ease:"power1.in"},`+=${.04}`);
  }

  /* ---- loot burst: the actual reward icons thrown up out of the mouth ----
     Deliberately the REAL icons (and coins for the gold), not generic
     confetti: the first thing you see leaving the chest is the thing you
     won. They are decorative doubles — the cards below are the record — so
     they clean themselves up and never block a click. */
  let lootNodes=[];
  function clearLoot(){
    lootNodes.forEach(n=>{ try{ gsap.killTweensOf(n); n.remove(); }catch(e){} });
    lootNodes=[];
  }
  function lootBurst(rar){
    if(!current||reduceMotion()||!window.gsap) return;
    const arena=el("chestArena"), a=art();
    if(!arena||!a) return;
    const ar=arena.getBoundingClientRect(), cr=a.getBoundingClientRect();
    if(!ar.width||!cr.width) return;
    const cx=cr.left+cr.width/2-ar.left, cy=cr.top+cr.height*0.42-ar.top;   // the mouth, not the middle
    /* In a salvo there is no single mouth. Each thrown icon picks one of the
       chests actually on stage, so the haul comes out of the grid rather than
       out of a point in the middle of it that nothing is standing on. */
    const mouths=[...a.querySelectorAll(".sv-chest")].map(n=>{
      const r=n.getBoundingClientRect();
      return [r.left+r.width/2-ar.left, r.top+r.height*0.42-ar.top];
    });
    const mouth=()=>mouths.length ? mouths[Math.floor(Math.random()*mouths.length)] : [cx,cy];
    const icons=(current.rewards||[]).map(r=>{
      if(r.kind==="gold") return "🪙";
      const it=findShopItem(r.id);
      return it?setIcon(it):"✨";
    });
    const filler=["✨","🪙","⭐","💫"];
    const n=Math.min(18, 6 + icons.length*2 + (rar==="legendary"?8:rar==="epic"?5:0));
    for(let i=0;i<n;i++){
      const s=document.createElement("span");
      s.className="cs-loot";
      // setIcon returns MARKUP for every cosmetic (an avatar sprite reference,
      // a bomb swatch, a frame ring, a background chip), so this has to be
      // innerHTML — as textContent it printed the raw <span ...> across the
      // stage. The markup is generated from the catalog, never from player input.
      s.innerHTML = i<icons.length ? icons[i] : filler[i%filler.length];
      const [mx,my]=mouth();
      s.style.left=mx+"px"; s.style.top=my+"px";
      arena.appendChild(s); lootNodes.push(s);
      const ang=(-Math.PI/2)+(Math.random()-0.5)*1.5;      // fanning upward out of the lid
      const power=90+Math.random()*130+(rar==="legendary"?70:0);
      const dx=Math.cos(ang)*power, up=Math.abs(Math.sin(ang))*power;
      gsap.set(s,{scale:.3,opacity:0});
      gsap.timeline({onComplete:()=>{ s.remove(); lootNodes=lootNodes.filter(x=>x!==s); }})
        .to(s,{opacity:1,scale:i<icons.length?1.25:.9,duration:.18,ease:"back.out(2.4)"})
        .to(s,{x:dx,duration:1.0,ease:"power1.out"},0)
        .to(s,{y:-up,duration:.42,ease:"power2.out"},0)
        .to(s,{y:up*.55+40,duration:.6,ease:"power1.in"},.42)
        .to(s,{rotation:(Math.random()*720-360),duration:1.0,ease:"none"},0)
        .to(s,{opacity:0,duration:.28,ease:"power1.in"},.72);
    }
  }

  function rewardCardHtml(r,i){
    if(r.kind==="prize") return prizeCardHtml(r,i);
    if(r.kind==="gold"){
      return `<div class="rw-card" data-rarity="common" data-i="${i}">
        <div class="rw-ico">🪙</div><div class="rw-name">${gold(r.gold)}</div>
        <b class="rw-rar">Bonus gold</b></div>`;
    }
    const it=findShopItem(r.id);
    const icon=it?setIcon(it):"🎁";
    if(r.kind==="duplicate"){
      return `<div class="rw-card dupe" data-rarity="${r.rarity}" data-i="${i}">
        <div class="rw-ico">${icon}</div><div class="rw-name">${escapeHtml(r.name)}</div>
        <b class="rw-rar">${rarityLabel(r.rarity)}</b>
        <span class="rw-tag">Duplicate → ${gold(r.gold)}</span></div>`;
    }
    return `<div class="rw-card is-new" data-rarity="${r.rarity}" data-i="${i}">
      <div class="rw-ico">${icon}</div><div class="rw-name">${escapeHtml(r.name)}</div>
      <b class="rw-rar">${rarityLabel(r.rarity)}</b>
      <span class="rw-tag">${escapeHtml(typeLabel(r.type))}</span></div>`;
  }
  /* A chest prize is not a shop item, so findShopItem can't ice it and the
     generic gift icon would undersell the rarest thing in the chest. Render
     the cosmetic itself — the title in its own colour, the plate, the badge
     glyph — and say plainly that it cannot be bought, since that is the
     entire reason it is worth having. */
  function prizeCardHtml(r,i){
    const it=allPrizes().find(p=>p.id===r.id);
    const swatch=it?prizeSwatchHtml(it.type,it,{compact:true}):"🎁";
    return `<div class="rw-card is-new is-prize" data-rarity="${r.rarity}" data-i="${i}">
      <div class="rw-ico">${swatch}</div><div class="rw-name">${escapeHtml(r.name)}</div>
      <b class="rw-rar">${rarityLabel(r.rarity)}</b>
      <span class="rw-tag">${escapeHtml(typeLabel(r.type))} · not sold in the shop</span></div>`;
  }
  function typeLabel(t){
    return {avatar:"Avatar",frame:"Frame",bomb:"Bomb skin",arrow:"Arrow skin",background:"Card background",
      title:"Title",badge:"Badge"}[t]||"Cosmetic";
  }

  /* ---- REVEALING: cards stagger in; a tap/hold advances the same queue
     faster instead of a separate "reveal all" bypass.

     On a good roll the opened chest STAYS on stage and every card is flown
     out of its mouth into place, so the reward visibly comes from the thing
     you just opened rather than materialising in a row underneath it. On a
     quiet roll the chest steps aside and the cards simply arrive. ---- */
  let lootOrigin=null;
  function enterRevealing(keepChest){
    if(!current) return;
    setState("REVEALING");
    const arena=el("chestArena");
    // measured BEFORE any layout change, so the flight starts at the mouth
    const cr=art().getBoundingClientRect();
    lootOrigin = (keepChest && salvoN<=1 && cr.width) ? {x:cr.left+cr.width/2, y:cr.top+cr.height*0.45} : null;
    if(keepChest){ arena.classList.add("opened"); }
    else { arena.style.display="none"; arena.classList.remove("opened"); }
    const box=el("chestRewards");
    box.innerHTML=current.rewards.map(rewardCardHtml).join("");
    // A haul of forty cards at 132px each is a scrollbar with a game behind
    // it. Past a dozen the cards tighten so the whole take is one picture.
    box.classList.toggle("dense", current.rewards.length>12);
    // reward gold rolls up on wheels rather than appearing fully formed
    if(window.FXE) FXE.odometer(el("chestGold"), 0, current.gold, {prefix:"+ 🪙 "});
    else el("chestGold").textContent=`+ ${gold(current.gold)}`;
    el("chestGold").hidden=false;
    if(current.gold>0) AudioFX.coinCascade(current.gold>=1500?8:5);
    revealed=0;
    syncDock();
    if(salvoN>1){ revealAllAtOnce(); return; }
    scheduleNextReveal(true);
  }
  /* THE WHOLE HAUL, ON ONE FRAME.
     The one-at-a-time reveal is right for one chest: each card is an event and
     the stagger is what makes it one. For a salvo it is exactly wrong — the
     player asked for everything at once and would get forty events in a row
     instead. So every card lands together, out of a scatter, and the stinger
     is ONE cue for the best thing in the haul rather than forty overlapping
     ones fighting for the same 300ms. */
  function revealAllAtOnce(){
    if(!current) return;
    const cards=[...el("chestRewards").querySelectorAll(".rw-card")];
    revealed=cards.length;
    cards.forEach(c=>c.classList.add("in"));
    if(!reduceMotion() && window.gsap && cards.length){
      gsap.fromTo(cards,
        {scale:.35, opacity:0, rotation:()=>(Math.random()*2-1)*22, y:()=>-18-Math.random()*26},
        {scale:1, opacity:1, rotation:0, y:0, duration:.66, ease:"back.out(1.7)",
         stagger:0, clearProps:"transform"});
    }
    playHaulStinger();
    /* The best thing in the pile still gets named. A salvo deliberately does
       NOT play forty stingers — the loudness comes from the pile — but a
       legendary buried in a grid of sixty cards is a legendary nobody saw, so
       the one word goes up over the whole haul instead of over one card. */
    const top=current.topRarity;
    if(top==="legendary"||top==="epic"){
      const isNew=(current.rewards||[]).some(r=>(r.kind==="cosmetic"||r.kind==="prize")&&r.rarity===top);
      AudioFX.chestSlam(top,current.chestId);
      slamWord(top==="legendary"?(isNew?"LEGENDARY":"LEGENDARY DUPE"):(isNew?"EPIC":"EPIC DUPE"),
               rarityColor(top), top==="legendary"?.8:.45);
      flash(.14+.18*tierPower(),380); punch(.026,.55);
      // A legendary buried in a grid of sixty cards gets the same afterglow a
      // legendary on its own does — the pile is what is loud, the glow is what
      // says it mattered.
      glory(top, tierPower());
    }
    // Long enough for the cards to land, short enough that the summary is the
    // same gesture as the reveal rather than a second screen after it — plus
    // whatever room the word above needs to finish saying itself.
    clearTimeout(revealTimer);
    revealTimer=setTimeout(enterSummary, reduceMotion()?140:(top==="legendary"?1900:top==="epic"?1150:560));
  }
  /* One cue for the best thing in the haul, plus a count of how much of it
     there was — the loudness comes from the pile, not from forty stingers. */
  function playHaulStinger(){
    const rar=current.topRarity;
    // play() humanizes these by a few cents; a wider rate spread pulled them out of key
    if(rar==="legendary") AudioFX.play("rare_unlock",{vol:.5});
    else if(rar==="epic") AudioFX.play("personal_best",{vol:.38});
    else AudioFX.play("ui_success",{vol:.32});
    AudioFX.chestReveal(rar,0);
    const n=(current.rewards||[]).length;
    if(n>1) AudioFX.coinCascade(Math.min(10,3+Math.round(n/3)));
  }
  /* One card, launched from the chest mouth. `.flew` kills the CSS transition
     for the duration — leaving it on would have the stylesheet and GSAP
     animating the same transform against each other. */
  function flyCardIn(c,i){
    c.classList.add("in");
    if(reduceMotion()||!window.gsap||!lootOrigin) return;
    const r=c.getBoundingClientRect();
    if(!r.width) return;
    c.classList.add("flew");
    /* WEIGHT. A common is flicked out of the chest; a legendary is HEAVED —
       it starts smaller, travels slower, and settles with less bounce, which
       is what a heavy object looks like. Same tween, three numbers, and the
       difference between the two is legible without reading a word on the
       card. */
    const rar=(c.dataset.rarity)||"common";
    const w={common:0,uncommon:.15,rare:.4,epic:.72,legendary:1}[rar]||0;
    gsap.fromTo(c,
      {x:dx0(), y:dy0(), scale:.25-w*.12, rotation:(Math.random()*80-40)*(1-w*.5), opacity:0},
      {x:0, y:0, scale:1, rotation:0, opacity:1, duration:.66+w*.42,
       ease:w>=.7?"power3.out":"back.out(1.5)",
       delay:Math.min(.12,i*.03), clearProps:"transform",
       onComplete:()=>c.classList.remove("flew")});
    function dx0(){ return lootOrigin.x-(r.left+r.width/2); }
    function dy0(){ return lootOrigin.y-(r.top+r.height/2); }
  }
  /* HOW MUCH ROOM A CARD IS WORTH.
     Two numbers, and a reveal spends its time on whichever is bigger.

       BEFORE — anticipation. The gap in front of a card is set by what that
       card IS: a common follows the last one straight away, a legendary is
       held back most of half a second longer. A reveal that arrives a beat
       after the ear expects it lands twice as hard.

       AFTER — weight. The gap behind a card is set by what it just WAS. A
       legendary landing gets a word thrown across the screen and the card
       held alone at 116%; running the next common in on top of that throws
       both away. So the big card keeps the stage until it is done with it.

     Both scale with the tier, because the tier is the thing that says how
     unlikely the pull was: the same legendary out of an Ultra is a rarer
     event than out of a Bronze, and the screen should agree. The run is
     still exactly as long as the rewards it is showing — it just spends its
     time where the value is. */
  const REVEAL_BEFORE={common:0,uncommon:26,rare:120,epic:270,legendary:520};
  /* AFTER a legendary the stage is still ON FIRE — the word is up, the card is
     held at 116%, and the afterglow train is three waves from finished. The
     old 760ms ran the next common straight through all of it. */
  const REVEAL_AFTER ={common:0,uncommon:0, rare:60, epic:640,legendary:1400};
  function revealGap(rar,table){
    return Math.round((table[rar||"common"]||0)*(1+tierPower()*.55));
  }
  function scheduleNextReveal(first){
    if(!current) return;
    const cards=el("chestRewards").querySelectorAll(".rw-card");
    if(revealed>=cards.length){
      // The last card gets its weight too — a legendary must not be cut off
      // by the summary arriving on top of its own word.
      const lastR=((current.rewards||[])[revealed-1]||{});
      const tail=reduceMotion()?0:revealGap(lastR.kind==="gold"?"common":lastR.rarity,REVEAL_AFTER);
      clearTimeout(revealTimer);
      revealTimer=setTimeout(enterSummary, Math.max(reduceMotion()?60:120, tail));
      return;
    }
    const nextR=((current.rewards||[])[revealed]||{});
    const prevR=((current.rewards||[])[revealed-1]||{});
    const before=revealGap(nextR.rarity,REVEAL_BEFORE);
    const after =first?0:revealGap(prevR.kind==="gold"?"common":prevR.rarity,REVEAL_AFTER);
    // The jitter is what stops four commons in a row reading as a metronome.
    const stepMs=reduceMotion()?70:Math.round(200+Math.max(before,after)+Math.random()*46);
    clearTimeout(revealTimer);
    revealTimer=setTimeout(revealStep, first?(reduceMotion()?60:180):stepMs);
  }
  function revealStep(){
    if(!current) return;
    const cards=[...el("chestRewards").querySelectorAll(".rw-card")];
    const c=cards[revealed];
    if(!c){ enterSummary(); return; }
    flyCardIn(c, revealed);
    playRarityStinger(current.rewards[revealed], revealed);
    revealed++;
    scheduleNextReveal(false);
  }
  /* THE IMPACT FRAME. The card that just landed is held, alone and enormous,
     while its word is still on the screen and the room has stopped moving.
     Everything else about a reward row is built to show you eight things at
     once; this is the one beat that shows you exactly one. */
  function impactFrame(card,ms){
    if(!card||reduceMotion()) return;
    releaseImpact();
    card.classList.add("impact");
    hold(true);
    impactFrame._t=setTimeout(releaseImpact, ms);
  }
  function releaseImpact(){
    clearTimeout(impactFrame._t); impactFrame._t=0;
    const box=el("chestRewards");
    if(box) box.querySelectorAll(".rw-card.impact").forEach(n=>n.classList.remove("impact"));
    hold(false);
  }
  /* WHAT A CARD IS WORTH, SAID OUT LOUD.
     A card LANDING gets its own piece of the screen, so a run of four rewards
     is four events rather than one event and three footnotes. Below Epic that
     piece stays deliberately small — punctuation the same size as the
     sentence is just shouting, and if every card is the finale none of them
     is. At Epic and above it stops being punctuation: the rarity is thrown
     across the whole screen in its own colour, the card is held alone, and
     the room stops. Those two tiers are rare enough to carry it — an Epic is
     2.5% out of a Silver — and a prize is rarer than either, because it
     cannot be bought at any price. */
  function playRarityStinger(r,i){
    if(!r) return;
    const rar=r.rarity||"common";
    const t=tierPower(), card=[...el("chestRewards").querySelectorAll(".rw-card")][i];
    if(r.kind==="gold"){ AudioFX.playV("coin",{vol:.22}); AudioFX.chestReveal("common",i); return; }
    AudioFX.chestReveal(rar,i);
    const isPrize=r.kind==="prize", isNew=r.kind==="cosmetic"||isPrize;
    if(rar==="legendary"){
      AudioFX.play("rare_unlock",{vol:.45});
      AudioFX.chestSlam("legendary",current.chestId);
      Particles.burst(Math.round(44+t*36),{colors:[rarityColor("legendary"),tierColor(),"#fff"],speed:1.6+t*.6,size:1.2+t*.5});
      flash(.20+.24*t, 620); punch(.034+.030*t, .62); shock(.30+.30*t);
      shock2(.45+.30*t,.18);
      haptic([0,34,50,26,60,40]);
      slamWord(isPrize?"PRIZE":(isNew?"LEGENDARY":"LEGENDARY DUPE"), rarityColor("legendary"), .6+t*.4);
      /* The card is held nearly twice as long as it used to be, and the room
         stays lit long after that (see glory). The hold is what makes the
         card the only thing on screen; the afterglow is what makes it the
         only thing that HAPPENED. */
      impactFrame(card, Math.round(760+t*420));
      glory("legendary", t);
      if(window.FXE && FXE.confetti && isNew) FXE.confetti(Math.round(26+t*34));
    }
    else if(rar==="epic"){
      AudioFX.play("personal_best",{vol:.34});
      AudioFX.chestSlam("epic",current.chestId);
      Particles.burst(Math.round(26+t*20),{colors:[rarityColor("epic"),tierColor(),"#fff"],speed:1.3+t*.4,size:1+t*.3});
      flash(.11+.14*t, 420); punch(.020+.018*t, .48); shock(.16+.18*t);
      haptic([0,22,40,18]);
      slamWord(isPrize?"PRIZE":(isNew?"EPIC":"EPIC DUPE"), rarityColor("epic"), .3+t*.3);
      impactFrame(card, Math.round(420+t*260));
      glory("epic", t);
    }
    else if(rar==="rare"){
      AudioFX.play("ui_success",{vol:.3});
      Particles.burst(Math.round(12+t*8),{colors:[rarityColor("rare"),"#fff"],speed:1});
      flash(.03+.04*t,180); haptic(11);
      // A prize is never sold, at any price, so it is named whatever tier it
      // wore in — that is the entire reason it is worth having.
      if(isPrize){ slamWord("PRIZE", rarityColor("rare"), .3); impactFrame(card, 260); }
    }
    /* A common card is a sample, not a whole cue — but it is still a CARD
       landing, so it is pitched a little differently every time rather than
       playing the same click four times in a row. */
    else AudioFX.play("ui_click_hi",{vol:.20+Math.random()*.05,rate:.94+Math.random()*.16});
    // A duplicate is always converted to gold — a soft coin blip right after
    // its rarity stinger marks that conversion without stacking two big cues.
    if(r.kind==="duplicate") AudioFX.play("coin",{vol:.16,when:.12});
  }
  function maybeStartRevealHold(){
    if(revealHoldTick) return;
    let acc=0,last=performance.now();
    revealHoldTick=()=>{
      const t=performance.now(); acc+=t-last; last=t;
      if(!holding||state!=="REVEALING"){ stopRevealHold(); return; }
      if(acc>=140){ acc=0; clearTimeout(revealTimer); revealStep(); }
    };
    gsap.ticker.add(revealHoldTick);
  }
  function stopRevealHold(){ if(revealHoldTick){ gsap.ticker.remove(revealHoldTick); revealHoldTick=null; } }

  /* ---- what just happened, in three words ----
     The line under the chest title spent the whole cinematic saying "1 of 3"
     or nothing at all, and then the best moment in the game arrived and it
     went on saying it. At SUMMARY it becomes the VERDICT instead: the single
     most valuable thing that came out, named, in its own colour (the stage
     carries [data-top] for that). Rarity is spelled out in words here for the
     same reason it is on the cards — colour alone is not a label. */
  function verdictText(){
    const rewards=current.rewards||[];
    if(rewards.some(r=>r.kind==="prize")) return "PRIZE PULL · not sold in the shop";
    const rar=current.topRarity;
    const isNew=rewards.some(r=>r.kind==="cosmetic");
    if(rar==="legendary") return isNew?"LEGENDARY PULL":"Legendary duplicate";
    if(rar==="epic")      return isNew?"EPIC PULL":"Epic duplicate";
    if(rar==="rare")      return isNew?"RARE PULL":"Rare duplicate";
    if(isNew)             return "New for your collection";
    /* Nothing new. Say so plainly and say what you got instead — a chest that
       paid out in gold is not a chest that gave you nothing, and pretending
       otherwise with a cheerful line is how a reward screen loses trust. */
    return current.gold>0 ? "Duplicates — paid out in gold" : "Opened";
  }
  function markVerdict(){
    const q=el("chestQueue");
    q.classList.add("cs-verdict");
    q.classList.toggle("is-prize", (current.rewards||[]).some(r=>r.kind==="prize"));
  }

  /* ---- SUMMARY ---- */
  // Tell the server this opening has actually been shown, so pendingOpening
  // stops offering it back on the next refresh/reconnect. The reward itself
  // was banked long before this — ack only retires the "show it again" flag.
  function ackPending(){
    if(!window.__chestPendingNonce) return;
    socket.emit("chest_ack",{nonce:window.__chestPendingNonce});
    window.__chestPendingNonce=null;
  }
  function enterSummary(){
    if(!current) return;
    /* The impact frame belongs to the REVEAL. A player who tapped through the
       last card asked to move on, and a card still held at 116% under a
       summary is the reveal refusing to end — so the summary takes the stage
       back whether or not the hold had run itself out. */
    releaseImpact();
    setState("SUMMARY");
    el("chestNext").hidden=queue.length===0;
    el("chestNext").textContent=`Open next \u{1F381} (${queue.length})`;
    el("chestDone").hidden=false;
    if(salvoN>1){
      const n=(current.rewards||[]).length;
      el("chestQueue").textContent = `${salvoN} chests · ${n} reward${n===1?"":"s"} · ${verdictText()}`;
    } else {
      const done=batchSize-queue.length;
      el("chestQueue").textContent = batchSize>1 ? `${done} of ${batchSize} · ${verdictText()}` : verdictText();
    }
    markVerdict();
    const rar=current.topRarity;
    AudioFX.chestPayoff(rar, current.chestId);
    // The consolation cue is for a chest that produced nothing NEW. A prize is
    // new — rarer than any cosmetic in here — so it must not trigger it.
    if(!current.rewards.some(r=>r.kind==="cosmetic"||r.kind==="prize")) AudioFX.play("ui_success",{vol:.2});
    // The payoff beat: the whole stage celebrates once, at the end, rather
    // than every card trying to be the finale.
    const t=tierPower();
    const kick=Math.min(1, kickFor(rar) + (salvoN>1 ? Math.min(.30,(salvoN-1)*.03) : 0));
    // A salvo always gets the finale. Emptying the vault in one gesture is an
    // ending whatever the individual rolls were, and the pile on screen is
    // already saying so — the screen should agree with it.
    if(!reduceMotion() && (rar==="epic"||rar==="legendary"||t>=1||salvoN>1)){
      Particles.burst(Math.round(particleCountFor(rar)*(1+kick*.7)),
        {colors:particleColorsFor(rar), y:.6, speed:1.3+kick*.5, size:1.4+kick*.5});
      // A second, slower bloom under the row of cards — the opening's flash
      // was a hit, this one is a glow, and having both is what makes the end
      // of an Ultra open feel like an ending rather than a stop.
      flash(.12+.26*kick, 620);
      shock(kick*.55);
      /* Confetti was legendary-only. An Ultra earns it at Epic too: on the
         best chest in the game a purple is a genuinely good day, and the
         tier is exactly the reason it counts. */
      if(window.FXE && FXE.confetti && (rar==="legendary" || (t>=1 && rar==="epic") || salvoN>1))
        FXE.confetti(Math.round(30+kick*34+Math.min(30,salvoN*2)));
      // the ending, in the hand: a roll rather than the lid's single thump
      haptic([0,Math.round(18+kick*22),60,Math.round(12+kick*20),50,Math.round(8+kick*16)]);
      /* AN ULTRA DOES NOT STOP, IT ENDS. Two more shells behind the bloom,
         a second wave of confetti a beat later, and the atmosphere held at
         full so the summary is read inside the same weather the charge was.
         The whole argument for the tier is that it behaves like nothing else
         in the game right up to the last frame. */
      if(t>=1){
        shock2(kick*.7,.22);
        const st2=stageEl(); if(st2) st2.style.setProperty("--heat","1");
        setTimeout(()=>{
          flash(.10+.16*kick,760);
          Particles.burst(Math.round(40+kick*40),{colors:particleColorsFor(rar),y:.66,speed:1.1,size:1.5});
          if(window.FXE && FXE.confetti && rar!=="common") FXE.confetti(Math.round(22+kick*26));
        },340);
      }
      /* AND A LEGENDARY DOES NOT END EITHER. Whatever chest it came out of,
         the summary of a legendary pull is read inside the glow rather than
         after it: the stage is lit again for another few seconds, confetti
         comes in a second wave rather than one burst, and the room goes back
         to normal in its own time. This is the last thing that happens in the
         best moment the game has, and it should be the part that outlasts the
         player's reaction rather than the part they miss blinking. */
      if(rar==="legendary"){
        glory("legendary", t);
        setTimeout(()=>{
          if(!current) return;
          if(window.FXE && FXE.confetti) FXE.confetti(Math.round(26+kick*30));
          AudioFX.play("rare_unlock",{vol:.20,rate:.86});
        }, 760);
      }
    }
    syncDock();
    ackPending();
  }

  function finishAll(){
    close();
    if(typeof onEmpty==="function"){ const f=onEmpty; onEmpty=null; f(); }
  }
  function close(){
    clearTimeout(revealTimer); stopCharging(); stopRevealHold(); Particles.clear(); clearLoot();
    // Before anything else: the cinematic itself. Its beats are gsap callbacks
    // that read `current`, and `current` is nulled out at the bottom of here.
    if(stageTl){ stageTl.kill(); stageTl=null; }
    clearScreenLayers();
    clearCeremony();
    releaseImpact();
    setState("COMPLETE");
    el("chestStage").hidden=true;
    delete el("chestStage").dataset.top;
    el("chestQueue").classList.remove("cs-verdict","is-prize");
    const inner=stageEl() && stageEl().querySelector(".cs-inner");
    if(inner) inner.classList.remove("is-scrollable");
    document.body.classList.remove("chest-open");
    // Anything still queued was ALREADY awarded server-side; it just wasn't
    // animated. Nothing is lost by leaving.
    queue=[]; batchSize=0; current=null;
    salvoIds=[]; salvoN=0;
    renderBatch();
    ackPending();
    if(CURRENT_SCREEN==="shop") renderShop();
    renderHeader();
    refreshChestButtons();   // results / daily cards are not re-rendered on close
  }

  /* ---- input: pointer, touch, keyboard, all equal citizens, all driving
     the one state machine above (see bump()). ---- */
  function bindInputs(){
    const a=art(); if(!a) return;
    a.addEventListener("pointerdown",e=>{ e.preventDefault(); AudioFX.ensure(); holding=true; bump(); if(state==="REVEALING") maybeStartRevealHold(); });
    window.addEventListener("pointerup",()=>{ holding=false; });
    window.addEventListener("pointercancel",()=>{ holding=false; });
    a.addEventListener("click",e=>e.preventDefault());
    el("chestNext").addEventListener("click",()=>{ AudioFX.ensure(); next(); });
    el("chestDone").addEventListener("click",finishAll);
    el("chestClose").addEventListener("click",close);
    /* The herald is scenery at the back of the stage now — pointer-events:none
       in CSS — so there is nothing here to catch. It used to cover the whole
       screen and swallow the pointer, which is exactly why it needed a
       handler of its own to stop a tap falling through to the veil and
       closing the stage. Nothing is in the way any more, so nothing is. */
    el("chestVeil").addEventListener("click",close);
    document.addEventListener("keydown",e=>{
      if(el("chestStage").hidden) return;
      if(e.key==="Escape"){ e.preventDefault(); close(); return; }
      if(e.key==="Enter"){ e.preventDefault();
        if(state==="SUMMARY"){ if(!el("chestNext").hidden) next(); else finishAll(); }
        else bump();
        return;
      }
      if(e.key===" "){ e.preventDefault(); if(e.repeat) return; holding=true; bump(); if(state==="REVEALING") maybeStartRevealHold(); return; }
    });
    document.addEventListener("keyup",e=>{ if(e.key===" ") holding=false; });
  }
  bindInputs();

  return { show, showSalvo, showSummary, close, isOpen:()=>!el("chestStage").hidden, setOnEmpty:f=>{onEmpty=f;} };
})();

/* Ask the server to open chests. The nonce makes the request idempotent: a
   retry after a dropped connection replays the same rewards instead of
   spending a second chest. */
let pendingChestNonce=null;
// Every openId we've ever handed to ChestStage.show() this session — a
// belt-and-suspenders guard against a duplicated/replayed chest_opened
// (flaky reconnect, resent ack, etc.) restarting the whole cinematic for an
// opening already presented. The server already never grants it twice; this
// just stops the CLIENT from re-playing the animation for it twice.
const shownChestOpenIds=new Set();
function rememberShownOpenIds(openings){
  for(const o of (openings||[])){
    if(!o.openId) continue;
    shownChestOpenIds.add(o.openId);
    if(shownChestOpenIds.size>100) shownChestOpenIds.delete(shownChestOpenIds.values().next().value);
  }
}
/* Every surface that can hand you a chest paints its own "Open it 🎁" button:
   the Shop, the Vault, the match-results card and the Daily result card. Only
   the Shop was ever re-rendered after an opening, so on the results and daily
   screens the button stayed exactly as it was — still bright, still clickable,
   advertising a chest the server had already consumed. Clicking it a second
   time just produced "No chests of that type yet."

   Rather than teach every screen to re-render itself, sweep the document for
   the affordance and retire any whose chest is gone. Driven off the profile
   the server just sent, so it can never disagree with the vault. */
function refreshChestButtons(){
  const owned = chestsOwned();
  document.querySelectorAll("[data-openchest]").forEach(btn=>{
    const id = btn.dataset.openchest;
    if(!id || owned[id] > 0) return;                 // still have one — leave it alone
    if(btn.dataset.claimed === "1") return;
    btn.dataset.claimed = "1";
    btn.disabled = true;
    btn.classList.remove("good","primary");
    btn.classList.add("ghosty","chest-claimed");
    btn.textContent = "✔ Opened";
    btn.setAttribute("aria-disabled","true");
  });
}

function newChestNonce(){
  return "op" + Date.now().toString(36) + Math.random().toString(36).slice(2,8);
}
function openChests(chestId, count){
  AudioFX.ensure();
  if(!PROFILE || !(chestsOwned()[chestId]>0)){ toast("No chests of that type yet."); return; }
  if(pendingChestNonce) return; // one request in flight at a time
  pendingChestNonce = newChestNonce();
  chestRequest = {chestId, count: Math.max(1,count|0), nonce: pendingChestNonce};
  socket.emit("chest_open", chestRequest);
}

/* ================= OPEN EVERYTHING, ALL AT ONCE =================
   "Open all" used to CHAIN: open a chest, watch its cinematic end to end,
   press Open next, repeat — five tiers deep that is about a minute of the same
   four beats for loot that was already banked before the first lid moved.

   Then it chained one layer down instead: still one chest_open per TIER, fired
   back to back, with nothing drawn until the last one landed. That is the
   version that did not work. The server's flood guard drops a second
   chest_open inside 200ms WITHOUT REPLYING, so on any connection quicker than
   that the run stopped dead after the first tier — the client sat holding a
   nonce, waiting on an answer that was never coming, and the stage never
   opened. The rewards were real and banked the whole time, which is exactly
   why they turned up on the next page refresh: `pendingOpening` handed them
   back on load. "See items on page refresh" was the symptom; a swallowed
   request was the cause.

   So the salvo is now ONE request carrying the whole plan (see chest_open in
   server.js). One round trip, one roll pass, one answer, one pendingOpening
   covering the entire haul — there is no window left in which a run can be
   half-sent, half-answered or half-recovered. */
function openChestSalvo(plan){
  const entries=(plan||[]).filter(([id,n])=>id && n>0);
  if(!entries.length) return;
  // One chest is not a salvo — let it have its own cinematic.
  if(entries.length===1 && entries[0][1]===1){ openChests(entries[0][0],1); return; }
  AudioFX.ensure();
  if(!PROFILE){ toast("Still loading your vault…"); return; }
  if(pendingChestNonce) return;
  pendingChestNonce = newChestNonce();
  chestRequest = { plan: entries.map(([chestId,count])=>({chestId, count})), nonce: pendingChestNonce };
  socket.emit("chest_open", chestRequest);
}
/* The flood guard answers a too-quick request with {throttled:true} rather
   than silence, precisely so this can exist: the nonce makes the request
   idempotent, so re-sending it verbatim after the guard's window either rolls
   it once or replays the roll it already made. Bounded, so a server that is
   throttling for some other reason ends in a toast rather than a loop. */
let chestRequest=null, chestRetries=0;
const CHEST_RETRY_MAX=4;
function retryChestRequest(){
  if(!chestRequest || chestRetries>=CHEST_RETRY_MAX){
    chestRequest=null; chestRetries=0;
    AudioFX.play("ui_error",{vol:.3})||AudioFX.deny();
    toast("Couldn't open that — try again in a second.");
    return;
  }
  chestRetries++;
  pendingChestNonce = chestRequest.nonce;      // same nonce: the server replays rather than re-rolls
  setTimeout(()=>{ if(pendingChestNonce===chestRequest.nonce) socket.emit("chest_open", chestRequest); }, 240);
}
socket.on("chest_opened", res=>{
  const nonce=pendingChestNonce; pendingChestNonce=null;
  if(!res.ok){
    if(res.throttled){ retryChestRequest(); return; }
    chestRequest=null; chestRetries=0;
    AudioFX.play("ui_error",{vol:.3})||AudioFX.deny(); toast(res.error||"Couldn't open that chest.");
    return;
  }
  chestRequest=null; chestRetries=0;
  PROFILE=res.profile; renderHeader(); renderAvatarPicker(); saveProfileBackup();
  refreshChestButtons();
  window.__chestPendingNonce = res.profile && res.profile.pendingOpening ? res.profile.pendingOpening.nonce : (nonce||null);
  const ids=(res.openings||[]).map(o=>o.openId).filter(Boolean);
  const alreadyShown = ids.length>0 && ids.every(id=>shownChestOpenIds.has(id));
  if(alreadyShown) return;   // a duplicate delivery of an opening already presented — nothing new to animate
  rememberShownOpenIds(res.openings);
  /* A salvo is anything the run asked to open together — the server says so
     outright, and a haul spanning more than one tier says it on its own even
     if an older server did not. Everything else is the ordinary one-at-a-time
     cinematic, batch counter and all. */
  const multiTier = new Set((res.openings||[]).map(o=>o.chestId)).size>1;
  if(res.salvo || multiTier) ChestStage.showSalvo(res.openings);
  else ChestStage.show(res.openings, res.chestId);
  if(res.milestones && res.milestones.length) setTimeout(()=>queueMilestoneToasts(res.milestones), 900);
});
/* Refresh/reconnect mid-opening: the reward was already banked before the
   disconnect (see server.js chest_open), so profile_data simply carries it
   forward as `pendingOpening` until the client acknowledges having shown it.
   Land straight on SUMMARY — the buildup already happened for nobody to see. */
function resumePendingChestOpening(){
  const p=PROFILE && PROFILE.pendingOpening;
  if(!p || ChestStage.isOpen()) return;
  window.__chestPendingNonce=p.nonce;
  rememberShownOpenIds(p.openings);
  ChestStage.showSummary({ rewards: (p.openings||[]).flatMap(o=>o.rewards||[]), gold: (p.openings||[]).reduce((s,o)=>s+(o.gold||0),0) }, p.chestId);
}

/* ---- prize cosmetics on the profile ----
   Every slot gets the same treatment as a shop cosmetic: a swatch you can
   recognise at 34px, and a default option that means "wearing nothing". The
   swatch is built from the catalog's art token exactly like the in-game
   render is, so what you pick here is what you see in the arena.

   No blurb line under the heading. Each row already SHOWS what it does — the
   fuse swatch is a lit fuse, the title swatch is the word itself — so a
   sentence explaining that a title is a word under your name only told you
   what you were already looking at. */
const PRIZE_SLOT_META={
  title:     { label:"🏷️ Title",      def:"No title" },
  badge:     { label:"🎖️ Badge",       def:"No badge" },
  fuse:      { label:"🧨 Fuse",        def:"Classic" },
  trail:     { label:"💫 Pass trail",  def:"Classic" },
  boom:      { label:"💥 Explosion",   def:"Classic" },
  victory:   { label:"🏆 Victory",     def:"Classic" },
  entrance:  { label:"🚪 Entrance",    def:"Classic" },
  announcer: { label:"📢 Announcer",   def:"Classic" }
};
/* One swatch per slot, driven by the same `art` token the live render reads —
   which is what stops the preview and the real thing from ever drifting. */
function prizeSwatchHtml(slot,it,{compact=false}={}){
  const a=(it&&it.art)||{};
  switch(slot){
    /* A title's swatch is normally the word itself — that IS the cosmetic.
       In a compact cell the word is already printed beside the swatch, so
       repeating it in a 30px box just produces an illegible second copy;
       there it becomes a bar in the title's own colour instead. */
    case "title":     return compact
      ? '<span class="pz-sw pz-sw-titlebar" style="--pz-title:'+pzColor(a.color,"#cbd5e1")+'"></span>'
      : '<span class="pz-sw pz-sw-title" style="--pz-title:'+pzColor(a.color,"#cbd5e1")+'">'+escapeHtml(it.name)+"</span>";
    case "badge":     return '<span class="pz-sw pz-sw-badge">'+escapeHtml(a.glyph||"•")+"</span>";
    case "fuse":      return '<span class="pz-sw pz-sw-fuse" style="--pz-fuse:'+pzColor(a.color,"#ffb703")+";--pz-fuse-glow:"+pzColor(a.glow,"rgba(255,183,3,.85)")+'"></span>';
    case "trail":     return '<span class="pz-sw pz-sw-trail" style="--pz-trail-from:'+pzColor(a.from,"#ffd166")+";--pz-trail-to:"+pzColor(a.to,"#ff4d6d")+'"></span>';
    case "boom":      return '<span class="pz-sw pz-sw-boom" style="--pz-boom-a:'+pzColor(a.a,"#fff")+";--pz-boom-b:"+pzColor(a.b,"#ffb703")+";--pz-boom-c:"+pzColor(a.c,"#ff4d6d")+'"></span>';
    case "victory":   return '<span class="pz-sw pz-sw-victory" style="--pz-victory-tint:'+pzColor(a.tint,"#ffb703")+'">'+escapeHtml(Array.from(String(a.glyphs||"✨"))[0]||"✨")+"</span>";
    case "entrance":  return '<span class="pz-sw pz-sw-entrance">'+escapeHtml({descend:"⬇️",slide:"➡️",ignite:"🔥",fade:"👻",boot:"🤖"}[a.anim]||"✨")+"</span>";
    case "announcer": return '<span class="pz-sw pz-sw-announcer">'+(a.variant==="lo"?"🔈":"🔊")+"</span>";
    default:          return '<span class="pz-sw"></span>';
  }
}
function prizeDefaultSwatchHtml(slot){
  if(slot==="title"||slot==="badge") return "🚫";
  return '<span class="pz-sw pz-sw-default">—</span>';
}
/** The equip groups for every prize slot the player has actually won into. */
function prizeEquipGroups(){
  if(!PROFILE||!CATALOG) return [];
  return PRIZE_SLOTS.map(slot=>{
    const owned=ownedPrizes(slot);
    if(!owned.length) return null;
    const meta=PRIZE_SLOT_META[slot], def=prizeDefault(slot);
    const cur=myPrizeKey(slot);
    return {
      label: meta.label, type: slot,
      /* Titles are words, not colours, so their swatch has to be as wide as
         the word — a 52px square clips "CERTIFIED SPELLER" into nonsense.
         `cls` widens the button for exactly that slot and nothing else. */
      items: [{ v:def, html:prizeDefaultSwatchHtml(slot), label:meta.def, on:cur===def, cls:slot==="title"?"sw-wide":"" },
        ...owned.map(it=>({ v:it.key, html:prizeSwatchHtml(slot,it), label:it.name, on:cur===it.key, cls:slot==="title"?"sw-wide":"" }))]
    };
  }).filter(Boolean);
}
/* Your name exactly as the rest of the room sees it: badge and title.
   Built by the SAME functions the arena and the leaderboard call, so this is a
   real preview rather than a second drawing of the same idea.

   Renders nothing when both slots are empty, so a player who has never
   won a prize never sees an unexplained gap under their name. */
function renderProfileWorn(){
  const el=$("profileWorn"); if(!el) return;
  const eq=(PROFILE&&PROFILE.equipped)||{};
  const dressed=prizeItem("badge",eq.badge)||prizeItem("title",eq.title);
  el.innerHTML=dressed
    ? '<span class="pz-worn-name">'+prizeNameHtml(eq,{name:(PROFILE&&PROFILE.name)||"You"})+"</span>"+prizeTitleHtml(eq)
    : "";
  el.style.display=dressed?"":"none";
}

/* ---- profile page ---- */
function renderProfile(){
  if(!PROFILE){ $("profileStats").innerHTML='<div class="empty-note">Connecting…</div>'; return; }
  AV.updateAvatarEl($("profileAvatar"), { avatarId:equippedAvatarId(), decorative:true,
    className:"profile-avatar", frameClass:frameClass(PROFILE.equipped.frame) });
  // The art layer behind the avatar + name: the equipped profile background.
  applyCardBackground($("profileHero"), PROFILE.equipped.background);
  renderProfileWorn();
  // Track what the server already holds, so the debounced auto-save can tell
  // a real edit from a re-render and stays quiet when nothing changed.
  if(document.activeElement!==$("profileNameInput")){ $("profileNameInput").value=PROFILE.name||""; lastSavedName=PROFILE.name||null; }
  const s=PROFILE;
  $("profileStats").innerHTML=`
    <div class="stat-tile"><b>${s.wins}</b><small>Wins</small></div>
    <div class="stat-tile"><b>${s.gamesPlayed}</b><small>Games</small></div>
    <div class="stat-tile"><b>${s.survivals||0}</b><small>Survived</small></div>
    <div class="stat-tile"><b>${s.eliminations||0}</b><small>Blown up</small></div>
    <div class="stat-tile"><b>${s.bestStreak}</b><small>Best streak</small></div>
    <div class="stat-tile"><b>${s.totalCorrect}</b><small>Words spelled</small></div>
    <div class="stat-tile blue"><b>⭐ ${s.lp}</b><small>Leader Points</small></div>
    <div class="stat-tile gold"><b>🪙 ${s.coins}</b><small>Coins</small></div>
    <div class="stat-tile gold"><b>💣 ${(CATALOG&&CATALOG.bombs&&(CATALOG.bombs.find(b=>b.key===(s.equipped&&s.equipped.bomb))||{}).name)||"Classic"}</b><small>Your bomb skin — only you see it</small></div>`;
  const eq=PROFILE.equipped;
  const groups=[
    {label:"😀 Avatar", type:"avatar", items:availableAvatars().map(id=>({v:id, html:AV.avatarMarkup({avatarId:id, decorative:true}), label:AV.labelFor(id, eq.avatar===id?"equipped":null), on:eq.avatar===id}))},
    {label:"🖼️ Frame", type:"frame", items:[{v:"none",html:"🚫",label:"No frame",on:eq.frame==="none"}, ...FRAME_KEYS.filter(k=>PROFILE.owned.frames.some(id=>{const i=findShopItem(id);return i&&i.key===k;})).map(k=>({v:k, html:frameSwatchHtml(k,{className:"eq-frame-preview"}), on:eq.frame===k}))]},
    {label:"💣 Bomb skin", type:"bomb", items:[{v:"classic",html:'<span class="mini-bomb"></span>',on:eq.bomb==="classic"}, ...BOMB_KEYS.filter(k=>PROFILE.owned.bombs.some(id=>{const i=findShopItem(id);return i&&i.key===k;})).map(k=>({v:k, html:`<span class="mini-bomb bs-${k}"></span>`, on:eq.bomb===k}))]},
    {label:"➤ Arrow skin", type:"arrow", items:[{v:"classic",html:'<span class="arrow-swatch as-classic">➤</span>',on:eq.arrow==="classic"}, ...ARROW_KEYS.filter(k=>PROFILE.owned.arrows.some(id=>{const i=findShopItem(id);return i&&i.key===k;})).map(k=>({v:k, html:arrowSwatchHtml(k,{w:48,h:26,pad:4}), label:arrowNameFor(k), on:eq.arrow===k}))]},
    {label:"🎨 Card background", type:"background", items:[{v:"none",html:"🚫",on:(eq.background||"none")==="none"}, ...BG_KEYS.filter(k=>(PROFILE.owned.backgrounds||[]).some(id=>{const i=findShopItem(id);return i&&i.key===k;})).map(k=>({v:k, html:`<span class="bg-swatch ${bgClass(k)}"></span>`, on:eq.background===k}))]},
    // Prize slots. A slot with nothing won in it is omitted entirely rather
    // than shown as a lone "none" button: nine empty rows would turn the
    // Equipped card into a list of things the player does not have.
    ...prizeEquipGroups()
  ];
  /* ---- paint the swatch grid, WITHOUT rebuilding it ----
     Half of these swatches are live art: the animated card backgrounds
     (Aurora, Neural Net, Talavera…) run CSS keyframe loops, and the bomb
     skins and frames animate too. renderProfile runs on every profile_update
     — which is to say on every single tap in here — and it used to reassign
     innerHTML each time, destroying and recreating every node. That restarts
     every animation from frame zero, so tapping ANY swatch made the whole
     wall of backgrounds visibly jump back to the start together.

     So: the structure is rebuilt only when the structure actually changed (a
     new item was unlocked, a group appeared). A pure selection change — the
     overwhelmingly common case — only moves the .on class, and every
     animation on screen keeps running exactly where it was. */
  const equipBox=$("profileEquip");
  const sig=groups.map(g=>g.type+":"+g.items.map(i=>i.v).join(",")).join("|");
  const rebuilt = equipBox.dataset.sig!==sig;
  if(rebuilt){
    equipBox.dataset.sig=sig;
    equipBox.innerHTML=groups.map(g=>`<div class="equip-group"><h3>${g.label}</h3><div class="equip-row">${
      g.items.map(i=>`<button class="equip-swatch ${i.cls||""} ${i.on?"on":""}" data-type="${g.type}" data-v="${escapeHtml(i.v)}"${i.label?` aria-label="${escapeHtml(i.label)}"`:""}${i.on?' aria-pressed="true"':' aria-pressed="false"'}>${i.html}</button>`).join("")
    }</div></div>`).join("");
    // Only a rebuild needs wiring: on the patch path these are the SAME nodes,
    // and re-adding the listener would fire the equip twice per tap.
    equipBox.querySelectorAll(".equip-swatch").forEach(b=>b.addEventListener("click",()=>{
      AudioFX.ensure(); equipSound(b.dataset.type);
      socket.emit("equip",{type:b.dataset.type, value:b.dataset.v});
      if(b.dataset.type==="avatar"){ selectedAvatar=b.dataset.v; localStorage.setItem("spellbombAvatar",selectedAvatar); renderAvatarPicker(); }
      // Paint the new selection now rather than waiting for the server echo, so
      // a tap reads as instant on a slow connection. profile_update re-renders
      // from the authoritative profile a moment later and agrees with this.
      b.parentElement.querySelectorAll(".equip-swatch").forEach(o=>{
        o.classList.toggle("on", o===b); o.setAttribute("aria-pressed", o===b ? "true" : "false");
      });
      flashSaved();
    }));
  } else {
    for(const g of groups) for(const i of g.items){
      const b=equipBox.querySelector(`.equip-swatch[data-type="${g.type}"][data-v="${CSS.escape(i.v)}"]`);
      if(!b) continue;
      b.classList.toggle("on",!!i.on);
      b.setAttribute("aria-pressed", i.on ? "true" : "false");
      if(i.label) b.setAttribute("aria-label", i.label);
    }
  }
  if($("transferCode")) $("transferCode").value=PID;
}
/* ---- the profile saves itself ----
   Tapping a swatch already equipped instantly; the name was the one field
   that still needed a button, which made the whole screen feel like it had
   an unsaved state. It does not. Typing is debounced so a pause writes once
   instead of once per keystroke, and blur flushes the pending write so
   leaving the field can never drop an edit. An empty name is not saved —
   that would erase an identity rather than change it — but it is not
   nagged about either, since a half-cleared field is a normal step on the
   way to typing a new one. */
let nameSaveTimer=null, lastSavedName=null;
function flashSaved(msg="Saved"){
  const el=$("profileSaveHint"); if(!el) return;
  el.textContent=msg; el.classList.add("show");
  clearTimeout(flashSaved._t);
  flashSaved._t=setTimeout(()=>el.classList.remove("show"),1400);
}
function saveProfileName(){
  clearTimeout(nameSaveTimer); nameSaveTimer=null;
  const n=$("profileNameInput").value.trim();
  if(!n || n===lastSavedName) return;
  lastSavedName=n;
  localStorage.setItem("spellbomb_name",n); $("nameInput").value=n;
  socket.emit("profile_hello",{pid:PID, name:n, avatar:selectedAvatar});
  AudioFX.play("ui_success",{vol:.22});
  flashSaved("Name saved");
}
$("profileNameInput").addEventListener("input",()=>{
  clearTimeout(nameSaveTimer); nameSaveTimer=setTimeout(saveProfileName,650);
});
$("profileNameInput").addEventListener("blur",saveProfileName);
$("profileNameInput").addEventListener("keydown",e=>{ if(e.key==="Enter"){ e.preventDefault(); saveProfileName(); $("profileNameInput").blur(); } });
$("transferCopyBtn").addEventListener("click",()=>{
  AudioFX.ensure();
  navigator.clipboard?.writeText($("transferCode").value).then(()=>{ AudioFX.play("ui_success",{vol:.26}); toast("Transfer code copied!"); })
    .catch(()=>{ $("transferCode").select(); toast("Select the code above and copy it manually."); });
});
$("linkCodeBtn").addEventListener("click",()=>{
  AudioFX.ensure();
  linkProfile($("linkCodeInput").value);
  $("linkCodeInput").value="";
});

/* ---- leaderboard ----
   Lifetime memory, not "who's online": both boards are built server-side
   from every profile that ever finished a game (see leaderboardEligible in
   lib/rules.js) or ever finished TODAY's daily — connection status never
   enters into it. Each response now also carries a `you` object with your
   TRUE rank against the FULL board (not just whatever fit in the top-50
   slice), so falling outside the top 50 still tells you where you stand.

   V11.8 — THE TROPHY ROOM BECOMES A PLACE, NOT A PRINTOUT.
   The board was fifty rows of read-only text under a jingle. Three things
   changed, and they are really one thing: every name on this screen is a
   PERSON you can look at.

     * Every rank is a control. Podium slots, ranked rows and the
       out-of-top-50 card are real buttons: hover them, focus them, walk
       them with the arrow keys, press one and their speller card opens —
       full stats, how far ahead of you they are, and how far they are from
       the rung above them. The card walks the board with ↑/↓ too, so
       "who's above them?" never costs a trip back to the list.
     * The board says where YOU are, always. A live entrant count, your own
       rank in the meta line, and a Find me button that scrolls to your row
       and lights it — including when your row is the #137 card at the very
       bottom.
     * It has a house band. Everything audible here is a scored cue from
       SBAudioCore (see "THE TROPHY ROOM'S VOICE" there), rendered through
       real instruments in AudioFX — one key, so the hover you land on top
       of the fanfare is a note IN the fanfare rather than a collision.

   The numbers are still entirely the server's: this file formats a payload
   and never computes a rank, a gap or an eligibility. */
let lbTab="alltime";
/* The last board the server sent. Kept because the speller card, the meta
   line, the Find me button and the gap lines all read the SAME payload —
   re-deriving any of them from the DOM is how two parts of one screen start
   disagreeing about who is winning. */
let LB_BOARD={tab:"alltime",rows:[],you:null,total:7,entrants:0,missing:null};
let LB_CARD_RANK=null, lbCardPrevFocus=null, lbHoverAt=0;
const LB_MEDAL=["🥇","🥈","🥉"];
const lbNum=n=>Math.round(Number(n)||0).toLocaleString("en-US");
function fmtSolveTime(ms){
  if(ms==null) return "—";
  const s=ms/1000;
  if(s<60) return s.toFixed(1)+"s";
  const m=Math.floor(s/60), rem=Math.round(s%60);
  return m+"m "+String(rem).padStart(2,"0")+"s";
}

/* ---- one view per tab ----
   The two boards rank different things out of different payloads, but they
   are the same SCREEN: same rows, same podium, same card, same sounds. So
   everything that differs between them is gathered here — the headline
   number, the small secondary line, the card's fact table, and the two
   comparison sentences — and every renderer below reads whichever one is
   live. Adding a third board (weekly is already ranked server-side) is a
   new entry in this object and nothing else. */
const LB_VIEW={
  alltime:{
    stat:r=>`⭐ ${lbNum(r.lp)}`,
    flair:r=>`${lbNum(r.wins)}W${r.bestStreak>2?` · 🔥${r.bestStreak}`:""}`,
    countable:r=>Number(r.lp)||0,
    countFmt:n=>`⭐ ${lbNum(n)}`,
    emptyMsg:"No spellers ranked yet — win games to earn ⭐ Leader Points!",
    neverMsg:"Play a game to join the ranks!",
    metaWord:"spellers ranked",
    facts:r=>[
      ["⭐","Leader Points",lbNum(r.lp)],
      ["🏆","Wins",lbNum(r.wins)],
      ["🎮","Games",lbNum(r.gamesPlayed)],
      ["📈","Win rate",r.gamesPlayed>0?Math.round((r.wins/r.gamesPlayed)*100)+"%":"—"],
      ["🔥","Best streak",r.bestStreak?lbNum(r.bestStreak)+" in a row":"—"]
    ],
    gap:(r,you)=>{
      const d=(Number(r.lp)||0)-(Number(you.lp)||0);
      if(!d) return "Dead level with you on ⭐ Leader Points.";
      return d>0 ? `⭐ <b>${lbNum(d)}</b> ahead of you.` : `You are ⭐ <b>${lbNum(-d)}</b> ahead of them.`;
    },
    chase:(r,above)=>`⭐ <b>${lbNum((Number(above.lp)||0)-(Number(r.lp)||0))}</b> behind #${above.rank}${above.you?" (you)":""}.`
  },
  daily:{
    stat:r=>`${r.correct}/${LB_BOARD.total||7}`,
    flair:r=>`⚡ ${fmtSolveTime(r.ms)}${r.streak>1?` · 🔥${r.streak}`:""}`,
    countable:r=>Number(r.correct)||0,
    countFmt:n=>`${Math.round(n)}/${LB_BOARD.total||7}`,
    emptyMsg:"Nobody's finished today's daily yet — be the first! ⚡ Ties are broken by speed.",
    neverMsg:"Finish today's Daily to get ranked!",
    metaWord:"finished today",
    facts:r=>[
      ["✅","Words right",`${r.correct} of ${LB_BOARD.total||7}`],
      ["⚡","Solve time",fmtSolveTime(r.ms)],
      ["🔥","Daily streak",r.streak?lbNum(r.streak)+" days":"—"]
    ],
    gap:(r,you)=>{
      const dc=(Number(r.correct)||0)-(Number(you.correct)||0);
      if(dc>0) return `<b>${dc}</b> more word${dc===1?"":"s"} than you today.`;
      if(dc<0) return `<b>${-dc}</b> fewer word${dc===-1?"":"s"} than you today.`;
      if(r.ms==null||you.ms==null) return "Same score as you today.";
      const dm=(Number(r.ms)||0)-(Number(you.ms)||0);
      if(!dm) return "Same score, same time. Uncanny.";
      return dm<0 ? `Same score, <b>${fmtSolveTime(-dm)}</b> faster than you.`
                  : `Same score, <b>${fmtSolveTime(dm)}</b> slower than you.`;
    },
    chase:(r,above)=>{
      const dc=(Number(above.correct)||0)-(Number(r.correct)||0);
      if(dc>0) return `<b>${dc}</b> word${dc===1?"":"s"} behind #${above.rank}${above.you?" (you)":""}.`;
      const dm=(Number(r.ms)||0)-(Number(above.ms)||0);
      return dm>0 ? `<b>${fmtSolveTime(dm)}</b> off #${above.rank}${above.you?" (you)":""} on speed.`
                  : `Level with #${above.rank}${above.you?" (you)":""}.`;
    }
  }
};
function lbView(){ return LB_VIEW[lbTab]||LB_VIEW.alltime; }
function lbIsYou(r){ return !!(r && (r.you || (LB_BOARD.you && LB_BOARD.you.rank===r.rank))); }

/* A board is a network round trip away, and an empty card for that half
   second reads as "broken", not as "loading". Skeleton rows hold the shape
   the real rows will take. */
function lbSkeletonHtml(n=6){
  return '<div class="lb-skel" aria-hidden="true">'+
    Array.from({length:n},(_,i)=>`<div class="lb-skel-row" style="--i:${i}"></div>`).join("")+"</div>";
}
function loadLeaderboard(){
  /* The server usually answers in a few frames, so the rows on screen dim and
     wait; the skeleton is only for an answer that is really late. */
  const list=$("lbList"), skeleton=()=>{ list.classList.remove("is-stale"); list.innerHTML=lbSkeletonHtml(); };
  clearTimeout(loadLeaderboard._t);
  if(list.querySelector("[data-rank]")){ list.classList.add("is-stale"); loadLeaderboard._t=setTimeout(skeleton,220); }
  else skeleton();
  $("lbMeta").textContent="Reading the ledger…";
  $("lbJumpBtn").hidden=true;
  socket.emit(lbTab==="daily" ? "daily_leaderboard_get" : "leaderboard_get");
}
const lbTabOrder=[...$("lbTabs").querySelectorAll("button")].map(b=>b.dataset.lb);
$("lbTabs").querySelectorAll("button").forEach(b=>b.addEventListener("click",()=>{
  lbTab=b.dataset.lb;
  $("lbTabs").querySelectorAll("button").forEach(x=>x.classList.toggle("on",x===b));
  /* Tabs sound like tabs: the same climbing flick the shop uses, but played
     by this screen's own band so it sits in the same key as the fanfare it
     often lands on top of. The generic click is suppressed for them (see the
     document-level handler) for the same reason it always was — one press,
     one sound. */
  AudioFX.ensure(); AudioFX.leaderboardTab(Math.max(0,lbTabOrder.indexOf(lbTab)));
  closeSpellerCard(true);        // a card from the other board is not this board's
  LB_BOARD={tab:lbTab,rows:[],you:null,total:LB_BOARD.total,entrants:0,missing:null};
  loadLeaderboard();
}));

/* The line under the tabs: how many people are on this board, and where you
   are on it. Both numbers come from the payload — the client never counts a
   board it only received the top 50 of. */
function paintLbMeta(){
  const you=LB_BOARD.you, n=LB_BOARD.entrants||(LB_BOARD.rows||[]).length;
  const v=lbView();
  $("lbMeta").innerHTML = n
    ? `<b>${lbNum(n)}</b> ${v.metaWord}${you?` · you're <b>#${lbNum(you.rank)}</b>`:""}`
    : (LB_BOARD.missing ? escapeHtml(LB_BOARD.missing.text) : "Nobody here yet.");
  $("lbJumpBtn").hidden=!you;
}

/* One renderer for both tabs, reading the live LB_VIEW: `stat` formats the
   row's headline number (⭐LP for all-time, N/total words for daily) and
   `flair` the small secondary line (wins/games vs. solve time), both shared
   between the podium cards, the plain rows and the speller card so the
   surfaces can never drift apart. */
function renderLeaderboardBoard(){
  const v=lbView(), rows=LB_BOARD.rows||[], you=LB_BOARD.you, list=$("lbList");
  clearTimeout(loadLeaderboard._t); list.classList.remove("is-stale");
  paintLbMeta();
  wireLeaderboard();
  if(!rows.length){
    list.innerHTML=`<div class="empty-note">${escapeHtml(v.emptyMsg)}</div>`;
    return;
  }
  /* Only the PODIUM gets a sound. This used to fire the same row blip eight
     times, 60ms apart, on top of the screen-open cue — a rattle that buried
     the fanfare it was competing with. Three medals, played BOTTOM UP
     (bronze, silver, gold) so the arrivals climb to the champion instead of
     counting away from them; everything below them is just a list. */
  const podiumRows=rows.filter(r=>r.rank<=3);
  [...podiumRows].sort((a,b)=>b.rank-a.rank).forEach(r=>AudioFX.leaderboardRow(r.rank));
  const rest=rows.filter(r=>r.rank>3);
  // Podium order is visual (2nd–1st–3rd), not DOM/rank order.
  const podiumOrder=[2,1,3].map(n=>podiumRows.find(r=>r.rank===n)).filter(Boolean);
  const podiumHtml = podiumOrder.length ? `<div class="lb-podium">${podiumOrder.map(r=>`
    <button type="button" class="lb-podium-slot place-${r.rank} ${lbIsYou(r)?"you":""}" data-rank="${r.rank}"
      ${lbIsYou(r)?'data-you="1"':""} style="--pop-delay:${(r.rank===1?0:r.rank===2?.12:.22)}s"
      aria-label="${escapeHtml(lbRowLabel(r))}">
      ${r.rank===1?'<span class="lb-crown" aria-hidden="true">👑</span>':""}
      ${AV.avatarMarkup({avatarId:r.avatar, className:"lb-podium-avatar", frameClass:frameClass(r.frame), decorative:true})}
      <span class="lb-podium-name">${prizeNameHtml(r,{name:r.name,suffix:lbIsYou(r)?" (you)":""})}</span>
      ${prizeTitleHtml(r)}
      <span class="lb-podium-stat" data-count="${v.countable(r)}">${v.stat(r)}</span>
      <span class="lb-podium-flair">${v.flair(r)}</span>
      <span class="lb-podium-base">${LB_MEDAL[r.rank-1]}</span>
    </button>`).join("")}</div>` : "";
  const listHtml = rest.map(r=>`
    <button type="button" class="lb-row ${lbIsYou(r)?"you":""}" data-rank="${r.rank}" ${lbIsYou(r)?'data-you="1"':""}
      aria-label="${escapeHtml(lbRowLabel(r))}">
      <span class="lb-rank">#${r.rank}</span>
      ${AV.avatarMarkup({avatarId:r.avatar, className:"lb-avatar", frameClass:frameClass(r.frame), decorative:true})}
      <span class="lb-name">${prizeNameHtml(r,{name:r.name,suffix:lbIsYou(r)?" (you)":""})}${prizeTitleHtml(r)}</span>
      <span class="lb-flair">${v.flair(r)}</span>
      <span class="lb-stat">${v.stat(r)}</span>
      <span class="lb-chev" aria-hidden="true">›</span>
    </button>`).join("");
  // Outside the top 50 entirely: a distinct "your rank" card below everything,
  // separated by a gap marker so it visibly reads as "…and way down here, you".
  const youCard = (you && you.rank>50) ? `
    <div class="lb-gap" aria-hidden="true">⋯</div>
    <button type="button" class="lb-row lb-you-card you" data-rank="${you.rank}" data-you="1"
      aria-label="${escapeHtml(lbRowLabel(you))}">
      <span class="lb-rank">#${you.rank}</span>
      ${AV.avatarMarkup({avatarId:you.avatar, className:"lb-avatar", frameClass:frameClass(you.frame), decorative:true})}
      <span class="lb-name">${prizeNameHtml(you,{name:you.name,suffix:" (you)"})}${prizeTitleHtml(you)}</span>
      <span class="lb-flair">${v.flair(you)}</span>
      <span class="lb-stat">${v.stat(you)}</span>
      <span class="lb-chev" aria-hidden="true">›</span>
    </button>` : (!you ? `<div class="empty-note">${escapeHtml((LB_BOARD.missing&&LB_BOARD.missing.text)||v.neverMsg)}</div>` : "");
  list.innerHTML = `${podiumHtml}<div class="lb-list-inner">${listHtml}</div>${youCard}`;
  if(window.FXE) FXE.gridReveal("#lbList .lb-row", 8);
  /* The podium's headline number rolls up from zero rather than appearing.
     Three numbers only — a fifty-row board of counters is a slot machine. */
  if(window.FXE) list.querySelectorAll("[data-count]").forEach(el=>{
    const to=Number(el.dataset.count);
    if(Number.isFinite(to)) FXE.countTo(el,0,to,900,n=>v.countFmt(n));
  });
  if(LB_CARD_RANK!=null) openSpellerCard(LB_CARD_RANK,{quiet:true});  // keep an open card in sync
}
/* The accessible name for a rank — a screen reader gets the whole row as one
   sentence, in the order a person would say it. */
function lbRowLabel(r){
  const v=lbView();
  return `Rank ${r.rank}, ${r.name||"player"}${lbIsYou(r)?", you":""}, `+
    `${v.stat(r).replace(/[⭐]/g,"")} ${lbTab==="daily"?"words":"leader points"}. Open their card.`;
}

/* ---- the board's own wiring ----
   ONE delegated listener set on #lbList, wired once for the life of the page
   (the element is never replaced, only its contents are). Fifty rows must
   never mean fifty listeners — see design law L5. */
function wireLeaderboard(){
  const list=$("lbList");
  if(list.dataset.wired) return;
  list.dataset.wired="1";
  list.addEventListener("click",e=>{
    const el=e.target.closest("[data-rank]");
    if(el) openSpellerCard(Number(el.dataset.rank));
  });
  /* Arrow keys walk the board BY RANK, which is not DOM order: the podium is
     laid out 2nd–1st–3rd, so a naive walk would jump sideways at the top. */
  list.addEventListener("keydown",e=>{
    if(!["ArrowDown","ArrowUp","Home","End"].includes(e.key)) return;
    const items=[...list.querySelectorAll("[data-rank]")]
      .sort((a,b)=>Number(a.dataset.rank)-Number(b.dataset.rank));
    if(!items.length) return;
    const active=document.activeElement && document.activeElement.closest
      ? document.activeElement.closest("[data-rank]") : null;
    const cur=items.indexOf(/** @type {any} */(active));
    let next = e.key==="Home" ? 0
      : e.key==="End" ? items.length-1
      : cur<0 ? 0 : cur + (e.key==="ArrowDown" ? 1 : -1);
    next=Math.max(0,Math.min(items.length-1,next));
    e.preventDefault();
    items[next].focus();
    AudioFX.leaderboardHover(Number(items[next].dataset.rank)||1);
  });
  if(matchMedia("(hover: hover) and (pointer: fine)").matches){
    list.addEventListener("pointerover",e=>{
      const el=e.target.closest("[data-rank]"); if(!el) return;
      const now=performance.now(); if(now-lbHoverAt<70) return; lbHoverAt=now;
      AudioFX.leaderboardHover(Number(el.dataset.rank)||1);
    },{passive:true});
  }
}
/* Find me: the one question a leaderboard exists to answer. Works whether
   your row is in the top 50 or is the lone card at the very bottom. */
$("lbJumpBtn").addEventListener("click",()=>{
  AudioFX.ensure();
  const el=/** @type {HTMLElement|null} */(document.querySelector('#lbList [data-you="1"]'));
  if(!el){
    toast((LB_BOARD.missing&&LB_BOARD.missing.text)||"You're not on this board yet.");
    AudioFX.deny(); return;
  }
  AudioFX.leaderboardLocate();
  const reduced=!!(window.FXE&&FXE.reduced&&FXE.reduced());
  el.scrollIntoView({block:"center",behavior:reduced?"auto":"smooth"});
  el.classList.remove("lb-found"); void el.offsetWidth; el.classList.add("lb-found");
  el.focus({preventScroll:true});
});

/* ---- the speller card ----
   Press any rank and the person behind it opens: their look (avatar, frame,
   title, badge — the same cosmetics they wear everywhere else), their real
   numbers, exactly how far ahead of you they are, and exactly how far they
   are from the rung above. ↑/↓ walk the board from inside the card, so
   "who's beating them?" is one press and never a trip back to the list.

   Built from LB_BOARD, so it costs no round trip and can never show a number
   the list disagrees with. */
function lbRowByRank(rank){
  const you=LB_BOARD.you;
  return (LB_BOARD.rows||[]).find(r=>r.rank===rank) || (you && you.rank===rank ? you : null);
}
function openSpellerCard(rank,{quiet=false}={}){
  const r=lbRowByRank(rank); if(!r) return;
  const v=lbView(), you=LB_BOARD.you;
  AudioFX.ensure();
  if(LB_CARD_RANK==null) lbCardPrevFocus=document.activeElement;
  LB_CARD_RANK=r.rank;
  if(!quiet) AudioFX.leaderboardCard(r.rank);
  const place=r.rank<=3?r.rank:0;
  const entrants=LB_BOARD.entrants||(LB_BOARD.rows||[]).length;
  const above=(LB_BOARD.rows||[]).find(x=>x.rank===r.rank-1);
  const below=(LB_BOARD.rows||[]).find(x=>x.rank===r.rank+1);
  const lines=[
    r.rank===1 ? "Top of the board. Nobody above." : (above?v.chase(r,above):""),
    lbIsYou(r) ? "This is you. 👋" : (you?v.gap(r,you):"")
  ].filter(Boolean);
  $("lbCardBody").innerHTML=`
    <button type="button" class="lbc-close" id="lbCardClose" aria-label="Close">✕</button>
    <div class="lbc-hero place-${place}">
      ${place?`<button type="button" class="lbc-medal" data-medal="${place}" aria-label="${escapeHtml(["Gold","Silver","Bronze"][place-1])} — press to celebrate">${LB_MEDAL[place-1]}</button>`:""}
      ${AV.avatarMarkup({avatarId:r.avatar, className:"lbc-avatar", frameClass:frameClass(r.frame), decorative:true})}
      <h2 id="lbCardName">${prizeNameHtml(r,{name:r.name,suffix:lbIsYou(r)?" (you)":""})}</h2>
      ${prizeTitleHtml(r)}
      <div class="lbc-rank">#${lbNum(r.rank)}${entrants?` <small>of ${lbNum(entrants)}</small>`:""}</div>
      <div class="lbc-head-stat" data-card-count="${v.countable(r)}">${v.stat(r)}</div>
    </div>
    <div class="lbc-facts">${v.facts(r).map(f=>
      `<div class="lbc-fact"><span>${f[0]} ${escapeHtml(f[1])}</span><b>${escapeHtml(String(f[2]))}</b></div>`).join("")}</div>
    ${lines.length?`<div class="lbc-lines">${lines.map(t=>`<p class="lbc-line">${t}</p>`).join("")}</div>`:""}
    <div class="lbc-nav">
      <button type="button" class="btn ghosty" data-step="${above?above.rank:""}" ${above?"":"disabled"}>↑ ${above?"#"+above.rank:"Top"}</button>
      <button type="button" class="btn ghosty" data-step="${below?below.rank:""}" ${below?"":"disabled"}>${below?"#"+below.rank:"Bottom"} ↓</button>
    </div>`;
  $("lbCardSheet").hidden=false;
  document.body.classList.add("lbc-open");
  $("lbCardBody").focus();
  $("lbCardClose").addEventListener("click",()=>closeSpellerCard());
  $("lbCardBody").querySelectorAll("[data-step]").forEach(b=>b.addEventListener("click",()=>{
    const to=Number(b.dataset.step); if(!Number.isFinite(to)) return;
    AudioFX.leaderboardHover(to);
    openSpellerCard(to,{quiet:true});
  }));
  /* The medal is a toy, and it is meant to be: the one thing on this screen
     that does nothing but feel good when you press it. Plays that place's own
     landing cue and throws its sparks from wherever the medal actually is. */
  const medal=$("lbCardBody").querySelector("[data-medal]");
  if(medal) medal.addEventListener("click",()=>{
    const b=medal.getBoundingClientRect();
    AudioFX.leaderboardRow(place);
    if(window.FXE) FXE.sparkBurst(b.left+b.width/2,b.top+b.height/2,10,["#ffd253","#dfe6ee","#d68c54"][place-1]);
    if(window.FXE) FXE.pulse(medal,1.25);
  });
  if(window.FXE){
    const head=$("lbCardBody").querySelector("[data-card-count]");
    if(head) FXE.countTo(head,0,Number(head.dataset.cardCount)||0,750,n=>v.countFmt(n));
  }
}
function closeSpellerCard(silent){
  if(LB_CARD_RANK==null) return;
  LB_CARD_RANK=null;
  $("lbCardSheet").hidden=true;
  clearTimeout(closeSpellerCard._t);   // same as the item drawer: fade, then empty
  closeSpellerCard._t=setTimeout(()=>{ if($("lbCardSheet").hidden) $("lbCardBody").innerHTML=""; },260);
  document.body.classList.remove("lbc-open");
  if(!silent) AudioFX.leaderboardCardClose();
  if(lbCardPrevFocus && lbCardPrevFocus.focus) lbCardPrevFocus.focus();
  lbCardPrevFocus=null;
}
$("lbCardVeil").addEventListener("click",()=>closeSpellerCard());
/* Escape closes the card. Registered in the capture phase and stopped here,
   exactly like the item-detail drawer: the press that dismissed something
   must never also do the next thing on the way out. */
document.addEventListener("keydown",e=>{
  if(e.key!=="Escape" || $("lbCardSheet").hidden) return;
  e.preventDefault(); e.stopPropagation();
  consumeEscape();
  closeSpellerCard();
},true);

socket.on("leaderboard_data", d=>{
  if(lbTab!=="alltime") return; // ignore stale responses after a tab switch
  LB_BOARD={tab:"alltime", rows:d.rows||[], you:d.you||null, total:LB_BOARD.total,
    entrants:d.entrants||0, missing:d.youMissing||null};
  renderLeaderboardBoard();
});
socket.on("daily_leaderboard_data", d=>{
  if(lbTab!=="daily") return;
  LB_BOARD={tab:"daily", rows:d.rows||[], you:d.you||null, total:d.total||7,
    entrants:(d.rows||[]).length, missing:null};
  renderLeaderboardBoard();
});

/* ---- daily challenge (untimed, accuracy-focused, resumable) ---- */
let dailyState=null, dailyCountdownTimer=null;
/* The reset countdown is anchored to the SERVER's clock: daily_data carries
   resetInMs (time to the next daily boundary) and we tick down locally from
   the moment it arrived. One clock — the server's — so the countdown can
   never disagree with when the words actually change. */
function msToNextDailyReset(){
  if(DAILY && DAILY.resetInMs!=null && DAILY._at) return Math.max(0, DAILY.resetInMs-(Date.now()-DAILY._at));
  // fallback (server predates resetInMs): fixed UTC-8 boundary, mirrors lib/rules.js
  const s=Date.now()-8*36e5, d=new Date(s);
  return Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate()+1)-s;
}
function fmtHMS(ms){ const s=Math.max(0,Math.floor(ms/1000)); return `${Math.floor(s/3600)}h ${Math.floor(s%3600/60)}m ${s%60}s`; }
socket.on("daily_data", d=>{ DAILY={...d,_at:Date.now()}; updateDailyDot(); if(!dailyState) renderDailyIntro(); });
/* ---- daily + weekly goals ----
   Rendered inside Reward Drops' own Daily and Weekly tabs, beside the board
   standings for the same period — not on the Daily Challenge screen, which is
   for the challenge and nothing else.

   Progress is computed server-side against a per-period baseline and arrives
   on the rewards payload; this only draws it. A finished goal is never claimed
   here: it has already been minted into the drops queue, so the row says so
   rather than offering a second, competing claim button. */
let GOALS_DATA=null;
function goalRewardText(r){
  const bits=[];
  if(r.gold) bits.push(gold(r.gold));
  for(const [id,n] of Object.entries(r.chests||{}))
    bits.push((n>1?n+" \u00d7 ":"")+(chestInfoOf(id)||{name:id}).name);
  return bits.join(" + ")||"\u2014";
}
/** The goals block for one scope, or "" when there is nothing to show. */
function goalsBlockHtml(scope){
  const g=GOALS_DATA&&GOALS_DATA[scope];
  if(!g||!g.items||!g.items.length) return "";
  const done=g.items.filter(i=>i.complete).length;
  return `<div class="goal-block">
    <h3>\ud83c\udfaf Goals <small>${done}/${g.items.length} done \u00b7 resets in ${fmtCountdown(g.resetInMs)}</small></h3>
    ${g.items.map(i=>`<div class="goal-row${i.complete?" done":""}">
      <div class="goal-top"><span class="goal-label">${i.complete?"\u2705 ":""}${escapeHtml(i.label)}</span>
        <span class="goal-reward">${escapeHtml(goalRewardText(i.reward))}</span></div>
      <div class="goal-bar"><i style="width:${Math.round(i.progress/i.goal*100)}%"></i></div>
      <div class="goal-count">${i.progress} / ${i.goal}</div>
    </div>`).join("")}
    ${done?'<p class="hint">Finished goals are waiting in the Ready tab.</p>':""}
  </div>`;
}
function fmtCountdown(ms){
  const s=Math.max(0,Math.floor((ms||0)/1000));
  const h=Math.floor(s/3600), d=Math.floor(h/24);
  if(d>=1) return d+"d "+(h%24)+"h";
  if(h>=1) return h+"h "+Math.floor((s%3600)/60)+"m";
  return Math.floor(s/60)+"m";
}
function renderDailyIntro(){
  if(!DAILY || dailyState) return; // never repaint the intro over an active run
  $("dailyPlay").style.display="none"; $("dailyResult").style.display="none"; $("dailyIntro").style.display="";
  $("dailyStreak").textContent = DAILY.streak>0 ? `🔥 ${DAILY.streak} day streak` : "🔥 Start a streak today";
  const done=DAILY.completedToday;
  $("dailyStartBtn").style.display=done?"none":"";
  $("dailyStartBtn").textContent = DAILY.inProgress
    ? `▶️ Resume today's challenge (${DAILY.progressCount||0}/7 done)`
    : "▶️ Play today's challenge";
  $("dailyDoneBox").style.display=done?"":"none";
  clearInterval(dailyCountdownTimer);
  // The countdown is now ALWAYS visible (not just after completing) so nobody
  // is surprised by the reset boundary or feels robbed of a streak.
  const hint=$("dailyResetHint");
  const tick=()=>{
    const t="⏳ New words in "+fmtHMS(msToNextDailyReset());
    if(done) $("dailyCountdown").textContent=t;
    if(hint) hint.textContent=done?"":t;
  };
  tick(); dailyCountdownTimer=setInterval(tick,1000);
}
$("dailyStartBtn").addEventListener("click",()=>{
  AudioFX.ensure();
  if(dailyState) return; // run already in progress
  // Gate on whatever actually silences speak(): Sound mute or the word's own
  // Voice Volume — Master Volume no longer affects the spoken word.
  if(MUTED || window.VOICE_VOLUME<=0 || !window.speechSynthesis){ toast("🔊 Turn sound on first — the daily speaks each word aloud!"); return; }
  AudioFX.play("daily_start",{vol:.1,lp:3200});
  window._dailyAwait=true; // the next daily_word is one WE asked for
  socket.emit("daily_start");
});
/* One word at a time, straight from the server. The client never holds the
   full word list anymore (devtools can't read ahead), never reports its own
   timing (the server measures each word itself), and never touches
   window.CURRENT_WORD — the current word lives only in dailyState. */
socket.on("daily_word", ({date,index,total,word,fresh,dots,say})=>{
  // If the player paused (dailyState cleared) and this is a stray in-flight word
  // they didn't just ask for, ignore it — the resume path re-issues it next visit.
  if(!dailyState && !window._dailyAwait) return;
  window._dailyAwait=false;
  clearInterval(dailyCountdownTimer);
  const first = !dailyState; // first word of this visit (fresh run OR resume)
  if(first){
    dailyState={word:null, idx:index, total, dots:(dots||[]).slice(), locked:true, submitAt:0};
    $("dailyIntro").style.display="none"; $("dailyResult").style.display="none"; $("dailyPlay").style.display="";
    showScreen("daily"); updateMusic();
    $("dailyInput").value=""; $("dailyInput").disabled=true; $("dailyGoBtn").disabled=true;
  }
  dailyState.word=word; dailyState.say=say||null; dailyState.idx=index; dailyState.total=total; dailyState.dots=(dots||dailyState.dots).slice();
  if(first && fresh){
    // Fresh run: 3‑2‑1 focus countdown, then the first word
    renderDailyDots();
    let n=3;
    const cd=()=>{
      if(!dailyState) return;
      if(n>0){
        $("dailyWordHint").textContent="Get ready… "+n;
        AudioFX.play("countdown_"+n,{vol:.1,lp:3200});
        n--; setTimeout(cd,800);
      } else startDailyWord();
    };
    cd();
    return;
  }
  if(first){
    // Resuming mid-run — no countdown, just a beat to get oriented.
    renderDailyDots();
    $("dailyWordHint").textContent=`Welcome back — resuming at word ${index+1} of ${total}…`;
    setTimeout(()=>{ if(dailyState) startDailyWord(); },900);
    return;
  }
  // Mid-run: the next word arrived right after our answer. Hold the result
  // flash for its full 700ms beat before speaking the new word.
  const wait=Math.max(0, 700-(Date.now()-(dailyState.submitAt||0)));
  setTimeout(()=>{ if(dailyState) startDailyWord(); }, wait);
});
function renderDailyDots(){
  $("dailyDots").innerHTML=Array.from({length:dailyState.total},(_,i)=>{
    let cls=""; if(i<dailyState.dots.length) cls=dailyState.dots[i]?"good":"bad"; else if(i===dailyState.idx) cls="now";
    return `<i class="${cls}"></i>`;
  }).join("");
}
function startDailyWord(){
  const w=dailyState.word;
  dailyState.locked=false; renderDailyDots();
  // Same helper, same rule: the length only appears if this player asked for
  // it. "Word 2 of 5 · take your time" is the plain line.
  const len = window.WORD_LENGTH_HELPER ? ` · ${w.length} letters` : "";
  $("dailyWordHint").textContent=`Word ${dailyState.idx+1} of ${dailyState.total}${len} · take your time`;
  $("dailyInput").value=""; $("dailyInput").disabled=false; $("dailyGoBtn").disabled=false;
  setTimeout(()=>{ $("dailyInput").focus(); },50);
  speak(w,{say:dailyState.say});
}
function submitDailyWord(){
  if(!dailyState || dailyState.locked) return; // one submission per word — blocks Enter+GO double-fires
  dailyState.locked=true;
  const w=dailyState.word;
  const guess=$("dailyInput").value.trim().toLowerCase();
  // Local grade for the INSTANT flash only — the server grades authoritatively
  // (same word, same compare, so they always agree) and controls all timing.
  const ok=guess===w.toLowerCase();
  dailyState.dots.push(ok);
  const card=$("dailyPlay");
  card.classList.remove("flash-good","flash-bad"); void card.offsetWidth;
  card.classList.add(ok?"flash-good":"flash-bad");
  if(ok){ AudioFX.correct&&AudioFX.correct(1); } else { AudioFX.wrong&&AudioFX.wrong(); }
  $("dailyInput").disabled=true; $("dailyGoBtn").disabled=true;
  dailyState.submitAt=Date.now();
  renderDailyDots();
  // The server grades, banks the time for this word, saves progress, and
  // replies with either the next daily_word or the final daily_result.
  socket.emit("daily_answer",{guess});
  if(dailyState.idx+1>=dailyState.total) $("dailyWordHint").textContent="Checking your run…";
}
$("dailyGoBtn").addEventListener("click",()=>submitDailyWord());
$("dailyInput").addEventListener("keydown",e=>{
  if(e.key!=="Enter") return;
  if(!$("dailyInput").value.trim()){ e.preventDefault(); $("dailyRepeatBtn").click(); return; }
  submitDailyWord();
});
$("dailyRepeatBtn").addEventListener("click",()=>{
  if(!dailyState || !dailyState.word) return;
  // Unlimited re-listens in the daily too — brief debounce so taps don't stack utterances.
  const now=Date.now();
  if($("dailyRepeatBtn")._lastAt && now-$("dailyRepeatBtn")._lastAt<800) return;
  $("dailyRepeatBtn")._lastAt=now;
  AudioFX.play("word_repeat",{vol:.1,lp:3200});
  speak(dailyState.word,{say:dailyState.say});
});
socket.on("daily_result", res=>{
  dailyState=null; window.CURRENT_WORD=null; updateMusic();
  if(res.perfect || res.correct>=4){
    AudioFX.play("daily_complete",{vol:.07,lp:2600});
    if(res.streak>1) AudioFX.play("daily_streak",{vol:.05,when:.7,lp:2400});
  } else AudioFX.play("daily_failed",{vol:.05,lp:2200});
  PROFILE=res.profile; renderHeader(); saveProfileBackup();
  DAILY={...(DAILY||{}), completedToday:true, streak:res.streak};
  /* The result carries the Gauntlet's summary, so the mode below this card
     is unlocked in the same frame the card appears in. renderGauntlet() is
     what takes `hidden` off the host — and because the host was hidden a
     moment ago, that call is also what fires the ignition cinematic. */
  if(res.gauntlet){ GA=res.gauntlet; }
  updateDailyDot();
  $("dailyPlay").style.display="none"; $("dailyIntro").style.display="none";
  const box=$("dailyResult"); box.style.display="";
  // The Daily Chest is granted the instant the run completes — no coming back
  // hours later to "unlock" it, no timer, no slot. It can be opened right here
  // or left in the vault forever.
  const chestsHtml=(res.chests||[]).map(c=>{
    const info=chestInfoOf(c.chest)||{emoji:"🎁",name:"Chest"};
    return `<div class="reward-chest" data-chest="${c.chest}">
      <div class="rc-art">${chestArtHtml(c.chest)}</div>
      <div class="rc-text">
        <div class="rc-name">${escapeHtml(info.name)} earned!</div>
        <div class="rc-sub">${escapeHtml(c.reason)} · saved to your vault</div>
      </div>
      <button class="btn good" data-openchest="${c.chest}">Open it 🎁</button>
    </div>`;
  }).join("");
  const missedChest = !chestsHtml && res.chestMinCorrect
    ? `<div class="reward-chest-note">ℹ️ Spell ${res.chestMinCorrect}+ of ${res.outOf} to earn a Daily Chest — you'll get another shot tomorrow.</div>` : "";
  box.innerHTML=`
    <div class="daily-result-num">${res.perfect?"🌟":"📅"} ${res.correct}/${res.outOf}</div>
    <div class="daily-result-sub">${res.perfect?"PERFECT RUN!":res.correct>=4?"Nice spelling!":"Tomorrow's a new day."}${res.elapsedMs!=null?` · ⚡ ${fmtSolveTime(res.elapsedMs)}`:""}</div>
    ${chestsHtml}${missedChest}
    <div class="reward-lines">
      <div class="reward-line">🪙 Word gold <b id="drCoins">0</b></div>
      ${res.streakCoins?`<div class="reward-line">🔥 Streak bonus (${res.streak} days) <b>+${res.streakCoins} 🪙</b></div>`:""}
      ${res.lp?`<div class="reward-line lp">⭐ Leader Points <b>+${res.lp}</b></div>`:""}
    </div>
    <div class="daily-word-review">${res.results.map(r=>`<div>${r.correct?"✅":"❌"} <b>${escapeHtml(r.word)}</b>${!r.correct&&r.guess?` — you typed “${escapeHtml(r.guess)}”`:""}</div>`).join("")}</div>
    <!-- THE HANDOFF. Finishing the Daily is the exact moment the Gauntlet
         opens, and it is the only moment the player is guaranteed to be
         looking at this screen. Announcing it anywhere else means most
         people never find out the mode exists.

         It is no longer a link to somewhere else: the mode is directly
         below this card now, so the button scrolls to it and fires the
         ignition. Nobody has to go and find it. -->
    <div class="daily-unlock" id="dailyUnlock">
      <div class="du-key">🔓 THE GAUNTLET IS OPEN</div>
      <p class="du-line">Words that keep getting harder. Bank your pot or push it deeper — and every chest on today's ladder is still on the table. Open for the rest of today.</p>
      <button class="btn primary" id="dailyGauntletBtn">🔥 Enter the Gauntlet</button>
    </div>
    <button class="btn primary" id="dailyShareBtn" style="margin-top:12px">📣 Share result</button>
    <button class="btn" id="dailyBackBtn" style="margin-top:8px">Done</button>
    <button class="btn ghosty" id="dailyLbBtn" style="margin-top:8px">🏆 See today's rankings</button>`;
  animateCount($("drCoins"),0,res.coins,900,"+"," 🪙");
  box.querySelectorAll("[data-openchest]").forEach(b=>b.addEventListener("click",()=>openChests(b.dataset.openchest,1)));
  if(res.chests && res.chests.length) burstFX(16,["🎁","✨","⭐"], box);
  if(res.correct>0) burstFX(res.perfect?14:8, res.perfect?["🌟","🎉","⭐","✨"]:["✨","⭐"], box);
  // Wordle-style shareable line. The miss positions are included ON PURPOSE —
  // near-misses provoke "which word got you?" replies, and that conversation
  // is the growth loop. ?ref=daily tags arrivals so growth is measurable.
  $("dailyShareBtn").addEventListener("click",()=>{
    const grid=res.results.map(r=>r.correct?"✅":"💥").join("");
    const dateLabel=new Date().toLocaleDateString(undefined,{month:"short",day:"numeric"});
    const text=`SpellBomb Daily · ${dateLabel} — ${grid} ${res.correct}/${res.outOf}`+
      (res.streak>1?` · 🔥 ${res.streak}-day streak`:"")+
      `\n${location.origin}${location.pathname}?ref=daily`;
    if(navigator.share){ navigator.share({text}).catch(()=>{}); }
    else if(navigator.clipboard){ navigator.clipboard.writeText(text).then(()=>toast("📋 Result copied — paste it to your friends!")); }
    else toast("Copy this: "+text);
  });
  $("dailyBackBtn").addEventListener("click",()=>renderDailyIntro());
  /* The Gauntlet just unlocked. It is a section of THIS page, so there is
     nowhere to navigate to — openGauntlet scrolls to it and fires the
     ignition cinematic, which on the day's first open is the full show. */
  $("dailyGauntletBtn").addEventListener("click",()=>{
    AudioFX.play("ui_click",{vol:.3});
    openGauntlet();
  });
  $("dailyLbBtn").addEventListener("click",()=>{ lbTab="daily"; $("lbTabs").querySelectorAll("button").forEach(x=>x.classList.toggle("on",x.dataset.lb==="daily")); showScreen("leaderboard"); });
  /* The mode appears underneath the result. Deliberately AFTER the result
     card is built and its own celebration has fired: two shows in the same
     frame is one show nobody sees. The ignition rides the reveal (see
     renderGauntlet), so the player finishes reading "THE GAUNTLET IS OPEN"
     and the thing it names arrives. */
  setTimeout(()=>{ if(CURRENT_SCREEN==="daily") renderGauntlet(); }, 1200);
});

/* ================== THE COMEBACK — a gift, never a bill ==================
   Shown once, when a lapsed player returns. There is no timer on it, nothing
   is expiring, and the only button closes it. See lib/comeback.js for the
   full reasoning; the short version is that every standard "we miss you"
   pattern is a punishment wearing a friendly font, and this project's README
   already refuses that trade everywhere else. */
function showComeback(cb){
  if(!cb) return;
  $("cbIco").textContent = cb.days>=21 ? "🎊" : "👋";
  $("cbHead").textContent = cb.head||"Welcome back!";
  $("cbLine").textContent = cb.line||"";
  const info = cb.chestInfo||{};
  $("cbGifts").innerHTML =
    `<div class="cb-gift"><span class="cbg-ico">${escapeHtml(info.icon||"🎁")}</span><b>${escapeHtml(info.name||cb.chest)}</b></div>` +
    `<div class="cb-gift"><span class="cbg-ico">🪙</span><b>${(cb.gold||0).toLocaleString()}</b></div>`;
  const fz=$("cbFreeze");
  if(cb.freeze){
    fz.hidden=false;
    fz.innerHTML = `<span class="cbf-ico">🧊</span><span>${escapeHtml(cb.freeze.line)}</span>`;
  } else fz.hidden=true;
  $("cbFine").textContent = cb.fine||"";
  $("cbVeil").hidden=false; $("cbCard").hidden=false;
  requestAnimationFrame(()=>$("cbCard").classList.add("in"));
  AudioFX.play("rare_unlock",{vol:.35}) || AudioFX.play("ui_success",{vol:.35});
  if(window.FXE && FXE.confetti) FXE.confetti();
  $("cbOk").focus();
}
function closeComeback(){
  $("cbCard").classList.remove("in");
  $("cbVeil").hidden=true; $("cbCard").hidden=true;
  socket.emit("comeback_seen");
}
$("cbOk").addEventListener("click",closeComeback);
$("cbVeil").addEventListener("click",closeComeback);

socket.on("freeze_used", ({streak,profile,daily})=>{
  PROFILE=profile; DAILY=daily;
  renderHeader(); updateDailyDot(); renderDailyIntro();
  AudioFX.play("daily_streak",{vol:.35});
  toast(`🧊 Streak restored — you're back on ${streak} days.`);
});

/* ================== THE GAUNTLET — the solo mode the Daily unlocks ==================
   Every fact on this screen is the server's: depth, pot, lives, heat, the
   clock, and every coin. The client owns the word currently being spoken
   (it has to — it speaks it), the fuse bar, and the show. It never decides
   whether an answer was right, never decides what a run was worth, and never
   sends a score.

   The fuse bar in particular is a RENDERING of the server's allowance, not a
   timer with authority: it is started from the `ms` the server issued with
   the word, and when it reaches zero it does nothing except look empty. The
   server's own timer is what ends the word. Two clocks, one authority — the
   client's exists only so the player can feel the pressure.            */
let GA = null;            // last gauntlet summary from the server
let gaRun = null;         // { word, ms, at, floor, index, locked }
let gaFuseRaf = 0, gaSheetOpen = false;

/* ---- the session's memory of this mode ----
   THE ONE PIECE OF STATE THE CINEMATIC IS BUILT AROUND.

   The first time the Gauntlet appears in a session it gets the full show —
   it has to, because a mode that materialises under a screen you were
   already looking at is otherwise indistinguishable from a card you had not
   scrolled to. Every appearance after that in the same session gets the
   REPRISE instead: a fast beat that hands the screen straight back, and a
   ready card carrying more (the chest ladder, the last-run recap) rather
   than more fireworks.

   That trade is the whole rule. The satisfaction on visit one is the show;
   the satisfaction on visit five is that the screen already knows you and
   gets out of the way. A cinematic that plays in full every time you tap
   back into a section is a toll booth, and by visit three nobody is
   watching it — they are waiting for it.

   It lives in memory only, deliberately: a reload is a new session and a
   new session deserves the show again. */
let gaSessionOpens = 0;   // how many times the mode has been revealed this session
let gaShowing = false;    // a cinematic is on screen right now
let gaLadderPick = null;  // which rung of the chest ladder the player last tapped
let gaArrivalPending = false;  // the mode appeared and owes the player its arrival beat

function gaFmt(n){ return Math.max(0,Math.round(Number(n)||0)).toLocaleString(); }

/* Open the Gauntlet. There is exactly one door and this is it: the mode is
   a section of the Daily, so "opening" it means being on the Daily screen,
   scrolled to it, with the arrival beat playing.

   `force` is the 🎬 button — it asks for the full show regardless of how
   many times the mode has already been opened, because a player who
   explicitly presses "play that again" has asked for the long one. */
function openGauntlet({ force=false, scroll=true }={}){
  if(!GA || !GA.unlocked){
    // The only honest failure: the key has not been turned today.
    toast("📅 Finish today's Daily Challenge to open the Gauntlet.");
    showScreen("daily");
    return;
  }
  if(CURRENT_SCREEN!=="daily") showScreen("daily");
  socket.emit("gauntlet_get");
  gaArrivalPending = false;   // this press IS the arrival — never two of them
  renderGauntlet();
  const host=$("gaHost");
  if(scroll && host) requestAnimationFrame(()=>host.scrollIntoView({behavior:prefersReducedMotion()?"auto":"smooth",block:"start"}));
  gaPlayArrival({ force });
}

/* The arrival beat. Full cinematic on the first reveal of a session (or on
   demand), a reprise after that. Both are progressive enhancements: if
   gauntlet-fx.js is missing, or the player prefers reduced motion, this is
   a no-op and the mode is simply there. */
function gaPlayArrival({ force=false }={}){
  const FX=window.GauntletFX;
  gaSessionOpens++;
  const host=$("gaHost");
  if(host && !prefersReducedMotion()){
    host.classList.remove("arrive"); void host.offsetWidth; host.classList.add("arrive");
  }
  if(!FX) return;
  gaShowing=true;
  const first = force || gaSessionOpens<=1;
  const done=()=>{ gaShowing=false; };
  (first ? FX.ignite({summary:GA}) : FX.reprise({summary:GA})).then(done,done);
}

/* ---- painting the resting states ----
   THE HOST IS HIDDEN UNTIL THE DAILY IS DONE, and this is the only function
   that ever takes `hidden` off it. That single line is the retention design:
   there is no tab, no locked card and no teaser to poke at — the mode does
   not exist on the page until today's Daily has been played. */
function renderGauntlet(){
  const g = GA || {};
  const host = $("gaHost");
  if(!host) return;
  const unlocked = !!g.unlocked, inRun = !!gaRun;
  const wasHidden = host.hidden;
  host.hidden = !unlocked;
  if(!unlocked){
    // Locked means gone, not greyed out. Anything left rendering under a
    // hidden host is a timer behind a screen nobody is looking at (L1).
    abandonGauntletView();
    return;
  }
  // Newly revealed. The beat it owes is fired at the bottom of this
  // function, once the card underneath it has actually been painted.
  if(wasHidden) gaArrivalPending = true;

  /* THREE STATES, AND EXACTLY ONE OF THEM IS EVER VISIBLE.
     The reckoning used to be appended UNDER the ready card, which meant that
     after every run the player had to scroll past the whole rules panel to
     find out what they had just scored. A results screen is not a footnote
     to the menu it came from. */
  /* A LIVE RUN OWNS THE SCREEN.
     The Gauntlet shares a page with the Daily now, and a five-second clock
     cannot share a page with "▶️ Play today's challenge" sitting above it:
     the furniture is noise at best and, on a phone, it pushes the answer box
     below the fold at the exact moment the player needs to be typing into
     it. While a run is live the Daily's own cards are hidden and the banner
     collapses to a strip — see body.ga-in-run in style.css. */
  document.body.classList.toggle("ga-in-run", inRun);
  const showingOver = !inRun && !!$("gaOver").innerHTML;
  $("gaReady").style.display  = (inRun || showingOver) ? "none" : "";
  $("gaRun").style.display    = inRun ? "" : "none";
  $("gaOver").style.display   = showingOver ? "" : "none";

  const best = g.bestDepth||0;
  const rank = g.bestRank || {title:"Unranked", ico:"🎖️"};
  $("gaBestDepth").textContent = best;
  $("gaBestScore").textContent = gaFmt(g.bestScore);
  $("gaRuns").textContent = g.runs||0;
  $("gaRankBadge").querySelector(".ga-rank-ico").textContent = rank.ico||"🎖️";
  $("gaRankBadge").querySelector(".ga-rank-title").textContent = rank.title||"Unranked";
  if(g.pushCarry) $("gaCarryPct").textContent = Math.round((g.pushCarry-1)*100)+"%";

  /* The banner's kicker earns its keep by changing: on the first open it is
     the handoff from the Daily, afterwards it is a status line. */
  const key=$("gaBannerKey");
  if(key) key.textContent = (g.todayRuns>0)
    ? `🔥 ${g.todayRuns} run${g.todayRuns===1?"":"s"} today · open until the reset`
    : "🔓 TODAY'S DAILY OPENED THIS";

  renderGaLadder();
  renderGaLastRun();

  /* The daily gold budget, stated before it bites. A cap a player discovers
     by watching a payout silently shrink is the thing this codebase's
     anti-farm comments are all written against. */
  const left = g.goldLeft==null ? null : g.goldLeft;
  $("gaBudget").innerHTML = left==null ? "" :
    (left>0
      ? `Today's Gauntlet gold: <b>${gaFmt(left)}</b> of ${gaFmt(g.goldCap)} left`
      : `<b>Today's gold is spent.</b> Chests and records still pay — come back tomorrow for more gold.`);

  /* THE ARRIVAL BEAT, AND THE ONE PLACE IT IS NOT ALLOWED TO FIRE.

     The mode appearing is an event and it gets the show — unless the Daily's
     RESULT card is on screen, which is precisely the moment the player is
     reading what they just scored. A full-screen cinematic over that is a
     cinematic nobody watches and a result nobody finishes reading. In that
     one case the reveal is quiet and the "🔥 Enter the Gauntlet" button
     three lines above it is what plays the show — a press, then the payoff,
     which is the right order. */
  if(gaArrivalPending && CURRENT_SCREEN==="daily" && !inRun){
    const resultUp = $("dailyResult") && $("dailyResult").style.display!=="none" && $("dailyResult").innerHTML;
    if(!resultUp){ gaArrivalPending=false; gaPlayArrival(); }
  }
}

/* ---- today's chest ladder ----
   Every rung once a day, and the server has already told us which ones are
   spent. Publishing that BEFORE a run rather than after it is the same
   house rule the gold cap follows: a reward you can see and plan around is
   a rule; one you discover by its silent absence is a betrayal.

   Each rung is a real button. Pressing it says what is in that chest, which
   is how an economy teaches itself without a wiki. */
function renderGaLadder(){
  const wrap=$("gaLadderWrap"), rail=$("gaLadder"); if(!wrap||!rail) return;
  const rungs=(GA&&GA.chestLadder)||[];
  if(!rungs.length){ wrap.hidden=true; return; }
  wrap.hidden=false;
  const open=rungs.filter(r=>!r.got).length;
  $("gaLadderLeft").textContent = open ? `${open} still open today` : "all claimed today";
  // The "next" rung is the cheapest depth rung not yet taken — the one thing
  // a player about to press START actually wants pointed at.
  const next=rungs.find(r=>!r.got && r.depth!=null);
  rail.innerHTML = rungs.map(r=>{
    const info=r.info||{};
    const when = r.depth!=null ? (r.key==="run" ? "any run" : "depth "+r.depth)
               : (r.key==="best" ? "new best" : r.key==="nerve" ? "nerve" : "no misses");
    return `<button type="button" class="gal-rung ${r.kind==="nerve"?"nerve":""} ${r.got?"got":""} ${next&&next.key===r.key?"next":""}"
      role="listitem" data-rung="${escapeHtml(r.key)}"
      aria-label="${escapeHtml((info.name||r.chest)+" — "+r.reason+(r.got?" (already earned today)":""))}">
      <span class="glr-ico">${escapeHtml(r.got?"✅":(info.emoji||info.icon||"🎁"))}</span>
      <span class="glr-when">${escapeHtml(when)}</span>
    </button>`;
  }).join("");
  rail.querySelectorAll("[data-rung]").forEach(b=>b.addEventListener("click",()=>{
    gaLadderPick = b.dataset.rung;
    AudioFX.play("ui_click",{vol:.22});
    paintGaLadderDetail();
  }));
  paintGaLadderDetail();
}
function paintGaLadderDetail(){
  const box=$("gaLadderDetail"); if(!box) return;
  const rungs=(GA&&GA.chestLadder)||[];
  const r = rungs.find(x=>x.key===gaLadderPick) || rungs.find(x=>!x.got) || rungs[0];
  if(!r){ box.textContent=""; return; }
  const info=r.info||{};
  box.innerHTML = `<b>${escapeHtml(info.name||r.chest)}</b> — ${escapeHtml(r.reason)}.` +
    (r.got ? ` <span style="color:var(--good)">Already earned today.</span>` : "") +
    (info.blurb ? `<br>${escapeHtml(info.blurb)}` : "");
}

/* The last run of the session. Only ever present on a repeat visit — this
   is the other half of "more developed instead of more cinematic". */
function renderGaLastRun(){
  const box=$("gaLastRun"); if(!box) return;
  const last=GA&&GA.lastRun;
  if(!last || gaSessionOpens<=1){ box.hidden=true; box.innerHTML=""; return; }
  box.hidden=false;
  box.innerHTML = `<span>Last run:</span> <b>depth ${last.depth}</b>` +
    ` · <b>${gaFmt(last.banked)}</b> banked · <b>🪙 ${gaFmt(last.gold)}</b>` +
    (last.isBest ? ` <span class="glr-best">PERSONAL BEST</span>` : "") +
    (last.rank && last.rank.title ? ` · ${escapeHtml((last.rank.ico||"")+" "+last.rank.title)}` : "");
}

/* The live next-rung readout during a run: the chest you are four words away
   from is a far better reason to keep typing than a number going up. */
function paintGaNextChest(st){
  const box=$("gaNextChest"); if(!box) return;
  const rungs=(GA&&GA.chestLadder)||[];
  const depth=(st&&st.depth)||0;
  const next=rungs.filter(r=>!r.got && r.depth!=null && r.depth>depth).sort((a,b)=>a.depth-b.depth)[0];
  if(!next){ box.hidden=true; box.textContent=""; return; }
  const away=next.depth-depth;
  const info=next.info||{};
  box.hidden=false;
  box.classList.toggle("close", away<=2);
  box.innerHTML = `${escapeHtml(info.emoji||info.icon||"🎁")} <b>${escapeHtml(info.name||next.chest)}</b> in ${away} word${away===1?"":"s"}`;
}

/* ---- the HUD ---- */
function paintGaState(st){
  if(!st) return;
  $("gaDepth").textContent = st.depth;
  $("gaPot").textContent = gaFmt(st.pot);
  $("gaBanked").textContent = gaFmt(st.banked);
  $("gaHeat").textContent = "×"+ (st.heat||1).toFixed(1);
  $("gaHeatCell").classList.toggle("hot", (st.heat||1) >= 2);
  $("gaHeatCell").classList.toggle("max", (st.heat||1) >= (GA&&GA.heatMax||3));
  $("gaPotBox").classList.toggle("fat", (st.pot||0) > 0);
  // Lives as pips rather than a number: three hearts going out one at a time
  // is a thing you feel, "lives: 2" is a thing you read.
  const max = (GA&&GA.lives)||3;
  $("gaLives").innerHTML = Array.from({length:max},(_,i)=>
    `<i class="ga-life${i < st.lives ? "" : " gone"}"></i>`).join("");
  const per = st.floorSize||5;
  $("gaFloorFill").style.transform = `scaleX(${(st.inFloor||0)/per})`;
  $("gaFloorLabel").textContent = `Floor ${st.floor}` +
    (st.floorsPushed ? ` · pushed ×${st.floorsPushed}` : "");
  paintGaNextChest(st);
}

/* ---- the fuse bar: a rendering of the server's allowance ---- */
function gaStartFuse(ms){
  cancelAnimationFrame(gaFuseRaf);
  const el = $("gaFuseFill"), started = performance.now();
  const tick = () => {
    const left = Math.max(0, 1 - (performance.now()-started)/ms);
    el.style.transform = `scaleX(${left})`;
    el.classList.toggle("low", left < .35);
    el.classList.toggle("critical", left < .15);
    if(left > 0) gaFuseRaf = requestAnimationFrame(tick);
  };
  gaFuseRaf = requestAnimationFrame(tick);
}
function gaStopFuse(){ cancelAnimationFrame(gaFuseRaf); gaFuseRaf = 0; }

/* ---- socket wiring ---- */
socket.on("gauntlet_data", d=>{ GA = d; updateGauntletDot();
  if(d.state && d.state.awaitingChoice) return;   // the sheet owns the screen
  if(!gaRun) renderGauntlet();
  // Mid-run the HUD owns the screen, but the ladder behind it is still the
  // server's latest word on what is left to earn today.
  else { renderGaLadder(); }
});

socket.on("gauntlet_begin", ({state,summary})=>{
  GA = summary; gaRun = { locked:false };
  // The Gauntlet lives under the Daily now — a run that starts while the
  // player is looking at something else has to bring the screen with it,
  // and put the answer box where the hands already are.
  if(CURRENT_SCREEN!=="daily") showScreen("daily");
  requestAnimationFrame(()=>$("gaHost")?.scrollIntoView({behavior:prefersReducedMotion()?"auto":"smooth",block:"start"}));
  $("gaOver").innerHTML = ""; $("gaOver").style.display="none";
  renderGauntlet(); paintGaState(state);
  AudioFX.play("game_start",{vol:.3}) || AudioFX.play("countdown_start",{vol:.3});
  /* A live run is a different room from the Daily that opened it, and the
     Gauntlet's own weather and colour have existed in fx.js since the mode
     shipped — they simply had no screen to hang off once it moved in here. */
  if(window.FXE && FXE.mood) FXE.mood("gauntlet");
});

socket.on("gauntlet_word", w=>{
  gaRun = { word:w.word, say:w.say||null, ms:w.ms, at:Date.now(), floor:w.floor, index:w.index, locked:false };
  window.CURRENT_WORD = w.word;
  renderGauntlet(); paintGaState(w.state);
  $("gaWordHint").textContent = "· ".repeat(w.length).trim();
  $("gaFlash").textContent = "";
  $("gaFlash").className = "ga-flash";
  const inp = $("gaInput"); inp.value=""; inp.disabled=false;
  if(!window.IS_MOBILE) inp.focus();
  gaStartFuse(w.ms);
  AudioFX.play("word_incoming",{vol:.16});
  speak(w.word,{say:w.say});
});

socket.on("gauntlet_graded", g=>{
  gaStopFuse();
  paintGaState(g.state);
  const f = $("gaFlash");
  if(g.ok){
    f.className = "ga-flash good";
    f.textContent = `+${gaFmt(g.gain)}` + (g.heat>1 ? `  ×${g.heat.toFixed(1)} heat` : "");
    /* The same escalating ladder the arena uses, for the same reason: a run
       of right answers has to sound like a run. AudioFX.correct() plays the
       sample AND the streak ladder over it. */
    AudioFX.correct((g.state && g.state.chain) || 1);
    if(window.FXE && FXE.sparkBurst) { const r=$("gaPotBox").getBoundingClientRect(); FXE.sparkBurst(r.left+r.width/2, r.top+r.height/2); }
  } else {
    f.className = "ga-flash bad";
    // The word, then what it MEANT. The definition after a miss is free
    // comedy, free education, and the reason to read the screen after you die.
    f.innerHTML = `<b>${escapeHtml(g.word)}</b>` +
      (g.timedOut ? ` <span class="gaf-why">— out of time</span>` : ` <span class="gaf-why">— not quite</span>`) +
      (g.meaning ? `<span class="gaf-mean">${escapeHtml(g.meaning)}</span>` : "");
    AudioFX.play(g.timedOut ? "bomb_explosion" : "word_failed",{vol:.26});
    if(window.FXE && FXE.shake) FXE.shake();
  }
  $("gaInput").value=""; $("gaInput").disabled = true;
  if(g.floorEnd && g.prompt) openGaSheet(g.prompt, g.state);
});

socket.on("gauntlet_choice", ({prompt,state})=>{ gaRun = gaRun||{locked:true}; renderGauntlet(); paintGaState(state); openGaSheet(prompt,state); });

socket.on("gauntlet_chose", res=>{
  closeGaSheet();
  paintGaState(res.state);
  if(res.choice==="push"){
    // The pot growing IS the reward for the press. It has to be seen.
    $("gaPotBox").classList.add("grew");
    setTimeout(()=>$("gaPotBox").classList.remove("grew"),700);
    AudioFX.play("difficulty_up",{vol:.3});
    toast(`🔥 Pushed — pot is now ${gaFmt(res.pot)}`);
  } else {
    AudioFX.play("coin",{vol:.35}) || AudioFX.play("ui_success",{vol:.3});
    toast(`🏦 Banked ${gaFmt(res.banked)} — that's safe.`);
  }
});

socket.on("gauntlet_over", res=>{
  gaStopFuse(); gaRun=null; window.CURRENT_WORD=null;
  if(window.FXE && FXE.mood) FXE.mood("daily");
  GA = res.summary; PROFILE = res.profile;
  renderHeader(); saveProfileBackup(); updateGauntletDot();
  closeGaSheet();
  /* THE HAUL. A run now pays a LADDER of chests rather than a single record
     chest — depth rungs, a nerve rung, a flawless rung — so this is a list,
     each with its own reason, each openable right here. Coming back hours
     later to "unlock" something you already earned is the pattern the Daily
     Chest refuses and this refuses it for the same reason. */
  const won=res.chests||[];
  const chests = won.length ? `<div class="ga-haul">
      <div class="ga-haul-head">🎁 ${won.length} chest${won.length===1?"":"s"} earned</div>
      ${won.map(c=>{
        const info=c.info||chestInfoOf(c.chest)||{};
        return `<div class="ga-chest">
          <span class="gac-ico">${escapeHtml(info.emoji||info.icon||"🎁")}</span>
          <div class="gac-body"><b>${escapeHtml(info.name||c.chest)}</b><span>${escapeHtml(c.reason)}</span></div>
          <button class="btn good gac-open" data-openchest="${escapeHtml(c.chest)}">Open 🎁</button>
        </div>`;
      }).join("")}
    </div>` : "";
  /* What the run MISSED, stated plainly. A ladder whose unclaimed rungs are
     invisible is just a payout that varies for reasons nobody can see — and
     "depth 15 was two words away" is the single most effective retry button
     this screen could carry. */
  const missed=(res.chestLadder||[]).filter(r=>!r.got && r.depth!=null && r.depth>res.depth)
    .sort((a,b)=>a.depth-b.depth).slice(0,1)
    .map(r=>`<p class="ga-missed">${escapeHtml((r.info&&(r.info.emoji||r.info.icon))||"🎁")} <b>${escapeHtml((r.info&&r.info.name)||r.chest)}</b> was ${r.depth-res.depth} word${r.depth-res.depth===1?"":"s"} away — still open today.</p>`).join("");
  const box=$("gaOver"); box.style.display="";
  box.innerHTML = `
    <div class="ga-over-rank ${res.isBest?"best":""}">
      <span class="gao-ico">${escapeHtml(res.rank.ico||"🎖️")}</span>
      <b>${escapeHtml(res.rank.title||"")}</b>
      ${res.isBest?'<span class="gao-best">NEW PERSONAL BEST</span>':""}
    </div>
    <div class="ga-over-depth">Depth <b>${res.depth}</b></div>
    <p class="ga-over-ending">${escapeHtml(res.ending||"")}</p>
    <div class="ga-over-grid">
      <div class="gao-cell"><b>${gaFmt(res.banked)}</b><span>banked</span></div>
      ${res.wipedPot>0?`<div class="gao-cell lost"><b>−${gaFmt(res.wipedPot)}</b><span>pot lost</span></div>`:""}
      <div class="gao-cell gold"><b>🪙 ${gaFmt(res.gold)}</b><span>earned</span></div>
      <div class="gao-cell"><b>${res.correct}/${res.depth}</b><span>correct</span></div>
    </div>
    ${res.capped>0?`<p class="ga-capped">Today's Gauntlet gold cap held back ${gaFmt(res.capped)}. Chests and records still count — more gold tomorrow.</p>`:""}
    ${chests}${missed}
    <div class="ga-over-actions">
      <button class="btn primary" id="gaAgainBtn">🔥 Again</button>
      <button class="btn ghosty" id="gaDoneBtn">Done</button>
    </div>`;
  box.querySelectorAll("[data-openchest]").forEach(b=>b.addEventListener("click",()=>openChests(b.dataset.openchest,1)));
  if(won.length){ AudioFX.play("chest_open",{vol:.3,when:.45}); burstFX(10+won.length*4,["🎁","✨","⭐"], box); }
  /* Repaint AFTER the reckoning has content, not before: renderGauntlet
     decides which of the three states is visible by asking whether this box
     is empty, and asking that a frame too early is how the ready card ends
     up sitting on top of the result the player just earned. */
  renderGauntlet();
  $("gaAgainBtn").addEventListener("click",()=>{ AudioFX.play("ui_click",{vol:.3}); socket.emit("gauntlet_start"); });
  $("gaDoneBtn").addEventListener("click",()=>{ box.innerHTML=""; box.style.display="none"; renderGauntlet(); });
  // The run ended somewhere down a long page; put its reckoning on screen.
  if(CURRENT_SCREEN==="daily") requestAnimationFrame(()=>
    box.scrollIntoView({behavior:prefersReducedMotion()?"auto":"smooth",block:"center"}));
  if(res.isBest){ AudioFX.play("personal_best",{vol:.4}); if(window.FXE&&FXE.confetti) FXE.confetti(); }
  else if(res.retired) AudioFX.play("round_over",{vol:.3});
  else AudioFX.play("lose_sting",{vol:.3});
});

/* ---- the floor decision ----
   A real modal with real focus handling, because it is the only moment in
   SpellBomb where the player is asked to risk something they can already see.
   Escape deliberately does NOT dismiss it: there is no neutral outcome here,
   and quietly picking one of two options for somebody who pressed Escape is
   worse than making them choose. */
function openGaSheet(prompt, state){
  gaSheetOpen = true;
  $("gaSheetFloor").textContent = `FLOOR ${prompt.floor} CLEARED`;
  $("gaSheetPot").textContent = gaFmt(prompt.pot);
  $("gaBankLabel").textContent = prompt.bank.label;
  $("gaBankSub").textContent = prompt.bank.sub;
  $("gaPushSub").textContent = prompt.push.sub;
  $("gaSheetFine").textContent = state && state.lives===1
    ? "One life left. This is the brave one."
    : "";
  $("gaSheetVeil").hidden=false; $("gaSheet").hidden=false;
  document.body.classList.add("ga-choosing");
  requestAnimationFrame(()=>{ $("gaSheet").classList.add("in"); $("gaBankBtn").focus(); });
  AudioFX.play("new_round",{vol:.3});
}
function closeGaSheet(){
  if(!gaSheetOpen) return;
  gaSheetOpen=false;
  $("gaSheet").classList.remove("in");
  $("gaSheetVeil").hidden=true; $("gaSheet").hidden=true;
  document.body.classList.remove("ga-choosing");
}

/* ---- controls ---- */
function gaSubmit(){
  if(!gaRun || !gaRun.word || $("gaInput").disabled) return;
  const v=$("gaInput").value.trim();
  if(!v){ gaRepeat(); return; }
  $("gaInput").disabled = true;
  gaStopFuse();
  socket.emit("gauntlet_answer",{guess:v});
}
/* Say it again. Unlimited, with a short debounce so a panicked double-tap
   does not stack two utterances on top of each other. */
function gaRepeat(){
  if(!gaRun || !gaRun.word) return;
  const btn=$("gaRepeatBtn"), now=Date.now();
  if(btn._lastAt && now-btn._lastAt<800) return;
  btn._lastAt=now;
  AudioFX.play("word_repeat",{vol:.1,lp:3200});
  speak(gaRun.word,{say:gaRun.say});
}
$("gaGoBtn").addEventListener("click",gaSubmit);
/* ENTER ON AN EMPTY BOX IS "SAY IT AGAIN", NOT AN ERROR.

   Under a five-second clock the reflex when you did not catch the word is
   to hit the one key your hands are already on. The old behaviour answered
   that reflex with a toast telling you to type something — which is both
   useless (you would if you could) and expensive (it costs the second you
   spent reading it). Enter on an empty box now re-speaks the word, which is
   what the player was asking for. The Daily has done this for a while; this
   is the same rule reaching the mode that actually has a clock on it.

   Enter with something in the box still submits, unchanged. */
$("gaInput").addEventListener("keydown",e=>{
  if(e.key!=="Enter") return;
  e.preventDefault();
  if(!$("gaInput").value.trim()){ gaRepeat(); return; }
  gaSubmit();
});
$("gaStartBtn").addEventListener("click",()=>{ AudioFX.play("ui_click",{vol:.3}); socket.emit("gauntlet_start"); });
/* "Play that again" — an explicit request always gets the full show, however
   many times the mode has already been opened this session. */
$("gaReplayIntro").addEventListener("click",()=>{ gaPlayArrival({force:true}); });
$("gaBankBtn").addEventListener("click",()=>socket.emit("gauntlet_choose",{choice:"bank"}));
$("gaPushBtn").addEventListener("click",()=>socket.emit("gauntlet_choose",{choice:"push"}));
$("gaRepeatBtn").addEventListener("click",gaRepeat);
$("gaRetireBtn").addEventListener("click",()=>{
  if(!gaRun) return;
  socket.emit("gauntlet_retire");
});

/* The nav dot. The Gauntlet has no menu entry of its own any more, so the
   thing it has to say — "the mode is open and you have not run it today" —
   is said on the DAILY's dot, which is the only door to it.

   Still one dot meaning "there is something here you have not done", never
   a nag and never a count of things you are behind on: it is on when the
   Daily is unplayed, and it stays on when the Daily is done but the mode it
   opened has not been touched. */
function updateGauntletDot(){
  gauntletPending = !!(GA && GA.unlocked && !(GA.todayRuns>0));
  updateDailyDot();
}

/* Leaving mid-run: the run lives on the server and is resumed on the way
   back in, so walking away costs nothing. Only the local rendering is torn
   down — the fuse RAF in particular must not keep running behind another
   screen (design law L1: animation is driven by events, never by a timer
   left over from a screen nobody is looking at). */
function abandonGauntletView(){
  gaStopFuse(); closeGaSheet();
  document.body.classList.remove("ga-in-run");
  // Give the room back to the Daily, whichever way the run ended.
  if(window.FXE && FXE.mood && CURRENT_SCREEN==="daily") FXE.mood("daily");
  /* The ignition cinematic is forty animated nodes over a fixed overlay.
     Walking away mid-show has to tear it down, not leave it playing over
     the shop — the same law that kills the fuse RAF (L1). */
  if(window.GauntletFX && GauntletFX.playing()) GauntletFX.skip();
  gaShowing=false;
  gaRun=null; window.CURRENT_WORD=null;
}

/* ---- post-game rewards ---- */
/* ---- unlock celebration: a distinct beat from the generic rewards card ----
   Diffed from PROFILE.emoteState.unlocked before/after — every unlock
   condition (streaks, wins, beating a bot tier, …) already funnels through
   that one list server-side, so no new tracking is needed here. */
const unlockCelebrationQueue=[];
function queueUnlockCelebrations(newlyUnlocked){
  for(const emote of newlyUnlocked) unlockCelebrationQueue.push(emote);
  showNextUnlockCelebration();
}
let unlockCelebrationShowing=false;
function showNextUnlockCelebration(){
  if(unlockCelebrationShowing || !unlockCelebrationQueue.length) return;
  const emote=unlockCelebrationQueue.shift();
  unlockCelebrationShowing=true;
  $("ucEmoji").textContent=emote.emoji||"🔓";
  $("ucName").textContent=emote.name||"New emote";
  $("unlockCelebration").classList.add("show");
  AudioFX.play("chest_open",{vol:.4})||AudioFX.play("personal_best",{vol:.4});
  burstFX(14,["✨","🎉","⭐"], $("unlockCelebration"));
}
$("ucDismiss")?.addEventListener("click",()=>{
  $("unlockCelebration").classList.remove("show");
  unlockCelebrationShowing=false;
  showNextUnlockCelebration();
});

socket.on("rewards", r=>{
  LAST_REWARDS=r;
  const prevBest=PROFILE?PROFILE.bestStreak:0;
  const prevUnlocked=new Set((PROFILE&&PROFILE.emoteState&&PROFILE.emoteState.unlocked)||[]);
  PROFILE=r.profile;
  const isNewBest=PROFILE.bestStreak>prevBest && prevBest>0;
  if(isNewBest) AudioFX.play("personal_best",{vol:.32,when:1.6});
  const newlyUnlockedIds=((PROFILE.emoteState&&PROFILE.emoteState.unlocked)||[]).filter(id=>!prevUnlocked.has(id));
  const newlyUnlocked=newlyUnlockedIds.map(id=>CATALOG&&CATALOG.emotes&&CATALOG.emotes.find(e=>e.id===id)).filter(Boolean);
  setTimeout(()=>{
    renderHeader();
    const rc=$("rewardsCard"); if(!rc) return;
    const b=r.breakdown;
    // The chest is shown as its OWN beat, next to (never on top of) the normal
    // match result. Opening it is always optional — it is already in the vault,
    // and nothing here blocks the rematch button.
    const ci=r.chestInfo;
    const chestHtml = ci ? `
      <div class="reward-chest" data-chest="${r.chest}">
        <div class="rc-art">${chestArtHtml(r.chest)}</div>
        <div class="rc-text">
          <div class="rc-name">${escapeHtml(ci.name)} earned!</div>
          <div class="rc-sub">${r.multi?`For finishing ${["1st","2nd","3rd"][r.place-1]||"#"+r.place}`:"For beating the bots"} · saved to your vault${ci.guaranteedMinRarity?` · guaranteed ${escapeHtml(ci.guaranteedMinRarity)}-or-better`:""}</div>
        </div>
        <button class="btn good" id="rwOpenChest" data-openchest="${r.chest}">Open it 🎁</button>
      </div>` : "";
    const noteHtml = r.chestNote ? `<div class="reward-chest-note">ℹ️ ${escapeHtml(r.chestNote)}</div>`
      : (r.chestBlocked==="short-match" ? '<div class="reward-chest-note">ℹ️ No chest — that match ended too quickly to count. Play a full one!</div>'
      : r.chestBlocked==="too-few-turns" ? '<div class="reward-chest-note">ℹ️ No chest — too few turns were actually played.</div>'
      : r.chestBlocked==="did-not-play" ? '<div class="reward-chest-note">ℹ️ No chest — you need to take a couple of turns to earn one.</div>' : "");
    rc.innerHTML=`
      <div class="rewards-title">${r.isWin?"🏆 Victory rewards":"🎁 Rewards"}</div>
      ${isNewBest?`<div class="personal-record-banner">🌟 NEW PERSONAL BEST — ${PROFILE.bestStreak} in a row!</div>`:""}
      ${chestHtml}${noteHtml}
      <div class="reward-lines">
        <div class="reward-line">✏️ ${b.correctWords} words spelled <b>+${b.correctCoins} 🪙</b></div>
        <div class="reward-line">🛡️ ${b.roundsSurvived} rounds survived <b>+${b.survivalCoins} 🪙</b></div>
        ${b.winCoins?`<div class="reward-line">👑 Win bonus <b>+${b.winCoins} 🪙</b></div>`:""}
        ${b.placeCoins?`<div class="reward-line">🎯 Placement bonus <b>+${b.placeCoins} 🪙</b></div>`:""}
      </div>
      <div class="rewards-totals">
        <div class="rewards-total"><small>Gold earned</small><b id="rwCoins">0</b></div>
        ${r.multi?`<div class="rewards-total lp"><small>${["🥇","🥈","🥉"][r.place-1]||"#"+r.place} place</small><b id="rwLp">0</b></div>`:`<div class="rewards-total lp"><small>Practice game</small><b id="rwLp">0</b></div>`}
      </div>`;
    rc.style.display="";
    $("rwOpenChest")?.addEventListener("click",()=>openChests(r.chest,1));
    setTimeout(()=>{   // the card has settled: now the money
    if(!rc.isConnected || !$("rwCoins")) return;
    animateCount($("rwCoins"),0,r.coins,1000,"+"," 🪙");
    animateCount($("rwLp"),0,r.lp||0,1000,"+"," ⭐","lp");
    if(r.chest==="ultra"){
      // Beating the Chad Bot is the rarest thing in the game — it gets its own moment.
      AudioFX.play("rare_unlock",{vol:.5,when:.3});
      burstFX(34,["🌀","👑","💥","⭐","🔥"], rc);
    }
    if(r.isWin) burstFX(12,["🏆","⭐","🪙","🎉"], rc);
    if(isNewBest) burstFX(16,["🌟","🔥","✨"], rc);
    if(newlyUnlocked.length) setTimeout(()=>queueUnlockCelebrations(newlyUnlocked),1800);
    }, 600);
  }, 740);   // in place before the results screen opens at 800, or it shoves the standings down
});

/* ---- reactions: quick responses + animated emotes ----
   A party-game reaction layer, not a chat app: there is no text input
   anywhere in this module — every tap sends only a catalog ID, and the
   server echoes back catalog-resolved content. Bubbles anchor to player
   cards, play once, auto-clear, and never intercept pointer events. */
const EMOTE_COOLDOWN_MS = 1500;
let emoteCooldownUntil = 0;

function usableEmotes(){
  if(!CATALOG || !CATALOG.emotes) return [];
  const eq = equippedEmoteIds();
  return eq.map(id => CATALOG.emotes.find(it => it.id === id)).filter(Boolean); // loadout order preserved
}
function emoteFxClass(effect){
  // Small shared vocabulary only — no per-emote bespoke animation, no assets.
  return ["pop","bounce","sparkle"].includes(effect) ? "em-fx-"+effect : "em-fx-pop";
}
function buildEmoteTray(){
  const tray=$("emoteTray"); if(!tray) return;
  const quicks=(QUICKS||[]).map(q=>
    `<button class="emote-chip" role="menuitem" data-emote="${q.id}">${q.emoji} ${escapeHtml(q.text)}</button>`).join("");
  const ems=usableEmotes().map(it=>
    `<button class="emote-big" role="menuitem" data-emote="${it.id}" title="${escapeHtml(it.name)}">${it.emoji}</button>`).join("");
  tray.innerHTML=`
    <div class="emote-row emote-quicks">${quicks}</div>
    <div class="emote-row emote-anims">${ems}<button class="emote-big emote-more" role="menuitem" data-shop="1" title="Unlock more in the shop">➕</button></div>`;
  tray.querySelectorAll("[data-emote]").forEach(b=>b.addEventListener("click",()=>sendEmote(b.dataset.emote)));
  tray.querySelector("[data-shop]")?.addEventListener("click",()=>{ closeEmoteTray(); showScreen("shop"); shopTab="emotes"; $("shopTabs").querySelectorAll("button").forEach(x=>x.classList.toggle("on",x.dataset.tab==="emotes")); renderShop(); });
}
function openEmoteTray(){
  buildEmoteTray();
  $("emoteTray").classList.add("open");
  $("emoteBtn").setAttribute("aria-expanded","true");
}
function closeEmoteTray(){
  $("emoteTray")?.classList.remove("open");
  $("emoteBtn")?.setAttribute("aria-expanded","false");
}
$("emoteBtn")?.addEventListener("click",e=>{
  e.stopPropagation(); AudioFX.ensure(); AudioFX.play("ui_click",{vol:.18});
  const open=$("emoteTray").classList.contains("open");
  open ? closeEmoteTray() : openEmoteTray();
});
document.addEventListener("click",e=>{ if(!e.target.closest("#emoteTray") && !e.target.closest("#emoteBtn")) closeEmoteTray(); });
document.addEventListener("keydown",e=>{ if(e.key==="Escape") closeEmoteTray(); });

function sendEmote(id){
  const now=Date.now();
  if(now<emoteCooldownUntil) return; // client-side mirror of the server rate limit
  emoteCooldownUntil=now+EMOTE_COOLDOWN_MS;
  socket.emit("send_emote",{id});
  closeEmoteTray();
  const btn=$("emoteBtn");
  if(btn){ btn.disabled=true; btn.classList.add("cooling");
    setTimeout(()=>{ btn.disabled=false; btn.classList.remove("cooling"); }, EMOTE_COOLDOWN_MS); }
}
socket.on("emote_denied",({reason}={})=>{
  if(reason==="locked") toast("That emote is locked — unlock it in the shop! 😊");
  // cooldown denials stay silent: the button's cooling state already says it
});
socket.on("emote",({playerId,name,kind,text,emoji,effect})=>{
  const card=$("pc-"+playerId);
  if(!card){ feed(`${escapeHtml(name)}: ${kind==="quick"?escapeHtml(text):emoji}`,"ghost"); return; } // lobby / no card fallback
  card.querySelector(".emote-pop")?.remove(); // one live reaction per player — newest wins
  const el=document.createElement("div");
  if(kind==="quick"){
    el.className="emote-pop emote-quickbubble";
    el.textContent=`${emoji} ${text}`; // textContent — nothing renders as HTML
  } else {
    el.className="emote-pop emote-animwrap "+emoteFxClass(effect);
    el.textContent=emoji; // plain emoji, no wrapper span needed — the effect is one small CSS animation
  }
  card.appendChild(el);
  AudioFX.play("ui_pop",{vol:.14})||AudioFX.play("ui_click",{vol:.12});
  setTimeout(()=>{ el.classList.add("fade"); setTimeout(()=>el.remove(),220); }, kind==="quick"?2000:1700);
});

/* ---- the update log, at the bottom of About -------------------------------
   The words live in public/js/patch-notes.js and the drawings in
   public/js/patch-art.js — this only arranges them. Timestamps are stored in
   UTC and printed in the READER'S timezone, because "17:45" means nothing
   without knowing whose 17:45 it was.

   The shape matters as much as the content here: a page that opens with every
   update ever made, each with a picture, is a page nobody scrolls. So the
   newest one is open and illustrated, and everything older is a single row —
   version, title, date — that opens on a tap. One update's worth of reading
   on arrival, and the whole history one tap away. */
function patchWhen(iso){
  const d=new Date(iso);
  if(isNaN(d)) return String(iso||"");
  try{ return d.toLocaleString(undefined,{dateStyle:"long",timeStyle:"short"}); }
  catch(e){ return d.toUTCString(); }
}
/* The drawing is inserted as trusted SVG from our own bundle — never from a
   note's own fields, which stay escaped like every other string here. */
function patchArtHtml(version){
  try{ return window.SBPatchArt ? `<div class="patch-art">${SBPatchArt.artFor(version)}</div>` : ""; }
  catch(e){ return ""; }
}
function patchBodyHtml(n){
  return (n.intro?`<p class="patch-intro">${escapeHtml(n.intro)}</p>`:"")+
    `<div class="patch-notes">${(n.notes||[]).map(item=>`
      <div class="patch-note"><span class="pn-ico" aria-hidden="true">${escapeHtml(item.ico||"•")}</span>
        <span>${item.head?`<b>${escapeHtml(item.head)}</b> `:""}${escapeHtml(item.text||"")}</span></div>`).join("")}
    </div>`;
}
/* The update log is the largest text in the game and one page reads it, so
   index.html names both files without running them (type="text/plain") and they
   are fetched when About opens, or quietly once the page has settled. The
   quiet fetch is not optional: the "connection lost" drawing is in there too,
   and that one cannot be downloaded at the moment it is needed. */
let patchFiles=null;
function loadPatchFiles(){
  return patchFiles || (patchFiles=Promise.all([...document.querySelectorAll("script[data-later]")].map(tag=>new Promise(done=>{
    const s=document.createElement("script");
    s.src=tag.getAttribute("src"); s.onload=()=>done(true); s.onerror=()=>done(false);
    document.head.appendChild(s);
  }))).then(oks=>{
    if(!oks.every(Boolean)) patchFiles=null;   // offline just now: the next visit tries again
    try{ if(window.SBPatchArt && $("reconnectArt")) $("reconnectArt").innerHTML=SBPatchArt.errorArt("unplugged"); }catch(e){}
    return oks.every(Boolean);
  }));
}
addEventListener("load",()=>setTimeout(()=>(window.requestIdleCallback||(f=>f()))(()=>loadPatchFiles()),4000),{once:true});
function renderPatchNotes(){
  const box=$("patchList"); if(!box) return;
  if(!window.SBPatchNotes || !window.SBPatchArt){
    loadPatchFiles().then(ok=>{
      if(CURRENT_SCREEN!=="about") return;
      if(ok) renderPatchNotes();
      else box.innerHTML='<div class="empty-note">The patch notes didn\'t load. Open this page again to retry.</div>';
    });
    return;
  }
  const notes=(window.SBPatchNotes && SBPatchNotes.NOTES)||[];
  if(!notes.length){ box.innerHTML='<div class="empty-note">No patch notes yet — check back after the next update.</div>'; return; }
  box.innerHTML=notes.map((n,i)=>{
    const when=`<time class="patch-when" datetime="${escapeHtml(n.at||"")}">${escapeHtml(patchWhen(n.at))}</time>`;
    const ver=n.version?`<span class="patch-ver">v${escapeHtml(n.version)}</span>`:"";
    if(i===0) return `
      <article class="patch latest">
        ${patchArtHtml(n.version)}
        <div class="patch-head">${ver}<h3>${escapeHtml(n.title||"Update")}</h3><span class="patch-tag">Latest</span></div>
        ${when}
        ${patchBodyHtml(n)}
      </article>`;
    // Older updates: a row until you want more than a row. The drawing is in
    // the markup but costs nothing until <details> opens — it's inline SVG,
    // not a request.
    return `
      <details class="patch old">
        <summary><span class="ps-row">${ver}<span class="ps-title">${escapeHtml(n.title||"Update")}</span></span>${when}</summary>
        <div class="patch-old-body">${patchArtHtml(n.version)}${patchBodyHtml(n)}</div>
      </details>`;
  }).join("");
}

/* ---- words page ---- */
let wordsLoaded=false;
function loadWords(){
  if(wordsLoaded) return;
  fetch("/api/words").then(r=>r.json()).then(({tiers,categories})=>{
    wordsLoaded=true;
    const catNames={normal:"📗 Normal",meme:"😂 Meme / Internet",school:"🏫 School",medical:"🩺 Medical",animals:"🐾 Animals & Nature",food:"🍔 Food",tech:"💻 Tech",gaming:"🕹️ Gaming",names:"🧑 Names",overwatch:"🎮 Overwatch"};
    $("wordsList").innerHTML=Object.entries(categories).map(([cat,tiersArr])=>`
      <div class="word-cat"><h2>${catNames[cat]||cat}</h2>${
        tiersArr.map((list,i)=>!list.length?"":`<div class="word-tier"><h3>${tiers[i]||("Tier "+(i+1))} · ${list.length} words</h3>
          <div class="word-chips">${list.map(w=>`<span class="word-chip">${escapeHtml(w)}</span>`).join("")}</div></div>`).join("")
      }</div>`).join("");
  }).catch(()=>{ $("wordsList").innerHTML='<div class="empty-note">Couldn\'t load words — is the server running?</div>'; });
}

/* ---- settings: the word voice ----
   The browser hands back whatever voices the device has installed, which is
   why this list is built at runtime and rebuilt when it changes: Chrome
   returns an EMPTY array on first call and fires voiceschanged a moment
   later, and installing an OS language pack can add voices while the game is
   open. Voices are grouped by language with the device's own language first,
   because a list of sixty flat entries is not a choice, it is a wall. */
function langLabel(code){
  const base=String(code||"").replace("_","-");
  if(!base) return "Other";
  try{ return new Intl.DisplayNames([navigator.language||"en"],{type:"language"}).of(base)||base; }
  catch(e){ return base; }
}
function renderVoiceHint(){
  const el=$("voiceHint"); if(!el) return;
  const voices=allVoices();
  if(!voices.length){ el.textContent="No voices reported by this browser yet. Try the test button, or reload if the words stay silent."; return; }
  if(window.VOICE_URI && !chosenVoice()){
    el.textContent="The voice you picked isn't available right now, so SpellBomb is reading with the automatic one. Your pick is kept in case it comes back.";
    return;
  }
  const v=voiceForWord();
  if(window.VOICE_URI){ el.textContent="Words are read by "+(v?v.name:"your pick")+"."; return; }
  // Automatic is not a shrug — it aims at one specific voice (see pickEnglishVoice).
  // Say which one it landed on, so a player who hears something odd knows whether
  // the house voice is missing on this device rather than guessing.
  el.textContent = houseEnglishVoice()
    ? "Automatic is using "+v.name+", the voice SpellBomb is tuned for."
    : "Automatic wants "+HOUSE_VOICE_NAMES[0]+" (Chrome has it) — this browser doesn't, so it's reading with "+(v?v.name:"the device default")+".";
}
function renderVoiceOptions(){
  const sel=$("setVoice"); if(!sel) return;
  const voices=allVoices();
  // Rebuilding an unchanged list would fight anyone mid-scroll in the dropdown.
  const sig=voices.map(v=>v.voiceURI).join("|");
  if(sel.dataset.sig===sig){ renderVoiceHint(); return; }
  sel.dataset.sig=sig;
  const groups=new Map();
  for(const v of voices){
    const key=(v.lang||"").split(/[-_]/)[0].toLowerCase()||"other";
    if(!groups.has(key)) groups.set(key,[]);
    groups.get(key).push(v);
  }
  const mine=(navigator.language||"en").split("-")[0].toLowerCase();
  const rank=k=>k===mine?0:k==="en"?1:2;
  const order=[...groups.keys()].sort((a,b)=>rank(a)-rank(b)||langLabel(a).localeCompare(langLabel(b)));
  const house=houseEnglishVoice();
  sel.innerHTML='<option value="">'+(house?"Automatic ("+escapeHtml(house.name)+")":"Automatic (device default)")+"</option>"+order.map(key=>
    '<optgroup label="'+escapeHtml(langLabel(key))+'">'+groups.get(key)
      .slice().sort((a,b)=>a.name.localeCompare(b.name))
      .map(v=>'<option value="'+escapeHtml(v.voiceURI)+'">'+escapeHtml(v.name)+(v.lang?" ("+escapeHtml(v.lang)+")":"")+"</option>").join("")
    +"</optgroup>").join("");
  // A stored pick this device can't offer shows as Automatic — but it is NOT
  // forgotten, so reinstalling the voice brings the player's choice back.
  sel.value = chosenVoice() ? window.VOICE_URI : "";
  renderVoiceHint();
}
function initVoicePicker(){
  const sel=$("setVoice"); if(!sel) return;
  if(!window.speechSynthesis){
    sel.disabled=true;
    if($("voiceHint")) $("voiceHint").textContent="This browser can't speak words, so there's no voice to choose. You'll see word lengths only.";
    return;
  }
  renderVoiceOptions();
  sel.addEventListener("change",()=>{
    window.VOICE_URI=sel.value;
    if(sel.value) localStorage.setItem("spellbomb_voice_uri",sel.value);
    else localStorage.removeItem("spellbomb_voice_uri");
    AudioFX.play("ui_click",{vol:.3});
    unlockAudio();          // picking a voice IS a user gesture — arm speech on it
    renderVoiceHint();
    speak("spelling",{sample:true});      // hear the pick immediately, in the real speak() path
  });
}

/* ---- settings ---- */
(function initSettings(){
  const vol=$("setVolume"); vol.value=String(MASTER_VOLUME);
  vol.addEventListener("input",()=>{ const v=parseFloat(vol.value); if($("volumeSlider")){ $("volumeSlider").value=vol.value; $("volumeSlider").dispatchEvent(new Event("input")); } else { window.MASTER_VOLUME=v; } });
  vol.addEventListener("change",()=>vol.dispatchEvent(new Event("input"))); // touch: change-only slides still apply
  const voiceSlider=$("setVoiceVol"); voiceSlider.value=String(window.VOICE_VOLUME);
  const applyVoiceVol=()=>{ window.VOICE_VOLUME=SBAudioCore.resolveVoiceVol(voiceSlider.value); localStorage.setItem("spellbomb_voice_vol",String(window.VOICE_VOLUME)); };
  voiceSlider.addEventListener("input",applyVoiceVol);
  // Touch: some mobile drags fire only "change" — apply the value there too,
  // then speak a sample so the player can actually hear the level they picked.
  voiceSlider.addEventListener("change",()=>{ applyVoiceVol(); speak("spelling",{sample:true}); });
  function segInit(id, current, onPick){
    const seg=$(id);
    seg.querySelectorAll("button").forEach(b=>{
      b.classList.toggle("on", b.dataset.v===current);
      b.addEventListener("click",()=>{ seg.querySelectorAll("button").forEach(x=>x.classList.toggle("on",x===b)); onPick(b.dataset.v); });
    });
  }
  segInit("setMute", (typeof MUTED!=="undefined"&&MUTED)?"off":"on", v=>{ const want=(v==="off"); if(typeof MUTED!=="undefined" && MUTED!==want && $("muteBtn")) $("muteBtn").click(); });
  segInit("setRate", String(window.VOICE_RATE), v=>{ window.VOICE_RATE=parseFloat(v); localStorage.setItem("spellbomb_rate",v); speak("spelling",{sample:true}); });
  initVoicePicker();
  segInit("setMusic", Music.isOn()?"on":"off", v=>{ AudioFX.play(v==="on"?"ui_toggle_on":"ui_toggle_off",{vol:.5}); Music.setOn(v==="on"); });
  const mvSlider=$("setMusicVol"); mvSlider.value=String(Music.vol());
  mvSlider.addEventListener("input",()=>Music.setVol(mvSlider.value));
  mvSlider.addEventListener("change",()=>Music.setVol(mvSlider.value)); // touch: change-only slides still apply
  // Bomb ticks: persistent, default On, follows Master Volume + Sound mute,
  // fully independent of the Music setting.
  if($("setTicks")) segInit("setTicks", TickEngine.isOn()?"on":"off", v=>{ AudioFX.play(v==="on"?"ui_toggle_on":"ui_toggle_off",{vol:.5}); TickEngine.setOn(v==="on"); });
  segInit("setDyslexic", window.DYSLEXIC_FONT?"on":"off", v=>{
    window.DYSLEXIC_FONT=(v==="on"); localStorage.setItem("spellbomb_dyslexic",v);
    document.body.classList.toggle("dyslexic", window.DYSLEXIC_FONT);
  });
  segInit("setShake", window.SHAKE_ON?"on":"off", v=>{ window.SHAKE_ON=(v==="on"); localStorage.setItem("spellbomb_shake",v); });
  // Word Length Helper: the letter count and the letter slots, off by default.
  // Repainted immediately rather than at the next word, so a player who flips
  // it mid-round sees the answer strip appear or vanish while they watch —
  // both renderers read the flag, so calling them is the whole update.
  segInit("setWordHelper", window.WORD_LENGTH_HELPER?"on":"off", v=>{
    AudioFX.play(v==="on"?"ui_toggle_on":"ui_toggle_off",{vol:.5});
    window.WORD_LENGTH_HELPER=(v==="on"); localStorage.setItem("spellbomb_word_length_helper",v);
    renderWordHint();   // repaints the hint line AND, through it, the slots
  });
  // The toggle reflects the player's SAVED preference, not whether the fog is
  // actually running right now (FXE.backdropOn() is the latter — it's also
  // false while reduced-motion is pausing an "on" preference, which would
  // wrongly paint the toggle as "Off" even though the player never turned it
  // off). getStatus().saved is the raw stored value; the status text below
  // the toggle is what explains WHY it might not be visibly running.
  segInit("setFancyBg", (window.FXE&&FXE.getStatus().saved)?"on":"off", v=>{
    AudioFX.play(v==="on"?"ui_toggle_on":"ui_toggle_off",{vol:.5});
    if(window.FXE) FXE.setBackdrop(v==="on");
    renderLivingBgStatus();
  });
  $("bgRetryBtn")?.addEventListener("click", async ()=>{
    const btn=$("bgRetryBtn"); if(!window.FXE || btn.disabled) return;
    btn.disabled=true; AudioFX.play("ui_click",{vol:.3});
    await FXE.retryBackdrop();
    renderLivingBgStatus();
    btn.disabled=false;
  });
  $("bgHowtoToggle")?.addEventListener("click", ()=>{
    const body=$("bgHowtoBody"), btn=$("bgHowtoToggle"); if(!body||!btn) return;
    const opening=body.hidden;
    body.hidden=!opening;
    btn.setAttribute("aria-expanded", opening?"true":"false");
    btn.textContent = opening ? "How to fix ▴" : "How to fix ▾";
  });
})();

/* ---- living-background status (Settings) ----
   The on/off toggle alone can't explain why the fog isn't visible even
   though it's set to "On" — the most common real cause is the browser or
   Windows reporting a reduced-motion preference, which SpellBomb always
   honors and never overrides. This reads FXE's actual runtime state (not
   just the saved toggle) and shows the right explanation for each case. */
let unsubBgStatus=null;
function renderLivingBgStatus(){
  const box=$("bgStatusText"); if(!box || !window.FXE) return;
  const s=FXE.getStatus();
  let text, showRetry=false, showHowto=false;
  if(!s.saved){
    text="Living background is turned off.";
  } else if(s.reducedMotion){
    text="Living background is paused because Reduce Motion is enabled in your browser or Windows settings.";
    showHowto=true;
  } else if(!s.attempted){
    text="Starting living background…";
  } else if(s.live){
    text="Animated fog is running behind the game. This may use additional graphics power.";
  } else {
    text="The living background could not load. Reload the page, retry, or check whether browser graphics acceleration is enabled.";
    showRetry=true;
  }
  box.textContent=text;
  const retryBtn=$("bgRetryBtn"); if(retryBtn) retryBtn.style.display = showRetry ? "" : "none";
  const howto=$("bgHowto"); if(howto) howto.style.display = showHowto ? "" : "none";
}

/* ================= MOBILE RUNTIME ================= */
/* --- always-live answer bar --- */
let typingOpen=false;
function myAliveInRoom(){ return !!(ROOM && ROOM.players && ROOM.players.some(p=>p.id===ME && p.alive)); }
function updateAnswerUI(){
  const inp=$("answerInput"), btn=$("submitBtn"); if(!inp||!btn) return;
  const dead = ROOM && ROOM.running && !myAliveInRoom() && !IS_SPECTATOR;
  const can = typingOpen && (myTurn || isEveryoneTurn) && !IS_SPECTATOR && !dead;
  inp.placeholder = IS_SPECTATOR ? "spectating — watch the chaos" : dead ? "you're a ghost 👻" : can ? "type the word…" : "wait for your turn…";
  btn.classList.toggle("armed", can);
  // Keep the field mounted+focusable (so the phone keyboard never closes between
  // turns) but REJECT keystrokes when it isn't this player's turn. readonly leaves
  // focus intact yet blocks typing — unlike disabled, which drops the keyboard.
  const lock = !!IS_SPECTATOR || !!dead;
  inp.disabled = lock; btn.disabled = lock;
  inp.readOnly = !lock && !can;      // not my turn → visible + focused, but not typeable
  if(!can && !lock && inp.value){ inp.value=""; }   // clear any stray text the moment the turn ends
  inp.classList.toggle("waiting", !can && !lock);
  // The big letter tiles above the box are a mirror of this input's state, so
  // they are repainted from the one place that state changes.
  renderAnswerEcho();
  // A held remote preview outlives whatever was holding it back — an emptied
  // box, a closed turn — so release it here rather than stranding it forever.
  flushHeldPreview();
}
function focusAnswer(){
  const inp=$("answerInput"); if(!inp||inp.disabled) return;
  // preventScroll stops the browser's own jump-to-field; the kb-open fixed frame
  // keeps the input visible above the keyboard, so we deliberately do NOT scrollIntoView
  // (centering the field is exactly what used to shove the bomb off the top on iOS).
  try{ inp.focus({preventScroll:true}); }catch(e){ try{ inp.focus(); }catch(_){} }
  setTimeout(()=>{
    if(document.activeElement!==inp && myTurn){ inp.placeholder="👆 tap here to type!"; }
  },90);
}

/* --- audio + voice unlock gate (mobile browsers require one gesture) --- */
let AUDIO_UNLOCKED=false;
function unlockAudio(){
  AudioFX.ensure(); AUDIO_UNLOCKED=true;
  if(window.WordVoice) WordVoice.unlock();   // the studio voice's <audio> needs the same tap
  Music.unlock();   // same gesture also satisfies HTMLAudio autoplay rules
  try{
    if(window.speechSynthesis){
      // A silent utterance inside the gesture unlocks TTS for the whole session on iOS.
      const u=new SpeechSynthesisUtterance(" "); u.volume=0; speechSynthesis.speak(u);
      speechSynthesis.getVoices();
    }
  }catch(e){}
  $("soundGate").classList.remove("show");
}
$("soundGateBtn").addEventListener("click",()=>{ unlockAudio(); AudioFX.play("ui_success",{vol:.5}); speakVoiceSample(); });
$("soundGateSkip").addEventListener("click",()=>{
  AUDIO_UNLOCKED=true; $("soundGate").classList.remove("show"); showTtsWarn();
});
function maybeShowSoundGate(){
  if(CURRENT_SCREEN==="game" && !AUDIO_UNLOCKED && !MUTED && !IS_SPECTATOR) $("soundGate").classList.add("show");
}

/* ---- voice test: an obvious, low-stakes way to confirm the word voice
   actually works BEFORE it matters in a real game — reuses the exact same
   speak() path a live turn uses, not a separate audio system. Fired both
   from the sound-unlock gate (first real contact with the game) and from
   a standing Settings button (re-testable any time volume/device changes). */
const VOICE_TEST_WORDS=["banana","rhythm","spellbomb","kaleidoscope","umbrella"];
function speakVoiceSample(){
  const studio = window.WordVoice && WordVoice.enabled() && WordVoice.voices.length;
  if(!studio && !window.speechSynthesis){ toast("This browser can't speak words — you'll see word lengths only."); return false; }
  speak(rand(VOICE_TEST_WORDS),{sample:true});
  return true;
}
$("testVoiceBtn")?.addEventListener("click",()=>{
  unlockAudio();
  if(!speakVoiceSample()) return;
  toast("🔊 Testing the word voice…");
  clearTimeout($("testVoiceBtn")._watch);
  $("testVoiceBtn")._watch=setTimeout(()=>{
    try{ if(TTS_OK!==true && !(window.speechSynthesis && speechSynthesis.speaking)) toast("Didn't hear it? Check your silent switch, device volume, and that Sound is On above."); }catch(e){}
  },1900);
});

/* ---- Reading voice: the studio voices, or the device's own ---- */
function renderStudioVoicePicker(){
  const seg=$("setStudioVoice"); if(!seg || !window.WordVoice) return;
  const voices=WordVoice.voices;
  const row=seg.closest(".setting");
  if(!voices.length){ if(row) row.style.display="none"; if($("deviceVoiceRow")) $("deviceVoiceRow").style.display=""; return; }
  if(row) row.style.display="";
  const cur=WordVoice.choice();
  const opts=voices.map((v,i)=>({id:v.id,label:v.name+(i===0?" ★":""),blurb:v.blurb})).concat([{id:"device",label:"Device",blurb:"Your browser's built-in voice. Pick which one below."}]);
  seg.innerHTML=opts.map(o=>'<button type="button" role="radio" data-v="'+escapeHtml(o.id)+'" aria-checked="'+(o.id===cur)+'" class="'+(o.id===cur?"on":"")+'">'+escapeHtml(o.label)+'</button>').join("");
  const pick=opts.find(o=>o.id===cur)||opts[0];
  if($("studioVoiceHint")) $("studioVoiceHint").textContent=pick.blurb+(pick.id==="device"?"":" Everyone Spells always uses a studio voice, so nobody can peek at the answer.");
  if($("deviceVoiceRow")) $("deviceVoiceRow").style.display = cur==="device" ? "" : "none";
  if($("voiceHint")) $("voiceHint").style.display = cur==="device" ? "" : "none";
  seg.querySelectorAll("button").forEach(b=>b.addEventListener("click",()=>{
    WordVoice.setChoice(b.dataset.v);
    AudioFX.play("ui_click",{vol:.3});
    unlockAudio();
    renderStudioVoicePicker();
    speak("spelling",{sample:true});
  }));
}
if(window.WordVoice) WordVoice.load().then(renderStudioVoicePicker);

$("deleteDataBtn")?.addEventListener("click",deleteMyData);

/* =====================================================================
   REWARD DROPS — the trophy room.

   Five tabs over ONE server payload: Ready, Daily, Weekly, Achievements,
   History.

   THE CLIENT COMPUTES NOTHING. Ranks, tiers, eligibility, gold, chests,
   progress bars and countdown start values all arrive from the server. The
   only thing this module ever sends is a grant id, and the only thing it does
   with a reply is re-render from it. There is no optimistic state and no local
   reward arithmetic, which is what makes a double-claim or a stale card
   impossible rather than merely unlikely.

   WHY IT IS NEVER EMPTY. The old screen had one job — list claimable drops —
   so a player with nothing waiting got a single grey panel reading "Nothing
   waiting", with no way to tell that the rank they could see on the
   Leaderboard belonged to a different board. The rail at the top now always
   shows all three ranks side by side, every tab has content of its own, and
   when nothing is claimable the Ready tab shows what is closest instead.

   MOTION IS OPTIONAL, ALWAYS. Pointer tilt, sheen, count-ups, particles and
   the staged reveal are all gated behind (hover:hover) plus
   (prefers-reduced-motion: no-preference). Under reduced motion the same
   markup renders as flat, instant cards with no rAF loop and no listeners
   attached at all — not a degraded version, just a still one.
   ===================================================================== */
const Drops = (() => {
  let data = null;                 // the whole server payload; null until it lands
  let claiming = false;            // one request in flight, ever
  let tab = "ready";
  let tickTimer = null;
  let achFilter = "all";
  const el = id => $(id);
  const reduced = () => window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const canMotion = () => window.matchMedia
    && matchMedia("(hover: hover) and (pointer: fine)").matches && !reduced();

  /* ---- pointer reactivity: one rAF for every live card ---- */
  const magnets = new Set();
  let rafId = null;
  function loop() {
    rafId = null;
    let moving = false;
    for (const m of magnets) {
      if (!m.el.isConnected) { magnets.delete(m); continue; }
      // Eased toward the target rather than sprung — a spring that overshoots
      // into a wobble reads as cheap; this reads as weight.
      m.cx += (m.tx - m.cx) * 0.18; m.cy += (m.ty - m.cy) * 0.18; m.cs += (m.ts - m.cs) * 0.18;
      const settled = Math.abs(m.tx - m.cx) < 0.001 && Math.abs(m.ty - m.cy) < 0.001 && Math.abs(m.ts - m.cs) < 0.001;
      if (!settled) moving = true;
      m.el.style.transform =
        "perspective(900px) rotateX(" + (-m.cy * 5).toFixed(2) + "deg) rotateY(" + (m.cx * 7).toFixed(2) + "deg)" +
        " translate3d(" + (m.cx * 5).toFixed(1) + "px," + (m.cy * 5).toFixed(1) + "px,0)" +
        " scale(" + (1 + m.cs * 0.024).toFixed(3) + ")";
      m.el.style.setProperty("--mx", ((m.cx * 0.5 + 0.5) * 100).toFixed(1) + "%");
      m.el.style.setProperty("--my", ((m.cy * 0.5 + 0.5) * 100).toFixed(1) + "%");
      m.el.style.setProperty("--lift", m.cs.toFixed(3));
    }
    if (moving) rafId = requestAnimationFrame(loop);   // parks itself when still
  }
  function kick() { if (rafId == null) rafId = requestAnimationFrame(loop); }
  function magnetise(card) {
    if (!canMotion()) return;
    const m = { el: card, cx: 0, cy: 0, cs: 0, tx: 0, ty: 0, ts: 0 };
    magnets.add(m);
    card.addEventListener("pointermove", e => {
      const r = card.getBoundingClientRect();
      m.tx = ((e.clientX - r.left) / r.width - 0.5) * 2;
      m.ty = ((e.clientY - r.top) / r.height - 0.5) * 2;
      m.ts = 1; kick();
    });
    card.addEventListener("pointerleave", () => { m.tx = 0; m.ty = 0; m.ts = 0; kick(); });
  }
  /* Ripple from the exact point touched. Appended, animated, removed — it can
     never sit on top of anything or trap a click. */
  function ripple(host, e) {
    if (reduced() || !host) return;
    const r = host.getBoundingClientRect();
    const i = document.createElement("i");
    i.className = "drip";
    i.style.left = (e && e.clientX != null ? e.clientX - r.left : r.width / 2) + "px";
    i.style.top = (e && e.clientY != null ? e.clientY - r.top : r.height / 2) + "px";
    host.appendChild(i);
    setTimeout(() => i.remove(), 620);
  }

  /* ---- small formatters ---- */
  const num = n => Number(n || 0).toLocaleString();
  const esc = s => escapeHtml(s);
  function fmtLeft(ms) {
    if (ms == null) return "";
    if (ms <= 0) return "settling now";
    const d = Math.floor(ms / 864e5), h = Math.floor(ms % 864e5 / 36e5),
          m = Math.floor(ms % 36e5 / 6e4), s = Math.floor(ms % 6e4 / 1000);
    if (d > 0) return d + "d " + h + "h";
    if (h > 0) return h + "h " + m + "m";
    if (m > 0) return m + "m " + s + "s";
    return s + "s";
  }
  function fmtWhen(ts) {
    if (!ts) return "—";
    const d = new Date(ts), now = Date.now(), diff = now - ts;
    if (diff < 6e4) return "just now";
    if (diff < 36e5) return Math.floor(diff / 6e4) + "m ago";
    if (diff < 864e5) return Math.floor(diff / 36e5) + "h ago";
    if (diff < 6048e5) return Math.floor(diff / 864e5) + "d ago";
    return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  }
  /* Rank -> the tone token the CSS colours a card's border and glow with. */
  const toneOf = r => !r ? "plain" : r === 1 ? "gold" : r === 2 ? "silver" : r === 3 ? "bronze" : r <= 10 ? "ten" : "plain";
  function chestArt(id, cls) {
    // The shared chest rig — the same artwork the Vault and the opening
    // cinematic use, so a chest never looks like a different object here.
    return typeof chestArtHtml === "function" ? chestArtHtml(id, cls) : "";
  }
  /* The chest is usually the BETTER half of a reward, so it must render even
     when the economy catalog has not arrived yet (first paint, a slow
     profile_hello, a reconnect). The name degrades to the id rather than
     silently disappearing, which is what a Weekly Champion card advertising
     only its gold used to do. */
  function chestPip(id, n) {
    const c = typeof chestInfoOf === "function" ? chestInfoOf(id) : null;
    const name = c ? c.name : (String(id).charAt(0).toUpperCase() + String(id).slice(1) + " Chest");
    return '<span class="dc-chest">' + chestArt(id, "dc-art") +
      "<b>" + (n > 1 ? n + "× " : "") + esc(name) + "</b></span>";
  }
  function chestPips(chests) {
    return Object.entries(chests || {}).map(([id, n]) => chestPip(id, n)).join("");
  }
  /* A prize cosmetic chip. Looked up in the catalog the server shipped, so a
     reward can never advertise an item that does not exist. */
  function prizeOf(id) {
    const list = (data && data.prizeCatalog) || [];
    return list.find(p => p.id === id) || null;
  }
  function prizeChip(id) {
    const p = prizeOf(id);
    if (!p) return "";
    return '<span class="pz-chip rar-' + esc(p.rarity) + '" title="' + esc(p.flavor || p.name) + '">' +
      '<i class="pz-swatch" aria-hidden="true" style="' + swatch(p) + '"></i>' +
      "<b>" + esc(p.name) + "</b><small>" + esc(p.type) + "</small></span>";
  }
  /* Every prize type carries its own tiny art token; this turns it into the
     one inline style the chip needs. Nothing here is raw markup from the
     server — only colours and a glyph, both read out of known fields. */
  function swatch(p) {
    const a = p.art || {};
    if (a.glyph) return "background:transparent;font-size:14px;line-height:1";
    if (a.from && a.to) return "background:linear-gradient(135deg," + cssColor(a.from) + "," + cssColor(a.to) + ")";
    if (a.color) return "background:" + cssColor(a.color);
    if (a.a && a.b) return "background:radial-gradient(circle," + cssColor(a.a) + "," + cssColor(a.b) + ")";
    if (a.tint) return "background:" + cssColor(a.tint);
    return "background:linear-gradient(135deg,#7c5cff,#4cc9f0)";
  }
  /* Colours arrive from the server catalog, but they still land in a style
     attribute — so they are validated as literal hex before they get there.
     Anything else falls back rather than being injected. */
  function cssColor(v) { return /^#[0-9a-f]{3,8}$/i.test(String(v || "")) ? v : "#7c5cff"; }
  function glyphOf(p) { return (p && p.art && p.art.glyph) || ""; }

  /* ---- the status rail: three ranks, always visible ---- */
  function railHtml() {
    if (!data) return ['<div class="rw-stat skel"></div>', '<div class="rw-stat skel"></div>', '<div class="rw-stat skel"></div>'].join("");
    return ["alltime", "daily", "weekly"].map(scope => {
      const s = data.standings[scope];
      if (!s) return "";
      const on = s.rank > 0;
      const icon = scope === "alltime" ? "🌍" : scope === "daily" ? "📅" : "🗓️";
      const title = scope === "alltime" ? "All time" : scope === "daily" ? "Today" : "This week";
      /* `rw-stat`, deliberately NOT `rw-card` — that class already belongs to
         the chest-opening cinematic's reward tiles, which are a fixed 132px
         wide and sit at opacity 0 until their reveal runs. Sharing the name
         silently leaked both of those onto this rail. */
      return '<article class="rw-stat scope-' + scope + " " + (on ? "is-on tone-" + toneOf(s.rank) : "is-off") + '"' +
        ' tabindex="0" role="button" data-goto="' + esc(scope) + '"' +
        ' aria-label="' + esc(title) + ": " + (on ? "rank " + s.rank + " of " + s.entrants : "not on this board") + '">' +
        '<header class="rwc-top"><span class="rwc-ico" aria-hidden="true">' + icon + "</span>" +
        "<span class='rwc-title'>" + esc(title) + "</span></header>" +
        '<div class="rwc-rank' + (on ? "" : " off") + '">' + (on
          ? '<b>#' + s.rank + "</b><small>of " + num(s.entrants) + "</small>"
          : '<b class="none">Unranked</b>') + "</div>" +
        '<div class="rwc-score">' + num(s.score) + " LP</div>" +
        (s.settlesInMs != null
          ? '<div class="rwc-ends"><span class="rw-cd" data-ends="' + s.settlesInMs + '" data-at="' + (s.settlesAt || 0) + '">' +
            fmtLeft(s.settlesInMs) + "</span> left</div>"
          : '<div class="rwc-ends">never resets</div>') +
        "</article>";
    }).join("");
  }

  /* The entrance stagger is capped rather than scaled by index. A player
     returning after a fortnight can have forty grants waiting; at 45ms each an
     uncapped stagger would leave the bottom of the page blank for nearly two
     seconds, which reads as a broken render, not a flourish. Everything past
     the cap arrives together. */
  const STAGGER_CAP = 11;

  /* ---- a claimable grant card ---- */
  function grantCard(g, i) {
    const tone = g.sourceType === "achievement" ? "feat" : toneOf(g.leaderboardRank);
    const c = g.contents || {};
    const items = (c.items || []).map(prizeChip).join("");
    const where = g.periodType
      ? (g.periodType === "weekly" ? "Weekly" : "Daily") + " · " + esc(g.periodId || "")
      : "Achievement";
    return '<article class="drop-card tone-' + tone + '" data-id="' + esc(g.grantId) + '" style="--i:' + Math.min(i, STAGGER_CAP) + '"' +
      ' aria-label="' + esc(g.label) + ", " + (g.leaderboardRank ? "rank " + g.leaderboardRank + ", " : "") +
      num(c.gold) + ' gold">' +
      '<span class="dc-chroma" aria-hidden="true"></span><span class="dc-edge" aria-hidden="true"></span>' +
      '<header class="dc-head"><span class="dc-kind">' + where + "</span>" +
      (g.entrants ? '<span class="dc-period">of ' + num(g.entrants) + "</span>" : "") + "</header>" +
      (g.leaderboardRank ? '<div class="dc-rank" aria-hidden="true"><b>#' + g.leaderboardRank + "</b></div>"
                         : '<div class="dc-rank feat" aria-hidden="true"><b>' + esc(g.badge || "🏅") + "</b></div>") +
      '<div class="dc-label">' + (g.leaderboardRank ? esc(g.badge || "") + " " : "") + esc(g.label) + "</div>" +
      (g.note ? '<div class="dc-note">' + esc(g.note) + "</div>" : "") +
      '<div class="dc-rewards">' +
        (c.gold ? '<span class="dc-gold">🪙 ' + num(c.gold) + "</span>" : "") +
        chestPips(c.chests) + "</div>" +
      (items ? '<div class="dc-items">' + items + "</div>" : "") +
      '<div class="dc-when">earned ' + esc(fmtWhen(g.createdAt)) + "</div>" +
      '<button class="btn good dc-claim" type="button">Claim</button></article>';
  }

  /* ---- READY tab ---- */
  function readyHtml() {
    if (!data) return skeleton(3);
    const list = data.pending || [];
    if (list.length) {
      return '<div class="drop-grid" id="dropGrid">' + list.map(grantCard).join("") + "</div>";
    }
    /* NOTHING CLAIMABLE IS NOT AN EMPTY PAGE. Show what is closest instead:
       the projected reward on each live board, and the three achievements
       nearest to completing. */
    const proj = ["daily", "weekly"].map(k => projectionCard(k)).join("");
    const near = (data.achievementSummary.nextUp || []).map(nextUpCard).join("");
    return '<div class="rw-none">' +
        '<div class="rn-ico" aria-hidden="true">🏆</div>' +
        "<h3>Nothing to collect this second</h3>" +
        "<p>Here is what you are closest to. Boards settle on their own — you do not have to be online for it.</p>" +
      "</div>" +
      '<h4 class="rw-sub">On track for</h4><div class="rw-proj">' + proj + "</div>" +
      (near ? '<h4 class="rw-sub">Closest achievements</h4><div class="rw-near">' + near + "</div>" : "");
  }
  /* What the CURRENT standing would pay if the period settled right now — or,
     when below the entry bar, exactly how far off that is. */
  function projectionCard(scope) {
    const s = data.standings[scope];
    if (!s) return "";
    const ladder = data.ladders[scope];
    const label = scope === "weekly" ? "🗓️ Weekly" : "📅 Daily";
    const on = s.rank > 0;
    const tier = s.tier;
    const next = s.nextTier;
    const pct = on && next && s.toNextTier > 0
      ? Math.max(4, Math.min(100, Math.round(100 - (s.toNextTier / Math.max(1, s.score + s.toNextTier)) * 100)))
      : (on ? 100 : Math.min(100, Math.round((s.score / Math.max(1, s.minLp)) * 100)));
    return '<article class="proj-card ' + (on ? "is-on tone-" + toneOf(s.rank) : "is-off") + '">' +
      '<header class="pj-head"><span>' + label + "</span>" +
      '<span class="pj-ends"><span class="rw-cd" data-ends="' + s.settlesInMs + '">' + fmtLeft(s.settlesInMs) + "</span></span></header>" +
      (on
        ? '<div class="pj-now"><b>#' + s.rank + "</b><span>of " + num(s.entrants) + " — " + esc(tier ? tier.label : "in the running") + "</span></div>" +
          (tier ? '<div class="pj-pay">' + (tier.gold ? '<span class="dc-gold">🪙 ' + num(tier.gold) + "</span>" : "") + chestPips(tier.chests) + "</div>"
                : '<div class="pj-pay muted">No reward at this position yet.</div>')
        : '<div class="pj-now off"><b>' + num(s.score) + "</b><span>of " + num(s.minLp) + " LP to enter</span></div>" +
          '<div class="pj-pay muted">' + esc(ladder ? ladder.blurb : "") + "</div>") +
      progressRing(pct, on ? "to " + (next ? next.label : "the top") : "to entry") +
      (on && next
        ? '<div class="pj-next">' + esc(next.badge) + " " + esc(next.label) + " is <b>" + num(s.toNextTier) + " LP</b> away</div>"
        : (on ? '<div class="pj-next">Top of the board. Hold it.</div>' : "")) +
      "</article>";
  }
  function nextUpCard(a) {
    return '<article class="near-card rar-' + esc(a.rarity) + '">' +
      '<span class="nc-ico" aria-hidden="true">' + esc(a.icon) + "</span>" +
      '<div class="nc-text"><b>' + esc(a.name) + "</b><small>" + esc(a.desc) + "</small></div>" +
      '<div class="nc-prog">' + bar(a.pct, num(a.progress) + " / " + num(a.goal), true) +
        '<span class="nc-num">' + num(a.progress) + " / " + num(a.goal) + "</span></div></article>";
  }
  /* A progress bar with its own label. `--p` drives the width so the fill can
     be transitioned by CSS without the JS touching layout. */
  function bar(pct, label, bare) {
    return '<div class="rw-bar' + (bare ? " bare" : "") + '" role="progressbar" aria-valuenow="' + pct + '" aria-valuemin="0" aria-valuemax="100"' +
      ' aria-label="' + esc(label) + '"><i style="--p:' + pct + '%"></i>' + (bare ? "" : "<small>" + esc(label) + "</small>") + "</div>";
  }
  /* A conic-gradient ring. Pure CSS from one custom property, so it costs
     nothing to animate and nothing to render still. */
  function progressRing(pct, label) {
    const p = Math.max(0, Math.min(100, pct || 0));
    return '<div class="rw-ring" style="--p:' + p + '" role="img" aria-label="' + esc(p + "% " + label) + '">' +
      '<b>' + p + '<small>%</small></b><span>' + esc(label) + "</span></div>";
  }

  /* ---- BOARD tabs (daily / weekly) ---- */
  function boardHtml(scope) {
    if (!data) return skeleton(2);
    const s = data.standings[scope];
    const ladder = data.ladders[scope];
    if (!s || !ladder) return "";
    const rows = (s.top || []).map(r =>
      '<li class="' + (r.you ? "you " : "") + "r" + Math.min(r.rank, 4) + '">' +
        "<b>#" + r.rank + "</b><span>" + esc(r.name || "—") + "</span><i>" + num(r.score) + " LP</i></li>").join("");
    return '<div class="board-wrap">' +
      '<header class="bw-head">' +
        "<div><h3>" + esc(ladder.icon + " " + ladder.label + " board") + "</h3>" +
        '<p class="bw-period">' + esc(s.periodLabel) + " · settles " + esc(s.settlementLabel || "") + "</p></div>" +
        '<div class="bw-cd"><b class="rw-cd" data-ends="' + s.settlesInMs + '">' + fmtLeft(s.settlesInMs) + "</b><small>remaining</small></div>" +
      "</header>" +
      '<div class="bw-you ' + (s.rank > 0 ? "in tone-" + toneOf(s.rank) : "out") + '">' +
        (s.rank > 0
          ? '<div class="by-rank"><b>#' + s.rank + "</b><small>of " + num(s.entrants) + "</small></div>" +
            '<div class="by-mid"><b>' + num(s.score) + " LP</b>" +
              "<small>" + (s.tier ? esc(s.tier.badge + " " + s.tier.label) + " — qualified" : "on the board") + "</small>" +
              (s.toNextRank ? "<small>" + num(s.toNextRank) + " LP to pass " + esc(s.nextRankName || "the player above") + "</small>" : "") +
            "</div>" +
            '<div class="by-pay">' + (s.tier
              ? (s.tier.gold ? '<span class="dc-gold">🪙 ' + num(s.tier.gold) + "</span>" : "") + chestPips(s.tier.chests)
              : '<span class="muted">nothing yet</span>') + "</div>"
          : '<div class="by-rank off"><b>Unranked</b></div>' +
            '<div class="by-mid"><b>' + num(s.score) + " / " + num(s.minLp) + " LP</b>" +
              "<small>needed to enter this board</small></div>" +
            '<div class="by-pay">' + bar(Math.min(100, Math.round(s.score / Math.max(1, s.minLp) * 100)), num(s.score) + " / " + num(s.minLp)) + "</div>") +
      "</div>" +
      '<div class="bw-cols">' +
        '<section class="bw-top"><h4>Top 10 right now</h4><ol class="se-top">' +
          (rows || '<li class="se-none">Nobody has placed yet — the board is wide open.</li>') + "</ol></section>" +
        '<section class="bw-tiers"><h4>What this board pays</h4><ul class="tier-list">' +
          ladder.tiers.map(t => tierRow(t, s.rank)).join("") + "</ul></section>" +
      "</div></div>";
  }
  function tierRow(t, myRank) {
    const held = myRank > 0 && myRank <= t.maxRank;
    const items = (t.items || []).map(i =>
      '<span class="tl-item rar-' + esc(i.rarity) + '">' + esc(i.name) + "</span>").join("");
    return '<li class="' + (held ? "held " : "") + "tone-" + toneOf(t.maxRank) + '">' +
      '<div class="tl-top"><b>' + esc(t.badge) + " " + esc(t.label) + "</b>" +
      (held ? '<span class="tl-held">you</span>' : "") + "</div>" +
      '<div class="tl-pay">' + (t.gold ? '<span class="dc-gold">🪙 ' + num(t.gold) + "</span>" : "") + chestPips(t.chests) + "</div>" +
      (items ? '<div class="tl-items">' + items + "</div>" : "") + "</li>";
  }

  /* ---- ACHIEVEMENTS tab ---- */
  function achHtml() {
    if (!data) return skeleton(4);
    const sum = data.achievementSummary;
    const cats = data.achievementCategories || [];
    const chips = ['<button class="ach-chip' + (achFilter === "all" ? " is-on" : "") + '" data-cat="all" type="button">All ' +
        "<i>" + data.achievements.length + "</i></button>"]
      .concat(cats.map(c => {
        const n = data.achievements.filter(a => a.cat === c.id).length;
        if (!n) return "";
        return '<button class="ach-chip' + (achFilter === c.id ? " is-on" : "") + '" data-cat="' + esc(c.id) + '" type="button">' +
          esc(c.icon + " " + c.label) + "<i>" + n + "</i></button>";
      })).join("");
    const list = data.achievements
      .filter(a => achFilter === "all" ? true : a.cat === achFilter)
      // Closest to done first, completed-but-unclaimed pinned to the top.
      .sort((a, b) => (Number(b.complete && !b.claimed) - Number(a.complete && !a.claimed)) ||
                      (Number(a.complete) - Number(b.complete)) || (b.pct - a.pct))
      .map(achCard).join("");
    return '<div class="ach-head">' +
        '<div class="ah-num"><b>' + sum.complete + "</b><small>of " + sum.total + " complete</small></div>" +
        bar(sum.pct, sum.pct + "% complete") +
      "</div>" +
      '<div class="ach-chips" role="group" aria-label="Filter achievements">' + chips + "</div>" +
      '<div class="ach-grid">' + (list || '<p class="muted">Nothing in this category yet.</p>') + "</div>";
  }
  function achCard(a) {
    const state = a.claimed ? "done" : a.complete ? "ready" : "wip";
    const r = a.reward || {};
    const items = (r.items || []).map(prizeChip).join("");
    return '<article class="ach-card is-' + state + " rar-" + esc(a.rarity) + (a.masked ? " is-masked" : "") + '">' +
      '<span class="ac-ico" aria-hidden="true">' + esc(a.icon) + "</span>" +
      '<div class="ac-body">' +
        '<div class="ac-name"><b>' + esc(a.name) + "</b>" +
          '<span class="ac-rar rar-' + esc(a.rarity) + '">' + esc(a.rarity) + "</span></div>" +
        '<p class="ac-desc">' + esc(a.desc) + "</p>" +
        (a.complete
          ? '<div class="ac-done">' + (a.claimed
              ? "✔ claimed " + esc(fmtWhen(a.claimedAt))
              : "🎁 complete — waiting in Ready") + "</div>"
          : bar(a.pct, num(a.progress) + " / " + num(a.goal))) +
        '<div class="ac-pay">' + (r.gold ? '<span class="dc-gold">🪙 ' + num(r.gold) + "</span>" : "") +
          chestPips(r.chests) + items + "</div>" +
      "</div></article>";
  }

  /* ---- HISTORY tab ---- */
  function historyHtml() {
    if (!data) return skeleton(3);
    const list = data.history || [];
    if (!list.length) return '<div class="rw-none"><div class="rn-ico" aria-hidden="true">📜</div>' +
      "<h3>Nothing collected yet</h3><p>Everything you claim is kept here — what it was, why you got it, and when.</p></div>";
    return '<ul class="hist-list">' + list.map(g => {
      const c = g.contents || {};
      const items = (c.items || []).map(prizeChip).join("");
      return '<li class="hist-row tone-' + (g.sourceType === "achievement" ? "feat" : toneOf(g.leaderboardRank)) + '">' +
        '<div class="hr-badge" aria-hidden="true">' + esc(g.badge || "🎁") + "</div>" +
        '<div class="hr-main">' +
          '<div class="hr-title"><b>' + esc(g.label) + "</b>" +
            (g.leaderboardRank ? '<span class="hr-rank">#' + g.leaderboardRank + "</span>" : "") + "</div>" +
          '<div class="hr-why">' + (g.periodType
            ? esc((g.periodType === "weekly" ? "Weekly" : "Daily") + " board · " + (g.periodId || "")) +
              (g.entrants ? " · " + num(g.entrants) + " entrants" : "")
            : "Achievement · " + esc(g.note || "")) + "</div>" +
          '<div class="hr-pay">' + (c.gold ? '<span class="dc-gold">🪙 ' + num(c.gold) + "</span>" : "") +
            chestPips(c.chests) + items + "</div>" +
        "</div>" +
        '<div class="hr-when"><small>earned</small><b>' + esc(fmtWhen(g.createdAt)) + "</b>" +
          "<small>claimed</small><b>" + esc(fmtWhen(g.claimedAt)) + "</b></div>" +
      "</li>";
    }).join("") + "</ul>";
  }

  /* Placeholder cards sized like the real thing. The page must not resize when
     the socket answers — a layout that jumps on load reads as broken. */
  function skeleton(n) {
    return '<div class="rw-skels">' + Array.from({ length: n }, () => '<div class="rw-stat skel tall"></div>').join("") + "</div>";
  }

  /* ---- render ---- */
  function render() {
    const rail = el("rwRail");
    if (!rail) return;
    rail.innerHTML = railHtml();
    rail.querySelectorAll("[data-goto]").forEach(c => {
      const go = c.dataset.goto;
      const jump = () => { if (go === "daily" || go === "weekly") show(go); };
      c.addEventListener("click", jump);
      c.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); jump(); } });
    });

    const n = data ? (data.pending || []).length : 0;
    const ready = el("rwReady"), pip = el("rwPip");
    if (ready) ready.hidden = n === 0;
    if (el("rwReadyCount")) el("rwReadyCount").textContent = String(n);
    if (pip) { pip.hidden = n === 0; pip.textContent = String(n); }
    const sub = el("rwSub");
    if (sub && data) {
      sub.textContent = n
        ? (n === 1 ? "One reward is waiting for you." : n + " rewards are waiting for you.")
        : "Place on a board, finish an achievement, collect the loot.";
    }

    paint("ready", readyHtml);
    // Goals sit above the board for the same period: what you can still do
    // this period, then where you currently stand in it.
    paint("daily", () => goalsBlockHtml("daily") + boardHtml("daily"));
    paint("weekly", () => goalsBlockHtml("weekly") + boardHtml("weekly"));
    paint("ach", achHtml);
    paint("history", historyHtml);
    wireReady();
    wireAch();
    startTick();
  }
  /* Only the visible panel is built; the rest are emptied so a hidden tab
     cannot hold stale DOM, duplicate ids, or focusable buttons. */
  let dealt = false;
  function paint(name, fn) {
    const p = el("rwpanel-" + name);
    if (!p) return;
    if (name !== tab) { p.hidden = true; p.innerHTML = ""; return; }
    p.hidden = false;
    // The cards deal in once, when the data first lands. A refresh or a tab
    // change must not deal them again.
    p.classList.toggle("is-same", dealt);
    if (data) dealt = true;
    p.innerHTML = fn();
  }
  function wireReady() {
    const grid = el("dropGrid");
    if (!grid) return;
    grid.querySelectorAll(".drop-card").forEach(card => {
      magnetise(card);
      const btn = card.querySelector(".dc-claim");
      if (!btn) return;
      btn.addEventListener("click", e => { ripple(card, e); claimOne(card.dataset.id); });
    });
  }
  function wireAch() {
    const p = el("rwpanel-ach");
    if (!p) return;
    p.querySelectorAll(".ach-chip").forEach(c => c.addEventListener("click", () => {
      achFilter = c.dataset.cat;
      paint("ach", achHtml); wireAch();
    }));
  }

  /* ---- tabs ---- */
  function show(name) {
    const order = [].map.call(document.querySelectorAll(".rw-tab"), b => b.dataset.tab);
    const step = Math.sign(order.indexOf(name) - order.indexOf(tab));
    tab = name;
    document.querySelectorAll(".rw-tab").forEach(b => {
      const on = b.dataset.tab === name;
      b.classList.toggle("is-on", on);
      b.setAttribute("aria-selected", on ? "true" : "false");
      b.tabIndex = on ? 0 : -1;                 // roving tabindex: one stop for the whole strip
    });
    render();
    // The new panel comes from the side its tab is on.
    if (step && window.FXE) FXE.arrive("#rwpanel-" + name, { x: 18 * step, y: 0 });
  }
  document.querySelectorAll(".rw-tab").forEach(b => {
    b.addEventListener("click", () => show(b.dataset.tab));
    /* Arrow keys move between tabs and Home/End jump to the ends — the
       standard tablist keyboard contract, so this is navigable without a
       mouse and announced correctly by a screen reader. */
    b.addEventListener("keydown", e => {
      const tabs = [].slice.call(document.querySelectorAll(".rw-tab"));
      const i = tabs.indexOf(b);
      let j = -1;
      if (e.key === "ArrowRight") j = (i + 1) % tabs.length;
      else if (e.key === "ArrowLeft") j = (i - 1 + tabs.length) % tabs.length;
      else if (e.key === "Home") j = 0;
      else if (e.key === "End") j = tabs.length - 1;
      if (j < 0) return;
      e.preventDefault();
      tabs[j].focus(); show(tabs[j].dataset.tab);
    });
  });

  /* ---- countdowns ----
     ONE interval for every countdown on the screen. The SERVER sent the
     remaining milliseconds; this only ticks the display down. The authoritative
     boundary is always whatever the next rewards_data says, so a client clock
     that is minutes out can never move a settlement. */
  function startTick() {
    clearInterval(tickTimer);
    const nodes = [].slice.call(document.querySelectorAll(".rw-cd"));
    if (!nodes.length) return;
    tickTimer = setInterval(() => {
      let live = false;
      for (const nd of nodes) {
        if (!nd.isConnected) continue;
        const left = Math.max(0, (Number(nd.dataset.ends) || 0) - 1000);
        nd.dataset.ends = String(left);
        nd.textContent = fmtLeft(left);
        live = true;
        // The moment a period is due, ask the server what actually happened
        // rather than guessing that a reward appeared.
        if (left === 0 && !nd.dataset.asked) { nd.dataset.asked = "1"; setTimeout(refresh, 2500); }
      }
      if (!live) clearInterval(tickTimer);
    }, 1000);
  }

  /* ---- claiming ---- */
  function setBusy(on) {
    const b = el("claimAllBtn");
    if (b) { b.disabled = on; b.classList.toggle("busy", on); }
    document.querySelectorAll(".dc-claim").forEach(x => { x.disabled = on; });
  }
  function claimOne(id) {
    if (claiming || !id) return;
    claiming = true; setBusy(true);
    AudioFX.play("ui_click_hi", { vol: .3 });
    socket.emit("rewards_claim", { id });
    guard();
  }
  function claimAll(e) {
    if (claiming || !data || !(data.pending || []).length) return;
    claiming = true; setBusy(true);
    const host = el("claimAllBtn");
    if (host) ripple(host, e);
    AudioFX.play("shop_buy", { vol: .4 });
    socket.emit("rewards_claim_all");
    guard();
  }
  /* If the socket drops mid-claim the reply never arrives, and without this
     the buttons would stay disabled forever with no way back. Re-ask the
     server rather than guessing locally — it is the only thing that knows
     whether the claim landed. */
  let guardTimer = null;
  function guard() {
    clearTimeout(guardTimer);
    guardTimer = setTimeout(() => {
      if (!claiming) return;
      claiming = false; setBusy(false);
      toast("Still checking that reward — refreshing.", { error: true });
      refresh();
    }, 8000);
  }

  /* ---- the claim moment ----
     The rewards are already banked before this opens, so every part of it is
     skippable and nothing is gated behind an animation finishing. */
  let revealTimers = [];
  function theatre(claimed, totals) {
    const t = el("claimTheatre");
    if (!t || !claimed.length) return;
    revealTimers.forEach(clearTimeout); revealTimers = [];
    el("ctGold").textContent = "0";
    el("ctTitle").textContent = claimed.length === 1 ? claimed[0].label : claimed.length + " rewards claimed";
    el("ctBadge").textContent = claimed.length === 1 ? (claimed[0].badge || "🎁") : "🎁";

    const chests = Object.entries((totals && totals.chests) || {});
    el("ctChestWrap").hidden = chests.length === 0;
    el("ctChests").innerHTML = chests.map(([id, n]) =>
      '<span class="ctc">' + chestArt(id, "ctc-art") + "<b>×" + n + "</b></span>").join("");
    const items = (totals && totals.items) || [];
    el("ctItemWrap").hidden = items.length === 0;
    el("ctItems").innerHTML = items.map(id => {
      const p = prizeOf(id);
      return '<span class="cti rar-' + esc(p ? p.rarity : "common") + '">' +
        (glyphOf(p) || "✨") + "<b>" + esc(p ? p.name : id) + "</b></span>";
    }).join("");

    /* One row per grant, revealed in sequence so a big haul lands as a series
       of moments rather than a wall. Capped hard: the whole sequence is under
       a second and a half however much was claimed, and reduced motion shows
       every row at once. */
    const rows = claimed.map(d =>
      '<div class="ctl-row rar-' + esc(d.rarity || "common") + '" data-hide="1">' +
        "<b>" + esc(d.badge || "") + " " + esc(d.label) + "</b>" +
        (d.leaderboardRank ? "<span>#" + d.leaderboardRank + "</span>" : "<span></span>") +
        "<i>🪙 " + num((d.contents || {}).gold) + "</i></div>").join("");
    el("ctList").innerHTML = rows;
    const rowEls = [].slice.call(el("ctList").children);
    const skip = el("ctSkip");
    const stepMs = reduced() ? 0 : Math.min(160, Math.floor(1400 / Math.max(1, rowEls.length)));
    if (skip) skip.hidden = reduced() || rowEls.length < 3;
    rowEls.forEach((r, i) => {
      if (!stepMs) { r.removeAttribute("data-hide"); return; }
      revealTimers.push(setTimeout(() => {
        r.removeAttribute("data-hide");
        AudioFX.play("coin_hi", { vol: .18 });
      }, i * stepMs));
    });

    t.hidden = false;
    requestAnimationFrame(() => t.classList.add("show"));
    animateCount(el("ctGold"), 0, (totals && totals.gold) || 0, reduced() ? 0 : 1100, "", " 🪙");
    AudioFX.play("rare_unlock", { vol: .45 });
    if (!reduced()) burstFX(20, ["🪙", "✨", "🎁", "⭐"], t);
    const done = el("ctDone"); if (done) done.focus();
  }
  function skipReveal() {
    revealTimers.forEach(clearTimeout); revealTimers = [];
    document.querySelectorAll("#ctList .ctl-row").forEach(r => r.removeAttribute("data-hide"));
    const s = el("ctSkip"); if (s) s.hidden = true;
  }
  function closeTheatre() {
    const t = el("claimTheatre");
    if (!t || t.hidden) return;
    revealTimers.forEach(clearTimeout); revealTimers = [];
    t.classList.remove("show");
    t.hidden = true;             // CSS keeps it drawn through its fade
  }

  function updateDot() {
    const n = data ? (data.pending || []).length : ((PROFILE && PROFILE.pendingDropCount) || 0);
    const dot = $("navDropsDot");
    if (dot) dot.classList.toggle("show", n > 0);
  }

  /* ---- server events. The server's reply is the ONLY source of truth. ---- */
  socket.on("rewards_data", d => {
    clearTimeout(guardTimer);
    if (!d) return;
    data = d;
    if (d.profile) { PROFILE = d.profile; renderHeader(); saveProfileBackup(); }
    // Goals ride on this payload and are drawn by the Daily/Weekly panels
    // below, so they just need to be in hand before render() runs.
    if (d.goals) GOALS_DATA = d.goals;
    claiming = false; setBusy(false);
    if (CURRENT_SCREEN === "drops") render(); else updateDot();
  });
  socket.on("rewards_result", r => {
    clearTimeout(guardTimer);
    claiming = false;
    if (r && r.standings) data = r;
    if (r && r.profile) { PROFILE = r.profile; renderHeader(); saveProfileBackup(); refreshChestButtons(); }
    setBusy(false);
    if (CURRENT_SCREEN === "drops") render(); else updateDot();
    if (!r || !r.ok) {
      AudioFX.play("ui_error", { vol: .3 });
      toast((r && r.error) || "Couldn't claim that.", { error: true });
      return;
    }
    theatre(r.claimed || [], r.totals || { gold: 0, chests: {}, items: [] });
  });
  /* A reward minted while the player was elsewhere (a match just ended, a
     period just closed). Announce it without yanking them off their screen. */
  socket.on("rewards_minted", ({ grants } = {}) => {
    if (!grants || !grants.length) return;
    updateDot();
    toast("🎁 " + (grants.length === 1 ? grants[0].label + " is waiting in Rewards" : grants.length + " new rewards are waiting"));
    if (CURRENT_SCREEN === "drops") refresh();
  });

  function open() { render(); socket.emit("rewards_get"); }
  function refresh() { socket.emit("rewards_get"); }

  /* Re-sync whenever the page could have gone stale under us: a reconnect, a
     tab regaining focus, or the browser waking a backgrounded tab. Without
     this a player who left Rewards open overnight would still be looking at
     yesterday's board. */
  window.addEventListener("focus", () => { if (CURRENT_SCREEN === "drops") refresh(); });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && CURRENT_SCREEN === "drops") refresh();
  });
  socket.on("connect", () => { if (CURRENT_SCREEN === "drops") refresh(); });

  return { open, refresh, render, updateDot, claimAll, closeTheatre, skipReveal, show,
           get data() { return data; } };
})();
$("claimAllBtn") && $("claimAllBtn").addEventListener("click", e => Drops.claimAll(e));
$("ctDone") && $("ctDone").addEventListener("click", () => Drops.closeTheatre());
$("ctSkip") && $("ctSkip").addEventListener("click", () => Drops.skipReveal());


/* ---- FIRST RUN: one real turn, not a wall of text ------------------------
   The old first-visit overlay was a four-item numbered list — the first thing
   every new player read, and the single biggest reason to bounce before ever
   hearing the game. This plays instead of explains:

     1. a real word is spoken through the REAL speak() path — which doubles as
        the audio check, because if nothing comes out, the player finds out
        here rather than mid-match;
     2. a real fuse burns down, so the pressure is felt, not described;
     3. they type it and the bomb really passes;
     4. "I can't hear it" is a first-class answer that switches the visual
        word on and carries straight on — the accessibility path is discovered
        in the first ten seconds instead of buried in Settings.

   Word 1 is short and unambiguous. Getting it wrong is fine: the demo shows
   the miss, reveals the spelling, and moves on rather than trapping anyone. */
const TUTORIAL_SEEN_KEY="spellbomb_tutorial_seen";
const TUTOR_WORDS=["rocket","puzzle"];
const Tutor=(()=>{
  let idx=0, fuseT=null, startedAt=0, done=false;
  // DEMO-ONLY reveal. There is no "show me the word" option in a real match:
  // the game is dictation, so printing the word turns listening into copying
  // and hands anyone who wants it a free win. Inside this scripted demo
  // nothing is scored and there is no opponent, so a player who cannot hear
  // can still be shown what the round looks like before they decide to play.
  let reveal=false;
  const DURATION=12000;                      // generous: this is a demo, not a test
  const el=id=>$(id);
  function finish(){
    if(done) return; done=true;
    stopFuse();
    try{ if(window.WordVoice) WordVoice.stop(); if(window.speechSynthesis) speechSynthesis.cancel(); }catch(e){}
    localStorage.setItem(TUTORIAL_SEEN_KEY,"1");
    el("tutorialGate").classList.remove("show");
    // Land them on the name field — the one thing they must do next.
    const n=$("nameInput"); if(n) setTimeout(()=>{ try{ n.focus(); }catch(e){} },120);
  }
  function stopFuse(){ clearInterval(fuseT); fuseT=null; }
  function startFuse(){
    stopFuse(); startedAt=Date.now();
    el("tutorFuseFill").style.width="0%";
    fuseT=setInterval(()=>{
      const f=Math.min(1,(Date.now()-startedAt)/DURATION);
      el("tutorFuseFill").style.width=(f*100)+"%";
      if(f>=1){ stopFuse(); miss(true); }
    },80);
  }
  function say(){
    const w=TUTOR_WORDS[idx];
    // The real path: same voice pick, same ducking, same failure banner.
    try{ speak(w,{volume:1,sample:true}); }catch(e){}
    if(reveal) el("tutorWord").textContent=w;
  }
  function present(){
    const w=TUTOR_WORDS[idx];
    el("tutorStep").textContent="Step "+(idx+1)+" of "+TUTOR_WORDS.length;
    el("tutorWord").textContent=reveal?w:"";
    el("tutorHint").textContent="";
    el("tutorInput").value=""; el("tutorInput").disabled=false;
    el("tutorBomb").classList.remove("pass","boom");
    try{ el("tutorInput").focus(); }catch(e){}
    say(); startFuse();
  }
  function miss(timedOut){
    stopFuse();
    el("tutorBomb").classList.add("boom");
    el("tutorWord").textContent=TUTOR_WORDS[idx];
    el("tutorHint").textContent=timedOut
      ? "💥 Fuse out — that's a heart gone. It was \u201c"+TUTOR_WORDS[idx]+"\u201d."
      : "💥 Not quite — it was \u201c"+TUTOR_WORDS[idx]+"\u201d. That costs a heart.";
    AudioFX.play("bomb_explosion",{vol:.5});
    setTimeout(next,1500);
  }
  function hit(){
    stopFuse();
    el("tutorBomb").classList.add("pass");
    el("tutorInput").disabled=true;
    el("tutorHint").textContent=idx===0
      ? "✅ Correct — the bomb passes to the next player. That's the whole game."
      : "✅ Nice. You're ready.";
    AudioFX.play("word_correct",{vol:.5});
    setTimeout(next,1300);
  }
  function next(){
    idx++;
    if(idx>=TUTOR_WORDS.length) return finish();
    present();
  }
  function submit(){
    if(done||el("tutorInput").disabled) return;
    const v=foldAnswer(el("tutorInput").value);
    if(!v) return;
    if(v===foldAnswer(TUTOR_WORDS[idx])) hit(); else miss(false);
  }
  function revealMode(){
    reveal=true;
    el("tutorWord").textContent=TUTOR_WORDS[idx];
    // Honest about the limit: the demo can show it, a real match cannot.
    el("tutorHint").textContent="Shown here so you can see how a round works. In a real match the word is only ever spoken — check your volume, or try Settings → Test voice.";
  }
  function start(){
    if(localStorage.getItem(TUTORIAL_SEEN_KEY)) return;
    // Somebody sent you here to play WITH them — a friend's link, a stream's
    // link, or a Discord voice channel. The room is the tutorial; a demo in
    // front of it is a wall between you and the people waiting.
    if(new URLSearchParams(location.search).get("room") || (window.SBDiscord && SBDiscord.active)) return;
    el("tutorialGate").classList.add("show");
    // The first spoken word needs a gesture on most browsers, so wait for one.
    const kick=()=>{ document.removeEventListener("pointerdown",kick,true); document.removeEventListener("keydown",kick,true); AudioFX.ensure(); present(); };
    document.addEventListener("pointerdown",kick,true);
    document.addEventListener("keydown",kick,true);
    el("tutorHint").textContent="Tap anywhere to begin.";
  }
  return { start, submit, replay:say, revealMode, finish };
})();
$("tutorGo")?.addEventListener("click",()=>Tutor.submit());
$("tutorInput")?.addEventListener("keydown",e=>{ if(e.key==="Enter"){ e.preventDefault(); Tutor.submit(); } });
$("tutorReplay")?.addEventListener("click",()=>Tutor.replay());
$("tutorDeaf")?.addEventListener("click",()=>Tutor.revealMode());
$("tutorSkip")?.addEventListener("click",()=>Tutor.finish());
Tutor.start();

/* The reconnect overlay gets its drawing — the bomb, unplugged. */

/* --- screen wake lock: a sleeping screen is a dropped socket --- */
let wakeLock=null;
async function keepAwake(){
  try{
    if(navigator.wakeLock && document.visibilityState==="visible" && CURRENT_SCREEN==="game"){
      wakeLock=await navigator.wakeLock.request("screen");
    }
  }catch(e){}
}
function releaseWake(){ try{ if(wakeLock){ wakeLock.release(); wakeLock=null; } }catch(e){} }

/* --- hook screen changes: gate + wake lock --- */
const _showScreenMobile=showScreen;
/* Every argument is forwarded, not just the name. This wrapper used to take
   `name` alone and drop everything after it, which silently swallowed the
   `{force:true}` that THE MATCH LOCK's recovery paths depend on — the room
   walking itself back to the lobby would arrive at the lock, be refused, and
   put the player back on a board with no match left on it. */
showScreen=function(name){
  _showScreenMobile.apply(null,arguments);
  if(name==="game"){ maybeShowSoundGate(); keepAwake(); }
  else { releaseWake(); document.body.classList.remove("kb-open"); document.documentElement.classList.remove("kb-open");
    TickEngine.stop(); }   // leaving the arena (lobby, over, daily, nav pages) always kills the fuse clock
};

/* --- tab suspension / returning from background --- */
document.addEventListener("visibilitychange",()=>{
  if(document.visibilityState!=="visible"){
    // Backgrounded: stop the tick loop (it would drift or pile up against a
    // throttled timer), drop any half-spoken word, and un-duck the mix so
    // nothing comes back to the foreground stuck quiet.
    TickEngine.stop();
    if(window.speechSynthesis) try{ speechSynthesis.cancel(); }catch(e){}
    SpeechDuck.release(true);
    return;
  }
  if(AUDIO_UNLOCKED) AudioFX.ensure();     // resumes a suspended AudioContext
  Music.resume();                           // browsers pause HTMLAudio on hide — restart the wanted track
  keepAwake();                              // wake locks auto-release on hide — re-request
  if(!socket.connected) socket.connect();   // nudge an immediate reconnect attempt
  // Ticks self-heal: the next server fuse broadcast (150ms cadence) restarts them.
});

/* --- on-screen keyboard detection: compact the arena so bomb + input fit together ---
   Hybrid detector: "a text input is focused on a touch device" (works everywhere,
   including Android where interactive-widget resizes window.innerHeight too) crossed
   with visualViewport shrinkage (catches iOS's hide-keyboard button, which hides the
   keyboard WITHOUT blurring the input). */
(function(){
  if(!(window.matchMedia && matchMedia("(pointer:coarse)").matches)) return; // touch devices only
  const vv=window.visualViewport, root=document.documentElement;
  let maxH=vv?vv.height:window.innerHeight, focused=false;
  const isTextInput=el=>el && el.tagName==="INPUT" && !el.readOnly && el.type!=="range";
  // Keep the fixed game frame exactly the size of the *visible* viewport so the
  // input bar always sits right above the keyboard and the bomb never scrolls away.
  function syncVars(){
    if(!vv) return;
    root.style.setProperty("--kbvh", vv.height+"px");
    root.style.setProperty("--kbtop", (vv.offsetTop||0)+"px");
  }
  function refresh(){
    if(vv) maxH=Math.max(maxH,vv.height);
    syncVars();
    const shrunk = vv ? (maxH - vv.height) > 130 : true; // no visualViewport API → trust focus alone
    const want = CURRENT_SCREEN==="game" && focused && shrunk;
    if(want!==document.body.classList.contains("kb-open")){
      document.body.classList.toggle("kb-open",want);
      root.classList.toggle("kb-open",want);           // html gets it too → overflow lock
      if(want){
        syncVars();
        // Undo any auto-scroll iOS already did before the fixed frame took over.
        window.scrollTo(0,0);
      }
      requestAnimationFrame(()=>{ syncVars(); arrangeArena(ROOM); });
    } else if(want){
      // keyboard already open, height changed (predictive bar, rotation) → keep the frame pinned
      window.scrollTo(0,0);
    }
  }
  // Run immediately AND after short delays so the frame snaps into place on the
  // very first tap instead of after a visible jump.
  document.addEventListener("focusin",e=>{ if(isTextInput(e.target)){ focused=true; refresh(); setTimeout(refresh,120); setTimeout(refresh,320); } });
  document.addEventListener("focusout",e=>{ if(isTextInput(e.target)){ focused=false; setTimeout(refresh,100); } });
  if(vv){ vv.addEventListener("resize",refresh); vv.addEventListener("scroll",refresh); }
  window.addEventListener("orientationchange",()=>{ maxH=0; setTimeout(refresh,350); });
  syncVars();
})();

/* =====================================================================
   DISCORD ACTIVITY BOOT
   =====================================================================
   SpellBomb inside Discord is this exact client, in Discord's iframe,
   talking to the same server about the same rooms. There is no second
   game. What this block does is remove the three steps an Activity player
   should never have to take:

     · typing a name       — their Discord account already has one;
     · pressing Create     — the voice channel decides who hosts;
     · reading out a code  — everyone in the channel lands in one lobby.

   The room they land in is an ordinary room with an ordinary 4-letter
   code, shown in the lobby exactly as always, so a friend on the website
   can join the same match from a browser. Cross-play is not a feature
   bolted on the side; it is what happens when there is only one server
   and one kind of room.

   Everything here is inert on the website: SBDiscord.active is false, no
   SDK is fetched and no request is made. If any step fails, the Activity
   degrades to the ordinary home screen — type a name, join a code — which
   is a worse experience but still a working game.
   ===================================================================== */
/** The signed statement from our server that this browser is a given Discord
    user. Presented on every (re)connect; see guardPid() in server.js. */
let DISCORD_IDENTITY=null;
/** False until the handshake resolves one way or the other. */
let DISCORD_HANDSHAKE_DONE=!(window.SBDiscord && SBDiscord.active);
/** Turned off the moment the player deliberately joins some other room. */
let DISCORD_AUTOJOIN=true;

function discordHandshakePending(){ return !DISCORD_HANDSHAKE_DONE; }
function sendDiscordIdentity(){
  if(DISCORD_IDENTITY) socket.emit("discord_identify",{token:DISCORD_IDENTITY});
}
/** Ask the server for this voice channel's lobby — joining the existing one,
    or opening it if we are the first person here. Safe to call whenever: it
    no-ops on the website, once the player has chosen a different room, and
    while we are already seated somewhere. */
function maybeJoinDiscordRoom(){
  if(!(window.SBDiscord && SBDiscord.active)) return;
  if(!DISCORD_AUTOJOIN || !DISCORD_IDENTITY) return;
  if(sessionStorage.getItem("spellbomb_room")) return;
  const d=SBDiscord;
  if(!d.instanceId) return;
  socket.emit("discord_room",{
    instanceId: d.instanceId,
    name: ($("nameInput").value||"").trim() || (d.user && d.user.name) || "Player",
    avatar: selectedAvatar,
    pid: PID
  });
}

(async function bootDiscord(){
  if(!(window.SBDiscord && SBDiscord.active)) return;
  document.body.classList.add("in-discord");
  const hint=$("homeHint");
  if(hint) hint.textContent="Connecting to Discord…";

  const st=await SBDiscord.ready();

  if(!st || !st.user || !st.identity){
    // An honest dead end rather than a spinner: the game still plays, they
    // just have to introduce themselves the way a website visitor does.
    DISCORD_HANDSHAKE_DONE=true;
    DISCORD_AUTOJOIN=false;
    if(hint) hint.textContent="Couldn't sign in with Discord — you can still play: pick a name and create or join a room.";
    if(socket.connected) onSocketReady();
    return;
  }

  DISCORD_IDENTITY=st.identity;
  /* The profile follows the Discord ACCOUNT, not this browser. That is what
     makes progress survive Discord's storage rules, a different device, and
     the desktop/web/mobile clients all being different origins. The server
     will not accept this id from anyone who cannot present the identity
     above, which is why a public snowflake is safe to use as a profile key. */
  PID="dc_"+st.user.id;
  try{ localStorage.setItem("spellbomb_pid",PID); }catch(e){}
  const nameEl=$("nameInput");
  if(nameEl && !nameEl.value.trim() && st.user.name){
    nameEl.value=st.user.name.slice(0,12);
    try{ localStorage.setItem("spellbomb_name",nameEl.value); }catch(e){}
  }
  if(hint) hint.textContent="Signed in as "+(st.user.name||"your Discord account")+" — putting you in this channel's game…";
  try{ updateDiscordStatus(ROOM); }catch(e){}

  DISCORD_HANDSHAKE_DONE=true;
  // The socket is almost certainly already up: it opened while the OAuth
  // round trip was in flight. Whichever finished last drives the same path.
  if(socket.connected) onSocketReady();
})();

/* In an iframe with no back button, a plain link to /privacy would replace
   the game with a policy page and strand the player there. Discord's own
   openExternalLink hands it to the real browser instead. Delegated, so it
   covers the two links in the About panel and anything added later. */
document.addEventListener("click", e=>{
  if(!(window.SBDiscord && SBDiscord.active)) return;
  const a=e.target && e.target.closest && e.target.closest("a[href]");
  if(!a) return;
  const href=a.getAttribute("href")||"";
  if(!href || href.startsWith("#")) return;
  if(SBDiscord.openLink(href)) e.preventDefault();
});

CURRENT_SCREEN="home";
document.body.classList.add("scr-home"); // mirrors what showScreen() does on every later nav — boot skips showScreen, so this has to happen here too
onScreenShown("home");
updateAnswerUI();
if(window.speechSynthesis) speechSynthesis.getVoices();
