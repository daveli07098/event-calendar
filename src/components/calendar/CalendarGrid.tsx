"use client";

import type { RefObject } from "react";
import FullCalendar from "@fullcalendar/react";
import type { CalendarOptions } from "@fullcalendar/core";
import dayGridPlugin from "@fullcalendar/daygrid";
import timeGridPlugin from "@fullcalendar/timegrid";
import interactionPlugin from "@fullcalendar/interaction";
import listPlugin from "@fullcalendar/list";

/**
 * FullCalendar and its plugins, split out of CalendarView so they load as a
 * separate chunk (via next/dynamic) — the default Upcoming view never needs them.
 * Static options live here as module constants so FullCalendar sees stable
 * references across renders.
 */
const PLUGINS = [dayGridPlugin, timeGridPlugin, interactionPlugin, listPlugin];

const BUTTON_TEXT = {
  today: "Today",
  month: "Month",
  week: "Week",
  day: "Day",
  list: "List",
};

export interface CalendarGridProps extends Omit<CalendarOptions, "plugins" | "buttonText"> {
  /** Receives the FullCalendar instance (getApi()); null while unmounted. */
  calendarRef: RefObject<FullCalendar | null>;
}

export default function CalendarGrid({ calendarRef, ...options }: CalendarGridProps) {
  return (
    <FullCalendar
      ref={calendarRef}
      plugins={PLUGINS}
      buttonText={BUTTON_TEXT}
      {...options}
    />
  );
}
