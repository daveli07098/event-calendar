import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import type { AgendaEvent } from "@/lib/agenda";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

import { HomeDashboard, countdownLabel } from "@/components/home/HomeDashboard";
import { explorerWeek, upcomingSales } from "@/components/home/home-sections";

const TZ = "Asia/Hong_Kong";
const NOW = "2026-10-26T02:00:00Z"; // 10:00 HK, Monday

const base = {
  firstName: "Dave",
  nowIso: NOW,
  timeZone: TZ,
  events: [] as AgendaEvent[],
  explorer: [] as AgendaEvent[],
  countdowns: [],
  bookmarks: [],
  notes: [],
};

const fetchMock = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchMock);
  // useNow catches up to the real clock after mount; pin it to the seed time.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(NOW) });
});

afterEach(() => vi.useRealTimers());

let seq = 0;
function ev(title: string, calendarName: string, start: string, hours = 2, extra: Partial<AgendaEvent> = {}): AgendaEvent {
  return {
    id: `e${++seq}`,
    title,
    start,
    end: new Date(new Date(start).getTime() + hours * 3_600_000).toISOString(),
    allDay: false,
    calendarId: `cal-${calendarName}`,
    calendarName,
    color: "#123456",
    isSale: calendarName === "sale-ticket",
    ...extra,
  };
}

const section = (name: string) => screen.getByRole("region", { name });

