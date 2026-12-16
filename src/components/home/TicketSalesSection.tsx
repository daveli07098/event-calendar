import { useState } from "react";
import { dayKey, type AgendaEvent } from "@/lib/agenda";
import type { ComponentProps } from "react";
import { SALE_PLAN_TOTAL, useSalePlan, type SalePlanItem } from "@/lib/sale-plan";
import { DayGroup, EventRow, HomeSection } from "./HomeSection";
import { parseSaleTitle } from "@/lib/sale-title";
import { compactSpan } from "./countdown-label";
import { SALE_DAYS, clock, dayHeading, groupByDay } from "./home-sections";

const HOUR_MS = 3_600_000;
/** Sales opening within this window get a "Plan" checklist. */
const PLAN_WINDOW_MS = 48 * HOUR_MS;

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
          {groupByEvent(d.items).map((g) =>
            g.sales.length === 1 ? (
              <SaleRow key={g.sales[0].id} sale={g.sales[0]} now={now} timeZone={timeZone} onOpen={onOpen} />
            ) : (
              <li key={g.eventName} data-testid="sale-group" className="min-w-0">
                <p className="truncate px-1.5 pt-1 text-sm font-medium">{g.eventName}</p>
                <ul>
                  {g.sales.map((e) => (
                    <SaleRow key={e.id} sale={e} now={now} timeZone={timeZone} onOpen={onOpen} grouped />
                  ))}
                </ul>
              </li>
            ),
          )}
        </DayGroup>
      ))}
    </HomeSection>
  );
}

/** Sales of one day grouped by event name (first appearance order), so each name shows once. */
function groupByEvent(items: AgendaEvent[]): { eventName: string; sales: AgendaEvent[] }[] {
  const out: { eventName: string; sales: AgendaEvent[] }[] = [];
  for (const e of items) {
    const { eventName } = parseSaleTitle(e.title);
    const g = out.find((x) => x.eventName === eventName);
    if (g) g.sales.push(e);
    else out.push({ eventName, sales: [e] });
  }
  return out;
}

/** "⭐ Live Nation 網站 · 會員優先發售" (second line of a sale). */
function saleMeta(title: string): string[] {
  const { emoji, vendor, saleType } = parseSaleTitle(title);
  return [[emoji, vendor].filter(Boolean).join(" "), saleType ?? ""].filter(Boolean);
}

/** One sale: event name over a muted vendor line, or (grouped) just the vendor line under a shared name. */
function SaleRow({
  sale: e, now, timeZone, onOpen, grouped = false,
}: {
  sale: AgendaEvent;
  now: Date;
  timeZone: string;
  onOpen: (id: string, startIso: string) => void;
  grouped?: boolean;
}) {
  const diff = new Date(e.start).getTime() - now.getTime();
  const meta = saleMeta(e.title);
  const planned = diff <= PLAN_WINDOW_MS;
  const row = {
    testId: "sale-row",
    color: e.color,
    time: e.allDay ? "All day" : clock(e.start, timeZone),
    title: grouped ? (meta.join(" · ") || "Sale") : parseSaleTitle(e.title).eventName,
    sub: grouped ? null : meta.join(" · ") || null,
    chip: diff <= 0 ? "open now" : `in ${compactSpan(diff)}`,
    chipTone: diff < HOUR_MS ? ("urgent" as const) : ("sale" as const),
    onClick: () => onOpen(e.id, e.start),
  };
  return planned ? <PlannedSaleRow sale={e} row={row} /> : <EventRow {...row} />;
}

const LABELS: Record<Exclude<SalePlanItem, "page">, (platform: string) => string> = {
  login: (p) => `Logged in to ${p}`,
  card: () => "Payment card ready",
  count: () => "Ticket count decided",
  code: () => "Presale code / registration done",
};

/** A sale row plus its toggleable checklist ("3/5 ready"). */
function PlannedSaleRow({
  sale, row,
}: {
  sale: AgendaEvent;
  row: ComponentProps<typeof EventRow>;
}) {
  const [open, setOpen] = useState(false);
  const [done, toggle] = useSalePlan(sale.id);
  const platform = sale.salePlatform ?? "the ticketing site";
  return (
    <>
      <EventRow
        {...row}
        sub={[row.sub, `${done.length}/${SALE_PLAN_TOTAL} ready`].filter(Boolean).join(" · ")}
        trailing={
          <button
            type="button"
            aria-expanded={open}
            aria-label={`Plan ${sale.title}`}
            onClick={() => setOpen((o) => !o)}
            className="min-h-10 shrink-0 rounded-md border px-3 text-xs font-medium hover:bg-accent"
          >
            Plan
          </button>
        }
      />
      {open && (
        <li data-testid="sale-plan" className="mb-1 ml-3 rounded-md border bg-muted/30 p-2">
          <ul className="space-y-0.5">
            {(Object.keys(LABELS) as (keyof typeof LABELS)[]).map((item) => (
              <li key={item}>
                <label className="flex min-h-10 cursor-pointer items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="size-5 shrink-0"
                    checked={done.includes(item)}
                    onChange={() => toggle(item)}
                  />
                  {LABELS[item](platform)}
                </label>
              </li>
            ))}
            <li>
              {sale.ticketUrl ? (
                <a
                  href={sale.ticketUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => { if (!done.includes("page")) toggle("page"); }}
                  className="flex min-h-10 items-center justify-center rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground"
                >
                  Open the ticket page
                </a>
              ) : (
                <p className="flex min-h-10 items-center text-sm text-muted-foreground">
                  No ticket page link on this event
                </p>
              )}
            </li>
          </ul>
        </li>
      )}
    </>
  );
}
