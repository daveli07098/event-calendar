"use client";

import { WORLDCUP_ENABLED } from "@/lib/features";
import { useState, useRef, useEffect, useLayoutEffect, useCallback, useMemo } from "react";
import dynamic from "next/dynamic";
import type FullCalendar from "@fullcalendar/react";
import type { CalendarApi } from "@fullcalendar/core";
import type {
  DateSelectArg,
  EventClickArg,
  EventDropArg,
  DatesSetArg,
  EventContentArg,
  MoreLinkArg,
} from "@fullcalendar/core";
import type {
  DateClickArg,
  EventResizeDoneArg,
} from "@fullcalendar/interaction";
import { Plus, Search } from "lucide-react";
import { toast } from "sonner";
import type { CalendarType, EventType, EventFormData, BookmarkedEvent } from "@/types";
import { CATEGORY_EMOJI } from "@/types";
import { detectLocationTag } from "@/lib/location-tags";
import { BookmarkPopover } from "@/components/calendar/BookmarkPopover";
import { EventReminder } from "@/components/calendar/EventReminder";
import { useTheme } from "@/context/ThemeContext";
import { parseGroupMatch, parseKnockoutMatch } from "@/lib/worldcup";
import { getTeamFlag } from "@/lib/team-flags";
import { cn } from "@/lib/utils";
import { UpcomingAgenda } from "@/components/agenda/UpcomingAgenda";
import { AGENDA_DAYS, addDaysToKey, dayKey, eventDaySpan, formatDayKeyShort, isLongSpan, type AgendaEvent } from "@/lib/agenda";
import { SALE_TICKET_CALENDAR_NAME, isExplorerCalendarName } from "@/lib/calendar-names";
import { findClashes, type ClashEvent } from "@/lib/clash";
import { isSaleEvent, matchesQuickFilter, type QuickFilterState } from "@/components/calendar/QuickFilterBar";

/** "upcoming" is our own agenda (outside FullCalendar); the rest are FC view names. */
export type CalendarViewName = "upcoming" | "dayGridMonth" | "timeGridWeek" | "timeGridDay" | "listWeek";
const VIEW_STORAGE_KEY = "calendar.view";
const VIEW_TABS: { view: CalendarViewName; label: string }[] = [
  { view: "upcoming", label: "Upcoming" },
  { view: "dayGridMonth", label: "Month" },
  { view: "timeGridWeek", label: "Week" },
  { view: "timeGridDay", label: "Day" },
  { view: "listWeek", label: "List" },
];
const isViewName = (v: unknown): v is CalendarViewName =>
  VIEW_TABS.some((t) => t.view === v);

// Heavy pieces load as their own chunks: FullCalendar (+4 plugins) is only
// needed for the grid views, EventModal only once an event is opened, the day
// panel only after a date is picked. The import() calls stay literal inside
// dynamic() (Next matches them for preloading); prefetchChunks repeats them.
const CalendarGrid = dynamic(() => import("@/components/calendar/CalendarGrid"), {
  ssr: false,
  loading: () => <div className="h-full w-full animate-pulse rounded-md bg-muted/30" aria-busy="true" />,
});
const EventModal = dynamic(
  () => import("@/components/events/EventModal").then((m) => m.EventModal),
  { ssr: false },
);
const DayDetailPanel = dynamic(
  () => import("@/components/calendar/DayDetailPanel").then((m) => m.DayDetailPanel),
  { ssr: false },
);

// Static FullCalendar config — module constants so FC sees stable references.
const HEADER_TOOLBAR_MOBILE = { left: "menu prev,next", center: "title", right: "search today" };
const HEADER_TOOLBAR_DESKTOP = { left: "prev,next today", center: "title", right: "" };
const VIEWS_MOBILE = {
  // Short list-week title on phones ("Oct 26 – Nov 1") so the toolbar stays one row
  listWeek: { titleFormat: { month: "short", day: "numeric" } as const },
  // A full week is unreadable on a phone: the Week tab shows 3 days there
  timeGridWeek: { type: "timeGrid", duration: { days: 3 } },
};
const EVENT_ORDER = "rank,start,-duration,allDay,title";
const DEFAULT_COLOR = "#4285f4";
/** "🔔 Event Reminder" colour — matches the sidebar's virtual row swatch. */
const REMINDER_COLOR = "#f59e0b";
const REMINDER_PREFIX = "🔔 ";
/** Clash warning marker (A5) — prefixed to grid titles; Upcoming rows show the full line. */
const CLASH_PREFIX = "⚠️ ";
const NO_IDS: ReadonlySet<string> = new Set();
/** Skip a tab-visible agenda refetch when the last one started this recently. */
const VISIBLE_REFETCH_MIN_MS = 60_000;

/** Local (browser time zone) YYYY-MM-DD — same as toLocaleDateString("en-CA"), minus Intl. */
function localDayKey(d: Date): string {
  const m = d.getMonth() + 1;
  const day = d.getDate();
  return `${d.getFullYear()}-${m < 10 ? "0" : ""}${m}-${day < 10 ? "0" : ""}${day}`;
}

/** Warm the lazy chunks so the first Month switch / event open / day tap is instant. */
function prefetchChunks() {
  void import("@/components/calendar/CalendarGrid");
  void import("@/components/events/EventModal");
  void import("@/components/calendar/DayDetailPanel");
}

/** Run `fn` when the browser is idle (setTimeout fallback); returns a canceller. */
function onIdle(fn: () => void): () => void {
  if (typeof window.requestIdleCallback === "function") {
    const id = window.requestIdleCallback(fn, { timeout: 4000 });
    return () => window.cancelIdleCallback(id);
  }
  const id = window.setTimeout(fn, 1500);
  return () => window.clearTimeout(id);
}

const AGENDA_PAST_DAYS = 1;
const AGENDA_FUTURE_DAYS = AGENDA_DAYS;

function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

/** Client-side EventType -> AgendaEvent (agenda-data's toAgendaEvent is server-only). */
function eventToAgenda(e: EventType, calendars: CalendarType[]): AgendaEvent {
  const cal = e.calendar ?? calendars.find((c) => c.id === e.calendarId);
  return {
    id: e.id,
    title: e.title,
    start: e.startTime,
    end: e.endTime,
    allDay: e.allDay,
    calendarId: e.calendarId,
    calendarName: cal?.name ?? "",
    color: cal?.color ?? "#4285f4",
    category: e.category,
    location: e.location,
    isSale: cal?.name === SALE_TICKET_CALENDAR_NAME,
  };
}

/**
 * For a World Cup match event, return its two team names with flags prepended
 * (e.g. "🇲🇽 墨西哥" / "🇿🇦 南非"). Returns null for non-match events so the
 * caller falls back to the plain title. Knockout placeholders (e.g. "M73勝者")
 * simply get no flag.
 */
function worldCupMatchTeams(
  ev: EventType | undefined,
): { home: string; away: string; kickoff: string } | null {
  if (!ev) return null;
  const g = parseGroupMatch(ev);
  const m = g ?? parseKnockoutMatch(ev);
  if (!m) return null;
  const flag = (t: string) => {
    const f = getTeamFlag(t);
    return f ? `${f} ${t}` : t;
  };
  return { home: flag(m.home), away: flag(m.away), kickoff: m.kickoff };
}

