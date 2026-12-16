import { prisma } from "@/lib/prisma";
import {
  EXPLORER_CALENDAR_NAMES,
  SALE_TICKET_CALENDAR_NAME,
  calendarKind,
  isSaleCalendarName,
} from "@/lib/calendar-names";
import { extractSalePlatform, extractTicketUrl } from "@/lib/ticket-url";
import { AGENDA_DAYS, type AgendaEvent } from "@/lib/agenda";
import { decimalToNumber, ticketSummary, toTicketStatus, type TicketStatus, type TicketSummary } from "@/lib/bookmark-ticket";

export function toAgendaEvent(e: {
  id: string;
  title: string;
  startTime: Date;
  endTime: Date;
  allDay: boolean;
  category: string | null;
  location: string | null;
  description?: string | null;
  calendarId: string;
  calendar: { name: string; color: string };
}): AgendaEvent {
  const sale = isSaleCalendarName(e.calendar.name);
  return {
    id: e.id,
    title: e.title,
    start: e.startTime.toISOString(),
    end: e.endTime.toISOString(),
    allDay: e.allDay,
    calendarId: e.calendarId,
    calendarName: e.calendar.name,
    color: e.calendar.color,
    category: e.category,
    location: e.location,
    isSale: isSaleCalendarName(e.calendar.name),
    kind: calendarKind(e.calendar.name),
    ...(sale && {
      ticketUrl: extractTicketUrl(e.description),
      salePlatform: extractSalePlatform(e.description),
    }),
  };
}

/**
 * Events overlapping [from, to) from calendars the user owns (and has not
 * hidden) plus calendars they joined as a member. Recurring events are not
 * expanded anywhere in the app, so they are returned as single events.
 */
export async function loadAgendaEvents(userId: string, from: Date, to: Date): Promise<AgendaEvent[]> {
  const events = await prisma.event.findMany({
    where: {
      startTime: { lt: to },
      endTime: { gte: from },
      calendar: {
        OR: [
          { userId, isVisible: true },
          { members: { some: { userId } } },
        ],
      },
    },
    include: { calendar: { select: { name: true, color: true } } },
    orderBy: { startTime: "asc" },
  });
  return events.map(toAgendaEvent);
}

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
/** Home "Ticket sales": sale openings this far ahead. */
export const HOME_SALE_DAYS = 14;
/** Home "This week in Explorer" strip window. */
export const HOME_EXPLORER_DAYS = 7;
/** Upper bound on Explorer rows fetched for the strip (it shows far fewer). */
const HOME_EXPLORER_TAKE = 24;
/** Upper bounds on the two halves of the sale + personal events query. */
const HOME_SALE_TAKE = 50;
const HOME_PERSONAL_TAKE = 100;
/** Upper bound on bookmarks (Reminders section, incl. pinned countdowns). */
const HOME_BOOKMARK_TAKE = 30;
/** Upper bound on got-ticket bookmarks summed for "Tickets I hold". */
const HOME_TICKET_TAKE = 500;

// Lean on purpose: description is a large free-text column only sale rows need (ticket URL / platform),
// so sale queries add it via withDescription and everything else skips it.
const agendaEventSelect = {
  id: true,
  title: true,
  startTime: true,
  endTime: true,
  allDay: true,
  category: true,
  location: true,
  calendarId: true,
  calendar: { select: { name: true, color: true } },
} as const;
const withDescription = { ...agendaEventSelect, description: true } as const;

export interface HomeBookmarkRow {
  event: AgendaEvent;
  countdown: boolean;
  /** "My ticket" status; skipped bookmarks are never returned (hidden from Reminders). */
  status: TicketStatus;
}

export interface HomeData {
  user: { name: string | null; themeSettings: unknown } | null;
  /** Sale openings (next HOME_SALE_DAYS) and personal events (AGENDA_DAYS window). */
  events: AgendaEvent[];
  /** Explorer events starting within the next HOME_EXPLORER_DAYS. */
  explorer: AgendaEvent[];
  /** Upcoming bookmarks within AGENDA_DAYS, plus pinned countdowns at any distance. */
  bookmarks: HomeBookmarkRow[];
  /** "Tickets I hold": got-status bookmarks on events that haven't ended, any distance ahead. */
  tickets: TicketSummary;
  notes: { id: string; text: string; url: string | null }[];
}

/**
 * Everything the home dashboard needs, in one round of parallel queries.
 * Each section gets its own window so the shared Explorer calendar (large)
 * is only read for the week the strip shows.
 */
