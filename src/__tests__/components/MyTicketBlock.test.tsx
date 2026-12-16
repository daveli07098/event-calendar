import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";

const toastError = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { error: toastError } }));

import { MyTicketBlock } from "@/components/events/MyTicketBlock";

const fetchMock = vi.fn();
const json = (body: unknown, ok = true) => Promise.resolve({ ok, json: () => Promise.resolve(body) });
const patches = () =>
  fetchMock.mock.calls.filter(([, init]) => init?.method === "PATCH").map(([, init]) => JSON.parse(init.body));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockImplementation((_url: string, init?: RequestInit) =>
    init?.method === "PATCH"
      ? json({ bookmarked: true })
      : json({
          bookmarked: true,
          ticket: { status: "want", pricePaid: null, currency: null, seat: null, quantity: null, note: null },
        }),
  );
});
afterEach(() => vi.useRealTimers());

async function mount(props = {}) {
  const utils = render(<MyTicketBlock eventId="evt-1" {...props} />);
  await waitFor(() => expect((screen.getByRole("button", { name: /Want/ }) as HTMLButtonElement).disabled).toBe(false));
  return utils;
}

describe("MyTicketBlock", () => {
  it("loads the ticket and saves a status click immediately", async () => {
    await mount();
    expect(fetchMock.mock.calls[0][0]).toBe("/api/events/evt-1/bookmark");
    expect(screen.queryByLabelText("Price per ticket")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Got ticket/ }));
    await waitFor(() => expect(patches()).toEqual([{ status: "got" }]));
    expect(screen.getByRole("button", { name: /Got ticket/ }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByLabelText("Price per ticket")).toBeTruthy();
  });

  it("debounces field edits into one PATCH with the default currency", async () => {
    fetchMock.mockImplementation((_url: string, init?: RequestInit) =>
      init?.method === "PATCH"
        ? json({})
        : json({ bookmarked: true, ticket: { status: "got", pricePaid: null, currency: null, seat: null, quantity: null, note: null } }),
    );
    await mount({ eventSeat: "Block 1" });
    vi.useFakeTimers();
    fireEvent.change(screen.getByLabelText("Price per ticket"), { target: { value: "880" } });
    fireEvent.change(screen.getByLabelText("Quantity"), { target: { value: "2" } });
    expect(patches()).toEqual([]);
    await act(async () => { vi.advanceTimersByTime(800); });
    expect(patches()).toEqual([{ pricePaid: 880, currency: "HKD", quantity: 2 }]);
    // The event's shared seat is offered as the default for this user's seat.
    expect((screen.getByLabelText("My seat") as HTMLInputElement).placeholder).toContain("Block 1");
  });

  it("flushes a pending edit on unmount", async () => {
    fetchMock.mockImplementation((_url: string, init?: RequestInit) =>
      init?.method === "PATCH"
        ? json({})
        : json({ bookmarked: true, ticket: { status: "got", pricePaid: null, currency: "HKD", seat: null, quantity: null, note: null } }),
    );
    const { unmount } = await mount();
    fireEvent.change(screen.getByLabelText("Note"), { target: { value: " row near aisle " } });
    unmount();
    expect(patches()).toEqual([{ note: "row near aisle" }]);
  });

  it("reverts the status and toasts when saving fails", async () => {
    await mount();
    fetchMock.mockImplementation(() => json({ error: "Not bookmarked" }, false));
    fireEvent.click(screen.getByRole("button", { name: /Skipped/ }));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith("Not bookmarked"));
    expect(screen.getByRole("button", { name: /Want/ }).getAttribute("aria-pressed")).toBe("true");
  });
});
