/* =====================================================================
   SPELLBOMB — studio word voice (client)

   Plays the server's pre-recorded word clips (see lib/voice.js). The server
   sends a `say` token with each word; this fetches /api/voice/say/<token>
   in the player's chosen voice and plays it through one reused <audio>
   element, which iOS lets us keep using once a tap has unlocked it.

   Choice is stored in localStorage "spellbomb_studio_voice": a voice id
   ("aria", "michael", "emma") or "device" for the browser's own voice.
   ===================================================================== */
(function(){
  "use strict";
  const KEY = "spellbomb_studio_voice";
  // 0.05 s of silent MP3: played inside the first tap so later plays are allowed.
  const SILENT = "data:audio/mpeg;base64,//NExAAAAANIAAAAAExBTUUzLjEwMFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVTEFNRTMu//NExFMAAANIAAAAADEwMFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVTEFNRTMu//NExKYAAANIAAAAADEwMFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//NExKwAAANIAAAAAFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV//NExKwAAANIAAAAAFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV";
  let el = null, catalogue = null, loading = null, unlocked = false, playToken = 0;

  function audio(){
    if (!el) {
      el = new Audio();
      el.preload = "auto";
      el.setAttribute("playsinline", "");
    }
    return el;
  }
  function load(){
    if (catalogue) return Promise.resolve(catalogue);
    if (!loading) loading = fetch("/api/voice/voices").then(r => r.ok ? r.json() : null)
      .then(j => { catalogue = (j && Array.isArray(j.voices)) ? j : { voices: [], default: null, samples: [] }; return catalogue; })
      .catch(() => { catalogue = { voices: [], default: null, samples: [] }; return catalogue; });
    return loading;
  }
  function stored(){ try { return localStorage.getItem(KEY) || ""; } catch (e) { return ""; } }
  /* The voice id to fetch with ("" = server default). */
  function voiceId(){
    const s = stored();
    if (s && s !== "device" && catalogue && catalogue.voices.some(v => v.id === s)) return s;
    return (catalogue && catalogue.default) || "aria";
  }
  /* true = the player wants the studio voice (the default for everyone). */
  function enabled(){
    if (stored() === "device") return false;
    return !catalogue || catalogue.voices.length > 0;
  }
  function choice(){ const s = stored(); return s || ((catalogue && catalogue.default) || "aria"); }
  function setChoice(v){ try { localStorage.setItem(KEY, v); } catch (e) {} }
  function isSample(word){ return !!(catalogue && catalogue.samples && catalogue.samples.includes(String(word || "").toLowerCase())); }

  function unlock(){
    if (unlocked) return;
    try {
      const a = audio();
      a.src = SILENT; a.volume = 0;
      const p = a.play();
      if (p && p.then) p.then(() => { unlocked = true; }).catch(() => {});
      else unlocked = true;
    } catch (e) {}
  }
  function stop(){
    playToken++;
    if (el) { try { el.pause(); } catch (e) {} }
  }

  /* Plays one clip. Resolves true once audio is actually playing, false if it
     could not (no clip, network, autoplay refused). onEnd fires either way
     after a successful start, when the clip finishes or is interrupted. */
  function play({ say = null, sample = null, voice = null, volume = 1, rate = 1, robot = false, onEnd = null } = {}){
    const mine = ++playToken;
    const v = voice || voiceId();
    const url = say ? "/api/voice/say/" + encodeURIComponent(say) + "?v=" + encodeURIComponent(v)
              : sample ? "/api/voice/sample/" + encodeURIComponent(v) + "/" + encodeURIComponent(String(sample).toLowerCase())
              : null;
    if (!url) return Promise.resolve(false);
    const a = audio();
    try { a.pause(); } catch (e) {}
    return new Promise(resolve => {
      let settled = false;
      const done = ok => { if (settled) return; settled = true; resolve(ok); };
      const finish = () => { a.onended = a.onerror = a.onpause = null; if (onEnd) try { onEnd(); } catch (e) {} };
      a.onerror = () => { if (mine !== playToken) return; a.onerror = null; done(false); };
      a.src = url;
      // Robot chaos: slower and lower, pitch allowed to drop with the speed.
      const r = robot ? 0.72 : Math.max(0.5, Math.min(2, rate || 1));
      try { a.preservesPitch = !robot; a.mozPreservesPitch = !robot; a.webkitPreservesPitch = !robot; } catch (e) {}
      a.defaultPlaybackRate = r; a.playbackRate = r;
      a.volume = Math.max(0, Math.min(1, volume));
      const p = a.play();
      const started = () => {
        if (mine !== playToken) return done(false);
        a.playbackRate = r;
        a.onended = finish;
        a.onpause = () => { if (!a.ended) finish(); };
        done(true);
      };
      if (p && p.then) p.then(started).catch(() => done(false));
      else started();
      // Never hang a turn on a slow network.
      setTimeout(() => { if (!settled && mine === playToken) { playToken++; try { a.pause(); } catch (e) {} } done(false); }, 4000);
    });
  }

  window.WordVoice = { load, enabled, choice, setChoice, voiceId, isSample, unlock, stop, play,
    get voices(){ return catalogue ? catalogue.voices : []; } };
  load();
})();
