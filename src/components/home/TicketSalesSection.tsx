import { dayKey, type AgendaEvent } from "@/lib/agenda";
import { DayGroup, EventRow, HomeSection } from "./HomeSection";
import { SALE_DAYS, clock, dayHeading, formatSpan, groupByDay } from "./home-sections";

const HOUR_MS = 3_600_000;

/** 🎫 Upcoming ticket sale openings (sale-ticket calendar), soonest first, by day. */
export function TicketSalesSection({
  sales, now, timeZone, onOpen,
}: {
  sales: AgendaEvent[];
  now: Date;
  timeZone: string;
  onOpen: (id: string, startIso: string) => void;
}) {
  const days = groupByDay(sales, (e) => dayKey(new Date(e.start), timeZone));
  return (
    <HomeSection
      label="Ticket sales"
      emoji="🎫"
      title="Ticket sales"
      count={sales.length}
      isEmpty={sales.length === 0}
      empty={`No ticket sales opening in the next ${SALE_DAYS} days`}
    >
      {days.map((d) => (
        <DayGroup key={d.date} heading={dayHeading(d.date, now, timeZone)}>
          {d.items.map((e) => {
            const diff = new Date(e.start).getTime() - now.getTime();
            return (
              <EventRow
                key={e.id}
                testId="sale-row"
                color={e.color}
                time={e.allDay ? "All day" : clock(e.start, timeZone)}
                title={e.title}
                chip={diff <= 0 ? "open now" : `in ${formatSpan(diff)}`}
                chipTone={diff < HOUR_MS ? "urgent" : "sale"}
                onClick={() => onOpen(e.id, e.start)}
              />
            );
          })}
        </DayGroup>
      ))}
    </HomeSection>
  );
}
