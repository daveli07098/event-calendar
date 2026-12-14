import { describe, it, expect } from "vitest";
import {
  EXPLORER_CALENDAR_NAME,
  EXPLORER_CALENDAR_NAMES,
  LEGACY_EXPLORER_CALENDAR_NAME,
  REMINDERS_CALENDAR_NAME,
  SALE_TICKET_CALENDAR_NAME,
  TICKET_CALENDAR_NAMES,
  calendarKind,
  explorerCalendarVisible,
  isExplorerCalendarName,
  isSaleCalendarName,
  remindersCalendarVisible,
} from "@/lib/calendar-names";

const cal = (
  name: string,
  isVisible: boolean,
  memberRole: string | null = null,
) => ({ name, isVisible, memberRole });

describe("calendar-names", () => {
  it("exposes both auto-created ticket calendars, Explorer under either name", () => {
    expect(EXPLORER_CALENDAR_NAME).toBe("event-explorer");
    expect(LEGACY_EXPLORER_CALENDAR_NAME).toBe("event-reminders");
    expect(TICKET_CALENDAR_NAMES).toEqual([
      "event-explorer",
      "event-reminders",
      SALE_TICKET_CALENDAR_NAME,
    ]);
    expect(EXPLORER_CALENDAR_NAMES).toEqual(["event-explorer", "event-reminders"]);
  });

  it("keeps the deprecated aliases pointing at the Explorer names", () => {
    expect(REMINDERS_CALENDAR_NAME).toBe(EXPLORER_CALENDAR_NAME);
    expect(remindersCalendarVisible).toBe(explorerCalendarVisible);
  });

  it("classifies the current and the legacy Explorer name as explorer", () => {
    expect(isExplorerCalendarName("event-explorer")).toBe(true);
    expect(isExplorerCalendarName("event-reminders")).toBe(true);
    expect(isExplorerCalendarName("sale-ticket")).toBe(false);
    expect(isExplorerCalendarName(null)).toBe(false);
    expect(isExplorerCalendarName(undefined)).toBe(false);
  });

  it("classifies calendars as sale, explorer or personal", () => {
    expect(isSaleCalendarName("sale-ticket")).toBe(true);
    expect(isSaleCalendarName("event-explorer")).toBe(false);
    expect(calendarKind("sale-ticket")).toBe("sale");
    expect(calendarKind("event-explorer")).toBe("explorer");
    expect(calendarKind("event-reminders")).toBe("explorer");
    expect(calendarKind("Personal")).toBe("personal");
    expect(calendarKind(null)).toBe("personal");
  });
});

describe("explorerCalendarVisible", () => {
  it("accepts the legacy Explorer name", () => {
    expect(explorerCalendarVisible([cal(LEGACY_EXPLORER_CALENDAR_NAME, true)])).toBe(true);
  });

  it("is true when the user's own Explorer calendar is visible", () => {
    expect(
      explorerCalendarVisible([
        cal("Personal", true),
        cal(EXPLORER_CALENDAR_NAME, true),
      ]),
    ).toBe(true);
  });

  it("is false when the Explorer calendar is hidden", () => {
    expect(
      explorerCalendarVisible([
        cal("Personal", true),
        cal(EXPLORER_CALENDAR_NAME, false),
      ]),
    ).toBe(false);
  });

  it("is false when there is no Explorer calendar at all", () => {
    expect(explorerCalendarVisible([cal("Personal", true)])).toBe(false);
  });

  // A calendar shared *to* this user can carry the same name as their own.
  // Only the user's own copy governs their filters, otherwise someone else's
  // shared Explorer calendar would keep their filters alive after they hid
  // their own.
  it("ignores a shared calendar that happens to have the same name", () => {
    expect(
      explorerCalendarVisible([
        cal(EXPLORER_CALENDAR_NAME, false),
        cal(EXPLORER_CALENDAR_NAME, true, "editor"),
      ]),
    ).toBe(false);
  });

  it("is unaffected by the sale-ticket calendar's visibility", () => {
    expect(
      explorerCalendarVisible([
        cal(EXPLORER_CALENDAR_NAME, true),
        cal(SALE_TICKET_CALENDAR_NAME, false),
      ]),
    ).toBe(true);
  });
});
