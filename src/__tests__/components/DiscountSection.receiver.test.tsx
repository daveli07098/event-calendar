import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DiscountSection } from "@/components/tickets/DiscountSection";
import { PAGE_MESSAGE_TYPE } from "@/lib/discounts/bookmarklet";

// vi.mock must live in this file so Vitest hoists it above the sonner import below.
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

const CALENDARS = [
  { id: "cal-1", userId: "u1", name: "Personal", color: "#f00", isDefault: true, isVisible: true, googleCalendarId: null, shareToken: null, shareMode: null, createdAt: "", updatedAt: "" },
];

type FetchHandler = () => Promise<Response> | Response;

function fetchStub(overrides: Record<string, FetchHandler> = {}) {
  return vi.fn((url: string, init?: RequestInit) => {
    const method = (init?.method ?? "GET").toUpperCase();
    const key = `${method} ${url}`;
    if (overrides[key]) return Promise.resolve(overrides[key]());
    if (url === "/api/calendars") return Promise.resolve({ ok: true, json: async () => CALENDARS } as Response);
    if (url === "/api/discounts/sources") return Promise.resolve({ ok: true, json: async () => ({ sources: [] }) } as Response);
    return Promise.resolve({ ok: true, json: async () => ({}) } as Response);
  });
}

const SHOP_ORIGIN = "https://fanatics.com";
const SHOP_URL = "https://fanatics.com/nba/sale";
// Must clear the new receiver's 100-readable-char "thin content" floor (see
// classifyReceivedPage in DiscountSection.tsx) so these non-thin-content
// tests still exercise the normal (non-warning) confirm strip.
const HTML =
  "<html><body>Summer sale 30% off code SAVE30. Free shipping on all orders over $50 this weekend only, while supplies last.</body></html>";

/** Puts the app on the same URL the bookmarklet's window.open() target uses. */
function goToReceiveUrl() {
  window.history.pushState({}, "", "/tickets?section=discounts&receive=1");
}

function postDiscountPage(overrides: Record<string, unknown> = {}) {
  const data = { type: PAGE_MESSAGE_TYPE, v: 1, url: SHOP_URL, title: "NBA Sale", html: HTML, ...overrides };
  act(() => {
    window.dispatchEvent(new MessageEvent("message", { data, origin: SHOP_ORIGIN }));
  });
}

