import { countdownLabel, type HomeBookmark } from "./home-sections";

/** Compact span for Home pills: "45 m", "32 h" (under 48 h), "8 d". */
export { formatSpan as compactSpan } from "./home-sections";

/** Reminder countdown in the same compact units as sales ("in 45 m", "in 8 d"); Today/Now/Tomorrow unchanged. */
export function compactCountdown(
  p: Pick<HomeBookmark, "start" | "end" | "allDay">,
  now: Date,
  timeZone: string,
): string {
  return countdownLabel(p, now, timeZone)
    .replace(/^in (\d+) min$/, "in $1 m")
    .replace(/^in (\d+) days$/, "in $1 d");
}
