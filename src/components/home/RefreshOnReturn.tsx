"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** Re-render the server page after the tab was hidden at least this long. */
export const STALE_AFTER_MS = 5 * 60_000;
/** ...but never refresh more than once per this interval. */
export const MIN_REFRESH_GAP_MS = 60_000;

/** Decides whether a tab that just became visible should refresh. Pure, so it is unit-testable. */
export function shouldRefresh(now: number, hiddenAt: number | null, lastRefreshAt: number): boolean {
  return hiddenAt !== null && now - hiddenAt >= STALE_AFTER_MS && now - lastRefreshAt >= MIN_REFRESH_GAP_MS;
}

/** Home is server-rendered once; this refetches it when the user returns to a long-hidden tab. */
export function RefreshOnReturn() {
  const router = useRouter();
  useEffect(() => {
    let hiddenAt: number | null = null;
    let lastRefreshAt = 0;
    const onChange = () => {
      const now = Date.now();
      if (document.visibilityState === "hidden") {
        hiddenAt = now;
        return;
      }
      if (shouldRefresh(now, hiddenAt, lastRefreshAt)) {
        lastRefreshAt = now;
        router.refresh();
      }
      hiddenAt = null;
    };
    document.addEventListener("visibilitychange", onChange);
    return () => document.removeEventListener("visibilitychange", onChange);
  }, [router]);
  return null;
}
