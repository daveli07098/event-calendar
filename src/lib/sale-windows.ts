/**
 * Ticket sale-window helpers shared by the scrape, diff and add routes.
 *
 * Timable ships one ticketing[] row per sale window. A vendor can have several
 * separate windows (BABYMONSTER 2027: 購票通 Cityline public sales opening Sep 24,
 * Sep 25 and Sep 29 for different shows) — those are distinct sales, never one
 * Sep 24 → Sep 29 range, so repeated labels get the window's local date appended.
 * Stored sale events are keyed by their label (from the event title), so labels
 * from older scrapes (unsuffixed, raw ticketingType) are matched by their vendor
 * base + date instead of exact label.
 */

/** Human label per Timable ticketing[].ticketingType, as shown on the page badges. */
export const REMIX_TICKETING_TYPE_LABELS: Record<string, string> = {
  preOrder: "預訂",
  public: "公開發售",
  presale: "優先發售",
  priority: "優先發售",
  memberOrder: "會員優先發售",
  creditCard: "信用卡優先發售",
  additionalShow: "加場發售",
};

export interface SaleWindowLike {
  date: string;
  time: string | null;
  label: string;
  endDate?: string | null;
  endTime?: string | null;
}

/**
 * Make labels unique: a label shared by several windows gets " YYYY-MM-DD"
 * (plus " HH:MM" when two of them open the same day). Exact duplicate rows are
 * dropped. Unique labels are left untouched so existing stored keys still match.
 */
export function disambiguateSaleLabels<T extends SaleWindowLike>(windows: T[]): T[] {
  const seen = new Set<string>();
  const unique = windows.filter((w) => {
    const key = [w.label, w.date, w.time ?? "", w.endDate ?? "", w.endTime ?? ""].join("|");
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const byLabel = new Map<string, T[]>();
  for (const w of unique) byLabel.set(w.label, [...(byLabel.get(w.label) ?? []), w]);
  return unique.map((w) => {
    const group = byLabel.get(w.label)!;
    if (group.length < 2) return w;
    const sameDay = group.filter((g) => g.date === w.date).length > 1;
    const suffix = sameDay && w.time ? `${w.date} ${w.time}` : w.date;
    return { ...w, label: `${w.label} ${suffix}` };
  });
}

const DATE_SUFFIX_RE = /\s+\d{4}-\d{2}-\d{2}(\s+\d{2}:\d{2})?$/;
const TYPE_SUFFIXES = Array.from(
  new Set([...Object.keys(REMIX_TICKETING_TYPE_LABELS), ...Object.values(REMIX_TICKETING_TYPE_LABELS)]),
).sort((a, b) => b.length - a.length); // longest first: 會員優先發售 before 優先發售

/** Vendor part of a window label: no date suffix, no trailing ticketingType label (raw or zh). */
export function saleLabelBase(label: string): string {
  let base = label.trim().replace(DATE_SUFFIX_RE, "");
  for (const t of TYPE_SUFFIXES) {
    if (base.endsWith(` ${t}`)) {
      base = base.slice(0, -t.length).trim();
      break;
    }
  }
  return base.replace(/\s+/g, " ").toLowerCase();
}

export interface StoredSaleWindow {
  id: string;
  label: string;
  /** Venue-local start date YYYY-MM-DD. */
  startDate: string;
  /** Venue-local end date YYYY-MM-DD. */
  endDate: string;
}

/**
 * Pair each scraped window with at most one stored sale event.
 * 1. exact label; 2. same vendor base opening the same day; 3. same vendor base
 * whose stored range covers the window's date (an old merged range). A stored
 * event is claimed once, so an old merged Cityline Sep 24–29 event stays with the
 * Sep 24 window and the Sep 25 / Sep 29 windows read as separate.
 */
export function matchStoredSaleWindows(
  windows: SaleWindowLike[],
  stored: StoredSaleWindow[],
): Map<string, StoredSaleWindow> {
  const result = new Map<string, StoredSaleWindow>();
  const claimed = new Set<string>();
  const claim = (w: SaleWindowLike, s: StoredSaleWindow | undefined) => {
    if (!s) return;
    result.set(w.label, s);
    claimed.add(s.id);
  };
  for (const w of windows) claim(w, stored.find((s) => !claimed.has(s.id) && s.label === w.label));
  const passes: Array<(w: SaleWindowLike, s: StoredSaleWindow) => boolean> = [
    (w, s) => s.startDate === w.date,
    (w, s) => s.startDate <= w.date && w.date <= s.endDate,
  ];
  for (const sameWindow of passes) {
    for (const w of windows) {
      if (result.has(w.label)) continue;
      const base = saleLabelBase(w.label);
      claim(w, stored.find((s) => !claimed.has(s.id) && saleLabelBase(s.label) === base && sameWindow(w, s)));
    }
  }
  return result;
}

/**
 * When a window is over, in UTC: its close (endDate/endTime) or, for an open-only
 * window, the end of its on-sale day — the same span the add route gives the
 * reminder. `sourceTimezone` is the venue ±HH:MM; else the client offset applies.
 */
export function saleWindowEnd(
  w: Pick<SaleWindowLike, "date" | "endDate" | "endTime">,
  sourceTimezone: string | null | undefined,
  tzOffsetMinutes = 0,
): Date | null {
  const day = (w.endDate ?? w.date)?.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (!day) return null;
  const [hh = "23", mm = "59"] = (w.endTime ?? "23:59").split(":");
  const naiveUtc = Date.UTC(Number(day[1]), Number(day[2]) - 1, Number(day[3]), Number(hh), Number(mm));
  const tz = sourceTimezone?.match(/^([+-])(\d{2}):?(\d{2})$/);
  const offsetMin = tz
    ? (tz[1] === "-" ? -1 : 1) * (Number(tz[2]) * 60 + Number(tz[3]))
    : -tzOffsetMinutes; // getTimezoneOffset() is negative for UTC+ zones
  const t = naiveUtc - offsetMin * 60_000;
  return Number.isNaN(t) ? null : new Date(t);
}

/** True once a sale window has fully ended — no point reminding about it. */
export function saleWindowEnded(
  w: Pick<SaleWindowLike, "date" | "endDate" | "endTime">,
  sourceTimezone: string | null | undefined,
  tzOffsetMinutes = 0,
  now: Date = new Date(),
): boolean {
  const end = saleWindowEnd(w, sourceTimezone, tzOffsetMinutes);
  return !!end && end.getTime() < now.getTime();
}