describe("DiscountSection — bookmarklet receiver", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    window.history.pushState({}, "", "/");
  });

  it("accepts a valid ec-discount-page message matched to an existing source, and scans it on 'Scan now'", async () => {
    goToReceiveUrl();
    const fetchMock = fetchStub({
      "GET /api/discounts/sources": () => ({ ok: true, json: async () => ({ sources: [SHOP_URL] }) }) as Response,
      "POST /api/discounts/scan": () => ({ ok: true, json: async () => ({ result: null }) }) as Response,
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<DiscountSection />);
    await screen.findByText("fanatics.com"); // the custom source row from the sources GET

    postDiscountPage();

    await screen.findByText(/received page from/i);
    expect(screen.getByText("fanatics.com", { selector: "strong" })).toBeInTheDocument();
    // ~2 KB of pasted HTML rounds up to at least 1 KB.
    expect(screen.getByText(/\(\d+ KB\)/)).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /^scan now$/i }));

    await waitFor(() => {
      const scanCalls = fetchMock.mock.calls.filter(([url]) => url === "/api/discounts/scan");
      expect(scanCalls.length).toBeGreaterThan(0);
    });
    const scanCalls = fetchMock.mock.calls.filter(([url]) => url === "/api/discounts/scan");
    const lastBody = JSON.parse((scanCalls.at(-1)![1] as RequestInit).body as string);
    expect(lastBody).toEqual({ url: SHOP_URL, pageContent: HTML });

    // The strip is gone once "Scan now" is clicked.
    expect(screen.queryByText(/received page from/i)).not.toBeInTheDocument();
  });

  it("strips receive=1 from the URL once a page is accepted", async () => {
    goToReceiveUrl();
    vi.stubGlobal("fetch", fetchStub());
    render(<DiscountSection />);
    await screen.findByText("marathonsports.hkstore.com");

    postDiscountPage();

    await screen.findByText(/received page from/i);
    expect(window.location.search).not.toContain("receive=1");
  });

  it("rejects a message with the wrong type", async () => {
    goToReceiveUrl();
    vi.stubGlobal("fetch", fetchStub());
    render(<DiscountSection />);
    await screen.findByText("marathonsports.hkstore.com");

    postDiscountPage({ type: "some-other-type" });

    expect(screen.queryByText(/received page from/i)).not.toBeInTheDocument();
  });

  it("rejects a message whose url hostname doesn't match the sending window's origin (spoofed url)", async () => {
    goToReceiveUrl();
    vi.stubGlobal("fetch", fetchStub());
    render(<DiscountSection />);
    await screen.findByText("marathonsports.hkstore.com");

    // Claims to be nike.com while actually posted from fanatics.com.
    postDiscountPage({ url: "https://www.nike.com/sale" });

    expect(screen.queryByText(/received page from/i)).not.toBeInTheDocument();
  });

  it("rejects an oversized html payload", async () => {
    goToReceiveUrl();
    vi.stubGlobal("fetch", fetchStub());
    render(<DiscountSection />);
    await screen.findByText("marathonsports.hkstore.com");

    postDiscountPage({ html: "x".repeat(400_001) });

    expect(screen.queryByText(/received page from/i)).not.toBeInTheDocument();
  });

  it("does nothing when the URL has no receive=1 param (normal page load)", async () => {
    vi.stubGlobal("fetch", fetchStub());
    render(<DiscountSection />);
    await screen.findByText("marathonsports.hkstore.com");

    postDiscountPage();

    expect(screen.queryByText(/received page from/i)).not.toBeInTheDocument();
  });

  it("offers 'Add as source & scan' when the received page's host isn't in the source list, and saves it before scanning", async () => {
    goToReceiveUrl();
    const fetchMock = fetchStub({
      "PUT /api/discounts/sources": () => ({ ok: true, json: async () => ({ sources: [SHOP_URL] }) }) as Response,
      "POST /api/discounts/scan": () => ({ ok: true, json: async () => ({ result: null }) }) as Response,
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<DiscountSection />);
    await screen.findByText("marathonsports.hkstore.com");

    postDiscountPage();

    await screen.findByText(/not yet in your sources/i);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /add as source & scan/i }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/discounts/sources",
        expect.objectContaining({ method: "PUT" })
      );
    });
    await waitFor(() => {
      const scanCalls = fetchMock.mock.calls.filter(([url]) => url === "/api/discounts/scan");
      expect(scanCalls.length).toBeGreaterThan(0);
    });
  });

  it("dismisses the strip without scanning", async () => {
    goToReceiveUrl();
    const fetchMock = fetchStub();
    vi.stubGlobal("fetch", fetchMock);
    render(<DiscountSection />);
    await screen.findByText("marathonsports.hkstore.com");

    postDiscountPage();
    await screen.findByText(/received page from/i);

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /^dismiss$/i }));

    expect(screen.queryByText(/received page from/i)).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([url]) => url === "/api/discounts/scan")).toBe(false);
  });

  // Same shape blocked.test.ts uses for a spoofed-headers Akamai stub: small
  // body carrying "page_owner":"AKAMAI" plus the visible "Access Denied"
  // copy real users see on the interstitial.
  const AKAMAI_BLOCK_HTML =
    '<html><body><script>var akamai={"page_owner":"AKAMAI","bm_so":"1"};</script>Access Denied</body></html>';
  // Well under the 100-readable-char floor once tags/head/body chrome strip out.
  const THIN_HTML = '<html><head><title>Loading…</title></head><body><div id="root"></div></body></html>';

  it("shows a block-page warning (no 'Scan now') for a bot-wall page, and 'Check via <fallback>' runs a URL-only scan", async () => {
    goToReceiveUrl();
    const fetchMock = fetchStub({
      "GET /api/discounts/sources": () => ({ ok: true, json: async () => ({ sources: [SHOP_URL] }) }) as Response,
      "POST /api/discounts/scan": () => ({ ok: true, json: async () => ({ result: null }) }) as Response,
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<DiscountSection />);
    await screen.findByText("fanatics.com");

    postDiscountPage({ html: AKAMAI_BLOCK_HTML });

    await screen.findByText(/showed a block page instead of the shop \(akamai bot protection\)/i);
    expect(screen.queryByText(/received page from/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /scan now|add as source/i })).not.toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /check via coupons\.com — fanatics/i }));

    await waitFor(() => {
      const scanCalls = fetchMock.mock.calls.filter(([url]) => url === "/api/discounts/scan");
      expect(scanCalls.length).toBeGreaterThan(0);
    });
    const scanCalls = fetchMock.mock.calls.filter(([url]) => url === "/api/discounts/scan");
    const lastBody = JSON.parse((scanCalls.at(-1)![1] as RequestInit).body as string);
    // URL-only — no pageContent, so the server does its own fetch+block
    // detection and falls back to the configured source on its own.
    expect(lastBody).toEqual({ url: SHOP_URL });
    expect(lastBody).not.toHaveProperty("pageContent");

    expect(screen.queryByText(/showed a block page/i)).not.toBeInTheDocument();
  });

  it("shows a 'hadn't finished loading' warning for a near-empty (thin-content) received page", async () => {
    goToReceiveUrl();
    vi.stubGlobal("fetch", fetchStub());
    render(<DiscountSection />);
    await screen.findByText("marathonsports.hkstore.com");

    postDiscountPage({ html: THIN_HTML });

    await screen.findByText(/hadn't finished loading/i);
    expect(screen.queryByText(/received page from/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /scan now|add as source/i })).not.toBeInTheDocument();
  });

  it("names the actual detected block reason, not always 'Access Denied'", async () => {
    goToReceiveUrl();
    vi.stubGlobal("fetch", fetchStub());
    render(<DiscountSection />);
    await screen.findByText("marathonsports.hkstore.com");

    postDiscountPage({ html: "<html><body>Just a moment...</body></html>" });

    await screen.findByText(/showed a block page instead of the shop \(cloudflare challenge\)/i);
  });

  it("shows only Dismiss (no 'Check via') for a blocked host with no fallback source", async () => {
    goToReceiveUrl();
    vi.stubGlobal("fetch", fetchStub());
    render(<DiscountSection />);
    await screen.findByText("marathonsports.hkstore.com");

    // postDiscountPage's origin is fixed to SHOP_ORIGIN, so post directly for the other host.
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          data: { type: PAGE_MESSAGE_TYPE, v: 1, url: "https://unlisted-shop.example/sale", title: "", html: "<html><body>Access Denied</body></html>" },
          origin: "https://unlisted-shop.example",
        }),
      );
    });

    await screen.findByText(/unlisted-shop\.example showed a block page instead of the shop \(access denied\)/i);
    expect(screen.getByRole("button", { name: /^dismiss$/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /check via/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /scan now|add as source/i })).not.toBeInTheDocument();
  });
});
