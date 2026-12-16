/**
 * Performance-slot helpers shared by the ticket diff and update routes.
 *
 * A scraped page can list several performance slots (e.g. an add-on night
 * Jan 8 20:00 plus a Jan 9–10 18:00 run). A stored event must be compared
 * against — and updated from — the slot that actually covers it, never the
 * page's first slot, or a rescan "moves" an existing run onto another night.
 */

/** Performance slot as emitted by the scrape route and accepted by the add flow. */
export interface TicketSlot {
  date: string;
  endDate: string | null;
  time: string | null;
  endTime: string | null;
  label: string;
}

/**
 * Convert a stored UTC instant to venue-local "YYYY-MM-DD" / "HH:MM".
 *
 * `sourceTimezone` (±HH:MM for the venue) wins; otherwise fall back to the
 * viewer's `offsetMinutes` (Date#getTimezoneOffset — negative for UTC+ zones,
 * e.g. -480 for HKT).
 */
export function utcToLocal(utcDate: Date, offsetMinutes: number, sourceTimezone?: string | null): { date: string; time: string } {
  if (sourceTimezone) {
    const sign = sourceTimezone.startsWith("-") ? -1 : 1;
    const [hh = "0", mm = "0"] = sourceTimezone.replace(/[+-]/, "").split(":");
    const offsetMs = sign * (parseInt(hh, 10) * 60 + parseInt(mm, 10)) * 60_000;
    const local = new Date(utcDate.getTime() + offsetMs);
    return { date: local.toISOString().slice(0, 10), time: local.toISOString().slice(11, 16) };
  }
  // localMs = utcMs - offsetMinutes * 60000
  // For HKT (offset=-480): utcMs - (-480*60000) = utcMs + 8h ✓
  const localMs = utcDate.getTime() - offsetMinutes * 60_000;
  const d = new Date(localMs);
  return { date: d.toISOString().slice(0, 10), time: d.toISOString().slice(11, 16) };
}

const isoDay = (d: string | null | undefined): string | null => d?.match(/(\d{4}-\d{2}-\d{2})/)?.[1] ?? null;

/**
 * The scraped slot covering a stored event's local date range [from, to]
 * (inclusive YYYY-MM-DD). Prefers the slot containing the stored start date,
 * then the one with the largest overlap. Returns null when no slot overlaps.
 */
export function matchSlotForRange<T extends Pick<TicketSlot, "date" | "endDate">>(
  slots: T[] | null | undefined,
  from: string,
  to: string | null,
): T | null {
  if (!slots?.length) return null;
  const end = to && to > from ? to : from;
  let best: T | null = null;
  let bestScore = -1;
  for (const slot of slots) {
    const sStart = isoDay(slot.date);
    if (!sStart) continue;
    const sEnd = isoDay(slot.endDate) ?? sStart;
    const lo = sStart > from ? sStart : from;
    const hi = sEnd < end ? sEnd : end;
    if (lo > hi) continue; // no overlap
    const overlapDays = Math.round((Date.parse(`${hi}T00:00:00Z`) - Date.parse(`${lo}T00:00:00Z`)) / 86_400_000) + 1;
    const containsStart = sStart <= from && from <= sEnd;
    // Containing the stored start outranks any overlap length.
    const score = (containsStart ? 10_000 : 0) + overlapDays;
    if (score > bestScore) {
      best = slot;
      bestScore = score;
    }
  }
  return best;
}

/** Short human label for a slot, e.g. "Jan 8 · 20:00–23:00" or "Jan 9–Jan 10 · 18:00–21:00". */
export function buildSlotLabel(date: string, endDate: string | null, time: string | null, endTime: string | null = null): string {
  const months = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  const fmt = (d: string) => {
    const parts = d.split("-");
    const m = parseInt(parts[1] ?? "1", 10);
    const day = parseInt(parts[2] ?? "1", 10);
    return `${months[m - 1]} ${day}`;
  };
  const datePart = endDate ? `${fmt(date)}–${fmt(endDate)}` : fmt(date);
  if (!time) return datePart;
  return endTime ? `${datePart} · ${time}–${endTime}` : `${datePart} · ${time}`;
}
