"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import dynamic from "next/dynamic";
import { useTheme } from "@/context/ThemeContext";
import { mutate } from "@/lib/mutate";
import { REMINDERS_CALENDAR_NAME, remindersCalendarVisible } from "@/lib/calendar-names";
import { CalendarView } from "@/components/calendar/CalendarView";
import { CalendarSidebar } from "@/components/calendar/CalendarSidebar";
import { SiteBanner } from "@/components/banner/SiteBanner";
import type { AgendaEvent } from "@/lib/agenda";
import type { CalendarType, EventType, EventCategory, BookmarkedEvent } from "@/types";

// Everything below is off the critical path: dialogs only matter after a tap,
// the World Cup decorations only under that theme. ssr:false is fine here (this
// is a client file) and keeps them out of the first-paint bundle.
const AddCalendarDialog = dynamic(
  () => import("@/components/calendar/AddCalendarDialog").then((m) => m.AddCalendarDialog),
  { ssr: false },
);
const SearchDialog = dynamic(
  () => import("@/components/calendar/SearchDialog").then((m) => m.SearchDialog),
  { ssr: false },
);
const FootballMascot = dynamic(
  () => import("@/components/theme/FootballMascot").then((m) => m.FootballMascot),
  { ssr: false },
);
const TeamPicker = dynamic(
  () => import("@/components/theme/TeamPicker").then((m) => m.TeamPicker),
  { ssr: false },
);
const FlagBunting = dynamic(
  () => import("@/components/theme/WorldCupFlair").then((m) => m.FlagBunting),
  { ssr: false },
);
const WorldCupTabFlair = dynamic(
  () => import("@/components/theme/WorldCupFlair").then((m) => m.WorldCupTabFlair),
  { ssr: false },
);

interface CalendarPageClientProps {
  initialCalendars: CalendarType[];
  initialEvents: EventType[];
  initialAgendaEvents?: AgendaEvent[];
  /** Server render time (ISO), keeps the agenda's first render hydration-safe. */
  initialNow?: string;
}

