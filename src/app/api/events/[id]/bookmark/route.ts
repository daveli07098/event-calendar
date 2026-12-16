import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { canReadEvent } from "@/lib/event-access";
import { parseTicketPatch, serializeTicket } from "@/lib/bookmark-ticket";

const ticketSelect = {
  countdown: true,
  status: true,
  pricePaid: true,
  currency: true,
  seat: true,
  quantity: true,
  note: true,
} as const;

/** The user's bookmark + "My ticket" state for this event: { bookmarked, countdown?, ticket? }. */
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await params;
  if (!(await canReadEvent(id, session.user.id))) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const row = await prisma.eventBookmark.findUnique({
    where: { userId_eventId: { userId: session.user.id, eventId: id } },
    select: ticketSelect,
  });
  if (!row) return NextResponse.json({ bookmarked: false });
  return NextResponse.json({ bookmarked: true, countdown: row.countdown, ticket: serializeTicket(row) });
}

/**
 * Update "My ticket" on an existing bookmark: any of { status, pricePaid, currency,
 * seat, quantity, note }. Absent keys are left alone; null/"" clears. 404 when the
 * event isn't bookmarked (bookmark first via PUT) so a PATCH never silently creates one.
 */
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await params;
  const body = await req.json().catch(() => null);
  let patch;
  try {
    patch = parseTicketPatch(body);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }

  if (!(await canReadEvent(id, session.user.id))) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  // updateMany: count 0 (no bookmark row) → 404 instead of a P2025 throw.
  const where = { userId: session.user.id, eventId: id };
  const { count } = await prisma.eventBookmark.updateMany({ where, data: patch });
  if (count === 0) {
    return NextResponse.json({ error: "Not bookmarked" }, { status: 404 });
  }
  const row = await prisma.eventBookmark.findUnique({
    where: { userId_eventId: where },
    select: ticketSelect,
  });
  if (!row) return NextResponse.json({ error: "Not bookmarked" }, { status: 404 });
  return NextResponse.json({ bookmarked: true, countdown: row.countdown, ticket: serializeTicket(row) });
}

/** Set the bookmark state for this event: body { bookmarked: boolean }. Idempotent. */
export async function PUT(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await params;
  const body = await req.json().catch(() => null);
  const bookmarked = body?.bookmarked;
  if (typeof bookmarked !== "boolean") {
    return NextResponse.json({ error: "bookmarked must be a boolean" }, { status: 400 });
  }

  if (!(await canReadEvent(id, session.user.id))) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const key = { userId_eventId: { userId: session.user.id, eventId: id } };
  if (bookmarked) {
    await prisma.eventBookmark.upsert({
      where: key,
      create: { userId: session.user.id, eventId: id },
      update: {},
    });
  } else {
    await prisma.eventBookmark.deleteMany({
      where: { userId: session.user.id, eventId: id },
    });
  }
  return NextResponse.json({ bookmarked });
}
