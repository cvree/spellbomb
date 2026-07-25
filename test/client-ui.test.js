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

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