export function CalendarPageClient({
  initialCalendars,
  initialEvents,
  initialAgendaEvents,
  initialNow,
}: CalendarPageClientProps) {
  const [calendars, setCalendars] = useState<CalendarType[]>(initialCalendars);
  const { theme } = useTheme();
  const worldCupTheme = theme.eventTheme === "worldcup";
  const [addCalendarOpen, setAddCalendarOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  // Dialogs mount on first open and then stay mounted so close animations run.
  const [addCalendarEverOpened, setAddCalendarEverOpened] = useState(false);
  const [searchEverOpened, setSearchEverOpened] = useState(false);
  if (addCalendarOpen && !addCalendarEverOpened) setAddCalendarEverOpened(true);
  if (searchOpen && !searchEverOpened) setSearchEverOpened(true);
  const [openEventId, setOpenEventId] = useState<string | null>(null);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  // Filters start unset (show everything) and are remembered across visits: a
  // first-time user sees all events, while a returning user gets back whatever
  // they last had (e.g. Hong Kong + Concert). Persisted in localStorage below.
  const [categoryFilter, setCategoryFilter] = useState<EventCategory | null>(null);
  const [locationFilter, setLocationFilter] = useState<string | null>(null);
  const [filtersLoaded, setFiltersLoaded] = useState(false);
  const [locationCounts, setLocationCounts] = useState<Record<string, number>>({});
  const [bookmarks, setBookmarks] = useState<BookmarkedEvent[]>([]);
  // Ref to CalendarView's gotoDate function (set by CalendarView via callback)
  const gotoDateRef = useRef<((date: Date) => void) | null>(null);
  // Start of the main calendar's visible period — the sidebar mini calendar follows it
  const [visibleDate, setVisibleDate] = useState<Date | null>(null);

  // On mount: open event + navigate to date if URL has ?event=id
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const eventId = params.get("event");
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time read of URL on mount
    if (eventId) setOpenEventId(eventId);
  }, []);

  // Restore the user's last filter selection (none for first-time visitors).
  // Skipped entirely while the reminders calendar is hidden: those filters only
  // narrow ticket-derived events, so restoring them there would silently hide
  // everything with no visible cause. Covers the cross-device case where this
  // browser still has filters saved but the calendar was hidden elsewhere.
  useEffect(() => {
    if (remindersCalendarVisible(initialCalendars)) {
      try {
        const raw = localStorage.getItem("calendar.filters");
        if (raw) {
          const f = JSON.parse(raw) as { category?: unknown; location?: unknown };
          // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time restore on mount
          if (typeof f.category === "string") setCategoryFilter(f.category as EventCategory);
          if (typeof f.location === "string") setLocationFilter(f.location);
        }
      } catch { /* corrupt/blocked storage → stay unfiltered */ }
    }
    setFiltersLoaded(true);
  }, [initialCalendars]);

  // Persist filter changes so the next visit restores them. Gated on
  // filtersLoaded so the initial restore doesn't immediately clobber storage.
  useEffect(() => {
    if (!filtersLoaded) return;
    try {
      localStorage.setItem(
        "calendar.filters",
        JSON.stringify({ category: categoryFilter, location: locationFilter }),
      );
    } catch { /* storage unavailable — non-fatal */ }
  }, [filtersLoaded, categoryFilter, locationFilter]);

  // Fetch location counts on mount (for sidebar chips)
  // Deferred to idle so it doesn't contend with first paint.
  useEffect(() => {
    let cancelled = false;
    const load = () => {
      fetch("/api/events/tag-location")
        .then((r) => r.json())
        .then((d) => { if (!cancelled && d.counts) setLocationCounts(d.counts); })
        .catch(() => null);
    };
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(load, { timeout: 3000 });
      return () => { cancelled = true; window.cancelIdleCallback(id); };
    }
    const t = setTimeout(load, 200);
    return () => { cancelled = true; clearTimeout(t); };
  }, []);

  // Bookmarked events (across all calendars) for the sidebar section
  const refreshBookmarks = useCallback(() => {
    fetch("/api/events/bookmarks")
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => { if (Array.isArray(d)) setBookmarks(d); })
      .catch(() => null);
  }, []);
  useEffect(() => { refreshBookmarks(); }, [refreshBookmarks]);

  // Toggle a bookmark from the event modal; refresh the sidebar list after.
  const handleBookmarkToggle = useCallback(async (eventId: string, bookmarked: boolean) => {
    const res = await fetch(`/api/events/${eventId}/bookmark`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bookmarked }),
    });
    if (!res.ok) throw new Error("Bookmark update failed");
    refreshBookmarks();
  }, [refreshBookmarks]);

  // Write ?event=id&date=YYYY-MM-DD into the URL (no page reload)
  const handleEventOpen = useCallback((id: string, startTime: string) => {
    const date = startTime.slice(0, 10);
    const url = new URL(window.location.href);
    url.searchParams.set("event", id);
    url.searchParams.set("date", date);
    window.history.replaceState(null, "", url.toString());
  }, []);

  // Clear event params from URL when modal closes
  const handleEventClose = useCallback(() => {
    const url = new URL(window.location.href);
    url.searchParams.delete("event");
    url.searchParams.delete("date");
    window.history.replaceState(null, "", url.toString());
  }, []);

  // Cmd+K / Ctrl+K opens search
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  // calendars / filters are read through refs so the callbacks stay stable and
  // the memoized sidebar doesn't re-render on every unrelated state change.
  const calendarsRef = useRef(calendars);
  const filtersRef = useRef({ category: categoryFilter, location: locationFilter });
  useEffect(() => {
    calendarsRef.current = calendars;
    filtersRef.current = { category: categoryFilter, location: locationFilter };
  });

  const handleCalendarToggle = useCallback(async (id: string, visible: boolean) => {
    const calendars = calendarsRef.current;
    // Snapshot so a failed PUT can restore exactly what was on screen before
    // the optimistic flip, instead of silently reverting on the next reload.
    const previousCalendars = calendars;
    // Hiding the reminders calendar also drops the category/location filters:
    // they only narrow ticket-derived events, so leaving them applied would
    // show an empty calendar with no visible explanation. Snapshotted too, so
    // a failed PUT restores the filters along with the visibility.
    const clearsFilters =
      !visible &&
      calendars.some((c) => c.id === id && c.name === REMINDERS_CALENDAR_NAME && !c.memberRole);
    const previousFilters = filtersRef.current;
    await mutate(`/api/calendars/${id}`, {
      method: "PUT",
      body: { isVisible: visible },
      optimisticUpdate: () => {
        setCalendars((prev) =>
          prev.map((c) => (c.id === id ? { ...c, isVisible: visible } : c))
        );
        if (clearsFilters) {
          setCategoryFilter(null);
          setLocationFilter(null);
        }
      },
      rollback: () => {
        setCalendars(previousCalendars);
        if (clearsFilters) {
          setCategoryFilter(previousFilters.category);
          setLocationFilter(previousFilters.location);
        }
      },
      fallbackError: "Failed to update calendar visibility.",
    });
  }, []);

  const handleAddCalendar = useCallback(async (name: string, color: string) => {
    const result = await mutate<CalendarType>("/api/calendars", {
      method: "POST",
      body: { name, color },
      fallbackError: "Failed to add calendar.",
    });
    if (!result.ok || !result.data) {
      // Throwing (rather than silently returning) keeps AddCalendarDialog's
      // form open on failure instead of closing as if the calendar was
      // created — mirrors the handleBookmarkToggle pattern above.
      throw new Error(result.error ?? "Failed to add calendar.");
    }
    setCalendars((prev) => [...prev, result.data as CalendarType]);
  }, []);

  const openAddCalendar = useCallback(() => setAddCalendarOpen(true), []);
  const closeMobileSidebar = useCallback(() => setMobileSidebarOpen(false), []);
  const openSearch = useCallback(() => setSearchOpen(true), []);
  const openMobileSidebar = useCallback(() => setMobileSidebarOpen(true), []);
  const handleMiniDateClick = useCallback((date: Date) => gotoDateRef.current?.(date), []);
  const handleOpenEventHandled = useCallback(() => setOpenEventId(null), []);
  const handleGotoDateReady = useCallback((fn: (date: Date) => void) => { gotoDateRef.current = fn; }, []);
  const handleBookmarkSelect = useCallback((id: string) => setOpenEventId(id), []);
  const handleSearchSelect = useCallback((id: string) => {
    setOpenEventId(id);
    setSearchOpen(false);
  }, []);


  return (
    <div className="flex flex-col h-[calc(100dvh-var(--app-nav-h,0px))] overflow-hidden">
      {/* Site-wide announcement banner (e.g. World Cup) — full width, above all */}
      <SiteBanner />
      {/* Decorative pennant bunting under the banner (World Cup theme only) */}
      {worldCupTheme && <FlagBunting />}
      <div className="flex flex-1 overflow-hidden">
        <CalendarSidebar
          calendars={calendars}
          onCalendarToggle={handleCalendarToggle}
          onAddCalendar={openAddCalendar}
          mobileOpen={mobileSidebarOpen}
          onMobileClose={closeMobileSidebar}
          categoryFilter={categoryFilter}
          onCategoryFilter={setCategoryFilter}
          locationFilter={locationFilter}
          onLocationFilter={setLocationFilter}
          locationCounts={locationCounts}
          onMiniDateClick={handleMiniDateClick}
          visibleDate={visibleDate}
        />
        <CalendarView
          calendars={calendars}
          initialEvents={initialEvents}
          initialAgendaEvents={initialAgendaEvents}
          initialNow={initialNow}
          openEventId={openEventId}
          onOpenEventHandled={handleOpenEventHandled}
          onEventOpen={handleEventOpen}
          onEventClose={handleEventClose}
          onSearchOpen={openSearch}
          onMobileMenuOpen={openMobileSidebar}
          categoryFilter={categoryFilter}
          locationFilter={locationFilter}
          onGotoDateReady={handleGotoDateReady}
          onVisibleDateChange={setVisibleDate}
          bookmarks={bookmarks}
          onBookmarkSelect={handleBookmarkSelect}
          onBookmarkToggle={handleBookmarkToggle}
        />
      </div>
      {addCalendarEverOpened && (
        <AddCalendarDialog
          open={addCalendarOpen}
          onOpenChange={setAddCalendarOpen}
          onAdd={handleAddCalendar}
        />
      )}
      {searchEverOpened && (
        <SearchDialog
          open={searchOpen}
          onOpenChange={setSearchOpen}
          onSelectEvent={handleSearchSelect}
        />
      )}
      {/* World Cup extras — mounted only under that theme */}
      {worldCupTheme && (
        <>
          {/* Decorative mascot */}
          <FootballMascot />
          {/* First-run prompt: which team do you support? (mascot wears its kit) */}
          <TeamPicker />
          {/* Turns the browser tab into ⚽ + live match */}
          <WorldCupTabFlair />
        </>
      )}
    </div>
  );
}
