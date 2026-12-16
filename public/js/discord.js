"use strict";
/* =====================================================================
   SpellBomb inside Discord — the client bridge (window.SBDiscord)
   =====================================================================
   This file is the ONLY part of the client that knows Discord exists. It
   loads before game.js, answers a handful of questions synchronously (are
   we in Discord? where does the socket connect? what is the real public
   URL of the game?), and does the slow, asynchronous part — the SDK
   handshake and OAuth — in the background.

   THE IMPORTANT IDEA: there is no "Discord version" of SpellBomb. It is the
   same page, the same game.js, the same Socket.IO protocol and the same
   rooms. A player in a Discord voice channel and a player on the website
   sit in the same lobby, with the same 4-letter code, and the game cannot
   tell them apart. Everything below exists to get an Activity player to
   that ordinary room without making them type a name or read out a code.

   HOW IT RUNS
     · On the website: DISCORD.active is false, nothing is loaded, nothing
       is fetched, and the whole file costs one `if`.
     · In Discord: the page URL carries ?frame_id=… (Discord puts it there),
       which is how we know, synchronously, before the socket is created.

   WHY THE SOCKET PATH CHANGES
     Discord serves the Activity from <app id>.discordsays.com and proxies
     it here. The documented way to reach our own backend through that proxy
     is a "/.proxy" path prefix, so the socket connects to /.proxy/socket.io
     instead of /socket.io. The server strips that prefix back off (see
     PROXY_PREFIX in server.js), so both spellings reach the same server and
     nothing else in the app has to care.

   The SDK itself is the official @discord/embedded-app-sdk, served straight
   out of node_modules as an ES module tree at /vendor/discord-sdk/. It is
   pulled in with a dynamic import() that only ever runs inside Discord — a
   player on the website never downloads a byte of it.
   ===================================================================== */
