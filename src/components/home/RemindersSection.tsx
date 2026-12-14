import { Pin, PinOff } from "lucide-react";
import { cn } from "@/lib/utils";
import { DayGroup, EventRow, HomeSection } from "./HomeSection";
import {
  countdownLabel, dayHeading, groupByDay, listDay, subLabel, timeLabel, upcomingReminders, type HomeBookmark,
} from "./home-sections";

const MAX_COUNTDOWNS = 4;

/** 🔔 Bookmarked events: pinned countdown tiles on top, then the upcoming ones by day. */
export function RemindersSection({
  bookmarks, pinned, now, timeZone, onOpen, onToggleCountdown,
}: {
  bookmarks: HomeBookmark[];
  pinned: HomeBookmark[];
  now: Date;
  timeZone: string;
  onOpen: (id: string, startIso: string) => void;
  onToggleCountdown: (b: HomeBookmark, countdown: boolean) => void;
}) {
  const shownPins = pinned.slice(0, MAX_COUNTDOWNS);
  const upcoming = upcomingReminders(bookmarks, now, timeZone);
  const days = groupByDay(upcoming, (b) => listDay(b, now, timeZone));

  return (
    <HomeSection
      label="Reminders"
      emoji="🔔"
      title="Reminders"
      count={upcoming.length}
      isEmpty={shownPins.length === 0 && upcoming.length === 0}
      empty="Bookmark an event in the calendar to get reminded about it"
    >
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
                sub={subLabel(b, now, timeZone)}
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
    </HomeSection>
  );
}
