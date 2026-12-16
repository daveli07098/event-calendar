import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({
  userFind: vi.fn(),
  eventFind: vi.fn(),
  logCreate: vi.fn(),
  logDelete: vi.fn(),
  sendPush: vi.fn(),
}));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    user: { findMany: m.userFind },
    event: { findMany: m.eventFind },
    pushReminderLog: { createMany: m.logCreate, deleteMany: m.logDelete },
  },
}));
vi.mock("@/lib/push", () => ({ pushConfigured: () => true, sendPush: m.sendPush }));

import { POST } from "@/app/api/push/dispatch/route";

const call = (headers: Record<string, string> = {}, qs = "") =>
  POST(new NextRequest(`http://localhost/api/push/dispatch${qs}`, { method: "POST", headers }));
const good = { authorization: "Bearer s3cret" };

function seed(event: Record<string, unknown>) {
  m.userFind.mockResolvedValue([
    {
      id: "u1",
      pushSubscriptions: [{ endpoint: "https://fcm.googleapis.com/a", p256dh: "p", auth: "a" }],
      calendars: [{ id: "c1", name: "Main", events: [] }],
      calendarMemberships: [],
      eventBookmarks: [],
    },
  ]);
  m.eventFind.mockResolvedValue([
    { id: "e1", calendarId: "c1", title: "Fest", location: null, calendar: { name: "Main" }, ...event },
  ]);
}

