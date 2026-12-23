"use strict";
/* =====================================================================
   SBFog — the living fog, drawn directly in WebGL

   The fog is one full-screen rectangle and one fragment shader. It used to
   arrive through Vanta, which needs three.js: 628 KB of 3D engine downloaded,
   parsed and kept in memory to draw two triangles. This file is the same
   shader (Vanta's FOG, MIT, by Teng Bao; noise after Morgan McGuire) with the
   engine taken out, so the picture is the same and the weight is not.

   It also decides how hard to work. Three levels plus a still frame:

     level     draws/s   samples per CSS px   octaves of noise
     0 full      30           0.5                  6
     1 light     24           0.34                 5
     2 low       15           0.25                 4
     3 still      0           0.25                 4

   A device starts at the level its hardware suggests, and steps DOWN if the
   page is measurably missing frames while the fog runs. It never steps back
   up in the same visit: a background that keeps changing its mind is worse
   than one that is a little plainer.

   SBFog.create(el, options) -> { setOptions, pause, resume, destroy, level }
   It throws if WebGL is unavailable; the page's CSS gradient is the fallback.
   ===================================================================== */
window.SBFog = (() => {
  const LEVELS = [
    { fps: 30, samples: 0.5,  octaves: 6 },
    { fps: 24, samples: 0.34, octaves: 5 },
    { fps: 15, samples: 0.25, octaves: 4 },
    { fps: 0,  samples: 0.25, octaves: 4 }
  ];
  const STILL = LEVELS.length - 1;

  const VERT = "attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}";
  /* fbm() drops its finest octaves on the lighter levels. Each one skipped is
     replaced by its average (noise averages 0.5), so the fog keeps the same
     brightness and only loses grain too fine to see at that resolution. */
  const FRAG = `
precision highp float;
uniform vec2 iResolution;
uniform float iTime, blurFactor, zoom, octaves;
uniform vec3 baseColor, lowlightColor, midtoneColor, highlightColor;
float random(vec2 s){ return fract(sin(dot(s, vec2(0.129898,0.78233)))*437.585453123); }
float noise(vec2 s){
  vec2 i=floor(s), f=fract(s);
  float a=random(i), b=random(i+vec2(1.,0.)), c=random(i+vec2(0.,1.)), d=random(i+vec2(1.,1.));
  vec2 u=f*f*(3.-2.*f);
  return mix(a,b,u.x)+(c-a)*u.y*(1.-u.x)+(d-b)*u.x*u.y;
}
const mat2 rot=mat2(0.87758256,0.47942554,-0.47942554,0.87758256);
float fbm(vec2 s){
  float v=0., a=blurFactor;
  for(int i=0;i<6;++i){
    if(float(i)<octaves) v+=a*noise(s); else v+=a*.5;
    s=rot*s*2.+vec2(100.);
    a*=1.-blurFactor;
  }
  return v;
}
void main(){
  vec2 st=gl_FragCoord.xy/iResolution.xy*3.;
  st.x*=.7*iResolution.x/iResolution.y;
  st*=zoom;
  vec2 q=vec2(fbm(st),fbm(st+vec2(1.)));
  vec2 r=vec2(fbm(st+q+vec2(1.7,9.2)+.15*iTime),fbm(st+q+vec2(8.3,2.8)+.126*iTime));
  float f=fbm(st+r);
  vec3 c=mix(baseColor,lowlightColor,clamp(f*f*4.,0.,1.));
  c=mix(c,midtoneColor,clamp(length(q),0.,1.));
  c=mix(c,highlightColor,clamp(r.x,0.,1.));
  gl_FragColor=vec4(mix(baseColor,c,f*f*f+.6*f*f+.5*f),1.);
}`;

  const COLORS = ["baseColor", "lowlightColor", "midtoneColor", "highlightColor"];
  const NUMBERS = ["blurFactor", "zoom"];

  /* Where this device starts. Every signal here is optional in some browser,
     so each one only ever argues for LESS work. */
  function startLevel() {
    const n = /** @type {any} */ (navigator);
    const conn = n.connection || {};
    if (conn.saveData || (n.deviceMemory && n.deviceMemory <= 2) || (n.hardwareConcurrency && n.hardwareConcurrency <= 2)) return 2;
    const touch = window.matchMedia && matchMedia("(pointer:coarse)").matches;
    if (touch || (n.hardwareConcurrency && n.hardwareConcurrency <= 4)) return 1;
    return 0;
  }

  function create(el, options) {
    const canvas = document.createElement("canvas");
    canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%";
    const gl = /** @type {WebGLRenderingContext|null} */ (canvas.getContext("webgl", {
      alpha: false, antialias: false, depth: false, stencil: false, powerPreference: "low-power"
    }));
    if (!gl) throw new Error("WebGL unavailable");

    const opts = { speed: 1, zoom: 1, blurFactor: 0.6, ...options };
    let level = startLevel();
    let u = {}, time = 0, prev = 0, timer = 0, raf = 0;
    let paused = false, dead = false, lost = false, w = 0, h = 0;

    function shader(type, src) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s);
      return s;
    }
    function setup() {
      const prog = gl.createProgram();
      gl.attachShader(prog, shader(gl.VERTEX_SHADER, VERT));
      gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, FRAG));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        throw new Error("fog shader: " + (gl.getProgramInfoLog(prog) || "did not link"));
      }
      gl.useProgram(prog);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      const at = gl.getAttribLocation(prog, "p");
      gl.enableVertexAttribArray(at);
      gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
      u = {};
      [...COLORS, ...NUMBERS, "iResolution", "iTime", "octaves"].forEach(n => { u[n] = gl.getUniformLocation(prog, n); });
      applyOptions(); applySize();
    }
    function applyOptions() {
      for (const n of COLORS) {
        const c = opts[n] || 0;
        gl.uniform3f(u[n], ((c >> 16) & 255) / 255, ((c >> 8) & 255) / 255, (c & 255) / 255);
      }
      for (const n of NUMBERS) gl.uniform1f(u[n], opts[n]);
    }
    function applySize() {
      w = Math.max(200, el.offsetWidth); h = Math.max(200, el.offsetHeight);
      const s = LEVELS[level].samples;
      canvas.width = Math.round(w * s); canvas.height = Math.round(h * s);
      gl.viewport(0, 0, canvas.width, canvas.height);
      // Clouds are sized in physical pixels, as they always have been: the
      // number of samples spent on them must not change how big they are.
      const dpr = window.devicePixelRatio || 1;
      gl.uniform2f(u.iResolution, canvas.width / dpr, canvas.height / dpr);
      gl.uniform1f(u.octaves, LEVELS[level].octaves);
    }

    function draw() {
      if (dead || lost) return;
      const now = performance.now();
      // A long gap (hidden tab, a pause) must not make the clouds jump.
      if (prev) time += Math.min(now - prev, 90) / 1000 * (opts.speed || 1);
      prev = now;
      gl.uniform1f(u.iTime, time);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    /* Sleep, then ask for one frame. A bare requestAnimationFrame loop that
       skips frames still wakes the page on every refresh: 120 times a second
       on a ProMotion phone, to draw 24. */
    function tick() {
      raf = 0;
      if (dead || paused) return;
      draw();
      // In a match every redraw of the background recomposites the board on
      // top of it. Eyes are on the word, so anything below "full" gives way.
      const fps = opts.inMatch && level > 0 ? Math.min(15, LEVELS[level].fps) : LEVELS[level].fps;
      if (fps) timer = setTimeout(() => { timer = 0; raf = requestAnimationFrame(tick); }, Math.max(0, 1000 / fps - 12));
    }
    function wake() { if (!dead && !paused && !timer && !raf) { prev = 0; raf = requestAnimationFrame(tick); } }

    /* ---- is this device keeping up? ----
       A short burst of consecutive frames every few seconds. Two slow bursts
       in a row (typical frame over 24 ms, so under ~42 fps) means drop a
       level; one alone is just a screen change or a chest opening. */
    let slow = 0, probeTimer = 0;
    function probe() {
      probeTimer = 0;
      if (dead) return;
      if (paused || level === STILL || document.hidden) { armProbe(); return; }
      const gaps = []; let last = 0;
      const step = t => {
        if (dead) return;
        if (last) gaps.push(t - last);
        last = t;
        if (gaps.length < 14) { requestAnimationFrame(step); return; }
        gaps.sort((a, b) => a - b);
        slow = gaps[7] > 24 ? slow + 1 : 0;
        if (slow >= 2) { slow = 0; setLevel(level + 1); }
        armProbe();
      };
      requestAnimationFrame(step);
    }
    function armProbe() { if (!dead && !probeTimer && level < STILL) probeTimer = setTimeout(probe, 3000); }
    function setLevel(n) {
      level = Math.max(0, Math.min(STILL, n));
      if (lost) return;
      applySize(); draw(); wake();
    }

    let sizeRaf = 0;
    function onResize() {
      if (sizeRaf) return;
      sizeRaf = requestAnimationFrame(() => {
        sizeRaf = 0;
        if (dead || lost) return;
        // A phone's address bar sliding away changes the height by a few dozen
        // pixels over and over. The canvas is stretched by CSS, so let it.
        if (el.offsetWidth === w && Math.abs(el.offsetHeight - h) < 130) return;
        applySize(); draw();
      });
    }
    canvas.addEventListener("webglcontextlost", e => { e.preventDefault(); lost = true; });
    canvas.addEventListener("webglcontextrestored", () => {
      lost = false;
      try { setup(); draw(); wake(); } catch (e) { /* the CSS gradient is underneath */ }
    });

    el.appendChild(canvas);
    try { setup(); } catch (e) { canvas.remove(); throw e; }
    window.addEventListener("resize", onResize, { passive: true });
    draw(); wake(); armProbe();

    return {
      setOptions(o) {
        Object.assign(opts, o);
        if (dead || lost) return;
        applyOptions();
        if (paused || level === STILL) draw();   // nothing else is going to repaint it
      },
      pause() { paused = true; clearTimeout(timer); timer = 0; if (raf) cancelAnimationFrame(raf); raf = 0; },
      resume() { if (!paused) return; paused = false; wake(); },
      destroy() {
        dead = true;
        clearTimeout(timer); clearTimeout(probeTimer);
        if (raf) cancelAnimationFrame(raf);
        window.removeEventListener("resize", onResize);
        const ext = gl.getExtension("WEBGL_lose_context"); if (ext) ext.loseContext();   // give the GPU memory back now
        canvas.remove();
      },
      level: () => level
    };
  }
  return { create, startLevel, LEVELS };
})();