export async function loadHomeData(userId: string, now: Date): Promise<HomeData> {
  const at = (ms: number) => new Date(now.getTime() + ms);
  const agendaEnd = at(AGENDA_DAYS * DAY_MS);
  const readableCalendar = {
    OR: [{ userId, isVisible: true }, { members: { some: { userId } } }],
  };
  // Bookmarks only on calendars the user can still read (stale rows survive leaving a calendar).
  const bookmarkReadable = { calendar: { OR: [{ userId }, { members: { some: { userId } } }] } };
  const explorerNames = [...EXPLORER_CALENDAR_NAMES];

  const [user, saleEvents, personalEvents, explorer, bookmarks, notes, visits, held] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { name: true, themeSettings: true } }),
    // Sale openings (with description for the ticket URL).
    prisma.event.findMany({
      where: {
        calendar: { AND: [readableCalendar, { name: SALE_TICKET_CALENDAR_NAME }] },
        startTime: { gte: at(-HOUR_MS), lt: at(HOME_SALE_DAYS * DAY_MS) },
      },
      select: withDescription,
      orderBy: { startTime: "asc" },
      take: HOME_SALE_TAKE,
    }),
    // Personal events (everything that is neither sale nor Explorer), no description needed.
    prisma.event.findMany({
      where: {
        calendar: { AND: [readableCalendar, { name: { notIn: [SALE_TICKET_CALENDAR_NAME, ...explorerNames] } }] },
        startTime: { lt: agendaEnd },
        endTime: { gte: at(-DAY_MS) },
      },
      select: agendaEventSelect,
      orderBy: { startTime: "asc" },
      take: HOME_PERSONAL_TAKE,
    }),
    prisma.event.findMany({
      where: {
        calendar: { AND: [readableCalendar, { name: { in: explorerNames } }] },
        // Starting this week (from the start of "today" in any zone), not ongoing runs.
        startTime: { gte: at(-DAY_MS), lt: at(HOME_EXPLORER_DAYS * DAY_MS) },
        endTime: { gte: now },
      },
      select: agendaEventSelect,
      orderBy: { startTime: "asc" },
      take: HOME_EXPLORER_TAKE,
    }),
    prisma.eventBookmark.findMany({
      where: {
        userId,
        // Skipped (My ticket) stays bookmarked but is hidden from Reminders; filtered here so
        // it can't eat into the cap.
        status: { not: "skipped" },
        event: { endTime: { gte: now }, ...bookmarkReadable },
        OR: [{ countdown: true }, { event: { startTime: { lt: agendaEnd } } }],
      },
      select: { countdown: true, status: true, event: { select: agendaEventSelect } },
      // Pinned countdowns first so the cap can never drop one; the client re-sorts by start.
      orderBy: [{ countdown: "desc" }, { event: { startTime: "asc" } }],
      take: HOME_BOOKMARK_TAKE,
    }),
    prisma.note.findMany({
      where: { userId, done: false },
      select: { id: true, text: true, url: true },
      orderBy: { createdAt: "desc" },
      take: 20,
    }),
    // The user's own "visit" events (Schedule my visit) point at the period event they plan;
    // home shows the visit and hides the period it came from.
    prisma.event.findMany({
      // Only visits whose period event can still be on home (every home query needs end >= now - 1 day).
      where: {
        sourceEventId: { not: null },
        calendar: { userId },
        sourceEvent: { endTime: { gte: at(-DAY_MS) } },
      },
      select: { sourceEventId: true },
    }),
    // Separate from the windowed/capped Reminders query so the total covers every
    // future ticket, not just the next AGENDA_DAYS.
    prisma.eventBookmark.findMany({
      where: { userId, status: "got", event: { endTime: { gte: now }, ...bookmarkReadable } },
      select: { status: true, pricePaid: true, quantity: true, currency: true },
      take: HOME_TICKET_TAKE,
    }),
  ]);

  // Bookmarked sale events need their description for ticketUrl/salePlatform; fetch just those few.
  const saleBookmarkIds = bookmarks.filter((b) => isSaleCalendarName(b.event.calendar.name)).map((b) => b.event.id);
  const saleDescriptions = new Map<string, string | null>();
  if (saleBookmarkIds.length > 0) {
    const rows = await prisma.event.findMany({
      where: { id: { in: saleBookmarkIds } },
      select: { id: true, description: true },
    });
    for (const r of rows) saleDescriptions.set(r.id, r.description);
  }

  const events = [...saleEvents, ...personalEvents].sort((a, b) => a.startTime.getTime() - b.startTime.getTime());
  const visited = new Set(visits.map((v) => v.sourceEventId));
  const notVisited = (e: { id: string }) => !visited.has(e.id);

  return {
    user,
    events: events.filter(notVisited).map(toAgendaEvent),
    explorer: explorer.filter(notVisited).map(toAgendaEvent),
    bookmarks: bookmarks
      .filter((b) => notVisited(b.event))
      .map((b) => ({
        event: toAgendaEvent({ ...b.event, description: saleDescriptions.get(b.event.id) }),
        countdown: b.countdown, status: toTicketStatus(b.status),
      })),
    tickets: ticketSummary(held.map((h) => ({ ...h, pricePaid: decimalToNumber(h.pricePaid) }))),
    notes,
  };
}
