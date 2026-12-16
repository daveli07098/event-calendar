import { describe, it, expect, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { prismaMock, setMockSession, mockSession, getMockSession, mockEvent } from "../../helpers";

vi.mock("@/lib/prisma", () => ({
  prisma: { ...prismaMock, eventBookmark: { updateMany: vi.fn(), findUnique: vi.fn() } },
}));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(() => Promise.resolve(getMockSession())) }));

import { prisma } from "@/lib/prisma";
import { GET, PATCH } from "@/app/api/events/[id]/bookmark/route";

const bm = prisma.eventBookmark as unknown as {
  updateMany: ReturnType<typeof vi.fn>;
  findUnique: ReturnType<typeof vi.fn>;
};
const patch = (body: unknown) =>
  new NextRequest("http://localhost/api/events/evt-1/bookmark", { method: "PATCH", body: JSON.stringify(body) });
const ctx = { params: Promise.resolve({ id: "evt-1" }) };
const readable = () =>
  prismaMock.event.findUnique.mockResolvedValue({
    ...mockEvent(),
    calendar: { userId: "user-1", shareMode: null, members: [] },
  } as never);
// What Prisma hands back for a Decimal column: an object whose toString is the value.
const decimal = (v: string) => ({ toString: () => v });
const row = (over: Record<string, unknown> = {}) => ({
  countdown: false, status: "got", pricePaid: decimal("880.50"), currency: "HKD",
  seat: "Block 225 Row BB", quantity: 2, note: null, ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  setMockSession(mockSession);
  readable();
});

describe("PATCH /api/events/:id/bookmark", () => {
  it("401 when signed out", async () => {
    setMockSession(null);
    expect((await PATCH(patch({ status: "got" }), ctx)).status).toBe(401);
  });

  it.each([
    [{ status: "maybe" }, "status"],
    [{ pricePaid: -1 }, "pricePaid"],
    [{ pricePaid: 1_000_001 }, "pricePaid"],
    [{ pricePaid: "abc" }, "pricePaid"],
    [{ quantity: 0 }, "quantity"],
    [{ quantity: 21 }, "quantity"],
    [{ quantity: 1.5 }, "quantity"],
    [{ seat: "x".repeat(201) }, "seat"],
    [{ note: 5 }, "note"],
    [{ currency: "HKDX" }, "currency"],
    [{}, "Nothing"],
  ])("400 for %j", async (body, msg) => {
    const res = await PATCH(patch(body), ctx);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain(msg);
    expect(bm.updateMany).not.toHaveBeenCalled();
  });

  it("404 when the event is unreadable", async () => {
    prismaMock.event.findUnique.mockResolvedValue(null);
    expect((await PATCH(patch({ status: "got" }), ctx)).status).toBe(404);
    expect(bm.updateMany).not.toHaveBeenCalled();
  });

  it("404 when the event isn't bookmarked (never creates a bookmark)", async () => {
    bm.updateMany.mockResolvedValue({ count: 0 });
    expect((await PATCH(patch({ status: "got" }), ctx)).status).toBe(404);
    expect(bm.findUnique).not.toHaveBeenCalled();
  });

  it("updates only the given keys (trimmed, cleared, rounded) and returns the ticket", async () => {
    bm.updateMany.mockResolvedValue({ count: 1 });
    bm.findUnique.mockResolvedValue(row());
    const res = await PATCH(
      patch({ status: "got", pricePaid: "880.499", quantity: 2, seat: "  Block 225 Row BB ", note: "", currency: "hkd" }),
      ctx,
    );
    expect(res.status).toBe(200);
    expect(bm.updateMany).toHaveBeenCalledWith({
      where: { userId: "user-1", eventId: "evt-1" },
      data: { status: "got", pricePaid: 880.5, quantity: 2, seat: "Block 225 Row BB", note: null, currency: "HKD" },
    });
    expect(await res.json()).toEqual({
      bookmarked: true,
      countdown: false,
      ticket: { status: "got", pricePaid: 880.5, currency: "HKD", seat: "Block 225 Row BB", quantity: 2, note: null },
    });
  });

  it("status-only change leaves the other fields untouched", async () => {
    bm.updateMany.mockResolvedValue({ count: 1 });
    bm.findUnique.mockResolvedValue(row({ status: "skipped" }));
    await PATCH(patch({ status: "skipped" }), ctx);
    expect(bm.updateMany.mock.calls[0][0].data).toEqual({ status: "skipped" });
  });
});

describe("GET /api/events/:id/bookmark", () => {
  const get = () => GET(new NextRequest("http://localhost/api/events/evt-1/bookmark"), ctx);

  it("reports not bookmarked", async () => {
    bm.findUnique.mockResolvedValue(null);
    expect(await (await get()).json()).toEqual({ bookmarked: false });
  });

  it("returns the serialized ticket (Decimal → number, unknown status → want)", async () => {
    bm.findUnique.mockResolvedValue(row({ status: "legacy", pricePaid: null, quantity: null }));
    expect(await (await get()).json()).toEqual({
      bookmarked: true,
      countdown: false,
      ticket: { status: "want", pricePaid: null, currency: "HKD", seat: "Block 225 Row BB", quantity: null, note: null },
    });
  });

  it("404 when the event is unreadable", async () => {
    prismaMock.event.findUnique.mockResolvedValue(null);
    expect((await get()).status).toBe(404);
  });
});
