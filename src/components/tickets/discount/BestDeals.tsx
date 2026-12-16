"use client";

import { useMemo, useState } from "react";
import { BadgePercent, Clock, ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import type { DiscountScanResult } from "@/lib/discounts/types";
import { parsePercent } from "@/lib/discounts/deal-key";
import { CopyCode, daysUntil, domainOf, isExpired } from "./shared";

type SortMode = "percent" | "ending";

const INITIAL_VISIBLE = 5;

/** Headline percentage, or the best per-offer one when the headline has none. */
function bestPercent(r: DiscountScanResult): number | null {
  let best = parsePercent(r.discountPercent);
  for (const o of r.offers) {
    const p = parsePercent(o.discountPercent);
    if (p !== null && (best === null || p > best)) best = p;
  }
  return best;
}

/**
 * Cross-source overview of every live deal in the scan results — expired ones
 * (valid end date already past) are hidden. Pure view over the results the
 * parent already holds in memory/localStorage; nothing is fetched or stored.
 */
export function BestDeals({ results }: { results: DiscountScanResult[] }) {
  const [sort, setSort] = useState<SortMode>("percent");
  const [showAll, setShowAll] = useState(false);

  const deals = useMemo(() => {
    const live = results
      .filter((r) => r.hasDiscount && !isExpired(r.endDate))
      .map((r) => ({ r, pct: bestPercent(r), days: daysUntil(r.endDate) }));
    const soonest = (a: number | null, b: number | null) => (a ?? Infinity) - (b ?? Infinity);
    live.sort((a, b) =>
      sort === "percent"
        ? (b.pct ?? -1) - (a.pct ?? -1) || soonest(a.days, b.days)
        : soonest(a.days, b.days) || (b.pct ?? -1) - (a.pct ?? -1),
    );
    return live;
  }, [results, sort]);

  const visible = showAll ? deals : deals.slice(0, INITIAL_VISIBLE);

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="text-base">Best deals</CardTitle>
            <CardDescription>Live sales across all your sources</CardDescription>
          </div>
          {deals.length > 1 && (
            <div role="group" aria-label="Sort deals" className="flex gap-1">
              <Button
                size="sm"
                variant={sort === "percent" ? "default" : "outline"}
                aria-pressed={sort === "percent"}
                className="min-h-10 sm:min-h-7"
                onClick={() => setSort("percent")}
              >
                Highest %
              </Button>
              <Button
                size="sm"
                variant={sort === "ending" ? "default" : "outline"}
                aria-pressed={sort === "ending"}
                className="min-h-10 sm:min-h-7"
                onClick={() => setSort("ending")}
              >
                Ending soonest
              </Button>
            </div>
          )}
        </div>
      </CardHeader>
      <CardContent>
        {deals.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No live deals yet — press Check all below to scan your sources.
          </p>
        ) : (
          <ul className="space-y-2">
            {visible.map(({ r, pct, days }) => (
              <li
                key={r.sourceUrl}
                className="flex flex-col gap-2 rounded-lg border border-border p-3 sm:flex-row sm:items-center"
              >
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <div className="shrink-0 rounded-lg bg-primary/10 px-2.5 py-1.5 text-center text-sm font-bold text-primary">
                    {r.discountPercent ?? (pct !== null ? `${pct}%` : <BadgePercent className="size-4" />)}
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold">{domainOf(r.sourceUrl)}</p>
                    <p className="truncate text-xs text-muted-foreground">{r.title ?? r.discountSummary ?? "Sale"}</p>
                    {days !== null && (
                      <span
                        className={cn(
                          "mt-0.5 inline-flex items-center gap-1 text-xs text-muted-foreground",
                          days <= 3 && "font-medium text-amber-600 dark:text-amber-400",
                        )}
                      >
                        <Clock className="size-3" />
                        {days === 0 ? "Ends today" : `${days} day${days === 1 ? "" : "s"} left`}
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {r.promoCode && <CopyCode code={r.promoCode} />}
                  <a
                    href={r.url ?? r.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`Visit ${domainOf(r.sourceUrl)} deal`}
                    className="inline-flex min-h-10 items-center gap-1 rounded-md px-2 text-xs text-primary hover:underline sm:min-h-7"
                  >
                    <ExternalLink className="size-3.5" />
                    Visit
                  </a>
                </div>
              </li>
            ))}
          </ul>
        )}
        {deals.length > INITIAL_VISIBLE && (
          <Button
            variant="ghost"
            size="sm"
            className="mt-2 min-h-10 sm:min-h-7"
            onClick={() => setShowAll((v) => !v)}
          >
            {showAll ? "Show fewer" : `Show all ${deals.length}`}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
