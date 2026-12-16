"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import {
  DEFAULT_CURRENCY, MAX_PRICE, MAX_QUANTITY, MAX_TEXT,
  type BookmarkTicket, type TicketPatch, type TicketStatus,
} from "@/lib/bookmark-ticket";

const SAVE_DELAY_MS = 700;
const CURRENCIES = [DEFAULT_CURRENCY, "USD", "GBP", "EUR", "JPY", "CNY", "TWD", "SGD", "KRW", "MOP"];
const STATUS_OPTIONS: { value: TicketStatus; label: string }[] = [
  { value: "want", label: "👀 Want" },
  { value: "got", label: "🎟 Got ticket" },
  { value: "skipped", label: "Skipped" },
];

type Draft = { pricePaid: string; currency: string; quantity: string; seat: string; note: string };
type DraftField = keyof Draft;

const toDraft = (t: BookmarkTicket | null): Draft => ({
  pricePaid: t?.pricePaid != null ? String(t.pricePaid) : "",
  currency: t?.currency ?? DEFAULT_CURRENCY,
  quantity: t?.quantity != null ? String(t.quantity) : "",
  seat: t?.seat ?? "",
  note: t?.note ?? "",
});

/** Draft string → PATCH value ("" clears; numbers are sent as typed and validated server-side). */
function patchValue(field: DraftField, v: string): TicketPatch[DraftField] {
  const t = v.trim();
  if (field === "pricePaid" || field === "quantity") return t === "" ? null : Number(t);
  return t === "" ? null : t;
}

// Inputs live inside the event <form>: Enter must not submit (and save) the whole event.
const noSubmit = (e: KeyboardEvent<HTMLInputElement>) => {
  if (e.key === "Enter") e.preventDefault();
};

/**
 * "My ticket" on a bookmarked event: per-user status (Want / Got ticket / Skipped)
 * and, once got, price per ticket, quantity, seat and a note. Lives on the user's
 * EventBookmark row, not the event, so it works on read-only calendars and never
 * touches the event form's dirty state. Status saves immediately; text fields save
 * debounced and flush when the block unmounts (modal close / unbookmark / other event).
 * Mount with `key={eventId}` so state never leaks between events.
 */
