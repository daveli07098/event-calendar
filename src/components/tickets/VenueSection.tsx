"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import dynamic from "next/dynamic";
import { Plus, Trash2, Building2, Loader2, FolderSync, MapPin, ImagePlus, X, ChevronDown, ChevronUp, Armchair, Ticket, ExternalLink, Pencil, Search, AlertCircle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogAction,
  AlertDialogCancel,
} from "@/components/ui/alert-dialog";
import { toast } from "sonner";
import type { VenueEventSummary, VenueEventsResponse } from "@/app/api/venues/events/route";
import { SeatMapStatusChip, seatMapStatusOf } from "@/components/venue/VenueSeatMapPanel";
import { useVenueSeatMaps, type VenueSeatMapListEntry } from "@/lib/venue-seatmap/use-venue-seatmaps";
import { matchVenueConfig } from "@/lib/venue-seatmap/registry";
import type { VenueSeatMapConfig } from "@/lib/venue-seatmap/types";

// Seat-map panel is heavy and only shown for an expanded venue; client-only.
const VenueSeatMapPanel = dynamic(
  () => import("@/components/venue/VenueSeatMapPanel").then((m) => m.VenueSeatMapPanel),
  { ssr: false, loading: () => <Loader2 className="size-4 animate-spin text-muted-foreground" /> },
);

interface Venue {
  id: string;
  name: string;
  aliases: string[];
  address: string | null;
  city: string;
  country: string;
  tags: string[];
  imageUrls: string[];
  createdAt: string;
}

// Per-venue slice of the /api/venues/events payload, keyed by venueId in state.
type VenueActivity = VenueEventsResponse["venues"][number];
type UnmatchedLocation = VenueEventsResponse["unmatched"][number];

/** Static-registry (built-in) config for a directory venue — by its name or any alias, same rule
 * as /api/venues/events uses for `hasSeatMap`. Never consults DB configs. */
function builtInConfigFor(v: Venue): VenueSeatMapConfig | null {
  return matchVenueConfig(v.name) ?? v.aliases.map((a) => matchVenueConfig(a)).find(Boolean) ?? null;
}

/** Case-insensitive match of a search query against a venue's name, aliases, city and tags. */
function venueMatchesQuery(v: Venue, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [v.name, v.city, ...v.aliases, ...v.tags].some((t) => t.toLowerCase().includes(q));
}

interface EditForm {
  name: string;
  address: string;
  city: string;
  country: string;
  tags: string;
  aliases: string[];
  aliasInput: string;
}

/** Device-timezone date/time for the venue events disclosure: date only for
 * all-day events, date + time otherwise. */
function formatEventWhen(ev: VenueEventSummary): string {
  const start = new Date(ev.start);
  if (ev.allDay) {
    return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" }).format(start);
  }
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(start);
}

