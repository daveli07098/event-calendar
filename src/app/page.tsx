import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { DEFAULT_TIME_ZONE, type Theme } from "@/lib/theme";
import { loadHomeData } from "@/lib/agenda-data";
import { joinMissingSiteCalendars } from "@/lib/site-calendar";
import { RefreshOnReturn } from "@/components/home/RefreshOnReturn";
import { HomeDashboard, type HomeBookmark, type HomeNote } from "@/components/home/HomeDashboard";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const session = await auth();
  if (!session?.user?.id) {
    redirect("/login");
  }
  const userId = session.user.id;

  const now = new Date();
  // Every user sees the shared Explorer/sale calendars (never throws). Membership decides what the
  // Explorer/sale queries can read, but a returning user already has it, so run both in parallel
  // and only reload when a membership was actually just added (first visit).
  const [joined, firstLoad] = await Promise.all([joinMissingSiteCalendars(userId), loadHomeData(userId, now)]);
  const { user, events, explorer, bookmarks, tickets, notes } = joined ? await loadHomeData(userId, now) : firstLoad;

  const theme = (user?.themeSettings ?? null) as Partial<Theme> | null;
  const timeZone = theme?.timeZone || DEFAULT_TIME_ZONE;

  const homeBookmarks: HomeBookmark[] = bookmarks.map((b) => ({
    eventId: b.event.id,
    title: b.event.title,
    start: b.event.start,
    end: b.event.end,
    allDay: b.event.allDay,
    color: b.event.color,
    countdown: b.countdown,
    location: b.event.location ?? null,
    category: b.event.category ?? null,
    status: b.status,
  }));
  const homeNotes: HomeNote[] = notes.map((n) => ({ id: n.id, text: n.text, url: n.url }));

  return (
    <main className="mx-auto w-full max-w-5xl p-4 sm:p-6">
      {/* w-full: body is a flex column, so mx-auto alone shrink-wraps <main> to its widest nowrap title and widens the phone viewport. */}
      <RefreshOnReturn />
      <HomeDashboard
        firstName={(user?.name ?? session.user.name ?? "").trim().split(/\s+/)[0] ?? ""}
        nowIso={now.toISOString()}
        timeZone={timeZone}
        events={events}
        explorer={explorer}
        countdowns={homeBookmarks.filter((b) => b.countdown)}
        bookmarks={homeBookmarks}
        notes={homeNotes}
        tickets={tickets}
      />
    </main>
  );
}
