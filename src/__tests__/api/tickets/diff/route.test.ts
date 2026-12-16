import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import {
  prismaMock,
  setMockSession,
  mockSession,
  getMockSession,
  mockCalendar,
  mockEvent,
} from "../../../helpers";

// vi.mock must live in this file (not helpers.ts) so Vitest hoists it above the
// route import below — see the comment in helpers.ts for why.
vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(() => Promise.resolve(getMockSession())) }));

import { POST } from "@/app/api/tickets/diff/route";

const TICKET_URL = "https://www.livenationhip.co.jp/some-show";

const baseTicket = {
  title: "Test Show",
  date: "2026-07-31",
  time: "12:00", // venue wall-clock (JST) as freshly scraped — unchanged either way
  venue: "Test Venue",
  location: "Test City",
  description: "A great show",
  ticketPrices: null,
  ticketPlatforms: null,
  saleDate: null,
  saleFirstDate: null,
  saleDates: null,
  sourceUrl: TICKET_URL,
  category: null,
  sourceTimezone: "+09:00" as string | null,
};

function makeReq(body: Record<string, unknown>) {
  return new NextRequest("http://localhost/api/tickets/diff", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

describe("POST /api/tickets/diff — venue-timezone-aware comparison", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setMockSession(mockSession);
    prismaMock.calendar.findMany.mockResolvedValue([mockCalendar({ id: "cal-1", name: "event-explorer" })]);
  });

  it("acceptance criterion: an already-corrupted stored instant (04:00Z, should be 03:00Z for 12:00 JST) is surfaced as a real change, not 'no change'", async () => {
    // Corrupted row: 12:00 was interpreted in the client's HKT (+08:00) instead
    // of the venue's JST (+09:00) → stored as 04:00Z instead of the correct 03:00Z.
    const corruptedEvent = {
      ...mockEvent({
        id: "evt-1",
        calendarId: "cal-1",
        startTime: new Date("2026-07-31T04:00:00.000Z"),
        description: `A great show\n\nTicket URL: ${TICKET_URL}`,
      }),
      calendar: mockCalendar({ id: "cal-1", name: "event-explorer" }),
    };
    prismaMock.event.findMany.mockResolvedValue([corruptedEvent]);

    const res = await POST(
      makeReq({ url: TICKET_URL, ticket: baseTicket, tzOffsetMinutes: -480 })
    );

    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.hasChanges).toBe(true);
    const timeChange = json.changes.find((c: { field: string }) => c.field === "time");
    expect(timeChange).toBeDefined();
    // Stored 04:00Z read back in the venue's zone (+09:00) is 13:00 — visibly
    // different from the freshly-scraped 12:00, so the discrepancy is exposed
    // and the user can repair it by re-syncing (Apply → update route, Cause B fix).
    expect(timeChange.oldValue).toBe("13:00");
    expect(timeChange.newValue).toBe("12:00");
  });

  it("false-positive fix: a correctly-stored non-HK (JST) event reports NO change on sync", async () => {
    // Correctly stored: 12:00 JST == 03:00Z.
    const correctEvent = {
      ...mockEvent({
        id: "evt-2",
        calendarId: "cal-1",
        startTime: new Date("2026-07-31T03:00:00.000Z"),
        description: `A great show\n\nTicket URL: ${TICKET_URL}`,
      }),
      calendar: mockCalendar({ id: "cal-1", name: "event-explorer" }),
    };
    prismaMock.event.findMany.mockResolvedValue([correctEvent]);

    const res = await POST(
      makeReq({ url: TICKET_URL, ticket: baseTicket, tzOffsetMinutes: -480 })
    );

    expect(res.status).toBe(200);
    const json = await res.json();
    const timeChange = json.changes.find((c: { field: string }) => c.field === "time");
    expect(timeChange).toBeUndefined();
    expect(json.hasChanges).toBe(false);
  });

  it("falls back to the client's tzOffsetMinutes when sourceTimezone is unknown (no regression)", async () => {
    const event = {
      ...mockEvent({
        id: "evt-3",
        calendarId: "cal-1",
        startTime: new Date("2026-07-31T04:00:00.000Z"), // 12:00 HKT
        description: `A great show\n\nTicket URL: ${TICKET_URL}`,
      }),
      calendar: mockCalendar({ id: "cal-1", name: "event-explorer" }),
    };
    prismaMock.event.findMany.mockResolvedValue([event]);

    // sourceUrl (used for the domain/title fallback) must itself be genuinely
    // unresolvable here — reusing TICKET_URL (a .co.jp domain) would no longer
    // exercise "unknown", now that the route re-derives from the domain too.
    // `url`/the stored event's "Ticket URL:" line stay on TICKET_URL so the
    // lookup still matches; only the ticket's own sourceUrl changes.
    const ticketNoTz = {
      ...baseTicket,
      time: "12:00",
      sourceTimezone: null,
      sourceUrl: "https://www.some-random-ticket-site.com/event/1",
    };
    const res = await POST(
      makeReq({ url: TICKET_URL, ticket: ticketNoTz, tzOffsetMinutes: -480 })
    );

    const json = await res.json();
    const timeChange = json.changes.find((c: { field: string }) => c.field === "time");
    expect(timeChange).toBeUndefined();
    expect(json.hasChanges).toBe(false);
  });
});

