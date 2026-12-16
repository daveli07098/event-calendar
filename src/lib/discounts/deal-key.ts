import type { DiscountScanResult } from "./types";

/**
 * Stable identity for a deal across re-scans, so "already added to calendar"
 * survives a reload and a re-check of the same source. Built from fields a
 * re-scan reproduces for an unchanged promotion (source + promo code + title +
 * end date) rather than the scan timestamp or AI provider, which always change.
 */
export function dealKey(
  r: Pick<DiscountScanResult, "sourceUrl" | "promoCode" | "title" | "endDate">,
): string {
  return [r.sourceUrl, r.promoCode, r.title, r.endDate]
    .map((s) => (s ?? "").trim().toLowerCase())
    .join("|");
}

/** Highest percentage mentioned in "30%", "up to 70%", "買一送一 50% off" ... or null. */
export function parsePercent(text: string | null | undefined): number | null {
  if (!text) return null;
  let best: number | null = null;
  for (const m of text.matchAll(/(\d+(?:\.\d+)?)\s*%/g)) {
    const n = Number(m[1]);
    if (best === null || n > best) best = n;
  }
  return best;
}
