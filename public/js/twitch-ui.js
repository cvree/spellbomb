"use strict";
/* =====================================================================
   TWITCH CHAT — the client.

   Two surfaces, both painted from what the server says and nothing else:

     · THE LOBBY BAR (#twitchBar) — host-only. Type a channel, press Seat
       chat, and the audience sits down as a player. Shows whether the
       stream connection is live.
     · THE CHAT DOCK (#chatDock) — on the board. When the bomb is chat's it
       is a live vote: the top three spellings racing each other, the voter
       count, and a big LOCKED IN stamp. On anybody else's turn it is the
       crowd: a BOOM-vs-SAFE tug of war.

   Loaded after game.js and shares its globals (socket, ROOM, IS_HOST,
   IS_SPECTATOR, $, escapeHtml, AudioFX, toast) — the same arrangement as
   word-rush.js.
   ===================================================================== */
(function () {
  if (typeof socket === "undefined") return;
  const el = id => document.getElementById(id);
  const esc = s => (typeof escapeHtml === "function" ? escapeHtml(s) : String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])));
  const play = (name, opts) => { try { AudioFX.play(name, opts); } catch (e) {} };

  /* ---------------- the lobby bar ---------------- */
  const STATUS_WORDS = { connecting: "connecting…", reconnecting: "reconnecting…", live: "live — chat can play", idle: "waiting…" };
  function paintBar(state) {
    const bar = el("twitchBar"); if (!bar || !state) return;
    const tw = state.twitch;
    const host = typeof IS_HOST !== "undefined" && IS_HOST && !(typeof IS_SPECTATOR !== "undefined" && IS_SPECTATOR);
    // Everybody sees that chat is seated (the roster says so); only the host
    // sees the controls, and only between matches.
    const show = host && !state.running && (tw || state.players.length < 8);
    bar.style.display = show ? "" : "none";
    document.body.classList.toggle("has-twitch", !!tw);
    const form = el("twitchForm"), live = el("twitchLive");
    if (form) form.hidden = !!tw;
    if (live) live.hidden = !tw;
    if (tw) {
      el("twitchChan").textContent = tw.channel;
      el("twitchStatus").textContent = STATUS_WORDS[tw.status] || tw.status;
      const dot = el("twitchDot"); if (dot) dot.dataset.status = tw.status;
    }
  }
  el("twitchForm")?.addEventListener("submit", e => {
    e.preventDefault();
    const v = (el("twitchChannel").value || "").trim();
    if (!v) { el("twitchChannel").focus(); return; }
    play("ui_click_hi", { vol: .4 });
    socket.emit("twitch_link", { channel: v });
    try { localStorage.setItem("spellbomb_twitch", v); } catch (e2) {}
  });
  el("twitchUnlink")?.addEventListener("click", () => { play("ui_toggle_off", { vol: .35 }); socket.emit("twitch_unlink"); });
  try { const saved = localStorage.getItem("spellbomb_twitch"); if (saved && el("twitchChannel")) el("twitchChannel").value = saved; } catch (e) {}

  // The Stream room door lands you in a lobby with the channel box ready.
  socket.on("joined", ({ host } = {}) => {
    if (typeof STREAM_DOOR === "undefined" || !STREAM_DOOR) return;
    STREAM_DOOR = false;
    if (!host) return;
    setTimeout(() => {
      const box = el("twitchChannel"); if (!box) return;
      box.closest(".twitch-bar")?.classList.add("beckon");
      try { box.focus(); box.select(); } catch (e) {}
    }, 350);
  });

  function paintStreamJoin(state) {
    const box = el("streamJoin"); if (!box || !state) return;
    const on = !!state.twitch;
    box.hidden = !on;
    if (!on) return;
    let site = location.host;
    try { const link = el("shareLink") && el("shareLink").value; if (link) site = new URL(link).host; } catch (e) {}
    el("streamJoinSite").textContent = site;
    el("streamJoinCode").textContent = state.code || "----";
  }
  let wasLinked = false;
  socket.on("room_update", state => {
    paintBar(state);
    paintStreamJoin(state);
    const linked = !!(state && state.twitch);
    if (linked && !wasLinked) { play("rare_unlock", { vol: .35 }); }
    wasLinked = linked;
    if (state && !state.running) hideDock();
  });

  /* ---------------- the chat dock ---------------- */
  let mode = null;              // "vote" | "pulse" | null
  let pulseFor = null;
  let lastPulse = null;
  function dock() { return el("chatDock"); }
  function showDock(m) {
    const d = dock(); if (!d) return;
    mode = m; d.hidden = false;
    d.classList.toggle("is-vote", m === "vote");
    d.classList.toggle("is-pulse", m === "pulse");
    d.classList.remove("locked");
    el("chatDockPulse").hidden = m !== "pulse";
    el("chatDockVotes").hidden = m !== "vote";
  }
  function hideDock() {
    const d = dock(); if (!d) return;
    d.hidden = true; mode = null; pulseFor = null; lastPulse = null;
    d.classList.remove("locked", "is-vote", "is-pulse");
  }
  function paintVotes(top, voters) {
    el("chatDockVoters").textContent = voters + (voters === 1 ? " vote" : " votes");
    const list = el("chatDockVotes"); if (!list) return;
    if (!top) { list.innerHTML = ""; return; }
    const max = Math.max(1, ...top.map(v => v.count));
    list.innerHTML = top.map((v, i) =>
      `<li class="cd-vote${i === 0 ? " lead" : ""}"><span class="cdv-word">${esc(v.text)}</span><span class="cdv-bar"><i style="width:${Math.round(v.count / max * 100)}%"></i></span><b class="cdv-n">${v.count}</b></li>`
    ).join("");
  }

  socket.on("chat_turn", () => {
    showDock("vote");
    el("chatDockTitle").textContent = "is spelling… type it in chat!";
    paintVotes([], 0);
    play("word_incoming", { vol: .45 });
  });

  socket.on("chat_votes", ({ mode: m, voters, top } = {}) => {
    if (m === "es") {
      // Everyone Spells: chat's answer is sealed like everybody's — a count only.
      showDock("vote");
      el("chatDockTitle").textContent = "has voted (sealed)";
      paintVotes(null, voters || 0);
      return;
    }
    if (mode !== "vote") showDock("vote");
    paintVotes(top || [], voters || 0);
    play("type_tick", { vol: .18 });
  });

  socket.on("chat_lock", ({ text, count, voters, first } = {}) => {
    const d = dock(); if (!d) return;
    showDock("vote");
    d.classList.add("locked");
    el("chatDockTitle").textContent = `LOCKED IN: “${text}”`;
    el("chatDockVoters").textContent = `${count}/${voters}` + (first ? ` · first: ${first}` : "");
    play("lobby_ready", { vol: .5 });
  });

  socket.on("chat_pulse", ({ playerId, boom, safe } = {}) => {
    if (mode === "vote") return;
    if (pulseFor !== playerId) showDock("pulse");
    pulseFor = playerId;
    lastPulse = { boom, safe };
    el("chatDockTitle").textContent = "is watching";
    el("chatDockVoters").textContent = (boom + safe) + " calling it";
    el("chatPulseBoom").textContent = boom;
    el("chatPulseSafe").textContent = safe;
    const total = Math.max(1, boom + safe);
    el("chatPulseFill").style.width = Math.round(boom / total * 100) + "%";
  });

  // A turn ending settles the crowd: did chat call it?
  socket.on("turn_result", ({ type } = {}) => {
    if (mode === "pulse" && lastPulse && (lastPulse.boom + lastPulse.safe) > 0) {
      const boomWon = type !== "correct";
      const right = boomWon ? lastPulse.boom > lastPulse.safe : lastPulse.safe > lastPulse.boom;
      el("chatDockTitle").textContent = right ? "CALLED IT 🔮" : "got it wrong 🤡";
      dock()?.classList.add("locked");
    }
    setTimeout(() => { if (mode === "pulse") hideDock(); }, 1600);
  });
  socket.on("turn_start", () => { if (mode === "vote") hideDock(); });
  socket.on("typing_close", () => { if (mode === "vote") setTimeout(() => { if (mode === "vote") hideDock(); }, 1800); });
  socket.on("es_round_start", () => hideDock());
  socket.on("game_over", () => hideDock());
  socket.on("back_to_lobby", () => hideDock());
})();
