import { describe, it, expect, beforeEach } from "vitest";
import { render, screen, within, act, renderHook } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import {
  QuickFilterBar,
  useQuickFilter,
  matchesQuickFilter,
  parseQuickFilter,
  isSaleEvent,
  EMPTY_QUICK_FILTER,
  QUICK_FILTER_STORAGE_KEY,
  type QuickFilterCounts,
  type QuickFilterState,
} from "@/components/calendar/QuickFilterBar";

const counts: QuickFilterCounts = {
  categories: { concert: 5, exhibition: 12, anime: 2, film: 0 },
  sales: 7,
};

function Harness({ initial = EMPTY_QUICK_FILTER, c = counts }: { initial?: QuickFilterState; c?: QuickFilterCounts }) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <QuickFilterBar value={value} onChange={setValue} counts={c} />
      <output data-testid="state">{JSON.stringify(value)}</output>
    </>
  );
}

const state = () => JSON.parse(screen.getByTestId("state").textContent ?? "{}") as QuickFilterState;
const chip = (name: RegExp) => screen.getByRole("button", { name });

describe("QuickFilterBar", () => {
  it("renders All, Ticket sales, then non-empty categories by count desc", () => {
    render(<Harness />);
    const group = screen.getByRole("group", { name: "Quick filters" });
    const labels = within(group).getAllByRole("button").map((b) => b.textContent);
    expect(labels).toEqual(["All", "🎫Ticket sales7", "🖼️Exhibition12", "🎵Concert5", "🌸Anime / IP2"]);
    // Zero-count categories are hidden; the legacy "ticket" category never gets a chip.
    expect(screen.queryByRole("button", { name: /Film/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Ticket Sale\b/ })).toBeNull();
  });

  it("starts with All pressed, sales shown and no Clear chip", () => {
    render(<Harness />);
    expect(chip(/^All$/)).toHaveAttribute("aria-pressed", "true");
    expect(chip(/Ticket sales/)).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByRole("button", { name: /Clear quick filters/ })).toBeNull();
  });

  it("toggles categories (multi-select) and the ticket sales visibility independently", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(chip(/Concert/));
    expect(state()).toEqual({ categories: ["concert"], hideSales: false });
    expect(chip(/Concert/)).toHaveAttribute("aria-pressed", "true");
    expect(chip(/^All$/)).toHaveAttribute("aria-pressed", "false");

    await user.click(chip(/Exhibition/));
    await user.click(chip(/Ticket sales/));
    expect(state()).toEqual({ categories: ["concert", "exhibition"], hideSales: true });
    expect(chip(/Ticket sales/)).toHaveAttribute("aria-pressed", "false");

    await user.click(chip(/Concert/));
    expect(state()).toEqual({ categories: ["exhibition"], hideSales: true });
  });

  it("All and Clear both reset the selection", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(chip(/Concert/));
    await user.click(chip(/Clear quick filters/));
    expect(state()).toEqual(EMPTY_QUICK_FILTER);
    expect(screen.queryByRole("button", { name: /Clear quick filters/ })).toBeNull();

    await user.click(chip(/Ticket sales/));
    await user.click(chip(/^All$/));
    expect(state()).toEqual(EMPTY_QUICK_FILTER);
  });

  it("keeps a selected chip visible even when its count is 0 or counts are missing", () => {
    render(<Harness initial={{ categories: ["film"], hideSales: false }} c={{ categories: {}, sales: 0 }} />);
    expect(chip(/Film/)).toHaveAttribute("aria-pressed", "true");
    expect(chip(/Ticket sales/)).toHaveAttribute("aria-pressed", "true");
  });
  it("always shows the Ticket sales chip, even with a 0 count", () => {
    render(<Harness initial={{ categories: [], hideSales: true }} c={{ categories: {}, sales: 0 }} />);
    expect(chip(/Ticket sales/)).toHaveAttribute("aria-pressed", "false");
  });
});

