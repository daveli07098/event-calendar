import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { detectTimezoneFromUrl } from "@/lib/source-timezone";
import { normalizeTicketPlatforms } from "@/lib/ticket-platforms";
import { buildSlotLabel, matchSlotForRange, utcToLocal as utcToLocalShared, type TicketSlot } from "@/lib/ticket-slots";
import { matchStoredSaleWindows, saleWindowEnded, type StoredSaleWindow } from "@/lib/sale-windows";

// ---------------------------------------------------------------------------
// Types (mirrored from scrape route — keep in sync)
// ---------------------------------------------------------------------------
interface ScrapedTicket {
  title: string;
  date: string | null;
  time: string | null;
  endDate?: string | null;
  endTime?: string | null;
  venue: string | null;
  location: string | null;
  description: string | null;
  ticketPrices: string[] | null;
  ticketPlatforms: string[] | null;
  saleDate: string | null;
  saleFirstDate: string | null;
  saleDates: Array<{ date: string; time: string | null; label: string; endDate?: string | null; endTime?: string | null }> | null;
  sourceUrl: string;
  category?: string | null;
  sourceTimezone?: string | null; // ±HH:MM offset from scrape route (e.g. "+09:00" for JST)
  slots?: Array<TicketSlot> | null;
}

export type { TicketSlot };

export interface FieldChange {
  field: string;           // machine key
  label: string;           // human label shown in UI
  oldValue: string | null;
  newValue: string | null;
}

export interface DiffResult {
  hasExisting: boolean;
  hasChanges: boolean;
  eventId: string | null;
  /** All sale-ticket calendar events for this ticket, keyed by window label. */
  saleEventIds: Record<string, string>;
  /** @deprecated use saleEventIds["Public Sale"] or saleEventIds["Sale Opens"] */
  saleEventId: string | null;
  /** @deprecated use saleEventIds["Fan Presale"] */
  presaleEventId: string | null;
  changes: FieldChange[];
  // Static context — current stored values, shown even when unchanged
  storedDate: string | null;
  storedTime: string | null;
  storedVenue: string | null;
  /** All stored sale window events for this ticket, for display in diff context panel */
  storedSaleWindows: Array<{ label: string; date: string; time: string }>;
  /** Calendar holding the existing event — target for adding missing slots. */
  eventCalendarId?: string | null;
  /** Scraped performance nights with no matching event yet (consecutive nights merged into runs). */
  missingSlots?: TicketSlot[];
}

// ---------------------------------------------------------------------------
// Parse structured fields back out of a stored description string
// ---------------------------------------------------------------------------
function parseStored(description: string | null): {
  prices: string[] | null;
  platforms: string[] | null;
  saleDate: string | null;
  saleFirstDate: string | null;
  venue: string | null;
  location: string | null;
} {
  if (!description) return { prices: null, platforms: null, saleDate: null, saleFirstDate: null, venue: null, location: null };

  const pricesLine = description.match(/Ticket Prices: (.+)/)?.[1] ?? null;
  const platformsLine = description.match(/Platforms: (.+)/)?.[1] ?? null;
  // Lookbehind: "First Sale Date:" must not be read as the public "Sale Date:" line.
  const saleDateLine = description.match(/(?<!First )Sale Date: (.+)/)?.[1] ?? null;
  const saleFirstDateLine = description.match(/First Sale Date: (.+)/)?.[1] ?? null;
  const venueLine = description.match(/Venue: (.+)/)?.[1] ?? null;
  const locationLine = description.match(/Location: (.+)/)?.[1] ?? null;

  return {
    prices: pricesLine ? pricesLine.split(" / ").map((s) => s.trim()) : null,
    platforms: platformsLine ? platformsLine.split(", ").map((s) => s.trim()) : null,
    saleDate: saleDateLine?.trim() ?? null,
    saleFirstDate: saleFirstDateLine?.trim() ?? null,
    venue: venueLine?.trim() ?? null,
    location: locationLine?.trim() ?? null,
  };
}

/** Extract window label from a sale event title.
 *  Title format: "${emoji} ${label}: ${eventTitle}" e.g. "⭐ Fan Presale: Charlie Puth…" */
function extractLabelFromTitle(title: string): string | null {
  // Split on first ": " → "⭐ Fan Presale" → drop first space-separated token (emoji)
  const beforeColon = title.split(": ")[0];
  if (!beforeColon) return null;
  const parts = beforeColon.split(" ");
  if (parts.length < 2) return null;
  return parts.slice(1).join(" ").trim() || null;
}

