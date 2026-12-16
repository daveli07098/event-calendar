import { describe, it, expect, vi, beforeEach } from "vitest";

const prismaMock = vi.hoisted(() => ({
  user: { findUnique: vi.fn() },
  event: { findMany: vi.fn() },
  eventBookmark: { findMany: vi.fn() },
  note: { findMany: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));

import { loadHomeData } from "@/lib/agenda-data";

const NOW = new Date("2026-10-26T02:00:00Z");

function row(id: string, calendarName: string, start: string, days = 0) {
  const startTime = new Date(start);
  return {
    id,
    title: id,
    startTime,
    endTime: new Date(startTime.getTime() + (days || 1 / 12) * 86_400_000),
    allDay: false,
    category: null,
    location: null,
    calendarId: `cal-${calendarName}`,
    calendar: { name: calendarName, color: "#123456" },
  };
}

type Where = { sourceEventId?: unknown; id?: unknown; calendar?: { AND?: { name?: unknown }[] } };

beforeEach(() => {
  vi.clearAllMocks();
  prismaMock.user.findUnique.mockResolvedValue({ name: "Dave", themeSettings: null });
  prismaMock.note.findMany.mockResolvedValue([]);
  const period = row("period", "event-explorer", "2026-10-20T02:00:00Z", 30);
  const other = row("other", "event-explorer", "2026-10-27T02:00:00Z");
  const visit = row("visit", "My Calendar", "2026-10-28T02:00:00Z");
  const sale = { ...row("sale", "sale-ticket", "2026-10-30T02:00:00Z"), description: "Ticket URL: https://www.cityline.com/x" };
  prismaMock.event.findMany.mockImplementation(({ where }: { where: Where }) => {
    if (where.sourceEventId) return Promise.resolve([{ sourceEventId: "period" }]);
    if (where.id) return Promise.resolve([{ id: "sale", description: "Ticket URL: https://www.cityline.com/x" }]);
    const nameFilter = where.calendar?.AND?.[1]?.name;
    if (nameFilter === "sale-ticket") return Promise.resolve([sale]); // sale query
    if (nameFilter && "notIn" in (nameFilter as object)) return Promise.resolve([period, visit]); // personal (period as if shared privately)
    return Promise.resolve([period, other]); // Explorer strip query
  });
  prismaMock.eventBookmark.findMany.mockImplementation(({ where }: { where: { status?: unknown } }) => {
    if (where.status === "got") {
      // "Tickets I hold" query: Decimal columns arrive as objects.
      return Promise.resolve([
        { status: "got", pricePaid: { toString: () => "880.50" }, quantity: 2, currency: "HKD" },
        { status: "got", pricePaid: null, quantity: null, currency: null },
        { status: "got", pricePaid: { toString: () => "50" }, quantity: 1, currency: "USD" },
      ]);
    }
    return Promise.resolve([
      { countdown: true, status: "want", event: period },
      { countdown: false, status: "got", event: visit },
    ]);
  });
});

describe("loadHomeData", () => {
  it("tags each event with its calendar kind", async () => {
    const data = await loadHomeData("user-1", NOW);
    expect(data.events.map((e) => [e.id, e.kind])).toEqual([
      ["visit", "personal"],
      ["sale", "sale"],
    ]);
    expect(data.events.find((e) => e.id === "sale")?.isSale).toBe(true);
  });

  it("hides a period event the user scheduled a visit for, but keeps the visit", async () => {
    const data = await loadHomeData("user-1", NOW);
    expect(data.explorer.map((e) => e.id)).toEqual(["other"]);
    expect(data.events.map((e) => e.id)).not.toContain("period");
    expect(data.bookmarks.map((b) => b.event.id)).toEqual(["visit"]);

    const visitQuery = prismaMock.event.findMany.mock.calls.find(([a]) => a.where.sourceEventId);
    expect(visitQuery?.[0]).toEqual({
      where: {
        sourceEventId: { not: null },
        calendar: { userId: "user-1" },
        sourceEvent: { endTime: { gte: new Date(NOW.getTime() - 86_400_000) } },
      },
      select: { sourceEventId: true },
    });
  });

  it("excludes skipped bookmarks from Reminders and carries the status", async () => {
    const data = await loadHomeData("user-1", NOW);
    const reminderQuery = prismaMock.eventBookmark.findMany.mock.calls.find(([a]) => a.where.status !== "got");
    expect(reminderQuery?.[0].where.status).toEqual({ not: "skipped" });
    expect(data.bookmarks.map((b) => [b.event.id, b.status])).toEqual([["visit", "got"]]);
  });

  it("sums got tickets across all future events, per currency", async () => {
    const data = await loadHomeData("user-1", NOW);
    const ticketQuery = prismaMock.eventBookmark.findMany.mock.calls.find(([a]) => a.where.status === "got");
    expect(ticketQuery?.[0].where.event.endTime).toEqual({ gte: NOW });
    expect(ticketQuery?.[0].where.event.startTime).toBeUndefined(); // not limited to the agenda window
    expect(data.tickets).toEqual({
      count: 4,
      totals: [{ currency: "HKD", amount: 1761 }, { currency: "USD", amount: 50 }],
    });
  });

  it("loads description only for sale queries and sale bookmarks", async () => {
    await loadHomeData("user-1", NOW);
    const selects = prismaMock.event.findMany.mock.calls.map(([a]) => a);
    const saleQ = selects.find((a) => a.where.calendar?.AND?.[1]?.name === "sale-ticket");
    expect(saleQ?.select.description).toBe(true);
    const lean = selects.filter((a) => a.select && a !== saleQ && !a.where.sourceEventId && !a.where.id);
    expect(lean.length).toBe(2); // personal + Explorer
    for (const a of lean) expect(a.select.description).toBeUndefined();
    const bm = prismaMock.eventBookmark.findMany.mock.calls.find(([a]) => a.where.status !== "got");
    expect(bm?.[0].select.event.select.description).toBeUndefined();
  });

  it("keeps ticketUrl/salePlatform for sale rows", async () => {
    const data = await loadHomeData("user-1", NOW);
    expect(data.events.find((e) => e.id === "sale")?.ticketUrl).toBe("https://www.cityline.com/x");
  });
});
