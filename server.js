"use strict";
/* =====================================================================
   SPELLBOMB — live multiplayer server
   Authoritative game state lives here. Clients are dumb renderers that
   send intents (join, start, answer, repeat, ghost power) and receive
   state + event broadcasts. Timers (fuse, turn) run server-side so
   everyone sees the same bomb at the same time.
   ===================================================================== */
const express = require("express");
const http = require("http");
const path = require("path");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "*" } });
app.use(express.static(path.join(__dirname, "public")));
const PORT = process.env.PORT || 3000;

/* ---------------- word data (mirrors the design brief) ---------------- */
const TIERS = ["Easy", "Medium", "Hard", "Evil"];
const TIER_TIME = [8, 6, 5, 4]; // base seconds per turn before length/fairness bonuses
const WORDS = {
  normal: {
    0: ["apple","water","table","music","school","banana","orange","happy","pencil","window"],
    1: ["awkward","journey","enough","foreign","rhythm","answer","believe","cousin","february","island"],
    2: ["silhouette","mischievous","camouflage","questionnaire","entrepreneur","conscience","maintenance","restaurant","privilege","separate"],
    3: ["onomatopoeia","conscientious","worcestershire","otorhinolaryngology","antidisestablishmentarianism","supercalifragilisticexpialidocious"]
  },
  meme: {
    0: ["vibe","yeet","drip","based","sigma","goated","cringe","salty"],
    1: ["unhinged","ratio","gaslight","doomscroll","delulu","mid","clout","npc"],
    2: ["shenanigans","bamboozled","kerfuffle","copypasta","algorithm","influencer","monetize"],
    3: ["discombobulated","flabbergasted","onomatopoeia","antidisestablishmentarianism"]
  },
  school: {
    0: ["ruler","teacher","eraser","recess","folder","locker","crayon","notebook"],
    1: ["algebra","grammar","science","library","principal","homework","subject"],
    2: ["photosynthesis","mitochondria","parallelogram","bibliography","hypotenuse","isosceles"],
    3: ["chrysanthemum","hieroglyphics","pterodactyl","conscientious","trigonometry"]
  },
  medical: {
    0: ["nurse","fever","clinic","tablet","doctor","bandage","pulse"],
    1: ["stomach","muscle","allergy","vaccine","symptom","therapy"],
    2: ["pneumonia","diarrhea","arthritis","migraine","anesthesia","hemorrhage"],
    3: ["otorhinolaryngology","ophthalmologist","sphygmomanometer","subcutaneous"]
  }
};
const ROASTS = ["The dictionary just filed a complaint.","That spelling was emotionally close.","Invented a new language.","Bro got cooked by the alphabet.","Negative spelling aura.","The bomb did not respect that answer.","Close enough for vibes, not for survival.","Autocorrect could not save you here.","The letters looked at that and left."];
const PRAISE = ["CLEAN SPELL 🔥","Certified literate.","Dictionary approved ✅","The bomb respects you.","Effortless. Disgusting. Correct.","Spelled it AND ate."];
const TIMEOUT_LINES = ["froze like a Windows 98 PC.","stared into the void. The void won.","ran out of alphabet time.","was buffering… still buffering…"];
const WARNINGS = ["FUSE UNSTABLE","PASS IT NOW","IT'S GONNA BLOW","WHY ARE YOU STILL HOLDING IT"];
const GHOST_WHISPERS = ["whispers: sssspell it wrong…","rattles the chains of bad grammar…","haunts the vowels…","boo. that's it. boo."];
const GHOST_EMOJI = ["😂","💀","🍿","👀","🤡","📉"];
const CHAOS_EVENTS = [
  { id: "whisper", label: "🤫 WHISPER ROUND — listen closely" },
  { id: "robot", label: "🤖 ROBOT VOICE — beep boop" },
  { id: "double", label: "✌️ DOUBLE WORD — spell two in a row" },
  { id: "fakeout", label: "🎭 FAKEOUT — don't trust the drama" },
  { id: "speed", label: "⚡ SPEED FUSE — it burns fast now" },
  { id: "norepeat", label: "🔇 NO REPEAT — one listen only" }
];
const GROWTH = { slow: 14, normal: 10, fast: 7, evil: 5 }; // V3: slower difficulty ramp
const CHAOS_CHANCE = { off: 0, low: .12, normal: .25, high: .45 };
const COLORS = ["#ff4d6d","#ffb703","#3ddc97","#4cc9f0","#7c5cff","#ff8fab","#f4a261","#90e0ef"];
const AVATARS = ["🧙","🦊","🐸","🐼","🐱","🐶","👾","🤖","👻","🐲","🦄","🧠"]; // must match the client picker

