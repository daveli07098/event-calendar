import { describe, it, expect, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import {
  prismaMock,
  setMockSession,
  mockSession,
  getMockSession,
  mockCalendar,
  mockEvent,
} from "../../../helpers";

vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(() => Promise.resolve(getMockSession())) }));

import { GET, POST } from "@/app/api/events/[id]/visit/route";

const makeParams = (id: string) => ({ params: Promise.resolve({ id }) });

// A 10-day exhibition on the shared Explorer calendar the user is a viewer of.
const period = mockEvent({
  id: "period-1",
  calendarId: "explorer",
  title: "Pop-up Store",
  location: "Hong Kong, Harbour City",
  category: "popup",
  startTime: new Date("2026-12-10T00:00:00.000Z"),
  endTime: new Date("2026-12-20T00:00:00.000Z"),
  allDay: true,
});

function withViewerCalendar(event: ReturnType<typeof mockEvent>) {
  return {
    ...event,
    calendar: { ...mockCalendar({ id: event.calendarId as string, userId: "admin", name: "event-explorer" }), members: [{ role: "viewer" }] },
  };
}

function post(body: unknown) {
  return new NextRequest("http://localhost/api/events/period-1/visit", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

const validBody = {
  start: "2026-12-15T02:00:00.000Z", // 10:00 HKT
  end: "2026-12-15T04:00:00.000Z",
  timeZone: "Asia/Hong_Kong",
};

describe("/api/events/:id/visit", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setMockSession(mockSession);
  });

  it("POST returns 401 when not authenticated", async () => {
    setMockSession(null);
    const res = await POST(post(validBody), makeParams("period-1"));
    expect(res.status).toBe(401);
  });

  it("POST returns 404 when the period is not readable", async () => {
    prismaMock.event.findUnique.mockResolvedValue(null);
    const res = await POST(post(validBody), makeParams("period-1"));
    expect(res.status).toBe(404);
  });

  it("POST rejects end <= start", async () => {
    const res = await POST(post({ ...validBody, end: validBody.start }), makeParams("period-1"));
    expect(res.status).toBe(400);
  });

  it("POST rejects a date outside the period", async () => {
    prismaMock.event.findUnique.mockResolvedValue(withViewerCalendar(period));
    const res = await POST(
      post({ ...validBody, start: "2026-12-25T02:00:00.000Z", end: "2026-12-25T04:00:00.000Z" }),
      makeParams("period-1"),
    );
    expect(res.status).toBe(400);
    expect(prismaMock.event.create).not.toHaveBeenCalled();
  });

  it("POST rejects single-day events", async () => {
    prismaMock.event.findUnique.mockResolvedValue(
      withViewerCalendar(mockEvent({ ...period, startTime: new Date("2026-12-15T01:00:00Z"), endTime: new Date("2026-12-15T05:00:00Z"), allDay: false })),
    );
    const res = await POST(post(validBody), makeParams("period-1"));
    expect(res.status).toBe(400);
  });

  it("POST creates a bookmarked visit in the user's default calendar", async () => {
    prismaMock.event.findUnique.mockResolvedValue(withViewerCalendar(period));
    prismaMock.event.findFirst.mockResolvedValue(null);
    prismaMock.calendar.findMany.mockResolvedValue([
      { id: "sale", name: "sale-ticket", isDefault: false, isSiteShared: false },
      { id: "mine", name: "Personal", isDefault: true, isSiteShared: false },
    ] as never);
    const created = mockEvent({ id: "visit-1", calendarId: "mine", sourceEventId: "period-1" });
    prismaMock.event.create.mockResolvedValue(created);

    const res = await POST(post(validBody), makeParams("period-1"));
    expect(res.status).toBe(201);
    expect((await res.json()).id).toBe("visit-1");
    const data = prismaMock.event.create.mock.calls[0][0].data as Record<string, unknown>;
    expect(data).toMatchObject({
      calendarId: "mine",
      title: "Pop-up Store",
      location: "Hong Kong, Harbour City",
      category: "popup",
      sourceEventId: "period-1",
      allDay: false,
      bookmarks: { create: { userId: "user-1" } },
    });
    expect(prismaMock.calendar.create).not.toHaveBeenCalled();
  });

  it("POST creates 'My Calendar' when the user owns no personal calendar", async () => {
    prismaMock.event.findUnique.mockResolvedValue(withViewerCalendar(period));
    prismaMock.event.findFirst.mockResolvedValue(null);
    prismaMock.calendar.findMany.mockResolvedValue([
      { id: "exp", name: "event-explorer", isDefault: true, isSiteShared: false },
    ] as never);
    prismaMock.calendar.create.mockResolvedValue({ id: "new-cal" } as never);
    prismaMock.event.create.mockResolvedValue(mockEvent({ id: "visit-1", calendarId: "new-cal" }));

    const res = await POST(post(validBody), makeParams("period-1"));
    expect(res.status).toBe(201);
    expect(prismaMock.calendar.create.mock.calls[0][0].data).toMatchObject({ name: "My Calendar", isDefault: true });
    expect((prismaMock.event.create.mock.calls[0][0].data as Record<string, unknown>).calendarId).toBe("new-cal");
  });

  it("POST returns 409 with the existing visit on a duplicate", async () => {
    prismaMock.event.findUnique.mockResolvedValue(withViewerCalendar(period));
    prismaMock.event.findFirst.mockResolvedValue(mockEvent({ id: "visit-1", sourceEventId: "period-1" }));
    const res = await POST(post(validBody), makeParams("period-1"));
    expect(res.status).toBe(409);
    const json = await res.json();
    expect(json.visitId).toBe("visit-1");
    expect(json.visit.id).toBe("visit-1");
    expect(prismaMock.event.create).not.toHaveBeenCalled();
  });

  it("POST refuses to schedule a visit from a visit", async () => {
    prismaMock.event.findUnique.mockResolvedValue(withViewerCalendar(mockEvent({ ...period, sourceEventId: "other" })));
    const res = await POST(post(validBody), makeParams("period-1"));
    expect(res.status).toBe(400);
  });

  it("GET returns the user's visit, scoped to their own calendars", async () => {
    prismaMock.event.findUnique.mockResolvedValue(withViewerCalendar(period));
    prismaMock.event.findFirst.mockResolvedValue(mockEvent({ id: "visit-1", sourceEventId: "period-1" }));
    const res = await GET(new NextRequest("http://localhost/api/events/period-1/visit"), makeParams("period-1"));
    expect(res.status).toBe(200);
    expect((await res.json()).id).toBe("visit-1");
    expect(prismaMock.event.findFirst.mock.calls[0][0]?.where).toEqual({
      sourceEventId: "period-1",
      calendar: { userId: "user-1" },
    });
  });

  it("GET returns 404 when there is no visit", async () => {
    prismaMock.event.findUnique.mockResolvedValue(withViewerCalendar(period));
    prismaMock.event.findFirst.mockResolvedValue(null);
    const res = await GET(new NextRequest("http://localhost/api/events/period-1/visit"), makeParams("period-1"));
    expect(res.status).toBe(404);
  });

  it("GET returns 401 when not authenticated", async () => {
    setMockSession(null);
    const res = await GET(new NextRequest("http://localhost/api/events/period-1/visit"), makeParams("period-1"));
    expect(res.status).toBe(401);
  });
});
