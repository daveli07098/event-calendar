"use client";

import { useState } from "react";
import type { AgendaEvent } from "@/lib/agenda";
import { CompactEmpty } from "./CompactEmpty";
import { DayGroup, EventRow, HomeSection } from "./HomeSection";
import { dayHeading, personalDays, soonChip, subLabel, timeLabel } from "./home-sections";

/** Days listed before "Show more" (the window itself is AGENDA_DAYS). */
const INITIAL_DAYS = 7;

/** 👤 Events from the user's own / privately shared calendars, grouped by day like the agenda. */
export function PersonalSection({
  events, now, timeZone, onOpen,
}: {
  events: AgendaEvent[];
  now: Date;
  timeZone: string;
  onOpen: (id: string, startIso: string) => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const days = personalDays(events, now, timeZone);
  const visible = showAll ? days : days.slice(0, INITIAL_DAYS);
  const hidden = days.length - visible.length;
  const total = days.reduce((n, d) => n + d.items.length, 0);

  if (days.length === 0) {
    return <CompactEmpty label="Personal" emoji="👤" text="nothing coming up in your own calendars" />;
  }

  return (
    <HomeSection
      label="Personal"
      emoji="👤"
      title="Personal"
      count={total}
      isEmpty={false}
      empty=""
    >
      {visible.map((d) => (
        <DayGroup key={d.date} heading={dayHeading(d.date, now, timeZone)}>
          {d.items.map((e) => {
            return (
              <EventRow
                key={e.id}
                testId="personal-row"
                color={e.color}
                time={timeLabel(e, now, timeZone)}
                title={e.title}
                sub={subLabel(e, now, timeZone)}
                chip={soonChip(e, now)}
                onClick={() => onOpen(e.id, e.start)}
              />
            );
          })}
        </DayGroup>
      ))}
      {hidden > 0 && (
        <button
          type="button"
          onClick={() => setShowAll(true)}
          className="mt-2 min-h-10 w-full rounded-md border border-dashed px-3 text-sm text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          Show more ({hidden} {hidden === 1 ? "day" : "days"})
        </button>
      )}
    </HomeSection>
  );
}