describe("POST /api/tickets/diff — missing performance slots", () => {
  const slotTicket = {
    ...baseTicket,
    date: "2026-12-24",
    time: "18:00",
    sourceTimezone: "+08:00" as string | null,
    slots: [
      { date: "2026-12-24", endDate: "2026-12-27", time: "18:00", endTime: "21:00", label: "Dec 24–27" },
      { date: "2026-12-31", endDate: null, time: "18:00", endTime: "21:00", label: "Dec 31" },
    ],
  };

  /** One stored performance event, 18:00–21:00 HKT on the given day (+08:00 → 10:00Z–13:00Z). */
  function perfEvent(id: string, day: string, endDay = day) {
    return {
      ...mockEvent({
        id,
        calendarId: "cal-1",
        startTime: new Date(`${day}T10:00:00.000Z`),
        endTime: new Date(`${endDay}T13:00:00.000Z`),
        description: `A great show\n\nTicket URL: ${TICKET_URL}`,
      }),
      calendar: mockCalendar({ id: "cal-1", name: "event-explorer" }),
    };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    setMockSession(mockSession);
    prismaMock.calendar.findMany.mockResolvedValue([mockCalendar({ id: "cal-1", name: "event-explorer" })]);
  });

  it("reports the nights missing from a run when only Dec 24 and Dec 31 were added", async () => {
    prismaMock.event.findMany.mockResolvedValue([
      perfEvent("evt-24", "2026-12-24"),
      perfEvent("evt-31", "2026-12-31"),
    ]);
    const res = await POST(makeReq({ url: TICKET_URL, ticket: slotTicket, tzOffsetMinutes: -480 }));
    const json = await res.json();
    expect(json.hasExisting).toBe(true);
    expect(json.eventCalendarId).toBe("cal-1");
    expect(json.missingSlots).toEqual([
      // Relabelled for the nights actually missing, not the slot it was split from.
      { date: "2026-12-25", endDate: "2026-12-27", time: "18:00", endTime: "21:00", label: "Dec 25–Dec 27 · 18:00–21:00" },
    ]);
  });

  it("returns no missing slots when every night is already covered", async () => {
    prismaMock.event.findMany.mockResolvedValue([
      perfEvent("evt-run", "2026-12-24", "2026-12-27"),
      perfEvent("evt-31", "2026-12-31"),
    ]);
    const res = await POST(makeReq({ url: TICKET_URL, ticket: slotTicket, tzOffsetMinutes: -480 }));
    const json = await res.json();
    expect(json.missingSlots).toEqual([]);
  });
});

