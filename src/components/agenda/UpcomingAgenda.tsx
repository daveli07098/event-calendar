"use client";

import { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  AGENDA_DAYS, addDaysToKey, dayKey, eventDaySpan, formatDaySpanLabel, groupAgenda, isLongEvent, type AgendaEvent,
} from "@/lib/agenda";
import { CATEGORY_EMOJI, type EventCategory } from "@/types";

interface UpcomingAgendaProps {
  events: AgendaEvent[];
  timeZone: string;
  days?: number;
  onEventClick?: (id: string) => void;
  /** Smaller variant for the home widget (fewer upcoming days). */
  compact?: boolean;
  /** Server render time (ISO) so the first client render matches the server HTML. */
  initialNow?: string;
}

const MIN = 60_000;
const COMPACT_DAYS = 5;
/** Upcoming days rendered before the "Show more" button (the window itself is AGENDA_DAYS). */
const INITIAL_VISIBLE_DAYS = 14;

// Intl.DateTimeFormat construction is costly; these run per row every minute.
const clockFormatters = new Map<string, Intl.DateTimeFormat>();
const dayHeaderFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC", weekday: "short", day: "numeric", month: "short",
});

function clock(iso: string, timeZone: string): string {
  let f = clockFormatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    clockFormatters.set(timeZone, f);
  }
  return f.format(new Date(iso));
}

