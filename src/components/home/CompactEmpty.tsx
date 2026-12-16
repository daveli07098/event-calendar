import type { ReactNode } from "react";

/** Slim one-line stand-in for a Home section with nothing to show ("👤 Personal · nothing in the next 7 days"). */
export function CompactEmpty({
  label, emoji, text, action, className = "",
}: {
  label: string;
  emoji: string;
  text: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <section
      aria-label={label}
      className={`flex min-w-0 items-center justify-between gap-2 rounded-xl border bg-card px-3 py-1.5 text-sm text-muted-foreground sm:px-4 ${className}`}
    >
      <p className="min-w-0 truncate">
        <span aria-hidden className="mr-1.5">{emoji}</span>
        <span className="font-semibold text-foreground">{label}</span> · {text}
      </p>
      {action}
    </section>
  );
}
