/**
 * Pure helpers that split the home dashboard's events into its sections
 * (Ticket sales / Reminders / Personal / This week in Explorer). No React, so
 * the split rules are unit-testable on their own.
 */

import {
  AGENDA_DAYS, addDaysToKey, dayKey, eventDaySpan, formatDaySpanLabel, groupAgenda, isLongSpan,
  type AgendaEvent,
} from "@/lib/agenda";
import { calendarKind, type CalendarKind } from "@/lib/calendar-names";
import type { TicketStatus } from "@/lib/bookmark-ticket";

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
/** Ticket sales shown this far ahead. */
export const SALE_DAYS = 14;
/** "This week in Explorer" window and size. */
export const EXPLORER_DAYS = 7;
export const EXPLORER_MAX = 8;

/** Server-mapped events carry `kind`; older/client-mapped ones fall back to the calendar name. */
export function eventKind(e: Pick<AgendaEvent, "kind" | "calendarName">): CalendarKind {
  return e.kind ?? calendarKind(e.calendarName);
}

/** Sale openings from a hour ago up to SALE_DAYS ahead, soonest first. */
export function upcomingSales(events: AgendaEvent[], now: Date, days = SALE_DAYS): AgendaEvent[] {
  const from = now.getTime() - HOUR_MS;
  const to = now.getTime() + days * DAY_MS;
  return events
    .filter((e) => {
      if (eventKind(e) !== "sale") return false;
      const s = new Date(e.start).getTime();
      return s >= from && s <= to;
    })
    .sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime());
}

export function personalEvents(events: AgendaEvent[]): AgendaEvent[] {
  return events.filter((e) => eventKind(e) === "personal");
}

export interface DayBucket<T> {
  date: string; // YYYY-MM-DD
  items: T[];
}

/** Personal events laid out like the agenda: today, tomorrow, then each later day. */
export function personalDays(events: AgendaEvent[], now: Date, timeZone: string): DayBucket<AgendaEvent>[] {
  // Never let a sale slip into the agenda's own sales block.
  const g = groupAgenda(
    personalEvents(events).map((e) => ({ ...e, isSale: false })),
    now,
    timeZone,
    AGENDA_DAYS,
  );
  const todayKey = dayKey(now, timeZone);
  const days: DayBucket<AgendaEvent>[] = [];
  // Long runs that started earlier still matter today; list them after today's events.
  const today = [...g.today, ...g.ongoing];
  if (today.length) days.push({ date: todayKey, items: today });
  if (g.tomorrow.length) days.push({ date: addDaysToKey(todayKey, 1), items: g.tomorrow });
  for (const d of g.upcoming) days.push({ date: d.date, items: d.events });
  return days;
}

/** Explorer events starting in the next EXPLORER_DAYS (today included), first come first, capped. */
export function explorerWeek(
  events: AgendaEvent[],
  now: Date,
  timeZone: string,
  max = EXPLORER_MAX,
): { e: AgendaEvent; date: string }[] {
  const todayKey = dayKey(now, timeZone);
  const lastKey = addDaysToKey(todayKey, EXPLORER_DAYS - 1);
  return events
    .filter((e) => eventKind(e) === "explorer" && new Date(e.end).getTime() > now.getTime())
    .map((e) => ({ e, date: eventDaySpan(e, timeZone).firstDay }))
    .filter((x) => x.date >= todayKey && x.date <= lastKey)
    .sort((a, b) => new Date(a.e.start).getTime() - new Date(b.e.start).getTime())
    .slice(0, max);
}

/** Groups items by a day key, keeping input order within and across days. */
export function groupByDay<T>(items: T[], keyOf: (item: T) => string): DayBucket<T>[] {
  const out: DayBucket<T>[] = [];
  for (const item of items) {
    const date = keyOf(item);
    const existing = out.find((d) => d.date === date);
    if (existing) existing.items.push(item);
    else out.push({ date, items: [item] });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/** Day a (possibly already running) event is listed under: its first day, or today if it started earlier. */
export function listDay(
  e: { start: string; end?: string | null; allDay: boolean; title?: string; location?: string | null },
  now: Date,
  timeZone: string,
): string {
  const todayKey = dayKey(now, timeZone);
  const first = eventDaySpan(e, timeZone).firstDay;
  return first < todayKey ? todayKey : first;
}

const dayHeaderFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC", weekday: "short", day: "numeric", month: "short",
});

/** "Today", "Tomorrow", else "Tue 16 Dec". */
export function dayHeading(date: string, now: Date, timeZone: string): string {
  const todayKey = dayKey(now, timeZone);
  if (date === todayKey) return "Today";
  if (date === addDaysToKey(todayKey, 1)) return "Tomorrow";
  return dayHeaderFormatter.format(new Date(`${date}T12:00:00Z`));
}

const clockFormatters = new Map<string, Intl.DateTimeFormat>();

