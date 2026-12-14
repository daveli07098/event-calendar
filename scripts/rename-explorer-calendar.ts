/**
 * Rename every calendar still called "event-reminders" (the legacy Event Explorer
 * name) to "event-explorer". The app accepts both names, so this can run any time.
 *
 * Default is a DRY RUN: prints each matching calendar (id, owner id, site-shared
 * flag, event count) and changes nothing. Pass --apply to perform the rename.
 * Idempotent: once renamed, nothing matches the legacy name any more.
 *
 * Run: npx tsx scripts/rename-explorer-calendar.ts [--apply]
 */

import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import * as dotenv from "dotenv";

dotenv.config({ path: ".env.local" });

const LEGACY_NAME = "event-reminders";
const NEW_NAME = "event-explorer";

(async () => {
  const apply = process.argv.includes("--apply");
  const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL! });
  const prisma = new PrismaClient({ adapter });

  try {
    const calendars = await prisma.calendar.findMany({
      where: { name: LEGACY_NAME },
      select: { id: true, userId: true, isSiteShared: true, _count: { select: { events: true } } },
      orderBy: { userId: "asc" },
    });

    if (calendars.length === 0) {
      console.log(`No calendars named "${LEGACY_NAME}" — nothing to rename.`);
      return;
    }

    const prefix = apply ? "" : "[dry-run] ";
    for (const c of calendars) {
      console.log(
        `${prefix}${c.id} owner=${c.userId}${c.isSiteShared ? " site-shared" : ""} events=${c._count.events}: "${LEGACY_NAME}" -> "${NEW_NAME}"`,
      );
    }
    const owners = new Set(calendars.map((c) => c.userId)).size;
    console.log(`${prefix}${calendars.length} calendar(s) across ${owners} owner(s).`);

    if (!apply) {
      console.log("Dry run only. Re-run with --apply to rename.");
      return;
    }

    const res = await prisma.calendar.updateMany({
      where: { id: { in: calendars.map((c) => c.id) }, name: LEGACY_NAME },
      data: { name: NEW_NAME },
    });
    console.log(`Renamed ${res.count} calendar(s).`);
  } finally {
    await prisma.$disconnect();
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
