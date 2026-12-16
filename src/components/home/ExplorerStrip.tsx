import { useState } from "react";
import Link from "next/link";
import { Bookmark } from "lucide-react";
import type { AgendaEvent } from "@/lib/agenda";
import { addDaysToKey, dayKey } from "@/lib/agenda";
import { cn } from "@/lib/utils";
import { HomeSection } from "./HomeSection";
import { compactSpan } from "./countdown-label";
import { CompactEmpty } from "./CompactEmpty";
import { dayHeading, explorerWeek, timeLabel } from "./home-sections";

/** Cards shown before "Show more". */
const PAGE = 8;
/** Upper bound on cards the strip can reveal (the week window itself is the real limit). */
const MAX_ALL = 40;
const HOUR_MS = 3_600_000;
/** "Starts in …" chip appears this close to the start. */
const SOON_MS = 3 * HOUR_MS;

type Filter = "all" | "today" | "tomorrow" | "weekend";
const FILTER_LABEL: Record<Filter, string> = { all: "All", today: "Today", tomorrow: "Tomorrow", weekend: "Weekend" };

function isWeekend(dateKey: string): boolean {
  const dow = new Date(`${dateKey}T12:00:00Z`).getUTCDay();
  return dow === 0 || dow === 6;
}

const weekdayFmt = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short" });

/** "On now" while running, "Starts in 2 h" within the next 3 h, else null. */
function liveChip(e: AgendaEvent, now: Date): string | null {
  if (e.allDay) return null;
  const nowMs = now.getTime();
  const s = new Date(e.start).getTime();
  if (s > nowMs) return s - nowMs <= SOON_MS ? `Starts in ${compactSpan(s - nowMs)}` : null;
  return new Date(e.end).getTime() > nowMs ? "On now" : null;
}

/**
 * "This week in Explorer": filter chips + event cards. Phones scroll sideways; wider screens
 * use a grid ("strip": 4 columns on lg) or a single column ("column": for the narrow right-hand side of Home).
 */
