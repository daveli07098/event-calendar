import { useState } from "react";
import { Pin, PinOff } from "lucide-react";
import { cn } from "@/lib/utils";
import { ticketChipLabel, ticketSummaryLine, type TicketSummary } from "@/lib/bookmark-ticket";
import { DayGroup, EventRow, HomeSection } from "./HomeSection";
import { compactCountdown as countdownLabel } from "./countdown-label";
import {
  dayHeading, groupByDay, listDay, notSkipped, subLabel, timeLabel, upcomingReminders,
  type HomeBookmark,
} from "./home-sections";

const MAX_COUNTDOWNS = 4;
/** Upcoming bookmark rows listed before "Show more". */
const INITIAL_ROWS = 5;

/** "🎟 Got" / "👀 Want" pill on a reminder's second line, before its venue (skipped rows never reach here). */
function StatusChip({ status }: { status: HomeBookmark["status"] }) {
  const got = status === "got";
  return (
    <span
      data-testid="ticket-status"
      className={cn(
        "mr-1.5 inline-block rounded-full px-1.5 py-px align-[1px] text-[11px] font-medium leading-tight",
        got ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" : "bg-muted text-muted-foreground",
      )}
    >
      {ticketChipLabel(status)}
    </span>
  );
}

/** 🔔 Bookmarked events: pinned countdown tiles on top, then the upcoming ones by day. */
export function RemindersSection({
  bookmarks, pinned, tickets, now, timeZone, onOpen, onToggleCountdown,
}: {
  bookmarks: HomeBookmark[];
  pinned: HomeBookmark[];
  tickets?: TicketSummary;
  now: Date;
  timeZone: string;
  onOpen: (id: string, startIso: string) => void;
  onToggleCountdown: (b: HomeBookmark, countdown: boolean) => void;
}) {
  const shownPins = pinned.filter(notSkipped).slice(0, MAX_COUNTDOWNS);
  const held = tickets ? ticketSummaryLine(tickets) : null;
  const upcoming = upcomingReminders(bookmarks, now, timeZone);
  const [showAll, setShowAll] = useState(false);
  const visibleRows = showAll ? upcoming : upcoming.slice(0, INITIAL_ROWS);
  const hidden = upcoming.length - visibleRows.length;
  const days = groupByDay(visibleRows, (b) => listDay(b, now, timeZone));

  return (
    <HomeSection
      label="Reminders"
      emoji="🔔"
      title="Reminders"
      count={upcoming.length}
      // Held tickets can all be beyond the agenda window; the summary line still shows.
      isEmpty={shownPins.length === 0 && upcoming.length === 0 && !held}
      empty="Bookmark an event in the calendar to get reminded about it"
    >
      {held && (
        <p data-testid="tickets-held" className="mb-2 text-xs text-muted-foreground">
          {held}
        </p>
      )}
      {shownPins.length > 0 && (
        <ul aria-label="Countdowns" className="mb-3 grid grid-cols-2 gap-2">
          {shownPins.map((p) => (
            <li
              key={p.eventId}
              data-testid="countdown-tile"
              className="relative overflow-hidden rounded-lg border bg-background"
            >
              <span aria-hidden className="absolute inset-y-0 left-0 w-1" style={{ backgroundColor: p.color }} />
              <button
                type="button"
                onClick={() => onOpen(p.eventId, p.start)}
                className="block min-h-10 w-full min-w-0 py-2.5 pl-3 pr-9 text-left hover:bg-accent"
              >
                <span className="block truncate text-lg font-bold leading-tight text-primary">
                  {countdownLabel(p, now, timeZone)}
                </span>
                <span className="mt-0.5 block truncate text-xs text-muted-foreground">{p.title}</span>
              </button>
              <button
                type="button"
                aria-label={`Unpin countdown for ${p.title}`}
                onClick={() => onToggleCountdown(p, false)}
                className="absolute right-0 top-0 flex size-10 items-center justify-center rounded text-muted-foreground hover:bg-accent"
              >
                <PinOff className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {upcoming.length === 0 ? (
        <p className="py-1 text-sm text-muted-foreground">No bookmarked events coming up</p>
      ) : (
        days.map((d) => (
          <DayGroup key={d.date} heading={dayHeading(d.date, now, timeZone)}>
            {d.items.map((b) => (
              <EventRow
                key={b.eventId}
                testId="reminder-row"
                color={b.color}
                time={timeLabel(b, now, timeZone)}
                title={b.title}
                sub={<><StatusChip status={b.status} />{subLabel(b, now, timeZone)}</>}
                chip={countdownLabel(b, now, timeZone)}
                onClick={() => onOpen(b.eventId, b.start)}
                trailing={
                  <button
                    type="button"
                    aria-label={`${b.countdown ? "Unpin" : "Pin"} countdown for ${b.title}`}
                    aria-pressed={b.countdown}
                    onClick={() => onToggleCountdown(b, !b.countdown)}
                    className={cn(
                      "flex size-10 shrink-0 items-center justify-center rounded hover:bg-accent",
                      b.countdown ? "text-primary" : "text-muted-foreground",
                    )}
                  >
                    <Pin className="size-3.5" />
                  </button>
                }
              />
            ))}
          </DayGroup>
        ))
      )}
      {hidden > 0 && (
        <button
          type="button"
          onClick={() => setShowAll(true)}
          className="mt-2 min-h-10 w-full rounded-md border border-dashed px-3 text-sm text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          Show {hidden} more
        </button>
      )}
    </HomeSection>
  );
}
