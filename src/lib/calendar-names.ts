/**
 * Well-known calendar names the app treats specially.
 *
 * These are the auto-created calendars the ticket flow writes into, as opposed
 * to calendars the user made themselves. They were previously spelled as bare
 * strings in more than one component, which made them easy to drift apart.
 */

/**
 * The site-shared "Event Explorer" calendar: the concerts/exhibitions users
 * browse (generated from scraped tickets, ⭐ / 🎫 rows).
 */
export const EXPLORER_CALENDAR_NAME = "event-explorer";

/**
 * The Explorer calendar's name before the rename. Existing databases keep it
 * until scripts/rename-explorer-calendar.ts runs, so both names must classify
 * as Explorer during the transition.
 */
export const LEGACY_EXPLORER_CALENDAR_NAME = "event-reminders";

/** Every name an Explorer calendar may carry (current first). */
export const EXPLORER_CALENDAR_NAMES = [
  EXPLORER_CALENDAR_NAME,
  LEGACY_EXPLORER_CALENDAR_NAME,
] as const;

/** Sale/presale window events generated from scraped tickets. */
export const SALE_TICKET_CALENDAR_NAME = "sale-ticket";

/** @deprecated Use EXPLORER_CALENDAR_NAME (or isExplorerCalendarName for matching). */
export const REMINDERS_CALENDAR_NAME = EXPLORER_CALENDAR_NAME;

/** Both auto-created ticket calendars (all Explorer names), for sorting/grouping in the sidebar. */
export const TICKET_CALENDAR_NAMES: readonly string[] = [
  ...EXPLORER_CALENDAR_NAMES,
  SALE_TICKET_CALENDAR_NAME,
];

export function isExplorerCalendarName(name?: string | null): boolean {
  return name != null && (EXPLORER_CALENDAR_NAMES as readonly string[]).includes(name);
}

export function isSaleCalendarName(name?: string | null): boolean {
  return name === SALE_TICKET_CALENDAR_NAME;
}

export type CalendarKind = "sale" | "explorer" | "personal";

/** Sale-ticket, Explorer (either name), or anything else = the user's own/personal calendar. */
export function calendarKind(name?: string | null): CalendarKind {
  if (isSaleCalendarName(name)) return "sale";
  if (isExplorerCalendarName(name)) return "explorer";
  return "personal";
}

/**
 * The category/location filters only meaningfully narrow ticket-derived events,
 * so hiding the Explorer calendar should also drop those filters rather than
 * leave the user staring at an empty calendar with no obvious cause.
 */
export function explorerCalendarVisible(
  calendars: { name: string; isVisible: boolean; memberRole?: string | null }[],
): boolean {
  return calendars.some(
    (c) => isExplorerCalendarName(c.name) && !c.memberRole && c.isVisible,
  );
}

/** @deprecated Use explorerCalendarVisible. */
export const remindersCalendarVisible = explorerCalendarVisible;

/** User-facing label: "Event Explorer" / "Ticket sales" for the shared calendars, else the stored name. */
export function calendarDisplayName(name: string): string {
  if (isExplorerCalendarName(name)) return "Event Explorer";
  if (isSaleCalendarName(name)) return "Ticket sales";
  return name;
}
