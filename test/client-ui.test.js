"use strict";
/* Client-UI regression tests using a real DOM (jsdom) and real click events —
   not just server logic. These exist because a REAL user reported "clicking
   Buy does nothing" in production: the card visibly glowed and played a
   sound, but the purchase never fired. That bug was entirely client-side
   (the server accepted purchases correctly the whole time — see
   server.integration.js) and no amount of server-side testing could have
   caught it. This file pins the exact interaction pattern responsible so it
   can never silently regress.

   Root cause: the shop's "arm the card, then tap BUY" interaction ran its
   arming logic in the event CAPTURE phase and called stopPropagation() on
   the very first click — which meant that click could never reach the BUY
   button's own listener (registered in the bubble phase), even when the
   click landed directly ON the button. A single, direct tap on BUY produced
   zero purchases, matching the user's report precisely. */
const { JSDOM } = require("jsdom");
const assert = require("assert");

let passed = 0, failed = 0;
function t(name, fn) {
  try { fn(); console.log("  ✅ " + name); passed++; }
  catch (e) { console.log("  ❌ " + name + "\n     " + e.message); failed++; }
}

function makeShopCard(dom, opts = {}) {
  const doc = dom.window.document;
  const owned = opts.owned || opts.equipped; // equipped implies owned, exactly like the real renderShop()
  doc.body.innerHTML = `
    <div class="shop-item ${opts.equipped ? "equipped" : ""}" id="card" data-rarity="rare" tabindex="0">
      <div class="si-preview"><span class="em-icon">🎉</span></div>
      <div class="si-name">Confetti</div>
      <b class="si-rarity">Rare</b>
      <span class="si-source">${owned ? "In your collection" : "🥇 or 🪙 12,000"}</span>
      ${owned
        ? (opts.equipped
            ? '<span class="si-action equipped-tag">✔ Equipped</span>'
            : '<button class="btn ghosty si-action" data-equip="1">Equip</button>')
        : '<button class="btn si-action si-buy" data-buy="1"><span class="si-buy-label">🛍️ 🪙 12,000</span></button>'}
      <button class="si-info" data-detail="1">i</button>
    </div>`;
  return { card: doc.getElementById("card"), buy: doc.querySelector("[data-buy]"),
    eqb: doc.querySelector("[data-equip]"), info: doc.querySelector("[data-detail]") };
}
function click(win, el) { el.dispatchEvent(new win.MouseEvent("click", { bubbles: true, cancelable: true })); }

// The exact wiring from public/js/game.js's wireItemCards(), extracted so this
// test exercises the real interaction pattern without booting the whole app.
//
// V7 click model — a card is a PREVIEW, never a purchase:
//   - a click on the card (anywhere that is not an action button) opens the
//     item detail panel, and NEVER spends gold
//   - a click on Buy / Equip acts immediately, on the first click
//   - there is no "armed" state at all, which is precisely what makes
//     drag-to-scroll safe: a drag that happens to release over a card can no
//     longer confirm anything, because there is nothing left to confirm
function wireCardTheWayGameJsDoes(win, card, buy, eqb, { onBuy, onEquip, onDetail, coinsEnough = true } = {}) {
  const doBuy = () => { if (coinsEnough) onBuy && onBuy(); };
  const doEquip = () => { onEquip && onEquip(); };
  if (buy) buy.addEventListener("click", e => { e.stopPropagation(); doBuy(); });
  if (eqb) eqb.addEventListener("click", e => { e.stopPropagation(); doEquip(); });
  card.querySelectorAll("[data-detail]").forEach(b =>
    b.addEventListener("click", e => { e.stopPropagation(); onDetail && onDetail(); }));
  card.addEventListener("click", () => { onDetail && onDetail(); });
}

console.log("\n— client UI: shop card interaction (V7: preview-first, no accidental purchases) —");

t("a single, direct click on BUY purchases immediately — no second click required", () => {
  const dom = new JSDOM("<!doctype html><html><body></body></html>");
  const { card, buy } = makeShopCard(dom);
  let boughtCount = 0;
  wireCardTheWayGameJsDoes(dom.window, card, buy, null, { onBuy: () => boughtCount++ });
  click(dom.window, buy);
  assert.strictEqual(boughtCount, 1, "exactly one purchase fired on the first direct click");
});

t("a click on the button's inner label span still counts as a button click", () => {
  // Buttons contain nested spans — a real tap often lands on the text, not the
  // <button> element's own bounding edge.
  const dom = new JSDOM("<!doctype html><html><body></body></html>");
  const { card, buy } = makeShopCard(dom);
  let boughtCount = 0;
  wireCardTheWayGameJsDoes(dom.window, card, buy, null, { onBuy: () => boughtCount++ });
  click(dom.window, buy.querySelector(".si-buy-label"));
  assert.strictEqual(boughtCount, 1, "a tap on the label inside BUY still purchases");
});

t("clicking the card body PREVIEWS — it can never spend gold, however many times you click", () => {
  const dom = new JSDOM("<!doctype html><html><body></body></html>");
  const { card, buy } = makeShopCard(dom);
  let boughtCount = 0, detailCount = 0;
  wireCardTheWayGameJsDoes(dom.window, card, buy, null, { onBuy: () => boughtCount++, onDetail: () => detailCount++ });
  const preview = card.querySelector(".si-preview");
  click(dom.window, preview);
  click(dom.window, preview);
  click(dom.window, preview);
  assert.strictEqual(boughtCount, 0, "three taps on the card body, zero purchases");
  assert.strictEqual(detailCount, 3, "each one opened the preview instead");
});

t("a drag that releases over a card cannot buy anything — there is no armed state to confirm", () => {
  // This is the anti-regression for "no accidental purchases while dragging":
  // the old model armed a card on the first click and bought on the second, so
  // a drag-release plus a real tap could purchase. There is no such path now.
  const dom = new JSDOM("<!doctype html><html><body></body></html>");
  const { card, buy } = makeShopCard(dom);
  let boughtCount = 0;
  wireCardTheWayGameJsDoes(dom.window, card, buy, null, { onBuy: () => boughtCount++ });
  for (let i = 0; i < 5; i++) click(dom.window, card);
  assert.strictEqual(boughtCount, 0, "no amount of card-body clicking ever buys");
  assert.ok(!card.classList.contains("selected"), "no armed/selected state exists at all");
});

