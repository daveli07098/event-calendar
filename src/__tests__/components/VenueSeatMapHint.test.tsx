import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { VenueSeatMapConfig } from "@/lib/venue-seatmap/types";

vi.mock("@/lib/features", () => ({ WORLDCUP_ENABLED: true }));
vi.mock("sonner", () => ({ toast: { warning: vi.fn(), success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

let approved: VenueSeatMapConfig[] = [];
vi.mock("@/lib/venue-seatmap/use-venue-seatmaps", () => ({
  useVenueSeatMaps: () => ({ entries: [], approvedConfigs: approved, loading: false, error: false, loaded: true }),
}));

import { VenueSeatMapHint } from "@/components/tickets/TicketSection";

const asiaWorld = { id: "asiaworld-expo", name: "AsiaWorld-Expo", aliases: ["AsiaWorld Expo"] } as unknown as VenueSeatMapConfig;

describe("VenueSeatMapHint", () => {
  it("shows 'Seat map available' for a venue that only has an approved DB seat map", () => {
    approved = [asiaWorld];
    render(<VenueSeatMapHint venueText="AsiaWorld-Expo, Lantau" onViewSeatMap={() => {}} />);
    expect(screen.getByRole("button", { name: /seat map available · asiaworld-expo/i })).toBeInTheDocument();
  });

  it("renders nothing when no approved or built-in config matches", () => {
    approved = [];
    const { container } = render(<VenueSeatMapHint venueText="AsiaWorld-Expo" onViewSeatMap={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });
});
