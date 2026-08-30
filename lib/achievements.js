"use strict";
/* =====================================================================
   SPELLBOMB — ACHIEVEMENTS

   Sixty-odd things to chase that are not "play more". Each one is a pure
   function of a STATS SNAPSHOT, so progress can be recomputed from scratch at
   any moment — on load, after a match, after a restore from backup — and
   always lands on the same answer. Nothing here is incremented in place, and
   nothing here trusts a number the client sent.

   THE SHAPE OF AN ACHIEVEMENT

     id        stable forever; it is the ledger key for the reward
     name      playful, SpellBomb-flavoured, never a stat readout
     icon      one emoji
     desc      what to do, in a sentence a person would actually say
     cat       category, for the filter chips
     rarity    common | rare | epic | legendary | secret
     hidden    true = the name and description stay masked until it completes
     goal      the number `value(stats)` must reach
     value     stats -> current progress (clamped to goal by progressOf)
     reward    { gold, chests, items } — items are prize cosmetic ids

   ONE-TIME BY CONSTRUCTION. An achievement has no "claimed" flag of its own:
   completing it MINTS a grant into the reward ledger under the deterministic
   id `achievement:<id>:<profileId>`, and the ledger is what refuses to mint
   the same grant twice. So re-running the checker on every profile read (which
   is exactly what the server does) can never pay anybody twice, and a player
   who completes something while offline still finds it waiting.

   HIDDEN vs SECRET. `hidden` masks the text until completion — the joke only
   works if it is a surprise. `rarity: "secret"` additionally keeps the row out
   of the default list, so the Achievements tab is not 40% grey boxes.
   ===================================================================== */

const CATEGORIES = [
  { id: "wins",       label: "Wins",        icon: "🏅" },
  { id: "daily",      label: "Daily play",  icon: "📅" },
  { id: "rush",       label: "Word Rush",   icon: "🍯" },
  { id: "gauntlet",   label: "The Gauntlet",icon: "🕳️" },
  { id: "streaks",    label: "Streaks",     icon: "🔥" },
  { id: "spelling",   label: "Spelling",    icon: "✍️" },
  { id: "words",      label: "Hard words",  icon: "📚" },
  { id: "speed",      label: "Speed",       icon: "⚡" },
  { id: "bomb",       label: "Bomb work",   icon: "💣" },
  { id: "clutch",     label: "Clutch",      icon: "😰" },
  { id: "multi",      label: "Multiplayer", icon: "🎮" },
  { id: "bots",       label: "Bots",        icon: "🤖" },
  { id: "chests",     label: "Chests",      icon: "🎁" },
  { id: "collection", label: "Collecting",  icon: "🗃️" },
  { id: "gold",       label: "Gold",        icon: "🪙" },
  { id: "ladder",     label: "Leaderboard", icon: "🏆" },
  { id: "prestige",   label: "Prestige",    icon: "💎" },
  { id: "secret",     label: "Secret",      icon: "🔮" }
];

/* Reward helper. Achievements pay modestly in gold and rarely in chests — the
   prize cosmetic is the point. */
const A = (id, name, icon, desc, cat, rarity, goal, value, reward = {}, opts = {}) =>
  ({ id, name, icon, desc, cat, rarity, goal, value,
     reward: { gold: reward.gold || 0, chests: reward.chests || {}, items: reward.items || [] },
     hidden: !!opts.hidden });

const n = v => (typeof v === "number" && isFinite(v) ? v : 0);