export function ExplorerStrip({
  events, now, timeZone, onOpen, layout = "strip", className, bookmarkedIds, onToggleBookmark,
}: {
  events: AgendaEvent[];
  now: Date;
  timeZone: string;
  onOpen: (id: string, startIso: string) => void;
  layout?: "strip" | "column";
  className?: string;
  /** Event ids the user already bookmarked ("Want"); with onToggleBookmark enables the card's bookmark button. */
  bookmarkedIds?: ReadonlySet<string>;
  onToggleBookmark?: (e: AgendaEvent, on: boolean) => void;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const [showAll, setShowAll] = useState(false);
  const items = explorerWeek(events, now, timeZone, MAX_ALL);

  const todayKey = dayKey(now, timeZone);
  const tomorrowKey = addDaysToKey(todayKey, 1);
  const matches: Record<Filter, (date: string) => boolean> = {
    all: () => true,
    today: (d) => d === todayKey,
    tomorrow: (d) => d === tomorrowKey,
    weekend: isWeekend,
  };
  const counts = (Object.keys(matches) as Filter[]).map(
    (f) => [f, items.filter((x) => matches[f](x.date)).length] as const,
  );
  const chips = counts.filter(([f, n]) => f === "all" || n > 0);
  // A filter whose last event just passed falls back to All.
  const active = chips.some(([f]) => f === filter) ? filter : "all";
  const filtered = items.filter((x) => matches[active](x.date));
  const shown = showAll ? filtered : filtered.slice(0, PAGE);

  if (items.length === 0) {
    return (
      <CompactEmpty
        label="This week in Explorer"
        emoji="🧭"
        text="nothing new in Event Explorer this week"
        className={className}
        action={
          <Link
            href="/calendar"
            className="inline-flex min-h-10 shrink-0 items-center rounded-md px-2 text-xs font-medium text-primary hover:underline"
          >
            Open calendar →
          </Link>
        }
      />
    );
  }

  return (
    <HomeSection
      label="This week in Explorer"
      emoji="🧭"
      title="This week in Explorer"
      isEmpty={false}
      empty=""
      className={className}
      action={
        <Link
          href="/calendar"
          className="-my-2 inline-flex min-h-10 shrink-0 items-center rounded-md px-2 text-xs font-medium text-primary hover:underline"
        >
          Open calendar →
        </Link>
      }
    >
      {chips.length > 1 && (
        <div role="group" aria-label="Filter Explorer events" className="mb-2 flex flex-wrap gap-1.5">
          {chips.map(([f, n]) => (
            <button
              key={f}
              type="button"
              aria-pressed={active === f}
              onClick={() => {
                setFilter(f);
                setShowAll(false);
              }}
              className={cn(
                "inline-flex min-h-10 items-center gap-1 rounded-full border px-2.5 text-xs font-medium transition-colors sm:px-3",
                active === f ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:bg-accent",
              )}
            >
              {FILTER_LABEL[f]}
              <span className={active === f ? "opacity-80" : "text-muted-foreground"}>{n}</span>
            </button>
          ))}
        </div>
      )}
      {/* contain:inline-size stops the sideways-scrolling cards from widening the phone layout viewport (Chrome sized Home to 786px on a 384px screen). */}
      <ul
        className={cn(
          "-mx-3 flex snap-x [contain:inline-size] gap-2 overflow-x-auto px-3 pb-1 sm:mx-0 sm:grid sm:grid-cols-2 sm:overflow-visible sm:px-0",
          layout === "column" ? "lg:grid-cols-1" : "lg:grid-cols-4",
        )}
      >
        {shown.map(({ e, date }) => {
          const live = liveChip(e, now);
          const saved = bookmarkedIds?.has(e.id) ?? false;
          return (
            <li key={e.id} data-testid="explorer-card" className="relative w-64 shrink-0 snap-start sm:w-auto">
              <button
                type="button"
                onClick={() => onOpen(e.id, e.start)}
                className={cn(
                  "flex h-full min-h-14 w-full items-stretch gap-3 overflow-hidden rounded-lg border bg-background py-2 pl-2 text-left hover:bg-accent",
                  onToggleBookmark ? "pr-11" : "pr-2",
                  "motion-safe:transition motion-safe:duration-150 motion-safe:active:scale-[.98] motion-safe:sm:hover:-translate-y-0.5 sm:hover:shadow-sm sm:hover:ring-1 sm:hover:ring-foreground/15",
                )}
              >
                <span
                  data-testid="explorer-date"
                  className="flex w-11 shrink-0 flex-col items-center justify-center rounded-md py-1 leading-none"
                  style={{ backgroundColor: `color-mix(in srgb, ${e.color} 18%, transparent)`, color: e.color }}
                >
                  <span className="text-[10px] font-semibold uppercase tracking-wide">
                    {weekdayFmt.format(new Date(`${date}T12:00:00Z`))}
                  </span>
                  <span className="mt-0.5 text-lg font-bold">{Number(date.slice(8))}</span>
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-1">
                    <span className="rounded-full bg-muted px-1.5 py-0.5 text-[11px] font-medium leading-none text-muted-foreground">
                      {timeLabel(e, now, timeZone)}
                    </span>
                    {live && (
                      <span
                        data-testid="explorer-live"
                        className="rounded-full bg-primary/10 px-1.5 py-0.5 text-[11px] font-medium leading-none text-primary"
                      >
                        {live}
                      </span>
                    )}
                    <span className="sr-only">{dayHeading(date, now, timeZone)}</span>
                  </span>
                  <span className="mt-1 line-clamp-2 block text-sm font-medium">{e.title}</span>
                  {e.location && <span className="block truncate text-xs text-muted-foreground">📍 {e.location}</span>}
                </span>
              </button>
              {onToggleBookmark && (
                <button
                  type="button"
                  aria-pressed={saved}
                  aria-label={saved ? `Remove bookmark: ${e.title}` : `Want: ${e.title}`}
                  onClick={() => onToggleBookmark(e, !saved)}
                  className="absolute right-0.5 top-0.5 flex size-10 items-center justify-center rounded-md text-muted-foreground hover:bg-accent motion-safe:active:scale-90"
                >
                  <Bookmark className={cn("size-4", saved && "fill-primary text-primary")} />
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {!showAll && filtered.length > PAGE && (
        <button
          type="button"
          onClick={() => setShowAll(true)}
          className="mt-2 min-h-10 w-full rounded-md border border-dashed px-3 text-sm text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          Show more ({filtered.length - PAGE})
        </button>
      )}
    </HomeSection>
  );
}
