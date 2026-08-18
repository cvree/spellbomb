"use strict";
/* =====================================================================
   SpellBomb settings schema — the ONE source of truth for which values a
   host may pick for each room setting.

   The client SETTING_DEFS (labels + on-screen order, a UI concern) and the
   server's sanitizeSettings validator (which values are legal) used to hand-
   maintain the same value strings in two files, free to drift. This module
   holds those value lists (and the hearts bounds) once; both sides consume
   it. Labels and button ORDER stay client-side — they're presentation, not
   protocol — and the "category" list is still derived from WORDS so adding a
   word category never needs an edit here.

   Like audio-core.js this is a UMD dual-target file: window.SBSettings in the
   browser (loaded before game.js) and a require() in Node / lib/rules.js. It
   has no dependencies so the value lists themselves stay declarative.
   ===================================================================== */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.SBSettings = factory();
})(typeof self !== "undefined" ? self : this, function () {
  // Hearts stepper bounds (client renders the ± stepper, server clamps the patch).
  const HEARTS_MIN = 1, HEARTS_MAX = 5;

  /* The legal value list for each enum setting, in the SAME order the client
     paints its buttons. Keeping the order here (rather than only on the client)
     means the two sides can never disagree on the set of values — order is
     irrelevant to the server's .includes() check but harmless to carry. The
     "category" enum is intentionally NOT listed: it's derived from WORDS on
     the server and the client owns its promoted normal/mix ordering. */
  const ENUM_VALUES = {
    // The game mode. "bomb" is the original — a fuse, a word, a pass. "rush"
    // is Word Rush: one honeycomb, sixty seconds, everybody racing. They are
    // separate modes rather than a turn style because almost nothing is shared
    // between them at the room level (no hearts, no bomb, no turn order), and
    // pretending otherwise is how a settings panel starts lying to a host.
    mode:      ["bomb", "rush"],
    // Word Rush match length. Strings, because every other enum here is one
    // and a mixed-type enum list is a validator bug waiting to be written.
    rushRounds: ["1", "3"],
    turnStyle: ["passed", "everyone"],
    growth:    ["slow", "normal", "fast", "evil"],
    startTier: ["easy", "medium", "hard", "evil"],
    chaos:     ["off", "on"]
  };

  return { HEARTS_MIN, HEARTS_MAX, ENUM_VALUES };
});
