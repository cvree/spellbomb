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
const TIER_TIME = [8, 6, 5, 4]; // seconds per turn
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
const GROWTH = { slow: 8, normal: 5, fast: 3, evil: 2 };
const CHAOS_CHANCE = { off: 0, low: .12, normal: .25, high: .45 };
const COLORS = ["#ff4d6d","#ffb703","#3ddc97","#4cc9f0","#7c5cff","#ff8fab","#f4a261","#90e0ef"];

const GRACE_MS = 3000;      // <-- pass grace: bomb can never explode within 3s of landing on someone
const TICK_MS = 150;        // server heartbeat for fuse pressure broadcasts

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
    settings: { hearts: 3, turnStyle: "passed", wrongRule: "stay", bombTimer: "mostly",
      growth: "normal", chaos: "normal", category: "normal", ghosts: true },
    running: false, round: 1, tier: 0, passes: 0, holder: -1,
    fuseStart: 0, fuseEnd: 0, fuseSpeed: 1,
    turn: null,             // {playerId,words,wordIdx,deadline,started,repeatUsed,chaos}
    es: null,               // Everyone Spells round: {word,answers:Map,deadline}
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
      id: p.id, name: p.name, color: p.color, hearts: p.hearts, alive: p.alive, ghost: p.ghost
    }))
  };
}
function broadcastRoom(room) { io.to(room.code).emit("room_update", pub(room)); }
function sys(room, text, cls) { io.to(room.code).emit("feed", { text, cls }); }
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

/* ---------------- fuse ---------------- */
function newFuse(room) {
  const dur = rrange(26, 44) * (1 - room.tier * 0.14) * 1000;
  room.fuseStart = now(); room.fuseEnd = now() + dur; room.fuseSpeed = 1;
}
function extendForGrace(room) {
  if (room.fuseEnd - now() < GRACE_MS) room.fuseEnd = now() + GRACE_MS; // <-- the actual grace mechanic
}

/* ---------------- word pool ---------------- */
function pickWords(room, n) {
  const pool = (WORDS[room.settings.category] || WORDS.normal)[room.tier] || WORDS.normal[room.tier];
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
  if (room.tier < 3) { room.tier++; sys(room, `📈 Difficulty up: ${TIERS[room.tier]}. ${reason || ""}`, "boom"); }
}

/* =====================================================================
   TURN FLOW (Passed Bomb + Hot Seat share this; Everyone Spells is separate)
   ===================================================================== */
