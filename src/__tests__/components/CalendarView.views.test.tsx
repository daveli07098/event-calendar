import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, act, screen, fireEvent, within } from "@testing-library/react";
import React from "react";
import { CalendarView } from "@/components/calendar/CalendarView";
import type { CalendarType, EventType } from "@/types";

let latestFCProps: Record<string, unknown> | null = null;
const gotoDate = vi.fn();

vi.mock("@fullcalendar/react", () => {
  const FakeFullCalendar = React.forwardRef<unknown, Record<string, unknown>>((props, ref) => {
    latestFCProps = props;
    React.useImperativeHandle(ref, () => ({ getApi: () => ({ changeView: vi.fn(), gotoDate }) }));
    return React.createElement("div", { "data-testid": "fullcalendar-mock" });
  });
  FakeFullCalendar.displayName = "FakeFullCalendar";
  return { default: FakeFullCalendar };
});
vi.mock("@/components/agenda/UpcomingAgenda", () => ({
  UpcomingAgenda: ({ events }: { events: { title: string; clashWith?: string[] }[] }) =>
    React.createElement(
      "div",
      {
        "data-testid": "agenda-mock",
        "data-titles": events.map((e) => e.title).join("|"),
        "data-clash": events.map((e) => (e.clashWith ?? []).join(",")).join("|"),
      },
      String(events.length),
    ),
}));
vi.mock("@/components/calendar/EventReminder", () => ({ EventReminder: () => null }));
vi.mock("@/components/calendar/DayDetailPanel", () => ({ DayDetailPanel: () => null }));
vi.mock("@/components/calendar/BookmarkPopover", () => ({ BookmarkPopover: () => null }));
vi.mock("@/components/theme/ThemeSwitcher", () => ({ ThemeSwitcher: () => null }));
let latestModalProps: Record<string, unknown> | null = null;
vi.mock("@/components/events/EventModal", () => ({
  EventModal: (props: { open: boolean; event: EventType | null }) => {
    latestModalProps = props;
    return props.open ? React.createElement("div", { "data-testid": "event-modal" }, props.event?.id) : null;
  },
}));

const calendars: CalendarType[] = [
  {
    id: "cal-1", userId: "u", name: "My Calendar", color: "#4285f4", isDefault: true, isVisible: true,
    googleCalendarId: null, shareToken: null, shareMode: null,
    createdAt: "2025-01-01T00:00:00Z", updatedAt: "2025-01-01T00:00:00Z",
  },
];

function ev(id: string, start: string, end: string): EventType {
  return {
    id, title: id, description: null, location: null, startTime: start, endTime: end, allDay: false,
    calendarId: "cal-1", category: null, calendar: calendars[0],
  } as unknown as EventType;
}

const agendaEvent = {
  id: "a1", title: "Concert", start: "2026-10-27T12:00:00.000Z", end: "2026-10-27T14:00:00.000Z",
  allDay: false, calendarId: "cal-1", calendarName: "My Calendar", color: "#4285f4", isSale: false,
};

/** Simulate FullCalendar's datesSet callback for a local-date range. */
async function fireDatesSet(type: string, start: string, end: string, currentStart = start) {
  const s = new Date(`${start}T00:00:00`);
  const e = new Date(`${end}T00:00:00`);
  const datesSet = latestFCProps?.datesSet as (arg: unknown) => Promise<void>;
  await datesSet({
    start: s, end: e, startStr: s.toISOString(), endStr: e.toISOString(),
    view: { type, currentStart: new Date(`${currentStart}T00:00:00`) },
  });
}

/** The grid (FullCalendar) is a next/dynamic chunk — wait for it to mount. */
const gridMounted = () => screen.findByTestId("fullcalendar-mock", {}, { timeout: 5000 });

function stubMatchMedia(matches: boolean) {
  window.matchMedia = vi.fn().mockReturnValue({
    matches, addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }) as unknown as typeof window.matchMedia;
}

