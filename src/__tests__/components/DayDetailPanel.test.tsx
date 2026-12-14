import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { DayDetailPanel } from "@/components/calendar/DayDetailPanel";
import type { EventType } from "@/types";

function ev(o: Partial<EventType>): EventType {
  return {
    id: "e1", calendarId: "c", title: "t", description: null, location: null,
    startTime: "2026-12-15T10:00:00Z", endTime: "2026-12-15T11:00:00Z", allDay: false,
    recurrenceRule: null, googleEventId: null, category: null,
    createdAt: "", updatedAt: "", ...o,
  };
}

// Timed run: 00:00 Tokyo Oct 30 (= 23:00 HKT Oct 29) to 20:00 Tokyo Jan 12
const haikyu = ev({
  id: "haikyu",
  title: "古舘春一 ハイキュー!! 展 挑戦者たち",
  location: "森アーツセンターギャラリー, 東京都港区六本木6-10-1",
  startTime: "2026-10-29T15:00:00Z",
  endTime: "2027-01-12T11:00:00Z",
});

const noop = () => {};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-15T12:00:00Z"));
});
afterEach(() => vi.useRealTimers());

describe("DayDetailPanel multi-day runs", () => {
  it("shows the date span and progress instead of clock times", () => {
    render(
      <DayDetailPanel date="2026-12-15" events={[haikyu]} calendars={[]} onClose={noop} onCreateEvent={noop} onEditEvent={noop} />,
    );
    expect(screen.getByText("Oct 30 – Jan 12 · day 47 of 75")).toBeTruthy();
    expect(screen.queryByText(/local time at venue/)).toBeNull();
    expect(screen.queryByText(/GMT|HKT/)).toBeNull();
  });

  it("lists the run on its venue days only", () => {
    const { rerender } = render(
      <DayDetailPanel date="2026-10-29" events={[haikyu]} calendars={[]} onClose={noop} onCreateEvent={noop} onEditEvent={noop} />,
    );
    expect(screen.queryByText(haikyu.title)).toBeNull();
    rerender(
      <DayDetailPanel date="2026-10-30" events={[haikyu]} calendars={[]} onClose={noop} onCreateEvent={noop} onEditEvent={noop} />,
    );
    expect(screen.getByText(haikyu.title)).toBeTruthy();
    rerender(
      <DayDetailPanel date="2027-01-12" events={[haikyu]} calendars={[]} onClose={noop} onCreateEvent={noop} onEditEvent={noop} />,
    );
    expect(screen.getByText(haikyu.title)).toBeTruthy();
    rerender(
      <DayDetailPanel date="2027-01-13" events={[haikyu]} calendars={[]} onClose={noop} onCreateEvent={noop} onEditEvent={noop} />,
    );
    expect(screen.queryByText(haikyu.title)).toBeNull();
  });

  it("short timed events keep their clock line", () => {
    render(
      <DayDetailPanel
        date="2026-12-15"
        events={[ev({ id: "gig", title: "Gig", startTime: "2026-12-15T11:00:00Z", endTime: "2026-12-15T13:00:00Z" })]}
        calendars={[]} onClose={noop} onCreateEvent={noop} onEditEvent={noop}
      />,
    );
    expect(screen.queryByText(/ · day /)).toBeNull();
    expect(screen.getByText(/–/)).toBeTruthy();
  });
});
