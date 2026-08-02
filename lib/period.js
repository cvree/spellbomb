"use strict";
/* =====================================================================
   SPELLBOMB — COMPETITIVE TIME PERIODS (single source of truth)

   Every part of the game that needs to know "what day is it" or "which week
   are we in" asks THIS module. Before it existed the answer was computed in
   three places (the daily challenge, the weekly drop clock, and the client
   countdown) off a hardcoded UTC-8 offset, which meant the game silently ran
   an hour late for eight months of every year and no two clocks agreed at
   the boundary.

   THE ZONE IS REAL. Periods are anchored to America/Los_Angeles resolved
   through Intl, not to a fixed offset, so PST (UTC-8) and PDT (UTC-7) are
   handled automatically and forever — including the two ambiguous hours a
   year, which are resolved by a second pass over the offset.

   THE TWO PERIODS

     daily   settles at 00:00 America/Los_Angeles — the instant a new day
             starts on the west coast, whatever the current UTC offset is.
             id: "YYYY-MM-DD" — the local date the period covers.

     weekly  settles SUNDAY at 00:00 America/Los_Angeles — the SAME moment
             the daily period rolls over that day, by design: one clock,
             one instant, both periods turn over together every Sunday
             midnight. A week therefore runs Sunday 00:00 -> the following
             Sunday 00:00.
             id: "YYYY-Www" — the ISO week containing the period's opening
             Sunday. Consecutive periods always land in consecutive ISO weeks,
             so ids are unique, chronological, and sort lexicographically
             across year boundaries (…2026-W53, 2027-W02…).

   NOTHING HERE READS THE CLOCK IMPLICITLY. Every function takes an explicit
   `ts`, defaulting to Date.now() only at the outermost call, so tests can
   drive any instant — a DST transition, a Sunday at 07:59:59 — and get the
   same answer the server would.
   ===================================================================== */

const ZONE = "America/Los_Angeles";
const DAY_MS = 864e5;
const HOUR_MS = 36e5;

/* The weekly settlement moment, as a wall-clock rule. Data, not magic
   numbers scattered through the codebase — the tests assert against these
   constants and so does the UI copy. Deliberately IDENTICAL to DAILY_SETTLE's
   hour/minute: the weekly period is defined to turn over at the same instant
   the daily period does on a Sunday, so a player only ever has to remember
   one reset time. */
const WEEKLY_SETTLE = { weekday: 0, hour: 0, minute: 0 };  // 0 = Sunday
const DAILY_SETTLE = { hour: 0, minute: 0 };

const PERIOD_TYPES = ["daily", "weekly"];

/* ---------------- zone plumbing ---------------- */

const PARTS_FMT = new Intl.DateTimeFormat("en-US", {
  timeZone: ZONE, hour12: false,
  year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", weekday: "short"
});
const WEEKDAY_INDEX = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** Wall-clock parts in America/Los_Angeles for an instant. */
function zonedParts(ts = Date.now()) {
  const out = {};
  for (const p of PARTS_FMT.formatToParts(new Date(ts))) {
    if (p.type === "weekday") out.weekday = WEEKDAY_INDEX[p.value] ?? 0;
    else if (p.type !== "literal") out[p.type] = Number(p.value);
  }
  // Intl renders midnight as hour 24 in some ICU versions; normalise it.
  if (out.hour === 24) out.hour = 0;
  return out;
}

/** Milliseconds to ADD to UTC to reach LA wall clock at that instant (negative). */
function zoneOffsetMs(ts) {
  const p = zonedParts(ts);
  const asIfUTC = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asIfUTC - Math.floor(ts / 1000) * 1000;
}

/* Convert an LA wall-clock time to a real instant.

   Two passes: the first guesses the offset from the naive UTC reading, the
   second re-reads it at the corrected instant. That second pass is what makes
   the hour on either side of a DST switch land correctly instead of an hour
   out — a one-pass conversion is the classic bug here. The one settlement
   time this module uses (00:00, for both DAILY_SETTLE and WEEKLY_SETTLE)
   never falls inside the spring-forward gap (02:00–03:00), so no time
   declared here is unrepresentable. */
function fromZoned(year, month, day, hour = 0, minute = 0, second = 0) {
  const naive = Date.UTC(year, month - 1, day, hour, minute, second);
  const once = naive - zoneOffsetMs(naive);
  return naive - zoneOffsetMs(once);
}

const pad2 = n => String(n).padStart(2, "0");
/** "YYYY-MM-DD" for an instant, in LA local time. */
function dateKey(ts = Date.now()) {
  const p = zonedParts(ts);
  return p.year + "-" + pad2(p.month) + "-" + pad2(p.day);
}
function parseDateKey(key) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key || ""));
  return m ? { year: +m[1], month: +m[2], day: +m[3] } : null;
}