const ACHIEVEMENTS = [
  /* ---------------- wins ---------------- */
  A("first_blood",     "First Blood",           "🥇", "Win your very first match.",                              "wins", "common",    1,    s => n(s.wins),        { gold: 300 }),
  A("win_10",          "Serial Winner",         "🏅", "Win 10 matches.",                                         "wins", "common",    10,   s => n(s.wins),        { gold: 800 }),
  A("win_50",          "Habitual Offender",     "🎖️", "Win 50 matches.",                                        "wins", "rare",      50,   s => n(s.wins),        { gold: 2500, chests: { silver: 1 } }),
  A("win_150",         "Menace to Spelling",    "👑", "Win 150 matches. The lobby sighs when you join.",         "wins", "epic",      150,  s => n(s.wins),        { gold: 8000, chests: { golden: 1, silver: 1 } }),
  A("win_500",         "Final Boss",            "💀", "Win 500 matches. You ARE the difficulty setting.",        "wins", "legendary", 500,  s => n(s.wins),        { gold: 30000, chests: { ultra: 1 }, items: ["bd_goat"] }),
  A("perfect_game",    "Not a Scratch",         "🛡️", "Win a match without spelling a single word wrong.",      "wins", "rare",      1,    s => n(s.perfect),     { gold: 1200, items: ["ti_speller"] }),
  A("perfect_10",      "Flawless Record",       "✨", "Win 10 matches without a single miss.",                   "wins", "epic",      10,   s => n(s.perfect),     { gold: 5000, chests: { golden: 1 } }),
  A("comeback",        "Down to One Heart",     "💗", "Win a match after being reduced to your last heart.",     "wins", "rare",      1,    s => n(s.comebacks),   { gold: 1500 }),
  A("comeback_10",     "Cardiac Specialist",    "🫀", "Do it 10 times. See a doctor.",                           "wins", "epic",      10,   s => n(s.comebacks),   { gold: 6000, items: ["ti_unbothered"] }),

  /* ---------------- daily play ---------------- */
  A("daily_first",     "Morning Person",        "🌅", "Complete your first Daily Challenge.",                    "daily", "common",   1,    s => n(s.dailyTotal),  { gold: 250 }),
  A("daily_10",        "Creature of Habit",     "📅", "Complete 10 Daily Challenges.",                           "daily", "common",   10,   s => n(s.dailyTotal),  { gold: 1000 }),
  A("daily_50",        "The Regular",           "☕", "Complete 50 Daily Challenges.",                           "daily", "rare",     50,   s => n(s.dailyTotal),  { gold: 4000, items: ["ti_regular"] }),
  A("daily_200",       "Part of the Furniture", "🪑", "Complete 200 Daily Challenges.",                          "daily", "legendary",200,  s => n(s.dailyTotal),  { gold: 20000, chests: { ultra: 1, golden: 1 } }),
  A("daily_perfect",   "Seven for Seven",       "💯", "Get every word in a Daily Challenge right.",              "daily", "rare",     1,    s => n(s.dailyPerfects), { gold: 1500 }),
  A("daily_perfect_10","Perfectionist",         "🔷", "Ace 10 Daily Challenges.",                                "daily", "epic",     10,   s => n(s.dailyPerfects), { gold: 6000, chests: { golden: 1 } }),

  /* ---------------- WORD RUSH ----------------
     The honeycomb used to leave no mark on a profile at all: every counter the
     list read was written by the bomb match, so four hundred Word Rush games
     completed nothing. These read the slate the server kept during the match
     (see foldRushFeats), and they are deliberately a LADDER rather than a
     handful of one-offs — a mode with three achievements in it is a mode you
     finish, and this one is meant to be a place you live. */
  A("rush_first",      "First Comb",            "🍯", "Play your first Word Rush.",                              "rush", "common",    1,      s => n(s.rushGames),      { gold: 400 }),
  A("rush_25",         "Regular Forager",       "🐝", "Play 25 Word Rush matches.",                              "rush", "common",    25,     s => n(s.rushGames),      { gold: 1400 }),
  A("rush_100",        "Hive Mind",             "🧠", "Play 100 Word Rush matches.",                             "rush", "rare",      100,    s => n(s.rushGames),      { gold: 4500, chests: { silver: 1 } }),
  A("rush_500",        "Comb Dweller",          "🏘️", "Play 500 Word Rush matches. You live here now.",         "rush", "legendary", 500,    s => n(s.rushGames),      { gold: 24000, chests: { ultra: 1 } }),
  A("rush_win_1",      "Out-Found Them",        "🥇", "Win a Word Rush against at least one human.",             "rush", "common",    1,      s => n(s.rushWins),       { gold: 700 }),
  A("rush_win_25",     "Board Bully",           "🐻", "Win 25 Word Rush matches.",                               "rush", "rare",      25,     s => n(s.rushWins),       { gold: 3200, chests: { silver: 1 } }),
  A("rush_win_100",    "Nobody Else Saw It",    "👁️", "Win 100 Word Rush matches.",                             "rush", "epic",      100,    s => n(s.rushWins),       { gold: 11000, chests: { golden: 1 } }),
  A("rush_win_400",    "Apiarist",              "🧑‍🌾", "Win 400 Word Rush matches.",                            "rush", "legendary", 400,    s => n(s.rushWins),       { gold: 40000, chests: { ultra: 1 } }),
  A("rush_words_500",  "Five Hundred Finds",    "🔎", "Find 500 words in Word Rush.",                            "rush", "common",    500,    s => n(s.rushWords),      { gold: 900 }),
  A("rush_words_5k",   "Five Thousand Finds",   "🗂️", "Find 5,000 words in Word Rush.",                         "rush", "rare",      5000,   s => n(s.rushWords),      { gold: 4500 }),
  A("rush_words_25k",  "Combing the Combs",     "🪮", "Find 25,000 words in Word Rush.",                         "rush", "epic",      25000,  s => n(s.rushWords),      { gold: 15000, chests: { golden: 1 } }),
  A("rush_words_100k", "Six Letters, Forever",  "♾️", "Find 100,000 words in Word Rush. Nobody asked you to.",  "rush", "legendary", 100000, s => n(s.rushWords),      { gold: 48000, chests: { ultra: 1 } }),
  A("rush_pangram_1",  "All Seven",             "🐝", "Find a pangram — every letter on the board, one word.",   "rush", "rare",      1,      s => n(s.rushPangrams),   { gold: 1600 }),
  A("rush_pangram_25", "Pangram Hunter",        "🎯", "Find 25 pangrams.",                                       "rush", "epic",      25,     s => n(s.rushPangrams),   { gold: 7500, chests: { golden: 1 } }),
  A("rush_pangram_250","The Whole Alphabet",    "🔠", "Find 250 pangrams. Every letter, two hundred and fifty times.", "rush", "legendary", 250, s => n(s.rushPangrams), { gold: 30000, chests: { ultra: 1 }, items: ["fu_void"] }),
  A("rush_round_250",  "Wicked Round",          "😈", "Score 250 in a single Word Rush round.",                  "rush", "rare",      250,    s => n(s.rushBestRound),  { gold: 2000 }),
  A("rush_round_500",  "Genius Round",          "🧪", "Score 500 in a single round.",                            "rush", "epic",      500,    s => n(s.rushBestRound),  { gold: 8000 }),
  A("rush_round_900",  "Perfect Storm",         "🌪️", "Score 900 in a single round. On one board. In sixty seconds.", "rush", "legendary", 900, s => n(s.rushBestRound), { gold: 30000, chests: { ultra: 1 } }),
  A("rush_chain_12",   "Twelve Without a Miss", "🧵", "String 12 finds together without a rejection.",           "rush", "common",    12,     s => n(s.rushBestChain),  { gold: 900 }),
  A("rush_chain_30",   "Unbroken",              "⛓️", "String 30 finds together without a rejection.",           "rush", "epic",      30,     s => n(s.rushBestChain),  { gold: 9000 }),
  A("rush_clean_50",   "Nothing Rejected",      "🧼", "Finish 50 rounds of five finds or more, nothing rejected.","rush", "rare",      50,     s => n(s.rushCleanRounds),{ gold: 3500 }),
  A("rush_clean_300",  "Immaculate",            "🕊️", "Do it 300 times. Not one wrong guess in any of them.",   "rush", "legendary", 300,    s => n(s.rushCleanRounds),{ gold: 26000, chests: { golden: 2 } }),
  A("rush_long_9",     "Nine on the Comb",      "📐", "Find a 9-letter word in the honeycomb.",                  "rush", "rare",      9,      s => n(s.rushLongestWord),{ gold: 2000 }),
  A("rush_long_11",    "Eleven on the Comb",    "🪜", "Find an 11-letter word in the honeycomb.",                "rush", "legendary", 11,     s => n(s.rushLongestWord),{ gold: 16000 }),
  A("rush_big_1000",   "Bigger Is Better",      "🐘", "Find 1,000 words of seven letters or more.",              "rush", "epic",      1000,   s => n(s.rushLongWords),  { gold: 13000 }),

  /* ---------------- THE GAUNTLET ----------------
     Depth is the entire mode, so depth is the entire ladder — and it goes on
     past the point the chest ladder stops paying, because the argument for a
     long-tail achievement is that somebody has to be the person who did it.
     The rest are about the SHAPE of a run: banked or wiped, how far it was
     pushed, and how deep it went with nothing wrong in it — which is the only
     version of "deep" that is genuinely hard. */
  A("gaunt_first",     "Down the Hole",         "🕳️", "Finish your first Gauntlet run.",                        "gauntlet", "common",    1,     s => n(s.gauntletRuns),      { gold: 400 }),
  A("gaunt_depth_10",  "Ten Deep",              "🔟", "Reach depth 10 in a single run.",                         "gauntlet", "common",    10,    s => n(s.gauntletBestDepth), { gold: 1200 }),
  A("gaunt_depth_20",  "Dictionary Diver",      "🌊", "Reach depth 20 in a single run.",                         "gauntlet", "rare",      20,    s => n(s.gauntletBestDepth), { gold: 3500, chests: { silver: 1 } }),
  A("gaunt_depth_30",  "Gauntlet Ghost",        "👻", "Reach depth 30 in a single run.",                         "gauntlet", "epic",      30,    s => n(s.gauntletBestDepth), { gold: 11000, chests: { golden: 1 } }),
  A("gaunt_depth_41",  "Unspellable",           "👑", "Reach depth 41 — the last rank the mode has a name for.", "gauntlet", "legendary", 41,    s => n(s.gauntletBestDepth), { gold: 32000, chests: { ultra: 1 }, items: ["bo_eclipse"] }),
  A("gaunt_depth_60",  "Bottom of the Well",    "🪨", "Reach depth 60. There is no rank for this. There is this.", "gauntlet", "legendary", 60,  s => n(s.gauntletBestDepth), { gold: 60000, chests: { ultra: 2 } }),
  A("gaunt_runs_50",   "Back Down Again",       "🔁", "Finish 50 Gauntlet runs.",                                "gauntlet", "rare",      50,    s => n(s.gauntletRuns),      { gold: 3000 }),
  A("gaunt_runs_300",  "The Descent Is the Point","🧗", "Finish 300 Gauntlet runs.",                            "gauntlet", "legendary", 300,   s => n(s.gauntletRuns),      { gold: 26000, chests: { ultra: 1 } }),
  A("gaunt_total_500", "Five Hundred Floors",   "🏗️", "Cover 500 floors of depth across every run you have made.", "gauntlet", "rare",   500,   s => n(s.gauntletTotalDepth),{ gold: 4000 }),
  A("gaunt_total_5000","Five Thousand Floors",  "🗼", "Cover 5,000 floors of depth in total.",                   "gauntlet", "epic",      5000,  s => n(s.gauntletTotalDepth),{ gold: 16000, chests: { golden: 1 } }),
  A("gaunt_total_25000","Straight Through",     "🌏", "Cover 25,000 floors of depth in total.",                  "gauntlet", "legendary", 25000, s => n(s.gauntletTotalDepth),{ gold: 50000, chests: { ultra: 1 } }),
  A("gaunt_bank_1",    "Walked Away Rich",      "🏦", "Bank a Gauntlet pot instead of pushing it.",              "gauntlet", "common",    1,     s => n(s.gauntletBanks),     { gold: 600 }),
  A("gaunt_bank_100",  "Sensible, Repeatedly",  "🧾", "Finish 100 runs with something safely banked.",           "gauntlet", "rare",      100,   s => n(s.gauntletBanks),     { gold: 5000 }),
  A("gaunt_pot_2000",  "Two Thousand Down",     "💰", "Bank a pot worth 2,000.",                                 "gauntlet", "rare",      2000,  s => n(s.gauntletBestPot),   { gold: 2500 }),
  A("gaunt_pot_6000",  "Heavy Pockets",         "🧳", "Bank a pot worth 6,000.",                                 "gauntlet", "epic",      6000,  s => n(s.gauntletBestPot),   { gold: 9000 }),
  A("gaunt_pot_15000", "Cleaned It Out",        "🪙", "Bank a pot worth 15,000.",                                "gauntlet", "legendary", 15000, s => n(s.gauntletBestPot),   { gold: 34000, chests: { ultra: 1 } }),
  A("gaunt_push_10",   "Nerve",                 "🎢", "Push past the bank prompt 10 floors in a row in one run.", "gauntlet", "epic",     10,    s => n(s.gauntletBestPush),  { gold: 9000 }),
  A("gaunt_push_500",  "Never Satisfied",       "🔥", "Push past the bank prompt 500 times across every run.",   "gauntlet", "legendary", 500,   s => n(s.gauntletPushed),    { gold: 22000 }),
  A("gaunt_clean_15",  "Not One Wrong",         "🧊", "Reach depth 15 in a run with no wrong answer in it.",     "gauntlet", "rare",      15,    s => n(s.gauntletCleanDepth),{ gold: 3500 }),
  A("gaunt_clean_30",  "Flawless Descent",      "💠", "Reach depth 30 without a single wrong answer.",           "gauntlet", "legendary", 30,    s => n(s.gauntletCleanDepth),{ gold: 30000, chests: { ultra: 1 } }),
  A("gaunt_chain_40",  "Forty Straight, Below", "🪢", "Answer 40 in a row correctly inside one Gauntlet run.",   "gauntlet", "epic",      40,    s => n(s.gauntletBestChain), { gold: 10000 }),
  A("gaunt_correct_5k","Words From the Deep",   "📜", "Spell 5,000 words correctly in the Gauntlet.",            "gauntlet", "epic",      5000,  s => n(s.gauntletCorrect),   { gold: 14000 }),
  A("gaunt_wipe_50",   "It Was Worth a Try",    "💣", "Lose 50 pots to a wipe. The pot is not the point.",       "gauntlet", "rare",      50,    s => n(s.gauntletWipes),     { gold: 3000 }, { hidden: true }),

  /* ---------------- streaks ---------------- */
  A("streak_3",        "Three-Peat",            "🔥", "Keep a 3-day Daily streak alive.",                        "streaks", "common",  3,   s => n(s.dailyBestStreak), { gold: 500 }),
  A("streak_7",        "One Whole Week",        "🗓️", "Keep a 7-day Daily streak alive.",                       "streaks", "rare",    7,   s => n(s.dailyBestStreak), { gold: 2000, chests: { silver: 1 } }),
  A("streak_30",       "Streakburn",            "🌋", "Keep a 30-day Daily streak alive.",                       "streaks", "epic",    30,  s => n(s.dailyBestStreak), { gold: 9000, items: ["fu_ember", "bd_flame"] }),
  A("streak_100",      "Unmissable",            "☄️", "Keep a 100-day Daily streak alive. Touch grass. Then don't.", "streaks", "legendary", 100, s => n(s.dailyBestStreak), { gold: 40000, chests: { ultra: 1 }, items: ["tr_cinder", "en_ignite"] }),
  A("spell_streak_10", "Ten in a Row",          "🎯", "Spell 10 words correctly in a row without a miss.",       "streaks", "common",  10,  s => n(s.bestStreak),  { gold: 600 }),
  A("spell_streak_25", "Twenty-Five Straight",  "🎳", "Spell 25 words correctly in a row.",                      "streaks", "rare",    25,  s => n(s.bestStreak),  { gold: 2500 }),
  A("spell_streak_50", "Machine Mode",          "🤖", "Spell 50 words correctly in a row. Are you okay?",        "streaks", "legendary", 50, s => n(s.bestStreak), { gold: 15000, chests: { golden: 2 } }),

  /* ---------------- spelling volume + accuracy ---------------- */
  A("correct_100",     "Century",               "💯", "Spell 100 words correctly.",                              "spelling", "common",  100,  s => n(s.correct), { gold: 500 }),
  A("correct_1000",    "Four Digits",           "📖", "Spell 1,000 words correctly.",                            "spelling", "rare",    1000, s => n(s.correct), { gold: 3000, chests: { silver: 1 } }),
  A("correct_10000",   "Walking Dictionary",    "📚", "Spell 10,000 words correctly.",                           "spelling", "legendary", 10000, s => n(s.correct), { gold: 25000, chests: { ultra: 1 }, items: ["bd_quill"] }),
  A("acc_80",          "Mostly Right",          "✅", "Reach 80% lifetime spelling accuracy over 50+ games.",    "spelling", "rare",    80,   s => (n(s.games) >= 50 ? Math.floor(n(s.accuracyPct)) : 0), { gold: 2000 }),
  A("acc_90",          "Suspiciously Accurate", "🔍", "Reach 90% lifetime spelling accuracy over 50+ games.",    "spelling", "epic",    90,   s => (n(s.games) >= 50 ? Math.floor(n(s.accuracyPct)) : 0), { gold: 7000, items: ["ti_speller"] }),
  A("acc_95",          "Please Stop",           "🛑", "Reach 95% lifetime spelling accuracy over 50+ games.",    "spelling", "legendary", 95, s => (n(s.games) >= 50 ? Math.floor(n(s.accuracyPct)) : 0), { gold: 20000, items: ["tr_ribbon", "bo_inkblot"] }),

  /* ---------------- hard words ---------------- */
  A("hard_10",         "Obscurity Enjoyer",     "🧐", "Correctly spell 10 obscure words.",                       "words", "common",   10,   s => n(s.hardWords), { gold: 600 }),
  A("hard_100",        "Word Nerd",             "🤓", "Correctly spell 100 obscure words.",                      "words", "rare",     100,  s => n(s.hardWords), { gold: 3000, items: ["fu_ink"] }),
  A("hard_500",        "Lexicon Goblin",        "👺", "Correctly spell 500 obscure words.",                      "words", "legendary",500,  s => n(s.hardWords), { gold: 18000, chests: { golden: 1 }, items: ["vi_bookfall"] }),
  A("boss_1",          "Boss Slain",            "👑", "Spell a Boss Word correctly.",                            "words", "rare",     1,    s => n(s.bossWords), { gold: 1000 }),
  A("boss_25",         "Boss Rush",             "⚔️", "Slay 25 Boss Words.",                                     "words", "epic",     25,   s => n(s.bossWords), { gold: 7000, chests: { golden: 1 } }),
  A("long_word_14",    "Fourteen Letters",      "📏", "Correctly spell a word 14 letters or longer.",            "words", "rare",     14,   s => n(s.longestWord), { gold: 1500 }),
  A("long_word_18",    "Absolute Unit",         "🦣", "Correctly spell a word 18 letters or longer.",            "words", "epic",     18,   s => n(s.longestWord), { gold: 5000 }),

  /* ---------------- speed ---------------- */
  A("fast_1",          "Quickdraw",             "⚡", "Answer a word in under 1.5 seconds.",                     "speed", "common",   1,    s => n(s.fastAnswers), { gold: 400 }),
  A("fast_100",        "Twitch Speller",        "🏃", "Do it 100 times.",                                        "speed", "rare",     100,  s => n(s.fastAnswers), { gold: 3000, items: ["bd_bolt"] }),
  A("fast_1000",       "Faster Than the Word",  "💨", "Do it 1,000 times. The bomb has given up.",               "speed", "legendary",1000, s => n(s.fastAnswers), { gold: 20000, items: ["an_arcade"] }),
  A("wpm_60",          "Sixty Words a Minute",  "⌨️", "Hit 60 WPM in a match.",                                  "speed", "rare",     60,   s => n(s.bestWpm),     { gold: 2000 }),
  A("wpm_90",          "Ninety WPM",            "🎹", "Hit 90 WPM in a match.",                                  "speed", "epic",     90,   s => n(s.bestWpm),     { gold: 6000 }),
  A("wpm_120",         "Keyboard Is Smoking",   "🔥", "Hit 120 WPM in a match.",                                 "speed", "legendary",120,  s => n(s.bestWpm),     { gold: 18000, items: ["tr_starfall"] }),

  /* ---------------- bomb work ---------------- */
  A("pass_100",        "Hot Potato",            "💣", "Pass the bomb 100 times.",                                "bomb", "common",   100,  s => n(s.passes), { gold: 500 }),
  A("pass_1000",       "Professional Passer",   "🤾", "Pass the bomb 1,000 times.",                              "bomb", "rare",     1000, s => n(s.passes), { gold: 3500, chests: { silver: 1 } }),
  A("pass_10000",      "Never Held It Long",    "🌀", "Pass the bomb 10,000 times.",                             "bomb", "legendary",10000,s => n(s.passes), { gold: 25000, items: ["fu_matrix"] }),
  A("survive_100",     "Still Standing",        "🧍", "Survive to the end of 100 matches.",                      "bomb", "rare",     100,  s => n(s.survivals), { gold: 3000 }),
  A("boom_100",        "Frequent Flyer",        "💥", "Get blown up 100 times. Somebody has to.",                "bomb", "rare",     100,  s => n(s.eliminations), { gold: 2000, items: ["bo_confetti"] }, { hidden: true }),
  A("boom_500",        "Made of Glass",         "🪟", "Get blown up 500 times. Genuinely impressive.",           "bomb", "epic",     500,  s => n(s.eliminations), { gold: 8000, items: ["ti_glass", "bd_skull"] }, { hidden: true }),

  /* ---------------- clutch ---------------- */
  A("clutch_1",        "Half a Second",         "😰", "Pass the bomb with under 1 second on the fuse.",          "clutch", "common",  1,    s => n(s.clutch), { gold: 500 }),
  A("clutch_50",       "Adrenaline Junkie",     "🎢", "Do it 50 times. On purpose, apparently.",                 "clutch", "rare",    50,   s => n(s.clutch), { gold: 3000 }),
  A("clutch_250",      "Lives on the Edge",     "🪂", "Do it 250 times.",                                        "clutch", "epic",    250,  s => n(s.clutch), { gold: 9000, items: ["bo_wildfire"] }),

  /* ---------------- multiplayer ---------------- */
  A("multi_first",     "Beat a Real Person",    "🎮", "Win a match against at least one human.",                 "multi", "common",   1,    s => n(s.multiWins), { gold: 500 }),
  A("multi_25",        "Party Crasher",         "🎉", "Win 25 multiplayer matches.",                             "multi", "rare",     25,   s => n(s.multiWins), { gold: 3000, chests: { silver: 1 } }),
  A("multi_100",       "Lobby Landlord",        "🏠", "Win 100 multiplayer matches.",                            "multi", "epic",     100,  s => n(s.multiWins), { gold: 10000, chests: { golden: 1 }, items: ["en_slide"] }),
  A("multi_big",       "Table for Six",         "🍽️", "Win a match with 6 or more players in it.",              "multi", "epic",     1,    s => n(s.bigLobbyWins), { gold: 4000 }),

  /* ---------------- bots ---------------- */
  A("bot_easy",        "Derp Defeated",         "🤪", "Beat the Derp Bot.",                                      "bots", "common",   1,    s => n(s.botEasy), { gold: 200 }),
  A("bot_medium",      "Nerd Neutralised",      "🤓", "Beat the Nerd Bot.",                                      "bots", "common",   1,    s => n(s.botMedium), { gold: 400 }),
  A("bot_hard",        "Chad Bot Down",         "🦾", "Beat the Chad Bot. Nobody thought you would.",            "bots", "epic",     1,    s => n(s.botHard), { gold: 3000, items: ["ti_chadslayer"] }),
  A("bot_hard_10",     "Chad Dynasty",          "💚", "Beat the Chad Bot 10 times.",                             "bots", "legendary",10,   s => n(s.botHard), { gold: 15000, chests: { ultra: 1 }, items: ["vi_dynasty", "an_robot"] }),
  A("bot_hard_50",     "Bot Rights Violation",  "⚖️", "Beat the Chad Bot 50 times. It has filed a complaint.",   "bots", "legendary",50,   s => n(s.botHard), { gold: 45000, chests: { ultra: 2 }, items: ["en_boot", "tr_data"] }),

  /* ---------------- chests ---------------- */
  A("chest_1",         "First Crate",           "📦", "Open your first chest.",                                  "chests", "common",  1,    s => n(s.chestsOpened), { gold: 200 }),
  A("chest_50",        "Chest Goblin",          "🎁", "Open 50 chests.",                                         "chests", "rare",    50,   s => n(s.chestsOpened), { gold: 2500, items: ["ti_hoarder"] }),
  A("chest_500",       "Loot Gremlin",          "🪙", "Open 500 chests.",                                        "chests", "legendary",500,  s => n(s.chestsOpened), { gold: 20000, chests: { ultra: 1 } }),
  A("chest_ultra",     "Ultra Opened",          "🌀", "Open an Ultra Chest.",                                    "chests", "rare",    1,    s => n(s.ultraOpened), { gold: 1500 }),
  A("chest_ultra_25",  "Ultra Enjoyer",         "🌌", "Open 25 Ultra Chests.",                                   "chests", "legendary",25,   s => n(s.ultraOpened), { gold: 22000, items: ["bo_overclock"] }),
  A("chest_hoard",     "Sitting On It",         "🐉", "Hold 20 unopened chests at once. Just… holding them.",    "chests", "rare",    20,   s => n(s.chestsHeld), { gold: 2000 }, { hidden: true }),

  /* ---------------- collecting ---------------- */
  A("collect_10",      "Starting a Collection", "🗃️", "Own 10 cosmetics.",                                      "collection", "common", 10,  s => n(s.cosmetics), { gold: 500 }),
  A("collect_40",      "Serious Collector",     "🖼️", "Own 40 cosmetics.",                                      "collection", "rare",   40,  s => n(s.cosmetics), { gold: 3000 }),
  A("collect_80",      "Museum Curator",        "🏛️", "Own 80 cosmetics.",                                      "collection", "epic",   80,  s => n(s.cosmetics), { gold: 10000, chests: { golden: 1 } }),
  A("collect_half",    "Halfway There",         "🎚️", "Reach 50% collection completion.",                       "collection", "epic",   50,  s => Math.floor(n(s.collectionPct)), { gold: 8000 }),
  A("collect_all",     "Completionist",         "💎", "Reach 100% collection completion.",                       "collection", "legendary", 100, s => Math.floor(n(s.collectionPct)), { gold: 50000, chests: { ultra: 2 }, items: ["bd_goat"] }),
  A("set_complete",    "Matching Outfit",       "🧥", "Complete any themed cosmetic set.",                       "collection", "rare",   1,   s => n(s.setsComplete), { gold: 2500 }),
  A("set_three",       "Wardrobe",              "👔", "Complete three themed sets.",                             "collection", "epic",   3,   s => n(s.setsComplete), { gold: 9000 }),

  /* ---------------- gold ---------------- */
  A("gold_10k",        "Five Figures",          "🪙", "Earn 10,000 gold in total.",                              "gold", "common",   10000,  s => n(s.goldEarned), { gold: 750 }),
  A("gold_100k",       "Six Figures",           "💰", "Earn 100,000 gold in total.",                             "gold", "rare",     100000, s => n(s.goldEarned), { gold: 5000 }),
  A("gold_1m",         "Spelling Millionaire",  "🏦", "Earn 1,000,000 gold in total.",                           "gold", "legendary",1000000,s => n(s.goldEarned), { gold: 50000, chests: { ultra: 1 } }),

  /* ---------------- leaderboard ---------------- */
  A("board_enter",     "On the Board",          "📊", "Place on a daily leaderboard for the first time.",        "ladder", "common",  1,    s => n(s.dailyPlacements), { gold: 500 }),
  A("board_top10_d",   "Daily Top Ten",         "🔟", "Finish a day in the top 10.",                             "ladder", "rare",    1,    s => n(s.dailyTop10),  { gold: 2000 }),
  A("board_podium_d",  "Daily Podium",          "🥉", "Finish a day in the top 3.",                              "ladder", "epic",    1,    s => n(s.dailyPodiums), { gold: 4000 }),
  A("board_podium_d10","Podium Regular",        "🎽", "Finish in a day's top 3 ten times.",                      "ladder", "legendary",10,  s => n(s.dailyPodiums), { gold: 18000, chests: { golden: 1 } }),
  A("board_win_d",     "King of the Day",       "👑", "Finish #1 on a daily leaderboard.",                       "ladder", "epic",    1,    s => n(s.dailyWins),   { gold: 6000 }),
  A("board_win_d10",   "Ten Crowns",            "🫅", "Finish #1 on ten daily leaderboards.",                    "ladder", "legendary",10,  s => n(s.dailyWins),   { gold: 30000, chests: { ultra: 1 } }),
  A("board_top10_w",   "Weekly Top Ten",        "🗓️", "Finish a week in the top 10.",                           "ladder", "epic",    1,    s => n(s.weeklyTop10), { gold: 5000 }),
  A("board_podium_w",  "Weekly Podium",         "🥈", "Finish a week in the top 3.",                             "ladder", "legendary",1,   s => n(s.weeklyPodiums), { gold: 12000 }),
  A("board_win_w",     "Champion of the Week",  "🏆", "Finish #1 on a weekly leaderboard.",                      "ladder", "legendary",1,   s => n(s.weeklyWins),  { gold: 25000, items: ["vi_laurels"] }),
  A("board_alltime_10","Top Ten of All Time",   "🌍", "Reach the all-time top 10.",                              "ladder", "legendary",1,   s => (n(s.bestAlltimeRank) > 0 && n(s.bestAlltimeRank) <= 10 ? 1 : 0), { gold: 15000, chests: { golden: 1 } }),
  A("board_alltime_3", "All-Time Podium",       "🗿", "Reach the all-time top 3. Very few people ever will.",    "ladder", "legendary",1,   s => (n(s.bestAlltimeRank) > 0 && n(s.bestAlltimeRank) <= 3 ? 1 : 0), { gold: 40000, chests: { ultra: 1 }, items: ["bd_crown", "ti_bronzed"] }),
  A("board_alltime_1", "Number One Alive",      "☝️", "Reach #1 on the all-time leaderboard.",                   "ladder", "legendary",1,   s => (n(s.bestAlltimeRank) === 1 ? 1 : 0), { gold: 75000, chests: { ultra: 3 }, items: ["ti_champion", "fu_gold"] }),

  /* ---------------- prestige / long haul ---------------- */
  A("games_100",       "Hundred Matches",       "💯", "Play 100 matches.",                                       "prestige", "common", 100,  s => n(s.games), { gold: 1000 }),
  A("games_1000",      "Thousand Matches",      "🎰", "Play 1,000 matches.",                                     "prestige", "epic",   1000, s => n(s.games), { gold: 15000, chests: { golden: 2 } }),
  A("veteran_year",    "One Year In",           "🎂", "Have a SpellBomb profile for a full year.",               "prestige", "legendary", 365, s => n(s.accountAgeDays), { gold: 30000, chests: { ultra: 1 }, items: ["ti_frostfair"] }),
  A("lp_1000",         "Thousand Points",       "⭐", "Earn 1,000 lifetime Leader Points.",                      "prestige", "rare",   1000, s => n(s.lp), { gold: 4000 }),
  A("lp_10000",        "Ten Thousand Points",   "🌟", "Earn 10,000 lifetime Leader Points.",                     "prestige", "legendary", 10000, s => n(s.lp), { gold: 35000, items: ["en_descend"] }),

  /* ---------------- secret ---------------- */
  A("night_owl",       "Nocturnal",             "🦉", "Play 20 matches between midnight and 4 AM.",              "secret", "secret",  20,   s => n(s.nightGames), { gold: 3000, items: ["bd_moon"] }, { hidden: true }),
  A("dawn_patrol",     "Dawn Patrol",           "🌄", "Play 20 matches between 5 AM and 7 AM.",                  "secret", "secret",  20,   s => n(s.dawnGames),  { gold: 3000, items: ["fu_frost"] }, { hidden: true }),
  A("midnight_oil",    "Midnight Oil",          "🕯️", "Win a match after 2 AM. Nothing good happens after 2 AM.","secret", "secret", 1,    s => n(s.lateWins),   { gold: 2500, items: ["ti_nocturnal", "vi_meteor"] }, { hidden: true }),
  A("bubblegum",       "Dangerously Pink",      "🍬", "Get blown up on a word containing 'candy', 'sweet' or 'sugar'.", "secret", "secret", 1, s => n(s.sweetDeaths), { gold: 1000, items: ["fu_bubblegum"] }, { hidden: true }),
  A("self_aware",      "Spell 'SpellBomb'",     "🪞", "Correctly spell a word that starts with 'spell'.",        "secret", "secret",  1,    s => n(s.spellWords), { gold: 1200 }, { hidden: true }),
  A("the_regular_one", "Same Time Tomorrow",    "🔁", "Play on 7 consecutive calendar days.",                    "secret", "secret",  7,    s => n(s.dailyBestStreak), { gold: 2000, items: ["en_fade"] }, { hidden: true }),
  A("unlucky",         "Statistically Unlikely","🎲", "Open 10 chests in a row without a new cosmetic.",         "secret", "secret",  10,   s => n(s.dryStreak), { gold: 5000, items: ["an_grave"] }, { hidden: true }),

  /* ---------------- the long tail ----------------
     These sit ABOVE the existing ceilings on purpose: every one of them is a
     number a committed player passes eventually and a casual one never sees,
     which is what makes the prize attached to it mean something. Each reads a
     stat that already exists, so nothing new has to be tracked to award them.
     They are the achievement half of the chest/achievement prize split — the
     other half is rolled from chests and is never named here. */
  A("apex_wpm_150",    "Apex Typist",           "🔱", "Hit 150 WPM in a match. Hands like a sewing machine.",    "speed",    "legendary", 150,   s => n(s.bestWpm),      { gold: 25000, chests: { ultra: 1 }, items: ["ti_apex", "bd_apex"] }),
  A("apex_acc_98",     "Surgical",              "🩺", "Hold 98% lifetime spelling accuracy.",                    "spelling", "legendary", 98,    s => n(s.accuracyPct),  { gold: 20000, chests: { golden: 1 } }),
  A("perfect_50",      "Untouchable",           "💠", "Win 50 matches without a single wrong word.",             "wins",     "legendary", 50,    s => n(s.perfect),      { gold: 25000, chests: { ultra: 1 }, items: ["ti_flawless"] }),
  A("fast_5000",       "Metronome",             "⏱️", "Answer 5,000 words before the fuse gets interesting.",   "speed",    "epic",      5000,  s => n(s.fastAnswers),  { gold: 12000, items: ["ti_metronome", "bd_metronome"] }),
  A("hard_1000",       "Polyglot",              "🗣️", "Spell 1,000 hard words correctly.",                      "words",    "epic",      1000,  s => n(s.hardWords),    { gold: 12000, items: ["ti_polyglot"] }),
  A("correct_25000",   "Walking Lexicon",       "📚", "Spell 25,000 words correctly. You are a reference work.", "spelling", "legendary", 25000, s => n(s.correct),      { gold: 35000, chests: { ultra: 1 }, items: ["ti_lexicon", "bd_book"] }),
  A("clutch_1000",     "Iron Will",             "🧱", "Survive 1,000 clutch moments.",                           "clutch",   "legendary", 1000,  s => n(s.clutch),       { gold: 25000, items: ["ti_ironwill"] }),
  A("comeback_50",     "Comeback Kid",          "🔁", "Win 50 matches from your last heart.",                    "wins",     "legendary", 50,    s => n(s.comebacks),    { gold: 22000, items: ["ti_comeback"] }),
  A("dawn_50",         "Early Bird",            "🐦", "Play 50 games at dawn.",                                  "daily",    "rare",      50,    s => n(s.dawnGames),    { gold: 5000,  items: ["ti_earlybird"] }),
  A("survive_500",     "Last One Standing",     "🪖", "Survive 500 rounds without being blown up.",              "bomb",     "epic",      500,   s => n(s.survivals),    { gold: 9000,  items: ["ti_survivor"] }),
  A("night_100",       "Aurora",                "🌌", "Play 100 games late at night.",                           "daily",    "epic",      100,   s => n(s.nightGames),   { gold: 10000, chests: { silver: 1 } }),
  A("games_5000",      "Obsidian",              "⬛", "Play 5,000 matches. Pressed into glass by now.",          "prestige", "legendary", 5000,  s => n(s.games),        { gold: 40000, chests: { ultra: 1, golden: 1 } }),
  A("lp_50000",        "Marble Halls",          "🏛️", "Bank 50,000 Leader Points.",                             "prestige", "epic",      50000, s => n(s.lp),           { gold: 20000, chests: { silver: 1 } }),
  A("boom_1000",       "Butterfingers",         "🧈", "Get blown up 1,000 times. A thousand. One thousand.",     "secret",   "secret",    1000,  s => n(s.eliminations), { gold: 5000,  items: ["ti_butterfingers"] }, { hidden: true }),
  A("sweet_50",        "Banana Peel",           "🍌", "Lose 50 times with the word almost finished.",            "secret",   "secret",    50,    s => n(s.sweetDeaths),  { gold: 4000,  items: ["bd_banana"] }, { hidden: true }),

  /* ---------------- THE ALL-ROUNDERS ----------------
     Every achievement above this line can be finished by never leaving one
     screen. These cannot: each one is a MINIMUM across modes, so the bar only
     moves when your weakest mode moves. A player with four hundred bomb wins
     and no Gauntlet run is at zero on all of them, and the only way forward is
     the thing they have not been doing — which is the whole reason they exist.

     They also never stop: the min() is the ladder, so the same idea carries a
     common at 5 and a legendary at 250 without inventing a new stat. */
  A("all_three_5",     "Tried Everything",      "🎪", "Play 5 of each: Daily Challenges, Word Rush matches, and Gauntlet runs.", "prestige", "common", 5,
    s => Math.min(n(s.dailyTotal), n(s.rushGames), n(s.gauntletRuns)), { gold: 1500 }),
  A("all_three_50",    "House Regular",         "🏨", "Play 50 of each: Daily, Word Rush, and Gauntlet.",        "prestige", "rare",      50,    s => Math.min(n(s.dailyTotal), n(s.rushGames), n(s.gauntletRuns)), { gold: 8000, chests: { silver: 1 } }),
  A("all_three_250",   "Whole Building",        "🏛️", "Play 250 of each: Daily, Word Rush, and Gauntlet.",      "prestige", "legendary", 250,   s => Math.min(n(s.dailyTotal), n(s.rushGames), n(s.gauntletRuns)), { gold: 45000, chests: { ultra: 1, golden: 1 } }),
  A("two_crowns_10",   "Two Crowns",            "👑", "Win 10 bomb matches AND 10 Word Rush matches against real people.", "multi", "rare", 10,
    s => Math.min(n(s.multiWins), n(s.rushWins)), { gold: 5000 }),
  A("two_crowns_100",  "Both Rooms",            "🏆", "Win 100 of each against real people.",                    "multi",    "legendary", 100,   s => Math.min(n(s.multiWins), n(s.rushWins)), { gold: 38000, chests: { ultra: 1 } }),
  A("deep_and_clean",  "Deep and Spotless",     "🩻", "Reach depth 25 in the Gauntlet AND ace 25 Daily Challenges.", "gauntlet", "epic",  25,
    s => Math.min(n(s.gauntletBestDepth), n(s.dailyPerfects)), { gold: 14000, chests: { golden: 1 } }),
  A("no_weak_side",    "No Weak Side",          "⚖️", "Reach 90% accuracy, 90 WPM, and a 90-word correct streak — all at once.", "spelling", "legendary", 90,
    s => Math.min(Math.floor(n(s.accuracyPct)), n(s.bestWpm), n(s.bestStreak)), { gold: 42000, chests: { ultra: 1 } }),

  /* ---------------- THE LONG TAIL, EXTENDED ----------------
     Second and third rungs above the old ceilings. Every one of them reads a
     stat that already exists, and every one sits where the previous top of the
     ladder used to be the end of the road — which is the only thing that keeps
     a two-year-old profile with a full list still having something to chase.
     None of them grants a prize cosmetic: the prize half of the split is
     already spoken for, and a number this large is its own trophy. */
  A("win_1000",        "Nemesis",               "☠️", "Win 1,000 matches.",                                      "wins",       "legendary", 1000,   s => n(s.wins),            { gold: 60000, chests: { ultra: 2 } }),
  A("perfect_150",     "Never Once",            "🛡️", "Win 150 matches without a single wrong word.",           "wins",       "legendary", 150,    s => n(s.perfect),         { gold: 45000, chests: { ultra: 1 } }),
  A("comeback_150",    "Refuses to Die",        "🫀", "Win 150 matches from your last heart.",                    "wins",       "legendary", 150,    s => n(s.comebacks),       { gold: 40000, chests: { ultra: 1 } }),
  A("daily_500",       "Five Hundred Mornings", "🌇", "Complete 500 Daily Challenges.",                           "daily",      "legendary", 500,    s => n(s.dailyTotal),      { gold: 45000, chests: { ultra: 1, golden: 1 } }),
  A("daily_perfect_50","Seven for Seven, Fifty","🔷", "Ace 50 Daily Challenges.",                                 "daily",      "legendary", 50,     s => n(s.dailyPerfects),   { gold: 26000, chests: { golden: 2 } }),
  A("streak_365",      "A Whole Year, Unbroken","🎆", "Keep a 365-day Daily streak alive. Every single day.",     "streaks",    "legendary", 365,    s => n(s.dailyBestStreak), { gold: 90000, chests: { ultra: 3 } }),
  A("spell_streak_100","One Hundred Straight",  "🧿", "Spell 100 words correctly in a row.",                      "streaks",    "legendary", 100,    s => n(s.bestStreak),      { gold: 32000, chests: { ultra: 1 } }),
  A("correct_100000",  "The Whole Dictionary",  "📕", "Spell 100,000 words correctly.",                           "spelling",   "legendary", 100000, s => n(s.correct),         { gold: 80000, chests: { ultra: 2 } }),
  A("boss_100",        "Boss Hunter",           "⚔️", "Slay 100 Boss Words.",                                     "words",      "epic",      100,    s => n(s.bossWords),       { gold: 14000, chests: { golden: 1 } }),
  A("boss_500",        "Boss Extinction",       "🐉", "Slay 500 Boss Words.",                                     "words",      "legendary", 500,    s => n(s.bossWords),       { gold: 42000, chests: { ultra: 1 } }),
  A("hard_2500",       "Obscurity Specialist",  "🧿", "Spell 2,500 obscure words correctly.",                     "words",      "legendary", 2500,   s => n(s.hardWords),       { gold: 35000, chests: { ultra: 1 } }),
  A("long_word_22",    "Twenty-Two Letters",    "🦕", "Correctly spell a word 22 letters or longer.",             "words",      "legendary", 22,     s => n(s.longestWord),     { gold: 20000 }),
  A("fast_20000",      "Nothing to Read",       "💨", "Answer 20,000 words in under 1.5 seconds each.",           "speed",      "legendary", 20000,  s => n(s.fastAnswers),     { gold: 45000, chests: { ultra: 1 } }),
  A("pass_50000",      "Fifty Thousand Passes", "🌪️", "Pass the bomb 50,000 times.",                             "bomb",       "legendary", 50000,  s => n(s.passes),          { gold: 50000, chests: { ultra: 1 } }),
  A("survive_2000",    "Immovable",             "🗿", "Survive to the end of 2,000 matches.",                     "bomb",       "legendary", 2000,   s => n(s.survivals),       { gold: 38000, chests: { ultra: 1 } }),
  A("clutch_5000",     "Made of Fuse",          "🧨", "Survive 5,000 clutch moments.",                            "clutch",     "legendary", 5000,   s => n(s.clutch),          { gold: 46000, chests: { ultra: 1 } }),
  A("multi_500",       "Landlord of Everything","🏘️", "Win 500 multiplayer matches.",                           "multi",      "legendary", 500,    s => n(s.multiWins),       { gold: 44000, chests: { ultra: 1 } }),
  A("bot_hard_250",    "Chad Bot Retires",      "🦾", "Beat the Chad Bot 250 times.",                             "bots",       "legendary", 250,    s => n(s.botHard),         { gold: 55000, chests: { ultra: 2 } }),
  A("chest_2000",      "Vault Problem",         "🏦", "Open 2,000 chests.",                                       "chests",     "legendary", 2000,   s => n(s.chestsOpened),    { gold: 50000, chests: { ultra: 1 } }),
  A("chest_ultra_100", "Ultra Habit",           "🌌", "Open 100 Ultra Chests.",                                   "chests",     "legendary", 100,    s => n(s.ultraOpened),     { gold: 60000, chests: { ultra: 2 } }),
  A("chest_hoard_100", "Dragon Certified",      "🐲", "Hold 100 unopened chests at once.",                        "chests",     "epic",      100,    s => n(s.chestsHeld),      { gold: 12000 }, { hidden: true }),
  A("collect_150",     "Wing of the Museum",    "🖼️", "Own 150 cosmetics.",                                      "collection", "legendary", 150,    s => n(s.cosmetics),       { gold: 40000, chests: { ultra: 1 } }),
  A("set_ten",         "Ten Wardrobes",         "🧳", "Complete ten themed cosmetic sets.",                       "collection", "legendary", 10,     s => n(s.setsComplete),    { gold: 36000, chests: { ultra: 1 } }),
  A("gold_10m",        "Spelling Tycoon",       "🏰", "Earn 10,000,000 gold in total.",                           "gold",       "legendary", 10000000, s => n(s.goldEarned),    { gold: 120000, chests: { ultra: 3 } }),
  A("board_win_d50",   "Fifty Crowns",          "🫅", "Finish #1 on fifty daily leaderboards.",                    "ladder",     "legendary", 50,     s => n(s.dailyWins),       { gold: 70000, chests: { ultra: 2 } }),
  A("board_podium_w10","Weekly Fixture",        "🥈", "Finish a week in the top 3, ten times.",                    "ladder",     "legendary", 10,     s => n(s.weeklyPodiums),   { gold: 55000, chests: { ultra: 1 } }),
  A("board_win_w5",    "Five Weeks Owned",      "🏆", "Finish #1 on five weekly leaderboards.",                    "ladder",     "legendary", 5,      s => n(s.weeklyWins),      { gold: 65000, chests: { ultra: 2 } }),
  A("games_20000",     "Load-Bearing",          "🧱", "Play 20,000 matches.",                                     "prestige",   "legendary", 20000,  s => n(s.games),           { gold: 90000, chests: { ultra: 2 } }),
  A("lp_250000",       "Quarter Million",       "💫", "Bank 250,000 Leader Points.",                              "prestige",   "legendary", 250000, s => n(s.lp),              { gold: 70000, chests: { ultra: 2 } }),
  A("veteran_3y",      "Three Years In",        "🎂", "Have a SpellBomb profile for three full years.",           "prestige",   "legendary", 1095,   s => n(s.accountAgeDays),  { gold: 60000, chests: { ultra: 2 } }),
  A("night_500",       "Third Shift",           "🌃", "Play 500 games late at night.",                            "daily",      "legendary", 500,    s => n(s.nightGames),      { gold: 30000, chests: { golden: 1 } }, { hidden: true }),
  A("boom_5000",       "Statistically Certain", "🧈", "Get blown up 5,000 times.",                                "secret",     "secret",    5000,   s => n(s.eliminations),    { gold: 20000 }, { hidden: true })
];

