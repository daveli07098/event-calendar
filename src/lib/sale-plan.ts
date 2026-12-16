import { useCallback, useSyncExternalStore } from "react";

export const SALE_PLAN_ITEMS = ["login", "card", "count", "code", "page"] as const;
export type SalePlanItem = (typeof SALE_PLAN_ITEMS)[number];
/** "page" = the ticket page link was opened (ticked by tapping the link, not a checkbox). */
export const SALE_PLAN_TOTAL = SALE_PLAN_ITEMS.length;

const key = (eventId: string) => `sale-plan:${eventId}`;
const CHANGE = "sale-plan-change";

export function readSalePlan(eventId: string): SalePlanItem[] {
  try {
    const raw = JSON.parse(localStorage.getItem(key(eventId)) ?? "[]");
    return Array.isArray(raw) ? SALE_PLAN_ITEMS.filter((i) => raw.includes(i)) : [];
  } catch {
    return [];
  }
}

export function writeSalePlan(eventId: string, done: SalePlanItem[]): void {
  try {
    if (done.length) localStorage.setItem(key(eventId), JSON.stringify(done));
    else localStorage.removeItem(key(eventId));
  } catch {
    // storage unavailable (private mode / quota): the checklist just doesn't persist
  }
  window.dispatchEvent(new Event(CHANGE));
}

function subscribe(cb: () => void) {
  window.addEventListener(CHANGE, cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener(CHANGE, cb);
    window.removeEventListener("storage", cb);
  };
}

/** Per-device checklist state for one sale event (localStorage; empty on the server). */
export function useSalePlan(eventId: string): [SalePlanItem[], (item: SalePlanItem) => void] {
  const snap = useSyncExternalStore(
    subscribe,
    () => localStorage.getItem(key(eventId)) ?? "",
    () => "",
  );
  const done = snap ? readSalePlan(eventId) : [];
  const toggle = useCallback((item: SalePlanItem) => {
    const cur = readSalePlan(eventId);
    writeSalePlan(eventId, cur.includes(item) ? cur.filter((i) => i !== item) : [...cur, item]);
  }, [eventId]);
  return [done, toggle];
}
