import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { pushConfigured, sendPush } from "@/lib/push";
import { isExplorerCalendarName } from "@/lib/calendar-names";
import { buildPayload, dueReminders, reminderEligible, type ReminderEvent } from "@/lib/push-reminders";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const USER_BATCH = 200;
const MAX_EVENTS = 5000;
const SEND_CONCURRENCY = 10;
const HOUR = 3_600_000;

function authorized(req: NextRequest, secret: string): boolean {
  const header = req.headers.get("authorization") ?? "";
  const expected = Buffer.from(`Bearer ${secret}`);
  const given = Buffer.from(header);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** Runs `worker` over `items` with at most `limit` in flight. */
async function pool<T>(items: T[], limit: number, worker: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const lanes = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next++];
      await worker(item);
    }
  });
  await Promise.allSettled(lanes);
}

/**
 * Push reminder dispatcher, hit every 5 minutes by a GitHub Action
 * (.github/workflows/push-reminders.yml, POST). Auth: `Authorization: Bearer <CRON_SECRET>`
 * only (no query-string secrets, which leak into logs).
 */
type UserRow = {
  id: string;
  pushSubscriptions: { endpoint: string; p256dh: string; auth: string }[];
  calendars: { id: string; name: string; events: { sourceEventId: string | null }[] }[];
  calendarMemberships: { calendarId: string; calendar: { name: string } }[];
  eventBookmarks: { eventId: string }[];
};