const MIN_TURN_MS = 3000;   // absolute floor for very short words
const TIMER_STEP_MS = 200;  // V3: pressure ramps slower after correct passes
const TICK_MS = 150;        // server heartbeat for bomb-timer broadcasts

// V3 difficulty fairness tuning.
const LONG_WORD_START = 5;             // words longer than this earn extra spelling time
const LONG_WORD_BONUS_MS = 450;        // extra time per letter after LONG_WORD_START
const DOUBLE_WORD_BONUS_MS = 1200;     // extra time when chaos asks for more than one word
const MAX_PRESSURE_RATIO = 0.35;       // later rounds can speed up, but never erase all fairness time
const WRONG_LOCK_PASSES = 2;           // after a miss, correct passes pay this off before difficulty moves
const EXPLOSION_LOCK_PASSES = 4;       // after a boom, stay in the current tier longer
const EXPLOSION_EASE = 0.10;           // one boom makes upcoming words/timers about 10% easier
const MAX_MISTAKE_EASE = 0.30;         // repeated booms can help, but not make the game trivial
const EASE_DECAY_PER_CORRECT = 0.025;  // ease fades only after successful spelling

const rand = a => a[Math.floor(Math.random() * a.length)];
const rrange = (a, b) => a + Math.random() * (b - a);
const now = () => Date.now();
function roomCode() { return Array.from({ length: 4 }, () => rand("ABCDEFGHJKMNPQRSTUVWXYZ".split(""))).join(""); }

/* ---------------- room store ---------------- */
const rooms = new Map(); // code -> room

function newRoom(code) {
  return {
    code, hostId: null,
    players: [],           // {id,name,color,hearts,alive,ghost}
    settings: { hearts: 3, turnStyle: "passed", bombTimer: "mostly",
      growth: "normal", chaos: "normal", category: "normal", ghosts: true, streamerMode: false },
    running: false, round: 1, tier: 0, passes: 0, roundPasses: 0, holder: -1,
    difficultyProgress: 0, mistakeLock: 0, mistakeEase: 0,
    turn: null,             // {playerId,words,wordIdx,totalMs,deadline,started,repeatUsed,chaos} — THE single bomb timer
    es: null,               // Everyone Spells round: {word,answers:Map,deadline}
    spectators: [],         // {id,name} — watch-only sockets that joined after the game started
    eliminationOrder: [],
    duelAnnounced: false,
    tickHandle: null
  };
}
function pub(room) {
  // player-safe snapshot (never leak the current word to non-holders)
  return {
    code: room.code, hostId: room.hostId, running: room.running,
    settings: room.settings, round: room.round, tier: TIERS[room.tier],
    holder: room.holder, players: room.players.map(p => ({
      id: p.id, name: p.name, avatar: p.avatar, color: p.color, hearts: p.hearts, alive: p.alive, ghost: p.ghost
    })),
    spectatorCount: room.spectators.length,
    spectators: room.spectators.map(s => ({ name: s.name }))
  };
}
function broadcastRoom(room) { io.to(room.code).emit("room_update", pub(room)); }
function sys(room, text, cls) { io.to(room.code).emit("feed", { text, cls }); }
function sanitizePreviewText(text) {
  return String(text || "")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 24);
}
function clearTypingPreview(room) {
  io.to(room.code).emit("typing_preview", { playerId: null, name: "", text: "" });
}
function alivePlayers(room) { return room.players.filter(p => p.alive); }
function nextAlive(room, fromId) {
  const ids = room.players.map(p => p.id);
  const from = ids.indexOf(fromId);
  for (let s = 1; s <= ids.length; s++) {
    const p = room.players[(from + s) % ids.length];
    if (p.alive) return p.id;
  }
  return fromId;
}
function playerById(room, id) { return room.players.find(p => p.id === id); }

