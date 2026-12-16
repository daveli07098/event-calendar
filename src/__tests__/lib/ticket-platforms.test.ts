import { normalizeTicketPlatform, normalizeTicketPlatforms } from "@/lib/ticket-platforms";

// Real Timable ticketing[] rows from the BABYMONSTER "CHOOM" 2027 香港站 page:
// location.name is the sale-WINDOW label; website is where the window sells.
const LIVENATION = "https://www.livenation.hk/en/event/2026-27-babymonster-world-tour-%ec%b6%a4-choom-in-hong-kong-hong-kong-tickets-edp1696758";
const CITYLINE = "https://www.cityline.com/Events.html";
const BM_ROWS: Array<[string, string]> = [
  ["MONSTIEZ MEMBERSHIP (GLOBAL) 優先訂票", LIVENATION],
  ["滙豐Mastercard 優先訂票 HSBC Mastercard", LIVENATION],
  ["Trip.com 搶先訂票 Trip.com Presale", LIVENATION],
  ["Live Nation 會員優先訂票 Live Nation Members Presale", LIVENATION],
  ["購票通 Cityline", CITYLINE],
];

describe("normalizeTicketPlatform", () => {
  it("maps each real BABYMONSTER window label to the platform selling it", () => {
    expect(BM_ROWS.map(([name, site]) => normalizeTicketPlatform(name, site))).toEqual([
      "Live Nation", // fan-club presale sold on livenation.hk
      "Live Nation", // HSBC card presale sold on livenation.hk
      "Trip.com",
      "Live Nation",
      "Cityline",
    ]);
  });

  it("drops bank-card / membership qualifiers that name no platform when there is no website", () => {
    expect(normalizeTicketPlatform("MONSTIEZ MEMBERSHIP (GLOBAL) 優先訂票")).toBeNull();
    expect(normalizeTicketPlatform("滙豐Mastercard 優先訂票 HSBC Mastercard")).toBeNull();
  });

  it("keeps an unknown seller, stripped of sale-window wording", () => {
    expect(normalizeTicketPlatform("hopestar")).toBe("hopestar");
    expect(normalizeTicketPlatform("Megabox 優先訂票 Presale")).toBe("Megabox");
  });

  it("leaves real seller names that merely contain 售票 / booking untouched", () => {
    expect(normalizeTicketPlatform("寬宏售票")).toBe("寬宏售票");
    expect(normalizeTicketPlatform("澳門售票網")).toBe("澳門售票網");
    expect(normalizeTicketPlatform("Booking.com")).toBe("Booking.com");
  });

  it("keeps the existing canonical names for known platforms", () => {
    expect(normalizeTicketPlatform("快達票 HK Ticketing")).toBe("快達票 HK Ticketing");
    expect(normalizeTicketPlatform("大麥網 DAMAI")).toBe("大麥網");
    expect(normalizeTicketPlatform("URBTIX 城市售票網")).toBe("URBTIX");
  });
});

describe("normalizeTicketPlatforms", () => {
  it("turns the raw BABYMONSTER platform list into a short deduped list", () => {
    expect(normalizeTicketPlatforms(BM_ROWS.map(([name]) => name))).toEqual(["Trip.com", "Live Nation", "Cityline"]);
  });

  it("dedupes case-insensitively and returns null for empty / non-array input", () => {
    expect(normalizeTicketPlatforms(["Cityline", "購票通 Cityline", "CITYLINE"])).toEqual(["Cityline"]);
    expect(normalizeTicketPlatforms([])).toBeNull();
    expect(normalizeTicketPlatforms(null)).toBeNull();
    expect(normalizeTicketPlatforms("Cityline" as unknown as string[])).toBeNull();
  });
});
