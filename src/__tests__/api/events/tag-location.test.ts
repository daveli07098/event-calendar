import { describe, it, expect, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { setMockSession, mockSession, getMockSession } from "../../helpers";

const prismaMock = vi.hoisted(() => ({
  calendar: { findMany: vi.fn() },
  calendarMember: { findMany: vi.fn() },
  event: { findMany: vi.fn(), update: vi.fn() },
}));

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(() => Promise.resolve(getMockSession())) }));

import { GET } from "@/app/api/events/tag-location/route";

const req = () => new NextRequest("http://localhost/api/events/tag-location");
const DAY = 24 * 60 * 60 * 1000;

describe("GET /api/events/tag-location", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setMockSession(mockSession);
    prismaMock.calendar.findMany.mockResolvedValue([{ id: "cal-1" }]);
    prismaMock.calendarMember.findMany.mockResolvedValue([]);
  });

  it("returns 401 when not authenticated", async () => {
    setMockSession(null);
    const res = await GET(req());
    expect(res.status).toBe(401);
  });

  it("counts upcoming events per category and ticket sales separately", async () => {
    const future = new Date(Date.now() + DAY);
    const past = new Date(Date.now() - DAY);
    const ev = (category: string | null, endTime: Date, cal = "event-explorer") => ({
      id: Math.random().toString(36),
      title: "Show",
      location: null,
      category,
      endTime,
      calendar: { name: cal },
    });
    prismaMock.event.findMany.mockResolvedValue([
      ev("concert", future),
      ev("concert", future),
      ev("concert", past), // ended — not counted for the quick filter
      ev("concert", future, "sale-ticket"), // a sale window, counted as a sale only
      ev("ticket", future), // legacy ticket category folds into sales
      ev("anime", future),
      ev("anime", future, "event-reminders"), // legacy Explorer name still counts
      ev("concert", future, "Personal"), // personal events never feed category chips
      ev(null, future),
    ]);

    const res = await GET(req());
    const body = await res.json();
    expect(body.categoryCounts).toEqual({ concert: 2, anime: 2 });
    expect(body.salesCount).toBe(2);
    expect(body.total).toBe(9);
  });
});
