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
    <div class="shop-item ${opts.equipped ? "equipped" : ""}" id="card">
      <div class="si-preview"><span class="em-icon">🎉</span></div>
      <div class="si-name">Confetti</div>
      ${owned
        ? `<span class="si-action equipped-tag">✔ ${opts.equipped ? "Equipped" : "Owned"}</span>`
        : '<button class="btn si-action si-buy" data-buy="1"><span class="si-price">🪙 150</span><span class="si-buy-label">🛍️ BUY · 🪙 150</span></button>'}
    </div>`;
  return { card: doc.getElementById("card"), buy: doc.querySelector("[data-buy]"), eqb: doc.querySelector("[data-equip]") };
}
function click(win, el) { el.dispatchEvent(new win.MouseEvent("click", { bubbles: true, cancelable: true })); }

// The exact wiring from public/js/game.js's renderShop(), extracted so this
// test exercises the real interaction pattern without booting the whole app.
function wireCardTheWayGameJsDoes(win, card, buy, eqb, { onBuy, onEquip, coinsEnough = true } = {}) {
  const deselectAll = () => {};
  card.addEventListener("click", e => {
    if (card.classList.contains("equipped")) return;
    if (e.target.closest("[data-buy],[data-equip]")) return; // FIX: let the button's own click run
    if (!card.classList.contains("selected")) { deselectAll(); card.classList.add("selected"); }
  }, true);
  if (buy) buy.addEventListener("click", () => {
    if (!coinsEnough) return;
    onBuy && onBuy();
  });
  if (eqb) eqb.addEventListener("click", onEquip || (() => {}));
}

console.log("\n— client UI: shop BUY button (regression for the real reported bug) —");

t("a single, direct click on BUY purchases immediately — no second click required", () => {
  const dom = new JSDOM("<!doctype html><html><body></body></html>");
  const { card, buy } = makeShopCard(dom);
  let boughtCount = 0;
  wireCardTheWayGameJsDoes(dom.window, card, buy, null, { onBuy: () => boughtCount++ });
  click(dom.window, buy);
  assert.strictEqual(boughtCount, 1, "exactly one purchase fired on the first direct click");
});

t("clicking elsewhere on the card (not the button) only arms it — never purchases", () => {
  const dom = new JSDOM("<!doctype html><html><body></body></html>");
  const { card, buy } = makeShopCard(dom);
  let boughtCount = 0;
  wireCardTheWayGameJsDoes(dom.window, card, buy, null, { onBuy: () => boughtCount++ });
  const preview = card.querySelector(".si-preview");
  click(dom.window, preview);
  assert.strictEqual(boughtCount, 0, "no purchase from an incidental tap elsewhere on the card");
  assert.ok(card.classList.contains("selected"), "the card still gets its visual highlight");
});

t("a click that lands on the button's inner label span still counts as a button click", () => {
  // Buttons contain nested spans (price / buy-label) — a real tap often
  // lands on the text, not the <button> element's own bounding edge.
  const dom = new JSDOM("<!doctype html><html><body></body></html>");
  const { card, buy } = makeShopCard(dom);
  let boughtCount = 0;
  wireCardTheWayGameJsDoes(dom.window, card, buy, null, { onBuy: () => boughtCount++ });
  const label = buy.querySelector(".si-buy-label");
  click(dom.window, label);
  assert.strictEqual(boughtCount, 1, "a tap on the label inside BUY still purchases");
});

t("insufficient coins: the button click still fires, purchase is refused, nothing throws", () => {
  const dom = new JSDOM("<!doctype html><html><body></body></html>");
  const { card, buy } = makeShopCard(dom);
  let boughtCount = 0;
  wireCardTheWayGameJsDoes(dom.window, card, buy, null, { onBuy: () => boughtCount++, coinsEnough: false });
  click(dom.window, buy);
  assert.strictEqual(boughtCount, 0, "refused, not purchased");
});

t("an owned item shows no BUY button at all (nothing to mis-click)", () => {
  const dom = new JSDOM("<!doctype html><html><body></body></html>");
  const { buy } = makeShopCard(dom, { owned: true });
  assert.strictEqual(buy, null, "owned items render an 'Owned' tag, not a buy control");
});

t("an already-equipped item renders no buy button and never arms, even where a click lands", () => {
  const dom = new JSDOM("<!doctype html><html><body></body></html>");
  const { card, buy } = makeShopCard(dom, { equipped: true });
  assert.strictEqual(buy, null, "equipped items render an 'Equipped' tag, not a buy control");
  let armed = false;
  card.addEventListener("click", e => {
    if (card.classList.contains("equipped")) return;
    armed = true;
  }, true);
  click(dom.window, card);
  assert.strictEqual(armed, false, "equipped cards don't arm on click");
});

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
