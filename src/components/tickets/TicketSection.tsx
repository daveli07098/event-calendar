"use client";

import { WORLDCUP_ENABLED } from "@/lib/features";
import { useState, useEffect, useRef } from "react";
import dynamic from "next/dynamic";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft, Ticket, Sparkles, ExternalLink, CalendarPlus,
  CheckCircle2, Loader2, AlertCircle, RefreshCw, ArrowRight, MapPin, Tag, BadgePercent, Trophy, XCircle, Armchair,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "sonner";
import { EVENT_CATEGORIES, CATEGORY_LABELS, type EventCategory } from "@/types";
import { useAbortableRequest } from "@/lib/use-abortable-request";
import { clientFetch, readJson, requestErrorMessage } from "@/lib/client-request";
import { matchVenueConfig } from "@/lib/venue-seatmap";
import { useVenueSeatMaps } from "@/lib/venue-seatmap/use-venue-seatmaps";
import { EXPLORER_CALENDAR_NAME, calendarDisplayName, isExplorerCalendarName } from "@/lib/calendar-names";

// Only the active mode's code is fetched; the others stay out of the /tickets bundle.
const SectionLoading = () => (
  <div className="flex items-center justify-center gap-2 px-6 py-16 text-sm text-muted-foreground" role="status">
    <Loader2 className="size-4 animate-spin" /> Loading…
  </div>
);
const VenueSection = dynamic(() => import("@/components/tickets/VenueSection").then((m) => m.VenueSection), { loading: SectionLoading });
const DiscountSection = dynamic(() => import("@/components/tickets/DiscountSection").then((m) => m.DiscountSection), { loading: SectionLoading });
const WorldCupSection = dynamic(() => import("@/components/tickets/WorldCupSection").then((m) => m.WorldCupSection), { loading: SectionLoading });

interface AiQuota { used: number; limit: number; remaining: number; resetAt?: string }

interface EventSlot {
  date: string;
  endDate: string | null;
  time: string | null;
  endTime: string | null;
  label: string;
}

interface VenueRun {
  venue: string;
  location: string | null;
  date: string;
  endDate: string;
  label: string;
}

interface ScrapedTicket {
  title: string;
  date: string | null;       // ISO string or natural language
  time: string | null;
  venue: string | null;
  location: string | null;
  description: string | null;
  imageUrl: string | null;
  sourceUrl: string;
  aiUsed: string;            // which AI provider processed it
  aiError: string | null;    // set when AI failed and fell back to og-meta
  aiTokensUsed: number | null; // tokens consumed by the AI call
  aiQuota: AiQuota;
  ticketPrices: string[] | null;
  ticketPlatforms: string[] | null;
  endDate: string | null;
  endTime: string | null;
  saleDate: string | null;
  saleFirstDate: string | null;
  saleDates: Array<{ date: string; time: string | null; label: string; endDate?: string | null; endTime?: string | null }> | null;
  category?: string | null;
  country?: string | null;
  artist?: string | null;
  slots?: EventSlot[];
  venueRuns?: VenueRun[] | null;
  duplicateCandidates?: Array<{ id: string; title: string; startTime: string; location: string | null; similarityScore: number }>;
}

interface FieldChange {
  field: string;
  label: string;
  oldValue: string | null;
  newValue: string | null;
}

interface DiffResult {
  hasExisting: boolean;
  hasChanges: boolean;
  eventId: string | null;
  saleEventIds: Record<string, string>; // label → eventId (all sale windows)
  saleEventId: string | null;
  presaleEventId: string | null;
  changes: FieldChange[];
  storedDate: string | null;
  storedTime: string | null;
  storedVenue: string | null;
  storedSaleWindows: Array<{ label: string; date: string; time: string }>;
  eventCalendarId?: string | null;
  /** Scraped performance nights not yet in the calendar (consecutive nights merged into runs). */
  missingSlots?: EventSlot[];
}

type Status = "idle" | "scraping" | "checking" | "scraped" | "diff" | "adding" | "updating" | "done" | "error";

interface ClassifyCalOption {
  id: string;
  name: string;
  color: string;
  eventCount?: number;
}

/** Add N hours to a "HH:MM" string and return "HH:MM". Used for UTC→HKT display. */
function addHours(hhmm: string, hours: number): string {
  const [h, m] = hhmm.split(":").map(Number);
  const total = (h + hours) % 24;
  return `${String(total).padStart(2, "0")}:${String(m ?? 0).padStart(2, "0")}`;
}

/** Format a date range. If endDate == date or endDate is absent, show just date. */
function dateRange(date: string | null, endDate: string | null): string {
  if (!date) return "";
  if (!endDate || endDate === date) return date;
  return `${date} – ${endDate}`;
}

/**
 * Small inline badge shown next to a "Venue 場地" row when the free-text venue string
 * matches a venue with a built-in seat map config (currently Kai Tak Stadium only — see
 * matchVenueConfig). Renders nothing when there's no match — a venue we don't recognise is
 * not worth calling out, per the seat-map lib's "no config → no noise" design.
 */