/* ---------------- turn timer ----------------
   One timer per turn drives the explosion. It starts at the tier's base
   time and shrinks a little with each successful pass THIS round to ramp
   pressure, but is always clamped to MIN_TURN_MS so nobody ever gets an
   unfairly short (or zero) window to answer. */
function wordTimerBonusMs(words) {
  const list = Array.isArray(words) ? words : (words ? [words] : []);
  const totalLetters = list.reduce((sum, w) => sum + String(w || "").replace(/[^a-z0-9]/gi, "").length, 0);
  const longWordBonus = Math.max(0, totalLetters - LONG_WORD_START) * LONG_WORD_BONUS_MS;
  const multiWordBonus = Math.max(0, list.length - 1) * DOUBLE_WORD_BONUS_MS;
  return longWordBonus + multiWordBonus;
}
function computeTurnMs(room, words = []) {
  const base = TIER_TIME[room.tier] * 1000;
  const lengthBonus = wordTimerBonusMs(words);
  const raw = base + lengthBonus;
  const pressure = Math.min(room.roundPasses * TIMER_STEP_MS, Math.round(raw * MAX_PRESSURE_RATIO));
  const eased = Math.round((raw - pressure) * (1 + (room.mistakeEase || 0)));
  const wordAwareFloor = MIN_TURN_MS + Math.round(lengthBonus * 0.45);
  return Math.max(wordAwareFloor, eased);
}

/* ---------------- word pool ---------------- */
function effectiveWordTier(room) {
  // A bomb explosion adds about a 10% chance that the next pick comes from one tier easier.
  // This lets the game ease up without instantly dropping the displayed difficulty tier.
  if (room.tier > 0 && Math.random() < (room.mistakeEase || 0)) return room.tier - 1;
  return room.tier;
}
function pickWords(room, n) {
  const tier = effectiveWordTier(room);
  const category = WORDS[room.settings.category] || WORDS.normal;
  const pool = category[tier] || WORDS.normal[tier] || WORDS.normal[room.tier];
  const out = [];
  while (out.length < n) { const w = rand(pool); if (!out.includes(w) || pool.length < 2) out.push(w); }
  return out;
}
function maybeChaos(room) {
  if (room.round < 2) return null;
  if (Math.random() >= CHAOS_CHANCE[room.settings.chaos]) return null;
  return rand(CHAOS_EVENTS);
}
function levelUp(room, reason) {
  if (room.tier < 3) { room.tier++; room.difficultyProgress = 0; sys(room, `📈 Difficulty up: ${TIERS[room.tier]}. ${reason || ""}`, "boom"); }
}
function difficultyThreshold(room) {
  return GROWTH[room.settings.growth] + room.tier * 2;
}
function rewardCorrectSpell(room) {
  room.passes++;
  room.roundPasses++;
  if (room.mistakeEase) room.mistakeEase = Math.max(0, room.mistakeEase - EASE_DECAY_PER_CORRECT);

  // If someone recently missed or exploded, keep the lobby in this tier longer.
  if (room.mistakeLock > 0) {
    room.mistakeLock--;
    return;
  }

  room.difficultyProgress++;
  if (room.difficultyProgress >= difficultyThreshold(room)) {
    levelUp(room, "The lobby is spelling cleanly.");
  }
}
function punishMistake(room, exploded = false) {
  const setback = exploded ? 3 : 2;
  room.difficultyProgress = Math.max(0, (room.difficultyProgress || 0) - setback);
  room.mistakeLock = Math.max(room.mistakeLock || 0, exploded ? EXPLOSION_LOCK_PASSES : WRONG_LOCK_PASSES);
  if (exploded) room.mistakeEase = Math.min(MAX_MISTAKE_EASE, (room.mistakeEase || 0) + EXPLOSION_EASE);
}

/* =====================================================================
   TURN FLOW (Passed Bomb + Hot Seat share this; Everyone Spells is separate)
   ===================================================================== */