/**
 * Convert a stored UTC instant to a date/time string for comparison against the
 * freshly-scraped wall-clock value.
 *
 * When `sourceTimezone` (a ±HH:MM offset resolved for the VENUE, e.g. "+09:00"
 * for JST) is available, convert into that zone instead of the viewer's. This
 * is the diff route's half of the timezone data-corruption bug fix: comparing
 * the stored instant against `ticket.date`/`ticket.time` (which are venue
 * wall-clock, not viewer wall-clock) only makes sense if both sides are in the
 * same zone. Converting with the client's `offsetMinutes` instead had two
 * failure modes:
 *  - false positive: a correctly-stored non-HK event reported a spurious
 *    "changed" on every sync (viewer zone != venue zone).
 *  - false negative: an already-corrupted row (wrong offset baked into the
 *    stored instant) diffed as "no change", because the same wrong offset was
 *    applied on both sides and canceled out — this is why Sync couldn't
 *    self-heal a corrupted row. With the venue offset now used consistently,
 *    a corrupted stored instant surfaces as a real diff instead.
 *
 * Falls back to the viewer's `offsetMinutes` (original behavior) when
 * sourceTimezone is unknown — e.g. events with no detectable source timezone.
 *
 * offsetMinutes = new Date().getTimezoneOffset() from the client
 * (negative for UTC+ zones, e.g. -480 for HKT)
 */
const utcToLocal = utcToLocalShared; // implementation shared with update/route.ts via @/lib/ticket-slots

/** Normalise a date string to "YYYY-MM-DD" for comparison. Returns original string if can't parse. */
function normDate(d: string | null): string | null {
  if (!d) return null;
  const iso = d.match(/(\d{4}-\d{2}-\d{2})/)?.[1];
  return iso ?? d.trim();
}

const DAY_MS = 86_400_000;
const MAX_RUN_NIGHTS = 400;

/** Expand an inclusive YYYY-MM-DD range into its dates. */
function expandDates(start: string, end: string | null): string[] {
  const s = Date.parse(`${start}T00:00:00Z`);
  const e = end ? Date.parse(`${end}T00:00:00Z`) : s;
  if (Number.isNaN(s) || Number.isNaN(e) || e < s) return Number.isNaN(s) ? [] : [start];
  const out: string[] = [];
  for (let t = s; t <= e && out.length < MAX_RUN_NIGHTS; t += DAY_MS) {
    out.push(new Date(t).toISOString().slice(0, 10));
  }
  return out;
}

/**
 * Scraped slots minus the nights already covered by existing events. Missing
 * nights of one slot are merged back into consecutive runs (same time/endTime/label).
 */
function computeMissingSlots(slots: TicketSlot[], covered: Set<string>): TicketSlot[] {
  const missing: TicketSlot[] = [];
  for (const slot of slots) {
    const slotDate = normDate(slot.date);
    if (!slotDate) continue;
    const nights = expandDates(slotDate, normDate(slot.endDate)).filter((d) => !covered.has(d));
    let runStart: string | null = null;
    let prev: string | null = null;
    const flush = () => {
      if (!runStart || !prev) return;
      const endDate = prev === runStart ? null : prev;
      // A split run gets a label for the nights actually missing (Jan 10 alone,
      // not the whole "Jan 9–Jan 10" slot it came from).
      const whole = runStart === slotDate && (endDate ?? runStart) === (normDate(slot.endDate) ?? slotDate);
      missing.push({
        ...slot,
        date: runStart,
        endDate,
        label: whole ? slot.label : buildSlotLabel(runStart, endDate, slot.time, slot.endTime),
      });
    };
    for (const d of nights) {
      if (prev && Date.parse(`${d}T00:00:00Z`) - Date.parse(`${prev}T00:00:00Z`) === DAY_MS) {
        prev = d;
      } else {
        flush();
        runStart = d;
        prev = d;
      }
    }
    flush();
  }
  return missing;
}

/** Join array nicely for display / comparison */
const join = (arr: string[] | null) => arr?.join(" / ") ?? null;

/** Order/case/whitespace-insensitive key — "HK$1,299 / HK$999" == "hk$999/HK$1,299". */
const listKey = (arr: string[] | null) =>
  arr?.length ? arr.map((s) => s.replace(/\s+/g, "").toLowerCase()).sort().join("|") : null;

