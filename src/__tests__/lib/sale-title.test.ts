import { describe, expect, it } from "vitest";
import { parseSaleTitle } from "@/lib/sale-title";
import { compactCountdown, compactSpan } from "@/components/home/countdown-label";

describe("parseSaleTitle", () => {
  it("splits emoji, vendor, raw sale key and event name", () => {
    expect(parseSaleTitle('⭐ Live Nation 網站 memberOrder: Underscores "Galleria Asian Chapter" 巡迴演唱會 2027 香港')).toEqual({
      emoji: "⭐", vendor: "Live Nation 網站", saleType: "會員優先發售",
      eventName: 'Underscores "Galleria Asian Chapter" 巡迴演唱會 2027 香港',
    });
  });
  it("drops a date suffix and maps additionalShow", () => {
    expect(parseSaleTitle("⭐ 快達票 HK Ticketing additionalShow 2026-12-25: 容祖兒 Aura")).toEqual({
      emoji: "⭐", vendor: "快達票 HK Ticketing", saleType: "加場發售", eventName: "容祖兒 Aura",
    });
  });

  it("spells out an unknown raw camelCase key instead of showing it raw", () => {
    expect(parseSaleTitle("🎫 Cityline fanClubOrder: X").saleType).toBe("fan club order");
  });

  it("handles CJK sale types", () => {
    expect(parseSaleTitle("🎫 Ticketflap 公開發售: Underscores 2027")).toEqual({
      emoji: "🎫", vendor: "Ticketflap", saleType: "公開發售", eventName: "Underscores 2027",
    });
    expect(parseSaleTitle("🎫 uutix 公開發售: 高橋洋子《NOCTURNE 夜想曲》亞洲巡迴")).toMatchObject({
      vendor: "uutix", saleType: "公開發售", eventName: "高橋洋子《NOCTURNE 夜想曲》亞洲巡迴",
    });
  });
  it("maps creditCard and handles a full-width colon", () => {
    expect(parseSaleTitle("🎫 Cityline creditCard：Show")).toMatchObject({ vendor: "Cityline", saleType: "信用卡優先發售", eventName: "Show" });
  });
  it("uses the whole title when there is no separator", () => {
    expect(parseSaleTitle("Show A")).toEqual({ eventName: "Show A" });
  });
});

describe("compact countdown", () => {
  it("formats spans", () => {
    expect(compactSpan(45 * 60_000)).toBe("45 m");
    expect(compactSpan(32 * 3_600_000)).toBe("32 h");
    expect(compactSpan(8 * 86_400_000)).toBe("8 d");
  });
  it("rewrites reminder countdowns", () => {
    const now = new Date("2026-11-10T00:00:00Z");
    expect(compactCountdown({ start: "2026-11-18T10:00:00Z", allDay: false }, now, "UTC")).toBe("in 8 d");
    expect(compactCountdown({ start: "2026-11-10T00:45:00Z", allDay: false }, now, "UTC")).toBe("in 45 m");
  });
});