t("the buy button's click does not ALSO trigger the card preview (stopPropagation)", () => {
  const dom = new JSDOM("<!doctype html><html><body></body></html>");
  const { card, buy } = makeShopCard(dom);
  let boughtCount = 0, detailCount = 0;
  wireCardTheWayGameJsDoes(dom.window, card, buy, null, { onBuy: () => boughtCount++, onDetail: () => detailCount++ });
  click(dom.window, buy);
  assert.strictEqual(boughtCount, 1);
  assert.strictEqual(detailCount, 0, "buying does not also pop the detail panel");
});

t("an owned item's Equip button equips on the first click", () => {
  const dom = new JSDOM("<!doctype html><html><body></body></html>");
  const { card, buy, eqb } = makeShopCard(dom, { owned: true });
  assert.strictEqual(buy, null, "owned items render no buy control at all");
  let equips = 0;
  wireCardTheWayGameJsDoes(dom.window, card, null, eqb, { onEquip: () => equips++ });
  click(dom.window, eqb);
  assert.strictEqual(equips, 1, "one click, one equip");
});

t("insufficient gold: the button click still fires, purchase is refused, nothing throws", () => {
  const dom = new JSDOM("<!doctype html><html><body></body></html>");
  const { card, buy } = makeShopCard(dom);
  let boughtCount = 0;
  wireCardTheWayGameJsDoes(dom.window, card, buy, null, { onBuy: () => boughtCount++, coinsEnough: false });
  click(dom.window, buy);
  assert.strictEqual(boughtCount, 0, "refused, not purchased");
});

t("an already-equipped item renders neither a buy nor an equip control", () => {
  const dom = new JSDOM("<!doctype html><html><body></body></html>");
  const { buy, eqb } = makeShopCard(dom, { equipped: true });
  assert.strictEqual(buy, null, "equipped items render an 'Equipped' tag, not a buy control");
  assert.strictEqual(eqb, null, "…and nothing to re-equip either");
});

t("every card states its rarity and its acquisition source in TEXT, not colour alone", () => {
  const dom = new JSDOM("<!doctype html><html><body></body></html>");
  const { card } = makeShopCard(dom);
  assert.ok(card.querySelector(".si-rarity").textContent.trim().length > 2, "rarity spelled out");
  assert.ok(card.querySelector(".si-source").textContent.trim().length > 2, "source spelled out");
  assert.ok(card.dataset.rarity, "rarity is also a data attribute for styling");
});

t("V5.5: locked emote styling is a dimmed real icon, never a blacked-out silhouette", () => {
  // Regression pin for the "black silhouettes look broken / like a different
  // system" report: the locked style must not zero out brightness.
  const css = require("fs").readFileSync(__dirname + "/../public/css/style.css", "utf8");
  const lockedRule = css.split("\n").find(l => l.includes(".em-locked .em-icon"));
  assert.ok(lockedRule, "locked emote rule exists");
  assert.ok(!/brightness\(\s*0\s*\)/.test(lockedRule), "no brightness(0) blackout");
  assert.ok(/grayscale/.test(lockedRule), "dimmed via grayscale so the emoji stays recognizable");
});

