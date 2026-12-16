/**
 * "My ticket" state stored on an EventBookmark: whether the user wants / got /
 * skipped the event, and (for got) what they paid. Shared by the bookmark API,
 * the Home loader and the UI so validation and the JSON shape live in one place.
 */

export const TICKET_STATUSES = ["want", "got", "skipped"] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

export const DEFAULT_CURRENCY = "HKD";
export const MAX_PRICE = 1_000_000;
export const MAX_QUANTITY = 20;
export const MAX_TEXT = 200;

/** Client-facing ticket fields. `pricePaid` is per ticket, in major units (e.g. 880.5). */
export interface BookmarkTicket {
  status: TicketStatus;
  pricePaid: number | null;
  currency: string | null;
  seat: string | null;
  quantity: number | null;
  note: string | null;
}

export type TicketPatch = Partial<BookmarkTicket>;

export function isTicketStatus(v: unknown): v is TicketStatus {
  return typeof v === "string" && (TICKET_STATUSES as readonly string[]).includes(v);
}

/** Unknown/legacy DB values read as "want". */
export function toTicketStatus(v: unknown): TicketStatus {
  return isTicketStatus(v) ? v : "want";
}

/** Prisma Decimal (or number/string) → number; null stays null. */
export function decimalToNumber(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const n = Number(typeof v === "object" ? String(v) : v);
  return Number.isFinite(n) ? n : null;
}

/** DB row → JSON-safe ticket (Decimal must never cross into a client component). */
export function serializeTicket(row: {
  status: string;
  pricePaid?: unknown;
  currency?: string | null;
  seat?: string | null;
  quantity?: number | null;
  note?: string | null;
}): BookmarkTicket {
  return {
    status: toTicketStatus(row.status),
    pricePaid: decimalToNumber(row.pricePaid),
    currency: row.currency ?? null,
    seat: row.seat ?? null,
    quantity: row.quantity ?? null,
    note: row.note ?? null,
  };
}

function text(field: string, v: unknown): string | null {
  if (v === null) return null;
  if (typeof v !== "string") throw new Error(`${field} must be a string`);
  const t = v.trim();
  if (t.length > MAX_TEXT) throw new Error(`${field} must be at most ${MAX_TEXT} characters`);
  return t || null;
}

/**
 * Validates a PATCH body. Only keys present are returned (absent = unchanged);
 * null or "" clears a field. Throws Error(message) on invalid input.
 */
export function parseTicketPatch(body: unknown): TicketPatch {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Body must be an object");
  const b = body as Record<string, unknown>;
  const out: TicketPatch = {};

  if ("status" in b) {
    if (!isTicketStatus(b.status)) throw new Error(`status must be one of ${TICKET_STATUSES.join(", ")}`);
    out.status = b.status;
  }
  if ("pricePaid" in b) {
    const v = b.pricePaid;
    if (v === null || v === "") out.pricePaid = null;
    else {
      const n = typeof v === "string" ? Number(v) : v;
      if (typeof n !== "number" || !Number.isFinite(n) || n < 0 || n > MAX_PRICE) {
        throw new Error(`pricePaid must be a number between 0 and ${MAX_PRICE}`);
      }
      out.pricePaid = Math.round(n * 100) / 100;
    }
  }
  if ("quantity" in b) {
    const v = b.quantity;
    if (v === null || v === "") out.quantity = null;
    else {
      const n = typeof v === "string" ? Number(v) : v;
      if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > MAX_QUANTITY) {
        throw new Error(`quantity must be a whole number between 1 and ${MAX_QUANTITY}`);
      }
      out.quantity = n;
    }
  }
  if ("currency" in b) {
    const c = text("currency", b.currency);
    if (c !== null && !/^[A-Za-z]{3}$/.test(c)) throw new Error("currency must be a 3-letter code");
    out.currency = c?.toUpperCase() ?? null;
  }
  if ("seat" in b) out.seat = text("seat", b.seat);
  if ("note" in b) out.note = text("note", b.note);

  if (Object.keys(out).length === 0) throw new Error("Nothing to update");
  return out;
}

const CURRENCY_SYMBOLS: Record<string, string> = { HKD: "HK$", USD: "US$", GBP: "£", EUR: "€", JPY: "¥", CNY: "¥", TWD: "NT$" };

/** "HK$1,234" / "HK$1,234.50" / "SGD 20". */
export function formatMoney(amount: number, currency: string | null | undefined): string {
  const code = (currency || DEFAULT_CURRENCY).toUpperCase();
  const num = amount.toLocaleString("en-US", {
    minimumFractionDigits: Number.isInteger(amount) ? 0 : 2,
    maximumFractionDigits: 2,
  });
  const sym = CURRENCY_SYMBOLS[code];
  return sym ? `${sym}${num}` : `${code} ${num}`;
}

export interface TicketSummary {
  /** Tickets held: sum of quantity (a missing quantity counts as 1). */
  count: number;
  /** Total paid per currency (pricePaid × quantity); unpriced tickets add nothing. */
  totals: { currency: string; amount: number }[];
}

/** "Tickets I hold" over got-status bookmarks; the caller pre-filters to future events. */
export function ticketSummary(
  rows: { status?: string | null; pricePaid?: number | null; quantity?: number | null; currency?: string | null }[],
): TicketSummary {
  let count = 0;
  const totals = new Map<string, number>();
  for (const r of rows) {
    if (r.status !== "got") continue;
    const qty = r.quantity && r.quantity > 0 ? r.quantity : 1;
    count += qty;
    if (r.pricePaid != null) {
      const cur = (r.currency || DEFAULT_CURRENCY).toUpperCase();
      totals.set(cur, Math.round(((totals.get(cur) ?? 0) + r.pricePaid * qty) * 100) / 100);
    }
  }
  return {
    count,
    // HKD first, then the rest alphabetically, so the line reads the same every load.
    totals: [...totals.entries()]
      .sort(([a], [b]) => (a === DEFAULT_CURRENCY ? -1 : b === DEFAULT_CURRENCY ? 1 : a.localeCompare(b)))
      .map(([currency, amount]) => ({ currency, amount })),
  };
}

/** "Tickets I hold: 3 · HK$2,640 total" (+ " + US$50" for other currencies); null when none. */
export function ticketSummaryLine(s: TicketSummary): string | null {
  if (s.count === 0) return null;
  const money = s.totals.map((t) => formatMoney(t.amount, t.currency)).join(" + ");
  return `Tickets I hold: ${s.count}${money ? ` · ${money} total` : ""}`;
}

/** Status chip text shared by Home Reminders and the bookmark popover. */
export function ticketChipLabel(status: string | null | undefined): string {
  const s = toTicketStatus(status);
  return s === "got" ? "🎟 Got" : s === "skipped" ? "Skipped" : "👀 Want";
}