/** Derive a short region label from a location string for badge display. */
function regionLabel(location: string | null | undefined): string | null {
  if (!location) return null;
  if (location.includes("香港") || location.toLowerCase().includes("hong kong")) return "HK";
  return null;
}

/** True when the ISO timestamp falls on the local calendar's "today". */
function isTodayLocal(iso: string): boolean {
  const d = new Date(iso);
  const now = new Date();
  return (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  );
}

/**
 * YYYY-MM-DD of the FullCalendar day cell under a pointer event. A multi-day
 * bar is positioned inside its first cell of the row, so `el.closest()` would
 * give the segment start; hit-testing the cells' boxes finds the day clicked.
 */
function clickedDayUnder(jsEvent: MouseEvent, el: HTMLElement): string | null {
  const root = el.closest(".fc");
  if (!root) return null;
  const { clientX: x, clientY: y } = jsEvent;
  for (const cell of root.querySelectorAll<HTMLElement>(".fc-daygrid-day[data-date]")) {
    const r = cell.getBoundingClientRect();
    if (r.width > 0 && x >= r.left && x < r.right && y >= r.top && y < r.bottom) {
      const d = cell.getAttribute("data-date");
      if (d && /^\d{4}-\d{2}-\d{2}$/.test(d)) return d;
    }
  }
  return null;
}

interface CalendarViewProps {
  initialEvents: EventType[];
  /** Events for the Upcoming agenda (now-1d .. now+AGENDA_DAYS), loaded server-side */
  initialAgendaEvents?: AgendaEvent[];
  initialNow?: string;
  calendars: CalendarType[];
  /** Called externally (e.g. search) to open a specific event by id in the modal */
  openEventId?: string | null;
  onOpenEventHandled?: () => void;
  /** Callback to open the search dialog — used by the FC toolbar custom button */
  onSearchOpen?: () => void;
  /** Mobile: opens the sidebar drawer */
  onMobileMenuOpen?: () => void;
  /** Called when an event modal opens — used to update the URL (id + ISO start date) */
  onEventOpen?: (id: string, startTime: string) => void;
  /** Called when the event modal closes — used to clear the URL params */
  onEventClose?: () => void;
  /** Quick filter bar selection (categories narrow Explorer events; sales toggle) — undefined = show all */
  quickFilter?: QuickFilterState;
  /** Active location (country) filter — null = show all */
  locationFilter?: string | null;
  /** Called on mount with a gotoDate function so parent can navigate the calendar */
  onGotoDateReady?: (fn: (date: Date) => void) => void;
  /** Called whenever FullCalendar's visible period changes (current-range start) — keeps the sidebar mini calendar in step */
  onVisibleDateChange?: (date: Date) => void;
  /** Bookmarked events (all calendars) — shown in the header "Event Reminders" popover */
  bookmarks?: BookmarkedEvent[];
  /** "🔔 Event Reminder" on: bookmarked events bypass calendar visibility and
   *  every filter, and are marked with 🔔 in the grid and Upcoming. */
  showReminders?: boolean;
  /** Open a bookmarked event from the popover */
  onBookmarkSelect?: (eventId: string) => void;
  /** Toggle a bookmark; rejects on API failure so the modal can revert */
  onBookmarkToggle?: (eventId: string, bookmarked: boolean) => Promise<void>;
}