function startTurn(room, playerId, turnMsOverride) {
  if (!room.running) return;
  const p = playerById(room, playerId);
  if (!p || !p.alive) return;
  room.holder = playerId;
  const chaos = maybeChaos(room);
  const words = pickWords(room, chaos && chaos.id === "double" ? 2 : 1);
  let totalMs = turnMsOverride != null ? turnMsOverride : computeTurnMs(room, words);
  if (chaos && chaos.id === "speed") totalMs = Math.max(computeTurnMs(room, words) * 0.65, Math.round(totalMs * 0.6));
  totalMs = Math.round(totalMs);
  room.turn = {
    playerId, words, wordIdx: 0,
    totalMs, deadline: null, started: false, repeatUsed: false, chaos: chaos ? chaos.id : null
  };

  clearTypingPreview(room);
  broadcastRoom(room);
  io.to(room.code).emit("turn_start", {
    playerId, name: p.name, wordLength: room.turn.words[0].length,
    tier: TIERS[room.tier], round: room.round, chaos: chaos ? chaos.label : null,
    turnTime: totalMs / 1000
  });
  if (chaos) sys(room, `🌀 CHAOS: ${chaos.label}`, "boom");

  const afterFakeout = () => speakToHolder(room);
  if (chaos && chaos.id === "fakeout") {
    io.to(room.code).emit("fakeout", true);
    setTimeout(() => { if (room.turn && room.turn.playerId === playerId) { io.to(room.code).emit("fakeout", false); afterFakeout(); } }, 1400);
  } else afterFakeout();
}

function speakToHolder(room) {
  const t = room.turn; if (!t) return;
  const word = t.words[t.wordIdx];
  // V3: the spoken prompt is shared with the whole lobby so everyone can react.
  io.to(room.code).emit("speak_word", { word, volume: t.chaos === "whisper" ? 0.25 : 1, robot: t.chaos === "robot" });
  io.to(room.code).emit("word_hint", { length: word.length, part: t.words.length > 1 ? t.wordIdx + 1 : 0 });
  t.started = true;
  t.deadline = now() + t.totalMs;                // <-- the ONE deadline that can trigger an explosion
  io.to(room.code).emit("typing_open", { deadline: t.deadline, playerId: t.playerId });
  // Authoritative "fuse lit" zero-tick: every client starts the turn with a
  // full bar driven by the server, not by a local guess. Mirrors the ticker's
  // payload shape so the bombTimer visibility setting is respected.
  io.to(room.code).emit("fuse", {
    frac: 0,
    seconds: room.settings.bombTimer === "visible" ? t.totalMs / 1000 : null,
    label: room.settings.bombTimer === "mostly" ? "stable" : null,
    warn: null
  });
}

function submitAnswer(room, socketId, guess) {
  const t = room.turn;
  if (!t || t.playerId !== socketId || !t.started) return;
  const p = playerById(room, socketId);
  const word = t.words[t.wordIdx];
  guess = (guess || "").trim().toLowerCase();

  if (guess === word.toLowerCase()) {
    if (t.wordIdx < t.words.length - 1) {          // double-word chaos: same timer window, next word
      t.wordIdx++; t.started = false;
      io.to(room.code).emit("feed", { text: `✅ ${p.name} nailed word 1… one more!`, cls: "good" });
      io.to(room.code).emit("sfx", { name: "correct", streak: 1 });
      speakToHolder(room);
      return;
    }
    const msLeft = Math.max(0, (t.deadline || now()) - now()); // how close to the boom the pass was (clutch moments)
    p.streak = (p.streak || 0) + 1; p.best = Math.max(p.best || 0, p.streak);
    io.to(room.code).emit("turn_result", { type: "correct", playerId: p.id, msLeft });
    io.to(room.code).emit("sfx", { name: "correct", streak: p.streak });
    sys(room, `✅ ${p.name} spelled "${word}" — ${rand(PRAISE)}${p.streak >= 3 ? ` 🔥x${p.streak}` : ""}`, "good");
    endTurn(room);
    passBombCorrect(room);                          // correct spell: pass on, no explosion, timer ramps up
  } else {
    p.streak = 0;                                   // wrong spelling: drain the timer to 0 and explode now
    t.started = false;
    clearTypingPreview(room);
    const roast = rand(ROASTS);
    io.to(room.code).emit("turn_result", { type: "wrong", playerId: p.id });
    io.to(room.code).emit("fuse", { frac: 1, seconds: 0, label: "BOOM", warn: "BOOM!" });
    io.to(room.code).emit("sfx", { name: "wrong" });
    io.to(room.code).emit("explosion_reveal", { type: "wrong", name: p.name, guess: guess || "(nothing)", word, roast });
    explodeBomb(room, `❌ ${p.name} wrote "${escapeHtml(guess || "(nothing)")}" — it was "${word}". ${roast}`);
  }
}

