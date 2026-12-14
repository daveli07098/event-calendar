"use client";

import { memo } from "react";
import { X, Plus, Clock, MapPin, CalendarDays, Bookmark } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { CalendarType, EventType } from "@/types";
import { CATEGORY_EMOJI } from "@/types";
import { describeVenueTime, formatClockTime, venueTimeZone } from "@/lib/event-timezone";
import { dayKey, eventDaySpan, formatDaySpanLabel, type DaySpan } from "@/lib/agenda";

interface DayDetailPanelProps {
  date: string; // "YYYY-MM-DD"
  events: EventType[];
  calendars: CalendarType[];
  onClose: () => void;
  onCreateEvent: (date: string) => void;
  onEditEvent: (event: EventType) => void;
  /** When true the panel renders as a bottom-sheet modal (mobile) */
  modal?: boolean;
  /** Ids of the user's bookmarked events — shows a quick 🔖 toggle per row */
  bookmarkedIds?: Set<string>;
  onBookmarkToggle?: (eventId: string, bookmarked: boolean) => void;
}

// Explicit locale — keeps dates/times consistent with the rest of the
// (English) UI regardless of the OS/browser locale. Timezone is passed in
// explicitly rather than left implicit, so the caller decides the zone and
// every row in the panel is formatted against the same one.
function formatTime(isoString: string, timeZone: string): string {
  return new Date(isoString).toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone,
  });
}

function formatPanelDate(dateStr: string): string {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
  });
}

function getTimedEventEnd(event: EventType): Date {
  const start = new Date(event.startTime);
  const parsedEnd = event.endTime ? new Date(event.endTime) : null;

  if (!parsedEnd || Number.isNaN(parsedEnd.getTime()) || parsedEnd.getTime() <= start.getTime()) {
    return new Date(start.getTime() + 60 * 60 * 1000);
  }

  return parsedEnd;
}

/** Derive a short location region tag from a venue location string. */
function locationTag(location: string | null | undefined): string | null {
  if (!location) return null;
  if (location.includes("香港") || location.toLowerCase().includes("hong kong")) return "Hong Kong";
  return null;
}

