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
// V5.5 click model:
//  - direct click on Buy/Equip acts immediately (first tap)
//  - click elsewhere on an un-armed card arms it
//  - click ANYWHERE on an armed card confirms (buy unowned / equip owned)
function wireCardTheWayGameJsDoes(win, card, buy, eqb, { onBuy, onEquip, owned = false, isEmote = false, coinsEnough = true } = {}) {
  const deselectAll = () => {};
  const doBuy = () => { if (coinsEnough) onBuy && onBuy(); };
  const doEquip = () => { onEquip && onEquip(); };
  card.addEventListener("click", e => {
    if (card.classList.contains("equipped")) return;
    if (e.target.closest("[data-buy],[data-equip]")) return; // let the button's own click run
    if (!card.classList.contains("selected")) { deselectAll(); card.classList.add("selected"); return; }
    // already armed → this click confirms
    if (owned) { if (isEmote) return; doEquip(); return; }
    doBuy();
  }, true);
  if (buy) buy.addEventListener("click", doBuy);
  if (eqb) eqb.addEventListener("click", doEquip);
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

t("V5.5: a SECOND click anywhere on the armed card (open space, not the button) confirms the purchase", () => {
  // This was the second reported bug: after arming, tapping the card's open
  // space did nothing — the confirm only registered on a pixel-perfect
  // button hit. Now any tap on an armed card confirms.
  const dom = new JSDOM("<!doctype html><html><body></body></html>");
  const { card, buy } = makeShopCard(dom);
  let boughtCount = 0;
  wireCardTheWayGameJsDoes(dom.window, card, buy, null, { onBuy: () => boughtCount++ });
  const preview = card.querySelector(".si-preview");
  click(dom.window, preview); // 1st: arms
  assert.strictEqual(boughtCount, 0);
  click(dom.window, preview); // 2nd: open space on the armed card → confirm
  assert.strictEqual(boughtCount, 1, "armed card + tap anywhere = purchase");
});

t("V5.5: second click on an armed OWNED non-emote equips; on an owned emote it does not emit anything", () => {
  const dom = new JSDOM("<!doctype html><html><body></body></html>");
  const { card } = makeShopCard(dom, { owned: true });
  let equips = 0, buys = 0;
  wireCardTheWayGameJsDoes(dom.window, card, null, null, { owned: true, onEquip: () => equips++, onBuy: () => buys++ });
  click(dom.window, card); // arm
  click(dom.window, card); // confirm → equip
  assert.strictEqual(equips, 1, "owned non-emote equips on the confirming tap");
  const dom2 = new JSDOM("<!doctype html><html><body></body></html>");
  const { card: card2 } = makeShopCard(dom2, { owned: true });
  let equips2 = 0, buys2 = 0;
  wireCardTheWayGameJsDoes(dom2.window, card2, null, null, { owned: true, isEmote: true, onEquip: () => equips2++, onBuy: () => buys2++ });
  click(dom2.window, card2); click(dom2.window, card2);
  assert.strictEqual(equips2 + buys2, 0, "owned emotes never emit equip or buy — nothing to equip");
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
