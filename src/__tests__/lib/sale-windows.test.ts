import {
  disambiguateSaleLabels,
  matchStoredSaleWindows,
  saleLabelBase,
  saleWindowEnd,
  saleWindowEnded,
} from "@/lib/sale-windows";

const CL = "購票通 Cityline 公開發售";

describe("disambiguateSaleLabels", () => {
  it("appends the date only to repeated labels and drops exact duplicates", () => {
    const out = disambiguateSaleLabels([
      { date: "2026-09-23", time: "11:00", label: "Trip.com 搶先訂票 Trip.com Presale 預訂" },
      { date: "2026-09-24", time: "11:00", label: CL },
      { date: "2026-09-24", time: "11:00", label: CL },
      { date: "2026-09-25", time: "11:00", label: CL },
      { date: "2026-09-29", time: "12:00", label: CL },
    ]);
    expect(out.map((w) => w.label)).toEqual([
      "Trip.com 搶先訂票 Trip.com Presale 預訂",
      `${CL} 2026-09-24`,
      `${CL} 2026-09-25`,
      `${CL} 2026-09-29`,
    ]);
  });

  it("adds the time when two same-label windows open the same day", () => {
    const out = disambiguateSaleLabels([
      { date: "2026-09-24", time: "11:00", label: CL },
      { date: "2026-09-24", time: "18:00", label: CL },
    ]);
    expect(out.map((w) => w.label)).toEqual([`${CL} 2026-09-24 11:00`, `${CL} 2026-09-24 18:00`]);
  });
});

describe("saleLabelBase", () => {
  it("reduces old and new labels of one window to the same vendor base", () => {
    expect(saleLabelBase(`${CL} 2026-09-25`)).toBe(saleLabelBase(CL));
    expect(saleLabelBase("MONSTIEZ MEMBERSHIP (GLOBAL) 優先訂票 memberOrder"))
      .toBe(saleLabelBase("MONSTIEZ MEMBERSHIP (GLOBAL) 優先訂票 會員優先發售"));
    expect(saleLabelBase("滙豐Mastercard 優先訂票 HSBC Mastercard creditCard"))
      .toBe(saleLabelBase("滙豐Mastercard 優先訂票 HSBC Mastercard 信用卡優先發售"));
  });
});

describe("matchStoredSaleWindows", () => {
  const windows = [
    { date: "2026-09-22", time: "11:00", label: "MONSTIEZ MEMBERSHIP (GLOBAL) 優先訂票 會員優先發售" },
    { date: "2026-09-24", time: "11:00", label: `${CL} 2026-09-24` },
    { date: "2026-09-25", time: "11:00", label: `${CL} 2026-09-25` },
    { date: "2026-09-29", time: "12:00", label: `${CL} 2026-09-29` },
  ];

  it("matches old unsuffixed / raw-type labels by vendor + date, claiming each stored event once", () => {
    const m = matchStoredSaleWindows(windows, [
      { id: "old-monstiez", label: "MONSTIEZ MEMBERSHIP (GLOBAL) 優先訂票 memberOrder", startDate: "2026-09-22", endDate: "2026-09-22" },
      // The old merged Cityline range (Sep 24 → Sep 29).
      { id: "old-cityline", label: CL, startDate: "2026-09-24", endDate: "2026-09-29" },
    ]);
    expect(m.get(windows[0]!.label)?.id).toBe("old-monstiez");
    expect(m.get(`${CL} 2026-09-24`)?.id).toBe("old-cityline");
    expect(m.has(`${CL} 2026-09-25`)).toBe(false);
    expect(m.has(`${CL} 2026-09-29`)).toBe(false);
  });

  it("prefers an exact label and never matches another vendor", () => {
    const m = matchStoredSaleWindows(windows, [
      { id: "exact", label: `${CL} 2026-09-25`, startDate: "2026-09-25", endDate: "2026-09-25" },
      { id: "other-vendor", label: "Klook 公開發售", startDate: "2026-09-24", endDate: "2026-09-24" },
    ]);
    expect(m.get(`${CL} 2026-09-25`)?.id).toBe("exact");
    expect(m.has(`${CL} 2026-09-24`)).toBe(false);
  });
});

describe("saleWindowEnd / saleWindowEnded", () => {
  it("an open-only window ends at 23:59 venue time on its day; a ranged one at its close", () => {
    expect(saleWindowEnd({ date: "2026-09-24" }, "+08:00")).toEqual(new Date("2026-09-24T15:59:00.000Z"));
    expect(saleWindowEnd({ date: "2026-12-01", endDate: "2027-01-05", endTime: "12:00" }, "+08:00"))
      .toEqual(new Date("2027-01-05T04:00:00.000Z"));
    // Client offset fallback (HKT = -480).
    expect(saleWindowEnd({ date: "2026-09-24" }, null, -480)).toEqual(new Date("2026-09-24T15:59:00.000Z"));
  });

  it("flags ended windows relative to now", () => {
    const now = new Date("2026-12-17T04:00:00.000Z");
    expect(saleWindowEnded({ date: "2026-09-24" }, "+08:00", 0, now)).toBe(true);
    expect(saleWindowEnded({ date: "2026-12-17" }, "+08:00", 0, now)).toBe(false);
    expect(saleWindowEnded({ date: "2026-12-01", endDate: "2027-01-05" }, "+08:00", 0, now)).toBe(false);
  });
});
