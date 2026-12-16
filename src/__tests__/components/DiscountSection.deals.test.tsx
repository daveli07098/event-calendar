import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DiscountSection } from "@/components/tickets/DiscountSection";
import { dealKey, parsePercent } from "@/lib/discounts/deal-key";
import type { DiscountScanResult } from "@/lib/discounts/types";

vi.mock("sonner", () => ({
  toast: { warning: vi.fn(), success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

vi.mock("@/components/ui/select", () => ({
  Select: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  SelectTrigger: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  SelectValue: () => null,
  SelectContent: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  SelectItem: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
}));

const MARATHON = "https://marathonsports.hkstore.com/marathon_tc_hk/";
const GIGA = "https://gigasports.hkstore.com/gigasports_tc_hk/";

const CALENDARS = [
  { id: "cal-1", userId: "u1", name: "Personal", color: "#f00", isDefault: true, isVisible: true, googleCalendarId: null, shareToken: null, shareMode: null, createdAt: "", updatedAt: "" },
];

function result(overrides: Partial<DiscountScanResult> = {}): DiscountScanResult {
  return {
    hasDiscount: true,
    confidence: "high",
    title: "Sale",
    discountSummary: null,
    discountPercent: "30%",
    promoCode: null,
    startDate: null,
    endDate: null,
    categories: [],
    offers: [],
    evidence: [],
    items: [],
    sourceUrl: MARATHON,
    url: null,
    aiUsed: "gemini",
    tokensUsed: 1,
    ...overrides,
  } as DiscountScanResult;
}

function ymd(offsetDays: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function store(entries: Record<string, DiscountScanResult>) {
  const checkedAt = new Date().toISOString();
  localStorage.setItem(
    "discount-results",
    JSON.stringify(Object.fromEntries(Object.entries(entries).map(([u, r]) => [u, { result: r, checkedAt }]))),
  );
}

function fetchStub(events: unknown = [], postBody: unknown = { id: "evt-new" }) {
  return vi.fn((url: string, init?: RequestInit) => {
    const method = (init?.method ?? "GET").toUpperCase();
    if (url === "/api/calendars") return Promise.resolve({ ok: true, json: async () => CALENDARS } as Response);
    if (url === "/api/discounts/sources") return Promise.resolve({ ok: true, json: async () => ({ sources: [] }) } as Response);
    if (url.startsWith("/api/events?")) return Promise.resolve({ ok: true, json: async () => events } as Response);
    if (url === "/api/events" && method === "POST") return Promise.resolve({ ok: true, json: async () => postBody } as Response);
    return Promise.resolve({ ok: true, json: async () => ({}) } as Response);
  });
}

describe("dealKey / parsePercent", () => {
  it("is stable across case/whitespace and distinguishes promo, title and end date", () => {
    const a = dealKey({ sourceUrl: MARATHON, promoCode: "SAVE", title: " Sale ", endDate: "2030-01-01" });
    expect(dealKey({ sourceUrl: MARATHON, promoCode: "save", title: "sale", endDate: "2030-01-01" })).toBe(a);
    expect(dealKey({ sourceUrl: MARATHON, promoCode: "SAVE", title: "Sale", endDate: "2030-01-02" })).not.toBe(a);
  });

  it("takes the highest percentage in a string", () => {
    expect(parsePercent("up to 70%")).toBe(70);
    expect(parsePercent("20% off, 50 % off members")).toBe(50);
    expect(parsePercent("buy one get one")).toBeNull();
  });
});

describe("DiscountSection — best deals overview", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });
  afterEach(() => vi.unstubAllGlobals());

  it("shows an empty state hinting at Check all when nothing has been scanned", async () => {
    vi.stubGlobal("fetch", fetchStub());
    render(<DiscountSection />);
    expect(await screen.findByText(/no live deals yet/i)).toBeInTheDocument();
  });

  it("hides expired deals and sorts by highest % then by ending soonest", async () => {
    store({
      [MARATHON]: result({ sourceUrl: MARATHON, discountPercent: "30%", endDate: ymd(2), promoCode: "MARA30" }),
      [GIGA]: result({ sourceUrl: GIGA, discountPercent: "60%", endDate: ymd(20) }),
      "https://www.skechers.com.hk/": result({ sourceUrl: "https://www.skechers.com.hk/", discountPercent: "90%", endDate: ymd(-3) }),
    });
    vi.stubGlobal("fetch", fetchStub());
    render(<DiscountSection />);

    const card = (await screen.findByText("Best deals")).closest("[data-slot='card']") as HTMLElement;
    const hosts = () => within(card).getAllByRole("listitem").map((li) => li.querySelector("p")?.textContent);
    await waitFor(() => expect(hosts()).toEqual(["gigasports.hkstore.com", "marathonsports.hkstore.com"]));
    expect(within(card).queryByText("90%")).not.toBeInTheDocument();
    expect(within(card).getByRole("button", { name: /mara30/i })).toBeInTheDocument();

    await userEvent.setup().click(within(card).getByRole("button", { name: /ending soonest/i }));
    expect(hosts()).toEqual(["marathonsports.hkstore.com", "gigasports.hkstore.com"]);
  });
});

describe("DiscountSection — no double-add", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });
  afterEach(() => vi.unstubAllGlobals());

  it("persists 'Added' by deal key, so it survives a remount", async () => {
    store({ [MARATHON]: result({ endDate: ymd(5) }) });
    const fetchMock = fetchStub();
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    const { unmount } = render(<DiscountSection />);

    await user.click(await screen.findByRole("button", { name: /^add to calendar$/i }));
    const dialog = await screen.findByRole("dialog");
    await waitFor(() => expect(within(dialog).getByRole("button", { name: /^add to calendar$/i })).toBeEnabled());
    await user.click(within(dialog).getByRole("button", { name: /^add to calendar$/i }));

    await waitFor(() => expect(screen.getByText(/^Added/)).toBeInTheDocument());
    expect(JSON.parse(localStorage.getItem("discount-added")!)[dealKey(result({ endDate: ymd(5) }))].eventId).toBe("evt-new");

    unmount();
    render(<DiscountSection />);
    expect(await screen.findByText(/^Added/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^add to calendar$/i })).not.toBeInTheDocument();
  });

  it("offers a link instead of the Add button when a same-title all-day event already exists", async () => {
    const r = result({ endDate: ymd(5), startDate: ymd(1) });
    store({ [MARATHON]: r });
    vi.stubGlobal(
      "fetch",
      fetchStub([
        { id: "evt-1", title: "🏷️ Sale (until Dec 1, 2030)", allDay: true, startTime: `${ymd(1)}T00:00:00.000Z` },
        { id: "evt-2", title: "🏷️ Sale", allDay: false, startTime: `${ymd(1)}T10:00:00.000Z` },
      ]),
    );
    const user = userEvent.setup();
    render(<DiscountSection />);

    await user.click(await screen.findByRole("button", { name: /^add to calendar$/i }));
    const link = await screen.findByRole("link", { name: /already in calendar/i });
    expect(link).toHaveAttribute("href", `/calendar?event=evt-1&date=${ymd(1)}`);
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).queryByRole("button", { name: /^add to calendar$/i })).not.toBeInTheDocument();
  });
});