async function handle(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json({ error: "CRON_SECRET not configured" }, { status: 500 });
  }
  if (!authorized(req, secret)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!pushConfigured()) {
    return NextResponse.json({ error: "VAPID keys not configured" }, { status: 500 });
  }

  const now = new Date();
  // All-day / long events fire "event-day" at 09:00 HKT of their start day, which can be
  // hours after startTime or while a multi-day event is already underway, so load anything
  // overlapping [now-36h, now+25h] and let dueReminders decide.
  const windowStart = new Date(now.getTime() - 36 * HOUR);
  const windowEnd = new Date(now.getTime() + 25 * HOUR);

  // Page through every subscribed user (stable id order) rather than silently capping.
  const users: UserRow[] = [];
  for (let cursor: string | undefined; ; ) {
    const batch: UserRow[] = await prisma.user.findMany({
      where: { pushSubscriptions: { some: {} } },
      select: {
        id: true,
        pushSubscriptions: { select: { endpoint: true, p256dh: true, auth: true } },
        calendars: {
          where: { isVisible: true },
          select: {
            id: true,
            name: true,
            // "Schedule my visit" events whose period overlaps the window: the visit
            // reminds instead of the period, so the period is skipped for this user.
            events: {
              where: { sourceEvent: { startTime: { lt: windowEnd }, endTime: { gt: windowStart } } },
              select: { sourceEventId: true },
            },
          },
        },
        calendarMemberships: { select: { calendarId: true, calendar: { select: { name: true } } } },
        // Only bookmarks whose event overlaps the dispatch window can be due. A "skipped"
        // bookmark (My ticket) doesn't count as bookmarked for reminders.
        eventBookmarks: {
          where: {
            status: { not: "skipped" },
            event: { startTime: { lt: windowEnd }, endTime: { gt: windowStart } },
          },
          select: { eventId: true },
        },
      },
      orderBy: { id: "asc" },
      take: USER_BATCH,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    users.push(...batch);
    if (batch.length < USER_BATCH) break;
    cursor = batch[batch.length - 1].id;
  }

  // Per user: every calendar they can see (access), the non-Explorer ones among them
  // (sale-ticket + personal: always reminded), and their bookmarked event ids.
  // Explorer events only reach a user through a bookmark.
  const accessCalendarIds = new Set<string>();
  const remindCalendarIds = new Set<string>();
  const bookmarkedEventIds = new Set<string>();
  const userCalendars = new Map<string, Set<string>>();
  const userBookmarks = new Map<string, Set<string>>();
  const userVisitedPeriods = new Map<string, Set<string>>();
  for (const u of users) {
    const cals = [
      ...u.calendars.map((c) => ({ id: c.id, name: c.name })),
      ...u.calendarMemberships.map((m) => ({ id: m.calendarId, name: m.calendar.name })),
    ];
    const ids = new Set(cals.map((c) => c.id));
    userCalendars.set(u.id, ids);
    ids.forEach((id) => accessCalendarIds.add(id));
    for (const c of cals) if (!isExplorerCalendarName(c.name)) remindCalendarIds.add(c.id);
    const bookmarks = new Set(u.eventBookmarks.map((b) => b.eventId));
    userBookmarks.set(u.id, bookmarks);
    bookmarks.forEach((id) => bookmarkedEventIds.add(id));
    userVisitedPeriods.set(
      u.id,
      new Set(u.calendars.flatMap((c) => c.events.map((e) => e.sourceEventId).filter((id): id is string => !!id))),
    );
  }

  // Shared query: sale/personal calendar events plus any bookmarked event, limited to
  // calendars some subscribed user can see. Explorer events nobody bookmarked are never
  // loaded, so they don't eat into MAX_EVENTS.
  const eligibleWhere = [
    ...(remindCalendarIds.size ? [{ calendarId: { in: [...remindCalendarIds] } }] : []),
    ...(bookmarkedEventIds.size ? [{ id: { in: [...bookmarkedEventIds] } }] : []),
  ];
  const rows = eligibleWhere.length === 0 ? [] : await prisma.event.findMany({
    where: {
      calendarId: { in: [...accessCalendarIds] },
      OR: eligibleWhere,
      startTime: { lt: windowEnd },
      endTime: { gt: windowStart },
    },
    select: {
      id: true,
      calendarId: true,
      title: true,
      location: true,
      description: true,
      startTime: true,
      endTime: true,
      allDay: true,
      calendar: { select: { name: true } },
    },
    orderBy: { startTime: "asc" },
    take: MAX_EVENTS,
  });

  if (rows.length >= MAX_EVENTS) {
    console.warn(`[push] dispatch hit the MAX_EVENTS cap (${MAX_EVENTS}); some reminders may be skipped`);
  }

  const eventsByCalendar = new Map<string, ReminderEvent[]>();
  for (const r of rows) {
    const list = eventsByCalendar.get(r.calendarId) ?? [];
    list.push({
      id: r.id,
      title: r.title,
      location: r.location,
      description: r.description,
      startTime: r.startTime,
      endTime: r.endTime,
      allDay: r.allDay,
      calendarName: r.calendar.name,
    });
    eventsByCalendar.set(r.calendarId, list);
  }

  type Job = {
    userId: string;
    subs: (typeof users)[number]["pushSubscriptions"];
    event: ReminderEvent;
    kind: ReturnType<typeof dueReminders>[number]["kind"];
    supersededKinds: ReturnType<typeof dueReminders>[number]["kind"][];
  };
  const jobs: Job[] = [];
  for (const user of users) {
    // An event can sit in several of a user's calendars (owned + membership); dedupe by id.
    const byId = new Map<string, ReminderEvent>();
    const bookmarks = userBookmarks.get(user.id) ?? new Set<string>();
    const visitedPeriods = userVisitedPeriods.get(user.id) ?? new Set<string>();
    for (const calId of userCalendars.get(user.id) ?? []) {
      for (const e of eventsByCalendar.get(calId) ?? []) {
        if (visitedPeriods.has(e.id)) continue; // the user's own visit event reminds instead
        if (reminderEligible(e.calendarName, bookmarks.has(e.id))) byId.set(e.id, e);
      }
    }
    for (const d of dueReminders([...byId.values()], now)) {
      jobs.push({ userId: user.id, subs: user.pushSubscriptions, event: byId.get(d.eventId)!, kind: d.kind, supersededKinds: d.supersededKinds ?? [] });
    }
  }

  let reminders = 0;
  let sent = 0;
  let failed = 0;
  let gone = 0;

  await pool(jobs, SEND_CONCURRENCY, async (job) => {
    // Older kinds made obsolete by a more imminent one are claimed without sending,
    // so they can never fire later.
    if (job.supersededKinds.length > 0) {
      await prisma.pushReminderLog.createMany({
        data: job.supersededKinds.map((kind) => ({ userId: job.userId, eventId: job.event.id, kind })),
        skipDuplicates: true,
      });
    }
    // Claim first: the unique (userId, eventId, kind) makes concurrent runs race-safe.
    // createMany's count is 1 only for the run that inserted the row, so only it sends.
    const claimed = await prisma.pushReminderLog.createMany({
      data: [{ userId: job.userId, eventId: job.event.id, kind: job.kind }],
      skipDuplicates: true,
    });
    if (claimed.count === 0) return;
    reminders++;
    const payload = buildPayload(job.event, job.kind);
    const results = await Promise.allSettled(job.subs.map((s) => sendPush(s, payload)));
    const outcomes = results.map((r) => (r.status === "fulfilled" ? r.value : "failed"));
    for (const o of outcomes) {
      if (o === "sent") sent++;
      else if (o === "gone") gone++;
      else failed++;
    }
    // Every attempt failed transiently: release the claim so the next run retries
    // (still inside the late-grace window).
    if (outcomes.length > 0 && outcomes.every((o) => o === "failed")) {
      await prisma.pushReminderLog.deleteMany({
        where: { userId: job.userId, eventId: job.event.id, kind: job.kind },
      });
    }
  });

  return NextResponse.json({ users: users.length, reminders, sent, failed, gone });
}

export const POST = handle;
