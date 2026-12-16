/**
 * Ticket-platform normalisation.
 *
 * Timable names each ticketing[] row after the SALE WINDOW, not the seller:
 * "Trip.com 搶先訂票 Trip.com Presale", "滙豐Mastercard 優先訂票 HSBC Mastercard",
 * "MONSTIEZ MEMBERSHIP (GLOBAL) 優先訂票". Those labels belong on the sale
 * windows; the platform list should only name where tickets are sold
 * (Cityline, Trip.com, Live Nation…), deduped and short.
 */

/** Seller-name patterns → canonical platform name. Order matters: first match wins. */
const PLATFORM_NAME_PATTERNS: Array<[RegExp, string]> = [
  [/快達票|hk\s*ticketing/i, "快達票 HK Ticketing"],
  [/購票通|cityline/i, "Cityline"],
  [/\burbtix\b|城市售票網/i, "URBTIX"],
  [/ticketmaster/i, "Ticketmaster"],
  [/\bkktix\b/i, "KKTIX"],
  [/\bklook\b/i, "Klook"],
  [/\btrip\.com\b|攜程/i, "Trip.com"],
  [/live\s*nation/i, "Live Nation"],
  [/\btickcats\b/i, "TickCats"],
  [/eventbrite/i, "Eventbrite"],
  [/大麥網?|\bdamai\b/i, "大麥網"],
  [/\bbookyay\b/i, "BOOKYAY"],
  [/\baccupass\b/i, "Accupass"],
];

/** Seller website host → canonical platform name. */
const PLATFORM_HOST_PATTERNS: Array<[RegExp, string]> = [
  [/(^|\.)hkticketing\.com$/i, "快達票 HK Ticketing"],
  [/(^|\.)cityline\.com$/i, "Cityline"],
  [/(^|\.)urbtix\.hk$/i, "URBTIX"],
  [/(^|\.)ticketmaster\./i, "Ticketmaster"],
  [/(^|\.)kktix\.(com|cc)$/i, "KKTIX"],
  [/(^|\.)klook\.com$/i, "Klook"],
  [/(^|\.)trip\.com$/i, "Trip.com"],
  [/(^|\.)livenation\./i, "Live Nation"],
  [/(^|\.)eventbrite\./i, "Eventbrite"],
  [/(^|\.)damai\.cn$/i, "大麥網"],
  [/(^|\.)bookyay\.com$/i, "BOOKYAY"],
  [/(^|\.)accupass\.com$/i, "Accupass"],
];

/** A presale qualifier (fan-club membership, bank card) — names WHO may buy, not where. */
const QUALIFIER_RE = /membership|\bmembers?\b|會員|fan\s*club|粉絲|信用卡|credit\s*card|mastercard|\bvisa\b|american\s*express|\bamex\b|銀行|\bbank\b|滙豐|匯豐|\bhsbc\b|\bdbs\b|星展|中銀|\bboc\b|渣打|standard\s*chartered|\bciti(bank)?\b|花旗/i;

/** Sale-window wording to strip from an unrecognised seller name. Only qualified
 *  phrases — a bare 售票/購票/booking is part of real names (寬宏售票, Booking.com). */
const SALE_WORDS_RE = /(會員)?(優先|搶先|公開)(訂票|發售|預售|購票|售票)|\b(members?\s+)?(pre-?sale|priority\s+booking|pre-?order|public\s+sale)\b/gi;

function hostOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Normalise one seller/window name to a short platform name, or null when it
 * names no platform at all (e.g. a bank-card presale with no known seller).
 * `website` is the row's link, used when the name itself is only a presale label.
 */
export function normalizeTicketPlatform(name: string | null | undefined, website?: string | null): string | null {
  const raw = (name ?? "").replace(/\s+/g, " ").trim();
  for (const [re, canonical] of PLATFORM_NAME_PATTERNS) {
    if (re.test(raw)) return canonical;
  }
  const host = hostOf(website);
  if (host) {
    for (const [re, canonical] of PLATFORM_HOST_PATTERNS) {
      if (re.test(host)) return canonical;
    }
  }
  if (!raw || QUALIFIER_RE.test(raw)) return null;
  const stripped = raw.replace(SALE_WORDS_RE, " ").replace(/\s+/g, " ").trim();
  return stripped || null;
}

/** Normalise + dedupe (case-insensitive, first occurrence wins) a platform list. */
export function normalizeTicketPlatforms(names: Array<string | null | undefined> | null | undefined): string[] | null {
  if (!Array.isArray(names) || names.length === 0) return null;
  const out: string[] = [];
  for (const n of names) {
    if (typeof n !== "string") continue;
    const p = normalizeTicketPlatform(n);
    if (p && !out.some((o) => o.toLowerCase() === p.toLowerCase())) out.push(p);
  }
  return out.length ? out : null;
}
