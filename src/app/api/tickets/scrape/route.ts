import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { classifySingleEvent } from "@/lib/classify-event";
import { detectCountry } from "@/lib/detect-country";
import { safeFetch, assertPublicUrl, UnsafeUrlError } from "@/lib/safe-fetch";
import {
  AI_DAILY_LIMIT,
  checkRemainingAiLimit,
  incrementAiLimit,
  remainingAiCalls,
  getResetAt,
} from "@/lib/ai/quota";
import { geminiPool } from "@/lib/ai/models";
import {
  availableCascade,
  availableLite,
  isDailyQuotaError,
  markModelExhausted,
  recordModelCall,
} from "@/lib/ai/model-quota";
import {
  getScrapeCache,
  patchScrapeCache,
  saveScrapeCache,
  scrapeCacheKey,
} from "@/lib/ai/scrape-cache";
import { parseJsonLoose } from "@/lib/ai/client";
import { hasOpenCode, openCodeChat } from "@/lib/ai/opencode";
import { detectTimezoneFromUrl } from "@/lib/source-timezone";
import { normalizeTicketPlatform, normalizeTicketPlatforms } from "@/lib/ticket-platforms";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------
interface TicketData {
  title: string;
  date: string | null;
  time: string | null;
  venue: string | null;
  location: string | null;
  description: string | null;
  imageUrl: string | null;
  sourceUrl: string;
  aiUsed: string;
  // Ticket-specific fields
  ticketPrices: string[] | null;    // e.g. ["HK$688", "HK$888", "HK$1,288"]
  ticketPlatforms: string[] | null; // e.g. ["BOOKYAY", "大麥網"]
  endDate: string | null;           // event end date YYYY-MM-DD
  endTime: string | null;           // event end time HH:MM
  saleDate: string | null;          // public general on-sale date (kept for backward compat)
  saleFirstDate: string | null;     // earliest presale / fan-club / member sale date (kept for backward compat)
  saleDates: SaleWindow[] | null;   // all sale windows in chronological order
  sourceTimezone: string | null;    // IANA or ±HH:MM offset extracted from source (e.g. "+08:00" for HKT)
  slots: EventSlot[];               // grouped performance timeslots (empty when ≤1)
  category: string | null;          // AI-detected category: concert|exhibition|theatre|sports|festival|anime|popup|comedy|film|food|other
  country: string | null;           // detected country: domain-based primary, AI fallback
  venueRuns: VenueRun[] | null;     // multi-venue tour runs (null when single venue)
  artist: string | null;            // main performer/artist/group (e.g. "Bruno Mars"), null when not applicable
}

/** A single ticket-sale window with a date, optional time, and a human label. */
interface SaleWindow {
  date: string;         // YYYY-MM-DD
  time: string | null;  // HH:MM 24h or null
  label: string;        // e.g. "Fan Presale", "Public Sale", "Priority Sale"
  endDate?: string | null; // YYYY-MM-DD close of an application window (lottery entry etc.)
  endTime?: string | null; // HH:MM close time
}

/**
 * Merge sale windows that share the SAME label into one ranged window: pages
 * often list an application window's open AND close as two rows under one
 * heading (e.g. オフィシャル1次抽選先行 6-29 12:00 … 7-11 23:59) — that's one
 * window from open to close, not two separate sales.
 */
function mergeSameLabelSaleWindows(windows: SaleWindow[]): SaleWindow[] {
  const byLabel = new Map<string, SaleWindow[]>();
  for (const w of windows) {
    const list = byLabel.get(w.label) ?? [];
    list.push(w);
    byLabel.set(w.label, list);
  }
  const merged: SaleWindow[] = [];
  for (const list of byLabel.values()) {
    if (list.length < 2) {
      merged.push(list[0]);
      continue;
    }
    const sorted = [...list].sort((a, b) =>
      `${a.date} ${a.time ?? ""}`.localeCompare(`${b.date} ${b.time ?? ""}`));
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    merged.push({ ...first, endDate: last.date, endTime: last.time });
  }
  return merged.sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Repair AI-guessed years on sale dates. JP ticket pages usually print sale
 * windows WITHOUT a year ("6月29日(月) 12:00〜7月11日(金) 23:59"); the AI then
 * invents one (typically its training-data year), yielding a sale date absurdly
 * in the past for a future event. Deterministic fix: while the date is more
 * than ~60 days in the past AND adding a year keeps it before the event date,
 * bump the year. Returns null for garbage years (e.g. a 0570-… service phone
 * number parsed as year 570) so callers drop the date entirely.
 */
function repairSaleDateYear(value: string, eventDate: string | null, now: Date): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!m) return value;
  let year = Number(m[1]);
  if (year < 2000 || year > now.getFullYear() + 5) return null; // garbage year
  if (!eventDate) return value;
  const eventT = new Date(`${eventDate}T00:00:00Z`).getTime();
  if (Number.isNaN(eventT)) return value;
  const graceMs = 60 * 24 * 3600 * 1000; // recently-passed sales are legitimate
  const dayT = (y: number) => Date.UTC(y, Number(m[2]) - 1, Number(m[3]));
  while (dayT(year) < now.getTime() - graceMs && dayT(year + 1) < eventT) year++;
  return year === Number(m[1]) ? value : `${year}${value.slice(4)}`;
}

// ---------------------------------------------------------------------------
// HTML text extraction (strips tags, keeps meaningful text for AI)
// ---------------------------------------------------------------------------
function extractTextFromHtml(html: string): string {
  // Remove script, style, head, nav, footer blocks
  let text = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<head[\s\S]*?<\/head>/gi, " ")
    .replace(/<nav[\s\S]*?<\/nav>/gi, " ")
    .replace(/<footer[\s\S]*?<\/footer>/gi, " ")
    .replace(/<[^>]+>/g, " ")           // remaining tags → space
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\s{2,}/g, " ")            // collapse whitespace
    .trim();

  // Prioritise the most event-relevant content by surfacing sentences that
  // contain keywords (prices, sale dates, venue) right at the start of the
  // truncated text so they're never cut off by the 8000-char limit.
  const keywords = /HK\$|USD\$|price|ticket|sale|on.?sale|開售|售票|票價|presale|優先|venue|hall|arena|stadium|livehouse|live.?house|顯示位置|Cityline|KKTIX|Ticketmaster|Eventbrite|BOOKYAY|快達票|膠紙座|TickCats|klook|accupass|開催場所|開催期間|会場|開催日|開催地/i;
  // ASCII .!? split only before whitespace — a zero-width split would sever
  // domain-style tokens mid-word ("Trip.com" → "Trip." + "com …"), orphaning the
  // sale date that follows the vendor name. CJK 。！？ never appear inside tokens.
  const sentences = text.split(/(?<=[。！？\n])\s*|(?<=[.!?])\s+/);
  const relevant = sentences.filter(s => keywords.test(s));
  const rest = sentences.filter(s => !keywords.test(s));
  // Put relevant sentences first, then the rest — keeps total within limit
  text = [...relevant, ...rest].join(" ").replace(/\s{2,}/g, " ").trim();

  // Limit to ~8000 chars (gemini-2.5-flash has large context; 8k covers most event pages)
  return text.slice(0, 8000);
}

// ---------------------------------------------------------------------------
// OG / Schema.org / JSON-LD meta fallback (no AI required)
// ---------------------------------------------------------------------------

/** A single grouped performance timeslot (after consecutive same-time nights are merged). */
export interface EventSlot {
  date: string;           // YYYY-MM-DD (first night)
  endDate: string | null; // YYYY-MM-DD (last night if range, null if single day)
  time: string | null;    // HH:MM
  endTime: string | null; // HH:MM from JSON-LD endDate if available
  label: string;          // human-readable e.g. "Jun 13–14 · 19:30"
}

/** A single venue run for a multi-venue tour (e.g. exhibition touring Tokyo then Osaka). */
export interface VenueRun {
  venue: string;       // venue name e.g. "有楽町マルイ"
  location: string | null; // city/prefecture for this specific venue, if different
  date: string;        // YYYY-MM-DD start date for this venue
  endDate: string;     // YYYY-MM-DD end date for this venue
  label: string;       // human-readable e.g. "有楽町マルイ: Mar 14–Mar 29"
}

interface MetaFallback {
  title: string | null;
  description: string | null;
  imageUrl: string | null;
  date: string | null;
  dateConfident: boolean;         // true when date came from a JSON-LD concert block (with location)
  time: string | null;
  endDate: string | null;         // last night of multi-night concert
  endTime: string | null;         // time of last night
  venue: string | null;
  location: string | null;
  saleDate: string | null;        // earliest public/general on-sale from JSON-LD
  saleFirstDate: string | null;   // earliest presale/fan-club date from JSON-LD
  saleDates: SaleWindow[] | null;
  /** true when saleDates came from structured per-vendor data (Remix ticketing[])
   *  and therefore lists EVERY vendor window — AI windows on the same dates are
   *  duplicates/mislabels, not extras. */
  saleDatesComplete: boolean;
  ticketPlatforms: string[] | null; // e.g. ["快達票 HK Ticketing", "Cityline"]
  sourceTimezone: string | null;  // ±HH:MM offset detected from JSON-LD or URL domain
  slots: EventSlot[];             // grouped performance timeslots (empty when ≤1 unique slot)
}