describe("push dispatch", () => {
  beforeEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
    process.env.CRON_SECRET = "s3cret";
    m.logCreate.mockResolvedValue({ count: 1 });
    m.logDelete.mockResolvedValue({ count: 1 });
    m.sendPush.mockResolvedValue("sent");
  });

  it("returns 500 when CRON_SECRET is missing or empty, even with a matching empty bearer", async () => {
    delete process.env.CRON_SECRET;
    expect((await call({ authorization: "Bearer " })).status).toBe(500);
    process.env.CRON_SECRET = "";
    expect((await call({ authorization: "Bearer " })).status).toBe(500);
  });

  it("rejects wrong bearer, wrong length bearer and ?key= secrets", async () => {
    expect((await call({ authorization: "Bearer nope" })).status).toBe(401);
    expect((await call({ authorization: "Bearer s3cret-extra" })).status).toBe(401);
    expect((await call({}, "?key=s3cret")).status).toBe(401);
    expect(m.userFind).not.toHaveBeenCalled();
  });

  it("sends event-day for an all-day event stored at UTC midnight (Google import)", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-10T01:05:00Z")); // 09:05 HKT
    seed({ allDay: true, startTime: new Date("2026-11-10T00:00:00Z"), endTime: new Date("2026-11-11T00:00:00Z") });
    const res = await call(good);
    expect(await res.json()).toMatchObject({ reminders: 1, sent: 1, failed: 0 });
    const where = m.eventFind.mock.calls[0][0].where;
    expect(where.startTime.lt).toEqual(new Date("2026-11-11T02:05:00Z"));
    expect(where.endTime.gt).toEqual(new Date("2026-11-08T13:05:00Z"));
  });

  it("sends event-day for an all-day event stored at HKT midnight (EventModal)", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-10T01:05:00Z"));
    seed({ allDay: true, startTime: new Date("2026-11-09T16:00:00Z"), endTime: new Date("2026-11-10T16:00:00Z") });
    expect(await (await call(good)).json()).toMatchObject({ reminders: 1, sent: 1 });
  });

  it("releases the log claim when every send fails so the next run retries", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-10T01:05:00Z"));
    seed({ allDay: true, startTime: new Date("2026-11-10T00:00:00Z"), endTime: new Date("2026-11-11T00:00:00Z") });
    m.sendPush.mockResolvedValue("failed");
    expect(await (await call(good)).json()).toMatchObject({ reminders: 1, sent: 0, failed: 1 });
    expect(m.logDelete).toHaveBeenCalledWith({ where: { userId: "u1", eventId: "e1", kind: "event-day" } });
  });

  it("keeps the claim when the subscription is gone or the send succeeded", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-10T01:05:00Z"));
    seed({ allDay: true, startTime: new Date("2026-11-10T00:00:00Z"), endTime: new Date("2026-11-11T00:00:00Z") });
    m.sendPush.mockResolvedValue("gone");
    await call(good);
    expect(m.logDelete).not.toHaveBeenCalled();
  });

  it("does not send when another run already claimed the reminder", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-10T01:05:00Z"));
    seed({ allDay: true, startTime: new Date("2026-11-10T00:00:00Z"), endTime: new Date("2026-11-11T00:00:00Z") });
    m.logCreate.mockResolvedValue({ count: 0 });
    await call(good);
    expect(m.sendPush).not.toHaveBeenCalled();
  });

  it("claims superseded older kinds without sending them", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-10T09:45:00Z")); // 15 min before start
    seed({
      calendarName: "x",
      calendar: { name: "sale-ticket" },
      allDay: false,
      startTime: new Date("2026-11-10T10:00:00Z"),
      endTime: new Date("2026-11-10T12:00:00Z"),
    });
    expect(await (await call(good)).json()).toMatchObject({ reminders: 1, sent: 1 });
    expect(m.sendPush).toHaveBeenCalledTimes(1);
    expect(m.logCreate).toHaveBeenCalledWith({
      data: [{ userId: "u1", eventId: "e1", kind: "sale-1h" }],
      skipDuplicates: true,
    });
    expect(m.logCreate).toHaveBeenCalledWith({
      data: [{ userId: "u1", eventId: "e1", kind: "sale-15m" }],
      skipDuplicates: true,
    });
  });

  it("pages through all subscribed users in id order instead of capping", async () => {
    const mk = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ id: `u${i}`, pushSubscriptions: [], calendars: [], calendarMemberships: [], eventBookmarks: [] }));
    m.userFind.mockResolvedValueOnce(mk(200)).mockResolvedValueOnce(mk(5));
    const res = await call(good);
    expect((await res.json()).users).toBe(205);
    expect(m.userFind).toHaveBeenCalledTimes(2);
    expect(m.userFind.mock.calls[0][0].orderBy).toEqual({ id: "asc" });
    expect(m.userFind.mock.calls[1][0]).toMatchObject({ cursor: { id: "u199" }, skip: 1 });
  });

  describe("eligibility: sale + personal + bookmarked only", () => {
    const sub = [{ endpoint: "https://fcm.googleapis.com/a", p256dh: "p", auth: "a" }];
    // 09:05 HKT: every all-day event below is due an event-day reminder.
    const allDay = { allDay: true, startTime: new Date("2026-11-10T00:00:00Z"), endTime: new Date("2026-11-11T00:00:00Z"), location: null };
    const row = (id: string, calendarId: string, name: string) => ({ id, calendarId, title: id, calendar: { name }, ...allDay });

    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-11-10T01:05:00Z"));
    });

    it("pushes sale, personal and bookmarked Explorer events but not other Explorer events", async () => {
      m.userFind.mockResolvedValue([
        {
          id: "u1",
          pushSubscriptions: sub,
          calendars: [{ id: "personal", name: "Main", events: [] }],
          calendarMemberships: [
            { calendarId: "sale", calendar: { name: "sale-ticket" } },
            { calendarId: "explorer", calendar: { name: "event-explorer" } },
          ],
          eventBookmarks: [{ eventId: "bookmarked" }],
        },
      ]);
      m.eventFind.mockResolvedValue([
        row("mine", "personal", "Main"),
        row("sale-window", "sale", "sale-ticket"),
        row("bookmarked", "explorer", "event-explorer"),
        row("browsed", "explorer", "event-explorer"), // loaded for someone else's bookmark
      ]);

      expect(await (await call(good)).json()).toMatchObject({ reminders: 3, sent: 3 });
      const pushed = m.logCreate.mock.calls.map((c) => c[0].data[0].eventId).sort();
      expect(pushed).toEqual(["bookmarked", "mine", "sale-window"]);

      // The shared query only loads non-Explorer calendars plus bookmarked ids.
      const where = m.eventFind.mock.calls[0][0].where;
      expect(where.OR).toEqual([
        { calendarId: { in: ["personal", "sale"] } },
        { id: { in: ["bookmarked"] } },
      ]);
      expect(where.calendarId.in.sort()).toEqual(["explorer", "personal", "sale"]);
      expect(m.eventFind.mock.calls[0][0].take).toBe(5000);
    });

    it("treats the legacy event-reminders calendar as Explorer", async () => {
      m.userFind.mockResolvedValue([
        {
          id: "u1",
          pushSubscriptions: sub,
          calendars: [],
          calendarMemberships: [{ calendarId: "legacy", calendar: { name: "event-reminders" } }],
          eventBookmarks: [],
        },
      ]);
      expect(await (await call(good)).json()).toMatchObject({ reminders: 0 });
      // Nothing eligible: no personal/sale calendars and no bookmarks, so no event query at all.
      expect(m.eventFind).not.toHaveBeenCalled();
    });

    it("does not push one user's bookmark to another user", async () => {
      m.userFind.mockResolvedValue([
        {
          id: "u1",
          pushSubscriptions: sub,
          calendars: [],
          calendarMemberships: [{ calendarId: "explorer", calendar: { name: "event-explorer" } }],
          eventBookmarks: [{ eventId: "bookmarked" }],
        },
        {
          id: "u2",
          pushSubscriptions: sub,
          calendars: [],
          calendarMemberships: [{ calendarId: "explorer", calendar: { name: "event-explorer" } }],
          eventBookmarks: [],
        },
      ]);
      m.eventFind.mockResolvedValue([row("bookmarked", "explorer", "event-explorer")]);
      expect(await (await call(good)).json()).toMatchObject({ reminders: 1 });
      expect(m.logCreate).toHaveBeenCalledTimes(1);
      expect(m.logCreate.mock.calls[0][0].data[0]).toMatchObject({ userId: "u1", eventId: "bookmarked" });
    });

    it("skips a period event the user scheduled a visit for, but not for other users", async () => {
      const explorerMember = { calendarId: "explorer", calendar: { name: "event-explorer" } };
      m.userFind.mockResolvedValue([
        {
          id: "u1",
          pushSubscriptions: sub,
          calendars: [{ id: "personal", name: "Main", events: [{ sourceEventId: "period" }] }],
          calendarMemberships: [explorerMember],
          eventBookmarks: [{ eventId: "period" }, { eventId: "visit" }],
        },
        {
          id: "u2",
          pushSubscriptions: sub,
          calendars: [],
          calendarMemberships: [explorerMember],
          eventBookmarks: [{ eventId: "period" }],
        },
      ]);
      m.eventFind.mockResolvedValue([
        row("period", "explorer", "event-explorer"),
        row("visit", "personal", "Main"),
      ]);
      expect(await (await call(good)).json()).toMatchObject({ reminders: 2 });
      const pushed = m.logCreate.mock.calls.map((c) => `${c[0].data[0].userId}:${c[0].data[0].eventId}`).sort();
      expect(pushed).toEqual(["u1:visit", "u2:period"]);
    });

    it("only loads visits whose period overlaps the dispatch window", async () => {
      m.userFind.mockResolvedValue([]);
      await call(good);
      const visits = m.userFind.mock.calls[0][0].select.calendars.select.events;
      expect(visits.where.sourceEvent.startTime.lt).toEqual(new Date("2026-11-11T02:05:00Z"));
      expect(visits.where.sourceEvent.endTime.gt).toEqual(new Date("2026-11-08T13:05:00Z"));
    });

    it("only fetches bookmarks overlapping the dispatch window", async () => {
      m.userFind.mockResolvedValue([]);
      await call(good);
      const bm = m.userFind.mock.calls[0][0].select.eventBookmarks;
      expect(bm.where.event.startTime.lt).toEqual(new Date("2026-11-11T02:05:00Z"));
      expect(bm.where.event.endTime.gt).toEqual(new Date("2026-11-08T13:05:00Z"));
    });

    it("ignores bookmarks marked skipped (My ticket)", async () => {
      m.userFind.mockResolvedValue([]);
      await call(good);
      const bm = m.userFind.mock.calls[0][0].select.eventBookmarks;
      expect(bm.where.status).toEqual({ not: "skipped" });
    });
  });
});
