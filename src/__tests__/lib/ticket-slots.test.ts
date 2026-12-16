import { matchSlotForRange, utcToLocal } from "@/lib/ticket-slots";

const slots = [
  { date: "2027-01-08", endDate: null, time: "20:00", endTime: "23:00", label: "Jan 8" },
  { date: "2027-01-09", endDate: "2027-01-10", time: "18:00", endTime: "21:00", label: "Jan 9–10" },
];

describe("matchSlotForRange", () => {
  it("picks the slot covering the stored run, not the page's first slot", () => {
    expect(matchSlotForRange(slots, "2027-01-09", "2027-01-10")?.label).toBe("Jan 9–10");
    expect(matchSlotForRange(slots, "2027-01-10", null)?.label).toBe("Jan 9–10");
    expect(matchSlotForRange(slots, "2027-01-08", null)?.label).toBe("Jan 8");
  });

  it("prefers the slot containing the stored start over a longer overlap", () => {
    expect(matchSlotForRange(slots, "2027-01-08", "2027-01-10")?.label).toBe("Jan 8");
  });

  it("returns null when nothing overlaps", () => {
    expect(matchSlotForRange(slots, "2027-01-05", "2027-01-06")).toBeNull();
    expect(matchSlotForRange([], "2027-01-09", null)).toBeNull();
  });
});

describe("utcToLocal", () => {
  it("converts to the venue zone when known, else the viewer offset", () => {
    expect(utcToLocal(new Date("2027-01-09T12:00:00Z"), 0, "+08:00")).toEqual({ date: "2027-01-09", time: "20:00" });
    expect(utcToLocal(new Date("2027-01-09T12:00:00Z"), -480)).toEqual({ date: "2027-01-09", time: "20:00" });
  });
});
