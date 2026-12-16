"use client";

import { useState } from "react";
import { toast } from "sonner";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bell, Check, Plus, Trash2, X } from "lucide-react";
import { dayKey, type AgendaEvent } from "@/lib/agenda";
import { urlFromText } from "@/lib/notes";
import { buttonVariants } from "@/components/ui/button";
import { useNow } from "@/hooks/useNow";
import type { TicketSummary } from "@/lib/bookmark-ticket";
import { ticketSummaryLine } from "@/lib/bookmark-ticket";
import { compactSpan } from "./countdown-label";
import { CompactEmpty } from "./CompactEmpty";
import { TicketSalesSection } from "./TicketSalesSection";
import { RemindersSection } from "./RemindersSection";
import { PersonalSection } from "./PersonalSection";
import { ExplorerStrip } from "./ExplorerStrip";
import {
  SALE_DAYS, daysUntil, clock, listDay, notSkipped, personalDays, upcomingReminders, upcomingSales, type HomeBookmark,
} from "./home-sections";

export { countdownLabel, daysUntil, type HomeBookmark } from "./home-sections";

export interface HomeNote {
  id: string;
  text: string;
  url?: string | null;
}

interface HomeDashboardProps {
  firstName: string;
  nowIso: string;
  timeZone: string;
  /** Sale + personal events (Explorer events are ignored here). */
  events: AgendaEvent[];
  /** Explorer events for the "This week in Explorer" strip. */
  explorer?: AgendaEvent[];
  countdowns: HomeBookmark[];
  bookmarks: HomeBookmark[];
  notes: HomeNote[];
  /** "Tickets I hold" over every future got-ticket bookmark (server-computed). */
  tickets?: TicketSummary;
}

const TICK_MS = 60_000;

function hourIn(date: Date, timeZone: string): number {
  return Number(
    new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", hourCycle: "h23" }).format(date),
  );
}