export function VenueSection() {
  const [venues, setVenues] = useState<Venue[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [query, setQuery] = useState("");
  const [draftsOnly, setDraftsOnly] = useState(false);
  const [scrollToVenueId, setScrollToVenueId] = useState<string | null>(null);
  // Inline edit form (one venue at a time). Built-in registry venues are never editable.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<EditForm | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [backfilling, setBackfilling] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ name: "", address: "", city: "Hong Kong", tags: "" });
  // Per-venue image upload state
  const [uploadingFor, setUploadingFor] = useState<string | null>(null);
  const [expandedImages, setExpandedImages] = useState<Set<string>>(new Set());
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [pendingUploadVenueId, setPendingUploadVenueId] = useState<string | null>(null);
  // Venue delete requires human confirmation — this directory is shared across all users.
  const [venueToDelete, setVenueToDelete] = useState<Venue | null>(null);

  // Per-venue event activity (badges + disclosure) from /api/venues/events, fetched in
  // parallel with the venue list itself so the directory stays usable if this one fails.
  const [eventsByVenue, setEventsByVenue] = useState<Map<string, VenueActivity>>(new Map());
  const [unmatched, setUnmatched] = useState<UnmatchedLocation[]>([]);
  const [eventsError, setEventsError] = useState<string | null>(null);
  const [expandedEvents, setExpandedEvents] = useState<Set<string>>(new Set());
  const [addingLocation, setAddingLocation] = useState<string | null>(null);

  // Seat-map directory (GET /api/venues/seatmaps, shared cache with EventModal). Local writes from
  // a panel land in `seatMapOverrides` immediately; the refetched list agrees with them anyway.
  const { entries: seatMapList, loaded: seatMapsLoaded } = useVenueSeatMaps();
  const [seatMapOverrides, setSeatMapOverrides] = useState<Map<string, VenueSeatMapListEntry | null>>(new Map());
  // Panels stay mounted once opened (just hidden) so collapsing never discards an unsaved draft.
  const [openSeatMaps, setOpenSeatMaps] = useState<Set<string>>(new Set());
  const [mountedSeatMaps, setMountedSeatMaps] = useState<Set<string>>(new Set());

  const refreshVenueEvents = useCallback(() => {
    return fetch("/api/venues/events")
      .then((r) => {
        if (!r.ok) throw new Error("Failed to load venue event activity");
        return r.json() as Promise<VenueEventsResponse>;
      })
      .then((d) => {
        setEventsByVenue(new Map((d.venues ?? []).map((v) => [v.venueId, v])));
        setUnmatched(Array.isArray(d.unmatched) ? d.unmatched : []);
        setEventsError(null);
      })
      .catch(() => setEventsError("Failed to load venue event activity"));
  }, []);

  const loadVenues = useCallback(() => {
    setLoading(true);
    setLoadError(false);
    return fetch("/api/venues")
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((d) => setVenues(Array.isArray(d) ? d : []))
      .catch(() => {
        setLoadError(true);
        toast.error("Failed to load venues");
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reflecting the start of an async load
    loadVenues();
    // Fetched in parallel with the venue list above, not chained after it.
    refreshVenueEvents();
  }, [loadVenues, refreshVenueEvents]);

  const handleAdd = async () => {
    if (!form.name.trim()) return;
    setAdding(true);
    try {
      const res = await fetch("/api/venues", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: form.name.trim(),
          address: form.address.trim() || undefined,
          city: form.city.trim() || "Hong Kong",
          tags: form.tags.split(",").map((t) => t.trim()).filter(Boolean),
        }),
      });
      if (!res.ok) throw new Error((await res.json()).error ?? "Failed");
      const venue: Venue = await res.json();
      setVenues((prev) => [...prev, venue].sort((a, b) => a.name.localeCompare(b.name)));
      setForm({ name: "", address: "", city: "Hong Kong", tags: "" });
      setShowForm(false);
      toast.success(`Venue "${venue.name}" added`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to add venue");
    } finally {
      setAdding(false);
    }
  };

  const handleBackfillHKLocations = async () => {
    setBackfilling(true);
    try {
      const res = await fetch("/api/events", { method: "PUT" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Backfill failed");
      if (data.updated > 0) {
        toast.success(`Updated ${data.updated} event${data.updated > 1 ? "s" : ""} with Hong Kong location`);
      } else {
        toast.info(data.message ?? "No events needed updating");
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Backfill failed");
    } finally {
      setBackfilling(false);
    }
  };

  const handleImportFromEvents = async () => {
    setImporting(true);
    try {
      const res = await fetch("/api/venues", { method: "PUT" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Import failed");
      if (data.imported > 0) {
        const refreshed = await fetch("/api/venues").then((r) => r.json());
        setVenues(Array.isArray(refreshed) ? refreshed : []);
        toast.success(`Imported ${data.imported} venue${data.imported > 1 ? "s" : ""} from your events`);
      } else {
        toast.info("No new venues found in your events");
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Import failed");
    } finally {
      setImporting(false);
    }
  };

  const handleImageUpload = async (venueId: string, files: FileList | null) => {
    if (!files?.length) return;
    setUploadingFor(venueId);
    try {
      const formData = new FormData();
      for (const file of Array.from(files)) formData.append("file", file);
      const res = await fetch(`/api/venues/${venueId}/images`, { method: "POST", body: formData });
      if (!res.ok) throw new Error((await res.json()).error ?? "Upload failed");
      const { imageUrls } = await res.json() as { imageUrls: string[] };
      setVenues((prev) => prev.map((v) => v.id === venueId ? { ...v, imageUrls } : v));
      setExpandedImages((prev) => new Set(prev).add(venueId));
      toast.success(`${files.length} image${files.length > 1 ? "s" : ""} uploaded`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setUploadingFor(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleImageDelete = async (venueId: string, imageUrl: string) => {
    try {
      const res = await fetch(`/api/venues/${venueId}/images`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: imageUrl }),
      });
      if (!res.ok) throw new Error("Failed to delete image");
      const { imageUrls } = await res.json() as { imageUrls: string[] };
      setVenues((prev) => prev.map((v) => v.id === venueId ? { ...v, imageUrls } : v));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Delete failed");
    }
  };

  const handleDelete = async (id: string, name: string) => {
    try {
      const res = await fetch(`/api/venues/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Failed");
      setVenues((prev) => prev.filter((v) => v.id !== id));
      toast.success(`Removed "${name}"`);
    } catch {
      toast.error("Failed to remove venue");
    }
  };

  const seatMapEntryFor = (venueId: string): VenueSeatMapListEntry | null =>
    seatMapOverrides.has(venueId)
      ? seatMapOverrides.get(venueId) ?? null
      : seatMapList.find((e) => e.venueId === venueId) ?? null;

  const toggleSeatMap = (venueId: string) => {
    setMountedSeatMaps((prev) => (prev.has(venueId) ? prev : new Set(prev).add(venueId)));
    setOpenSeatMaps((prev) => {
      const next = new Set(prev);
      if (next.has(venueId)) {
        next.delete(venueId);
      } else {
        next.add(venueId);
      }
      return next;
    });
  };

  const handleSeatMapChanged = (venueId: string, entry: VenueSeatMapListEntry | null) => {
    setSeatMapOverrides((prev) => new Map(prev).set(venueId, entry));
    // Approval changes the venue's hasSeatMap flag in the events payload.
    refreshVenueEvents();
  };

  const toggleEventsExpanded = (venueId: string) => {
    setExpandedEvents((prev) => {
      const next = new Set(prev);
      if (next.has(venueId)) {
        next.delete(venueId);
      } else {
        next.add(venueId);
      }
      return next;
    });
  };

  const startEdit = (v: Venue) => {
    setEditingId(v.id);
    setEditForm({
      name: v.name,
      address: v.address ?? "",
      city: v.city,
      country: v.country,
      tags: v.tags.join(", "),
      aliases: [...v.aliases],
      aliasInput: "",
    });
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditForm(null);
  };

  /** Commits whatever is typed in the alias box as a chip (trimmed, case-insensitive de-dupe). */
  const withPendingAlias = (f: EditForm): EditForm => {
    const a = f.aliasInput.trim();
    if (!a || f.aliases.some((x) => x.toLowerCase() === a.toLowerCase())) return { ...f, aliasInput: "" };
    return { ...f, aliases: [...f.aliases, a], aliasInput: "" };
  };

  const handleSaveEdit = async () => {
    if (!editingId || !editForm) return;
    const f = withPendingAlias(editForm);
    if (!f.name.trim()) return;
    setSavingEdit(true);
    try {
      const res = await fetch(`/api/venues/${editingId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: f.name.trim(),
          address: f.address.trim() || null,
          city: f.city.trim() || "Hong Kong",
          country: f.country.trim() || "HK",
          aliases: f.aliases,
          tags: f.tags.split(",").map((t) => t.trim()).filter(Boolean),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "Failed to save venue");
      setVenues((prev) =>
        prev.map((v) => (v.id === editingId ? { ...v, ...data } : v)).sort((a, b) => a.name.localeCompare(b.name)),
      );
      toast.success(`Venue "${data.name}" updated`);
      cancelEdit();
      // Matching is by text at read time, so a rename/alias change moves events between venues.
      refreshVenueEvents();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to save venue");
    } finally {
      setSavingEdit(false);
    }
  };

  const draftVenueIds = venues
    .filter((v) => seatMapStatusOf(builtInConfigFor(v), seatMapEntryFor(v.id)) === "draft")
    .map((v) => v.id);
  const draftCount = draftVenueIds.length;

  // Filtering to drafts opens (and mounts) each draft venue's seat-map panel and scrolls to the first.
  const toggleDraftsOnly = () => {
    if (draftsOnly) {
      setDraftsOnly(false);
      return;
    }
    setDraftsOnly(true);
    setMountedSeatMaps((prev) => new Set([...prev, ...draftVenueIds]));
    setOpenSeatMaps((prev) => new Set([...prev, ...draftVenueIds]));
    setScrollToVenueId(draftVenueIds[0] ?? null);
  };

  useEffect(() => {
    if (!scrollToVenueId) return;
    document.getElementById(`venue-card-${scrollToVenueId}`)?.scrollIntoView?.({ behavior: "smooth", block: "start" });
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-shot scroll request
    setScrollToVenueId(null);
  }, [scrollToVenueId]);

  const visibleVenues = venues.filter(
    (v) => venueMatchesQuery(v, query) && (!draftsOnly || draftVenueIds.includes(v.id)),
  );

  // Human-confirmed path for turning an unmatched event location into a directory
  // entry — never auto-created. Refreshes both fetches so the new venue and the
  // (now smaller) unmatched list show up immediately.
  const handleAddUnmatched = async (location: string) => {
    setAddingLocation(location);
    try {
      const res = await fetch("/api/venues", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: location }),
      });
      if (!res.ok) throw new Error((await res.json()).error ?? "Failed to add venue");
      const venue: Venue = await res.json();
      toast.success(`"${venue.name}" added to the directory`);
      const [refreshedVenues] = await Promise.all([
        fetch("/api/venues").then((r) => r.json()),
        refreshVenueEvents(),
      ]);
      setVenues(Array.isArray(refreshedVenues) ? refreshedVenues : []);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to add venue");
    } finally {
      setAddingLocation(null);
    }
  };

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-semibold">Event Venues</h2>
          <p className="text-sm text-muted-foreground mt-0.5">
            A reference list of venues for your events. Use this to track building names,
            aliases, and tags for future matching.
          </p>
          {eventsError && <p className="text-xs text-destructive mt-1">{eventsError}</p>}
        </div>
        <div className="flex flex-wrap gap-2 shrink-0">
          <Button variant="outline" size="sm" onClick={handleBackfillHKLocations} disabled={backfilling} className="gap-1.5" title="Add 'Hong Kong' to imported events missing location">
            {backfilling ? <Loader2 className="size-4 animate-spin" /> : <MapPin className="size-4" />}
            Fix Locations
          </Button>
          <Button variant="outline" size="sm" onClick={handleImportFromEvents} disabled={importing} className="gap-1.5">
            {importing ? <Loader2 className="size-4 animate-spin" /> : <FolderSync className="size-4" />}
            Import
          </Button>
          <Button size="sm" onClick={() => setShowForm((v) => !v)} className="gap-1.5">
            <Plus className="size-4" />
            Add Venue
          </Button>
        </div>
      </div>

      {/* Add form */}
      {showForm && (
        <div className="rounded-lg border border-border bg-card p-4 space-y-3">
          <p className="text-sm font-medium">New Venue</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div className="sm:col-span-2">
              <label className="text-xs text-muted-foreground block mb-1">Venue Name *</label>
              <Input
                placeholder="e.g. 西九文化區 戲曲中心 大劇院"
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              />
            </div>
            <div>
              <label className="text-xs text-muted-foreground block mb-1">City</label>
              <Input
                placeholder="Hong Kong"
                value={form.city}
                onChange={(e) => setForm((f) => ({ ...f, city: e.target.value }))}
              />
            </div>
            <div>
              <label className="text-xs text-muted-foreground block mb-1">Tags (comma-separated)</label>
              <Input
                placeholder="theatre, concert-hall"
                value={form.tags}
                onChange={(e) => setForm((f) => ({ ...f, tags: e.target.value }))}
              />
            </div>
            <div className="sm:col-span-2">
              <label className="text-xs text-muted-foreground block mb-1">Address (optional)</label>
              <Input
                placeholder="e.g. 香港尖沙咀柯士甸道88號"
                value={form.address}
                onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))}
              />
            </div>
          </div>
          <div className="flex gap-2 justify-end">
            <Button variant="outline" size="sm" onClick={() => setShowForm(false)}>Cancel</Button>
            <Button size="sm" disabled={!form.name.trim() || adding} onClick={handleAdd}>
              {adding ? <Loader2 className="size-4 animate-spin mr-1" /> : null}
              Add
            </Button>
          </div>
        </div>
      )}

      {/* Draft queue — seat maps saved as draft that still need a human to approve them */}
      {!loadError && draftCount > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm" data-testid="draft-queue">
          <Armchair className="size-4 text-amber-600 dark:text-amber-400" />
          <span>{draftCount} seat map{draftCount > 1 ? "s" : ""} awaiting approval</span>
          <button
            type="button"
            onClick={toggleDraftsOnly}
            aria-pressed={draftsOnly}
            className={`ml-auto inline-flex min-h-10 items-center rounded-full border px-3 text-xs font-medium transition-colors md:min-h-8 ${
              draftsOnly ? "border-amber-600 bg-amber-500/20 text-amber-700 dark:text-amber-300" : "border-border bg-card text-muted-foreground hover:text-foreground"
            }`}
          >
            Drafts
          </button>
        </div>
      )}

      {!loadError && venues.length > 0 && (
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search venues by name, alias, city or tag"
            aria-label="Search venues"
            className="h-10 pl-9 text-base md:text-sm"
          />
        </div>
      )}

      {/* Venue list */}
      {loading ? (
        <div className="flex items-center gap-2 py-12 justify-center text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
          <span className="text-sm">Loading venues…</span>
        </div>
      ) : loadError ? (
        <div role="alert" className="flex flex-col items-center gap-3 py-16 text-center text-muted-foreground">
          <AlertCircle className="size-10 text-destructive/60" />
          <p className="text-sm">Couldn&apos;t load the venue directory.</p>
          <Button variant="outline" size="sm" className="min-h-10 gap-1.5 md:min-h-8" onClick={() => loadVenues()}>
            <RefreshCw className="size-4" /> Retry
          </Button>
        </div>
      ) : venues.length === 0 ? (
        <div className="flex flex-col items-center gap-3 py-16 text-muted-foreground">
          <Building2 className="size-10 opacity-20" />
          <p className="text-sm">No venues yet. Add one to get started.</p>
        </div>
      ) : (
        <div className="space-y-2">
          {/* Hidden shared file input */}
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif"
            multiple
            className="hidden"
            onChange={(e) => {
              if (pendingUploadVenueId) handleImageUpload(pendingUploadVenueId, e.target.files);
              setPendingUploadVenueId(null);
            }}
          />

          {visibleVenues.length === 0 && (
            <p className="py-10 text-center text-sm text-muted-foreground">
              {draftsOnly && !query.trim() ? "No draft seat maps." : "No venues match your search."}
            </p>
          )}
          {visibleVenues.map((v) => {
            const imagesExpanded = expandedImages.has(v.id);
            const activity = eventsByVenue.get(v.id);
            const upcoming = activity?.upcoming ?? [];
            const ticketedCount = upcoming.filter((e) => e.isTicket).length;
            const eventsExpanded = expandedEvents.has(v.id);
            const builtInConfig = builtInConfigFor(v);
            const seatMapEntry = seatMapEntryFor(v.id);
            const seatMapOpen = openSeatMaps.has(v.id);
            const seatMapPanelId = `venue-seatmap-panel-${v.id}`;
            return (
              <div key={v.id} id={`venue-card-${v.id}`} className="rounded-lg border border-border bg-card overflow-hidden">
                {/* Venue header row */}
                <div className="flex items-start gap-3 px-4 py-3 group">
                  <div className="flex-1 min-w-0">
                    <p className="font-medium text-foreground break-words [overflow-wrap:anywhere]">{v.name}</p>
                    {v.address && <p className="text-xs text-muted-foreground mt-0.5 break-words">{v.address}, {v.city}</p>}
                    {!v.address && v.city && <p className="text-xs text-muted-foreground mt-0.5">{v.city}</p>}
                    {v.aliases.length > 0 && (
                      <p className="text-xs text-muted-foreground mt-0.5 italic break-words">aka {v.aliases.join(", ")}</p>
                    )}
                    {v.tags.length > 0 && (
                      <div className="flex flex-wrap gap-1 mt-1.5">
                        {v.tags.map((tag) => (
                          <Badge key={tag} variant="secondary" className="text-[10px] px-1.5 py-0">{tag}</Badge>
                        ))}
                      </div>
                    )}
                    {/* Event activity badges — from /api/venues/events, keyed by venue id */}
                    {activity && (upcoming.length > 0 || ticketedCount > 0 || activity.pastCount > 0) && (
                      <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                        {upcoming.length > 0 && (
                          <Badge variant="secondary" className="text-[10px] px-1.5 py-0">{upcoming.length} upcoming</Badge>
                        )}
                        {ticketedCount > 0 && (
                          <Badge variant="secondary" className="text-[10px] px-1.5 py-0">
                            <Ticket /> {ticketedCount} ticketed
                          </Badge>
                        )}
                        {activity.pastCount > 0 && (
                          <span className="text-[10px] text-muted-foreground">{activity.pastCount} past</span>
                        )}
                        {upcoming.length > 0 && (
                          <button
                            onClick={() => toggleEventsExpanded(v.id)}
                            className="inline-flex min-h-10 items-center px-1.5 text-[10px] text-primary hover:underline md:min-h-0 md:px-0 ml-0.5"
                            aria-label={eventsExpanded ? `Hide events for ${v.name}` : `Show events for ${v.name}`}
                          >
                            {eventsExpanded ? "Hide events" : "Show events"}
                          </button>
                        )}
                      </div>
                    )}
                    {/* Seat-map panel disclosure + status (Built-in / Approved / Draft / No seat map).
                        Replaces the old "Seat map" activity badge, which couldn't tell those apart. */}
                    <div className="mt-1.5">
                      <button
                        type="button"
                        onClick={() => toggleSeatMap(v.id)}
                        aria-expanded={seatMapOpen}
                        aria-controls={seatMapPanelId}
                        aria-label={`${seatMapOpen ? "Hide" : "Show"} seat map for ${v.name}`}
                        className="inline-flex min-h-10 items-center gap-1.5 rounded-md px-1 -mx-1 py-0.5 text-xs md:min-h-0 text-muted-foreground hover:text-foreground hover:bg-muted/60 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                      >
                        <Armchair className="size-3.5" />
                        <span>Seat map</span>
                        <SeatMapStatusChip status={seatMapStatusOf(builtInConfig, seatMapEntry)} />
                        {seatMapOpen ? <ChevronUp className="size-3" /> : <ChevronDown className="size-3" />}
                      </button>
                    </div>
                  </div>
                  {/* Actions */}
                  <div className="flex items-center gap-1 shrink-0">
                    {/* Edit — built-in registry venues are read-only */}
                    {!builtInConfig && (
                      <button
                        onClick={() => (editingId === v.id ? cancelEdit() : startEdit(v))}
                        className="inline-flex size-10 items-center justify-center rounded hover:bg-muted/60 text-muted-foreground hover:text-foreground transition-colors md:size-8"
                        title="Edit venue"
                        aria-label={`Edit ${v.name}`}
                        aria-expanded={editingId === v.id}
                      >
                        <Pencil className="size-3.5" />
                      </button>
                    )}
                    {/* Upload image button */}
                    <button
                      onClick={() => { setPendingUploadVenueId(v.id); fileInputRef.current?.click(); }}
                      disabled={uploadingFor === v.id}
                      className="inline-flex size-10 items-center justify-center rounded hover:bg-muted/60 text-muted-foreground hover:text-foreground transition-colors md:size-8"
                      title="Upload venue images"
                      aria-label={`Upload images for ${v.name}`}
                    >
                      {uploadingFor === v.id
                        ? <Loader2 className="size-3.5 animate-spin" />
                        : <ImagePlus className="size-3.5" />
                      }
                    </button>
                    {/* Toggle images */}
                    {v.imageUrls.length > 0 && (
                      <button
                        onClick={() => setExpandedImages((prev) => {
                          const next = new Set(prev);
                          next.has(v.id) ? next.delete(v.id) : next.add(v.id);
                          return next;
                        })}
                        className="min-h-10 min-w-10 justify-center rounded hover:bg-muted/60 text-muted-foreground hover:text-foreground transition-colors text-xs flex items-center gap-0.5 md:min-h-8 md:min-w-8"
                        title="Toggle images"
                        aria-label={imagesExpanded ? `Hide images for ${v.name}` : `Show images for ${v.name}`}
                      >
                        <span>{v.imageUrls.length}</span>
                        {imagesExpanded ? <ChevronUp className="size-3" /> : <ChevronDown className="size-3" />}
                      </button>
                    )}
                    {/* Delete venue — visible on touch/small screens (no hover there), and
                        guarded by a confirmation dialog since this directory is shared. */}
                    <button
                      onClick={() => setVenueToDelete(v)}
                      className="inline-flex size-10 items-center justify-center opacity-100 md:size-8 md:opacity-0 md:group-hover:opacity-100 focus-visible:opacity-100 transition-opacity rounded hover:bg-destructive/10 text-muted-foreground hover:text-destructive"
                      title="Remove venue"
                      aria-label={`Remove ${v.name}`}
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                </div>

                {/* Inline edit form */}
                {editingId === v.id && editForm && (
                  <div className="border-t border-border px-4 py-3 bg-muted/10 space-y-3" data-testid="venue-edit-form">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div className="sm:col-span-2">
                        <label htmlFor={`edit-name-${v.id}`} className="text-xs text-muted-foreground block mb-1">Venue Name *</label>
                        <Input id={`edit-name-${v.id}`} className="h-10 text-base md:h-8 md:text-sm" value={editForm.name} onChange={(e) => setEditForm((f) => f && { ...f, name: e.target.value })} />
                      </div>
                      <div>
                        <label htmlFor={`edit-city-${v.id}`} className="text-xs text-muted-foreground block mb-1">City</label>
                        <Input id={`edit-city-${v.id}`} className="h-10 text-base md:h-8 md:text-sm" value={editForm.city} onChange={(e) => setEditForm((f) => f && { ...f, city: e.target.value })} />
                      </div>
                      <div>
                        <label htmlFor={`edit-country-${v.id}`} className="text-xs text-muted-foreground block mb-1">Country</label>
                        <Input id={`edit-country-${v.id}`} className="h-10 text-base md:h-8 md:text-sm" value={editForm.country} onChange={(e) => setEditForm((f) => f && { ...f, country: e.target.value })} />
                      </div>
                      <div className="sm:col-span-2">
                        <label htmlFor={`edit-address-${v.id}`} className="text-xs text-muted-foreground block mb-1">Address</label>
                        <Input id={`edit-address-${v.id}`} className="h-10 text-base md:h-8 md:text-sm" value={editForm.address} onChange={(e) => setEditForm((f) => f && { ...f, address: e.target.value })} />
                      </div>
                      <div className="sm:col-span-2">
                        <label htmlFor={`edit-tags-${v.id}`} className="text-xs text-muted-foreground block mb-1">Tags (comma-separated)</label>
                        <Input id={`edit-tags-${v.id}`} className="h-10 text-base md:h-8 md:text-sm" value={editForm.tags} onChange={(e) => setEditForm((f) => f && { ...f, tags: e.target.value })} />
                      </div>
                      <div className="sm:col-span-2">
                        <label htmlFor={`edit-alias-${v.id}`} className="text-xs text-muted-foreground block mb-1">Aliases (other names events use for this venue)</label>
                        {editForm.aliases.length > 0 && (
                          <ul className="flex flex-wrap gap-1.5 mb-2">
                            {editForm.aliases.map((a) => (
                              <li key={a} className="inline-flex items-center gap-1 rounded-full bg-secondary pl-2.5 text-xs">
                                <span className="break-all">{a}</span>
                                <button
                                  type="button"
                                  onClick={() => setEditForm((f) => f && { ...f, aliases: f.aliases.filter((x) => x !== a) })}
                                  aria-label={`Remove alias ${a}`}
                                  className="inline-flex size-8 items-center justify-center rounded-full hover:bg-destructive/10 hover:text-destructive"
                                >
                                  <X className="size-3" />
                                </button>
                              </li>
                            ))}
                          </ul>
                        )}
                        <div className="flex gap-2">
                          <Input
                            id={`edit-alias-${v.id}`}
                            className="h-10 text-base md:h-8 md:text-sm"
                            placeholder="Add an alias, press Enter"
                            value={editForm.aliasInput}
                            onChange={(e) => setEditForm((f) => f && { ...f, aliasInput: e.target.value })}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                setEditForm((f) => f && withPendingAlias(f));
                              }
                            }}
                          />
                          <Button type="button" variant="outline" size="sm" className="h-10 md:h-8" disabled={!editForm.aliasInput.trim()} onClick={() => setEditForm((f) => f && withPendingAlias(f))}>
                            Add alias
                          </Button>
                        </div>
                      </div>
                    </div>
                    <div className="flex gap-2 justify-end">
                      <Button variant="outline" size="sm" className="h-10 md:h-8" onClick={cancelEdit}>Cancel</Button>
                      <Button size="sm" className="h-10 md:h-8" disabled={!editForm.name.trim() || savingEdit} onClick={handleSaveEdit}>
                        {savingEdit ? <Loader2 className="size-4 animate-spin mr-1" /> : null}
                        Save
                      </Button>
                    </div>
                  </div>
                )}

                {/* Event activity — collapsible, mirrors the image gallery's disclosure pattern */}
                {eventsExpanded && upcoming.length > 0 && (
                  <div className="border-t border-border px-4 py-3 bg-muted/10 space-y-2">
                    {upcoming.map((ev) => (
                      <div key={ev.id} className="flex items-start justify-between gap-3 text-xs">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-muted-foreground shrink-0">{formatEventWhen(ev)}</span>
                            <span className="font-medium truncate">{ev.title}</span>
                            <Badge variant="secondary" className="text-[9px] px-1 py-0 shrink-0">{ev.calendarName}</Badge>
                          </div>
                          {ev.seat && <p className="text-muted-foreground mt-0.5">Seat {ev.seat}</p>}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {ev.ticketUrl && (
                            <a
                              href={ev.ticketUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-primary hover:underline inline-flex items-center gap-0.5"
                            >
                              <ExternalLink className="size-3" /> Ticket
                            </a>
                          )}
                          {/* Deep-links into the main calendar via the ?event= param it reads on mount
                              (see CalendarPageClient's mount effect) — no ?date= equivalent exists there. */}
                          <a href={`/calendar?event=${ev.id}`} className="text-primary hover:underline">Open</a>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Mounted only once the list has loaded — the panel seeds its working state from
                    `entry` once, so mounting it early would start an approved venue as empty. */}
                {seatMapOpen && !seatMapsLoaded && (
                  <div id={seatMapPanelId} className="border-t border-border px-4 py-3 bg-muted/10 flex items-center gap-2 text-xs text-muted-foreground" role="status">
                    <Loader2 className="size-3.5 animate-spin" /> Loading seat map…
                  </div>
                )}
                {mountedSeatMaps.has(v.id) && seatMapsLoaded && (
                  <VenueSeatMapPanel
                    id={seatMapPanelId}
                    hidden={!seatMapOpen}
                    venue={v}
                    entry={seatMapEntry}
                    builtInConfig={builtInConfig}
                    events={upcoming}
                    eventsUnavailable={!!eventsError}
                    onChanged={(entry) => handleSeatMapChanged(v.id, entry)}
                  />
                )}

                {/* Image gallery — collapsible */}
                {imagesExpanded && v.imageUrls.length > 0 && (
                  <div className="border-t border-border px-4 py-3 bg-muted/20">
                    <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-2">
                      {v.imageUrls.map((url, i) => (
                        <div key={url} className="relative group/img aspect-video rounded-md overflow-hidden border border-border bg-muted">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={url}
                            alt={`${v.name} image ${i + 1}`}
                            className="w-full h-full object-cover"
                          />
                          <button
                            onClick={() => handleImageDelete(v.id, url)}
                            className="group/x absolute top-0 right-0 flex size-10 items-center justify-center opacity-100 md:top-1 md:right-1 md:size-5 md:opacity-0 md:group-hover/img:opacity-100 focus-visible:opacity-100 transition-opacity"
                            title="Remove image"
                            aria-label={`Remove image ${i + 1} of ${v.name}`}
                          >
                            <span className="flex size-5 items-center justify-center rounded-full bg-black/60 text-white group-hover/x:bg-destructive">
                              <X className="size-3" />
                            </span>
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Locations seen on events that don't match any directory entry — human-confirmed
          add only, never auto-created into the shared directory. */}
      {!loading && unmatched.length > 0 && (
        <div className="rounded-lg border border-dashed border-border bg-muted/10 p-4 space-y-3">
          <div>
            <p className="text-sm font-medium">Locations in your events not in the directory</p>
            <p className="text-xs text-muted-foreground mt-0.5">
              These appear on your events but don&apos;t match any venue above.
            </p>
          </div>
          <div className="space-y-1.5">
            {unmatched.map((u) => (
              <div key={u.location} className="flex items-center justify-between gap-3 rounded-md border border-border bg-card px-3 py-2">
                <div className="min-w-0">
                  <p className="text-sm truncate">{u.location}</p>
                  <p className="text-xs text-muted-foreground truncate">
                    {u.count} event{u.count > 1 ? "s" : ""} · e.g. &ldquo;{u.sampleTitle}&rdquo;
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={addingLocation === u.location}
                  onClick={() => handleAddUnmatched(u.location)}
                  className="gap-1 shrink-0"
                >
                  {addingLocation === u.location ? <Loader2 className="size-3.5 animate-spin" /> : <Plus className="size-3.5" />}
                  Add to directory
                </Button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Delete confirmation — this directory is shared by all users, so a hover-only
          delete with no confirmation would be too easy to trigger by accident. */}
      <AlertDialog open={!!venueToDelete} onOpenChange={(next) => { if (!next) setVenueToDelete(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {venueToDelete?.name} from the shared venue directory?</AlertDialogTitle>
            <AlertDialogDescription>
              This affects everyone using this directory.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={() => {
                if (venueToDelete) handleDelete(venueToDelete.id, venueToDelete.name);
                setVenueToDelete(null);
              }}
            >
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