(function (window) {
  const params = new URLSearchParams(location.search);

  /* Discord's own handshake parameter. The SDK requires it and throws
     without it, which makes it the honest test for "is this an Activity?"
     — better than sniffing the referrer or the ancestor origin, both of
     which a browser can withhold. */
  const FRAME_ID = params.get("frame_id");
  const ACTIVE = !!FRAME_ID;

  const PROXY = "/.proxy";
  /* Every request the Activity makes to its own backend goes through here.
     On the website it is the identity function, so callers can use it
     unconditionally and stay readable. */
  function url(p) { return ACTIVE ? PROXY + p : p; }

  const state = {
    /** True when running inside a Discord Activity. Synchronous, safe at load. */
    active: ACTIVE,
    /** Resolved once the handshake + OAuth finish; null until then. */
    user: null,
    /** The signed identity this server issued for that user. */
    identity: null,
    /** One launch of the Activity in one voice channel. The lobby key. */
    instanceId: params.get("instance_id") || null,
    channelId: null,
    guildId: null,
    /** The game's real public address, from /api/discord/config (SITE_URL). */
    siteUrl: null,
    /** Set when the handshake failed, for an honest message on screen. */
    error: null,
    sdk: null
  };

  /* Socket.IO options. Synchronous because game.js opens its socket at load
     — the connection is up long before OAuth finishes, which is fine: the
     identity is presented afterwards, over the socket that is already there. */
  function socketOptions() {
    return ACTIVE ? { path: PROXY + "/socket.io" } : {};
  }

  /* Where a link should point for somebody who is NOT inside this Activity.
     location.origin inside Discord is the proxy domain and is useless to a
     friend on the web, so the server's SITE_URL wins whenever it is known. */
  function publicOrigin() {
    return state.siteUrl || location.origin;
  }

  /* Open a link the way the platform expects. Inside an Activity a plain
     navigation would replace the game with the linked page and there is no
     back button — Discord's openExternalLink hands it to the real browser
     instead. */
  function openLink(href) {
    const abs = /^https?:/i.test(href) ? href : publicOrigin() + href;
    if (state.sdk && state.sdk.commands && state.sdk.commands.openExternalLink) {
      state.sdk.commands.openExternalLink({ url: abs }).catch(() => {});
      return true;
    }
    return false;
  }

  /* ---------------- the handshake ----------------
     Runs once, on demand, and every caller shares the same promise.

     1. /api/discord/config  — is this deploy set up for Discord, and with
        which application id? Asked of our own server rather than hardcoded,
        so the same client works against any deployment.
     2. new DiscordSDK(clientId).ready() — the postMessage handshake with the
        Discord client that wraps this iframe.
     3. commands.authorize() — shows the consent screen (once, ever, per
        user) and returns a one-time code.
     4. POST /api/discord/token — our server turns that code into an access
        token using the client secret, then tells us who this is and signs a
        statement to that effect.
     5. commands.authenticate() — hands the access token back to Discord,
        which is what actually marks the Activity as authorized.

     Any failure resolves rather than rejects: the game still works, the
     player just has to type a name and a room code like on the website. A
     broken Activity that still plays beats a blank screen. */
  let bootPromise = null;
  function ready() {
    if (!ACTIVE) return Promise.resolve(null);
    if (bootPromise) return bootPromise;
    /* The deadline is not paranoia. sdk.ready() is a postMessage handshake
       with whatever is hosting this iframe, and a promise that waits for a
       reply that is never coming has no natural end — a real Discord client
       answers in milliseconds, but a stale iframe, a blocked frame, or a
       ?frame_id= left on a URL somebody bookmarked would otherwise leave the
       player watching "Connecting to Discord…" forever. Losing the race means
       falling back to the ordinary home screen, which still plays the game. */
    const deadline = new Promise((_, reject) =>
      setTimeout(() => reject(new Error("Discord didn't answer in time.")), 15000));
    bootPromise = Promise.race([boot(), deadline]).catch(err => {
      state.error = (err && err.message) || String(err);
      console.warn("[discord] activity setup failed:", state.error);
      return null;
    });
    return bootPromise;
  }

  async function boot() {
    const cfg = await fetch(url("/api/discord/config")).then(r => r.json());
    state.siteUrl = cfg.siteUrl || null;
    if (!cfg.enabled || !cfg.clientId || !cfg.sdkUrl) {
      throw new Error("This server has no Discord application configured.");
    }

    const mod = await import(url(cfg.sdkUrl));
    const sdk = new mod.DiscordSDK(cfg.clientId);
    state.sdk = sdk;
    await sdk.ready();

    state.instanceId = sdk.instanceId || state.instanceId;
    state.channelId = sdk.channelId || null;
    state.guildId = sdk.guildId || null;

    /* A WebGL background and a bomb that animates for a whole match: worth
       asking for. Advisory — Discord may say no, and nothing depends on it. */
    if (sdk.commands.encourageHardwareAcceleration) {
      sdk.commands.encourageHardwareAcceleration().catch(() => {});
    }

    const { code } = await sdk.commands.authorize({
      client_id: cfg.clientId,
      response_type: "code",
      state: "",
      prompt: "none",             // don't re-prompt somebody who already said yes
      scope: cfg.scopes || ["identify", "rpc.activities.write"]
    });

    const res = await fetch(url("/api/discord/token"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code })
    });
    if (!res.ok) throw new Error("The server could not complete Discord sign-in.");
    const auth = await res.json();

    await sdk.commands.authenticate({ access_token: auth.access_token });

    state.user = auth.user || null;
    state.identity = auth.identity || null;
    return state;
  }

  /* ---------------- the friends list ----------------
     Discord's own invite sheet: one tap, pick friends or a channel, and they
     get a card that drops them straight into this Activity instance. Far
     better than pasting a link inside Discord. Resolves false when the SDK
     is not up (website, or a handshake that failed) so callers can fall back
     to copy-the-link. Needs no extra OAuth scope. */
  async function invite() {
    if (!state.sdk || !state.sdk.commands || !state.sdk.commands.openInviteDialog) return false;
    try { await state.sdk.commands.openInviteDialog(); return true; }
    catch (e) { return false; }
  }

  /* ---------------- "Playing SpellBomb" ----------------
     The line under a player's name in the member list and on their profile
     ("In the lobby · 3 of 8"). Rich Presence needs the rpc.activities.write
     scope, which the server asks for alongside identify. Cosmetic and
     fire-and-forget: identical calls are skipped (room_update arrives many
     times a second during a match) and any failure is swallowed, because a
     status line must never be able to break the game. */
  let lastStatus = "";
  const startedAt = Math.floor(Date.now() / 1000);
  function setStatus(info) {
    if (!state.sdk || !state.user || !state.sdk.commands || !state.sdk.commands.setActivity) return;
    const activity = {
      type: 0,
      details: String(info.details || "").slice(0, 128) || undefined,
      state: String(info.state || "").slice(0, 128) || undefined,
      timestamps: { start: startedAt },
      assets: { large_image: "spellbomb", large_text: "SpellBomb" }
    };
    if (info.partySize && info.partyMax) {
      activity.party = { id: state.instanceId || undefined, size: [info.partySize, info.partyMax] };
    }
    const key = JSON.stringify([activity.details, activity.state, activity.party && activity.party.size]);
    if (key === lastStatus) return;
    lastStatus = key;
    state.sdk.commands.setActivity({ activity }).catch(() => {});
  }

  window.SBDiscord = {
    get active() { return state.active; },
    get user() { return state.user; },
    get identity() { return state.identity; },
    get instanceId() { return state.instanceId; },
    get error() { return state.error; },
    get sdk() { return state.sdk; },
    socketOptions, publicOrigin, openLink, url, ready, invite, setStatus
  };
})(window);
