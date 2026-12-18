"use strict";
/* =====================================================================
   SpellBomb patch art — one drawing per update, done in MS Paint.

   Not "MS Paint themed". Actually drawn the way a thing gets drawn in MS
   Paint at 2am: a white canvas, a 3px black pencil outline that wobbles
   because it was drawn with a mouse, and flat bucket fills straight out of
   the default 16-colour palette. No gradients, no shadows, no anti-aliased
   curves, nothing a 1995 paint program could not produce.

   WHY IT LOOKS LIKE THIS
     · shape-rendering="crispEdges" kills anti-aliasing, which is what makes
       a diagonal line look like a staircase — the single most Paint thing
       about Paint.
     · Every outline is stroke #000 with square caps and joins. Paint's
       pencil has no round joins.
     · Fills come from PAL below and nowhere else. Sixteen colours is the
       whole box of crayons.
     · Lines are drawn slightly off-true on purpose (a 4px drift here and
       there). A perfectly straight mouse line is the one thing nobody has
       ever managed.

   HOW TO ADD ONE
     Add a key to ART matching the patch's `version` in patch-notes.js, whose
     value returns an SVG string. Draw the UPDATE — the thing that changed, as
     a picture a player would recognise. Keep it to the palette, keep the
     viewBox at 0 0 320 180, and keep it readable at 300px wide on a phone.
     A version with no entry here falls back to DEFAULT_ART, so a patch note
     never breaks for want of a drawing.

   Loaded into the page as window.SBPatchArt and require()-able from Node so
   a test can check every patch note has art that is real SVG.
   ===================================================================== */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.SBPatchArt = factory();
})(typeof self !== "undefined" ? self : this, function () {

  /* The default MS Paint palette, top row and the useful half of the bottom. */
  const PAL = {
    black: "#000000", grey: "#808080", silver: "#c0c0c0", white: "#ffffff",
    maroon: "#800000", red: "#ff0000", olive: "#808000", yellow: "#ffff00",
    green: "#008000", lime: "#00ff00", teal: "#008080", cyan: "#00ffff",
    navy: "#000080", blue: "#0000ff", purple: "#800080", magenta: "#ff00ff",
    skin: "#ffc8a0", brown: "#a05000"
  };

  /* Every drawing shares this: the canvas, the pencil, and the refusal to
     anti-alias anything. `body` is the drawing; `alt` is what a screen reader
     is told, because a picture that only sighted players get is half a note. */
  function canvas(alt, body) {
    return '<svg class="pa-svg" viewBox="0 0 320 180" role="img" aria-label="' +
      String(alt).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])) +
      '" shape-rendering="crispEdges" xmlns="http://www.w3.org/2000/svg">' +
      '<rect width="320" height="180" fill="' + PAL.white + '"/>' +
      body +
      "</svg>";
  }
  /* The pencil. Square everything — Paint has no round joins. */
  const INK = 'fill="none" stroke="' + PAL.black + '" stroke-width="3" stroke-linecap="square" stroke-linejoin="miter"';
  const INK2 = 'fill="none" stroke="' + PAL.black + '" stroke-width="2" stroke-linecap="square" stroke-linejoin="miter"';
  /* Filled shape with the pencil outline still on it — the bucket-fill look. */
  function fill(c) { return 'fill="' + c + '" stroke="' + PAL.black + '" stroke-width="3" stroke-linejoin="miter"'; }
  /* The Paint text tool: one bitmap font, no kerning, always slightly too big. */
  function label(x, y, text, size, color) {
    return '<text x="' + x + '" y="' + y + '" font-family="Courier New,monospace" font-size="' + (size || 13) +
      '" font-weight="bold" fill="' + (color || PAL.black) + '" text-anchor="middle">' + text + "</text>";
  }

  /* A bomb, drawn badly, on purpose. Used by most of these. */
  function bomb(cx, cy, r, lit) {
    return '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" ' + fill(PAL.black) + "/>" +
      // the highlight everyone puts on a sphere and nobody puts in the right place
      '<path d="M' + (cx - r * 0.45) + " " + (cy - r * 0.4) + "l" + (r * 0.3) + " " + (-r * 0.16) + '" ' +
      'stroke="' + PAL.white + '" stroke-width="4" stroke-linecap="square" fill="none"/>' +
      '<rect x="' + (cx - 6) + '" y="' + (cy - r - 9) + '" width="12" height="10" ' + fill(PAL.grey) + "/>" +
      '<path d="M' + cx + " " + (cy - r - 9) + "q10 -14 20 -4" + '" ' + INK + "/>" +
      (lit ? '<path d="M' + (cx + 20) + " " + (cy - r - 13) + "l6 -8 l3 7 l7 -4 l-4 9 z" + '" ' + fill(PAL.yellow) + "/>" : "");
  }

  /* A hexagon, for the Word Rush honeycomb. Flat-topped, drawn as six
     straight lines because Paint's polygon tool is six straight lines. */
  function hex(cx, cy, r, color) {
    const pts = [];
    for (let i = 0; i < 6; i++) {
      const a = Math.PI / 180 * (60 * i - 90);
      pts.push(Math.round(cx + r * Math.cos(a)) + "," + Math.round(cy + r * Math.sin(a)));
    }
    return '<polygon points="' + pts.join(" ") + '" ' + fill(color) + "/>";
  }

  /* A chest with its lid already off, drawn as two boxes: the base sitting on
     the line, and the lid floating a fixed distance above it. The distance is
     the same for every chest on the canvas on purpose — six lids at identical
     heights is how a still picture says "at the same time". */
  function chest(cx, baseY) {
    const w = 40, h = 24, lidH = 11, gap = 15;
    return '<rect x="' + (cx - w / 2) + '" y="' + (baseY - h) + '" width="' + w + '" height="' + h + '" ' +
        fill(PAL.yellow) + "/>" +
      // the keyhole, so it reads as a chest and not a crate
      '<rect x="' + (cx - 4) + '" y="' + (baseY - h + 7) + '" width="8" height="10" ' + fill(PAL.brown) + "/>" +
      // the light coming out of the open box
      '<path d="M' + (cx - 12) + " " + (baseY - h) + "l-6 -12 M" + cx + " " + (baseY - h) + "l0 -14 M" +
        (cx + 12) + " " + (baseY - h) + "l6 -12" + '" stroke="' + PAL.yellow +
        '" stroke-width="3" stroke-linecap="square" fill="none"/>' +
      // the lid, in the air, at the same height as every other lid here
      '<rect x="' + (cx - w / 2 - 2) + '" y="' + (baseY - h - gap - lidH) + '" width="' + (w + 4) +
        '" height="' + lidH + '" ' + fill(PAL.brown) + "/>";
  }

  /* One small room with its own lamp in it: a window with a coloured title
     bar and a glowing bulb, drawn four times in four colours. The lamp is a
     circle with four straight rays, because that is how a light gets drawn
     by anybody who has ever drawn a light. */
  function lilRoom(x, y, color) {
    const cx = x + 29, cy = y + 30;
    return '<rect x="' + x + '" y="' + y + '" width="58" height="50" ' + fill(PAL.white) + "/>" +
      '<rect x="' + (x + 4) + '" y="' + (y + 4) + '" width="50" height="10" ' + fill(color) + "/>" +
      '<circle cx="' + cx + '" cy="' + cy + '" r="9" ' + fill(color) + "/>" +
      '<path d="M' + cx + " " + (cy - 14) + "l0 -5 M" + cx + " " + (cy + 14) + "l0 5 M" +
        (cx - 14) + " " + cy + "l-5 0 M" + (cx + 14) + " " + cy + "l5 0" +
        '" stroke="' + PAL.black + '" stroke-width="2" stroke-linecap="square" fill="none"/>';
  }

  /* A music note: a filled head and a straight flagged stem. Drawn with a
     rectangle head rather than an ellipse because Paint's ellipse tool and
     crispEdges together produce a shape nobody would call a note. */
  function note(x, y, color) {
    return '<rect x="' + (x - 7) + '" y="' + (y - 6) + '" width="14" height="12" ' + fill(color || PAL.navy) + "/>" +
      '<path d="M' + (x + 7) + " " + (y - 6) + "l0 -26 l11 5" + '" ' + INK + "/>";
  }

  /* A player, drawn as the stick figure everyone draws first. */
  function guy(x, y, shirt, opts) {
    const o = opts || {};
    return '<circle cx="' + x + '" cy="' + y + '" r="13" ' + fill(o.head || PAL.skin) + "/>" +
      // eyes: two dots, always a bit too far apart
      '<rect x="' + (x - 6) + '" y="' + (y - 4) + '" width="3" height="3" fill="' + PAL.black + '"/>' +
      '<rect x="' + (x + 3) + '" y="' + (y - 4) + '" width="3" height="3" fill="' + PAL.black + '"/>' +
      (o.sad
        ? '<path d="M' + (x - 6) + " " + (y + 8) + "q6 -6 12 0" + '" ' + INK2 + "/>"
        : '<path d="M' + (x - 6) + " " + (y + 4) + "q6 7 12 0" + '" ' + INK2 + "/>") +
      '<rect x="' + (x - 12) + '" y="' + (y + 15) + '" width="24" height="26" ' + fill(shirt) + "/>" +
      '<path d="M' + (x - 12) + " " + (y + 22) + "l-11 9 M" + (x + 12) + " " + (y + 22) + "l11 9" + '" ' + INK + "/>";
  }

  /* A padlock: a body and a shackle. Two shapes, because a padlock drawn
     with more than two shapes stops being a padlock. */
  function padlock(cx, cy) {
    return '<path d="M' + (cx - 5) + " " + (cy - 4) + "l0 -5 q5 -7 10 0 l0 5" + '" ' + INK2 + "/>" +
      '<rect x="' + (cx - 8) + '" y="' + (cy - 4) + '" width="16" height="13" ' + fill(PAL.yellow) + "/>" +
      '<rect x="' + (cx - 1) + '" y="' + (cy + 1) + '" width="2" height="5" fill="' + PAL.black + '"/>';
  }
  /* An arrow, head included. The head is worked out from the angle so the
     four of them point at the same box from four different directions. */
  function arrow(x1, y1, x2, y2, color) {
    const a = Math.atan2(y2 - y1, x2 - x1), h = 9;
    const p = (ang, len) => Math.round(x2 - len * Math.cos(a + ang)) + "," + Math.round(y2 - len * Math.sin(a + ang));
    return '<path d="M' + x1 + " " + y1 + "L" + x2 + " " + y2 + '" stroke="' + (color || PAL.black) +
      '" stroke-width="3" stroke-linecap="square" fill="none"/>' +
      '<polygon points="' + x2 + "," + y2 + " " + p(0.5, h) + " " + p(-0.5, h) +
      '" fill="' + (color || PAL.black) + '"/>';
  }
  /* A door with a padlock on it and its name over the top — one of the four
     places you are not going until the match is over. */
  function shutRoom(x, y, text) {
    return '<rect x="' + x + '" y="' + y + '" width="58" height="40" ' + fill(PAL.silver) + "/>" +
      label(x + 29, y + 14, text, 10, PAL.grey) +
      padlock(x + 29, y + 27);
  }

  const ART = {
    /* ---- 14.1 : three fixes, three panels ----
       LEFT is the way out: a door, an arrow through it, and on the other
       side the PLAY button — the home screen you land on, whole.
       MIDDLE is the shine: a bomb with its streak of light on the ball, and
       beside it the grey box the light used to fill, crossed out in red.
       RIGHT is the speed: a speedometer with the needle over in the fast end. */
    /* 14.4 — the speed update. LEFT is a fat parcel squashed down into a
       small one. RIGHT is a rocket taking off from a phone. */
    "14.4": () => canvas(
      "A hand-drawn picture in two panels. The left panel, labelled SMALLER, shows a big brown box with an arrow pointing to a much smaller brown box. The right panel, labelled FASTER, shows a red rocket flying up out of a grey phone screen with yellow flames under it.",
      '<path d="M160 22 l0 132" stroke="' + PAL.black + '" stroke-width="3" stroke-dasharray="6 5" fill="none"/>' +
      label(80, 18, "SMALLER", 10, PAL.black) +
      label(240, 18, "FASTER", 10, PAL.black) +
      // ---- LEFT: big box, arrow, small box.
      '<rect x="14" y="60" width="62" height="62" ' + fill(PAL.brown) + "/>" +
      '<path d="M14 80 l62 0 M45 60 l0 20" ' + INK + "/>" +
      '<path d="M86 92 l22 0 m-8 -8 l8 8 l-8 8" ' + INK + "/>" +
      '<rect x="118" y="80" width="26" height="26" ' + fill(PAL.brown) + "/>" +
      label(80, 150, "1/3 THE SIZE", 9, PAL.grey) +
      // ---- RIGHT: a rocket off a phone.
      '<rect x="210" y="96" width="60" height="62" ' + fill(PAL.silver) + "/>" +
      '<rect x="218" y="104" width="44" height="40" ' + fill(PAL.white) + "/>" +
      '<path d="M240 34 l12 22 l0 30 l-24 0 l0 -30 z" ' + fill(PAL.red) + "/>" +
      '<circle cx="240" cy="62" r="5" ' + fill(PAL.cyan) + "/>" +
      '<path d="M232 88 l8 16 l8 -16 z" ' + fill(PAL.yellow) + "/>"
    ),
    /* 14.3 — the voice update. LEFT is the voice: a big red mouth with
       sound waves coming out, saying a word. MIDDLE is the lock: a padlock
       over a row of hidden letters. RIGHT is the choice: three little faces,
       one with a star over it. */
    "14.3": () => canvas(
      "A hand-drawn picture in three panels. The left panel, labelled VOICE, shows a big red mouth with three curved sound waves coming out of it. The middle panel, labelled LOCKED, shows a yellow padlock in front of a row of question marks. The right panel, labelled PICK ONE, shows three round faces in a row, the first with a yellow star above it.",
      '<path d="M107 22 l0 132 M213 22 l0 132" stroke="' + PAL.black +
        '" stroke-width="3" stroke-dasharray="6 5" fill="none"/>' +
      label(56, 18, "VOICE", 10, PAL.black) +
      label(160, 18, "LOCKED", 10, PAL.black) +
      label(266, 18, "PICK ONE", 10, PAL.black) +
      // ---- LEFT: a mouth, mid-word, with the sound coming off it.
      '<path d="M16 92 q22 -26 46 0 q-22 30 -46 0 z" ' + fill(PAL.red) + "/>" +
      '<path d="M22 92 q17 8 34 0" ' + INK + "/>" +
      '<path d="M70 80 q8 12 0 24" ' + INK + "/>" +
      '<path d="M80 72 q13 20 0 40" ' + INK + "/>" +
      '<path d="M90 64 q18 28 1 56" ' + INK + "/>" +
      label(54, 150, "RHYTHM", 9, PAL.grey) +
      // ---- MIDDLE: the letters are behind a lock now.
      label(160, 70, "? ? ? ? ?", 14, PAL.grey) +
      '<path d="M146 98 l0 -12 q14 -20 28 0 l0 12" ' + INK + "/>" +
      '<rect x="138" y="98" width="44" height="36" ' + fill(PAL.yellow) + "/>" +
      '<circle cx="160" cy="112" r="4" ' + fill(PAL.black) + "/>" +
      '<path d="M160 116 l0 8" ' + INK + "/>" +
      label(160, 156, "NO PEEKING", 9, PAL.grey) +
      // ---- RIGHT: three voices to pick from, the house one starred.
      '<circle cx="236" cy="98" r="14" ' + fill(PAL.skin) + "/>" +
      '<circle cx="266" cy="98" r="14" ' + fill(PAL.skin) + "/>" +
      '<circle cx="296" cy="98" r="14" ' + fill(PAL.skin) + "/>" +
      '<path d="M230 104 q6 5 12 0 M260 104 q6 5 12 0 M290 104 q6 5 12 0" ' + INK + "/>" +
      '<path d="M236 58 l4 -10 l4 10 l10 4 l-10 4 l-4 10 l-4 -10 l-10 -4 z" ' + fill(PAL.yellow) + ' transform="translate(-4 4)"/>' +
      label(266, 150, "ARIA MICHAEL EMMA", 7, PAL.grey)
    ),
    /* 14.2 — the sound update. LEFT is the quiet: a mouse cursor clicking a
       button with one tiny sound wave, labelled SHH. MIDDLE is the chest:
       a chest blown wide open with big yellow sparkles and music notes
       flying out of it. RIGHT is a coin with a small note, not a big one. */
    "14.2": () => canvas(
      "A hand-drawn picture in three panels. The left panel, labelled SOFT, shows a grey button being clicked by a mouse pointer with one small curved sound wave. The middle panel, labelled WOW, shows an open yellow chest with its lid flying off and big yellow sparkles and black music notes bursting out of it. The right panel, labelled TING, shows a yellow coin with one small music note above it.",
      '<path d="M107 22 l0 132 M213 22 l0 132" stroke="' + PAL.black +
        '" stroke-width="3" stroke-dasharray="6 5" fill="none"/>' +
      label(56, 18, "SOFT", 10, PAL.black) +
      label(160, 18, "WOW", 10, PAL.black) +
      label(266, 18, "TING", 10, PAL.black) +
      // ---- LEFT: a click, and only a little wave of sound off it.
      '<rect x="18" y="78" width="52" height="26" ' + fill(PAL.silver) + "/>" +
      label(44, 96, "OK", 11, PAL.black) +
      '<path d="M58 96 l0 26 l7 -6 l6 12 l5 -3 l-6 -11 l9 -1 z" ' + fill(PAL.white) + "/>" +
      '<path d="M78 72 q8 8 0 16" ' + INK + "/>" +
      label(56, 160, "SHH", 9, PAL.grey) +
      // ---- MIDDLE: the chest, blown open, joy coming out of it.
      chest(160, 140) +
      '<path d="M130 64 l4 -10 l4 10 l10 4 l-10 4 l-4 10 l-4 -10 l-10 -4 z" ' + fill(PAL.yellow) + "/>" +
      '<path d="M182 52 l3 -8 l3 8 l8 3 l-8 3 l-3 8 l-3 -8 l-8 -3 z" ' + fill(PAL.yellow) + "/>" +
      '<path d="M196 86 l2 -6 l2 6 l6 2 l-6 2 l-2 6 l-2 -6 l-6 -2 z" ' + fill(PAL.cyan) + "/>" +
      '<circle cx="148" cy="44" r="5" ' + fill(PAL.black) + "/>" +
      '<path d="M152 44 l0 -18 l10 4" ' + INK + "/>" +
      '<circle cx="124" cy="96" r="4" ' + fill(PAL.black) + "/>" +
      '<path d="M127 96 l0 -14 l8 3" ' + INK + "/>" +
      label(160, 162, "BURST", 9, PAL.grey) +
      // ---- RIGHT: a coin with a little note, not a big one.
      '<circle cx="266" cy="104" r="24" ' + fill(PAL.yellow) + "/>" +
      '<circle cx="266" cy="104" r="15" fill="none" stroke="' + PAL.olive + '" stroke-width="3"/>' +
      '<circle cx="284" cy="60" r="4" ' + fill(PAL.black) + "/>" +
      '<path d="M287 60 l0 -14 l7 3" ' + INK + "/>" +
      label(266, 160, "NOT LOUD", 9, PAL.grey)
    ),
    "14.1": () => canvas(
      "A hand-drawn picture in three panels. The left panel, labelled OUT, shows an open brown door with an arrow going through it to a red PLAY button. The middle panel, labelled SHINE, shows a black bomb with a yellow streak of light across it, and beside it a small dashed grey box crossed out with a red X. The right panel, labelled FAST, shows a speedometer with its needle pointing far to the right.",
      '<path d="M107 22 l0 132 M213 22 l0 132" stroke="' + PAL.black +
        '" stroke-width="3" stroke-dasharray="6 5" fill="none"/>' +
      label(56, 18, "OUT", 10, PAL.black) +
      label(160, 18, "SHINE", 10, PAL.black) +
      label(266, 18, "FAST", 10, PAL.black) +
      // ---- LEFT: a door standing open, and the way home on the other side.
      '<rect x="14" y="44" width="36" height="78" ' + fill(PAL.brown) + "/>" +
      '<path d="M50 44 l14 8 l0 78 l-14 -8" ' + fill(PAL.olive) + "/>" +
      arrow(30, 86, 74, 86, PAL.black) +
      '<rect x="60" y="100" width="42" height="24" ' + fill(PAL.red) + "/>" +
      label(81, 117, "PLAY", 10, PAL.white) +
      label(56, 160, "NO LOOP", 9, PAL.grey) +
      // ---- MIDDLE: the light is on the ball now, not in a box.
      '<rect x="116" y="32" width="34" height="30" fill="none" stroke="' + PAL.grey +
        '" stroke-width="3" stroke-dasharray="5 4"/>' +
      '<path d="M118 34 l30 26 M148 34 l-30 26" stroke="' + PAL.red + '" stroke-width="3" stroke-linecap="square" fill="none"/>' +
      bomb(150, 100, 26, true) +
      '<path d="M146 116 l18 -22" stroke="' + PAL.yellow + '" stroke-width="5" stroke-linecap="square" fill="none"/>' +
      label(160, 160, "ON THE BOMB", 9, PAL.grey) +
      // ---- RIGHT: the needle in the fast end.
      '<path d="M228 120 A38 38 0 0 1 304 120 Z" ' + fill(PAL.white) + "/>" +
      '<path d="M234 120 A32 32 0 0 1 248 94" stroke="' + PAL.green + '" stroke-width="6" fill="none"/>' +
      '<path d="M284 94 A32 32 0 0 1 298 120" stroke="' + PAL.red + '" stroke-width="6" fill="none"/>' +
      '<path d="M266 118 l26 -22" stroke="' + PAL.black + '" stroke-width="4" stroke-linecap="square" fill="none"/>' +
      '<circle cx="266" cy="118" r="5" ' + fill(PAL.black) + "/>" +
      label(266, 142, "60", 16, PAL.navy) +
      label(266, 160, "FPS", 9, PAL.grey)
    ),
    /* 14.0 — a TV with a chat window, everybody in it shouting the same word,
       aimed at a bomb; and one big PLAY button. */
    "14.0": () => canvas(
      "A hand-drawn picture: a TV showing a chat window full of people typing the same word, an arrow from it to a lit bomb, and a big red PLAY button.",
      '<rect x="18" y="26" width="132" height="96" ' + fill(PAL.purple) + "/>" +
      '<rect x="28" y="36" width="112" height="76" ' + fill(PAL.white) + "/>" +
      '<path d="M60 122 l-12 18 M108 122 l12 18" ' + INK + "/>" +
      label(84, 54, "spell!", 11, PAL.purple) +
      label(84, 72, "spell!", 11, PAL.navy) +
      label(84, 90, "spel!", 11, PAL.red) +
      label(84, 106, "spell!", 11, PAL.green) +
      '<path d="M156 74 l46 10" stroke="' + PAL.black + '" stroke-width="6" stroke-linecap="square" fill="none"/>' +
      '<path d="M212 88 l-18 8 l2 -18 z" fill="' + PAL.red + '" stroke="' + PAL.black + '" stroke-width="2"/>' +
      bomb(246, 92, 24, true) +
      '<rect x="186" y="136" width="116" height="34" ' + fill(PAL.red) + "/>" +
      label(244, 159, "\u25B6 PLAY", 18, PAL.white)
    ),
    /* ---- 11.0 : three things, so three panels ----
       Three unrelated changes shipped together and there is no honest single
       image for that, so this is the only drawing in the set that admits it:
       three panels, one idea each, and nothing clever tying them together.

       LEFT is the rivalry: a leaderboard, and a red pin stuck through exactly
       one row of it. Not a panel, not a screen — a pin, in a list.

       MIDDLE is the chest: the same open box, and the dashed grey rectangle
       it used to be trapped in, with the light going straight through it and
       off all four sides of the panel. The rectangle is drawn precisely
       because it is the thing that is gone.

       RIGHT is the achievements: four steps climbing, with the honeycomb, the
       bomb and the hole on them — the three modes — and a flag at the top of
       the stairs that is deliberately drawn ABOVE the last step, because the
       whole point is that the list does not end where you are standing. */
    "11.0": () => canvas(
      "A hand-drawn picture in three panels. The left panel, labelled BOARD, shows a leaderboard of four rows with a red pin stuck through the second one. The middle panel, labelled ROOM, shows an open treasure chest whose light breaks straight out through a dashed grey box drawn around it and off all four sides of the panel. The right panel, labelled TO DO, shows four steps climbing to the right with a honeycomb tile, a bomb and a black hole drawn on them, a red flag planted above the top step, and the number plus eighty-seven below.",

      // The two splits, and what each panel is about.
      '<path d="M107 22 l0 132 M213 22 l0 132" stroke="' + PAL.black +
        '" stroke-width="3" stroke-dasharray="6 5" fill="none"/>' +
      label(56, 18, "BOARD", 10, PAL.black) +
      label(160, 18, "ROOM", 10, PAL.black) +
      label(266, 18, "TO DO", 10, PAL.black) +

      // ---- LEFT: a list, with one name pinned in it.
      '<rect x="14" y="40" width="84" height="20" ' + fill(PAL.white) + "/>" +
      '<rect x="14" y="66" width="84" height="20" ' + fill(PAL.magenta) + "/>" +
      '<rect x="14" y="92" width="84" height="20" ' + fill(PAL.white) + "/>" +
      '<rect x="14" y="118" width="84" height="20" ' + fill(PAL.white) + "/>" +
      // the pin: a head and a needle, through the second row and nothing else
      '<circle cx="26" cy="62" r="7" ' + fill(PAL.red) + "/>" +
      '<path d="M26 69 l0 14" stroke="' + PAL.red + '" stroke-width="3" stroke-linecap="square" fill="none"/>' +
      label(62, 80, "RIVAL", 10, PAL.black) +
      label(56, 160, "ONE NAME", 9, PAL.grey) +

      // ---- MIDDLE: the box the light used to stop at.
      '<rect x="128" y="44" width="64" height="96" fill="none" stroke="' + PAL.grey +
        '" stroke-width="3" stroke-dasharray="5 4"/>' +
      // four rays, out of the chest, through that rectangle, off the panel
      '<path d="M160 96 L116 40 M160 96 L204 40 M160 96 L116 150 M160 96 L204 150" stroke="' + PAL.yellow +
        '" stroke-width="3" stroke-linecap="square" fill="none"/>' +
      chest(160, 122) +
      label(160, 168, "NO BOX", 12, PAL.red) +

      // ---- RIGHT: the stairs, and a flag above the top of them.
      '<rect x="222" y="120" width="20" height="20" ' + fill(PAL.silver) + "/>" +
      '<rect x="244" y="106" width="20" height="34" ' + fill(PAL.silver) + "/>" +
      '<rect x="266" y="92" width="20" height="48" ' + fill(PAL.silver) + "/>" +
      '<rect x="288" y="78" width="20" height="62" ' + fill(PAL.silver) + "/>" +
      // One mode standing on each step. Above the step rather than inside it:
      // a black bomb drawn on a grey step is a smudge, and the steps are grey.
      hex(230, 110, 8, PAL.yellow) +
      bomb(250, 94, 7, false) +
      // the Gauntlet: a hole, and the only arrow in the picture pointing down
      '<rect x="270" y="80" width="16" height="8" ' + fill(PAL.black) + "/>" +
      arrow(278, 62, 278, 76, PAL.black) +
      // the flag, above the last step rather than on it
      '<path d="M298 78 l0 -26" stroke="' + PAL.black + '" stroke-width="3" stroke-linecap="square" fill="none"/>' +
      '<polygon points="298,52 314,58 298,64" fill="' + PAL.red + '" stroke="' + PAL.black + '" stroke-width="2"/>' +
      label(266, 168, "+87", 14, PAL.red)
    ),

    /* ---- 10.9 : the Ultra Chest is something you open ----
       The update is about WHO IS DOING THE WORK, and the honest way to draw
       that is before-and-after with the same chest in both panels.

       LEFT is what it was: a black rectangle with the word ULTRA on it, the
       chest nowhere to be seen, a bar filling itself in and a little clock,
       and a player standing next to all of it with nothing to do. WAIT is
       printed under it, because that was the whole interaction.

       RIGHT is what it is: the chest, open, light coming out of it, the same
       player's fist on the way down, three broken locks over it and a row of
       hit-marks. TAP is printed under it in red at twice the size of WAIT,
       which is the argument the picture is making. */
    "10.9": () => canvas(
      "A hand-drawn picture in two panels. The left panel, labelled BEFORE, shows a black rectangle with the word ULTRA on it, a half-filled grey bar, a clock, and a player standing beside it doing nothing, with the word WAIT below. The right panel, labelled NOW, shows an open treasure chest with yellow light coming out of it, three broken padlocks above it, a player reaching toward it and four small impact marks, with the word TAP printed large in red below.",

      // The split, and which side is which.
      '<path d="M158 22 l0 132" stroke="' + PAL.black + '" stroke-width="3" stroke-dasharray="6 5" fill="none"/>' +
      label(78, 18, "BEFORE", 10, PAL.grey) +
      label(240, 18, "NOW", 10, PAL.black) +

      // ---- LEFT: a black screen with a word on it, and a bar doing the work.
      '<rect x="14" y="26" width="128" height="60" fill="' + PAL.black + '"/>' +
      label(78, 62, "ULTRA", 20, PAL.white) +
      // the bar that filled itself in
      '<rect x="26" y="96" width="104" height="14" ' + fill(PAL.white) + "/>" +
      '<rect x="26" y="96" width="52" height="14" ' + fill(PAL.silver) + "/>" +
      // a clock, because that is what you were spending
      '<circle cx="34" cy="130" r="11" ' + fill(PAL.white) + "/>" +
      '<path d="M34 130 l0 -7 M34 130 l5 4" ' + INK2 + "/>" +
      // and the player, standing there. Clear of the bar's underside (110) by
      // three pixels — Paint cannot know two things overlap, but a reader can.
      guy(112, 126, PAL.blue) +
      label(78, 174, "WAIT", 11, PAL.grey) +

      // ---- RIGHT: three locks off, and a fist coming down on the box.
      // The broken seals, struck through one at a time.
      padlock(200, 40) + padlock(240, 40) + padlock(280, 40) +
      '<path d="M192 32 l16 16 M232 32 l16 16 M272 32 l16 16" stroke="' + PAL.red +
        '" stroke-width="3" stroke-linecap="square" fill="none"/>' +

      chest(240, 128) +
      // the hits landing on it
      '<path d="M206 96 l-10 -8 M274 96 l10 -8 M212 118 l-12 0 M268 118 l12 0" stroke="' + PAL.red +
        '" stroke-width="3" stroke-linecap="square" fill="none"/>' +
      // the hand doing it
      arrow(300, 78, 268, 104, PAL.black) +
      label(240, 174, "TAP", 18, PAL.red)
    ),

    /* ---- 10.8 : the round is the only room there is ----
       The update is a RULE about where a player is allowed to be, and a rule
       about place is the easiest thing in this whole set to draw: draw the
       places, and draw which way everybody is going.

       The board is in the middle, lit, with the match happening on it. The
       four rooms you could wander into are around the edges, greyed out, with
       a padlock on each door. Every arrow points inward, because that is the
       entire change — a round starting is now the room collecting everybody
       onto one screen rather than hoping they noticed. The one arrow pointing
       OUT is white-flagged, and it is the only one, which is the other half
       of the rule: there is a way out, it is a forfeit, and you can see what
       it costs from here. */
    "10.8": () => canvas(
      "A hand-drawn picture. In the middle, a bright panel labelled ROUND LIVE holding a lit bomb and a player. Around the edges, four grey doors labelled SHOP, RANK, VAULT and DAILY, each with a yellow padlock on it. Four black arrows point inward from the doors to the panel. One red arrow points away from the panel to a small white flag labelled FORFEIT.",

      // The four shut doors, one in each corner.
      shutRoom(8, 20, "SHOP") + shutRoom(254, 20, "RANK") +
      shutRoom(8, 122, "VAULT") + shutRoom(254, 122, "DAILY") +

      // Everything points in. This is the pull.
      arrow(70, 44, 104, 62) + arrow(252, 44, 218, 62) +
      arrow(70, 138, 104, 120) + arrow(252, 138, 218, 120) +

      // The board itself, and the match on it.
      '<rect x="106" y="54" width="110" height="76" ' + fill(PAL.white) + "/>" +
      label(161, 48, "ROUND LIVE", 11, PAL.red) +
      bomb(133, 100, 15, true) +
      guy(181, 84, PAL.blue) +

      // The one way out, and what it is called.
      arrow(161, 132, 161, 148, PAL.red) +
      '<path d="M152 166 l0 -14 l16 5 l-16 5" ' + fill(PAL.white) + "/>" +
      label(161, 178, "FORFEIT", 10, PAL.red)
    ),

    /* ---- 10.7 : the match settings stop hiding ----
       The update is about SIZE — the same controls, at a hundred times the
       weight on the page — and size is the one thing a picture is actually
       good at. So: before and after, at the same scale, in the same lobby.

       LEFT is what it was. The Players card, correct and complete, with the
       whole match compressed into a 34px grey tab in the corner of it, under
       a magnifying glass. The glass is the joke and the argument: a control
       you need one of is a control nobody found.

       RIGHT is what it is. The slab, wider than the card that used to hide
       it, with the bomb on it, the tags for the settings in force, and the
       intensity bar filled most of the way in red. UNHINGED is printed under
       it in the same red, because the colour IS the readout — that is the
       whole point of the bar and a picture can say it in one glance. */
    "10.7": () => canvas(
      "A hand-drawn picture in two panels. The left panel, labelled BEFORE, shows a lobby card headed PLAYERS with two grey player rows and a tiny grey tab in its corner reading SET, under a large magnifying glass, with the word HIDDEN below it. The right panel, labelled NOW, shows a wide bright panel carrying a bomb, the words SPELL BOMB, three setting tags and a long bar filled most of the way in red, with the word UNHINGED printed under it in red.",

      // The split, and which side is which.
      '<path d="M152 24 l0 128" stroke="' + PAL.black + '" stroke-width="3" stroke-dasharray="6 5" fill="none"/>' +
      label(76, 20, "BEFORE", 10, PAL.grey) +
      label(236, 20, "NOW", 10, PAL.black) +

      // ---- LEFT: the whole match, in a tab, in a corner.
      '<rect x="14" y="30" width="124" height="104" ' + fill(PAL.white) + "/>" +
      label(76, 45, "PLAYERS", 10, PAL.black) +
      '<rect x="24" y="52" width="104" height="15" ' + fill(PAL.silver) + "/>" +
      '<rect x="24" y="72" width="104" height="15" ' + fill(PAL.silver) + "/>" +
      // the tab. Deliberately drawn at the size it actually was.
      '<rect x="94" y="110" width="34" height="13" ' + fill(PAL.silver) + "/>" +
      label(111, 120, "SET", 7, PAL.grey) +
      // the magnifying glass over it, drawn the way anybody draws one:
      // a circle and a fat diagonal stick.
      '<circle cx="111" cy="116" r="20" fill="none" stroke="' + PAL.black + '" stroke-width="3"/>' +
      '<path d="M97 130 l-16 16" stroke="' + PAL.black + '" stroke-width="6" stroke-linecap="square" fill="none"/>' +
      // Clear of the glass's handle, which comes down to (81,146) — Paint has
      // no way to know two things overlap, but a reader does.
      label(48, 166, "HIDDEN", 11, PAL.grey) +

      // ---- RIGHT: the slab. Wider than the card that used to hide it.
      '<rect x="162" y="36" width="148" height="74" ' + fill(PAL.cyan) + "/>" +
      bomb(184, 60, 13, true) +
      label(252, 52, "SPELL BOMB", 11, PAL.black) +
      // the tags for the settings in force
      '<rect x="206" y="60" width="30" height="12" ' + fill(PAL.white) + "/>" +
      '<rect x="240" y="60" width="30" height="12" ' + fill(PAL.white) + "/>" +
      '<rect x="274" y="60" width="30" height="12" ' + fill(PAL.white) + "/>" +
      // the intensity bar: the track, and the part of it that is filled
      '<rect x="206" y="82" width="98" height="14" ' + fill(PAL.white) + "/>" +
      '<rect x="206" y="82" width="80" height="14" ' + fill(PAL.red) + "/>" +
      label(236, 128, "UNHINGED", 14, PAL.red) +
      label(236, 152, "THE MATCH, ON THE PAGE", 9, PAL.navy)
    ),
    /* ---- 9.9 : the chest opening, cleaned up and played live ----
       Two panels, because the update is two halves of one moment.

       LEFT is what LEFT the screen: the haul, drawn as three cards under an
       open chest, and the black bar that used to sit across the bottom of it
       drawn in and then crossed out in red. Drawing the thing you deleted is
       the only way a picture can say "this is gone" — an empty space says
       nothing at all.

       RIGHT is the sound: one chest, and three different notes coming out of
       it at three different heights in three different colours. Not louder
       notes — DIFFERENT ones. That is the whole change, and it is the one
       thing a still picture can actually show about audio. */
    /* ---- 10.0 : one gesture opens the vault, and the Ultra gets a ceremony ----
       Two panels, because the update is a fix and a feature.

       LEFT is the fix: five chests, all with their lids in the air at the same
       height, over one big arrow — the whole vault leaving on one frame
       instead of one at a time.

       RIGHT is the Ultra: a chest inside a letterbox, with three locks down
       the side of it and the last one already snapped. */
    /* ---- 10.6 : the film does not end, it becomes the board ----
       The whole update is a JOIN, and a join is the hardest thing to draw:
       the honest picture of it is one screen that never changes, which is a
       picture of nothing. So it is drawn as a BEFORE and an AFTER of the same
       instant, split by a line, with the letterbox running unbroken across
       BOTH halves — because the bars staying down is half the change and a
       line drawn through them is the only way to say "this did not move".

       LEFT is what it was: the film's honeycomb shrinking away inside a fading
       box, and a separate, greyed-out board underneath it that was there all
       along. Two objects.

       RIGHT is what it is: the same seven tiles on dashed arrows landing into
       the seats of the board itself, which is drawn in the film's own colours.
       One object. The centre tile is gold in both halves so the eye has
       something to follow across the gap. */
    "10.6": () => canvas(
      "A hand-drawn picture in two panels, with thick black letterbox bars running unbroken across the top and bottom of both. The left panel, labelled BEFORE, shows a small honeycomb inside a fading dashed box with a large crossed-out arrow, and a separate grey honeycomb below it. The right panel, labelled NOW, shows seven coloured letter tiles travelling down dashed arrows into the seats of one honeycomb, whose centre tile is gold. Underneath, the words ONE BOARD, NOT TWO.",

      // The letterbox, drawn FIRST and drawn across the whole width, because
      // the bars not moving is the thing both panels have in common.
      '<rect x="0" y="0" width="320" height="18" ' + fill(PAL.black) + "/>" +
      '<rect x="0" y="162" width="320" height="18" ' + fill(PAL.black) + "/>" +
      label(160, 13, "THE BARS STAY DOWN", 8, PAL.white) +

      // The split.
      '<path d="M160 24 l0 116" stroke="' + PAL.black + '" stroke-width="3" stroke-dasharray="6 5" fill="none"/>' +
      label(78, 33, "BEFORE", 10, PAL.grey) +
      label(182, 33, "NOW", 10, PAL.black) +

      // ---- LEFT: two objects. The film, in a box that is going away…
      '<rect x="28" y="42" width="94" height="46" fill="none" stroke="' + PAL.grey +
        '" stroke-width="3" stroke-dasharray="5 4"/>' +
      hex(60, 56, 8, PAL.silver) + hex(78, 56, 8, PAL.silver) + hex(96, 56, 8, PAL.silver) +
      hex(78, 72, 9, PAL.yellow) +
      // …crossed out, because drawing the thing you deleted is the only way a
      // picture can say "this is gone". An empty space says nothing at all.
      '<path d="M32 86 l86 -42 M32 44 l86 42" stroke="' + PAL.red + '" stroke-width="3" fill="none"/>' +
      // …and the board that had been sitting there the whole time, greyed out.
      hex(60, 110, 9, PAL.silver) + hex(80, 110, 9, PAL.silver) + hex(100, 110, 9, PAL.silver) +
      hex(80, 128, 10, PAL.silver) +
      label(80, 154, "TWO BOARDS", 9, PAL.grey) +

      // ---- RIGHT: one object. The tiles on their way into the seats they
      // land in, and the board drawn in the film's own colours.
      // Each tile sits directly over the seat it is going to, in that seat's
      // own colour: the arrows have to land ON the board, not between it.
      hex(200, 40, 8, PAL.cyan) + hex(224, 34, 8, PAL.lime) + hex(248, 40, 8, PAL.magenta) +
      '<path d="M200 50 l0 14 M224 44 l0 20 M248 50 l0 14" stroke="' + PAL.black +
        '" stroke-width="3" stroke-dasharray="5 4" fill="none"/>' +
      '<path d="M200 70 l-5 -8 l10 0 z M224 70 l-5 -8 l10 0 z M248 70 l-5 -8 l10 0 z" ' + fill(PAL.black) + "/>" +
      hex(200, 86, 11, PAL.cyan) + hex(224, 86, 11, PAL.lime) + hex(248, 86, 11, PAL.magenta) +
      hex(224, 108, 12, PAL.yellow) +
      hex(200, 130, 11, PAL.teal) + hex(224, 130, 11, PAL.blue) + hex(248, 130, 11, PAL.red) +
      label(292, 104, "ONE", 10, PAL.black) +
      label(292, 118, "BOARD", 10, PAL.black) +
      label(160, 176, "ONE BOARD, NOT TWO", 9, PAL.white)
    ),

    "10.5": () => canvas(
      "A hand-drawn picture of a cinema screen. Thick black letterbox bars run across the top and bottom. In the middle a honeycomb of seven coloured letter tiles has assembled, with one more tile still flying in from the left on a dashed arrow and loose letters tumbling past at the edges. Under the honeycomb the words WORD RUSH, and beneath that two small boxes reading 40 WORDS and 1 PANGRAM. A stopwatch in the bottom-left corner is labelled STILL 4.6 SECONDS.",

      // The letterbox. The screen changing shape is the whole tell that
      // something is about to happen, so it is the first thing drawn.
      '<rect x="0" y="0" width="320" height="20" ' + fill(PAL.black) + "/>" +
      '<rect x="0" y="160" width="320" height="20" ' + fill(PAL.black) + "/>" +

      // The storm, kept to the far edges so it never fights the board.
      label(16, 52, "K", 13, PAL.silver) + label(16, 104, "E", 13, PAL.silver) +
      label(304, 62, "Z", 13, PAL.silver) + label(304, 112, "W", 13, PAL.silver) +

      // One shockwave out of the middle, inside the bars.
      '<circle cx="160" cy="70" r="44" fill="none" stroke="' + PAL.maroon + '" stroke-width="2"/>' +

      // THE BOARD, assembled: three across, the centre gold, three below.
      hex(134, 46, 12, PAL.cyan) + hex(160, 46, 12, PAL.lime) + hex(186, 46, 12, PAL.magenta) +
      hex(160, 70, 13, PAL.yellow) +
      hex(134, 94, 12, PAL.silver) + hex(160, 94, 12, PAL.teal) + hex(186, 94, 12, PAL.blue) +

      // …and one more still in the air, on its way to a seat.
      hex(76, 78, 11, PAL.red) +
      '<path d="M88 74 l28 -14" stroke="' + PAL.black +
        '" stroke-width="3" stroke-linecap="square" stroke-dasharray="5 4" fill="none"/>' +
      '<path d="M120 58 l-14 2 l6 10 z" ' + fill(PAL.black) + "/>" +

      // The title, in black on the white canvas so it can actually be read.
      label(160, 130, "WORD RUSH", 18, PAL.black) +

      // What is actually hiding in this board. This is the bit that makes the
      // film a briefing instead of a splash screen, so it is in the drawing.
      '<rect x="86" y="138" width="66" height="16" ' + fill(PAL.white) + "/>" +
      label(119, 150, "40 WORDS", 8, PAL.black) +
      '<rect x="168" y="138" width="74" height="16" ' + fill(PAL.white) + "/>" +
      label(205, 150, "1 PANGRAM", 8, PAL.black) +

      // The stopwatch: the film never costs the round a second.
      '<circle cx="40" cy="132" r="14" ' + fill(PAL.white) + "/>" +
      '<path d="M40 132 l0 -9 M40 132 l7 5" ' + INK2 + "/>" +
      '<path d="M35 117 l10 0" ' + INK + "/>" +
      label(40, 174, "STILL 4.6s", 9, PAL.lime)
    ),

    "10.4": () => canvas(
      "A hand-drawn picture in two panels. On the left, labelled WORTH IT, a text box containing the letters T A C and a small tag reading plus 35 at its right-hand end, with a bigger box below it glowing and labelled PANGRAM plus 205. On the right, labelled THE ROUND ARRIVES, a big number 3 with motion lines around it above a honeycomb whose tiles are dropping into place on dashed arrows.",

      '<path d="M152 16 l0 148" ' + INK2 + "/>" +

      // ================= LEFT: THE BOX KNOWS =================
      label(76, 26, "WORTH IT", 11, PAL.navy) +
      // an ordinary word: a plain box with a small tag on the end
      '<rect x="14" y="40" width="124" height="30" ' + fill(PAL.white) + "/>" +
      label(56, 62, "TACIT", 15, PAL.black) +
      '<rect x="100" y="47" width="32" height="16" ' + fill(PAL.lime) + "/>" +
      label(116, 60, "+20", 9, PAL.black) +

      // …and a pangram: the same box, lit up, with the jackpot on it
      '<rect x="10" y="92" width="132" height="38" ' + fill(PAL.yellow) + "/>" +
      '<rect x="14" y="96" width="124" height="30" ' + fill(PAL.white) + "/>" +
      label(52, 118, "TACLIPN", 13, PAL.black) +
      '<rect x="96" y="102" width="40" height="18" ' + fill(PAL.red) + "/>" +
      label(116, 116, "+205", 9, PAL.white) +
      // the glow, drawn the only way Paint can draw a glow: straight lines
      '<path d="M6 88 l-8 -8 M76 86 l0 -10 M146 88 l8 -8 M6 134 l-8 8 M146 134 l8 8" ' +
        'stroke="' + PAL.yellow + '" stroke-width="4" stroke-linecap="square" fill="none"/>' +
      label(76, 156, "ALL SEVEN = GOLD", 9, PAL.red) +

      // ================= RIGHT: THE ROUND ARRIVES =================
      label(238, 26, "THE ROUND ARRIVES", 9, PAL.navy) +
      label(238, 74, "3", 40, PAL.red) +
      // motion lines around the number: it LANDS now, it is not retyped
      '<path d="M206 44 l-12 -8 M270 44 l12 -8 M200 66 l-14 0 M276 66 l14 0" ' +
        'stroke="' + PAL.black + '" stroke-width="3" stroke-linecap="square" fill="none"/>' +
      // the board being dealt in, tiles arriving on dashed arrows
      [[206, 116], [238, 116], [270, 116]].map((pt, i) =>
        hex(pt[0], pt[1], 13, [PAL.cyan, PAL.lime, PAL.magenta][i]) +
        '<path d="M' + pt[0] + " " + (pt[1] - 26) + " l0 10" + '" stroke="' + PAL.black +
          '" stroke-width="3" stroke-linecap="square" stroke-dasharray="4 3" fill="none"/>'
      ).join("") +
      hex(238, 144, 14, PAL.yellow) +
      label(238, 172, "DEALT IN", 10, PAL.navy)
    ),

    "10.3": () => canvas(
      "A hand-drawn picture in two panels. On the left, labelled SOMETHING TO CHASE, a progress bar most of the way full with the word WICKED above it and the words GENIUS IN 105 beside it, and a small stick figure climbing a ladder next to it. On the right, labelled FEEL THE ROOM, three stacked scoreboard rows, the middle one flashing with lines coming off it, and an arrow showing a player swapping places with the one above.",

      '<path d="M150 16 l0 148" ' + INK2 + "/>" +

      // ================= LEFT: THE LADDER =================
      label(76, 26, "SOMETHING TO CHASE", 9, PAL.navy) +
      label(52, 52, "WICKED", 15, PAL.red) +
      // the bar, most of the way to the next rung — a finish line in reach
      '<rect x="16" y="62" width="118" height="16" ' + fill(PAL.white) + "/>" +
      '<rect x="19" y="65" width="76" height="10" ' + fill(PAL.yellow) + "/>" +
      label(74, 92, "GENIUS IN 105", 9, PAL.navy) +
      // a ladder, because that is what it is called
      '<path d="M30 108 l0 56 M62 108 l0 56 M30 120 l32 0 M30 134 l32 0 M30 148 l32 0" ' + INK + "/>" +
      // somebody most of the way up it
      '<circle cx="46" cy="112" r="6" ' + fill(PAL.skin) + "/>" +
      '<path d="M46 118 l0 14 M46 122 l-10 6 M46 122 l10 6 M46 132 l-8 10 M46 132 l8 10" ' + INK2 + "/>" +
      label(104, 140, "EVEN", 10, PAL.black) + label(104, 154, "IN LAST", 10, PAL.black) +

      // ================= RIGHT: THE ROOM =================
      label(238, 26, "FEEL THE ROOM", 10, PAL.navy) +
      // three scoreboard rows; the middle one is going off
      [46, 82, 118].map((y, i) =>
        '<rect x="176" y="' + y + '" width="120" height="26" ' +
          fill(i === 1 ? PAL.lime : PAL.silver) + "/>" +
        '<circle cx="192" cy="' + (y + 13) + '" r="7" ' + fill(PAL.white) + "/>" +
        label(240, y + 18, ["YOU", "BOB", "MIA"][i], 11, PAL.black)
      ).join("") +
      // the middle row is FLASHING — somebody just found one
      '<path d="M300 88 l14 -6 M300 95 l16 0 M300 102 l14 6 M172 88 l-14 -6 M172 95 l-16 0 M172 102 l-14 6" ' +
        'stroke="' + PAL.lime + '" stroke-width="3" stroke-linecap="square" fill="none"/>' +
      // …and you swapping places with the row above
      '<path d="M164 56 l0 30" stroke="' + PAL.red + '" stroke-width="4" stroke-linecap="square" fill="none"/>' +
      '<path d="M158 62 l6 -10 l6 10 z" ' + fill(PAL.red) + "/>" +
      label(238, 158, "PASSED BOB!", 11, PAL.red)
    ),

    "10.2": () => canvas(
      "A hand-drawn picture in two panels. On the left, labelled EVERY LETTER IS A NOTE, a honeycomb of seven letter tiles with a musical note drawn rising out of each one, the notes getting higher from left to right. On the right, labelled YOUR WORD IS A TUNE, four coloured bars of increasing height like a bar of music, above a crossed-out speaker to show the old silence.",

      '<path d="M154 16 l0 148" ' + INK2 + "/>" +

      // ================= LEFT: SEVEN SEATS, SEVEN NOTES =================
      label(78, 26, "EVERY LETTER IS A NOTE", 9, PAL.navy) +
      // the board, in its fixed seats — the centre gold, as everywhere else
      hex(30, 54, 14, PAL.cyan) + hex(62, 54, 14, PAL.lime) + hex(94, 54, 14, PAL.magenta) +
      hex(62, 82, 16, PAL.yellow) +
      hex(30, 110, 14, PAL.silver) + hex(62, 110, 14, PAL.teal) + hex(94, 110, 14, PAL.blue) +
      // a note over each petal, climbing left to right — the seats ARE the scale
      [[30, 34], [62, 30], [94, 26], [30, 90], [62, 86], [94, 82]].map((pt, i) =>
        // Paint's idea of a quaver: a filled blob and a straight flag.
        '<ellipse cx="' + pt[0] + '" cy="' + (pt[1] - i) + '" rx="5" ry="4" ' + fill(PAL.black) + "/>" +
        '<path d="M' + (pt[0] + 5) + " " + (pt[1] - i) + " l0 -12 l7 4" + '" ' + INK2 + "/>"
      ).join("") +
      // the centre's own note, low and underneath: the root every word opens on
      '<ellipse cx="62" cy="140" rx="6" ry="5" ' + fill(PAL.red) + "/>" +
      '<path d="M68 140 l0 -14 l8 5" stroke="' + PAL.red + '" stroke-width="3" stroke-linecap="square" fill="none"/>' +
      label(78, 162, "CENTRE = THE LOW ONE", 8, PAL.red) +

      // ================= RIGHT: THE TUNE, AND THE OLD SILENCE =================
      label(238, 26, "YOUR WORD IS A TUNE", 9, PAL.navy) +
      // four bars climbing: a word played back, one note per letter
      [0, 1, 2, 3].map(i =>
        '<rect x="' + (172 + i * 30) + '" y="' + (94 - i * 16) + '" width="20" height="' + (14 + i * 16) + '" ' +
          fill([PAL.cyan, PAL.lime, PAL.yellow, PAL.magenta][i]) + "/>"
      ).join("") +
      label(238, 122, "T  A  I  L", 13, PAL.black) +
      // the speaker that used to be off — the bug this update is mostly about
      '<rect x="182" y="136" width="10" height="14" ' + fill(PAL.silver) + "/>" +
      '<path d="M192 136 l14 -10 l0 34 l-14 -10 z" ' + fill(PAL.silver) + "/>" +
      '<path d="M176 130 l38 30 M176 160 l38 -30" stroke="' + PAL.red +
        '" stroke-width="4" stroke-linecap="square" fill="none"/>' +
      label(268, 154, "WAS SILENT", 10, PAL.red)
    ),

    "10.1": () => canvas(
      "A hand-drawn picture in two panels. On the left, labelled SAME BOARD, EVERYONE, two small screens side by side each showing an identical honeycomb of seven letter tiles in the same arrangement, with a shuffle button drawn underneath and a big red cross through it. On the right, labelled THE COMBO, a chunky meter mostly drained with its remaining sliver coloured red, above the words ON FIRE and a multiplier of three times.",

      '<path d="M152 16 l0 148" ' + INK2 + "/>" +

      // ================= LEFT: ONE BOARD, EVERY SCREEN =================
      label(76, 26, "SAME BOARD, EVERYONE", 9, PAL.navy) +
      // Two screens, and the letters are in the SAME seats on both. That
      // identity IS the feature; drawing them differently would be drawing
      // the thing this update removed.
      [10, 82].map(x =>
        '<rect x="' + x + '" y="' + 34 + '" width="60" height="62" ' + fill(PAL.white) + "/>" +
        // six petals in fixed seats + the gold centre, at the same offsets
        // inside each screen
        hex(x + 16, 50, 9, PAL.cyan) + hex(x + 30, 50, 9, PAL.lime) + hex(x + 44, 50, 9, PAL.magenta) +
        hex(x + 30, 66, 10, PAL.yellow) +
        hex(x + 16, 82, 9, PAL.silver) + hex(x + 30, 82, 9, PAL.teal) + hex(x + 44, 82, 9, PAL.blue)
      ).join("") +
      // the shuffle button, crossed out
      '<rect x="34" y="112" width="86" height="22" ' + fill(PAL.silver) + "/>" +
      label(77, 128, "SHUFFLE", 12, PAL.black) +
      '<path d="M28 106 l98 36 M28 142 l98 -36" stroke="' + PAL.red +
        '" stroke-width="5" stroke-linecap="square" fill="none"/>' +
      label(76, 158, "NO SUCH BUTTON", 10, PAL.red) +

      // ================= RIGHT: THE COMBO, RUNNING OUT =================
      label(238, 26, "THE COMBO", 10, PAL.navy) +
      // The meter, drawn ALMOST EMPTY. A full bar would say "you are doing
      // well"; the point of the new meter is that it is running out.
      '<rect x="166" y="40" width="140" height="22" ' + fill(PAL.white) + "/>" +
      '<rect x="169" y="43" width="30" height="16" ' + fill(PAL.red) + "/>" +
      // the drain, as an arrow travelling back down the empty part
      '<path d="M300 72 l-90 0" stroke="' + PAL.black + '" stroke-width="4" stroke-linecap="square" fill="none"/>' +
      '<path d="M216 62 l-14 10 l14 10 z" ' + fill(PAL.black) + "/>" +
      label(238, 96, "ON FIRE", 16, PAL.red) +
      label(238, 118, "x3", 22, PAL.navy) +
      // four rungs of the ladder, climbing, because the sound does too
      [0, 1, 2, 3].map(i =>
        '<rect x="' + (180 + i * 30) + '" y="' + (150 - i * 10) + '" width="20" height="' + (6 + i * 10) + '" ' +
          fill([PAL.cyan, PAL.lime, PAL.yellow, PAL.red][i]) + "/>"
      ).join("")
    ),

    "10.0": () => canvas(
      "A hand-drawn picture in two panels. On the left, labelled ALL OF IT AT ONCE, five treasure chests in a row with every lid floating in the air at the same height, above one thick arrow pointing right. On the right, labelled THE ULTRA ARRIVES, a treasure chest between two thick black letterbox bars, with three padlocks stacked beside it — the top two crossed out in red and the bottom one still shut.",

      '<path d="M150 16 l0 148" ' + INK2 + "/>" +

      // ================= LEFT: THE WHOLE VAULT, ONE FRAME =================
      label(76, 26, "ALL OF IT AT ONCE", 10, PAL.navy) +
      // five chests, one row. The lids are deliberately all at the SAME y —
      // that IS the feature, and a staggered row would be drawing the bug.
      [20, 46, 72, 98, 124].map((x, i) =>
        '<rect x="' + x + '" y="' + 88 + '" width="18" height="16" ' +
          fill([PAL.brown, PAL.silver, PAL.yellow, PAL.cyan, PAL.magenta][i]) + "/>" +
        // and the lid, off, at the SAME height as every other lid in the row
        '<rect x="' + (x - 2) + '" y="' + 64 + '" width="22" height="8" ' + fill(PAL.brown) + "/>"
      ).join("") +
      // one arrow under all five: one gesture, not five
      '<path d="M20 128 l100 0" stroke="' + PAL.red + '" stroke-width="6" stroke-linecap="square" fill="none"/>' +
      '<path d="M112 118 l16 10 l-16 10 z" ' + fill(PAL.red) + "/>" +
      label(76, 152, "ONE TAP", 11, PAL.red) +

      // ================= RIGHT: THE CEREMONY =================
      label(238, 26, "THE ULTRA ARRIVES", 10, PAL.navy) +
      // the letterbox: the screen changing shape is the whole tell
      '<rect x="160" y="34" width="152" height="14" ' + fill(PAL.black) + "/>" +
      '<rect x="160" y="148" width="152" height="14" ' + fill(PAL.black) + "/>" +
      chest(256, 132) +
      // three locks down the side; the top two are gone, the last one holds
      [64, 92, 120].map((y, i) =>
        '<rect x="176" y="' + y + '" width="18" height="16" ' +
          fill(i < 2 ? PAL.silver : PAL.red) + "/>" +
        '<path d="M180 ' + y + " q5 -10 10 0" + '" ' + INK2 + "/>" +
        (i < 2
          ? '<path d="M174 ' + (y - 2) + " l22 20 M174 " + (y + 18) + " l22 -20" +
            '" stroke="' + PAL.red + '" stroke-width="3" stroke-linecap="square" fill="none"/>'
          : "")
      ).join("")
    ),

    "9.9": () => canvas(
      "A hand-drawn picture in two panels. On the left, labelled NO BAR IN THE WAY, an open treasure chest with three reward cards in a row beneath it, and below them a long black bar with a big red cross drawn through it. On the right, labelled PLAYED, NOT REPLAYED, an open treasure chest with three musical notes rising out of it at different heights, each a different colour.",

      // one dividing line: two halves of one moment
      '<path d="M150 16 l0 148" ' + INK2 + "/>" +

      // ================= LEFT: WHAT LEFT =================
      label(76, 26, "NO BAR IN THE WAY", 10, PAL.navy) +
      chest(76, 92) +
      // the haul: three cards in a row, the middle one the good one
      '<rect x="22" y="102" width="30" height="34" ' + fill(PAL.white) + "/>" +
      '<rect x="61" y="98" width="30" height="38" ' + fill(PAL.yellow) + "/>" +
      '<rect x="100" y="102" width="30" height="34" ' + fill(PAL.white) + "/>" +
      // …and the bar that used to sit under them, crossed out
      '<rect x="18" y="146" width="116" height="16" ' + fill(PAL.black) + "/>" +
      '<path d="M18 146 l116 16 M18 162 l116 -16" stroke="' + PAL.red +
        '" stroke-width="4" stroke-linecap="square" fill="none"/>' +

      // ================= RIGHT: THE SOUND =================
      label(238, 26, "PLAYED, NOT REPLAYED", 10, PAL.navy) +
      chest(238, 150) +
      // three notes, three heights, three colours — the same chest, played
      note(196, 96, PAL.teal) +
      note(238, 74, PAL.magenta) +
      note(280, 104, PAL.blue)
    ),

    /* ---- 9.8 : the Gauntlet leaves the menu, and pays in chests ----
       Two panels, because the update is two things wearing one coat.

       LEFT is the move: a menu with one of its rows crossed out and an arrow
       running from that row down into a calendar, with the mode sitting
       inside the calendar. The crossed-out row is the whole "one fewer tab"
       half of the note, and you can read it without reading anything.

       RIGHT is the payout: a ladder with a chest on every rung, climbing.
       Chests going UP a ladder is the only thing worth drawing about a
       reward that gets better the deeper you go, and the top one is the
       Ultra swirl nobody will ever reach. */
    "9.8": () => canvas(
      "A hand-drawn picture in two panels. On the left, labelled ONE FEWER TAB, a menu list with the row reading GAUNTLET crossed out, and an arrow curving from it down into a calendar page with a small flame inside. On the right, labelled A LADDER OF CHESTS, a ladder standing upright with an open treasure chest sitting on each of its four rungs, getting bigger toward the top.",

      // one dividing line: two halves of one change
      '<path d="M150 16 l0 148" ' + INK2 + "/>" +

      // ================= LEFT: THE MOVE =================
      label(76, 26, "ONE FEWER TAB", 10, PAL.navy) +
      // the menu, with four rows in it
      '<rect x="16" y="34" width="106" height="62" ' + fill(PAL.white) + "/>" +
      '<path d="M16 50 l106 0 M16 66 l106 0 M16 82 l106 0" ' + INK2 + "/>" +
      // three rows that stay, drawn as the squiggle everybody draws for text
      '<path d="M24 43 l40 0 M24 59 l52 0 M24 91 l34 0" ' + INK2 + "/>" +
      // the row that leaves, crossed out
      '<path d="M24 75 l48 0" ' + INK2 + "/>" +
      '<path d="M20 75 l86 0" stroke="' + PAL.red + '" stroke-width="3" stroke-linecap="square" fill="none"/>' +
      // it does not vanish — it moves. the arrow says where.
      '<path d="M112 84 q22 24 -8 40" ' + INK + "/>" +
      '<path d="M104 124 l12 -8 M104 124 l13 6" ' + INK + "/>" +
      // the calendar it moved into: the Daily
      '<rect x="40" y="112" width="60" height="52" ' + fill(PAL.white) + "/>" +
      '<rect x="40" y="112" width="60" height="13" ' + fill(PAL.red) + "/>" +
      '<path d="M54 112 l0 -8 M86 112 l0 -8" ' + INK + "/>" +
      // the mode, sitting inside it, lit
      '<path d="M70 156 l-9 -12 l5 -1 l-4 -12 l12 12 l-4 2 l9 11 z" ' + fill(PAL.yellow) + "/>" +

      // ================= RIGHT: THE LADDER =================
      label(238, 26, "A LADDER OF CHESTS", 10, PAL.navy) +
      // the ladder itself. It starts below the caption on purpose — a label
      // sitting on the rung it describes is the one Paint mistake that reads
      // as a mistake rather than as a style.
      '<path d="M186 172 l0 -116 M290 172 l0 -116 M186 156 l104 0 M186 122 l104 0 M186 88 l104 0 M186 58 l104 0" ' + INK + "/>" +
      // a chest on every rung, better the higher it goes
      chest(238, 156) +
      chest(238, 122) +
      chest(238, 88) +
      // the top one is the one nobody reaches — drawn as the swirl, not a box
      '<circle cx="238" cy="46" r="12" ' + fill(PAL.magenta) + "/>" +
      '<path d="M238 40 q8 6 0 12 q-8 -6 0 -12" ' + INK2 + "/>"
    ),

    /* ---- 9.7 : the Gauntlet, the rival, and the way back in ----
       Three changes, so three panels. On the left, THE DECISION — the only
       thing worth drawing about the Gauntlet, because it is the whole mode:
       a pile of coins with two arrows leaving it, one to a safe and one to a
       bomb. In the middle, a pinned rival: two figures on a ladder, one a
       rung above the other, with a pin through the top one. On the right,
       an open door with a present sitting inside it — a way back in, with
       something waiting, and no clock anywhere in the picture. */
    "9.7": () => canvas(
      "A hand-drawn picture in three panels. On the left, labelled BANK OR PUSH, a pile of gold coins with two arrows leaving it: one pointing up-left to a grey safe, one pointing up-right to a lit bomb. In the middle, labelled YOUR RIVAL, a ladder with two stick figures on it, the higher one marked with a red pin. On the right, labelled WELCOME BACK, an open door with a wrapped present sitting in the doorway.",

      // --- two dividing lines: three changes, one update ---
      '<path d="M108 16 l0 148 M212 16 l0 148" ' + INK2 + "/>" +

      // ================= LEFT: THE DECISION =================
      label(54, 26, "BANK OR PUSH", 10, PAL.navy) +
      // the pot, at risk
      '<ellipse cx="54" cy="120" rx="30" ry="12" ' + fill(PAL.yellow) + "/>" +
      '<ellipse cx="54" cy="112" rx="24" ry="10" ' + fill(PAL.yellow) + "/>" +
      '<ellipse cx="54" cy="104" rx="17" ry="8" ' + fill(PAL.yellow) + "/>" +
      // two ways out of it, and they are not the same size of risk
      '<path d="M36 96 l-14 -22 M22 74 l8 2 M22 74 l1 8" ' + INK + "/>" +
      '<path d="M72 96 l14 -22 M86 74 l-8 2 M86 74 l-1 8" ' + INK + "/>" +
      // the safe: what banking does
      '<rect x="8" y="40" width="30" height="30" ' + fill(PAL.silver) + "/>" +
      '<circle cx="23" cy="55" r="6" ' + fill(PAL.grey) + "/>" +
      // the bomb: what pushing risks
      bomb(88, 54, 12, true) +

      // ================= MIDDLE: YOUR RIVAL =================
      label(160, 26, "YOUR RIVAL", 10, PAL.navy) +
      // the ladder
      '<path d="M138 150 l0 -108 M182 150 l0 -108 M138 60 l44 0 M138 86 l44 0 M138 112 l44 0 M138 138 l44 0" ' + INK + "/>" +
      // them, a rung above you
      '<circle cx="160" cy="52" r="7" ' + fill(PAL.skin) + "/>" +
      '<path d="M160 59 l0 14 M153 65 l14 0" ' + INK + "/>" +
      // the pin through them — the whole feature, in one object
      '<path d="M172 34 l0 16" ' + INK + "/>" +
      '<circle cx="172" cy="32" r="5" ' + fill(PAL.red) + "/>" +
      // you, below
      '<circle cx="160" cy="104" r="7" ' + fill(PAL.skin) + "/>" +
      '<path d="M160 111 l0 14 M153 117 l14 0" ' + INK + "/>" +

      // ================= RIGHT: WELCOME BACK =================
      label(266, 26, "WELCOME BACK", 10, PAL.navy) +
      // the door, standing open
      '<rect x="228" y="40" width="64" height="112" ' + fill(PAL.white) + "/>" +
      '<path d="M292 40 l16 -10 l0 112 l-16 10 z" ' + fill(PAL.silver) + "/>" +
      '<circle cx="238" cy="98" r="3" ' + fill(PAL.grey) + "/>" +
      // the present, waiting in the doorway. no clock on it, on purpose.
      '<rect x="244" y="112" width="34" height="28" ' + fill(PAL.cyan) + "/>" +
      '<path d="M261 112 l0 28" ' + INK + "/>" +
      '<path d="M244 122 l34 0" ' + INK + "/>" +
      '<path d="M261 112 l-9 -10 M261 112 l9 -10" ' + INK + "/>"
    ),
    /* ---- 9.6 : one room, and a light in every room ----
       Two changes, two halves. On the left, four little rooms, each lit by
       its own lamp in its own colour — the per-screen accents, moods and
       arrivals, drawn as the thing they actually are. On the right, one big
       room with a speaker in it and a sound bouncing off all four walls,
       with the game's own objects sitting inside it: everything the game
       plays is now in the same space, which is the whole point. */
    "9.6": () => canvas(
      "A hand-drawn picture split down the middle. On the left, labelled EVERY ROOM ITS OWN LIGHT, four small windows in a two-by-two grid, each with a coloured title bar and a glowing lamp inside it — one purple, one cyan, one green, one yellow. On the right, labelled ONE ROOM, a large empty room drawn as a rectangle with a grey speaker in the left wall, a line of sound bouncing off all four walls, two music notes and a small bomb sitting inside it.",

      // --- the line down the middle: two changes, one update ---
      '<path d="M160 16 l0 148" ' + INK2 + "/>" +

      // ================= LEFT: EVERY ROOM ITS OWN LIGHT =================
      label(80, 20, "EVERY ROOM", 10, PAL.navy) +
      label(80, 32, "ITS OWN LIGHT", 10, PAL.navy) +
      lilRoom(16, 40, PAL.purple) + lilRoom(84, 40, PAL.cyan) +
      lilRoom(16, 104, PAL.lime) + lilRoom(84, 104, PAL.yellow) +

      // ================= RIGHT: ONE ROOM =================
      label(241, 24, "ONE ROOM", 11, PAL.navy) +
      // the room itself
      '<rect x="174" y="34" width="134" height="128" ' + fill(PAL.white) + "/>" +
      // the speaker, set into the left wall
      '<rect x="178" y="88" width="14" height="24" ' + fill(PAL.grey) + "/>" +
      '<path d="M192 88 l16 -12 l0 48 l-16 -12 z" ' + fill(PAL.silver) + "/>" +
      // one sound, bouncing off all four walls — a room, not an echo
      '<path d="M210 100 l84 -52 M294 48 l10 56 M304 104 l-52 50 M252 154 l-70 -26" ' + INK2 + "/>" +
      // …and the things making it, all inside the same four walls
      note(240, 70, PAL.navy) + note(284, 122, PAL.navy) +
      bomb(232, 142, 11, false)
    ),
    /* ---- 9.5 : the trophy room ----
       Two halves again, because it is two changes. On the left, what the
       board DOES now: a list of ranks with a cursor on one of them and the
       card it opens sitting next to it, an arrow between the two so the
       cause and the effect are both in the picture. On the right, what it
       SOUNDS like: three notes coming out of a speaker, and the old jingle —
       drawn as the one thing a 1985 arcade cabinet could play — crossed out
       in red underneath, because "what is gone" is half of what happened. */
    "9.5": () => canvas(
      "A hand-drawn picture split down the middle. On the left, labelled EVERY RANK OPENS, a list of three ranked rows with a mouse cursor pressing the middle one, an arrow pointing right, and a card showing a face, a rank and three lines of statistics. On the right, labelled ONE KEY, a grey speaker with three music notes coming out of it, and below that a small grey box crossed out in red, labelled BEEP BEEP.",

      // --- the line down the middle: two changes, one update ---
      '<path d="M160 16 l0 148" ' + INK2 + "/>" +

      // ================= LEFT: EVERY RANK OPENS =================
      label(78, 24, "EVERY RANK OPENS", 10, PAL.navy) +
      // three ranked rows, the middle one lit because it is the one being pressed
      '<rect x="14" y="34" width="76" height="20" ' + fill(PAL.cyan) + "/>" + label(26, 48, "#1", 10) +
      '<rect x="14" y="60" width="76" height="20" ' + fill(PAL.yellow) + "/>" + label(26, 74, "#2", 10) +
      '<rect x="14" y="86" width="76" height="20" ' + fill(PAL.cyan) + "/>" + label(26, 100, "#3", 10) +
      // the mouse pointer, on the row that is about to open
      '<path d="M70 66 l0 22 l6 -7 l5 10 l5 -3 l-5 -9 l9 -1 z" ' + fill(PAL.white) + "/>" +
      // the arrow: this row, that card
      '<path d="M14 128 l64 0" ' + INK + "/>" +
      '<path d="M78 118 l14 10 l-14 10 z" ' + fill(PAL.black) + "/>" +
      // the card it opens: a face, a rank, and the numbers
      '<rect x="98" y="40" width="52" height="112" ' + fill(PAL.white) + "/>" +
      '<circle cx="124" cy="66" r="13" ' + fill(PAL.skin) + "/>" +
      '<rect x="118" y="62" width="3" height="3" fill="' + PAL.black + '"/>' +
      '<rect x="127" y="62" width="3" height="3" fill="' + PAL.black + '"/>' +
      '<path d="M118 70 q6 7 12 0" ' + INK2 + "/>" +
      label(124, 96, "#2", 12, PAL.navy) +
      '<rect x="104" y="104" width="40" height="9" ' + fill(PAL.silver) + "/>" +
      '<rect x="104" y="118" width="40" height="9" ' + fill(PAL.silver) + "/>" +
      '<rect x="104" y="132" width="40" height="9" ' + fill(PAL.silver) + "/>" +

      // ================= RIGHT: ONE KEY =================
      label(242, 24, "ONE KEY", 11, PAL.navy) +
      // the speaker: a box and a cone, the way everyone draws a speaker
      '<rect x="176" y="60" width="18" height="30" ' + fill(PAL.grey) + "/>" +
      '<path d="M194 60 l20 -14 l0 58 l-20 -14 z" ' + fill(PAL.silver) + "/>" +
      // three notes, climbing — a chord, not a repeat
      note(238, 92, PAL.navy) + note(266, 74, PAL.navy) + note(294, 58, PAL.navy) +
      // …and the jingle that used to be there, crossed out
      '<rect x="212" y="112" width="60" height="30" ' + fill(PAL.silver) + "/>" +
      '<path d="M212 112 l60 30 M272 112 l-60 30" stroke="' + PAL.red +
        '" stroke-width="3" stroke-linecap="square" fill="none"/>' +
      label(242, 162, "BEEP BEEP", 12)
    ),
    /* ---- 9.4 : a lobby that fits, and every lid on one frame ----
       Two changes, so two halves and a line down the middle. On the left the
       lobby is drawn as the shape it now has: one window, one centred column,
       the roster as a two-by-two block of seats in the middle of it, and the
       start button pinned along the bottom — with the two panels that were
       taken off it crossed out in red beside it, because "what is gone" is
       half of what happened. On the right, six chests in two rows with their
       lids already in the air, all at the same height, which is the only way
       to draw "at the same time" in a still picture. */
    "9.4": () => canvas(
      "A hand-drawn picture split down the middle. On the left, labelled THE LOBBY, a window containing a room code, a seat meter, four seat blocks in two columns and a red START bar across the bottom, with two small panels beside it labelled RULES and SETUP crossed out in red. On the right, labelled ALL AT ONCE, six yellow chests in two rows, light coming out of every one of them, and each brown lid floating in the air exactly the same distance above its own chest.",

      // --- the line down the middle: two changes, one update ---
      '<path d="M160 16 l0 148" ' + INK2 + "/>" +

      // ================= LEFT: THE LOBBY, AS ONE COLUMN =================
      label(80, 24, "THE LOBBY", 11, PAL.navy) +
      // the window: everything that is left, inside one frame
      '<rect x="16" y="32" width="104" height="126" ' + fill(PAL.white) + "/>" +
      // the room code band across the top of it
      '<rect x="24" y="40" width="88" height="18" ' + fill(PAL.yellow) + "/>" +
      label(68, 54, "KCDZ", 12) +
      // the seat meter
      '<rect x="24" y="64" width="88" height="7" ' + fill(PAL.silver) + "/>" +
      '<rect x="24" y="64" width="44" height="7" ' + fill(PAL.lime) + "/>" +
      // the roster: four seats, two columns — the shape the change is about
      '<rect x="24" y="78" width="41" height="22" ' + fill(PAL.cyan) + "/>" +
      '<rect x="71" y="78" width="41" height="22" ' + fill(PAL.cyan) + "/>" +
      '<rect x="24" y="105" width="41" height="22" ' + fill(PAL.cyan) + "/>" +
      '<rect x="71" y="105" width="41" height="22" ' + fill(PAL.cyan) + "/>" +
      // the start button, always along the bottom edge
      '<rect x="24" y="133" width="88" height="18" ' + fill(PAL.red) + "/>" +
      label(68, 147, "START", 11, PAL.white) +
      // …and the two panels that came off it, crossed out
      '<rect x="126" y="52" width="28" height="30" ' + fill(PAL.silver) + "/>" +
      '<path d="M126 52 l28 30 M154 52 l-28 30" stroke="' + PAL.red +
        '" stroke-width="3" stroke-linecap="square" fill="none"/>' +
      label(140, 92, "RULES", 8) +
      '<rect x="126" y="104" width="28" height="30" ' + fill(PAL.silver) + "/>" +
      '<path d="M126 104 l28 30 M154 104 l-28 30" stroke="' + PAL.red +
        '" stroke-width="3" stroke-linecap="square" fill="none"/>' +
      label(140, 144, "SETUP", 8) +

      // ================= RIGHT: ALL AT ONCE =================
      label(242, 24, "ALL AT ONCE", 11, PAL.navy) +
      // six chests, two rows. Every lid at the SAME height above its box —
      // that identical gap is the whole point of the drawing.
      chest(190, 86) + chest(242, 86) + chest(294, 86) +
      chest(190, 152) + chest(242, 152) + chest(294, 152)
    ),

    /* ---- 9.3 : the lobby answers back, and the typing readout ----
       Two screens, so two halves and a line down the middle again. On the
       left the lobby is drawn as the three things that changed about it: the
       room code, big, dealt out as four separate tiles; the seat meter with
       three of its eight lit; and the ticket underneath saying, in words, what
       kind of match this is going to be. On the right, the readout: a speed,
       a bar that is most of the way along, an accuracy — and the person the
       numbers are about, still typing. */
    "9.3": () => canvas(
      "A hand-drawn picture split down the middle. On the left, labelled THE LOBBY, four yellow tiles reading W X Y Z inside a dashed box, a row of eight seat blocks with the first three filled in green, the words 3 OF 8 SEATS, and a cyan ticket reading EVIL GROWTH. On the right, labelled HOW FAST, a box reading 74 WPM with a green progress bar most of the way along and the words 92 PERCENT, and below it a stick figure typing the word QUARTZ into a grey box.",

      // --- the line down the middle: two screens, one update ---
      '<path d="M160 16 l0 148" ' + INK2 + "/>" +

      // ================= LEFT: THE LOBBY =================
      label(80, 24, "THE LOBBY", 11, PAL.navy) +
      // the code, dealt out — a dashed band with four separate tiles in it
      '<rect x="14" y="32" width="132" height="42" fill="' + PAL.white + '" stroke="' + PAL.black +
        '" stroke-width="3" stroke-dasharray="7 5"/>' +
      '<rect x="21" y="39" width="26" height="28" ' + fill(PAL.yellow) + "/>" +
      '<rect x="53" y="38" width="26" height="28" ' + fill(PAL.yellow) + "/>" +
      '<rect x="85" y="39" width="26" height="28" ' + fill(PAL.yellow) + "/>" +
      '<rect x="117" y="38" width="26" height="28" ' + fill(PAL.yellow) + "/>" +
      label(34, 60, "W", 15) + label(66, 59, "X", 15) + label(98, 60, "Y", 15) + label(130, 59, "Z", 15) +
      // eight seats, three of them taken
      '<rect x="14" y="86" width="15" height="11" ' + fill(PAL.lime) + "/>" +
      '<rect x="31" y="86" width="15" height="11" ' + fill(PAL.lime) + "/>" +
      '<rect x="48" y="87" width="15" height="11" ' + fill(PAL.lime) + "/>" +
      '<rect x="65" y="86" width="15" height="11" ' + fill(PAL.silver) + "/>" +
      '<rect x="82" y="86" width="15" height="11" ' + fill(PAL.silver) + "/>" +
      '<rect x="99" y="87" width="15" height="11" ' + fill(PAL.silver) + "/>" +
      '<rect x="116" y="86" width="15" height="11" ' + fill(PAL.silver) + "/>" +
      '<rect x="133" y="86" width="14" height="11" ' + fill(PAL.silver) + "/>" +
      label(80, 114, "3 OF 8 SEATS", 11) +
      // the ticket: what this match is actually going to be
      '<rect x="24" y="124" width="114" height="34" ' + fill(PAL.cyan) + "/>" +
      label(81, 138, "EVIL", 11, PAL.maroon) + label(81, 152, "GROWTH", 11, PAL.maroon) +

      // ================= RIGHT: HOW FAST =================
      label(242, 24, "HOW FAST", 11, PAL.navy) +
      // the readout: a speed, a bar, a hit rate
      '<rect x="176" y="32" width="132" height="52" ' + fill(PAL.white) + "/>" +
      label(211, 55, "74", 22, PAL.maroon) + label(252, 54, "WPM", 12) +
      '<rect x="186" y="63" width="112" height="9" ' + fill(PAL.silver) + "/>" +
      '<rect x="186" y="63" width="78" height="9" ' + fill(PAL.lime) + "/>" +
      label(242, 96, "92 PERCENT", 11, PAL.green) +
      // the person the numbers are about, still typing
      guy(196, 116, PAL.blue) +
      '<rect x="232" y="128" width="76" height="28" ' + fill(PAL.silver) + "/>" +
      // the reaching arm, so he is TYPING it and not just standing near it
      '<path d="M219 147 l16 -6" ' + INK + "/>" +
      label(270, 147, "QUARTZ", 12)
    ),

    /* ---- 9.2 : the shop, and a rush that takes real words ----
       Two rebuilds, so two halves and a line down the middle. On the left the
       shop is drawn as the one thing that changed about it: a shelf that
       SCROLLS (there is a scrollbar, and its thumb is near the top because
       there is more below), with one piece lifted out of it under a magnifying
       glass — the display case — and the new gold meter underneath saying how
       much further there is to go. On the right, the honeycomb with its centre
       letter now LEADING the word, and the word getting a tick where it used
       to get an X. */
    "9.2": () => canvas(
      "A hand-drawn picture split down the middle. On the left, labelled THE SHOP, a shelf of coloured item cards with a scrollbar down its right edge, one card magnified under a big magnifying glass showing a cyan gem, a purple treasure chest on the shelf below, and a gold progress bar underneath reading 7,360 TO GO. On the right, labelled WORD RUSH, a honeycomb of seven hexagons with a yellow centre hexagon marked M, and below it the word MAGIC in a box with a large green tick beside it and the words PLUS 5,237 WORDS.",

      // --- the line down the middle: two rebuilds, one update ---
      '<path d="M160 16 l0 148" ' + INK2 + "/>" +

      // ================= LEFT: THE SHOP =================
      label(78, 24, "THE SHOP", 11, PAL.navy) +
      // the shelf itself
      '<rect x="10" y="30" width="136" height="86" ' + fill(PAL.silver) + "/>" +
      // six pieces on it, rarest first — the yellow one leads
      '<rect x="16" y="36" width="30" height="34" ' + fill(PAL.yellow) + "/>" +
      '<rect x="52" y="36" width="30" height="34" ' + fill(PAL.magenta) + "/>" +
      '<rect x="88" y="36" width="30" height="34" ' + fill(PAL.cyan) + "/>" +
      '<rect x="16" y="76" width="30" height="34" ' + fill(PAL.purple) + "/>" +
      // …and the bottom-left one is a chest, because the chests share the shelf now
      '<path d="M16 87 l30 0" ' + INK + "/>" +
      '<rect x="26" y="81" width="10" height="12" ' + fill(PAL.yellow) + "/>" +
      '<rect x="52" y="76" width="30" height="34" ' + fill(PAL.lime) + "/>" +
      '<rect x="88" y="76" width="30" height="34" ' + fill(PAL.red) + "/>" +
      // the scrollbar: it scrolls now, and the thumb is near the top of a long shelf
      '<rect x="126" y="34" width="8" height="78" ' + fill(PAL.white) + "/>" +
      '<rect x="126" y="36" width="8" height="26" ' + fill(PAL.grey) + "/>" +

      // the display case: a piece lifted out of the shelf and magnified
      '<path d="M72 76 l16 16" stroke="' + PAL.black + '" stroke-width="7" stroke-linecap="square"/>' +
      '<circle cx="54" cy="60" r="25" ' + fill(PAL.white) + "/>" +
      // the thing in the case, on its plinth, with the sparks an epic throws
      '<polygon points="54,44 66,57 54,75 42,57" ' + fill(PAL.cyan) + "/>" +
      '<path d="M54 44 l0 31 M42 57 l24 0" ' + INK2 + "/>" +
      '<path d="M35 45 l6 6 M73 45 l-6 6 M54 82 l0 -5" stroke="' + PAL.yellow + '" ' +
        'stroke-width="3" stroke-linecap="square"/>' +

      // the gold meter: what it costs, and how far you have got
      '<rect x="14" y="124" width="128" height="14" ' + fill(PAL.white) + "/>" +
      '<rect x="17" y="127" width="74" height="8" fill="' + PAL.yellow + '"/>' +
      label(78, 156, "7,360 TO GO", 11, PAL.maroon) +

      // ================= RIGHT: WORD RUSH =================
      label(240, 24, "WORD RUSH", 11, PAL.navy) +
      hex(228, 39, 12, PAL.silver) + hex(252, 39, 12, PAL.silver) +
      hex(216, 60, 12, PAL.silver) + hex(264, 60, 12, PAL.silver) +
      hex(228, 81, 12, PAL.silver) + hex(252, 81, 12, PAL.silver) +
      hex(240, 60, 12, PAL.yellow) +
      label(240, 65, "M", 14, PAL.black) +

      // the word, and the tick it now gets instead of a red X
      '<rect x="182" y="100" width="76" height="24" ' + fill(PAL.white) + "/>" +
      label(220, 118, "MAGIC", 14, PAL.black) +
      '<path d="M268 112 l7 8 l16 -20" stroke="' + PAL.green + '" stroke-width="7" ' +
        'stroke-linecap="square" stroke-linejoin="miter" fill="none"/>' +
      label(240, 156, "+5,237 WORDS", 12, PAL.green)
    ),

    /* ---- 9.1 : Word Rush ----
       The whole mode in one picture: the honeycomb on the left with its
       required centre letter, a clock stuck on the minute, and two people
       typing at the SAME time rather than passing anything to each other.
       The old bomb still shows up, because it is still SpellBomb — it is just
       sitting on top of a clock now instead of in somebody's hands. */
    "9.1": () => canvas(
      "A hand-drawn picture. On the left, a honeycomb of seven hexagons with a yellow centre hexagon marked T, labelled SEVEN LETTERS. In the middle, a lit bomb sitting on a clock face reading sixty seconds. On the right, two stick figures typing at the same time with the words PANGRAM and PLUS 555 above them. Underneath, the words WORD RUSH.",
      // --- LEFT: the honeycomb, centre letter picked out in yellow ---
      label(62, 26, "SEVEN LETTERS", 9, PAL.navy) +
      hex(38, 52, 18, PAL.silver) + hex(74, 52, 18, PAL.silver) +
      hex(20, 84, 18, PAL.silver) + hex(92, 84, 18, PAL.silver) +
      hex(38, 116, 18, PAL.silver) + hex(74, 116, 18, PAL.silver) +
      hex(56, 84, 18, PAL.yellow) +
      label(56, 90, "T", 16, PAL.black) +
      label(56, 148, "USE THE MIDDLE", 8, PAL.maroon) +

      // --- MIDDLE: the bomb, sitting on the clock instead of in a hand ---
      '<circle cx="160" cy="112" r="26" ' + fill(PAL.white) + "/>" +
      // clock hands, both straight up: the whole minute still to burn
      '<path d="M160 112 l0 -18 M160 112 l12 6" ' + INK + "/>" +
      label(160, 152, "0:60", 13, PAL.black) +
      bomb(160, 60, 18, true) +

      // --- RIGHT: two people typing AT THE SAME TIME ---
      guy(226, 66, PAL.blue) +
      guy(280, 66, PAL.green) +
      // their keyboards, side by side, because nobody is waiting for a turn
      '<rect x="206" y="118" width="40" height="14" ' + fill(PAL.silver) + "/>" +
      '<rect x="260" y="118" width="40" height="14" ' + fill(PAL.silver) + "/>" +
      label(252, 30, "PANGRAM!", 13, PAL.red) +
      label(252, 44, "+555", 11, PAL.green) +

      label(160, 174, "WORD RUSH", 15, PAL.purple)
    ),

    /* ---- 9.0 : SpellBomb is a Discord activity ----
       The whole update is one idea — two different doors, one room behind
       them — so the drawing is that and nothing else. A voice channel on the
       left, a browser window on the right, arrows from both pointing at a
       single bomb in the middle with a single room code under it. The point
       is not "Discord support"; it is that the Discord players and the web
       players end up in the SAME game, which is why there is one bomb in the
       picture and not two. */
    "9.0": () => canvas(
      "A hand-drawn picture with three parts. On the left, a panel labelled VOICE CHANNEL with two stick figures inside it. On the right, a browser window labelled THE WEBSITE with one stick figure inside it. In the middle, between them, a single lit bomb above a yellow sign reading ABCD, with red arrows pointing in from both the left panel and the right window. Underneath, the words SAME ROOM.",
      // --- LEFT: a voice channel, two people already in it ---
      label(60, 38, "VOICE CHANNEL", 9, PAL.navy) +
      '<rect x="8" y="44" width="104" height="96" rx="4" ' + fill(PAL.silver) + "/>" +
      // far enough apart that their outstretched arms don't cross — two
      // people in a call, not one four-armed person
      guy(34, 78, PAL.blue) +
      guy(86, 78, PAL.purple) +

      // --- RIGHT: a browser window, one person in it ---
      label(260, 38, "THE WEBSITE", 9, PAL.navy) +
      '<rect x="208" y="44" width="104" height="96" ' + fill(PAL.white) + "/>" +
      '<rect x="208" y="44" width="104" height="14" ' + fill(PAL.silver) + "/>" +
      // the three window buttons, drawn as squares because circles are hard
      '<rect x="214" y="48" width="6" height="6" fill="' + PAL.black + '"/>' +
      '<rect x="224" y="48" width="6" height="6" fill="' + PAL.black + '"/>' +
      '<rect x="234" y="48" width="6" height="6" fill="' + PAL.black + '"/>' +
      guy(260, 88, PAL.green) +

      // --- MIDDLE: one bomb, one code, both sides pointing at it ---
      bomb(160, 76, 20, true) +
      '<rect x="130" y="108" width="60" height="26" ' + fill(PAL.yellow) + "/>" +
      label(160, 128, "ABCD", 17, PAL.black) +
      // arrows in from both doors — the same room, reached two ways
      '<path d="M114 92 l14 0" ' + INK + "/>" +
      '<path d="M128 92 l-7 -5 l0 10 z" ' + fill(PAL.red) + "/>" +
      '<path d="M206 92 l-14 0" ' + INK + "/>" +
      '<path d="M192 92 l7 -5 l0 10 z" ' + fill(PAL.red) + "/>" +

      label(160, 166, "SAME ROOM", 13, PAL.green)
    ),

    /* ---- 8.9 : the fuse stays lit, the screen fits, and Featured hides a
       crate ----
       Three panels this time instead of a WAS/NOW split, because this update
       is three genuinely separate fixes and none of them is "the opposite" of
       another. Left: the bomb, lit, with a checkmark by the flame — the fuse
       is attached and staying that way. Middle: a monitor with the board
       filling the screen edge to edge instead of floating in a sea of empty
       space. Right: a ribboned crate with a big "?" on it and a couple of
       sparkles, because that's the whole pitch for the hidden Featured deal
       in one object. */
    "8.9": () => canvas(
      "A hand-drawn picture split into three panels. On the left, a lit bomb with its fuse attached and a green checkmark beside the flame. In the middle, a computer monitor whose screen is completely filled by a small game board with a bomb and four tiny player cards in the corners, no empty space around it. On the right, a wrapped mystery crate tied with a ribbon, a big question mark on its front, and a couple of sparkles beside it.",
      // the two dividers, splitting the canvas into three equal columns
      '<path d="M106 8 l0 164" stroke="' + PAL.silver + '" stroke-width="3" stroke-dasharray="6 5"/>' +
      '<path d="M214 8 l0 164" stroke="' + PAL.silver + '" stroke-width="3" stroke-dasharray="6 5"/>' +

      // --- LEFT: the fuse, attached and staying that way ---
      bomb(53, 96, 22, true) +
      // a checkmark right where the flame lands, because "it's fixed" is
      // easier to draw as an approval than as a diagram of the geometry
      '<path d="M78 52 l5 6 l11 -15" stroke="' + PAL.green + '" stroke-width="3" stroke-linecap="square" fill="none"/>' +
      label(53, 152, "FUSE STAYS LIT", 9, PAL.green) +

      // --- MIDDLE: a screen with nothing wasted on it ---
      '<rect x="128" y="34" width="64" height="48" rx="3" ' + fill(PAL.grey) + "/>" +
      '<rect x="133" y="39" width="54" height="38" ' + fill(PAL.cyan) + "/>" +
      '<circle cx="160" cy="58" r="7" ' + fill(PAL.black) + "/>" +
      // four identical little player-card squares, right in the corners —
      // the same shorthand 8.8's art used for "everyone gets the same size"
      [[135, 42], [176, 42], [135, 65], [176, 65]].map(([x, y]) =>
        '<rect x="' + x + '" y="' + y + '" width="9" height="9" ' + fill(PAL.white) + "/>"
      ).join("") +
      '<rect x="152" y="82" width="16" height="8" ' + fill(PAL.grey) + "/>" +
      '<rect x="140" y="90" width="40" height="7" ' + fill(PAL.grey) + "/>" +
      label(160, 152, "FILLS THE SCREEN", 8, PAL.navy) +

      // --- RIGHT: a sealed crate, tied shut, hiding something ---
      '<rect x="242" y="52" width="50" height="40" ' + fill(PAL.purple) + "/>" +
      '<rect x="238" y="40" width="58" height="12" ' + fill(PAL.magenta) + "/>" +
      '<rect x="263" y="40" width="8" height="52" ' + fill(PAL.yellow) + "/>" +
      '<rect x="238" y="68" width="58" height="8" ' + fill(PAL.yellow) + "/>" +
      label(267, 79, "?", 20, PAL.white) +
      '<path d="M225 46 l7 0 M228.5 42.5 l0 7" stroke="' + PAL.yellow + '" stroke-width="2"/>' +
      '<path d="M300 92 l6 0 M303 89 l0 6" stroke="' + PAL.yellow + '" stroke-width="2"/>' +
      label(267, 152, "MYSTERY DEAL", 9, PAL.maroon)
    ),

    /* ---- 8.7 : the clock moves, and the word keeps its length to itself ----
       Split down the middle, WAS on the left and NOW on the right, because
       both halves of this update are the same shape: something that was on
       screen doing nothing useful, and what replaced it. Top row is the timer
       — a full green bar with a stopped clock on the end of it, next to one
       that is visibly half gone and still moving. Bottom row is the letter
       slots, crossed out, next to the box you type the word into yourself. */
    /* ---- 8.8 : the arena finally uses the screen you gave it ----
       Same WAS/NOW split as 8.7, because it's still the clearest way to draw
       "before and after" — but the two halves are now a tiny board next to a
       huge one, and four IDENTICAL little squares standing in for the player
       cards, because "every card is the same size now" is a fact about
       relative sizes and four squares says it without a word of text. */
    "8.8": () => canvas(
      "A hand-drawn picture in two halves, labelled WAS and NOW. On the left, a tiny game board the size of a postage stamp sits in a sea of empty page. On the right, a huge board fills almost the whole half, with a lit bomb in the middle and four identical small squares standing in for player cards, one in each corner.",
      // the wall between before and after
      '<path d="M160 8 l0 168" stroke="' + PAL.silver + '" stroke-width="3" stroke-dasharray="6 5"/>' +
      label(80, 18, "WAS", 11, PAL.maroon) +
      label(240, 18, "NOW", 11, PAL.green) +

      // --- WAS: a tiny board, adrift in empty page ---
      '<rect x="60" y="80" width="42" height="30" ' + fill(PAL.white) + "/>" +
      '<circle cx="81" cy="95" r="5" ' + fill(PAL.black) + "/>" +
      // the empty page around it, drawn as a few lonely corner ticks — the
      // joke is there is nothing else here to draw
      '<path d="M20 30 l10 0 M20 30 l0 10" ' + INK2 + "/>" +
      '<path d="M140 150 l-10 0 M140 150 l0 -10" ' + INK2 + "/>" +
      '<path d="M20 150 l10 0 M20 150 l0 -10" ' + INK2 + "/>" +
      '<path d="M140 30 l-10 0 M140 30 l0 10" ' + INK2 + "/>" +

      // --- NOW: the board fills the half, four IDENTICAL cards, one bomb ---
      '<rect x="176" y="26" width="128" height="140" rx="10" ' + fill(PAL.white) + "/>" +
      [[186, 36], [270, 36], [186, 122], [270, 122]].map(([x, y]) =>
        '<rect x="' + x + '" y="' + y + '" width="34" height="28" ' + fill(PAL.cyan) + "/>" +
        '<circle cx="' + (x + 17) + '" cy="' + (y + 10) + '" r="6" ' + fill(PAL.black) + "/>" +
        '<path d="M' + (x + 6) + " " + (y + 22) + "l22 0" + '" ' + INK2 + "/>"
      ).join("") +
      bomb(240, 96, 20, true)
    ),

    "8.7": () => canvas(
      "A hand-drawn picture in two halves, labelled WAS and NOW. Along the top, two timer bars: the old one is completely full with a stopped clock on it and a red cross through it; the new one is half burned away with speed lines showing it moving. Below them, a row of empty letter boxes with a big red cross through them and the crossed-out words 7 LETTERS, beside a plain answer box with the word BOMB typed into it and the caption JUST SPELL IT.",
      // the wall between what the game used to do and what it does now
      '<path d="M160 8 l0 168" stroke="' + PAL.silver + '" stroke-width="3" stroke-dasharray="6 5"/>' +
      label(80, 18, "WAS", 11, PAL.maroon) +
      label(238, 18, "NOW", 11, PAL.green) +

      // --- the frozen bar: full, green, and going nowhere ---
      '<rect x="16" y="24" width="128" height="22" ' + fill(PAL.silver) + "/>" +
      '<rect x="16" y="24" width="128" height="22" ' + fill(PAL.lime) + "/>" +
      '<path d="M18 26 l124 18 M142 26 l-124 18" stroke="' + PAL.red + '" stroke-width="3" fill="none"/>' +
      // a clock with both hands stopped, drawn OVER the cross so it still reads
      '<circle cx="124" cy="35" r="11" ' + fill(PAL.white) + "/>" +
      '<path d="M124 35 l0 -7 M124 35 l6 4" ' + INK2 + "/>" +

      // --- the working one: part burned, and plainly on the move ---
      '<rect x="176" y="24" width="128" height="22" ' + fill(PAL.silver) + "/>" +
      '<rect x="176" y="24" width="58" height="22" ' + fill(PAL.red) + "/>" +
      '<path d="M240 56 l-26 0 l7 -6 M214 56 l7 6" ' + INK + "/>" +

      // --- the letter slots, gone ---
      [0, 1, 2, 3].map(i => '<rect x="' + (22 + i * 32) + '" y="84" width="26" height="30" ' + fill(PAL.white) + "/>").join("") +
      '<path d="M20 82 l128 34 M148 82 l-128 34" stroke="' + PAL.red + '" stroke-width="4" fill="none"/>' +
      label(84, 139, "7 LETTERS", 13, PAL.black) +
      // the strike stops at the words rather than running the width of the box,
      // or it stops reading as a strike and starts reading as another red bar
      '<path d="M45 134 l78 0" stroke="' + PAL.red + '" stroke-width="3"/>' +

      // --- the box you were always typing into anyway ---
      '<rect x="176" y="84" width="128" height="30" ' + fill(PAL.white) + "/>" +
      label(234, 107, "BOMB", 19, PAL.navy) +
      '<path d="M276 90 l0 19" stroke="' + PAL.black + '" stroke-width="3"/>' +
      label(228, 137, "JUST SPELL IT", 11, PAL.navy) +

      // a lit bomb watching from the corner, because it always is. Kept low and
      // left of the flame's own reach — it runs 36px past the fuse cap, which
      // is exactly how a drawing like this ends up hanging off the canvas.
      bomb(282, 161, 12, true)
    ),

    /* ---- 8.6 : your data, and the button that deletes it ----
       The whole update as one picture: a filing sheet headed WHAT WE KEEP
       with three short lines on it and a great deal of nothing underneath,
       and next to it the one red button in the game, with a cursor already
       on its way. The empty half of the page is the actual point. */
    "8.6": () => canvas(
      "A hand-drawn picture: a sheet of paper headed WHAT WE KEEP listing only three short items — a random ID, your name, your gold — with the rest of the page blank and the words THAT'S IT at the bottom. Beside it a big red DELETE button with a mouse cursor moving towards it, and a lit bomb watching from the corner.",
      // the sheet of paper, with the dog-eared corner everyone draws
      '<path d="M18 22 l112 0 l16 16 l0 124 l-128 0 z" ' + fill(PAL.white) + "/>" +
      '<path d="M130 22 l0 16 l16 0" ' + INK + "/>" +
      label(80, 40, "WHAT WE KEEP", 11, PAL.black) +
      '<path d="M26 48 l104 0" ' + INK2 + "/>" +
      // the entire list. Three lines, each with the little square bullet that
      // happens when you try to draw a bullet point with a 3px pencil.
      [["A RANDOM ID", 68], ["THE NAME YOU TYPE", 88], ["WHAT YOU WON", 108]].map(([txt, y]) =>
        '<rect x="28" y="' + (y - 7) + '" width="6" height="6" fill="' + PAL.black + '"/>' +
        label(86, y, txt, 9, PAL.navy)
      ).join("") +
      // ...and then nothing, which is the joke and also the policy
      label(80, 140, "THAT'S IT", 14, PAL.maroon) +
      // the button, with the chunky bevel a 1995 dialog box always had
      '<rect x="184" y="70" width="118" height="48" ' + fill(PAL.red) + "/>" +
      '<path d="M184 70 l118 0" stroke="' + PAL.white + '" stroke-width="3" fill="none"/>' +
      '<path d="M184 118 l118 0" stroke="' + PAL.maroon + '" stroke-width="3" fill="none"/>' +
      label(243, 100, "DELETE", 17, PAL.white) +
      // the cursor, mid-journey, drawn the way a mouse pointer actually is
      '<path d="M232 122 l0 20 l5 -5 l4 8 l4 -2 l-4 -8 l7 0 z" ' + fill(PAL.white) + "/>" +
      // a lit bomb watching from the corner, because it always is. Sat low
      // enough that its fuse clears the button's bottom edge — they touched at
      // y=148 and read as one smudged shape at phone size.
      bomb(288, 156, 13, true)
    ),

    /* ---- 8.5 : every word, reconsidered ----
       A pair of scales. On the losing side, a very long word that turns out to
       weigh nothing. On the winning side, five letters that slam it into the
       air. The whole update in one picture: length is not difficulty. */
    "8.5": () => canvas(
      "A hand-drawn picture: a weighing scale. The left pan holds the long word ENTERTAINMENT and floats uselessly in the air; the right pan holds the short word YACHT and has crashed to the ground under its weight. A lit bomb watches from the corner.",
      // the stand
      '<rect x="150" y="64" width="20" height="92" ' + fill(PAL.silver) + "/>" +
      '<rect x="118" y="156" width="84" height="14" ' + fill(PAL.grey) + "/>" +
      // the beam, tilted hard to the right — the SHORT word is winning
      '<path d="M36 54 l248 52" stroke="' + PAL.black + '" stroke-width="6" stroke-linecap="square"/>' +
      '<circle cx="160" cy="80" r="7" ' + fill(PAL.maroon) + "/>" +
      // LEFT pan: high in the air. Thirteen letters, weighs nothing.
      '<path d="M36 54 l0 -20" ' + INK + "/>" +
      '<path d="M8 34 l56 0 l-8 16 l-40 0 z" ' + fill(PAL.cyan) + "/>" +
      label(36, 28, "ENTERTAINMENT", 8, PAL.navy) +
      // RIGHT pan: crashed to the base. Five letters.
      '<path d="M284 106 l0 20" ' + INK + "/>" +
      '<path d="M250 126 l68 0 l-10 20 l-48 0 z" ' + fill(PAL.yellow) + "/>" +
      label(284, 143, "YACHT", 15, PAL.black) +
      // the impact lines under the heavy pan
      '<path d="M252 154 l-8 8 M314 154 l-6 8 M284 156 l0 10" ' + INK2 + "/>" +
      // a lit bomb watching from the corner, because it always is
      bomb(48, 128, 15, true)
    ),

    /* ---- 8.4 : the shop restock ----
       A shelf. It used to hold four things; now it is full, and most of what
       is on it costs pocket change. */
    "8.4": () => canvas(
      "A hand-drawn picture: a shop shelf. The top row is nearly empty with four items and a big price tag; the shelves below it are packed with coloured bombs, arrows and framed backgrounds, with a small price tag.",
      // the shelf unit
      '<rect x="16" y="12" width="230" height="156" ' + fill(PAL.brown) + "/>" +
      '<rect x="24" y="20" width="214" height="42" ' + fill(PAL.white) + "/>" +
      '<rect x="24" y="70" width="214" height="42" ' + fill(PAL.white) + "/>" +
      '<rect x="24" y="120" width="214" height="40" ' + fill(PAL.white) + "/>" +
      // top shelf: the old stock — four lonely bombs
      [0, 1, 2, 3].map(i => bomb(44 + i * 22, 46, 9, false)).join("") +
      label(196, 48, "WAS 4", 12, PAL.maroon) +
      // middle shelf: colours, wall to wall
      [PAL.red, PAL.olive, PAL.yellow, PAL.lime, PAL.teal, PAL.cyan, PAL.blue, PAL.purple, PAL.magenta]
        .map((c, i) => '<circle cx="' + (40 + i * 23) + '" cy="96" r="10" ' + fill(c) + "/>").join("") +
      // bottom shelf: arrows pointing the way they always point, and two frames
      [PAL.red, PAL.green, PAL.blue, PAL.magenta].map((c, i) =>
        '<path d="M' + (36 + i * 30) + ' 140 l16 0 l0 -5 l8 8 l-8 8 l0 -5 l-16 0 z" ' + fill(c) + "/>").join("") +
      '<rect x="164" y="126" width="30" height="26" ' + fill(PAL.navy) + "/>" +
      '<rect x="200" y="126" width="30" height="26" ' + fill(PAL.teal) + "/>" +
      // the price tag that is the actual point
      '<path d="M258 96 l40 0 l14 16 l-14 16 l-40 0 z" ' + fill(PAL.yellow) + "/>" +
      label(283, 106, "900", 15, PAL.black) +
      label(283, 122, "GOLD", 10, PAL.maroon) +
      label(283, 152, "NOW 254", 11, PAL.green)
    ),

    /* ---- 8.3 : the page scrolls again ----
       A long page with a bar that used to stop just past the top and now runs
       the whole way, and the wheel that was being ignored. */
    "8.3": () => canvas(
      "A hand-drawn picture: a tall page with a scrollbar. The old one is a stub stuck at the top with a red cross; the new one runs the full height of the page with a green tick, and a mouse wheel points down it.",
      // the page
      '<rect x="26" y="14" width="120" height="152" ' + fill(PAL.white) + "/>" +
      [0, 1, 2, 3, 4, 5, 6].map(i =>
        '<rect x="38" y="' + (30 + i * 19) + '" width="' + (i % 3 === 2 ? 58 : 92) + '" height="7" fill="' + PAL.silver + '"/>').join("") +
      // the old scroll bar: a stub, stuck at the top
      '<rect x="152" y="14" width="16" height="152" ' + fill(PAL.silver) + "/>" +
      '<rect x="152" y="14" width="16" height="26" ' + fill(PAL.red) + "/>" +
      '<path d="M154 48 l12 12 M166 48 l-12 12" stroke="' + PAL.red + '" stroke-width="3"/>' +
      label(160, 178, "WAS", 10, PAL.maroon) +
      // the new one: the whole way down
      '<rect x="196" y="14" width="16" height="152" ' + fill(PAL.silver) + "/>" +
      '<rect x="196" y="14" width="16" height="152" ' + fill(PAL.lime) + "/>" +
      '<path d="M198 40 l5 7 l9 -13" stroke="' + PAL.black + '" stroke-width="3" fill="none"/>' +
      label(204, 178, "NOW", 10, PAL.green) +
      // a mouse, wheeling down the new bar
      '<rect x="242" y="52" width="44" height="62" rx="0" ' + fill(PAL.white) + "/>" +
      '<path d="M264 52 l0 62" ' + INK2 + "/>" +
      '<rect x="258" y="60" width="12" height="18" ' + fill(PAL.black) + "/>" +
      '<path d="M264 124 l0 26" ' + 'fill="none" stroke="' + PAL.black + '" stroke-width="4"/>' +
      '<path d="M264 158 l-9 -14 l18 0 z" fill="' + PAL.black + '"/>'
    ),

    /* ---- 8.2 : you can see your own answer, and Everyone Spells works ----
       Split down the middle: your side, where the word is spelled out in
       letter boxes you can actually read; their side, where all you get is a
       count of dots. That IS the update, in one picture. */
    "8.2": () => canvas(
      "A hand-drawn picture split in two. On the left, a player at a keyboard with their answer spelled out in big letter boxes above them. On the right, another player whose answer is hidden behind four dots.",
      // YOUR answer, in boxes, big enough to read across a room
      [0, 1, 2, 3, 4].map(i => {
        const x = 21 + i * 31, done = i < 3;
        return '<rect x="' + x + '" y="14" width="26" height="32" ' + fill(done ? PAL.yellow : PAL.white) + "/>" +
          (done ? label(x + 13, 39, ["B", "O", "M"][i], 20) : "");
      }).join("") +
      // the caret, sitting in the next empty box where your next letter lands
      '<path d="M127 21 l0 18" stroke="' + PAL.black + '" stroke-width="3" stroke-dasharray="4 3"/>' +
      // you, and the keyboard you're hammering
      guy(56, 92, PAL.blue) +
      '<rect x="90" y="118" width="76" height="24" ' + fill(PAL.silver) + "/>" +
      [0, 1, 2, 3, 4].map(i => '<rect x="' + (97 + i * 14) + '" y="125" width="9" height="6" fill="' + PAL.grey + '"/>').join("") +
      label(96, 166, "YOU SEE YOURS", 11, PAL.navy) +
      // the wall between what you can see and what you can't
      '<path d="M186 8 l1 164" stroke="' + PAL.silver + '" stroke-width="3" stroke-dasharray="6 5"/>' +
      // them: an answer is in there, and that is all you get
      guy(253, 66, PAL.red) +
      '<rect x="215" y="118" width="76" height="26" ' + fill(PAL.white) + "/>" +
      label(253, 137, "● ● ● ●", 14, PAL.grey) +
      label(253, 166, "THEIRS: HIDDEN", 11, PAL.grey)
    ),

    /* ---- 8.1 : the bomb goes round the table, clockwise ----
       Drawn as a row rather than a ring, because "one seat along" is what
       actually changed and a row is the only way to see three hops at once. */
    "8.1": () => canvas(
      "A hand-drawn picture: four players stood in a row with a lit bomb over the first one, and three curved arrows hopping the bomb from each player to the next.",
      // the hops first, so the players stand in front of them
      [0, 1, 2].map(i => {
        const x = i * 72;
        return '<path d="M' + (52 + x) + " 78 Q" + (80 + x) + " 50 " + (108 + x) + ' 78" fill="none" stroke="' + PAL.red +
          '" stroke-width="6" stroke-linecap="square"/>' +
          '<path d="M' + (108 + x) + " 78 L" + (92 + x) + " 73 L" + (102 + x) + ' 58 Z" fill="' + PAL.red +
          '" stroke="' + PAL.black + '" stroke-width="2"/>';
      }).join("") +
      guy(44, 100, PAL.blue) + guy(116, 100, PAL.magenta) + guy(188, 100, PAL.green) + guy(260, 100, PAL.yellow) +
      bomb(44, 46, 17, true) +
      label(160, 172, "ONE SEAT ALONG, EVERY TIME", 11, PAL.maroon)
    ),

    /* ---- 8.0 : honest arrows, one press one sound, a host who steers ---- */
    "8.0": () => canvas(
      "A hand-drawn picture: an arrow pointing straight at a lit bomb, a speaker making a single sound, and a chart climbing from easy to evil.",
      guy(48, 60, PAL.blue) +
      '<path d="M72 84 l60 22" stroke="' + PAL.black + '" stroke-width="7" stroke-linecap="square" fill="none"/>' +
      '<path d="M152 110 l-24 8 l2 -22 z" fill="' + PAL.red + '" stroke="' + PAL.black + '" stroke-width="2"/>' +
      bomb(180, 114, 22, true) +
      // one speaker, one arc — the "one press, one sound" joke
      '<path d="M240 44 l0 26 l14 0 l16 14 l0 -54 l-16 14 z" ' + fill(PAL.silver) + "/>" +
      '<path d="M280 44 q12 13 0 26" ' + INK + "/>" +
      // the difficulty the host can now steer, mid-match
      '<rect x="222" y="106" width="80" height="46" ' + fill(PAL.white) + "/>" +
      '<path d="M232 142 l24 -22 l22 12 l16 -22" fill="none" stroke="' + PAL.green + '" stroke-width="4" stroke-linecap="square"/>' +
      label(262, 168, "EASY → EVIL", 11, PAL.olive)
    )
  };

  /* A patch with no drawing yet still gets one — the canvas is never empty. */
  const DEFAULT_ART = () => canvas(
    "A hand-drawn picture of a bomb with a lit fuse next to the word UPDATE.",
    bomb(96, 104, 34, true) + label(216, 112, "UPDATE", 26, PAL.navy) +
    '<path d="M150 126 l134 0" stroke="' + PAL.black + '" stroke-width="3"/>'
  );

  /* The drawing for a version string, always something. */
  function artFor(version) {
    const draw = ART[String(version)] || DEFAULT_ART;
    return draw();
  }

  /* ERRORS, drawn the same way. Something going wrong is the one moment the
     game is guaranteed to have your full attention, and a grey spinner is the
     least SpellBomb thing it could show you. Same canvas, same pencil, same
     sixteen crayons as the patch notes. Every kind has a fallback. */
  function eyes(cx, cy, shut) {
    return shut
      ? '<path d="M' + (cx - 12) + " " + cy + "l7 0 M" + (cx + 5) + " " + cy + 'l7 0" stroke="' + PAL.white + '" stroke-width="3" stroke-linecap="square"/>'
      : '<rect x="' + (cx - 11) + '" y="' + (cy - 3) + '" width="6" height="6" fill="' + PAL.white + '"/>' +
        '<rect x="' + (cx + 5) + '" y="' + (cy - 3) + '" width="6" height="6" fill="' + PAL.white + '"/>';
  }
  const ERROR_ART = {
    // The server is asleep (a free host spins down when nobody is playing).
    napping: () => canvas(
      "A hand-drawn bomb asleep in a little bed, snoring Z Z Z, with its fuse not lit.",
      '<rect x="56" y="118" width="170" height="22" ' + fill(PAL.brown) + "/>" +
      '<rect x="48" y="96" width="14" height="60" ' + fill(PAL.brown) + "/>" +
      '<rect x="222" y="108" width="14" height="48" ' + fill(PAL.brown) + "/>" +
      '<rect x="146" y="104" width="78" height="20" ' + fill(PAL.blue) + "/>" +
      '<rect x="66" y="98" width="38" height="18" ' + fill(PAL.white) + "/>" +
      bomb(104, 86, 24, false) + eyes(104, 86, true) +
      label(170, 54, "z", 18, PAL.navy) + label(194, 38, "Z", 24, PAL.navy) + label(224, 24, "Z", 30, PAL.navy) +
      label(268, 150, "zzz...", 13, PAL.grey)
    ),
    // The connection dropped: the bomb's plug came out of the wall.
    unplugged: () => canvas(
      "A hand-drawn bomb looking at its own power plug, which has fallen out of the wall socket.",
      '<rect x="252" y="40" width="44" height="64" ' + fill(PAL.white) + "/>" +
      '<rect x="264" y="58" width="6" height="14" fill="' + PAL.black + '"/><rect x="278" y="58" width="6" height="14" fill="' + PAL.black + '"/>' +
      bomb(96, 104, 30, false) + eyes(96, 104, false) +
      '<path d="M120 122 q40 40 80 6 q20 -14 30 0" ' + INK + "/>" +
      '<rect x="226" y="118" width="22" height="18" ' + fill(PAL.silver) + "/>" +
      '<path d="M248 122 l10 0 M248 132 l10 0" ' + INK + "/>" +
      label(196, 66, "?!", 26, PAL.red) +
      '<path d="M228 104 l8 -8 M240 112 l10 -4" stroke="' + PAL.red + '" stroke-width="3" stroke-linecap="square"/>'
    ),
    // A page that does not exist.
    lost: () => canvas(
      "A hand-drawn bomb holding a map upside down, with a big question mark over its head.",
      bomb(104, 108, 30, true) + eyes(104, 108, false) +
      '<path d="M144 80 l70 -8 l6 64 l-70 8 z" ' + fill(PAL.yellow) + "/>" +
      '<path d="M166 78 l6 62 M190 75 l6 62" ' + INK2 + "/>" +
      '<path d="M158 104 l14 -6 l10 10 l16 -8" fill="none" stroke="' + PAL.red + '" stroke-width="3" stroke-dasharray="4 4"/>' +
      '<path d="M200 120 l6 6 m0 -6 l-6 6" stroke="' + PAL.red + '" stroke-width="3" stroke-linecap="square"/>' +
      label(250, 66, "?", 54, PAL.purple) +
      label(260, 160, "404", 18, PAL.black)
    )
  };
  function errorArt(kind) {
    return (ERROR_ART[kind] || ERROR_ART.unplugged)();
  }
  return { artFor, errorArt, PAL, versions: Object.keys(ART), errorKinds: Object.keys(ERROR_ART) };
});
