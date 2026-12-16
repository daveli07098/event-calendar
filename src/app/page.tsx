import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { DEFAULT_TIME_ZONE, type Theme } from "@/lib/theme";
import { loadHomeData } from "@/lib/agenda-data";
import { ensureSiteCalendarMembership } from "@/lib/site-calendar";
import { HomeDashboard, type HomeBookmark, type HomeNote } from "@/components/home/HomeDashboard";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const session = await auth();
  if (!session?.user?.id) {
    redirect("/login");
  }
  const userId = session.user.id;

  // Every user sees the shared Explorer/sale calendars (never throws).
  await ensureSiteCalendarMembership(userId);

  const now = new Date();
  const { user, events, explorer, bookmarks, tickets, notes } = await loadHomeData(userId, now);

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
    <main className="mx-auto max-w-5xl p-4 sm:p-6">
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
