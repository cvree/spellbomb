# SpellBomb — Premium Shop Experience: Full Implementation Plan

**Audience:** an AI engineer (Sonnet-class) executing this in multiple short sessions.
**Author's intent:** every phase below is independently shippable, independently
testable, and small enough to hold in one context window. Do **not** attempt more
than one phase per session.

---

## 0. READ THIS FIRST — the five things that will break you

Skipping this section is the single most likely cause of a failed session.

### 0.1 This is a no-build, no-React, global-scope vanilla app

There is **no bundler, no JSX, no TypeScript compile step, no `import`/`export`
in client code.** `public/js/game.js` is a 3,900-line classic script loaded with
a plain `<script>` tag. Top-level `const`/`let` in it are *lexical globals* — they
are visible across `fx.js`/`game.js` but are **not** properties of `window`.

Consequence: `window.PROFILE` is `undefined`, but bare `PROFILE` works. This has
already bitten a previous session.

### 0.2 Three of the five requested libraries are React-only

| Requested | Reality | What to do |
| --- | --- | --- |
| `darkroomengineering/lenis` | ✅ Vendored (`public/vendor/lenis.min.js`), booted in `fx.js:bootLenis()` | **Use it.** It is under-configured — fix that (Phase 0). |
| `greensock/GSAP` | ✅ Vendored, **core only** (72 KB, v3.13.0). ScrollTrigger and Flip are **NOT** in the bundle. | **Use it.** Vendor the plugins you need (Phase 0). |
| `tengbao/vanta` | ✅ Vendored (`vanta.fog.min.js` + `three.min.js`), lazy-loaded in `fx.js:bootVanta()` | **Use it.** Give the shop its own mood (Phase 7). |
| `DavidHDev/react-bits` | ❌ React components | **Port the pattern, never install the package.** |
| `framer/motion` + `magicui` | ❌ React / React+Tailwind | **Port the pattern, never install the package.** |

**Installing React to satisfy the brief is wrong and is explicitly out of scope.**
It would require rewriting the entire client and would break six test files that
read `game.js` source text directly.

The good news: **this codebase already established the correct precedent.** The
header of `public/js/fx.js` reads:

> `plus vanilla ports of react-bits effects (ClickSpark, Magnet, CountUp, ShinyText/StarBorder live in CSS)`

`ClickSpark`, `Magnet` and `CountUp` are already implemented as vanilla functions
in `fx.js`; `StarBorder` and `ShinyText` already exist as CSS at
`style.css:1513` and `style.css:1523`. **Follow that exact pattern.** When this
document says "implement React Bits `X`", it means *port the behaviour to a
guarded vanilla function in `fx.js`*, matching the surrounding house style.

Framer Motion's contribution is likewise conceptual: its **spring physics** and
**layout (FLIP) transitions** map onto GSAP `elastic`/`back` eases and the GSAP
Flip plugin respectively. Its `AnimatePresence` maps onto explicit
enter/exit timelines (Phase 5).

### 0.3 Load-bearing selectors — renaming these breaks tests

`test/shop-qa.mjs` contains **113 passing browser assertions** that pin the
current DOM. `test/ui.test.js` and `test/client-ui.test.js` additionally assert
on raw HTML/CSS/JS **source text**. Before renaming anything, grep the test dir.

Treat these as a public API. If you must change one, update the test in the
**same commit** and say so in the message:

```
#screen-shop  #shopGrid  #shopTabs  #shopToolbar  #shopFilters  #shopEmpty
#shopSearch   #shopSearchClear      #shopFilterBtn #shopFilterCount #shopFilterReset
#shopSort     #shopCoins  #shopVaultCount #shopVaultPill
#itemDetail   #itemDetailCard        #idClose  #idQty  #idBuyChest  #idOpenChest
#chestStage   #chestArt   #chestArena #chestRewards #chestGold #chestNext #chestDone
#chestChargeFill  #chestParticles  #chestTitle #chestQueue
.shop-item  .chest-card  .rw-card  .cc-art-wrap  .cc-actions  .chest-art
[data-tab]  [data-buy]  [data-equip]  [data-detail]  [data-buychest]  [data-open]
[data-chestinfo]  [data-rarity]  [data-owned]  [data-source]  [data-qty] [data-qtyval]
#chestStage[data-state]   ← the chest state machine's observable state
```

