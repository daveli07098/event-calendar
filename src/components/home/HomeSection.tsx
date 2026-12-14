import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Card shell shared by the home sections: emoji title, optional count/action, empty state. */
export function HomeSection({
  label, emoji, title, count, action, empty, isEmpty, className, children,
}: {
  label: string;
  emoji: string;
  title: string;
  count?: number;
  action?: ReactNode;
  empty: string;
  isEmpty: boolean;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <section aria-label={label} className={cn("min-w-0 rounded-xl border bg-card p-3 sm:p-4", className)}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">
          <span aria-hidden className="mr-1.5">{emoji}</span>
          {title}
          {count ? <span className="ml-1.5 font-normal text-muted-foreground">{count}</span> : null}
        </h2>
        {action}
      </div>
      {isEmpty ? <p className="py-2 text-sm text-muted-foreground">{empty}</p> : children}
    </section>
  );
}

/** One day's heading + rows inside a section. */
export function DayGroup({ heading, children }: { heading: string; children: ReactNode }) {
  return (
    <div className="mt-2 min-w-0 first:mt-0">
      <h3 className="mb-0.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {heading}
      </h3>
      <ul>{children}</ul>
    </div>
  );
}

/** A tappable event row (40px min height): colour bar, time, title, optional trailing chip. */
export function EventRow({
  color, time, title, sub, chip, chipTone = "default", onClick, trailing, testId,
}: {
  color: string;
  time: string;
  title: ReactNode;
  sub?: string | null;
  chip?: string | null;
  chipTone?: "default" | "sale" | "urgent";
  onClick: () => void;
  trailing?: ReactNode;
  testId?: string;
}) {
  return (
    <li data-testid={testId} className="flex min-w-0 items-center gap-1">
      <button
        type="button"
        onClick={onClick}
        className="flex min-h-10 min-w-0 flex-1 items-center gap-2 rounded-md px-1.5 py-1 text-left text-sm hover:bg-accent"
      >
        <span aria-hidden className="h-6 w-1 shrink-0 rounded-full" style={{ backgroundColor: color }} />
        <span className="w-14 shrink-0 truncate text-xs text-muted-foreground">{time}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate">{title}</span>
          {sub && <span className="block truncate text-xs text-muted-foreground">{sub}</span>}
        </span>
        {chip && (
          <span
            className={cn(
              "shrink-0 rounded-full px-2 py-0.5 text-xs font-medium",
              chipTone === "urgent" && "bg-red-500 text-white",
              chipTone === "sale" && "bg-purple-500/15 text-purple-700 dark:text-purple-300",
              chipTone === "default" && "bg-primary/10 text-primary",
            )}
          >
            {chip}
          </span>
        )}
      </button>
      {trailing}
    </li>
  );
}