export function greetingFor(hour: number): string {
  if (hour < 5) return "Good night";
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

/** "2 today · 3 sales, next opens in 5 h" — counts only what home shows. */
function summarize(
  sales: AgendaEvent[],
  personalTodayIds: string[],
  reminderTodayIds: string[],
  now: Date,
  timeZone: string,
): string {
  const parts: string[] = [];
  const n = new Set([...personalTodayIds, ...reminderTodayIds]).size;
  // With no events each section already has its own empty state — don't repeat it here.
  if (n > 0) parts.push(`${n} event${n === 1 ? "" : "s"} today`);
  const next = sales.find((s) => new Date(s.start).getTime() > now.getTime());
  if (next) {
    const ms = new Date(next.start).getTime() - now.getTime();
    const days = daysUntil(next.start, now, timeZone);
    // Under 48 h away, a clock time reads better than "32 h".
    const when =
      ms < 48 * 3_600_000 && days <= 1 && !next.allDay
        ? `${days === 0 ? "today" : "tomorrow"} ${clock(next.start, timeZone)}`
        : `in ${compactSpan(ms)}`;
    parts.push(`${sales.length === 1 ? "1 sale opens" : `${sales.length} sales, next opens`} ${when}`);
  }
  return parts.join(" · ");
}

const card = "rounded-xl border bg-card p-3 sm:p-4";
const heading = "mb-3 text-sm font-semibold";

export function HomeDashboard(props: HomeDashboardProps) {
  const { firstName, timeZone, events } = props;
  const router = useRouter();
  const now = useNow(TICK_MS, props.nowIso);

  const [bookmarks, setBookmarks] = useState(props.bookmarks);
  const [pinned, setPinned] = useState(props.countdowns);
  // Resync local copies when the server props change (e.g. after router.refresh()).
  const [seenBookmarks, setSeenBookmarks] = useState(props.bookmarks);
  const [seenCountdowns, setSeenCountdowns] = useState(props.countdowns);
  if (props.bookmarks !== seenBookmarks) {
    setSeenBookmarks(props.bookmarks);
    setBookmarks(props.bookmarks);
  }
  if (props.countdowns !== seenCountdowns) {
    setSeenCountdowns(props.countdowns);
    setPinned(props.countdowns);
  }
  const [notes, setNotes] = useState(props.notes);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);

  const dateLabel = new Intl.DateTimeFormat("en-GB", {
    timeZone, weekday: "long", day: "numeric", month: "long",
  }).format(now);
  const explorer = props.explorer ?? [];
  const todayKey = dayKey(now, timeZone);
  const sales = upcomingSales(events, now);
  const personalToday = personalDays(events, now, timeZone).find((d) => d.date === todayKey)?.items ?? [];
  const remindersToday = upcomingReminders(bookmarks, now, timeZone).filter(
    (b) => listDay(b, now, timeZone) === todayKey,
  );
  const bookmarkedIds = new Set(bookmarks.map((b) => b.eventId));
  // Mirrors RemindersSection's own empty rule so an empty one collapses to a slim line.
  const remindersEmpty =
    pinned.filter(notSkipped).length === 0 &&
    upcomingReminders(bookmarks, now, timeZone).length === 0 &&
    !(props.tickets && ticketSummaryLine(props.tickets));
  const summary = summarize(
    sales,
    personalToday.map((e) => e.id),
    remindersToday.map((b) => b.eventId),
    now,
    timeZone,
  );

  // Every item carries its own start, so the deep link lands on the right day
  // even for a bookmark outside the loaded event window.
  const openEvent = (id: string, startIso: string) => {
    router.push(`/calendar?event=${id}&date=${dayKey(new Date(startIso), timeZone)}`);
  };

  async function setCountdown(b: HomeBookmark, countdown: boolean) {
    setError(null);
    const byStart = (x: HomeBookmark, y: HomeBookmark) => x.start.localeCompare(y.start);
    const next = { ...b, countdown };
    setBookmarks((list) => list.map((x) => (x.eventId === b.eventId ? next : x)));
    setPinned((list) =>
      countdown
        ? list.some((x) => x.eventId === b.eventId) ? list : [...list, next].sort(byStart)
        : list.filter((x) => x.eventId !== b.eventId),
    );
    try {
      const res = await fetch(`/api/bookmarks/${b.eventId}/countdown`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ countdown }),
      });
      if (!res.ok) throw new Error();
    } catch {
      // Revert only this item so a concurrent toggle on another one survives.
      setBookmarks((list) => list.map((x) => (x.eventId === b.eventId ? { ...x, countdown: b.countdown } : x)));
      setPinned((list) =>
        countdown
          ? list.filter((x) => x.eventId !== b.eventId)
          : list.some((x) => x.eventId === b.eventId) ? list : [...list, b].sort(byStart),
      );
      setError("Could not update the countdown");
    }
  }

  /** Explorer card's "Want" toggle: optimistic add/remove via PUT /api/events/:id/bookmark, reverted on failure. */
  async function toggleWant(e: AgendaEvent, on: boolean) {
    setError(null);
    const had = bookmarks.find((x) => x.eventId === e.id);
    const added: HomeBookmark = {
      eventId: e.id, title: e.title, start: e.start, end: e.end, allDay: e.allDay, color: e.color,
      countdown: false, location: e.location, category: e.category, status: "want",
    };
    setBookmarks((l) => (on ? (l.some((x) => x.eventId === e.id) ? l : [...l, added]) : l.filter((x) => x.eventId !== e.id)));
    try {
      const res = await fetch(`/api/events/${e.id}/bookmark`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bookmarked: on }),
      });
      if (!res.ok) throw new Error();
      toast(on ? `Added to Reminders: ${e.title}` : `Removed from Reminders: ${e.title}`);
    } catch {
      setBookmarks((l) => (on ? l.filter((x) => x.eventId !== e.id) : had ? [...l, had] : l));
      setError("Could not update the bookmark");
    }
  }

  async function saveNote() {
    const text = draft.trim();
    if (!text) return;
    const tempId = `tmp-${Date.now()}`;
    setDraft("");
    setError(null);
    setNotes((l) => [{ id: tempId, text, url: urlFromText(text) }, ...l]);
    try {
      const res = await fetch("/api/notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      if (!res.ok) throw new Error();
      const saved: HomeNote = await res.json();
      setNotes((l) => l.map((n) => (n.id === tempId ? { id: saved.id, text: saved.text, url: saved.url } : n)));
    } catch {
      setNotes((l) => l.filter((n) => n.id !== tempId));
      setDraft(text);
      setError("Could not save the note");
    }
  }

  async function mutateNote(note: HomeNote, init: RequestInit, kind: "done" | "delete") {
    const index = notes.findIndex((n) => n.id === note.id);
    setError(null);
    setNotes((l) => l.filter((n) => n.id !== note.id));
    try {
      const res = await fetch(`/api/notes/${note.id}`, init);
      if (!res.ok) throw new Error();
    } catch {
      setNotes((l) => {
        if (l.some((n) => n.id === note.id)) return l;
        const next = [...l];
        next.splice(Math.min(Math.max(index, 0), next.length), 0, note);
        return next;
      });
      setError("Could not update the note");
      return;
    }
    toast(kind === "done" ? "Note marked done" : "Note deleted", {
      action: { label: "Undo", onClick: () => void undoNote(note, index, kind) },
    });
  }

  async function undoNote(note: HomeNote, index: number, kind: "done" | "delete") {
    const restore = (n: HomeNote) =>
      setNotes((l) => {
        const next = [...l];
        next.splice(Math.min(Math.max(index, 0), next.length), 0, n);
        return next;
      });
    setError(null);
    try {
      // A deleted note is gone server-side, so undo re-creates it (new id).
      const res =
        kind === "done"
          ? await fetch(`/api/notes/${note.id}`, {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ done: false }),
            })
          : await fetch("/api/notes", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ text: note.text }),
            });
      if (!res.ok) throw new Error();
      if (kind === "delete") {
        const saved: HomeNote = await res.json();
        restore({ id: saved.id, text: saved.text, url: saved.url });
      } else {
        restore(note);
      }
    } catch {
      setError("Could not undo");
    }
  }

  // Brand-new account: nothing in any section yet.
  const isEmpty =
    sales.length === 0 && bookmarks.length === 0 && personalDays(events, now, timeZone).length === 0;

  return (
    <div className="space-y-4 sm:space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">
          {greetingFor(hourIn(now, timeZone))}
          {firstName ? `, ${firstName}` : ""}
        </h1>
        <p className="text-sm text-muted-foreground">{dateLabel}</p>
        {summary && <p className="mt-1 text-sm">{summary}</p>}
      </header>

      {error && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 rounded-md border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm"
        >
          <span>{error}</span>
          <button
            type="button"
            aria-label="Dismiss error"
            onClick={() => setError(null)}
            className="shrink-0 rounded p-1 hover:bg-accent max-sm:-m-2 max-sm:p-3"
          >
            <X className="size-3.5" />
          </button>
        </div>
      )}

      {/* Phones: one stack ordered Sales → Reminders → Explorer → Personal → Quick capture (the column wrappers dissolve via `contents`). lg+: left column, and Quick capture + Explorer on the right. */}
      <div className="flex flex-col gap-4 sm:gap-6 lg:grid lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="min-w-0 max-lg:contents lg:space-y-4">
          <div className="order-1 min-w-0">
            {sales.length === 0 ? (
              <CompactEmpty label="Ticket sales" emoji="🎫" text={`no sales opening in the next ${SALE_DAYS} days`} />
            ) : (
              <TicketSalesSection sales={sales} now={now} timeZone={timeZone} onOpen={openEvent} />
            )}
          </div>
          <div className="order-2 min-w-0">
            {remindersEmpty ? (
              <CompactEmpty
                label="Reminders"
                emoji="🔔"
                text="bookmark an event in the calendar to get reminded"
              />
            ) : (
              <RemindersSection
                bookmarks={bookmarks}
                pinned={pinned}
                tickets={props.tickets}
                now={now}
                timeZone={timeZone}
                onOpen={openEvent}
                onToggleCountdown={(b, on) => void setCountdown(b, on)}
              />
            )}
          </div>
          <div className="order-4 min-w-0">
            <PersonalSection events={events} now={now} timeZone={timeZone} onOpen={openEvent} />
          </div>
          {isEmpty && (
            <div className="order-6 text-center">
              {/* /calendar has no "create" query param, so this opens the calendar where the + button lives. */}
              <Link href="/calendar" className={buttonVariants({ size: "sm" }) + " max-sm:h-10"}>
                <Plus /> Create your first event
              </Link>
            </div>
          )}
        </div>

        <aside className="min-w-0 max-lg:contents lg:space-y-4">
          <ExplorerStrip
            events={explorer}
            now={now}
            timeZone={timeZone}
            onOpen={openEvent}
            layout="column"
            className="order-3 lg:order-2"
            bookmarkedIds={bookmarkedIds}
            onToggleBookmark={(e, on) => void toggleWant(e, on)}
          />
          <section aria-label="Quick capture" className={card + " order-5 lg:order-1"}>
            <h2 className={heading}>Quick capture</h2>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void saveNote();
              }}
              className="flex gap-2"
            >
              <input
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="A thought, a to-do, a ticket link…"
                aria-label="Quick note"
                maxLength={2000}
                className="min-w-0 flex-1 rounded-md border bg-background px-3 py-1.5 text-base sm:text-sm"
              />
              <button type="submit" disabled={!draft.trim()} className={buttonVariants({ size: "sm" }) + " max-sm:h-10"}>
                Save
              </button>
            </form>
            {notes.length > 0 && (
              <ul className="mt-3 space-y-1.5">
                {notes.map((n) => {
                  // Temp rows have no server id yet; acting on them would 404 or orphan the note.
                  const pending = n.id.startsWith("tmp-");
                  return (
                  <li key={n.id} className="flex items-start gap-2 text-sm">
                    <button
                      type="button"
                      aria-label={`Mark done: ${n.text}`}
                      disabled={pending}
                      onClick={() => mutateNote(n, {
                        method: "PATCH",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ done: true }),
                      }, "done")}
                      className="group/check mt-0.5 flex size-5 shrink-0 items-center justify-center rounded border border-muted-foreground/60 hover:bg-accent sm:size-4 disabled:opacity-50"
                    >
                      {/* Unchecked until hovered/focused, so it never looks already ticked. */}
                      <Check className="size-3 text-primary opacity-30 transition-opacity sm:opacity-0 group-hover/check:opacity-60 group-focus-visible/check:opacity-60" />
                    </button>
                    <div className="min-w-0 flex-1">
                      <div className="break-words">{n.text}</div>
                      {n.url && (
                        <Link
                          href={`/tickets?url=${encodeURIComponent(n.url)}`}
                          className="text-xs font-medium text-primary hover:underline"
                        >
                          Scan in Event Section →
                        </Link>
                      )}
                    </div>
                    <button
                      type="button"
                      aria-label={`Delete note: ${n.text}`}
                      disabled={pending}
                      onClick={() => mutateNote(n, { method: "DELETE" }, "delete")}
                      className="shrink-0 rounded p-1 text-muted-foreground hover:bg-accent disabled:opacity-50 max-sm:-m-2 max-sm:p-3"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </li>
                  );
                })}
              </ul>
            )}
            <Link
              href="/settings"
              className="mt-2 inline-flex min-h-10 items-center gap-1 rounded-md text-xs font-medium text-primary hover:underline"
            >
              <Bell className="size-3.5" /> Reminders setup
            </Link>
          </section>
        </aside>
      </div>
    </div>
  );
}