function timeoutTurn(room) {
  const t = room.turn; if (!t) return;
  const p = playerById(room, t.playerId);
  p.streak = 0;
  t.started = false;
  clearTypingPreview(room);
  const word = t.words[t.wordIdx];
  const roast = rand(ROASTS);
  io.to(room.code).emit("turn_result", { type: "timeout", playerId: p.id });
  io.to(room.code).emit("fuse", { frac: 1, seconds: 0, label: "BOOM", warn: "BOOM!" });
  io.to(room.code).emit("explosion_reveal", { type: "timeout", name: p.name, guess: "(nothing)", word, roast });
  explodeBomb(room, `⏰ ${p.name} ${rand(TIMEOUT_LINES)} It was "${word}". ${roast}`);
}

function endTurn(room) { if (room.turn) room.turn.started = false; io.to(room.code).emit("typing_close"); clearTypingPreview(room); }

/* pick who the bomb goes to next, per turn style (Passed Bomb / Hot Seat) */
function pickNextHolder(room) {
  if (room.settings.turnStyle === "hotseat") {
    const alive = alivePlayers(room);
    const pool = alive.length > 1 ? alive.filter(p => p.id !== room.holder) : alive;
    const next = rand(pool).id;
    sys(room, `🎲 The bomb spins… and picks ${playerById(room, next).name}!`, "boom");
    return next;
  }
  return nextAlive(room, room.holder);
}

/* generic pass with no pressure change — used when a turn is aborted (e.g. holder disconnects) */
function passBomb(room) {
  if (!room.running) return;
  io.to(room.code).emit("typing_close");
  clearTypingPreview(room);
  const next = pickNextHolder(room);
  setTimeout(() => startTurn(room, next), 700);
}

/* successful spell: ramp pressure for THIS round, then pass with the new (shorter, floor-clamped) timer */
function passBombCorrect(room) {
  rewardCorrectSpell(room);                                       // V3: difficulty rises only after clean spelling
  if (!room.running) return;
  const next = pickNextHolder(room);
  setTimeout(() => startTurn(room, next), 700);
}

/* ---------------- hearts / elimination / explosion ---------------- */
function loseHeart(room, p, msg) {
  p.hearts = Math.max(0, p.hearts - 1);
  if (msg) sys(room, msg, "bad");
  io.to(room.code).emit("hit", { playerId: p.id, hearts: p.hearts });
  if (p.hearts <= 0) {
    p.alive = false; room.eliminationOrder.push(p.id);
    if (room.settings.ghosts) { p.ghost = true; sys(room, `👻 ${p.name} is out — now haunting the lobby!`, "ghost"); }
    else sys(room, `💀 ${p.name} is eliminated!`, "bad");
  }
  broadcastRoom(room);
  const alive = alivePlayers(room);
  if (alive.length <= (room.players.length === 1 ? 0 : 1)) { gameOver(room); return; }
  if (alive.length === 2 && !room.duelAnnounced) { room.duelAnnounced = true; io.to(room.code).emit("sfx", { name: "duel" }); sys(room, "⚔️ FINAL DUEL — two spellers remain!", "boom"); }
}