function dayHeader(date: string): string {
  const parts = dayHeaderFormatter.formatToParts(new Date(`${date}T12:00:00Z`));
  const g = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${g("weekday")} ${g("day")} ${g("month")}`;
}

/** Long runs (exhibitions, pop-ups) read by their dates; short events keep their clock. */
function isRun(e: AgendaEvent, timeZone: string): boolean {
  return isLongEvent(e, timeZone) && eventDaySpan(e, timeZone).multiDay;
}

/** "Oct 30 – Jan 12 · day 47 of 75" for long runs, else null. */
function runLabel(e: AgendaEvent, now: number, timeZone: string): string | null {
  if (!isRun(e, timeZone)) return null;
  return formatDaySpanLabel(eventDaySpan(e, timeZone), dayKey(new Date(now), timeZone)).text;
}

/** "35 min", "2 h", "6 d" */
function span(ms: number): string {
  const m = Math.max(Math.round(ms / MIN), 1);
  if (m < 60) return `${m} min`;
  if (m < 48 * 60) return `${Math.round(m / 60)} h`;
  return `${Math.round(m / 1440)} d`;
}

function emojiFor(category?: string | null): string {
  return category && category in CATEGORY_EMOJI ? CATEGORY_EMOJI[category as EventCategory] : "";
}

function timeLabel(e: AgendaEvent, now: number, timeZone: string): string {
  return runLabel(e, now, timeZone) ?? (e.allDay ? "All day" : clock(e.start, timeZone));
}

function countdownChip(e: AgendaEvent, now: number, timeZone: string): string | null {
  if (e.allDay || isRun(e, timeZone)) return null;
  const s = new Date(e.start).getTime();
  const en = new Date(e.end).getTime();
  if (s > now) return `in ${span(s - now)}`;
  if (en > now) return en - s > 0 ? `now · ends ${clock(e.end, timeZone)}` : "now";
  return null;
}

function Accent({ color }: { color: string }) {
  return <span aria-hidden className="absolute inset-y-0 left-0 w-1 rounded-l-lg" style={{ backgroundColor: color }} />;
}

function SaleCard({
  e, now, timeZone, onClick,
}: { e: AgendaEvent; now: number; timeZone: string; onClick?: (id: string) => void }) {
  const diff = new Date(e.start).getTime() - now;
  const urgent = diff < 60 * MIN;
  const label = diff <= 0 ? "open now" : `opens in ${span(diff)}`;
  const chipText = e.allDay ? label : `${clock(e.start, timeZone)} · ${label}`;
  return (
    <button
      type="button"
      data-testid="sale-card"
      data-urgent={urgent}
      onClick={() => onClick?.(e.id)}
      className={cn(
        "relative w-full overflow-hidden rounded-lg border bg-card py-2.5 pl-4 pr-3 text-left text-sm transition-colors hover:bg-accent",
        urgent ? "border-red-500/60 bg-red-500/10" : "border-purple-500/40 bg-purple-500/5",
      )}
    >
      <Accent color={urgent ? "#ef4444" : "#a855f7"} />
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate font-medium">🎟 {e.title}</span>
        <span
          className={cn(
            "shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold",
            urgent ? "bg-red-500 text-white" : "bg-purple-500/15 text-purple-700 dark:text-purple-300",
          )}
        >
          {chipText}
        </span>
      </div>
    </button>
  );
}

function ClashLine({ e }: { e: AgendaEvent }) {
  if (!e.clashWith?.length) return null;
  const text = `Clashes with ${e.clashWith.join(", ")}`;
  return (
    <div data-testid="clash-line" title={text} className="truncate text-xs text-amber-600 dark:text-amber-400">
      ⚠️ {text}
    </div>
  );
}

function EventCard({
  e, now, timeZone, size, onClick,
}: {
  e: AgendaEvent; now: number; timeZone: string; size: "large" | "medium"; onClick?: (id: string) => void;
}) {
  const chip = countdownChip(e, now, timeZone);
  const emoji = emojiFor(e.category);
  const large = size === "large";
  return (
    <button
      type="button"
      onClick={() => onClick?.(e.id)}
      className={cn(
        "relative w-full overflow-hidden rounded-lg border bg-card pl-4 pr-3 text-left transition-colors hover:bg-accent",
        large ? "py-3" : "py-2",
      )}
    >
      <Accent color={e.color} />
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="text-xs text-muted-foreground">{timeLabel(e, now, timeZone)}</div>
          <div className={cn("truncate font-medium", large ? "text-base" : "text-sm")}>
            {emoji && <span className="mr-1">{emoji}</span>}
            {e.title}
          </div>
          {e.location && <div className="truncate text-xs text-muted-foreground">📍 {e.location}</div>}
          <ClashLine e={e} />
        </div>
        {chip && (
          <span className="shrink-0 rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
            {chip}
          </span>
        )}
      </div>
    </button>
  );
}

function CompactRow({
  e, now, timeZone, onClick,
}: { e: AgendaEvent; now: number; timeZone: string; onClick?: (id: string) => void }) {
  const emoji = emojiFor(e.category);
  const run = runLabel(e, now, timeZone);
  return (
    <button
      type="button"
      onClick={() => onClick?.(e.id)}
      className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-sm hover:bg-accent"
    >
      <span aria-hidden className="h-4 w-1 shrink-0 rounded-full" style={{ backgroundColor: e.color }} />
      <span className="w-12 shrink-0 text-xs text-muted-foreground">{e.allDay || run ? "All day" : clock(e.start, timeZone)}</span>
      <span className="min-w-0 truncate">{emoji && `${emoji} `}{e.title}</span>
      {e.clashWith?.length ? (
        <span title={`Clashes with ${e.clashWith.join(", ")}`} aria-label={`Clashes with ${e.clashWith.join(", ")}`}>⚠️</span>
      ) : null}
      {/* Multi-day run: its dates don't fit the time column, so they trail the title */}
      {run && <span className="ml-auto shrink-0 text-xs text-muted-foreground">{run}</span>}
    </button>
  );
}

function Ongoing({
  events, now, timeZone, onClick,
}: { events: AgendaEvent[]; now: number; timeZone: string; onClick?: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  if (!events.length) return null;
  const first = events[0];
  const todayKey = dayKey(new Date(now), timeZone);
  const label = (e: AgendaEvent) => formatDaySpanLabel(eventDaySpan(e, timeZone), todayKey);
  const firstLabel = label(first);
  return (
    <div data-testid="ongoing" className="rounded-md px-2 py-1 text-xs text-muted-foreground">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-2 text-left hover:text-foreground"
      >
        <span className="min-w-0 truncate">
          🖼 {events.length} ongoing · {first.title} {firstLabel.until} ({firstLabel.progress})
          {events.length > 1 ? " …" : ""}
        </span>
        {open ? <ChevronUp className="h-3 w-3 shrink-0" /> : <ChevronDown className="h-3 w-3 shrink-0" />}
      </button>
      {open && (
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {events.map((e) => (
            <button
              key={e.id}
              type="button"
              onClick={() => onClick?.(e.id)}
              className="inline-flex max-w-full items-center gap-1 rounded-full border bg-card px-2 py-0.5 text-foreground hover:bg-accent"
            >
              <span aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: e.color }} />
              <span className="truncate">{e.title}</span>
              <span className="shrink-0 text-muted-foreground">· {label(e).text}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Heading({ children }: { children: React.ReactNode }) {
  return <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{children}</h3>;
}

export function UpcomingAgenda({ events, timeZone, days, onEventClick, compact = false, initialNow }: UpcomingAgendaProps) {
  const [now, setNow] = useState(() => (initialNow ? Date.parse(initialNow) : Date.now()));
  useEffect(() => {
    // Catch up from the server render time straight away, then tick every minute.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- syncing the external clock after hydration
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), MIN);
    return () => clearInterval(t);
  }, []);

  const windowDays = days ?? (compact ? COMPACT_DAYS : AGENDA_DAYS);
  const groups = useMemo(
    () => groupAgenda(events, new Date(now), timeZone, windowDays),
    [events, now, timeZone, windowDays],
  );
  // The full window is long (AGENDA_DAYS); show the first two weeks and let the
  // rest unfold on request. Compact and short windows are shown as-is.
  const [showAll, setShowAll] = useState(false);
  const collapsible = !compact && windowDays > INITIAL_VISIBLE_DAYS;
  const lastInitialKey = addDaysToKey(dayKey(new Date(now), timeZone), INITIAL_VISIBLE_DAYS - 1);
  const visibleUpcoming = collapsible && !showAll
    ? groups.upcoming.filter((d) => d.date <= lastInitialKey)
    : groups.upcoming;
  const hiddenDays = groups.upcoming.length - visibleUpcoming.length;

  return (
    <div data-testid="upcoming-agenda" className={cn("space-y-4", compact && "space-y-3")}>
      {groups.sales.length > 0 && (
        <section aria-label="Sales opening">
          <Heading>Sales opening</Heading>
          <div className="space-y-1.5">
            {groups.sales.map((e) => (
              <SaleCard key={e.id} e={e} now={now} timeZone={timeZone} onClick={onEventClick} />
            ))}
          </div>
        </section>
      )}

      <section aria-label="Today">
        <Heading>Today</Heading>
        {groups.today.length === 0 ? (
          <p className="rounded-lg border border-dashed px-3 py-4 text-center text-sm text-muted-foreground">
            Nothing today
          </p>
        ) : (
          <div className="space-y-2">
            {groups.today.map((e) => (
              <EventCard key={e.id} e={e} now={now} timeZone={timeZone} size="large" onClick={onEventClick} />
            ))}
          </div>
        )}
        <Ongoing events={groups.ongoing} now={now} timeZone={timeZone} onClick={onEventClick} />
      </section>

      {groups.tomorrow.length > 0 && (
        <section aria-label="Tomorrow">
          <Heading>Tomorrow</Heading>
          <div className="space-y-1.5">
            {groups.tomorrow.map((e) => (
              <EventCard key={e.id} e={e} now={now} timeZone={timeZone} size="medium" onClick={onEventClick} />
            ))}
          </div>
        </section>
      )}

      {visibleUpcoming.map((d) => (
        <section key={d.date} aria-label={dayHeader(d.date)}>
          <Heading>{dayHeader(d.date)}</Heading>
          <div>
            {d.events.map((e) => (
              <CompactRow key={e.id} e={e} now={now} timeZone={timeZone} onClick={onEventClick} />
            ))}
          </div>
        </section>
      ))}

      {hiddenDays > 0 && (
        <button
          type="button"
          onClick={() => setShowAll(true)}
          className="w-full rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          Show more ({hiddenDays} {hiddenDays === 1 ? "day" : "days"})
        </button>
      )}
    </div>
  );
}
