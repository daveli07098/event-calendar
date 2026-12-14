"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { SALE_TICKET_CALENDAR_NAME } from "@/lib/calendar-names";
import { CATEGORY_LABELS, EVENT_CATEGORIES, type EventCategory } from "@/types";

/**
 * Quick filter selection. Semantics (applied by CalendarView's passesFilters):
 * - category chips narrow Event Explorer events ONLY: nothing selected → every
 *   Explorer event passes; otherwise a non-sale Explorer event passes when its
 *   category is in `categories`. Personal-calendar events are never hidden by
 *   category chips, and neither are ticket sales;
 * - the Ticket sales chip is a plain visibility toggle for ticket sales, on by
 *   default (`hideSales: false`). Turning it off hides every sale.
 * Bookmarked events (Event Reminder) bypass this filter in CalendarView.
 */
export interface QuickFilterState {
  categories: EventCategory[];
  /** True when the user switched the Ticket sales chip off. Default false = sales shown. */
  hideSales: boolean;
}

export interface QuickFilterCounts {
  categories: Partial<Record<EventCategory, number>>;
  sales: number;
}

export const QUICK_FILTER_STORAGE_KEY = "ec-quick-filter";
/** Older single-category filter, seeded once into the quick filter. */
const LEGACY_FILTERS_KEY = "calendar.filters";

export const EMPTY_QUICK_FILTER: QuickFilterState = { categories: [], hideSales: false };

/** The legacy "ticket" category duplicates the Ticket sales chip, so it folds into it. */
const SALE_CATEGORY: EventCategory = "ticket";
const CHIP_CATEGORIES = EVENT_CATEGORIES.filter((c) => c !== SALE_CATEGORY);

const isCategory = (v: unknown): v is EventCategory =>
  typeof v === "string" && (EVENT_CATEGORIES as readonly string[]).includes(v);

export function isQuickFilterActive(f: QuickFilterState): boolean {
  return f.hideSales || f.categories.length > 0;
}

/** A ticket sale = an event in the sale-ticket calendar, or the legacy "ticket" category. */
export function isSaleEvent(calendarName: string | null | undefined, category: string | null | undefined): boolean {
  return calendarName === SALE_TICKET_CALENDAR_NAME || category === SALE_CATEGORY;
}

/**
 * `isExplorer` = the event lives in the Event Explorer calendar. Omitted means
 * true (category chips apply); pass false for personal calendars, which only
 * the sales toggle can affect (legacy "ticket"-category rows count as sales).
 */
export function matchesQuickFilter(
  f: QuickFilterState,
  e: { category?: string | null; isSale: boolean; isExplorer?: boolean },
): boolean {
  if (e.isSale) return !f.hideSales;
  if (e.isExplorer === false || f.categories.length === 0) return true;
  return isCategory(e.category) && f.categories.includes(e.category);
}

/**
 * Validates stored JSON; anything malformed yields null (caller keeps defaults).
 * The old `sales: boolean` field ("show only sales" under the previous
 * semantics) is ignored: sales are visible unless `hideSales` is stored.
 */
export function parseQuickFilter(raw: string | null): QuickFilterState | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as { categories?: unknown; hideSales?: unknown };
    if (!v || typeof v !== "object") return null;
    const categories = Array.isArray(v.categories)
      ? [...new Set(v.categories.filter(isCategory).filter((c) => c !== SALE_CATEGORY))]
      : [];
    return { categories, hideSales: v.hideSales === true };
  } catch {
    return null;
  }
}

/**
 * Quick filter state persisted in localStorage. Starts empty on both server and
 * client (hydration-safe) and restores after mount; writes are gated on the
 * restore so it can't clobber storage first. `restore: false` skips the restore
 * (e.g. Explorer calendar hidden) but still persists later changes.
 */
export function useQuickFilter(restore = true) {
  const [filter, setFilter] = useState<QuickFilterState>(EMPTY_QUICK_FILTER);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (restore) {
      try {
        let restored = parseQuickFilter(localStorage.getItem(QUICK_FILTER_STORAGE_KEY));
        if (!restored) {
          // One-time migration from the sidebar's single category filter.
          const legacy = JSON.parse(localStorage.getItem(LEGACY_FILTERS_KEY) ?? "null") as { category?: unknown } | null;
          // The legacy "ticket" category maps to the default (sales are shown).
          if (legacy && isCategory(legacy.category) && legacy.category !== SALE_CATEGORY) {
            restored = { categories: [legacy.category], hideSales: false };
          }
        }
        // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time restore on mount
        if (restored) setFilter(restored);
      } catch { /* corrupt/blocked storage → stay unfiltered */ }
    }
    setLoaded(true);
    // Restore once on mount only.
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!loaded) return;
    try {
      localStorage.setItem(QUICK_FILTER_STORAGE_KEY, JSON.stringify(filter));
    } catch { /* storage unavailable — non-fatal */ }
  }, [loaded, filter]);

  return [filter, setFilter] as const;
}