export function clock(iso: string, timeZone: string): string {
  let f = clockFormatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    clockFormatters.set(timeZone, f);
  }
  return f.format(new Date(iso));
}

type RowTiming = { start: string; end?: string | null; allDay: boolean; title?: string; location?: string | null };

/** "Oct 30 – Jan 12 · day 47 of 75" for long multi-day runs (exhibitions, pop-ups), else null. */
export function runLabel(e: RowTiming, now: Date, timeZone: string): string | null {
  const end = e.end ?? e.start;
  const span = eventDaySpan({ ...e, end }, timeZone);
  if (!span.multiDay || !isLongSpan({ start: e.start, end, allDay: e.allDay }, timeZone)) return null;
  return formatDaySpanLabel(span, dayKey(now, timeZone)).text;
}

/** Narrow left-column label of a row: "All day" (runs included — their dates go in the sub line) or the start clock. */
export function timeLabel(e: RowTiming, now: Date, timeZone: string): string {
  return e.allDay || runLabel(e, now, timeZone) ? "All day" : clock(e.start, timeZone);
}

/** Second line of a row: run dates and/or location. */
export function subLabel(e: RowTiming, now: Date, timeZone: string): string | null {
  const parts = [runLabel(e, now, timeZone), e.location ? `📍 ${e.location}` : null].filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}

/** "35 min", "2 h", "6 d" */
export function formatSpan(ms: number): string {
  const m = Math.max(Math.round(ms / 60_000), 1);
  if (m < 60) return `${m} min`;
  if (m < 48 * 60) return `${Math.round(m / 60)} h`;
  return `${Math.round(m / 1440)} d`;
}

/** A bookmarked event (🔔 Reminders), optionally pinned as a countdown. */
export interface HomeBookmark {
  eventId: string;
  title: string;
  start: string; // ISO
  end?: string | null; // ISO; lets a running event read "Now" instead of "Today"
  allDay: boolean;
  color: string;
  countdown: boolean;
  location?: string | null;
  category?: string | null;
  /** "My ticket" status; missing reads as "want". */
  status?: TicketStatus;
}

/** Skipped bookmarks stay bookmarked but never show under Reminders. */
export function notSkipped(b: Pick<HomeBookmark, "status">): boolean {
  return b.status !== "skipped";
}

/** Whole calendar days from `now` to the event's start day, in timeZone. */
export function daysUntil(startIso: string, now: Date, timeZone: string): number {
  const a = Date.parse(`${dayKey(now, timeZone)}T00:00:00Z`);
  const b = Date.parse(`${dayKey(new Date(startIso), timeZone)}T00:00:00Z`);
  return Math.round((b - a) / DAY_MS);
}

/** Relative wording: "in 2 h", "Tomorrow 19:30", "in 5 days". */
export function countdownLabel(
  p: Pick<HomeBookmark, "start" | "end" | "allDay">,
  now: Date,
  timeZone: string,
): string {
  const days = daysUntil(p.start, now, timeZone);
  const ms = new Date(p.start).getTime() - now.getTime();
  // Never a negative countdown: running timed events read "Now", finished ones "Ended".
  if (!p.allDay && ms <= 0 && p.end) {
    return now.getTime() < new Date(p.end).getTime() ? "Now" : "Ended";
  }
  if (days < 0) return "Ended";
  if (days === 0) {
    if (p.allDay || ms <= 0) return "Today";
    if (ms < HOUR_MS) return `in ${Math.max(Math.round(ms / 60_000), 1)} min`;
    return `in ${Math.round(ms / HOUR_MS)} h`;
  }
  if (days === 1) return p.allDay ? "Tomorrow" : `Tomorrow ${clock(p.start, timeZone)}`;
  return `in ${days} days`;
}

/** Bookmarks listed under Reminders: not skipped, not finished, starting within AGENDA_DAYS. */
export function upcomingReminders(bookmarks: HomeBookmark[], now: Date, timeZone: string): HomeBookmark[] {
  return bookmarks
    .filter(notSkipped)
    .filter((b) => (b.end ? new Date(b.end).getTime() > now.getTime() : daysUntil(b.start, now, timeZone) >= 0))
    .filter((b) => daysUntil(b.start, now, timeZone) < AGENDA_DAYS)
    .sort((a, b) => a.start.localeCompare(b.start));
}

/** Short chip for a non-today personal row: "in 3 h" within a day, "now" while running. */
export function soonChip(e: Pick<AgendaEvent, "start" | "end" | "allDay">, now: Date): string | null {
  if (e.allDay) return null;
  const nowMs = now.getTime();
  const s = new Date(e.start).getTime();
  if (s > nowMs) return s - nowMs < DAY_MS ? `in ${formatSpan(s - nowMs)}` : null;
  return new Date(e.end).getTime() > nowMs ? "now" : null;
}