t("the chest cinematic has no black bar in it — the dock only exists when it is needed", () => {
  /* Regression pin for "REMOVE THE BLACK UGLY BAR FROM THE CHEST PROCESS":
     the Done/Open-next row is sticky so a fifty-chest haul can always be
     ended, and it used to pay for that with an unconditional near-black
     scrim painted across the full width of the stage — visible on every
     open, including the three-card ones with nothing scrolling behind it.
     The surface is now gated on the scroll container actually scrolling
     (ChestStage.syncDock adds .is-scrollable), and hugs the buttons. */
  const css = require("fs").readFileSync(__dirname + "/../public/css/style.css", "utf8");
  const rule = css.slice(css.indexOf(".cs-actions{"), css.indexOf(".cs-actions .btn"));
  assert.ok(/position:sticky/.test(rule), "the one control that ends a haul must stay reachable");
  assert.ok(/background:none/.test(rule), "the unconditional scrim is back: " + rule);
  assert.ok(!/[;{]width:100%/.test(rule), "the dock must hug the buttons, not span the stage");
  const docked = css.slice(css.indexOf(".cs-inner.is-scrollable .cs-actions"));
  assert.ok(/backdrop-filter/.test(docked.slice(0, 400)),
    "…and when it IS needed it is glass, not a bar");
  const js = require("fs").readFileSync(__dirname + "/../public/js/game.js", "utf8");
  assert.ok(/is-scrollable", inner\.scrollHeight > inner\.clientHeight/.test(js),
    "nothing decides whether the dock is needed");
});

console.log("\n— client UI: emote equip toggle (V6 progression) —");

function makeEmoteCard(dom, opts = {}) {
  const doc = dom.window.document;
  const unlocked = !!opts.unlocked;
  const equipped = !!opts.equipped;
  doc.body.innerHTML = `
    <div class="shop-item ${equipped ? "em-in-loadout" : ""}" id="card">
      <div class="si-preview em-preview ${unlocked ? "" : "em-locked"}"><span class="em-icon">🎉</span></div>
      <div class="si-name">Confetti</div>
      ${!unlocked ? '<span class="si-action em-quest">🔒 Win 1 game</span>'
        : equipped ? '<button class="btn ghosty si-action em-eq-toggle" data-emote-eq="1">✔ Equipped</button>'
        : '<button class="btn ghosty si-action em-eq-toggle" data-emote-eq="1">Equip 1/3</button>'}
    </div>`;
  return { card: doc.getElementById("card"), toggle: doc.querySelector("[data-emote-eq]") };
}
function wireEmoteCard(card, { unlocked, onToggle }) {
  card.addEventListener("click", e => {
    if (e.target.closest("[data-emote-eq]")) return;
    if (unlocked) onToggle && onToggle();
    // locked: no-op click (icon pop only, not asserted here)
  }, true);
  const toggle = card.querySelector("[data-emote-eq]");
  if (toggle) toggle.addEventListener("click", () => onToggle && onToggle());
}

t("an unlocked emote: a single direct click on the toggle button equips it immediately", () => {
  const dom = new JSDOM("<!doctype html><html><body></body></html>");
  const { card } = makeEmoteCard(dom, { unlocked: true, equipped: false });
  let toggles = 0;
  wireEmoteCard(card, { unlocked: true, onToggle: () => toggles++ });
  click(dom.window, card.querySelector("[data-emote-eq]"));
  assert.strictEqual(toggles, 1, "one click, one toggle — no arming step for emotes");
});

t("an unlocked emote: a click ANYWHERE on the card (not just the button) toggles it", () => {
  const dom = new JSDOM("<!doctype html><html><body></body></html>");
  const { card } = makeEmoteCard(dom, { unlocked: true, equipped: false });
  let toggles = 0;
  wireEmoteCard(card, { unlocked: true, onToggle: () => toggles++ });
  click(dom.window, card.querySelector(".si-preview"));
  assert.strictEqual(toggles, 1, "the whole card is a one-tap toggle for unlocked emotes");
});

t("a locked emote: clicking anywhere never fires a toggle — there is nothing to click into", () => {
  const dom = new JSDOM("<!doctype html><html><body></body></html>");
  const { card, toggle } = makeEmoteCard(dom, { unlocked: false });
  assert.strictEqual(toggle, null, "locked emotes render a quest label, not a button");
  let toggles = 0;
  wireEmoteCard(card, { unlocked: false, onToggle: () => toggles++ });
  click(dom.window, card);
  assert.strictEqual(toggles, 0);
});

t("locked emote quest label names the actual unlock condition (not a generic 'locked')", () => {
  const dom = new JSDOM("<!doctype html><html><body></body></html>");
  const { card } = makeEmoteCard(dom, { unlocked: false });
  const label = card.querySelector(".em-quest").textContent;
  assert.ok(/win 1 game/i.test(label), "quest text: " + label);
});

/* =====================================================================
   ESCAPE key routing — pinned against the REAL handler source (not a
   hand copy) so this can't silently drift from public/js/game.js.

   Spec: Escape in a popup (vault / item detail / chest opening / emote
   tray) only closes that popup — it must never also touch the nav sheet
   or Settings. Escape in a room or lobby opens Settings. Escape in
   Settings while still in a room returns to the room/lobby. Everywhere
   else it falls back to the original nav-sheet toggle. */
const fs = require("fs");
const path = require("path");
const gameSrc = fs.readFileSync(path.join(__dirname, "..", "public/js/game.js"), "utf8");
const escapeHandlerMatch = gameSrc.match(
  /document\.addEventListener\("keydown",e=>\{\n  if\(e\.key!=="Escape"\)[\s\S]*?\n\}\);/
);
if (!escapeHandlerMatch) {
  console.log("  ❌ could not locate the Escape-routing handler in game.js — has it moved?");
  failed++;
} else {
  const handlerSrc = escapeHandlerMatch[0];
  // Runs the EXACT extracted statement against mocked globals, captures the
  // fake `document.addEventListener` call, and fires it once with Escape.
  function runEscape({ vaultOpen = false, chestOpen = false, itemDetailHidden = true,
                        emoteOpen = false, navSheetOpen = false, caseOpen = false,
                        spellerCardHidden = true, gaSheetHidden = true, comebackHidden = true,
                        escConsumedAt = 0, screen = null, room = null } = {}) {
    const calls = { navOpen: [], goNav: [] };
    let captured = null;
    const fakeDocument = { addEventListener: (evt, fn) => { if (evt === "keydown") captured = fn; }, activeElement: null };
    const elements = {
      itemDetail: { hidden: itemDetailHidden },
      emoteTray: { classList: { contains: c => c === "open" && emoteOpen } },
      navSheet: { classList: { contains: c => c === "open" && navSheetOpen } },
      // The shop's display case: another popup that owns its own Escape.
      shopRail: { classList: { contains: c => c === "open" && caseOpen } },
      // The leaderboard's speller card: same contract as the item detail
      // drawer — it owns its own Escape, so this handler steps aside for it.
      lbCardSheet: { hidden: spellerCardHidden },
      /* The Gauntlet's floor decision and the welcome-back card. The floor
         decision is the strictest case in this whole contract: it is the one
         modal with NO neutral outcome, so Escape must not resolve it AND must
         not open the nav behind a choice the player is still making. */
      gaSheet: { hidden: gaSheetHidden },
      cbCard: { hidden: comebackHidden }
    };
    const $ = id => elements[id];
    const Vault = { isOpen: () => vaultOpen };
    const ChestStage = { isOpen: () => chestOpen };
    const navOpen = v => calls.navOpen.push(v);
    const goNav = n => calls.goNav.push(n);
    const install = new Function("document", "$", "Vault", "ChestStage", "navOpen", "goNav",
      "CURRENT_SCREEN", "ROOM", "ESC_CONSUMED_AT", "ESC_GRACE_MS", handlerSrc);
    install(fakeDocument, $, Vault, ChestStage, navOpen, goNav, screen, room, escConsumedAt, 450);
    captured({ key: "Escape" });
    return calls;
  }

  t("Escape does nothing to nav/settings while the vault popup is open — only the popup's own handler closes it", () => {
    const calls = runEscape({ vaultOpen: true, screen: "shop" });
    assert.deepStrictEqual(calls, { navOpen: [], goNav: [] });
  });
  t("…same for the Gauntlet's floor decision — the one modal with no neutral outcome", () => {
    const calls = runEscape({ gaSheetHidden: false, screen: "daily" });
    assert.deepStrictEqual(calls, { navOpen: [], goNav: [] },
      "Escape must not open the nav on top of a bank-or-push decision, and must not resolve it either");
  });
  t("…same for the welcome-back card", () => {
    const calls = runEscape({ comebackHidden: false, screen: "home" });
    assert.deepStrictEqual(calls, { navOpen: [], goNav: [] });
  });
  t("…same for the chest-opening stage", () => {
    const calls = runEscape({ chestOpen: true, screen: "shop" });
    assert.deepStrictEqual(calls, { navOpen: [], goNav: [] });
  });
  t("…same for the item detail panel", () => {
    const calls = runEscape({ itemDetailHidden: false, screen: "shop" });
    assert.deepStrictEqual(calls, { navOpen: [], goNav: [] });
  });
  t("…same for the leaderboard's speller card", () => {
    const calls = runEscape({ spellerCardHidden: false, screen: "leaderboard" });
    assert.deepStrictEqual(calls, { navOpen: [], goNav: [] });
  });
  t("…same for the emote tray", () => {
    const calls = runEscape({ emoteOpen: true, screen: "game" });
    assert.deepStrictEqual(calls, { navOpen: [], goNav: [] });
  });
  t("…same for the shop's display case", () => {
    const calls = runEscape({ caseOpen: true, screen: "shop" });
    assert.deepStrictEqual(calls, { navOpen: [], goNav: [] });
  });
  /* The bug this guards: ONE Escape press reaches this handler (on document)
     and the case's own handler (on window), in that order. Closing the case
     used to leave the nav sheet open behind it — the press dismissed one thing
     and opened another. The case latches a short grace period as it closes, so
     the tail of its own keystroke cannot be read as a fresh one. */
  t("an Escape the display case just consumed does not go on to open the nav", () => {
    const calls = runEscape({ caseOpen: false, escConsumedAt: Date.now(), screen: "shop" });
    assert.deepStrictEqual(calls, { navOpen: [], goNav: [] });
  });
  t("…but once the grace window has passed, Escape reaches the nav again", () => {
    const calls = runEscape({ caseOpen: false, escConsumedAt: Date.now() - 5000, screen: "shop" });
    assert.deepStrictEqual(calls, { navOpen: [true], goNav: [] });
  });
  t("the nav sheet, if open, is itself treated as the popup to close — it does not also open Settings", () => {
    const calls = runEscape({ navSheetOpen: true, screen: "lobby" });
    assert.deepStrictEqual(calls, { navOpen: [false], goNav: [] });
  });
  t("Escape in a room (game screen) opens Settings", () => {
    const calls = runEscape({ screen: "game" });
    assert.deepStrictEqual(calls, { navOpen: [], goNav: ["settings"] });
  });
  t("Escape in the lobby opens Settings", () => {
    const calls = runEscape({ screen: "lobby" });
    assert.deepStrictEqual(calls, { navOpen: [], goNav: ["settings"] });
  });
  t("Escape in Settings while still in a room returns to the room", () => {
    const calls = runEscape({ screen: "settings", room: { running: true } });
    assert.deepStrictEqual(calls, { navOpen: [], goNav: ["rooms"] });
  });
  t("Escape in Settings with no active room falls back to the nav-sheet toggle", () => {
    const calls = runEscape({ screen: "settings", room: null });
    assert.deepStrictEqual(calls, { navOpen: [true], goNav: [] });
  });
  t("Escape on an ordinary screen (e.g. Shop) falls back to the nav-sheet toggle", () => {
    const calls = runEscape({ screen: "shop" });
    assert.deepStrictEqual(calls, { navOpen: [true], goNav: [] });
  });
}

/* =====================================================================
   ONE PRESS, ONE SOUND — and the trophy room announces itself
   Source-level pins for the audio cleanup. These are string checks against
   the real game.js rather than a Web Audio harness: what broke was never the
   synthesis, it was two cues firing for the same press.
   ===================================================================== */
{
  const fs = require("fs");
  const path = require("path");
  const GAME_JS = fs.readFileSync(path.join(__dirname, "..", "public", "js", "game.js"), "utf8");
  console.log("\n— audio: one press, one sound —");

  t("the generic UI click stands aside for everything that plays its own cue", () => {
    /* The leaderboard is scored end to end now — its bar, its rows and its
       speller card each answer a press with their own note — so the flat
       click sample has to stand aside for the whole screen, not just the
       tabs. One press, one sound. */
    assert.ok(/b\.closest\("#shopTabs,#lbTabs,#lbBar,#lbList,#lbCardSheet"\)/.test(GAME_JS),
      "the document click handler must skip every control that plays a cue of its own");
    assert.ok(/if\(e\.target\.closest\("#lbList,#lbCardSheet"\)\) return;/.test(GAME_JS),
      "…and the hover blip must stand aside for the leaderboard's own pitched hover");
  });
  t("the tab flick is one shared, scored gesture — no noise burst, no oscillators", () => {
    /* This started life pinning "exactly two tone() calls and no noise()",
       because the flick used to be raw oscillators with a hiss layered over
       it. Both halves of that are gone: the climb is a scored cue played by
       the studio voices, and the shop and the leaderboard fire the SAME one.
       What the pin is really protecting is unchanged — one press, one clean
       gesture — so it now checks that the gesture is the shared cue and that
       nothing has crept back on top of it. */
    const i = GAME_JS.indexOf("tabSwitch(i=0){");
    const body = GAME_JS.slice(i, GAME_JS.indexOf("},", i));
    assert.ok(/renderCue\(SBAudioCore\.tabCue/.test(body), "tabSwitch must play the shared scored flick: " + body);
    assert.ok(!/noise\(|tone\(|chord\(/.test(body), "…and must layer nothing else over it: " + body);
    const lb = GAME_JS.slice(GAME_JS.indexOf("leaderboardTab(i){"), GAME_JS.indexOf("leaderboardTab(i){") + 120);
    assert.ok(/renderCue\(SBAudioCore\.tabCue/.test(lb), "the leaderboard fires the same flick, not a second copy of it");
  });
  t("the leaderboard tabs climb, in the leaderboard's own key", () => {
    /* Was AudioFX.tabSwitch — two bare oscillator tones shared with the shop.
       The whole game has a house band now (see SBAudioCore's tabCue, shared
       with the shop), so the tab flick is played by the same instruments as
       the fanfare it so often lands on top of. What must never change is
       that it plays at all:
       the generic click is suppressed for these tabs, so a silent cue here
       would leave them making no sound whatsoever. */
    assert.ok(/AudioFX\.leaderboardTab\(Math\.max\(0,lbTabOrder\.indexOf\(lbTab\)\)\)/.test(GAME_JS),
      "the leaderboard tabs must fire their own cue, or suppressing their click would leave them silent");
  });
  t("opening the leaderboard plays a fanfare, not a rattle of row blips", () => {
    assert.ok(/leaderboardOpen\(\)\{/.test(GAME_JS), "AudioFX.leaderboardOpen must exist");
    const onShown = GAME_JS.slice(GAME_JS.indexOf('name==="leaderboard"'), GAME_JS.indexOf('window._screenSeen=true'));
    assert.ok(/AudioFX\.leaderboardOpen\(\)/.test(onShown), "and the leaderboard screen must fire it on open");
    assert.ok(/podiumRows/.test(GAME_JS), "the row cue is limited to the podium, not the first eight rows");
  });
  t("other players' keystrokes are audible, and quieter than your own", () => {
    const remote = GAME_JS.slice(GAME_JS.indexOf("keyRemote(){"), GAME_JS.indexOf("setMuted(m)"));
    const mine = GAME_JS.slice(GAME_JS.indexOf("key(m=1,gain=1){"), GAME_JS.indexOf("keyRemote(){"));
    // "vol:.055" is a leading-dot literal — parse it as one, or .055 reads as 55.
    const vol = src => parseFloat("0" + (src.match(/vol:\s*(\.[0-9]+|[0-9]*\.?[0-9]+)/) || [])[1]);
    assert.ok(vol(remote) < vol(mine), `remote tick (${vol(remote)}) must be quieter than your own (${vol(mine)})`);
    assert.ok(/playerId!==ME/.test(GAME_JS) && /AudioFX\.keyRemote\(\)/.test(GAME_JS),
      "typing_preview must play the remote tick for somebody else's keystrokes");
  });
  t("the item-detail drawer closes on Escape", () => {
    assert.ok(/if\(e\.key!=="Escape" \|\| \$\("itemDetail"\)\.hidden\) return;/.test(GAME_JS),
      "itemDetail must own an Escape handler — the global one deliberately steps aside for it");
  });
}

/* =====================================================================
   WORD RUSH — one board, and a combo you can watch running out
   ===================================================================== */
{
  const RUSH_JS = fs.readFileSync(path.join(__dirname, "..", "public", "js", "word-rush.js"), "utf8");
  const INDEX = fs.readFileSync(path.join(__dirname, "..", "public", "index.html"), "utf8");
  const CSS = fs.readFileSync(path.join(__dirname, "..", "public", "css", "style.css"), "utf8");

  t("there is no shuffle — everybody in the room looks at the same board", () => {
    /* This is a RULE of the mode, not an omission. The entire social payload
       of Word Rush is that the person next to you was staring at exactly what
       you were staring at and did not see it; the moment two honeycombs read
       differently, "how did you not see that in the top-left" stops being a
       sentence anybody can say. So: no button, no handler, no local
       re-ordering of the server's letters anywhere. */
    assert.ok(!/rushShuffleBtn/.test(INDEX), "the shuffle button must not be in the page");
    assert.ok(!/rushShuffleBtn|function shuffleLetters/.test(RUSH_JS),
      "the shuffle handler must not be in the client");
  });

  t("the letters come from the server, in the server's order, and stay there", () => {
    // Every assignment to S.petals must be a straight copy of board.outer.
    const assigns = RUSH_JS.match(/S\.petals\s*=\s*[^;]+;/g) || [];
    assert.ok(assigns.length, "the client must take the letters from somewhere");
    for (const a of assigns)
      assert.ok(/\.outer/.test(a), "S.petals may only ever be the server's outer letters: " + a.trim());
  });

  t("the combo meter measures TIME LEFT, not streak length", () => {
    /* The bar used to be "how long is your streak", which only ever goes up —
       a scoreboard, not tension. It is now the window draining toward the
       instant the server says the chain dies, which is the thing that makes a
       player type faster. */
    assert.ok(/chainEndsAt/.test(RUSH_JS), "the client must read the server's combo deadline");
    assert.ok(/requestAnimationFrame/.test(RUSH_JS), "…and draw it every frame, not on a timer");
    const paint = RUSH_JS.slice(RUSH_JS.indexOf("function paintCombo("), RUSH_JS.indexOf("function resetCombo("));
    assert.ok(/S\.chainEndsAt - serverNow\(\)/.test(paint),
      "the width must come from the deadline on the ROOM's clock: " + paint.slice(0, 200));
  });

  t("the multiplier on screen is the one the server scored the word with", () => {
    /* The meter repaints every frame of the drain. Re-deriving the multiplier
       from the local ladder on each of those frames would let the badge
       quietly disagree with the scoreboard the moment a tuning change reached
       one side and not the other, so the server's number is stored and used. */
    assert.ok(/S\.comboMult\s*=/.test(RUSH_JS), "the server's multiplier must be kept");
    const paint = RUSH_JS.slice(RUSH_JS.indexOf("function paintCombo("), RUSH_JS.indexOf("function resetCombo("));
    assert.ok(/S\.comboMult/.test(paint) && !/ladderMult\(/.test(paint),
      "paintCombo must use the stored server multiplier, not look one up: " + paint.slice(0, 200));
  });

  t("the draining bar has no transition — a lagging meter is a lying meter", () => {
    const fill = CSS.slice(CSS.indexOf(".rush-heat-fill{"), CSS.indexOf(".rush-heat-label"));
    assert.ok(!/transition/.test(fill),
      "the fill is driven per-frame; a CSS transition would smear the last tenth of a second: " + fill);
  });

  t("losing a combo is an event, not a bar that quietly empties", () => {
    assert.ok(/function comboBreak\(/.test(RUSH_JS), "the break must be its own beat");
    const brk = RUSH_JS.slice(RUSH_JS.indexOf("function comboBreak("), RUSH_JS.indexOf("function paintFound("));
    assert.ok(/AudioFX\.rushComboBreak/.test(brk), "…and it must be audible");
    assert.ok(/showCall\(/.test(brk), "…and it must say so on screen");
  });

  t("the round ending is not the combo breaking", () => {
    /* A player sitting on a nine when the bomb goes off did not lose it; time
       ran out. resetCombo() tears down without the funeral. */
    const lock = RUSH_JS.slice(RUSH_JS.indexOf('socket.on("rush_lock"'), RUSH_JS.indexOf('socket.on("rush_round_result"'));
    assert.ok(/resetCombo\(\)/.test(lock) && !/comboBreak\(\)/.test(lock),
      "rush_lock must reset the combo silently: " + lock.slice(0, 300));
  });

  t("the combo badge reserves its own height — it can never move the board", () => {
    const badge = CSS.slice(CSS.indexOf(".rush-combo{"), CSS.indexOf(".rush-combo.show"));
    assert.ok(/min-height/.test(badge),
      "a badge that appears mid-streak must not push the honeycomb down under a thumb: " + badge);
  });

  t("nothing reaches AudioFX through `window` — that guard never opens", () => {
    /* THE BUG THIS EXISTS FOR: Word Rush shipped completely silent.

       game.js declares `const AudioFX = (() => {…})()` at the top level of a
       CLASSIC script. A top-level `const` goes into the global LEXICAL
       environment and NEVER onto the global object, so `window.AudioFX` is
       permanently `undefined` while the bare identifier works fine. Twenty-two
       lines in word-rush.js read `if (window.AudioFX) AudioFX.play(…)`, which
       looks exactly like a safe guard and is in fact a guard that can never
       open. No keystrokes, no finds, no pangram, no countdown, no explosion —
       for the whole mode, since it shipped.

       It is invisible in review (the call inside the guard is correct), and
       invisible at runtime (nothing throws — it just does nothing). A source
       scan is the only thing that catches it, so here it is. */
    const files = ["word-rush.js", "game.js", "fx.js", "gauntlet-fx.js", "cosmetics.js"];
    for (const f of files) {
      const src = fs.readFileSync(path.join(__dirname, "..", "public", "js", f), "utf8");
      const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
      assert.ok(!/window\s*\.\s*AudioFX/.test(code),
        f + " reads AudioFX off `window`, where it does not exist — that code is dead");
    }
    // …and the reason it does not exist, pinned, so the fix is not "undone"
    // later by helpfully assigning it to window and reintroducing two truths.
    const game = fs.readFileSync(path.join(__dirname, "..", "public", "js", "game.js"), "utf8");
    assert.ok(/^const AudioFX = \(\(\) =>/m.test(game),
      "AudioFX must stay a top-level const — this test's whole premise is that shape");
  });

  t("the mode is audible: every event in Word Rush reaches a cue", () => {
    /* The companion to the guard test above. A mode can also go silent by
       simply never calling anything, so every beat that should make a sound
       is named here against the call that makes it. */
    for (const [what, re] of [
      ["a keystroke", /AFX\(\)[\s\S]{0,80}rushLetter|AudioFX\.rushLetter\(/],
      ["a found word", /AudioFX\.rushWord\(/],
      ["a rejection", /AudioFX\.rushReject\(/],
      ["a pangram", /AudioFX\.rushPangram\(/],
      ["a new combo rung", /AudioFX\.rushCombo\(/],
      ["a losing combo", /AudioFX\.rushComboBreak/],
      ["the last ten seconds", /AudioFX\.rushClock\(/],
      ["the board arriving", /AudioFX\.rushBoard\(/],
      ["the board's performance", /AudioFX\.rushPerform\(/],
      ["the announcer's banner", /AudioFX\.rushCall\(/]
    ]) assert.ok(re.test(RUSH_JS), what + " makes no sound");
    // Guarded, every one of them: an older client without the cue must still
    // play the round rather than throw on the first keystroke.
    assert.ok(/const AFX = \(\) =>/.test(RUSH_JS), "the accessor must be the single way in");
  });

  t("a letter's note and the hex it lights are the same seat", () => {
    /* The instrument only works because the board never moves: a fixed seat
       can own a note. If the note came from anywhere other than the seat map
       the board paints, the tune and the ripple would drift apart. */
    assert.ok(/data-seat="\$\{i\}"/.test(RUSH_JS), "the hex must carry its own seat");
    assert.ok(/function seatOf\(/.test(RUSH_JS) && /function seatsOf\(/.test(RUSH_JS),
      "one seat lookup, used by both the sound and the light");
    const note = RUSH_JS.slice(RUSH_JS.indexOf("function noteFor("), RUSH_JS.indexOf("function backspace("));
    assert.ok(/seatOf\(ch\)/.test(note) && /data-letter=/.test(note),
      "the note played and the hex lit must come from the same lookup: " + note.slice(0, 200));
  });

  t("what you are typing is worth something — and it is never a hint", () => {
    /* Typing used to be neutral: letters assembled in silence, verdict after
       the enter key. The box now says what a word of that SHAPE would pay.
       The line that must never be crossed is that it stays arithmetic on the
       player's own letters — it knows the scoring table, it does not know the
       answer list, and a real word and a nonsense word of the same shape are
       told exactly the same thing. */
    const fn = RUSH_JS.slice(RUSH_JS.indexOf("function paintWorth("), RUSH_JS.indexOf("function wordBase("));
    assert.ok(fn, "paintWorth must exist");
    assert.ok(!/wordSet|answers|puzzle\.words|totalWords/.test(fn),
      "the readout may not consult anything about which words exist: " + fn.slice(0, 200));
    assert.ok(/S\.rules|rules\./.test(fn), "…it reads the scoring table the server sent");
    assert.ok(/raw\.length < min/.test(fn), "…and says nothing about a word too short to score");
    // The curve it promises has to be the curve the server pays.
    const base = RUSH_JS.slice(RUSH_JS.indexOf("function wordBase("), RUSH_JS.indexOf("function wordBase(") + 500);
    assert.ok(/baseByLen/.test(base), "the curve must come from the server's own table");
  });

  t("the round intro is built once, not retyped eight times a second", () => {
    /* It used to rewrite the whole overlay's innerHTML every 120ms, which
       restarted every animation on it before it had played two frames — the
       reason the intro could not feel like anything. */
    const fn = RUSH_JS.slice(RUSH_JS.indexOf("function runIntro("), RUSH_JS.indexOf("SOCKET"));
    const body = fn.slice(0, fn.indexOf("\n  }") + 4);
    assert.ok((body.match(/overlay\(/g) || []).length === 1,
      "the overlay must be built exactly once per intro: " + body.slice(0, 300));
    assert.ok(/rushIntroCount/.test(body), "…and only the digit inside it updated");
  });

  t("the match film is decoration over the wait, never a cost to the round", () => {
    /* The server starts the clock at a FIXED instant whatever the client is
       doing (RUSH_INTRO_MS), so a cinematic that thinks in durations instead
       of deadlines eats the 3·2·1 — the part that tells a player when to
       start typing. These pin the three properties that stop that: the
       countdown is reserved first, a window too short is declined outright
       rather than truncated, and the countdown is armed on every path. */
    const FX = fs.readFileSync(path.join(__dirname, "..", "public", "js", "rush-fx.js"), "utf8");
    assert.ok(/COUNTDOWN_RESERVE_MS/.test(FX), "the countdown must be reserved by name");
    assert.ok(/budget\s*<\s*MIN_MS/.test(FX), "too short a window must be declined, not rushed");
    assert.ok(/reducedNow\(\)/.test(FX), "reduced motion must not play at all");
    // …and every path through the caller arms the countdown.
    const at = RUSH_JS.indexOf("function openTheMatch(");
    assert.ok(at > 0, "openTheMatch must exist");
    // Bounded by the function's own closing brace, not by a character count —
    // a window that has to be widened every time a comment is added is a
    // window that will one day be widened past the thing it is guarding.
    const open = RUSH_JS.slice(at);
    const body = open.slice(0, open.indexOf("\n  }") + 4);
    assert.ok(body.length > 100 && body.length < 4000, "the body must be the FUNCTION: " + body.length);
    assert.strictEqual((body.match(/runIntro\(startsAt\)/g) || []).length, 3,
      "runIntro must be armed on all three paths (declined, resolved, rejected): " + body);
    assert.ok(/\.catch\(/.test(body), "a cinematic that throws must not swallow the countdown");
  });

  t("…and it is once per MATCH, not once per round", () => {
    /* Rounds two and three of a best-of are the same sixty seconds
       continuing. A film in front of each of them is a toll booth. */
    const at = RUSH_JS.indexOf("function openTheMatch(");
    const open = RUSH_JS.slice(at);
    const body = open.slice(0, open.indexOf("\n  }") + 4);
    assert.ok(/S\.round \|\| 1\) <= 1/.test(body), "the film must be gated to the first round: " + body.slice(0, 300));
  });

  t("…and nothing it builds is left running behind a screen nobody is on", () => {
    const FX = fs.readFileSync(path.join(__dirname, "..", "public", "js", "rush-fx.js"), "utf8");
    assert.ok(/function teardown\(/.test(FX), "the overlay's animated children must have one place to stop existing");
    const td = FX.slice(FX.indexOf("function teardown("), FX.indexOf("function skip("));
    assert.ok(/hidden = true/.test(td) && /clear\(/.test(td), "teardown must empty AND hide: " + td);
    // The round starting is the hard deadline, whatever the film's timer thinks.
    assert.ok(/RushFX\.playing\(\)\) RushFX\.skip\(\)/.test(RUSH_JS),
      "a round starting, a resync and a lobby exit must each kill a film still on screen");
    assert.strictEqual((RUSH_JS.match(/RushFX\.skip\(\)/g) || []).length, 3,
      "all three of rush_go, rush_resync and reset must kill it");
  });

  t("the film is about THIS board, not about the mode's name", () => {
    /* A cinematic that announces a title over a picture of nothing is a
       splash screen, and a splash screen is a toll booth you pay every match.
       This one is built from the board payload, so it has real content every
       time by construction. */
    const FX = fs.readFileSync(path.join(__dirname, "..", "public", "js", "rush-fx.js"), "utf8");
    const comb = FX.slice(FX.indexOf("function buildComb("), FX.indexOf("function buildStorm("));
    assert.ok(/board\.outer/.test(comb) && /board\.center/.test(comb),
      "the comb must be built from the real board: " + comb.slice(0, 200));
    const stats = FX.slice(FX.indexOf("function buildStats("), FX.indexOf("function buildTitle("));
    assert.ok(/totalWords/.test(stats) && /totalPangrams/.test(stats),
      "the stat strip must be real numbers off the board payload");
    // Variety, asserted rather than assumed.
    for (const k of ["PALETTES", "ARRIVALS", "EFFECTS", "KICKERS", "TAGLINES"])
      assert.ok(new RegExp("const " + k + " = \\[").test(FX), "missing roll table: " + k);
  });

  t("the film does not end — it hands the board over", () => {
    /* A film that fades out and hands over to a countdown over a board that
       was already sitting there moves the original complaint 2.5 seconds
       later rather than answering it. The last act is a FLIP onto the real
       element, and these pin the three things that keep it honest. */
    const FX = fs.readFileSync(path.join(__dirname, "..", "public", "js", "rush-fx.js"), "utf8");
    const h = FX.slice(FX.indexOf("function handoff("), FX.indexOf("* Play the opening."));
    // It measures BOTH real elements. A handoff that positions by hand is a
    // handoff that is wrong the first time anything about the layout changes.
    assert.ok(/getBoundingClientRect/.test(h) && /dest\.children/.test(h),
      "the flight must be measured off the live comb, not assumed: " + h.slice(0, 300));
    // It refuses rather than guesses.
    assert.ok(/seats\.length !== ghosts\.length/.test(h), "a different number of seats must refuse");
    assert.ok(/!b\.width \|\| !b\.height/.test(h), "a destination with no box (a screen nobody is on) must refuse");
    assert.ok((h.match(/return false/g) || []).length >= 3, "every refusal must fall back, never throw");
    // Transform and opacity only — the house rule the whole overlay lives by.
    assert.ok(/--hx/.test(h) && /--hs/.test(h) && !/\.style\.(top|left|width|height)\s*=/.test(h),
      "the flight must be transform-only");
  });

  t("…and the flight is paid for out of the film's budget, never the countdown", () => {
    /* The 3·2·1 is the part that tells a player when to start typing. A tail
       that grew from 170ms to 420ms and took the difference out of the
       reserve would be the film costing the round exactly what it promises
       never to cost it. */
    const FX = fs.readFileSync(path.join(__dirname, "..", "public", "js", "rush-fx.js"), "utf8");
    assert.ok(/const SHOW_MS = FULL_MS - HANDOFF_MS/.test(FX),
      "the show must be the budget MINUS the flight");
    assert.ok(/r\.showMs = budget - r\.handMs/.test(FX),
      "the split must come out of the budget the film already had");
    // …and the timeline is scaled by the SHOW, so a short window plays a
    // faster film plus a shorter flight rather than a clipped one.
    assert.ok(/--rfx-t", \(r\.showMs \/ SHOW_MS\)/.test(FX),
      "the timeline must be scaled by the show, not by the whole budget");
  });

  t("…and seven letters in the air still count as a film on screen", () => {
    /* `playing()` is what rush_go, a resync and a lobby exit ask before
       killing whatever is up. If it went false when the FLIGHT started rather
       than when the last node went, a round could start underneath letters
       still moving — which is the one thing those three deadlines exist to
       stop. */
    const FX = fs.readFileSync(path.join(__dirname, "..", "public", "js", "rush-fx.js"), "utf8");
    const fin = FX.slice(FX.indexOf("const finish = how =>"), FX.indexOf("const timer = setTimeout"));
    assert.ok(!/live = null;/.test(fin.slice(0, fin.indexOf("function settle"))),
      "live must stay armed through the flight: " + fin.slice(0, 400));
    assert.ok(/live = \(\) => \{ clearTimeout\(end\); settle\(\); \}/.test(fin),
      "and calling it must end the flight now rather than wait it out");
    assert.ok(/function settle\(\)[\s\S]*live = null;[\s\S]*teardown\(root, dest\)/.test(fin),
      "…and only the teardown may clear it");
  });

  t("the match keeps the colour it was opened in", () => {
    /* The film rolled one of six palettes and used to take it with it — two
       and a half seconds of one colour scheme, then sixty of another. */
    assert.ok(/function keepTheRoom\(/.test(RUSH_JS) && /function dropTheRoom\(/.test(RUSH_JS),
      "the roll must be kept, and the room must belong to the match");
    const keep = RUSH_JS.slice(RUSH_JS.indexOf("function keepTheRoom("), RUSH_JS.indexOf("function dropTheRoom("));
    for (const v of ["--rush-a", "--rush-b", "--rush-c"])
      assert.ok(keep.includes(v), "the whole roll must reach the stylesheet: " + v);
    // A palette left behind is a screen that is a different colour for reasons
    // nobody can see, so it is dropped on both ends of a match.
    const reset = RUSH_JS.slice(RUSH_JS.indexOf("RUSH.reset = () =>"));
    assert.ok(/dropTheRoom\(\)/.test(reset), "a lobby exit must take the room with it");
    assert.ok((RUSH_JS.match(/dropTheRoom\(\)/g) || []).length >= 3,
      "…and so must a new match starting");

    /* THE SAFETY PROPERTY. The stylesheet's defaults ARE the values that were
       hardcoded in it before any of this existed, so no film — declined,
       reduced motion, a late join, the script failing to load — is the mode
       exactly as it was. */
    const decl = CSS.slice(CSS.indexOf("#screen-rush{max-width:1100px"), CSS.indexOf("#screen-rush.active{"));
    assert.ok(/--rush-a:var\(--fuse\)/.test(decl), "the hero must default to the old honey: " + decl);
    assert.ok(/--rush-b:#ff9e00/.test(decl), "…and so must the accent it burned into");
    assert.ok(/--rush-c:#1a1030/.test(decl), "…and the ground");
  });

  t("…but a signal never depends on a dice roll", () => {
    /* Red at ten seconds and green on GO are things a player learns once. A
       signal that changes colour between matches is one they have to re-read
       instead of recognise, so the escalation overrides the palette outright
       rather than tinting with it. */
    const fin = CSS.slice(CSS.indexOf("#screen-rush.final{"), CSS.indexOf("@keyframes rushPulse"));
    assert.ok(/--rush-accent:var\(--hot\)/.test(fin) && !/var\(--rush-a\)/.test(fin),
      "the last ten seconds must be red whatever was rolled: " + fin.slice(0, 400));
    const go = CSS.slice(CSS.indexOf(".rush-go{"), CSS.indexOf("@keyframes rushGo"));
    assert.ok(/color:var\(--good\)/.test(go) && !/--rush-a/.test(go),
      "GO must be green whatever was rolled: " + go);
  });

  t("…and a board that was flown into its seats is not dealt a second time", () => {
    /* combArrive deals the seven hexes in from nothing, which is right when GO
       is the first time a player has seen them and wrong when the film put
       them there four seconds ago — that is the film and the round disagreeing
       about what just happened, which is the seam this removes. */
    assert.ok(/function combIgnite\(/.test(RUSH_JS), "a handed-over board needs its own GO");
    assert.ok(/if \(S\.handedOff\) \{ combIgnite\(\); S\.handedOff = false; \}\s*\n\s*else combArrive\(\);/.test(RUSH_JS),
      "GO must choose between waking the board and dealing it");
    const ign = RUSH_JS.slice(RUSH_JS.indexOf("function combIgnite("), RUSH_JS.indexOf("/* …and the board shutting"));
    assert.ok(/querySelectorAll\("\.rush-hex"\)/.test(ign) && !/createElement/.test(ign),
      "…and must cost no new elements: " + ign.slice(0, 300));
  });

  t("the letterbox is one element, so the screen changes shape twice a match", () => {
    /* Bars that lived on the overlay would blink out in the gap between the
       countdown being cleared and GO arriving — one frame of the screen
       changing shape twice, which is the opposite of what they are for. */
    const html = fs.readFileSync(path.join(__dirname, "..", "public", "index.html"), "utf8");
    assert.ok(/class="rush-curtain"/.test(html), "the letterbox needs an element of its own");
    assert.ok(/#screen-rush\.lit\.opening \.rush-curtain i\{transform:translateY\(0\)/.test(CSS),
      "it must be at rest while the opening runs, not animating in");
    assert.ok(/#screen-rush\.lit\.curtain-up \.rush-curtain\{visibility:visible\}/.test(CSS),
      "…and go up exactly once");
    // Off-screen and inert unless a palette was actually kept.
    assert.ok(/\.rush-curtain\{[^}]*visibility:hidden\}/.test(CSS),
      "a match with no film must have no letterbox at all");
    // Every gate in the blend hangs off `lit`, which only a kept roll sets.
    for (const rule of ["#screen-rush.lit::before", "#screen-rush.lit .rush-overlay.intro"])
      assert.ok(CSS.includes(rule), "the blend must be gated on a kept palette: " + rule);
  });

  t("sparks burst out of a thing, not out of a coerced element", () => {
    /* FXE.sparkBurst's signature is (x, y, n, colour) — COORDINATES. Word Rush
       had been passing it an element with y undefined, which never threw
       (GSAP coerced the pair into some position) and so quietly scattered
       sparks at nonsense points across the window instead of at the thing
       they were meant to come out of. Silent visual clutter is still clutter. */
    const calls = RUSH_JS.match(/FXE\.sparkBurst\([^)]*\)/g) || [];
    for (const c of calls)
      assert.ok(/\bb\.left|getBoundingClientRect|\d/.test(c),
        "sparkBurst takes coordinates, not an element: " + c);
    assert.ok(/function sparkAt\(/.test(RUSH_JS),
      "the element → coordinates conversion belongs in one place");
  });

  t("Word Rush has its own combo voice, and it climbs", () => {
    const GAME = fs.readFileSync(path.join(__dirname, "..", "public", "js", "game.js"), "utf8");
    assert.ok(/rushCombo\(chain=1\)\{/.test(GAME), "AudioFX.rushCombo must exist");
    const cue = GAME.slice(GAME.indexOf("rushCombo(chain=1){"), GAME.indexOf("rushComboBreak("));
    assert.ok(/renderCue\(SBAudioCore\.rushComboCue/.test(cue),
      "the combo must be played by the house band, not by bare oscillators: " + cue);
    assert.ok(/rate:1\+climb/.test(cue), "…and the sample must bend up with the chain: " + cue);
    assert.ok(/AudioFX\.rushCombo/.test(RUSH_JS), "…and the mode must actually call it");
  });
}

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
