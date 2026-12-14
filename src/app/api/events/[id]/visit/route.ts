import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { canAccessEvent } from "@/lib/event-access";
import { dayKey, eventDaySpan } from "@/lib/agenda";
import { calendarKind } from "@/lib/calendar-names";

const DEFAULT_TIME_ZONE = "Asia/Hong_Kong";

function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** The user's visit (an event in one of their own calendars) scheduled from this period, if any. */
function findVisit(periodId: string, userId: string) {
  return prisma.event.findFirst({
    where: { sourceEventId: periodId, calendar: { userId } },
    include: { calendar: true },
    orderBy: { createdAt: "asc" },
  });
}

/**
 * Where a visit lands: the user's default calendar, else their first owned
 * personal calendar (not Explorer / sale / site-shared), else a fresh
 * "My Calendar" marked default.
 */
async function personalCalendarId(userId: string): Promise<string> {
  const owned = await prisma.calendar.findMany({
    where: { userId },
    orderBy: { createdAt: "asc" },
    select: { id: true, name: true, isDefault: true, isSiteShared: true },
  });
  const personal = owned.filter((c) => calendarKind(c.name) === "personal" && !c.isSiteShared);
  const target = personal.find((c) => c.isDefault) ?? personal[0];
  if (target) return target.id;
  const created = await prisma.calendar.create({
    data: { userId, name: "My Calendar", isDefault: true },
    select: { id: true },
  });
  return created.id;
}

/** GET /api/events/:id/visit — the caller's visit for this period event, or 404. */
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await params;
  const access = await canAccessEvent(id, session.user.id);
  if (!access) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const visit = await findVisit(id, session.user.id);
  if (!visit) return NextResponse.json({ error: "No visit" }, { status: 404 });
  return NextResponse.json(visit);
}

/**
 * POST /api/events/:id/visit — body { start: ISO, end: ISO, timeZone?: IANA, description?: string }.
 * Creates a personal visit event (sourceEventId = this period) bookmarked for the
 * caller. One visit per period per user: a second POST answers 409 with the existing visit.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const userId = session.user.id;
  const { id } = await params;

  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const { start, end, timeZone, description } = body as Record<string, unknown>;
  if (typeof start !== "string" || typeof end !== "string") {
    return NextResponse.json({ error: "start and end are required" }, { status: 400 });
  }
  const startDate = new Date(start);
  const endDate = new Date(end);
  if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) {
    return NextResponse.json({ error: "Invalid date" }, { status: 400 });
  }
  if (endDate.getTime() <= startDate.getTime()) {
    return NextResponse.json({ error: "End must be after start" }, { status: 400 });
  }
  if (description !== undefined && description !== null && typeof description !== "string") {
    return NextResponse.json({ error: "description must be a string" }, { status: 400 });
  }
  const tz = typeof timeZone === "string" && isValidTimeZone(timeZone) ? timeZone : DEFAULT_TIME_ZONE;

  const access = await canAccessEvent(id, userId);
  if (!access) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const period = access.event;
  if (period.sourceEventId) {
    return NextResponse.json({ error: "A visit cannot be scheduled from another visit" }, { status: 400 });
  }

  const span = eventDaySpan(
    { start: period.startTime, end: period.endTime, allDay: period.allDay, title: period.title, location: period.location },
    tz,
  );
  if (!span.multiDay) {
    return NextResponse.json({ error: "Only multi-day events can be scheduled as a visit" }, { status: 400 });
  }
  // Lenient day check: the visit's day in either the viewer's zone or the
  // venue's zone (when the span was computed there) must fall in the run.
  const inSpan = (key: string) => key >= span.firstDay && key <= span.lastDay;
  const zones = span.venueTimeZone ? [tz, span.venueTimeZone] : [tz];
  if (!zones.some((z) => inSpan(dayKey(startDate, z)))) {
    return NextResponse.json(
      { error: `Visit date must be between ${span.firstDay} and ${span.lastDay}` },
      { status: 400 },
    );
  }

  const existing = await findVisit(id, userId);
  if (existing) {
    return NextResponse.json(
      { error: "Visit already scheduled", visitId: existing.id, visit: existing },
      { status: 409 },
    );
  }

  const calendarId = await personalCalendarId(userId);
  const visit = await prisma.event.create({
    data: {
      calendarId,
      title: period.title,
      description: typeof description === "string" && description.trim() ? description : null,
      location: period.location,
      startTime: startDate,
      endTime: endDate,
      allDay: false,
      category: period.category,
      artist: period.artist,
      referenceUrl: period.referenceUrl,
      sourceEventId: period.id,
      // Lands in the caller's 🔔 Event Reminder set.
      bookmarks: { create: { userId } },
    },
    include: { calendar: true },
  });

  return NextResponse.json(visit, { status: 201 });
}