function explodeBomb(room, message) {
  if (!room.running || !room.turn) return;       // <-- guard: already exploded / turn already resolved
  const holderId = room.turn.playerId;
  const p = playerById(room, holderId);
  room.turn = null;                              // clear FIRST so no other path can fire a second explosion
  io.to(room.code).emit("typing_close");
  clearTypingPreview(room);
  io.to(room.code).emit("sfx", { name: "explosion" });
  io.to(room.code).emit("boom", { playerId: holderId });
  if (message) sys(room, message, "bad");
  sys(room, `💥 KABOOM! The bomb exploded in ${p.name}'s hands!`, "boom");
  loseHeart(room, p, null);                      // <-- exactly one heart lost per explosion
  if (!room.running) return;                     // game may have just ended (elimination/winner)
  punishMistake(room, true);                         // V3: explosions ease difficulty instead of raising it
  room.round++;
  room.roundPasses = 0;                          // fresh round: timer pressure resets to base
  sys(room, "📉 Boom penalty: next words ease up and difficulty progression slows.", "bad");
  const alive = alivePlayers(room);
  const nextP = rand(alive);
  sys(room, `💣 Round ${room.round}! The bomb lands on ${nextP.name}…`, "boom");
  io.to(room.code).emit("sfx", { name: "roundStart" });
  setTimeout(() => startTurn(room, nextP.id), 1200);
}

function gameOver(room) {
  room.running = false; endTurn(room);
  stopTicker(room);
  const winner = alivePlayers(room)[0] || null;
  const order = [...(winner ? [winner.id] : []), ...room.eliminationOrder.slice().reverse()];
  const standings = order.map(id => { const pl = playerById(room, id); return { name: pl.name, color: pl.color }; });
  io.to(room.code).emit("game_over", { winnerName: winner ? winner.name : "Nobody", standings });
  broadcastRoom(room);
}

/* =====================================================================
   EVERYONE SPELLS — same word, secret simultaneous answers, big reveal
   ===================================================================== */
function startEveryoneRound(room) {
  if (!room.running) return;
  clearTypingPreview(room);
  const chaos = maybeChaos(room);
  const word = pickWords(room, 1)[0];
  let totalMs = computeTurnMs(room, [word]);
  if (chaos && chaos.id === "speed") totalMs = Math.round(Math.max(computeTurnMs(room, [word]) * 0.65, totalMs * 0.6));
  room.es = { word, answers: new Map(), deadline: now() + totalMs, chaos: chaos ? chaos.id : null, totalMs };
  broadcastRoom(room);
  io.to(room.code).emit("es_round_start", { round: room.round, tier: TIERS[room.tier], turnTime: totalMs / 1000, chaos: chaos ? chaos.label : null });
  if (chaos) sys(room, `🌀 CHAOS: ${chaos.label}`, "boom");
  // V3: one shared lobby prompt; everyone hears what is being spelled.
  io.to(room.code).emit("speak_word", { word, volume: chaos === "whisper" ? 0.25 : 1, robot: chaos === "robot" });
  io.to(room.code).emit("typing_open", { deadline: room.es.deadline, everyone: true });
  setTimeout(() => resolveEveryoneRound(room), totalMs + 50);
}
function esSubmit(room, socketId, guess) {
  if (!room.es) return;
  const p = playerById(room, socketId); if (!p || !p.alive) return;
  if (!room.es.answers.has(socketId)) room.es.answers.set(socketId, (guess || "").trim().toLowerCase());
}
function resolveEveryoneRound(room) {
  if (!room.es || !room.running) return;
  const { word } = room.es;
  const results = [];
  alivePlayers(room).forEach(p => {
    const guess = room.es.answers.get(p.id);
    const correct = guess === word.toLowerCase();
    results.push({ name: p.name, guess: guess || "(no answer)", correct });
    if (!correct) { p.streak = 0; loseHeart(room, p, `❌ ${p.name} wrote "${escapeHtml(guess || "(nothing)")}" — ${rand(ROASTS)}`); }
    else { p.streak = (p.streak || 0) + 1; sys(room, `✅ ${p.name} spelled it — ${rand(PRAISE)}`, "good"); }
  });
  io.to(room.code).emit("es_reveal", { word, results });
  io.to(room.code).emit("typing_close");
  const anyWrong = results.some(r => !r.correct);
  const allCorrect = results.length > 0 && results.every(r => r.correct);
  if (anyWrong) punishMistake(room, false);
  if (allCorrect) rewardCorrectSpell(room);
  room.es = null; room.round++;
  if (!room.running) return;
  setTimeout(() => startEveryoneRound(room), 2600);
}

