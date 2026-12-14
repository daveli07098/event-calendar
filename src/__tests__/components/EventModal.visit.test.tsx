import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { EventModal } from "@/components/events/EventModal";
import type { CalendarType, EventType } from "@/types";

const calendars: CalendarType[] = [
  {
    id: "cal-1",
    userId: "user-1",
    name: "My Calendar",
    color: "#4285f4",
    isDefault: true,
    isVisible: true,
    googleCalendarId: null,
    shareToken: null,
    shareMode: null,
    createdAt: "2025-01-01T00:00:00Z",
    updatedAt: "2025-01-01T00:00:00Z",
  },
];

const base: EventType = {
  id: "evt-1",
  calendarId: "cal-1",
  title: "Concert",
  description: null,
  location: null,
  startTime: "2026-12-15T10:00:00Z",
  endTime: "2026-12-15T12:00:00Z",
  allDay: false,
  recurrenceRule: null,
  googleEventId: null,
  category: null,
  createdAt: "2025-01-01T00:00:00Z",
  updatedAt: "2025-01-01T00:00:00Z",
  calendar: calendars[0],
};

const period: EventType = {
  ...base,
  id: "period-1",
  title: "Pop-up Store",
  startTime: "2026-12-10T00:00:00Z",
  endTime: "2026-12-20T00:00:00Z",
  allDay: true,
};

const visit: EventType = {
  ...base,
  id: "visit-1",
  title: "Pop-up Store",
  startTime: "2026-12-15T02:00:00Z",
  endTime: "2026-12-15T04:00:00Z",
  sourceEventId: "period-1",
};

function jsonResponse(status: number, body: unknown) {
  return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } }));
}

describe("EventModal — Schedule my visit", () => {
  const baseProps = {
    open: true,
    onOpenChange: vi.fn(),
    calendars,
    defaultCalendarId: "cal-1",
    onSave: vi.fn().mockResolvedValue(undefined),
    onDelete: vi.fn().mockResolvedValue(undefined),
  };
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    fetchMock = vi.fn((url: string, init?: RequestInit) => {
      if (url === "/api/events/period-1/visit" && (!init || !init.method || init.method === "GET")) {
        return jsonResponse(404, { error: "No visit" });
      }
      if (url === "/api/events/period-1/visit" && init?.method === "POST") {
        return jsonResponse(201, visit);
      }
      if (url === "/api/events/period-1") return jsonResponse(200, period);
      return jsonResponse(404, {});
    });
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("does not offer a visit for a single-day event", async () => {
    render(<EventModal {...baseProps} event={base} />);
    await waitFor(() => expect(screen.getByDisplayValue("Concert")).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: /schedule my visit/i })).not.toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith("/api/events/evt-1/visit");
  });

  it("offers a visit on a multi-day event, even read-only, and creates it", async () => {
    const onVisitCreated = vi.fn();
    render(<EventModal {...baseProps} event={period} readOnly onVisitCreated={onVisitCreated} />);
    const button = await screen.findByRole("button", { name: /schedule my visit/i });
    await userEvent.click(button);
    const dateInput = document.getElementById("visit-date") as HTMLInputElement;
    expect(dateInput.min).toBe("2026-12-10");
    expect(dateInput.max).toBe("2026-12-19");
    expect((document.getElementById("visit-end") as HTMLInputElement).value).toBe("12:00");
    await userEvent.click(screen.getByRole("button", { name: /confirm visit/i }));
    await waitFor(() => expect(onVisitCreated).toHaveBeenCalledWith(expect.objectContaining({ id: "visit-1" })));
    const post = fetchMock.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === "POST");
    const body = JSON.parse((post![1] as RequestInit).body as string);
    expect(body.start < body.end).toBe(true);
    expect(await screen.findByText(/your visit:/i)).toBeInTheDocument();
  });

  it("shows the existing visit instead of the button", async () => {
    fetchMock.mockImplementation((url: string) =>
      url === "/api/events/period-1/visit" ? jsonResponse(200, visit) : jsonResponse(404, {}),
    );
    const onOpenEvent = vi.fn();
    render(<EventModal {...baseProps} event={period} onOpenEvent={onOpenEvent} />);
    const open = await screen.findByRole("button", { name: /open my visit/i });
    expect(screen.queryByRole("button", { name: /schedule my visit/i })).not.toBeInTheDocument();
    await userEvent.click(open);
    expect(onOpenEvent).toHaveBeenCalledWith("visit-1");
  });

  it("a visit shows 'Part of' the period and links back to it", async () => {
    const onOpenEvent = vi.fn();
    render(<EventModal {...baseProps} event={visit} onOpenEvent={onOpenEvent} />);
    expect(await screen.findByText("Pop-up Store", { selector: "span" })).toBeInTheDocument();
    expect(screen.getByText(/part of:/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /schedule my visit/i })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /open event/i }));
    expect(onOpenEvent).toHaveBeenCalledWith("period-1");
  });
});
