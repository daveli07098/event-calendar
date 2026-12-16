import { describe, expect, it } from "vitest";
import { extractSalePlatform, extractTicketUrl } from "@/lib/ticket-url";

describe("extractTicketUrl", () => {
  it("reads the Ticket URL line", () => {
    expect(extractTicketUrl("Sale\nTicket URL: https://www.cityline.com/Events.do?id=1\nmore")).toBe(
      "https://www.cityline.com/Events.do?id=1",
    );
  });
  it("returns null when absent", () => {
    expect(extractTicketUrl("nothing")).toBeNull();
    expect(extractTicketUrl(null)).toBeNull();
  });
});

describe("extractSalePlatform", () => {
  it("prefers the URL host", () => {
    expect(extractSalePlatform("Ticket URL: https://www.urbtix.hk/x")).toBe("URBTIX");
  });
  it("falls back to platform names in the text, then the host", () => {
    expect(extractSalePlatform("Sold on Klook")).toBe("Klook");
    expect(extractSalePlatform("Ticket URL: https://www.example.com/a")).toBe("example.com");
    expect(extractSalePlatform("")).toBeNull();
  });
});
