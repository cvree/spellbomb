"use strict";
/* =====================================================================
   SPELLBOMB — Player Orb (public/js/player-orb.js)

   A small "magical game character identity" widget for the home screen:
   the currently selected avatar, rendered inside a floating glass orb.
   Sits between the tagline and the name input (see public/index.html).

   WHY VANILLA THREE.JS, NOT REACT THREE FIBER
   This app has no bundler and no React — every script is a classic
   <script> tag (see game.js's own header comment). react-three-fiber,
   drei and react-postprocessing all assume a React tree and a bundler;
   none apply here. three.js itself is already vendored at
   /vendor/three.min.js (fx.js lazy-loads it for the Vanta fog
   background), so the orb reuses that exact copy instead of shipping a
   second one — zero new dependencies.

   PROGRESSIVE ENHANCEMENT, NOT A GATE
   mount() always renders the cheap CSS/SVG orb FIRST (instant, no
   layout shift, fully accessible) and only upgrades to the WebGL scene
   once three.js has loaded AND the device looks capable — the swap is
   invisible because the CSS version never disappears until the WebGL
   canvas is already in the DOM. Any failure along the way (no WebGL,
   three.js fails to load, a lost context) just leaves the CSS orb in
   place — that IS this component's error boundary.

   Reduced motion, hidden tabs and off-screen orbs all stop the render
   loop; every geometry/material/texture/listener created here is
   disposed in destroy().
   ===================================================================== */
