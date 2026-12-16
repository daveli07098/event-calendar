import { describe, it, expect } from "vitest";
import { render, screen, fireEvent, within } from "@testing-library/react";
import { BookmarkPopover } from "@/components/calendar/BookmarkPopover";

const bm = (id: string, status?: "want" | "got" | "skipped") => ({
  id, title: id, startTime: "2099-01-01T10:00:00Z", endTime: "2099-01-01T12:00:00Z", allDay: false,
  calendarName: "Explorer", calendarColor: "#f00", status,
});

describe("BookmarkPopover", () => {
  it("shows the My ticket status chip per bookmark", async () => {
    render(<BookmarkPopover bookmarks={[bm("Gig A", "got"), bm("Gig B"), bm("Gig C", "skipped")]} onSelect={() => {}} />);
    fireEvent.click(screen.getByLabelText("Event Reminders"));
    const row = (t: string) => within(screen.getByTitle(`${t} — Explorer`));
    expect((await screen.findByTitle("Gig A — Explorer")).textContent).toContain("🎟 Got");
    expect(row("Gig B").getByTestId("ticket-status").textContent).toBe("👀 Want");
    expect(row("Gig C").getByTestId("ticket-status").textContent).toBe("Skipped");
  });
});