// ---------------------------------------------------------------------------
// Route: POST /api/tickets/diff
// Body: { url: string, ticket: ScrapedTicket }
// ---------------------------------------------------------------------------
export async function POST(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: { url?: string; ticket?: ScrapedTicket; tzOffsetMinutes?: number; eventId?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const { url, ticket, tzOffsetMinutes = 0, eventId } = body;
  if (!url || !ticket) {
    return NextResponse.json({ error: "url and ticket required" }, { status: 400 });
  }

  const uid = session.user.id;

  // Find all accessible calendars for this user
  const calendars = await prisma.calendar.findMany({
    where: { userId: uid },
    select: { id: true, name: true },
  });
  const calendarIds = calendars.map((c) => c.id);

  if (calendarIds.length === 0) {
    return NextResponse.json<DiffResult>({
      hasExisting: false, hasChanges: false, eventId: null,
      saleEventIds: {}, saleEventId: null, presaleEventId: null,
      changes: [], storedDate: null, storedTime: null, storedVenue: null, storedSaleWindows: [],
      eventCalendarId: null, missingSlots: [],
    });
  }

  // Find existing events that reference this URL in their description
  const matchingEvents = await prisma.event.findMany({
    where: {
      calendarId: { in: calendarIds },
      description: { contains: `Ticket URL: ${url}` },
    },
    include: { calendar: true },
  });

  // Fallback anchor: events synced via a reference URL may have no "Ticket URL:"
  // line in their description — target them directly by id.
  if (matchingEvents.length === 0 && eventId) {
    const byId = await prisma.event.findFirst({
      where: { id: eventId, calendarId: { in: calendarIds } },
      include: { calendar: true },
    });
    if (byId) matchingEvents.push(byId);
  }

  if (matchingEvents.length === 0) {
    return NextResponse.json<DiffResult>({
      hasExisting: false, hasChanges: false, eventId: null,
      saleEventIds: {}, saleEventId: null, presaleEventId: null,
      changes: [], storedDate: null, storedTime: null, storedVenue: null, storedSaleWindows: [],
      eventCalendarId: null, missingSlots: [],
    });
  }

  // Separate main event vs sale events (all of them)
  const allSaleEvents = matchingEvents.filter((e) => e.calendar.name === "sale-ticket");
  const performanceEvents = matchingEvents.filter((e) => e.calendar.name !== "sale-ticket");
  const firstPerformance = performanceEvents[0] ?? matchingEvents[0];

  // Build label → event map for ALL sale windows
  const saleEventIds: Record<string, string> = {};
  for (const se of allSaleEvents) {
    const label = extractLabelFromTitle(se.title);
    if (label) saleEventIds[label] = se.id;
  }

  // Backward-compat: find legacy "Sale Opens" / "Fan Presale" events by name
  const saleEvent = allSaleEvents.find((e) => e.title.includes("Sale Opens") || e.title.includes("Public Sale")) ?? null;
  const presaleEvent = allSaleEvents.find((e) => e.title.includes("Fan Presale")) ?? null;

  // Parse stored fields
  const storedSale = parseStored(saleEvent?.description ?? null);
  const storedPresale = parseStored(presaleEvent?.description ?? null);

  // Re-derive when the client didn't already resolve one — e.g. a stale
  // cached ticket object from before global-brand-domain title fallback
  // existed. Keeps this route consistent with update/route.ts's same fallback.
  const sourceTimezone = ticket.sourceTimezone
    ?? detectTimezoneFromUrl(
      ticket.sourceUrl,
      ticket.date ? new Date(`${ticket.date}T12:00:00Z`) : undefined,
      { title: ticket.title, location: ticket.location },
    );

  // With several performance events (one per slot), compare the main-event
  // fields against the one on the scraped primary date rather than an arbitrary row.
  const primaryDate = normDate(ticket.date);
  // Multi-slot pages: once the added night (the page's first slot) is stored too,
  // it would always win the primary-date match and hide a stale run behind it —
  // so prefer the performance event whose own slot's times differ from it.
  const multiSlot = !!ticket.slots && ticket.slots.length > 1;
  const slotDrifted = (e: (typeof performanceEvents)[number]) => {
    const s = utcToLocal(e.startTime, tzOffsetMinutes, sourceTimezone);
    const end = e.endTime ? utcToLocal(e.endTime, tzOffsetMinutes, sourceTimezone) : null;
    const slot = matchSlotForRange(ticket.slots, s.date, end?.date ?? null);
    return !!slot && ((!!slot.time && slot.time !== s.time) || (!!slot.endTime && !!end && slot.endTime !== end.time));
  };
  const mainEvent = (multiSlot && performanceEvents.length > 1 ? performanceEvents.find(slotDrifted) : undefined)
    ?? performanceEvents.find((e) => utcToLocal(e.startTime, tzOffsetMinutes, sourceTimezone).date === primaryDate)
    ?? firstPerformance;
  const stored = parseStored(mainEvent.description);

  // Convert stored UTC timestamp to user-local date/time for comparison
  const localStart = utcToLocal(mainEvent.startTime, tzOffsetMinutes, sourceTimezone);
  const localEnd = mainEvent.endTime ? utcToLocal(mainEvent.endTime, tzOffsetMinutes, sourceTimezone) : null;

  // Multi-slot pages (e.g. an add-on Jan 8 20:00 night + a Jan 9–10 18:00 run):
  // ticket.date/time is just the FIRST slot. Compare the stored event against
  // the slot covering its own dates instead — otherwise a rescan proposes
  // "moving" an existing run onto another night (which belongs in missingSlots).
  // No overlapping slot (or a single-slot page) keeps the legacy comparison.
  const matchedSlot = ticket.slots && ticket.slots.length > 1
    ? matchSlotForRange(ticket.slots, localStart.date, localEnd?.date ?? null)
    : null;

  // Build diff
  const changes: FieldChange[] = [];

  // --- Event date ---
  // A matched slot covers the stored start date by construction (or overlaps
  // its range), so its dates are not a "change" — the stored row IS that slot.
  const storedDate = normDate(localStart.date);
  const newDate = matchedSlot ? null : normDate(ticket.date);
  if (newDate && storedDate !== newDate) {
    changes.push({ field: "date", label: "Event Date 演出日期", oldValue: storedDate, newValue: newDate });
  }

  // --- Event time (both in local timezone) ---
  const storedTime = localStart.time;
  const newTime = matchedSlot ? matchedSlot.time : ticket.time;
  if (newTime && storedTime !== newTime) {
    changes.push({ field: "time", label: "Event Time 演出時間", oldValue: storedTime, newValue: newTime });
  }

  // --- End time (slot-matched only: single-slot pages never compared it, and
  // legacy rows carry a synthetic +2h end that would flag on every rescan) ---
  if (matchedSlot?.endTime && localEnd && localEnd.time !== matchedSlot.endTime) {
    changes.push({ field: "endTime", label: "End Time 完場時間", oldValue: localEnd.time, newValue: matchedSlot.endTime });
  }

  // --- Ticket prices ---
  const storedPrices = join(stored.prices);
  const newPrices = join(ticket.ticketPrices);
  if (newPrices && listKey(stored.prices) !== listKey(ticket.ticketPrices)) {
    changes.push({ field: "ticketPrices", label: "Ticket Prices 門票票價", oldValue: storedPrices, newValue: newPrices });
  }

  // --- Ticket platforms ---
  // Normalise both sides: older scrapes stored sale-window labels
  // ("Trip.com 搶先訂票 Trip.com Presale") and stale clients may still send them.
  // An empty stored side (field never written) still shows as an addition.
  const storedPlatformList = normalizeTicketPlatforms(stored.platforms);
  const newPlatformList = normalizeTicketPlatforms(ticket.ticketPlatforms);
  const newPlatforms = join(newPlatformList);
  if (newPlatforms && listKey(storedPlatformList) !== listKey(newPlatformList)) {
    changes.push({ field: "ticketPlatforms", label: "Sale Platforms 售票平台", oldValue: join(storedPlatformList), newValue: newPlatforms });
  }

  // --- Sale window dates ---
  // If we have a full saleDates[] array, compare each window individually.
  // Otherwise fall back to scalar saleDate / saleFirstDate comparison.
  if (ticket.saleDates?.length) {
    // Pair windows with stored sale events: exact label first, then — for labels
    // from older scrapes (unsuffixed / raw ticketingType, or one merged range) —
    // same vendor + same/overlapping date, so a rescan never duplicates them.
    const storedWindows: StoredSaleWindow[] = allSaleEvents.map((se) => {
      const startDate = utcToLocal(se.startTime, tzOffsetMinutes, sourceTimezone).date;
      const endDate = se.endTime ? utcToLocal(se.endTime, tzOffsetMinutes, sourceTimezone).date : startDate;
      return { id: se.id, label: extractLabelFromTitle(se.title) ?? se.title, startDate, endDate };
    });
    const matches = matchStoredSaleWindows(ticket.saleDates, storedWindows);
    const now = new Date();
    for (const window of ticket.saleDates) {
      const matched = matches.get(window.label);
      // The update route looks sale events up by the CURRENT label.
      if (matched) saleEventIds[window.label] = matched.id;
      const storedWindowDate = matched?.startDate ?? null;
      const newWindowDate = normDate(window.date);

      // A window that already closed is no reminder worth creating.
      if (!matched && saleWindowEnded(window, sourceTimezone, tzOffsetMinutes, now)) continue;

      if (newWindowDate && storedWindowDate !== newWindowDate) {
        const display = window.time ? `${window.date} ${window.time}` : window.date;
        changes.push({
          field: `saleWin::${window.label}`,
          label: `${window.label}${storedWindowDate ? "" : " (new)"}`,
          oldValue: storedWindowDate,
          newValue: display,
        });
      }
    }
  } else {
    // Legacy scalar comparison
    const storedSaleDate = normDate(stored.saleDate ?? storedSale.saleDate);
    const newSaleDate = normDate(ticket.saleDate);
    if (newSaleDate && storedSaleDate !== newSaleDate) {
      changes.push({ field: "saleDate", label: "Public Sale Opens 公開發售日期", oldValue: storedSaleDate, newValue: newSaleDate });
    }

    const storedFirstSaleDate = normDate(stored.saleFirstDate ?? storedPresale.saleFirstDate);
    const newFirstSaleDate = normDate(ticket.saleFirstDate);
    if (newFirstSaleDate && storedFirstSaleDate !== newFirstSaleDate) {
      changes.push({ field: "saleFirstDate", label: "Fan Presale Opens 會員優先購票", oldValue: storedFirstSaleDate, newValue: newFirstSaleDate });
    }
  }

  // --- Venue ---
  if (ticket.venue && stored.venue && stored.venue !== ticket.venue.trim()) {
    changes.push({ field: "venue", label: "Venue 場地", oldValue: stored.venue, newValue: ticket.venue });
  }

  // --- Category ---
  if (ticket.category && ticket.category !== mainEvent.category) {
    const CATEGORY_LABELS: Record<string, string> = {
      concert: "🎵 Concert", exhibition: "🗻 Exhibition", theatre: "🎭 Theatre / Musical",
      sports: "⚽ Sports", festival: "🎉 Festival", anime: "🌸 Anime / IP",
      popup: "🏪 Pop-up / Café", kuji: "🎲 Ichiban Kuji", crane: "🕹️ Crane Game", comedy: "😂 Comedy", film: "🎬 Film",
      food: "🍽 Food", ticket: "🎫 Ticket Sale", other: "📌 Other",
    };
    const oldLabel = mainEvent.category ? (CATEGORY_LABELS[mainEvent.category] ?? mainEvent.category) : null;
    const newLabel = CATEGORY_LABELS[ticket.category] ?? ticket.category;
    changes.push({ field: "category", label: "Category 分類", oldValue: oldLabel, newValue: newLabel });
  }

  const storedSaleWindows = allSaleEvents
    .map((se) => {
      const label = extractLabelFromTitle(se.title) ?? se.title;
      const local = utcToLocal(se.startTime, tzOffsetMinutes, sourceTimezone);
      return { label, date: local.date, time: local.time };
    })
    .sort((a, b) => a.date.localeCompare(b.date));

  // --- Performance slots: nights in the scrape that no existing event covers ---
  let missingSlots: TicketSlot[] = [];
  if (ticket.slots && ticket.slots.length > 1) {
    const covered = new Set<string>();
    for (const e of performanceEvents) {
      const from = utcToLocal(e.startTime, tzOffsetMinutes, sourceTimezone).date;
      const to = e.endTime ? utcToLocal(e.endTime, tzOffsetMinutes, sourceTimezone).date : from;
      for (const d of expandDates(from, to)) covered.add(d);
    }
    missingSlots = computeMissingSlots(ticket.slots, covered);
  }

  return NextResponse.json<DiffResult>({
    hasExisting: true,
    hasChanges: changes.length > 0,
    eventId: mainEvent.id,
    saleEventIds,
    saleEventId: saleEvent?.id ?? null,
    presaleEventId: presaleEvent?.id ?? null,
    changes,
    storedDate: localStart.date,
    storedTime: localStart.time,
    storedVenue: stored.venue ?? null,
    storedSaleWindows,
    eventCalendarId: mainEvent.calendarId,
    missingSlots,
  });
}