/* ---------------- ISO week helpers (used for the weekly id) ---------------- */

/* ISO-8601 week of a calendar date: weeks run Mon–Sun and belong to the year
   containing their Thursday. Computed on a UTC scaffold purely as calendar
   arithmetic — no zone involved, because the date has already been resolved
   to LA local by the caller. */
function isoWeekOf(year, month, day) {
  const d = new Date(Date.UTC(year, month - 1, day));
  const dow = (d.getUTCDay() + 6) % 7;                    // Mon=0 … Sun=6
  d.setUTCDate(d.getUTCDate() - dow + 3);                 // the Thursday decides the year
  const isoYear = d.getUTCFullYear();
  const firstThu = new Date(Date.UTC(isoYear, 0, 4));
  firstThu.setUTCDate(firstThu.getUTCDate() - ((firstThu.getUTCDay() + 6) % 7) + 3);
  const week = 1 + Math.round((d - firstThu) / (7 * DAY_MS));
  return { isoYear, week };
}
/** The Monday of a given ISO year+week, as {year, month, day}. */
function isoWeekMonday(isoYear, week) {
  const firstThu = new Date(Date.UTC(isoYear, 0, 4));
  firstThu.setUTCDate(firstThu.getUTCDate() - ((firstThu.getUTCDay() + 6) % 7));  // Monday of week 1
  firstThu.setUTCDate(firstThu.getUTCDate() + (week - 1) * 7);
  return { year: firstThu.getUTCFullYear(), month: firstThu.getUTCMonth() + 1, day: firstThu.getUTCDate() };
}

/* ---------------- period boundaries ---------------- */

/** The instant the daily period containing `ts` opened (LA midnight). */
function dailyStart(ts) {
  const p = zonedParts(ts);
  return fromZoned(p.year, p.month, p.day, DAILY_SETTLE.hour, DAILY_SETTLE.minute, 0);
}

/* The instant the weekly period containing `ts` opened: the most recent
   Sunday midnight LA. Walking back by whole days and re-resolving the
   settlement hour in the zone (rather than subtracting fixed milliseconds)
   is what keeps this exact across a DST switch, where a "week" is 167 or
   169 hours, not 168. */
function weeklyStart(ts) {
  const p = zonedParts(ts);
  const sundayThisWeek = fromZoned(p.year, p.month, p.day, WEEKLY_SETTLE.hour, WEEKLY_SETTLE.minute, 0);
  // How many days back to the opening Sunday. On a Sunday BEFORE the weekly
  // settlement hour, the period still belongs to the previous week, so step
  // back a full 7 days.
  let back = p.weekday;
  if (p.weekday === WEEKLY_SETTLE.weekday && ts < sundayThisWeek) back = 7;
  if (back === 0) return sundayThisWeek;
  const b = zonedParts(ts - back * DAY_MS);
  return fromZoned(b.year, b.month, b.day, WEEKLY_SETTLE.hour, WEEKLY_SETTLE.minute, 0);
}

/** The instant a period type's period containing `ts` opened. */
function periodStart(type, ts = Date.now()) {
  return type === "weekly" ? weeklyStart(ts) : dailyStart(ts);
}

/* The id of the period containing `ts`. This is the string that keys every
   snapshot, every grant and every ledger row, so it must be derived from the
   period's START — never from the raw date, which would put Sunday 03:00 in
   the wrong week. */
function periodId(type, ts = Date.now()) {
  const start = periodStart(type, ts);
  if (type === "daily") return dateKey(start);
  const p = zonedParts(start);
  const { isoYear, week } = isoWeekOf(p.year, p.month, p.day);
  return isoYear + "-W" + pad2(week);
}

/** Full bounds of a period given its id. Inverse of periodId(). */
function periodBounds(type, id) {
  if (type === "daily") {
    const d = parseDateKey(id);
    if (!d) return null;
    const start = fromZoned(d.year, d.month, d.day, DAILY_SETTLE.hour, DAILY_SETTLE.minute, 0);
    // Re-resolve the NEXT day in the zone rather than adding 24h: a
    // spring-forward day is only 23 hours long.
    const n = zonedParts(start + 36 * HOUR_MS);
    const end = fromZoned(n.year, n.month, n.day, DAILY_SETTLE.hour, DAILY_SETTLE.minute, 0);
    return { type, id, start, end, settle: end };
  }
  const m = /^(\d{4})-W(\d{2})$/.exec(String(id || ""));
  if (!m) return null;
  const mon = isoWeekMonday(+m[1], +m[2]);
  // The opening Sunday is the Sunday that CLOSES that ISO week — 6 days on
  // from its Monday (see the id contract in the file header).
  const sun = new Date(Date.UTC(mon.year, mon.month - 1, mon.day + 6));
  const start = fromZoned(sun.getUTCFullYear(), sun.getUTCMonth() + 1, sun.getUTCDate(),
                          WEEKLY_SETTLE.hour, WEEKLY_SETTLE.minute, 0);
  const nx = zonedParts(start + 7 * DAY_MS + 6 * HOUR_MS);
  // Land exactly on the next Sunday's settlement hour regardless of how long the week was.
  const backToSun = (nx.weekday - WEEKLY_SETTLE.weekday + 7) % 7;
  const s2 = zonedParts(start + 7 * DAY_MS + 6 * HOUR_MS - backToSun * DAY_MS);
  const end = fromZoned(s2.year, s2.month, s2.day, WEEKLY_SETTLE.hour, WEEKLY_SETTLE.minute, 0);
  return { type, id, start, end, settle: end };
}

