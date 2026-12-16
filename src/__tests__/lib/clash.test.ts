import { describe, it, expect } from "vitest";
import { findClashes, type ClashEvent } from "@/lib/clash";

let n = 0;
function mk(start: string, end: string, extra: Partial<ClashEvent> = {}): ClashEvent {
  n += 1;
  return { id: `e${n}`, title: `Event ${n}`, start, end, allDay: false, calendarName: "My Calendar", ...extra };
}

describe("findClashes", () => {
  it("flags overlapping events both ways", () => {
    const a = mk("2026-10-27T10:00:00Z", "2026-10-27T12:00:00Z");
    const b = mk("2026-10-27T11:00:00Z", "2026-10-27T13:00:00Z");
    const r = findClashes([a, b]);
    expect(r.get(a.id)).toEqual([{ otherId: b.id, otherTitle: b.title, kind: "overlap", gapMinutes: 0 }]);
    expect(r.get(b.id)?.[0]).toMatchObject({ otherId: a.id, kind: "overlap" });
  });

  it("flags a tight gap between different venues", () => {
    const a = mk("2026-10-27T10:00:00Z", "2026-10-27T12:00:00Z", { location: "Venue A" });
    const b = mk("2026-10-27T13:00:00Z", "2026-10-27T14:00:00Z", { location: " venue b " });
    expect(findClashes([a, b]).get(a.id)).toEqual([
      { otherId: b.id, otherTitle: b.title, kind: "tight", gapMinutes: 60 },
    ]);
  });

  it("allows a gap of 90 minutes or more between different venues", () => {
    const a = mk("2026-10-27T10:00:00Z", "2026-10-27T12:00:00Z", { location: "A" });
    const b = mk("2026-10-27T13:30:00Z", "2026-10-27T14:00:00Z", { location: "B" });
    expect(findClashes([a, b]).size).toBe(0);
  });

  it("same venue back-to-back is fine (case/space-insensitive)", () => {
    const a = mk("2026-10-27T10:00:00Z", "2026-10-27T12:00:00Z", { location: "Hall 1" });
    const b = mk("2026-10-27T12:00:00Z", "2026-10-27T13:00:00Z", { location: " hall 1 " });
    expect(findClashes([a, b]).size).toBe(0);
  });

  it("empty location only counts true overlap", () => {
    const a = mk("2026-10-27T10:00:00Z", "2026-10-27T12:00:00Z");
    const b = mk("2026-10-27T12:10:00Z", "2026-10-27T13:00:00Z", { location: "B" });
    expect(findClashes([a, b]).size).toBe(0);
  });

  it("ignores all-day events", () => {
    const a = mk("2026-10-27T00:00:00Z", "2026-10-28T00:00:00Z", { allDay: true });
    const b = mk("2026-10-27T11:00:00Z", "2026-10-27T12:00:00Z");
    expect(findClashes([a, b]).size).toBe(0);
  });

  it("ignores multi-day period events but includes a scheduled visit", () => {
    const period = mk("2026-10-20T00:00:00Z", "2026-11-20T00:00:00Z", { title: "Exhibition" });
    const timed = mk("2026-10-27T11:00:00Z", "2026-10-27T12:00:00Z");
    expect(findClashes([period, timed]).size).toBe(0);
    const visit = mk("2026-10-27T11:30:00Z", "2026-10-27T13:00:00Z", { sourceEventId: period.id });
    const r = findClashes([period, timed, visit]);
    expect(r.get(timed.id)?.[0].otherId).toBe(visit.id);
    expect(r.has(period.id)).toBe(false);
  });

  it("ignores ticket-sale events", () => {
    const sale = mk("2026-10-27T10:00:00Z", "2026-10-27T11:00:00Z", { calendarName: "sale-ticket" });
    const b = mk("2026-10-27T10:00:00Z", "2026-10-27T11:00:00Z");
    expect(findClashes([sale, b], { bookmarkedIds: new Set([sale.id]) }).size).toBe(0);
  });

  it("only counts bookmarked explorer events, not unbookmarked ones", () => {
    const x1 = mk("2026-10-27T10:00:00Z", "2026-10-27T12:00:00Z", { calendarName: "event-explorer" });
    const x2 = mk("2026-10-27T11:00:00Z", "2026-10-27T12:00:00Z", { calendarName: "event-explorer" });
    const mine = mk("2026-10-27T11:00:00Z", "2026-10-27T12:00:00Z");
    expect(findClashes([x1, x2, mine]).size).toBe(0);
    const r = findClashes([x1, x2, mine], { bookmarkedIds: new Set([x1.id]) });
    expect([...r.keys()].sort()).toEqual([x1.id, mine.id].sort());
  });

  it("isCommitted excludes events (e.g. skipped bookmarks)", () => {
    const a = mk("2026-10-27T10:00:00Z", "2026-10-27T12:00:00Z");
    const b = mk("2026-10-27T11:00:00Z", "2026-10-27T12:00:00Z");
    expect(findClashes([a, b], { isCommitted: (e) => e.id !== b.id }).size).toBe(0);
  });

  it("compares absolute instants across offsets", () => {
    const a = mk("2026-10-27T18:00:00+08:00", "2026-10-27T20:00:00+08:00");
    const b = mk("2026-10-27T11:00:00+01:00", "2026-10-27T12:00:00+01:00"); // 18:00-19:00 HKT
    expect(findClashes([a, b], { timeZone: "Asia/Hong_Kong" }).get(a.id)?.[0].kind).toBe("overlap");
    const c = mk("2026-10-27T13:00:00Z", "2026-10-27T14:00:00Z"); // 21:00 HKT, gap 60 from a
    const r = findClashes([a, c], { timeZone: "Asia/Tokyo" });
    expect(r.size).toBe(0); // no locations -> no tight
  });

  it("finds clashes across non-adjacent sorted events (long event spans several)", () => {
    const long = mk("2026-10-27T08:00:00Z", "2026-10-27T20:00:00Z");
    const s1 = mk("2026-10-27T09:00:00Z", "2026-10-27T09:30:00Z");
    const s2 = mk("2026-10-27T15:00:00Z", "2026-10-27T16:00:00Z");
    const r = findClashes([s2, long, s1]);
    expect(r.get(long.id)?.map((c) => c.otherId).sort()).toEqual([s1.id, s2.id].sort());
    expect(r.has(s1.id) && r.get(s1.id)!.length).toBe(1);
  });

  it("dedupes repeated ids and skips invalid dates", () => {
    const a = mk("2026-10-27T10:00:00Z", "2026-10-27T12:00:00Z");
    const bad = mk("nope", "nope");
    expect(findClashes([a, a, bad]).size).toBe(0);
  });
});