export function CalendarView({ initialEvents, initialAgendaEvents, initialNow, calendars, openEventId, onOpenEventHandled, onSearchOpen, onMobileMenuOpen, onEventOpen, onEventClose, quickFilter, locationFilter, onGotoDateReady, onVisibleDateChange, bookmarks, showReminders = false, onBookmarkSelect, onBookmarkToggle }: CalendarViewProps) {
  const [events, setEvents] = useState<EventType[]>(initialEvents);
  const [agendaEvents, setAgendaEvents] = useState<AgendaEvent[]>(initialAgendaEvents ?? []);
  // Always starts as "upcoming" (SSR-safe); the stored / deep-link view is
  // resolved in a layout effect after hydration (before the first client
  // paint), and the body renders nothing until then. Reading localStorage in a
  // lazy initializer instead would mismatch the server HTML.
  const [view, setView] = useState<CalendarViewName>("upcoming");
  const [viewReady, setViewReady] = useState(false);
  // Only read by FullCalendar at construction; cleared after the first datesSet
  // so a later remount (Upcoming -> Month) starts on today, not the old deep link.
  const [initialDate, setInitialDate] = useState<string | undefined>(undefined);
  const deepLinkRef = useRef(false);
  // Set when a deep link forced the starting view: that view must not be
  // persisted as the user's choice by the first datesSet.
  const skipPersistViewRef = useRef(false);
  // Local YYYY-MM-DD start of FullCalendar's visible range (list rows collapse onto it)
  const [rangeStartLocal, setRangeStartLocal] = useState<string | null>(null);
  // Read by the event-click handler without re-creating it on every navigation
  const rangeStartLocalRef = useRef<string | null>(null);
  useEffect(() => { rangeStartLocalRef.current = rangeStartLocal; }, [rangeStartLocal]);
  const timeZone = useMemo(() => browserTimeZone(), []);
  const calendarRef = useRef<FullCalendar>(null);
  const [isMobile, setIsMobile] = useState(false);
  const { theme } = useTheme();
  const worldCupActive = WORLDCUP_ENABLED && theme.eventTheme === "worldcup";

  // Expose gotoDate to parent on mount. When the Upcoming agenda is showing
  // (no FullCalendar mounted) jump to the month view on that date instead.
  useEffect(() => {
    if (!onGotoDateReady) return;
    onGotoDateReady((date: Date) => {
      const api: CalendarApi | undefined = calendarRef.current?.getApi();
      if (api) {
        api.gotoDate(date);
      } else {
        setInitialDate(localDayKey(date));
        // Grid view whose chunk is still loading keeps its view; Upcoming jumps to Month
        setView((v) => (v === "upcoming" ? "dayGridMonth" : v));
      }
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Layout effects (here and below): the breakpoint and starting view are
  // settled before the first client paint, so FullCalendar is constructed once
  // with the right options and there's no blank/flash frame.
  useLayoutEffect(() => {
    const mq = window.matchMedia("(max-width: 767px)");
    // eslint-disable-next-line react-hooks/set-state-in-effect -- matchMedia only exists after mount
    setIsMobile(mq.matches);
    const handler = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, []);

  // Resolve the starting view after mount: a deep link (?date= / ?event=) wins
  // so the target is visible; otherwise the last chosen view; otherwise the
  // Upcoming agenda (desktop and mobile alike).
  useLayoutEffect(() => {
    let stored: CalendarViewName = "upcoming";
    try {
      const raw = localStorage.getItem(VIEW_STORAGE_KEY);
      if (isViewName(raw)) stored = raw;
    } catch { /* blocked storage → default */ }
    const params = new URLSearchParams(window.location.search);
    const date = params.get("date");
    const hasDeepLink = !!(date || params.get("event"));
    let next = stored;
    if (hasDeepLink) {
      deepLinkRef.current = true;
      // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time restore on mount
      if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) setInitialDate(date);
      if (stored === "upcoming") {
        next = "dayGridMonth";
        skipPersistViewRef.current = true;
      }
    }
    setView(next);
    setViewReady(true);
  }, []);

  const [dayPanelDate, setDayPanelDate] = useState<string | null>(null);

  const changeViewTo = useCallback((next: CalendarViewName) => {
    // Switching FC -> FC keeps the mounted calendar (and its date); datesSet syncs `view`.
    const api: CalendarApi | undefined = calendarRef.current?.getApi();
    if (api && next !== "upcoming") api.changeView(next);
    else setView(next);
    // The day side panel belongs to the grid views; don't carry it into Upcoming.
    if (next === "upcoming") setDayPanelDate(null);
    try { localStorage.setItem(VIEW_STORAGE_KEY, next); } catch { /* non-fatal */ }
  }, []);

  // Refetch the agenda window after any mutation so the Upcoming view stays current.
  const calendarsRef = useRef(calendars);
  useEffect(() => { calendarsRef.current = calendars; }, [calendars]);
  // Sequence number: only the most recently started refresh may apply its
  // result, so concurrent refreshes can't land out of order. Local agenda
  // edits (delete) bump it too, so an in-flight refresh can't resurrect a row.
  const agendaSeqRef = useRef(0);
  // Period events the user scheduled a visit for (sourceEventId of the visits
  // seen in the last agenda fetch). AgendaEvent carries no sourceEventId, so
  // it is captured from the raw /api/events rows; empty for the SSR agenda.
  const [agendaVisitSources, setAgendaVisitSources] = useState<ReadonlySet<string>>(NO_IDS);
  // When the last agenda refresh started — throttles the tab-visible refetch only.
  const lastAgendaFetchRef = useRef(0);
  const refreshAgenda = useCallback(async () => {
    const seq = ++agendaSeqRef.current;
    lastAgendaFetchRef.current = Date.now();
    try {
      const now = Date.now();
      const params = new URLSearchParams({
        start: new Date(now - AGENDA_PAST_DAYS * 86400000).toISOString(),
        end: new Date(now + AGENDA_FUTURE_DAYS * 86400000).toISOString(),
      });
      const res = await fetch(`/api/events?${params}`);
      if (!res.ok || seq !== agendaSeqRef.current) return;
      const data: EventType[] = await res.json();
      if (seq !== agendaSeqRef.current) return;
      if (Array.isArray(data)) {
        setAgendaEvents(data.map((e) => eventToAgenda(e, calendarsRef.current)));
        setAgendaVisitSources(new Set(data.flatMap((e) => (e.sourceEventId ? [e.sourceEventId] : []))));
      }
    } catch { /* keep the existing agenda */ }
  }, []);

  // Coming back to the tab (phone unlock, tab switch) refetches the agenda so
  // it reflects changes made elsewhere. Throttled: rapid tab flips within a
  // minute reuse the agenda just fetched (mutations still refresh immediately).
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - lastAgendaFetchRef.current < VISIBLE_REFETCH_MIN_MS) return;
      void refreshAgenda();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [refreshAgenda]);

  const [modalOpen, setModalOpen] = useState(false);
  const [selectedEvent, setSelectedEvent] = useState<EventType | null>(null);
  const [newEventId, setNewEventId] = useState<string | null>(null);
  const [selectedRange, setSelectedRange] = useState<{
    start: string;
    end: string;
    allDay: boolean;
  } | null>(null);
  const [copyData, setCopyData] = useState<EventFormData | null>(null);
  // Abort controller ref — cancels stale event fetches when the user navigates quickly
  const fetchAbortRef = useRef<AbortController | null>(null);
  // Ref so FullCalendar customButton click handler can call the search opener
  const searchOpenRef = useRef<(() => void) | undefined>(undefined);
  useEffect(() => { searchOpenRef.current = onSearchOpen; }, [onSearchOpen]);
  const mobileMenuRef = useRef<(() => void) | undefined>(undefined);
  useEffect(() => { mobileMenuRef.current = onMobileMenuOpen; }, [onMobileMenuOpen]);
  // Latest parent callbacks behind refs, so the handlers handed to FullCalendar
  // and the day panel stay referentially stable even if the parent re-creates them.
  const onEventOpenRef = useRef(onEventOpen);
  useEffect(() => { onEventOpenRef.current = onEventOpen; }, [onEventOpen]);
  const onVisibleDateChangeRef = useRef(onVisibleDateChange);
  useEffect(() => { onVisibleDateChangeRef.current = onVisibleDateChange; }, [onVisibleDateChange]);
  const onBookmarkToggleRef = useRef(onBookmarkToggle);
  useEffect(() => { onBookmarkToggleRef.current = onBookmarkToggle; }, [onBookmarkToggle]);
  const eventsRef = useRef(events);
  useEffect(() => { eventsRef.current = events; }, [events]);

  // Mount EventModal only once it has been opened (then keep it mounted so the
  // close animation runs). Adjusting state while rendering is React's
  // documented pattern for state derived from other state.
  const [modalMounted, setModalMounted] = useState(false);
  if (modalOpen && !modalMounted) setModalMounted(true);

  // After first paint, warm the grid / modal / day-panel chunks while the
  // browser is idle so switching to Month or opening an event doesn't wait on the network.
  useEffect(() => onIdle(prefetchChunks), []);

  // Helper to navigate the calendar to a date and open the event modal
  const openEventById = useCallback((e: EventType) => {
    // Jump FC to the event's month so it's visible
    const api: CalendarApi | undefined = calendarRef.current?.getApi();
    if (api) api.gotoDate(e.startTime);
    // Deep link: if FullCalendar isn't mounted yet, make it start on the event's date
    // (once mounted, gotoDate above already moved it and initialDate stays cleared)
    if (deepLinkRef.current) {
      deepLinkRef.current = false;
      if (!api) setInitialDate((prev) => prev ?? localDayKey(new Date(e.startTime)));
    }
    setSelectedRange(null);
    setSelectedEvent(e);
    setModalOpen(true);
    onEventOpenRef.current?.(e.id, e.startTime);
  }, []);

  // Open event modal when triggered from external source (e.g. search dialog)
  // Falls back to a direct API fetch when the event is outside the current view.
  const openById = useCallback((id: string, done?: () => void) => {
    const local = eventsRef.current.find((ev) => ev.id === id);
    if (local) {
      openEventById(local);
      done?.();
    } else {
      fetch(`/api/events/${id}`)
        .then((r) => r.ok ? r.json() : null)
        .then((e) => { if (e) openEventById(e); })
        .catch(() => null)
        .finally(() => done?.());
    }
  }, [openEventById]);

  useEffect(() => {
    if (!openEventId) return;
    // External trigger (e.g. search dialog) opens the modal
    openById(openEventId, onOpenEventHandled);
  }, [openEventId]); // eslint-disable-line react-hooks/exhaustive-deps

  const calendarById = useMemo(() => new Map(calendars.map((c) => [c.id, c])), [calendars]);

  // Returns true if the user can write to the given calendar
  const calendarIsWritable = useCallback((calId: string) => {
    const cal = calendarById.get(calId);
    if (!cal) return false;
    // Owner (no memberRole) or collaborative editor
    return !cal.memberRole || cal.memberRole === "editor";
  }, [calendarById]);

  const selectedEventReadOnly =
    selectedEvent ? !calendarIsWritable(selectedEvent.calendarId) : false;

  const visibleCalendarIds = useMemo(
    () => new Set(calendars.filter((c) => c.isVisible).map((c) => c.id)),
    [calendars],
  );

  const bookmarkedIds = useMemo(() => new Set((bookmarks ?? []).map((b) => b.id)), [bookmarks]);
  // Events forced visible + marked 🔔 — empty while the Event Reminder switch is off,
  // so bookmarked events then behave like any other event of their calendar.
  const reminderIds = showReminders ? bookmarkedIds : NO_IDS;

  // A period event (multi-day run) the user scheduled a visit for is replaced
  // by that visit everywhere — only hidden while the visit itself is loaded.
  const visitedPeriodIds = useMemo(() => {
    const ids = new Set(agendaVisitSources);
    for (const e of events) if (e.sourceEventId) ids.add(e.sourceEventId);
    return ids;
  }, [events, agendaVisitSources]);

  // One predicate for FullCalendar events and the Upcoming agenda
  const passesFilters = useCallback((e: {
    id: string;
    calendarId: string;
    title: string;
    category?: string | null;
    location?: string | null;
  }) => {
    // Event Reminder: bookmarked events always show — hidden calendar, quick
    // filter and location filter notwithstanding (events of hidden calendars
    // are still loaded client-side, only filtered out here).
    if (visitedPeriodIds.has(e.id)) return false;
    if (reminderIds.has(e.id)) return true;
    if (!visibleCalendarIds.has(e.calendarId)) return false;
    // Calendar name per id — the quick filter needs it to tell ticket sales and
    // Explorer events (the only ones category chips narrow) apart.
    const calName = calendarById.get(e.calendarId)?.name;
    if (
      quickFilter &&
      !matchesQuickFilter(quickFilter, {
        category: e.category,
        isSale: isSaleEvent(calName, e.category),
        isExplorer: isExplorerCalendarName(calName),
      })
    ) return false;
    if (locationFilter) {
      // Match the same way the sidebar chip counts do (title + location against
      // the shared LOCATION_RULES) — a substring check on location alone hides
      // events tagged only in Chinese (e.g. "MOM Livehouse, 香港北角…" under the
      // "Hong Kong" chip). Substring fallback keeps non-canonical filters working.
      const loc = e.location ?? "";
      const matchesTag = detectLocationTag(e.title, e.location ?? null) === locationFilter;
      if (!matchesTag && !loc.toLowerCase().includes(locationFilter.toLowerCase())) return false;
    }
    return true;
  }, [visitedPeriodIds, reminderIds, visibleCalendarIds, calendarById, quickFilter, locationFilter]);

  const filteredEvents = useMemo(() => events.filter(passesFilters), [events, passesFilters]);
  // Clash warnings over the user's committed plans (bookmarks + personal
  // calendars). Runs on everything loaded — not the filtered lists — so hiding
  // a calendar or filtering doesn't make a real clash disappear.
  const clashes = useMemo(() => {
    const all: ClashEvent[] = [];
    for (const e of events) {
      all.push({
        id: e.id, title: e.title, start: e.startTime, end: e.endTime, allDay: e.allDay,
        location: e.location, calendarName: e.calendar?.name ?? calendarById.get(e.calendarId)?.name,
        sourceEventId: e.sourceEventId,
      });
    }
    for (const e of agendaEvents) {
      all.push({
        id: e.id, title: e.title, start: e.start, end: e.end, allDay: e.allDay,
        location: e.location, calendarName: e.calendarName,
      });
    }
    return findClashes(all, { timeZone, bookmarkedIds });
  }, [events, agendaEvents, calendarById, timeZone, bookmarkedIds]);

  // Upcoming has no bookmark field (AgendaEvent), so reminders get the 🔔 in their title.
  const filteredAgendaEvents = useMemo(
    () =>
      agendaEvents
        .filter(passesFilters)
        .map((e) => {
          const clash = clashes.get(e.id);
          const withClash = clash ? { ...e, clashWith: clash.map((c) => c.otherTitle) } : e;
          return reminderIds.has(e.id) ? { ...withClash, title: REMINDER_PREFIX + e.title } : withClash;
        }),
    [agendaEvents, passesFilters, reminderIds, clashes],
  );

  // The server-rendered agenda (loadAgendaEvents) skips the user's hidden
  // calendars, so a bookmarked event there is missing until the agenda is
  // refetched through /api/events (which returns hidden calendars too). Do
  // that once, only when a bookmark inside the window is actually missing.
  const agendaReminderFetchRef = useRef(false);
  useEffect(() => {
    if (agendaReminderFetchRef.current || reminderIds.size === 0 || !bookmarks) return;
    const known = new Set(agendaEvents.map((e) => e.id));
    const now = Date.now();
    const from = now - AGENDA_PAST_DAYS * 86400000;
    const to = now + AGENDA_FUTURE_DAYS * 86400000;
    const missing = bookmarks.some(
      (b) =>
        !known.has(b.id) &&
        new Date(b.endTime).getTime() >= from &&
        new Date(b.startTime).getTime() < to,
    );
    if (!missing) return;
    agendaReminderFetchRef.current = true;
    void refreshAgenda();
  }, [reminderIds, bookmarks, agendaEvents, refreshAgenda]);

  // Only the FullCalendar grid consumes the display data below; the Upcoming
  // agenda doesn't, so skip that per-event work there.
  const gridActive = view !== "upcoming";

  // Per-event display data that doesn't depend on filters or the view —
  // computed once per fetched event list, not on every render / filter tap.
  const eventDisplayData = useMemo(() => {
    const byEvent = new Map<EventType, {
      span: ReturnType<typeof eventDaySpan>;
      isMultiDayTimed: boolean;
      isLong: boolean;
      color: string;
    }>();
    if (!gridActive) return byEvent;
    for (const event of events) {
      // Multi-day timed events (e.g. popup stores, multi-week runs) are displayed as
      // all-day spanning banners so they visually cover the full date range.
      // Day keys come from eventDaySpan: short timed events use local (browser)
      // dates, so events crossing UTC midnight on the same local day (e.g. a
      // 2-hour sports match at 22:00 UTC = 06:00 HKT) are NOT misdetected as
      // multi-day; runs of 24h+ count days in the venue's zone, so an exhibition
      // opening 00:00 Tokyo time starts on that date, not 23:00 HKT the day before.
      const span = eventDaySpan(
        { start: event.startTime, end: event.endTime, allDay: event.allDay, title: event.title, location: event.location },
        timeZone,
      );
      const isMultiDayTimed = !event.allDay && span.lastDay > span.firstDay;

      // Ordering rank: everything short (sales included) in plain time order,
      // long (>=3 day) runs pushed below. Sales stay prominent via the Upcoming
      // view's Sales strip.
      const isSale = event.calendar?.name === SALE_TICKET_CALENDAR_NAME;
      const isLong = !isSale && isLongSpan({ start: event.startTime, end: event.endTime, allDay: event.allDay }, timeZone);

      byEvent.set(event, { span, isMultiDayTimed, isLong, color: event.calendar?.color || DEFAULT_COLOR });
    }
    return byEvent;
  }, [events, timeZone, gridActive]);

  // Only the list view reads the range start (to collapse multi-day rows), so
  // month/week navigation doesn't rebuild the event list a second time.
  const isListView = view === "listWeek";
  const listRangeStart = isListView ? rangeStartLocal : null;

  const fcEvents = useMemo(() => (gridActive ? filteredEvents : []).map((event) => {
    const { span, isMultiDayTimed, isLong, color } = eventDisplayData.get(event)!;
    // FullCalendar all-day end is exclusive → day after the inclusive last day
    const fcEnd = isMultiDayTimed ? addDaysToKey(span.lastDay, 1) : event.endTime;
    // Event Reminder: amber border here, 🔔 prefix in renderEventContent
    const isReminder = reminderIds.has(event.id);

    const clash = clashes.get(event.id);

    const base = {
      id: event.id,
      title: clash ? CLASH_PREFIX + event.title : event.title,
      backgroundColor: color,
      borderColor: isReminder ? REMINDER_COLOR : color,
    };

    // List view: FullCalendar repeats a multi-day event under every day it
    // covers. Collapse it to one all-day row on its first visible day and
    // carry the (inclusive) last day so the row can say "until <date>".
    if (isListView) {
      // All-day rows are stored at UTC midnight with an exclusive end; the
      // span reads them through storedDateKey (browser-local end-1ms is a day late).
      const firstDay = span.firstDay;
      const lastDayLocal = span.lastDay;
      if (lastDayLocal > firstDay) {
        const rowDay = listRangeStart && listRangeStart > firstDay ? listRangeStart : firstDay;
        const rowEnd = addDaysToKey(rowDay, 1);
        return {
          ...base,
          start: rowDay,
          end: rowEnd,
          allDay: true,
          extendedProps: { event, isLong, isReminder, rank: isLong ? 1 : 0, untilDate: lastDayLocal },
        };
      }
    }

    return {
      ...base,
      // Long runs: faint tint of the calendar color instead of a solid fill
      // (FC writes backgroundColor inline; color-mix keeps it theme-agnostic).
      ...(isLong ? { backgroundColor: `color-mix(in srgb, ${color} 16%, transparent)` } : {}),
      start: isMultiDayTimed ? span.firstDay : event.startTime,
      end: fcEnd,
      allDay: event.allDay || isMultiDayTimed,
      extendedProps: {
        event,
        isLong,
        isReminder,
        rank: isLong ? 1 : 0,
        // Display span, so a click on a bar can open the day panel on a day it covers
        firstDay: span.firstDay,
        lastDay: span.lastDay,
      },
    };
  }), [gridActive, filteredEvents, eventDisplayData, isListView, listRangeStart, reminderIds, clashes]);

  const handleDateSelect = useCallback((selectInfo: DateSelectArg) => {
    // Single all-day click in month view — let dateClick / day panel handle it
    const duration = selectInfo.end.getTime() - selectInfo.start.getTime();
    if (selectInfo.allDay && duration <= 24 * 60 * 60 * 1000) {
      selectInfo.view.calendar.unselect();
      return;
    }
    setSelectedEvent(null);
    setSelectedRange({
      start: selectInfo.startStr,
      end: selectInfo.endStr,
      allDay: selectInfo.allDay,
    });
    setModalOpen(true);
    selectInfo.view.calendar.unselect();
  }, []);

  // Show the day detail panel when user clicks a date in month view
  const handleDateClick = useCallback((clickInfo: DateClickArg) => {
    if (clickInfo.view.type === "dayGridMonth") {
      setDayPanelDate(clickInfo.dateStr.slice(0, 10));
    }
  }, []);

  // "+N more" link → open the day detail panel instead of FC's default popover
  const handleMoreLinkClick = useCallback((arg: MoreLinkArg) => {
    const dateStr = localDayKey(arg.date); // "YYYY-MM-DD" in local timezone
    setDayPanelDate(dateStr);
    return "stop" as const;
  }, []);

  const handleEventClick = useCallback((clickInfo: EventClickArg) => {
    // List rows open the event modal directly (there's no day grid to anchor a panel to)
    if (clickInfo.view.type.startsWith("list")) {
      const listEv = clickInfo.event.extendedProps.event as EventType;
      setSelectedRange(null);
      setSelectedEvent(listEv);
      setModalOpen(true);
      onEventOpenRef.current?.(listEv.id, listEv.startTime);
      return;
    }
    // Clicking an event in the calendar grid shows the day panel first
    // so the user sees all events for that day before choosing to edit.
    const ev = clickInfo.event.extendedProps.event as EventType;
    const { firstDay, lastDay } = clickInfo.event.extendedProps as { firstDay?: string; lastDay?: string };
    let date: string;
    if (firstDay && lastDay && lastDay > firstDay) {
      // Multi-day bar: open the day that was clicked, not the run's start day
      // (which may be weeks outside the visible range).
      date = clickedDayUnder(clickInfo.jsEvent, clickInfo.el) ?? (() => {
        const today = dayKey(new Date(), timeZone);
        if (today >= firstDay && today <= lastDay) return today;
        const rangeStart = rangeStartLocalRef.current;
        return rangeStart && rangeStart > firstDay ? rangeStart : firstDay;
      })();
      if (date < firstDay) date = firstDay;
      if (date > lastDay) date = lastDay;
    } else {
      // Use local date (browser timezone) so the panel opens on the correct local day.
      date = localDayKey(new Date(ev.startTime)); // YYYY-MM-DD local
    }
    setDayPanelDate(date);
    onEventOpenRef.current?.(ev.id, ev.startTime);
  }, [timeZone]);

  const handleEventDrop = useCallback(async (dropInfo: EventDropArg) => {
    const event = dropInfo.event.extendedProps.event as EventType;
    if (!calendarIsWritable(event.calendarId)) {
      dropInfo.revert();
      toast.info("This calendar is read-only");
      return;
    }
    try {
      const res = await fetch(`/api/events/${event.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          startTime: dropInfo.event.startStr,
          endTime: dropInfo.event.endStr || dropInfo.event.startStr,
          allDay: dropInfo.event.allDay,
        }),
      });
      if (!res.ok) {
        dropInfo.revert();
        toast.error("Couldn't move event — change reverted");
        return;
      }
      const updated = await res.json();
      setEvents((prev) => prev.map((e) => (e.id === updated.id ? updated : e)));
      void refreshAgenda();
    } catch {
      dropInfo.revert();
      toast.error("Couldn't move event — change reverted");
    }
  }, [calendarIsWritable, refreshAgenda]);

  const handleEventResize = useCallback(async (resizeInfo: EventResizeDoneArg) => {
    const event = resizeInfo.event.extendedProps.event as EventType;
    if (!calendarIsWritable(event.calendarId)) {
      resizeInfo.revert();
      toast.info("This calendar is read-only");
      return;
    }
    try {
      const res = await fetch(`/api/events/${event.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          startTime: resizeInfo.event.startStr,
          endTime: resizeInfo.event.endStr,
        }),
      });
      if (!res.ok) {
        resizeInfo.revert();
        toast.error("Couldn't resize event — change reverted");
        return;
      }
      const updated = await res.json();
      setEvents((prev) => prev.map((e) => (e.id === updated.id ? updated : e)));
      void refreshAgenda();
    } catch {
      resizeInfo.revert();
      toast.error("Couldn't resize event — change reverted");
    }
  }, [calendarIsWritable, refreshAgenda]);

  const handleDatesSet = useCallback(async (dateInfo: DatesSetArg) => {
    // Remember the view the user navigated to via FullCalendar's own buttons —
    // except the one a deep link forced on mount, which isn't the user's choice.
    if (isViewName(dateInfo.view.type)) {
      setView(dateInfo.view.type);
      if (skipPersistViewRef.current) skipPersistViewRef.current = false;
      else {
        try { localStorage.setItem(VIEW_STORAGE_KEY, dateInfo.view.type); } catch { /* non-fatal */ }
      }
    }
    // FullCalendar has consumed initialDate; drop it so a remount starts fresh.
    setInitialDate(undefined);
    setRangeStartLocal(localDayKey(dateInfo.start));
    onVisibleDateChangeRef.current?.(dateInfo.view.currentStart);
    // Cancel any in-flight fetch from a previous navigation
    fetchAbortRef.current?.abort();
    const controller = new AbortController();
    fetchAbortRef.current = controller;
    try {
      // Convert FullCalendar's local-timezone strings to UTC ISO before sending.
      // This avoids URL-encoding issues with +08:00 offsets in query params.
      const start = new Date(dateInfo.startStr).toISOString();
      const end = new Date(dateInfo.endStr).toISOString();
      const params = new URLSearchParams({ start, end });
      const res = await fetch(`/api/events?${params}`, { signal: controller.signal });
      if (res.ok) {
        const data = await res.json();
        setEvents(data);
      }
    } catch (e) {
      if ((e as Error).name !== "AbortError") {
        // Keep existing events, but tell the user the view may be stale.
        // Fixed id so rapid navigation doesn't stack duplicate toasts.
        toast.error("Couldn't load events for this period", { id: "events-load" });
      }
    }
  }, []);

  const handleSaveEvent = async (data: EventFormData) => {
    // On failure the modal stays open so the user's input isn't lost.
    try {
      if (selectedEvent) {
        // Update
        const res = await fetch(`/api/events/${selectedEvent.id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        });
        if (!res.ok) {
          toast.error("Couldn't save changes — please try again");
          return;
        }
        const updated = await res.json();
        setEvents((prev) =>
          prev.map((e) => (e.id === updated.id ? updated : e))
        );
        toast.success("Event updated");
        void refreshAgenda();
      } else {
        // Create
        const res = await fetch("/api/events", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        });
        if (!res.ok) {
          toast.error("Couldn't create event — please try again");
          return;
        }
        const created = await res.json();
        setEvents((prev) => [...prev, created]);
        setNewEventId(created.id);
        setTimeout(() => setNewEventId(null), 2000);
        toast.success("Event created");
        void refreshAgenda();
      }
      setModalOpen(false);
    } catch {
      toast.error("Couldn't save event — please try again");
    }
  };

  const handleCopyEvent = async (data: EventFormData) => {
    // Immediately create a duplicate — no need to open the form again
    try {
      const res = await fetch("/api/events", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      });
      if (res.ok) {
        const created = await res.json();
        setEvents((prev) => [...prev, created]);
        setNewEventId(created.id);
        setTimeout(() => setNewEventId(null), 2000);
        toast.success("Event duplicated");
        void refreshAgenda();
      } else {
        toast.error("Couldn't duplicate event");
      }
    } catch {
      toast.error("Couldn't duplicate event");
    }
    setModalOpen(false);
    setCopyData(null);
  };

  const handleDeleteEvent = async () => {
    if (!selectedEvent) return;
    // Snapshot before the delete request — selectedEvent may change by the
    // time Undo is clicked (e.g. the modal reopens for a different event).
    const deleted = selectedEvent;
    try {
      const res = await fetch(`/api/events/${deleted.id}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        toast.error("Couldn't delete event — please try again");
        return;
      }
      setEvents((prev) => prev.filter((e) => e.id !== deleted.id));
      // Invalidate any in-flight agenda refresh so it can't bring the row back
      agendaSeqRef.current++;
      setAgendaEvents((prev) => prev.filter((e) => e.id !== deleted.id));
      setModalOpen(false);
      toast.success("Event deleted", {
        action: {
          label: "Undo",
          // Re-creates the event via POST /api/events. That endpoint doesn't
          // accept a client-supplied id, so the restored event gets a brand-new
          // id — anything keyed on the old id (bookmarks, related-event/sale
          // links) is not restored.
          onClick: async () => {
            try {
              const res = await fetch("/api/events", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  title: deleted.title,
                  description: deleted.description ?? undefined,
                  location: deleted.location ?? undefined,
                  startTime: deleted.startTime,
                  endTime: deleted.endTime,
                  allDay: deleted.allDay,
                  calendarId: deleted.calendarId,
                  category: deleted.category ?? null,
                  artist: deleted.artist ?? null,
                  referenceUrl: deleted.referenceUrl ?? null,
                }),
              });
              if (!res.ok) {
                toast.error("Couldn't restore event");
                return;
              }
              const restored = await res.json();
              setEvents((prev) => [...prev, restored]);
              toast.success("Event restored");
              void refreshAgenda();
            } catch {
              toast.error("Couldn't restore event");
            }
          },
        },
      });
    } catch {
      toast.error("Couldn't delete event — please try again");
    }
  };

  const defaultCalendar = calendars.find((c) => c.isDefault) || calendars[0];

  // Custom event content — title-first with smaller muted time for timed events
  const renderEventContent = useCallback((arg: EventContentArg) => {
    const { event, timeText } = arg;
    const viewType = arg.view.type;
    const color = event.backgroundColor || DEFAULT_COLOR;
    const ev = event.extendedProps.event as EventType;
    const region = regionLabel(ev?.location);

    // World Cup match (only decorated while the World Cup theme is active).
    const wcMatch = worldCupActive ? worldCupMatchTeams(ev) : null;
    const wcToday = wcMatch ? isTodayLocal(wcMatch.kickoff) : false;
    const wcTitle = wcMatch ? `${wcMatch.home} vs ${wcMatch.away}` : null;

    // Category indicator — the category's emoji prepended to the title so the
    // event type is readable at a glance (all events on the ticket calendar
    // share one color, so color alone can't tell a concert from an exhibition).
    // World Cup matches keep their own ⚽/🔴 marker instead of doubling up.
    const catEmoji = !wcMatch && ev?.category ? CATEGORY_EMOJI[ev.category] : null;
    const baseTitle = wcTitle ?? (catEmoji ? `${catEmoji} ${event.title}` : event.title);
    // Event Reminder (bookmarked, switch on) — flagged in fcEvents
    const titleText = event.extendedProps.isReminder ? REMINDER_PREFIX + baseTitle : baseTitle;

    // Short location — first comma-segment (the venue), so same-titled tour
    // stops (e.g. six "Bruno Mars" venue runs) are tellable apart on the grid.
    const locShort = ev?.location?.split(",")[0]?.trim() || null;

    // List view — title + optional region badge; FC handles dot + time columns
    if (viewType.startsWith("list")) {
      // Collapsed multi-day row (see fcEvents) — show where the run ends
      const untilDate = event.extendedProps.untilDate as string | undefined;
      const untilLabel = untilDate ? formatDayKeyShort(untilDate) : null;
      return (
        <span className="text-sm flex items-center gap-1.5 flex-wrap">
          {wcToday && <span title="Match today" aria-label="Match today">🔴</span>}
          <span>{titleText}</span>
          {untilLabel && (
            <span className="text-xs text-muted-foreground shrink-0">until {untilLabel}</span>
          )}
          {locShort && (
            <span className="text-xs text-muted-foreground truncate max-w-[180px]">📍 {locShort}</span>
          )}
          {region && (
            <span className="inline-flex items-center rounded px-1 py-0 text-[10px] font-medium bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300 leading-tight shrink-0">
              {region}
            </span>
          )}
        </span>
      );
    }

    // Long runs (exhibitions, pop-ups) in the Month grid / Week all-day row:
    // a quiet tinted bar — title only (no location), a "◂" when this row's
    // segment continues from an earlier week, "until <date>" when room allows.
    if (event.allDay && event.extendedProps.isLong) {
      const lastDay = event.extendedProps.lastDay as string | undefined;
      return (
        <div className="ec-allday-event ec-long-bar" title={event.title}>
          {!arg.isStart && <span className="ec-long-cont" aria-hidden="true">◂</span>}
          <span className="ec-event-title">{titleText}</span>
          {lastDay && !arg.isEnd && (
            <span className="ec-long-until">until {formatDayKeyShort(lastDay)}</span>
          )}
        </div>
      );
    }

    if (event.allDay) {
      // All-day: solid fill pill (background set by FC), title only
      return (
        <div className="ec-allday-event">
          <span className="ec-event-title">{titleText}</span>
          {locShort && <span className="ec-event-loc">📍{locShort}</span>}
          {region && (
            <span className="inline-flex items-center rounded px-1 text-[9px] font-medium bg-white/20 leading-tight shrink-0 ml-1">
              {region}
            </span>
          )}
        </div>
      );
    }

    if (viewType.startsWith("dayGrid")) {
      // Timed in month grid: dot + title + smaller time + region badge.
      // World Cup matches get a ⚽ marker, flagged team names, and a 🔴 when live today.
      return (
        <div className={cn("ec-timed-event", wcMatch && "ec-wc-event")}>
          {wcMatch ? (
            <span className="ec-wc-marker" aria-hidden="true">{wcToday ? "🔴" : "⚽"}</span>
          ) : (
            <span className="ec-event-dot" style={{ backgroundColor: color }} />
          )}
          <span className="ec-event-title">{titleText}</span>
          {timeText && (
            <span className="ec-event-time">{timeText}</span>
          )}
          {region && (
            <span className="inline-flex items-center rounded px-1 py-0 text-[9px] font-medium bg-blue-100 text-blue-700 dark:bg-blue-900/40 dark:text-blue-300 leading-tight shrink-0 ml-auto">
              {region}
            </span>
          )}
        </div>
      );
    }

    // timeGrid (week / day): title on top, optional region badge, time below
    return (
      <div className="ec-timegrid-event">
        <span className="ec-event-title">
          {wcMatch && <span aria-hidden="true">{wcToday ? "🔴 " : "⚽ "}</span>}
          {titleText}
        </span>
        {region && (
          <span className="inline-flex items-center rounded px-1 py-0 text-[9px] font-medium bg-white/20 leading-tight mt-0.5 self-start">
            {region}
          </span>
        )}
        {locShort && <span className="ec-event-time">📍 {locShort}</span>}
        {timeText && <span className="ec-event-time">{timeText}</span>}
      </div>
    );
  }, [worldCupActive]);

  const eventClassNames = useCallback((arg: EventContentArg) => {
    const classes: string[] = [];
    // Long runs (pop-ups, exhibitions, fairs): quiet style so they don't dominate
    if (arg.event.extendedProps.isLong) {
      classes.push("fc-event-long");
    }
    // Timed events in month grid: transparent background, dot style
    if (!arg.event.allDay && arg.view.type.startsWith("dayGrid")) {
      classes.push("fc-event-timed-dot");
    }
    // Birth animation for newly created events
    if (arg.event.id === newEventId) {
      classes.push("fc-event-new");
    }
    return classes;
  }, [newEventId]);

  const customButtons = useMemo(() => ({
    menu: {
      text: "☰",
      hint: "Open menu",
      click: () => mobileMenuRef.current?.(),
    },
    search: {
      text: "🔍",
      hint: "Search events (⌘K)",
      click: () => searchOpenRef.current?.(),
    },
  }), []);

  // Reminders only consider timed events; a stable list keeps EventReminder's
  // 30 s poll from being torn down and rescanned on every render.
  const timedEvents = useMemo(() => events.filter((e) => !e.allDay), [events]);

  const handleUpcomingClick = useCallback((id: string) => openById(id), [openById]);

  const closeDayPanel = useCallback(() => setDayPanelDate(null), []);

  const handlePanelBookmarkToggle = useCallback((id: string, next: boolean) => {
    onBookmarkToggleRef.current?.(id, next).catch(() =>
      toast.error("Couldn't update bookmark — please try again"),
    );
  }, []);

  // "Schedule my visit": insert the new visit locally so its period disappears
  // at once, then refetch the agenda for the server's view.
  const handleVisitCreated = useCallback((visit: EventType) => {
    setEvents((prev) => (prev.some((e) => e.id === visit.id) ? prev : [...prev, visit]));
    agendaSeqRef.current++;
    setAgendaEvents((prev) =>
      prev.some((e) => e.id === visit.id) ? prev : [...prev, eventToAgenda(visit, calendarsRef.current)],
    );
    if (visit.sourceEventId) {
      const periodId = visit.sourceEventId;
      setAgendaVisitSources((prev) => new Set(prev).add(periodId));
    }
    void refreshAgenda();
  }, [refreshAgenda]);

  const handleModalOpenEvent = useCallback((id: string) => openById(id), [openById]);

  const handlePanelCreateEvent = useCallback((date: string) => {
    setSelectedEvent(null);
    // Default to 10:00 AM on the focused date in the local timezone.
    const localDate = new Date(`${date}T10:00:00`);
    const start = localDate.toISOString();
    localDate.setHours(localDate.getHours() + 1);
    const end = localDate.toISOString();
    setSelectedRange({ start, end, allDay: false });
    setModalOpen(true);
  }, []);

  const handlePanelEditEvent = useCallback((event: EventType) => {
    setSelectedRange(null);
    setSelectedEvent(event);
    setModalOpen(true);
  }, []);

  return (
    <>
      {/* Event reminder toasts */}
      <EventReminder
        events={timedEvents}
        calendars={calendars}
      />
      {/* Calendar + optional day-detail panel side by side */}
      <div className="flex flex-1 overflow-hidden">
        <div className="flex-1 min-w-0 px-3 py-1 md:p-4 flex flex-col">
          {/* Top row: search (desktop), the one view switcher shared by every
              view (Upcoming included), then bookmarks + theme. On mobile the
              search lives in the FC toolbar, so the switcher takes the width. */}
          <div className="mb-2 flex items-center gap-2">
            {!isMobile && (
              <button
                className="flex flex-1 items-center gap-2.5 h-9 px-3 rounded-md border border-input bg-muted/30 text-sm text-muted-foreground hover:bg-muted/60 transition-colors cursor-pointer text-left"
                onClick={() => searchOpenRef.current?.()}
                aria-label="Search events"
              >
                <Search className="size-4 shrink-0" />
                <span className="flex-1">Search events…</span>
                <kbd className="hidden sm:inline text-xs border border-border rounded px-1 py-0.5 bg-background font-mono">⌘K</kbd>
              </button>
            )}
            <div
              role="group"
              aria-label="Calendar view"
              className={cn("flex gap-0.5 rounded-md border border-input bg-muted/30 p-0.5", isMobile && "flex-1")}
            >
              {VIEW_TABS.map((t) => (
                <button
                  key={t.view}
                  type="button"
                  aria-pressed={t.view === view}
                  onClick={() => changeViewTo(t.view)}
                  className={cn(
                    "rounded px-2 py-1 text-xs md:px-3 md:text-sm transition-colors",
                    isMobile && "flex-1 min-h-10 px-1 whitespace-nowrap",
                    t.view === view
                      ? "bg-primary text-primary-foreground"
                      : "hover:bg-muted",
                  )}
                >
                  {/* The Week view shows 3 days on phones (see VIEWS_MOBILE) */}
                  {isMobile && t.view === "timeGridWeek" ? "3 Days" : t.label}
                </button>
              ))}
            </div>
            {/* Event Reminders (bookmarked events) — always one click away, on mobile too */}
            {onBookmarkSelect && (
              <BookmarkPopover bookmarks={bookmarks ?? []} onSelect={onBookmarkSelect} />
            )}
          </div>
          {/* Empty-state hint — guides new users / explains filtered-out views */}
          {view === "upcoming" ? null : events.length === 0 ? (
            <div className="mb-2 flex items-center justify-center gap-2 rounded-md border border-dashed border-border bg-muted/20 px-3 py-2 text-sm text-muted-foreground">
              <span>
                No events this period — click any date to create one, or{" "}
                <a href="/tickets" className="text-primary underline-offset-2 hover:underline">
                  import from a ticket URL
                </a>
                .
              </span>
            </div>
          ) : filteredEvents.length === 0 ? (
            <div className="mb-2 flex items-center justify-center rounded-md border border-dashed border-border bg-muted/20 px-3 py-2 text-sm text-muted-foreground">
              No events match the current filters.
            </div>
          ) : null}
          <div className="flex-1 min-h-0">
          {!viewReady ? null : view === "upcoming" ? (
            <div className="flex h-full flex-col" data-testid="upcoming-view">
              <div className={cn("mb-3 flex flex-wrap items-center gap-2", !isMobile && "hidden")}>
                {isMobile && (
                  <button
                    type="button"
                    className="fc-button fc-button-primary"
                    aria-label="Open menu"
                    onClick={() => mobileMenuRef.current?.()}
                  >
                    ☰
                  </button>
                )}
                {/* The FC toolbar (and its 🔍) isn't mounted in Upcoming, so
                    mobile gets its own search entry next to the menu. */}
                {isMobile && (
                  <button
                    type="button"
                    className="fc-button fc-button-primary"
                    aria-label="Search events"
                    onClick={() => searchOpenRef.current?.()}
                  >
                    🔍
                  </button>
                )}
              </div>
              {/* pb-24 keeps the last row clear of the floating create button */}
              <div className="min-h-0 flex-1 overflow-y-auto pb-24">
                <UpcomingAgenda
                  events={filteredAgendaEvents}
                  timeZone={timeZone}
                  onEventClick={handleUpcomingClick}
                  initialNow={initialNow}
                />
              </div>
            </div>
          ) : (
          <CalendarGrid
            calendarRef={calendarRef}
            customButtons={customButtons}
            headerToolbar={isMobile ? HEADER_TOOLBAR_MOBILE : HEADER_TOOLBAR_DESKTOP}
            // Phones: short list-week title and a 3-day "Week" (see VIEWS_MOBILE)
            views={isMobile ? VIEWS_MOBILE : undefined}
            initialView={view}
            initialDate={initialDate}
            eventOrder={EVENT_ORDER}
            editable={!isMobile}
            // Drag-to-select fights touch scrolling on phones; dateClick still opens the day
            selectable={!isMobile}
            selectMirror={!isMobile}
            dayMaxEvents={isMobile ? 2 : true}
            events={fcEvents}
            eventContent={renderEventContent}
            eventClassNames={eventClassNames}
            select={handleDateSelect}
            dateClick={handleDateClick}
            moreLinkClick={handleMoreLinkClick}
            eventClick={handleEventClick}
            eventDrop={handleEventDrop}
            eventResize={handleEventResize}
            datesSet={handleDatesSet}
            height="100%"
            nowIndicator={true}
            eventDisplay="block"
          />
          )}
          </div>
        </div>

        {dayPanelDate && (
          <DayDetailPanel
            date={dayPanelDate}
            events={filteredEvents}
            calendars={calendars}
            modal={isMobile}
            bookmarkedIds={bookmarkedIds}
            onBookmarkToggle={onBookmarkToggle ? handlePanelBookmarkToggle : undefined}
            onClose={closeDayPanel}
            onCreateEvent={handlePanelCreateEvent}
            onEditEvent={handlePanelEditEvent}
          />
        )}
      </div>

      {/* Floating action button — always-visible shortcut to create an event */}
      <button
        onClick={() => {
          setSelectedEvent(null);
          if (dayPanelDate) {
            // Default to 10:00 AM on the focused date in the local timezone.
            // Using a local ISO-like string and converting it to UTC so EventModal can parse it.
            const localDate = new Date(`${dayPanelDate}T10:00:00`);
            const start = localDate.toISOString();
            localDate.setHours(localDate.getHours() + 1);
            const end = localDate.toISOString();
            setSelectedRange({ start, end, allDay: false });
          } else {
            const now = new Date();
            const start = now.toISOString();
            now.setHours(now.getHours() + 1);
            setSelectedRange({ start, end: now.toISOString(), allDay: false });
          }
          setModalOpen(true);
        }}
        className="fixed bottom-[max(1.5rem,env(safe-area-inset-bottom))] right-[max(1.5rem,env(safe-area-inset-right))] size-14 rounded-full bg-primary text-primary-foreground shadow-lg hover:bg-primary/90 active:scale-95 flex items-center justify-center z-20 transition-[color,background-color,scale,transform]"
        aria-label="Create new event"
      >
        <Plus className="size-6" />
      </button>

      {modalMounted && (
      <EventModal
        open={modalOpen}
        onOpenChange={(open) => {
          setModalOpen(open);
          if (!open) {
            setCopyData(null);
            onEventClose?.();
          }
        }}
        event={selectedEvent}
        calendars={calendars}
        defaultCalendarId={defaultCalendar?.id || ""}
        initialRange={selectedRange}
        initialData={copyData ?? undefined}
        onSave={handleSaveEvent}
        onDelete={handleDeleteEvent}
        onCopy={handleCopyEvent}
        onSynced={(updated) => {
          setEvents((prev) => prev.map((e) => (e.id === updated.id ? updated : e)));
          setSelectedEvent(updated);
          void refreshAgenda();
        }}
        onEventSelect={async (id, startTime) => {
          // Clicking a related event from the modal: navigate to its date and open
          // the event detail modal directly (fetch it so we handle out-of-range months).
          setModalOpen(false);
          const date = startTime.slice(0, 10);
          calendarRef.current?.getApi().gotoDate(date);
          try {
            const res = await fetch(`/api/events/${id}`);
            if (res.ok) {
              const ev: EventType = await res.json();
              // Merge into events state so the modal can see a calendar object
              setEvents((prev) => prev.some((e) => e.id === ev.id) ? prev : [...prev, ev]);
              setSelectedRange(null);
              setSelectedEvent(ev);
              setDayPanelDate(null);
              setModalOpen(true);
            } else {
              // Fallback: just show the day panel if fetch fails
              setDayPanelDate(date);
            }
          } catch {
            setDayPanelDate(date);
          }
        }}
        readOnly={selectedEventReadOnly}
        bookmarked={selectedEvent ? (bookmarks ?? []).some((b) => b.id === selectedEvent.id) : false}
        onBookmarkToggle={onBookmarkToggle}
        onVisitCreated={handleVisitCreated}
        onOpenEvent={handleModalOpenEvent}
      />
      )}
    </>
  );
}