describe("CalendarView — Upcoming default and view persistence", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    latestFCProps = null;
    localStorage.clear();
    window.history.replaceState(null, "", "/calendar");
    stubMatchMedia(false);
  });

  it("renders the agenda (no FullCalendar) by default, on desktop and mobile", async () => {
    for (const mobile of [false, true]) {
      stubMatchMedia(mobile);
      const { unmount } = render(
        <CalendarView initialEvents={[]} initialAgendaEvents={[agendaEvent]} calendars={calendars} />,
      );
      await act(async () => {});
      expect(screen.getByTestId("agenda-mock").textContent).toBe("1");
      expect(screen.queryByTestId("fullcalendar-mock")).toBeNull();
      unmount();
    }
  });

  it("category chips narrow Explorer events only; the sales chip toggles sales", async () => {
    const explorerCal = { ...calendars[0], id: "cal-exp", name: "event-explorer", isDefault: false } as CalendarType;
    const saleCal = { ...calendars[0], id: "cal-sale", name: "sale-ticket", isDefault: false } as CalendarType;
    const cals = [calendars[0], explorerCal, saleCal];
    const agenda = [
      { ...agendaEvent, id: "concert", category: "concert", calendarId: "cal-exp", calendarName: "event-explorer" },
      { ...agendaEvent, id: "film", category: "film", calendarId: "cal-exp", calendarName: "event-explorer" },
      { ...agendaEvent, id: "personal", category: "film" },
      { ...agendaEvent, id: "sale", category: "concert", calendarId: "cal-sale", calendarName: "sale-ticket", isSale: true },
    ];
    const quickFilter = { categories: ["concert" as const], hideSales: false };
    const { rerender } = render(
      <CalendarView initialEvents={[]} initialAgendaEvents={agenda} calendars={cals} quickFilter={quickFilter} />,
    );
    // Concert → Explorer concert + personal film + sale (film from Explorer is the only one hidden)
    expect(screen.getByTestId("agenda-mock")).toHaveTextContent("3");
    rerender(
      <CalendarView initialEvents={[]} initialAgendaEvents={agenda} calendars={cals} quickFilter={{ ...quickFilter, hideSales: true }} />,
    );
    expect(screen.getByTestId("agenda-mock")).toHaveTextContent("2");
  });

  it("applies the quick filter to FullCalendar Explorer events", async () => {
    localStorage.setItem("calendar.view", "dayGridMonth");
    const explorerCal = { ...calendars[0], id: "cal-exp", name: "event-reminders", isDefault: false } as CalendarType;
    const cals = [calendars[0], explorerCal];
    const concert = { ...ev("concert", "2026-10-27T10:00:00", "2026-10-27T12:00:00"), category: "concert", calendarId: "cal-exp", calendar: explorerCal } as EventType;
    const film = { ...ev("film", "2026-10-27T10:00:00", "2026-10-27T12:00:00"), category: "film", calendarId: "cal-exp", calendar: explorerCal } as EventType;
    const mine = { ...ev("mine", "2026-10-27T10:00:00", "2026-10-27T12:00:00"), category: "concert" } as EventType;
    await act(async () => {
      render(
        <CalendarView initialEvents={[concert, film, mine]} calendars={cals} quickFilter={{ categories: ["film"], hideSales: false }} />,
      );
    });
    await gridMounted();
    const fc = latestFCProps?.events as { id: string }[];
    // Legacy Explorer name still classifies as Explorer; personal events are untouched
    expect(fc.map((e) => e.id)).toEqual(["film", "mine"]);
  });

  it("Event Reminder: bookmarked events always show and are marked while on", async () => {
    localStorage.setItem("calendar.view", "dayGridMonth");
    const hiddenExplorer = { ...calendars[0], id: "cal-exp", name: "event-explorer", isDefault: false, isVisible: false } as CalendarType;
    const cals = [calendars[0], hiddenExplorer];
    const saved = { ...ev("saved", "2026-10-27T10:00:00", "2026-10-27T12:00:00"), category: "concert", calendarId: "cal-exp", calendar: hiddenExplorer } as EventType;
    const other = { ...ev("other", "2026-10-27T10:00:00", "2026-10-27T12:00:00"), category: "concert", calendarId: "cal-exp", calendar: hiddenExplorer } as EventType;
    const bookmarks = [{ id: "saved", title: "saved", startTime: saved.startTime, endTime: saved.endTime, allDay: false, calendarName: "event-explorer", calendarColor: "#000" }];
    const props = {
      initialEvents: [saved, other], calendars: cals, bookmarks,
      quickFilter: { categories: ["film" as const], hideSales: false }, locationFilter: "Japan",
    };
    let view!: ReturnType<typeof render>;
    await act(async () => { view = render(<CalendarView {...props} showReminders />); });
    await gridMounted();
    let fc = latestFCProps?.events as { id: string; borderColor: string; extendedProps: { isReminder: boolean } }[];
    // Hidden calendar, non-matching category and location — still shown, flagged as a reminder
    expect(fc.map((e) => e.id)).toEqual(["saved"]);
    expect(fc[0].extendedProps.isReminder).toBe(true);
    expect(fc[0].borderColor).toBe("#f59e0b");

    // Switch off → the bookmark behaves like any event of its (hidden) calendar
    await act(async () => { view.rerender(<CalendarView {...props} showReminders={false} />); });
    fc = latestFCProps?.events as typeof fc;
    expect(fc).toEqual([]);
  });

  it("Event Reminder: bookmarked agenda rows get the 🔔 prefix", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, json: async () => [] }));
    const agenda = [{ ...agendaEvent, id: "a1" }, { ...agendaEvent, id: "a2" }];
    const bookmarks = [{ id: "a1", title: "Concert", startTime: agendaEvent.start, endTime: agendaEvent.end, allDay: false, calendarName: "My Calendar", calendarColor: "#000" }];
    await act(async () => {
      render(<CalendarView initialEvents={[]} initialAgendaEvents={agenda} calendars={calendars} bookmarks={bookmarks} showReminders />);
    });
    expect(screen.getByTestId("agenda-mock")).toHaveTextContent("2");
    expect(screen.getByTestId("agenda-mock").getAttribute("data-titles")).toBe("🔔 Concert|Concert");
    vi.unstubAllGlobals();
  });

  it("clash warnings: overlapping personal agenda events carry clashWith titles", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, json: async () => [] }));
    const agenda = [
      { ...agendaEvent, id: "a1", title: "Concert" },
      { ...agendaEvent, id: "a2", title: "Dinner", start: "2026-10-27T13:00:00.000Z", end: "2026-10-27T15:00:00.000Z" },
      { ...agendaEvent, id: "a3", title: "Later", start: "2026-10-27T20:00:00.000Z", end: "2026-10-27T21:00:00.000Z" },
    ];
    await act(async () => {
      render(<CalendarView initialEvents={[]} initialAgendaEvents={agenda} calendars={calendars} />);
    });
    expect(screen.getByTestId("agenda-mock").getAttribute("data-clash")).toBe("Dinner|Concert|");
    vi.unstubAllGlobals();
  });

  it("clash warnings: ticket-sale agenda events never clash", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, json: async () => [] }));
    const agenda = [
      { ...agendaEvent, id: "a1", title: "Concert" },
      { ...agendaEvent, id: "s1", title: "Sale", calendarName: "sale-ticket", isSale: true },
    ];
    await act(async () => {
      render(<CalendarView initialEvents={[]} initialAgendaEvents={agenda} calendars={calendars} />);
    });
    expect(screen.getByTestId("agenda-mock").getAttribute("data-clash")).toBe("|");
    vi.unstubAllGlobals();
  });

  it("clash warnings: grid event titles get the ⚠️ prefix", async () => {
    localStorage.setItem("calendar.view", "dayGridMonth");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, json: async () => [] }));
    const events = [
      ev("g1", "2026-10-27T12:00:00.000Z", "2026-10-27T14:00:00.000Z"),
      ev("g2", "2026-10-27T13:00:00.000Z", "2026-10-27T15:00:00.000Z"),
      ev("g3", "2026-10-28T13:00:00.000Z", "2026-10-28T15:00:00.000Z"),
    ];
    await act(async () => {
      render(<CalendarView initialEvents={events} initialAgendaEvents={[]} calendars={calendars} />);
    });
    await gridMounted();
    const fc = latestFCProps?.events as { id: string; title: string }[];
    expect(fc.map((e) => e.title)).toEqual(["⚠️ g1", "⚠️ g2", "g3"]);
    vi.unstubAllGlobals();
  });

  it("Event Reminder: refetches the agenda once when a bookmark from a hidden calendar is missing", async () => {
    const hiddenExplorer = { ...calendars[0], id: "cal-exp", name: "event-explorer", isDefault: false, isVisible: false } as CalendarType;
    const cals = [calendars[0], hiddenExplorer];
    const start = new Date(Date.now() + 86400000).toISOString();
    const end = new Date(Date.now() + 90000000).toISOString();
    const saved = { ...ev("saved", start, end), title: "Saved", calendarId: "cal-exp", calendar: hiddenExplorer } as EventType;
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => [saved] });
    vi.stubGlobal("fetch", fetchMock);
    const bookmarks = [{ id: "saved", title: "Saved", startTime: start, endTime: end, allDay: false, calendarName: "event-explorer", calendarColor: "#000" }];
    let view!: ReturnType<typeof render>;
    await act(async () => {
      view = render(<CalendarView initialEvents={[]} initialAgendaEvents={[]} calendars={cals} bookmarks={bookmarks} showReminders />);
    });
    await act(async () => {
      view.rerender(<CalendarView initialEvents={[]} initialAgendaEvents={[]} calendars={cals} bookmarks={[...bookmarks]} showReminders />);
    });
    const agendaCalls = fetchMock.mock.calls.filter(([url]) => String(url).startsWith("/api/events?"));
    expect(agendaCalls).toHaveLength(1);
    expect(screen.getByTestId("agenda-mock").getAttribute("data-titles")).toBe("🔔 Saved");
    vi.unstubAllGlobals();
  });

  it("hides a period event once a visit for it is loaded (grid and agenda)", async () => {
    localStorage.setItem("calendar.view", "dayGridMonth");
    const period = ev("period", "2026-10-20T00:00:00", "2026-11-05T00:00:00");
    const visit = { ...ev("visit", "2026-10-27T10:00:00", "2026-10-27T12:00:00"), sourceEventId: "period" } as EventType;
    await act(async () => {
      render(<CalendarView initialEvents={[period, visit]} calendars={calendars} />);
    });
    await gridMounted();
    expect((latestFCProps?.events as { id: string }[]).map((e) => e.id)).toEqual(["visit"]);
  });

  it("onVisitCreated inserts the visit so its period disappears immediately", async () => {
    localStorage.setItem("calendar.view", "dayGridMonth");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, json: async () => [] }));
    const period = ev("period", "2026-10-20T00:00:00", "2026-11-05T00:00:00");
    await act(async () => {
      render(<CalendarView initialEvents={[period]} calendars={calendars} openEventId="period" />);
    });
    await gridMounted();
    await screen.findByTestId("event-modal");
    expect((latestFCProps?.events as { id: string }[]).map((e) => e.id)).toEqual(["period"]);
    const visit = { ...ev("visit", "2026-10-27T10:00:00", "2026-10-27T12:00:00"), sourceEventId: "period" } as EventType;
    await act(async () => { (latestModalProps?.onVisitCreated as (v: EventType) => void)(visit); });
    expect((latestFCProps?.events as { id: string }[]).map((e) => e.id)).toEqual(["visit"]);
    expect(typeof latestModalProps?.onOpenEvent).toBe("function");
    vi.unstubAllGlobals();
  });

  it("respects a stored view", async () => {
    localStorage.setItem("calendar.view", "timeGridWeek");
    await act(async () => { render(<CalendarView initialEvents={[]} calendars={calendars} />); });
    await gridMounted();
    expect(screen.queryByTestId("agenda-mock")).toBeNull();
    expect(latestFCProps?.initialView).toBe("timeGridWeek");
  });

  it("switches from the Upcoming tab to Month and persists it", async () => {
    await act(async () => { render(<CalendarView initialEvents={[]} calendars={calendars} />); });
    const group = screen.getByRole("group", { name: "Calendar view" });
    expect(within(group).getByRole("button", { name: "Upcoming" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(within(group).getByRole("button", { name: "Month" }));
    await gridMounted();
    expect(latestFCProps?.initialView).toBe("dayGridMonth");
    expect(localStorage.getItem("calendar.view")).toBe("dayGridMonth");
    expect(within(group).getByRole("button", { name: "Month" })).toHaveAttribute("aria-pressed", "true");
  });

  it("deep link ?date= starts in a calendar view on that date", async () => {
    window.history.replaceState(null, "", "/calendar?event=e1&date=2026-12-24");
    await act(async () => { render(<CalendarView initialEvents={[]} calendars={calendars} />); });
    await gridMounted();
    expect(screen.queryByTestId("agenda-mock")).toBeNull();
    expect(latestFCProps?.initialView).toBe("dayGridMonth");
    expect(latestFCProps?.initialDate).toBe("2026-12-24");
  });

  it("deep link date is used once: cleared after datesSet, forced view not persisted", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => [] }));
    window.history.replaceState(null, "", "/calendar?date=2026-12-01");
    const onVisibleDateChange = vi.fn();
    await act(async () => {
      render(<CalendarView initialEvents={[]} calendars={calendars} onVisibleDateChange={onVisibleDateChange} />);
    });
    await gridMounted();
    expect(latestFCProps?.initialDate).toBe("2026-12-01");
    await act(async () => { await fireDatesSet("dayGridMonth", "2026-11-29", "2027-01-10", "2026-12-01"); });
    expect(latestFCProps?.initialDate).toBeUndefined();
    expect(localStorage.getItem("calendar.view")).toBeNull();
    expect(onVisibleDateChange).toHaveBeenCalledWith(new Date("2026-12-01T00:00:00"));
    vi.unstubAllGlobals();
  });

  it("deep link opens the event modal", async () => {
    window.history.replaceState(null, "", "/calendar?event=e1&date=2026-12-24");
    const e1 = ev("e1", "2026-12-24T10:00:00.000Z", "2026-12-24T11:00:00.000Z");
    await act(async () => {
      render(<CalendarView initialEvents={[e1]} calendars={calendars} openEventId="e1" />);
    });
    expect((await screen.findByTestId("event-modal")).textContent).toBe("e1");
  });
});

