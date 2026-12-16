/**
 * Pure grouping logic for the "Upcoming" agenda (home dashboard + default
 * calendar view). No prisma/react imports so it is trivially testable.
 *
 * Product rules: ticket sales and short events (concerts, 1-2 days) are shown
 * prominently; pop-up stores / exhibitions that span many days are collapsed
 * into "ongoing" so they do not crowd the day lists.
 */

import { venueTimeZone } from "./event-timezone";

export interface AgendaEvent {
  id: string;
  title: string;
  start: string; // ISO
  end: string; // ISO (exclusive for allDay events)
  allDay: boolean;
  calendarId: string;
  calendarName: string;
  color: string;
  category?: string | null;
  location?: string | null;
  isSale: boolean;
  /** Which home section the event belongs to; derived from the calendar name (calendarKind). */
  kind?: "sale" | "explorer" | "personal";
  /** Sale events only: the "Ticket URL:" from the description, and the ticketing platform. */
  ticketUrl?: string | null;
  salePlatform?: string | null;
  /** Titles of committed events this one clashes with (overlap or too tight to travel); set client-side. */
  clashWith?: string[];
}

export interface AgendaDay {
  date: string; // YYYY-MM-DD in timeZone
  events: AgendaEvent[];
}

export interface AgendaGroups {
  sales: AgendaEvent[];
  today: AgendaEvent[];
  tomorrow: AgendaEvent[];
  upcoming: AgendaDay[];
  ongoing: AgendaEvent[];
}

/** Events spanning at least this many calendar days count as "long". */
export const LONG_EVENT_DAYS = 3;

const HOUR_MS = 3_600_000;
const SALE_WINDOW_DAYS = 7;
/** How far ahead the Upcoming agenda looks (home + /calendar). */
export const AGENDA_DAYS = 60;

const formatters = new Map<string, Intl.DateTimeFormat>();

/** YYYY-MM-DD of an instant as seen in `timeZone`. */
export function dayKey(date: Date, timeZone: string): string {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    formatters.set(timeZone, f);
  }
  const parts = f.formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function keyToUtcDay(key: string): number {
  const [y, m, d] = key.split("-").map(Number);
  return Date.UTC(y, m - 1, d) / 86_400_000;
}

export function addDaysToKey(key: string, n: number): string {
  return new Date((keyToUtcDay(key) + n) * 86_400_000).toISOString().slice(0, 10);
}

const DAY_MS = 86_400_000;

/**
 * Calendar date (YYYY-MM-DD) a stored instant belongs to. All-day events are
 * normally stored at UTC midnight (Google import, current form), so an exact
 * UTC-midnight all-day instant means that UTC date whatever `timeZone` is;
 * older rows stored at local (HKT) midnight, and timed events, resolve in `timeZone`.
 */
export function storedDateKey(date: Date, allDay: boolean, timeZone: string): string {
  if (allDay && date.getTime() % DAY_MS === 0) return date.toISOString().slice(0, 10);
  return dayKey(date, timeZone);
}

type Span = { start: string | Date; end: string | Date; allDay: boolean };

/** First and last calendar day (inclusive) an event touches in `timeZone`. */
function dayRange(e: Span, timeZone: string): { first: string; last: string } {
  const s = new Date(e.start);
  const en = new Date(e.end);
  const first = storedDateKey(s, e.allDay, timeZone);
  // End is exclusive (all-day convention; also a timed event ending exactly at
  // midnight does not touch the next day).
  let last = first;
  if (en.getTime() > s.getTime()) {
    last = e.allDay
      ? addDaysToKey(storedDateKey(en, true, timeZone), -1)
      : dayKey(new Date(en.getTime() - 1), timeZone);
  }
  return { first, last: last < first ? first : last };
}

/**
 * The single definition of a "long" event (collapsed as ongoing in the UI, one
 * morning-of reminder in ICS/push): touches at least LONG_EVENT_DAYS calendar
 * days AND lasts at least 48h, so a short overnight event is not long.
 */
export function isLongSpan(e: Span, timeZone: string): boolean {
  const { first, last } = dayRange(e, timeZone);
  const durationMs = new Date(e.end).getTime() - new Date(e.start).getTime();
  return (
    keyToUtcDay(last) - keyToUtcDay(first) + 1 >= LONG_EVENT_DAYS && durationMs >= 2 * DAY_MS
  );
}

export function isLongEvent(e: AgendaEvent, timeZone: string): boolean {
  return isLongSpan(e, timeZone);
}

/** Calendar-day extent of an event, for display. Day keys are inclusive. */
export interface DaySpan {
  firstDay: string; // YYYY-MM-DD
  lastDay: string; // YYYY-MM-DD, inclusive
  /** Reads as a run of days (all-day over 2+ days, or timed lasting 24h+ across days) — show dates, not clock times. */
  multiDay: boolean;
  /** Zone the timed day keys were computed in when it is the venue's, not the viewer's. */
  venueTimeZone: string | null;
}

type SpanInput = {
  start: string | Date;
  end?: string | Date | null;
  allDay: boolean;
  title?: string;
  location?: string | null;
};

/**
 * The one place that decides which calendar days an event covers for display
 * (calendar bars, day panel, agenda, event modal).
 *
 * - All-day rows: stored at UTC midnight with an exclusive end (legacy rows at
 *   HKT midnight resolve in `viewerTz`) — via storedDateKey.
 * - Timed rows lasting 24h+ (exhibitions, pop-ups stored as timed runs): days
 *   are counted in the venue's zone when it resolves, so a run opening at
 *   00:00 Tokyo time starts on that Tokyo date rather than 23:00 the previous
 *   day in Hong Kong.
 * - Shorter timed rows stay in `viewerTz`, so a 23:30–00:30 gig abroad is not
 *   turned into a two-day run.
 *
 * Does NOT replace isLongSpan (ICS alarms + push reminders depend on that one).
 */