// Real page (timable.com BABYMONSTER "CHOOM" 2027 香港站): an add-on Jan 8 night was
// announced after the user stored the Jan 9–10 run. The scrape's first slot (and so
// ticket.date/time) is Jan 8 20:00 — comparing against it proposed moving the stored
// run to Jan 8.
describe("POST /api/tickets/diff — multi-slot page with an added night (BABYMONSTER)", () => {
  const BM_URL = "https://timable.com/hk/zh/event/6a015d84b4b2e9056dd5dcc3/BABYMONSTER";
  const bmTicket = {
    ...baseTicket,
    title: 'BABYMONSTER "CHOOM" 世界巡迴演唱會 2027 香港站',
    sourceUrl: BM_URL,
    date: "2027-01-08",
    time: "20:00",
    endDate: "2027-01-10",
    endTime: "21:00",
    venue: "亞洲國際博覽館 ARENA",
    sourceTimezone: "+08:00" as string | null,
    // Raw Timable ticketing[] window labels, as older scrapes / stale clients still send them.
    ticketPlatforms: [
      "MONSTIEZ MEMBERSHIP (GLOBAL) 優先訂票",
      "滙豐Mastercard 優先訂票 HSBC Mastercard",
      "Trip.com 搶先訂票 Trip.com Presale",
      "Live Nation 會員優先訂票 Live Nation Members Presale",
      "購票通 Cityline",
    ],
    slots: [
      { date: "2027-01-08", endDate: null, time: "20:00", endTime: "23:00", label: "Jan 8 · 20:00–23:00" },
      { date: "2027-01-09", endDate: "2027-01-10", time: "18:00", endTime: "21:00", label: "Jan 9–Jan 10 · 18:00–21:00" },
    ],
  };

  /** Stored Jan 9–10 run at 20:00 HKT (12:00Z), ending Jan 10 22:00 HKT (14:00Z). */
  function storedRun(description = `x\n\nVenue: 亞洲國際博覽館 ARENA\n\nTicket URL: ${BM_URL}`) {
    return {
      ...mockEvent({
        id: "evt-run",
        calendarId: "cal-1",
        startTime: new Date("2027-01-09T12:00:00.000Z"),
        endTime: new Date("2027-01-10T14:00:00.000Z"),
        description,
      }),
      calendar: mockCalendar({ id: "cal-1", name: "event-explorer" }),
    };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    setMockSession(mockSession);
    prismaMock.calendar.findMany.mockResolvedValue([mockCalendar({ id: "cal-1", name: "event-explorer" })]);
  });

  it("compares the stored run against the slot covering it: no date change, time 20:00 → 18:00, Jan 8 missing", async () => {
    prismaMock.event.findMany.mockResolvedValue([storedRun()]);
    const res = await POST(makeReq({ url: BM_URL, ticket: bmTicket, tzOffsetMinutes: -480 }));
    const json = await res.json();

    const byField = (f: string) => json.changes.find((c: { field: string }) => c.field === f);
    expect(byField("date")).toBeUndefined();
    expect(byField("time")).toMatchObject({ oldValue: "20:00", newValue: "18:00" });
    expect(byField("endTime")).toMatchObject({ oldValue: "22:00", newValue: "21:00" });
    expect(json.missingSlots).toEqual([
      { date: "2027-01-08", endDate: null, time: "20:00", endTime: "23:00", label: "Jan 8 · 20:00–23:00" },
    ]);
  });

  it("still diffs the stale Jan 9–10 run after the added Jan 8 night has been stored", async () => {
    const jan8 = {
      ...storedRun(),
      id: "evt-jan8",
      startTime: new Date("2027-01-08T12:00:00.000Z"), // 20:00 HKT
      endTime: new Date("2027-01-08T15:00:00.000Z"), // 23:00 HKT
    };
    prismaMock.event.findMany.mockResolvedValue([jan8, storedRun()]);
    const json = await (await POST(makeReq({ url: BM_URL, ticket: bmTicket, tzOffsetMinutes: -480 }))).json();
    expect(json.eventId).toBe("evt-run");
    expect(json.changes.find((c: { field: string }) => c.field === "date")).toBeUndefined();
    expect(json.changes.find((c: { field: string }) => c.field === "time")).toMatchObject({ oldValue: "20:00", newValue: "18:00" });
    expect(json.missingSlots).toEqual([]);
  });

  it("reports no date/time change when the stored run already matches its slot", async () => {
    const matching = {
      ...storedRun(),
      startTime: new Date("2027-01-09T10:00:00.000Z"), // 18:00 HKT
      endTime: new Date("2027-01-10T13:00:00.000Z"), // 21:00 HKT
    };
    prismaMock.event.findMany.mockResolvedValue([matching]);
    const json = await (await POST(makeReq({ url: BM_URL, ticket: bmTicket, tzOffsetMinutes: -480 }))).json();
    const fields = json.changes.map((c: { field: string }) => c.field);
    expect(fields).not.toContain("date");
    expect(fields).not.toContain("time");
    expect(fields).not.toContain("endTime");
  });

  it("lists sale platforms as a clean, deduped platform list (not presale window labels)", async () => {
    prismaMock.event.findMany.mockResolvedValue([storedRun()]);
    const json = await (await POST(makeReq({ url: BM_URL, ticket: bmTicket, tzOffsetMinutes: -480 }))).json();
    const platforms = json.changes.find((c: { field: string }) => c.field === "ticketPlatforms");
    expect(platforms).toMatchObject({ oldValue: null, newValue: "Trip.com / Live Nation / Cityline" });
  });

  it("does not flag platforms when the stored list only differs by label wording or order", async () => {
    prismaMock.event.findMany.mockResolvedValue([
      storedRun(`x\n\n售票平台 Platforms: Cityline, Live Nation, Trip.com\n\nTicket URL: ${BM_URL}`),
    ]);
    const json = await (await POST(makeReq({ url: BM_URL, ticket: bmTicket, tzOffsetMinutes: -480 }))).json();
    expect(json.changes.find((c: { field: string }) => c.field === "ticketPlatforms")).toBeUndefined();
  });

  it("does not flag prices that only differ in order or spacing", async () => {
    prismaMock.event.findMany.mockResolvedValue([
      storedRun(`x\n\n門票票價 Ticket Prices: HK$999 / HK$2,299\n\nTicket URL: ${BM_URL}`),
    ]);
    const ticket = { ...bmTicket, ticketPrices: ["HK$2,299", "HK$ 999"] };
    const json = await (await POST(makeReq({ url: BM_URL, ticket, tzOffsetMinutes: -480 }))).json();
    expect(json.changes.find((c: { field: string }) => c.field === "ticketPrices")).toBeUndefined();
  });

  it("keeps the legacy date comparison when no slot overlaps the stored event", async () => {
    const moved = { ...storedRun(), startTime: new Date("2027-01-05T12:00:00.000Z"), endTime: new Date("2027-01-05T14:00:00.000Z") };
    prismaMock.event.findMany.mockResolvedValue([moved]);
    const json = await (await POST(makeReq({ url: BM_URL, ticket: bmTicket, tzOffsetMinutes: -480 }))).json();
    expect(json.changes.find((c: { field: string }) => c.field === "date")).toMatchObject({
      oldValue: "2027-01-05",
      newValue: "2027-01-08",
    });
  });
});