describe("CalendarView — agenda refresh", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    latestFCProps = null;
    localStorage.clear();
    window.history.replaceState(null, "", "/calendar");
    stubMatchMedia(false);
  });

  it("refetches when the tab becomes visible and ignores out-of-order responses", async () => {
    const resolvers: ((v: unknown) => void)[] = [];
    const fetchMock = vi.fn(() => new Promise((r) => resolvers.push(r)));
    vi.stubGlobal("fetch", fetchMock);
    await act(async () => {
      render(<CalendarView initialEvents={[]} initialAgendaEvents={[agendaEvent]} calendars={calendars} />);
    });
    // Refetches are throttled to one per minute: a second flip right away is
    // skipped, one after the window refetches.
    const nowSpy = vi.spyOn(Date, "now");
    const t0 = Date.now();
    nowSpy.mockReturnValue(t0);
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    nowSpy.mockReturnValue(t0 + 61_000);
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    nowSpy.mockRestore();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const reply = (events: EventType[]) => ({ ok: true, json: async () => events });
    const e = (id: string) => ev(id, "2026-10-27T10:00:00.000Z", "2026-10-27T11:00:00.000Z");
    // Newer request answers first (3 events), then the stale one (1 event) lands
    await act(async () => { resolvers[1](reply([e("a"), e("b"), e("c")])); });
    await act(async () => { resolvers[0](reply([e("z")])); });
    expect(screen.getByTestId("agenda-mock").textContent).toBe("3");
    vi.unstubAllGlobals();
  });
});