export function eventDaySpan(e: SpanInput, viewerTz: string): DaySpan {
  const s = new Date(e.start);
  const en = e.end ? new Date(e.end) : s;
  if (Number.isNaN(s.getTime())) {
    return { firstDay: "", lastDay: "", multiDay: false, venueTimeZone: null };
  }
  const end = Number.isNaN(en.getTime()) || en.getTime() < s.getTime() ? s : en;
  const durationMs = end.getTime() - s.getTime();
  let tz = viewerTz;
  let venueTz: string | null = null;
  if (!e.allDay && durationMs >= DAY_MS && e.title !== undefined) {
    const vt = venueTimeZone({ title: e.title, location: e.location ?? null });
    if (vt && vt !== viewerTz) {
      tz = vt;
      venueTz = vt;
    }
  }
  const { first, last } = dayRange({ start: s, end, allDay: e.allDay }, tz);
  const multiDay = last > first && (e.allDay || durationMs >= DAY_MS);
  return { firstDay: first, lastDay: last, multiDay, venueTimeZone: venueTz };
}

const shortDateFmt = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" });

/** "Oct 30" for a YYYY-MM-DD key (no zone shift — the key already is the day). */
export function formatDayKeyShort(key: string): string {
  return shortDateFmt.format(new Date(`${key}T12:00:00Z`));
}

export interface DaySpanLabel {
  /** "Oct 30 – Jan 12" */
  range: string;
  /** "day 47 of 75" / "starts today" / "starts in 3 days" / "ends today" / "ended" */
  progress: string;
  /** "until Jan 12" — for tight spots that only have room for the end */
  until: string;
  /** range · progress */
  text: string;
}

/** Human label for a DaySpan relative to `todayKey` (YYYY-MM-DD in the viewer's zone). */
export function formatDaySpanLabel(span: DaySpan, todayKey: string): DaySpanLabel {
  const { firstDay, lastDay } = span;
  const range =
    firstDay === lastDay
      ? formatDayKeyShort(firstDay)
      : `${formatDayKeyShort(firstDay)} – ${formatDayKeyShort(lastDay)}`;
  const total = keyToUtcDay(lastDay) - keyToUtcDay(firstDay) + 1;
  let progress: string;
  if (todayKey < firstDay) {
    const n = keyToUtcDay(firstDay) - keyToUtcDay(todayKey);
    progress = n === 1 ? "starts tomorrow" : `starts in ${n} days`;
  } else if (todayKey > lastDay) {
    progress = "ended";
  } else if (todayKey === lastDay) {
    progress = "ends today";
  } else if (todayKey === firstDay) {
    progress = "starts today";
  } else {
    progress = `day ${keyToUtcDay(todayKey) - keyToUtcDay(firstDay) + 1} of ${total}`;
  }
  return { range, progress, until: `until ${formatDayKeyShort(lastDay)}`, text: `${range} · ${progress}` };
}

export function groupAgenda(
  events: AgendaEvent[],
  now: Date,
  timeZone: string,
  days = AGENDA_DAYS,
): AgendaGroups {
  const todayKey = dayKey(now, timeZone);
  const lastWindowKey = addDaysToKey(todayKey, Math.max(days, 1) - 1);
  const nowMs = now.getTime();

  const sales = events
    .filter((e) => {
      if (!e.isSale) return false;
      const s = new Date(e.start).getTime();
      return s >= nowMs - HOUR_MS && s <= nowMs + SALE_WINDOW_DAYS * 24 * HOUR_MS;
    })
    .sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime());

  type Entry = { e: AgendaEvent; first: string; last: string; long: boolean };
  const entries: Entry[] = events
    .filter((e) => !e.isSale)
    .map((e) => {
      // Placement uses the display span (venue days for long timed runs) so a
      // run sits under the same day its label names; "long" stays isLongSpan.
      const { firstDay: first, lastDay: last } = eventDaySpan(e, timeZone);
      return { e, first, last, long: isLongSpan(e, timeZone) };
    });

  const ongoing = entries
    .filter(
      (x) =>
        x.long &&
        x.first < todayKey &&
        x.last >= todayKey &&
        new Date(x.e.end).getTime() > nowMs,
    )
    .sort((a, b) => new Date(a.e.end).getTime() - new Date(b.e.end).getTime())
    .map((x) => x.e);

  const rank = (x: Entry) => (x.long ? 2 : x.e.allDay ? 1 : 0);
  const forDay = (key: string): AgendaEvent[] =>
    entries
      .filter((x) => {
        if (x.long) return x.first === key; // long events only on their start day
        if (!(x.first <= key && key <= x.last)) return false;
        // drop timed events that already ended
        if (key === todayKey && !x.e.allDay && new Date(x.e.end).getTime() <= nowMs) return false;
        return true;
      })
      .sort(
        (a, b) =>
          rank(a) - rank(b) || new Date(a.e.start).getTime() - new Date(b.e.start).getTime(),
      )
      .map((x) => x.e);

  const today = forDay(todayKey);
  const tomorrowKey = addDaysToKey(todayKey, 1);
  const tomorrow = days > 1 ? forDay(tomorrowKey) : [];

  const upcoming: AgendaDay[] = [];
  for (let k = addDaysToKey(todayKey, 2); k <= lastWindowKey; k = addDaysToKey(k, 1)) {
    const evs = forDay(k);
    if (evs.length) upcoming.push({ date: k, events: evs });
  }

  return { sales, today, tomorrow, upcoming, ongoing };
}