/** Milliseconds until the current period settles. Never negative. */
function msToSettlement(type, ts = Date.now()) {
  const b = periodBounds(type, periodId(type, ts));
  return b ? Math.max(0, b.end - ts) : 0;
}

/** The id of the period immediately before the given one. */
function previousPeriodId(type, id) {
  const b = periodBounds(type, id);
  if (!b) return null;
  return periodId(type, b.start - HOUR_MS);
}

/** Is this id the period currently running? */
function isCurrentPeriod(type, id, ts = Date.now()) {
  return periodId(type, ts) === id;
}

/** Every period id from `id` up to (not including) the current one, oldest first. */
function periodsSince(type, id, ts = Date.now(), cap = 60) {
  const out = [];
  let cur = id;
  const now = periodId(type, ts);
  while (cur && cur !== now && out.length < cap) {
    out.push(cur);
    const b = periodBounds(type, cur);
    if (!b) break;
    cur = periodId(type, b.end + HOUR_MS);
  }
  return out;
}

/* ---------------- display ---------------- */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const shortDate = ts => { const p = zonedParts(ts); return DAYS[p.weekday] + " " + MONTHS[p.month - 1] + " " + p.day; };
const dayMonth = ts => { const p = zonedParts(ts); return MONTHS[p.month - 1] + " " + p.day; };

/** Human label for a period — what the UI prints above a board or a grant. */
function periodLabel(type, id, ts = Date.now()) {
  const b = periodBounds(type, id);
  if (!b) return id;
  if (type === "daily") {
    if (isCurrentPeriod("daily", id, ts)) return "Today · " + shortDate(b.start);
    if (previousPeriodId("daily", periodId("daily", ts)) === id) return "Yesterday · " + shortDate(b.start);
    return shortDate(b.start);
  }
  return "Week of " + dayMonth(b.start) + " – " + dayMonth(b.end - HOUR_MS);
}

/* A wall-clock hour/minute as a player would say it out loud. Derived from
   DAILY_SETTLE/WEEKLY_SETTLE rather than hardcoded, so if either constant ever
   changes this label can never quietly go stale and start telling players the
   wrong reset time. */
function clockLabel(hour, minute) {
  if (hour === 0 && minute === 0) return "midnight";
  const period = hour < 12 ? "AM" : "PM";
  const h12 = ((hour + 11) % 12) + 1;
  return h12 + ":" + pad2(minute) + " " + period;
}
/** "midnight PDT" / "Sunday midnight PDT" — the settlement rule, spelled out
    for the player, always in sync with DAILY_SETTLE / WEEKLY_SETTLE. */
function settlementLabel(type, ts = Date.now()) {
  const zone = zoneAbbrev(ts);
  if (type === "daily") return clockLabel(DAILY_SETTLE.hour, DAILY_SETTLE.minute) + " " + zone;
  return "Sunday " + clockLabel(WEEKLY_SETTLE.hour, WEEKLY_SETTLE.minute) + " " + zone;
}
function zoneAbbrev(ts = Date.now()) {
  const f = new Intl.DateTimeFormat("en-US", { timeZone: ZONE, timeZoneName: "short" });
  const part = f.formatToParts(new Date(ts)).find(p => p.type === "timeZoneName");
  return part ? part.value : "PT";
}
/** True while the zone is on daylight saving. Exposed for tests and copy. */
function isDST(ts = Date.now()) { return zoneOffsetMs(ts) === -7 * HOUR_MS; }

module.exports = {
  ZONE, DAY_MS, HOUR_MS, PERIOD_TYPES, WEEKLY_SETTLE, DAILY_SETTLE,
  zonedParts, zoneOffsetMs, fromZoned, dateKey, parseDateKey,
  isoWeekOf, isoWeekMonday,
  periodStart, periodId, periodBounds, msToSettlement,
  previousPeriodId, isCurrentPeriod, periodsSince,
  periodLabel, settlementLabel, zoneAbbrev, isDST
};