**Also forbidden:** re-introducing `#chestSkip`, `#chestQuickOpen`,
`#chestRevealAll`, or any animation-bypass path. A prior task removed every skip
pathway deliberately and a test asserts they do not exist.

### 0.4 Reduced motion and audio are already solved — do not reinvent

- Every FX entry point in `fx.js` is guarded by `REDUCED` / `reducedMotionNow()`.
- `AudioFX` (in `game.js`) owns volume/mute and a duckable bus. **Never** create
  an `Audio()` object directly; route through `AudioFX.play(...)`.
- `prefers-reduced-motion` must yield an *elegant short* version, never a blank
  instant state. This is a hard requirement carried over from the chest work.

### 0.5 Verification is non-optional

After **every** phase, all three must pass:

```bash
npm test                                                          # 271+ assertions
QA_CHROMIUM=/opt/pw-browsers/chromium-1194/chrome-linux/chrome \
  npm run test:shop                                               # 113+ browser assertions
node -c public/js/game.js && node -c public/js/fx.js              # syntax
```

Never report a phase complete on a red suite.

---

## 1. Design laws (enforceable, with numbers)

These are the acceptance criteria for "premium, not obnoxious". They are
deliberately numeric so a reviewer can fail a PR objectively.

| # | Law | Enforcement |
| --- | --- | --- |
| L1 | **Motion follows input.** Nothing moves on a timer unless it is a background layer or a deliberate hero beat. | No `setInterval`-driven decorative motion in shop code. Ambient loops live only in the Vanta layer and `.chest-art` idle glows. |
| L2 | **300 ms rule.** UI feedback (hover, press, panel open, tab switch) completes in **150–300 ms**. | Any `duration` > 0.3 in a *feedback* tween is a defect. Narrative beats (chest cinematic) are exempt and already budgeted at 2–4 s. |
| L3 | **Physics, never linear.** | Banned in shop code: `ease: "none"`, `ease: "linear"`, and bare CSS `transition: … linear`. Use `power2.out`/`power4.out` for exits, `back.out(1.4)`/`elastic.out(1, 0.4)` for arrivals. |
| L4 | **Transform + opacity only.** | No animating `width`, `height`, `top`, `left`, `margin`, `padding`, `box-shadow` spread. Use `transform` + `opacity` + `clip-path` (compositor-friendly) only. `will-change` is applied on interaction start and **removed on completion**. |
| L5 | **Budget: 60 fps on a 4-year-old phone.** | Max **1** Vanta canvas + **1** 2D particle canvas alive at once. Particle pools are fixed-size (the chest system's pool of 160 is the reference implementation). |
| L6 | **Every effect degrades to nothing.** | Wrap in `if (!G || REDUCED) return;` exactly as `fx.js` does. The shop must be fully usable with GSAP absent. |
| L7 | **Information is never carried by motion or colour alone.** | Rarity is always also a word. Existing tests assert this — keep it true. |

---

## 2. Where the current shop actually falls short

Concrete, evidence-based gaps (not vibes):

1. **`.shop-parallax` is two `<div>`s of literal floating emoji** —
   `🪙 ⭐ 💣 ✨ 🛍️ 💎` drifting on a CSS transform. This is exactly the
   "generic AI pattern / flat boilerplate" the brief forbids, and it violates L1.
   *Replace it.* (Phase 7)
2. **There is no large live preview for the selected cosmetic.** This was
   specified in the previous brief and never built. It is the single biggest
   premium gap. (Phase 2 — highest value in the whole document.)
3. **Gold changes snap or linearly count.** `FXE.countTo` swaps `textContent`;
   the brief explicitly demands *scrolling digit displays*. (Phase 4)
4. **Tab switches are `innerHTML = …`** — a hard content swap with a stagger-in.
   No exit animation, no continuity, no morph. (Phase 5)
5. **Lenis is under-wired.** No `data-lenis-prevent` on the nested scrollers
   (`.cs-inner`, `.id-card`, `#shopTabs`), and no ScrollTrigger integration
   because ScrollTrigger is not vendored. (Phase 0/6)
6. **No skeleton states.** `renderShop()` prints the bare string
   `"Connecting to the shop…"`. (Phase 8)
7. **Grid is a flat uniform `auto-fill minmax()`** — no hierarchy, no asymmetry,
   no featured treatment. (Phase 1)

---

## 3. THE PHASES

Each phase: **Goal → Files → Tasks → Definition of Done → Verify.**
Do them in order. P0 is mandatory before anything else.

---

### PHASE 0 — Motion foundations (do this first, ~1 session)

**Goal:** make the motion stack capable of everything below, and fix the Lenis
wiring that is currently incomplete.

**Files:** `public/vendor/` (new files), `public/index.html`, `public/js/fx.js`,
`public/css/style.css`

**Tasks**

1. **Vendor the missing GSAP plugins.** Download `ScrollTrigger.min.js` and
   `Flip.min.js` matching the vendored core version (**3.13.0** — check the
   header comment in `gsap.min.js`). As of GSAP 3.13 the former Club plugins ship
   under the standard licence; **verify current terms at gsap.com before
   committing the files.** Place in `public/vendor/`, add `<script>` tags in
   `index.html` **after** `gsap.min.js` and **before** `fx.js`.

   Then add to `test/static-serve.test.js` alongside the existing vendor checks:
   ```js
   await get("/vendor/ScrollTrigger.min.js", 200);
   await get("/vendor/Flip.min.js", 200);
   ```

2. **Register plugins + sync Lenis ↔ ScrollTrigger** in `fx.js:bootLenis()`.
   Replace the current body with:

   ```js
   let lenis = null;
   function bootLenis() {
     if (REDUCED || !window.Lenis || !G || lenis) return;
     try {
       lenis = new Lenis({ duration: 1.0, smoothWheel: true, syncTouch: false });
       // ScrollTrigger must read Lenis' virtual scroll position, not the
       // browser's — without this, every scroll-driven tween fires at the
       // wrong time (or never) while smooth scrolling is active.
       if (window.ScrollTrigger) {
         G.registerPlugin(ScrollTrigger);
         lenis.on("scroll", ScrollTrigger.update);
         ScrollTrigger.defaults({ markers: false });
       }
       if (window.Flip) G.registerPlugin(Flip);
       G.ticker.add(t => lenis.raf(t * 1000));
       G.ticker.lagSmoothing(0);
     } catch (e) { lenis = null; }
   }
   ```

3. **`data-lenis-prevent` audit.** Lenis hijacks wheel events globally; any
   nested scroll container needs opting out or it locks. Add the attribute in
   `public/index.html` to:
   - `#chestStage .cs-inner` (the chest modal body)
   - `#itemDetailCard` (the details drawer)
   - `#shopTabs` (the horizontal category rail)
   - `.nav-items` (the nav drawer list)

   Add a shop-qa assertion:
   ```js
   ok("every nested scroller opts out of Lenis",
     await page.$$eval("#chestStage .cs-inner, #itemDetailCard, #shopTabs",
       els => els.every(e => e.hasAttribute("data-lenis-prevent"))));
   ```

4. **Create the motion token table.** Magic numbers scattered across files are
   how a motion system rots. Add near the top of `fx.js`:

   ```js
   /* ---------------- motion tokens ----------------
      One table, so "feels premium" is a tunable rather than 40 hand-typed
      durations. Feedback tokens obey the 150–300 ms rule (see the design laws
      in docs/SHOP-PREMIUM-PLAN.md); NARRATIVE is the only tier allowed to
      exceed it, and only for deliberate hero beats like the chest cinematic. */
   const MOTION = {
     instant:  { d: 0.15, e: "power3.out" },   // press, toggle, chip
     feedback: { d: 0.22, e: "power3.out" },   // hover, focus, panel
     panel:    { d: 0.30, e: "power4.out" },   // drawer, sheet, tab body
     arrive:   { d: 0.34, e: "back.out(1.4)" },// card entrance
     spring:   { d: 0.45, e: "elastic.out(1, 0.45)" }, // magnetic release
     narrative:{ d: 0.60, e: "power2.inOut" }, // hero only
     stagger:  0.035
   };
   ```
   Export it on the `FXE` return object so `game.js` can use the same values.

5. **Add `will-change` hygiene helper** to `fx.js`:
   ```js
   /* will-change is a promise to the compositor, not a decoration — leaving it
      on permanently costs a layer per element and can cost more than it saves. */
   function lift(el) { if (el) el.style.willChange = "transform, opacity"; }
   function drop(el) { if (el) el.style.willChange = ""; }
   ```
   Use `onStart: () => lift(el)`, `onComplete: () => drop(el)` in long tweens.

**Definition of Done**
- `ScrollTrigger` and `Flip` are registered and reachable as globals.
- Scrolling the chest modal / details drawer with a mouse wheel does **not**
  scroll the page behind it.
- `MOTION` is exported from `FXE`.
- All three verification commands pass.

**Verify:** `npm test && npm run test:shop`, then manually wheel-scroll inside
an open chest modal on desktop.

---

### PHASE 1 — Editorial layout architecture (~1 session)

**Goal:** kill the flat uniform grid. Introduce hierarchy and asymmetry without
breaking `.shop-item` (a load-bearing selector).

**Files:** `public/css/style.css`, `public/js/game.js` (`renderShop`, `shopItemHtml`)

**Tasks**

1. **Asymmetric grid.** Keep `#shopGrid` and `.shop-item` names. Change the grid
   to a 12-column bed and let cards claim spans by role:

   ```css
   .shop-grid{
     display:grid;
     grid-template-columns:repeat(12,1fr);
     gap:14px;
     align-items:start;              /* staggered heights, not stretched */
   }
   .shop-item{grid-column:span 3}                    /* default */
   .shop-item[data-feature="hero"]{grid-column:span 6; grid-row:span 2}
   .shop-item[data-feature="wide"]{grid-column:span 4}
   @media(max-width:1100px){
     .shop-item{grid-column:span 4}
     .shop-item[data-feature="hero"]{grid-column:span 8}
   }
   @media(max-width:760px){
     .shop-item,.shop-item[data-feature]{grid-column:span 6;grid-row:auto}
   }
   @media(max-width:520px){
     .shop-item,.shop-item[data-feature]{grid-column:span 12}
   }
   ```

2. **Vertical rhythm offset** — a 12–16 px downward nudge on every other column
   creates the staggered/editorial feel without breaking the grid:
   ```css
   @media(min-width:761px){
     .shop-grid > .shop-item:nth-child(4n+2){transform:translateY(14px)}
     .shop-grid > .shop-item:nth-child(4n+4){transform:translateY(22px)}
   }
   ```
   ⚠️ This uses `transform`, which collides with the existing hover tilt
   (`--rx`/`--ry`). Resolve by moving the offset to a CSS custom property that
   the tilt composes with: `--stagger-y`, and update the tilt transform to
   `translateY(var(--stagger-y,0)) rotateX(...) rotateY(...)`.

3. **Assign `data-feature`** in `featuredItems()` (`game.js:~2238`): the first
   recommended item becomes `hero`, the two prestige items become `wide`,
   everything else default. Only the Featured tab uses roles; category tabs stay
   uniform (a wall of avatars should be a wall).

4. **Container padding + optical alignment.** Give `#screen-shop` a
   `max-width:1320px; margin-inline:auto; padding-inline:clamp(16px,4vw,48px)`.
   The current layout runs edge-to-edge on wide screens, which reads cheap.

**Definition of Done**
- Desktop shows a clearly hierarchical grid (one large hero card, mixed widths).
- Tablet and phone collapse cleanly; **no horizontal overflow** (already
  asserted by shop-qa sections 23 & 24 — they must stay green).
- Hover tilt still works and does not fight the stagger offset.

---

### PHASE 2 — The Live Preview Rail ⭐ (highest value, ~1–2 sessions)

**Goal:** the missing centrepiece. A large, sticky, *live* preview of the
selected cosmetic. This is what makes a shop feel like a product rather than a
table.

**Files:** `public/index.html`, `public/css/style.css`, `public/js/game.js`

**Design**

- **Desktop (≥ 1100 px):** a sticky right-hand rail, ~380 px, `position:sticky;
  top:88px`. Grid becomes `[cards 1fr] [rail 380px]`.
- **Tablet/phone:** the rail becomes a **bottom sheet** that slides up when an
  item is selected, with a drag-to-dismiss affordance. Never a modal — the user
  must keep browsing.
- **Content:** oversized render of the cosmetic, its name, rarity word + colour,
  the acquisition sentence, price/ownership state, and **one** primary action
  (Buy / Equip / "How to get it").

**Live** means the preview is animated per type — reuse the existing preview
builders in `shopPreview()` but at 3–4× scale:
- `avatar` → the emoji inside the **currently equipped frame ring**, gently bobbing
- `frame` → the ring orbiting the player's **own** avatar
- `bomb` → the mini-bomb with a **live burning fuse** (CSS already exists: `.live-fuse`)
- `arrow` → the arrow flying across the panel on a 1.9 s loop (CSS exists: `@keyframes arrowFly`)
- `background` → full-bleed swatch behind a mock profile card

**Tasks**

1. Add the markup to `index.html` **inside** `#screen-shop`, after `#shopGrid`:
   ```html
   <aside class="shop-rail" id="shopRail" aria-live="polite" data-lenis-prevent>
     <div class="sr-inner" id="shopRailInner">
       <div class="sr-empty" id="shopRailEmpty">Pick something to preview it here.</div>
     </div>
   </aside>
   ```
2. `renderShopRail(itemId)` in `game.js`: builds the panel. **Reuse**
   `findShopItem`, `econOf`, `rarityLabel`, `rarityColor`, `ownsItem`,
   `isEquipped` — do not duplicate that logic.
3. Wire selection: clicking a `.shop-item` currently opens `#itemDetail`.
   **Change the interaction model:**
   - **click card → select into rail** (fast, non-blocking, 200 ms)
   - **click "Details" → open the full drawer** (unchanged)
   This is a behaviour change; update the shop-qa assertion in section 4
   accordingly and note it in the commit message.
4. **Cross-fade on change** (Framer Motion `AnimatePresence` ported):
   ```js
   function swapRail(html){
     const box = $("shopRailInner");
     if (!window.gsap || FXE_REDUCED) { box.innerHTML = html; return; }
     const tl = gsap.timeline();
     tl.to(box, { opacity: 0, y: 8, duration: MOTION.instant.d, ease: "power2.in" })
       .add(() => { box.innerHTML = html; })
       .fromTo(box, { opacity: 0, y: -8 },
                    { opacity: 1, y: 0, duration: MOTION.panel.d, ease: MOTION.panel.e });
   }
   ```
5. **Rarity ambience:** set `--rar` on the rail from the selected item and let a
   soft radial glow behind the preview take that colour. Legendary additionally
   gets the existing `StarBorder` CSS class. Keep it to **one** glow — no
   competing light sources.
6. **Mobile sheet:** `transform: translateY(100%)` → `0` on select, `power4.out`,
   280 ms. Dismiss by swipe-down or an explicit ✕. Respect
   `overscroll-behavior: contain` and `data-lenis-prevent`.

**Definition of Done**
- Selecting any cosmetic in any tab fills the rail with a live, animated preview.
- The rail is sticky on desktop and a dismissible sheet on mobile.
- No horizontal overflow at 1440 / 834 / 390 px.
- New shop-qa assertions: rail populates on select; rail shows the rarity word;
  rail's primary action matches ownership state.

---

### PHASE 3 — Micro-interactions (React Bits ports, ~1 session)

**Goal:** the "alive under the cursor" layer. Everything here is ≤ 300 ms and
input-driven.

**Files:** `public/js/fx.js`, `public/css/style.css`

Existing and already done — **do not rebuild**: `ClickSpark` (`bootClickSpark`),
`Magnet` (`bootMagnet`), `CountUp` (`countTo`), `StarBorder`/`ShinyText` (CSS),
card tilt + light + magnetic buttons (`initShopJuice` in `game.js`).

**New ports**

1. **GridLight** (react-bits `SpotlightCard`, grid-scoped). One spotlight that
   follows the cursor across the **whole grid**, so cards light as the cursor
   nears them rather than each card lighting independently. Implement as a
   single delegated `pointermove` on `#shopGrid` writing `--gx`/`--gy` to the
   grid element; CSS paints a `radial-gradient` mask on a pseudo-element.
   *One listener, two custom properties, zero per-card cost.*

2. **Shine sweep on rarity** (magicui `BorderBeam`). A conic-gradient sweep that
   runs **once on hover**, not on a loop (L1). ~600 ms, epic+ only.

3. **Magnetic extension.** `bootMagnet` currently targets home/lobby CTAs only:
   ```js
   e.target.closest(".home-actions .btn, .start-bar .btn.primary, #dailyStartBtn")
   ```
   Add `, .shop-rail .btn.primary, .chest-card .cc-primary`. Keep the ±5 px
   feel — do not increase the multipliers.

4. **PixelTrail — scoped, or skipped.** A cursor trail across a *shopping grid*
   fights the content and risks violating "not obnoxious". **Recommendation:
   implement it only on the chest-opening stage backdrop**, desktop fine-pointer
   only, ≤ 24 pooled quads, opacity ≤ 0.25 — or skip it entirely. Reuse the
   existing pooled canvas in `ChestStage.Particles` rather than adding a second
   canvas (L5). If it reads as noisy in review, delete it; that is the correct
   outcome, not a failure.

**Definition of Done**
- Hover feedback everywhere in the shop; nothing exceeds 300 ms.
- No new `pointermove` listener is per-card — all delegated.
- Reduced motion disables all of it.

---

### PHASE 4 — Dynamic delta displays (~1 session)

**Goal:** values must *move* between states, never snap. The brief calls this out
explicitly.

**Files:** `public/js/fx.js`, `public/css/style.css`, `public/js/game.js`

**Tasks**

1. **Odometer digits.** Replace `countTo`'s text swap for the gold pills with a
   real rolling-digit display. Sketch:

   ```js
   /* Odometer: each digit is a vertical strip 0–9 translated on the Y axis, so
      a value change reads as physical wheels rather than a text swap. Falls
      back to countTo when GSAP is absent or motion is reduced. */
   function odometer(el, from, to, { ms = 650 } = {}) {
     if (!el) return;
     if (!G || REDUCED) return countTo(el, from, to, ms);
     const s = Math.round(to).toLocaleString("en-US");
     if (el.dataset.odo !== String(s.length)) {         // rebuild only on width change
       el.dataset.odo = String(s.length);
       el.innerHTML = [...s].map(ch => /\d/.test(ch)
         ? `<span class="odo-d"><i>0</i><i>1</i><i>2</i><i>3</i><i>4</i><i>5</i><i>6</i><i>7</i><i>8</i><i>9</i></span>`
         : `<span class="odo-s">${ch}</span>`).join("");
     }
     const digits = [...s].filter(c => /\d/.test(c));
     el.querySelectorAll(".odo-d").forEach((d, i) => {
       G.to(d, { yPercent: -10 * Number(digits[i]), duration: ms / 1000,
                 ease: "power4.out", delay: i * 0.03 });   // trailing digits settle last
     });
   }
   ```
   CSS: `.odo-d{display:inline-block;height:1em;overflow:hidden;vertical-align:bottom}`
   `.odo-d i{display:block;height:1em;font-style:normal}`

2. **Delta chip flight.** On purchase, spawn `−🪙 2,500` at the button and
   physics-fly it to `#headerCoins`, then pulse the pill and roll the odometer.
   Use the existing `sparkLayer()` and the bezier-lob technique already written
   in `fx.js:bombPass()` — copy that arc math, do not invent a new one.

3. **Apply to:** `#shopCoins`, `#headerCoinsVal`, `#shopVaultCount`,
   `#chestGold`, and the collection-completion `%` ring.

**Definition of Done**
- Buying anything visibly rolls the balance down with per-digit settle.
- Chest rewards roll the gold total up.
- Reduced motion still shows correct final values.

---

### PHASE 5 — State-driven transitions (~1 session)

**Goal:** no more hard `innerHTML` cuts. Content enters and exits deliberately.

**Files:** `public/js/game.js` (`setShopTab`, `renderShop`), `public/js/fx.js`

**Tasks**

1. **Tab body exit → enter.** Currently `renderShop()` assigns `innerHTML` and
   calls `FXE.gridReveal(...)` — an entrance with no exit. Add
   `FXE.gridExit(sel)` (fade + `y:-10`, 140 ms, stagger 0.02, `power2.in`) and
   await it before the swap.

2. **Flip the tab indicator.** Use the GSAP Flip plugin so the active-tab pill
   *morphs* between tabs instead of two independent fades:
   ```js
   const state = Flip.getState(".shop-tabs .on");
   /* …toggle the .on class… */
   Flip.from(state, { duration: 0.3, ease: "power3.out", absolute: true });
   ```

3. **Clip-path reveal for cards** (magicui-style). Enter with
   `clip-path: inset(0 0 100% 0)` → `inset(0 0 0% 0)` composed with the existing
   `y`/`scale`. `clip-path` is compositor-friendly and satisfies L4.

4. **Filter/search re-render.** Currently a full re-render on every keystroke.
   Debounce to ~120 ms and, when the item set is a *subset* of the previous one,
   animate removals out rather than rebuilding — cheaper and far more premium.

**Definition of Done**
- Switching tabs shows a coherent exit → enter, never a flash of empty grid.
- The active-tab pill morphs.
- Typing in search does not stutter (no full rebuild per keystroke).

---

### PHASE 6 — Scroll choreography (~1 session)

**Goal:** depth and progression tied to scroll — the thing Lenis + ScrollTrigger
exist for. **Restraint is the whole game here.** Parallax on a shopping grid goes
wrong fast.

**Files:** `public/js/game.js`, `public/js/fx.js`, `public/css/style.css`

**Tasks**

1. **Sticky category rail.** `#shopTabsWrap` becomes `position:sticky; top:56px`
   with a `backdrop-filter: blur(12px)` and a subtle border that fades in only
   once scrolled (`ScrollTrigger` toggling a `.stuck` class). ~15 lines.

2. **Card art parallax — 8 px maximum.** Inside each card, the preview layer
   moves ±8 px against the card as it crosses the viewport. Drive it with **one**
   `ScrollTrigger.batch` over `.shop-item .si-preview`, not one trigger per card.

3. **Progressive reveal on first paint only.** `ScrollTrigger.batch` with
   `once: true` so re-scrolling does not re-animate (re-animation is the classic
   "obnoxious" tell).

4. **`ScrollTrigger.refresh()`** after every grid re-render, or triggers will
   point at stale positions. Call it at the end of `renderShop()`.

**Definition of Done**
- Category rail sticks and gains a border on scroll.
- Cards reveal once, never re-trigger.
- No jank: scroll the full shop at 6× CPU throttle and stay ≥ 50 fps.

---

### PHASE 7 — Atmosphere: replace the emoji parallax (~half session)

**Goal:** delete the cheapest-looking thing in the shop and give the screen its
own identity.

**Tasks**

1. **Delete `.shop-parallax` / `.spx-layer`** and their CSS. Remove the emoji
   strings from `index.html`.
2. **Give the shop a Vanta mood.** `fx.js:MOODS` has no `shop` entry — the shop
   currently falls back to `page`. Add one, tuned cool and slow so it reads as
   *vault*, not *party*:
   ```js
   shop: { highlightColor: 0x7c5cff, midtoneColor: 0x4cc9f0,
           lowlightColor: 0x1a1330, speed: 0.6, zoom: 1.05 },
   ```
   and add `"shop"` to the list in `screenChange()` that maps a screen name to
   its own mood.
3. **Rarity-reactive tint (subtle).** When a **legendary** is selected into the
   preview rail, warm the fog toward gold for ~600 ms then return — reuse the
   throttled `vanta.setOptions` pattern from `danger()`. Throttle identically;
   never call `setOptions` per frame.

**Definition of Done**
- No floating emoji anywhere in the shop.
- The shop's backdrop is visibly cooler/slower than the lobby's.
- Backdrop still degrades to the plain gradient when WebGL is unavailable.

---

### PHASE 8 — Skeletons, empty, error, loading (~half session)

**Goal:** the states nobody designs, which are exactly what separates premium
from hobby.

**Tasks**

1. **Skeleton cards.** Replace `"Connecting to the shop…"` with 8 shimmering
   skeleton cards matching the real card geometry (same grid spans, so there is
   **zero layout shift** when real content lands). Shimmer via a `background-position`
   animation on a gradient — the one acceptable non-transform animation, because
   it composites on the paint layer and never reflows. Guard with reduced motion
   (static grey blocks instead).
2. **Empty states with a route out.** `#shopEmpty` currently says "Nothing
   matches those filters." Add a "Clear filters" button and, when a category is
   genuinely empty, say what earns items in it.
3. **Error state.** If `economy_data` never arrives, show a retry affordance
   rather than an eternal skeleton. Mirror the pattern already used by the
   living-background Retry control in Settings.
4. **Padding/rhythm pass.** Establish a spacing scale
   (`--sp-1: 4px … --sp-6: 48px`) and replace ad-hoc pixel padding in shop CSS.

**Definition of Done**
- Throttle the network to Slow 3G: skeletons appear, then content replaces them
  with **no layout shift** (CLS ≈ 0).
- Every empty/error state offers a next action.

---

### PHASE 9 — Type safety, perf, a11y, regression (~1 session)

**Type safety** (adapted honestly — there is no TS build):

1. Add `typescript` as a **devDependency only** and a checker script:
   ```json
   "typecheck": "tsc --noEmit --allowJs --checkJs --target es2020 --moduleResolution node public/js/*.js"
   ```
2. Add `// @ts-check` to the top of `fx.js` and define JSDoc typedefs for the
   shop's data shapes:
   ```js
   /**
    * @typedef {"common"|"uncommon"|"rare"|"epic"|"legendary"} Rarity
    * @typedef {"avatar"|"frame"|"bomb"|"arrow"|"background"|"emote"} CosmeticType
    * @typedef {{id:string,type:CosmeticType,name:string,rarity:Rarity,
    *            price:number|null,pool:string,key?:string,emoji?:string}} ShopItem
    */
   ```
   Start with `fx.js` only. `game.js` will produce hundreds of errors on day one;
   fixing it is a separate, later project. **Do not** try to `@ts-check` all of
   `game.js` in this phase.

**Performance**
- Chrome DevTools Performance trace while scrolling + switching tabs + opening a
  chest. Target: **no long task > 50 ms**, **≥ 55 fps** at 4× CPU throttle.
- Confirm at most one Vanta canvas and one 2D canvas exist:
  `document.querySelectorAll("canvas").length <= 2`.
- Confirm no detached listeners after 20 tab switches (DevTools Memory →
  detached nodes should not grow monotonically).

**Accessibility**
- Every new interactive element: keyboard-reachable, visible `:focus-visible`,
  correct role/label.
- The preview rail is `aria-live="polite"`; the mobile sheet traps focus while
  open and restores it on close.
- Re-run the full reduced-motion path.

**Regression tests** — extend `test/shop-qa.mjs` with a new section per phase:
rail population, odometer settles to the right value, tab morph leaves no orphan
`.on`, skeletons appear then vanish, no horizontal overflow at all three widths.

**Screenshots** — `node scripts/qa-screenshots.mjs` already drives two live
servers and captures desktop/tablet/phone before-and-after. Reuse it; do not
write a new one. Note its two known gotchas, already fixed in that file: nav is a
**slide-out drawer** (`#menuBtn` then `.nav-item[data-nav="shop"]`), and the
`rich` cheat pops a `#ucDismiss` modal that must be dismissed.

---

## 4. Session protocol for the executing model

1. **One phase per session.** Read this file's Phase N section, plus §0 and §1.
2. **Re-read the actual code before editing.** Line numbers in this document
   *will* drift. Grep for the function name instead.
3. **Commit per phase** with a message naming the phase and any load-bearing
   selector you changed.
4. **Run all three verification commands before claiming completion.** A phase
   with a red suite is not done.
5. **If a phase is bigger than your context**, ship the first half, commit, and
   write the remainder as a `TODO(phase-N)` comment at the exact call site —
   never a vague summary.
6. **When this document conflicts with the code, the code wins.** Report the
   conflict rather than forcing the plan through.

## 5. Explicitly rejected — do not implement

| Idea | Why rejected |
| --- | --- |
| Installing React / Framer Motion / MagicUI / react-bits as packages | Requires a build step and a full client rewrite; breaks 6 source-reading test files. Port the patterns instead (§0.2). |
| A second general animation framework alongside GSAP | Explicitly forbidden by the prior brief and by L5. |
| Full-page cursor trail across the grid | Fights the content; violates "not obnoxious". Scope it to the chest stage or drop it (Phase 3.4). |
| Auto-playing carousels / auto-rotating featured items | Violates L1 (motion follows input). |
| Animating `height` for the filter panel | Violates L4. Use `clip-path` or `scaleY` with a transform-origin. |
| Re-adding any chest skip / quick-open path | Deliberately removed; a test asserts absence (§0.3). |
| Per-card `pointermove` listeners | Violates the perf budget; delegate on the grid. |

---

## 6. Suggested order and rough effort

| Phase | Value | Effort | Ship order |
| --- | --- | --- | --- |
| P0 Foundations | — (enabler) | S | 1st — mandatory |
| **P2 Live preview rail** | **Highest** | **L** | **2nd** |
| P4 Delta displays | High | M | 3rd |
| P1 Editorial layout | High | M | 4th |
| P5 State transitions | Medium-high | M | 5th |
| P8 Skeletons/empty | Medium-high | S | 6th |
| P3 Micro-interactions | Medium | M | 7th |
| P7 Atmosphere | Medium | S | 8th |
| P6 Scroll choreography | Medium | M | 9th |
| P9 Types/perf/a11y | High (quality gate) | M | last, then continuously |

If only three phases ever get built: **P0, P2, P4.** That combination alone
moves the shop from "functional inventory screen" to "premium storefront".
