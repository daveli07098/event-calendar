import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import {
  EXPLORER_CALENDAR_NAMES,
  SALE_TICKET_CALENDAR_NAME,
  isExplorerCalendarName,
} from "@/lib/calendar-names";

const SALE_CALENDAR_NAME = SALE_TICKET_CALENDAR_NAME;
const LOOKUP_NAMES: string[] = [...EXPLORER_CALENDAR_NAMES, SALE_CALENDAR_NAME];

export type TicketCalendarOption = {
  id: string;
  name: string;
  color: string;
  isOwn: boolean;         // true = owned by requesting user
  isVisible: boolean;
  ownerName: string | null; // display name of the calendar owner (null if own)
};

export type TicketCalendarsResponse = {
  eventReminders: TicketCalendarOption[];
  saleTicket: TicketCalendarOption[];
};

/**
 * GET /api/tickets/calendars
 * Returns available Explorer ("event-explorer", or legacy "event-reminders")
 * and "sale-ticket" calendars (the `eventReminders` key is kept for clients):
 *   - User's own (if exists)
 *   - Collaborative calendars the user has joined with those names
 */
export async function GET() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const uid = session.user.id;

  // Own calendars with these names
  const ownCalendars = await prisma.calendar.findMany({
    where: { userId: uid, name: { in: LOOKUP_NAMES } },
  });

  // Collaborative calendars the user has joined (not their own)
  const memberships = await prisma.calendarMember.findMany({
    where: { userId: uid },
    include: { calendar: { include: { user: { select: { name: true, email: true } } } } },
  });

  const collaborativeCalendars = memberships
    .map((m) => m.calendar)
    .filter(
      (c) =>
        c.shareMode === "collaborative" &&
        LOOKUP_NAMES.includes(c.name) &&
        c.userId !== uid, // exclude own calendars that happen to be shared
    );

  const toOption = (c: typeof ownCalendars[0], isOwn: boolean, ownerName: string | null): TicketCalendarOption => ({
    id: c.id,
    name: c.name,
    color: c.color,
    isOwn,
    isVisible: c.isVisible,
    ownerName,
  });

  const eventReminders: TicketCalendarOption[] = [
    ...ownCalendars
      .filter((c) => isExplorerCalendarName(c.name))
      .map((c) => toOption(c, true, null)),
    ...collaborativeCalendars
      .filter((c) => isExplorerCalendarName(c.name))
      .map((c) => {
        const owner = (c as typeof collaborativeCalendars[0]).user;
        return toOption(c, false, owner?.name ?? owner?.email ?? "Unknown");
      }),
  ];

  const saleTicket: TicketCalendarOption[] = [
    ...ownCalendars
      .filter((c) => c.name === SALE_CALENDAR_NAME)
      .map((c) => toOption(c, true, null)),
    ...collaborativeCalendars
      .filter((c) => c.name === SALE_CALENDAR_NAME)
      .map((c) => {
        const owner = (c as typeof collaborativeCalendars[0]).user;
        return toOption(c, false, owner?.name ?? owner?.email ?? "Unknown");
      }),
  ];

  return NextResponse.json({ eventReminders, saleTicket } satisfies TicketCalendarsResponse);
}
