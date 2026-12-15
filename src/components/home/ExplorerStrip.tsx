import Link from "next/link";
import type { AgendaEvent } from "@/lib/agenda";
import { HomeSection } from "./HomeSection";
import { dayHeading, explorerWeek, timeLabel } from "./home-sections";

/** Compact "This week in Explorer" cards: scroll sideways on phones, a grid on wider screens. */
export function ExplorerStrip({
  events, now, timeZone, onOpen,
}: {
  events: AgendaEvent[];
  now: Date;
  timeZone: string;
  onOpen: (id: string, startIso: string) => void;
}) {
  const items = explorerWeek(events, now, timeZone);
  return (
    <HomeSection
      label="This week in Explorer"
      emoji="🧭"
      title="This week in Explorer"
      isEmpty={items.length === 0}
      empty="Nothing new in Event Explorer this week"
      action={
        <Link
          href="/calendar"
          className="-my-2 inline-flex min-h-10 shrink-0 items-center rounded-md px-2 text-xs font-medium text-primary hover:underline"
        >
          Open calendar →
        </Link>
      }
    >
      {/* contain:inline-size stops the sideways-scrolling cards from widening the phone layout viewport (Chrome sized Home to 786px on a 384px screen). */}
      <ul className="-mx-3 flex snap-x [contain:inline-size] gap-2 overflow-x-auto px-3 pb-1 sm:mx-0 sm:grid sm:grid-cols-2 sm:overflow-visible sm:px-0 lg:grid-cols-4">
        {items.map(({ e, date }) => (
          <li key={e.id} data-testid="explorer-card" className="w-44 shrink-0 snap-start sm:w-auto">
            <button
              type="button"
              onClick={() => onOpen(e.id, e.start)}
              className="relative h-full min-h-10 w-full overflow-hidden rounded-lg border bg-background py-2 pl-3 pr-2 text-left hover:bg-accent"
            >
              <span aria-hidden className="absolute inset-y-0 left-0 w-1" style={{ backgroundColor: e.color }} />
              <span className="block truncate text-xs text-muted-foreground">
                {dayHeading(date, now, timeZone)} · {timeLabel(e, now, timeZone)}
              </span>
              <span className="line-clamp-2 text-sm font-medium">{e.title}</span>
              {e.location && <span className="block truncate text-xs text-muted-foreground">📍 {e.location}</span>}
            </button>
          </li>
        ))}
      </ul>
    </HomeSection>
  );
}