describe("CalendarView — list view collapses multi-day events", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    latestFCProps = null;
    localStorage.clear();
    window.history.replaceState(null, "", "/calendar");
    stubMatchMedia(false);
    localStorage.setItem("calendar.view", "listWeek");
  });

  it("shows a multi-day event once, on the first visible day, with its end date", async () => {
    const run = ev("run", "2026-10-20T10:00:00", "2026-11-05T18:00:00");
    const short = ev("short", "2026-10-27T10:00:00", "2026-10-27T12:00:00");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => [run, short] }));
    await act(async () => {
      render(<CalendarView initialEvents={[run, short]} calendars={calendars} />);
    });
    await gridMounted();
    await act(async () => { await fireDatesSet("listWeek", "2026-10-25", "2026-11-01"); });
    const fc = latestFCProps?.events as { id: string; start: string; end: string; allDay: boolean; extendedProps: { untilDate?: string } }[];
    const byId = Object.fromEntries(fc.map((e) => [e.id, e]));
    expect(byId.run).toMatchObject({ start: "2026-10-25", end: "2026-10-26", allDay: true });
    expect(byId.run.extendedProps.untilDate).toBe("2026-11-05");
    expect(byId.short.start).toBe("2026-10-27T10:00:00");
    expect(byId.short.extendedProps.untilDate).toBeUndefined();
    vi.unstubAllGlobals();
  });

  it("reads all-day rows (UTC midnight, exclusive end) without a day of drift", async () => {
    const oneDay = { ...ev("one", "2026-10-27T00:00:00.000Z", "2026-10-28T00:00:00.000Z"), allDay: true } as EventType;
    const twoDay = { ...ev("two", "2026-10-27T00:00:00.000Z", "2026-10-29T00:00:00.000Z"), allDay: true } as EventType;
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => [oneDay, twoDay] }));
    await act(async () => {
      render(<CalendarView initialEvents={[oneDay, twoDay]} calendars={calendars} />);
    });
    await gridMounted();
    await act(async () => { await fireDatesSet("listWeek", "2026-10-25", "2026-11-01"); });
    const fc = latestFCProps?.events as { id: string; extendedProps: { untilDate?: string } }[];
    const byId = Object.fromEntries(fc.map((e) => [e.id, e]));
    expect(byId.one.extendedProps.untilDate).toBeUndefined();
    expect(byId.two.extendedProps.untilDate).toBe("2026-10-28");
    vi.unstubAllGlobals();
  });
});

