import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({ userFind: vi.fn(), eventFind: vi.fn() }));
vi.mock("@/lib/prisma", () => ({
  prisma: { user: { findUnique: m.userFind }, event: { findMany: m.eventFind } },
}));

import { GET } from "@/app/api/feed/[token]/route";

const call = (token: string) =>
  GET(new NextRequest(`http://localhost/api/feed/${token}`), { params: Promise.resolve({ token }) });

describe("GET /api/feed/[token]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.userFind.mockResolvedValue({ id: "u1" });
    m.eventFind.mockResolvedValue([]);
  });

  it("returns 404 for an unknown token", async () => {
    m.userFind.mockResolvedValue(null);
    expect((await call("nope.ics")).status).toBe(404);
    expect(m.eventFind).not.toHaveBeenCalled();
  });

  it("excludes non-bookmarked Explorer events (both names) but keeps sale, personal and bookmarked", async () => {
    await call("tok.ics");
    expect(m.userFind).toHaveBeenCalledWith({ where: { feedToken: "tok" }, select: { id: true } });
    const where = m.eventFind.mock.calls[0][0].where;
    // Access is unchanged: owned visible calendars or memberships.
    expect(where.calendar).toEqual({
      OR: [
        { userId: "u1", isVisible: true },
        { members: { some: { userId: "u1" } } },
      ],
    });
    // Eligibility: anything off the Explorer, or bookmarked by this user.
    expect(where.OR).toEqual([
      { calendar: { name: { notIn: ["event-explorer", "event-reminders"] } } },
      { bookmarks: { some: { userId: "u1", status: { not: "skipped" } } } },
    ]);
  });

  it("a skipped bookmark does not pull an Explorer event into the feed", async () => {
    await call("tok");
    const bookmarkClause = m.eventFind.mock.calls[0][0].where.OR[1];
    expect(bookmarkClause.bookmarks.some.status).toEqual({ not: "skipped" });
  });

  it("drops period events the user scheduled a visit for on their own visible calendar", async () => {
    await call("tok");
    const where = m.eventFind.mock.calls[0][0].where;
    expect(where.NOT).toEqual({ visits: { some: { calendar: { userId: "u1", isVisible: true } } } });
  });

  it("renders the returned events with alarms", async () => {
    m.eventFind.mockResolvedValue([
      {
        id: "e1",
        title: "Bookmarked gig",
        description: null,
        location: null,
        startTime: new Date("2026-11-10T12:00:00Z"),
        endTime: new Date("2026-11-10T14:00:00Z"),
        allDay: false,
        createdAt: new Date("2026-11-01T00:00:00Z"),
        updatedAt: new Date("2026-11-01T00:00:00Z"),
        calendar: { name: "event-explorer" },
      },
    ]);
    const res = await call("tok");
    expect(res.headers.get("Content-Type")).toContain("text/calendar");
    const body = await res.text();
    expect(body).toContain("SUMMARY:Bookmarked gig");
    expect(body).toContain("BEGIN:VALARM");
  });
});
