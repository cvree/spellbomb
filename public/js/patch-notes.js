"use strict";
/* =====================================================================
   SpellBomb patch notes — the one place an update is written down.

   HOW TO ADD ONE (and please do, every time something ships):

     1. Put the new entry at the TOP of NOTES. Newest first, always.
     2. `at` is an ISO timestamp in UTC — date AND time, e.g.
        "2026-08-06T17:45:00Z". The page prints it back in whatever
        timezone the reader is in, so nobody has to do the maths.
     3. Write it for the person who plays the game, not the person who
        wrote the code. "The bomb now moves in a circle" beats "refactored
        explodeBomb() to call nextAlive()". If a change means nothing at
        the table, it does not need a line here.
     4. `head` is the short version, `text` is the why. Someone skimming
        the bold text alone should still come away knowing what changed.

   `version` is free text — it names the update on the card, and it is the
   only thing here that is allowed to be a little bit silly.

   Loaded straight into the page (window.SBPatchNotes) and require()-able
   from Node so a test can check the list stays sorted and well-formed.
   ===================================================================== */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.SBPatchNotes = factory();
})(typeof self !== "undefined" ? self : this, function () {
  const NOTES = [
    {
      version: "8.1",
      title: "The bomb goes round the table",
      at: "2026-08-06T17:45:00Z",
      intro: "A pile of small things that were quietly bugging people. The bomb now travels in one honest direction, you can pick the voice that reads the words, and the Profile stopped explaining itself.",
      notes: [
        { ico: "💣", head: "A miss passes the bomb clockwise, like everything else does.",
          text: "Spell it right and the bomb moves one seat along — that was already true. Miss it, or let the fuse run out, and the bomb used to jump to a random survivor instead, which made the biggest moment of the round the one moment nobody could predict. Now every pass goes the same way around the table: one seat clockwise, skipping anyone who's out. You can watch it coming, and you can plan for it." },
        { ico: "🗣️", head: "Pick the voice that reads the words.",
          text: "Settings has a Word voice list holding every voice your device actually has installed, grouped by language and with your own language first. Pick one and you'll hear it straight away. Leave it on Automatic and nothing changes. The choice is remembered on that device — and if the voice ever stops being available, the words keep coming in the automatic voice rather than going quiet." },
        { ico: "👤", head: "The Profile stopped over-explaining.",
          text: "Every row under Equipped had a line of text underneath telling you what it was — that a title is a word under your name, that a fuse is the colour of the fuse. The swatches already show you. The lines are gone and the page is shorter for it." },
        { ico: "ℹ️", head: "A rewritten About page.",
          text: "It reads like a person wrote it now: what a game actually feels like, the two modes, and what you earn — instead of four dense paragraphs of feature list." },
        { ico: "📝", head: "This page.",
          text: "Every update from here on gets written down, with the date and time, in plain language. Scroll down for the story so far." }
      ]
    },
    {
      version: "8.0",
      title: "Honest arrows, one-press sounds, a host who can steer",
      at: "2026-08-05T03:22:13Z",
      intro: "The last big pass before patch notes existed, written down here so the list doesn't start halfway through the story. Its timestamp is the commit's — everything from 8.1 on is recorded as it ships.",
      notes: [
        { ico: "➤", head: "The pass arrow points where the bomb really is.",
          text: "It's measured against the live card positions every frame instead of a remembered guess, so it can't stay pointing at whoever held the bomb last." },
        { ico: "🔊", head: "One press, one sound.",
          text: "Buttons that fired two overlapping cues when you tapped them now fire exactly one." },
        { ico: "🎯", head: "Hosts can change the difficulty mid-match.",
          text: "Turn chaos events on and the difficulty pill in the header becomes a control for the host — useful when the room turns out to be much better, or much worse, than the starting level assumed." },
        { ico: "🎁", head: "Goals moved to Reward Drops.",
          text: "Daily and weekly goals live in their own tabs in the trophy room rather than being buried inside the Daily Challenge." },
        { ico: "✨", head: "50 earned-only cosmetics, and a profile that saves itself.",
          text: "Titles, badges, fuses, trails, explosions, victories, entrances and announcers — all won by playing, none of them purchasable. The profile writes every change the moment you make it, so there's no Save button to forget." }
      ]
    }
  ];
  return { NOTES };
});