describe("CalendarView — long event styling and ordering", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    latestFCProps = null;
    localStorage.clear();
    window.history.replaceState(null, "", "/calendar");
    stubMatchMedia(false);
    localStorage.setItem("calendar.view", "dayGridMonth");
  });

  it("flags >=3 day events as long, ranks them after short ones, and adds the class", async () => {
    const short = ev("short", "2026-11-03T10:00:00.000Z", "2026-11-03T12:00:00.000Z");
    const long = ev("long", "2026-11-01T00:00:00.000Z", "2026-11-10T00:00:00.000Z");
    await act(async () => {
      render(<CalendarView initialEvents={[short, long]} calendars={calendars} />);
    });
    await gridMounted();
    const fc = latestFCProps?.events as { id: string; extendedProps: { isLong: boolean; rank: number } }[];
    const byId = Object.fromEntries(fc.map((e) => [e.id, e.extendedProps]));
    expect(byId.short).toMatchObject({ isLong: false, rank: 0 });
    expect(byId.long).toMatchObject({ isLong: true, rank: 1 });
    expect(latestFCProps?.eventOrder).toBe("rank,start,-duration,allDay,title");
    const classNames = latestFCProps?.eventClassNames as (a: unknown) => string[];
    const mk = (isLong: boolean) => ({ event: { allDay: true, id: "x", extendedProps: { isLong } }, view: { type: "dayGridMonth" } });
    expect(classNames(mk(true))).toContain("fc-event-long");
    expect(classNames(mk(false))).not.toContain("fc-event-long");
  });
});
