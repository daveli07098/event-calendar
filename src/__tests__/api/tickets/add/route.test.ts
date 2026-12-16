import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { prismaMock, setMockSession, mockSession, getMockSession, mockCalendar, mockEvent } from "../../../helpers";

// vi.mock must live in this file (not helpers.ts) so Vitest hoists it above the
// route import below — see the comment in helpers.ts for why.
vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(() => Promise.resolve(getMockSession())) }));

import { POST } from "@/app/api/tickets/add/route";

function makeReq(body: Record<string, unknown>) {
  return new NextRequest("http://localhost/api/tickets/add", { method: "POST", body: JSON.stringify(body) });
}

describe("POST /api/tickets/add — sale windows", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setMockSession(mockSession);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-17T04:00:00.000Z"));
    (prismaMock.calendar.findFirst as unknown as ReturnType<typeof vi.fn>).mockImplementation(async (args: { where: { name: { in?: string[] } | string } }) => {
      const name = typeof args.where.name === "string" ? args.where.name : args.where.name.in?.[0];
      return mockCalendar({ id: `cal-${name}`, name, userId: mockSession.user.id });
    });
    let n = 0;
    (prismaMock.event.create as unknown as ReturnType<typeof vi.fn>).mockImplementation(async (args: { data: Record<string, unknown> }) =>
      mockEvent({ id: `evt-${++n}`, ...args.data }));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("creates sale reminders only for windows that haven't ended (BABYMONSTER: all Sep 2026 presales are over)", async () => {
    const ticket = {
      title: 'BABYMONSTER "CHOOM" 世界巡迴演唱會 2027 香港站',
      date: "2027-01-09",
      time: "18:00",
      endDate: "2027-01-10",
      endTime: "21:00",
      venue: "亞洲國際博覽館 ARENA",
      location: null,
      description: null,
      ticketPrices: null,
      ticketPlatforms: ["Live Nation", "Trip.com", "Cityline"],
      saleDate: null,
      saleFirstDate: null,
      sourceUrl: "https://timable.com/hk/zh/event/6a015d84b4b2e9056dd5dcc3/BABYMONSTER",
      sourceTimezone: "+08:00",
      saleDates: [
        { date: "2026-09-22", time: "11:00", label: "MONSTIEZ MEMBERSHIP (GLOBAL) 優先訂票 會員優先發售" },
        { date: "2026-09-24", time: "11:00", label: "購票通 Cityline 公開發售 2026-09-24" },
        { date: "2026-12-17", time: "11:00", label: "Today's sale (open until 23:59)" },
        { date: "2026-12-20", time: "10:00", label: "Future presale" },
      ],
    };
    const res = await POST(makeReq({ ticket, tzOffsetMinutes: -480 }));
    expect(res.status).toBe(200);
    const json = await res.json();

    const titles = prismaMock.event.create.mock.calls.map(([a]) => String(a.data.title));
    expect(titles.filter((t) => t.includes("Cityline") || t.includes("MONSTIEZ"))).toEqual([]);
    expect(titles.some((t) => t.includes("Today's sale"))).toBe(true);
    expect(titles.some((t) => t.includes("Future presale"))).toBe(true);
    expect(json.saleEventIds).toHaveLength(2);
    // The main event's description still lists every window, ended ones included.
    expect(String(prismaMock.event.create.mock.calls[0][0].data.description)).toContain("購票通 Cityline 公開發售 2026-09-24");
  });
});
