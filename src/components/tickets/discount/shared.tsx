"use client";

import { useState } from "react";
import { Copy, Check } from "lucide-react";
import { toast } from "sonner";

/**
 * Parses a "YYYY-MM-DD" as a date-only value in the device's local timezone,
 * or null when it isn't a real, strict "YYYY-MM-DD" calendar date.
 * `new Date("YYYY-MM-DD")` parses as UTC midnight, which shifts a day
 * backwards in any timezone west of UTC — split the string instead.
 *
 * The server (route.ts's isoDateOnly()) already rejects anything but a
 * strict, real calendar date before persisting a fresh scan result — but
 * results are also persisted verbatim in localStorage, so an entry saved
 * before that server-side guard existed (an AI-returned "Ongoing"/"TBD"/
 * "Sept 2026") can still be sitting there. Returning null here instead of an
 * Invalid Date lets formatValidity() skip it instead of crash-looping the
 * whole section on every mount via Intl.DateTimeFormat.
 */
export function parseDateOnly(dateStr: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!m) return null;
  const [, yStr, moStr, dStr] = m;
  const y = Number(yStr);
  const mo = Number(moStr);
  const d = Number(dStr);
  const date = new Date(y, mo - 1, d);
  const isReal = date.getFullYear() === y && date.getMonth() === mo - 1 && date.getDate() === d;
  return isReal ? date : null;
}

/** Days until an end date (YYYY-MM-DD), or null if absent/past. */
export function daysUntil(endDate: string | null): number | null {
  if (!endDate) return null;
  const end = new Date(`${endDate}T23:59:59`).getTime();
  if (Number.isNaN(end)) return null;
  const diff = Math.ceil((end - Date.now()) / 86_400_000);
  return diff >= 0 ? diff : null;
}

/** True only for a valid end date that is already in the past. */
export function isExpired(endDate: string | null): boolean {
  if (!endDate || !parseDateOnly(endDate)) return false;
  return new Date(`${endDate}T23:59:59`).getTime() < Date.now();
}

export function domainOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** Small copy-to-clipboard button for promo codes. */
export function CopyCode({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(code);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        } catch {
          toast.error("Couldn't copy");
        }
      }}
      className="inline-flex min-h-10 items-center gap-1 rounded-md border border-dashed border-primary/50 bg-primary/5 px-2.5 py-0.5 font-mono text-xs font-medium text-primary transition-colors hover:bg-primary/10 sm:min-h-7"
      title="Copy code"
    >
      {code}
      {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
    </button>
  );
}
