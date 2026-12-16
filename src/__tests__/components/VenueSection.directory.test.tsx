import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { VenueSeatMapConfig } from "@/lib/venue-seatmap/types";
import type { VenueSeatMapListEntry } from "@/lib/venue-seatmap/use-venue-seatmaps";

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }));

// The list of seat maps is controlled per test; the heavy panel is stubbed.
let seatMapEntries: VenueSeatMapListEntry[] = [];
vi.mock("@/lib/venue-seatmap/use-venue-seatmaps", async (orig) => ({
  ...(await orig<typeof import("@/lib/venue-seatmap/use-venue-seatmaps")>()),
  useVenueSeatMaps: () => ({ entries: seatMapEntries, approvedConfigs: [], loading: false, error: false, loaded: true }),
}));
vi.mock("@/components/venue/VenueSeatMapPanel", async (orig) => ({
  ...(await orig<typeof import("@/components/venue/VenueSeatMapPanel")>()),
  VenueSeatMapPanel: ({ venue, hidden }: { venue: { name: string }; hidden?: boolean }) => (
    <div data-testid={`panel-${venue.name}`} hidden={hidden}>panel</div>
  ),
}));

import { VenueSection } from "@/components/tickets/VenueSection";

const mk = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  id, name, aliases: [] as string[], address: null, city: "Hong Kong", country: "HK", tags: [] as string[], imageUrls: [], createdAt: "2025-01-01T00:00:00Z", ...extra,
});
const venues = [
  mk("v1", "Star Hall", { aliases: ["The Star"], tags: ["theatre"] }),
  mk("v2", "Harbour Dome", { city: "Kowloon" }),
  mk("v3", "啟德體育園 主場館"), // built-in registry venue: read-only
];
const draftEntry = (venueId: string): VenueSeatMapListEntry => ({
  venueId, venueName: "x", aliases: [], status: "draft", source: "ai-draft", planUrl: null, updatedAt: null,
  config: { id: "c", name: "c", aliases: [] } as unknown as VenueSeatMapConfig,
});

describe("VenueSection directory", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  let venuesStatus: number;

  beforeEach(() => {
    seatMapEntries = [];
    venuesStatus = 200;
    fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/venues" && !init?.method) return new Response(JSON.stringify(venues), { status: venuesStatus });
      if (url === "/api/venues/events") return new Response(JSON.stringify({ venues: [], unmatched: [] }), { status: 200 });
      if (url === "/api/venues/v1" && init?.method === "PATCH") {
        const body = JSON.parse(init.body as string);
        return new Response(JSON.stringify({ ...venues[0], ...body }), { status: 200 });
      }
      if (url === "/api/venues/v2" && init?.method === "PATCH") {
        return new Response(JSON.stringify({ error: 'A venue named "Star Hall" already exists' }), { status: 409 });
      }
      return new Response("{}", { status: 404 });
    });
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("shows an error state with Retry (not 'No venues yet') when the venue fetch fails, and recovers", async () => {
    venuesStatus = 500;
    const user = userEvent.setup();
    render(<VenueSection />);
    expect(await screen.findByText(/couldn.t load the venue directory/i)).toBeInTheDocument();
    expect(screen.queryByText(/no venues yet/i)).not.toBeInTheDocument();
    venuesStatus = 200;
    await user.click(screen.getByRole("button", { name: /retry/i }));
    expect(await screen.findByText("Star Hall")).toBeInTheDocument();
  });

  it("filters by name, alias, city and tag", async () => {
    const user = userEvent.setup();
    render(<VenueSection />);
    await screen.findByText("Star Hall");
    const search = screen.getByRole("searchbox", { name: /search venues/i });
    await user.type(search, "the star");
    expect(screen.getByText("Star Hall")).toBeInTheDocument();
    expect(screen.queryByText("Harbour Dome")).not.toBeInTheDocument();
    await user.clear(search);
    await user.type(search, "kowloon");
    expect(screen.queryByText("Star Hall")).not.toBeInTheDocument();
    expect(screen.getByText("Harbour Dome")).toBeInTheDocument();
    await user.clear(search);
    await user.type(search, "THEATRE");
    expect(screen.getByText("Star Hall")).toBeInTheDocument();
    await user.clear(search);
    await user.type(search, "zzz");
    expect(screen.getByText(/no venues match/i)).toBeInTheDocument();
  });

  it("edits a venue: alias chips add/remove, PATCHes, and updates the card", async () => {
    const user = userEvent.setup();
    render(<VenueSection />);
    await screen.findByText("Star Hall");
    await user.click(screen.getByRole("button", { name: "Edit Star Hall" }));
    const form = screen.getByTestId("venue-edit-form");
    await user.click(within(form).getByRole("button", { name: "Remove alias The Star" }));
    await user.type(within(form).getByLabelText(/aliases/i), "Star Theatre{Enter}");
    expect(within(form).getByText("Star Theatre")).toBeInTheDocument();
    const name = within(form).getByLabelText(/venue name/i);
    await user.clear(name);
    await user.type(name, "Star Hall Renamed");
    await user.click(within(form).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(screen.getByText("Star Hall Renamed")).toBeInTheDocument());
    const call = fetchMock.mock.calls.find(([u, i]) => u === "/api/venues/v1" && i?.method === "PATCH")!;
    expect(JSON.parse(call[1].body)).toMatchObject({ name: "Star Hall Renamed", aliases: ["Star Theatre"], tags: ["theatre"] });
    expect(screen.queryByTestId("venue-edit-form")).not.toBeInTheDocument();
  });

  it("keeps the form open and shows the server error on a duplicate-name 409", async () => {
    const { toast } = await import("sonner");
    const user = userEvent.setup();
    render(<VenueSection />);
    await screen.findByText("Harbour Dome");
    await user.click(screen.getByRole("button", { name: "Edit Harbour Dome" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('A venue named "Star Hall" already exists'));
    expect(screen.getByTestId("venue-edit-form")).toBeInTheDocument();
  });

  it("built-in registry venues have no Edit button", async () => {
    render(<VenueSection />);
    await screen.findByText("啟德體育園 主場館");
    expect(screen.queryByRole("button", { name: /edit 啟德/i })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit Star Hall" })).toBeInTheDocument();
  });

  it("draft queue: counts drafts, and the Drafts chip narrows the list and opens the panel", async () => {
    seatMapEntries = [draftEntry("v2")];
    const user = userEvent.setup();
    render(<VenueSection />);
    await screen.findByText("Star Hall");
    expect(screen.getByTestId("draft-queue")).toHaveTextContent("1 seat map awaiting approval");
    await user.click(screen.getByRole("button", { name: "Drafts" }));
    expect(screen.queryByText("Star Hall")).not.toBeInTheDocument();
    expect(screen.getByText("Harbour Dome")).toBeInTheDocument();
    expect(screen.getByTestId("panel-Harbour Dome")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Drafts" }));
    expect(screen.getByText("Star Hall")).toBeInTheDocument();
  });

  it("hides the draft queue when no drafts exist", async () => {
    render(<VenueSection />);
    await screen.findByText("Star Hall");
    expect(screen.queryByTestId("draft-queue")).not.toBeInTheDocument();
  });
});
