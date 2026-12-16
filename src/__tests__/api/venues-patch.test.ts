import { describe, it, expect, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { setMockSession, mockSession, getMockSession } from "../helpers";

const prismaMock = vi.hoisted(() => ({
  eventVenue: { findFirst: vi.fn(), update: vi.fn(), delete: vi.fn() },
}));
vi.mock("@/lib/prisma", () => ({ prisma: prismaMock }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(() => Promise.resolve(getMockSession())) }));

import { PATCH } from "@/app/api/venues/[id]/route";

function call(body: unknown, raw?: string) {
  const req = new NextRequest("http://localhost/api/venues/v1", {
    method: "PATCH",
    body: raw ?? JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
  return PATCH(req, { params: Promise.resolve({ id: "v1" }) });
}

describe("PATCH /api/venues/[id]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setMockSession(mockSession);
    prismaMock.eventVenue.findFirst.mockResolvedValue(null);
    prismaMock.eventVenue.update.mockImplementation(async ({ data }: { data: object }) => ({ id: "v1", ...data }));
  });

  it("401 when unauthenticated", async () => {
    setMockSession(null);
    expect((await call({ name: "X" })).status).toBe(401);
    expect(prismaMock.eventVenue.update).not.toHaveBeenCalled();
  });

  it("400 on invalid JSON, empty name, bad aliases, too many aliases, empty body", async () => {
    expect((await call(null, "{nope")).status).toBe(400);
    expect((await call({ name: "   " })).status).toBe(400);
    expect((await call({ aliases: "a" })).status).toBe(400);
    expect((await call({ aliases: [1] })).status).toBe(400);
    expect((await call({ aliases: Array.from({ length: 21 }, (_, i) => `a${i}`) })).status).toBe(400);
    expect((await call({ city: "" })).status).toBe(400);
    expect((await call({ foo: "bar" })).status).toBe(400);
  });

  it("trims and de-dupes aliases/tags, trims fields, blank address becomes null", async () => {
    const res = await call({ name: "  Hall ", aliases: [" A ", "a", "B", ""], tags: ["x", " x ", "y"], address: "  ", city: " HK ", country: "HK" });
    expect(res.status).toBe(200);
    expect(prismaMock.eventVenue.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "v1" },
        data: { name: "Hall", aliases: ["A", "B"], tags: ["x", "y"], address: null, city: "HK", country: "HK" },
      }),
    );
  });

  it("only updates supplied fields", async () => {
    await call({ tags: ["arena"] });
    expect(prismaMock.eventVenue.update.mock.calls[0][0].data).toEqual({ tags: ["arena"] });
    expect(prismaMock.eventVenue.findFirst).not.toHaveBeenCalled();
  });

  it("409 when another venue already has the name", async () => {
    prismaMock.eventVenue.findFirst.mockResolvedValue({ id: "v2" });
    const res = await call({ name: "Taken" });
    expect(res.status).toBe(409);
    expect(prismaMock.eventVenue.update).not.toHaveBeenCalled();
  });

  it("404 when the venue does not exist", async () => {
    prismaMock.eventVenue.update.mockRejectedValue({ code: "P2025" });
    expect((await call({ name: "Z" })).status).toBe(404);
  });
});