export function MyTicketBlock({ eventId, eventSeat }: { eventId: string; eventSeat?: string }) {
  const [loaded, setLoaded] = useState(false);
  const [status, setStatus] = useState<TicketStatus>("want");
  const [draft, setDraft] = useState<Draft>(() => toDraft(null));
  const pending = useRef<TicketPatch>({});
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const statusSeq = useRef(0);
  const url = `/api/events/${eventId}/bookmark`;

  useEffect(() => {
    let cancelled = false;
    fetch(url)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error())))
      .then((d: { ticket?: BookmarkTicket }) => {
        if (cancelled) return;
        if (d.ticket) {
          setStatus(d.ticket.status);
          setDraft(toDraft(d.ticket));
        }
        setLoaded(true);
      })
      .catch(() => {
        if (!cancelled) setLoaded(true); // fall back to an empty "want" ticket
      });
    return () => {
      cancelled = true;
    };
  }, [url]);

  async function send(patch: TicketPatch, { quiet = false } = {}): Promise<boolean> {
    try {
      const res = await fetch(url, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
        keepalive: true, // survives the modal closing mid-save
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error ?? "Could not save your ticket");
      }
      return true;
    } catch (e) {
      if (!quiet) toast.error(e instanceof Error ? e.message : "Could not save your ticket");
      return false;
    }
  }

  function flush(opts?: { quiet?: boolean }) {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const patch = pending.current;
    pending.current = {};
    if (Object.keys(patch).length > 0) void send(patch, opts);
  }

  // Flush unsaved edits on unmount. Quiet: an unbookmark unmounts this block and the
  // PATCH then 404s, which isn't worth a toast. flushRef keeps the latest closure.
  const flushRef = useRef(flush);
  useEffect(() => {
    flushRef.current = flush;
  });
  useEffect(() => () => flushRef.current({ quiet: true }), []);

  function editField(field: DraftField, value: string) {
    setDraft((d) => ({ ...d, [field]: value }));
    pending.current = { ...pending.current, [field]: patchValue(field, value) };
    // A price without an explicit currency is in the shown default.
    if (field === "pricePaid" && !("currency" in pending.current)) {
      pending.current.currency = draft.currency || DEFAULT_CURRENCY;
    }
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => flush(), SAVE_DELAY_MS);
  }

  async function chooseStatus(next: TicketStatus) {
    if (next === status) return;
    const prev = status;
    const seq = ++statusSeq.current;
    setStatus(next);
    flush(); // don't let a pending text edit race the status change
    const ok = await send({ status: next });
    // Revert only if no newer click superseded this one.
    if (!ok && seq === statusSeq.current) setStatus(prev);
  }

  const field = "h-10 text-sm";
  return (
    <section
      aria-label="My ticket"
      data-testid="my-ticket"
      className="flex flex-col gap-2.5 rounded-md border border-border/50 bg-muted/40 px-2.5 py-2.5"
    >
      <p className="text-sm font-medium">My ticket</p>
      <div role="group" aria-label="Ticket status" className="grid grid-cols-3 gap-1 rounded-md bg-background p-1">
        {STATUS_OPTIONS.map((o) => (
          <button
            key={o.value}
            type="button"
            aria-pressed={status === o.value}
            disabled={!loaded}
            onClick={() => void chooseStatus(o.value)}
            className={cn(
              "min-h-10 rounded px-1 text-xs font-medium transition-colors disabled:opacity-50 sm:text-sm",
              status === o.value ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent",
            )}
          >
            {o.label}
          </button>
        ))}
      </div>
      {status === "skipped" && (
        <p className="text-xs text-muted-foreground">Still bookmarked, but hidden from Home and no longer counted as bookmarked for reminders.</p>
      )}
      {status === "got" && (
        <div className="grid grid-cols-2 gap-2.5">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="ticket-price" className="text-xs text-muted-foreground">Price per ticket</Label>
            <div className="flex gap-1">
              <select
                aria-label="Currency"
                value={draft.currency}
                onChange={(e) => editField("currency", e.target.value)}
                className="h-10 rounded-md border border-input bg-background px-1.5 text-sm"
              >
                {(CURRENCIES.includes(draft.currency) ? CURRENCIES : [draft.currency, ...CURRENCIES]).map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
              <Input
                id="ticket-price"
                type="number"
                inputMode="decimal"
                min={0}
                max={MAX_PRICE}
                step="0.01"
                placeholder="0"
                value={draft.pricePaid}
                onChange={(e) => editField("pricePaid", e.target.value)}
                onKeyDown={noSubmit}
                className={cn(field, "min-w-0")}
              />
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="ticket-qty" className="text-xs text-muted-foreground">Quantity</Label>
            <Input
              id="ticket-qty"
              type="number"
              inputMode="numeric"
              min={1}
              max={MAX_QUANTITY}
              step={1}
              placeholder="1"
              value={draft.quantity}
              onChange={(e) => editField("quantity", e.target.value)}
              onKeyDown={noSubmit}
              className={field}
            />
          </div>
          <div className="col-span-2 flex flex-col gap-1.5">
            <Label htmlFor="ticket-seat" className="text-xs text-muted-foreground">My seat</Label>
            <Input
              id="ticket-seat"
              maxLength={MAX_TEXT}
              // The event's shared "Seat:" line (if any) is the natural default for this user's seat.
              placeholder={eventSeat ? `Event seat: ${eventSeat}` : "e.g. Block 225 Row BB Seat 101"}
              value={draft.seat}
              onChange={(e) => editField("seat", e.target.value)}
              onKeyDown={noSubmit}
              className={field}
            />
            {eventSeat && !draft.seat && (
              <button
                type="button"
                onClick={() => editField("seat", eventSeat)}
                className="min-h-10 self-start rounded px-1 text-xs text-primary hover:underline"
              >
                Use the event&apos;s seat
              </button>
            )}
          </div>
          <div className="col-span-2 flex flex-col gap-1.5">
            <Label htmlFor="ticket-note" className="text-xs text-muted-foreground">Note</Label>
            <Input
              id="ticket-note"
              maxLength={MAX_TEXT}
              placeholder="e.g. e-ticket in the app, collect at box office"
              value={draft.note}
              onChange={(e) => editField("note", e.target.value)}
              onKeyDown={noSubmit}
              className={field}
            />
          </div>
        </div>
      )}
    </section>
  );
}