function splitLabel(cat: EventCategory): { emoji: string; text: string } {
  const label = CATEGORY_LABELS[cat];
  const i = label.indexOf(" ");
  return { emoji: label.slice(0, i), text: label.slice(i + 1) };
}

const chipBase =
  "inline-flex shrink-0 snap-start items-center gap-1.5 whitespace-nowrap rounded-full border px-3 h-10 sm:h-8 text-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background";
const chipClass = (active: boolean) =>
  cn(
    chipBase,
    active
      ? "bg-primary text-primary-foreground border-primary"
      : "border-border bg-background text-foreground hover:bg-accent",
  );

const FADE = "24px";

interface QuickFilterBarProps {
  value: QuickFilterState;
  onChange: (next: QuickFilterState) => void;
  /** Upcoming Event Explorer counts; categories with 0 (and not selected) are
   *  hidden. The Ticket sales chip is always shown. */
  counts: QuickFilterCounts;
  className?: string;
}

/** One horizontally scrolling row of filter chips above the calendar. */
export function QuickFilterBar({ value, onChange, counts, className }: QuickFilterBarProps) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [fade, setFade] = useState({ start: false, end: false });
  const active = isQuickFilterActive(value);

  const updateFade = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    const start = el.scrollLeft > 1;
    const end = max - el.scrollLeft > 1;
    setFade((prev) => (prev.start === start && prev.end === end ? prev : { start, end }));
  }, []);

  useEffect(() => {
    updateFade();
    const el = scrollerRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(updateFade);
    ro.observe(el);
    return () => ro.disconnect();
  }, [updateFade]);

  // Chips appear/disappear as counts load — recheck overflow after each render.
  useEffect(updateFade);

  const toggleCategory = (cat: EventCategory) =>
    onChange({
      ...value,
      categories: value.categories.includes(cat)
        ? value.categories.filter((c) => c !== cat)
        : [...value.categories, cat],
    });

  const categoryCount = (cat: EventCategory) => counts.categories[cat] ?? 0;
  const categories = CHIP_CATEGORIES
    .filter((cat) => categoryCount(cat) > 0 || value.categories.includes(cat))
    .sort((a, b) => categoryCount(b) - categoryCount(a));

  const mask =
    fade.start || fade.end
      ? `linear-gradient(to right, ${fade.start ? "transparent" : "#000"}, #000 ${fade.start ? FADE : "0px"}, #000 calc(100% - ${fade.end ? FADE : "0px"}), ${fade.end ? "transparent" : "#000"})`
      : undefined;

  return (
    <div
      ref={scrollerRef}
      role="group"
      aria-label="Quick filters"
      onScroll={updateFade}
      style={mask ? { maskImage: mask, WebkitMaskImage: mask } : undefined}
      className={cn(
        "flex min-w-0 max-w-full items-center gap-1.5 overflow-x-auto overscroll-x-contain snap-x snap-proximity",
        "[scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
        className,
      )}
    >
      {active && (
        <button
          type="button"
          onClick={() => onChange(EMPTY_QUICK_FILTER)}
          aria-label="Clear quick filters"
          className={cn(chipBase, "border-dashed border-border text-muted-foreground hover:bg-accent hover:text-foreground")}
        >
          <X className="size-3.5" aria-hidden="true" />
          Clear
        </button>
      )}
      <button
        type="button"
        aria-pressed={!active}
        onClick={() => onChange(EMPTY_QUICK_FILTER)}
        className={chipClass(!active)}
      >
        All
      </button>
      {/* Always shown: counts are upcoming-only, but the filter also applies
          to past months, so a 0 must not make sales unhideable. Pressed =
          sales visible (the default); category chips never hide sales. */}
      <button
        type="button"
        aria-pressed={!value.hideSales}
        title={value.hideSales ? "Show ticket sales" : "Hide ticket sales"}
        onClick={() => onChange({ ...value, hideSales: !value.hideSales })}
        className={chipClass(!value.hideSales)}
      >
        <span aria-hidden="true">🎫</span>
        Ticket sales
        <span className="opacity-70 tabular-nums">{counts.sales}</span>
      </button>
      {categories.map((cat) => {
        const { emoji, text } = splitLabel(cat);
        const on = value.categories.includes(cat);
        return (
          <button
            key={cat}
            type="button"
            aria-pressed={on}
            onClick={() => toggleCategory(cat)}
            className={chipClass(on)}
          >
            <span aria-hidden="true">{emoji}</span>
            {text}
            <span className="opacity-70 tabular-nums">{categoryCount(cat)}</span>
          </button>
        );
      })}
    </div>
  );
}