describe("matchesQuickFilter", () => {
  it("passes everything when nothing is selected", () => {
    expect(matchesQuickFilter(EMPTY_QUICK_FILTER, { category: "concert", isSale: false })).toBe(true);
    expect(matchesQuickFilter(EMPTY_QUICK_FILTER, { category: null, isSale: true })).toBe(true);
  });

  it("Concert narrows Explorer events only — sales and personal events stay", () => {
    const f = { categories: ["concert" as const], hideSales: false };
    expect(matchesQuickFilter(f, { category: "concert", isSale: false, isExplorer: true })).toBe(true);
    expect(matchesQuickFilter(f, { category: "film", isSale: false, isExplorer: true })).toBe(false);
    expect(matchesQuickFilter(f, { category: null, isSale: false, isExplorer: true })).toBe(false);
    // isExplorer omitted → treated as Explorer
    expect(matchesQuickFilter(f, { category: "film", isSale: false })).toBe(false);
    expect(matchesQuickFilter(f, { category: "film", isSale: false, isExplorer: false })).toBe(true);
    expect(matchesQuickFilter(f, { category: "film", isSale: true, isExplorer: false })).toBe(true);
  });

  it("the sales toggle hides every sale and nothing else", () => {
    const f = { categories: [], hideSales: true };
    expect(matchesQuickFilter(f, { category: "concert", isSale: true })).toBe(false);
    expect(matchesQuickFilter(f, { category: "concert", isSale: false, isExplorer: true })).toBe(true);
    expect(matchesQuickFilter(f, { category: null, isSale: false, isExplorer: false })).toBe(true);
  });

  it("treats the sale-ticket calendar and the legacy ticket category as sales", () => {
    expect(isSaleEvent("sale-ticket", "concert")).toBe(true);
    expect(isSaleEvent("event-reminders", "ticket")).toBe(true);
    expect(isSaleEvent("event-reminders", "concert")).toBe(false);
  });
});

describe("useQuickFilter persistence", () => {
  beforeEach(() => localStorage.clear());

  it("parseQuickFilter drops unknown categories and rejects garbage", () => {
    expect(parseQuickFilter('{"categories":["concert","nope","ticket"],"hideSales":true}')).toEqual({
      categories: ["concert"],
      hideSales: true,
    });
    // The old `sales` flag ("only sales") no longer hides anything
    expect(parseQuickFilter('{"categories":[],"sales":true}')).toEqual({ categories: [], hideSales: false });
    expect(parseQuickFilter("not json")).toBeNull();
    expect(parseQuickFilter(null)).toBeNull();
  });

  it("restores the saved selection after mount and persists changes", () => {
    localStorage.setItem(QUICK_FILTER_STORAGE_KEY, JSON.stringify({ categories: ["anime"], hideSales: true }));
    const { result } = renderHook(() => useQuickFilter());
    expect(result.current[0]).toEqual({ categories: ["anime"], hideSales: true });

    act(() => result.current[1]({ categories: ["concert"], hideSales: false }));
    expect(JSON.parse(localStorage.getItem(QUICK_FILTER_STORAGE_KEY)!)).toEqual({
      categories: ["concert"],
      hideSales: false,
    });
  });

  it("seeds from the legacy single-category filter", () => {
    localStorage.setItem("calendar.filters", JSON.stringify({ category: "theatre", location: "Japan" }));
    const { result } = renderHook(() => useQuickFilter());
    expect(result.current[0]).toEqual({ categories: ["theatre"], hideSales: false });
  });

  it("skips the restore when told to (Explorer calendar hidden)", () => {
    localStorage.setItem(QUICK_FILTER_STORAGE_KEY, JSON.stringify({ categories: ["anime"], hideSales: false }));
    const { result } = renderHook(() => useQuickFilter(false));
    expect(result.current[0]).toEqual(EMPTY_QUICK_FILTER);
  });
});
