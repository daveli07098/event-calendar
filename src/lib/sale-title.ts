import { REMIX_TICKETING_TYPE_LABELS } from "@/lib/sale-windows";

export interface ParsedSaleTitle {
  emoji?: string;
  vendor?: string;
  saleType?: string;
  eventName: string;
}

/** Raw English sale keys (as stored in older titles) -> the CJK label shown on the badges. */
const SALE_TYPE_LABELS: Record<string, string> = { ...REMIX_TICKETING_TYPE_LABELS, general: "公開發售" };

const CJK_TYPES = ["信用卡優先發售", "會員優先發售", "加場發售", "公開發售", "優先發售", "預售"];
const SALE_TYPE_RE = new RegExp(
  `\\s*(${[...CJK_TYPES, ...Object.keys(SALE_TYPE_LABELS)].join("|")})$`,
);
/** An unmapped raw camelCase key (e.g. a new Timable ticketingType) — shown as words, never as "fooBar". */
const RAW_KEY_RE = /\s+([a-z]+(?:[A-Z][a-z]+)+)$/;
const EMOJI_RE = /^(\p{Extended_Pictographic}️?)\s*/u;
/** Repeated sale labels get a date suffix ("… additionalShow 2026-12-25"); the row's day heading already says it. */
const DATE_SUFFIX_RE = /\s+\d{4}-\d{2}-\d{2}(\s+\d{2}:\d{2})?$/;

/**
 * Splits a stored sale title `<emoji?> <vendor> <sale type>: <event name>` so rows can lead with the
 * event name. Without a ": " / "：" separator the whole title is the event name.
 */
export function parseSaleTitle(title: string): ParsedSaleTitle {
  const seps = [title.indexOf(": "), title.indexOf("：")].filter((i) => i >= 0);
  if (seps.length === 0) return { eventName: title.trim() };
  const at = Math.min(...seps);
  const eventName = title.slice(at + 1).trim();
  if (!eventName) return { eventName: title.trim() };

  let prefix = title.slice(0, at).trim();
  const out: ParsedSaleTitle = { eventName };
  const emoji = EMOJI_RE.exec(prefix);
  if (emoji) {
    out.emoji = emoji[1];
    prefix = prefix.slice(emoji[0].length);
  }
  prefix = prefix.replace(DATE_SUFFIX_RE, "");
  const type = SALE_TYPE_RE.exec(prefix);
  if (type) {
    out.saleType = SALE_TYPE_LABELS[type[1]] ?? type[1];
    prefix = prefix.slice(0, type.index);
  } else {
    const raw = RAW_KEY_RE.exec(prefix);
    if (raw) {
      out.saleType = raw[1].replace(/([A-Z])/g, " $1").toLowerCase();
      prefix = prefix.slice(0, raw.index);
    }
  }
  prefix = prefix.trim();
  if (prefix) out.vendor = prefix;
  return out;
}
