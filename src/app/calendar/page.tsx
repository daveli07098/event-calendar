import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { ensureSiteCalendarMembership } from "@/lib/site-calendar";
import { loadAgendaEvents } from "@/lib/agenda-data";
import { AGENDA_DAYS } from "@/lib/agenda";
import { CalendarPageClient } from "@/components/calendar/CalendarPageClient";

export const dynamic = "force-dynamic";

export default async function CalendarPage() {
  const session = await auth();

  if (!session?.user?.id) {
    redirect("/login");
  }

  // Guard against stale JWT sessions pointing to a user deleted from the DB
  // (e.g. after a database reset). signOut clears the cookie and redirects.
  const userExists = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { id: true },
  });
  if (!userExists) {
    redirect("/login");
  }

  const uid = session.user.id;

  // Join the site-shared calendar first so its events are part of everything below.
  await ensureSiteCalendarMembership(uid);

  const memberInclude = {
    members: {
      include: { user: { select: { id: true, name: true, email: true, image: true } } },
    },
  };

  // Get events for the current month range (all accessible calendars)
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), 1);
  const end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
  start.setDate(start.getDate() - 7);
  end.setDate(end.getDate() + 7);

  // Upcoming agenda window: yesterday .. +AGENDA_DAYS
  const agendaFrom = new Date(now.getTime() - 86400000);
  const agendaTo = new Date(now.getTime() + AGENDA_DAYS * 86400000);

  // The four reads are independent, so they run concurrently. Events filter by
  // calendar ownership/membership in the query itself (same set as the ids of
  // the owned + joined calendars) rather than waiting on the calendar lookups.
  const [ownedCalendars, memberships, events, agendaEvents] = await Promise.all([
    // Own calendars
    prisma.calendar.findMany({
      where: { userId: uid },
      include: memberInclude,
      orderBy: { createdAt: "asc" },
    }),
    // Calendars joined as member
    prisma.calendarMember.findMany({
      where: { userId: uid },
      include: { calendar: { include: memberInclude } },
    }),
    prisma.event.findMany({
      where: {
        calendar: { OR: [{ userId: uid }, { members: { some: { userId: uid } } }] },
        startTime: { lte: end },
        endTime: { gte: start },
      },
      include: { calendar: true },
      orderBy: { startTime: "asc" },
    }),
    loadAgendaEvents(uid, agendaFrom, agendaTo),
  ]);

  // Serialize
  function serializeMember(m: { id: string; calendarId: string; userId: string; role: string; joinedAt: Date; user: { id: string; name: string | null; email: string | null; image: string | null } }) {
    return { ...m, role: m.role as "editor" | "viewer", joinedAt: m.joinedAt.toISOString() };
  }

  function serializeCal(
    c: typeof ownedCalendars[number],
    memberRole?: string
  ) {
    return {
      ...c,
      shareMode: c.shareMode as "collaborative" | "broadcast" | null,
      memberRole: memberRole as "editor" | "viewer" | undefined,
      members: c.members.map(serializeMember),
      createdAt: c.createdAt.toISOString(),
      updatedAt: c.updatedAt.toISOString(),
    };
  }

  const serializedCalendars = [
    ...ownedCalendars.map((c) => serializeCal(c)),
    ...memberships.map((m) => serializeCal(m.calendar as typeof ownedCalendars[number], m.role)),
  ];

  const serializedEvents = events.map((e) => ({
    ...e,
    startTime: e.startTime.toISOString(),
    endTime: e.endTime.toISOString(),
    createdAt: e.createdAt.toISOString(),
    updatedAt: e.updatedAt.toISOString(),
    category: e.category as import("@/types").EventCategory | null,
    calendar: e.calendar
      ? {
          ...e.calendar,
          shareMode: e.calendar.shareMode as "collaborative" | "broadcast" | null,
          members: [],
          createdAt: e.calendar.createdAt.toISOString(),
          updatedAt: e.calendar.updatedAt.toISOString(),
        }
      : undefined,
  }));

  return (
    <CalendarPageClient
      initialCalendars={serializedCalendars}
      initialEvents={serializedEvents}
      initialAgendaEvents={agendaEvents}
      initialNow={now.toISOString()}
    />
  );
}
