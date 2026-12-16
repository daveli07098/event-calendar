// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { TicketSalesSection } from "@/components/home/TicketSalesSection";
import type { AgendaEvent } from "@/lib/agenda";

const now = new Date("2026-11-10T00:00:00Z");
const sale = (id: string, startOffsetH: number, o: Partial<AgendaEvent> = {}): AgendaEvent => ({
  id, title: `Show ${id}`,
  start: new Date(now.getTime() + startOffsetH * 3_600_000).toISOString(),
  end: new Date(now.getTime() + (startOffsetH + 1) * 3_600_000).toISOString(),
  allDay: false, calendarId: "c", calendarName: "sale-ticket", color: "#f00", isSale: true, kind: "sale",
  ticketUrl: "https://www.cityline.com/e/1", salePlatform: "Cityline", ...o,
});

const renderSection = (sales: AgendaEvent[]) =>
  render(<TicketSalesSection sales={sales} now={now} timeZone="Asia/Hong_Kong" onOpen={vi.fn()} />);

describe("TicketSalesSection sale-day plan", () => {
  beforeEach(() => localStorage.clear());

  it("offers Plan only for sales within 48h", () => {
    renderSection([sale("a", 5), sale("b", 100)]);
    expect(screen.getAllByRole("button", { name: /^Plan / })).toHaveLength(1);
  });

  it("renders the checklist with platform and ticket link", () => {
    renderSection([sale("a", 5)]);
    fireEvent.click(screen.getByRole("button", { name: "Plan Show a" }));
    expect(screen.getByLabelText("Logged in to Cityline")).toBeTruthy();
    expect(screen.getByLabelText("Payment card ready")).toBeTruthy();
    expect(screen.getByLabelText("Ticket count decided")).toBeTruthy();
    expect(screen.getByLabelText("Presale code / registration done")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open the ticket page" }).getAttribute("href")).toBe("https://www.cityline.com/e/1");
  });

  it("shows progress and persists per event in localStorage", () => {
    const { unmount } = renderSection([sale("a", 5)]);
    expect(screen.getByText("0/5 ready")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Plan Show a" }));
    fireEvent.click(screen.getByLabelText("Payment card ready"));
    fireEvent.click(screen.getByLabelText("Ticket count decided"));
    expect(screen.getByText("2/5 ready")).toBeTruthy();
    expect(JSON.parse(localStorage.getItem("sale-plan:a")!)).toEqual(["card", "count"]);
    unmount();
    renderSection([sale("a", 5)]);
    expect(screen.getByText("2/5 ready")).toBeTruthy();
  });

  it("marks the countdown chip urgent under 1h", () => {
    renderSection([sale("a", 0.5)]);
    // Rendered twice: under the time on phones, trailing on wider screens.
    const chips = screen.getAllByText("in 30 m");
    expect(chips).toHaveLength(2);
    for (const c of chips) expect(c.className).toContain("bg-red-500");
  });

  it("leads with the event name and puts vendor and sale type on line two", () => {
    renderSection([sale("a", 100, { title: '⭐ Live Nation 網站 memberOrder: Underscores 2027' })]);
    const row = screen.getByTestId("sale-row");
    expect(row.textContent).toContain("Underscores 2027");
    expect(row.textContent).toContain("⭐ Live Nation 網站 · 會員優先發售");
  });

  it("shows a repeated event name once with one line per sale", () => {
    renderSection([
      sale("a", 100, { title: "🎫 Ticketflap 公開發售: Underscores" }),
      sale("b", 101, { title: "🎫 uutix 公開發售: Underscores" }),
    ]);
    expect(screen.getAllByText("Underscores")).toHaveLength(1);
    expect(screen.getAllByTestId("sale-row")).toHaveLength(2);
  });
});
