import { isLongSpan, storedDateKey } from "@/lib/agenda";
import { extractSalePlatform } from "@/lib/ticket-url";
import { calendarKind, isSaleCalendarName } from "@/lib/calendar-names";

export type ReminderKind =
  | "sale-1d"
  | "sale-1h"
  | "sale-15m"
  | "event-1d"
  | "event-1h"
  | "event-day";

export interface ReminderEvent {
  id: string;
  title: string;
  location: string | null;
  startTime: Date;
  endTime: Date;
  allDay: boolean;
  calendarName: string;
  /** Only read for sale reminders (platform in the sale-1h body). */
  description?: string | null;
}

export interface DueReminder {
  eventId: string;
  kind: ReminderKind;
  fireAt: Date;
  /** Older kinds also due in the grace window; the caller marks them sent without sending. */
  supersededKinds?: ReminderKind[];
}

export interface PushPayload {
  title: string;
  body: string;
  url: string;
  tag: string;
  eventId: string;
  kind: ReminderKind;
}

/**
 * Reminder channels (push and the ICS feed) cover only ticket sales, the
 * user's personal calendars, and events the user bookmarked. Browsing the
 * Event Explorer is not a subscription: its events need a bookmark.
 * `bookmarked` must be false for a bookmark whose ticket status is "skipped" —
 * callers exclude those at query time (push dispatch + ICS feed).
 */
export function reminderEligible(calendarName: string | null | undefined, bookmarked: boolean): boolean {
  return bookmarked || calendarKind(calendarName) !== "explorer";
}

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
/** The cron may run late; a reminder stays due this long after its fire time. */
export const LATE_GRACE_MS = 60 * MIN;
const TIME_ZONE = "Asia/Hong_Kong";
const HK_OFFSET_MS = 8 * HOUR; // Hong Kong has no DST
const EVENT_DAY_HOUR_HKT = 9;

/** YYYY-MM-DD of an instant in Asia/Hong_Kong. */
export function hkDateKey(d: Date): string {
  return new Date(d.getTime() + HK_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * 09:00 HKT on the day the event starts. All-day events are stored as the
 * viewer's local midnight (EventModal) or UTC midnight (Google import), so an
 * exact UTC-midnight all-day start means that UTC date; anything else is
 * resolved on the HKT calendar.
 */
function eventDayFireTime(start: Date, allDay: boolean): Date {
  const dateKey = storedDateKey(start, allDay, TIME_ZONE);
  const dayStartUtc = Date.parse(`${dateKey}T00:00:00Z`) - HK_OFFSET_MS;
  return new Date(dayStartUtc + EVENT_DAY_HOUR_HKT * HOUR);
}

const SALE_OFFSETS: [ReminderKind, number][] = [
  ["sale-1d", DAY],
  ["sale-1h", HOUR],
  ["sale-15m", 15 * MIN],
];
const EVENT_OFFSETS: [ReminderKind, number][] = [
  ["event-1d", DAY],
  ["event-1h", HOUR],
];

/** Which (event, kind) reminders should fire now. Pure — dedupe is the caller's job. */
export function dueReminders(events: ReminderEvent[], now: Date): DueReminder[] {
  const nowMs = now.getTime();
  const out: DueReminder[] = [];

  for (const e of events) {
    const startMs = e.startTime.getTime();
    // Long events get a single morning-of reminder instead.
    const long = isLongSpan(
      { start: e.startTime, end: e.endTime, allDay: e.allDay },
      TIME_ZONE,
    );

    if (e.allDay || long) {
      const fireAt = eventDayFireTime(e.startTime, e.allDay);
      const f = fireAt.getTime();
      if (f <= nowMs && f > nowMs - LATE_GRACE_MS) {
        out.push({ eventId: e.id, kind: "event-day", fireAt });
      }
      continue;
    }

    // Never remind about something that has already started.
    if (startMs <= nowMs) continue;

    const offsets = isSaleCalendarName(e.calendarName) ? SALE_OFFSETS : EVENT_OFFSETS;
    // Offsets run largest to smallest; only the most imminent due kind is sent,
    // the older ones are reported as superseded so they never fire later.
    const due: DueReminder[] = [];
    for (const [kind, offset] of offsets) {
      const f = startMs - offset;
      if (f <= nowMs && f > nowMs - LATE_GRACE_MS) {
        due.push({ eventId: e.id, kind, fireAt: new Date(f) });
      }
    }
    if (due.length) {
      const latest = due[due.length - 1];
      out.push(
        due.length > 1 ? { ...latest, supersededKinds: due.slice(0, -1).map((d) => d.kind) } : latest,
      );
    }
  }
  return out;
}

const TITLES: Record<ReminderKind, string> = {
  "sale-1d": "🎫 Sale opens tomorrow",
  "sale-1h": "🎫 Sale opens in 1 hour",
  "sale-15m": "🎫 Sale opens in 15 min",
  "event-1d": "📅 Tomorrow",
  "event-1h": "📅 Starts in 1 hour",
  "event-day": "📅 Today",
};

/** Notification content for one due reminder. */
export function buildPayload(e: ReminderEvent, kind: ReminderKind): PushPayload {
  const sale1h = kind === "sale-1h";
  // sale-1h carries the show in the title and the platform in the body.
  const parts = sale1h ? [] : [e.title];
  if (sale1h) {
    const platform = extractSalePlatform(e.description);
    if (platform) parts.push(platform);
  }
  if (!e.allDay) {
    parts.push(
      new Intl.DateTimeFormat("en-GB", {
        timeZone: TIME_ZONE,
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }).format(e.startTime) + " HKT",
    );
  }
  if (e.location) parts.push(e.location);
  return {
    title: sale1h ? `${TITLES[kind]}: ${e.title}` : TITLES[kind],
    body: parts.join(" · "),
    url: `/calendar?date=${hkDateKey(e.startTime)}&event=${encodeURIComponent(e.id)}`,
    tag: `${e.id}:${kind}`,
    eventId: e.id,
    kind,
  };
}
