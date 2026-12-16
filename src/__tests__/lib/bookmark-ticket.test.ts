import { describe, it, expect } from "vitest";
import { formatMoney, parseTicketPatch, ticketChipLabel, ticketSummary, ticketSummaryLine } from "@/lib/bookmark-ticket";

describe("ticketSummary", () => {
  it("counts quantity (default 1), sums price × qty per currency, ignores non-got rows", () => {
    const s = ticketSummary([
      { status: "got", pricePaid: 880, quantity: 2, currency: "HKD" },
      { status: "got", pricePaid: null, quantity: null, currency: null },
      { status: "got", pricePaid: 50, quantity: 1, currency: "USD" },
      { status: "got", pricePaid: 100, quantity: null, currency: null }, // HKD by default
      { status: "want", pricePaid: 999, quantity: 4, currency: "HKD" },
      { status: "skipped", pricePaid: 999, quantity: 4, currency: "HKD" },
    ]);
    expect(s).toEqual({ count: 5, totals: [{ currency: "HKD", amount: 1860 }, { currency: "USD", amount: 50 }] });
    expect(ticketSummaryLine(s)).toBe("Tickets I hold: 5 · HK$1,860 + US$50 total");
  });

  it("no line without tickets; no money part when nothing is priced", () => {
    expect(ticketSummaryLine(ticketSummary([]))).toBeNull();
    expect(ticketSummaryLine(ticketSummary([{ status: "got" }]))).toBe("Tickets I hold: 1");
  });
});

describe("helpers", () => {
  it("formats money", () => {
    expect(formatMoney(1234.5, "HKD")).toBe("HK$1,234.50");
    expect(formatMoney(20, "SGD")).toBe("SGD 20");
    expect(formatMoney(20, null)).toBe("HK$20");
  });

  it("chip labels", () => {
    expect(ticketChipLabel("got")).toBe("🎟 Got");
    expect(ticketChipLabel("want")).toBe("👀 Want");
    expect(ticketChipLabel(undefined)).toBe("👀 Want");
    expect(ticketChipLabel("skipped")).toBe("Skipped");
  });

  it("parseTicketPatch accepts boundaries and rejects non-objects", () => {
    expect(parseTicketPatch({ pricePaid: 0, quantity: 1 })).toEqual({ pricePaid: 0, quantity: 1 });
    expect(parseTicketPatch({ pricePaid: 1_000_000, quantity: 20 })).toEqual({ pricePaid: 1_000_000, quantity: 20 });
    expect(parseTicketPatch({ pricePaid: null, quantity: "", seat: "   " })).toEqual({ pricePaid: null, quantity: null, seat: null });
    expect(() => parseTicketPatch(null)).toThrow();
    expect(() => parseTicketPatch([])).toThrow();
  });
});