// ---------------------------------------------------------------------------
// Multi-slot grouping: consecutive same-time nights → date range
// ---------------------------------------------------------------------------
function buildSlotLabel(date: string, endDate: string | null, time: string | null, endTime: string | null = null): string {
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

/** Build a short human-readable label for a venue run, e.g. "有楽町マルイ: Mar 14–Mar 29" */
function buildVenueRunLabel(venue: string, date: string, endDate: string): string {
  const months = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  const fmt = (d: string) => {
    const parts = d.split("-");
    const m = parseInt(parts[1] ?? "1", 10);
    const day = parseInt(parts[2] ?? "1", 10);
    return `${months[m - 1]} ${day}`;
  };
  return `${venue}: ${fmt(date)}–${fmt(endDate)}`;
}

/**
 * Parses a Japanese date range string like "2026年7月17日〜9月6日" or
 * "2026年6月26日〜2026年7月27日" into a { date, endDate } object.
 * Returns null if no range pattern is found.
 */
function parseJpDateRange(text: string): { date: string; endDate: string } | null {
  const pad = (n: string) => n.padStart(2, "0");
  // YYYY年M月D日〜YYYY年M月D日 (both years explicit)
  let m = /(\d{4})年(\d{1,2})月(\d{1,2})日[〜～~](\d{4})年(\d{1,2})月(\d{1,2})日/.exec(text);
  if (m) return { date: `${m[1]}-${pad(m[2])}-${pad(m[3])}`, endDate: `${m[4]}-${pad(m[5])}-${pad(m[6])}` };
  // YYYY年M月D日〜M月D日 (endDate inherits year from start)
  m = /(\d{4})年(\d{1,2})月(\d{1,2})日[〜～~](\d{1,2})月(\d{1,2})日/.exec(text);
  if (m) return { date: `${m[1]}-${pad(m[2])}-${pad(m[3])}`, endDate: `${m[1]}-${pad(m[4])}-${pad(m[5])}` };
  return null;
}

/**
 * Extracts multi-venue tour runs directly from raw HTML using the Japanese
 * 【city/region label】 bracket pattern common on event info pages:
 *   開催場所: 【東京】アニメイト池袋本店 / 【大阪】アニメイト大阪日本橋別館
 *   開催期間: 【東京】2026年6月26日〜7月27日 / 【大阪】2026年8月28日〜9月28日
 *
 * Returns null if the pattern is absent or only a single venue is found.
 * This is the primary (non-AI) source for venueRuns; AI result is the fallback.
 */
function extractVenueRunsFromHtml(html: string): VenueRun[] | null {
  // Strip HTML tags from a cell, replacing <br> with newline
  const plainCell = (s: string) =>
    s.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, " ")
     .replace(/&amp;/g, "&").replace(/&nbsp;/g, " ").replace(/&lt;/g, "<")
     .replace(/&gt;/g, ">").replace(/&#39;/g, "'").replace(/&quot;/g, '"').trim();

  // Parse 【label】content pairs from plain text (may be separated by newline or space)
  const parseBracketed = (text: string): Map<string, string> => {
    const map = new Map<string, string>();
    for (const m of text.matchAll(/【([^】]+)】\s*([^【\n]+)/g)) {
      map.set(m[1].trim(), m[2].trim());
    }
    return map;
  };

  // Parse Japanese date range like "2026年6月26日〜7月27日" — delegates to shared helper
  const parseJpRange = parseJpDateRange;

  // Extract all table rows as {label, value} pairs
  const rows: Array<{ label: string; value: string }> = [];
  for (const rowM of html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...rowM[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(c => plainCell(c[1]));
    if (cells.length >= 2) rows.push({ label: cells[0], value: cells[1] });
  }

  // Find 開催場所 (venue) and 開催期間 (period) rows
  const venueRow = rows.find(r => /開催場所|会場|開催会場/.test(r.label));
  const periodRow = rows.find(r => /開催期間|期間|開催日/.test(r.label));
  if (!venueRow || !periodRow) return null;

  // Both must have ≥2 【label】content pairs (single-venue events only have one)
  const venues = parseBracketed(venueRow.value);
  const periods = parseBracketed(periodRow.value);
  if (venues.size < 2 || periods.size < 2) return null;

  // Correlate by matching label key (e.g. "東京", "大阪")
  const runs: VenueRun[] = [];
  for (const [label, venue] of venues) {
    // Try exact match first, then partial match
    const periodText = periods.get(label) ?? [...periods.entries()].find(([k]) => k.includes(label) || label.includes(k))?.[1];
    if (!periodText) continue;
    const range = parseJpRange(periodText);
    if (!range) continue;
    runs.push({
      venue,
      location: null,
      date: range.date,
      endDate: range.endDate,
      label: buildVenueRunLabel(venue, range.date, range.endDate),
    });
  }

  return runs.length >= 2 ? runs.sort((a, b) => a.date.localeCompare(b.date)) : null;
}

function groupIntoSlots(concertEvents: Array<{ startDate: string; dateObj: Date; raw: Record<string, unknown> }>): EventSlot[] {
  if (concertEvents.length === 0) return [];

  // Build per-night info, expanding multi-day JSON-LD events into individual nights.
  // e.g. a single JSON-LD event with startDate=Jun 13 and endDate=Jun 14 at 19:30 becomes
  // two entries (Jun 13 · 19:30 and Jun 14 · 19:30) so they merge into the correct "Jun 13–14" run.
  const nights: Array<{ date: string; time: string | null; endTime: string | null; dateObj: Date }> = [];
  for (const ev of concertEvents) {
    const parts = ev.startDate.split("T");
    const date = parts[0] ?? ev.startDate.slice(0, 10);
    const time = parts[1] ? parts[1].slice(0, 5) : null;
    const rawEnd = typeof ev.raw.endDate === "string" ? ev.raw.endDate : null;
    const endTime = rawEnd?.includes("T") ? rawEnd.split("T")[1]?.slice(0, 5) ?? null : null;
    const endDateOnly = rawEnd ? (rawEnd.split("T")[0] ?? null) : null;

    if (endDateOnly && endDateOnly > date) {
      // Multi-day event: expand into one entry per night
      let cur = date;
      let step = 0;
      while (cur <= endDateOnly && step < 366) {
        nights.push({ date: cur, time, endTime, dateObj: new Date(cur + "T12:00:00Z") });
        step++;
        const d = new Date(cur + "T12:00:00Z");
        d.setUTCDate(d.getUTCDate() + 1);
        cur = d.toISOString().slice(0, 10);
      }
    } else {
      nights.push({ date, time, endTime, dateObj: ev.dateObj });
    }
  }

  // Sort ascending
  nights.sort((a, b) => a.dateObj.getTime() - b.dateObj.getTime());

  // Group by start+end time: two sections starting at the same hour but closing at
  // different times (e.g. weekday 21:30 vs weekend 22:30) must not merge into one run.
  // Exact duplicates (same day, same times) are dropped so a day never lands in two slots
  // of the same group — a duplicate would otherwise break the run into overlapping pieces.
  const groups = new Map<string, typeof nights>();
  const seen = new Set<string>();
  for (const n of nights) {
    const key = `${n.time ?? "__allday__"}|${n.endTime ?? ""}`;
    const dayKey = `${n.date}|${key}`;
    if (seen.has(dayKey)) continue;
    seen.add(dayKey);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(n);
  }

  const slots: EventSlot[] = [];
  for (const [groupKey, group] of groups) {
    const timeKey = groupKey.slice(0, groupKey.indexOf("|"));
    const time = timeKey === "__allday__" ? null : timeKey;
    // Find runs of consecutive calendar days within this time group
    let i = 0;
    while (i < group.length) {
      const runStart = group[i]!;
      let j = i + 1;
      while (j < group.length) {
        const diffDays = Math.round(
          (group[j]!.dateObj.getTime() - group[j - 1]!.dateObj.getTime()) / 86_400_000
        );
        if (diffDays === 1) j++;
        else break;
      }
      const runEnd = group[j - 1]!;
      const endDate = runStart.date !== runEnd.date ? runEnd.date : null;
      slots.push({
        date: runStart.date,
        endDate,
        time,
        endTime: runStart.endTime,
        label: buildSlotLabel(runStart.date, endDate, time, runStart.endTime),
      });
      i = j;
    }
  }

  // Sort slots chronologically
  slots.sort((a, b) => a.date.localeCompare(b.date));
  // Only return when there are genuinely multiple distinct timeslots
  return slots.length > 1 ? slots : [];
}

/** Extract ±HH:MM or "Z" timezone offset from the tail of an ISO datetime string. */
function extractTzFromIso(isoStr: string): string | null {
  const m = isoStr.match(/([+-]\d{2}:?\d{2}|Z)$/);
  return m ? m[1] : null;
}

/**
 * Convert a UTC Date to local date+time strings using a tz offset like "+08:00" or "-05:00".
 * This avoids showing UTC values when the source data stores times in UTC but the sale
 * window is in the local timezone (e.g. 04:00 UTC = 12:00 noon HKT).
 */
function utcToLocalStrings(d: Date, tz: string, originalIso?: string): { date: string; time: string } {
  // Timezone-naive string (e.g. "2026-05-14T12:00:00" — no Z or ±offset) is already stored
  // in local time. Do NOT add the timezone offset or we'd double-count it (12:00 + 8h = 20:00).
  if (originalIso?.includes("T")) {
    const hasTzSuffix = /Z$|[+-]\d{2}:?\d{2}$/.test(originalIso.trim());
    if (!hasTzSuffix) {
      const [datePart, timePart = ""] = originalIso.split("T");
      return { date: datePart!, time: timePart.slice(0, 5) };
    }
  }
  // "Z" (and anything that isn't ±HH:MM) means UTC — parseInt("Z") would be NaN
  // and every date built from it would throw on toISOString().
  const m = /^([+-])(\d{2}):?(\d{2})$/.exec(tz.trim());
  const offsetMs = m ? (m[1] === "-" ? -1 : 1) * (parseInt(m[2]!, 10) * 60 + parseInt(m[3]!, 10)) * 60_000 : 0;
  const local = new Date(d.getTime() + offsetMs);
  return {
    date: local.toISOString().slice(0, 10),
    time: `${String(local.getUTCHours()).padStart(2, "0")}:${String(local.getUTCMinutes()).padStart(2, "0")}`,
  };
}

/**
 * Structured event data parsed from a Remix app's embedded `window.__remixContext`
 * blob. Some ticketing sites (notably Timable) render with Remix and ship NO
 * JSON-LD at all — the page body is just keyword-soup the AI extracts poorly
 * (it routinely drops the venue and end time). This blob, by contrast, carries
 * clean fields: Event.name + sections[].{startDatetime,endDatetime,location,address}.
 * Parsing it deterministically is far more reliable than asking the AI.
 */
interface RemixEvent {
  title: string | null;
  venue: string | null;
  location: string | null;
  date: string | null;
  time: string | null;
  endDate: string | null;
  endTime: string | null;
  ticketPlatforms: string[] | null; // authoritative sellers from ticketing[]
  saleWindows: SaleWindow[] | null; // authoritative per-vendor sale windows from ticketing[]
  concertEvents: Array<{ startDate: string; dateObj: Date; raw: Record<string, unknown> }>;
}

/** Human label for a Timable ticketing[] entry's ticketingType, as shown on the page badges. */
const REMIX_TICKETING_TYPE_LABELS: Record<string, string> = {
  preOrder: "預訂",
  public: "公開發售",
  presale: "優先發售",
  priority: "優先發售",
};

function parseRemixEvent(html: string, sourceTz: string | null): RemixEvent | null {
  const m = html.match(/window\.__remixContext\s*=\s*(\{[\s\S]*?\});\s*<\/script>/);
  if (!m) return null;
  let ctx: unknown;
  try {
    ctx = JSON.parse(m[1]!);
  } catch {
    return null; // malformed / truncated blob — fall back to OG + AI
  }

  // Depth-first search for the Event node — an object typed "Event" with sections.
  const isRec = (v: unknown): v is Record<string, unknown> =>
    typeof v === "object" && v !== null;
  let event: Record<string, unknown> | null = null;
  const stack: unknown[] = [ctx];
  while (stack.length && !event) {
    const cur = stack.pop();
    if (Array.isArray(cur)) { stack.push(...cur); continue; }
    if (!isRec(cur)) continue;
    if (cur.__typename === "Event" && Array.isArray(cur.sections)) { event = cur; break; }
    stack.push(...Object.values(cur));
  }
  if (!event) return null;

  // Each section is a performance window: start/end in UTC + its venue/address.
  const sections = (event.sections as unknown[]).filter(isRec);
  const tz = sourceTz ?? "+00:00";
  const concertEvents: RemixEvent["concertEvents"] = [];
  let venue: string | null = null;
  let location: string | null = null;

  for (const s of sections) {
    const startIso = typeof s.startDatetime === "string" ? s.startDatetime : null;
    if (!startIso) continue;
    const endIso = typeof s.endDatetime === "string" ? s.endDatetime : null;
    // Timable stores "no time given" as UTC midnight (start == end, or no end).
    // Converting that to local would invent a bogus 08:00 — treat it as date-only.
    const isDateOnlyPlaceholder =
      /T00:00:00(\.0+)?Z$/.test(startIso.trim()) &&
      (!endIso || new Date(endIso).getTime() === new Date(startIso).getTime());
    // fullDay sections (exhibitions, fairs) are whole LOCAL days stored as local
    // midnight in UTC (2027-03-23T16:00Z = Mar 24 00:00 HKT). Their clock time is
    // meaningless — keep only the local calendar date, or the run starts a day
    // early / at a bogus 00:00 and ends at 00:00 of its last day.
    const isFullDay = s.fullDay === true;
    if (isDateOnlyPlaceholder) {
      concertEvents.push({ startDate: startIso.slice(0, 10), dateObj: new Date(startIso), raw: {} });
    } else {
      const start = utcToLocalStrings(new Date(startIso), tz, startIso);
      const end = endIso ? utcToLocalStrings(new Date(endIso), tz, endIso) : null;
      // Last local day a non-repeating fullDay section covers (an end at local
      // midnight is exclusive: that day isn't part of the run).
      const fullDayLast = (() => {
        if (!isFullDay || !endIso) return start.date;
        const endMs = new Date(endIso).getTime();
        if (Number.isNaN(endMs) || endMs <= new Date(startIso).getTime()) return start.date;
        return utcToLocalStrings(new Date(endMs - 1), tz).date;
      })();
      // Recurring section (repeat + toThisDay [+ recurrence.weekday]): Timable ships ONE
      // section for the whole run, so expand it to one entry per matching local day.
      const toThisDay = typeof s.toThisDay === "string" ? s.toThisDay : null;
      const untilMs = toThisDay ? new Date(toThisDay).getTime() : NaN;
      if (s.repeat === true && toThisDay && !Number.isNaN(untilMs)) {
        const DAY_MS = 86_400_000;
        const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
        const rec = isRec(s.recurrence) ? s.recurrence : null;
        // recurrence.type decides the days (Timable: daily | weekdays | weekend | custom).
        // Only "custom" honours the weekday[] list — "weekdays"/"weekend" sections still ship
        // all seven names there, so reading weekday[] for them would repeat every day.
        const recType = rec && typeof rec.type === "string" ? rec.type.toLowerCase() : null;
        const weekdays = rec && Array.isArray(rec.weekday) ? rec.weekday : [];
        const allowed = recType === "weekdays"
          ? new Set(WEEKDAYS.slice(1, 6))
          : recType === "weekend"
            ? new Set(["saturday", "sunday"])
            : recType === "daily"
              ? null
              : weekdays.length > 0
                ? new Set(weekdays.filter((w): w is string => typeof w === "string").map((w) => w.toLowerCase()))
                : null;
        const untilDate = utcToLocalStrings(new Date(untilMs), tz, toThisDay).date;
        const startDay = Date.parse(`${start.date}T00:00:00Z`);
        // An end past local midnight lands on a later day — keep that offset per occurrence.
        const endOffsetDays = end ? Math.round((Date.parse(`${end.date}T00:00:00Z`) - startDay) / DAY_MS) : 0;
        let pushed = 0;
        for (let i = 0; i < 400; i++) {
          const dayMs = startDay + i * DAY_MS;
          const day = new Date(dayMs).toISOString().slice(0, 10);
          if (day > untilDate) break;
          if (allowed && !allowed.has(WEEKDAYS[new Date(dayMs).getUTCDay()]!)) continue;
          pushed++;
          if (isFullDay) {
            concertEvents.push({ startDate: day, dateObj: new Date(new Date(startIso).getTime() + i * DAY_MS), raw: {} });
            continue;
          }
          concertEvents.push({
            startDate: `${day}T${start.time}`,
            dateObj: new Date(new Date(startIso).getTime() + i * DAY_MS),
            raw: end
              ? { endDate: `${new Date(dayMs + endOffsetDays * DAY_MS).toISOString().slice(0, 10)}T${end.time}` }
              : {},
          });
        }
        if (pushed === 0) {
          // Weekday filter matched nothing — keep the base section rather than lose the event.
          concertEvents.push(isFullDay
            ? { startDate: start.date, dateObj: new Date(startIso), raw: {} }
            : {
                startDate: `${start.date}T${start.time}`,
                dateObj: new Date(startIso),
                raw: end ? { endDate: `${end.date}T${end.time}` } : {},
              });
        }
      } else if (isFullDay) {
        concertEvents.push({
          startDate: start.date,
          dateObj: new Date(startIso),
          raw: fullDayLast > start.date ? { endDate: fullDayLast } : {},
        });
      } else {
        concertEvents.push({
          startDate: `${start.date}T${start.time}`,
          dateObj: new Date(startIso),
          raw: end ? { endDate: `${end.date}T${end.time}` } : {},
        });
      }
    }
    // First section with a venue wins (single-venue events repeat the same one).
    if (!venue) {
      const loc = isRec(s.location) ? s.location : null;
      if (loc && typeof loc.name === "string") venue = loc.name.trim();
      if (typeof s.address === "string" && s.address.trim()) location = s.address.trim();
    }
  }
  if (concertEvents.length === 0) return null;
  concertEvents.sort((a, b) => a.dateObj.getTime() - b.dateObj.getTime());

  // Ticketing sellers — the authoritative platform list. Timable's page text /
  // sidebars often mention unrelated sellers (e.g. 膠紙座 from related events),
  // so this structured source must win over the text-pattern scan.
  // Each entry also carries the vendor's exact sale window (start/end datetimes
  // + ticketingType), so build the saleDates list here too — this must beat both
  // the text-scan Strategy D (whose fixed vendor list misses e.g. hopestar and
  // collapses same-date vendors) and the AI (which can credit a window to the
  // page's organizer channel instead of the vendor).
  let ticketPlatforms: string[] | null = null;
  const saleWindows: SaleWindow[] = [];
  if (Array.isArray(event.ticketing)) {
    const names = new Set<string>();
    for (const t of event.ticketing) {
      if (!isRec(t)) continue;
      const loc = isRec(t.location) ? t.location : null;
      const name = loc && typeof loc.name === "string" ? loc.name.trim() : null;
      // The location name is the WINDOW label ("Trip.com 搶先訂票 Trip.com Presale",
      // "滙豐Mastercard 優先訂票 HSBC Mastercard") — keep it for the sale window
      // below, but list only the seller platform (name pattern, else the row's
      // website host; bank-card / membership qualifiers alone name no platform).
      const platform = normalizeTicketPlatform(name, typeof t.website === "string" ? t.website : null);
      if (platform) names.add(platform);
      const startIso = typeof t.startDatetime === "string" ? t.startDatetime : null;
      if (!startIso || Number.isNaN(new Date(startIso).getTime())) continue;
      const start = utcToLocalStrings(new Date(startIso), tz, startIso);
      const endIso = typeof t.endDatetime === "string" && !Number.isNaN(new Date(t.endDatetime).getTime())
        ? t.endDatetime : null;
      const end = endIso ? utcToLocalStrings(new Date(endIso), tz, endIso) : null;
      const typeLabel = typeof t.ticketingType === "string"
        ? (REMIX_TICKETING_TYPE_LABELS[t.ticketingType] ?? t.ticketingType) : null;
      // Same-day windows (e.g. a 1-day 預訂 11:00–23:59) are just an on-sale
      // moment — keep only the open, no range. Likewise a window whose end is
      // the performance day is Timable's way of saying "on sale until the show"
      // for an open-ended 開始 row — the page shows no range there, so neither
      // do we. Only an explicit close BEFORE the show (e.g. a lottery
      // application window) is a real range.
      const perfDate = concertEvents[0]?.startDate.split("T")[0] ?? null;
      const isRange = !!end && end.date !== start.date && (!perfDate || end.date < perfDate);
      saleWindows.push({
        date: start.date,
        time: start.time,
        endDate: isRange ? end.date : null,
        endTime: isRange ? end.time : null,
        label: [name, typeLabel].filter(Boolean).join(" ") || "Sale",
      });
    }
    if (names.size) ticketPlatforms = [...names];
  }
  saleWindows.sort((a, b) => `${a.date} ${a.time ?? ""}`.localeCompare(`${b.date} ${b.time ?? ""}`));

  const first = concertEvents[0]!;
  const last = concertEvents[concertEvents.length - 1]!;
  const [d0, t0 = ""] = first.startDate.split("T");
  // A date-only run (fullDay / UTC-midnight placeholder days) carries no endDate
  // per day — its last day IS the end date.
  const endRaw = typeof last.raw.endDate === "string"
    ? last.raw.endDate
    : !last.startDate.includes("T") && last !== first ? last.startDate : null;
  const [ed, et = ""] = endRaw ? endRaw.split("T") : [null];
  return {
    title: typeof event.name === "string" ? event.name : null,
    venue,
    location,
    date: d0 ?? null,
    time: t0 ? t0.slice(0, 5) : null,
    // endDate only when the run genuinely spans multiple days (single-night
    // shows have an end TIME but no end DATE).
    endDate: ed && d0 && ed > d0 ? ed : null,
    endTime: et ? et.slice(0, 5) : null,
    ticketPlatforms,
    saleWindows: saleWindows.length > 0 ? saleWindows : null,
    concertEvents,
  };
}

// "YYYY-MM-DD HH:MM" when the window has a time, so the on-sale hour isn't lost.
function withWindowTime(w: { date: string; time?: string | null }): string {
  return `${w.date}${w.time ? " " + w.time : ""}`;
}

function extractMeta(html: string, pageUrl: string): MetaFallback {
  const get = (pattern: RegExp) => {
    const m = html.match(pattern);
    return m ? (m[1] ?? m[2] ?? null) : null;
  };

  // Decode common HTML entities in text extracted from meta tags
  function decodeHtml(str: string | null): string | null {
    if (!str) return null;
    return str
      .replace(/&quot;/g, '"')
      .replace(/&#34;/g, '"')
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&#39;/g, "'")
      .replace(/&apos;/g, "'")
      .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
      .replace(/&#x([0-9a-fA-F]+);/g, (_, code) => String.fromCharCode(parseInt(code, 16)));
  }

  // Open Graph
  const ogTitle = decodeHtml(
    get(/<meta[^>]*property=["']og:title["'][^>]*content=["']([^"']+)["']/i)
    ?? get(/<meta[^>]*content=["']([^"']+)["'][^>]*property=["']og:title["']/i)
  );
  const ogDesc = decodeHtml(
    get(/<meta[^>]*property=["']og:description["'][^>]*content=["']([^"']+)["']/i)
    ?? get(/<meta[^>]*content=["']([^"']+)["'][^>]*property=["']og:description["']/i)
  );
  const ogImage = get(/<meta[^>]*property=["']og:image["'][^>]*content=["']([^"']+)["']/i)
    ?? get(/<meta[^>]*content=["']([^"']+)["'][^>]*property=["']og:image["']/i);

  // Schema.org Event JSON-LD
  let schemaDate: string | null = null;
  let schemaEndDate: string | null = null;
  let schemaEndTime: string | null = null;
  let schemaTime: string | null = null;
  let schemaVenue: string | null = null;
  let schemaLocation: string | null = null;
  // Initialise sourceTz early from URL domain so Strategy A + B can use it even
  // when the concert JSON-LD block has no embedded tz offset. JSON-LD processing
  // below only re-anchors this on the event date (DST) or, when the domain is
  // unmapped, falls back to the ISO string's own suffix — it never replaces a
  // known venue offset with the JSON-LD frame. og:title is passed as a
  // last-resort text fallback for global-brand domains (e.g. pokemongo.com)
  // whose country only appears in the title, never the URL — schemaLocation
  // isn't parsed yet at this point, only og:title is available this early.
  let sourceTz: string | null = detectTimezoneFromUrl(pageUrl, undefined, { title: ogTitle });
  // Remix-embedded structured event data (Timable etc.) — used as a reliable
  // fallback when the page ships no JSON-LD. Parsed up front so the return below
  // can fold it in behind any JSON-LD/OG values.
  const remix = parseRemixEvent(html, sourceTz);
  // Strategy A sale-window events (non-location Event blocks from JSON-LD)
  const stratASaleWindows: Array<{ date: string; time: string | null; label: string }> = [];
  // All concert-night events (with location) — hoisted so groupIntoSlots can use them
  let concertEvents: Array<{ startDate: string; dateObj: Date; raw: Record<string, unknown> }> = [];

  const jsonldMatches = html.match(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi) ?? [];

  // Collect all valid Event entries, then pick the one with the latest startDate.
  // Timable and similar sites embed a separate Event JSON-LD block for every sale
  // window, so the first entry is often a presale date, not the actual show date.
  interface JsonLdEvent { startDate: string; dateObj: Date; raw: Record<string, unknown> }
  const allJsonLdEvents: JsonLdEvent[] = [];

  for (const block of jsonldMatches) {
    const json = block.replace(/<script[^>]*>/, "").replace(/<\/script>/, "");
    try {
      const data = JSON.parse(json);
      const events: Record<string, unknown>[] = Array.isArray(data)
        ? data.filter((d: Record<string, unknown>) => d["@type"] === "Event")
        : data["@type"] === "Event"
        ? [data]
        : [];

      for (const event of events) {
        if (event.startDate) {
          const sd = String(event.startDate);
          const d = new Date(sd);
          if (!isNaN(d.getTime())) {
            allJsonLdEvents.push({ startDate: sd, dateObj: d, raw: event });
          }
        }
      }
    } catch {
      /* ignore invalid JSON-LD */
    }
  }

  // Returns true when a JSON-LD event represents a ticket-sale window rather than a
  // performance. Timable and similar sites attach `location` to EVERY event block,
  // including presale/priority/public-sale slots, so we can't rely solely on location
  // presence. We inspect the event `name` for sale-related keywords AND ticketing
  // platform names (e.g. "購票通 Cityline", "大麥網 DAMAI") — those blocks are always
  // sale windows, not concert nights.
  const isSaleWindow = (e: { startDate: string; dateObj: Date; raw: Record<string, unknown> }) => {
    if (!e.raw.location) return true; // no location → definitely a sale window
    const name = typeof e.raw.name === "string" ? e.raw.name : "";
    // Sale-type keywords (presale / priority / member / public-sale terms)
    const hasSaleKeywords = /presale|pre-sale|priority|優先|訂票|pre.?order|on.?sale|public.?sale|公開發售|fan.?club|會員|member.?sale|vip(?!\s*area)|visa|mastercard|credit.?card|信用卡/i.test(name);
    // Ticketing platform names — sale events on Timable are often named after the platform
    const hasPlatformName = /購票通|cityline|大麥網|damai|快達票|hk.?ticketing|ticketmaster|kktix|urbtix|klook|eventbrite|bookyay|accupass|膠紙座|trip\.?com/i.test(name);
    return hasSaleKeywords || hasPlatformName;
  };

  if (allJsonLdEvents.length > 0) {
    // Split: concert nights (actual performance) vs sale windows (ticketing availability)
    concertEvents = allJsonLdEvents.filter((e) => !isSaleWindow(e));
    const saleWindowEvents = allJsonLdEvents.filter(isSaleWindow);

    if (concertEvents.length > 0) {
      // Reclassify any location-less event that falls inside the concert's date range.
      // Some ticketing sites (e.g. Timable) omit the `location` field on matinee /
      // secondary-slot JSON-LD blocks — they would otherwise be misclassified as sale windows.
      const concertStartDate0 = concertEvents.reduce(
        (min, e) => (e.startDate.slice(0, 10) < min ? e.startDate.slice(0, 10) : min),
        concertEvents[0]!.startDate.slice(0, 10)
      );
      const concertRangeEnd0 = concertEvents.reduce((max, e) => {
        const rawEnd = typeof e.raw.endDate === "string" ? e.raw.endDate : null;
        const tail = (rawEnd ?? e.startDate).slice(0, 10);
        return tail > max ? tail : max;
      }, concertStartDate0);
      const reclassified = saleWindowEvents.filter(
        (e) => e.startDate.slice(0, 10) >= concertStartDate0 && e.startDate.slice(0, 10) <= concertRangeEnd0
      );
      if (reclassified.length > 0) concertEvents = [...concertEvents, ...reclassified];

      // Multi-night concerts: sort ascending → first night is start date, last night is end date
      concertEvents.sort((a, b) => a.dateObj.getTime() - b.dateObj.getTime());
      const firstNight = concertEvents[0]!;
      const lastNight = concertEvents[concertEvents.length - 1]!;

      const firstParts = firstNight.startDate.split("T");
      // Venue-local wall clock, NOT the raw JSON-LD frame. Timable & co. publish the
      // instant in UTC ("2027-05-07T12:00:00.000Z" = 20:00 HKT) while the page — and
      // therefore the AI extraction — shows the venue's wall clock ("20:00"). Since the
      // final merge takes `time` from the AI first but `sourceTimezone` always from meta,
      // meta.time MUST live in the same frame as sourceTz or add/route.ts stamps a local
      // time as UTC (an 8 h error for HK). Re-anchor the offset on the event date first:
      // the top-of-function detection had no date to anchor on, so DST zones (Europe)
      // would otherwise resolve to today's offset instead of the event's.
      const venueTz =
        detectTimezoneFromUrl(pageUrl, firstNight.dateObj, { title: ogTitle }) ?? sourceTz;
      if (venueTz) {
        sourceTz = venueTz;
        const firstLocal = utcToLocalStrings(firstNight.dateObj, venueTz, firstNight.startDate);
        // A date-only startDate ("2027-05-07") is already a venue-frame calendar date —
        // converting it would shift it a day for negative offsets (midnight UTC − 5 h).
        schemaDate = firstParts[1] ? firstLocal.date : firstParts[0] ?? null;
        schemaTime = firstParts[1] ? firstLocal.time : null;
      } else {
        // Venue offset unknown (unmapped domain): keep the JSON-LD's own frame — date,
        // time and sourceTimezone all come from the ISO string itself, so they stay
        // mutually consistent even though the venue's real zone is unknown.
        schemaDate = firstParts[0] ?? null;
        schemaTime = firstParts[1] ? firstParts[1].slice(0, 5) : null;
        if (firstParts[1]) sourceTz = extractTzFromIso(firstNight.startDate);
      }

      // Multi-night: record endDate as the last night (different from first).
      // Compare in the venue's frame — an instant near midnight belongs to a different
      // local date than its UTC date.
      // Date-only strings stay as-is, same reasoning as schemaDate above.
      const lastLocal = venueTz && lastNight.startDate.includes("T")
        ? utcToLocalStrings(lastNight.dateObj, venueTz, lastNight.startDate)
        : {
            date: lastNight.startDate.slice(0, 10),
            time: lastNight.startDate.split("T")[1]?.slice(0, 5) ?? "",
          };
      if (concertEvents.length > 1 && schemaDate && lastLocal.date !== schemaDate) {
        schemaEndDate = lastLocal.date;
        schemaEndTime = lastNight.startDate.includes("T") ? lastLocal.time : null;
      }

      // Single-night or any concert: extract end time from JSON-LD endDate field when available.
      // Timable and other structured sites include endDate so we can show "8:00 PM–10:30 PM" in the form.
      if (!schemaEndTime) {
        const firstConcertRawEnd = typeof firstNight.raw.endDate === "string" ? firstNight.raw.endDate : null;
        if (firstConcertRawEnd?.includes("T")) {
          // Convert to the same venue frame as schemaDate before comparing the two.
          const endObj = new Date(firstConcertRawEnd);
          const endLocal = venueTz && !isNaN(endObj.getTime())
            ? utcToLocalStrings(endObj, venueTz, firstConcertRawEnd)
            : null;
          const endDateOnly = endLocal?.date ?? firstConcertRawEnd.slice(0, 10);
          const endT = endLocal?.time ?? firstConcertRawEnd.split("T")[1]?.slice(0, 5) ?? null;
          if (endDateOnly === schemaDate) {
            // Same-day end — capture the end time
            schemaEndTime = endT;
          } else if (schemaDate && endDateOnly > schemaDate && !schemaEndDate) {
            // Late-night show crossing midnight (e.g. ends 00:30 next day)
            schemaEndDate = endDateOnly;
            schemaEndTime = endT;
          }
        }
      }

      // Venue from the first concert night that has location data
      const locationEvent = firstNight;
      if (locationEvent.raw.location) {
        const locRaw = locationEvent.raw.location;
        if (typeof locRaw === "string") {
          // Plain string location — use directly as venue name
          schemaVenue = locRaw.trim() || null;
        } else {
          const loc = locRaw as Record<string, unknown>;
          schemaVenue = typeof loc.name === "string" ? loc.name.trim() : null;
          const addr = loc.address as Record<string, unknown> | string | undefined;
          if (addr && typeof addr === "object") {
            schemaLocation = [addr.streetAddress, addr.addressLocality, addr.addressCountry]
              .filter(Boolean)
              .join(", ");
          } else if (typeof addr === "string") {
            schemaLocation = addr;
          }
        }
      }

      // Strategy A: non-location blocks are sale windows
      if (saleWindowEvents.length > 0) {
        // Pre-compute concert dates in local timezone so overlap check is tz-consistent
        const concertLocalDates = new Set(
          concertEvents.map((c) => sourceTz ? utcToLocalStrings(c.dateObj, sourceTz, c.startDate).date : c.startDate.slice(0, 10))
        );
        const saleOnly = [...saleWindowEvents].sort((a, b) => a.dateObj.getTime() - b.dateObj.getTime());
        for (let i = 0; i < saleOnly.length; i++) {
          const ev = saleOnly[i]!;
          // Convert UTC timestamp to local timezone (pass originalIso to avoid double-converting
          // timezone-naive strings like "2026-05-14T12:00:00" which are already in local time)
          const { date: dStr, time: localTime } = sourceTz
            ? utcToLocalStrings(ev.dateObj, sourceTz, ev.startDate)
            : { date: ev.startDate.slice(0, 10), time: ev.startDate.includes("T") ? ev.startDate.slice(11, 16) : "" };
          // Skip dates that overlap with concert nights
          if (concertLocalDates.has(dStr)) continue;
          const tStr = ev.startDate.includes("T") ? (localTime || null) : null;
          // Prefer the JSON-LD event name (e.g. "DBS 信用卡預訂") as the human label; fall back to positional
          const evName = typeof ev.raw.name === "string" && ev.raw.name.trim() ? ev.raw.name.trim() : null;
          const label = evName ?? (i === saleOnly.length - 1 ? "Public Sale" : "Priority Sale");
          if (!stratASaleWindows.some((w) => w.date === dStr)) stratASaleWindows.push({ date: dStr, time: tStr, label });
        }
      }
    } else {
      // No location data on any event block — fallback: latest date = concert (original behavior)
      allJsonLdEvents.sort((a, b) => b.dateObj.getTime() - a.dateObj.getTime());
      const mainEvt = allJsonLdEvents[0]!;
      const mainParts = mainEvt.startDate.split("T");
      // Same venue-local rule as the concert branch above: date/time must be in the
      // venue's frame so they pair with sourceTimezone whichever side wins the merge.
      const mainVenueTz =
        detectTimezoneFromUrl(pageUrl, mainEvt.dateObj, { title: ogTitle }) ?? sourceTz;
      if (mainVenueTz) {
        sourceTz = mainVenueTz;
        const mainLocal = utcToLocalStrings(mainEvt.dateObj, mainVenueTz, mainEvt.startDate);
        // Date-only startDate is already a venue-frame calendar date (see concert branch).
        schemaDate = mainParts[1] ? mainLocal.date : mainParts[0] ?? null;
        schemaTime = mainParts[1] ? mainLocal.time : null;
      } else {
        // Venue offset unknown — stay in the JSON-LD's own frame (see concert branch).
        schemaDate = mainParts[0] ?? null;
        schemaTime = mainParts[1] ? mainParts[1].slice(0, 5) : null;
        if (mainParts[1]) sourceTz = extractTzFromIso(mainEvt.startDate);
      }
      // Can't distinguish concert vs sale without location — skip Strategy A
    }
  }

  // HTML <title> fallback
  const htmlTitle = decodeHtml(get(/<title[^>]*>([^<]+)<\/title>/i));

  // Eventbrite-specific date meta
  const eventDate = get(/<meta[^>]*name=["']event:start_time["'][^>]*content=["']([^"']+)["']/i);

  // Extract sale dates from JSON-LD.
  // Strategy A: multiple Event blocks where each block's startDate = sale window date
  // Strategy B: single Event block with offers[].validFrom = sale open dates
  // Strategy C: text-based fallback for Chinese pages (公開發售 / 會員優先)
  let schemaSaleDate: string | null = null;
  let schemaSaleFirstDate: string | null = null;
  let schemaSaleDates: Array<{ date: string; time: string | null; label: string }> = [];

  // Collect all offer validFrom dates + availability labels across ALL event blocks
  interface OfferWindow { dateObj: Date; dateStr: string; timeStr: string | null; label: string }
  const offerWindows: OfferWindow[] = [];

  for (const evt of allJsonLdEvents) {
    const offers = evt.raw.offers;
    if (!offers) continue;
    const offerList: Record<string, unknown>[] = Array.isArray(offers) ? offers : [offers];
    for (const offer of offerList) {
      if (offer.validFrom) {
        const d = new Date(String(offer.validFrom));
        if (!isNaN(d.getTime())) {
          const iso = String(offer.validFrom);
          // Convert to source timezone so sale times show in local time (not UTC)
          // e.g. "2026-05-14T04:00:00Z" → date="2026-05-14" time="12:00" for HKT (+08:00)
          let dateStr: string;
          let timeStr: string | null;
          if (sourceTz) {
            const local = utcToLocalStrings(d, sourceTz, iso);
            dateStr = local.date;
            timeStr = iso.includes("T") ? local.time : null;
          } else {
            const parts = iso.split("T");
            dateStr = parts[0] ?? "";
            timeStr = parts[1] ? parts[1].slice(0, 5) : null;
          }
          // Derive label from availability or name field on the offer
          let label = "Sale";
          const avail = String((offer.availability ?? offer.name ?? "")).toLowerCase();
          if (avail.includes("presale") || avail.includes("fan") || avail.includes("member") || avail.includes("priority") || avail.includes("優先")) {
            label = "Priority Sale";
          } else if (avail.includes("public") || avail.includes("general") || avail.includes("公開")) {
            label = "Public Sale";
          }
          // Avoid duplicates by date string
          if (dateStr && !offerWindows.some(w => w.dateStr === dateStr)) {
            offerWindows.push({ dateObj: d, dateStr, timeStr, label });
          }
        }
      }
    }
  }

  // Merge Strategy B (offers.validFrom) + Strategy A (sale-window JSON-LD events).
  // Strategy A event-name labels are more descriptive (e.g. "DBS 信用卡預訂") so they override
  // generic positional labels from Strategy B when the same date appears in both.
  {
    const saleDateMap = new Map<string, { date: string; time: string | null; label: string }>();

    if (offerWindows.length > 0) {
      offerWindows.sort((a, b) => a.dateObj.getTime() - b.dateObj.getTime());
      if (offerWindows.length > 1) {
        const last = offerWindows[offerWindows.length - 1]!;
        if (last.label === "Sale") last.label = "Public Sale";
        for (let i = 0; i < offerWindows.length - 1; i++) {
          if (offerWindows[i]!.label === "Sale") offerWindows[i]!.label = "Priority Sale";
        }
      }
      for (const w of offerWindows) saleDateMap.set(w.dateStr, { date: w.dateStr, time: w.timeStr, label: w.label });
    }

    // Strategy A entries override generic B labels when dates overlap
    for (const w of stratASaleWindows) {
      const existing = saleDateMap.get(w.date);
      if (!existing || ["Sale", "Priority Sale", "Public Sale"].includes(existing.label)) {
        saleDateMap.set(w.date, w);
      }
    }

    if (saleDateMap.size > 0) {
      schemaSaleDates = Array.from(saleDateMap.values()).sort((a, b) => a.date.localeCompare(b.date));
      schemaSaleFirstDate = schemaSaleDates[0]!.date;
      schemaSaleDate = schemaSaleDates[schemaSaleDates.length - 1]!.date;
    }
  }

  // Strategy C: Chinese text fallback — scan page text for sale date patterns
  // e.g. "公開發售" near "2026年4月22日" or "4月22日"
  if (!schemaSaleDate) {
    // Look for ISO or Chinese dates near 公開 / on sale keywords
    const publicSaleMatch = html.match(
      /(?:公開發售|general sale|public sale)[\s\S]{0,200}?(\d{4})[年-](\d{1,2})[月-](\d{1,2})/i
    ) ?? html.match(
      /(\d{4})[年-](\d{1,2})[月-](\d{1,2})[日]?[^]*?(?:公開發售|公開|general sale)/i
    );
    if (publicSaleMatch) {
      const [, y, m, d] = publicSaleMatch;
      schemaSaleDate = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    }
  }
  if (!schemaSaleFirstDate) {
    const presaleMatch = html.match(
      /(?:會員優先|priority sale|presale|fan sale)[\s\S]{0,200}?(\d{4})[年-](\d{1,2})[月-](\d{1,2})/i
    ) ?? html.match(
      /(\d{4})[年-](\d{1,2})[月-](\d{1,2})[日]?[^]*?(?:會員優先|優先購票|priority)/i
    );
    if (presaleMatch) {
      const [, y, m, d] = presaleMatch;
      const candidate = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      const concertDate = schemaDate ?? (eventDate ? eventDate.split("T")[0] : null);
      // Exclude the concert date and the public sale date — neither is a presale
      if (candidate !== schemaSaleDate && candidate !== concertDate) schemaSaleFirstDate = candidate;
    }
  }

  // Strategy D: Timable-style "{platform} YYYY年MM月DD日 HH:MM AM/PM ... 開始" pattern.
  // Timable HK generates one vendor section per ticketing platform, each showing the sale-open
  // date for that vendor. There is no JSON-LD for these, so we extract them directly from the
  // stripped HTML text. This runs unconditionally and merges into schemaSaleDates.
  {
    const STRAT_D_PLATFORMS: Array<[RegExp, string]> = [
      [/klook/i,                     "Klook"],
      [/膠紙座/,                      "膠紙座"],
      [/tickcats/i,                  "TickCats"],
      [/cityline/i,                  "Cityline"],
      [/快達票|hk\s*ticketing/i,      "快達票 HK Ticketing"],
      [/\bkktix\b/i,                 "KKTIX"],
      [/\burbtix\b/i,                "URBTIX"],
      [/ticketmaster/i,              "Ticketmaster"],
      [/\bbookyay\b/i,               "BOOKYAY"],
      [/\baccupass\b/i,              "Accupass"],
    ];
    const platformAlt = STRAT_D_PLATFORMS.map(([re]) => re.source).join("|");
    // Strip tags once for this strategy
    const strippedD = html
      .replace(/<[^>]+>/g, " ")
      .replace(/&amp;/g, "&").replace(/&nbsp;/g, " ").replace(/\s{2,}/g, " ");
    // Pattern: platform name … YYYY年MM月DD日 … (optional HH:MM AM/PM) … 開始
    const stratDRe = new RegExp(
      `(${platformAlt})[\\s\\S]{0,120}?(\\d{4})年(\\d{1,2})月(\\d{1,2})日[\\s\\S]{0,80}?開始`,
      "gi"
    );
    for (const m of strippedD.matchAll(stratDRe)) {
      const [fullMatch, platformRaw, y, mo, d] = m;
      const dateStr = `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      // Skip if this date is the concert date (already confirmed by JSON-LD or textSlots)
      if (schemaDate && dateStr === schemaDate) continue;
      if (schemaSaleDates.some((w) => w.date === dateStr)) continue;
      // Extract time from the matched window
      const timePart = fullMatch.match(/(\d{1,2}):(\d{2})\s*(AM|PM)/i);
      let timeStr: string | null = null;
      if (timePart) {
        let h = Number(timePart[1]);
        if (/pm/i.test(timePart[3]!) && h < 12) h += 12;
        if (/am/i.test(timePart[3]!) && h === 12) h = 0;
        timeStr = `${String(h).padStart(2, "0")}:${timePart[2]}`;
      }
      // Resolve canonical platform name
      let canonicalPlatform = (platformRaw ?? "").trim();
      for (const [re, name] of STRAT_D_PLATFORMS) {
        if (re.test(canonicalPlatform)) { canonicalPlatform = name; break; }
      }
      schemaSaleDates.push({ date: dateStr, time: timeStr, label: canonicalPlatform });
    }
    if (schemaSaleDates.length > 0) {
      schemaSaleDates.sort((a, b) => a.date.localeCompare(b.date));
      schemaSaleFirstDate ??= schemaSaleDates[0]!.date;
      schemaSaleDate ??= schemaSaleDates[schemaSaleDates.length - 1]!.date;
    }
    console.log(`[tickets/scrape][stratD] matches found: ${schemaSaleDates.length}`, JSON.stringify(schemaSaleDates));
  }

  // Strategy E: Timable 顯示位置 venue extraction.
  // Timable pages show the venue name in a 顯示位置 section that has no JSON-LD equivalent.
  // After stripping tags, the pattern is: "顯示位置 <VenueName> <HK address>".
  // We extract the text between the label and the first HK address indicator.
  if (!schemaVenue) {
    const strippedE = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    const locIdx = strippedE.indexOf("顯示位置");
    if (locIdx !== -1) {
      const after = strippedE.slice(locIdx + 4, locIdx + 250).trim();
      // HK addresses start with a district name or a building number
      const HK_ADDR_START = /北角|銅鑼灣|灣仔|荃灣|九龍|旺角|觀塘|沙田|屯門|元朗|將軍澳|天水圍|大埔|粉嶺|上水|西環|中環|上環|啟德|紅磡|長沙灣|\d{1,4}[號A-Z]/;
      const addrMatch = after.search(HK_ADDR_START);
      if (addrMatch > 0) {
        const candidate = after.slice(0, addrMatch).trim();
        if (candidate.length > 0 && candidate.length < 60) schemaVenue = candidate;
      }
    }
  }

  // URL-based timezone was already set at the start; this is the last chance to
  // resolve it when the domain alone gave nothing AND the JSON-LD had no usable tz
  // suffix (timezone-naive startDate, or no JSON-LD Event at all) — location text
  // has been parsed by now, so detection can succeed here where it failed at the
  // top. schemaDate is known by now, so pass it as the anchor date — the
  // resolved offset is DST-sensitive for zones like Europe/London, so re-deriving it
  // "now" instead of for the actual event date would be wrong outside the current DST period.
  // title/location are now fully resolved too, so pass the same last-resort
  // text context used at the top (title may have picked up remix/htmlTitle by now).
  if (!sourceTz) {
    sourceTz = detectTimezoneFromUrl(
      pageUrl,
      schemaDate ? new Date(`${schemaDate}T12:00:00Z`) : undefined,
      { title: ogTitle ?? remix?.title ?? htmlTitle, location: schemaLocation || remix?.location || null },
    );
  }

  // ---------------------------------------------------------------------------
  // Ticket platform extraction
  // 1. JSON-LD offer.seller.name and offer.url domain → canonical platform name
  // 2. HTML text scan for known platform names (fallback when JSON-LD has nothing)
  // ---------------------------------------------------------------------------
  const PLATFORM_URL_MAP: Array<[RegExp, string]> = [
    [/hkticketing\.com/i, "快達票 HK Ticketing"],
    [/cityline\.com/i, "Cityline"],
    [/urbtix\.hk/i, "URBTIX"],
    [/ticketmaster\.com\.hk/i, "Ticketmaster"],
    [/kktix\.com/i, "KKTIX"],
    [/klook\.com/i, "Klook"],
    [/eventbrite\.com/i, "Eventbrite"],
    [/damai\.cn/i, "大麥網"],
    [/bookyay\.com/i, "BOOKYAY"],
  ];
  const PLATFORM_TEXT_PATTERNS: Array<[RegExp, string]> = [
    [/快達票|HK\s*Ticketing/i, "快達票 HK Ticketing"],
    [/cityline/i, "Cityline"],
    [/\bURBTIX\b/i, "URBTIX"],
    [/ticketmaster/i, "Ticketmaster"],
    [/\bKKTIX\b/i, "KKTIX"],
    [/\bklook\b/i, "Klook"],
    [/\btickcats\b/i, "TickCats"],
    [/eventbrite/i, "Eventbrite"],
    [/大麥網?|\bdamai\b/i, "大麥網"],
    [/\bBOOKYAY\b/i, "BOOKYAY"],
    [/\bAccupass\b/i, "Accupass"],
  ];

  const platformSet = new Set<string>();
  for (const evt of allJsonLdEvents) {
    const offers = evt.raw.offers;
    if (!offers) continue;
    const offerList: Record<string, unknown>[] = Array.isArray(offers) ? offers : [offers];
    for (const offer of offerList) {
      // seller.name
      const seller = offer.seller as Record<string, unknown> | null | undefined;
      const sellerName = seller && typeof seller.name === "string" ? seller.name.trim() : null;
      if (sellerName) platformSet.add(sellerName);
      // offer URL → canonical platform name
      if (typeof offer.url === "string") {
        try {
          const domain = new URL(offer.url).hostname.toLowerCase();
          for (const [re, name] of PLATFORM_URL_MAP) {
            if (re.test(domain)) { platformSet.add(name); break; }
          }
        } catch { /* invalid URL */ }
      }
    }
  }

  // Text-scan fallback — useful when JSON-LD offers don't include seller/URL info
  if (platformSet.size === 0) {
    for (const [re, name] of PLATFORM_TEXT_PATTERNS) {
      if (re.test(html)) platformSet.add(name);
    }
  }

  const metaPlatforms = platformSet.size > 0 ? Array.from(platformSet) : null;

  // Remix structured data is as trustworthy as a JSON-LD concert block, so it
  // ranks just behind JSON-LD/OG and ahead of the AI in every field below.
  // Exception — dates: Timable's JSON-LD startDate/endDate are DATE-ONLY strings
  // cut from the UTC instant, so a run starting at local midnight (Art Central:
  // Mar 24 00:00 HKT = 2027-03-23T16:00Z) is published as "2027-03-23". The Remix
  // section carries the real instant, so when JSON-LD has no time, Remix wins.
  const remixDates = !!remix?.date && !!schemaDate && !schemaTime;
  return {
    title: ogTitle ?? remix?.title ?? htmlTitle,
    description: decodeHtml(ogDesc),
    imageUrl: ogImage,
    date: (remixDates ? remix?.date : null) ?? schemaDate ?? remix?.date ?? (eventDate ? eventDate.split("T")[0] : null),
    dateConfident: concertEvents.length > 0 || !!remix?.date,
    time: remixDates
      ? remix?.time ?? null
      : schemaTime ?? remix?.time ?? (eventDate && eventDate.includes("T") ? eventDate.split("T")[1].slice(0, 5) : null),
    endDate: remixDates ? remix?.endDate ?? null : schemaEndDate ?? remix?.endDate ?? null,
    endTime: remixDates ? remix?.endTime ?? null : schemaEndTime ?? remix?.endTime ?? null,
    venue: schemaVenue || remix?.venue || null,
    location: schemaLocation || remix?.location || null,
    // Remix ticketing[] windows are complete + exactly labeled per vendor, so
    // they beat the JSON-LD/text-scan strategies (which collapse same-date
    // vendors and only know a fixed vendor list).
    saleDate: remix?.saleWindows?.length
      ? withWindowTime(remix.saleWindows[remix.saleWindows.length - 1]!)
      : schemaSaleDate,
    saleFirstDate: remix?.saleWindows?.length ? withWindowTime(remix.saleWindows[0]!) : schemaSaleFirstDate,
    saleDates: remix?.saleWindows ?? (schemaSaleDates.length > 0 ? schemaSaleDates : null),
    saleDatesComplete: !!remix?.saleWindows?.length,
    // Structured ticketing sellers (Remix) are authoritative — the text-pattern
    // scan misfires on unrelated sellers mentioned elsewhere on the page.
    ticketPlatforms: remix?.ticketPlatforms?.length ? remix.ticketPlatforms : metaPlatforms,
    sourceTimezone: sourceTz,
    // Prefer JSON-LD slots; fall back to the Remix sections when JSON-LD is absent.
    slots: concertEvents.length > 0 && !remixDates ? groupIntoSlots(concertEvents) : groupIntoSlots(remix?.concertEvents ?? []),
  };
}

// ---------------------------------------------------------------------------
// AI providers
// ---------------------------------------------------------------------------
// Compact prompt — fewer tokens, same structured output.
// Field names are self-explanatory; examples only where format is ambiguous.
// Bump the version whenever the prompt changes materially — it is part of the
// AiScrapeCache key, so old cached extractions are invalidated automatically.
const EXTRACT_PROMPT_VERSION = "2026-07-20.1";
const EXTRACT_PROMPT = (text: string, url: string) => `Extract event/ticket info from the page text below. Return ONLY a JSON object with these fields (null if not found):
{"title":"Event name","date":"YYYY-MM-DD","time":"HH:MM 24h","endDate":"YYYY-MM-DD last day if multi-day/multi-night","endTime":"HH:MM 24h end time if stated (e.g. from '8:00 PM – 10:30 PM' → 22:30)","venue":"building/hall name","location":"city or address","country":"country name in English (e.g. Japan, Hong Kong, Taiwan) or null if unknown","description":"ONE natural sentence summarising the event (who/what/where/when), written in the same language as the title — write it yourself from the facts; NEVER a comma-separated keyword/tag list","ticketPrices":["HK$699","HK$899"],"ticketPlatforms":["Cityline","KKTIX"],"saleDate":"YYYY-MM-DD HH:MM public/general on-sale","saleFirstDate":"YYYY-MM-DD HH:MM earliest presale/priority (must be BEFORE the performance date)","saleDates":[{"date":"YYYY-MM-DD open","time":"HH:MM or null","endDate":"YYYY-MM-DD close of the window, or null","endTime":"HH:MM close time or null","label":"exact label from page"}],"venueRuns":[{"venue":"venue name","location":"city or null","date":"YYYY-MM-DD","endDate":"YYYY-MM-DD"}],"category":"one of: concert|exhibition|theatre|sports|festival|anime|popup|kuji|crane|comedy|film|food|other","artist":"main performer/artist/group/team headlining the event (e.g. Bruno Mars, 五月天) — the act itself, NOT the tour name; null for events without a performer (exhibitions, pop-ups)"}

CRITICAL — performance date vs sale dates:
  • "date" = the day the show/concert/match PHYSICALLY HAPPENS at the venue. NEVER a sale/presale date.
  • Sale dates are weeks or months BEFORE the show. If the page shows e.g. show on Sep 30 and sales starting Mar 20, then date=Sep 30, saleDates start Mar 20.
  • saleFirstDate MUST be earlier than "date". If your saleFirstDate equals "date", you have confused the concert date with a sale date — set saleFirstDate to null instead.
  • On Timable and similar HK ticketing pages, each ticket vendor (Klook, 膠紙座, Cityline, etc.) has its own section showing when THAT VENDOR'S sale opens. "YYYY年MM月DD日 HH:MM 開始" under a vendor name means the SALE opens on that date — NOT when the show happens. Add those as saleDates entries, not as the event date.
  • The vendor of a sale row is the name DIRECTLY attached to that row's date (e.g. "預訂 hopestar 丨 2026年5月15日" → vendor hopestar). A name next to subscriber counts (訂閱人數/訂閱) is the page's ORGANIZER CHANNEL — never use it as a sale-row vendor or ticketPlatforms entry unless it also appears in its own sale row.

CRITICAL — extract ALL sale windows into saleDates (one entry per distinct date/type):
  Common sale types to look for (use the EXACT label shown on the page, Chinese or English):
    • VIP / Exclusive priority  (快達票 VIP 優先訂票, VIP Presale, VIP Priority)
    • Credit card priority       (信用卡優先訂票, Visa/Mastercard Priority)
    • Ticketing-platform priority(快達票優先訂票, HK Ticketing Priority, Cityline Priority)
    • Fan-club / member presale  (官方球迷會會員預訂, Fan Club Presale, Member Sale)
    • General public on-sale     (公開發售, General Sale, Public Sale)
  Each type is a separate saleDates entry with its own date and label.
  Sale windows are often application RANGES "open〜close" (e.g. "FC最速先行：10月13日(火)17:00〜10月18日(日)23:59"): put the open in date/time and the close in endDate/endTime of the SAME entry — never a second entry for the close. Windows with only an open moment get endDate=null.
  Order saleDates chronologically (earliest first). Also set saleFirstDate = saleDates[0].date and saleDate = saleDates[last].date.
  If the page shows a sale date WITHOUT a year (e.g. "6月29日(月) 12:00〜"), infer it: sales open weeks-to-months before the event, never years before. For a Jan 2027 event, a June sale = June 2026.

CRITICAL — venueRuns: when the SAME event tours MULTIPLE venues with DIFFERENT date ranges (exhibition, collab café tour, etc.), list each venue separately. Example: Tokyo venue Mar 14–29, Osaka venue Apr 25–May 10 → two entries. "date"/"endDate" at top level = overall first/last date. Set venueRuns=null for single-venue events or when venues share the same dates.

CRITICAL — multi-night concerts: if multiple performance dates are listed (e.g. "5月16日及17日", "May 16 & 17", "Aug 6–16"), set date=FIRST night and endDate=LAST night.
CRITICAL — endTime: extract from patterns like "7:30 PM – 10:10 PM" (→ 22:10) or JSON-LD endDate.

CRITICAL — category: choose the single best fit from: concert (live music/bands), exhibition (art/gallery/museum), theatre (play/musical/opera/dance), sports (matches/tournaments), festival (cultural fair/parade), anime (anime/manga/IP/character merch), popup (pop-up store/limited retail), kuji (ichiban kuji/一番くじ/one-kuji lottery merchandise raffle), crane (crane game/UFO catcher/arcade prize merchandise/クレーンゲームプライズ), comedy (stand-up), film (screening/premiere), food (food fair/dining event), ticket (ticket sale / presale reminder with no physical performance on that date), other.

CRITICAL — "description" and "category" are REQUIRED, never null: even from sparse or keyword-only page text, COMPOSE the description yourself from whatever facts you extracted (title/venue/date are enough for a sentence), and always pick the closest category — use "other" only as the true last resort.

URL: ${url}
${text}`.trim();

async function callGemini(text: string, url: string, model: string): Promise<Partial<TicketData> & { _tokensUsed: number | null }> {
  const apiKey = process.env.GEMINI_API_KEY!;
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
  const body = JSON.stringify({
    contents: [{ parts: [{ text: EXTRACT_PROMPT(text, url) }] }],
    // temperature 0 → deterministic extraction. 8192 output tokens so events with
    // many sale windows / venue runs don't truncate before the later JSON fields.
    // Thinking models (gemini-3.5/3.1/2.5) burn hidden reasoning tokens out of
    // maxOutputTokens — the old 2048 cap left ~70 tokens of JSON (finishReason
    // MAX_TOKENS) so saleDates/venueRuns were silently lost; thinkingBudget: 0
    // disables that for extraction (Gemma models reject thinkingConfig — skip).
    generationConfig: {
      responseMimeType: "application/json",
      maxOutputTokens: 8192,
      temperature: 0,
      ...(geminiPool.spec(model)?.thinking ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
    },
  });

  let res: Response | null = null;
  // 503 ("high demand") is NOT retried on the same model: the cascade falls
  // through to the next free model, which is faster than waiting.
  for (let attempt = 0; attempt < 1; attempt++) {
    if (attempt > 0) await new Promise(r => setTimeout(r, 2000)); // wait before retry
    // Cap each attempt so a model that accepts the request but stalls can't hang
    // the whole cascade for minutes — fail fast and fall through to the next model.
    res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      signal: AbortSignal.timeout(12_000),
    });
    if (res.ok || res.status !== 503) break; // success or non-retryable error
  }

  if (!res || !res.ok) {
    // Read the error detail so a per-DAY 429 can mark the model exhausted for
    // the rest of the Pacific day (availableCascade() then skips it) — and so
    // failures are diagnosable beyond a bare status code.
    let detail = "";
    try {
      const errBody = await res?.json();
      if (errBody?.error?.message) detail = ` — ${errBody.error.message}`;
    } catch {
      // Non-JSON error body — status code alone will have to do
    }
    if (res?.status === 429 && isDailyQuotaError(detail)) await markModelExhausted(model);
    throw new Error(`Gemini API error: ${res?.status ?? "unknown"}${detail}`);
  }
  await recordModelCall(model); // count toward today's RPD budget
  const data = await res.json();
  const raw: string = data.candidates?.[0]?.content?.parts?.[0]?.text ?? "{}";
  const usage = data.usageMetadata as { promptTokenCount?: number; candidatesTokenCount?: number; totalTokenCount?: number } | undefined;
  const tokensUsed = usage?.totalTokenCount ?? null;
  // Shared lenient parser — handles code fences, preambles, truncation AND a
  // stray trailing "}" after the object (gemini-3.5-flash JSON mode artifact
  // that made the old inline salvage return {} and silently drop the result).
  const parsed = parseJsonLoose(raw);
  return { ...(parsed as Partial<TicketData>), _tokensUsed: tokensUsed };
}

async function callOpenAICompatible(
  text: string,
  url: string,
  endpoint: string,
  token: string,
  model: string,
  extraHeaders: Record<string, string> = {}
): Promise<Partial<TicketData> & { _tokensUsed: number | null }> {
  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      ...extraHeaders,
    },
    body: JSON.stringify({
      model,
      messages: [
        {
          role: "user",
          content: EXTRACT_PROMPT(text, url),
        },
      ],
      // 4096: typical extraction JSON is ~600 tokens, but events with many
      // saleDates/venueRuns overflowed the old 2048 cap and got truncated.
      max_tokens: 4096,
      temperature: 0,
    }),
    // Bound the call so a stalled provider falls through instead of hanging.
    signal: AbortSignal.timeout(30_000),
  });

  if (!res.ok) throw new Error(`AI API error: ${res.status}`);
  const data = await res.json();
  const raw: string = data.choices?.[0]?.message?.content ?? "{}";
  const usage = data.usage as { total_tokens?: number } | undefined;
  const tokensUsed = usage?.total_tokens ?? null;
  const parsed = parseJsonLoose(raw);
  return { ...(parsed as Partial<TicketData>), _tokensUsed: tokensUsed };
}

/**
 * Exchange a GitHub OAuth token (gho_) for a short-lived Copilot API token.
 * The gho_ token alone is NOT accepted by api.githubcopilot.com.
 */
async function getCopilotToken(githubToken: string): Promise<string> {
  const res = await fetch("https://api.github.com/copilot_internal/v2/token", {
    headers: {
      Authorization: `token ${githubToken}`,
      "User-Agent": "GitHubCopilotChat/0.22.4",
      Accept: "application/json",
    },
    signal: AbortSignal.timeout(8_000),
  });
  if (!res.ok) throw new Error(`Copilot token exchange failed: ${res.status}`);
  const data = await res.json();
  if (!data.token) throw new Error("No token in Copilot token response");
  return data.token as string;
}

async function callCopilot(text: string, url: string, githubToken: string): Promise<Partial<TicketData> & { _tokensUsed: number | null }> {
  const copilotToken = await getCopilotToken(githubToken);
  return callOpenAICompatible(
    text,
    url,
    "https://api.githubcopilot.com/chat/completions",
    copilotToken,
    "gpt-4o",
    {
      "Copilot-Integration-Id": "vscode-chat",
      "Editor-Version": "vscode/1.95.0",
      "Editor-Plugin-Version": "copilot-chat/0.22.4",
    }
  );
}

/**
 * Heuristic: is this string a keyword/tag dump rather than a real description?
 * Sites like Timable put a comma-separated tag list in og:description
 * ("演唱會, fans, 現場, 韓國, live, …") — useless as a calendar description.
 */
function isKeywordSoup(s: string | null): boolean {
  const text = (s ?? "").trim();
  if (!text) return true;
  // A real sentence usually ends with terminal punctuation; tag lists don't.
  const parts = text.split(/[,，、]/).map((p) => p.trim()).filter(Boolean);
  if (parts.length < 5) return false;
  const shortTokens = parts.filter((p) => p.split(/\s+/).length <= 3).length;
  return shortTokens / parts.length >= 0.7; // mostly short comma-separated tokens
}

/**
 * Generate a clean one-sentence description from the structured facts we already
 * trust (title/date/venue/category). Used when extraction yields no usable
 * description — the AI's best job here is composing readable content, not
 * pulling it out of keyword-soup body text. Small, gated call (cheap lite model).
 */
async function generateDescription(
  t: TicketData,
  apiKey: string | undefined,
  deadline: number,
): Promise<string | null> {
  const facts = [
    `Title: ${t.title}`,
    t.date ? `Date: ${t.date}${t.time ? ` ${t.time}` : ""}` : null,
    t.venue ? `Venue: ${t.venue}` : null,
    t.location ? `Location: ${t.location}` : null,
    t.category ? `Category: ${t.category}` : null,
  ].filter(Boolean).join("\n");

  const prompt = `Write ONE natural, concise calendar description (max 25 words) for this event, in the SAME language as the title. Say what it is and where/when. Output ONLY the sentence — no keywords, tags, hashtags, quotes, or labels.\n\n${facts}`;
  const tidy = (raw: string) => raw.trim().replace(/^["'\s]+|["'\s]+$/g, "").replace(/\s+/g, " ");

  // OpenCode first. 1024 tokens (not Gemini's 120): reasoning models emit
  // <think>…</think> in-band before the sentence and would truncate on a tiny cap.
  const oc = await openCodeChat({
    prompt,
    maxTokens: 1024,
    temperature: 0.4,
    timeoutMs: 10_000,
    deadline: Math.min(Date.now() + 15_000, deadline),
    feature: "describe",
  });
  if (oc && tidy(oc.text)) return tidy(oc.text);
  if (!apiKey) return null;

  // Lightweight task → use the pool's lite models with remaining daily quota.
  for (const model of await availableLite()) {
    const remaining = deadline - Date.now();
    if (remaining < MIN_GEMINI_ATTEMPT_MS) break; // request budget spent — keep the fallback
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            // A little warmth for natural phrasing; 120 tokens is plenty for a sentence.
            generationConfig: { maxOutputTokens: 120, temperature: 0.4 },
          }),
          signal: AbortSignal.timeout(Math.min(12_000, remaining)),
        },
      );
      if (!res.ok) {
        // Per-DAY 429 → mark the model spent so later calls skip it today.
        if (res.status === 429) {
          const detail = await res.text().catch(() => "");
          if (isDailyQuotaError(detail)) await markModelExhausted(model);
        }
        continue; // 429/400 → try next lite model
      }
      await recordModelCall(model); // count toward today's RPD budget
      const data = await res.json();
      const raw: string = data.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
      const clean = tidy(raw);
      if (clean) return clean;
    } catch {
      // network/timeout — fall through to the next model, then give up
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Text-based date/time fallback — for sites with poor OG/Schema markup
// ---------------------------------------------------------------------------
function extractDateFromText(text: string): { date: string | null; endDate: string | null; time: string | null } {
  // Japanese date range first: 2026年7月17日〜9月6日 → start + end
  const jpRange = parseJpDateRange(text);
  if (jpRange) {
    // Try to find a time nearby
    const timeMatch = text.match(/(\d{1,2})[:：](\d{2})\s*(?:PM|AM|pm|am|下午|晚上)?/);
    let time: string | null = null;
    if (timeMatch) {
      let h = Number(timeMatch[1]);
      const min = timeMatch[2];
      if (/PM|pm|下午|晚上/.test(text.slice(text.indexOf(timeMatch[0]) - 10, text.indexOf(timeMatch[0]) + 20)) && h < 12) h += 12;
      time = `${String(h).padStart(2, "0")}:${min}`;
    }
    return { date: jpRange.date, endDate: jpRange.endDate, time };
  }

  // Chinese/Japanese single date: 2026年5月9日
  const cnDate = text.match(/(\d{4})年(\d{1,2})月(\d{1,2})日/);
  if (cnDate) {
    const [, y, m, d] = cnDate;
    const date = `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
    // Try to find time near the date match
    const timeMatch = text.match(/(\d{1,2})[:：](\d{2})\s*(?:PM|AM|pm|am|下午|晚上)?/);
    let time: string | null = null;
    if (timeMatch) {
      let h = Number(timeMatch[1]);
      const min = timeMatch[2];
      // If PM or 下午/晚上 mentioned near the match, adjust
      if (/PM|pm|下午|晚上/.test(text.slice(text.indexOf(timeMatch[0]) - 10, text.indexOf(timeMatch[0]) + 20)) && h < 12) h += 12;
      time = `${String(h).padStart(2, "0")}:${min}`;
    }
    return { date, endDate: null, time };
  }

  // ISO / Western: May 9, 2026 / 9 May 2026 / 2026-05-09
  const westernDate = text.match(/(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+(\d{1,2}),?\s+(202\d)/i);
  if (westernDate) {
    const [full, day, year] = westernDate;
    const monthStr = full.replace(/\s.*/, "").toLowerCase().slice(0, 3);
    const monthMap: Record<string,string> = {jan:"01",feb:"02",mar:"03",apr:"04",may:"05",jun:"06",jul:"07",aug:"08",sep:"09",oct:"10",nov:"11",dec:"12"};
    const month = monthMap[monthStr] ?? "01";
    return { date: `${year}-${month}-${day.padStart(2, "0")}`, endDate: null, time: null };
  }

  const isoDate = text.match(/(202\d)-(\d{2})-(\d{2})/);
  if (isoDate) return { date: isoDate[0], endDate: null, time: null };

  return { date: null, endDate: null, time: null };
}

/**
 * Extract EventSlots from Chinese date-range patterns in page text.
 * Always runs — used as primary slot source when JSON-LD has no concert blocks,
 * and as a supplement to enrich endTimes when JSON-LD only covers one time group
 * (e.g. only the matinee 14:30–17:10 block has location, but the page text also
 * shows an evening 19:30–22:10 row for the same date range).
 *
 * Multiple time rows for the same date range are merged into one slot:
 *   time    = earliest start (14:30)
 *   endTime = latest end    (22:10)
 *
 * Handles two Timable formats:
 *   Cross-month : "2026年7月31至8月1日 7:30 PM – 10:10 PM"
 *   Same-month  : "2026年8月4至5日 7:30 PM – 10:10 PM"
 *
 * @param text         Plain text extracted from the page HTML.
 * @param excludeDates YYYY-MM-DD strings of known sale-window dates to exclude.
 */
function extractTextSlots(text: string, excludeDates: string[]): EventSlot[] {
  const excludeSet = new Set(excludeDates);
  // Key: "startDate_endDate" — merge rows with the same date range
  const rawMap = new Map<string, { date: string; endDate: string | null; time: string; endTime: string | null }>();

  const to24h = (h: number, period: string) => {
    if (period.toLowerCase() === "pm" && h < 12) return h + 12;
    if (period.toLowerCase() === "am" && h === 12) return 0;
    return h;
  };
  const pad2 = (n: number) => String(n).padStart(2, "0");

  const upsert = (startDate: string, rawEnd: string | null, time: string, endTime: string | null) => {
    const endDate = rawEnd && rawEnd > startDate ? rawEnd : null;
    const key = `${startDate}_${endDate ?? ""}`;
    const existing = rawMap.get(key);
    if (!existing) {
      rawMap.set(key, { date: startDate, endDate, time, endTime });
    } else {
      // Merge: keep earliest start time and latest end time
      if (time < existing.time) existing.time = time;
      if (endTime && (!existing.endTime || endTime > existing.endTime)) existing.endTime = endTime;
    }
  };

  // 1. Cross-month range: "2026年7月31至8月1日 7:30 PM" (optionally "– 10:10 PM")
  const crossRe = /(\d{4})年(\d{1,2})月(\d{1,2})至(\d{1,2})月(\d{1,2})日[^0-9\n]{0,15}(\d{1,2}):(\d{2})\s*(AM|PM)(?:\s*[–—\-]\s*(\d{1,2}):(\d{2})\s*(AM|PM))?/gi;
  for (const m of text.matchAll(crossRe)) {
    const [, y, m1, d1, m2, d2, h, min, period, endH, endMin, endPeriod] = m;
    const startDate = `${y}-${pad2(+m1!)}-${pad2(+d1!)}`;
    const endDate   = `${y}-${pad2(+m2!)}-${pad2(+d2!)}`;
    const time = `${pad2(to24h(+h!, period!))}:${min}`;
    const endTime = endH && endMin && endPeriod ? `${pad2(to24h(+endH!, endPeriod!))}:${endMin}` : null;
    upsert(startDate, endDate, time, endTime);
  }

  // 2. Same-month range: "2026年8月4至5日 7:30 PM" (optionally "– 10:10 PM")
  const sameRe = /(\d{4})年(\d{1,2})月(\d{1,2})至(\d{1,2})日[^0-9\n]{0,15}(\d{1,2}):(\d{2})\s*(AM|PM)(?:\s*[–—\-]\s*(\d{1,2}):(\d{2})\s*(AM|PM))?/gi;
  for (const m of text.matchAll(sameRe)) {
    const [, y, mo, d1, d2, h, min, period, endH, endMin, endPeriod] = m;
    const startDate = `${y}-${pad2(+mo!)}-${pad2(+d1!)}`;
    const endDate   = `${y}-${pad2(+mo!)}-${pad2(+d2!)}`;
    const time = `${pad2(to24h(+h!, period!))}:${min}`;
    const endTime = endH && endMin && endPeriod ? `${pad2(to24h(+endH!, endPeriod!))}:${endMin}` : null;
    upsert(startDate, endDate, time, endTime);
  }

  // Filter out known sale-window dates and sort chronologically.
  // Return even a single slot — the date-range pattern ("至") is specific to
  // concert/exhibition runs and is reliable enough to set meta.dateConfident=true,
  // which overrides a potentially-wrong AI date (e.g. Timable platform sale dates).
  const slots = Array.from(rawMap.values())
    .filter((s) => !excludeSet.has(s.date))
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((s) => ({
      date: s.date,
      endDate: s.endDate,
      time: s.time,
      endTime: s.endTime,
      label: buildSlotLabel(s.date, s.endDate, s.time, s.endTime),
    }));

  return slots;
}

// ---------------------------------------------------------------------------
// Route handler
// ---------------------------------------------------------------------------
// Vercel Hobby allows up to 60s (the cron route already uses it). Without this
// the default can cut the request off mid-cascade → "took too long" in the UI.
export const maxDuration = 60;

// Wall-clock budget for the whole AI provider cascade; leaves headroom inside
// maxDuration for fetching the page and saving results.
const AI_CASCADE_BUDGET_MS = 40_000;
// Hard cap for ANY AI work in one request (extraction + description + similarity),
// measured from the start of the handler — keeps the response inside maxDuration.
const REQUEST_AI_BUDGET_MS = 52_000;
// Skip the optional description/similarity AI calls when less than this is left.
const MIN_OPTIONAL_AI_MS = 4_000;
// Don't start a Gemini fallback attempt with less than this before the deadline.
const MIN_GEMINI_ATTEMPT_MS = 1_500;

export async function POST(req: NextRequest) {
  // Absolute deadline for every AI call in this request (see REQUEST_AI_BUDGET_MS).
  const aiDeadline = Date.now() + REQUEST_AI_BUDGET_MS;
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: { url?: string; method?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const { url, method: extractMethod } = body;
  // "og-meta" forces OG/Schema only; anything else (including "auto") uses AI when available
  const forceOgMeta = extractMethod === "og-meta";
  if (!url || typeof url !== "string") {
    return NextResponse.json({ error: "url is required" }, { status: 400 });
  }

  // Basic URL validation
  try {
    const parsedUrl = new URL(url);
    if (!["http:", "https:"].includes(parsedUrl.protocol)) throw new Error();
  } catch {
    return NextResponse.json({ error: "Invalid URL" }, { status: 400 });
  }

  // Block private network requests (SSRF protection) — see src/lib/safe-fetch.ts.
  try {
    await assertPublicUrl(url);
  } catch {
    return NextResponse.json({ error: "Private URLs are not allowed" }, { status: 400 });
  }

  // Fetch the page server-side
  let html: string;
  try {
    const fetchRes = await safeFetch(url, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (compatible; EventCalendarBot/1.0; +https://github.com/event-calendar)",
        Accept: "text/html,application/xhtml+xml",
      },
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    });
    if (!fetchRes.ok) {
      return NextResponse.json(
        { error: `Could not fetch URL (HTTP ${fetchRes.status})` },
        { status: 422 }
      );
    }
    html = await fetchRes.text();
  } catch (err) {
    if (err instanceof UnsafeUrlError) {
      return NextResponse.json({ error: "Private URLs are not allowed" }, { status: 400 });
    }
    const msg = err instanceof Error ? err.message : "Fetch failed";
    return NextResponse.json({ error: `Could not fetch URL: ${msg}` }, { status: 422 });
  }

  // Extract meta fallback (always run — used if AI not available / as supplement)
  const meta = extractMeta(html, url);

  // HTML-based venue run extraction (non-AI, reliable for 【city】 bracket pattern)
  const htmlVenueRuns = extractVenueRunsFromHtml(html);

  // Determine which AI to use
  const geminiKey = process.env.GEMINI_API_KEY;
  const githubToken = process.env.GITHUB_TOKEN;
  const groqKey = process.env.GROQ_API_KEY;

  let aiResult: Partial<TicketData> = {};
  let aiUsed = forceOgMeta ? "og-meta (manual)" : "og-meta";

  const pageText = extractTextFromHtml(html);
  const uid = session.user.id;

  // Text-based slot extraction — always runs:
  //   a) Primary: when JSON-LD had no concert blocks, use text as the slot source
  //   b) Supplement: when JSON-LD has slots (e.g. only the 14:30 matinee block), enrich
  //      each slot's endTime using the later 19:30–22:10 evening row from page text
  {
    const saleDateStrs = (meta.saleDates ?? []).map((d) => d.date);
    const textSlots = extractTextSlots(pageText, saleDateStrs);
    if (textSlots.length > 0) {
      if (!meta.dateConfident && meta.slots.length === 0) {
        // Full fallback: use text slots as the primary source
        meta.dateConfident = true;
        meta.date = textSlots[0]!.date;
        meta.time = textSlots[0]!.time;
        meta.endDate = textSlots[0]!.endDate;
        meta.slots = textSlots;
      } else if (meta.slots.length > 0) {
        // Supplement: enrich existing slots with endTimes where text extraction provides a later time
        const textByKey = new Map(textSlots.map((s) => [`${s.date}_${s.endDate ?? ""}`, s]));
        meta.slots = meta.slots.map((s) => {
          const match = textByKey.get(`${s.date}_${s.endDate ?? ""}`);
          const betterEndTime =
            match?.endTime && (!s.endTime || match.endTime > s.endTime) ? match.endTime : null;
          const endTime = betterEndTime ?? s.endTime;
          // Re-build label whenever endTime changed or was previously omitted
          if (endTime !== s.endTime || (endTime && !s.label.includes("–" + endTime))) {
            return { ...s, endTime, label: buildSlotLabel(s.date, s.endDate, s.time, endTime) };
          }
          return s;
        });
      }
    } else if (meta.slots.length > 0) {
      // No text slots — still re-build labels to include any endTime already in the slot
      meta.slots = meta.slots.map((s) =>
        s.endTime ? { ...s, label: buildSlotLabel(s.date, s.endDate, s.time, s.endTime) } : s
      );
    }
  }

  // Only check quota if at least one AI provider is configured AND user didn't request OG-meta only.
  // Falls back to OG-meta if the user has hit their limit or no AI key exists.
  const openCodeOn = hasOpenCode();
  const hasAiProvider = !forceOgMeta && !!(openCodeOn || geminiKey || githubToken || groqKey);
  const withinLimit = hasAiProvider ? await checkRemainingAiLimit(uid) : false;
  // NOTE: remaining is read AFTER the AI call (below) so it reflects the post-increment value

  let aiError: string | null = null;
  let aiTokensUsed: number | null = null;

  // Reuse a previous AI extraction when this exact page content was already
  // extracted (Sync re-scrapes ticket pages on every check; unchanged page →
  // identical prompt at temperature 0 → identical result). A cache hit costs
  // ZERO Gemini requests — the free tier's binding limit is requests/day —
  // and doesn't consume the user's daily app quota either. Any page-content
  // change or EXTRACT_PROMPT_VERSION bump produces a new hash → fresh AI call.
  const cacheKey = scrapeCacheKey(EXTRACT_PROMPT_VERSION, url, pageText);
  let cacheHit = false;
  if (hasAiProvider) {
    const cached = await getScrapeCache(cacheKey);
    if (cached) {
      aiResult = cached.result as Partial<TicketData>;
      aiUsed = `cache (${cached.provider})`;
      cacheHit = true;
      console.log(`[tickets/scrape] AI extraction served from cache (${cached.provider}) — no AI call`);
    }
  }

  // ---------------------------------------------------------------------------
  // AI cascade: OpenCode models → multiple Gemini models → Groq → Copilot
  // Each model is tried in order; on 429 (quota) we fall through to next.
  // ---------------------------------------------------------------------------
  if (cacheHit) {
    // Served from cache — skip the cascade entirely.
  } else if (hasAiProvider && !withinLimit) {
    console.warn(`[tickets/scrape] User ${uid} hit daily AI limit (${AI_DAILY_LIMIT}/day) — using OG-meta fallback`);
    aiError = `Daily AI limit reached (${AI_DAILY_LIMIT}/day)`;
  } else if (hasAiProvider && withinLimit) {
    // Try each provider in order; skip to next on 429
    const providers: Array<() => Promise<{ result: Partial<TicketData>; name: string }>> = [];
    // Started before the providers run so OpenCode's internal model cascade
    // shares the same AI_CASCADE_BUDGET_MS as the between-provider check below.
    const cascadeStart = Date.now();

    // OpenCode first: its own model cascade is capped at 12 s per model and
    // stops ~12 s before the shared budget ends, so a Gemini attempt still fits.
    if (openCodeOn) {
      providers.push(async () => {
        const r = await openCodeChat({
          prompt: EXTRACT_PROMPT(pageText, url),
          json: true,
          maxTokens: 8192,
          temperature: 0,
          timeoutMs: 12_000,
          deadline: Math.min(cascadeStart + AI_CASCADE_BUDGET_MS - 12_000, aiDeadline),
          feature: "scrape",
        });
        if (!r) throw new Error("OpenCode: every model failed");
        const parsed = parseJsonLoose(r.text) as Partial<TicketData>;
        return { result: { ...parsed, _tokensUsed: r.tokens } as Partial<TicketData>, name: r.provider };
      });
    }

    // Gemini models sourced from the shared pool (see src/lib/ai/models.ts),
    // ordered by remaining free-tier DAILY quota: models with headroom first,
    // exhausted ones skipped — no doomed 429 burned at the head of the cascade.
    if (geminiKey) {
      for (const model of await availableCascade()) {
        const m = model; // capture for closure
        providers.push(async () => ({
          result: await callGemini(pageText, url, m),
          name: m,
        }));
      }
    }
    if (groqKey) {
      // llama-3.3-70b-versatile: current Groq production model with a 128k
      // context. The old llama3-8b-8192 is decommissioned AND its 8k total
      // context couldn't even fit a CJK-heavy 8000-char page (~10k tokens).
      providers.push(async () => ({
        result: await callOpenAICompatible(
          pageText, url,
          "https://api.groq.com/openai/v1/chat/completions",
          groqKey,
          "llama-3.3-70b-versatile"
        ),
        name: "groq-llama-3.3-70b",
      }));
    }
    if (githubToken) {
      providers.push(async () => ({
        // gho_/ghu_ tokens must be exchanged for a short-lived Copilot token first
        result: await callCopilot(pageText, url, githubToken),
        name: "github-copilot",
      }));
    }

    for (const provider of providers) {
      if (Date.now() - cascadeStart > AI_CASCADE_BUDGET_MS) {
        console.warn("[tickets/scrape] AI cascade budget exhausted — stopping");
        aiError = aiError ?? "AI temporarily unavailable — trying next provider";
        break;
      }
      let currentProviderName = "unknown";
      try {
        const { result, name } = await provider();
        currentProviderName = name;
        aiResult = result;
        aiUsed = name;
        aiError = null;
        aiTokensUsed = (result as Record<string, unknown>)._tokensUsed as number | null ?? null;
        if (aiTokensUsed) console.log(`[tickets/scrape] ${name} tokens used: ${aiTokensUsed}`);
        console.log(`[tickets/scrape][ai-result] ${name}:`, JSON.stringify(aiResult, null, 2));
        await incrementAiLimit(uid);
        // Cache the extraction for future scrapes of the same page content —
        // but only a substantive one; freezing an empty parse for 30 days
        // would silently lock in a bad result.
        if (result.title || result.date) {
          const { _tokensUsed, ...cacheable } = result as Record<string, unknown>;
          void _tokensUsed;
          await saveScrapeCache(cacheKey, url, cacheable, name);
        }
        break; // success — stop trying
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        const lower = msg.toLowerCase();
        // Transient errors: HTTP 400 (bad request / model not available),
        // 429/503 (quota/unavailable), 404 (model not found), any network-level
        // failure (socket closed, connection refused, fetch failed), and a
        // request timeout / abort — AbortSignal.timeout throws a TimeoutError
        // ("The operation was aborted due to timeout"), which must fall through
        // to the next model/provider, NOT bail the whole cascade to OG-meta.
        const isTransient =
          msg.includes("400") ||
          msg.includes("429") ||
          msg.includes("503") ||
          msg.includes("404") ||
          lower.includes("fetch failed") ||
          lower.includes("socket") ||
          lower.includes("econnrefused") ||
          lower.includes("etimedout") ||
          lower.includes("timeout") ||
          lower.includes("abort") ||
          lower.includes("network") ||
          // openCodeChat already cascaded its own models — fall through to Gemini.
          lower.includes("opencode");
        if (isTransient) {
          const reason = msg.includes("400") ? "bad request / model unavailable (400)"
            : msg.includes("429") ? "quota exceeded (429)"
            : msg.includes("404") ? "not found (404)"
            : msg.includes("503") ? "unavailable (503)"
            : (lower.includes("timeout") || lower.includes("abort")) ? "request timed out"
            : lower.includes("opencode") ? "every OpenCode model failed"
            : "network error";
          console.warn(`[tickets/scrape] ${reason} for ${currentProviderName} — trying next provider`);
          aiError = "AI temporarily unavailable — trying next provider";
          // continue to next provider
        } else {
          console.error(`[tickets/scrape] AI provider failed (${currentProviderName}):`, e);
          aiError = msg;
          break; // non-transient error — stop chain
        }
      }
    }
  }

  // Text-based date fallback — kicks in when OG/Schema AND AI both miss the date
  const textDate = extractDateFromText(pageText);

  // Merge: AI > OG/Schema > text extraction
  const ticket: TicketData = {
    title: aiResult.title ?? meta.title ?? "Untitled Event",
    // Prefer meta.date when it came from a JSON-LD concert block (has location) — those are
    // structurally reliable and can't be confused with sale-window dates the way AI can be.
    date: (meta.dateConfident ? meta.date : null) ?? aiResult.date ?? meta.date ?? textDate.date,
    time: aiResult.time ?? meta.time ?? textDate.time,
    venue: aiResult.venue ?? meta.venue,
    location: aiResult.location ?? meta.location,
    description: aiResult.description ?? meta.description,
    imageUrl: meta.imageUrl,  // always use OG image
    sourceUrl: url,
    aiUsed,
    ticketPrices: (aiResult as Partial<TicketData>).ticketPrices ?? null,
    // Prefer meta.ticketPlatforms (structurally extracted from JSON-LD / HTML) as the reliable source;
    // AI extraction is used as a supplement when meta found nothing.
    ticketPlatforms: (() => {
      const ai = (aiResult as Partial<TicketData>).ticketPlatforms;
      const mt = meta.ticketPlatforms;
      // Structured per-vendor data (Remix ticketing[]) lists every real seller —
      // AI "extras" at that point are misreads (e.g. the page's organizer channel).
      if (meta.saleDatesComplete && mt?.length) return normalizeTicketPlatforms(mt);
      // Merge, then normalise: window labels ("購票通 Cityline", "XX Presale") collapse
      // to their platform name and duplicates (case-insensitive) drop out.
      if (mt?.length && ai?.length) return normalizeTicketPlatforms([...mt, ...ai]);
      return normalizeTicketPlatforms(mt ?? ai ?? null);
    })(),
    endDate: (aiResult as Partial<TicketData>).endDate ?? meta.endDate ?? textDate.endDate ?? null,
    endTime: (aiResult as Partial<TicketData>).endTime ?? meta.endTime ?? null,
    saleDate: meta.saleDatesComplete
      ? meta.saleDate
      : (aiResult as Partial<TicketData>).saleDate ?? meta.saleDate ?? null,
    saleFirstDate: meta.saleDatesComplete
      ? meta.saleFirstDate
      : (aiResult as Partial<TicketData>).saleFirstDate ?? meta.saleFirstDate ?? null,
    // Merge AI + meta saleDates: meta has structurally extracted all windows (with descriptive labels);
    // AI may catch extra windows meta missed. Union by date, meta label wins on conflict.
    // When meta is COMPLETE (per-vendor Remix ticketing[]), same-date AI windows are
    // duplicates or mislabels; different-date AI windows can still add e.g. a
    // fan-club presale only mentioned in the description text.
    saleDates: (() => {
      const ai = (aiResult as Partial<TicketData>).saleDates;
      const mt = meta.saleDates;
      if (mt?.length && ai?.length) {
        const merged = [...mt];
        for (const d of ai) {
          if (!merged.some(m => m.date === d.date)) merged.push(d);
        }
        return merged.sort((a, b) => a.date.localeCompare(b.date));
      }
      return ai?.length ? ai : mt ?? null;
    })(),
    // sourceTimezone comes only from meta (JSON-LD / URL domain) — AI doesn't return it
    sourceTimezone: meta.sourceTimezone,
    slots: meta.slots,
    // category: AI-detected from main prompt; fall back to the shared classify logic if missing
    category: (aiResult as Partial<TicketData>).category ?? null,
    // country: domain/TLD detection first; AI-extracted country used as fallback
    country: detectCountry(url) ?? ((aiResult as Partial<TicketData> & { country?: string | null }).country ?? null),
    // venueRuns: populated below after validation
    venueRuns: null,
    // artist: AI-extracted main performer/group; only from the AI (no meta source)
    artist: (() => {
      const a = (aiResult as Partial<TicketData>).artist;
      return typeof a === "string" && a.trim() ? a.trim() : null;
    })(),
  };

  // --- Venue runs: multi-venue tour detection ---
  // Priority: HTML-extracted (reliable, regex-based) > AI-extracted (may miss or hallucinate)
  // Append tour schedule note to description so each separate event has the full context.
  type RawVenueRun = { venue?: string; location?: string | null; date?: string; endDate?: string };
  const aiVenueRuns = ((aiResult as Partial<TicketData> & { venueRuns?: RawVenueRun[] | null }).venueRuns ?? null);

  // Use HTML-extracted runs if available; otherwise validate and use AI-extracted runs
  let resolvedRuns: VenueRun[] | null = htmlVenueRuns;
  if (!resolvedRuns && Array.isArray(aiVenueRuns) && aiVenueRuns.length >= 2) {
    const valid: VenueRun[] = aiVenueRuns
      .filter((r) =>
        !!(r.venue && r.date && r.endDate && /^\d{4}-\d{2}-\d{2}$/.test(r.date) && /^\d{4}-\d{2}-\d{2}$/.test(r.endDate)))
      .map(r => ({
        venue: r.venue,
        location: r.location ?? null,
        date: r.date,
        endDate: r.endDate,
        label: buildVenueRunLabel(r.venue, r.date, r.endDate),
      }));
    // Only keep if we have 2+ runs with genuinely different start dates
    const uniqueStarts = new Set(valid.map(r => r.date));
    if (valid.length >= 2 && uniqueStarts.size >= 2) {
      resolvedRuns = valid.sort((a, b) => a.date.localeCompare(b.date));
    }
  }

  if (resolvedRuns) {
    ticket.venueRuns = resolvedRuns;
    // Append a tour schedule summary to the description so every created event has the full context
    const scheduleLines = resolvedRuns.map(r => `  【${r.venue}】${r.date}〜${r.endDate}`).join("\n");
    const scheduleNote = `📍 Tour Schedule:\n${scheduleLines}`;
    ticket.description = ticket.description
      ? `${ticket.description}\n\n${scheduleNote}`
      : scheduleNote;
  }

  // Post-build sanitization: remove any sale-window dates that equal the concert date.
  // The AI occasionally outputs the performance date as saleFirstDate — this is always wrong.
  if (ticket.date) {
    const perfDate = ticket.date;
    if (ticket.saleFirstDate === perfDate) ticket.saleFirstDate = null;
    if (ticket.saleDate === perfDate) ticket.saleDate = null;
    if (ticket.saleDates?.length) {
      ticket.saleDates = ticket.saleDates.filter((w) => w.date !== perfDate);
      if (ticket.saleDates.length === 0) ticket.saleDates = null;
    }
  }

  // Rescue: when text-slot extraction overrode the AI's event date (meta.dateConfident),
  // the AI's date field may actually be the ticket sale-open date that it mistook for the
  // event date (e.g. Timable HK showing "Klook 2026-05-21 開始" before the concert listing).
  // If aiResult.date is earlier than the confirmed concert date and not already recorded as
  // a sale window, add it back so the sale information isn't silently discarded.
  if (meta.dateConfident && aiResult.date && ticket.date && (aiResult.date as string) < ticket.date) {
    const rescuedDate = aiResult.date as string;
    const alreadyHasDate = ticket.saleDates?.some((w) => w.date === rescuedDate);
    if (!alreadyHasDate) {
      // Label: prefer the first detected platform name (e.g. "Klook"), else generic
      const fallbackLabel = ticket.ticketPlatforms?.[0] ?? "Sale Opens";
      // Do not carry over aiResult.time — it likely reflects the concert time, not the sale time
      const rescued: SaleWindow = { date: rescuedDate, time: null, label: fallbackLabel };
      const merged = ticket.saleDates ? [...ticket.saleDates, rescued] : [rescued];
      merged.sort((a, b) => a.date.localeCompare(b.date));
      ticket.saleDates = merged;
      // Update saleFirstDate / saleDate only if not already set
      ticket.saleFirstDate ??= merged[0]!.date;
      ticket.saleDate ??= merged[merged.length - 1]!.date;
    }
  }

  // Repair AI-guessed years on all sale dates (and drop garbage ones) BEFORE
  // merging, so open/close pairing sorts on the corrected dates.
  {
    const nowD = new Date();
    if (ticket.saleDates?.length) {
      const repaired: SaleWindow[] = [];
      for (const w of ticket.saleDates) {
        const fixed = repairSaleDateYear(w.date, ticket.date, nowD);
        if (fixed === null) continue; // garbage date — drop the window
        const fixedEnd = w.endDate ? repairSaleDateYear(w.endDate, ticket.date, nowD) : null;
        repaired.push({ ...w, date: fixed, endDate: fixedEnd });
      }
      ticket.saleDates = repaired.length ? repaired : null;
    }
    if (ticket.saleDate) ticket.saleDate = repairSaleDateYear(ticket.saleDate, ticket.date, nowD);
    if (ticket.saleFirstDate) ticket.saleFirstDate = repairSaleDateYear(ticket.saleFirstDate, ticket.date, nowD);
  }

  // Collapse open/close rows that share one label into a single ranged window
  // (must run AFTER the sanitize/rescue steps so nothing re-splits them).
  if (ticket.saleDates?.length) {
    ticket.saleDates = mergeSameLabelSaleWindows(ticket.saleDates);
  }

  // Debug: log the fully merged ticket before returning
  console.log(`[tickets/scrape][final-ticket] url=${url}`, JSON.stringify({
    date: ticket.date, time: ticket.time, endDate: ticket.endDate, endTime: ticket.endTime,
    venue: ticket.venue, saleDate: ticket.saleDate, saleFirstDate: ticket.saleFirstDate,
    saleDates: ticket.saleDates, ticketPlatforms: ticket.ticketPlatforms,
    meta_saleDates: (ticket as unknown as Record<string,unknown>)._metaSaleDates,
  }, null, 2));

  // If the main AI prompt didn't return a category, run the shared classify logic
  // (same prompt and model cascade used by the Classify Category tab).
  if (!ticket.category) {
    ticket.category = await classifySingleEvent(ticket.title, ticket.venue ?? ticket.location, ticket.description);
    // Remember the classification in the scrape cache so re-scrapes of this
    // page content don't re-spend a request on the classify fallback.
    if (ticket.category) await patchScrapeCache(cacheKey, { category: ticket.category });
  }

  // Make good use of AI for the content: when the page only yielded a keyword/tag
  // dump (e.g. Timable's og:description) or no description at all, have the AI
  // compose a real one-sentence description from the facts we already trust.
  // Gated — only when AI is allowed and the description is genuinely unusable.
  // Skipped (keeping the page/meta description) when the request's AI budget is nearly spent.
  if (
    (geminiKey || openCodeOn) &&
    !forceOgMeta &&
    isKeywordSoup(ticket.description) &&
    aiDeadline - Date.now() >= MIN_OPTIONAL_AI_MS
  ) {
    const generated = await generateDescription(ticket, geminiKey, aiDeadline);
    if (generated) {
      ticket.description = generated;
      console.log(`[tickets/scrape] generated description via AI (was keyword-soup/empty)`);
      // Same: cache the composed description alongside the extraction.
      await patchScrapeCache(cacheKey, { description: generated });
    }
  }

  if (!ticket.title || ticket.title === "Untitled Event") {
    return NextResponse.json(
      { error: "Could not extract event information from this URL. Try a different page or ensure the URL is publicly accessible." },
      { status: 422 }
    );
  }

  // Read remaining AFTER potential increment so badge reflects actual post-scan value
  const remaining = await remainingAiCalls(uid);

  // ---------------------------------------------------------------------------
  // Duplicate detection: find existing events within ±12 h with similar title
  // ---------------------------------------------------------------------------
  type DuplicateCandidate = { id: string; title: string; startTime: string; location: string | null; similarityScore: number };
  let duplicateCandidates: DuplicateCandidate[] = [];
  if (ticket.date) {
    try {
      // ±12h UTC window — enough to cover HKT offset (UTC+8) without spanning too many events
      const midpoint = new Date(`${ticket.date}T12:00:00Z`);
      const windowStart = new Date(midpoint.getTime() - 12 * 3600 * 1000);
      const windowEnd   = new Date(midpoint.getTime() + 12 * 3600 * 1000);

      const [ownedCals, memberships] = await Promise.all([
        prisma.calendar.findMany({ where: { userId: uid }, select: { id: true } }),
        prisma.calendarMember.findMany({ where: { userId: uid }, select: { calendarId: true } }),
      ]);
      const calIds = [
        ...ownedCals.map((c) => c.id),
        ...memberships.map((m) => m.calendarId),
      ];

      const eventsOnDay = await prisma.event.findMany({
        where: { calendarId: { in: calIds }, startTime: { gte: windowStart, lte: windowEnd } },
        select: { id: true, title: true, startTime: true, location: true },
      });

      if (eventsOnDay.length > 0) {
        // Try AI similarity scoring (batch all candidates in one call, cheap prompt)
        let aiScores: Record<string, number> | null = null;
        // Skipped (exact-title fallback below) when the request's AI budget is nearly spent.
        if ((geminiKey || openCodeOn) && aiDeadline - Date.now() >= MIN_OPTIONAL_AI_MS) {
          try {
            const candidateTitles = eventsOnDay.map((e, i) => `${i}: ${e.title}`).join("\n");
            const similarityPrompt = `Given the scraped event title and a list of existing calendar event titles, return a JSON object mapping each index (as a string key) to a similarity score between 0.0 and 1.0.
Score 1.0 = definitely the same event (even if wording differs, e.g. different language or extra venue info).
Score 0.0 = completely unrelated event.

Scraped title: "${ticket.title}"

Candidates:
${candidateTitles}

Return ONLY a JSON object like {"0":0.95,"1":0.1,...}`;

            // OpenCode first (1024 tokens: room for in-band <think> before the JSON).
            const oc = await openCodeChat({
              prompt: similarityPrompt,
              json: true,
              maxTokens: 1024,
              temperature: 0,
              timeoutMs: 8_000,
              deadline: Math.min(Date.now() + 10_000, aiDeadline),
              feature: "duplicates",
            });
            if (oc) {
              const scores = parseJsonLoose(oc.text);
              if (Object.keys(scores).length > 0) aiScores = scores as Record<string, number>;
            }

            // Gemini fallback — only when OpenCode produced no scores.
            if (!aiScores && geminiKey) {
              // Lightweight task → use the pool's lite models with remaining daily quota,
              // same fall-through-on-429 pattern as generateDescription() above.
              for (const model of await availableLite()) {
                const remaining = aiDeadline - Date.now();
                if (remaining < MIN_GEMINI_ATTEMPT_MS) break; // request budget spent
                try {
                  const simRes = await fetch(
                    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
                    {
                      method: "POST",
                      headers: { "Content-Type": "application/json", "x-goog-api-key": geminiKey },
                      body: JSON.stringify({
                        contents: [{ parts: [{ text: similarityPrompt }] }],
                        generationConfig: { responseMimeType: "application/json", maxOutputTokens: 256 },
                      }),
                      // 8 s max for this lightweight call, never past the request deadline
                      signal: AbortSignal.timeout(Math.min(8000, remaining)),
                    },
                  );
                  if (!simRes.ok) {
                    // Per-DAY 429 → mark the model spent so later calls skip it today.
                    if (simRes.status === 429) {
                      const detail = await simRes.text().catch(() => "");
                      if (isDailyQuotaError(detail)) await markModelExhausted(model);
                    }
                    continue; // 429/400 → try next lite model
                  }
                  await recordModelCall(model); // count toward today's RPD budget
                  const simData = await simRes.json();
                  const raw = simData.candidates?.[0]?.content?.parts?.[0]?.text ?? "{}";
                  const cleaned = raw.replace(/```json\n?|```/g, "").trim();
                  aiScores = JSON.parse(cleaned) as Record<string, number>;
                  break;
                } catch {
                  // network/timeout/parse error — fall through to the next model, then give up
                }
              }
            }
          } catch {
            // non-critical — fall back to no-AI filter below
          }
        }

        // Filter candidates: if AI scored them, keep score >= 0.85; otherwise exact title match
        duplicateCandidates = eventsOnDay
          .filter((ev, i) => {
            if (aiScores !== null) {
              return (aiScores[String(i)] ?? 0) >= 0.85;
            }
            // No AI: exact title match only
            return ev.title.toLowerCase().trim() === ticket.title.toLowerCase().trim();
          })
          .map((ev, i) => ({
            ...ev,
            startTime: ev.startTime.toISOString(),
            similarityScore: aiScores ? (aiScores[String(i)] ?? 0) : 1,
          }));
      }
    } catch {
      // non-critical — ignore errors
    }
  }

  return NextResponse.json({
    ...ticket,
    aiError,
    aiTokensUsed,
    aiQuota: { used: AI_DAILY_LIMIT - remaining, limit: AI_DAILY_LIMIT, remaining, resetAt: getResetAt() },
    duplicateCandidates,
  });
}

// ---------------------------------------------------------------------------
// GET /api/tickets/scrape — return current AI quota without performing a scrape
// ---------------------------------------------------------------------------
export async function GET() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const uid = session.user.id;
  const remaining = await remainingAiCalls(uid);
  return NextResponse.json({
    aiQuota: {
      used: AI_DAILY_LIMIT - remaining,
      limit: AI_DAILY_LIMIT,
      remaining,
      resetAt: getResetAt(),
    },
  });
}