function startTurn(room, playerId) {
  if (!room.running) return;
  const p = playerById(room, playerId);
  if (!p || !p.alive) return;
  room.holder = playerId;
  extendForGrace(room);                          // <-- grace applied the moment the bomb lands
  const chaos = maybeChaos(room);
  room.turn = {
    playerId, words: pickWords(room, chaos && chaos.id === "double" ? 2 : 1), wordIdx: 0,
    deadline: null, started: false, repeatUsed: false, chaos: chaos ? chaos.id : null
  };
  if (chaos && chaos.id === "speed") room.fuseSpeed = 1.9;

  broadcastRoom(room);
  io.to(room.code).emit("turn_start", {
    playerId, name: p.name, wordLength: room.turn.words[0].length,
    tier: TIERS[room.tier], round: room.round, chaos: chaos ? chaos.label : null,
    turnTime: TIER_TIME[room.tier]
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
  // only the current holder receives the actual word; everyone else gets length only
  io.to(t.playerId).emit("speak_word", { word, volume: t.chaos === "whisper" ? 0.25 : 1, robot: t.chaos === "robot" });
  io.to(room.code).emit("word_hint", { length: word.length, part: t.words.length > 1 ? t.wordIdx + 1 : 0 });
  t.started = true;
  t.deadline = now() + TIER_TIME[room.tier] * 1000;
  io.to(room.code).emit("typing_open", { deadline: t.deadline, playerId: t.playerId });
}

function submitAnswer(room, socketId, guess) {
  const t = room.turn;
  if (!t || t.playerId !== socketId || !t.started) return;
  const p = playerById(room, socketId);
  const word = t.words[t.wordIdx];
  guess = (guess || "").trim().toLowerCase();

  if (guess === word.toLowerCase()) {
    if (t.wordIdx < t.words.length - 1) {          // double-word chaos
      t.wordIdx++; t.started = false;
      io.to(room.code).emit("feed", { text: `✅ ${p.name} nailed word 1… one more!`, cls: "good" });
      io.to(room.code).emit("sfx", { name: "correct", streak: 1 });
      speakToHolder(room);
      return;
    }
    p.streak = (p.streak || 0) + 1; p.best = Math.max(p.best || 0, p.streak);
    io.to(room.code).emit("sfx", { name: "correct", streak: p.streak });
    sys(room, `✅ ${p.name} spelled "${word}" — ${rand(PRAISE)}${p.streak >= 3 ? ` 🔥x${p.streak}` : ""}`, "good");
    room.passes++;
    if (room.passes % GROWTH[room.settings.growth] === 0) levelUp(room, "The words are getting harder…");
    endTurn(room);
    passBomb(room);
  } else {
    p.streak = 0;
    failTurn(room, p, `❌ ${p.name} wrote "${escapeHtml(guess || "(nothing)")}" — it was "${word}". ${rand(ROASTS)}`);
  }
}

function timeoutTurn(room) {
  const t = room.turn; if (!t) return;
  const p = playerById(room, t.playerId);
  p.streak = 0;
  failTurn(room, p, `⏰ ${p.name} ${rand(TIMEOUT_LINES)} It was "${t.words[t.wordIdx]}". ${rand(ROASTS)}`);
}

function failTurn(room, p, msg) {
  io.to(room.code).emit("sfx", { name: "wrong" });
  loseHeart(room, p, msg);
  endTurn(room);
  if (!room.running) return;
  if (!p.alive) { passBomb(room); return; }
  if (room.settings.wrongRule === "pass") { passBomb(room); return; }
  setTimeout(() => startTurn(room, p.id), 1000);   // bomb stays — new word, same victim
}

function endTurn(room) { if (room.turn) room.turn.started = false; io.to(room.code).emit("typing_close"); }

function passBomb(room) {
  if (!room.running) return;
  let next;
  if (room.settings.turnStyle === "hotseat") {
    const alive = alivePlayers(room);
    const pool = alive.length > 1 ? alive.filter(p => p.id !== room.holder) : alive;
    next = rand(pool).id;
    sys(room, `🎲 The bomb spins… and picks ${playerById(room, next).name}!`, "boom");
  } else next = nextAlive(room, room.holder);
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

function explodeBomb(room) {
  if (!room.running) return;
  const p = playerById(room, room.holder);
  endTurn(room); room.turn = null;
  io.to(room.code).emit("sfx", { name: "explosion" });
  io.to(room.code).emit("boom");
  room.round++;
  sys(room, `💥 KABOOM! The bomb exploded in ${p.name}'s hands!`, "boom");
  loseHeart(room, p, null);
  if (!room.running) return;
  levelUp(room, "Explosions make it angrier.");
  newFuse(room);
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
  const chaos = maybeChaos(room);
  const word = pickWords(room, 1)[0];
  room.es = { word, answers: new Map(), deadline: now() + TIER_TIME[room.tier] * 1000, chaos: chaos ? chaos.id : null };
  broadcastRoom(room);
  io.to(room.code).emit("es_round_start", { round: room.round, tier: TIERS[room.tier], turnTime: TIER_TIME[room.tier], chaos: chaos ? chaos.label : null });
  if (chaos) sys(room, `🌀 CHAOS: ${chaos.label}`, "boom");
  // send the word to every alive player individually (their own TTS)
  alivePlayers(room).forEach(p => io.to(p.id).emit("speak_word", { word, volume: chaos === "whisper" ? 0.25 : 1, robot: chaos === "robot" }));
  io.to(room.code).emit("typing_open", { deadline: room.es.deadline, everyone: true });
  setTimeout(() => resolveEveryoneRound(room), TIER_TIME[room.tier] * 1000 + 50);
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
  room.es = null; room.round++; room.passes++;
  if (room.passes % GROWTH[room.settings.growth] === 0) levelUp(room, "The words are getting harder…");
  if (!room.running) return;
  setTimeout(() => startEveryoneRound(room), 2600);
}

/* ---------------- server tick: fuse pressure + timeouts ---------------- */
function startTicker(room) {
  stopTicker(room);
  room.tickHandle = setInterval(() => {
    if (!room.running) return;
    if (room.settings.turnStyle !== "everyone" && room.fuseEnd) {
      if (room.fuseSpeed > 1) room.fuseEnd -= (room.fuseSpeed - 1) * TICK_MS;
      const frac = Math.min(1, (now() - room.fuseStart) / (room.fuseEnd - room.fuseStart));
      io.to(room.code).emit("fuse", {
        frac,
        seconds: room.settings.bombTimer === "visible" ? Math.max(0, (room.fuseEnd - now()) / 1000) : null,
        label: room.settings.bombTimer === "mostly" ? (frac < .4 ? "stable" : frac < .7 ? "warm" : frac < .9 ? "HOT" : "CRITICAL") : null,
        warn: frac > .85 ? rand(WARNINGS) : null
      });
      if (now() >= room.fuseEnd) explodeBomb(room);
    }
    if (room.turn && room.turn.started && now() >= room.turn.deadline) timeoutTurn(room);
  }, TICK_MS);
}
function stopTicker(room) { if (room.tickHandle) clearInterval(room.tickHandle); room.tickHandle = null; }

function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }

/* =====================================================================
   SOCKET WIRING
   ===================================================================== */
io.on("connection", socket => {
  let roomCodeRef = null;

  socket.on("create_room", ({ name }) => {
    let code; do { code = roomCode(); } while (rooms.has(code));
    const room = newRoom(code); rooms.set(code, room);
    joinRoom(socket, room, name, true);
  });

  socket.on("join_room", ({ code, name }) => {
    const room = rooms.get((code || "").toUpperCase());
    if (!room) return socket.emit("error_msg", "Room not found. Check the code and try again.");
    if (room.running) return socket.emit("error_msg", "That game already started — ask the host for a new room.");
    if (room.players.length >= 8) return socket.emit("error_msg", "Room is full (8 players max).");
    if (room.players.some(p => p.name.toLowerCase() === (name || "").trim().toLowerCase()))
      return socket.emit("error_msg", "That name is taken in this room.");
    joinRoom(socket, room, name, false);
  });

  function joinRoom(socket, room, name, isHost) {
    roomCodeRef = room.code; socket.join(room.code);
    const player = { id: socket.id, name: (name || "Player").trim().slice(0, 12) || "Player",
      color: COLORS[room.players.length % COLORS.length], hearts: room.settings.hearts,
      alive: true, ghost: false, streak: 0, best: 0 };
    room.players.push(player);
    if (isHost) room.hostId = socket.id;
    socket.emit("joined", { code: room.code, you: socket.id });
    broadcastRoom(room);
    sys(room, `👋 ${player.name} joined the lobby.`);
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
    room.running = true; room.round = 1; room.passes = 0; room.eliminationOrder = []; room.duelAnnounced = false;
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
      newFuse(room);
      broadcastRoom(room);
      setTimeout(() => startTurn(room, first), 900);
    }
  });

  socket.on("submit_answer", ({ text }) => {
    const room = rooms.get(roomCodeRef); if (!room || !room.running) return;
    if (room.settings.turnStyle === "everyone") esSubmit(room, socket.id, text);
    else submitAnswer(room, socket.id, text);
  });

  socket.on("request_repeat", () => {
    const room = rooms.get(roomCodeRef); const t = room && room.turn;
    if (!t || t.playerId !== socket.id || t.repeatUsed || !t.started || t.chaos === "norepeat") return;
    t.repeatUsed = true;
    socket.emit("speak_word", { word: t.words[t.wordIdx], volume: t.chaos === "whisper" ? 0.25 : 1, robot: t.chaos === "robot" });
  });

  socket.on("ghost_power", ({ type }) => {
    const room = rooms.get(roomCodeRef); if (!room || !room.running) return;
    const p = playerById(room, socket.id); if (!p || !p.ghost) return;
    if (type === "boo") { io.to(room.code).emit("sfx", { name: "spooky" }); sys(room, `👻 ${p.name} ${rand(GHOST_WHISPERS)}`, "ghost"); }
    else if (type === "fake") { io.to(room.code).emit("sfx", { name: "explosion" }); io.to(room.code).emit("boom"); sys(room, `💥 …that was a FAKE explosion. ${p.name} is giggling.`, "ghost"); }
    else if (type === "shake") { io.to(room.code).emit("rattle"); sys(room, `🫨 ${p.name} rattles the bomb!`, "ghost"); }
    else if (type === "emoji") sys(room, `${p.name} reacts: ${rand(GHOST_EMOJI)}${rand(GHOST_EMOJI)}${rand(GHOST_EMOJI)}`, "ghost");
  });

  socket.on("play_again", () => {
    const room = rooms.get(roomCodeRef); if (!room || room.hostId !== socket.id) return;
    room.running = false; broadcastRoom(room);
  });

  socket.on("disconnect", () => {
    const room = rooms.get(roomCodeRef); if (!room) return;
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