export function VenueSeatMapHint({ venueText, onViewSeatMap }: { venueText: string | null; onViewSeatMap: () => void }) {
  // Approved DB seat maps (AsiaWorld-Expo, Coliseum…) as well as the built-in registry, same as EventModal.
  const { approvedConfigs } = useVenueSeatMaps();
  const config = matchVenueConfig(venueText, approvedConfigs);
  if (!config) return null;
  return (
    <button
      type="button"
      onClick={onViewSeatMap}
      className="mt-1 inline-flex items-center gap-1 rounded-full border border-primary/30 bg-primary/5 px-2 py-0.5 text-[11px] font-medium text-primary hover:bg-primary/10 transition-colors"
    >
      <Armchair className="size-3" />
      Seat map available · {config.name}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Diff table sub-component
// ---------------------------------------------------------------------------
function DiffTable({
  changes,
  selected,
  onToggle,
}: {
  changes: FieldChange[];
  selected: Set<string>;
  onToggle: (field: string) => void;
}) {
  return (
    <div className="rounded-md border border-border overflow-hidden text-sm">
      <div className="grid grid-cols-[auto_1fr_auto_1fr] bg-muted/50 px-3 py-2 text-xs font-semibold text-muted-foreground uppercase tracking-wide gap-x-3">
        <span />
        <span>Current 目前</span>
        <span className="text-center">→</span>
        <span>Updated 更新</span>
      </div>
      {changes.map((change) => (
        <div
          key={change.field}
          className="grid grid-cols-[auto_1fr_auto_1fr] items-start px-3 py-2.5 border-t border-border gap-x-3 hover:bg-muted/30 cursor-pointer"
          onClick={() => onToggle(change.field)}
        >
          <Checkbox
            checked={selected.has(change.field)}
            className="mt-0.5 pointer-events-none"
            aria-hidden
          />
          <div>
            <p className="text-xs text-muted-foreground mb-0.5">{change.label}</p>
            <p className={selected.has(change.field) ? "line-through text-muted-foreground text-sm" : "text-sm"}>
              {change.oldValue ?? <span className="italic text-muted-foreground">none</span>}
            </p>
          </div>
          <ArrowRight className="size-3.5 text-muted-foreground mt-4" />
          <div>
            <p className="text-xs text-muted-foreground mb-0.5">&nbsp;</p>
            <p className={`text-sm font-medium ${selected.has(change.field) ? "text-primary" : "text-muted-foreground"}`}>
              {change.newValue ?? "—"}
            </p>
          </div>
        </div>
      ))}
    </div>
  );
}

export function TicketSection() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [section, setSection] = useState<"import" | "venues" | "classify" | "discounts" | "worldcup">("import");

  // Deep-link support: /tickets?section=worldcup opens that section (e.g. from
  // the World Cup banner's "View matches" CTA). Also re-syncs on browser
  // back/forward, since useSearchParams re-renders with the new query string.
  useEffect(() => {
    const s = searchParams.get("section");
    if ((s === "worldcup" && WORLDCUP_ENABLED) || s === "venues" || s === "classify" || s === "discounts" || s === "import") {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- syncing URL → state on mount/back-forward
      setSection(s);
    }
  }, [searchParams]);

  // Local state is the source of truth for rendering; clicking a tab updates
  // it immediately and mirrors the choice into the URL (replace, not push, so
  // tab-switching doesn't spam browser history) so reload/back/share keep it.
  const handleSectionChange = (id: "import" | "venues" | "classify" | "discounts" | "worldcup") => {
    setSection(id);
    router.replace(`/tickets?section=${id}`, { scroll: false });
  };

  // Is the World Cup on right now? Drives the pulsing "LIVE" badge on the nav
  // item so the section reads as a live event during the tournament window.
  const [wcLive, setWcLive] = useState(false);
  useEffect(() => {
    const now = Date.now();
    // 2026 FIFA World Cup runs ~Jun 11 – Jul 19, 2026.
    const start = Date.parse("2026-06-11T00:00:00Z");
    const end = Date.parse("2026-07-20T00:00:00Z");
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time clock read on mount
    setWcLive(now >= start && now <= end);
  }, []);
  const [url, setUrl] = useState("");
  // Deep-link support: /tickets?url=… (from the home quick-capture box)
  // prefills the import box so the user only has to press Scan.
  useEffect(() => {
    const u = searchParams.get("url");
    if (u && /^https?:\/\//i.test(u)) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- syncing URL → state on mount/back-forward
      setSection("import");
      setUrl(u);
    }
  }, [searchParams]);
  const [status, setStatus] = useState<Status>("idle");
  const [ticket, setTicket] = useState<ScrapedTicket | null>(null);
  const [errorMsg, setErrorMsg] = useState("");
  const [addedCalendarName, setAddedCalendarName] = useState("");
  // First created event of the add — "View calendar" deep-links to it (?event=&date=)
  const [addedEvent, setAddedEvent] = useState<{ id: string; start: string } | null>(null);
  const [quota, setQuota] = useState<AiQuota | null>(null);
  const [extractMethod, setExtractMethod] = useState<"auto" | "og-meta">("auto");
  const [diffResult, setDiffResult] = useState<DiffResult | null>(null);
  const [selectedFields, setSelectedFields] = useState<Set<string>>(new Set());
  const [editTitle, setEditTitle] = useState("");
  const [editDate, setEditDate] = useState("");
  const [editTime, setEditTime] = useState("");
  const [editEndDate, setEditEndDate] = useState("");
  const [editEndTime, setEditEndTime] = useState("");
  const [editVenue, setEditVenue] = useState("");
  const [editArtist, setEditArtist] = useState("");
  const [editCategory, setEditCategory] = useState<EventCategory | "">("" );
  // Multi-slot picker
  const [slots, setSlots] = useState<EventSlot[]>([]);
  const [selectedSlots, setSelectedSlots] = useState<Set<number>>(new Set());
  // Multi-venue tour picker
  const [venueRuns, setVenueRuns] = useState<VenueRun[]>([]);
  const [selectedVenueRuns, setSelectedVenueRuns] = useState<Set<number>>(new Set());
  const [calendarOptions, setCalendarOptions] = useState<{ eventReminders: import('@/app/api/tickets/calendars/route').TicketCalendarOption[]; saleTicket: import('@/app/api/tickets/calendars/route').TicketCalendarOption[] } | null>(null);
  const [selectedEventCalId, setSelectedEventCalId] = useState<string | null>(null);
  const [selectedSaleCalId, setSelectedSaleCalId] = useState<string | null>(null);
  const [selectedMissing, setSelectedMissing] = useState<Set<number>>(new Set());
  const [addingMissing, setAddingMissing] = useState(false);
  const [merging, setMerging] = useState(false);
  // Merge mode: when user ticks "merge into existing", this holds the target event id
  const [mergeTarget, setMergeTarget] = useState<string | null>(null);

  // ── Category Classification state ──────────────────────────────
  const [classifyCalendars, setClassifyCalendars] = useState<ClassifyCalOption[]>([]);
  const [classifyCalLoading, setClassifyCalLoading] = useState(false);
  const [classifyCalLoaded, setClassifyCalLoaded] = useState(false);
  const [classifyCalError, setClassifyCalError] = useState(false);
  const [selectedClassifyCalIds, setSelectedClassifyCalIds] = useState<Set<string>>(new Set());
  const [classifying, setClassifying] = useState(false);
  const [classifyOnlyUnclassified, setClassifyOnlyUnclassified] = useState(true);
  const [classifyResult, setClassifyResult] = useState<{ updated: number; total: number; message: string } | null>(null);
  const [classifyCounts, setClassifyCounts] = useState<Array<{ category: string | null; count: number }> | null>(null);
  // ── Location Tagging state ─────────────────────────────────────
  const [taggingLocation, setTaggingLocation] = useState(false);
  const [locationResult, setLocationResult] = useState<{ updated: number; total: number; message: string } | null>(null);
  const SALE_CALENDAR_NAME = "sale-ticket";

  // Cancellation + timeout for the scrape/diff-check network calls — a single
  // implicit key is enough since only one scan can be in flight at a time.
  const scrapeAbort = useAbortableRequest(45_000);

  // Fetch quota on mount so badge shows before first scan
  useEffect(() => {
    fetch("/api/tickets/scrape")
      .then((r) => r.json())
      .then((d) => { if (d.aiQuota) setQuota(d.aiQuota); })
      .catch(() => null);
  }, []);

  /** Fetches the classify-target calendar list. Used on section-open and by the Retry button. */
  const loadClassifyCalendars = () => {
    setClassifyCalLoading(true);
    setClassifyCalError(false);
    fetch("/api/calendars")
      .then((r) => {
        if (!r.ok) throw new Error("Failed to load calendars");
        return r.json();
      })
      .then((data: Array<{ id: string; name: string; color: string }>) => {
        // Exclude sale-ticket calendar from classification targets
        const filtered = data.filter((c) => c.name !== SALE_CALENDAR_NAME);
        setClassifyCalendars(filtered);
        // Default: select the Event Explorer calendar (current or legacy name); if absent, select all
        const defaultIds = filtered
          .filter((c) => isExplorerCalendarName(c.name))
          .map((c) => c.id);
        setSelectedClassifyCalIds(new Set(defaultIds.length ? defaultIds : filtered.map((c) => c.id)));
        setClassifyCalLoaded(true);
      })
      .catch(() => setClassifyCalError(true))
      .finally(() => setClassifyCalLoading(false));
  };

  // Load calendar list when classify section opens
  useEffect(() => {
    if (section !== "classify") return;
    if (classifyCalLoaded || classifyCalLoading) return; // already loaded / in flight
    // eslint-disable-next-line react-hooks/set-state-in-effect -- kicks off a one-time fetch when the section opens
    loadClassifyCalendars();

    // Also fetch category counts (best-effort — no dedicated error UI, distribution
    // card just stays hidden if this fails)
    fetch("/api/events/classify")
      .then((r) => r.json())
      .then((d) => { if (d.counts) setClassifyCounts(d.counts); })
      .catch(() => null);
  }, [section]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleScrape = async () => {
    const trimmed = url.trim();
    if (!trimmed) return;

    setStatus("scraping");
    setTicket(null);
    setDiffResult(null);
    setSelectedFields(new Set());
    setErrorMsg("");

    // One signal covers the whole scrape → diff-check flow below; it's the
    // signal a Cancel click (or the 45 s timeout) aborts.
    const signal = scrapeAbort.start();

    try {
      const res = await clientFetch("/api/tickets/scrape", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: trimmed, method: extractMethod }),
        signal,
      });

      // Non-JSON non-OK (e.g. a 504 after the route's maxDuration) throws an
      // HttpResponseError naming the status — surfaced by the catch below.
      const data = await readJson(res);

      if (!res.ok) {
        setErrorMsg(data.error ?? "Failed to scrape the URL");
        setStatus("error");
        return;
      }

      setTicket(data);
      if (data.aiQuota) setQuota(data.aiQuota);
      // Warn user if AI fell back to og-meta due to an error (e.g. quota exceeded)
      if (data.aiError && data.aiUsed.startsWith("og-meta")) {
        toast.warning(`AI unavailable: ${data.aiError}. Showing OG-meta results only.`);
      }
      // Pre-fill editable fields so user can adjust before adding
      setEditTitle(data.title ?? "");
      setEditDate(data.date ?? "");
      setEditTime(data.time ?? "");
      setEditEndDate(data.endDate ?? "");
      setEditEndTime(data.endTime ?? "");      setEditVenue(data.venue ?? data.location ?? "");
      setEditArtist(data.artist ?? "");
      setEditCategory((data.category as EventCategory) ?? "");
      // Multi-slot picker — pre-select all slots
      const dataSlots: EventSlot[] = data.slots ?? [];
      setSlots(dataSlots);
      setSelectedSlots(new Set(dataSlots.map((_, i) => i)));
      // Venue run picker — pre-select all runs
      const dataRuns: VenueRun[] = data.venueRuns ?? [];
      setVenueRuns(dataRuns);
      setSelectedVenueRuns(new Set(dataRuns.map((_, i) => i)));

      // Fetch available calendars to offer picker if multiple options exist
      fetch("/api/tickets/calendars")
        .then((r) => r.json())
        .then((opts) => {
          setCalendarOptions(opts);
          // Default selections to the user's own calendar (first own option)
          const ownEvent = opts.eventReminders?.find((c: import('@/app/api/tickets/calendars/route').TicketCalendarOption) => c.isOwn);
          const ownSale = opts.saleTicket?.find((c: import('@/app/api/tickets/calendars/route').TicketCalendarOption) => c.isOwn);
          setSelectedEventCalId(ownEvent?.id ?? null);
          setSelectedSaleCalId(ownSale?.id ?? null);
        })
        .catch(() => null); // best-effort — fall back to default behaviour

      // Auto-check for existing events with this URL
      setStatus("checking");
      try {
        const diffRes = await fetch("/api/tickets/diff", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url: trimmed, ticket: data, tzOffsetMinutes: new Date().getTimezoneOffset() }),
          signal,
        });
        if (diffRes.ok) {
          const diff: DiffResult = await diffRes.json();
          setDiffResult(diff);
          setSelectedMissing(new Set((diff.missingSlots ?? []).map((_, i) => i)));
          if (diff.hasExisting && diff.hasChanges) {
            setSelectedFields(new Set(diff.changes.map((c) => c.field)));
            setStatus("diff");
            return;
          }
        }
      } catch {
        // A user cancel during the diff-check should bail out to idle just
        // like a cancel during the scrape itself — not fall through to
        // "scraped" as if the check had merely failed non-fatally.
        if (signal.aborted && signal.reason === "cancel") {
          setStatus("idle");
          return;
        }
        /* otherwise, diff check failure is non-fatal */
      }

      setStatus("scraped");

      // Auto-select merge target if a high-confidence duplicate was found (score >= 0.9)
      const bestDup = data.duplicateCandidates?.find((c: { similarityScore: number }) => c.similarityScore >= 0.9);
      if (bestDup) setMergeTarget(bestDup.id);
      else setMergeTarget(null);
    } catch (e) {
      if (signal.aborted && signal.reason === "cancel") {
        // User-initiated cancel — drop back to the input state with the
        // typed URL intact (do NOT call handleReset, which clears it).
        setStatus("idle");
        return;
      }
      if (signal.aborted && signal.reason === "timeout") {
        setErrorMsg("This took too long — the AI provider may be busy. Please try again.");
      } else {
        // fetch() rejection → network error; HTTP/non-JSON/other → the real cause.
        setErrorMsg(requestErrorMessage(e));
      }
      setStatus("error");
    }
  };

  /** Cancel the in-flight scrape/diff-check, keeping the typed URL for a retry. */
  const handleCancelScrape = () => {
    scrapeAbort.cancel();
  };

  const toggleField = (field: string) => {
    setSelectedFields((prev) => {
      const next = new Set(prev);
      next.has(field) ? next.delete(field) : next.add(field);
      return next;
    });
  };

  const handleMerge = async (targetEventId: string) => {
    if (!ticket) return;
    setMerging(true);
    try {
      // Load the existing event's current description
      const evRes = await fetch(`/api/events/${targetEventId}`);
      if (!evRes.ok) throw new Error("Could not load existing event");
      const existing = await evRes.json();
      const prevDesc: string = existing.description ?? "";

      // 1. Append new Ticket URL line if not already present
      const newUrl = ticket.sourceUrl;
      let newDesc = prevDesc;
      if (!prevDesc.includes(newUrl)) {
        newDesc = newDesc.trimEnd() + `\nTicket URL: ${newUrl}`;
      }

      // 2. Merge new platforms (add to existing "Platforms:" line, or append section)
      if (ticket.ticketPlatforms?.length) {
        const platformLine = newDesc.match(/^售票平台 Platforms: (.+)$/m);
        if (platformLine) {
          const existing_platforms = platformLine[1].split(/,\s*/);
          const toAdd = ticket.ticketPlatforms.filter(
            (p) => !existing_platforms.some((ep) => ep.toLowerCase() === p.toLowerCase())
          );
          if (toAdd.length) {
            newDesc = newDesc.replace(
              /^售票平台 Platforms: .+$/m,
              `售票平台 Platforms: ${[...existing_platforms, ...toAdd].join(", ")}`
            );
          }
        } else if (!newDesc.includes("售票平台 Platforms:")) {
          newDesc = newDesc.trimEnd() + `\n\n售票平台 Platforms: ${ticket.ticketPlatforms.join(", ")}`;
        }
      }

      // 3. Merge new prices (add to existing "Ticket Prices:" line, or append section)
      if (ticket.ticketPrices?.length) {
        const priceLine = newDesc.match(/^門票票價 Ticket Prices: (.+)$/m);
        if (priceLine) {
          const existing_prices = priceLine[1].split(/\s*\/\s*/);
          const toAdd = ticket.ticketPrices.filter(
            (p) => !existing_prices.some((ep) => ep.toLowerCase() === p.toLowerCase())
          );
          if (toAdd.length) {
            newDesc = newDesc.replace(
              /^門票票價 Ticket Prices: .+$/m,
              `門票票價 Ticket Prices: ${[...existing_prices, ...toAdd].join(" / ")}`
            );
          }
        } else if (!newDesc.includes("門票票價 Ticket Prices:")) {
          newDesc = newDesc.trimEnd() + `\n\n門票票價 Ticket Prices: ${ticket.ticketPrices.join(" / ")}`;
        }
      }

      if (newDesc === prevDesc) {
        toast.info("No new information to merge — event is already up to date");
        return;
      }

      const patchRes = await fetch(`/api/events/${targetEventId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ description: newDesc }),
      });
      if (!patchRes.ok) throw new Error("Failed to update event");

      toast.success("Merged ticket info into existing event");
      handleReset();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Merge failed");
    } finally {
      setMerging(false);
    }
  };

  const handleAddToCalendar = async () => {
    if (!ticket) return;
    setStatus("adding");

    const baseTitle = editTitle.trim() || ticket.title;

    // Helper: build end date/time (defaults to start + 3 h) and call add API.
    // omitSales=true strips sale-window fields so only the first slot creates sale-ticket events.
    // venueRunOverride: when adding multi-venue tour runs, supplies per-run venue + dates.
    const addOneSlot = async (date: string | null, time: string | null, endDate: string | null, endTime: string | null, omitSales = false, venueRunOverride?: VenueRun) => {
      const resolvedDate = (venueRunOverride?.date ?? date ?? editDate.trim()) || ticket.date;
      const resolvedTime = (time ?? editTime.trim()) || ticket.time;
      let resolvedEndDate = (venueRunOverride?.endDate ?? endDate ?? editEndDate.trim()) || null;
      let resolvedEndTime = (endTime ?? editEndTime.trim()) || null;
      const resolvedVenue = venueRunOverride?.venue ?? (editVenue.trim() || ticket.venue);
      const resolvedLocation = venueRunOverride?.location ?? ticket.location;
      if (!resolvedEndDate && !resolvedEndTime && resolvedDate && resolvedTime) {
        const [h, m] = resolvedTime.split(":").map(Number);
        const totalMins = h * 60 + m + 3 * 60;
        const endH = Math.floor(totalMins / 60) % 24;
        const endM = totalMins % 60;
        const dayOverflow = Math.floor(totalMins / (24 * 60));
        resolvedEndTime = `${String(endH).padStart(2, "0")}:${String(endM).padStart(2, "0")}`;
        if (dayOverflow > 0) {
          const d = new Date(resolvedDate + "T00:00:00");
          d.setDate(d.getDate() + dayOverflow);
          resolvedEndDate = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
        } else {
          resolvedEndDate = resolvedDate;
        }
      }
      const resolvedCategory = editCategory || ticket.category || null;
      const resolvedArtist = editArtist.trim() || ticket.artist || null;
      const ticketPayload = omitSales
        ? { ...ticket, title: baseTitle, date: resolvedDate, time: resolvedTime, endDate: resolvedEndDate, endTime: resolvedEndTime, venue: resolvedVenue, location: resolvedLocation, category: resolvedCategory, artist: resolvedArtist, saleDates: null, saleDate: null, saleFirstDate: null }
        : { ...ticket, title: baseTitle, date: resolvedDate, time: resolvedTime, endDate: resolvedEndDate, endTime: resolvedEndTime, venue: resolvedVenue, location: resolvedLocation, category: resolvedCategory, artist: resolvedArtist };
      return clientFetch("/api/tickets/add", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ticket: ticketPayload,
          tzOffsetMinutes: new Date().getTimezoneOffset(),
          ...(selectedEventCalId ? { targetCalendarId: selectedEventCalId } : {}),
          ...(omitSales ? {} : selectedSaleCalId ? { targetSaleCalendarId: selectedSaleCalId } : {}),
        }),
      });
    };

    try {
      const slotsToAdd = slots.length > 1 ? slots.filter((_, i) => selectedSlots.has(i)) : null;
      const runsToAdd = venueRuns.length > 1 ? venueRuns.filter((_, i) => selectedVenueRuns.has(i)) : null;

      if (runsToAdd && runsToAdd.length > 0) {
        // Multi-venue tour: one event per selected venue run.
        // Sale-ticket events are created only on the FIRST run to avoid duplication.
        let calName = EXPLORER_CALENDAR_NAME;
        for (const [i, run] of runsToAdd.entries()) {
          const res = await addOneSlot(run.date, ticket.time, run.endDate, ticket.endTime, i > 0, run);
          const data = await readJson(res);
          if (!res.ok) {
            toast.error(data.error ?? "Failed to add event");
            setStatus("scraped");
            return;
          }
          calName = data.calendarName ?? calName;
          if (i === 0 && data.eventId) setAddedEvent({ id: data.eventId, start: data.start });
        }
        setAddedCalendarName(calendarDisplayName(calName));
        setStatus("done");
        toast.success(`${runsToAdd.length} venue run${runsToAdd.length > 1 ? "s" : ""} added to "${calendarDisplayName(calName)}"!`);
      } else if (slotsToAdd && slotsToAdd.length > 0) {
        // Multi-slot: one performance event per slot.
        // Sale-ticket events (presale, public sale, etc.) are created only on the FIRST slot
        // — they apply to all performance dates equally and should not be duplicated.
        let calName = EXPLORER_CALENDAR_NAME;
        for (const [i, slot] of slotsToAdd.entries()) {
          const res = await addOneSlot(slot.date, slot.time, slot.endDate, slot.endTime, i > 0);
          const data = await readJson(res);
          if (!res.ok) {
            toast.error(data.error ?? "Failed to add event");
            setStatus("scraped");
            return;
          }
          calName = data.calendarName ?? calName;
          if (i === 0 && data.eventId) setAddedEvent({ id: data.eventId, start: data.start });
        }
        setAddedCalendarName(calendarDisplayName(calName));
        setStatus("done");
        toast.success(`${slotsToAdd.length} slot${slotsToAdd.length > 1 ? "s" : ""} added to "${calendarDisplayName(calName)}"!`);
      } else {
        // Single event
        const res = await addOneSlot(null, null, null, null);
        const data = await readJson(res);
        if (!res.ok) {
          toast.error(data.error ?? "Failed to add event");
          setStatus("scraped");
          return;
        }
        if (data.eventId) setAddedEvent({ id: data.eventId, start: data.start });
        setAddedCalendarName(data.calendarName ?? EXPLORER_CALENDAR_NAME);
        setStatus("done");
        toast.success(`Event added to "${data.calendarName}"!`);
      }
    } catch (e) {
      toast.error(requestErrorMessage(e));
      setStatus("scraped");
    }
  };

  // Add only the performance nights the diff found missing, into the same calendar
  // as the existing event. Sale-window events already exist, so they are stripped.
  const handleAddMissingSlots = async () => {
    if (!ticket || !diffResult?.missingSlots?.length) return;
    const toAdd = diffResult.missingSlots.filter((_, i) => selectedMissing.has(i));
    if (toAdd.length === 0) return;
    setAddingMissing(true);
    try {
      let calName = EXPLORER_CALENDAR_NAME;
      for (const [i, slot] of toAdd.entries()) {
        const res = await clientFetch("/api/tickets/add", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ticket: {
              ...ticket,
              date: slot.date,
              time: slot.time ?? ticket.time,
              endDate: slot.endDate,
              endTime: slot.endTime,
              saleDates: null,
              saleDate: null,
              saleFirstDate: null,
            },
            tzOffsetMinutes: new Date().getTimezoneOffset(),
            ...(diffResult.eventCalendarId ? { targetCalendarId: diffResult.eventCalendarId } : {}),
          }),
        });
        const data = await readJson(res);
        if (!res.ok) {
          toast.error(data.error ?? "Failed to add event");
          return;
        }
        calName = data.calendarName ?? calName;
        if (i === 0 && data.eventId) setAddedEvent({ id: data.eventId, start: data.start });
      }
      setAddedCalendarName(calendarDisplayName(calName));
      setStatus("done");
      toast.success(`${toAdd.length} performance${toAdd.length > 1 ? "s" : ""} added to "${calendarDisplayName(calName)}"!`);
    } catch (e) {
      toast.error(requestErrorMessage(e));
    } finally {
      setAddingMissing(false);
    }
  };

  const missingSlotsPanel = diffResult?.missingSlots?.length ? (
    <div className="space-y-2" data-testid="missing-slots">
      <p className="text-sm font-medium text-amber-600 dark:text-amber-400">
        {diffResult.missingSlots.length} performance{diffResult.missingSlots.length > 1 ? "s" : ""} not in your calendar yet
      </p>
      <div className="space-y-1.5">
        {diffResult.missingSlots.map((slot, i) => (
          <label
            key={i}
            className={`flex items-center gap-2.5 cursor-pointer rounded-md border px-3 py-2 text-sm transition-colors ${
              selectedMissing.has(i) ? "border-primary/50 bg-primary/5" : "border-border hover:bg-muted/40"
            }`}
          >
            <Checkbox
              checked={selectedMissing.has(i)}
              onCheckedChange={(checked) =>
                setSelectedMissing((prev) => {
                  const next = new Set(prev);
                  if (checked) next.add(i); else next.delete(i);
                  return next;
                })
              }
            />
            <span>
              {dateRange(slot.date, slot.endDate)}
              {slot.time ? ` · ${slot.time}${slot.endTime ? `–${slot.endTime}` : ""}` : ""}
            </span>
          </label>
        ))}
      </div>
      <Button size="sm" onClick={handleAddMissingSlots} disabled={selectedMissing.size === 0 || addingMissing}>
        {addingMissing ? <Loader2 className="size-4 mr-2 animate-spin" /> : null}
        Add {selectedMissing.size} missing
      </Button>
    </div>
  ) : null;

  const handleApplyUpdates = async () => {
    if (!ticket || !diffResult?.eventId || selectedFields.size === 0) return;
    setStatus("updating");

    try {
      const res = await clientFetch("/api/tickets/update", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          eventId: diffResult.eventId,
          saleEventId: diffResult.saleEventId,
          presaleEventId: diffResult.presaleEventId,
          saleEventIds: diffResult.saleEventIds,
          appliedFields: Array.from(selectedFields),
          ticket,
          tzOffsetMinutes: new Date().getTimezoneOffset(),
        }),
      });

      const data = await readJson(res);
      if (!res.ok) {
        toast.error(data.error ?? "Failed to update event");
        setStatus("diff");
        return;
      }

      setAddedCalendarName(EXPLORER_CALENDAR_NAME);
      setStatus("done");
      toast.success(`Updated ${selectedFields.size} field${selectedFields.size > 1 ? "s" : ""}!`);
    } catch (e) {
      toast.error(requestErrorMessage(e));
      setStatus("diff");
    }
  };

  const handleReset = () => {
    setUrl("");
    setStatus("idle");
    setTicket(null);
    setDiffResult(null);
    setSelectedFields(new Set());
    setErrorMsg("");
    setAddedCalendarName("");
    setAddedEvent(null);
    setEditTitle("");
    setEditDate("");
    setEditTime("");
    setEditEndDate("");
    setEditEndTime("");
    setEditVenue("");
    setEditArtist("");
    setEditCategory("");
    setSlots([]);
    setSelectedSlots(new Set());
    setSelectedMissing(new Set());
    setAddingMissing(false);
    setVenueRuns([]);
    setSelectedVenueRuns(new Set());
    setCalendarOptions(null);
    setSelectedEventCalId(null);
    setSelectedSaleCalId(null);
    setMergeTarget(null);
  };

  // Auto-reset 3 s after a successful add so the input is ready for the next scan.
  // Paused while the pointer is over the card or a child has focus, so the
  // "View calendar" / "Add another" buttons aren't yanked away mid-click.
  const doneResetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (status !== "done") return;
    doneResetTimer.current = setTimeout(handleReset, 3000);
    return () => {
      if (doneResetTimer.current) clearTimeout(doneResetTimer.current);
      doneResetTimer.current = null;
    };
  }, [status]); // handleReset is stable (no deps change identity)

  const pauseAutoReset = () => {
    if (doneResetTimer.current) {
      clearTimeout(doneResetTimer.current);
      doneResetTimer.current = null;
    }
  };
  const resumeAutoReset = () => {
    if (status === "done" && !doneResetTimer.current) {
      doneResetTimer.current = setTimeout(handleReset, 3000);
    }
  };

  // Mobile nav scroll-fade: hides the right-edge gradient hint once the strip
  // is scrolled all the way to its last tab (or doesn't overflow at all).
  // Starts as "not at end" (fade visible) so the hint doesn't default to
  // hidden before the first real measurement has run.
  const navRef = useRef<HTMLElement | null>(null);
  const [navScrolledToEnd, setNavScrolledToEnd] = useState(false);
  const checkNavScrollEnd = () => {
    const el = navRef.current;
    if (!el) return;
    const atEnd = el.scrollLeft + el.clientWidth >= el.scrollWidth - 1; // 1px threshold for sub-pixel rounding
    setNavScrolledToEnd(atEnd);
  };
  useEffect(() => {
    checkNavScrollEnd();
    window.addEventListener("resize", checkNavScrollEnd);
    return () => window.removeEventListener("resize", checkNavScrollEnd);
  }, []);

  const isLoading = ["scraping", "checking", "adding", "updating"].includes(status);

  return (
    <div className="min-h-[calc(100dvh-var(--app-nav-h,0px))] bg-background flex flex-col">
      {/* Header */}
      <header className="border-b border-border bg-card px-4 sm:px-6 py-3 sm:py-4 flex flex-wrap items-center gap-x-4 gap-y-2 shrink-0">
        <a href="/calendar">
          <Button variant="ghost" size="icon" className="size-8" aria-label="Back to calendar">
            <ArrowLeft className="size-4" />
          </Button>
        </a>
        <div className="flex items-center gap-2">
          <Ticket className="size-5 text-primary" />
          <h1 className="text-lg font-semibold">Event Section</h1>
        </div>
        <div className="flex w-full items-center justify-between gap-2 sm:ml-auto sm:w-auto sm:justify-start">
          {/* Extraction method selector */}
          <div className="flex items-center rounded-md border border-border overflow-hidden text-xs">
            <button
              onClick={() => setExtractMethod("auto")}
              aria-pressed={extractMethod === "auto"}
              className={`px-2.5 py-2.5 sm:py-1.5 transition-colors ${
                extractMethod === "auto"
                  ? "bg-primary text-primary-foreground font-medium"
                  : "text-muted-foreground hover:text-foreground hover:bg-muted"
              }`}
              title="Use AI when available (uses quota)"
            >
              <Sparkles className="size-3 inline mr-1" />Auto
            </button>
            <button
              onClick={() => setExtractMethod("og-meta")}
              aria-pressed={extractMethod === "og-meta"}
              className={`px-2.5 py-2.5 sm:py-1.5 transition-colors ${
                extractMethod === "og-meta"
                  ? "bg-primary text-primary-foreground font-medium"
                  : "text-muted-foreground hover:text-foreground hover:bg-muted"
              }`}
              title="OG Meta only — free, no AI quota used"
            >
              OG Meta
            </button>
          </div>
          {quota && (
            <div className="hidden sm:flex flex-col items-end gap-0.5">
              <Badge
                variant={quota.remaining <= 10 ? "destructive" : "outline"}
                className="text-xs tabular-nums"
              >
                {quota.remaining}/{quota.limit} AI calls left
              </Badge>
              {quota.resetAt && (
                <span className="text-[10px] text-muted-foreground leading-none">
                  resets {new Date(quota.resetAt).toLocaleTimeString([], {
                    hour: "numeric",
                    minute: "2-digit",
                    timeZoneName: "short",
                  })}
                </span>
              )}
            </div>
          )}
          {ticket?.aiUsed && (
            <Badge variant="secondary" className="hidden sm:inline-flex text-xs font-mono">
              {ticket.aiUsed}
              {ticket.aiTokensUsed ? ` · ${ticket.aiTokensUsed.toLocaleString()}t` : ""}
            </Badge>
          )}
        </div>
      </header>

      {/* Body: nav (top bar on mobile, left sidebar on desktop) + main content */}
      <div className="flex flex-col md:flex-row flex-1 overflow-hidden">
        {/* Nav — horizontal scrollable strip on mobile, vertical sidebar on md+.
            Wrapped in a "relative" box (sized to the nav's own height) so the
            mobile scroll-fade can be positioned against it; "md:contents"
            makes the wrapper disappear from the desktop layout so <nav> sits
            directly in the flex row. "bg-background" is set explicitly on
            both the wrapper and the nav so the fade's "from-background" is
            guaranteed to match the strip's actual painted colour rather than
            relying on inheritance. */}
        <div className="relative shrink-0 bg-background md:contents">
          <nav
            ref={navRef}
            onScroll={checkNavScrollEnd}
            aria-label="Event section tabs"
            className="flex md:flex-col gap-1 overflow-x-auto md:overflow-x-visible border-b md:border-b-0 md:border-r shrink-0 bg-background p-2 pr-10 md:pr-2 md:w-52 md:space-y-0.5 snap-x snap-proximity md:snap-none"
          >
          <button
            onClick={() => handleSectionChange("import")}
            aria-current={section === "import" ? "page" : undefined}
            className={`shrink-0 snap-start whitespace-nowrap md:w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-sm transition-colors ${
              section === "import"
                ? "bg-primary/10 text-primary font-medium"
                : "text-muted-foreground hover:bg-muted hover:text-foreground"
            }`}
          >
            <Ticket className="size-4 shrink-0" />
            Import Event
          </button>
          <button
            onClick={() => handleSectionChange("classify")}
            aria-current={section === "classify" ? "page" : undefined}
            className={`shrink-0 snap-start whitespace-nowrap md:w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-sm transition-colors ${
              section === "classify"
                ? "bg-primary/10 text-primary font-medium"
                : "text-muted-foreground hover:bg-muted hover:text-foreground"
            }`}
          >
            <Tag className="size-4 shrink-0" />
            Category Detection
          </button>
          <button
            onClick={() => handleSectionChange("discounts")}
            aria-current={section === "discounts" ? "page" : undefined}
            className={`shrink-0 snap-start whitespace-nowrap md:w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-sm transition-colors ${
              section === "discounts"
                ? "bg-primary/10 text-primary font-medium"
                : "text-muted-foreground hover:bg-muted hover:text-foreground"
            }`}
          >
            <BadgePercent className="size-4 shrink-0" />
            Discount Sale
          </button>
          <button
            onClick={() => handleSectionChange("venues")}
            aria-current={section === "venues" ? "page" : undefined}
            className={`shrink-0 snap-start whitespace-nowrap md:w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-sm transition-colors ${
              section === "venues"
                ? "bg-primary/10 text-primary font-medium"
                : "text-muted-foreground hover:bg-muted hover:text-foreground"
            }`}
          >
            <MapPin className="size-4 shrink-0" />
            Venues
          </button>
          {WORLDCUP_ENABLED && (
          <button
            onClick={() => handleSectionChange("worldcup")}
            aria-current={section === "worldcup" ? "page" : undefined}
            className={`shrink-0 snap-start whitespace-nowrap md:w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-sm transition-colors ${
              section === "worldcup"
                ? "bg-primary/10 text-primary font-medium"
                : wcLive
                  ? "text-foreground font-medium hover:bg-muted"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground"
            }`}
          >
            <Trophy className={`size-4 shrink-0 ${wcLive ? "ec-trophy-shine text-primary" : ""}`} />
            World Cup
            {wcLive && (
              <span className="ml-auto inline-flex items-center gap-1 rounded-full bg-red-500/15 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-red-500">
                <span className="relative flex size-1.5">
                  <span className="absolute inline-flex size-full animate-ping rounded-full bg-red-500 opacity-75" />
                  <span className="relative inline-flex size-1.5 rounded-full bg-red-500" />
                </span>
                Live
              </span>
            )}
          </button>
          )}
          </nav>
          {/* Right-edge fade hinting there are more tabs to scroll to on mobile;
              hidden once scrolled to the end, and not rendered at all on md+
              where the nav is a vertical sidebar with no horizontal scroll. */}
          {!navScrolledToEnd && (
            <div
              data-testid="nav-scroll-fade"
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 right-0 w-12 bg-gradient-to-l from-background to-transparent md:hidden"
            />
          )}
        </div>

        {/* Main content */}
        <div className="flex-1 overflow-auto">
          {section === "venues" ? (
            <VenueSection />
          ) : section === "worldcup" && WORLDCUP_ENABLED ? (
            <WorldCupSection onQuotaUpdate={(q) => setQuota(q)} />
          ) : section === "discounts" ? (
            <DiscountSection onQuotaUpdate={(q) => setQuota(q)} />
          ) : section === "classify" ? (
            <div className="max-w-2xl mx-auto px-6 py-10 space-y-6">
              <div className="space-y-1">
                <h2 className="text-2xl font-bold flex items-center gap-2">
                  <Tag className="size-6" />
                  Event Category Detection
                </h2>
                <p className="text-muted-foreground text-sm">
                  Use AI to automatically classify your calendar events into categories
                  (Concert, Exhibition, Theatre, Anime, Pop-up store, etc.)
                </p>
              </div>

              {/* Current distribution */}
              {classifyCounts && classifyCounts.filter((c) => c.category).length > 0 && (
                <Card>
                  <CardHeader className="pb-3">
                    <CardTitle className="text-base">Current Category Distribution</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="flex flex-wrap gap-1.5">
                      {classifyCounts
                        .filter((c) => c.category)
                        .sort((a, b) => b.count - a.count)
                        .map((c) => (
                          <span
                            key={c.category}
                            className="inline-flex items-center gap-1 text-xs px-2 py-1 rounded-full bg-muted border border-border"
                          >
                            {CATEGORY_LABELS[c.category as EventCategory] ?? c.category}
                            <span className="font-semibold ml-0.5">{c.count}</span>
                          </span>
                        ))}
                      {classifyCounts.find((c) => !c.category) && (
                        <span className="inline-flex items-center gap-1 text-xs px-2 py-1 rounded-full bg-muted/50 border border-dashed border-border text-muted-foreground">
                          Unclassified <span className="font-semibold ml-0.5">{classifyCounts.find((c) => !c.category)?.count}</span>
                        </span>
                      )}
                    </div>
                  </CardContent>
                </Card>
              )}

              {/* Calendar selector */}
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-base">Select Calendars to Classify</CardTitle>
                  <CardDescription>
                    Choose which calendars to scan. <em>sale-ticket</em> is always excluded.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-2">
                  {classifyCalLoading ? (
                    <p className="text-sm text-muted-foreground">Loading calendars…</p>
                  ) : classifyCalError ? (
                    <div className="flex items-center justify-between gap-3 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2.5 text-sm">
                      <span className="flex items-center gap-1.5 text-destructive">
                        <AlertCircle className="size-4 shrink-0" />
                        Couldn&apos;t load calendars.
                      </span>
                      <Button variant="outline" size="sm" onClick={loadClassifyCalendars}>
                        <RefreshCw className="size-3.5 mr-1.5" />
                        Retry
                      </Button>
                    </div>
                  ) : classifyCalendars.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No calendars to classify yet.</p>
                  ) : (
                    <>
                      <div className="flex gap-3 text-xs mb-3">
                        <button
                          className="text-primary hover:underline"
                          onClick={() => setSelectedClassifyCalIds(new Set(classifyCalendars.map((c) => c.id)))}
                        >
                          Select all
                        </button>
                        <span className="text-muted-foreground">·</span>
                        <button
                          className="hover:underline text-muted-foreground"
                          onClick={() => setSelectedClassifyCalIds(new Set())}
                        >
                          Deselect all
                        </button>
                      </div>
                      {classifyCalendars.map((cal) => (
                        <label
                          key={cal.id}
                          className={`flex items-center gap-3 cursor-pointer rounded-md border px-3 py-2.5 transition-colors ${
                            selectedClassifyCalIds.has(cal.id)
                              ? "border-primary/50 bg-primary/5"
                              : "border-border hover:bg-muted/40"
                          }`}
                        >
                          <Checkbox
                            checked={selectedClassifyCalIds.has(cal.id)}
                            onCheckedChange={(checked) =>
                              setSelectedClassifyCalIds((prev) => {
                                const next = new Set(prev);
                                if (checked) next.add(cal.id);
                                else next.delete(cal.id);
                                return next;
                              })
                            }
                          />
                          <span
                            className="size-3 rounded-full shrink-0"
                            style={{ backgroundColor: cal.color }}
                          />
                          <span className="text-sm flex-1">{cal.name}</span>
                        </label>
                      ))}
                    </>
                  )}
                </CardContent>
              </Card>

              {/* Options + Run */}
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-base">Classification Options</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <label className="flex items-center gap-3 cursor-pointer">
                    <Checkbox
                      checked={classifyOnlyUnclassified}
                      onCheckedChange={(v) => setClassifyOnlyUnclassified(Boolean(v))}
                    />
                    <div>
                      <p className="text-sm font-medium">Skip already-processed events</p>
                      <p className="text-xs text-muted-foreground">Skip events that already have a category / location tag assigned</p>
                    </div>
                  </label>

                  {/* 3 action buttons */}
                  <div className="flex flex-wrap gap-2 pt-1">
                    {/* Classify Category */}
                    <Button
                      variant="default"
                      disabled={classifying || taggingLocation || selectedClassifyCalIds.size === 0}
                      onClick={async () => {
                        setClassifying(true);
                        setClassifyResult(null);
                        try {
                          const res = await fetch("/api/events/classify", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ onlyUnclassified: classifyOnlyUnclassified, calendarIds: [...selectedClassifyCalIds] }),
                          });
                          const data = await res.json();
                          setClassifyResult({ updated: data.updated ?? 0, total: data.total ?? 0, message: data.message ?? "Done." });
                          fetch("/api/events/classify").then((r) => r.json()).then((d) => { if (d.counts) setClassifyCounts(d.counts); }).catch(() => null);
                          if (data.updated > 0) toast.success(data.message);
                          else toast.info(data.message ?? "No events to classify.");
                        } catch { toast.error("Classification failed — check AI quota."); }
                        finally { setClassifying(false); }
                      }}
                    >
                      {classifying ? <><Loader2 className="size-4 mr-2 animate-spin" />Classifying…</> : <><Tag className="size-4 mr-2" />Classify Category</>}
                    </Button>

                    {/* Tag Location */}
                    <Button
                      variant="outline"
                      disabled={classifying || taggingLocation || selectedClassifyCalIds.size === 0}
                      onClick={async () => {
                        setTaggingLocation(true);
                        setLocationResult(null);
                        try {
                          const res = await fetch("/api/events/tag-location", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ onlyUntagged: classifyOnlyUnclassified, calendarIds: [...selectedClassifyCalIds] }),
                          });
                          const data = await res.json();
                          setLocationResult({ updated: data.updated ?? 0, total: data.total ?? 0, message: data.message ?? "Done." });
                          if (data.updated > 0) toast.success(data.message);
                          else toast.info(data.message ?? "No events needed tagging.");
                        } catch { toast.error("Location tagging failed."); }
                        finally { setTaggingLocation(false); }
                      }}
                    >
                      {taggingLocation ? <><Loader2 className="size-4 mr-2 animate-spin" />Tagging…</> : <><MapPin className="size-4 mr-2" />Tag Location</>}
                    </Button>

                    {/* Classify All */}
                    <Button
                      variant="secondary"
                      disabled={classifying || taggingLocation || selectedClassifyCalIds.size === 0}
                      onClick={async () => {
                        setClassifying(true);
                        setTaggingLocation(true);
                        setClassifyResult(null);
                        setLocationResult(null);
                        try {
                          const calIds = [...selectedClassifyCalIds];
                          const [catRes, locRes] = await Promise.all([
                            fetch("/api/events/classify", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ onlyUnclassified: classifyOnlyUnclassified, calendarIds: calIds }) }).then((r) => r.json()),
                            fetch("/api/events/tag-location", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ onlyUntagged: classifyOnlyUnclassified, calendarIds: calIds }) }).then((r) => r.json()),
                          ]);
                          setClassifyResult({ updated: catRes.updated ?? 0, total: catRes.total ?? 0, message: catRes.message ?? "Done." });
                          setLocationResult({ updated: locRes.updated ?? 0, total: locRes.total ?? 0, message: locRes.message ?? "Done." });
                          fetch("/api/events/classify").then((r) => r.json()).then((d) => { if (d.counts) setClassifyCounts(d.counts); }).catch(() => null);
                          toast.success(`Classified ${catRes.updated ?? 0} categories, tagged ${locRes.updated ?? 0} locations.`);
                        } catch { toast.error("Classify All failed."); }
                        finally { setClassifying(false); setTaggingLocation(false); }
                      }}
                    >
                      {(classifying || taggingLocation) ? <><Loader2 className="size-4 mr-2 animate-spin" />Running…</> : <><Sparkles className="size-4 mr-2" />Classify All</>}
                    </Button>
                  </div>

                  {/* Results */}
                  {classifyResult && (
                    <div className={`text-sm rounded-md px-3 py-2.5 ${
                      classifyResult.updated > 0
                        ? "bg-green-500/10 text-green-600 dark:text-green-400 border border-green-500/30"
                        : "bg-muted text-muted-foreground"
                    }`}>
                      {classifyResult.updated > 0 ? (
                        <span className="flex items-center gap-1.5"><CheckCircle2 className="size-4 shrink-0" /><strong>Category:</strong> {classifyResult.message}</span>
                      ) : (
                        <><strong>Category:</strong> {classifyResult.message}</>
                      )}
                    </div>
                  )}
                  {locationResult && (
                    <div className={`text-sm rounded-md px-3 py-2.5 ${
                      locationResult.updated > 0
                        ? "bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/30"
                        : "bg-muted text-muted-foreground"
                    }`}>
                      {locationResult.updated > 0 ? (
                        <span className="flex items-center gap-1.5"><CheckCircle2 className="size-4 shrink-0" /><strong>Location:</strong> {locationResult.message}</span>
                      ) : (
                        <><strong>Location:</strong> {locationResult.message}</>
                      )}
                    </div>
                  )}

                  <div className="text-xs text-muted-foreground space-y-1 pt-1 border-t border-border">
                    <p className="font-medium">Available categories:</p>
                    <div className="flex flex-wrap gap-1">
                      {EVENT_CATEGORIES.map((cat) => (
                        <span key={cat} className="bg-muted px-1.5 py-0.5 rounded text-[11px]">{CATEGORY_LABELS[cat]}</span>
                      ))}
                    </div>
                  </div>
                </CardContent>
              </Card>
            </div>
          ) : (
      <div className="max-w-2xl mx-auto px-6 py-10 space-y-6">
        {/* Intro */}
        <div className="space-y-1">
          <h2 className="text-2xl font-bold">Auto-import your tickets</h2>
          <p className="text-muted-foreground text-sm">
            Paste any event or ticket URL (Eventbrite, Ticketmaster, KKTIX, Accupass, etc.)
            and AI will extract the details and add it to the{" "}
            <span className="font-semibold text-foreground">Event Explorer</span> calendar.
            Scan the same URL again anytime to check for updates — price changes, new sale dates, etc.
          </p>
        </div>

        {/* URL Input */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Paste ticket URL</CardTitle>
            <CardDescription>
              Scan once to import · scan again to check for updates.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex gap-2">
              <Input
                type="url"
                placeholder="https://timable.com/hk/zh/event/…"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && status === "idle" && handleScrape()}
                disabled={isLoading}
                className="flex-1"
              />
              <Button
                onClick={handleScrape}
                disabled={!url.trim() || isLoading || status === "done"}
              >
                {status === "scraping" ? (
                  <><Loader2 className="size-4 mr-2 animate-spin" />Scanning…</>
                ) : status === "checking" ? (
                  <><Loader2 className="size-4 mr-2 animate-spin" />Checking…</>
                ) : (
                  <><RefreshCw className="size-4 mr-2" />Scan</>
                )}
              </Button>
              {(status === "scraping" || status === "checking") && (
                <Button variant="outline" onClick={handleCancelScrape}>
                  <XCircle className="size-4 mr-2" />
                  Cancel
                </Button>
              )}
            </div>

            {/* Supported sites hint */}
            <p className="text-xs text-muted-foreground">
              Works best with: Eventbrite · Ticketmaster · KKTIX · Accupass · Meetup · Lu.ma ·
              any site with proper Open Graph or Schema.org markup
            </p>
          </CardContent>
        </Card>

        {/* Error */}
        {status === "error" && (
          <Card className="border-destructive/50 bg-destructive/5">
            <CardContent className="flex items-start gap-3 pt-4">
              <AlertCircle className="size-5 text-destructive shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="text-sm font-medium text-destructive">Could not extract ticket info</p>
                <p className="text-xs text-muted-foreground">{errorMsg}</p>
                <div className="flex gap-2 mt-2">
                  <Button variant="default" size="sm" onClick={handleScrape}>
                    <RefreshCw className="size-3.5 mr-1.5" />
                    Retry
                  </Button>
                  <Button variant="outline" size="sm" onClick={handleReset}>
                    Try another URL
                  </Button>
                </div>
              </div>
            </CardContent>
          </Card>
        )}

        {/* ── DIFF VIEW — existing event has changes ── */}
        {status === "diff" && ticket && diffResult && (
          <Card className="border-primary/40">
            <CardHeader className="pb-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <CardTitle className="text-base leading-snug">{ticket.title}</CardTitle>
                  <CardDescription className="mt-1">
                    Already in your calendar.{" "}
                    <span className="font-semibold text-foreground">
                      {diffResult.changes.length} change{diffResult.changes.length > 1 ? "s" : ""}
                    </span>{" "}
                    detected — tick what you want to apply.
                  </CardDescription>
                </div>
                <a href={ticket.sourceUrl} target="_blank" rel="noopener noreferrer" className="shrink-0">
                  <Button variant="ghost" size="icon" className="size-7" aria-label="Open ticket source in a new tab">
                    <ExternalLink className="size-3.5" />
                  </Button>
                </a>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {/* Static context — show date/venue even when they haven't changed */}
              {(diffResult.storedDate || diffResult.storedVenue) && (
                <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm bg-muted/40 rounded-md px-3 py-2.5">
                  {diffResult.storedDate && (
                    <div>
                      <p className="text-xs text-muted-foreground">Date 日期</p>
                      <p className="font-medium">{dateRange(diffResult.storedDate, ticket.endDate)}</p>
                    </div>
                  )}
                  {diffResult.storedTime && (
                    <div>
                      <p className="text-xs text-muted-foreground">Time 時間</p>
                      <p className="font-medium">{diffResult.storedTime}</p>
                    </div>
                  )}
                  {diffResult.storedVenue && (
                    <div className="col-span-2">
                      <p className="text-xs text-muted-foreground">Venue 場地</p>
                      <p className="font-medium">{diffResult.storedVenue}</p>
                      <VenueSeatMapHint
                        venueText={ticket.venue ?? ticket.location}
                        onViewSeatMap={() => handleSectionChange("venues")}
                      />
                    </div>
                  )}
                  {diffResult.storedSaleWindows?.length > 0 && (
                    <div className="col-span-2">
                      <p className="text-xs text-muted-foreground">Sale Windows 售票時段</p>
                      {diffResult.storedSaleWindows.map((w) => (
                        <p key={w.label} className="font-medium text-xs">
                          <span className="text-muted-foreground">{w.label}:</span> {w.date} {w.time}
                        </p>
                      ))}
                    </div>
                  )}
                </div>
              )}
              <DiffTable changes={diffResult.changes} selected={selectedFields} onToggle={toggleField} />
              {missingSlotsPanel}

              <div className="flex gap-3 text-xs text-muted-foreground">
                <button onClick={() => setSelectedFields(new Set(diffResult.changes.map((c) => c.field)))} className="text-primary hover:underline">
                  Select all
                </button>
                <span>·</span>
                <button onClick={() => setSelectedFields(new Set())} className="hover:underline">
                  Deselect all
                </button>
              </div>

              <div className="flex gap-2">
                <Button onClick={handleApplyUpdates} disabled={selectedFields.size === 0} className="flex-1">
                  <CheckCircle2 className="size-4 mr-2" />
                  Apply {selectedFields.size > 0 ? `${selectedFields.size} ` : ""}update{selectedFields.size !== 1 ? "s" : ""}
                </Button>
                {diffResult.eventId && (
                  <a href={`/calendar?event=${diffResult.eventId}${diffResult.storedDate ? `&date=${diffResult.storedDate}` : ""}`}>
                    <Button variant="outline">View event</Button>
                  </a>
                )}
                <Button variant="outline" onClick={handleReset}>Cancel</Button>
              </div>
            </CardContent>
          </Card>
        )}

        {/* No changes detected — show basic event info */}
        {diffResult?.hasExisting && !diffResult.hasChanges && status === "scraped" && ticket && (
          <Card className="border-green-500/30 bg-green-500/5">
            <CardContent className="space-y-3 pt-4 pb-4">
              <div className="flex items-center gap-2 text-sm font-medium text-green-600 dark:text-green-400">
                <CheckCircle2 className="size-4 shrink-0" />
                {missingSlotsPanel ? "Already in your calendar — some performances are missing" : "Already in your calendar — up to date"}
              </div>
              {missingSlotsPanel}
              {ticket.imageUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={ticket.imageUrl} alt={ticket.title} className="w-full h-28 object-cover rounded-md" />
              )}
              <p className="text-sm font-semibold">{ticket.title}</p>
              <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                {ticket.date && (
                  <div>
                    <p className="text-xs text-muted-foreground">Date</p>
                    <p className="font-medium">{dateRange(ticket.date, ticket.endDate)}</p>
                  </div>
                )}
                {ticket.time && (
                  <div>
                    <p className="text-xs text-muted-foreground">Time</p>
                    <p className="font-medium">{ticket.time}</p>
                  </div>
                )}
                {ticket.venue && (
                  <div className="col-span-2">
                    <p className="text-xs text-muted-foreground">Venue 場地</p>
                    <p className="font-medium">{ticket.venue}</p>
                    <VenueSeatMapHint
                      venueText={ticket.venue ?? ticket.location}
                      onViewSeatMap={() => handleSectionChange("venues")}
                    />
                  </div>
                )}
                {ticket.ticketPrices?.length ? (
                  <div className="col-span-2">
                    <p className="text-xs text-muted-foreground">Ticket Prices 門票票價</p>
                    <p className="font-medium">{ticket.ticketPrices.join(" / ")}</p>
                  </div>
                ) : null}
                {(ticket.saleDates?.length ? ticket.saleDates : [
                  ...(ticket.saleFirstDate ? [{ date: ticket.saleFirstDate, time: null, label: "Fan Presale" }] : []),
                  ...(ticket.saleDate ? [{ date: ticket.saleDate, time: null, label: "Public Sale" }] : []),
                ]).map((w, i) => (
                  <div key={i} className="col-span-2">
                    <p className="text-xs text-muted-foreground">{w.label}</p>
                    <p className="font-medium">{w.date}{w.time ? " " + w.time : ""}</p>
                  </div>
                ))}
                {ticket.ticketPlatforms?.length ? (
                  <div className="col-span-2">
                    <p className="text-xs text-muted-foreground">Platforms 售票平台</p>
                    <p className="font-medium">{ticket.ticketPlatforms.join(", ")}</p>
                  </div>
                ) : null}
              </div>
              <div className="flex items-center justify-between gap-2 pt-1">
                <a
                  href={ticket.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-1.5 text-xs text-primary hover:underline truncate"
                >
                  <ExternalLink className="size-3 shrink-0" />
                  Ticket link
                </a>
                <div className="flex shrink-0 items-center gap-2">
                  {diffResult.eventId && (
                    // Deep-links to the stored event: opens its modal with the calendar on its date.
                    <a
                      href={`/calendar?event=${diffResult.eventId}${diffResult.storedDate ? `&date=${diffResult.storedDate}` : ""}`}
                    >
                      <Button size="sm">View event</Button>
                    </a>
                  )}
                  <Button variant="outline" size="sm" onClick={handleReset}>Scan another URL</Button>
                </div>
              </div>
            </CardContent>
          </Card>
        )}

        {/* Updating in progress */}
        {status === "updating" && (
          <Card>
            <CardContent className="flex items-center gap-3 pt-4 pb-4">
              <Loader2 className="size-5 animate-spin text-primary shrink-0" />
              <p className="text-sm">Applying updates…</p>
            </CardContent>
          </Card>
        )}

        {/* Scraped preview — editable so user can correct any field before adding */}
        {(status === "scraped" || status === "adding") && ticket && !diffResult?.hasExisting && (
          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <CardTitle className="text-sm font-medium text-muted-foreground">Review &amp; adjust before adding</CardTitle>
                  <CardDescription className="text-xs mt-0.5 flex items-center flex-wrap gap-1.5">
                    <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-xs font-medium ${
                      ticket.aiError
                        ? "bg-amber-500/15 text-amber-600 dark:text-amber-400"
                        : ticket.aiUsed.startsWith("og-meta")
                        ? "bg-muted text-muted-foreground"
                        : "bg-primary/10 text-primary"
                    }`}>
                      {ticket.aiError ? "⚠" : ticket.aiUsed.startsWith("og-meta") ? "📄" : "✦"}&nbsp;{ticket.aiUsed}
                    </span>
                    {ticket.aiError ? (
                      <span className="text-amber-500" title={ticket.aiError}>AI error — using OG-meta fallback</span>
                    ) : (
                      <span className="text-muted-foreground">edit any field if wrong</span>
                    )}
                  </CardDescription>
                </div>
                <a href={ticket.sourceUrl} target="_blank" rel="noopener noreferrer" className="shrink-0">
                  <Button variant="ghost" size="icon" className="size-7" aria-label="Open ticket source in a new tab">
                    <ExternalLink className="size-3.5" />
                  </Button>
                </a>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              {/* Duplicate warning — when a similar event already exists on the same day */}
              {ticket.duplicateCandidates && ticket.duplicateCandidates.length > 0 && (
                <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-sm space-y-2">
                  <p className="font-medium text-amber-600 dark:text-amber-400 flex items-center gap-1.5">
                    <AlertCircle className="size-3.5 shrink-0" />
                    Similar event{ticket.duplicateCandidates.length > 1 ? "s" : ""} already in your calendar
                  </p>
                  {ticket.duplicateCandidates.map((c) => (
                    <label
                      key={c.id}
                      className={`flex items-start gap-2.5 cursor-pointer rounded-md border px-3 py-2 transition-colors ${
                        mergeTarget === c.id
                          ? "border-amber-500/60 bg-amber-500/10"
                          : "border-transparent hover:bg-amber-500/10"
                      }`}
                    >
                      <Checkbox
                        checked={mergeTarget === c.id}
                        onCheckedChange={(checked) =>
                          setMergeTarget(checked ? c.id : null)
                        }
                        className="mt-0.5 shrink-0"
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-medium truncate">{c.title}</p>
                        {c.location && <p className="text-xs text-muted-foreground truncate">{c.location}</p>}
                        {c.similarityScore > 0 && (
                          <p className="text-[10px] text-muted-foreground mt-0.5">
                            {Math.round(c.similarityScore * 100)}% match
                          </p>
                        )}
                      </div>
                    </label>
                  ))}
                  <p className="text-xs text-muted-foreground">
                    {mergeTarget
                      ? "Checked: clicking the button below will merge info into the existing event."
                      : "Tick an event above to merge this URL into it, or ignore to add as a new event."}
                  </p>
                </div>
              )}

              {ticket.imageUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={ticket.imageUrl}
                  alt={ticket.title}
                  className="w-full h-32 object-cover rounded-md"
                />
              )}

              {/* Slot picker — shown when scraper found multiple distinct timeslots */}
              {slots.length > 1 && (
                <div>
                  <label className="text-xs text-muted-foreground font-medium uppercase tracking-wide block mb-1.5">
                    Performance Slots ({selectedSlots.size}/{slots.length} selected)
                  </label>
                  <div className="space-y-1.5">
                    {slots.map((slot, i) => (
                      <label
                        key={i}
                        className={`flex items-center gap-2.5 cursor-pointer rounded-md border px-3 py-2 text-sm transition-colors ${
                          selectedSlots.has(i) ? "border-primary/50 bg-primary/5" : "border-border hover:bg-muted/40"
                        }`}
                      >
                        <Checkbox
                          checked={selectedSlots.has(i)}
                          onCheckedChange={(checked) =>
                            setSelectedSlots((prev) => {
                              const next = new Set(prev);
                              checked ? next.add(i) : next.delete(i);
                              return next;
                            })
                          }
                        />
                        <span>{slot.label}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              {/* Venue run picker — shown when scraper detected a multi-venue touring event */}
              {venueRuns.length > 1 && (
                <div>
                  <label className="text-xs text-muted-foreground font-medium uppercase tracking-wide block mb-1.5">
                    Venue Runs ({selectedVenueRuns.size}/{venueRuns.length} selected)
                  </label>
                  <div className="space-y-1.5">
                    {venueRuns.map((run, i) => (
                      <label
                        key={i}
                        className={`flex items-center gap-2.5 cursor-pointer rounded-md border px-3 py-2 text-sm transition-colors ${
                          selectedVenueRuns.has(i) ? "border-primary/50 bg-primary/5" : "border-border hover:bg-muted/40"
                        }`}
                      >
                        <Checkbox
                          checked={selectedVenueRuns.has(i)}
                          onCheckedChange={(checked) =>
                            setSelectedVenueRuns((prev) => {
                              const next = new Set(prev);
                              checked ? next.add(i) : next.delete(i);
                              return next;
                            })
                          }
                        />
                        <span>{run.label}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              {/* Editable fields */}
              <div className="space-y-2.5">
                <div>
                  <label className="text-xs text-muted-foreground font-medium uppercase tracking-wide block mb-1">Title</label>
                  <Input
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    placeholder="Event title"
                    disabled={status === "adding"}
                  />
                </div>
                <div className={`grid grid-cols-2 gap-2 ${slots.length > 1 || venueRuns.length > 1 ? "hidden" : ""}`}>
                  <div>
                    <label className="text-xs text-muted-foreground font-medium uppercase tracking-wide block mb-1">Start Date</label>
                    <Input
                      value={editDate}
                      onChange={(e) => setEditDate(e.target.value)}
                      placeholder="e.g. 2026-07-18"
                      disabled={status === "adding"}
                    />
                  </div>
                  <div>
                    <label className="text-xs text-muted-foreground font-medium uppercase tracking-wide block mb-1">Start Time</label>
                    <Input
                      value={editTime}
                      onChange={(e) => setEditTime(e.target.value)}
                      placeholder="e.g. 20:00"
                      disabled={status === "adding"}
                    />
                  </div>
                  <div>
                    <label className="text-xs text-muted-foreground font-medium uppercase tracking-wide block mb-1">End Date</label>
                    <Input
                      value={editEndDate}
                      onChange={(e) => setEditEndDate(e.target.value)}
                      placeholder="e.g. 2026-07-18"
                      disabled={status === "adding"}
                    />
                  </div>
                  <div>
                    <label className="text-xs text-muted-foreground font-medium uppercase tracking-wide block mb-1">End Time</label>
                    <Input
                      value={editEndTime}
                      onChange={(e) => setEditEndTime(e.target.value)}
                      placeholder="e.g. 22:00"
                      disabled={status === "adding"}
                    />
                  </div>
                </div>
                <div className={venueRuns.length > 1 ? "hidden" : ""}>
                  <label className="text-xs text-muted-foreground font-medium uppercase tracking-wide block mb-1">Venue</label>
                  <Input
                    value={editVenue}
                    onChange={(e) => setEditVenue(e.target.value)}
                    placeholder="Venue name"
                    disabled={status === "adding"}
                  />
                  <VenueSeatMapHint
                    venueText={editVenue.trim() || ticket.location}
                    onViewSeatMap={() => handleSectionChange("venues")}
                  />
                </div>
                <div>
                  <label className="text-xs text-muted-foreground font-medium uppercase tracking-wide block mb-1">Artist 演出者</label>
                  <Input
                    value={editArtist}
                    onChange={(e) => setEditArtist(e.target.value)}
                    placeholder="e.g. Bruno Mars (optional)"
                    disabled={status === "adding"}
                  />
                </div>
                <div>
                  <label className="text-xs text-muted-foreground font-medium uppercase tracking-wide block mb-1">Category</label>
                  <Select
                    value={editCategory || "_none"}
                    onValueChange={(v) => setEditCategory(v === "_none" ? "" : v as EventCategory)}
                    disabled={status === "adding"}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue placeholder="Select category…">
                        {editCategory ? CATEGORY_LABELS[editCategory as EventCategory] : "Select category…"}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="_none">— No category —</SelectItem>
                      {EVENT_CATEGORIES.map((cat) => (
                        <SelectItem key={cat} value={cat}>{CATEGORY_LABELS[cat]}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {ticket.description && (
                <div>
                  <p className="text-xs text-muted-foreground font-medium uppercase tracking-wide mb-1">Description</p>
                  <p className="text-sm text-muted-foreground line-clamp-3">{ticket.description}</p>
                </div>
              )}

              {/* Ticket-specific info */}
              {ticket.ticketPrices && ticket.ticketPrices.length > 0 && (
                <div>
                  <p className="text-xs text-muted-foreground font-medium uppercase tracking-wide mb-1">
                    Ticket Prices 門票票價
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {ticket.ticketPrices.map((price) => (
                      <span
                        key={price}
                        className="inline-block bg-orange-100 dark:bg-orange-900/30 text-orange-700 dark:text-orange-300 text-xs font-semibold px-2 py-0.5 rounded"
                      >
                        {price}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {ticket.ticketPlatforms && ticket.ticketPlatforms.length > 0 && (
                <div>
                  <p className="text-xs text-muted-foreground font-medium uppercase tracking-wide mb-1">
                    Platforms 售票平台
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {ticket.ticketPlatforms.map((platform) => (
                      <span key={platform} className="inline-block bg-primary/10 text-primary text-xs font-medium px-2 py-0.5 rounded">
                        {platform}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {(ticket.saleDates?.length ? ticket.saleDates : [
                ...(ticket.saleFirstDate ? [{ date: ticket.saleFirstDate, time: null, label: "Fan Presale 會員優先購票" }] : []),
                ...(ticket.saleDate ? [{ date: ticket.saleDate, time: null, label: "Public Sale 公開發售" }] : []),
              ] as NonNullable<ScrapedTicket["saleDates"]>).map((w, i) => (
                <div key={i}>
                  <p className="text-xs text-muted-foreground font-medium uppercase tracking-wide mb-1">
                    {w.label}
                  </p>
                  <p className="text-sm">
                    {w.date}{w.time ? " " + w.time : ""}
                    {w.endDate ? ` – ${w.endDate}${w.endTime ? " " + w.endTime : ""}` : ""}
                  </p>
                </div>
              ))}

              {/* Calendar picker — only shown when 2+ options exist */}
              {status === "scraped" && calendarOptions && calendarOptions.eventReminders.length >= 2 && (
                <div className="space-y-2 pt-1">
                  <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Save event to</p>
                  <div className="flex flex-col gap-1.5">
                    {calendarOptions.eventReminders.map((opt) => (
                      <button
                        key={opt.id}
                        onClick={() => setSelectedEventCalId(opt.id)}
                        className={`flex items-center gap-2 rounded-md border px-3 py-2 text-sm text-left transition-colors ${
                          selectedEventCalId === opt.id
                            ? "border-primary bg-primary/10 ring-1 ring-primary"
                            : "border-border hover:border-primary/50"
                        }`}
                      >
                        <span className="size-2.5 rounded-full shrink-0" style={{ backgroundColor: opt.color }} />
                        <span className="flex-1 truncate">
                          {opt.name}{opt.isOwn ? " (yourself)" : opt.ownerName ? ` — ${opt.ownerName}` : ""}
                        </span>
                        {!opt.isOwn && (
                          <span className="text-[10px] text-muted-foreground border border-border rounded px-1">collaborative</span>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Sale calendar picker */}
              {status === "scraped" && calendarOptions && calendarOptions.saleTicket.length >= 2 && (ticket.saleDates?.length || ticket.saleDate || ticket.saleFirstDate) && (
                <div className="space-y-2 pt-1">
                  <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Save sale reminders to</p>
                  <div className="flex flex-col gap-1.5">
                    {calendarOptions.saleTicket.map((opt) => (
                      <button
                        key={opt.id}
                        onClick={() => setSelectedSaleCalId(opt.id)}
                        className={`flex items-center gap-2 rounded-md border px-3 py-2 text-sm text-left transition-colors ${
                          selectedSaleCalId === opt.id
                            ? "border-primary bg-primary/10 ring-1 ring-primary"
                            : "border-border hover:border-primary/50"
                        }`}
                      >
                        <span className="size-2.5 rounded-full shrink-0" style={{ backgroundColor: opt.color }} />
                        <span className="flex-1 truncate">
                          {opt.name}{opt.isOwn ? " (yourself)" : opt.ownerName ? ` — ${opt.ownerName}` : ""}
                        </span>
                        {!opt.isOwn && (
                          <span className="text-[10px] text-muted-foreground border border-border rounded px-1">collaborative</span>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Actions */}
              {status === "scraped" && (
                <div className="flex gap-2 pt-2">
                  {mergeTarget ? (
                    <Button
                      onClick={() => handleMerge(mergeTarget)}
                      className="flex-1"
                      disabled={merging}
                    >
                      {merging ? <Loader2 className="size-4 mr-2 animate-spin" /> : <RefreshCw className="size-4 mr-2" />}
                      Update existing event
                    </Button>
                  ) : (
                    <Button
                      onClick={handleAddToCalendar}
                      className="flex-1"
                      disabled={(slots.length > 1 && selectedSlots.size === 0) || (venueRuns.length > 1 && selectedVenueRuns.size === 0)}
                    >
                      <CalendarPlus className="size-4 mr-2" />
                      {venueRuns.length > 1
                        ? `Add ${selectedVenueRuns.size} venue run${selectedVenueRuns.size !== 1 ? "s" : ""}`
                        : slots.length > 1
                        ? `Add ${selectedSlots.size} slot${selectedSlots.size !== 1 ? "s" : ""}`
                        : "Add to Event Explorer"}
                    </Button>
                  )}
                  <Button variant="outline" onClick={handleReset}>Clear</Button>
                </div>
              )}

              {status === "adding" && (
                <Button disabled className="w-full">
                  <Loader2 className="size-4 mr-2 animate-spin" />
                  Adding to calendar…
                </Button>
              )}
            </CardContent>
          </Card>
        )}

        {/* Done */}
        {status === "done" && (
          <Card
            className="border-green-500/30 bg-green-500/5"
            onPointerEnter={pauseAutoReset}
            onPointerLeave={resumeAutoReset}
            onFocus={pauseAutoReset}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) resumeAutoReset();
            }}
          >
            <CardContent className="space-y-3 pt-4">
              <div className="flex items-center gap-2 text-sm text-green-600 dark:text-green-400">
                <CheckCircle2 className="size-4" />
                Saved to <span className="font-semibold">{addedCalendarName}</span>
              </div>
              <div className="flex gap-2">
                {/* Hard reload so new Event Explorer / sale-ticket calendars appear in sidebar.
                    Deep-links to the created event: opens its modal with the calendar on its month. */}
                <a
                  href={addedEvent ? `/calendar?event=${addedEvent.id}&date=${addedEvent.start.slice(0, 10)}` : "/calendar"}
                  className="flex-1"
                >
                  <Button variant="outline" className="w-full">View calendar</Button>
                </a>
                <Button variant="outline" onClick={handleReset}>Add another</Button>
              </div>
            </CardContent>
          </Card>
        )}

        {/* AI provider info */}
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer hover:text-foreground transition-colors">
            Which AI is used for extraction?
          </summary>
          <div className="mt-2 space-y-1 pl-2 border-l border-border">
            <p>The server checks for these env vars in order:</p>
            <ol className="list-decimal list-inside space-y-1 mt-1">
              <li>
                <code className="bg-muted px-1 rounded">OPENCODE_API_KEY</code> — OpenCode
                models (primary; see{" "}
                <a href="https://opencode.ai" target="_blank" rel="noopener noreferrer" className="underline">
                  opencode.ai
                </a>
                )
              </li>
              <li>
                <code className="bg-muted px-1 rounded">GEMINI_API_KEY</code> — Google Gemini
                (fallback; free tier at{" "}
                <a href="https://aistudio.google.com" target="_blank" rel="noopener noreferrer" className="underline">
                  aistudio.google.com
                </a>
                )
              </li>
              <li>
                <code className="bg-muted px-1 rounded">GITHUB_TOKEN</code> — GitHub Copilot
                Chat API (uses your existing Copilot subscription)
              </li>
              <li>
                <code className="bg-muted px-1 rounded">GROQ_API_KEY</code> — Groq / Llama 3
                (free tier at{" "}
                <a href="https://console.groq.com" target="_blank" rel="noopener noreferrer" className="underline">
                  console.groq.com
                </a>
                )
              </li>
              <li>
                <span className="font-medium">OG / Schema fallback</span> — no key needed, reads
                meta tags & JSON-LD (works for most major platforms)
              </li>
            </ol>
          </div>
        </details>
      </div>
          )}
        </div>
      </div>
    </div>
  );
}