// BABYMONSTER sale windows: the Sep 2026 presales are all over by the rescan, and
// older scrapes stored labels without the date suffix / with raw ticketingType.
describe("POST /api/tickets/diff — BABYMONSTER sale windows", () => {
  const BM_URL = "https://timable.com/hk/zh/event/6a015d84b4b2e9056dd5dcc3/BABYMONSTER";
  const CL = "購票通 Cityline 公開發售";
  const windows = [
    { date: "2026-09-22", time: "11:00", endDate: null, endTime: null, label: "MONSTIEZ MEMBERSHIP (GLOBAL) 優先訂票 會員優先發售" },
    { date: "2026-09-24", time: "11:00", endDate: null, endTime: null, label: `${CL} 2026-09-24` },
    { date: "2026-09-25", time: "11:00", endDate: null, endTime: null, label: `${CL} 2026-09-25` },
    { date: "2026-09-29", time: "12:00", endDate: null, endTime: null, label: `${CL} 2026-09-29` },
  ];
  const ticket = {
    ...baseTicket,
    sourceUrl: BM_URL,
    date: "2027-01-09",
    time: "18:00",
    sourceTimezone: "+08:00" as string | null,
    saleDates: windows,
  };

  const perf = {
    ...mockEvent({
      id: "evt-run",
      calendarId: "cal-1",
      startTime: new Date("2027-01-09T10:00:00.000Z"),
      endTime: new Date("2027-01-10T13:00:00.000Z"),
      description: `x\n\nTicket URL: ${BM_URL}`,
    }),
    calendar: mockCalendar({ id: "cal-1", name: "event-explorer" }),
  };
  const saleEvent = (id: string, label: string, start: string, end: string) => ({
    ...mockEvent({
      id,
      calendarId: "cal-sale",
      title: `⭐ ${label}: BABYMONSTER`,
      startTime: new Date(start),
      endTime: new Date(end),
      description: `Ticket URL: ${BM_URL}`,
    }),
    calendar: mockCalendar({ id: "cal-sale", name: "sale-ticket" }),
  });

  beforeEach(() => {
    vi.clearAllMocks();
    setMockSession(mockSession);
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-17T04:00:00.000Z"));
    prismaMock.calendar.findMany.mockResolvedValue([mockCalendar({ id: "cal-1", name: "event-explorer" })]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("does not propose sale windows that already ended as (new)", async () => {
    prismaMock.event.findMany.mockResolvedValue([perf]);
    const json = await (await POST(makeReq({ url: BM_URL, ticket, tzOffsetMinutes: -480 }))).json();
    expect(json.changes.filter((c: { field: string }) => c.field.startsWith("saleWin::"))).toEqual([]);
  });

  it("still proposes a window that hasn't ended yet", async () => {
    prismaMock.event.findMany.mockResolvedValue([perf]);
    const future = { ...ticket, saleDates: [...windows, { date: "2026-12-20", time: "10:00", endDate: null, endTime: null, label: "Extra show presale" }] };
    const json = await (await POST(makeReq({ url: BM_URL, ticket: future, tzOffsetMinutes: -480 }))).json();
    expect(json.changes.map((c: { label: string }) => c.label)).toContain("Extra show presale (new)");
  });

  it("matches events stored under old labels (raw ticketingType, merged Cityline range) — no duplicates", async () => {
    prismaMock.event.findMany.mockResolvedValue([
      perf,
      saleEvent("old-monstiez", "MONSTIEZ MEMBERSHIP (GLOBAL) 優先訂票 memberOrder", "2026-09-22T03:00:00.000Z", "2026-09-22T15:59:00.000Z"),
      saleEvent("old-cityline", CL, "2026-09-24T03:00:00.000Z", "2026-09-29T04:00:00.000Z"),
    ]);
    // Even with "now" before the sales, matched windows must not read as new.
    vi.setSystemTime(new Date("2026-09-01T00:00:00.000Z"));
    const json = await (await POST(makeReq({ url: BM_URL, ticket, tzOffsetMinutes: -480 }))).json();

    expect(json.saleEventIds["MONSTIEZ MEMBERSHIP (GLOBAL) 優先訂票 會員優先發售"]).toBe("old-monstiez");
    expect(json.saleEventIds[`${CL} 2026-09-24`]).toBe("old-cityline");
    const saleChanges = json.changes.filter((c: { field: string }) => c.field.startsWith("saleWin::"));
    // Sep 22 / Sep 24 match their stored events on the same date → no change; the
    // separate Sep 25 / Sep 29 sales are genuinely new.
    expect(saleChanges.map((c: { label: string }) => c.label)).toEqual([`${CL} 2026-09-25 (new)`, `${CL} 2026-09-29 (new)`]);
  });
});
