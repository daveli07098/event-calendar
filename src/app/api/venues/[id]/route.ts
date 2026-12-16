import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await params;
  try {
    await prisma.eventVenue.delete({ where: { id } });
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
}

const MAX_ALIASES = 20;
const MAX_TAGS = 30;

/** Trims, drops empties and de-dupes (case-insensitive, first spelling wins). Null when not a string[]. */
function cleanStrings(value: unknown, max: number): string[] | null {
  if (!Array.isArray(value) || value.some((v) => typeof v !== "string")) return null;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of value as string[]) {
    const v = raw.trim();
    const key = v.toLowerCase();
    if (!v || seen.has(key)) continue;
    seen.add(key);
    out.push(v);
  }
  return out.length > max ? null : out;
}

/**
 * PATCH /api/venues/[id] — edit directory fields (name, aliases, tags, address, city, country).
 * Partial: only fields present in the body change. Events keep matching venues by text at read
 * time, so a rename/alias edit immediately changes which events attach to this venue.
 */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await params;
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }

  const data: { name?: string; aliases?: string[]; tags?: string[]; address?: string | null; city?: string; country?: string } = {};

  if ("name" in body) {
    if (typeof body.name !== "string" || !body.name.trim()) {
      return NextResponse.json({ error: "name must be a non-empty string" }, { status: 400 });
    }
    data.name = body.name.trim();
  }
  if ("aliases" in body) {
    const aliases = cleanStrings(body.aliases, MAX_ALIASES);
    if (!aliases) {
      return NextResponse.json({ error: `aliases must be an array of at most ${MAX_ALIASES} strings` }, { status: 400 });
    }
    data.aliases = aliases;
  }
  if ("tags" in body) {
    const tags = cleanStrings(body.tags, MAX_TAGS);
    if (!tags) {
      return NextResponse.json({ error: `tags must be an array of at most ${MAX_TAGS} strings` }, { status: 400 });
    }
    data.tags = tags;
  }
  if ("address" in body) {
    if (body.address !== null && typeof body.address !== "string") {
      return NextResponse.json({ error: "address must be a string or null" }, { status: 400 });
    }
    data.address = typeof body.address === "string" ? body.address.trim() || null : null;
  }
  for (const key of ["city", "country"] as const) {
    if (key in body) {
      if (typeof body[key] !== "string" || !(body[key] as string).trim()) {
        return NextResponse.json({ error: `${key} must be a non-empty string` }, { status: 400 });
      }
      data[key] = (body[key] as string).trim();
    }
  }
  if (Object.keys(data).length === 0) {
    return NextResponse.json({ error: "No editable fields supplied" }, { status: 400 });
  }

  try {
    if (data.name) {
      const clash = await prisma.eventVenue.findFirst({
        where: { id: { not: id }, name: { equals: data.name, mode: "insensitive" } },
        select: { id: true },
      });
      if (clash) {
        return NextResponse.json({ error: `A venue named "${data.name}" already exists` }, { status: 409 });
      }
    }
    const venue = await prisma.eventVenue.update({
      where: { id },
      data,
      select: { id: true, name: true, aliases: true, address: true, city: true, country: true, tags: true, imageUrls: true, createdAt: true },
    });
    return NextResponse.json(venue);
  } catch (e) {
    if ((e as { code?: string })?.code === "P2025") {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    return NextResponse.json({ error: "Failed to update venue" }, { status: 500 });
  }
}
