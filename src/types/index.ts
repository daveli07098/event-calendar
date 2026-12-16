export const EVENT_CATEGORIES = [
  "concert",    // live music, band shows
  "exhibition", // art galleries, exhibitions, museums
  "theatre",    // theatre, musicals, opera, dance
  "sports",     // sporting events, matches
  "festival",   // cultural festivals, fairs, parades
  "anime",      // anime/manga/IP events, character pop-up stores
  "popup",      // pop-up stores, limited retail, brand activations
  "kuji",       // ichiban kuji / one kuji lottery merchandise events
  "crane",      // crane game / UFO catcher prize merchandise
  "comedy",     // stand-up comedy
  "film",       // screenings, premieres
  "food",       // food festivals, wine tasting
  "ticket",     // ticket sale / presale events
  "other",      // catch-all
] as const;

export type EventCategory = typeof EVENT_CATEGORIES[number];

export const CATEGORY_LABELS: Record<EventCategory, string> = {
  concert:    "🎵 Concert",
  exhibition: "🖼️ Exhibition",
  theatre:    "🎭 Theatre",
  sports:     "⚽ Sports",
  festival:   "🎉 Festival",
  anime:      "🌸 Anime / IP",
  popup:      "🏪 Pop-up / Café",
  kuji:       "🎲 Ichiban Kuji",
  crane:      "🕹️ Crane Game",
  comedy:     "😂 Comedy",
  film:       "🎬 Film",
  food:       "🍜 Food",
  ticket:     "🎟️ Ticket Sale",
  other:      "📅 Other",
};

/** Just the emoji of each category label — reused for compact indicators
 *  (e.g. prepended to event titles on the calendar grid). */
export const CATEGORY_EMOJI: Record<EventCategory, string> = Object.fromEntries(
  EVENT_CATEGORIES.map((cat) => [cat, CATEGORY_LABELS[cat].split(" ")[0]])
) as Record<EventCategory, string>;

export interface CalendarMemberType {
  id: string;
  calendarId: string;
  userId: string;
  role: "editor" | "viewer";
  joinedAt: string;
  user?: {
    id: string;
    name: string | null;
    email: string | null;
    image: string | null;
  };
}

export interface CalendarType {
  id: string;
  userId: string;    // owner id
  name: string;
  color: string;
  isDefault: boolean;
  isVisible: boolean;
  googleCalendarId: string | null;
  shareToken: string | null;
  shareMode: "collaborative" | "broadcast" | null;
  isSiteShared?: boolean; // admin-curated site-wide read-only calendar every user is auto-joined to
  // For member (non-owner) calendars
  memberRole?: "editor" | "viewer";
  members?: CalendarMemberType[];
  createdAt: string;
  updatedAt: string;
}

export interface EventType {
  id: string;
  calendarId: string;
  title: string;
  description: string | null;
  location: string | null;
  startTime: string;
  endTime: string;
  allDay: boolean;
  recurrenceRule: string | null;
  googleEventId: string | null;
  category: EventCategory | null;
  artist?: string | null;
  /** Additional info / reference URL (e.g. per-station ticketing page) — preferred source for Sync */
  referenceUrl?: string | null;
  /** Set on a personal "visit" event: id of the multi-day period event it was scheduled from */
  sourceEventId?: string | null;
  createdAt: string;
  updatedAt: string;
  calendar?: CalendarType;
}

/** Compact shape returned by GET /api/events/bookmarks for the sidebar list. */
export interface BookmarkedEvent {
  id: string;
  title: string;
  startTime: string;
  endTime: string;
  allDay: boolean;
  calendarName: string;
  calendarColor: string;
  /** "My ticket" status on the bookmark (want | got | skipped); absent on older payloads. */
  status?: "want" | "got" | "skipped";
}

export interface EventFormData {
  title: string;
  description?: string;
  location?: string;
  startTime: string;
  endTime: string;
  allDay: boolean;
  calendarId: string;
  category?: EventCategory | null;
  artist?: string | null;
  referenceUrl?: string | null;
}