const BY_ID = new Map(ACHIEVEMENTS.map(a => [a.id, a]));
const COUNT = ACHIEVEMENTS.length;

/* ---------------- evaluation ---------------- */

/** Current progress on one achievement, clamped to its goal. */
function progressOf(ach, stats) {
  const raw = Math.max(0, Math.floor(ach.value(stats || {}) || 0));
  return Math.min(raw, ach.goal);
}
function isComplete(ach, stats) { return progressOf(ach, stats) >= ach.goal; }

/* Every achievement whose bar is now full. The caller mints a ledger grant per
   id; the ledger — not this function — is what makes it one-time, so this can
   be re-run on every profile read without consequence. */
function completedIds(stats) {
  return ACHIEVEMENTS.filter(a => isComplete(a, stats)).map(a => a.id);
}

/* The client's view. `earned` is the set of ids already granted (from the
   ledger), which is what decides whether a hidden achievement reveals itself.

   A hidden achievement that is NOT yet complete is shown as a locked mystery
   row: the reward is still listed (so it is a real target, not a trap) but the
   name and description are masked. */
function publicList(stats, earnedIds = new Set(), grantsById = {}) {
  return ACHIEVEMENTS.map(a => {
    const progress = progressOf(a, stats);
    const done = progress >= a.goal;
    const earned = earnedIds.has ? earnedIds.has(a.id) : !!earnedIds[a.id];
    const mask = a.hidden && !done;
    const g = grantsById[a.id] || null;
    return {
      id: a.id,
      name: mask ? "???" : a.name,
      icon: mask ? "❔" : a.icon,
      desc: mask ? "A secret achievement. You'll know it when you do it." : a.desc,
      cat: a.cat, rarity: a.rarity, hidden: !!a.hidden, masked: mask,
      goal: a.goal, progress,
      pct: a.goal > 0 ? Math.min(100, Math.round(progress / a.goal * 100)) : 0,
      complete: done,
      earned,
      claimed: !!(g && g.status === "claimed"),
      completedAt: g ? (g.createdAt || 0) : 0,
      claimedAt: g ? (g.claimedAt || 0) : 0,
      reward: a.reward
    };
  });
}

/** Roll-up for the tab header and the profile page. */
function summary(stats, earnedIds = new Set()) {
  const list = publicList(stats, earnedIds);
  const done = list.filter(a => a.complete).length;
  return {
    total: COUNT, complete: done,
    pct: COUNT ? Math.round(done / COUNT * 100) : 0,
    // What to chase next: closest to done, still incomplete, not masked.
    nextUp: list.filter(a => !a.complete && !a.masked)
                .sort((a, b) => (b.pct - a.pct) || (a.goal - b.goal))
                .slice(0, 3)
  };
}

module.exports = { CATEGORIES, ACHIEVEMENTS, BY_ID, COUNT, progressOf, isComplete, completedIds, publicList, summary };
