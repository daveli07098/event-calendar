/**
 * Clash warnings for the user's own plans (A5).
 *
 * "Committed" events = bookmarked events + events on personal calendars. Two
 * committed timed events clash when they overlap, or (different venues) when
 * the gap between them is under TIGHT_GAP_MINUTES — not enough to travel.
 * Pure and zone-safe: comparisons use absolute instants; the viewer zone is
 * only needed to recognise multi-day period events (eventDaySpan).
 */

import { eventDaySpan } from "./agenda";
import { calendarKind, isSaleCalendarName } from "./calendar-names";

export const TIGHT_GAP_MINUTES = 90;

/** Minimal shape shared by EventType (startTime/endTime) and AgendaEvent (start/end) once normalised. */
export interface ClashEvent {
  id: string;
  title: string;
  start: string | Date;
  end?: string | Date | null;
  allDay: boolean;
  location?: string | null;
  calendarName?: string | null;
  /** Set on a scheduled visit: a normal timed event even though it came from a period event. */
  sourceEventId?: string | null;
}

export interface Clash {
  otherId: string;
  otherTitle: string;
  kind: "overlap" | "tight";
  /** Minutes between the earlier event's end and the later event's start; 0 for an overlap. */
  gapMinutes: number;
}

export interface FindClashesOptions {
  /** Viewer zone, used only to detect multi-day period events. Default UTC. */
  timeZone?: string;
  /** Ids of bookmarked events (committed regardless of calendar). */
  bookmarkedIds?: ReadonlySet<string>;
  /**
   * Extra gate applied on top of the default rule (bookmarked or personal
   * calendar) — e.g. to drop skipped bookmarks. Sale / all-day / period events
   * are excluded regardless.
   */
  isCommitted?: (event: ClashEvent) => boolean;
  /** Gap below which different-venue events clash. Default 90. */
  tightGapMinutes?: number;
}

interface Slot {
  event: ClashEvent;
  s: number;
  e: number;
  loc: string;
}

const MIN_MS = 60_000;

export function findClashes(
  events: readonly ClashEvent[],
  opts: FindClashesOptions = {},
): Map<string, Clash[]> {
  const { timeZone = "UTC", bookmarkedIds, isCommitted, tightGapMinutes = TIGHT_GAP_MINUTES } = opts;
  const result = new Map<string, Clash[]>();
  const seen = new Set<string>();
  const slots: Slot[] = [];

  for (const event of events) {
    if (seen.has(event.id)) continue;
    seen.add(event.id);
    if (event.allDay || isSaleCalendarName(event.calendarName)) continue;
    const committed =
      (bookmarkedIds?.has(event.id) ?? false) || calendarKind(event.calendarName) === "personal";
    if (!committed) continue;
    if (isCommitted && !isCommitted(event)) continue;
    const s = new Date(event.start).getTime();
    if (Number.isNaN(s)) continue;
    const rawEnd = event.end ? new Date(event.end).getTime() : s;
    const e = Number.isNaN(rawEnd) || rawEnd < s ? s : rawEnd;
    if (!event.sourceEventId) {
      const span = eventDaySpan(
        { start: event.start, end: event.end, allDay: false, title: event.title, location: event.location },
        timeZone,
      );
      if (span.multiDay) continue;
    }
    slots.push({ event, s, e, loc: (event.location ?? "").trim().toLowerCase() });
  }

  slots.sort((a, b) => a.s - b.s || a.e - b.e);
  const tightMs = tightGapMinutes * MIN_MS;

  const add = (from: Slot, to: Slot, kind: Clash["kind"], gapMinutes: number) => {
    const list = result.get(from.event.id);
    const entry = { otherId: to.event.id, otherTitle: to.event.title, kind, gapMinutes };
    if (list) list.push(entry);
    else result.set(from.event.id, [entry]);
  };

  // Sorted by start, so for slot i every later slot j starts no earlier; once
  // j starts a full tight window after i ends, no further j can clash with i.
  for (let i = 0; i < slots.length; i++) {
    const a = slots[i];
    for (let j = i + 1; j < slots.length; j++) {
      const b = slots[j];
      if (b.s >= a.e + tightMs && b.s > a.s) break;
      if (b.s < a.e || b.s === a.s) {
        add(a, b, "overlap", 0);
        add(b, a, "overlap", 0);
      } else if (a.loc && b.loc && a.loc !== b.loc) {
        const gap = Math.round((b.s - a.e) / MIN_MS);
        add(a, b, "tight", gap);
        add(b, a, "tight", gap);
      }
    }
  }
  return result;
}