describe("HomeDashboard", () => {
  it("renders the greeting, date and summary", () => {
    render(<HomeDashboard {...base} />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Good morning, Dave");
    expect(screen.getByText("Monday 26 October")).toBeTruthy();
    expect(screen.queryByText("Nothing on today")).toBeNull();
    expect(screen.getByRole("link", { name: /Create your first event/ }).getAttribute("href")).toBe("/calendar");
  });

  it("shows countdown tiles and the empty hint", () => {
    const { unmount } = render(<HomeDashboard {...base} />);
    expect(within(section("Reminders")).getByText(/bookmark an event in the calendar/)).toBeTruthy();
    unmount();
    render(
      <HomeDashboard
        {...base}
        countdowns={[
          { eventId: "a", title: "NCT 127", start: "2026-11-07T10:00:00Z", allDay: false, color: "#f00", countdown: true },
          { eventId: "b", title: "Gig", start: "2026-10-26T10:00:00Z", allDay: false, color: "#0f0", countdown: true },
        ]}
      />,
    );
    const tiles = screen.getAllByTestId("countdown-tile");
    expect(tiles[0].textContent).toContain("in 12 d");
    expect(tiles[0].textContent).toContain("NCT 127");
    expect(tiles[1].textContent).toContain("in 8 h");
  });

  it("saves a URL note optimistically and links to the Event Section", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ id: "n1", text: "https://e.com/x", url: "https://e.com/x" }),
    });
    render(<HomeDashboard {...base} />);
    fireEvent.change(screen.getByLabelText("Quick note"), { target: { value: "https://e.com/x" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const link = await screen.findByText("Scan in Event Section →");
    expect(link.getAttribute("href")).toBe(`/tickets?url=${encodeURIComponent("https://e.com/x")}`);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(fetchMock.mock.calls[0][0]).toBe("/api/notes");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ text: "https://e.com/x" });
  });

  it("checks off a note", async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({}) });
    render(<HomeDashboard {...base} notes={[{ id: "n1", text: "buy milk" }]} />);
    fireEvent.click(screen.getByLabelText("Mark done: buy milk"));
    expect(screen.queryByText("buy milk")).toBeNull();
    expect(fetchMock.mock.calls[0][0]).toBe("/api/notes/n1");
    expect(fetchMock.mock.calls[0][1].method).toBe("PATCH");
  });

  it("pins a bookmark as a countdown", async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({}) });
    render(
      <HomeDashboard
        {...base}
        bookmarks={[{ eventId: "a", title: "NCT 127", start: "2026-11-07T10:00:00Z", allDay: false, color: "#f00", countdown: false }]}
      />,
    );
    fireEvent.click(screen.getByLabelText("Pin countdown for NCT 127"));
    expect(await screen.findByTestId("countdown-tile")).toBeTruthy();
    expect(fetchMock.mock.calls[0][0]).toBe("/api/bookmarks/a/countdown");
  });

  it("labels running and finished timed events", () => {
    const now = new Date(NOW);
    const ev = { allDay: false, start: "2026-10-26T01:00:00Z", end: "2026-10-26T03:00:00Z" };
    expect(countdownLabel(ev, now, TZ)).toBe("Now");
    expect(countdownLabel({ ...ev, end: "2026-10-26T01:30:00Z" }, now, TZ)).toBe("Ended");
    expect(countdownLabel({ allDay: false, start: "2026-10-24T01:00:00Z" }, now, TZ)).toBe("Ended");
  });

  it("disables actions on pending temp notes", async () => {
    fetchMock.mockReturnValue(new Promise(() => {}));
    render(<HomeDashboard {...base} />);
    fireEvent.change(screen.getByLabelText("Quick note"), { target: { value: "hello" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const del = await screen.findByLabelText("Delete note: hello");
    expect((del as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByLabelText("Mark done: hello") as HTMLButtonElement).disabled).toBe(true);
  });

  it("rolls back only the failed pin and can dismiss the error", async () => {
    fetchMock.mockResolvedValue({ ok: false });
    render(
      <HomeDashboard
        {...base}
        bookmarks={[{ eventId: "a", title: "NCT 127", start: "2026-11-07T10:00:00Z", allDay: false, color: "#f00", countdown: false }]}
      />,
    );
    fireEvent.click(screen.getByLabelText("Pin countdown for NCT 127"));
    expect((await screen.findByRole("alert")).textContent).toContain("Could not update the countdown");
    expect(screen.queryByTestId("countdown-tile")).toBeNull();
    fireEvent.click(screen.getByLabelText("Dismiss error"));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("HomeDashboard sections", () => {
  it("shows an empty state in every section", () => {
    render(<HomeDashboard {...base} />);
    expect(within(section("Ticket sales")).getByText(/no sales opening/)).toBeTruthy();
    expect(within(section("Reminders")).getByText(/bookmark an event/)).toBeTruthy();
    expect(within(section("Personal")).getByText(/nothing coming up in your own calendars/)).toBeTruthy();
    expect(within(section("This week in Explorer")).getByText(/nothing new in Event Explorer/)).toBeTruthy();
    expect(within(section("This week in Explorer")).getByRole("link", { name: /Open calendar/ }).getAttribute("href")).toBe("/calendar");
  });

  it("splits sale, personal and Explorer events into their own sections", () => {
    const events = [
      ev("Sale day 10", "sale-ticket", "2026-11-05T02:00:00Z", 1),
      ev("Sale day 15", "sale-ticket", "2026-11-10T02:00:00Z", 1),
      ev("Dentist", "My Calendar", "2026-10-26T06:00:00Z"),
      ev("Synced standup", "work@gmail.com", "2026-10-27T01:00:00Z", 1, { kind: "personal" }),
      // An Explorer row that slipped into events must not count as personal.
      ev("Legacy explorer gig", "event-reminders", "2026-10-26T11:00:00Z"),
    ];
    const explorer = [
      ev("Museum night", "event-reminders", "2026-10-27T10:00:00Z"),
      ev("Big concert", "event-explorer", "2026-10-29T11:00:00Z", 3, { kind: "explorer" }),
      ev("Next week fair", "event-explorer", "2026-11-04T02:00:00Z"),
    ];
    render(<HomeDashboard {...base} events={events} explorer={explorer} />);

    const sales = within(section("Ticket sales"));
    expect(sales.getByText("Sale day 10")).toBeTruthy();
    expect(sales.queryByText("Sale day 15")).toBeNull();

    const personal = within(section("Personal"));
    expect(personal.getByText("Dentist")).toBeTruthy();
    expect(personal.getByText("Synced standup")).toBeTruthy();
    expect(personal.queryByText("Legacy explorer gig")).toBeNull();
    expect(personal.queryByText("Sale day 10")).toBeNull();

    const strip = within(section("This week in Explorer"));
    expect(strip.getAllByTestId("explorer-card").map((c) => c.textContent)).toEqual([
      expect.stringContaining("Museum night"),
      expect.stringContaining("Big concert"),
    ]);
    expect(strip.queryByText("Next week fair")).toBeNull();
  });

  it("lists a bookmarked sale beyond the 7-day sale window under Reminders and deep-links to its day", () => {
    render(
      <HomeDashboard
        {...base}
        bookmarks={[
          { eventId: "s1", title: "Presale", start: "2026-11-05T02:00:00Z", end: "2026-11-05T03:00:00Z", allDay: false, color: "#a0f", countdown: false },
        ]}
      />,
    );
    const reminders = within(section("Reminders"));
    const row = reminders.getByTestId("reminder-row");
    expect(row.textContent).toContain("in 10 d");
    expect(reminders.getByText("Thu 5 Nov")).toBeTruthy();
    fireEvent.click(reminders.getByText("Presale"));
    expect(push).toHaveBeenCalledWith("/calendar?event=s1&date=2026-11-05");
  });

  it("shows a ticket status chip per reminder, hides skipped ones and prints the held-tickets line", () => {
    const bm = (eventId: string, title: string, status: "want" | "got" | "skipped", countdown = false) => ({
      eventId, title, start: "2026-10-28T11:00:00Z", allDay: false, color: "#a0f", countdown, status,
    });
    const skipped = bm("c", "Skipped gig", "skipped", true);
    render(
      <HomeDashboard
        {...base}
        bookmarks={[bm("a", "Got gig", "got"), bm("b", "Maybe gig", "want"), skipped]}
        countdowns={[skipped]}
        tickets={{ count: 3, totals: [{ currency: "HKD", amount: 2640 }] }}
      />,
    );
    const reminders = within(section("Reminders"));
    const rows = reminders.getAllByTestId("reminder-row");
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringContaining("Got gig🎟 Got"),
      expect.stringContaining("Maybe gig👀 Want"),
    ]);
    expect(reminders.queryByText("Skipped gig")).toBeNull();
    expect(reminders.queryByTestId("countdown-tile")).toBeNull(); // a skipped pin is hidden too
    expect(reminders.getByTestId("tickets-held").textContent).toBe("Tickets I hold: 3 · HK$2,640 total");
  });

  it("shows the held-tickets line even when no reminder falls in the agenda window", () => {
    render(<HomeDashboard {...base} tickets={{ count: 1, totals: [] }} />);
    const reminders = within(section("Reminders"));
    expect(reminders.getByTestId("tickets-held").textContent).toBe("Tickets I hold: 1");
    expect(reminders.getByText("No bookmarked events coming up")).toBeTruthy();
  });

  it("omits the held-tickets line when there are none", () => {
    render(<HomeDashboard {...base} tickets={{ count: 0, totals: [] }} />);
    expect(screen.queryByTestId("tickets-held")).toBeNull();
  });

  it("deep-links a personal event to its own day", () => {
    render(<HomeDashboard {...base} events={[ev("Dinner", "My Calendar", "2026-10-28T11:00:00Z")]} />);
    fireEvent.click(within(section("Personal")).getByText("Dinner"));
    expect(push).toHaveBeenCalledWith(expect.stringMatching(/^\/calendar\?event=e\d+&date=2026-10-28$/));
  });
});

describe("home section helpers", () => {
  const now = new Date(NOW);

  it("keeps sale openings within 14 days, soonest first", () => {
    const later = ev("b", "sale-ticket", "2026-11-08T02:00:00Z");
    const sooner = ev("a", "sale-ticket", "2026-10-27T02:00:00Z");
    const tooFar = ev("c", "sale-ticket", "2026-11-10T03:00:00Z");
    const gone = ev("d", "sale-ticket", "2026-10-26T00:30:00Z");
    expect(upcomingSales([later, tooFar, sooner, gone], now).map((e) => e.title)).toEqual(["a", "b"]);
  });

  it("caps the Explorer strip at 8 events starting this week", () => {
    const many = Array.from({ length: 12 }, (_, i) =>
      ev(`x${i}`, "event-explorer", new Date(Date.parse(NOW) + (i + 1) * 3 * 3_600_000).toISOString()),
    );
    const ongoing = ev("old run", "event-explorer", "2026-10-01T02:00:00Z", 24 * 40);
    const week = explorerWeek([ongoing, ...many], now, TZ);
    expect(week).toHaveLength(8);
    expect(week[0].e.title).toBe("x0");
    expect(week.some((x) => x.e.title === "old run")).toBe(false);
  });
});

describe("Reminders row cap", () => {
  it("shows 5 bookmark rows and expands with Show N more", () => {
    const bms = Array.from({ length: 7 }, (_, i) => ({
      eventId: `b${i}`, title: `Gig ${i}`, start: `2026-10-2${6 + (i % 3)}T11:00:00Z`, allDay: false, color: "#a0f", countdown: false,
    }));
    render(<HomeDashboard {...base} bookmarks={bms} />);
    const reminders = within(section("Reminders"));
    expect(reminders.getAllByTestId("reminder-row")).toHaveLength(5);
    fireEvent.click(reminders.getByRole("button", { name: "Show 2 more" }));
    expect(reminders.getAllByTestId("reminder-row")).toHaveLength(7);
  });
});

describe("HomeDashboard layout and Explorer", () => {
  const exp = (title: string, start: string, extra: Partial<AgendaEvent> = {}) =>
    ev(title, "event-explorer", start, 2, { kind: "explorer", ...extra });

  it("keeps the new-account links but drops the nav duplicates", () => {
    render(<HomeDashboard {...base} />);
    expect(screen.queryByRole("navigation", { name: "Quick links" })).toBeNull();
    expect(screen.getByRole("link", { name: /Reminders setup/ }).getAttribute("href")).toBe("/settings");
  });

  it("says when the next sale opens if it is under 48 h away", () => {
    // 2026-10-27T02:00Z = 10:00 HK tomorrow
    render(<HomeDashboard {...base} events={[ev("Sale", "sale-ticket", "2026-10-27T02:00:00Z", 1)]} />);
    expect(screen.getByText("1 sale opens tomorrow 10:00")).toBeTruthy();
  });

  it("filters Explorer cards with toggle chips and pages with Show more", () => {
    const explorer = [
      exp("Today gig", "2026-10-26T10:00:00Z"),
      exp("Tomorrow gig", "2026-10-27T10:00:00Z"),
      exp("Sat gig", "2026-10-31T10:00:00Z"),
      ...Array.from({ length: 7 }, (_, i) => exp(`Extra ${i}`, "2026-10-28T10:00:00Z")),
    ];
    render(<HomeDashboard {...base} explorer={explorer} />);
    const strip = within(section("This week in Explorer"));
    expect(strip.getAllByTestId("explorer-card")).toHaveLength(8);
    fireEvent.click(strip.getByRole("button", { name: /Show more/ }));
    expect(strip.getAllByTestId("explorer-card")).toHaveLength(10);

    const today = strip.getByRole("button", { name: /^Today/ });
    fireEvent.click(today);
    expect(today.getAttribute("aria-pressed")).toBe("true");
    expect(strip.getAllByTestId("explorer-card")).toHaveLength(1);
    fireEvent.click(strip.getByRole("button", { name: /^Weekend/ }));
    expect(strip.getByText("Sat gig")).toBeTruthy();
    expect(strip.getAllByTestId("explorer-card")).toHaveLength(1);
  });

  it("shows live chips and toggles a bookmark optimistically", async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ bookmarked: true }) });
    const soon = exp("Soon gig", "2026-10-26T04:00:00Z"); // 12:00 HK, in 2 h
    render(<HomeDashboard {...base} explorer={[soon]} />);
    const strip = within(section("This week in Explorer"));
    expect(strip.getByTestId("explorer-live").textContent).toBe("Starts in 2 h");
    const btn = strip.getByRole("button", { name: "Want: Soon gig" });
    fireEvent.click(btn);
    await waitFor(() => expect(strip.getByRole("button", { name: "Remove bookmark: Soon gig" }).getAttribute("aria-pressed")).toBe("true"));
    expect(fetchMock).toHaveBeenCalledWith(`/api/events/${soon.id}/bookmark`, expect.objectContaining({ method: "PUT" }));
  });
});