export const DayDetailPanel = memo(function DayDetailPanel({
  date,
  events,
  onClose,
  onCreateEvent,
  onEditEvent,
  modal = false,
  bookmarkedIds,
  onBookmarkToggle,
}: DayDetailPanelProps) {
  // Device zone, matching EventModal — the two surfaces show the same event, so
  // they must not disagree about what time it is. See the note in EventModal for
  // why Theme.timeZone isn't used here.
  const viewerTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const todayKey = dayKey(new Date(), viewerTimeZone);

  // Display span per event (venue days for long timed runs) — the same days the
  // calendar bar covers, so the panel lists a run exactly where the bar sits.
  const spans = new Map<string, DaySpan>();
  const spanOf = (e: EventType): DaySpan => {
    let sp = spans.get(e.id);
    if (!sp) {
      sp = eventDaySpan(
        { start: e.startTime, end: e.endTime, allDay: e.allDay, title: e.title, location: e.location },
        viewerTimeZone,
      );
      spans.set(e.id, sp);
    }
    return sp;
  };

  const dayEvents = events
    .filter((e) => {
      const sp = spanOf(e);
      if (sp.multiDay) return sp.firstDay <= date && date <= sp.lastDay;
      // Use logical date boundaries rather than just string comparison to handle
      // midnight edges correctly.
      if (e.allDay) {
        // All-day logic: compare the date strings directly (ignoring time).
        // Standardize end date for comparison.
        const start = e.startTime.slice(0, 10);
        const end = e.endTime ? e.endTime.slice(0, 10) : start;
        // FullCalendar all-day ends are often exclusive (e.g. 2026-06-13 for an event on 06-12).
        // If end > start and it's allDay, the logical last day is usually end - 1.
        let displayEnd = end;
        if (e.endTime && end > start) {
          const endDateObj = new Date(e.endTime);
          // If it's exactly T00:00:00 on the next day, subtract 1ms to get the previous day's string.
          if (e.endTime.includes("T00:00:00")) {
            displayEnd = new Date(endDateObj.getTime() - 1).toLocaleDateString("en-CA");
          }
        }
        return date >= start && date <= displayEnd;
      }

      // Timed events: check if the event spans any part of the 24h local window.
      // Parse with spaces to force local timezone in most browsers.
      const dayStart = new Date(`${date.replace(/-/g, "/")} 00:00:00`).getTime();
      const dayEnd = new Date(`${date.replace(/-/g, "/")} 23:59:59`).getTime();
      const eventStart = new Date(e.startTime).getTime();
      const eventEnd = getTimedEventEnd(e).getTime();

      // Overlap: Starts before day ends AND ends after day starts.
      return eventStart <= dayEnd && eventEnd >= dayStart;
    })
    .sort((a, b) => {
      if (a.allDay && !b.allDay) return -1;
      if (!a.allDay && b.allDay) return 1;
      return new Date(a.startTime).getTime() - new Date(b.startTime).getTime();
    });

  const panel = (
    <div className={modal
      ? "w-full max-h-[70svh] flex flex-col overflow-hidden rounded-t-2xl bg-background pb-[env(safe-area-inset-bottom)]"
      : "w-72 shrink-0 border-l bg-background flex flex-col overflow-hidden"
    }>
      {/* Header */}
      <div className="flex items-center justify-between px-3 py-2.5 border-b">
        <p className="text-sm font-semibold">{formatPanelDate(date)}</p>
        <button
          onClick={onClose}
          aria-label="Close"
          className="rounded-md p-1 max-sm:size-10 max-sm:flex max-sm:items-center max-sm:justify-center hover:bg-muted transition-colors"
        >
          <X className="size-4 text-muted-foreground" />
        </button>
      </div>

      {/* New event button */}
      <div className="px-3 py-2.5 border-b">
        <Button
          size="sm"
          className="w-full gap-1.5"
          onClick={() => onCreateEvent(date)}
        >
          <Plus className="size-4" />
          New event
        </Button>
      </div>

      {/* Events list */}
      <div className="flex-1 overflow-y-auto overscroll-contain p-2 space-y-0.5">
        {dayEvents.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-3 py-12 text-center">
            <CalendarDays className="size-8 text-muted-foreground/40" />
            <div>
              <p className="text-sm font-medium">Nothing planned</p>
              <p className="text-xs text-muted-foreground">This day is wide open.</p>
            </div>
            <Button size="sm" variant="outline" onClick={() => onCreateEvent(date)} className="gap-1.5">
              <Plus className="size-4" />
              Create event
            </Button>
          </div>
        ) : (
          dayEvents.map((event) => (
            <div
              key={event.id}
              className="rounded-lg hover:bg-muted transition-colors flex items-start"
            >
            <button
              onClick={() => onEditEvent(event)}
              className="flex-1 min-w-0 text-left px-3 py-2 flex items-start gap-2.5"
            >
              <span
                className="mt-1 size-2.5 rounded-full shrink-0"
                style={{ backgroundColor: event.calendar?.color ?? "#4285f4" }}
              />
              <div className="min-w-0">
                <p className="text-sm font-medium truncate leading-tight">
                  {event.category ? `${CATEGORY_EMOJI[event.category]} ` : ""}
                  {event.title}
                </p>
                {spanOf(event).multiDay ? (
                  // Multi-day run: clock times weeks apart say nothing — show
                  // the dates it runs and where today falls in it instead.
                  <p className="text-xs text-muted-foreground flex items-center gap-1 mt-0.5">
                    <CalendarDays className="size-3 shrink-0" />
                    {formatDaySpanLabel(spanOf(event), todayKey).text}
                  </p>
                ) : event.allDay ? (
                  <p className="text-xs text-muted-foreground">All day</p>
                ) : (() => {
                  const endIso = getTimedEventEnd(event).toISOString();
                  // Headline time is always in the viewer's zone, labeled with its
                  // abbreviation so it's unambiguous even without a second line.
                  const info = describeVenueTime(event.startTime, event, viewerTimeZone);
                  const venueTz = venueTimeZone(event);
                  return (
                    <>
                      <p className="text-xs text-muted-foreground flex items-center gap-1 mt-0.5">
                        <Clock className="size-3 shrink-0" />
                        {formatTime(event.startTime, viewerTimeZone)}
                        {` – ${formatTime(endIso, viewerTimeZone)} ${info.primaryZoneLabel}`}
                      </p>
                      {/* Secondary venue-local line — only when it adds information (see describeVenueTime) */}
                      {info.secondaryTime && venueTz && (
                        <p className="text-[11px] text-muted-foreground/70 pl-4">
                          {formatClockTime(event.startTime, venueTz)}
                          {` – ${formatClockTime(endIso, venueTz)} local time at venue`}
                        </p>
                      )}
                    </>
                  );
                })()}
                {event.location && (
                  <div className="flex items-center gap-1 mt-1 flex-wrap">
                    <MapPin className="size-3 text-muted-foreground shrink-0" />
                    <span
                      className="text-xs text-muted-foreground truncate max-w-[40vw] sm:max-w-[140px]"
                      title={event.location}
                    >
                      {event.location.split(",")[0]}
                    </span>
                    {locationTag(event.location) && (
                      <Badge variant="secondary" className="text-[9px] px-1 py-0 h-4 leading-none shrink-0">
                        {locationTag(event.location)}
                      </Badge>
                    )}
                  </div>
                )}
              </div>
            </button>
            {/* Quick bookmark toggle — no need to open the event */}
            {onBookmarkToggle && (() => {
              const isBookmarked = bookmarkedIds?.has(event.id) ?? false;
              return (
                <button
                  onClick={() => onBookmarkToggle(event.id, !isBookmarked)}
                  aria-pressed={isBookmarked}
                  aria-label={isBookmarked ? "Remove bookmark" : "Bookmark this event"}
                  title={isBookmarked ? "Remove bookmark" : "Bookmark this event"}
                  className="p-2 max-sm:min-w-10 max-sm:min-h-10 max-sm:flex max-sm:items-center max-sm:justify-center mt-1.5 mr-1 shrink-0 text-muted-foreground hover:text-primary transition-colors"
                >
                  <Bookmark
                    className={`size-4 ${isBookmarked ? "text-primary" : ""}`}
                    fill={isBookmarked ? "currentColor" : "none"}
                  />
                </button>
              );
            })()}
            </div>
          ))
        )}
      </div>
    </div>
  );

  if (modal) {
    return (
      <div className="fixed inset-0 z-40 flex flex-col justify-end">
        {/* Scrim */}
        <div className="absolute inset-0 bg-black/40" onClick={onClose} />
        {/* Sheet */}
        <div className="relative z-10">
          {panel}
        </div>
      </div>
    );
  }

  return panel;
});