window.PlayerOrb = (() => {
  const reducedMotion = () => !!(window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches);
  const finePointer = () => !!(window.matchMedia && matchMedia("(hover:hover) and (pointer:fine)").matches);

  /* ---------------- pure, unit-testable decision logic ----------------
     No DOM writes, no WebGL, no THREE — just the rules that decide which
     renderer a given environment gets. Kept separate from the rendering
     code below so tests can pin the decision table without a real GPU. */
  function hasWebGL() {
    try {
      if (!window.WebGLRenderingContext) return false;
      const c = document.createElement("canvas");
      return !!(c.getContext("webgl") || c.getContext("experimental-webgl"));
    } catch (e) { return false; }
  }
  /** Cheap device heuristic — no detect-gpu dependency needed for three tiers. */
  function estimateTier(caps) {
    caps = caps || {};
    const cores = caps.cores != null ? caps.cores : (navigator.hardwareConcurrency || 4);
    const mem = caps.mem != null ? caps.mem : (navigator.deviceMemory || 4);
    const coarse = caps.coarse != null ? caps.coarse
      : !!(window.matchMedia && matchMedia("(pointer:coarse)").matches);
    const width = caps.width != null ? caps.width : (window.innerWidth || 1024);
    if (cores <= 2 || mem <= 2) return "low";
    if (coarse || cores <= 4 || mem <= 4 || width < 480) return "medium";
    return "high";
  }
  /** The single gate: does this environment get the CSS orb instead of WebGL? */
  function shouldUseFallback({ webgl, reduced, tier } = {}) {
    if (!webgl) return true;
    if (reduced) return true;
    if (tier === "low") return true;
    return false;
  }

  /* ---------------- shared: accessible label ---------------- */
  function labelFor(AV, avatarId) {
    if (!AV || !avatarId) return "Your player avatar";
    return AV.labelFor(avatarId, "selected — your player orb");
  }

  /* ---------------- CSS/SVG fallback renderer ----------------
     Also the initial state for EVERY mount, WebGL-capable or not — see
     the "progressive enhancement" note above. Reuses AV.createAvatarEl,
     so it renders the exact same artwork and accessible markup as the
     rest of the app (lobby cards, profile, the picker itself). */
  function mountFallback(container, avatarId) {
    const AV = window.SBAvatars;
    const root = document.createElement("div");
    root.className = "player-orb-css";

    const shadow = document.createElement("div");
    shadow.className = "player-orb-shadow";
    root.appendChild(shadow);

    const ring = document.createElement("div");
    ring.className = "player-orb-ring";
    root.appendChild(ring);

    for (let i = 0; i < 3; i++) {
      const s = document.createElement("span");
      s.className = "orb-spark orb-spark-" + i;
      s.setAttribute("aria-hidden", "true");
      ring.appendChild(s);
    }

    let art = null;
    if (AV) {
      art = AV.createAvatarEl({ avatarId, decorative: true, className: "player-orb-cssart" });
      ring.appendChild(art);
    }
    container.appendChild(root);

    function bump(cls) {
      ring.classList.remove(cls);
      void ring.offsetWidth; // restart the animation
      ring.classList.add(cls);
      ring.addEventListener("animationend", () => ring.classList.remove(cls), { once: true });
    }

    return {
      isFallback: true,
      setAvatar(id) {
        avatarId = id;
        if (art && AV) AV.updateAvatarEl(art, { avatarId, decorative: true, className: "player-orb-cssart" });
        bump("orb-pulse");
      },
      pulseSuccess() { bump("orb-pulse-strong"); },
      setActive() {},
      destroy() { root.remove(); }
    };
  }

  /* ---------------- WebGL renderer ---------------- */
  let threePromise = null;
  function loadThree() {
    if (window.THREE) return Promise.resolve(window.THREE);
    if (threePromise) return threePromise;
    threePromise = new Promise((resolve, reject) => {
      const existing = document.querySelector('script[src="/vendor/three.min.js"]');
      if (existing) {
        let tries = 0;
        const iv = setInterval(() => {
          if (window.THREE) { clearInterval(iv); resolve(window.THREE); }
          else if (++tries > 100) { clearInterval(iv); reject(new Error("three.min.js: timed out waiting for window.THREE")); }
        }, 50);
        return;
      }
      const s = document.createElement("script");
      s.src = "/vendor/three.min.js";
      s.onload = () => window.THREE ? resolve(window.THREE) : reject(new Error("three.min.js loaded but window.THREE is missing"));
      s.onerror = () => reject(new Error("failed to load /vendor/three.min.js"));
      document.head.appendChild(s);
    });
    return threePromise;
  }

  /* Pull the raw <symbol> markup already injected by avatars.js and turn
     it into a standalone image so it can become a canvas texture. A bare
     <use href="#id"> only resolves against symbols defined in the SAME
     document, which a detached texture canvas never has. */
  function avatarImage(AV, id) {
    return new Promise(resolve => {
      const sym = AV && AV.symbolFor(id);
      const spriteRoot = sym && document.getElementById("sbAvatarSprite");
      const node = spriteRoot && spriteRoot.querySelector("#" + sym);
      if (!node) return resolve(null);
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">' + node.innerHTML + "</svg>";
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
    });
  }
  function paintMedallion(ctx, size, img) {
    ctx.clearRect(0, 0, size, size);
    const grd = ctx.createRadialGradient(size * .35, size * .3, size * .04, size * .5, size * .5, size * .55);
    grd.addColorStop(0, "#2c1e4a"); grd.addColorStop(1, "#120a22");
    ctx.fillStyle = grd;
    ctx.beginPath(); ctx.arc(size / 2, size / 2, size / 2, 0, Math.PI * 2); ctx.fill();
    if (img) {
      const pad = size * .13;
      ctx.save();
      ctx.beginPath(); ctx.arc(size / 2, size / 2, size / 2 - pad * .3, 0, Math.PI * 2); ctx.clip();
      ctx.drawImage(img, pad, pad, size - pad * 2, size - pad * 2);
      ctx.restore();
    }
    ctx.strokeStyle = "rgba(255,255,255,.20)";
    ctx.lineWidth = size * .022;
    ctx.beginPath(); ctx.arc(size / 2, size / 2, size / 2 - size * .012, 0, Math.PI * 2); ctx.stroke();
  }

  const RIM_VERT = `
    varying vec3 vNormal;
    varying vec3 vViewPos;
    void main(){
      vNormal = normalize(normalMatrix * normal);
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      vViewPos = -mv.xyz;
      gl_Position = projectionMatrix * mv;
    }`;
  const RIM_FRAG = `
    varying vec3 vNormal;
    varying vec3 vViewPos;
    uniform vec3 colorA;
    uniform vec3 colorB;
    uniform float intensity;
    void main(){
      float fres = pow(1.0 - clamp(dot(normalize(vNormal), normalize(vViewPos)), 0.0, 1.0), 2.1);
      vec3 col = mix(colorA, colorB, fres);
      gl_FragColor = vec4(col, fres * 0.85 * intensity);
    }`;

  async function mountThree(container, avatarId, tier, onContextLost) {
    const THREE = await loadThree();
    const AV = window.SBAvatars;

    const root = document.createElement("div");
    root.className = "player-orb-three";
    const shadow = document.createElement("div");
    shadow.className = "player-orb-shadow";
    root.appendChild(shadow);
    const canvas = document.createElement("canvas");
    canvas.className = "player-orb-canvas";
    canvas.setAttribute("aria-hidden", "true");
    root.appendChild(canvas);

    const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: tier === "high", powerPreference: "low-power" });
    renderer.setClearColor(0x000000, 0);
    const dprCap = tier === "high" ? 2 : 1.5;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, dprCap));
    // Support both the modern ColorSpace API and the older Encoding API this
    // vendored three.js build actually ships (r15x-era: sRGBEncoding, not
    // SRGBColorSpace) — whichever the loaded build has.
    if (THREE.SRGBColorSpace) renderer.outputColorSpace = THREE.SRGBColorSpace;
    else if (THREE.sRGBEncoding) renderer.outputEncoding = THREE.sRGBEncoding;
    if (THREE.ACESFilmicToneMapping) { renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05; }

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 10);
    camera.position.set(0, 0, 3.2);

    scene.add(new THREE.AmbientLight(0x352a55, 0.7));
    const lightRig = [
      { color: 0xff5db1, pos: [-1.4, 1.1, 1.6], intensity: 1.4 },
      { color: 0x4cc9f0, pos: [1.6, -0.6, 1.2], intensity: 1.1 },
      { color: 0x7c5cff, pos: [0, -1.4, -1.6], intensity: 0.9 }
    ].map(l => {
      const light = new THREE.PointLight(l.color, l.intensity, 6);
      light.position.set(l.pos[0], l.pos[1], l.pos[2]);
      scene.add(light);
      return light;
    });

    const floatGroup = new THREE.Group();
    scene.add(floatGroup);

    const shellGeo = new THREE.IcosahedronGeometry(1, tier === "high" ? 2 : 1);
    const shellMat = new THREE.MeshPhysicalMaterial({
      color: 0x180f2c, transparent: true, opacity: tier === "high" ? 0.32 : 0.48,
      roughness: 0.25, metalness: 0.05, clearcoat: 1, clearcoatRoughness: 0.18,
      transmission: tier === "high" ? 0.55 : 0, thickness: 0.6, side: THREE.DoubleSide,
      depthWrite: false // a depth-writing transparent shell would fight the medallion's sort order and hide it
    });
    const shellMesh = new THREE.Mesh(shellGeo, shellMat);
    shellMesh.renderOrder = 1;
    floatGroup.add(shellMesh);

    const rimUniforms = {
      // alpha peaks where fres→1 (the silhouette), so colorB is what actually
      // reads — pink/magenta there, with the cooler colorA only tinting the
      // faint near-invisible center. Swapped from an earlier cut where cyan
      // ended up dominating the whole rim and pink never showed.
      colorA: { value: new THREE.Color(0x7c5cff) },
      colorB: { value: new THREE.Color(0xff5db1) },
      intensity: { value: 1 }
    };
    const rimMesh = new THREE.Mesh(
      new THREE.SphereGeometry(1.07, 32, 32),
      new THREE.ShaderMaterial({
        uniforms: rimUniforms, vertexShader: RIM_VERT, fragmentShader: RIM_FRAG,
        transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.BackSide
      })
    );
    rimMesh.renderOrder = 2;
    floatGroup.add(rimMesh);

    const medallionCanvas = document.createElement("canvas");
    medallionCanvas.width = medallionCanvas.height = 256;
    const medallionCtx = medallionCanvas.getContext("2d");
    paintMedallion(medallionCtx, 256, null);
    const medallionTex = new THREE.CanvasTexture(medallionCanvas);
    if (THREE.SRGBColorSpace) medallionTex.colorSpace = THREE.SRGBColorSpace;
    else if (THREE.sRGBEncoding) medallionTex.encoding = THREE.sRGBEncoding;
    const medallionMesh = new THREE.Mesh(
      // Opaque, not transparent: the medallion must always win the depth test
      // against the glass shell (which deliberately doesn't write depth — see
      // shellMat above) rather than being sorted into the same transparent
      // pass and disappearing behind it.
      new THREE.CircleGeometry(0.74, 40),
      new THREE.MeshBasicMaterial({ map: medallionTex })
    );
    medallionMesh.position.z = 0.08;
    medallionMesh.renderOrder = 0;
    floatGroup.add(medallionMesh);

    const sparkCount = tier === "high" ? 10 : 5;
    const sparkColors = [0xff5db1, 0x7c5cff, 0x4cc9f0];
    const sparksGroup = new THREE.Group();
    const sparkGeo = new THREE.SphereGeometry(0.035, 8, 8);
    for (let i = 0; i < sparkCount; i++) {
      const mesh = new THREE.Mesh(sparkGeo, new THREE.MeshBasicMaterial({ color: sparkColors[i % 3] }));
      mesh.userData = { angle: (i / sparkCount) * Math.PI * 2, radius: 1.15 + (i % 2) * 0.08, tiltPhase: i * 0.7, speed: 0.5 + (i % 3) * 0.15 };
      sparksGroup.add(mesh);
    }
    floatGroup.add(sparksGroup);

    async function updateMedallion(id) {
      const img = await avatarImage(AV, id);
      paintMedallion(medallionCtx, 256, img);
      medallionTex.needsUpdate = true;
    }
    updateMedallion(avatarId).catch(() => {});

    // ---- resize / visibility plumbing ----
    function resize() {
      const w = Math.max(1, container.clientWidth), h = Math.max(1, container.clientHeight);
      renderer.setSize(w, h, false);
      camera.aspect = w / h; camera.updateProjectionMatrix();
    }
    let ro = null;
    if ("ResizeObserver" in window) { ro = new ResizeObserver(resize); ro.observe(container); }
    resize();

    let visible = true, hiddenTab = document.hidden;
    let io = null;
    if ("IntersectionObserver" in window) {
      io = new IntersectionObserver(entries => { visible = !!(entries[0] && entries[0].isIntersecting); }, { threshold: 0.05 });
      io.observe(container);
    }
    const onVis = () => { hiddenTab = document.hidden; };
    document.addEventListener("visibilitychange", onVis);

    // ---- limited pointer parallax (desktop, fine pointer only) ----
    let targetTiltX = 0, targetTiltY = 0, tiltX = 0, tiltY = 0;
    let onPointerMove = null;
    if (finePointer()) {
      onPointerMove = e => {
        const r = container.getBoundingClientRect();
        const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
        const dx = (e.clientX - cx) / Math.max(1, window.innerWidth);
        const dy = (e.clientY - cy) / Math.max(1, window.innerHeight);
        targetTiltY = Math.max(-0.16, Math.min(0.16, dx * 0.6));
        targetTiltX = Math.max(-0.12, Math.min(0.12, dy * 0.6));
      };
      window.addEventListener("pointermove", onPointerMove, { passive: true });
    }

    let active = true, disposed = false, rafId = 0, lastT = 0, timeAcc = 0;
    function frame(now) {
      rafId = requestAnimationFrame(frame);
      if (!active || !visible || hiddenTab) { lastT = now; return; }
      const dt = Math.min(0.05, lastT ? (now - lastT) / 1000 : 0.016);
      lastT = now; timeAcc += dt;
      shellMesh.rotation.y += dt * 0.18;
      shellMesh.rotation.x += dt * 0.05;
      rimMesh.rotation.y = shellMesh.rotation.y * 0.6;
      sparksGroup.children.forEach(m => {
        const d = m.userData;
        const a = d.angle + timeAcc * d.speed;
        m.position.set(Math.cos(a) * d.radius, Math.sin(a * 1.3 + d.tiltPhase) * 0.25, Math.sin(a) * d.radius);
      });
      floatGroup.position.y = Math.sin(timeAcc * 0.9) * 0.045;
      tiltX += (targetTiltX - tiltX) * 0.06;
      tiltY += (targetTiltY - tiltY) * 0.06;
      floatGroup.rotation.x = tiltX;
      floatGroup.rotation.y = tiltY;
      renderer.render(scene, camera);
    }
    rafId = requestAnimationFrame(frame);

    let contextLostHandled = false;
    canvas.addEventListener("webglcontextlost", e => {
      // A lost/unrecoverable WebGL context: drop back to the CSS orb rather
      // than leaving a dead canvas on screen. mount() owns `container`, so
      // it — not this closure — performs the actual swap-back.
      e.preventDefault();
      if (contextLostHandled) return;
      contextLostHandled = true;
      dispose();
      if (onContextLost) onContextLost();
    }, false);

    function dispose() {
      if (disposed) return; disposed = true;
      cancelAnimationFrame(rafId);
      document.removeEventListener("visibilitychange", onVis);
      if (io) io.disconnect();
      if (ro) ro.disconnect();
      if (onPointerMove) window.removeEventListener("pointermove", onPointerMove);
      scene.traverse(obj => {
        if (obj.geometry) obj.geometry.dispose();
        if (obj.material) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          mats.forEach(m => { if (m.map) m.map.dispose(); m.dispose(); });
        }
      });
      medallionTex.dispose();
      renderer.dispose();
      root.remove();
    }

    container.appendChild(root);

    function pulse(strength) {
      if (!window.gsap) return;
      const peak = strength === "success" ? 2.6 : 1.9;
      const scalePeak = strength === "success" ? 1.16 : 1.07;
      gsap.killTweensOf(rimUniforms.intensity);
      gsap.timeline()
        .to(rimUniforms.intensity, { value: peak, duration: .16, ease: "power2.out" })
        .to(rimUniforms.intensity, { value: 1, duration: strength === "success" ? .9 : .5, ease: "power2.out" });
      gsap.killTweensOf(floatGroup.scale);
      gsap.fromTo(floatGroup.scale, { x: 1, y: 1, z: 1 }, {
        x: scalePeak, y: scalePeak, z: scalePeak, duration: .18, ease: "back.out(2)", yoyo: true, repeat: 1
      });
    }

    return {
      isFallback: false,
      setAvatar(id) { avatarId = id; updateMedallion(id).catch(() => {}); pulse("select"); },
      pulseSuccess() {
        pulse("success");
        if (window.FXE) {
          const r = container.getBoundingClientRect();
          FXE.sparkBurst(r.left + r.width / 2, r.top + r.height / 2, 14, "#c084fc");
        }
      },
      setActive(v) { active = !!v; },
      destroy: dispose
    };
  }

  /* ---------------- public: mount ---------------- */
  function mount(container, opts) {
    opts = opts || {};
    const AV = window.SBAvatars;
    let avatarId = opts.avatarId || (AV && AV.DEFAULT_AVATAR_ID) || null;
    let destroyed = false, active = true, renderer = null;

    container.classList.add("player-orb-wrap");
    function applyLabel() {
      container.setAttribute("role", "img");
      container.setAttribute("aria-label", labelFor(AV, avatarId));
    }
    applyLabel();

    renderer = mountFallback(container, avatarId);
    renderer.setActive(active);

    function fallBackToCss() {
      if (destroyed) return;
      renderer = mountFallback(container, avatarId);
      renderer.setActive(active);
    }

    const decision = shouldUseFallback({ webgl: hasWebGL(), reduced: reducedMotion(), tier: estimateTier() });
    if (!decision) {
      mountThree(container, avatarId, estimateTier(), fallBackToCss)
        .then(threeRenderer => {
          if (destroyed) { threeRenderer.destroy(); return; }
          const old = renderer;
          renderer = threeRenderer;
          renderer.setActive(active);
          old.destroy();
        })
        .catch(() => { /* stays on the already-mounted CSS orb — this is the fallback */ });
    }

    return {
      setAvatar(id) {
        if (destroyed || !id || id === avatarId) return;
        avatarId = id;
        applyLabel();
        if (renderer) renderer.setAvatar(id);
      },
      pulseSuccess() { if (renderer) renderer.pulseSuccess(); },
      setActive(v) {
        active = !!v;
        if (renderer) renderer.setActive(active);
      },
      destroy() {
        destroyed = true;
        if (renderer) renderer.destroy();
        renderer = null;
        container.removeAttribute("role");
        container.removeAttribute("aria-label");
        container.classList.remove("player-orb-wrap");
      },
      isUsingFallback() { return !renderer || renderer.isFallback; }
    };
  }

  return { estimateTier, shouldUseFallback, hasWebGL, mount };
})();