/* ---------------- server tick: bomb-timer pressure + the one explosion trigger ---------------- */
function startTicker(room) {
  stopTicker(room);
  room.tickHandle = setInterval(() => {
    if (!room.running) return;
    const t = room.turn;
    if (room.settings.turnStyle !== "everyone" && t && t.started && t.deadline) {
      const elapsed = t.totalMs - (t.deadline - now());
      const frac = Math.max(0, Math.min(1, elapsed / t.totalMs));
      io.to(room.code).emit("fuse", {
        frac,
        seconds: room.settings.bombTimer === "visible" ? Math.max(0, (t.deadline - now()) / 1000) : null,
        label: room.settings.bombTimer === "mostly" ? (frac < .4 ? "stable" : frac < .7 ? "warm" : frac < .9 ? "HOT" : "CRITICAL") : null,
        warn: frac > .85 ? rand(WARNINGS) : null
      });
      if (now() >= t.deadline) timeoutTurn(room);  // <-- the ONLY place a timeout-explosion is triggered
    }
  }, TICK_MS);
}
function stopTicker(room) { if (room.tickHandle) clearInterval(room.tickHandle); room.tickHandle = null; }

function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }

/* =====================================================================
   SOCKET WIRING
   ===================================================================== */
io.on("connection", socket => {
  let roomCodeRef = null;

  socket.on("create_room", ({ name, avatar }) => {
    let code; do { code = roomCode(); } while (rooms.has(code));
    const room = newRoom(code); rooms.set(code, room);
    joinRoom(socket, room, name, true, avatar);
  });

  socket.on("join_room", ({ code, name, avatar }) => {
    const room = rooms.get((code || "").toUpperCase());
    if (!room) return socket.emit("error_msg", "Room not found. Check the code and try again.");
    if (room.running) return joinSpectator(socket, room, name);   // late arrivals watch live instead of bouncing
    if (room.players.length >= 8) return socket.emit("error_msg", "Room is full (8 players max).");
    if (room.players.some(p => p.name.toLowerCase() === (name || "").trim().toLowerCase()))
      return socket.emit("error_msg", "That name is taken in this room.");
    joinRoom(socket, room, name, false, avatar);
  });

  function joinRoom(socket, room, name, isHost, avatar) {
    roomCodeRef = room.code; socket.join(room.code);
    const player = { id: socket.id, name: (name || "Player").trim().slice(0, 12) || "Player",
      avatar: AVATARS.includes(avatar) ? avatar : AVATARS[0],
      color: COLORS[room.players.length % COLORS.length], hearts: room.settings.hearts,
      alive: true, ghost: false, streak: 0, best: 0 };
    room.players.push(player);
    if (isHost) room.hostId = socket.id;
    socket.emit("joined", { code: room.code, you: socket.id });
    broadcastRoom(room);
    sys(room, `👋 ${player.name} joined the lobby.`);
  }

  function joinSpectator(socket, room, name) {
    if (room.spectators.length >= 20) return socket.emit("error_msg", "Spectator seats are full for this room.");
    roomCodeRef = room.code; socket.join(room.code);
    const spec = { id: socket.id, name: (name || "Guest").trim().slice(0, 12) || "Guest" };
    room.spectators.push(spec);
    socket.emit("joined", { code: room.code, you: socket.id, spectator: true });
    broadcastRoom(room);
    sys(room, `👀 ${spec.name} is watching.`);
  }

  socket.on("update_settings", settings => {
    const room = rooms.get(roomCodeRef); if (!room || room.hostId !== socket.id || room.running) return;
    Object.assign(room.settings, settings);
    room.players.forEach(p => p.hearts = room.settings.hearts);
    broadcastRoom(room);
  });

  socket.on("start_game", () => {
    const room = rooms.get(roomCodeRef); if (!room || room.hostId !== socket.id || room.running) return;
    if (room.players.length < 1) return;
    room.players.forEach(p => { p.hearts = room.settings.hearts; p.alive = true; p.ghost = false; p.streak = 0; });
    room.running = true; room.round = 1; room.passes = 0; room.roundPasses = 0; room.difficultyProgress = 0; room.mistakeLock = 0; room.mistakeEase = 0; room.eliminationOrder = []; room.duelAnnounced = false;
    room.tier = room.settings.growth === "evil" ? 1 : 0;
    startTicker(room);
    io.to(room.code).emit("sfx", { name: "roundStart" });
    if (room.settings.turnStyle === "everyone") {
      sys(room, "📢 EVERYONE SPELLS — same word, secret answers, big reveal.", "boom");
      broadcastRoom(room);
      setTimeout(() => startEveryoneRound(room), 900);
    } else {
      const first = rand(alivePlayers(room)).id;
      if (room.settings.turnStyle === "hotseat") sys(room, "🎲 HOT SEAT — the bomb picks a random victim every time.", "boom");
      sys(room, `💣 Round 1! The bomb lands on ${playerById(room, first).name}…`, "boom");
      broadcastRoom(room);
      setTimeout(() => startTurn(room, first), 900);
    }
  });

  socket.on("submit_answer", ({ text }) => {
    const room = rooms.get(roomCodeRef); if (!room || !room.running) return;
    if (room.settings.turnStyle === "everyone") esSubmit(room, socket.id, text);
    else submitAnswer(room, socket.id, text);
  });

  socket.on("typing_preview", ({ text }) => {
    const room = rooms.get(roomCodeRef); const t = room && room.turn;
    if (!room || !room.running || !t || t.playerId !== socket.id || !t.started) return;
    const p = playerById(room, socket.id); if (!p || !p.alive) return;
    const clean = sanitizePreviewText(text);
    io.to(room.code).emit("typing_preview", { playerId: socket.id, name: p.name, text: clean });
  });

  socket.on("request_repeat", () => {
    const room = rooms.get(roomCodeRef); const t = room && room.turn;
    if (!t || t.playerId !== socket.id || t.repeatUsed || !t.started || t.chaos === "norepeat") return;
    t.repeatUsed = true;
    // Repeat is also lobby-wide so the group stays involved.
    io.to(room.code).emit("speak_word", { word: t.words[t.wordIdx], volume: t.chaos === "whisper" ? 0.25 : 1, robot: t.chaos === "robot" });
  });

  socket.on("ghost_power", ({ type }) => {
    const room = rooms.get(roomCodeRef); if (!room || !room.running) return;
    const p = playerById(room, socket.id); if (!p || !p.ghost) return;
    if (type === "boo") { io.to(room.code).emit("sfx", { name: "spooky" }); sys(room, `👻 ${p.name} ${rand(GHOST_WHISPERS)}`, "ghost"); }
    else if (type === "fake") { io.to(room.code).emit("sfx", { name: "explosion" }); io.to(room.code).emit("boom", { fake: true }); sys(room, `💥 …that was a FAKE explosion. ${p.name} is giggling.`, "ghost"); }
    else if (type === "shake") { io.to(room.code).emit("rattle"); sys(room, `🫨 ${p.name} rattles the bomb!`, "ghost"); }
    else if (type === "emoji") sys(room, `${p.name} reacts: ${rand(GHOST_EMOJI)}${rand(GHOST_EMOJI)}${rand(GHOST_EMOJI)}`, "ghost");
  });

  socket.on("play_again", () => {
    const room = rooms.get(roomCodeRef); if (!room || room.hostId !== socket.id) return;
    room.running = false; broadcastRoom(room);
  });

  socket.on("disconnect", () => {
    const room = rooms.get(roomCodeRef); if (!room) return;
    const sIdx = room.spectators.findIndex(s => s.id === socket.id);
    if (sIdx !== -1) {
      const [gone] = room.spectators.splice(sIdx, 1);
      sys(room, `👀 ${gone.name} stopped watching.`);
      broadcastRoom(room);
      return;
    }
    const idx = room.players.findIndex(p => p.id === socket.id);
    if (idx === -1) return;
    const [left] = room.players.splice(idx, 1);
    sys(room, `👋 ${left.name} left.`);
    if (room.hostId === socket.id) room.hostId = room.players[0] ? room.players[0].id : null;
    if (room.players.length === 0) { stopTicker(room); rooms.delete(room.code); return; }
    if (room.running && room.turn && room.turn.playerId === socket.id) passBomb(room);
    broadcastRoom(room);
  });
});

server.listen(PORT, () => console.log(`SpellBomb online — listening on port ${PORT}`));
